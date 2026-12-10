import {
  getJewelerShiftForDay,
  getMonthDays,
  getMonthWeeks,
  JEWELER_STAFF,
  STORE_DEPARTMENT_NAME,
  type ShiftCode,
  type WeekTabId,
  type WorkScheduleStore,
} from '../data/workScheduleData';

/**
 * Maps internal ShiftCode to ERP Excel shift notation shown in the store template:
 * - S -> S2
 * - C -> C2
 * - OFF -> N
 * - FULL -> D
 * - HC2 -> HC2
 * - P -> S2 (staff weekly schedule) | P (jeweler monthly schedule)
 */
export function mapShiftToExcelCode(
  code?: ShiftCode | null,
  mode: 'staff' | 'jeweler' = 'staff'
): string {
  switch (code) {
    case 'S':
      return 'S2';
    case 'C':
      return 'C2';
    case 'OFF':
      return 'N';
    case 'FULL':
      return 'D';
    case 'HC2':
      return 'HC2';
    case 'P':
      return mode === 'staff' ? 'S2' : 'P';
    default:
      return '';
  }
}

export interface ScheduleExcelExportResult {
  fileName: string;
  title: string;
}

/**
 * Exports the weekly staff work schedule to an .xlsx file matching the HT23 ERP format:
 * - Row 1: A1 = "HT23 - Phân ca tuần {w} tháng {m} ({dd1}/{mm1} - {dd2}/{mm2})", E1 = "Ca kíp"
 * - Row 2: A2 = "STT", B2 = "Mã NV", C2 = "Họ tên NV", D2 = "Phòng ban", E2 = "Ngày phân ca"
 * - Row 3: E3..K3 = "{d}/{m}/{yyyy}"
 * - Row 4+: [STT, Mã NV, Họ tên NV, "HT23 - 102 Quang Trung", ...shiftCodes]
 */
export async function exportWeeklyStaffScheduleExcel(
  store: WorkScheduleStore,
  weekId: Exclude<WeekTabId, 'all'>,
  year: number,
  month: number
): Promise<ScheduleExcelExportResult> {
  const xlsxMod = await import('xlsx');
  const XLSX =
    ((xlsxMod as unknown as { default?: typeof xlsxMod }).default ?? xlsxMod) as typeof xlsxMod;

  const weeks = getMonthWeeks(year, month);
  const weekDef = weeks.find((w) => w.id === weekId) || weeks[0];
  if (!weekDef || weekDef.days.length === 0) {
    throw new Error('Không tìm thấy thông tin tuần để xuất file Excel.');
  }

  const weekNum = Number(weekDef.id.replace('w', '')) || 1;
  const firstDay = weekDef.days[0];
  const lastDay = weekDef.days[weekDef.days.length - 1];
  const dd1 = String(firstDay.day).padStart(2, '0');
  const mm1 = String(firstDay.month).padStart(2, '0');
  const dd2 = String(lastDay.day).padStart(2, '0');
  const mm2 = String(lastDay.month).padStart(2, '0');

  const title = `HT23 - Phân ca tuần ${weekNum} tháng ${month} (${dd1}/${mm1} - ${dd2}/${mm2})`;
  const dayCount = weekDef.days.length;

  const row1: Array<string | number> = [
    title,
    '',
    '',
    '',
    'Ca kíp',
    ...Array.from({ length: Math.max(0, dayCount - 1) }, () => ''),
  ];

  const row2: Array<string | number> = [
    'STT',
    'Mã NV',
    'Họ tên NV',
    'Phòng ban',
    'Ngày phân ca',
    ...Array.from({ length: Math.max(0, dayCount - 1) }, () => ''),
  ];

  const row3: Array<string | number> = [
    '',
    '',
    '',
    '',
    ...weekDef.days.map((d) => `${d.day}/${d.month}/${d.year}`),
  ];

  const staffRows: Array<Array<string | number>> = store.staff.map((member, idx) => [
    idx + 1,
    member.code,
    member.name,
    STORE_DEPARTMENT_NAME,
    ...weekDef.days.map((d) => {
      const rawCode = store.shifts[`${member.id}__${d.key}`] || '';
      return mapShiftToExcelCode(rawCode, 'staff');
    }),
  ]);

  const aoa: Array<Array<string | number>> = [row1, row2, row3, ...staffRows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);

  ws['!cols'] = [
    { wch: 10 }, // STT
    { wch: 11 }, // Mã NV
    { wch: 22 }, // Họ tên NV
    { wch: 24 }, // Phòng ban
    ...weekDef.days.map(() => ({ wch: 12 })),
  ];

  const wb = XLSX.utils.book_new();
  const sheetName = `Tuan_${weekNum}_T${month}`;
  XLSX.utils.book_append_sheet(wb, ws, sheetName);

  const fileName = `HT23_Phan_ca_tuan_${weekNum}_thang_${month}_${dd1}-${mm1}_${dd2}-${mm2}.xlsx`;
  XLSX.writeFile(wb, fileName);

  return { fileName, title };
}

