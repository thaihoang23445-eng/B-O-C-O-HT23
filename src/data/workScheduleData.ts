export type ShiftCode = '' | 'S' | 'C' | 'OFF' | 'FULL' | 'P' | 'HC2';

export type ScheduleSubMode = 'staff' | 'jeweler';

export type WeekTabId = 'w1' | 'w2' | 'w3' | 'w4' | 'w5' | 'w6' | 'all';

export interface ScheduleStaffMember {
  id: string;
  name: string;
  code: string;
  phone?: string;
}

export const DEFAULT_STAFF_PHONES: Record<string, string> = {
  HTJ1231: '0972975637',
};

export function sanitizeStaffPhone(raw?: string | null): string {
  return String(raw ?? '')
    .replace(/[^0-9+\s.\-()]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 32);
}

export function toDialablePhone(raw?: string | null): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  return hasPlus ? `+${digits}` : digits;
}

export function getDefaultStaffPhone(code?: string | null, name?: string | null): string {
  const cleanCode = String(code || '').trim().toUpperCase();
  if (cleanCode && DEFAULT_STAFF_PHONES[cleanCode]) {
    return DEFAULT_STAFF_PHONES[cleanCode];
  }
  const cleanName = normalizeScheduleNameKey(String(name || ''));
  if (cleanName === 'lam dao thang') {
    return DEFAULT_STAFF_PHONES.HTJ1231;
  }
  return '';
}

export function resolveStaffPhone(item: {
  code?: string;
  name?: string;
  phone?: unknown;
}): string {
  if (typeof item.phone === 'string') {
    return sanitizeStaffPhone(item.phone);
  }
  return getDefaultStaffPhone(item.code, item.name);
}

export const STORE_DEPARTMENT_NAME = 'HT23 - 102 Quang Trung';

export const JEWELER_STAFF: ScheduleStaffMember = {
  id: 'HTJ1266',
  name: 'Nguyễn Công Hậu',
  code: 'HTJ1266',
  phone: '',
};

export interface ScheduleDayInfo {
  day: number; // 1..31
  month: number; // 1..12
  year: number;
  key: string; // "01-12" .. "03-01"
  iso: string; // "2026-12-01" .. "2027-01-03"
  weekdayLabel: string; // "Thứ Hai" .. "Chủ Nhật"
  isWeekend: boolean;
}

export interface ScheduleWeekDef {
  id: Exclude<WeekTabId, 'all'>;
  label: string;
  startIso: string;
  endIso: string;
  days: ScheduleDayInfo[];
}

export interface WorkScheduleStore {
  staff: ScheduleStaffMember[];
  /** key: `${staffId}__${dayKey}` (e.g. "HTJ1231__07-12") -> ShiftCode */
  shifts: Record<string, ShiftCode>;
  /** key: `${staffId}__${dayKey}` -> registered ShiftCode shown as "ĐK: ..." */
  registrations: Record<string, ShiftCode>;
}

export const DEFAULT_SCHEDULE_YEAR = 2026;
export const DEFAULT_SCHEDULE_MONTH = 12;

export const WORK_SCHEDULE_STORAGE_KEY = 'ht23_work_schedule_t12_v1';

const WEEKDAY_NAMES = [
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
];

export function getScheduleSheetName(month: number): string {
  return `T${month}`;
}

export function getScheduleStorageKey(year: number, month: number): string {
  if (year === DEFAULT_SCHEDULE_YEAR && month === DEFAULT_SCHEDULE_MONTH) {
    return WORK_SCHEDULE_STORAGE_KEY;
  }
  return `ht23_work_schedule_${year}_${String(month).padStart(2, '0')}_v1`;
}

export function getScheduleLockStorageKey(year: number, month: number): string {
  if (year === DEFAULT_SCHEDULE_YEAR && month === DEFAULT_SCHEDULE_MONTH) {
    return 'ht23_work_schedule_locked_v1';
  }
  return `ht23_work_schedule_locked_${year}_${String(month).padStart(2, '0')}_v1`;
}

