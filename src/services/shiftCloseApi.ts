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
  ShiftCloseDailySlipData,
  ShiftCloseExpenseItem,
  ShiftCloseMonthData,
  ShiftCloseReportSnapshot,
} from '../types/shiftClose';
import { getTodayVN } from './sheetsApi';
import { getCurrentMonthIdVN } from './reportApi';
import { publishActivityNotification } from './activityNotificationApi';

const STORE_ID = 'ht23';
const INDEX_COLLECTION = 'shift_close_index';
const MONTHS_COLLECTION = 'shift_close_months';
const LOCAL_INDEX_KEY = 'ht23_shift_close_index_v1';
const LOCAL_MONTH_PREFIX = 'ht23_shift_close_month_v1_';

export const SHIFT_CLOSE_GOOGLE_SHEET_ID = '1DA9t9b29xNhzMWY6YakpNLBSDlKkjTrg';
export const SHIFT_CLOSE_GOOGLE_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/1DA9t9b29xNhzMWY6YakpNLBSDlKkjTrg/edit?gid=1199789570#gid=1199789570';
export const DEFAULT_GOOGLE_SHEET_MONTH_ID = '2026-12';

const SHIFT_CLOSE_SHEET_ID_RE = /^[A-Za-z0-9_-]{20,80}$/;
const SHIFT_CLOSE_SHEET_PATH_RE = /^\/spreadsheets\/d\/([A-Za-z0-9_-]{20,80})(?:\/|$)/;

/**
 * Validates and normalizes a Google Sheets URL so only official https://docs.google.com/spreadsheets/d/...
 * links are ever stored or rendered in href attributes.
 */
export function sanitizeShiftCloseGoogleSheetUrl(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (SHIFT_CLOSE_SHEET_ID_RE.test(trimmed)) {
    return `https://docs.google.com/spreadsheets/d/${trimmed}/edit`;
  }
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'docs.google.com') {
      return '';
    }
    const match = parsed.pathname.match(SHIFT_CLOSE_SHEET_PATH_RE);
    if (!match || !match[1] || !SHIFT_CLOSE_SHEET_ID_RE.test(match[1])) {
      return '';
    }
    const gidParam = parsed.searchParams.get('gid');
    const gidHashMatch = parsed.hash.match(/gid=(\d+)/);
    const safeGid =
      (gidParam && /^\d+$/.test(gidParam) ? gidParam : '') ||
      (gidHashMatch && gidHashMatch[1] ? gidHashMatch[1] : '');
    return safeGid
      ? `https://docs.google.com/spreadsheets/d/${match[1]}/edit?gid=${safeGid}#gid=${safeGid}`
      : `https://docs.google.com/spreadsheets/d/${match[1]}/edit`;
  } catch {
    return '';
  }
}

export function getEffectiveShiftCloseSheetUrl(
  monthId: string,
  configuredUrl?: string | null
): string {
  if (configuredUrl !== undefined && configuredUrl !== null) {
    const trimmed = configuredUrl.trim();
    if (trimmed === '') return '';
    return sanitizeShiftCloseGoogleSheetUrl(trimmed);
  }
  return monthId === DEFAULT_GOOGLE_SHEET_MONTH_ID ? SHIFT_CLOSE_GOOGLE_SHEET_URL : '';
}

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

export const MIN_SHIFT_CLOSE_MONTH_ID = '2026-12';

export function isValidShiftMonthId(monthId: string): boolean {
  return /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(monthId);
}

export function isAllowedShiftCloseMonthId(monthId: string): boolean {
  return isValidShiftMonthId(monthId) && monthId >= MIN_SHIFT_CLOSE_MONTH_ID;
}

