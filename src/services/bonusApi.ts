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
import { REPORT_SHEET_IMPORT_URL as REPORT_API_URL } from './sheetImportApi';
import {
  isExcludedFromReportsStaff,
  matchesStaffDisplayName,
  stripVietnameseAccents,
} from '../types/auth';
import {
  BONUS_KPI_SHORT_STAFF,
  BONUS_STAFF_LIST,
  INITIAL_BONUS_STORE,
  type BillBonusRecord,
  type ComboBonusRecord,
  type KpiTiktokRecord,
  type ThuCuMoiRecord,
  type VnttCategory,
  type VnttRecord,
  type VongKiengRecord,
  type VoucherSnRecord,
} from '../data/bonusReportData';

const BONUS_STORE_ID = 'ht23';
const BONUS_LIVE_CACHE_KEY = 'ht23_bonus_live_cache_v1';
const BONUS_MONTH_CACHE_PREFIX = 'ht23_bonus_report_month_v1_';
const BONUS_KPI_MONTH_CACHE_PREFIX = 'ht23_bonus_kpi_month_v1_';
const BONUS_MONTH_INDEX_CACHE_KEY = 'ht23_bonus_report_months_v1';
const BONUS_MONTH_OVERRIDE_KEY = 'ht23_bonus_month_override_v1';
const BONUS_GOOGLE_SHEET_URL_CACHE_KEY = 'ht23_bonus_google_sheet_url_v1';
const KPI_TIKTOK_SHEET_CACHE_KEY = 'ht23_kpi_tiktok_sheet_name_v1';
const VONG_KIENG_SHEET_CACHE_KEY = 'ht23_vong_kieng_sheet_name_v1';
const DAILY_TIKTOK_DRIVE_SCAN_DATE_KEY = 'ht23_daily_tiktok_drive_scan_date_v1';

export const KPI_TIKTOK_SHEET_CANDIDATES = [
  'KPI tiktok',
  'KPI TikTok',
  'KPI TIKTOK',
] as const;

export const VONG_KIENG_SHEET_CANDIDATES = [
  'VÒNG/KIỀNG',
  'Vòng/Kiềng',
  'Vong/Kieng',
  'VÒNG KIỀNG',
  'Vòng Kiềng',
  'VÒNG - KIỀNG',
] as const;

export const BONUS_SHEET_NAMES = {
  combo: 'BÁO CÁO THƯỞNG COMBO',
  bill: 'BÁO CÁO THƯỞNG BILL',
  vntt: 'BÁO CÁO VNTT TTP',
  kpi: 'BÁO CÁO KPI',
  voucherSn: 'VOUCHER SN',
  thuCuMoi: 'THU CŨ MỚI',
  kpiTiktok: 'KPI tiktok',
  vongKieng: 'VÒNG/KIỀNG',
} as const;

export interface SheetStaffBonusSummary {
  name: string;
  reward: number;
  count: number;
}

export interface LiveKpiSheetRow {
  rowIndex: number; // 1-based Google Sheet row
  stt: string;
  label: string;
  type: 'drive_per_staff' | 'single_link' | 'section_header' | 'input';
  values: string[]; // 5 cols [Nhi, Vy, Quỳnh, Thu, Trang]
  links: string[]; // 5 cols [Link Nhi .. Link Trang]
  sheetStt?: string; // Original col A value on Google Sheet (e.g. "3" on row 5 merged cell)
  sheetLabel?: string; // Original col B value on Google Sheet (e.g. "BÁO CÁO VIDEO TIKTOK (5 VIDEO)")
}

export interface LiveBonusData {
  combo: ComboBonusRecord[];
  comboStaffSummary: SheetStaffBonusSummary[];
  bill: BillBonusRecord[];
  billStaffSummary: SheetStaffBonusSummary[];
  vntt: VnttRecord[];
  kpiStaffNames: string[];
  kpiRows: LiveKpiSheetRow[];
  kpiTiktok: KpiTiktokRecord[];
  kpiTiktokSheetName?: string;
  vongKieng: VongKiengRecord[];
  vongKiengSheetName?: string;
  voucherSn: VoucherSnRecord[];
  voucherStaffOptions: string[];
  thuCuMoi: ThuCuMoiRecord[];
  thuCuStaffOptions: string[];
  googleSheetUrl?: string; // Optional per-month Google Sheet URL (https://docs.google.com/spreadsheets/d/...)
  sheetSyncPaused?: boolean; // true = Ngưng đồng bộ Google Sheet; false/undefined = Đang đồng bộ
  sheetSyncPausedAtIso?: string;
  sheetSyncPausedBy?: string;
  monthId?: string; // YYYY-MM month identifier
  lastSyncedAt: string | null;
}

const BONUS_SHEET_ID_RE = /^[A-Za-z0-9_-]{20,80}$/;
const BONUS_SHEET_PATH_RE = /^\/spreadsheets\/d\/([A-Za-z0-9_-]{20,80})(?:\/|$)/;

/**
 * Validates and normalizes a per-month Google Sheets URL so only official
 * https://docs.google.com/spreadsheets/d/... links are stored, fetched, or rendered.
 */
export function sanitizeBonusGoogleSheetUrl(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (BONUS_SHEET_ID_RE.test(trimmed)) {
    return `https://docs.google.com/spreadsheets/d/${trimmed}/edit`;
  }
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'docs.google.com') {
      return '';
    }
    const match = parsed.pathname.match(BONUS_SHEET_PATH_RE);
    if (!match || !match[1] || !BONUS_SHEET_ID_RE.test(match[1])) {
      return '';
    }
    const gidParam = parsed.searchParams.get('gid');
    const gidHashMatch = parsed.hash.match(/gid=(\d+)/);
    const safeGid =
      (gidParam && /^\d+$/.test(gidParam) ? gidParam : '') ||
      (gidHashMatch && gidHashMatch[1] ? gidHashMatch[1] : '');
    return safeGid
      ? `https://docs.google.com/spreadsheets/d/${match[1]}/edit?gid=${safeGid}#gid=${safeGid}`
      : `https://docs.google.com/spreadsheets/d/${match[1]}/edit`;
  } catch {
    return '';
  }
}

function formatDateObjIso(dt: Date): string {
  if (Number.isNaN(dt.getTime())) return '';
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function toText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return formatDateObjIso(v);
  return String(v).normalize('NFC').trim();
}

function toNumber(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (!trimmed) return 0;
    const direct = Number(trimmed);
    if (Number.isFinite(direct)) return direct;
    const normalized = trimmed.replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '');
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function normalizeStaffName(raw: string): string {
  const nfc = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!nfc) return '';
  const match = BONUS_STAFF_LIST.find(
    (s) => s.normalize('NFC').toLowerCase() === nfc.toLowerCase()
  );
  return match || nfc;
}

function parseSheetDate(val: unknown): string {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return formatDateObjIso(val);
  }
  if (typeof val === 'number' && Number.isFinite(val) && val > 25000 && val < 70000) {
    // Excel serial date (days since 1899-12-30)
    const utcMs = Math.round((val - 25569) * 86400 * 1000);
    const dt = new Date(utcMs);
    if (!Number.isNaN(dt.getTime())) {
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  const s = toText(val);
  if (!s) return '';
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  return s;
}

export function getCurrentBonusMonthIdVN(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    if (y && m) return `${y}-${m}`;
  } catch {
    // fallback
  }
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function getCurrentMonthIdLocalVN(): string {
  return getCurrentBonusMonthIdVN();
}

export function getTodayDateIdLocalVN(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback
  }
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
}

export function loadLastTiktokDriveScanDate(): string | null {
  try {
    const raw = localStorage.getItem(DAILY_TIKTOK_DRIVE_SCAN_DATE_KEY);
    return raw && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim()) ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function saveLastTiktokDriveScanDate(dateIso = getTodayDateIdLocalVN()): void {
  try {
    localStorage.setItem(DAILY_TIKTOK_DRIVE_SCAN_DATE_KEY, dateIso);
  } catch {
    // ignore storage errors
  }
}

export function shouldRunDailyTiktokDriveScan(todayIso = getTodayDateIdLocalVN()): boolean {
  return loadLastTiktokDriveScanDate() !== todayIso;
}

export function isValidBonusMonthId(monthId: string | null | undefined): monthId is string {
  return typeof monthId === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthId.trim());
}

/**
 * Extracts a YYYY-MM month identifier from ISO dates (2026-12-05),
 * HT23 invoice codes (261205-HT23-341821 -> 2026-12), or Vietnamese headers (Tháng 12/2026).
 */
export function extractMonthIdFromBonusText(raw: string): string | null {
  const s = toText(raw);
  if (!s) return null;

  // 1. ISO date: YYYY-MM-DD
  const iso = s.match(/\b(20\d{2})[-/](0[1-9]|1[0-2])[-/](0[1-9]|[12]\d|3[01])\b/);
  if (iso) return `${iso[1]}-${iso[2]}`;

  // 2. Invoice code prefix: YYMMDD- (e.g. 261205-HT23-341821)
  const inv = s.match(/^(\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?=[-_A-Z])/i);
  if (inv) {
    const year = 2000 + Number(inv[1]);
    if (year >= 2020 && year <= 2040) {
      return `${year}-${inv[2]}`;
    }
  }

  // 3. Explicit Vietnamese month header: "Tháng 12/2026", "T12/2026", "Tháng 12 - 2026"
  const vnMonth = s.match(/(?:tháng|thang|t)\s*(0?[1-9]|1[0-2])\s*[/\-.\s]\s*(20\d{2})/i);
  if (vnMonth) {
    return `${vnMonth[2]}-${vnMonth[1].padStart(2, '0')}`;
  }

  return null;
}

export function detectBonusMonthId(
  data: Pick<LiveBonusData, 'combo' | 'bill' | 'vntt' | 'voucherSn' | 'thuCuMoi'> & {
    vongKieng?: VongKiengRecord[];
  },
  extraHeaderTexts: string[] = []
): string {
  const counts = new Map<string, number>();
  const bump = (m: string | null, weight = 1) => {
    if (!m || !isValidBonusMonthId(m)) return;
    counts.set(m, (counts.get(m) || 0) + weight);
  };

  // Explicit sheet title header (if any) gets strong tie-break weight
  for (const text of extraHeaderTexts) {
    bump(extractMonthIdFromBonusText(text), 3);
  }

  for (const r of data.combo) bump(extractMonthIdFromBonusText(r.hoaDon));
  for (const r of data.bill) bump(extractMonthIdFromBonusText(r.hoaDon));
  for (const r of data.vntt) bump(extractMonthIdFromBonusText(r.hoaDon));
  if (Array.isArray(data.vongKieng)) {
    for (const r of data.vongKieng) bump(extractMonthIdFromBonusText(r.hoaDon));
  }
  for (const r of data.voucherSn) {
    bump(extractMonthIdFromBonusText(r.ngay) || extractMonthIdFromBonusText(r.soHd));
  }
  for (const r of data.thuCuMoi) bump(extractMonthIdFromBonusText(r.hoaDonDoi));

  if (counts.size === 0) {
    return getCurrentMonthIdLocalVN();
  }

  let bestMonth = '';
  let bestCount = -1;
  counts.forEach((cnt, m) => {
    if (cnt > bestCount || (cnt === bestCount && m > bestMonth)) {
      bestMonth = m;
      bestCount = cnt;
    }
  });
  return bestMonth || getCurrentMonthIdLocalVN();
}

export function loadBonusMonthOverride(): string | null {
  try {
    // Clear legacy manual period override so live Google Sheets always defaults to current month
    localStorage.removeItem(BONUS_MONTH_OVERRIDE_KEY);
  } catch {
    // ignore storage errors
  }
  return null;
}

