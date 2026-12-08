import type { OrderFormValues, OrderRecord } from '../types/order';

export const APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbwF9a8Zj35o8SYJuq0iBpAu82moPCSRkuW2PPck-DVWQ9OujRxtx4t9oZTPm6jMbgti/exec';

export const SHEET_ORDERS = 'ĐẶT HÀNG';

/**
 * Returns today's date string in YYYY-MM-DD using Vietnam timezone (UTC+7).
 */
export function getTodayVN(): string {
  const now = new Date();
  const vnTime = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return vnTime.toISOString().slice(0, 10);
}

/**
 * Parses Google Sheets dates (ISO UTC strings from UTC+7 sheet, Excel/Sheets serial numbers,
 * YYYY-MM-DD, or DD/MM/YYYY) into normalized YYYY-MM-DD strings.
 */
export function parseSheetDate(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';

  // Excel / Google Sheets serial date number (e.g. 46362 -> 2026-12-06)
  if (typeof value === 'number' && value > 20000 && value < 80000) {
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(value) * 86400000;
    return new Date(utcMs).toISOString().slice(0, 10);
  }

  const raw = String(value).trim();
  if (!raw) return '';

  // Pure numeric string serial date
  if (/^\d{5}$/.test(raw)) {
    const num = Number(raw);
    if (num > 20000 && num < 80000) {
      const utcMs = Date.UTC(1899, 11, 30) + num * 86400000;
      return new Date(utcMs).toISOString().slice(0, 10);
    }
  }

  // Already YYYY-MM-DD or YYYY/MM/DD (with optional trailing time "HH:MM:SS")
  const ymdMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[\sT].*)?$/);
  if (ymdMatch && !raw.includes('T') && !raw.endsWith('Z')) {
    const yyyy = ymdMatch[1];
    const mm = ymdMatch[2].padStart(2, '0');
    const dd = ymdMatch[3].padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY (with optional trailing time "HH:MM(:SS)")
  const dmyMatch = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/);
  if (dmyMatch) {
    let p1 = Number(dmyMatch[1]);
    let p2 = Number(dmyMatch[2]);
    let yyyy = dmyMatch[3];
    if (yyyy.length === 2) {
      yyyy = Number(yyyy) >= 70 ? `19${yyyy}` : `20${yyyy}`;
    }
    // Vietnamese default is DD/MM/YYYY; only flip if second part > 12 (unambiguously US MM/DD/YYYY)
    if (p2 > 12 && p1 <= 12) {
      const tmp = p1;
      p1 = p2;
      p2 = tmp;
    }
    if (p2 >= 1 && p2 <= 12 && p1 >= 1 && p1 <= 31) {
      const dd = String(p1).padStart(2, '0');
      const mm = String(p2).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    }
  }

  // ISO timestamp from Apps Script (e.g. "2026-10-07T17:00:00.000Z" in VN UTC+7 -> "2026-10-08")
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const vnDate = new Date(parsed.getTime() + 7 * 60 * 60 * 1000);
    return vnDate.toISOString().slice(0, 10);
  }

  return '';
}

/**
 * Converts a YYYY-MM-DD (or DD/MM/YYYY) date into Vietnamese DD/MM/YYYY format
 * matching the vi_VN Google Sheet THEO DÕI ĐẶT HÀNG (parses directly as a native Date
 * and displays identically to existing rows like 07/12/2026 without formula errors).
 */
