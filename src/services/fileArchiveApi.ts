import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type FirestoreError,
} from 'firebase/firestore';
import * as XLSX from 'xlsx';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { readPersistedUserSync } from './authApi';
import { publishActivityNotification } from './activityNotificationApi';
import {
  dataUrlToBlobUrl,
  extractFullExcelSheetsFromDataUrl,
  formatFileSizeVN,
} from './promotionsApi';
import type {
  ArchiveFileCategory,
  ArchiveFileItem,
  ArchiveFolderMeta,
  ArchiveSheetPreview,
  FileArchiveMeta,
} from '../types/fileArchive';

export { dataUrlToBlobUrl, extractFullExcelSheetsFromDataUrl, formatFileSizeVN };

const STORE_ID = 'ht23';
const META_COLLECTION = 'store_file_archive_meta';
const ITEMS_COLLECTION = 'store_file_archive_items';
const CHUNKS_COLLECTION = 'store_file_archive_chunks';

const MAX_ARCHIVE_FOLDERS = 50;
const MAX_ARCHIVE_ITEMS = 160;
const INLINE_DATA_MAX_CHARS = 620_000;
const CHUNK_SIZE_CHARS = 620_000;
const MAX_CHUNKS = 8;
const MAX_CHUNKED_DATA_CHARS = CHUNK_SIZE_CHARS * MAX_CHUNKS; // ~4.96M chars (~3.7 MB binary)
const MAX_TABLE_PREVIEW_JSON_CHARS = 150_000;

export const ALLOWED_ARCHIVE_EXTENSIONS = [
  'xlsx',
  'xls',
  'csv',
  'pdf',
  'doc',
  'docx',
  'ppt',
  'pptx',
] as const;

export const ARCHIVE_FILE_ACCEPT = '.xlsx,.xls,.csv,.pdf,.doc,.docx,.ppt,.pptx';

const itemMemoryCache = new Map<string, ArchiveFileItem>();
const FILE_ARCHIVE_CACHE_KEY = 'ht23_file_archive_cache_v1';

interface CachedFileArchiveSnapshot {
  folders: ArchiveFolderMeta[];
  itemIds: string[];
  items: ArchiveFileItem[];
  hasCache: boolean;
}

let lastArchiveMetaMemory: FileArchiveMeta | null = null;
let lastArchiveItemsMemory: ArchiveFileItem[] | null = null;

function persistFileArchiveSnapshot(meta: FileArchiveMeta | null, items: ArchiveFileItem[] | null) {
  if (meta) lastArchiveMetaMemory = meta;
  if (items) lastArchiveItemsMemory = items;
  try {
    const folders = meta?.folders ?? lastArchiveMetaMemory?.folders ?? [];
    const itemIds = meta?.itemIds ?? lastArchiveMetaMemory?.itemIds ?? [];
    const sourceItems = items ?? lastArchiveItemsMemory ?? [];
    // Strip large base64 dataUrl payloads from localStorage to stay lightweight & fast
    const compactItems = sourceItems.slice(0, MAX_ARCHIVE_ITEMS).map((it) => ({
      ...it,
      dataUrl: it.dataUrl.length <= 24_000 ? it.dataUrl : '',
      tablePreview: it.tablePreview.slice(0, 2).map((s) => ({
        ...s,
        rows: s.rows.slice(0, 20),
      })),
    }));
    localStorage.setItem(
      FILE_ARCHIVE_CACHE_KEY,
      JSON.stringify({ folders, itemIds, items: compactItems })
    );
  } catch {
    // ignore storage quota errors
  }
}

export function readCachedFileArchiveSnapshot(): CachedFileArchiveSnapshot {
  if (lastArchiveMetaMemory || lastArchiveItemsMemory) {
    const baseItems = lastArchiveItemsMemory ?? [];
    const hydrated = baseItems.map((it) => itemMemoryCache.get(it.itemId) ?? it);
    return {
      folders: lastArchiveMetaMemory?.folders ?? [],
      itemIds: lastArchiveMetaMemory?.itemIds ?? hydrated.map((it) => it.itemId),
      items: hydrated,
      hasCache: true,
    };
  }
  try {
    const raw = localStorage.getItem(FILE_ARCHIVE_CACHE_KEY);
    if (!raw) {
      return { folders: [], itemIds: [], items: [], hasCache: false };
    }
    const parsed = JSON.parse(raw) as {
      folders?: ArchiveFolderMeta[];
      itemIds?: string[];
      items?: ArchiveFileItem[];
    };
    const folders = Array.isArray(parsed.folders) ? parsed.folders : [];
    const itemIds = Array.isArray(parsed.itemIds) ? parsed.itemIds : [];
    const items = Array.isArray(parsed.items)
      ? parsed.items.map((it) => itemMemoryCache.get(it.itemId) ?? it)
      : [];
    return {
      folders,
      itemIds,
      items,
      hasCache: true,
    };
  } catch {
    return { folders: [], itemIds: [], items: [], hasCache: false };
  }
}

