import {
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
  type FirestoreError,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import type { AuthUser, ManagedAccount, UserRole } from '../types/auth';

const STORE_ID = 'ht23';
const AUTH_DIRECTORY_COLLECTION = 'store_auth_directory';
const AUTH_ACCOUNTS_COLLECTION = 'store_auth_accounts';

// Session token kept in memory and IndexedDB; only non-sensitive user profile is mirrored in localStorage for instant permanent hydration
let inMemoryToken: string | null = null;

const AUTH_DB_NAME = 'ht23_auth_session_db';
const AUTH_STORE_NAME = 'sessions';
const AUTH_SESSION_KEY = 'current';
const AUTH_PENDING_QUEUE_KEY = 'pending_account_sync_v1';
const AUTH_USER_STORAGE_KEY = 'ht23_persisted_auth_user_v1';
const AUTH_DIRECTORY_CACHE_KEY = 'ht23_cloud_accounts_directory_v1';

interface PersistedAuthSession {
  token: string;
  user: AuthUser;
  savedAt: number;
}

interface StoreAuthDirectoryDoc {
  storeId: string;
  initialized: boolean;
  revision: number;
  accounts: ManagedAccount[];
  updatedByCode: string;
  updatedByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

interface StoreAuthAccountDoc {
  code: string;
  storeId: string;
  name: string;
  role: UserRole;
  passwordHash: string;
  updatedByCode: string;
  updatedByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

interface PendingAccountSyncItem {
  op: 'upsert' | 'delete';
  code: string;
  name?: string;
  role?: UserRole;
  passwordHash?: string;
  createdAt?: string;
  updatedAt: string;
}

export class AuthConnectionError extends Error {
  readonly kind: 'proxy_cookie' | 'html_fallback' | 'network' | 'http';
  readonly status?: number;

  constructor(
    message: string,
    kind: 'proxy_cookie' | 'html_fallback' | 'network' | 'http',
    status?: number
  ) {
    super(message);
    this.name = 'AuthConnectionError';
    this.kind = kind;
    this.status = status;
  }
}

function isValidStaffCodeInput(code: string): boolean {
  return /^[A-Z0-9_-]{1,32}$/.test(code);
}

function sanitizeCode(code: string): string {
  return code.trim().toUpperCase();
}

function isValidAuthUser(val: unknown): val is AuthUser {
  if (!val || typeof val !== 'object') return false;
  const u = val as Partial<AuthUser>;
  return (
    typeof u.code === 'string' &&
    u.code.length > 0 &&
    typeof u.name === 'string' &&
    u.name.length > 0 &&
    (u.role === 'admin' || u.role === 'staff')
  );
}

function normalizeManagedAccount(raw: unknown): ManagedAccount | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<ManagedAccount>;
  const code = typeof item.code === 'string' ? sanitizeCode(item.code) : '';
  const name = typeof item.name === 'string' ? item.name.trim() : '';
  const role: UserRole | null =
    item.role === 'admin' || item.role === 'staff' ? item.role : null;
  if (!code || !isValidStaffCodeInput(code) || name.length < 2 || !role) return null;
  const nowIso = new Date().toISOString();
  return {
    code,
    name: name.slice(0, 100),
    role,
    createdAt:
      typeof item.createdAt === 'string' && item.createdAt.length >= 10
        ? item.createdAt
        : nowIso,
    updatedAt:
      typeof item.updatedAt === 'string' && item.updatedAt.length >= 10
        ? item.updatedAt
        : nowIso,
  };
}

function sortManagedAccounts(list: ManagedAccount[]): ManagedAccount[] {
  return [...list].sort((a, b) => {
    if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
    return a.code.localeCompare(b.code, 'vi');
  });
}

function requestPersistentBrowserStorage(): void {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.persist === 'function'
    ) {
      void navigator.storage.persist().catch(() => {});
    }
  } catch {
    // ignore browser permission/unsupported errors
  }
}

