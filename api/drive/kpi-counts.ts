// Vercel Serverless Function mirror of /api/drive/kpi-counts so deployments
// outside Express (e.g. Vercel static + serverless) also count public Google Drive KPI folders
// deterministically without rate-limit partial counts.

type DriveCountMode = 'images' | 'subfolders_with_images';
type SubfolderImageCheck = 'has_image' | 'empty' | 'error';

interface DriveCountResult {
  ok: boolean;
  count: number | null;
}

interface ParsedDriveEntry {
  isFolder: boolean;
  folderId: string | null;
  isImage: boolean;
}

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

const DRIVE_FOLDER_ID_REGEX = /^[a-zA-Z0-9_-]{10,120}$/;
const DRIVE_MAX_BATCH = 40;
const DRIVE_MAX_SUBFOLDERS = 60;
const DRIVE_GLOBAL_CONCURRENCY = 6;
const DRIVE_FETCH_MAX_RETRIES = 3;
const IMAGE_EXT_REGEX = /\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?|avif|jfif)$/i;
const IMAGE_ALT_REGEX =
  /\b(jpeg|jpg|png|gif|webp|heic|heif|bmp|tiff|avif|image|photo)\b|hình\s*ảnh|ảnh/i;
const NON_IMAGE_ALT_REGEX =
  /\b(video|mp4|mov|avi|pdf|document|spreadsheet|presentation|audio|folder|archive|zip)\b/i;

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
    const title = titleMatch ? titleMatch[1].trim() : '';
    const iconTypeMatch = part.match(
      /drive-thirdparty\.googleusercontent\.com\/\d+\/type\/([^"'?]+)/i
    );
    const mime = iconTypeMatch ? iconTypeMatch[1].toLowerCase() : '';
    const thumbAltMatch = part.match(
      /class="flip-entry-thumb"[\s\S]*?<img[^>]*alt="([^"]*)"/i
    );
    const alt = thumbAltMatch ? thumbAltMatch[1].trim() : '';

    const folderUrlMatch =
      href.match(/\/drive\/folders\/([a-zA-Z0-9_-]{10,120})/) ||
      href.match(/\/folderview\?[^"]*id=([a-zA-Z0-9_-]{10,120})/);
    const isFolder = Boolean(folderUrlMatch) || mime.includes('vnd.google-apps.folder');

    if (isFolder) {
      entries.push({
        isFolder: true,
        folderId: folderUrlMatch ? folderUrlMatch[1] : null,
        isImage: false,
      });
      continue;
    }

    const isImageByMime = mime.startsWith('image/');
    const isImageByAlt =
      Boolean(alt) && IMAGE_ALT_REGEX.test(alt) && !NON_IMAGE_ALT_REGEX.test(alt);
    const isImageByExt = IMAGE_EXT_REGEX.test(title);

    entries.push({
      isFolder: false,
      folderId: null,
      isImage: isImageByMime || isImageByAlt || isImageByExt,
    });
  }

  return entries;
}

export default async function handler(req: ServerlessRequest, res: ServerlessResponse) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  let rawRequests: unknown = null;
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
    rawRequests = (body as Record<string, unknown> | null)?.requests;
  } else if (req.method === 'GET') {
    const qParam = Array.isArray(req.query?.requests)
      ? req.query?.requests[0]
      : req.query?.requests;
    if (typeof qParam === 'string' && qParam.length > 0 && qParam.length <= 8192) {
      try {
        rawRequests = JSON.parse(qParam);
      } catch {
        rawRequests = null;
      }
    }
  } else {
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  if (!Array.isArray(rawRequests) || rawRequests.length === 0) {
    res.status(400).json({ error: 'Danh sách thư mục Drive không hợp lệ.' });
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

  const subfolderHasAnyImage = async (
    folderId: string,
    depth = 0
  ): Promise<SubfolderImageCheck> => {
    try {
      const html = await fetchHtmlWithRetry(folderId);
      if (!html) return 'error';
      const entries = parseDriveEmbeddedHtml(html);
      if (entries.some((e) => e.isImage)) return 'has_image';

      if (depth === 0) {
        const nestedIds = entries
          .filter((e) => e.isFolder && e.folderId && DRIVE_FOLDER_ID_REGEX.test(e.folderId))
          .map((e) => e.folderId as string)
          .slice(0, 10);
        let hadNestedError = false;
        for (const nestedId of nestedIds) {
          const nestedRes = await subfolderHasAnyImage(nestedId, 1);
          if (nestedRes === 'has_image') return 'has_image';
          if (nestedRes === 'error') hadNestedError = true;
        }
        if (hadNestedError) return 'error';
      }
      return 'empty';
    } catch {
      return 'error';
    }
  };

  const countDriveFolderKpi = async (
    folderId: string,
    mode: DriveCountMode
  ): Promise<DriveCountResult> => {
    try {
      const html = await fetchHtmlWithRetry(folderId);
      if (!html) return { ok: false, count: null };

      const entries = parseDriveEmbeddedHtml(html);
      if (mode === 'images') {
        return { ok: true, count: entries.filter((e) => e.isImage).length };
      }

      const uniqueSubfolderIds = Array.from(
        new Set(
          entries
            .filter((e) => e.isFolder && e.folderId && DRIVE_FOLDER_ID_REGEX.test(e.folderId))
            .map((e) => e.folderId as string)
        )
      ).slice(0, DRIVE_MAX_SUBFOLDERS);

      if (uniqueSubfolderIds.length === 0) {
        return { ok: true, count: 0 };
      }

      const checks = await Promise.all(
        uniqueSubfolderIds.map((subId) => subfolderHasAnyImage(subId, 0))
      );
      if (checks.some((c) => c === 'error')) {
        return { ok: false, count: null };
      }
      return { ok: true, count: checks.filter((c) => c === 'has_image').length };
    } catch {
      return { ok: false, count: null };
    }
  };

  const uniqueTasks = new Map<string, { folderId: string; mode: DriveCountMode }>();
  for (const item of rawRequests.slice(0, DRIVE_MAX_BATCH)) {
    if (!item || typeof item !== 'object') continue;
    const folderId = String((item as Record<string, unknown>).folderId ?? '').trim();
    const mode = (item as Record<string, unknown>).mode;
    if (
      !DRIVE_FOLDER_ID_REGEX.test(folderId) ||
      (mode !== 'images' && mode !== 'subfolders_with_images')
    ) {
      continue;
    }
    const key = `${folderId}:${mode}`;
    if (!uniqueTasks.has(key)) {
      uniqueTasks.set(key, { folderId, mode });
    }
  }

  const results: Record<string, DriveCountResult> = {};
  await Promise.all(
    Array.from(uniqueTasks.entries()).map(async ([key, task]) => {
      results[key] = await countDriveFolderKpi(task.folderId, task.mode);
    })
  );

  res.status(200).json({
    results,
    checkedAt: new Date().toISOString(),
  });
}
