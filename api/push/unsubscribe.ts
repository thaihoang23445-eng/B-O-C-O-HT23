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

  res.status(200).json({ ok: true });
}