function buildScheduleDayInfoFromUtc(d: Date): ScheduleDayInfo {
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const dow = d.getUTCDay(); // 0=Sun..6=Sat
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return {
    day,
    month,
    year,
    key: `${dd}-${mm}`,
    iso: `${year}-${mm}-${dd}`,
    weekdayLabel: WEEKDAY_NAMES[dow],
    isWeekend: dow === 0 || dow === 6,
  };
}

/**
 * Generates all calendar days in any given (year, month) where month is 1..12.
 */
export function getMonthDays(year: number, month: number): ScheduleDayInfo[] {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: daysInMonth }, (_, idx) =>
    buildScheduleDayInfoFromUtc(new Date(Date.UTC(year, month - 1, idx + 1)))
  );
}

/**
 * Splits a month into full 7-day Monday–Sunday (Thứ 2 – Chủ Nhật) weeks with ZERO overlap across months.
 * Uses the ISO majority-days rule: each Monday–Sunday week belongs exclusively to the month
 * that contains at least 4 of its 7 days (equivalently, the month of its Thursday, days[3]).
 * Example:
 * - Dec 2026: Week 1 (30/11–06/12, Thu 03/12) ... Week 5 (28/12–03/01, Thu 31/12 — 4 days in Dec).
 * - Jan 2027: Week 1 (04–10/01, Thu 07/01) ... Week 4 (25–31/01, Thu 28/01) — never duplicates 28/12–03/01.
 */
export function getMonthWeeks(year: number, month: number): ScheduleWeekDef[] {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthEndMs = Date.UTC(year, month - 1, daysInMonth);
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0=Sun, 1=Mon..6=Sat
  const backDays = firstDow === 1 ? 0 : firstDow === 0 ? 6 : firstDow - 1;

  let curStartMs = Date.UTC(year, month - 1, 1 - backDays);
  const weeks: ScheduleWeekDef[] = [];
  let weekIdx = 1;

  while (curStartMs <= monthEndMs && weekIdx <= 6) {
    const days: ScheduleDayInfo[] = Array.from({ length: 7 }, (_, offset) => {
      const d = new Date(curStartMs);
      d.setUTCDate(d.getUTCDate() + offset);
      return buildScheduleDayInfoFromUtc(d);
    });

    // Thursday (index 3) determines which month owns the majority (>= 4/7) of days in this Mon–Sun week
    const thursday = days[3];
    if (thursday.year === year && thursday.month === month) {
      const firstDay = days[0];
      const lastDay = days[days.length - 1];
      const firstDd = String(firstDay.day).padStart(2, '0');
      const firstMm = String(firstDay.month).padStart(2, '0');
      const lastDd = String(lastDay.day).padStart(2, '0');
      const lastMm = String(lastDay.month).padStart(2, '0');

      const rangeText =
        firstDay.month === lastDay.month && firstDay.year === lastDay.year
          ? `${firstDd}–${lastDd}/${lastMm}`
          : `${firstDd}/${firstMm}–${lastDd}/${lastMm}`;

      weeks.push({
        id: `w${weekIdx}` as Exclude<WeekTabId, 'all'>,
        label: `Tuần ${weekIdx} (${rangeText})`,
        startIso: firstDay.iso,
        endIso: lastDay.iso,
        days,
      });
      weekIdx += 1;
    }

    const nextMonday = new Date(curStartMs);
    nextMonday.setUTCDate(nextMonday.getUTCDate() + 7);
    curStartMs = nextMonday.getTime();
  }

  return weeks;
}

export function getTodayVNParts(): { year: number; month: number; day: number; iso: string } {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const year = Number(parts.find((p) => p.type === 'year')?.value);
    const month = Number(parts.find((p) => p.type === 'month')?.value);
    const day = Number(parts.find((p) => p.type === 'day')?.value);
    if (year >= 2024 && year <= 2035 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        year,
        month,
        day,
        iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      };
    }
  } catch {
    // Fallback to device local clock
  }
  const now = new Date();
  const year = Math.min(2035, Math.max(2024, now.getFullYear()));
  const month = now.getMonth() + 1;
  const day = now.getDate();
  return {
    year,
    month,
    day,
    iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  };
}

