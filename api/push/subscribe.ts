interface ServerlessRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

interface ServerlessResponse {
  setHeader(name: string, value: string): void;
  status(code: number): ServerlessResponse;
  json(payload: unknown): void;
}

const CODE_REGEX = /^[A-Z0-9_-]{1,32}$/;
const ALLOWED_PUSH_HOST_SUFFIXES = [
  'fcm.googleapis.com',
  '.googleapis.com',
  '.push.apple.com',
  '.push.services.mozilla.com',
  '.notify.windows.com',
  '.push.samsungosp.com',
  '.push.opera.com',
  '.webpush.brave.com',
];

function isAllowedPushEndpoint(rawEndpoint: string): boolean {
  if (!rawEndpoint || rawEndpoint.length > 2048) return false;
  try {
    const parsed = new URL(rawEndpoint);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_PUSH_HOST_SUFFIXES.some(
      (suffix) => (suffix.startsWith('.') && host.endsWith(suffix)) || host === suffix
    );
  } catch {
    return false;
  }
}

export default function handler(req: ServerlessRequest, res: ServerlessResponse): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const headers = req.headers || {};
  const rawStaffCode = headers['x-ht23-staff-code'];
  const rawSession = headers['x-ht23-session'];
  const staffCode = String(Array.isArray(rawStaffCode) ? rawStaffCode[0] : rawStaffCode || '')
    .trim()
    .toUpperCase();
  const sessionToken = String(Array.isArray(rawSession) ? rawSession[0] : rawSession || '').trim();

  if (!CODE_REGEX.test(staffCode) || sessionToken.length < 12 || sessionToken.length > 1024) {
    res.status(401).json({ error: 'Thiếu thông tin phiên đăng nhập hợp lệ.' });
    return;
  }

  const bodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as {
    subscription?: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  };
  const endpoint =
    typeof bodyObj.subscription?.endpoint === 'string' ? bodyObj.subscription.endpoint.trim() : '';
  const p256dh =
    typeof bodyObj.subscription?.keys?.p256dh === 'string'
      ? bodyObj.subscription.keys.p256dh.trim()
      : '';
  const authKey =
    typeof bodyObj.subscription?.keys?.auth === 'string'
      ? bodyObj.subscription.keys.auth.trim()
      : '';

  if (
    !isAllowedPushEndpoint(endpoint) ||
    p256dh.length < 20 ||
    p256dh.length > 256 ||
    authKey.length < 10 ||
    authKey.length > 128
  ) {
    res.status(400).json({ error: 'Thông tin đăng ký thông báo đẩy không hợp lệ.' });
    return;
  }

  // Persistent subscription storage lives in Firestore `/store_push_subscriptions/ht23`.
  res.status(200).json({ ok: true, persistentStorage: 'firestore' });
}
