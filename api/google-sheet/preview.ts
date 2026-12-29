import * as XLSX from 'xlsx';

export interface SheetTabMeta {
  name: string;
  gid: string;
}

export interface ParsedSheetTab {
  name: string;
  gid?: string;
  rows: string[][];
  colHeaders?: string[];
  rowNumbers?: number[];
  totalRows: number;
  totalCols: number;
  truncated: boolean;
}

export interface GoogleSheetPreviewOutcome {
  ok: boolean;
  status?: number;
  tabs?: SheetTabMeta[];
  activeGid?: string;
  sheet?: ParsedSheetTab;
  sheets?: ParsedSheetTab[];
  fetchedAtIso?: string;
  cached?: boolean;
  requiresPublicShare?: boolean;
  error?: string;
}

const TABS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const SHEET_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes
const MAX_SHEETS = 25;
const MAX_ROWS = 1200;
const MAX_COLS = 60;

const tabsMetaCache = new Map<string, { tabs: SheetTabMeta[]; expiresAt: number }>();
const singleTabCache = new Map<
  string,
  { sheet: ParsedSheetTab; fetchedAtIso: string; expiresAt: number }
>();
const fullWorkbookCache = new Map<
  string,
  { sheets: ParsedSheetTab[]; fetchedAtIso: string; expiresAt: number }
>();

const COMMON_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
};