export function readPersistedUserSync(): AuthUser | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(AUTH_USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (isValidAuthUser(parsed)) {
      return {
        code: sanitizeCode(parsed.code),
        name: parsed.name.trim(),
        role: parsed.role,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writePersistedUserSync(user: AuthUser): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const safeProfile: AuthUser = {
      code: sanitizeCode(user.code),
      name: user.name.trim(),
      role: user.role,
    };
    localStorage.setItem(AUTH_USER_STORAGE_KEY, JSON.stringify(safeProfile));
  } catch {
    // ignore storage quota errors
  }
}

function clearPersistedUserSync(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(AUTH_USER_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function readCachedDirectorySync(): ManagedAccount[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(AUTH_DIRECTORY_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const clean = parsed
      .map(normalizeManagedAccount)
      .filter((item): item is ManagedAccount => item !== null);
    return sortManagedAccounts(clean);
  } catch {
    return [];
  }
}

function writeCachedDirectorySync(accounts: ManagedAccount[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const clean = sortManagedAccounts(
      accounts
        .map(normalizeManagedAccount)
        .filter((item): item is ManagedAccount => item !== null)
    );
    localStorage.setItem(AUTH_DIRECTORY_CACHE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
}

function openAuthDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(AUTH_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const dbInst = request.result;
        if (!dbInst.objectStoreNames.contains(AUTH_STORE_NAME)) {
          dbInst.createObjectStore(AUTH_STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const idb = await openAuthDb();
  if (!idb) return null;
  return new Promise<T | null>((resolve) => {
    try {
      const tx = idb.transaction(AUTH_STORE_NAME, 'readonly');
      const req = tx.objectStore(AUTH_STORE_NAME).get(key);
      req.onsuccess = () => {
        const val = req.result as T | undefined;
        idb.close();
        resolve(val ?? null);
      };
      req.onerror = () => {
        idb.close();
        resolve(null);
      };
    } catch {
      idb.close();
      resolve(null);
    }
  });
}

async function idbPut<T>(key: string, value: T): Promise<void> {
  const idb = await openAuthDb();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(AUTH_STORE_NAME, 'readwrite');
      tx.objectStore(AUTH_STORE_NAME).put(value, key);
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        resolve();
      };
    } catch {
      idb.close();
      resolve();
    }
  });
}

async function idbDelete(key: string): Promise<void> {
  const idb = await openAuthDb();
  if (!idb) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = idb.transaction(AUTH_STORE_NAME, 'readwrite');
      tx.objectStore(AUTH_STORE_NAME).delete(key);
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        resolve();
      };
    } catch {
      idb.close();
      resolve();
    }
  });
}

async function savePersistedSession(token: string, user: AuthUser): Promise<void> {
  writePersistedUserSync(user);
  requestPersistentBrowserStorage();
  const record: PersistedAuthSession = {
    token,
    user: {
      code: sanitizeCode(user.code),
      name: user.name.trim(),
      role: user.role,
    },
    savedAt: Date.now(),
  };
  await idbPut(AUTH_SESSION_KEY, record);
}

async function readPersistedSession(): Promise<PersistedAuthSession | null> {
  const val = await idbGet<Partial<PersistedAuthSession>>(AUTH_SESSION_KEY);
  if (val && typeof val.token === 'string' && val.token.length > 0 && isValidAuthUser(val.user)) {
    return {
      token: val.token,
      user: {
        code: sanitizeCode(val.user.code),
        name: val.user.name.trim(),
        role: val.user.role,
      },
      savedAt: typeof val.savedAt === 'number' ? val.savedAt : Date.now(),
    };
  }
  return null;
}

async function clearPersistedSession(): Promise<void> {
  clearPersistedUserSync();
  await idbDelete(AUTH_SESSION_KEY);
}

async function readPendingQueue(): Promise<PendingAccountSyncItem[]> {
  const items = await idbGet<PendingAccountSyncItem[]>(AUTH_PENDING_QUEUE_KEY);
  return Array.isArray(items) ? items : [];
}

async function writePendingQueue(items: PendingAccountSyncItem[]): Promise<void> {
  if (items.length === 0) {
    await idbDelete(AUTH_PENDING_QUEUE_KEY);
  } else {
    await idbPut(AUTH_PENDING_QUEUE_KEY, items);
  }
}

