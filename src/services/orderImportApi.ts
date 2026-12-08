import type { OrderFormValues, OrderRecord } from '../types/order';
import {
  APPS_SCRIPT_URL,
  getTodayVN,
  parseSheetDate,
  parseVNDInput,
  saveOrderToSheet,
  toSheetDateValue,
  updateOrderInSheet,
} from './sheetsApi';
import type { CellPrimitive, ReplaceSheetResult } from './sheetImportApi';

export const SHEET_ORDER_RAW_DATA = 'Dữ liệu';

export interface ImportedOrderDraft {
  tempId: string;
  ngayLap: string;
  nhanVien: string;
  khachHang: string;
  maDon: string;
  loaiDon: string;
  maHang: string;
  soLuong: number;
  tongTien: number;
  tongDuTinhRaw: number;
  tienCocRaw: number;
  ngayHen: string;
  ghiChu: string;
  isDuplicate: boolean;
  existingOrder?: OrderRecord;
  selected: boolean;
}

const KNOWN_STAFF_CODE_MAP: Record<string, string> = {
  HTJ1031: 'Nguyễn Thị Hà Trang',
  HTJ577: 'Đỗ Khánh Quỳnh',
  CH2309: 'Đỗ Khánh Quỳnh',
  HTJ213: 'Võ Hồng Thu',
  CH2301: 'Võ Hồng Thu',
};

function toCleanText(v: CellPrimitive | undefined): string {
  if (v === undefined || v === null) return '';
  return String(v).normalize('NFC').trim();
}

function toNumeric(v: CellPrimitive | undefined): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (!trimmed) return 0;
    const direct = Number(trimmed);
    if (Number.isFinite(direct)) return direct;
    return parseVNDInput(trimmed);
  }
  return 0;
}

