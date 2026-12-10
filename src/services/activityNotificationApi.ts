import {
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type FirestoreError,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import type { AuthUser } from '../types/auth';
import { getAuthToken, readPersistedUserSync } from './authApi';

const STORE_ID = 'ht23';
const ACTIVITY_FEED_COLLECTION = 'store_activity_feed';
const MAX_ACTIVITY_ITEMS = 60;
const LOCAL_ACTIVITY_CACHE_KEY = 'ht23_activity_feed_cache_v1';
const LOCAL_LAST_READ_ISO_KEY = 'ht23_activity_last_read_iso_v1';
const LOCAL_VAPID_KEY_CACHE = 'ht23_push_vapid_public_key_v1';
const LOCAL_PUSH_PREF_KEY = 'ht23_push_enabled_pref_v1';

export type ActivityModuleKey =
  | 'orders'
  | 'summary'
  | 'bonus'
  | 'schedule'
  | 'customer_care'
  | 'inventory'
  | 'accounts'
  | 'home';

export interface ActivityNotificationItem {
  id: string;
  actorCode: string;
  actorName: string;
  module: ActivityModuleKey;
  moduleLabel: string;
  actionText: string;
  detail: string;
  createdAtIso: string;
}

export const ACTIVITY_MODULE_LABELS: Record<ActivityModuleKey, string> = {
  orders: 'Đơn đặt hàng',
  summary: 'Báo cáo tổng hợp',
  bonus: 'Báo cáo thưởng',
  schedule: 'Lịch phân ca',
  customer_care: 'CSKH Sinh nhật',
  inventory: 'Kiểm kê hàng',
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
  'accounts',
  'home',
]);

// Tracks IDs published by THIS browser tab so onSnapshot never double-pings the sender
const ownPublishedIds = new Set<string>();
let cachedOwnPushEndpoint: string | null = null;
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
  const detail = typeof obj.detail === 'string' ? obj.detail.trim().slice(0, 260) : '';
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
    detail,
    createdAtIso,
  };
}

export function readCachedActivityFeed(): ActivityNotificationItem[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(LOCAL_ACTIVITY_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeActivityItem)
      .filter((x): x is ActivityNotificationItem => x !== null)
      .slice(0, MAX_ACTIVITY_ITEMS);
  } catch {
    return [];
  }
}

function writeCachedActivityFeed(items: ActivityNotificationItem[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      LOCAL_ACTIVITY_CACHE_KEY,
      JSON.stringify(items.slice(0, MAX_ACTIVITY_ITEMS))
    );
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

export interface PushEnvironmentStatus {
  notificationSupported: boolean;
  pushSupported: boolean;
  permission: NotificationPermission | 'unsupported';
  isIosDevice: boolean;
  isStandalonePwa: boolean;
  needsIosHomeScreenInstall: boolean;
  isSubscribed: boolean;
  pushServerAvailable: boolean;
}

export function detectIosStandalone(): { isIos: boolean; isStandalone: boolean } {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { isIos: false, isStandalone: false };
  }
  const ua = navigator.userAgent || '';
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const navWithStandalone = navigator as Navigator & { standalone?: boolean };
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    navWithStandalone.standalone === true;
  return { isIos, isStandalone };
}

async function getReadyServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration('/');
    if (existing) {
      if (existing.active) return existing;
    } else {
      await navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => null);
    }
    const ready = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 4000)),
    ]);
    return ready;
  } catch {
    return null;
  }
}

export async function getPushEnvironmentStatus(): Promise<PushEnvironmentStatus> {
  const { isIos, isStandalone } = detectIosStandalone();
  const notificationSupported = typeof window !== 'undefined' && 'Notification' in window;
  const swSupported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const pushSupported =
    notificationSupported && swSupported && typeof window !== 'undefined' && 'PushManager' in window;
  const permission: NotificationPermission | 'unsupported' = notificationSupported
    ? Notification.permission
    : 'unsupported';

  let isSubscribed = false;
  let pushServerAvailable = false;

  if (pushSupported && permission === 'granted') {
    try {
      const reg = await getReadyServiceWorkerRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        cachedOwnPushEndpoint = sub.endpoint;
        isSubscribed = true;
      }
    } catch {
      // ignore
    }
  }

  // Fallback preference when running on static hosting with browser Notifications enabled
  if (!isSubscribed && permission === 'granted') {
    try {
      if (localStorage.getItem(LOCAL_PUSH_PREF_KEY) === 'on') {
        isSubscribed = true;
      }
    } catch {
      // ignore
    }
  }

  try {
    const resp = await fetch('/api/push/vapid-public-key', {
      method: 'GET',
      cache: 'no-store',
    });
    if (resp.ok) {
      const json = (await resp.json()) as { enabled?: boolean; publicKey?: string };
      pushServerAvailable = Boolean(json.enabled && json.publicKey);
    }
  } catch {
    pushServerAvailable = false;
  }

  return {
    notificationSupported,
    pushSupported,
    permission,
    isIosDevice: isIos,
    isStandalonePwa: isStandalone,
    needsIosHomeScreenInstall: isIos && !isStandalone,
    isSubscribed,
    pushServerAvailable,
  };
}

