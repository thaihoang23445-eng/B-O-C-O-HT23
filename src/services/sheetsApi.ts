import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type { OrderFormValues, OrderRecord } from '../types/order';

const ORDERS_STORE_ID = 'ht23';
const ORDERS_CHUNK_SIZE = 250;
const ORDERS_MAX_CHUNKS = 40;

export interface SaveOrdersCloudOptions {
  /**
   * 'merge' (default): reads latest cloud orders inside the serialized write queue
   * and preserves any cloud orders not explicitly listed in `deletedIds`.
   * 'replace': writes the provided list directly (used only for explicit full replacement).
   */
  mode?: 'merge' | 'replace';
  /** Explicit order IDs intentionally deleted by the user. */
  deletedIds?: string[];
  /**
   * When set (e.g. background Column R auto-return), ONLY applies status updates for these
   * specific order IDs onto the latest cloud list so stale local caches can never delete orders.
   */
  patchOnlyIds?: string[];
  /** Optional currentMonthId ("YYYY-MM") to also prune returned orders from previous months during merge. */
  pruneBeforeMonthId?: string;
}

export interface SaveOrdersCloudResult {
  synced: boolean;
  mergedOrders?: OrderRecord[];
  revision?: number;
  reason?: 'not-signed-in' | 'permission-denied' | 'error';
  errorMessage?: string;
}

/**
 * Returns today's date string in YYYY-MM-DD using Vietnam timezone (UTC+7).
 */
export function getTodayVN(): string {
  const now = new Date();
  const vnTime = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return vnTime.toISOString().slice(0, 10);
}

/**
 * Returns current Vietnam (UTC+7) timestamp in "YYYY-MM-DD HH:mm:ss" format (19 chars).
 * Preserves exact chronological ordering for returned orders while staying compatible with
 * parseSheetDate() and formatDateVN().
 */
export function getNowTimestampVN(): string {
  const now = new Date();
  const vnTime = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return vnTime.toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Parses spreadsheet dates (ISO UTC strings, Excel serial numbers,
 * YYYY-MM-DD, or DD/MM/YYYY) into normalized YYYY-MM-DD strings.
 */
export function parseSheetDate(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';

  // Excel / spreadsheet serial date number (e.g. 46362 -> 2026-12-06)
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
  const dmyMatch = raw.match(
    /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/
  );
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

  // ISO timestamp -> VN UTC+7 date
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const vnDate = new Date(parsed.getTime() + 7 * 60 * 60 * 1000);
    return vnDate.toISOString().slice(0, 10);
  }

  return '';
}