export function saveBonusMonthOverride(_monthId: string | null): void {
  try {
    localStorage.removeItem(BONUS_MONTH_OVERRIDE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Deletes all Bonus Report archive entries (local & Firestore) strictly before `minMonthId`
 * (default: '2026-12') and updates `bonus_reports_index/ht23`.
 */
export async function pruneBonusReportsBeforeMonth(
  minMonthId: string = MIN_BONUS_MONTH_ID,
  actor?: { code?: string; name?: string }
): Promise<string[]> {
  const currentMonthId = getCurrentMonthIdLocalVN();
  // Purge local cache keys < minMonthId
  listLocalBonusMonths();

  const deletedCloudMonths: string[] = [];
  const user = auth.currentUser;
  try {
    const indexRef = doc(db, 'bonus_reports_index', BONUS_STORE_ID);
    const indexSnap = await getDoc(indexRef);
    if (!indexSnap.exists() || !Array.isArray(indexSnap.data()?.months)) {
      return deletedCloudMonths;
    }
    const cloudMonths = (indexSnap.data()!.months as unknown[]).filter(
      (m): m is string => typeof m === 'string' && isValidBonusMonthId(m)
    );
    const toRemove = cloudMonths.filter((m) => m < minMonthId);
    if (toRemove.length === 0) return deletedCloudMonths;

    for (const m of toRemove) {
      try {
        await deleteDoc(doc(db, 'bonus_reports', m));
        deletedCloudMonths.push(m);
      } catch {
        // Non-admin or doc missing; still clean index below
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
    // Offline or permission restricted; UI still hides months < minMonthId
  }
  return deletedCloudMonths;
}

export function resolveBonusMonthInfo(
  bonusData?: LiveBonusData,
  explicitMonthId?: string | null
): { monthId: string; detectedMonthId: string; source: 'auto' | 'manual' } {
  const currentMonthId = getCurrentMonthIdLocalVN();
  if (isValidBonusMonthId(explicitMonthId)) {
    return {
      monthId: explicitMonthId,
      detectedMonthId: currentMonthId,
      source: explicitMonthId === currentMonthId ? 'auto' : 'manual',
    };
  }
  if (bonusData && isValidBonusMonthId(bonusData.monthId)) {
    return {
      monthId: bonusData.monthId,
      detectedMonthId: currentMonthId,
      source: bonusData.monthId === currentMonthId ? 'auto' : 'manual',
    };
  }
  return {
    monthId: currentMonthId,
    detectedMonthId: currentMonthId,
    source: 'auto',
  };
}

async function fetchSheetGrid(sheetName: string): Promise<unknown[][]> {
  const url = `${REPORT_API_URL}?sheet=${encodeURIComponent(sheetName)}&_ts=${Date.now()}`;
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Không thể tải tab "${sheetName}" (HTTP ${res.status}).`);
  }
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Dữ liệu tab "${sheetName}" không đúng định dạng JSON.`);
  }
  if (parsed && typeof parsed === 'object' && 'error' in parsed) {
    throw new Error(String((parsed as { error: unknown }).error));
  }
  if (Array.isArray(parsed)) return parsed as unknown[][];
  if (parsed && Array.isArray((parsed as { data?: unknown[][] }).data)) {
    return (parsed as { data: unknown[][] }).data;
  }
  return [];
}

function normalizeHeaderToken(raw: unknown): string {
  return stripVietnameseAccents(toText(raw))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function findLastHeaderCol(headerRow: unknown[], keyword: string, fallback: number): number {
  let last = -1;
  const target = normalizeHeaderToken(keyword);
  for (let i = 0; i < headerRow.length; i++) {
    if (normalizeHeaderToken(headerRow[i]) === target) {
      last = i;
    }
  }
  return last >= 0 ? last : fallback;
}

function findHeaderColInRange(
  headerRow: unknown[],
  startCol: number,
  endCol: number,
  matcher: (normalized: string) => boolean,
  fallback: number
): number {
  const limit = Math.min(headerRow.length, endCol);
  for (let i = startCol; i < limit; i++) {
    if (matcher(normalizeHeaderToken(headerRow[i]))) {
      return i;
    }
  }
  return fallback;
}

function parseComboSheet(rows: unknown[][]): {
  records: ComboBonusRecord[];
  staffSummary: SheetStaffBonusSummary[];
} {
  if (!rows.length) return { records: [], staffSummary: [] };
  const header = rows[0] || [];
  // Rightmost clean table block starts at the last "Hoá đơn" column (col 28)
  const startCol = findLastHeaderCol(header, 'hoá đơn', 28);
  const summaryStartCol = header.findIndex(
    (cell, idx) =>
      idx > startCol + 5 &&
      normalizeHeaderToken(cell) === 'nhan vien' &&
      normalizeHeaderToken(header[idx + 1]) === 'thuong'
  );
  const blockEnd = summaryStartCol >= 0 ? summaryStartCol : header.length;

  const colKhachHang = findHeaderColInRange(header, startCol + 1, blockEnd, (h) => h.includes('khach hang'), startCol + 1);
  const col10k = findHeaderColInRange(header, startCol + 1, blockEnd, (h) => h === '10k' || h.includes('10k'), startCol + 2);
  const col14k = findHeaderColInRange(header, startCol + 1, blockEnd, (h) => h === '14k' || h.includes('14k'), startCol + 3);
  const col18k = findHeaderColInRange(header, startCol + 1, blockEnd, (h) => h === '18k' || h.includes('18k'), startCol + 4);
  const colCharm24k = findHeaderColInRange(header, startCol + 1, blockEnd, (h) => h.includes('24k') || h.includes('charm'), startCol + 5);
  const colSlCombo = findHeaderColInRange(header, startCol + 1, blockEnd, (h) => h.includes('sl combo') || h.includes('so luong'), startCol + 6);
  const colNhanVien = findHeaderColInRange(header, colSlCombo + 1, blockEnd, (h) => h.includes('nhan vien'), startCol + 7);

  const records: ComboBonusRecord[] = [];
  for (let rIdx = 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx] || [];
    const hoaDon = toText(r[startCol]);
    const khachHang = toText(r[colKhachHang]);
    if (!hoaDon && !khachHang) continue;
    const slCombo = toNumber(r[colSlCombo]);
    if (!hoaDon) continue;
    records.push({
      id: `cb-${rIdx}-${hoaDon}`,
      hoaDon,
      khachHang,
      sp10K: toText(r[col10k]),
      sp14K: toText(r[col14k]),
      sp18K: toText(r[col18k]),
      charm24K: toText(r[colCharm24k]),
      slCombo: slCombo || 1,
      nhanVien: normalizeStaffName(toText(r[colNhanVien])),
      thuong: (slCombo || 1) * 40000,
    });
  }

  // Sort newest invoice first (matching reference UI)
  records.sort((a, b) => b.hoaDon.localeCompare(a.hoaDon));

  const staffSummary: SheetStaffBonusSummary[] = [];
  if (summaryStartCol >= 0) {
    for (let rIdx = 1; rIdx < Math.min(rows.length, 20); rIdx++) {
      const r = rows[rIdx] || [];
      const name = normalizeStaffName(toText(r[summaryStartCol]));
      if (!name) continue;
      staffSummary.push({
        name,
        reward: Math.round(toNumber(r[summaryStartCol + 1])),
        count: toNumber(r[summaryStartCol + 2]),
      });
    }
  }

  return { records, staffSummary };
}

function parseBillSheet(rows: unknown[][]): {
  records: BillBonusRecord[];
  staffSummary: SheetStaffBonusSummary[];
} {
  if (!rows.length) return { records: [], staffSummary: [] };
  const header = rows[0] || [];
  const startCol = findLastHeaderCol(header, 'hoá đơn', 28);
  const summaryStartCol = header.findIndex(
    (cell, idx) =>
      idx > startCol + 5 &&
      normalizeHeaderToken(cell) === 'nhan vien' &&
      normalizeHeaderToken(header[idx + 1]) === 'thuong'
  );
  const blockEnd = summaryStartCol >= 0 ? summaryStartCol : header.length;

  const colMaHang = findHeaderColInRange(header, startCol + 1, blockEnd, (h) => h.includes('san pham') || h.includes('ma hang'), startCol + 2);
  const colVal15to25 = findHeaderColInRange(header, startCol + 1, blockEnd, (h) => h.includes('15') && h.includes('25'), startCol + 3);
  const colValOver25 = findHeaderColInRange(
    header,
    colVal15to25 + 1,
    blockEnd,
    (h) => h.includes('25') && !h.includes('15'),
    startCol + 5
  );
  const colNhanVien = findHeaderColInRange(header, colValOver25 + 1, blockEnd, (h) => h.includes('nhan vien'), startCol + 7);

  const records: BillBonusRecord[] = [];
  for (let rIdx = 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx] || [];
    const hoaDon = toText(r[startCol]);
    if (!hoaDon) continue;
    const val15to25 = toNumber(r[colVal15to25]);
    const valOver25 = toNumber(r[colValOver25]);
    const giaTriBill = valOver25 || val15to25;
    if (giaTriBill <= 0) continue;
    records.push({
      id: `bl-${rIdx}-${hoaDon}`,
      hoaDon,
      maHang: toText(r[colMaHang]),
      giaTriBill,
      nhanVien: normalizeStaffName(toText(r[colNhanVien])),
    });
  }

  const dedupedRecords = dedupeBillRecords(records);
  dedupedRecords.sort((a, b) => b.hoaDon.localeCompare(a.hoaDon));

  const staffSummary: SheetStaffBonusSummary[] = [];
  if (summaryStartCol >= 0) {
    for (let rIdx = 1; rIdx < Math.min(rows.length, 20); rIdx++) {
      const r = rows[rIdx] || [];
      const name = normalizeStaffName(toText(r[summaryStartCol]));
      if (!name) continue;
      staffSummary.push({
        name,
        reward: Math.round(toNumber(r[summaryStartCol + 1])),
        count: toNumber(r[summaryStartCol + 2]),
      });
    }
  }

  return { records: dedupedRecords, staffSummary };
}

interface VnttBlockLayout {
  colHoaDon: number;
  colSku: number;
  colKhachHang: number;
  vnttCols: number[];
  ttpCols: number[];
  lnCols: number[];
  colThanhTien: number;
  colNhanVien: number;
}

function resolveVnttBlockLayout(
  topRow: unknown[],
  subRow: unknown[],
  blockStart: number,
  blockEnd: number
): VnttBlockLayout {
  const maxCol = Math.max(blockEnd, blockStart + 16);
  const colHoaDon = blockStart;
  let colSku = blockStart + 1;
  let colKhachHang = blockStart + 2;
  let colThanhTien = -1;
  let colNhanVien = -1;
  let vnttStart = -1;
  let ttpStart = -1;
  let lnStart = -1;

  for (let c = blockStart + 1; c < maxCol; c++) {
    const top = normalizeHeaderToken(topRow[c]);
    const sub = normalizeHeaderToken(subRow[c]);

    if (sub === 'ma hang' || sub === 'san pham') {
      colSku = c;
    } else if (sub === 'khach hang' || sub === 'ten khach hang') {
      colKhachHang = c;
    } else if (
      colThanhTien === -1 &&
      (top.includes('thanh tien') || sub.includes('thanh tien') || top.includes('gia tri') || sub.includes('gia tri'))
    ) {
      colThanhTien = c;
    } else if (
      colNhanVien === -1 &&
      (top.includes('nhan vien') || sub.includes('nhan vien'))
    ) {
      colNhanVien = c;
    } else {
      if (vnttStart === -1 && top.includes('vntt')) {
        vnttStart = c;
      } else if (ttpStart === -1 && (top === 'ttp' || (top.includes('ttp') && !top.includes('ln')))) {
        ttpStart = c;
      } else if (lnStart === -1 && (top.includes('lnttp') || top === 'ln' || top.startsWith('ln '))) {
        lnStart = c;
      }
    }
  }

  if (colThanhTien === -1) {
    colThanhTien = colNhanVien > blockStart + 3 ? colNhanVien - 1 : blockStart + 13;
  }
  if (colNhanVien === -1) {
    colNhanVien = colThanhTien + 1;
  }

  const weightStart = Math.max(colKhachHang + 1, blockStart + 3);
  const weightEnd = colThanhTien;

  const resolvedVnttStart =
    vnttStart >= weightStart && vnttStart < weightEnd ? vnttStart : weightStart;
  const resolvedLnStart =
    lnStart >= weightStart && lnStart < weightEnd
      ? lnStart
      : Math.max(weightStart, weightEnd - 1);
  const resolvedTtpStart =
    ttpStart > resolvedVnttStart && ttpStart < resolvedLnStart
      ? ttpStart
      : Math.max(resolvedVnttStart + 1, resolvedLnStart - 4);

  const vnttCols: number[] = [];
  const ttpCols: number[] = [];
  const lnCols: number[] = [];
  for (let c = weightStart; c < weightEnd; c++) {
    if (c < resolvedTtpStart) vnttCols.push(c);
    else if (c < resolvedLnStart) ttpCols.push(c);
    else lnCols.push(c);
  }

  return {
    colHoaDon,
    colSku,
    colKhachHang,
    vnttCols,
    ttpCols,
    lnCols,
    colThanhTien,
    colNhanVien,
  };
}

function parseVnttSheet(rows: unknown[][]): VnttRecord[] {
  if (rows.length < 3) return [];
  const topHeaderRow = rows[0] || [];
  const headerRow = rows[1] || [];
  const blockStarts: number[] = [];
  for (let i = 0; i < headerRow.length; i++) {
    if (normalizeHeaderToken(headerRow[i]) === 'hoa don') {
      blockStarts.push(i);
    }
  }

  // Block 3 (index 2) contains line-item SKUs per invoice so we can combine all SKUs & categories cleanly;
  // fallback to last block if fewer blocks exist
  const lineBlockIdx = blockStarts.length >= 3 ? 2 : blockStarts.length - 1;
  const lineBlock = lineBlockIdx >= 0 ? blockStarts[lineBlockIdx] : 34;
  const lineBlockEnd =
    lineBlockIdx >= 0 && lineBlockIdx + 1 < blockStarts.length
      ? blockStarts[lineBlockIdx + 1]
      : Math.max(topHeaderRow.length, headerRow.length);
  const lineLayout = resolveVnttBlockLayout(topHeaderRow, headerRow, lineBlock, lineBlockEnd);

  const dedupBlock = blockStarts.length >= 4 ? blockStarts[3] : -1;
  const dedupBlockEnd =
    blockStarts.length >= 5
      ? blockStarts[4]
      : Math.max(topHeaderRow.length, headerRow.length);
  const dedupLayout =
    dedupBlock >= 0
      ? resolveVnttBlockLayout(topHeaderRow, headerRow, dedupBlock, dedupBlockEnd)
      : null;

  interface VnttAgg {
    hoaDon: string;
    skus: string[];
    khachHang: string;
    hasVntt: boolean;
    hasTtp: boolean;
    hasLn: boolean;
    soLuong: number;
    thanhTien: number;
    nhanVien: string;
  }

  const byInvoice = new Map<string, VnttAgg>();

  const sumCols = (row: unknown[], cols: number[]): number =>
    cols.reduce((acc, c) => acc + toNumber(row[c]), 0);

  for (let rIdx = 2; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx] || [];
    const hoaDon = toText(r[lineLayout.colHoaDon]);
    if (!hoaDon) continue;

    const sku = toText(r[lineLayout.colSku]);
    const khachHang = toText(r[lineLayout.colKhachHang]);
    const vnttQty = sumCols(r, lineLayout.vnttCols);
    const ttpQty = sumCols(r, lineLayout.ttpCols);
    const lnQty = sumCols(r, lineLayout.lnCols);
    const rowQty = vnttQty + ttpQty + lnQty;
    const thanhTien = toNumber(r[lineLayout.colThanhTien]);
    const nhanVien = normalizeStaffName(toText(r[lineLayout.colNhanVien]));

    const existing = byInvoice.get(hoaDon);
    if (!existing) {
      byInvoice.set(hoaDon, {
        hoaDon,
        skus: sku ? [sku] : [],
        khachHang,
        hasVntt: vnttQty > 0,
        hasTtp: ttpQty > 0,
        hasLn: lnQty > 0,
        soLuong: rowQty,
        thanhTien,
        nhanVien,
      });
    } else {
      if (sku && !existing.skus.includes(sku)) {
        existing.skus.push(sku);
      }
      if (!existing.khachHang && khachHang) existing.khachHang = khachHang;
      if (!existing.nhanVien && nhanVien) existing.nhanVien = nhanVien;
      if (thanhTien > existing.thanhTien) existing.thanhTien = thanhTien;
      existing.hasVntt = existing.hasVntt || vnttQty > 0;
      existing.hasTtp = existing.hasTtp || ttpQty > 0;
      existing.hasLn = existing.hasLn || lnQty > 0;
      existing.soLuong += rowQty;
    }
  }

  // Fallback / reconcile with dedup block if lineBlock missed any invoice or category flags
  if (dedupLayout) {
    for (let rIdx = 2; rIdx < rows.length; rIdx++) {
      const r = rows[rIdx] || [];
      const hoaDon = toText(r[dedupLayout.colHoaDon]);
      if (!hoaDon) continue;
      const sku = toText(r[dedupLayout.colSku]);
      const khachHang = toText(r[dedupLayout.colKhachHang]);
      const vnttQty = sumCols(r, dedupLayout.vnttCols);
      const ttpQty = sumCols(r, dedupLayout.ttpCols);
      const lnQty = sumCols(r, dedupLayout.lnCols);
      const thanhTien = toNumber(r[dedupLayout.colThanhTien]);
      const nhanVien = normalizeStaffName(toText(r[dedupLayout.colNhanVien]));

      const existing = byInvoice.get(hoaDon);
      if (!existing) {
        byInvoice.set(hoaDon, {
          hoaDon,
          skus: sku ? [sku] : [],
          khachHang,
          hasVntt: vnttQty > 0,
          hasTtp: ttpQty > 0,
          hasLn: lnQty > 0,
          soLuong: vnttQty + ttpQty + lnQty || 1,
          thanhTien,
          nhanVien,
        });
      } else {
        if (!existing.nhanVien && nhanVien) existing.nhanVien = nhanVien;
        if (thanhTien > existing.thanhTien) existing.thanhTien = thanhTien;
        existing.hasVntt = existing.hasVntt || vnttQty > 0;
        existing.hasTtp = existing.hasTtp || ttpQty > 0;
        existing.hasLn = existing.hasLn || lnQty > 0;
      }
    }
  }

  const records: VnttRecord[] = Array.from(byInvoice.values()).map((agg, idx) => {
    const phanLoai: VnttCategory[] = [];
    if (agg.hasTtp) phanLoai.push('TTP');
    if (agg.hasVntt) phanLoai.push('VNTT');
    if (agg.hasLn) phanLoai.push('LN');
    if (phanLoai.length === 0) phanLoai.push('VNTT');

    return {
      id: `vn-${idx}-${agg.hoaDon}`,
      hoaDon: agg.hoaDon,
      maHang: agg.skus.join(', '),
      khachHang: agg.khachHang,
      phanLoai,
      soLuong: agg.soLuong || 1,
      thanhTien: agg.thanhTien,
      nhanVien: agg.nhanVien,
    };
  });

  records.sort((a, b) => b.hoaDon.localeCompare(a.hoaDon));
  return records;
}

function parseKpiSheet(rows: unknown[][]): {
  staffNames: string[];
  kpiRows: LiveKpiSheetRow[];
} {
  if (rows.length < 2) {
    return { staffNames: [...BONUS_KPI_SHORT_STAFF], kpiRows: [] };
  }
  const headerIdx = rows.findIndex((r) => toText(r[0]).toUpperCase() === 'STT');
  const hIdx = headerIdx >= 0 ? headerIdx : 1;
  const header = rows[hIdx] || [];
  const staffNames: string[] = [];
  for (let c = 2; c <= 6; c++) {
    staffNames.push(toText(header[c]) || BONUS_KPI_SHORT_STAFF[c - 2]);
  }

  const kpiRows: LiveKpiSheetRow[] = [];
  let inTikTokSection = false;
  let tiktokVideoNum = 0;

  for (let rIdx = hIdx + 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx] || [];
    const stt = toText(r[0]);
    const label = toText(r[1]);
    const values = [2, 3, 4, 5, 6].map((c) => toText(r[c]));
    const links = [8, 9, 10, 11, 12].map((c) => toText(r[c]));
    const nonEmptyLinks = links.filter((l) => /^https?:\/\//i.test(l));

    if (label.toUpperCase().includes('VIDEO TIKTOK')) {
      // Ignore accidental duplicate rows appended after section 3 already exists
      if (tiktokVideoNum > 0) {
        continue;
      }
      inTikTokSection = true;
      // Visual header row only (no input boxes on this row)
      kpiRows.push({
        rowIndex: rIdx + 1,
        stt: stt || '3',
        label,
        type: 'section_header',
        values: ['', '', '', '', ''],
        links: ['', '', '', '', ''],
      });
      // Row 5 on Google Sheets is the 1st of the 5 Video TikTok cells (C5:G5)
      tiktokVideoNum = 1;
      kpiRows.push({
        rowIndex: rIdx + 1,
        stt: '—',
        label: `Link video ${tiktokVideoNum}`,
        type: 'input',
        values,
        links,
        sheetStt: stt || '3',
        sheetLabel: label,
      });
      continue;
    }

    if (!stt && !label) {
      if (inTikTokSection && tiktokVideoNum < 5) {
        tiktokVideoNum += 1;
        kpiRows.push({
          rowIndex: rIdx + 1,
          stt: '—',
          label: `Link video ${tiktokVideoNum}`,
          type: 'input',
          values,
          links,
          sheetStt: '',
          sheetLabel: '',
        });
      }
      continue;
    }

    inTikTokSection = false;

    if (
      label.toUpperCase().includes('LIVESTREAM') ||
      (nonEmptyLinks.length === 1 && values.filter(Boolean).length === 1)
    ) {
      kpiRows.push({
        rowIndex: rIdx + 1,
        stt,
        label,
        type: 'single_link',
        values,
        links,
      });
    } else if (nonEmptyLinks.length > 0) {
      kpiRows.push({
        rowIndex: rIdx + 1,
        stt,
        label,
        type: 'drive_per_staff',
        values,
        links,
      });
    } else {
      kpiRows.push({
        rowIndex: rIdx + 1,
        stt: stt || '—',
        label: label || `Link video ${tiktokVideoNum + 1}`,
        type: 'input',
        values,
        links,
      });
    }
  }

  // Ensure exactly 5 Link video rows exist under the TikTok section header
  const tiktokSectionIdx = kpiRows.findIndex((k) => k.type === 'section_header');
  if (tiktokSectionIdx >= 0) {
    let existingInputs = 0;
    for (let i = tiktokSectionIdx + 1; i < kpiRows.length; i++) {
      if (kpiRows[i].type === 'input') existingInputs++;
      else break;
    }
    const missing = Math.max(0, 5 - existingInputs);
    for (let m = 0; m < missing; m++) {
      const videoNum = existingInputs + m + 1;
      kpiRows.splice(tiktokSectionIdx + 1 + existingInputs + m, 0, {
        rowIndex: kpiRows[tiktokSectionIdx].rowIndex + existingInputs + m,
        stt: '—',
        label: `Link video ${videoNum}`,
        type: 'input',
        values: ['', '', '', '', ''],
        links: ['', '', '', '', ''],
        sheetStt: '',
        sheetLabel: '',
      });
    }
  }

  return { staffNames, kpiRows };
}

/**
 * Counts actual non-empty Video TikTok posts per staff member from BÁO CÁO KPI rows.
 * Prevents off-by-one sheet COUNTA formulas (e.g. accidentally counting "LIVESTREAM") from showing 1 when empty.
 */
export function computeTikTokPostCountsByStaff(
  bonusData: LiveBonusData | undefined,
  targetShortNames: string[]
): number[] {
  const countLen = targetShortNames.length || BONUS_KPI_SHORT_STAFF.length;
  const result = new Array<number>(countLen).fill(0);
  if (!bonusData || !Array.isArray(bonusData.kpiRows) || bonusData.kpiRows.length === 0) {
    return result;
  }

  const tiktokRows = bonusData.kpiRows.filter((r) => r.type === 'input');
  const kpiStaffNorm = (
    bonusData.kpiStaffNames.length > 0 ? bonusData.kpiStaffNames : [...BONUS_KPI_SHORT_STAFF]
  ).map((s) => s.normalize('NFC').trim().toLowerCase());

  for (let i = 0; i < countLen; i++) {
    const targetName = (targetShortNames[i] || '').normalize('NFC').trim().toLowerCase();
    const matchedIdx = targetName ? kpiStaffNorm.indexOf(targetName) : -1;
    const colIdx = matchedIdx >= 0 ? matchedIdx : i;

    let count = 0;
    for (const row of tiktokRows) {
      const val = (row.values[colIdx] || '').trim();
      if (val && val.toUpperCase() !== 'LIVESTREAM') {
        count += 1;
      }
    }
    result[i] = count;
  }

  return result;
}

/**
 * Returns live Video TikTok post counts ONLY when the Bonus Report's active month
 * matches the target Summary Report month (YYYY-MM). Returns null for other months
 * so past/future months display their own stored KPI counts instead of leaking another month's data.
 */
export function computeTikTokPostCountsForMonth(
  bonusData: LiveBonusData | undefined,
  targetShortNames: string[],
  targetMonthId: string,
  bonusMonthOverride?: string | null
): number[] | null {
  if (!bonusData || !isValidBonusMonthId(targetMonthId)) return null;
  const { monthId: bonusMonthId } = resolveBonusMonthInfo(bonusData, bonusMonthOverride);
  if (bonusMonthId !== targetMonthId) {
    return null;
  }
  return computeTikTokPostCountsByStaff(bonusData, targetShortNames);
}

function stripStaffCodeSuffix(rawStaff: string): string {
  return rawStaff
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .replace(/\s*[-–]\s*[A-Z]{2,5}\d+\s*$/i, '')
    .trim();
}

function matchKpiStaffIndex(rawStaff: string, targetShortNames: string[], countLen: number): number {
  const cleaned = stripStaffCodeSuffix(rawStaff);
  if (!cleaned) return -1;
  for (let i = 0; i < countLen; i++) {
    const candidate = (targetShortNames[i] || '').trim() || BONUS_KPI_SHORT_STAFF[i] || '';
    if (!candidate) continue;
    if (matchesStaffDisplayName(cleaned, candidate)) {
      return i;
    }
  }
  return -1;
}

export function isThuCuMoiKpiTitle(title?: string | null): boolean {
  const norm = stripVietnameseAccents(title || '');
  return /\bthu\s*cu(?:\s*[-–/]\s*|\s+)(?:doi\s*)?moi\b/i.test(norm);
}

export function isBill15mKpiTitle(title?: string | null, targetDesc?: string | null): boolean {
  const normTitle = stripVietnameseAccents(title || '').toLowerCase();
  if (/\bgia\s*tri\s*bill\b/.test(normTitle)) return true;
  if (
    /\bbill\b/.test(normTitle) &&
    /(?:>=?|tu|tren)\s*15\b|\b15\s*(?:tr|trieu|m)\b/.test(normTitle)
  ) {
    return true;
  }
  const normTarget = stripVietnameseAccents(targetDesc || '').toLowerCase();
  if (/\bbill\b/.test(normTitle) && /\b15\s*(?:tr|trieu|m)\b/.test(normTarget)) {
    return true;
  }
  return false;
}

export function dedupeBillRecords(records: BillBonusRecord[]): BillBonusRecord[] {
  const byInvoice = new Map<string, BillBonusRecord>();
  const noInvoice: BillBonusRecord[] = [];

  for (const r of records) {
    const key = (r.hoaDon || '').trim().toLowerCase();
    if (!key) {
      noInvoice.push(r);
      continue;
    }
    const existing = byInvoice.get(key);
    if (!existing) {
      byInvoice.set(key, r);
    } else {
      const mergedMaHang =
        (r.maHang || '').length > (existing.maHang || '').length ? r.maHang : existing.maHang;
      const mergedVal = Math.max(existing.giaTriBill || 0, r.giaTriBill || 0);
      byInvoice.set(key, {
        ...existing,
        maHang: mergedMaHang,
        giaTriBill: mergedVal,
        nhanVien: existing.nhanVien || r.nhanVien,
      });
    }
  }

  return [...byInvoice.values(), ...noInvoice];
}

export function computeVoucherSnCountsByStaff(
  bonusData: LiveBonusData | undefined,
  targetShortNames: string[]
): number[] {
  const countLen = targetShortNames.length || BONUS_KPI_SHORT_STAFF.length;
  const result = new Array<number>(countLen).fill(0);
  if (!bonusData || !Array.isArray(bonusData.voucherSn)) return result;

  for (const r of bonusData.voucherSn) {
    const idx = matchKpiStaffIndex((r.nhanVien || '').trim(), targetShortNames, countLen);
    if (idx >= 0) {
      result[idx] += 1;
    }
  }
  return result;
}

export function computeVoucherSnCountsForMonth(
  bonusData: LiveBonusData | undefined,
  targetShortNames: string[],
  targetMonthId: string,
  bonusMonthOverride?: string | null
): number[] | null {
  if (!bonusData || !isValidBonusMonthId(targetMonthId)) return null;
  const { monthId: bonusMonthId } = resolveBonusMonthInfo(bonusData, bonusMonthOverride);
  if (bonusMonthId !== targetMonthId) return null;
  return computeVoucherSnCountsByStaff(bonusData, targetShortNames);
}

export function computeThuCuMoiCountsByStaff(
  bonusData: LiveBonusData | undefined,
  targetShortNames: string[]
): number[] {
  const countLen = targetShortNames.length || BONUS_KPI_SHORT_STAFF.length;
  const result = new Array<number>(countLen).fill(0);
  if (!bonusData || !Array.isArray(bonusData.thuCuMoi)) return result;

  for (const r of bonusData.thuCuMoi) {
    const idx = matchKpiStaffIndex((r.nhanVien || '').trim(), targetShortNames, countLen);
    if (idx >= 0) {
      result[idx] += 1;
    }
  }
  return result;
}

export function computeThuCuMoiCountsForMonth(
  bonusData: LiveBonusData | undefined,
  targetShortNames: string[],
  targetMonthId: string,
  bonusMonthOverride?: string | null
): number[] | null {
  if (!bonusData || !isValidBonusMonthId(targetMonthId)) return null;
  const { monthId: bonusMonthId } = resolveBonusMonthInfo(bonusData, bonusMonthOverride);
  if (bonusMonthId !== targetMonthId) return null;
  return computeThuCuMoiCountsByStaff(bonusData, targetShortNames);
}

export function computeVongKiengCountsByStaff(
  bonusData: LiveBonusData | undefined,
  targetShortNames: string[]
): number[] {
  const countLen = targetShortNames.length || BONUS_KPI_SHORT_STAFF.length;
  const result = new Array<number>(countLen).fill(0);
  if (!bonusData || !Array.isArray(bonusData.vongKieng)) return result;

  for (const r of dedupeVongKiengRecords(bonusData.vongKieng)) {
    const idx = matchKpiStaffIndex((r.nhanVien || '').trim(), targetShortNames, countLen);
    if (idx >= 0) {
      result[idx] += 1;
    }
  }
  return result;
}

export function computeVongKiengCountsForMonth(
  bonusData: LiveBonusData | undefined,
  targetShortNames: string[],
  targetMonthId: string,
  bonusMonthOverride?: string | null
): number[] | null {
  if (!bonusData || !isValidBonusMonthId(targetMonthId)) return null;
  const { monthId: bonusMonthId } = resolveBonusMonthInfo(bonusData, bonusMonthOverride);
  if (bonusMonthId !== targetMonthId) return null;
  return computeVongKiengCountsByStaff(bonusData, targetShortNames);
}

export function computeComboCountsByStaff(
  bonusData: LiveBonusData | undefined,
  targetShortNames: string[]
): number[] {
  const countLen = targetShortNames.length || BONUS_KPI_SHORT_STAFF.length;
  const result = new Array<number>(countLen).fill(0);
  if (!bonusData || !Array.isArray(bonusData.combo)) return result;

  for (const r of bonusData.combo) {
    const idx = matchKpiStaffIndex((r.nhanVien || '').trim(), targetShortNames, countLen);
    if (idx >= 0) {
      result[idx] += r.slCombo || 1;
    }
  }
  return result;
}

export function computeComboCountsForMonth(
  bonusData: LiveBonusData | undefined,
  targetShortNames: string[],
  targetMonthId: string,
  bonusMonthOverride?: string | null
): number[] | null {
  if (!bonusData || !isValidBonusMonthId(targetMonthId)) return null;
  const { monthId: bonusMonthId } = resolveBonusMonthInfo(bonusData, bonusMonthOverride);
  if (bonusMonthId !== targetMonthId) return null;
  return computeComboCountsByStaff(bonusData, targetShortNames);
}

export function computeBill15mCountsByStaff(
  bonusData: LiveBonusData | undefined,
  targetShortNames: string[]
): number[] {
  const countLen = targetShortNames.length || BONUS_KPI_SHORT_STAFF.length;
  const result = new Array<number>(countLen).fill(0);
  if (!bonusData || !Array.isArray(bonusData.bill)) return result;

  for (const r of dedupeBillRecords(bonusData.bill)) {
    if ((r.giaTriBill || 0) < 15_000_000) continue;
    const idx = matchKpiStaffIndex((r.nhanVien || '').trim(), targetShortNames, countLen);
    if (idx >= 0) {
      result[idx] += 1;
    }
  }
  return result;
}

export function computeBill15mCountsForMonth(
  bonusData: LiveBonusData | undefined,
  targetShortNames: string[],
  targetMonthId: string,
  bonusMonthOverride?: string | null
): number[] | null {
  if (!bonusData || !isValidBonusMonthId(targetMonthId)) return null;
  const { monthId: bonusMonthId } = resolveBonusMonthInfo(bonusData, bonusMonthOverride);
  if (bonusMonthId !== targetMonthId) return null;
  return computeBill15mCountsByStaff(bonusData, targetShortNames);
}

export function computeBonusKpiCountsForRowTitleInMonth(
  rowTitle: string,
  bonusData: LiveBonusData | undefined,
  targetShortNames: string[],
  targetMonthId: string,
  bonusMonthOverride?: string | null,
  rowTargetDesc?: string | null
): number[] | null {
  if (/bài\s*đăng\s*tiktok|video\s*tiktok/i.test(rowTitle)) {
    return computeTikTokPostCountsForMonth(bonusData, targetShortNames, targetMonthId, bonusMonthOverride);
  }
  if (/voucher\s*sinh\s*nhật/i.test(rowTitle)) {
    return computeVoucherSnCountsForMonth(bonusData, targetShortNames, targetMonthId, bonusMonthOverride);
  }
  if (isThuCuMoiKpiTitle(rowTitle)) {
    return computeThuCuMoiCountsForMonth(bonusData, targetShortNames, targetMonthId, bonusMonthOverride);
  }
  if (/vòng|kiềng/i.test(rowTitle)) {
    return computeVongKiengCountsForMonth(bonusData, targetShortNames, targetMonthId, bonusMonthOverride);
  }
  if (/combo/i.test(rowTitle)) {
    return computeComboCountsForMonth(bonusData, targetShortNames, targetMonthId, bonusMonthOverride);
  }
  if (isBill15mKpiTitle(rowTitle, rowTargetDesc)) {
    return computeBill15mCountsForMonth(bonusData, targetShortNames, targetMonthId, bonusMonthOverride);
  }
  return null;
}

function parseVoucherSnSheet(rows: unknown[][]): {
  records: VoucherSnRecord[];
  staffOptions: string[];
} {
  const records: VoucherSnRecord[] = [];
  const staffSet = new Set<string>();

  for (let rIdx = 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx] || [];
    const optStaff = normalizeStaffName(toText(r[8]));
    if (optStaff) staffSet.add(optStaff);

    const soHd = toText(r[2]);
    const tenKh = toText(r[3]);
    if (!soHd && !tenKh) continue;

    const nv = normalizeStaffName(toText(r[6]) || toText(r[7]));
    if (nv) staffSet.add(nv);

    records.push({
      id: `vsn-${rIdx + 1}-${soHd || tenKh}`,
      rowNumber: rIdx + 1,
      cuaHang: toText(r[0]) || 'HT23',
      ngay: parseSheetDate(r[1]),
      soHd,
      tenKh,
      sanPham: toText(r[4]),
      thanhTien: toNumber(r[5]),
      nhanVien: nv,
    });
  }

  records.sort((a, b) => b.soHd.localeCompare(a.soHd));

  const staffOptions =
    staffSet.size > 0
      ? Array.from(staffSet)
      : ['Lê Nguyễn Khả Nhi', 'Võ Hồng Thu', 'Nguyễn Thị Hà Trang'];

  return { records, staffOptions };
}