export async function enableWebPushNotifications(user: AuthUser): Promise<{
  ok: boolean;
  mode: 'web_push' | 'browser_notification' | 'none';
  message: string;
}> {
  const { isIos, isStandalone } = detectIosStandalone();
  if (isIos && !isStandalone) {
    return {
      ok: false,
      mode: 'none',
      message:
        'Trên iPhone/iPad, hãy bấm Chia sẻ → "Thêm vào MH chính" rồi mở ứng dụng từ màn hình chính để bật thông báo đẩy.',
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

  const actorCode = sanitizeCode(user.code);

  // Attempt full OS Web Push subscription via Service Worker + VAPID
  try {
    const keyRes = await fetch('/api/push/vapid-public-key', {
      method: 'GET',
      cache: 'no-store',
    });
    if (keyRes.ok) {
      const keyData = (await keyRes.json()) as { enabled?: boolean; publicKey?: string };
      const publicKey = (keyData.publicKey || '').trim();
      if (keyData.enabled && publicKey && 'PushManager' in window) {
        const reg = await getReadyServiceWorkerRegistration();
        if (reg) {
          const prevKey = localStorage.getItem(LOCAL_VAPID_KEY_CACHE) || '';
          let sub = await reg.pushManager.getSubscription();
          if (sub && prevKey && prevKey !== publicKey) {
            await sub.unsubscribe().catch(() => {});
            sub = null;
          }
          if (!sub) {
            sub = await reg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(publicKey),
            });
          }

          const subJson = sub.toJSON();
          const saveRes = await fetch('/api/push/subscribe', {
            method: 'POST',
            headers: getSessionHeaders(actorCode),
            body: JSON.stringify({
              subscription: {
                endpoint: sub.endpoint,
                keys: subJson.keys,
              },
              userName: user.name,
            }),
          });

          if (saveRes.ok) {
            cachedOwnPushEndpoint = sub.endpoint;
            try {
              localStorage.setItem(LOCAL_VAPID_KEY_CACHE, publicKey);
            } catch {
              // ignore
            }
            return {
              ok: true,
              mode: 'web_push',
              message:
                'Đã bật Thông báo đẩy thành công! Bạn sẽ nhận thông báo ngay khi có nhân viên nhập liệu.',
            };
          }
        }
      }
    }
  } catch {
    // Fall back cleanly to browser-level notifications powered by Firestore real-time feed
  }

  return {
    ok: true,
    mode: 'browser_notification',
    message:
      'Đã bật Thông báo trình duyệt! Bạn sẽ nhận thông báo tức thì khi mở hoặc chạy nền ứng dụng.',
  };
}

export async function disableWebPushNotifications(user: AuthUser): Promise<void> {
  try {
    localStorage.setItem(LOCAL_PUSH_PREF_KEY, 'off');
  } catch {
    // ignore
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
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: getSessionHeaders(actorCode),
        body: JSON.stringify({ endpoint }),
      }).catch(() => {});
    }
  } catch {
    // ignore
  }
}

/**
 * Keeps an already-granted Web Push subscription synchronized with the server
 * (automatically handles VAPID key rotation after server restarts).
 */
