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
  'push.apple.com',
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

function resolveStableVapidKeys(): {
  publicKey: string;
  privateKey: string;
  persistent: boolean;
} {
  const envPub = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPriv = (process.env.VAPID_PRIVATE_KEY || '').trim();
  if (envPub && envPriv) {
    return { publicKey: envPub, privateKey: envPriv, persistent: true };
  }

  const runtimeSeed = (
    process.env.VAPID_SEED ||
    process.env.GEMINI_API_KEY ||
    process.env.SESSION_SECRET ||
    process.env.VERCEL_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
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
          persistent: true,
        };
      } catch {
        // retry next counter
      }
    }
  }

  const generated = webpush.generateVAPIDKeys();
  return { ...generated, persistent: false };
}

function resolveVapidSubject(): string {
  const rawEnv = (process.env.VAPID_SUBJECT || '').trim();
  if (
    rawEnv &&
    (rawEnv.startsWith('https://') || rawEnv.startsWith('mailto:')) &&
    !rawEnv.includes('example.com') &&
    !rawEnv.includes('localhost')
  ) {
    return rawEnv;
  }
  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (appUrl.startsWith('https://') && !appUrl.includes('localhost')) {
    return appUrl;
  }
  const vercelHost = (
    process.env.VERCEL_PROJECT_PRODUCTION_URL ||
    process.env.VERCEL_URL ||
    ''
  )
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  if (vercelHost && !vercelHost.includes('localhost')) {
    return `https://${vercelHost}`;
  }
  return 'https://supple-vista-l8spf.web.app';
}

function extractPushErrorReason(err: unknown): { statusCode: number; reason: string } {
  const obj = err as { statusCode?: unknown; body?: unknown; message?: unknown } | null;
  const statusCode = typeof obj?.statusCode === 'number' ? obj.statusCode : 0;
  let reason = '';
  if (typeof obj?.body === 'string' && obj.body.trim()) {
    try {
      const parsed = JSON.parse(obj.body) as { reason?: unknown; message?: unknown };
      if (typeof parsed.reason === 'string') reason = parsed.reason;
      else if (typeof parsed.message === 'string') reason = parsed.message;
      else reason = obj.body.trim();
    } catch {
      reason = obj.body.trim();
    }
  } else if (typeof obj?.message === 'string') {
    reason = obj.message.trim();
  }
  return { statusCode, reason: reason.slice(0, 120) };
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

  if (!CODE_REGEX.test(staffCode) || sessionToken.length < 12 || sessionToken.length > 1024) {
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

  // Suppress push broadcasts for muted modules (CSKH, Kiểm kê) and Admin actions (except explicit Admin test push)
  if (!includeSelf) {
    const isMutedModule = moduleKey === 'customer_care' || moduleKey === 'inventory';
    let tokenRole = '';
    const dotIdx = sessionToken.indexOf('.');
    if (dotIdx > 0) {
      try {
        const parsed = JSON.parse(
          Buffer.from(sessionToken.slice(0, dotIdx), 'base64url').toString('utf8')
        ) as { role?: unknown };
        if (typeof parsed?.role === 'string') tokenRole = parsed.role;
      } catch {
        // ignore non-JWT session token
      }
    }
    const isAdminActor = tokenRole === 'admin' || staffCode === 'ADMIN';
    if (isMutedModule || isAdminActor) {
      res.status(200).json({
        ok: true,
        delivered: 0,
        failed: 0,
        skipped: true,
        persistentKeys: vapidKeys.persistent,
        expiredEndpoints: [],
        failureDetails: [],
      });
      return;
    }
  }

  const subject = resolveVapidSubject();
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
  const failureDetails: Array<{ statusCode: number; reason: string }> = [];

  await Promise.all(
    targets.map(async (target) => {
      try {
        await webpush.sendNotification(target, payload, { TTL: 86400, urgency: 'high' });
        delivered += 1;
      } catch (err) {
        failed += 1;
        const info = extractPushErrorReason(err);
        if (failureDetails.length < 3) {
          failureDetails.push(info);
        }
        if (info.statusCode === 404 || info.statusCode === 410) {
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
    persistentKeys: vapidKeys.persistent,
    expiredEndpoints,
    failureDetails,
  });
}