async function enqueuePendingAccountOp(item: PendingAccountSyncItem): Promise<void> {
  const current = await readPendingQueue();
  const filtered = current.filter((x) => x.code !== item.code);
  filtered.push(item);
  await writePendingQueue(filtered);
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

function generateRandomHex(bytesLength: number): string {
  const arr = new Uint8Array(bytesLength);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < bytesLength; i++) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const len = hex.length / 2;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function derivePbkdf2Hex(password: string, saltHex: string): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error(
      'Trình duyệt không hỗ trợ mã hóa bảo mật WebCrypto (cần truy cập qua HTTPS).'
    );
  }
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltBytes = hexToBytes(saltHex);
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

async function hashPasswordPBKDF2(password: string): Promise<string> {
  const saltHex = generateRandomHex(16);
  const hashHex = await derivePbkdf2Hex(password, saltHex);
  return `pbkdf2_v1$${saltHex}$${hashHex}`;
}

async function verifyPasswordPBKDF2(
  password: string,
  storedHash: string
): Promise<boolean> {
  const match = storedHash.match(/^pbkdf2_v1\$([0-9a-f]{32})\$([0-9a-f]{64})$/);
  if (!match) return false;
  const [, saltHex, expectedHex] = match;
  const actualHex = await derivePbkdf2Hex(password, saltHex);
  return constantTimeEqual(actualHex, expectedHex);
}

function createSessionToken(code: string): string {
  return `ht23_${sanitizeCode(code)}_${generateRandomHex(16)}`;
}

function getActorIdentity(actorOverride?: AuthUser | null): {
  updatedByCode: string;
  updatedByUid: string;
} {
  const activeUser = actorOverride || readPersistedUserSync();
  const safeCode =
    sanitizeCode(activeUser?.code || 'ADMIN').replace(/[^A-Z0-9_-]/g, '') || 'ADMIN';
  const firebaseActor = auth.currentUser;
  if (firebaseActor && firebaseActor.emailVerified) {
    return {
      updatedByCode: safeCode,
      updatedByUid: firebaseActor.uid,
    };
  }
  return {
    updatedByCode: safeCode,
    updatedByUid: `staff_${safeCode}`,
  };
}

function formatCloudAuthError(err: unknown, fallbackMessage: string): Error {
  const fbErr = err as Partial<FirestoreError> & { code?: string; message?: string };
  const code = typeof fbErr?.code === 'string' ? fbErr.code : '';
  if (code === 'permission-denied') {
    return new Error(
      'Không có quyền thực hiện thao tác tài khoản trên đám mây.'
    );
  }
  if (code === 'unavailable' || code === 'deadline-exceeded') {
    return new AuthConnectionError(
      'Không thể kết nối đám mây Firebase lúc này. Vui lòng kiểm tra kết nối mạng và thử lại.',
      'network'
    );
  }
  if (err instanceof Error && err.message) {
    return err;
  }
  return new Error(fallbackMessage);
}

async function readCloudDirectoryDoc(): Promise<StoreAuthDirectoryDoc | null> {
  const dirRef = doc(db, AUTH_DIRECTORY_COLLECTION, STORE_ID);
  const snap = await getDoc(dirRef);
  if (!snap.exists()) return null;
  const data = snap.data() as Partial<StoreAuthDirectoryDoc>;
  const accounts = Array.isArray(data.accounts)
    ? sortManagedAccounts(
        data.accounts
          .map(normalizeManagedAccount)
          .filter((item): item is ManagedAccount => item !== null)
      )
    : [];
  return {
    storeId: typeof data.storeId === 'string' ? data.storeId : STORE_ID,
    initialized: Boolean(data.initialized) && accounts.length > 0,
    revision: typeof data.revision === 'number' && data.revision >= 1 ? data.revision : 1,
    accounts,
    updatedByCode: typeof data.updatedByCode === 'string' ? data.updatedByCode : 'ADMIN',
    updatedByUid: typeof data.updatedByUid === 'string' ? data.updatedByUid : 'staff_ADMIN',
    createdAt: data.createdAt,
  };
}

