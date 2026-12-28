import {
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type FirestoreError,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import type {
  ShiftCloseAdjustmentItem,
  ShiftCloseCashCountItem,
  ShiftCloseComputedSummary,
  ShiftCloseDailyComputed,
  ShiftCloseDailyEntry,
  ShiftCloseExpenseItem,
  ShiftCloseMonthData,
} from '../types/shiftClose';
import { getTodayVN } from './sheetsApi';
import { getCurrentMonthIdVN } from './reportApi';
import { publishActivityNotification } from './activityNotificationApi';

const STORE_ID = 'ht23';
const INDEX_COLLECTION = 'shift_close_index';
const MONTHS_COLLECTION = 'shift_close_months';
const LOCAL_INDEX_KEY = 'ht23_shift_close_index_v1';
const LOCAL_MONTH_PREFIX = 'ht23_shift_close_month_v1_';

function round3(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

/**
 * Safely evaluates simple +/- numeric expressions (e.g. "891+1104-995", "-357+42+40", "1,250.5").
 * Never uses eval() or Function().
 */
export function evaluateCashExpression(raw: string | number): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? round3(raw) : 0;
  }
  const trimmed = String(raw || '')
    .trim()
    .replace(/^=/, '')
    .replace(/\s+/g, '')
    .replace(/,/g, '');
  if (!trimmed) return 0;
  if (!/^[+-]?\d*\.?\d+([+-]\d*\.?\d+)*$/.test(trimmed)) {
    const fallback = Number(trimmed);
    return Number.isFinite(fallback) ? round3(fallback) : 0;
  }
  const tokens = trimmed.match(/[+-]?\d*\.?\d+/g);
  if (!tokens) return 0;
  let total = 0;
  for (const token of tokens) {
    const n = Number(token);
    if (Number.isFinite(n)) total += n;
  }
  return round3(total);
}

export function parseSafeNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? round3(value) : 0;
  const cleaned = String(value ?? '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/,/g, '');
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? round3(n) : 0;
}

export function formatShiftAmount(value: number, showZero = true): string {
  const safe = round3(value);
  if (safe === 0) return showZero ? '0' : '—';
  const hasDecimals = Math.abs(safe - Math.round(safe)) > 0.0005;
  return safe.toLocaleString('vi-VN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: hasDecimals ? 3 : 0,
  });
}

export function formatShiftVndHint(thousandValue: number): string {
  const vnd = Math.round(round3(thousandValue) * 1000);
  return `${vnd.toLocaleString('vi-VN')} đ`;
}

export function isValidShiftMonthId(monthId: string): boolean {
  return /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(monthId);
}

export function createEmptyDailyEntry(day: number): ShiftCloseDailyEntry {
  return {
    day,
    doanhThu: 0,
    caThe: 0,
    ckQrMb: 0,
    cod: 0,
    tm24k: 0,
    traCoc: 0,
    traCocCk: 0,
    cocMoi: 0,
    cocMoiCk: 0,
    bHanh: 0,
    tiepQuy: 0,
    muaLaiTm: 0,
    muaLaiKtCk: 0,
    haoVang: 0,
    maDonHaoVang: '',
    unsubmitted: false,
    submitted: false,
  };
}

export function createEmptyShiftCloseMonth(
  monthId: string,
  actor?: { name?: string; code?: string }
): ShiftCloseMonthData {
  const safeMonthId = isValidShiftMonthId(monthId) ? monthId : getCurrentMonthIdVN();
  const [yStr, mStr] = safeMonthId.split('-');
  const year = Number(yStr) || 2026;
  const month = Number(mStr) || 1;
  const todayIso = getTodayVN();
  const defaultReportDate = todayIso.startsWith(safeMonthId)
    ? todayIso
    : `${safeMonthId}-01`;

  return {
    monthId: safeMonthId,
    year,
    month,
    reportDate: defaultReportDate,
    nguoiLap: (actor?.name || '').trim(),
    tonDauKy: 0,
    thuKhac: 0,
    ckCaNhan: 0,
    phanMem: 0,
    unsubmittedMode: 'auto',
    tienHangChuaNopManual: 0,
    dailyEntries: Array.from({ length: 31 }, (_, idx) => createEmptyDailyEntry(idx + 1)),
    chiPhiKhac: [],
    chiShip: [],
    adjustments: [
      { id: 'adj_1', label: 'Tiền ông địa', expression: '', amount: 0 },
      { id: 'adj_2', label: 'MKT', expression: '', amount: 0 },
    ],
    cashCounts: [
      { id: 'cash_1', label: 'Tiền mặt két 1', expression: '', amount: 0 },
      { id: 'cash_2', label: 'Tiền mặt két 2', expression: '', amount: 0 },
    ],
    updatedAtIso: new Date().toISOString(),
    updatedByName: (actor?.name || '').trim(),
    updatedByCode: (actor?.code || '').trim(),
  };
}

