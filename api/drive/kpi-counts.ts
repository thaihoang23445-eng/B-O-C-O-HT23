// Vercel Serverless Function mirror of /api/drive/kpi-counts so deployments
// outside Express (e.g. Vercel static + serverless) also count public Google Drive KPI folders.

type DriveCountMode = 'images' | 'subfolders_with_images';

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
const DRIVE_CONCURRENCY = 10;
const IMAGE_EXT_REGEX = /\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?|avif|jfif)$/i;
const IMAGE_ALT_REGEX =
  /\b(jpeg|jpg|png|gif|webp|heic|heif|bmp|tiff|avif|image|photo)\b|hình\s*ảnh|ảnh/i;
const NON_IMAGE_ALT_REGEX =
  /\b(video|mp4|mov|avi|pdf|document|spreadsheet|presentation|audio|folder|archive|zip)\b/i;

async function fetchPublicDriveFolderHtml(folderId: string): Promise<string | null> {
  if (!DRIVE_FOLDER_ID_REGEX.test(folderId)) return null;

  let currentUrl = new URL('https://drive.google.com/embeddedfolderview');
  currentUrl.searchParams.set('id', folderId);

  for (let hop = 0; hop < 4; hop++) {
    if (currentUrl.protocol !== 'https:' || currentUrl.hostname !== 'drive.google.com') {
      return null;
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
      if (!loc) return null;
      try {
        const nextUrl = new URL(loc, currentUrl);
        if (nextUrl.protocol !== 'https:' || nextUrl.hostname !== 'drive.google.com') {
          return null;
        }
        currentUrl = nextUrl;
        continue;
      } catch {
        return null;
      }
    }

    if (!res.ok) return null;
    const html = await res.text();
    if (!html.includes('flip-entries') && !html.includes('flip-empty')) {
      return null;
    }
    return html;
  }

  return null;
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

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  async function loop(): Promise<void> {
    while (true) {
      const current = nextIdx;
      nextIdx += 1;
      if (current >= items.length) break;
      results[current] = await worker(items[current]);
    }
  }

  const workers = Array.from(
    { length: Math.min(limit, Math.max(1, items.length)) },
    () => loop()
  );
  await Promise.all(workers);
  return results;
}

async function subfolderHasAnyImage(folderId: string, depth = 0): Promise<boolean> {
  try {
    const html = await fetchPublicDriveFolderHtml(folderId);
    if (!html) return false;
    const entries = parseDriveEmbeddedHtml(html);
    if (entries.some((e) => e.isImage)) return true;

    if (depth === 0) {
      const nestedIds = entries
        .filter((e) => e.isFolder && e.folderId && DRIVE_FOLDER_ID_REGEX.test(e.folderId))
        .map((e) => e.folderId as string)
        .slice(0, 10);
      for (const nestedId of nestedIds) {
        if (await subfolderHasAnyImage(nestedId, 1)) return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

async function countDriveFolderKpi(
  folderId: string,
  mode: DriveCountMode
): Promise<DriveCountResult> {
  try {
    const html = await fetchPublicDriveFolderHtml(folderId);
    if (!html) {
      return { ok: false, count: null };
    }

    const entries = parseDriveEmbeddedHtml(html);
    let count = 0;

    if (mode === 'images') {
      count = entries.filter((e) => e.isImage).length;
    } else {
      const uniqueSubfolderIds = Array.from(
        new Set(
          entries
            .filter((e) => e.isFolder && e.folderId && DRIVE_FOLDER_ID_REGEX.test(e.folderId))
            .map((e) => e.folderId as string)
        )
      ).slice(0, DRIVE_MAX_SUBFOLDERS);

      if (uniqueSubfolderIds.length > 0) {
        const checks = await runWithConcurrency(
          uniqueSubfolderIds,
          DRIVE_CONCURRENCY,
          (subId) => subfolderHasAnyImage(subId, 0)
        );
        count = checks.filter(Boolean).length;
      }
    }

    return { ok: true, count };
  } catch {
    return { ok: false, count: null };
  }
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

  const tasks = Array.from(uniqueTasks.entries());
  const results: Record<string, DriveCountResult> = {};

  await runWithConcurrency(tasks, 10, async ([key, task]) => {
    results[key] = await countDriveFolderKpi(task.folderId, task.mode);
  });

  res.status(200).json({
    results,
    checkedAt: new Date().toISOString(),
  });
}