/**
 * Converts a YYYY-MM-DD (or DD/MM/YYYY) date into Vietnamese DD/MM/YYYY format.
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
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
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
 * Records the exact epoch ms timestamp when an order is entered/imported.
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

// ==================== FIREBASE CLOUD STORAGE FOR ORDERS ====================

function sanitizeStaffCode(raw?: string | null): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return cleaned || 'HT23';
}

function clampInt(value: unknown, min: number, max: number): number {
  const num = Math.round(Number(value));
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

function clampNumber(value: unknown, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

export function sanitizeOrderRecord(
  raw: Partial<OrderRecord>,
  fallbackIndex = 0
): OrderRecord {
  const rawId = String(raw.id ?? '').trim().slice(0, 128);
  const safeId = rawId || `ord-${Date.now()}-${fallbackIndex}`;

  return {
    id: safeId,
    rowNumber: clampInt(raw.rowNumber ?? fallbackIndex + 1, 0, 100000),
    stt: clampInt(raw.stt ?? fallbackIndex + 1, 0, 100000),
    ngayLap: String(raw.ngayLap ?? '').trim().slice(0, 32),
    nhanVien: String(raw.nhanVien ?? '').trim().slice(0, 100),
    khachHang: String(raw.khachHang ?? '').trim().slice(0, 200),
    maDon: String(raw.maDon ?? '').trim().slice(0, 64),
    loaiDon: (String(raw.loaiDon ?? 'Đặt mới').trim() || 'Đặt mới').slice(0, 60),
    maHang: String(raw.maHang ?? '').trim().slice(0, 500),
    soLuong: clampNumber(raw.soLuong ?? 0, 0, 100000),
    tongTien: clampNumber(raw.tongTien ?? 0, 0, 100000000000),
    ngayHen: String(raw.ngayHen ?? '').trim().slice(0, 32),
    daCoHang: Boolean(raw.daCoHang),
    ngayNhanHang: String(raw.ngayNhanHang ?? '').trim().slice(0, 32),
    traHang: Boolean(raw.traHang),
    ngayTra: String(raw.ngayTra ?? '').trim().slice(0, 32),
    ghiChu: String(raw.ghiChu ?? '').trim().slice(0, 1000),
  };
}

export function sortOrdersNewestFirst(orders: OrderRecord[]): OrderRecord[] {
  return [...orders].sort((a, b) => {
    const dateCompare = (b.ngayLap || '').localeCompare(a.ngayLap || '');
    if (dateCompare !== 0) return dateCompare;
    if (b.stt !== a.stt) return b.stt - a.stt;
    return b.rowNumber - a.rowNumber;
  });
}

function getReturnedSortKey(ngayTra: string): string {
  const raw = (ngayTra || '').trim();
  if (!raw) return '';
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}:\d{2}:\d{2}))?/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]} ${isoMatch[4] || '00:00:00'}`;
  }
  const parsed = parseSheetDate(raw);
  return parsed ? `${parsed} 00:00:00` : '';
}

export function sortReturnedOrdersNewestFirst(orders: OrderRecord[]): OrderRecord[] {
  return [...orders].sort((a, b) => {
    const returnCompare = getReturnedSortKey(b.ngayTra).localeCompare(
      getReturnedSortKey(a.ngayTra)
    );
    if (returnCompare !== 0) return returnCompare;

    const receiveCompare = (parseSheetDate(b.ngayNhanHang) || '').localeCompare(
      parseSheetDate(a.ngayNhanHang) || ''
    );
    if (receiveCompare !== 0) return receiveCompare;

    const dateCompare = (b.ngayLap || '').localeCompare(a.ngayLap || '');
    if (dateCompare !== 0) return dateCompare;

    if (b.stt !== a.stt) return b.stt - a.stt;
    return b.rowNumber - a.rowNumber;
  });
}

export function buildNewOrderRecord(
  values: OrderFormValues,
  existingOrders: OrderRecord[]
): OrderRecord {
  const nextStt = existingOrders.reduce((max, o) => (o.stt > max ? o.stt : max), 0) + 1;
  const nextRowNumber =
    existingOrders.reduce((max, o) => (o.rowNumber > max ? o.rowNumber : max), 0) + 1;
  const ngayLap = values.ngayLap || getTodayVN();

  recordOrderEnteredAt(
    values.maDon,
    values.khachHang,
    values.maHang,
    ngayLap,
    Date.now()
  );

  return sanitizeOrderRecord(
    {
      id: `ord-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      rowNumber: nextRowNumber,
      stt: nextStt,
      ngayLap,
      nhanVien: values.nhanVien.trim(),
      khachHang: values.khachHang.trim(),
      maDon: values.maDon.trim(),
      loaiDon: values.loaiDon || 'Đặt mới',
      maHang: values.maHang.trim(),
      soLuong: Number(values.soLuong) || 0,
      tongTien: parseVNDInput(values.tongTien),
      ngayHen: values.ngayHen || '',
      daCoHang: false,
      ngayNhanHang: '',
      traHang: false,
      ngayTra: '',
      ghiChu: values.ghiChu.trim(),
    },
    nextRowNumber
  );
}

async function readOrderChunks(chunkCount: number): Promise<OrderRecord[]> {
  const safeCount = clampInt(chunkCount, 0, ORDERS_MAX_CHUNKS);
  if (safeCount === 0) return [];

  const snaps = await Promise.all(
    Array.from({ length: safeCount }, (_, idx) =>
      getDoc(doc(db, 'store_orders_chunks', `${ORDERS_STORE_ID}_${idx}`))
    )
  );

  const merged: OrderRecord[] = [];
  for (const snap of snaps) {
    if (!snap.exists()) continue;
    const data = snap.data() as Record<string, unknown>;
    const rawItems = Array.isArray(data.items) ? data.items : [];
    for (let i = 0; i < rawItems.length; i++) {
      const item = rawItems[i];
      if (item && typeof item === 'object') {
        merged.push(sanitizeOrderRecord(item as Partial<OrderRecord>, merged.length));
      }
    }
  }
  return sortOrdersNewestFirst(merged);
}

/**
 * Fetches all orders from Firebase Firestore cloud storage.
 * Returns null if the cloud store has not been initialized yet.
 */