export function normalizeShiftCloseMonth(
  raw: Partial<ShiftCloseMonthData> | null | undefined,
  monthId: string,
  actor?: { name?: string; code?: string }
): ShiftCloseMonthData {
  const base = createEmptyShiftCloseMonth(monthId, actor);
  if (!raw || typeof raw !== 'object') return base;

  const byDay = new Map<number, ShiftCloseDailyEntry>();
  if (Array.isArray(raw.dailyEntries)) {
    for (const row of raw.dailyEntries) {
      const d = Math.trunc(Number(row?.day));
      if (d >= 1 && d <= 31) {
        byDay.set(d, {
          day: d,
          doanhThu: parseSafeNumber(row?.doanhThu),
          caThe: parseSafeNumber(row?.caThe),
          ckQrMb: parseSafeNumber(row?.ckQrMb),
          cod: parseSafeNumber(row?.cod),
          tm24k: parseSafeNumber(row?.tm24k),
          traCoc: parseSafeNumber(row?.traCoc),
          traCocCk: parseSafeNumber(row?.traCocCk),
          cocMoi: parseSafeNumber(row?.cocMoi),
          cocMoiCk: parseSafeNumber(row?.cocMoiCk),
          bHanh: parseSafeNumber(row?.bHanh),
          tiepQuy: parseSafeNumber(row?.tiepQuy),
          muaLaiTm: parseSafeNumber(row?.muaLaiTm),
          muaLaiKtCk: parseSafeNumber(row?.muaLaiKtCk),
          haoVang: parseSafeNumber(row?.haoVang),
          maDonHaoVang: String(row?.maDonHaoVang ?? '').slice(0, 120),
          unsubmitted: Boolean(row?.unsubmitted),
          submitted: Boolean(row?.submitted),
          submittedAtIso:
            typeof row?.submittedAtIso === 'string' ? row.submittedAtIso.slice(0, 48) : undefined,
          submittedAmount:
            row?.submittedAmount !== undefined ? parseSafeNumber(row.submittedAmount) : undefined,
        });
      }
    }
  }

  const dailyEntries: ShiftCloseDailyEntry[] = Array.from({ length: 31 }, (_, idx) => {
    const day = idx + 1;
    return byDay.get(day) || createEmptyDailyEntry(day);
  });

  const normalizeExpenses = (list: unknown): ShiftCloseExpenseItem[] => {
    if (!Array.isArray(list)) return [];
    return list.slice(0, 120).map((item, idx) => {
      const rec = (item || {}) as Partial<ShiftCloseExpenseItem>;
      return {
        id: String(rec.id || `exp_${idx + 1}`).slice(0, 48),
        day: String(rec.day ?? '').trim().slice(0, 10),
        content: String(rec.content ?? '').slice(0, 160),
        amount: parseSafeNumber(rec.amount),
        checked: Boolean(rec.checked),
      };
    });
  };

  const normalizeAdjustments = (list: unknown): ShiftCloseAdjustmentItem[] => {
    if (!Array.isArray(list)) return base.adjustments;
    return list.slice(0, 30).map((item, idx) => {
      const rec = (item || {}) as Partial<ShiftCloseAdjustmentItem>;
      const expr = String(rec.expression ?? (rec.amount ? String(rec.amount) : '')).slice(0, 120);
      return {
        id: String(rec.id || `adj_${idx + 1}`).slice(0, 48),
        label: String(rec.label ?? '').slice(0, 80),
        expression: expr,
        amount: expr ? evaluateCashExpression(expr) : parseSafeNumber(rec.amount),
      };
    });
  };

  const normalizeCashCounts = (list: unknown): ShiftCloseCashCountItem[] => {
    if (!Array.isArray(list)) return base.cashCounts;
    return list.slice(0, 30).map((item, idx) => {
      const rec = (item || {}) as Partial<ShiftCloseCashCountItem>;
      const expr = String(rec.expression ?? (rec.amount ? String(rec.amount) : '')).slice(0, 120);
      return {
        id: String(rec.id || `cash_${idx + 1}`).slice(0, 48),
        label: String(rec.label ?? '').slice(0, 80),
        expression: expr,
        amount: expr ? evaluateCashExpression(expr) : parseSafeNumber(rec.amount),
        linkedSubmittedDay:
          typeof rec.linkedSubmittedDay === 'number' &&
          rec.linkedSubmittedDay >= 1 &&
          rec.linkedSubmittedDay <= 31
            ? Math.trunc(rec.linkedSubmittedDay)
            : undefined,
      };
    });
  };

  return {
    monthId: base.monthId,
    year: base.year,
    month: base.month,
    reportDate:
      typeof raw.reportDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.reportDate)
        ? raw.reportDate
        : base.reportDate,
    nguoiLap: typeof raw.nguoiLap === 'string' ? raw.nguoiLap.slice(0, 100) : base.nguoiLap,
    tonDauKy: parseSafeNumber(raw.tonDauKy),
    thuKhac: parseSafeNumber(raw.thuKhac),
    ckCaNhan: parseSafeNumber(raw.ckCaNhan),
    phanMem: parseSafeNumber(raw.phanMem),
    unsubmittedMode: raw.unsubmittedMode === 'manual' ? 'manual' : 'auto',
    tienHangChuaNopManual: parseSafeNumber(raw.tienHangChuaNopManual),
    dailyEntries,
    chiPhiKhac: normalizeExpenses(raw.chiPhiKhac),
    chiShip: normalizeExpenses(raw.chiShip),
    adjustments: normalizeAdjustments(raw.adjustments),
    cashCounts: normalizeCashCounts(raw.cashCounts),
    updatedAtIso:
      typeof raw.updatedAtIso === 'string' && raw.updatedAtIso
        ? raw.updatedAtIso
        : base.updatedAtIso,
    updatedByName:
      typeof raw.updatedByName === 'string' ? raw.updatedByName : base.updatedByName,
    updatedByCode:
      typeof raw.updatedByCode === 'string' ? raw.updatedByCode : base.updatedByCode,
  };
}

/**
 * Pure formula engine reproducing EVERY formula from the Google Sheet
 * ("SỔ QUỸ" + "BC CUỐI NGÀY").
 */