function sanitizeStaffCode(code: string): string {
  const cleaned = code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return cleaned.slice(0, 32) || 'STAFF';
}

function getActorIdentity(actorOverride?: { code?: string; name?: string } | null): {
  actorCode: string;
  actorName: string;
  updatedByUid: string;
} {
  const persisted = readPersistedUserSync();
  const actorCode = sanitizeStaffCode(actorOverride?.code || persisted?.code || 'ADMIN');
  const actorName =
    (actorOverride?.name || persisted?.name || actorCode).trim().slice(0, 100) || actorCode;
  const firebaseActor = auth.currentUser;
  if (firebaseActor && firebaseActor.emailVerified) {
    return {
      actorCode,
      actorName,
      updatedByUid: firebaseActor.uid,
    };
  }
  return {
    actorCode,
    actorName,
    updatedByUid: `staff_${actorCode}`,
  };
}

function getFileExtension(fileName: string): string {
  const parts = fileName.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

function stripFileExtension(fileName: string): string {
  const trimmed = fileName.trim();
  const dotIdx = trimmed.lastIndexOf('.');
  if (dotIdx > 0) {
    return trimmed.slice(0, dotIdx).trim() || trimmed;
  }
  return trimmed || 'Tài liệu lưu trữ';
}

export function detectArchiveFileCategory(
  fileName: string,
  mimeType = ''
): ArchiveFileCategory | null {
  const ext = getFileExtension(fileName);
  const mime = mimeType.toLowerCase();
  if (['xlsx', 'xls', 'csv'].includes(ext) || mime.includes('spreadsheet') || mime.includes('excel')) {
    return 'excel';
  }
  if (ext === 'pdf' || mime === 'application/pdf') {
    return 'pdf';
  }
  if (['doc', 'docx'].includes(ext) || mime.includes('msword') || mime.includes('wordprocessingml')) {
    return 'word';
  }
  if (
    ['ppt', 'pptx'].includes(ext) ||
    mime.includes('powerpoint') ||
    mime.includes('presentationml')
  ) {
    return 'powerpoint';
  }
  return null;
}

function guessOfficeMimeType(file: File, category: ArchiveFileCategory): string {
  if (file.type && file.type.trim().length > 0) {
    return file.type.trim().slice(0, 120);
  }
  const ext = getFileExtension(file.name);
  switch (ext) {
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'xls':
      return 'application/vnd.ms-excel';
    case 'csv':
      return 'text/csv';
    case 'pdf':
      return 'application/pdf';
    case 'doc':
      return 'application/msword';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'ppt':
      return 'application/vnd.ms-powerpoint';
    case 'pptx':
      return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    default:
      if (category === 'pdf') return 'application/pdf';
      if (category === 'excel') {
        return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      }
      if (category === 'word') {
        return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      }
      return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error(`Không thể đọc tệp "${file.name}".`));
      }
    };
    reader.onerror = () => reject(new Error(`Không thể đọc tệp "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

async function extractExcelPreview(file: File): Promise<{
  previews: ArchiveSheetPreview[];
  json: string;
}> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheetNames = workbook.SheetNames.slice(0, 5);
  const previews: ArchiveSheetPreview[] = [];

  for (const sheetName of sheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      raw: false,
    });
    const nonEmptyRows = rawRows.filter(
      (row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== '')
    );
    const totalRows = nonEmptyRows.length;
    const maxColsFound = nonEmptyRows.reduce(
      (max, row) => Math.max(max, Array.isArray(row) ? row.length : 0),
      0
    );
    const cappedCols = Math.min(maxColsFound, 16);
    const cappedRows = nonEmptyRows.slice(0, 120).map((row) =>
      Array.from({ length: cappedCols }, (_, idx) => {
        const val = Array.isArray(row) ? row[idx] : '';
        return String(val ?? '').trim().slice(0, 160);
      })
    );
    previews.push({
      sheetName: sheetName.slice(0, 60),
      rows: cappedRows,
      totalRows,
      totalCols: maxColsFound,
    });
  }

  let json = JSON.stringify(previews);
  while (json.length > MAX_TABLE_PREVIEW_JSON_CHARS && previews.some((s) => s.rows.length > 10)) {
    for (const s of previews) {
      if (s.rows.length > 10) {
        s.rows = s.rows.slice(0, Math.max(10, Math.floor(s.rows.length * 0.7)));
      }
    }
    json = JSON.stringify(previews);
  }
  if (json.length > MAX_TABLE_PREVIEW_JSON_CHARS) {
    return { previews: [], json: '' };
  }
  return { previews, json };
}

function parseTablePreviewJson(raw: unknown): ArchiveSheetPreview[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s) => s && typeof s === 'object' && Array.isArray(s.rows))
      .map((s) => ({
        sheetName: String(s.sheetName || 'Sheet 1'),
        rows: (s.rows as unknown[]).map((r) =>
          Array.isArray(r) ? r.map((c) => String(c ?? '')) : []
        ),
        totalRows: Number(s.totalRows) || (s.rows as unknown[]).length,
        totalCols: Number(s.totalCols) || 0,
      }));
  } catch {
    return [];
  }
}

function parseFolders(raw: unknown): ArchiveFolderMeta[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const folders: ArchiveFolderMeta[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Partial<ArchiveFolderMeta>;
    const folderId = typeof obj.folderId === 'string' ? obj.folderId.trim() : '';
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    const createdAtIso =
      typeof obj.createdAtIso === 'string' && obj.createdAtIso.length >= 10
        ? obj.createdAtIso.slice(0, 64)
        : new Date().toISOString();
    if (
      !folderId ||
      folderId.length > 64 ||
      !/^[a-zA-Z0-9_-]+$/.test(folderId) ||
      !name ||
      seen.has(folderId)
    ) {
      continue;
    }
    seen.add(folderId);
    folders.push({
      folderId,
      name: name.slice(0, 120),
      createdAtIso,
    });
    if (folders.length >= MAX_ARCHIVE_FOLDERS) break;
  }
  return folders;
}

function generateFolderId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `fld_${Date.now().toString(36)}_${rand}`;
}

function generateArchiveItemId(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `ht23_fa_${ts}_${rand}`;
}

export function subscribeFileArchiveMeta(
  onMeta: (meta: FileArchiveMeta) => void,
  onError?: (error: FirestoreError) => void
): () => void {
  const metaRef = doc(db, META_COLLECTION, STORE_ID);
  return onSnapshot(
    metaRef,
    (snap) => {
      if (!snap.exists()) {
        const emptyMeta: FileArchiveMeta = { folders: [], itemIds: [], revision: 0 };
        persistFileArchiveSnapshot(emptyMeta, []);
        onMeta(emptyMeta);
        return;
      }
      const data = snap.data();
      const rawIds = Array.isArray(data.itemIds)
        ? data.itemIds.filter(
            (id): id is string => typeof id === 'string' && id.startsWith('ht23_fa_')
          )
        : [];
      const parsedMeta: FileArchiveMeta = {
        folders: parseFolders(data.folders),
        itemIds: rawIds,
        revision: typeof data.revision === 'number' ? data.revision : 1,
      };
      persistFileArchiveSnapshot(parsedMeta, null);
      onMeta(parsedMeta);
    },
    (err) => {
      onError?.(err);
    }
  );
}

const inFlightArchivePayload = new Map<string, Promise<ArchiveFileItem>>();

async function mapWithConcurrency<T, R>(
  list: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (list.length === 0) return [];
  const results = new Array<R>(list.length);
  let cursor = 0;
  const workerCount = Math.min(limit, list.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < list.length) {
        const idx = cursor++;
        results[idx] = await worker(list[idx], idx);
      }
    })
  );
  return results;
}

async function fetchSingleArchiveItem(
  itemId: string,
  includeChunks = false
): Promise<ArchiveFileItem | null> {
  const cached = itemMemoryCache.get(itemId);
  if (cached && (!includeChunks || cached.chunkCount <= 0 || cached.dataUrl.length > 0)) {
    return cached;
  }

  const itemRef = doc(db, ITEMS_COLLECTION, itemId);
  try {
    const snap = await getDoc(itemRef);
    if (!snap.exists()) return null;
    const d = snap.data();
    const chunkCount = typeof d.chunkCount === 'number' ? d.chunkCount : 0;
    let fullDataUrl = typeof d.inlineData === 'string' ? d.inlineData : '';

    if (includeChunks && chunkCount > 0 && !fullDataUrl) {
      const chunkSnaps = await mapWithConcurrency(
        Array.from({ length: chunkCount }, (_, idx) => idx),
        4,
        (idx) => getDoc(doc(db, CHUNKS_COLLECTION, `${itemId}_${idx}`))
      );
      fullDataUrl = chunkSnaps
        .map((cs) => (cs.exists() && typeof cs.data().data === 'string' ? cs.data().data : ''))
        .join('');
    } else if (cached && cached.dataUrl) {
      fullDataUrl = cached.dataUrl;
    }

    const rawCat = d.fileCategory;
    const fileCategory: ArchiveFileCategory =
      rawCat === 'excel' || rawCat === 'pdf' || rawCat === 'word' || rawCat === 'powerpoint'
        ? rawCat
        : detectArchiveFileCategory(String(d.fileName || ''), String(d.mimeType || '')) || 'pdf';

    const item: ArchiveFileItem = {
      itemId: String(d.itemId || itemId),
      folderId: String(d.folderId || 'general'),
      fileCategory,
      title: String(d.title || d.fileName || 'Tài liệu'),
      fileName: String(d.fileName || 'file'),
      mimeType: String(d.mimeType || 'application/octet-stream'),
      fileSize: typeof d.fileSize === 'number' ? d.fileSize : 0,
      chunkCount,
      dataUrl: fullDataUrl,
      tablePreview: parseTablePreviewJson(d.tablePreviewJson),
      note: typeof d.note === 'string' ? d.note : '',
      uploadedByName: String(d.uploadedByName || 'HT23'),
      uploadedByCode: String(d.uploadedByCode || 'STAFF'),
      createdAtIso: String(d.createdAtIso || new Date().toISOString()),
    };

    itemMemoryCache.set(itemId, item);
    return item;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${ITEMS_COLLECTION}/${itemId}`);
  }
}