function parseThuCuMoiSheet(rows: unknown[][]): {
  records: ThuCuMoiRecord[];
  staffOptions: string[];
} {
  const records: ThuCuMoiRecord[] = [];
  const staffSet = new Set<string>();

  for (let rIdx = 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx] || [];
    const optStaff = normalizeStaffName(toText(r[7]));
    if (optStaff) staffSet.add(optStaff);

    const hoaDonDoi = toText(r[1]);
    const khachHang = toText(r[2]);
    if (!hoaDonDoi && !khachHang) continue;

    const nv = normalizeStaffName(toText(r[5]) || toText(r[6]));
    if (nv) staffSet.add(nv);

    records.push({
      id: `tcm-${rIdx + 1}-${hoaDonDoi || khachHang}`,
      rowNumber: rIdx + 1,
      cuaHang: toText(r[0]) || 'HT23',
      hoaDonDoi,
      khachHang,
      sanPhamMoi: toText(r[3]),
      thanhTien: toNumber(r[4]),
      nhanVien: nv,
    });
  }

  records.sort((a, b) => b.hoaDonDoi.localeCompare(a.hoaDonDoi));

  const staffOptions =
    staffSet.size > 0
      ? Array.from(staffSet)
      : ['Nguyễn Thị Trúc Vy', 'Lê Nguyễn Khả Nhi', 'Võ Hồng Thu', 'Nguyễn Thị Hà Trang'];

  return { records, staffOptions };
}

