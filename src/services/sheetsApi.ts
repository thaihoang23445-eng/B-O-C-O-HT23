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

  // Already YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return raw;
  }

  // DD/MM/YYYY
  const dmyMatch = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmyMatch) {
    const dd = dmyMatch[1].padStart(2, '0');
    const mm = dmyMatch[2].padStart(2, '0');
    const yyyy = dmyMatch[3];
    return `${yyyy}-${mm}-${dd}`;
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
 * Formats YYYY-MM-DD as DD/MM/YYYY for Vietnamese display.
 */
export function formatDateVN(isoDate: string): string {
  if (!isoDate) return '—';
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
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
 * Cleans multi-line product codes into comma-separated single line display.
 */
export function formatProductCodes(raw: string): string {
  if (!raw) return '—';
  return raw
    .split(/[\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .join(', ');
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
    sheet: SHEET_ORDERS,
    data: [
      nextStt,
      form.ngayLap || getTodayVN(),
      form.nhanVien.trim(),
      form.khachHang.trim(),
      form.maDon.trim(),
      form.loaiDon || 'Đặt mới',
      form.maHang.trim(),
      Number(form.soLuong) || 0,
      parseVNDInput(form.tongTien),
      form.ngayHen || '',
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
}
