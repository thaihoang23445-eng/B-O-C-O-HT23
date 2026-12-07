import type { AuthUser, ManagedAccount, UserRole } from '../types/auth';

export const AUTH_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbypko2WKEuawMVzSkSiZy9d2CDrNc6Eq_iUbmfOGxo0NcZESDef9tTG2ZTSuZLD3GJT/exec';

// Session token lives strictly in JS memory (never written to localStorage/sessionStorage)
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
  return data;
}

export async function logoutSession(): Promise<void> {
  setAuthToken(null);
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