export async function fetchOrdersFromCloud(): Promise<OrderRecord[] | null> {
  const metaPath = `store_orders_meta/${ORDERS_STORE_ID}`;
  try {
    const metaSnap = await getDoc(doc(db, 'store_orders_meta', ORDERS_STORE_ID));
    if (!metaSnap.exists()) return null;
    const meta = metaSnap.data() as Record<string, unknown>;
    const chunkCount = clampInt(meta.chunkCount ?? 0, 0, ORDERS_MAX_CHUNKS);
    return await readOrderChunks(chunkCount);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, metaPath);
  }
}

let ordersWriteQueue: Promise<unknown> = Promise.resolve();
let pendingOrdersWriteCount = 0;
let lastLocalCommittedRevision = 0;

export function hasPendingOrderWrites(): boolean {
  return pendingOrdersWriteCount > 0;
}

function normalizeOrderMatchKey(raw?: string | null): string {
  return String(raw ?? '')
    .normalize('NFC')
    .replace(/\s+/g, '')
    .trim()
    .toUpperCase();
}

function mergeOrdersWithCloud(
  localOrders: OrderRecord[],
  cloudOrders: OrderRecord[],
  options?: SaveOrdersCloudOptions
): OrderRecord[] {
  const mode = options?.mode ?? 'merge';
  const pruneMonth = options?.pruneBeforeMonthId;

  if (mode === 'replace') {
    const base = pruneMonth
      ? pruneReturnedOrdersFromPreviousMonths(localOrders, pruneMonth).keptOrders
      : localOrders;
    return sortOrdersNewestFirst(base);
  }

  const deletedSet = new Set((options?.deletedIds || []).filter(Boolean));
  const patchOnlySet =
    options?.patchOnlyIds && options.patchOnlyIds.length > 0
      ? new Set(options.patchOnlyIds.filter(Boolean))
      : null;

  // Targeted background patch (e.g. auto-return Column R): ONLY mutate matching IDs on top of latest cloud state.
  if (patchOnlySet) {
    const localById = new Map<string, OrderRecord>();
    for (const item of localOrders) {
      if (patchOnlySet.has(item.id)) {
        localById.set(item.id, item);
      }
    }

    const baseList = cloudOrders.length > 0 ? cloudOrders : localOrders;
    const merged = baseList
      .filter((item) => !deletedSet.has(item.id))
      .map((cloudItem) => {
        const patch = localById.get(cloudItem.id);
        if (!patch) return cloudItem;
        if (cloudItem.traHang) return cloudItem;
        return sanitizeOrderRecord({
          ...cloudItem,
          traHang: patch.traHang,
          ngayTra: patch.ngayTra || cloudItem.ngayTra,
          daCoHang: patch.daCoHang || cloudItem.daCoHang,
          ngayNhanHang: patch.ngayNhanHang || cloudItem.ngayNhanHang,
        });
      });

    const kept = pruneMonth
      ? pruneReturnedOrdersFromPreviousMonths(merged, pruneMonth).keptOrders
      : merged;
    return sortOrdersNewestFirst(kept);
  }

  // Standard safe merge: start from latest cloud orders (minus explicitly deleted IDs), then apply all local orders.
  const mergedById = new Map<string, OrderRecord>();
  const idByMaDon = new Map<string, string>();

  for (const cloudItem of cloudOrders) {
    if (deletedSet.has(cloudItem.id)) continue;
    mergedById.set(cloudItem.id, cloudItem);
    const codeKey = normalizeOrderMatchKey(cloudItem.maDon);
    if (codeKey && !idByMaDon.has(codeKey)) {
      idByMaDon.set(codeKey, cloudItem.id);
    }
  }

  for (const localItem of localOrders) {
    if (deletedSet.has(localItem.id)) continue;
    if (mergedById.has(localItem.id)) {
      mergedById.set(localItem.id, localItem);
      const codeKey = normalizeOrderMatchKey(localItem.maDon);
      if (codeKey) {
        idByMaDon.set(codeKey, localItem.id);
      }
      continue;
    }

    // Prevent cross-device duplicate creation if the same maDon already exists in cloud under a different generated ID
    const codeKey = normalizeOrderMatchKey(localItem.maDon);
    const existingIdForCode = codeKey ? idByMaDon.get(codeKey) : undefined;
    if (existingIdForCode && mergedById.has(existingIdForCode)) {
      const existingCloud = mergedById.get(existingIdForCode)!;
      mergedById.set(
        existingIdForCode,
        sanitizeOrderRecord({
          ...localItem,
          id: existingCloud.id,
          stt: existingCloud.stt,
          rowNumber: existingCloud.rowNumber,
          daCoHang: localItem.daCoHang || existingCloud.daCoHang,
          ngayNhanHang: localItem.ngayNhanHang || existingCloud.ngayNhanHang,
          traHang: localItem.traHang || existingCloud.traHang,
          ngayTra: localItem.ngayTra || existingCloud.ngayTra,
        })
      );
      continue;
    }

    mergedById.set(localItem.id, localItem);
    if (codeKey) {
      idByMaDon.set(codeKey, localItem.id);
    }
  }

  const combined = Array.from(mergedById.values());
  const kept = pruneMonth
    ? pruneReturnedOrdersFromPreviousMonths(combined, pruneMonth).keptOrders
    : combined;
  return sortOrdersNewestFirst(kept);
}

