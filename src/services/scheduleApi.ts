import type { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  DEFAULT_SCHEDULE_MONTH,
  DEFAULT_SCHEDULE_YEAR,
  type ScheduleStaffMember,
  type ShiftCode,
  type WorkScheduleStore,
} from '../data/workScheduleData';

const VALID_SHIFTS = new Set<ShiftCode>(['S', 'C', 'OFF', 'FULL', 'P']);

export interface CloudWorkScheduleResult {
  store: WorkScheduleStore;
  isLocked: boolean;
}

export interface SaveScheduleCloudResult {
  synced: boolean;
  reason?: 'not-signed-in' | 'permission-denied' | 'error';
  errorMessage?: string;
}

export function formatScheduleMonthId(
  year: number = DEFAULT_SCHEDULE_YEAR,
  month: number = DEFAULT_SCHEDULE_MONTH
): string {
  const safeYear = Math.min(2035, Math.max(2024, Math.trunc(year)));
  const safeMonth = Math.min(12, Math.max(1, Math.trunc(month)));
  return `${safeYear}-${String(safeMonth).padStart(2, '0')}`;
}

function normalizeShift(raw: unknown): ShiftCode {
  const s = String(raw ?? '')
    .trim()
    .toUpperCase();
  if (s === 'F' || s === 'FULL') return 'FULL';
  if (s === 'P' || s === 'PHÉP' || s === 'PHEP') return 'P';
  if (s === 'S' || s === 'C' || s === 'OFF') return s;
  return VALID_SHIFTS.has(s as ShiftCode) ? (s as ShiftCode) : '';
}

function sanitizeStaffCode(raw?: string | null): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return cleaned || 'HT23';
}

function sanitizeStaffName(raw?: string | null, fallback = 'Nhân viên HT23'): string {
  const cleaned = String(raw ?? '').trim().slice(0, 100);
  return cleaned || fallback;
}

function sanitizeStaffList(staff: ScheduleStaffMember[]): ScheduleStaffMember[] {
  const result: ScheduleStaffMember[] = [];
  const seen = new Set<string>();
  for (const item of staff) {
    if (result.length >= 60) break;
    const id = String(item.id || item.code || '')
      .trim()
      .slice(0, 64);
    const name = String(item.name || id)
      .trim()
      .slice(0, 100);
    const code = String(item.code || id)
      .trim()
      .slice(0, 32);
    if (!id || !name || !code || seen.has(id)) continue;
    seen.add(id);
    result.push({ id, name, code });
  }
  return result;
}

function sanitizeShiftMap(
  raw?: Record<string, unknown> | null
): Record<string, ShiftCode> {
  const cleaned: Record<string, ShiftCode> = {};
  if (!raw || typeof raw !== 'object') return cleaned;
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= 2500) break;
    const shift = normalizeShift(v);
    if (shift && k.trim()) {
      cleaned[k.trim()] = shift;
      count += 1;
    }
  }
  return cleaned;
}

function parseCloudScheduleDoc(data: Record<string, unknown>): CloudWorkScheduleResult | null {
  const rawStaff = Array.isArray(data.staff) ? data.staff : [];
  const staff = sanitizeStaffList(
    rawStaff
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .map((s) => ({
        id: String(s.id ?? ''),
        name: String(s.name ?? ''),
        code: String(s.code ?? ''),
      }))
  );
  if (staff.length === 0) return null;

  const shifts = sanitizeShiftMap(
    (data.shifts as Record<string, unknown> | undefined) || {}
  );
  const registrations = sanitizeShiftMap(
    (data.registrations as Record<string, unknown> | undefined) || {}
  );
  const isLocked = Boolean(data.isLocked);

  return {
    store: { staff, shifts, registrations },
    isLocked,
  };
}

