import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  ExternalLink,
  FileSpreadsheet,
  ImageDown,
  Link2,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Undo2,
  Unlock,
  Wallet,
  X,
} from 'lucide-react';
import { getPermissionsForRole, type AuthUser } from '../types/auth';
import type {
  ShiftCloseCashCountItem,
  ShiftCloseDailyEntry,
  ShiftCloseDailySlipData,
  ShiftCloseMonthData,
} from '../types/shiftClose';
import {
  applyAuthorizedReportEditToMonth,
  applyDailySlipUpdateToMonth,
  buildMonthDataFromReportSnapshot,
  computeShiftCloseSummary,
  createEmptyDailyEntry,
  createEmptyShiftCloseMonth,
  evaluateCashExpression,
  exportShiftCloseReportImage,
  exportSoQuyFormExcel,
  exportTiepQuyFormExcel,
  fetchShiftCloseFromGoogleSheet,
  fillExpenseDaysForward,
  formatShiftAmount,
  formatShiftVndHint,
  getEffectiveShiftCloseSheetUrl,
  isAllowedShiftCloseMonthId,
  listShiftCloseMonthsFromFloor,
  mergeDailySlipsIntoMonth,
  MIN_SHIFT_CLOSE_MONTH_ID,
  parseSafeNumber,
  readCachedShiftCloseMonth,
  readCachedShiftCloseMonthsIndex,
  sanitizeShiftCloseGoogleSheetUrl,
  saveShiftCloseMonthToCloud,
  subscribeShiftCloseIndex,
  subscribeShiftCloseMonth,
} from '../services/shiftCloseApi';
import { formatMonthLabelVN, getCurrentMonthIdVN } from '../services/reportApi';
import { getTodayVN } from '../services/sheetsApi';
import { formatCloudSyncError } from '../firebase';

import type { NotificationFocusRequest } from '../services/activityNotificationApi';
import {
  FOCUS_ROW_HIGHLIGHT_CLASS,
  useNotificationRowHighlight,
  useTimedHighlightState,
} from '../utils/notificationFocus';
import { ShiftCloseDailySlipCard } from './ShiftCloseDailySlipCard';