export function computeShiftCloseSummary(data: ShiftCloseMonthData): ShiftCloseComputedSummary {
  const daily: ShiftCloseDailyComputed[] = data.dailyEntries.map((row) => {
    // J = B - C - D - E - H + I - F
    const dtNop = round3(
      row.doanhThu - row.caThe - row.ckQrMb - row.cod - row.traCoc + row.cocMoi - row.tm24k
    );
    // G = J
    const tienMat = dtNop;
    // Tiền mặt (PM) = DT nộp + Bảo hành (trước khi tiếp quỹ)
    const tienMatPm = round3(dtNop + row.bHanh);
    // M = Tiền mặt (PM) - Tiếp quỹ = J + K - L
    const stThucNop = round3(tienMatPm - row.tiepQuy);
    // N = F
    const dt24k = round3(row.tm24k);
    // Tiền hàng cần nộp về của ngày = Thực nộp (>0) + DT 24K (>0)
    const pendingAmount = round3(Math.max(0, stThucNop) + Math.max(0, dt24k));
    const isPendingSubmission = pendingAmount > 0 && !row.submitted;

    const hasAnyValue =
      row.doanhThu !== 0 ||
      row.caThe !== 0 ||
      row.ckQrMb !== 0 ||
      row.cod !== 0 ||
      row.tm24k !== 0 ||
      row.traCoc !== 0 ||
      (row.traCocCk || 0) !== 0 ||
      row.cocMoi !== 0 ||
      (row.cocMoiCk || 0) !== 0 ||
      row.bHanh !== 0 ||
      row.tiepQuy !== 0 ||
      row.muaLaiTm !== 0 ||
      row.muaLaiKtCk !== 0 ||
      row.haoVang !== 0 ||
      row.maDonHaoVang.trim() !== '' ||
      Boolean(row.submitted);

    return {
      ...row,
      dtNop,
      tienMat,
      tienMatPm,
      stThucNop,
      dt24k,
      pendingAmount,
      isPendingSubmission,
      hasAnyValue,
    };
  });

  const sumBy = (fn: (d: ShiftCloseDailyComputed) => number): number =>
    round3(daily.reduce((acc, item) => acc + fn(item), 0));

  const totals = {
    doanhThu: sumBy((d) => d.doanhThu), // B34
    caThe: sumBy((d) => d.caThe), // C34
    ckQrMb: sumBy((d) => d.ckQrMb), // D34
    cod: sumBy((d) => d.cod), // E34
    tm24k: sumBy((d) => d.tm24k), // F34
    tienMat: sumBy((d) => d.tienMat), // G34
    traCoc: sumBy((d) => d.traCoc), // H34
    traCocCk: sumBy((d) => d.traCocCk || 0),
    cocMoi: sumBy((d) => d.cocMoi), // I34
    cocMoiCk: sumBy((d) => d.cocMoiCk || 0),
    dtNop: sumBy((d) => d.dtNop), // J34
    bHanh: sumBy((d) => d.bHanh), // K34
    tiepQuy: sumBy((d) => d.tiepQuy), // L34
    stThucNop: sumBy((d) => d.stThucNop), // M34
    dt24k: sumBy((d) => d.dt24k), // N34
    muaLaiTm: sumBy((d) => d.muaLaiTm), // O34
    muaLaiKtCk: sumBy((d) => d.muaLaiKtCk), // P34
    haoVang: sumBy((d) => d.haoVang), // Q34
    tongMuaLai: 0, // P35 = O34 + Q34
  };
  totals.tongMuaLai = round3(totals.muaLaiTm + totals.haoVang);

  // Chi phí khác (V71) & Chi ship (Z71)
  const tongChiPhiKhac = round3(
    data.chiPhiKhac.reduce((acc, item) => acc + parseSafeNumber(item.amount), 0)
  );
  const tongChiShip = round3(
    data.chiShip.reduce((acc, item) => acc + parseSafeNumber(item.amount), 0)
  );

  // Quỹ trong kỳ (G43..G50)
  const tonDauKy = round3(data.tonDauKy); // G43
  const tiepQuyTrongKy = totals.tiepQuy; // G45 = L34
  const thuKhac = round3(data.thuKhac); // G46
  const nhapTrongKy = round3(tiepQuyTrongKy + thuKhac); // G44 = G45 + G46
  const muaLaiTrongKy = totals.tongMuaLai; // G48 = P35
  const chiKhacTrongKy = round3(tongChiPhiKhac + tongChiShip); // G49 = V71 + Z71
  const xuatTrongKy = round3(muaLaiTrongKy + chiKhacTrongKy); // G47 = G48 + G49
  const tonCuoiKy = round3(tonDauKy + nhapTrongKy - xuatTrongKy); // G50 = G43 + G44 - G47

  // Kiểm đếm tiền mặt & các khoản quỹ lẻ
  const tongQuyLe = round3(
    data.adjustments.reduce(
      (acc, item) =>
        acc + (item.expression ? evaluateCashExpression(item.expression) : parseSafeNumber(item.amount)),
      0
    )
  ); // J44
  const tongKiemDemTienMat = round3(
    data.cashCounts.reduce(
      (acc, item) =>
        acc + (item.expression ? evaluateCashExpression(item.expression) : parseSafeNumber(item.amount)),
      0
    )
  ); // M53
  const tienMatThucTe = round3(tongKiemDemTienMat + tongQuyLe); // C36 = M53 + J44
  const ckCaNhan = round3(data.ckCaNhan); // C37

  // Tiền hàng chưa nộp về: tự cộng dồn tất cả ngày có Thực nộp + DT 24K > 0 mà chưa bấm "Đã nộp"
  const pendingRows = daily.filter((d) => d.isPendingSubmission);
  const unsubmittedDays = pendingRows.map((d) => d.day);
  const submittedDays = daily.filter((d) => d.submitted && d.pendingAmount > 0).map((d) => d.day);
  const tienHangChuaNopAuto = round3(
    pendingRows.reduce((acc, d) => acc + d.pendingAmount, 0)
  );
  const tienHangChuaNopVe =
    data.unsubmittedMode === 'manual'
      ? round3(data.tienHangChuaNopManual)
      : tienHangChuaNopAuto;

  // Đối chiếu Sổ Quỹ (C38, C39, C40)
  const tongSoQuy = round3(tonCuoiKy + tienHangChuaNopVe); // C38 = G50 + tiền hàng chưa nộp về
  const phanMem = round3(data.phanMem); // C39 & B10
  const chenhLechSoQuy = round3(tienMatThucTe + ckCaNhan - tongSoQuy); // C40 = C36 + C37 - C38

  // BC CUỐI NGÀY (B7..B11)
  const bcQuy = tonCuoiKy; // B7 = 'SỔ QUỸ'!G50
  const bcTienHangChuaNopVe = tienHangChuaNopVe; // B8
  const bcTongThucTe = round3(bcQuy + bcTienHangChuaNopVe); // B9 = B7 + B8
  const bcPhanMem = phanMem; // B10
  const bcChenhLech = round3(bcPhanMem - bcTongThucTe); // B11 = B10 - B9

  return {
    daily,
    totals,
    tongChiPhiKhac,
    tongChiShip,
    tonDauKy,
    tiepQuyTrongKy,
    thuKhac,
    nhapTrongKy,
    muaLaiTrongKy,
    chiKhacTrongKy,
    xuatTrongKy,
    tonCuoiKy,
    tongQuyLe,
    tongKiemDemTienMat,
    tienMatThucTe,
    ckCaNhan,
    unsubmittedDays,
    submittedDays,
    tienHangChuaNopAuto,
    tienHangChuaNopVe,
    tongSoQuy,
    phanMem,
    chenhLechSoQuy,
    bcQuy,
    bcTienHangChuaNopVe,
    bcTongThucTe,
    bcPhanMem,
    bcChenhLech,
  };
}

// ==================== LOCAL CACHE (INSTANT 0MS HYDRATION) ====================

export function readCachedShiftCloseMonthsIndex(): string[] {
  try {
    const raw = localStorage.getItem(LOCAL_INDEX_KEY);
    if (!raw) return [getCurrentMonthIdVN()];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [getCurrentMonthIdVN()];
    const valid = parsed.filter((m): m is string => typeof m === 'string' && isValidShiftMonthId(m));
    return Array.from(new Set([getCurrentMonthIdVN(), ...valid])).sort((a, b) =>
      b.localeCompare(a)
    );
  } catch {
    return [getCurrentMonthIdVN()];
  }
}

