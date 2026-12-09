import {
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  HT23_DAILY_SALES,
  HT23_STAFF_REPORT,
  PRODUCT_GROUP_COLUMNS,
  TOP_GROUP_3M,
  TOP_PRODUCT_GROUPS_CURRENT,
  TOP_SKU_3M,
  WEEK_DAYS_HEADER,
} from '../data/ht23ReportData';
import type { OrderRecord } from '../types/order';
import { getTodayVN, parseSheetDate } from './sheetsApi';
import { ensureScheduleMembership } from './scheduleApi';
import type { CellPrimitive } from './sheetImportApi';

const SUMMARY_STORE_ID = 'ht23';
const LEGACY_REPORT_CACHE_KEY = 'ht23_summary_report_cache_v1';
const MONTH_REPORT_CACHE_PREFIX = 'ht23_summary_report_month_v2_';
const MONTH_INDEX_CACHE_KEY = 'ht23_summary_report_months_v2';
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
  { dotColor: '#f59e0b', barColor: '#d97706' },
];

const GROUP_BAR_PALETTE = [
  '#243b70',
  '#3b5bdb',
  '#758fd6',
  '#bd83dc',
  '#a84fd8',
  '#8431a8',
];

const WEEKDAY_NAMES_UPPER = [
  'CHỦ NHẬT',
  'THỨ HAI',
  'THỨ BA',
  'THỨ TƯ',
  'THỨ NĂM',
  'THỨ SÁU',
  'THỨ BẢY',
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
  dailySales: number[]; // aligned with dailySales dates (length = daysInMonth)
  dailyTargets: number[]; // aligned with dailySales dates (length = daysInMonth)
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
  label: string;
  startDay: number; // 1..daysInMonth
  endDay: number; // startDay..daysInMonth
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
  monthId: string; // YYYY-MM
  year: number;
  month: number;
  title: string;
  todayTargetLabel: string;
  todayIso: string;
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

export interface SaveSummaryCloudResult {
  synced: boolean;
  reason?: 'not-signed-in' | 'permission-denied' | 'error';
  errorMessage?: string;
}

export interface SalesFileComputeResult {
  report: HT23ReportData;
  detectedMonthId: string;
  matchedRows: number;
  totalRevenue: number;
  billCount: number;
  itemCount: number;
  staffCount: number;
}

// ==================== PRIMITIVE & DATE HELPERS ====================

function toSafeNumber(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return 0;
    const direct = Number(trimmed);
    if (Number.isFinite(direct)) return direct;
    // Handle Vietnamese formatted numbers like 1.979.000.000 or 1,979,000,000
    const dotCount = (trimmed.match(/\./g) || []).length;
    const commaCount = (trimmed.match(/,/g) || []).length;
    let normalized = trimmed;
    if (dotCount > 1 && commaCount <= 1) {
      normalized = trimmed.replace(/\./g, '').replace(',', '.');
    } else if (commaCount > 1 && dotCount <= 1) {
      normalized = trimmed.replace(/,/g, '');
    } else if (dotCount === 1 && commaCount === 0 && /\.\d{3}$/.test(trimmed)) {
      normalized = trimmed.replace(/\./g, '');
    } else if (commaCount === 1 && dotCount === 0 && /,\d{3}$/.test(trimmed)) {
      normalized = trimmed.replace(/,/g, '');
    } else {
      normalized = trimmed.replace(/,/g, '.');
    }
    normalized = normalized.replace(/[^\d.-]/g, '');
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function toText(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function stripAccentsLower(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function normalizeStaffKey(name: string): string {
  return name.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function getShortName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  return parts[parts.length - 1] || fullName;
}

function roundDecimal(val: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round((Number.isFinite(val) ? val : 0) * factor) / factor;
}

export function isValidMonthId(monthId: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(monthId);
}

export function getCurrentMonthIdVN(): string {
  return getTodayVN().slice(0, 7);
}

export function parseMonthId(monthId: string): { year: number; month: number } {
  const m = monthId.match(/^(\d{4})-(\d{2})$/);
  if (!m) {
    const today = getTodayVN();
    return {
      year: Number(today.slice(0, 4)) || 2026,
      month: Number(today.slice(5, 7)) || 12,
    };
  }
  const year = Math.min(2035, Math.max(2024, Number(m[1]) || 2026));
  const month = Math.min(12, Math.max(1, Number(m[2]) || 1));
  return { year, month };
}

export function formatMonthId(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function formatMonthLabelVN(monthId: string): string {
  const { year, month } = parseMonthId(monthId);
  return `Tháng ${String(month).padStart(2, '0')}/${year}`;
}

export function getMonthSerial(monthId: string): number {
  const { year, month } = parseMonthId(monthId);
  return year * 12 + (month - 1);
}

/**
 * Returns true if `targetMonthId` is at least `minMonthsAgo` calendar months older than `currentMonthId`.
 * Example: when currentMonthId is "2026-12" and minMonthsAgo = 2, "2026-10" and earlier return true.
 */
export function isMonthExpiredByOffset(
  targetMonthId: string,
  currentMonthId: string = getCurrentMonthIdVN(),
  minMonthsAgo = 2
): boolean {
  if (!isValidMonthId(targetMonthId) || !isValidMonthId(currentMonthId)) return false;
  return getMonthSerial(currentMonthId) - getMonthSerial(targetMonthId) >= minMonthsAgo;
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isoToDDMM(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${m[3]}-${m[2]}`;
}

function isoToDMYSlash(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function getUtcWeekdayFromIso(iso: string): number {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return 1;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
}

export function buildDefaultWeeklyTargets(
  year: number,
  month: number,
  storeMonthTarget: number,
  templateWeeks?: LiveWeeklyTarget[]
): LiveWeeklyTarget[] {
  const daysInMonth = getDaysInMonth(year, month);
  const defaultRanges: Array<[number, number]> = [
    [1, Math.min(7, daysInMonth)],
    [Math.min(8, daysInMonth), Math.min(14, daysInMonth)],
    [Math.min(15, daysInMonth), Math.min(21, daysInMonth)],
    [Math.min(22, daysInMonth), daysInMonth],
  ];

  if (Array.isArray(templateWeeks) && templateWeeks.length >= 1) {
    const templateSum = templateWeeks.reduce((s, w) => s + Math.max(0, w.target || 0), 0);
    return templateWeeks.slice(0, 6).map((w, idx) => {
      const fallbackRange = defaultRanges[Math.min(idx, defaultRanges.length - 1)];
      const rawStart = Number.isInteger(w.startDay) && w.startDay >= 1 ? w.startDay : fallbackRange[0];
      const startDay = Math.min(daysInMonth, Math.max(1, rawStart));
      const rawEnd =
        Number.isInteger(w.endDay) && w.endDay >= startDay
          ? w.endDay
          : idx === templateWeeks.length - 1
          ? daysInMonth
          : fallbackRange[1];
      const endDay = Math.min(daysInMonth, Math.max(startDay, rawEnd));

      let target = Math.max(0, Math.round(w.target || 0));
      if (templateSum > 0 && storeMonthTarget > 0 && Math.abs(templateSum - storeMonthTarget) > 1000) {
        target = Math.round((target / templateSum) * storeMonthTarget);
      }

      return {
        id: idx + 1,
        label: (w.label || `TUẦN ${idx + 1}`).trim(),
        startDay,
        endDay,
        target,
        projected: 0,
        actual: 0,
        missing: target,
      };
    });
  }

  const baseQuarter = Math.round(storeMonthTarget / 4);
  return defaultRanges.map(([startDay, endDay], idx) => {
    const target = idx === 3 ? Math.max(0, storeMonthTarget - baseQuarter * 3) : baseQuarter;
    return {
      id: idx + 1,
      label: `TUẦN ${idx + 1}`,
      startDay,
      endDay,
      target,
      projected: 0,
      actual: 0,
      missing: target,
    };
  });
}

export function buildDefaultKpiChecklist(staffCount: number): LiveKpiChecklistRow[] {
  const zeros = () => Array.from({ length: staffCount }, () => 0);
  const nulls = () => Array.from({ length: staffCount }, () => null as string | null);

  return [
    {
      id: 'kpi-maps',
      title: 'Nhờ khách hàng đánh giá 5 sao trên Google Maps',
      targetDesc: '20 đánh giá/nv',
      counts: zeros(),
      total: 0,
      driveFolders: nulls(),
      driveCountMode: 'images',
    },
    {
      id: 'kpi-tiktok-live',
      title: 'Phiên live tiktok',
      targetDesc: '5 phiên/ nv',
      counts: zeros(),
      total: 0,
      driveFolders: nulls(),
      driveCountMode: null,
    },
    {
      id: 'kpi-tiktok-post',
      title: 'Bài đăng tiktok',
      targetDesc: '5 video đạt yêu cầu/nv',
      counts: zeros(),
      total: 0,
      driveFolders: nulls(),
      driveCountMode: null,
    },
    {
      id: 'kpi-tiktok-order',
      title: 'Đơn bán tiktok',
      targetDesc: 'Min 5 bill / nv (10K, 14K, 18K, Charm 24K)',
      counts: zeros(),
      total: 0,
      driveFolders: nulls(),
      driveCountMode: 'subfolders_with_images',
    },
    {
      id: 'kpi-cskh',
      title: 'Chăm sóc Khách hàng',
      targetDesc: 'Theo SL bill phát sinh trong tháng',
      counts: zeros(),
      total: 0,
      driveFolders: nulls(),
      driveCountMode: null,
    },
    {
      id: 'kpi-feedback',
      title: 'Feedback từ KH sử dụng sản phẩm',
      targetDesc: '5 Feedback/nv',
      counts: zeros(),
      total: 0,
      driveFolders: nulls(),
      driveCountMode: 'subfolders_with_images',
    },
    {
      id: 'kpi-voucher-sn',
      title: 'Voucher sinh nhật',
      targetDesc: 'min 3 bill/nv',
      counts: zeros(),
      total: 0,
      driveFolders: nulls(),
      driveCountMode: null,
    },
    {
      id: 'kpi-combo',
      title: 'Combo từ 2 sản phẩm',
      targetDesc: '8 Combo/nv · (NC (1 cặp) - TS 10K, 14K, 18K)',
      counts: zeros(),
      total: 0,
      driveFolders: nulls(),
      driveCountMode: null,
    },
    {
      id: 'kpi-vong-kieng',
      title: 'Vòng/Kiềng 24K',
      targetDesc: '1sp/nv',
      counts: zeros(),
      total: 0,
      driveFolders: nulls(),
      driveCountMode: null,
    },
    {
      id: 'kpi-bill-value',
      title: 'Giá trị Bill',
      targetDesc: '10 Bill/ nv có giá trị từ 15 triệu đồng trở lên',
      counts: zeros(),
      total: 0,
      driveFolders: nulls(),
      driveCountMode: null,
    },
    {
      id: 'kpi-checkin',
      title: 'Số lượng KH check-in',
      targetDesc: '15 KH/nv',
      counts: zeros(),
      total: 0,
      driveFolders: nulls(),
      driveCountMode: 'images',
    },
  ];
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
    driveCountMode: row.driveCountMode ?? getKpiDriveCountMode({ title, targetDesc }),
  };
}

// ==================== NORMALIZATION & RECALCULATION ENGINE ====================

function inferMonthIdFromReport(raw: Partial<HT23ReportData>): string {
  if (raw.monthId && isValidMonthId(raw.monthId)) return raw.monthId;
  if (raw.todayIso && /^\d{4}-\d{2}-\d{2}$/.test(raw.todayIso)) {
    const m = raw.todayIso.slice(0, 7);
    if (isValidMonthId(m)) return m;
  }
  const firstDaily = raw.dailySales?.[0]?.isoDate;
  if (firstDaily && /^\d{4}-\d{2}-\d{2}$/.test(firstDaily)) {
    const m = firstDaily.slice(0, 7);
    if (isValidMonthId(m)) return m;
  }
  return getCurrentMonthIdVN();
}

function buildEmptyDailySalesForMonth(year: number, month: number): LiveDailySalesEntry[] {
  const days = getDaysInMonth(year, month);
  const mm = String(month).padStart(2, '0');
  return Array.from({ length: days }, (_, idx) => {
    const day = idx + 1;
    const dd = String(day).padStart(2, '0');
    return {
      day,
      isoDate: `${year}-${mm}-${dd}`,
      label: `${dd}-${mm}`,
      sales: 0,
      dailyTarget: null,
    };
  });
}

function normalizeStaffAndDailySales(raw: Partial<HT23ReportData>, targetMonthId?: string): HT23ReportData {
  const monthId = targetMonthId && isValidMonthId(targetMonthId)
    ? targetMonthId
    : inferMonthIdFromReport(raw);
  const { year, month } = parseMonthId(monthId);
  const daysInMonth = getDaysInMonth(year, month);
  const mm = String(month).padStart(2, '0');

  const rawStaff = Array.isArray(raw.staff) && raw.staff.length > 0
    ? raw.staff
    : HT23_STAFF_REPORT.map((s) => ({
        name: s.name,
        shortName: getShortName(s.name),
        dotColor: s.dotColor,
        barColor: s.barColor,
        monthActual: 0,
        monthTarget: s.monthTarget,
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
        dailyTargets: [],
        aovCurrent: 0,
        aovWeek: 0,
        iptCurrent: 0,
        iptWeek: 0,
        weekDaily: [],
        weekTotal: 0,
        groupCountsToDate: {},
        groupCountsWeek: {},
      }));

  // Map existing dailySales by day number
  const existingDailyByDay = new Map<number, LiveDailySalesEntry>();
  if (Array.isArray(raw.dailySales)) {
    raw.dailySales.forEach((entry, idx) => {
      const dayNum =
        Number.isInteger(entry.day) && entry.day >= 1 && entry.day <= daysInMonth
          ? entry.day
          : idx + 1;
      if (dayNum >= 1 && dayNum <= daysInMonth) {
        existingDailyByDay.set(dayNum, entry);
      }
    });
  }

  const dailySales: LiveDailySalesEntry[] = Array.from({ length: daysInMonth }, (_, idx) => {
    const day = idx + 1;
    const dd = String(day).padStart(2, '0');
    const prev = existingDailyByDay.get(day);
    return {
      day,
      isoDate: `${year}-${mm}-${dd}`,
      label: `${dd}-${mm}`,
      sales: Math.max(0, Math.round(toSafeNumber(prev?.sales))),
      dailyTarget:
        prev?.dailyTarget !== null && prev?.dailyTarget !== undefined
          ? Math.max(0, Math.round(toSafeNumber(prev.dailyTarget)))
          : null,
    };
  });

  const staff: LiveStaffReport[] = rawStaff.map((s, idx) => {
    const palette = STAFF_PALETTE[idx % STAFF_PALETTE.length];
    const alignedDailySales = Array.from({ length: daysInMonth }, (_, dIdx) =>
      Math.max(0, Math.round(toSafeNumber(s.dailySales?.[dIdx])))
    );
    const alignedDailyTargets = Array.from({ length: daysInMonth }, (_, dIdx) =>
      Math.max(0, Math.round(toSafeNumber(s.dailyTargets?.[dIdx])))
    );
    return {
      name: (s.name || `Nhân viên ${idx + 1}`).trim(),
      shortName: (s.shortName || getShortName(s.name || `NV${idx + 1}`)).trim(),
      dotColor: s.dotColor || palette.dotColor,
      barColor: s.barColor || palette.barColor,
      monthActual: Math.max(0, Math.round(toSafeNumber(s.monthActual))),
      monthTarget: Math.max(0, Math.round(toSafeNumber(s.monthTarget))),
      monthPct: toSafeNumber(s.monthPct),
      missingUntilToday: Math.round(toSafeNumber(s.missingUntilToday)),
      projectedPct: toSafeNumber(s.projectedPct),
      projectedRevenue: Math.round(toSafeNumber(s.projectedRevenue)),
      projectedWithOrdersPct: toSafeNumber(s.projectedWithOrdersPct),
      projectedWithOrdersRevenue: Math.round(toSafeNumber(s.projectedWithOrdersRevenue)),
      pendingOrdersValue: Math.max(0, Math.round(toSafeNumber(s.pendingOrdersValue))),
      todayTarget: Math.max(0, Math.round(toSafeNumber(s.todayTarget))),
      todayActual: Math.max(0, Math.round(toSafeNumber(s.todayActual))),
      dailySales: alignedDailySales,
      dailyTargets: alignedDailyTargets,
      aovCurrent: Math.max(0, Math.round(toSafeNumber(s.aovCurrent))),
      aovWeek: Math.max(0, Math.round(toSafeNumber(s.aovWeek))),
      iptCurrent: Math.max(0, roundDecimal(toSafeNumber(s.iptCurrent), 2)),
      iptWeek: Math.max(0, roundDecimal(toSafeNumber(s.iptWeek), 2)),
      weekDaily: Array.isArray(s.weekDaily) ? s.weekDaily.slice(0, 14) : [],
      weekTotal: Math.max(0, Math.round(toSafeNumber(s.weekTotal))),
      groupCountsToDate: s.groupCountsToDate && typeof s.groupCountsToDate === 'object' ? { ...s.groupCountsToDate } : {},
      groupCountsWeek: s.groupCountsWeek && typeof s.groupCountsWeek === 'object' ? { ...s.groupCountsWeek } : {},
    };
  });

  const storeMonthTarget = Math.max(
    0,
    Math.round(
      toSafeNumber(raw.storeMonthTarget) ||
        staff.reduce((sum, st) => sum + st.monthTarget, 0) ||
        1979000000
    )
  );

  const weeklyTargets = buildDefaultWeeklyTargets(
    year,
    month,
    storeMonthTarget,
    Array.isArray(raw.weeklyTargets) && raw.weeklyTargets.length > 0
      ? raw.weeklyTargets
      : undefined
  );

  const kpiShortNames =
    Array.isArray(raw.kpiShortNames) && raw.kpiShortNames.length === staff.length
      ? raw.kpiShortNames
      : staff.map((s) => s.shortName);

  const rawKpi =
    Array.isArray(raw.kpiChecklist) && raw.kpiChecklist.length > 0
      ? raw.kpiChecklist
      : buildDefaultKpiChecklist(kpiShortNames.length);

  const kpiChecklist = rawKpi.map((row, idx) => {
    const norm = normalizeKpiChecklistRow(row);
    const counts = Array.from({ length: kpiShortNames.length }, (_, i) =>
      Math.max(0, Math.round(toSafeNumber(norm.counts?.[i])))
    );
    const driveFolders = Array.from(
      { length: kpiShortNames.length },
      (_, i) => norm.driveFolders?.[i] ?? null
    );
    return {
      id: (norm.id || `kpi-${idx + 1}`).slice(0, 64),
      title: (norm.title || `KPI ${idx + 1}`).trim(),
      targetDesc: (norm.targetDesc || '').trim(),
      counts,
      total: counts.reduce((s, n) => s + n, 0),
      driveFolders,
      driveCountMode: norm.driveCountMode ?? getKpiDriveCountMode(norm),
    };
  });

  const productGroupColumns =
    Array.isArray(raw.productGroupColumns) && raw.productGroupColumns.length > 0
      ? raw.productGroupColumns
      : [...PRODUCT_GROUP_COLUMNS];

  return {
    monthId,
    year,
    month,
    title:
      raw.title && raw.title.includes(String(month))
        ? raw.title
        : `BÁO CÁO TỔNG HỢP HT23 - THÁNG ${month}/${year}`,
    todayTargetLabel: raw.todayTargetLabel || `TARGET HÔM NAY NGÀY ${isoToDMYSlash(getTodayVN())}`,
    todayIso: raw.todayIso || getTodayVN(),
    storeMonthTarget,
    storeActual: Math.max(0, Math.round(toSafeNumber(raw.storeActual))),
    storeCompletionPct: toSafeNumber(raw.storeCompletionPct),
    storeMissingUntilToday: Math.round(toSafeNumber(raw.storeMissingUntilToday)),
    storeProjectedPct: toSafeNumber(raw.storeProjectedPct),
    storeProjectedRevenue: Math.round(toSafeNumber(raw.storeProjectedRevenue)),
    storeProjectedWithOrdersPct: toSafeNumber(raw.storeProjectedWithOrdersPct),
    storeProjectedWithOrdersRevenue: Math.round(toSafeNumber(raw.storeProjectedWithOrdersRevenue)),
    storeTodayTarget: Math.max(0, Math.round(toSafeNumber(raw.storeTodayTarget))),
    staff,
    weekDaysHeader: Array.isArray(raw.weekDaysHeader) ? raw.weekDaysHeader : [],
    dailySales,
    weeklyTargets,
    productGroupColumns,
    productGroupsCurrent: Array.isArray(raw.productGroupsCurrent) ? raw.productGroupsCurrent : [],
    topSkus3M: Array.isArray(raw.topSkus3M) ? raw.topSkus3M : [],
    topGroups3M: Array.isArray(raw.topGroups3M) ? raw.topGroups3M : [],
    kpiShortNames,
    kpiChecklist,
    lastSyncedAt: raw.lastSyncedAt ?? null,
  };
}

/**
 * Matches an order's staff name to a report staff member (exact normalized or short-name fallback).
 */
function findMatchingStaffIndex(staffList: LiveStaffReport[], rawStaffName: string): number {
  const key = normalizeStaffKey(rawStaffName);
  if (!key) return -1;

  const exactIdx = staffList.findIndex((s) => normalizeStaffKey(s.name) === key);
  if (exactIdx >= 0) return exactIdx;

  const asciiKey = stripAccentsLower(rawStaffName);
  const asciiExact = staffList.findIndex((s) => stripAccentsLower(s.name) === asciiKey);
  if (asciiExact >= 0) return asciiExact;

  const shortMatches: number[] = [];
  staffList.forEach((s, idx) => {
    const sShort = stripAccentsLower(s.shortName || getShortName(s.name));
    const inputShort = stripAccentsLower(getShortName(rawStaffName));
    if (sShort && (sShort === asciiKey || sShort === inputShort)) {
      shortMatches.push(idx);
    }
  });
  return shortMatches.length === 1 ? shortMatches[0] : -1;
}

/**
 * Deterministically recalculates ALL derived summary metrics from:
 * - Store monthly target, per-staff targets, weekly targets & custom week date ranges
 * - Daily sales per staff & store
 * - Live unreturned orders (`orders` from Theo dõi đặt hàng)
 * - Current Vietnam date (`todayVN`) vs report's `monthId`
 */
export function recalculateSummaryReport(
  rawReport: HT23ReportData,
  orders: OrderRecord[] = []
): HT23ReportData {
  const report = normalizeStaffAndDailySales(rawReport, rawReport.monthId);
  const { year, month, monthId } = report;
  const daysInMonth = getDaysInMonth(year, month);
  const todayVN = getTodayVN();
  const currentMonthIdVN = todayVN.slice(0, 7);
  const todayDayVN = Number(todayVN.slice(8, 10)) || 1;

  const isCurrentMonth = monthId === currentMonthIdVN;
  const isPastMonth = monthId < currentMonthIdVN;
  const isFutureMonth = monthId > currentMonthIdVN;

  // Effective reference day for pacing & projection
  const refDay = isPastMonth
    ? daysInMonth
    : isFutureMonth
    ? 0
    : Math.min(daysInMonth, Math.max(1, todayDayVN));

  const todayIso = isCurrentMonth
    ? todayVN
    : isPastMonth
    ? `${monthId}-${String(daysInMonth).padStart(2, '0')}`
    : `${monthId}-01`;

  const todayTargetLabel = isCurrentMonth
    ? `TARGET HÔM NAY NGÀY ${isoToDMYSlash(todayVN)}`
    : isPastMonth
    ? `TỔNG KẾT THÁNG ${String(month).padStart(2, '0')}/${year}`
    : `KẾ HOẠCH THÁNG ${String(month).padStart(2, '0')}/${year}`;

  // 1. Sync dailySales & staff.monthActual
  const hasAnyStaffDailySales = report.staff.some((s) =>
    s.dailySales.some((v) => v > 0)
  );
  const nextDailySales = report.dailySales.map((d, dIdx) => {
    const staffDaySum = hasAnyStaffDailySales
      ? report.staff.reduce((sum, st) => sum + Math.max(0, st.dailySales[dIdx] || 0), 0)
      : d.sales;
    return {
      ...d,
      sales: Math.max(0, Math.round(staffDaySum)),
    };
  });

  // 2. Link live Pending Orders ("Tổng giá trị hàng đặt") directly from Theo dõi đặt hàng
  const unreturnedOrders = orders.filter((o) => !o.traHang);
  const pendingByStaffIdx = report.staff.map(() => 0);
  let totalPendingOrdersValue = 0;

  for (const ord of unreturnedOrders) {
    const val = Math.max(0, Math.round(toSafeNumber(ord.tongTien)));
    totalPendingOrdersValue += val;
    const staffIdx = findMatchingStaffIndex(report.staff, ord.nhanVien);
    if (staffIdx >= 0) {
      pendingByStaffIdx[staffIdx] += val;
    }
  }

  // 3. Determine active elapsed days for projections & pacing
  const latestDayWithSales = nextDailySales.reduce(
    (maxDay, entry) => (entry.sales > 0 ? Math.max(maxDay, entry.day) : maxDay),
    0
  );

  // Elapsed days used for run-rate projection
  const elapsedDaysForProjection = isPastMonth
    ? daysInMonth
    : isFutureMonth
    ? 0
    : Math.max(1, refDay);

  const remainingDaysIncludingToday = isPastMonth
    ? 0
    : isFutureMonth
    ? daysInMonth
    : Math.max(1, daysInMonth - refDay + 1);

  const staffCount = Math.max(1, report.staff.length);
  const storeMonthTarget = Math.max(0, Math.round(report.storeMonthTarget));
  const defaultStaffTarget = Math.round(storeMonthTarget / staffCount);

  // 4. Recalculate per-staff metrics
  const nextStaff: LiveStaffReport[] = report.staff.map((st, sIdx) => {
    const monthTarget = st.monthTarget > 0 ? Math.round(st.monthTarget) : defaultStaffTarget;
    const sumDaily = st.dailySales.reduce((sum, v) => sum + Math.max(0, v), 0);
    const monthActual = hasAnyStaffDailySales
      ? Math.round(sumDaily)
      : Math.max(0, Math.round(st.monthActual));

    const monthPct = monthTarget > 0 ? (monthActual / monthTarget) * 100 : 0;

    // Sales achieved strictly before today (for dynamic remaining daily target)
    const salesBeforeToday = isCurrentMonth
      ? st.dailySales
          .slice(0, Math.max(0, refDay - 1))
          .reduce((sum, v) => sum + Math.max(0, v), 0)
      : 0;

    const todayActual =
      isCurrentMonth && refDay >= 1 && refDay <= daysInMonth
        ? Math.max(0, Math.round(st.dailySales[refDay - 1] || 0))
        : 0;

    const remainingTargetForStaff = Math.max(0, monthTarget - salesBeforeToday);
    const todayTarget =
      remainingDaysIncludingToday > 0
        ? Math.round(remainingTargetForStaff / remainingDaysIncludingToday)
        : 0;

    const dailyTargets = Array.from({ length: daysInMonth }, (_, dIdx) => {
      const dayNum = dIdx + 1;
      if (isPastMonth) return Math.round(monthTarget / daysInMonth);
      if (isFutureMonth) return todayTarget;
      return dayNum >= refDay ? todayTarget : 0;
    });

    const expectedToDate =
      elapsedDaysForProjection > 0
        ? (monthTarget * elapsedDaysForProjection) / daysInMonth
        : 0;
    const missingUntilToday = Math.round(expectedToDate - monthActual);

    const projectedRevenue = isPastMonth
      ? monthActual
      : elapsedDaysForProjection > 0
      ? Math.round((monthActual / elapsedDaysForProjection) * daysInMonth)
      : 0;
    const projectedPct = monthTarget > 0 ? (projectedRevenue / monthTarget) * 100 : 0;

    const pendingOrdersValue = pendingByStaffIdx[sIdx] || 0;
    const projectedWithOrdersRevenue = projectedRevenue + pendingOrdersValue;
    const projectedWithOrdersPct =
      monthTarget > 0 ? (projectedWithOrdersRevenue / monthTarget) * 100 : 0;

    return {
      ...st,
      monthTarget,
      monthActual,
      monthPct: roundDecimal(monthPct, 2),
      missingUntilToday,
      projectedRevenue,
      projectedPct: roundDecimal(projectedPct, 2),
      pendingOrdersValue,
      projectedWithOrdersRevenue,
      projectedWithOrdersPct: roundDecimal(projectedWithOrdersPct, 2),
      todayTarget,
      todayActual,
      dailyTargets,
    };
  });

  // 5. Update store-level dailyTarget & totals
  const finalDailySales = nextDailySales.map((d, dIdx) => {
    const dayTargetSum = nextStaff.reduce((sum, st) => sum + (st.dailyTargets[dIdx] || 0), 0);
    return {
      ...d,
      dailyTarget: dayTargetSum > 0 ? Math.round(dayTargetSum) : null,
    };
  });

  const sumDailyStore = finalDailySales.reduce((s, d) => s + d.sales, 0);
  const sumStaffStore = nextStaff.reduce((s, st) => s + st.monthActual, 0);
  const storeActual = Math.max(0, Math.round(hasAnyStaffDailySales ? sumStaffStore : sumDailyStore || sumStaffStore));
  const storeCompletionPct =
    storeMonthTarget > 0 ? roundDecimal((storeActual / storeMonthTarget) * 100, 2) : 0;

  const expectedStoreToDate =
    elapsedDaysForProjection > 0
      ? (storeMonthTarget * elapsedDaysForProjection) / daysInMonth
      : 0;
  const storeMissingUntilToday = Math.round(expectedStoreToDate - storeActual);

  const storeProjectedRevenue = isPastMonth
    ? storeActual
    : elapsedDaysForProjection > 0
    ? Math.round((storeActual / elapsedDaysForProjection) * daysInMonth)
    : 0;
  const storeProjectedPct =
    storeMonthTarget > 0
      ? roundDecimal((storeProjectedRevenue / storeMonthTarget) * 100, 2)
      : 0;

  const storeProjectedWithOrdersRevenue = storeProjectedRevenue + totalPendingOrdersValue;
  const storeProjectedWithOrdersPct =
    storeMonthTarget > 0
      ? roundDecimal((storeProjectedWithOrdersRevenue / storeMonthTarget) * 100, 2)
      : 0;

  const storeTodayTarget = nextStaff.reduce((sum, st) => sum + st.todayTarget, 0);

  // 6. Recompute Weekly Targets strictly from each week's configured [startDay .. endDay]
  const nextWeeklyTargets: LiveWeeklyTarget[] = report.weeklyTargets.map((wk, idx) => {
    const startDay = Math.min(daysInMonth, Math.max(1, Math.round(wk.startDay || 1)));
    const endDay = Math.min(daysInMonth, Math.max(startDay, Math.round(wk.endDay || startDay)));
    const target = Math.max(0, Math.round(wk.target || 0));

    let actual = 0;
    for (let d = startDay; d <= endDay; d++) {
      actual += finalDailySales[d - 1]?.sales || 0;
    }

    const totalWeekDays = Math.max(1, endDay - startDay + 1);
    let elapsedInWeek = 0;
    if (isPastMonth) {
      elapsedInWeek = totalWeekDays;
    } else if (isFutureMonth) {
      elapsedInWeek = 0;
    } else {
      const effectiveEnd = Math.min(endDay, Math.max(refDay, latestDayWithSales));
      if (effectiveEnd >= startDay) {
        elapsedInWeek = effectiveEnd - startDay + 1;
      }
    }

    let projected = 0;
    if (elapsedInWeek >= totalWeekDays) {
      projected = actual;
    } else if (elapsedInWeek > 0) {
      projected = Math.round((actual / elapsedInWeek) * totalWeekDays);
    }

    const missing = Math.round(target - actual);

    return {
      id: idx + 1,
      label: (wk.label || `TUẦN ${idx + 1}`).trim(),
      startDay,
      endDay,
      target,
      actual: Math.round(actual),
      projected: Math.round(projected),
      missing,
    };
  });

  // 7. Build active week header & staff weekDaily (week containing refDay or latest sales day)
  const activeDayForWeek = isCurrentMonth
    ? refDay
    : latestDayWithSales > 0
    ? latestDayWithSales
    : Math.min(7, daysInMonth);
  const activeWeekObj =
    nextWeeklyTargets.find((w) => activeDayForWeek >= w.startDay && activeDayForWeek <= w.endDay) ||
    nextWeeklyTargets[0];

  const weekDaysHeader: LiveWeekDayHeader[] = [];
  if (activeWeekObj) {
    for (let d = activeWeekObj.startDay; d <= activeWeekObj.endDay; d++) {
      const entry = finalDailySales[d - 1];
      if (!entry) continue;
      weekDaysHeader.push({
        dayName: WEEKDAY_NAMES_UPPER[getUtcWeekdayFromIso(entry.isoDate)],
        date: entry.label,
        isoDate: entry.isoDate,
      });
    }
  }

  const finalStaff = nextStaff.map((st) => {
    const wDaily: Array<number | null> = weekDaysHeader.map((h) => {
      const dayNum = Number(h.isoDate.slice(8, 10)) || 0;
      const val = dayNum >= 1 ? st.dailySales[dayNum - 1] || 0 : 0;
      return val > 0 ? val : null;
    });
    const wTotal = wDaily.reduce<number>((sum, v) => sum + (v || 0), 0);
    return {
      ...st,
      weekDaily: wDaily,
      weekTotal: Math.round(wTotal),
    };
  });

  return {
    ...report,
    monthId,
    year,
    month,
    title: `BÁO CÁO TỔNG HỢP HT23 - THÁNG ${month}/${year}`,
    todayTargetLabel,
    todayIso,
    storeMonthTarget,
    storeActual,
    storeCompletionPct,
    storeMissingUntilToday,
    storeProjectedPct,
    storeProjectedRevenue,
    storeProjectedWithOrdersPct,
    storeProjectedWithOrdersRevenue,
    storeTodayTarget: Math.round(storeTodayTarget),
    staff: finalStaff,
    weekDaysHeader,
    dailySales: finalDailySales,
    weeklyTargets: nextWeeklyTargets,
    kpiShortNames: finalStaff.map((s) => s.shortName),
  };
}

// ==================== AUTO-COMPUTE FROM ATTACHED "DỮ LIỆU TỔNG" ====================

interface DetectedColumnMap {
  headerRowIdx: number;
  dateCol: number;
  billCol: number;
  staffCol: number;
  skuCol: number;
  productNameCol: number;
  groupCol: number;
  qtyCol: number;
  revenueCol: number;
}

function detectSalesColumns(rows: CellPrimitive[][]): DetectedColumnMap | null {
  const maxScan = Math.min(rows.length, 20);
  let bestScore = 0;
  let bestMap: DetectedColumnMap | null = null;

  for (let r = 0; r < maxScan; r++) {
    const row = rows[r];
    if (!Array.isArray(row) || row.length < 3) continue;

    let dateCol = -1;
    let billCol = -1;
    let staffCol = -1;
    let skuCol = -1;
    let productNameCol = -1;
    let groupCol = -1;
    let qtyCol = -1;
    let revenueCol = -1;
    let revenuePriority = 0;

    row.forEach((cell, cIdx) => {
      const h = stripAccentsLower(toText(cell));
      if (!h) return;

      // Date column
      if (
        dateCol < 0 &&
        (/\bngay\b/.test(h) || h.includes('date') || h.includes('thoi gian')) &&
        !h.includes('sinh') &&
        !h.includes('hen') &&
        !h.includes('giao') &&
        !h.includes('tra hang')
      ) {
        dateCol = cIdx;
      }

      // Invoice / Bill number
      if (
        billCol < 0 &&
        (h.includes('hoa don') ||
          h.includes('chung tu') ||
          h === 'so hd' ||
          h === 'ma hd' ||
          h === 'so phieu' ||
          h.includes('ma don') ||
          h.includes('bill') ||
          h.includes('invoice'))
      ) {
        billCol = cIdx;
      }

      // Staff column (prefer full name over code)
      if (
        (h.includes('nhan vien') ||
          h.includes('tu van vien') ||
          h.includes('nguoi ban') ||
          h === 'nv ban' ||
          h === 'nv' ||
          h === 'tvv' ||
          h.includes('sale')) &&
        !h.includes('ma nv') &&
        !h.includes('ma nhan vien') &&
        !h.includes('thu ngan')
      ) {
        if (staffCol < 0 || h.includes('ten') || h.includes('ban')) {
          staffCol = cIdx;
        }
      }

      // SKU / Product code
      if (
        skuCol < 0 &&
        (h.includes('ma hang') ||
          h.includes('ma sp') ||
          h.includes('ma san pham') ||
          h.includes('ma hh') ||
          h.includes('sku') ||
          h.includes('barcode') ||
          h.includes('ma vach'))
      ) {
        skuCol = cIdx;
      }

      // Product name
      if (
        productNameCol < 0 &&
        (h.includes('ten hang') || h.includes('ten sp') || h.includes('ten san pham') || h === 'san pham')
      ) {
        productNameCol = cIdx;
      }

      // Product group / category
      if (
        groupCol < 0 &&
        (h.includes('nhom hang') ||
          h.includes('nhom sp') ||
          h.includes('nhom san pham') ||
          h.includes('loai hang') ||
          h.includes('loai sp') ||
          h.includes('chung loai') ||
          h === 'nhom' ||
          h === 'category' ||
          h === 'group')
      ) {
        groupCol = cIdx;
      }

      // Quantity
      if (
        qtyCol < 0 &&
        (h.includes('so luong') || h === 'sl' || h === 'qty' || h === 'quantity')
      ) {
        qtyCol = cIdx;
      }

      // Revenue (prioritize net revenue / thực thu / thành tiền sau CK)
      const isExcludedMoney =
        h.includes('don gia') ||
        h.includes('gia niem yet') ||
        h.includes('chiet khau') ||
        h.includes('giam gia') ||
        h.includes('tien cong') ||
        h.includes('gia von') ||
        h.includes('voucher') ||
        h.includes('thue') ||
        h.includes('vat');

      if (!isExcludedMoney) {
        let prio = 0;
        if (h.includes('thuc thu') || h.includes('thanh tien sau') || h.includes('doanh thu thuan')) {
          prio = 5;
        } else if (h.includes('doanh thu') || h.includes('doanh so')) {
          prio = 4;
        } else if (h.includes('thanh tien') || h.includes('tong tien') || h.includes('gia tri')) {
          prio = 3;
        } else if (h.includes('tien hang') || h.includes('net amount') || h === 'amount' || h === 'total') {
          prio = 2;
        }
        if (prio > revenuePriority) {
          revenuePriority = prio;
          revenueCol = cIdx;
        }
      }
    });

    const score =
      (dateCol >= 0 ? 3 : 0) +
      (revenueCol >= 0 ? 3 : 0) +
      (staffCol >= 0 ? 2 : 0) +
      (billCol >= 0 ? 1 : 0) +
      (skuCol >= 0 ? 1 : 0) +
      (groupCol >= 0 ? 1 : 0) +
      (qtyCol >= 0 ? 1 : 0);

    if (score > bestScore && dateCol >= 0 && revenueCol >= 0) {
      bestScore = score;
      bestMap = {
        headerRowIdx: r,
        dateCol,
        billCol,
        staffCol,
        skuCol,
        productNameCol,
        groupCol,
        qtyCol,
        revenueCol,
      };
    }
  }

  return bestMap;
}

const KNOWN_GROUP_CODES = [
  'NTT',
  'NDN',
  'VTB',
  'NC',
  'ND',
  'BT',
  'DC',
  'LT',
  'MD',
  'CH',
  'VT',
  'NH',
  'K',
  'L',
  'V',
];

function extractProductGroupCode(
  rawGroup: string,
  rawSku: string,
  rawProductName: string,
  existingColumns: string[]
): string {
  const knownSet = new Set([
    ...existingColumns.map((c) => c.toUpperCase()),
    ...KNOWN_GROUP_CODES,
  ]);
  const cleanGroup = rawGroup.trim().toUpperCase();
  if (cleanGroup) {
    if (knownSet.has(cleanGroup)) return cleanGroup;
    // Check if group string starts with a known code (e.g. "NC - Nhẫn cưới")
    const tokenMatch = cleanGroup.match(/^([A-Z]{1,4})\b/);
    if (tokenMatch && knownSet.has(tokenMatch[1])) {
      return tokenMatch[1];
    }
    // Check Vietnamese group names
    const norm = stripAccentsLower(rawGroup);
    if (norm.includes('nhan cuoi')) return 'NC';
    if (norm.includes('nhan dinh hon') || norm.includes('nhan cau hon')) return 'NDN';
    if (norm.includes('nhan nam')) return 'NN';
    if (norm.includes('nhan nu') || norm.includes('nhan thoi trang') || norm.includes('nhan kieu')) return 'NTT';
    if (norm.includes('bong tai') || norm.includes('hoa tai')) return 'BT';
    if (norm.includes('day chuyen')) return 'DC';
    if (norm.includes('lac tay')) return 'LT';
    if (norm.includes('mat day')) return 'MD';
    if (norm.includes('charm')) return 'CH';
    if (norm.includes('vong tay')) return 'VT';
    if (norm.includes('kieng')) return 'K';
    if (cleanGroup.length <= 8) return cleanGroup;
  }

  // Fallback to SKU prefix (e.g. "NC2601..." -> "NC", "NTT..." -> "NTT")
  const cleanSku = rawSku.trim().toUpperCase();
  if (cleanSku) {
    const sortedKnown = Array.from(knownSet).sort((a, b) => b.length - a.length);
    for (const code of sortedKnown) {
      if (cleanSku.startsWith(code) && /^[\d\-_A-Z]/.test(cleanSku.slice(code.length))) {
        return code;
      }
    }
    const prefixMatch = cleanSku.match(/^([A-Z]{2,3})\d/);
    if (prefixMatch) return prefixMatch[1];
  }

  // Last resort from product name
  const normName = stripAccentsLower(rawProductName);
  if (normName.includes('nhan cuoi')) return 'NC';
  if (normName.includes('bong tai')) return 'BT';
  if (normName.includes('day chuyen')) return 'DC';
  if (normName.includes('lac tay')) return 'LT';
  if (normName.includes('mat day')) return 'MD';
  if (normName.includes('charm')) return 'CH';
  if (normName.includes('vong')) return 'VT';
  if (normName.includes('nhan')) return 'ND';

  return '';
}

/**
 * Automatically learns and computes all Summary Report metrics from the attached
 * "Dữ liệu tổng" spreadsheet rows, without relying on Google Sheets formulas.
 */
export function computeSummaryReportFromSalesRows(
  rows: CellPrimitive[][],
  currentReport: HT23ReportData,
  orders: OrderRecord[],
  preferredMonthId?: string
): SalesFileComputeResult {
  const colMap = detectSalesColumns(rows);
  if (!colMap) {
    throw new Error(
      'Không tìm thấy cột Ngày và Doanh thu/Thành tiền trong file Dữ liệu tổng. Vui lòng kiểm tra tiêu đề cột.'
    );
  }

  interface ParsedSaleRow {
    isoDate: string;
    monthId: string;
    day: number;
    billId: string;
    staffRaw: string;
    sku: string;
    groupCode: string;
    qty: number;
    revenue: number;
  }

  const parsedRows: ParsedSaleRow[] = [];
  const monthRowCounts = new Map<string, number>();

  for (let r = colMap.headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;

    // Skip summary / total rows
    const firstFew = `${toText(row[0])} ${toText(row[1])} ${toText(row[colMap.staffCol])}`;
    const firstFewNorm = stripAccentsLower(firstFew);
    if (
      firstFewNorm.startsWith('tong') ||
      firstFewNorm.includes('tong cong') ||
      firstFewNorm === 'total' ||
      firstFewNorm === 'cong'
    ) {
      continue;
    }

    const isoDate = parseSheetDate(row[colMap.dateCol]);
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) continue;

    const revenue = toSafeNumber(row[colMap.revenueCol]);
    const qtyRaw = colMap.qtyCol >= 0 ? toSafeNumber(row[colMap.qtyCol]) : 1;
    const qty = qtyRaw !== 0 ? Math.abs(qtyRaw) : revenue !== 0 ? 1 : 0;

    if (revenue === 0 && qty === 0) continue;

    const monthId = isoDate.slice(0, 7);
    if (!isValidMonthId(monthId)) continue;

    const day = Number(isoDate.slice(8, 10)) || 1;
    const staffRaw = colMap.staffCol >= 0 ? toText(row[colMap.staffCol]) : '';
    const billId =
      colMap.billCol >= 0 && toText(row[colMap.billCol])
        ? toText(row[colMap.billCol])
        : `${isoDate}__${staffRaw || 'store'}__${r}`;
    const sku = colMap.skuCol >= 0 ? toText(row[colMap.skuCol]).toUpperCase() : '';
    const productName =
      colMap.productNameCol >= 0 ? toText(row[colMap.productNameCol]) : '';
    const rawGroup = colMap.groupCol >= 0 ? toText(row[colMap.groupCol]) : '';
    const groupCode = extractProductGroupCode(
      rawGroup,
      sku,
      productName,
      currentReport.productGroupColumns
    );

    parsedRows.push({
      isoDate,
      monthId,
      day,
      billId,
      staffRaw,
      sku,
      groupCode,
      qty,
      revenue,
    });
    monthRowCounts.set(monthId, (monthRowCounts.get(monthId) || 0) + 1);
  }

  if (parsedRows.length === 0) {
    throw new Error(
      'File Dữ liệu tổng không có dòng bán hàng hợp lệ (không đọc được ngày hoặc doanh thu).'
    );
  }

  // Pick target month: prefer preferredMonthId if it has rows in file, else most recent month with substantial rows
  let detectedMonthId = preferredMonthId && isValidMonthId(preferredMonthId)
    ? preferredMonthId
    : currentReport.monthId;

  if (!monthRowCounts.has(detectedMonthId)) {
    const sortedMonths = Array.from(monthRowCounts.entries()).sort((a, b) =>
      b[0].localeCompare(a[0])
    );
    detectedMonthId = sortedMonths[0][0];
  }

  const { year, month } = parseMonthId(detectedMonthId);
  const daysInMonth = getDaysInMonth(year, month);

  // Start from existing report for that month (preserving targets, weeks, KPIs) or fresh month template
  const baseReport =
    currentReport.monthId === detectedMonthId
      ? normalizeStaffAndDailySales(currentReport, detectedMonthId)
      : buildFreshMonthlyReport(detectedMonthId, currentReport, orders);

  const monthRows = parsedRows.filter((pr) => pr.monthId === detectedMonthId);

  // Build mutable staff roster starting with existing staff
  const staffList: LiveStaffReport[] = baseReport.staff.map((s) => ({
    ...s,
    monthActual: 0,
    dailySales: Array.from({ length: daysInMonth }, () => 0),
    aovCurrent: 0,
    aovWeek: 0,
    iptCurrent: 0,
    iptWeek: 0,
    groupCountsToDate: {},
    groupCountsWeek: {},
  }));

  // Helper to resolve or append staff
  const resolveOrAddStaff = (rawName: string): number => {
    const clean = rawName.trim();
    if (!clean) return -1;
    const found = findMatchingStaffIndex(staffList, clean);
    if (found >= 0) return found;

    const palette = STAFF_PALETTE[staffList.length % STAFF_PALETTE.length];
    staffList.push({
      name: clean,
      shortName: getShortName(clean),
      dotColor: palette.dotColor,
      barColor: palette.barColor,
      monthActual: 0,
      monthTarget: Math.round(baseReport.storeMonthTarget / Math.max(1, staffList.length + 1)),
      monthPct: 0,
      missingUntilToday: 0,
      projectedPct: 0,
      projectedRevenue: 0,
      projectedWithOrdersPct: 0,
      projectedWithOrdersRevenue: 0,
      pendingOrdersValue: 0,
      todayTarget: 0,
      todayActual: 0,
      dailySales: Array.from({ length: daysInMonth }, () => 0),
      dailyTargets: Array.from({ length: daysInMonth }, () => 0),
      aovCurrent: 0,
      aovWeek: 0,
      iptCurrent: 0,
      iptWeek: 0,
      weekDaily: [],
      weekTotal: 0,
      groupCountsToDate: {},
      groupCountsWeek: {},
    });
    return staffList.length - 1;
  };

  // Determine active week range (the configured week containing the latest sales day in monthRows)
  const latestDay = monthRows.reduce((m, r) => Math.max(m, r.day), 1);
  const activeWeekRange =
    baseReport.weeklyTargets.find((w) => latestDay >= w.startDay && latestDay <= w.endDay) ||
    baseReport.weeklyTargets[0] || { startDay: 1, endDay: Math.min(7, daysInMonth) };

  const storeDailyRaw = Array.from({ length: daysInMonth }, () => 0);

  // Per-staff accumulators for AOV, IPT, and product groups
  const staffMonthBills = new Map<number, Set<string>>();
  const staffMonthQty = new Map<number, number>();
  const staffMonthRev = new Map<number, number>();
  const staffWeekBills = new Map<number, Set<string>>();
  const staffWeekQty = new Map<number, number>();
  const staffWeekRev = new Map<number, number>();

  const storeGroupMonthTotals = new Map<string, number>();
  const allMonthBills = new Set<string>();
  let totalMonthItems = 0;

  for (const r of monthRows) {
    const dIdx = Math.min(daysInMonth - 1, Math.max(0, r.day - 1));
    storeDailyRaw[dIdx] += r.revenue;
    allMonthBills.add(r.billId);
    totalMonthItems += r.qty;

    if (r.groupCode) {
      storeGroupMonthTotals.set(
        r.groupCode,
        (storeGroupMonthTotals.get(r.groupCode) || 0) + r.qty
      );
    }

    const sIdx = resolveOrAddStaff(r.staffRaw);
    if (sIdx < 0) continue;

    const st = staffList[sIdx];
    st.dailySales[dIdx] += r.revenue;

    if (!staffMonthBills.has(sIdx)) staffMonthBills.set(sIdx, new Set());
    staffMonthBills.get(sIdx)!.add(r.billId);
    staffMonthQty.set(sIdx, (staffMonthQty.get(sIdx) || 0) + r.qty);
    staffMonthRev.set(sIdx, (staffMonthRev.get(sIdx) || 0) + r.revenue);

    if (r.groupCode) {
      st.groupCountsToDate[r.groupCode] = (st.groupCountsToDate[r.groupCode] || 0) + r.qty;
    }

    if (r.day >= activeWeekRange.startDay && r.day <= activeWeekRange.endDay) {
      if (!staffWeekBills.has(sIdx)) staffWeekBills.set(sIdx, new Set());
      staffWeekBills.get(sIdx)!.add(r.billId);
      staffWeekQty.set(sIdx, (staffWeekQty.get(sIdx) || 0) + r.qty);
      staffWeekRev.set(sIdx, (staffWeekRev.get(sIdx) || 0) + r.revenue);

      if (r.groupCode) {
        st.groupCountsWeek[r.groupCode] = (st.groupCountsWeek[r.groupCode] || 0) + r.qty;
      }
    }
  }

  // Finalize per-staff AOV, IPT, and clamp dailySales >= 0
  staffList.forEach((st, sIdx) => {
    st.dailySales = st.dailySales.map((v) => Math.max(0, Math.round(v)));
    st.monthActual = st.dailySales.reduce((s, v) => s + v, 0);

    const mBills = staffMonthBills.get(sIdx)?.size || 0;
    const mRev = Math.max(0, staffMonthRev.get(sIdx) || 0);
    const mQty = Math.max(0, staffMonthQty.get(sIdx) || 0);
    st.aovCurrent = mBills > 0 ? Math.round(mRev / mBills) : 0;
    st.iptCurrent = mBills > 0 ? roundDecimal(mQty / mBills, 2) : 0;

    const wBills = staffWeekBills.get(sIdx)?.size || 0;
    const wRev = Math.max(0, staffWeekRev.get(sIdx) || 0);
    const wQty = Math.max(0, staffWeekQty.get(sIdx) || 0);
    st.aovWeek = wBills > 0 ? Math.round(wRev / wBills) : 0;
    st.iptWeek = wBills > 0 ? roundDecimal(wQty / wBills, 2) : 0;
  });

  // Update product group columns (keep defaults + add any new detected codes)
  const groupColsSet = new Set(baseReport.productGroupColumns);
  for (const code of storeGroupMonthTotals.keys()) {
    if (code && groupColsSet.size < 30) groupColsSet.add(code);
  }
  const productGroupColumns = Array.from(groupColsSet);

  const productGroupsCurrent: LiveProductGroupBar[] = Array.from(storeGroupMonthTotals.entries())
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([code, count], idx) => ({
      code,
      count: Math.round(count),
      color: GROUP_BAR_PALETTE[idx % GROUP_BAR_PALETTE.length],
    }));

  // Compute Top SKUs & Top Groups across all rows present in the attached file (supports 3-month exports too)
  const skuTotals3M = new Map<string, number>();
  const groupTotals3M = new Map<string, number>();
  for (const r of parsedRows) {
    if (r.sku && r.qty > 0) {
      skuTotals3M.set(r.sku, (skuTotals3M.get(r.sku) || 0) + r.qty);
    }
    if (r.groupCode && r.qty > 0) {
      groupTotals3M.set(r.groupCode, (groupTotals3M.get(r.groupCode) || 0) + r.qty);
    }
  }

  const topSkus3M: LiveTopItem[] =
    skuTotals3M.size > 0
      ? Array.from(skuTotals3M.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10)
          .map(([code, count]) => ({ code, count: Math.round(count) }))
      : baseReport.topSkus3M;

  const topGroups3M: LiveTopItem[] =
    groupTotals3M.size > 0
      ? Array.from(groupTotals3M.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10)
          .map(([code, count]) => ({ code, count: Math.round(count) }))
      : baseReport.topGroups3M;

  // Align KPI checklist counts/driveFolders if new staff were added
  const kpiShortNames = staffList.map((s) => s.shortName);
  const kpiChecklist = baseReport.kpiChecklist.map((row) => {
    const counts = Array.from({ length: kpiShortNames.length }, (_, i) => row.counts[i] ?? 0);
    const driveFolders = Array.from(
      { length: kpiShortNames.length },
      (_, i) => row.driveFolders[i] ?? null
    );
    return {
      ...row,
      counts,
      total: counts.reduce((s, n) => s + n, 0),
      driveFolders,
    };
  });

  const dailySales = buildEmptyDailySalesForMonth(year, month).map((entry, idx) => ({
    ...entry,
    sales: Math.max(0, Math.round(storeDailyRaw[idx] || 0)),
  }));

  const draftReport: HT23ReportData = {
    ...baseReport,
    monthId: detectedMonthId,
    year,
    month,
    staff: staffList,
    dailySales,
    productGroupColumns,
    productGroupsCurrent,
    topSkus3M,
    topGroups3M,
    kpiShortNames,
    kpiChecklist,
    lastSyncedAt: new Date().toISOString(),
  };

  const finalReport = recalculateSummaryReport(draftReport, orders);

  return {
    report: finalReport,
    detectedMonthId,
    matchedRows: monthRows.length,
    totalRevenue: finalReport.storeActual,
    billCount: allMonthBills.size,
    itemCount: Math.round(totalMonthItems),
    staffCount: finalReport.staff.length,
  };
}

// ==================== FRESH MONTH BUILDER (AUTO ROLLOVER) ====================

/**
 * Builds a clean fresh report for a new calendar month, inheriting staff roster,
 * monthly & weekly targets, weekly date structure (clamped to new month's days),
 * and KPI checklist rows (with Drive folder links preserved and counts reset to 0).
 */
export function buildFreshMonthlyReport(
  monthId: string,
  templateReport?: HT23ReportData | null,
  orders: OrderRecord[] = []
): HT23ReportData {
  const { year, month } = parseMonthId(monthId);
  const daysInMonth = getDaysInMonth(year, month);
  const base = templateReport ? normalizeStaffAndDailySales(templateReport) : null;

  const storeMonthTarget = base?.storeMonthTarget ?? 1979000000;
  const staffTemplates =
    base && base.staff.length > 0
      ? base.staff
      : HT23_STAFF_REPORT.map((s) => ({
          name: s.name,
          shortName: getShortName(s.name),
          dotColor: s.dotColor,
          barColor: s.barColor,
          monthTarget: s.monthTarget,
        }));

  const staff: LiveStaffReport[] = staffTemplates.map((s, idx) => {
    const palette = STAFF_PALETTE[idx % STAFF_PALETTE.length];
    return {
      name: s.name,
      shortName: s.shortName || getShortName(s.name),
      dotColor: s.dotColor || palette.dotColor,
      barColor: s.barColor || palette.barColor,
      monthActual: 0,
      monthTarget: s.monthTarget || Math.round(storeMonthTarget / staffTemplates.length),
      monthPct: 0,
      missingUntilToday: 0,
      projectedPct: 0,
      projectedRevenue: 0,
      projectedWithOrdersPct: 0,
      projectedWithOrdersRevenue: 0,
      pendingOrdersValue: 0,
      todayTarget: 0,
      todayActual: 0,
      dailySales: Array.from({ length: daysInMonth }, () => 0),
      dailyTargets: Array.from({ length: daysInMonth }, () => 0),
      aovCurrent: 0,
      aovWeek: 0,
      iptCurrent: 0,
      iptWeek: 0,
      weekDaily: [],
      weekTotal: 0,
      groupCountsToDate: {},
      groupCountsWeek: {},
    };
  });

  const kpiShortNames = staff.map((s) => s.shortName);
  const kpiChecklist: LiveKpiChecklistRow[] =
    base && base.kpiChecklist.length > 0
      ? base.kpiChecklist.map((row) => ({
          ...normalizeKpiChecklistRow(row),
          counts: Array.from({ length: kpiShortNames.length }, () => 0),
          total: 0,
          driveFolders: Array.from(
            { length: kpiShortNames.length },
            (_, i) => row.driveFolders[i] ?? null
          ),
        }))
      : buildDefaultKpiChecklist(kpiShortNames.length);

  const weeklyTargets = buildDefaultWeeklyTargets(
    year,
    month,
    storeMonthTarget,
    base?.weeklyTargets
  );

  const fresh: HT23ReportData = {
    monthId,
    year,
    month,
    title: `BÁO CÁO TỔNG HỢP HT23 - THÁNG ${month}/${year}`,
    todayTargetLabel: `TARGET HÔM NAY NGÀY ${isoToDMYSlash(getTodayVN())}`,
    todayIso: getTodayVN(),
    storeMonthTarget,
    storeActual: 0,
    storeCompletionPct: 0,
    storeMissingUntilToday: 0,
    storeProjectedPct: 0,
    storeProjectedRevenue: 0,
    storeProjectedWithOrdersPct: 0,
    storeProjectedWithOrdersRevenue: 0,
    storeTodayTarget: 0,
    staff,
    weekDaysHeader: [],
    dailySales: buildEmptyDailySalesForMonth(year, month),
    weeklyTargets,
    productGroupColumns: base?.productGroupColumns?.length
      ? [...base.productGroupColumns]
      : [...PRODUCT_GROUP_COLUMNS],
    productGroupsCurrent: [],
    topSkus3M: base?.topSkus3M ? [...base.topSkus3M] : [...TOP_SKU_3M],
    topGroups3M: base?.topGroups3M ? [...base.topGroups3M] : [...TOP_GROUP_3M],
    kpiShortNames,
    kpiChecklist,
    lastSyncedAt: null,
  };

  return recalculateSummaryReport(fresh, orders);
}

/**
 * Fallback structure used only on first visit when neither cloud nor localStorage has data.
 */
export function buildInitialFallbackReport(orders: OrderRecord[] = []): HT23ReportData {
  const currentMonthId = getCurrentMonthIdVN();
  const { year, month } = parseMonthId(currentMonthId);

  // If still in initial Dec 2026 seed month, seed with HT23 snapshot; otherwise build fresh month
  if (currentMonthId !== '2026-12') {
    return buildFreshMonthlyReport(currentMonthId, null, orders);
  }

  const storeActual = HT23_DAILY_SALES.reduce((s, d) => s + d.sales, 0);
  const seed: HT23ReportData = {
    monthId: '2026-12',
    year,
    month,
    title: 'BÁO CÁO TỔNG HỢP HT23 - THÁNG 12/2026',
    todayTargetLabel: `TARGET HÔM NAY NGÀY ${isoToDMYSlash(getTodayVN())}`,
    todayIso: getTodayVN(),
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
      { id: 1, label: 'TUẦN 1', startDay: 1, endDay: 7, target: 539100000, projected: 551519200, actual: storeActual, missing: 539100000 - storeActual },
      { id: 2, label: 'TUẦN 2', startDay: 8, endDay: 14, target: 463900000, projected: 0, actual: 0, missing: 463900000 },
      { id: 3, label: 'TUẦN 3', startDay: 15, endDay: 21, target: 550400000, projected: 0, actual: 0, missing: 550400000 },
      { id: 4, label: 'TUẦN 4', startDay: 22, endDay: 31, target: 525600000, projected: 0, actual: 0, missing: 525600000 },
    ],
    productGroupColumns: [...PRODUCT_GROUP_COLUMNS],
    productGroupsCurrent: TOP_PRODUCT_GROUPS_CURRENT,
    topSkus3M: TOP_SKU_3M,
    topGroups3M: TOP_GROUP_3M,
    kpiShortNames: ['Nhi', 'Vy', 'Quỳnh', 'Thu', 'Trang'],
    kpiChecklist: buildDefaultKpiChecklist(5),
    lastSyncedAt: null,
  };

  return recalculateSummaryReport(seed, orders);
}

// ==================== PER-MONTH LOCAL CACHE + LEGACY MIGRATION ====================

function migrateLegacyReportCacheIfNeeded(): void {
  try {
    const raw = localStorage.getItem(LEGACY_REPORT_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<HT23ReportData>;
    if (!parsed || !Array.isArray(parsed.staff) || parsed.staff.length === 0) return;
    const normalized = normalizeStaffAndDailySales(parsed);
    const targetKey = `${MONTH_REPORT_CACHE_PREFIX}${normalized.monthId}`;
    if (!localStorage.getItem(targetKey)) {
      localStorage.setItem(targetKey, JSON.stringify(normalized));
      addLocalMonthToIndex(normalized.monthId);
    }
  } catch {
    // ignore storage/parse errors
  }
}

function addLocalMonthToIndex(monthId: string): void {
  if (!isValidMonthId(monthId)) return;
  try {
    const existing = listLocalSummaryMonths();
    if (!existing.includes(monthId)) {
      const next = Array.from(new Set([...existing, monthId])).sort((a, b) =>
        b.localeCompare(a)
      );
      localStorage.setItem(MONTH_INDEX_CACHE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore quota errors
  }
}

export function listLocalSummaryMonths(): string[] {
  migrateLegacyReportCacheIfNeeded();
  const set = new Set<string>();
  try {
    const rawIdx = localStorage.getItem(MONTH_INDEX_CACHE_KEY);
    if (rawIdx) {
      const arr = JSON.parse(rawIdx) as unknown;
      if (Array.isArray(arr)) {
        arr.forEach((m) => {
          if (typeof m === 'string' && isValidMonthId(m)) set.add(m);
        });
      }
    }
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(MONTH_REPORT_CACHE_PREFIX)) {
        const m = k.slice(MONTH_REPORT_CACHE_PREFIX.length);
        if (isValidMonthId(m)) set.add(m);
      }
    }
  } catch {
    // ignore storage errors
  }
  set.add(getCurrentMonthIdVN());
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function loadCachedSummaryReportForMonth(monthId: string): HT23ReportData | null {
  migrateLegacyReportCacheIfNeeded();
  if (!isValidMonthId(monthId)) return null;
  try {
    const raw = localStorage.getItem(`${MONTH_REPORT_CACHE_PREFIX}${monthId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HT23ReportData>;
    if (!parsed || !Array.isArray(parsed.staff) || parsed.staff.length === 0) {
      return null;
    }
    return normalizeStaffAndDailySales(parsed, monthId);
  } catch {
    return null;
  }
}

export function saveCachedSummaryReportForMonth(
  monthId: string,
  report: HT23ReportData
): void {
  if (!isValidMonthId(monthId)) return;
  try {
    const normalized = normalizeStaffAndDailySales(report, monthId);
    localStorage.setItem(`${MONTH_REPORT_CACHE_PREFIX}${monthId}`, JSON.stringify(normalized));
    addLocalMonthToIndex(monthId);
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Finds the most recent locally cached report (used as template when auto-rolling into a new month).
 */
export function loadLatestCachedSummaryTemplate(): HT23ReportData | null {
  const months = listLocalSummaryMonths();
  for (const m of months) {
    const cached = loadCachedSummaryReportForMonth(m);
    if (cached) return cached;
  }
  return null;
}

/**
 * Removes locally cached Summary Report months that are at least `minMonthsAgo` months
 * older than `currentMonthId` (default: 2 months older).
 */
export function pruneExpiredLocalSummaryReports(
  currentMonthId: string = getCurrentMonthIdVN(),
  minMonthsAgo = 2
): string[] {
  migrateLegacyReportCacheIfNeeded();
  const deleted = new Set<string>();
  const kept = new Set<string>();

  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(MONTH_REPORT_CACHE_PREFIX)) {
        const m = k.slice(MONTH_REPORT_CACHE_PREFIX.length);
        if (isMonthExpiredByOffset(m, currentMonthId, minMonthsAgo)) {
          keysToRemove.push(k);
          deleted.add(m);
        } else if (isValidMonthId(m)) {
          kept.add(m);
        }
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }

    const rawIdx = localStorage.getItem(MONTH_INDEX_CACHE_KEY);
    if (rawIdx) {
      const arr = JSON.parse(rawIdx) as unknown;
      if (Array.isArray(arr)) {
        arr.forEach((m) => {
          if (typeof m === 'string' && isValidMonthId(m)) {
            if (isMonthExpiredByOffset(m, currentMonthId, minMonthsAgo)) {
              deleted.add(m);
            } else {
              kept.add(m);
            }
          }
        });
      }
    }

    kept.add(currentMonthId);
    const sortedKept = Array.from(kept).sort((a, b) => b.localeCompare(a));
    localStorage.setItem(MONTH_INDEX_CACHE_KEY, JSON.stringify(sortedKept));
  } catch {
    // ignore storage errors
  }

  return Array.from(deleted).sort((a, b) => b.localeCompare(a));
}

// ==================== FIREBASE FIRESTORE CLOUD SYNC ====================

function sanitizeGroupCountsMap(raw: Record<string, number> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return out;
  const entries = Object.entries(raw).slice(0, 40);
  for (const [k, v] of entries) {
    if (!k) continue;
    const n = Math.max(0, Math.round(toSafeNumber(v)));
    out[k.slice(0, 32)] = n;
  }
  return out;
}

function buildCompactSummaryPayload(monthId: string, report: HT23ReportData): Record<string, unknown> {
  const normalized = normalizeStaffAndDailySales(report, monthId);
  const { year, month } = parseMonthId(monthId);
  const syncedAt = (normalized.lastSyncedAt || new Date().toISOString()).slice(0, 40);

  return {
    monthId,
    year,
    month,
    title: normalized.title.slice(0, 160),
    todayTargetLabel: normalized.todayTargetLabel.slice(0, 120),
    todayIso: normalized.todayIso.slice(0, 16),
    storeMonthTarget: Math.max(0, Math.min(1000000000000, Math.round(normalized.storeMonthTarget))),
    storeActual: Math.max(0, Math.min(1000000000000, Math.round(normalized.storeActual))),
    storeCompletionPct: roundDecimal(normalized.storeCompletionPct, 2),
    storeMissingUntilToday: Math.round(normalized.storeMissingUntilToday),
    storeProjectedPct: roundDecimal(normalized.storeProjectedPct, 2),
    storeProjectedRevenue: Math.round(normalized.storeProjectedRevenue),
    storeProjectedWithOrdersPct: roundDecimal(normalized.storeProjectedWithOrdersPct, 2),
    storeProjectedWithOrdersRevenue: Math.round(normalized.storeProjectedWithOrdersRevenue),
    storeTodayTarget: Math.max(0, Math.round(normalized.storeTodayTarget)),
    staff: normalized.staff.slice(0, 40).map((s) => ({
      name: s.name.slice(0, 100),
      shortName: s.shortName.slice(0, 40),
      dotColor: (s.dotColor || '#243b70').slice(0, 24),
      barColor: (s.barColor || '#243b70').slice(0, 24),
      monthActual: Math.max(0, Math.round(s.monthActual)),
      monthTarget: Math.max(0, Math.round(s.monthTarget)),
      monthPct: roundDecimal(s.monthPct, 2),
      missingUntilToday: Math.round(s.missingUntilToday),
      projectedPct: roundDecimal(s.projectedPct, 2),
      projectedRevenue: Math.round(s.projectedRevenue),
      projectedWithOrdersPct: roundDecimal(s.projectedWithOrdersPct, 2),
      projectedWithOrdersRevenue: Math.round(s.projectedWithOrdersRevenue),
      pendingOrdersValue: Math.max(0, Math.round(s.pendingOrdersValue)),
      todayTarget: Math.max(0, Math.round(s.todayTarget)),
      todayActual: Math.max(0, Math.round(s.todayActual)),
      dailySales: s.dailySales.slice(0, 31).map((v) => Math.max(0, Math.round(toSafeNumber(v)))),
      dailyTargets: s.dailyTargets.slice(0, 31).map((v) => Math.max(0, Math.round(toSafeNumber(v)))),
      aovCurrent: Math.max(0, Math.round(s.aovCurrent)),
      aovWeek: Math.max(0, Math.round(s.aovWeek)),
      iptCurrent: Math.max(0, roundDecimal(s.iptCurrent, 2)),
      iptWeek: Math.max(0, roundDecimal(s.iptWeek, 2)),
      weekDaily: s.weekDaily.slice(0, 14).map((v) => (v === null ? null : Math.max(0, Math.round(toSafeNumber(v))))),
      weekTotal: Math.max(0, Math.round(s.weekTotal)),
      groupCountsToDate: sanitizeGroupCountsMap(s.groupCountsToDate),
      groupCountsWeek: sanitizeGroupCountsMap(s.groupCountsWeek),
    })),
    weekDaysHeader: normalized.weekDaysHeader.slice(0, 14).map((h) => ({
      dayName: toText(h.dayName).slice(0, 24),
      date: toText(h.date).slice(0, 16),
      isoDate: toText(h.isoDate).slice(0, 16),
    })),
    dailySales: normalized.dailySales.slice(0, 31).map((d) => ({
      day: Math.min(31, Math.max(1, Math.round(d.day))),
      isoDate: d.isoDate.slice(0, 16),
      label: d.label.slice(0, 16),
      sales: Math.max(0, Math.round(d.sales)),
      dailyTarget: d.dailyTarget === null ? null : Math.max(0, Math.round(d.dailyTarget)),
    })),
    weeklyTargets: normalized.weeklyTargets.slice(0, 6).map((w, idx) => {
      const startDay = Math.min(31, Math.max(1, Math.round(w.startDay || 1)));
      const endDay = Math.min(31, Math.max(startDay, Math.round(w.endDay || startDay)));
      return {
        id: idx + 1,
        label: (w.label || `TUẦN ${idx + 1}`).slice(0, 40),
        startDay,
        endDay,
        target: Math.max(0, Math.min(1000000000000, Math.round(w.target))),
        projected: Math.round(w.projected),
        actual: Math.max(0, Math.round(w.actual)),
        missing: Math.round(w.missing),
      };
    }),
    productGroupColumns: normalized.productGroupColumns.slice(0, 40).map((c) => toText(c).slice(0, 32)),
    productGroupsCurrent: normalized.productGroupsCurrent.slice(0, 40).map((g) => ({
      code: toText(g.code).slice(0, 32),
      count: Math.max(0, Math.round(toSafeNumber(g.count))),
      color: toText(g.color || '#243b70').slice(0, 24),
    })),
    topSkus3M: normalized.topSkus3M.slice(0, 40).map((t) => ({
      code: toText(t.code).slice(0, 40),
      count: Math.max(0, Math.round(toSafeNumber(t.count))),
    })),
    topGroups3M: normalized.topGroups3M.slice(0, 40).map((t) => ({
      code: toText(t.code).slice(0, 40),
      count: Math.max(0, Math.round(toSafeNumber(t.count))),
    })),
    kpiShortNames: normalized.kpiShortNames.slice(0, 40).map((n) => toText(n).slice(0, 40)),
    kpiChecklist: normalized.kpiChecklist.slice(0, 50).map((row, idx) => ({
      id: (row.id || `kpi-${idx + 1}`).slice(0, 64),
      title: (row.title || `KPI ${idx + 1}`).slice(0, 200),
      targetDesc: (row.targetDesc || '').slice(0, 300),
      counts: row.counts.slice(0, 40).map((c) => Math.max(0, Math.round(toSafeNumber(c)))),
      total: Math.max(0, Math.round(toSafeNumber(row.total))),
      driveFolders: row.driveFolders.slice(0, 40).map((f) => (f ? String(f).slice(0, 128) : null)),
      driveCountMode: row.driveCountMode ? String(row.driveCountMode).slice(0, 40) : null,
    })),
    lastSyncedAt: syncedAt,
  };
}

function serializeSummaryReportForFirestore(
  monthId: string,
  report: HT23ReportData,
  actorCode: string,
  uid: string
): {
  monthId: string;
  year: number;
  month: number;
  storeMonthTarget: number;
  storeActual: number;
  payloadJson: string;
  updatedByCode: string;
  updatedByUid: string;
} {
  const payloadObj = buildCompactSummaryPayload(monthId, report);
  const { year, month } = parseMonthId(monthId);
  const payloadJson = JSON.stringify(payloadObj);

  return {
    monthId,
    year,
    month,
    storeMonthTarget: Number(payloadObj.storeMonthTarget) || 0,
    storeActual: Number(payloadObj.storeActual) || 0,
    payloadJson,
    updatedByCode: (actorCode || 'HT23').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'HT23',
    updatedByUid: uid,
  };
}

function parseSummaryReportFromFirestoreDoc(
  rawDoc: Record<string, unknown>,
  monthId: string
): HT23ReportData {
  if (typeof rawDoc.payloadJson === 'string' && rawDoc.payloadJson.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawDoc.payloadJson) as Partial<HT23ReportData>;
      return normalizeStaffAndDailySales(parsed, monthId);
    } catch {
      // Fallback to direct fields if JSON parsing fails
    }
  }
  return normalizeStaffAndDailySales(rawDoc as Partial<HT23ReportData>, monthId);
}

export async function fetchSummaryMonthsIndexFromCloud(): Promise<string[] | null> {
  const ref = doc(db, 'summary_reports_index', SUMMARY_STORE_ID);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data() as { months?: unknown };
    if (!Array.isArray(data.months)) return null;
    return data.months
      .filter((m): m is string => typeof m === 'string' && isValidMonthId(m))
      .sort((a, b) => b.localeCompare(a));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `summary_reports_index/${SUMMARY_STORE_ID}`);
    return null;
  }
}

export async function fetchSummaryReportMonthFromCloud(
  monthId: string
): Promise<HT23ReportData | null> {
  if (!isValidMonthId(monthId)) return null;
  const ref = doc(db, 'summary_reports', monthId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    return parseSummaryReportFromFirestoreDoc(data, monthId);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `summary_reports/${monthId}`);
    return null;
  }
}

export function subscribeSummaryReportMonth(
  monthId: string,
  onReport: (report: HT23ReportData | null) => void,
  onMonthsIndex?: (months: string[]) => void
): () => void {
  if (!isValidMonthId(monthId)) return () => {};

  const reportRef = doc(db, 'summary_reports', monthId);
  const indexRef = doc(db, 'summary_reports_index', SUMMARY_STORE_ID);

  const unsubReport = onSnapshot(
    reportRef,
    (snap) => {
      if (!snap.exists()) {
        onReport(null);
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      onReport(parseSummaryReportFromFirestoreDoc(data, monthId));
    },
    () => {
      // Silently preserve local cache on temporary network disconnects
    }
  );

  const unsubIndex = onMonthsIndex
    ? onSnapshot(
        indexRef,
        (snap) => {
          if (!snap.exists()) return;
          const data = snap.data() as { months?: unknown };
          if (Array.isArray(data.months)) {
            const valid = data.months
              .filter((m): m is string => typeof m === 'string' && isValidMonthId(m))
              .sort((a, b) => b.localeCompare(a));
            if (valid.length > 0) onMonthsIndex(valid);
          }
        },
        () => {}
      )
    : () => {};

  return () => {
    unsubReport();
    unsubIndex();
  };
}

export async function saveSummaryReportMonthToCloud(
  monthId: string,
  report: HT23ReportData,
  actor?: { code?: string; name?: string }
): Promise<SaveSummaryCloudResult> {
  const user = auth.currentUser;
  if (!user) {
    return { synced: false, reason: 'not-signed-in' };
  }
  if (!isValidMonthId(monthId)) {
    return { synced: false, reason: 'error', errorMessage: 'Mã tháng không hợp lệ.' };
  }

  const commitWrite = async () => {
    await ensureScheduleMembership(user, {
      code: actor?.code,
      name: actor?.name,
    });

    const reportRef = doc(db, 'summary_reports', monthId);
    const indexRef = doc(db, 'summary_reports_index', SUMMARY_STORE_ID);

    const [existingReportSnap, existingIndexSnap] = await Promise.all([
      getDoc(reportRef),
      getDoc(indexRef),
    ]);

    const cleanActorCode =
      (actor?.code || 'HT23').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'HT23';

    const serialized = serializeSummaryReportForFirestore(
      monthId,
      report,
      cleanActorCode,
      user.uid
    );

    const existingMonths: string[] = existingIndexSnap.exists() && Array.isArray(existingIndexSnap.data()?.months)
      ? (existingIndexSnap.data()!.months as unknown[]).filter(
          (m): m is string => typeof m === 'string' && isValidMonthId(m)
        )
      : [];
    const mergedMonths = Array.from(new Set([...existingMonths, monthId])).sort((a, b) =>
      b.localeCompare(a)
    );
    const latestMonth = mergedMonths[0] || monthId;

    const batch = writeBatch(db);

    if (existingReportSnap.exists()) {
      batch.update(reportRef, {
        storeMonthTarget: serialized.storeMonthTarget,
        storeActual: serialized.storeActual,
        payloadJson: serialized.payloadJson,
        updatedByCode: serialized.updatedByCode,
        updatedByUid: serialized.updatedByUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(reportRef, {
        ...serialized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (existingIndexSnap.exists()) {
      batch.update(indexRef, {
        months: mergedMonths.slice(0, 120),
        latestMonth,
        updatedByCode: cleanActorCode,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(indexRef, {
        storeId: SUMMARY_STORE_ID,
        months: mergedMonths.slice(0, 120),
        latestMonth,
        updatedByCode: cleanActorCode,
        updatedByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  };

  try {
    await commitWrite();
    return { synced: true };
  } catch (firstErr) {
    // Refresh Firebase ID token once in case the session token just rotated or membership was just created
    try {
      await user.getIdToken(true);
      await commitWrite();
      return { synced: true };
    } catch (err) {
      const finalErr = err ?? firstErr;
      console.error('saveSummaryReportMonthToCloud error:', finalErr);
      const msg = finalErr instanceof Error ? finalErr.message : String(finalErr);
      if (msg.toLowerCase().includes('permission')) {
        return {
          synced: false,
          reason: 'permission-denied',
          errorMessage: 'Tài khoản Google này chưa có quyền đồng bộ Báo cáo tổng hợp lên đám mây.',
        };
      }
      return {
        synced: false,
        reason: 'error',
        errorMessage: 'Không thể đồng bộ Báo cáo tổng hợp lên đám mây lúc này.',
      };
    }
  }
}

export interface PruneSummaryReportsResult {
  deletedCloudMonths: string[];
  deletedLocalMonths: string[];
  remainingMonths: string[];
}

/**
 * Automatically deletes Summary Report documents in Firestore (`summary_reports/{monthId}`)
 * and local cache that are at least `minMonthsAgo` months older than `currentMonthId` (default: 2 months).
 * Also updates `summary_reports_index/ht23` cleanly while ensuring at least `currentMonthId` remains.
 */
export async function pruneExpiredCloudSummaryReports(
  currentMonthId: string = getCurrentMonthIdVN(),
  actor?: { code?: string; name?: string },
  minMonthsAgo = 2
): Promise<PruneSummaryReportsResult> {
  const deletedLocalMonths = pruneExpiredLocalSummaryReports(currentMonthId, minMonthsAgo);
  const user = auth.currentUser;
  if (!user || !isValidMonthId(currentMonthId)) {
    return {
      deletedCloudMonths: [],
      deletedLocalMonths,
      remainingMonths: listLocalSummaryMonths(),
    };
  }

  const deletedCloudMonths: string[] = [];
  let cloudIndexMonths: string[] = [];

  try {
    await ensureScheduleMembership(user, {
      code: actor?.code,
      name: actor?.name,
    });

    const indexRef = doc(db, 'summary_reports_index', SUMMARY_STORE_ID);
    const indexSnap = await getDoc(indexRef);

    if (indexSnap.exists() && Array.isArray(indexSnap.data()?.months)) {
      cloudIndexMonths = (indexSnap.data()!.months as unknown[]).filter(
        (m): m is string => typeof m === 'string' && isValidMonthId(m)
      );
    }

    const expiredInIndex = cloudIndexMonths.filter((m) =>
      isMonthExpiredByOffset(m, currentMonthId, minMonthsAgo)
    );

    if (expiredInIndex.length === 0) {
      return {
        deletedCloudMonths: [],
        deletedLocalMonths,
        remainingMonths: Array.from(
          new Set([currentMonthId, ...cloudIndexMonths, ...listLocalSummaryMonths()])
        ).sort((a, b) => b.localeCompare(a)),
      };
    }

    const deletedSet = new Set<string>();
    for (const monthId of expiredInIndex) {
      try {
        await deleteDoc(doc(db, 'summary_reports', monthId));
        deletedCloudMonths.push(monthId);
        deletedSet.add(monthId);
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('permission')) {
          // Non-admin Google account cannot delete cloud summary docs; abort cleanly
          break;
        }
      }
    }

    if (deletedSet.size > 0 && indexSnap.exists()) {
      const nextMonths = Array.from(
        new Set([
          currentMonthId,
          ...cloudIndexMonths.filter((m) => !deletedSet.has(m)),
        ])
      )
        .sort((a, b) => b.localeCompare(a))
        .slice(0, 120);

      const cleanActorCode =
        (actor?.code || 'HT23').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'HT23';

      try {
        await updateDoc(indexRef, {
          months: nextMonths,
          latestMonth: nextMonths[0] || currentMonthId,
          updatedByCode: cleanActorCode,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
        cloudIndexMonths = nextMonths;
      } catch {
        // Index update will retry on next save/sync
      }
    }
  } catch {
    // Preserve local state safely if offline or temporarily unreachable
  }

  return {
    deletedCloudMonths: deletedCloudMonths.sort((a, b) => b.localeCompare(a)),
    deletedLocalMonths,
    remainingMonths: Array.from(
      new Set([currentMonthId, ...cloudIndexMonths, ...listLocalSummaryMonths()])
    ).sort((a, b) => b.localeCompare(a)),
  };
}

// ==================== GOOGLE DRIVE KPI AUTO-COUNTING ====================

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
