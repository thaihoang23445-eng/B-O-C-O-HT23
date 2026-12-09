import * as XLSX from 'xlsx';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
  type DocumentSnapshot,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { ensureScheduleMembership } from './scheduleApi';
import type {
  InventoryCheckOverride,
  InventoryDatasetMeta,
  InventoryDiscrepancyType,
  InventoryItem,
} from '../types/inventory';

export const DEFAULT_INVENTORY_CSV_PATH = '/assets/aistudio/KI_M_H_NG_HT23_b125cfe8';

const INVENTORY_CHECKS_KEY = 'ht23_inventory_checks_v2';
const INVENTORY_EXTRAS_KEY = 'ht23_inventory_extras_v2';
const INVENTORY_DATASET_KEY = 'ht23_inventory_dataset_v2';
const INVENTORY_DATASET_REV_KEY = 'ht23_inventory_dataset_rev_v2';

const INVENTORY_STORE_ID = 'ht23';
const INVENTORY_CHUNK_SIZE = 250;
const INVENTORY_MAX_CHUNKS = 40;

export function normalizeBarcode(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFC')
    .trim()
    .toUpperCase();
}

/**
 * Extracts a clean product barcode from either a direct barcode string
 * (e.g. "EN2601963") or a QR code URL (e.g. "https://domain.vn/qr/EN2601963?ref=1" -> "EN2601963").
 * When the scanned text contains '/', takes the final path segment after the last '/'.
 */
