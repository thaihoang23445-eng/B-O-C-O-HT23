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

const GOLD_PRICE_CACHE_KEY = 'ht23_gold_price_cache_v1';

// 5 daily auto-refresh times in Vietnam time (UTC+7): 09:01, 11:30, 14:00, 16:30, 19:00
export const DAILY_GOLD_REFRESH_SLOTS_VN = [
  9 * 60 + 1,   // 09:01
  11 * 60 + 30, // 11:30
  14 * 60,      // 14:00
  16 * 60 + 30, // 16:30
  19 * 60,      // 19:00
] as const;

export const DAILY_GOLD_REFRESH_LABELS = ['09:01', '11:30', '14:00', '16:30', '19:00'] as const;

export interface ClientVietnamClock {
  dateIso: string;
  hour: number;
  minute: number;
  second: number;
  totalMinutes: number;
}

export function getClientVietnamClock(date = new Date()): ClientVietnamClock {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    const rawH = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const hour = rawH === 24 ? 0 : rawH;
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const second = Number(parts.find((p) => p.type === 'second')?.value ?? '0');
    if (y && m && d) {
      return {
        dateIso: `${y}-${m}-${d}`,
        hour,
        minute,
        second,
        totalMinutes: hour * 60 + minute,
      };
    }
  } catch {
    // Fallback to UTC+7
  }
  const vn = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const hour = vn.getUTCHours();
  const minute = vn.getUTCMinutes();
  const second = vn.getUTCSeconds();
  return {
    dateIso: `${vn.getUTCFullYear()}-${String(vn.getUTCMonth() + 1).padStart(2, '0')}-${String(
      vn.getUTCDate()
    ).padStart(2, '0')}`,
    hour,
    minute,
    second,
    totalMinutes: hour * 60 + minute,
  };
}

export function getClientGoldRefreshSlotKeyVN(vn: ClientVietnamClock = getClientVietnamClock()): string {
  let slotIdx = 0;
  for (let i = 0; i < DAILY_GOLD_REFRESH_SLOTS_VN.length; i++) {
    if (vn.totalMinutes >= DAILY_GOLD_REFRESH_SLOTS_VN[i]) {
      slotIdx = i + 1;
    }
  }
  return `${vn.dateIso}#${slotIdx}`;
}

/**
 * Returns true if cached gold price belongs to an earlier daily schedule slot or previous day.
 */
export function shouldForceRefreshGoldPrice(cached: GoldPriceData | null, now = new Date()): boolean {
  if (!cached || !cached.fetchedAt) return true;
  const fetchedDate = new Date(cached.fetchedAt);
  if (Number.isNaN(fetchedDate.getTime())) return true;

  const nowSlot = getClientGoldRefreshSlotKeyVN(getClientVietnamClock(now));
  const fetchedSlot = getClientGoldRefreshSlotKeyVN(getClientVietnamClock(fetchedDate));
  return nowSlot !== fetchedSlot;
}

/**
 * Computes exact milliseconds until the next scheduled daily refresh slot (09:01, 11:30, 14:00, 16:30, 19:00 VN).
 */
export function getMsUntilNextScheduledGoldRefresh(now = new Date()): number {
  const vn = getClientVietnamClock(now);
  const nowSecondsOfDay = vn.hour * 3600 + vn.minute * 60 + vn.second;

  for (const slotMin of DAILY_GOLD_REFRESH_SLOTS_VN) {
    const slotSec = slotMin * 60;
    if (slotSec > nowSecondsOfDay + 5) {
      return (slotSec - nowSecondsOfDay) * 1000;
    }
  }

  // Next scheduled slot is tomorrow at 09:01:00 VN
  const tomorrowFirstSec = 24 * 3600 + DAILY_GOLD_REFRESH_SLOTS_VN[0] * 60;
  return (tomorrowFirstSec - nowSecondsOfDay) * 1000;
}

export function loadCachedGoldPrice(): GoldPriceData | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(GOLD_PRICE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GoldPriceData>;
    if (!parsed || !Array.isArray(parsed.rows) || parsed.rows.length === 0) {
      return null;
    }
    return {
      title: String(parsed.title || 'Bảng giá vàng hôm nay'),
      updatedAtText: String(parsed.updatedAtText || ''),
      unitText: String(parsed.unitText || 'Đơn vị: Đồng/chỉ'),
      noteText: String(parsed.noteText || ''),
      rows: parsed.rows
        .filter((r) => r && typeof r.name === 'string')
        .map((r) => ({
          name: String(r.name),
          buyPrice: String(r.buyPrice || '-'),
          sellPrice: String(r.sellPrice || '-'),
        })),
      sourceUrl: 'https://huythanhjewelry.vn/gia-vang-hom-nay',
      fetchedAt: String(parsed.fetchedAt || ''),
    };
  } catch {
    return null;
  }
}

export function saveCachedGoldPrice(data: GoldPriceData): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(GOLD_PRICE_CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignore quota errors
  }
}

export async function fetchLiveGoldPrices(options?: {
  forceRefresh?: boolean;
}): Promise<GoldPriceData> {
  const qs = options?.forceRefresh ? '?refresh=1' : '';
  const res = await fetch(`/api/gold-price${qs}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  const payload = (await res.json().catch(() => null)) as {
    ok?: boolean;
    goldPrice?: GoldPriceData;
    error?: string;
  } | null;

  if (!res.ok || !payload?.ok || !payload.goldPrice) {
    throw new Error(
      payload?.error || 'Không thể tải bảng giá vàng hôm nay. Vui lòng thử lại.'
    );
  }

  saveCachedGoldPrice(payload.goldPrice);
  return payload.goldPrice;
}
