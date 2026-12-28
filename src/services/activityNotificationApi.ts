import {
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type FirestoreError,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import type { AuthUser, UserRole } from '../types/auth';
import { getAuthToken, readPersistedUserSync } from './authApi';

const STORE_ID = 'ht23';
const ACTIVITY_FEED_COLLECTION = 'store_activity_feed';
const PUSH_SUBSCRIPTIONS_COLLECTION = 'store_push_subscriptions';
const MAX_ACTIVITY_ITEMS = 60;
const MAX_PUSH_SUBSCRIPTIONS = 80;
export const ACTIVITY_RETENTION_DAYS = 3;
const ACTIVITY_RETENTION_MS = ACTIVITY_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const LOCAL_ACTIVITY_CACHE_KEY = 'ht23_activity_feed_cache_v1';
const LOCAL_LAST_READ_ISO_KEY = 'ht23_activity_last_read_iso_v1';
const LOCAL_VAPID_KEY_CACHE = 'ht23_push_vapid_public_key_v1';
const LOCAL_PUSH_PREF_KEY = 'ht23_push_enabled_pref_v1';
let lastCloudPruneAttemptAt = 0;

export type ActivityModuleKey =
  | 'orders'
  | 'summary'
  | 'bonus'
  | 'schedule'
  | 'customer_care'
  | 'inventory'
  | 'promotions'
  | 'contacts'
  | 'file_archive'
  | 'reminders'
  | 'shift_close'
  | 'accounts'
  | 'home';

export interface ActivityNotificationTarget {
  subTab?: string;
  recordId?: string;
  searchQuery?: string;
  dateIso?: string;
  monthId?: string;
  staffName?: string;
  label?: string;
}

export interface NotificationFocusRequest {
  token: number;
  module: ActivityModuleKey;
  target: ActivityNotificationTarget;
  summaryText?: string;
}

export interface ActivityNotificationItem {
  id: string;
  actorCode: string;
  actorName: string;
  module: ActivityModuleKey;
  moduleLabel: string;
  actionText: string;
  detail: string;
  createdAtIso: string;
  target?: ActivityNotificationTarget;
}

export interface CloudPushSubscriptionItem {
  endpoint: string;
  p256dh: string;
  auth: string;
  userCode: string;
  userName: string;
  updatedAtIso: string;
}

export const ACTIVITY_MODULE_LABELS: Record<ActivityModuleKey, string> = {
  orders: 'Đơn đặt hàng',
  summary: 'Báo cáo tổng hợp',
  bonus: 'Báo cáo thưởng',
  schedule: 'Lịch phân ca',
  customer_care: 'CSKH Sinh nhật',
  inventory: 'Kiểm kê hàng',
  promotions: 'KM, Quy định & Hậu mãi',
  contacts: 'Thông tin liên hệ',
  file_archive: 'Lưu trữ file',
  reminders: 'Nhắc nhở',
  shift_close: 'Kết ca',
  accounts: 'Tài khoản',
  home: 'Hệ thống HT23',
};

const VALID_MODULES = new Set<ActivityModuleKey>([
  'orders',
  'summary',
  'bonus',
  'schedule',
  'customer_care',
  'inventory',
  'promotions',
  'contacts',
  'file_archive',
  'reminders',
  'shift_close',
  'accounts',
  'home',
]);

const SILENT_ACTIVITY_MODULES = new Set<ActivityModuleKey>([
  'customer_care',
  'inventory',
]);

function isVisibleActivityItem(item: ActivityNotificationItem): boolean {
  return !SILENT_ACTIVITY_MODULES.has(item.module);
}

// Tracks IDs published by THIS browser tab so onSnapshot never double-pings the sender
const ownPublishedIds = new Set<string>();
let cachedOwnPushEndpoint: string | null = null;
let cachedCloudPushSubs: CloudPushSubscriptionItem[] = [];
let sharedChimeCtx: AudioContext | null = null;

function sanitizeCode(code: string): string {
  const cleaned = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return cleaned.slice(0, 32) || 'STAFF';
}

function getActorIdentity(actorOverride?: { code?: string; name?: string } | null): {
  actorCode: string;
  actorName: string;
  updatedByUid: string;
} {
  const persisted = readPersistedUserSync();
  const actorCode = sanitizeCode(actorOverride?.code || persisted?.code || 'ADMIN');
  const actorName =
    (actorOverride?.name || persisted?.name || actorCode).trim().slice(0, 100) || actorCode;
  const firebaseActor = auth.currentUser;
  if (firebaseActor && firebaseActor.emailVerified) {
    return {
      actorCode,
      actorName,
      updatedByUid: firebaseActor.uid,
    };
  }
  return {
    actorCode,
    actorName,
    updatedByUid: `staff_${actorCode}`,
  };
}

const DETAIL_TARGET_DELIMITER = '§#';

function sanitizeTarget(raw?: ActivityNotificationTarget | null): ActivityNotificationTarget | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const cleaned: ActivityNotificationTarget = {};
  if (typeof raw.subTab === 'string' && raw.subTab.trim()) {
    cleaned.subTab = raw.subTab.trim().slice(0, 32);
  }
  if (typeof raw.recordId === 'string' && raw.recordId.trim()) {
    cleaned.recordId = raw.recordId.trim().slice(0, 80);
  }
  if (typeof raw.searchQuery === 'string' && raw.searchQuery.trim()) {
    cleaned.searchQuery = raw.searchQuery.trim().slice(0, 80);
  }
  if (typeof raw.dateIso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.dateIso.trim())) {
    cleaned.dateIso = raw.dateIso.trim();
  }
  if (typeof raw.monthId === 'string' && /^\d{4}-\d{2}$/.test(raw.monthId.trim())) {
    cleaned.monthId = raw.monthId.trim();
  }
  if (typeof raw.staffName === 'string' && raw.staffName.trim()) {
    cleaned.staffName = raw.staffName.trim().slice(0, 60);
  }
  if (typeof raw.label === 'string' && raw.label.trim()) {
    cleaned.label = raw.label.trim().slice(0, 80);
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

function encodeDetailWithTarget(
  cleanDetail: string,
  target?: ActivityNotificationTarget
): string {
  const safeDetail = cleanDetail.replace(/§#/g, '').trim();
  const normalizedTarget = sanitizeTarget(target);
  if (!normalizedTarget) return safeDetail.slice(0, 260);

  const params = new URLSearchParams();
  if (normalizedTarget.subTab) params.set('t', normalizedTarget.subTab);
  if (normalizedTarget.recordId) params.set('id', normalizedTarget.recordId);
  if (normalizedTarget.searchQuery) params.set('q', normalizedTarget.searchQuery);
  if (normalizedTarget.dateIso) params.set('d', normalizedTarget.dateIso);
  if (normalizedTarget.monthId) params.set('m', normalizedTarget.monthId);
  if (normalizedTarget.staffName) params.set('s', normalizedTarget.staffName);

  const encoded = params.toString();
  if (!encoded) return safeDetail.slice(0, 260);

  const suffix = `${DETAIL_TARGET_DELIMITER}${encoded}`;
  if (suffix.length >= 260) {
    // Fallback to most essential routing keys if target is unusually long
    const minimal = new URLSearchParams();
    if (normalizedTarget.subTab) minimal.set('t', normalizedTarget.subTab);
    if (normalizedTarget.searchQuery) minimal.set('q', normalizedTarget.searchQuery.slice(0, 48));
    else if (normalizedTarget.recordId) minimal.set('id', normalizedTarget.recordId.slice(0, 48));
    if (normalizedTarget.dateIso) minimal.set('d', normalizedTarget.dateIso);
    if (normalizedTarget.monthId) minimal.set('m', normalizedTarget.monthId);
    const minSuffix = `${DETAIL_TARGET_DELIMITER}${minimal.toString()}`;
    const maxDetailLen = Math.max(0, 260 - minSuffix.length);
    return `${safeDetail.slice(0, maxDetailLen)}${minSuffix}`.slice(0, 260);
  }

  const maxDetailLen = Math.max(0, 260 - suffix.length);
  return `${safeDetail.slice(0, maxDetailLen)}${suffix}`;
}

function decodeDetailAndTarget(rawDetail: string): {
  detail: string;
  target?: ActivityNotificationTarget;
} {
  const idx = rawDetail.lastIndexOf(DETAIL_TARGET_DELIMITER);
  if (idx === -1) {
    return { detail: rawDetail.trim().slice(0, 260) };
  }
  const detail = rawDetail.slice(0, idx).trim();
  const encoded = rawDetail.slice(idx + DETAIL_TARGET_DELIMITER.length).trim();
  if (!encoded) return { detail };

  try {
    const params = new URLSearchParams(encoded);
    const target = sanitizeTarget({
      subTab: params.get('t') || undefined,
      recordId: params.get('id') || undefined,
      searchQuery: params.get('q') || undefined,
      dateIso: params.get('d') || undefined,
      monthId: params.get('m') || undefined,
      staffName: params.get('s') || undefined,
    });
    return { detail, target };
  } catch {
    return { detail };
  }
}

function serializeActivityItemForFirestore(item: ActivityNotificationItem): {
  id: string;
  actorCode: string;
  actorName: string;
  module: ActivityModuleKey;
  moduleLabel: string;
  actionText: string;
  detail: string;
  createdAtIso: string;
} {
  return {
    id: item.id,
    actorCode: item.actorCode,
    actorName: item.actorName,
    module: item.module,
    moduleLabel: item.moduleLabel,
    actionText: item.actionText,
    detail: encodeDetailWithTarget(item.detail, item.target),
    createdAtIso: item.createdAtIso,
  };
}

export function buildNotificationDeepLinkUrl(
  module: ActivityModuleKey,
  target?: ActivityNotificationTarget
): string {
  const params = new URLSearchParams();
  params.set('module', module);
  const t = sanitizeTarget(target);
  if (t?.subTab) params.set('subTab', t.subTab);
  if (t?.recordId) params.set('recordId', t.recordId);
  if (t?.searchQuery) params.set('q', t.searchQuery);
  if (t?.dateIso) params.set('dateIso', t.dateIso);
  if (t?.monthId) params.set('monthId', t.monthId);
  if (t?.staffName) params.set('staffName', t.staffName);
  return `/?${params.toString()}`;
}

export function parseNotificationDeepLinkUrl(urlStr: string): {
  module?: ActivityModuleKey;
  target?: ActivityNotificationTarget;
} {
  try {
    const parsed = new URL(urlStr, 'https://ht23.local');
    const rawMod = (parsed.searchParams.get('module') || '').trim() as ActivityModuleKey;
    const module = VALID_MODULES.has(rawMod) ? rawMod : undefined;
    const target = sanitizeTarget({
      subTab: parsed.searchParams.get('subTab') || undefined,
      recordId: parsed.searchParams.get('recordId') || undefined,
      searchQuery: parsed.searchParams.get('q') || undefined,
      dateIso: parsed.searchParams.get('dateIso') || undefined,
      monthId: parsed.searchParams.get('monthId') || undefined,
      staffName: parsed.searchParams.get('staffName') || undefined,
    });
    return { module, target };
  } catch {
    return {};
  }
}

/**
 * Resolves exact deep-link target for BOTH new notifications (explicit target)
 * and existing notifications already saved in Firestore (smart text extraction).
 */
export function resolveNotificationTarget(
  item: ActivityNotificationItem
): ActivityNotificationTarget {
  const merged: ActivityNotificationTarget = { ...(item.target || {}) };
  const action = item.actionText || '';
  const detail = item.detail || '';
  const combined = `${action} ${detail}`;

  if (!merged.monthId) {
    const mMatch = combined.match(/[Tt]háng\s*(\d{1,2})\s*\/\s*(\d{4})/);
    if (mMatch) {
      merged.monthId = `${mMatch[2]}-${mMatch[1].padStart(2, '0')}`;
    }
  }
  if (!merged.dateIso) {
    const dMatch = combined.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (dMatch) {
      merged.dateIso = `${dMatch[3]}-${dMatch[2].padStart(2, '0')}-${dMatch[1].padStart(2, '0')}`;
      if (!merged.monthId) {
        merged.monthId = `${dMatch[3]}-${dMatch[2].padStart(2, '0')}`;
      }
    }
  }

  if (item.module === 'orders') {
    if (!merged.subTab) merged.subTab = 'tracking';
    if (!merged.searchQuery) {
      const codeMatch = action.match(/:\s*([^·\n]+)$/);
      if (codeMatch?.[1]) {
        merged.searchQuery = codeMatch[1].trim().slice(0, 80);
      } else {
        const khMatch = detail.match(/KH:\s*([^·]+)/);
        if (khMatch?.[1]) merged.searchQuery = khMatch[1].trim().slice(0, 80);
      }
    }
  } else if (item.module === 'bonus') {
    if (!merged.subTab) {
      if (/vòng\s*\/\s*kiềng/i.test(combined)) merged.subTab = 'vong_kieng';
      else if (/voucher\s*sinh\s*nhật/i.test(combined)) merged.subTab = 'voucher_sn';
      else if (/thu\s*cũ\s*đổi\s*mới/i.test(combined)) merged.subTab = 'thu_cu_moi';
      else if (/kpi\s*tiktok/i.test(combined)) merged.subTab = 'kpi_tiktok';
      else if (/báo\s*cáo\s*kpi|video\s*tiktok|bc\s*kpi/i.test(combined)) merged.subTab = 'kpi';
      else if (/vntt|ttp/i.test(combined)) merged.subTab = 'vntt';
      else if (/thưởng\s*bill/i.test(combined)) merged.subTab = 'bill';
      else if (/combo/i.test(combined)) merged.subTab = 'combo';
    }
    if (!merged.searchQuery) {
      const parenMatch = action.match(/\(([^)]+)\)/);
      if (parenMatch?.[1] && !/tháng/i.test(parenMatch[1])) {
        merged.searchQuery = parenMatch[1].trim().slice(0, 80);
      } else if (merged.subTab === 'kpi') {
        const kpiMatch = action.match(/Báo cáo KPI:\s*(.+)$/i);
        if (kpiMatch?.[1]) merged.searchQuery = kpiMatch[1].trim().slice(0, 80);
      }
    }
    if (!merged.staffName) {
      const nvMatch = detail.match(/(?:NV|Nhân viên):\s*([^·]+)/i);
      if (nvMatch?.[1]) merged.staffName = nvMatch[1].trim().slice(0, 60);
    }
  } else if (item.module === 'schedule') {
    if (!merged.subTab) {
      if (item.moduleLabel === 'Đăng kí ca' || /đăng\s*k[iíý]\s*ca/i.test(combined)) {
        merged.subTab = 'register';
      } else if (/thợ\s*kim\s*hoàn/i.test(combined)) {
        merged.subTab = 'jeweler';
      } else {
        merged.subTab = 'schedule';
      }
    }
    if (!merged.staffName) {
      const personMatch = action.match(/:\s*([^(]+?)\s*\(/);
      merged.staffName = (personMatch?.[1] || item.actorName || '').trim().slice(0, 60);
    }
  } else if (item.module === 'shift_close') {
    if (!merged.subTab) {
      merged.subTab = /nhập\s*dữ\s*liệu/i.test(combined) ? 'entry' : 'report';
    }
  } else if (item.module === 'summary') {
    if (!merged.subTab) {
      if (/kpi|target|chỉ tiêu/i.test(combined)) merged.subTab = 'kpi';
      else if (/nhóm\s*hàng|bán\s*chạy/i.test(combined)) merged.subTab = 'groups';
      else merged.subTab = 'overview';
    }
  } else if (
    item.module === 'promotions' ||
    item.module === 'contacts' ||
    item.module === 'file_archive' ||
    item.module === 'reminders'
  ) {
    if (!merged.searchQuery) {
      const quoted = action.match(/"([^"]+)"/);
      if (quoted?.[1]) {
        merged.searchQuery = quoted[1].trim().slice(0, 80);
      } else if (detail && detail !== 'Lưu trữ file') {
        merged.searchQuery = detail.split(/[,·]/)[0].trim().slice(0, 80);
      }
    }
  }

  if (!merged.label) {
    merged.label = merged.searchQuery || merged.staffName || action.slice(0, 60);
  }
  return merged;
}

function normalizeActivityItem(raw: unknown): ActivityNotificationItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<ActivityNotificationItem>;
  const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 80) : '';
  const actorCode = typeof obj.actorCode === 'string' ? sanitizeCode(obj.actorCode) : '';
  const actorName = typeof obj.actorName === 'string' ? obj.actorName.trim().slice(0, 100) : '';
  const rawMod = typeof obj.module === 'string' ? (obj.module as ActivityModuleKey) : 'home';
  const module: ActivityModuleKey = VALID_MODULES.has(rawMod) ? rawMod : 'home';
  const moduleLabel =
    typeof obj.moduleLabel === 'string' && obj.moduleLabel.trim()
      ? obj.moduleLabel.trim().slice(0, 60)
      : ACTIVITY_MODULE_LABELS[module];
  const actionText =
    typeof obj.actionText === 'string' ? obj.actionText.trim().slice(0, 220) : '';
  const rawDetail = typeof obj.detail === 'string' ? obj.detail.trim().slice(0, 260) : '';
  const decoded = decodeDetailAndTarget(rawDetail);
  const explicitTarget = sanitizeTarget(obj.target);
  const target = explicitTarget || decoded.target;
  const createdAtIso =
    typeof obj.createdAtIso === 'string' && obj.createdAtIso.length >= 10
      ? obj.createdAtIso.slice(0, 64)
      : new Date().toISOString();

  if (!id || id.length < 4 || !actorCode || !actorName || !actionText) return null;
  return {
    id,
    actorCode,
    actorName,
    module,
    moduleLabel,
    actionText,
    detail: decoded.detail,
    createdAtIso,
    ...(target ? { target } : {}),
  };
}

