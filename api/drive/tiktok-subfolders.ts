// Vercel Serverless Function mirror of /api/drive/tiktok-subfolders so deployments
// outside Express (e.g. Vercel static + serverless) can scan public Google Drive
// TikTok order subfolders without returning HTTP 404.

interface ServerlessRequest {
  method?: string;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
}

interface ServerlessResponse {
  setHeader(name: string, value: string): void;
  status(code: number): ServerlessResponse;
  json(payload: unknown): void;
}

interface ParsedDriveEntry {
  isFolder: boolean;
  folderId: string | null;
  title: string;
}

interface DriveSubfolderEntry {
  name: string;
  link: string;
}

interface DriveSubfolderScanResult {
  ok: boolean;
  names: string[];
  entries: DriveSubfolderEntry[];
}

const DRIVE_FOLDER_ID_REGEX = /^[a-zA-Z0-9_-]{10,120}$/;
const DRIVE_GLOBAL_CONCURRENCY = 5;
const DRIVE_FETCH_MAX_RETRIES = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createSemaphore(limit: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  return async function withSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= limit) {
      await new Promise<void>((resolve) => queue.push(resolve));
    }
    active += 1;
    try {
      return await fn();
    } finally {
      active -= 1;
      const next = queue.shift();
      if (next) next();
    }
  };
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .trim();
}

async function fetchPublicDriveFolderHtmlOnce(
  folderId: string
): Promise<{ html: string | null; retryable: boolean }> {
  if (!DRIVE_FOLDER_ID_REGEX.test(folderId)) {
    return { html: null, retryable: false };
  }

  let currentUrl = new URL('https://drive.google.com/embeddedfolderview');
  currentUrl.searchParams.set('id', folderId);

  try {
    for (let hop = 0; hop < 4; hop++) {
      if (currentUrl.protocol !== 'https:' || currentUrl.hostname !== 'drive.google.com') {
        return { html: null, retryable: false };
      }

      const res = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
        },
        signal: AbortSignal.timeout(12000),
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) return { html: null, retryable: true };
        try {
          const nextUrl = new URL(loc, currentUrl);
          if (nextUrl.protocol !== 'https:' || nextUrl.hostname !== 'drive.google.com') {
            return { html: null, retryable: false };
          }
          currentUrl = nextUrl;
          continue;
        } catch {
          return { html: null, retryable: false };
        }
      }

      if (res.status === 429 || res.status >= 500) {
        return { html: null, retryable: true };
      }
      if (!res.ok) {
        return { html: null, retryable: false };
      }

      const html = await res.text();
      if (!html.includes('flip-entries') && !html.includes('flip-empty')) {
        return { html: null, retryable: true };
      }
      return { html, retryable: false };
    }

    return { html: null, retryable: true };
  } catch {
    return { html: null, retryable: true };
  }
}

