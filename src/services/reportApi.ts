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
import { isExcludedFromReportsStaff } from '../types/auth';
import { getTodayVN, parseSheetDate } from './sheetsApi';
import { REPORT_SHEET_IMPORT_URL, type CellPrimitive } from './sheetImportApi';

const SUMMARY_STORE_ID = 'ht23';
const LEGACY_REPORT_CACHE_KEY = 'ht23_summary_report_cache_v1';
const MONTH_REPORT_CACHE_PREFIX = 'ht23_summary_report_month_v2_';
const MONTH_INDEX_CACHE_KEY = 'ht23_summary_report_months_v2';
const DRIVE_KPI_COUNTS_CACHE_KEY = 'ht23_drive_kpi_counts_v1';
const DAILY_DRIVE_KPI_SCAN_DATE_KEY = 'ht23_daily_drive_kpi_scan_date_v1';
const TOTAL_DATA_COL_R_CACHE_KEY = 'ht23_total_data_col_r_cache_v1';
const TOTAL_DATA_COL_R_INDEX = 17; // Column R (0-based: A=0 .. Q=16, R=17)

export const TIKTOK_LIVE_KPI_DRIVE_FOLDER_ID = '1mjzlyX62qoYCIiSsk5Z7v2jLc583DEoO';
export type DriveKpiCountMode = 'images' | 'subfolders_with_images' | 'has_any_image';
export type DriveKpiCountsMap = Record<string, number>;

const STAFF_PALETTE = [
  { dotColor: '#1e3a8a', barColor: '#2563eb' },
  { dotColor: '#2563eb', barColor: '#3b5bdb' },
  { dotColor: '#60a5fa', barColor: '#6b85d6' },
  { dotColor: '#b779db', barColor: '#b779db' },
  { dotColor: '#9333ea', barColor: '#9333ea' },
  { dotColor: '#0ea5e9', barColor: '#0284c7' },
  { dotColor: '#10b981', barColor: '#059669' },
  { dotColor: '#f59e0b', barColor: '#d97706' },
];

const GROUP_BAR_PALETTE = [
  '#2563eb',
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
  dailySales: number[]; // net daily sales aligned with dates (grossDailySales - tradeInDeductions; may be negative on heavy trade-in days)
  grossDailySales?: number[]; // daily sales after excluding gold/bullion SKUs, BEFORE Mua đổi K=100 deductions
  tradeInDeductions?: number[]; // daily Mua đổi (K=100, Col O) deductions per staff
  extraDailyByIso?: Record<string, number>; // carryover net daily sales for previous-month days in Week 1 (Mon..monthStart-1)
  grossExtraDailyByIso?: Record<string, number>; // carryover gross sales before Mua đổi deductions
  tradeInExtraByIso?: Record<string, number>; // carryover Mua đổi (K=100) deductions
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
  startDay: number; // 1..daysInMonth (1 when week begins in previous month)
  endDay: number; // startDay..daysInMonth
  startIso?: string; // exact YYYY-MM-DD Monday (may belong to end of previous month)
  endIso?: string; // exact YYYY-MM-DD Sunday or month end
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
  revenue?: number;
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

export interface SummaryFormulaBreakdown {
  formulaVersion: number; // 2 = legacy 12 SKUs; 3 = V24K trừ C/LN; 4 = V24K trừ C/LN & mã VONG/KIENG + Mua đổi (K=100)
  rawTotalBeforeSkuExclusion: number;
  excludedSkuRows: number;
  excludedSkuAmount: number;
  netAfterSkuExclusion: number;
  tradeInDeductionAmount: number;
  tradeInMatchedRows: number;
  netFinalTotal: number;
  salesSourceFile?: string | null;
  tradeInSourceFile?: string | null;
  salesUpdatedAt?: string | null;
  tradeInUpdatedAt?: string | null;
}

export interface SlowMovingSkuItem {
  sku: string;
  groupLabel: string;
  groupCode: string;
  goldType: string;
  color: string;
  stockCount: number;
  sold3M: number;
  sellThroughPct: number;
  oldestImportDate: string; // YYYY-MM-DD or ''
  maxStockAgeDays: number;
  avgStockAgeDays: number;
  sizes?: string;
  info?: string;
  status: 'dead' | 'slow';
}

export interface SlowMovingGroupItem {
  groupLabel: string;
  groupCode: string;
  stockCount: number;
  skuCount: number;
  deadSkuCount: number;
  sold3M: number;
  sellThroughPct: number;
  maxStockAgeDays: number;
  avgStockAgeDays: number;
}

export interface SlowMovingReportData {
  reportDate: string; // YYYY-MM-DD
  sourceFile: string | null;
  updatedAt: string;
  salesBasisLabel: string;
  salesBasisTotalSold: number;
  hasFullSalesMap: boolean;
  totalStockItems: number;
  totalStockSkus: number;
  deadStockItems: number;
  deadStockSkus: number;
  slowStockItems: number;
  slowStockSkus: number;
  agedOver90Items: number;
  excluded24k0kItems: number;
  slowSkus: SlowMovingSkuItem[];
  slowGroups: SlowMovingGroupItem[];
}

export interface SlowMovingComputeResult {
  slowMovingReport: SlowMovingReportData;
  matchedRows: number;
  excluded24k0kRows: number;
  skippedSoldRows: number;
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
  sales3mSkuCounts?: Record<string, number>;
  sales3mGroupCounts?: Record<string, number>;
  sales3mSourceLabel?: string | null;
  slowMovingReport?: SlowMovingReportData;
  kpiShortNames: string[];
  kpiChecklist: LiveKpiChecklistRow[];
  extraDailySalesByIso?: Record<string, number>; // carryover net store daily sales for previous-month days in Week 1
  formulaBreakdown?: SummaryFormulaBreakdown;
  totalDataColRCodes?: string[]; // Unique non-empty values from Column R of uploaded "Dữ liệu tổng"
  totalDataColRSourceFile?: string | null;
  totalDataColRUpdatedAt?: string | null;
  lastSyncedAt: string | null;
}

export interface TotalDataColRCache {
  codes: string[];
  sourceFile: string | null;
  updatedAt: string | null;
}

export function normalizeOrderCodeForMatch(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .normalize('NFC')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

const COL_R_HEADER_LABELS = new Set([
  'ma don',
  'ma don hang',
  'ma dat hang',
  'ma phieu',
  'ma phieu dat',
  'ma hoa don',
  'so phieu',
  'so don',
  'phieu dat',
  'phieu dat hang',
  'don dat hang',
  'don hang',
  'ghi chu',
  'tong',
  'tong cong',
  'total',
  'stt',
]);

function isColRHeaderOrNoise(rawText: string): boolean {
  const norm = rawText
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .toLowerCase();
  if (!norm) return true;
  if (COL_R_HEADER_LABELS.has(norm)) return true;
  if (norm.startsWith('tong cong') || norm === 'cong') return true;
  return false;
}

/**
 * Extracts unique non-empty values from Column R (index 17) of a "Dữ liệu tổng" table.
 */
export function extractTotalDataColRCodes(
  rows: unknown[][],
  startRowIdx = 0
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const start = Math.max(0, startRowIdx);
  for (let r = start; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row) || row.length <= TOTAL_DATA_COL_R_INDEX) continue;
    const rawVal = row[TOTAL_DATA_COL_R_INDEX];
    if (rawVal === null || rawVal === undefined) continue;
    const cleaned = String(rawVal).normalize('NFC').trim().slice(0, 80);
    if (!cleaned || cleaned === '-' || cleaned === '—') continue;
    if (isColRHeaderOrNoise(cleaned)) continue;
    const norm = normalizeOrderCodeForMatch(cleaned);
    if (!norm || norm.length < 3 || seen.has(norm)) continue;
    seen.add(norm);
    out.push(cleaned);
    if (out.length >= 4000) break;
  }
  return out;
}