function normalizeCloudPushSub(raw: unknown): CloudPushSubscriptionItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<CloudPushSubscriptionItem>;
  const endpoint = typeof obj.endpoint === 'string' ? obj.endpoint.trim() : '';
  const p256dh = typeof obj.p256dh === 'string' ? obj.p256dh.trim() : '';
  const authKey = typeof obj.auth === 'string' ? obj.auth.trim() : '';
  const userCode = typeof obj.userCode === 'string' ? sanitizeCode(obj.userCode) : 'STAFF';
  const userName =
    typeof obj.userName === 'string' && obj.userName.trim()
      ? obj.userName.trim().slice(0, 100)
      : userCode;
  const updatedAtIso =
    typeof obj.updatedAtIso === 'string' && obj.updatedAtIso.length >= 10
      ? obj.updatedAtIso.slice(0, 64)
      : new Date().toISOString();

  if (
    !endpoint.startsWith('https://') ||
    endpoint.length < 16 ||
    endpoint.length > 2048 ||
    p256dh.length < 20 ||
    p256dh.length > 256 ||
    authKey.length < 10 ||
    authKey.length > 128
  ) {
    return null;
  }

  return {
    endpoint,
    p256dh,
    auth: authKey,
    userCode,
    userName,
    updatedAtIso,
  };
}