export function parseKpiTiktokSheet(rows: unknown[][]): KpiTiktokRecord[] {
  if (!rows || rows.length < 2) return [];
  const headerRow = (rows[0] || []).map((c) => toText(c).toLowerCase());

  const findCol = (keywords: string[], fallback: number): number => {
    const idx = headerRow.findIndex((h) => keywords.some((kw) => h.includes(kw)));
    return idx >= 0 ? idx : fallback;
  };

  const colHoaDon = findCol(['hoá đơn', 'hoa don', 'số hđ', 'so hd'], 0);
  const colKhachHang = findCol(['khách hàng', 'khach hang', 'tên kh'], 1);
  const colSanPham = findCol(['sản phẩm', 'san pham', 'mã hàng'], 2);
  const colThanhTien = findCol(['thành tiền', 'thanh tien', 'giá trị'], 3);
  const colFile = findCol(['file', 'đính kèm', 'dinh kem'], 4);
  const colNhanVien = findCol(['nhân viên', 'nhan vien'], 5);
  const colCuaHang = findCol(['cửa hàng', 'cua hang'], 6);

  const records: KpiTiktokRecord[] = [];
  for (let rIdx = 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx] || [];
    const hoaDon = toText(r[colHoaDon]);
    if (!hoaDon) continue;
    const nhanVien = normalizeStaffName(toText(r[colNhanVien]));
    if (isExcludedFromReportsStaff(undefined, nhanVien)) continue;
    records.push({
      id: `ktt-${rIdx + 1}-${hoaDon}`,
      hoaDon,
      khachHang: toText(r[colKhachHang]),
      sanPham: toText(r[colSanPham]),
      thanhTien: Math.round(parseBillValue(r[colThanhTien])),
      fileDinhKem: toText(r[colFile]),
      nhanVien,
      cuaHang: toText(r[colCuaHang]),
    });
  }

  return records;
}

function getPreferredKpiTiktokSheetNames(): string[] {
  const candidates: string[] = [];
  try {
    const remembered = localStorage.getItem(KPI_TIKTOK_SHEET_CACHE_KEY);
    if (remembered && remembered.trim()) {
      candidates.push(remembered.trim());
    }
  } catch {
    // ignore storage errors
  }
  for (const name of KPI_TIKTOK_SHEET_CANDIDATES) {
    if (!candidates.includes(name)) candidates.push(name);
  }
  return candidates;
}

export async function fetchKpiTiktokSheet(): Promise<{
  records: KpiTiktokRecord[];
  sheetName: string;
}> {
  const candidates = getPreferredKpiTiktokSheetNames();
  let lastError: unknown = null;

  for (const sheetName of candidates) {
    try {
      const rows = await fetchSheetGrid(sheetName);
      try {
        localStorage.setItem(KPI_TIKTOK_SHEET_CACHE_KEY, sheetName);
      } catch {
        // ignore storage errors
      }
      return {
        records: parseKpiTiktokSheet(rows),
        sheetName,
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Không thể tải tab sheet "KPI tiktok".');
}

async function fetchKpiTiktokSheetSafe(): Promise<{
  records: KpiTiktokRecord[];
  sheetName: string;
}> {
  try {
    return await fetchKpiTiktokSheet();
  } catch {
    return {
      records: [],
      sheetName: getPreferredKpiTiktokSheetNames()[0] || BONUS_SHEET_NAMES.kpiTiktok,
    };
  }
}

function parseBillValue(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.round(raw) : 0;
  }
  if (typeof raw !== 'string') return 0;
  const trimmed = raw.trim();
  if (!trimmed) return 0;

  // Handle English thousands format like "42,512,000" without spaces
  if (/^-?\d{1,3}(,\d{3})+$/.test(trimmed)) {
    return Math.round(Number(trimmed.replace(/,/g, '')) || 0);
  }

  // Handle TEXTJOIN comma/semicolon/newline-separated item amounts such as "14136000, 7120000, 7120000"
  const rawParts = trimmed.split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean);
  const looksLikeJoinedList =
    rawParts.length >= 2 &&
    (/[;\n]|,\s+/.test(trimmed) ||
      rawParts.slice(1).some((p) => p.replace(/\D/g, '').length >= 4));

  if (looksLikeJoinedList) {
    const sum = rawParts.reduce((acc, part) => acc + Math.round(toNumber(part)), 0);
    return Number.isFinite(sum) ? sum : 0;
  }

  return Math.round(toNumber(trimmed));
}

function countProductTokens(sanPham: string): number {
  return sanPham
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean).length;
}

export function dedupeVongKiengRecords(records: VongKiengRecord[]): VongKiengRecord[] {
  if (!Array.isArray(records) || records.length <= 1) return Array.isArray(records) ? records : [];

  const result: VongKiengRecord[] = [];
  const indexByInvoice = new Map<string, number>();

  for (const rec of records) {
    const invoiceKey = (rec.hoaDon || '').trim().toUpperCase();
    if (!invoiceKey) {
      result.push(rec);
      continue;
    }

    const existingIdx = indexByInvoice.get(invoiceKey);
    if (existingIdx === undefined) {
      indexByInvoice.set(invoiceKey, result.length);
      result.push({ ...rec });
      continue;
    }

    const prev = result[existingIdx];
    const prevCount = countProductTokens(prev.sanPham || '');
    const nextCount = countProductTokens(rec.sanPham || '');
    const bestSanPham =
      nextCount > prevCount ||
      (nextCount === prevCount && (rec.sanPham || '').length > (prev.sanPham || '').length)
        ? rec.sanPham
        : prev.sanPham;

    result[existingIdx] = {
      ...prev,
      khachHang: prev.khachHang || rec.khachHang,
      sanPham: bestSanPham,
      giaTriBill: Math.max(prev.giaTriBill || 0, rec.giaTriBill || 0),
      nhanVien: prev.nhanVien || rec.nhanVien,
    };
  }

  return result;
}

export function parseVongKiengSheet(rows: unknown[][]): VongKiengRecord[] {
  if (!rows || rows.length < 2) return [];

  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(rows.length, 5); i++) {
    const r = (rows[i] || []).map((c) => toText(c).toLowerCase());
    if (
      r.some((c) => c.includes('hoá đơn') || c.includes('hoa don')) &&
      r.some(
        (c) =>
          c.includes('khách hàng') ||
          c.includes('khach hang') ||
          c.includes('sản phẩm') ||
          c.includes('san pham')
      )
    ) {
      headerRowIdx = i;
      break;
    }
  }

  const headerRow = (rows[headerRowIdx] || []).map((c) => toText(c).toLowerCase());
  const findCol = (keywords: string[], fallback: number): number => {
    const idx = headerRow.findIndex((h) => keywords.some((kw) => h.includes(kw)));
    return idx >= 0 ? idx : fallback;
  };

  const colHoaDon = findCol(['hoá đơn', 'hoa don', 'số hđ', 'so hd'], 0);
  const colKhachHang = findCol(['khách hàng', 'khach hang', 'tên kh'], 1);
  const colSanPham = findCol(['sản phẩm', 'san pham', 'mã hàng'], 2);
  const colGiaTriBill = findCol(['giá trị bill', 'gia tri bill', 'thành tiền', 'thanh tien', 'giá trị'], 3);
  const colNhanVien = findCol(['nhân viên', 'nhan vien'], 4);

  const records: VongKiengRecord[] = [];
  for (let rIdx = headerRowIdx + 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx] || [];
    const hoaDon = toText(r[colHoaDon]);
    const khachHang = toText(r[colKhachHang]);
    const sanPham = toText(r[colSanPham]);
    const rawBill = r[colGiaTriBill];
    const giaTriBill = parseBillValue(rawBill);
    const nhanVien = normalizeStaffName(toText(r[colNhanVien]));
    if (isExcludedFromReportsStaff(undefined, nhanVien)) continue;

    // Skip empty rows (such as row 2 under vertically merged A1:A2..E1:E2 headers) or repeated header rows
    if (!hoaDon && !khachHang && !sanPham && giaTriBill === 0) continue;
    const lowerHd = hoaDon.toLowerCase();
    if (
      lowerHd === 'hoá đơn' ||
      lowerHd === 'hoa don' ||
      lowerHd === 'tổng' ||
      lowerHd === 'tong' ||
      lowerHd.startsWith('tổng cộng')
    ) {
      continue;
    }

    records.push({
      id: `vk-${rIdx + 1}-${hoaDon || khachHang || sanPham}`,
      rowNumber: rIdx + 1,
      hoaDon,
      khachHang,
      sanPham,
      giaTriBill,
      nhanVien,
    });
  }

  return dedupeVongKiengRecords(records);
}

function getPreferredVongKiengSheetNames(): string[] {
  const candidates: string[] = [];
  try {
    const remembered = localStorage.getItem(VONG_KIENG_SHEET_CACHE_KEY);
    if (remembered && remembered.trim()) {
      candidates.push(remembered.trim());
    }
  } catch {
    // ignore storage errors
  }
  for (const name of VONG_KIENG_SHEET_CANDIDATES) {
    if (!candidates.includes(name)) candidates.push(name);
  }
  return candidates;
}

