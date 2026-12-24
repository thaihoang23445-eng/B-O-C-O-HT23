export interface GoldPriceRow {
  name: string;
  buyPrice: string;
  sellPrice: string;
}

export interface GoldPriceData {
  title: string;
  updatedAtText: string;
  unitText: string;
  noteText: string;
  rows: GoldPriceRow[];
  sourceUrl: string;
  fetchedAt: string;
}

const GOLD_PRICE_SOURCE_URL = 'https://huythanhjewelry.vn/gia-vang-hom-nay';
const ALLOWED_HOSTS = new Set(['huythanhjewelry.vn', 'www.huythanhjewelry.vn']);
const CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes server cache

// 5 daily auto-refresh slots in Vietnam time (UTC+7): 09:01, 11:30, 14:00, 16:30, 19:00
export const DAILY_GOLD_REFRESH_SLOTS_VN = [
  9 * 60 + 1,   // 09:01
  11 * 60 + 30, // 11:30
  14 * 60,      // 14:00
  16 * 60 + 30, // 16:30
  19 * 60,      // 19:00
] as const;

interface VietnamClock {
  dateIso: string;
  hour: number;
  minute: number;
  totalMinutes: number;
}

export function getVietnamClock(date = new Date()): VietnamClock {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    const rawH = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const hour = rawH === 24 ? 0 : rawH;
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    if (y && m && d) {
      return {
        dateIso: `${y}-${m}-${d}`,
        hour,
        minute,
        totalMinutes: hour * 60 + minute,
      };
    }
  } catch {
    // Fallback to UTC+7 offset calculation
  }
  const vnMs = date.getTime() + 7 * 60 * 60 * 1000;
  const vn = new Date(vnMs);
  const hour = vn.getUTCHours();
  const minute = vn.getUTCMinutes();
  return {
    dateIso: `${vn.getUTCFullYear()}-${String(vn.getUTCMonth() + 1).padStart(2, '0')}-${String(
      vn.getUTCDate()
    ).padStart(2, '0')}`,
    hour,
    minute,
    totalMinutes: hour * 60 + minute,
  };
}

/**
 * Returns the active daily schedule slot key in Vietnam time (e.g. "2026-12-24#1" for 09:01..11:29).
 * Slot 0 = before 09:01; Slots 1..5 correspond to 09:01, 11:30, 14:00, 16:30, 19:00.
 */
export function getGoldRefreshSlotKeyVN(vn: VietnamClock = getVietnamClock()): string {
  let slotIdx = 0;
  for (let i = 0; i < DAILY_GOLD_REFRESH_SLOTS_VN.length; i++) {
    if (vn.totalMinutes >= DAILY_GOLD_REFRESH_SLOTS_VN[i]) {
      slotIdx = i + 1;
    }
  }
  return `${vn.dateIso}#${slotIdx}`;
}

let cachedGoldPrice: {
  data: GoldPriceData;
  expiresAt: number;
  slotKeyVN: string;
} | null = null;
let inFlightFetch: Promise<{ status: number; data?: GoldPriceData; error?: string }> | null = null;

function isCachedGoldPriceFresh(now = Date.now()): boolean {
  if (!cachedGoldPrice || cachedGoldPrice.expiresAt <= now) return false;
  const currentSlotKey = getGoldRefreshSlotKeyVN(getVietnamClock(new Date(now)));
  return cachedGoldPrice.slotKeyVN === currentSlotKey;
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    });
}

function stripHtmlTags(raw: string): string {
  return decodeHtmlEntities(
    raw
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseHuyThanhGoldPriceHtml(html: string): GoldPriceData | null {
  const tableMatches = html.match(/<table\b[^>]*>[\s\S]*?<\/table>/gi) || [];
  let targetTable = '';

  for (const tbl of tableMatches) {
    const plain = stripHtmlTags(tbl).toLowerCase();
    if (plain.includes('loại vàng') && (plain.includes('giá mua') || plain.includes('giá bán'))) {
      targetTable = tbl;
      break;
    }
  }
  if (!targetTable && tableMatches.length > 0) {
    targetTable = tableMatches[0] ?? '';
  }
  if (!targetTable) return null;

  // Extract metadata right before the gold table
  const tableIdx = html.indexOf(targetTable);
  const headerSlice = tableIdx > 0 ? html.slice(Math.max(0, tableIdx - 2000), tableIdx) : '';
  const headerText = stripHtmlTags(headerSlice);

  const updatedMatch = headerText.match(
    /Cập nhật(?:\s+vào)?\s+lúc\s+([0-9]{1,2}:[0-9]{2}(?:\s+ngày\s+[0-9]{1,2}\/[0-9]{1,2}\/[0-9]{4})?)/i
  );
  const updatedAtText = updatedMatch
    ? `Cập nhật lúc ${updatedMatch[1].replace(/\s+/g, ' ').trim()}`
    : '';

  const unitMatch = headerText.match(/\(?\s*Đơn vị\s*:\s*([^)•\n]+?)\)?(?:\s+Lưu ý|$)/i);
  const unitText = unitMatch ? `Đơn vị: ${unitMatch[1].replace(/[()]/g, '').trim()}` : 'Đơn vị: Đồng/chỉ';

  const noteMatch = headerText.match(/Lưu ý\s*:\s*([^<\n]{5,180})/i);
  const noteText = noteMatch ? `Lưu ý: ${noteMatch[1].trim()}` : '';

  const tbodyMatch = targetTable.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i);
  const rowSource = tbodyMatch ? tbodyMatch[1] : targetTable;
  const trMatches = rowSource.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || [];

  const rows: GoldPriceRow[] = [];
  for (const tr of trMatches) {
    const tdMatches = tr.match(/<td\b[^>]*>[\s\S]*?<\/td>/gi);
    if (!tdMatches || tdMatches.length < 3) continue;

    const name = stripHtmlTags(tdMatches[0]).slice(0, 100);
    const buyPrice = stripHtmlTags(tdMatches[1]).slice(0, 40) || '-';
    const sellPrice = stripHtmlTags(tdMatches[2]).slice(0, 40) || '-';
    if (!name) continue;

    rows.push({ name, buyPrice, sellPrice });
    if (rows.length >= 20) break;
  }

  if (rows.length === 0) return null;

  return {
    title: 'Bảng giá vàng hôm nay',
    updatedAtText,
    unitText,
    noteText,
    rows,
    sourceUrl: GOLD_PRICE_SOURCE_URL,
    fetchedAt: new Date().toISOString(),
  };
}