export async function ensureArchiveItemPayload(
  item: ArchiveFileItem
): Promise<ArchiveFileItem> {
  if (item.dataUrl || item.chunkCount <= 0) {
    return item;
  }
  const cached = itemMemoryCache.get(item.itemId);
  if (cached && cached.dataUrl) {
    return cached;
  }
  const existingPromise = inFlightArchivePayload.get(item.itemId);
  if (existingPromise) {
    return existingPromise;
  }

  const loadPromise = (async () => {
    try {
      const chunkSnaps = await mapWithConcurrency(
        Array.from({ length: item.chunkCount }, (_, idx) => idx),
        4,
        (idx) => getDoc(doc(db, CHUNKS_COLLECTION, `${item.itemId}_${idx}`))
      );
      const fullDataUrl = chunkSnaps
        .map((cs) => (cs.exists() && typeof cs.data().data === 'string' ? cs.data().data : ''))
        .join('');
      const hydrated: ArchiveFileItem = {
        ...item,
        dataUrl: fullDataUrl,
      };
      itemMemoryCache.set(item.itemId, hydrated);
      return hydrated;
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.GET,
        `${CHUNKS_COLLECTION}/${item.itemId}_0`
      );
    } finally {
      inFlightArchivePayload.delete(item.itemId);
    }
  })();

  inFlightArchivePayload.set(item.itemId, loadPromise);
  return loadPromise;
}