export function saveCachedTotalDataColRCodes(cache: TotalDataColRCache): void {
  try {
    const cleanedCodes = Array.isArray(cache.codes)
      ? cache.codes
          .map((c) => String(c || '').normalize('NFC').trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 4000)
      : [];
    window.localStorage.setItem(
      TOTAL_DATA_COL_R_CACHE_KEY,
      JSON.stringify({
        codes: cleanedCodes,
        sourceFile: cache.sourceFile || null,
        updatedAt: cache.updatedAt || null,
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCachedTotalDataColRCodes(): TotalDataColRCache | null {
  try {
    const raw = window.localStorage.getItem(TOTAL_DATA_COL_R_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TotalDataColRCache>;
    if (!parsed || !Array.isArray(parsed.codes)) return null;
    return {
      codes: parsed.codes
        .map((c) => String(c || '').normalize('NFC').trim())
        .filter(Boolean),
      sourceFile: typeof parsed.sourceFile === 'string' ? parsed.sourceFile : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    };
  } catch {
    return null;
  }
}

/**
 * Fallback live reader: fetches Column R (index 17) directly from the "Dữ liệu" tab
 * on Google Sheet BÁO CÁO TỔNG HỢP HT23 when no locally/Firestore-saved Column R codes exist yet.
 */
export async function fetchTotalDataColRCodesFromSheet(): Promise<{
  codes: string[];
  sheetName: string;
}> {
  const candidates = ['Dữ liệu', 'Tổng hợp'];
  let lastError: string | null = null;
  for (const sheetName of candidates) {
    try {
      const url = `${REPORT_SHEET_IMPORT_URL}?sheet=${encodeURIComponent(sheetName)}&_ts=${Date.now()}`;
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store',
      });
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      const text = await res.text();
      const parsed = JSON.parse(text) as unknown;
      const rows = Array.isArray(parsed)
        ? (parsed as unknown[][])
        : parsed && Array.isArray((parsed as { data?: unknown[][] }).data)
        ? (parsed as { data: unknown[][] }).data
        : [];
      if (rows.length === 0) continue;
      const codes = extractTotalDataColRCodes(rows, 0);
      if (codes.length > 0) {
        return { codes, sheetName };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'fetch-error';
    }
  }
  if (lastError) {
    return { codes: [], sheetName: 'Dữ liệu' };
  }
  return { codes: [], sheetName: 'Dữ liệu' };
}

function isBoundaryChar(ch: string | undefined): boolean {
  if (!ch) return true;
  return !/[A-Z0-9]/.test(ch);
}

/**
 * Compares unreturned orders' `maDon` against Column R codes from "Dữ liệu tổng".
 * Returns a map of `{ [orderId]: matchedColRValue }` for every unreturned order that matches.
 */
export function findUnreturnedOrdersMatchingColR(
  orders: OrderRecord[],
  colRCodes: string[]
): Record<string, string> {
  const normToRaw = new Map<string, string>();
  const normalizedEntries: Array<{ norm: string; raw: string }> = [];

  for (const raw of colRCodes) {
    const cleaned = String(raw || '').normalize('NFC').trim();
    const norm = normalizeOrderCodeForMatch(cleaned);
    if (!norm || norm.length < 3) continue;
    if (!normToRaw.has(norm)) {
      normToRaw.set(norm, cleaned);
      normalizedEntries.push({ norm, raw: cleaned });
    }
  }

  const matches: Record<string, string> = {};
  if (normToRaw.size === 0) return matches;

  for (const order of orders) {
    if (order.traHang) continue;
    const normMaDon = normalizeOrderCodeForMatch(order.maDon);
    if (!normMaDon || normMaDon.length < 3) continue;

    const exact = normToRaw.get(normMaDon);
    if (exact) {
      matches[order.id] = exact;
      continue;
    }

    // Token-bounded containment fallback for annotated cells in Column R (e.g. "Trả PDH261213-45387")
    if (normMaDon.length >= 6) {
      for (const entry of normalizedEntries) {
        const idx = entry.norm.indexOf(normMaDon);
        if (idx === -1) continue;
        const before = entry.norm[idx - 1];
        const after = entry.norm[idx + normMaDon.length];
        if (isBoundaryChar(before) && isBoundaryChar(after)) {
          matches[order.id] = entry.raw;
          break;
        }
      }
    }
  }

  return matches;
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
  excludedRows: number;
  excludedRevenue: number;
  rawTotalBeforeSkuExclusion: number;
  netAfterSkuExclusion: number;
  tradeInDeductionAmount: number;
  totalRevenue: number;
  billCount: number;
  itemCount: number;
  staffCount: number;
}

export interface TradeInFileComputeResult {
  report: HT23ReportData;
  detectedMonthId: string;
  matchedRows: number;
  totalDeduction: number;
  netFinalTotal: number;
  unmatchedStaffRows: number;
  unmatchedStaffNames: string[];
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

export const MIN_REPORT_MONTH_ID = '2026-12';

export function isAllowedReportMonthId(monthId: string): boolean {
  return isValidMonthId(monthId) && monthId >= MIN_REPORT_MONTH_ID;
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

export function formatIsoDateUTC(year: number, month: number, dayOffsetFrom1: number): string {
  const dt = new Date(Date.UTC(year, month - 1, dayOffsetFrom1));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToIso(iso: string, deltaDays: number): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

export function enumerateIsoDates(startIso: string, endIso: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startIso) || !/^\d{4}-\d{2}-\d{2}$/.test(endIso)) {
    return [];
  }
  if (startIso > endIso) return [];
  const out: string[] = [];
  let cur = startIso;
  for (let i = 0; i < 45 && cur <= endIso; i++) {
    out.push(cur);
    if (cur === endIso) break;
    cur = addDaysToIso(cur, 1);
  }
  return out;
}

/**
 * Returns the Monday ISO date (YYYY-MM-DD) starting Week 1 for a given month.
 * If day 1 is not Monday, Week 1 begins on the Monday at the end of the previous month (e.g. 2026-11-30 for Dec 2026).
 */
export function getWeek1MondayIso(year: number, month: number): string {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0 = Sun, 1 = Mon .. 6 = Sat
  const backDays = firstDow === 1 ? 0 : firstDow === 0 ? 6 : firstDow - 1;
  return formatIsoDateUTC(year, month, 1 - backDays);
}

export function formatWeekRangeLabel(startIso: string, endIso: string): string {
  const sm = startIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const em = endIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!sm || !em) return '';
  if (`${sm[1]}-${sm[2]}` === `${em[1]}-${em[2]}`) {
    return `${sm[3]}–${em[3]}/${em[2]}`;
  }
  return `${sm[3]}/${sm[2]}–${em[3]}/${em[2]}`;
}

export interface MondayToSundayWeekIsoRange {
  startIso: string;
  endIso: string;
  startDay: number;
  endDay: number;
}

/**
 * Splits a month into Monday–Sunday (T2–CN) weeks.
 * Week 1 ALWAYS starts on Monday (may fall in the last days of the previous month, e.g. 30/11–06/12);
 * subsequent weeks run Monday–Sunday through month end.
 */
export function getMondayToSundayWeekIsoRanges(
  year: number,
  month: number
): MondayToSundayWeekIsoRange[] {
  const daysInMonth = getDaysInMonth(year, month);
  const monthStartIso = formatIsoDateUTC(year, month, 1);
  const monthEndIso = formatIsoDateUTC(year, month, daysInMonth);
  let curStart = getWeek1MondayIso(year, month);
  const ranges: MondayToSundayWeekIsoRange[] = [];

  for (let i = 0; i < 6 && curStart <= monthEndIso; i++) {
    const dow = getUtcWeekdayFromIso(curStart);
    const daysToSun = dow === 0 ? 0 : 7 - dow;
    const candidateEnd = addDaysToIso(curStart, daysToSun);
    const curEnd = candidateEnd > monthEndIso ? monthEndIso : candidateEnd;
    const startDay = curStart < monthStartIso ? 1 : Number(curStart.slice(8, 10)) || 1;
    const endDay = Number(curEnd.slice(8, 10)) || daysInMonth;
    ranges.push({
      startIso: curStart,
      endIso: curEnd,
      startDay: Math.min(daysInMonth, Math.max(1, startDay)),
      endDay: Math.min(daysInMonth, Math.max(1, endDay)),
    });
    curStart = addDaysToIso(curEnd, 1);
  }
  return ranges;
}

export function getMondayToSundayWeekRanges(year: number, month: number): Array<[number, number]> {
  return getMondayToSundayWeekIsoRanges(year, month).map((r) => [r.startDay, r.endDay]);
}

function sanitizeExtraIsoMap(raw: unknown, allowNegative = true): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [iso, val] of Object.entries(raw as Record<string, unknown>).slice(0, 14)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
    const num = Math.round(toSafeNumber(val));
    const clean = allowNegative ? num : Math.max(0, num);
    if (clean !== 0) {
      out[iso] = clean;
    }
  }
  return out;
}

function resolveWeeklyTargetIsoBounds(
  wk: Pick<LiveWeeklyTarget, 'startDay' | 'endDay' | 'startIso' | 'endIso'>,
  idx: number,
  year: number,
  month: number
): MondayToSundayWeekIsoRange {
  const daysInMonth = getDaysInMonth(year, month);
  const week1MondayIso = getWeek1MondayIso(year, month);
  const monthStartIso = formatIsoDateUTC(year, month, 1);
  const monthEndIso = formatIsoDateUTC(year, month, daysInMonth);

  const fallbackStartDay = Math.min(daysInMonth, Math.max(1, Math.round(wk.startDay || 1)));
  const fallbackEndDay = Math.min(
    daysInMonth,
    Math.max(fallbackStartDay, Math.round(wk.endDay || fallbackStartDay))
  );

  let startIso =
    wk.startIso &&
    /^\d{4}-\d{2}-\d{2}$/.test(wk.startIso) &&
    wk.startIso >= week1MondayIso &&
    wk.startIso <= monthEndIso
      ? wk.startIso
      : formatIsoDateUTC(year, month, fallbackStartDay);

  if (!wk.startIso && idx === 0 && fallbackStartDay === 1 && week1MondayIso < monthStartIso) {
    startIso = week1MondayIso;
  }

  let endIso =
    wk.endIso &&
    /^\d{4}-\d{2}-\d{2}$/.test(wk.endIso) &&
    wk.endIso >= startIso &&
    wk.endIso <= monthEndIso
      ? wk.endIso
      : formatIsoDateUTC(year, month, fallbackEndDay);

  if (endIso < startIso) {
    endIso = startIso;
  }

  const startDay = startIso < monthStartIso ? 1 : Number(startIso.slice(8, 10)) || 1;
  const endDay = endIso < monthStartIso ? 1 : Number(endIso.slice(8, 10)) || daysInMonth;

  return {
    startIso,
    endIso,
    startDay: Math.min(daysInMonth, Math.max(1, startDay)),
    endDay: Math.min(daysInMonth, Math.max(startDay, endDay)),
  };
}

/**
 * Checks if existing weeklyTargets still use the legacy fixed 1-7 / 8-14 / 15-21 / 22-end layout
 * on a month whose 1st day is NOT a Monday.
 */
function isLegacyFixed4WeekLayout(
  weeks: LiveWeeklyTarget[],
  year: number,
  month: number
): boolean {
  const daysInMonth = getDaysInMonth(year, month);
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  if (firstDow === 1) return false; // 1-7 already happens to be Mon-Sun
  if (weeks.length !== 4) return false;
  return (
    !weeks[0]?.startIso &&
    weeks[0]?.startDay === 1 &&
    weeks[0]?.endDay === Math.min(7, daysInMonth) &&
    weeks[1]?.startDay === Math.min(8, daysInMonth) &&
    weeks[1]?.endDay === Math.min(14, daysInMonth) &&
    weeks[2]?.startDay === Math.min(15, daysInMonth) &&
    weeks[2]?.endDay === Math.min(21, daysInMonth) &&
    weeks[3]?.startDay === Math.min(22, daysInMonth) &&
    weeks[3]?.endDay === daysInMonth
  );
}

export function buildDefaultWeeklyTargets(
  year: number,
  month: number,
  storeMonthTarget: number,
  templateWeeks?: LiveWeeklyTarget[]
): LiveWeeklyTarget[] {
  const monSunRanges = getMondayToSundayWeekIsoRanges(year, month);

  if (
    Array.isArray(templateWeeks) &&
    templateWeeks.length >= 1 &&
    !isLegacyFixed4WeekLayout(templateWeeks, year, month)
  ) {
    const templateSum = templateWeeks.reduce((s, w) => s + Math.max(0, w.target || 0), 0);
    return templateWeeks.slice(0, 6).map((w, idx) => {
      const bounds = resolveWeeklyTargetIsoBounds(w, idx, year, month);
      let target = Math.max(0, Math.round(w.target || 0));
      if (templateSum > 0 && storeMonthTarget > 0 && Math.abs(templateSum - storeMonthTarget) > 1000) {
        target = Math.round((target / templateSum) * storeMonthTarget);
      }

      return {
        id: idx + 1,
        label: (w.label || `TUẦN ${idx + 1}`).trim(),
        startDay: bounds.startDay,
        endDay: bounds.endDay,
        startIso: bounds.startIso,
        endIso: bounds.endIso,
        target,
        projected: 0,
        actual: 0,
        missing: target,
      };
    });
  }

  // Distribute storeMonthTarget proportionally by number of days in each Monday–Sunday week
  const weekDayCounts = monSunRanges.map((r) => Math.max(1, enumerateIsoDates(r.startIso, r.endIso).length));
  const totalWeekDaysSum = Math.max(1, weekDayCounts.reduce((s, n) => s + n, 0));
  let allocated = 0;
  return monSunRanges.map((range, idx) => {
    const isLast = idx === monSunRanges.length - 1;
    const weekDays = weekDayCounts[idx] || 1;
    const target = isLast
      ? Math.max(0, Math.round(storeMonthTarget - allocated))
      : Math.max(0, Math.round((storeMonthTarget * weekDays) / totalWeekDaysSum));
    allocated += target;
    return {
      id: idx + 1,
      label: `TUẦN ${idx + 1}`,
      startDay: range.startDay,
      endDay: range.endDay,
      startIso: range.startIso,
      endIso: range.endIso,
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
      driveFolders: Array.from({ length: staffCount }, () => TIKTOK_LIVE_KPI_DRIVE_FOLDER_ID),
      driveCountMode: 'has_any_image',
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

  const inferredDriveMode = getKpiDriveCountMode({ title, targetDesc });
  const resolvedDriveMode =
    inferredDriveMode === 'has_any_image'
      ? 'has_any_image'
      : (row.driveCountMode ?? inferredDriveMode);

  let driveFolders = Array.isArray(row.driveFolders) ? row.driveFolders : [];
  if (resolvedDriveMode === 'has_any_image') {
    const targetLen = Math.max(row.counts?.length || 0, driveFolders.length, 5);
    driveFolders = Array.from({ length: targetLen }, () => TIKTOK_LIVE_KPI_DRIVE_FOLDER_ID);
  }

  return {
    ...row,
    title,
    targetDesc,
    driveFolders,
    driveCountMode: resolvedDriveMode,
  };
}

export type BonusKpiLinkTab =
  | 'combo'
  | 'bill'
  | 'vntt'
  | 'kpi'
  | 'kpi_tiktok'
  | 'vong_kieng'
  | 'voucher_sn'
  | 'thu_cu_moi';

export const BONUS_KPI_LINK_META: Record<
  BonusKpiLinkTab,
  {
    tabLabel: string;
    defaultTitle: string;
    defaultUnit: string;
    defaultRowId: string;
  }
> = {
  combo: {
    tabLabel: 'BC Thưởng Combo',
    defaultTitle: 'Combo từ 2 sản phẩm',
    defaultUnit: 'combo',
    defaultRowId: 'kpi-combo',
  },
  bill: {
    tabLabel: 'BC Thưởng Bill',
    defaultTitle: 'Giá trị Bill',
    defaultUnit: 'bill',
    defaultRowId: 'kpi-bill-value',
  },
  vntt: {
    tabLabel: 'BC VNTT',
    defaultTitle: 'Doanh số VNTT & TTP',
    defaultUnit: 'đơn',
    defaultRowId: 'kpi-vntt',
  },
  kpi: {
    tabLabel: 'BC KPI (Video TikTok)',
    defaultTitle: 'Bài đăng tiktok',
    defaultUnit: 'video',
    defaultRowId: 'kpi-tiktok-post',
  },
  kpi_tiktok: {
    tabLabel: 'KPI Tiktok',
    defaultTitle: 'Đơn bán tiktok',
    defaultUnit: 'bill',
    defaultRowId: 'kpi-tiktok-order',
  },
  vong_kieng: {
    tabLabel: 'Vòng/Kiềng',
    defaultTitle: 'Vòng/Kiềng 24K',
    defaultUnit: 'sp',
    defaultRowId: 'kpi-vong-kieng',
  },
  voucher_sn: {
    tabLabel: 'Voucher SN',
    defaultTitle: 'Voucher sinh nhật',
    defaultUnit: 'bill',
    defaultRowId: 'kpi-voucher-sn',
  },
  thu_cu_moi: {
    tabLabel: 'Thu cũ mới',
    defaultTitle: 'Thu cũ đổi mới',
    defaultUnit: 'phiếu',
    defaultRowId: 'kpi-thu-cu-moi',
  },
};

const PER_STAFF_TARGET_REGEX =
  /(\d+(?:[.,]\d+)?)(\s*[^\n/]*?\/\s*(?:1\s*)?(?:nv|nhân\s*viên)\b)/i;

/**
 * Extracts numeric per-staff target from KPI target description (e.g. "20 đánh giá/nv" -> 20,
 * "Min 5 bill / nv" -> 5, "1sp/nv" -> 1, "15 KH/nv" -> 15).
 */
export function extractPerStaffTarget(targetDesc: string): number | null {
  if (!targetDesc) return null;
  const match = targetDesc.match(PER_STAFF_TARGET_REGEX);
  if (!match) return null;
  const val = Number(match[1].replace(',', '.'));
  return Number.isFinite(val) && val > 0 ? val : null;
}

/**
 * Updates the numeric per-staff target inside `targetDesc` while preserving unit & explanatory notes.
 */
export function applyPerStaffTargetToDesc(
  targetDesc: string,
  nextTarget: number | null,
  fallbackUnit = 'mục'
): string {
  const cleanDesc = (targetDesc || '').trim();
  if (nextTarget === null || !Number.isFinite(nextTarget) || nextTarget <= 0) {
    if (!cleanDesc) return '';
    if (PER_STAFF_TARGET_REGEX.test(cleanDesc)) {
      return 'Không áp dụng chỉ tiêu cố định';
    }
    return cleanDesc;
  }

  const formattedNum = Number.isInteger(nextTarget)
    ? String(nextTarget)
    : String(Math.round(nextTarget * 10) / 10).replace('.', ',');

  if (PER_STAFF_TARGET_REGEX.test(cleanDesc)) {
    return cleanDesc.replace(PER_STAFF_TARGET_REGEX, `${formattedNum}$2`);
  }

  if (
    !cleanDesc ||
    /^nhập\s*định\s*mức/i.test(cleanDesc) ||
    /^không\s*áp\s*dụng/i.test(cleanDesc)
  ) {
    return `${formattedNum} ${fallbackUnit}/nv`;
  }

  return `${formattedNum} ${fallbackUnit}/nv · ${cleanDesc}`;
}

export function matchKpiRowToBonusTab(
  row: Pick<LiveKpiChecklistRow, 'id' | 'title' | 'targetDesc'>
): BonusKpiLinkTab | null {
  const id = (row.id || '').toLowerCase();
  const title = (row.title || '').trim();
  const targetDesc = (row.targetDesc || '').trim();

  if (id === 'kpi-combo' || /combo/i.test(title)) return 'combo';
  if (
    id === 'kpi-tiktok-order' ||
    /đơn\s*bán\s*tiktok|kpi\s*tiktok/i.test(title)
  ) {
    return 'kpi_tiktok';
  }
  if (id === 'kpi-vong-kieng' || /vòng|kiềng/i.test(title)) return 'vong_kieng';
  if (
    id === 'kpi-bill-value' ||
    /giá\s*trị\s*bill|bill\s*(?:từ\s*)?15/i.test(title) ||
    /15\s*triệu/i.test(targetDesc)
  ) {
    return 'bill';
  }
  if (id === 'kpi-vntt' || /\bvntt\b|vàng\s*nhẫn|\bttp\b/i.test(title)) return 'vntt';
  if (
    id === 'kpi-tiktok-post' ||
    /bài\s*đăng\s*tiktok|video\s*tiktok/i.test(title)
  ) {
    return 'kpi';
  }
  if (id === 'kpi-voucher-sn' || /voucher\s*sinh\s*nhật/i.test(title)) return 'voucher_sn';
  if (id === 'kpi-thu-cu-moi' || /thu\s*cũ|đổi\s*mới/i.test(title)) return 'thu_cu_moi';
  return null;
}

export interface ResolvedBonusTabKpiTarget {
  tab: BonusKpiLinkTab;
  target: number | null;
  unit: string;
  rowTitle: string;
  targetDesc: string;
  rowId: string | null;
}

export function resolveBonusTabKpiTargets(
  kpiChecklist: LiveKpiChecklistRow[] | undefined
): Record<BonusKpiLinkTab, ResolvedBonusTabKpiTarget> {
  const tabs: BonusKpiLinkTab[] = [
    'combo',
    'bill',
    'vntt',
    'kpi',
    'kpi_tiktok',
    'vong_kieng',
    'voucher_sn',
    'thu_cu_moi',
  ];

  const result = {} as Record<BonusKpiLinkTab, ResolvedBonusTabKpiTarget>;
  for (const tab of tabs) {
    const meta = BONUS_KPI_LINK_META[tab];
    result[tab] = {
      tab,
      target: null,
      unit: meta.defaultUnit,
      rowTitle: meta.defaultTitle,
      targetDesc: '',
      rowId: null,
    };
  }

  for (const rawRow of kpiChecklist || []) {
    const row = normalizeKpiChecklistRow(rawRow);
    const tab = matchKpiRowToBonusTab(row);
    if (!tab) continue;
    const meta = BONUS_KPI_LINK_META[tab];
    result[tab] = {
      tab,
      target: extractPerStaffTarget(row.targetDesc),
      unit: meta.defaultUnit,
      rowTitle: row.title,
      targetDesc: row.targetDesc,
      rowId: row.id,
    };
  }

  return result;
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

  const initialRawStaff: Array<Partial<LiveStaffReport>> = Array.isArray(raw.staff) && raw.staff.length > 0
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

  const keptStaffIndices: number[] = [];
  const rawStaff: Array<Partial<LiveStaffReport>> = [];
  initialRawStaff.forEach((s, idx) => {
    if (isExcludedFromReportsStaff(undefined, s.name)) return;
    keptStaffIndices.push(idx);
    rawStaff.push(s);
  });
  const staffWasFiltered = keptStaffIndices.length !== initialRawStaff.length;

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
      sales: Math.round(toSafeNumber(prev?.sales)),
      dailyTarget:
        prev?.dailyTarget !== null && prev?.dailyTarget !== undefined
          ? Math.max(0, Math.round(toSafeNumber(prev.dailyTarget)))
          : null,
    };
  });

  const staff: LiveStaffReport[] = rawStaff.map((s, idx) => {
    const palette = STAFF_PALETTE[idx % STAFF_PALETTE.length];
    const alignedDailySales = Array.from({ length: daysInMonth }, (_, dIdx) =>
      Math.round(toSafeNumber(s.dailySales?.[dIdx]))
    );
    const alignedGrossDailySales = Array.isArray(s.grossDailySales)
      ? Array.from({ length: daysInMonth }, (_, dIdx) =>
          Math.round(toSafeNumber(s.grossDailySales?.[dIdx]))
        )
      : undefined;
    const alignedTradeInDeductions = Array.isArray(s.tradeInDeductions)
      ? Array.from({ length: daysInMonth }, (_, dIdx) =>
          Math.max(0, Math.round(toSafeNumber(s.tradeInDeductions?.[dIdx])))
        )
      : undefined;
    const alignedDailyTargets = Array.from({ length: daysInMonth }, (_, dIdx) =>
      Math.max(0, Math.round(toSafeNumber(s.dailyTargets?.[dIdx])))
    );
    const extraDailyByIso = sanitizeExtraIsoMap(s.extraDailyByIso, true);
    const grossExtraDailyByIso = sanitizeExtraIsoMap(s.grossExtraDailyByIso, true);
    const tradeInExtraByIso = sanitizeExtraIsoMap(s.tradeInExtraByIso, false);
    return {
      name: (s.name || `Nhân viên ${idx + 1}`).trim(),
      shortName: (s.shortName || getShortName(s.name || `NV${idx + 1}`)).trim(),
      dotColor: s.dotColor || palette.dotColor,
      barColor: s.barColor || palette.barColor,
      monthActual: Math.round(toSafeNumber(s.monthActual)),
      monthTarget: Math.max(0, Math.round(toSafeNumber(s.monthTarget))),
      monthPct: toSafeNumber(s.monthPct),
      missingUntilToday: Math.round(toSafeNumber(s.missingUntilToday)),
      projectedPct: toSafeNumber(s.projectedPct),
      projectedRevenue: Math.round(toSafeNumber(s.projectedRevenue)),
      projectedWithOrdersPct: toSafeNumber(s.projectedWithOrdersPct),
      projectedWithOrdersRevenue: Math.round(toSafeNumber(s.projectedWithOrdersRevenue)),
      pendingOrdersValue: Math.max(0, Math.round(toSafeNumber(s.pendingOrdersValue))),
      todayTarget: Math.max(0, Math.round(toSafeNumber(s.todayTarget))),
      todayActual: Math.round(toSafeNumber(s.todayActual)),
      dailySales: alignedDailySales,
      ...(alignedGrossDailySales ? { grossDailySales: alignedGrossDailySales } : {}),
      ...(alignedTradeInDeductions ? { tradeInDeductions: alignedTradeInDeductions } : {}),
      ...(Object.keys(extraDailyByIso).length > 0 ? { extraDailyByIso } : {}),
      ...(Object.keys(grossExtraDailyByIso).length > 0 ? { grossExtraDailyByIso } : {}),
      ...(Object.keys(tradeInExtraByIso).length > 0 ? { tradeInExtraByIso } : {}),
      dailyTargets: alignedDailyTargets,
      aovCurrent: Math.max(0, Math.round(toSafeNumber(s.aovCurrent))),
      aovWeek: Math.max(0, Math.round(toSafeNumber(s.aovWeek))),
      iptCurrent: Math.max(0, roundDecimal(toSafeNumber(s.iptCurrent), 2)),
      iptWeek: Math.max(0, roundDecimal(toSafeNumber(s.iptWeek), 2)),
      weekDaily: Array.isArray(s.weekDaily) ? s.weekDaily.slice(0, 14) : [],
      weekTotal: Math.round(toSafeNumber(s.weekTotal)),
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
    Array.isArray(raw.kpiShortNames) &&
    raw.kpiShortNames.length === initialRawStaff.length &&
    staffWasFiltered
      ? keptStaffIndices.map((origIdx) => raw.kpiShortNames![origIdx] || staff[keptStaffIndices.indexOf(origIdx)]?.shortName || '')
      : Array.isArray(raw.kpiShortNames) && raw.kpiShortNames.length === staff.length
      ? raw.kpiShortNames
      : staff.map((s) => s.shortName);

  const rawKpi =
    Array.isArray(raw.kpiChecklist) && raw.kpiChecklist.length > 0
      ? raw.kpiChecklist
      : buildDefaultKpiChecklist(kpiShortNames.length);

  const kpiChecklist = rawKpi.map((row, idx) => {
    const norm = normalizeKpiChecklistRow(row);
    const shouldRemapCols =
      staffWasFiltered &&
      Array.isArray(norm.counts) &&
      norm.counts.length === initialRawStaff.length;
    const counts = shouldRemapCols
      ? keptStaffIndices.map((origIdx) =>
          Math.max(0, Math.round(toSafeNumber(norm.counts?.[origIdx])))
        )
      : Array.from({ length: kpiShortNames.length }, (_, i) =>
          Math.max(0, Math.round(toSafeNumber(norm.counts?.[i])))
        );
    const driveFolders = shouldRemapCols
      ? keptStaffIndices.map((origIdx) => norm.driveFolders?.[origIdx] ?? null)
      : Array.from(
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

  const formulaBreakdown =
    raw.formulaBreakdown && typeof raw.formulaBreakdown === 'object'
      ? {
          formulaVersion: Math.max(1, Math.round(toSafeNumber(raw.formulaBreakdown.formulaVersion))),
          rawTotalBeforeSkuExclusion: Math.round(
            toSafeNumber(raw.formulaBreakdown.rawTotalBeforeSkuExclusion)
          ),
          excludedSkuRows: Math.max(
            0,
            Math.round(toSafeNumber(raw.formulaBreakdown.excludedSkuRows))
          ),
          excludedSkuAmount: Math.round(toSafeNumber(raw.formulaBreakdown.excludedSkuAmount)),
          netAfterSkuExclusion: Math.round(
            toSafeNumber(raw.formulaBreakdown.netAfterSkuExclusion)
          ),
          tradeInDeductionAmount: Math.max(
            0,
            Math.round(toSafeNumber(raw.formulaBreakdown.tradeInDeductionAmount))
          ),
          tradeInMatchedRows: Math.max(
            0,
            Math.round(toSafeNumber(raw.formulaBreakdown.tradeInMatchedRows))
          ),
          netFinalTotal: Math.round(toSafeNumber(raw.formulaBreakdown.netFinalTotal)),
          salesSourceFile: raw.formulaBreakdown.salesSourceFile ?? null,
          tradeInSourceFile: raw.formulaBreakdown.tradeInSourceFile ?? null,
          salesUpdatedAt: raw.formulaBreakdown.salesUpdatedAt ?? null,
          tradeInUpdatedAt: raw.formulaBreakdown.tradeInUpdatedAt ?? null,
        }
      : undefined;

  const extraDailySalesByIso = sanitizeExtraIsoMap(raw.extraDailySalesByIso, true);
  const totalDataColRCodes = Array.isArray(raw.totalDataColRCodes)
    ? raw.totalDataColRCodes
        .map((c) => toText(c).slice(0, 80))
        .filter(Boolean)
        .slice(0, 4000)
    : undefined;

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
    topSkus3M: Array.isArray(raw.topSkus3M)
      ? raw.topSkus3M.map((t) => ({
          code: toText(t?.code),
          count: Math.max(0, Math.round(toSafeNumber(t?.count))),
          ...(typeof t?.revenue === 'number' && Number.isFinite(t.revenue) && t.revenue > 0
            ? { revenue: Math.round(t.revenue) }
            : {}),
        }))
      : [],
    topGroups3M: Array.isArray(raw.topGroups3M)
      ? raw.topGroups3M.map((t) => ({
          code: toText(t?.code),
          count: Math.max(0, Math.round(toSafeNumber(t?.count))),
          ...(typeof t?.revenue === 'number' && Number.isFinite(t.revenue) && t.revenue > 0
            ? { revenue: Math.round(t.revenue) }
            : {}),
        }))
      : [],
    ...(raw.sales3mSkuCounts && typeof raw.sales3mSkuCounts === 'object'
      ? {
          sales3mSkuCounts: sanitizeCountMap(raw.sales3mSkuCounts, 1500),
          ...(raw.sales3mSourceLabel ? { sales3mSourceLabel: toText(raw.sales3mSourceLabel) } : {}),
        }
      : {}),
    ...(raw.sales3mGroupCounts && typeof raw.sales3mGroupCounts === 'object'
      ? { sales3mGroupCounts: sanitizeCountMap(raw.sales3mGroupCounts, 250) }
      : {}),
    ...(raw.slowMovingReport && typeof raw.slowMovingReport === 'object'
      ? { slowMovingReport: normalizeSlowMovingReport(raw.slowMovingReport) }
      : {}),
    kpiShortNames,
    kpiChecklist,
    ...(Object.keys(extraDailySalesByIso).length > 0 ? { extraDailySalesByIso } : {}),
    ...(formulaBreakdown ? { formulaBreakdown } : {}),
    ...(totalDataColRCodes && totalDataColRCodes.length > 0
      ? {
          totalDataColRCodes,
          totalDataColRSourceFile: raw.totalDataColRSourceFile ?? null,
          totalDataColRUpdatedAt: raw.totalDataColRUpdatedAt ?? null,
        }
      : {}),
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
 * Ensures any employee in `staffNames` exists in `report.staff`, `report.kpiShortNames`,
 * and every `report.kpiChecklist` row (`counts` and `driveFolders`).
 * Returns the original `report` reference if no changes are needed.
 */
export function mergeStaffIntoSummaryReport(
  report: HT23ReportData,
  staffNames: string[]
): HT23ReportData {
  if (!report) {
    return report;
  }

  const daysInMonth = getDaysInMonth(report.year, report.month);
  const keptIndices: number[] = [];
  const nextStaff: LiveStaffReport[] = [];
  report.staff.forEach((s, idx) => {
    if (isExcludedFromReportsStaff(undefined, s.name)) return;
    keptIndices.push(idx);
    nextStaff.push(s);
  });
  const staffRemoved = keptIndices.length !== report.staff.length;
  let staffAdded = false;

  if (Array.isArray(staffNames) && staffNames.length > 0) {
    for (const rawName of staffNames) {
      const cleanName = (rawName || '').trim();
      if (!cleanName || isExcludedFromReportsStaff(undefined, cleanName)) continue;
      if (nextStaff.length >= 40) break;

      const existingIdx = findMatchingStaffIndex(nextStaff, cleanName);
      if (existingIdx >= 0) continue;

      const palette = STAFF_PALETTE[nextStaff.length % STAFF_PALETTE.length];
      nextStaff.push({
        name: cleanName,
        shortName: getShortName(cleanName),
        dotColor: palette.dotColor,
        barColor: palette.barColor,
        monthActual: 0,
        monthTarget: 0,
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
      staffAdded = true;
    }
  }

  const nextShortNames = nextStaff.map((s) => s.shortName || getShortName(s.name));
  const shortNamesMismatch =
    report.kpiShortNames.length !== nextShortNames.length ||
    report.kpiShortNames.some((n, idx) => n !== nextShortNames[idx]);

  const checklistMismatch = report.kpiChecklist.some(
    (row) =>
      row.counts.length !== nextShortNames.length ||
      row.driveFolders.length !== nextShortNames.length
  );

  if (!staffRemoved && !staffAdded && !shortNamesMismatch && !checklistMismatch) {
    return report;
  }

  const nextChecklist: LiveKpiChecklistRow[] = report.kpiChecklist.map((row) => {
    const baseCounts =
      staffRemoved && row.counts.length === report.staff.length
        ? keptIndices.map((origIdx) => Math.max(0, Math.round(toSafeNumber(row.counts?.[origIdx]))))
        : row.counts;
    const baseFolders =
      staffRemoved && row.driveFolders.length === report.staff.length
        ? keptIndices.map((origIdx) => row.driveFolders?.[origIdx] ?? null)
        : row.driveFolders;
    const counts = Array.from({ length: nextShortNames.length }, (_, idx) =>
      Math.max(0, Math.round(toSafeNumber(baseCounts?.[idx])))
    );
    const driveFolders = Array.from(
      { length: nextShortNames.length },
      (_, idx) => baseFolders?.[idx] ?? null
    );
    return {
      ...row,
      counts,
      total: counts.reduce((sum, v) => sum + v, 0),
      driveFolders,
    };
  });

  return {
    ...report,
    staff: nextStaff,
    kpiShortNames: nextShortNames,
    kpiChecklist: nextChecklist,
  };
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

  // 1. Sync dailySales & staff.monthActual (preserve signed daily net so Mua đổi deductions are exact)
  const hasAnyStaffDailySales = report.staff.some((s) =>
    s.dailySales.some((v) => v !== 0)
  );
  const nextDailySales = report.dailySales.map((d, dIdx) => {
    const staffDaySum = hasAnyStaffDailySales
      ? report.staff.reduce((sum, st) => sum + (st.dailySales[dIdx] || 0), 0)
      : d.sales;
    return {
      ...d,
      sales: Math.round(staffDaySum),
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
    (maxDay, entry) => (entry.sales !== 0 ? Math.max(maxDay, entry.day) : maxDay),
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
    const sumDaily = st.dailySales.reduce((sum, v) => sum + v, 0);
    const monthActual = hasAnyStaffDailySales
      ? Math.round(sumDaily)
      : Math.round(st.monthActual);

    const monthPct = monthTarget > 0 ? (monthActual / monthTarget) * 100 : 0;

    // Sales achieved strictly before today (for dynamic remaining daily target)
    const salesBeforeToday = isCurrentMonth
      ? st.dailySales
          .slice(0, Math.max(0, refDay - 1))
          .reduce((sum, v) => sum + v, 0)
      : 0;

    const todayActual =
      isCurrentMonth && refDay >= 1 && refDay <= daysInMonth
        ? Math.round(st.dailySales[refDay - 1] || 0)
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

  // 6. Sync carryover daily sales map (previous-month Monday..monthStart-1 days) & recompute Weekly Targets
  const monthStartIso = formatIsoDateUTC(year, month, 1);
  const week1MondayIso = getWeek1MondayIso(year, month);
  const extraIsos = new Set<string>();
  if (report.extraDailySalesByIso) {
    Object.keys(report.extraDailySalesByIso).forEach((iso) => extraIsos.add(iso));
  }
  nextStaff.forEach((st) => {
    if (st.extraDailyByIso) {
      Object.keys(st.extraDailyByIso).forEach((iso) => extraIsos.add(iso));
    }
  });
  const hasStaffExtra = nextStaff.some(
    (st) => st.extraDailyByIso && Object.keys(st.extraDailyByIso).length > 0
  );
  const nextExtraDailySalesByIso: Record<string, number> = {};
  for (const iso of extraIsos) {
    if (iso < week1MondayIso || iso >= monthStartIso) continue;
    const daySum = hasStaffExtra
      ? nextStaff.reduce((sum, st) => sum + (st.extraDailyByIso?.[iso] || 0), 0)
      : report.extraDailySalesByIso?.[iso] || 0;
    if (daySum !== 0) {
      nextExtraDailySalesByIso[iso] = Math.round(daySum);
    }
  }

  const latestIsoWithSales =
    latestDayWithSales > 0
      ? `${monthId}-${String(latestDayWithSales).padStart(2, '0')}`
      : monthStartIso;
  const effectiveEndIso = todayIso > latestIsoWithSales ? todayIso : latestIsoWithSales;

  const nextWeeklyTargets: LiveWeeklyTarget[] = report.weeklyTargets.map((wk, idx) => {
    const bounds = resolveWeeklyTargetIsoBounds(wk, idx, year, month);
    const isos = enumerateIsoDates(bounds.startIso, bounds.endIso);
    const target = Math.max(0, Math.round(wk.target || 0));

    let actual = 0;
    for (const iso of isos) {
      if (iso.startsWith(`${monthId}-`)) {
        const d = Number(iso.slice(8, 10)) || 0;
        if (d >= 1 && d <= daysInMonth) {
          actual += finalDailySales[d - 1]?.sales || 0;
        }
      } else {
        actual += nextExtraDailySalesByIso[iso] || 0;
      }
    }

    const totalWeekDays = Math.max(1, isos.length);
    let elapsedInWeek = 0;
    if (isPastMonth) {
      elapsedInWeek = totalWeekDays;
    } else if (isFutureMonth) {
      elapsedInWeek = 0;
    } else {
      elapsedInWeek = isos.filter((iso) => iso <= effectiveEndIso).length;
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
      startDay: bounds.startDay,
      endDay: bounds.endDay,
      startIso: bounds.startIso,
      endIso: bounds.endIso,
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
  const activeIsoForWeek = `${monthId}-${String(activeDayForWeek).padStart(2, '0')}`;
  const activeWeekObj =
    nextWeeklyTargets.find((w, idx) => {
      const bounds = resolveWeeklyTargetIsoBounds(w, idx, year, month);
      return activeIsoForWeek >= bounds.startIso && activeIsoForWeek <= bounds.endIso;
    }) || nextWeeklyTargets[0];

  const weekDaysHeader: LiveWeekDayHeader[] = [];
  if (activeWeekObj) {
    const activeBounds = resolveWeeklyTargetIsoBounds(activeWeekObj, 0, year, month);
    const activeIsos = enumerateIsoDates(activeBounds.startIso, activeBounds.endIso);
    for (const iso of activeIsos) {
      weekDaysHeader.push({
        dayName: WEEKDAY_NAMES_UPPER[getUtcWeekdayFromIso(iso)],
        date: isoToDDMM(iso),
        isoDate: iso,
      });
    }
  }

  const finalStaff = nextStaff.map((st) => {
    const wDaily: Array<number | null> = weekDaysHeader.map((h) => {
      let val = 0;
      if (h.isoDate.startsWith(`${monthId}-`)) {
        const dayNum = Number(h.isoDate.slice(8, 10)) || 0;
        val = dayNum >= 1 ? st.dailySales[dayNum - 1] || 0 : 0;
      } else {
        val = st.extraDailyByIso?.[h.isoDate] || 0;
      }
      return val !== 0 ? val : null;
    });
    const wTotal = wDaily.reduce<number>((sum, v) => sum + (v || 0), 0);
    return {
      ...st,
      weekDaily: wDaily,
      weekTotal: Math.round(wTotal),
    };
  });

  const nextFormulaBreakdown = report.formulaBreakdown
    ? {
        ...report.formulaBreakdown,
        netFinalTotal: storeActual,
      }
    : undefined;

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
    ...(Object.keys(nextExtraDailySalesByIso).length > 0
      ? { extraDailySalesByIso: nextExtraDailySalesByIso }
      : {}),
    ...(nextFormulaBreakdown ? { formulaBreakdown: nextFormulaBreakdown } : {}),
  };
}

// ==================== AUTO-COMPUTE FROM ATTACHED "DỮ LIỆU TỔNG" ====================

// ==================== SKU EXCLUSION FORMULA (TỔNG HỢP - 12 MÃ LOẠI TRỪ) ====================

const EXCLUDED_SALES_SKU_PREFIXES = [
  'VNTT',
  'THANTAIPHAT',
  'KIM',
  'MOC',
  'THUY',
  'HOA',
  'THO',
] as const;

const EXCLUDED_SALES_SKU_SUBSTRINGS = [
  'LNKIM',
  'LNMOC',
  'LNTHUY',
  'LNHOA',
  'LNTHO',
] as const;

/**
 * Matches the exact 12 excluded SKU patterns from Google Sheets 'Tổng hợp'!$C:$C:
 * Prefixes: VNTT*, THANTAIPHAT*, KIM*, MOC*, THUY*, HOA*, THO*
 * Substrings: *LNKIM*, *LNMOC*, *LNTHUY*, *LNHOA*, *LNTHO*
 */
export function isExcludedSalesSku(rawSku: string): boolean {
  const sku = rawSku.trim().toUpperCase();
  if (!sku) return false;
  for (const prefix of EXCLUDED_SALES_SKU_PREFIXES) {
    if (sku.startsWith(prefix)) return true;
  }
  for (const sub of EXCLUDED_SALES_SKU_SUBSTRINGS) {
    if (sku.includes(sub)) return true;
  }
  return false;
}

/**
 * Revenue exclusion rule for "Báo cáo tổng hợp":
 * Exclude all sales rows where Price Group (Nhóm giá - Col I) is "V24K",
 * EXCEPT:
 *  - Product Group (Nhóm hàng - Col F) is "C" or "LN"
 *  - Product Code / Name (Col D) starts with "VONG" or "KIENG"
 */
export function isExcludedSalesRowByPriceGroup(
  rawPriceGroup: string,
  rawProductGroup: string,
  rawSku = ''
): boolean {
  const priceGroup = rawPriceGroup.trim().toUpperCase();
  if (priceGroup !== 'V24K') return false;
  const productGroup = rawProductGroup.trim().toUpperCase();
  if (productGroup === 'C' || productGroup === 'LN') return false;
  const skuNorm = stripAccentsLower(rawSku);
  if (skuNorm.startsWith('vong') || skuNorm.startsWith('kieng')) return false;
  return true;
}

interface DetectedColumnMap {
  headerRowIdx: number;
  dateCol: number;
  billCol: number;
  staffCol: number;
  skuCol: number;
  productNameCol: number;
  groupCol: number;
  priceGroupCol: number;
  goldTypeCol: number;
  colorCol: number;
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
    let datePriority = 0;
    let billCol = -1;
    let staffCol = -1;
    let skuCol = -1;
    let skuPriority = 0;
    let productNameCol = -1;
    let groupCol = -1;
    let groupPriority = 0;
    let priceGroupCol = -1;
    let priceGroupPriority = 0;
    let goldTypeCol = -1;
    let goldTypePriority = 0;
    let colorCol = -1;
    let colorPriority = 0;
    let qtyCol = -1;
    let revenueCol = -1;
    let revenuePriority = 0;

    row.forEach((cell, cIdx) => {
      const rawCellText = toText(cell);
      const h = stripAccentsLower(rawCellText);
      if (!h) return;

      // Date column (prefer accounting/invoice/sales date over generic date)
      if (
        (/\bngay\b/.test(h) || h.includes('date') || h.includes('thoi gian')) &&
        !h.includes('sinh') &&
        !h.includes('hen') &&
        !h.includes('giao') &&
        !h.includes('tra hang')
      ) {
        const dPrio =
          h.includes('chung tu') || h.includes('hoa don') || h.includes('ban') || h.includes('hach toan')
            ? 3
            : h === 'ngay' || h === 'date'
            ? 2
            : 1;
        if (dPrio > datePriority) {
          datePriority = dPrio;
          dateCol = cIdx;
        }
      }

      // Invoice / Bill number (exclude date headers like "Ngày hoá đơn" / "Ngày chứng từ")
      if (
        billCol < 0 &&
        !h.includes('ngay') &&
        !h.includes('date') &&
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

      // SKU / Product code (explicitly exclude bill/order/customer/staff code columns)
      const isNonSkuCodeHeader =
        h.includes('hoa don') ||
        h.includes('chung tu') ||
        h.includes('don hang') ||
        h.includes('so phieu') ||
        h.includes('khach hang') ||
        h.includes('nhan vien') ||
        h.includes('ma kh') ||
        h.includes('ma nv') ||
        h.includes('ma hd') ||
        h.includes('ma ct') ||
        h.includes('cua hang') ||
        h.includes('chi nhanh') ||
        h.includes('thu ngan');

      if (!isNonSkuCodeHeader) {
        let sPrio = 0;
        if (
          h.includes('ma hang') ||
          h.includes('ma sp') ||
          h.includes('ma san pham') ||
          h.includes('sku') ||
          h.includes('item code') ||
          h.includes('product code')
        ) {
          sPrio = 3;
        } else if (
          h.includes('ma hh') ||
          h.includes('ma vat tu') ||
          h.includes('ma mau') ||
          h.includes('ma thiet ke') ||
          h.includes('ma model') ||
          h.includes('ma ki hieu') ||
          h.includes('ma ky hieu') ||
          h.includes('barcode') ||
          h.includes('ma vach')
        ) {
          sPrio = 2;
        } else if (h === 'ma' || h === 'code') {
          sPrio = 1;
        }
        if (sPrio > skuPriority) {
          skuPriority = sPrio;
          skuCol = cIdx;
        }
      }

      // Product name
      if (
        productNameCol < 0 &&
        (h.includes('ten hang') || h.includes('ten sp') || h.includes('ten san pham') || h === 'san pham')
      ) {
        productNameCol = cIdx;
      }

      // Product group / category (Nhóm hàng - Col F; prioritize Nhóm hàng and never let Nhóm giá overwrite it)
      const isCustomerOrStaffGroup = h.includes('khach hang') || h.includes('nhan vien');
      if (!isCustomerOrStaffGroup && !h.includes('nhom gia') && !h.includes('bang gia')) {
        let gPrio = 0;
        if (
          h === 'nhom hang' ||
          h === 'nhom sp' ||
          h === 'nhom san pham' ||
          h.includes('nhom hang') ||
          h.includes('nhom sp') ||
          h.includes('nhom san pham')
        ) {
          gPrio = 4;
        } else if (h === 'nhom' || h === 'category' || h === 'group') {
          gPrio = 3;
        } else if (
          h.includes('quay') ||
          h.includes('loai hang') ||
          h.includes('loai sp') ||
          h.includes('chung loai')
        ) {
          gPrio = 2;
        }
        if (gPrio > groupPriority) {
          groupPriority = gPrio;
          groupCol = cIdx;
        }
      }

      // Price group (Nhóm giá - Col I, e.g. V24K, V18K, V14K, V10K)
      let pPrio = 0;
      if (h === 'nhom gia' || h === 'nhom bang gia' || h === 'price group') {
        pPrio = 4;
      } else if (
        h.includes('nhom gia') ||
        h.includes('nhom bang gia') ||
        h.includes('price group')
      ) {
        pPrio = 3;
      }
      if (pPrio > priceGroupPriority) {
        priceGroupPriority = pPrio;
        priceGroupCol = cIdx;
      }

      // Gold type (Loại vàng / Tuổi vàng / Hàm lượng / Nhóm giá)
      const gTypePrio = getGoldTypeHeaderPriority(h);
      if (gTypePrio > goldTypePriority) {
        goldTypePriority = gTypePrio;
        goldTypeCol = cIdx;
      }

      // Color (Màu / Màu sắc / Màu vàng)
      const cPrio = getColorHeaderPriority(rawCellText, h);
      if (cPrio > colorPriority) {
        colorPriority = cPrio;
        colorCol = cIdx;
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
        h.includes('gia ban') ||
        h.includes('gia niem yet') ||
        h.includes('chiet khau') ||
        h.includes('giam gia') ||
        h.includes('tien cong') ||
        h.includes('gia von') ||
        h.includes('voucher') ||
        h.includes('thue') ||
        h.includes('vat') ||
        h.includes('dat coc') ||
        h.includes('tam ung');

      if (!isExcludedMoney) {
        let prio = 0;
        if (
          h.includes('thuc thu') ||
          h.includes('thanh tien sau') ||
          h.includes('sau chiet khau') ||
          h.includes('sau giam gia') ||
          h.includes('doanh thu thuan') ||
          h.includes('tien thanh toan') ||
          h.includes('tong thanh toan') ||
          h.includes('phai thu')
        ) {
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
        priceGroupCol,
        goldTypeCol,
        colorCol,
        qtyCol,
        revenueCol,
      };
    }
  }

  // Exact 'Tổng hợp' layout check (Col C=SKU [2], Col E=Staff [4], Col G=Revenue [6], Col M=Date [12]).
  // When data rows clearly follow this 13+ column ERP structure, lock onto C, E, G, M so extra date/money/code
  // headers cannot override the exact Google Sheets SUMIFS('Tổng hợp'!$G:$G; $E:$E; ...; $M:$M; ...; $C:$C) columns.
  if (rows.length >= 2) {
    const startDataRow = bestMap ? bestMap.headerRowIdx + 1 : 1;
    const sampleLimit = Math.min(rows.length, startDataRow + 60);
    let validTongHopRows = 0;
    let skuColHits = 0;
    let staffColHits = 0;

    for (let r = startDataRow; r < sampleLimit; r++) {
      const row = rows[r];
      if (!Array.isArray(row) || row.length < 13) continue;
      const dIso = parseSheetDate(row[12]);
      const rev = toSafeNumber(row[6]);
      const skuVal = toText(row[2]);
      const staffVal = toText(row[4]);
      if (dIso && /^\d{4}-\d{2}-\d{2}$/.test(dIso) && rev !== 0) {
        validTongHopRows += 1;
        if (skuVal && /[A-Za-z]{2,}/.test(skuVal)) skuColHits += 1;
        if (staffVal && /[A-Za-zÀ-ỹ]{2,}/.test(staffVal) && !/^\d+$/.test(staffVal)) {
          staffColHits += 1;
        }
      }
    }

    if (validTongHopRows >= 2 && skuColHits >= 2 && staffColHits >= 2) {
      const headerRow = bestMap ? rows[bestMap.headerRowIdx] : rows[0];
      const hSku = stripAccentsLower(toText(headerRow?.[2]));
      const hRev = stripAccentsLower(toText(headerRow?.[6]));
      const hDate = stripAccentsLower(toText(headerRow?.[12]));
      const headerContradicts =
        (hSku && (hSku.includes('ngay') || hSku.includes('tien') || hSku.includes('so luong'))) ||
        (hRev && (hRev.includes('ngay') || hRev === 'sl' || hRev.includes('so luong'))) ||
        (hDate && (hDate.includes('tien') || hDate.includes('doanh thu')));

      if (!headerContradicts) {
        bestMap = {
          headerRowIdx: bestMap ? bestMap.headerRowIdx : 0,
          dateCol: 12,
          billCol: bestMap ? bestMap.billCol : 0,
          staffCol: 4,
          skuCol: 2,
          productNameCol: bestMap ? bestMap.productNameCol : -1,
          groupCol: bestMap ? bestMap.groupCol : -1,
          priceGroupCol: bestMap ? bestMap.priceGroupCol : -1,
          goldTypeCol: bestMap ? bestMap.goldTypeCol : -1,
          colorCol: bestMap ? bestMap.colorCol : -1,
          qtyCol: bestMap ? bestMap.qtyCol : -1,
          revenueCol: 6,
        };
      }
    }
  }

  // If header matched Date & Revenue but SKU header wasn't recognized, check Col D (3) and Col C (2) as fallback
  if (bestMap && bestMap.skuCol < 0) {
    const endSample = Math.min(rows.length, bestMap.headerRowIdx + 35);
    for (const candidateCol of [3, 2]) {
      if (
        bestMap.dateCol === candidateCol ||
        bestMap.staffCol === candidateCol ||
        bestMap.revenueCol === candidateCol ||
        bestMap.groupCol === candidateCol ||
        bestMap.priceGroupCol === candidateCol
      ) {
        continue;
      }
      let skuLikeCount = 0;
      for (let r = bestMap.headerRowIdx + 1; r < endSample; r++) {
        const val = toText(rows[r]?.[candidateCol]);
        if (/^[A-Za-z]{2,}[A-Za-z0-9._-]{2,}$/.test(val)) {
          skuLikeCount += 1;
        }
      }
      if (skuLikeCount >= 2) {
        bestMap.skuCol = candidateCol;
        break;
      }
    }
  }

  // Fallback value-based detection for Price Group (Nhóm giá - Col I [8]) when header is missing/abbreviated
  if (bestMap && bestMap.priceGroupCol < 0) {
    const endSample = Math.min(rows.length, bestMap.headerRowIdx + 100);
    const takenCols = new Set([
      bestMap.dateCol,
      bestMap.billCol,
      bestMap.staffCol,
      bestMap.skuCol,
      bestMap.groupCol,
      bestMap.qtyCol,
      bestMap.revenueCol,
    ]);
    const isPriceGroupToken = (v: string) =>
      /^(?:V(?:24|18|14|10|0)K|V9999?|V999)$/i.test(v.trim());

    let detectedPriceCol = -1;
    let bestHits = 0;
    // Prefer Col I (index 8) first if it has V24K/V18K/V14K/V10K values
    if (!takenCols.has(8)) {
      let colIHits = 0;
      for (let r = bestMap.headerRowIdx + 1; r < endSample; r++) {
        if (isPriceGroupToken(toText(rows[r]?.[8]))) colIHits += 1;
      }
      if (colIHits >= 2) {
        detectedPriceCol = 8;
        bestHits = colIHits;
      }
    }
    if (detectedPriceCol < 0) {
      const maxCols = rows[bestMap.headerRowIdx]?.length || 30;
      for (let c = 0; c < Math.min(maxCols, 35); c++) {
        if (takenCols.has(c)) continue;
        let hits = 0;
        for (let r = bestMap.headerRowIdx + 1; r < endSample; r++) {
          if (isPriceGroupToken(toText(rows[r]?.[c]))) hits += 1;
        }
        if (hits >= 2 && hits > bestHits) {
          bestHits = hits;
          detectedPriceCol = c;
        }
      }
    }
    if (detectedPriceCol >= 0) {
      bestMap.priceGroupCol = detectedPriceCol;
    }
  }

  // Fallback for Product Group (Nhóm hàng - Col F [5]) if header wasn't matched
  if (
    bestMap &&
    bestMap.groupCol < 0 &&
    bestMap.dateCol !== 5 &&
    bestMap.staffCol !== 5 &&
    bestMap.revenueCol !== 5 &&
    bestMap.skuCol !== 5 &&
    bestMap.priceGroupCol !== 5
  ) {
    let groupLikeCount = 0;
    const endSample = Math.min(rows.length, bestMap.headerRowIdx + 60);
    for (let r = bestMap.headerRowIdx + 1; r < endSample; r++) {
      const val = toText(rows[r]?.[5]).trim().toUpperCase();
      if (/^[A-Z]{1,6}$/.test(val)) {
        groupLikeCount += 1;
      }
    }
    if (groupLikeCount >= 2) {
      bestMap.groupCol = 5;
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
  preferredMonthId?: string,
  sourceFileName?: string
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
    rawGroup: string;
    priceGroup: string;
    groupCode: string;
    compositeGroupLabel: string;
    qty: number;
    revenue: number;
    is24kOr0k: boolean;
  }

  const parsedRows: ParsedSaleRow[] = [];
  const monthRowCounts = new Map<string, number>();
  let currentOrderBillId = '';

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
      currentOrderBillId = '';
      continue;
    }

    // ERP "Dữ liệu" export groups item rows beneath a header row: ["Đơn hàng", "261201-HT23-333314", ...]
    const firstCellNorm = stripAccentsLower(toText(row[0]));
    const dateCellNorm = colMap.dateCol !== 0 ? stripAccentsLower(toText(row[colMap.dateCol])) : firstCellNorm;
    if (
      firstCellNorm === 'don hang' ||
      firstCellNorm.startsWith('don hang') ||
      dateCellNorm === 'don hang' ||
      dateCellNorm.startsWith('don hang')
    ) {
      const candidateFromCol1 = toText(row[1]);
      const candidateFromNext = colMap.dateCol >= 0 ? toText(row[colMap.dateCol + 1]) : '';
      const candidateFromBill = colMap.billCol >= 0 ? toText(row[colMap.billCol]) : '';
      currentOrderBillId = candidateFromBill || candidateFromCol1 || candidateFromNext || '';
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
    const explicitBillId = colMap.billCol >= 0 ? toText(row[colMap.billCol]) : '';
    const billId =
      explicitBillId ||
      currentOrderBillId ||
      `${isoDate}__${staffRaw || 'store'}__${r}`;
    const sku = colMap.skuCol >= 0 ? toText(row[colMap.skuCol]).toUpperCase() : '';
    const productName =
      colMap.productNameCol >= 0 ? toText(row[colMap.productNameCol]) : '';
    const rawGroup = colMap.groupCol >= 0 ? toText(row[colMap.groupCol]) : '';
    const rawGoldType = colMap.goldTypeCol >= 0 ? toText(row[colMap.goldTypeCol]) : '';
    const priceGroup =
      colMap.priceGroupCol >= 0
        ? toText(row[colMap.priceGroupCol])
        : rawGoldType;
    const rawColor = colMap.colorCol >= 0 ? toText(row[colMap.colorCol]) : '';
    const groupCode = extractProductGroupCode(
      rawGroup,
      sku,
      productName,
      currentReport.productGroupColumns
    );
    const compositeGroupLabel = buildCompositeTopGroupLabel(
      rawGroup,
      groupCode,
      rawGoldType,
      rawColor
    );
    const is24kOr0k =
      isExcludedTop3mItem(sku) ||
      isExcludedTop3mItem(rawGroup) ||
      isExcludedTop3mItem(groupCode) ||
      isExcludedTop3mItem(productName) ||
      isExcludedTop3m24kOr0kValue(rawGoldType) ||
      isStrictKarat24kOr0kCell(rawGoldType) ||
      isExcludedTop3m24kOr0kValue(priceGroup) ||
      isExcludedTop3m24kOr0kValue(productName) ||
      rowHasExplicit24kOr0kCell(row, new Set([colMap.dateCol, colMap.billCol, colMap.staffCol, colMap.revenueCol, colMap.qtyCol]));

    parsedRows.push({
      isoDate,
      monthId,
      day,
      billId,
      staffRaw,
      sku,
      rawGroup,
      priceGroup,
      groupCode,
      compositeGroupLabel,
      qty,
      revenue,
      is24kOr0k,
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
  const week1StartIso = getWeek1MondayIso(year, month);
  const monthStartIso = formatIsoDateUTC(year, month, 1);

  // Start from existing report for that month (preserving targets, weeks, KPIs) or fresh month template
  const baseReport =
    currentReport.monthId === detectedMonthId
      ? normalizeStaffAndDailySales(currentReport, detectedMonthId)
      : buildFreshMonthlyReport(detectedMonthId, currentReport, orders);

  const monthRows = parsedRows.filter((pr) => pr.monthId === detectedMonthId);
  const carryoverRows = parsedRows.filter(
    (pr) => pr.isoDate >= week1StartIso && pr.isoDate < monthStartIso
  );

  // Build mutable staff roster starting with existing staff (preserving any existing Mua đổi deductions for this month)
  const staffList: LiveStaffReport[] = baseReport.staff.map((s) => ({
    ...s,
    monthActual: 0,
    dailySales: Array.from({ length: daysInMonth }, () => 0),
    grossDailySales: Array.from({ length: daysInMonth }, () => 0),
    tradeInDeductions: Array.from({ length: daysInMonth }, (_, dIdx) =>
      Math.max(0, Math.round(toSafeNumber(s.tradeInDeductions?.[dIdx])))
    ),
    extraDailyByIso: carryoverRows.length > 0 ? {} : { ...(s.extraDailyByIso || {}) },
    grossExtraDailyByIso: carryoverRows.length > 0 ? {} : { ...(s.grossExtraDailyByIso || {}) },
    tradeInExtraByIso: { ...(s.tradeInExtraByIso || {}) },
    aovCurrent: 0,
    aovWeek: 0,
    iptCurrent: 0,
    iptWeek: 0,
    groupCountsToDate: {},
    groupCountsWeek: {},
  }));

  // If uploaded file contains no carryover rows yet, try pulling carryover days from previous cached month if available
  if (carryoverRows.length === 0 && week1StartIso < monthStartIso) {
    const prevMonthId = week1StartIso.slice(0, 7);
    const prevCached = loadCachedSummaryReportForMonth(prevMonthId);
    if (prevCached) {
      const prevCarryIsos = enumerateIsoDates(week1StartIso, addDaysToIso(monthStartIso, -1));
      prevCached.staff.forEach((prevSt) => {
        const idx = findMatchingStaffIndex(staffList, prevSt.name);
        if (idx < 0) return;
        const dst = staffList[idx];
        for (const iso of prevCarryIsos) {
          if (dst.extraDailyByIso?.[iso] !== undefined) continue;
          const dNum = Number(iso.slice(8, 10)) || 0;
          if (dNum >= 1 && dNum <= prevSt.dailySales.length) {
            const net = Math.round(prevSt.dailySales[dNum - 1] || 0);
            if (net !== 0) {
              if (!dst.extraDailyByIso) dst.extraDailyByIso = {};
              dst.extraDailyByIso[iso] = net;
            }
          }
        }
      });
    }
  }

  // Helper to resolve or append staff
  const resolveOrAddStaff = (rawName: string): number => {
    const clean = rawName.trim();
    if (!clean || isExcludedFromReportsStaff(undefined, clean)) return -1;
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
      grossDailySales: Array.from({ length: daysInMonth }, () => 0),
      tradeInDeductions: Array.from({ length: daysInMonth }, () => 0),
      extraDailyByIso: {},
      grossExtraDailyByIso: {},
      tradeInExtraByIso: {},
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

  // Determine active week ISO range (the configured week containing the latest sales day in monthRows)
  const latestDay = monthRows.reduce((m, r) => Math.max(m, r.day), 1);
  const latestIso = `${detectedMonthId}-${String(latestDay).padStart(2, '0')}`;
  let activeWeekBounds = {
    startIso: week1StartIso,
    endIso: formatIsoDateUTC(year, month, Math.min(7, daysInMonth)),
  };
  for (let idx = 0; idx < baseReport.weeklyTargets.length; idx++) {
    const b = resolveWeeklyTargetIsoBounds(baseReport.weeklyTargets[idx], idx, year, month);
    if (latestIso >= b.startIso && latestIso <= b.endIso) {
      activeWeekBounds = { startIso: b.startIso, endIso: b.endIso };
      break;
    }
    if (idx === 0) {
      activeWeekBounds = { startIso: b.startIso, endIso: b.endIso };
    }
  }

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
  let matchedRows = 0;
  let excludedRows = 0;
  let excludedRevenue = 0;
  let netAfterSkuExclusionRaw = 0;

  // Carryover previous-month rows inside Week 1 (does NOT affect monthly storeActual or formulaBreakdown)
  for (const r of carryoverRows) {
    if (isExcludedSalesRowByPriceGroup(r.priceGroup, r.rawGroup, r.sku)) continue;
    const sIdx = resolveOrAddStaff(r.staffRaw);
    if (sIdx < 0) continue;

    const st = staffList[sIdx];
    if (!st.grossExtraDailyByIso) st.grossExtraDailyByIso = {};
    st.grossExtraDailyByIso[r.isoDate] = (st.grossExtraDailyByIso[r.isoDate] || 0) + r.revenue;

    if (r.isoDate >= activeWeekBounds.startIso && r.isoDate <= activeWeekBounds.endIso) {
      if (!staffWeekBills.has(sIdx)) staffWeekBills.set(sIdx, new Set());
      staffWeekBills.get(sIdx)!.add(r.billId);
      staffWeekQty.set(sIdx, (staffWeekQty.get(sIdx) || 0) + r.qty);
      staffWeekRev.set(sIdx, (staffWeekRev.get(sIdx) || 0) + r.revenue);

      if (r.groupCode) {
        st.groupCountsWeek[r.groupCode] = (st.groupCountsWeek[r.groupCode] || 0) + r.qty;
      }
    }
  }

  for (const r of monthRows) {
    const sIdx = resolveOrAddStaff(r.staffRaw);
    if (sIdx < 0) continue;

    // Exclude rows with Price Group (Col I) = "V24K", EXCEPT Product Group (Col F) = "C"/"LN" or Col D starting with VONG/KIENG
    if (isExcludedSalesRowByPriceGroup(r.priceGroup, r.rawGroup, r.sku)) {
      excludedRows += 1;
      excludedRevenue += r.revenue;
      continue;
    }

    matchedRows += 1;
    netAfterSkuExclusionRaw += r.revenue;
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

    const st = staffList[sIdx];
    if (!st.grossDailySales) {
      st.grossDailySales = Array.from({ length: daysInMonth }, () => 0);
    }
    st.grossDailySales[dIdx] += r.revenue;

    if (!staffMonthBills.has(sIdx)) staffMonthBills.set(sIdx, new Set());
    staffMonthBills.get(sIdx)!.add(r.billId);
    staffMonthQty.set(sIdx, (staffMonthQty.get(sIdx) || 0) + r.qty);
    staffMonthRev.set(sIdx, (staffMonthRev.get(sIdx) || 0) + r.revenue);

    if (r.groupCode) {
      st.groupCountsToDate[r.groupCode] = (st.groupCountsToDate[r.groupCode] || 0) + r.qty;
    }

    if (r.isoDate >= activeWeekBounds.startIso && r.isoDate <= activeWeekBounds.endIso) {
      if (!staffWeekBills.has(sIdx)) staffWeekBills.set(sIdx, new Set());
      staffWeekBills.get(sIdx)!.add(r.billId);
      staffWeekQty.set(sIdx, (staffWeekQty.get(sIdx) || 0) + r.qty);
      staffWeekRev.set(sIdx, (staffWeekRev.get(sIdx) || 0) + r.revenue);

      if (r.groupCode) {
        st.groupCountsWeek[r.groupCode] = (st.groupCountsWeek[r.groupCode] || 0) + r.qty;
      }
    }
  }

  // Finalize per-staff net dailySales = grossDailySales - tradeInDeductions, carryover net, plus AOV & IPT
  let totalExistingTradeIn = 0;
  staffList.forEach((st, sIdx) => {
    const grossArr = (st.grossDailySales || Array.from({ length: daysInMonth }, () => 0)).map((v) =>
      Math.round(v)
    );
    const tradeInArr = (st.tradeInDeductions || Array.from({ length: daysInMonth }, () => 0)).map((v) =>
      Math.max(0, Math.round(v))
    );
    totalExistingTradeIn += tradeInArr.reduce((s, v) => s + v, 0);
    st.grossDailySales = grossArr;
    st.tradeInDeductions = tradeInArr;
    st.dailySales = grossArr.map((g, dIdx) => Math.round(g - (tradeInArr[dIdx] || 0)));
    st.monthActual = st.dailySales.reduce((s, v) => s + v, 0);

    if (carryoverRows.length > 0) {
      const carryIsos = new Set([
        ...Object.keys(st.grossExtraDailyByIso || {}),
        ...Object.keys(st.tradeInExtraByIso || {}),
      ]);
      const nextExtraNet: Record<string, number> = {};
      const nextExtraGross: Record<string, number> = {};
      for (const iso of carryIsos) {
        if (iso < week1StartIso || iso >= monthStartIso) continue;
        const gVal = Math.round(st.grossExtraDailyByIso?.[iso] || 0);
        const tVal = Math.max(0, Math.round(st.tradeInExtraByIso?.[iso] || 0));
        if (gVal !== 0) nextExtraGross[iso] = gVal;
        const net = Math.round(gVal - tVal);
        if (net !== 0) nextExtraNet[iso] = net;
      }
      st.grossExtraDailyByIso = nextExtraGross;
      st.extraDailyByIso = nextExtraNet;
    }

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

  // Compute Top SKUs & Top Groups (Nhóm hàng - Loại vàng - Màu) by item quantity + revenue, excluding all 24K & 0K products
  const skuStats3M = new Map<string, { count: number; revenue: number }>();
  const groupStats3M = new Map<string, { count: number; revenue: number }>();
  for (const r of parsedRows) {
    if (isExcludedSalesSku(r.sku) || r.is24kOr0k) continue;
    const itemQty = r.qty > 0 ? Math.round(r.qty) : 0;
    if (itemQty <= 0) continue;
    const rowRev = r.revenue > 0 ? Math.round(r.revenue) : 0;
    if (r.sku) {
      const prev = skuStats3M.get(r.sku) || { count: 0, revenue: 0 };
      skuStats3M.set(r.sku, { count: prev.count + itemQty, revenue: prev.revenue + rowRev });
    }
    const gLabel = r.compositeGroupLabel || r.groupCode;
    if (gLabel && !isExcludedTop3mItem(gLabel)) {
      const prev = groupStats3M.get(gLabel) || { count: 0, revenue: 0 };
      groupStats3M.set(gLabel, { count: prev.count + itemQty, revenue: prev.revenue + rowRev });
    }
  }

  const topSkus3M: LiveTopItem[] =
    skuStats3M.size > 0
      ? Array.from(skuStats3M.entries())
          .sort((a, b) => b[1].count - a[1].count || b[1].revenue - a[1].revenue)
          .slice(0, 12)
          .map(([code, stat]) => ({
            code,
            count: Math.round(stat.count),
            ...(stat.revenue > 0 ? { revenue: Math.round(stat.revenue) } : {}),
          }))
      : baseReport.topSkus3M;

  const topGroups3M: LiveTopItem[] =
    groupStats3M.size > 0
      ? Array.from(groupStats3M.entries())
          .sort((a, b) => b[1].count - a[1].count || b[1].revenue - a[1].revenue)
          .slice(0, 10)
          .map(([code, stat]) => ({
            code,
            count: Math.round(stat.count),
            ...(stat.revenue > 0 ? { revenue: Math.round(stat.revenue) } : {}),
          }))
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
    sales: Math.round(
      staffList.reduce((sum, st) => sum + (st.dailySales[idx] || 0), 0) ||
        storeDailyRaw[idx] ||
        0
    ),
  }));

  const nowIso = new Date().toISOString();
  const excludedRounded = Math.round(excludedRevenue);
  const netAfterSkuRounded = Math.round(netAfterSkuExclusionRaw);
  const rawTotalBeforeRounded = netAfterSkuRounded + excludedRounded;
  const prevTradeIn = baseReport.formulaBreakdown?.tradeInMatchedRows || 0;

  const extractedColRCodes = extractTotalDataColRCodes(rows, colMap.headerRowIdx + 1);

  // Build fallback full sales counts map from Dữ liệu tổng if no dedicated Dữ liệu bán chạy map exists yet
  const fallbackSkuCounts: Record<string, number> = {};
  skuStats3M.forEach((stat, code) => {
    if (code && stat.count > 0) fallbackSkuCounts[code] = Math.round(stat.count);
  });
  const fallbackGroupCounts: Record<string, number> = {};
  groupStats3M.forEach((stat, code) => {
    if (code && stat.count > 0) fallbackGroupCounts[code] = Math.round(stat.count);
  });
  const hasExistingBanChayMap =
    Boolean(baseReport.sales3mSkuCounts && Object.keys(baseReport.sales3mSkuCounts).length > 0) &&
    Boolean(baseReport.sales3mSourceLabel && baseReport.sales3mSourceLabel.toLowerCase().includes('bán chạy'));
  const nextSales3mSkuCounts = hasExistingBanChayMap
    ? baseReport.sales3mSkuCounts
    : Object.keys(fallbackSkuCounts).length > 0
    ? fallbackSkuCounts
    : baseReport.sales3mSkuCounts;
  const nextSales3mGroupCounts = hasExistingBanChayMap
    ? baseReport.sales3mGroupCounts
    : Object.keys(fallbackGroupCounts).length > 0
    ? fallbackGroupCounts
    : baseReport.sales3mGroupCounts;
  const nextSales3mSourceLabel = hasExistingBanChayMap
    ? baseReport.sales3mSourceLabel
    : Object.keys(fallbackSkuCounts).length > 0
    ? `Dữ liệu tổng${sourceFileName ? ` (${sourceFileName})` : ''}`
    : baseReport.sales3mSourceLabel;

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
    ...(nextSales3mSkuCounts && Object.keys(nextSales3mSkuCounts).length > 0
      ? {
          sales3mSkuCounts: nextSales3mSkuCounts,
          sales3mGroupCounts: nextSales3mGroupCounts || {},
          sales3mSourceLabel: nextSales3mSourceLabel || null,
        }
      : {}),
    kpiShortNames,
    kpiChecklist,
    formulaBreakdown: {
      formulaVersion: 4,
      rawTotalBeforeSkuExclusion: rawTotalBeforeRounded,
      excludedSkuRows: excludedRows,
      excludedSkuAmount: excludedRounded,
      netAfterSkuExclusion: netAfterSkuRounded,
      tradeInDeductionAmount: totalExistingTradeIn,
      tradeInMatchedRows: totalExistingTradeIn > 0 ? Math.max(1, prevTradeIn) : 0,
      netFinalTotal: Math.max(0, netAfterSkuRounded - totalExistingTradeIn),
      salesSourceFile: sourceFileName || baseReport.formulaBreakdown?.salesSourceFile || null,
      tradeInSourceFile: baseReport.formulaBreakdown?.tradeInSourceFile || null,
      salesUpdatedAt: nowIso,
      tradeInUpdatedAt: baseReport.formulaBreakdown?.tradeInUpdatedAt || null,
    },
    ...(extractedColRCodes.length > 0
      ? {
          totalDataColRCodes: extractedColRCodes,
          totalDataColRSourceFile: sourceFileName || null,
          totalDataColRUpdatedAt: nowIso,
        }
      : {}),
    lastSyncedAt: nowIso,
  };

  const finalReport = recalculateSummaryReport(draftReport, orders);

  return {
    report: finalReport,
    detectedMonthId,
    matchedRows,
    excludedRows,
    excludedRevenue: excludedRounded,
    rawTotalBeforeSkuExclusion: rawTotalBeforeRounded,
    netAfterSkuExclusion: netAfterSkuRounded,
    tradeInDeductionAmount: totalExistingTradeIn,
    totalRevenue: finalReport.storeActual,
    billCount: allMonthBills.size,
    itemCount: Math.round(totalMonthItems),
    staffCount: finalReport.staff.length,
  };
}

// ==================== AUTO-COMPUTE FROM ATTACHED "DỮ LIỆU MUA ĐỔI" ====================

function isTradeInRate100(cell: CellPrimitive | undefined): boolean {
  if (cell === null || cell === undefined || cell === '') return false;
  if (typeof cell === 'number') {
    return Number.isFinite(cell) && Math.abs(cell - 100) < 0.001;
  }
  const text = String(cell).trim().replace(/\s+/g, '');
  if (/^100([.,]0+)?%?$/.test(text)) return true;
  const num = toSafeNumber(text);
  return Number.isFinite(num) && Math.abs(num - 100) < 0.001;
}

interface DetectedTradeInColumns {
  startRowIdx: number;
  dateCol: number;
  rateCol: number;
  amountCol: number;
  staffCol: number;
}

function detectTradeInColumns(rows: CellPrimitive[][]): DetectedTradeInColumns {
  // Primary: Exact 'Mua đổi' ERP layout anchored at A1:
  // Col B (1) = Date, Col K (10) = Rate (=100), Col O (14) = Deduction Amount, Col V (21) = Staff
  const maxCols = rows.reduce((m, r) => (Array.isArray(r) ? Math.max(m, r.length) : m), 0);
  if (maxCols >= 22) {
    let validDateCount = 0;
    const scanMax = Math.min(rows.length, 60);
    for (let r = 0; r < scanMax; r++) {
      const iso = parseSheetDate(rows[r]?.[1]);
      if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) {
        validDateCount += 1;
      }
    }
    if (validDateCount >= 1) {
      return {
        startRowIdx: 0, // rows without valid YYYY-MM-DD in Col B (e.g., rows 1..5 headers) are skipped automatically
        dateCol: 1,
        rateCol: 10,
        amountCol: 14,
        staffCol: 21,
      };
    }
  }

  // Fallback: header-based detection if sheet has fewer than 22 columns
  const maxScan = Math.min(rows.length, 15);
  for (let r = 0; r < maxScan; r++) {
    const row = rows[r];
    if (!Array.isArray(row) || row.length < 4) continue;
    let dateCol = -1;
    let rateCol = -1;
    let amountCol = -1;
    let staffCol = -1;

    row.forEach((cell, cIdx) => {
      const h = stripAccentsLower(toText(cell));
      if (!h) return;
      if (dateCol < 0 && (/\bngay\b/.test(h) || h.includes('date'))) {
        dateCol = cIdx;
      }
      if (rateCol < 0 && (h.includes('ty le') || h.includes('ti le') || h.includes('%') || h.includes('phan tram'))) {
        rateCol = cIdx;
      }
      if (
        amountCol < 0 &&
        (h.includes('thanh tien') ||
          h.includes('gia tri') ||
          h.includes('tien mua') ||
          h.includes('tien thu') ||
          h.includes('tong tien'))
      ) {
        amountCol = cIdx;
      }
      if (
        staffCol < 0 &&
        (h.includes('nhan vien') || h.includes('tu van vien') || h === 'nv' || h === 'tvv')
      ) {
        staffCol = cIdx;
      }
    });

    if (dateCol >= 0 && rateCol >= 0 && amountCol >= 0 && staffCol >= 0) {
      return {
        startRowIdx: r + 1,
        dateCol,
        rateCol,
        amountCol,
        staffCol,
      };
    }
  }

  // Last resort default to exact B/K/O/V indices
  return {
    startRowIdx: 5,
    dateCol: 1,
    rateCol: 10,
    amountCol: 14,
    staffCol: 21,
  };
}

/**
 * Applies the exact Google Sheets 'Mua đổi' deduction formula:
 * SUMPRODUCT((TEXT('Mua đổi'!$B$6:$B$3000;"yyyy-mm-dd")=TEXT(E$30;"yyyy-mm-dd"))
 *   * ('Mua đổi'!$V$6:$V$3000 = $C31) * ('Mua đổi'!$K$6:$K$3000=100) * ('Mua đổi'!$O$6:$O$3000))
 */
export function computeTradeInDeductionsFromRows(
  rows: CellPrimitive[][],
  currentReport: HT23ReportData,
  orders: OrderRecord[],
  preferredMonthId?: string,
  sourceFileName?: string
): TradeInFileComputeResult {
  const cols = detectTradeInColumns(rows);

  interface ParsedTradeInRow {
    isoDate: string;
    monthId: string;
    day: number;
    staffRaw: string;
    amount: number;
  }

  const parsedRows: ParsedTradeInRow[] = [];
  const allDatesMonthCounts = new Map<string, number>();

  for (let r = cols.startRowIdx; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;

    const isoDate = parseSheetDate(row[cols.dateCol]);
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) continue;

    const monthId = isoDate.slice(0, 7);
    if (!isValidMonthId(monthId)) continue;
    allDatesMonthCounts.set(monthId, (allDatesMonthCounts.get(monthId) || 0) + 1);

    if (!isTradeInRate100(row[cols.rateCol])) continue;

    const amount = toSafeNumber(row[cols.amountCol]);
    if (amount === 0) continue;

    const day = Number(isoDate.slice(8, 10)) || 1;
    const staffRaw = toText(row[cols.staffCol]);

    parsedRows.push({
      isoDate,
      monthId,
      day,
      staffRaw,
      amount: Math.abs(amount),
    });
  }

  if (allDatesMonthCounts.size === 0) {
    throw new Error(
      'File Dữ liệu mua đổi không có dòng ngày hợp lệ ở cột B. Vui lòng kiểm tra đúng file Mua đổi.'
    );
  }

  let detectedMonthId =
    preferredMonthId && isValidMonthId(preferredMonthId)
      ? preferredMonthId
      : currentReport.monthId;

  if (!allDatesMonthCounts.has(detectedMonthId)) {
    const sortedMonths = Array.from(allDatesMonthCounts.entries()).sort((a, b) =>
      b[0].localeCompare(a[0])
    );
    detectedMonthId = sortedMonths[0][0];
  }

  const { year, month } = parseMonthId(detectedMonthId);
  const daysInMonth = getDaysInMonth(year, month);
  const week1StartIso = getWeek1MondayIso(year, month);
  const monthStartIso = formatIsoDateUTC(year, month, 1);

  const baseReport =
    currentReport.monthId === detectedMonthId
      ? normalizeStaffAndDailySales(currentReport, detectedMonthId)
      : buildFreshMonthlyReport(detectedMonthId, currentReport, orders);

  const monthRows = parsedRows.filter((pr) => pr.monthId === detectedMonthId);
  const carryoverRows = parsedRows.filter(
    (pr) => pr.isoDate >= week1StartIso && pr.isoDate < monthStartIso
  );

  // Preserve grossDailySales & grossExtraDailyByIso so re-uploading Mua đổi NEVER double-subtracts!
  const staffList: LiveStaffReport[] = baseReport.staff.map((st) => {
    const prevTradeIn = Array.from({ length: daysInMonth }, (_, dIdx) =>
      Math.max(0, Math.round(toSafeNumber(st.tradeInDeductions?.[dIdx])))
    );
    const grossArr = Array.isArray(st.grossDailySales)
      ? Array.from({ length: daysInMonth }, (_, dIdx) =>
          Math.round(toSafeNumber(st.grossDailySales?.[dIdx]))
        )
      : Array.from({ length: daysInMonth }, (_, dIdx) =>
          Math.round(toSafeNumber(st.dailySales?.[dIdx]) + prevTradeIn[dIdx])
        );

    const extraIsos = new Set([
      ...Object.keys(st.grossExtraDailyByIso || {}),
      ...Object.keys(st.extraDailyByIso || {}),
      ...Object.keys(st.tradeInExtraByIso || {}),
    ]);
    const grossExtra: Record<string, number> = {};
    for (const iso of extraIsos) {
      if (iso < week1StartIso || iso >= monthStartIso) continue;
      if (st.grossExtraDailyByIso && st.grossExtraDailyByIso[iso] !== undefined) {
        grossExtra[iso] = Math.round(st.grossExtraDailyByIso[iso] || 0);
      } else {
        grossExtra[iso] = Math.round(
          (st.extraDailyByIso?.[iso] || 0) + (st.tradeInExtraByIso?.[iso] || 0)
        );
      }
    }

    return {
      ...st,
      grossDailySales: grossArr,
      tradeInDeductions: Array.from({ length: daysInMonth }, () => 0),
      grossExtraDailyByIso: grossExtra,
      tradeInExtraByIso: {},
    };
  });

  let matchedRows = 0;
  let totalDeduction = 0;
  let unmatchedStaffRows = 0;
  const unmatchedNamesSet = new Set<string>();

  for (const r of carryoverRows) {
    const sIdx = findMatchingStaffIndex(staffList, r.staffRaw);
    if (sIdx < 0) continue;
    const st = staffList[sIdx];
    if (!st.tradeInExtraByIso) st.tradeInExtraByIso = {};
    st.tradeInExtraByIso[r.isoDate] = (st.tradeInExtraByIso[r.isoDate] || 0) + r.amount;
  }

  for (const r of monthRows) {
    const dIdx = Math.min(daysInMonth - 1, Math.max(0, r.day - 1));
    const sIdx = findMatchingStaffIndex(staffList, r.staffRaw);
    if (sIdx < 0) {
      unmatchedStaffRows += 1;
      if (r.staffRaw && unmatchedNamesSet.size < 8) {
        unmatchedNamesSet.add(r.staffRaw.trim());
      }
      continue;
    }
    const st = staffList[sIdx];
    if (!st.tradeInDeductions) {
      st.tradeInDeductions = Array.from({ length: daysInMonth }, () => 0);
    }
    st.tradeInDeductions[dIdx] += r.amount;
    matchedRows += 1;
    totalDeduction += r.amount;
  }

  let totalGrossAcrossStaff = 0;
  staffList.forEach((st) => {
    const grossArr = (st.grossDailySales || Array.from({ length: daysInMonth }, () => 0)).map((v) =>
      Math.round(v)
    );
    const tradeInArr = (st.tradeInDeductions || Array.from({ length: daysInMonth }, () => 0)).map((v) =>
      Math.max(0, Math.round(v))
    );
    totalGrossAcrossStaff += grossArr.reduce((s, v) => s + v, 0);
    st.grossDailySales = grossArr;
    st.tradeInDeductions = tradeInArr;
    st.dailySales = grossArr.map((g, dIdx) => Math.round(g - (tradeInArr[dIdx] || 0)));
    st.monthActual = st.dailySales.reduce((s, v) => s + v, 0);

    const carryIsos = new Set([
      ...Object.keys(st.grossExtraDailyByIso || {}),
      ...Object.keys(st.tradeInExtraByIso || {}),
    ]);
    const nextExtraNet: Record<string, number> = {};
    for (const iso of carryIsos) {
      if (iso < week1StartIso || iso >= monthStartIso) continue;
      const gVal = Math.round(st.grossExtraDailyByIso?.[iso] || 0);
      const tVal = Math.max(0, Math.round(st.tradeInExtraByIso?.[iso] || 0));
      const net = Math.round(gVal - tVal);
      if (net !== 0) nextExtraNet[iso] = net;
    }
    st.extraDailyByIso = nextExtraNet;
  });

  const dailySales = buildEmptyDailySalesForMonth(year, month).map((entry, idx) => ({
    ...entry,
    sales: Math.round(staffList.reduce((sum, st) => sum + (st.dailySales[idx] || 0), 0)),
  }));

  const nowIso = new Date().toISOString();
  const prevBreakdown = baseReport.formulaBreakdown;
  const roundedDeduction = Math.round(totalDeduction);

  const draftReport: HT23ReportData = {
    ...baseReport,
    monthId: detectedMonthId,
    year,
    month,
    staff: staffList,
    dailySales,
    formulaBreakdown: {
      formulaVersion:
        prevBreakdown?.formulaVersion && prevBreakdown.formulaVersion >= 2
          ? prevBreakdown.formulaVersion
          : 1,
      rawTotalBeforeSkuExclusion:
        prevBreakdown?.rawTotalBeforeSkuExclusion ?? totalGrossAcrossStaff,
      excludedSkuRows: prevBreakdown?.excludedSkuRows ?? 0,
      excludedSkuAmount: prevBreakdown?.excludedSkuAmount ?? 0,
      netAfterSkuExclusion: prevBreakdown?.netAfterSkuExclusion ?? totalGrossAcrossStaff,
      tradeInDeductionAmount: roundedDeduction,
      tradeInMatchedRows: matchedRows,
      netFinalTotal: Math.max(0, totalGrossAcrossStaff - roundedDeduction),
      salesSourceFile: prevBreakdown?.salesSourceFile || null,
      tradeInSourceFile: sourceFileName || prevBreakdown?.tradeInSourceFile || null,
      salesUpdatedAt: prevBreakdown?.salesUpdatedAt || null,
      tradeInUpdatedAt: nowIso,
    },
    lastSyncedAt: nowIso,
  };

  const finalReport = recalculateSummaryReport(draftReport, orders);

  return {
    report: finalReport,
    detectedMonthId,
    matchedRows,
    totalDeduction: roundedDeduction,
    netFinalTotal: finalReport.storeActual,
    unmatchedStaffRows,
    unmatchedStaffNames: Array.from(unmatchedNamesSet),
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

  // Always generate fresh Monday–Sunday (T2–CN) weeks for the new calendar month
  const weeklyTargets = buildDefaultWeeklyTargets(year, month, storeMonthTarget);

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
    topSkus3M: [],
    topGroups3M: [],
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
      ...(s.weekDaily[0] ? { extraDailyByIso: { '2026-11-30': s.weekDaily[0] } } : {}),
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
    weeklyTargets: buildDefaultWeeklyTargets(year, month, 1979000000),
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
  if (!isAllowedReportMonthId(monthId)) return;
  try {
    const existing = listLocalSummaryMonths();
    if (!existing.includes(monthId)) {
      const next = Array.from(new Set([...existing, monthId]))
        .filter(isAllowedReportMonthId)
        .sort((a, b) => b.localeCompare(a));
      localStorage.setItem(MONTH_INDEX_CACHE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore quota errors
  }
}

export function listLocalSummaryMonths(): string[] {
  migrateLegacyReportCacheIfNeeded();
  const set = new Set<string>();
  const staleKeys: string[] = [];
  let hadStaleInIndex = false;
  try {
    const rawIdx = localStorage.getItem(MONTH_INDEX_CACHE_KEY);
    if (rawIdx) {
      const arr = JSON.parse(rawIdx) as unknown;
      if (Array.isArray(arr)) {
        arr.forEach((m) => {
          if (typeof m === 'string' && isAllowedReportMonthId(m)) {
            set.add(m);
          } else if (typeof m === 'string' && isValidMonthId(m)) {
            hadStaleInIndex = true;
          }
        });
      }
    }
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(MONTH_REPORT_CACHE_PREFIX)) {
        const m = k.slice(MONTH_REPORT_CACHE_PREFIX.length);
        if (isAllowedReportMonthId(m)) {
          set.add(m);
        } else if (isValidMonthId(m)) {
          staleKeys.push(k);
        }
      }
    }
    if (staleKeys.length > 0) {
      staleKeys.forEach((k) => localStorage.removeItem(k));
    }
    const curMonth = getCurrentMonthIdVN();
    if (isAllowedReportMonthId(curMonth)) {
      set.add(curMonth);
    }
    const sorted = Array.from(set).sort((a, b) => b.localeCompare(a));
    if (hadStaleInIndex || staleKeys.length > 0) {
      localStorage.setItem(MONTH_INDEX_CACHE_KEY, JSON.stringify(sorted));
    }
    return sorted;
  } catch {
    // ignore storage errors
  }
  const curMonth = getCurrentMonthIdVN();
  if (isAllowedReportMonthId(curMonth)) {
    set.add(curMonth);
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function loadCachedSummaryReportForMonth(monthId: string): HT23ReportData | null {
  migrateLegacyReportCacheIfNeeded();
  if (!isAllowedReportMonthId(monthId)) return null;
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
  if (!isAllowedReportMonthId(monthId)) return;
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
      dotColor: (s.dotColor || '#2563eb').slice(0, 24),
      barColor: (s.barColor || '#2563eb').slice(0, 24),
      monthActual: Math.round(s.monthActual),
      monthTarget: Math.max(0, Math.round(s.monthTarget)),
      monthPct: roundDecimal(s.monthPct, 2),
      missingUntilToday: Math.round(s.missingUntilToday),
      projectedPct: roundDecimal(s.projectedPct, 2),
      projectedRevenue: Math.round(s.projectedRevenue),
      projectedWithOrdersPct: roundDecimal(s.projectedWithOrdersPct, 2),
      projectedWithOrdersRevenue: Math.round(s.projectedWithOrdersRevenue),
      pendingOrdersValue: Math.max(0, Math.round(s.pendingOrdersValue)),
      todayTarget: Math.max(0, Math.round(s.todayTarget)),
      todayActual: Math.round(s.todayActual),
      dailySales: s.dailySales.slice(0, 31).map((v) => Math.round(toSafeNumber(v))),
      ...(Array.isArray(s.grossDailySales)
        ? { grossDailySales: s.grossDailySales.slice(0, 31).map((v) => Math.round(toSafeNumber(v))) }
        : {}),
      ...(Array.isArray(s.tradeInDeductions)
        ? {
            tradeInDeductions: s.tradeInDeductions
              .slice(0, 31)
              .map((v) => Math.max(0, Math.round(toSafeNumber(v)))),
          }
        : {}),
      ...(s.extraDailyByIso && Object.keys(s.extraDailyByIso).length > 0
        ? { extraDailyByIso: sanitizeExtraIsoMap(s.extraDailyByIso, true) }
        : {}),
      ...(s.grossExtraDailyByIso && Object.keys(s.grossExtraDailyByIso).length > 0
        ? { grossExtraDailyByIso: sanitizeExtraIsoMap(s.grossExtraDailyByIso, true) }
        : {}),
      ...(s.tradeInExtraByIso && Object.keys(s.tradeInExtraByIso).length > 0
        ? { tradeInExtraByIso: sanitizeExtraIsoMap(s.tradeInExtraByIso, false) }
        : {}),
      dailyTargets: s.dailyTargets.slice(0, 31).map((v) => Math.max(0, Math.round(toSafeNumber(v)))),
      aovCurrent: Math.max(0, Math.round(s.aovCurrent)),
      aovWeek: Math.max(0, Math.round(s.aovWeek)),
      iptCurrent: Math.max(0, roundDecimal(s.iptCurrent, 2)),
      iptWeek: Math.max(0, roundDecimal(s.iptWeek, 2)),
      weekDaily: s.weekDaily.slice(0, 14).map((v) => (v === null ? null : Math.round(toSafeNumber(v)))),
      weekTotal: Math.round(s.weekTotal),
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
      sales: Math.round(d.sales),
      dailyTarget: d.dailyTarget === null ? null : Math.max(0, Math.round(d.dailyTarget)),
    })),
    weeklyTargets: normalized.weeklyTargets.slice(0, 6).map((w, idx) => {
      const bounds = resolveWeeklyTargetIsoBounds(w, idx, year, month);
      return {
        id: idx + 1,
        label: (w.label || `TUẦN ${idx + 1}`).slice(0, 40),
        startDay: bounds.startDay,
        endDay: bounds.endDay,
        startIso: bounds.startIso,
        endIso: bounds.endIso,
        target: Math.max(0, Math.min(1000000000000, Math.round(w.target))),
        projected: Math.round(w.projected),
        actual: Math.round(w.actual),
        missing: Math.round(w.missing),
      };
    }),
    productGroupColumns: normalized.productGroupColumns.slice(0, 40).map((c) => toText(c).slice(0, 32)),
    productGroupsCurrent: normalized.productGroupsCurrent.slice(0, 40).map((g) => ({
      code: toText(g.code).slice(0, 32),
      count: Math.max(0, Math.round(toSafeNumber(g.count))),
      color: toText(g.color || '#2563eb').slice(0, 24),
    })),
    topSkus3M: normalized.topSkus3M.slice(0, 40).map((t) => ({
      code: toText(t.code).slice(0, 80),
      count: Math.max(0, Math.round(toSafeNumber(t.count))),
      ...(typeof t.revenue === 'number' && Number.isFinite(t.revenue) && t.revenue > 0
        ? { revenue: Math.round(t.revenue) }
        : {}),
    })),
    topGroups3M: normalized.topGroups3M.slice(0, 40).map((t) => ({
      code: toText(t.code).slice(0, 80),
      count: Math.max(0, Math.round(toSafeNumber(t.count))),
      ...(typeof t.revenue === 'number' && Number.isFinite(t.revenue) && t.revenue > 0
        ? { revenue: Math.round(t.revenue) }
        : {}),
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
    ...(normalized.extraDailySalesByIso &&
    Object.keys(normalized.extraDailySalesByIso).length > 0
      ? { extraDailySalesByIso: sanitizeExtraIsoMap(normalized.extraDailySalesByIso, true) }
      : {}),
    ...(normalized.formulaBreakdown
      ? {
          formulaBreakdown: {
            formulaVersion: normalized.formulaBreakdown.formulaVersion,
            rawTotalBeforeSkuExclusion: normalized.formulaBreakdown.rawTotalBeforeSkuExclusion,
            excludedSkuRows: normalized.formulaBreakdown.excludedSkuRows,
            excludedSkuAmount: normalized.formulaBreakdown.excludedSkuAmount,
            netAfterSkuExclusion: normalized.formulaBreakdown.netAfterSkuExclusion,
            tradeInDeductionAmount: normalized.formulaBreakdown.tradeInDeductionAmount,
            tradeInMatchedRows: normalized.formulaBreakdown.tradeInMatchedRows,
            netFinalTotal: normalized.formulaBreakdown.netFinalTotal,
            salesSourceFile: normalized.formulaBreakdown.salesSourceFile
              ? normalized.formulaBreakdown.salesSourceFile.slice(0, 120)
              : null,
            tradeInSourceFile: normalized.formulaBreakdown.tradeInSourceFile
              ? normalized.formulaBreakdown.tradeInSourceFile.slice(0, 120)
              : null,
            salesUpdatedAt: normalized.formulaBreakdown.salesUpdatedAt || null,
            tradeInUpdatedAt: normalized.formulaBreakdown.tradeInUpdatedAt || null,
          },
        }
      : {}),
    ...(normalized.totalDataColRCodes && normalized.totalDataColRCodes.length > 0
      ? {
          totalDataColRCodes: normalized.totalDataColRCodes
            .slice(0, 4000)
            .map((c) => String(c).slice(0, 80)),
          totalDataColRSourceFile: normalized.totalDataColRSourceFile
            ? normalized.totalDataColRSourceFile.slice(0, 120)
            : null,
          totalDataColRUpdatedAt: normalized.totalDataColRUpdatedAt || null,
        }
      : {}),
    ...(normalized.sales3mSkuCounts && Object.keys(normalized.sales3mSkuCounts).length > 0
      ? {
          sales3mSkuCounts: sanitizeCountMap(normalized.sales3mSkuCounts, 1500),
          sales3mGroupCounts: sanitizeCountMap(normalized.sales3mGroupCounts || {}, 250),
          sales3mSourceLabel: normalized.sales3mSourceLabel
            ? normalized.sales3mSourceLabel.slice(0, 140)
            : null,
        }
      : {}),
    ...(normalized.slowMovingReport
      ? {
          slowMovingReport: compactSlowMovingForFirestore(normalized.slowMovingReport),
        }
      : {}),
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
      .filter((m): m is string => typeof m === 'string' && isAllowedReportMonthId(m))
      .sort((a, b) => b.localeCompare(a));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `summary_reports_index/${SUMMARY_STORE_ID}`);
    return null;
  }
}

export async function fetchSummaryReportMonthFromCloud(
  monthId: string
): Promise<HT23ReportData | null> {
  if (!isAllowedReportMonthId(monthId)) return null;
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
  onMonthsIndex?: (months: string[]) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!isAllowedReportMonthId(monthId)) return () => {};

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
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `summary_reports/${monthId}`);
      } catch (wrapped) {
        onError?.(wrapped);
      }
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
              .filter((m): m is string => typeof m === 'string' && isAllowedReportMonthId(m))
              .sort((a, b) => b.localeCompare(a));
            if (valid.length > 0) onMonthsIndex(valid);
          }
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.GET, `summary_reports_index/${SUMMARY_STORE_ID}`);
          } catch (wrapped) {
            onError?.(wrapped);
          }
        }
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
  if (!isAllowedReportMonthId(monthId)) {
    return { synced: false, reason: 'error', errorMessage: 'Mã tháng không hợp lệ.' };
  }

  const user = auth.currentUser;
  const cleanActorCode =
    (actor?.code || user?.email?.split('@')[0] || 'HT23')
      .replace(/[^A-Za-z0-9_-]/g, '')
      .slice(0, 32) || 'HT23';
  const actorUid = user ? user.uid : `staff_${cleanActorCode}`;

  const commitWrite = async () => {
    const reportRef = doc(db, 'summary_reports', monthId);
    const indexRef = doc(db, 'summary_reports_index', SUMMARY_STORE_ID);

    const [existingReportSnap, existingIndexSnap] = await Promise.all([
      getDoc(reportRef),
      getDoc(indexRef),
    ]);

    const serialized = serializeSummaryReportForFirestore(
      monthId,
      report,
      cleanActorCode,
      actorUid
    );

    const existingMonths: string[] = existingIndexSnap.exists() && Array.isArray(existingIndexSnap.data()?.months)
      ? (existingIndexSnap.data()!.months as unknown[]).filter(
          (m): m is string => typeof m === 'string' && isAllowedReportMonthId(m)
        )
      : [];
    const mergedMonths = Array.from(new Set([...existingMonths, monthId]))
      .filter(isAllowedReportMonthId)
      .sort((a, b) =>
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
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(indexRef, {
        storeId: SUMMARY_STORE_ID,
        months: mergedMonths.slice(0, 120),
        latestMonth,
        updatedByCode: cleanActorCode,
        updatedByUid: actorUid,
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
    // Refresh Firebase ID token once if signed in, in case the session token just rotated
    if (user) {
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
            errorMessage: 'Chưa có quyền đồng bộ Báo cáo tổng hợp lên đám mây.',
          };
        }
        return {
          synced: false,
          reason: 'error',
          errorMessage: 'Không thể đồng bộ Báo cáo tổng hợp lên đám mây lúc này.',
        };
      }
    }
    console.error('saveSummaryReportMonthToCloud error:', firstErr);
    const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
    if (msg.toLowerCase().includes('permission')) {
      return {
        synced: false,
        reason: 'permission-denied',
        errorMessage: 'Chưa có quyền đồng bộ Báo cáo tổng hợp lên đám mây.',
      };
    }
    return {
      synced: false,
      reason: 'error',
      errorMessage: 'Không thể đồng bộ Báo cáo tổng hợp lên đám mây lúc này.',
    };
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
  if (!isValidMonthId(currentMonthId)) {
    return {
      deletedCloudMonths: [],
      deletedLocalMonths,
      remainingMonths: listLocalSummaryMonths(),
    };
  }

  const deletedCloudMonths: string[] = [];
  let cloudIndexMonths: string[] = [];

  try {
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
      const actorUid = user ? user.uid : `staff_${cleanActorCode}`;

      try {
        await updateDoc(indexRef, {
          months: nextMonths,
          latestMonth: nextMonths[0] || currentMonthId,
          updatedByCode: cleanActorCode,
          updatedByUid: actorUid,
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
    )
      .filter(isAllowedReportMonthId)
      .sort((a, b) => b.localeCompare(a)),
  };
}

/**
 * Deletes all Summary Report documents (local & Firestore) strictly before `minMonthId`
 * (default: '2026-12') and cleans `summary_reports_index/ht23`.
 */
export async function pruneSummaryReportsBeforeMonth(
  minMonthId: string = MIN_REPORT_MONTH_ID,
  actor?: { code?: string; name?: string }
): Promise<string[]> {
  const currentMonthId = getCurrentMonthIdVN();
  // Trigger local purge via listLocalSummaryMonths()
  listLocalSummaryMonths();

  const deletedCloudMonths: string[] = [];
  const user = auth.currentUser;
  try {
    const indexRef = doc(db, 'summary_reports_index', SUMMARY_STORE_ID);
    const indexSnap = await getDoc(indexRef);
    if (!indexSnap.exists() || !Array.isArray(indexSnap.data()?.months)) {
      return deletedCloudMonths;
    }
    const cloudMonths = (indexSnap.data()!.months as unknown[]).filter(
      (m): m is string => typeof m === 'string' && isValidMonthId(m)
    );
    const toRemove = cloudMonths.filter((m) => m < minMonthId);
    if (toRemove.length === 0) return deletedCloudMonths;

    for (const m of toRemove) {
      try {
        await deleteDoc(doc(db, 'summary_reports', m));
        deletedCloudMonths.push(m);
      } catch {
        // Continue cleaning index even if doc doesn't exist
      }
    }

    const keptMonths = Array.from(
      new Set([
        ...(currentMonthId >= minMonthId ? [currentMonthId] : []),
        ...cloudMonths.filter((m) => m >= minMonthId),
      ])
    )
      .sort((a, b) => b.localeCompare(a))
      .slice(0, 120);

    const cleanActorCode =
      (actor?.code || 'HT23').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'HT23';
    const actorUid = user ? user.uid : `staff_${cleanActorCode}`;

    await updateDoc(indexRef, {
      months: keptMonths,
      latestMonth: keptMonths[0] || currentMonthId,
      updatedByCode: cleanActorCode,
      updatedByUid: actorUid,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Offline or non-writable; UI still hides months < minMonthId
  }
  return deletedCloudMonths;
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
  if (/phi[eê]n\s*live|livestream|live\s*tiktok/i.test(combined)) {
    return 'has_any_image';
  }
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

export function loadLastDriveKpiScanDate(): string | null {
  try {
    const raw = localStorage.getItem(DAILY_DRIVE_KPI_SCAN_DATE_KEY);
    return raw && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim()) ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function saveLastDriveKpiScanDate(dateIso = getTodayVN()): void {
  try {
    localStorage.setItem(DAILY_DRIVE_KPI_SCAN_DATE_KEY, dateIso);
  } catch {
    // ignore storage errors
  }
}

export function shouldRunDailyDriveKpiScan(todayIso = getTodayVN()): boolean {
  const lastDate = loadLastDriveKpiScanDate();
  if (lastDate !== todayIso) return true;
  const cached = loadCachedDriveKpiCounts();
  if (Object.keys(cached).length === 0) return true;
  if (typeof cached[`${TIKTOK_LIVE_KPI_DRIVE_FOLDER_ID}:has_any_image`] !== 'number') {
    return true;
  }
  return false;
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

    if (mode === 'has_any_image') {
      const sharedFolderId = TIKTOK_LIVE_KPI_DRIVE_FOLDER_ID;
      const hasImageFlag =
        countsMap[`${sharedFolderId}:has_any_image`] ??
        countsMap[`${sharedFolderId}:images`];
      if (typeof hasImageFlag === 'number' && Number.isFinite(hasImageFlag)) {
        const targetPerStaff = extractPerStaffTarget(row.targetDesc) ?? 5;
        const resolvedCount = hasImageFlag > 0 ? targetPerStaff : 0;
        const nextCounts = row.counts.map((existingCount) => {
          if (resolvedCount !== existingCount) changed = true;
          return resolvedCount;
        });
        const nextTotal = nextCounts.reduce((sum, n) => sum + n, 0);
        if (nextTotal !== row.total || row.driveCountMode !== mode) {
          changed = true;
        }
        return {
          ...row,
          counts: nextCounts,
          total: nextTotal,
          driveFolders: Array.from({ length: Math.max(row.counts.length, 5) }, () => sharedFolderId),
          driveCountMode: mode,
        };
      }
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
    if (mode === 'has_any_image') {
      const folderId = TIKTOK_LIVE_KPI_DRIVE_FOLDER_ID;
      const key = `${folderId}:has_any_image`;
      if (!seen.has(key)) {
        seen.add(key);
        requests.push({ folderId, mode });
      }
      continue;
    }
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
    saveLastDriveKpiScanDate(getTodayVN());
    return { counts: merged };
  } catch {
    return {
      counts: null,
      errorMessage: 'Không thể kết nối máy chủ để quét Google Drive. Vui lòng kiểm tra mạng và thử lại.',
    };
  }
}

/**
 * Detects whether a group / gold-type / product text belongs to 24K or 0K.
 * Carefully avoids false positives on 10K / 14K / 18K / 20K (requires non-digit before 0K and 24K).
 */
export function isExcludedTop3m24kOr0kValue(raw: string): boolean {
  const text = raw.trim().toUpperCase();
  if (!text) return false;
  if (/(?:^|[^0-9])24K(?![0-9])/i.test(text)) return true;
  if (/(?:^|[^0-9])0K(?![0-9])/i.test(text)) return true;
  return false;
}

/**
 * Checks whether a SKU or group code should be excluded from "Bán chạy 3 tháng"
 * (any 24K / 0K product group, 24K bullion/bar SKU, or excluded accessory SKUs such as CHOTBTHOA).
 */
export function isExcludedTop3mItem(rawCode: string): boolean {
  const code = rawCode.trim().toUpperCase();
  if (!code) return false;
  if (isExcludedSalesSku(code)) return true;
  if (isExcludedTop3m24kOr0kValue(code)) return true;
  const compact = code.replace(/[\s\-_./]+/g, '');
  if (compact.includes('CHOTBTHOA')) return true;
  return false;
}

function isStrictKarat24kOr0kCell(raw: string): boolean {
  const text = raw.trim().toUpperCase();
  if (!text) return false;
  if (isExcludedTop3m24kOr0kValue(text)) return true;
  if (
    text === '0' ||
    text === '24' ||
    text === '999' ||
    text === '9999' ||
    text === '999.9' ||
    text === '999,9' ||
    text === 'V999' ||
    text === 'V9999'
  ) {
    return true;
  }
  return false;
}

function rowHasExplicit24kOr0kCell(row: CellPrimitive[], skipCols: Set<number>): boolean {
  for (let c = 0; c < row.length; c++) {
    if (skipCols.has(c)) continue;
    const val = toText(row[c]).trim().toUpperCase();
    if (!val || val.length > 36) continue;
    if (
      /^(?:V)?24K[A-Z0-9_-]{0,4}$/.test(val) ||
      /^(?:V)?0K[A-Z0-9_-]{0,4}$/.test(val) ||
      /(?:^|[\s\-_/])(?:V)?24K(?=$|[\s\-_/])/.test(val) ||
      /(?:^|[\s\-_/])(?:V)?0K(?=$|[\s\-_/])/.test(val)
    ) {
      return true;
    }
  }
  return false;
}

function getGoldTypeHeaderPriority(h: string): number {
  if (!h || h.includes('khach hang') || h.includes('nhan vien')) return 0;
  if (
    h === 'loai vang' ||
    h === 'tuoi vang' ||
    h === 'ham luong' ||
    h === 'ham luong vang' ||
    h === 'karat' ||
    h === 'tuoi' ||
    h.includes('loai vang') ||
    h.includes('tuoi vang') ||
    h.includes('ham luong')
  ) {
    return 4;
  }
  if (
    h === 'chat lieu' ||
    h.includes('chat lieu') ||
    h === 'gold' ||
    h.includes('gold type') ||
    h.includes('nhom vang') ||
    h === 'k'
  ) {
    return 3;
  }
  if (h.includes('nhom gia')) {
    return 2;
  }
  return 0;
}

function getColorHeaderPriority(rawHeader: string, h: string): number {
  if (!h) return 0;
  // Never match model/template headers (Mã mẫu, Mẫu mã, Mẫu in, Tên mẫu, etc.)
  if (
    h.includes('ma mau') ||
    h.includes('mau ma') ||
    h.includes('mau in') ||
    h.includes('mau phieu') ||
    h.includes('mau bao cao') ||
    h.includes('mau hoa don') ||
    h.includes('ten mau') ||
    h.includes('so mau') ||
    h.includes('khach hang') ||
    h.includes('nhan vien')
  ) {
    return 0;
  }
  const rawLower = rawHeader.trim().toLowerCase();
  if (rawLower.includes('mẫu')) return 0;

  if (
    rawLower === 'màu' ||
    rawLower === 'màu vàng' ||
    rawLower === 'màu sắc' ||
    rawLower === 'màu kim loại' ||
    rawLower === 'màu chất liệu' ||
    h === 'mau vang' ||
    h === 'mau sac' ||
    h === 'mau kim loai' ||
    h === 'mau chat lieu' ||
    h === 'color' ||
    h === 'colour'
  ) {
    return 4;
  }
  if (
    rawLower.includes('màu') &&
    !rawLower.includes('màu đá') &&
    !rawLower.includes('màu da')
  ) {
    return 3;
  }
  if (
    h.includes('mau vang') ||
    h.includes('mau sac') ||
    h.includes('mau kim loai') ||
    h.includes('mau sp') ||
    h.includes('mau san pham') ||
    h.includes('color')
  ) {
    return 2;
  }
  // Unaccented exact "mau" could be "màu" or "mẫu" -> priority 1, verified by sample cell values
  if (h === 'mau') {
    return 1;
  }
  return 0;
}

function isLikelyColorValue(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed === '—') return false;
  const norm = stripAccentsLower(trimmed);
  if (
    /^(vv|vt|vh|v|t|h|w|y|r|rg|wg|yg|2m|3m|d|mix|2 mau|3 mau|hai mau)$/.test(norm)
  ) {
    return true;
  }
  return (
    norm.includes('vang') ||
    norm.includes('trang') ||
    norm.includes('hong') ||
    norm.includes('den') ||
    norm.includes('xanh') ||
    norm.includes('bac') ||
    norm.includes('white') ||
    norm.includes('yellow') ||
    norm.includes('rose') ||
    norm.includes('pink') ||
    norm.includes('two tone')
  );
}

function normalizeGoldTypeLabel(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed === '—') return '';
  const norm = stripAccentsLower(trimmed);
  if (norm === 'none' || norm === 'n/a' || norm === 'khong') return '';

  const upper = trimmed.toUpperCase();
  const karatMatch = upper.match(/(?:^|[^0-9A-Z])V?(10|14|18|24|0)K(?:[A-Z])?(?:$|[^0-9A-Z])/);
  if (karatMatch) {
    return `${karatMatch[1]}K`;
  }
  if (/^(10|14|18|24|0)$/.test(upper)) {
    return `${upper}K`;
  }
  if (/^(996|999|999\.9|9999|99\.9|99\.99)$/.test(upper)) {
    return '24K';
  }
  return upper;
}

function normalizeColorLabel(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed === '—') return '';
  const norm = stripAccentsLower(trimmed);
  if (norm === 'none' || norm === 'n/a' || norm === 'khong') return '';
  if (norm === 'vang' || norm === 'vang vang' || norm === 'yellow' || norm === 'yg' || norm === 'v' || norm === 'vv') {
    return 'VV';
  }
  if (norm === 'trang' || norm === 'vang trang' || norm === 'white' || norm === 'wg' || norm === 't' || norm === 'vt') {
    return 'VT';
  }
  if (norm === 'hong' || norm === 'vang hong' || norm === 'rose' || norm === 'pink' || norm === 'rg' || norm === 'h' || norm === 'vh') {
    return 'VH';
  }
  if (norm === '2 mau' || norm === 'hai mau' || norm === 'two tone' || norm === '2m') {
    return '2M';
  }
  if (norm === '3 mau' || norm === 'ba mau' || norm === '3m') {
    return '3M';
  }
  if (trimmed.length <= 4) {
    return trimmed.toUpperCase();
  }
  return trimmed;
}

/**
 * Builds composite Top Group label from: Nhóm hàng + Loại vàng + Màu (e.g. "NC - 14K - VV").
 */
export function buildCompositeTopGroupLabel(
  rawGroup: string,
  groupCode: string,
  goldTypeRaw: string,
  colorRaw: string
): string {
  const cleanRawGroup = rawGroup.trim();
  const partGold = normalizeGoldTypeLabel(goldTypeRaw);
  const partColor = normalizeColorLabel(colorRaw);

  // If no separate gold/color columns were found and rawGroup is already a composite label (e.g. "NC - VV - 14K")
  if (!partGold && !partColor && cleanRawGroup.includes('-')) {
    return cleanRawGroup.replace(/\s*-\s*/g, ' - ').toUpperCase();
  }

  const partGroup = (groupCode || cleanRawGroup).trim().toUpperCase();
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const part of [partGroup, partGold, partColor]) {
    if (!part) continue;
    const key = stripAccentsLower(part);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    parts.push(part);
  }
  return parts.join(' - ');
}

export interface TopItemsComputeResult {
  topSkus: LiveTopItem[];
  topGroups: LiveTopItem[];
  skuCounts: Record<string, number>;
  groupCounts: Record<string, number>;
  matchedRows: number;
  totalItemsCounted: number;
  excluded24k0kRows: number;
}

interface TopItemsColumnMap {
  headerRowIdx: number;
  skuCol: number;
  barcodeCol: number;
  groupCol: number;
  goldTypeCol: number;
  colorCol: number;
  colorPriority: number;
  productNameCol: number;
  qtyCol: number;
  revenueCol: number;
  goldInspectCols: number[];
  strictKaratCols: number[];
  skipFallbackCols: Set<number>;
}

function detectTopItemsColumns(rows: CellPrimitive[][]): TopItemsColumnMap {
  const maxScan = Math.min(rows.length, 25);
  let bestMap: TopItemsColumnMap | null = null;
  let bestScore = -1;

  for (let r = 0; r < maxScan; r++) {
    const row = rows[r];
    if (!Array.isArray(row) || row.length < 2) continue;

    let skuCol = -1;
    let skuPriority = 0;
    let barcodeCol = -1;
    let groupCol = -1;
    let groupPriority = 0;
    let goldTypeCol = -1;
    let goldTypePriority = 0;
    let colorCol = -1;
    let colorPriority = 0;
    let productNameCol = -1;
    let qtyCol = -1;
    let qtyPriority = 0;
    let revenueCol = -1;
    let revenuePriority = 0;
    const goldInspectCols: number[] = [];
    const strictKaratCols: number[] = [];
    const skipFallbackCols = new Set<number>();

    row.forEach((cell, cIdx) => {
      const rawCellText = toText(cell);
      const h = stripAccentsLower(rawCellText);
      if (!h) return;

      // Track non-product identifier/money/date columns to ignore in fallback 24K/0K scan
      if (
        h.includes('ngay') ||
        h.includes('gio') ||
        h.includes('hoa don') ||
        h.includes('so phieu') ||
        h.includes('chung tu') ||
        h.includes('khach hang') ||
        h.includes('dien thoai') ||
        h.includes('sdt') ||
        h.includes('nhan vien') ||
        h.includes('thanh tien') ||
        h.includes('doanh thu') ||
        h.includes('don gia') ||
        h.includes('gia ban') ||
        h.includes('tien')
      ) {
        skipFallbackCols.add(cIdx);
      }

      if (h.includes('barcode') || h.includes('ma vach')) {
        barcodeCol = cIdx;
        skipFallbackCols.add(cIdx);
      }

      // SKU / Mã hàng (prefer Mã hàng / Mã SP / SKU; never overwrite with Barcode or customer/bill/store codes)
      const isExcludedCodeHeader =
        h.includes('khach hang') ||
        h.includes('nhan vien') ||
        h.includes('hoa don') ||
        h.includes('cua hang') ||
        h.includes('chi nhanh') ||
        h.includes('kho') ||
        h.includes('phieu') ||
        h.includes('nhom') ||
        h.includes('tuoi') ||
        h.includes('voucher');

      if (!isExcludedCodeHeader) {
        let sPrio = 0;
        if (
          h === 'ma hang' ||
          h === 'ma sp' ||
          h === 'ma san pham' ||
          h === 'sku' ||
          h.includes('ma hang') ||
          h.includes('ma sp') ||
          h.includes('ma san pham') ||
          h.includes('item code') ||
          h.includes('product code')
        ) {
          sPrio = 3;
        } else if (h.includes('ma hh') || h.includes('ma mau') || h.includes('ma model')) {
          sPrio = 2;
        } else if (h === 'ma' || h === 'code') {
          sPrio = 1;
        }
        if (sPrio > skuPriority) {
          skuPriority = sPrio;
          skuCol = cIdx;
        }
      }

      // Product name
      if (
        productNameCol < 0 &&
        (h.includes('ten hang') || h.includes('ten sp') || h.includes('ten san pham') || h === 'san pham')
      ) {
        productNameCol = cIdx;
        goldInspectCols.push(cIdx);
      }

      // Primary Product Group (prefer Nhóm hàng/quầy, Nhóm hàng, Nhóm SP; don't let Nhóm giá/Nhóm KH overwrite it)
      const isCustomerGroup = h.includes('khach hang') || h.includes('nhan vien');
      if (!isCustomerGroup) {
        let gPrio = 0;
        if (
          h.includes('nhom hang') ||
          h.includes('nhom sp') ||
          h.includes('nhom san pham') ||
          h.includes('quay')
        ) {
          gPrio = 4;
        } else if (h === 'nhom' || h.includes('chung loai') || h.includes('nganh hang')) {
          gPrio = 3;
        } else if (
          h.includes('loai hang') ||
          h.includes('loai sp') ||
          h.includes('phan loai') ||
          h.includes('danh muc') ||
          h === 'group' ||
          h === 'category'
        ) {
          gPrio = 2;
        } else if (h.includes('nhom') && !h.includes('nhom gia')) {
          gPrio = 1;
        }
        if (gPrio > groupPriority) {
          groupPriority = gPrio;
          groupCol = cIdx;
        }
      }

      // Gold Type (Loại vàng / Tuổi vàng / Hàm lượng / Chất liệu / Nhóm giá)
      const gTypePrio = getGoldTypeHeaderPriority(h);
      if (gTypePrio > goldTypePriority) {
        goldTypePriority = gTypePrio;
        goldTypeCol = cIdx;
      }

      // Color (Màu / Màu sắc / Màu vàng)
      const cPrio = getColorHeaderPriority(rawCellText, h);
      if (cPrio > colorPriority) {
        colorPriority = cPrio;
        colorCol = cIdx;
      }

      // Columns to inspect for 24K / 0K classification
      if (
        !isCustomerGroup &&
        (h.includes('nhom') ||
          h.includes('tuoi') ||
          h.includes('ham luong') ||
          h.includes('karat') ||
          h.includes('loai vang') ||
          h.includes('chat lieu') ||
          h.includes('loai') ||
          h === 'ho' ||
          h.includes('ho hang') ||
          h.includes('phan loai') ||
          h.includes('danh muc') ||
          h.includes('chung loai') ||
          h.includes('quay'))
      ) {
        goldInspectCols.push(cIdx);
      }

      if (
        h.includes('tuoi') ||
        h.includes('ham luong') ||
        h.includes('karat') ||
        h.includes('loai vang') ||
        h.includes('nhom vang') ||
        h.includes('nhom gia') ||
        h === 'k'
      ) {
        strictKaratCols.push(cIdx);
      }

      // Quantity column ONLY — strictly NEVER match money/revenue/weight columns!
      const isNotQty =
        h.includes('tien') ||
        h.includes('doanh thu') ||
        h.includes('doanh so') ||
        h.includes('gia') ||
        h.includes('trong luong') ||
        h.includes('khoi luong') ||
        h === 'tl' ||
        h === 'ttl' ||
        h === 'tlv' ||
        h.includes('tl da');
      if (!isNotQty) {
        let qPrio = 0;
        if (h === 'so luong' || h === 'so luong ban' || h === 'sl' || h === 'sl ban' || h === 'qty' || h === 'quantity') {
          qPrio = 3;
        } else if (h.includes('so luong') || h.includes('so lg')) {
          qPrio = 2;
        }
        if (qPrio > qtyPriority) {
          qtyPriority = qPrio;
          qtyCol = cIdx;
        }
      }

      // Revenue column (optional — used for displaying revenue alongside item quantity)
      const isExcludedMoney =
        h.includes('don gia') ||
        h.includes('gia ban') ||
        h.includes('gia niem yet') ||
        h.includes('nhom gia') ||
        h.includes('chiet khau') ||
        h.includes('giam gia') ||
        h.includes('tien cong') ||
        h.includes('gia von') ||
        h.includes('voucher') ||
        h.includes('thue') ||
        h.includes('vat') ||
        h.includes('dat coc') ||
        h.includes('tam ung');

      if (!isExcludedMoney) {
        let rPrio = 0;
        if (
          h.includes('thuc thu') ||
          h.includes('thanh tien sau') ||
          h.includes('sau chiet khau') ||
          h.includes('sau giam gia') ||
          h.includes('doanh thu thuan') ||
          h.includes('tien thanh toan') ||
          h.includes('tong thanh toan') ||
          h.includes('phai thu')
        ) {
          rPrio = 5;
        } else if (h.includes('doanh thu') || h.includes('doanh so')) {
          rPrio = 4;
        } else if (h.includes('thanh tien') || h.includes('tong tien') || h.includes('gia tri')) {
          rPrio = 3;
        } else if (h.includes('tien hang') || h.includes('net amount') || h === 'amount' || h === 'total') {
          rPrio = 2;
        }
        if (rPrio > revenuePriority) {
          revenuePriority = rPrio;
          revenueCol = cIdx;
        }
      }
    });

    const score =
      (skuCol >= 0 ? 4 : 0) +
      (groupCol >= 0 ? 3 : 0) +
      (goldTypeCol >= 0 ? 2 : 0) +
      (colorCol >= 0 ? 2 : 0) +
      (qtyCol >= 0 ? 2 : 0) +
      (revenueCol >= 0 ? 1 : 0) +
      (goldInspectCols.length > 0 ? 1 : 0);

    if (score > bestScore && (skuCol >= 0 || groupCol >= 0)) {
      bestScore = score;
      bestMap = {
        headerRowIdx: r,
        skuCol,
        barcodeCol,
        groupCol,
        goldTypeCol,
        colorCol,
        colorPriority,
        productNameCol,
        qtyCol,
        revenueCol,
        goldInspectCols: Array.from(new Set(goldInspectCols)),
        strictKaratCols: Array.from(new Set(strictKaratCols)),
        skipFallbackCols,
      };
    }
  }

  const resolved: TopItemsColumnMap = bestMap || {
    headerRowIdx: 0,
    skuCol: 0,
    barcodeCol: -1,
    groupCol: 1,
    goldTypeCol: -1,
    colorCol: -1,
    colorPriority: 0,
    productNameCol: -1,
    qtyCol: -1,
    revenueCol: -1,
    goldInspectCols: [1],
    strictKaratCols: [],
    skipFallbackCols: new Set<number>(),
  };

  // Sanity-check candidate qtyCol: if sample numeric values look like VND money (>= 10,000), reject qtyCol and count 1 per item row
  if (resolved.qtyCol >= 0) {
    const sampleNums: number[] = [];
    const endSample = Math.min(rows.length, resolved.headerRowIdx + 80);
    for (let r = resolved.headerRowIdx + 1; r < endSample; r++) {
      const val = toSafeNumber(rows[r]?.[resolved.qtyCol]);
      if (val > 0) sampleNums.push(val);
    }
    if (sampleNums.length > 0) {
      sampleNums.sort((a, b) => a - b);
      const median = sampleNums[Math.floor(sampleNums.length / 2)];
      if (median >= 10000) {
        resolved.qtyCol = -1;
      }
    }
  }

  // Verify ambiguous unaccented "mau" header via sample cell values so "mẫu" (model) is not mistaken for "màu" (color)
  if (resolved.colorCol >= 0 && resolved.colorPriority === 1) {
    let checked = 0;
    let colorHits = 0;
    const endSample = Math.min(rows.length, resolved.headerRowIdx + 80);
    for (let r = resolved.headerRowIdx + 1; r < endSample; r++) {
      const val = toText(rows[r]?.[resolved.colorCol]).trim();
      if (!val || val === '-' || val === '—') continue;
      checked += 1;
      if (isLikelyColorValue(val)) colorHits += 1;
    }
    if (checked > 0 && colorHits / checked < 0.3) {
      resolved.colorCol = -1;
    }
  }

  return resolved;
}

export function computeTopItemsFromSalesRows(
  rows: CellPrimitive[][],
  currentReport: HT23ReportData
): TopItemsComputeResult {
  const colMap = detectTopItemsColumns(rows);
  const skuStats = new Map<string, { count: number; revenue: number }>();
  const groupStats = new Map<string, { count: number; revenue: number }>();
  let matchedRows = 0;
  let totalItemsCounted = 0;
  let excluded24k0kRows = 0;

  const startIdx = colMap.headerRowIdx + 1;
  for (let r = startIdx; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;

    // Skip summary/total/order-header rows
    const firstFew = `${toText(row[0])} ${toText(row[1])}`;
    const firstFewNorm = stripAccentsLower(firstFew);
    if (
      firstFewNorm.startsWith('tong') ||
      firstFewNorm.includes('tong cong') ||
      firstFewNorm === 'total' ||
      firstFewNorm === 'cong' ||
      firstFewNorm.startsWith('don hang')
    ) {
      continue;
    }

    const sku = colMap.skuCol >= 0 ? toText(row[colMap.skuCol]).trim().toUpperCase() : '';
    const rawGroup = colMap.groupCol >= 0 ? toText(row[colMap.groupCol]).trim() : '';
    const rawGoldType = colMap.goldTypeCol >= 0 ? toText(row[colMap.goldTypeCol]).trim() : '';
    const rawColor = colMap.colorCol >= 0 ? toText(row[colMap.colorCol]).trim() : '';
    const productName =
      colMap.productNameCol >= 0 ? toText(row[colMap.productNameCol]).trim() : '';

    // Only count real product lines that have a valid Mã hàng (SKU)
    if (!sku || sku === '-' || sku === '—') continue;

    // Determine item quantity: strictly count by item quantity (1 per product row if no qty column)
    let count = 1;
    if (colMap.qtyCol >= 0) {
      const rawQtyCell = toText(row[colMap.qtyCol]).trim();
      if (rawQtyCell !== '') {
        const qtyVal = toSafeNumber(row[colMap.qtyCol]);
        if (qtyVal <= 0) continue; // Skip zero or returned/refunded (-1) lines
        count = Math.round(qtyVal);
      }
    }

    const rowRevenue =
      colMap.revenueCol >= 0 ? Math.max(0, Math.round(toSafeNumber(row[colMap.revenueCol]))) : 0;

    const groupCode = extractProductGroupCode(
      rawGroup,
      sku,
      productName,
      currentReport.productGroupColumns
    );

    const compositeGroupLabel = buildCompositeTopGroupLabel(
      rawGroup,
      groupCode,
      rawGoldType,
      rawColor
    );

    // Exclude ALL products belonging to 24K, 0K, or excluded best-selling SKUs (e.g. CHOTBTHOA)
    let isExcluded24kOr0k =
      isExcludedTop3mItem(sku) ||
      isExcludedTop3mItem(rawGroup) ||
      isExcludedTop3mItem(groupCode) ||
      isExcludedTop3mItem(compositeGroupLabel) ||
      isExcludedTop3mItem(productName) ||
      isExcludedTop3m24kOr0kValue(rawGoldType) ||
      isStrictKarat24kOr0kCell(rawGoldType) ||
      isExcludedTop3m24kOr0kValue(productName);

    if (!isExcluded24kOr0k) {
      for (const cIdx of colMap.goldInspectCols) {
        if (isExcludedTop3m24kOr0kValue(toText(row[cIdx]))) {
          isExcluded24kOr0k = true;
          break;
        }
      }
    }
    if (!isExcluded24kOr0k) {
      for (const cIdx of colMap.strictKaratCols) {
        if (isStrictKarat24kOr0kCell(toText(row[cIdx]))) {
          isExcluded24kOr0k = true;
          break;
        }
      }
    }
    if (!isExcluded24kOr0k) {
      const skipSet = new Set<number>(colMap.skipFallbackCols);
      if (colMap.skuCol >= 0) skipSet.add(colMap.skuCol);
      if (colMap.barcodeCol >= 0) skipSet.add(colMap.barcodeCol);
      if (colMap.qtyCol >= 0) skipSet.add(colMap.qtyCol);
      if (colMap.revenueCol >= 0) skipSet.add(colMap.revenueCol);
      if (rowHasExplicit24kOr0kCell(row, skipSet)) {
        isExcluded24kOr0k = true;
      }
    }

    if (isExcluded24kOr0k) {
      excluded24k0kRows += 1;
      continue;
    }

    matchedRows += 1;
    totalItemsCounted += count;

    const prevSku = skuStats.get(sku) || { count: 0, revenue: 0 };
    skuStats.set(sku, { count: prevSku.count + count, revenue: prevSku.revenue + rowRevenue });

    if (compositeGroupLabel) {
      const prevGrp = groupStats.get(compositeGroupLabel) || { count: 0, revenue: 0 };
      groupStats.set(compositeGroupLabel, {
        count: prevGrp.count + count,
        revenue: prevGrp.revenue + rowRevenue,
      });
    }
  }

  const topSkus: LiveTopItem[] = Array.from(skuStats.entries())
    .map(([code, stat]) => ({
      code,
      count: Math.round(stat.count),
      ...(stat.revenue > 0 ? { revenue: Math.round(stat.revenue) } : {}),
    }))
    .sort((a, b) => b.count - a.count || (b.revenue || 0) - (a.revenue || 0))
    .slice(0, 12);

  const topGroups: LiveTopItem[] = Array.from(groupStats.entries())
    .map(([code, stat]) => ({
      code,
      count: Math.round(stat.count),
      ...(stat.revenue > 0 ? { revenue: Math.round(stat.revenue) } : {}),
    }))
    .sort((a, b) => b.count - a.count || (b.revenue || 0) - (a.revenue || 0))
    .slice(0, 10);

  const skuCounts: Record<string, number> = {};
  skuStats.forEach((stat, code) => {
    if (code && stat.count > 0) skuCounts[code] = Math.round(stat.count);
  });

  const groupCounts: Record<string, number> = {};
  groupStats.forEach((stat, code) => {
    if (code && stat.count > 0) groupCounts[code] = Math.round(stat.count);
  });

  return {
    topSkus,
    topGroups,
    skuCounts,
    groupCounts,
    matchedRows,
    totalItemsCounted,
    excluded24k0kRows,
  };
}

// ==================== SLOW-MOVING INVENTORY ANALYTICS (CÁCH 2) ====================

function sanitizeCountMap(raw: unknown, maxKeys: number): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const entries = Object.entries(raw as Record<string, unknown>)
    .map(([k, v]) => [toText(k).toUpperCase().slice(0, 80), Math.max(0, Math.round(toSafeNumber(v)))] as const)
    .filter(([k, v]) => Boolean(k) && v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxKeys);
  for (const [k, v] of entries) {
    out[k] = v;
  }
  return out;
}

function normalizeSlowMovingReport(raw: Partial<SlowMovingReportData>): SlowMovingReportData {
  const rawSlowSkus = Array.isArray(raw.slowSkus)
    ? raw.slowSkus.filter((s) => s && toText(s.sku))
    : [];

  let removedSilverTotalItems = 0;
  let removedSilverTotalSkus = 0;
  let removedSilverDeadItems = 0;
  let removedSilverDeadSkus = 0;
  let removedSilverSlowItems = 0;
  let removedSilverSlowSkus = 0;

  const slowSkus: SlowMovingSkuItem[] = [];
  for (const s of rawSlowSkus) {
    const sku = toText(s.sku).toUpperCase().slice(0, 64);
    const groupLabel = toText(s.groupLabel).slice(0, 80);
    const groupCode = toText(s.groupCode).toUpperCase().slice(0, 24);
    const goldType = toText(s.goldType).slice(0, 24);
    const color = toText(s.color).slice(0, 24);
    const info = toText(s.info).slice(0, 100);
    const stockCount = Math.max(0, Math.round(toSafeNumber(s.stockCount)));
    const status: 'dead' | 'slow' = s.status === 'dead' ? 'dead' : 'slow';

    if (
      isExcludedSlowMovingSilver({
        sku,
        groupCode,
        groupLabel,
        goldType,
        color,
        info,
      })
    ) {
      removedSilverTotalItems += stockCount;
      removedSilverTotalSkus += 1;
      if (status === 'dead') {
        removedSilverDeadItems += stockCount;
        removedSilverDeadSkus += 1;
      } else {
        removedSilverSlowItems += stockCount;
        removedSilverSlowSkus += 1;
      }
      continue;
    }

    if (slowSkus.length >= 150) continue;
    slowSkus.push({
      sku,
      groupLabel,
      groupCode,
      goldType,
      color,
      stockCount,
      sold3M: Math.max(0, Math.round(toSafeNumber(s.sold3M))),
      sellThroughPct: Math.max(0, Math.min(100, roundDecimal(toSafeNumber(s.sellThroughPct), 1))),
      oldestImportDate: toText(s.oldestImportDate).slice(0, 16),
      maxStockAgeDays: Math.max(0, Math.round(toSafeNumber(s.maxStockAgeDays))),
      avgStockAgeDays: Math.max(0, Math.round(toSafeNumber(s.avgStockAgeDays))),
      ...(toText(s.sizes) ? { sizes: toText(s.sizes).slice(0, 60) } : {}),
      ...(info ? { info } : {}),
      status,
    });
  }

  const slowGroups: SlowMovingGroupItem[] = Array.isArray(raw.slowGroups)
    ? raw.slowGroups
        .filter((g) => {
          if (!g || !toText(g.groupLabel)) return false;
          return !isExcludedSlowMovingSilver({
            groupCode: toText(g.groupCode),
            groupLabel: toText(g.groupLabel),
          });
        })
        .slice(0, 80)
        .map((g) => ({
          groupLabel: toText(g.groupLabel).slice(0, 80),
          groupCode: toText(g.groupCode).toUpperCase().slice(0, 24),
          stockCount: Math.max(0, Math.round(toSafeNumber(g.stockCount))),
          skuCount: Math.max(0, Math.round(toSafeNumber(g.skuCount))),
          deadSkuCount: Math.max(0, Math.round(toSafeNumber(g.deadSkuCount))),
          sold3M: Math.max(0, Math.round(toSafeNumber(g.sold3M))),
          sellThroughPct: Math.max(0, Math.min(100, roundDecimal(toSafeNumber(g.sellThroughPct), 1))),
          maxStockAgeDays: Math.max(0, Math.round(toSafeNumber(g.maxStockAgeDays))),
          avgStockAgeDays: Math.max(0, Math.round(toSafeNumber(g.avgStockAgeDays))),
        }))
    : [];

  return {
    reportDate: toText(raw.reportDate).slice(0, 16) || getTodayVN(),
    sourceFile: raw.sourceFile ? toText(raw.sourceFile).slice(0, 120) : null,
    updatedAt: toText(raw.updatedAt) || new Date().toISOString(),
    salesBasisLabel: toText(raw.salesBasisLabel).slice(0, 160) || 'Đối chiếu Bán chạy 3 tháng',
    salesBasisTotalSold: Math.max(0, Math.round(toSafeNumber(raw.salesBasisTotalSold))),
    hasFullSalesMap: Boolean(raw.hasFullSalesMap),
    totalStockItems: Math.max(0, Math.round(toSafeNumber(raw.totalStockItems)) - removedSilverTotalItems),
    totalStockSkus: Math.max(0, Math.round(toSafeNumber(raw.totalStockSkus)) - removedSilverTotalSkus),
    deadStockItems: Math.max(0, Math.round(toSafeNumber(raw.deadStockItems)) - removedSilverDeadItems),
    deadStockSkus: Math.max(0, Math.round(toSafeNumber(raw.deadStockSkus)) - removedSilverDeadSkus),
    slowStockItems: Math.max(0, Math.round(toSafeNumber(raw.slowStockItems)) - removedSilverSlowItems),
    slowStockSkus: Math.max(0, Math.round(toSafeNumber(raw.slowStockSkus)) - removedSilverSlowSkus),
    agedOver90Items: Math.max(0, Math.round(toSafeNumber(raw.agedOver90Items))),
    excluded24k0kItems: Math.max(0, Math.round(toSafeNumber(raw.excluded24k0kItems)) + removedSilverTotalItems),
    slowSkus,
    slowGroups,
  };
}

function compactSlowMovingForFirestore(report: SlowMovingReportData): SlowMovingReportData {
  const normalized = normalizeSlowMovingReport(report);
  return {
    ...normalized,
    slowSkus: normalized.slowSkus.slice(0, 120),
    slowGroups: normalized.slowGroups.slice(0, 60),
  };
}

function diffDaysIso(startIso: string, endIso: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startIso) || !/^\d{4}-\d{2}-\d{2}$/.test(endIso)) return 0;
  const s = new Date(`${startIso}T00:00:00Z`).getTime();
  const e = new Date(`${endIso}T00:00:00Z`).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 0;
  return Math.max(0, Math.round((e - s) / 86_400_000));
}

function extractInventoryReportDate(rows: CellPrimitive[][]): string {
  const scanLimit = Math.min(rows.length, 10);
  for (let r = 0; r < scanLimit; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;
    for (let c = 0; c < Math.min(row.length, 14); c++) {
      const text = toText(row[c]);
      if (!text) continue;
      // Match "Ngày 22/12/2026" or "22/12/2026"
      const dmy = text.match(/(?:ng[àa]y\s*)?(\d{1,2})[/-](\d{1,2})[/-](20\d{2})/i);
      if (dmy) {
        const d = Number(dmy[1]);
        const m = Number(dmy[2]);
        const y = Number(dmy[3]);
        if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
          return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        }
      }
      const iso = text.match(/(20\d{2})-(\d{2})-(\d{2})/);
      if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
    }
  }
  return getTodayVN();
}

interface InventoryColumnMap {
  headerRowIdx: number;
  sttCol: number;
  importDateCol: number;
  soldDateCol: number;
  barcodeCol: number;
  skuCol: number;
  sizeCol: number;
  goldTypeCol: number;
  colorCol: number;
  storeCol: number;
  counterCol: number;
  groupCol: number;
  infoCol: number;
  qtyCol: number;
}

function detectInventoryColumns(rows: CellPrimitive[][]): InventoryColumnMap | null {
  const scanLimit = Math.min(rows.length, 30);
  let best: (InventoryColumnMap & { score: number }) | null = null;

  for (let r = 0; r < scanLimit; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;
    const prevRow = r > 0 && Array.isArray(rows[r - 1]) ? rows[r - 1] : [];

    let sttCol = -1;
    let importDateCol = -1;
    let soldDateCol = -1;
    let barcodeCol = -1;
    let skuCol = -1;
    let sizeCol = -1;
    let goldTypeCol = -1;
    let colorCol = -1;
    let storeCol = -1;
    let counterCol = -1;
    let groupCol = -1;
    let infoCol = -1;
    let qtyCol = -1;

    const maxCols = Math.max(row.length, prevRow.length);
    for (let c = 0; c < maxCols; c++) {
      const cell = toText(row[c]);
      const prevCell = toText(prevRow[c]);
      const h = stripAccentsLower(cell);
      const hp = stripAccentsLower(prevCell);
      const combined = `${hp} ${h}`.trim();
      if (!combined) continue;

      if (sttCol < 0 && (h === 'stt' || h === 'tt')) sttCol = c;
      if (importDateCol < 0 && (h.includes('ngay nhap') || h === 'n.nhap' || h === 'ngay mua' || h.includes('import date'))) {
        importDateCol = c;
      }
      if (soldDateCol < 0 && (h === 'n.ban' || h === 'n ban' || h.includes('ngay ban'))) {
        soldDateCol = c;
      }
      if (barcodeCol < 0 && (h.includes('barcode') || h.includes('ma vach') || h.includes('ma tem'))) {
        barcodeCol = c;
      }
      if (skuCol < 0 && (h.includes('ma hang') || h === 'ma sp' || h.includes('ma san pham') || h === 'sku')) {
        skuCol = c;
      }
      if (sizeCol < 0 && (h === 'size' || h === 'ni' || h.includes('kich co'))) {
        sizeCol = c;
      }
      if (goldTypeCol < 0 && (h.includes('loai vang') || h.includes('tuoi vang') || h.includes('chat lieu') || h === 'loai')) {
        goldTypeCol = c;
      }
      if (colorCol < 0 && (h === 'mau' || h.includes('mau vang') || h.includes('mau sac') || h === 'color') && !h.includes('mau da')) {
        colorCol = c;
      }
      if (storeCol < 0 && (h.includes('cua hang') || hp.includes('cua hang') || h === 'kho')) {
        storeCol = c;
      }
      if (counterCol < 0 && (h.includes('quay nho') || hp.includes('quay nho') || h === 'quay' || hp === 'quay')) {
        counterCol = c;
      }
      if (groupCol < 0 && (h.includes('nhom hang') || hp.includes('nhom hang') || h === 'nhom' || hp === 'nhom')) {
        groupCol = c;
      }
      if (
        qtyCol < 0 &&
        (h === 'sl' || h === 'so luong' || h.includes('sl ton') || h.includes('so luong ton') || h === 'ton kho' || h === 'ton')
      ) {
        qtyCol = c;
      }
      if (
        infoCol < 0 &&
        (h === 'ttl' || h === 'ten hang' || h.includes('ten san pham') || h.includes('mo ta') || (h.includes('thong tin') && !hp.includes('nhom hang')))
      ) {
        infoCol = c;
      }
    }

    // Require at least Mã hàng + one other inventory marker (Ngày nhập, Barcode, Loại vàng, STT, Quầy/Nhóm)
    if (skuCol < 0) continue;
    let score = 10;
    if (importDateCol >= 0) score += 6;
    if (barcodeCol >= 0) score += 5;
    if (goldTypeCol >= 0) score += 4;
    if (colorCol >= 0) score += 3;
    if (groupCol >= 0) score += 3;
    if (counterCol >= 0) score += 3;
    if (sttCol >= 0) score += 2;
    if (soldDateCol >= 0) score += 2;
    if (score < 14) continue;

    if (!best || score > best.score) {
      best = {
        headerRowIdx: r,
        sttCol,
        importDateCol,
        soldDateCol,
        barcodeCol,
        skuCol,
        sizeCol,
        goldTypeCol,
        colorCol,
        storeCol,
        counterCol,
        groupCol,
        infoCol,
        qtyCol,
        score,
      };
    }
  }

  if (!best) return null;
  const { score: _s, ...colMap } = best;
  return colMap;
}

function isInventoryRow24kOr0k(
  sku: string,
  rawGroup: string,
  rawCounter: string,
  rawGoldType: string,
  compositeGroup: string,
  infoText: string
): boolean {
  const goldNorm = normalizeGoldTypeLabel(rawGoldType);
  if (goldNorm === '24K' || goldNorm === '0K') return true;
  if (
    isExcludedTop3mItem(sku) ||
    isExcludedTop3mItem(rawGroup) ||
    isExcludedTop3mItem(rawCounter) ||
    isExcludedTop3mItem(compositeGroup) ||
    isExcludedTop3m24kOr0kValue(rawGoldType) ||
    isStrictKarat24kOr0kCell(rawGoldType) ||
    isExcludedTop3m24kOr0kValue(rawGroup) ||
    isExcludedTop3m24kOr0kValue(rawCounter) ||
    isExcludedTop3m24kOr0kValue(infoText)
  ) {
    return true;
  }
  const upperGold = rawGoldType.trim().toUpperCase();
  if (/^(996|999|999\.9|9999|99\.9|99\.99)$/.test(upperGold)) return true;
  return false;
}

function isSilverGoldTypeCell(raw?: string): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed === '—') return false;
  const norm = stripAccentsLower(trimmed);
  if (!norm) return false;
  // Exact short codes in material/gold-type column
  if (norm === 'b' || norm === 'bc' || norm === 'ag' || norm === 'slv' || norm === 'sv') {
    return true;
  }
  // Word "bạc"/"bac" (never matches "bạch" = platinum)
  if (/(?:^|[^a-z])bac(?=$|[^a-z])/.test(norm)) return true;
  if (/(?:^|[^a-z])(?:silver|slv)(?=$|[^a-z])/.test(norm)) return true;
  // Sterling/silver purity codes: 925, S925, B925, AG925, SV925, 950, 990, S999, B999, AG999
  if (/(?:^|[^0-9a-z])(?:s|b|ag|sv|slv|sil|bac)?(?:925|950|990)(?![0-9])/.test(norm)) return true;
  if (/(?:^|[^0-9a-z])(?:s|b|ag)999(?![0-9])/.test(norm)) return true;
  if (/(?:^|[^a-z])ag(?=$|[^a-z0-9])/.test(norm)) return true;
  return false;
}

function isSilverTextSignal(raw?: string, options?: { allowBare925?: boolean }): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed === '—') return false;
  const norm = stripAccentsLower(trimmed);
  if (!norm) return false;
  // Vietnamese "bạc"/"bac" (excludes "bạch" = bạch kim)
  if (/(?:^|[^a-z])bac(?=$|[^a-z])/.test(norm)) return true;
  // Group-prefixed silver SKU/code like NCBAC01, DCBAC, BTBAC12
  if (/^(?:nc|no|bt|dc|md|l|c|v|nam|pk|ln|dpt|ldia|mois|hop|btam|nckc|ncldia)bac(?=$|[^a-z])/.test(norm)) {
    return true;
  }
  if (/(?:^|[^a-z])silver(?=$|[^a-z])/.test(norm)) return true;
  if (/(?:^|[^0-9a-z])(?:s|b|ag|sv|slv|sil)925(?![0-9])/.test(norm)) return true;
  if (options?.allowBare925) {
    if (/(?:^|[^0-9a-z])925(?![0-9])/.test(norm)) return true;
    if (/(?:^|[^0-9a-z])ag(?=$|[^0-9a-z])/.test(norm)) return true;
  }
  return false;
}

/**
 * Returns true if an inventory row / SlowMovingSkuItem / SlowMovingGroupItem represents
 * a silver ("bạc") product that must be excluded from Top Bán chậm analytics.
 */
export function isExcludedSlowMovingSilver(fields: {
  sku?: string;
  groupCode?: string;
  groupLabel?: string;
  goldType?: string;
  rawGoldType?: string;
  rawGroup?: string;
  rawCounter?: string;
  color?: string;
  info?: string;
}): boolean {
  if (isSilverGoldTypeCell(fields.rawGoldType) || isSilverGoldTypeCell(fields.goldType)) {
    return true;
  }
  if (fields.groupLabel) {
    const parts = fields.groupLabel
      .split(/\s*-\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      // Material/gold-type & color segments (index >= 1) use strict silver-material checks
      if (i >= 1 && isSilverGoldTypeCell(parts[i])) return true;
      if (isSilverTextSignal(parts[i], { allowBare925: true })) return true;
    }
  }
  if (
    isSilverTextSignal(fields.groupCode, { allowBare925: true }) ||
    isSilverTextSignal(fields.rawGroup, { allowBare925: true }) ||
    isSilverTextSignal(fields.rawCounter, { allowBare925: true }) ||
    isSilverTextSignal(fields.info, { allowBare925: true }) ||
    isSilverTextSignal(fields.sku, { allowBare925: false })
  ) {
    return true;
  }
  // If color explicitly says "bạc" and goldType is not a known gold karat (10K/14K/18K/24K)
  if (fields.color && isSilverTextSignal(fields.color, { allowBare925: true })) {
    const knownGold = normalizeGoldTypeLabel(fields.rawGoldType || fields.goldType || '');
    if (!/^(10|14|18|24)K$/.test(knownGold)) {
      return true;
    }
  }
  return false;
}

/**
 * Exact whitelist of retail product groups allowed for Slow-Moving Product analytics.
 */
export const ALLOWED_SLOW_MOVING_GROUP_CODES = new Set<string>([
  'NC',
  'NO',
  'BT',
  '24K',
  'DC',
  'MD',
  'L',
  'C',
  'DPT',
  'LDIA',
  'LN',
  'MOIS',
  'NAM',
  'V',
  'NCKC',
  'HOP',
  'BTAM',
  'NCLDIA',
  'PK',
]);

function matchAllowedSlowMovingGroupToken(raw: string): string {
  const clean = raw.trim().toUpperCase();
  if (!clean) return '';
  if (ALLOWED_SLOW_MOVING_GROUP_CODES.has(clean)) return clean;
  // Match leading group token before space, dash, slash, or underscore (e.g. "NC - 14K - VV" -> "NC")
  const token = clean.split(/[\s\-_/]+/)[0];
  if (token && ALLOWED_SLOW_MOVING_GROUP_CODES.has(token)) return token;
  return '';
}

export function isAllowedSlowMovingGroup(groupCode?: string, groupLabel?: string): boolean {
  if (groupCode && matchAllowedSlowMovingGroupToken(groupCode)) return true;
  if (groupLabel && matchAllowedSlowMovingGroupToken(groupLabel)) return true;
  return false;
}

function resolveAllowedSlowMovingGroupCode(
  rawGroupCell: string,
  rawCounter: string,
  currentSectionGroup: string
): string {
  return (
    matchAllowedSlowMovingGroupToken(rawGroupCell) ||
    matchAllowedSlowMovingGroupToken(rawCounter) ||
    matchAllowedSlowMovingGroupToken(currentSectionGroup)
  );
}

function resolveSalesMapsFromReport(report: HT23ReportData): {
  skuSales: Map<string, number>;
  groupSales: Map<string, number>;
  salesBasisLabel: string;
  salesBasisTotalSold: number;
  hasFullSalesMap: boolean;
} {
  const skuSales = new Map<string, number>();
  const groupSales = new Map<string, number>();
  const hasFullSkuMap = Boolean(report.sales3mSkuCounts && Object.keys(report.sales3mSkuCounts).length > 0);
  const hasFullGroupMap = Boolean(report.sales3mGroupCounts && Object.keys(report.sales3mGroupCounts).length > 0);

  if (hasFullSkuMap && report.sales3mSkuCounts) {
    for (const [k, v] of Object.entries(report.sales3mSkuCounts)) {
      const code = toText(k).toUpperCase();
      const cnt = Math.max(0, Math.round(toSafeNumber(v)));
      if (code && cnt > 0) skuSales.set(code, cnt);
    }
  } else {
    for (const item of report.topSkus3M || []) {
      const code = toText(item.code).toUpperCase();
      const cnt = Math.max(0, Math.round(toSafeNumber(item.count)));
      if (code && cnt > 0 && cnt < 100000) skuSales.set(code, cnt);
    }
  }

  if (hasFullGroupMap && report.sales3mGroupCounts) {
    for (const [k, v] of Object.entries(report.sales3mGroupCounts)) {
      const code = toText(k).toUpperCase();
      const cnt = Math.max(0, Math.round(toSafeNumber(v)));
      if (code && cnt > 0) groupSales.set(code, cnt);
    }
  } else {
    for (const item of report.topGroups3M || []) {
      const code = toText(item.code).toUpperCase();
      const cnt = Math.max(0, Math.round(toSafeNumber(item.count)));
      if (code && cnt > 0 && cnt < 100000) groupSales.set(code, cnt);
    }
  }

  let salesBasisTotalSold = 0;
  skuSales.forEach((v) => {
    salesBasisTotalSold += v;
  });

  const salesBasisLabel = hasFullSkuMap
    ? `Đối chiếu ${report.sales3mSourceLabel || 'Dữ liệu bán chạy 3 tháng'}`
    : skuSales.size > 0
    ? 'Đối chiếu Top Bán chạy 3T (tải lại Dữ liệu bán chạy để đối chiếu đủ 100% mã)'
    : 'Chưa có dữ liệu bán 3 tháng (đang xếp theo SL tồn & tuổi tồn)';

  return {
    skuSales,
    groupSales,
    salesBasisLabel,
    salesBasisTotalSold,
    hasFullSalesMap: hasFullSkuMap,
  };
}

/**
 * Parses HT23 inventory report ("BÁO CÁO DANH SÁCH HÀNG TỒN THEO NHÓM HÀNG")
 * and cross-references against 3-month sales counts to identify dead stock (sold = 0),
 * slow-moving SKUs (low sell-through / high stock age), and slow-moving product groups.
 */
export function computeSlowMovingFromInventoryRows(
  rows: CellPrimitive[][],
  currentReport: HT23ReportData,
  sourceFileName?: string
): SlowMovingComputeResult {
  const colMap = detectInventoryColumns(rows);
  if (!colMap) {
    throw new Error(
      'Không tìm thấy cấu trúc cột file Tồn kho (cần có Mã hàng và Ngày nhập / Barcode / Loại vàng). Vui lòng kiểm tra file đính kèm.'
    );
  }

  const reportDate = extractInventoryReportDate(rows);
  const { skuSales, groupSales, salesBasisLabel, salesBasisTotalSold, hasFullSalesMap } =
    resolveSalesMapsFromReport(currentReport);

  interface SkuAgg {
    sku: string;
    groupCode: string;
    goldType: string;
    color: string;
    groupLabel: string;
    stockCount: number;
    oldestImportDate: string;
    totalAgeDays: number;
    agedEntries: number;
    maxAgeDays: number;
    sizes: Set<string>;
    info: string;
  }

  interface GroupAgg {
    groupLabel: string;
    groupCode: string;
    stockCount: number;
    skus: Set<string>;
    totalAgeDays: number;
    agedEntries: number;
    maxAgeDays: number;
  }

  const skuMap = new Map<string, SkuAgg>();
  const groupMap = new Map<string, GroupAgg>();

  let matchedRows = 0;
  let excluded24k0kRows = 0;
  let skippedSoldRows = 0;
  let totalStockItems = 0;
  let agedOver90Items = 0;
  let currentSectionGroup = '';

  for (let r = colMap.headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;

    const col0Text = toText(row[0]);
    const col0Norm = stripAccentsLower(col0Text);

    // Track ERP group subheader rows: ["Quầy/nhóm hàng", "", "24K", "24K", ..., 114, "SP"]
    if (col0Norm.startsWith('quay/nhom') || col0Norm.startsWith('quay / nhom') || col0Norm === 'nhom hang') {
      const candidate = toText(row[2]) || toText(row[3]) || toText(row[1]);
      if (candidate) currentSectionGroup = candidate.toUpperCase();
      continue;
    }

    // Skip repeated mid-sheet page headers & summary rows
    if (
      col0Norm === 'stt' ||
      col0Norm.startsWith('tong') ||
      col0Norm.includes('tong cong') ||
      col0Norm === 'cong' ||
      col0Norm === 'total' ||
      col0Norm.startsWith('bao cao') ||
      col0Norm.startsWith('cong ty') ||
      col0Norm.startsWith('ngay ')
    ) {
      continue;
    }

    const sku = toText(row[colMap.skuCol]).trim().toUpperCase();
    const skuNorm = stripAccentsLower(sku);
    if (!sku || sku === '-' || sku === '—' || skuNorm === 'ma hang' || skuNorm === 'ma sp' || skuNorm === 'sku') {
      continue;
    }

    // Skip rows that already have a sold date in "N.Bán"
    if (colMap.soldDateCol >= 0) {
      const soldText = toText(row[colMap.soldDateCol]);
      if (soldText && parseSheetDate(row[colMap.soldDateCol])) {
        skippedSoldRows += 1;
        continue;
      }
    }

    // Guard against stray title/subtotal rows: require at least one real item signal (Barcode, valid Ngày nhập, or numeric STT)
    const barcode = colMap.barcodeCol >= 0 ? toText(row[colMap.barcodeCol]) : '';
    const importIso = colMap.importDateCol >= 0 ? parseSheetDate(row[colMap.importDateCol]) : '';
    const sttNum = colMap.sttCol >= 0 ? toSafeNumber(row[colMap.sttCol]) : 0;
    if (!barcode && !importIso && sttNum <= 0) {
      continue;
    }

    let qty = 1;
    if (colMap.qtyCol >= 0) {
      const rawQty = toText(row[colMap.qtyCol]);
      if (rawQty !== '') {
        const parsedQty = Math.round(toSafeNumber(row[colMap.qtyCol]));
        if (parsedQty <= 0) continue;
        qty = parsedQty;
      }
    }

    const rawGoldType = colMap.goldTypeCol >= 0 ? toText(row[colMap.goldTypeCol]) : '';
    const rawColor = colMap.colorCol >= 0 ? toText(row[colMap.colorCol]) : '';
    const rawCounter = colMap.counterCol >= 0 ? toText(row[colMap.counterCol]) : '';
    const rawGroupCell = colMap.groupCol >= 0 ? toText(row[colMap.groupCol]) : '';
    const infoText = colMap.infoCol >= 0 ? toText(row[colMap.infoCol]) : '';
    const sizeText = colMap.sizeCol >= 0 ? toText(row[colMap.sizeCol]) : '';

    // Strictly keep only items belonging to the allowed store product groups
    const allowedGroupCode = resolveAllowedSlowMovingGroupCode(
      rawGroupCell,
      rawCounter,
      currentSectionGroup
    );
    if (!allowedGroupCode) {
      continue;
    }

    const rawGroup = allowedGroupCode;
    const groupCode = allowedGroupCode;
    const goldType = normalizeGoldTypeLabel(rawGoldType);
    const color = normalizeColorLabel(rawColor);
    const groupLabel =
      buildCompositeTopGroupLabel(rawGroup, groupCode, rawGoldType, rawColor) ||
      groupCode;

    // Exclude 24K, 0K & Silver (Bạc) from Slow-Moving analytics
    if (
      isInventoryRow24kOr0k(sku, rawGroup, rawCounter, rawGoldType, groupLabel, infoText) ||
      isExcludedSlowMovingSilver({
        sku,
        groupCode,
        groupLabel,
        goldType,
        rawGoldType,
        rawGroup: rawGroupCell || rawGroup,
        rawCounter,
        color: rawColor || color,
        info: infoText,
      })
    ) {
      excluded24k0kRows += qty;
      continue;
    }

    matchedRows += 1;
    totalStockItems += qty;

    const ageDays = importIso ? diffDaysIso(importIso, reportDate) : 0;
    if (ageDays > 90) {
      agedOver90Items += qty;
    }

    const existingSku = skuMap.get(sku);
    if (!existingSku) {
      const sizes = new Set<string>();
      if (sizeText && sizeText !== '00' && sizeText !== '0') sizes.add(sizeText);
      skuMap.set(sku, {
        sku,
        groupCode: groupCode || rawGroup.toUpperCase(),
        goldType,
        color,
        groupLabel,
        stockCount: qty,
        oldestImportDate: importIso || '',
        totalAgeDays: importIso ? ageDays * qty : 0,
        agedEntries: importIso ? qty : 0,
        maxAgeDays: ageDays,
        sizes,
        info: infoText,
      });
    } else {
      existingSku.stockCount += qty;
      if (importIso) {
        if (!existingSku.oldestImportDate || importIso < existingSku.oldestImportDate) {
          existingSku.oldestImportDate = importIso;
        }
        existingSku.totalAgeDays += ageDays * qty;
        existingSku.agedEntries += qty;
        if (ageDays > existingSku.maxAgeDays) existingSku.maxAgeDays = ageDays;
      }
      if (sizeText && sizeText !== '00' && sizeText !== '0' && existingSku.sizes.size < 6) {
        existingSku.sizes.add(sizeText);
      }
      if (!existingSku.info && infoText) existingSku.info = infoText;
    }

    const existingGrp = groupMap.get(groupLabel);
    if (!existingGrp) {
      groupMap.set(groupLabel, {
        groupLabel,
        groupCode: groupCode || rawGroup.toUpperCase(),
        stockCount: qty,
        skus: new Set([sku]),
        totalAgeDays: importIso ? ageDays * qty : 0,
        agedEntries: importIso ? qty : 0,
        maxAgeDays: ageDays,
      });
    } else {
      existingGrp.stockCount += qty;
      existingGrp.skus.add(sku);
      if (importIso) {
        existingGrp.totalAgeDays += ageDays * qty;
        existingGrp.agedEntries += qty;
        if (ageDays > existingGrp.maxAgeDays) existingGrp.maxAgeDays = ageDays;
      }
    }
  }

  if (matchedRows === 0 && excluded24k0kRows === 0) {
    throw new Error(
      'Không đọc được dòng hàng tồn hợp lệ nào từ file đính kèm. Vui lòng kiểm tra lại sheet Tồn kho.'
    );
  }

  let deadStockItems = 0;
  let deadStockSkus = 0;
  let slowStockItems = 0;
  let slowStockSkus = 0;
  const deadSkuSet = new Set<string>();

  const allSlowSkus: SlowMovingSkuItem[] = [];
  skuMap.forEach((agg) => {
    const sold3M = skuSales.get(agg.sku) || 0;
    const denom = agg.stockCount + sold3M;
    const sellThroughPct = denom > 0 ? roundDecimal((sold3M / denom) * 100, 1) : 0;
    const avgAge = agg.agedEntries > 0 ? Math.round(agg.totalAgeDays / agg.agedEntries) : agg.maxAgeDays;
    const isDead = sold3M === 0;
    const isSlow = !isDead && (sellThroughPct < 50 || agg.maxAgeDays >= 60 || agg.stockCount >= sold3M);

    if (isDead) {
      deadStockItems += agg.stockCount;
      deadStockSkus += 1;
      deadSkuSet.add(agg.sku);
    } else if (isSlow) {
      slowStockItems += agg.stockCount;
      slowStockSkus += 1;
    }

    if (isDead || isSlow) {
      allSlowSkus.push({
        sku: agg.sku,
        groupLabel: agg.groupLabel,
        groupCode: agg.groupCode,
        goldType: agg.goldType,
        color: agg.color,
        stockCount: agg.stockCount,
        sold3M,
        sellThroughPct,
        oldestImportDate: agg.oldestImportDate,
        maxStockAgeDays: agg.maxAgeDays,
        avgStockAgeDays: avgAge,
        ...(agg.sizes.size > 0 ? { sizes: Array.from(agg.sizes).slice(0, 5).join(', ') } : {}),
        ...(agg.info ? { info: agg.info.slice(0, 100) } : {}),
        status: isDead ? 'dead' : 'slow',
      });
    }
  });

  // Sort slow SKUs: Dead stock first (by stockCount & age score), then Slow stock (lowest sell-through, highest age & stock)
  allSlowSkus.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'dead' ? -1 : 1;
    if (a.status === 'dead') {
      // Prioritize items with older stock age AND higher stock quantity
      const scoreA = a.maxStockAgeDays + a.stockCount * 35;
      const scoreB = b.maxStockAgeDays + b.stockCount * 35;
      return scoreB - scoreA || b.stockCount - a.stockCount || b.maxStockAgeDays - a.maxStockAgeDays;
    }
    return (
      a.sellThroughPct - b.sellThroughPct ||
      b.maxStockAgeDays - a.maxStockAgeDays ||
      b.stockCount - a.stockCount
    );
  });

  const slowGroups: SlowMovingGroupItem[] = Array.from(groupMap.values())
    .map((g) => {
      const sold3M = groupSales.get(g.groupLabel.toUpperCase()) || 0;
      const denom = g.stockCount + sold3M;
      const sellThroughPct = denom > 0 ? roundDecimal((sold3M / denom) * 100, 1) : 0;
      const avgAge = g.agedEntries > 0 ? Math.round(g.totalAgeDays / g.agedEntries) : g.maxAgeDays;
      let deadCnt = 0;
      g.skus.forEach((s) => {
        if (deadSkuSet.has(s)) deadCnt += 1;
      });
      return {
        groupLabel: g.groupLabel,
        groupCode: g.groupCode,
        stockCount: g.stockCount,
        skuCount: g.skus.size,
        deadSkuCount: deadCnt,
        sold3M,
        sellThroughPct,
        maxStockAgeDays: g.maxAgeDays,
        avgStockAgeDays: avgAge,
      };
    })
    .sort((a, b) => {
      // Lowest sell-through first, then highest stock count, then oldest stock age
      return (
        a.sellThroughPct - b.sellThroughPct ||
        b.stockCount - a.stockCount ||
        b.maxStockAgeDays - a.maxStockAgeDays
      );
    })
    .slice(0, 60);

  const slowMovingReport: SlowMovingReportData = {
    reportDate,
    sourceFile: sourceFileName || null,
    updatedAt: new Date().toISOString(),
    salesBasisLabel,
    salesBasisTotalSold,
    hasFullSalesMap,
    totalStockItems,
    totalStockSkus: skuMap.size,
    deadStockItems,
    deadStockSkus,
    slowStockItems,
    slowStockSkus,
    agedOver90Items,
    excluded24k0kItems: excluded24k0kRows,
    slowSkus: allSlowSkus.slice(0, 120),
    slowGroups,
  };

  return {
    slowMovingReport,
    matchedRows,
    excluded24k0kRows,
    skippedSoldRows,
  };
}

/**
 * Re-cross-references an already-imported SlowMovingReportData against newly uploaded 3M sales counts
 * so uploading "Dữ liệu bán chạy" after "Dữ liệu tồn kho" refreshes sold3M & sellThroughPct immediately.
 */
export function reconcileSlowMovingWithSales(
  existing: SlowMovingReportData,
  skuCounts: Record<string, number>,
  groupCounts: Record<string, number>,
  salesBasisLabel: string
): SlowMovingReportData {
  let totalSoldBasis = 0;
  Object.values(skuCounts).forEach((v) => {
    totalSoldBasis += Math.max(0, Math.round(toSafeNumber(v)));
  });

  let deadStockItems = 0;
  let deadStockSkus = 0;
  let slowStockItems = 0;
  let slowStockSkus = 0;

  const updatedSkus = existing.slowSkus
    .filter(
      (item) =>
        !isExcludedSlowMovingSilver({
          sku: item.sku,
          groupCode: item.groupCode,
          groupLabel: item.groupLabel,
          goldType: item.goldType,
          color: item.color,
          info: item.info,
        })
    )
    .map((item) => {
      const sold3M = Math.max(0, Math.round(toSafeNumber(skuCounts[item.sku.toUpperCase()] || 0)));
      const denom = item.stockCount + sold3M;
      const sellThroughPct = denom > 0 ? roundDecimal((sold3M / denom) * 100, 1) : 0;
      const status: 'dead' | 'slow' = sold3M === 0 ? 'dead' : 'slow';
      if (status === 'dead') {
        deadStockItems += item.stockCount;
        deadStockSkus += 1;
      } else {
        slowStockItems += item.stockCount;
        slowStockSkus += 1;
      }
      return {
        ...item,
        sold3M,
        sellThroughPct,
        status,
      };
    })
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'dead' ? -1 : 1;
      if (a.status === 'dead') {
        return (
          b.maxStockAgeDays + b.stockCount * 35 - (a.maxStockAgeDays + a.stockCount * 35) ||
          b.stockCount - a.stockCount
        );
      }
      return a.sellThroughPct - b.sellThroughPct || b.maxStockAgeDays - a.maxStockAgeDays;
    });

  const updatedGroups = existing.slowGroups
    .filter(
      (g) =>
        !isExcludedSlowMovingSilver({
          groupCode: g.groupCode,
          groupLabel: g.groupLabel,
        })
    )
    .map((g) => {
      const sold3M = Math.max(0, Math.round(toSafeNumber(groupCounts[g.groupLabel.toUpperCase()] || 0)));
      const denom = g.stockCount + sold3M;
      const sellThroughPct = denom > 0 ? roundDecimal((sold3M / denom) * 100, 1) : 0;
      return {
        ...g,
        sold3M,
        sellThroughPct,
      };
    })
    .sort((a, b) => a.sellThroughPct - b.sellThroughPct || b.stockCount - a.stockCount);

  return {
    ...existing,
    salesBasisLabel: `Đối chiếu ${salesBasisLabel}`,
    salesBasisTotalSold: totalSoldBasis,
    hasFullSalesMap: Object.keys(skuCounts).length > 0,
    deadStockItems,
    deadStockSkus,
    slowStockItems,
    slowStockSkus,
    slowSkus: updatedSkus,
    slowGroups: updatedGroups,
    updatedAt: new Date().toISOString(),
  };
}