export async function fetchCloudPushSubscriptions(): Promise<CloudPushSubscriptionItem[]> {
  try {
    const snap = await getDoc(doc(db, PUSH_SUBSCRIPTIONS_COLLECTION, STORE_ID));
    if (!snap.exists()) {
      cachedCloudPushSubs = [];
      return [];
    }
    const data = snap.data() as { items?: unknown[] };
    const list = Array.isArray(data.items)
      ? data.items
          .map(normalizeCloudPushSub)
          .filter((x): x is CloudPushSubscriptionItem => x !== null)
          .slice(0, MAX_PUSH_SUBSCRIPTIONS)
      : [];
    cachedCloudPushSubs = list;
    return list;
  } catch {
    return cachedCloudPushSubs;
  }
}

async function upsertPushSubscriptionInCloud(
  subItem: CloudPushSubscriptionItem,
  actor?: { code?: string; name?: string } | null
): Promise<boolean> {
  const normalized = normalizeCloudPushSub(subItem);
  if (!normalized) return false;
  const { actorCode, updatedByUid } = getActorIdentity(actor || { code: normalized.userCode, name: normalized.userName });
  try {
    const ref = doc(db, PUSH_SUBSCRIPTIONS_COLLECTION, STORE_ID);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) {
        tx.set(ref, {
          storeId: STORE_ID,
          revision: 1,
          items: [normalized],
          updatedByCode: actorCode,
          updatedByUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        cachedCloudPushSubs = [normalized];
        return;
      }

      const data = snap.data() as { revision?: number; items?: unknown[] };
      const existing = Array.isArray(data.items)
        ? data.items
            .map(normalizeCloudPushSub)
            .filter((x): x is CloudPushSubscriptionItem => x !== null)
        : [];
      const nextItems = [
        normalized,
        ...existing.filter((x) => x.endpoint !== normalized.endpoint),
      ].slice(0, MAX_PUSH_SUBSCRIPTIONS);
      const nextRevision =
        typeof data.revision === 'number' && data.revision >= 1 ? data.revision + 1 : 1;

      tx.update(ref, {
        revision: nextRevision,
        items: nextItems,
        updatedByCode: actorCode,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
      cachedCloudPushSubs = nextItems;
    });
    return true;
  } catch {
    return false;
  }
}

async function removePushSubscriptionsFromCloud(
  endpoints: string[],
  actor?: { code?: string; name?: string } | null
): Promise<void> {
  const endpointSet = new Set(endpoints.map((e) => e.trim()).filter(Boolean));
  if (endpointSet.size === 0) return;

  const { actorCode, updatedByUid } = getActorIdentity(actor);
  try {
    const ref = doc(db, PUSH_SUBSCRIPTIONS_COLLECTION, STORE_ID);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      const data = snap.data() as { revision?: number; items?: unknown[] };
      const existing = Array.isArray(data.items)
        ? data.items
            .map(normalizeCloudPushSub)
            .filter((x): x is CloudPushSubscriptionItem => x !== null)
        : [];
      const nextItems = existing.filter((x) => !endpointSet.has(x.endpoint));
      if (nextItems.length === existing.length) return;
      const nextRevision =
        typeof data.revision === 'number' && data.revision >= 1 ? data.revision + 1 : 1;
      tx.update(ref, {
        revision: nextRevision,
        items: nextItems,
        updatedByCode: actorCode,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
      cachedCloudPushSubs = nextItems;
    });
  } catch {
    // Non-fatal cleanup
  }
}

export function pruneExpiredActivityItems(
  items: ActivityNotificationItem[],
  nowMs = Date.now()
): ActivityNotificationItem[] {
  const cutoffMs = nowMs - ACTIVITY_RETENTION_MS;
  return items
    .filter((item) => {
      const ts = Date.parse(item.createdAtIso);
      return !Number.isNaN(ts) && ts >= cutoffMs;
    })
    .slice(0, MAX_ACTIVITY_ITEMS);
}

export async function pruneExpiredActivityFeedInCloud(
  actor?: { code?: string; name?: string } | null
): Promise<void> {
  const nowMs = Date.now();
  if (nowMs - lastCloudPruneAttemptAt < 60_000) return;
  lastCloudPruneAttemptAt = nowMs;

  const { actorCode, updatedByUid } = getActorIdentity(actor);
  try {
    const feedRef = doc(db, ACTIVITY_FEED_COLLECTION, STORE_ID);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(feedRef);
      if (!snap.exists()) return;
      const data = snap.data() as { revision?: number; items?: unknown[] };
      const existingItems = Array.isArray(data.items)
        ? data.items
            .map(normalizeActivityItem)
            .filter((x): x is ActivityNotificationItem => x !== null)
        : [];
      const freshItems = pruneExpiredActivityItems(existingItems, nowMs);
      if (freshItems.length === existingItems.length) return;
      const nextRevision =
        typeof data.revision === 'number' && data.revision >= 1 ? data.revision + 1 : 1;
      tx.update(feedRef, {
        revision: nextRevision,
        items: freshItems.map(serializeActivityItemForFirestore),
        updatedByCode: actorCode,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
    });
  } catch {
    // Non-fatal background retention cleanup
  }
}

export function readCachedActivityFeed(): ActivityNotificationItem[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(LOCAL_ACTIVITY_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const normalized = parsed
      .map(normalizeActivityItem)
      .filter((x): x is ActivityNotificationItem => x !== null);
    const fresh = pruneExpiredActivityItems(normalized).filter(isVisibleActivityItem);
    if (fresh.length !== normalized.length) {
      writeCachedActivityFeed(fresh);
    }
    return fresh;
  } catch {
    return [];
  }
}

function writeCachedActivityFeed(items: ActivityNotificationItem[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const fresh = pruneExpiredActivityItems(items);
    localStorage.setItem(LOCAL_ACTIVITY_CACHE_KEY, JSON.stringify(fresh));
  } catch {
    // ignore storage quota errors
  }
}

export function readLastReadNotificationIso(): string {
  try {
    if (typeof localStorage === 'undefined') return '';
    return localStorage.getItem(LOCAL_LAST_READ_ISO_KEY) || '';
  } catch {
    return '';
  }
}

export function writeLastReadNotificationIso(iso: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LOCAL_LAST_READ_ISO_KEY, iso);
  } catch {
    // ignore storage errors
  }
}