async function fetchHuyThanhGoldPriceHtml(): Promise<string> {
  let currentUrl = new URL(GOLD_PRICE_SOURCE_URL);

  for (let hop = 0; hop < 4; hop++) {
    if (currentUrl.protocol !== 'https:' || !ALLOWED_HOSTS.has(currentUrl.hostname)) {
      throw new Error('Nguồn dữ liệu không hợp lệ.');
    }

    const res = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
      },
      signal: AbortSignal.timeout(12000),
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error('Không thể chuyển hướng tới trang giá vàng.');
      const nextUrl = new URL(loc, currentUrl);
      if (nextUrl.protocol !== 'https:' || !ALLOWED_HOSTS.has(nextUrl.hostname)) {
        throw new Error('Chuyển hướng không hợp lệ.');
      }
      currentUrl = nextUrl;
      continue;
    }

    if (!res.ok) {
      throw new Error(`Trang giá vàng phản hồi lỗi HTTP ${res.status}.`);
    }

    return await res.text();
  }

  throw new Error('Quá số lần chuyển hướng khi tải bảng giá vàng.');
}

export async function getHuyThanhGoldPrices(
  options?: { forceRefresh?: boolean }
): Promise<{ status: number; data?: GoldPriceData; error?: string }> {
  const forceRefresh = Boolean(options?.forceRefresh);
  const now = Date.now();

  if (!forceRefresh && isCachedGoldPriceFresh(now) && cachedGoldPrice) {
    return { status: 200, data: cachedGoldPrice.data };
  }

  if (inFlightFetch) {
    return inFlightFetch;
  }

  inFlightFetch = (async () => {
    try {
      const html = await fetchHuyThanhGoldPriceHtml();
      const parsed = parseHuyThanhGoldPriceHtml(html);
      if (!parsed) {
        return {
          status: 502,
          error: 'Không đọc được bảng giá vàng từ huythanhjewelry.vn lúc này.',
        };
      }
      cachedGoldPrice = {
        data: parsed,
        expiresAt: Date.now() + CACHE_TTL_MS,
        slotKeyVN: getGoldRefreshSlotKeyVN(),
      };
      return { status: 200, data: parsed };
    } catch (err) {
      // If a stale cache exists from today and upstream hiccups, serve the cached data cleanly
      if (cachedGoldPrice && !forceRefresh) {
        return { status: 200, data: cachedGoldPrice.data };
      }
      console.error('[GoldPrice] Fetch failed:', err);
      return {
        status: 502,
        error: 'Không thể tải bảng giá vàng hôm nay từ Huy Thành Jewelry. Vui lòng thử lại.',
      };
    } finally {
      inFlightFetch = null;
    }
  })();

  return inFlightFetch;
}

// ==================== VERCEL SERVERLESS HANDLER ====================

interface VercelLikeRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  headers?: Record<string, string | string[] | undefined>;
}

interface VercelLikeResponse {
  status: (code: number) => VercelLikeResponse;
  json: (payload: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

export const maxDuration = 20;

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Phương thức không được hỗ trợ.' });
    return;
  }

  const refreshParam = req.query?.refresh;
  const isCronHit =
    Boolean(req.headers?.['x-vercel-cron']) ||
    String(req.headers?.['user-agent'] || '').toLowerCase().includes('vercel-cron');
  const forceRefresh =
    isCronHit ||
    refreshParam === '1' ||
    refreshParam === 'true' ||
    (Array.isArray(refreshParam) && (refreshParam[0] === '1' || refreshParam[0] === 'true'));

  res.setHeader(
    'Cache-Control',
    forceRefresh
      ? 'no-store, no-cache, must-revalidate'
      : 'public, max-age=60, s-maxage=120, stale-while-revalidate=300'
  );

  const outcome = await getHuyThanhGoldPrices({ forceRefresh });
  if (outcome.data) {
    res.status(200).json({ ok: true, goldPrice: outcome.data });
    return;
  }
  res.status(outcome.status || 502).json({
    error: outcome.error || 'Không thể tải bảng giá vàng hôm nay.',
  });
}