function normalizeKey(s: string): string {
  return s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function isTakeFromCounter(hangQuayVal: string, moTaSp: string, ghiChu: string): boolean {
  if (hangQuayVal) {
    const l = hangQuayVal.toLowerCase();
    if (l === 'x' || l === 'có' || l === '1' || l === 'true' || l.includes('quầy') || l.includes('lq')) {
      return true;
    }
  }
  const combined = `${moTaSp} ${ghiChu}`;
  return /\blq\b|lấy\s*quầy|hàng\s*quầy/i.test(combined);
}

/**
 * Extracts YYYY-MM-DD directly from Huy Thanh order codes like "PDH261207-44504" -> "2026-12-07".
 */
function extractDateFromOrderCode(maDon: string): string {
  const m = maDon.trim().match(/(\d{2})(\d{2})(\d{2})-/);
  if (!m) return '';
  const yy = Number(m[1]);
  const mm = Number(m[2]);
  const dd = Number(m[3]);
  if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
    return `20${String(yy).padStart(2, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  }
  return '';
}

/**
 * Prevents DD/MM vs MM/DD inversion by cross-checking parsed date against PDHyyMMdd order code
 * and ensuring ngayHen is not accidentally swapped before ngayLap.
 */
function sanitizeOrderDates(
  rawNgayLap: string,
  rawNgayHen: string,
  maDon: string
): { ngayLap: string; ngayHen: string } {
  const codeDate = extractDateFromOrderCode(maDon);
  let ngayLap = rawNgayLap || codeDate || getTodayVN();
  let ngayHen = rawNgayHen;

  // If rawNgayLap has month & day swapped relative to PDHyyMMdd (e.g. 2026-07-12 vs 2026-12-07), fix it!
  if (codeDate && rawNgayLap) {
    const [cy, cm, cd] = codeDate.split('-');
    const [ry, rm, rd] = rawNgayLap.split('-');
    if (cy === ry && cm === rd && cd === rm) {
      ngayLap = codeDate;
    }
  }

  // If ngayHen ended up earlier than ngayLap due to swapped MM/DD, check if swapping fixes it
  if (ngayHen && ngayLap && ngayHen < ngayLap) {
    const [hy, hm, hd] = ngayHen.split('-');
    const hmNum = Number(hm);
    const hdNum = Number(hd);
    if (hdNum >= 1 && hdNum <= 12 && hmNum >= 1 && hmNum <= 31) {
      const swapped = `${hy}-${hd}-${hm}`;
      if (swapped >= ngayLap) {
        ngayHen = swapped;
      }
    }
  }

  return { ngayLap, ngayHen };
}

/**
 * Extracts grouped order drafts from a Huy Thanh "BẢNG KÊ ĐẶT HÀNG" spreadsheet
 * (or a standard tabular order file) and flags orders that already exist in ĐẶT HÀNG.
 */
export function extractOrdersFromRawRows(
  rows: CellPrimitive[][],
  existingOrders: OrderRecord[]
): ImportedOrderDraft[] {
  const existingByMaDon = new Map<string, OrderRecord>();
  for (const o of existingOrders) {
    const k = normalizeKey(o.maDon);
    if (k && !existingByMaDon.has(k)) {
      existingByMaDon.set(k, o);
    }
  }

  // Detect Huy Thanh "BẢNG KÊ ĐẶT HÀNG" header row (supports both single-row & 2-row merged Excel headers)
  let bangKeHeaderIdx = -1;
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const row = rows[r] || [];
    const nextRow = rows[r + 1] || [];
    const joined = row.map((c) => normalizeKey(toCleanText(c))).join(' | ');
    const combined = `${joined} | ${nextRow.map((c) => normalizeKey(toCleanText(c))).join(' | ')}`;
    if (
      joined.includes('mã phiếu') &&
      (combined.includes('tên khách hàng') || combined.includes('mã hh') || combined.includes('ngày gd'))
    ) {
      bangKeHeaderIdx = r;
      break;
    }
  }

  if (bangKeHeaderIdx >= 0) {
    return parseBangKeDatHang(rows, bangKeHeaderIdx, existingByMaDon);
  }

  // Fallback: standard flat table with columns like "Mã đơn", "Khách hàng", "Mã hàng"...
  let flatHeaderIdx = -1;
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    const row = rows[r] || [];
    const joined = row.map((c) => normalizeKey(toCleanText(c))).join(' | ');
    if (joined.includes('khách hàng') && (joined.includes('mã đơn') || joined.includes('mã hàng'))) {
      flatHeaderIdx = r;
      break;
    }
  }

  if (flatHeaderIdx >= 0) {
    return parseFlatOrderTable(rows, flatHeaderIdx, existingByMaDon);
  }

  return [];
}

function parseBangKeDatHang(
  rows: CellPrimitive[][],
  headerIdx: number,
  existingByMaDon: Map<string, OrderRecord>
): ImportedOrderDraft[] {
  const headerRow = rows[headerIdx] || [];
  const prevRow = headerIdx > 0 ? rows[headerIdx - 1] || [] : [];
  const nextRow = headerIdx + 1 < rows.length ? rows[headerIdx + 1] || [] : [];

  const findCol = (keywords: string[], fallback: number): number => {
    for (const src of [headerRow, prevRow, nextRow]) {
      for (let c = 0; c < src.length; c++) {
        const txt = normalizeKey(toCleanText(src[c]));
        if (!txt) continue;
        if (keywords.some((kw) => txt === kw || txt.includes(kw))) {
          return c;
        }
      }
    }
    return fallback;
  };

  // Verified against live HT23 "BẢNG KÊ ĐẶT HÀNG" sheet (R4/R5 headers + R6..R9 data):
  const colStt = findCol(['stt'], 0);
  const colNgayGd = findCol(['ngày gd', 'ngày lập'], 1);
  const colMaPhieu = findCol(['mã phiếu', 'mã đơn'], 2);
  const colKhachHang = findCol(['tên khách hàng', 'khách hàng'], 5);
  const colMaHh = findCol(['mã hh', 'mã hàng'], 8);
  const colMoTaSp = findCol(['mô tả sp', 'mô tả'], 12);

  // Detect whether data rows have "Loại vàng" at col 11 and "Ngày hẹn trả" at col 15 (shifted by merged cells)
  let colSl = 14;
  let colNgayHen = 15;
  let colHangQuay = 16;
  let colTongDuTinh = 17;
  let colTienCoc = 18;
  let colMaNv = 25;
  let colMaNv1Office = 26;
  let colTenNv = 27;
  let colGhiChu = 28;

  // Inspect first valid data row to dynamically verify shifted column positions
  const firstDataRow = rows.slice(headerIdx + 1).find((r) => {
    const code = toCleanText(r?.[colMaPhieu]);
    if (!code) return false;
    const lower = normalizeKey(code);
    if (lower.includes('mã phiếu') || lower.includes('mã đơn')) return false;
    return !/^(cộng|tổng)/i.test(toCleanText(r?.[colNgayGd]));
  });

  if (firstDataRow) {
    // Check if col 14 holds date instead of qty (unshifted layout)
    if (parseSheetDate(firstDataRow[14]) && !parseSheetDate(firstDataRow[15])) {
      colSl = 13;
      colNgayHen = 14;
      colHangQuay = 15;
      colTongDuTinh = 16;
      colTienCoc = 17;
    }
    const foundStaffCol = findCol(['tên nhân viên'], -1);
    if (foundStaffCol >= 0) colTenNv = foundStaffCol;
    const found1OfficeCol = findCol(['mã nv 1office'], -1);
    if (found1OfficeCol >= 0) colMaNv1Office = found1OfficeCol;
    const foundGhiChuCol = findCol(['ghi chú'], -1);
    if (foundGhiChuCol >= 0) colGhiChu = foundGhiChuCol;
  }

  interface GroupedAcc {
    maDon: string;
    ngayLap: string;
    nhanVien: string;
    khachHang: string;
    maHangList: string[];
    soLuong: number;
    tongDuTinh: number;
    tienCoc: number;
    ngayHen: string;
    isLayQuay: boolean;
    ghiChuParts: string[];
  }

  const orderMap = new Map<string, GroupedAcc>();
  const orderedKeys: string[] = [];

  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const ngayText = toCleanText(row[colNgayGd]);
    const sttText = toCleanText(row[colStt]);
    const maDon = toCleanText(row[colMaPhieu]);
    const khachHang = toCleanText(row[colKhachHang]);
    const maHh = toCleanText(row[colMaHh]);

    // Skip duplicate subheader row (if merged header spanned R4 & R5), summary, or signature rows
    const maDonLower = normalizeKey(maDon);
    if (
      maDonLower === 'mã phiếu' ||
      maDonLower === 'mã đơn' ||
      /^(cộng|tổng\s*cộng|người\s*lập)/i.test(ngayText) ||
      /^(cộng|tổng\s*cộng|người\s*lập)/i.test(sttText)
    ) {
      continue;
    }
    if (!maDon && !khachHang && !maHh) continue;
    // Skip date/signature footer lines that don't have an order code or customer
    if (!maDon && !khachHang) continue;

    const groupKey = maDon ? normalizeKey(maDon) : `row-${r}-${normalizeKey(khachHang)}`;
    let acc = orderMap.get(groupKey);
    if (!acc) {
      acc = {
        maDon,
        ngayLap: parseSheetDate(row[colNgayGd]),
        nhanVien: '',
        khachHang,
        maHangList: [],
        soLuong: 0,
        tongDuTinh: 0,
        tienCoc: 0,
        ngayHen: parseSheetDate(row[colNgayHen]),
        isLayQuay: false,
        ghiChuParts: [],
      };
      orderMap.set(groupKey, acc);
      orderedKeys.push(groupKey);
    }

    if (!acc.ngayLap) acc.ngayLap = parseSheetDate(row[colNgayGd]);
    if (!acc.khachHang && khachHang) acc.khachHang = khachHang;
    if (!acc.ngayHen) acc.ngayHen = parseSheetDate(row[colNgayHen]);

    if (maHh) {
      acc.maHangList.push(maHh);
    }

    const rowSl = toNumeric(row[colSl]);
    acc.soLuong += rowSl > 0 ? rowSl : maHh ? 1 : 0;

    const rowDuTinh = toNumeric(row[colTongDuTinh]);
    const rowCoc = toNumeric(row[colTienCoc]);
    if (rowDuTinh > 0 && acc.tongDuTinh === 0) acc.tongDuTinh = rowDuTinh;
    if (rowCoc > 0 && acc.tienCoc === 0) acc.tienCoc = rowCoc;

    // Staff name (direct col or mapped from staff code)
    if (!acc.nhanVien) {
      const directName = toCleanText(row[colTenNv]);
      const code1 = toCleanText(row[colMaNv1Office]).toUpperCase();
      const code2 = toCleanText(row[colMaNv]).toUpperCase();
      acc.nhanVien =
        directName || KNOWN_STAFF_CODE_MAP[code1] || KNOWN_STAFF_CODE_MAP[code2] || '';
    }

    const hangQuayVal = toCleanText(row[colHangQuay]);
    const moTaSp = toCleanText(row[colMoTaSp]);
    const ghiChu = toCleanText(row[colGhiChu]);
    if (isTakeFromCounter(hangQuayVal, moTaSp, ghiChu)) {
      acc.isLayQuay = true;
    }
    if (ghiChu && !acc.ghiChuParts.includes(ghiChu)) {
      acc.ghiChuParts.push(ghiChu);
    }
  }

  return orderedKeys.map((k, idx) => {
    const acc = orderMap.get(k)!;
    // Smart discounted total: if deposit is >= 70% of estimated total (typical 100% paid after 5%-20% promo),
    // use tienCoc as exact post-discount total; otherwise use tongDuTinh (partial deposit case).
    let tongTien = 0;
    if (acc.tienCoc > 0 && acc.tongDuTinh > 0) {
      tongTien = acc.tienCoc >= acc.tongDuTinh * 0.7 ? acc.tienCoc : acc.tongDuTinh;
    } else {
      tongTien = acc.tongDuTinh || acc.tienCoc || 0;
    }

    const existingOrder = acc.maDon ? existingByMaDon.get(normalizeKey(acc.maDon)) : undefined;
    const isDuplicate = Boolean(existingOrder);
    const { ngayLap, ngayHen } = sanitizeOrderDates(acc.ngayLap, acc.ngayHen, acc.maDon);

    return {
      tempId: `imp-${idx}-${acc.maDon || acc.khachHang}`,
      ngayLap,
      nhanVien: acc.nhanVien || existingOrder?.nhanVien || '',
      khachHang: acc.khachHang,
      maDon: acc.maDon,
      loaiDon: acc.isLayQuay ? 'Lấy quầy' : 'Đặt mới',
      maHang: acc.maHangList.join(', '),
      soLuong: acc.soLuong || acc.maHangList.length || 1,
      tongTien: Math.round(tongTien),
      tongDuTinhRaw: Math.round(acc.tongDuTinh),
      tienCocRaw: Math.round(acc.tienCoc),
      ngayHen,
      ghiChu: acc.ghiChuParts.join('; '),
      isDuplicate,
      existingOrder,
      selected: !isDuplicate,
    };
  });
}

function parseFlatOrderTable(
  rows: CellPrimitive[][],
  headerIdx: number,
  existingByMaDon: Map<string, OrderRecord>
): ImportedOrderDraft[] {
  const header = rows[headerIdx] || [];
  const findCol = (keywords: string[]): number =>
    header.findIndex((cell) => {
      const txt = normalizeKey(toCleanText(cell));
      return keywords.some((kw) => txt.includes(kw));
    });

  const cNgay = findCol(['ngày lập', 'ngày gd', 'ngày']);
  const cNv = findCol(['nhân viên', 'tên nhân viên']);
  const cKh = findCol(['khách hàng', 'tên khách']);
  const cMaDon = findCol(['mã đơn', 'mã phiếu', 'số đơn']);
  const cLoai = findCol(['loại đơn']);
  const cMaHang = findCol(['mã hàng', 'mã hh', 'sản phẩm']);
  const cSl = findCol(['số lượng', 'sl']);
  const cTongTien = findCol(['tổng tiền', 'thành tiền', 'giá trị', 'tổng dự tính']);
  const cNgayHen = findCol(['ngày hẹn']);
  const cGhiChu = findCol(['ghi chú']);

  const result: ImportedOrderDraft[] = [];
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const khachHang = cKh >= 0 ? toCleanText(row[cKh]) : '';
    const maDon = cMaDon >= 0 ? toCleanText(row[cMaDon]) : '';
    const maHang = cMaHang >= 0 ? toCleanText(row[cMaHang]) : '';
    if (!khachHang && !maDon && !maHang) continue;

    const tongTien = cTongTien >= 0 ? Math.round(toNumeric(row[cTongTien])) : 0;
    const existingOrder = maDon ? existingByMaDon.get(normalizeKey(maDon)) : undefined;
    const isDuplicate = Boolean(existingOrder);
    const { ngayLap, ngayHen } = sanitizeOrderDates(
      cNgay >= 0 ? parseSheetDate(row[cNgay]) : '',
      cNgayHen >= 0 ? parseSheetDate(row[cNgayHen]) : '',
      maDon
    );

    result.push({
      tempId: `flat-${r}-${maDon || khachHang}`,
      ngayLap,
      nhanVien: (cNv >= 0 ? toCleanText(row[cNv]) : '') || existingOrder?.nhanVien || '',
      khachHang,
      maDon,
      loaiDon: cLoai >= 0 && toCleanText(row[cLoai]) ? toCleanText(row[cLoai]) : 'Đặt mới',
      maHang,
      soLuong: cSl >= 0 ? toNumeric(row[cSl]) || 1 : 1,
      tongTien,
      tongDuTinhRaw: tongTien,
      tienCocRaw: 0,
      ngayHen,
      ghiChu: cGhiChu >= 0 ? toCleanText(row[cGhiChu]) : '',
      isDuplicate,
      existingOrder,
      selected: !isDuplicate,
    });
  }
  return result;
}

const CHUNK_ROW_SIZE = 1000;

/**
 * Converts pure date strings ("YYYY-MM-DD" or "DD/MM/YYYY") inside raw rows into
 * locale-safe Google Sheets `=DATE(y,m,d)` formulas so sheet "Dữ liệu" displays
 * dates in Vietnamese dd/MM/yyyy format (never backwards yyyy-mm-dd or swapped MM/DD).
 */
function normalizeRawCellForOrderSheet(cell: CellPrimitive): CellPrimitive {
  if (typeof cell !== 'string') return cell;
  const trimmed = cell.trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed) || /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(trimmed)) {
    const formula = toSheetDateValue(trimmed);
    if (formula) return formula;
  }
  return cell;
}

/**
 * Clears all old data in sheet "Dữ liệu" of THEO DÕI ĐẶT HÀNG and pastes the attached file rows.
 */
export async function replaceOrderRawDataSheet(
  rows: CellPrimitive[][],
  onProgress?: (percent: number, text: string) => void
): Promise<ReplaceSheetResult> {
  if (!rows.length) {
    return { synced: false, rowsWritten: 0, error: 'File đính kèm không có dữ liệu.' };
  }

  const normalizedRows = rows.map((row) => row.map(normalizeRawCellForOrderSheet));
  const totalRows = normalizedRows.length;
  const totalChunks = Math.ceil(totalRows / CHUNK_ROW_SIZE);
  let totalWritten = 0;

  for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
    const startOffset = chunkIdx * CHUNK_ROW_SIZE;
    const chunkRows = normalizedRows.slice(startOffset, startOffset + CHUNK_ROW_SIZE);
    const clearFirst = chunkIdx === 0;
    const startRow = startOffset + 1;

    onProgress?.(
      Math.round(10 + (chunkIdx / totalChunks) * 45),
      clearFirst
        ? `Bước 1/2: Đang xóa dữ liệu cũ & chép ${chunkRows.length}/${totalRows} dòng vào sheet "Dữ liệu"...`
        : `Bước 1/2: Đang chép tiếp ${startOffset + chunkRows.length}/${totalRows} dòng vào sheet "Dữ liệu"...`
    );

    let res: Response;
    try {
      res = await fetch(APPS_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        redirect: 'follow',
        body: JSON.stringify({
          action: 'replace_sheet',
          sheet: SHEET_ORDER_RAW_DATA,
          clearFirst,
          startRow,
          rows: chunkRows,
        }),
      });
    } catch {
      return {
        synced: false,
        rowsWritten: totalWritten,
        error: 'Không thể kết nối Google Sheets THEO DÕI ĐẶT HÀNG. Vui lòng kiểm tra mạng.',
      };
    }

    if (!res.ok) {
      return {
        synced: false,
        rowsWritten: totalWritten,
        error: `Google Sheets trả về lỗi HTTP ${res.status}.`,
      };
    }

    const text = await res.text();
    if (!text || text.trim().startsWith('<!') || text.trim().startsWith('<html')) {
      return {
        synced: false,
        rowsWritten: totalWritten,
        unsupported: true,
        error: 'Apps Script của trang tính THEO DÕI ĐẶT HÀNG chưa có lệnh replace_sheet.',
      };
    }

    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return {
        synced: false,
        rowsWritten: totalWritten,
        unsupported: true,
        error: 'Phản hồi từ Apps Script không đúng định dạng JSON.',
      };
    }

    if (typeof json.error === 'string' && json.error) {
      const errLower = json.error.toLowerCase();
      if (
        errLower.includes('appendrow') ||
        errLower.includes('rowcontents') ||
        errLower.includes('replace_sheet')
      ) {
        return {
          synced: false,
          rowsWritten: totalWritten,
          unsupported: true,
          error:
            'Apps Script của trang tính THEO DÕI ĐẶT HÀNG chưa có đoạn lệnh xử lý "replace_sheet". Hãy dán đoạn mã bên dưới vào hàm doPost(e) và triển khai phiên bản mới.',
        };
      }
      return { synced: false, rowsWritten: totalWritten, error: json.error };
    }

    if (json.replaced !== true) {
      return {
        synced: false,
        rowsWritten: totalWritten,
        unsupported: true,
        error:
          'Apps Script của trang tính THEO DÕI ĐẶT HÀNG chưa hỗ trợ lệnh "replace_sheet" để xóa dữ liệu cũ trước khi chép.',
      };
    }

    totalWritten += chunkRows.length;
  }

  return { synced: true, rowsWritten: totalWritten };
}

/**
 * Syncs all selected imported orders to sheet "ĐẶT HÀNG" in THEO DÕI ĐẶT HÀNG:
 * - New orders are appended via saveOrderToSheet.
 * - Selected existing orders are updated in place via updateOrderInSheet (preserving status columns).
 */
export async function appendImportedOrdersToSheet(
  drafts: ImportedOrderDraft[],
  startStt: number,
  onProgress?: (percent: number, text: string) => void
): Promise<{ insertedCount: number; updatedCount: number }> {
  let insertedCount = 0;
  let updatedCount = 0;
  let nextStt = startStt;

  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i];

    if (d.existingOrder) {
      onProgress?.(
        Math.round(60 + ((i + 1) / Math.max(1, drafts.length)) * 38),
        `Bước 2/2: Đang cập nhật đơn ${i + 1}/${drafts.length} (${d.maDon || d.khachHang}) trong sheet "ĐẶT HÀNG"...`
      );
      const updatedRecord: OrderRecord = {
        ...d.existingOrder,
        ngayLap: d.ngayLap || d.existingOrder.ngayLap || getTodayVN(),
        nhanVien: d.nhanVien.trim() || d.existingOrder.nhanVien,
        khachHang: d.khachHang.trim() || d.existingOrder.khachHang,
        maDon: d.maDon.trim() || d.existingOrder.maDon,
        loaiDon: d.loaiDon || d.existingOrder.loaiDon || 'Đặt mới',
        maHang: d.maHang.trim() || d.existingOrder.maHang,
        soLuong: Math.max(1, Math.round(Number(d.soLuong) || 1)),
        tongTien: Math.round(Number(d.tongTien) || 0),
        ngayHen: d.ngayHen || d.existingOrder.ngayHen || '',
        ghiChu: d.ghiChu.trim() || d.existingOrder.ghiChu,
      };
      const res = await updateOrderInSheet(updatedRecord, d.existingOrder);
      if (!res.synced) {
        // Fallback: if update isn't supported, append as new row so user data is never lost
        const form: OrderFormValues = {
          ngayLap: updatedRecord.ngayLap,
          nhanVien: updatedRecord.nhanVien,
          khachHang: updatedRecord.khachHang,
          maDon: updatedRecord.maDon,
          loaiDon: updatedRecord.loaiDon,
          maHang: updatedRecord.maHang,
          soLuong: updatedRecord.soLuong,
          tongTien: String(updatedRecord.tongTien),
          ngayHen: updatedRecord.ngayHen,
          ghiChu: updatedRecord.ghiChu,
        };
        await saveOrderToSheet(form, nextStt);
        nextStt += 1;
        insertedCount += 1;
      } else {
        updatedCount += 1;
      }
      continue;
    }

    const form: OrderFormValues = {
      ngayLap: d.ngayLap || getTodayVN(),
      nhanVien: d.nhanVien.trim(),
      khachHang: d.khachHang.trim(),
      maDon: d.maDon.trim(),
      loaiDon: d.loaiDon || 'Đặt mới',
      maHang: d.maHang.trim(),
      soLuong: Math.max(1, Math.round(Number(d.soLuong) || 1)),
      tongTien: String(d.tongTien || 0),
      ngayHen: d.ngayHen || '',
      ghiChu: d.ghiChu.trim(),
    };

    onProgress?.(
      Math.round(60 + ((i + 1) / Math.max(1, drafts.length)) * 38),
      `Bước 2/2: Đang nhập đơn ${i + 1}/${drafts.length} (${d.maDon || d.khachHang}) vào sheet "ĐẶT HÀNG"...`
    );

    await saveOrderToSheet(form, nextStt);
    nextStt += 1;
    insertedCount += 1;
  }

  return { insertedCount, updatedCount };
}
