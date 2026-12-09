import * as XLSX from 'xlsx';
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