export function listShiftCloseMonthsFromFloor(
  currentMonthId: string = getCurrentMonthIdVN(),
  extraMonths: string[] = []
): string[] {
  const set = new Set<string>();
  const upperMonth = isAllowedShiftCloseMonthId(currentMonthId)
    ? currentMonthId
    : MIN_SHIFT_CLOSE_MONTH_ID;
  const [startY, startM] = MIN_SHIFT_CLOSE_MONTH_ID.split('-').map(Number);
  const [endY, endM] = upperMonth.split('-').map(Number);
  let y = startY;
  let m = startM;
  let guard = 0;
  while ((y < endY || (y === endY && m <= endM)) && guard < 120) {
    set.add(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    guard += 1;
  }
  for (const item of extraMonths) {
    if (isAllowedShiftCloseMonthId(item)) {
      set.add(item);
    }
  }
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

const DAILY_SLIP_KEYS: ReadonlyArray<keyof ShiftCloseDailySlipData> = [
  'tongDoanhThu',
  'tienDatCu',
  'tienCaThe',
  'tienDatMoi',
  'khac',
  'tiepQuy',
  'thucNop',
  'visaDat',
  'hangMuaLai',
  'gold10k',
  'gold14k',
  'gold18k',
  'gold24k',
  'goldCe',
];

export function normalizeDailySlipData(
  raw: unknown
): ShiftCloseDailySlipData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out: ShiftCloseDailySlipData = {};
  let hasAny = false;
  for (const key of DAILY_SLIP_KEYS) {
    const val = obj[key];
    if (typeof val === 'string') {
      const cleaned = val.trim().slice(0, 64);
      if (cleaned !== '') {
        out[key] = cleaned;
        hasAny = true;
      }
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      out[key] = String(val).slice(0, 64);
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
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
    nopThem: 0,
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
    tienLech: 0,
    lyDoLech: '',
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

  const normalizeDailyList = (list: unknown): ShiftCloseDailyEntry[] => {
    const map = new Map<number, ShiftCloseDailyEntry>();
    if (Array.isArray(list)) {
      for (const row of list) {
        const d = Math.trunc(Number((row as Partial<ShiftCloseDailyEntry>)?.day));
        if (d >= 1 && d <= 31) {
          const r = row as Partial<ShiftCloseDailyEntry>;
          const dailySlip = normalizeDailySlipData(r?.dailySlip);
          const doanhThu = parseSafeNumber(r?.doanhThu);
          const caThe = parseSafeNumber(r?.caThe);
          const ckQrMb = parseSafeNumber(r?.ckQrMb);
          const cod = parseSafeNumber(r?.cod);
          const tm24k = parseSafeNumber(r?.tm24k);
          const traCoc = parseSafeNumber(r?.traCoc);
          const traCocCk = parseSafeNumber(r?.traCocCk);
          const cocMoi = parseSafeNumber(r?.cocMoi);
          const cocMoiCk = parseSafeNumber(r?.cocMoiCk);
          const bHanh = parseSafeNumber(r?.bHanh);
          const tiepQuy = parseSafeNumber(r?.tiepQuy);
          const nopThem = parseSafeNumber(r?.nopThem);
          const muaLaiTm = parseSafeNumber(r?.muaLaiTm);
          const muaLaiKtCk = parseSafeNumber(r?.muaLaiKtCk);
          const haoVang = parseSafeNumber(r?.haoVang);
          const maDonHaoVang = String(r?.maDonHaoVang ?? '').slice(0, 120);
          const submittedAmount =
            r?.submittedAmount !== undefined ? parseSafeNumber(r.submittedAmount) : undefined;
          const hasRowNumbers =
            doanhThu !== 0 ||
            caThe !== 0 ||
            ckQrMb !== 0 ||
            cod !== 0 ||
            tm24k !== 0 ||
            traCoc !== 0 ||
            traCocCk !== 0 ||
            cocMoi !== 0 ||
            cocMoiCk !== 0 ||
            bHanh !== 0 ||
            tiepQuy !== 0 ||
            nopThem !== 0 ||
            muaLaiTm !== 0 ||
            muaLaiKtCk !== 0 ||
            haoVang !== 0 ||
            maDonHaoVang.trim() !== '' ||
            (submittedAmount ?? 0) > 0;
          const submitted = hasRowNumbers ? Boolean(r?.submitted) : false;
          map.set(d, {
            day: d,
            doanhThu,
            caThe,
            ckQrMb,
            cod,
            tm24k,
            traCoc,
            traCocCk,
            cocMoi,
            cocMoiCk,
            bHanh,
            tiepQuy,
            nopThem,
            muaLaiTm,
            muaLaiKtCk,
            haoVang,
            maDonHaoVang,
            unsubmitted: Boolean(r?.unsubmitted),
            submitted,
            submittedDate:
              submitted &&
              typeof r?.submittedDate === 'string' &&
              /^\d{4}-\d{2}-\d{2}$/.test(r.submittedDate)
                ? r.submittedDate
                : undefined,
            submittedAtIso:
              submitted && typeof r?.submittedAtIso === 'string'
                ? r.submittedAtIso.slice(0, 48)
                : undefined,
            submittedAmount: submitted ? submittedAmount : undefined,
            ...(dailySlip ? { dailySlip } : {}),
          });
        }
      }
    }
    return Array.from({ length: 31 }, (_, idx) => {
      const day = idx + 1;
      return map.get(day) || createEmptyDailyEntry(day);
    });
  };

  const dailyEntries: ShiftCloseDailyEntry[] = normalizeDailyList(raw.dailyEntries);

  const normalizeExpenses = (list: unknown): ShiftCloseExpenseItem[] => {
    if (!Array.isArray(list)) return [];
    const mapped = list.slice(0, 120).map((item, idx) => {
      const rec = (item || {}) as Partial<ShiftCloseExpenseItem>;
      return {
        id: String(rec.id || `exp_${idx + 1}`).slice(0, 48),
        day: String(rec.day ?? '').trim().slice(0, 10),
        content: String(rec.content ?? '').slice(0, 160),
        amount: parseSafeNumber(rec.amount),
        checked: Boolean(rec.checked),
      };
    });
    return fillExpenseDaysForward(mapped);
  };

  const normalizeAdjustments = (
    list: unknown,
    fallback: ShiftCloseAdjustmentItem[] = base.adjustments
  ): ShiftCloseAdjustmentItem[] => {
    if (!Array.isArray(list)) return fallback;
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

  const normalizeCashCounts = (
    list: unknown,
    fallback: ShiftCloseCashCountItem[] = base.cashCounts
  ): ShiftCloseCashCountItem[] => {
    if (!Array.isArray(list)) return fallback;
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

  const normalizedReportDate =
    typeof raw.reportDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.reportDate)
      ? raw.reportDate
      : base.reportDate;
  const normalizedNguoiLap =
    typeof raw.nguoiLap === 'string' ? raw.nguoiLap.slice(0, 100) : base.nguoiLap;
  const normalizedTonDauKy = parseSafeNumber(raw.tonDauKy);
  const normalizedThuKhac = parseSafeNumber(raw.thuKhac);
  const normalizedCkCaNhan = parseSafeNumber(raw.ckCaNhan);
  const normalizedPhanMem = parseSafeNumber(raw.phanMem);
  const normalizedTienLech = parseSafeNumber(raw.tienLech);
  const normalizedLyDoLech = typeof raw.lyDoLech === 'string' ? raw.lyDoLech.slice(0, 300) : '';
  const normalizedChiPhiKhac = normalizeExpenses(raw.chiPhiKhac);
  const normalizedChiShip = normalizeExpenses(raw.chiShip);
  const normalizedAdjustments = normalizeAdjustments(raw.adjustments);
  const normalizedCashCounts = normalizeCashCounts(raw.cashCounts);
  const normalizedUpdatedAtIso =
    typeof raw.updatedAtIso === 'string' && raw.updatedAtIso
      ? raw.updatedAtIso
      : base.updatedAtIso;
  const normalizedUpdatedByName =
    typeof raw.updatedByName === 'string' ? raw.updatedByName : base.updatedByName;
  const normalizedUpdatedByCode =
    typeof raw.updatedByCode === 'string' ? raw.updatedByCode : base.updatedByCode;

  let savedReport: ShiftCloseReportSnapshot | undefined;
  if (raw.savedReport && typeof raw.savedReport === 'object') {
    const sr = raw.savedReport;
    savedReport = {
      reportDate:
        typeof sr.reportDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sr.reportDate)
          ? sr.reportDate
          : normalizedReportDate,
      nguoiLap: typeof sr.nguoiLap === 'string' ? sr.nguoiLap.slice(0, 100) : normalizedNguoiLap,
      tonDauKy: parseSafeNumber(sr.tonDauKy),
      thuKhac: parseSafeNumber(sr.thuKhac),
      ckCaNhan: parseSafeNumber(sr.ckCaNhan),
      phanMem: parseSafeNumber(sr.phanMem),
      tienLech: parseSafeNumber(sr.tienLech),
      lyDoLech: typeof sr.lyDoLech === 'string' ? sr.lyDoLech.slice(0, 300) : '',
      dailyEntries: normalizeDailyList(sr.dailyEntries),
      chiPhiKhac: normalizeExpenses(sr.chiPhiKhac),
      chiShip: normalizeExpenses(sr.chiShip),
      adjustments: normalizeAdjustments(sr.adjustments, []),
      cashCounts: normalizeCashCounts(sr.cashCounts, []),
      savedAtIso:
        typeof sr.savedAtIso === 'string' && sr.savedAtIso
          ? sr.savedAtIso
          : normalizedUpdatedAtIso,
      savedByName:
        typeof sr.savedByName === 'string' ? sr.savedByName.slice(0, 100) : normalizedUpdatedByName,
      savedByCode:
        typeof sr.savedByCode === 'string' ? sr.savedByCode.slice(0, 32) : normalizedUpdatedByCode,
    };
  } else {
    // Legacy cloud/local records saved before savedReport existed: preserve their existing saved data
    const hasLegacyData =
      dailyEntries.some((d) => hasDailyEntryAnyValue(d)) ||
      normalizedTonDauKy !== 0 ||
      normalizedThuKhac !== 0 ||
      normalizedCkCaNhan !== 0 ||
      normalizedPhanMem !== 0 ||
      normalizedTienLech !== 0 ||
      normalizedLyDoLech.trim() !== '' ||
      normalizedChiPhiKhac.length > 0 ||
      normalizedChiShip.length > 0 ||
      normalizedAdjustments.some((a) => a.amount !== 0) ||
      normalizedCashCounts.some((c) => c.amount !== 0);

    if (hasLegacyData) {
      savedReport = {
        reportDate: normalizedReportDate,
        nguoiLap: normalizedNguoiLap,
        tonDauKy: normalizedTonDauKy,
        thuKhac: normalizedThuKhac,
        ckCaNhan: normalizedCkCaNhan,
        phanMem: normalizedPhanMem,
        tienLech: normalizedTienLech,
        lyDoLech: normalizedLyDoLech,
        dailyEntries: dailyEntries.map((d) => ({ ...d })),
        chiPhiKhac: normalizedChiPhiKhac.map((i) => ({ ...i })),
        chiShip: normalizedChiShip.map((i) => ({ ...i })),
        adjustments: normalizedAdjustments.map((i) => ({ ...i })),
        cashCounts: normalizedCashCounts.map((i) => ({ ...i })),
        savedAtIso: normalizedUpdatedAtIso,
        savedByName: normalizedUpdatedByName,
        savedByCode: normalizedUpdatedByCode,
      };
    }
  }

  const normalizedGoogleSheetUrl =
    typeof raw.googleSheetUrl === 'string'
      ? raw.googleSheetUrl.trim() === ''
        ? ''
        : sanitizeShiftCloseGoogleSheetUrl(raw.googleSheetUrl)
      : undefined;
  const normalizedSyncLocked = Boolean(raw.googleSheetSyncLocked);
  const normalizedSyncLockedAtIso =
    typeof raw.googleSheetSyncLockedAtIso === 'string'
      ? raw.googleSheetSyncLockedAtIso.slice(0, 48)
      : undefined;
  const normalizedSyncLockedBy =
    typeof raw.googleSheetSyncLockedBy === 'string'
      ? raw.googleSheetSyncLockedBy.trim().slice(0, 100)
      : undefined;

  return {
    monthId: base.monthId,
    year: base.year,
    month: base.month,
    reportDate: normalizedReportDate,
    nguoiLap: normalizedNguoiLap,
    tonDauKy: normalizedTonDauKy,
    thuKhac: normalizedThuKhac,
    ckCaNhan: normalizedCkCaNhan,
    phanMem: normalizedPhanMem,
    tienLech: normalizedTienLech,
    lyDoLech: normalizedLyDoLech,
    unsubmittedMode: 'auto',
    tienHangChuaNopManual: 0,
    dailyEntries,
    chiPhiKhac: normalizedChiPhiKhac,
    chiShip: normalizedChiShip,
    adjustments: normalizedAdjustments,
    cashCounts: normalizedCashCounts,
    ...(savedReport ? { savedReport } : {}),
    ...(normalizedGoogleSheetUrl !== undefined ? { googleSheetUrl: normalizedGoogleSheetUrl } : {}),
    ...(normalizedSyncLocked ? { googleSheetSyncLocked: true } : { googleSheetSyncLocked: false }),
    ...(normalizedSyncLocked && normalizedSyncLockedAtIso
      ? { googleSheetSyncLockedAtIso: normalizedSyncLockedAtIso }
      : {}),
    ...(normalizedSyncLocked && normalizedSyncLockedBy
      ? { googleSheetSyncLockedBy: normalizedSyncLockedBy }
      : {}),
    updatedAtIso: normalizedUpdatedAtIso,
    updatedByName: normalizedUpdatedByName,
    updatedByCode: normalizedUpdatedByCode,
  };
}

export function hasDailyEntryAnyValue(row: ShiftCloseDailyEntry): boolean {
  return (
    parseSafeNumber(row.doanhThu) !== 0 ||
    parseSafeNumber(row.caThe) !== 0 ||
    parseSafeNumber(row.ckQrMb) !== 0 ||
    parseSafeNumber(row.cod) !== 0 ||
    parseSafeNumber(row.tm24k) !== 0 ||
    parseSafeNumber(row.traCoc) !== 0 ||
    parseSafeNumber(row.traCocCk) !== 0 ||
    parseSafeNumber(row.cocMoi) !== 0 ||
    parseSafeNumber(row.cocMoiCk) !== 0 ||
    parseSafeNumber(row.bHanh) !== 0 ||
    parseSafeNumber(row.tiepQuy) !== 0 ||
    parseSafeNumber(row.nopThem) !== 0 ||
    parseSafeNumber(row.muaLaiTm) !== 0 ||
    parseSafeNumber(row.muaLaiKtCk) !== 0 ||
    parseSafeNumber(row.haoVang) !== 0 ||
    String(row.maDonHaoVang || '').trim() !== '' ||
    Boolean(row.submitted && parseSafeNumber(row.submittedAmount) > 0) ||
    Boolean(normalizeDailySlipData(row.dailySlip))
  );
}

export function extractReportSnapshot(
  data: ShiftCloseMonthData,
  meta?: { savedAtIso?: string; savedByName?: string; savedByCode?: string }
): ShiftCloseReportSnapshot {
  return {
    reportDate: data.reportDate,
    nguoiLap: data.nguoiLap,
    tonDauKy: parseSafeNumber(data.tonDauKy),
    thuKhac: parseSafeNumber(data.thuKhac),
    ckCaNhan: parseSafeNumber(data.ckCaNhan),
    phanMem: parseSafeNumber(data.phanMem),
    tienLech: parseSafeNumber(data.tienLech),
    lyDoLech: String(data.lyDoLech || '').slice(0, 300),
    dailyEntries: data.dailyEntries.map((d) => ({ ...d })),
    chiPhiKhac: data.chiPhiKhac.map((i) => ({ ...i })),
    chiShip: data.chiShip.map((i) => ({ ...i })),
    adjustments: data.adjustments.map((i) => ({ ...i })),
    cashCounts: data.cashCounts.map((i) => ({ ...i })),
    savedAtIso: meta?.savedAtIso || new Date().toISOString(),
    savedByName: meta?.savedByName || data.updatedByName,
    savedByCode: meta?.savedByCode || data.updatedByCode,
  };
}

/**
 * Builds a ShiftCloseMonthData view backed exclusively by `data.savedReport`
 * so Tab 2 ("Thông tin đầy đủ") and report exports are isolated from edits/deletions
 * performed inside Tab 1 ("Nhập dữ liệu").
 */
export function buildMonthDataFromReportSnapshot(data: ShiftCloseMonthData): ShiftCloseMonthData {
  const sr = data.savedReport;
  if (!sr) {
    return {
      ...createEmptyShiftCloseMonth(data.monthId, {
        code: data.updatedByCode,
        name: data.updatedByName,
      }),
      reportDate: data.reportDate,
      nguoiLap: data.nguoiLap,
      adjustments: [],
      cashCounts: [],
      updatedAtIso: data.updatedAtIso,
      updatedByName: data.updatedByName,
      updatedByCode: data.updatedByCode,
    };
  }
  return {
    monthId: data.monthId,
    year: data.year,
    month: data.month,
    reportDate: sr.reportDate || data.reportDate,
    nguoiLap: sr.nguoiLap ?? data.nguoiLap,
    tonDauKy: parseSafeNumber(sr.tonDauKy),
    thuKhac: parseSafeNumber(sr.thuKhac),
    ckCaNhan: parseSafeNumber(sr.ckCaNhan),
    phanMem: parseSafeNumber(sr.phanMem),
    tienLech: parseSafeNumber(sr.tienLech),
    lyDoLech: sr.lyDoLech || '',
    unsubmittedMode: 'auto',
    tienHangChuaNopManual: 0,
    dailyEntries: sr.dailyEntries.map((d) => ({ ...d })),
    chiPhiKhac: sr.chiPhiKhac.map((i) => ({ ...i })),
    chiShip: sr.chiShip.map((i) => ({ ...i })),
    adjustments: sr.adjustments.map((i) => ({ ...i })),
    cashCounts: sr.cashCounts.map((i) => ({ ...i })),
    updatedAtIso: sr.savedAtIso || data.updatedAtIso,
    updatedByName: sr.savedByName || data.updatedByName,
    updatedByCode: sr.savedByCode || data.updatedByCode,
  };
}

/**
 * Non-destructive merge when clicking "Lưu kết ca" from Tab 1 ("Nhập dữ liệu"):
 * preserves all previously saved data in `savedReport` even if the user deleted or cleared
 * days, rows, or numbers inside Tab 1.
 */
export function mergeEntryIntoReportSnapshot(
  prevSaved: ShiftCloseReportSnapshot | undefined,
  entry: ShiftCloseMonthData,
  actor: { code: string; name: string }
): ShiftCloseReportSnapshot {
  const nowIso = new Date().toISOString();
  if (!prevSaved) {
    return extractReportSnapshot(entry, {
      savedAtIso: nowIso,
      savedByName: actor.name,
      savedByCode: actor.code,
    });
  }

  const keepNonZero = (entryVal: number | undefined, savedVal: number | undefined): number => {
    const e = parseSafeNumber(entryVal);
    const s = parseSafeNumber(savedVal);
    return e !== 0 ? e : s;
  };

  const mergedDaily: ShiftCloseDailyEntry[] = Array.from({ length: 31 }, (_, idx) => {
    const day = idx + 1;
    const eRow = entry.dailyEntries[idx] || createEmptyDailyEntry(day);
    const sRow = prevSaved.dailyEntries[idx] || createEmptyDailyEntry(day);

    const eHas = hasDailyEntryAnyValue(eRow);
    const sHas = hasDailyEntryAnyValue(sRow);

    if (!eHas) return { ...sRow };
    if (!sHas) return { ...eRow };

    const submitted = Boolean(eRow.submitted || sRow.submitted);
    const useEntrySubmission = Boolean(eRow.submitted);

    const mergedSlip = normalizeDailySlipData({
      ...(sRow.dailySlip || {}),
      ...(eRow.dailySlip || {}),
    });

    return {
      day,
      doanhThu: keepNonZero(eRow.doanhThu, sRow.doanhThu),
      caThe: keepNonZero(eRow.caThe, sRow.caThe),
      ckQrMb: keepNonZero(eRow.ckQrMb, sRow.ckQrMb),
      cod: keepNonZero(eRow.cod, sRow.cod),
      tm24k: keepNonZero(eRow.tm24k, sRow.tm24k),
      traCoc: keepNonZero(eRow.traCoc, sRow.traCoc),
      traCocCk: keepNonZero(eRow.traCocCk, sRow.traCocCk),
      cocMoi: keepNonZero(eRow.cocMoi, sRow.cocMoi),
      cocMoiCk: keepNonZero(eRow.cocMoiCk, sRow.cocMoiCk),
      bHanh: keepNonZero(eRow.bHanh, sRow.bHanh),
      tiepQuy: keepNonZero(eRow.tiepQuy, sRow.tiepQuy),
      nopThem: keepNonZero(eRow.nopThem, sRow.nopThem),
      muaLaiTm: keepNonZero(eRow.muaLaiTm, sRow.muaLaiTm),
      muaLaiKtCk: keepNonZero(eRow.muaLaiKtCk, sRow.muaLaiKtCk),
      haoVang: keepNonZero(eRow.haoVang, sRow.haoVang),
      maDonHaoVang: eRow.maDonHaoVang.trim() ? eRow.maDonHaoVang : sRow.maDonHaoVang,
      unsubmitted: false,
      submitted,
      submittedDate: submitted
        ? (useEntrySubmission ? eRow.submittedDate : sRow.submittedDate) || sRow.submittedDate
        : undefined,
      submittedAtIso: submitted
        ? (useEntrySubmission ? eRow.submittedAtIso : sRow.submittedAtIso) || sRow.submittedAtIso
        : undefined,
      submittedAmount: submitted
        ? useEntrySubmission
          ? eRow.submittedAmount ?? sRow.submittedAmount
          : sRow.submittedAmount
        : undefined,
      ...(mergedSlip ? { dailySlip: mergedSlip } : {}),
    };
  });

  const mergeExpenses = (
    savedList: ShiftCloseExpenseItem[],
    entryList: ShiftCloseExpenseItem[]
  ): ShiftCloseExpenseItem[] => {
    const out = savedList.map((i) => ({ ...i }));
    const idxById = new Map<string, number>();
    out.forEach((item, i) => idxById.set(item.id, i));

    for (const item of entryList) {
      const existingIdx = idxById.get(item.id);
      if (existingIdx !== undefined) {
        const prev = out[existingIdx];
        out[existingIdx] = {
          ...prev,
          day: item.day.trim() ? item.day : prev.day,
          content: item.content.trim() ? item.content : prev.content,
          amount: parseSafeNumber(item.amount) !== 0 ? parseSafeNumber(item.amount) : prev.amount,
        };
      } else if (item.content.trim() || parseSafeNumber(item.amount) !== 0) {
        idxById.set(item.id, out.length);
        out.push({ ...item });
      }
    }
    return out.slice(0, 120);
  };

  const mergeAdjustments = (
    savedList: ShiftCloseAdjustmentItem[],
    entryList: ShiftCloseAdjustmentItem[]
  ): ShiftCloseAdjustmentItem[] => {
    const out = savedList.map((i) => ({ ...i }));
    const idxById = new Map<string, number>();
    out.forEach((item, i) => idxById.set(item.id, i));

    for (const item of entryList) {
      const val = item.expression ? evaluateCashExpression(item.expression) : parseSafeNumber(item.amount);
      const existingIdx = idxById.get(item.id);
      if (existingIdx !== undefined) {
        const prev = out[existingIdx];
        const prevVal = prev.expression ? evaluateCashExpression(prev.expression) : parseSafeNumber(prev.amount);
        out[existingIdx] = {
          ...prev,
          label: item.label.trim() ? item.label : prev.label,
          expression: val !== 0 ? item.expression : prevVal !== 0 ? prev.expression : item.expression,
          amount: val !== 0 ? val : prevVal,
        };
      } else if (val !== 0) {
        idxById.set(item.id, out.length);
        out.push({ ...item, amount: val });
      }
    }
    return out.slice(0, 30);
  };

  const mergeCashCounts = (
    savedList: ShiftCloseCashCountItem[],
    entryList: ShiftCloseCashCountItem[]
  ): ShiftCloseCashCountItem[] => {
    const out = savedList.map((i) => ({ ...i }));
    const idxById = new Map<string, number>();
    const idxBySubmittedDay = new Map<number, number>();
    out.forEach((item, i) => {
      idxById.set(item.id, i);
      if (item.linkedSubmittedDay !== undefined) {
        idxBySubmittedDay.set(item.linkedSubmittedDay, i);
      }
    });

    for (const item of entryList) {
      const val = item.expression ? evaluateCashExpression(item.expression) : parseSafeNumber(item.amount);
      if (item.linkedSubmittedDay !== undefined) {
        const subIdx = idxBySubmittedDay.get(item.linkedSubmittedDay);
        if (subIdx !== undefined) {
          out[subIdx] = { ...item, amount: val };
        } else {
          idxBySubmittedDay.set(item.linkedSubmittedDay, out.length);
          idxById.set(item.id, out.length);
          out.push({ ...item, amount: val });
        }
        continue;
      }

      const existingIdx = idxById.get(item.id);
      if (existingIdx !== undefined) {
        const prev = out[existingIdx];
        const prevVal = prev.expression ? evaluateCashExpression(prev.expression) : parseSafeNumber(prev.amount);
        out[existingIdx] = {
          ...prev,
          label: item.label.trim() ? item.label : prev.label,
          expression: val !== 0 ? item.expression : prevVal !== 0 ? prev.expression : item.expression,
          amount: val !== 0 ? val : prevVal,
        };
      } else if (val !== 0) {
        idxById.set(item.id, out.length);
        out.push({ ...item, amount: val });
      }
    }
    return out.slice(0, 30);
  };

  return {
    reportDate: entry.reportDate || prevSaved.reportDate,
    nguoiLap: entry.nguoiLap.trim() ? entry.nguoiLap : prevSaved.nguoiLap,
    tonDauKy: keepNonZero(entry.tonDauKy, prevSaved.tonDauKy),
    thuKhac: keepNonZero(entry.thuKhac, prevSaved.thuKhac),
    ckCaNhan: keepNonZero(entry.ckCaNhan, prevSaved.ckCaNhan),
    phanMem: keepNonZero(entry.phanMem, prevSaved.phanMem),
    tienLech: keepNonZero(entry.tienLech, prevSaved.tienLech),
    lyDoLech: (entry.lyDoLech || '').trim() ? entry.lyDoLech : prevSaved.lyDoLech || '',
    dailyEntries: mergedDaily,
    chiPhiKhac: mergeExpenses(prevSaved.chiPhiKhac, entry.chiPhiKhac),
    chiShip: mergeExpenses(prevSaved.chiShip, entry.chiShip),
    adjustments: mergeAdjustments(prevSaved.adjustments, entry.adjustments),
    cashCounts: mergeCashCounts(prevSaved.cashCounts, entry.cashCounts),
    savedAtIso: nowIso,
    savedByName: actor.name,
    savedByCode: actor.code,
  };
}

/**
 * Authoritative save used ONLY when Admin / Võ Hồng Thu / Lâm Đạo Thắng edits inside
 * Tab 2 ("Thông tin đầy đủ"). Overwrites `savedReport` directly (including deletions and zeroing),
 * and aligns any modified/deleted entries in the entry workspace so future non-destructive saves
 * never resurrect values that management explicitly corrected or removed.
 */
export function applyAuthorizedReportEditToMonth(
  currentMonth: ShiftCloseMonthData,
  editedReportData: ShiftCloseMonthData,
  actor: { code: string; name: string }
): ShiftCloseMonthData {
  const prevReport = buildMonthDataFromReportSnapshot(currentMonth);
  const nextSnapshot = extractReportSnapshot(editedReportData, {
    savedAtIso: new Date().toISOString(),
    savedByName: actor.name,
    savedByCode: actor.code,
  });

  // Sync only changed/deleted daily rows into entry workspace so cleared entry days stay cleared
  const syncedDailyEntries = currentMonth.dailyEntries.map((entryRow, idx) => {
    const prevRow = prevReport.dailyEntries[idx] || createEmptyDailyEntry(idx + 1);
    const nextRow = nextSnapshot.dailyEntries[idx] || createEmptyDailyEntry(idx + 1);
    if (JSON.stringify(prevRow) === JSON.stringify(nextRow)) {
      return entryRow;
    }
    return { ...nextRow };
  });

  // Sync modified/deleted list items into entry workspace
  const syncList = <T extends { id: string }>(entryList: T[], prevList: T[], nextList: T[]): T[] => {
    const prevMap = new Map(prevList.map((i) => [i.id, i]));
    const nextMap = new Map(nextList.map((i) => [i.id, i]));
    const result: T[] = [];
    const seen = new Set<string>();

    for (const item of entryList) {
      if (prevMap.has(item.id) && !nextMap.has(item.id)) {
        // Explicitly deleted by manager in Thông tin đầy đủ -> remove from entry too
        continue;
      }
      if (nextMap.has(item.id)) {
        result.push({ ...(nextMap.get(item.id) as T) });
        seen.add(item.id);
      } else {
        result.push({ ...item });
        seen.add(item.id);
      }
    }
    for (const item of nextList) {
      if (!seen.has(item.id) && !prevMap.has(item.id)) {
        result.push({ ...item });
      }
    }
    return result;
  };

  const syncScalar = (entryVal: number, prevVal: number, nextVal: number): number =>
    prevVal !== nextVal ? nextVal : entryVal;

  return {
    ...currentMonth,
    reportDate:
      prevReport.reportDate !== nextSnapshot.reportDate
        ? nextSnapshot.reportDate
        : currentMonth.reportDate,
    nguoiLap:
      prevReport.nguoiLap !== nextSnapshot.nguoiLap ? nextSnapshot.nguoiLap : currentMonth.nguoiLap,
    tonDauKy: syncScalar(currentMonth.tonDauKy, prevReport.tonDauKy, nextSnapshot.tonDauKy),
    thuKhac: syncScalar(currentMonth.thuKhac, prevReport.thuKhac, nextSnapshot.thuKhac),
    ckCaNhan: syncScalar(currentMonth.ckCaNhan, prevReport.ckCaNhan, nextSnapshot.ckCaNhan),
    phanMem: syncScalar(currentMonth.phanMem, prevReport.phanMem, nextSnapshot.phanMem),
    tienLech: syncScalar(
      parseSafeNumber(currentMonth.tienLech),
      parseSafeNumber(prevReport.tienLech),
      parseSafeNumber(nextSnapshot.tienLech)
    ),
    lyDoLech:
      (prevReport.lyDoLech || '') !== (nextSnapshot.lyDoLech || '')
        ? nextSnapshot.lyDoLech || ''
        : currentMonth.lyDoLech || '',
    dailyEntries: syncedDailyEntries,
    chiPhiKhac: syncList(currentMonth.chiPhiKhac, prevReport.chiPhiKhac, nextSnapshot.chiPhiKhac),
    chiShip: syncList(currentMonth.chiShip, prevReport.chiShip, nextSnapshot.chiShip),
    adjustments: syncList(currentMonth.adjustments, prevReport.adjustments, nextSnapshot.adjustments),
    cashCounts: syncList(currentMonth.cashCounts, prevReport.cashCounts, nextSnapshot.cashCounts),
    savedReport: nextSnapshot,
  };
}

/**
 * Updates the bottom daily handover slip ("Khung thông tin cuối ngày") for a specific day
 * inside both `savedReport` and `dailyEntries` without altering any other days or fund figures.
 */
export function applyDailySlipUpdateToMonth(
  currentMonth: ShiftCloseMonthData,
  day: number,
  nextSlipRaw: ShiftCloseDailySlipData | undefined,
  actor: { code: string; name: string }
): ShiftCloseMonthData {
  const safeDay = Math.min(31, Math.max(1, Math.trunc(day)));
  const normalizedSlip = normalizeDailySlipData(nextSlipRaw);

  const patchRow = (row: ShiftCloseDailyEntry): ShiftCloseDailyEntry => {
    if (row.day !== safeDay) return row;
    const { dailySlip: _prev, ...rest } = row;
    return normalizedSlip ? { ...rest, dailySlip: normalizedSlip } : rest;
  };

  const baseSnapshot =
    currentMonth.savedReport ||
    extractReportSnapshot(currentMonth, {
      savedAtIso: new Date().toISOString(),
      savedByName: actor.name,
      savedByCode: actor.code,
    });

  const nextSnapshot: ShiftCloseReportSnapshot = {
    ...baseSnapshot,
    dailyEntries: baseSnapshot.dailyEntries.map(patchRow),
    savedAtIso: new Date().toISOString(),
    savedByName: actor.name,
    savedByCode: actor.code,
  };

  return {
    ...currentMonth,
    dailyEntries: currentMonth.dailyEntries.map(patchRow),
    savedReport: nextSnapshot,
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
    // Nộp thêm (cộng trực tiếp vào Thực nộp)
    const nopThem = round3(parseSafeNumber(row.nopThem));
    // M = Tiền mặt (PM) - Tiếp quỹ + Nộp thêm = J + K - L + nopThem
    const stThucNop = round3(tienMatPm - row.tiepQuy + nopThem);
    // N = F
    const dt24k = round3(row.tm24k);
    // Tiền hàng cần nộp về của ngày = Thực nộp (>0, đã bao gồm Nộp thêm) + DT 24K (>0)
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
      nopThem !== 0 ||
      row.muaLaiTm !== 0 ||
      row.muaLaiKtCk !== 0 ||
      row.haoVang !== 0 ||
      row.maDonHaoVang.trim() !== '' ||
      Boolean(row.submitted && (row.submittedAmount || 0) > 0);

    return {
      ...row,
      nopThem,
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
    nopThem: sumBy((d) => d.nopThem || 0),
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
  const tienLech = round3(parseSafeNumber(data.tienLech));
  const tonTienMat = tongKiemDemTienMat;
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
      ? round3(parseSafeNumber(data.tienHangChuaNopManual))
      : tienHangChuaNopAuto;

  // Đối chiếu Sổ Quỹ (C38, C39, C40)
  const tongSoQuy = round3(tonCuoiKy + tienHangChuaNopVe - tienLech); // C38 = G50 + chưa nộp - tiền lệch
  const phanMem = round3(data.phanMem); // C39 & B10
  const chenhLechSoQuy = round3(tienMatThucTe + ckCaNhan - tongSoQuy); // C40 = C36 + C37 - C38

  // BC CUỐI NGÀY (B7..B11)
  const bcQuy = tonCuoiKy; // B7 = 'SỔ QUỸ'!G50
  const bcTienHangChuaNopVe = tienHangChuaNopVe; // B8
  const bcTongThucTe = round3(bcQuy + bcTienHangChuaNopVe - tienLech); // B9 = B7 + B8 - tiền lệch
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
    tienLech,
    tonTienMat,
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
    if (!raw) return listShiftCloseMonthsFromFloor(getCurrentMonthIdVN());
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return listShiftCloseMonthsFromFloor(getCurrentMonthIdVN());
    const valid = parsed.filter(
      (m): m is string => typeof m === 'string' && isAllowedShiftCloseMonthId(m)
    );
    return listShiftCloseMonthsFromFloor(getCurrentMonthIdVN(), valid);
  } catch {
    return listShiftCloseMonthsFromFloor(getCurrentMonthIdVN());
  }
}

export function writeCachedShiftCloseMonthsIndex(months: string[]): void {
  try {
    const unique = Array.from(
      new Set(months.filter((m) => isAllowedShiftCloseMonthId(m)))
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
  if (!isAllowedShiftCloseMonthId(monthId)) return null;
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
  if (!isAllowedShiftCloseMonthId(data.monthId)) return;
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
        (m: unknown): m is string => typeof m === 'string' && isAllowedShiftCloseMonthId(m)
      );
      const merged = listShiftCloseMonthsFromFloor(getCurrentMonthIdVN(), valid);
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
  if (!isAllowedShiftCloseMonthId(data.monthId)) {
    throw new Error('Chỉ lưu trữ dữ liệu Kết ca từ Tháng 12/2026 trở đi.');
  }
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
                (m: unknown): m is string =>
                  typeof m === 'string' && isAllowedShiftCloseMonthId(m)
              )
          : [];
      const mergedMonths = Array.from(new Set([normalized.monthId, ...existingMonths]))
        .filter(isAllowedShiftCloseMonthId)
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
      target: {
        subTab: 'report',
        monthId: normalized.monthId,
        dateIso: normalized.reportDate,
      },
      actor: { code: actorCode, name: actor.name },
    });

    return normalized;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${MONTHS_COLLECTION}/${normalized.monthId}`);
    throw err;
  }
}

// ==================== EXCEL & GOOGLE SHEET PARSER (EXACT GOOGLE SHEET FORMAT) ====================

function parseShiftCloseWorkbook(
  wb: { SheetNames: string[]; Sheets: Record<string, Record<string, { v?: unknown; f?: string; w?: string }>> },
  targetMonthId: string,
  actor?: { name?: string; code?: string }
): ShiftCloseMonthData {
  const ledgerSheetName =
    wb.SheetNames.find((n) => /sổ\s*quỹ|so\s*quy/i.test(n)) || wb.SheetNames[0];
  const reportSheetName = wb.SheetNames.find((n) => /bc\s*cuối\s*ngày|cuoi\s*ngay/i.test(n));

  const ws = wb.Sheets[ledgerSheetName];
  if (!ws) {
    throw new Error('Không tìm thấy sheet SỔ QUỸ trong bảng tính.');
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
    const doanhThu = getNum(`B${r}`);
    const caThe = getNum(`C${r}`);
    const ckQrMb = getNum(`D${r}`);
    const cod = getNum(`E${r}`);
    const tm24k = getNum(`F${r}`);
    const traCoc = getNum(`H${r}`);
    const cocMoi = getNum(`I${r}`);
    const bHanh = getNum(`K${r}`);
    const tiepQuy = getNum(`L${r}`);
    const muaLaiTm = getNum(`O${r}`);
    const muaLaiKtCk = getNum(`P${r}`);
    const haoVang = getNum(`Q${r}`);
    const maDonHaoVang = getStr(`R${r}`);
    const hasRowData =
      doanhThu !== 0 ||
      caThe !== 0 ||
      ckQrMb !== 0 ||
      cod !== 0 ||
      tm24k !== 0 ||
      traCoc !== 0 ||
      cocMoi !== 0 ||
      bHanh !== 0 ||
      tiepQuy !== 0 ||
      muaLaiTm !== 0 ||
      muaLaiKtCk !== 0 ||
      haoVang !== 0 ||
      maDonHaoVang !== '';
    return {
      day,
      doanhThu,
      caThe,
      ckQrMb,
      cod,
      tm24k,
      traCoc,
      traCocCk: 0,
      cocMoi,
      cocMoiCk: 0,
      bHanh,
      tiepQuy,
      muaLaiTm,
      muaLaiKtCk,
      haoVang,
      maDonHaoVang,
      unsubmitted: isMarkedUnsubmitted,
      // In historical Sổ Quỹ workbooks, only days with actual numbers not referenced in C38 were remitted
      submitted: unsubmittedDaySet.size > 0 && hasRowData ? !isMarkedUnsubmitted : false,
    };
  });

  // Parse CHI PHÍ KHÁC (T3:W70) & CHI SHIP (X3:AA70)
  // Carry forward the day value across consecutive rows when the Sheet merges or leaves the date cell blank for same-day entries.
  const chiPhiKhac: ShiftCloseExpenseItem[] = [];
  const chiShip: ShiftCloseExpenseItem[] = [];
  let lastOtherDay = '';
  let lastShipDay = '';
  for (let r = 3; r <= 70; r++) {
    const rawTDay = parseSheetExpenseDayCell(ws[`T${r}`]);
    if (rawTDay) lastOtherDay = rawTDay;
    const uContent = getStr(`U${r}`);
    const vAmount = getNum(`V${r}`);
    const wMark = getStr(`W${r}`);
    if (uContent || vAmount !== 0) {
      chiPhiKhac.push({
        id: `exp_other_${r}`,
        day: rawTDay || lastOtherDay,
        content: uContent,
        amount: vAmount,
        checked: wMark.toLowerCase() === 'x',
      });
    }

    const rawXDay = parseSheetExpenseDayCell(ws[`X${r}`]);
    if (rawXDay) lastShipDay = rawXDay;
    const yContent = getStr(`Y${r}`);
    const zAmount = getNum(`Z${r}`);
    const aaMark = getStr(`AA${r}`);
    if (yContent || zAmount !== 0) {
      chiShip.push({
        id: `exp_ship_${r}`,
        day: rawXDay || lastShipDay,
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

  // Parse cash counts M43:M52 and reconcile exact total against M53 (in case M53 was typed directly)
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
  const m53Total = getNum('M53');
  const sumM43To52 = round3(cashCounts.reduce((acc, item) => acc + item.amount, 0));
  if (m53Total !== 0 && Math.abs(m53Total - sumM43To52) > 0.001) {
    const diff = round3(m53Total - sumM43To52);
    cashCounts.push({
      id: 'cash_m53',
      label: cashCounts.length === 0 ? 'Tiền mặt tại két (M53)' : 'Điều chỉnh tổng két (M53)',
      expression: String(diff),
      amount: diff,
    });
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
    const a5 = rws['A5']?.v;
    if (typeof a5 === 'number' && a5 > 40000 && a5 < 80000) {
      // Excel serial date -> YYYY-MM-DD
      const utcMs = Math.round((a5 - 25569) * 86400 * 1000);
      const dt = new Date(utcMs);
      if (!Number.isNaN(dt.getTime())) {
        const y = dt.getUTCFullYear();
        const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const d = String(dt.getUTCDate()).padStart(2, '0');
        base.reportDate = `${y}-${m}-${d}`;
      }
    }
  }

  const normalized = normalizeShiftCloseMonth(base, targetMonthId, actor);
  normalized.savedReport = extractReportSnapshot(normalized, {
    savedAtIso: new Date().toISOString(),
    savedByName: actor?.name || 'Google Sheet',
    savedByCode: actor?.code || 'SHEET',
  });
  return normalized;
}

export async function parseShiftCloseExcelFile(
  file: File,
  targetMonthId: string,
  actor?: { name?: string; code?: string }
): Promise<ShiftCloseMonthData> {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellFormula: true });
  return parseShiftCloseWorkbook(
    wb as unknown as {
      SheetNames: string[];
      Sheets: Record<string, Record<string, { v?: unknown; f?: string; w?: string }>>;
    },
    targetMonthId,
    actor
  );
}

/**
 * Preserves manual daily handover slip ("Phiếu chốt cuối ngày") overrides from an existing
 * Firestore/cached ShiftCloseMonthData onto a freshly synced Google Sheet month snapshot.
 */
export function mergeDailySlipsIntoMonth(
  sheetMonth: ShiftCloseMonthData,
  slipSource: ShiftCloseMonthData | null | undefined
): ShiftCloseMonthData {
  if (!slipSource) return sheetMonth;

  const slipByDay = new Map<number, ShiftCloseDailySlipData>();
  const collectFrom = (entries?: ShiftCloseDailyEntry[]) => {
    if (!Array.isArray(entries)) return;
    for (const row of entries) {
      if (row && row.dailySlip) {
        const normalized = normalizeDailySlipData(row.dailySlip);
        if (normalized) {
          slipByDay.set(row.day, normalized);
        }
      }
    }
  };
  collectFrom(slipSource.dailyEntries);
  collectFrom(slipSource.savedReport?.dailyEntries);

  const sheetMetaPatch: Partial<ShiftCloseMonthData> = {
    ...(slipSource.googleSheetUrl !== undefined
      ? { googleSheetUrl: slipSource.googleSheetUrl }
      : {}),
    ...(slipSource.googleSheetSyncLocked !== undefined
      ? { googleSheetSyncLocked: slipSource.googleSheetSyncLocked }
      : {}),
    ...(slipSource.googleSheetSyncLocked && slipSource.googleSheetSyncLockedAtIso
      ? { googleSheetSyncLockedAtIso: slipSource.googleSheetSyncLockedAtIso }
      : {}),
    ...(slipSource.googleSheetSyncLocked && slipSource.googleSheetSyncLockedBy
      ? { googleSheetSyncLockedBy: slipSource.googleSheetSyncLockedBy }
      : {}),
  };

  if (slipByDay.size === 0) {
    return {
      ...sheetMonth,
      ...sheetMetaPatch,
    };
  }

  const applySlips = (entries: ShiftCloseDailyEntry[]): ShiftCloseDailyEntry[] =>
    entries.map((row) => {
      const slip = slipByDay.get(row.day);
      return slip ? { ...row, dailySlip: slip } : row;
    });

  return {
    ...sheetMonth,
    ...sheetMetaPatch,
    dailyEntries: applySlips(sheetMonth.dailyEntries),
    savedReport: sheetMonth.savedReport
      ? {
          ...sheetMonth.savedReport,
          dailyEntries: applySlips(sheetMonth.savedReport.dailyEntries),
        }
      : sheetMonth.savedReport,
  };
}

export interface ShiftCloseGoogleSheetSyncResult {
  monthData: ShiftCloseMonthData;
  fetchedAtIso: string;
  cached: boolean;
}

export async function fetchShiftCloseFromGoogleSheet(
  targetMonthId: string,
  actor?: { name?: string; code?: string },
  options?: {
    forceRefresh?: boolean;
    preserveDailySlipsFrom?: ShiftCloseMonthData | null;
    urlOrId?: string;
  }
): Promise<ShiftCloseGoogleSheetSyncResult> {
  const safeUrl = options?.urlOrId
    ? sanitizeShiftCloseGoogleSheetUrl(options.urlOrId)
    : getEffectiveShiftCloseSheetUrl(targetMonthId, options?.preserveDailySlipsFrom?.googleSheetUrl);
  if (!safeUrl) {
    throw new Error('Chưa nhập link Google Sheet hợp lệ cho tháng này.');
  }

  const params = new URLSearchParams();
  if (options?.forceRefresh) params.set('refresh', '1');
  params.set('url', safeUrl);
  const qs = params.toString();
  const endpoint = `/api/shift-close/google-sheet${qs ? `?${qs}` : ''}`;

  const res = await fetch(endpoint, { cache: 'no-store' });
  const payload = (await res.json().catch(() => null)) as {
    ok?: boolean;
    xlsxBase64?: string;
    fetchedAtIso?: string;
    cached?: boolean;
    error?: string;
  } | null;

  if (!res.ok || !payload?.ok || !payload.xlsxBase64) {
    throw new Error(
      payload?.error || 'Không thể tải dữ liệu Kết ca từ Google Sheet. Vui lòng thử lại.'
    );
  }

  const XLSX = await import('xlsx');
  const wb = XLSX.read(payload.xlsxBase64, { type: 'base64', cellFormula: true });
  const parsed = parseShiftCloseWorkbook(
    wb as unknown as {
      SheetNames: string[];
      Sheets: Record<string, Record<string, { v?: unknown; f?: string; w?: string }>>;
    },
    targetMonthId,
    actor
  );

  const merged = mergeDailySlipsIntoMonth(parsed, options?.preserveDailySlipsFrom);
  const fetchedAtIso = payload.fetchedAtIso || new Date().toISOString();
  const withTimestamp: ShiftCloseMonthData = {
    ...merged,
    googleSheetUrl:
      options?.urlOrId !== undefined
        ? safeUrl
        : merged.googleSheetUrl !== undefined
        ? merged.googleSheetUrl
        : safeUrl,
    updatedAtIso: fetchedAtIso,
    savedReport: merged.savedReport
      ? {
          ...merged.savedReport,
          savedAtIso: fetchedAtIso,
          savedByName: 'Google Sheet',
          savedByCode: 'SHEET',
        }
      : merged.savedReport,
  };

  writeCachedShiftCloseMonth(withTimestamp);
  return {
    monthData: withTimestamp,
    fetchedAtIso,
    cached: Boolean(payload.cached),
  };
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
    throw new Error(
      'Không cho phép nhập file Sổ quỹ nhiều ngày. Mục Kết ca chỉ cho phép nhập file Bảng kê bán hàng cho 1 ngày duy nhất.'
    );
  }

  // 2. Otherwise parse as "BẢNG KÊ BÁN HÀNG" (POS sales statement — strictly 1 day only)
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
      'Không nhận diện được định dạng file. Hãy chọn file "Bảng kê bán hàng" (.csv/.xlsx) của 1 ngày duy nhất.'
    );
  }

  // Extract default report date from title rows above header (e.g. "Ngày 25/12/2026")
  // Also reject explicit multi-day date range headers (e.g. "Từ ngày 01/12/2026 đến ngày 25/12/2026")
  let defaultDate: { year: number; month: number; day: number } | null = null;
  for (let r = 0; r < headerIdx; r++) {
    for (const cell of targetRows[r] || []) {
      const text = String(cell ?? '');
      const dateMatches = Array.from(text.matchAll(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/g));
      if (dateMatches.length >= 2) {
        const parsedDates = dateMatches
          .map((m) => parseVnDateString(m[0]))
          .filter((d): d is { year: number; month: number; day: number } => d !== null);
        const uniqueKeys = new Set(
          parsedDates.map(
            (d) => `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`
          )
        );
        if (uniqueKeys.size > 1) {
          const rangeLabel = parsedDates
            .slice(0, 2)
            .map(
              (d) => `${String(d.day).padStart(2, '0')}/${String(d.month).padStart(2, '0')}/${d.year}`
            )
            .join(' → ');
          throw new Error(
            `Không cho phép nhập file nhiều ngày (${rangeLabel}). Chỉ được phép nhập file Bảng kê bán hàng của 1 ngày duy nhất.`
          );
        }
      }
      if (!defaultDate) {
        const parsed = parseVnDateString(text);
        if (parsed) {
          defaultDate = parsed;
        }
      }
    }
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

  if (days.length > 1) {
    const daysPreview = days
      .slice(0, 4)
      .map((d) => `${String(d.day).padStart(2, '0')}/${d.monthId.slice(5, 7)}`)
      .join(', ');
    const suffix = days.length > 4 ? ` (+${days.length - 4} ngày khác)` : '';
    throw new Error(
      `Không cho phép nhập file nhiều ngày (${days.length} ngày: ${daysPreview}${suffix}). Chỉ được phép nhập file cho 1 ngày duy nhất.`
    );
  }

  const primaryMonthId =
    days[0]?.monthId ||
    (defaultDate && `${defaultDate.year}-${String(defaultDate.month).padStart(2, '0')}`) ||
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
      'NỘP THÊM',
      'DT24K',
      'MUA LẠI (TM)',
      'MUA LẠI (KT CK)',
      'HAO VÀNG',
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
      d.nopThem || '',
      d.dt24k || '',
      d.muaLaiTm || '',
      d.muaLaiKtCk || '',
      d.haoVang || '',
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
    computed.totals.nopThem,
    computed.totals.dt24k,
    computed.totals.muaLaiTm,
    computed.totals.muaLaiKtCk,
    computed.totals.haoVang,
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

  const filledOther = sortExpensesByDay(data.chiPhiKhac);
  const filledShip = sortExpensesByDay(data.chiShip);
  const expenseRows: Array<Array<string | number>> = [
    ['LOẠI CHI', 'NGÀY', 'NỘI DUNG', 'SỐ TIỀN (nghìn đ)', 'ĐÁNH DẤU'],
    ...filledOther.map((e) => [
      'Chi phí khác',
      formatExpenseDayShort(e.day, data.month),
      e.content,
      e.amount,
      e.checked ? 'X' : '',
    ]),
    ['TỔNG CHI PHÍ KHÁC', '', '', computed.tongChiPhiKhac, ''],
    [],
    ...filledShip.map((e) => [
      'Chi ship',
      formatExpenseDayShort(e.day, data.month),
      e.content,
      e.amount,
      e.checked ? 'X' : '',
    ]),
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
    ['TIỀN LỆCH', computed.tienLech],
    ['LÝ DO LỆCH', (data.lyDoLech || '').trim()],
    [],
    ['NGƯỜI LẬP', data.nguoiLap || ''],
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ledgerRows), 'SO QUY');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(expenseRows), 'CHI KHAC');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(reportRows), 'BC CUOI NGAY');

  XLSX.writeFile(wb, `Ket_Ca_HT23_${data.monthId}.xlsx`);
}

function getDaysInShiftMonth(year: number, month: number): number {
  if (!year || !month || month < 1 || month > 12) return 31;
  return new Date(year, month, 0).getDate();
}

function parseSheetExpenseDayCell(cell?: { v?: unknown; w?: string }): string {
  if (!cell) return '';
  if (typeof cell.v === 'number' && Number.isFinite(cell.v)) {
    if (cell.v > 30000 && cell.v < 80000) {
      const dt = new Date(Math.round((cell.v - 25569) * 86400 * 1000));
      if (!Number.isNaN(dt.getTime())) {
        return `${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
      }
    }
    const n = Math.trunc(cell.v);
    return n >= 1 && n <= 31 ? String(n) : String(cell.v).trim();
  }
  if (cell.v !== undefined && cell.v !== null && String(cell.v).trim() !== '') {
    return String(cell.v).trim();
  }
  if (typeof cell.w === 'string' && cell.w.trim() !== '') {
    return cell.w.trim();
  }
  return '';
}