export function writeCachedShiftCloseMonthsIndex(months: string[]): void {
  try {
    const unique = Array.from(
      new Set(months.filter((m) => isValidShiftMonthId(m)))
    ).sort((a, b) => b.localeCompare(a));
    localStorage.setItem(LOCAL_INDEX_KEY, JSON.stringify(unique));
  } catch {
    // ignore storage quota
  }
}

export function readCachedShiftCloseMonth(
  monthId: string,
  actor?: { name?: string; code?: string }
): ShiftCloseMonthData | null {
  try {
    const raw = localStorage.getItem(`${LOCAL_MONTH_PREFIX}${monthId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ShiftCloseMonthData>;
    return normalizeShiftCloseMonth(parsed, monthId, actor);
  } catch {
    return null;
  }
}

export function writeCachedShiftCloseMonth(data: ShiftCloseMonthData): void {
  try {
    localStorage.setItem(`${LOCAL_MONTH_PREFIX}${data.monthId}`, JSON.stringify(data));
    const currentIndex = readCachedShiftCloseMonthsIndex();
    if (!currentIndex.includes(data.monthId)) {
      writeCachedShiftCloseMonthsIndex([data.monthId, ...currentIndex]);
    }
  } catch {
    // ignore storage quota
  }
}

// ==================== FIRESTORE CLOUD SYNC ====================

function sanitizeActorCode(code: string): string {
  const cleaned = (code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  return cleaned.slice(0, 32) || 'STAFF';
}

function resolveActorUid(actorCode: string): string {
  const firebaseUser = auth.currentUser;
  if (firebaseUser && firebaseUser.emailVerified && /^[a-zA-Z0-9_-]+$/.test(firebaseUser.uid)) {
    return firebaseUser.uid;
  }
  return `staff_${sanitizeActorCode(actorCode)}`;
}

export function subscribeShiftCloseIndex(
  onUpdate: (months: string[]) => void,
  onError?: (err: FirestoreError) => void
): () => void {
  const ref = doc(db, INDEX_COLLECTION, STORE_ID);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onUpdate(readCachedShiftCloseMonthsIndex());
        return;
      }
      const data = snap.data();
      const rawMonths = Array.isArray(data?.months) ? data.months : [];
      const valid = rawMonths.filter(
        (m: unknown): m is string => typeof m === 'string' && isValidShiftMonthId(m)
      );
      const merged = Array.from(new Set([getCurrentMonthIdVN(), ...valid])).sort((a, b) =>
        b.localeCompare(a)
      );
      writeCachedShiftCloseMonthsIndex(merged);
      onUpdate(merged);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeShiftCloseMonth(
  monthId: string,
  onUpdate: (data: ShiftCloseMonthData | null) => void,
  onError?: (err: FirestoreError) => void
): () => void {
  if (!isValidShiftMonthId(monthId)) {
    onUpdate(null);
    return () => {};
  }
  const ref = doc(db, MONTHS_COLLECTION, monthId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      const docData = snap.data();
      const rawJson = typeof docData?.payloadJson === 'string' ? docData.payloadJson : '';
      if (!rawJson) {
        onUpdate(null);
        return;
      }
      try {
        const parsed = JSON.parse(rawJson) as Partial<ShiftCloseMonthData>;
        const normalized = normalizeShiftCloseMonth(parsed, monthId);
        writeCachedShiftCloseMonth(normalized);
        onUpdate(normalized);
      } catch {
        onUpdate(null);
      }
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function fetchShiftCloseMonthOnce(
  monthId: string
): Promise<ShiftCloseMonthData | null> {
  if (!isValidShiftMonthId(monthId)) return null;
  try {
    const ref = doc(db, MONTHS_COLLECTION, monthId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const rawJson = typeof snap.data()?.payloadJson === 'string' ? snap.data().payloadJson : '';
    if (!rawJson) return null;
    const parsed = JSON.parse(rawJson) as Partial<ShiftCloseMonthData>;
    const normalized = normalizeShiftCloseMonth(parsed, monthId);
    writeCachedShiftCloseMonth(normalized);
    return normalized;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `${MONTHS_COLLECTION}/${monthId}`);
    return null;
  }
}

export async function saveShiftCloseMonthToCloud(
  data: ShiftCloseMonthData,
  actor: { code: string; name: string },
  activitySummary?: string
): Promise<ShiftCloseMonthData> {
  const actorCode = sanitizeActorCode(actor.code);
  const actorUid = resolveActorUid(actorCode);
  const nowIso = new Date().toISOString();

  const normalized: ShiftCloseMonthData = normalizeShiftCloseMonth(
    {
      ...data,
      updatedAtIso: nowIso,
      updatedByCode: actorCode,
      updatedByName: (actor.name || actorCode).trim().slice(0, 100),
    },
    data.monthId,
    actor
  );

  // Optimistic local write for 0ms instant persistence
  writeCachedShiftCloseMonth(normalized);

  const payloadJson = JSON.stringify(normalized);
  if (payloadJson.length > 240000) {
    throw new Error('Dữ liệu Kết ca vượt quá giới hạn dung lượng lưu trữ.');
  }

  const monthRef = doc(db, MONTHS_COLLECTION, normalized.monthId);
  const indexRef = doc(db, INDEX_COLLECTION, STORE_ID);

  try {
    await runTransaction(db, async (tx) => {
      const [monthSnap, indexSnap] = await Promise.all([tx.get(monthRef), tx.get(indexRef)]);

      if (monthSnap.exists()) {
        tx.update(monthRef, {
          payloadJson,
          updatedByCode: actorCode,
          updatedByUid: actorUid,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(monthRef, {
          monthId: normalized.monthId,
          year: normalized.year,
          month: normalized.month,
          payloadJson,
          updatedByCode: actorCode,
          updatedByUid: actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const existingMonths: string[] =
        indexSnap.exists() && Array.isArray(indexSnap.data()?.months)
          ? indexSnap
              .data()
              .months.filter(
                (m: unknown): m is string => typeof m === 'string' && isValidShiftMonthId(m)
              )
          : [];
      const mergedMonths = Array.from(new Set([normalized.monthId, ...existingMonths]))
        .sort((a, b) => b.localeCompare(a))
        .slice(0, 120);
      const latestMonth = mergedMonths[0] || normalized.monthId;

      if (indexSnap.exists()) {
        tx.update(indexRef, {
          months: mergedMonths,
          latestMonth,
          updatedByCode: actorCode,
          updatedByUid: actorUid,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(indexRef, {
          storeId: STORE_ID,
          months: mergedMonths,
          latestMonth,
          updatedByCode: actorCode,
          updatedByUid: actorUid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });

    void publishActivityNotification({
      module: 'shift_close',
      actionText: 'đã lưu dữ liệu Kết ca',
      detail:
        activitySummary ||
        `Sổ quỹ tháng ${String(normalized.month).padStart(2, '0')}/${normalized.year}`,
      actor: { code: actorCode, name: actor.name },
    });

    return normalized;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${MONTHS_COLLECTION}/${normalized.monthId}`);
    throw err;
  }
}

