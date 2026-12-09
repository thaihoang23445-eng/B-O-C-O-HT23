import {
  HT23_DAILY_SALES,
  HT23_STAFF_REPORT,
  PRODUCT_GROUP_COLUMNS,
  TOP_GROUP_3M,
  TOP_PRODUCT_GROUPS_CURRENT,
  TOP_SKU_3M,
  WEEK_DAYS_HEADER,
} from '../data/ht23ReportData';

export const REPORT_API_URL =
  'https://script.google.com/macros/s/AKfycbyhdtGm5WuU9zWHbKz5mIqIoL8X8dhQfoIXt_Cyxw8h8BImeyrzFfBespoKtJfyfnAb/exec';

const REPORT_CACHE_KEY = 'ht23_summary_report_cache_v1';
const DRIVE_KPI_COUNTS_CACHE_KEY = 'ht23_drive_kpi_counts_v1';

export type DriveKpiCountMode = 'images' | 'subfolders_with_images';
export type DriveKpiCountsMap = Record<string, number>;

const STAFF_PALETTE = [
  { dotColor: '#1e3a8a', barColor: '#243b70' },
  { dotColor: '#2563eb', barColor: '#3b5bdb' },
  { dotColor: '#60a5fa', barColor: '#6b85d6' },
  { dotColor: '#b779db', barColor: '#b779db' },
  { dotColor: '#9333ea', barColor: '#9333ea' },
  { dotColor: '#0ea5e9', barColor: '#0284c7' },
  { dotColor: '#10b981', barColor: '#059669' },
];

const GROUP_BAR_PALETTE = [
  '#243b70',
  '#3b5bdb',
  '#758fd6',
  '#bd83dc',
  '#a84fd8',
  '#8431a8',
];

export interface LiveStaffReport {
  name: string;
  shortName: string;
  dotColor: string;
  barColor: string;
  monthActual: number;
  monthTarget: number;
  monthPct: number;
  missingUntilToday: number;
  projectedPct: number;
  projectedRevenue: number;
  projectedWithOrdersPct: number;
  projectedWithOrdersRevenue: number;
  pendingOrdersValue: number;
  todayTarget: number;
  todayActual: number;
  dailySales: number[]; // aligned with dailySales dates
  dailyTargets: number[]; // aligned with dailySales dates
  aovCurrent: number;
  aovWeek: number;
  iptCurrent: number;
  iptWeek: number;
  weekDaily: Array<number | null>;
  weekTotal: number;
  groupCountsToDate: Record<string, number>;
  groupCountsWeek: Record<string, number>;
}

export interface LiveDailySalesEntry {
  day: number;
  isoDate: string; // YYYY-MM-DD
  label: string; // DD-MM
  sales: number;
  dailyTarget: number | null;
}

export interface LiveWeeklyTarget {
  id: number;
  rowNumber?: number; // 1-based Google Sheet row
  label: string;
  target: number;
  projected: number;
  actual: number;
  missing: number;
}

export interface LiveProductGroupBar {
  code: string;
  count: number;
  color: string;
}

export interface LiveTopItem {
  code: string;
  count: number;
}

export interface LiveWeekDayHeader {
  dayName: string;
  date: string; // DD-MM
  isoDate: string;
}

export interface LiveKpiChecklistRow {
  id: string;
  title: string;
  targetDesc: string;
  counts: number[];
  total: number;
  driveFolders: Array<string | null>;
  driveCountMode?: DriveKpiCountMode | null;
}

export interface HT23ReportData {
  title: string;
  todayTargetLabel: string;
  todayIso: string;
  monthTargetRowNumber?: number; // 1-based Google Sheet row for A19 (TARGET CỬA HÀNG)
  storeMonthTarget: number;
  storeActual: number;
  storeCompletionPct: number;
  storeMissingUntilToday: number;
  storeProjectedPct: number;
  storeProjectedRevenue: number;
  storeProjectedWithOrdersPct: number;
  storeProjectedWithOrdersRevenue: number;
  storeTodayTarget: number;
  staff: LiveStaffReport[];
  weekDaysHeader: LiveWeekDayHeader[];
  dailySales: LiveDailySalesEntry[];
  weeklyTargets: LiveWeeklyTarget[];
  productGroupColumns: string[];
  productGroupsCurrent: LiveProductGroupBar[];
  topSkus3M: LiveTopItem[];
  topGroups3M: LiveTopItem[];
  kpiShortNames: string[];
  kpiChecklist: LiveKpiChecklistRow[];
  lastSyncedAt: string | null;
}

function toNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return 0;
    const direct = Number(trimmed);
    if (Number.isFinite(direct)) return direct;
    // Handle Vietnamese formatted numbers like 1.979.000.000
    const normalized = trimmed.replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '');
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function toText(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function extractIsoDate(val: unknown): string {
  const s = toText(val);
  if (!s) return '';
  // ISO string like "2026-12-01T00:00:00.000Z" — take date portion directly without TZ shift
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }
  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = s.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmyMatch) {
    return `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }
  return '';
}

function isoToDDMM(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${m[3]}-${m[2]}`;
}