/**
 * Returns the schedule (year, month) that owns today's Monday–Sunday week
 * (determined by that week's Thursday so carryover days like 01–03/01 open Dec Week 5).
 */
export function getCurrentScheduleMonthYear(): { year: number; month: number } {
  const { year, month, day } = getTodayVNParts();
  const todayUtc = new Date(Date.UTC(year, month - 1, day));
  const dow = todayUtc.getUTCDay(); // 0=Sun, 1=Mon..6=Sat
  const offsetToThu = dow === 0 ? -3 : 4 - dow;
  todayUtc.setUTCDate(todayUtc.getUTCDate() + offsetToThu);
  return {
    year: todayUtc.getUTCFullYear(),
    month: todayUtc.getUTCMonth() + 1,
  };
}

/**
 * Finds the best default week tab for a given month: always selects the week
 * containing today (Asia/Ho_Chi_Minh) if present in the month's weeks, otherwise Week 1.
 */
export function getDefaultWeekForMonth(
  year: number,
  month: number
): Exclude<WeekTabId, 'all'> {
  const weeks = getMonthWeeks(year, month);
  const today = getTodayVNParts();
  const matched = weeks.find((w) => w.days.some((d) => d.iso === today.iso));
  if (matched) return matched.id;
  return weeks[0]?.id || 'w1';
}

export function getAdjacentMonthYear(
  year: number,
  month: number,
  delta: -1 | 1
): { year: number; month: number } {
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
  };
}

export interface AdjacentMonthBoundaryInfo {
  prev: { year: number; month: number };
  next: { year: number; month: number };
  prevDayKeys: string[];
  nextDayKeys: string[];
}

/**
 * Finds calendar day keys (e.g. "01-01", "02-01", "03-01" for Jan 2027, or "30-11" for Nov 2026)
 * belonging to (year, month) whose weekly schedule lives in the previous or next month's weeks.
 */
export function getAdjacentMonthBoundaryInfo(
  year: number,
  month: number
): AdjacentMonthBoundaryInfo {
  const prev = getAdjacentMonthYear(year, month, -1);
  const next = getAdjacentMonthYear(year, month, 1);

  const prevDayKeys: string[] = [];
  for (const w of getMonthWeeks(prev.year, prev.month)) {
    for (const d of w.days) {
      if (d.year === year && d.month === month) {
        prevDayKeys.push(d.key);
      }
    }
  }

  const nextDayKeys: string[] = [];
  for (const w of getMonthWeeks(next.year, next.month)) {
    for (const d of w.days) {
      if (d.year === year && d.month === month) {
        nextDayKeys.push(d.key);
      }
    }
  }

  return { prev, next, prevDayKeys, nextDayKeys };
}

/**
 * Overlays shifts & registrations for cross-month carryover days (e.g. 01-01..03-01 stored in Dec Week 5)
 * into the target month's "Cả tháng" view without mutating or polluting the target month's saved document.
 */
