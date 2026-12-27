import {
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type FirestoreError,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type { AuthUser } from '../types/auth';
import {
  loadWorkScheduleStore,
  type ShiftCode,
  type WorkScheduleStore,
} from '../data/workScheduleData';
import { readPersistedUserSync } from './authApi';

const STORE_ID = 'ht23';
const REMINDERS_COLLECTION = 'store_reminders';
const MAX_REMINDERS = 80;
const LOCAL_CACHE_KEY = 'ht23_store_reminders_cache_v2';
const LEGACY_CACHE_KEY = 'ht23_store_reminders_cache_v1';
const NOTIFIED_SLOTS_KEY = 'ht23_reminder_notified_slots_v1';
const DEVICE_NOTIF_PREF_KEY = 'ht23_reminder_device_notif_pref_v1';

export type ReminderPriority = 'normal' | 'important' | 'urgent';
export type ReminderRepeatType = 'once' | 'daily' | 'weekly' | 'monthly';
export type ReminderAssigneeType = 'all' | 'staff';

export interface StoreReminderItem {
  id: string;
  content: string;
  priority: ReminderPriority;
  done: boolean;
  repeatType: ReminderRepeatType;
  dueDate: string; // YYYY-MM-DD or ''
  notifyEnabled: boolean;
  assigneeType: ReminderAssigneeType;
  assigneeCodes: string[];
  doneDateIso: string; // YYYY-MM-DD of completion (resets repeating reminders on next cycle)
  completedByCode: string;
  completedByName: string;
  completedAtIso: string;
  postponedCount: number;
  createdByName: string;
  createdByCode: string;
  createdAtIso: string;
}

export interface CreateReminderPayload {
  content: string;
  priority: ReminderPriority;
  repeatType?: ReminderRepeatType;
  dueDate?: string;
  notifyEnabled?: boolean;
  assigneeType?: ReminderAssigneeType;
  assigneeCodes?: string[];
}

export interface UpdateReminderPayload {
  content: string;
  priority: ReminderPriority;
  repeatType?: ReminderRepeatType;
  dueDate?: string;
  notifyEnabled?: boolean;
  assigneeType?: ReminderAssigneeType;
  assigneeCodes?: string[];
}

export interface ShiftNotificationSlot {
  index: number; // 0..4
  label: string; // e.g. "08:30"
  minutes: number; // minutes from 00:00 VN
}

export interface EmployeeShiftWindowInfo {
  shiftCode: ShiftCode | 'ADMIN_DEFAULT';
  shiftLabel: string;
  windowLabel: string;
  startMinutes: number;
  endMinutes: number;
  isWorkingToday: boolean;
  isCurrentlyInShift: boolean;
  slots: ShiftNotificationSlot[];
  nowMinutes: number;
  todayIso: string;
  dayKey: string;
}

// 5 evenly spaced notification slots for each shift:
// Ca sáng: 08:30 – 16:00 (every 1h45m -> 08:30, 10:15, 12:00, 13:45, 15:30)
// Ca chiều: 14:30 – 21:30 (every 1h40m -> 14:30, 16:10, 17:50, 19:30, 21:10)
// Ca FULL: 08:30 – 21:30 (every 3h00m -> 08:30, 11:30, 14:30, 17:30, 20:30)
export const MORNING_SHIFT_START_MIN = 8 * 60 + 30; // 08:30
export const MORNING_SHIFT_END_MIN = 16 * 60; // 16:00
export const AFTERNOON_SHIFT_START_MIN = 14 * 60 + 30; // 14:30
export const AFTERNOON_SHIFT_END_MIN = 21 * 60 + 30; // 21:30

export const MORNING_SHIFT_SLOTS: ShiftNotificationSlot[] = [
  { index: 0, label: '08:30', minutes: 8 * 60 + 30 },
  { index: 1, label: '10:15', minutes: 10 * 60 + 15 },
  { index: 2, label: '12:00', minutes: 12 * 60 },
  { index: 3, label: '13:45', minutes: 13 * 60 + 45 },
  { index: 4, label: '15:30', minutes: 15 * 60 + 30 },
];

export const AFTERNOON_SHIFT_SLOTS: ShiftNotificationSlot[] = [
  { index: 0, label: '14:30', minutes: 14 * 60 + 30 },
  { index: 1, label: '16:10', minutes: 16 * 60 + 10 },
  { index: 2, label: '17:50', minutes: 17 * 60 + 50 },
  { index: 3, label: '19:30', minutes: 19 * 60 + 30 },
  { index: 4, label: '21:10', minutes: 21 * 60 + 10 },
];

export const FULL_SHIFT_SLOTS: ShiftNotificationSlot[] = [
  { index: 0, label: '08:30', minutes: 8 * 60 + 30 },
  { index: 1, label: '11:30', minutes: 11 * 60 + 30 },
  { index: 2, label: '14:30', minutes: 14 * 60 + 30 },
  { index: 3, label: '17:30', minutes: 17 * 60 + 30 },
  { index: 4, label: '20:30', minutes: 20 * 60 + 30 },
];

export const REPEAT_TYPE_LABELS: Record<ReminderRepeatType, string> = {
  once: 'Báo 1 lần',
  daily: 'Lặp hàng ngày',
  weekly: 'Lặp hàng tuần',
  monthly: 'Lặp hàng tháng',
};

const DATE_ISO_REGEX = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

function sanitizeCode(code: string): string {
  const cleaned = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return cleaned.slice(0, 32) || 'ADMIN';
}

function normalizeNameKey(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeOptionalCode(code: unknown): string {
  if (typeof code !== 'string') return '';
  return code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
}

function sanitizeDateIso(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 16);
  return DATE_ISO_REGEX.test(trimmed) ? trimmed : '';
}

function sanitizeAssigneeCodes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const code = sanitizeOptionalCode(item);
    if (code && !seen.has(code)) {
      seen.add(code);
      out.push(code);
      if (out.length >= 30) break;
    }
  }
  return out;
}

