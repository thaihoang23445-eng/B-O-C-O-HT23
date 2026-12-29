import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import * as webpush from 'web-push';
import * as XLSX from 'xlsx';
import { analyzeSummaryReportWithGemini } from './api/ai/analyze-summary.ts';
import { getGoldRefreshSlotKeyVN, getHuyThanhGoldPrices } from './api/gold-price.ts';

type UserRole = 'admin' | 'staff';

interface StoredUser {
  code: string;
  name: string;
  role: UserRole;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

interface AuthStoreData {
  users: StoredUser[];
}

interface SessionPayload {
  code: string;
  name: string;
  role: UserRole;
  jti: string;
  iat: number;
  exp: number;
}

interface AuthenticatedRequest extends Request {
  user?: SessionPayload;
}

function resolvePort(): number {
  const portFlagIdx = process.argv.indexOf('--port');
  if (portFlagIdx !== -1 && process.argv[portFlagIdx + 1]) {
    const cliPort = Number(process.argv[portFlagIdx + 1]);
    if (Number.isInteger(cliPort) && cliPort > 0 && cliPort < 65536) {
      return cliPort;
    }
  }
  const envPort = Number(process.env.PORT || 3000);
  return Number.isInteger(envPort) && envPort > 0 && envPort < 65536 ? envPort : 3000;
}

const PORT = resolvePort();
const IS_PROD = process.env.NODE_ENV === 'production';

// Ephemeral fallback signing key when SESSION_SECRET is not provided in env
const SESSION_SECRET =
  (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours

// Strict path confinement inside workspace .data directory
const DATA_DIR = path.resolve(process.cwd(), '.data');
const AUTH_STORE_FILE = path.resolve(DATA_DIR, 'auth-users.json');
if (!AUTH_STORE_FILE.startsWith(DATA_DIR + path.sep)) {
  throw new Error('Invalid auth storage path configuration.');
}

// In-memory revoked token IDs and login rate limiter
const revokedTokenIds = new Map<string, number>();
const failedLoginAttempts = new Map<string, { count: number; resetAt: number }>();
const driveRateLimits = new Map<string, { count: number; resetAt: number }>();

type DriveCountMode = 'images' | 'subfolders_with_images' | 'has_any_image';
interface DriveCountResult {
  ok: boolean;
  count: number | null;
}
const driveCountCache = new Map<string, { result: DriveCountResult; expiresAt: number }>();

const CODE_REGEX = /^[A-Z0-9_-]{2,24}$/;
const DRIVE_FOLDER_ID_REGEX = /^[a-zA-Z0-9_-]{10,120}$/;
const DRIVE_CACHE_TTL_MS = 60 * 1000;
const DRIVE_MAX_BATCH = 40;
const DRIVE_MAX_SUBFOLDERS = 60;
const DRIVE_GLOBAL_CONCURRENCY = 6;
const DRIVE_FETCH_MAX_RETRIES = 3;
const IMAGE_EXT_REGEX = /\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?|avif|jfif)$/i;
const IMAGE_ALT_REGEX = /\b(jpeg|jpg|png|gif|webp|heic|heif|bmp|tiff|avif|image|photo)\b|hình\s*ảnh|ảnh/i;
const NON_IMAGE_ALT_REGEX = /\b(video|mp4|mov|avi|pdf|document|spreadsheet|presentation|audio|folder|archive|zip)\b/i;

// Global semaphore across all Google Drive requests to avoid burst rate-limiting (HTTP 429/503)
let driveInFlightCount = 0;
const driveWaitQueue: Array<() => void> = [];
const driveCountInFlight = new Map<string, Promise<DriveCountResult>>();

async function withDriveSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (driveInFlightCount >= DRIVE_GLOBAL_CONCURRENCY) {
    await new Promise<void>((resolve) => driveWaitQueue.push(resolve));
  }
  driveInFlightCount += 1;
  try {
    return await fn();
  } finally {
    driveInFlightCount -= 1;
    const next = driveWaitQueue.shift();
    if (next) next();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeCode(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase();
}

function normalizeName(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFC')
    .trim()
    .slice(0, 80);
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function getEnvAdminConfig(): { code: string; name: string; password: string } | null {
  const password = (process.env.ADMIN_PASSWORD || '').trim();
  if (!password) return null;
  const code = normalizeCode(process.env.ADMIN_CODE || 'ADMIN') || 'ADMIN';
  const name = normalizeName(process.env.ADMIN_NAME || 'Quản lý cửa hàng') || 'Quản lý cửa hàng';
  return { code, name, password };
}

function readAuthStore(): AuthStoreData {
  try {
    if (!fs.existsSync(AUTH_STORE_FILE)) {
      return { users: [] };
    }
    const raw = fs.readFileSync(AUTH_STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AuthStoreData>;
    if (!parsed || !Array.isArray(parsed.users)) {
      return { users: [] };
    }
    return {
      users: parsed.users.filter(
        (u): u is StoredUser =>
          Boolean(u) &&
          typeof u.code === 'string' &&
          typeof u.name === 'string' &&
          (u.role === 'admin' || u.role === 'staff') &&
          typeof u.passwordHash === 'string'
      ),
    };
  } catch {
    return { users: [] };
  }
}

function writeAuthStore(data: AuthStoreData): void {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const tmpFile = path.resolve(DATA_DIR, `auth-users.${process.pid}.tmp`);
  if (!tmpFile.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid temporary storage path.');
  }
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
  fs.renameSync(tmpFile, AUTH_STORE_FILE);
}

function hasAnyAdminConfigured(): boolean {
  if (getEnvAdminConfig()) return true;
  const store = readAuthStore();
  return store.users.some((u) => u.role === 'admin');
}

function signToken(payload: Omit<SessionPayload, 'jti' | 'iat' | 'exp'>): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: SessionPayload = {
    ...payload,
    jti: crypto.randomBytes(16).toString('hex'),
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

function verifyToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as SessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!parsed || typeof parsed.code !== 'string' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (parsed.exp <= now) return null;
    if (revokedTokenIds.has(parsed.jti)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function pruneSecurityMaps(): void {
  const nowSec = Math.floor(Date.now() / 1000);
  for (const [jti, exp] of revokedTokenIds.entries()) {
    if (exp <= nowSec) revokedTokenIds.delete(jti);
  }
  const nowMs = Date.now();
  for (const [ip, rec] of failedLoginAttempts.entries()) {
    if (rec.resetAt <= nowMs) failedLoginAttempts.delete(ip);
  }
  for (const [ip, rec] of driveRateLimits.entries()) {
    if (rec.resetAt <= nowMs) driveRateLimits.delete(ip);
  }
  for (const [key, entry] of driveCountCache.entries()) {
    if (entry.expiresAt <= nowMs) driveCountCache.delete(key);
  }
}

interface ParsedDriveEntry {
  isFolder: boolean;
  folderId: string | null;
  title: string;
  isImage: boolean;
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

async function fetchPublicDriveFolderHtml(folderId: string): Promise<string | null> {
  for (let attempt = 0; attempt < DRIVE_FETCH_MAX_RETRIES; attempt++) {
    const res = await withDriveSlot(() => fetchPublicDriveFolderHtmlOnce(folderId));
    if (res.html !== null) {
      return res.html;
    }
    if (!res.retryable || attempt === DRIVE_FETCH_MAX_RETRIES - 1) {
      return null;
    }
    const backoffMs = 350 * Math.pow(2, attempt) + Math.floor(Math.random() * 180);
    await sleep(backoffMs);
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
    const title = titleMatch ? decodeHtmlEntities(titleMatch[1]) : '';
    const iconTypeMatch = part.match(
      /drive-thirdparty\.googleusercontent\.com\/\d+\/type\/([^"'?]+)/i
    );
    const mime = iconTypeMatch ? iconTypeMatch[1].toLowerCase() : '';
    const thumbAltMatch = part.match(/class="flip-entry-thumb"[\s\S]*?<img[^>]*alt="([^"]*)"/i);
    const alt = thumbAltMatch ? thumbAltMatch[1].trim() : '';

    const folderUrlMatch =
      href.match(/\/drive\/folders\/([a-zA-Z0-9_-]{10,120})/) ||
      href.match(/\/folderview\?[^"]*id=([a-zA-Z0-9_-]{10,120})/);
    const isFolder =
      Boolean(folderUrlMatch) || mime.includes('vnd.google-apps.folder');

    if (isFolder) {
      entries.push({
        isFolder: true,
        folderId: folderUrlMatch ? folderUrlMatch[1] : null,
        title,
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
      title,
      isImage: isImageByMime || isImageByAlt || isImageByExt,
    });
  }

  return entries;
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

async function listDriveSubfoldersWithDash(folderId: string): Promise<DriveSubfolderScanResult> {
  try {
    const html = await fetchPublicDriveFolderHtml(folderId);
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

type SubfolderImageCheck = 'has_image' | 'empty' | 'error';

async function subfolderHasAnyImage(
  folderId: string,
  depth = 0
): Promise<SubfolderImageCheck> {
  try {
    const html = await fetchPublicDriveFolderHtml(folderId);
    if (!html) return 'error';
    const entries = parseDriveEmbeddedHtml(html);
    if (entries.some((e) => e.isImage)) return 'has_image';

    // Allow 1 nested subfolder level in case images are placed inside an inner folder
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
}

async function countDriveFolderKpiUncached(
  folderId: string,
  mode: DriveCountMode
): Promise<DriveCountResult> {
  try {
    if (mode === 'has_any_image') {
      const check = await subfolderHasAnyImage(folderId, 0);
      if (check === 'error') {
        return { ok: false, count: null };
      }
      return { ok: true, count: check === 'has_image' ? 1 : 0 };
    }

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
        const checks = await Promise.all(
          uniqueSubfolderIds.map((subId) => subfolderHasAnyImage(subId, 0))
        );
        // Never return a partial/corrupted count if any subfolder failed to load
        if (checks.some((c) => c === 'error')) {
          return { ok: false, count: null };
        }
        count = checks.filter((c) => c === 'has_image').length;
      }
    }

    return { ok: true, count };
  } catch {
    return { ok: false, count: null };
  }
}

async function countDriveFolderKpi(
  folderId: string,
  mode: DriveCountMode,
  forceRefresh: boolean
): Promise<DriveCountResult> {
  const cacheKey = `${folderId}:${mode}`;
  const now = Date.now();
  if (!forceRefresh) {
    const cached = driveCountCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.result;
    }
  }

  // Coalesce concurrent requests for the exact same folderId+mode
  const inFlight = driveCountInFlight.get(cacheKey);
  if (inFlight) {
    return inFlight;
  }

  const promise = (async () => {
    const result = await countDriveFolderKpiUncached(folderId, mode);
    if (result.ok) {
      if (driveCountCache.size > 500) {
        driveCountCache.clear();
      }
      driveCountCache.set(cacheKey, {
        result,
        expiresAt: Date.now() + DRIVE_CACHE_TTL_MS,
      });
    }
    return result;
  })();

  driveCountInFlight.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    driveCountInFlight.delete(cacheKey);
  }
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Vui lòng đăng nhập để tiếp tục.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  const session = verifyToken(token);
  if (!session) {
    res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' });
    return;
  }

  // Re-verify active role from store or env admin on every request so role changes take effect immediately
  const envAdmin = getEnvAdminConfig();
  if (envAdmin && session.code === envAdmin.code) {
    req.user = { ...session, name: envAdmin.name, role: 'admin' };
    next();
    return;
  }

  const store = readAuthStore();
  const dbUser = store.users.find((u) => u.code === session.code);
  if (!dbUser) {
    res.status(401).json({ error: 'Tài khoản không còn tồn tại hoặc đã bị thu hồi.' });
    return;
  }

  req.user = { ...session, name: dbUser.name, role: dbUser.role };
  next();
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'admin') {
    res.status(403).json({ error: 'Chức năng này chỉ dành cho Quản lý (Admin).' });
    return;
  }
  next();
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });
  app.use(express.json({ limit: '64kb' }));

  // Prevent browser/proxy/SW caching of auth endpoints and service worker script
  app.use('/api/auth', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });
  app.use('/api/push', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });
  app.use('/sw.js', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    next();
  });

  // Public auth status (no sensitive info exposed)
  app.get('/api/auth/status', (_req, res) => {
    const envAdmin = getEnvAdminConfig();
    res.json({
      initialized: hasAnyAdminConfigured(),
      envAdminConfigured: Boolean(envAdmin),
    });
  });

  // First-run one-time Admin claim when no ADMIN_PASSWORD env and no admin user exist yet
  app.post('/api/auth/bootstrap-admin', (req, res) => {
    if (hasAnyAdminConfigured()) {
      res.status(409).json({
        error: 'Hệ thống đã có tài khoản Quản lý. Vui lòng đăng nhập.',
      });
      return;
    }

    const code = normalizeCode(req.body?.code);
    const name = normalizeName(req.body?.name);
    const password = String(req.body?.password ?? '');

    if (!CODE_REGEX.test(code)) {
      res.status(400).json({
        error: 'Mã NV quản lý phải gồm 2–24 ký tự chữ/số không dấu (vd: ADMIN hoặc HTJ1231).',
      });
      return;
    }
    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Vui lòng nhập họ tên Quản lý.' });
      return;
    }
    if (password.length < 4 || password.length > 128) {
      res.status(400).json({ error: 'Mật khẩu phải có từ 4 đến 128 ký tự.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const store = readAuthStore();
    if (store.users.some((u) => u.role === 'admin')) {
      res.status(409).json({
        error: 'Hệ thống đã có tài khoản Quản lý. Vui lòng đăng nhập.',
      });
      return;
    }

    const adminUser: StoredUser = {
      code,
      name,
      role: 'admin',
      passwordHash: hashPassword(password),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    store.users = [adminUser, ...store.users.filter((u) => u.code !== code)];
    writeAuthStore(store);

    const token = signToken({
      code: adminUser.code,
      name: adminUser.name,
      role: adminUser.role,
    });

    res.status(201).json({
      token,
      user: {
        code: adminUser.code,
        name: adminUser.name,
        role: adminUser.role,
      },
    });
  });

  // Login with Mã NV + Mật khẩu
  app.post('/api/auth/login', (req, res) => {
    pruneSecurityMaps();
    const ip = getClientIp(req);
    const attempt = failedLoginAttempts.get(ip);
    if (attempt && attempt.count >= 10 && attempt.resetAt > Date.now()) {
      res.status(429).json({
        error: 'Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau 5 phút.',
      });
      return;
    }

    const code = normalizeCode(req.body?.code);
    const password = String(req.body?.password ?? '');

    if (!code || !password) {
      res.status(400).json({ error: 'Vui lòng nhập đầy đủ Mã NV và Mật khẩu.' });
      return;
    }

    // 1. Check overriding environment Admin credential first
    const envAdmin = getEnvAdminConfig();
    if (envAdmin && code === envAdmin.code) {
      if (timingSafeCompareStrings(password, envAdmin.password)) {
        failedLoginAttempts.delete(ip);
        const token = signToken({
          code: envAdmin.code,
          name: envAdmin.name,
          role: 'admin',
        });
        res.json({
          token,
          user: {
            code: envAdmin.code,
            name: envAdmin.name,
            role: 'admin' as UserRole,
          },
        });
        return;
      }
      const nextCount = (attempt?.count || 0) + 1;
      failedLoginAttempts.set(ip, {
        count: nextCount,
        resetAt: Date.now() + 5 * 60 * 1000,
      });
      res.status(401).json({ error: 'Mã NV hoặc mật khẩu không chính xác.' });
      return;
    }

    // 2. Verify against hashed user store
    const store = readAuthStore();
    const found = store.users.find((u) => u.code === code);
    if (!found || !verifyPassword(password, found.passwordHash)) {
      const nextCount = (attempt?.count || 0) + 1;
      failedLoginAttempts.set(ip, {
        count: nextCount,
        resetAt: Date.now() + 5 * 60 * 1000,
      });
      res.status(401).json({ error: 'Mã NV hoặc mật khẩu không chính xác.' });
      return;
    }

    failedLoginAttempts.delete(ip);
    const token = signToken({
      code: found.code,
      name: found.name,
      role: found.role,
    });

    res.json({
      token,
      user: {
        code: found.code,
        name: found.name,
        role: found.role,
      },
    });
  });

  // Current authenticated user
  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({
      user: {
        code: req.user!.code,
        name: req.user!.name,
        role: req.user!.role,
      },
    });
  });

  // Logout (revoke current session token)
  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    if (req.user) {
      revokedTokenIds.set(req.user.jti, req.user.exp);
    }
    res.json({ ok: true });
  });

  // Change own password
  app.post('/api/auth/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');

    if (newPassword.length < 4 || newPassword.length > 128) {
      res.status(400).json({ error: 'Mật khẩu mới phải có từ 4 đến 128 ký tự.' });
      return;
    }

    const envAdmin = getEnvAdminConfig();
    if (envAdmin && req.user!.code === envAdmin.code) {
      res.status(400).json({
        error: 'Tài khoản Quản lý cấu hình qua biến môi trường cần đổi mật khẩu trong phần Secrets.',
      });
      return;
    }

    const store = readAuthStore();
    const userIdx = store.users.findIndex((u) => u.code === req.user!.code);
    if (userIdx < 0) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
      return;
    }

    if (!verifyPassword(currentPassword, store.users[userIdx].passwordHash)) {
      res.status(400).json({ error: 'Mật khẩu hiện tại không đúng.' });
      return;
    }

    store.users[userIdx] = {
      ...store.users[userIdx],
      passwordHash: hashPassword(newPassword),
      updatedAt: new Date().toISOString(),
    };
    writeAuthStore(store);
    res.json({ ok: true });
  });

  // Admin: List all accounts (never returns passwordHash)
  app.get('/api/auth/users', requireAuth, requireAdmin, (_req, res) => {
    const store = readAuthStore();
    const envAdmin = getEnvAdminConfig();
    const users = store.users.map((u) => ({
      code: u.code,
      name: u.name,
      role: u.role,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
      isEnvManaged: false,
    }));

    if (envAdmin && !users.some((u) => u.code === envAdmin.code)) {
      users.unshift({
        code: envAdmin.code,
        name: envAdmin.name,
        role: 'admin',
        createdAt: '',
        updatedAt: '',
        isEnvManaged: true,
      });
    }

    res.json({ users });
  });

  // Admin: Create new staff/admin account
  app.post('/api/auth/users', requireAuth, requireAdmin, (req, res) => {
    const code = normalizeCode(req.body?.code);
    const name = normalizeName(req.body?.name);
    const role: UserRole = req.body?.role === 'admin' ? 'admin' : 'staff';
    const password = String(req.body?.password ?? '');

    if (!CODE_REGEX.test(code)) {
      res.status(400).json({
        error: 'Mã NV chỉ gồm 2–24 ký tự chữ không dấu, số, gạch ngang/dưới (vd: HTJ213).',
      });
      return;
    }
    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Vui lòng nhập họ tên nhân viên.' });
      return;
    }
    if (password.length < 4 || password.length > 128) {
      res.status(400).json({ error: 'Mật khẩu phải có từ 4 đến 128 ký tự.' });
      return;
    }

    const envAdmin = getEnvAdminConfig();
    const store = readAuthStore();
    if (
      (envAdmin && envAdmin.code === code) ||
      store.users.some((u) => u.code === code)
    ) {
      res.status(409).json({ error: `Mã NV ${code} đã tồn tại.` });
      return;
    }

    const nowIso = new Date().toISOString();
    const created: StoredUser = {
      code,
      name,
      role,
      passwordHash: hashPassword(password),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    store.users.push(created);
    writeAuthStore(store);

    res.status(201).json({
      user: {
        code: created.code,
        name: created.name,
        role: created.role,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
        isEnvManaged: false,
      },
    });
  });

  // Admin: Update staff/admin account (name, role, optional password reset)
  app.patch('/api/auth/users/:code', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const targetCode = normalizeCode(req.params.code);
    const envAdmin = getEnvAdminConfig();
    if (envAdmin && targetCode === envAdmin.code) {
      res.status(400).json({
        error: 'Không thể sửa tài khoản Quản lý mặc định từ biến môi trường.',
      });
      return;
    }

    const store = readAuthStore();
    const idx = store.users.findIndex((u) => u.code === targetCode);
    if (idx < 0) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
      return;
    }

    const current = store.users[idx];
    const nextName =
      req.body?.name !== undefined ? normalizeName(req.body.name) : current.name;
    const nextRole: UserRole =
      req.body?.role === 'admin'
        ? 'admin'
        : req.body?.role === 'staff'
        ? 'staff'
        : current.role;
    const nextPassword =
      typeof req.body?.password === 'string' && req.body.password.length > 0
        ? req.body.password
        : null;

    if (!nextName || nextName.length < 2) {
      res.status(400).json({ error: 'Vui lòng nhập họ tên hợp lệ.' });
      return;
    }
    if (nextPassword && (nextPassword.length < 4 || nextPassword.length > 128)) {
      res.status(400).json({ error: 'Mật khẩu mới phải có từ 4 đến 128 ký tự.' });
      return;
    }

    // Prevent demoting the last admin
    if (current.role === 'admin' && nextRole !== 'admin') {
      const remainingAdmins =
        store.users.filter((u) => u.role === 'admin' && u.code !== targetCode).length +
        (envAdmin ? 1 : 0);
      if (remainingAdmins === 0) {
        res.status(400).json({
          error: 'Hệ thống phải giữ lại ít nhất 1 tài khoản Quản lý (Admin).',
        });
        return;
      }
    }

    store.users[idx] = {
      ...current,
      name: nextName,
      role: nextRole,
      passwordHash: nextPassword ? hashPassword(nextPassword) : current.passwordHash,
      updatedAt: new Date().toISOString(),
    };
    writeAuthStore(store);

    res.json({
      user: {
        code: store.users[idx].code,
        name: store.users[idx].name,
        role: store.users[idx].role,
        createdAt: store.users[idx].createdAt,
        updatedAt: store.users[idx].updatedAt,
        isEnvManaged: false,
      },
    });
  });

  // Admin: Delete account
  app.delete('/api/auth/users/:code', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
    const targetCode = normalizeCode(req.params.code);
    const envAdmin = getEnvAdminConfig();
    if (envAdmin && targetCode === envAdmin.code) {
      res.status(400).json({
        error: 'Không thể xóa tài khoản Quản lý cấu hình từ biến môi trường.',
      });
      return;
    }
    if (req.user?.code === targetCode) {
      res.status(400).json({ error: 'Không thể tự xóa tài khoản đang đăng nhập.' });
      return;
    }

    const store = readAuthStore();
    const target = store.users.find((u) => u.code === targetCode);
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
      return;
    }

    if (target.role === 'admin') {
      const remainingAdmins =
        store.users.filter((u) => u.role === 'admin' && u.code !== targetCode).length +
        (envAdmin ? 1 : 0);
      if (remainingAdmins === 0) {
        res.status(400).json({
          error: 'Hệ thống phải giữ lại ít nhất 1 tài khoản Quản lý (Admin).',
        });
        return;
      }
    }

    store.users = store.users.filter((u) => u.code !== targetCode);
    writeAuthStore(store);
    res.json({ ok: true });
  });

  // Public Google Drive KPI folder counter (hardened against SSRF: strict folderId allowlist & drive.google.com only)
  const handleDriveKpiCounts = async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    pruneSecurityMaps();

    const ip = getClientIp(req);
    const now = Date.now();
    const rateRec = driveRateLimits.get(ip);
    if (rateRec && rateRec.count >= 30 && rateRec.resetAt > now) {
      res.status(429).json({ error: 'Quá nhiều yêu cầu kiểm tra Drive. Vui lòng thử lại sau ít phút.' });
      return;
    }
    driveRateLimits.set(ip, {
      count: (rateRec && rateRec.resetAt > now ? rateRec.count : 0) + 1,
      resetAt: rateRec && rateRec.resetAt > now ? rateRec.resetAt : now + 60 * 1000,
    });

    let rawRequests: unknown = req.body?.requests;
    let forceRefresh = req.body?.forceRefresh === true;

    if (req.method === 'GET') {
      const qReq = req.query.requests;
      if (typeof qReq === 'string' && qReq.length > 0 && qReq.length <= 8192) {
        try {
          rawRequests = JSON.parse(qReq);
        } catch {
          rawRequests = null;
        }
      }
      forceRefresh = req.query.forceRefresh === '1' || req.query.forceRefresh === 'true';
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
        (mode !== 'images' && mode !== 'subfolders_with_images' && mode !== 'has_any_image')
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

    await runWithConcurrency(tasks, 6, async ([key, task]) => {
      results[key] = await countDriveFolderKpi(task.folderId, task.mode, forceRefresh);
    });

    res.json({
      results,
      checkedAt: new Date().toISOString(),
    });
  };

  app.post('/api/drive/kpi-counts', handleDriveKpiCounts);
  app.get('/api/drive/kpi-counts', handleDriveKpiCounts);

  // Public Google Drive subfolder scanner for KPI TikTok (collects subfolder names containing '-')
  const handleDriveTiktokSubfolders = async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    pruneSecurityMaps();

    const ip = getClientIp(req);
    const now = Date.now();
    const rateRec = driveRateLimits.get(ip);
    if (rateRec && rateRec.count >= 30 && rateRec.resetAt > now) {
      res.status(429).json({
        error: 'Quá nhiều yêu cầu quét Drive. Vui lòng thử lại sau ít phút.',
      });
      return;
    }
    driveRateLimits.set(ip, {
      count: (rateRec && rateRec.resetAt > now ? rateRec.count : 0) + 1,
      resetAt: rateRec && rateRec.resetAt > now ? rateRec.resetAt : now + 60 * 1000,
    });

    let rawFolderIds: unknown = req.body?.folderIds;
    if (req.method === 'GET') {
      const qIds = req.query.folderIds;
      if (typeof qIds === 'string' && qIds.length > 0 && qIds.length <= 4096) {
        try {
          rawFolderIds = JSON.parse(qIds);
        } catch {
          rawFolderIds = null;
        }
      }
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

    const folderResults: Record<string, DriveSubfolderScanResult> = {};
    await runWithConcurrency(folderIds, 5, async (folderId) => {
      folderResults[folderId] = await listDriveSubfoldersWithDash(folderId);
    });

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

    res.json({
      names,
      entries,
      folderResults,
      partialFailureCount: failedFolders.length,
      scannedAt: new Date().toISOString(),
    });
  };

  app.post('/api/drive/tiktok-subfolders', handleDriveTiktokSubfolders);
  app.get('/api/drive/tiktok-subfolders', handleDriveTiktokSubfolders);

  // Background Daily Auto-Scanner for all Google Drive KPI folders & KPI Tiktok sheet
  const REPORT_APPS_SCRIPT_URL =
    'https://script.google.com/macros/s/AKfycbyhdtGm5WuU9zWHbKz5mIqIoL8X8dhQfoIXt_Cyxw8h8BImeyrzFfBespoKtJfyfnAb/exec';
  let lastServerAutoScanDateVN: string | null = null;
  let lastServerAutoScanIso: string | null = null;
  let serverAutoScanInFlight = false;

  const getServerTodayVN = (): string => {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date());
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const d = parts.find((p) => p.type === 'day')?.value;
      if (y && m && d) return `${y}-${m}-${d}`;
    } catch {
      // fallback
    }
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
  };

  const extractFolderIdFromCell = (raw: unknown): string | null => {
    const s = String(raw ?? '').trim();
    if (!s) return null;
    const folderMatch = s.match(/\/folders\/([a-zA-Z0-9_-]{10,120})/);
    if (folderMatch && DRIVE_FOLDER_ID_REGEX.test(folderMatch[1])) return folderMatch[1];
    const idMatch = s.match(/[?&]id=([a-zA-Z0-9_-]{10,120})/);
    if (idMatch && DRIVE_FOLDER_ID_REGEX.test(idMatch[1])) return idMatch[1];
    return null;
  };

  const runServerDailyDriveAutoScan = async (force = false): Promise<void> => {
    if (serverAutoScanInFlight) return;
    const todayVN = getServerTodayVN();
    if (!force && lastServerAutoScanDateVN === todayVN) return;

    serverAutoScanInFlight = true;
    try {
      const kpiUrl = `${REPORT_APPS_SCRIPT_URL}?sheet=${encodeURIComponent(
        'BÁO CÁO KPI'
      )}&_ts=${Date.now()}`;
      const kpiRes = await fetch(kpiUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(20000),
      });
      if (!kpiRes.ok) return;
      const kpiText = await kpiRes.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(kpiText);
      } catch {
        return;
      }
      const rows: unknown[][] = Array.isArray(parsed)
        ? (parsed as unknown[][])
        : parsed && Array.isArray((parsed as { data?: unknown[][] }).data)
        ? (parsed as { data: unknown[][] }).data
        : [];
      if (rows.length === 0) return;

      const tiktokFolderIds: string[] = [];
      const allKpiFolderTasks: Array<{ folderId: string; mode: DriveCountMode }> = [];

      for (const r of rows) {
        if (!Array.isArray(r)) continue;
        const label = String(r[1] ?? '').trim();
        const isTiktokOrderRow = /đơn\s*bán\s*tiktok/i.test(label);
        const isSubfolderRow = isTiktokOrderRow || /feedback/i.test(label);
        const isImageRow = /google\s*maps?|đánh\s*giá|check\s*-?\s*in/i.test(label);
        const isLiveRow = /phi[eê]n\s*live|livestream|live\s*tiktok/i.test(label);
        const mode: DriveCountMode | null = isLiveRow
          ? 'has_any_image'
          : isSubfolderRow
          ? 'subfolders_with_images'
          : isImageRow
          ? 'images'
          : null;

        for (let c = 2; c <= 12; c++) {
          const fid = extractFolderIdFromCell(r[c]);
          if (!fid) continue;
          if (isTiktokOrderRow && !tiktokFolderIds.includes(fid)) {
            tiktokFolderIds.push(fid);
          }
          if (
            mode &&
            !allKpiFolderTasks.some((t) => t.folderId === fid && t.mode === mode)
          ) {
            allKpiFolderTasks.push({ folderId: fid, mode });
          }
        }
      }

      // Always include the shared TikTok Livestream Drive folder check
      const liveFolderId = '1mjzlyX62qoYCIiSsk5Z7v2jLc583DEoO';
      if (!allKpiFolderTasks.some((t) => t.folderId === liveFolderId && t.mode === 'has_any_image')) {
        allKpiFolderTasks.push({ folderId: liveFolderId, mode: 'has_any_image' });
      }

      // 1. Warm all KPI Drive folder counts (Google Maps 5 sao, Check-in, Đơn bán TikTok, Feedback, Phiên live TikTok)
      if (allKpiFolderTasks.length > 0) {
        await runWithConcurrency(allKpiFolderTasks, 4, async (task) => {
          await countDriveFolderKpi(task.folderId, task.mode, true);
        });
      }

      // 2. Scan 5 TikTok Order Drive folders for subfolders with '-' and update sheet KPI tiktok
      if (tiktokFolderIds.length > 0) {
        const folderResults: Record<string, DriveSubfolderScanResult> = {};
        await runWithConcurrency(tiktokFolderIds.slice(0, 10), 4, async (folderId) => {
          folderResults[folderId] = await listDriveSubfoldersWithDash(folderId);
        });

        const anyOk = tiktokFolderIds.some((id) => folderResults[id]?.ok);
        const failedCount = tiktokFolderIds.filter((id) => !folderResults[id]?.ok).length;

        if (anyOk) {
          const uniqueEntriesMap = new Map<string, DriveSubfolderEntry>();
          for (const id of tiktokFolderIds) {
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

          // Avoid wiping Column A if all scanned folders had transient failures
          if (entries.length > 0 || failedCount === 0) {
            await fetch(REPORT_APPS_SCRIPT_URL, {
              method: 'POST',
              headers: { 'Content-Type': 'text/plain;charset=utf-8' },
              redirect: 'follow',
              body: JSON.stringify({
                action: 'replace_col_a',
                sheet: 'KPI tiktok',
                startRow: 2,
                values: entries.map((e) => e.name),
                links: entries.map((e) => e.link),
              }),
              signal: AbortSignal.timeout(20000),
            }).catch(() => undefined);
          }
        }
      }

      lastServerAutoScanDateVN = todayVN;
      lastServerAutoScanIso = new Date().toISOString();
    } catch {
      // ignore transient network errors; next scheduled tick will retry
    } finally {
      serverAutoScanInFlight = false;
    }
  };

  app.get('/api/drive/daily-scan-status', (_req, res) => {
    res.json({
      todayVN: getServerTodayVN(),
      lastScanDateVN: lastServerAutoScanDateVN,
      lastScanAt: lastServerAutoScanIso,
      inFlight: serverAutoScanInFlight,
    });
  });

  // Trigger initial daily scan after server warm-up, check every 15m for new day rollover, and refresh every 4h
  setTimeout(() => {
    void runServerDailyDriveAutoScan(true);
  }, 30_000);
  setInterval(() => {
    void runServerDailyDriveAutoScan(false);
  }, 15 * 60 * 1000);
  setInterval(() => {
    void runServerDailyDriveAutoScan(true);
  }, 4 * 60 * 60 * 1000);

  // ==================== WEB PUSH NOTIFICATIONS (VAPID) ====================
  const resolveStableVapidKeys = (): {
    publicKey: string;
    privateKey: string;
    persistent: boolean;
  } => {
    const envVapidPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
    const envVapidPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();
    if (envVapidPublic && envVapidPrivate) {
      return { publicKey: envVapidPublic, privateKey: envVapidPrivate, persistent: true };
    }

    // Derive a deterministic P-256 keypair from a server-side runtime secret so Cloud Run
    // cold starts, scale-to-zero, and multi-instance replicas always share the exact same VAPID keys.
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
          const publicKey = ecdh.getPublicKey().toString('base64url');
          const privateKey = privBytes.toString('base64url');
          return { publicKey, privateKey, persistent: true };
        } catch {
          // Retry with next counter if scalar is out of P-256 curve order
        }
      }
    }

    const generated = webpush.generateVAPIDKeys();
    return { ...generated, persistent: false };
  };

  const resolveVapidSubject = (): string => {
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
    return 'https://supple-vista-l8spf.web.app';
  };

  const envVapidSubject = resolveVapidSubject();

  const vapidKeys = resolveStableVapidKeys();
  webpush.setVapidDetails(envVapidSubject, vapidKeys.publicKey, vapidKeys.privateKey);

  interface StoredPushSubscription {
    endpoint: string;
    keys: {
      p256dh: string;
      auth: string;
    };
    userCode: string;
    userName: string;
    updatedAt: number;
  }

  const pushSubscriptions = new Map<string, StoredPushSubscription>();
  const MAX_PUSH_SUBSCRIPTIONS = 250;
  const pushRateLimitMap = new Map<string, { count: number; resetAt: number }>();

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

  const isAllowedPushEndpoint = (rawEndpoint: string): boolean => {
    if (!rawEndpoint || rawEndpoint.length > 2048) return false;
    try {
      const parsed = new URL(rawEndpoint);
      if (parsed.protocol !== 'https:') return false;
      if (parsed.username || parsed.password) return false;
      const host = parsed.hostname.toLowerCase();
      return ALLOWED_PUSH_HOST_SUFFIXES.some(
        (suffix) =>
          (suffix.startsWith('.') && host.endsWith(suffix)) || host === suffix
      );
    } catch {
      return false;
    }
  };

  const checkPushRateLimit = (ip: string): boolean => {
    const now = Date.now();
    const rec = pushRateLimitMap.get(ip);
    if (!rec || rec.resetAt <= now) {
      if (pushRateLimitMap.size > 500) {
        pushRateLimitMap.clear();
      }
      pushRateLimitMap.set(ip, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (rec.count >= 60) {
      return false;
    }
    rec.count += 1;
    return true;
  };

  const requireHt23SessionHeader = (req: Request, res: Response): string | null => {
    const staffCode = normalizeCode(req.headers['x-ht23-staff-code']);
    const sessionToken = String(req.headers['x-ht23-session'] || '').trim();
    if (
      !CODE_REGEX.test(staffCode) ||
      sessionToken.length < 12 ||
      sessionToken.length > 1024
    ) {
      res.status(401).json({ error: 'Thiếu thông tin phiên đăng nhập hợp lệ.' });
      return null;
    }
    return staffCode;
  };

  app.get('/api/push/vapid-public-key', (_req, res) => {
    res.json({
      enabled: true,
      persistentKeys: vapidKeys.persistent,
      publicKey: vapidKeys.publicKey,
      subscriberCount: pushSubscriptions.size,
    });
  });

  app.post('/api/push/subscribe', (req, res) => {
    if (!checkPushRateLimit(getClientIp(req))) {
      res.status(429).json({ error: 'Thao tác quá nhanh, vui lòng thử lại sau.' });
      return;
    }
    const staffCode = requireHt23SessionHeader(req, res);
    if (!staffCode) return;

    const sub = req.body?.subscription as
      | { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
      | undefined;
    const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint.trim() : '';
    const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
    const authKey = typeof sub?.keys?.auth === 'string' ? sub.keys.auth.trim() : '';
    const userName = normalizeName(req.body?.userName || staffCode).slice(0, 100) || staffCode;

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

    if (pushSubscriptions.size >= MAX_PUSH_SUBSCRIPTIONS && !pushSubscriptions.has(endpoint)) {
      const oldestKey = pushSubscriptions.keys().next().value;
      if (oldestKey) pushSubscriptions.delete(oldestKey);
    }

    pushSubscriptions.set(endpoint, {
      endpoint,
      keys: { p256dh, auth: authKey },
      userCode: staffCode,
      userName,
      updatedAt: Date.now(),
    });

    res.json({ ok: true, subscriberCount: pushSubscriptions.size });
  });

  app.post('/api/push/unsubscribe', (req, res) => {
    if (!checkPushRateLimit(getClientIp(req))) {
      res.status(429).json({ error: 'Thao tác quá nhanh, vui lòng thử lại sau.' });
      return;
    }
    const staffCode = requireHt23SessionHeader(req, res);
    if (!staffCode) return;

    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    if (endpoint && pushSubscriptions.has(endpoint)) {
      pushSubscriptions.delete(endpoint);
    }
    res.json({ ok: true, subscriberCount: pushSubscriptions.size });
  });

  app.post('/api/push/broadcast', async (req, res) => {
    if (!checkPushRateLimit(getClientIp(req))) {
      res.status(429).json({ error: 'Thao tác quá nhanh, vui lòng thử lại sau.' });
      return;
    }
    const staffCode = requireHt23SessionHeader(req, res);
    if (!staffCode) return;

    const id = String(req.body?.id || '').trim().slice(0, 80) || `act-${Date.now()}`;
    const actorName = normalizeName(req.body?.actorName || staffCode).slice(0, 100) || staffCode;
    const moduleKey = String(req.body?.module || 'home').trim().slice(0, 32);
    const moduleLabel = String(req.body?.moduleLabel || 'HT23').trim().slice(0, 60);
    const actionText = String(req.body?.actionText || '').trim().slice(0, 220);
    const detail = String(req.body?.detail || '').trim().slice(0, 260);
    const includeSelf = Boolean(req.body?.includeSelf);
    const onlyProvidedTargets = Boolean(req.body?.onlyProvidedTargets);
    const rawDelayMs = Number(req.body?.delayMs);
    const delayMs =
      Number.isFinite(rawDelayMs) && rawDelayMs > 0 ? Math.min(10000, Math.round(rawDelayMs)) : 0;
    const excludeEndpoint = includeSelf
      ? ''
      : typeof req.body?.excludeEndpoint === 'string'
      ? req.body.excludeEndpoint.trim()
      : '';

    if (!actionText) {
      res.status(400).json({ error: 'Thiếu nội dung thông báo.' });
      return;
    }

    // Suppress push broadcasts for muted modules (CSKH, Kiểm kê) and Admin actions (except explicit Admin test push)
    if (!includeSelf) {
      const isMutedModule = moduleKey === 'customer_care' || moduleKey === 'inventory';
      const sessionHeader = String(req.headers['x-ht23-session'] || '').trim();
      const verifiedSession = verifyToken(sessionHeader);
      const isAdminActor =
        verifiedSession?.role === 'admin' ||
        staffCode === 'ADMIN' ||
        readAuthStore().users.some((u) => u.code === staffCode && u.role === 'admin');
      if (isMutedModule || isAdminActor) {
        res.json({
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

    // Merge Firestore-persisted target subscriptions from request with in-memory registry
    const mergedTargets = new Map<string, { endpoint: string; keys: { p256dh: string; auth: string } }>();
    if (!onlyProvidedTargets) {
      for (const item of pushSubscriptions.values()) {
        mergedTargets.set(item.endpoint, { endpoint: item.endpoint, keys: item.keys });
      }
    }

    const incomingSubs = Array.isArray(req.body?.subscriptions)
      ? req.body.subscriptions.slice(0, 80)
      : [];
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
        mergedTargets.set(endpoint, { endpoint, keys: { p256dh, auth: authKey } });
      }
    }

    const title = `${actorName} (${staffCode})`;
    const body = detail
      ? `[${moduleLabel}] ${actionText} — ${detail}`
      : `[${moduleLabel}] ${actionText}`;

    const targets = Array.from(mergedTargets.values()).filter(
      (s) => !excludeEndpoint || s.endpoint !== excludeEndpoint
    );

    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    const rawPushUrl = typeof req.body?.url === 'string' ? req.body.url.trim().slice(0, 500) : '';
    const safePushUrl =
      rawPushUrl.startsWith('/?') && !rawPushUrl.includes('\n') && !rawPushUrl.includes('\r')
        ? rawPushUrl
        : `/?module=${encodeURIComponent(moduleKey)}`;

    const payload = JSON.stringify({
      id,
      title,
      body,
      tag: id,
      module: moduleKey,
      url: safePushUrl,
      timestamp: Date.now(),
    });

    let delivered = 0;
    let failed = 0;
    const expiredEndpoints: string[] = [];
    const failureDetails: Array<{ statusCode: number; reason: string }> = [];

    await Promise.all(
      targets.map(async (target) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: target.endpoint,
              keys: target.keys,
            },
            payload,
            { TTL: 86400, urgency: 'high' }
          );
          delivered += 1;
        } catch (err) {
          failed += 1;
          const errObj = err as { statusCode?: unknown; body?: unknown; message?: unknown } | null;
          const statusCode = typeof errObj?.statusCode === 'number' ? errObj.statusCode : 0;
          let reason = '';
          if (typeof errObj?.body === 'string' && errObj.body.trim()) {
            try {
              const parsed = JSON.parse(errObj.body) as { reason?: unknown; message?: unknown };
              if (typeof parsed.reason === 'string') reason = parsed.reason;
              else if (typeof parsed.message === 'string') reason = parsed.message;
              else reason = errObj.body.trim();
            } catch {
              reason = errObj.body.trim();
            }
          } else if (typeof errObj?.message === 'string') {
            reason = errObj.message.trim();
          }
          if (failureDetails.length < 3) {
            failureDetails.push({ statusCode, reason: reason.slice(0, 120) });
          }
          if (statusCode === 404 || statusCode === 410) {
            pushSubscriptions.delete(target.endpoint);
            expiredEndpoints.push(target.endpoint);
          }
        }
      })
    );

    res.json({
      ok: true,
      delivered,
      failed,
      totalTargets: targets.length,
      persistentKeys: vapidKeys.persistent,
      expiredEndpoints,
      failureDetails,
    });
  });

  // Rate-limited server-side Gemini AI executive analysis for Summary Reports
  const aiRateLimitMap = new Map<string, { count: number; resetAt: number }>();
  const checkAiRateLimit = (ip: string): boolean => {
    const now = Date.now();
    const rec = aiRateLimitMap.get(ip);
    if (!rec || rec.resetAt <= now) {
      if (aiRateLimitMap.size > 500) {
        aiRateLimitMap.clear();
      }
      aiRateLimitMap.set(ip, { count: 1, resetAt: now + 5 * 60_000 });
      return true;
    }
    if (rec.count >= 20) {
      return false;
    }
    rec.count += 1;
    return true;
  };

  app.post('/api/ai/analyze-summary', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!checkAiRateLimit(getClientIp(req))) {
      res.status(429).json({
        error: 'Bạn đang gửi yêu cầu phân tích quá nhanh, vui lòng thử lại sau ít phút.',
      });
      return;
    }

    const snapshot =
      req.body && typeof req.body === 'object' && req.body.snapshot && typeof req.body.snapshot === 'object'
        ? (req.body.snapshot as Record<string, unknown>)
        : null;
    if (!snapshot) {
      res.status(400).json({ error: 'Thiếu dữ liệu báo cáo tổng hợp để phân tích.' });
      return;
    }

    try {
      const outcome = await analyzeSummaryReportWithGemini(snapshot);
      if (outcome.data) {
        res.status(200).json({ ok: true, analysis: outcome.data });
        return;
      }
      res.status(outcome.status || 500).json({ error: outcome.error || 'Lỗi phân tích AI.' });
    } catch (err) {
      console.error('[Express AI Summary] Unexpected error:', err);
      res.status(500).json({
        error: 'Máy chủ gặp lỗi khi xử lý phân tích AI. Vui lòng thử lại sau giây lát.',
      });
    }
  });

  // Rate-limited live gold price proxy (strictly fetches https://huythanhjewelry.vn/gia-vang-hom-nay)
  const goldPriceRateLimitMap = new Map<string, { count: number; resetAt: number }>();
  const checkGoldPriceRateLimit = (ip: string): boolean => {
    const now = Date.now();
    const rec = goldPriceRateLimitMap.get(ip);
    if (!rec || rec.resetAt <= now) {
      if (goldPriceRateLimitMap.size > 500) {
        goldPriceRateLimitMap.clear();
      }
      goldPriceRateLimitMap.set(ip, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (rec.count >= 30) {
      return false;
    }
    rec.count += 1;
    return true;
  };

  app.get('/api/gold-price', async (req, res) => {
    if (!checkGoldPriceRateLimit(getClientIp(req))) {
      res.status(429).json({
        error: 'Bạn đang cập nhật bảng giá vàng quá nhanh, vui lòng thử lại sau giây lát.',
      });
      return;
    }

    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    res.setHeader(
      'Cache-Control',
      forceRefresh
        ? 'no-store, no-cache, must-revalidate'
        : 'public, max-age=60, stale-while-revalidate=300'
    );

    try {
      const outcome = await getHuyThanhGoldPrices({ forceRefresh });
      if (outcome.data) {
        res.status(200).json({ ok: true, goldPrice: outcome.data });
        return;
      }
      res.status(outcome.status || 502).json({
        error: outcome.error || 'Không thể tải bảng giá vàng hôm nay.',
      });
    } catch (err) {
      console.error('[Express GoldPrice] Unexpected error:', err);
      res.status(502).json({
        error: 'Không thể tải bảng giá vàng hôm nay từ Huy Thành Jewelry.',
      });
    }
  });

  // Automatic gold price refresh 5 times daily in Vietnam time: 09:01, 11:30, 14:00, 16:30, 19:00
  let lastRefreshedGoldSlotKeyVN: string | null = null;
  const runScheduledGoldPriceRefresh = async (): Promise<void> => {
    const slotKey = getGoldRefreshSlotKeyVN();
    // Slot #0 is before 09:01 AM; slots #1..#5 correspond to 09:01, 11:30, 14:00, 16:30, 19:00 VN
    if (slotKey.endsWith('#0') || lastRefreshedGoldSlotKeyVN === slotKey) return;

    const res = await getHuyThanhGoldPrices({ forceRefresh: true }).catch(() => null);
    if (res?.data) {
      lastRefreshedGoldSlotKeyVN = slotKey;
    }
  };

  setTimeout(() => {
    void getHuyThanhGoldPrices({ forceRefresh: true })
      .then((res) => {
        if (res.data) {
          const initialSlot = getGoldRefreshSlotKeyVN();
          if (!initialSlot.endsWith('#0')) {
            lastRefreshedGoldSlotKeyVN = initialSlot;
          }
        }
      })
      .catch(() => undefined);
  }, 3000);
  setInterval(() => {
    void runScheduledGoldPriceRefresh();
  }, 60 * 1000);

  // Server-side Google Sheet preview proxy (avoids iOS Safari third-party cookie blocking inside iframes)
  interface ParsedSheetTab {
    name: string;
    rows: string[][];
    totalRows: number;
    totalCols: number;
    truncated: boolean;
  }
  interface CachedSheetPreview {
    sheets: ParsedSheetTab[];
    fetchedAtIso: string;
    expiresAt: number;
  }
  const googleSheetPreviewCache = new Map<string, CachedSheetPreview>();

  app.get('/api/google-sheet/preview', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

    if (!rawUrl || !rawUrl.startsWith('https://docs.google.com/spreadsheets/')) {
      res.status(400).json({
        ok: false,
        error: 'Link Google Sheet không hợp lệ.',
      });
      return;
    }

    const pubMatch = rawUrl.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/e\/([a-zA-Z0-9_-]{12,180})/);
    const stdMatch = !pubMatch
      ? rawUrl.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{12,120})/)
      : null;

    let exportUrl = '';
    let cacheKey = '';
    if (pubMatch && pubMatch[1]) {
      const pubId = pubMatch[1];
      exportUrl = `https://docs.google.com/spreadsheets/d/e/${pubId}/pub?output=xlsx`;
      cacheKey = `pub:${pubId}`;
    } else if (stdMatch && stdMatch[1]) {
      const sheetId = stdMatch[1];
      exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=xlsx`;
      cacheKey = `std:${sheetId}`;
    } else {
      res.status(400).json({
        ok: false,
        error: 'Không nhận diện được mã trang tính trong đường link.',
      });
      return;
    }

    const now = Date.now();
    if (!forceRefresh) {
      const cached = googleSheetPreviewCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        res.json({
          ok: true,
          sheets: cached.sheets,
          fetchedAtIso: cached.fetchedAtIso,
          cached: true,
        });
        return;
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16_000);
    try {
      const upstream = await fetch(exportUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept:
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/octet-stream,*/*;q=0.8',
        },
      });

      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      const finalUrl = (upstream.url || '').toLowerCase();
      if (
        upstream.status === 401 ||
        upstream.status === 403 ||
        finalUrl.includes('accounts.google.com') ||
        contentType.includes('text/html')
      ) {
        res.status(200).json({
          ok: false,
          requiresPublicShare: true,
          error:
            'Google Sheet đang giới hạn quyền truy cập. Hãy bật chia sẻ "Bất kỳ ai có đường liên kết -> Người xem" hoặc bấm Mở ngoài để xem trực tiếp trên Google Sheets.',
        });
        return;
      }

      if (!upstream.ok) {
        res.status(200).json({
          ok: false,
          error: `Không thể tải trang tính (HTTP ${upstream.status}).`,
        });
        return;
      }

      const arrayBuffer = await upstream.arrayBuffer();
      const workbook = XLSX.read(Buffer.from(arrayBuffer), {
        type: 'buffer',
        cellDates: false,
      });

      const MAX_SHEETS = 25;
      const MAX_ROWS = 1200;
      const MAX_COLS = 40;

      const sheets: ParsedSheetTab[] = [];
      for (const sheetName of workbook.SheetNames.slice(0, MAX_SHEETS)) {
        const ws = workbook.Sheets[sheetName];
        if (!ws) continue;
        const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
          header: 1,
          raw: false,
          defval: '',
        });

        // Trim trailing completely empty rows
        let lastNonEmptyRow = rawRows.length - 1;
        while (
          lastNonEmptyRow >= 0 &&
          (!Array.isArray(rawRows[lastNonEmptyRow]) ||
            rawRows[lastNonEmptyRow].every((cell) => String(cell ?? '').trim() === ''))
        ) {
          lastNonEmptyRow -= 1;
        }

        const effectiveRowCount = lastNonEmptyRow + 1;
        const truncated = effectiveRowCount > MAX_ROWS;
        const slicedRows = rawRows.slice(0, Math.min(effectiveRowCount, MAX_ROWS));

        // Find rightmost non-empty column
        let maxCol = 0;
        for (const row of slicedRows) {
          if (!Array.isArray(row)) continue;
          const limit = Math.min(row.length, MAX_COLS);
          for (let c = limit - 1; c >= maxCol; c -= 1) {
            if (String(row[c] ?? '').trim() !== '') {
              maxCol = c + 1;
              break;
            }
          }
        }
        if (maxCol === 0 && slicedRows.length > 0) maxCol = 1;

        const normalizedRows: string[][] = slicedRows.map((row) => {
          const out: string[] = [];
          for (let c = 0; c < maxCol; c += 1) {
            out.push(Array.isArray(row) ? String(row[c] ?? '') : '');
          }
          return out;
        });

        sheets.push({
          name: sheetName,
          rows: normalizedRows,
          totalRows: effectiveRowCount,
          totalCols: maxCol,
          truncated,
        });
      }

      const fetchedAtIso = new Date().toISOString();
      googleSheetPreviewCache.set(cacheKey, {
        sheets,
        fetchedAtIso,
        expiresAt: now + 30_000,
      });

      res.json({
        ok: true,
        sheets,
        fetchedAtIso,
      });
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      res.status(200).json({
        ok: false,
        error: isAbort
          ? 'Tải trang tính quá lâu, vui lòng thử bấm tải lại.'
          : 'Không thể kết nối tới Google Sheets lúc này.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  // Always return JSON 404 for unknown /api routes rather than falling back to index.html
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint không tồn tại.' });
  });

  // Frontend serving: Vite dev middleware in dev, static dist/ in production
  let viteServer: { close: () => Promise<void> } | null = null;
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const distAssetsDir = path.resolve(distDir, 'assets');
    const COMPRESSIBLE_MIME: Record<string, string> = {
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.svg': 'image/svg+xml; charset=utf-8',
      '.wasm': 'application/wasm',
    };
    const compressedAssetCache = new Map<string, { br: Buffer; gzip: Buffer; mime: string }>();

    app.get('/assets/*', (req, res, next) => {
      const relAssetPath = req.path.replace(/^\/assets\/+/, '');
      if (!relAssetPath || relAssetPath.includes('..') || relAssetPath.includes('\0')) {
        res.status(404).type('text/plain').send('Asset not found');
        return;
      }
      const resolvedFile = path.resolve(distAssetsDir, relAssetPath);
      if (!resolvedFile.startsWith(distAssetsDir + path.sep)) {
        res.status(404).type('text/plain').send('Asset not found');
        return;
      }
      const ext = path.extname(resolvedFile).toLowerCase();
      const mime = COMPRESSIBLE_MIME[ext];
      if (!mime) {
        next();
        return;
      }

      const acceptEnc = String(req.headers['accept-encoding'] || '');
      const wantsBr = acceptEnc.includes('br');
      const wantsGzip = acceptEnc.includes('gzip');
      if (!wantsBr && !wantsGzip) {
        next();
        return;
      }

      try {
        let entry = compressedAssetCache.get(resolvedFile);
        if (!entry) {
          if (!fs.existsSync(resolvedFile) || !fs.statSync(resolvedFile).isFile()) {
            res.status(404).type('text/plain').send('Asset not found');
            return;
          }
          const raw = fs.readFileSync(resolvedFile);
          entry = {
            br: zlib.brotliCompressSync(raw, {
              params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 },
            }),
            gzip: zlib.gzipSync(raw, { level: 6 }),
            mime,
          };
          if (compressedAssetCache.size < 80) {
            compressedAssetCache.set(resolvedFile, entry);
          }
        }

        res.setHeader('Content-Type', entry.mime);
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.setHeader('Vary', 'Accept-Encoding');
        if (wantsBr) {
          res.setHeader('Content-Encoding', 'br');
          res.send(entry.br);
        } else {
          res.setHeader('Content-Encoding', 'gzip');
          res.send(entry.gzip);
        }
        return;
      } catch {
        next();
      }
    });

    app.use(
      '/assets',
      express.static(distAssetsDir, {
        maxAge: '1y',
        immutable: true,
        fallthrough: false,
      })
    );
    app.use(
      express.static(distDir, {
        maxAge: '1h',
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html') || filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
          } else if (filePath.endsWith('manifest.json')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.use('/assets', (_req, res) => {
      res.status(404).type('text/plain').send('Asset not found');
    });
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`HT23 Store App running on http://0.0.0.0:${PORT}`);
  });

  const gracefulShutdown = () => {
    httpServer.close(() => {
      void viteServer?.close().finally(() => process.exit(0));
      if (!viteServer) process.exit(0);
    });
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.once('SIGTERM', gracefulShutdown);
  process.once('SIGINT', gracefulShutdown);
}

startServer().catch((err) => {
  console.error('Failed to start HT23 Store server:', err);
  process.exit(1);
});