export function mergeAdjacentMonthBoundarySchedule(
  targetStore: WorkScheduleStore,
  year: number,
  month: number,
  prevStore?: WorkScheduleStore | null,
  nextStore?: WorkScheduleStore | null
): WorkScheduleStore {
  const { prevDayKeys, nextDayKeys } = getAdjacentMonthBoundaryInfo(year, month);
  if (prevDayKeys.length === 0 && nextDayKeys.length === 0) {
    return targetStore;
  }

  let shifts: Record<string, ShiftCode> | null = null;
  let registrations: Record<string, ShiftCode> | null = null;

  const overlayFrom = (source: WorkScheduleStore | null | undefined, dayKeys: string[]) => {
    if (!source || dayKeys.length === 0) return;
    const keySet = new Set(dayKeys);
    for (const [entryKey, code] of Object.entries(source.shifts || {})) {
      if (!code) continue;
      const sepIdx = entryKey.lastIndexOf('__');
      if (sepIdx < 0) continue;
      const dayKey = entryKey.slice(sepIdx + 2);
      if (!keySet.has(dayKey)) continue;
      const existing = (shifts || targetStore.shifts)[entryKey];
      if (!existing) {
        if (!shifts) shifts = { ...targetStore.shifts };
        shifts[entryKey] = code;
      }
    }
    for (const [entryKey, code] of Object.entries(source.registrations || {})) {
      if (!code) continue;
      const sepIdx = entryKey.lastIndexOf('__');
      if (sepIdx < 0) continue;
      const dayKey = entryKey.slice(sepIdx + 2);
      if (!keySet.has(dayKey)) continue;
      const existing = (registrations || targetStore.registrations)[entryKey];
      if (!existing) {
        if (!registrations) registrations = { ...targetStore.registrations };
        registrations[entryKey] = code;
      }
    }
  };

  overlayFrom(prevStore, prevDayKeys);
  overlayFrom(nextStore, nextDayKeys);

  if (!shifts && !registrations) {
    return targetStore;
  }
  return {
    staff: targetStore.staff,
    shifts: shifts || targetStore.shifts,
    registrations: registrations || targetStore.registrations,
  };
}

export const DECEMBER_2026_DAYS: ScheduleDayInfo[] = getMonthDays(
  DEFAULT_SCHEDULE_YEAR,
  DEFAULT_SCHEDULE_MONTH
);

export const SCHEDULE_WEEKS: ScheduleWeekDef[] = getMonthWeeks(
  DEFAULT_SCHEDULE_YEAR,
  DEFAULT_SCHEDULE_MONTH
);

export const INITIAL_SCHEDULE_STAFF: ScheduleStaffMember[] = [
  { id: 'HTJ1231', name: 'Lâm Đạo Thắng', code: 'HTJ1231', phone: '0972975637' },
  { id: 'HTJ213', name: 'Võ Hồng Thu', code: 'HTJ213', phone: '' },
  { id: 'HTJ220', name: 'Lê Nguyễn Khả Nhi', code: 'HTJ220', phone: '' },
  { id: 'HTJ225', name: 'Nguyễn Thị Trúc Vy', code: 'HTJ225', phone: '' },
  { id: 'HTJ577', name: 'Đỗ Khánh Quỳnh', code: 'HTJ577', phone: '' },
  { id: 'HTJ1031', name: 'Nguyễn Thị Hà Trang', code: 'HTJ1031', phone: '' },
];

const INITIAL_SHIFT_MATRIX: Record<string, ShiftCode[]> = {
  // Days 01-12 through 13-12 (exact match to reference screenshots)
  HTJ1231: ['S', 'C', 'OFF', 'C', 'C', 'S', 'C', 'S', 'C', 'C', 'S', 'S', 'C'],
  HTJ213: ['S', 'S', 'C', 'C', 'S', 'C', 'S', 'C', 'S', 'C', 'S', 'C', 'S'],
  HTJ220: ['S', 'C', 'S', 'C', 'S', 'C', 'C', 'S', 'C', 'S', 'C', 'S', 'C'],
  HTJ225: ['C', 'S', 'C', 'S', 'C', 'S', 'S', 'C', 'S', 'C', 'C', 'S', 'S'],
  HTJ577: ['C', 'C', 'S', 'S', 'C', 'S', 'C', 'S', 'C', 'S', 'C', 'C', 'S'],
  HTJ1031: ['C', 'S', 'C', 'S', 'S', 'C', 'OFF', 'C', 'S', 'S', 'S', 'C', 'C'],
};