function findRowIndex(
  rows: unknown[][],
  predicate: (row: unknown[]) => boolean,
  fallback: number
): number {
  const idx = rows.findIndex(predicate);
  return idx >= 0 ? idx : fallback;
}

function normalizeStaffKey(name: string): string {
  return name
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function getShortName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  return parts[parts.length - 1] || fullName;
}

function roundDecimal(val: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

export function normalizeKpiChecklistRow(
  row: LiveKpiChecklistRow
): LiveKpiChecklistRow {
  let title = row.title;
  let targetDesc = row.targetDesc;

  if (/voucher\s*sinh\s*nhật/i.test(title)) {
    const minMatch = title.match(/\b(min\s*\d+\s*bill\s*\/\s*(?:nv|vn))\b/i);
    if (minMatch) {
      const cleanedTarget = minMatch[1]
        .replace(/\/vn$/i, '/nv')
        .replace(/\s*\/\s*/g, '/')
        .replace(/(\d+)\s*bill/i, '$1 bill')
        .replace(/\s+/g, ' ')
        .trim();
      title = title
        .replace(minMatch[0], '')
        .replace(/[-–:·,\s]+$/, '')
        .trim();
      targetDesc = cleanedTarget;
    } else if (
      !targetDesc ||
      /^chăm\s*sóc\s*khách\s*hàng$/i.test(targetDesc.trim())
    ) {
      targetDesc = 'min 3 bill/nv';
    }
  }

  return {
    ...row,
    title,
    targetDesc,
  };
}

export function parseHT23ReportSheet(rows: unknown[][]): HT23ReportData {
  if (!Array.isArray(rows) || rows.length < 25) {
    throw new Error('Cấu trúc dữ liệu Báo cáo tổng hợp từ Google Sheets không hợp lệ.');
  }

  const title = toText(rows[0]?.[0]) || 'BÁO CÁO TỔNG HỢP HT23 - THÁNG 12';

  // --- 1. KPI Checklist Section (R1..R15) ---
  const kpiHeaderIdx = findRowIndex(
    rows,
    (r) => toText(r[0]).toLowerCase() === 'nội dung',
    1
  );
  const kpiHeaderRow = rows[kpiHeaderIdx] || [];
  const kpiShortNames: string[] = [];
  for (let c = 2; c <= 6; c++) {
    const label = toText(kpiHeaderRow[c]);
    if (label) kpiShortNames.push(label);
  }
  const staffCountExpected = kpiShortNames.length || 5;

  // Locate store target section header (R17)
  const storeTargetHeaderIdx = findRowIndex(
    rows,
    (r) => toText(r[0]).toUpperCase().includes('TARGET CỬA HÀNG'),
    17
  );

  // Parse KPI checklist rows between R3 and storeTargetHeaderIdx - 1
  const kpiChecklist: LiveKpiChecklistRow[] = [];
  let lastCategoryTitle = '';
  for (let rIdx = kpiHeaderIdx + 2; rIdx < storeTargetHeaderIdx; rIdx++) {
    const r = rows[rIdx] || [];
    const col0 = toText(r[0]);
    const col1 = toText(r[1]);
    if (!col0 && !col1) continue;

    if (col0) {
      lastCategoryTitle = col0;
    }

    let itemTitle = col0;
    let targetDesc = col1;
    if (!itemTitle && col1) {
      const lines = col1.split('\n').map((s) => s.trim()).filter(Boolean);
      itemTitle = lines[0] || lastCategoryTitle;
      targetDesc = lines.length > 1 ? lines.slice(1).join(' · ') : lastCategoryTitle;
    }

    const counts: number[] = [];
    for (let i = 0; i < staffCountExpected; i++) {
      counts.push(toNumber(r[2 + i]));
    }
    const rawTotal = toNumber(r[7]);
    const sumCounts = counts.reduce((s, n) => s + n, 0);
    const total = rawTotal || sumCounts;

    // Drive folder IDs sit at columns 8, 10, 12, 14, 16
    const driveFolders: Array<string | null> = [];
    for (let i = 0; i < staffCountExpected; i++) {
      const folderId = toText(r[8 + i * 2]);
      driveFolders.push(folderId && folderId.length >= 10 ? folderId : null);
    }

    const normalizedRow = normalizeKpiChecklistRow({
      id: `kpi-${rIdx}`,
      title: itemTitle,
      targetDesc,
      counts,
      total,
      driveFolders,
    });

    kpiChecklist.push(normalizedRow);
  }

  // --- 2. Store & Staff Monthly Targets + Daily Targets (R17..R22) ---
  const targetDatesRow = rows[storeTargetHeaderIdx] || [];
  const targetDateIsos: string[] = [];
  for (let c = 5; c < targetDatesRow.length; c++) {
    const iso = extractIsoDate(targetDatesRow[c]);
    if (iso) {
      targetDateIsos.push(iso);
    } else if (targetDateIsos.length > 0) {
      break;
    }
  }

  const storeRow = rows[storeTargetHeaderIdx + 1] || [];
  const storeMonthTarget = toNumber(storeRow[0]) || toNumber(rows[kpiHeaderIdx + 1]?.[1]) || 1979000000;
  const storeActual = toNumber(storeRow[1]) || toNumber(rows[kpiHeaderIdx + 1]?.[7]);

  // Read staff rows starting at storeTargetHeaderIdx + 1
  const pctHeaderIdx = findRowIndex(
    rows,
    (r) => toText(r[0]).toUpperCase().includes('PHẦN TRĂM HOÀN THÀNH'),
    23
  );

  interface StaffAccumulator {
    name: string;
    shortName: string;
    dotColor: string;
    barColor: string;
    monthActual: number;
    monthTarget: number;
    monthPct: number;
    missingUntilToday: number;
    projectedPct: number;
    projectedRevenue: number;
    projectedWithOrdersPct: number;
    projectedWithOrdersRevenue: number;
    pendingOrdersValue: number;
    todayTarget: number;
    todayActual: number;
    dailySales: number[];
    dailyTargets: number[];
    aovCurrent: number;
    aovWeek: number;
    iptCurrent: number;
    iptWeek: number;
    weekDaily: Array<number | null>;
    weekTotal: number;
    groupCountsToDate: Record<string, number>;
    groupCountsWeek: Record<string, number>;
  }

  const staffList: StaffAccumulator[] = [];
  const staffMap = new Map<string, StaffAccumulator>();

  for (let rIdx = storeTargetHeaderIdx + 1; rIdx < pctHeaderIdx; rIdx++) {
    const r = rows[rIdx] || [];
    const name = toText(r[2]);
    if (!name) continue;
    const idx = staffList.length;
    const palette = STAFF_PALETTE[idx % STAFF_PALETTE.length];
    const dailyTargets: number[] = [];
    for (let i = 0; i < targetDateIsos.length; i++) {
      dailyTargets.push(toNumber(r[5 + i]));
    }
    const item: StaffAccumulator = {
      name,
      shortName: kpiShortNames[idx] || getShortName(name),
      dotColor: palette.dotColor,
      barColor: palette.barColor,
      monthActual: toNumber(r[3]),
      monthTarget: toNumber(r[4]),
      monthPct: 0,
      missingUntilToday: 0,
      projectedPct: 0,
      projectedRevenue: 0,
      projectedWithOrdersPct: 0,
      projectedWithOrdersRevenue: 0,
      pendingOrdersValue: 0,
      todayTarget: 0,
      todayActual: 0,
      dailySales: [],
      dailyTargets,
      aovCurrent: 0,
      aovWeek: 0,
      iptCurrent: 0,
      iptWeek: 0,
      weekDaily: [],
      weekTotal: 0,
      groupCountsToDate: {},
      groupCountsWeek: {},
    };
    staffList.push(item);
    staffMap.set(normalizeStaffKey(name), item);
  }

  const findStaff = (nameVal: unknown): StaffAccumulator | undefined => {
    const key = normalizeStaffKey(toText(nameVal));
    if (!key) return undefined;
    return staffMap.get(key);
  };

  // --- 3. Completion %, Missing, Projected, Pending Orders (R23..R28) ---
  const pctFirstRow = rows[pctHeaderIdx + 1] || [];
  const storeCompletionPct = toNumber(pctFirstRow[0]) * 100;
  const storeMissingUntilToday = toNumber(pctFirstRow[1]);
  const storeProjectedPct = toNumber(pctFirstRow[8]) * 100;
  const storeProjectedRevenue = toNumber(pctFirstRow[11]);
  const storeProjectedWithOrdersPct = toNumber(pctFirstRow[19]) * 100;
  const storeProjectedWithOrdersRevenue = toNumber(pctFirstRow[22]);

  const todayHeaderIdx = findRowIndex(
    rows,
    (r) => toText(r[0]).toUpperCase().includes('TARGET HÔM NAY'),
    29
  );

  for (let rIdx = pctHeaderIdx + 1; rIdx < todayHeaderIdx; rIdx++) {
    const r = rows[rIdx] || [];
    const s1 = findStaff(r[2]);
    if (s1) {
      s1.monthPct = toNumber(r[3]) * 100;
    }
    const s2 = findStaff(r[4]) || s1;
    if (s2) {
      s2.missingUntilToday = toNumber(r[6]);
    }
    const s3 = findStaff(r[14]) || s1;
    if (s3) {
      s3.projectedPct = toNumber(r[16]) * 100;
      s3.projectedRevenue = toNumber(r[17]);
    }
    const s4 = findStaff(r[25]) || s1;
    if (s4) {
      s4.projectedWithOrdersPct = toNumber(r[27]) * 100;
      s4.projectedWithOrdersRevenue = toNumber(r[28]);
      s4.pendingOrdersValue = toNumber(r[31]);
    }
  }

  // --- 4. Today's Target + Per-Staff Daily Sales (R29..R34) ---
  const todayHeaderRow = rows[todayHeaderIdx] || [];
  const todayTargetLabel = toText(todayHeaderRow[0]) || 'TARGET HÔM NAY';
  const todayIso = extractIsoDate(todayTargetLabel);

  const staffDailyDateIsos: string[] = [];
  for (let c = 4; c < todayHeaderRow.length; c++) {
    const iso = extractIsoDate(todayHeaderRow[c]);
    if (iso) {
      staffDailyDateIsos.push(iso);
    } else if (staffDailyDateIsos.length > 0) {
      break;
    }
  }

  const todayColOffset = todayIso ? staffDailyDateIsos.indexOf(todayIso) : -1;

  const aovCurrentHeaderIdx = findRowIndex(
    rows,
    (r) => toText(r[0]).toUpperCase().includes('AOV ĐẾN NGÀY'),
    35
  );

  let storeTodayTarget = 0;
  for (let rIdx = todayHeaderIdx + 1; rIdx < aovCurrentHeaderIdx; rIdx++) {
    const r = rows[rIdx] || [];
    const staff = findStaff(r[0]) || findStaff(r[2]);
    if (!staff) continue;
    const tTarget = toNumber(r[1]);
    staff.todayTarget = tTarget;
    storeTodayTarget += tTarget;

    const dSales: number[] = [];
    for (let i = 0; i < staffDailyDateIsos.length; i++) {
      dSales.push(toNumber(r[4 + i]));
    }
    staff.dailySales = dSales;
    if (todayColOffset >= 0 && todayColOffset < dSales.length) {
      staff.todayActual = dSales[todayColOffset];
    }
  }

  // --- 5. Current AOV + Weekly Sales Matrix (R35..R41) ---
  const weekDateRow = rows[aovCurrentHeaderIdx] || [];
  const weekDayNameRow = rows[aovCurrentHeaderIdx + 1] || [];
  const weekDaysHeader: LiveWeekDayHeader[] = [];
  for (let c = 4; c <= 10; c++) {
    const iso = extractIsoDate(weekDateRow[c]);
    const dayName = toText(weekDayNameRow[c]).toUpperCase();
    if (iso || dayName) {
      weekDaysHeader.push({
        dayName: dayName || `NGÀY ${c - 3}`,
        date: iso ? isoToDDMM(iso) : '',
        isoDate: iso,
      });
    }
  }

  const aovWeekHeaderIdx = findRowIndex(
    rows,
    (r) => toText(r[0]).toUpperCase().includes('AOV THEO TUẦN'),
    42
  );

  for (let rIdx = aovCurrentHeaderIdx + 2; rIdx < aovWeekHeaderIdx; rIdx++) {
    const r = rows[rIdx] || [];
    const sAov = findStaff(r[0]);
    if (sAov) {
      sAov.aovCurrent = toNumber(r[1]);
    }
    const sWeek = findStaff(r[2]) || sAov;
    if (sWeek) {
      const wDaily: Array<number | null> = [];
      for (let i = 0; i < weekDaysHeader.length; i++) {
        const val = toNumber(r[4 + i]);
        wDaily.push(val > 0 ? val : null);
      }
      sWeek.weekDaily = wDaily;
      sWeek.weekTotal = toNumber(r[4 + weekDaysHeader.length]) || wDaily.reduce<number>((s, v) => s + (v || 0), 0);
    }
  }

  // --- 6. Weekly AOV + Product Groups To Date (R42..R48) ---
  const groupHeaderRow = rows[aovWeekHeaderIdx] || [];
  const productGroupColumns: string[] = [];
  for (let c = 4; c < groupHeaderRow.length; c++) {
    const colLabel = toText(groupHeaderRow[c]);
    if (!colLabel || colLabel.toUpperCase().includes('TỔNG')) break;
    productGroupColumns.push(colLabel);
  }

  const iptCurrentHeaderIdx = findRowIndex(
    rows,
    (r) => toText(r[0]).toUpperCase().includes('IPT ĐẾN NGÀY'),
    49
  );

  let groupTotalsToDate: Record<string, number> = {};
  for (let rIdx = aovWeekHeaderIdx + 1; rIdx < iptCurrentHeaderIdx; rIdx++) {
    const r = rows[rIdx] || [];
    const sAovW = findStaff(r[0]);
    if (sAovW) {
      sAovW.aovWeek = toNumber(r[1]);
    }
    const labelCol2 = toText(r[2]);
    if (labelCol2.toUpperCase().includes('TỔNG MÓN')) {
      for (let i = 0; i < productGroupColumns.length; i++) {
        groupTotalsToDate[productGroupColumns[i]] = toNumber(r[4 + i]);
      }
    } else {
      const sGrp = findStaff(labelCol2);
      if (sGrp) {
        const counts: Record<string, number> = {};
        for (let i = 0; i < productGroupColumns.length; i++) {
          counts[productGroupColumns[i]] = toNumber(r[4 + i]);
        }
        sGrp.groupCountsToDate = counts;
      }
    }
  }

  // --- 7. Current IPT + Product Groups This Week (R49..R55) ---
  const iptWeekHeaderIdx = findRowIndex(
    rows,
    (r) => toText(r[0]).toUpperCase().includes('IPT THEO TUẦN'),
    56
  );

  for (let rIdx = iptCurrentHeaderIdx + 1; rIdx < iptWeekHeaderIdx; rIdx++) {
    const r = rows[rIdx] || [];
    const sIpt = findStaff(r[0]);
    if (sIpt) {
      sIpt.iptCurrent = roundDecimal(toNumber(r[1]), 2);
    }
    const labelCol2 = toText(r[2]);
    if (!labelCol2.toUpperCase().includes('TỔNG MÓN')) {
      const sGrpW = findStaff(labelCol2);
      if (sGrpW) {
        const counts: Record<string, number> = {};
        for (let i = 0; i < productGroupColumns.length; i++) {
          counts[productGroupColumns[i]] = toNumber(r[4 + i]);
        }
        sGrpW.groupCountsWeek = counts;
      }
    }
  }

  // --- 8. Weekly IPT + Top 3M Best Sellers + Store Daily Sales + Weekly Targets (R56..R71) ---
  const topSkus3M: LiveTopItem[] = [];
  const topGroups3M: LiveTopItem[] = [];

  for (let rIdx = iptWeekHeaderIdx + 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx] || [];
    const sIptW = findStaff(r[0]);
    if (sIptW) {
      sIptW.iptWeek = roundDecimal(toNumber(r[1]), 2);
    }
    const skuCode = toText(r[2]);
    const skuCount = toNumber(r[3]);
    if (skuCode && skuCount > 0) {
      topSkus3M.push({ code: skuCode, count: skuCount });
    }
    const grpCode = toText(r[4]);
    const grpCount = toNumber(r[5]);
    if (grpCode && grpCount > 0) {
      topGroups3M.push({ code: grpCode, count: grpCount });
    }
  }

  // Store Daily Sales (R57 dates at col 7..37, R58 values at col 7..37)
  const storeDailyHeaderIdx = findRowIndex(
    rows,
    (r) => toText(r[6]).toUpperCase().includes('DOANH SỐ THEO TỪNG NGÀY'),
    57
  );
  const storeDailyDatesRow = rows[storeDailyHeaderIdx] || [];
  const storeDailyValsRow = rows[storeDailyHeaderIdx + 1] || [];

  const dailySales: LiveDailySalesEntry[] = [];
  for (let c = 7; c < storeDailyDatesRow.length; c++) {
    const iso = extractIsoDate(storeDailyDatesRow[c]);
    if (!iso) {
      if (dailySales.length > 0) break;
      continue;
    }
    const dayNum = Number(iso.slice(8, 10)) || dailySales.length + 1;
    const salesVal = toNumber(storeDailyValsRow[c]);

    // Sum staff daily target for this exact date
    const targetDateIdx = targetDateIsos.indexOf(iso);
    let dayTargetSum = 0;
    if (targetDateIdx >= 0) {
      for (const s of staffList) {
        dayTargetSum += s.dailyTargets[targetDateIdx] || 0;
      }
    }

    dailySales.push({
      day: dayNum,
      isoDate: iso,
      label: isoToDDMM(iso),
      sales: salesVal,
      dailyTarget: dayTargetSum > 0 ? Math.round(dayTargetSum) : null,
    });
  }

  // Weekly Targets (R60 header: col 6='TUẦN', 7='TARGET', 8='DỰ KIẾN ĐẠT', 9='ĐẠT ĐƯỢC THỰC TẾ', 10='CÒN THIẾU')
  const weeklyHeaderIdx = findRowIndex(
    rows,
    (r) => toText(r[6]).toUpperCase() === 'TUẦN' && toText(r[7]).toUpperCase() === 'TARGET',
    60
  );
  const weeklyTargets: LiveWeeklyTarget[] = [];
  for (let rIdx = weeklyHeaderIdx + 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx] || [];
    const label = toText(r[6]);
    if (!label || !label.toUpperCase().includes('TUẦN')) break;
    weeklyTargets.push({
      id: weeklyTargets.length + 1,
      rowNumber: rIdx + 1,
      label,
      target: toNumber(r[7]),
      projected: toNumber(r[8]),
      actual: toNumber(r[9]),
      missing: toNumber(r[10]),
    });
  }

  // Product groups horizontal bar chart (sorted descending, non-zero)
  if (Object.keys(groupTotalsToDate).length === 0) {
    for (const col of productGroupColumns) {
      groupTotalsToDate[col] = staffList.reduce(
        (sum, s) => sum + (s.groupCountsToDate[col] || 0),
        0
      );
    }
  }

  const productGroupsCurrent: LiveProductGroupBar[] = Object.entries(groupTotalsToDate)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([code, count], idx) => ({
      code,
      count,
      color: GROUP_BAR_PALETTE[idx % GROUP_BAR_PALETTE.length],
    }));

  // Ensure each staff member has monthPct fallback if sheet cell was blank
  for (const s of staffList) {
    if (!s.monthPct && s.monthTarget > 0) {
      s.monthPct = (s.monthActual / s.monthTarget) * 100;
    }
  }

  return {
    title,
    todayTargetLabel,
    todayIso,
    monthTargetRowNumber: storeTargetHeaderIdx + 2,
    storeMonthTarget,
    storeActual,
    storeCompletionPct:
      storeCompletionPct || (storeMonthTarget > 0 ? (storeActual / storeMonthTarget) * 100 : 0),
    storeMissingUntilToday,
    storeProjectedPct,
    storeProjectedRevenue,
    storeProjectedWithOrdersPct,
    storeProjectedWithOrdersRevenue,
    storeTodayTarget: Math.round(storeTodayTarget),
    staff: staffList,
    weekDaysHeader,
    dailySales,
    weeklyTargets,
    productGroupColumns:
      productGroupColumns.length > 0 ? productGroupColumns : [...PRODUCT_GROUP_COLUMNS],
    productGroupsCurrent,
    topSkus3M,
    topGroups3M,
    kpiShortNames,
    kpiChecklist,
    lastSyncedAt: new Date().toISOString(),
  };
}

