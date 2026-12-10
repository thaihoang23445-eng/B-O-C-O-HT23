import { useSyncExternalStore } from 'react';
import { doc, getDocFromServer } from 'firebase/firestore';
import { db, formatCloudSyncError } from '../firebase';

export type CloudConnectionStatus = 'connected' | 'disconnected';
export type CloudToastHandler = (type: 'success' | 'error', message: string) => void;

const RETRY_DELAYS_MS = [3000, 5000, 8000, 12000, 15000];
const ERROR_TOAST_COOLDOWN_MS = 10_000;

let connectionStatus: CloudConnectionStatus = 'connected';
let reconnectEpoch = 0;
let retryTimer: number | null = null;
let retryAttempt = 0;
let isProbing = false;
let lastErrorToastAt = 0;
let browserListenersAttached = false;
let toastHandler: CloudToastHandler | null = null;

const subscribers = new Set<() => void>();

function notifySubscribers() {
  subscribers.forEach((cb) => cb());
}

function clearRetryTimer() {
  if (retryTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function scheduleReconnect() {
  if (typeof window === 'undefined') return;
  if (retryTimer !== null || isProbing) return;
  const delay = RETRY_DELAYS_MS[Math.min(retryAttempt, RETRY_DELAYS_MS.length - 1)];
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    retryAttempt = Math.min(retryAttempt + 1, RETRY_DELAYS_MS.length - 1);
    void probeAndReconnectCloud();
  }, delay);
}

function ensureBrowserListeners() {
  if (browserListenersAttached || typeof window === 'undefined') return;
  browserListenersAttached = true;

  window.addEventListener('offline', () => {
    reportCloudConnectionError(
      new Error('offline'),
      'Mất kết nối Internet. Không thể đồng bộ dữ liệu lên đám mây.'
    );
  });

  window.addEventListener('online', () => {
    if (connectionStatus === 'disconnected') {
      retryAttempt = 0;
      clearRetryTimer();
      void probeAndReconnectCloud();
    }
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && connectionStatus === 'disconnected') {
        retryAttempt = 0;
        clearRetryTimer();
        void probeAndReconnectCloud();
      }
    });
  }
}

export function registerCloudToastHandler(handler: CloudToastHandler | null): void {
  ensureBrowserListeners();
  toastHandler = handler;
}

export function getCloudConnectionStatus(): CloudConnectionStatus {
  return connectionStatus;
}

export function getCloudReconnectEpoch(): number {
  return reconnectEpoch;
}

export function subscribeCloudConnection(listener: () => void): () => void {
  ensureBrowserListeners();
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export function useCloudReconnectEpoch(): number {
  return useSyncExternalStore(
    subscribeCloudConnection,
    getCloudReconnectEpoch,
    () => 0
  );
}

export function useCloudConnectionStatus(): CloudConnectionStatus {
  return useSyncExternalStore(
    subscribeCloudConnection,
    getCloudConnectionStatus,
    () => 'connected'
  );
}

/**
 * Reports a cloud sync/listener error, shows a throttled error toast, and
 * automatically schedules background reconnection attempts with exponential backoff.
 */
export function reportCloudConnectionError(
  error?: unknown,
  fallbackMessage = 'Không thể kết nối đám mây. Vui lòng kiểm tra kết nối mạng.',
  options?: { forceToast?: boolean }
): string {
  ensureBrowserListeners();
  const baseMessage = formatCloudSyncError(error, fallbackMessage);
  const displayMessage = baseMessage.includes('tự động kết nối lại')
    ? baseMessage
    : `${baseMessage} Hệ thống đang tự động kết nối lại...`;

  const wasConnected = connectionStatus !== 'disconnected';
  if (wasConnected) {
    connectionStatus = 'disconnected';
    retryAttempt = 0;
    notifySubscribers();
  }

  const now = Date.now();
  if (options?.forceToast || wasConnected || now - lastErrorToastAt >= ERROR_TOAST_COOLDOWN_MS) {
    lastErrorToastAt = now;
    toastHandler?.('error', displayMessage);
  }

  scheduleReconnect();
  return displayMessage;
}

/**
 * Marks cloud connection as healthy. If it was previously disconnected,
 * shows the "Đã kết nối lại với đám mây." success notification.
 */
export function markCloudConnectionHealthy(): void {
  ensureBrowserListeners();
  clearRetryTimer();
  retryAttempt = 0;

  if (connectionStatus === 'disconnected') {
    connectionStatus = 'connected';
    lastErrorToastAt = 0;
    notifySubscribers();
    toastHandler?.('success', 'Đã kết nối lại với đám mây.');
  }
}

/**
 * Probes Firestore directly from server to verify connectivity.
 * On recovery from a disconnected state, increments reconnectEpoch so active
 * onSnapshot listeners automatically re-subscribe, and notifies the user.
 */
export async function probeAndReconnectCloud(): Promise<boolean> {
  ensureBrowserListeners();
  if (isProbing) return false;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (connectionStatus !== 'disconnected') {
      connectionStatus = 'disconnected';
      notifySubscribers();
    }
    scheduleReconnect();
    return false;
  }

  isProbing = true;
  try {
    await getDocFromServer(doc(db, 'store_orders_meta', 'ht23'));
    clearRetryTimer();
    retryAttempt = 0;

    if (connectionStatus === 'disconnected') {
      reconnectEpoch += 1;
      connectionStatus = 'connected';
      lastErrorToastAt = 0;
      notifySubscribers();
      toastHandler?.('success', 'Đã kết nối lại với đám mây.');
    }
    return true;
  } catch {
    if (connectionStatus !== 'disconnected') {
      connectionStatus = 'disconnected';
      notifySubscribers();
    }
    scheduleReconnect();
    return false;
  } finally {
    isProbing = false;
  }
}
