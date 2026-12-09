import { REPORT_SHEET_IMPORT_URL as REPORT_API_URL } from './sheetImportApi';
import {
  BONUS_KPI_SHORT_STAFF,
  BONUS_STAFF_LIST,
  INITIAL_BONUS_STORE,
  type BillBonusRecord,
  type ComboBonusRecord,
  type ThuCuMoiRecord,
  type VnttCategory,
  type VnttRecord,
  type VoucherSnRecord,
} from '../data/bonusReportData';

const BONUS_LIVE_CACHE_KEY = 'ht23_bonus_live_cache_v1';
const BONUS_MONTH_OVERRIDE_KEY = 'ht23_bonus_month_override_v1';

export const BONUS_SHEET_NAMES = {
  combo: 'BÁO CÁO THƯỞNG COMBO',
  bill: 'BÁO CÁO THƯỞNG BILL',
  vntt: 'BÁO CÁO VNTT TTP',
  kpi: 'BÁO CÁO KPI',
  voucherSn: 'VOUCHER SN',
  thuCuMoi: 'THU CŨ MỚI',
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
  voucherSn: VoucherSnRecord[];
  voucherStaffOptions: string[];
  thuCuMoi: ThuCuMoiRecord[];
  thuCuStaffOptions: string[];
  monthId?: string; // YYYY-MM automatically detected from invoices/dates in Bonus sheets
  lastSyncedAt: string | null;
}

function toText(v: unknown): string {
  if (v === null || v === undefined) return '';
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
  const s = toText(val);
  if (!s) return '';
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  return s;
}