export function getVNNowParts(): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  minutesOfDay: number;
  todayIso: string;
  dayKey: string;
} {
  const now = new Date();
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const getNum = (type: string, fallback: number) => {
      const v = Number(parts.find((p) => p.type === type)?.value);
      return Number.isFinite(v) ? v : fallback;
    };
    const year = getNum('year', now.getFullYear());
    const month = getNum('month', now.getMonth() + 1);
    const day = getNum('day', now.getDate());
    let hour = getNum('hour', now.getHours());
    if (hour === 24) hour = 0;
    const minute = getNum('minute', now.getMinutes());
    const dd = String(day).padStart(2, '0');
    const mm = String(month).padStart(2, '0');
    return {
      year,
      month,
      day,
      hour,
      minute,
      minutesOfDay: hour * 60 + minute,
      todayIso: `${year}-${mm}-${dd}`,
      dayKey: `${dd}-${mm}`,
    };
  } catch {
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const day = now.getDate();
    const hour = now.getHours();
    const minute = now.getMinutes();
    const dd = String(day).padStart(2, '0');
    const mm = String(month).padStart(2, '0');
    return {
      year,
      month,
      day,
      hour,
      minute,
      minutesOfDay: hour * 60 + minute,
      todayIso: `${year}-${mm}-${dd}`,
      dayKey: `${dd}-${mm}`,
    };
  }
}