/**
 * Exports the monthly Jeweler (Thợ kim hoàn - Nguyễn Công Hậu - HTJ1266) schedule to an .xlsx file:
 * - Row 1: A1 = "HT23 - Phân ca thợ kim hoàn tháng {m}/{yyyy}", E1 = "Ca kíp"
 * - Row 2: A2 = "STT", B2 = "Mã NV", C2 = "Họ tên NV", D2 = "Phòng ban", E2 = "Ngày phân ca"
 * - Row 3: E3.. = "{dd}/{mm}/{yyyy}" for every day of the month
 * - Row 4: [1, "HTJ1266", "Nguyễn Công Hậu", "HT23 - 102 Quang Trung", ...shiftCodes]
 */
export async function exportMonthlyJewelerScheduleExcel(
  store: WorkScheduleStore,
  year: number,
  month: number
): Promise<ScheduleExcelExportResult> {
  const xlsxMod = await import('xlsx');
  const XLSX =
    ((xlsxMod as unknown as { default?: typeof xlsxMod }).default ?? xlsxMod) as typeof xlsxMod;

  const monthDays = getMonthDays(year, month);
  const dayCount = monthDays.length;
  const title = `HT23 - Phân ca thợ kim hoàn tháng ${month}/${year}`;

  const row1: Array<string | number> = [
    title,
    '',
    '',
    '',
    'Ca kíp',
    ...Array.from({ length: Math.max(0, dayCount - 1) }, () => ''),
  ];

  const row2: Array<string | number> = [
    'STT',
    'Mã NV',
    'Họ tên NV',
    'Phòng ban',
    'Ngày phân ca',
    ...Array.from({ length: Math.max(0, dayCount - 1) }, () => ''),
  ];

  const row3: Array<string | number> = [
    '',
    '',
    '',
    '',
    ...monthDays.map(
      (d) =>
        `${String(d.day).padStart(2, '0')}/${String(d.month).padStart(2, '0')}/${d.year}`
    ),
  ];

  const row4: Array<string | number> = [
    1,
    JEWELER_STAFF.code,
    JEWELER_STAFF.name,
    STORE_DEPARTMENT_NAME,
    ...monthDays.map((d) => {
      const code = getJewelerShiftForDay(store.shifts, d);
      return mapShiftToExcelCode(code, 'jeweler');
    }),
  ];

  const aoa: Array<Array<string | number>> = [row1, row2, row3, row4];
  const ws = XLSX.utils.aoa_to_sheet(aoa);

  ws['!cols'] = [
    { wch: 10 }, // STT
    { wch: 11 }, // Mã NV
    { wch: 20 }, // Họ tên NV
    { wch: 24 }, // Phòng ban
    ...monthDays.map(() => ({ wch: 11 })),
  ];

  const wb = XLSX.utils.book_new();
  const sheetName = `Tho_kim_hoan_T${month}`;
  XLSX.utils.book_append_sheet(wb, ws, sheetName);

  const mm = String(month).padStart(2, '0');
  const fileName = `HT23_Phan_ca_tho_kim_hoan_thang_${mm}_${year}.xlsx`;
  XLSX.writeFile(wb, fileName);

  return { fileName, title };
}