// ==================== EXCEL IMPORT & EXPORT (EXACT GOOGLE SHEET FORMAT) ====================

export async function parseShiftCloseExcelFile(
  file: File,
  targetMonthId: string,
  actor?: { name?: string; code?: string }
): Promise<ShiftCloseMonthData> {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellFormula: true });

  const ledgerSheetName =
    wb.SheetNames.find((n) => /sổ\s*quỹ|so\s*quy/i.test(n)) || wb.SheetNames[0];
  const reportSheetName = wb.SheetNames.find((n) => /bc\s*cuối\s*ngày|cuoi\s*ngay/i.test(n));

  const ws = wb.Sheets[ledgerSheetName];
  if (!ws) {
    throw new Error('Không tìm thấy sheet SỔ QUỸ trong file Excel.');
  }

  const getNum = (addr: string): number => {
    const cell = ws[addr];
    if (!cell || cell.v === undefined || cell.v === null || cell.v === '') return 0;
    return parseSafeNumber(cell.v);
  };
  const getStr = (addr: string): string => {
    const cell = ws[addr];
    if (!cell || cell.v === undefined || cell.v === null) return '';
    return String(cell.v).trim();
  };
  const getExpr = (addr: string): { expression: string; amount: number } => {
    const cell = ws[addr];
    if (!cell) return { expression: '', amount: 0 };
    if (typeof cell.f === 'string' && cell.f.trim()) {
      const cleanedFormula = cell.f.trim().replace(/^=/, '');
      const val = parseSafeNumber(cell.v);
      return {
        expression: /^[+-]?\d*\.?\d+([+-]\d*\.?\d+)*$/.test(cleanedFormula.replace(/\s+/g, ''))
          ? cleanedFormula
          : String(val),
        amount: val,
      };
    }
    const val = parseSafeNumber(cell.v);
    return { expression: val !== 0 ? String(val) : '', amount: val };
  };

  const base = createEmptyShiftCloseMonth(targetMonthId, actor);

  // Detect unsubmitted days referenced inside C38 formula (e.g. G50+M27+N27+M28+N28)
  const unsubmittedDaySet = new Set<number>();
  const c38Formula = typeof ws['C38']?.f === 'string' ? ws['C38'].f : '';
  const rowMatches = c38Formula.match(/[MN](\d+)/gi) || [];
  for (const m of rowMatches) {
    const rowNum = Number(m.slice(1));
    const day = rowNum - 2; // R3 = day 1
    if (day >= 1 && day <= 31) {
      unsubmittedDaySet.add(day);
    }
  }

  // Parse 31 daily rows (R3..R33)
  base.dailyEntries = Array.from({ length: 31 }, (_, idx) => {
    const r = idx + 3;
    const day = idx + 1;
    const isMarkedUnsubmitted = unsubmittedDaySet.has(day);
    return {
      day,
      doanhThu: getNum(`B${r}`),
      caThe: getNum(`C${r}`),
      ckQrMb: getNum(`D${r}`),
      cod: getNum(`E${r}`),
      tm24k: getNum(`F${r}`),
      traCoc: getNum(`H${r}`),
      traCocCk: 0,
      cocMoi: getNum(`I${r}`),
      cocMoiCk: 0,
      bHanh: getNum(`K${r}`),
      tiepQuy: getNum(`L${r}`),
      muaLaiTm: getNum(`O${r}`),
      muaLaiKtCk: getNum(`P${r}`),
      haoVang: getNum(`Q${r}`),
      maDonHaoVang: getStr(`R${r}`),
      unsubmitted: isMarkedUnsubmitted,
      // In historical Sổ Quỹ workbooks, days not referenced in C38 were already remitted
      submitted: unsubmittedDaySet.size > 0 ? !isMarkedUnsubmitted : false,
    };
  });

  // Parse CHI PHÍ KHÁC (T3:W70) & CHI SHIP (X3:AA70)
  const chiPhiKhac: ShiftCloseExpenseItem[] = [];
  const chiShip: ShiftCloseExpenseItem[] = [];
  for (let r = 3; r <= 70; r++) {
    const tDay = getStr(`T${r}`);
    const uContent = getStr(`U${r}`);
    const vAmount = getNum(`V${r}`);
    const wMark = getStr(`W${r}`);
    if (uContent || vAmount !== 0) {
      chiPhiKhac.push({
        id: `exp_other_${r}`,
        day: tDay,
        content: uContent,
        amount: vAmount,
        checked: wMark.toLowerCase() === 'x',
      });
    }

    const xDay = getStr(`X${r}`);
    const yContent = getStr(`Y${r}`);
    const zAmount = getNum(`Z${r}`);
    const aaMark = getStr(`AA${r}`);
    if (yContent || zAmount !== 0) {
      chiShip.push({
        id: `exp_ship_${r}`,
        day: xDay,
        content: yContent,
        amount: zAmount,
        checked: aaMark.toLowerCase() === 'x',
      });
    }
  }
  base.chiPhiKhac = chiPhiKhac;
  base.chiShip = chiShip;

  // Parse adjustments I36:J43
  const adjustments: ShiftCloseAdjustmentItem[] = [];
  for (let r = 36; r <= 43; r++) {
    const label = getStr(`I${r}`);
    const exprObj = getExpr(`J${r}`);
    if (label || exprObj.amount !== 0) {
      adjustments.push({
        id: `adj_${r}`,
        label: label || `Khoản ${adjustments.length + 1}`,
        expression: exprObj.expression,
        amount: exprObj.amount,
      });
    }
  }
  if (adjustments.length > 0) base.adjustments = adjustments;

  // Parse cash counts M43:M52
  const cashCounts: ShiftCloseCashCountItem[] = [];
  for (let r = 43; r <= 52; r++) {
    const exprObj = getExpr(`M${r}`);
    if (exprObj.amount !== 0) {
      cashCounts.push({
        id: `cash_${r}`,
        label: `Mục tiền mặt ${cashCounts.length + 1}`,
        expression: exprObj.expression,
        amount: exprObj.amount,
      });
    }
  }
  if (cashCounts.length > 0) base.cashCounts = cashCounts;

  // Fund & reconciliation fields
  base.tonDauKy = getNum('G43');
  base.thuKhac = getNum('G46');
  base.ckCaNhan = getNum('C37');
  base.phanMem = getNum('C39');

  // Parse BC CUỐI NGÀY overrides if present
  if (reportSheetName && wb.Sheets[reportSheetName]) {
    const rws = wb.Sheets[reportSheetName];
    const b8 = parseSafeNumber(rws['B8']?.v);
    const b10 = parseSafeNumber(rws['B10']?.v);
    if (b10 !== 0 && base.phanMem === 0) base.phanMem = b10;
    if (unsubmittedDaySet.size === 0 && b8 !== 0) {
      base.unsubmittedMode = 'manual';
      base.tienHangChuaNopManual = b8;
    }
  }

  return normalizeShiftCloseMonth(base, targetMonthId, actor);
}