export function addDaysToIso(isoDate: string, deltaDays: number): string {
  const base = DATE_ISO_REGEX.test(isoDate) ? isoDate : getVNNowParts().todayIso;
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function formatIsoDateVN(isoDate?: string): string {
  if (!isoDate || !DATE_ISO_REGEX.test(isoDate)) return '';
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

function getActorIdentity(actorOverride?: { code?: string; name?: string } | null): {
  actorCode: string;
  actorName: string;
  updatedByUid: string;
} {
  const persisted = readPersistedUserSync();
  const actorCode = sanitizeCode(actorOverride?.code || persisted?.code || 'ADMIN');
  const actorName =
    (actorOverride?.name || persisted?.name || actorCode).trim().slice(0, 100) || actorCode;
  const firebaseActor = auth.currentUser;
  if (firebaseActor && firebaseActor.emailVerified) {
    return {
      actorCode,
      actorName,
      updatedByUid: firebaseActor.uid,
    };
  }
  return {
    actorCode,
    actorName,
    updatedByUid: `staff_${actorCode}`,
  };
}

function normalizeReminder(raw: unknown): StoreReminderItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<StoreReminderItem>;
  const id =
    typeof obj.id === 'string'
      ? obj.id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)
      : '';
  const content = typeof obj.content === 'string' ? obj.content.trim().slice(0, 400) : '';
  const rawPriority = obj.priority;
  const priority: ReminderPriority =
    rawPriority === 'urgent' || rawPriority === 'important' ? rawPriority : 'normal';
  const done = Boolean(obj.done);

  const rawRepeat = obj.repeatType;
  const repeatType: ReminderRepeatType =
    rawRepeat === 'daily' || rawRepeat === 'weekly' || rawRepeat === 'monthly'
      ? rawRepeat
      : 'once';

  const dueDate = sanitizeDateIso(obj.dueDate);
  const notifyEnabled = typeof obj.notifyEnabled === 'boolean' ? obj.notifyEnabled : true;
  const assigneeCodes = sanitizeAssigneeCodes(obj.assigneeCodes);
  const assigneeType: ReminderAssigneeType =
    obj.assigneeType === 'staff' && assigneeCodes.length > 0 ? 'staff' : 'all';

  const doneDateIso = sanitizeDateIso(obj.doneDateIso);
  const completedByCode = sanitizeOptionalCode(obj.completedByCode);
  const completedByName =
    typeof obj.completedByName === 'string' ? obj.completedByName.trim().slice(0, 100) : '';
  const completedAtIso =
    typeof obj.completedAtIso === 'string' ? obj.completedAtIso.trim().slice(0, 64) : '';
  const postponedCount =
    typeof obj.postponedCount === 'number' && Number.isFinite(obj.postponedCount)
      ? Math.max(0, Math.min(999, Math.floor(obj.postponedCount)))
      : 0;

  const createdByCode =
    typeof obj.createdByCode === 'string' ? sanitizeCode(obj.createdByCode) : 'ADMIN';
  const createdByName =
    typeof obj.createdByName === 'string' && obj.createdByName.trim()
      ? obj.createdByName.trim().slice(0, 100)
      : createdByCode;
  const createdAtIso =
    typeof obj.createdAtIso === 'string' && obj.createdAtIso.length >= 10
      ? obj.createdAtIso.slice(0, 64)
      : new Date().toISOString();

  if (id.length < 4 || !content) return null;
  return {
    id,
    content,
    priority,
    done,
    repeatType,
    dueDate,
    notifyEnabled,
    assigneeType,
    assigneeCodes: assigneeType === 'staff' ? assigneeCodes : [],
    doneDateIso,
    completedByCode,
    completedByName,
    completedAtIso,
    postponedCount,
    createdByName,
    createdByCode,
    createdAtIso,
  };
}

/**
 * Checks whether a reminder is currently completed for the given Vietnam calendar date (YYYY-MM-DD).
 * - One-time reminders stay done once checked.
 * - Repeating reminders stay done for the day/cycle they were completed, then automatically reactivate.
 */
export function isReminderCompletedForDate(
  item: StoreReminderItem,
  todayIso: string = getVNNowParts().todayIso
): boolean {
  if (!item.done) return false;
  if (item.repeatType === 'once') return true;
  if (!item.doneDateIso) return true;

  if (item.repeatType === 'daily') {
    return item.doneDateIso >= todayIso;
  }

  if (item.repeatType === 'weekly') {
    const [dy, dm, dd] = item.doneDateIso.split('-').map(Number);
    const [ty, tm, td] = todayIso.split('-').map(Number);
    const doneMs = Date.UTC(dy, dm - 1, dd);
    const todayMs = Date.UTC(ty, tm - 1, td);
    const diffDays = Math.floor((todayMs - doneMs) / (24 * 60 * 60 * 1000));
    return diffDays < 7;
  }

  if (item.repeatType === 'monthly') {
    return item.doneDateIso.slice(0, 7) >= todayIso.slice(0, 7);
  }

  return item.done;
}

/**
 * Checks whether a reminder should actively notify on todayIso:
 * - Not completed for today
 * - notifyEnabled is true
 * - For 'once': dueDate is empty OR dueDate <= todayIso (if postponed to future date, pauses until dueDate!)
 * - For 'daily': dueDate is empty OR dueDate <= todayIso
 * - For 'weekly': dueDate is empty OR (dueDate <= todayIso AND weekday matches dueDate's weekday)
 * - For 'monthly': dueDate is empty OR (dueDate <= todayIso AND day-of-month matches dueDate's day)
 */
