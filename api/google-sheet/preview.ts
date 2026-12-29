import * as XLSX from 'xlsx';

export interface SheetTabMeta {
  name: string;
  gid: string;
}

export interface ParsedSheetTab {
  name: string;
  gid?: string;
  rows: string[][];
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
const MAX_COLS = 40;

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
      // ignore CR; handled on LF or standalone CR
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
  gid?: string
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
  const truncated = effectiveRowCount > MAX_ROWS;
  const slicedRows = rawRows.slice(0, Math.min(effectiveRowCount, MAX_ROWS));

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

  return {
    name,
    gid,
    rows: normalizedRows,
    totalRows: effectiveRowCount,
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

async function fetchSingleTabCsvFast(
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
    sheets.push(normalizeGridRows(rawRows, sheetName, String(idx)));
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
    // Published-to-web URLs: use fast lightweight xlsx fallback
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

    // Fast path 1: user clicked a specific tab (tabOnly=true & gid known) -> ONLY 1 tiny CSV request (~250ms!)
    if (tabOnly && requestedGid) {
      const cachedTabs = tabsMetaCache.get(sheetId)?.tabs || [];
      const tabName =
        cachedTabs.find((t) => t.gid === requestedGid)?.name || `Sheet ${requestedGid}`;
      const csvOutcome = await fetchSingleTabCsvFast(
        sheetId,
        requestedGid,
        tabName,
        forceRefresh,
        controller.signal
      );
      if (csvOutcome.requiresPublicShare) {
        return {
          ok: false,
          status: 200,
          requiresPublicShare: true,
          error: csvOutcome.error,
        };
      }
      if (csvOutcome.sheet) {
        return {
          ok: true,
          status: 200,
          tabs: cachedTabs.length > 0 ? cachedTabs : undefined,
          activeGid: requestedGid,
          sheet: csvOutcome.sheet,
          fetchedAtIso: csvOutcome.fetchedAtIso,
          cached: csvOutcome.cached,
        };
      }
      return {
        ok: false,
        status: 200,
        error: csvOutcome.error || 'Không thể tải trang tính lúc này.',
      };
    }

    // Fast path 2: initial load -> fetch lightweight htmlview (for all tab names) in parallel with active tab CSV!
    const targetGid = requestedGid || urlGid;
    if (targetGid) {
      const [tabsMetaRes, csvRes] = await Promise.all([
        fetchTabsMetaFast(sheetId, forceRefresh, controller.signal),
        fetchSingleTabCsvFast(sheetId, targetGid, '', forceRefresh, controller.signal),
      ]);

      if (tabsMetaRes?.requiresPublicShare || csvRes.requiresPublicShare) {
        return {
          ok: false,
          status: 200,
          requiresPublicShare: true,
          error:
            csvRes.error ||
            'Google Sheet đang giới hạn quyền truy cập. Hãy bật chia sẻ "Bất kỳ ai có đường liên kết -> Người xem".',
        };
      }

      const tabs = tabsMetaRes?.tabs || [];
      if (csvRes.sheet) {
        const matchedTab = tabs.find((t) => t.gid === targetGid);
        const resolvedSheet: ParsedSheetTab = {
          ...csvRes.sheet,
          name: matchedTab?.name || csvRes.sheet.name || 'Trang tính',
          gid: targetGid,
        };
        return {
          ok: true,
          status: 200,
          tabs: tabs.length > 0 ? tabs : [{ name: resolvedSheet.name, gid: targetGid }],
          activeGid: targetGid,
          sheet: resolvedSheet,
          fetchedAtIso: csvRes.fetchedAtIso,
          cached: csvRes.cached,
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
      const csvRes = await fetchSingleTabCsvFast(
        sheetId,
        firstTab.gid,
        firstTab.name,
        forceRefresh,
        controller.signal
      );
      if (csvRes.requiresPublicShare) {
        return {
          ok: false,
          status: 200,
          requiresPublicShare: true,
          error: csvRes.error,
        };
      }
      if (csvRes.sheet) {
        return {
          ok: true,
          status: 200,
          tabs: tabs.length > 0 ? tabs : [firstTab],
          activeGid: firstTab.gid,
          sheet: { ...csvRes.sheet, name: firstTab.name, gid: firstTab.gid },
          fetchedAtIso: csvRes.fetchedAtIso,
          cached: csvRes.cached,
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
