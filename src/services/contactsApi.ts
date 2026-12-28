import {
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type FirestoreError,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  DEFAULT_DEPARTMENT_CONTACTS,
  DEFAULT_SHIPPING_CONTACTS,
} from '../data/contactsData';
import type {
  DepartmentContactGroup,
  DepartmentContactItem,
  ShippingContactItem,
  ShippingHighlight,
  StoreContactsData,
} from '../types/contacts';
import { readPersistedUserSync } from './authApi';
import { publishActivityNotification } from './activityNotificationApi';

const STORE_ID = 'ht23';
const CONTACTS_COLLECTION = 'store_contacts';
const MAX_SHIPPING_CONTACTS = 150;
const MAX_DEPARTMENT_CONTACTS = 100;
const LOCAL_CACHE_KEY = 'ht23_store_contacts_cache_v1';

function sanitizeStaffCode(code: string): string {
  const cleaned = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return cleaned.slice(0, 32) || 'STAFF';
}

function getActorIdentity(actorOverride?: { code?: string; name?: string } | null): {
  actorCode: string;
  actorName: string;
  updatedByUid: string;
} {
  const persisted = readPersistedUserSync();
  const actorCode = sanitizeStaffCode(actorOverride?.code || persisted?.code || 'ADMIN');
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

function sanitizeId(raw: unknown, prefix: string): string {
  const cleaned =
    typeof raw === 'string'
      ? raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
      : '';
  if (cleaned.length >= 1) return cleaned;
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function normalizeShippingContact(raw: unknown): ShippingContactItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<ShippingContactItem>;
  const code = typeof obj.code === 'string' ? obj.code.trim().slice(0, 60) : '';
  const detail = typeof obj.detail === 'string' ? obj.detail.trim().slice(0, 500) : '';
  if (!code || !detail) return null;
  const phone = typeof obj.phone === 'string' ? obj.phone.trim().slice(0, 40) : '';
  const internalPhone =
    typeof obj.internalPhone === 'string' ? obj.internalPhone.trim().slice(0, 40) : '';
  const contactPerson =
    typeof obj.contactPerson === 'string' ? obj.contactPerson.trim().slice(0, 120) : '';
  const city = typeof obj.city === 'string' ? obj.city.trim().slice(0, 60) : '';
  const region = typeof obj.region === 'string' ? obj.region.trim().slice(0, 60) : '';
  const highlight: ShippingHighlight =
    obj.highlight === 'yellow' || obj.highlight === 'red' ? obj.highlight : 'none';
  return {
    id: sanitizeId(obj.id, 'ship'),
    phone,
    internalPhone,
    code,
    contactPerson,
    city,
    region,
    detail,
    highlight,
  };
}

export function normalizeDepartmentContact(raw: unknown): DepartmentContactItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<DepartmentContactItem>;
  const department = typeof obj.department === 'string' ? obj.department.trim().slice(0, 120) : '';
  if (!department) return null;
  const validGroups = new Set<DepartmentContactGroup>([
    'hr',
    'merchandise',
    'accounting',
    'it',
    'department',
    'utility',
    'document',
  ]);
  const rawGroup = typeof obj.group === 'string' ? (obj.group as DepartmentContactGroup) : 'hr';
  const group: DepartmentContactGroup = validGroups.has(rawGroup) ? rawGroup : 'hr';
  const contactName =
    typeof obj.contactName === 'string' ? obj.contactName.trim().slice(0, 240) : '';
  const contactInfo =
    typeof obj.contactInfo === 'string' ? obj.contactInfo.trim().slice(0, 160) : '';
  const address =
    typeof obj.address === 'string' ? obj.address.trim().slice(0, 300) : '';
  return {
    id: sanitizeId(obj.id, 'dept'),
    group,
    department,
    contactName,
    contactInfo,
    address,
  };
}

export function getDefaultStoreContacts(): StoreContactsData {
  return {
    shippingContacts: DEFAULT_SHIPPING_CONTACTS.map((item) => ({ ...item })),
    departmentContacts: DEFAULT_DEPARTMENT_CONTACTS.map((item) => ({ ...item })),
    revision: 0,
  };
}

export function readCachedStoreContacts(): StoreContactsData {
  try {
    if (typeof localStorage === 'undefined') return getDefaultStoreContacts();
    const raw = localStorage.getItem(LOCAL_CACHE_KEY);
    if (!raw) return getDefaultStoreContacts();
    const parsed = JSON.parse(raw) as Partial<StoreContactsData>;
    const shippingContacts = Array.isArray(parsed.shippingContacts)
      ? parsed.shippingContacts
          .map(normalizeShippingContact)
          .filter((x): x is ShippingContactItem => x !== null)
          .slice(0, MAX_SHIPPING_CONTACTS)
      : DEFAULT_SHIPPING_CONTACTS;
    const departmentContacts = Array.isArray(parsed.departmentContacts)
      ? parsed.departmentContacts
          .map(normalizeDepartmentContact)
          .filter((x): x is DepartmentContactItem => x !== null)
          .slice(0, MAX_DEPARTMENT_CONTACTS)
      : DEFAULT_DEPARTMENT_CONTACTS;
    return {
      shippingContacts,
      departmentContacts,
      revision: typeof parsed.revision === 'number' ? parsed.revision : 0,
    };
  } catch {
    return getDefaultStoreContacts();
  }
}