export interface SalesStatementParsedOrder {
  orderCode: string;
  day: number;
  monthId: string;
  customer: string;
  staff: string;
  doanhThu: number;
  thanhTienRaw: number;
  caThe: number;
  chuyenKhoan: number;
  tienMat: number;
  datTruoc: number;
  doiHang: number;
  doiTruMua: number;
  is24k: boolean;
  tm24k: number;
}

export interface SalesStatementDaySummary {
  monthId: string;
  day: number;
  orderCount: number;
  doanhThu: number;
  thanhTienRaw: number;
  caThe: number;
  ckQrMb: number;
  traCoc: number;
  muaLaiTm: number;
  tienMatTotal: number;
  tm24k: number;
  orders: SalesStatementParsedOrder[];
}

export type SmartFileImportResult =
  | {
      kind: 'sales_statement';
      fileName: string;
      primaryMonthId: string;
      days: SalesStatementDaySummary[];
      totalOrders: number;
    }
  | {
      kind: 'so_quy_workbook';
      fileName: string;
      monthData: ShiftCloseMonthData;
    };

function normalizeHeaderKey(val: unknown): string {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ');
}

function parseVnDateString(text: string): { year: number; month: number; day: number } | null {
  const m = String(text || '').match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  let year = Number(m[3]);
  if (year < 100) year += 2000;
  if (day < 1 || day > 31 || month < 1 || month > 12 || year < 2020 || year > 2040) {
    return null;
  }
  return { year, month, day };
}

function isBinarySpreadsheetBuffer(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  // ZIP (.xlsx / .xlsm) starts with PK\x03\x04
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    return true;
  }
  // Legacy OLE2 (.xls) starts with D0 CF 11 E0
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    return true;
  }
  return false;
}

/**
 * Smart universal importer: reads .csv, .xlsx, .xls (or extensionless POS exports)
 * and auto-detects whether it is a daily "BẢNG KÊ BÁN HÀNG" statement or a full "SỔ QUỸ" workbook.
 */