function getCurrentMonthIdLocalVN(): string {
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
  data: Pick<LiveBonusData, 'combo' | 'bill' | 'vntt' | 'voucherSn' | 'thuCuMoi'>,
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
    const raw = localStorage.getItem(BONUS_MONTH_OVERRIDE_KEY);
    return isValidBonusMonthId(raw) ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function saveBonusMonthOverride(monthId: string | null): void {
  try {
    if (!monthId || !isValidBonusMonthId(monthId)) {
      localStorage.removeItem(BONUS_MONTH_OVERRIDE_KEY);
    } else {
      localStorage.setItem(BONUS_MONTH_OVERRIDE_KEY, monthId.trim());
    }
  } catch {
    // ignore storage errors
  }
}

export function resolveBonusMonthInfo(
  bonusData?: LiveBonusData,
  manualOverride?: string | null
): { monthId: string; detectedMonthId: string; source: 'auto' | 'manual' } {
  const detectedMonthId =
    bonusData && isValidBonusMonthId(bonusData.monthId)
      ? bonusData.monthId
      : bonusData
      ? detectBonusMonthId(bonusData)
      : getCurrentMonthIdLocalVN();

  const overrideVal =
    manualOverride !== undefined ? manualOverride : loadBonusMonthOverride();
  if (isValidBonusMonthId(overrideVal)) {
    return {
      monthId: overrideVal,
      detectedMonthId,
      source: 'manual',
    };
  }
  return {
    monthId: detectedMonthId,
    detectedMonthId,
    source: 'auto',
  };
}

async function fetchSheetGrid(sheetName: string): Promise<unknown[][]> {
  const url = `${REPORT_API_URL}?sheet=${encodeURIComponent(sheetName)}`;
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

function findLastHeaderCol(headerRow: unknown[], keyword: string, fallback: number): number {
  let last = -1;
  const target = keyword.toLowerCase();
  for (let i = 0; i < headerRow.length; i++) {
    if (toText(headerRow[i]).toLowerCase() === target) {
      last = i;
    }
  }
  return last >= 0 ? last : fallback;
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
      idx > startCol + 6 &&
      toText(cell).toLowerCase() === 'nhân viên' &&
      toText(header[idx + 1]).toLowerCase() === 'thưởng'
  );

  const records: ComboBonusRecord[] = [];
  for (let rIdx = 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx] || [];
    const hoaDon = toText(r[startCol]);
    const khachHang = toText(r[startCol + 1]);
    if (!hoaDon && !khachHang) continue;
    const slCombo = toNumber(r[startCol + 6]);
    if (!hoaDon) continue;
    records.push({
      id: `cb-${rIdx}-${hoaDon}`,
      hoaDon,
      khachHang,
      sp10K: toText(r[startCol + 2]),
      sp14K: toText(r[startCol + 3]),
      sp18K: toText(r[startCol + 4]),
      charm24K: toText(r[startCol + 5]),
      slCombo: slCombo || 1,
      nhanVien: normalizeStaffName(toText(r[startCol + 7])),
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
      idx > startCol + 6 &&
      toText(cell).toLowerCase() === 'nhân viên' &&
      toText(header[idx + 1]).toLowerCase() === 'thưởng'
  );

  const records: BillBonusRecord[] = [];
  for (let rIdx = 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx] || [];
    const hoaDon = toText(r[startCol]);
    if (!hoaDon) continue;
    const val15to25 = toNumber(r[startCol + 3]);
    const valOver25 = toNumber(r[startCol + 5]);
    const giaTriBill = valOver25 || val15to25;
    if (giaTriBill <= 0) continue;
    records.push({
      id: `bl-${rIdx}-${hoaDon}`,
      hoaDon,
      maHang: toText(r[startCol + 2]),
      giaTriBill,
      nhanVien: normalizeStaffName(toText(r[startCol + 7])),
    });
  }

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

function parseVnttSheet(rows: unknown[][]): VnttRecord[] {
  if (rows.length < 3) return [];
  const headerRow = rows[1] || [];
  const blockStarts: number[] = [];
  for (let i = 0; i < headerRow.length; i++) {
    if (toText(headerRow[i]).toLowerCase() === 'hoá đơn') {
      blockStarts.push(i);
    }
  }

  // Block 3 (index 2 -> col 32) contains line-item SKUs per invoice so we can combine all SKUs & categories cleanly;
  // fallback to last block (col 48) if fewer blocks exist
  const lineBlock = blockStarts.length >= 3 ? blockStarts[2] : blockStarts[blockStarts.length - 1] ?? 32;
  const dedupBlock = blockStarts.length >= 4 ? blockStarts[3] : -1;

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

  for (let rIdx = 2; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx] || [];
    const hoaDon = toText(r[lineBlock]);
    if (!hoaDon) continue;

    const sku = toText(r[lineBlock + 1]);
    const khachHang = toText(r[lineBlock + 2]);
    // 5 VNTT weight cols (+3..+7), 4 TTP weight cols (+8..+11), 1 LN col (+12)
    let vnttQty = 0;
    for (let c = 3; c <= 7; c++) vnttQty += toNumber(r[lineBlock + c]);
    let ttpQty = 0;
    for (let c = 8; c <= 11; c++) ttpQty += toNumber(r[lineBlock + c]);
    const lnQty = toNumber(r[lineBlock + 12]);
    const rowQty = vnttQty + ttpQty + lnQty;
    const thanhTien = toNumber(r[lineBlock + 13]);
    const nhanVien = normalizeStaffName(toText(r[lineBlock + 14]));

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

  // Fallback / reconcile with dedup block if lineBlock missed any invoice
  if (dedupBlock >= 0) {
    for (let rIdx = 2; rIdx < rows.length; rIdx++) {
      const r = rows[rIdx] || [];
      const hoaDon = toText(r[dedupBlock]);
      if (!hoaDon) continue;
      if (!byInvoice.has(hoaDon)) {
        const sku = toText(r[dedupBlock + 1]);
        const khachHang = toText(r[dedupBlock + 2]);
        let vnttQty = 0;
        for (let c = 3; c <= 7; c++) vnttQty += toNumber(r[dedupBlock + c]);
        let ttpQty = 0;
        for (let c = 8; c <= 11; c++) ttpQty += toNumber(r[dedupBlock + c]);
        const lnQty = toNumber(r[dedupBlock + 12]);
        byInvoice.set(hoaDon, {
          hoaDon,
          skus: sku ? [sku] : [],
          khachHang,
          hasVntt: vnttQty > 0,
          hasTtp: ttpQty > 0,
          hasLn: lnQty > 0,
          soLuong: vnttQty + ttpQty + lnQty || 1,
          thanhTien: toNumber(r[dedupBlock + 13]),
          nhanVien: normalizeStaffName(toText(r[dedupBlock + 14])),
        });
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

export async function fetchAllBonusSheets(): Promise<LiveBonusData> {
  const [comboRows, billRows, vnttRows, kpiRowsRaw, voucherRows, thuCuRows] =
    await Promise.all([
      fetchSheetGrid(BONUS_SHEET_NAMES.combo),
      fetchSheetGrid(BONUS_SHEET_NAMES.bill),
      fetchSheetGrid(BONUS_SHEET_NAMES.vntt),
      fetchSheetGrid(BONUS_SHEET_NAMES.kpi),
      fetchSheetGrid(BONUS_SHEET_NAMES.voucherSn),
      fetchSheetGrid(BONUS_SHEET_NAMES.thuCuMoi),
    ]);

  const comboParsed = parseComboSheet(comboRows);
  const billParsed = parseBillSheet(billRows);
  const vnttParsed = parseVnttSheet(vnttRows);
  const kpiParsed = parseKpiSheet(kpiRowsRaw);
  const voucherParsed = parseVoucherSnSheet(voucherRows);
  const thuCuParsed = parseThuCuMoiSheet(thuCuRows);

  const kpiHeaderTexts = kpiRowsRaw
    .slice(0, 2)
    .flatMap((row) => (Array.isArray(row) ? row.map((c) => toText(c)) : []))
    .filter(Boolean);

  const detectedMonthId = detectBonusMonthId(
    {
      combo: comboParsed.records,
      bill: billParsed.records,
      vntt: vnttParsed,
      voucherSn: voucherParsed.records,
      thuCuMoi: thuCuParsed.records,
    },
    kpiHeaderTexts
  );

  return {
    combo: comboParsed.records,
    comboStaffSummary: comboParsed.staffSummary,
    bill: billParsed.records,
    billStaffSummary: billParsed.staffSummary,
    vntt: vnttParsed,
    kpiStaffNames: kpiParsed.staffNames,
    kpiRows: kpiParsed.kpiRows,
    voucherSn: voucherParsed.records,
    voucherStaffOptions: voucherParsed.staffOptions,
    thuCuMoi: thuCuParsed.records,
    thuCuStaffOptions: thuCuParsed.staffOptions,
    monthId: detectedMonthId,
    lastSyncedAt: new Date().toISOString(),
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

export function loadCachedBonusData(): LiveBonusData | null {
  try {
    const raw = localStorage.getItem(BONUS_LIVE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LiveBonusData;
    if (!parsed || !Array.isArray(parsed.combo)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedBonusData(data: LiveBonusData): void {
  try {
    localStorage.setItem(BONUS_LIVE_CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignore storage errors
  }
}

export function buildInitialBonusFallback(): LiveBonusData {
  return {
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
    kpiStaffNames: [...BONUS_KPI_SHORT_STAFF],
    kpiRows: [],
    voucherSn: INITIAL_BONUS_STORE.voucherSn,
    voucherStaffOptions: ['Lê Nguyễn Khả Nhi', 'Võ Hồng Thu', 'Nguyễn Thị Hà Trang'],
    thuCuMoi: INITIAL_BONUS_STORE.thuCuMoi,
    thuCuStaffOptions: [
      'Nguyễn Thị Trúc Vy',
      'Lê Nguyễn Khả Nhi',
      'Võ Hồng Thu',
      'Nguyễn Thị Hà Trang',
    ],
    monthId: detectBonusMonthId({
      combo: INITIAL_BONUS_STORE.combo,
      bill: INITIAL_BONUS_STORE.bill,
      vntt: INITIAL_BONUS_STORE.vntt,
      voucherSn: INITIAL_BONUS_STORE.voucherSn,
      thuCuMoi: INITIAL_BONUS_STORE.thuCuMoi,
    }),
    lastSyncedAt: null,
  };
}