function writeCachedStoreContacts(data: StoreContactsData): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignore storage quota errors
  }
}

export function subscribeStoreContacts(
  onUpdate: (data: StoreContactsData) => void,
  onError?: (err: FirestoreError) => void
): () => void {
  const ref = doc(db, CONTACTS_COLLECTION, STORE_ID);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        const fallback = getDefaultStoreContacts();
        writeCachedStoreContacts(fallback);
        onUpdate(fallback);
        return;
      }
      const d = snap.data() as {
        shippingContacts?: unknown[];
        departmentContacts?: unknown[];
        revision?: number;
      };
      const shippingContacts = Array.isArray(d.shippingContacts)
        ? d.shippingContacts
            .map(normalizeShippingContact)
            .filter((x): x is ShippingContactItem => x !== null)
            .slice(0, MAX_SHIPPING_CONTACTS)
        : [];
      const departmentContacts = Array.isArray(d.departmentContacts)
        ? d.departmentContacts
            .map(normalizeDepartmentContact)
            .filter((x): x is DepartmentContactItem => x !== null)
            .slice(0, MAX_DEPARTMENT_CONTACTS)
        : [];
      const normalized: StoreContactsData = {
        shippingContacts,
        departmentContacts,
        revision: typeof d.revision === 'number' ? d.revision : 1,
      };
      writeCachedStoreContacts(normalized);
      onUpdate(normalized);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function saveStoreContacts(
  mutator: (current: StoreContactsData) => {
    shippingContacts: ShippingContactItem[];
    departmentContacts: DepartmentContactItem[];
  },
  actor?: { code?: string; name?: string } | null,
  activity?: { actionText: string; detail?: string }
): Promise<StoreContactsData> {
  const { actorCode, actorName, updatedByUid } = getActorIdentity(actor);
  const ref = doc(db, CONTACTS_COLLECTION, STORE_ID);

  try {
    const saved = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const current: StoreContactsData = snap.exists()
        ? {
            shippingContacts: Array.isArray(snap.data().shippingContacts)
              ? (snap.data().shippingContacts as unknown[])
                  .map(normalizeShippingContact)
                  .filter((x): x is ShippingContactItem => x !== null)
              : [],
            departmentContacts: Array.isArray(snap.data().departmentContacts)
              ? (snap.data().departmentContacts as unknown[])
                  .map(normalizeDepartmentContact)
                  .filter((x): x is DepartmentContactItem => x !== null)
              : [],
            revision: typeof snap.data().revision === 'number' ? snap.data().revision : 1,
          }
        : getDefaultStoreContacts();

      const nextRaw = mutator(current);
      const nextShipping = nextRaw.shippingContacts
        .map(normalizeShippingContact)
        .filter((x): x is ShippingContactItem => x !== null)
        .slice(0, MAX_SHIPPING_CONTACTS);
      const nextDepartments = nextRaw.departmentContacts
        .map(normalizeDepartmentContact)
        .filter((x): x is DepartmentContactItem => x !== null)
        .slice(0, MAX_DEPARTMENT_CONTACTS);

      const nextRevision = snap.exists() ? Math.max(1, current.revision + 1) : 1;

      if (!snap.exists()) {
        tx.set(ref, {
          storeId: STORE_ID,
          revision: nextRevision,
          shippingContacts: nextShipping,
          departmentContacts: nextDepartments,
          updatedByCode: actorCode,
          updatedByUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(ref, {
          revision: nextRevision,
          shippingContacts: nextShipping,
          departmentContacts: nextDepartments,
          updatedByCode: actorCode,
          updatedByUid,
          updatedAt: serverTimestamp(),
        });
      }

      return {
        shippingContacts: nextShipping,
        departmentContacts: nextDepartments,
        revision: nextRevision,
      };
    });

    writeCachedStoreContacts(saved);

    if (activity?.actionText) {
      void publishActivityNotification({
        actor: { code: actorCode, name: actorName },
        module: 'contacts',
        actionText: activity.actionText,
        detail: activity.detail || '',
        target: {
          searchQuery: (activity.detail || '').split(/[·,]/)[0].trim().slice(0, 80) || undefined,
        },
      });
    }

    return saved;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${CONTACTS_COLLECTION}/${STORE_ID}`);
  }
}