export async function fetchHT23ReportFromSheet(): Promise<HT23ReportData> {
  const response = await fetch(REPORT_API_URL, {
    method: 'GET',
    redirect: 'follow',
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`Không thể tải Báo cáo tổng hợp (HTTP ${response.status}).`);
  }

  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Phản hồi từ Google Sheets Báo cáo tổng hợp không đúng định dạng JSON.');
  }

  const rows: unknown[][] = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { data?: unknown[][] })?.data)
    ? (parsed as { data: unknown[][] }).data
    : [];

  return parseHT23ReportSheet(rows);
}

export interface SaveStoreTargetsPayload {
  monthTargetRow: number;
  storeMonthTarget: number;
  storeTodayTarget: number;
  weeklyTargets: Array<{
    row: number;
    label: string;
    target: number;
  }>;
}

/**
 * Syncs edited monthly & weekly store targets to the Google Sheet Summary tab.
 * Requires `action === 'update_targets'` handler in the Report Apps Script doPost(e).
 */
export async function saveStoreTargetsToSheet(
  payload: SaveStoreTargetsPayload
): Promise<{ synced: boolean; unsupported?: boolean }> {
  try {
    const res = await fetch(REPORT_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
      body: JSON.stringify({
        action: 'update_targets',
        ...payload,
      }),
    });

    if (!res.ok) return { synced: false };
    const txt = await res.text();
    if (!txt || txt.includes('<!DOCTYPE')) {
      return { synced: false, unsupported: true };
    }
    try {
      const json = JSON.parse(txt) as Record<string, unknown>;
      if (json.updated === true || json.action === 'update_targets') {
        return { synced: true };
      }
      if (json.error) {
        return { synced: false, unsupported: true };
      }
      return { synced: false, unsupported: true };
    } catch {
      return { synced: false, unsupported: true };
    }
  } catch {
    return { synced: false };
  }
}