function columnIndexToLetter(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

function decodeHtmlEntities(input: string): string {
  if (!input || !input.includes('&')) return input;
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripHtmlCellText(htmlFragment: string): string {
  if (!htmlFragment) return '';
  const withBreaks = htmlFragment.replace(/<br\s*\/?>/gi, ' ');
  const noTags = withBreaks.replace(/<[^>]*>/g, '');
  return decodeHtmlEntities(noTags).replace(/\r?\n+/g, ' ').trim();
}

function isHiddenStyleOrClass(attrs: string): boolean {
  if (!attrs) return false;
  if (/display\s*:\s*none/i.test(attrs)) return true;
  if (/(?:^|[;"'\s])(?:width|height)\s*:\s*0(?:px|pt|em|rem|%)?(?:\s*[;"']|$)/i.test(attrs)) {
    return true;
  }
  if (/\b(?:hidden|col-hidden|row-hidden)\b/i.test(attrs)) return true;
  return false;
}

function extractNumericAttr(attrs: string, name: string): number {
  const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*["']?(\\d+)["']?`, 'i'));
  if (!m) return 1;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) && n > 1 ? n : 1;
}

/**
 * Parses Google Sheets `/htmlview/sheet?gid=...` HTML table (`<table class="waffle">`).
 * Google Sheets natively omits hidden columns & hidden rows from this HTML table and
 * exposes original column letters (e.g. A, B, F, G) and original row numbers in `<th>` tags.
 */
function parseGoogleHtmlViewSheet(
  html: string,
  tabName: string,
  gid: string
): ParsedSheetTab | null {
  const tableStart = html.indexOf('<table');
  if (tableStart < 0) return null;
  const tableEnd = html.indexOf('</table>', tableStart);
  if (tableEnd < 0) return null;

  const tableHtml = html.slice(tableStart, tableEnd + 8);

  // 1. Parse visible column headers from <thead>
  const theadMatch = tableHtml.match(/<thead[^>]*>([\s\S]*?)<\/thead>/i);
  const rawColMeta: Array<{ letter: string; hidden: boolean }> = [];

  if (theadMatch) {
    const thRegex = /<th([^>]*)>([\s\S]*?)<\/th>/gi;
    let thMatch: RegExpExecArray | null;
    while ((thMatch = thRegex.exec(theadMatch[1])) !== null) {
      const attrs = thMatch[1] || '';
      const inner = stripHtmlCellText(thMatch[2] || '');
      // Skip corner header and frozen-column divider
      if (/\b(?:row-header|freezebar)\b/i.test(attrs)) continue;
      // Extract original column letter from inner text or id="{gid}C{idx}"
      let letter = inner;
      if (!letter) {
        const idColMatch = attrs.match(/\bid\s*=\s*["'][^"']*C(\d+)["']/i);
        if (idColMatch) {
          letter = columnIndexToLetter(parseInt(idColMatch[1], 10));
        } else {
          letter = columnIndexToLetter(rawColMeta.length);
        }
      }
      rawColMeta.push({
        letter,
        hidden: isHiddenStyleOrClass(attrs),
      });
    }
  }

  // 2. Parse visible rows from <tbody>
  const tbodyMatch = tableHtml.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  if (!tbodyMatch) return null;

  const tbodyHtml = tbodyMatch[1];
  const trRegex = /<tr([^>]*)>([\s\S]*?)<\/tr>/gi;
  const parsedRows: string[][] = [];
  const parsedRowNums: number[] = [];

  // Track active rowspans: colSlot -> { remaining: number, value: string }
  const activeRowspans = new Map<number, { remaining: number; value: string }>();

  let trMatch: RegExpExecArray | null;
  let totalVisibleRows = 0;

  while ((trMatch = trRegex.exec(tbodyHtml)) !== null) {
    const trAttrs = trMatch[1] || '';
    const trInner = trMatch[2] || '';

    // Skip horizontal freezebar separator rows
    if (/freezebar-horizontal-handle/i.test(trInner)) continue;

    // Skip explicitly hidden rows
    let rowHidden = isHiddenStyleOrClass(trAttrs);

    // Extract original 1-based row number from <th id="...R{n}"><div>{n+1}</div></th>
    let rowNum = totalVisibleRows + 1;
    const rowThMatch = trInner.match(/<th([^>]*)>([\s\S]*?)<\/th>/i);
    if (rowThMatch) {
      if (isHiddenStyleOrClass(rowThMatch[1] || '')) rowHidden = true;
      const rowThText = stripHtmlCellText(rowThMatch[2] || '');
      const parsedNum = parseInt(rowThText, 10);
      if (Number.isFinite(parsedNum) && parsedNum > 0) {
        rowNum = parsedNum;
      } else {
        const idRowMatch = (rowThMatch[1] || '').match(/\bid\s*=\s*["'][^"']*R(\d+)["']/i);
        if (idRowMatch) {
          rowNum = parseInt(idRowMatch[1], 10) + 1;
        }
      }
    }

    const rowCells: string[] = [];
    const tdRegex = /<td([^>]*)>([\s\S]*?)<\/td>/gi;
    let tdMatch: RegExpExecArray | null;
    let colSlot = 0;

    const advanceRowspans = () => {
      while (activeRowspans.has(colSlot)) {
        const span = activeRowspans.get(colSlot)!;
        if (colSlot < MAX_COLS + 20) {
          rowCells[colSlot] = span.value;
        }
        if (span.remaining <= 1) {
          activeRowspans.delete(colSlot);
        } else {
          span.remaining -= 1;
        }
        colSlot += 1;
      }
    };

    while ((tdMatch = tdRegex.exec(trInner)) !== null) {
      const tdAttrs = tdMatch[1] || '';
      // Skip vertical freezebar divider cell
      if (/\bfreezebar-cell\b/i.test(tdAttrs)) continue;

      advanceRowspans();

      const colspan = extractNumericAttr(tdAttrs, 'colspan');
      const rowspan = extractNumericAttr(tdAttrs, 'rowspan');
      const textVal = stripHtmlCellText(tdMatch[2] || '');

      for (let c = 0; c < colspan; c += 1) {
        const val = c === 0 ? textVal : '';
        if (colSlot < MAX_COLS + 20) {
          rowCells[colSlot] = val;
        }
        if (rowspan > 1) {
          activeRowspans.set(colSlot, { remaining: rowspan - 1, value: '' });
        }
        colSlot += 1;
      }
    }

    // Consume any remaining active rowspans at the end of the row
    advanceRowspans();

    if (rowHidden) continue;

    // Filter out any columns marked hidden via 0px / display:none in <thead>
    let visibleCells: string[];
    if (rawColMeta.length > 0 && rawColMeta.some((m) => m.hidden)) {
      visibleCells = [];
      for (let i = 0; i < rowCells.length; i += 1) {
        if (rawColMeta[i]?.hidden) continue;
        visibleCells.push(rowCells[i] ?? '');
      }
    } else {
      visibleCells = rowCells.map((c) => c ?? '');
    }

    totalVisibleRows += 1;
    if (parsedRows.length < MAX_ROWS + 5) {
      parsedRows.push(visibleCells);
      parsedRowNums.push(rowNum);
    }
  }

  const visibleColHeaders = rawColMeta
    .filter((m) => !m.hidden)
    .map((m) => m.letter);

  return normalizeGridRows(parsedRows, tabName || 'Trang tính', gid, {
    colHeaders: visibleColHeaders.length > 0 ? visibleColHeaders : undefined,
    rowNumbers: parsedRowNums,
    totalRowOverride: totalVisibleRows,
  });
}

function parseCsvFast(csvText: string, maxRows: number, maxCols: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const len = csvText.length;

  for (let i = 0; i < len; i += 1) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && csvText[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      if (row.length < maxCols) {
        row.push(field);
      }
      field = '';
    } else if (ch === '\r') {
      if (i + 1 >= len || csvText[i + 1] !== '\n') {
        if (row.length < maxCols) row.push(field);
        rows.push(row);
        if (rows.length >= maxRows) return rows;
        row = [];
        field = '';
      }
    } else if (ch === '\n') {
      if (row.length < maxCols) row.push(field);
      rows.push(row);
      if (rows.length >= maxRows) return rows;
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    if (row.length < maxCols) row.push(field);
    rows.push(row);
  }
  return rows;
}

function normalizeGridRows(
  rawRows: unknown[][],
  name: string,
  gid?: string,
  meta?: {
    colHeaders?: string[];
    rowNumbers?: number[];
    totalRowOverride?: number;
  }
): ParsedSheetTab {
  let lastNonEmptyRow = rawRows.length - 1;
  while (
    lastNonEmptyRow >= 0 &&
    (!Array.isArray(rawRows[lastNonEmptyRow]) ||
      rawRows[lastNonEmptyRow].every((cell) => String(cell ?? '').trim() === ''))
  ) {
    lastNonEmptyRow -= 1;
  }

  const effectiveRowCount = lastNonEmptyRow + 1;
  const totalRows = Math.max(effectiveRowCount, meta?.totalRowOverride ?? 0);
  const truncated = effectiveRowCount > MAX_ROWS || (meta?.totalRowOverride ?? 0) > MAX_ROWS;
  const keptCount = Math.min(effectiveRowCount, MAX_ROWS);
  const slicedRows = rawRows.slice(0, keptCount);

  let maxCol = 0;
  for (const row of slicedRows) {
    if (!Array.isArray(row)) continue;
    const limit = Math.min(row.length, MAX_COLS);
    for (let c = limit - 1; c >= maxCol; c -= 1) {
      if (String(row[c] ?? '').trim() !== '') {
        maxCol = c + 1;
        break;
      }
    }
  }
  if (maxCol === 0 && slicedRows.length > 0) maxCol = 1;

  const normalizedRows: string[][] = slicedRows.map((row) => {
    const out: string[] = [];
    for (let c = 0; c < maxCol; c += 1) {
      out.push(Array.isArray(row) ? String(row[c] ?? '') : '');
    }
    return out;
  });

  const colHeaders = Array.from({ length: maxCol }, (_, c) =>
    meta?.colHeaders?.[c] ? meta.colHeaders[c] : columnIndexToLetter(c)
  );
  const rowNumbers = meta?.rowNumbers ? meta.rowNumbers.slice(0, keptCount) : undefined;

  return {
    name,
    gid,
    rows: normalizedRows,
    colHeaders,
    rowNumbers,
    totalRows: Math.min(totalRows, effectiveRowCount > 0 ? totalRows : 0),
    totalCols: maxCol,
    truncated,
  };
}

function extractTabsFromHtmlView(html: string): SheetTabMeta[] {
  const tabs: SheetTabMeta[] = [];
  const seenGids = new Set<string>();
  const re =
    /items\.push\(\{name:\s*"((?:\\.|[^"\\])*)"[\s\S]{0,400}?gid:\s*"(\d+)"/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null && tabs.length < MAX_SHEETS) {
    const rawName = match[1];
    const gid = match[2];
    if (!gid || seenGids.has(gid)) continue;
    seenGids.add(gid);
    let decodedName = rawName;
    try {
      decodedName = JSON.parse(`"${rawName}"`) as string;
    } catch {
      decodedName = rawName.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
    tabs.push({ name: decodedName || `Sheet ${tabs.length + 1}`, gid });
  }
  return tabs;
}

async function fetchTabsMetaFast(
  sheetId: string,
  forceRefresh: boolean,
  signal: AbortSignal
): Promise<{ tabs: SheetTabMeta[]; requiresPublicShare?: boolean } | null> {
  const now = Date.now();
  if (!forceRefresh) {
    const cached = tabsMetaCache.get(sheetId);
    if (cached && cached.expiresAt > now) {
      return { tabs: cached.tabs };
    }
  }

  const res = await fetch(`https://docs.google.com/spreadsheets/d/${sheetId}/htmlview`, {
    method: 'GET',
    redirect: 'follow',
    signal,
    headers: COMMON_HEADERS,
  });

  const finalUrl = (res.url || '').toLowerCase();
  if (res.status === 401 || res.status === 403 || finalUrl.includes('accounts.google.com')) {
    return { tabs: [], requiresPublicShare: true };
  }
  if (!res.ok) return null;

  const html = await res.text();
  if (
    html.includes('accounts.google.com/ServiceLogin') ||
    html.includes('accounts.google.com/v3/signin')
  ) {
    return { tabs: [], requiresPublicShare: true };
  }

  const tabs = extractTabsFromHtmlView(html);
  if (tabs.length > 0) {
    tabsMetaCache.set(sheetId, { tabs, expiresAt: now + TABS_CACHE_TTL_MS });
  }
  return { tabs };
}

/**
 * Fetches a single tab via Google Sheets `/htmlview/sheet?gid=...` (~350–500ms) so hidden columns
 * and hidden rows match the original Google Sheet exactly, with fallback to gviz CSV if needed.
 */
async function fetchSingleTabFast(
  sheetId: string,
  gid: string,
  tabName: string,
  forceRefresh: boolean,
  signal: AbortSignal
): Promise<{
  sheet?: ParsedSheetTab;
  fetchedAtIso?: string;
  cached?: boolean;
  requiresPublicShare?: boolean;
  error?: string;
}> {
  const cacheKey = `${sheetId}:${gid}`;
  const now = Date.now();
  if (!forceRefresh) {
    const cached = singleTabCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return {
        sheet: { ...cached.sheet, name: tabName || cached.sheet.name },
        fetchedAtIso: cached.fetchedAtIso,
        cached: true,
      };
    }
  }

  // Primary path: /htmlview/sheet?gid=... preserves hidden columns, hidden rows & exact formatting
  const htmlSheetUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/htmlview/sheet?gid=${encodeURIComponent(
    gid
  )}`;
  try {
    const htmlRes = await fetch(htmlSheetUrl, {
      method: 'GET',
      redirect: 'follow',
      signal,
      headers: COMMON_HEADERS,
    });
    const finalUrl = (htmlRes.url || '').toLowerCase();
    if (
      htmlRes.status === 401 ||
      htmlRes.status === 403 ||
      finalUrl.includes('accounts.google.com')
    ) {
      return {
        requiresPublicShare: true,
        error:
          'Google Sheet đang giới hạn quyền truy cập. Hãy bật chia sẻ "Bất kỳ ai có đường liên kết -> Người xem" hoặc dùng chế độ Chỉnh sửa / Mở ngoài.',
      };
    }
    if (htmlRes.ok) {
      const html = await htmlRes.text();
      if (
        html.includes('accounts.google.com/ServiceLogin') ||
        html.includes('accounts.google.com/v3/signin')
      ) {
        return {
          requiresPublicShare: true,
          error:
            'Google Sheet đang giới hạn quyền truy cập. Hãy bật chia sẻ "Bất kỳ ai có đường liên kết -> Người xem" hoặc dùng chế độ Chỉnh sửa / Mở ngoài.',
        };
      }
      const parsedHtmlSheet = parseGoogleHtmlViewSheet(html, tabName || 'Trang tính', gid);
      if (parsedHtmlSheet) {
        const fetchedAtIso = new Date().toISOString();
        singleTabCache.set(cacheKey, {
          sheet: parsedHtmlSheet,
          fetchedAtIso,
          expiresAt: now + SHEET_CACHE_TTL_MS,
        });
        return { sheet: parsedHtmlSheet, fetchedAtIso };
      }
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err;
    // Fall through to CSV fallback below
  }

  // Fallback path: gviz CSV (if htmlview/sheet markup unavailable)
  const csvUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&gid=${encodeURIComponent(
    gid
  )}`;
  const res = await fetch(csvUrl, {
    method: 'GET',
    redirect: 'follow',
    signal,
    headers: COMMON_HEADERS,
  });

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const finalUrl = (res.url || '').toLowerCase();
  if (
    res.status === 401 ||
    res.status === 403 ||
    finalUrl.includes('accounts.google.com') ||
    contentType.includes('text/html')
  ) {
    return {
      requiresPublicShare: true,
      error:
        'Google Sheet đang giới hạn quyền truy cập. Hãy bật chia sẻ "Bất kỳ ai có đường liên kết -> Người xem" hoặc dùng chế độ Chỉnh sửa / Mở ngoài.',
    };
  }

  if (!res.ok) {
    return { error: `Không thể tải trang tính (HTTP ${res.status}).` };
  }

  const csvText = await res.text();
  const rawRows = parseCsvFast(csvText, MAX_ROWS + 5, MAX_COLS);
  const sheet = normalizeGridRows(rawRows, tabName || 'Trang tính', gid);
  const fetchedAtIso = new Date().toISOString();

  singleTabCache.set(cacheKey, {
    sheet,
    fetchedAtIso,
    expiresAt: now + SHEET_CACHE_TTL_MS,
  });

  return { sheet, fetchedAtIso };
}

async function fetchWorkbookXlsxFallback(
  exportUrl: string,
  cacheKey: string,
  forceRefresh: boolean,
  signal: AbortSignal
): Promise<GoogleSheetPreviewOutcome> {
  const now = Date.now();
  if (!forceRefresh) {
    const cached = fullWorkbookCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return {
        ok: true,
        status: 200,
        sheets: cached.sheets,
        tabs: cached.sheets.map((s, idx) => ({ name: s.name, gid: s.gid || String(idx) })),
        sheet: cached.sheets[0],
        activeGid: cached.sheets[0]?.gid || '0',
        fetchedAtIso: cached.fetchedAtIso,
        cached: true,
      };
    }
  }

  const upstream = await fetch(exportUrl, {
    method: 'GET',
    redirect: 'follow',
    signal,
    headers: {
      ...COMMON_HEADERS,
      Accept:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/octet-stream,*/*;q=0.8',
    },
  });

  const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
  const finalUrl = (upstream.url || '').toLowerCase();
  if (
    upstream.status === 401 ||
    upstream.status === 403 ||
    finalUrl.includes('accounts.google.com') ||
    contentType.includes('text/html')
  ) {
    return {
      ok: false,
      status: 200,
      requiresPublicShare: true,
      error:
        'Google Sheet đang giới hạn quyền truy cập. Hãy bật chia sẻ "Bất kỳ ai có đường liên kết -> Người xem" hoặc dùng chế độ Chỉnh sửa / Mở ngoài.',
    };
  }

  if (!upstream.ok) {
    return {
      ok: false,
      status: 200,
      error: `Không thể tải trang tính (HTTP ${upstream.status}).`,
    };
  }

  const arrayBuffer = await upstream.arrayBuffer();
  const workbook = XLSX.read(Buffer.from(arrayBuffer), {
    type: 'buffer',
    cellDates: false,
    cellStyles: false,
    cellFormula: false,
    cellHTML: false,
    cellNF: false,
    bookDeps: false,
    bookFiles: false,
    bookProps: false,
    bookVBA: false,
  });

  const sheets: ParsedSheetTab[] = [];
  workbook.SheetNames.slice(0, MAX_SHEETS).forEach((sheetName, idx) => {
    const ws = workbook.Sheets[sheetName];
    if (!ws) return;
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      raw: false,
      defval: '',
    });

    // Respect hidden columns (!cols[c].hidden) and hidden rows (!rows[r].hidden) from XLSX
    const colsMeta = Array.isArray(ws['!cols']) ? ws['!cols'] : [];
    const rowsMeta = Array.isArray(ws['!rows']) ? ws['!rows'] : [];

    let rawMaxCols = 0;
    for (const r of rawRows) {
      if (Array.isArray(r) && r.length > rawMaxCols) rawMaxCols = r.length;
    }

    const visibleColIndices: number[] = [];
    const visibleColHeaders: string[] = [];
    for (let c = 0; c < rawMaxCols; c += 1) {
      if (colsMeta[c]?.hidden) continue;
      visibleColIndices.push(c);
      visibleColHeaders.push(columnIndexToLetter(c));
    }

    const filteredRows: unknown[][] = [];
    const visibleRowNums: number[] = [];
    for (let r = 0; r < rawRows.length; r += 1) {
      if (rowsMeta[r]?.hidden) continue;
      const row = Array.isArray(rawRows[r]) ? rawRows[r] : [];
      filteredRows.push(visibleColIndices.map((ci) => row[ci] ?? ''));
      visibleRowNums.push(r + 1);
    }

    sheets.push(
      normalizeGridRows(filteredRows, sheetName, String(idx), {
        colHeaders: visibleColHeaders,
        rowNumbers: visibleRowNums,
      })
    );
  });

  const fetchedAtIso = new Date().toISOString();
  fullWorkbookCache.set(cacheKey, {
    sheets,
    fetchedAtIso,
    expiresAt: now + SHEET_CACHE_TTL_MS,
  });

  return {
    ok: true,
    status: 200,
    sheets,
    tabs: sheets.map((s, idx) => ({ name: s.name, gid: s.gid || String(idx) })),
    sheet: sheets[0],
    activeGid: sheets[0]?.gid || '0',
    fetchedAtIso,
  };
}

export async function fetchGoogleSheetPreview(
  rawUrlInput: string,
  options?: { forceRefresh?: boolean; gid?: string; tabOnly?: boolean }
): Promise<GoogleSheetPreviewOutcome> {
  const rawUrl = String(rawUrlInput || '').trim();
  const forceRefresh = Boolean(options?.forceRefresh);
  const requestedGid = options?.gid && /^\d+$/.test(options.gid) ? options.gid : '';
  const tabOnly = Boolean(options?.tabOnly);

  if (!rawUrl || !rawUrl.startsWith('https://docs.google.com/spreadsheets/')) {
    return {
      ok: false,
      status: 400,
      error: 'Link Google Sheet không hợp lệ.',
    };
  }

  const pubMatch = rawUrl.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/e\/([a-zA-Z0-9_-]{12,180})/);
  const stdMatch = !pubMatch
    ? rawUrl.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{12,120})/)
    : null;
  const urlGidMatch = rawUrl.match(/[#?&]gid=(\d+)/);
  const urlGid = urlGidMatch ? urlGidMatch[1] : '';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14_000);

  try {
    // Published-to-web URLs: use lightweight xlsx (which now also respects hidden cols & rows)
    if (pubMatch && pubMatch[1]) {
      const pubId = pubMatch[1];
      return await fetchWorkbookXlsxFallback(
        `https://docs.google.com/spreadsheets/d/e/${pubId}/pub?output=xlsx`,
        `pub:${pubId}`,
        forceRefresh,
        controller.signal
      );
    }

    if (!stdMatch || !stdMatch[1]) {
      return {
        ok: false,
        status: 400,
        error: 'Không nhận diện được mã trang tính trong đường link.',
      };
    }

    const sheetId = stdMatch[1];

    // Fast path 1: user clicked a specific tab (tabOnly=true & gid known) -> ONLY 1 single-tab request
    if (tabOnly && requestedGid) {
      const cachedTabs = tabsMetaCache.get(sheetId)?.tabs || [];
      const tabName =
        cachedTabs.find((t) => t.gid === requestedGid)?.name || `Sheet ${requestedGid}`;
      const tabOutcome = await fetchSingleTabFast(
        sheetId,
        requestedGid,
        tabName,
        forceRefresh,
        controller.signal
      );
      if (tabOutcome.requiresPublicShare) {
        return {
          ok: false,
          status: 200,
          requiresPublicShare: true,
          error: tabOutcome.error,
        };
      }
      if (tabOutcome.sheet) {
        return {
          ok: true,
          status: 200,
          tabs: cachedTabs.length > 0 ? cachedTabs : undefined,
          activeGid: requestedGid,
          sheet: tabOutcome.sheet,
          fetchedAtIso: tabOutcome.fetchedAtIso,
          cached: tabOutcome.cached,
        };
      }
      return {
        ok: false,
        status: 200,
        error: tabOutcome.error || 'Không thể tải trang tính lúc này.',
      };
    }

    // Fast path 2: initial load -> fetch htmlview (for all tab names) in parallel with active tab htmlview/sheet!
    const targetGid = requestedGid || urlGid;
    if (targetGid) {
      const [tabsMetaRes, tabRes] = await Promise.all([
        fetchTabsMetaFast(sheetId, forceRefresh, controller.signal),
        fetchSingleTabFast(sheetId, targetGid, '', forceRefresh, controller.signal),
      ]);

      if (tabsMetaRes?.requiresPublicShare || tabRes.requiresPublicShare) {
        return {
          ok: false,
          status: 200,
          requiresPublicShare: true,
          error:
            tabRes.error ||
            'Google Sheet đang giới hạn quyền truy cập. Hãy bật chia sẻ "Bất kỳ ai có đường liên kết -> Người xem".',
        };
      }

      const tabs = tabsMetaRes?.tabs || [];
      if (tabRes.sheet) {
        const matchedTab = tabs.find((t) => t.gid === targetGid);
        const resolvedSheet: ParsedSheetTab = {
          ...tabRes.sheet,
          name: matchedTab?.name || tabRes.sheet.name || 'Trang tính',
          gid: targetGid,
        };
        return {
          ok: true,
          status: 200,
          tabs: tabs.length > 0 ? tabs : [{ name: resolvedSheet.name, gid: targetGid }],
          activeGid: targetGid,
          sheet: resolvedSheet,
          fetchedAtIso: tabRes.fetchedAtIso,
          cached: tabRes.cached,
        };
      }
    } else {
      const tabsMetaRes = await fetchTabsMetaFast(sheetId, forceRefresh, controller.signal);
      if (tabsMetaRes?.requiresPublicShare) {
        return {
          ok: false,
          status: 200,
          requiresPublicShare: true,
          error:
            'Google Sheet đang giới hạn quyền truy cập. Hãy bật chia sẻ "Bất kỳ ai có đường liên kết -> Người xem".',
        };
      }
      const tabs = tabsMetaRes?.tabs || [];
      const firstTab = tabs[0] || { name: 'Trang tính 1', gid: '0' };
      const tabRes = await fetchSingleTabFast(
        sheetId,
        firstTab.gid,
        firstTab.name,
        forceRefresh,
        controller.signal
      );
      if (tabRes.requiresPublicShare) {
        return {
          ok: false,
          status: 200,
          requiresPublicShare: true,
          error: tabRes.error,
        };
      }
      if (tabRes.sheet) {
        return {
          ok: true,
          status: 200,
          tabs: tabs.length > 0 ? tabs : [firstTab],
          activeGid: firstTab.gid,
          sheet: { ...tabRes.sheet, name: firstTab.name, gid: firstTab.gid },
          fetchedAtIso: tabRes.fetchedAtIso,
          cached: tabRes.cached,
        };
      }
    }

    // Fallback to lightweight XLSX only if htmlview + csv failed unexpectedly
    return await fetchWorkbookXlsxFallback(
      `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=xlsx`,
      `std:${sheetId}`,
      forceRefresh,
      controller.signal
    );
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 200,
      error: isAbort
        ? 'Tải trang tính quá lâu, vui lòng thử bấm tải lại.'
        : 'Không thể kết nối tới Google Sheets lúc này.',
    };
  } finally {
    clearTimeout(timer);
  }
}

interface VercelLikeRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  json: (payload: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

export const maxDuration = 25;

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ ok: false, error: 'Phương thức không được hỗ trợ.' });
    return;
  }

  const rawUrlParam = req.query?.url;
  const rawUrl = Array.isArray(rawUrlParam) ? rawUrlParam[0] || '' : rawUrlParam || '';
  const gidParam = req.query?.gid;
  const gid = Array.isArray(gidParam) ? gidParam[0] || '' : gidParam || '';
  const tabOnlyParam = req.query?.tabOnly;
  const tabOnly =
    tabOnlyParam === '1' ||
    tabOnlyParam === 'true' ||
    (Array.isArray(tabOnlyParam) && (tabOnlyParam[0] === '1' || tabOnlyParam[0] === 'true'));
  const refreshParam = req.query?.refresh;
  const forceRefresh =
    refreshParam === '1' ||
    refreshParam === 'true' ||
    (Array.isArray(refreshParam) && (refreshParam[0] === '1' || refreshParam[0] === 'true'));

  res.setHeader(
    'Cache-Control',
    forceRefresh
      ? 'no-store, no-cache, must-revalidate'
      : 'public, max-age=30, s-maxage=60, stale-while-revalidate=300'
  );

  const outcome = await fetchGoogleSheetPreview(rawUrl, { forceRefresh, gid, tabOnly });
  res.status(outcome.status || 200).json(outcome);
}