export async function restorePersistedSession(): Promise<AuthUser | null> {
  const saved = await readPersistedSession();
  if (saved) {
    inMemoryToken = saved.token;
    writePersistedUserSync(saved.user);
    requestPersistentBrowserStorage();
    return saved.user;
  }

  // Fallback to persisted user profile in localStorage so mobile/iOS IndexedDB eviction never logs out the user
  const fallbackUser = readPersistedUserSync();
  if (fallbackUser) {
    const generated = createSessionToken(fallbackUser.code);
    inMemoryToken = generated;
    void savePersistedSession(generated, fallbackUser);
    requestPersistentBrowserStorage();
    return fallbackUser;
  }

  return null;
}

export async function fetchAuthStatus(retries = 2): Promise<{
  initialized: boolean;
  envAdminConfigured: boolean;
}> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const dir = await readCloudDirectoryDoc();
      if (dir && dir.accounts.length > 0) {
        writeCachedDirectorySync(dir.accounts);
        return {
          initialized: dir.initialized,
          envAdminConfigured: false,
        };
      }
      return {
        initialized: false,
        envAdminConfigured: false,
      };
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((resolve) =>
          window.setTimeout(resolve, 500 * (attempt + 1))
        );
      }
    }
  }

  throw formatCloudAuthError(
    lastError,
    'Không thể kiểm tra trạng thái tài khoản từ đám mây.'
  );
}

