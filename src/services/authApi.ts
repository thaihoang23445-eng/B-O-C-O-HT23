import type { AuthUser, ManagedAccount, UserRole } from '../types/auth';

// Session Bearer token lives strictly in JS memory (never written to localStorage/sessionStorage)
let inMemoryToken: string | null = null;

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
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

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const finalUrl = res.url || '';

  if (
    finalUrl.includes('__cookie_check') ||
    finalUrl.includes('accounts.google.com')
  ) {
    throw new AuthConnectionError(
      'Trình duyệt cần xác thực phiên truy cập trước khi kết nối máy chủ.',
      'proxy_cookie',
      res.status
    );
  }

  const text = await res.text();
  const trimmed = text.trim();

  if (
    !contentType.includes('application/json') &&
    (trimmed.startsWith('<!') || trimmed.startsWith('<html'))
  ) {
    throw new AuthConnectionError(
      'Máy chủ xác thực chưa phản hồi JSON. Vui lòng mở bằng trình duyệt Chrome/Safari hoặc tải lại trang.',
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
        'Phản hồi từ máy chủ không hợp lệ.',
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
  return data as T;
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...(extra || {}),
  };
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  return headers;
}

async function fetchAuthEndpoint(
  url: string,
  init?: RequestInit
): Promise<Response> {
  try {
    return await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.headers || {}),
      },
    });
  } catch {
    throw new AuthConnectionError(
      'Không thể kết nối máy chủ xác thực. Vui lòng kiểm tra mạng và thử lại.',
      'network'
    );
  }
}

export async function fetchAuthStatus(retries = 2): Promise<{
  initialized: boolean;
  envAdminConfigured: boolean;
}> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchAuthEndpoint('/api/auth/status', {
        method: 'GET',
      });
      return await parseJsonResponse(res);
    } catch (err) {
      lastError = err;
      // Don't retry if proxy cookie handshake is explicitly required
      if (err instanceof AuthConnectionError && err.kind === 'proxy_cookie') {
        throw err;
      }
      if (attempt < retries) {
        await new Promise((resolve) =>
          window.setTimeout(resolve, 700 * (attempt + 1))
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
  const res = await fetchAuthEndpoint('/api/auth/bootstrap-admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJsonResponse<{ token: string; user: AuthUser }>(res);
  setAuthToken(data.token);
  return data;
}

export async function loginWithStaffCode(input: {
  code: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  const res = await fetchAuthEndpoint('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJsonResponse<{ token: string; user: AuthUser }>(res);
  setAuthToken(data.token);
  return data;
}

export async function logoutSession(): Promise<void> {
  if (!inMemoryToken) return;
  try {
    await fetchAuthEndpoint('/api/auth/logout', {
      method: 'POST',
      headers: authHeaders(),
    });
  } catch {
    // ignore network failure on logout
  } finally {
    setAuthToken(null);
  }
}

export async function changeOwnPassword(input: {
  currentPassword: string;
  newPassword: string;
}): Promise<void> {
  const res = await fetchAuthEndpoint('/api/auth/change-password', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(input),
  });
  await parseJsonResponse<{ ok: boolean }>(res);
}

export async function fetchManagedAccounts(): Promise<ManagedAccount[]> {
  const res = await fetchAuthEndpoint('/api/auth/users', {
    method: 'GET',
    headers: authHeaders(),
  });
  const data = await parseJsonResponse<{ users: ManagedAccount[] }>(res);
  return data.users || [];
}

export async function createManagedAccount(input: {
  code: string;
  name: string;
  role: UserRole;
  password: string;
}): Promise<ManagedAccount> {
  const res = await fetchAuthEndpoint('/api/auth/users', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(input),
  });
  const data = await parseJsonResponse<{ user: ManagedAccount }>(res);
  return data.user;
}

export async function updateManagedAccount(
  code: string,
  input: { name?: string; role?: UserRole; password?: string }
): Promise<ManagedAccount> {
  const res = await fetchAuthEndpoint(`/api/auth/users/${encodeURIComponent(code)}`, {
    method: 'PATCH',
    headers: authHeaders(),
    body: JSON.stringify(input),
  });
  const data = await parseJsonResponse<{ user: ManagedAccount }>(res);
  return data.user;
}

export async function deleteManagedAccount(code: string): Promise<void> {
  const res = await fetchAuthEndpoint(`/api/auth/users/${encodeURIComponent(code)}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  await parseJsonResponse<{ ok: boolean }>(res);
}
