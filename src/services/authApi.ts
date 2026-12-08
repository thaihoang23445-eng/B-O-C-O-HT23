import type { AuthUser, ManagedAccount, UserRole } from '../types/auth';

export const AUTH_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbypko2WKEuawMVzSkSiZy9d2CDrNc6Eq_iUbmfOGxo0NcZESDef9tTG2ZTSuZLD3GJT/exec';

// Session token kept in memory and IndexedDB; only non-sensitive user profile is mirrored in localStorage for instant permanent hydration
let inMemoryToken: string | null = null;

const AUTH_DB_NAME = 'ht23_auth_session_db';
const AUTH_STORE_NAME = 'sessions';
const AUTH_SESSION_KEY = 'current';
const AUTH_USER_STORAGE_KEY = 'ht23_persisted_auth_user_v1';

interface PersistedAuthSession {
  token: string;
  user: AuthUser;
  savedAt: number;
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

function requestPersistentBrowserStorage(): void {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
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
        code: parsed.code,
        name: parsed.name,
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
      code: user.code,
      name: user.name,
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

function openAuthDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(AUTH_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(AUTH_STORE_NAME)) {
          db.createObjectStore(AUTH_STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function savePersistedSession(token: string, user: AuthUser): Promise<void> {
  writePersistedUserSync(user);
  requestPersistentBrowserStorage();

  const db = await openAuthDb();
  if (!db) return;
  const record: PersistedAuthSession = {
    token,
    user: { code: user.code, name: user.name, role: user.role },
    savedAt: Date.now(),
  };
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(AUTH_STORE_NAME, 'readwrite');
      tx.objectStore(AUTH_STORE_NAME).put(record, AUTH_SESSION_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function readPersistedSession(): Promise<PersistedAuthSession | null> {
  const db = await openAuthDb();
  if (!db) return null;
  return new Promise<PersistedAuthSession | null>((resolve) => {
    try {
      const tx = db.transaction(AUTH_STORE_NAME, 'readonly');
      const req = tx.objectStore(AUTH_STORE_NAME).get(AUTH_SESSION_KEY);
      req.onsuccess = () => {
        const val = req.result as Partial<PersistedAuthSession> | undefined;
        db.close();
        if (val && typeof val.token === 'string' && val.token.length > 0 && isValidAuthUser(val.user)) {
          resolve({
            token: val.token,
            user: {
              code: val.user.code,
              name: val.user.name,
              role: val.user.role,
            },
            savedAt: typeof val.savedAt === 'number' ? val.savedAt : Date.now(),
          });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function clearPersistedSession(): Promise<void> {
  clearPersistedUserSync();
  const db = await openAuthDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(AUTH_STORE_NAME, 'readwrite');
      tx.objectStore(AUTH_STORE_NAME).delete(AUTH_SESSION_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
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
    requestPersistentBrowserStorage();
    return fallbackUser;
  }

  return null;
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

async function parseAuthJsonResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  const trimmed = text.trim();

  if (trimmed.startsWith('<!') || trimmed.startsWith('<html')) {
    throw new AuthConnectionError(
      'Máy chủ xác thực Google Apps Script trả về trang HTML thay vì JSON. Hãy kiểm tra quyền triển khai "Ai có quyền truy cập: Bất kỳ ai".',
      'html_fallback',
      res.status
    );
  }

  let data: Record<string, unknown> = {};
  if (trimmed) {
    try {
      data = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      throw new AuthConnectionError(
        'Phản hồi từ máy chủ xác thực không hợp lệ.',
        'http',
        res.status
      );
    }
  }

  if (!res.ok) {
    throw new Error(
      typeof data.error === 'string' && data.error
        ? data.error
        : `Yêu cầu thất bại (HTTP ${res.status}).`
    );
  }

  if (typeof data.error === 'string' && data.error) {
    throw new Error(data.error);
  }

  return data as T;
}

async function postAuthAction<T>(
  payload: Record<string, unknown>
): Promise<T> {
  let res: Response;
  try {
    // Use text/plain to avoid CORS preflight with Google Apps Script Web Apps (works on all iOS/Android/Desktop browsers)
    res = await fetch(AUTH_APPS_SCRIPT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
      cache: 'no-store',
      body: JSON.stringify(payload),
    });
  } catch {
    throw new AuthConnectionError(
      'Không thể kết nối máy chủ xác thực. Vui lòng kiểm tra kết nối mạng và thử lại.',
      'network'
    );
  }

  return parseAuthJsonResponse<T>(res);
}

export async function fetchAuthStatus(retries = 2): Promise<{
  initialized: boolean;
  envAdminConfigured: boolean;
}> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(`${AUTH_APPS_SCRIPT_URL}?action=status&_t=${Date.now()}`, {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store',
      });
      return await parseAuthJsonResponse<{
        initialized: boolean;
        envAdminConfigured: boolean;
      }>(res);
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((resolve) =>
          window.setTimeout(resolve, 600 * (attempt + 1))
        );
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new AuthConnectionError('Không thể kết nối máy chủ xác thực.', 'network');
}

export async function bootstrapFirstAdmin(input: {
  code: string;
  name: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  const data = await postAuthAction<{ token: string; user: AuthUser }>({
    action: 'bootstrap_admin',
    code: input.code,
    name: input.name,
    password: input.password,
  });
  setAuthToken(data.token);
  await savePersistedSession(data.token, data.user);
  return data;
}

export async function loginWithStaffCode(input: {
  code: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  const data = await postAuthAction<{ token: string; user: AuthUser }>({
    action: 'login',
    code: input.code,
    password: input.password,
  });
  setAuthToken(data.token);
  await savePersistedSession(data.token, data.user);
  return data;
}

export async function logoutSession(): Promise<void> {
  setAuthToken(null);
  await clearPersistedSession();
}

export async function changeOwnPassword(input: {
  currentPassword: string;
  newPassword: string;
}): Promise<void> {
  if (!inMemoryToken) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  await postAuthAction<{ ok: boolean }>({
    action: 'change_password',
    token: inMemoryToken,
    currentPassword: input.currentPassword,
    newPassword: input.newPassword,
  });
}

export async function fetchManagedAccounts(): Promise<ManagedAccount[]> {
  if (!inMemoryToken) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  const data = await postAuthAction<{ users: ManagedAccount[] }>({
    action: 'list_users',
    token: inMemoryToken,
  });
  return data.users || [];
}

export async function createManagedAccount(input: {
  code: string;
  name: string;
  role: UserRole;
  password: string;
}): Promise<ManagedAccount> {
  if (!inMemoryToken) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  const data = await postAuthAction<{ user: ManagedAccount }>({
    action: 'create_user',
    token: inMemoryToken,
    code: input.code,
    name: input.name,
    role: input.role,
    password: input.password,
  });
  return data.user;
}

export async function updateManagedAccount(
  code: string,
  input: { name?: string; role?: UserRole; password?: string }
): Promise<ManagedAccount> {
  if (!inMemoryToken) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  const data = await postAuthAction<{ user: ManagedAccount }>({
    action: 'update_user',
    token: inMemoryToken,
    targetCode: code,
    name: input.name,
    role: input.role,
    password: input.password,
  });
  return data.user;
}

export async function deleteManagedAccount(code: string): Promise<void> {
  if (!inMemoryToken) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  await postAuthAction<{ ok: boolean }>({
    action: 'delete_user',
    token: inMemoryToken,
    targetCode: code,
  });
}