export function isOwnPublishedActivity(id: string): boolean {
  return ownPublishedIds.has(id);
}

function createActivityId(actorCode: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `act_${Date.now()}_${actorCode.slice(0, 12)}_${rand}`.slice(0, 80);
}

function getSessionHeaders(actorCode: string): Record<string, string> {
  const token = getAuthToken() || `ht23_${actorCode}_cloud_session`;
  return {
    'Content-Type': 'application/json',
    'X-HT23-Staff-Code': actorCode,
    'X-HT23-Session': token,
  };
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64Url(buffer: ArrayBuffer | null | undefined): string {
  if (!buffer) return '';
  try {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  } catch {
    return '';
  }
}

function doesSubscriptionMatchVapidKey(sub: PushSubscription, expectedPublicKey: string): boolean {
  const expected = expectedPublicKey.trim().replace(/=+$/g, '');
  if (!expected) return false;
  const subKey = arrayBufferToBase64Url(sub.options?.applicationServerKey);
  if (subKey) {
    return subKey === expected;
  }
  // Fallback if browser omits applicationServerKey in options
  try {
    const cached = (localStorage.getItem(LOCAL_VAPID_KEY_CACHE) || '').trim().replace(/=+$/g, '');
    return Boolean(cached && cached === expected);
  } catch {
    return false;
  }
}

export interface PushEnvironmentStatus {
  notificationSupported: boolean;
  pushSupported: boolean;
  permission: NotificationPermission | 'unsupported';
  isIosDevice: boolean;
  isAndroidDevice: boolean;
  isStandalonePwa: boolean;
  needsIosHomeScreenInstall: boolean;
  /** True ONLY when real OS/ServiceWorker Web Push is active, key matches server, AND device is saved in Cloud Firestore. */
  isBackgroundPushActive: boolean;
  /** Backwards-compatible alias for isBackgroundPushActive. */
  isSubscribed: boolean;
  /** True when only in-app / browser notifications work (app must be open). */
  hasInAppOnlyFallback: boolean;
  pushServerAvailable: boolean;
  persistentKeys: boolean;
  cloudDeviceCount: number;
  ownDeviceRegisteredInCloud: boolean;
}

export function detectIosStandalone(): {
  isIos: boolean;
  isAndroid: boolean;
  isStandalone: boolean;
} {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { isIos: false, isAndroid: false, isStandalone: false };
  }
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const navWithStandalone = navigator as Navigator & { standalone?: boolean };
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    navWithStandalone.standalone === true;
  return { isIos, isAndroid, isStandalone };
}