export function extractScannedBarcode(raw: unknown): {
  code: string;
  fromUrl: boolean;
  rawText: string;
} {
  const rawText = String(raw ?? '').normalize('NFC').trim();
  if (!rawText) {
    return { code: '', fromUrl: false, rawText: '' };
  }

  if (rawText.includes('/')) {
    const withoutQuery = rawText.split(/[?#]/)[0] || rawText;
    const trimmedPath = withoutQuery.replace(/\/+$/, '');
    const lastSlashIdx = trimmedPath.lastIndexOf('/');
    if (lastSlashIdx >= 0) {
      const segment = trimmedPath.slice(lastSlashIdx + 1).trim();
      if (segment) {
        let decoded = segment;
        try {
          decoded = decodeURIComponent(segment);
        } catch {
          decoded = segment;
        }
        return {
          code: decoded.normalize('NFC').trim().toUpperCase(),
          fromUrl: true,
          rawText,
        };
      }
    }
  }

  return {
    code: rawText.toUpperCase(),
    fromUrl: false,
    rawText,
  };
}

export function formatNowVN(): string {
  const now = new Date();
  const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = vn.getUTCFullYear();
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const min = String(vn.getUTCMinutes()).padStart(2, '0');
  const ss = String(vn.getUTCSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss}`;
}

export function parseVNDecimal(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const s = String(raw ?? '').trim();
  if (!s) return 0;
  let normalized = s.replace(/\s+/g, '');
  if (normalized.includes(',') && normalized.includes('.')) {
    normalized = normalized.replace(/\./g, '').replace(',', '.');
  } else if (normalized.includes(',')) {
    normalized = normalized.replace(',', '.');
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : 0;
}

export function parseInteger(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw) : 0;
  const s = String(raw ?? '').trim();
  if (!s) return 0;
  const digits = s.replace(/[^\d-]/g, '');
  const n = Number(digits);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

export function getDiscrepancyType(item: InventoryItem): InventoryDiscrepancyType {
  if (item.isExtra) return 'extra';
  const slTon = Math.max(0, item.soLuong);
  const slKiem = Math.max(0, item.slKiem);
  if (slKiem === 0) return 'unscanned';
  if (slKiem === slTon) return 'matched';
  if (slKiem < slTon) return 'shortage';
  return 'overage';
}

export function getDiscrepancyDiff(item: InventoryItem): number {
  if (item.isExtra) return item.slKiem || 1;
  return (item.slKiem || 0) - (item.soLuong || 0);
}

/**
 * RFC 4180 CSV parser supporting quoted fields, embedded commas, and CRLF/LF line endings.
 */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const cleanText = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (cleanText[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (cleanText[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

interface DetectedColumns {
  stt: number;
  barcode: number;
  maHang: number;
  tenHang: number;
  thongTinSp: number;
  ho: number;
  nhomGia: number;
  loai: number;
  size: number;
  mau: number;
  soLuong: number;
  ttl: number;
  tlDa: number;
  tlv: number;
  giaBan: number;
  giaCong: number;
  ghiChu2Nl: number;
}

const DEFAULT_HT23_COLS: DetectedColumns = {
  stt: 0,
  barcode: 1,
  maHang: 2,
  tenHang: 3,
  thongTinSp: 4,
  ho: 5,
  nhomGia: 6,
  loai: 7,
  size: 8,
  mau: 9,
  soLuong: 10,
  ttl: 11,
  tlDa: 12,
  tlv: 13,
  giaBan: 14,
  giaCong: 15,
  ghiChu2Nl: 16,
};

function detectColumnsFromHeader(rows: unknown[][]): DetectedColumns {
  for (let r = 0; r < Math.min(rows.length, 25); r++) {
    const row = rows[r];
    if (!Array.isArray(row)) continue;
    const norm = row.map((c) =>
      String(c ?? '')
        .normalize('NFC')
        .trim()
        .toUpperCase()
    );
    const barcodeIdx = norm.findIndex(
      (h) => h === 'BARCODE' || h === 'MÃ VẠCH' || h === 'MA VACH' || h === 'MÃ QR' || h === 'QR'
    );
    if (barcodeIdx < 0) continue;

    // Also inspect the row right above (Huy Thành sheets put "NHÓM GIÁ" one row above)
    const prevRow = r > 0 && Array.isArray(rows[r - 1])
      ? rows[r - 1].map((c) => String(c ?? '').normalize('NFC').trim().toUpperCase())
      : [];

    const findCol = (candidates: string[], fallback: number): number => {
      for (const cand of candidates) {
        const idx = norm.findIndex((h) => h === cand || h.includes(cand));
        if (idx >= 0) return idx;
        const pIdx = prevRow.findIndex((h) => h === cand || h.includes(cand));
        if (pIdx >= 0) return pIdx;
      }
      return fallback;
    };

    return {
      stt: findCol(['STT'], 0),
      barcode: barcodeIdx,
      maHang: findCol(['MÃ HÀNG', 'MA HANG', 'MÃ SP'], barcodeIdx + 1),
      tenHang: findCol(['TÊN HÀNG', 'TEN HANG', 'TÊN SP'], barcodeIdx + 2),
      thongTinSp: findCol(['THÔNG TIN SP', 'THONG TIN'], 4),
      ho: findCol(['HỌ'], 5),
      nhomGia: findCol(['NHÓM GIÁ', 'NHOM GIA'], 6),
      loai: findCol(['LOẠI', 'LOAI', 'NHÓM HÀNG'], 7),
      size: findCol(['SIZE', 'NI'], 8),
      mau: findCol(['MÀU', 'MAU'], 9),
      soLuong: findCol(['SL', 'SỐ LƯỢNG', 'SO LUONG'], 10),
      ttl: findCol(['TTL'], 11),
      tlDa: findCol(['TL ĐÁ', 'TL DA'], 12),
      tlv: findCol(['TLV', 'TL VÀNG'], 13),
      giaBan: findCol(['GIÁ BÁN', 'GIA BAN', 'ĐƠN GIÁ'], 14),
      giaCong: findCol(['GIÁ CÔNG', 'GIA CONG'], 15),
      ghiChu2Nl: findCol(['GHI CHÚ', 'GHI CHU'], 16),
    };
  }
  return DEFAULT_HT23_COLS;
}

/**
 * Parses 2D rows from Huy Thành HT23 Excel/CSV stock files ("TỒN KHO HÀNG HOÁ" / "KIỂM HÀNG HT23")
 * as well as custom Excel stock sheets.
 */
export function parseInventoryRows(
  rows: unknown[][],
  fileName = 'KIỂM HÀNG HT23 (Mặc định)'
): { items: InventoryItem[]; meta: InventoryDatasetMeta } {
  const meta: InventoryDatasetMeta = {
    title: 'TỒN KHO HÀNG HOÁ',
    fileName,
    reportDate: '',
    warehouseCode: '23',
    warehouseName: 'HT 23',
    importedAt: formatNowVN(),
  };

  const cols = detectColumnsFromHeader(rows);
  const items: InventoryItem[] = [];
  const seenBarcodes = new Map<string, number>();

  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const row = rows[rIdx];
    if (!Array.isArray(row) || row.length === 0) continue;

    const c0 = String(row[0] ?? '').normalize('NFC').trim();
    const c1 = String(row[1] ?? '').normalize('NFC').trim();
    const c2 = String(row[2] ?? '').normalize('NFC').trim();
    const c3 = String(row[3] ?? '').normalize('NFC').trim();
    const c4 = String(row[4] ?? '').normalize('NFC').trim();

    if (rIdx < 10) {
      if (c2.toUpperCase().includes('TỒN KHO')) meta.title = c2;
      if (c2.toLowerCase().startsWith('ngày')) meta.reportDate = c2;
      if (c1.toUpperCase().startsWith('KHO')) {
        if (c2) meta.warehouseCode = c2;
        if (c3) meta.warehouseName = c3;
      }
    }

    if (row.every((cell) => String(cell ?? '').trim() === '')) continue;

    const bcCell = String(row[cols.barcode] ?? '').normalize('NFC').trim();
    const mhCell = String(row[cols.maHang] ?? '').normalize('NFC').trim();
    const thCell = String(row[cols.tenHang] ?? '').normalize('NFC').trim();
    const ttCell = String(row[cols.thongTinSp] ?? '').normalize('NFC').trim();

    const c0Upper = c0.toUpperCase();
    const bcUpper = bcCell.toUpperCase();
    const nhomCellUpper = String(row[cols.nhomGia] ?? '').trim().toUpperCase();

    if (
      c0Upper === 'STT' ||
      bcUpper === 'BARCODE' ||
      bcUpper === 'MÃ VẠCH' ||
      c1.toUpperCase().startsWith('KHO') ||
      nhomCellUpper === 'NHÓM GIÁ' ||
      c0Upper.startsWith('CÔNG TY') ||
      c0Upper.startsWith('SỐ 23/100') ||
      c2.toUpperCase().includes('TỒN KHO') ||
      c2.toLowerCase().startsWith('ngày ') ||
      c0Upper.startsWith('TỔNG') ||
      c1.toUpperCase().startsWith('TỔNG')
    ) {
      continue;
    }

    // Continuation line for wrapped THÔNG TIN SP in Huy Thành exports
    if (!c0 && !bcCell && !mhCell && !thCell && (ttCell || c4) && items.length > 0) {
      const prev = items[items.length - 1];
      const extraText = ttCell || c4;
      prev.thongTinSp = prev.thongTinSp ? `${prev.thongTinSp} ${extraText}` : extraText;
      continue;
    }

    const barcode = normalizeBarcode(bcCell);
    if (!barcode && !mhCell) continue;

    const sttNum = parseInteger(row[cols.stt]);
    const soLuong = Math.max(1, parseInteger(row[cols.soLuong]) || 1);
    const ttl = parseVNDecimal(row[cols.ttl]);
    const tlDa = parseVNDecimal(row[cols.tlDa]);
    const tlv = parseVNDecimal(row[cols.tlv]);
    const giaBan = parseInteger(row[cols.giaBan]);
    const giaCong = parseInteger(row[cols.giaCong]);
    const ghiChu2Nl = String(row[cols.ghiChu2Nl] ?? '').normalize('NFC').trim();

    const key = barcode || `ROW-${rIdx + 1}`;
    const dupCount = seenBarcodes.get(key) || 0;
    seenBarcodes.set(key, dupCount + 1);

    items.push({
      id: dupCount === 0 ? key : `${key}__${dupCount}`,
      stt: sttNum > 0 ? sttNum : items.length + 1,
      barcode,
      maHang: mhCell,
      tenHang: thCell,
      thongTinSp: ttCell,
      ho: String(row[cols.ho] ?? '').normalize('NFC').trim(),
      nhomGia: String(row[cols.nhomGia] ?? '').normalize('NFC').trim(),
      loai: String(row[cols.loai] ?? '').normalize('NFC').trim(),
      size: String(row[cols.size] ?? '').normalize('NFC').trim(),
      mau: String(row[cols.mau] ?? '').normalize('NFC').trim(),
      soLuong,
      ttl,
      tlDa,
      tlv,
      giaBan,
      giaCong,
      ghiChu2Nl,
      checked: false,
      slKiem: 0,
      nguoiKiem: '',
      thoiGianKiem: '',
      ghiChuKiem: '',
    });
  }

  return { items, meta };
}

export async function fetchDefaultInventoryCsv(): Promise<{
  items: InventoryItem[];
  meta: InventoryDatasetMeta;
}> {
  const res = await fetch(DEFAULT_INVENTORY_CSV_PATH, { cache: 'no-cache' });
  if (!res.ok) {
    throw new Error(`Không thể tải danh mục tồn kho HT23 (HTTP ${res.status}).`);
  }
  const text = await res.text();
  return parseInventoryRows(parseCsvRows(text), 'KIỂM HÀNG HT23 (Mặc định)');
}

export async function parseInventoryUploadedFile(file: File): Promise<{
  items: InventoryItem[];
  meta: InventoryDatasetMeta;
}> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = await file.text();
    return parseInventoryRows(parseCsvRows(text), file.name);
  }
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('File Excel không có sheet dữ liệu nào.');
  }
  const ws = wb.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true });
  return parseInventoryRows(rows, file.name);
}

export function loadInventoryCheckOverrides(): Record<string, InventoryCheckOverride> {
  try {
    const raw = localStorage.getItem(INVENTORY_CHECKS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, InventoryCheckOverride>)
      : {};
  } catch {
    return {};
  }
}

export function saveInventoryCheckOverrides(
  map: Record<string, InventoryCheckOverride>
): void {
  try {
    localStorage.setItem(INVENTORY_CHECKS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function loadInventoryExtraItems(): InventoryItem[] {
  try {
    const raw = localStorage.getItem(INVENTORY_EXTRAS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as InventoryItem[]) : [];
  } catch {
    return [];
  }
}

export function saveInventoryExtraItems(items: InventoryItem[]): void {
  try {
    localStorage.setItem(INVENTORY_EXTRAS_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Deletes all previously stored inventory check records, extra items, and uploaded datasets
 * so attaching a new inventory file starts completely clean.
 */
export function clearAllInventoryStorage(): void {
  try {
    const keysToRemove: string[] = [
      INVENTORY_CHECKS_KEY,
      INVENTORY_EXTRAS_KEY,
      INVENTORY_DATASET_KEY,
      INVENTORY_DATASET_REV_KEY,
    ];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('ht23_inventory_') && !keysToRemove.includes(k)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

export function loadSavedInventoryDatasetRevision(): number | null {
  try {
    const raw = localStorage.getItem(INVENTORY_DATASET_REV_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 1 ? Math.trunc(n) : null;
  } catch {
    return null;
  }
}

export function saveSavedInventoryDatasetRevision(rev: number): void {
  try {
    localStorage.setItem(INVENTORY_DATASET_REV_KEY, String(Math.max(1, Math.trunc(rev))));
  } catch {
    // ignore storage errors
  }
}

export function loadSavedInventoryDataset(): {
  items: InventoryItem[];
  meta: InventoryDatasetMeta;
} | null {
  try {
    const raw = localStorage.getItem(INVENTORY_DATASET_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      items?: unknown;
      meta?: InventoryDatasetMeta;
    };
    if (!parsed || !Array.isArray(parsed.items) || parsed.items.length === 0 || !parsed.meta) {
      return null;
    }
    return {
      items: parsed.items as InventoryItem[],
      meta: parsed.meta,
    };
  } catch {
    return null;
  }
}

export function saveSavedInventoryDataset(
  items: InventoryItem[],
  meta: InventoryDatasetMeta
): boolean {
  try {
    localStorage.removeItem(INVENTORY_DATASET_KEY);
    localStorage.setItem(INVENTORY_DATASET_KEY, JSON.stringify({ items, meta }));
    return true;
  } catch {
    try {
      localStorage.removeItem(INVENTORY_DATASET_KEY);
    } catch {
      // ignore
    }
    return false;
  }
}

export function clearSavedInventoryDataset(): void {
  try {
    localStorage.removeItem(INVENTORY_DATASET_KEY);
  } catch {
    // ignore storage errors
  }
}

// ==================== FIREBASE CLOUD STORAGE FOR INVENTORY ====================

export interface CloudInventorySnapshot {
  datasetMode: 'default' | 'custom';
  meta: InventoryDatasetMeta;
  datasetRevision: number;
  revision: number;
  baseItems: InventoryItem[] | null;
  checkOverrides: Record<string, InventoryCheckOverride>;
  extraItems: InventoryItem[];
}

export interface SaveInventoryCloudResult {
  synced: boolean;
  datasetRevision?: number;
  revision?: number;
  conflict?: boolean;
  reason?: 'permission-denied' | 'error';
  errorMessage?: string;
}

interface InventoryCheckCloudItem {
  barcode: string;
  checked: boolean;
  slKiem: number;
  nguoiKiem: string;
  thoiGianKiem: string;
  ghiChuKiem: string;
  updatedAt: number;
}

interface InventoryExtraCloudItem {
  id: string;
  stt: number;
  barcode: string;
  tenHang: string;
  slKiem: number;
  nguoiKiem: string;
  thoiGianKiem: string;
  ghiChuKiem: string;
}

interface InventoryDatasetCloudItem {
  id: string;
  stt: number;
  barcode: string;
  maHang: string;
  tenHang: string;
  thongTinSp: string;
  ho: string;
  nhomGia: string;
  loai: string;
  size: string;
  mau: string;
  soLuong: number;
  ttl: number;
  tlDa: number;
  tlv: number;
  giaBan: number;
  giaCong: number;
  ghiChu2Nl: string;
}

function sanitizeActorCode(raw?: string | null): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return cleaned || 'HT23';
}

function clampInt(value: unknown, min: number, max: number): number {
  const num = Math.round(Number(value));
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

function clampNum(value: unknown, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

function sanitizeMetaForFirestore(meta: InventoryDatasetMeta): InventoryDatasetMeta {
  return {
    title: String(meta.title ?? 'TỒN KHO HÀNG HOÁ').trim().slice(0, 160),
    fileName: (String(meta.fileName ?? '').trim() || 'KIỂM HÀNG HT23 (Mặc định)').slice(0, 200),
    reportDate: String(meta.reportDate ?? '').trim().slice(0, 80),
    warehouseCode: String(meta.warehouseCode ?? '23').trim().slice(0, 32),
    warehouseName: String(meta.warehouseName ?? 'HT 23').trim().slice(0, 80),
    importedAt: String(meta.importedAt ?? formatNowVN()).trim().slice(0, 40),
  };
}

function sanitizeCheckCloudItem(
  barcode: string,
  ov: InventoryCheckOverride
): InventoryCheckCloudItem | null {
  const cleanBarcode = normalizeBarcode(barcode).slice(0, 80);
  if (!cleanBarcode) return null;
  const slKiem = clampInt(ov.slKiem ?? 0, 0, 100000);
  return {
    barcode: cleanBarcode,
    checked: slKiem > 0,
    slKiem,
    nguoiKiem: String(ov.nguoiKiem ?? '').trim().slice(0, 100),
    thoiGianKiem: String(ov.thoiGianKiem ?? '').trim().slice(0, 40),
    ghiChuKiem: String(ov.ghiChuKiem ?? '').trim().slice(0, 500),
    updatedAt: clampNum(ov.updatedAt ?? Date.now(), 0, 9999999999999),
  };
}

function sanitizeExtraCloudItem(item: InventoryItem, idx: number): InventoryExtraCloudItem | null {
  const barcode = normalizeBarcode(item.barcode).slice(0, 80);
  if (!barcode) return null;
  const id = (String(item.id ?? '').trim() || `extra-${barcode}-${idx}`).slice(0, 128);
  return {
    id,
    stt: clampInt(item.stt ?? idx + 1, 0, 100000),
    barcode,
    tenHang: (String(item.tenHang ?? 'Mã thừa ngoài file Excel').trim() || 'Mã thừa ngoài file Excel').slice(0, 200),
    slKiem: clampInt(item.slKiem ?? 1, 0, 100000),
    nguoiKiem: String(item.nguoiKiem ?? '').trim().slice(0, 100),
    thoiGianKiem: String(item.thoiGianKiem ?? '').trim().slice(0, 40),
    ghiChuKiem: String(item.ghiChuKiem ?? '').trim().slice(0, 500),
  };
}

function hydrateExtraItem(raw: Partial<InventoryExtraCloudItem>, idx: number): InventoryItem | null {
  const barcode = normalizeBarcode(raw.barcode);
  if (!barcode) return null;
  const slKiem = clampInt(raw.slKiem ?? 1, 0, 100000);
  return {
    id: String(raw.id ?? `extra-${barcode}-${idx}`).trim().slice(0, 128) || `extra-${barcode}-${idx}`,
    stt: clampInt(raw.stt ?? idx + 1, 0, 100000),
    barcode,
    maHang: '',
    tenHang: String(raw.tenHang ?? 'Mã thừa ngoài file Excel').trim() || 'Mã thừa ngoài file Excel',
    thongTinSp: '',
    ho: '',
    nhomGia: '',
    loai: 'NGOÀI EXCEL',
    size: '',
    mau: '',
    soLuong: 0,
    ttl: 0,
    tlDa: 0,
    tlv: 0,
    giaBan: 0,
    giaCong: 0,
    ghiChu2Nl: '',
    checked: slKiem > 0,
    slKiem,
    nguoiKiem: String(raw.nguoiKiem ?? '').trim(),
    thoiGianKiem: String(raw.thoiGianKiem ?? '').trim(),
    ghiChuKiem: String(raw.ghiChuKiem ?? '').trim(),
    isExtra: true,
  };
}

function sanitizeDatasetCloudItem(item: InventoryItem, idx: number): InventoryDatasetCloudItem {
  return {
    id: (String(item.id ?? '').trim() || `row-${idx + 1}`).slice(0, 128),
    stt: clampInt(item.stt ?? idx + 1, 0, 100000),
    barcode: normalizeBarcode(item.barcode).slice(0, 80),
    maHang: String(item.maHang ?? '').trim().slice(0, 120),
    tenHang: String(item.tenHang ?? '').trim().slice(0, 200),
    thongTinSp: String(item.thongTinSp ?? '').trim().slice(0, 300),
    ho: String(item.ho ?? '').trim().slice(0, 80),
    nhomGia: String(item.nhomGia ?? '').trim().slice(0, 80),
    loai: String(item.loai ?? '').trim().slice(0, 80),
    size: String(item.size ?? '').trim().slice(0, 40),
    mau: String(item.mau ?? '').trim().slice(0, 60),
    soLuong: clampInt(item.soLuong ?? 1, 0, 100000),
    ttl: clampNum(item.ttl ?? 0, 0, 1000000),
    tlDa: clampNum(item.tlDa ?? 0, 0, 1000000),
    tlv: clampNum(item.tlv ?? 0, 0, 1000000),
    giaBan: clampNum(item.giaBan ?? 0, 0, 100000000000),
    giaCong: clampNum(item.giaCong ?? 0, 0, 100000000000),
    ghiChu2Nl: String(item.ghiChu2Nl ?? '').trim().slice(0, 300),
  };
}

function hydrateDatasetItem(raw: Partial<InventoryDatasetCloudItem>, idx: number): InventoryItem {
  return {
    id: String(raw.id ?? `row-${idx + 1}`).trim() || `row-${idx + 1}`,
    stt: clampInt(raw.stt ?? idx + 1, 0, 100000),
    barcode: normalizeBarcode(raw.barcode),
    maHang: String(raw.maHang ?? '').trim(),
    tenHang: String(raw.tenHang ?? '').trim(),
    thongTinSp: String(raw.thongTinSp ?? '').trim(),
    ho: String(raw.ho ?? '').trim(),
    nhomGia: String(raw.nhomGia ?? '').trim(),
    loai: String(raw.loai ?? '').trim(),
    size: String(raw.size ?? '').trim(),
    mau: String(raw.mau ?? '').trim(),
    soLuong: clampInt(raw.soLuong ?? 1, 0, 100000),
    ttl: clampNum(raw.ttl ?? 0, 0, 1000000),
    tlDa: clampNum(raw.tlDa ?? 0, 0, 1000000),
    tlv: clampNum(raw.tlv ?? 0, 0, 1000000),
    giaBan: clampNum(raw.giaBan ?? 0, 0, 100000000000),
    giaCong: clampNum(raw.giaCong ?? 0, 0, 100000000000),
    ghiChu2Nl: String(raw.ghiChu2Nl ?? '').trim(),
    checked: false,
    slKiem: 0,
    nguoiKiem: '',
    thoiGianKiem: '',
    ghiChuKiem: '',
  };
}

function chunkItems<T>(items: T[]): T[][] {
  const maxTotal = INVENTORY_CHUNK_SIZE * INVENTORY_MAX_CHUNKS;
  const capped = items.slice(0, maxTotal);
  const chunks: T[][] = [];
  for (let i = 0; i < capped.length; i += INVENTORY_CHUNK_SIZE) {
    chunks.push(capped.slice(i, i + INVENTORY_CHUNK_SIZE));
  }
  return chunks;
}

async function readChunkCollection<T>(
  collectionName: string,
  chunkCount: number
): Promise<T[]> {
  const safeCount = clampInt(chunkCount, 0, INVENTORY_MAX_CHUNKS);
  if (safeCount === 0) return [];
  const snaps = await Promise.all(
    Array.from({ length: safeCount }, (_, idx) =>
      getDoc(doc(db, collectionName, `${INVENTORY_STORE_ID}_${idx}`))
    )
  );
  const merged: T[] = [];
  for (const snap of snaps) {
    if (!snap.exists()) continue;
    const data = snap.data() as Record<string, unknown>;
    const rawItems = Array.isArray(data.items) ? data.items : [];
    for (const item of rawItems) {
      if (item && typeof item === 'object') {
        merged.push(item as T);
      }
    }
  }
  return merged;
}

function stageChunkWrites<T>(
  batch: ReturnType<typeof writeBatch>,
  collectionName: string,
  chunks: T[][],
  prevChunkCount: number,
  existingChunkSnaps: DocumentSnapshot[],
  actorUid: string,
  canDeleteTrailing: boolean
): void {
  for (let i = 0; i < chunks.length; i++) {
    const chunkId = `${INVENTORY_STORE_ID}_${i}`;
    const chunkRef = doc(db, collectionName, chunkId);
    if (existingChunkSnaps[i]?.exists()) {
      batch.update(chunkRef, {
        items: chunks[i],
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(chunkRef, {
        chunkId,
        storeId: INVENTORY_STORE_ID,
        chunkIndex: i,
        items: chunks[i],
        updatedByUid: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  for (let i = chunks.length; i < prevChunkCount; i++) {
    if (existingChunkSnaps[i]?.exists()) {
      const trailingRef = doc(db, collectionName, `${INVENTORY_STORE_ID}_${i}`);
      if (canDeleteTrailing) {
        batch.delete(trailingRef);
      } else {
        batch.update(trailingRef, {
          items: [],
          updatedByUid: actorUid,
          updatedAt: serverTimestamp(),
        });
      }
    }
  }
}

function mapCloudWriteError(error: unknown, path: string): SaveInventoryCloudResult {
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
      errorMessage: 'Chưa có quyền đồng bộ dữ liệu kiểm kê lên đám mây.',
    };
  }

  return {
    synced: false,
    reason: 'error',
    errorMessage: 'Không thể đồng bộ kiểm kê lên đám mây lúc này, kiểm tra lại kết nối mạng.',
  };
}

export function subscribeInventoryFromCloud(
  onData: (snapshot: CloudInventorySnapshot | null) => void,
  onError?: (error: unknown) => void
): () => void {
  const statePath = `store_inventory_state/${INVENTORY_STORE_ID}`;
  const stateRef = doc(db, 'store_inventory_state', INVENTORY_STORE_ID);
  let activeFetchId = 0;
  let lastDatasetRevLoaded: number | null = null;
  let cachedDatasetItems: InventoryItem[] | null = null;

  return onSnapshot(
    stateRef,
    (snap) => {
      if (!snap.exists()) {
        lastDatasetRevLoaded = null;
        cachedDatasetItems = null;
        onData(null);
        return;
      }

      const data = snap.data() as Record<string, unknown>;
      const datasetMode: 'default' | 'custom' =
        data.datasetMode === 'custom' ? 'custom' : 'default';
      const datasetRevision = clampInt(data.datasetRevision ?? 1, 1, 1000000000);
      const revision = clampInt(data.revision ?? 1, 1, 1000000000);
      const datasetChunkCount = clampInt(data.datasetChunkCount ?? 0, 0, INVENTORY_MAX_CHUNKS);
      const checksChunkCount = clampInt(data.checksChunkCount ?? 0, 0, INVENTORY_MAX_CHUNKS);
      const extrasChunkCount = clampInt(data.extrasChunkCount ?? 0, 0, INVENTORY_MAX_CHUNKS);

      const meta = sanitizeMetaForFirestore({
        title: String(data.title ?? 'TỒN KHO HÀNG HOÁ'),
        fileName: String(data.fileName ?? 'KIỂM HÀNG HT23 (Mặc định)'),
        reportDate: String(data.reportDate ?? ''),
        warehouseCode: String(data.warehouseCode ?? '23'),
        warehouseName: String(data.warehouseName ?? 'HT 23'),
        importedAt: String(data.importedAt ?? formatNowVN()),
      });

      const needDatasetFetch =
        datasetMode === 'custom' &&
        datasetChunkCount > 0 &&
        (lastDatasetRevLoaded !== datasetRevision || !cachedDatasetItems);

      const fetchId = ++activeFetchId;

      void Promise.all([
        needDatasetFetch
          ? readChunkCollection<Partial<InventoryDatasetCloudItem>>(
              'store_inventory_dataset',
              datasetChunkCount
            )
          : Promise.resolve(null),
        readChunkCollection<Partial<InventoryCheckCloudItem>>(
          'store_inventory_checks',
          checksChunkCount
        ),
        readChunkCollection<Partial<InventoryExtraCloudItem>>(
          'store_inventory_extras',
          extrasChunkCount
        ),
      ])
        .then(([rawDataset, rawChecks, rawExtras]) => {
          if (fetchId !== activeFetchId) return;

          if (datasetMode === 'default') {
            lastDatasetRevLoaded = datasetRevision;
            cachedDatasetItems = null;
          } else if (rawDataset !== null) {
            lastDatasetRevLoaded = datasetRevision;
            cachedDatasetItems = rawDataset.map((item, idx) => hydrateDatasetItem(item, idx));
          }

          const checkOverrides: Record<string, InventoryCheckOverride> = {};
          for (const raw of rawChecks) {
            const barcode = normalizeBarcode(raw.barcode);
            if (!barcode) continue;
            const slKiem = clampInt(raw.slKiem ?? 0, 0, 100000);
            checkOverrides[barcode] = {
              checked: slKiem > 0,
              slKiem,
              nguoiKiem: String(raw.nguoiKiem ?? '').trim(),
              thoiGianKiem: String(raw.thoiGianKiem ?? '').trim(),
              ghiChuKiem: String(raw.ghiChuKiem ?? '').trim(),
              updatedAt: clampNum(raw.updatedAt ?? 0, 0, 9999999999999),
            };
          }

          const extraItems: InventoryItem[] = [];
          for (let i = 0; i < rawExtras.length; i++) {
            const hydrated = hydrateExtraItem(rawExtras[i], i);
            if (hydrated) extraItems.push(hydrated);
          }

          onData({
            datasetMode,
            meta,
            datasetRevision,
            revision,
            baseItems: datasetMode === 'custom' ? cachedDatasetItems : null,
            checkOverrides,
            extraItems,
          });
        })
        .catch((error) => {
          try {
            handleFirestoreError(error, OperationType.GET, statePath);
          } catch (wrapped) {
            onError?.(wrapped);
          }
        });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, statePath);
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

export async function saveInventoryChecksToCloud(params: {
  checkOverrides: Record<string, InventoryCheckOverride>;
  extraItems: InventoryItem[];
  meta: InventoryDatasetMeta;
  datasetMode: 'default' | 'custom';
  customBaseItems?: InventoryItem[];
  expectedDatasetRevision?: number | null;
  deletedCheckBarcodes?: string[];
  deletedExtraBarcodes?: string[];
  userInfo?: { code?: string; name?: string };
}): Promise<SaveInventoryCloudResult> {
  const user = auth.currentUser;
  const updatedByCode = sanitizeActorCode(params.userInfo?.code || user?.email?.split('@')[0]);
  const actorUid = user ? user.uid : `staff_${updatedByCode}`;
  const statePath = `store_inventory_state/${INVENTORY_STORE_ID}`;
  const stateRef = doc(db, 'store_inventory_state', INVENTORY_STORE_ID);

  try {
    if (user) {
      await ensureScheduleMembership(user, params.userInfo);
    }

    const stateSnap = await getDoc(stateRef);
    const deletedChecks = new Set(
      (params.deletedCheckBarcodes || []).map((b) => normalizeBarcode(b)).filter(Boolean)
    );
    const deletedExtras = new Set(
      (params.deletedExtraBarcodes || []).map((b) => normalizeBarcode(b)).filter(Boolean)
    );

    const safeMeta = sanitizeMetaForFirestore(params.meta);

    if (!stateSnap.exists()) {
      const checkItems = Object.entries(params.checkOverrides)
        .map(([bc, ov]) => sanitizeCheckCloudItem(bc, ov))
        .filter((x): x is InventoryCheckCloudItem => x !== null)
        .sort((a, b) => a.barcode.localeCompare(b.barcode));
      const extraCloudItems = params.extraItems
        .map((item, idx) => sanitizeExtraCloudItem(item, idx))
        .filter((x): x is InventoryExtraCloudItem => x !== null);
      const customItems =
        params.datasetMode === 'custom' && Array.isArray(params.customBaseItems)
          ? params.customBaseItems.map((item, idx) => sanitizeDatasetCloudItem(item, idx))
          : [];

      const checkChunks = chunkItems(checkItems);
      const extraChunks = chunkItems(extraCloudItems);
      const datasetChunks = params.datasetMode === 'custom' ? chunkItems(customItems) : [];

      const batch = writeBatch(db);
      batch.set(stateRef, {
        storeId: INVENTORY_STORE_ID,
        datasetMode: params.datasetMode,
        title: safeMeta.title,
        fileName: safeMeta.fileName,
        reportDate: safeMeta.reportDate,
        warehouseCode: safeMeta.warehouseCode,
        warehouseName: safeMeta.warehouseName,
        importedAt: safeMeta.importedAt,
        datasetChunkCount: datasetChunks.length,
        datasetTotalCount:
          params.datasetMode === 'custom' ? Math.min(customItems.length, 10000) : 0,
        checksChunkCount: checkChunks.length,
        checksTotalCount: Math.min(checkItems.length, 10000),
        extrasChunkCount: extraChunks.length,
        extrasTotalCount: Math.min(extraCloudItems.length, 10000),
        datasetRevision: 1,
        revision: 1,
        updatedByCode,
        updatedByUid: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const emptySnaps: DocumentSnapshot[] = [];
      stageChunkWrites(batch, 'store_inventory_checks', checkChunks, 0, emptySnaps, actorUid, Boolean(user));
      stageChunkWrites(batch, 'store_inventory_extras', extraChunks, 0, emptySnaps, actorUid, Boolean(user));
      if (datasetChunks.length > 0) {
        stageChunkWrites(batch, 'store_inventory_dataset', datasetChunks, 0, emptySnaps, actorUid, Boolean(user));
      }

      await batch.commit();
      return { synced: true, datasetRevision: 1, revision: 1 };
    }

    const prev = stateSnap.data() as Record<string, unknown>;
    const cloudDatasetRev = clampInt(prev.datasetRevision ?? 1, 1, 1000000000);
    const cloudRevision = clampInt(prev.revision ?? 1, 1, 1000000000);

    // Prevent overwriting a newly uploaded Excel file or reset session with stale checks
    if (
      params.expectedDatasetRevision &&
      params.expectedDatasetRevision !== cloudDatasetRev
    ) {
      return {
        synced: false,
        conflict: true,
        reason: 'error',
        errorMessage: 'Phiên kiểm kê vừa được cập nhật mới trên thiết bị khác. Đang tải lại...',
      };
    }

    const prevChecksCount = clampInt(prev.checksChunkCount ?? 0, 0, INVENTORY_MAX_CHUNKS);
    const prevExtrasCount = clampInt(prev.extrasChunkCount ?? 0, 0, INVENTORY_MAX_CHUNKS);

    // Read current cloud checks & extras to merge concurrent scans from multiple staff cleanly
    const [cloudChecksRaw, cloudExtrasRaw] = await Promise.all([
      readChunkCollection<Partial<InventoryCheckCloudItem>>('store_inventory_checks', prevChecksCount),
      readChunkCollection<Partial<InventoryExtraCloudItem>>('store_inventory_extras', prevExtrasCount),
    ]);

    const mergedChecksMap = new Map<string, InventoryCheckCloudItem>();
    for (const raw of cloudChecksRaw) {
      const barcode = normalizeBarcode(raw.barcode);
      if (!barcode || deletedChecks.has(barcode)) continue;
      const clean = sanitizeCheckCloudItem(barcode, {
        checked: Boolean(raw.checked),
        slKiem: Number(raw.slKiem ?? 0),
        nguoiKiem: String(raw.nguoiKiem ?? ''),
        thoiGianKiem: String(raw.thoiGianKiem ?? ''),
        ghiChuKiem: String(raw.ghiChuKiem ?? ''),
        updatedAt: Number(raw.updatedAt ?? 0),
      });
      if (clean) mergedChecksMap.set(barcode, clean);
    }

    for (const [rawBarcode, localOv] of Object.entries(params.checkOverrides)) {
      const barcode = normalizeBarcode(rawBarcode);
      if (!barcode || deletedChecks.has(barcode)) continue;
      const cleanLocal = sanitizeCheckCloudItem(barcode, localOv);
      if (!cleanLocal) continue;
      const existingCloud = mergedChecksMap.get(barcode);
      if (!existingCloud || cleanLocal.updatedAt >= existingCloud.updatedAt) {
        mergedChecksMap.set(barcode, cleanLocal);
      }
    }

    const mergedExtrasMap = new Map<string, InventoryExtraCloudItem>();
    for (let i = 0; i < cloudExtrasRaw.length; i++) {
      const raw = cloudExtrasRaw[i];
      const barcode = normalizeBarcode(raw.barcode);
      if (!barcode || deletedExtras.has(barcode)) continue;
      mergedExtrasMap.set(barcode, {
        id: String(raw.id ?? `extra-${barcode}-${i}`).slice(0, 128),
        stt: clampInt(raw.stt ?? i + 1, 0, 100000),
        barcode,
        tenHang: String(raw.tenHang ?? 'Mã thừa ngoài file Excel').slice(0, 200),
        slKiem: clampInt(raw.slKiem ?? 1, 0, 100000),
        nguoiKiem: String(raw.nguoiKiem ?? '').slice(0, 100),
        thoiGianKiem: String(raw.thoiGianKiem ?? '').slice(0, 40),
        ghiChuKiem: String(raw.ghiChuKiem ?? '').slice(0, 500),
      });
    }
    for (let i = 0; i < params.extraItems.length; i++) {
      const cleanExtra = sanitizeExtraCloudItem(params.extraItems[i], i);
      if (!cleanExtra || deletedExtras.has(cleanExtra.barcode)) continue;
      mergedExtrasMap.set(cleanExtra.barcode, cleanExtra);
    }

    const mergedCheckItems = Array.from(mergedChecksMap.values()).sort((a, b) =>
      a.barcode.localeCompare(b.barcode)
    );
    const mergedExtraItems = Array.from(mergedExtrasMap.values());

    const checkChunks = chunkItems(mergedCheckItems);
    const extraChunks = chunkItems(mergedExtraItems);

    const maxCheckSnaps = Math.max(checkChunks.length, prevChecksCount);
    const maxExtraSnaps = Math.max(extraChunks.length, prevExtrasCount);

    const [existingCheckSnaps, existingExtraSnaps] = await Promise.all([
      Promise.all(
        Array.from({ length: maxCheckSnaps }, (_, idx) =>
          getDoc(doc(db, 'store_inventory_checks', `${INVENTORY_STORE_ID}_${idx}`))
        )
      ),
      Promise.all(
        Array.from({ length: maxExtraSnaps }, (_, idx) =>
          getDoc(doc(db, 'store_inventory_extras', `${INVENTORY_STORE_ID}_${idx}`))
        )
      ),
    ]);

    const nextRevision = cloudRevision + 1;
    const batch = writeBatch(db);
    batch.update(stateRef, {
      checksChunkCount: checkChunks.length,
      checksTotalCount: Math.min(mergedCheckItems.length, 10000),
      extrasChunkCount: extraChunks.length,
      extrasTotalCount: Math.min(mergedExtraItems.length, 10000),
      revision: nextRevision,
      updatedByCode,
      updatedByUid: actorUid,
      updatedAt: serverTimestamp(),
    });

    stageChunkWrites(batch, 'store_inventory_checks', checkChunks, prevChecksCount, existingCheckSnaps, actorUid, Boolean(user));
    stageChunkWrites(batch, 'store_inventory_extras', extraChunks, prevExtrasCount, existingExtraSnaps, actorUid, Boolean(user));

    await batch.commit();
    return {
      synced: true,
      datasetRevision: cloudDatasetRev,
      revision: nextRevision,
    };
  } catch (error) {
    return mapCloudWriteError(error, statePath);
  }
}

export async function uploadInventoryDatasetToCloud(params: {
  items: InventoryItem[];
  meta: InventoryDatasetMeta;
  userInfo?: { code?: string; name?: string };
}): Promise<SaveInventoryCloudResult> {
  const user = auth.currentUser;
  const updatedByCode = sanitizeActorCode(params.userInfo?.code || user?.email?.split('@')[0]);
  const actorUid = user ? user.uid : `staff_${updatedByCode}`;
  const statePath = `store_inventory_state/${INVENTORY_STORE_ID}`;
  const stateRef = doc(db, 'store_inventory_state', INVENTORY_STORE_ID);

  try {
    if (user) {
      await ensureScheduleMembership(user, params.userInfo);
    }

    const safeMeta = sanitizeMetaForFirestore(params.meta);
    const datasetItems = params.items
      .slice(0, INVENTORY_CHUNK_SIZE * INVENTORY_MAX_CHUNKS)
      .map((item, idx) => sanitizeDatasetCloudItem(item, idx));
    const datasetChunks = chunkItems(datasetItems);

    const stateSnap = await getDoc(stateRef);
    const prev = stateSnap.exists() ? (stateSnap.data() as Record<string, unknown>) : null;
    const prevDatasetCount = prev ? clampInt(prev.datasetChunkCount ?? 0, 0, INVENTORY_MAX_CHUNKS) : 0;
    const prevChecksCount = prev ? clampInt(prev.checksChunkCount ?? 0, 0, INVENTORY_MAX_CHUNKS) : 0;
    const prevExtrasCount = prev ? clampInt(prev.extrasChunkCount ?? 0, 0, INVENTORY_MAX_CHUNKS) : 0;
    const prevDatasetRev = prev ? clampInt(prev.datasetRevision ?? 0, 0, 1000000000) : 0;
    const prevRev = prev ? clampInt(prev.revision ?? 0, 0, 1000000000) : 0;

    const maxDatasetSnaps = Math.max(datasetChunks.length, prevDatasetCount);
    const [existingDatasetSnaps, existingCheckSnaps, existingExtraSnaps] = await Promise.all([
      Promise.all(
        Array.from({ length: maxDatasetSnaps }, (_, idx) =>
          getDoc(doc(db, 'store_inventory_dataset', `${INVENTORY_STORE_ID}_${idx}`))
        )
      ),
      Promise.all(
        Array.from({ length: prevChecksCount }, (_, idx) =>
          getDoc(doc(db, 'store_inventory_checks', `${INVENTORY_STORE_ID}_${idx}`))
        )
      ),
      Promise.all(
        Array.from({ length: prevExtrasCount }, (_, idx) =>
          getDoc(doc(db, 'store_inventory_extras', `${INVENTORY_STORE_ID}_${idx}`))
        )
      ),
    ]);

    const nextDatasetRev = prevDatasetRev + 1;
    const nextRev = prevRev + 1;
    const batch = writeBatch(db);

    if (!stateSnap.exists()) {
      batch.set(stateRef, {
        storeId: INVENTORY_STORE_ID,
        datasetMode: 'custom',
        title: safeMeta.title,
        fileName: safeMeta.fileName,
        reportDate: safeMeta.reportDate,
        warehouseCode: safeMeta.warehouseCode,
        warehouseName: safeMeta.warehouseName,
        importedAt: safeMeta.importedAt,
        datasetChunkCount: datasetChunks.length,
        datasetTotalCount: datasetItems.length,
        checksChunkCount: 0,
        checksTotalCount: 0,
        extrasChunkCount: 0,
        extrasTotalCount: 0,
        datasetRevision: nextDatasetRev,
        revision: nextRev,
        updatedByCode,
        updatedByUid: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(stateRef, {
        datasetMode: 'custom',
        title: safeMeta.title,
        fileName: safeMeta.fileName,
        reportDate: safeMeta.reportDate,
        warehouseCode: safeMeta.warehouseCode,
        warehouseName: safeMeta.warehouseName,
        importedAt: safeMeta.importedAt,
        datasetChunkCount: datasetChunks.length,
        datasetTotalCount: datasetItems.length,
        checksChunkCount: 0,
        checksTotalCount: 0,
        extrasChunkCount: 0,
        extrasTotalCount: 0,
        datasetRevision: nextDatasetRev,
        revision: nextRev,
        updatedByCode,
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
    }

    stageChunkWrites(batch, 'store_inventory_dataset', datasetChunks, prevDatasetCount, existingDatasetSnaps, actorUid, Boolean(user));
    stageChunkWrites(batch, 'store_inventory_checks', [], prevChecksCount, existingCheckSnaps, actorUid, Boolean(user));
    stageChunkWrites(batch, 'store_inventory_extras', [], prevExtrasCount, existingExtraSnaps, actorUid, Boolean(user));

    await batch.commit();
    return {
      synced: true,
      datasetRevision: nextDatasetRev,
      revision: nextRev,
    };
  } catch (error) {
    return mapCloudWriteError(error, statePath);
  }
}

export async function resetInventorySessionToCloud(params: {
  meta: InventoryDatasetMeta;
  datasetMode: 'default' | 'custom';
  datasetTotalCount: number;
  userInfo?: { code?: string; name?: string };
}): Promise<SaveInventoryCloudResult> {
  const user = auth.currentUser;
  const updatedByCode = sanitizeActorCode(params.userInfo?.code || user?.email?.split('@')[0]);
  const actorUid = user ? user.uid : `staff_${updatedByCode}`;
  const statePath = `store_inventory_state/${INVENTORY_STORE_ID}`;
  const stateRef = doc(db, 'store_inventory_state', INVENTORY_STORE_ID);

  try {
    if (user) {
      await ensureScheduleMembership(user, params.userInfo);
    }

    const safeMeta = sanitizeMetaForFirestore(params.meta);
    const stateSnap = await getDoc(stateRef);
    const prev = stateSnap.exists() ? (stateSnap.data() as Record<string, unknown>) : null;
    const prevChecksCount = prev ? clampInt(prev.checksChunkCount ?? 0, 0, INVENTORY_MAX_CHUNKS) : 0;
    const prevExtrasCount = prev ? clampInt(prev.extrasChunkCount ?? 0, 0, INVENTORY_MAX_CHUNKS) : 0;
    const prevDatasetRev = prev ? clampInt(prev.datasetRevision ?? 0, 0, 1000000000) : 0;
    const prevRev = prev ? clampInt(prev.revision ?? 0, 0, 1000000000) : 0;

    const [existingCheckSnaps, existingExtraSnaps] = await Promise.all([
      Promise.all(
        Array.from({ length: prevChecksCount }, (_, idx) =>
          getDoc(doc(db, 'store_inventory_checks', `${INVENTORY_STORE_ID}_${idx}`))
        )
      ),
      Promise.all(
        Array.from({ length: prevExtrasCount }, (_, idx) =>
          getDoc(doc(db, 'store_inventory_extras', `${INVENTORY_STORE_ID}_${idx}`))
        )
      ),
    ]);

    const nextDatasetRev = prevDatasetRev + 1;
    const nextRev = prevRev + 1;
    const batch = writeBatch(db);

    if (!stateSnap.exists()) {
      batch.set(stateRef, {
        storeId: INVENTORY_STORE_ID,
        datasetMode: 'default',
        title: safeMeta.title,
        fileName: safeMeta.fileName,
        reportDate: safeMeta.reportDate,
        warehouseCode: safeMeta.warehouseCode,
        warehouseName: safeMeta.warehouseName,
        importedAt: safeMeta.importedAt,
        datasetChunkCount: 0,
        datasetTotalCount: 0,
        checksChunkCount: 0,
        checksTotalCount: 0,
        extrasChunkCount: 0,
        extrasTotalCount: 0,
        datasetRevision: nextDatasetRev,
        revision: nextRev,
        updatedByCode,
        updatedByUid: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(stateRef, {
        checksChunkCount: 0,
        checksTotalCount: 0,
        extrasChunkCount: 0,
        extrasTotalCount: 0,
        datasetRevision: nextDatasetRev,
        revision: nextRev,
        updatedByCode,
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
    }

    stageChunkWrites(batch, 'store_inventory_checks', [], prevChecksCount, existingCheckSnaps, actorUid, Boolean(user));
    stageChunkWrites(batch, 'store_inventory_extras', [], prevExtrasCount, existingExtraSnaps, actorUid, Boolean(user));

    await batch.commit();
    return {
      synced: true,
      datasetRevision: nextDatasetRev,
      revision: nextRev,
    };
  } catch (error) {
    return mapCloudWriteError(error, statePath);
  }
}

/**
 * Exports full reconciliation & discrepancy report to an Excel workbook (.xlsx).
 */
export function exportInventoryToExcel(
  items: InventoryItem[],
  extraItems: InventoryItem[],
  meta: InventoryDatasetMeta
): void {
  const wb = XLSX.utils.book_new();

  const matchedList = items.filter((i) => getDiscrepancyType(i) === 'matched');
  const unscannedList = items.filter((i) => getDiscrepancyType(i) === 'unscanned');
  const qtyDiffList = items.filter((i) => {
    const t = getDiscrepancyType(i);
    return t === 'shortage' || t === 'overage';
  });

  const totalTlv = items.reduce((s, i) => s + i.tlv, 0);
  const matchedTlv = matchedList.reduce((s, i) => s + i.tlv, 0);
  const unscannedTlv = unscannedList.reduce((s, i) => s + i.tlv, 0);

  const summaryRows = [
    ['BÁO CÁO ĐỐI CHIẾU KIỂM KÊ HÀNG HÓA - ' + (meta.warehouseName || 'HT 23')],
    ['File tồn kho', meta.fileName],
    ['Ngày tồn kho', meta.reportDate || '—'],
    ['Thời điểm xuất báo cáo', formatNowVN()],
    [],
    ['Hạng mục', 'Số mã hàng', 'Tổng SL tồn', 'Tổng SL đã scan', 'Trọng lượng vàng (chỉ)', 'Tổng giá bán (₫)'],
    [
      'Tổng danh sách Excel',
      items.length,
      items.reduce((s, i) => s + i.soLuong, 0),
      items.reduce((s, i) => s + i.slKiem, 0),
      Number(totalTlv.toFixed(3)),
      items.reduce((s, i) => s + i.giaBan, 0),
    ],
    [
      'Đã scan khớp đủ',
      matchedList.length,
      matchedList.reduce((s, i) => s + i.soLuong, 0),
      matchedList.reduce((s, i) => s + i.slKiem, 0),
      Number(matchedTlv.toFixed(3)),
      matchedList.reduce((s, i) => s + i.giaBan, 0),
    ],
    [
      'Hàng chưa scan (Thiếu)',
      unscannedList.length,
      unscannedList.reduce((s, i) => s + i.soLuong, 0),
      0,
      Number(unscannedTlv.toFixed(3)),
      unscannedList.reduce((s, i) => s + i.giaBan, 0),
    ],
    [
      'Lệch số lượng (Thiếu / Thừa SL)',
      qtyDiffList.length,
      qtyDiffList.reduce((s, i) => s + i.soLuong, 0),
      qtyDiffList.reduce((s, i) => s + i.slKiem, 0),
      Number(qtyDiffList.reduce((s, i) => s + i.tlv, 0).toFixed(3)),
      qtyDiffList.reduce((s, i) => s + i.giaBan, 0),
    ],
    [
      'Hàng thừa (Ngoài file Excel)',
      extraItems.length,
      0,
      extraItems.reduce((s, i) => s + (i.slKiem || 1), 0),
      0,
      0,
    ],
  ];

  const statusLabel = (item: InventoryItem): string => {
    const t = getDiscrepancyType(item);
    switch (t) {
      case 'matched':
        return 'Khớp đủ';
      case 'unscanned':
        return 'Chưa scan';
      case 'shortage':
        return 'Lệch thiếu SL';
      case 'overage':
        return 'Lệch thừa SL';
      case 'extra':
        return 'Thừa ngoài file Excel';
    }
  };

  const toRow = (item: InventoryItem) => ({
    STT: item.stt,
    BARCODE: item.barcode,
    'MÃ HÀNG': item.maHang,
    'TÊN HÀNG': item.tenHang,
    'LOẠI': item.loai,
    'NHÓM GIÁ': item.nhomGia,
    SIZE: item.size,
    MÀU: item.mau,
    'SL EXCEL': item.soLuong,
    'SL SCAN': item.slKiem,
    'CHÊNH LỆCH': getDiscrepancyDiff(item),
    'TÌNH TRẠNG': statusLabel(item),
    'TLV (CHỈ)': item.tlv,
    'GIÁ BÁN': item.giaBan,
    'NGƯỜI KIỂM': item.nguoiKiem,
    'THỜI GIAN': item.thoiGianKiem,
    'GHI CHÚ': item.ghiChuKiem,
  });

  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summaryRows), 'Tổng hợp');
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([...qtyDiffList, ...extraItems].map(toRow)),
    'Hàng lệch & Thừa'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(unscannedList.map(toRow)),
    'Hàng chưa scan'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(matchedList.map(toRow)),
    'Đã scan khớp'
  );

  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `Doi_Chieu_Kiem_Ke_HT23_${stamp}.xlsx`);
}