export async function syncPushSubscriptionOnSession(user: AuthUser): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    if (localStorage.getItem(LOCAL_PUSH_PREF_KEY) === 'off') return;
  } catch {
    // ignore
  }

  const actorCode = sanitizeCode(user.code);
  try {
    const keyRes = await fetch('/api/push/vapid-public-key', {
      method: 'GET',
      cache: 'no-store',
    });
    if (!keyRes.ok) return;
    const keyData = (await keyRes.json()) as { enabled?: boolean; publicKey?: string };
    const publicKey = (keyData.publicKey || '').trim();
    if (!keyData.enabled || !publicKey || !('PushManager' in window)) return;

    const reg = await getReadyServiceWorkerRegistration();
    if (!reg) return;

    const prevKey = localStorage.getItem(LOCAL_VAPID_KEY_CACHE) || '';
    let sub = await reg.pushManager.getSubscription();
    if (sub && prevKey !== publicKey) {
      await sub.unsubscribe().catch(() => {});
      sub = null;
    }
    if (!sub) {
      sub = await reg.pushManager
        .subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        })
        .catch(() => null);
    }
    if (!sub) return;

    const subJson = sub.toJSON();
    const saveRes = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: getSessionHeaders(actorCode),
      body: JSON.stringify({
        subscription: {
          endpoint: sub.endpoint,
          keys: subJson.keys,
        },
        userName: user.name,
      }),
    });
    if (saveRes.ok) {
      cachedOwnPushEndpoint = sub.endpoint;
      try {
        localStorage.setItem(LOCAL_VAPID_KEY_CACHE, publicKey);
      } catch {
        // ignore
      }
    }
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

  try {
    const reg = await getReadyServiceWorkerRegistration();
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(title, {
        body,
        icon: '/icons/icon-192x192.png',
        badge: '/icons/icon-192x192.png',
        tag: item.id,
        data: {
          url: `/?module=${encodeURIComponent(item.module)}`,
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

export async function sendTestNotification(user: AuthUser): Promise<boolean> {
  const testItem: ActivityNotificationItem = {
    id: `test_${Date.now()}`,
    actorCode: sanitizeCode(user.code),
    actorName: user.name,
    module: 'home',
    moduleLabel: 'Thông báo thử nghiệm',
    actionText: 'Thông báo đẩy HT23 đang hoạt động bình thường!',
    detail: 'Khi nhân viên thao tác nhập liệu thành công, thiết bị này sẽ nhận thông báo tương tự.',
    createdAtIso: new Date().toISOString(),
  };
  await showLocalNotificationForActivity(testItem);
  playActivityNotificationChime();
  return true;
}

/**
 * Publishes a successful data-entry activity to:
 * 1) Cloud Firestore `/store_activity_feed/ht23` (real-time bell feed + local fallback)
 * 2) Backend `/api/push/broadcast` (OS / lock-screen Web Push to all other subscribed devices)
 */
export async function publishActivityNotification(input: {
  module: ActivityModuleKey;
  actionText: string;
  detail?: string;
  actor?: { code?: string; name?: string } | null;
}): Promise<void> {
  const cleanAction = input.actionText.trim().slice(0, 220);
  if (!cleanAction) return;

  const { actorCode, actorName, updatedByUid } = getActorIdentity(input.actor);
  const module: ActivityModuleKey = VALID_MODULES.has(input.module) ? input.module : 'home';
  const moduleLabel = ACTIVITY_MODULE_LABELS[module];
  const detail = (input.detail || '').trim().slice(0, 260);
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
  };

  ownPublishedIds.add(id);
  if (ownPublishedIds.size > 100) {
    const first = ownPublishedIds.values().next().value;
    if (first) ownPublishedIds.delete(first);
  }

  // 1) Broadcast OS Web Push to all other subscribed devices (non-blocking)
  void fetch('/api/push/broadcast', {
    method: 'POST',
    headers: getSessionHeaders(actorCode),
    body: JSON.stringify({
      id,
      actorName,
      module,
      moduleLabel,
      actionText: cleanAction,
      detail,
      excludeEndpoint: cachedOwnPushEndpoint || '',
    }),
  }).catch(() => {});

  // 2) Atomically prepend to Firestore `/store_activity_feed/ht23` (capped at 60 newest items)
  try {
    const feedRef = doc(db, ACTIVITY_FEED_COLLECTION, STORE_ID);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(feedRef);
      if (!snap.exists()) {
        tx.set(feedRef, {
          storeId: STORE_ID,
          revision: 1,
          items: [newItem],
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
      const nextItems = [newItem, ...existingItems.filter((x) => x.id !== id)].slice(
        0,
        MAX_ACTIVITY_ITEMS
      );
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
    writeCachedActivityFeed([newItem, ...cached.filter((x) => x.id !== id)].slice(0, MAX_ACTIVITY_ITEMS));
  } catch {
    // Never interrupt primary data-entry flow if activity log write transiently fails
  }
}

export async function fetchActivityFeedFromCloud(): Promise<ActivityNotificationItem[]> {
  try {
    const snap = await getDoc(doc(db, ACTIVITY_FEED_COLLECTION, STORE_ID));
    if (!snap.exists()) return readCachedActivityFeed();
    const data = snap.data() as { items?: unknown[] };
    const list = Array.isArray(data.items)
      ? data.items
          .map(normalizeActivityItem)
          .filter((x): x is ActivityNotificationItem => x !== null)
          .slice(0, MAX_ACTIVITY_ITEMS)
      : [];
    writeCachedActivityFeed(list);
    return list;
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
      const list = Array.isArray(data.items)
        ? data.items
            .map(normalizeActivityItem)
            .filter((x): x is ActivityNotificationItem => x !== null)
            .slice(0, MAX_ACTIVITY_ITEMS)
        : [];
      writeCachedActivityFeed(list);
      onUpdate(list);
    },
    (err: FirestoreError) => {
      onError?.(new Error(err.message || 'Không thể đồng bộ thông báo hoạt động.'));
    }
  );
}