async function getReadyServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    let existing = await navigator.serviceWorker.getRegistration('/');
    if (!existing) {
      existing = await navigator.serviceWorker
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .catch(() => undefined);
    } else {
      void existing.update().catch(() => {});
    }
    if (existing?.active) return existing;
    const ready = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 5000)),
    ]);
    return ready;
  } catch {
    return null;
  }
}

async function fetchServerVapidInfo(): Promise<{
  enabled: boolean;
  publicKey: string;
  persistentKeys: boolean;
}> {
  try {
    const resp = await fetch('/api/push/vapid-public-key', {
      method: 'GET',
      cache: 'no-store',
    });
    if (!resp.ok) {
      return { enabled: false, publicKey: '', persistentKeys: false };
    }
    const json = (await resp.json()) as {
      enabled?: boolean;
      publicKey?: string;
      persistentKeys?: boolean;
    };
    const publicKey = typeof json.publicKey === 'string' ? json.publicKey.trim() : '';
    return {
      enabled: Boolean(json.enabled && publicKey),
      publicKey,
      persistentKeys: Boolean(json.persistentKeys),
    };
  } catch {
    return { enabled: false, publicKey: '', persistentKeys: false };
  }
}

function extractSubscriptionItem(
  sub: PushSubscription,
  user: { code: string; name: string }
): CloudPushSubscriptionItem | null {
  const subJson = sub.toJSON();
  const p256dh = subJson.keys?.p256dh?.trim() || '';
  const authKey = subJson.keys?.auth?.trim() || '';
  return normalizeCloudPushSub({
    endpoint: sub.endpoint,
    p256dh,
    auth: authKey,
    userCode: sanitizeCode(user.code),
    userName: user.name.trim().slice(0, 100) || sanitizeCode(user.code),
    updatedAtIso: new Date().toISOString(),
  });
}

async function ensureSyncedPushSubscription(
  user: AuthUser,
  forceResubscribe = false
): Promise<{
  subItem: CloudPushSubscriptionItem | null;
  vapidInfo: { enabled: boolean; publicKey: string; persistentKeys: boolean };
  errorDetail: string;
}> {
  const vapidInfo = await fetchServerVapidInfo();
  if (!vapidInfo.enabled || !vapidInfo.publicKey) {
    return {
      subItem: null,
      vapidInfo,
      errorDetail: 'Máy chủ đẩy chưa phản hồi khóa VAPID.',
    };
  }
  if (!('PushManager' in window)) {
    return {
      subItem: null,
      vapidInfo,
      errorDetail: 'Trình duyệt không hỗ trợ PushManager nền.',
    };
  }
  const reg = await getReadyServiceWorkerRegistration();
  if (!reg) {
    return {
      subItem: null,
      vapidInfo,
      errorDetail: 'Không thể khởi động Service Worker để nhận tin đẩy nền.',
    };
  }

  let sub = await reg.pushManager.getSubscription();
  const oldEndpoint = sub?.endpoint || '';
  const keyMatches = sub ? doesSubscriptionMatchVapidKey(sub, vapidInfo.publicKey) : false;

  if (sub && (forceResubscribe || !keyMatches)) {
    await sub.unsubscribe().catch(() => {});
    if (oldEndpoint) {
      void removePushSubscriptionsFromCloud([oldEndpoint], user);
    }
    sub = null;
  }

  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidInfo.publicKey),
    });
  }

  const subItem = extractSubscriptionItem(sub, user);
  if (!subItem) {
    return {
      subItem: null,
      vapidInfo,
      errorDetail: 'Thiết bị không tạo được khóa mã hóa Web Push hợp lệ.',
    };
  }

  const actorCode = sanitizeCode(user.code);
  const [savedCloud, serverOk] = await Promise.all([
    upsertPushSubscriptionInCloud(subItem, user),
    fetch('/api/push/subscribe', {
      method: 'POST',
      headers: getSessionHeaders(actorCode),
      body: JSON.stringify({
        subscription: {
          endpoint: subItem.endpoint,
          keys: { p256dh: subItem.p256dh, auth: subItem.auth },
        },
        userName: user.name,
      }),
    })
      .then((r) => r.ok)
      .catch(() => false),
  ]);

  if (!savedCloud && !serverOk) {
    return {
      subItem: null,
      vapidInfo,
      errorDetail: 'Không thể lưu đăng ký thiết bị lên đám mây.',
    };
  }

  cachedOwnPushEndpoint = subItem.endpoint;
  try {
    localStorage.setItem(LOCAL_VAPID_KEY_CACHE, vapidInfo.publicKey);
  } catch {
    // ignore
  }

  return { subItem, vapidInfo, errorDetail: '' };
}