export async function ensureScheduleMembership(
  user: User,
  staffInfo?: { code?: string; name?: string }
): Promise<void> {
  const path = `schedule_members/${user.uid}`;
  const memberRef = doc(db, 'schedule_members', user.uid);
  try {
    const snap = await getDoc(memberRef);
    const staffCode = sanitizeStaffCode(staffInfo?.code || user.email?.split('@')[0]);
    const staffName = sanitizeStaffName(staffInfo?.name || user.displayName || user.email);

    if (!snap.exists()) {
      await setDoc(memberRef, {
        uid: user.uid,
        staffCode,
        staffName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchWorkScheduleFromCloud(
  year: number = DEFAULT_SCHEDULE_YEAR,
  month: number = DEFAULT_SCHEDULE_MONTH
): Promise<CloudWorkScheduleResult | null> {
  if (!auth.currentUser) return null;
  const monthId = formatScheduleMonthId(year, month);
  const path = `work_schedules/${monthId}`;
  try {
    const snap = await getDoc(doc(db, 'work_schedules', monthId));
    if (!snap.exists()) return null;
    return parseCloudScheduleDoc(snap.data() as Record<string, unknown>);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribeWorkScheduleMonth(
  year: number,
  month: number,
  onData: (result: CloudWorkScheduleResult | null) => void,
  onError?: (error: unknown) => void
): () => void {
  const monthId = formatScheduleMonthId(year, month);
  const path = `work_schedules/${monthId}`;
  const ref = doc(db, 'work_schedules', monthId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(parseCloudScheduleDoc(snap.data() as Record<string, unknown>));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export async function saveWorkScheduleToCloud(params: {
  store: WorkScheduleStore;
  year?: number;
  month?: number;
  isLocked: boolean;
  updatedByCode?: string;
  updatedByName?: string;
  registrationOnly?: boolean;
}): Promise<SaveScheduleCloudResult> {
  const user = auth.currentUser;
  if (!user) {
    return { synced: false, reason: 'not-signed-in' };
  }

  const year = params.year ?? DEFAULT_SCHEDULE_YEAR;
  const month = params.month ?? DEFAULT_SCHEDULE_MONTH;
  const monthId = formatScheduleMonthId(year, month);
  const path = `work_schedules/${monthId}`;
  const scheduleRef = doc(db, 'work_schedules', monthId);

  const staff = sanitizeStaffList(params.store.staff);
  if (staff.length === 0) {
    return {
      synced: false,
      reason: 'error',
      errorMessage: 'Danh sách nhân viên không được để trống.',
    };
  }

  const shifts = sanitizeShiftMap(params.store.shifts);
  const registrations = sanitizeShiftMap(params.store.registrations);
  const updatedByCode = sanitizeStaffCode(params.updatedByCode || user.email?.split('@')[0]);

  try {
    await ensureScheduleMembership(user, {
      code: params.updatedByCode,
      name: params.updatedByName,
    });

    const existingSnap = await getDoc(scheduleRef);
    if (!existingSnap.exists()) {
      await setDoc(scheduleRef, {
        monthId,
        year: Math.trunc(year),
        month: Math.trunc(month),
        staff,
        shifts,
        registrations,
        isLocked: Boolean(params.isLocked),
        updatedByCode,
        updatedByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (params.registrationOnly) {
      await updateDoc(scheduleRef, {
        registrations,
        updatedByCode,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(scheduleRef, {
        staff,
        shifts,
        registrations,
        isLocked: Boolean(params.isLocked),
        updatedByCode,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    }

    return { synced: true };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : String(error);
    try {
      handleFirestoreError(error, OperationType.WRITE, path);
    } catch {
      // Logged structured Firestore error details above
    }

    if (
      rawMsg.toLowerCase().includes('permission') ||
      rawMsg.toLowerCase().includes('missing or insufficient permissions')
    ) {
      return {
        synced: false,
        reason: 'permission-denied',
        errorMessage:
          'Tài khoản Google này chưa có quyền sửa lịch đã khóa trên đám mây.',
      };
    }

    return {
      synced: false,
      reason: 'error',
      errorMessage: 'Không thể đồng bộ lên đám mây lúc này, dữ liệu đã lưu trên thiết bị.',
    };
  }
}
