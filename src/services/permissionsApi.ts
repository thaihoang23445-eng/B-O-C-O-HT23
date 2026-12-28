import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  formatCloudSyncError,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  ALL_CONFIGURABLE_PERMISSION_KEYS,
  ALL_CONTROLLABLE_MODULES,
  normalizeStaffCode,
  type AccountPermissionOverride,
  type AccountPermissionsMap,
  type AuthUser,
  type ConfigurablePermissionKey,
  type ControllableModuleId,
} from '../types/auth';

const STORE_ID = 'ht23';
const PERMISSIONS_COLLECTION = 'store_account_permissions';
const LOCAL_PERMISSIONS_CACHE_KEY = 'ht23_account_permissions_v1';
const MAX_ACCOUNT_OVERRIDES = 60;

interface StoreAccountPermissionsDoc {
  storeId: string;
  revision: number;
  overrides: AccountPermissionsMap;
  updatedByCode: string;
  updatedByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

const VALID_MODULE_SET = new Set<string>(ALL_CONTROLLABLE_MODULES);
const VALID_PERM_KEY_SET = new Set<string>(ALL_CONFIGURABLE_PERMISSION_KEYS);

function isValidStaffCode(code: string): boolean {
  return /^[A-Z0-9_-]{1,32}$/.test(code);
}

function getActorIdentity(actor: AuthUser): {
  updatedByCode: string;
  updatedByUid: string;
} {
  const safeCode =
    normalizeStaffCode(actor.code).replace(/[^A-Z0-9_-]/g, '').slice(0, 32) || 'ADMIN';
  const fbUser = auth.currentUser;
  if (fbUser && fbUser.emailVerified) {
    return {
      updatedByCode: safeCode,
      updatedByUid: fbUser.uid,
    };
  }
  return {
    updatedByCode: safeCode,
    updatedByUid: `staff_${safeCode}`,
  };
}

export function sanitizeAccountPermissionOverride(
  raw: unknown
): AccountPermissionOverride | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<AccountPermissionOverride>;

  const clean: AccountPermissionOverride = {};

  if (Array.isArray(obj.allowedModules)) {
    clean.allowedModules = Array.from(
      new Set(
        obj.allowedModules.filter(
          (m): m is ControllableModuleId =>
            typeof m === 'string' && VALID_MODULE_SET.has(m)
        )
      )
    );
  }

  if (obj.permissions && typeof obj.permissions === 'object') {
    const cleanPerms: Partial<Record<ConfigurablePermissionKey, boolean>> = {};
    for (const [k, v] of Object.entries(obj.permissions)) {
      if (VALID_PERM_KEY_SET.has(k) && typeof v === 'boolean') {
        cleanPerms[k as ConfigurablePermissionKey] = v;
      }
    }
    if (Object.keys(cleanPerms).length > 0) {
      clean.permissions = cleanPerms;
    }
  }

  if (typeof obj.updatedAtIso === 'string' && obj.updatedAtIso.length >= 10) {
    clean.updatedAtIso = obj.updatedAtIso.slice(0, 64);
  }

  if (!clean.allowedModules && !clean.permissions) {
    return null;
  }

  return clean;
}

export function sanitizeAccountPermissionsMap(raw: unknown): AccountPermissionsMap {
  if (!raw || typeof raw !== 'object') return {};
  const result: AccountPermissionsMap = {};
  const entries = Object.entries(raw as Record<string, unknown>);
  let count = 0;

  for (const [rawCode, rawOverride] of entries) {
    if (count >= MAX_ACCOUNT_OVERRIDES) break;
    const code = normalizeStaffCode(rawCode);
    if (!isValidStaffCode(code)) continue;
    const cleanOverride = sanitizeAccountPermissionOverride(rawOverride);
    if (!cleanOverride) continue;
    result[code] = cleanOverride;
    count += 1;
  }

  return result;
}

export function readCachedAccountPermissionsSync(): AccountPermissionsMap {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LOCAL_PERMISSIONS_CACHE_KEY);
    if (!raw) return {};
    return sanitizeAccountPermissionsMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

export function writeCachedAccountPermissionsSync(map: AccountPermissionsMap): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      LOCAL_PERMISSIONS_CACHE_KEY,
      JSON.stringify(sanitizeAccountPermissionsMap(map))
    );
  } catch {
    // ignore storage quota errors
  }
}

