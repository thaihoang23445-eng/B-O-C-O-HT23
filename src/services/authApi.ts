import type { AuthUser, ManagedAccount, UserRole } from '../types/auth';

// Session Bearer token lives strictly in JS memory (never written to localStorage/sessionStorage)
let inMemoryToken: string | null = null;

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error('Phản hồi từ máy chủ không hợp lệ.');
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
    'Content-Type': 'application/json',
    ...(extra || {}),
  };
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  return headers;
}

export async function fetchAuthStatus(): Promise<{
  initialized: boolean;
  envAdminConfigured: boolean;
}> {
  const res = await fetch('/api/auth/status', { cache: 'no-store' });
  return parseJsonResponse(res);
}

export async function bootstrapFirstAdmin(input: {
  code: string;
  name: string;
  password: string;
}): Promise<{ token: string; user: AuthUser }> {
  const res = await fetch('/api/auth/bootstrap-admin', {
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
  const res = await fetch('/api/auth/login', {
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
    await fetch('/api/auth/logout', {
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
  const res = await fetch('/api/auth/change-password', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(input),
  });
  await parseJsonResponse<{ ok: boolean }>(res);
}

export async function fetchManagedAccounts(): Promise<ManagedAccount[]> {
  const res = await fetch('/api/auth/users', {
    method: 'GET',
    headers: authHeaders(),
    cache: 'no-store',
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
  const res = await fetch('/api/auth/users', {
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
  const res = await fetch(`/api/auth/users/${encodeURIComponent(code)}`, {
    method: 'PATCH',
    headers: authHeaders(),
    body: JSON.stringify(input),
  });
  const data = await parseJsonResponse<{ user: ManagedAccount }>(res);
  return data.user;
}

export async function deleteManagedAccount(code: string): Promise<void> {
  const res = await fetch(`/api/auth/users/${encodeURIComponent(code)}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  await parseJsonResponse<{ ok: boolean }>(res);
}
