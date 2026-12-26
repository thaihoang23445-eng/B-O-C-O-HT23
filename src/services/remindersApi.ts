import {
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type FirestoreError,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { readPersistedUserSync } from './authApi';

const STORE_ID = 'ht23';
const REMINDERS_COLLECTION = 'store_reminders';
const MAX_REMINDERS = 40;
const LOCAL_CACHE_KEY = 'ht23_store_reminders_cache_v1';

export type ReminderPriority = 'normal' | 'important' | 'urgent';

export interface StoreReminderItem {
  id: string;
  content: string;
  priority: ReminderPriority;
  done: boolean;
  createdByName: string;
  createdByCode: string;
  createdAtIso: string;
}

function sanitizeCode(code: string): string {
  const cleaned = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return cleaned.slice(0, 32) || 'ADMIN';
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

function normalizeReminder(raw: unknown): StoreReminderItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<StoreReminderItem>;
  const id =
    typeof obj.id === 'string'
      ? obj.id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)
      : '';
  const content = typeof obj.content === 'string' ? obj.content.trim().slice(0, 400) : '';
  const rawPriority = obj.priority;
  const priority: ReminderPriority =
    rawPriority === 'urgent' || rawPriority === 'important' ? rawPriority : 'normal';
  const done = Boolean(obj.done);
  const createdByCode =
    typeof obj.createdByCode === 'string' ? sanitizeCode(obj.createdByCode) : 'ADMIN';
  const createdByName =
    typeof obj.createdByName === 'string' && obj.createdByName.trim()
      ? obj.createdByName.trim().slice(0, 100)
      : createdByCode;
  const createdAtIso =
    typeof obj.createdAtIso === 'string' && obj.createdAtIso.length >= 10
      ? obj.createdAtIso.slice(0, 64)
      : new Date().toISOString();

  if (id.length < 4 || !content) return null;
  return {
    id,
    content,
    priority,
    done,
    createdByName,
    createdByCode,
    createdAtIso,
  };
}

export function readCachedReminders(): StoreReminderItem[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(LOCAL_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeReminder)
      .filter((x): x is StoreReminderItem => x !== null)
      .slice(0, MAX_REMINDERS);
  } catch {
    return [];
  }
}

function writeCachedReminders(items: StoreReminderItem[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(items.slice(0, MAX_REMINDERS)));
  } catch {
    // ignore storage quota errors
  }
}

export function subscribeStoreReminders(
  onUpdate: (items: StoreReminderItem[]) => void,
  onError?: (err: FirestoreError) => void
): () => void {
  const ref = doc(db, REMINDERS_COLLECTION, STORE_ID);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        writeCachedReminders([]);
        onUpdate([]);
        return;
      }
      const data = snap.data() as { items?: unknown[] };
      const normalized = Array.isArray(data.items)
        ? data.items
            .map(normalizeReminder)
            .filter((x): x is StoreReminderItem => x !== null)
            .slice(0, MAX_REMINDERS)
        : [];
      writeCachedReminders(normalized);
      onUpdate(normalized);
    },
    (err) => {
      onError?.(err);
    }
  );
}

async function mutateReminders(
  mutator: (current: StoreReminderItem[]) => StoreReminderItem[],
  actor?: { code?: string; name?: string } | null
): Promise<StoreReminderItem[]> {
  const { actorCode, updatedByUid } = getActorIdentity(actor);
  const ref = doc(db, REMINDERS_COLLECTION, STORE_ID);

  try {
    const result = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const existingItems =
        snap.exists() && Array.isArray(snap.data().items)
          ? (snap.data().items as unknown[])
              .map(normalizeReminder)
              .filter((x): x is StoreReminderItem => x !== null)
          : [];
      const nextItems = mutator(existingItems).slice(0, MAX_REMINDERS);

      if (!snap.exists()) {
        tx.set(ref, {
          storeId: STORE_ID,
          revision: 1,
          items: nextItems,
          updatedByCode: actorCode,
          updatedByUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const currentRevision =
          typeof snap.data().revision === 'number' && snap.data().revision >= 1
            ? snap.data().revision
            : 1;
        tx.update(ref, {
          revision: currentRevision + 1,
          items: nextItems,
          updatedByCode: actorCode,
          updatedByUid,
          updatedAt: serverTimestamp(),
        });
      }
      return nextItems;
    });
    writeCachedReminders(result);
    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${REMINDERS_COLLECTION}/${STORE_ID}`);
  }
}

export async function addStoreReminder(
  content: string,
  priority: ReminderPriority,
  actor?: { code?: string; name?: string } | null
): Promise<StoreReminderItem[]> {
  const cleaned = content.trim().slice(0, 400);
  if (!cleaned) {
    throw new Error('Nội dung nhắc nhở không được để trống.');
  }
  const { actorCode, actorName } = getActorIdentity(actor);
  const id = `rem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const newItem: StoreReminderItem = {
    id,
    content: cleaned,
    priority,
    done: false,
    createdByName: actorName,
    createdByCode: actorCode,
    createdAtIso: new Date().toISOString(),
  };
  return mutateReminders((current) => [newItem, ...current], actor);
}

export async function toggleStoreReminderDone(
  id: string,
  actor?: { code?: string; name?: string } | null
): Promise<StoreReminderItem[]> {
  return mutateReminders(
    (current) =>
      current.map((item) => (item.id === id ? { ...item, done: !item.done } : item)),
    actor
  );
}

export async function updateStoreReminder(
  id: string,
  content: string,
  priority: ReminderPriority,
  actor?: { code?: string; name?: string } | null
): Promise<StoreReminderItem[]> {
  const cleaned = content.trim().slice(0, 400);
  if (!cleaned) {
    throw new Error('Nội dung nhắc nhở không được để trống.');
  }
  return mutateReminders(
    (current) =>
      current.map((item) =>
        item.id === id ? { ...item, content: cleaned, priority } : item
      ),
    actor
  );
}

export async function deleteStoreReminder(
  id: string,
  actor?: { code?: string; name?: string } | null
): Promise<StoreReminderItem[]> {
  return mutateReminders((current) => current.filter((item) => item.id !== id), actor);
}
