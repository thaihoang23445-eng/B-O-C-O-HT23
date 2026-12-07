import type { AuthUser, ManagedAccount, UserRole } from '../types/auth';

export const AUTH_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbypko2WKEuawMVzSkSiZy9d2CDrNc6Eq_iUbmfOGxo0NcZESDef9tTG2ZTSuZLD3GJT/exec';

// Session token kept in memory for fast access and persisted in IndexedDB (never localStorage/sessionStorage)
let inMemoryToken: string | null = null;

const AUTH_DB_NAME = 'ht23_auth_session_db';
const AUTH_STORE_NAME = 'sessions';
const AUTH_SESSION_KEY = 'current';
const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60 * 1000;

interface PersistedAuthSession {
  token: string;
  user: AuthUser;
  expiresAt: number;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  try {
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const decoded = atob(padded);
    const parsed = JSON.parse(decoded);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function extractTokenExpiryMs(token: string): number | null {
  const parts = token.split('.');
  const candidateSegments =
    parts.length === 3 ? [parts[1], parts[0]] : parts.length === 2 ? [parts[0], parts[1]] : [];

  for (const seg of candidateSegments) {
    const payload = decodeBase64UrlJson(seg);
    if (payload && typeof payload.exp === 'number' && Number.isFinite(payload.exp)) {
      return payload.exp > 1e12 ? payload.exp : payload.exp * 1000;
    }
  }
  return null;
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
  const db = await openAuthDb();
  if (!db) return;
  const tokenExp = extractTokenExpiryMs(token);
  const record: PersistedAuthSession = {
    token,
    user,
    expiresAt: tokenExp ?? Date.now() + DEFAULT_SESSION_TTL_MS,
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
        const val = req.result as PersistedAuthSession | undefined;
        db.close();
        if (
          val &&
          typeof val.token === 'string' &&
          val.token.length > 0 &&
          val.user &&
          typeof val.user.code === 'string' &&
          typeof val.user.name === 'string' &&
          (val.user.role === 'admin' || val.user.role === 'staff')
        ) {
          resolve(val);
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
  if (!saved) return null;

  const tokenExp = extractTokenExpiryMs(saved.token);
  const effectiveExp = tokenExp ?? saved.expiresAt;
  if (effectiveExp <= Date.now() + 15_000) {
    inMemoryToken = null;
    await clearPersistedSession();
    return null;
  }

  inMemoryToken = saved.token;
  return saved.user;
}

export async function verifyCurrentSessionWithServer(): Promise<'valid' | 'invalid' | 'offline'> {
  if (!inMemoryToken) return 'invalid';
  try {
    await postAuthAction<{ users: ManagedAccount[] }>({
      action: 'list_users',
      token: inMemoryToken,
    });
    return 'valid';
  } catch (err) {
    if (err instanceof AuthConnectionError) {
      return 'offline';
    }
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    // For staff users, list_users passes server token validation (requireUser_) and then rejects with admin-only message
    if (msg.includes('quản lý') || msg.includes('admin')) {
      return 'valid';
    }
    if (
      msg.includes('hết hạn') ||
      msg.includes('không hợp lệ') ||
      msg.includes('không còn tồn tại') ||
      msg.includes('đăng nhập lại') ||
      msg.includes('thiếu token') ||
      msg.includes('token')
    ) {
      await logoutSession();
      return 'invalid';
    }
    return 'offline';
  }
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
