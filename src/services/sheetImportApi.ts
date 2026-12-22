export const REPORT_SHEET_IMPORT_URL =
  'https://script.google.com/macros/s/AKfycbyhdtGm5WuU9zWHbKz5mIqIoL8X8dhQfoIXt_Cyxw8h8BImeyrzFfBespoKtJfyfnAb/exec';

export type SheetImportKind = 'du_lieu' | 'mua_doi' | 'ban_chay' | 'ton_kho';

export interface SheetImportConfig {
  kind: SheetImportKind;
  buttonLabel: string;
  sheetName: string;
  description: string;
}

export const SHEET_IMPORT_CONFIGS: Record<SheetImportKind, SheetImportConfig> = {
  du_lieu: {
    kind: 'du_lieu',
    buttonLabel: 'Dữ liệu tổng',
    sheetName: 'Dữ liệu',
    description: 'Xóa toàn bộ dữ liệu cũ và dán dữ liệu mới vào sheet "Dữ liệu" trong Google Sheet BÁO CÁO TỔNG HỢP HT23.',
  },
  mua_doi: {
    kind: 'mua_doi',
    buttonLabel: 'Dữ liệu mua đổi',
    sheetName: 'Mua đổi',
    description: 'Xóa toàn bộ dữ liệu cũ và dán dữ liệu mới vào sheet "Mua đổi" trong Google Sheet BÁO CÁO TỔNG HỢP HT23.',
  },
  ban_chay: {
    kind: 'ban_chay',
    buttonLabel: 'Dữ liệu bán chạy',
    sheetName: 'Bán chạy',
    description: 'Thống kê danh sách Top SKUs và Top Nhóm sản phẩm bán chạy 3 tháng từ file đính kèm.',
  },
  ton_kho: {
    kind: 'ton_kho',
    buttonLabel: 'Dữ liệu tồn kho',
    sheetName: 'Tồn kho',
    description: 'Đối chiếu danh sách hàng tồn theo nhóm hàng với lịch sử bán 3 tháng để thống kê sản phẩm bán chậm, tồn chết và tuổi tồn kho.',
  },
};

export type CellPrimitive = string | number | boolean;

export interface ParsedSpreadsheetResult {
  rows: CellPrimitive[][];
  rowCount: number;
  colCount: number;
  sourceSheetName: string;
  allSheetNames: string[];
}

function normalizeSheetLabel(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .toLowerCase();
}

function pad2(n: number): string {
  return String(Math.floor(Math.abs(n))).padStart(2, '0');
}

function formatExcelSerialDate(
  serial: number,
  parseDateCode: (v: number) => { D: number; y: number; m: number; d: number; H: number; M: number; S: number } | null
): string | number {
  const parsed = parseDateCode(serial);
  if (!parsed) return serial;

  const hasTime = parsed.H !== 0 || parsed.M !== 0 || parsed.S !== 0;
  // Pure time value (no date portion, Excel stores as 0 <= serial < 1)
  if (parsed.D === 0 || (serial >= 0 && serial < 1)) {
    return `${pad2(parsed.H)}:${pad2(parsed.M)}:${pad2(parsed.S)}`;
  }

  const dateStr = `${parsed.y}-${pad2(parsed.m)}-${pad2(parsed.d)}`;
  if (!hasTime) {
    return dateStr;
  }
  return `${dateStr} ${pad2(parsed.H)}:${pad2(parsed.M)}:${pad2(parsed.S)}`;
}

export interface ParseSpreadsheetOptions {
  preferredSheetNames?: string[];
}

/**
 * Parses an attached Excel (.xlsx, .xls, .ods) or CSV file into a clean rectangular 2D array
 * preserving exact numbers, Vietnamese strings, and native Google-Sheets-compatible dates/times.
 */