export function toSheetDateValue(dateInput: string): string {
  const iso = parseSheetDate(dateInput);
  if (!iso) return '';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/**
 * Formats YYYY-MM-DD as DD/MM/YYYY for Vietnamese display.
 */
export function formatDateVN(isoDate: string): string {
  if (!isoDate) return '—';
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

const ORDER_ENTERED_AT_STORAGE_KEY = 'ht23_order_entered_at_v1';

function buildOrderTimestampKeys(
  maDon: string,
  khachHang: string,
  maHang: string,
  ngayLap: string
): string[] {
  const keys: string[] = [];
  const normMaDon = maDon.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  if (normMaDon) keys.push(`md:${normMaDon}`);
  const normKh = khachHang.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  const normMh = maHang.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  if (normKh) keys.push(`fb:${normKh}|${normMh}|${ngayLap}`);
  return keys;
}

function readEnteredAtMap(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(ORDER_ENTERED_AT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * Records the exact epoch ms timestamp when an order is entered/imported into ĐẶT HÀNG.
 */
export function recordOrderEnteredAt(
  maDon: string,
  khachHang: string,
  maHang: string,
  ngayLap: string,
  timestampMs: number = Date.now()
): void {
  try {
    const map = readEnteredAtMap();
    const keys = buildOrderTimestampKeys(maDon, khachHang, maHang, ngayLap);
    for (const k of keys) {
      map[k] = timestampMs;
    }
    window.localStorage.setItem(ORDER_ENTERED_AT_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Resolves the entry timestamp for an order:
 * 1. Exact recorded import/entry timestamp from localStorage (down to the second).
 * 2. Fallback to order.ngayLap at 00:00:00 Vietnam time (UTC+7) for historical orders.
 */
export function getOrderEnteredAtInfo(
  order: Pick<OrderRecord, 'maDon' | 'khachHang' | 'maHang' | 'ngayLap'>,
  enteredAtMap?: Record<string, number>
): { timestampMs: number; isExact: boolean } | null {
  const map = enteredAtMap ?? readEnteredAtMap();
  const keys = buildOrderTimestampKeys(order.maDon, order.khachHang, order.maHang, order.ngayLap);
  for (const k of keys) {
    const ts = map[k];
    if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
      return { timestampMs: ts, isExact: true };
    }
  }

  const m = order.ngayLap?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const utcMidnightVN =
      Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0) - 7 * 60 * 60 * 1000;
    return { timestampMs: utcMidnightVN, isExact: false };
  }

  return null;
}

export function loadOrderEnteredAtMap(): Record<string, number> {
  return readEnteredAtMap();
}

/**
 * Formats an exact timestamp in Vietnamese (DD/MM/YYYY HH:mm:ss, UTC+7).
 */
export function formatExactDateTimeVN(timestampMs: number): string {
  const vn = new Date(timestampMs + 7 * 60 * 60 * 1000);
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = vn.getUTCFullYear();
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const min = String(vn.getUTCMinutes()).padStart(2, '0');
  const ss = String(vn.getUTCSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss}`;
}

/**
 * Formats elapsed time since timestampMs in real time (giây, phút, giờ, ngày, tháng, năm).
 */
export function formatRelativeTimeVN(timestampMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) {
    return diffSec <= 1 ? 'Vừa nhập' : `${diffSec} giây trước`;
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin} phút trước`;
  }
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) {
    return `${diffHour} giờ trước`;
  }
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) {
    return `${diffDay} ngày trước`;
  }
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) {
    return `${diffMonth} tháng trước`;
  }
  const diffYear = Math.floor(diffDay / 365);
  return `${diffYear} năm trước`;
}

/**
 * Formats number as Vietnamese currency (e.g. 295.373.750 ₫).
 */