export async function getPushEnvironmentStatus(): Promise<PushEnvironmentStatus> {
  const { isIos, isAndroid, isStandalone } = detectIosStandalone();
  const notificationSupported = typeof window !== 'undefined' && 'Notification' in window;
  const swSupported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const pushSupported =
    notificationSupported && swSupported && typeof window !== 'undefined' && 'PushManager' in window;
  const permission: NotificationPermission | 'unsupported' = notificationSupported
    ? Notification.permission
    : 'unsupported';

  let ownEndpoint = '';
  let hasRealPushSub = false;
  let keyMatchesServer = false;

  const [vapidInfo, cloudSubs] = await Promise.all([
    fetchServerVapidInfo(),
    fetchCloudPushSubscriptions(),
  ]);

  if (pushSupported && permission === 'granted') {
    try {
      const reg = await getReadyServiceWorkerRegistration();
      const sub = await reg?.pushManager.getSubscription();
      const subJson = sub?.toJSON();
      if (sub && subJson?.keys?.p256dh && subJson?.keys?.auth) {
        ownEndpoint = sub.endpoint;
        cachedOwnPushEndpoint = sub.endpoint;
        hasRealPushSub = true;
        keyMatchesServer = vapidInfo.enabled
          ? doesSubscriptionMatchVapidKey(sub, vapidInfo.publicKey)
          : false;
      }
    } catch {
      // ignore
    }
  }

  let prefOff = false;
  try {
    prefOff = localStorage.getItem(LOCAL_PUSH_PREF_KEY) === 'off';
  } catch {
    prefOff = false;
  }

  const ownDeviceRegisteredInCloud = Boolean(
    ownEndpoint && cloudSubs.some((item) => item.endpoint === ownEndpoint)
  );
  const isBackgroundPushActive =
    hasRealPushSub &&
    keyMatchesServer &&
    ownDeviceRegisteredInCloud &&
    vapidInfo.enabled &&
    permission === 'granted' &&
    !prefOff;
  const hasInAppOnlyFallback =
    !isBackgroundPushActive && permission === 'granted' && !prefOff;

  return {
    notificationSupported,
    pushSupported,
    permission,
    isIosDevice: isIos,
    isAndroidDevice: isAndroid,
    isStandalonePwa: isStandalone,
    needsIosHomeScreenInstall: isIos && !isStandalone,
    isBackgroundPushActive,
    isSubscribed: isBackgroundPushActive,
    hasInAppOnlyFallback,
    pushServerAvailable: vapidInfo.enabled,
    persistentKeys: vapidInfo.persistentKeys,
    cloudDeviceCount: cloudSubs.length,
    ownDeviceRegisteredInCloud,
  };
}

export async function enableWebPushNotifications(user: AuthUser): Promise<{
  ok: boolean;
  mode: 'web_push' | 'browser_notification' | 'none';
  message: string;
}> {
  if (user.role !== 'admin') {
    return {
      ok: false,
      mode: 'none',
      message: 'Chức năng nhận thông báo chỉ dành cho tài khoản Quản trị viên (Admin).',
    };
  }

  const { isIos, isStandalone } = detectIosStandalone();
  if (isIos && !isStandalone) {
    return {
      ok: false,
      mode: 'none',
      message:
        'Trên iPhone/iPad, hãy bấm Chia sẻ → "Thêm vào MH chính" rồi mở ứng dụng từ màn hình chính để nhận thông báo đẩy khi tắt app.',
    };
  }

  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      ok: false,
      mode: 'none',
      message: 'Trình duyệt hiện tại không hỗ trợ thông báo đẩy.',
    };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }

  if (permission !== 'granted') {
    return {
      ok: false,
      mode: 'none',
      message:
        'Bạn đã chặn quyền thông báo. Hãy mở Cài đặt trình duyệt / thiết bị và cho phép Thông báo cho trang web này.',
    };
  }

  try {
    localStorage.setItem(LOCAL_PUSH_PREF_KEY, 'on');
  } catch {
    // ignore
  }

  let failureDetail = '';
  try {
    const { subItem, errorDetail } = await ensureSyncedPushSubscription(user, true);
    if (subItem) {
      return {
        ok: true,
        mode: 'web_push',
        message:
          'Đã bật Thông báo đẩy nền thành công! Thiết bị sẽ nhận thông báo kể cả khi tắt app hoặc khóa màn hình.',
      };
    }
    failureDetail = errorDetail;
  } catch (err) {
    failureDetail =
      err instanceof Error && err.message ? err.message : 'Lỗi kết nối dịch vụ Web Push.';
  }

  return {
    ok: false,
    mode: 'browser_notification',
    message: `Chưa kết nối được đẩy nền (${failureDetail || 'lỗi không xác định'}). Hiện chỉ nhận thông báo khi đang mở app.`,
  };
}

export async function disableWebPushNotifications(
  user: AuthUser,
  options?: { preservePreference?: boolean }
): Promise<void> {
  if (!options?.preservePreference) {
    try {
      localStorage.setItem(LOCAL_PUSH_PREF_KEY, 'off');
    } catch {
      // ignore
    }
  }

  const actorCode = sanitizeCode(user.code);
  try {
    const reg = await getReadyServiceWorkerRegistration();
    const sub = await reg?.pushManager.getSubscription();
    const endpoint = sub?.endpoint || cachedOwnPushEndpoint || '';
    if (sub) {
      await sub.unsubscribe().catch(() => {});
    }
    cachedOwnPushEndpoint = null;
    if (endpoint) {
      await Promise.all([
        removePushSubscriptionsFromCloud([endpoint], user),
        fetch('/api/push/unsubscribe', {
          method: 'POST',
          headers: getSessionHeaders(actorCode),
          body: JSON.stringify({ endpoint }),
        }).catch(() => {}),
      ]);
    }
  } catch {
    // ignore
  }
}

/**
 * Keeps an already-granted Web Push subscription synchronized with Firestore & server
 * (automatically rotates stale subscriptions whenever VAPID keys differ).
 */
export async function syncPushSubscriptionOnSession(user: AuthUser): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (user.role !== 'admin') {
    await disableWebPushNotifications(user, { preservePreference: true });
    return;
  }
  if (Notification.permission !== 'granted') return;
  try {
    if (localStorage.getItem(LOCAL_PUSH_PREF_KEY) === 'off') return;
  } catch {
    // ignore
  }

  try {
    await ensureSyncedPushSubscription(user, false);
  } catch {
    // ignore transient network errors
  }
}

export function playActivityNotificationChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedChimeCtx) {
      sharedChimeCtx = new AudioCtx();
    }
    if (sharedChimeCtx.state === 'suspended') {
      void sharedChimeCtx.resume().catch(() => {});
    }
    const now = sharedChimeCtx.currentTime;
    const notes = [880, 1174.66]; // A5 -> D6 soft crisp chime
    notes.forEach((freq, idx) => {
      if (!sharedChimeCtx) return;
      const osc = sharedChimeCtx.createOscillator();
      const gain = sharedChimeCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.09);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.09 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.22);
      osc.connect(gain);
      gain.connect(sharedChimeCtx.destination);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.24);
    });
  } catch {
    // ignore audio autoplay restrictions
  }
}

/**
 * Displays a local OS notification via Service Worker (or Notification API) with tag deduplication
 * so it never duplicates a Web Push notification already delivered for the same activity ID.
 */
