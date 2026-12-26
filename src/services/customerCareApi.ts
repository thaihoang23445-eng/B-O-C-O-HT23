import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type { BirthdayCustomer, CustomerTier } from '../data/customerCareData';
import { parseSpreadsheetFile, type CellPrimitive } from './sheetImportApi';
import { parseSheetDate, toSheetDateValue } from './sheetsApi';

const CUSTOMER_CARE_STORE_ID = 'ht23';
const CUSTOMER_CHUNK_SIZE = 250;
const CUSTOMER_MAX_CHUNKS = 40;

export interface SaveCustomerCareCloudResult {
  synced: boolean;
  reason?: 'not-signed-in' | 'permission-denied' | 'error';
  errorMessage?: string;
}

export interface ParsedCustomerImportResult {
  fileName: string;
  totalRowsRead: number;
  customers: BirthdayCustomer[];
  skippedRows: number;
}

function sanitizeStaffCode(raw?: string | null): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return cleaned || 'HT23';
}

function clampInt(value: unknown, min: number, max: number): number {
  const num = Math.round(Number(value));
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

function clampNumber(value: unknown, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

export function normalizeCustomerTier(raw: unknown): CustomerTier {
  const s = String(raw ?? '')
    .normalize('NFC')
    .trim()
    .toLowerCase();
  if (!s) return '';
  if (s.includes('platinum') || s.includes('bạch kim') || s.includes('kim cương')) {
    return 'Thẻ Platinum';
  }
  if (s.includes('gold') || s.includes('vàng')) {
    return 'Thẻ Gold';
  }
  if (s.includes('thân thiết') || s.includes('than thiet') || s.includes('member') || s.includes('thành viên')) {
    return 'KH Thân thiết';
  }
  return '';
}

function normalizePhone(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';
  let text = String(raw).trim();
  // Remove leading Excel text quote if any
  if (text.startsWith("'")) text = text.slice(1).trim();
  // Handle Excel numeric phone like 912345678 or 912345678.0 -> 0912345678
  if (/^\d{9}(\.0+)?$/.test(text)) {
    text = `0${text.replace(/\.0+$/, '')}`;
  } else if (/^84\d{9}(\.0+)?$/.test(text)) {
    text = `0${text.slice(2).replace(/\.0+$/, '')}`;
  } else if (/^\+84\d{9}$/.test(text)) {
    text = `0${text.slice(3)}`;
  } else if (/^\d+\.0+$/.test(text)) {
    text = text.replace(/\.0+$/, '');
  }
  return text.slice(0, 40);
}

function normalizeNumber(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
  const digits = String(raw ?? '').replace(/[^\d]/g, '');
  if (!digits) return 0;
  const num = Number(digits);
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
}

function parseBoolCell(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  const s = String(raw ?? '')
    .normalize('NFC')
    .trim()
    .toLowerCase();
  return (
    s === 'true' ||
    s === '1' ||
    s === 'x' ||
    s === 'có' ||
    s === 'co' ||
    s === 'yes' ||
    s === 'đã chăm sóc' ||
    s === 'da cham soc' ||
    s === 'done'
  );
}

interface FirestoreBirthdayCustomerPayload {
  id: string;
  maKh: string;
  tenKh: string;
  sdt: string;
  ngaySinh: string;
  diaChi: string;
  dsTichLuy: number;
  cap: CustomerTier;
  daChamSoc: boolean;
  ghiChu: string;
}

export function sanitizeBirthdayCustomer(
  raw: Partial<BirthdayCustomer>,
  fallbackIndex = 0
): FirestoreBirthdayCustomerPayload {
  const tenKh = (String(raw.tenKh ?? '').trim() || 'KHÁCH HÀNG').slice(0, 200);
  const maKh = String(raw.maKh ?? '').trim().slice(0, 64);
  const rawId = String(raw.id ?? '').trim().slice(0, 128);
  const safeId = rawId || `kh-${maKh || 'row'}-${fallbackIndex}-${Date.now()}`.slice(0, 128);

  return {
    id: safeId,
    maKh,
    tenKh,
    sdt: normalizePhone(raw.sdt),
    ngaySinh: String(raw.ngaySinh ?? '').trim().slice(0, 32),
    diaChi: String(raw.diaChi ?? '').trim().slice(0, 300),
    dsTichLuy: clampNumber(raw.dsTichLuy ?? 0, 0, 1000000000000),
    cap: normalizeCustomerTier(raw.cap),
    daChamSoc: Boolean(raw.daChamSoc),
    ghiChu: String(raw.ghiChu ?? '').trim().slice(0, 500),
  };
}

async function readCustomerChunks(chunkCount: number): Promise<BirthdayCustomer[]> {
  const safeCount = clampInt(chunkCount, 0, CUSTOMER_MAX_CHUNKS);
  if (safeCount === 0) return [];

  const snaps = await Promise.all(
    Array.from({ length: safeCount }, (_, idx) =>
      getDoc(
        doc(db, 'store_customer_care_chunks', `${CUSTOMER_CARE_STORE_ID}_${idx}`)
      )
    )
  );

  const merged: BirthdayCustomer[] = [];
  for (const snap of snaps) {
    if (!snap.exists()) continue;
    const data = snap.data() as Record<string, unknown>;
    const rawItems = Array.isArray(data.items) ? data.items : [];
    for (let i = 0; i < rawItems.length; i++) {
      const item = rawItems[i];
      if (item && typeof item === 'object') {
        merged.push(
          sanitizeBirthdayCustomer(item as Partial<BirthdayCustomer>, merged.length)
        );
      }
    }
  }
  return merged;
}

/**
 * Fetches all birthday customers from Firebase Firestore cloud storage.
 * Returns null if the cloud store has not been initialized yet.
 */
export async function fetchBirthdayCustomersFromCloud(): Promise<
  BirthdayCustomer[] | null
> {
  const metaPath = `store_customer_care_meta/${CUSTOMER_CARE_STORE_ID}`;
  try {
    const metaSnap = await getDoc(
      doc(db, 'store_customer_care_meta', CUSTOMER_CARE_STORE_ID)
    );
    if (!metaSnap.exists()) return null;
    const meta = metaSnap.data() as Record<string, unknown>;
    const chunkCount = clampInt(meta.chunkCount ?? 0, 0, CUSTOMER_MAX_CHUNKS);
    return await readCustomerChunks(chunkCount);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, metaPath);
  }
}

/**
 * Subscribes to real-time birthday customer updates from Firebase Firestore.
 */
export function subscribeBirthdayCustomersFromCloud(
  onData: (customers: BirthdayCustomer[] | null) => void,
  onError?: (error: unknown) => void
): () => void {
  const metaPath = `store_customer_care_meta/${CUSTOMER_CARE_STORE_ID}`;
  const metaRef = doc(db, 'store_customer_care_meta', CUSTOMER_CARE_STORE_ID);
  let activeFetchId = 0;
  let lastRevisionKey: string | null = null;

  return onSnapshot(
    metaRef,
    (snap) => {
      if (!snap.exists()) {
        lastRevisionKey = null;
        onData(null);
        return;
      }
      const meta = snap.data() as Record<string, unknown>;
      const chunkCount = clampInt(meta.chunkCount ?? 0, 0, CUSTOMER_MAX_CHUNKS);
      const revision = typeof meta.revision === 'number' ? meta.revision : 0;
      const revisionKey = `${revision}:${chunkCount}`;
      if (revision > 0 && revisionKey === lastRevisionKey) {
        return;
      }
      const fetchId = ++activeFetchId;

      void readCustomerChunks(chunkCount)
        .then((customers) => {
          if (fetchId === activeFetchId) {
            lastRevisionKey = revisionKey;
            onData(customers);
          }
        })
        .catch((error) => {
          try {
            handleFirestoreError(error, OperationType.GET, metaPath);
          } catch (wrapped) {
            onError?.(wrapped);
          }
        });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, metaPath);
      } catch (wrapped) {
        onError?.(wrapped);
      }
    }
  );
}