export function isReminderScheduledForDate(
  item: StoreReminderItem,
  todayIso: string = getVNNowParts().todayIso
): boolean {
  if (isReminderCompletedForDate(item, todayIso)) return false;
  if (item.dueDate && item.dueDate > todayIso) {
    return false;
  }
  if (!item.dueDate || item.repeatType === 'once' || item.repeatType === 'daily') {
    return true;
  }

  const [sy, sm, sd] = item.dueDate.split('-').map(Number);
  const [ty, tm, td] = todayIso.split('-').map(Number);

  if (item.repeatType === 'weekly') {
    const startDow = new Date(Date.UTC(sy, sm - 1, sd)).getUTCDay();
    const todayDow = new Date(Date.UTC(ty, tm - 1, td)).getUTCDay();
    return startDow === todayDow;
  }

  if (item.repeatType === 'monthly') {
    const daysInTodayMonth = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
    const targetDay = Math.min(sd, daysInTodayMonth);
    return td === targetDay;
  }

  return true;
}

export function isReminderVisibleToUser(
  item: StoreReminderItem,
  user: AuthUser | null
): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (item.assigneeType === 'all' || item.assigneeCodes.length === 0) return true;
  const userCode = sanitizeCode(user.code);
  return item.assigneeCodes.some((c) => c.toUpperCase() === userCode);
}

/**
 * Checks whether the current user should receive notifications for this reminder.
 * Admin is the task assigner and therefore does not receive reminder notifications.
 * Staff receive store-wide reminders + reminders explicitly assigned to their code.
 */
export function isReminderTargetedForNotification(
  item: StoreReminderItem,
  user: AuthUser | null
): boolean {
  if (!user) return false;
  if (user.role === 'admin') return false;
  if (item.assigneeType === 'all' || item.assigneeCodes.length === 0) return true;
  const userCode = sanitizeCode(user.code);
  return item.assigneeCodes.some((c) => c.toUpperCase() === userCode);
}

/**
 * Resolves the logged-in user's work shift for today from the live WorkScheduleStore
 * and returns their 5 evenly spaced shift notification slots.
 */