export async function fetchVongKiengSheet(): Promise<{
  records: VongKiengRecord[];
  sheetName: string;
}> {
  const candidates = getPreferredVongKiengSheetNames();
  let lastError: unknown = null;

  for (const sheetName of candidates) {
    try {
      const rows = await fetchSheetGrid(sheetName);
      try {
        localStorage.setItem(VONG_KIENG_SHEET_CACHE_KEY, sheetName);
      } catch {
        // ignore storage errors
      }
      return {
        records: parseVongKiengSheet(rows),
        sheetName,
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Không thể tải tab sheet "VÒNG/KIỀNG".');
}

async function fetchVongKiengSheetSafe(): Promise<{
  records: VongKiengRecord[];
  sheetName: string;
}> {
  try {
    return await fetchVongKiengSheet();
  } catch {
    return {
      records: [],
      sheetName: getPreferredVongKiengSheetNames()[0] || BONUS_SHEET_NAMES.vongKieng,
    };
  }
}

export async function fetchAllBonusSheets(): Promise<LiveBonusData> {
  const [
    comboRows,
    billRows,
    vnttRows,
    voucherRows,
    thuCuRows,
    kpiTiktokRes,
    vongKiengRes,
  ] = await Promise.all([
    fetchSheetGrid(BONUS_SHEET_NAMES.combo),
    fetchSheetGrid(BONUS_SHEET_NAMES.bill),
    fetchSheetGrid(BONUS_SHEET_NAMES.vntt),
    fetchSheetGrid(BONUS_SHEET_NAMES.voucherSn),
    fetchSheetGrid(BONUS_SHEET_NAMES.thuCuMoi),
    fetchKpiTiktokSheetSafe(),
    fetchVongKiengSheetSafe(),
  ]);

  const comboParsed = parseComboSheet(comboRows);
  const billParsed = parseBillSheet(billRows);
  const vnttParsed = parseVnttSheet(vnttRows);
  const voucherParsed = parseVoucherSnSheet(voucherRows);
  const thuCuParsed = parseThuCuMoiSheet(thuCuRows);

  // Live Google Sheets always belongs to the current Vietnam calendar month (aligned with Summary Report)
  // BC KPI is stored independently on Firestore (no longer linked to Google Sheets)
  const currentMonthId = getCurrentMonthIdLocalVN();
  const cachedKpi = loadCachedBonusKpiForMonth(currentMonthId) || buildDefaultCloudKpiData();

  return sanitizeBonusDataForReports({
    combo: comboParsed.records,
    comboStaffSummary: comboParsed.staffSummary,
    bill: billParsed.records,
    billStaffSummary: billParsed.staffSummary,
    vntt: vnttParsed,
    kpiStaffNames: cachedKpi.kpiStaffNames,
    kpiRows: cachedKpi.kpiRows,
    kpiTiktok: kpiTiktokRes.records,
    kpiTiktokSheetName: kpiTiktokRes.sheetName,
    vongKieng: vongKiengRes.records,
    vongKiengSheetName: vongKiengRes.sheetName,
    voucherSn: voucherParsed.records,
    voucherStaffOptions: voucherParsed.staffOptions,
    thuCuMoi: thuCuParsed.records,
    thuCuStaffOptions: thuCuParsed.staffOptions,
    monthId: currentMonthId,
    lastSyncedAt: new Date().toISOString(),
  });
}

function normalizeBonusSheetTabKey(name: string): string {
  return stripVietnameseAccents(String(name || ''))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export async function fetchAllBonusSheetsForMonth(
  targetMonthId: string,
  options?: {
    googleSheetUrl?: string;
    forceRefresh?: boolean;
  }
): Promise<LiveBonusData> {
  const safeMonthId = isAllowedBonusMonthId(targetMonthId)
    ? targetMonthId
    : getCurrentMonthIdLocalVN();
  const safeUrl = sanitizeBonusGoogleSheetUrl(options?.googleSheetUrl);

  if (!safeUrl) {
    const live = await fetchAllBonusSheets();
    const cachedKpi = loadCachedBonusKpiForMonth(safeMonthId) || buildDefaultCloudKpiData();
    return sanitizeBonusDataForReports({
      ...live,
      monthId: safeMonthId,
      googleSheetUrl: '',
      sheetSyncPaused: false,
      kpiStaffNames: cachedKpi.kpiStaffNames,
      kpiRows: cachedKpi.kpiRows,
    });
  }

  const params = new URLSearchParams();
  params.set('url', safeUrl);
  if (options?.forceRefresh) params.set('refresh', '1');

  const res = await fetch(`/api/shift-close/google-sheet?${params.toString()}`, {
    cache: 'no-store',
  });
  const payload = (await res.json().catch(() => null)) as {
    ok?: boolean;
    xlsxBase64?: string;
    fetchedAtIso?: string;
    error?: string;
  } | null;

  if (!res.ok || !payload?.ok || !payload.xlsxBase64) {
    throw new Error(
      payload?.error || 'Không thể tải Báo cáo thưởng từ link Google Sheet đã nhập.'
    );
  }

  const XLSX = await import('xlsx');
  const wb = XLSX.read(payload.xlsxBase64, { type: 'base64', cellDates: true });

  const findSheetRows = (candidates: readonly string[]): { rows: unknown[][]; sheetName: string | null } => {
    const names = wb.SheetNames || [];
    for (const candidate of candidates) {
      const exact = names.find((n) => n.trim().toLowerCase() === candidate.trim().toLowerCase());
      if (exact && wb.Sheets[exact]) {
        const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[exact], {
          header: 1,
          raw: true,
          defval: '',
        });
        return { rows, sheetName: exact };
      }
    }
    const candidateKeys = candidates.map(normalizeBonusSheetTabKey);
    for (const name of names) {
      const key = normalizeBonusSheetTabKey(name);
      if (candidateKeys.includes(key) && wb.Sheets[name]) {
        const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], {
          header: 1,
          raw: true,
          defval: '',
        });
        return { rows, sheetName: name };
      }
    }
    return { rows: [], sheetName: null };
  };

  const comboSheet = findSheetRows([BONUS_SHEET_NAMES.combo, 'BÁO CÁO COMBO', 'THƯỞNG COMBO']);
  const billSheet = findSheetRows([BONUS_SHEET_NAMES.bill, 'BÁO CÁO BILL', 'THƯỞNG BILL']);
  const vnttSheet = findSheetRows([BONUS_SHEET_NAMES.vntt, 'VNTT TTP', 'VNTT']);
  const voucherSheet = findSheetRows([BONUS_SHEET_NAMES.voucherSn, 'VOUCHER SINH NHẬT']);
  const thuCuSheet = findSheetRows([BONUS_SHEET_NAMES.thuCuMoi, 'THU CŨ ĐỔI MỚI']);
  const kpiTiktokSheet = findSheetRows(KPI_TIKTOK_SHEET_CANDIDATES);
  const vongKiengSheet = findSheetRows(VONG_KIENG_SHEET_CANDIDATES);

  const hasAnyKnownTab = Boolean(
    comboSheet.sheetName ||
      billSheet.sheetName ||
      vnttSheet.sheetName ||
      voucherSheet.sheetName ||
      thuCuSheet.sheetName ||
      kpiTiktokSheet.sheetName ||
      vongKiengSheet.sheetName
  );
  if (!hasAnyKnownTab) {
    throw new Error(
      'Link Google Sheet này không chứa các tab Báo cáo thưởng (Combo, Bill, VNTT, Voucher SN, Thu cũ mới, Vòng/Kiềng).'
    );
  }

  const comboParsed = parseComboSheet(comboSheet.rows);
  const billParsed = parseBillSheet(billSheet.rows);
  const vnttParsed = parseVnttSheet(vnttSheet.rows);
  const voucherParsed = parseVoucherSnSheet(voucherSheet.rows);
  const thuCuParsed = parseThuCuMoiSheet(thuCuSheet.rows);
  const kpiTiktokParsed = parseKpiTiktokSheet(kpiTiktokSheet.rows);
  const vongKiengParsed = parseVongKiengSheet(vongKiengSheet.rows);

  const cachedKpi = loadCachedBonusKpiForMonth(safeMonthId) || buildDefaultCloudKpiData();

  return sanitizeBonusDataForReports({
    combo: comboParsed.records,
    comboStaffSummary: comboParsed.staffSummary,
    bill: billParsed.records,
    billStaffSummary: billParsed.staffSummary,
    vntt: vnttParsed,
    kpiStaffNames: cachedKpi.kpiStaffNames,
    kpiRows: cachedKpi.kpiRows,
    kpiTiktok: kpiTiktokParsed,
    kpiTiktokSheetName: kpiTiktokSheet.sheetName || BONUS_SHEET_NAMES.kpiTiktok,
    vongKieng: vongKiengParsed,
    vongKiengSheetName: vongKiengSheet.sheetName || BONUS_SHEET_NAMES.vongKieng,
    voucherSn: voucherParsed.records,
    voucherStaffOptions: voucherParsed.staffOptions,
    thuCuMoi: thuCuParsed.records,
    thuCuStaffOptions: thuCuParsed.staffOptions,
    googleSheetUrl: safeUrl,
    sheetSyncPaused: false,
    monthId: safeMonthId,
    lastSyncedAt: payload.fetchedAtIso || new Date().toISOString(),
  });
}

export function sanitizeBonusDataForReports(data: LiveBonusData): LiveBonusData {
  const rawKpiStaff = Array.isArray(data.kpiStaffNames) ? data.kpiStaffNames : [];
  const keptKpiIndices: number[] = [];
  rawKpiStaff.forEach((name, idx) => {
    if (!isExcludedFromReportsStaff(undefined, name)) {
      keptKpiIndices.push(idx);
    }
  });
  const kpiWasFiltered = keptKpiIndices.length !== rawKpiStaff.length;
  const nextKpiStaffNames = kpiWasFiltered
    ? keptKpiIndices.map((idx) => rawKpiStaff[idx])
    : rawKpiStaff;
  const nextKpiRows = kpiWasFiltered
    ? (Array.isArray(data.kpiRows) ? data.kpiRows : []).map((row) => ({
        ...row,
        values: keptKpiIndices.map((idx) => row.values?.[idx] ?? ''),
        links: keptKpiIndices.map((idx) => row.links?.[idx] ?? ''),
      }))
    : Array.isArray(data.kpiRows)
    ? data.kpiRows
    : [];

  const cleanSheetUrl =
    typeof data.googleSheetUrl === 'string'
      ? sanitizeBonusGoogleSheetUrl(data.googleSheetUrl)
      : undefined;

  return {
    ...data,
    ...(cleanSheetUrl !== undefined ? { googleSheetUrl: cleanSheetUrl } : {}),
    sheetSyncPaused: Boolean(data.sheetSyncPaused),
    sheetSyncPausedAtIso:
      typeof data.sheetSyncPausedAtIso === 'string' ? data.sheetSyncPausedAtIso.slice(0, 64) : undefined,
    sheetSyncPausedBy:
      typeof data.sheetSyncPausedBy === 'string' ? data.sheetSyncPausedBy.slice(0, 100) : undefined,
    combo: (Array.isArray(data.combo) ? data.combo : []).filter(
      (r) => !isExcludedFromReportsStaff(undefined, r.nhanVien)
    ),
    comboStaffSummary: (Array.isArray(data.comboStaffSummary) ? data.comboStaffSummary : []).filter(
      (s) => !isExcludedFromReportsStaff(undefined, s.name)
    ),
    bill: (Array.isArray(data.bill) ? data.bill : []).filter(
      (r) => !isExcludedFromReportsStaff(undefined, r.nhanVien)
    ),
    billStaffSummary: (Array.isArray(data.billStaffSummary) ? data.billStaffSummary : []).filter(
      (s) => !isExcludedFromReportsStaff(undefined, s.name)
    ),
    vntt: (Array.isArray(data.vntt) ? data.vntt : []).filter(
      (r) => !isExcludedFromReportsStaff(undefined, r.nhanVien)
    ),
    kpiStaffNames: nextKpiStaffNames,
    kpiRows: nextKpiRows,
    kpiTiktok: (Array.isArray(data.kpiTiktok) ? data.kpiTiktok : []).filter(
      (r) => !isExcludedFromReportsStaff(undefined, r.nhanVien)
    ),
    vongKieng: (Array.isArray(data.vongKieng) ? data.vongKieng : []).filter(
      (r) => !isExcludedFromReportsStaff(undefined, r.nhanVien)
    ),
    voucherSn: (Array.isArray(data.voucherSn) ? data.voucherSn : []).filter(
      (r) => !isExcludedFromReportsStaff(undefined, r.nhanVien)
    ),
    voucherStaffOptions: (Array.isArray(data.voucherStaffOptions)
      ? data.voucherStaffOptions
      : []
    ).filter((n) => !isExcludedFromReportsStaff(undefined, n)),
    thuCuMoi: (Array.isArray(data.thuCuMoi) ? data.thuCuMoi : []).filter(
      (r) => !isExcludedFromReportsStaff(undefined, r.nhanVien)
    ),
    thuCuStaffOptions: (Array.isArray(data.thuCuStaffOptions)
      ? data.thuCuStaffOptions
      : []
    ).filter((n) => !isExcludedFromReportsStaff(undefined, n)),
  };
}

/**
 * Best-effort CORS-safe POST to Google Apps Script when adding Voucher SN / Thu cũ mới / KPI entries
 */
export async function postBonusRowToSheet(
  sheet: string,
  data: Array<string | number>
): Promise<{ synced: boolean }> {
  try {
    const res = await fetch(REPORT_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
      body: JSON.stringify({ action: 'add', sheet, data }),
    });
    if (!res.ok) return { synced: false };
    const txt = await res.text();
    if (txt.toLowerCase().includes('"error"') || txt.includes('<!DOCTYPE')) {
      return { synced: false };
    }
    return { synced: true };
  } catch {
    return { synced: false };
  }
}

export interface SheetRowMatchKey {
  col: number; // 0-based column index (e.g., 2 = Số HĐ in VOUCHER SN, 1 = Hoá đơn đổi in THU CŨ MỚI)
  value: string;
  col2?: number; // secondary 0-based column index (e.g., Tên KH / Khách hàng)
  value2?: string;
}

/**
 * Updates an existing row in Google Sheets (requires doPost support for action: 'update')
 */
export async function updateBonusRowInSheet(
  sheet: string,
  rowIndex: number | undefined,
  data: Array<string | number>,
  matchKey?: SheetRowMatchKey
): Promise<{ synced: boolean; unsupported?: boolean }> {
  try {
    const res = await fetch(REPORT_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
      body: JSON.stringify({ action: 'update', sheet, rowIndex: rowIndex || 0, data, matchKey }),
    });
    if (!res.ok) return { synced: false };
    const txt = await res.text();
    if (!txt || txt.includes('<!DOCTYPE')) {
      return { synced: false, unsupported: true };
    }
    try {
      const json = JSON.parse(txt) as Record<string, unknown>;
      if (json.error) return { synced: false };
      if (json.updated === true || json.action === 'update') {
        return { synced: true };
      }
      return { synced: false, unsupported: true };
    } catch {
      return { synced: false, unsupported: true };
    }
  } catch {
    return { synced: false };
  }
}

/**
 * Deletes (or clears data columns of) an existing row in Google Sheets
 * (requires doPost support for action: 'delete')
 */
export async function deleteBonusRowFromSheet(
  sheet: string,
  rowIndex: number | undefined,
  colCount: number,
  matchKey?: SheetRowMatchKey
): Promise<{ synced: boolean; unsupported?: boolean }> {
  try {
    const res = await fetch(REPORT_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
      body: JSON.stringify({ action: 'delete', sheet, rowIndex: rowIndex || 0, colCount, matchKey }),
    });
    if (!res.ok) return { synced: false };
    const txt = await res.text();
    if (!txt || txt.includes('<!DOCTYPE')) {
      return { synced: false, unsupported: true };
    }
    try {
      const json = JSON.parse(txt) as Record<string, unknown>;
      if (json.error) return { synced: false };
      if (json.deleted === true || json.action === 'delete') {
        return { synced: true };
      }
      return { synced: false, unsupported: true };
    } catch {
      return { synced: false, unsupported: true };
    }
  } catch {
    return { synced: false };
  }
}

export function extractDriveFolderId(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,120})/);
  if (folderMatch) return folderMatch[1];
  const idMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,120})/);
  if (idMatch) return idMatch[1];
  if (/^[a-zA-Z0-9_-]{10,120}$/.test(trimmed)) return trimmed;
  return null;
}

