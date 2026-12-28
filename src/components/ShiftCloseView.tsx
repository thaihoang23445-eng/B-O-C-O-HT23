import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Banknote,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardEdit,
  Download,
  FileSpreadsheet,
  FileUp,
  ImageDown,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
  Wallet,
  X,
} from 'lucide-react';
import { getPermissionsForRole, type AuthUser } from '../types/auth';
import type {
  ShiftCloseAdjustmentItem,
  ShiftCloseCashCountItem,
  ShiftCloseDailyEntry,
  ShiftCloseExpenseItem,
  ShiftCloseMonthData,
} from '../types/shiftClose';
import {
  computeShiftCloseSummary,
  createEmptyShiftCloseMonth,
  evaluateCashExpression,
  exportShiftCloseReportImage,
  exportSoQuyFormExcel,
  exportTiepQuyFormExcel,
  formatShiftAmount,
  formatShiftVndHint,
  isAllowedShiftCloseMonthId,
  listShiftCloseMonthsFromFloor,
  MIN_SHIFT_CLOSE_MONTH_ID,
  parseSafeNumber,
  parseSmartShiftCloseFile,
  readCachedShiftCloseMonth,
  readCachedShiftCloseMonthsIndex,
  saveShiftCloseMonthToCloud,
  subscribeShiftCloseIndex,
  subscribeShiftCloseMonth,
  type SalesStatementDaySummary,
} from '../services/shiftCloseApi';
import { formatMonthLabelVN, getCurrentMonthIdVN } from '../services/reportApi';
import { getTodayVN } from '../services/sheetsApi';
import { formatCloudSyncError } from '../firebase';