export function fillExpenseDaysForward(items: ShiftCloseExpenseItem[]): ShiftCloseExpenseItem[] {
  let lastDay = '';
  return items.map((item) => {
    const trimmed = String(item.day ?? '').trim();
    if (trimmed) {
      lastDay = trimmed;
      return trimmed === item.day ? item : { ...item, day: trimmed };
    }
    return lastDay ? { ...item, day: lastDay } : item;
  });
}

export function extractExpenseDayNumber(dayInput: string | number | undefined): number | null {
  if (typeof dayInput === 'number') {
    if (!Number.isFinite(dayInput)) return null;
    if (dayInput > 30000 && dayInput < 80000) {
      const dt = new Date(Math.round((dayInput - 25569) * 86400 * 1000));
      if (!Number.isNaN(dt.getTime())) return dt.getUTCDate();
    }
    const n = Math.trunc(dayInput);
    return n >= 1 && n <= 31 ? n : null;
  }
  const cleaned = String(dayInput ?? '')
    .trim()
    .replace(/^(?:ngày|ngay|n)\s*/i, '')
    .replace(/:+$/, '')
    .trim();
  if (!cleaned) return null;
  if (/^\d{1,2}$/.test(cleaned)) {
    const n = Number(cleaned);
    return n >= 1 && n <= 31 ? n : null;
  }
  const dmMatch = cleaned.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-]\d{2,4})?$/);
  if (dmMatch) {
    const n = Number(dmMatch[1]);
    return n >= 1 && n <= 31 ? n : null;
  }
  const isoMatch = cleaned.match(/^\d{4}-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const n = Number(isoMatch[2]);
    return n >= 1 && n <= 31 ? n : null;
  }
  if (/^\d{5}(?:\.\d+)?$/.test(cleaned)) {
    const serial = Number(cleaned);
    if (serial > 30000 && serial < 80000) {
      const dt = new Date(Math.round((serial - 25569) * 86400 * 1000));
      if (!Number.isNaN(dt.getTime())) return dt.getUTCDate();
    }
  }
  return null;
}