function parseDriveEmbeddedHtml(html: string): ParsedDriveEntry[] {
  const parts = html.split('<div class="flip-entry"').slice(1);
  const entries: ParsedDriveEntry[] = [];

  for (const part of parts) {
    const hrefMatch = part.match(/href="(https:\/\/drive\.google\.com\/[^"]+)"/);
    const href = hrefMatch ? hrefMatch[1] : '';
    const titleMatch = part.match(/class="flip-entry-title"[^>]*>([^<]+)</);
    const title = titleMatch ? decodeHtmlEntities(titleMatch[1]) : '';
    const iconTypeMatch = part.match(
      /drive-thirdparty\.googleusercontent\.com\/\d+\/type\/([^"'?]+)/i
    );
    const mime = iconTypeMatch ? iconTypeMatch[1].toLowerCase() : '';

    const folderUrlMatch =
      href.match(/\/drive\/folders\/([a-zA-Z0-9_-]{10,120})/) ||
      href.match(/\/folderview\?[^"]*id=([a-zA-Z0-9_-]{10,120})/);
    const isFolder = Boolean(folderUrlMatch) || mime.includes('vnd.google-apps.folder');

    entries.push({
      isFolder,
      folderId: folderUrlMatch ? folderUrlMatch[1] : null,
      title,
    });
  }

  return entries;
}

export default async function handler(req: ServerlessRequest, res: ServerlessResponse) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  let rawFolderIds: unknown = null;
  if (req.method === 'POST') {
    const body =
      typeof req.body === 'string'
        ? (() => {
            try {
              return JSON.parse(req.body);
            } catch {
              return null;
            }
          })()
        : req.body;
    rawFolderIds = (body as Record<string, unknown> | null)?.folderIds;
  } else if (req.method === 'GET') {
    const qIds = Array.isArray(req.query?.folderIds)
      ? req.query?.folderIds[0]
      : req.query?.folderIds;
    if (typeof qIds === 'string' && qIds.length > 0 && qIds.length <= 4096) {
      try {
        rawFolderIds = JSON.parse(qIds);
      } catch {
        rawFolderIds = null;
      }
    }
  } else {
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  if (!Array.isArray(rawFolderIds) || rawFolderIds.length === 0) {
    res.status(400).json({ error: 'Danh sách link thư mục Google Drive không hợp lệ.' });
    return;
  }

  const folderIds = Array.from(
    new Set(
      rawFolderIds
        .slice(0, 15)
        .map((id) => String(id ?? '').trim())
        .filter((id) => DRIVE_FOLDER_ID_REGEX.test(id))
    )
  );

  if (folderIds.length === 0) {
    res.status(400).json({ error: 'Không tìm thấy mã thư mục Google Drive hợp lệ.' });
    return;
  }

  const withSlot = createSemaphore(DRIVE_GLOBAL_CONCURRENCY);

  const fetchHtmlWithRetry = async (folderId: string): Promise<string | null> => {
    for (let attempt = 0; attempt < DRIVE_FETCH_MAX_RETRIES; attempt++) {
      const result = await withSlot(() => fetchPublicDriveFolderHtmlOnce(folderId));
      if (result.html !== null) return result.html;
      if (!result.retryable || attempt === DRIVE_FETCH_MAX_RETRIES - 1) return null;
      const backoffMs = 350 * Math.pow(2, attempt) + Math.floor(Math.random() * 180);
      await sleep(backoffMs);
    }
    return null;
  };

  const listDriveSubfoldersWithDash = async (
    folderId: string
  ): Promise<DriveSubfolderScanResult> => {
    try {
      const html = await fetchHtmlWithRetry(folderId);
      if (!html) {
        return { ok: false, names: [], entries: [] };
      }
      const entries = parseDriveEmbeddedHtml(html);
      const matchedEntries: DriveSubfolderEntry[] = entries
        .filter((entry) => entry.isFolder && entry.title.includes('-'))
        .map((entry) => {
          const cleanName = entry.title.trim();
          const cleanId =
            entry.folderId && DRIVE_FOLDER_ID_REGEX.test(entry.folderId) ? entry.folderId : '';
          return {
            name: cleanName,
            link: cleanId ? `https://drive.google.com/drive/folders/${cleanId}` : '',
          };
        })
        .filter((item) => Boolean(item.name));
      return {
        ok: true,
        names: matchedEntries.map((e) => e.name),
        entries: matchedEntries,
      };
    } catch {
      return { ok: false, names: [], entries: [] };
    }
  };

  const folderResults: Record<string, DriveSubfolderScanResult> = {};
  await Promise.all(
    folderIds.map(async (folderId) => {
      folderResults[folderId] = await listDriveSubfoldersWithDash(folderId);
    })
  );

  const anyOk = folderIds.some((id) => folderResults[id]?.ok);
  const failedFolders = folderIds.filter((id) => !folderResults[id]?.ok);

  if (!anyOk) {
    res.status(502).json({
      error:
        'Không đọc được thư mục Google Drive. Hãy kiểm tra quyền chia sẻ công khai của 5 link Drive.',
      folderResults,
    });
    return;
  }

  const uniqueEntriesMap = new Map<string, DriveSubfolderEntry>();
  for (const id of folderIds) {
    const result = folderResults[id];
    if (!result?.ok) continue;
    for (const item of result.entries) {
      const clean = item.name.trim();
      if (!clean || !clean.includes('-')) continue;
      const key = clean.toLowerCase();
      const existing = uniqueEntriesMap.get(key);
      if (!existing) {
        uniqueEntriesMap.set(key, { name: clean, link: item.link });
      } else if (!existing.link && item.link) {
        uniqueEntriesMap.set(key, { name: existing.name, link: item.link });
      }
    }
  }

  const entries = Array.from(uniqueEntriesMap.values()).sort((a, b) =>
    b.name.localeCompare(a.name, 'vi')
  );
  const names = entries.map((e) => e.name);

  res.status(200).json({
    names,
    entries,
    folderResults,
    partialFailureCount: failedFolders.length,
    scannedAt: new Date().toISOString(),
  });
}