export async function showLocalNotificationForActivity(
  item: ActivityNotificationItem
): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    if (localStorage.getItem(LOCAL_PUSH_PREF_KEY) === 'off') return;
  } catch {
    // ignore
  }

  const title = `${item.actorName} (${item.actorCode})`;
  const body = item.detail
    ? `[${item.moduleLabel}] ${item.actionText} — ${item.detail}`
    : `[${item.moduleLabel}] ${item.actionText}`;

  const resolvedTarget = resolveNotificationTarget(item);
  const deepLinkUrl = buildNotificationDeepLinkUrl(item.module, resolvedTarget);

  try {
    const reg = await getReadyServiceWorkerRegistration();
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(title, {
        body,
        icon: '/icons/icon-192x192.png',
        badge: '/icons/icon-192x192.png',
        tag: item.id,
        silent: false,
        data: {
          url: deepLinkUrl,
          module: item.module,
        },
      });
      return;
    }
    new Notification(title, {
      body,
      icon: '/icons/icon-192x192.png',
      tag: item.id,
    });
  } catch {
    // ignore browser notification restrictions
  }
}

/**
 * Sends a REAL end-to-end Web Push from the backend through FCM/APNs to THIS device's Service Worker
 * (auto-rotating stale keys and retrying once if the push service rejects an expired subscription).
 */
export async function sendRealBackgroundTestPush(
  user: AuthUser,
  delayMs = 0
): Promise<{
  ok: boolean;
  delivered: number;
  mode: 'web_push' | 'browser_notification';
  message: string;
}> {
  if (user.role !== 'admin') {
    return {
      ok: false,
      delivered: 0,
      mode: 'browser_notification',
      message: 'Chức năng thông báo chỉ dành cho tài khoản Quản trị viên (Admin).',
    };
  }
  const actorCode = sanitizeCode(user.code);

  const dispatchOnce = async (
    subItem: CloudPushSubscriptionItem,
    waitMs: number
  ): Promise<{
    httpOk: boolean;
    delivered: number;
    persistentKeys: boolean;
    expiredEndpoints: string[];
    failureDetails: Array<{ statusCode: number; reason: string }>;
  }> => {
    const resp = await fetch('/api/push/broadcast', {
      method: 'POST',
      keepalive: true,
      headers: getSessionHeaders(actorCode),
      body: JSON.stringify({
        id: `test_push_${Date.now()}`,
        actorName: user.name,
        module: 'home',
        moduleLabel: 'Kiểm tra đẩy nền',
        actionText: 'Thông báo đẩy nền HT23 đã đến thành công!',
        detail: 'Thiết bị này nhận được tin ngay cả khi ẩn app hoặc khóa màn hình.',
        includeSelf: true,
        onlyProvidedTargets: true,
        delayMs: Math.max(0, Math.min(10000, Math.round(waitMs))),
        subscriptions: [
          {
            endpoint: subItem.endpoint,
            keys: { p256dh: subItem.p256dh, auth: subItem.auth },
          },
        ],
      }),
    });
    if (!resp.ok) {
      return {
        httpOk: false,
        delivered: 0,
        persistentKeys: true,
        expiredEndpoints: [],
        failureDetails: [{ statusCode: resp.status, reason: resp.statusText || 'Server error' }],
      };
    }
    const result = (await resp.json()) as {
      delivered?: number;
      persistentKeys?: boolean;
      expiredEndpoints?: string[];
      failureDetails?: Array<{ statusCode: number; reason: string }>;
    };
    return {
      httpOk: true,
      delivered: result.delivered || 0,
      persistentKeys: result.persistentKeys !== false,
      expiredEndpoints: Array.isArray(result.expiredEndpoints) ? result.expiredEndpoints : [],
      failureDetails: Array.isArray(result.failureDetails) ? result.failureDetails : [],
    };
  };

  try {
    const synced = await ensureSyncedPushSubscription(user, false);
    if (synced.subItem) {
      let attempt = await dispatchOnce(synced.subItem, delayMs);
      if (attempt.expiredEndpoints.length > 0) {
        void removePushSubscriptionsFromCloud(attempt.expiredEndpoints, user);
      }

      // If Apple/FCM rejected a stale key or expired token, auto-resubscribe fresh and retry once immediately
      if (attempt.delivered === 0 && attempt.httpOk) {
        const refreshed = await ensureSyncedPushSubscription(user, true);
        if (refreshed.subItem) {
          attempt = await dispatchOnce(refreshed.subItem, 0);
          if (attempt.expiredEndpoints.length > 0) {
            void removePushSubscriptionsFromCloud(attempt.expiredEndpoints, user);
          }
        }
      }

      if (attempt.delivered > 0) {
        return {
          ok: true,
          delivered: attempt.delivered,
          mode: 'web_push',
          message: 'Đã gửi tin đẩy nền thật qua máy chủ thành công!',
        };
      }

      const firstErr = attempt.failureDetails[0];
      const errTag = firstErr
        ? ` (Mã ${firstErr.statusCode}${firstErr.reason ? ` · ${firstErr.reason}` : ''})`
        : '';
      if (!attempt.persistentKeys) {
        return {
          ok: false,
          delivered: 0,
          mode: 'web_push',
          message: `Máy chủ chưa có khóa VAPID cố định nên thiết bị từ chối nhận${errTag}.`,
        };
      }
      return {
        ok: false,
        delivered: 0,
        mode: 'web_push',
        message: `Máy chủ đã thử đẩy nhưng thiết bị từ chối nhận${errTag}. Hãy bấm "Tắt đẩy" rồi "Bật đẩy" lại.`,
      };
    }
  } catch {
    // Fall through to local notification test
  }

  const fallbackItem: ActivityNotificationItem = {
    id: `test_${Date.now()}`,
    actorCode,
    actorName: user.name,
    module: 'home',
    moduleLabel: 'Thông báo trình duyệt',
    actionText: 'Chỉ nhận được thông báo cục bộ khi mở app.',
    detail: 'Hãy bấm "Bật đẩy" để kích hoạt thông báo khi tắt app.',
    createdAtIso: new Date().toISOString(),
  };
  await showLocalNotificationForActivity(fallbackItem);
  playActivityNotificationChime();
  return {
    ok: false,
    delivered: 0,
    mode: 'browser_notification',
    message: 'Chưa có kênh đẩy nền thật — vừa hiện thử thông báo cục bộ trong app.',
  };
}

export async function sendTestNotification(user: AuthUser): Promise<boolean> {
  const res = await sendRealBackgroundTestPush(user);
  return res.ok;
}

/**
 * Publishes a successful data-entry activity to:
 * 1) Cloud Firestore `/store_activity_feed/ht23` (real-time bell feed)
 * 2) Backend `/api/push/broadcast` with ALL Firestore-registered device subscriptions
 *    so OS / lock-screen Web Push reaches every phone even when the app is closed or server restarted.
 */