export function formatVND(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${safe.toLocaleString('vi-VN')} ₫`;
}

/**
 * Parses currency string (with dots/commas/spaces) to number.
 */
export function parseVNDInput(raw: string): number {
  const digits = raw.replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

/**
 * Parses boolean cell values coming from Google Sheets.
 */
function parseSheetBool(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  const s = String(value ?? '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes' || s === 'x' || s === 'có';
}

/**
 * Extracts partial return product code from notes like "[Trả trước: BTAM66]".
 */
export function extractPreReturnedCode(ghiChu: string): string {
  if (!ghiChu) return '';
  const match = ghiChu.match(/\[Trả trước:\s*([^\]]+)\]/i);
  return match ? match[1].trim() : '';
}

/**
 * Updates or appends "[Trả trước: CODE]" inside a note string.
 */
export function upsertPreReturnedNote(ghiChu: string, code: string): string {
  const cleanCode = code.trim();
  const stripped = ghiChu.replace(/\[Trả trước:\s*[^\]]+\]/gi, '').trim();
  if (!cleanCode) return stripped;
  return stripped ? `${stripped} [Trả trước: ${cleanCode}]` : `[Trả trước: ${cleanCode}]`;
}

/**
 * Splits a product code string separated by commas or newlines into individual trimmed codes.
 */
export function splitProductCodes(raw: string): string[] {
  if (!raw) return [];
  return raw
    .split(/[,\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Cleans multi-line product codes into comma-separated single line display.
 */
export function formatProductCodes(raw: string): string {
  if (!raw) return '—';
  const parts = splitProductCodes(raw);
  return parts.length > 0 ? parts.join(', ') : '—';
}

/**
 * Fetches all valid orders from Google Sheets (?sheet=ĐẶT HÀNG).
 * Row 1 is column headers:
 * ["STT","NGÀY LẬP","NHÂN VIÊN","KHÁCH HÀNG","MÃ ĐƠN","LOẠI ĐƠN","MÃ HÀNG",
 *  "SỐ LƯỢNG","TỔNG TIỀN (SAU GIẢM)","NGÀY HẸN","ĐÃ CÓ HÀNG","NGÀY NHẬN HÀNG",
 *  "GHI CHÚ","TRẢ HÀNG","NGÀY TRẢ"]
 */
export async function fetchOrdersFromSheet(): Promise<{
  headers: string[];
  orders: OrderRecord[];
}> {
  const url = `${APPS_SCRIPT_URL}?sheet=${encodeURIComponent(SHEET_ORDERS)}`;
  const response = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
  });

  if (!response.ok) {
    throw new Error(`Không thể tải dữ liệu đặt hàng (HTTP ${response.status})`);
  }

  const rawData: unknown[][] = await response.json();
  if (!Array.isArray(rawData) || rawData.length === 0) {
    return { headers: [], orders: [] };
  }

  const headers = (rawData[0] || []).map((cell) => String(cell ?? '').trim());
  const orders: OrderRecord[] = [];

  for (let i = 1; i < rawData.length; i++) {
    const row = rawData[i];
    if (!Array.isArray(row)) continue;

    const khachHang = String(row[3] ?? '').trim();
    const maDon = String(row[4] ?? '').trim();
    const maHang = String(row[6] ?? '').trim();

    // Skip empty template rows (Google Sheets may have thousands of blank rows with checkbox defaults)
    if (!khachHang && !maDon && !maHang) continue;

    const sttNum = Number(row[0]);
    const stt = Number.isFinite(sttNum) && sttNum > 0 ? sttNum : orders.length + 1;
    const tongTienRaw = row[8];
    const tongTien =
      typeof tongTienRaw === 'number'
        ? tongTienRaw
        : parseVNDInput(String(tongTienRaw ?? '0'));

    const slRaw = Number(row[7]);
    const soLuong = Number.isFinite(slRaw) ? slRaw : 0;

    orders.push({
      id: `row-${i + 1}-${maDon || khachHang}`,
      rowNumber: i + 1,
      stt,
      ngayLap: parseSheetDate(row[1]),
      nhanVien: String(row[2] ?? '').trim(),
      khachHang,
      maDon,
      loaiDon: String(row[5] ?? 'Đặt mới').trim() || 'Đặt mới',
      maHang,
      soLuong,
      tongTien,
      ngayHen: parseSheetDate(row[9]),
      daCoHang: parseSheetBool(row[10]),
      ngayNhanHang: parseSheetDate(row[11]),
      ghiChu: String(row[12] ?? '').trim(),
      traHang: parseSheetBool(row[13]),
      ngayTra: parseSheetDate(row[14]),
    });
  }

  // Sort newest first by NGÀY LẬP, then by rowNumber descending (matches reference screenshot)
  orders.sort((a, b) => {
    const dateCompare = (b.ngayLap || '').localeCompare(a.ngayLap || '');
    if (dateCompare !== 0) return dateCompare;
    return b.rowNumber - a.rowNumber;
  });

  return { headers, orders };
}

export interface OrderMatchKey {
  col: number;
  value: string;
  col2?: number;
  value2?: string;
}

function buildOrderMatchKey(order: OrderRecord): OrderMatchKey {
  if (order.maDon.trim()) {
    return {
      col: 4,
      value: order.maDon.trim(),
      col2: 3,
      value2: order.khachHang.trim(),
    };
  }
  return {
    col: 3,
    value: order.khachHang.trim(),
    col2: 6,
    value2: order.maHang.trim(),
  };
}

function orderToSheetRow(order: OrderRecord): Array<string | number | boolean> {
  return [
    order.stt,
    toSheetDateValue(order.ngayLap),
    order.nhanVien.trim(),
    order.khachHang.trim(),
    order.maDon.trim(),
    order.loaiDon || 'Đặt mới',
    order.maHang.trim(),
    Number(order.soLuong) || 0,
    Number(order.tongTien) || 0,
    toSheetDateValue(order.ngayHen),
    Boolean(order.daCoHang),
    toSheetDateValue(order.ngayNhanHang),
    order.ghiChu.trim(),
    Boolean(order.traHang),
    toSheetDateValue(order.ngayTra),
  ];
}

/**
 * Appends a new order row to Google Sheets using POST with text/plain;charset=utf-8 to avoid CORS preflight.
 * Exact column order:
 * [STT, NGÀY LẬP, NHÂN VIÊN, KHÁCH HÀNG, MÃ ĐƠN, LOẠI ĐƠN, MÃ HÀNG, SỐ LƯỢNG,
 *  TỔNG TIỀN (SAU GIẢM), NGÀY HẸN, ĐÃ CÓ HÀNG, NGÀY NHẬN HÀNG, GHI CHÚ, TRẢ HÀNG, NGÀY TRẢ]
 */
export async function saveOrderToSheet(
  form: OrderFormValues,
  nextStt: number
): Promise<void> {
  const payload = {
    action: 'add',
    sheet: SHEET_ORDERS,
    data: [
      nextStt,
      toSheetDateValue(form.ngayLap || getTodayVN()),
      form.nhanVien.trim(),
      form.khachHang.trim(),
      form.maDon.trim(),
      form.loaiDon || 'Đặt mới',
      form.maHang.trim(),
      Number(form.soLuong) || 0,
      parseVNDInput(form.tongTien),
      toSheetDateValue(form.ngayHen || ''),
      false,
      '',
      form.ghiChu.trim(),
      false,
      '',
    ],
  };

  const response = await fetch(APPS_SCRIPT_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify(payload),
    redirect: 'follow',
  });

  if (!response.ok) {
    throw new Error(`Lưu đơn hàng thất bại (HTTP ${response.status})`);
  }

  const txt = await response.text();
  if (txt && (txt.trim().startsWith('<!') || txt.trim().startsWith('<html'))) {
    throw new Error('Google Apps Script trả về trang lỗi khi thêm đơn vào sheet "ĐẶT HÀNG".');
  }
  if (txt) {
    try {
      const json = JSON.parse(txt) as Record<string, unknown>;
      if (typeof json.error === 'string' && json.error) {
        throw new Error(`Lỗi khi ghi vào sheet "ĐẶT HÀNG": ${json.error}`);
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('Lỗi khi ghi')) {
        throw e;
      }
    }
  }

  recordOrderEnteredAt(
    form.maDon,
    form.khachHang,
    form.maHang,
    form.ngayLap || getTodayVN(),
    Date.now()
  );
}

/**
 * Updates an existing order row in Google Sheets (supports status toggles, partial return notes, and full edits).
 */
export async function updateOrderInSheet(
  updatedOrder: OrderRecord,
  originalOrder?: OrderRecord
): Promise<{ synced: boolean; unsupported?: boolean }> {
  try {
    const refOrder = originalOrder || updatedOrder;
    const response = await fetch(APPS_SCRIPT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify({
        action: 'update',
        sheet: SHEET_ORDERS,
        rowIndex: refOrder.rowNumber || 0,
        data: orderToSheetRow(updatedOrder),
        matchKey: buildOrderMatchKey(refOrder),
      }),
      redirect: 'follow',
    });

    if (!response.ok) return { synced: false };
    const txt = await response.text();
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
 * Deletes an existing order row from Google Sheets.
 */
export async function deleteOrderFromSheet(
  order: OrderRecord
): Promise<{ synced: boolean; unsupported?: boolean }> {
  try {
    const response = await fetch(APPS_SCRIPT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify({
        action: 'delete',
        sheet: SHEET_ORDERS,
        rowIndex: order.rowNumber || 0,
        colCount: 15,
        matchKey: buildOrderMatchKey(order),
      }),
      redirect: 'follow',
    });

    if (!response.ok) return { synced: false };
    const txt = await response.text();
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