export async function parseSmartShiftCloseFile(
  file: File,
  fallbackMonthId: string,
  fallbackDay: number,
  actor?: { name?: string; code?: string }
): Promise<SmartFileImportResult> {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const isBinary = isBinarySpreadsheetBuffer(bytes);

  const wb = isBinary
    ? XLSX.read(buf, { type: 'array', cellFormula: true })
    : XLSX.read(new TextDecoder('utf-8').decode(bytes), { type: 'string' });

  // 1. Check if this is a full SỔ QUỸ monthly workbook
  const hasSoQuySheet = wb.SheetNames.some((n) => /sổ\s*quỹ|so\s*quy/i.test(n));
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  const firstRows = firstSheet
    ? (XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' }) as unknown[][])
    : [];

  const firstRowNormalized = (firstRows[0] || []).map(normalizeHeaderKey);
  const looksLikeSoQuyHeaders =
    firstRowNormalized.includes('doanh thu') &&
    (firstRowNormalized.includes('dt nop') || firstRowNormalized.includes('st thuc nop'));

  if (hasSoQuySheet || looksLikeSoQuyHeaders) {
    const monthData = await parseShiftCloseExcelFile(file, fallbackMonthId, actor);
    return {
      kind: 'so_quy_workbook',
      fileName: file.name,
      monthData,
    };
  }

  // 2. Otherwise parse as "BẢNG KÊ BÁN HÀNG" (POS sales statement)
  let targetRows = firstRows;
  let headerIdx = -1;
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }) as unknown[][];
    const idx = rows.findIndex((r) => {
      if (!Array.isArray(r)) return false;
      const norm = r.map(normalizeHeaderKey);
      return (
        norm.includes('ngay') &&
        (norm.includes('thanh tien') || norm.includes('thanh toan')) &&
        (norm.includes('ca the') || norm.includes('chuyen khoan'))
      );
    });
    if (idx !== -1) {
      targetRows = rows;
      headerIdx = idx;
      break;
    }
  }

  if (headerIdx === -1) {
    throw new Error(
      'Không nhận diện được định dạng file. Hãy chọn file "Bảng kê bán hàng" (.csv/.xlsx) hoặc file "Sổ quỹ" (.xlsx).'
    );
  }

  // Extract default report date from title rows above header (e.g. "Ngày 25/12/2026")
  let defaultDate: { year: number; month: number; day: number } | null = null;
  for (let r = 0; r < headerIdx; r++) {
    for (const cell of targetRows[r] || []) {
      const parsed = parseVnDateString(String(cell ?? ''));
      if (parsed) {
        defaultDate = parsed;
        break;
      }
    }
    if (defaultDate) break;
  }

  const headerNorm = (targetRows[headerIdx] || []).map(normalizeHeaderKey);
  const findCol = (candidates: string[]): number => {
    for (const cand of candidates) {
      const idx = headerNorm.indexOf(cand);
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const colNgay = findCol(['ngay']);
  const colGio = findCol(['gio']);
  const colNhomHang = findCol(['nhom hang/quay', 'nhom hang']);
  const colLoaiVang = findCol(['loai vang']);
  const colDatTruoc = findCol(['dat truoc', 'tra coc']);
  const colDoiHang = findCol(['doi hang']);
  const colThanhToan = findCol(['thanh toan']); // First occurrence = payment amount
  const colCaThe = findCol(['ca the']);
  const colChuyenKhoan = findCol(['chuyen khoan', 'ck qr mb']);
  const colDoiTruMua = findCol(['doi tru mua']);
  const colTienMat = findCol(['tien mat']);
  const colThanhTien = findCol(['thanh tien']);
  const colKhachHang = findCol(['khach hang']);
  const colNhanVien = findCol(['nhan vien']);

  const [fbY, fbM] = fallbackMonthId.split('-').map(Number);
  const fallbackDateObj = defaultDate || {
    year: fbY || 2026,
    month: fbM || 12,
    day: Math.min(31, Math.max(1, fallbackDay || 1)),
  };

  interface RawOrderAcc {
    orderCode: string;
    dateObj: { year: number; month: number; day: number };
    hasExplicitItemDate: boolean;
    customer: string;
    staff: string;
    datTruoc: number;
    doiHang: number;
    thanhToan: number;
    caThe: number;
    chuyenKhoan: number;
    doiTruMua: number;
    tienMat: number;
    thanhTienRaw: number;
    itemCount: number;
    has24kItem: boolean;
    allItems24k: boolean;
  }

  const parsedOrders: RawOrderAcc[] = [];
  let currentOrder: RawOrderAcc | null = null;

  for (let i = headerIdx + 1; i < targetRows.length; i++) {
    const row = targetRows[i];
    if (!Array.isArray(row)) continue;
    const c0 = String(row[colNgay >= 0 ? colNgay : 0] ?? '').trim();
    const c0Norm = normalizeHeaderKey(c0);

    if (c0Norm === 'so phieu' || c0Norm.startsWith('tong cong')) {
      currentOrder = null;
      continue;
    }

    if (c0Norm === 'don hang') {
      const orderCode = String(row[colGio >= 0 ? colGio : 1] ?? '').trim();
      const datTruoc = colDatTruoc >= 0 ? parseSafeNumber(row[colDatTruoc]) : 0;
      const doiHang = colDoiHang >= 0 ? parseSafeNumber(row[colDoiHang]) : 0;
      const thanhToan = colThanhToan >= 0 ? parseSafeNumber(row[colThanhToan]) : 0;
      const caThe = colCaThe >= 0 ? parseSafeNumber(row[colCaThe]) : 0;
      const chuyenKhoan = colChuyenKhoan >= 0 ? parseSafeNumber(row[colChuyenKhoan]) : 0;
      const doiTruMua = colDoiTruMua >= 0 ? parseSafeNumber(row[colDoiTruMua]) : 0;
      const tienMat = colTienMat >= 0 ? parseSafeNumber(row[colTienMat]) : 0;
      const thanhTienRaw = colThanhTien >= 0 ? parseSafeNumber(row[colThanhTien]) : 0;
      const customer = colKhachHang >= 0 ? String(row[colKhachHang] ?? '').trim() : '';
      const staff = colNhanVien >= 0 ? String(row[colNhanVien] ?? '').trim() : '';

      // Also try parsing YYMMDD prefix from order code (e.g. 261225-HT23-374046 -> 2026-12-25)
      let codeDate: { year: number; month: number; day: number } | null = null;
      const codeMatch = orderCode.match(/^(\d{2})(\d{2})(\d{2})-/);
      if (codeMatch) {
        const yy = 2000 + Number(codeMatch[1]);
        const mm = Number(codeMatch[2]);
        const dd = Number(codeMatch[3]);
        if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
          codeDate = { year: yy, month: mm, day: dd };
        }
      }

      currentOrder = {
        orderCode,
        dateObj: codeDate || defaultDate || fallbackDateObj,
        hasExplicitItemDate: Boolean(codeDate),
        customer,
        staff,
        datTruoc,
        doiHang,
        thanhToan,
        caThe,
        chuyenKhoan,
        doiTruMua,
        tienMat,
        thanhTienRaw,
        itemCount: 0,
        has24kItem: false,
        allItems24k: true,
      };
      parsedOrders.push(currentOrder);
      continue;
    }

    // Item line belonging to currentOrder (starts with date like 25/12/26)
    const itemDate = parseVnDateString(c0);
    if (itemDate && currentOrder) {
      if (!currentOrder.hasExplicitItemDate) {
        currentOrder.dateObj = itemDate;
        currentOrder.hasExplicitItemDate = true;
      }
      const nhom = colNhomHang >= 0 ? String(row[colNhomHang] ?? '').trim().toUpperCase() : '';
      const loai = colLoaiVang >= 0 ? String(row[colLoaiVang] ?? '').trim().toUpperCase() : '';
      const isItem24k = loai === '24K' || nhom === '24K';
      currentOrder.itemCount += 1;
      if (isItem24k) {
        currentOrder.has24kItem = true;
      } else {
        currentOrder.allItems24k = false;
      }
    }
  }

  if (parsedOrders.length === 0) {
    throw new Error('Không tìm thấy dòng "Đơn hàng" nào trong file Bảng kê bán hàng.');
  }

  // Group parsed orders by (monthId, day)
  const dayBuckets = new Map<string, SalesStatementDaySummary>();

  for (const o of parsedOrders) {
    const mId = `${o.dateObj.year}-${String(o.dateObj.month).padStart(2, '0')}`;
    const key = `${mId}__${o.dateObj.day}`;
    const is24k = o.itemCount > 0 && o.has24kItem && o.allItems24k;
    const tm24k = is24k && o.tienMat > 0 ? o.tienMat : 0;

    // Reconciled revenue: Đặt trước + Đổi hàng + Thanh toán (matches Sổ Quỹ B exact to 1 unit, avoiding POS rounding drift)
    const paymentSum = round3(o.datTruoc + o.doiHang + o.thanhToan);
    const doanhThu = paymentSum > 0 ? paymentSum : o.thanhTienRaw;

    const orderItem: SalesStatementParsedOrder = {
      orderCode: o.orderCode,
      day: o.dateObj.day,
      monthId: mId,
      customer: o.customer,
      staff: o.staff,
      doanhThu,
      thanhTienRaw: o.thanhTienRaw,
      caThe: o.caThe,
      chuyenKhoan: o.chuyenKhoan,
      tienMat: o.tienMat,
      datTruoc: o.datTruoc,
      doiHang: o.doiHang,
      doiTruMua: o.doiTruMua,
      is24k,
      tm24k,
    };

    let bucket = dayBuckets.get(key);
    if (!bucket) {
      bucket = {
        monthId: mId,
        day: o.dateObj.day,
        orderCount: 0,
        doanhThu: 0,
        thanhTienRaw: 0,
        caThe: 0,
        ckQrMb: 0,
        traCoc: 0,
        muaLaiTm: 0,
        tienMatTotal: 0,
        tm24k: 0,
        orders: [],
      };
      dayBuckets.set(key, bucket);
    }

    bucket.orderCount += 1;
    bucket.doanhThu = round3(bucket.doanhThu + orderItem.doanhThu);
    bucket.thanhTienRaw = round3(bucket.thanhTienRaw + orderItem.thanhTienRaw);
    bucket.caThe = round3(bucket.caThe + orderItem.caThe);
    bucket.ckQrMb = round3(bucket.ckQrMb + orderItem.chuyenKhoan);
    bucket.traCoc = round3(bucket.traCoc + orderItem.datTruoc);
    bucket.muaLaiTm = round3(bucket.muaLaiTm + orderItem.doiHang + orderItem.doiTruMua);
    bucket.tienMatTotal = round3(bucket.tienMatTotal + orderItem.tienMat);
    bucket.tm24k = round3(bucket.tm24k + orderItem.tm24k);
    bucket.orders.push(orderItem);
  }

  const days = Array.from(dayBuckets.values()).sort((a, b) =>
    a.monthId !== b.monthId ? a.monthId.localeCompare(b.monthId) : a.day - b.day
  );

  const primaryMonthId =
    (defaultDate && `${defaultDate.year}-${String(defaultDate.month).padStart(2, '0')}`) ||
    days[0]?.monthId ||
    fallbackMonthId;

  return {
    kind: 'sales_statement',
    fileName: file.name,
    primaryMonthId,
    days,
    totalOrders: parsedOrders.length,
  };
}