interface ShiftCloseViewProps {
  currentUser: AuthUser;
  canExportFunds?: boolean;
  canEditPastMonths?: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

type ShiftCloseSubTab = 'entry' | 'report';
type ExpenseTab = 'chiPhiKhac' | 'chiShip';
type CashToolTab = 'cash' | 'adjustments' | 'bills';
type MobileEntrySection = 'daily' | 'expense' | 'fund';
type MobileReportSection = 'summary' | 'days' | 'history';

const BILL_DENOMINATIONS = [500, 200, 100, 50, 20, 10, 5, 2, 1] as const;

function shiftMonthId(monthId: string, delta: number): string {
  const [y, m] = monthId.split('-').map(Number);
  if (!y || !m) return getCurrentMonthIdVN();
  const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
  const nextY = dt.getUTCFullYear();
  const nextM = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return `${nextY}-${nextM}`;
}

function getTodayDayOfMonth(monthId: string): number {
  const today = getTodayVN();
  if (today.startsWith(monthId)) {
    const d = Number(today.slice(8, 10));
    if (d >= 1 && d <= 31) return d;
  }
  return 1;
}

function formatDateVNDisplay(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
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

interface LastImportedStatement {
  fileName: string;
  monthId: string;
  days: SalesStatementDaySummary[];
  totalOrders: number;
  split24kToColF: boolean;
  previousSnapshot: ShiftCloseMonthData;
}

export const ShiftCloseView: React.FC<ShiftCloseViewProps> = ({
  currentUser,
  canExportFunds,
  canEditPastMonths,
  onNotify,
}) => {
  const userShiftPerms = useMemo(
    () => getPermissionsForRole(currentUser.role, currentUser.code, currentUser.name),
    [currentUser.role, currentUser.code, currentUser.name]
  );

  const canExportFundFiles = canExportFunds ?? userShiftPerms.canExportShiftCloseFunds;
  const canEditPast = canEditPastMonths ?? userShiftPerms.canEditPastShiftCloseMonths;

  const actor = useMemo(
    () => ({ code: currentUser.code, name: currentUser.name }),
    [currentUser.code, currentUser.name]
  );

  const [currentMonthId, setCurrentMonthId] = useState<string>(() => {
    const nowM = getCurrentMonthIdVN();
    return isAllowedShiftCloseMonthId(nowM) ? nowM : MIN_SHIFT_CLOSE_MONTH_ID;
  });
  const [activeSubTab, setActiveSubTab] = useState<ShiftCloseSubTab>('entry');
  const [mobileEntrySection, setMobileEntrySection] = useState<MobileEntrySection>('daily');
  const [mobileReportSection, setMobileReportSection] = useState<MobileReportSection>('summary');
  const [monthId, setMonthId] = useState<string>(() => {
    const nowM = getCurrentMonthIdVN();
    return isAllowedShiftCloseMonthId(nowM) ? nowM : MIN_SHIFT_CLOSE_MONTH_ID;
  });
  const [isPastMonthEditUnlocked, setIsPastMonthEditUnlocked] = useState(false);
  const pastMonthEditSnapshotRef = useRef<ShiftCloseMonthData | null>(null);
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
  const [selectedDay, setSelectedDay] = useState<number>(() =>
    getTodayDayOfMonth(getCurrentMonthIdVN())
  );
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isExportingImage, setIsExportingImage] = useState(false);
  const [isExportingSoQuy, setIsExportingSoQuy] = useState(false);
  const [isExportingTiepQuy, setIsExportingTiepQuy] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [showOnlyActiveDays, setShowOnlyActiveDays] = useState(true);
  const [dayPickerOpen, setDayPickerOpen] = useState(false);

  // Tồn đầu kỳ edit/cancel/delete state (Hình 5)
  const [editingTonDauKy, setEditingTonDauKy] = useState(false);
  const [tonDauKyDraft, setTonDauKyDraft] = useState('');

  // Expense tab + Add/Edit/Cancel state (Hình 4 — bỏ ô tick)
  const [expenseTab, setExpenseTab] = useState<ExpenseTab>('chiPhiKhac');
  const [newExpDay, setNewExpDay] = useState<string>(() =>
    String(getTodayDayOfMonth(getCurrentMonthIdVN()))
  );
  const [newExpContent, setNewExpContent] = useState('');
  const [newExpAmount, setNewExpAmount] = useState('');
  const [editingExpId, setEditingExpId] = useState<string | null>(null);
  const [expDraft, setExpDraft] = useState<{ day: string; content: string; amount: string }>({
    day: '',
    content: '',
    amount: '',
  });

  // Cash & Adjustments Add/Edit/Cancel state (Hình 3 & Hình 5)
  const [cashToolTab, setCashToolTab] = useState<CashToolTab>('cash');
  const [addingCash, setAddingCash] = useState(false);
  const [newCashDraft, setNewCashDraft] = useState({ label: '', expression: '' });
  const [editingCashId, setEditingCashId] = useState<string | null>(null);
  const [editCashDraft, setEditCashDraft] = useState({ label: '', expression: '' });

  const [addingAdj, setAddingAdj] = useState(false);
  const [newAdjDraft, setNewAdjDraft] = useState({ label: '', expression: '' });
  const [editingAdjId, setEditingAdjId] = useState<string | null>(null);
  const [editAdjDraft, setEditAdjDraft] = useState({ label: '', expression: '' });

  // Bill counter + Target selector (Hình 5)
  const [billCounts, setBillCounts] = useState<Record<number, string>>({});
  const [billTargetId, setBillTargetId] = useState<string>('__new__');

  // Smart sales statement import feedback
  const [lastImport, setLastImport] = useState<LastImportedStatement | null>(null);
  const [showImportedOrders, setShowImportedOrders] = useState(false);
  const [autoFilledFieldsByDay, setAutoFilledFieldsByDay] = useState<Record<number, Set<string>>>(
    {}
  );

  const isDirtyRef = useRef(isDirty);
  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  const skipHydrateMonthRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setNewExpDay(String(selectedDay));
  }, [selectedDay]);

  // Keep billTargetId valid whenever cashCounts changes
  useEffect(() => {
    if (
      billTargetId !== '__new__' &&
      billTargetId !== '__replace_details__' &&
      !monthData.cashCounts.some((c) => c.id === billTargetId)
    ) {
      setBillTargetId(monthData.cashCounts[0]?.id || '__new__');
    }
  }, [monthData.cashCounts, billTargetId]);

  // Track VN calendar month rollover live so past months automatically become read-only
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
  const isReadOnly = isPastMonth && (!canEditPast || !isPastMonthEditUnlocked);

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
    setIsPastMonthEditUnlocked(false);
    pastMonthEditSnapshotRef.current = null;
    setMonthId(targetMonth);
  };

  const handleUnlockPastMonthEdit = () => {
    if (!isPastMonth || !canEditPast) return;
    pastMonthEditSnapshotRef.current = monthData;
    setIsPastMonthEditUnlocked(true);
    if (activeSubTab === 'report') {
      setActiveSubTab('entry');
    }
  };

  const handleCancelPastMonthEdit = () => {
    if (isDirty && pastMonthEditSnapshotRef.current) {
      setMonthData(pastMonthEditSnapshotRef.current);
      setIsDirty(false);
    }
    setEditingTonDauKy(false);
    setEditingExpId(null);
    setEditingCashId(null);
    setEditingAdjId(null);
    setAddingCash(false);
    setAddingAdj(false);
    setIsPastMonthEditUnlocked(false);
    pastMonthEditSnapshotRef.current = null;
  };

  useEffect(() => {
    if (isReadOnly && cashToolTab === 'bills') {
      setCashToolTab('cash');
    }
  }, [isReadOnly, cashToolTab]);

  // Subscribe to available months index (filtered >= 2026-12)
  useEffect(() => {
    const unsub = subscribeShiftCloseIndex((months) => {
      setAvailableMonths((prev) =>
        listShiftCloseMonthsFromFloor(currentMonthId, [...months, ...prev, monthId])
      );
    });
    return () => unsub();
  }, [monthId, currentMonthId]);

  // Hydrate immediately from cache + subscribe to live Firestore updates for selected month
  useEffect(() => {
    setIsPastMonthEditUnlocked(false);
    pastMonthEditSnapshotRef.current = null;
    if (skipHydrateMonthRef.current === monthId) {
      skipHydrateMonthRef.current = null;
    } else {
      const cached = readCachedShiftCloseMonth(monthId, actor);
      const next = cached || createEmptyShiftCloseMonth(monthId, actor);
      setMonthData(next);
      setSelectedDay(getTodayDayOfMonth(monthId));
      setIsDirty(false);
      setLastImport(null);
      setAutoFilledFieldsByDay({});
      setEditingTonDauKy(false);
      setEditingExpId(null);
      setEditingCashId(null);
      setEditingAdjId(null);
      setAddingCash(false);
      setAddingAdj(false);
      setBillTargetId(next.cashCounts[0]?.id || '__new__');
    }

    const unsub = subscribeShiftCloseMonth(monthId, (cloudData) => {
      if (!cloudData) return;
      if (isDirtyRef.current) return;
      setMonthData(cloudData);
    });
    return () => unsub();
  }, [monthId, actor]);

  const computed = useMemo(() => computeShiftCloseSummary(monthData), [monthData]);
  const selectedDayComputed = computed.daily[selectedDay - 1] || computed.daily[0];
  const selectedDayEntry = monthData.dailyEntries[selectedDay - 1] || monthData.dailyEntries[0];
  const activeAutoFilledFields = autoFilledFieldsByDay[selectedDay];

  const activeDaysList = useMemo(
    () => computed.daily.filter((d) => d.hasAnyValue).map((d) => d.day),
    [computed.daily]
  );

  const pendingSubmissionDays = useMemo(
    () => computed.daily.filter((d) => d.isPendingSubmission),
    [computed.daily]
  );

  const submittedHistoryDays = useMemo(
    () => computed.daily.filter((d) => d.submitted && (d.submittedAmount || d.pendingAmount) > 0),
    [computed.daily]
  );

  const updateMonth = (updater: (prev: ShiftCloseMonthData) => ShiftCloseMonthData) => {
    if (isReadOnly) return;
    setMonthData((prev) => updater(prev));
    setIsDirty(true);
  };

  const updateDailyField = <K extends keyof ShiftCloseDailyEntry>(
    day: number,
    field: K,
    value: ShiftCloseDailyEntry[K]
  ) => {
    if (isReadOnly) return;
    updateMonth((prev) => ({
      ...prev,
      dailyEntries: prev.dailyEntries.map((row) =>
        row.day === day ? { ...row, [field]: value } : row
      ),
    }));
  };

  // ==================== REMITTANCE ("ĐÃ NỘP") WORKFLOW ====================
  const handleMarkDaySubmitted = (day: number, amount: number) => {
    if (isReadOnly || amount <= 0) return;
    const nowIso = new Date().toISOString();
    const todayVN = getTodayVN();
    updateMonth((prev) => {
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
      // Deduct the remitted cash from Quỹ tiền mặt (clean linked entry so undo restores seamlessly)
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
    onNotify(
      'success',
      `Đã ghi nhận nộp ${formatShiftAmount(amount)} (ngày ${day}/${String(monthData.month).padStart(2, '0')}) vào lịch sử Thông tin đầy đủ và trừ khỏi quỹ tiền mặt.`
    );
  };

  const handleUndoDaySubmitted = (day: number) => {
    if (isReadOnly) return;
    updateMonth((prev) => ({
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
    onNotify('success', `Đã hoàn tác trạng thái nộp tiền ngày ${day}.`);
  };

  // ==================== SMART FILE IMPORT ====================
  const applySalesDaysToMonth = (
    baseMonth: ShiftCloseMonthData,
    days: SalesStatementDaySummary[],
    split24kToColF: boolean
  ): { nextData: ShiftCloseMonthData; filledMap: Record<number, Set<string>> } => {
    const dayByNum = new Map<number, SalesStatementDaySummary>();
    const filledMap: Record<number, Set<string>> = {};

    for (const d of days) {
      if (d.monthId === baseMonth.monthId) {
        dayByNum.set(d.day, d);
        const set = new Set<string>();
        if (d.doanhThu !== 0) set.add('doanhThu');
        if (d.caThe !== 0) set.add('caThe');
        if (d.ckQrMb !== 0) set.add('ckQrMb');
        if (d.traCoc !== 0) set.add('traCoc');
        if (d.muaLaiTm !== 0) set.add('muaLaiTm');
        if (split24kToColF && d.tm24k !== 0) set.add('tm24k');
        filledMap[d.day] = set;
      }
    }

    const lastDay = days[days.length - 1];
    const nextReportDate = lastDay
      ? `${lastDay.monthId}-${String(lastDay.day).padStart(2, '0')}`
      : baseMonth.reportDate;

    const nextData: ShiftCloseMonthData = {
      ...baseMonth,
      reportDate: nextReportDate,
      dailyEntries: baseMonth.dailyEntries.map((row) => {
        const imported = dayByNum.get(row.day);
        if (!imported) return row;
        return {
          ...row,
          doanhThu: imported.doanhThu,
          caThe: imported.caThe,
          ckQrMb: imported.ckQrMb,
          traCoc: imported.traCoc,
          muaLaiTm: imported.muaLaiTm,
          tm24k: split24kToColF ? imported.tm24k : 0,
        };
      }),
    };

    return { nextData, filledMap };
  };

  const processUploadedFile = async (file: File) => {
    if (isReadOnly) {
      onNotify(
        'error',
        canEditPast
          ? 'Tháng trước đang ở chế độ chỉ xem. Vui lòng nhấn nút "Chỉnh sửa" trước khi nhập file.'
          : 'Tháng trước đang ở chế độ chỉ xem, bạn không có quyền chỉnh sửa.'
      );
      return;
    }
    setIsImporting(true);
    try {
      const result = await parseSmartShiftCloseFile(file, monthId, selectedDay, actor);

      if (result.kind === 'so_quy_workbook') {
        const parsed = result.monthData;
        setMonthData(parsed);
        setIsDirty(true);
        setLastImport(null);
        setAutoFilledFieldsByDay({});
        const lastActive = [...parsed.dailyEntries]
          .reverse()
          .find((d) => d.doanhThu !== 0 || d.muaLaiTm !== 0 || d.tiepQuy !== 0);
        if (lastActive) setSelectedDay(lastActive.day);
        onNotify(
          'success',
          `Đã nhập toàn bộ Sổ Quỹ từ "${file.name}". Nhấn "Lưu kết ca" để đồng bộ.`
        );
        return;
      }

      const targetMonthId = result.primaryMonthId;
      if (!isAllowedShiftCloseMonthId(targetMonthId)) {
        onNotify(
          'error',
          `File bảng kê thuộc ${formatMonthLabelVN(targetMonthId)} (trước Tháng 12/2026) nên không được lưu trữ.`
        );
        return;
      }
      if (targetMonthId < currentMonthId && (!canEditPast || (targetMonthId !== monthId))) {
        onNotify(
          'error',
          canEditPast
            ? `File bảng kê thuộc ${formatMonthLabelVN(targetMonthId)}. Vui lòng chọn đúng tháng đó và nhấn "Chỉnh sửa" trước khi nhập file.`
            : `File bảng kê thuộc tháng trước (${formatMonthLabelVN(targetMonthId)}) đang ở chế độ chỉ xem.`
        );
        return;
      }
      const baseMonth =
        targetMonthId === monthId
          ? monthData
          : readCachedShiftCloseMonth(targetMonthId, actor) ||
            createEmptyShiftCloseMonth(targetMonthId, actor);

      const defaultSplit24k = true;
      const { nextData, filledMap } = applySalesDaysToMonth(
        baseMonth,
        result.days,
        defaultSplit24k
      );

      if (targetMonthId !== monthId) {
        skipHydrateMonthRef.current = targetMonthId;
        setMonthId(targetMonthId);
      }

      setMonthData(nextData);
      setIsDirty(true);
      setAutoFilledFieldsByDay(filledMap);
      setLastImport({
        fileName: result.fileName,
        monthId: targetMonthId,
        days: result.days,
        totalOrders: result.totalOrders,
        split24kToColF: defaultSplit24k,
        previousSnapshot: baseMonth,
      });
      setShowImportedOrders(false);

      const focusDay = result.days.find((d) => d.monthId === targetMonthId)?.day;
      if (focusDay) setSelectedDay(focusDay);

      const daysLabel = result.days
        .map((d) => `${String(d.day).padStart(2, '0')}/${d.monthId.slice(5, 7)}`)
        .join(', ');
      onNotify(
        'success',
        `Đã tự động điền ${result.totalOrders} đơn hàng vào ngày ${daysLabel}.`
      );
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Không thể đọc file. Vui lòng kiểm tra định dạng file.'
      );
    } finally {
      setIsImporting(false);
    }
  };

  const handleToggleSplit24k = (nextSplit: boolean) => {
    if (!lastImport) return;
    const { nextData, filledMap } = applySalesDaysToMonth(
      monthData,
      lastImport.days,
      nextSplit
    );
    setMonthData(nextData);
    setAutoFilledFieldsByDay(filledMap);
    setLastImport({ ...lastImport, split24kToColF: nextSplit });
    setIsDirty(true);
  };

  const handleUndoLastImport = () => {
    if (!lastImport) return;
    setMonthData(lastImport.previousSnapshot);
    setLastImport(null);
    setAutoFilledFieldsByDay({});
    onNotify('success', 'Đã hoàn tác dữ liệu vừa nhập từ file.');
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void processUploadedFile(file);
  };

  const handleDropFile = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processUploadedFile(file);
  };

  // ==================== SAVE / COPY / EXPORT ====================
  const handleSave = async (switchToReportAfter = false) => {
    if (isSaving || isReadOnly) return;
    setIsSaving(true);
    try {
      const saved = await saveShiftCloseMonthToCloud(
        monthData,
        actor,
        `Tháng ${String(monthData.month).padStart(2, '0')}/${monthData.year} · Tồn cuối kỳ: ${formatShiftAmount(computed.tonCuoiKy)}`
      );
      setMonthData(saved);
      setIsDirty(false);
      if (isPastMonth) {
        pastMonthEditSnapshotRef.current = saved;
        setIsPastMonthEditUnlocked(false);
      }
      onNotify(
        'success',
        `Đã lưu dữ liệu Kết ca tháng ${String(saved.month).padStart(2, '0')}/${saved.year}.`
      );
      if (switchToReportAfter) {
        setActiveSubTab('report');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể lưu dữ liệu Kết ca lên máy chủ.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportReportImage = async () => {
    if (isExportingImage) return;
    setIsExportingImage(true);
    try {
      const fileName = await exportShiftCloseReportImage(monthData, computed, currentUser.name);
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
      const fileName = await exportSoQuyFormExcel(monthData, computed);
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
      const fileName = await exportTiepQuyFormExcel(monthData, computed);
      onNotify('success', `Đã xuất file Sổ tiếp quỹ "${fileName}".`);
    } catch {
      onNotify('error', 'Không thể xuất file Sổ tiếp quỹ.');
    } finally {
      setIsExportingTiepQuy(false);
    }
  };

  // ==================== EXPENSE ADD / EDIT / DELETE / CANCEL (Hình 4) ====================
  const handleQuickAddExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseSafeNumber(newExpAmount);
    const content = newExpContent.trim();
    if (!content && amount === 0) return;
    const nextItem: ShiftCloseExpenseItem = {
      id: makeLocalId(expenseTab === 'chiPhiKhac' ? 'cp' : 'ship'),
      day: newExpDay.trim() || String(selectedDay),
      content: content || (expenseTab === 'chiShip' ? 'Chi ship' : 'Chi phí khác'),
      amount,
      checked: false,
    };
    updateMonth((prev) => ({ ...prev, [expenseTab]: [...prev[expenseTab], nextItem] }));
    setNewExpContent('');
    setNewExpAmount('');
  };

  const startEditExpense = (item: ShiftCloseExpenseItem) => {
    setEditingExpId(item.id);
    setExpDraft({
      day: item.day,
      content: item.content,
      amount: item.amount !== 0 ? String(item.amount) : '',
    });
  };

  const saveEditExpense = () => {
    if (!editingExpId) return;
    updateMonth((prev) => ({
      ...prev,
      [expenseTab]: prev[expenseTab].map((item) =>
        item.id === editingExpId
          ? {
              ...item,
              day: expDraft.day.trim(),
              content: expDraft.content.trim(),
              amount: parseSafeNumber(expDraft.amount),
            }
          : item
      ),
    }));
    setEditingExpId(null);
  };

  const removeExpense = (kind: ExpenseTab, id: string) => {
    if (editingExpId === id) setEditingExpId(null);
    updateMonth((prev) => ({
      ...prev,
      [kind]: prev[kind].filter((item) => item.id !== id),
    }));
  };

  // ==================== CASH COUNT ADD / EDIT / DELETE / CANCEL (Hình 3 & 5) ====================
  const commitNewCash = () => {
    const label = newCashDraft.label.trim() || `Tiền mặt ${monthData.cashCounts.length + 1}`;
    const expr = newCashDraft.expression.trim();
    const amount = evaluateCashExpression(expr);
    if (!expr && !newCashDraft.label.trim()) {
      setAddingCash(false);
      return;
    }
    const next: ShiftCloseCashCountItem = {
      id: makeLocalId('cash'),
      label,
      expression: expr || '0',
      amount,
    };
    updateMonth((prev) => ({ ...prev, cashCounts: [...prev.cashCounts, next] }));
    setNewCashDraft({ label: '', expression: '' });
    setAddingCash(false);
  };

  const startEditCash = (item: ShiftCloseCashCountItem) => {
    setEditingCashId(item.id);
    setEditCashDraft({ label: item.label, expression: item.expression });
  };

  const saveEditCash = () => {
    if (!editingCashId) return;
    const expr = editCashDraft.expression.trim();
    updateMonth((prev) => ({
      ...prev,
      cashCounts: prev.cashCounts.map((item) =>
        item.id === editingCashId
          ? {
              ...item,
              label: editCashDraft.label.trim() || item.label,
              expression: expr,
              amount: evaluateCashExpression(expr),
            }
          : item
      ),
    }));
    setEditingCashId(null);
  };

  const removeCashCount = (id: string) => {
    if (editingCashId === id) setEditingCashId(null);
    updateMonth((prev) => ({
      ...prev,
      cashCounts: prev.cashCounts.filter((item) => item.id !== id),
    }));
  };

  // ==================== ADJUSTMENTS ADD / EDIT / DELETE / CANCEL (Hình 3) ====================
  const commitNewAdj = () => {
    const label = newAdjDraft.label.trim() || `Khoản ${monthData.adjustments.length + 1}`;
    const expr = newAdjDraft.expression.trim();
    const amount = evaluateCashExpression(expr);
    if (!expr && !newAdjDraft.label.trim()) {
      setAddingAdj(false);
      return;
    }
    const next: ShiftCloseAdjustmentItem = {
      id: makeLocalId('adj'),
      label,
      expression: expr || '0',
      amount,
    };
    updateMonth((prev) => ({ ...prev, adjustments: [...prev.adjustments, next] }));
    setNewAdjDraft({ label: '', expression: '' });
    setAddingAdj(false);
  };

  const startEditAdj = (item: ShiftCloseAdjustmentItem) => {
    setEditingAdjId(item.id);
    setEditAdjDraft({ label: item.label, expression: item.expression });
  };

  const saveEditAdj = () => {
    if (!editingAdjId) return;
    const expr = editAdjDraft.expression.trim();
    updateMonth((prev) => ({
      ...prev,
      adjustments: prev.adjustments.map((item) =>
        item.id === editingAdjId
          ? {
              ...item,
              label: editAdjDraft.label.trim() || item.label,
              expression: expr,
              amount: evaluateCashExpression(expr),
            }
          : item
      ),
    }));
    setEditingAdjId(null);
  };

  const removeAdjustment = (id: string) => {
    if (editingAdjId === id) setEditingAdjId(null);
    updateMonth((prev) => ({
      ...prev,
      adjustments: prev.adjustments.filter((item) => item.id !== id),
    }));
  };

  // ==================== BILL COUNTER WITH TARGET SELECTOR (Hình 5) ====================
  const billCounterTotal = useMemo(() => {
    let sum = 0;
    for (const denom of BILL_DENOMINATIONS) {
      const qty = Math.max(0, Math.trunc(Number(billCounts[denom]) || 0));
      sum += denom * qty;
    }
    return sum;
  }, [billCounts]);

  const applyBillCounterToCash = () => {
    if (billCounterTotal <= 0) return;

    if (billTargetId === '__replace_details__') {
      const items: ShiftCloseCashCountItem[] = [];
      for (const denom of BILL_DENOMINATIONS) {
        const qty = Math.max(0, Math.trunc(Number(billCounts[denom]) || 0));
        if (qty > 0) {
          const sub = denom * qty;
          items.push({
            id: makeLocalId(`bill_${denom}`),
            label: `Tờ ${denom}k × ${qty}`,
            expression: String(sub),
            amount: sub,
          });
        }
      }
      if (items.length === 0) return;
      updateMonth((prev) => ({
        ...prev,
        // Preserve any linked submitted-day deductions while replacing regular counts
        cashCounts: [
          ...items,
          ...prev.cashCounts.filter((c) => c.linkedSubmittedDay !== undefined),
        ],
      }));
      setCashToolTab('cash');
      onNotify(
        'success',
        `Đã tách chi tiết các mệnh giá vào Tiền mặt (Tổng: ${formatShiftAmount(billCounterTotal)}).`
      );
      return;
    }

    if (billTargetId === '__new__') {
      const newItem: ShiftCloseCashCountItem = {
        id: makeLocalId('cash_bill'),
        label: `Kiểm đếm tiền mặt (${formatDateVNDisplay(monthData.reportDate)})`,
        expression: String(billCounterTotal),
        amount: billCounterTotal,
      };
      updateMonth((prev) => ({ ...prev, cashCounts: [...prev.cashCounts, newItem] }));
      setCashToolTab('cash');
      onNotify(
        'success',
        `Đã thêm mục mới vào Tiền mặt: ${formatShiftAmount(billCounterTotal)}.`
      );
      return;
    }

    // Apply directly into the selected existing cash item!
    const targetItem = monthData.cashCounts.find((c) => c.id === billTargetId);
    if (!targetItem) return;
    updateMonth((prev) => ({
      ...prev,
      cashCounts: prev.cashCounts.map((c) =>
        c.id === billTargetId
          ? { ...c, expression: String(billCounterTotal), amount: billCounterTotal }
          : c
      ),
    }));
    setCashToolTab('cash');
    onNotify(
      'success',
      `Đã áp dụng ${formatShiftAmount(billCounterTotal)} vào "${targetItem.label}".`
    );
  };

  // ==================== DISPLAY COMPUTED HELPERS ====================
  const displayedDailyRows = useMemo(() => {
    if (!showOnlyActiveDays) return computed.daily;
    const active = computed.daily.filter((d) => d.hasAnyValue);
    return active.length > 0 ? active : computed.daily.slice(0, 7);
  }, [computed.daily, showOnlyActiveDays]);

  const isSoQuyMatched = Math.abs(computed.chenhLechSoQuy) < 0.001;
  const isBcMatched = Math.abs(computed.bcChenhLech) < 0.001;

  const diffSoQuyTone = isSoQuyMatched
    ? 'text-[#047857]'
    : computed.chenhLechSoQuy > 0
    ? 'text-[#1d4ed8]'
    : 'text-[#be123c]';

  const diffBcTone = isBcMatched ? 'text-[#047857]' : 'text-[#b45309]';

  const importedDayForSelected = lastImport?.days.find(
    (d) => d.monthId === monthId && d.day === selectedDay
  );

  const currentExpenses = monthData[expenseTab];
  const regularCashCounts = monthData.cashCounts.filter((c) => c.linkedSubmittedDay === undefined);

  return (
    <div className="space-y-3 pb-4">
      {/* Hidden Universal File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.xlsx,.xls,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,*/*"
        className="hidden"
        onChange={handleFileInputChange}
      />

      {/* Top Navigation Bar (Compact 2-row on Mobile, Single-row on Desktop) */}
      <div className="rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-2 sm:p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2">
        <div className="flex items-center justify-between gap-1.5">
          <div
            role="tablist"
            aria-label="Chuyển mục Kết ca"
            className="flex-1 lg:flex-initial inline-grid grid-cols-2 lg:inline-flex items-center gap-1 rounded-xl bg-[#f1f5f9] p-0.5 sm:p-1 border border-[#e2e8f0]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'entry'}
              onClick={() => setActiveSubTab('entry')}
              className={`min-h-[34px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 sm:px-3.5 py-1 text-[12.5px] sm:text-[13px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeSubTab === 'entry'
                  ? 'bg-[#2563eb] text-white shadow-xs'
                  : 'text-[#475569] hover:text-[#0f172a]'
              }`}
            >
              <ClipboardEdit className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span>Nhập dữ liệu</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === 'report'}
              onClick={() => setActiveSubTab('report')}
              className={`min-h-[34px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 sm:px-3.5 py-1 text-[12.5px] sm:text-[13px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                activeSubTab === 'report'
                  ? 'bg-[#2563eb] text-white shadow-xs'
                  : 'text-[#475569] hover:text-[#0f172a]'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span>Thông tin đầy đủ</span>
            </button>
          </div>

          {/* Mobile quick Save or Unlock Edit right next to tabs */}
          {!isReadOnly ? (
            <button
              type="button"
              onClick={() => void handleSave(false)}
              disabled={isSaving}
              className={`lg:hidden h-[36px] inline-flex items-center gap-1 rounded-xl px-3 text-[12px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                isDirty
                  ? 'bg-[#2563eb] hover:bg-[#1d4ed8]'
                  : 'bg-[#0f172a] hover:bg-[#1e293b]'
              }`}
            >
              {isSaving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{isSaving ? '...' : isDirty ? 'Lưu *' : 'Đã lưu'}</span>
            </button>
          ) : canEditPast ? (
            <button
              type="button"
              onClick={handleUnlockPastMonthEdit}
              className="lg:hidden h-[36px] inline-flex items-center gap-1 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-3 text-[12px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Chỉnh sửa</span>
            </button>
          ) : (
            <span className="lg:hidden h-[36px] inline-flex items-center gap-1 rounded-xl border border-[#fde68a] bg-[#fffbeb] px-2.5 text-[11.5px] font-bold text-[#92400e] whitespace-nowrap shrink-0">
              <Lock className="w-3.5 h-3.5" />
              <span>Chỉ xem</span>
            </span>
          )}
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
                    {m < currentMonthId ? ' (Chỉ xem)' : ''}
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

            {!isReadOnly ? (
              <button
                type="button"
                onClick={() => void handleSave(false)}
                disabled={isSaving}
                className={`hidden lg:inline-flex h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-[12.5px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap ${
                  isDirty
                    ? 'bg-[#2563eb] hover:bg-[#1d4ed8]'
                    : 'bg-[#0f172a] hover:bg-[#1e293b]'
                }`}
              >
                {isSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>{isSaving ? 'Đang lưu...' : isDirty ? 'Lưu kết ca *' : 'Đã lưu'}</span>
              </button>
            ) : canEditPast ? (
              <button
                type="button"
                onClick={handleUnlockPastMonthEdit}
                className="hidden lg:inline-flex h-[38px] items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-3.5 text-[12.5px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Chỉnh sửa</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {/* PAST-MONTH ARCHIVE READ-ONLY / EDIT UNLOCK BANNER */}
      {isPastMonth && (
        <div
          className={`rounded-xl sm:rounded-2xl border px-3 py-2.5 sm:px-4 sm:py-3 flex flex-wrap items-center justify-between gap-2.5 ${
            isReadOnly
              ? 'border-[#fde68a] bg-[#fffbeb] text-[#92400e]'
              : 'border-[#93c5fd] bg-[#eff6ff] text-[#1e3a8a]'
          }`}
        >
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                isReadOnly ? 'bg-[#fef3c7] text-[#b45309]' : 'bg-[#dbeafe] text-[#1d4ed8]'
              }`}
            >
              {isReadOnly ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <p className="text-[12.5px] sm:text-[13.5px] font-extrabold leading-snug">
                {isReadOnly
                  ? `${formatMonthLabelVN(monthId)} — Chế độ chỉ xem`
                  : `Đang chỉnh sửa ${formatMonthLabelVN(monthId)}`}
              </p>
              <p className="text-[11.5px] sm:text-[12px] opacity-90 leading-snug">
                {isReadOnly
                  ? canEditPast
                    ? 'Dữ liệu tháng trước đã khóa để bảo toàn sổ quỹ. Bấm "Chỉnh sửa" nếu cần điều chỉnh.'
                    : 'Dữ liệu tháng trước chỉ xem lại. Chỉ Admin, Lâm Đạo Thắng và Võ Hồng Thu được chỉnh sửa.'
                  : 'Sau khi chỉnh sửa xong, bấm "Lưu thay đổi" để cập nhật và khóa lại chế độ chỉ xem.'}
              </p>
            </div>
          </div>

          {canEditPast && (
            <div className="flex items-center gap-1.5 shrink-0">
              {isReadOnly ? (
                <button
                  type="button"
                  onClick={handleUnlockPastMonthEdit}
                  className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[12.5px] font-bold shadow-xs transition-colors cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Chỉnh sửa</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void handleSave(false)}
                    disabled={isSaving}
                    className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[12.5px] font-bold shadow-xs transition-colors cursor-pointer"
                  >
                    {isSaving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    <span>{isSaving ? 'Đang lưu...' : 'Lưu thay đổi'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelPastMonthEdit}
                    disabled={isSaving}
                    className="h-9 px-3 inline-flex items-center gap-1 rounded-xl border border-[#bfdbfe] bg-white hover:bg-[#f8fafc] text-[#334155] text-[12.5px] font-semibold transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Hủy</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 1: NHẬP DỮ LIỆU ==================== */}
      {activeSubTab === 'entry' && (
        <div className="space-y-2.5 sm:space-y-3">
          {/* MOBILE LIVE SUMMARY STRIP + 3-PANEL ZERO-SCROLL SWITCHER */}
          <div className="lg:hidden space-y-2">
            <button
              type="button"
              onClick={() => setMobileEntrySection('fund')}
              className="w-full rounded-xl border border-[#e2e8f0] bg-white px-2.5 py-2 grid grid-cols-3 divide-x divide-[#e2e8f0] text-left tabular-nums active:bg-[#f8fafc]"
            >
              <div className="pr-2">
                <span className="block text-[10px] font-semibold text-[#64748b]">Tồn quỹ</span>
                <span className="block text-[13.5px] font-extrabold text-[#0f172a] truncate">
                  {formatShiftAmount(computed.tonCuoiKy)}
                </span>
              </div>
              <div className="px-2">
                <span className="block text-[10px] font-semibold text-[#64748b]">Tiền mặt</span>
                <span className="block text-[13.5px] font-extrabold text-[#1d4ed8] truncate">
                  {formatShiftAmount(computed.tienMatThucTe)}
                </span>
              </div>
              <div className="pl-2">
                <span className="block text-[10px] font-semibold text-[#64748b]">Lệch SQ / PM</span>
                <span className={`block text-[13.5px] font-extrabold truncate ${diffSoQuyTone}`}>
                  {formatShiftAmount(computed.chenhLechSoQuy)}
                  <span className="text-[#94a3b8] font-normal mx-0.5">/</span>
                  <span className={diffBcTone}>{formatShiftAmount(computed.bcChenhLech)}</span>
                </span>
              </div>
            </button>

            <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#f1f5f9] p-1 border border-[#e2e8f0]">
              <button
                type="button"
                onClick={() => setMobileEntrySection('daily')}
                className={`h-9 rounded-lg text-[12px] font-bold transition-all cursor-pointer flex items-center justify-center gap-1 ${
                  mobileEntrySection === 'daily'
                    ? 'bg-white text-[#2563eb] shadow-xs'
                    : 'text-[#475569]'
                }`}
              >
                <span>Bán hàng</span>
                <span className="text-[10.5px] px-1 py-0.5 rounded bg-[#eff6ff] text-[#1d4ed8] tabular-nums">
                  N{selectedDay}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setMobileEntrySection('expense')}
                className={`h-9 rounded-lg text-[12px] font-bold transition-all cursor-pointer flex items-center justify-center gap-1 ${
                  mobileEntrySection === 'expense'
                    ? 'bg-white text-[#2563eb] shadow-xs'
                    : 'text-[#475569]'
                }`}
              >
                <span>Chi phí</span>
                {computed.chiKhacTrongKy > 0 && (
                  <span className="text-[10.5px] text-[#64748b] tabular-nums">
                    ({formatShiftAmount(computed.chiKhacTrongKy)})
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setMobileEntrySection('fund')}
                className={`h-9 rounded-lg text-[12px] font-bold transition-all cursor-pointer flex items-center justify-center gap-1 ${
                  mobileEntrySection === 'fund'
                    ? 'bg-white text-[#2563eb] shadow-xs'
                    : 'text-[#475569]'
                }`}
              >
                <span>Két & Chốt</span>
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isSoQuyMatched && isBcMatched ? 'bg-[#059669]' : 'bg-[#d97706]'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* SMART FILE DROPZONE (Visible when editable: on PC always, on mobile inside Bán hàng) */}
          {!isReadOnly && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingFile(true);
            }}
            onDragLeave={() => setIsDraggingFile(false)}
            onDrop={handleDropFile}
            className={`${
              mobileEntrySection === 'daily' ? 'block' : 'hidden lg:block'
            } rounded-xl sm:rounded-2xl border-2 border-dashed transition-all p-2.5 sm:p-4 ${
              isDraggingFile
                ? 'border-[#2563eb] bg-[#eff6ff]'
                : lastImport
                ? 'border-[#93c5fd] bg-white border-solid'
                : 'border-[#cbd5e1] bg-white hover:border-[#2563eb]/70'
            }`}
          >
            {!lastImport ? (
              <div className="flex items-center justify-between gap-2.5 sm:gap-3">
                <div className="flex items-center sm:items-start gap-2.5 sm:gap-3 min-w-0">
                  <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-[#eff6ff] text-[#2563eb] flex items-center justify-center shrink-0">
                    {isImporting ? (
                      <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" />
                    ) : (
                      <FileUp className="w-4 h-4 sm:w-5 sm:h-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <h2 className="text-[13px] sm:text-[14.5px] font-extrabold text-[#0f172a] truncate">
                        Nhập file Bảng kê / Sổ quỹ
                      </h2>
                      <Sparkles className="w-3.5 h-3.5 text-[#2563eb] shrink-0" />
                    </div>
                    <p className="hidden sm:block mt-0.5 text-[12.5px] text-[#475569] leading-relaxed">
                      Kéo thả hoặc chọn file <strong>Bảng kê bán hàng</strong> (.csv, .xlsx) để tự
                      động cộng & điền vào đúng ngày. Hỗ trợ cả file <strong>Sổ Quỹ</strong>.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isImporting}
                  className="h-8 sm:h-10 px-3 sm:px-4 inline-flex items-center justify-center gap-1.5 rounded-lg sm:rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[12px] sm:text-[13px] font-bold shadow-xs transition-colors cursor-pointer shrink-0"
                >
                  <FileUp className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  <span>{isImporting ? 'Đang đọc...' : 'Chọn file'}</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-[#ecfdf5] text-[#059669] flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-extrabold text-[#0f172a] truncate">
                        Đã tự điền từ file "{lastImport.fileName}"
                      </p>
                      <p className="text-[12px] text-[#64748b] tabular-nums">
                        {lastImport.totalOrders} đơn hàng ·{' '}
                        {lastImport.days
                          .map(
                            (d) =>
                              `Ngày ${String(d.day).padStart(2, '0')}/${d.monthId.slice(5, 7)}`
                          )
                          .join(', ')}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleUndoLastImport}
                      className="h-8 px-2.5 inline-flex items-center gap-1 rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[12px] font-semibold text-[#334155] cursor-pointer"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>Hoàn tác</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="h-8 px-2.5 inline-flex items-center gap-1 rounded-lg bg-[#eff6ff] hover:bg-[#dbeafe] text-[12px] font-bold text-[#2563eb] cursor-pointer"
                    >
                      <FileUp className="w-3.5 h-3.5" />
                      <span>Nhập file khác</span>
                    </button>
                  </div>
                </div>

                {importedDayForSelected && (
                  <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] p-2.5 space-y-2">
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-[12px] tabular-nums">
                      <div>
                        <span className="text-[#64748b] block text-[11px]">Doanh thu</span>
                        <strong className="text-[#0f172a]">
                          {formatShiftAmount(importedDayForSelected.doanhThu)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-[#64748b] block text-[11px]">Cà thẻ</span>
                        <strong className="text-[#0f172a]">
                          {formatShiftAmount(importedDayForSelected.caThe)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-[#64748b] block text-[11px]">CK QR MB</span>
                        <strong className="text-[#0f172a]">
                          {formatShiftAmount(importedDayForSelected.ckQrMb)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-[#64748b] block text-[11px]">Trả cọc</span>
                        <strong className="text-[#0f172a]">
                          {formatShiftAmount(importedDayForSelected.traCoc)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-[#64748b] block text-[11px]">Mua lại TM</span>
                        <strong className="text-[#0f172a]">
                          {formatShiftAmount(importedDayForSelected.muaLaiTm)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-[#64748b] block text-[11px]">Tiền mặt POS</span>
                        <strong className="text-[#1d4ed8]">
                          {formatShiftAmount(importedDayForSelected.tienMatTotal)}
                        </strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[#e2e8f0] text-[12px]">
                      {importedDayForSelected.tm24k > 0 ? (
                        <label className="inline-flex items-center gap-2 font-semibold text-[#334155] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={lastImport.split24kToColF}
                            onChange={(e) => handleToggleSplit24k(e.target.checked)}
                            className="w-4 h-4 rounded border-[#cbd5e1] text-[#2563eb]"
                          />
                          <span>
                            Tách tiền mặt vàng 24K (
                            <strong className="tabular-nums text-[#1d4ed8]">
                              {formatShiftAmount(importedDayForSelected.tm24k)}
                            </strong>
                            ) vào ô TM 24K
                          </span>
                        </label>
                      ) : (
                        <span className="text-[#64748b]">
                          Không có đơn tiền mặt 24K trong bảng kê này.
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => setShowImportedOrders((v) => !v)}
                        className="inline-flex items-center gap-1 font-bold text-[#2563eb] hover:underline cursor-pointer"
                      >
                        <span>
                          {showImportedOrders
                            ? 'Ẩn danh sách đơn'
                            : `Xem ${importedDayForSelected.orderCount} đơn đã đọc`}
                        </span>
                        {showImportedOrders ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    {showImportedOrders && (
                      <div className="overflow-x-auto pt-1">
                        <table className="w-full min-w-[640px] text-[11.5px] tabular-nums border-collapse">
                          <thead>
                            <tr className="border-b border-[#e2e8f0] text-[#64748b] text-left">
                              <th className="py-1.5 pr-2">Mã đơn</th>
                              <th className="py-1.5 pr-2">Khách hàng</th>
                              <th className="py-1.5 px-2 text-right">Doanh thu</th>
                              <th className="py-1.5 px-2 text-right">Cà thẻ</th>
                              <th className="py-1.5 px-2 text-right">CK</th>
                              <th className="py-1.5 px-2 text-right">Tiền mặt</th>
                              <th className="py-1.5 px-2 text-right">Trả cọc</th>
                              <th className="py-1.5 pl-2 text-right">Đổi hàng</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#f1f5f9]">
                            {importedDayForSelected.orders.map((ord) => (
                              <tr key={ord.orderCode}>
                                <td className="py-1.5 pr-2 font-mono font-semibold text-[#0f172a]">
                                  {ord.orderCode}
                                  {ord.is24k && (
                                    <span className="ml-1 px-1 py-0.5 rounded bg-[#fef3c7] text-[#92400e] text-[10px] font-sans font-bold">
                                      24K
                                    </span>
                                  )}
                                </td>
                                <td className="py-1.5 pr-2 text-[#334155] truncate max-w-[160px]">
                                  {ord.customer || '—'}
                                </td>
                                <td className="py-1.5 px-2 text-right font-semibold">
                                  {formatShiftAmount(ord.doanhThu, false)}
                                </td>
                                <td className="py-1.5 px-2 text-right">
                                  {formatShiftAmount(ord.caThe, false)}
                                </td>
                                <td className="py-1.5 px-2 text-right">
                                  {formatShiftAmount(ord.chuyenKhoan, false)}
                                </td>
                                <td className="py-1.5 px-2 text-right text-[#1d4ed8] font-semibold">
                                  {formatShiftAmount(ord.tienMat, false)}
                                </td>
                                <td className="py-1.5 px-2 text-right">
                                  {formatShiftAmount(ord.datTruoc, false)}
                                </td>
                                <td className="py-1.5 pl-2 text-right">
                                  {formatShiftAmount(ord.doiHang + ord.doiTruMua, false)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          )}

          {/* 2-COLUMN WORKSPACE */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
            {/* LEFT COLUMN (7/12) */}
            <div className="lg:col-span-7 space-y-3">
              {/* DAILY ENTRY CARD (Compact 3-col grids on mobile so whole day fits cleanly) */}
              <section
                className={`${
                  mobileEntrySection === 'daily' ? 'block' : 'hidden lg:block'
                } rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-2.5 sm:p-4 space-y-3 sm:space-y-4`}
              >
                {/* Day Stepper Header */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 pb-2.5 sm:pb-3 border-b border-[#f1f5f9]">
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <div className="inline-flex items-center rounded-xl border border-[#cbd5e1] bg-[#f8fafc] h-8 sm:h-9 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setSelectedDay((d) => Math.max(1, d - 1))}
                        disabled={selectedDay <= 1}
                        className="h-full px-1.5 sm:px-2 text-[#475569] hover:bg-[#e2e8f0] disabled:opacity-35 cursor-pointer"
                        title="Ngày trước"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDayPickerOpen((v) => !v)}
                        className="h-full px-2 sm:px-3 text-[12.5px] sm:text-[13.5px] font-extrabold text-[#0f172a] hover:bg-[#e2e8f0]/60 inline-flex items-center gap-1 tabular-nums cursor-pointer"
                      >
                        <span>
                          Ngày {String(selectedDay).padStart(2, '0')}/
                          {String(monthData.month).padStart(2, '0')}
                          <span className="hidden sm:inline">/{monthData.year}</span>
                        </span>
                        <ChevronDown className="w-3.5 h-3.5 text-[#64748b]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedDay((d) => Math.min(31, d + 1))}
                        disabled={selectedDay >= 31}
                        className="h-full px-1.5 sm:px-2 text-[#475569] hover:bg-[#e2e8f0] disabled:opacity-35 cursor-pointer"
                        title="Ngày sau"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedDay(getTodayDayOfMonth(monthId))}
                      className="h-8 sm:h-9 px-2 sm:px-2.5 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[11.5px] sm:text-[12px] font-semibold text-[#334155] cursor-pointer"
                    >
                      Hôm nay
                    </button>
                  </div>

                  <div className="flex items-center gap-2 text-[11px] sm:text-[11.5px] text-[#64748b]">
                    <span className="hidden sm:inline">ĐVT: nghìn đ (500 = 500.000đ)</span>
                    <span className="sm:hidden">ĐVT: nghìn đ</span>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={() =>
                          updateMonth((prev) => ({
                            ...prev,
                            dailyEntries: prev.dailyEntries.map((row) =>
                              row.day === selectedDay
                                ? {
                                    ...row,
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
                                    submittedDate: undefined,
                                    submittedAtIso: undefined,
                                    submittedAmount: undefined,
                                  }
                                : row
                            ),
                            cashCounts: prev.cashCounts.filter(
                              (c) => c.linkedSubmittedDay !== selectedDay
                            ),
                          }))
                        }
                        className="inline-flex items-center gap-1 text-[#64748b] hover:text-[#be123c] font-semibold cursor-pointer"
                        title={`Xóa trắng ngày ${selectedDay}`}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Xóa ngày</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Expandable 31-day Calendar Picker */}
                {dayPickerOpen && (
                  <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] p-2">
                    <div className="grid grid-cols-7 sm:grid-cols-11 gap-1">
                      {computed.daily.map((d) => {
                        const isSelected = d.day === selectedDay;
                        return (
                          <button
                            key={d.day}
                            type="button"
                            onClick={() => {
                              setSelectedDay(d.day);
                              setDayPickerOpen(false);
                            }}
                            className={`h-8 rounded-lg text-[12px] font-bold tabular-nums cursor-pointer border transition-colors ${
                              isSelected
                                ? 'bg-[#2563eb] text-white border-[#2563eb]'
                                : d.isPendingSubmission
                                ? 'bg-[#fffbeb] text-[#92400e] border-[#fcd34d]'
                                : d.hasAnyValue
                                ? 'bg-[#eff6ff] text-[#1d4ed8] border-[#bfdbfe]'
                                : 'bg-white text-[#475569] border-[#e2e8f0] hover:bg-[#f1f5f9]'
                            }`}
                          >
                            {d.day}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Quick Jump Strip for Active Days */}
                {activeDaysList.length > 0 && !dayPickerOpen && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    <span className="text-[11px] font-semibold text-[#64748b] shrink-0">
                      Có số liệu:
                    </span>
                    {activeDaysList.slice(-10).map((dayNum) => {
                      const row = computed.daily[dayNum - 1];
                      const active = dayNum === selectedDay;
                      return (
                        <button
                          key={dayNum}
                          type="button"
                          onClick={() => setSelectedDay(dayNum)}
                          className={`h-6 px-2 rounded-md text-[11px] font-bold tabular-nums shrink-0 cursor-pointer border transition-colors ${
                            active
                              ? 'bg-[#2563eb] text-white border-[#2563eb]'
                              : row?.isPendingSubmission
                              ? 'bg-[#fffbeb] text-[#92400e] border-[#fcd34d]'
                              : 'bg-[#f8fafc] text-[#334155] border-[#e2e8f0] hover:border-[#93c5fd]'
                          }`}
                        >
                          N{dayNum}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* 1. DOANH THU & THANH TOÁN (3-col rows on mobile for ultra-compact height) */}
                <div className="space-y-2">
                  <h3 className="text-[11.5px] sm:text-[12px] font-extrabold uppercase tracking-[0.06em] text-[#0f172a]">
                    1. Doanh thu & thanh toán
                  </h3>

                  <div className="grid grid-cols-3 gap-1.5 sm:gap-2.5 items-end">
                    <NumberInputField
                      label="Tổng DT"
                      accent
                      disabled={isReadOnly}
                      autoFilled={Boolean(activeAutoFilledFields?.has('doanhThu'))}
                      value={selectedDayEntry.doanhThu}
                      onChange={(v) => updateDailyField(selectedDay, 'doanhThu', v)}
                    />
                    <NumberInputField
                      label="TM 24K"
                      disabled={isReadOnly}
                      autoFilled={Boolean(activeAutoFilledFields?.has('tm24k'))}
                      value={selectedDayEntry.tm24k}
                      onChange={(v) => updateDailyField(selectedDay, 'tm24k', v)}
                    />
                    <NumberInputField
                      label="Bảo hành (TM)"
                      disabled={isReadOnly}
                      value={selectedDayEntry.bHanh}
                      onChange={(v) => updateDailyField(selectedDay, 'bHanh', v)}
                    />
                  </div>

                  <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] p-2 sm:p-2.5 space-y-1.5 sm:space-y-2">
                    <p className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-[0.05em] text-[#64748b]">
                      Chuyển khoản / Thẻ / COD
                    </p>
                    <div className="grid grid-cols-3 gap-1.5 sm:gap-2.5">
                      <NumberInputField
                        label="Cà thẻ"
                        disabled={isReadOnly}
                        autoFilled={Boolean(activeAutoFilledFields?.has('caThe'))}
                        value={selectedDayEntry.caThe}
                        onChange={(v) => updateDailyField(selectedDay, 'caThe', v)}
                      />
                      <NumberInputField
                        label="CK QR MB"
                        disabled={isReadOnly}
                        autoFilled={Boolean(activeAutoFilledFields?.has('ckQrMb'))}
                        value={selectedDayEntry.ckQrMb}
                        onChange={(v) => updateDailyField(selectedDay, 'ckQrMb', v)}
                      />
                      <NumberInputField
                        label="COD"
                        disabled={isReadOnly}
                        value={selectedDayEntry.cod}
                        onChange={(v) => updateDailyField(selectedDay, 'cod', v)}
                      />
                    </div>
                  </div>
                </div>

                {/* 2. ĐẶT CỌC & TRẢ CỌC (single compact row on both mobile & PC) */}
                <div className="space-y-2 pt-2.5 sm:pt-3 border-t border-[#f1f5f9]">
                  <h3 className="text-[11.5px] sm:text-[12px] font-extrabold uppercase tracking-[0.06em] text-[#0f172a]">
                    2. Đặt cọc & Trả cọc
                  </h3>
                  <div className="grid grid-cols-12 gap-1.5 sm:gap-2.5">
                    <div className="col-span-8 sm:col-span-7 rounded-xl bg-[#f8fafc] border border-[#e2e8f0] p-2 sm:p-2.5 space-y-1.5">
                      <p className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-[0.05em] text-[#1d4ed8]">
                        Tiền mặt
                      </p>
                      <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
                        <NumberInputField
                          label="Đặt cọc (TM)"
                          disabled={isReadOnly}
                          value={selectedDayEntry.cocMoi}
                          onChange={(v) => updateDailyField(selectedDay, 'cocMoi', v)}
                        />
                        <NumberInputField
                          label="Trả cọc (TM)"
                          disabled={isReadOnly}
                          autoFilled={Boolean(activeAutoFilledFields?.has('traCoc'))}
                          value={selectedDayEntry.traCoc}
                          onChange={(v) => updateDailyField(selectedDay, 'traCoc', v)}
                        />
                      </div>
                    </div>

                    <div className="col-span-4 sm:col-span-5 rounded-xl bg-[#f8fafc] border border-[#e2e8f0] p-2 sm:p-2.5 space-y-1.5">
                      <p className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-[0.05em] text-[#64748b] truncate">
                        Chuyển khoản
                      </p>
                      <NumberInputField
                        label="Đặt cọc (CK)"
                        disabled={isReadOnly}
                        value={selectedDayEntry.cocMoiCk || 0}
                        onChange={(v) => updateDailyField(selectedDay, 'cocMoiCk', v)}
                      />
                    </div>
                  </div>
                </div>

                {/* 3. MUA LẠI & HAO VÀNG (single compact row + mã đơn below) */}
                <div className="space-y-2 pt-2.5 sm:pt-3 border-t border-[#f1f5f9]">
                  <h3 className="text-[11.5px] sm:text-[12px] font-extrabold uppercase tracking-[0.06em] text-[#0f172a]">
                    3. Mua lại & Hao vàng
                  </h3>
                  <div className="grid grid-cols-12 gap-1.5 sm:gap-2.5">
                    <div className="col-span-8 sm:col-span-7 rounded-xl bg-[#f8fafc] border border-[#e2e8f0] p-2 sm:p-2.5 space-y-1.5">
                      <p className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-[0.05em] text-[#1d4ed8]">
                        Tiền mặt
                      </p>
                      <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
                        <NumberInputField
                          label="Mua lại (TM)"
                          disabled={isReadOnly}
                          autoFilled={Boolean(activeAutoFilledFields?.has('muaLaiTm'))}
                          value={selectedDayEntry.muaLaiTm}
                          onChange={(v) => updateDailyField(selectedDay, 'muaLaiTm', v)}
                        />
                        <NumberInputField
                          label="Hao vàng"
                          disabled={isReadOnly}
                          value={selectedDayEntry.haoVang}
                          onChange={(v) => updateDailyField(selectedDay, 'haoVang', v)}
                        />
                      </div>
                    </div>

                    <div className="col-span-4 sm:col-span-5 rounded-xl bg-[#f8fafc] border border-[#e2e8f0] p-2 sm:p-2.5 space-y-1.5">
                      <p className="text-[10.5px] sm:text-[11px] font-bold uppercase tracking-[0.05em] text-[#64748b] truncate">
                        Chuyển khoản
                      </p>
                      <NumberInputField
                        label="Mua lại CK"
                        disabled={isReadOnly}
                        value={selectedDayEntry.muaLaiKtCk}
                        onChange={(v) => updateDailyField(selectedDay, 'muaLaiKtCk', v)}
                      />
                    </div>
                  </div>
                </div>

                {/* 4. TIỀN MẶT (PM) · TIẾP QUỸ · THỰC NỘP · NỘP THÊM + NÚT ĐÃ NỘP */}
                <div className="pt-2.5 sm:pt-3 border-t border-[#f1f5f9] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <h3 className="text-[11.5px] sm:text-[12px] font-extrabold uppercase tracking-[0.06em] text-[#1d4ed8]">
                      4. Tiền mặt (PM) · Tiếp quỹ · Thực nộp · Nộp thêm
                    </h3>
                    <span className="hidden sm:inline text-[11.5px] text-[#64748b]">
                      Tiếp quỹ trích từ tiền mặt, phần còn lại là thực nộp
                    </span>
                  </div>

                  <div className="rounded-xl bg-[#eff6ff]/60 border border-[#bfdbfe] p-2.5 sm:p-3 grid grid-cols-2 gap-2 sm:gap-2.5 items-stretch">
                    {/* Hàng 1 - Trái: Tiền mặt (PM) */}
                    <div className="rounded-lg bg-white border border-[#dbeafe] px-2.5 py-2 sm:px-3 sm:py-2.5 flex flex-col justify-center min-w-0">
                      <span className="block text-[11px] sm:text-[12px] font-semibold text-[#64748b]">
                        Tiền mặt (PM)
                      </span>
                      <span className="block mt-0.5 text-[17px] sm:text-[19px] font-extrabold text-[#1d4ed8] tabular-nums leading-tight">
                        {formatShiftAmount(selectedDayComputed.tienMatPm)}
                      </span>
                      <span className="block mt-0.5 text-[10px] sm:text-[10.5px] text-[#64748b] tabular-nums truncate">
                        ≈ {formatShiftVndHint(selectedDayComputed.tienMatPm)}
                      </span>
                    </div>

                    {/* Hàng 1 - Phải: Tiếp quỹ (rút từ tiền mặt) */}
                    <div className="rounded-lg bg-white border border-[#dbeafe] px-2.5 py-2 sm:px-3 sm:py-2.5 flex flex-col justify-center min-w-0">
                      <NumberInputField
                        label="Tiếp quỹ (TM)"
                        disabled={isReadOnly}
                        labelAction={
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                updateDailyField(
                                  selectedDay,
                                  'tiepQuy',
                                  Math.max(0, selectedDayComputed.tienMatPm)
                                );
                              }}
                              className="text-[10.5px] sm:text-[11px] font-bold text-[#2563eb] hover:underline cursor-pointer"
                              title="Trích toàn bộ Tiền mặt (PM) vào Tiếp quỹ"
                            >
                              Tiếp hết
                            </button>
                            {selectedDayEntry.tiepQuy !== 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  updateDailyField(selectedDay, 'tiepQuy', 0);
                                }}
                                className="text-[10.5px] sm:text-[11px] font-semibold text-[#64748b] hover:text-[#be123c] cursor-pointer"
                              >
                                0
                              </button>
                            )}
                          </div>
                        }
                        value={selectedDayEntry.tiepQuy}
                        onChange={(v) => updateDailyField(selectedDay, 'tiepQuy', v)}
                      />
                    </div>

                    {/* Hàng 2 - Trái: Thực nộp (còn lại) + Nút Đã nộp */}
                    <div className="rounded-lg bg-white border border-[#dbeafe] px-2.5 py-2 sm:px-3 sm:py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <span className="block text-[11px] sm:text-[12px] font-semibold text-[#64748b]">
                          Thực nộp (còn lại)
                        </span>
                        {selectedDayEntry.submitted ? (
                          <>
                            <span className="block mt-0.5 text-[17px] sm:text-[19px] font-extrabold text-[#047857] tabular-nums leading-tight">
                              0
                            </span>
                            <span className="block mt-0.5 text-[10px] sm:text-[10.5px] font-semibold text-[#059669] truncate">
                              Đã nộp{' '}
                              {formatShiftAmount(
                                selectedDayEntry.submittedAmount ||
                                  selectedDayComputed.pendingAmount
                              )}
                              {formatRemittanceDateShort(selectedDayEntry)
                                ? ` (${formatRemittanceDateShort(selectedDayEntry)})`
                                : ''}
                            </span>
                          </>
                        ) : (
                          <>
                            <span
                              className={`block mt-0.5 text-[17px] sm:text-[19px] font-extrabold tabular-nums leading-tight ${
                                selectedDayComputed.pendingAmount > 0
                                  ? 'text-[#b45309]'
                                  : selectedDayComputed.stThucNop < 0
                                  ? 'text-[#be123c]'
                                  : 'text-[#047857]'
                              }`}
                            >
                              {formatShiftAmount(selectedDayComputed.stThucNop)}
                            </span>
                            <span className="block mt-0.5 text-[10px] sm:text-[10.5px] text-[#64748b] tabular-nums truncate">
                              {(selectedDayEntry.nopThem || 0) !== 0
                                ? `Gồm nộp thêm ${formatShiftAmount(selectedDayEntry.nopThem || 0)}${
                                    selectedDayComputed.dt24k > 0
                                      ? ` · + 24K: ${formatShiftAmount(selectedDayComputed.dt24k)}`
                                      : ` · ≈ ${formatShiftVndHint(selectedDayComputed.stThucNop)}`
                                  }`
                                : selectedDayComputed.dt24k > 0
                                ? `+ TM 24K: ${formatShiftAmount(selectedDayComputed.dt24k)}`
                                : `≈ ${formatShiftVndHint(selectedDayComputed.stThucNop)}`}
                            </span>
                          </>
                        )}
                      </div>

                      {!isReadOnly &&
                        (selectedDayEntry.submitted ? (
                          <button
                            type="button"
                            onClick={() => handleUndoDaySubmitted(selectedDay)}
                            className="h-8 sm:h-9 px-2.5 inline-flex items-center justify-center gap-1 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] hover:bg-white text-[11px] sm:text-[11.5px] font-bold text-[#475569] hover:text-[#2563eb] cursor-pointer shrink-0"
                            title="Hoàn tác trạng thái đã nộp ngày này"
                          >
                            <Undo2 className="w-3.5 h-3.5" />
                            <span>Hoàn tác</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              handleMarkDaySubmitted(selectedDay, selectedDayComputed.pendingAmount)
                            }
                            disabled={selectedDayComputed.pendingAmount <= 0}
                            className="h-8 sm:h-9 px-2.5 sm:px-3 inline-flex items-center justify-center gap-1 rounded-lg bg-[#059669] hover:bg-[#047857] disabled:opacity-40 disabled:cursor-not-allowed text-white text-[11.5px] sm:text-[12px] font-bold cursor-pointer shrink-0 shadow-xs transition-colors"
                            title="Xác nhận đã nộp số tiền này về công ty/ngân hàng"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Đã nộp</span>
                          </button>
                        ))}
                    </div>

                    {/* Hàng 2 - Phải: Nộp thêm (bên cạnh Thực nộp) */}
                    <div className="rounded-lg bg-white border border-[#dbeafe] px-2.5 py-2 sm:px-3 sm:py-2.5 flex flex-col justify-center min-w-0">
                      <NumberInputField
                        label="Nộp thêm"
                        disabled={isReadOnly}
                        labelAction={
                          (selectedDayEntry.nopThem || 0) !== 0 ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                updateDailyField(selectedDay, 'nopThem', 0);
                              }}
                              className="text-[10.5px] sm:text-[11px] font-semibold text-[#64748b] hover:text-[#be123c] cursor-pointer"
                            >
                              0
                            </button>
                          ) : undefined
                        }
                        value={selectedDayEntry.nopThem || 0}
                        onChange={(v) => updateDailyField(selectedDay, 'nopThem', v)}
                      />
                    </div>
                  </div>

                  {/* Nhắc gọn các ngày trước vẫn còn chưa nộp (cộng dồn tự động qua ngày sau) */}
                  {pendingSubmissionDays.some((d) => d.day !== selectedDay) && (
                    <div className="rounded-lg bg-[#fffbeb] border border-[#fde68a] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                      <span className="font-semibold text-[#92400e]">
                        Còn tồn chưa nộp từ ngày khác:
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {pendingSubmissionDays
                          .filter((d) => d.day !== selectedDay)
                          .map((d) => (
                            <span
                              key={d.day}
                              className="inline-flex items-center gap-1.5 rounded-md bg-white border border-[#fcd34d] px-2 py-0.5 tabular-nums"
                            >
                              <button
                                type="button"
                                onClick={() => setSelectedDay(d.day)}
                                className="font-bold text-[#92400e] hover:underline cursor-pointer"
                              >
                                N{d.day}: {formatShiftAmount(d.pendingAmount)}
                              </button>
                              {!isReadOnly && (
                                <button
                                  type="button"
                                  onClick={() => handleMarkDaySubmitted(d.day, d.pendingAmount)}
                                  className="px-1.5 py-0.5 rounded bg-[#059669] hover:bg-[#047857] text-white text-[10.5px] font-bold cursor-pointer"
                                >
                                  Đã nộp
                                </button>
                              )}
                            </span>
                          ))}
                      </div>
                    </div>
                  )}
                  {/* Mobile quick next-step bar so users switch sections without scrolling back up */}
                  <div className="lg:hidden grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileEntrySection('expense');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="h-9 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] text-[12px] font-bold text-[#334155] inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <span>Sang Chi phí</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileEntrySection('fund');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="h-9 rounded-lg bg-[#2563eb] text-white text-[12px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <span>Sang Két & Chốt</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </section>

              {/* CARD 2: CHI PHÍ KHÁC / CHI SHIP */}
              <section
                className={`${
                  mobileEntrySection === 'expense' ? 'block' : 'hidden lg:block'
                } rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-3 sm:p-4 space-y-3`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg bg-[#f1f5f9] p-0.5 border border-[#e2e8f0]">
                    <button
                      type="button"
                      onClick={() => {
                        setExpenseTab('chiPhiKhac');
                        setEditingExpId(null);
                      }}
                      className={`px-2.5 sm:px-3 py-1.5 rounded-md text-[12px] sm:text-[12.5px] font-bold cursor-pointer transition-colors ${
                        expenseTab === 'chiPhiKhac'
                          ? 'bg-white text-[#0f172a] shadow-xs'
                          : 'text-[#64748b] hover:text-[#0f172a]'
                      }`}
                    >
                      Chi phí khác ({formatShiftAmount(computed.tongChiPhiKhac)})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExpenseTab('chiShip');
                        setEditingExpId(null);
                      }}
                      className={`px-2.5 sm:px-3 py-1.5 rounded-md text-[12px] sm:text-[12.5px] font-bold cursor-pointer transition-colors ${
                        expenseTab === 'chiShip'
                          ? 'bg-white text-[#0f172a] shadow-xs'
                          : 'text-[#64748b] hover:text-[#0f172a]'
                      }`}
                    >
                      Chi ship ({formatShiftAmount(computed.tongChiShip)})
                    </button>
                  </div>
                  <span className="text-[12px] font-bold text-[#1d4ed8] tabular-nums">
                    Tổng chi khác: {formatShiftAmount(computed.chiKhacTrongKy)}
                  </span>
                </div>

                {/* Inline Add Form with Thêm & Hủy */}
                {!isReadOnly && (
                <form
                  onSubmit={handleQuickAddExpense}
                  className="grid grid-cols-[44px_1fr_72px_auto] sm:grid-cols-[52px_1fr_88px_auto] gap-1.5 items-center"
                >
                  <input
                    type="text"
                    value={newExpDay}
                    onChange={(e) => setNewExpDay(e.target.value)}
                    placeholder="Ngày"
                    className="h-9 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] px-1.5 text-center text-[12.5px] tabular-nums outline-none focus:border-[#2563eb] focus:bg-white"
                  />
                  <input
                    type="text"
                    value={newExpContent}
                    onChange={(e) => setNewExpContent(e.target.value)}
                    placeholder={
                      expenseTab === 'chiShip'
                        ? 'VD: Gửi hàng Hà Nội...'
                        : 'VD: Phí nộp tiền ngân hàng, giấy A5...'
                    }
                    className="h-9 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] px-2.5 text-[12.5px] outline-none focus:border-[#2563eb] focus:bg-white"
                  />
                  <input
                    type="text"
                    inputMode="decimal"
                    value={newExpAmount}
                    onChange={(e) => setNewExpAmount(e.target.value)}
                    placeholder="Số tiền"
                    className="h-9 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] px-2 text-right text-[13px] font-semibold tabular-nums outline-none focus:border-[#2563eb] focus:bg-white"
                  />
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="submit"
                      className="h-9 px-3 inline-flex items-center gap-1 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[12.5px] font-bold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Thêm</span>
                    </button>
                    {(newExpContent || newExpAmount) && (
                      <button
                        type="button"
                        onClick={() => {
                          setNewExpContent('');
                          setNewExpAmount('');
                        }}
                        className="h-9 px-2 inline-flex items-center justify-center rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[#475569] text-[12px] font-semibold cursor-pointer"
                        title="Hủy nhập"
                      >
                        Hủy
                      </button>
                    )}
                  </div>
                </form>
                )}

                {/* Expense List (NO checkbox! Explicit Sửa / Lưu / Hủy / Xóa) */}
                {currentExpenses.length === 0 ? (
                  <p className="py-3 text-center text-[12.5px] text-[#94a3b8]">
                    Chưa có khoản {expenseTab === 'chiShip' ? 'chi ship' : 'chi phí khác'} trong
                    tháng này.
                  </p>
                ) : (
                  <div className="divide-y divide-[#f1f5f9] max-h-[280px] overflow-y-auto pr-0.5">
                    {currentExpenses.map((item) => {
                      const isEditing = editingExpId === item.id;
                      if (isEditing) {
                        return (
                          <div
                            key={item.id}
                            className="py-2 grid grid-cols-[46px_1fr_84px_auto] gap-1.5 items-center bg-[#eff6ff]/50 -mx-2 px-2 rounded-lg"
                          >
                            <input
                              type="text"
                              value={expDraft.day}
                              onChange={(e) =>
                                setExpDraft((d) => ({ ...d, day: e.target.value }))
                              }
                              className="h-8 rounded-md border border-[#93c5fd] bg-white px-1 text-center text-[12px] tabular-nums outline-none focus:border-[#2563eb]"
                            />
                            <input
                              type="text"
                              value={expDraft.content}
                              onChange={(e) =>
                                setExpDraft((d) => ({ ...d, content: e.target.value }))
                              }
                              className="h-8 rounded-md border border-[#93c5fd] bg-white px-2 text-[12.5px] outline-none focus:border-[#2563eb]"
                            />
                            <input
                              type="text"
                              inputMode="decimal"
                              value={expDraft.amount}
                              onChange={(e) =>
                                setExpDraft((d) => ({ ...d, amount: e.target.value }))
                              }
                              className="h-8 rounded-md border border-[#93c5fd] bg-white px-2 text-right text-[12.5px] font-bold tabular-nums outline-none focus:border-[#2563eb]"
                            />
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={saveEditExpense}
                                className="h-8 px-2 inline-flex items-center gap-0.5 rounded-md bg-[#2563eb] text-white text-[11.5px] font-bold cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Lưu</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingExpId(null)}
                                className="h-8 px-2 inline-flex items-center gap-0.5 rounded-md border border-[#cbd5e1] bg-white text-[#475569] text-[11.5px] font-semibold cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                                <span>Hủy</span>
                              </button>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={item.id}
                          className="py-2 flex items-center justify-between gap-2 text-[13px]"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="inline-flex items-center justify-center min-w-[30px] h-6 px-1.5 rounded bg-[#f1f5f9] text-[11.5px] font-bold text-[#475569] tabular-nums shrink-0">
                              {item.day ? `N${item.day}` : '—'}
                            </span>
                            <span className="text-[#0f172a] font-medium truncate">
                              {item.content || '(Chưa nhập nội dung)'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="font-bold text-[#0f172a] tabular-nums mr-1">
                              {formatShiftAmount(item.amount)}
                            </span>
                            {!isReadOnly && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => startEditExpense(item)}
                                  className="h-7 px-2 inline-flex items-center gap-1 rounded-md border border-[#e2e8f0] bg-white hover:bg-[#eff6ff] hover:border-[#bfdbfe] text-[11.5px] font-semibold text-[#334155] hover:text-[#2563eb] cursor-pointer"
                                  title="Sửa"
                                >
                                  <Pencil className="w-3 h-3" />
                                  <span className="hidden sm:inline">Sửa</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeExpense(expenseTab, item.id)}
                                  className="h-7 px-2 inline-flex items-center gap-1 rounded-md border border-[#e2e8f0] bg-white hover:bg-[#fff1f2] hover:border-[#fecdd3] text-[11.5px] font-semibold text-[#64748b] hover:text-[#be123c] cursor-pointer"
                                  title="Xóa"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span className="hidden sm:inline">Xóa</span>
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
            </div>

            {/* RIGHT COLUMN (5/12, STICKY ON PC; ON MOBILE SHOWN UNDER "KÉT & CHỐT") */}
            <aside
              className={`${
                mobileEntrySection === 'fund' ? 'block' : 'hidden lg:block'
              } lg:col-span-5 lg:sticky lg:top-3 space-y-3`}
            >
              {/* LIVE RECONCILIATION & FUND SETTINGS */}
              <section className="rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-3 sm:p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[14.5px] font-extrabold text-[#0f172a]">
                    Kết quả đối chiếu tức thì
                  </h2>
                  <span
                    className={`text-[11.5px] font-bold px-2 py-0.5 rounded-md ${
                      isSoQuyMatched && isBcMatched
                        ? 'bg-[#ecfdf5] text-[#047857]'
                        : 'bg-[#fffbeb] text-[#b45309]'
                    }`}
                  >
                    {isSoQuyMatched && isBcMatched ? 'Khớp số liệu' : 'Đang đối chiếu'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 tabular-nums">
                  <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] p-2.5">
                    <span className="text-[11px] font-semibold text-[#64748b] block">
                      Tồn cuối kỳ (Quỹ)
                    </span>
                    <span className="text-[17px] font-extrabold text-[#0f172a]">
                      {formatShiftAmount(computed.tonCuoiKy)}
                    </span>
                    <span className="block text-[10.5px] text-[#64748b]">
                      ≈ {formatShiftVndHint(computed.tonCuoiKy)}
                    </span>
                  </div>
                  <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] p-2.5">
                    <span className="text-[11px] font-semibold text-[#64748b] block">
                      Tiền mặt thực tế
                    </span>
                    <span className="text-[17px] font-extrabold text-[#1d4ed8]">
                      {formatShiftAmount(computed.tienMatThucTe)}
                    </span>
                    <span className="block text-[10.5px] text-[#64748b]">
                      Két {formatShiftAmount(computed.tongKiemDemTienMat)} + Quỹ lẻ{' '}
                      {formatShiftAmount(computed.tongQuyLe)}
                    </span>
                  </div>
                </div>

                <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] p-2.5 space-y-1.5 text-[12.5px] tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-[#475569]">
                      Tiền hàng chưa nộp về
                      {computed.unsubmittedDays.length > 0 && (
                        <span className="ml-1 text-[11px] text-[#b45309] font-semibold">
                          (N{computed.unsubmittedDays.join(', N')})
                        </span>
                      )}
                    </span>
                    <strong
                      className={
                        computed.bcTienHangChuaNopVe > 0 ? 'text-[#b45309]' : 'text-[#047857]'
                      }
                    >
                      {formatShiftAmount(computed.bcTienHangChuaNopVe)}
                    </strong>
                  </div>
                  {computed.tienLech !== 0 && (
                    <div className="flex justify-between">
                      <span className="text-[#92400e] font-semibold">Trừ tiền lệch</span>
                      <strong className="text-[#be123c]">
                        -{formatShiftAmount(computed.tienLech)}
                      </strong>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-[#475569]">
                      Tổng thực tế (Quỹ + Chưa nộp{computed.tienLech !== 0 ? ' - Lệch' : ''})
                    </span>
                    <strong className="text-[#0f172a]">
                      {formatShiftAmount(computed.bcTongThucTe)}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#475569]">Chênh lệch sổ quỹ (TM + CK - Tổng)</span>
                    <strong className={diffSoQuyTone}>
                      {formatShiftAmount(computed.chenhLechSoQuy)}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#475569]">Chênh lệch phần mềm (PM - Thực tế)</span>
                    <strong className={diffBcTone}>
                      {formatShiftAmount(computed.bcChenhLech)}
                    </strong>
                  </div>
                </div>

                {/* TỒN ĐẦU KỲ (HÌNH 5: CÓ SỬA / LƯU / HỦY / XÓA) + THU KHÁC / CK / PHẦN MỀM */}
                <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-[#334155]">Tồn đầu kỳ</span>
                    {!editingTonDauKy || isReadOnly ? (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[15px] font-extrabold text-[#0f172a] tabular-nums mr-1">
                          {formatShiftAmount(monthData.tonDauKy)}
                        </span>
                        {!isReadOnly && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setTonDauKyDraft(
                                  monthData.tonDauKy !== 0 ? String(monthData.tonDauKy) : ''
                                );
                                setEditingTonDauKy(true);
                              }}
                              className="h-7 px-2 inline-flex items-center gap-1 rounded-md border border-[#cbd5e1] bg-white hover:bg-[#eff6ff] text-[11.5px] font-semibold text-[#334155] hover:text-[#2563eb] cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Sửa</span>
                            </button>
                            {monthData.tonDauKy !== 0 && (
                              <button
                                type="button"
                                onClick={() => updateMonth((p) => ({ ...p, tonDauKy: 0 }))}
                                className="h-7 px-2 inline-flex items-center gap-1 rounded-md border border-[#e2e8f0] bg-white hover:bg-[#fff1f2] text-[11.5px] font-semibold text-[#64748b] hover:text-[#be123c] cursor-pointer"
                                title="Xóa về 0"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Xóa</span>
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={tonDauKyDraft}
                          onChange={(e) => setTonDauKyDraft(e.target.value)}
                          placeholder="0"
                          className="w-24 h-8 rounded-md border border-[#2563eb] bg-white px-2 text-right text-[13.5px] font-bold tabular-nums outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            updateMonth((p) => ({
                              ...p,
                              tonDauKy: parseSafeNumber(tonDauKyDraft),
                            }));
                            setEditingTonDauKy(false);
                          }}
                          className="h-8 px-2.5 rounded-md bg-[#2563eb] text-white text-[11.5px] font-bold cursor-pointer"
                        >
                          Lưu
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingTonDauKy(false)}
                          className="h-8 px-2 rounded-md border border-[#cbd5e1] bg-white text-[#475569] text-[11.5px] font-semibold cursor-pointer"
                        >
                          Hủy
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <NumberInputField
                    label="Thu khác"
                    disabled={isReadOnly}
                    value={monthData.thuKhac}
                    onChange={(v) => updateMonth((p) => ({ ...p, thuKhac: v }))}
                  />
                  <NumberInputField
                    label="CK cá nhân"
                    disabled={isReadOnly}
                    value={monthData.ckCaNhan}
                    onChange={(v) => updateMonth((p) => ({ ...p, ckCaNhan: v }))}
                  />
                  <NumberInputField
                    label="Phần mềm"
                    accent
                    disabled={isReadOnly}
                    value={monthData.phanMem}
                    onChange={(v) => updateMonth((p) => ({ ...p, phanMem: v }))}
                  />
                </div>

                {/* TIỀN LỆCH (TỰ TRỪ KHỎI TỔNG THỰC TẾ) + LÝ DO LỆCH */}
                <div className="rounded-xl border border-[#fde68a] bg-[#fffbeb]/60 p-2.5 sm:p-3 space-y-2">
                  <div className="grid grid-cols-2 gap-2.5 items-end">
                    <NumberInputField
                      label="Tiền lệch"
                      disabled={isReadOnly}
                      labelAction={
                        (monthData.tienLech || 0) !== 0 ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              updateMonth((p) => ({ ...p, tienLech: 0 }));
                            }}
                            className="text-[10.5px] sm:text-[11px] font-semibold text-[#64748b] hover:text-[#be123c] cursor-pointer"
                          >
                            0
                          </button>
                        ) : undefined
                      }
                      value={monthData.tienLech || 0}
                      onChange={(v) => updateMonth((p) => ({ ...p, tienLech: v }))}
                    />
                    <label className="block min-w-0">
                      <div className="flex items-center justify-between gap-1 mb-0.5 sm:mb-1">
                        <span className="text-[11px] sm:text-[12px] font-semibold text-[#334155] truncate">
                          Lý do lệch
                        </span>
                      </div>
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={monthData.lyDoLech || ''}
                        onChange={(e) =>
                          updateMonth((prev) => ({
                            ...prev,
                            lyDoLech: e.target.value.slice(0, 300),
                          }))
                        }
                        placeholder={isReadOnly ? '—' : 'Nhập lý do lệch...'}
                        className={`w-full h-9 sm:h-10 rounded-lg border px-2 sm:px-2.5 text-[13px] sm:text-[13.5px] outline-none transition-colors ${
                          isReadOnly
                            ? 'border-[#e2e8f0] bg-[#f8fafc] text-[#334155] cursor-default'
                            : 'border-[#cbd5e1] bg-white text-[#0f172a] focus:border-[#2563eb]'
                        }`}
                      />
                    </label>
                  </div>
                  <p className="text-[11px] text-[#92400e]">
                    {computed.tienLech !== 0
                      ? `Đã trừ ${formatShiftAmount(computed.tienLech)} khỏi Tổng thực tế (${formatShiftAmount(computed.bcQuy + computed.bcTienHangChuaNopVe)} → ${formatShiftAmount(computed.bcTongThucTe)}).`
                      : 'Nhập số tiền lệch sẽ tự động trừ trực tiếp khỏi Tổng thực tế (Quỹ + Chưa nộp).'}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block min-w-0">
                    <span className="block text-[11px] sm:text-[12px] font-semibold text-[#334155] mb-0.5 sm:mb-1">
                      Ngày báo cáo
                    </span>
                    <input
                      type="date"
                      disabled={isReadOnly}
                      value={monthData.reportDate}
                      onChange={(e) => updateMonth((p) => ({ ...p, reportDate: e.target.value }))}
                      className={`w-full h-9 sm:h-10 rounded-lg border px-2 sm:px-2.5 text-[13px] sm:text-[13.5px] font-semibold outline-none transition-colors ${
                        isReadOnly
                          ? 'border-[#e2e8f0] bg-[#f8fafc] text-[#334155] cursor-default'
                          : 'border-[#cbd5e1] bg-white text-[#0f172a] focus:border-[#2563eb]'
                      }`}
                    />
                  </label>
                  <label className="block min-w-0">
                    <span className="block text-[11px] sm:text-[12px] font-semibold text-[#334155] mb-0.5 sm:mb-1">
                      Người lập
                    </span>
                    <input
                      type="text"
                      disabled={isReadOnly}
                      value={monthData.nguoiLap}
                      onChange={(e) => updateMonth((p) => ({ ...p, nguoiLap: e.target.value }))}
                      placeholder={currentUser.name}
                      className={`w-full h-9 sm:h-10 rounded-lg border px-2 sm:px-2.5 text-[13px] sm:text-[13.5px] outline-none transition-colors ${
                        isReadOnly
                          ? 'border-[#e2e8f0] bg-[#f8fafc] text-[#334155] cursor-default'
                          : 'border-[#cbd5e1] bg-white text-[#0f172a] focus:border-[#2563eb]'
                      }`}
                    />
                  </label>
                </div>
              </section>

              {/* TIỀN MẶT / QUỸ LẺ / ĐẾM TỜ (HÌNH 3 & HÌNH 5: THÊM / SỬA / XÓA / HỦY + TỔNG TIỀN + CHỌN MỤC ÁP DỤNG) */}
              <section className="rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-3.5 sm:p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg bg-[#f1f5f9] p-0.5 border border-[#e2e8f0] text-[12px]">
                    <button
                      type="button"
                      onClick={() => setCashToolTab('cash')}
                      className={`px-2.5 py-1 rounded-md font-bold cursor-pointer ${
                        cashToolTab === 'cash'
                          ? 'bg-white text-[#0f172a] shadow-xs'
                          : 'text-[#64748b]'
                      }`}
                    >
                      Tiền mặt ({formatShiftAmount(computed.tonTienMat)})
                    </button>
                    <button
                      type="button"
                      onClick={() => setCashToolTab('adjustments')}
                      className={`px-2.5 py-1 rounded-md font-bold cursor-pointer ${
                        cashToolTab === 'adjustments'
                          ? 'bg-white text-[#0f172a] shadow-xs'
                          : 'text-[#64748b]'
                      }`}
                    >
                      Quỹ lẻ ({formatShiftAmount(computed.tongQuyLe)})
                    </button>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={() => setCashToolTab('bills')}
                        className={`px-2.5 py-1 rounded-md font-bold cursor-pointer inline-flex items-center gap-1 ${
                          cashToolTab === 'bills'
                            ? 'bg-white text-[#2563eb] shadow-xs'
                            : 'text-[#64748b]'
                        }`}
                      >
                        <Banknote className="w-3.5 h-3.5" />
                        <span>Đếm tờ</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* TAB: TIỀN MẶT */}
                {cashToolTab === 'cash' && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-[11.5px] text-[#64748b]">
                      <span>
                        {isReadOnly
                          ? 'Chi tiết kiểm đếm tiền mặt trong kỳ'
                          : 'Hỗ trợ nhập số hoặc cộng trừ (VD: 5000+2000)'}
                      </span>
                      {!isReadOnly && !addingCash && (
                        <button
                          type="button"
                          onClick={() => {
                            setAddingCash(true);
                            setEditingCashId(null);
                            setNewCashDraft({
                              label: `Tiền mặt két ${regularCashCounts.length + 1}`,
                              expression: '',
                            });
                          }}
                          className="inline-flex items-center gap-0.5 font-bold text-[#2563eb] hover:underline cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Thêm mục
                        </button>
                      )}
                    </div>

                    {/* Inline Add Row */}
                    {addingCash && (
                      <div className="rounded-xl border border-[#93c5fd] bg-[#eff6ff]/60 p-2.5 space-y-2">
                        <div className="grid grid-cols-2 gap-1.5">
                          <input
                            type="text"
                            value={newCashDraft.label}
                            onChange={(e) =>
                              setNewCashDraft((d) => ({ ...d, label: e.target.value }))
                            }
                            placeholder="Tên mục (VD: Tiền mặt két 1)"
                            className="h-9 rounded-lg border border-[#cbd5e1] bg-white px-2.5 text-[12.5px] outline-none focus:border-[#2563eb]"
                          />
                          <input
                            type="text"
                            value={newCashDraft.expression}
                            onChange={(e) =>
                              setNewCashDraft((d) => ({ ...d, expression: e.target.value }))
                            }
                            placeholder="Số tiền / 5000+2000"
                            className="h-9 rounded-lg border border-[#cbd5e1] bg-white px-2.5 text-[12.5px] font-mono tabular-nums outline-none focus:border-[#2563eb]"
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-bold text-[#1d4ed8] tabular-nums">
                            = {formatShiftAmount(evaluateCashExpression(newCashDraft.expression))}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={commitNewCash}
                              className="h-8 px-3 rounded-lg bg-[#2563eb] text-white text-[12px] font-bold cursor-pointer"
                            >
                              Thêm
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAddingCash(false);
                                setNewCashDraft({ label: '', expression: '' });
                              }}
                              className="h-8 px-2.5 rounded-lg border border-[#cbd5e1] bg-white text-[#475569] text-[12px] font-semibold cursor-pointer"
                            >
                              Hủy
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Cash Rows (View / Edit / Cancel / Delete) */}
                    <div className="divide-y divide-[#f1f5f9]">
                      {monthData.cashCounts.map((item) => {
                        const isEditing = editingCashId === item.id;
                        const val = evaluateCashExpression(item.expression);
                        if (isEditing) {
                          return (
                            <div
                              key={item.id}
                              className="py-2 space-y-2 bg-[#eff6ff]/50 -mx-2 px-2 rounded-lg"
                            >
                              <div className="grid grid-cols-2 gap-1.5">
                                <input
                                  type="text"
                                  value={editCashDraft.label}
                                  onChange={(e) =>
                                    setEditCashDraft((d) => ({ ...d, label: e.target.value }))
                                  }
                                  className="h-8 rounded-md border border-[#93c5fd] bg-white px-2 text-[12.5px] outline-none focus:border-[#2563eb]"
                                />
                                <input
                                  type="text"
                                  value={editCashDraft.expression}
                                  onChange={(e) =>
                                    setEditCashDraft((d) => ({
                                      ...d,
                                      expression: e.target.value,
                                    }))
                                  }
                                  className="h-8 rounded-md border border-[#93c5fd] bg-white px-2 text-[12.5px] font-mono tabular-nums outline-none focus:border-[#2563eb]"
                                />
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-[12px] font-bold text-[#1d4ed8] tabular-nums">
                                  = {formatShiftAmount(evaluateCashExpression(editCashDraft.expression))}
                                </span>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={saveEditCash}
                                    className="h-7 px-2.5 rounded-md bg-[#2563eb] text-white text-[11.5px] font-bold cursor-pointer"
                                  >
                                    Lưu
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingCashId(null)}
                                    className="h-7 px-2 rounded-md border border-[#cbd5e1] bg-white text-[#475569] text-[11.5px] font-semibold cursor-pointer"
                                  >
                                    Hủy
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        }

                        const isSubmittedDeduction = item.linkedSubmittedDay !== undefined;
                        return (
                          <div
                            key={item.id}
                            className="py-2 flex items-center justify-between gap-2 text-[12.5px]"
                          >
                            <div className="min-w-0">
                              <p
                                className={`font-semibold truncate ${
                                  isSubmittedDeduction ? 'text-[#047857]' : 'text-[#0f172a]'
                                }`}
                              >
                                {item.label || 'Tiền mặt'}
                              </p>
                              {item.expression &&
                                item.expression !== String(val) && (
                                  <p className="text-[11px] font-mono text-[#64748b] truncate">
                                    {item.expression}
                                  </p>
                                )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span
                                className={`font-extrabold tabular-nums mr-1 ${
                                  val < 0 ? 'text-[#be123c]' : 'text-[#0f172a]'
                                }`}
                              >
                                {formatShiftAmount(val)}
                              </span>
                              {!isReadOnly &&
                                (!isSubmittedDeduction ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => startEditCash(item)}
                                      className="h-7 px-2 inline-flex items-center gap-1 rounded-md border border-[#e2e8f0] bg-white hover:bg-[#eff6ff] text-[11.5px] font-semibold text-[#334155] hover:text-[#2563eb] cursor-pointer"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      <span>Sửa</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => removeCashCount(item.id)}
                                      className="h-7 px-2 inline-flex items-center gap-1 rounded-md border border-[#e2e8f0] bg-white hover:bg-[#fff1f2] text-[11.5px] font-semibold text-[#64748b] hover:text-[#be123c] cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      <span>Xóa</span>
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleUndoDaySubmitted(item.linkedSubmittedDay as number)
                                    }
                                    className="h-7 px-2 rounded-md border border-[#cbd5e1] bg-white text-[11px] font-semibold text-[#475569] hover:text-[#2563eb] cursor-pointer"
                                  >
                                    Hoàn tác
                                  </button>
                                ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* TỔNG TIỀN MẶT RÕ RÀNG */}
                    <div className="rounded-xl bg-[#eff6ff] border border-[#bfdbfe] px-3 py-2 flex items-center justify-between gap-2 tabular-nums">
                      <div>
                        <span className="text-[12px] font-extrabold text-[#1e3a8a] block">
                          TỔNG TIỀN MẶT
                        </span>
                        <span className="text-[11px] text-[#1d4ed8]">
                          ≈ {formatShiftVndHint(computed.tongKiemDemTienMat)}
                        </span>
                      </div>
                      <span className="text-[17px] font-extrabold text-[#1d4ed8]">
                        {formatShiftAmount(computed.tongKiemDemTienMat)}
                      </span>
                    </div>
                  </div>
                )}

                {/* TAB: QUỸ LẺ */}
                {cashToolTab === 'adjustments' && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-[11.5px] text-[#64748b]">
                      <span>VD: Tiền ông địa (-357+42+40), MKT...</span>
                      {!isReadOnly && !addingAdj && (
                        <button
                          type="button"
                          onClick={() => {
                            setAddingAdj(true);
                            setEditingAdjId(null);
                            setNewAdjDraft({ label: '', expression: '' });
                          }}
                          className="inline-flex items-center gap-0.5 font-bold text-[#2563eb] hover:underline cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Thêm khoản
                        </button>
                      )}
                    </div>

                    {addingAdj && (
                      <div className="rounded-xl border border-[#93c5fd] bg-[#eff6ff]/60 p-2.5 space-y-2">
                        <div className="grid grid-cols-2 gap-1.5">
                          <input
                            type="text"
                            value={newAdjDraft.label}
                            onChange={(e) =>
                              setNewAdjDraft((d) => ({ ...d, label: e.target.value }))
                            }
                            placeholder="Tên khoản (VD: MKT)"
                            className="h-9 rounded-lg border border-[#cbd5e1] bg-white px-2.5 text-[12.5px] outline-none focus:border-[#2563eb]"
                          />
                          <input
                            type="text"
                            value={newAdjDraft.expression}
                            onChange={(e) =>
                              setNewAdjDraft((d) => ({ ...d, expression: e.target.value }))
                            }
                            placeholder="891+1104-995"
                            className="h-9 rounded-lg border border-[#cbd5e1] bg-white px-2.5 text-[12.5px] font-mono tabular-nums outline-none focus:border-[#2563eb]"
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-bold text-[#1d4ed8] tabular-nums">
                            = {formatShiftAmount(evaluateCashExpression(newAdjDraft.expression))}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={commitNewAdj}
                              className="h-8 px-3 rounded-lg bg-[#2563eb] text-white text-[12px] font-bold cursor-pointer"
                            >
                              Thêm
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAddingAdj(false);
                                setNewAdjDraft({ label: '', expression: '' });
                              }}
                              className="h-8 px-2.5 rounded-lg border border-[#cbd5e1] bg-white text-[#475569] text-[12px] font-semibold cursor-pointer"
                            >
                              Hủy
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="divide-y divide-[#f1f5f9]">
                      {monthData.adjustments.map((item) => {
                        const isEditing = editingAdjId === item.id;
                        const val = evaluateCashExpression(item.expression);
                        if (isEditing) {
                          return (
                            <div
                              key={item.id}
                              className="py-2 space-y-2 bg-[#eff6ff]/50 -mx-2 px-2 rounded-lg"
                            >
                              <div className="grid grid-cols-2 gap-1.5">
                                <input
                                  type="text"
                                  value={editAdjDraft.label}
                                  onChange={(e) =>
                                    setEditAdjDraft((d) => ({ ...d, label: e.target.value }))
                                  }
                                  className="h-8 rounded-md border border-[#93c5fd] bg-white px-2 text-[12.5px] outline-none focus:border-[#2563eb]"
                                />
                                <input
                                  type="text"
                                  value={editAdjDraft.expression}
                                  onChange={(e) =>
                                    setEditAdjDraft((d) => ({ ...d, expression: e.target.value }))
                                  }
                                  className="h-8 rounded-md border border-[#93c5fd] bg-white px-2 text-[12.5px] font-mono tabular-nums outline-none focus:border-[#2563eb]"
                                />
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-[12px] font-bold text-[#1d4ed8] tabular-nums">
                                  = {formatShiftAmount(evaluateCashExpression(editAdjDraft.expression))}
                                </span>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={saveEditAdj}
                                    className="h-7 px-2.5 rounded-md bg-[#2563eb] text-white text-[11.5px] font-bold cursor-pointer"
                                  >
                                    Lưu
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingAdjId(null)}
                                    className="h-7 px-2 rounded-md border border-[#cbd5e1] bg-white text-[#475569] text-[11.5px] font-semibold cursor-pointer"
                                  >
                                    Hủy
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        }

                        return (
                          <div
                            key={item.id}
                            className="py-2 flex items-center justify-between gap-2 text-[12.5px]"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-[#0f172a] truncate">
                                {item.label || 'Khoản lẻ'}
                              </p>
                              {item.expression && item.expression !== String(val) && (
                                <p className="text-[11px] font-mono text-[#64748b] truncate">
                                  {item.expression}
                                </p>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-extrabold text-[#0f172a] tabular-nums mr-1">
                                {formatShiftAmount(val)}
                              </span>
                              {!isReadOnly && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => startEditAdj(item)}
                                    className="h-7 px-2 inline-flex items-center gap-1 rounded-md border border-[#e2e8f0] bg-white hover:bg-[#eff6ff] text-[11.5px] font-semibold text-[#334155] hover:text-[#2563eb] cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    <span>Sửa</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => removeAdjustment(item.id)}
                                    className="h-7 px-2 inline-flex items-center gap-1 rounded-md border border-[#e2e8f0] bg-white hover:bg-[#fff1f2] text-[11.5px] font-semibold text-[#64748b] hover:text-[#be123c] cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>Xóa</span>
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* TỔNG QUỸ LẺ */}
                    <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-3 py-2 flex items-center justify-between gap-2 tabular-nums">
                      <span className="text-[12px] font-extrabold text-[#334155]">
                        TỔNG QUỸ LẺ
                      </span>
                      <span className="text-[16px] font-extrabold text-[#0f172a]">
                        {formatShiftAmount(computed.tongQuyLe)}
                      </span>
                    </div>
                  </div>
                )}

                {/* TAB: ĐẾM TỜ (HÌNH 5: CÓ TỔNG TIỀN + CHỌN ÁP DỤNG VÀO MỤC NÀO TRONG TIỀN MẶT) */}
                {cashToolTab === 'bills' && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-3 gap-2">
                      {BILL_DENOMINATIONS.map((denom) => (
                        <label
                          key={denom}
                          className="rounded-lg border border-[#e2e8f0] bg-[#f8fafc] px-2 py-1.5 flex items-center justify-between gap-1.5"
                        >
                          <span className="text-[12px] font-bold text-[#334155] tabular-nums">
                            {denom}k
                          </span>
                          <input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            value={billCounts[denom] || ''}
                            onChange={(e) =>
                              setBillCounts((prev) => ({ ...prev, [denom]: e.target.value }))
                            }
                            placeholder="0"
                            className="w-12 h-7 rounded border border-[#cbd5e1] bg-white px-1.5 text-right text-[12.5px] font-bold tabular-nums outline-none focus:border-[#2563eb]"
                          />
                        </label>
                      ))}
                    </div>

                    {/* Tổng tiền đếm tờ */}
                    <div className="rounded-xl bg-[#eff6ff] border border-[#bfdbfe] px-3 py-2 flex items-center justify-between gap-2 tabular-nums">
                      <div>
                        <span className="text-[11.5px] font-extrabold text-[#1e3a8a] block">
                          TỔNG TIỀN ĐẾM ĐƯỢC
                        </span>
                        <span className="text-[11px] text-[#1d4ed8]">
                          ≈ {formatShiftVndHint(billCounterTotal)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[17px] font-extrabold text-[#1d4ed8]">
                          {formatShiftAmount(billCounterTotal)}
                        </span>
                        {billCounterTotal > 0 && (
                          <button
                            type="button"
                            onClick={() => setBillCounts({})}
                            className="text-[11.5px] font-semibold text-[#64748b] hover:text-[#be123c] cursor-pointer"
                          >
                            Xóa
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Chọn mục áp dụng trong Tiền mặt */}
                    <div className="space-y-2 pt-0.5">
                      <label className="block">
                        <span className="block text-[11.5px] font-semibold text-[#334155] mb-1">
                          Áp dụng vào mục nào trong Tiền mặt:
                        </span>
                        <select
                          value={billTargetId}
                          onChange={(e) => setBillTargetId(e.target.value)}
                          className="w-full h-9 rounded-lg border border-[#cbd5e1] bg-white px-2.5 text-[12.5px] font-semibold text-[#0f172a] outline-none focus:border-[#2563eb]"
                        >
                          {regularCashCounts.map((c) => (
                            <option key={c.id} value={c.id}>
                              Cập nhật vào: {c.label || 'Tiền mặt'} (hiện{' '}
                              {formatShiftAmount(evaluateCashExpression(c.expression))})
                            </option>
                          ))}
                          <option value="__new__">+ Thêm thành mục mới trong Tiền mặt</option>
                          <option value="__replace_details__">
                            Tách chi tiết từng mệnh giá (thay thế danh sách két)
                          </option>
                        </select>
                      </label>

                      <button
                        type="button"
                        onClick={applyBillCounterToCash}
                        disabled={billCounterTotal === 0}
                        className="w-full h-9 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-40 text-white text-[12.5px] font-bold cursor-pointer"
                      >
                        Áp dụng vào Tiền mặt
                      </button>
                    </div>
                  </div>
                )}

                {/* Primary Save & View Full Report Button */}
                {!isReadOnly ? (
                  <button
                    type="button"
                    onClick={() => void handleSave(true)}
                    disabled={isSaving}
                    className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[13.5px] font-bold shadow-xs transition-colors cursor-pointer"
                  >
                    {isSaving ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <>
                        <span>Lưu & Xem thông tin đầy đủ</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSubTab('report');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="w-full h-11 inline-flex items-center justify-center gap-2 rounded-xl border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] text-[#1d4ed8] text-[13.5px] font-bold transition-colors cursor-pointer"
                  >
                    <span>Xem thông tin đầy đủ</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </section>
            </aside>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: THÔNG TIN ĐẦY ĐỦ ==================== */}
      {activeSubTab === 'report' && (
        <div className="space-y-2.5 sm:space-y-3">
          {/* MOBILE 3-TAB REPORT SWITCHER (ZERO HORIZONTAL SWIPE, MINIMAL SCROLL) */}
          <div className="lg:hidden grid grid-cols-3 gap-1 rounded-xl bg-[#f1f5f9] p-1 border border-[#e2e8f0]">
            <button
              type="button"
              onClick={() => setMobileReportSection('summary')}
              className={`h-9 rounded-lg text-[12px] font-bold transition-all cursor-pointer ${
                mobileReportSection === 'summary'
                  ? 'bg-white text-[#2563eb] shadow-xs'
                  : 'text-[#475569]'
              }`}
            >
              Báo cáo
            </button>
            <button
              type="button"
              onClick={() => setMobileReportSection('days')}
              className={`h-9 rounded-lg text-[12px] font-bold transition-all cursor-pointer ${
                mobileReportSection === 'days'
                  ? 'bg-white text-[#2563eb] shadow-xs'
                  : 'text-[#475569]'
              }`}
            >
              Theo ngày ({activeDaysList.length})
            </button>
            <button
              type="button"
              onClick={() => setMobileReportSection('history')}
              className={`h-9 rounded-lg text-[12px] font-bold transition-all cursor-pointer ${
                mobileReportSection === 'history'
                  ? 'bg-white text-[#2563eb] shadow-xs'
                  : 'text-[#475569]'
              }`}
            >
              Chi & Nộp
            </button>
          </div>

          {/* Top 4 KPI Summary Strip */}
          <div
            className={`${
              mobileReportSection === 'summary' ? 'grid' : 'hidden lg:grid'
            } grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3`}
          >
            <div className="rounded-xl border border-[#e2e8f0] bg-white p-2.5 sm:p-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#64748b]">
                Tồn cuối kỳ (Quỹ)
              </p>
              <p className="mt-1 text-[19px] sm:text-[21px] font-extrabold text-[#0f172a] tabular-nums leading-tight">
                {formatShiftAmount(computed.tonCuoiKy)}
              </p>
              <p className="mt-0.5 text-[11px] text-[#64748b] tabular-nums">
                ≈ {formatShiftVndHint(computed.tonCuoiKy)}
              </p>
            </div>

            <div className="rounded-xl border border-[#e2e8f0] bg-white p-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#64748b]">
                Tiền mặt thực tế
              </p>
              <p className="mt-1 text-[19px] sm:text-[21px] font-extrabold text-[#1d4ed8] tabular-nums leading-tight">
                {formatShiftAmount(computed.tienMatThucTe)}
              </p>
              <p className="mt-0.5 text-[11px] text-[#64748b] tabular-nums">
                Két: {formatShiftAmount(computed.tongKiemDemTienMat)} · Quỹ lẻ:{' '}
                {formatShiftAmount(computed.tongQuyLe)}
              </p>
            </div>

            <div className="rounded-xl border border-[#e2e8f0] bg-white p-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#64748b]">
                Tổng thực tế cuối ngày
              </p>
              <p className="mt-1 text-[19px] sm:text-[21px] font-extrabold text-[#0f172a] tabular-nums leading-tight">
                {formatShiftAmount(computed.bcTongThucTe)}
              </p>
              <p className="mt-0.5 text-[11px] text-[#64748b] tabular-nums">
                Quỹ + Chưa nộp ({formatShiftAmount(computed.bcTienHangChuaNopVe)})
                {computed.tienLech !== 0 && <> - Lệch ({formatShiftAmount(computed.tienLech)})</>}
              </p>
            </div>

            <div className="rounded-xl border border-[#e2e8f0] bg-white p-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#64748b]">
                Chênh lệch Sổ quỹ / PM
              </p>
              <div className="mt-1 flex items-baseline gap-2">
                <span
                  className={`text-[19px] sm:text-[21px] font-extrabold tabular-nums leading-tight ${diffSoQuyTone}`}
                >
                  {formatShiftAmount(computed.chenhLechSoQuy)}
                </span>
                <span className="text-[12px] font-semibold text-[#94a3b8]">/</span>
                <span className={`text-[15px] font-bold tabular-nums ${diffBcTone}`}>
                  {formatShiftAmount(computed.bcChenhLech)}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-[#64748b] tabular-nums">
                Phần mềm: {formatShiftAmount(computed.phanMem)}
              </p>
            </div>
          </div>

          {/* Row 1: BC CUỐI NGÀY + TỔNG HỢP SỔ QUỸ */}
          <div
            className={`${
              mobileReportSection === 'summary' ? 'grid' : 'hidden lg:grid'
            } grid-cols-1 lg:grid-cols-12 gap-3`}
          >
            <section className="lg:col-span-5 rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-3.5 sm:p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2 border-b border-[#f1f5f9] pb-3">
                  <div>
                    <p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#2563eb]">
                      BC CUỐI NGÀY
                    </p>
                    <h2 className="text-[16px] font-extrabold text-[#0f172a]">
                      BÁO CÁO TIỀN TỒN LẠI HT23
                    </h2>
                    <p className="text-[12px] text-[#64748b] tabular-nums">
                      Ngày: {formatDateVNDisplay(monthData.reportDate)} · ĐVT: nghìn đồng
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleExportReportImage()}
                      disabled={isExportingImage}
                      className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[12.5px] font-bold shadow-xs transition-colors cursor-pointer"
                      title="Xuất ảnh báo cáo cuối ngày trực quan (PNG)"
                    >
                      {isExportingImage ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ImageDown className="w-4 h-4" />
                      )}
                      <span>{isExportingImage ? 'Đang xuất...' : 'Xuất báo cáo'}</span>
                    </button>
                  </div>
                </div>

                <dl className="mt-3 divide-y divide-[#f1f5f9] text-[13.5px]">
                  <div className="py-2.5 flex items-center justify-between gap-2">
                    <dt className="font-semibold text-[#334155]">QUỸ (Tồn cuối kỳ)</dt>
                    <dd className="font-bold text-[#0f172a] tabular-nums">
                      {formatShiftAmount(computed.bcQuy)}
                    </dd>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-2">
                    <dt className="font-semibold text-[#334155]">
                      TIỀN HÀNG CHƯA NỘP VỀ
                      {computed.unsubmittedDays.length > 0 && (
                        <span className="block text-[11px] font-normal text-[#64748b]">
                          Ngày {computed.unsubmittedDays.join(', ')}
                        </span>
                      )}
                    </dt>
                    <dd className="font-bold text-[#0f172a] tabular-nums">
                      {formatShiftAmount(computed.bcTienHangChuaNopVe)}
                    </dd>
                  </div>
                  {computed.tienLech !== 0 && (
                    <div className="py-2.5 flex items-center justify-between gap-2">
                      <dt className="font-semibold text-[#92400e]">TIỀN LỆCH (Trừ tổng thực tế)</dt>
                      <dd className="font-bold text-[#be123c] tabular-nums">
                        -{formatShiftAmount(computed.tienLech)}
                      </dd>
                    </div>
                  )}
                  <div className="py-2.5 flex items-center justify-between gap-2 bg-[#f8fafc] -mx-4 px-4">
                    <dt className="font-extrabold text-[#0f172a]">TỔNG THỰC TẾ</dt>
                    <dd className="text-[15px] font-extrabold text-[#1d4ed8] tabular-nums">
                      {formatShiftAmount(computed.bcTongThucTe)}
                    </dd>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-2">
                    <dt className="font-semibold text-[#334155]">PHẦN MỀM</dt>
                    <dd className="font-bold text-[#0f172a] tabular-nums">
                      {formatShiftAmount(computed.bcPhanMem)}
                    </dd>
                  </div>
                  <div className="py-2.5 flex items-center justify-between gap-2">
                    <dt className="font-extrabold text-[#0f172a]">CHÊNH LỆCH</dt>
                    <dd className={`text-[15px] font-extrabold tabular-nums ${diffBcTone}`}>
                      {formatShiftAmount(computed.bcChenhLech)}
                    </dd>
                  </div>
                  <div className="py-2.5 space-y-1.5">
                    <dt className="flex items-center justify-between gap-2 font-semibold text-[#334155]">
                      <span>LÝ DO LỆCH</span>
                      {computed.tienLech !== 0 && (
                        <span className="text-[12px] font-bold text-[#b45309] tabular-nums">
                          Tiền lệch: {formatShiftAmount(computed.tienLech)}
                        </span>
                      )}
                    </dt>
                    <dd>
                      <input
                        type="text"
                        disabled={isReadOnly}
                        value={monthData.lyDoLech || ''}
                        onChange={(e) =>
                          updateMonth((prev) => ({
                            ...prev,
                            lyDoLech: e.target.value.slice(0, 300),
                          }))
                        }
                        placeholder={isReadOnly ? 'Không có ghi chú' : 'Nhập lý do chênh lệch...'}
                        className={`w-full h-9 rounded-lg border px-2.5 text-[13px] outline-none ${
                          isReadOnly
                            ? 'border-[#e2e8f0] bg-[#f8fafc] text-[#334155] cursor-default'
                            : 'border-[#cbd5e1] bg-white text-[#0f172a] focus:border-[#2563eb]'
                        }`}
                      />
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="mt-3 pt-2.5 border-t border-[#f1f5f9] flex items-center justify-between text-[12px] text-[#64748b]">
                <span>NGƯỜI LẬP:</span>
                <span className="font-bold text-[#0f172a]">
                  {monthData.nguoiLap || currentUser.name}
                </span>
              </div>
            </section>

            <section className="lg:col-span-7 rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 border-b border-[#f1f5f9] pb-2.5">
                <div className="flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-[#2563eb]" />
                  <h2 className="text-[15px] font-extrabold text-[#0f172a]">
                    Tổng hợp Sổ Quỹ {formatMonthLabelVN(monthId)} & Đối chiếu thực tế
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveSubTab('entry')}
                  className="text-[12px] font-bold text-[#2563eb] hover:underline cursor-pointer"
                >
                  {isReadOnly ? 'Xem chi tiết ngày' : 'Chỉnh sửa dữ liệu'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-3">
                  <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#64748b] mb-2">
                    Tổng hợp Quỹ trong kỳ
                  </p>
                  <dl className="space-y-1.5 text-[13px]">
                    <div className="flex justify-between">
                      <dt className="font-bold text-[#0f172a]">TỒN ĐẦU KỲ</dt>
                      <dd className="font-bold tabular-nums">{formatShiftAmount(computed.tonDauKy)}</dd>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-[#e2e8f0]">
                      <dt className="font-bold text-[#047857]">NHẬP TRONG KỲ</dt>
                      <dd className="font-bold text-[#047857] tabular-nums">
                        {formatShiftAmount(computed.nhapTrongKy)}
                      </dd>
                    </div>
                    <div className="flex justify-between pl-3 text-[12.5px] text-[#475569]">
                      <dt>1. Tiếp quỹ</dt>
                      <dd className="tabular-nums">{formatShiftAmount(computed.tiepQuyTrongKy)}</dd>
                    </div>
                    <div className="flex justify-between pl-3 text-[12.5px] text-[#475569]">
                      <dt>2. Thu khác</dt>
                      <dd className="tabular-nums">{formatShiftAmount(computed.thuKhac)}</dd>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-[#e2e8f0]">
                      <dt className="font-bold text-[#be123c]">XUẤT TRONG KỲ</dt>
                      <dd className="font-bold text-[#be123c] tabular-nums">
                        {formatShiftAmount(computed.xuatTrongKy)}
                      </dd>
                    </div>
                    <div className="flex justify-between pl-3 text-[12.5px] text-[#475569]">
                      <dt>1. Mua lại (TM + Hao vàng)</dt>
                      <dd className="tabular-nums">{formatShiftAmount(computed.muaLaiTrongKy)}</dd>
                    </div>
                    <div className="flex justify-between pl-3 text-[12.5px] text-[#475569]">
                      <dt>3. Chi khác (CP khác + Ship)</dt>
                      <dd className="tabular-nums">{formatShiftAmount(computed.chiKhacTrongKy)}</dd>
                    </div>
                    <div className="flex justify-between pt-2 border-t border-[#cbd5e1] text-[14px]">
                      <dt className="font-extrabold text-[#0f172a]">TỒN CUỐI KỲ</dt>
                      <dd className="font-extrabold text-[#1d4ed8] tabular-nums">
                        {formatShiftAmount(computed.tonCuoiKy)}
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
                        {formatShiftAmount(computed.tienMatThucTe)}
                      </dd>
                    </div>
                    <div className="flex justify-between pl-3 text-[12px] text-[#64748b]">
                      <dt>Kiểm đếm két</dt>
                      <dd className="tabular-nums">
                        {formatShiftAmount(computed.tongKiemDemTienMat)}
                      </dd>
                    </div>
                    <div className="flex justify-between pl-3 text-[12px] text-[#64748b]">
                      <dt>Khoản quỹ lẻ</dt>
                      <dd className="tabular-nums">{formatShiftAmount(computed.tongQuyLe)}</dd>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-[#e2e8f0]">
                      <dt className="font-semibold text-[#334155]">CK CÁ NHÂN</dt>
                      <dd className="font-bold text-[#0f172a] tabular-nums">
                        {formatShiftAmount(computed.ckCaNhan)}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="font-semibold text-[#334155]">
                        TỔNG SỔ QUỸ
                        {computed.tienLech !== 0 && (
                          <span className="block text-[11px] font-normal text-[#b45309]">
                            Đã trừ tiền lệch: -{formatShiftAmount(computed.tienLech)}
                          </span>
                        )}
                      </dt>
                      <dd className="font-bold text-[#0f172a] tabular-nums">
                        {formatShiftAmount(computed.tongSoQuy)}
                      </dd>
                    </div>
                    <div className="flex justify-between">
                      <dt className="font-semibold text-[#334155]">PHẦN MỀM</dt>
                      <dd className="font-bold text-[#0f172a] tabular-nums">
                        {formatShiftAmount(computed.phanMem)}
                      </dd>
                    </div>
                    <div className="flex justify-between pt-2 border-t border-[#cbd5e1] text-[14px]">
                      <dt className="font-extrabold text-[#0f172a]">CHÊNH LỆCH</dt>
                      <dd className={`font-extrabold tabular-nums ${diffSoQuyTone}`}>
                        {formatShiftAmount(computed.chenhLechSoQuy)}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>
            </section>
          </div>

          {/* Row 1.5: LỊCH SỬ ĐÃ NỘP TIỀN HÀNG (GHI RÕ NỘP NGÀY NÀO, BAO NHIÊU TIỀN) */}
          <section
            className={`${
              mobileReportSection === 'history' ? 'block' : 'hidden lg:block'
            } rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-3.5 sm:p-4 space-y-3`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f1f5f9] pb-2.5">
              <div>
                <h2 className="text-[15px] font-extrabold text-[#0f172a]">
                  Lịch sử đã nộp tiền hàng ({formatMonthLabelVN(monthId)})
                </h2>
                <p className="text-[12px] text-[#64748b]">
                  Tự động ghi nhận ngày nộp và số tiền khi bấm "Đã nộp" tại mục Thực nộp.
                </p>
              </div>
              <div className="text-right tabular-nums">
                <span className="text-[11px] font-semibold text-[#64748b] block">
                  Tổng đã nộp ({submittedHistoryDays.length} ngày)
                </span>
                <span className="text-[15px] font-extrabold text-[#047857]">
                  {formatShiftAmount(
                    submittedHistoryDays.reduce(
                      (acc, d) => acc + (d.submittedAmount || d.pendingAmount),
                      0
                    )
                  )}{' '}
                  <span className="text-[11.5px] font-semibold text-[#64748b]">
                    (≈{' '}
                    {formatShiftVndHint(
                      submittedHistoryDays.reduce(
                        (acc, d) => acc + (d.submittedAmount || d.pendingAmount),
                        0
                      )
                    )}
                    )
                  </span>
                </span>
              </div>
            </div>

            {submittedHistoryDays.length === 0 ? (
              <p className="py-2 text-[12.5px] text-[#94a3b8]">
                Chưa có khoản nộp tiền hàng nào trong tháng này. Khi nộp tiền, hãy bấm nút{' '}
                <strong className="text-[#047857]">Đã nộp</strong> ngay bên cạnh ô{' '}
                <strong className="text-[#334155]">Thực nộp (còn lại)</strong>.
              </p>
            ) : (
              <>
                {/* Mobile Card List (Zero horizontal swipe) */}
                <div className="sm:hidden divide-y divide-[#f1f5f9]">
                  {submittedHistoryDays.map((d) => {
                    const amt = d.submittedAmount || d.pendingAmount;
                    return (
                      <div key={d.day} className="py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[13px] font-bold text-[#0f172a]">
                            Ngày {String(d.day).padStart(2, '0')}/
                            {String(monthData.month).padStart(2, '0')}/{monthData.year}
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
                          {!isReadOnly && (
                            <button
                              type="button"
                              onClick={() => handleUndoDaySubmitted(d.day)}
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
                        {!isReadOnly && <th className="py-2 pl-3 text-right">Thao tác</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f1f5f9]">
                      {submittedHistoryDays.map((d) => {
                        const amt = d.submittedAmount || d.pendingAmount;
                        return (
                          <tr key={d.day} className="hover:bg-[#f8fafc]">
                            <td className="py-2 pr-3 font-bold text-[#0f172a]">
                              Ngày {String(d.day).padStart(2, '0')}/
                              {String(monthData.month).padStart(2, '0')}/{monthData.year}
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
                            {!isReadOnly && (
                              <td className="py-2 pl-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleUndoDaySubmitted(d.day)}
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

            {pendingSubmissionDays.length > 0 && (
              <div className="rounded-xl bg-[#fffbeb] border border-[#fde68a] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                <span className="font-bold text-[#92400e]">
                  Chưa nộp về ({pendingSubmissionDays.length} ngày · Tổng:{' '}
                  {formatShiftAmount(computed.tienHangChuaNopAuto)}):
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {pendingSubmissionDays.map((d) => (
                    <span
                      key={d.day}
                      className="inline-flex items-center gap-1.5 rounded-md bg-white border border-[#fcd34d] px-2 py-0.5 text-[12px] tabular-nums"
                    >
                      <span className="font-bold text-[#92400e]">
                        Ngày {d.day}: {formatShiftAmount(d.pendingAmount)}
                      </span>
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() => handleMarkDaySubmitted(d.day, d.pendingAmount)}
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
                <p className="text-[11.5px] sm:text-[12px] text-[#64748b]">
                  {isReadOnly
                    ? 'Chạm vào ngày bất kỳ để xem chi tiết số liệu.'
                    : 'Chạm vào ngày bất kỳ để quay lại chỉnh sửa trực tiếp.'}
                </p>
              </div>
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

            {/* Mobile Native Card List (NO horizontal table swipe!) */}
            <div className="md:hidden p-2.5 space-y-2">
              {/* Compact Monthly Total Card */}
              <div className="rounded-xl bg-[#eff6ff] border border-[#bfdbfe] p-2.5 grid grid-cols-3 gap-2 text-[11.5px] tabular-nums">
                <div>
                  <span className="text-[#1e40af] block text-[10.5px] font-semibold">
                    Tổng DT
                  </span>
                  <strong className="text-[#0f172a] text-[13px]">
                    {formatShiftAmount(computed.totals.doanhThu)}
                  </strong>
                </div>
                <div>
                  <span className="text-[#1e40af] block text-[10.5px] font-semibold">
                    Tổng Tiếp quỹ
                  </span>
                  <strong className="text-[#1d4ed8] text-[13px]">
                    {formatShiftAmount(computed.totals.tiepQuy)}
                  </strong>
                </div>
                <div>
                  <span className="text-[#1e40af] block text-[10.5px] font-semibold">
                    Tổng Mua lại
                  </span>
                  <strong className="text-[#0f172a] text-[13px]">
                    {formatShiftAmount(computed.totals.tongMuaLai)}
                  </strong>
                </div>
              </div>

              {displayedDailyRows.map((d) => {
                const totalTransfer = d.caThe + d.ckQrMb + d.cod;
                const totalBuyback = d.muaLaiTm + d.haoVang;
                return (
                  <button
                    key={d.day}
                    type="button"
                    onClick={() => {
                      setSelectedDay(d.day);
                      setMobileEntrySection('daily');
                      setActiveSubTab('entry');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className={`w-full text-left rounded-xl border p-2.5 space-y-2 transition-colors cursor-pointer ${
                      d.isPendingSubmission
                        ? 'border-[#fcd34d] bg-[#fffbeb]/50'
                        : 'border-[#e2e8f0] bg-white active:bg-[#f8fafc]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-extrabold text-[#0f172a] tabular-nums">
                        Ngày {String(d.day).padStart(2, '0')}/
                        {String(monthData.month).padStart(2, '0')}
                      </span>
                      {d.pendingAmount <= 0 ? (
                        <span className="text-[11px] font-semibold text-[#64748b]">
                          {isReadOnly ? 'Xem chi tiết' : 'Chạm để sửa'}
                        </span>
                      ) : d.submitted ? (
                        <span className="text-[11px] font-bold text-[#047857]">
                          ✓ Đã nộp {formatShiftAmount(d.submittedAmount || d.pendingAmount)}
                          {formatRemittanceDateShort(d)
                            ? ` (${formatRemittanceDateShort(d)})`
                            : ''}
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-[#b45309]">
                          Chưa nộp: {formatShiftAmount(d.pendingAmount)}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-x-2 gap-y-1.5 text-[11.5px] tabular-nums">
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
                          {(d.nopThem || 0) !== 0 ? 'Thực nộp (gồm thêm)' : 'Thực nộp'}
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
                    </div>
                  </button>
                );
              })}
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
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9]">
                  {displayedDailyRows.map((d) => (
                    <tr
                      key={d.day}
                      onClick={() => {
                        setSelectedDay(d.day);
                        setActiveSubTab('entry');
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className={`hover:bg-[#eff6ff]/50 transition-colors cursor-pointer ${
                        d.isPendingSubmission ? 'bg-[#fffbeb]/60' : ''
                      }`}
                    >
                      <td className="sticky left-0 z-10 bg-white px-2.5 py-2 text-center font-bold text-[#0f172a] border-r border-[#e2e8f0]">
                        {d.day}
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
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-[#f1f5f9] border-t-2 border-[#cbd5e1] font-extrabold text-[#0f172a]">
                    <td className="sticky left-0 z-10 bg-[#f1f5f9] px-2.5 py-2.5 text-center border-r border-[#cbd5e1]">
                      TỔNG
                    </td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.doanhThu)}</td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.caThe)}</td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.ckQrMb)}</td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.cod)}</td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.tm24k)}</td>
                    <td className="px-2.5 py-2.5 text-right text-[#1d4ed8]">
                      {formatShiftAmount(computed.totals.dtNop + computed.totals.bHanh)}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.traCoc)}</td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.cocMoi)}</td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.bHanh)}</td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.tiepQuy)}</td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.stThucNop)}</td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.nopThem)}</td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.dt24k)}</td>
                    <td className="px-2.5 py-2.5 text-center text-[#b45309]">
                      {computed.tienHangChuaNopVe > 0
                        ? formatShiftAmount(computed.tienHangChuaNopVe)
                        : 'Đủ'}
                    </td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.muaLaiTm)}</td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.muaLaiKtCk)}</td>
                    <td className="px-2.5 py-2.5 text-right">{formatShiftAmount(computed.totals.haoVang)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          {/* Row 3: Chi phí khác, Chi ship & Kiểm đếm chi tiết */}
          <div
            className={`${
              mobileReportSection === 'history' ? 'grid' : 'hidden lg:grid'
            } grid-cols-1 lg:grid-cols-3 gap-3`}
          >
            <section className="rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-4">
              <div className="flex items-center justify-between border-b border-[#f1f5f9] pb-2 mb-2.5">
                <h3 className="text-[14px] font-extrabold text-[#0f172a]">Chi phí khác</h3>
                <span className="text-[13.5px] font-extrabold text-[#1d4ed8] tabular-nums">
                  {formatShiftAmount(computed.tongChiPhiKhac)}
                </span>
              </div>
              {monthData.chiPhiKhac.length === 0 ? (
                <p className="text-[12.5px] text-[#94a3b8]">Không có dữ liệu.</p>
              ) : (
                <div className="divide-y divide-[#f1f5f9] text-[12.5px]">
                  {monthData.chiPhiKhac.map((item) => (
                    <div key={item.id} className="py-1.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        {item.day && (
                          <span className="text-[#64748b] mr-1.5 font-semibold tabular-nums">
                            N{item.day}:
                          </span>
                        )}
                        <span className="text-[#0f172a]">{item.content || '(Chưa nhập)'}</span>
                      </div>
                      <span className="font-bold text-[#0f172a] tabular-nums shrink-0">
                        {formatShiftAmount(item.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-4">
              <div className="flex items-center justify-between border-b border-[#f1f5f9] pb-2 mb-2.5">
                <h3 className="text-[14px] font-extrabold text-[#0f172a]">Chi ship</h3>
                <span className="text-[13.5px] font-extrabold text-[#1d4ed8] tabular-nums">
                  {formatShiftAmount(computed.tongChiShip)}
                </span>
              </div>
              {monthData.chiShip.length === 0 ? (
                <p className="text-[12.5px] text-[#94a3b8]">Không có dữ liệu.</p>
              ) : (
                <div className="divide-y divide-[#f1f5f9] text-[12.5px]">
                  {monthData.chiShip.map((item) => (
                    <div key={item.id} className="py-1.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        {item.day && (
                          <span className="text-[#64748b] mr-1.5 font-semibold tabular-nums">
                            N{item.day}:
                          </span>
                        )}
                        <span className="text-[#0f172a]">{item.content || '(Chưa nhập)'}</span>
                      </div>
                      <span className="font-bold text-[#0f172a] tabular-nums shrink-0">
                        {formatShiftAmount(item.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-4">
              <div className="flex items-center justify-between border-b border-[#f1f5f9] pb-2 mb-2.5">
                <h3 className="text-[14px] font-extrabold text-[#0f172a]">Kiểm đếm & Quỹ lẻ</h3>
                <span className="text-[13.5px] font-extrabold text-[#1d4ed8] tabular-nums">
                  {formatShiftAmount(computed.tienMatThucTe)}
                </span>
              </div>
              <div className="space-y-2 text-[12.5px]">
                <div>
                  <p className="text-[11px] font-bold uppercase text-[#64748b] mb-1">
                    Tiền mặt két ({formatShiftAmount(computed.tongKiemDemTienMat)})
                  </p>
                  {monthData.cashCounts.filter((c) => evaluateCashExpression(c.expression) !== 0)
                    .length === 0 ? (
                    <p className="text-[#94a3b8]">Chưa nhập.</p>
                  ) : (
                    monthData.cashCounts.map((c) => {
                      const val = evaluateCashExpression(c.expression);
                      if (val === 0 && !c.label.trim()) return null;
                      return (
                        <div key={c.id} className="flex justify-between py-0.5">
                          <span className="text-[#334155] truncate">{c.label || 'Tiền mặt'}</span>
                          <span className="font-bold tabular-nums">{formatShiftAmount(val)}</span>
                        </div>
                      );
                    })
                  )}
                </div>
                <div className="pt-2 border-t border-[#f1f5f9]">
                  <p className="text-[11px] font-bold uppercase text-[#64748b] mb-1">
                    Khoản quỹ lẻ ({formatShiftAmount(computed.tongQuyLe)})
                  </p>
                  {monthData.adjustments.filter((a) => evaluateCashExpression(a.expression) !== 0)
                    .length === 0 ? (
                    <p className="text-[#94a3b8]">Chưa nhập.</p>
                  ) : (
                    monthData.adjustments.map((a) => {
                      const val = evaluateCashExpression(a.expression);
                      if (val === 0 && !a.label.trim()) return null;
                      return (
                        <div key={a.id} className="flex justify-between py-0.5 gap-2">
                          <span className="text-[#334155] truncate">
                            {a.label || 'Khoản lẻ'}
                            {a.expression && a.expression !== String(val) && (
                              <span className="ml-1 text-[11px] text-[#94a3b8] font-mono">
                                ({a.expression})
                              </span>
                            )}
                          </span>
                          <span className="font-bold tabular-nums shrink-0">
                            {formatShiftAmount(val)}
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
