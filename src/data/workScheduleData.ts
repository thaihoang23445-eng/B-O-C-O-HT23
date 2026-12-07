export type ShiftCode = '' | 'S' | 'C' | 'OFF' | 'FULL' | 'P';

export type WeekTabId = 'w1' | 'w2' | 'w3' | 'w4' | 'w5' | 'all';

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

export const WORK_SCHEDULE_STORAGE_KEY = 'ht23_work_schedule_t12_v1';

export const SCHEDULE_WEEKS: ScheduleWeekDef[] = [
  { id: 'w1', label: 'Tuần 1 (01–06/12)', startDay: 1, endDay: 6 },
  { id: 'w2', label: 'Tuần 2 (07–13/12)', startDay: 7, endDay: 13 },
  { id: 'w3', label: 'Tuần 3 (14–20/12)', startDay: 14, endDay: 20 },
  { id: 'w4', label: 'Tuần 4 (21–27/12)', startDay: 21, endDay: 27 },
  { id: 'w5', label: 'Tuần 5 (28–31/12)', startDay: 28, endDay: 31 },
];

const WEEKDAY_NAMES = [
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
];

/**
 * Generates all 31 days of December 2026 (Dec 1 = Thứ Ba, Dec 7 = Thứ Hai, matching screenshots).
 */
export const DECEMBER_2026_DAYS: ScheduleDayInfo[] = Array.from({ length: 31 }, (_, idx) => {
  const day = idx + 1;
  const d = new Date(Date.UTC(2026, 11, day));
  const dow = d.getUTCDay(); // 0=Sun..6=Sat
  const dd = String(day).padStart(2, '0');
  return {
    day,
    key: `${dd}-12`,
    iso: `2026-12-${dd}`,
    weekdayLabel: WEEKDAY_NAMES[dow],
    isWeekend: dow === 0 || dow === 6,
  };
});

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

export function buildInitialWorkSchedule(): WorkScheduleStore {
  return {
    staff: INITIAL_SCHEDULE_STAFF.map((s) => ({ ...s })),
    shifts: buildInitialShifts(),
    registrations: { ...INITIAL_REGISTRATIONS },
  };
}

export function loadWorkScheduleStore(): WorkScheduleStore {
  try {
    const raw = localStorage.getItem(WORK_SCHEDULE_STORAGE_KEY);
    if (!raw) return buildInitialWorkSchedule();
    const parsed = JSON.parse(raw) as Partial<WorkScheduleStore>;
    if (!parsed || !Array.isArray(parsed.staff) || parsed.staff.length === 0) {
      return buildInitialWorkSchedule();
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
    return buildInitialWorkSchedule();
  }
}

export function saveWorkScheduleStore(store: WorkScheduleStore): void {
  try {
    localStorage.setItem(WORK_SCHEDULE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota errors
  }
}