function buildInitialShifts(): Record<string, ShiftCode> {
  const map: Record<string, ShiftCode> = {};
  for (const [staffId, codes] of Object.entries(INITIAL_SHIFT_MATRIX)) {
    codes.forEach((code, idx) => {
      const dayKey = `${String(idx + 1).padStart(2, '0')}-12`;
      map[`${staffId}__${dayKey}`] = code;
    });
  }
  return map;
}

const INITIAL_REGISTRATIONS: Record<string, ShiftCode> = {
  'HTJ1231__17-12': 'OFF',
  'HTJ1231__18-12': 'OFF',
  'HTJ1231__19-12': 'OFF',
  'HTJ220__24-12': 'C',
};

export function buildInitialWorkSchedule(
  year: number = DEFAULT_SCHEDULE_YEAR,
  month: number = DEFAULT_SCHEDULE_MONTH,
  fallbackStaff?: ScheduleStaffMember[]
): WorkScheduleStore {
  if (year === DEFAULT_SCHEDULE_YEAR && month === DEFAULT_SCHEDULE_MONTH) {
    return {
      staff: INITIAL_SCHEDULE_STAFF.map((s) => ({ ...s })),
      shifts: buildInitialShifts(),
      registrations: { ...INITIAL_REGISTRATIONS },
    };
  }
  const baseStaff =
    fallbackStaff && fallbackStaff.length > 0 ? fallbackStaff : INITIAL_SCHEDULE_STAFF;
  return {
    staff: baseStaff.map((s) => ({ ...s })),
    shifts: {},
    registrations: {},
  };
}

export function isJewelerStaffMember(code?: string | null, name?: string | null): boolean {
  const cleanCode = String(code || '').trim().toUpperCase();
  if (cleanCode === JEWELER_STAFF.code) return true;
  const cleanName = normalizeScheduleNameKey(String(name || ''));
  return cleanName === 'nguyen cong hau';
}

export function getJewelerShiftForDay(
  shifts: Record<string, ShiftCode>,
  day: ScheduleDayInfo
): Exclude<ShiftCode, ''> {
  const key = `${JEWELER_STAFF.id}__${day.key}`;
  const saved = shifts[key];
  if (saved) return saved;
  return day.weekdayLabel === 'Chủ Nhật' ? 'OFF' : 'HC2';
}

export function loadWorkScheduleStore(
  year: number = DEFAULT_SCHEDULE_YEAR,
  month: number = DEFAULT_SCHEDULE_MONTH,
  fallbackStaff?: ScheduleStaffMember[]
): WorkScheduleStore {
  try {
    const raw = localStorage.getItem(getScheduleStorageKey(year, month));
    if (!raw) return buildInitialWorkSchedule(year, month, fallbackStaff);
    const parsed = JSON.parse(raw) as Partial<WorkScheduleStore>;
    if (!parsed || !Array.isArray(parsed.staff) || parsed.staff.length === 0) {
      return buildInitialWorkSchedule(year, month, fallbackStaff);
    }
    const filteredStaff = parsed.staff
      .filter((s) => !isJewelerStaffMember(s.code, s.name))
      .map((s) => ({
        ...s,
        phone: resolveStaffPhone(s),
      }));
    return {
      staff: filteredStaff.length > 0 ? filteredStaff : INITIAL_SCHEDULE_STAFF.map((s) => ({ ...s })),
      shifts: parsed.shifts && typeof parsed.shifts === 'object' ? parsed.shifts : {},
      registrations:
        parsed.registrations && typeof parsed.registrations === 'object'
          ? parsed.registrations
          : {},
    };
  } catch {
    return buildInitialWorkSchedule(year, month, fallbackStaff);
  }
}

function normalizeScheduleNameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Merges employee accounts (`code`, `name`) into `WorkScheduleStore.staff`
 * without losing existing shifts or registrations. Returns the original `store`
 * reference if no new staff or name updates are needed.
 */