export function loadCachedHT23Report(): HT23ReportData | null {
  try {
    const raw = localStorage.getItem(REPORT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as HT23ReportData;
    if (!parsed || !Array.isArray(parsed.staff) || parsed.staff.length === 0) {
      return null;
    }
    if (Array.isArray(parsed.kpiChecklist)) {
      parsed.kpiChecklist = parsed.kpiChecklist.map(normalizeKpiChecklistRow);
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedHT23Report(report: HT23ReportData): void {
  try {
    localStorage.setItem(REPORT_CACHE_KEY, JSON.stringify(report));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Determines whether a KPI row should be automatically counted from its staff Google Drive folders:
 * - 'images': Google Maps 5-star reviews & Customer check-ins (count image files inside each folder)
 * - 'subfolders_with_images': TikTok sales orders & Customer feedback (count subfolders containing images)
 */
export function getKpiDriveCountMode(
  row: Pick<LiveKpiChecklistRow, 'title' | 'targetDesc'>
): DriveKpiCountMode | null {
  const combined = `${row.title || ''} ${row.targetDesc || ''}`.normalize('NFC');
  if (/google\s*maps?|đánh\s*giá\s*[56]\s*sao/i.test(combined)) {
    return 'images';
  }
  if (/check\s*-?\s*in/i.test(combined)) {
    return 'images';
  }
  if (/đơn\s*bán\s*tiktok/i.test(combined)) {
    return 'subfolders_with_images';
  }
  if (/feedback/i.test(combined)) {
    return 'subfolders_with_images';
  }
  return null;
}

export function loadCachedDriveKpiCounts(): DriveKpiCountsMap {
  try {
    const raw = localStorage.getItem(DRIVE_KPI_COUNTS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: DriveKpiCountsMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveCachedDriveKpiCounts(countsMap: DriveKpiCountsMap): void {
  try {
    localStorage.setItem(DRIVE_KPI_COUNTS_CACHE_KEY, JSON.stringify(countsMap));
  } catch {
    // ignore storage quota errors
  }
}

export function applyDriveKpiCountsToReport(
  report: HT23ReportData,
  countsMap: DriveKpiCountsMap
): HT23ReportData {
  if (!Array.isArray(report.kpiChecklist) || report.kpiChecklist.length === 0) {
    return report;
  }

  let changed = false;
  const nextChecklist = report.kpiChecklist.map((rawRow) => {
    const row = normalizeKpiChecklistRow(rawRow);
    const mode = getKpiDriveCountMode(row);
    if (!mode) {
      return row;
    }

    const nextCounts = row.counts.map((existingCount, idx) => {
      const folderId = row.driveFolders[idx];
      if (!folderId) return existingCount;
      const key = `${folderId}:${mode}`;
      const liveCount = countsMap[key];
      if (typeof liveCount === 'number' && Number.isFinite(liveCount)) {
        if (liveCount !== existingCount) changed = true;
        return liveCount;
      }
      return existingCount;
    });

    const nextTotal = nextCounts.reduce((sum, n) => sum + n, 0);
    if (nextTotal !== row.total || row.driveCountMode !== mode) {
      changed = true;
    }

    return {
      ...row,
      counts: nextCounts,
      total: nextTotal,
      driveCountMode: mode,
    };
  });

  if (!changed) return report;
  return {
    ...report,
    kpiChecklist: nextChecklist,
  };
}

export interface DriveKpiFetchOutcome {
  counts: DriveKpiCountsMap | null;
  errorMessage?: string;
}

export async function fetchDriveKpiCounts(
  kpiChecklist: LiveKpiChecklistRow[],
  options?: { forceRefresh?: boolean }
): Promise<DriveKpiFetchOutcome> {
  const requests: Array<{ folderId: string; mode: DriveKpiCountMode }> = [];
  const seen = new Set<string>();

  for (const rawRow of kpiChecklist) {
    const row = normalizeKpiChecklistRow(rawRow);
    const mode = getKpiDriveCountMode(row);
    if (!mode) continue;
    for (const folderId of row.driveFolders) {
      if (!folderId) continue;
      const key = `${folderId}:${mode}`;
      if (!seen.has(key)) {
        seen.add(key);
        requests.push({ folderId, mode });
      }
    }
  }

  if (requests.length === 0) {
    return {
      counts: null,
      errorMessage: 'Không tìm thấy link thư mục Google Drive trong bảng KPI.',
    };
  }

  const tryFetchJson = async (useGet: boolean): Promise<{
    ok: boolean;
    status: number;
    url: string;
    contentType: string;
    data: { results?: Record<string, { ok?: boolean; count?: number | null }>; error?: string } | null;
  }> => {
    const url = useGet
      ? `/api/drive/kpi-counts?requests=${encodeURIComponent(
          JSON.stringify(requests)
        )}&forceRefresh=${options?.forceRefresh === true ? '1' : '0'}`
      : '/api/drive/kpi-counts';

    const res = await fetch(url, {
      method: useGet ? 'GET' : 'POST',
      credentials: 'include',
      headers: useGet ? undefined : { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: useGet
        ? undefined
        : JSON.stringify({
            requests,
            forceRefresh: options?.forceRefresh === true,
          }),
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    let data: {
      results?: Record<string, { ok?: boolean; count?: number | null }>;
      error?: string;
    } | null = null;
    if (contentType.includes('application/json')) {
      try {
        data = await res.json();
      } catch {
        data = null;
      }
    }
    return { ok: res.ok, status: res.status, url: res.url || '', contentType, data };
  };

  try {
    let attempt = await tryFetchJson(false);

    // Retry via GET if POST returned 405 or non-JSON (some mobile proxies handle GET differently)
    if (!attempt.ok || !attempt.data) {
      if (attempt.status === 405 || !attempt.contentType.includes('application/json')) {
        const getAttempt = await tryFetchJson(true);
        if (getAttempt.ok && getAttempt.data) {
          attempt = getAttempt;
        }
      }
    }

    if (
      attempt.url.includes('__cookie_check') ||
      attempt.url.includes('accounts.google.com') ||
      attempt.status === 401 ||
      attempt.status === 403
    ) {
      return {
        counts: null,
        errorMessage:
          'Phiên trình duyệt cần làm mới để quét Google Drive. Vui lòng mở lại link ứng dụng trên Safari hoặc tải lại trang.',
      };
    }

    if (attempt.status === 429) {
      return {
        counts: null,
        errorMessage: 'Bạn bấm quét Drive quá nhanh. Vui lòng đợi 1 phút rồi thử lại.',
      };
    }

    if (!attempt.ok || !attempt.data || !attempt.data.results) {
      if (
        attempt.status === 404 ||
        attempt.status === 405 ||
        attempt.contentType.includes('text/html')
      ) {
        return {
          counts: null,
          errorMessage:
            'Bản web đang mở chưa có máy chủ quét Drive (hoặc phiên PWA cần tải lại trên Safari).',
        };
      }
      return {
        counts: null,
        errorMessage:
          attempt.data?.error ||
          `Không thể đọc thư mục Google Drive (mã lỗi ${attempt.status || 'mạng'}).`,
      };
    }

    const merged: DriveKpiCountsMap = { ...loadCachedDriveKpiCounts() };
    let updatedAny = false;
    for (const [key, entry] of Object.entries(attempt.data.results)) {
      if (
        entry &&
        entry.ok === true &&
        typeof entry.count === 'number' &&
        Number.isFinite(entry.count)
      ) {
        merged[key] = entry.count;
        updatedAny = true;
      }
    }

    if (!updatedAny) {
      return {
        counts: null,
        errorMessage:
          'Không đọc được thư mục Google Drive. Hãy kiểm tra quyền chia sẻ công khai của thư mục.',
      };
    }
    saveCachedDriveKpiCounts(merged);
    return { counts: merged };
  } catch {
    return {
      counts: null,
      errorMessage: 'Không thể kết nối máy chủ để quét Google Drive. Vui lòng kiểm tra mạng và thử lại.',
    };
  }
}

/**
 * Fallback structure used only on first visit before the very first network fetch resolves
 */
export function buildInitialFallbackReport(): HT23ReportData {
  const storeActual = HT23_DAILY_SALES.reduce((s, d) => s + d.sales, 0);
  return {
    title: 'BÁO CÁO TỔNG HỢP HT23 - THÁNG 12',
    todayTargetLabel: 'TARGET HÔM NAY NGÀY 06/12/2026',
    todayIso: '2026-12-06',
    storeMonthTarget: 1979000000,
    storeActual,
    storeCompletionPct: (storeActual / 1979000000) * 100,
    storeMissingUntilToday: 13500000,
    storeProjectedPct: 96.5,
    storeProjectedRevenue: 1910000000,
    storeProjectedWithOrdersPct: 100.9,
    storeProjectedWithOrdersRevenue: 2000000000,
    storeTodayTarget: 61901294,
    staff: HT23_STAFF_REPORT.map((s) => ({
      name: s.name,
      shortName: getShortName(s.name),
      dotColor: s.dotColor,
      barColor: s.barColor,
      monthActual: s.monthActual,
      monthTarget: s.monthTarget,
      monthPct: s.monthTarget > 0 ? (s.monthActual / s.monthTarget) * 100 : 0,
      missingUntilToday: 0,
      projectedPct: s.projectedPct,
      projectedRevenue: Math.round((s.projectedPct / 100) * s.monthTarget),
      projectedWithOrdersPct: s.projectedPct,
      projectedWithOrdersRevenue: Math.round((s.projectedPct / 100) * s.monthTarget),
      pendingOrdersValue: 0,
      todayTarget: s.todayTarget,
      todayActual: s.todayActual,
      dailySales: HT23_DAILY_SALES.map((d) =>
        d.day >= 1 && d.day <= 5 ? s.weekDaily[d.day] || 0 : 0
      ),
      dailyTargets: HT23_DAILY_SALES.map((d) => (d.day >= 6 ? s.todayTarget : 0)),
      aovCurrent: s.aovCurrent,
      aovWeek: s.aovWeek,
      iptCurrent: s.iptCurrent,
      iptWeek: s.iptWeek,
      weekDaily: s.weekDaily,
      weekTotal: s.weekDaily.reduce<number>((sum, v) => sum + (v || 0), 0),
      groupCountsToDate: s.groupCounts,
      groupCountsWeek: s.groupCounts,
    })),
    weekDaysHeader: WEEK_DAYS_HEADER.map((w, idx) => ({
      dayName: w.dayName,
      date: w.date,
      isoDate: idx === 0 ? '2026-11-30' : `2026-12-0${idx}`,
    })),
    dailySales: HT23_DAILY_SALES.map((d) => ({
      day: d.day,
      isoDate: `2026-12-${String(d.day).padStart(2, '0')}`,
      label: d.label,
      sales: d.sales,
      dailyTarget: d.dailyTarget,
    })),
    weeklyTargets: [
      { id: 1, label: 'TUẦN 1', target: 539100000, projected: 551519200, actual: storeActual, missing: 539100000 - storeActual },
      { id: 2, label: 'TUẦN 2', target: 463900000, projected: 0, actual: 0, missing: 463900000 },
      { id: 3, label: 'TUẦN 3', target: 550400000, projected: 0, actual: 0, missing: 550400000 },
      { id: 4, label: 'TUẦN 4', target: 525600000, projected: 0, actual: 0, missing: 525600000 },
    ],
    productGroupColumns: [...PRODUCT_GROUP_COLUMNS],
    productGroupsCurrent: TOP_PRODUCT_GROUPS_CURRENT,
    topSkus3M: TOP_SKU_3M,
    topGroups3M: TOP_GROUP_3M,
    kpiShortNames: ['Nhi', 'Vy', 'Quỳnh', 'Thu', 'Trang'],
    kpiChecklist: [],
    lastSyncedAt: null,
  };
}