export async function exportShiftCloseToExcel(
  data: ShiftCloseMonthData,
  computed: ShiftCloseComputedSummary
): Promise<void> {
  const XLSX = await import('xlsx');

  const ledgerRows: Array<Array<string | number>> = [
    [
      'NGÀY',
      'DOANH THU',
      'CÀ THẺ',
      'CHUYỂN KHOẢN QR MB',
      'COD',
      'TM 24K',
      'TIỀN MẶT',
      'TRẢ CỌC',
      'CỌC MỚI',
      'DT NỘP',
      'BHANH',
      'TIẾP QUỸ',
      'ST THỰC NỘP',
      'DT24K',
      'MUA LẠI (TM)',
      'MUA LẠI (KT CK)',
      'HAO VÀNG',
      'MÃ ĐƠN HAO VÀNG',
    ],
  ];

  for (const d of computed.daily) {
    ledgerRows.push([
      d.day,
      d.doanhThu || '',
      d.caThe || '',
      d.ckQrMb || '',
      d.cod || '',
      d.tm24k || '',
      d.tienMat,
      d.traCoc || '',
      d.cocMoi || '',
      d.dtNop,
      d.bHanh || '',
      d.tiepQuy || '',
      d.stThucNop,
      d.dt24k || '',
      d.muaLaiTm || '',
      d.muaLaiKtCk || '',
      d.haoVang || '',
      d.maDonHaoVang || '',
    ]);
  }

  ledgerRows.push([
    'TỔNG',
    computed.totals.doanhThu,
    computed.totals.caThe,
    computed.totals.ckQrMb,
    computed.totals.cod,
    computed.totals.tm24k,
    computed.totals.tienMat,
    computed.totals.traCoc,
    computed.totals.cocMoi,
    computed.totals.dtNop,
    computed.totals.bHanh,
    computed.totals.tiepQuy,
    computed.totals.stThucNop,
    computed.totals.dt24k,
    computed.totals.muaLaiTm,
    computed.totals.muaLaiKtCk,
    computed.totals.haoVang,
    `Tổng mua lại (TM + Hao vàng): ${computed.totals.tongMuaLai}`,
  ]);

  ledgerRows.push([]);
  ledgerRows.push(['ĐỐI CHIẾU KẾT CA', 'SỐ TIỀN (nghìn đ)', '', 'TỔNG HỢP QUỸ', 'SỐ TIỀN (nghìn đ)']);
  ledgerRows.push(['TIỀN MẶT THỰC TẾ', computed.tienMatThucTe, '', 'TỒN ĐẦU KỲ', computed.tonDauKy]);
  ledgerRows.push(['CK CÁ NHÂN', computed.ckCaNhan, '', 'NHẬP TRONG KỲ', computed.nhapTrongKy]);
  ledgerRows.push(['TỔNG (G50 + Chưa nộp)', computed.tongSoQuy, '', '1. Tiếp quỹ', computed.tiepQuyTrongKy]);
  ledgerRows.push(['PHẦN MỀM', computed.phanMem, '', '2. Thu khác', computed.thuKhac]);
  ledgerRows.push(['CHÊNH LỆCH', computed.chenhLechSoQuy, '', 'XUẤT TRONG KỲ', computed.xuatTrongKy]);
  ledgerRows.push(['', '', '', '1. Mua lại (TM + Hao vàng)', computed.muaLaiTrongKy]);
  ledgerRows.push(['', '', '', '3. Chi khác (CP khác + Ship)', computed.chiKhacTrongKy]);
  ledgerRows.push(['', '', '', 'TỒN CUỐI KỲ', computed.tonCuoiKy]);

  const expenseRows: Array<Array<string | number>> = [
    ['LOẠI CHI', 'NGÀY', 'NỘI DUNG', 'SỐ TIỀN (nghìn đ)', 'ĐÁNH DẤU'],
    ...data.chiPhiKhac.map((e) => ['Chi phí khác', e.day, e.content, e.amount, e.checked ? 'X' : '']),
    ['TỔNG CHI PHÍ KHÁC', '', '', computed.tongChiPhiKhac, ''],
    [],
    ...data.chiShip.map((e) => ['Chi ship', e.day, e.content, e.amount, e.checked ? 'X' : '']),
    ['TỔNG CHI SHIP', '', '', computed.tongChiShip, ''],
    ['TỔNG CỘNG CHI KHÁC', '', '', computed.chiKhacTrongKy, ''],
  ];

  const reportRows: Array<Array<string | number>> = [
    ['BÁO CÁO TIỀN TỒN LẠI HT23', ''],
    ['Ngày báo cáo', data.reportDate],
    ['Tháng sổ quỹ', data.monthId],
    [],
    ['HẠNG MỤC', 'SỐ TIỀN (nghìn đ)'],
    ['QUỸ (Tồn cuối kỳ)', computed.bcQuy],
    ['TIỀN HÀNG CHƯA NỘP VỀ', computed.bcTienHangChuaNopVe],
    ['TỔNG THỰC TẾ', computed.bcTongThucTe],
    ['PHẦN MỀM', computed.bcPhanMem],
    ['CHÊNH LỆCH (Phần mềm - Thực tế)', computed.bcChenhLech],
    [],
    ['NGƯỜI LẬP', data.nguoiLap || ''],
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ledgerRows), 'SO QUY');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(expenseRows), 'CHI KHAC');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(reportRows), 'BC CUOI NGAY');

  XLSX.writeFile(wb, `Ket_Ca_HT23_${data.monthId}.xlsx`);
}
