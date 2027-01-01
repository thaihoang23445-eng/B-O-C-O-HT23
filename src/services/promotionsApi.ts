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
import type {
  GroupedPromotionSection,
  ProcedureGroupMeta,
  PromotionItem,
  PromotionItemKind,
  PromotionSection,
  PromotionSheetPreview,
  PromotionsMeta,
} from '../types/promotion';

const STORE_ID = 'ht23';
const META_COLLECTION = 'store_promotions_meta';
const ITEMS_COLLECTION = 'store_promotion_items';
const CHUNKS_COLLECTION = 'store_promotion_chunks';

const MAX_PROMOTION_ITEMS = 120;
const MAX_PROCEDURE_GROUPS = 40;
const INLINE_DATA_MAX_CHARS = 620_000;
const CHUNK_SIZE_CHARS = 620_000;
const MAX_CHUNKS = 6;
const MAX_CHUNKED_DATA_CHARS = CHUNK_SIZE_CHARS * MAX_CHUNKS; // ~3.72M chars (~2.75 MB binary)
const MAX_TABLE_PREVIEW_JSON_CHARS = 150_000;
const MAX_TEXT_PREVIEW_CHARS = 75_000;

const itemMemoryCache = new Map<string, PromotionItem>();
const PROMOTIONS_CACHE_KEY = 'ht23_promotions_cache_v1';

interface CachedPromotionsSnapshot {
  itemIds: string[];
  promoGroups: ProcedureGroupMeta[];
  afterSalesGroups: ProcedureGroupMeta[];
  regulationGroups: ProcedureGroupMeta[];
  procedureGroups: ProcedureGroupMeta[];
  storeRuleGroups: ProcedureGroupMeta[];
  priceListGroups: ProcedureGroupMeta[];
  items: PromotionItem[];
  hasCache: boolean;
}

let lastPromotionsMetaMemory: PromotionsMeta | null = null;
let lastPromotionsItemsMemory: PromotionItem[] | null = null;