export function formatExpenseDayShort(dayInput: string | number | undefined, month: number): string {
  const mm = String(month).padStart(2, '0');
  if (typeof dayInput === 'number') {
    if (!Number.isFinite(dayInput)) return '';
    if (dayInput > 30000 && dayInput < 80000) {
      const dt = new Date(Math.round((dayInput - 25569) * 86400 * 1000));
      if (!Number.isNaN(dt.getTime())) {
        return `${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
      }
    }
    const safeDay = Math.trunc(dayInput);
    if (safeDay >= 1 && safeDay <= 31) {
      return `${String(safeDay).padStart(2, '0')}/${mm}`;
    }
    return String(dayInput);
  }
  const cleaned = String(dayInput ?? '')
    .trim()
    .replace(/^(?:ngày|ngay|n)\s*/i, '')
    .replace(/:+$/, '')
    .trim();
  if (!cleaned) return '';
  if (/^\d{1,2}$/.test(cleaned)) {
    const n = Number(cleaned);
    if (n >= 1 && n <= 31) {
      return `${String(n).padStart(2, '0')}/${mm}`;
    }
  }
  const dmMatch = cleaned.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-]\d{2,4})?$/);
  if (dmMatch) {
    return `${dmMatch[1].padStart(2, '0')}/${dmMatch[2].padStart(2, '0')}`;
  }
  const isoMatch = cleaned.match(/^\d{4}-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    return `${isoMatch[2]}/${isoMatch[1]}`;
  }
  if (/^\d{5}(?:\.\d+)?$/.test(cleaned)) {
    const serial = Number(cleaned);
    if (serial > 30000 && serial < 80000) {
      const dt = new Date(Math.round((serial - 25569) * 86400 * 1000));
      if (!Number.isNaN(dt.getTime())) {
        return `${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
      }
    }
  }
  return cleaned;
}

function sortExpensesByDay(items: ShiftCloseExpenseItem[]): ShiftCloseExpenseItem[] {
  const filled = fillExpenseDaysForward(items);
  return filled
    .map((item, idx) => ({ item, idx, dayNum: extractExpenseDayNumber(item.day) }))
    .sort((a, b) => {
      if (a.dayNum !== null && b.dayNum !== null) {
        return a.dayNum !== b.dayNum ? a.dayNum - b.dayNum : a.idx - b.idx;
      }
      if (a.dayNum !== null) return -1;
      if (b.dayNum !== null) return 1;
      return a.idx - b.idx;
    })
    .map((x) => x.item);
}

async function loadStyledXlsx(): Promise<typeof import('xlsx-js-style')> {
  const mod = await import('xlsx-js-style');
  return (mod as unknown as { default?: typeof import('xlsx-js-style') }).default || mod;
}

const THIN_BLACK_BORDER = {
  top: { style: 'thin', color: { rgb: '000000' } },
  bottom: { style: 'thin', color: { rgb: '000000' } },
  left: { style: 'thin', color: { rgb: '000000' } },
  right: { style: 'thin', color: { rgb: '000000' } },
} as const;

/**
 * Exports formatted "SỔ QUỸ" Excel workbook matching Hình 4:
 * - CHI KHÁC table (STT, NỘI DUNG, NGÀY, LOẠI, ĐVT, THÀNH TIỀN in VND, Mã Đề Xuất 1O) + TỔNG
 * - CHI SHIP table + TỔNG
 * - Summary table (TỒN ĐẦU KÌ, NHẬP TRONG KỲ, XUẤT TRONG KỲ, TỒN CUỐI KÌ) with live Excel formulas
 * - Signatures (GIÁM ĐỐC ĐIỀU HÀNH | KẾ TOÁN | CỬA HÀNG)
 */
export async function exportSoQuyFormExcel(
  data: ShiftCloseMonthData,
  computed: ShiftCloseComputedSummary
): Promise<string> {
  const XLSX = await loadStyledXlsx();
  const mm = String(data.month).padStart(2, '0');
  const yyyy = data.year;
  const lastDay = getDaysInShiftMonth(yyyy, data.month);
  const lastDayStr = String(lastDay).padStart(2, '0');

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ws: Record<string, any> = {};
  const merges: Array<{ s: { r: number; c: number }; e: { r: number; c: number } }> = [];
  const rowHeights: Array<{ hpt: number }> = [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const setCell = (r: number, c: number, cell: Record<string, any>) => {
    const addr = XLSX.utils.encode_cell({ r, c });
    ws[addr] = cell;
  };

  const setRowHeight = (r: number, hpt: number) => {
    while (rowHeights.length <= r) rowHeights.push({ hpt: 20 });
    rowHeights[r] = { hpt };
  };

  const styleTitleRed = {
    font: { name: 'Times New Roman', sz: 13, bold: true, color: { rgb: 'FF0000' } },
    alignment: { horizontal: 'center', vertical: 'center' },
  };
  const styleSubtitle = {
    font: { name: 'Times New Roman', sz: 11, bold: true, color: { rgb: '000000' } },
    alignment: { horizontal: 'center', vertical: 'center' },
  };
  const styleHeader = {
    font: { name: 'Times New Roman', sz: 11, bold: true, color: { rgb: '000000' } },
    alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
    border: THIN_BLACK_BORDER,
  };
  const styleCellCenter = (bold = false) => ({
    font: { name: 'Times New Roman', sz: 11, bold, color: { rgb: '000000' } },
    alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
    border: THIN_BLACK_BORDER,
  });
  const styleCellLeft = (bold = false) => ({
    font: { name: 'Times New Roman', sz: 11, bold, color: { rgb: '000000' } },
    alignment: { horizontal: 'left', vertical: 'center', wrapText: true },
    border: THIN_BLACK_BORDER,
  });
  const styleMoney = (bold = false) => ({
    font: { name: 'Times New Roman', sz: 11, bold, color: { rgb: '000000' } },
    alignment: { horizontal: 'right', vertical: 'center' },
    numFmt: '#,##0',
    border: THIN_BLACK_BORDER,
  });

  let r = 0;

  // ==================== SECTION 1: CHI KHÁC ====================
  setCell(r, 0, {
    t: 's',
    v: `SỔ QUỸ THÁNG ${mm}/${yyyy} HT23 - CHI KHÁC`,
    s: styleTitleRed,
  });
  merges.push({ s: { r, c: 0 }, e: { r, c: 6 } });
  setRowHeight(r, 24);
  r += 1;

  setCell(r, 0, {
    t: 's',
    v: `(Từ ngày 01/${mm} - ${lastDayStr}/${mm})`,
    s: styleSubtitle,
  });
  merges.push({ s: { r, c: 0 }, e: { r, c: 6 } });
  setRowHeight(r, 20);
  r += 1;

  setRowHeight(r, 10);
  r += 1;

  const otherHeaders = ['STT', 'NỘI DUNG', 'NGÀY', 'LOẠI', 'ĐVT', 'THÀNH TIỀN', 'Mã Đề\nXuất 1O'];
  otherHeaders.forEach((h, c) => setCell(r, c, { t: 's', v: h, s: styleHeader }));
  setRowHeight(r, 30);
  r += 1;

  const sortedOther = sortExpensesByDay(data.chiPhiKhac);
  const otherStartRow = r; // 0-indexed
  if (sortedOther.length === 0) {
    for (let c = 0; c <= 6; c++) setCell(r, c, { t: 's', v: '', s: styleCellCenter(false) });
    setRowHeight(r, 20);
    r += 1;
  } else {
    sortedOther.forEach((item, idx) => {
      const dayLabel = formatExpenseDayShort(item.day, data.month);
      const vnd = Math.round(parseSafeNumber(item.amount) * 1000);
      setCell(r, 0, { t: 'n', v: idx + 1, s: styleCellCenter(false) });
      setCell(r, 1, { t: 's', v: item.content || '', s: styleCellLeft(false) });
      setCell(r, 2, { t: 's', v: dayLabel, s: styleCellCenter(true) });
      setCell(r, 3, { t: 's', v: 'CHI', s: styleCellCenter(false) });
      setCell(r, 4, { t: 's', v: 'VND', s: styleCellCenter(false) });
      setCell(r, 5, { t: 'n', v: vnd, s: styleMoney(false) });
      setCell(r, 6, { t: 's', v: '', s: styleCellCenter(false) });
      setRowHeight(r, 20);
      r += 1;
    });
  }
  const otherEndRow = r - 1;
  const otherTotalRow = r;
  const otherTotalVnd = Math.round(computed.tongChiPhiKhac * 1000);
  setCell(r, 0, { t: 's', v: 'TỔNG', s: styleCellCenter(true) });
  setCell(r, 1, { t: 's', v: '', s: styleCellCenter(true) });
  setCell(r, 2, { t: 's', v: '', s: styleCellCenter(true) });
  merges.push({ s: { r, c: 0 }, e: { r, c: 2 } });
  setCell(r, 3, { t: 's', v: '', s: styleCellCenter(false) });
  setCell(r, 4, { t: 's', v: '', s: styleCellCenter(false) });
  setCell(r, 5, {
    t: 'n',
    f: `SUM(F${otherStartRow + 1}:F${otherEndRow + 1})`,
    v: otherTotalVnd,
    s: styleMoney(true),
  });
  setCell(r, 6, { t: 's', v: '', s: styleCellCenter(false) });
  setRowHeight(r, 22);
  r += 1;

  // Spacer
  setRowHeight(r, 12);
  r += 1;

  // ==================== SECTION 2: CHI SHIP ====================
  setCell(r, 0, {
    t: 's',
    v: `SỔ QUỸ THÁNG ${mm}/${yyyy} HT23 - CHI SHIP`,
    s: styleTitleRed,
  });
  merges.push({ s: { r, c: 0 }, e: { r, c: 6 } });
  setRowHeight(r, 24);
  r += 1;

  setCell(r, 0, {
    t: 's',
    v: `(Từ ngày 01/${mm} - ${lastDayStr}/${mm})`,
    s: styleSubtitle,
  });
  merges.push({ s: { r, c: 0 }, e: { r, c: 6 } });
  setRowHeight(r, 20);
  r += 1;

  const shipHeaders = ['STT', 'Nội dung', 'Ngày', 'Loại', 'ĐVT', 'Thành tiền', 'Mã Đề\nXuất 1O'];
  shipHeaders.forEach((h, c) => setCell(r, c, { t: 's', v: h, s: styleHeader }));
  setRowHeight(r, 30);
  r += 1;

  const sortedShip = sortExpensesByDay(data.chiShip);
  const shipStartRow = r;
  if (sortedShip.length === 0) {
    for (let c = 0; c <= 6; c++) setCell(r, c, { t: 's', v: '', s: styleCellCenter(false) });
    setRowHeight(r, 20);
    r += 1;
  } else {
    sortedShip.forEach((item, idx) => {
      const dayLabel = formatExpenseDayShort(item.day, data.month);
      const vnd = Math.round(parseSafeNumber(item.amount) * 1000);
      setCell(r, 0, { t: 'n', v: idx + 1, s: styleCellCenter(true) });
      setCell(r, 1, { t: 's', v: item.content || '', s: styleCellLeft(false) });
      setCell(r, 2, { t: 's', v: dayLabel, s: styleCellCenter(true) });
      setCell(r, 3, { t: 's', v: 'CHI', s: styleCellCenter(false) });
      setCell(r, 4, { t: 's', v: 'VND', s: styleCellCenter(false) });
      setCell(r, 5, { t: 'n', v: vnd, s: styleMoney(true) });
      setCell(r, 6, { t: 's', v: '', s: styleCellCenter(false) });
      setRowHeight(r, 20);
      r += 1;
    });
  }
  const shipEndRow = r - 1;
  const shipTotalRow = r;
  const shipTotalVnd = Math.round(computed.tongChiShip * 1000);
  setCell(r, 0, { t: 's', v: 'TỔNG', s: styleCellCenter(true) });
  setCell(r, 1, { t: 's', v: '', s: styleCellCenter(true) });
  setCell(r, 2, { t: 's', v: '', s: styleCellCenter(true) });
  merges.push({ s: { r, c: 0 }, e: { r, c: 2 } });
  setCell(r, 3, { t: 's', v: '', s: styleCellCenter(false) });
  setCell(r, 4, { t: 's', v: '', s: styleCellCenter(false) });
  setCell(r, 5, {
    t: 'n',
    f: `SUM(F${shipStartRow + 1}:F${shipEndRow + 1})`,
    v: shipTotalVnd,
    s: styleMoney(true),
  });
  setCell(r, 6, { t: 's', v: '', s: styleCellCenter(false) });
  setRowHeight(r, 22);
  r += 1;

  // Spacer
  setRowHeight(r, 14);
  r += 1;

  // ==================== SECTION 3: SUMMARY TABLE (COL B & COL C) ====================
  const tonDauKyVnd = Math.round(computed.tonDauKy * 1000);
  const tiepQuyVnd = Math.round(computed.tiepQuyTrongKy * 1000);
  const thuKhacVnd = Math.round(computed.thuKhac * 1000);
  const nhapTrongKyVnd = Math.round(computed.nhapTrongKy * 1000);
  const muaLaiTmVnd = Math.round(computed.totals.muaLaiTm * 1000);
  const muaLaiKtCkVnd = Math.round(computed.totals.muaLaiKtCk * 1000);
  const haoVangVnd = Math.round(computed.totals.haoVang * 1000);
  const xuatTrongKyVnd = Math.round(computed.xuatTrongKy * 1000);
  const tonCuoiKyVnd = Math.round(computed.tonCuoiKy * 1000);

  const rTonDau = r;
  const rNhap = r + 1;
  const rTiepQuy = r + 2;
  const rThuKhac = r + 3;
  const rXuat = r + 4;
  const rMuaLaiTm = r + 5;
  const rMuaLaiCk = r + 6;
  const rHaoVang = r + 7;
  const rChiShip = r + 8;
  const rChiKhac = r + 9;
  const rTonCuoi = r + 10;

  setCell(rTonDau, 1, { t: 's', v: 'TỒN ĐẦU KÌ', s: styleCellLeft(true) });
  setCell(rTonDau, 2, { t: 'n', v: tonDauKyVnd, s: styleMoney(true) });
  setRowHeight(rTonDau, 21);

  setCell(rNhap, 1, { t: 's', v: 'NHẬP TRONG KỲ', s: styleCellLeft(true) });
  setCell(rNhap, 2, {
    t: 'n',
    f: `SUM(C${rTiepQuy + 1}:C${rThuKhac + 1})`,
    v: nhapTrongKyVnd,
    s: styleMoney(true),
  });
  setRowHeight(rNhap, 21);

  setCell(rTiepQuy, 1, { t: 's', v: '1. Tiếp quỹ', s: styleCellLeft(false) });
  setCell(rTiepQuy, 2, { t: 'n', v: tiepQuyVnd, s: styleMoney(true) });
  setRowHeight(rTiepQuy, 20);

  setCell(rThuKhac, 1, { t: 's', v: '2. Thu khác', s: styleCellLeft(false) });
  setCell(
    rThuKhac,
    2,
    thuKhacVnd !== 0
      ? { t: 'n', v: thuKhacVnd, s: styleMoney(true) }
      : { t: 's', v: '', s: styleMoney(true) }
  );
  setRowHeight(rThuKhac, 20);

  setCell(rXuat, 1, { t: 's', v: 'XUẤT TRONG KỲ', s: styleCellLeft(true) });
  setCell(rXuat, 2, {
    t: 'n',
    f: `C${rMuaLaiTm + 1}+C${rHaoVang + 1}+C${rChiShip + 1}+C${rChiKhac + 1}`,
    v: xuatTrongKyVnd,
    s: styleMoney(true),
  });
  setRowHeight(rXuat, 21);

  setCell(rMuaLaiTm, 1, { t: 's', v: '1. Mua lại (Tiền mặt Cửa hàng )', s: styleCellLeft(false) });
  setCell(rMuaLaiTm, 2, { t: 'n', v: muaLaiTmVnd, s: styleMoney(true) });
  setRowHeight(rMuaLaiTm, 20);

  setCell(rMuaLaiCk, 1, {
    t: 's',
    v: '2. Mua lại\n(Kế Toán Chuyển Khoản )',
    s: styleCellLeft(false),
  });
  setCell(rMuaLaiCk, 2, { t: 'n', v: muaLaiKtCkVnd, s: styleMoney(true) });
  setRowHeight(rMuaLaiCk, 32);

  setCell(rHaoVang, 1, { t: 's', v: '3. Hao vàng', s: styleCellLeft(false) });
  setCell(rHaoVang, 2, { t: 'n', v: haoVangVnd, s: styleMoney(true) });
  setRowHeight(rHaoVang, 20);

  setCell(rChiShip, 1, { t: 's', v: '4. Chi ship', s: styleCellLeft(false) });
  setCell(rChiShip, 2, {
    t: 'n',
    f: `F${shipTotalRow + 1}`,
    v: shipTotalVnd,
    s: styleMoney(true),
  });
  setRowHeight(rChiShip, 20);

  setCell(rChiKhac, 1, { t: 's', v: '5. Chi khác', s: styleCellLeft(false) });
  setCell(rChiKhac, 2, {
    t: 'n',
    f: `F${otherTotalRow + 1}`,
    v: otherTotalVnd,
    s: styleMoney(true),
  });
  setRowHeight(rChiKhac, 20);

  setCell(rTonCuoi, 1, { t: 's', v: 'TỒN CUỐI KÌ', s: styleCellLeft(true) });
  setCell(rTonCuoi, 2, {
    t: 'n',
    f: `C${rTonDau + 1}+C${rNhap + 1}-C${rXuat + 1}`,
    v: tonCuoiKyVnd,
    s: styleMoney(true),
  });
  setRowHeight(rTonCuoi, 22);

  r = rTonCuoi + 2;

  // ==================== SECTION 4: SIGNATURES ====================
  const styleSig = {
    font: { name: 'Times New Roman', sz: 11, bold: true, color: { rgb: '000000' } },
    alignment: { horizontal: 'center', vertical: 'center' },
  };
  setCell(r, 0, { t: 's', v: 'GIÁM ĐỐC ĐIỀU HÀNH', s: styleSig });
  merges.push({ s: { r, c: 0 }, e: { r, c: 1 } });

  setCell(r, 2, { t: 's', v: 'KẾ TOÁN', s: styleSig });
  merges.push({ s: { r, c: 2 }, e: { r, c: 4 } });

  setCell(r, 5, { t: 's', v: 'CỬA HÀNG', s: styleSig });
  merges.push({ s: { r, c: 5 }, e: { r, c: 6 } });
  setRowHeight(r, 22);

  if (data.nguoiLap.trim()) {
    const rName = r + 4;
    setCell(rName, 5, {
      t: 's',
      v: data.nguoiLap.trim(),
      s: {
        font: { name: 'Times New Roman', sz: 11, italic: true, color: { rgb: '000000' } },
        alignment: { horizontal: 'center', vertical: 'center' },
      },
    });
    merges.push({ s: { r: rName, c: 5 }, e: { r: rName, c: 6 } });
    setRowHeight(rName, 20);
    r = rName;
  }

  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: r + 1, c: 6 } });
  ws['!merges'] = merges;
  ws['!rows'] = rowHeights;
  ws['!cols'] = [
    { wch: 6 },
    { wch: 36 },
    { wch: 18 },
    { wch: 9 },
    { wch: 9 },
    { wch: 17 },
    { wch: 13 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `SO QUY T${mm}`);
  const fileName = `So_Quy_HT23_T${mm}_${yyyy}.xlsx`;
  XLSX.writeFile(wb, fileName);
  return fileName;
}