export async function publishActivityNotification(input: {
  module: ActivityModuleKey;
  moduleLabel?: string;
  actionText: string;
  detail?: string;
  target?: ActivityNotificationTarget;
  actor?: { code?: string; name?: string; role?: UserRole } | null;
}): Promise<void> {
  const cleanAction = input.actionText.trim().slice(0, 220);
  if (!cleanAction) return;

  const module: ActivityModuleKey = VALID_MODULES.has(input.module) ? input.module : 'home';
  if (SILENT_ACTIVITY_MODULES.has(module)) {
    return;
  }

  const persisted = readPersistedUserSync();
  const actorRole = input.actor?.role ?? persisted?.role;
  const rawActorCode = (input.actor?.code || persisted?.code || '').trim().toUpperCase();
  if (
    actorRole === 'admin' ||
    persisted?.role === 'admin' ||
    (!actorRole && rawActorCode === 'ADMIN')
  ) {
    return;
  }

  const { actorCode, actorName, updatedByUid } = getActorIdentity(input.actor);
  const moduleLabel =
    (typeof input.moduleLabel === 'string' && input.moduleLabel.trim().slice(0, 60)) ||
    ACTIVITY_MODULE_LABELS[module];
  const detail = (input.detail || '').replace(/§#/g, '').trim().slice(0, 220);
  const target = sanitizeTarget(input.target);
  const id = createActivityId(actorCode);
  const createdAtIso = new Date().toISOString();

  const newItem: ActivityNotificationItem = {
    id,
    actorCode,
    actorName,
    module,
    moduleLabel,
    actionText: cleanAction,
    detail,
    createdAtIso,
    ...(target ? { target } : {}),
  };

  const deepLinkUrl = buildNotificationDeepLinkUrl(
    module,
    resolveNotificationTarget(newItem)
  );

  ownPublishedIds.add(id);
  if (ownPublishedIds.size > 100) {
    const first = ownPublishedIds.values().next().value;
    if (first) ownPublishedIds.delete(first);
  }

  // 1) Broadcast real OS Web Push to ALL persistent Firestore-registered Admin devices
  const broadcastTask = (async () => {
    try {
      const cloudSubs = await fetchCloudPushSubscriptions();
      const resp = await fetch('/api/push/broadcast', {
        method: 'POST',
        keepalive: true,
        headers: getSessionHeaders(actorCode),
        body: JSON.stringify({
          id,
          actorName,
          module,
          moduleLabel,
          actionText: cleanAction,
          detail,
          url: deepLinkUrl,
          excludeEndpoint: cachedOwnPushEndpoint || '',
          subscriptions: cloudSubs.map((s) => ({
            endpoint: s.endpoint,
            keys: { p256dh: s.p256dh, auth: s.auth },
          })),
        }),
      });
      if (resp.ok) {
        const result = (await resp.json()) as { expiredEndpoints?: string[] };
        if (Array.isArray(result.expiredEndpoints) && result.expiredEndpoints.length > 0) {
          void removePushSubscriptionsFromCloud(result.expiredEndpoints, {
            code: actorCode,
            name: actorName,
          });
        }
      }
    } catch {
      // Never block primary data-entry flow on push broadcast errors
    }
  })();

  // 2) Atomically prepend to Firestore `/store_activity_feed/ht23` (capped at 60 newest items, retry once on contention)
  const writeFeedOnce = async () => {
    const feedRef = doc(db, ACTIVITY_FEED_COLLECTION, STORE_ID);
    const firestoreNewItem = serializeActivityItemForFirestore(newItem);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(feedRef);
      if (!snap.exists()) {
        tx.set(feedRef, {
          storeId: STORE_ID,
          revision: 1,
          items: [firestoreNewItem],
          updatedByCode: actorCode,
          updatedByUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return;
      }

      const data = snap.data() as {
        revision?: number;
        items?: unknown[];
      };
      const existingItems = Array.isArray(data.items)
        ? data.items
            .map(normalizeActivityItem)
            .filter((x): x is ActivityNotificationItem => x !== null)
        : [];
      const nextItems = pruneExpiredActivityItems([
        newItem,
        ...existingItems.filter((x) => x.id !== id),
      ]).map(serializeActivityItemForFirestore);
      const nextRevision =
        typeof data.revision === 'number' && data.revision >= 1 ? data.revision + 1 : 1;

      tx.update(feedRef, {
        revision: nextRevision,
        items: nextItems,
        updatedByCode: actorCode,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
    });

    const cached = readCachedActivityFeed();
    writeCachedActivityFeed([newItem, ...cached.filter((x) => x.id !== id)]);
  };

  const firestoreTask = (async () => {
    try {
      await writeFeedOnce();
    } catch {
      try {
        await new Promise((resolve) => setTimeout(resolve, 250));
        await writeFeedOnce();
      } catch {
        // Never interrupt primary data-entry flow if activity log write transiently fails
      }
    }
  })();

  await Promise.allSettled([broadcastTask, firestoreTask]);
}

export async function fetchActivityFeedFromCloud(): Promise<ActivityNotificationItem[]> {
  try {
    const snap = await getDoc(doc(db, ACTIVITY_FEED_COLLECTION, STORE_ID));
    if (!snap.exists()) return readCachedActivityFeed();
    const data = snap.data() as { items?: unknown[] };
    const normalized = Array.isArray(data.items)
      ? data.items
          .map(normalizeActivityItem)
          .filter((x): x is ActivityNotificationItem => x !== null)
      : [];
    const fresh = pruneExpiredActivityItems(normalized);
    if (fresh.length < normalized.length) {
      void pruneExpiredActivityFeedInCloud();
    }
    const visible = fresh.filter(isVisibleActivityItem);
    writeCachedActivityFeed(visible);
    return visible;
  } catch {
    return readCachedActivityFeed();
  }
}

export function subscribeActivityFeedFromCloud(
  onUpdate: (items: ActivityNotificationItem[]) => void,
  onError?: (err: Error) => void
): () => void {
  const feedRef = doc(db, ACTIVITY_FEED_COLLECTION, STORE_ID);
  return onSnapshot(
    feedRef,
    (snap) => {
      if (!snap.exists()) {
        onUpdate(readCachedActivityFeed());
        return;
      }
      const data = snap.data() as { items?: unknown[] };
      const normalized = Array.isArray(data.items)
        ? data.items
            .map(normalizeActivityItem)
            .filter((x): x is ActivityNotificationItem => x !== null)
        : [];
      const fresh = pruneExpiredActivityItems(normalized);
      if (fresh.length < normalized.length) {
        void pruneExpiredActivityFeedInCloud();
      }
      const visible = fresh.filter(isVisibleActivityItem);
      writeCachedActivityFeed(visible);
      onUpdate(visible);
    },
    (err: FirestoreError) => {
      onError?.(new Error(err.message || 'Không thể đồng bộ thông báo hoạt động.'));
    }
  );
}