export function extractTiktokOrderDriveFolderIds(kpiRows: LiveKpiSheetRow[]): string[] {
  const targetRow =
    kpiRows.find((r) => /đơn\s*bán\s*tiktok/i.test(r.label)) ||
    kpiRows.find((r) => r.type === 'drive_per_staff' && r.stt === '4');
  if (!targetRow) return [];

  const folderIds: string[] = [];
  for (let i = 0; i < 5; i++) {
    const candidates = [targetRow.links[i] || '', targetRow.values[i] || ''];
    for (const c of candidates) {
      const id = extractDriveFolderId(c);
      if (id && !folderIds.includes(id)) {
        folderIds.push(id);
        break;
      }
    }
  }
  return folderIds;
}

export async function fetchFreshTiktokOrderDriveFolderIds(
  fallbackKpiRows: LiveKpiSheetRow[]
): Promise<string[]> {
  const fromFallback = extractTiktokOrderDriveFolderIds(fallbackKpiRows);
  if (fromFallback.length > 0) return fromFallback;

  const currentMonthId = getCurrentMonthIdLocalVN();
  try {
    const cloudKpi = await fetchBonusKpiMonthFromCloud(currentMonthId);
    if (cloudKpi) {
      const cloudIds = extractTiktokOrderDriveFolderIds(cloudKpi.kpiRows);
      if (cloudIds.length > 0) return cloudIds;
    }
  } catch {
    // Fall back to default template below
  }

  const cached = loadCachedBonusKpiForMonth(currentMonthId) || buildDefaultCloudKpiData();
  return extractTiktokOrderDriveFolderIds(cached.kpiRows);
}

export interface TiktokDriveFolderEntry {
  name: string;
  link: string;
}

export interface ScanTiktokDriveOutcome {
  ok: boolean;
  names: string[];
  entries: TiktokDriveFolderEntry[];
  partialFailureCount?: number;
  errorMessage?: string;
}

