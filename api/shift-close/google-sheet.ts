export const DEFAULT_SHIFT_CLOSE_SPREADSHEET_ID = '1DA9t9b29xNhzMWY6YakpNLBSDlKkjTrg';
export const DEFAULT_SHIFT_CLOSE_GOOGLE_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/1DA9t9b29xNhzMWY6YakpNLBSDlKkjTrg/edit?gid=1199789570#gid=1199789570';

const SPREADSHEET_ID_RE = /^[A-Za-z0-9_-]{20,80}$/;
const SPREADSHEET_PATH_RE = /^\/spreadsheets\/d\/([A-Za-z0-9_-]{20,80})(?:\/|$)/;
const CACHE_TTL_MS = 10 * 1000; // 10 second server cache for continuous sync (bypassed via ?refresh=1)
const MAX_CACHE_ENTRIES = 12;
const MAX_XLSX_BYTES = 10 * 1024 * 1024; // 10 MB safety limit

export interface ShiftCloseGoogleSheetOutcome {
  ok: boolean;
  status?: number;
  spreadsheetId?: string;
  xlsxBase64?: string;
  fetchedAtIso?: string;
  cached?: boolean;
  requiresPublicShare?: boolean;
  error?: string;
}

const workbookCache = new Map<
  string,
  { xlsxBase64: string; fetchedAtIso: string; expiresAt: number }
>();

function setBoundedCache(
  key: string,
  value: { xlsxBase64: string; fetchedAtIso: string; expiresAt: number }
) {
  if (workbookCache.has(key)) {
    workbookCache.delete(key);
  }
  workbookCache.set(key, value);
  while (workbookCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = workbookCache.keys().next().value;
    if (!oldestKey) break;
    workbookCache.delete(oldestKey);
  }
}

function extractSafeSpreadsheetId(rawInput?: string): string | null {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return DEFAULT_SHIFT_CLOSE_SPREADSHEET_ID;
  if (SPREADSHEET_ID_RE.test(trimmed)) return trimmed;

  const candidateUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidateUrl);
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'docs.google.com') {
      return null;
    }
    const match = parsed.pathname.match(SPREADSHEET_PATH_RE);
    if (match && match[1] && SPREADSHEET_ID_RE.test(match[1])) {
      return match[1];
    }
  } catch {
    return null;
  }
  return null;
}

export async function fetchShiftCloseGoogleSheetXlsx(options?: {
  urlOrId?: string;
  forceRefresh?: boolean;
}): Promise<ShiftCloseGoogleSheetOutcome> {
  const spreadsheetId = extractSafeSpreadsheetId(options?.urlOrId);
  if (!spreadsheetId) {
    return {
      ok: false,
      status: 400,
      error: 'Link Google Sheet kết ca không hợp lệ (chỉ hỗ trợ link docs.google.com/spreadsheets/d/...).',
    };
  }

  const now = Date.now();
  if (!options?.forceRefresh) {
    const cached = workbookCache.get(spreadsheetId);
    if (cached && cached.expiresAt > now) {
      return {
        ok: true,
        status: 200,
        spreadsheetId,
        xlsxBase64: cached.xlsxBase64,
        fetchedAtIso: cached.fetchedAtIso,
        cached: true,
      };
    }
  }

  // Strictly bound to official docs.google.com export endpoint with validated ID
  const exportUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(
    spreadsheetId
  )}/export?format=xlsx`;

  try {
    const response = await fetch(exportUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
      },
    });

    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        status: 403,
        requiresPublicShare: true,
        error:
          'Google Sheet kết ca chưa bật quyền xem công khai ("Bất kỳ ai có đường liên kết đều có thể xem").',
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        status: response.status >= 400 && response.status < 600 ? response.status : 502,
        error: `Không thể tải Google Sheet kết ca (mã lỗi ${response.status}).`,
      };
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength === 0) {
      return {
        ok: false,
        status: 502,
        error: 'Google Sheet trả về dữ liệu trống.',
      };
    }
    if (arrayBuffer.byteLength > MAX_XLSX_BYTES) {
      return {
        ok: false,
        status: 413,
        error: 'File Google Sheet vượt quá dung lượng cho phép (10 MB).',
      };
    }

    const buf = Buffer.from(arrayBuffer);
    // XLSX is a ZIP archive starting with magic bytes "PK" (0x50 0x4B)
    const isZip = buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b;
    if (!isZip || contentType.includes('text/html')) {
      return {
        ok: false,
        status: 403,
        requiresPublicShare: true,
        error:
          'Google Sheet yêu cầu đăng nhập hoặc chưa chia sẻ công khai nên không đọc được dữ liệu.',
      };
    }

    const xlsxBase64 = buf.toString('base64');
    const fetchedAtIso = new Date().toISOString();

    setBoundedCache(spreadsheetId, {
      xlsxBase64,
      fetchedAtIso,
      expiresAt: Date.now() + CACHE_TTL_MS,
    });

    return {
      ok: true,
      status: 200,
      spreadsheetId,
      xlsxBase64,
      fetchedAtIso,
      cached: false,
    };
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      status: isTimeout ? 504 : 502,
      error: isTimeout
        ? 'Kết nối tới Google Sheet kết ca bị quá thời gian. Vui lòng thử đồng bộ lại.'
        : 'Không thể kết nối tới Google Sheet kết ca. Vui lòng kiểm tra mạng và thử lại.',
    };
  }
}

// Vercel serverless handler compatibility
export default async function handler(
  req: { method?: string; query?: Record<string, string | string[] | undefined> },
  res: { status: (code: number) => { json: (body: unknown) => void } }
) {
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Method not allowed.' });
    return;
  }

  const rawUrl = Array.isArray(req.query?.url) ? req.query?.url[0] : req.query?.url;
  const rawId = Array.isArray(req.query?.id) ? req.query?.id[0] : req.query?.id;
  const rawRefresh = Array.isArray(req.query?.refresh)
    ? req.query?.refresh[0]
    : req.query?.refresh;
  const forceRefresh = rawRefresh === '1' || rawRefresh === 'true';

  const outcome = await fetchShiftCloseGoogleSheetXlsx({
    urlOrId: rawId || rawUrl,
    forceRefresh,
  });
  res.status(outcome.status || 200).json(outcome);
}
