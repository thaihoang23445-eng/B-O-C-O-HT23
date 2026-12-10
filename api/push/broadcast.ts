import crypto from 'node:crypto';
import * as webpush from 'web-push';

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

function resolveStableVapidKeys(): { publicKey: string; privateKey: string } {
  const envPub = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPriv = (process.env.VAPID_PRIVATE_KEY || '').trim();
  if (envPub && envPriv) {
    return { publicKey: envPub, privateKey: envPriv };
  }

  const runtimeSeed = (
    process.env.VAPID_SEED ||
    process.env.GEMINI_API_KEY ||
    process.env.SESSION_SECRET ||
    ''
  ).trim();

  if (runtimeSeed) {
    for (let attempt = 0; attempt < 16; attempt++) {
      try {
        const privBytes = crypto
          .createHmac('sha256', runtimeSeed)
          .update(`ht23-webpush-vapid-p256-v1:${attempt}`)
          .digest();
        const ecdh = crypto.createECDH('prime256v1');
        ecdh.setPrivateKey(privBytes);
        return {
          publicKey: ecdh.getPublicKey().toString('base64url'),
          privateKey: privBytes.toString('base64url'),
        };
      } catch {
        // retry next counter
      }
    }
  }

  return webpush.generateVAPIDKeys();
}

export default async function handler(
  req: ServerlessRequest,
  res: ServerlessResponse
): Promise<void> {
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

  if (!CODE_REGEX.test(staffCode) || sessionToken.length < 12 || sessionToken.length > 256) {
    res.status(401).json({ error: 'Thiếu thông tin phiên đăng nhập hợp lệ.' });
    return;
  }

  const bodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
    string,
    unknown
  >;
  const id = String(bodyObj.id || '').trim().slice(0, 80) || `act-${Date.now()}`;
  const actorName = String(bodyObj.actorName || staffCode).trim().slice(0, 100) || staffCode;
  const moduleKey = String(bodyObj.module || 'home').trim().slice(0, 32);
  const moduleLabel = String(bodyObj.moduleLabel || 'HT23').trim().slice(0, 60);
  const actionText = String(bodyObj.actionText || '').trim().slice(0, 220);
  const detail = String(bodyObj.detail || '').trim().slice(0, 260);
  const includeSelf = Boolean(bodyObj.includeSelf);
  const rawDelayMs = Number(bodyObj.delayMs);
  const delayMs =
    Number.isFinite(rawDelayMs) && rawDelayMs > 0 ? Math.min(10000, Math.round(rawDelayMs)) : 0;
  const excludeEndpoint = includeSelf
    ? ''
    : typeof bodyObj.excludeEndpoint === 'string'
    ? bodyObj.excludeEndpoint.trim()
    : '';

  if (!actionText) {
    res.status(400).json({ error: 'Thiếu nội dung thông báo.' });
    return;
  }

  const vapidKeys = resolveStableVapidKeys();
  const subject =
    (process.env.VAPID_SUBJECT || '').trim() || 'mailto:ht23-notifications@example.com';
  webpush.setVapidDetails(subject, vapidKeys.publicKey, vapidKeys.privateKey);

  const incomingSubs = Array.isArray(bodyObj.subscriptions)
    ? bodyObj.subscriptions.slice(0, 80)
    : [];

  const targetMap = new Map<string, { endpoint: string; keys: { p256dh: string; auth: string } }>();
  for (const rawSub of incomingSubs) {
    if (!rawSub || typeof rawSub !== 'object') continue;
    const subObj = rawSub as {
      endpoint?: unknown;
      p256dh?: unknown;
      auth?: unknown;
      keys?: { p256dh?: unknown; auth?: unknown };
    };
    const endpoint = typeof subObj.endpoint === 'string' ? subObj.endpoint.trim() : '';
    const p256dh =
      typeof subObj.keys?.p256dh === 'string'
        ? subObj.keys.p256dh.trim()
        : typeof subObj.p256dh === 'string'
        ? subObj.p256dh.trim()
        : '';
    const authKey =
      typeof subObj.keys?.auth === 'string'
        ? subObj.keys.auth.trim()
        : typeof subObj.auth === 'string'
        ? subObj.auth.trim()
        : '';
    if (
      isAllowedPushEndpoint(endpoint) &&
      p256dh.length >= 20 &&
      p256dh.length <= 256 &&
      authKey.length >= 10 &&
      authKey.length <= 128
    ) {
      targetMap.set(endpoint, { endpoint, keys: { p256dh, auth: authKey } });
    }
  }

  const targets = Array.from(targetMap.values()).filter(
    (s) => !excludeEndpoint || s.endpoint !== excludeEndpoint
  );

  if (delayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  const title = `${actorName} (${staffCode})`;
  const body = detail
    ? `[${moduleLabel}] ${actionText} — ${detail}`
    : `[${moduleLabel}] ${actionText}`;
  const payload = JSON.stringify({
    id,
    title,
    body,
    tag: id,
    module: moduleKey,
    url: `/?module=${encodeURIComponent(moduleKey)}`,
    timestamp: Date.now(),
  });

  let delivered = 0;
  let failed = 0;
  const expiredEndpoints: string[] = [];

  await Promise.all(
    targets.map(async (target) => {
      try {
        await webpush.sendNotification(target, payload, { TTL: 86400, urgency: 'high' });
        delivered += 1;
      } catch (err) {
        failed += 1;
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410 || statusCode === 401 || statusCode === 403) {
          expiredEndpoints.push(target.endpoint);
        }
      }
    })
  );

  res.status(200).json({
    ok: true,
    delivered,
    failed,
    totalTargets: targets.length,
    expiredEndpoints,
  });
}
