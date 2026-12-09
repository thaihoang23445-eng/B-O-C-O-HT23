export type ShiftCode = '' | 'S' | 'C' | 'OFF' | 'FULL' | 'P';

export type WeekTabId = 'w1' | 'w2' | 'w3' | 'w4' | 'w5' | 'w6' | 'all';

export interface ScheduleStaffMember {
  id: string;
  name: string;
  code: string;
}

export interface ScheduleDayInfo {
  day: number; // 1..31
  key: string; // "01-12" .. "31-12"
  iso: string; // "2026-12-01" .. "2026-12-31"
  weekdayLabel: string; // "Thứ Hai" .. "Chủ Nhật"
  isWeekend: boolean;
}

export interface ScheduleWeekDef {
  id: Exclude<WeekTabId, 'all'>;
  label: string;
  startDay: number;
  endDay: number;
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

/**
 * Generates all days in any given (year, month) where month is 1..12.
 */
export function getMonthDays(year: number, month: number): ScheduleDayInfo[] {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  return Array.from({ length: daysInMonth }, (_, idx) => {
    const day = idx + 1;
    const d = new Date(Date.UTC(year, month - 1, day));
    const dow = d.getUTCDay(); // 0=Sun..6=Sat
    const dd = String(day).padStart(2, '0');
    return {
      day,
      key: `${dd}-${mm}`,
      iso: `${year}-${mm}-${dd}`,
      weekdayLabel: WEEKDAY_NAMES[dow],
      isWeekend: dow === 0 || dow === 6,
    };
  });
}

/**
 * Splits a month into Monday–Sunday weeks (matching Vietnamese calendar & T12 reference layout).
 * Week 1 runs from day 1 through the first Sunday; subsequent weeks run Mon–Sun through month end.
 */
export function getMonthWeeks(year: number, month: number): ScheduleWeekDef[] {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  const weeks: ScheduleWeekDef[] = [];

  let startDay = 1;
  let weekIdx = 1;

  while (startDay <= daysInMonth && weekIdx <= 6) {
    const dow = new Date(Date.UTC(year, month - 1, startDay)).getUTCDay(); // 0=Sun, 1=Mon..6=Sat
    const daysUntilSunday = dow === 0 ? 0 : 7 - dow;
    const endDay = Math.min(daysInMonth, startDay + daysUntilSunday);
    const startDd = String(startDay).padStart(2, '0');
    const endDd = String(endDay).padStart(2, '0');
    const rangeText = startDay === endDay ? `${startDd}/${mm}` : `${startDd}–${endDd}/${mm}`;

    weeks.push({
      id: `w${weekIdx}` as Exclude<WeekTabId, 'all'>,
      label: `Tuần ${weekIdx} (${rangeText})`,
      startDay,
      endDay,
    });

    startDay = endDay + 1;
    weekIdx += 1;
  }

  return weeks;
}

/**
 * Finds the best default week tab for a given month (week containing today if same month/year,
 * w2 for default Dec 2026, otherwise w1).
 */
export function getDefaultWeekForMonth(
  year: number,
  month: number
): Exclude<WeekTabId, 'all'> {
  const weeks = getMonthWeeks(year, month);
  const now = new Date();
  if (now.getFullYear() === year && now.getMonth() + 1 === month) {
    const todayDay = now.getDate();
    const matched = weeks.find((w) => todayDay >= w.startDay && todayDay <= w.endDay);
    if (matched) return matched.id;
  }
  if (year === DEFAULT_SCHEDULE_YEAR && month === DEFAULT_SCHEDULE_MONTH && weeks[1]) {
    return weeks[1].id;
  }
  return weeks[0]?.id || 'w1';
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
  { id: 'HTJ1231', name: 'Lâm Đạo Thắng', code: 'HTJ1231' },
  { id: 'HTJ213', name: 'Võ Hồng Thu', code: 'HTJ213' },
  { id: 'HTJ220', name: 'Lê Nguyễn Khả Nhi', code: 'HTJ220' },
  { id: 'HTJ225', name: 'Nguyễn Thị Trúc Vy', code: 'HTJ225' },
  { id: 'HTJ577', name: 'Đỗ Khánh Quỳnh', code: 'HTJ577' },
  { id: 'HTJ1031', name: 'Nguyễn Thị Hà Trang', code: 'HTJ1031' },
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
    return {
      staff: parsed.staff,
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