/**
 * Exports formatted "SỔ TIẾP QUỸ" Excel workbook matching Hình 5:
 * - Row 1 merged A1:B1: "SỔ TIẾP QUỸ HT23 - T{M}"
 * - Row 2 yellow header: "Ngày" | "Tiếp quỹ"
 * - Rows 3..daysInMonth+2: Day 1..lastDay (Black Bold) | Tiếp quỹ (Red Bold #,##0, blank if 0)
 */
export async function exportTiepQuyFormExcel(
  data: ShiftCloseMonthData,
  computed: ShiftCloseComputedSummary
): Promise<string> {
  const XLSX = await loadStyledXlsx();
  const mm = String(data.month).padStart(2, '0');
  const yyyy = data.year;
  const lastDay = getDaysInShiftMonth(yyyy, data.month);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ws: Record<string, any> = {};
  const rowHeights: Array<{ hpt: number }> = [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const setCell = (r: number, c: number, cell: Record<string, any>) => {
    ws[XLSX.utils.encode_cell({ r, c })] = cell;
  };

  // Row 0: Title merged A1:B1
  const styleTitle = {
    font: { name: 'Times New Roman', sz: 15, bold: true, color: { rgb: '000000' } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: THIN_BLACK_BORDER,
  };
  setCell(0, 0, { t: 's', v: `SỔ TIẾP QUỸ HT23 - T${data.month}`, s: styleTitle });
  setCell(0, 1, { t: 's', v: '', s: styleTitle });
  rowHeights.push({ hpt: 28 });

  // Row 1: Yellow Header
  const styleYellowLeft = {
    font: { name: 'Times New Roman', sz: 14, bold: true, color: { rgb: '000000' } },
    fill: { fgColor: { rgb: 'FFFF00' } },
    alignment: { horizontal: 'left', vertical: 'center' },
    border: THIN_BLACK_BORDER,
  };
  const styleYellowCenter = {
    font: { name: 'Times New Roman', sz: 14, bold: true, color: { rgb: '000000' } },
    fill: { fgColor: { rgb: 'FFFF00' } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: THIN_BLACK_BORDER,
  };
  setCell(1, 0, { t: 's', v: 'Ngày', s: styleYellowLeft });
  setCell(1, 1, { t: 's', v: 'Tiếp quỹ', s: styleYellowCenter });
  rowHeights.push({ hpt: 24 });

  // Rows 2..lastDay+1: Days 1..lastDay
  const styleDay = {
    font: { name: 'Times New Roman', sz: 12, bold: true, color: { rgb: '000000' } },
    alignment: { horizontal: 'center', vertical: 'center' },
    border: THIN_BLACK_BORDER,
  };
  const styleTiepQuyRed = {
    font: { name: 'Times New Roman', sz: 12, bold: true, color: { rgb: 'FF0000' } },
    alignment: { horizontal: 'center', vertical: 'center' },
    numFmt: '#,##0',
    border: THIN_BLACK_BORDER,
  };

  for (let day = 1; day <= lastDay; day++) {
    const r = day + 1;
    const entry = computed.daily[day - 1];
    const val = entry ? parseSafeNumber(entry.tiepQuy) : 0;
    setCell(r, 0, { t: 'n', v: day, s: styleDay });
    setCell(
      r,
      1,
      val !== 0
        ? { t: 'n', v: val, s: styleTiepQuyRed }
        : { t: 's', v: '', s: styleTiepQuyRed }
    );
    rowHeights.push({ hpt: 21 });
  }

  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: lastDay + 1, c: 1 } });
  ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
  ws['!rows'] = rowHeights;
  ws['!cols'] = [{ wch: 14 }, { wch: 24 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `SO TIEP QUY T${data.month}`);
  const fileName = `So_Tiep_Quy_HT23_T${mm}_${yyyy}.xlsx`;
  XLSX.writeFile(wb, fileName);
  return fileName;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function formatDateSlashVN(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * Renders a crisp high-DPI visual PNG infographic of "BÁO CÁO TIỀN TỒN LẠI HT23"
 * using native Canvas 2D and triggers immediate download.
 */
export async function exportShiftCloseReportImage(
  data: ShiftCloseMonthData,
  computed: ShiftCloseComputedSummary,
  fallbackAuthor?: string
): Promise<string> {
  const scale = 2;
  const width = 920;
  const padX = 44;
  const contentW = width - padX * 2;

  const isBcMatched = Math.abs(computed.bcChenhLech) < 0.001;

  const submittedList = computed.daily.filter(
    (d) => d.submitted && (d.submittedAmount || d.pendingAmount) > 0
  );
  const totalSubmitted = round3(
    submittedList.reduce((acc, d) => acc + (d.submittedAmount || d.pendingAmount), 0)
  );
  const hasSubmittedRow = submittedList.length > 0;
  const lyDoLechText = (data.lyDoLech || '').trim();
  const hasTienLech = Math.abs(computed.tienLech) >= 0.001;

  const fontSans =
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

  // Measure wrapped lines for Lý do lệch before computing final canvas height
  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  const reasonLines: string[] = [];
  if (lyDoLechText && measureCtx) {
    measureCtx.font = `600 14px ${fontSans}`;
    const maxLineW = contentW - 40;
    const paragraphs = lyDoLechText.split(/\r?\n/);
    for (const para of paragraphs) {
      const words = para.trim().split(/\s+/).filter(Boolean);
      if (words.length === 0) continue;
      let current = words[0];
      for (let i = 1; i < words.length; i++) {
        const candidate = `${current} ${words[i]}`;
        if (measureCtx.measureText(candidate).width <= maxLineW) {
          current = candidate;
        } else {
          reasonLines.push(current);
          current = words[i];
        }
      }
      reasonLines.push(current);
    }
  } else if (lyDoLechText) {
    reasonLines.push(lyDoLechText);
  }
  const hasReasonBox = reasonLines.length > 0 || hasTienLech;
  const reasonBoxH = hasReasonBox
    ? reasonLines.length > 0
      ? 44 + reasonLines.length * 22
      : 46
    : 0;

  // Dynamic height so there's zero clipping or dead whitespace
  const height = 775 + (hasReasonBox ? reasonBoxH + 16 : 0) + (hasSubmittedRow ? 66 : 0);

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ tạo hình ảnh báo cáo.');
  }
  ctx.scale(scale, scale);

  // Outer soft canvas backdrop
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 0, width, height);

  // Main white card container
  const cardX = 24;
  const cardY = 24;
  const cardW = width - 48;
  const cardH = height - 48;
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.08)';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 8;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // Subtle card border
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Top Header Banner (Deep Navy -> Royal Blue gradient, flush with top card corners)
  const headerH = 148;
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
  ctx.clip();
  const grad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + headerH);
  grad.addColorStop(0, '#0f172a');
  grad.addColorStop(0.55, '#1e3a8a');
  grad.addColorStop(1, '#2563eb');
  ctx.fillStyle = grad;
  ctx.fillRect(cardX, cardY, cardW, headerH);

  // Decorative subtle geometric circle accent
  ctx.beginPath();
  ctx.arc(cardX + cardW - 60, cardY + 20, 120, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cardX + cardW - 140, cardY + 130, 75, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.fill();
  ctx.restore();

  // Header text
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#93c5fd';
  ctx.font = `700 13px ${fontSans}`;
  ctx.fillText('BÁO CÁO CUỐI NGÀY · SỔ QUỸ CỬA HÀNG HT23', padX + 12, cardY + 26);

  ctx.fillStyle = '#ffffff';
  ctx.font = `800 30px ${fontSans}`;
  ctx.fillText('BÁO CÁO TIỀN TỒN LẠI HT23', padX + 12, cardY + 50);

  ctx.fillStyle = '#dbeafe';
  ctx.font = `600 15px ${fontSans}`;
  ctx.fillText(
    `Ngày: ${formatDateSlashVN(data.reportDate)}   ·   Tháng ${String(data.month).padStart(2, '0')}/${data.year}   ·   ĐVT: nghìn đồng`,
    padX + 12,
    cardY + 96
  );

  // ==================== 3 KPI CARDS ====================
  let y = cardY + headerH + 26;
  const kpiGap = 16;
  const kpiW = (contentW - kpiGap * 2) / 3;
  const kpiH = 114;

  const kpiCards = [
    {
      label: 'QUỸ (TỒN CUỐI KỲ)',
      value: formatShiftAmount(computed.bcQuy),
      sub: `≈ ${formatShiftVndHint(computed.bcQuy)}`,
      bg: '#f8fafc',
      border: '#e2e8f0',
      valColor: '#0f172a',
      labelColor: '#64748b',
    },
    {
      label: 'CHƯA NỘP VỀ',
      value: formatShiftAmount(computed.bcTienHangChuaNopVe),
      sub:
        computed.unsubmittedDays.length > 0
          ? `Ngày ${computed.unsubmittedDays.join(', ')}`
          : 'Đã nộp đủ tiền hàng',
      bg: computed.bcTienHangChuaNopVe > 0 ? '#fffbeb' : '#ecfdf5',
      border: computed.bcTienHangChuaNopVe > 0 ? '#fde68a' : '#a7f3d0',
      valColor: computed.bcTienHangChuaNopVe > 0 ? '#b45309' : '#047857',
      labelColor: computed.bcTienHangChuaNopVe > 0 ? '#92400e' : '#065f46',
    },
    {
      label: 'TỔNG THỰC TẾ',
      value: formatShiftAmount(computed.bcTongThucTe),
      sub: hasTienLech
        ? `Đã trừ lệch ${formatShiftAmount(computed.tienLech)} · ≈ ${formatShiftVndHint(computed.bcTongThucTe)}`
        : `≈ ${formatShiftVndHint(computed.bcTongThucTe)}`,
      bg: '#eff6ff',
      border: '#bfdbfe',
      valColor: '#1d4ed8',
      labelColor: '#1e40af',
    },
  ];

  kpiCards.forEach((k, idx) => {
    const x = padX + idx * (kpiW + kpiGap);
    drawRoundedRect(ctx, x, y, kpiW, kpiH, 16);
    ctx.fillStyle = k.bg;
    ctx.fill();
    ctx.strokeStyle = k.border;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = k.labelColor;
    ctx.font = `700 12px ${fontSans}`;
    ctx.fillText(k.label, x + 18, y + 18);

    ctx.fillStyle = k.valColor;
    ctx.font = `800 30px ${fontSans}`;
    ctx.fillText(k.value, x + 18, y + 44);

    ctx.fillStyle = '#64748b';
    ctx.font = `600 12.5px ${fontSans}`;
    ctx.fillText(k.sub, x + 18, y + 84);
  });

  // ==================== DETAILED REPORT TABLE ====================
  y += kpiH + 24;

  const tableRows: Array<{
    label: string;
    sub?: string;
    value: string;
    vnd: string;
    highlight?: boolean;
    valueColor?: string;
  }> = [
    {
      label: 'QUỸ (Tồn cuối kỳ)',
      sub: `Tồn đầu ${formatShiftAmount(computed.tonDauKy)} + Nhập ${formatShiftAmount(computed.nhapTrongKy)} - Xuất ${formatShiftAmount(computed.xuatTrongKy)}`,
      value: formatShiftAmount(computed.bcQuy),
      vnd: formatShiftVndHint(computed.bcQuy),
      valueColor: '#0f172a',
    },
    {
      label: 'TIỀN HÀNG CHƯA NỘP VỀ',
      sub:
        computed.unsubmittedDays.length > 0
          ? `Cộng dồn ngày ${computed.unsubmittedDays.join(', ')}`
          : 'Không còn tiền hàng tồn chưa nộp',
      value: formatShiftAmount(computed.bcTienHangChuaNopVe),
      vnd: formatShiftVndHint(computed.bcTienHangChuaNopVe),
      valueColor: computed.bcTienHangChuaNopVe > 0 ? '#b45309' : '#047857',
    },
    {
      label: hasTienLech
        ? 'TỔNG THỰC TẾ (Quỹ + Chưa nộp - Tiền lệch)'
        : 'TỔNG THỰC TẾ (Quỹ + Chưa nộp)',
      sub: hasTienLech
        ? `Đã trừ tiền lệch: ${formatShiftAmount(computed.tienLech)}`
        : undefined,
      value: formatShiftAmount(computed.bcTongThucTe),
      vnd: formatShiftVndHint(computed.bcTongThucTe),
      highlight: true,
      valueColor: '#1d4ed8',
    },
    {
      label: 'PHẦN MỀM',
      value: formatShiftAmount(computed.bcPhanMem),
      vnd: formatShiftVndHint(computed.bcPhanMem),
      valueColor: '#0f172a',
    },
    {
      label: 'CHÊNH LỆCH (Phần mềm - Thực tế)',
      sub: isBcMatched ? 'Số liệu khớp tuyệt đối' : 'Kiểm tra lại đối chiếu cuối ngày',
      value: formatShiftAmount(computed.bcChenhLech),
      vnd: formatShiftVndHint(computed.bcChenhLech),
      valueColor: isBcMatched ? '#047857' : '#b45309',
    },
  ];

  const rowH = 64;
  const tableH = tableRows.length * rowH;
  drawRoundedRect(ctx, padX, y, contentW, tableH, 16);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  tableRows.forEach((row, idx) => {
    const ry = y + idx * rowH;
    if (row.highlight) {
      ctx.fillStyle = '#eff6ff';
      ctx.fillRect(padX + 1, ry + 1, contentW - 2, rowH - 2);
    }
    if (idx > 0) {
      ctx.beginPath();
      ctx.moveTo(padX + 16, ry);
      ctx.lineTo(padX + contentW - 16, ry);
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.textAlign = 'left';
    ctx.fillStyle = row.highlight ? '#1e3a8a' : '#0f172a';
    ctx.font = `${row.highlight || idx === 4 ? '800' : '700'} 16px ${fontSans}`;
    ctx.fillText(row.label, padX + 20, row.sub ? ry + 13 : ry + 22);

    if (row.sub) {
      ctx.fillStyle = '#64748b';
      ctx.font = `500 12.5px ${fontSans}`;
      ctx.fillText(row.sub, padX + 20, ry + 37);
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = row.valueColor || '#0f172a';
    ctx.font = `800 ${row.highlight || idx === 4 ? '22px' : '20px'} ${fontSans}`;
    ctx.fillText(row.value, padX + contentW - 20, ry + 11);

    ctx.fillStyle = '#64748b';
    ctx.font = `500 12px ${fontSans}`;
    ctx.fillText(`≈ ${row.vnd}`, padX + contentW - 20, ry + 39);
    ctx.textAlign = 'left';
  });

  // ==================== OPTIONAL REASON FOR DIFFERENCE ("LÝ DO LỆCH") ====================
  y += tableH;
  if (hasReasonBox) {
    y += 16;
    drawRoundedRect(ctx, padX, y, contentW, reasonBoxH, 14);
    ctx.fillStyle = '#fffbeb';
    ctx.fill();
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#92400e';
    ctx.font = `800 12.5px ${fontSans}`;
    ctx.fillText(hasTienLech ? 'TIỀN LỆCH & LÝ DO LỆCH' : 'LÝ DO LỆCH', padX + 20, y + 14);

    if (hasTienLech) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#b45309';
      ctx.font = `800 14px ${fontSans}`;
      ctx.fillText(
        `Tiền lệch: ${formatShiftAmount(computed.tienLech)} (≈ ${formatShiftVndHint(computed.tienLech)})`,
        padX + contentW - 20,
        y + 13
      );
      ctx.textAlign = 'left';
    }

    if (reasonLines.length > 0) {
      ctx.fillStyle = '#0f172a';
      ctx.font = `600 14px ${fontSans}`;
      reasonLines.forEach((line, idx) => {
        ctx.fillText(line, padX + 20, y + 36 + idx * 22);
      });
    }
    y += reasonBoxH;
  }

  // ==================== OPTIONAL SUBMITTED SUMMARY BAR ====================
  if (hasSubmittedRow) {
    y += 18;
    const subH = 48;
    drawRoundedRect(ctx, padX, y, contentW, subH, 12);
    ctx.fillStyle = '#ecfdf5';
    ctx.fill();
    ctx.strokeStyle = '#a7f3d0';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#065f46';
    ctx.font = `700 13.5px ${fontSans}`;
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `✓ Đã nộp tiền hàng trong tháng (${submittedList.length} ngày): Ngày ${submittedList.map((d) => d.day).join(', ')}`,
      padX + 16,
      y + subH / 2
    );
    ctx.textAlign = 'right';
    ctx.font = `800 15px ${fontSans}`;
    ctx.fillText(
      `${formatShiftAmount(totalSubmitted)} (≈ ${formatShiftVndHint(totalSubmitted)})`,
      padX + contentW - 16,
      y + subH / 2
    );
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    y += subH;
  }

  // ==================== FOOTER ====================
  const footerY = cardY + cardH - 58;
  ctx.beginPath();
  ctx.moveTo(padX, footerY - 12);
  ctx.lineTo(padX + contentW, footerY - 12);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const author = (data.nguoiLap || fallbackAuthor || 'Nhân viên HT23').trim();
  ctx.fillStyle = '#64748b';
  ctx.font = `600 13px ${fontSans}`;
  ctx.fillText('NGƯỜI LẬP BÁO CÁO:', padX, footerY + 4);
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 16px ${fontSans}`;
  ctx.fillText(author, padX + 154, footerY + 2);

  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const mo = String(now.getMonth() + 1).padStart(2, '0');
  const yr = now.getFullYear();
  ctx.textAlign = 'right';
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 12.5px ${fontSans}`;
  ctx.fillText(`Xuất lúc ${hh}:${min} · ${dd}/${mo}/${yr}`, padX + contentW, footerY + 5);

  // Trigger download
  const fileName = `Bao_Cao_Ket_Ca_HT23_${data.reportDate || data.monthId}.png`;
  const dataUrl = canvas.toDataURL('image/png');
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return fileName;
}