function persistPromotionsSnapshot(meta: PromotionsMeta | null, items: PromotionItem[] | null) {
  if (meta) lastPromotionsMetaMemory = meta;
  if (items) lastPromotionsItemsMemory = items;
  try {
    const resolvedMeta = meta ?? lastPromotionsMetaMemory;
    const sourceItems = items ?? lastPromotionsItemsMemory ?? [];
    // Keep lightweight metadata + small inline thumbnails under 60KB to stay well within localStorage quota
    let totalDataChars = 0;
    const MAX_TOTAL_DATA_CHARS = 900_000;
    const compactItems = sourceItems.slice(0, MAX_PROMOTION_ITEMS).map((it) => {
      let cachedDataUrl = '';
      if (it.dataUrl && it.dataUrl.length <= 120_000 && totalDataChars + it.dataUrl.length <= MAX_TOTAL_DATA_CHARS) {
        cachedDataUrl = it.dataUrl;
        totalDataChars += it.dataUrl.length;
      }
      return {
        ...it,
        dataUrl: cachedDataUrl,
        textPreview: it.textPreview ? it.textPreview.slice(0, 4000) : '',
        tablePreview: it.tablePreview.slice(0, 2).map((s) => ({
          ...s,
          rows: s.rows.slice(0, 20),
        })),
      };
    });
    localStorage.setItem(
      PROMOTIONS_CACHE_KEY,
      JSON.stringify({
        itemIds: resolvedMeta?.itemIds ?? compactItems.map((it) => it.itemId),
        promoGroups: resolvedMeta?.promoGroups ?? [],
        afterSalesGroups: resolvedMeta?.afterSalesGroups ?? [],
        regulationGroups: resolvedMeta?.regulationGroups ?? [],
        procedureGroups: resolvedMeta?.procedureGroups ?? [],
        storeRuleGroups: resolvedMeta?.storeRuleGroups ?? [],
        priceListGroups: resolvedMeta?.priceListGroups ?? [],
        items: compactItems,
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

export function readCachedPromotionsSnapshot(): CachedPromotionsSnapshot {
  if (lastPromotionsMetaMemory || lastPromotionsItemsMemory) {
    const baseItems = lastPromotionsItemsMemory ?? [];
    const hydrated = baseItems.map((it) => itemMemoryCache.get(it.itemId) ?? it);
    return {
      itemIds: lastPromotionsMetaMemory?.itemIds ?? hydrated.map((it) => it.itemId),
      promoGroups: lastPromotionsMetaMemory?.promoGroups ?? [],
      afterSalesGroups: lastPromotionsMetaMemory?.afterSalesGroups ?? [],
      regulationGroups: lastPromotionsMetaMemory?.regulationGroups ?? [],
      procedureGroups: lastPromotionsMetaMemory?.procedureGroups ?? [],
      storeRuleGroups: lastPromotionsMetaMemory?.storeRuleGroups ?? [],
      priceListGroups: lastPromotionsMetaMemory?.priceListGroups ?? [],
      items: hydrated,
      hasCache: true,
    };
  }
  try {
    const raw = localStorage.getItem(PROMOTIONS_CACHE_KEY);
    if (!raw) {
      return {
        itemIds: [],
        promoGroups: [],
        afterSalesGroups: [],
        regulationGroups: [],
        procedureGroups: [],
        storeRuleGroups: [],
        priceListGroups: [],
        items: [],
        hasCache: false,
      };
    }
    const parsed = JSON.parse(raw) as Partial<CachedPromotionsSnapshot>;
    const items = Array.isArray(parsed.items)
      ? parsed.items.map((it) => itemMemoryCache.get(it.itemId) ?? it)
      : [];
    return {
      itemIds: Array.isArray(parsed.itemIds) ? parsed.itemIds : items.map((it) => it.itemId),
      promoGroups: Array.isArray(parsed.promoGroups) ? parsed.promoGroups : [],
      afterSalesGroups: Array.isArray(parsed.afterSalesGroups) ? parsed.afterSalesGroups : [],
      regulationGroups: Array.isArray(parsed.regulationGroups) ? parsed.regulationGroups : [],
      procedureGroups: Array.isArray(parsed.procedureGroups) ? parsed.procedureGroups : [],
      storeRuleGroups: Array.isArray(parsed.storeRuleGroups) ? parsed.storeRuleGroups : [],
      priceListGroups: Array.isArray(parsed.priceListGroups) ? parsed.priceListGroups : [],
      items,
      hasCache: true,
    };
  } catch {
    return {
      itemIds: [],
      promoGroups: [],
      afterSalesGroups: [],
      regulationGroups: [],
      procedureGroups: [],
      storeRuleGroups: [],
      priceListGroups: [],
      items: [],
      hasCache: false,
    };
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

function generatePromotionItemId(): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `ht23_pm_${ts}_${rand}`;
}

function stripFileExtension(fileName: string): string {
  const trimmed = fileName.trim();
  const dotIdx = trimmed.lastIndexOf('.');
  if (dotIdx > 0) {
    return trimmed.slice(0, dotIdx).trim() || trimmed;
  }
  return trimmed || 'Tài liệu khuyến mãi';
}

function getFileExtension(fileName: string): string {
  const parts = fileName.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

function guessMimeType(file: File): string {
  if (file.type && file.type.trim().length > 0) {
    return file.type.trim().slice(0, 120);
  }
  const ext = getFileExtension(file.name);
  switch (ext) {
    case 'pdf':
      return 'application/pdf';
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'xls':
      return 'application/vnd.ms-excel';
    case 'csv':
      return 'text/csv';
    case 'txt':
      return 'text/plain';
    case 'md':
      return 'text/markdown';
    case 'doc':
      return 'application/msword';
    case 'docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case 'ppt':
      return 'application/vnd.ms-powerpoint';
    case 'pptx':
      return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    default:
      return 'application/octet-stream';
  }
}

function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  const ext = getFileExtension(file.name);
  return ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'heic'].includes(ext);
}

function isSpreadsheetFile(file: File): boolean {
  const ext = getFileExtension(file.name);
  return ['xlsx', 'xls', 'csv'].includes(ext);
}

function isPlainTextFile(file: File): boolean {
  const ext = getFileExtension(file.name);
  return (
    file.type.startsWith('text/') ||
    ['txt', 'md', 'json', 'log', 'xml', 'html'].includes(ext)
  );
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error(`Không thể đọc tệp ${file.name}`));
      }
    };
    reader.onerror = () => reject(new Error(`Không thể đọc tệp ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể giải mã hình ảnh này.'));
    img.src = src;
  });
}

async function compressImageToDataUrl(file: File): Promise<{ dataUrl: string; mimeType: string }> {
  const rawDataUrl = await readFileAsDataUrl(file);
  // Keep small GIFs or small images untouched if already compact
  if (rawDataUrl.length <= INLINE_DATA_MAX_CHARS && file.type === 'image/gif') {
    return { dataUrl: rawDataUrl, mimeType: 'image/gif' };
  }

  const img = await loadImageElement(rawDataUrl);
  const dimensionSteps = [1600, 1280, 1024, 820];
  const qualitySteps = [0.86, 0.74, 0.62, 0.5];

  for (const maxDim of dimensionSteps) {
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const targetW = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const targetH = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) break;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // If PNG is compact at full resolution, keep PNG for sharp text/graphics
    if (file.type === 'image/png' && maxDim === 1600) {
      const pngUrl = canvas.toDataURL('image/png');
      if (pngUrl.length <= INLINE_DATA_MAX_CHARS) {
        return { dataUrl: pngUrl, mimeType: 'image/png' };
      }
    }

    for (const q of qualitySteps) {
      const jpegUrl = canvas.toDataURL('image/jpeg', q);
      if (jpegUrl.length <= INLINE_DATA_MAX_CHARS) {
        return { dataUrl: jpegUrl, mimeType: 'image/jpeg' };
      }
    }
  }

  // Fallback: even if still slightly larger, allow chunking up to MAX_CHUNKED_DATA_CHARS
  if (rawDataUrl.length <= MAX_CHUNKED_DATA_CHARS) {
    return { dataUrl: rawDataUrl, mimeType: guessMimeType(file) };
  }

  throw new Error(
    `Ảnh "${file.name}" có dung lượng quá lớn để lưu trữ. Vui lòng chọn ảnh nhỏ hơn.`
  );
}

async function extractSpreadsheetPreview(file: File): Promise<{
  previews: PromotionSheetPreview[];
  json: string;
}> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheetNames = workbook.SheetNames.slice(0, 5);
  const previews: PromotionSheetPreview[] = [];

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
  // Trim rows progressively if JSON exceeds Firestore safety limit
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

function parseTablePreviewJson(raw: unknown): PromotionSheetPreview[] {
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

function parseProcedureGroups(raw: unknown): ProcedureGroupMeta[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const groups: ProcedureGroupMeta[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rawId = typeof (entry as { groupId?: unknown }).groupId === 'string'
      ? (entry as { groupId: string }).groupId.trim()
      : '';
    const rawName = typeof (entry as { name?: unknown }).name === 'string'
      ? (entry as { name: string }).name.trim()
      : '';
    if (
      !rawId ||
      rawId.length > 64 ||
      !/^[a-zA-Z0-9_-]+$/.test(rawId) ||
      !rawName ||
      seen.has(rawId)
    ) {
      continue;
    }
    seen.add(rawId);
    groups.push({
      groupId: rawId,
      name: rawName.slice(0, 200),
    });
    if (groups.length >= MAX_PROCEDURE_GROUPS) break;
  }
  return groups;
}

function isGroupedSection(section: PromotionSection): section is GroupedPromotionSection {
  return (
    section === 'promo' ||
    section === 'after_sales' ||
    section === 'regulations' ||
    section === 'procedures' ||
    section === 'store_rules' ||
    section === 'price_lists'
  );
}

function getGroupsFieldKey(
  section: GroupedPromotionSection
):
  | 'promoGroups'
  | 'afterSalesGroups'
  | 'regulationGroups'
  | 'procedureGroups'
  | 'storeRuleGroups'
  | 'priceListGroups' {
  if (section === 'promo') return 'promoGroups';
  if (section === 'after_sales') return 'afterSalesGroups';
  if (section === 'regulations') return 'regulationGroups';
  if (section === 'store_rules') return 'storeRuleGroups';
  if (section === 'price_lists') return 'priceListGroups';
  return 'procedureGroups';
}

function getGroupedSectionLabel(section: GroupedPromotionSection): string {
  if (section === 'promo') return 'CTKM';
  if (section === 'after_sales') return 'Hậu mãi';
  if (section === 'regulations') return 'Quy định';
  if (section === 'store_rules') return 'Quy định cửa hàng';
  if (section === 'price_lists') return 'Các bảng giá';
  return 'Quy trình';
}

export function subscribePromotionsMeta(
  onMeta: (meta: PromotionsMeta) => void,
  onError?: (error: FirestoreError) => void
): () => void {
  const metaRef = doc(db, META_COLLECTION, STORE_ID);
  return onSnapshot(
    metaRef,
    (snap) => {
      if (!snap.exists()) {
        const emptyMeta: PromotionsMeta = {
          itemIds: [],
          promoGroups: [],
          afterSalesGroups: [],
          regulationGroups: [],
          procedureGroups: [],
          storeRuleGroups: [],
          priceListGroups: [],
          revision: 0,
        };
        persistPromotionsSnapshot(emptyMeta, []);
        onMeta(emptyMeta);
        return;
      }
      const data = snap.data();
      const rawIds = Array.isArray(data.itemIds)
        ? data.itemIds.filter((id): id is string => typeof id === 'string' && id.startsWith('ht23_pm_'))
        : [];
      const parsedMeta: PromotionsMeta = {
        itemIds: rawIds,
        promoGroups: parseProcedureGroups(data.promoGroups),
        afterSalesGroups: parseProcedureGroups(data.afterSalesGroups),
        regulationGroups: parseProcedureGroups(data.regulationGroups),
        procedureGroups: parseProcedureGroups(data.procedureGroups),
        storeRuleGroups: parseProcedureGroups(data.storeRuleGroups),
        priceListGroups: parseProcedureGroups(data.priceListGroups),
        revision: typeof data.revision === 'number' ? data.revision : 1,
      };
      persistPromotionsSnapshot(parsedMeta, null);
      onMeta(parsedMeta);
    },
    (err) => {
      onError?.(err);
    }
  );
}

const inFlightPromotionPayload = new Map<string, Promise<PromotionItem>>();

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

async function fetchSinglePromotionItem(
  itemId: string,
  includeChunks = false
): Promise<PromotionItem | null> {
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

    const rawSection = d.section;
    const section: PromotionSection =
      rawSection === 'after_sales' ||
      rawSection === 'regulations' ||
      rawSection === 'procedures' ||
      rawSection === 'store_rules' ||
      rawSection === 'price_lists'
        ? rawSection
        : 'promo';

    const resolvedItemId = String(d.itemId || itemId);
    const resolvedTitle = String(d.title || d.fileName || 'Tài liệu');
    const rawGroupId =
      typeof d.groupId === 'string' && d.groupId.trim().length > 0
        ? d.groupId.trim()
        : undefined;
    const rawGroupName =
      typeof d.groupName === 'string' && d.groupName.trim().length > 0
        ? d.groupName.trim()
        : undefined;

    const effectiveKind: PromotionItemKind = d.kind === 'image' ? 'image' : 'file';
    const shouldHaveGroup =
      isGroupedSection(section) && (section !== 'promo' || effectiveKind === 'image');

    const item: PromotionItem = {
      itemId: resolvedItemId,
      kind: effectiveKind,
      section,
      ...(shouldHaveGroup
        ? {
            groupId: rawGroupId || resolvedItemId,
            groupName: rawGroupName || resolvedTitle,
          }
        : {}),
      title: resolvedTitle,
      fileName: String(d.fileName || 'file'),
      mimeType: String(d.mimeType || 'application/octet-stream'),
      fileSize: typeof d.fileSize === 'number' ? d.fileSize : 0,
      chunkCount,
      dataUrl: fullDataUrl,
      tablePreview: parseTablePreviewJson(d.tablePreviewJson),
      textPreview: typeof d.textPreview === 'string' ? d.textPreview : '',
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

export async function ensurePromotionItemPayload(
  item: PromotionItem
): Promise<PromotionItem> {
  if (item.dataUrl || item.chunkCount <= 0) {
    return item;
  }
  const cached = itemMemoryCache.get(item.itemId);
  if (cached && cached.dataUrl) {
    return cached;
  }
  const existingPromise = inFlightPromotionPayload.get(item.itemId);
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
      const hydrated: PromotionItem = {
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
      inFlightPromotionPayload.delete(item.itemId);
    }
  })();

  inFlightPromotionPayload.set(item.itemId, loadPromise);
  return loadPromise;
}

export async function fetchPromotionItemsByIds(
  itemIds: string[],
  options?: { forceRefresh?: boolean; includeChunks?: boolean }
): Promise<PromotionItem[]> {
  if (options?.forceRefresh) {
    itemMemoryCache.clear();
  }
  if (itemIds.length === 0) {
    persistPromotionsSnapshot(null, []);
    return [];
  }
  const includeChunks = Boolean(options?.includeChunks);
  const results = await mapWithConcurrency(itemIds, 6, (id) =>
    fetchSinglePromotionItem(id, includeChunks)
  );
  const validItems = results.filter((item): item is PromotionItem => item !== null);
  persistPromotionsSnapshot(null, validItems);
  return validItems;
}

interface PreparedUploadItem {
  itemId: string;
  kind: PromotionItemKind;
  title: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  dataUrl: string;
  inlineData: string;
  chunks: string[];
  tablePreview: PromotionSheetPreview[];
  tablePreviewJson: string;
  textPreview: string;
}

async function prepareUploadItem(
  file: File,
  requestedKind: PromotionItemKind
): Promise<PreparedUploadItem> {
  const isImg = requestedKind === 'image' || isImageFile(file);
  const effectiveKind: PromotionItemKind = isImg ? 'image' : 'file';
  const fileName = (file.name || 'tai-lieu').trim().slice(0, 240);
  const title = stripFileExtension(fileName).slice(0, 200);
  const fileSize = Math.min(50_000_000, Math.max(0, Math.round(file.size || 0)));

  let mimeType = guessMimeType(file);
  let dataUrl = '';
  let tablePreview: PromotionSheetPreview[] = [];
  let tablePreviewJson = '';
  let textPreview = '';

  if (isImg) {
    const compressed = await compressImageToDataUrl(file);
    dataUrl = compressed.dataUrl;
    mimeType = compressed.mimeType;
  } else {
    if (isSpreadsheetFile(file)) {
      try {
        const parsed = await extractSpreadsheetPreview(file);
        tablePreview = parsed.previews;
        tablePreviewJson = parsed.json;
      } catch {
        // Continue with raw file even if Excel preview fails
      }
    } else if (isPlainTextFile(file)) {
      try {
        const rawText = await file.text();
        textPreview = rawText.slice(0, MAX_TEXT_PREVIEW_CHARS);
      } catch {
        // ignore text extraction errors
      }
    }

    const rawDataUrl = await readFileAsDataUrl(file);
    if (rawDataUrl.length <= MAX_CHUNKED_DATA_CHARS) {
      dataUrl = rawDataUrl;
    } else if (tablePreview.length > 0 || textPreview.length > 0) {
      // Allow displaying parsed spreadsheet/text even if raw file exceeds 2.7MB
      dataUrl = '';
    } else {
      throw new Error(
        `File "${file.name}" vượt quá giới hạn 2,7 MB mỗi tệp. Vui lòng nén nhỏ lại hoặc chia thành nhiều ảnh/file nhỏ hơn.`
      );
    }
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
        `File "${file.name}" vượt quá giới hạn dung lượng (tối đa 2,7 MB). Vui lòng nén lại trước khi tải lên.`
      );
    }
  }

  return {
    itemId: generatePromotionItemId(),
    kind: effectiveKind,
    title: title || 'Tài liệu khuyến mãi',
    fileName,
    mimeType: mimeType.slice(0, 120) || 'application/octet-stream',
    fileSize,
    dataUrl,
    inlineData,
    chunks,
    tablePreview,
    tablePreviewJson,
    textPreview,
  };
}

function generateProcedureGroupId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `grp_${Date.now().toString(36)}_${rand}`;
}

export async function uploadPromotionItems(
  files: File[],
  requestedKind: PromotionItemKind,
  actor?: { code?: string; name?: string } | null,
  section: PromotionSection = 'promo',
  groupOptions?: { groupId?: string; groupName?: string } | null
): Promise<PromotionItem[]> {
  if (files.length === 0) return [];
  const { actorCode, actorName, updatedByUid } = getActorIdentity(actor);

  const metaRef = doc(db, META_COLLECTION, STORE_ID);
  const metaSnap = await getDoc(metaRef);
  const existingIds: string[] =
    metaSnap.exists() && Array.isArray(metaSnap.data().itemIds)
      ? (metaSnap.data().itemIds as unknown[]).filter(
          (id: unknown): id is string => typeof id === 'string'
        )
      : [];
  const existingRevision =
    metaSnap.exists() && typeof metaSnap.data().revision === 'number'
      ? metaSnap.data().revision
      : 0;

  const preparedItems: PreparedUploadItem[] = [];
  for (const file of files) {
    const prepared = await prepareUploadItem(file, requestedKind);
    preparedItems.push(prepared);
  }

  const hasPromoImageUpload =
    section === 'promo' && preparedItems.some((p) => p.kind === 'image');
  const groupedSection: GroupedPromotionSection | null =
    isGroupedSection(section) && (section !== 'promo' || hasPromoImageUpload)
      ? section
      : null;
  const groupsFieldKey = groupedSection ? getGroupsFieldKey(groupedSection) : null;
  const existingSectionGroups =
    metaSnap.exists() && groupsFieldKey
      ? parseProcedureGroups(metaSnap.data()[groupsFieldKey])
      : [];

  if (existingIds.length + files.length > MAX_PROMOTION_ITEMS) {
    throw new Error(
      `Danh sách khuyến mãi tối đa ${MAX_PROMOTION_ITEMS} mục (hiện có ${existingIds.length} mục). Vui lòng xóa bớt mục cũ trước khi thêm mới.`
    );
  }

  const resolvedGroupId = groupedSection
    ? (groupOptions?.groupId || generateProcedureGroupId())
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 64) || generateProcedureGroupId()
    : undefined;
  const defaultNewGroupLabel =
    groupedSection === 'promo'
      ? 'CTKM mới'
      : groupedSection === 'after_sales'
      ? 'Hậu mãi mới'
      : groupedSection === 'regulations'
      ? 'Quy định mới'
      : groupedSection === 'store_rules'
      ? 'Quy định cửa hàng mới'
      : groupedSection === 'price_lists'
      ? 'Bảng giá mới'
      : 'Quy trình mới';
  const resolvedGroupName = groupedSection
    ? (groupOptions?.groupName || preparedItems[0]?.title || defaultNewGroupLabel)
        .trim()
        .slice(0, 200)
    : undefined;

  let nextSectionGroups: ProcedureGroupMeta[] | null = null;
  if (groupedSection && resolvedGroupId && resolvedGroupName) {
    const alreadyExists = existingSectionGroups.some((g) => g.groupId === resolvedGroupId);
    if (!alreadyExists && existingSectionGroups.length < MAX_PROCEDURE_GROUPS) {
      nextSectionGroups = [
        ...existingSectionGroups,
        { groupId: resolvedGroupId, name: resolvedGroupName },
      ];
    }
  }

  const createdAtIso = new Date().toISOString();
  const nextIds = [...existingIds, ...preparedItems.map((p) => p.itemId)];

  const batch = writeBatch(db);
  if (metaSnap.exists()) {
    const metaUpdate: Record<string, unknown> = {
      itemIds: nextIds,
      revision: existingRevision + 1,
      updatedByCode: actorCode,
      updatedByUid,
      updatedAt: serverTimestamp(),
    };
    if (nextSectionGroups && groupsFieldKey) {
      metaUpdate[groupsFieldKey] = nextSectionGroups;
    }
    batch.update(metaRef, metaUpdate);
  } else {
    const metaCreate: Record<string, unknown> = {
      storeId: STORE_ID,
      itemIds: nextIds,
      revision: 1,
      updatedByCode: actorCode,
      updatedByUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (nextSectionGroups && groupsFieldKey) {
      metaCreate[groupsFieldKey] = nextSectionGroups;
    }
    batch.set(metaRef, metaCreate);
  }

  const createdItems: PromotionItem[] = [];
  for (const p of preparedItems) {
    const itemRef = doc(db, ITEMS_COLLECTION, p.itemId);
    const itemPayload: Record<string, unknown> = {
      itemId: p.itemId,
      storeId: STORE_ID,
      kind: p.kind,
      section,
      title: p.title,
      fileName: p.fileName,
      mimeType: p.mimeType,
      fileSize: p.fileSize,
      chunkCount: p.chunks.length,
      inlineData: p.inlineData,
      tablePreviewJson: p.tablePreviewJson,
      textPreview: p.textPreview,
      uploadedByName: actorName,
      uploadedByCode: actorCode,
      createdAtIso,
      updatedByCode: actorCode,
      updatedByUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    const itemGetsGroup =
      Boolean(resolvedGroupId && resolvedGroupName) &&
      (section !== 'promo' || p.kind === 'image');
    if (itemGetsGroup && resolvedGroupId && resolvedGroupName) {
      itemPayload.groupId = resolvedGroupId;
      itemPayload.groupName = resolvedGroupName;
    }
    batch.set(itemRef, itemPayload);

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

    const hydrated: PromotionItem = {
      itemId: p.itemId,
      kind: p.kind,
      section,
      ...(itemGetsGroup && resolvedGroupId && resolvedGroupName
        ? { groupId: resolvedGroupId, groupName: resolvedGroupName }
        : {}),
      title: p.title,
      fileName: p.fileName,
      mimeType: p.mimeType,
      fileSize: p.fileSize,
      chunkCount: p.chunks.length,
      dataUrl: p.dataUrl,
      tablePreview: p.tablePreview,
      textPreview: p.textPreview,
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
    for (const p of preparedItems) {
      itemMemoryCache.delete(p.itemId);
    }
    handleFirestoreError(error, OperationType.WRITE, `${META_COLLECTION}/${STORE_ID}`);
  }

  const sectionLabel =
    section === 'after_sales'
      ? 'hậu mãi'
      : section === 'regulations'
      ? 'quy định'
      : section === 'procedures'
      ? 'quy trình'
      : section === 'store_rules'
      ? 'quy định cửa hàng'
      : section === 'price_lists'
      ? 'bảng giá'
      : 'khuyến mãi';
  const label = `${requestedKind === 'image' ? 'hình ảnh' : 'tài liệu'} ${sectionLabel}`;
  const promoSubTab =
    section === 'after_sales' ||
    section === 'regulations' ||
    section === 'procedures' ||
    section === 'store_rules' ||
    section === 'price_lists'
      ? section
      : requestedKind === 'image'
      ? 'image'
      : 'file';
  void publishActivityNotification({
    actor: { code: actorCode, name: actorName },
    module: 'promotions',
    actionText: `đã tải lên ${createdItems.length} ${label}`,
    detail: createdItems.map((i) => i.title).slice(0, 3).join(', '),
    target: {
      subTab: promoSubTab,
      recordId: createdItems[0]?.itemId,
      searchQuery: createdItems[0]?.title,
    },
  });

  return createdItems;
}

export async function renamePromotionItem(
  itemId: string,
  newTitle: string,
  actor?: { code?: string; name?: string } | null
): Promise<string> {
  const cleanedTitle = newTitle.trim().slice(0, 200);
  if (!cleanedTitle) {
    throw new Error('Tiêu đề không được để trống.');
  }
  const { actorCode, updatedByUid } = getActorIdentity(actor);
  const itemRef = doc(db, ITEMS_COLLECTION, itemId);
  try {
    await updateDoc(itemRef, {
      title: cleanedTitle,
      updatedByCode: actorCode,
      updatedByUid,
      updatedAt: serverTimestamp(),
    });
    const cached = itemMemoryCache.get(itemId);
    if (cached) {
      itemMemoryCache.set(itemId, { ...cached, title: cleanedTitle });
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
      // Non-fatal: item title is already persisted in Firestore
    }
    return cleanedTitle;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${ITEMS_COLLECTION}/${itemId}`);
  }
}

export async function createProcedureGroup(
  name: string,
  actor?: { code?: string; name?: string } | null,
  section: GroupedPromotionSection = 'procedures'
): Promise<ProcedureGroupMeta> {
  const cleanedName = name.trim().slice(0, 200);
  if (!cleanedName) {
    throw new Error('Tên mục không được để trống.');
  }
  const { actorCode, updatedByUid } = getActorIdentity(actor);
  const groupsFieldKey = getGroupsFieldKey(section);
  const sectionLabel = getGroupedSectionLabel(section);
  const metaRef = doc(db, META_COLLECTION, STORE_ID);
  const metaSnap = await getDoc(metaRef);
  const existingGroups = metaSnap.exists()
    ? parseProcedureGroups(metaSnap.data()[groupsFieldKey])
    : [];

  if (existingGroups.length >= MAX_PROCEDURE_GROUPS) {
    throw new Error(`Tối đa ${MAX_PROCEDURE_GROUPS} mục ${sectionLabel}. Vui lòng xóa bớt mục cũ.`);
  }

  const newGroup: ProcedureGroupMeta = {
    groupId: generateProcedureGroupId(),
    name: cleanedName,
  };
  const nextGroups = [...existingGroups, newGroup];

  try {
    if (metaSnap.exists()) {
      const currentRevision =
        typeof metaSnap.data().revision === 'number' ? metaSnap.data().revision : 1;
      await updateDoc(metaRef, {
        [groupsFieldKey]: nextGroups,
        revision: currentRevision + 1,
        updatedByCode: actorCode,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      const batch = writeBatch(db);
      batch.set(metaRef, {
        storeId: STORE_ID,
        itemIds: [],
        [groupsFieldKey]: nextGroups,
        revision: 1,
        updatedByCode: actorCode,
        updatedByUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    }
    return newGroup;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${META_COLLECTION}/${STORE_ID}`);
  }
}

export async function renameProcedureGroup(
  groupId: string,
  itemIds: string[],
  newGroupName: string,
  actor?: { code?: string; name?: string } | null,
  section: GroupedPromotionSection = 'procedures'
): Promise<string> {
  const cleanedName = newGroupName.trim().slice(0, 200);
  if (!cleanedName) {
    throw new Error('Tên mục không được để trống.');
  }
  const cleanedGroupId = groupId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!cleanedGroupId) {
    throw new Error('Mã mục không hợp lệ.');
  }
  const { actorCode, updatedByUid } = getActorIdentity(actor);
  const groupsFieldKey = getGroupsFieldKey(section);

  const batch = writeBatch(db);
  for (const id of itemIds) {
    batch.update(doc(db, ITEMS_COLLECTION, id), {
      groupName: cleanedName,
      updatedByCode: actorCode,
      updatedByUid,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    const metaRef = doc(db, META_COLLECTION, STORE_ID);
    const metaSnap = await getDoc(metaRef);
    if (metaSnap.exists()) {
      const currentRevision =
        typeof metaSnap.data().revision === 'number' ? metaSnap.data().revision : 1;
      const existingGroups = parseProcedureGroups(metaSnap.data()[groupsFieldKey]);
      const found = existingGroups.some((g) => g.groupId === cleanedGroupId);
      const nextGroups = found
        ? existingGroups.map((g) =>
            g.groupId === cleanedGroupId ? { ...g, name: cleanedName } : g
          )
        : existingGroups.length < MAX_PROCEDURE_GROUPS
        ? [{ groupId: cleanedGroupId, name: cleanedName }, ...existingGroups]
        : existingGroups;

      batch.update(metaRef, {
        [groupsFieldKey]: nextGroups,
        revision: currentRevision + 1,
        updatedByCode: actorCode,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    for (const id of itemIds) {
      const cached = itemMemoryCache.get(id);
      if (cached) {
        itemMemoryCache.set(id, { ...cached, groupName: cleanedName });
      }
    }
    return cleanedName;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${META_COLLECTION}/${STORE_ID}`);
  }
}

export async function deleteProcedureGroup(
  groupId: string,
  itemsInGroup: Array<Pick<PromotionItem, 'itemId' | 'chunkCount'>>,
  actor?: { code?: string; name?: string } | null,
  section: GroupedPromotionSection = 'procedures'
): Promise<void> {
  const { actorCode, updatedByUid } = getActorIdentity(actor);
  const groupsFieldKey = getGroupsFieldKey(section);
  const metaRef = doc(db, META_COLLECTION, STORE_ID);
  const metaSnap = await getDoc(metaRef);
  if (!metaSnap.exists()) return;

  const existingIds: string[] = Array.isArray(metaSnap.data().itemIds)
    ? (metaSnap.data().itemIds as unknown[]).filter(
        (id: unknown): id is string => typeof id === 'string'
      )
    : [];
  const existingGroups = parseProcedureGroups(metaSnap.data()[groupsFieldKey]);
  const currentRevision =
    typeof metaSnap.data().revision === 'number' ? metaSnap.data().revision : 1;

  const removeIdSet = new Set(itemsInGroup.map((it) => it.itemId));
  const nextIds = existingIds.filter((id) => !removeIdSet.has(id));
  const nextGroups = existingGroups.filter((g) => g.groupId !== groupId);

  const batch = writeBatch(db);
  batch.update(metaRef, {
    itemIds: nextIds,
    [groupsFieldKey]: nextGroups,
    revision: currentRevision + 1,
    updatedByCode: actorCode,
    updatedByUid,
    updatedAt: serverTimestamp(),
  });
  for (const item of itemsInGroup) {
    batch.delete(doc(db, ITEMS_COLLECTION, item.itemId));
    for (let idx = 0; idx < item.chunkCount; idx += 1) {
      batch.delete(doc(db, CHUNKS_COLLECTION, `${item.itemId}_${idx}`));
    }
  }

  try {
    await batch.commit();
    for (const item of itemsInGroup) {
      itemMemoryCache.delete(item.itemId);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${META_COLLECTION}/${STORE_ID}`);
  }
}

export async function reorderPromotionItem(
  itemId: string,
  direction: 'up' | 'down',
  actor?: { code?: string; name?: string } | null,
  swapWithItemId?: string
): Promise<string[]> {
  const { actorCode, updatedByUid } = getActorIdentity(actor);
  const metaRef = doc(db, META_COLLECTION, STORE_ID);
  const metaSnap = await getDoc(metaRef);
  if (!metaSnap.exists()) return [];

  const currentIds: string[] = Array.isArray(metaSnap.data().itemIds)
    ? [...metaSnap.data().itemIds]
    : [];
  const idx = currentIds.indexOf(itemId);
  if (idx === -1) return currentIds;

  const nextIds = [...currentIds];
  if (swapWithItemId) {
    const swapIdx = currentIds.indexOf(swapWithItemId);
    if (swapIdx === -1 || swapIdx === idx) return currentIds;
    const temp = nextIds[idx];
    nextIds[idx] = nextIds[swapIdx];
    nextIds[swapIdx] = temp;
  } else {
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= currentIds.length) return currentIds;
    const [moved] = nextIds.splice(idx, 1);
    nextIds.splice(targetIdx, 0, moved);
  }

  const currentRevision =
    typeof metaSnap.data().revision === 'number' ? metaSnap.data().revision : 1;

  try {
    await updateDoc(metaRef, {
      itemIds: nextIds,
      revision: currentRevision + 1,
      updatedByCode: actorCode,
      updatedByUid,
      updatedAt: serverTimestamp(),
    });
    return nextIds;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${META_COLLECTION}/${STORE_ID}`);
  }
}

export async function reorderProcedureGroups(
  orderedGroups: ProcedureGroupMeta[],
  section: GroupedPromotionSection,
  actor?: { code?: string; name?: string } | null
): Promise<ProcedureGroupMeta[]> {
  const sanitized = parseProcedureGroups(orderedGroups);
  const { actorCode, updatedByUid } = getActorIdentity(actor);
  const groupsFieldKey = getGroupsFieldKey(section);
  const metaRef = doc(db, META_COLLECTION, STORE_ID);
  const metaSnap = await getDoc(metaRef);

  try {
    if (metaSnap.exists()) {
      const data = metaSnap.data();
      const existingGroups = parseProcedureGroups(data[groupsFieldKey]);
      const seen = new Set(sanitized.map((g) => g.groupId));
      const merged = [...sanitized];
      for (const existing of existingGroups) {
        if (!seen.has(existing.groupId) && merged.length < MAX_PROCEDURE_GROUPS) {
          seen.add(existing.groupId);
          merged.push(existing);
        }
      }
      const currentRevision = typeof data.revision === 'number' ? data.revision : 1;
      await updateDoc(metaRef, {
        [groupsFieldKey]: merged,
        revision: currentRevision + 1,
        updatedByCode: actorCode,
        updatedByUid,
        updatedAt: serverTimestamp(),
      });
      return merged;
    }

    const batch = writeBatch(db);
    batch.set(metaRef, {
      storeId: STORE_ID,
      itemIds: [],
      [groupsFieldKey]: sanitized,
      revision: 1,
      updatedByCode: actorCode,
      updatedByUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return sanitized;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${META_COLLECTION}/${STORE_ID}`);
  }
}

export async function reorderPromotionItemsSubset(
  orderedSubsetIds: string[],
  actor?: { code?: string; name?: string } | null
): Promise<string[]> {
  if (orderedSubsetIds.length < 2) return orderedSubsetIds;
  const { actorCode, updatedByUid } = getActorIdentity(actor);
  const metaRef = doc(db, META_COLLECTION, STORE_ID);
  const metaSnap = await getDoc(metaRef);
  if (!metaSnap.exists()) return [];

  const currentIds: string[] = Array.isArray(metaSnap.data().itemIds)
    ? (metaSnap.data().itemIds as unknown[]).filter(
        (id: unknown): id is string => typeof id === 'string'
      )
    : [];
  const currentSet = new Set(currentIds);
  const validOrderedSubset = orderedSubsetIds.filter((id) => currentSet.has(id));
  if (validOrderedSubset.length < 2) return currentIds;

  const subsetSet = new Set(validOrderedSubset);
  const slotIndices: number[] = [];
  currentIds.forEach((id, idx) => {
    if (subsetSet.has(id)) slotIndices.push(idx);
  });
  if (slotIndices.length !== validOrderedSubset.length) return currentIds;

  const nextIds = [...currentIds];
  let changed = false;
  slotIndices.forEach((slotIdx, i) => {
    if (nextIds[slotIdx] !== validOrderedSubset[i]) {
      changed = true;
      nextIds[slotIdx] = validOrderedSubset[i];
    }
  });
  if (!changed) return currentIds;

  const currentRevision =
    typeof metaSnap.data().revision === 'number' ? metaSnap.data().revision : 1;

  try {
    await updateDoc(metaRef, {
      itemIds: nextIds,
      revision: currentRevision + 1,
      updatedByCode: actorCode,
      updatedByUid,
      updatedAt: serverTimestamp(),
    });
    return nextIds;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${META_COLLECTION}/${STORE_ID}`);
  }
}

export async function deletePromotionItem(
  item: Pick<PromotionItem, 'itemId' | 'chunkCount' | 'title'>,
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
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${ITEMS_COLLECTION}/${item.itemId}`);
  }

  void publishActivityNotification({
    actor: { code: actorCode, name: actorName },
    module: 'promotions',
    actionText: `đã xóa mục khuyến mãi`,
    detail: item.title,
  });
}

export function dataUrlToBlobUrl(dataUrl: string, fallbackMime = 'application/octet-stream'): string | null {
  if (!dataUrl || !dataUrl.startsWith('data:')) return null;
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const header = dataUrl.slice(5, commaIdx);
    const mimeMatch = header.split(';')[0] || fallbackMime;
    const isBase64 = header.includes(';base64');
    const body = dataUrl.slice(commaIdx + 1);
    if (isBase64) {
      const binaryStr = atob(body);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i += 1) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: mimeMatch });
      return URL.createObjectURL(blob);
    }
    const decoded = decodeURIComponent(body);
    const blob = new Blob([decoded], { type: mimeMatch });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export function extractFullExcelSheetsFromDataUrl(dataUrl: string): PromotionSheetPreview[] {
  if (!dataUrl || !dataUrl.startsWith('data:')) return [];
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return [];
    const header = dataUrl.slice(5, commaIdx);
    const isBase64 = header.includes(';base64');
    const body = dataUrl.slice(commaIdx + 1);

    let workbook: XLSX.WorkBook;
    if (isBase64) {
      const binaryStr = atob(body);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i += 1) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      workbook = XLSX.read(bytes, { type: 'array' });
    } else {
      const decoded = decodeURIComponent(body);
      workbook = XLSX.read(decoded, { type: 'string' });
    }

    const sheets: PromotionSheetPreview[] = [];
    for (const sheetName of workbook.SheetNames) {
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
      if (nonEmptyRows.length === 0) continue;

      let maxCol = 0;
      for (const row of nonEmptyRows) {
        if (!Array.isArray(row)) continue;
        for (let c = row.length - 1; c >= 0; c -= 1) {
          if (String(row[c] ?? '').trim() !== '') {
            if (c + 1 > maxCol) maxCol = c + 1;
            break;
          }
        }
      }
      if (maxCol === 0) continue;

      const normalizedRows = nonEmptyRows.map((row) =>
        Array.from({ length: maxCol }, (_, idx) => {
          const val = Array.isArray(row) ? row[idx] : '';
          return String(val ?? '').trim();
        })
      );

      sheets.push({
        sheetName: sheetName.slice(0, 80),
        rows: normalizedRows,
        totalRows: normalizedRows.length,
        totalCols: maxCol,
      });
    }
    return sheets;
  } catch {
    return [];
  }
}

export function formatFileSizeVN(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
}