export function getEmployeeShiftWindowForToday(
  user: AuthUser | null,
  scheduleStore: WorkScheduleStore,
  scheduleYear: number,
  scheduleMonth: number
): EmployeeShiftWindowInfo {
  const vn = getVNNowParts();
  const effectiveStore =
    scheduleYear === vn.year && scheduleMonth === vn.month
      ? scheduleStore
      : loadWorkScheduleStore(vn.year, vn.month, scheduleStore.staff);

  if (!user) {
    return {
      shiftCode: '',
      shiftLabel: 'Chưa đăng nhập',
      windowLabel: '—',
      startMinutes: 0,
      endMinutes: 0,
      isWorkingToday: false,
      isCurrentlyInShift: false,
      slots: [],
      nowMinutes: vn.minutesOfDay,
      todayIso: vn.todayIso,
      dayKey: vn.dayKey,
    };
  }

  const userCodeUpper = sanitizeCode(user.code);
  const userNameKey = normalizeNameKey(user.name);

  const matchedMember = effectiveStore.staff.find(
    (m) =>
      m.code.trim().toUpperCase() === userCodeUpper ||
      m.id.trim().toUpperCase() === userCodeUpper ||
      (userNameKey && normalizeNameKey(m.name) === userNameKey)
  );

  let shift: ShiftCode = '';
  if (matchedMember) {
    const cellKey = `${matchedMember.id}__${vn.dayKey}`;
    shift = (effectiveStore.shifts[cellKey] || '') as ShiftCode;
  }

  if (shift === 'S' || shift === 'HC2') {
    const inShift =
      vn.minutesOfDay >= MORNING_SHIFT_START_MIN && vn.minutesOfDay <= MORNING_SHIFT_END_MIN;
    return {
      shiftCode: shift,
      shiftLabel: shift === 'HC2' ? 'Ca HC2 (Sáng)' : 'Ca Sáng',
      windowLabel: '08:30 – 16:00',
      startMinutes: MORNING_SHIFT_START_MIN,
      endMinutes: MORNING_SHIFT_END_MIN,
      isWorkingToday: true,
      isCurrentlyInShift: inShift,
      slots: MORNING_SHIFT_SLOTS,
      nowMinutes: vn.minutesOfDay,
      todayIso: vn.todayIso,
      dayKey: vn.dayKey,
    };
  }

  if (shift === 'C') {
    const inShift =
      vn.minutesOfDay >= AFTERNOON_SHIFT_START_MIN && vn.minutesOfDay <= AFTERNOON_SHIFT_END_MIN;
    return {
      shiftCode: 'C',
      shiftLabel: 'Ca Chiều',
      windowLabel: '14:30 – 21:30',
      startMinutes: AFTERNOON_SHIFT_START_MIN,
      endMinutes: AFTERNOON_SHIFT_END_MIN,
      isWorkingToday: true,
      isCurrentlyInShift: inShift,
      slots: AFTERNOON_SHIFT_SLOTS,
      nowMinutes: vn.minutesOfDay,
      todayIso: vn.todayIso,
      dayKey: vn.dayKey,
    };
  }

  if (shift === 'FULL') {
    const inShift =
      vn.minutesOfDay >= MORNING_SHIFT_START_MIN && vn.minutesOfDay <= AFTERNOON_SHIFT_END_MIN;
    return {
      shiftCode: 'FULL',
      shiftLabel: 'Ca Full',
      windowLabel: '08:30 – 21:30',
      startMinutes: MORNING_SHIFT_START_MIN,
      endMinutes: AFTERNOON_SHIFT_END_MIN,
      isWorkingToday: true,
      isCurrentlyInShift: inShift,
      slots: FULL_SHIFT_SLOTS,
      nowMinutes: vn.minutesOfDay,
      todayIso: vn.todayIso,
      dayKey: vn.dayKey,
    };
  }

  if (shift === 'OFF' || shift === 'P') {
    return {
      shiftCode: shift,
      shiftLabel: shift === 'P' ? 'Nghỉ phép' : 'Nghỉ OFF',
      windowLabel: 'Không trong ca làm',
      startMinutes: 0,
      endMinutes: 0,
      isWorkingToday: false,
      isCurrentlyInShift: false,
      slots: [],
      nowMinutes: vn.minutesOfDay,
      todayIso: vn.todayIso,
      dayKey: vn.dayKey,
    };
  }

  // Admin account not listed as a shift row in schedule monitors store hours (08:30–21:30)
  if (!matchedMember && user.role === 'admin') {
    const inShift =
      vn.minutesOfDay >= MORNING_SHIFT_START_MIN && vn.minutesOfDay <= AFTERNOON_SHIFT_END_MIN;
    return {
      shiftCode: 'ADMIN_DEFAULT',
      shiftLabel: 'Giờ mở cửa (Quản lý)',
      windowLabel: '08:30 – 21:30',
      startMinutes: MORNING_SHIFT_START_MIN,
      endMinutes: AFTERNOON_SHIFT_END_MIN,
      isWorkingToday: true,
      isCurrentlyInShift: inShift,
      slots: FULL_SHIFT_SLOTS,
      nowMinutes: vn.minutesOfDay,
      todayIso: vn.todayIso,
      dayKey: vn.dayKey,
    };
  }

  return {
    shiftCode: '',
    shiftLabel: 'Chưa xếp ca hôm nay',
    windowLabel: 'Không trong ca làm',
    startMinutes: 0,
    endMinutes: 0,
    isWorkingToday: false,
    isCurrentlyInShift: false,
    slots: [],
    nowMinutes: vn.minutesOfDay,
    todayIso: vn.todayIso,
    dayKey: vn.dayKey,
  };
}

// ==================== NOTIFICATION SLOT TRACKING ====================

interface NotifiedSlotsStore {
  dateIso: string;
  /** Map of `${userCode}__${reminderId}` -> array of slot keys (e.g. "0", "1", "new") */
  fired: Record<string, string[]>;
}

function readNotifiedSlotsStore(todayIso: string): NotifiedSlotsStore {
  try {
    if (typeof localStorage === 'undefined') return { dateIso: todayIso, fired: {} };
    const raw = localStorage.getItem(NOTIFIED_SLOTS_KEY);
    if (!raw) return { dateIso: todayIso, fired: {} };
    const parsed = JSON.parse(raw) as Partial<NotifiedSlotsStore>;
    if (!parsed || parsed.dateIso !== todayIso || !parsed.fired || typeof parsed.fired !== 'object') {
      return { dateIso: todayIso, fired: {} };
    }
    return { dateIso: todayIso, fired: parsed.fired };
  } catch {
    return { dateIso: todayIso, fired: {} };
  }
}