export async function fetchAccountPermissionsFromCloud(): Promise<AccountPermissionsMap> {
  const ref = doc(db, PERMISSIONS_COLLECTION, STORE_ID);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const empty: AccountPermissionsMap = {};
      writeCachedAccountPermissionsSync(empty);
      return empty;
    }
    const data = snap.data() as Partial<StoreAccountPermissionsDoc>;
    const clean = sanitizeAccountPermissionsMap(data.overrides);
    writeCachedAccountPermissionsSync(clean);
    return clean;
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (msg.includes('permission') || msg.includes('insufficient')) {
      handleFirestoreError(err, OperationType.GET, `${PERMISSIONS_COLLECTION}/${STORE_ID}`);
    }
    return readCachedAccountPermissionsSync();
  }
}

export function subscribeAccountPermissionsFromCloud(
  onUpdate: (map: AccountPermissionsMap) => void,
  onError?: (err: Error) => void
): () => void {
  const ref = doc(db, PERMISSIONS_COLLECTION, STORE_ID);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        const empty: AccountPermissionsMap = {};
        writeCachedAccountPermissionsSync(empty);
        onUpdate(empty);
        return;
      }
      const data = snap.data() as Partial<StoreAccountPermissionsDoc>;
      const clean = sanitizeAccountPermissionsMap(data.overrides);
      writeCachedAccountPermissionsSync(clean);
      onUpdate(clean);
    },
    (err) => {
      const formatted = formatCloudSyncError(
        err,
        'Không thể đồng bộ phân quyền tài khoản từ đám mây.'
      );
      onError?.(new Error(formatted));
    }
  );
}

export async function saveAccountPermissionOverrideToCloud(
  actor: AuthUser,
  targetCodeRaw: string,
  overrideOrNull: AccountPermissionOverride | null
): Promise<AccountPermissionsMap> {
  const targetCode = normalizeStaffCode(targetCodeRaw);
  if (!isValidStaffCode(targetCode)) {
    throw new Error('Mã tài khoản không hợp lệ.');
  }

  const ref = doc(db, PERMISSIONS_COLLECTION, STORE_ID);
  const path = `${PERMISSIONS_COLLECTION}/${STORE_ID}`;

  try {
    const existingSnap = await getDoc(ref);
    const existingData = existingSnap.exists()
      ? (existingSnap.data() as Partial<StoreAccountPermissionsDoc>)
      : null;

    const currentMap = sanitizeAccountPermissionsMap(existingData?.overrides);
    const nextMap: AccountPermissionsMap = { ...currentMap };

    if (overrideOrNull) {
      const sanitized = sanitizeAccountPermissionOverride({
        ...overrideOrNull,
        updatedAtIso: new Date().toISOString(),
      });
      if (sanitized) {
        nextMap[targetCode] = sanitized;
      } else {
        delete nextMap[targetCode];
      }
    } else {
      delete nextMap[targetCode];
    }

    const boundedMap = sanitizeAccountPermissionsMap(nextMap);
    const { updatedByCode, updatedByUid } = getActorIdentity(actor);
    const nextRevision =
      typeof existingData?.revision === 'number' && existingData.revision >= 1
        ? existingData.revision + 1
        : 1;

    if (existingSnap.exists()) {
      await updateDoc(ref, {
        revision: nextRevision,
        overrides: boundedMap,
        updatedByCode,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        storeId: STORE_ID,
        revision: 1,
        overrides: boundedMap,
        updatedByCode,
        updatedByUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    writeCachedAccountPermissionsSync(boundedMap);
    return boundedMap;
  } catch (err) {
    const fbCode = (err as { code?: string } | null)?.code || '';
    if (fbCode === 'permission-denied') {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    throw new Error(
      formatCloudSyncError(err, 'Không thể lưu phân quyền lên đám mây. Vui lòng thử lại.')
    );
  }
}

export async function removeDeletedAccountPermissionFromCloud(
  actor: AuthUser,
  deletedCodeRaw: string
): Promise<void> {
  const code = normalizeStaffCode(deletedCodeRaw);
  if (!isValidStaffCode(code)) return;
  const cached = readCachedAccountPermissionsSync();
  if (!cached[code]) return;
  try {
    await saveAccountPermissionOverrideToCloud(actor, code, null);
  } catch {
    // non-blocking cleanup if offline
  }
}