export async function parseSpreadsheetFile(
  file: File,
  options?: ParseSpreadsheetOptions
): Promise<ParsedSpreadsheetResult> {
  const xlsxMod = await import('xlsx');
  const XLSX =
    ((xlsxMod as unknown as { default?: typeof xlsxMod }).default ?? xlsxMod) as typeof xlsxMod;
  const ssf = XLSX.SSF;
  const buffer = await file.arrayBuffer();

  const workbook = XLSX.read(buffer, {
    type: 'array',
    cellDates: false,
    cellNF: true,
    cellStyles: false,
    raw: true,
  });

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error('File không có trang tính (sheet) nào.');
  }

  const nonEmptySheetNames = workbook.SheetNames.filter((name) => {
    const ws = workbook.Sheets[name];
    return Boolean(ws && ws['!ref']);
  });

  if (nonEmptySheetNames.length === 0) {
    throw new Error('File đính kèm không có dữ liệu.');
  }

  let chosenName = nonEmptySheetNames[0];
  const preferred = (options?.preferredSheetNames || [])
    .map(normalizeSheetLabel)
    .filter(Boolean);

  if (preferred.length > 0 && nonEmptySheetNames.length > 1) {
    let matchedName: string | undefined;
    for (const pref of preferred) {
      matchedName = nonEmptySheetNames.find((name) => normalizeSheetLabel(name) === pref);
      if (matchedName) break;
    }
    if (!matchedName) {
      for (const pref of preferred) {
        matchedName = nonEmptySheetNames.find((name) =>
          normalizeSheetLabel(name).includes(pref)
        );
        if (matchedName) break;
      }
    }
    if (matchedName) {
      chosenName = matchedName;
    }
  }

  const worksheet = workbook.Sheets[chosenName];

  if (!worksheet || !worksheet['!ref']) {
    throw new Error('File đính kèm không có dữ liệu.');
  }

  const range = XLSX.utils.decode_range(worksheet['!ref']);
  // Always anchor at column 0 and row 0 so pasted cell positions match ERP sheet layout (A1...)
  const maxRowIdx = range.e.r;
  const maxColIdx = range.e.c;

  const rawRows: CellPrimitive[][] = [];
  let lastNonEmptyRow = -1;
  let lastNonEmptyCol = -1;

  for (let r = 0; r <= maxRowIdx; r++) {
    const rowArr: CellPrimitive[] = [];
    let rowHasValue = false;

    for (let c = 0; c <= maxColIdx; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = worksheet[addr] as
        | { t?: string; v?: unknown; w?: string; z?: string | number }
        | undefined;

      let value: CellPrimitive = '';
      if (cell && cell.v !== undefined && cell.v !== null) {
        if (cell.t === 'n' && typeof cell.v === 'number') {
          let fmt = '';
          if (typeof cell.z === 'string') {
            fmt = cell.z;
          } else if (typeof cell.z === 'number' && ssf && typeof ssf.get_table === 'function') {
            const tbl = ssf.get_table() as Record<number, string>;
            fmt = tbl?.[cell.z] || '';
          }
          if (fmt && ssf && typeof ssf.is_date === 'function' && ssf.is_date(fmt)) {
            value = formatExcelSerialDate(cell.v, ssf.parse_date_code);
          } else {
            value = Number.isFinite(cell.v) ? cell.v : '';
          }
        } else if (cell.t === 'd' && cell.v instanceof Date) {
          const dt = cell.v;
          const y = dt.getFullYear();
          const m = dt.getMonth() + 1;
          const d = dt.getDate();
          const H = dt.getHours();
          const M = dt.getMinutes();
          const S = dt.getSeconds();
          if (y <= 1900) {
            value = `${pad2(H)}:${pad2(M)}:${pad2(S)}`;
          } else if (H === 0 && M === 0 && S === 0) {
            value = `${y}-${pad2(m)}-${pad2(d)}`;
          } else {
            value = `${y}-${pad2(m)}-${pad2(d)} ${pad2(H)}:${pad2(M)}:${pad2(S)}`;
          }
        } else if (cell.t === 'b') {
          value = Boolean(cell.v);
        } else if (cell.t === 'e') {
          value = '';
        } else {
          value = String(cell.v);
        }
      }

      if (value !== '') {
        rowHasValue = true;
        if (c > lastNonEmptyCol) lastNonEmptyCol = c;
      }
      rowArr.push(value);
    }

    if (rowHasValue) {
      lastNonEmptyRow = r;
    }
    rawRows.push(rowArr);
  }

  if (lastNonEmptyRow < 0 || lastNonEmptyCol < 0) {
    throw new Error('File đính kèm hoàn toàn trống, không có dữ liệu để dán.');
  }

  const colCount = lastNonEmptyCol + 1;
  const rows = rawRows
    .slice(0, lastNonEmptyRow + 1)
    .map((row) => row.slice(0, colCount));

  return {
    rows,
    rowCount: rows.length,
    colCount,
    sourceSheetName: chosenName,
    allSheetNames: nonEmptySheetNames,
  };
}

export interface ReplaceSheetResult {
  synced: boolean;
  rowsWritten: number;
  unsupported?: boolean;
  error?: string;
}

const CHUNK_ROW_SIZE = 1000;