function writeNotifiedSlotsStore(store: NotifiedSlotsStore): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(NOTIFIED_SLOTS_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}

export function getFiredReminderSlotsForToday(
  userCode: string,
  reminderId: string,
  todayIso: string = getVNNowParts().todayIso
): string[] {
  const store = readNotifiedSlotsStore(todayIso);
  const key = `${sanitizeCode(userCode)}__${reminderId}`;
  return Array.isArray(store.fired[key]) ? store.fired[key] : [];
}

export function markReminderSlotFired(
  userCode: string,
  reminderId: string,
  slotKey: string,
  todayIso: string = getVNNowParts().todayIso
): void {
  const store = readNotifiedSlotsStore(todayIso);
  const key = `${sanitizeCode(userCode)}__${reminderId}`;
  const current = Array.isArray(store.fired[key]) ? store.fired[key] : [];
  if (!current.includes(slotKey)) {
    store.fired[key] = [...current, slotKey];
    writeNotifiedSlotsStore(store);
  }
}

export function readReminderDeviceNotifEnabled(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    return localStorage.getItem(DEVICE_NOTIF_PREF_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeReminderDeviceNotifEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(DEVICE_NOTIF_PREF_KEY, enabled ? 'on' : 'off');
  } catch {
    // ignore
  }
}

export async function showBrowserReminderNotification(params: {
  reminder: StoreReminderItem;
  slotLabel: string;
  shiftLabel: string;
  tag: string;
}): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  if (!readReminderDeviceNotifEnabled()) return;

  const { reminder, slotLabel, shiftLabel, tag } = params;
  const priorityTag =
    reminder.priority === 'urgent'
      ? '🔴 GẤP · '
      : reminder.priority === 'important'
        ? '🟡 QUAN TRỌNG · '
        : '';
  const scopeTag = reminder.assigneeType === 'staff' ? 'Việc riêng của bạn' : 'Toàn cửa hàng';
  const title = `${priorityTag}Nhắc nhở (${slotLabel})`;
  const body = `${reminder.content}\n[${scopeTag} · ${shiftLabel}]`;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon: '/icons/icon-192x192.png',
          badge: '/icons/icon-192x192.png',
          tag,
          silent: false,
          data: {
            url: '/?module=reminders',
            module: 'reminders',
          },
        });
        return;
      }
    }
    const notif = new Notification(title, {
      body,
      icon: '/icons/icon-192x192.png',
      tag,
    });
    notif.onclick = () => {
      window.focus();
      notif.close();
    };
  } catch {
    // Fallback handled by in-app reminder banner
  }
}

// ==================== FIRESTORE CRUD & SYNC ====================

export function readCachedReminders(): StoreReminderItem[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(LOCAL_CACHE_KEY) || localStorage.getItem(LEGACY_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeReminder)
      .filter((x): x is StoreReminderItem => x !== null)
      .slice(0, MAX_REMINDERS);
  } catch {
    return [];
  }
}

function writeCachedReminders(items: StoreReminderItem[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(items.slice(0, MAX_REMINDERS)));
  } catch {
    // ignore storage quota errors
  }
}

export function subscribeStoreReminders(
  onUpdate: (items: StoreReminderItem[]) => void,
  onError?: (err: FirestoreError) => void
): () => void {
  const ref = doc(db, REMINDERS_COLLECTION, STORE_ID);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        writeCachedReminders([]);
        onUpdate([]);
        return;
      }
      const data = snap.data() as { items?: unknown[] };
      const normalized = Array.isArray(data.items)
        ? data.items
            .map(normalizeReminder)
            .filter((x): x is StoreReminderItem => x !== null)
            .slice(0, MAX_REMINDERS)
        : [];
      writeCachedReminders(normalized);
      onUpdate(normalized);
    },
    (err) => {
      onError?.(err);
    }
  );
}