export async function scanTiktokDriveSubfolders(
  folderIds: string[]
): Promise<ScanTiktokDriveOutcome> {
  if (!Array.isArray(folderIds) || folderIds.length === 0) {
    return {
      ok: false,
      names: [],
      entries: [],
      errorMessage:
        'Không tìm thấy 5 link Google Drive ở dòng "ĐƠN BÁN TIKTOK" trong bảng nhập liệu KPI.',
    };
  }

  const tryCall = async (useGet: boolean) => {
    const url = useGet
      ? `/api/drive/tiktok-subfolders?folderIds=${encodeURIComponent(JSON.stringify(folderIds))}`
      : '/api/drive/tiktok-subfolders';

    const res = await fetch(url, {
      method: useGet ? 'GET' : 'POST',
      credentials: 'include',
      headers: useGet ? undefined : { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: useGet ? undefined : JSON.stringify({ folderIds }),
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    let data: {
      names?: string[];
      entries?: Array<{ name?: string; link?: string }>;
      partialFailureCount?: number;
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
    let attempt = await tryCall(false);
    if (!attempt.ok || !attempt.data) {
      if (attempt.status === 405 || !attempt.contentType.includes('application/json')) {
        const getAttempt = await tryCall(true);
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
        ok: false,
        names: [],
        entries: [],
        errorMessage:
          'Phiên trình duyệt cần làm mới để quét Google Drive. Vui lòng mở lại trang hoặc tải lại trình duyệt.',
      };
    }

    if (attempt.status === 429) {
      return {
        ok: false,
        names: [],
        entries: [],
        errorMessage: 'Bạn bấm quét Drive quá nhanh. Vui lòng đợi 1 phút rồi thử lại.',
      };
    }

    if (!attempt.ok || !attempt.data || !Array.isArray(attempt.data.names)) {
      return {
        ok: false,
        names: [],
        entries: [],
        errorMessage:
          attempt.data?.error ||
          `Không thể quét thư mục Google Drive (mã lỗi ${attempt.status || 'mạng'}).`,
      };
    }

    const rawEntries = Array.isArray(attempt.data.entries)
      ? attempt.data.entries
      : attempt.data.names.map((n) => ({ name: n, link: '' }));

    const entries: TiktokDriveFolderEntry[] = rawEntries
      .map((item) => ({
        name: String(item?.name || '').trim(),
        link: String(item?.link || '').trim(),
      }))
      .filter((item) => Boolean(item.name));

    const names = entries.map((e) => e.name);

    return {
      ok: true,
      names,
      entries,
      partialFailureCount: attempt.data.partialFailureCount,
    };
  } catch {
    return {
      ok: false,
      names: [],
      entries: [],
      errorMessage: 'Không thể kết nối máy chủ để quét Google Drive. Vui lòng kiểm tra mạng và thử lại.',
    };
  }
}

export interface ReplaceColAResult {
  synced: boolean;
  rowsWritten: number;
  colEUpdated?: boolean;
  records?: KpiTiktokRecord[];
  sheetName?: string;
  unsupported?: boolean;
  error?: string;
}

export async function replaceKpiTiktokColumnA(
  items: Array<string | TiktokDriveFolderEntry>,
  preferredSheetName?: string
): Promise<ReplaceColAResult> {
  const candidates = Array.from(
    new Set([
      ...(preferredSheetName ? [preferredSheetName] : []),
      ...getPreferredKpiTiktokSheetNames(),
    ])
  );
  const targetSheetName = candidates[0] || BONUS_SHEET_NAMES.kpiTiktok;

  const normalizedEntries: TiktokDriveFolderEntry[] = items.map((item) =>
    typeof item === 'string'
      ? { name: item, link: '' }
      : { name: String(item.name || ''), link: String(item.link || '') }
  );
  const values = normalizedEntries.map((e) => e.name);
  const links = normalizedEntries.map((e) => e.link);

  try {
    const res = await fetch(REPORT_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
      body: JSON.stringify({
        action: 'replace_col_a',
        sheet: targetSheetName,
        startRow: 2,
        values,
        links,
      }),
    });

    if (!res.ok) {
      return {
        synced: false,
        rowsWritten: 0,
        error: `Google Sheets trả về lỗi HTTP ${res.status}.`,
      };
    }

    const txt = await res.text();
    if (!txt || txt.trim().startsWith('<!') || txt.trim().startsWith('<html')) {
      return {
        synced: false,
        rowsWritten: 0,
        unsupported: true,
        error: 'Apps Script chưa hỗ trợ lệnh cập nhật cột A & cột E ("replace_col_a").',
      };
    }

    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(txt) as Record<string, unknown>;
    } catch {
      return {
        synced: false,
        rowsWritten: 0,
        unsupported: true,
        error: 'Phản hồi từ Google Apps Script không đúng định dạng JSON.',
      };
    }

    if (typeof json.error === 'string' && json.error) {
      const errLower = json.error.toLowerCase();
      if (
        errLower.includes('appendrow') ||
        errLower.includes('rowcontents') ||
        errLower.includes('replace_col_a')
      ) {
        return {
          synced: false,
          rowsWritten: 0,
          unsupported: true,
          error:
            'Google Apps Script của file BÁO CÁO TỔNG HỢP HT23 chưa có đoạn lệnh xử lý "replace_col_a". Hãy dán đoạn mã hướng dẫn vào Apps Script và triển khai phiên bản mới.',
        };
      }
      return {
        synced: false,
        rowsWritten: 0,
        error: json.error,
      };
    }

    if (json.colAReplaced !== true) {
      return {
        synced: false,
        rowsWritten: 0,
        unsupported: true,
        error:
          'Google Apps Script hiện tại chưa có đoạn lệnh xử lý "replace_col_a" để xóa cột A & cột E từ dòng 2 và dán danh sách mới.',
      };
    }

    const colEUpdated = json.colEUpdated === true;
    const resolvedName =
      typeof json.sheet === 'string' && json.sheet.trim()
        ? json.sheet.trim()
        : targetSheetName;
    try {
      localStorage.setItem(KPI_TIKTOK_SHEET_CACHE_KEY, resolvedName);
    } catch {
      // ignore storage errors
    }

    let records: KpiTiktokRecord[] | undefined;
    if (Array.isArray(json.rows)) {
      records = parseKpiTiktokSheet(json.rows as unknown[][]);
    } else {
      try {
        const fetched = await fetchKpiTiktokSheet();
        records = fetched.records;
      } catch {
        // caller can refresh separately
      }
    }

    saveLastTiktokDriveScanDate(getTodayDateIdLocalVN());

    return {
      synced: true,
      rowsWritten: values.length,
      colEUpdated,
      records,
      sheetName: resolvedName,
    };
  } catch {
    return {
      synced: false,
      rowsWritten: 0,
      error: 'Không thể kết nối tới Google Sheets. Vui lòng kiểm tra mạng và thử lại.',
    };
  }
}

export interface AutomatedTiktokDriveScanResult {
  scanned: boolean;
  namesCount: number;
  records?: KpiTiktokRecord[];
  sheetName?: string;
}

export async function runAutomatedTiktokDriveScan(
  fallbackKpiRows: LiveKpiSheetRow[],
  preferredSheetName?: string
): Promise<AutomatedTiktokDriveScanResult> {
  try {
    const folderIds = await fetchFreshTiktokOrderDriveFolderIds(fallbackKpiRows);
    if (folderIds.length === 0) {
      return { scanned: false, namesCount: 0 };
    }

    const scanRes = await scanTiktokDriveSubfolders(folderIds);
    if (!scanRes.ok) {
      return { scanned: false, namesCount: 0 };
    }
    if (scanRes.names.length === 0 && (scanRes.partialFailureCount ?? 0) > 0) {
      return { scanned: false, namesCount: 0 };
    }

    const replaceRes = await replaceKpiTiktokColumnA(scanRes.entries, preferredSheetName);
    if (!replaceRes.synced) {
      return { scanned: false, namesCount: scanRes.names.length };
    }

    let latestRecords = replaceRes.records;
    let resolvedSheetName = replaceRes.sheetName || preferredSheetName;
    if (!latestRecords) {
      try {
        const fetched = await fetchKpiTiktokSheet();
        latestRecords = fetched.records;
        resolvedSheetName = fetched.sheetName;
      } catch {
        // keep undefined so caller retains existing records if sheet fetch failed
      }
    }

    saveLastTiktokDriveScanDate(getTodayDateIdLocalVN());
    return {
      scanned: true,
      namesCount: scanRes.names.length,
      records: latestRecords,
      sheetName: resolvedSheetName,
    };
  } catch {
    return { scanned: false, namesCount: 0 };
  }
}

export const APPS_SCRIPT_REPLACE_COL_A_SNIPPET = `  if (action === 'replace_col_a') {
    var targetName = String(payload.sheet || 'KPI tiktok').trim();
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var targetSheet = ss.getSheetByName(targetName);
    if (!targetSheet) {
      var allSheets = ss.getSheets();
      for (var sIdx = 0; sIdx < allSheets.length; sIdx++) {
        if (allSheets[sIdx].getName().trim().toLowerCase() === targetName.toLowerCase()) {
          targetSheet = allSheets[sIdx];
          break;
        }
      }
    }
    if (!targetSheet) {
      return ContentService.createTextOutput(JSON.stringify({
        error: 'Không tìm thấy sheet "' + targetName + '"'
      })).setMimeType(ContentService.MimeType.JSON);
    }
    var startRow = Math.max(2, Number(payload.startRow) || 2);
    var values = Array.isArray(payload.values) ? payload.values : [];
    var links = Array.isArray(payload.links) ? payload.links : [];
    var fileCol = 5;
    var headerLastCol = Math.max(targetSheet.getLastColumn(), 5);
    var headerVals = targetSheet.getRange(1, 1, 1, headerLastCol).getValues()[0] || [];
    for (var hIdx = 0; hIdx < headerVals.length; hIdx++) {
      var hText = String(headerVals[hIdx] || '').trim().toLowerCase();
      if (hText.indexOf('file') !== -1 || hText.indexOf('đính kèm') !== -1 || hText.indexOf('dinh kem') !== -1) {
        fileCol = hIdx + 1;
        break;
      }
    }
    var lastRow = Math.max(targetSheet.getLastRow(), startRow);
    var clearCount = lastRow - startRow + 1;
    targetSheet.getRange(startRow, 1, clearCount, 1).clearContent();
    targetSheet.getRange(startRow, fileCol, clearCount, 1).clearContent();
    if (values.length > 0) {
      var neededRows = startRow + values.length - 1;
      if (targetSheet.getMaxRows() < neededRows) {
        targetSheet.insertRowsAfter(targetSheet.getMaxRows(), neededRows - targetSheet.getMaxRows());
      }
      var colValues = values.map(function (v) { return [String(v == null ? '' : v)]; });
      targetSheet.getRange(startRow, 1, colValues.length, 1).setValues(colValues);
      var colLinks = values.map(function (_v, idx) {
        return [String(links[idx] == null ? '' : links[idx])];
      });
      targetSheet.getRange(startRow, fileCol, colLinks.length, 1).setValues(colLinks);
    }
    SpreadsheetApp.flush();
    return ContentService.createTextOutput(JSON.stringify({
      ok: true,
      colAReplaced: true,
      colEUpdated: true,
      sheet: targetSheet.getName(),
      rowsWritten: values.length,
      rows: targetSheet.getDataRange().getValues()
    })).setMimeType(ContentService.MimeType.JSON);
  }`;

export function loadCachedBonusData(): LiveBonusData | null {
  try {
    const raw = localStorage.getItem(BONUS_LIVE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LiveBonusData;
    if (!parsed || !Array.isArray(parsed.combo)) return null;
    return sanitizeBonusDataForReports({
      ...parsed,
      kpiTiktok: Array.isArray(parsed.kpiTiktok) ? parsed.kpiTiktok : [],
      vongKieng: Array.isArray(parsed.vongKieng) ? dedupeVongKiengRecords(parsed.vongKieng) : [],
    });
  } catch {
    return null;
  }
}

export function saveCachedBonusData(data: LiveBonusData): void {
  try {
    const currentMonthId = isValidBonusMonthId(data.monthId)
      ? data.monthId
      : getCurrentMonthIdLocalVN();
    const stamped: LiveBonusData = {
      ...data,
      monthId: currentMonthId,
    };
    localStorage.setItem(BONUS_LIVE_CACHE_KEY, JSON.stringify(stamped));
    saveCachedBonusReportForMonth(currentMonthId, stamped);
  } catch {
    // ignore storage errors
  }
}

function getBonusMonthCacheKey(monthId: string): string {
  return `${BONUS_MONTH_CACHE_PREFIX}${monthId}`;
}

export const MIN_BONUS_MONTH_ID = '2026-12';

export function isAllowedBonusMonthId(monthId: string): boolean {
  return isValidBonusMonthId(monthId) && monthId >= MIN_BONUS_MONTH_ID;
}

export function listLocalBonusMonths(): string[] {
  const set = new Set<string>();
  const staleKeys: string[] = [];
  let hadStaleInIndex = false;
  try {
    const rawIdx = localStorage.getItem(BONUS_MONTH_INDEX_CACHE_KEY);
    if (rawIdx) {
      const arr = JSON.parse(rawIdx) as unknown;
      if (Array.isArray(arr)) {
        arr.forEach((m) => {
          if (typeof m === 'string' && isAllowedBonusMonthId(m)) {
            set.add(m);
          } else if (typeof m === 'string' && isValidBonusMonthId(m)) {
            hadStaleInIndex = true;
          }
        });
      }
    }
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(BONUS_MONTH_CACHE_PREFIX)) {
        const m = k.slice(BONUS_MONTH_CACHE_PREFIX.length);
        if (isAllowedBonusMonthId(m)) {
          set.add(m);
        } else if (isValidBonusMonthId(m)) {
          staleKeys.push(k);
        }
      }
    }
    if (staleKeys.length > 0) {
      staleKeys.forEach((k) => localStorage.removeItem(k));
    }
    const sorted = Array.from(set).sort((a, b) => b.localeCompare(a));
    if (hadStaleInIndex || staleKeys.length > 0) {
      localStorage.setItem(BONUS_MONTH_INDEX_CACHE_KEY, JSON.stringify(sorted));
    }
    return sorted;
  } catch {
    // ignore storage errors
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function loadCachedBonusReportForMonth(monthId: string): LiveBonusData | null {
  if (!isAllowedBonusMonthId(monthId)) return null;
  try {
    const raw = localStorage.getItem(getBonusMonthCacheKey(monthId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LiveBonusData;
    if (!parsed || !Array.isArray(parsed.combo)) return null;
    return sanitizeBonusDataForReports({
      ...parsed,
      monthId,
      kpiTiktok: Array.isArray(parsed.kpiTiktok) ? parsed.kpiTiktok : [],
      vongKieng: Array.isArray(parsed.vongKieng) ? dedupeVongKiengRecords(parsed.vongKieng) : [],
    });
  } catch {
    return null;
  }
}

export function saveCachedBonusReportForMonth(monthId: string, data: LiveBonusData): void {
  if (!isAllowedBonusMonthId(monthId)) return;
  try {
    const stamped = sanitizeBonusDataForReports({
      ...data,
      monthId,
    });
    localStorage.setItem(getBonusMonthCacheKey(monthId), JSON.stringify(stamped));
    const months = Array.from(new Set([monthId, ...listLocalBonusMonths()]))
      .filter(isAllowedBonusMonthId)
      .sort((a, b) => b.localeCompare(a));
    localStorage.setItem(BONUS_MONTH_INDEX_CACHE_KEY, JSON.stringify(months.slice(0, 120)));
  } catch {
    // ignore storage errors
  }
}

export function buildEmptyArchivedBonusReport(monthId: string): LiveBonusData {
  return {
    combo: [],
    comboStaffSummary: [],
    bill: [],
    billStaffSummary: [],
    vntt: [],
    kpiStaffNames: [...BONUS_KPI_SHORT_STAFF],
    kpiRows: [],
    kpiTiktok: [],
    kpiTiktokSheetName: BONUS_SHEET_NAMES.kpiTiktok,
    vongKieng: [],
    vongKiengSheetName: BONUS_SHEET_NAMES.vongKieng,
    voucherSn: [],
    voucherStaffOptions: [...BONUS_STAFF_LIST],
    thuCuMoi: [],
    thuCuStaffOptions: [...BONUS_STAFF_LIST],
    monthId,
    lastSyncedAt: null,
  };
}

function parseBonusMonthYear(monthId: string): { year: number; month: number } {
  const [yStr, mStr] = monthId.split('-');
  return {
    year: Math.min(2035, Math.max(2024, Number(yStr) || new Date().getFullYear())),
    month: Math.min(12, Math.max(1, Number(mStr) || 1)),
  };
}

function parseBonusReportFromFirestoreDoc(
  rawDoc: Record<string, unknown>,
  monthId: string
): LiveBonusData | null {
  if (typeof rawDoc.payloadJson !== 'string' || !rawDoc.payloadJson.trim().startsWith('{')) {
    return null;
  }
  try {
    const parsed = JSON.parse(rawDoc.payloadJson) as LiveBonusData;
    if (!parsed || !Array.isArray(parsed.combo)) return null;
    return sanitizeBonusDataForReports({
      ...parsed,
      monthId,
      kpiTiktok: Array.isArray(parsed.kpiTiktok) ? parsed.kpiTiktok : [],
      vongKieng: Array.isArray(parsed.vongKieng) ? dedupeVongKiengRecords(parsed.vongKieng) : [],
    });
  } catch {
    return null;
  }
}

export async function fetchBonusMonthsIndexFromCloud(): Promise<string[] | null> {
  const ref = doc(db, 'bonus_reports_index', BONUS_STORE_ID);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data() as { months?: unknown };
    if (!Array.isArray(data.months)) return null;
    return data.months
      .filter((m): m is string => typeof m === 'string' && isAllowedBonusMonthId(m))
      .sort((a, b) => b.localeCompare(a));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `bonus_reports_index/${BONUS_STORE_ID}`);
    return null;
  }
}

export async function fetchBonusReportMonthFromCloud(
  monthId: string
): Promise<LiveBonusData | null> {
  if (!isAllowedBonusMonthId(monthId)) return null;
  const ref = doc(db, 'bonus_reports', monthId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    return parseBonusReportFromFirestoreDoc(data, monthId);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `bonus_reports/${monthId}`);
    return null;
  }
}

export function subscribeBonusReportMonth(
  monthId: string,
  onUpdate: (data: LiveBonusData | null) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!isAllowedBonusMonthId(monthId)) {
    onUpdate(null);
    return () => {};
  }
  const ref = doc(db, 'bonus_reports', monthId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      const data = snap.data() as Record<string, unknown>;
      onUpdate(parseBonusReportFromFirestoreDoc(data, monthId));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `bonus_reports/${monthId}`);
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export function isValidGoogleSheetUrl(raw: string): boolean {
  const trimmed = (raw || '').trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= 500 &&
    /^https:\/\/docs\.google\.com\/spreadsheets\/.+$/.test(trimmed)
  );
}

export function loadCachedBonusGoogleSheetUrl(): string {
  try {
    const raw = window.localStorage.getItem(BONUS_GOOGLE_SHEET_URL_CACHE_KEY) || '';
    return isValidGoogleSheetUrl(raw) ? raw.trim() : '';
  } catch {
    return '';
  }
}

export function saveCachedBonusGoogleSheetUrl(url: string): void {
  try {
    const trimmed = (url || '').trim();
    if (isValidGoogleSheetUrl(trimmed)) {
      window.localStorage.setItem(BONUS_GOOGLE_SHEET_URL_CACHE_KEY, trimmed);
    } else if (!trimmed) {
      window.localStorage.removeItem(BONUS_GOOGLE_SHEET_URL_CACHE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function subscribeBonusMonthsIndex(
  onMonths: (months: string[]) => void,
  onError?: (error: unknown) => void,
  onGoogleSheetUrl?: (url: string) => void
): () => void {
  const indexRef = doc(db, 'bonus_reports_index', BONUS_STORE_ID);
  return onSnapshot(
    indexRef,
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data() as { months?: unknown; googleSheetUrl?: unknown };
      if (Array.isArray(data.months)) {
        const valid = data.months
          .filter((m): m is string => typeof m === 'string' && isAllowedBonusMonthId(m))
          .sort((a, b) => b.localeCompare(a));
        if (valid.length > 0) onMonths(valid);
      }
      if (typeof data.googleSheetUrl === 'string') {
        const cleanUrl = isValidGoogleSheetUrl(data.googleSheetUrl)
          ? data.googleSheetUrl.trim()
          : '';
        saveCachedBonusGoogleSheetUrl(cleanUrl);
        onGoogleSheetUrl?.(cleanUrl);
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `bonus_reports_index/${BONUS_STORE_ID}`);
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export async function saveBonusGoogleSheetUrlToCloud(
  rawUrl: string,
  actor?: { code?: string; name?: string }
): Promise<{ synced: boolean; url: string; errorMessage?: string }> {
  const trimmed = (rawUrl || '').trim();
  if (trimmed && !isValidGoogleSheetUrl(trimmed)) {
    return {
      synced: false,
      url: '',
      errorMessage: 'Link Google Sheet phải bắt đầu bằng https://docs.google.com/spreadsheets/...',
    };
  }

  saveCachedBonusGoogleSheetUrl(trimmed);

  const user = auth.currentUser;
  const cleanActorCode =
    (actor?.code || user?.email?.split('@')[0] || 'HT23')
      .replace(/[^A-Za-z0-9_-]/g, '')
      .slice(0, 32) || 'HT23';
  const actorUid = user ? user.uid : `staff_${cleanActorCode}`;

  const commitWrite = async () => {
    const indexRef = doc(db, 'bonus_reports_index', BONUS_STORE_ID);
    const existingSnap = await getDoc(indexRef);
    const batch = writeBatch(db);
    if (existingSnap.exists()) {
      batch.update(indexRef, {
        googleSheetUrl: trimmed,
        updatedByCode: cleanActorCode,
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      const currentMonth = getCurrentMonthIdLocalVN();
      batch.set(indexRef, {
        storeId: BONUS_STORE_ID,
        months: [currentMonth],
        latestMonth: currentMonth,
        googleSheetUrl: trimmed,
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
    return { synced: true, url: trimmed };
  } catch (firstErr) {
    if (user) {
      try {
        await user.getIdToken(true);
        await commitWrite();
        return { synced: true, url: trimmed };
      } catch (err) {
        console.error('saveBonusGoogleSheetUrlToCloud error:', err ?? firstErr);
        return {
          synced: false,
          url: trimmed,
          errorMessage: 'Đã lưu trên thiết bị, nhưng chưa đồng bộ được link lên đám mây.',
        };
      }
    }
    console.error('saveBonusGoogleSheetUrlToCloud error:', firstErr);
    return {
      synced: false,
      url: trimmed,
      errorMessage: 'Đã lưu trên thiết bị, nhưng chưa đồng bộ được link lên đám mây.',
    };
  }
}

const lastSavedBonusCloudPayloadByMonth = new Map<string, string>();

function buildBonusPayloadFingerprint(data: LiveBonusData): string {
  const { lastSyncedAt: _ignored, ...rest } = data;
  return JSON.stringify(rest);
}

export async function saveBonusReportMonthToCloud(
  monthId: string,
  data: LiveBonusData,
  actor?: { code?: string; name?: string },
  options?: { force?: boolean }
): Promise<{ synced: boolean; skipped?: boolean; errorMessage?: string }> {
  if (!isValidBonusMonthId(monthId)) {
    return { synced: false, errorMessage: 'Mã tháng không hợp lệ.' };
  }

  const sanitized = sanitizeBonusDataForReports({
    ...data,
    monthId,
  });
  const fingerprint = buildBonusPayloadFingerprint(sanitized);
  if (!options?.force && lastSavedBonusCloudPayloadByMonth.get(monthId) === fingerprint) {
    return { synced: true, skipped: true };
  }

  const payloadJson = JSON.stringify(sanitized);
  if (payloadJson.length > 740_000) {
    return {
      synced: false,
      errorMessage: 'Dữ liệu lưu trữ Báo cáo thưởng vượt quá giới hạn dung lượng đám mây.',
    };
  }

  const { year, month } = parseBonusMonthYear(monthId);
  const user = auth.currentUser;
  const cleanActorCode =
    (actor?.code || user?.email?.split('@')[0] || 'HT23')
      .replace(/[^A-Za-z0-9_-]/g, '')
      .slice(0, 32) || 'HT23';
  const actorUid = user ? user.uid : `staff_${cleanActorCode}`;

  const commitWrite = async () => {
    const reportRef = doc(db, 'bonus_reports', monthId);
    const indexRef = doc(db, 'bonus_reports_index', BONUS_STORE_ID);
    const [existingReportSnap, existingIndexSnap] = await Promise.all([
      getDoc(reportRef),
      getDoc(indexRef),
    ]);

    const existingMonths: string[] =
      existingIndexSnap.exists() && Array.isArray(existingIndexSnap.data()?.months)
        ? (existingIndexSnap.data()!.months as unknown[]).filter(
            (m): m is string => typeof m === 'string' && isAllowedBonusMonthId(m)
          )
        : [];
    const mergedMonths = Array.from(new Set([...existingMonths, monthId]))
      .filter(isAllowedBonusMonthId)
      .sort((a, b) => b.localeCompare(a));
    const latestMonth = mergedMonths[0] || monthId;

    const batch = writeBatch(db);
    if (existingReportSnap.exists()) {
      batch.update(reportRef, {
        payloadJson,
        updatedByCode: cleanActorCode,
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(reportRef, {
        monthId,
        year,
        month,
        payloadJson,
        updatedByCode: cleanActorCode,
        updatedByUid: actorUid,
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
        storeId: BONUS_STORE_ID,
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
    lastSavedBonusCloudPayloadByMonth.set(monthId, fingerprint);
    return { synced: true };
  } catch (firstErr) {
    if (user) {
      try {
        await user.getIdToken(true);
        await commitWrite();
        lastSavedBonusCloudPayloadByMonth.set(monthId, fingerprint);
        return { synced: true };
      } catch (err) {
        console.error('saveBonusReportMonthToCloud error:', err ?? firstErr);
        return { synced: false, errorMessage: 'Không thể lưu lịch sử Báo cáo thưởng lên đám mây.' };
      }
    }
    console.error('saveBonusReportMonthToCloud error:', firstErr);
    return { synced: false, errorMessage: 'Không thể lưu lịch sử Báo cáo thưởng lên đám mây.' };
  }
}

export interface CloudBonusKpiPayload {
  kpiStaffNames: string[];
  kpiRows: LiveKpiSheetRow[];
  updatedAt?: string;
}

const DEFAULT_CLOUD_KPI_ROWS: LiveKpiSheetRow[] = [
  {
    rowIndex: 3,
    stt: '1',
    label: 'BÁO CÁO ĐÁNH GIÁ GOOGLE MAP 20 LƯỢT/ NHÂN VIÊN',
    type: 'drive_per_staff',
    values: ['Nhi-23-GG', 'Vy-23-GG', 'Quỳnh-23-GG', 'Thu-23-GG', 'Trang-23-GG'],
    links: [
      'https://drive.google.com/drive/folders/1lyCTXf0jVkBqbRTWAHHWr9N6LhCnriBO?usp=drive_link',
      'https://drive.google.com/drive/folders/1zIOqU0ZJX1PmjEQlhG2Nhii2pixOroF5?usp=drive_link',
      'https://drive.google.com/drive/folders/1W59qhtIcHGqB3as7TmBILoPY7p3Tbd50?usp=drive_link',
      'https://drive.google.com/drive/folders/1Bcck7t-EDUbcEqSdfnI2RZmmJ6je3AgU?usp=drive_link',
      'https://drive.google.com/drive/folders/1mwXPOQCIGmVz0F6jkR54DzWhZZGN6_Ns?usp=drive_link',
    ],
  },
  {
    rowIndex: 4,
    stt: '2',
    label: 'BÁO CÁO PHIÊN LIVESTREAM 5 PHIÊN/ NHÂN VIÊN',
    type: 'single_link',
    values: ['LIVESTREAM', '', '', '', ''],
    links: [
      'https://drive.google.com/drive/folders/1mjzlyX62qoYCIiSsk5Z7v2jLc583DEoO?usp=drive_link',
      '',
      '',
      '',
      '',
    ],
  },
  {
    rowIndex: 5,
    stt: '3',
    label: 'BÁO CÁO VIDEO TIKTOK (5 VIDEO)',
    type: 'section_header',
    values: ['', '', '', '', ''],
    links: ['', '', '', '', ''],
  },
  {
    rowIndex: 5,
    stt: '—',
    label: 'Link video 1',
    type: 'input',
    values: ['', '', '', '', ''],
    links: ['', '', '', '', ''],
    sheetStt: '3',
    sheetLabel: 'BÁO CÁO VIDEO TIKTOK (5 VIDEO)',
  },
  {
    rowIndex: 6,
    stt: '—',
    label: 'Link video 2',
    type: 'input',
    values: ['', '', '', '', ''],
    links: ['', '', '', '', ''],
    sheetStt: '',
    sheetLabel: '',
  },
  {
    rowIndex: 7,
    stt: '—',
    label: 'Link video 3',
    type: 'input',
    values: ['', '', '', '', ''],
    links: ['', '', '', '', ''],
    sheetStt: '',
    sheetLabel: '',
  },
  {
    rowIndex: 8,
    stt: '—',
    label: 'Link video 4',
    type: 'input',
    values: ['', '', '', '', ''],
    links: ['', '', '', '', ''],
    sheetStt: '',
    sheetLabel: '',
  },
  {
    rowIndex: 9,
    stt: '—',
    label: 'Link video 5',
    type: 'input',
    values: ['', '', '', '', ''],
    links: ['', '', '', '', ''],
    sheetStt: '',
    sheetLabel: '',
  },
  {
    rowIndex: 10,
    stt: '4',
    label: 'ĐƠN BÁN TIKTOK ( TỪ 5 BILL)',
    type: 'drive_per_staff',
    values: ['Nhi-23-TT', 'Vy-23-TT', 'Quỳnh-23-TT', 'Thu-23-TT', 'Trang-23-TT'],
    links: [
      'https://drive.google.com/drive/folders/1Exc3YWZzUdPRd63PFt63qzfQvuWi3egg?usp=drive_link',
      'https://drive.google.com/drive/folders/14yAWZ1OlJEhJ-lo6U68JxGfWdH2mn1uv?usp=drive_link',
      'https://drive.google.com/drive/folders/10-UJ5dDRG6p0PZm8ERo66ACZwVqsMNI_?usp=drive_link',
      'https://drive.google.com/drive/folders/1U7SNkToNv0gm7_4t480XIV55DFAnEhip?usp=drive_link',
      'https://drive.google.com/drive/folders/160YhI1PclJmhML01VbNTAr4TbMRQ_4nG?usp=drive_link',
    ],
  },
  {
    rowIndex: 11,
    stt: '5',
    label: 'FEEDBACK ( TỪ 5 FEEDBACK)',
    type: 'drive_per_staff',
    values: ['Nhi-23-FB', 'Vy-23-FB', 'Quỳnh-23-FB', 'Thu-23-FB', 'Trang-23-FB'],
    links: [
      'https://drive.google.com/drive/folders/1PF-0yWT-0SltSa10DPYwqv2ZTJxJeTNM?usp=drive_link',
      'https://drive.google.com/drive/folders/16qTqcD7q74kB0MKxR9K5sUeiJnRgiehy?usp=drive_link',
      'https://drive.google.com/drive/folders/1FKRvITZ1p1hImCkduk0DHW8X_vkCyAew?usp=drive_link',
      'https://drive.google.com/drive/folders/1wwUAqrFNKIskeFhXIkmzVIkxios760Fz?usp=drive_link',
      'https://drive.google.com/drive/folders/1SsRQlVEYlCvQLBJv97Sjcr51zrgXylTq?usp=drive_link',
    ],
  },
  {
    rowIndex: 12,
    stt: '6',
    label: 'BÁO CÁO CHECK-IN GG MAPS',
    type: 'drive_per_staff',
    values: ['Nhi-23-CHECK', 'Vy-23-CHECK', 'Quỳnh-23-CHECK', 'Thu-23-CHECK', 'Trang-23-CHECK'],
    links: [
      'https://drive.google.com/drive/folders/1q17GUPlHBxI0EIjFgYZya0Xyby0PN9k2?usp=drive_link',
      'https://drive.google.com/drive/folders/1RmXzjNzXTAXp-PK1bStTFBH6xKxSlp_t?usp=drive_link',
      'https://drive.google.com/drive/folders/1v6w_0XzUmTFQcptXbavK8xnADmqvq358?usp=drive_link',
      'https://drive.google.com/drive/folders/1vgbETYUzoJN6UZQz1sZOTNCbbAFy-V1t?usp=drive_link',
      'https://drive.google.com/drive/folders/1NLTwj7wzttnt3Odlpu49xAZyqSPPjHAu?usp=drive_link',
    ],
  },
];

function cloneKpiRows(rows: LiveKpiSheetRow[]): LiveKpiSheetRow[] {
  return rows.map((row) => ({
    ...row,
    values: [...(Array.isArray(row.values) ? row.values : [])],
    links: [...(Array.isArray(row.links) ? row.links : [])],
  }));
}

export function clearTikTokLinksFromKpiRows(rows: LiveKpiSheetRow[]): LiveKpiSheetRow[] {
  return rows.map((row) => {
    if (row.type !== 'input') {
      return {
        ...row,
        values: [...(Array.isArray(row.values) ? row.values : [])],
        links: [...(Array.isArray(row.links) ? row.links : [])],
      };
    }
    const len = Math.max(5, Array.isArray(row.values) ? row.values.length : 5);
    return {
      ...row,
      values: Array.from({ length: len }, () => ''),
      links: [...(Array.isArray(row.links) ? row.links : [])],
    };
  });
}

export function countTikTokLinksInKpiRows(rows: LiveKpiSheetRow[]): number {
  let total = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row.type !== 'input') continue;
    for (const val of Array.isArray(row.values) ? row.values : []) {
      if ((val || '').trim()) total += 1;
    }
  }
  return total;
}

export function buildDefaultCloudKpiData(template?: {
  kpiStaffNames?: string[];
  kpiRows?: LiveKpiSheetRow[];
}): CloudBonusKpiPayload {
  const hasTemplateRows = Array.isArray(template?.kpiRows) && template.kpiRows.length > 0;
  const baseStaff =
    Array.isArray(template?.kpiStaffNames) && template.kpiStaffNames.length > 0
      ? template.kpiStaffNames.filter((n) => !isExcludedFromReportsStaff(undefined, n))
      : [...BONUS_KPI_SHORT_STAFF];
  const baseRows = hasTemplateRows
    ? clearTikTokLinksFromKpiRows(template!.kpiRows!)
    : cloneKpiRows(DEFAULT_CLOUD_KPI_ROWS);
  return {
    kpiStaffNames: baseStaff.length > 0 ? baseStaff : [...BONUS_KPI_SHORT_STAFF],
    kpiRows: baseRows,
  };
}

function sanitizeCloudKpiPayload(raw: Partial<CloudBonusKpiPayload>): CloudBonusKpiPayload {
  const rawStaff =
    Array.isArray(raw.kpiStaffNames) && raw.kpiStaffNames.length > 0
      ? raw.kpiStaffNames.map((n) => String(n || '').trim())
      : [...BONUS_KPI_SHORT_STAFF];
  const keptIndices: number[] = [];
  rawStaff.forEach((name, idx) => {
    if (!isExcludedFromReportsStaff(undefined, name)) {
      keptIndices.push(idx);
    }
  });
  const staffNames = keptIndices.map((idx) => rawStaff[idx] || BONUS_KPI_SHORT_STAFF[idx] || '');
  const rawRows =
    Array.isArray(raw.kpiRows) && raw.kpiRows.length > 0
      ? raw.kpiRows
      : cloneKpiRows(DEFAULT_CLOUD_KPI_ROWS);
  const needsFilter = keptIndices.length !== rawStaff.length;
  const kpiRows = rawRows.map((row) => ({
    ...row,
    values: needsFilter
      ? keptIndices.map((idx) => String(row.values?.[idx] ?? ''))
      : (Array.isArray(row.values) ? row.values : []).map((v) => String(v ?? '')),
    links: needsFilter
      ? keptIndices.map((idx) => String(row.links?.[idx] ?? ''))
      : (Array.isArray(row.links) ? row.links : []).map((l) => String(l ?? '')),
  }));
  return {
    kpiStaffNames: staffNames.length > 0 ? staffNames : [...BONUS_KPI_SHORT_STAFF],
    kpiRows,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

export function loadCachedBonusKpiForMonth(monthId: string): CloudBonusKpiPayload | null {
  if (!isValidBonusMonthId(monthId)) return null;
  try {
    const raw = window.localStorage.getItem(`${BONUS_KPI_MONTH_CACHE_PREFIX}${monthId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CloudBonusKpiPayload>;
    if (!parsed || !Array.isArray(parsed.kpiRows) || parsed.kpiRows.length === 0) return null;
    return sanitizeCloudKpiPayload(parsed);
  } catch {
    return null;
  }
}

export function saveCachedBonusKpiForMonth(
  monthId: string,
  payload: CloudBonusKpiPayload
): void {
  if (!isValidBonusMonthId(monthId)) return;
  try {
    const clean = sanitizeCloudKpiPayload(payload);
    window.localStorage.setItem(
      `${BONUS_KPI_MONTH_CACHE_PREFIX}${monthId}`,
      JSON.stringify(clean)
    );
  } catch {
    // Ignore storage quota errors
  }
}

function parseBonusKpiFromFirestoreDoc(
  data: Record<string, unknown>
): CloudBonusKpiPayload | null {
  if (typeof data.payloadJson !== 'string' || !data.payloadJson.trim()) return null;
  try {
    const parsed = JSON.parse(data.payloadJson) as Partial<CloudBonusKpiPayload>;
    if (!parsed || !Array.isArray(parsed.kpiRows) || parsed.kpiRows.length === 0) return null;
    return sanitizeCloudKpiPayload(parsed);
  } catch {
    return null;
  }
}

export async function fetchBonusKpiMonthFromCloud(
  monthId: string
): Promise<CloudBonusKpiPayload | null> {
  if (!isValidBonusMonthId(monthId)) return null;
  const ref = doc(db, 'bonus_kpi_months', monthId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const parsed = parseBonusKpiFromFirestoreDoc(snap.data() as Record<string, unknown>);
    if (parsed) {
      saveCachedBonusKpiForMonth(monthId, parsed);
    }
    return parsed;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `bonus_kpi_months/${monthId}`);
    return null;
  }
}

export function subscribeBonusKpiMonth(
  monthId: string,
  onData: (payload: CloudBonusKpiPayload | null) => void,
  onError?: (error: unknown) => void
): () => void {
  if (!isValidBonusMonthId(monthId)) return () => {};
  const ref = doc(db, 'bonus_kpi_months', monthId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const parsed = parseBonusKpiFromFirestoreDoc(snap.data() as Record<string, unknown>);
      if (parsed) {
        saveCachedBonusKpiForMonth(monthId, parsed);
      }
      onData(parsed);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, `bonus_kpi_months/${monthId}`);
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export async function saveBonusKpiMonthToCloud(
  monthId: string,
  payload: CloudBonusKpiPayload,
  actor?: { code?: string; name?: string }
): Promise<{ synced: boolean; errorMessage?: string }> {
  if (!isValidBonusMonthId(monthId)) {
    return { synced: false, errorMessage: 'Mã tháng không hợp lệ.' };
  }

  const sanitized = sanitizeCloudKpiPayload({
    ...payload,
    updatedAt: new Date().toISOString(),
  });
  saveCachedBonusKpiForMonth(monthId, sanitized);

  const payloadJson = JSON.stringify(sanitized);
  if (payloadJson.length > 240_000) {
    return {
      synced: false,
      errorMessage: 'Dữ liệu Báo cáo KPI vượt quá giới hạn dung lượng đám mây.',
    };
  }

  const { year, month } = parseBonusMonthYear(monthId);
  const user = auth.currentUser;
  const cleanActorCode =
    (actor?.code || user?.email?.split('@')[0] || 'HT23')
      .replace(/[^A-Za-z0-9_-]/g, '')
      .slice(0, 32) || 'HT23';
  const actorUid = user ? user.uid : `staff_${cleanActorCode}`;

  const commitWrite = async () => {
    const ref = doc(db, 'bonus_kpi_months', monthId);
    const existingSnap = await getDoc(ref);
    const batch = writeBatch(db);
    if (existingSnap.exists()) {
      batch.update(ref, {
        payloadJson,
        updatedByCode: cleanActorCode,
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(ref, {
        monthId,
        year,
        month,
        payloadJson,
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
    if (user) {
      try {
        await user.getIdToken(true);
        await commitWrite();
        return { synced: true };
      } catch (err) {
        console.error('saveBonusKpiMonthToCloud error:', err ?? firstErr);
        return {
          synced: false,
          errorMessage: 'Đã lưu tạm trên máy, nhưng chưa đồng bộ được Báo cáo KPI lên đám mây.',
        };
      }
    }
    console.error('saveBonusKpiMonthToCloud error:', firstErr);
    return {
      synced: false,
      errorMessage: 'Đã lưu tạm trên máy, nhưng chưa đồng bộ được Báo cáo KPI lên đám mây.',
    };
  }
}

export function buildInitialBonusFallback(): LiveBonusData {
  const currentMonthId = getCurrentMonthIdLocalVN();
  const initialKpi = loadCachedBonusKpiForMonth(currentMonthId) || buildDefaultCloudKpiData();
  return sanitizeBonusDataForReports({
    combo: INITIAL_BONUS_STORE.combo,
    comboStaffSummary: [
      { name: 'Nguyễn Thị Hà Trang', reward: 180000, count: 6 },
      { name: 'Võ Hồng Thu', reward: 120000, count: 3 },
      { name: 'Đỗ Khánh Quỳnh', reward: 80000, count: 2 },
      { name: 'Lê Nguyễn Khả Nhi', reward: 40000, count: 1 },
      { name: 'Nguyễn Thị Trúc Vy', reward: 40000, count: 1 },
    ],
    bill: INITIAL_BONUS_STORE.bill,
    billStaffSummary: [
      { name: 'Nguyễn Thị Hà Trang', reward: 430331, count: 2 },
      { name: 'Đỗ Khánh Quỳnh', reward: 257173, count: 2 },
      { name: 'Võ Hồng Thu', reward: 141782, count: 1 },
      { name: 'Lê Nguyễn Khả Nhi', reward: 0, count: 0 },
      { name: 'Nguyễn Thị Trúc Vy', reward: 0, count: 0 },
    ],
    vntt: INITIAL_BONUS_STORE.vntt,
    kpiStaffNames: initialKpi.kpiStaffNames,
    kpiRows: initialKpi.kpiRows,
    kpiTiktok: [],
    kpiTiktokSheetName: BONUS_SHEET_NAMES.kpiTiktok,
    vongKieng: [],
    vongKiengSheetName: BONUS_SHEET_NAMES.vongKieng,
    voucherSn: INITIAL_BONUS_STORE.voucherSn,
    voucherStaffOptions: ['Lê Nguyễn Khả Nhi', 'Võ Hồng Thu', 'Nguyễn Thị Hà Trang'],
    thuCuMoi: INITIAL_BONUS_STORE.thuCuMoi,
    thuCuStaffOptions: [
      'Nguyễn Thị Trúc Vy',
      'Lê Nguyễn Khả Nhi',
      'Võ Hồng Thu',
      'Nguyễn Thị Hà Trang',
    ],
    monthId: currentMonthId,
    lastSyncedAt: null,
  });
}