/**
 * Subscribes to real-time order updates from Firebase Firestore.
 * Calls onData(null) when cloud has no orders document yet, or onData(orders) when synced.
 */
export function subscribeOrdersFromCloud(
  onData: (orders: OrderRecord[] | null) => void,
  onError?: (error: unknown) => void
): () => void {
  const metaPath = `store_orders_meta/${ORDERS_STORE_ID}`;
  const metaRef = doc(db, 'store_orders_meta', ORDERS_STORE_ID);
  let activeFetchId = 0;
  let lastRevisionKey: string | null = null;

  return onSnapshot(
    metaRef,
    (snap) => {
      if (!snap.exists()) {
        if (pendingOrdersWriteCount > 0) return;
        lastRevisionKey = null;
        onData(null);
        return;
      }
      const meta = snap.data() as Record<string, unknown>;
      const chunkCount = clampInt(meta.chunkCount ?? 0, 0, ORDERS_MAX_CHUNKS);
      const revision = typeof meta.revision === 'number' ? meta.revision : 0;
      const totalCount = typeof meta.totalCount === 'number' ? meta.totalCount : 0;
      // Ignore stale snapshots older than a revision we already committed locally
      if (revision > 0 && revision < lastLocalCommittedRevision) {
        return;
      }
      const revisionKey = `${revision}:${chunkCount}:${totalCount}`;
      if (revision > 0 && revisionKey === lastRevisionKey) {
        return;
      }
      const fetchId = ++activeFetchId;

      const fetchAndEmit = async () => {
        // Wait for any in-flight local write queue to finish so a stale snapshot never clobbers an optimistic save
        if (pendingOrdersWriteCount > 0) {
          await ordersWriteQueue.catch(() => undefined);
          if (fetchId !== activeFetchId) return;
          if (revision > 0 && revision < lastLocalCommittedRevision) return;
        }
        const orders = await readOrderChunks(chunkCount);
        if (fetchId === activeFetchId) {
          if (pendingOrdersWriteCount > 0) return;
          if (revision > 0 && revision < lastLocalCommittedRevision) return;
          lastRevisionKey = revisionKey;
          onData(orders);
        }
      };

      void fetchAndEmit().catch((error) => {
        try {
          handleFirestoreError(error, OperationType.GET, metaPath);
        } catch (wrapped) {
          onError?.(wrapped);
        }
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, metaPath);
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

/**
 * Saves orders atomically into Firebase Firestore chunked storage using a serialized FIFO queue.
 * By default (`mode: 'merge'`), reads the latest cloud orders inside the write lock and preserves
 * orders created on other devices unless explicitly listed in `options.deletedIds`.
 */
export function saveOrdersToCloud(
  orders: OrderRecord[],
  userInfo?: { code?: string; name?: string },
  options?: SaveOrdersCloudOptions
): Promise<SaveOrdersCloudResult> {
  pendingOrdersWriteCount += 1;

  const task = ordersWriteQueue
    .catch(() => undefined)
    .then(async (): Promise<SaveOrdersCloudResult> => {
      const user = auth.currentUser;
      const updatedByCode = sanitizeStaffCode(userInfo?.code || user?.email?.split('@')[0]);
      const actorUid = user ? user.uid : `staff_${updatedByCode}`;

      const metaPath = `store_orders_meta/${ORDERS_STORE_ID}`;
      const metaRef = doc(db, 'store_orders_meta', ORDERS_STORE_ID);

      try {
        const maxItems = ORDERS_CHUNK_SIZE * ORDERS_MAX_CHUNKS;

        const metaSnap = await getDoc(metaRef);
        const prevMeta = metaSnap.exists()
          ? (metaSnap.data() as Record<string, unknown>)
          : null;
        const prevChunkCount = prevMeta
          ? clampInt(prevMeta.chunkCount ?? 0, 0, ORDERS_MAX_CHUNKS)
          : 0;
        const prevRevision = prevMeta ? clampInt(prevMeta.revision ?? 0, 0, 100000000) : 0;

        // Read existing chunks once: used both for createdAt immutability AND for cloud-safe merging
        const prevChunkSnaps = await Promise.all(
          Array.from({ length: prevChunkCount }, (_, idx) =>
            getDoc(doc(db, 'store_orders_chunks', `${ORDERS_STORE_ID}_${idx}`))
          )
        );

        const prevCloudOrders: OrderRecord[] = [];
        for (const snap of prevChunkSnaps) {
          if (!snap.exists()) continue;
          const data = snap.data() as Record<string, unknown>;
          const rawItems = Array.isArray(data.items) ? data.items : [];
          for (let i = 0; i < rawItems.length; i++) {
            const item = rawItems[i];
            if (item && typeof item === 'object') {
              prevCloudOrders.push(
                sanitizeOrderRecord(item as Partial<OrderRecord>, prevCloudOrders.length)
              );
            }
          }
        }

        const mergedList = mergeOrdersWithCloud(orders, prevCloudOrders, options);
        const sanitized = sortOrdersNewestFirst(
          mergedList.slice(0, maxItems).map((o, idx) => sanitizeOrderRecord(o, idx))
        );

        const chunks: OrderRecord[][] = [];
        for (let i = 0; i < sanitized.length; i += ORDERS_CHUNK_SIZE) {
          chunks.push(sanitized.slice(i, i + ORDERS_CHUNK_SIZE));
        }

        // Fetch existence for any newly needed chunks beyond prevChunkCount
        const extraChunkSnaps =
          chunks.length > prevChunkCount
            ? await Promise.all(
                Array.from({ length: chunks.length - prevChunkCount }, (_, offset) =>
                  getDoc(
                    doc(db, 'store_orders_chunks', `${ORDERS_STORE_ID}_${prevChunkCount + offset}`)
                  )
                )
              )
            : [];
        const existingChunkSnaps = [...prevChunkSnaps, ...extraChunkSnaps];

        const nextRevision = prevRevision + 1;
        const batch = writeBatch(db);

        if (!metaSnap.exists()) {
          batch.set(metaRef, {
            storeId: ORDERS_STORE_ID,
            chunkCount: chunks.length,
            totalCount: sanitized.length,
            revision: 1,
            updatedByCode,
            updatedByUid: actorUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.update(metaRef, {
            chunkCount: chunks.length,
            totalCount: sanitized.length,
            revision: nextRevision,
            updatedByCode,
            updatedByUid: actorUid,
            updatedAt: serverTimestamp(),
          });
        }

        for (let i = 0; i < chunks.length; i++) {
          const chunkId = `${ORDERS_STORE_ID}_${i}`;
          const chunkRef = doc(db, 'store_orders_chunks', chunkId);
          if (existingChunkSnaps[i]?.exists()) {
            batch.update(chunkRef, {
              items: chunks[i],
              updatedByUid: actorUid,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(chunkRef, {
              chunkId,
              storeId: ORDERS_STORE_ID,
              chunkIndex: i,
              items: chunks[i],
              updatedByUid: actorUid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }

        // Delete any stale trailing chunks when total orders shrank
        for (let i = chunks.length; i < prevChunkCount; i++) {
          if (existingChunkSnaps[i]?.exists()) {
            batch.delete(doc(db, 'store_orders_chunks', `${ORDERS_STORE_ID}_${i}`));
          }
        }

        await batch.commit();
        const committedRevision = metaSnap.exists() ? nextRevision : 1;
        if (committedRevision > lastLocalCommittedRevision) {
          lastLocalCommittedRevision = committedRevision;
        }
        return {
          synced: true,
          mergedOrders: sanitized,
          revision: committedRevision,
        };
      } catch (error) {
        const rawMsg = error instanceof Error ? error.message : String(error);
        try {
          handleFirestoreError(error, OperationType.WRITE, metaPath);
        } catch {
          // Structured Firestore error logged above
        }

        if (
          rawMsg.toLowerCase().includes('permission') ||
          rawMsg.toLowerCase().includes('missing or insufficient permissions')
        ) {
          return {
            synced: false,
            reason: 'permission-denied',
            errorMessage: 'Chưa có quyền đồng bộ dữ liệu đặt hàng lên đám mây.',
          };
        }

        return {
          synced: false,
          reason: 'error',
          errorMessage:
            'Không thể đồng bộ đơn đặt hàng lên đám mây lúc này, dữ liệu đã lưu trên thiết bị.',
        };
      } finally {
        pendingOrdersWriteCount = Math.max(0, pendingOrdersWriteCount - 1);
      }
    });

  ordersWriteQueue = task;
  return task;
}

/**
 * Resolves the calendar month ("YYYY-MM") of a returned order based on its
 * "Trạng thái trả" date (`ngayTra`), falling back to `ngayNhanHang` or `ngayLap`
 * only for legacy returned records that do not have `ngayTra`.
 */
export function getOrderReturnedMonthId(
  order: Pick<OrderRecord, 'ngayTra' | 'ngayNhanHang' | 'ngayLap'>
): string {
  const returnIso = parseSheetDate(order.ngayTra);
  if (returnIso && /^\d{4}-\d{2}-\d{2}$/.test(returnIso)) {
    return returnIso.slice(0, 7);
  }
  const fallbackIso = parseSheetDate(order.ngayNhanHang) || parseSheetDate(order.ngayLap);
  if (fallbackIso && /^\d{4}-\d{2}-\d{2}$/.test(fallbackIso)) {
    return fallbackIso.slice(0, 7);
  }
  return '';
}

/**
 * Returns true if a returned order belongs to `currentMonthId` (VN time) or later
 * according to its "Trạng thái trả" date (`ngayTra`).
 */
export function isReturnedOrderInMonth(
  order: Pick<OrderRecord, 'traHang' | 'ngayTra' | 'ngayNhanHang' | 'ngayLap'>,
  currentMonthId: string = getTodayVN().slice(0, 7)
): boolean {
  if (!order.traHang) return false;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(currentMonthId)) return true;
  const returnedMonthId = getOrderReturnedMonthId(order);
  if (!returnedMonthId) return true;
  return returnedMonthId >= currentMonthId;
}

/**
 * Removes orders that have already been returned (`traHang === true`) AND whose
 * "Trạng thái trả" date (`ngayTra`, with legacy fallback to `ngayNhanHang`/`ngayLap`)
 * belongs to a calendar month strictly before `currentMonthId` (VN time).
 * Unreturned orders (`!traHang`) are ALWAYS kept regardless of age, and orders
 * returned in the current month are kept even if created in a previous month.
 */
export function pruneReturnedOrdersFromPreviousMonths(
  orders: OrderRecord[],
  currentMonthId: string = getTodayVN().slice(0, 7)
): { keptOrders: OrderRecord[]; removedCount: number } {
  if (!Array.isArray(orders) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(currentMonthId)) {
    return { keptOrders: Array.isArray(orders) ? orders : [], removedCount: 0 };
  }

  const keptOrders: OrderRecord[] = [];
  let removedCount = 0;

  for (const order of orders) {
    if (order.traHang === true) {
      const returnedMonthId = getOrderReturnedMonthId(order);
      if (returnedMonthId && returnedMonthId < currentMonthId) {
        removedCount += 1;
        continue;
      }
    }
    keptOrders.push(order);
  }

  return { keptOrders, removedCount };
}