export async function fetchArchiveItemsByIds(
  itemIds: string[],
  options?: { forceRefresh?: boolean; includeChunks?: boolean }
): Promise<ArchiveFileItem[]> {
  if (options?.forceRefresh) {
    itemMemoryCache.clear();
  }
  if (itemIds.length === 0) {
    persistFileArchiveSnapshot(null, []);
    return [];
  }
  const includeChunks = Boolean(options?.includeChunks);
  const results = await mapWithConcurrency(itemIds, 6, (id) =>
    fetchSingleArchiveItem(id, includeChunks)
  );
  const validItems = results.filter((item): item is ArchiveFileItem => item !== null);
  persistFileArchiveSnapshot(null, validItems);
  return validItems;
}

export async function createArchiveFolder(
  name: string,
  actor?: { code?: string; name?: string } | null
): Promise<ArchiveFolderMeta> {
  const cleanedName = name.trim().slice(0, 120);
  if (!cleanedName) {
    throw new Error('Tên mục nhỏ không được để trống.');
  }
  const { actorCode, actorName, updatedByUid } = getActorIdentity(actor);
  const metaRef = doc(db, META_COLLECTION, STORE_ID);
  const metaSnap = await getDoc(metaRef);
  const existingFolders = metaSnap.exists() ? parseFolders(metaSnap.data().folders) : [];

  if (existingFolders.length >= MAX_ARCHIVE_FOLDERS) {
    throw new Error(`Tối đa ${MAX_ARCHIVE_FOLDERS} mục nhỏ. Vui lòng xóa bớt mục cũ.`);
  }

  const newFolder: ArchiveFolderMeta = {
    folderId: generateFolderId(),
    name: cleanedName,
    createdAtIso: new Date().toISOString(),
  };
  const nextFolders = [...existingFolders, newFolder];

  try {
    if (metaSnap.exists()) {
      const currentRevision =
        typeof metaSnap.data().revision === 'number' ? metaSnap.data().revision : 1;
      await updateDoc(metaRef, {
        folders: nextFolders,
        revision: currentRevision + 1,
        updatedByCode: actorCode,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      const batch = writeBatch(db);
      batch.set(metaRef, {
        storeId: STORE_ID,
        folders: nextFolders,
        itemIds: [],
        revision: 1,
        updatedByCode: actorCode,
        updatedByUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    }

    void publishActivityNotification({
      actor: { code: actorCode, name: actorName },
      module: 'file_archive',
      actionText: `đã tạo mục lưu trữ "${cleanedName}"`,
      detail: 'Lưu trữ file',
    });

    return newFolder;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${META_COLLECTION}/${STORE_ID}`);
  }
}

export async function renameArchiveFolder(
  folderId: string,
  newName: string,
  actor?: { code?: string; name?: string } | null
): Promise<string> {
  const cleanedName = newName.trim().slice(0, 120);
  if (!cleanedName) {
    throw new Error('Tên mục nhỏ không được để trống.');
  }
  const { actorCode, updatedByUid } = getActorIdentity(actor);
  const metaRef = doc(db, META_COLLECTION, STORE_ID);
  const metaSnap = await getDoc(metaRef);
  if (!metaSnap.exists()) {
    throw new Error('Không tìm thấy thư mục lưu trữ.');
  }
  const existingFolders = parseFolders(metaSnap.data().folders);
  const nextFolders = existingFolders.map((f) =>
    f.folderId === folderId ? { ...f, name: cleanedName } : f
  );
  const currentRevision =
    typeof metaSnap.data().revision === 'number' ? metaSnap.data().revision : 1;

  try {
    await updateDoc(metaRef, {
      folders: nextFolders,
      revision: currentRevision + 1,
      updatedByCode: actorCode,
      updatedByUid,
      updatedAt: serverTimestamp(),
    });
    return cleanedName;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${META_COLLECTION}/${STORE_ID}`);
  }
}

export async function deleteArchiveFolder(
  folderId: string,
  folderName: string,
  itemsInFolder: Array<Pick<ArchiveFileItem, 'itemId' | 'chunkCount'>>,
  actor?: { code?: string; name?: string } | null
): Promise<void> {
  const { actorCode, actorName, updatedByUid } = getActorIdentity(actor);
  const metaRef = doc(db, META_COLLECTION, STORE_ID);
  const metaSnap = await getDoc(metaRef);
  if (!metaSnap.exists()) return;

  const existingIds: string[] = Array.isArray(metaSnap.data().itemIds)
    ? (metaSnap.data().itemIds as unknown[]).filter(
        (id: unknown): id is string => typeof id === 'string'
      )
    : [];
  const existingFolders = parseFolders(metaSnap.data().folders);
  const currentRevision =
    typeof metaSnap.data().revision === 'number' ? metaSnap.data().revision : 1;

  const removeSet = new Set(itemsInFolder.map((i) => i.itemId));
  const nextIds = existingIds.filter((id) => !removeSet.has(id));
  const nextFolders = existingFolders.filter((f) => f.folderId !== folderId);

  const batch = writeBatch(db);
  batch.update(metaRef, {
    folders: nextFolders,
    itemIds: nextIds,
    revision: currentRevision + 1,
    updatedByCode: actorCode,
    updatedByUid,
    updatedAt: serverTimestamp(),
  });
  for (const item of itemsInFolder) {
    batch.delete(doc(db, ITEMS_COLLECTION, item.itemId));
    for (let idx = 0; idx < item.chunkCount; idx += 1) {
      batch.delete(doc(db, CHUNKS_COLLECTION, `${item.itemId}_${idx}`));
    }
  }

  try {
    await batch.commit();
    for (const item of itemsInFolder) {
      itemMemoryCache.delete(item.itemId);
    }
    void publishActivityNotification({
      actor: { code: actorCode, name: actorName },
      module: 'file_archive',
      actionText: `đã xóa mục lưu trữ "${folderName}"`,
      detail: itemsInFolder.length > 0 ? `Gồm ${itemsInFolder.length} file` : 'Mục trống',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${META_COLLECTION}/${STORE_ID}`);
  }
}

interface PreparedArchiveUpload {
  itemId: string;
  fileCategory: ArchiveFileCategory;
  title: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  dataUrl: string;
  inlineData: string;
  chunks: string[];
  tablePreview: ArchiveSheetPreview[];
  tablePreviewJson: string;
}

async function prepareArchiveFile(file: File): Promise<PreparedArchiveUpload> {
  const category = detectArchiveFileCategory(file.name, file.type);
  if (!category) {
    throw new Error(
      `File "${file.name}" không đúng định dạng hỗ trợ. Chỉ chấp nhận Excel (.xlsx, .xls, .csv), PDF (.pdf), Word (.doc, .docx), PowerPoint (.ppt, .pptx).`
    );
  }

  const fileName = (file.name || 'tai-lieu').trim().slice(0, 240);
  const title = stripFileExtension(fileName).slice(0, 200);
  const fileSize = Math.min(50_000_000, Math.max(0, Math.round(file.size || 0)));
  const mimeType = guessOfficeMimeType(file, category);

  let tablePreview: ArchiveSheetPreview[] = [];
  let tablePreviewJson = '';
  if (category === 'excel') {
    try {
      const parsed = await extractExcelPreview(file);
      tablePreview = parsed.previews;
      tablePreviewJson = parsed.json;
    } catch {
      // Keep original Excel binary even if sheet preview extraction fails
    }
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  let dataUrl = '';
  if (rawDataUrl.length <= MAX_CHUNKED_DATA_CHARS) {
    dataUrl = rawDataUrl;
  } else if (tablePreview.length > 0) {
    dataUrl = '';
  } else {
    throw new Error(
      `File "${file.name}" vượt quá giới hạn 3,6 MB mỗi tệp trên đám mây. Vui lòng nén nhỏ lại trước khi tải lên.`
    );
  }

  let inlineData = '';
  const chunks: string[] = [];
  if (dataUrl.length <= INLINE_DATA_MAX_CHARS) {
    inlineData = dataUrl;
  } else {
    for (let offset = 0; offset < dataUrl.length; offset += CHUNK_SIZE_CHARS) {
      chunks.push(dataUrl.slice(offset, offset + CHUNK_SIZE_CHARS));
    }
    if (chunks.length > MAX_CHUNKS) {
      throw new Error(
        `File "${file.name}" vượt quá giới hạn dung lượng (tối đa 3,6 MB). Vui lòng nén lại trước khi tải lên.`
      );
    }
  }

  return {
    itemId: generateArchiveItemId(),
    fileCategory: category,
    title: title || 'Tài liệu lưu trữ',
    fileName,
    mimeType: mimeType.slice(0, 120),
    fileSize,
    dataUrl,
    inlineData,
    chunks,
    tablePreview,
    tablePreviewJson,
  };
}

export async function uploadArchiveFiles(
  files: File[],
  folderId: string,
  actor?: { code?: string; name?: string } | null,
  note = '',
  fallbackFolderName = 'Tài liệu chung'
): Promise<{ items: ArchiveFileItem[]; resolvedFolder: ArchiveFolderMeta | null }> {
  if (files.length === 0) return { items: [], resolvedFolder: null };
  const { actorCode, actorName, updatedByUid } = getActorIdentity(actor);

  const metaRef = doc(db, META_COLLECTION, STORE_ID);
  const metaSnap = await getDoc(metaRef);
  const existingIds: string[] =
    metaSnap.exists() && Array.isArray(metaSnap.data().itemIds)
      ? (metaSnap.data().itemIds as unknown[]).filter(
          (id: unknown): id is string => typeof id === 'string'
        )
      : [];
  const existingFolders = metaSnap.exists() ? parseFolders(metaSnap.data().folders) : [];
  const existingRevision =
    metaSnap.exists() && typeof metaSnap.data().revision === 'number'
      ? metaSnap.data().revision
      : 0;

  if (existingIds.length + files.length > MAX_ARCHIVE_ITEMS) {
    throw new Error(
      `Kho lưu trữ tối đa ${MAX_ARCHIVE_ITEMS} file (hiện có ${existingIds.length} file). Vui lòng xóa bớt file cũ.`
    );
  }

  const prepared: PreparedArchiveUpload[] = [];
  for (const file of files) {
    prepared.push(await prepareArchiveFile(file));
  }

  let targetFolderId = folderId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  let nextFolders = existingFolders;
  let resolvedFolder = existingFolders.find((f) => f.folderId === targetFolderId) || null;

  if (!resolvedFolder) {
    const newFolder: ArchiveFolderMeta = {
      folderId: targetFolderId || generateFolderId(),
      name: fallbackFolderName.trim().slice(0, 120) || 'Tài liệu chung',
      createdAtIso: new Date().toISOString(),
    };
    targetFolderId = newFolder.folderId;
    resolvedFolder = newFolder;
    nextFolders = [...existingFolders, newFolder].slice(0, MAX_ARCHIVE_FOLDERS);
  }

  const cleanNote = note.trim().slice(0, 500);
  const createdAtIso = new Date().toISOString();
  const nextIds = [...prepared.map((p) => p.itemId), ...existingIds];

  const batch = writeBatch(db);
  if (metaSnap.exists()) {
    batch.update(metaRef, {
      folders: nextFolders,
      itemIds: nextIds,
      revision: existingRevision + 1,
      updatedByCode: actorCode,
      updatedByUid,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(metaRef, {
      storeId: STORE_ID,
      folders: nextFolders,
      itemIds: nextIds,
      revision: 1,
      updatedByCode: actorCode,
      updatedByUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const createdItems: ArchiveFileItem[] = [];
  for (const p of prepared) {
    const itemRef = doc(db, ITEMS_COLLECTION, p.itemId);
    batch.set(itemRef, {
      itemId: p.itemId,
      storeId: STORE_ID,
      folderId: targetFolderId,
      fileCategory: p.fileCategory,
      title: p.title,
      fileName: p.fileName,
      mimeType: p.mimeType,
      fileSize: p.fileSize,
      chunkCount: p.chunks.length,
      inlineData: p.inlineData,
      tablePreviewJson: p.tablePreviewJson,
      note: cleanNote,
      uploadedByName: actorName,
      uploadedByCode: actorCode,
      createdAtIso,
      updatedByCode: actorCode,
      updatedByUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    p.chunks.forEach((chunkData, chunkIndex) => {
      const chunkId = `${p.itemId}_${chunkIndex}`;
      batch.set(doc(db, CHUNKS_COLLECTION, chunkId), {
        chunkId,
        itemId: p.itemId,
        storeId: STORE_ID,
        chunkIndex,
        data: chunkData,
        updatedByUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    const hydrated: ArchiveFileItem = {
      itemId: p.itemId,
      folderId: targetFolderId,
      fileCategory: p.fileCategory,
      title: p.title,
      fileName: p.fileName,
      mimeType: p.mimeType,
      fileSize: p.fileSize,
      chunkCount: p.chunks.length,
      dataUrl: p.dataUrl,
      tablePreview: p.tablePreview,
      note: cleanNote,
      uploadedByName: actorName,
      uploadedByCode: actorCode,
      createdAtIso,
    };
    itemMemoryCache.set(p.itemId, hydrated);
    createdItems.push(hydrated);
  }

  try {
    await batch.commit();
  } catch (error) {
    for (const p of prepared) {
      itemMemoryCache.delete(p.itemId);
    }
    handleFirestoreError(error, OperationType.WRITE, `${META_COLLECTION}/${STORE_ID}`);
  }

  void publishActivityNotification({
    actor: { code: actorCode, name: actorName },
    module: 'file_archive',
    actionText: `đã tải lên ${createdItems.length} file vào mục "${resolvedFolder.name}"`,
    detail: createdItems.map((i) => i.fileName).slice(0, 3).join(', '),
    target: {
      subTab: resolvedFolder.folderId,
      recordId: createdItems[0]?.itemId,
      searchQuery: createdItems[0]?.title || createdItems[0]?.fileName,
    },
  });

  return { items: createdItems, resolvedFolder };
}

export async function updateArchiveFileMeta(
  itemId: string,
  updates: { title?: string; folderId?: string; note?: string },
  actor?: { code?: string; name?: string } | null
): Promise<void> {
  const { actorCode, updatedByUid } = getActorIdentity(actor);
  const payload: Record<string, unknown> = {
    updatedByCode: actorCode,
    updatedByUid,
    updatedAt: serverTimestamp(),
  };

  if (typeof updates.title === 'string') {
    const cleanTitle = updates.title.trim().slice(0, 200);
    if (!cleanTitle) throw new Error('Tên file không được để trống.');
    payload.title = cleanTitle;
  }
  if (typeof updates.folderId === 'string') {
    const cleanFolderId = updates.folderId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    if (!cleanFolderId) throw new Error('Mục đích không hợp lệ.');
    payload.folderId = cleanFolderId;
  }
  if (typeof updates.note === 'string') {
    payload.note = updates.note.trim().slice(0, 500);
  }

  try {
    await updateDoc(doc(db, ITEMS_COLLECTION, itemId), payload);
    const cached = itemMemoryCache.get(itemId);
    if (cached) {
      itemMemoryCache.set(itemId, {
        ...cached,
        ...(typeof payload.title === 'string' ? { title: payload.title } : {}),
        ...(typeof payload.folderId === 'string' ? { folderId: payload.folderId } : {}),
        ...(typeof payload.note === 'string' ? { note: payload.note } : {}),
      });
    }

    try {
      const metaRef = doc(db, META_COLLECTION, STORE_ID);
      const metaSnap = await getDoc(metaRef);
      if (metaSnap.exists()) {
        const currentRevision =
          typeof metaSnap.data().revision === 'number' ? metaSnap.data().revision : 1;
        await updateDoc(metaRef, {
          revision: currentRevision + 1,
          updatedByCode: actorCode,
          updatedByUid,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // non-fatal
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${ITEMS_COLLECTION}/${itemId}`);
  }
}

export async function deleteArchiveFile(
  item: Pick<ArchiveFileItem, 'itemId' | 'chunkCount' | 'title'>,
  actor?: { code?: string; name?: string } | null
): Promise<void> {
  const { actorCode, actorName, updatedByUid } = getActorIdentity(actor);
  const metaRef = doc(db, META_COLLECTION, STORE_ID);
  const metaSnap = await getDoc(metaRef);
  const currentIds: string[] =
    metaSnap.exists() && Array.isArray(metaSnap.data().itemIds)
      ? (metaSnap.data().itemIds as unknown[]).filter(
          (id: unknown): id is string => typeof id === 'string'
        )
      : [];
  const currentRevision =
    metaSnap.exists() && typeof metaSnap.data().revision === 'number'
      ? metaSnap.data().revision
      : 1;
  const nextIds = currentIds.filter((id) => id !== item.itemId);

  const batch = writeBatch(db);
  if (metaSnap.exists()) {
    batch.update(metaRef, {
      itemIds: nextIds,
      revision: currentRevision + 1,
      updatedByCode: actorCode,
      updatedByUid,
      updatedAt: serverTimestamp(),
    });
  }
  batch.delete(doc(db, ITEMS_COLLECTION, item.itemId));
  for (let idx = 0; idx < item.chunkCount; idx += 1) {
    batch.delete(doc(db, CHUNKS_COLLECTION, `${item.itemId}_${idx}`));
  }

  try {
    await batch.commit();
    itemMemoryCache.delete(item.itemId);
    void publishActivityNotification({
      actor: { code: actorCode, name: actorName },
      module: 'file_archive',
      actionText: 'đã xóa file lưu trữ',
      detail: item.title,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${ITEMS_COLLECTION}/${item.itemId}`);
  }
}