export async function bootstrapFirstAdmin(input: {
  code: string;
  name: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  const code = sanitizeCode(input.code);
  const name = input.name.trim();
  const password = input.password;

  if (!isValidStaffCodeInput(code)) {
    throw new Error('Mã nhân viên chỉ gồm chữ cái không dấu, số, "_" hoặc "-".');
  }
  if (name.length < 2 || name.length > 100) {
    throw new Error('Vui lòng nhập họ tên Quản lý hợp lệ (2–100 ký tự).');
  }
  if (password.length < 4) {
    throw new Error('Mật khẩu cần tối thiểu 4 ký tự.');
  }

  try {
    const existingDir = await readCloudDirectoryDoc();
    if (existingDir && existingDir.initialized && existingDir.accounts.length > 0) {
      throw new Error('Hệ thống đã có tài khoản Quản lý. Vui lòng đăng nhập.');
    }

    const passwordHash = await hashPasswordPBKDF2(password);
    const nowIso = new Date().toISOString();
    const { updatedByCode, updatedByUid } = getActorIdentity({
      code,
      name,
      role: 'admin',
    });

    const accountSummary: ManagedAccount = {
      code,
      name,
      role: 'admin',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const batch = writeBatch(db);
    const dirRef = doc(db, AUTH_DIRECTORY_COLLECTION, STORE_ID);
    const accRef = doc(db, AUTH_ACCOUNTS_COLLECTION, code);

    batch.set(dirRef, {
      storeId: STORE_ID,
      initialized: true,
      revision: (existingDir?.revision || 0) + 1,
      accounts: [accountSummary],
      updatedByCode,
      updatedByUid,
      createdAt: existingDir?.createdAt || serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(accRef, {
      code,
      storeId: STORE_ID,
      name,
      role: 'admin',
      passwordHash,
      updatedByCode,
      updatedByUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    writeCachedDirectorySync([accountSummary]);

    const user: AuthUser = { code, name, role: 'admin' };
    const token = createSessionToken(code);
    setAuthToken(token);
    await savePersistedSession(token, user);
    return { token, user };
  } catch (err) {
    throw formatCloudAuthError(err, 'Không thể khởi tạo tài khoản Quản lý trên đám mây.');
  }
}

export async function loginWithStaffCode(input: {
  code: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  const code = sanitizeCode(input.code);
  const password = input.password;

  if (!isValidStaffCodeInput(code) || !password) {
    throw new Error('Mã nhân viên hoặc mật khẩu không đúng.');
  }

  try {
    const accRef = doc(db, AUTH_ACCOUNTS_COLLECTION, code);
    const snap = await getDoc(accRef);
    if (!snap.exists()) {
      throw new Error('Mã nhân viên hoặc mật khẩu không đúng.');
    }

    const data = snap.data() as Partial<StoreAuthAccountDoc>;
    if (
      typeof data.passwordHash !== 'string' ||
      typeof data.name !== 'string' ||
      (data.role !== 'admin' && data.role !== 'staff')
    ) {
      throw new Error('Dữ liệu tài khoản không hợp lệ.');
    }

    const ok = await verifyPasswordPBKDF2(password, data.passwordHash);
    if (!ok) {
      throw new Error('Mã nhân viên hoặc mật khẩu không đúng.');
    }

    const user: AuthUser = {
      code,
      name: data.name.trim(),
      role: data.role,
    };
    const token = createSessionToken(code);
    setAuthToken(token);
    await savePersistedSession(token, user);
    return { token, user };
  } catch (err) {
    throw formatCloudAuthError(err, 'Đăng nhập thất bại. Vui lòng thử lại.');
  }
}

export async function logoutSession(): Promise<void> {
  setAuthToken(null);
  await clearPersistedSession();
}

export async function changeOwnPassword(input: {
  currentPassword: string;
  newPassword: string;
}): Promise<void> {
  const currentUser = readPersistedUserSync();
  if (!currentUser) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  if (!input.currentPassword || input.newPassword.length < 4) {
    throw new Error('Mật khẩu mới cần tối thiểu 4 ký tự.');
  }

  try {
    const code = sanitizeCode(currentUser.code);
    const accRef = doc(db, AUTH_ACCOUNTS_COLLECTION, code);
    const snap = await getDoc(accRef);
    if (!snap.exists()) {
      throw new Error(
        'Tài khoản này chưa được đồng bộ trên đám mây. Quản lý vui lòng tạo lại mật khẩu trong mục Quản lý tài khoản.'
      );
    }

    const existing = snap.data() as Partial<StoreAuthAccountDoc>;
    if (typeof existing.passwordHash !== 'string') {
      throw new Error('Không thể xác minh mật khẩu hiện tại.');
    }

    const verified = await verifyPasswordPBKDF2(
      input.currentPassword,
      existing.passwordHash
    );
    if (!verified) {
      throw new Error('Mật khẩu hiện tại không đúng.');
    }

    const nextHash = await hashPasswordPBKDF2(input.newPassword);
    const { updatedByCode, updatedByUid } = getActorIdentity(currentUser);
    const existingDir = await readCloudDirectoryDoc();
    const nowIso = new Date().toISOString();

    const batch = writeBatch(db);
    batch.update(accRef, {
      passwordHash: nextHash,
      updatedByCode,
      updatedByUid,
      updatedAt: serverTimestamp(),
    });

    if (existingDir) {
      const nextAccounts = existingDir.accounts.map((a) =>
        a.code === code ? { ...a, updatedAt: nowIso } : a
      );
      batch.update(doc(db, AUTH_DIRECTORY_COLLECTION, STORE_ID), {
        accounts: nextAccounts,
        revision: existingDir.revision + 1,
        updatedByCode,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
      writeCachedDirectorySync(nextAccounts);
    }

    await batch.commit();
  } catch (err) {
    throw formatCloudAuthError(err, 'Không thể đổi mật khẩu lúc này.');
  }
}

export async function fetchManagedAccounts(): Promise<ManagedAccount[]> {
  try {
    const dir = await readCloudDirectoryDoc();
    if (dir) {
      writeCachedDirectorySync(dir.accounts);
      return dir.accounts;
    }
    return readCachedDirectorySync();
  } catch (err) {
    const cached = readCachedDirectorySync();
    if (cached.length > 0) return cached;
    throw formatCloudAuthError(err, 'Không thể tải danh sách tài khoản từ đám mây.');
  }
}

export function subscribeManagedAccountsFromCloud(
  onUpdate: (accounts: ManagedAccount[]) => void,
  onError?: (err: Error) => void
): () => void {
  const dirRef = doc(db, AUTH_DIRECTORY_COLLECTION, STORE_ID);
  return onSnapshot(
    dirRef,
    (snap) => {
      if (!snap.exists()) {
        onUpdate(readCachedDirectorySync());
        return;
      }
      const data = snap.data() as Partial<StoreAuthDirectoryDoc>;
      const list = Array.isArray(data.accounts)
        ? sortManagedAccounts(
            data.accounts
              .map(normalizeManagedAccount)
              .filter((item): item is ManagedAccount => item !== null)
          )
        : [];
      writeCachedDirectorySync(list);
      onUpdate(list);
    },
    (err) => {
      onError?.(formatCloudAuthError(err, 'Mất kết nối đồng bộ tài khoản.'));
    }
  );
}

export async function syncPendingAccountsToCloud(
  actorUser?: AuthUser | null
): Promise<{ syncedCount: number; remainingCount: number }> {
  const pending = await readPendingQueue();
  if (pending.length === 0) return { syncedCount: 0, remainingCount: 0 };

  let existingDir: StoreAuthDirectoryDoc | null = null;
  try {
    existingDir = await readCloudDirectoryDoc();
  } catch {
    return { syncedCount: 0, remainingCount: pending.length };
  }

  let nextAccounts = existingDir ? [...existingDir.accounts] : [];
  let revision = existingDir?.revision || 0;
  const { updatedByCode, updatedByUid } = getActorIdentity(actorUser);
  const remaining: PendingAccountSyncItem[] = [];
  let syncedCount = 0;

  for (const item of pending) {
    try {
      const code = sanitizeCode(item.code);
      const accRef = doc(db, AUTH_ACCOUNTS_COLLECTION, code);
      const dirRef = doc(db, AUTH_DIRECTORY_COLLECTION, STORE_ID);

      if (item.op === 'delete') {
        nextAccounts = nextAccounts.filter((a) => a.code !== code);
        revision += 1;
        const batch = writeBatch(db);
        batch.delete(accRef);
        if (existingDir) {
          batch.update(dirRef, {
            initialized: nextAccounts.length > 0,
            revision,
            accounts: nextAccounts,
            updatedByCode,
            updatedByUid,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        syncedCount += 1;
      } else if (item.op === 'upsert' && item.name && item.role && item.passwordHash) {
        const accSnap = await getDoc(accRef);
        const nowIso = item.updatedAt || new Date().toISOString();
        const entry: ManagedAccount = {
          code,
          name: item.name,
          role: item.role,
          createdAt: item.createdAt || nowIso,
          updatedAt: nowIso,
        };
        const idx = nextAccounts.findIndex((a) => a.code === code);
        if (idx >= 0) {
          nextAccounts[idx] = { ...nextAccounts[idx], ...entry };
        } else {
          nextAccounts.push(entry);
        }
        nextAccounts = sortManagedAccounts(nextAccounts);
        revision += 1;

        const batch = writeBatch(db);
        batch.set(dirRef, {
          storeId: STORE_ID,
          initialized: nextAccounts.length > 0,
          revision,
          accounts: nextAccounts,
          updatedByCode,
          updatedByUid,
          createdAt: existingDir?.createdAt || serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        batch.set(accRef, {
          code,
          storeId: STORE_ID,
          name: item.name,
          role: item.role,
          passwordHash: item.passwordHash,
          updatedByCode,
          updatedByUid,
          createdAt: accSnap.exists()
            ? (accSnap.data() as Partial<StoreAuthAccountDoc>).createdAt || serverTimestamp()
            : serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await batch.commit();
        existingDir = {
          storeId: STORE_ID,
          initialized: nextAccounts.length > 0,
          revision,
          accounts: nextAccounts,
          updatedByCode,
          updatedByUid,
        };
        syncedCount += 1;
      }
    } catch {
      remaining.push(item);
    }
  }

  writeCachedDirectorySync(nextAccounts);
  await writePendingQueue(remaining);
  return { syncedCount, remainingCount: remaining.length };
}

export async function createManagedAccount(input: {
  code: string;
  name: string;
  role: UserRole;
  password: string;
}): Promise<ManagedAccount> {
  const code = sanitizeCode(input.code);
  const name = input.name.trim();
  const role = input.role;
  const password = input.password;

  if (!isValidStaffCodeInput(code)) {
    throw new Error('Mã NV chỉ gồm chữ cái không dấu, số, "_" hoặc "-".');
  }
  if (name.length < 2 || name.length > 100) {
    throw new Error('Vui lòng nhập họ tên hợp lệ (2–100 ký tự).');
  }
  if (password.length < 4) {
    throw new Error('Mật khẩu tài khoản mới cần tối thiểu 4 ký tự.');
  }

  const passwordHash = await hashPasswordPBKDF2(password);
  const nowIso = new Date().toISOString();
  const newAccount: ManagedAccount = {
    code,
    name,
    role,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  try {
    const dirRef = doc(db, AUTH_DIRECTORY_COLLECTION, STORE_ID);
    const accRef = doc(db, AUTH_ACCOUNTS_COLLECTION, code);
    const [existingDir, existingAcc] = await Promise.all([
      readCloudDirectoryDoc(),
      getDoc(accRef),
    ]);

    if (existingAcc.exists()) {
      throw new Error(`Mã nhân viên ${code} đã tồn tại trên hệ thống.`);
    }

    const baseAccounts = existingDir ? existingDir.accounts : readCachedDirectorySync();
    const deduped = baseAccounts.filter((a) => a.code !== code);
    const nextAccounts = sortManagedAccounts([...deduped, newAccount]);
    const { updatedByCode, updatedByUid } = getActorIdentity();

    const batch = writeBatch(db);
    if (existingDir) {
      batch.update(dirRef, {
        initialized: true,
        revision: existingDir.revision + 1,
        accounts: nextAccounts,
        updatedByCode,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(dirRef, {
        storeId: STORE_ID,
        initialized: true,
        revision: 1,
        accounts: nextAccounts,
        updatedByCode,
        updatedByUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(accRef, {
      code,
      storeId: STORE_ID,
      name,
      role,
      passwordHash,
      updatedByCode,
      updatedByUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    writeCachedDirectorySync(nextAccounts);
    return newAccount;
  } catch (err) {
    const fbErr = err as Partial<FirestoreError> & { code?: string };
    if (fbErr?.code === 'unavailable' || fbErr?.code === 'deadline-exceeded') {
      const nextCached = sortManagedAccounts([
        ...readCachedDirectorySync().filter((a) => a.code !== code),
        newAccount,
      ]);
      writeCachedDirectorySync(nextCached);
      await enqueuePendingAccountOp({
        op: 'upsert',
        code,
        name,
        role,
        passwordHash,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      return newAccount;
    }
    throw formatCloudAuthError(err, 'Không thể tạo tài khoản mới trên đám mây.');
  }
}

export async function updateManagedAccount(
  codeRaw: string,
  input: { name?: string; role?: UserRole; password?: string }
): Promise<ManagedAccount> {
  const code = sanitizeCode(codeRaw);
  const nowIso = new Date().toISOString();

  try {
    const dirRef = doc(db, AUTH_DIRECTORY_COLLECTION, STORE_ID);
    const accRef = doc(db, AUTH_ACCOUNTS_COLLECTION, code);
    const [existingDir, accSnap] = await Promise.all([
      readCloudDirectoryDoc(),
      getDoc(accRef),
    ]);

    const baseAccounts = existingDir ? existingDir.accounts : readCachedDirectorySync();
    const existingEntry = baseAccounts.find((a) => a.code === code);
    const cloudAcc = accSnap.exists()
      ? (accSnap.data() as Partial<StoreAuthAccountDoc>)
      : null;

    const nextName = (input.name ?? cloudAcc?.name ?? existingEntry?.name ?? '').trim();
    const nextRole: UserRole =
      input.role ?? cloudAcc?.role ?? existingEntry?.role ?? 'staff';

    if (nextName.length < 2 || nextName.length > 100) {
      throw new Error('Vui lòng nhập họ tên hợp lệ (2–100 ký tự).');
    }

    let nextHash = cloudAcc?.passwordHash;
    if (input.password && input.password.length > 0) {
      if (input.password.length < 4) {
        throw new Error('Mật khẩu mới cần tối thiểu 4 ký tự.');
      }
      nextHash = await hashPasswordPBKDF2(input.password);
    }

    if (!nextHash) {
      throw new Error(
        `Tài khoản ${code} chưa có mật khẩu trên đám mây. Vui lòng nhập mật khẩu mới để đồng bộ.`
      );
    }

    const updatedAccount: ManagedAccount = {
      code,
      name: nextName,
      role: nextRole,
      createdAt: existingEntry?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    const nextAccounts = sortManagedAccounts([
      ...baseAccounts.filter((a) => a.code !== code),
      updatedAccount,
    ]);
    const { updatedByCode, updatedByUid } = getActorIdentity();

    const batch = writeBatch(db);
    if (existingDir) {
      batch.update(dirRef, {
        initialized: true,
        revision: existingDir.revision + 1,
        accounts: nextAccounts,
        updatedByCode,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(dirRef, {
        storeId: STORE_ID,
        initialized: true,
        revision: 1,
        accounts: nextAccounts,
        updatedByCode,
        updatedByUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (accSnap.exists()) {
      batch.update(accRef, {
        name: nextName,
        role: nextRole,
        passwordHash: nextHash,
        updatedByCode,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(accRef, {
        code,
        storeId: STORE_ID,
        name: nextName,
        role: nextRole,
        passwordHash: nextHash,
        updatedByCode,
        updatedByUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    writeCachedDirectorySync(nextAccounts);

    // If Admin updated their own profile name/role, refresh persisted AuthUser profile
    const activeUser = readPersistedUserSync();
    if (activeUser && sanitizeCode(activeUser.code) === code) {
      writePersistedUserSync({ code, name: nextName, role: nextRole });
    }

    return updatedAccount;
  } catch (err) {
    throw formatCloudAuthError(err, `Không thể cập nhật tài khoản ${code}.`);
  }
}

export async function deleteManagedAccount(codeRaw: string): Promise<void> {
  const code = sanitizeCode(codeRaw);
  try {
    const dirRef = doc(db, AUTH_DIRECTORY_COLLECTION, STORE_ID);
    const accRef = doc(db, AUTH_ACCOUNTS_COLLECTION, code);
    const [existingDir, accSnap] = await Promise.all([
      readCloudDirectoryDoc(),
      getDoc(accRef),
    ]);
    const nextAccounts = (existingDir ? existingDir.accounts : readCachedDirectorySync()).filter(
      (a) => a.code !== code
    );
    const { updatedByCode, updatedByUid } = getActorIdentity();

    const batch = writeBatch(db);
    if (accSnap.exists()) {
      batch.delete(accRef);
    }
    if (existingDir) {
      batch.update(dirRef, {
        initialized: nextAccounts.length > 0,
        revision: existingDir.revision + 1,
        accounts: nextAccounts,
        updatedByCode,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    writeCachedDirectorySync(nextAccounts);
  } catch (err) {
    throw formatCloudAuthError(err, `Không thể xóa tài khoản ${code}.`);
  }
}

/**
 * Automatically ensures locally created / active accounts are synced to Cloud Firestore
 * and flushes any offline pending queue entries when connected.
 */
export async function syncLocalAccountsToCloudIfNeeded(
  currentUser: AuthUser | null
): Promise<{ syncedCount: number }> {
  if (!currentUser) return { syncedCount: 0 };
  const res = await syncPendingAccountsToCloud(currentUser);
  return { syncedCount: res.syncedCount };
}

export async function deleteAccountCredentialDocDirect(codeRaw: string): Promise<void> {
  const code = sanitizeCode(codeRaw);
  await deleteDoc(doc(db, AUTH_ACCOUNTS_COLLECTION, code));
}