export function mergeStaffIntoWorkSchedule(
  store: WorkScheduleStore,
  members: Array<{ code: string; name: string }>
): WorkScheduleStore {
  if (!store) {
    return store;
  }

  let changed = false;
  const nextStaff: ScheduleStaffMember[] = store.staff
    .filter((s) => {
      const excluded = isJewelerStaffMember(s.code, s.name);
      if (excluded) changed = true;
      return !excluded;
    })
    .map((s) => ({ ...s }));

  if (!Array.isArray(members) || members.length === 0) {
    return changed ? { ...store, staff: nextStaff } : store;
  }

  for (const raw of members) {
    const code = (raw.code || '').trim().toUpperCase();
    const name = (raw.name || '').trim();
    if (!code || !name) continue;
    if (isJewelerStaffMember(code, name)) continue;

    const codeIdx = nextStaff.findIndex((s) => s.code.trim().toUpperCase() === code);
    if (codeIdx >= 0) {
      if (nextStaff[codeIdx].name !== name) {
        nextStaff[codeIdx] = { ...nextStaff[codeIdx], name };
        changed = true;
      }
      continue;
    }

    const nameKey = normalizeScheduleNameKey(name);
    const nameIdx = nextStaff.findIndex(
      (s) => normalizeScheduleNameKey(s.name) === nameKey
    );
    if (nameIdx >= 0) {
      continue;
    }

    if (nextStaff.length >= 60) break;

    nextStaff.push({
      id: code,
      code,
      name,
      phone: getDefaultStaffPhone(code, name),
    });
    changed = true;
  }

  if (!changed) return store;

  return {
    ...store,
    staff: nextStaff,
  };
}

export function saveWorkScheduleStore(
  store: WorkScheduleStore,
  year: number = DEFAULT_SCHEDULE_YEAR,
  month: number = DEFAULT_SCHEDULE_MONTH
): void {
  try {
    localStorage.setItem(getScheduleStorageKey(year, month), JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}

export function loadScheduleLockedForMonth(year: number, month: number): boolean {
  try {
    return localStorage.getItem(getScheduleLockStorageKey(year, month)) === '1';
  } catch {
    return false;
  }
}

export function saveScheduleLockedForMonth(
  year: number,
  month: number,
  locked: boolean
): void {
  try {
    localStorage.setItem(getScheduleLockStorageKey(year, month), locked ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

/**
 * Removes locally cached Work Schedule & lock entries that are at least `minMonthsAgo`
 * calendar months older than `currentMonthId` (YYYY-MM).
 */
export function pruneExpiredLocalWorkSchedules(
  currentMonthId: string,
  minMonthsAgo = 2
): string[] {
  const mCur = currentMonthId.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!mCur) return [];
  const curSerial = Number(mCur[1]) * 12 + (Number(mCur[2]) - 1);
  const deletedMonths = new Set<string>();

  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;

      if (k === WORK_SCHEDULE_STORAGE_KEY || k === 'ht23_work_schedule_locked_v1') {
        const legacySerial = DEFAULT_SCHEDULE_YEAR * 12 + (DEFAULT_SCHEDULE_MONTH - 1);
        if (curSerial - legacySerial >= minMonthsAgo) {
          keysToRemove.push(k);
          deletedMonths.add(
            `${DEFAULT_SCHEDULE_YEAR}-${String(DEFAULT_SCHEDULE_MONTH).padStart(2, '0')}`
          );
        }
        continue;
      }

      const match =
        k.match(/^ht23_work_schedule_(\d{4})_(0[1-9]|1[0-2])_v1$/) ||
        k.match(/^ht23_work_schedule_locked_(\d{4})_(0[1-9]|1[0-2])_v1$/);
      if (match) {
        const y = Number(match[1]);
        const m = Number(match[2]);
        const serial = y * 12 + (m - 1);
        if (curSerial - serial >= minMonthsAgo) {
          keysToRemove.push(k);
          deletedMonths.add(`${y}-${String(m).padStart(2, '0')}`);
        }
      }
    }

    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }

  return Array.from(deletedMonths).sort((a, b) => b.localeCompare(a));
}