interface ShiftCloseViewProps {
  currentUser: AuthUser;
  canExportFunds?: boolean;
  canEditPastMonths?: boolean;
  canManageSheetSync?: boolean;
  focusRequest?: NotificationFocusRequest | null;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

type ExpenseTab = 'chiPhiKhac' | 'chiShip';
type MobileReportSection = 'summary' | 'slip' | 'days' | 'history';
type MobileSummarySubView = 'bc' | 'soquy';
type MobileHistorySubView = 'submitted' | 'expenses' | 'cash';

function shiftMonthId(monthId: string, delta: number): string {
  const [y, m] = monthId.split('-').map(Number);
  if (!y || !m) return getCurrentMonthIdVN();
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  const nextY = dt.getUTCFullYear();
  const nextM = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return `${nextY}-${nextM}`;
}

function formatDateVNDisplay(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

function formatShiftDayFullDate(dayInput: string | number, month: number, _year?: number): string {
  const mm = String(month).padStart(2, '0');
  if (typeof dayInput === 'number') {
    const safeDay = Math.trunc(dayInput);
    if (safeDay >= 1 && safeDay <= 31) {
      return `${String(safeDay).padStart(2, '0')}/${mm}`;
    }
    return String(dayInput);
  }

  const cleaned = String(dayInput || '')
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

  const dmMatch = cleaned.match(/^(\d{1,2})[/-](\d{1,2})$/);
  if (dmMatch) {
    return `${dmMatch[1].padStart(2, '0')}/${dmMatch[2].padStart(2, '0')}`;
  }

  const dmyMatch = cleaned.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmyMatch) {
    return `${dmyMatch[1].padStart(2, '0')}/${dmyMatch[2].padStart(2, '0')}`;
  }

  const isoMatch = cleaned.match(/^\d{4}-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    return `${isoMatch[2]}/${isoMatch[1]}`;
  }

  return cleaned;
}

function formatTimeHHMM(isoString: string): string {
  const dt = new Date(isoString);
  if (Number.isNaN(dt.getTime())) return '';
  const hh = String(dt.getHours()).padStart(2, '0');
  const mm = String(dt.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatRemittanceDateDisplay(entry: {
  submittedDate?: string;
  submittedAtIso?: string;
}): string {
  if (entry.submittedDate && /^\d{4}-\d{2}-\d{2}$/.test(entry.submittedDate)) {
    const base = formatDateVNDisplay(entry.submittedDate);
    if (entry.submittedAtIso) {
      const dt = new Date(entry.submittedAtIso);
      if (!Number.isNaN(dt.getTime())) {
        const hh = String(dt.getHours()).padStart(2, '0');
        const mm = String(dt.getMinutes()).padStart(2, '0');
        return `${base} · ${hh}:${mm}`;
      }
    }
    return base;
  }
  if (entry.submittedAtIso) {
    const dt = new Date(entry.submittedAtIso);
    if (!Number.isNaN(dt.getTime())) {
      const dd = String(dt.getDate()).padStart(2, '0');
      const mo = String(dt.getMonth() + 1).padStart(2, '0');
      const yr = dt.getFullYear();
      const hh = String(dt.getHours()).padStart(2, '0');
      const mm = String(dt.getMinutes()).padStart(2, '0');
      return `${dd}/${mo}/${yr} · ${hh}:${mm}`;
    }
  }
  return 'Đã xác nhận';
}

function formatRemittanceDateShort(entry: {
  submittedDate?: string;
  submittedAtIso?: string;
}): string {
  if (entry.submittedDate && /^\d{4}-\d{2}-\d{2}$/.test(entry.submittedDate)) {
    const [, m, d] = entry.submittedDate.split('-');
    return `${d}/${m}`;
  }
  if (entry.submittedAtIso) {
    const dt = new Date(entry.submittedAtIso);
    if (!Number.isNaN(dt.getTime())) {
      return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}`;
    }
  }
  return '';
}

function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

interface NumberInputFieldProps {
  label: string;
  labelAction?: React.ReactNode;
  value: number;
  onChange: (next: number) => void;
  placeholder?: string;
  accent?: boolean;
  autoFilled?: boolean;
  disabled?: boolean;
}

const NumberInputField: React.FC<NumberInputFieldProps> = ({
  label,
  labelAction,
  value,
  onChange,
  placeholder = '0',
  accent = false,
  autoFilled = false,
  disabled = false,
}) => {
  const [raw, setRaw] = useState<string>(() => (value !== 0 ? String(value) : ''));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setRaw(value !== 0 ? String(value) : '');
    }
  }, [value, focused]);

  return (
    <label className="block min-w-0">
      <div className="flex items-center justify-between gap-1 mb-0.5 sm:mb-1">
        <span className="text-[11px] sm:text-[12px] font-semibold text-[#334155] truncate flex items-center gap-1">
          <span className="truncate">{label}</span>
          {autoFilled && !disabled && (
            <span
              className="inline-block w-1.5 h-1.5 rounded-full bg-[#2563eb] shrink-0"
              title="Tự điền từ file"
            />
          )}
        </span>
        {!disabled ? labelAction || null : null}
      </div>
      <input
        type="text"
        inputMode="decimal"
        disabled={disabled}
        value={raw}
        placeholder={placeholder}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          if (disabled) return;
          const parsed = parseSafeNumber(raw);
          onChange(parsed);
          setRaw(parsed !== 0 ? String(parsed) : '');
        }}
        onChange={(e) => {
          if (disabled) return;
          const text = e.target.value;
          setRaw(text);
          if (text.trim() === '' || text === '-' || text.endsWith('.')) {
            if (text.trim() === '') onChange(0);
            return;
          }
          const parsed = parseSafeNumber(text);
          onChange(parsed);
        }}
        className={`w-full h-9 sm:h-10 rounded-lg border px-2 sm:px-2.5 text-[13px] sm:text-[14px] font-semibold tabular-nums text-right outline-none transition-colors ${
          disabled
            ? 'border-[#e2e8f0] bg-[#f8fafc] text-[#334155] cursor-default'
            : autoFilled
            ? 'border-[#93c5fd] bg-[#eff6ff]/70 text-[#1e3a8a] focus:border-[#2563eb] focus:bg-white'
            : accent
            ? 'border-[#bfdbfe] bg-[#f8fafc] text-[#0f172a] focus:border-[#2563eb] focus:bg-white'
            : 'border-[#cbd5e1] bg-white text-[#0f172a] focus:border-[#2563eb]'
        }`}
      />
    </label>
  );
};

export const ShiftCloseView: React.FC<ShiftCloseViewProps> = ({
  currentUser,
  canExportFunds,
  canEditPastMonths,
  canManageSheetSync,
  focusRequest,
  onNotify,
}) => {
  const userShiftPerms = useMemo(
    () => getPermissionsForRole(currentUser.role, currentUser.code, currentUser.name),
    [currentUser.role, currentUser.code, currentUser.name]
  );

  const canExportFundFiles = canExportFunds ?? userShiftPerms.canExportShiftCloseFunds;
  const canEditPast = canEditPastMonths ?? userShiftPerms.canEditPastShiftCloseMonths;
  const canManageSheetSyncConfig =
    canManageSheetSync ?? userShiftPerms.canManageShiftCloseSheetSync;
  // Admin, Võ Hồng Thu và Lâm Đạo Thắng được quyền sửa trực tiếp tại mục Thông tin đầy đủ
  const canEditFullReport = canEditPast;

  const actor = useMemo(
    () => ({ code: currentUser.code, name: currentUser.name }),
    [currentUser.code, currentUser.name]
  );

  const [currentMonthId, setCurrentMonthId] = useState<string>(() => {
    const nowM = getCurrentMonthIdVN();
    return isAllowedShiftCloseMonthId(nowM) ? nowM : MIN_SHIFT_CLOSE_MONTH_ID;
  });
  const [mobileReportSection, setMobileReportSection] = useState<MobileReportSection>('summary');
  const [mobileSummarySubView, setMobileSummarySubView] = useState<MobileSummarySubView>('bc');
  const [mobileHistorySubView, setMobileHistorySubView] =
    useState<MobileHistorySubView>('submitted');
  const [expandedMobileReportDays, setExpandedMobileReportDays] = useState<Record<number, boolean>>(
    {}
  );
  const [monthId, setMonthId] = useState<string>(() => {
    const nowM = getCurrentMonthIdVN();
    return isAllowedShiftCloseMonthId(nowM) ? nowM : MIN_SHIFT_CLOSE_MONTH_ID;
  });
  const [availableMonths, setAvailableMonths] = useState<string[]>(() =>
    readCachedShiftCloseMonthsIndex()
  );
  const [monthData, setMonthData] = useState<ShiftCloseMonthData>(() => {
    const nowM = getCurrentMonthIdVN();
    const initialMonth = isAllowedShiftCloseMonthId(nowM) ? nowM : MIN_SHIFT_CLOSE_MONTH_ID;
    return (
      readCachedShiftCloseMonth(initialMonth, { code: currentUser.code, name: currentUser.name }) ||
      createEmptyShiftCloseMonth(initialMonth, { code: currentUser.code, name: currentUser.name })
    );
  });
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncingSheet, setIsSyncingSheet] = useState(false);
  const [sheetSyncError, setSheetSyncError] = useState<string | null>(null);
  const [lastSheetSyncedAtIso, setLastSheetSyncedAtIso] = useState<string | null>(null);
  const [isSheetLinkOpen, setIsSheetLinkOpen] = useState(false);
  const [sheetUrlDraft, setSheetUrlDraft] = useState<string>(() => {
    const nowM = getCurrentMonthIdVN();
    const initialMonth = isAllowedShiftCloseMonthId(nowM) ? nowM : MIN_SHIFT_CLOSE_MONTH_ID;
    const cached = readCachedShiftCloseMonth(initialMonth, {
      code: currentUser.code,
      name: currentUser.name,
    });
    return getEffectiveShiftCloseSheetUrl(initialMonth, cached?.googleSheetUrl);
  });
  const [isSavingSheetConfig, setIsSavingSheetConfig] = useState(false);
  const [isExportingImage, setIsExportingImage] = useState(false);
  const [isExportingSoQuy, setIsExportingSoQuy] = useState(false);
  const [isExportingTiepQuy, setIsExportingTiepQuy] = useState(false);
  const [showOnlyActiveDays, setShowOnlyActiveDays] = useState(true);
  const [highlightedDay, setHighlightedDay, highlightPulse, triggerDayHighlight] =
    useTimedHighlightState();
  const lastHandledFocusTokenRef = useRef<number>(0);

  useNotificationRowHighlight(
    highlightedDay ? `shift-day:${highlightedDay}` : null,
    highlightPulse,
    () => setHighlightedDay(null)
  );

  useEffect(() => {
    if (!focusRequest || focusRequest.module !== 'shift_close') return;
    if (lastHandledFocusTokenRef.current === focusRequest.token) return;
    lastHandledFocusTokenRef.current = focusRequest.token;
    const { monthId: targetMonth, dateIso } = focusRequest.target;
    if (targetMonth && isAllowedShiftCloseMonthId(targetMonth) && targetMonth !== monthId) {
      setMonthId(targetMonth);
    }
    setMobileReportSection('days');

    let dayNum = 0;
    if (dateIso && /^\d{4}-\d{2}-\d{2}$/.test(dateIso)) {
      dayNum = Number(dateIso.slice(8, 10));
    }
    if (dayNum >= 1 && dayNum <= 31) {
      setShowOnlyActiveDays(false);
      setExpandedMobileReportDays((prev) => ({ ...prev, [dayNum]: true }));
      triggerDayHighlight(String(dayNum));
    }
  }, [focusRequest, monthId, triggerDayHighlight]);

  // Direct Edit Mode inside "Thông tin đầy đủ" — exclusively for Admin, Võ Hồng Thu, Lâm Đạo Thắng
  const [isReportEditing, setIsReportEditing] = useState(false);
  const [reportDraft, setReportDraft] = useState<ShiftCloseMonthData | null>(null);
  const [reportEditingDay, setReportEditingDay] = useState<number | null>(null);
  const [reportAddingExpenseKind, setReportAddingExpenseKind] = useState<ExpenseTab | null>(null);
  const [reportNewExpense, setReportNewExpense] = useState({ day: '', content: '', amount: '' });
  const [reportEditingExpense, setReportEditingExpense] = useState<{
    kind: ExpenseTab;
    id: string;
    day: string;
    content: string;
    amount: string;
  } | null>(null);
  const [reportAddingCash, setReportAddingCash] = useState(false);
  const [reportNewCash, setReportNewCash] = useState({ label: '', expression: '' });
  const [reportEditingCash, setReportEditingCash] = useState<{
    id: string;
    label: string;
    expression: string;
  } | null>(null);
  const [reportAddingAdj, setReportAddingAdj] = useState(false);
  const [reportNewAdj, setReportNewAdj] = useState({ label: '', expression: '' });
  const [reportEditingAdj, setReportEditingAdj] = useState<{
    id: string;
    label: string;
    expression: string;
  } | null>(null);

  const isSheetSyncLocked = Boolean(monthData.googleSheetSyncLocked);
  const effectiveSheetUrl = useMemo(
    () => getEffectiveShiftCloseSheetUrl(monthId, monthData.googleSheetUrl),
    [monthId, monthData.googleSheetUrl]
  );

  const monthDataRef = useRef(monthData);
  useEffect(() => {
    monthDataRef.current = monthData;
  }, [monthData]);

  const isReportEditingRef = useRef(isReportEditing);
  useEffect(() => {
    isReportEditingRef.current = isReportEditing;
  }, [isReportEditing]);

  const isSheetSyncLockedRef = useRef(isSheetSyncLocked);
  useEffect(() => {
    isSheetSyncLockedRef.current = isSheetSyncLocked;
  }, [isSheetSyncLocked]);

  const effectiveSheetUrlRef = useRef(effectiveSheetUrl);
  useEffect(() => {
    effectiveSheetUrlRef.current = effectiveSheetUrl;
  }, [effectiveSheetUrl]);

  const isSheetLinkOpenRef = useRef(isSheetLinkOpen);
  useEffect(() => {
    isSheetLinkOpenRef.current = isSheetLinkOpen;
  }, [isSheetLinkOpen]);

  useEffect(() => {
    if (!isSheetLinkOpen) {
      setSheetUrlDraft(effectiveSheetUrl);
    }
  }, [effectiveSheetUrl, isSheetLinkOpen]);

  const cloudSnapshotRef = useRef<ShiftCloseMonthData | null>(null);
  const syncedSheetMonthRef = useRef<string | null>(null);
  const lastSyncedSheetUrlRef = useRef<string>('');
  const hasReceivedInitialCloudRef = useRef(false);
  const prevCloudLockedRef = useRef<boolean | null>(null);
  const syncRequestIdRef = useRef(0);
  const isSyncInFlightRef = useRef(false);
  const lastSheetFetchTsRef = useRef(0);

  // Track VN calendar month rollover live
  useEffect(() => {
    const syncCurrentMonth = () => {
      const nowM = getCurrentMonthIdVN();
      const safeNow = isAllowedShiftCloseMonthId(nowM) ? nowM : MIN_SHIFT_CLOSE_MONTH_ID;
      setCurrentMonthId((prev) => (prev === safeNow ? prev : safeNow));
    };
    const timer = window.setInterval(syncCurrentMonth, 60000);
    window.addEventListener('focus', syncCurrentMonth);
    document.addEventListener('visibilitychange', syncCurrentMonth);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', syncCurrentMonth);
      document.removeEventListener('visibilitychange', syncCurrentMonth);
    };
  }, []);

  const isPastMonth = monthId < currentMonthId;

  const monthOptions = useMemo(
    () => listShiftCloseMonthsFromFloor(currentMonthId, [monthId, ...availableMonths]),
    [currentMonthId, monthId, availableMonths]
  );

  const prevMonthId = useMemo(() => shiftMonthId(monthId, -1), [monthId]);
  const nextMonthId = useMemo(() => shiftMonthId(monthId, 1), [monthId]);
  const canGoPrevMonth = prevMonthId >= MIN_SHIFT_CLOSE_MONTH_ID;
  const canGoNextMonth = nextMonthId <= currentMonthId;

  const handleSelectMonth = (targetMonth: string) => {
    if (!isAllowedShiftCloseMonthId(targetMonth) || targetMonth > currentMonthId) return;
    setMonthId(targetMonth);
  };

  // Subscribe to available months index (filtered >= 2026-12)
  useEffect(() => {
    const unsub = subscribeShiftCloseIndex((months) => {
      setAvailableMonths((prev) =>
        listShiftCloseMonthsFromFloor(currentMonthId, [...months, ...prev, monthId])
      );
    });
    return () => unsub();
  }, [monthId, currentMonthId]);

  const resetReportEditUi = useCallback(() => {
    setIsReportEditing(false);
    setReportDraft(null);
    setReportEditingDay(null);
    setReportAddingExpenseKind(null);
    setReportEditingExpense(null);
    setReportAddingCash(false);
    setReportEditingCash(null);
    setReportAddingAdj(false);
    setReportEditingAdj(null);
  }, []);

  const syncFromGoogleSheet = useCallback(
    async (options?: {
      forceRefresh?: boolean;
      silent?: boolean;
      background?: boolean;
      overrideUrl?: string;
      ignoreLockCheck?: boolean;
    }) => {
      if (!options?.ignoreLockCheck && isSheetSyncLockedRef.current) {
        if (!options?.silent) {
          onNotify('error', 'Đồng bộ Google Sheet đang bị khóa. Mở khóa để đồng bộ lại.');
        }
        return;
      }

      if (options?.background && isSyncInFlightRef.current) {
        return;
      }

      const targetUrl =
        options?.overrideUrl !== undefined
          ? sanitizeShiftCloseGoogleSheetUrl(options.overrideUrl)
          : getEffectiveShiftCloseSheetUrl(
              monthId,
              (cloudSnapshotRef.current || monthDataRef.current).googleSheetUrl
            );

      if (!targetUrl) {
        if (!options?.silent) {
          setIsSheetLinkOpen(true);
          onNotify(
            'error',
            `Tháng ${formatMonthLabelVN(monthId)} chưa có link Google Sheet hợp lệ. Vui lòng nhập link Sheet.`
          );
        }
        return;
      }

      const reqId = ++syncRequestIdRef.current;
      const targetMonth = monthId;
      isSyncInFlightRef.current = true;
      if (!options?.background) {
        setIsSyncingSheet(true);
        setSheetSyncError(null);
      }
      try {
        const baseForMerge = cloudSnapshotRef.current || monthDataRef.current;
        const result = await fetchShiftCloseFromGoogleSheet(targetMonth, actor, {
          forceRefresh: options?.forceRefresh,
          preserveDailySlipsFrom: {
            ...baseForMerge,
            googleSheetUrl: targetUrl,
            googleSheetSyncLocked: false,
          },
          urlOrId: targetUrl,
        });
        if (syncRequestIdRef.current !== reqId) return;
        if (!options?.ignoreLockCheck && isSheetSyncLockedRef.current) return;

        syncedSheetMonthRef.current = targetMonth;
        lastSyncedSheetUrlRef.current = targetUrl;
        lastSheetFetchTsRef.current = Date.now();
        setLastSheetSyncedAtIso(result.fetchedAtIso);
        setSheetSyncError(null);
        if (!isReportEditingRef.current) {
          setMonthData(result.monthData);
        }
        if (!options?.silent) {
          onNotify('success', 'Đã đồng bộ dữ liệu Kết ca mới nhất từ Google Sheet.');
        }
      } catch (err) {
        if (syncRequestIdRef.current !== reqId) return;
        if (!options?.background) {
          const msg =
            err instanceof Error
              ? err.message
              : 'Không thể tải dữ liệu Kết ca từ Google Sheet. Vui lòng thử lại.';
          setSheetSyncError(msg);
          if (!options?.silent) {
            onNotify('error', msg);
          }
        }
      } finally {
        if (syncRequestIdRef.current === reqId) {
          isSyncInFlightRef.current = false;
          if (!options?.background) {
            setIsSyncingSheet(false);
          }
        }
      }
    },
    [monthId, actor, onNotify]
  );

  // Hydrate immediately from cache + subscribe to Firestore first (respects per-month Sheet URL & lock state across devices)
  useEffect(() => {
    resetReportEditUi();
    setIsSheetLinkOpen(false);
    cloudSnapshotRef.current = null;
    syncedSheetMonthRef.current = null;
    lastSyncedSheetUrlRef.current = '';
    hasReceivedInitialCloudRef.current = false;
    prevCloudLockedRef.current = null;
    ++syncRequestIdRef.current;
    isSyncInFlightRef.current = false;
    setIsSyncingSheet(false);
    setSheetSyncError(null);

    const cached = readCachedShiftCloseMonth(monthId, actor);
    const next = cached || createEmptyShiftCloseMonth(monthId, actor);
    const cachedUrl = getEffectiveShiftCloseSheetUrl(monthId, next.googleSheetUrl);
    const cachedLocked = Boolean(next.googleSheetSyncLocked);

    isSheetSyncLockedRef.current = cachedLocked;
    effectiveSheetUrlRef.current = cachedUrl;
    setMonthData(next);
    setSheetUrlDraft(cachedUrl);
    if (next.savedReport?.savedByCode === 'SHEET') {
      setLastSheetSyncedAtIso(next.savedReport.savedAtIso || next.updatedAtIso || null);
    } else {
      setLastSheetSyncedAtIso(null);
    }

    const unsub = subscribeShiftCloseMonth(
      monthId,
      (cloudData) => {
        cloudSnapshotRef.current = cloudData;
        const isFirst = !hasReceivedInitialCloudRef.current;
        hasReceivedInitialCloudRef.current = true;

        const cloudLocked = Boolean(cloudData?.googleSheetSyncLocked);
        const cloudUrl = getEffectiveShiftCloseSheetUrl(monthId, cloudData?.googleSheetUrl);
        const wasLocked = prevCloudLockedRef.current;
        prevCloudLockedRef.current = cloudLocked;
        isSheetSyncLockedRef.current = cloudLocked;
        effectiveSheetUrlRef.current = cloudUrl;

        if (!isSheetLinkOpenRef.current) {
          setSheetUrlDraft(cloudUrl);
        }

        if (cloudLocked) {
          // Sync is locked for this month: cancel any in-flight fetch and show the frozen snapshot
          ++syncRequestIdRef.current;
          isSyncInFlightRef.current = false;
          setIsSyncingSheet(false);
          setSheetSyncError(null);
          if (!isReportEditingRef.current && cloudData) {
            setMonthData(cloudData);
          }
          return;
        }

        if (isFirst) {
          if (!isReportEditingRef.current && cloudData) {
            setMonthData(cloudData);
          }
          if (cloudUrl) {
            void syncFromGoogleSheet({
              forceRefresh: false,
              silent: true,
              overrideUrl: cloudUrl,
              ignoreLockCheck: true,
            });
          }
          return;
        }

        const unlockedFromRemote = wasLocked === true;
        const urlChangedFromRemote = cloudUrl !== lastSyncedSheetUrlRef.current;

        if (unlockedFromRemote || urlChangedFromRemote) {
          if (cloudUrl) {
            if (!isReportEditingRef.current && cloudData) {
              setMonthData((prev) => mergeDailySlipsIntoMonth(prev, cloudData));
            }
            void syncFromGoogleSheet({
              forceRefresh: true,
              silent: true,
              overrideUrl: cloudUrl,
              ignoreLockCheck: true,
            });
          } else {
            ++syncRequestIdRef.current;
            isSyncInFlightRef.current = false;
            setIsSyncingSheet(false);
            setSheetSyncError(null);
            lastSyncedSheetUrlRef.current = '';
            if (!isReportEditingRef.current && cloudData) {
              setMonthData(cloudData);
            }
          }
          return;
        }

        if (!isReportEditingRef.current && cloudData) {
          setMonthData((prev) => {
            if (
              syncedSheetMonthRef.current === monthId ||
              prev.savedReport?.savedByCode === 'SHEET'
            ) {
              return mergeDailySlipsIntoMonth(prev, cloudData);
            }
            return cloudData;
          });
        }
      },
      () => {
        if (hasReceivedInitialCloudRef.current) return;
        hasReceivedInitialCloudRef.current = true;
        if (!cachedLocked && cachedUrl) {
          void syncFromGoogleSheet({
            forceRefresh: false,
            silent: true,
            overrideUrl: cachedUrl,
          });
        }
      }
    );

    return () => {
      unsub();
    };
  }, [monthId, actor, resetReportEditUi, syncFromGoogleSheet]);

  // Continuous background Google Sheet sync every 15s + instant refresh on focus / tab return / reconnect (paused when locked or editing)
  useEffect(() => {
    const CONTINUOUS_SYNC_INTERVAL_MS = 15 * 1000;
    const FOCUS_REFRESH_THROTTLE_MS = 5 * 1000;

    const canBackgroundSync = () => {
      if (document.visibilityState === 'hidden') return false;
      if (isReportEditingRef.current) return false;
      if (isSheetSyncLockedRef.current) return false;
      if (!effectiveSheetUrlRef.current) return false;
      if (!hasReceivedInitialCloudRef.current) return false;
      if (isSyncInFlightRef.current) return false;
      return true;
    };

    const runIntervalSync = () => {
      if (!canBackgroundSync()) return;
      void syncFromGoogleSheet({ forceRefresh: false, silent: true, background: true });
    };

    const runQuickRefresh = () => {
      if (!canBackgroundSync()) return;
      if (Date.now() - lastSheetFetchTsRef.current < FOCUS_REFRESH_THROTTLE_MS) return;
      void syncFromGoogleSheet({ forceRefresh: false, silent: true, background: true });
    };

    const timer = window.setInterval(runIntervalSync, CONTINUOUS_SYNC_INTERVAL_MS);
    window.addEventListener('focus', runQuickRefresh);
    window.addEventListener('online', runQuickRefresh);
    document.addEventListener('visibilitychange', runQuickRefresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', runQuickRefresh);
      window.removeEventListener('online', runQuickRefresh);
      document.removeEventListener('visibilitychange', runQuickRefresh);
    };
  }, [syncFromGoogleSheet]);

  const handleToggleSheetSyncLock = async () => {
    if (!canManageSheetSyncConfig || isSavingSheetConfig || isReportEditing) return;
    const nextLocked = !isSheetSyncLocked;
    setIsSavingSheetConfig(true);
    try {
      const nowIso = new Date().toISOString();
      if (nextLocked) {
        // Cancel any in-flight Google Sheet sync immediately when locking
        ++syncRequestIdRef.current;
        isSyncInFlightRef.current = false;
        setIsSyncingSheet(false);
        setSheetSyncError(null);
      }

      const currentSnapshot = monthDataRef.current;
      const persistedUrl = getEffectiveShiftCloseSheetUrl(monthId, currentSnapshot.googleSheetUrl);
      const nextMonthData: ShiftCloseMonthData = {
        ...currentSnapshot,
        googleSheetUrl:
          currentSnapshot.googleSheetUrl !== undefined
            ? currentSnapshot.googleSheetUrl
            : persistedUrl,
        googleSheetSyncLocked: nextLocked,
        googleSheetSyncLockedAtIso: nextLocked ? nowIso : undefined,
        googleSheetSyncLockedBy: nextLocked ? actor.name || actor.code : undefined,
      };

      // Update refs prior to cloud write so our own Firestore echo doesn't trigger a duplicate fetch
      prevCloudLockedRef.current = nextLocked;
      isSheetSyncLockedRef.current = nextLocked;
      if (!nextLocked && persistedUrl) {
        lastSyncedSheetUrlRef.current = persistedUrl;
      }

      const saved = await saveShiftCloseMonthToCloud(
        nextMonthData,
        actor,
        nextLocked
          ? `Khóa đồng bộ Google Sheet Kết ca ${formatMonthLabelVN(monthId)}`
          : `Mở khóa đồng bộ Google Sheet Kết ca ${formatMonthLabelVN(monthId)}`
      );
      cloudSnapshotRef.current = saved;
      setMonthData(saved);

      if (nextLocked) {
        onNotify(
          'success',
          `Đã khóa đồng bộ Google Sheet (${formatMonthLabelVN(monthId)}). Dữ liệu hiện tại được giữ nguyên.`
        );
      } else {
        const targetUrl = getEffectiveShiftCloseSheetUrl(monthId, saved.googleSheetUrl);
        if (targetUrl) {
          await syncFromGoogleSheet({
            forceRefresh: true,
            silent: false,
            overrideUrl: targetUrl,
            ignoreLockCheck: true,
          });
        } else {
          setIsSheetLinkOpen(true);
          onNotify(
            'success',
            `Đã mở khóa đồng bộ (${formatMonthLabelVN(monthId)}). Vui lòng nhập link Google Sheet để đồng bộ.`
          );
        }
      }
    } catch (err) {
      prevCloudLockedRef.current = isSheetSyncLocked;
      isSheetSyncLockedRef.current = isSheetSyncLocked;
      onNotify(
        'error',
        formatCloudSyncError(err, 'Không thể cập nhật trạng thái khóa đồng bộ Google Sheet.')
      );
    } finally {
      setIsSavingSheetConfig(false);
    }
  };

  const handleSaveSheetUrl = async (e?: React.FormEvent, explicitValue?: string) => {
    if (e) e.preventDefault();
    if (!canManageSheetSyncConfig || isSavingSheetConfig || isReportEditing) return;

    const rawInput = (explicitValue !== undefined ? explicitValue : sheetUrlDraft).trim();
    const sanitized = rawInput ? sanitizeShiftCloseGoogleSheetUrl(rawInput) : '';
    if (rawInput && !sanitized) {
      onNotify(
        'error',
        'Link Google Sheet không hợp lệ. Vui lòng dán link dạng https://docs.google.com/spreadsheets/d/...'
      );
      return;
    }

    setIsSavingSheetConfig(true);
    try {
      const currentSnapshot = monthDataRef.current;
      const nextMonthData: ShiftCloseMonthData = {
        ...currentSnapshot,
        googleSheetUrl: sanitized,
      };

      effectiveSheetUrlRef.current = sanitized;
      lastSyncedSheetUrlRef.current = sanitized;

      const saved = await saveShiftCloseMonthToCloud(
        nextMonthData,
        actor,
        sanitized
          ? `Cập nhật link Google Sheet Kết ca ${formatMonthLabelVN(monthId)}`
          : `Gỡ link Google Sheet Kết ca ${formatMonthLabelVN(monthId)}`
      );
      cloudSnapshotRef.current = saved;
      setMonthData(saved);
      setSheetUrlDraft(sanitized);

      if (!sanitized) {
        ++syncRequestIdRef.current;
        isSyncInFlightRef.current = false;
        setIsSyncingSheet(false);
        setSheetSyncError(null);
        setIsSheetLinkOpen(false);
        onNotify('success', `Đã gỡ link Google Sheet cho ${formatMonthLabelVN(monthId)}.`);
        return;
      }

      setIsSheetLinkOpen(false);
      if (isSheetSyncLockedRef.current) {
        onNotify(
          'success',
          `Đã lưu link Google Sheet cho ${formatMonthLabelVN(monthId)} (đang khóa đồng bộ — mở khóa để đồng bộ dữ liệu mới).`
        );
      } else {
        await syncFromGoogleSheet({
          forceRefresh: true,
          silent: false,
          overrideUrl: sanitized,
          ignoreLockCheck: true,
        });
      }
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể lưu link Google Sheet cho tháng này.'));
    } finally {
      setIsSavingSheetConfig(false);
    }
  };

  // "Thông tin đầy đủ" computation (from Google Sheet for current month, or saved snapshot for archived months)
  const savedReportMonthData = useMemo(
    () => buildMonthDataFromReportSnapshot(monthData),
    [monthData]
  );
  const activeReportData = isReportEditing && reportDraft ? reportDraft : savedReportMonthData;
  const reportComputed = useMemo(
    () => computeShiftCloseSummary(activeReportData),
    [activeReportData]
  );
  const hasSavedReportData = Boolean(monthData.savedReport);

  const reportActiveDaysList = useMemo(
    () => reportComputed.daily.filter((d) => d.hasAnyValue).map((d) => d.day),
    [reportComputed.daily]
  );

  const reportPendingSubmissionDays = useMemo(
    () => reportComputed.daily.filter((d) => d.isPendingSubmission),
    [reportComputed.daily]
  );

  const reportSubmittedHistoryDays = useMemo(
    () =>
      reportComputed.daily.filter(
        (d) => d.submitted && (d.submittedAmount || d.pendingAmount) > 0
      ),
    [reportComputed.daily]
  );

  // ==================== DIRECT EDIT (ADMIN, VÕ HỒNG THU, LÂM ĐẠO THẮNG) ====================
  const handleStartReportEdit = () => {
    if (!canEditFullReport) return;
    const base = buildMonthDataFromReportSnapshot(monthData);
    setReportDraft(base);
    setIsReportEditing(true);
    setReportEditingDay(null);
    setReportAddingExpenseKind(null);
    setReportEditingExpense(null);
    setReportAddingCash(false);
    setReportEditingCash(null);
    setReportAddingAdj(false);
    setReportEditingAdj(null);
  };

  const handleCancelReportEdit = () => {
    resetReportEditUi();
  };

  const updateReportDraft = (updater: (prev: ShiftCloseMonthData) => ShiftCloseMonthData) => {
    setReportDraft((prev) => (prev ? updater(prev) : prev));
  };

  const updateReportDailyField = <K extends keyof ShiftCloseDailyEntry>(
    day: number,
    field: K,
    value: ShiftCloseDailyEntry[K]
  ) => {
    updateReportDraft((prev) => ({
      ...prev,
      dailyEntries: prev.dailyEntries.map((row) =>
        row.day === day ? { ...row, [field]: value } : row
      ),
    }));
  };

  const handleReportClearDay = (day: number) => {
    updateReportDraft((prev) => ({
      ...prev,
      dailyEntries: prev.dailyEntries.map((row) =>
        row.day === day ? createEmptyDailyEntry(day) : row
      ),
      cashCounts: prev.cashCounts.filter((c) => c.linkedSubmittedDay !== day),
    }));
  };

  const handleReportMarkDaySubmitted = (day: number, amount: number) => {
    if (!isReportEditing || amount <= 0) return;
    const nowIso = new Date().toISOString();
    const todayVN = getTodayVN();
    updateReportDraft((prev) => {
      const nextEntries = prev.dailyEntries.map((row) =>
        row.day === day
          ? {
              ...row,
              submitted: true,
              unsubmitted: false,
              submittedDate: todayVN,
              submittedAtIso: nowIso,
              submittedAmount: amount,
            }
          : row
      );
      const filteredCash = prev.cashCounts.filter((c) => c.linkedSubmittedDay !== day);
      const deductionItem: ShiftCloseCashCountItem = {
        id: makeLocalId(`sub_d${day}`),
        label: `Đã nộp tiền hàng ngày ${day}`,
        expression: `-${amount}`,
        amount: -amount,
        linkedSubmittedDay: day,
      };
      return {
        ...prev,
        unsubmittedMode: 'auto',
        dailyEntries: nextEntries,
        cashCounts: [...filteredCash, deductionItem],
      };
    });
  };

  const handleReportUndoDaySubmitted = (day: number) => {
    if (!isReportEditing) return;
    updateReportDraft((prev) => ({
      ...prev,
      dailyEntries: prev.dailyEntries.map((row) =>
        row.day === day
          ? {
              ...row,
              submitted: false,
              submittedDate: undefined,
              submittedAtIso: undefined,
              submittedAmount: undefined,
            }
          : row
      ),
      cashCounts: prev.cashCounts.filter((c) => c.linkedSubmittedDay !== day),
    }));
  };

  const handleSaveReportEdit = async () => {
    if (!canEditFullReport || !reportDraft || isSaving) return;
    setIsSaving(true);
    try {
      const nextMonthData = applyAuthorizedReportEditToMonth(monthData, reportDraft, actor);
      const editedComputed = computeShiftCloseSummary(reportDraft);
      const saved = await saveShiftCloseMonthToCloud(
        nextMonthData,
        actor,
        `Chỉnh sửa Thông tin đầy đủ T${String(monthData.month).padStart(2, '0')}/${monthData.year} · Tồn cuối kỳ: ${formatShiftAmount(editedComputed.tonCuoiKy)}`
      );
      cloudSnapshotRef.current = saved;
      setMonthData(saved);
      resetReportEditUi();
      onNotify(
        'success',
        `Đã lưu chỉnh sửa Thông tin đầy đủ tháng ${String(saved.month).padStart(2, '0')}/${saved.year}.`
      );
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể lưu chỉnh sửa Thông tin đầy đủ.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveDailySlip = async (
    day: number,
    nextSlip: ShiftCloseDailySlipData | undefined
  ) => {
    const safeDay = Math.min(31, Math.max(1, Math.trunc(day)));
    const dateIso = `${monthData.year}-${String(monthData.month).padStart(2, '0')}-${String(
      safeDay
    ).padStart(2, '0')}`;
    const todayVN = getTodayVN();
    if (dateIso < todayVN && !canEditFullReport) {
      onNotify('error', 'Bạn chưa được cấp quyền sửa khung thông tin của ngày cũ.');
      return;
    }

    setIsSaving(true);
    try {
      const nextMonthData = applyDailySlipUpdateToMonth(monthData, safeDay, nextSlip, actor);
      const dayLabel = `${String(safeDay).padStart(2, '0')}/${String(monthData.month).padStart(2, '0')}`;
      const saved = await saveShiftCloseMonthToCloud(
        nextMonthData,
        actor,
        `Cập nhật khung thông tin kết ca ngày ${dayLabel}/${monthData.year}`
      );
      cloudSnapshotRef.current = saved;
      setMonthData(saved);
      if (isReportEditing && reportDraft) {
        setReportDraft((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            dailyEntries: prev.dailyEntries.map((row) =>
              row.day === safeDay
                ? {
                    ...row,
                    ...(nextSlip ? { dailySlip: nextSlip } : { dailySlip: undefined }),
                  }
                : row
            ),
          };
        });
      }
      onNotify('success', `Đã lưu khung thông tin ngày ${dayLabel}/${saved.year}.`);
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể lưu khung thông tin ngày này.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportReportImage = async () => {
    if (isExportingImage) return;
    setIsExportingImage(true);
    try {
      const fileName = await exportShiftCloseReportImage(
        activeReportData,
        reportComputed,
        currentUser.name
      );
      onNotify('success', `Đã xuất hình ảnh báo cáo "${fileName}".`);
    } catch {
      onNotify('error', 'Không thể xuất hình ảnh báo cáo.');
    } finally {
      setIsExportingImage(false);
    }
  };

  const handleExportSoQuy = async () => {
    if (!canExportFundFiles || isExportingSoQuy) return;
    setIsExportingSoQuy(true);
    try {
      const fileName = await exportSoQuyFormExcel(activeReportData, reportComputed);
      onNotify('success', `Đã xuất file Sổ quỹ "${fileName}".`);
    } catch {
      onNotify('error', 'Không thể xuất file Sổ quỹ.');
    } finally {
      setIsExportingSoQuy(false);
    }
  };

  const handleExportTiepQuy = async () => {
    if (!canExportFundFiles || isExportingTiepQuy) return;
    setIsExportingTiepQuy(true);
    try {
      const fileName = await exportTiepQuyFormExcel(activeReportData, reportComputed);
      onNotify('success', `Đã xuất file Sổ tiếp quỹ "${fileName}".`);
    } catch {
      onNotify('error', 'Không thể xuất file Sổ tiếp quỹ.');
    } finally {
      setIsExportingTiepQuy(false);
    }
  };

  // ==================== DISPLAY COMPUTED HELPERS ====================
  const reportDisplayedDailyRows = useMemo(() => {
    if (!showOnlyActiveDays) return reportComputed.daily;
    return reportComputed.daily.filter((d) => d.hasAnyValue);
  }, [reportComputed.daily, showOnlyActiveDays]);

  const reportIsSoQuyMatched = Math.abs(reportComputed.chenhLechSoQuy) < 0.001;
  const reportIsBcMatched = Math.abs(reportComputed.bcChenhLech) < 0.001;

  const reportDiffSoQuyTone = reportIsSoQuyMatched
    ? 'text-[#047857]'
    : reportComputed.chenhLechSoQuy > 0
    ? 'text-[#1d4ed8]'
    : 'text-[#be123c]';

  const reportDiffBcTone = reportIsBcMatched ? 'text-[#047857]' : 'text-[#b45309]';

  const lastSyncTimeLabel = lastSheetSyncedAtIso ? formatTimeHHMM(lastSheetSyncedAtIso) : '';

  return (
    <div className="space-y-3 pb-4">
      {/* Top Navigation Bar (Compact 2-row on Mobile, Single-row on Desktop) */}
      <div className="rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-2 sm:p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <div className="flex items-center justify-between gap-1.5 min-w-0">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-wrap">
            <div className="min-h-[34px] sm:min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[#eff6ff] border border-[#bfdbfe] px-2.5 sm:px-3.5 text-[12.5px] sm:text-[13.5px] font-extrabold text-[#1d4ed8] whitespace-nowrap">
              <FileSpreadsheet className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span>Thông tin đầy đủ</span>
            </div>

            {canManageSheetSyncConfig && (
              <button
                type="button"
                onClick={() => void handleToggleSheetSyncLock()}
                disabled={isSavingSheetConfig || isReportEditing}
                title={
                  isSheetSyncLocked
                    ? 'Đang khóa đồng bộ Google Sheet — Bấm để mở khóa và đồng bộ lại'
                    : 'Khóa đồng bộ Google Sheet để giữ nguyên dữ liệu hiện tại'
                }
                className={`h-[34px] sm:h-[38px] inline-flex items-center gap-1 rounded-xl border px-2.5 sm:px-3 text-[11.5px] sm:text-[12.5px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-55 ${
                  isSheetSyncLocked
                    ? 'border-[#f59e0b] bg-[#fffbeb] hover:bg-[#fef3c7] text-[#b45309]'
                    : 'border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[#334155]'
                }`}
              >
                {isSavingSheetConfig ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : isSheetSyncLocked ? (
                  <Lock className="w-3.5 h-3.5 text-[#d97706] shrink-0" />
                ) : (
                  <Unlock className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                )}
                <span className="hidden sm:inline">
                  {isSheetSyncLocked ? 'Mở khóa ĐB' : 'Khóa đồng bộ'}
                </span>
                <span className="sm:hidden">{isSheetSyncLocked ? 'Mở khóa' : 'Khóa ĐB'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void syncFromGoogleSheet({ forceRefresh: true, silent: false })}
              disabled={isSheetSyncLocked || isSyncingSheet || isReportEditing || !effectiveSheetUrl}
              title={
                isSheetSyncLocked
                  ? 'Đang khóa đồng bộ — Mở khóa để đồng bộ lại'
                  : !effectiveSheetUrl
                  ? 'Chưa nhập link Google Sheet cho tháng này'
                  : 'Đồng bộ dữ liệu mới nhất từ Google Sheet'
              }
              className="h-[34px] sm:h-[38px] inline-flex items-center gap-1 rounded-xl border border-[#cbd5e1] bg-[#f8fafc] hover:bg-[#f1f5f9] disabled:opacity-45 disabled:cursor-not-allowed px-2.5 sm:px-3 text-[11.5px] sm:text-[12.5px] font-bold text-[#0f172a] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-[#2563eb] ${isSyncingSheet ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">
                {isSyncingSheet ? 'Đang đồng bộ...' : 'Đồng bộ Sheet'}
              </span>
              <span className="sm:hidden">{isSyncingSheet ? '...' : 'Đồng bộ'}</span>
            </button>

            {canManageSheetSyncConfig && (
              <button
                type="button"
                onClick={() => {
                  setSheetUrlDraft(effectiveSheetUrl);
                  setIsSheetLinkOpen((prev) => !prev);
                }}
                disabled={isReportEditing}
                title={`Nhập hoặc đổi link Google Sheet cho ${formatMonthLabelVN(monthId)}`}
                className={`h-[34px] sm:h-[38px] inline-flex items-center gap-1 rounded-xl border px-2 sm:px-2.5 text-[11.5px] sm:text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${
                  isSheetLinkOpen
                    ? 'border-[#2563eb] bg-[#eff6ff] text-[#1d4ed8]'
                    : !effectiveSheetUrl
                    ? 'border-[#fbbf24] bg-[#fffbeb] text-[#b45309] hover:bg-[#fef3c7]'
                    : 'border-[#e2e8f0] bg-white hover:bg-[#f8fafc] text-[#475569] hover:text-[#1d4ed8]'
                }`}
              >
                <Link2 className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Link Sheet</span>
                <span className="sm:hidden">Link</span>
              </button>
            )}

            {effectiveSheetUrl && (
              <a
                href={effectiveSheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Mở Google Sheet gốc"
                className="h-[34px] sm:h-[38px] inline-flex items-center gap-1 rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f8fafc] px-2 sm:px-2.5 text-[11.5px] sm:text-[12px] font-semibold text-[#475569] hover:text-[#1d4ed8] transition-colors whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Mở Sheet</span>
              </a>
            )}
          </div>

          {/* Mobile quick Edit / Save */}
          {isReportEditing ? (
            <div className="lg:hidden flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => void handleSaveReportEdit()}
                disabled={isSaving}
                className="h-[34px] inline-flex items-center gap-1 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-2.5 text-[12px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap"
              >
                {isSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>{isSaving ? '...' : 'Lưu'}</span>
              </button>
              <button
                type="button"
                onClick={handleCancelReportEdit}
                disabled={isSaving}
                className="h-[34px] inline-flex items-center justify-center rounded-xl border border-[#cbd5e1] bg-white px-2 text-[#475569] cursor-pointer"
                title="Hủy sửa"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : canEditFullReport ? (
            <button
              type="button"
              onClick={handleStartReportEdit}
              className="lg:hidden h-[34px] inline-flex items-center gap-1 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-2.5 text-[12px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Sửa</span>
            </button>
          ) : null}
        </div>

        <div className="flex items-center justify-between lg:justify-end gap-1.5 sm:gap-2">
          <div className="inline-flex items-center rounded-xl border border-[#cbd5e1] bg-[#f8fafc] h-[34px] sm:h-[38px] overflow-hidden shrink-0">
            <button
              type="button"
              disabled={!canGoPrevMonth}
              onClick={() => handleSelectMonth(prevMonthId)}
              title={canGoPrevMonth ? 'Tháng trước' : 'Lưu trữ từ Tháng 12/2026 trở đi'}
              className="h-full px-1.5 sm:px-2 text-[#475569] hover:bg-[#e2e8f0] hover:text-[#0f172a] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="relative flex items-center px-0.5 sm:px-1">
              <Calendar className="w-3.5 h-3.5 text-[#2563eb] mr-1 shrink-0 hidden sm:block" />
              <select
                aria-label="Chọn tháng sổ quỹ"
                value={monthId}
                onChange={(e) => handleSelectMonth(e.target.value)}
                className="bg-transparent text-[12.5px] sm:text-[13px] font-bold text-[#0f172a] pr-0.5 sm:pr-1 outline-none cursor-pointer tabular-nums"
              >
                {monthOptions.map((m) => (
                  <option key={m} value={m}>
                    {formatMonthLabelVN(m)}
                    {m < currentMonthId ? ' (Lưu trữ)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={!canGoNextMonth}
              onClick={() => handleSelectMonth(nextMonthId)}
              title={canGoNextMonth ? 'Tháng sau' : 'Đang ở tháng hiện tại'}
              className="h-full px-1.5 sm:px-2 text-[#475569] hover:bg-[#e2e8f0] hover:text-[#0f172a] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {canExportFundFiles && (
              <>
                <button
                  type="button"
                  onClick={() => void handleExportSoQuy()}
                  disabled={isExportingSoQuy}
                  className="h-[34px] sm:h-[38px] inline-flex items-center gap-1 rounded-xl border border-[#bbf7d0] bg-[#ecfdf5] hover:bg-[#d1fae5] px-2.5 sm:px-3 text-[11.5px] sm:text-[12px] font-bold text-[#047857] transition-colors cursor-pointer whitespace-nowrap"
                  title="Xuất file Excel Sổ quỹ (Chi khác, Chi ship & Tổng hợp quỹ)"
                >
                  {isExportingSoQuy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span className="sm:hidden">Sổ quỹ</span>
                  <span className="hidden sm:inline">Xuất Sổ quỹ</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleExportTiepQuy()}
                  disabled={isExportingTiepQuy}
                  className="h-[34px] sm:h-[38px] inline-flex items-center gap-1 rounded-xl border border-[#fde68a] bg-[#fffbeb] hover:bg-[#fef3c7] px-2.5 sm:px-3 text-[11.5px] sm:text-[12px] font-bold text-[#b45309] transition-colors cursor-pointer whitespace-nowrap"
                  title="Xuất file Excel Sổ tiếp quỹ theo ngày"
                >
                  {isExportingTiepQuy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span className="sm:hidden">Tiếp quỹ</span>
                  <span className="hidden sm:inline">Xuất Tiếp quỹ</span>
                </button>
              </>
            )}

            {isReportEditing ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleSaveReportEdit()}
                  disabled={isSaving}
                  className="hidden lg:inline-flex h-[38px] items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-3.5 text-[12.5px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap"
                >
                  {isSaving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>{isSaving ? 'Đang lưu...' : 'Lưu chỉnh sửa'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleCancelReportEdit}
                  disabled={isSaving}
                  className="hidden lg:inline-flex h-[38px] items-center gap-1 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] px-3 text-[12.5px] font-semibold text-[#475569] transition-all cursor-pointer whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Hủy</span>
                </button>
              </>
            ) : canEditFullReport ? (
              <button
                type="button"
                onClick={handleStartReportEdit}
                className="hidden lg:inline-flex h-[38px] items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-3.5 text-[12.5px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Sửa thông tin</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Per-Month Google Sheet Link Editor Panel */}
      {canManageSheetSyncConfig && isSheetLinkOpen && (
        <form
          onSubmit={(e) => void handleSaveSheetUrl(e)}
          className="rounded-xl sm:rounded-2xl border border-[#bfdbfe] bg-[#f8fafc] p-3 sm:p-3.5 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[12.5px] sm:text-[13px] font-extrabold text-[#1e3a8a]">
              <Link2 className="w-4 h-4 text-[#2563eb] shrink-0" />
              <span>Link Google Sheet · {formatMonthLabelVN(monthId)}</span>
            </div>
            <div className="flex items-center gap-2">
              {isSheetSyncLocked ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#b45309]">
                  <Lock className="w-3 h-3" />
                  Đang khóa đồng bộ
                </span>
              ) : (
                <span className="text-[11px] font-semibold text-[#047857]">
                  Tự động đồng bộ khi lưu link
                </span>
              )}
              <button
                type="button"
                onClick={() => setIsSheetLinkOpen(false)}
                className="p-1 rounded-lg text-[#64748b] hover:bg-[#e2e8f0] hover:text-[#0f172a] cursor-pointer"
                title="Đóng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={sheetUrlDraft}
              onChange={(e) => setSheetUrlDraft(e.target.value)}
              disabled={isSavingSheetConfig}
              placeholder="https://docs.google.com/spreadsheets/d/..."
              className="flex-1 min-w-0 h-9 sm:h-10 rounded-xl border border-[#cbd5e1] bg-white px-3 text-[12.5px] sm:text-[13px] text-[#0f172a] outline-none focus:border-[#2563eb]"
            />
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="submit"
                disabled={isSavingSheetConfig}
                className="flex-1 sm:flex-none h-9 sm:h-10 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-55 px-3.5 text-[12px] sm:text-[12.5px] font-bold text-white transition-colors cursor-pointer whitespace-nowrap"
              >
                {isSavingSheetConfig ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>
                  {isSavingSheetConfig
                    ? 'Đang lưu...'
                    : !isSheetSyncLocked && sheetUrlDraft.trim()
                    ? 'Lưu & Đồng bộ'
                    : 'Lưu link'}
                </span>
              </button>
              {effectiveSheetUrl && (
                <button
                  type="button"
                  disabled={isSavingSheetConfig}
                  onClick={() => void handleSaveSheetUrl(undefined, '')}
                  title="Gỡ link Google Sheet của tháng này"
                  className="h-9 sm:h-10 inline-flex items-center justify-center gap-1 rounded-xl border border-[#fecdd3] bg-white hover:bg-[#fff1f2] disabled:opacity-55 px-2.5 text-[12px] font-semibold text-[#be123c] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Gỡ</span>
                </button>
              )}
            </div>
          </div>

          <p className="text-[11px] sm:text-[11.5px] text-[#64748b] leading-relaxed">
            Mỗi tháng có thể nhập 1 link Google Sheet riêng (bật chia sẻ &ldquo;Bất kỳ ai có đường
            liên kết đều có thể xem&rdquo;).
          </p>
        </form>
      )}

      {/* Missing Google Sheet Link Prompt */}
      {!effectiveSheetUrl && !isSheetLinkOpen && !isSheetSyncLocked && (
        <div className="rounded-xl border border-[#fde68a] bg-[#fffbeb] px-3 py-2 flex items-center justify-between gap-2 text-[#92400e]">
          <div className="flex items-center gap-2 min-w-0">
            <Link2 className="w-4 h-4 shrink-0 text-[#d97706]" />
            <p className="text-[12px] sm:text-[12.5px] font-semibold truncate">
              {formatMonthLabelVN(monthId)} chưa gắn link Google Sheet.
            </p>
          </div>
          {canManageSheetSyncConfig && (
            <button
              type="button"
              onClick={() => {
                setSheetUrlDraft('');
                setIsSheetLinkOpen(true);
              }}
              className="rounded-lg border border-[#f59e0b] bg-white hover:bg-[#fef3c7] px-2.5 py-1 text-[11.5px] font-bold text-[#b45309] cursor-pointer whitespace-nowrap shrink-0"
            >
              Nhập link Sheet
            </button>
          )}
        </div>
      )}

      {/* Sync Locked Banner (visible on Mobile + Desktop) */}
      {isSheetSyncLocked && !isReportEditing && (
        <div className="rounded-xl border border-[#fcd34d] bg-[#fffbeb] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[#92400e]">
          <div className="flex items-center gap-2 min-w-0">
            <Lock className="w-4 h-4 shrink-0 text-[#d97706]" />
            <p className="text-[12px] sm:text-[12.5px] font-bold truncate">
              Đã khóa đồng bộ Google Sheet · {formatMonthLabelVN(monthId)}
              {monthData.googleSheetSyncLockedBy
                ? ` (${monthData.googleSheetSyncLockedBy})`
                : ''}
            </p>
          </div>
          {canManageSheetSyncConfig && (
            <button
              type="button"
              disabled={isSavingSheetConfig}
              onClick={() => void handleToggleSheetSyncLock()}
              className="inline-flex items-center gap-1 rounded-lg border border-[#f59e0b] bg-white hover:bg-[#fef3c7] disabled:opacity-55 px-2.5 py-1 text-[11.5px] font-bold text-[#b45309] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>Mở khóa &amp; đồng bộ lại</span>
            </button>
          )}
        </div>
      )}

      {/* Google Sheet Sync Error Banner */}
      {sheetSyncError && !isSheetSyncLocked && (
        <div className="rounded-xl border border-[#fecdd3] bg-[#fff1f2] px-3 py-2 flex items-center justify-between gap-2 text-[#be123c]">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <p className="text-[12px] sm:text-[12.5px] font-semibold truncate">{sheetSyncError}</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void syncFromGoogleSheet({ forceRefresh: true, silent: false })}
              disabled={isSyncingSheet}
              className="rounded-lg border border-[#fda4af] bg-white hover:bg-[#ffe4e6] px-2.5 py-1 text-[11.5px] font-bold text-[#be123c] cursor-pointer"
            >
              Thử lại
            </button>
            <button
              type="button"
              onClick={() => setSheetSyncError(null)}
              className="p-1 text-[#be123c] hover:bg-[#ffe4e6] rounded-lg cursor-pointer"
              title="Đóng"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ==================== THÔNG TIN ĐẦY ĐỦ ==================== */}
      <div className="space-y-2.5 sm:space-y-3">
        {/* REPORT SOURCE & EDIT CONTROL BANNER (always shown on desktop when not locked, shown on mobile only when actively editing) */}
        <div
          className={`${
            isReportEditing ? 'flex' : isSheetSyncLocked ? 'hidden' : 'hidden lg:flex'
          } rounded-xl sm:rounded-2xl border px-3 py-2 sm:px-4 sm:py-3 flex-wrap items-center justify-between gap-2.5 ${
            isReportEditing
              ? 'border-[#93c5fd] bg-[#eff6ff] text-[#1e3a8a]'
              : 'border-[#e2e8f0] bg-white text-[#0f172a]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center shrink-0 ${
                isReportEditing
                  ? 'bg-[#dbeafe] text-[#1d4ed8]'
                  : effectiveSheetUrl
                  ? 'bg-[#ecfdf5] text-[#047857]'
                  : 'bg-[#f1f5f9] text-[#475569]'
              }`}
            >
              {isReportEditing ? (
                <Unlock className="w-4 h-4" />
              ) : effectiveSheetUrl ? (
                <FileSpreadsheet className="w-4 h-4" />
              ) : (
                <Link2 className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-[12px] sm:text-[13.5px] font-extrabold leading-snug truncate">
                {isReportEditing
                  ? `Đang chỉnh sửa Thông tin đầy đủ (${formatMonthLabelVN(monthId)})`
                  : effectiveSheetUrl
                  ? `Đang đồng bộ liên tục từ Google Sheet · ${formatMonthLabelVN(monthId)}${
                      lastSyncTimeLabel ? ` · Cập nhật ${lastSyncTimeLabel}` : ''
                    }`
                  : isPastMonth && hasSavedReportData
                  ? `Bản lưu chính thức · ${formatMonthLabelVN(monthId)}`
                  : `Chưa có dữ liệu kết ca đã lưu (${formatMonthLabelVN(monthId)})`}
              </p>
            </div>
          </div>
        </div>

          {/* INLINE SUMMARY & FUND EDITOR PANEL (ONLY WHEN MANAGER ENTERS EDIT MODE) */}
          {isReportEditing && reportDraft && (
            <section className="rounded-xl sm:rounded-2xl border border-[#93c5fd] bg-[#eff6ff]/40 p-3.5 sm:p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] sm:text-[14px] font-extrabold text-[#1e3a8a]">
                  Chỉnh sửa chỉ tiêu quỹ & báo cáo cuối ngày
                </h3>
                <span className="text-[11.5px] text-[#475569]">ĐVT: nghìn đồng</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5">
                <NumberInputField
                  label="Tồn đầu kỳ"
                  value={reportDraft.tonDauKy}
                  onChange={(v) => updateReportDraft((p) => ({ ...p, tonDauKy: v }))}
                />
                <NumberInputField
                  label="Thu khác"
                  value={reportDraft.thuKhac}
                  onChange={(v) => updateReportDraft((p) => ({ ...p, thuKhac: v }))}
                />
                <NumberInputField
                  label="CK cá nhân"
                  value={reportDraft.ckCaNhan}
                  onChange={(v) => updateReportDraft((p) => ({ ...p, ckCaNhan: v }))}
                />
                <NumberInputField
                  label="Phần mềm"
                  value={reportDraft.phanMem}
                  onChange={(v) => updateReportDraft((p) => ({ ...p, phanMem: v }))}
                />
                <NumberInputField
                  label="Tiền lệch"
                  value={reportDraft.tienLech || 0}
                  onChange={(v) => updateReportDraft((p) => ({ ...p, tienLech: v }))}
                />
                <label className="block min-w-0">
                  <span className="block text-[11px] sm:text-[12px] font-semibold text-[#334155] mb-0.5 sm:mb-1">
                    Lý do lệch
                  </span>
                  <input
                    type="text"
                    value={reportDraft.lyDoLech || ''}
                    onChange={(e) =>
                      updateReportDraft((p) => ({ ...p, lyDoLech: e.target.value.slice(0, 300) }))
                    }
                    placeholder="Nhập lý do lệch..."
                    className="w-full h-9 sm:h-10 rounded-lg border border-[#cbd5e1] bg-white px-2.5 text-[13px] outline-none focus:border-[#2563eb]"
                  />
                </label>
                <label className="block min-w-0">
                  <span className="block text-[11px] sm:text-[12px] font-semibold text-[#334155] mb-0.5 sm:mb-1">
                    Ngày báo cáo
                  </span>
                  <input
                    type="date"
                    value={reportDraft.reportDate}
                    onChange={(e) =>
                      updateReportDraft((p) => ({ ...p, reportDate: e.target.value }))
                    }
                    className="w-full h-9 sm:h-10 rounded-lg border border-[#cbd5e1] bg-white px-2.5 text-[13px] font-semibold outline-none focus:border-[#2563eb]"
                  />
                </label>
                <label className="block min-w-0">
                  <span className="block text-[11px] sm:text-[12px] font-semibold text-[#334155] mb-0.5 sm:mb-1">
                    Người lập
                  </span>
                  <input
                    type="text"
                    value={reportDraft.nguoiLap}
                    onChange={(e) =>
                      updateReportDraft((p) => ({ ...p, nguoiLap: e.target.value.slice(0, 100) }))
                    }
                    placeholder={currentUser.name}
                    className="w-full h-9 sm:h-10 rounded-lg border border-[#cbd5e1] bg-white px-2.5 text-[13px] outline-none focus:border-[#2563eb]"
                  />
                </label>
              </div>
            </section>
          )}

          {/* MOBILE 4-TAB REPORT SWITCHER (ZERO HORIZONTAL SWIPE, ONE-SCREEN FIT) */}
          <div className="lg:hidden grid grid-cols-4 gap-1 rounded-xl bg-[#f1f5f9] p-1 border border-[#e2e8f0]">
            <button
              type="button"
              onClick={() => setMobileReportSection('summary')}
              className={`h-8.5 rounded-lg px-1 text-[11.5px] font-bold transition-all cursor-pointer whitespace-nowrap truncate ${
                mobileReportSection === 'summary'
                  ? 'bg-white text-[#2563eb] shadow-xs'
                  : 'text-[#475569]'
              }`}
            >
              Báo cáo
            </button>
            <button
              type="button"
              onClick={() => setMobileReportSection('slip')}
              className={`h-8.5 rounded-lg px-1 text-[11.5px] font-bold transition-all cursor-pointer whitespace-nowrap truncate ${
                mobileReportSection === 'slip'
                  ? 'bg-white text-[#2563eb] shadow-xs'
                  : 'text-[#475569]'
              }`}
            >
              Phiếu ngày
            </button>
            <button
              type="button"
              onClick={() => setMobileReportSection('days')}
              className={`h-8.5 rounded-lg px-1 text-[11.5px] font-bold transition-all cursor-pointer whitespace-nowrap truncate ${
                mobileReportSection === 'days'
                  ? 'bg-white text-[#2563eb] shadow-xs'
                  : 'text-[#475569]'
              }`}
            >
              Ngày ({reportActiveDaysList.length})
            </button>
            <button
              type="button"
              onClick={() => setMobileReportSection('history')}
              className={`h-8.5 rounded-lg px-1 text-[11.5px] font-bold transition-all cursor-pointer whitespace-nowrap truncate ${
                mobileReportSection === 'history'
                  ? 'bg-white text-[#2563eb] shadow-xs'
                  : 'text-[#475569]'
              }`}
            >
              Chi &amp; Nộp
            </button>
          </div>

          {/* Top 4 KPI Summary Strip (Ultra-compact 2x2 on Mobile, Spacious 4-col on lg+) */}
          <div
            className={`${
              mobileReportSection === 'summary' ? 'grid' : 'hidden lg:grid'
            } grid-cols-2 lg:grid-cols-4 gap-1.5 sm:gap-3`}
          >
            <div className="rounded-xl border border-[#e2e8f0] bg-white px-2.5 py-2 sm:p-3">
              <p className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.03em] text-[#64748b] truncate">
                Tồn cuối kỳ (Quỹ)
              </p>
              <p className="mt-0.5 sm:mt-1 text-[16px] sm:text-[21px] font-extrabold text-[#0f172a] tabular-nums leading-tight">
                {formatShiftAmount(reportComputed.tonCuoiKy)}
              </p>
              <p className="mt-0.5 text-[10px] sm:text-[11px] text-[#64748b] tabular-nums truncate">
                ≈ {formatShiftVndHint(reportComputed.tonCuoiKy)}
              </p>
            </div>

            <div className="rounded-xl border border-[#e2e8f0] bg-white px-2.5 py-2 sm:p-3">
              <p className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.03em] text-[#64748b] truncate">
                Tiền mặt thực tế
              </p>
              <p className="mt-0.5 sm:mt-1 text-[16px] sm:text-[21px] font-extrabold text-[#1d4ed8] tabular-nums leading-tight">
                {formatShiftAmount(reportComputed.tienMatThucTe)}
              </p>
              <p className="mt-0.5 text-[10px] sm:text-[11px] text-[#64748b] tabular-nums truncate">
                Két {formatShiftAmount(reportComputed.tongKiemDemTienMat)} · Lẻ{' '}
                {formatShiftAmount(reportComputed.tongQuyLe)}
              </p>
            </div>

            <div className="rounded-xl border border-[#e2e8f0] bg-white px-2.5 py-2 sm:p-3">
              <p className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.03em] text-[#64748b] truncate">
                Tổng thực tế cuối ngày
              </p>
              <p className="mt-0.5 sm:mt-1 text-[16px] sm:text-[21px] font-extrabold text-[#0f172a] tabular-nums leading-tight">
                {formatShiftAmount(reportComputed.bcTongThucTe)}
              </p>
              <p className="mt-0.5 text-[10px] sm:text-[11px] text-[#64748b] tabular-nums truncate">
                Chưa nộp: {formatShiftAmount(reportComputed.bcTienHangChuaNopVe)}
                {reportComputed.tienLech !== 0 && (
                  <> · Lệch -{formatShiftAmount(reportComputed.tienLech)}</>
                )}
              </p>
            </div>

            <div className="rounded-xl border border-[#e2e8f0] bg-white px-2.5 py-2 sm:p-3">
              <p className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.03em] text-[#64748b] truncate">
                Chênh lệch Quỹ / PM
              </p>
              <div className="mt-0.5 sm:mt-1 flex items-baseline gap-1.5 sm:gap-2">
                <span
                  className={`text-[16px] sm:text-[21px] font-extrabold tabular-nums leading-tight ${reportDiffSoQuyTone}`}
                >
                  {formatShiftAmount(reportComputed.chenhLechSoQuy)}
                </span>
                <span className="text-[11px] font-semibold text-[#94a3b8]">/</span>
                <span className={`text-[13.5px] sm:text-[15px] font-bold tabular-nums ${reportDiffBcTone}`}>
                  {formatShiftAmount(reportComputed.bcChenhLech)}
                </span>
              </div>
              <p className="mt-0.5 text-[10px] sm:text-[11px] text-[#64748b] tabular-nums truncate">
                Phần mềm: {formatShiftAmount(reportComputed.phanMem)}
              </p>
            </div>
          </div>

          {/* MOBILE SUB-SWITCHER INSIDE BÁO CÁO (BC cuối ngày vs Sổ Quỹ & Đối chiếu) */}
          {mobileReportSection === 'summary' && (
            <div className="lg:hidden grid grid-cols-2 gap-1 rounded-lg bg-[#e2e8f0]/60 p-0.5">
              <button
                type="button"
                onClick={() => setMobileSummarySubView('bc')}
                className={`h-8 rounded-md text-[12px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                  mobileSummarySubView === 'bc'
                    ? 'bg-white text-[#0f172a] shadow-xs'
                    : 'text-[#64748b]'
                }`}
              >
                BC Tiền tồn lại
              </button>
              <button
                type="button"
                onClick={() => setMobileSummarySubView('soquy')}
                className={`h-8 rounded-md text-[12px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                  mobileSummarySubView === 'soquy'
                    ? 'bg-white text-[#0f172a] shadow-xs'
                    : 'text-[#64748b]'
                }`}
              >
                Sổ quỹ &amp; Đối chiếu
              </button>
            </div>
          )}

          {/* Row 1: BC CUỐI NGÀY + TỔNG HỢP SỔ QUỸ */}
          <div
            className={`${
              mobileReportSection === 'summary' ? 'grid' : 'hidden lg:grid'
            } grid-cols-1 lg:grid-cols-12 gap-2.5 sm:gap-3`}
          >
            <section
              className={`${
                mobileSummarySubView === 'bc' ? 'flex' : 'hidden lg:flex'
              } lg:col-span-5 rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-3 sm:p-4 flex-col justify-between`}
            >
              <div>
                <div className="flex items-start justify-between gap-2 border-b border-[#f1f5f9] pb-2 sm:pb-3">
                  <div className="min-w-0">
                    <p className="text-[10px] sm:text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#2563eb]">
                      BC CUỐI NGÀY
                    </p>
                    <h2 className="text-[14.5px] sm:text-[16px] font-extrabold text-[#0f172a] leading-tight">
                      BÁO CÁO TIỀN TỒN LẠI HT23
                    </h2>
                    <p className="text-[11px] sm:text-[12px] text-[#64748b] tabular-nums">
                      Ngày: {formatDateVNDisplay(activeReportData.reportDate)} · ĐVT: nghìn đồng
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleExportReportImage()}
                      disabled={isExportingImage}
                      className="h-8 sm:h-9 px-2.5 sm:px-3 inline-flex items-center gap-1.5 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[12px] sm:text-[12.5px] font-bold shadow-xs transition-colors cursor-pointer whitespace-nowrap"
                      title="Xuất ảnh báo cáo cuối ngày trực quan (PNG)"
                    >
                      {isExportingImage ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ImageDown className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                      )}
                      <span>{isExportingImage ? '...' : 'Xuất ảnh'}</span>
                    </button>
                  </div>
                </div>

                <dl className="mt-2 sm:mt-3 divide-y divide-[#f1f5f9] text-[12.5px] sm:text-[13.5px]">
                  <div className="py-1.5 sm:py-2.5 flex items-center justify-between gap-2">
                    <dt className="font-semibold text-[#334155]">QUỸ (Tồn cuối kỳ)</dt>
                    <dd className="font-bold text-[#0f172a] tabular-nums">
                      {formatShiftAmount(reportComputed.bcQuy)}
                    </dd>
                  </div>
                  <div className="py-1.5 sm:py-2.5 flex items-center justify-between gap-2">
                    <dt className="font-semibold text-[#334155]">
                      TIỀN HÀNG CHƯA NỘP VỀ
                      {reportComputed.unsubmittedDays.length > 0 && (
                        <span className="block text-[10.5px] sm:text-[11px] font-normal text-[#64748b]">
                          Ngày {reportComputed.unsubmittedDays.join(', ')}
                        </span>
                      )}
                    </dt>
                    <dd className="font-bold text-[#0f172a] tabular-nums">
                      {formatShiftAmount(reportComputed.bcTienHangChuaNopVe)}
                    </dd>
                  </div>
                  {reportComputed.tienLech !== 0 && (
                    <div className="py-1.5 sm:py-2.5 flex items-center justify-between gap-2">
                      <dt className="font-semibold text-[#92400e]">TIỀN LỆCH (Trừ tổng thực tế)</dt>
                      <dd className="font-bold text-[#be123c] tabular-nums">
                        -{formatShiftAmount(reportComputed.tienLech)}
                      </dd>
                    </div>
                  )}
                  <div className="py-1.5 sm:py-2.5 flex items-center justify-between gap-2 bg-[#f8fafc] -mx-3 sm:-mx-4 px-3 sm:px-4">
                    <dt className="font-extrabold text-[#0f172a]">TỔNG THỰC TẾ</dt>
                    <dd className="text-[14px] sm:text-[15px] font-extrabold text-[#1d4ed8] tabular-nums">
                      {formatShiftAmount(reportComputed.bcTongThucTe)}
                    </dd>
                  </div>
                  <div className="py-1.5 sm:py-2.5 flex items-center justify-between gap-2">
                    <dt className="font-semibold text-[#334155]">PHẦN MỀM</dt>
                    <dd className="font-bold text-[#0f172a] tabular-nums">
                      {formatShiftAmount(reportComputed.bcPhanMem)}
                    </dd>
                  </div>
                  <div className="py-1.5 sm:py-2.5 flex items-center justify-between gap-2">
                    <dt className="font-extrabold text-[#0f172a]">CHÊNH LỆCH</dt>
                    <dd className={`text-[14px] sm:text-[15px] font-extrabold tabular-nums ${reportDiffBcTone}`}>
                      {formatShiftAmount(reportComputed.bcChenhLech)}
                    </dd>
                  </div>
                  <div className="py-1.5 sm:py-2.5 space-y-1">
                    <dt className="flex items-center justify-between gap-2 font-semibold text-[#334155]">
                      <span>LÝ DO LỆCH</span>
                      {reportComputed.tienLech !== 0 && (
                        <span className="text-[11.5px] sm:text-[12px] font-bold text-[#b45309] tabular-nums">
                          Tiền lệch: {formatShiftAmount(reportComputed.tienLech)}
                        </span>
                      )}
                    </dt>
                    <dd>
                      <input
                        type="text"
                        disabled={!isReportEditing}
                        value={activeReportData.lyDoLech || ''}
                        onChange={(e) =>
                          updateReportDraft((prev) => ({
                            ...prev,
                            lyDoLech: e.target.value.slice(0, 300),
                          }))
                        }
                        placeholder={
                          isReportEditing ? 'Nhập lý do chênh lệch...' : 'Không có ghi chú'
                        }
                        className={`w-full h-8 sm:h-9 rounded-lg border px-2.5 text-[12.5px] sm:text-[13px] outline-none ${
                          !isReportEditing
                            ? 'border-[#e2e8f0] bg-[#f8fafc] text-[#334155] cursor-default'
                            : 'border-[#cbd5e1] bg-white text-[#0f172a] focus:border-[#2563eb]'
                        }`}
                      />
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="mt-2 sm:mt-3 pt-2 border-t border-[#f1f5f9] flex items-center justify-between text-[11.5px] sm:text-[12px] text-[#64748b]">
                <span>NGƯỜI LẬP:</span>
                <span className="font-bold text-[#0f172a]">
                  {activeReportData.nguoiLap || currentUser.name}
                </span>
              </div>
            </section>

            <section
              className={`${
                mobileSummarySubView === 'soquy' ? 'block' : 'hidden lg:block'
              } lg:col-span-7 rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-3 sm:p-4 space-y-2.5 sm:space-y-3`}
            >
              <div className="flex items-center justify-between gap-2 border-b border-[#f1f5f9] pb-2">
                <div className="flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-[#2563eb]" />
                  <h2 className="text-[14px] sm:text-[15px] font-extrabold text-[#0f172a]">
                    Tổng hợp Sổ Quỹ {formatMonthLabelVN(monthId)} &amp; Đối chiếu thực tế
                  </h2>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3.5">
                <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-2.5 sm:p-3">
                  <p className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-[0.06em] text-[#64748b] mb-1.5 sm:mb-2">
                    Tổng hợp Quỹ trong kỳ
                  </p>
                  <dl className="space-y-1.5 text-[13px]">
                    <div className="flex justify-between">
                      <dt className="font-bold text-[#0f172a]">TỒN ĐẦU KỲ</dt>
                      <dd className="font-bold tabular-nums">
                        {formatShiftAmount(reportComputed.tonDauKy)}
                      </dd>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-[#e2e8f0]">
                      <dt className="font-bold text-[#047857]">NHẬP TRONG KỲ</dt>
                      <dd className="font-bold text-[#047857] tabular-nums">
                        {formatShiftAmount(reportComputed.nhapTrongKy)}
                      </dd>
                    </div>
                    <div className="flex justify-between pl-3 text-[12.5px] text-[#475569]">
                      <dt>1. Tiếp quỹ</dt>
                      <dd className="tabular-nums">
                        {formatShiftAmount(reportComputed.tiepQuyTrongKy)}
                      </dd>
                    </div>
                    <div className="flex justify-between pl-3 text-[12.5px] text-[#475569]">
                      <dt>2. Thu khác</dt>
                      <dd className="tabular-nums">{formatShiftAmount(reportComputed.thuKhac)}</dd>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-[#e2e8f0]">
                      <dt className="font-bold text-[#be123c]">XUẤT TRONG KỲ</dt>
                      <dd className="font-bold text-[#be123c] tabular-nums">
                        {formatShiftAmount(reportComputed.xuatTrongKy)}
                      </dd>
                    </div>
                    <div className="flex justify-between pl-3 text-[12.5px] text-[#475569]">
                      <dt>1. Mua lại (TM + Hao vàng)</dt>
                      <dd className="tabular-nums">
                        {formatShiftAmount(reportComputed.muaLaiTrongKy)}
                      </dd>
                    </div>
                    <div className="flex justify-between pl-3 text-[12.5px] text-[#475569]">
                      <dt>3. Chi khác (CP khác + Ship)</dt>
                      <dd className="tabular-nums">
                        {formatShiftAmount(reportComputed.chiKhacTrongKy)}
                      </dd>
                    </div>
                    <div className="flex justify-between pt-2 border-t border-[#cbd5e1] text-[14px]">
                      <dt className="font-extrabold text-[#0f172a]">TỒN CUỐI KỲ</dt>
                      <dd className="font-extrabold text-[#1d4ed8] tabular-nums">
                        {formatShiftAmount(reportComputed.tonCuoiKy)}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-3">
                  <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#64748b] mb-2">
                    Đối chiếu thực tế
                  </p>
                  <dl className="space-y-1.5 text-[13px]">
                    <div className="flex justify-between">
                      <dt className="font-semibold text-[#334155]">TIỀN MẶT THỰC TẾ</dt>
                      <dd className="font-bold text-[#0f172a] tabular-nums">
                        {formatShiftAmount(reportComputed.tienMatThucTe)}
                      </dd>
                    </div>
                    <div className="flex justify-between pl-3 text-[12px] text-[#64748b]">
                      <dt>Kiểm đếm két</dt>
                      <dd className="tabular-nums">
                        {formatShiftAmount(reportComputed.tongKiemDemTienMat)}
                      </dd>
                    </div>
                    <div className="flex justify-between pl-3 text-[12px] text-[#64748b]">
                      <dt>Khoản quỹ lẻ</dt>
                      <dd className="tabular-nums">{formatShiftAmount(reportComputed.tongQuyLe)}</dd>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-[#e2e8f0]">
                      <dt className="font-semibold text-[#334155]">CK CÁ NHÂN</dt>
                      <dd className="font-bold text-[#0f172a] tabular-nums">
                        {formatShiftAmount(reportComputed.ckCaNhan)}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="font-semibold text-[#334155]">
                        TỔNG SỔ QUỸ
                        {reportComputed.tienLech !== 0 && (
                          <span className="block text-[11px] font-normal text-[#b45309]">
                            Đã trừ tiền lệch: -{formatShiftAmount(reportComputed.tienLech)}
                          </span>
                        )}
                      </dt>
                      <dd className="font-bold text-[#0f172a] tabular-nums">
                        {formatShiftAmount(reportComputed.tongSoQuy)}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="font-semibold text-[#334155]">PHẦN MỀM</dt>
                      <dd className="font-bold text-[#0f172a] tabular-nums">
                        {formatShiftAmount(reportComputed.phanMem)}
                      </dd>
                    </div>
                    <div className="flex justify-between pt-2 border-t border-[#cbd5e1] text-[14px]">
                      <dt className="font-extrabold text-[#0f172a]">CHÊNH LỆCH</dt>
                      <dd className={`font-extrabold tabular-nums ${reportDiffSoQuyTone}`}>
                        {formatShiftAmount(reportComputed.chenhLechSoQuy)}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            </section>
          </div>

          {/* MOBILE SUB-SWITCHER INSIDE CHI & NỘP (Đã nộp | Chi phí | Kiểm đếm) */}
          {mobileReportSection === 'history' && (
            <div className="lg:hidden grid grid-cols-3 gap-1 rounded-lg bg-[#e2e8f0]/60 p-0.5">
              <button
                type="button"
                onClick={() => setMobileHistorySubView('submitted')}
                className={`h-8 rounded-md text-[11.5px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                  mobileHistorySubView === 'submitted'
                    ? 'bg-white text-[#0f172a] shadow-xs'
                    : 'text-[#64748b]'
                }`}
              >
                Đã nộp ({reportSubmittedHistoryDays.length})
              </button>
              <button
                type="button"
                onClick={() => setMobileHistorySubView('expenses')}
                className={`h-8 rounded-md text-[11.5px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                  mobileHistorySubView === 'expenses'
                    ? 'bg-white text-[#0f172a] shadow-xs'
                    : 'text-[#64748b]'
                }`}
              >
                Chi phí ({activeReportData.chiPhiKhac.length + activeReportData.chiShip.length})
              </button>
              <button
                type="button"
                onClick={() => setMobileHistorySubView('cash')}
                className={`h-8 rounded-md text-[11.5px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                  mobileHistorySubView === 'cash'
                    ? 'bg-white text-[#0f172a] shadow-xs'
                    : 'text-[#64748b]'
                }`}
              >
                Kiểm đếm
              </button>
            </div>
          )}

          {/* Row 1.5: LỊCH SỬ ĐÃ NỘP TIỀN HÀNG (GHI RÕ NỘP NGÀY NÀO, BAO NHIÊU TIỀN) */}
          <section
            className={`${
              mobileReportSection === 'history' && mobileHistorySubView === 'submitted'
                ? 'block'
                : 'hidden lg:block'
            } rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-3 sm:p-4 space-y-2.5 sm:space-y-3`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f1f5f9] pb-2.5">
              <div>
                <h2 className="text-[15px] font-extrabold text-[#0f172a]">
                  Lịch sử đã nộp tiền hàng ({formatMonthLabelVN(monthId)})
                </h2>
              </div>
              <div className="text-right tabular-nums">
                <span className="text-[11px] font-semibold text-[#64748b] block">
                  Tổng đã nộp ({reportSubmittedHistoryDays.length} ngày)
                </span>
                <span className="text-[15px] font-extrabold text-[#047857]">
                  {formatShiftAmount(
                    reportSubmittedHistoryDays.reduce(
                      (acc, d) => acc + (d.submittedAmount || d.pendingAmount),
                      0
                    )
                  )}{' '}
                  <span className="text-[11.5px] font-semibold text-[#64748b]">
                    (≈{' '}
                    {formatShiftVndHint(
                      reportSubmittedHistoryDays.reduce(
                        (acc, d) => acc + (d.submittedAmount || d.pendingAmount),
                        0
                      )
                    )}
                    )
                  </span>
                </span>
              </div>
            </div>

            {reportSubmittedHistoryDays.length === 0 ? (
              <p className="py-2 text-[12.5px] text-[#94a3b8]">
                Chưa có khoản nộp tiền hàng nào được lưu trong tháng này.
              </p>
            ) : (
              <>
                {/* Mobile Card List (Zero horizontal swipe) */}
                <div className="sm:hidden divide-y divide-[#f1f5f9]">
                  {reportSubmittedHistoryDays.map((d) => {
                    const amt = d.submittedAmount || d.pendingAmount;
                    return (
                      <div key={d.day} className="py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[13px] font-bold text-[#0f172a]">
                            Ngày {String(d.day).padStart(2, '0')}/
                            {String(activeReportData.month).padStart(2, '0')}/{activeReportData.year}
                          </p>
                          <p className="text-[11.5px] text-[#64748b] tabular-nums">
                            Nộp lúc: {formatRemittanceDateDisplay(d)}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right tabular-nums">
                            <span className="block text-[14px] font-extrabold text-[#047857]">
                              {formatShiftAmount(amt)}
                            </span>
                            <span className="block text-[10.5px] text-[#64748b]">
                              ≈ {formatShiftVndHint(amt)}
                            </span>
                          </div>
                          {isReportEditing && (
                            <button
                              type="button"
                              onClick={() => handleReportUndoDaySubmitted(d.day)}
                              className="h-7 px-2 rounded-md border border-[#cbd5e1] bg-white text-[11px] font-semibold text-[#475569] cursor-pointer"
                            >
                              Hoàn tác
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full min-w-[520px] border-collapse text-[13px] tabular-nums">
                    <thead>
                      <tr className="border-b border-[#e2e8f0] text-left text-[11.5px] font-bold uppercase text-[#64748b]">
                        <th className="py-2 pr-3">Tiền hàng của ngày</th>
                        <th className="py-2 px-3">Ngày giờ thực hiện nộp</th>
                        <th className="py-2 px-3 text-right">Số tiền đã nộp</th>
                        {isReportEditing && <th className="py-2 pl-3 text-right">Thao tác</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f1f5f9]">
                      {reportSubmittedHistoryDays.map((d) => {
                        const amt = d.submittedAmount || d.pendingAmount;
                        return (
                          <tr key={d.day} className="hover:bg-[#f8fafc]">
                            <td className="py-2 pr-3 font-bold text-[#0f172a]">
                              Ngày {String(d.day).padStart(2, '0')}/
                              {String(activeReportData.month).padStart(2, '0')}/
                              {activeReportData.year}
                            </td>
                            <td className="py-2 px-3 text-[#334155] font-medium">
                              {formatRemittanceDateDisplay(d)}
                            </td>
                            <td className="py-2 px-3 text-right">
                              <span className="font-extrabold text-[#047857]">
                                {formatShiftAmount(amt)}
                              </span>
                              <span className="ml-1.5 text-[11.5px] text-[#64748b]">
                                (≈ {formatShiftVndHint(amt)})
                              </span>
                            </td>
                            {isReportEditing && (
                              <td className="py-2 pl-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleReportUndoDaySubmitted(d.day)}
                                  className="h-7 px-2.5 inline-flex items-center gap-1 rounded-md border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[11.5px] font-semibold text-[#475569] hover:text-[#2563eb] cursor-pointer"
                                >
                                  <Undo2 className="w-3 h-3" />
                                  <span>Hoàn tác</span>
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {reportPendingSubmissionDays.length > 0 && (
              <div className="rounded-xl bg-[#fffbeb] border border-[#fde68a] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                <span className="font-bold text-[#92400e]">
                  Chưa nộp về ({reportPendingSubmissionDays.length} ngày · Tổng:{' '}
                  {formatShiftAmount(reportComputed.tienHangChuaNopAuto)}):
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {reportPendingSubmissionDays.map((d) => (
                    <span
                      key={d.day}
                      className="inline-flex items-center gap-1.5 rounded-md bg-white border border-[#fcd34d] px-2 py-0.5 text-[12px] tabular-nums"
                    >
                      <span className="font-bold text-[#92400e]">
                        Ngày {formatShiftDayFullDate(d.day, activeReportData.month, activeReportData.year)}:{' '}
                        {formatShiftAmount(d.pendingAmount)}
                      </span>
                      {isReportEditing && (
                        <button
                          type="button"
                          onClick={() => handleReportMarkDaySubmitted(d.day, d.pendingAmount)}
                          className="px-2 py-0.5 rounded bg-[#059669] hover:bg-[#047857] text-white text-[11px] font-bold cursor-pointer"
                        >
                          Đã nộp
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Row 2: Full Daily SỔ QUỸ (Native Cards on Mobile, Full Table on md+) */}
          <section
            className={`${
              mobileReportSection === 'days' ? 'block' : 'hidden lg:block'
            } rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white overflow-hidden`}
          >
            <div className="px-3.5 sm:px-4 py-3 border-b border-[#e2e8f0] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[14.5px] sm:text-[15px] font-extrabold text-[#0f172a]">
                  Chi tiết Sổ Quỹ theo ngày ({formatMonthLabelVN(monthId)})
                </h2>
              </div>
              <div className="flex items-center gap-2.5 flex-wrap">
                {isReportEditing && (
                  <select
                    aria-label="Chọn ngày để chỉnh sửa"
                    value={reportEditingDay ?? ''}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setReportEditingDay(val >= 1 && val <= 31 ? val : null);
                    }}
                    className="h-8 rounded-lg border border-[#93c5fd] bg-[#eff6ff] px-2 text-[12px] font-bold text-[#1d4ed8] outline-none cursor-pointer"
                  >
                    <option value="">+ Chọn ngày để sửa...</option>
                    {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                      <option key={d} value={d}>
                        Sửa ngày {formatShiftDayFullDate(d, activeReportData.month, activeReportData.year)}
                      </option>
                    ))}
                  </select>
                )}
                <label className="inline-flex items-center gap-2 text-[12px] sm:text-[12.5px] font-semibold text-[#334155] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showOnlyActiveDays}
                    onChange={(e) => setShowOnlyActiveDays(e.target.checked)}
                    className="w-4 h-4 rounded border-[#cbd5e1] text-[#2563eb]"
                  />
                  <span>Chỉ hiện ngày có số liệu</span>
                </label>
              </div>
            </div>

            {/* INLINE DAILY EDITOR PANEL (WHEN MANAGER CLICKS "SỬA" ON A DAY) */}
            {isReportEditing && reportDraft && reportEditingDay !== null && (() => {
              const editEntry =
                reportDraft.dailyEntries[reportEditingDay - 1] ||
                createEmptyDailyEntry(reportEditingDay);
              return (
                <div className="p-3 sm:p-4 bg-[#eff6ff]/60 border-b border-[#bfdbfe] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[13.5px] font-extrabold text-[#1e3a8a]">
                      Đang sửa số liệu Ngày {String(reportEditingDay).padStart(2, '0')}/
                      {String(activeReportData.month).padStart(2, '0')}/{activeReportData.year}
                    </h3>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleReportClearDay(reportEditingDay)}
                        className="h-7 px-2.5 inline-flex items-center gap-1 rounded-md border border-[#fecdd3] bg-white hover:bg-[#fff1f2] text-[11.5px] font-bold text-[#be123c] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Xóa trắng ngày này</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setReportEditingDay(null)}
                        className="h-7 px-2.5 inline-flex items-center gap-1 rounded-md border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[11.5px] font-semibold text-[#334155] cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5 text-[#059669]" />
                        <span>Xong</span>
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                    <NumberInputField
                      label="Doanh thu"
                      value={editEntry.doanhThu}
                      onChange={(v) => updateReportDailyField(reportEditingDay, 'doanhThu', v)}
                    />
                    <NumberInputField
                      label="Cà thẻ"
                      value={editEntry.caThe}
                      onChange={(v) => updateReportDailyField(reportEditingDay, 'caThe', v)}
                    />
                    <NumberInputField
                      label="CK QR MB"
                      value={editEntry.ckQrMb}
                      onChange={(v) => updateReportDailyField(reportEditingDay, 'ckQrMb', v)}
                    />
                    <NumberInputField
                      label="COD"
                      value={editEntry.cod}
                      onChange={(v) => updateReportDailyField(reportEditingDay, 'cod', v)}
                    />
                    <NumberInputField
                      label="TM 24K"
                      value={editEntry.tm24k}
                      onChange={(v) => updateReportDailyField(reportEditingDay, 'tm24k', v)}
                    />
                    <NumberInputField
                      label="Trả cọc"
                      value={editEntry.traCoc}
                      onChange={(v) => updateReportDailyField(reportEditingDay, 'traCoc', v)}
                    />
                    <NumberInputField
                      label="Cọc mới"
                      value={editEntry.cocMoi}
                      onChange={(v) => updateReportDailyField(reportEditingDay, 'cocMoi', v)}
                    />
                    <NumberInputField
                      label="Bảo hành"
                      value={editEntry.bHanh}
                      onChange={(v) => updateReportDailyField(reportEditingDay, 'bHanh', v)}
                    />
                    <NumberInputField
                      label="Tiếp quỹ"
                      value={editEntry.tiepQuy}
                      onChange={(v) => updateReportDailyField(reportEditingDay, 'tiepQuy', v)}
                    />
                    <NumberInputField
                      label="Nộp thêm"
                      value={editEntry.nopThem || 0}
                      onChange={(v) => updateReportDailyField(reportEditingDay, 'nopThem', v)}
                    />
                    <NumberInputField
                      label="Mua lại TM"
                      value={editEntry.muaLaiTm}
                      onChange={(v) => updateReportDailyField(reportEditingDay, 'muaLaiTm', v)}
                    />
                    <NumberInputField
                      label="Mua lại CK"
                      value={editEntry.muaLaiKtCk}
                      onChange={(v) => updateReportDailyField(reportEditingDay, 'muaLaiKtCk', v)}
                    />
                    <NumberInputField
                      label="Hao vàng"
                      value={editEntry.haoVang}
                      onChange={(v) => updateReportDailyField(reportEditingDay, 'haoVang', v)}
                    />
                  </div>
                </div>
              );
            })()}

            {/* Mobile Native Collapsible Day List (Tap a day to expand full details — minimal scrolling) */}
            <div className="md:hidden p-2 space-y-1.5">
              {/* Compact Monthly Total Strip + Expand/Collapse All */}
              <div className="rounded-xl bg-[#eff6ff] border border-[#bfdbfe] px-2.5 py-2 space-y-1.5">
                <div className="grid grid-cols-3 gap-2 text-[11px] tabular-nums">
                  <div>
                    <span className="text-[#1e40af] block text-[10px] font-semibold">Tổng DT</span>
                    <strong className="text-[#0f172a] text-[12.5px]">
                      {formatShiftAmount(reportComputed.totals.doanhThu)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[#1e40af] block text-[10px] font-semibold">Tiếp quỹ</span>
                    <strong className="text-[#1d4ed8] text-[12.5px]">
                      {formatShiftAmount(reportComputed.totals.tiepQuy)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[#1e40af] block text-[10px] font-semibold">Mua lại</span>
                    <strong className="text-[#0f172a] text-[12.5px]">
                      {formatShiftAmount(reportComputed.totals.tongMuaLai)}
                    </strong>
                  </div>
                </div>
                {reportDisplayedDailyRows.length > 0 && (
                  <div className="flex items-center justify-between pt-1 border-t border-[#bfdbfe]/80 text-[10.5px] text-[#1e40af]">
                    <span>Chạm vào từng ngày để xem chi tiết</span>
                    <button
                      type="button"
                      onClick={() => {
                        const allExpanded = reportDisplayedDailyRows.every(
                          (row) => expandedMobileReportDays[row.day]
                        );
                        if (allExpanded) {
                          setExpandedMobileReportDays({});
                        } else {
                          const next: Record<number, boolean> = {};
                          for (const row of reportDisplayedDailyRows) next[row.day] = true;
                          setExpandedMobileReportDays(next);
                        }
                      }}
                      className="font-bold underline cursor-pointer whitespace-nowrap"
                    >
                      {reportDisplayedDailyRows.every((row) => expandedMobileReportDays[row.day])
                        ? 'Thu gọn hết'
                        : 'Mở tất cả'}
                    </button>
                  </div>
                )}
              </div>

              <div className="divide-y divide-[#e2e8f0] rounded-xl border border-[#e2e8f0] bg-white overflow-hidden">
                {reportDisplayedDailyRows.length === 0 ? (
                  <div className="px-4 py-6 text-center text-[12.5px] text-[#64748b]">
                    Chưa có ngày nào có số liệu trong tháng này.
                  </div>
                ) : reportDisplayedDailyRows.map((d) => {
                  const totalTransfer = d.caThe + d.ckQrMb + d.cod;
                  const totalBuyback = d.muaLaiTm + d.haoVang;
                  const isNotifFocused = highlightedDay === String(d.day);
                  const isExpanded =
                    Boolean(expandedMobileReportDays[d.day]) ||
                    isNotifFocused ||
                    (isReportEditing && reportEditingDay === d.day);

                  return (
                    <div
                      key={d.day}
                      data-notif-focus-id={`shift-day:${d.day}`}
                      className={`transition-colors ${
                        isNotifFocused
                          ? FOCUS_ROW_HIGHLIGHT_CLASS
                          : reportEditingDay === d.day && isReportEditing
                          ? 'bg-[#eff6ff]/40'
                          : d.isPendingSubmission
                          ? 'bg-[#fffbeb]/50'
                          : 'bg-white'
                      }`}
                    >
                      <div className="px-2.5 py-2 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedMobileReportDays((prev) => ({
                              ...prev,
                              [d.day]: !prev[d.day],
                            }))
                          }
                          className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5 text-[#64748b] shrink-0" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-[#64748b] shrink-0" />
                            )}
                            <span className="text-[12px] font-extrabold text-[#0f172a] tabular-nums whitespace-nowrap">
                              {formatShiftDayFullDate(
                                d.day,
                                activeReportData.month,
                                activeReportData.year
                              )}
                            </span>
                            <span className="text-[11.5px] text-[#475569] tabular-nums truncate">
                              DT <strong className="text-[#0f172a]">{formatShiftAmount(d.doanhThu, false)}</strong>
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                            {d.pendingAmount <= 0 ? (
                              <span className="text-[11px] font-semibold text-[#94a3b8]">
                                {formatShiftAmount(d.stThucNop, false)}
                              </span>
                            ) : d.submitted ? (
                              <span className="text-[11px] font-bold text-[#047857]">
                                ✓ {formatShiftAmount(d.submittedAmount || d.pendingAmount)}
                              </span>
                            ) : (
                              <span className="text-[11px] font-bold text-[#b45309]">
                                Nộp {formatShiftAmount(d.pendingAmount)}
                              </span>
                            )}
                          </div>
                        </button>

                        {isReportEditing && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => setReportEditingDay(d.day)}
                              className="h-6 px-1.5 rounded border border-[#bfdbfe] bg-[#eff6ff] text-[10.5px] font-bold text-[#1d4ed8] cursor-pointer"
                            >
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReportClearDay(d.day)}
                              className="h-6 px-1.5 rounded border border-[#fecdd3] bg-[#fff1f2] text-[10.5px] font-bold text-[#be123c] cursor-pointer"
                            >
                              Xóa
                            </button>
                          </div>
                        )}
                      </div>

                      {isExpanded && (
                        <div className="px-3 pb-2.5 pt-1.5 border-t border-[#f1f5f9] bg-[#f8fafc]/70 grid grid-cols-3 gap-x-2 gap-y-1.5 text-[11px] tabular-nums">
                          <div>
                            <span className="text-[#64748b] block text-[10px]">Doanh thu</span>
                            <strong className="text-[#0f172a]">
                              {formatShiftAmount(d.doanhThu, false)}
                            </strong>
                          </div>
                          <div>
                            <span className="text-[#64748b] block text-[10px]">CK / Thẻ</span>
                            <strong className="text-[#334155]">
                              {formatShiftAmount(totalTransfer, false)}
                            </strong>
                          </div>
                          <div>
                            <span className="text-[#64748b] block text-[10px]">Tiền mặt (PM)</span>
                            <strong className="text-[#1d4ed8]">
                              {formatShiftAmount(d.tienMatPm, false)}
                            </strong>
                          </div>
                          <div>
                            <span className="text-[#64748b] block text-[10px]">Tiếp quỹ</span>
                            <strong className="text-[#334155]">
                              {formatShiftAmount(d.tiepQuy, false)}
                            </strong>
                          </div>
                          <div>
                            <span className="text-[#64748b] block text-[10px]">
                              {(d.nopThem || 0) !== 0 ? 'Thực nộp (+thêm)' : 'Thực nộp'}
                            </span>
                            <strong
                              className={
                                d.submitted
                                  ? 'text-[#047857]'
                                  : d.stThucNop > 0
                                  ? 'text-[#b45309]'
                                  : 'text-[#0f172a]'
                              }
                            >
                              {d.submitted ? '0' : formatShiftAmount(d.stThucNop, false)}
                            </strong>
                          </div>
                          <div>
                            <span className="text-[#64748b] block text-[10px]">Mua lại TM</span>
                            <strong className="text-[#334155]">
                              {formatShiftAmount(totalBuyback, false)}
                            </strong>
                          </div>
                          {d.submitted && formatRemittanceDateShort(d) && (
                            <div className="col-span-3 text-[10.5px] font-semibold text-[#047857]">
                              ✓ Đã nộp {formatShiftAmount(d.submittedAmount || d.pendingAmount)} (
                              {formatRemittanceDateShort(d)})
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[1300px] border-collapse text-[12px] tabular-nums">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[#475569] font-bold">
                    <th className="sticky left-0 z-10 bg-[#f8fafc] px-2.5 py-2.5 text-center border-r border-[#e2e8f0]">
                      Ngày
                    </th>
                    <th className="px-2.5 py-2.5 text-right">Doanh thu</th>
                    <th className="px-2.5 py-2.5 text-right">Cà thẻ</th>
                    <th className="px-2.5 py-2.5 text-right">CK QR MB</th>
                    <th className="px-2.5 py-2.5 text-right">COD</th>
                    <th className="px-2.5 py-2.5 text-right">TM 24K</th>
                    <th className="px-2.5 py-2.5 text-right bg-[#eff6ff]/60 text-[#1d4ed8]">
                      Tiền mặt (PM)
                    </th>
                    <th className="px-2.5 py-2.5 text-right">Trả cọc</th>
                    <th className="px-2.5 py-2.5 text-right">Cọc mới</th>
                    <th className="px-2.5 py-2.5 text-right">Bảo hành</th>
                    <th className="px-2.5 py-2.5 text-right">Tiếp quỹ</th>
                    <th className="px-2.5 py-2.5 text-right bg-[#eff6ff]/60 text-[#1d4ed8]">
                      Thực nộp
                    </th>
                    <th className="px-2.5 py-2.5 text-right bg-[#eff6ff]/60 text-[#1d4ed8]">
                      Nộp thêm
                    </th>
                    <th className="px-2.5 py-2.5 text-right">DT 24K</th>
                    <th className="px-2.5 py-2.5 text-center">Trạng thái nộp</th>
                    <th className="px-2.5 py-2.5 text-right">Mua lại TM</th>
                    <th className="px-2.5 py-2.5 text-right">Mua lại CK</th>
                    <th className="px-2.5 py-2.5 text-right">Hao vàng</th>
                    {isReportEditing && <th className="px-2.5 py-2.5 text-center">Thao tác</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9]">
                  {reportDisplayedDailyRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={isReportEditing ? 19 : 18}
                        className="px-4 py-8 text-center text-[13px] text-[#64748b]"
                      >
                        Chưa có ngày nào có số liệu trong tháng này.
                      </td>
                    </tr>
                  ) : reportDisplayedDailyRows.map((d) => {
                    const isNotifFocused = highlightedDay === String(d.day);
                    return (
                    <tr
                      key={d.day}
                      data-notif-focus-id={`shift-day:${d.day}`}
                      onClick={() => {
                        if (isReportEditing) setReportEditingDay(d.day);
                      }}
                      className={`transition-colors ${
                        isReportEditing ? 'hover:bg-[#eff6ff]/60 cursor-pointer' : 'hover:bg-[#f8fafc]'
                      } ${
                        isNotifFocused
                          ? FOCUS_ROW_HIGHLIGHT_CLASS
                          : isReportEditing && reportEditingDay === d.day
                          ? 'bg-[#eff6ff]'
                          : d.isPendingSubmission
                          ? 'bg-[#fffbeb]/60'
                          : ''
                      }`}
                    >
                      <td className="sticky left-0 z-10 bg-white px-2.5 py-2 text-center font-bold text-[#0f172a] border-r border-[#e2e8f0] whitespace-nowrap">
                        {formatShiftDayFullDate(
                          d.day,
                          activeReportData.month,
                          activeReportData.year
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right font-semibold text-[#0f172a]">
                        {formatShiftAmount(d.doanhThu, false)}
                      </td>
                      <td className="px-2.5 py-2 text-right text-[#334155]">
                        {formatShiftAmount(d.caThe, false)}
                      </td>
                      <td className="px-2.5 py-2 text-right text-[#334155]">
                        {formatShiftAmount(d.ckQrMb, false)}
                      </td>
                      <td className="px-2.5 py-2 text-right text-[#334155]">
                        {formatShiftAmount(d.cod, false)}
                      </td>
                      <td className="px-2.5 py-2 text-right text-[#334155]">
                        {formatShiftAmount(d.tm24k, false)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-semibold bg-[#eff6ff]/30 text-[#1d4ed8]">
                        {formatShiftAmount(d.tienMatPm, false)}
                      </td>
                      <td className="px-2.5 py-2 text-right text-[#334155]">
                        {formatShiftAmount(d.traCoc, false)}
                      </td>
                      <td className="px-2.5 py-2 text-right text-[#334155]">
                        {formatShiftAmount(d.cocMoi, false)}
                      </td>
                      <td className="px-2.5 py-2 text-right text-[#334155]">
                        {formatShiftAmount(d.bHanh, false)}
                      </td>
                      <td className="px-2.5 py-2 text-right text-[#334155]">
                        {formatShiftAmount(d.tiepQuy, false)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-semibold bg-[#eff6ff]/30 text-[#0f172a]">
                        {d.submitted ? (
                          <span className="text-[#047857]">0</span>
                        ) : (
                          formatShiftAmount(d.stThucNop, false)
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right font-semibold bg-[#eff6ff]/30 text-[#0f172a]">
                        {formatShiftAmount(d.nopThem || 0, false)}
                      </td>
                      <td className="px-2.5 py-2 text-right text-[#334155]">
                        {formatShiftAmount(d.dt24k, false)}
                      </td>
                      <td className="px-2.5 py-2 text-center">
                        {d.pendingAmount <= 0 ? (
                          <span className="text-[#94a3b8]">—</span>
                        ) : d.submitted ? (
                          <span className="text-[11px] font-bold text-[#047857] block leading-tight">
                            Đã nộp {formatShiftAmount(d.submittedAmount || d.pendingAmount)}
                            {formatRemittanceDateShort(d) && (
                              <span className="block text-[10px] font-medium text-[#64748b]">
                                ({formatRemittanceDateShort(d)})
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="text-[11px] font-bold text-[#b45309]">Chưa nộp</span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right text-[#334155]">
                        {formatShiftAmount(d.muaLaiTm, false)}
                      </td>
                      <td className="px-2.5 py-2 text-right text-[#334155]">
                        {formatShiftAmount(d.muaLaiKtCk, false)}
                      </td>
                      <td className="px-2.5 py-2 text-right text-[#334155]">
                        {formatShiftAmount(d.haoVang, false)}
                      </td>
                      {isReportEditing && (
                        <td
                          className="px-2 py-2 text-center whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setReportEditingDay(d.day)}
                              className="h-6 px-2 rounded border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] text-[11px] font-bold text-[#1d4ed8] cursor-pointer"
                            >
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReportClearDay(d.day)}
                              className="h-6 px-2 rounded border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[11px] font-bold text-[#be123c] cursor-pointer"
                            >
                              Xóa
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-[#f1f5f9] border-t-2 border-[#cbd5e1] font-extrabold text-[#0f172a]">
                    <td className="sticky left-0 z-10 bg-[#f1f5f9] px-2.5 py-2.5 text-center border-r border-[#cbd5e1]">
                      TỔNG
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.doanhThu)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.caThe)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.ckQrMb)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.cod)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.tm24k)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right text-[#1d4ed8]">
                      {formatShiftAmount(
                        reportComputed.totals.dtNop + reportComputed.totals.bHanh
                      )}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.traCoc)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.cocMoi)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.bHanh)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.tiepQuy)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.stThucNop)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.nopThem)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.dt24k)}
                    </td>
                    <td className="px-2.5 py-2.5 text-center text-[#b45309]">
                      {reportComputed.tienHangChuaNopVe > 0
                        ? formatShiftAmount(reportComputed.tienHangChuaNopVe)
                        : 'Đủ'}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.muaLaiTm)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.muaLaiKtCk)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">
                      {formatShiftAmount(reportComputed.totals.haoVang)}
                    </td>
                    {isReportEditing && <td className="px-2 py-2.5" />}
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          {/* Row 3: Chi phí khác, Chi ship & Kiểm đếm chi tiết */}
          <div
            className={`${
              mobileReportSection === 'history' && mobileHistorySubView !== 'submitted'
                ? 'grid'
                : 'hidden lg:grid'
            } grid-cols-1 lg:grid-cols-3 gap-2.5 sm:gap-3`}
          >
            {(['chiPhiKhac', 'chiShip'] as const).map((kind) => {
              const title = kind === 'chiPhiKhac' ? 'Chi phí khác' : 'Chi ship';
              const total =
                kind === 'chiPhiKhac'
                  ? reportComputed.tongChiPhiKhac
                  : reportComputed.tongChiShip;
              const list = fillExpenseDaysForward(activeReportData[kind]);
              const isAdding = isReportEditing && reportAddingExpenseKind === kind;

              return (
                <section
                  key={kind}
                  className={`${
                    mobileHistorySubView === 'expenses' ? 'block' : 'hidden lg:block'
                  } rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-3 sm:p-4 space-y-2 sm:space-y-2.5`}
                >
                  <div className="flex items-center justify-between border-b border-[#f1f5f9] pb-2">
                    <h3 className="text-[14px] font-extrabold text-[#0f172a]">{title}</h3>
                    <div className="flex items-center gap-2">
                      <span className="text-[13.5px] font-extrabold text-[#1d4ed8] tabular-nums">
                        {formatShiftAmount(total)}
                      </span>
                      {isReportEditing && !isAdding && (
                        <button
                          type="button"
                          onClick={() => {
                            setReportAddingExpenseKind(kind);
                            setReportEditingExpense(null);
                            const todayDay = getTodayVN().startsWith(monthId)
                              ? Number(getTodayVN().slice(8, 10)) || 1
                              : 1;
                            setReportNewExpense({ day: String(todayDay), content: '', amount: '' });
                          }}
                          className="h-6 px-2 inline-flex items-center gap-0.5 rounded-md bg-[#eff6ff] text-[#2563eb] text-[11px] font-bold cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Thêm</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {isAdding && (
                    <div className="rounded-lg border border-[#93c5fd] bg-[#eff6ff]/60 p-2 space-y-1.5">
                      <div className="grid grid-cols-12 gap-1.5">
                        <input
                          type="text"
                          value={reportNewExpense.day}
                          onChange={(e) =>
                            setReportNewExpense((d) => ({ ...d, day: e.target.value }))
                          }
                          placeholder="Ngày"
                          className="col-span-3 h-8 rounded border border-[#cbd5e1] bg-white px-2 text-[12px] outline-none"
                        />
                        <input
                          type="text"
                          value={reportNewExpense.content}
                          onChange={(e) =>
                            setReportNewExpense((d) => ({ ...d, content: e.target.value }))
                          }
                          placeholder="Nội dung chi..."
                          className="col-span-5 h-8 rounded border border-[#cbd5e1] bg-white px-2 text-[12px] outline-none"
                        />
                        <input
                          type="text"
                          inputMode="decimal"
                          value={reportNewExpense.amount}
                          onChange={(e) =>
                            setReportNewExpense((d) => ({ ...d, amount: e.target.value }))
                          }
                          placeholder="Số tiền"
                          className="col-span-4 h-8 rounded border border-[#cbd5e1] bg-white px-2 text-[12px] text-right font-semibold outline-none"
                        />
                      </div>
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const amount = parseSafeNumber(reportNewExpense.amount);
                            const content = reportNewExpense.content.trim();
                            if (!content && amount === 0) {
                              setReportAddingExpenseKind(null);
                              return;
                            }
                            updateReportDraft((prev) => ({
                              ...prev,
                              [kind]: [
                                ...prev[kind],
                                {
                                  id: makeLocalId(kind === 'chiPhiKhac' ? 'cp' : 'ship'),
                                  day: reportNewExpense.day.trim(),
                                  content: content || title,
                                  amount,
                                  checked: false,
                                },
                              ],
                            }));
                            setReportAddingExpenseKind(null);
                          }}
                          className="h-7 px-2.5 rounded bg-[#2563eb] text-white text-[11.5px] font-bold cursor-pointer"
                        >
                          Thêm
                        </button>
                        <button
                          type="button"
                          onClick={() => setReportAddingExpenseKind(null)}
                          className="h-7 px-2 rounded border border-[#cbd5e1] bg-white text-[11.5px] font-semibold text-[#475569] cursor-pointer"
                        >
                          Hủy
                        </button>
                      </div>
                    </div>
                  )}

                  {list.length === 0 ? (
                    <p className="text-[12.5px] text-[#94a3b8]">Không có dữ liệu.</p>
                  ) : (
                    <div className="divide-y divide-[#f1f5f9] text-[12.5px]">
                      {list.map((item) => {
                        const isEditingItem =
                          isReportEditing &&
                          reportEditingExpense?.kind === kind &&
                          reportEditingExpense.id === item.id;

                        if (isEditingItem && reportEditingExpense) {
                          return (
                            <div key={item.id} className="py-2 space-y-1.5 bg-[#eff6ff]/50 px-1.5 rounded">
                              <div className="grid grid-cols-12 gap-1">
                                <input
                                  type="text"
                                  value={reportEditingExpense.day}
                                  onChange={(e) =>
                                    setReportEditingExpense((d) =>
                                      d ? { ...d, day: e.target.value } : d
                                    )
                                  }
                                  className="col-span-3 h-7 rounded border border-[#93c5fd] bg-white px-1.5 text-[12px]"
                                />
                                <input
                                  type="text"
                                  value={reportEditingExpense.content}
                                  onChange={(e) =>
                                    setReportEditingExpense((d) =>
                                      d ? { ...d, content: e.target.value } : d
                                    )
                                  }
                                  className="col-span-5 h-7 rounded border border-[#93c5fd] bg-white px-1.5 text-[12px]"
                                />
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={reportEditingExpense.amount}
                                  onChange={(e) =>
                                    setReportEditingExpense((d) =>
                                      d ? { ...d, amount: e.target.value } : d
                                    )
                                  }
                                  className="col-span-4 h-7 rounded border border-[#93c5fd] bg-white px-1.5 text-[12px] text-right font-semibold"
                                />
                              </div>
                              <div className="flex justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    updateReportDraft((prev) => ({
                                      ...prev,
                                      [kind]: prev[kind].map((x) =>
                                        x.id === item.id
                                          ? {
                                              ...x,
                                              day: reportEditingExpense.day.trim(),
                                              content: reportEditingExpense.content.trim(),
                                              amount: parseSafeNumber(reportEditingExpense.amount),
                                            }
                                          : x
                                      ),
                                    }));
                                    setReportEditingExpense(null);
                                  }}
                                  className="h-6 px-2 rounded bg-[#2563eb] text-white text-[11px] font-bold cursor-pointer"
                                >
                                  Lưu
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setReportEditingExpense(null)}
                                  className="h-6 px-2 rounded border border-[#cbd5e1] bg-white text-[11px] font-semibold text-[#475569] cursor-pointer"
                                >
                                  Hủy
                                </button>
                              </div>
                            </div>
                          );
                        }

                        return (
                          <div
                            key={item.id}
                            className="py-1.5 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              {item.day && (
                                <span className="text-[#64748b] mr-1.5 font-semibold tabular-nums whitespace-nowrap">
                                  {formatShiftDayFullDate(
                                    item.day,
                                    activeReportData.month,
                                    activeReportData.year
                                  )}
                                  :
                                </span>
                              )}
                              <span className="text-[#0f172a]">
                                {item.content || '(Chưa nhập)'}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-bold text-[#0f172a] tabular-nums">
                                {formatShiftAmount(item.amount)}
                              </span>
                              {isReportEditing && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setReportEditingExpense({
                                        kind,
                                        id: item.id,
                                        day: item.day,
                                        content: item.content,
                                        amount: item.amount !== 0 ? String(item.amount) : '',
                                      })
                                    }
                                    className="p-1 rounded text-[#475569] hover:text-[#2563eb] cursor-pointer"
                                    title="Sửa"
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateReportDraft((prev) => ({
                                        ...prev,
                                        [kind]: prev[kind].filter((x) => x.id !== item.id),
                                      }))
                                    }
                                    className="p-1 rounded text-[#64748b] hover:text-[#be123c] cursor-pointer"
                                    title="Xóa"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}

            <section
              className={`${
                mobileHistorySubView === 'cash' ? 'block' : 'hidden lg:block'
              } rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-3 sm:p-4 space-y-2 sm:space-y-2.5`}
            >
              <div className="flex items-center justify-between border-b border-[#f1f5f9] pb-2">
                <h3 className="text-[14px] font-extrabold text-[#0f172a]">Kiểm đếm & Quỹ lẻ</h3>
                <span className="text-[13.5px] font-extrabold text-[#1d4ed8] tabular-nums">
                  {formatShiftAmount(reportComputed.tienMatThucTe)}
                </span>
              </div>
              <div className="space-y-2.5 text-[12.5px]">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-[11px] font-bold uppercase text-[#64748b]">
                      Tiền mặt két ({formatShiftAmount(reportComputed.tongKiemDemTienMat)})
                    </p>
                    {isReportEditing && !reportAddingCash && (
                      <button
                        type="button"
                        onClick={() => {
                          setReportAddingCash(true);
                          setReportEditingCash(null);
                          setReportNewCash({ label: 'Tiền mặt két', expression: '' });
                        }}
                        className="text-[11px] font-bold text-[#2563eb] hover:underline cursor-pointer"
                      >
                        + Thêm
                      </button>
                    )}
                  </div>

                  {isReportEditing && reportAddingCash && (
                    <div className="mb-2 rounded-lg border border-[#93c5fd] bg-[#eff6ff]/60 p-2 space-y-1.5">
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          type="text"
                          value={reportNewCash.label}
                          onChange={(e) =>
                            setReportNewCash((d) => ({ ...d, label: e.target.value }))
                          }
                          placeholder="Tên mục"
                          className="h-7 rounded border border-[#cbd5e1] bg-white px-2 text-[12px]"
                        />
                        <input
                          type="text"
                          value={reportNewCash.expression}
                          onChange={(e) =>
                            setReportNewCash((d) => ({ ...d, expression: e.target.value }))
                          }
                          placeholder="Số tiền / 5000+2000"
                          className="h-7 rounded border border-[#cbd5e1] bg-white px-2 text-[12px] font-mono"
                        />
                      </div>
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const expr = reportNewCash.expression.trim();
                            const amount = evaluateCashExpression(expr);
                            if (expr || reportNewCash.label.trim()) {
                              updateReportDraft((prev) => ({
                                ...prev,
                                cashCounts: [
                                  ...prev.cashCounts,
                                  {
                                    id: makeLocalId('cash'),
                                    label: reportNewCash.label.trim() || 'Tiền mặt',
                                    expression: expr || '0',
                                    amount,
                                  },
                                ],
                              }));
                            }
                            setReportAddingCash(false);
                          }}
                          className="h-6 px-2.5 rounded bg-[#2563eb] text-white text-[11px] font-bold cursor-pointer"
                        >
                          Thêm
                        </button>
                        <button
                          type="button"
                          onClick={() => setReportAddingCash(false)}
                          className="h-6 px-2 rounded border border-[#cbd5e1] bg-white text-[11px] text-[#475569] cursor-pointer"
                        >
                          Hủy
                        </button>
                      </div>
                    </div>
                  )}

                  {activeReportData.cashCounts.filter(
                    (c) => isReportEditing || evaluateCashExpression(c.expression) !== 0
                  ).length === 0 ? (
                    <p className="text-[#94a3b8]">Chưa nhập.</p>
                  ) : (
                    activeReportData.cashCounts.map((c) => {
                      const val = evaluateCashExpression(c.expression);
                      if (!isReportEditing && val === 0 && !c.label.trim()) return null;

                      if (isReportEditing && reportEditingCash?.id === c.id) {
                        return (
                          <div key={c.id} className="py-1.5 space-y-1 bg-[#eff6ff]/50 px-1.5 rounded">
                            <div className="grid grid-cols-2 gap-1">
                              <input
                                type="text"
                                value={reportEditingCash.label}
                                onChange={(e) =>
                                  setReportEditingCash((d) =>
                                    d ? { ...d, label: e.target.value } : d
                                  )
                                }
                                className="h-7 rounded border border-[#93c5fd] bg-white px-1.5 text-[12px]"
                              />
                              <input
                                type="text"
                                value={reportEditingCash.expression}
                                onChange={(e) =>
                                  setReportEditingCash((d) =>
                                    d ? { ...d, expression: e.target.value } : d
                                  )
                                }
                                className="h-7 rounded border border-[#93c5fd] bg-white px-1.5 text-[12px] font-mono"
                              />
                            </div>
                            <div className="flex justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  const expr = reportEditingCash.expression.trim();
                                  updateReportDraft((prev) => ({
                                    ...prev,
                                    cashCounts: prev.cashCounts.map((x) =>
                                      x.id === c.id
                                        ? {
                                            ...x,
                                            label: reportEditingCash.label.trim() || x.label,
                                            expression: expr,
                                            amount: evaluateCashExpression(expr),
                                          }
                                        : x
                                    ),
                                  }));
                                  setReportEditingCash(null);
                                }}
                                className="h-6 px-2 rounded bg-[#2563eb] text-white text-[11px] font-bold cursor-pointer"
                              >
                                Lưu
                              </button>
                              <button
                                type="button"
                                onClick={() => setReportEditingCash(null)}
                                className="h-6 px-2 rounded border border-[#cbd5e1] bg-white text-[11px] text-[#475569] cursor-pointer"
                              >
                                Hủy
                              </button>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div key={c.id} className="flex items-center justify-between py-0.5 gap-1.5">
                          <span className="text-[#334155] truncate">{c.label || 'Tiền mặt'}</span>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="font-bold tabular-nums">{formatShiftAmount(val)}</span>
                            {isReportEditing && c.linkedSubmittedDay === undefined && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReportEditingCash({
                                      id: c.id,
                                      label: c.label,
                                      expression: c.expression,
                                    })
                                  }
                                  className="p-0.5 text-[#475569] hover:text-[#2563eb] cursor-pointer"
                                  title="Sửa"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateReportDraft((prev) => ({
                                      ...prev,
                                      cashCounts: prev.cashCounts.filter((x) => x.id !== c.id),
                                    }))
                                  }
                                  className="p-0.5 text-[#64748b] hover:text-[#be123c] cursor-pointer"
                                  title="Xóa"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="pt-2 border-t border-[#f1f5f9]">
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-[11px] font-bold uppercase text-[#64748b]">
                      Khoản quỹ lẻ ({formatShiftAmount(reportComputed.tongQuyLe)})
                    </p>
                    {isReportEditing && !reportAddingAdj && (
                      <button
                        type="button"
                        onClick={() => {
                          setReportAddingAdj(true);
                          setReportEditingAdj(null);
                          setReportNewAdj({ label: '', expression: '' });
                        }}
                        className="text-[11px] font-bold text-[#2563eb] hover:underline cursor-pointer"
                      >
                        + Thêm
                      </button>
                    )}
                  </div>

                  {isReportEditing && reportAddingAdj && (
                    <div className="mb-2 rounded-lg border border-[#93c5fd] bg-[#eff6ff]/60 p-2 space-y-1.5">
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          type="text"
                          value={reportNewAdj.label}
                          onChange={(e) =>
                            setReportNewAdj((d) => ({ ...d, label: e.target.value }))
                          }
                          placeholder="Tên khoản"
                          className="h-7 rounded border border-[#cbd5e1] bg-white px-2 text-[12px]"
                        />
                        <input
                          type="text"
                          value={reportNewAdj.expression}
                          onChange={(e) =>
                            setReportNewAdj((d) => ({ ...d, expression: e.target.value }))
                          }
                          placeholder="891+1104-995"
                          className="h-7 rounded border border-[#cbd5e1] bg-white px-2 text-[12px] font-mono"
                        />
                      </div>
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            const expr = reportNewAdj.expression.trim();
                            const amount = evaluateCashExpression(expr);
                            if (expr || reportNewAdj.label.trim()) {
                              updateReportDraft((prev) => ({
                                ...prev,
                                adjustments: [
                                  ...prev.adjustments,
                                  {
                                    id: makeLocalId('adj'),
                                    label: reportNewAdj.label.trim() || 'Khoản lẻ',
                                    expression: expr || '0',
                                    amount,
                                  },
                                ],
                              }));
                            }
                            setReportAddingAdj(false);
                          }}
                          className="h-6 px-2.5 rounded bg-[#2563eb] text-white text-[11px] font-bold cursor-pointer"
                        >
                          Thêm
                        </button>
                        <button
                          type="button"
                          onClick={() => setReportAddingAdj(false)}
                          className="h-6 px-2 rounded border border-[#cbd5e1] bg-white text-[11px] text-[#475569] cursor-pointer"
                        >
                          Hủy
                        </button>
                      </div>
                    </div>
                  )}

                  {activeReportData.adjustments.filter(
                    (a) => isReportEditing || evaluateCashExpression(a.expression) !== 0
                  ).length === 0 ? (
                    <p className="text-[#94a3b8]">Chưa nhập.</p>
                  ) : (
                    activeReportData.adjustments.map((a) => {
                      const val = evaluateCashExpression(a.expression);
                      if (!isReportEditing && val === 0 && !a.label.trim()) return null;

                      if (isReportEditing && reportEditingAdj?.id === a.id) {
                        return (
                          <div key={a.id} className="py-1.5 space-y-1 bg-[#eff6ff]/50 px-1.5 rounded">
                            <div className="grid grid-cols-2 gap-1">
                              <input
                                type="text"
                                value={reportEditingAdj.label}
                                onChange={(e) =>
                                  setReportEditingAdj((d) =>
                                    d ? { ...d, label: e.target.value } : d
                                  )
                                }
                                className="h-7 rounded border border-[#93c5fd] bg-white px-1.5 text-[12px]"
                              />
                              <input
                                type="text"
                                value={reportEditingAdj.expression}
                                onChange={(e) =>
                                  setReportEditingAdj((d) =>
                                    d ? { ...d, expression: e.target.value } : d
                                  )
                                }
                                className="h-7 rounded border border-[#93c5fd] bg-white px-1.5 text-[12px] font-mono"
                              />
                            </div>
                            <div className="flex justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  const expr = reportEditingAdj.expression.trim();
                                  updateReportDraft((prev) => ({
                                    ...prev,
                                    adjustments: prev.adjustments.map((x) =>
                                      x.id === a.id
                                        ? {
                                            ...x,
                                            label: reportEditingAdj.label.trim() || x.label,
                                            expression: expr,
                                            amount: evaluateCashExpression(expr),
                                          }
                                        : x
                                    ),
                                  }));
                                  setReportEditingAdj(null);
                                }}
                                className="h-6 px-2 rounded bg-[#2563eb] text-white text-[11px] font-bold cursor-pointer"
                              >
                                Lưu
                              </button>
                              <button
                                type="button"
                                onClick={() => setReportEditingAdj(null)}
                                className="h-6 px-2 rounded border border-[#cbd5e1] bg-white text-[11px] text-[#475569] cursor-pointer"
                              >
                                Hủy
                              </button>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div key={a.id} className="flex items-center justify-between py-0.5 gap-2">
                          <span className="text-[#334155] truncate">
                            {a.label || 'Khoản lẻ'}
                            {a.expression && a.expression !== String(val) && (
                              <span className="ml-1 text-[11px] text-[#94a3b8] font-mono">
                                ({a.expression})
                              </span>
                            )}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="font-bold tabular-nums">{formatShiftAmount(val)}</span>
                            {isReportEditing && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReportEditingAdj({
                                      id: a.id,
                                      label: a.label,
                                      expression: a.expression,
                                    })
                                  }
                                  className="p-0.5 text-[#475569] hover:text-[#2563eb] cursor-pointer"
                                  title="Sửa"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateReportDraft((prev) => ({
                                      ...prev,
                                      adjustments: prev.adjustments.filter((x) => x.id !== a.id),
                                    }))
                                  }
                                  className="p-0.5 text-[#64748b] hover:text-[#be123c] cursor-pointer"
                                  title="Xóa"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </section>
          </div>

          {/* Row 4 (Bottom on desktop, dedicated 'Phiếu ngày' tab on mobile) */}
          <div className={mobileReportSection === 'slip' ? 'block' : 'hidden lg:block'}>
            <ShiftCloseDailySlipCard
              year={activeReportData.year}
              month={activeReportData.month}
              monthId={monthId}
              dailyRows={reportComputed.daily}
              canEditPastDay={canEditFullReport}
              isSavingExternal={isSaving}
              onSaveDailySlip={handleSaveDailySlip}
            />
          </div>
      </div>
    </div>
  );
};