function serializeReminderForFirestore(item: StoreReminderItem): Record<string, unknown> {
  return {
    id: item.id,
    content: item.content,
    priority: item.priority,
    done: item.done,
    repeatType: item.repeatType,
    dueDate: item.dueDate,
    notifyEnabled: item.notifyEnabled,
    assigneeType: item.assigneeType,
    assigneeCodes: item.assigneeType === 'staff' ? item.assigneeCodes : [],
    doneDateIso: item.doneDateIso,
    completedByCode: item.completedByCode,
    completedByName: item.completedByName,
    completedAtIso: item.completedAtIso,
    postponedCount: item.postponedCount,
    createdByName: item.createdByName,
    createdByCode: item.createdByCode,
    createdAtIso: item.createdAtIso,
  };
}

async function mutateReminders(
  mutator: (current: StoreReminderItem[]) => StoreReminderItem[],
  actor?: { code?: string; name?: string } | null
): Promise<StoreReminderItem[]> {
  const { actorCode, updatedByUid } = getActorIdentity(actor);
  const ref = doc(db, REMINDERS_COLLECTION, STORE_ID);

  try {
    const result = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const existingItems =
        snap.exists() && Array.isArray(snap.data().items)
          ? (snap.data().items as unknown[])
              .map(normalizeReminder)
              .filter((x): x is StoreReminderItem => x !== null)
          : [];
      const nextItems = mutator(existingItems).slice(0, MAX_REMINDERS);
      const serializedItems = nextItems.map(serializeReminderForFirestore);

      if (!snap.exists()) {
        tx.set(ref, {
          storeId: STORE_ID,
          revision: 1,
          items: serializedItems,
          updatedByCode: actorCode,
          updatedByUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const currentRevision =
          typeof snap.data().revision === 'number' && snap.data().revision >= 1
            ? snap.data().revision
            : 1;
        tx.update(ref, {
          revision: currentRevision + 1,
          items: serializedItems,
          updatedByCode: actorCode,
          updatedByUid,
          updatedAt: serverTimestamp(),
        });
      }
      return nextItems;
    });
    writeCachedReminders(result);
    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${REMINDERS_COLLECTION}/${STORE_ID}`);
  }
}

export async function addStoreReminder(
  payloadOrContent: CreateReminderPayload | string,
  priorityOrActor?: ReminderPriority | { code?: string; name?: string } | null,
  maybeActor?: { code?: string; name?: string } | null
): Promise<StoreReminderItem[]> {
  let payload: CreateReminderPayload;
  let actor: { code?: string; name?: string } | null | undefined;

  if (typeof payloadOrContent === 'string') {
    payload = {
      content: payloadOrContent,
      priority:
        priorityOrActor === 'urgent' || priorityOrActor === 'important'
          ? priorityOrActor
          : 'normal',
      repeatType: 'once',
      dueDate: getVNNowParts().todayIso,
      notifyEnabled: true,
      assigneeType: 'all',
      assigneeCodes: [],
    };
    actor = maybeActor;
  } else {
    payload = payloadOrContent;
    actor =
      priorityOrActor && typeof priorityOrActor === 'object' ? priorityOrActor : maybeActor;
  }

  const cleaned = payload.content.trim().slice(0, 400);
  if (!cleaned) {
    throw new Error('Nội dung nhắc nhở không được để trống.');
  }

  const { actorCode, actorName } = getActorIdentity(actor);
  const id = `rem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const repeatType: ReminderRepeatType =
    payload.repeatType === 'daily' ||
    payload.repeatType === 'weekly' ||
    payload.repeatType === 'monthly'
      ? payload.repeatType
      : 'once';
  const assigneeCodes = sanitizeAssigneeCodes(payload.assigneeCodes);
  const assigneeType: ReminderAssigneeType =
    payload.assigneeType === 'staff' && assigneeCodes.length > 0 ? 'staff' : 'all';
  const dueDate = sanitizeDateIso(payload.dueDate);

  const newItem: StoreReminderItem = {
    id,
    content: cleaned,
    priority:
      payload.priority === 'urgent' || payload.priority === 'important'
        ? payload.priority
        : 'normal',
    done: false,
    repeatType,
    dueDate,
    notifyEnabled: payload.notifyEnabled !== false,
    assigneeType,
    assigneeCodes: assigneeType === 'staff' ? assigneeCodes : [],
    doneDateIso: '',
    completedByCode: '',
    completedByName: '',
    completedAtIso: '',
    postponedCount: 0,
    createdByName: actorName,
    createdByCode: actorCode,
    createdAtIso: new Date().toISOString(),
  };

  return mutateReminders((current) => [newItem, ...current], actor);
}

export async function toggleStoreReminderDone(
  id: string,
  actor?: { code?: string; name?: string } | null
): Promise<StoreReminderItem[]> {
  const { actorCode, actorName } = getActorIdentity(actor);
  const todayIso = getVNNowParts().todayIso;
  const nowIso = new Date().toISOString();

  return mutateReminders(
    (current) =>
      current.map((item) => {
        if (item.id !== id) return item;
        const currentlyCompleted = isReminderCompletedForDate(item, todayIso);
        const nextDone = !currentlyCompleted;
        return {
          ...item,
          done: nextDone,
          doneDateIso: nextDone ? todayIso : '',
          completedByCode: nextDone ? actorCode : '',
          completedByName: nextDone ? actorName : '',
          completedAtIso: nextDone ? nowIso : '',
        };
      }),
    actor
  );
}

export async function postponeStoreReminder(
  id: string,
  nextDueDate: string,
  actor?: { code?: string; name?: string } | null
): Promise<StoreReminderItem[]> {
  const cleanDate = sanitizeDateIso(nextDueDate);
  if (!cleanDate) {
    throw new Error('Vui lòng chọn ngày hẹn hoàn thành hợp lệ.');
  }
  return mutateReminders(
    (current) =>
      current.map((item) => {
        if (item.id !== id) return item;
        return {
          ...item,
          dueDate: cleanDate,
          done: false,
          doneDateIso: '',
          postponedCount: Math.min(999, (item.postponedCount || 0) + 1),
        };
      }),
    actor
  );
}

export async function updateStoreReminder(
  id: string,
  payloadOrContent: UpdateReminderPayload | string,
  priorityOrActor?: ReminderPriority | { code?: string; name?: string } | null,
  maybeActor?: { code?: string; name?: string } | null
): Promise<StoreReminderItem[]> {
  let payload: UpdateReminderPayload;
  let actor: { code?: string; name?: string } | null | undefined;

  if (typeof payloadOrContent === 'string') {
    payload = {
      content: payloadOrContent,
      priority:
        priorityOrActor === 'urgent' || priorityOrActor === 'important'
          ? priorityOrActor
          : 'normal',
    };
    actor = maybeActor;
  } else {
    payload = payloadOrContent;
    actor =
      priorityOrActor && typeof priorityOrActor === 'object' ? priorityOrActor : maybeActor;
  }

  const cleaned = payload.content.trim().slice(0, 400);
  if (!cleaned) {
    throw new Error('Nội dung nhắc nhở không được để trống.');
  }

  return mutateReminders(
    (current) =>
      current.map((item) => {
        if (item.id !== id) return item;
        const nextRepeat: ReminderRepeatType =
          payload.repeatType === 'daily' ||
          payload.repeatType === 'weekly' ||
          payload.repeatType === 'monthly' ||
          payload.repeatType === 'once'
            ? payload.repeatType
            : item.repeatType;
        const nextDueDate =
          payload.dueDate !== undefined ? sanitizeDateIso(payload.dueDate) : item.dueDate;
        const nextNotify =
          typeof payload.notifyEnabled === 'boolean'
            ? payload.notifyEnabled
            : item.notifyEnabled;
        const nextAssigneeCodes =
          payload.assigneeCodes !== undefined
            ? sanitizeAssigneeCodes(payload.assigneeCodes)
            : item.assigneeCodes;
        const nextAssigneeType: ReminderAssigneeType =
          payload.assigneeType !== undefined
            ? payload.assigneeType === 'staff' && nextAssigneeCodes.length > 0
              ? 'staff'
              : 'all'
            : item.assigneeType;

        return {
          ...item,
          content: cleaned,
          priority:
            payload.priority === 'urgent' || payload.priority === 'important'
              ? payload.priority
              : 'normal',
          repeatType: nextRepeat,
          dueDate: nextDueDate,
          notifyEnabled: nextNotify,
          assigneeType: nextAssigneeType,
          assigneeCodes: nextAssigneeType === 'staff' ? nextAssigneeCodes : [],
        };
      }),
    actor
  );
}

export async function deleteStoreReminder(
  id: string,
  actor?: { code?: string; name?: string } | null
): Promise<StoreReminderItem[]> {
  return mutateReminders((current) => current.filter((item) => item.id !== id), actor);
}