/**
 * Saves the complete birthday customers list atomically to Firebase Firestore chunked storage.
 */
export async function saveBirthdayCustomersToCloud(
  customers: BirthdayCustomer[],
  userInfo?: { code?: string; name?: string }
): Promise<SaveCustomerCareCloudResult> {
  const user = auth.currentUser;
  const updatedByCode = sanitizeStaffCode(
    userInfo?.code || user?.email?.split('@')[0]
  );
  const actorUid = user ? user.uid : `staff_${updatedByCode}`;

  const metaPath = `store_customer_care_meta/${CUSTOMER_CARE_STORE_ID}`;
  const metaRef = doc(db, 'store_customer_care_meta', CUSTOMER_CARE_STORE_ID);

  try {
    const maxItems = CUSTOMER_CHUNK_SIZE * CUSTOMER_MAX_CHUNKS;
    const sanitized = customers
      .slice(0, maxItems)
      .map((c, idx) => sanitizeBirthdayCustomer(c, idx));

    const chunks: FirestoreBirthdayCustomerPayload[][] = [];
    for (let i = 0; i < sanitized.length; i += CUSTOMER_CHUNK_SIZE) {
      chunks.push(sanitized.slice(i, i + CUSTOMER_CHUNK_SIZE));
    }

    const metaSnap = await getDoc(metaRef);
    const prevMeta = metaSnap.exists()
      ? (metaSnap.data() as Record<string, unknown>)
      : null;
    const prevChunkCount = prevMeta
      ? clampInt(prevMeta.chunkCount ?? 0, 0, CUSTOMER_MAX_CHUNKS)
      : 0;
    const prevRevision = prevMeta
      ? clampInt(prevMeta.revision ?? 0, 0, 100000000)
      : 0;

    const maxCheck = Math.max(chunks.length, prevChunkCount);
    const existingChunkSnaps = await Promise.all(
      Array.from({ length: maxCheck }, (_, idx) =>
        getDoc(
          doc(db, 'store_customer_care_chunks', `${CUSTOMER_CARE_STORE_ID}_${idx}`)
        )
      )
    );

    const batch = writeBatch(db);

    if (!metaSnap.exists()) {
      batch.set(metaRef, {
        storeId: CUSTOMER_CARE_STORE_ID,
        chunkCount: chunks.length,
        totalCount: sanitized.length,
        revision: 1,
        updatedByCode,
        updatedByUid: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(metaRef, {
        chunkCount: chunks.length,
        totalCount: sanitized.length,
        revision: prevRevision + 1,
        updatedByCode,
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
    }

    for (let i = 0; i < chunks.length; i++) {
      const chunkId = `${CUSTOMER_CARE_STORE_ID}_${i}`;
      const chunkRef = doc(db, 'store_customer_care_chunks', chunkId);
      if (existingChunkSnaps[i]?.exists()) {
        batch.update(chunkRef, {
          items: chunks[i],
          updatedByUid: actorUid,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(chunkRef, {
          chunkId,
          storeId: CUSTOMER_CARE_STORE_ID,
          chunkIndex: i,
          items: chunks[i],
          updatedByUid: actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    for (let i = chunks.length; i < prevChunkCount; i++) {
      if (existingChunkSnaps[i]?.exists()) {
        batch.delete(
          doc(db, 'store_customer_care_chunks', `${CUSTOMER_CARE_STORE_ID}_${i}`)
        );
      }
    }

    await batch.commit();
    return { synced: true };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : String(error);
    try {
      handleFirestoreError(error, OperationType.WRITE, metaPath);
    } catch {
      // Structured Firestore error logged above
    }

    if (
      rawMsg.toLowerCase().includes('permission') ||
      rawMsg.toLowerCase().includes('missing or insufficient permissions')
    ) {
      return {
        synced: false,
        reason: 'permission-denied',
        errorMessage:
          'Chưa có quyền đồng bộ dữ liệu chăm sóc khách hàng lên đám mây.',
      };
    }

    return {
      synced: false,
      reason: 'error',
      errorMessage:
        'Không thể đồng bộ dữ liệu khách hàng lên đám mây lúc này. Dữ liệu đã lưu tạm trên thiết bị.',
    };
  }
}

// ==================== EXCEL / CSV CUSTOMER IMPORT PARSER ====================

function normalizeHeader(cell: CellPrimitive | undefined): string {
  return String(cell ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function formatBirthdayCell(raw: CellPrimitive | undefined): string {
  if (raw === null || raw === undefined || raw === '') return '';
  const iso = parseSheetDate(raw);
  if (iso) {
    return toSheetDateValue(iso);
  }
  const str = String(raw).trim();
  const dmy = str.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    const yyyy =
      dmy[3].length === 2 ? (Number(dmy[3]) >= 40 ? `19${dmy[3]}` : `20${dmy[3]}`) : dmy[3];
    return `${dd}/${mm}/${yyyy}`;
  }
  return str.slice(0, 32);
}

/**
 * Parses an attached Excel (.xlsx, .xls, .ods) or CSV file into BirthdayCustomer records.
 */
export async function parseBirthdayCustomersFromFile(
  file: File
): Promise<ParsedCustomerImportResult> {
  const parsed = await parseSpreadsheetFile(file);
  const rows = parsed.rows;
  if (!rows || rows.length === 0) {
    throw new Error('File đính kèm không có dữ liệu.');
  }

  // Locate header row within first 15 rows
  let headerIdx = -1;
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const row = rows[r] || [];
    const normalizedCells = row.map(normalizeHeader);
    const hasNameCol = normalizedCells.some(
      (c) =>
        c.includes('ten kh') ||
        c.includes('ho ten') ||
        c.includes('ho va ten') ||
        c === 'khach hang' ||
        c === 'ten'
    );
    const hasExtraCol = normalizedCells.some(
      (c) =>
        c.includes('sdt') ||
        c.includes('dien thoai') ||
        c.includes('so dt') ||
        c.includes('ngay sinh') ||
        c.includes('sinh nhat') ||
        c.includes('ma kh')
    );
    if (hasNameCol && hasExtraCol) {
      headerIdx = r;
      break;
    }
  }

  let colMaKh = 0;
  let colTenKh = 1;
  let colSdt = 2;
  let colNgaySinh = 3;
  let colDiaChi = 4;
  let colDsTichLuy = 5;
  let colCap = 6;
  let colDaChamSoc = 7;
  let colGhiChu = 8;

  if (headerIdx >= 0) {
    const headers = (rows[headerIdx] || []).map(normalizeHeader);
    const findCol = (keywords: string[]): number =>
      headers.findIndex((h) => keywords.some((kw) => h === kw || h.includes(kw)));

    colMaKh = findCol(['ma kh', 'ma khach', 'makh', 'code']);
    colTenKh = findCol(['ten kh', 'ten khach', 'ho ten', 'ho va ten', 'khach hang', 'ten']);
    colSdt = findCol(['sdt', 'so dien thoai', 'dien thoai', 'so dt', 'phone', 'mobile']);
    colNgaySinh = findCol(['ngay sinh', 'sinh nhat', 'dob', 'birthday', 'nam sinh']);
    colDiaChi = findCol(['dia chi', 'address', 'khu vuc', 'tinh', 'thanh pho']);
    colDsTichLuy = findCol(['ds tich luy', 'doanh so', 'tich luy', 'tong mua', 'chi tieu', 'doanh thu']);
    colCap = findCol(['cap', 'hang', 'hang the', 'the', 'tier', 'nhom kh']);
    colDaChamSoc = findCol(['da cham soc', 'cham soc', 'trang thai', 'status']);
    colGhiChu = findCol(['ghi chu', 'note']);
  }

  const startRow = headerIdx >= 0 ? headerIdx + 1 : 0;
  const customers: BirthdayCustomer[] = [];
  let skippedRows = 0;
  const stamp = Date.now();

  for (let r = startRow; r < rows.length; r++) {
    const row = rows[r] || [];
    const tenKhRaw = colTenKh >= 0 ? String(row[colTenKh] ?? '').trim() : '';
    const maKhRaw = colMaKh >= 0 ? String(row[colMaKh] ?? '').trim() : '';
    const sdtRaw = colSdt >= 0 ? normalizePhone(row[colSdt]) : '';

    // Skip empty rows or repeated header / total lines
    if (!tenKhRaw && !sdtRaw && !maKhRaw) {
      continue;
    }
    const lowerTen = normalizeHeader(tenKhRaw);
    if (
      !tenKhRaw ||
      lowerTen === 'ten kh' ||
      lowerTen === 'ten khach hang' ||
      lowerTen === 'ho ten' ||
      lowerTen.startsWith('tong cong')
    ) {
      skippedRows += 1;
      continue;
    }

    const maKh = (maKhRaw || `KH${stamp.toString().slice(-5)}${r}`).toUpperCase();
    const ngaySinh = colNgaySinh >= 0 ? formatBirthdayCell(row[colNgaySinh]) : '';
    const diaChi = colDiaChi >= 0 ? String(row[colDiaChi] ?? '').trim() : '';
    const dsTichLuy = colDsTichLuy >= 0 ? normalizeNumber(row[colDsTichLuy]) : 0;
    const cap = colCap >= 0 ? normalizeCustomerTier(row[colCap]) : '';
    const daChamSoc = colDaChamSoc >= 0 ? parseBoolCell(row[colDaChamSoc]) : false;
    const ghiChu = colGhiChu >= 0 ? String(row[colGhiChu] ?? '').trim() : '';

    customers.push(
      sanitizeBirthdayCustomer(
        {
          id: `kh-${maKh.replace(/[^A-Za-z0-9_-]/g, '')}-${r}-${stamp}`,
          maKh,
          tenKh: tenKhRaw.toUpperCase(),
          sdt: sdtRaw,
          ngaySinh,
          diaChi,
          dsTichLuy,
          cap,
          daChamSoc,
          ghiChu,
        },
        customers.length
      )
    );
  }

  return {
    fileName: file.name,
    totalRowsRead: Math.max(0, rows.length - startRow),
    customers,
    skippedRows,
  };
}

function buildCustomerLookupKey(c: Pick<BirthdayCustomer, 'maKh' | 'sdt' | 'tenKh'>): string {
  const ma = c.maKh.trim().toUpperCase();
  if (ma && !ma.startsWith('KH_AUTO')) return `ma:${ma}`;
  const phone = c.sdt.replace(/\D/g, '');
  if (phone.length >= 8) return `sdt:${phone}`;
  return `name:${c.tenKh.trim().toLowerCase()}`;
}

export function mergeImportedBirthdayCustomers(
  existing: BirthdayCustomer[],
  imported: BirthdayCustomer[],
  mode: 'merge' | 'replace'
): {
  nextCustomers: BirthdayCustomer[];
  addedCount: number;
  updatedCount: number;
} {
  if (mode === 'replace') {
    return {
      nextCustomers: imported,
      addedCount: imported.length,
      updatedCount: 0,
    };
  }

  const byKey = new Map<string, BirthdayCustomer>();
  const orderedKeys: string[] = [];

  for (const item of existing) {
    const key = buildCustomerLookupKey(item);
    byKey.set(key, item);
    orderedKeys.push(key);
  }

  let addedCount = 0;
  let updatedCount = 0;

  for (const incomingItem of imported) {
    const key = buildCustomerLookupKey(incomingItem);
    const prev = byKey.get(key);
    if (prev) {
      byKey.set(key, {
        ...prev,
        maKh: incomingItem.maKh || prev.maKh,
        tenKh: incomingItem.tenKh || prev.tenKh,
        sdt: incomingItem.sdt || prev.sdt,
        ngaySinh: incomingItem.ngaySinh || prev.ngaySinh,
        diaChi: incomingItem.diaChi || prev.diaChi,
        dsTichLuy: incomingItem.dsTichLuy > 0 ? incomingItem.dsTichLuy : prev.dsTichLuy,
        cap: incomingItem.cap || prev.cap,
        daChamSoc: prev.daChamSoc || incomingItem.daChamSoc,
        ghiChu: incomingItem.ghiChu || prev.ghiChu || '',
      });
      updatedCount += 1;
    } else {
      byKey.set(key, incomingItem);
      orderedKeys.unshift(key);
      addedCount += 1;
    }
  }

  return {
    nextCustomers: orderedKeys.map((k) => byKey.get(k)!).filter(Boolean),
    addedCount,
    updatedCount,
  };
}
