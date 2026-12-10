import crypto from 'node:crypto';
import * as webpush from 'web-push';

interface ServerlessRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
}

interface ServerlessResponse {
  setHeader(name: string, value: string): void;
  status(code: number): ServerlessResponse;
  json(payload: unknown): void;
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

export default function handler(req: ServerlessRequest, res: ServerlessResponse): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const keys = resolveStableVapidKeys();
  res.status(200).json({
    enabled: true,
    persistentKeys: keys.persistent,
    publicKey: keys.publicKey,
  });
}