/**
 * Replaces all data in the target tab ("Dữ liệu" or "Mua đổi") of Google Sheet BÁO CÁO TỔNG HỢP HT23.
 * Clears all old data on the first batch, then writes the parsed rows cleanly starting at A1.
 */
export async function replaceReportSheetData(
  sheetName: string,
  rows: CellPrimitive[][],
  onProgress?: (percent: number, statusText: string) => void
): Promise<ReplaceSheetResult> {
  if (!rows.length) {
    return { synced: false, rowsWritten: 0, error: 'Không có dòng dữ liệu nào để ghi.' };
  }

  const totalRows = rows.length;
  const totalChunks = Math.ceil(totalRows / CHUNK_ROW_SIZE);
  let totalWritten = 0;

  for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
    const startOffset = chunkIdx * CHUNK_ROW_SIZE;
    const chunkRows = rows.slice(startOffset, startOffset + CHUNK_ROW_SIZE);
    const clearFirst = chunkIdx === 0;
    const startRow = startOffset + 1; // 1-based sheet row

    onProgress?.(
      Math.round((chunkIdx / totalChunks) * 90),
      clearFirst
        ? `Đang xóa dữ liệu cũ & dán ${chunkRows.length}/${totalRows} dòng vào sheet "${sheetName}"...`
        : `Đang dán tiếp ${startOffset + chunkRows.length}/${totalRows} dòng vào sheet "${sheetName}"...`
    );

    let res: Response;
    try {
      res = await fetch(REPORT_SHEET_IMPORT_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        redirect: 'follow',
        body: JSON.stringify({
          action: 'replace_sheet',
          sheet: sheetName,
          clearFirst,
          startRow,
          rows: chunkRows,
        }),
      });
    } catch {
      return {
        synced: false,
        rowsWritten: totalWritten,
        error: 'Không thể kết nối tới Google Sheets. Vui lòng kiểm tra mạng và thử lại.',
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
        error: 'Apps Script chưa hỗ trợ lệnh thay thế toàn bộ sheet (replace_sheet).',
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
        error: 'Phản hồi từ Google Apps Script không đúng định dạng JSON.',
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
            'Google Apps Script của file BÁO CÁO TỔNG HỢP HT23 chưa có đoạn lệnh xử lý "replace_sheet" (nên đang chạy nhầm vào appendRow). Hãy dán đoạn mã bên dưới vào Apps Script và triển khai phiên bản mới.',
        };
      }
      return {
        synced: false,
        rowsWritten: totalWritten,
        error: json.error,
      };
    }

    if (json.replaced !== true) {
      return {
        synced: false,
        rowsWritten: totalWritten,
        unsupported: true,
        error:
          'Google Apps Script hiện tại chưa có đoạn xử lý lệnh "replace_sheet" để xóa dữ liệu cũ và dán dữ liệu mới.',
      };
    }

    totalWritten += chunkRows.length;
  }

  onProgress?.(100, `Đã dán xong ${totalWritten} dòng vào sheet "${sheetName}".`);
  return { synced: true, rowsWritten: totalWritten };
}

export const APPS_SCRIPT_REPLACE_SHEET_SNIPPET = `  if (action === 'replace_sheet') {
    var rows = payload.rows || [];
    var clearFirst = payload.clearFirst !== false;
    var startRow = Number(payload.startRow) || 1;
    if (clearFirst) {
      sheet.clearContents();
    }
    if (rows.length > 0) {
      var numCols = 0;
      for (var i = 0; i < rows.length; i++) {
        if (rows[i] && rows[i].length > numCols) numCols = rows[i].length;
      }
      if (numCols > 0) {
        var normalized = rows.map(function (r) {
          var arr = Array.isArray(r) ? r.slice(0, numCols) : [];
          while (arr.length < numCols) arr.push('');
          return arr;
        });
        var neededRows = startRow + normalized.length - 1;
        if (sheet.getMaxRows() < neededRows) {
          sheet.insertRowsAfter(sheet.getMaxRows(), neededRows - sheet.getMaxRows());
        }
        if (sheet.getMaxColumns() < numCols) {
          sheet.insertColumnsAfter(sheet.getMaxColumns(), numCols - sheet.getMaxColumns());
        }
        sheet.getRange(startRow, 1, normalized.length, numCols).setValues(normalized);
      }
    }
    SpreadsheetApp.flush();
    return ContentService.createTextOutput(JSON.stringify({
      ok: true,
      replaced: true,
      sheet: sheet.getName(),
      rowsWritten: rows.length
    })).setMimeType(ContentService.MimeType.JSON);
  }`;
