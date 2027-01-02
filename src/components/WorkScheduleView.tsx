import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  Download,
  FileSpreadsheet,
  Gem,
  ImageDown,
  Loader2,
  Moon,
  Pencil,
  Phone,
  RotateCcw,
  Search,
  Share2,
  Sparkles,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  getDefaultWeekForMonth,
  getJewelerShiftForDay,
  getMonthDays,
  getMonthWeeks,
  JEWELER_STAFF,
  resolveStaffPhone,
  sanitizeStaffPhone,
  STORE_DEPARTMENT_NAME,
  toDialablePhone,
  type ScheduleDayInfo,
  type ScheduleStaffMember,
  type ScheduleSubMode,
  type ShiftCode,
  type WeekTabId,
  type WorkScheduleStore,
} from '../data/workScheduleData';
import { saveWorkScheduleToCloud } from '../services/scheduleApi';
import {
  publishActivityNotification,
  type NotificationFocusRequest,
} from '../services/activityNotificationApi';
import {
  FOCUS_ROW_HIGHLIGHT_CLASS,
  useNotificationRowHighlight,
  useTimedHighlightState,
} from '../utils/notificationFocus';
import {
  exportMonthlyJewelerScheduleExcel,
  exportWeeklyStaffScheduleExcel,
  mapShiftToExcelCode,
} from '../services/scheduleExcelExport';
import {
  generateWeeklyScheduleImage,
  type WeeklyScheduleImageResult,
} from '../services/scheduleImageExport';
import { matchesStaffDisplayName, normalizeStaffCode } from '../types/auth';
import { getTodayVN } from '../services/sheetsApi';
import { ScheduleAiModal } from './ScheduleAiModal';
import type { AiProposedShiftCode } from '../services/scheduleAiApi';

interface WorkScheduleViewProps {
  store: WorkScheduleStore;
  selectedYear: number;
  selectedMonth: number;
  onChangeMonthYear: (year: number, month: number) => void;
  isAdmin: boolean;
  canSelectAllStaff?: boolean;
  canUseScheduleAi?: boolean;
  canViewLeaveReport?: boolean;
  canManageJewelerSchedule?: boolean;
  canExportScheduleExcel?: boolean;
  isScheduleLocked?: boolean;
  onRequestUnlockSchedule?: () => Promise<void> | void;
  currentUserCode?: string;
  currentUserName?: string;
  onUpdateStore: (updater: (prev: WorkScheduleStore) => WorkScheduleStore) => void;
  openRegisterTrigger: number;
  openAddStaffTrigger: number;
  scheduleSubMode?: ScheduleSubMode;
  onChangeScheduleSubMode?: (mode: ScheduleSubMode) => void;
  focusRequest?: NotificationFocusRequest | null;
  onNotify?: (type: 'success' | 'error', message: string) => void;
}

const SHIFT_CYCLE: ShiftCode[] = ['S', 'C', 'OFF', 'FULL', 'P', ''];
const JEWELER_SHIFT_CYCLE: Array<Exclude<ShiftCode, ''>> = ['HC2', 'OFF', 'S', 'C', 'P'];

const SHORT_WEEKDAY_MAP: Record<string, string> = {
  'Thứ Hai': 'T2',
  'Thứ Ba': 'T3',
  'Thứ Tư': 'T4',
  'Thứ Năm': 'T5',
  'Thứ Sáu': 'T6',
  'Thứ Bảy': 'T7',
  'Chủ Nhật': 'CN',
};

function getShiftCellStyle(code: ShiftCode): string {
  switch (code) {
    case 'S':
      return 'bg-[#dbeafe] border-[#bfdbfe] text-[#1d4ed8] hover:bg-[#cfe4fe]';
    case 'C':
      return 'bg-[#fef0bd] border-[#fde68a] text-[#92400e] hover:bg-[#fde9a2]';
    case 'OFF':
      return 'bg-[#e5e7eb] border-[#d1d5db] text-[#334155] hover:bg-[#dcdfe4]';
    case 'FULL':
    case 'HC2':
      return 'bg-[#dcfce7] border-[#bbf7d0] text-[#15803d] hover:bg-[#cef8dc]';
    case 'P':
      return 'bg-[#f3e8ff] border-[#d8b4fe] text-[#7e22ce] hover:bg-[#e9d5ff]';
    default:
      return 'bg-white border-[#e2e8f0] text-[#94a3b8] hover:border-[#cbd5e1] hover:bg-[#f8fafc]';
  }
}

const ONE_DAY_UTC_MS = 86_400_000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toUtcDayMs(d: ScheduleDayInfo): number {
  return Date.UTC(d.year, d.month - 1, d.day);
}

function formatOffDayRanges(days: ScheduleDayInfo[]): string {
  if (days.length === 0) return '';
  const sorted = [...days].sort((a, b) => toUtcDayMs(a) - toUtcDayMs(b));
  const groups: ScheduleDayInfo[][] = [];

  for (const d of sorted) {
    const prevGroup = groups[groups.length - 1];
    if (!prevGroup) {
      groups.push([d]);
      continue;
    }
    const prevLast = prevGroup[prevGroup.length - 1];
    const diff = toUtcDayMs(d) - toUtcDayMs(prevLast);
    if (diff === 0) continue;
    if (diff === ONE_DAY_UTC_MS) {
      prevGroup.push(d);
    } else {
      groups.push([d]);
    }
  }

  return groups
    .map((grp) => {
      const first = grp[0];
      const last = grp[grp.length - 1];
      if (grp.length === 1) {
        return `${pad2(first.day)}/${pad2(first.month)}/${first.year}`;
      }
      if (first.year === last.year && first.month === last.month) {
        return `${pad2(first.day)}-${pad2(last.day)}/${pad2(first.month)}/${first.year}`;
      }
      if (first.year === last.year) {
        return `${pad2(first.day)}/${pad2(first.month)}-${pad2(last.day)}/${pad2(last.month)}/${first.year}`;
      }
      return `${pad2(first.day)}/${pad2(first.month)}/${first.year}-${pad2(last.day)}/${pad2(last.month)}/${last.year}`;
    })
    .join(', ');
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.top = '-9999px';
    el.style.left = '-9999px';
    document.body.appendChild(el);
    el.focus();
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export const WorkScheduleView: React.FC<WorkScheduleViewProps> = ({
  store,
  selectedYear,
  selectedMonth,
  onChangeMonthYear,
  isAdmin,
  canSelectAllStaff = isAdmin,
  canUseScheduleAi,
  canViewLeaveReport,
  canManageJewelerSchedule,
  canExportScheduleExcel,
  isScheduleLocked = false,
  onRequestUnlockSchedule,
  currentUserCode,
  currentUserName,
  onUpdateStore,
  openRegisterTrigger,
  openAddStaffTrigger,
  scheduleSubMode,
  onChangeScheduleSubMode,
  focusRequest,
  onNotify,
}) => {
  const canEditShifts = isAdmin && !isScheduleLocked;
  const allowScheduleAi = canUseScheduleAi ?? isAdmin;
  const allowLeaveReport = canViewLeaveReport ?? isAdmin;
  const allowJewelerSchedule = canManageJewelerSchedule ?? canSelectAllStaff;
  const allowExportScheduleExcel = canExportScheduleExcel ?? canSelectAllStaff;
  const [highlightedStaffId, setHighlightedStaffId, highlightPulse, triggerStaffHighlight] =
    useTimedHighlightState();

  useNotificationRowHighlight(
    highlightedStaffId ? `schedule-staff:${highlightedStaffId}` : null,
    highlightPulse,
    () => setHighlightedStaffId(null)
  );
  const allowAllStaffSelection = canSelectAllStaff;
  const [todayIso, setTodayIso] = useState<string>(() => getTodayVN());
  useEffect(() => {
    const syncToday = () => {
      const next = getTodayVN();
      setTodayIso((prev) => (prev === next ? prev : next));
    };
    const timer = window.setInterval(syncToday, 60_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') syncToday();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const [isJewelerLocked, setIsJewelerLocked] = useState<boolean>(true);
  const jewelerShiftsSnapshotRef = useRef<Record<string, ShiftCode> | null>(null);
  const canEditJewelerShifts = allowJewelerSchedule && !isJewelerLocked;

  const [internalSubMode, setInternalSubMode] = useState<ScheduleSubMode>('staff');
  const activeSubMode: ScheduleSubMode = allowJewelerSchedule
    ? scheduleSubMode ?? internalSubMode
    : 'staff';

  const handleSelectSubMode = (nextMode: ScheduleSubMode) => {
    if (!allowJewelerSchedule) return;
    setInternalSubMode(nextMode);
    onChangeScheduleSubMode?.(nextMode);
  };

  const registerableStaff = useMemo<ScheduleStaffMember[]>(() => {
    if (allowAllStaffSelection) return store.staff;
    const normalizedCode = normalizeStaffCode(currentUserCode);
    const matched = store.staff.filter(
      (s) =>
        (normalizedCode && s.code.toUpperCase() === normalizedCode) ||
        matchesStaffDisplayName(currentUserName, s.name)
    );
    if (matched.length > 0) return matched;
    return [
      {
        id: normalizedCode || currentUserName?.trim() || 'SELF',
        name: currentUserName?.trim() || normalizedCode || 'Nhân viên',
        code: normalizedCode || 'NV',
      },
    ];
  }, [allowAllStaffSelection, store.staff, currentUserCode, currentUserName]);

  const monthDays = useMemo(
    () => getMonthDays(selectedYear, selectedMonth),
    [selectedYear, selectedMonth]
  );
  const monthWeeks = useMemo(
    () => getMonthWeeks(selectedYear, selectedMonth),
    [selectedYear, selectedMonth]
  );

  const [activeWeek, setActiveWeek] = useState<WeekTabId>(() =>
    getDefaultWeekForMonth(selectedYear, selectedMonth)
  );
  const [searchQuery, setSearchQuery] = useState('');

  // Modal: Đăng kí ca làm việc theo tuần
  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const [regStaffId, setRegStaffId] = useState<string>(registerableStaff[0]?.id || '');
  const [regWeekId, setRegWeekId] = useState<Exclude<WeekTabId, 'all'>>(() =>
    getDefaultWeekForMonth(selectedYear, selectedMonth)
  );
  const [regDraft, setRegDraft] = useState<Record<string, ShiftCode>>({});
  const [isSavingReg, setIsSavingReg] = useState(false);

  // Modal: AI xếp ca làm việc theo tuần
  const [isAiScheduleOpen, setIsAiScheduleOpen] = useState(false);

  const aiInitialWeekId = useMemo<Exclude<WeekTabId, 'all'>>(() => {
    if (activeWeek !== 'all' && monthWeeks.some((w) => w.id === activeWeek)) {
      return activeWeek;
    }
    const def = getDefaultWeekForMonth(selectedYear, selectedMonth);
    return monthWeeks.some((w) => w.id === def) ? def : monthWeeks[0]?.id || 'w1';
  }, [activeWeek, monthWeeks, selectedMonth, selectedYear]);

  const handleApplyAiSchedule = useCallback(
    async (
      weekId: Exclude<WeekTabId, 'all'>,
      proposedShifts: Record<string, AiProposedShiftCode>
    ) => {
      if (isScheduleLocked) {
        if (!onRequestUnlockSchedule) {
          onNotify?.('error', 'Lịch đang khóa. Vui lòng bấm Sửa ca trước khi áp dụng.');
          return;
        }
        await onRequestUnlockSchedule();
      }

      onUpdateStore((prev) => ({
        ...prev,
        shifts: {
          ...prev.shifts,
          ...proposedShifts,
        },
      }));

      setActiveWeek(weekId);
      const targetWeekLabel =
        monthWeeks.find((w) => w.id === weekId)?.label || `Tuần ${weekId.replace('w', '')}`;
      onNotify?.(
        'success',
        `Đã áp dụng lịch AI xếp cho ${targetWeekLabel} — hãy bấm Lưu ca để chốt lên đám mây.`
      );
    },
    [isScheduleLocked, monthWeeks, onNotify, onRequestUnlockSchedule, onUpdateStore]
  );

  const lastHandledFocusTokenRef = useRef<number>(0);

  useEffect(() => {
    if (!focusRequest || focusRequest.module !== 'schedule') return;
    if (lastHandledFocusTokenRef.current === focusRequest.token) return;
    const { subTab, recordId, staffName, monthId } = focusRequest.target;
    if (monthId && /^\d{4}-\d{2}$/.test(monthId)) {
      const [yStr, mStr] = monthId.split('-');
      const yr = Number(yStr);
      const mo = Number(mStr);
      if (yr >= 2024 && mo >= 1 && mo <= 12 && (yr !== selectedYear || mo !== selectedMonth)) {
        onChangeMonthYear(yr, mo);
        return;
      }
    }
    lastHandledFocusTokenRef.current = focusRequest.token;
    if (subTab === 'jeweler') {
      handleSelectSubMode('jeweler');
      return;
    }
    handleSelectSubMode('staff');
    if (subTab && (subTab === 'all' || /^w[1-5]$/.test(subTab))) {
      setActiveWeek(subTab as WeekTabId);
    }
    setSearchQuery('');
    const matched =
      (recordId ? store.staff.find((s) => s.id === recordId) : undefined) ||
      (staffName
        ? store.staff.find((s) => matchesStaffDisplayName(staffName, s.name) || s.code.toUpperCase() === staffName.toUpperCase())
        : undefined);
    if (matched) {
      triggerStaffHighlight(matched.id);
    }
  }, [focusRequest, store.staff, selectedYear, selectedMonth, onChangeMonthYear, triggerStaffHighlight]);

  // Modal: Thêm / Sửa nhân viên
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<ScheduleStaffMember | null>(null);
  const [staffNameInput, setStaffNameInput] = useState('');
  const [staffCodeInput, setStaffCodeInput] = useState('');
  const [staffPhoneInput, setStaffPhoneInput] = useState('');

  // Modal: Admin chỉnh sửa nhanh SĐT nhân viên (khả dụng kể cả khi lịch đã khóa)
  const [phoneModalStaff, setPhoneModalStaff] = useState<ScheduleStaffMember | null>(null);
  const [phoneDraftInput, setPhoneDraftInput] = useState('');
  const [isSavingPhone, setIsSavingPhone] = useState(false);

  // Modal: Xuất ảnh lịch làm việc tuần
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportWeekId, setExportWeekId] = useState<Exclude<WeekTabId, 'all'>>(() =>
    getDefaultWeekForMonth(selectedYear, selectedMonth)
  );
  const [exportResult, setExportResult] = useState<WeeklyScheduleImageResult | null>(null);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);

  // Reset active week cleanly whenever the selected month/year changes
  useEffect(() => {
    const nextDefault = getDefaultWeekForMonth(selectedYear, selectedMonth);
    setActiveWeek(nextDefault);
    setRegWeekId(nextDefault);
    setExportWeekId(nextDefault);
    setIsJewelerLocked(true);
    jewelerShiftsSnapshotRef.current = null;
  }, [selectedYear, selectedMonth]);

  const handleStepMonth = (delta: number) => {
    let nextMonth = selectedMonth + delta;
    let nextYear = selectedYear;
    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    } else if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    if (nextYear < 2024 || nextYear > 2030) return;
    onChangeMonthYear(nextYear, nextMonth);
  };

  // Keep regStaffId valid for current user's allowed list
  useEffect(() => {
    if (registerableStaff.length === 0) return;
    if (!allowAllStaffSelection) {
      if (!registerableStaff.some((s) => s.id === regStaffId)) {
        setRegStaffId(registerableStaff[0].id);
      }
      return;
    }
    if (!regStaffId) {
      setRegStaffId(registerableStaff[0].id);
    }
  }, [allowAllStaffSelection, registerableStaff, regStaffId]);

  // Open Register modal from top header button
  const prevRegTrigger = useRef(openRegisterTrigger);
  useEffect(() => {
    if (openRegisterTrigger !== prevRegTrigger.current) {
      prevRegTrigger.current = openRegisterTrigger;
      const defaultWeek: Exclude<WeekTabId, 'all'> =
        activeWeek === 'all'
          ? getDefaultWeekForMonth(selectedYear, selectedMonth)
          : activeWeek;
      const matchedSelf = currentUserCode
        ? registerableStaff.find(
            (s) => s.code.toUpperCase() === currentUserCode.toUpperCase()
          )
        : undefined;
      const defaultStaffId = allowAllStaffSelection
        ? matchedSelf?.id || registerableStaff[0]?.id || ''
        : registerableStaff[0]?.id || '';
      setRegStaffId(defaultStaffId);
      setRegWeekId(defaultWeek);
      setIsRegisterOpen(true);
    }
  }, [
    openRegisterTrigger,
    activeWeek,
    allowAllStaffSelection,
    registerableStaff,
    currentUserCode,
    selectedYear,
    selectedMonth,
  ]);

  // Open Add Staff modal from top header button (Admin & unlocked only)
  const prevAddTrigger = useRef(openAddStaffTrigger);
  useEffect(() => {
    if (openAddStaffTrigger !== prevAddTrigger.current) {
      prevAddTrigger.current = openAddStaffTrigger;
      if (!canEditShifts) return;
      setEditingStaff(null);
      setStaffNameInput('');
      setStaffCodeInput('');
      setStaffPhoneInput('');
      setStaffModalOpen(true);
    }
  }, [openAddStaffTrigger, canEditShifts]);

  // Visible days for current tab (each week runs full Mon–Sun, including cross-month days)
  const visibleDays: ScheduleDayInfo[] = useMemo(() => {
    if (activeWeek === 'all') return monthDays;
    const weekDef = monthWeeks.find((w) => w.id === activeWeek) || monthWeeks[0];
    return weekDef ? weekDef.days : monthDays;
  }, [activeWeek, monthDays, monthWeeks]);

  // Days inside the registration modal week (full Mon–Sun including cross-month days)
  const regWeekDays: ScheduleDayInfo[] = useMemo(() => {
    const weekDef = monthWeeks.find((w) => w.id === regWeekId) || monthWeeks[0];
    return weekDef ? weekDef.days : monthDays;
  }, [regWeekId, monthDays, monthWeeks]);

  // Populate registration draft whenever staff or week changes inside modal
  useEffect(() => {
    if (!isRegisterOpen || !regStaffId) return;
    const nextDraft: Record<string, ShiftCode> = {};
    for (const d of regWeekDays) {
      nextDraft[d.key] = store.registrations[`${regStaffId}__${d.key}`] || '';
    }
    setRegDraft(nextDraft);
  }, [isRegisterOpen, regStaffId, regWeekDays, store.registrations]);

  // Filtered staff list by search query
  const filteredStaff = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return store.staff;
    return store.staff.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        resolveStaffPhone(s).toLowerCase().includes(q)
    );
  }, [store.staff, searchQuery]);

  // Daily S & C summary counts across monthDays + any cross-month carryover days in monthWeeks
  const dailyCounts = useMemo(() => {
    const counts: Record<string, { s: number; c: number; morningStaff: string[]; afternoonStaff: string[] }> = {};
    const allDaysMap = new Map<string, ScheduleDayInfo>();
    for (const d of monthDays) {
      allDaysMap.set(d.key, d);
    }
    for (const w of monthWeeks) {
      for (const d of w.days) {
        if (!allDaysMap.has(d.key)) {
          allDaysMap.set(d.key, d);
        }
      }
    }
    for (const d of allDaysMap.values()) {
      const morningStaff: string[] = [];
      const afternoonStaff: string[] = [];
      for (const st of store.staff) {
        const code = store.shifts[`${st.id}__${d.key}`] || '';
        if (code === 'S' || code === 'FULL') {
          morningStaff.push(st.name);
        }
        if (code === 'C' || code === 'FULL') {
          afternoonStaff.push(st.name);
        }
      }
      counts[d.key] = {
        s: morningStaff.length,
        c: afternoonStaff.length,
        morningStaff,
        afternoonStaff,
      };
    }
    return counts;
  }, [store.staff, store.shifts, monthDays, monthWeeks]);

  const handleCycleShift = (staffId: string, dayKey: string) => {
    if (!canEditShifts) return;
    const key = `${staffId}__${dayKey}`;
    onUpdateStore((prev) => {
      const current = prev.shifts[key] || '';
      const idx = SHIFT_CYCLE.indexOf(current);
      const next = SHIFT_CYCLE[(idx + 1) % SHIFT_CYCLE.length];
      const nextShifts = { ...prev.shifts };
      if (next) {
        nextShifts[key] = next;
      } else {
        delete nextShifts[key];
      }
      return { ...prev, shifts: nextShifts };
    });
  };

  const handleQuickFillReg = (code: ShiftCode) => {
    const next: Record<string, ShiftCode> = {};
    for (const d of regWeekDays) {
      next[d.key] = code;
    }
    setRegDraft(next);
  };

  const handleSaveRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetStaffId = allowAllStaffSelection
      ? regStaffId
      : registerableStaff[0]?.id || regStaffId;
    if (!targetStaffId || isSavingReg) return;
    const staffMember =
      registerableStaff.find((s) => s.id === targetStaffId) ||
      store.staff.find((s) => s.id === targetStaffId);
    const weekDef = monthWeeks.find((w) => w.id === regWeekId);

    const nextRegs = { ...store.registrations };
    const registrationPatch: Record<string, ShiftCode> = {};
    const selectedShiftSummaryParts: string[] = [];

    for (const d of regWeekDays) {
      const key = `${targetStaffId}__${d.key}`;
      const val = regDraft[d.key] || '';
      registrationPatch[key] = val;
      if (val) {
        nextRegs[key] = val;
        const shortWd = SHORT_WEEKDAY_MAP[d.weekdayLabel] || d.weekdayLabel;
        selectedShiftSummaryParts.push(`${shortWd}: ${val}`);
      } else {
        delete nextRegs[key];
      }
    }

    const nextStore: WorkScheduleStore = {
      ...store,
      registrations: nextRegs,
    };

    onUpdateStore(() => nextStore);
    setIsSavingReg(true);
    const { synced, errorMessage } = await saveWorkScheduleToCloud({
      store: nextStore,
      year: selectedYear,
      month: selectedMonth,
      isLocked: isScheduleLocked,
      updatedByCode: currentUserCode,
      updatedByName: currentUserName,
      registrationOnly: true,
      registrationPatch,
    });

    if (synced) {
      const weekLabel = weekDef?.label || '';
      const actorIsDifferentStaff =
        Boolean(staffMember) &&
        Boolean(currentUserCode) &&
        staffMember!.code.toUpperCase() !== currentUserCode!.trim().toUpperCase();

      const actionText =
        selectedShiftSummaryParts.length > 0
          ? `Vừa đăng kí ca ${weekLabel} (Tháng ${selectedMonth}/${selectedYear})`
          : `Vừa xóa đăng kí ca ${weekLabel} (Tháng ${selectedMonth}/${selectedYear})`;

      const detailParts: string[] = [];
      if (staffMember) {
        detailParts.push(
          actorIsDifferentStaff
            ? `Đăng kí cho: ${staffMember.name} (${staffMember.code})`
            : `NV: ${staffMember.name} (${staffMember.code})`
        );
      }
      detailParts.push(
        selectedShiftSummaryParts.length > 0
          ? selectedShiftSummaryParts.join(' · ')
          : 'Đã xóa toàn bộ ca đăng kí trong tuần'
      );

      // Await dispatch (capped at 3.5s) so mobile PWA never aborts Firestore feed or Web Push broadcast
      const targetMonthId = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
      await Promise.race([
        publishActivityNotification({
          module: 'schedule',
          moduleLabel: 'Đăng kí ca',
          actionText,
          detail: detailParts.join(' · '),
          target: {
            subTab: regWeekId || 'register',
            recordId: staffMember?.id || regStaffId,
            monthId: targetMonthId,
            staffName: staffMember?.name || currentUserName,
          },
          actor: { code: currentUserCode, name: currentUserName },
        }),
        new Promise<void>((resolve) => window.setTimeout(resolve, 3500)),
      ]);

      setIsSavingReg(false);
      setIsRegisterOpen(false);
      onNotify?.(
        'success',
        `Đã lưu đăng kí ca ${weekLabel} cho ${staffMember?.name || 'nhân viên'} lên đám mây.`
      );
    } else {
      setIsSavingReg(false);
      setIsRegisterOpen(false);
      onNotify?.(
        'error',
        errorMessage ||
          `Đã lưu tạm đăng kí ca ${weekDef?.label || ''} trên thiết bị, nhưng chưa đồng bộ được lên đám mây.`
      );
    }
  };

  const openEditStaffModal = (member: ScheduleStaffMember) => {
    if (!canEditShifts) return;
    setEditingStaff(member);
    setStaffNameInput(member.name);
    setStaffCodeInput(member.code);
    setStaffPhoneInput(resolveStaffPhone(member));
    setStaffModalOpen(true);
  };

  const openEditPhoneModal = (member: ScheduleStaffMember) => {
    if (!isAdmin) return;
    setPhoneModalStaff(member);
    setPhoneDraftInput(resolveStaffPhone(member));
  };

  const handleSavePhoneModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !phoneModalStaff || isSavingPhone) return;
    const target = phoneModalStaff;
    const phone = sanitizeStaffPhone(phoneDraftInput);

    const nextStore: WorkScheduleStore = {
      ...store,
      staff: store.staff.map((s) =>
        s.id === target.id ? { ...s, phone } : s
      ),
    };

    setIsSavingPhone(true);
    onUpdateStore(() => nextStore);

    const { synced, errorMessage } = await saveWorkScheduleToCloud({
      store: nextStore,
      year: selectedYear,
      month: selectedMonth,
      isLocked: isScheduleLocked,
      updatedByCode: currentUserCode,
      updatedByName: currentUserName,
    });

    setIsSavingPhone(false);
    setPhoneModalStaff(null);

    if (synced) {
      onNotify?.(
        'success',
        phone
          ? `Đã cập nhật SĐT ${phone} cho ${target.name}.`
          : `Đã xóa SĐT của ${target.name}.`
      );
    } else {
      onNotify?.(
        'error',
        errorMessage ||
          `Đã cập nhật SĐT cho ${target.name} trên thiết bị, nhưng chưa đồng bộ được lên đám mây.`
      );
    }
  };

  const handleSaveStaffModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = staffNameInput.trim();
    const code = staffCodeInput.trim().toUpperCase();
    const phone = sanitizeStaffPhone(staffPhoneInput);
    if (!name || !code) {
      onNotify?.('error', 'Vui lòng nhập đầy đủ Họ tên và Mã nhân viên.');
      return;
    }

    let nextStore: WorkScheduleStore;
    if (editingStaff) {
      nextStore = {
        ...store,
        staff: store.staff.map((s) =>
          s.id === editingStaff.id ? { ...s, name, code, phone } : s
        ),
      };
    } else {
      const newId = store.staff.some((s) => s.id === code)
        ? `${code}-${Date.now()}`
        : code;
      nextStore = {
        ...store,
        staff: [...store.staff, { id: newId, name, code, phone }],
      };
    }

    onUpdateStore(() => nextStore);
    setStaffModalOpen(false);
    const wasEditing = Boolean(editingStaff);
    setEditingStaff(null);

    const { synced, errorMessage } = await saveWorkScheduleToCloud({
      store: nextStore,
      year: selectedYear,
      month: selectedMonth,
      isLocked: isScheduleLocked,
      updatedByCode: currentUserCode,
      updatedByName: currentUserName,
    });
    if (synced) {
      onNotify?.(
        'success',
        wasEditing
          ? `Đã cập nhật nhân sự ${name} lên đám mây.`
          : `Đã thêm nhân sự ${name} (${code}) lên đám mây.`
      );
      void publishActivityNotification({
        module: 'schedule',
        actionText: wasEditing
          ? `Vừa cập nhật nhân sự phân ca: ${name} (${code})`
          : `Vừa thêm nhân sự phân ca mới: ${name} (${code})`,
        detail: `Lịch Tháng ${selectedMonth}/${selectedYear}`,
        actor: { code: currentUserCode, name: currentUserName },
      });
    } else {
      onNotify?.(
        'error',
        errorMessage ||
          `Đã cập nhật nhân sự ${name} trên thiết bị, nhưng chưa đồng bộ được lên đám mây.`
      );
    }
  };

  const handleDeleteStaff = async () => {
    if (!editingStaff) return;
    const target = editingStaff;
    const nextShifts: Record<string, ShiftCode> = {};
    for (const [k, v] of Object.entries(store.shifts)) {
      if (!k.startsWith(`${target.id}__`)) nextShifts[k] = v;
    }
    const nextRegs: Record<string, ShiftCode> = {};
    for (const [k, v] of Object.entries(store.registrations)) {
      if (!k.startsWith(`${target.id}__`)) nextRegs[k] = v;
    }
    const nextStore: WorkScheduleStore = {
      staff: store.staff.filter((s) => s.id !== target.id),
      shifts: nextShifts,
      registrations: nextRegs,
    };

    onUpdateStore(() => nextStore);
    setStaffModalOpen(false);
    setEditingStaff(null);

    const { synced, errorMessage } = await saveWorkScheduleToCloud({
      store: nextStore,
      year: selectedYear,
      month: selectedMonth,
      isLocked: isScheduleLocked,
      updatedByCode: currentUserCode,
      updatedByName: currentUserName,
    });
    if (synced) {
      onNotify?.(
        'success',
        `Đã xóa nhân sự ${target.name} khỏi lịch phân ca trên đám mây.`
      );
      void publishActivityNotification({
        module: 'schedule',
        actionText: `Vừa xóa nhân sự ${target.name} (${target.code}) khỏi lịch phân ca`,
        detail: `Lịch Tháng ${selectedMonth}/${selectedYear}`,
        actor: { code: currentUserCode, name: currentUserName },
      });
    } else {
      onNotify?.(
        'error',
        errorMessage ||
          `Đã xóa nhân sự ${target.name} trên thiết bị, nhưng chưa đồng bộ được lên đám mây.`
      );
    }
  };

  const renderScheduleImageForWeek = async (weekId: Exclude<WeekTabId, 'all'>) => {
    setIsGeneratingImage(true);
    try {
      const result = await generateWeeklyScheduleImage(
        store,
        weekId,
        selectedYear,
        selectedMonth
      );
      setExportResult(result);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Không thể tạo hình ảnh lịch làm việc.';
      onNotify?.('error', msg);
    } finally {
      setIsGeneratingImage(false);
    }
  };

  const handleOpenExportImageModal = () => {
    const targetWeek: Exclude<WeekTabId, 'all'> =
      activeWeek === 'all'
        ? getDefaultWeekForMonth(selectedYear, selectedMonth)
        : activeWeek;
    setExportWeekId(targetWeek);
    setExportResult(null);
    setExportModalOpen(true);
    void renderScheduleImageForWeek(targetWeek);
  };

  const handleChangeExportWeek = (nextWeekId: Exclude<WeekTabId, 'all'>) => {
    setExportWeekId(nextWeekId);
    void renderScheduleImageForWeek(nextWeekId);
  };

  const handleDownloadScheduleImage = () => {
    if (!exportResult) return;
    const link = document.createElement('a');
    link.href = exportResult.dataUrl;
    link.download = exportResult.fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    onNotify?.('success', `Đã tải ảnh lịch làm việc ${exportResult.weekLabel}.`);
  };

  const canShareImageFile = useMemo(() => {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      return false;
    }
    return typeof navigator.canShare === 'function';
  }, []);

  const handleShareScheduleImage = async () => {
    if (!exportResult) return;
    try {
      const file = new File([exportResult.blob], exportResult.fileName, {
        type: 'image/png',
      });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `Lịch làm việc ${exportResult.weekLabel} - HT23`,
        });
        return;
      }
      handleDownloadScheduleImage();
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      handleDownloadScheduleImage();
    }
  };

  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [isSavingJeweler, setIsSavingJeweler] = useState(false);

  const handleExportWeeklyExcel = useCallback(
    async (explicitWeekId?: Exclude<WeekTabId, 'all'>) => {
      if (!allowExportScheduleExcel || isExportingExcel) return;
      const targetWeek: Exclude<WeekTabId, 'all'> =
        explicitWeekId ||
        (activeWeek === 'all'
          ? getDefaultWeekForMonth(selectedYear, selectedMonth)
          : activeWeek);
      setIsExportingExcel(true);
      try {
        const res = await exportWeeklyStaffScheduleExcel(
          store,
          targetWeek,
          selectedYear,
          selectedMonth
        );
        onNotify?.('success', `Đã xuất file Excel: ${res.title}.`);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Không thể xuất file Excel lịch phân ca tuần.';
        onNotify?.('error', msg);
      } finally {
        setIsExportingExcel(false);
      }
    },
    [
      allowExportScheduleExcel,
      isExportingExcel,
      activeWeek,
      selectedYear,
      selectedMonth,
      store,
      onNotify,
    ]
  );

  const handleExportJewelerMonthlyExcel = useCallback(async () => {
    if (!allowJewelerSchedule || isExportingExcel) return;
    setIsExportingExcel(true);
    try {
      const res = await exportMonthlyJewelerScheduleExcel(
        store,
        selectedYear,
        selectedMonth
      );
      onNotify?.('success', `Đã xuất file Excel: ${res.title}.`);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Không thể xuất file Excel phân ca Thợ kim hoàn.';
      onNotify?.('error', msg);
    } finally {
      setIsExportingExcel(false);
    }
  }, [allowJewelerSchedule, isExportingExcel, store, selectedYear, selectedMonth, onNotify]);

  const handleCycleJewelerShift = (day: ScheduleDayInfo) => {
    if (!canEditJewelerShifts) return;
    const key = `${JEWELER_STAFF.id}__${day.key}`;
    onUpdateStore((prev) => {
      const current = getJewelerShiftForDay(prev.shifts, day);
      const idx = JEWELER_SHIFT_CYCLE.indexOf(current);
      const next =
        JEWELER_SHIFT_CYCLE[(idx + 1) % JEWELER_SHIFT_CYCLE.length] || 'HC2';
      return {
        ...prev,
        shifts: {
          ...prev.shifts,
          [key]: next,
        },
      };
    });
  };

  const handleResetJewelerDefaultShifts = () => {
    if (!canEditJewelerShifts) return;
    onUpdateStore((prev) => {
      const nextShifts = { ...prev.shifts };
      for (const day of monthDays) {
        delete nextShifts[`${JEWELER_STAFF.id}__${day.key}`];
      }
      return {
        ...prev,
        shifts: nextShifts,
      };
    });
    onNotify?.(
      'success',
      `Đã đặt lại mặc định Thợ kim hoàn Tháng ${selectedMonth}/${selectedYear}: Chủ Nhật OFF, Thứ 2–Thứ 7 làm ca HC2.`
    );
  };

  const handleUnlockJewelerSchedule = () => {
    if (!allowJewelerSchedule || !isJewelerLocked || isSavingJeweler) return;
    const prefix = `${JEWELER_STAFF.id}__`;
    const snapshot: Record<string, ShiftCode> = {};
    for (const [k, v] of Object.entries(store.shifts)) {
      if (k.startsWith(prefix)) {
        snapshot[k] = v;
      }
    }
    jewelerShiftsSnapshotRef.current = snapshot;
    setIsJewelerLocked(false);
    onNotify?.(
      'success',
      'Đã mở khóa chỉnh sửa phân ca Thợ kim hoàn. Nhấn vào ngày để đổi ca, sau đó bấm "Lưu ca" hoặc "Hủy".'
    );
  };

  const handleCancelJewelerSchedule = () => {
    if (!allowJewelerSchedule || isJewelerLocked || isSavingJeweler) return;
    const snapshot = jewelerShiftsSnapshotRef.current;
    if (snapshot) {
      const prefix = `${JEWELER_STAFF.id}__`;
      onUpdateStore((prev) => {
        const nextShifts: Record<string, ShiftCode> = {};
        for (const [k, v] of Object.entries(prev.shifts)) {
          if (!k.startsWith(prefix)) {
            nextShifts[k] = v;
          }
        }
        Object.assign(nextShifts, snapshot);
        return {
          ...prev,
          shifts: nextShifts,
        };
      });
    }
    jewelerShiftsSnapshotRef.current = null;
    setIsJewelerLocked(true);
    onNotify?.(
      'success',
      `Đã hủy các thay đổi phân ca Thợ kim hoàn Tháng ${selectedMonth}/${selectedYear} và khóa chỉnh sửa.`
    );
  };

  const handleSaveJewelerSchedule = async () => {
    if (!allowJewelerSchedule || isSavingJeweler || isJewelerLocked) return;
    setIsSavingJeweler(true);
    try {
      const res = await saveWorkScheduleToCloud({
        store,
        year: selectedYear,
        month: selectedMonth,
        isLocked: isScheduleLocked,
        updatedByCode: currentUserCode,
        updatedByName: currentUserName,
      });
      jewelerShiftsSnapshotRef.current = null;
      setIsJewelerLocked(true);
      if (res.synced) {
        onNotify?.(
          'success',
          `Đã lưu phân ca Thợ kim hoàn Tháng ${selectedMonth}/${selectedYear} lên đám mây và khóa chỉnh sửa.`
        );
        void publishActivityNotification({
          module: 'schedule',
          actionText: `Vừa lưu lịch phân ca Thợ kim hoàn Tháng ${selectedMonth}/${selectedYear}`,
          detail: `${JEWELER_STAFF.name} (${JEWELER_STAFF.code})`,
          actor: { code: currentUserCode, name: currentUserName },
        });
      } else {
        onNotify?.(
          'error',
          res.errorMessage ||
            `Đã lưu tạm phân ca Thợ kim hoàn Tháng ${selectedMonth}/${selectedYear} trên thiết bị và khóa chỉnh sửa.`
        );
      }
    } finally {
      setIsSavingJeweler(false);
    }
  };

  const jewelerMonthStats = useMemo(() => {
    let hc2Count = 0;
    let offCount = 0;
    let otherCount = 0;
    for (const d of monthDays) {
      const code = getJewelerShiftForDay(store.shifts, d);
      if (code === 'HC2' || code === 'FULL') hc2Count += 1;
      else if (code === 'OFF') offCount += 1;
      else otherCount += 1;
    }
    return { hc2Count, offCount, otherCount };
  }, [monthDays, store.shifts]);

  const isFullMonth = activeWeek === 'all';

  // Admin: Báo cáo đăng kí lịch nghỉ dựa theo lịch phân ca đã lưu
  const [leaveReportScope, setLeaveReportScope] = useState<WeekTabId>(activeWeek);
  const [includeLeavePInReport, setIncludeLeavePInReport] = useState<boolean>(true);
  const [customLeaveReportText, setCustomLeaveReportText] = useState<string | null>(null);
  const [leaveReportCopied, setLeaveReportCopied] = useState<boolean>(false);
  const copyResetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setLeaveReportScope(activeWeek);
  }, [activeWeek]);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  const leaveReportDays = useMemo<ScheduleDayInfo[]>(() => {
    if (leaveReportScope === 'all') return monthDays;
    const weekDef = monthWeeks.find((w) => w.id === leaveReportScope) || monthWeeks[0];
    return weekDef ? weekDef.days : monthDays;
  }, [leaveReportScope, monthDays, monthWeeks]);

  const leaveReportScopeLabel = useMemo(() => {
    if (leaveReportScope === 'all') return `Cả tháng ${selectedMonth}/${selectedYear}`;
    const weekDef = monthWeeks.find((w) => w.id === leaveReportScope);
    return weekDef ? weekDef.label : `Tháng ${selectedMonth}/${selectedYear}`;
  }, [leaveReportScope, monthWeeks, selectedMonth, selectedYear]);

  const leaveReportEntries = useMemo(() => {
    const entries: Array<{
      staff: ScheduleStaffMember;
      offDays: ScheduleDayInfo[];
      formatted: string;
    }> = [];
    for (const member of store.staff) {
      const offDays: ScheduleDayInfo[] = [];
      for (const d of leaveReportDays) {
        const code = store.shifts[`${member.id}__${d.key}`] || '';
        if (code === 'OFF' || (includeLeavePInReport && code === 'P')) {
          offDays.push(d);
        }
      }
      if (offDays.length > 0) {
        entries.push({
          staff: member,
          offDays,
          formatted: formatOffDayRanges(offDays),
        });
      }
    }
    return entries;
  }, [store.staff, store.shifts, leaveReportDays, includeLeavePInReport]);

  const totalLeaveReportDays = useMemo(
    () => leaveReportEntries.reduce((sum, item) => sum + item.offDays.length, 0),
    [leaveReportEntries]
  );

  const generatedLeaveReportText = useMemo(() => {
    const lines = ['HT23 đăng kí lịch nghỉ :'];
    for (const entry of leaveReportEntries) {
      lines.push(`- ${entry.staff.name} : ${entry.formatted}`);
    }
    return lines.join('\n');
  }, [leaveReportEntries]);

  useEffect(() => {
    setCustomLeaveReportText(null);
  }, [generatedLeaveReportText]);

  const displayedLeaveReportText = customLeaveReportText ?? generatedLeaveReportText;

  const handleCopyLeaveReport = useCallback(async () => {
    const text = displayedLeaveReportText.trim();
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setLeaveReportCopied(true);
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
      copyResetTimerRef.current = window.setTimeout(() => {
        setLeaveReportCopied(false);
      }, 2200);
      onNotify?.('success', 'Đã sao chép báo cáo lịch nghỉ HT23.');
    } else {
      onNotify?.('error', 'Không thể tự động sao chép, vui lòng chọn văn bản và sao chép thủ công.');
    }
  }, [displayedLeaveReportText, onNotify]);

  return (
    <div className="space-y-2 sm:space-y-3.5">
      {/* Sub-mode Switcher: Phân ca nhân viên vs Phân ca Thợ kim hoàn */}
      {allowJewelerSchedule && (
        <div className="flex sm:inline-flex items-center gap-0.5 sm:gap-1 rounded-xl bg-[#edf1f7] border border-[#dbe3ef] p-0.5 sm:p-1 w-full sm:w-auto overflow-hidden">
          <button
            type="button"
            onClick={() => handleSelectSubMode('staff')}
            className={`flex-1 sm:flex-initial min-w-0 min-h-[30px] sm:min-h-[38px] inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-[8px] sm:rounded-[9px] px-1.5 sm:px-4 py-1 sm:py-1.5 text-[11px] sm:text-[13px] md:text-[14.5px] font-extrabold transition-all cursor-pointer whitespace-nowrap ${
              activeSubMode === 'staff'
                ? 'bg-[#2563eb] text-white shadow-xs'
                : 'text-[#475569] hover:text-[#0f172a]'
            }`}
          >
            <Users className="w-3 h-3 sm:w-4 sm:h-4 shrink-0" />
            <span>Lịch phân ca nhân viên</span>
            <span
              className={`hidden md:inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold ${
                activeSubMode === 'staff'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#dbe4f3] text-[#2563eb]'
              }`}
            >
              Theo tuần
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleSelectSubMode('jeweler')}
            className={`flex-1 sm:flex-initial min-w-0 min-h-[30px] sm:min-h-[38px] inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-[8px] sm:rounded-[9px] px-1.5 sm:px-4 py-1 sm:py-1.5 text-[11px] sm:text-[13px] md:text-[14.5px] font-extrabold transition-all cursor-pointer whitespace-nowrap ${
              activeSubMode === 'jeweler'
                ? 'bg-[#2563eb] text-white shadow-xs'
                : 'text-[#475569] hover:text-[#0f172a]'
            }`}
          >
            <Gem className="w-3 h-3 sm:w-4 sm:h-4 shrink-0" />
            <span>Phân ca Thợ kim hoàn</span>
            <span
              className={`hidden md:inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold ${
                activeSubMode === 'jeweler'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#dbe4f3] text-[#2563eb]'
              }`}
            >
              Theo tháng · HTJ1266
            </span>
          </button>
        </div>
      )}

      {/* Top Controls: Month/Year Selector + Search + Export Buttons */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2">
        {/* Month & Year Picker */}
        <div className="inline-flex items-center gap-0.5 sm:gap-1 rounded-xl border border-[#cbd5e1] bg-white p-0.5 sm:p-1 shadow-[0_1px_2px_rgba(15,23,42,0.03)] shrink-0">
          <button
            type="button"
            onClick={() => handleStepMonth(-1)}
            aria-label="Tháng trước"
            title="Tháng trước"
            className="w-7 h-7 sm:w-8.5 sm:h-8.5 rounded-lg inline-flex items-center justify-center text-[#475569] hover:bg-[#f1f5f9] hover:text-[#2563eb] transition-colors cursor-pointer shrink-0"
          >
            <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </button>

          <div className="inline-flex items-center gap-1 sm:gap-1.5 px-1 sm:px-1.5 flex-1 sm:flex-initial justify-center">
            <CalendarDays className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#2563eb] shrink-0" />
            <select
              aria-label="Chọn tháng"
              value={selectedMonth}
              onChange={(e) => onChangeMonthYear(selectedYear, Number(e.target.value))}
              className="h-[28px] sm:h-[34px] rounded-lg bg-[#f8fafc] border border-[#e2e8f0] px-1.5 sm:px-2 text-[11.5px] sm:text-[13.5px] md:text-[14.5px] font-extrabold text-[#2563eb] focus:border-[#2563eb] focus:outline-none cursor-pointer"
            >
              {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                <option key={m} value={m}>
                  Tháng {m}
                </option>
              ))}
            </select>
            <select
              aria-label="Chọn năm"
              value={selectedYear}
              onChange={(e) => onChangeMonthYear(Number(e.target.value), selectedMonth)}
              className="h-[28px] sm:h-[34px] rounded-lg bg-[#f8fafc] border border-[#e2e8f0] px-1.5 sm:px-2 text-[11.5px] sm:text-[13.5px] md:text-[14.5px] font-bold text-[#334155] focus:border-[#2563eb] focus:outline-none cursor-pointer tabular-nums"
            >
              {[2024, 2025, 2026, 2027, 2028].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => handleStepMonth(1)}
            aria-label="Tháng sau"
            title="Tháng sau"
            className="w-7 h-7 sm:w-8.5 sm:h-8.5 rounded-lg inline-flex items-center justify-center text-[#475569] hover:bg-[#f1f5f9] hover:text-[#2563eb] transition-colors cursor-pointer shrink-0"
          >
            <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </button>
        </div>

        {activeSubMode === 'staff' ? (
          /* Staff Weekly Controls: Search Input + AI Schedule + Export Excel + Export Image */
          <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 flex-1 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#94a3b8] absolute left-3 sm:left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm nhân viên..."
                className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white pl-8.5 sm:pl-10 pr-3 sm:pr-4 text-[13px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none transition-colors"
              />
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {allowScheduleAi && (
                <button
                  type="button"
                  onClick={() => setIsAiScheduleOpen(true)}
                  title="Dùng AI tự động xếp ca dựa vào lịch đăng ký và điều kiện bổ sung"
                  className="flex-1 sm:flex-initial h-[36px] sm:h-[42px] inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl bg-gradient-to-r from-[#4f46e5] to-[#2563eb] hover:from-[#4338ca] hover:to-[#1d4ed8] active:scale-[0.98] px-3 sm:px-4 text-[12px] sm:text-[13px] md:text-[14.5px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-4 h-4 shrink-0" />
                  <span>AI xếp ca</span>
                </button>
              )}

              {allowExportScheduleExcel && (
                <button
                  type="button"
                  disabled={isExportingExcel}
                  onClick={() => void handleExportWeeklyExcel()}
                  title="Xuất file Excel lịch phân ca nhân viên theo tuần đang chọn"
                  className="flex-1 sm:flex-initial h-[36px] sm:h-[42px] inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl bg-[#15803d] hover:bg-[#166534] active:scale-[0.98] disabled:opacity-60 px-3 sm:px-4 text-[12px] sm:text-[13px] md:text-[14.5px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-4 h-4 shrink-0" />
                  <span className="sm:hidden">Xuất file</span>
                  <span className="hidden sm:inline">Xuất file Excel</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleOpenExportImageModal}
                title="Xuất hình ảnh lịch phân ca tuần trực quan để gửi nhóm hoặc lưu về máy"
                className="flex-1 sm:flex-initial h-[36px] sm:h-[42px] inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] active:scale-[0.98] px-3 sm:px-4 text-[12px] sm:text-[13px] md:text-[14.5px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                <ImageDown className="w-4 h-4 shrink-0" />
                <span className="sm:hidden">Xuất ảnh</span>
                <span className="hidden sm:inline">Xuất ảnh lịch tuần</span>
              </button>
            </div>
          </div>
        ) : (
          /* Jeweler Monthly Controls: Optimized single-row action bar on mobile + desktop badge */
          <div className="flex items-center justify-between gap-2 flex-1 min-w-0">
            <div className="hidden md:inline-flex items-center gap-2 rounded-xl border border-[#e2e8f0] bg-white px-3 py-1.5 text-[13px] md:text-[14px] shrink-0">
              <span className="font-extrabold text-[#0f172a]">{JEWELER_STAFF.name}</span>
              <span className="rounded-md bg-[#eff6ff] border border-[#bfdbfe] px-2 py-0.5 text-[11.5px] font-extrabold text-[#1d4ed8] tabular-nums">
                {JEWELER_STAFF.code}
              </span>
              <span className="hidden lg:inline text-[#64748b] font-medium">
                · {STORE_DEPARTMENT_NAME}
              </span>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 w-full md:w-auto md:ml-auto">
              {canEditJewelerShifts && (
                <button
                  type="button"
                  onClick={handleResetJewelerDefaultShifts}
                  title="Đặt lại mặc định cả tháng: Chủ Nhật nghỉ (OFF), Thứ 2–Thứ 7 làm ca HC2"
                  className="h-[36px] sm:h-[42px] inline-flex items-center justify-center gap-1 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] px-2.5 sm:px-3.5 text-[11.5px] sm:text-[13px] font-bold text-[#475569] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden md:inline">Mặc định (CN OFF · T2–T7 HC2)</span>
                  <span className="md:hidden">Mặc định</span>
                </button>
              )}

              <button
                type="button"
                disabled={isSavingJeweler || isJewelerLocked}
                onClick={() => void handleSaveJewelerSchedule()}
                title="Lưu phân ca Thợ kim hoàn lên đám mây và khóa chỉnh sửa"
                className={`flex-1 sm:flex-initial h-[36px] sm:h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl px-2.5 sm:px-4 text-[12px] sm:text-[13px] md:text-[14.5px] font-bold text-white shadow-xs transition-all whitespace-nowrap shrink-0 ${
                  isJewelerLocked
                    ? 'bg-[#15803d]/55 opacity-55 cursor-not-allowed'
                    : 'bg-[#15803d] hover:bg-[#166534] active:scale-[0.98] disabled:opacity-60 cursor-pointer'
                }`}
              >
                <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span>
                  {isSavingJeweler ? 'Đang lưu...' : isJewelerLocked ? 'Đã lưu' : 'Lưu ca'}
                </span>
              </button>

              <button
                type="button"
                disabled={!isJewelerLocked || isSavingJeweler}
                onClick={handleUnlockJewelerSchedule}
                title="Mở khóa để chỉnh sửa ca làm việc của Thợ kim hoàn"
                className={`flex-1 sm:flex-initial h-[36px] sm:h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl px-2.5 sm:px-4 text-[12px] sm:text-[13px] md:text-[14.5px] font-bold shadow-xs transition-all whitespace-nowrap shrink-0 ${
                  isJewelerLocked
                    ? 'bg-[#d97706] hover:bg-[#b45309] active:scale-[0.98] text-white cursor-pointer'
                    : 'border border-[#cbd5e1] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                }`}
              >
                <Pencil className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span>Sửa ca</span>
              </button>

              <button
                type="button"
                disabled={isJewelerLocked || isSavingJeweler}
                onClick={handleCancelJewelerSchedule}
                title="Hủy các thay đổi phân ca Thợ kim hoàn chưa lưu và khóa lại"
                className={`flex-1 sm:flex-initial h-[36px] sm:h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl px-2.5 sm:px-4 text-[12px] sm:text-[13px] md:text-[14.5px] font-bold shadow-xs transition-all whitespace-nowrap shrink-0 ${
                  isJewelerLocked
                    ? 'border border-[#e2e8f0] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                    : 'border border-[#cbd5e1] bg-white hover:bg-[#fef2f2] hover:border-[#fca5a5] hover:text-[#dc2626] active:scale-[0.98] text-[#475569] disabled:opacity-60 cursor-pointer'
                }`}
              >
                <X className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span>Hủy</span>
              </button>

              <button
                type="button"
                disabled={isExportingExcel}
                onClick={() => void handleExportJewelerMonthlyExcel()}
                title="Xuất file Excel phân ca Thợ kim hoàn theo tháng đang chọn"
                className="flex-1 sm:flex-initial h-[36px] sm:h-[42px] inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] active:scale-[0.98] disabled:opacity-60 px-2.5 sm:px-4 text-[12px] sm:text-[13px] md:text-[14.5px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="sm:hidden">Xuất file</span>
                <span className="hidden sm:inline">Xuất file Excel</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {activeSubMode === 'staff' ? (
        <>
          {/* Week Selector Segmented Bar (auto-updated for selected month) */}
          <div className="rounded-xl bg-[#edf1f7] p-1 flex items-center gap-1 overflow-x-auto no-scrollbar">
            {monthWeeks.map((w) => {
              const active = activeWeek === w.id;
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => setActiveWeek(w.id)}
                  className={`min-h-[30px] sm:min-h-[36px] rounded-[8px] sm:rounded-[9px] px-2.5 sm:px-3.5 py-1 sm:py-1.5 text-[11.5px] sm:text-[12px] md:text-[14px] transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    active
                      ? 'bg-white text-[#2563eb] font-bold shadow-[0_1px_2px_rgba(15,23,42,0.08)]'
                      : 'text-[#475569] hover:text-[#0f172a] font-medium'
                  }`}
                >
                  {w.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setActiveWeek('all')}
              className={`min-h-[30px] sm:min-h-[36px] rounded-[8px] sm:rounded-[9px] px-2.5 sm:px-3.5 py-1 sm:py-1.5 text-[11.5px] sm:text-[12px] md:text-[14px] transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeWeek === 'all'
                  ? 'bg-white text-[#2563eb] font-bold shadow-[0_1px_2px_rgba(15,23,42,0.08)]'
                  : 'text-[#475569] hover:text-[#0f172a] font-medium'
              }`}
            >
              Cả tháng {selectedMonth}
            </button>
          </div>

          {/* Inline Shift Legend (compact single strip on mobile) */}
          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar text-[10.5px] sm:text-[12px] md:text-[14px]">
            <span className="hidden sm:inline text-[#64748b] font-medium whitespace-nowrap">
              {canEditShifts
                ? 'Nhấn vào ô để đổi ca:'
                : isAdmin && isScheduleLocked
                ? 'Lịch ca đã lưu và khóa chỉnh sửa — bấm "Sửa ca" để mở khóa:'
                : 'Ký hiệu ca làm việc (nhấn "Đăng kí ca tuần" để đăng kí ca):'}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md bg-[#dbeafe] px-2 sm:px-2.5 py-0.5 text-[10.5px] sm:text-[11.5px] md:text-[13.5px] font-medium text-[#1d4ed8] whitespace-nowrap shrink-0">
              <strong className="font-extrabold">S</strong> Sáng
            </span>
        <span className="inline-flex items-center gap-1 rounded-md bg-[#fef3c7] px-2 sm:px-2.5 py-0.5 text-[10.5px] sm:text-[11.5px] md:text-[13.5px] font-medium text-[#92400e] whitespace-nowrap shrink-0">
          <strong className="font-extrabold">C</strong> Chiều
        </span>
        <span className="inline-flex items-center gap-1 rounded-md bg-[#e5e7eb] px-2 sm:px-2.5 py-0.5 text-[10.5px] sm:text-[11.5px] md:text-[13.5px] font-medium text-[#334155] whitespace-nowrap shrink-0">
          <strong className="font-extrabold">OFF</strong> Nghỉ
        </span>
        <span className="inline-flex items-center gap-1 rounded-md bg-[#dcfce7] px-2 sm:px-2.5 py-0.5 text-[10.5px] sm:text-[11.5px] md:text-[13.5px] font-medium text-[#15803d] whitespace-nowrap shrink-0">
          <strong className="font-extrabold">FULL</strong> Cả ngày
        </span>
        <span className="inline-flex items-center gap-1 rounded-md bg-[#f3e8ff] px-2 sm:px-2.5 py-0.5 text-[10.5px] sm:text-[11.5px] md:text-[13.5px] font-medium text-[#7e22ce] whitespace-nowrap shrink-0">
          <strong className="font-extrabold">P</strong> Phép
        </span>
      </div>

      {/* Main Shift Matrix Card — Fits entire week on mobile screen without horizontal scrolling */}
      <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="overflow-x-auto">
          <table
            className={`text-left border-collapse ${
              isFullMonth
                ? 'w-max min-w-full'
                : 'w-full table-fixed md:min-w-[980px]'
            }`}
          >
            <thead>
              <tr className="border-b border-[#e2e8f0] bg-[#fcfdff]">
                <th
                  className={`py-2 md:py-2.5 pl-2 md:pl-3.5 pr-1 md:pr-2.5 text-[9.5px] md:text-[13.5px] xl:text-[15px] font-bold uppercase tracking-[0.03em] text-[#64748b] align-middle sticky left-0 z-20 bg-[#fcfdff] shadow-[1px_0_0_#e2e8f0] w-[112px] min-w-[112px] sm:w-[140px] sm:min-w-[140px] md:w-[235px] md:min-w-[235px] ${
                    isFullMonth ? '' : 'md:shadow-none'
                  }`}
                >
                  <span className="md:hidden">NHÂN VIÊN</span>
                  <span className="hidden md:inline">NHÂN VIÊN</span>
                </th>
                {visibleDays.map((day) => {
                  const stat = dailyCounts[day.key] || { s: 0, c: 0 };
                  const shortWd = SHORT_WEEKDAY_MAP[day.weekdayLabel] || day.weekdayLabel;
                  const dayNum = day.key.split('-')[0];
                  const isAdjacentMonth = day.month !== selectedMonth;
                  const isToday = day.iso === todayIso;
                  const mobileDayLabel = isAdjacentMonth
                    ? day.key.replace('-', '/')
                    : dayNum;
                  return (
                    <th
                      key={day.key}
                      className={`py-1.5 md:py-2 px-[2px] sm:px-1 md:px-1 text-center align-middle transition-colors ${
                        isToday
                          ? 'bg-[#dbeafe] border-x border-[#93c5fd] shadow-[inset_0_3px_0_0_#2563eb]'
                          : day.isWeekend
                          ? 'bg-[#fefce8]/70'
                          : ''
                      } ${
                        isFullMonth
                          ? 'w-[40px] min-w-[40px] sm:w-[46px] sm:min-w-[46px] md:w-[116px] md:min-w-[116px] xl:w-[124px] xl:min-w-[124px]'
                          : ''
                      }`}
                    >
                      <div
                        className={`text-[10.5px] md:text-[13px] xl:text-[14px] font-extrabold tabular-nums leading-tight flex items-center justify-center gap-1 ${
                          isToday
                            ? 'text-[#1d4ed8]'
                            : isAdjacentMonth
                            ? 'text-[#2563eb]'
                            : 'text-[#0f172a]'
                        }`}
                      >
                        <span className="md:hidden whitespace-nowrap">{mobileDayLabel}</span>
                        <span className="hidden md:inline">{day.key}</span>
                      </div>
                      <div
                        className={`text-[9.5px] md:text-[11.5px] xl:text-[12px] font-semibold md:font-medium mt-0.5 whitespace-nowrap leading-none ${
                          isToday ? 'text-[#1e40af] font-bold' : 'text-[#64748b]'
                        }`}
                      >
                        <span className="md:hidden">{isToday ? 'Nay' : shortWd}</span>
                        <span className="hidden md:inline">
                          {isToday ? `${day.weekdayLabel} · Nay` : day.weekdayLabel}
                        </span>
                      </div>
                      <div
                        className={`text-[8.5px] md:text-[11px] xl:text-[11.5px] font-medium mt-0.5 md:mt-1 tabular-nums whitespace-nowrap leading-none ${
                          isToday ? 'text-[#1e3a8a] font-semibold' : 'text-[#64748b]'
                        }`}
                      >
                        <span className="md:hidden">{stat.s}/{stat.c}</span>
                        <span className="hidden md:inline">S:{stat.s} · C:{stat.c}</span>
                      </div>
                    </th>
                  );
                })}
                {!isFullMonth && canEditShifts && (
                  <th className="hidden md:table-cell py-3.5 pl-2 pr-5 text-center text-[13px] font-bold uppercase tracking-[0.04em] text-[#64748b] w-[58px] align-middle">
                    SỬA
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef2f6]">
              {filteredStaff.length === 0 ? (
                <tr>
                  <td
                    colSpan={visibleDays.length + (!isFullMonth && canEditShifts ? 2 : 1)}
                    className="py-10 text-center text-[13px] md:text-[15px] text-[#64748b]"
                  >
                    Không tìm thấy nhân viên phù hợp.
                  </td>
                </tr>
              ) : (
                filteredStaff.map((member) => {
                  const isNotifFocused = highlightedStaffId === member.id;
                  return (
                  <tr
                    key={member.id}
                    data-notif-focus-id={`schedule-staff:${member.id}`}
                    className={`transition-colors ${
                      isNotifFocused ? FOCUS_ROW_HIGHLIGHT_CLASS : 'hover:bg-[#f8fafc]/60'
                    }`}
                  >
                    <td
                      className={`py-1.5 md:py-2 pl-2 md:pl-3.5 pr-1 md:pr-2.5 align-middle sticky left-0 z-10 bg-white shadow-[1px_0_0_#eef2f6] ${
                        isFullMonth ? '' : 'md:shadow-none'
                      }`}
                    >
                      {(() => {
                        const phoneText = resolveStaffPhone(member);
                        const dialHref = toDialablePhone(phoneText);
                        return (
                          <div className="min-w-0">
                            {canEditShifts ? (
                              <button
                                type="button"
                                onClick={() => openEditStaffModal(member)}
                                title={`Bấm để sửa ${member.name}`}
                                className="block text-left w-full cursor-pointer md:cursor-default md:pointer-events-none"
                              >
                                <div className="text-[10.5px] sm:text-[12px] md:text-[13.5px] xl:text-[14px] font-bold text-[#0f172a] leading-[1.2] whitespace-normal break-words">
                                  {member.name}
                                </div>
                              </button>
                            ) : (
                              <div className="text-[10.5px] sm:text-[12px] md:text-[13.5px] xl:text-[14px] font-bold text-[#0f172a] leading-[1.2] whitespace-normal break-words">
                                {member.name}
                              </div>
                            )}

                            {/* Dòng SĐT nhân viên (bấm gọi trực tiếp, Admin được quyền chỉnh sửa) */}
                            {dialHref ? (
                              <div className="mt-0.5 flex items-center gap-1 min-w-0">
                                <a
                                  href={`tel:${dialHref}`}
                                  onClick={(e) => e.stopPropagation()}
                                  title={`Gọi cho ${member.name}: ${phoneText}`}
                                  className="inline-flex items-center gap-1 text-[9.5px] sm:text-[11px] md:text-[12.5px] font-semibold text-[#2563eb] hover:text-[#1d4ed8] hover:underline tabular-nums leading-tight min-w-0"
                                >
                                  <Phone className="w-2.5 h-2.5 md:w-3 md:h-3 shrink-0" />
                                  <span className="truncate">{phoneText}</span>
                                </a>
                                {isAdmin && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openEditPhoneModal(member);
                                    }}
                                    title={`Chỉnh sửa SĐT của ${member.name}`}
                                    aria-label={`Chỉnh sửa SĐT của ${member.name}`}
                                    className="inline-flex items-center justify-center w-4 h-4 md:w-5 md:h-5 rounded text-[#94a3b8] hover:text-[#2563eb] hover:bg-[#eff6ff] transition-colors shrink-0 cursor-pointer"
                                  >
                                    <Pencil className="w-2.5 h-2.5 md:w-3 md:h-3" />
                                  </button>
                                )}
                              </div>
                            ) : isAdmin ? (
                              <div className="mt-0.5 flex items-center">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openEditPhoneModal(member);
                                  }}
                                  title={`Thêm SĐT cho ${member.name}`}
                                  className="inline-flex items-center gap-1 text-[9px] sm:text-[10.5px] md:text-[12px] font-medium text-[#94a3b8] hover:text-[#2563eb] transition-colors leading-tight cursor-pointer"
                                >
                                  <Phone className="w-2.5 h-2.5 shrink-0" />
                                  <span>Thêm SĐT</span>
                                </button>
                              </div>
                            ) : null}

                            <div className="hidden md:block text-[12.5px] font-medium text-[#64748b] tabular-nums mt-0.5">
                              {member.code}
                            </div>
                          </div>
                        );
                      })()}
                    </td>

                    {visibleDays.map((day) => {
                      const cellKey = `${member.id}__${day.key}`;
                      const code = store.shifts[cellKey] || '';
                      const regCode = store.registrations[cellKey] || '';
                      const isToday = day.iso === todayIso;
                      return (
                        <td
                          key={day.key}
                          className={`py-1.5 md:py-1.5 px-[2px] sm:px-1 md:px-1 text-center align-top ${
                            isToday
                              ? 'bg-[#eff6ff] border-x border-[#bfdbfe]'
                              : day.isWeekend
                              ? 'bg-[#fefce8]/45'
                              : ''
                          }`}
                        >
                          <div className="flex flex-col items-center justify-start">
                            <button
                              type="button"
                              disabled={!canEditShifts}
                              onClick={() => handleCycleShift(member.id, day.key)}
                              title={`${member.name} · ${day.key} (${day.weekdayLabel})${
                                regCode ? ` · ĐK: ${regCode}` : ''
                              }${isScheduleLocked && isAdmin ? ' · Đã lưu (bấm Sửa ca để chỉnh)' : ''}`}
                              className={`w-full max-w-[42px] md:max-w-none h-[36px] sm:h-[38px] md:h-[45px] mx-auto px-0.5 sm:px-1 md:px-2 rounded-[8px] border text-[10px] sm:text-[11.5px] md:text-[13px] xl:text-[13.5px] font-extrabold transition-all flex items-center justify-center leading-none ${
                                canEditShifts
                                  ? 'active:scale-[0.95] cursor-pointer'
                                  : 'cursor-default opacity-95'
                              } ${getShiftCellStyle(
                                code
                              )}`}
                            >
                              {code || '—'}
                            </button>
                            <span
                              className={`mt-0.5 md:mt-1 h-[10px] md:h-[13px] flex items-center justify-center text-[8px] md:text-[11px] xl:text-[11.5px] font-bold text-[#2563eb] leading-none whitespace-nowrap ${
                                regCode ? '' : 'invisible select-none pointer-events-none'
                              }`}
                              aria-hidden={!regCode}
                            >
                              <span className="md:hidden">ĐK:{regCode || '—'}</span>
                              <span className="hidden md:inline">ĐK: {regCode || '—'}</span>
                            </span>
                          </div>
                        </td>
                      );
                    })}

                    {!isFullMonth && canEditShifts && (
                      <td className="hidden md:table-cell py-2.5 pl-2 pr-5 text-center align-middle">
                        <button
                          type="button"
                          onClick={() => openEditStaffModal(member)}
                          title={`Chỉnh sửa ${member.name}`}
                          className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#2563eb] hover:bg-[#eff6ff] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom Summary Card: Danh sách nhân viên theo ca */}
      <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="px-3.5 sm:px-5 py-2.5 sm:py-3.5 border-b border-[#eef2f6] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#2563eb] shrink-0" />
            <h2 className="text-[13px] sm:text-[13.5px] md:text-[15.5px] font-bold text-[#0f172a]">
              Danh sách nhân viên theo ca
            </h2>
          </div>
          <span className="text-[11px] sm:text-[12px] md:text-[14px] font-medium text-[#64748b]">
            {isFullMonth ? `Cả tháng ${selectedMonth}/${selectedYear}` : 'Theo tuần đang chọn'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table
            className={`text-left border-collapse ${
              isFullMonth
                ? 'w-max min-w-full'
                : 'w-full table-fixed md:min-w-[1040px]'
            }`}
          >
            <thead>
              <tr className="border-b border-[#eef2f6] bg-[#fcfdff]">
                <th
                  className={`py-1.5 md:py-3 pl-1.5 md:pl-5 pr-1 md:pr-3 text-[9.5px] md:text-[13px] font-bold uppercase tracking-[0.04em] text-[#64748b] text-center md:text-left align-middle sticky left-0 z-20 bg-[#fcfdff] shadow-[1px_0_0_#e2e8f0] w-[34px] min-w-[34px] md:w-[175px] md:min-w-[175px] ${
                    isFullMonth ? '' : 'md:shadow-none'
                  }`}
                >
                  <span className="md:hidden">CA</span>
                  <span className="hidden md:inline">CA LÀM VIỆC</span>
                </th>
                {visibleDays.map((day) => {
                  const shortWd = SHORT_WEEKDAY_MAP[day.weekdayLabel] || day.weekdayLabel;
                  const dayNum = day.key.split('-')[0] || day.key;
                  const isAdjacentMonth = day.month !== selectedMonth;
                  const isToday = day.iso === todayIso;
                  const mobileDayLabel = isAdjacentMonth
                    ? day.key.replace('-', '/')
                    : dayNum;
                  return (
                    <th
                      key={day.key}
                      className={`py-1.5 md:py-2.5 px-0.5 md:px-2 text-center align-middle transition-colors ${
                        isToday
                          ? 'bg-[#dbeafe] border-x border-[#93c5fd] shadow-[inset_0_3px_0_0_#2563eb]'
                          : day.isWeekend
                          ? 'bg-[#fefce8]/60'
                          : ''
                      } ${
                        isFullMonth
                          ? 'w-[46px] min-w-[46px] sm:w-[52px] sm:min-w-[52px] md:w-[132px] md:min-w-[132px] xl:w-[140px] xl:min-w-[140px]'
                          : ''
                      }`}
                    >
                      <div
                        className={`text-[10px] md:text-[14px] font-extrabold tabular-nums leading-tight ${
                          isToday
                            ? 'text-[#1d4ed8]'
                            : isAdjacentMonth
                            ? 'text-[#2563eb]'
                            : 'text-[#0f172a]'
                        }`}
                      >
                        <span className="md:hidden whitespace-nowrap">{mobileDayLabel}</span>
                        <span className="hidden md:inline">{day.key}</span>
                      </div>
                      <div
                        className={`text-[9px] md:text-[12.5px] font-semibold md:font-medium whitespace-nowrap leading-none mt-0.5 ${
                          isToday ? 'text-[#1e40af] font-bold' : 'text-[#64748b]'
                        }`}
                      >
                        <span className="md:hidden">{isToday ? 'Nay' : shortWd}</span>
                        <span className="hidden md:inline">
                          {isToday ? `${day.weekdayLabel} · Nay` : day.weekdayLabel}
                        </span>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef2f6]">
              {/* Row 1: Ca sáng (S) */}
              <tr>
                <td
                  className={`py-2 md:py-3.5 pl-1.5 md:pl-5 pr-1 md:pr-3 align-top text-center md:text-left sticky left-0 z-10 bg-white shadow-[1px_0_0_#eef2f6] ${
                    isFullMonth ? '' : 'md:shadow-none'
                  }`}
                >
                  <span className="md:hidden inline-flex items-center justify-center w-6 h-6 rounded-md border border-[#bfdbfe] bg-[#dbeafe] text-[11px] font-extrabold text-[#1d4ed8]">
                    S
                  </span>
                  <span className="hidden md:inline-flex items-center gap-1.5 rounded-lg border border-[#bfdbfe] bg-[#dbeafe] px-2.5 py-1 text-[13.5px] font-bold text-[#1d4ed8] whitespace-nowrap">
                    <Sun className="w-3.5 h-3.5 shrink-0" />
                    <span>Ca sáng (S)</span>
                  </span>
                </td>
                {visibleDays.map((day) => {
                  const names = dailyCounts[day.key]?.morningStaff || [];
                  const isToday = day.iso === todayIso;
                  return (
                    <td
                      key={day.key}
                      className={`py-1.5 md:py-3 px-[2px] md:px-1.5 align-top ${
                        isToday
                          ? 'bg-[#eff6ff] border-x border-[#bfdbfe]'
                          : day.isWeekend
                          ? 'bg-[#fefce8]/45'
                          : ''
                      }`}
                    >
                      {names.length === 0 ? (
                        <div className="text-center text-[11px] md:text-[14px] text-[#94a3b8] py-1">—</div>
                      ) : (
                        <div className="space-y-1">
                          {names.map((name) => {
                            const parts = name.trim().split(/\s+/);
                            const givenName = parts[parts.length - 1] || name;
                            return (
                              <div
                                key={name}
                                title={name}
                                className="rounded md:rounded-lg border border-[#dbeafe] bg-[#eff6ff] px-0.5 md:px-2.5 py-0.5 md:py-1 text-[10px] sm:text-[11px] md:text-[13.5px] font-bold md:font-semibold text-[#1e3a8a] text-center md:text-left leading-tight truncate md:whitespace-normal md:break-words"
                              >
                                <span className="md:hidden">{givenName}</span>
                                <span className="hidden md:inline">{name}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>

              {/* Row 2: Ca chiều (C) */}
              <tr>
                <td
                  className={`py-2 md:py-3.5 pl-1.5 md:pl-5 pr-1 md:pr-3 align-top text-center md:text-left sticky left-0 z-10 bg-white shadow-[1px_0_0_#eef2f6] ${
                    isFullMonth ? '' : 'md:shadow-none'
                  }`}
                >
                  <span className="md:hidden inline-flex items-center justify-center w-6 h-6 rounded-md border border-[#fde68a] bg-[#fef3c7] text-[11px] font-extrabold text-[#92400e]">
                    C
                  </span>
                  <span className="hidden md:inline-flex items-center gap-1.5 rounded-lg border border-[#fde68a] bg-[#fef3c7] px-2.5 py-1 text-[13.5px] font-bold text-[#92400e] whitespace-nowrap">
                    <Moon className="w-3.5 h-3.5 shrink-0" />
                    <span>Ca chiều (C)</span>
                  </span>
                </td>
                {visibleDays.map((day) => {
                  const names = dailyCounts[day.key]?.afternoonStaff || [];
                  const isToday = day.iso === todayIso;
                  return (
                    <td
                      key={day.key}
                      className={`py-1.5 md:py-3 px-[2px] md:px-1.5 align-top ${
                        isToday
                          ? 'bg-[#eff6ff] border-x border-[#bfdbfe]'
                          : day.isWeekend
                          ? 'bg-[#fefce8]/45'
                          : ''
                      }`}
                    >
                      {names.length === 0 ? (
                        <div className="text-center text-[11px] md:text-[14px] text-[#94a3b8] py-1">—</div>
                      ) : (
                        <div className="space-y-1">
                          {names.map((name) => {
                            const parts = name.trim().split(/\s+/);
                            const givenName = parts[parts.length - 1] || name;
                            return (
                              <div
                                key={name}
                                title={name}
                                className="rounded md:rounded-lg border border-[#fde68a] bg-[#fffbeb] px-0.5 md:px-2.5 py-0.5 md:py-1 text-[10px] sm:text-[11px] md:text-[13.5px] font-bold md:font-semibold text-[#92400e] text-center md:text-left leading-tight truncate md:whitespace-normal md:break-words"
                              >
                                <span className="md:hidden">{givenName}</span>
                                <span className="hidden md:inline">{name}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* Báo cáo đăng kí lịch nghỉ dựa theo lịch phân ca đã lưu */}
      {allowLeaveReport && (
        <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div className="px-3.5 sm:px-5 py-2.5 sm:py-3.5 border-b border-[#eef2f6] flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <ClipboardList className="w-4 h-4 text-[#2563eb] shrink-0" />
              <h2 className="text-[13px] sm:text-[13.5px] md:text-[15.5px] font-bold text-[#0f172a] truncate">
                Báo cáo đăng kí lịch nghỉ
              </h2>
              <span className="inline-flex items-center rounded-md bg-[#eff6ff] border border-[#bfdbfe] px-2 py-0.5 text-[10.5px] font-bold text-[#1d4ed8] shrink-0">
                Admin
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:ml-auto">
              <select
                aria-label="Chọn phạm vi báo cáo lịch nghỉ"
                value={leaveReportScope}
                onChange={(e) => setLeaveReportScope(e.target.value as WeekTabId)}
                className="flex-1 sm:flex-initial h-[34px] sm:h-[36px] rounded-lg border border-[#cbd5e1] bg-[#f8fafc] px-2.5 text-[12px] sm:text-[13px] font-semibold text-[#0f172a] focus:border-[#2563eb] focus:bg-white focus:outline-none cursor-pointer tabular-nums"
              >
                {monthWeeks.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.label}
                  </option>
                ))}
                <option value="all">Cả tháng {selectedMonth}/{selectedYear}</option>
              </select>

              <label className="inline-flex items-center gap-1.5 h-[34px] sm:h-[36px] rounded-lg border border-[#e2e8f0] bg-[#f8fafc] px-2.5 text-[12px] sm:text-[13px] font-semibold text-[#334155] cursor-pointer select-none whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={includeLeavePInReport}
                  onChange={(e) => setIncludeLeavePInReport(e.target.checked)}
                  className="w-3.5 h-3.5 rounded accent-[#2563eb] cursor-pointer"
                />
                <span>Gồm phép (P)</span>
              </label>

              <button
                type="button"
                disabled={leaveReportEntries.length === 0 && customLeaveReportText === null}
                onClick={() => void handleCopyLeaveReport()}
                className={`h-[34px] sm:h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 text-[12px] sm:text-[13px] font-bold text-white shadow-xs transition-all whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                  leaveReportCopied
                    ? 'bg-[#15803d]'
                    : 'bg-[#2563eb] hover:bg-[#1d4ed8] active:scale-[0.98]'
                }`}
              >
                {leaveReportCopied ? (
                  <>
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span>Đã sao chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                    <span>Sao chép báo cáo</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="p-3.5 sm:p-5 space-y-2.5">
            {!isScheduleLocked && (
              <div className="rounded-lg border border-[#fde68a] bg-[#fffbeb] px-3 py-2 text-[12px] sm:text-[13px] font-medium text-[#92400e]">
                Lịch phân ca đang mở chỉnh sửa — sau khi sắp xong, hãy bấm <strong>Lưu ca</strong> để chốt dữ liệu lên đám mây.
              </div>
            )}

            {leaveReportEntries.length === 0 && customLeaveReportText === null ? (
              <div className="rounded-xl border border-dashed border-[#cbd5e1] bg-[#f8fafc] px-4 py-6 text-center text-[13px] sm:text-[14px] text-[#64748b]">
                Chưa có nhân viên nào có lịch nghỉ ({includeLeavePInReport ? 'OFF hoặc P' : 'OFF'}) trong{' '}
                <span className="font-semibold text-[#334155]">{leaveReportScopeLabel}</span>.
              </div>
            ) : (
              <>
                <textarea
                  aria-label="Nội dung báo cáo đăng kí lịch nghỉ"
                  value={displayedLeaveReportText}
                  onChange={(e) => setCustomLeaveReportText(e.target.value)}
                  rows={Math.max(4, Math.min(14, displayedLeaveReportText.split('\n').length + 1))}
                  className="w-full rounded-xl border border-[#cbd5e1] bg-[#f8fafc] focus:bg-white focus:border-[#2563eb] focus:outline-none px-3.5 py-3 text-[13px] sm:text-[14px] md:text-[14.5px] leading-[1.65] font-medium text-[#0f172a] resize-y"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] sm:text-[13px] text-[#64748b]">
                  <span className="tabular-nums">
                    Tổng hợp từ lịch phân ca ({leaveReportScopeLabel}):{' '}
                    <strong className="font-bold text-[#0f172a]">{leaveReportEntries.length}</strong> nhân viên ·{' '}
                    <strong className="font-bold text-[#0f172a]">{totalLeaveReportDays}</strong> ngày nghỉ
                  </span>

                  {customLeaveReportText !== null && (
                    <button
                      type="button"
                      onClick={() => setCustomLeaveReportText(null)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] px-2.5 py-1 text-[12px] font-semibold text-[#475569] transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                      <span>Tạo lại từ lịch</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </section>
      )}
        </>
      ) : (
        /* ==================== MỤC PHÂN CA THỢ KIM HOÀN (THEO THÁNG) ==================== */
        <>
          {/* Compact Shift Legend Strip */}
          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar text-[10.5px] sm:text-[12px] md:text-[14px]">
            <span className="hidden sm:inline text-[#64748b] font-medium whitespace-nowrap">
              {canEditJewelerShifts
                ? 'Đang mở chỉnh sửa — nhấn vào ngày bất kỳ để đổi ca:'
                : 'Lịch ca đã lưu — bấm "Sửa ca" để mở khóa:'}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md bg-[#dcfce7] border border-[#bbf7d0] px-2 sm:px-2.5 py-0.5 text-[10.5px] sm:text-[11.5px] md:text-[13px] font-semibold text-[#15803d] whitespace-nowrap shrink-0">
              <strong className="font-extrabold">HC2</strong> Hành chính
            </span>
            <span className="inline-flex items-center gap-1 rounded-md bg-[#e5e7eb] border border-[#d1d5db] px-2 sm:px-2.5 py-0.5 text-[10.5px] sm:text-[11.5px] md:text-[13px] font-semibold text-[#334155] whitespace-nowrap shrink-0">
              <strong className="font-extrabold">OFF</strong> Nghỉ (N)
            </span>
            <span className="inline-flex items-center gap-1 rounded-md bg-[#dbeafe] border border-[#bfdbfe] px-2 sm:px-2.5 py-0.5 text-[10.5px] sm:text-[11.5px] md:text-[13px] font-semibold text-[#1d4ed8] whitespace-nowrap shrink-0">
              <strong className="font-extrabold">S</strong> Sáng
            </span>
            <span className="inline-flex items-center gap-1 rounded-md bg-[#fef3c7] border border-[#fde68a] px-2 sm:px-2.5 py-0.5 text-[10.5px] sm:text-[11.5px] md:text-[13px] font-semibold text-[#92400e] whitespace-nowrap shrink-0">
              <strong className="font-extrabold">C</strong> Chiều
            </span>
            <span className="inline-flex items-center gap-1 rounded-md bg-[#f3e8ff] border border-[#d8b4fe] px-2 sm:px-2.5 py-0.5 text-[10.5px] sm:text-[11.5px] md:text-[13px] font-semibold text-[#7e22ce] whitespace-nowrap shrink-0">
              <strong className="font-extrabold">P</strong> Phép
            </span>
          </div>

          {/* 7-Column Monthly Calendar Grid (Mobile-First, No Horizontal Scroll Needed) */}
          <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-5 py-2 sm:py-3 border-b border-[#eef2f6] flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <CalendarDays className="w-4 h-4 text-[#2563eb] shrink-0" />
                <h3 className="text-[12.5px] sm:text-[14px] md:text-[15.5px] font-extrabold text-[#0f172a] truncate">
                  Tháng {selectedMonth}/{selectedYear} · {JEWELER_STAFF.name} ({JEWELER_STAFF.code})
                </h3>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="inline-flex items-center rounded-md bg-[#f0fdf4] border border-[#bbf7d0] px-2 py-0.5 text-[10.5px] sm:text-[12px] font-bold text-[#15803d] tabular-nums">
                  HC2: {jewelerMonthStats.hc2Count}
                </span>
                <span className="inline-flex items-center rounded-md bg-[#f1f5f9] border border-[#cbd5e1] px-2 py-0.5 text-[10.5px] sm:text-[12px] font-bold text-[#334155] tabular-nums">
                  OFF: {jewelerMonthStats.offCount}
                </span>
                {jewelerMonthStats.otherCount > 0 && (
                  <span className="inline-flex items-center rounded-md bg-[#eff6ff] border border-[#bfdbfe] px-2 py-0.5 text-[10.5px] sm:text-[12px] font-bold text-[#1d4ed8] tabular-nums">
                    Khác: {jewelerMonthStats.otherCount}
                  </span>
                )}
              </div>
            </div>

            <div className="p-1.5 sm:p-2.5">
              {/* Weekday Headers (Thứ 2 -> Chủ Nhật) */}
              <div className="grid grid-cols-7 gap-1 sm:gap-1.5 mb-1 sm:mb-1.5">
                {['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'].map(
                  (wd) => {
                    const isSun = wd === 'Chủ Nhật';
                    return (
                      <div
                        key={wd}
                        className={`rounded-lg py-1 sm:py-1.5 text-center text-[10.5px] sm:text-[12.5px] md:text-[14px] xl:text-[15.5px] font-extrabold ${
                          isSun
                            ? 'bg-[#fef2f2] text-[#dc2626] border border-[#fecaca]'
                            : 'bg-[#f8fafc] text-[#475569] border border-[#e2e8f0]'
                        }`}
                      >
                        <span className="sm:hidden">{SHORT_WEEKDAY_MAP[wd]}</span>
                        <span className="hidden sm:inline">{wd}</span>
                      </div>
                    );
                  }
                )}
              </div>

              {/* Calendar Day Cells (No weekday label inside cells) */}
              {(() => {
                const firstDow = new Date(
                  Date.UTC(selectedYear, selectedMonth - 1, 1)
                ).getUTCDay(); // 0=Sun..6=Sat
                const leadingEmpty = firstDow === 1 ? 0 : firstDow === 0 ? 6 : firstDow - 1;
                return (
                  <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                    {Array.from({ length: leadingEmpty }, (_, idx) => (
                      <div
                        key={`empty-${idx}`}
                        className="rounded-lg sm:rounded-xl border border-dashed border-[#e2e8f0] bg-[#f8fafc]/40 min-h-[54px] sm:min-h-[68px]"
                      />
                    ))}
                    {monthDays.map((day) => {
                      const code = getJewelerShiftForDay(store.shifts, day);
                      const isSunday = day.weekdayLabel === 'Chủ Nhật';
                      const isToday = day.iso === todayIso;
                      const excelCode = mapShiftToExcelCode(code, 'jeweler');
                      return (
                        <button
                          key={day.key}
                          type="button"
                          disabled={!canEditJewelerShifts}
                          onClick={() => handleCycleJewelerShift(day)}
                          title={`${JEWELER_STAFF.name} · ${day.key}/${day.year} (${day.weekdayLabel})${
                            isToday ? ' · Hôm nay' : ''
                          } · Ca: ${code} (Excel: ${excelCode})${
                            isJewelerLocked ? ' · Đã lưu (bấm Sửa ca để chỉnh)' : ''
                          }`}
                          className={`min-h-[54px] sm:min-h-[68px] rounded-lg sm:rounded-xl border p-1 sm:p-2 flex flex-col items-center sm:items-start justify-between transition-all ${
                            canEditJewelerShifts
                              ? 'active:scale-[0.96] cursor-pointer'
                              : 'cursor-default opacity-95'
                          } ${
                            isToday
                              ? 'bg-[#eff6ff] border-[#3b82f6] ring-2 ring-[#3b82f6]/25 shadow-xs'
                              : isSunday
                              ? 'bg-[#fffafb] border-[#fecdd3] hover:border-[#fda4af]'
                              : 'bg-white border-[#e2e8f0] hover:border-[#94a3b8]'
                          }`}
                        >
                          <div className="w-full flex items-center justify-center sm:justify-between gap-1">
                            <span
                              className={`text-[11px] sm:text-[13.5px] md:text-[15px] xl:text-[17px] font-extrabold tabular-nums leading-none ${
                                isToday
                                  ? 'text-[#1d4ed8]'
                                  : isSunday
                                  ? 'text-[#dc2626]'
                                  : 'text-[#0f172a]'
                              }`}
                            >
                              <span className="sm:hidden">{String(day.day).padStart(2, '0')}</span>
                              <span className="hidden sm:inline">
                                {String(day.day).padStart(2, '0')}/
                                {String(day.month).padStart(2, '0')}
                              </span>
                            </span>
                            {isToday && (
                              <span className="hidden sm:inline-flex items-center rounded bg-[#2563eb] px-1.5 py-0.5 text-[10px] font-bold text-white leading-none">
                                Nay
                              </span>
                            )}
                          </div>

                          <div
                            className={`mt-1 w-full h-[26px] sm:h-[32px] rounded-md sm:rounded-lg border px-0.5 sm:px-1 flex items-center justify-center text-[10.5px] sm:text-[13px] md:text-[15px] xl:text-[16.5px] font-extrabold leading-none ${getShiftCellStyle(
                              code
                            )}`}
                          >
                            <span>{code}</span>
                            {code === 'OFF' && (
                              <span className="hidden md:inline text-[11px] font-semibold opacity-80 ml-1">
                                ({excelCode})
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          </section>
        </>
      )}

      {/* ==================== MODAL: ĐĂNG KÍ CA LÀM VIỆC THEO TUẦN ==================== */}
      {isRegisterOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[1.5px] sm:p-4"
          onClick={() => setIsRegisterOpen(false)}
        >
          <div
            className="w-full sm:max-w-[920px] max-h-[90vh] flex flex-col bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-[#e2e8f0] overflow-hidden pb-[env(safe-area-inset-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
              <div className="w-10 h-1 rounded-full bg-[#cbd5e1]" />
            </div>

            <div className="flex items-center justify-between px-4 sm:px-6 pt-3 sm:pt-5 pb-3 sm:pb-4 border-b border-[#f1f5f9] sm:border-b-0 shrink-0">
              <h3 className="text-[16px] md:text-[21px] font-extrabold text-[#0f172a] tracking-[-0.015em]">
                Đăng kí ca làm việc · Tháng {selectedMonth}/{selectedYear}
              </h3>
              <button
                type="button"
                onClick={() => setIsRegisterOpen(false)}
                aria-label="Đóng"
                className="p-1.5 rounded-lg text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleSaveRegistration}
              className="flex flex-col min-h-0 flex-1 overflow-hidden"
            >
              <div className="px-4 sm:px-6 pb-4 pt-3 sm:pt-1 space-y-4 overflow-y-auto flex-1">
                {/* 2-Column Selectors: NHÂN VIÊN & CHỌN TUẦN */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#475569] mb-1.5">
                      NHÂN VIÊN
                    </label>
                    <select
                      value={regStaffId}
                      disabled={!allowAllStaffSelection && registerableStaff.length <= 1}
                      onChange={(e) => setRegStaffId(e.target.value)}
                      className={`w-full h-[44px] rounded-xl border border-[#cbd5e1] px-3.5 text-[14px] md:text-[15px] font-semibold focus:border-[#2563eb] focus:outline-none ${
                        !allowAllStaffSelection && registerableStaff.length <= 1
                          ? 'bg-[#edf1f7] text-[#334155] cursor-not-allowed'
                          : 'bg-white text-[#0f172a]'
                      }`}
                    >
                      {registerableStaff.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name} ({st.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#475569] mb-1.5">
                      CHỌN TUẦN (THÁNG {selectedMonth}/{selectedYear})
                    </label>
                    <select
                      value={regWeekId}
                      onChange={(e) =>
                        setRegWeekId(e.target.value as Exclude<WeekTabId, 'all'>)
                      }
                      className="w-full h-[44px] rounded-xl border border-[#cbd5e1] bg-white px-3.5 text-[14px] md:text-[15px] font-semibold text-[#0f172a] focus:border-[#2563eb] focus:outline-none tabular-nums"
                    >
                      {monthWeeks.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Quick Fill Strip */}
                <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-3.5 py-2.5 flex flex-wrap items-center gap-2">
                  <span className="text-[12px] md:text-[13.5px] font-semibold text-[#64748b] mr-1">
                    Điền nhanh cả tuần:
                  </span>
                  {(
                    [
                      {
                        code: 'S',
                        label: 'S · Sáng',
                        cls: 'bg-[#dbeafe] border-[#bfdbfe] text-[#1d4ed8] hover:bg-[#bfdbfe]',
                      },
                      {
                        code: 'C',
                        label: 'C · Chiều',
                        cls: 'bg-[#fef0bd] border-[#fde68a] text-[#92400e] hover:bg-[#fde68a]',
                      },
                      {
                        code: 'OFF',
                        label: 'OFF · Nghỉ',
                        cls: 'bg-[#e5e7eb] border-[#d1d5db] text-[#334155] hover:bg-[#d1d5db]',
                      },
                      {
                        code: 'FULL',
                        label: 'FULL · Cả ngày',
                        cls: 'bg-[#dcfce7] border-[#bbf7d0] text-[#15803d] hover:bg-[#bbf7d0]',
                      },
                      {
                        code: 'P',
                        label: 'P · Phép',
                        cls: 'bg-[#f3e8ff] border-[#d8b4fe] text-[#7e22ce] hover:bg-[#e9d5ff]',
                      },
                      {
                        code: '',
                        label: 'Xóa trống',
                        cls: 'bg-white border-[#cbd5e1] text-[#64748b] hover:border-[#fca5a5] hover:text-[#dc2626]',
                      },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => handleQuickFillReg(item.code)}
                      className={`rounded-lg border px-2.5 py-1 text-[12px] md:text-[13px] font-bold transition-colors cursor-pointer whitespace-nowrap ${item.cls}`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {/* Clean Aligned 7-Day 1-Tap Shift Rows */}
                <div className="rounded-2xl border border-[#e2e8f0] bg-white divide-y divide-[#eef2f6] overflow-hidden">
                  {regWeekDays.map((day) => {
                    const currentCode = regDraft[day.key] || '';
                    const isWeekend =
                      day.weekdayLabel === 'Thứ Bảy' || day.weekdayLabel === 'Chủ Nhật';
                    const activeDesc =
                      currentCode === 'S'
                        ? 'Ca sáng'
                        : currentCode === 'C'
                        ? 'Ca chiều'
                        : currentCode === 'OFF'
                        ? 'Nghỉ'
                        : currentCode === 'FULL'
                        ? 'Cả ngày'
                        : currentCode === 'P'
                        ? 'Phép'
                        : 'Chưa chọn';

                    const shiftOptions: ReadonlyArray<{
                      code: Exclude<ShiftCode, ''>;
                      label: string;
                      activeCls: string;
                      idleCls: string;
                    }> = [
                      {
                        code: 'S',
                        label: 'S',
                        activeCls:
                          'bg-[#2563eb] border-[#1d4ed8] text-white shadow-[0_2px_6px_rgba(37,99,235,0.28)]',
                        idleCls:
                          'bg-[#f8fafc] border-[#e2e8f0] text-[#334155] hover:bg-[#eff6ff] hover:border-[#93c5fd] hover:text-[#1d4ed8]',
                      },
                      {
                        code: 'C',
                        label: 'C',
                        activeCls:
                          'bg-[#d97706] border-[#b45309] text-white shadow-[0_2px_6px_rgba(217,119,6,0.28)]',
                        idleCls:
                          'bg-[#f8fafc] border-[#e2e8f0] text-[#334155] hover:bg-[#fffbeb] hover:border-[#fcd34d] hover:text-[#92400e]',
                      },
                      {
                        code: 'OFF',
                        label: 'OFF',
                        activeCls:
                          'bg-[#475569] border-[#334155] text-white shadow-[0_2px_6px_rgba(71,85,105,0.25)]',
                        idleCls:
                          'bg-[#f8fafc] border-[#e2e8f0] text-[#334155] hover:bg-[#f1f5f9] hover:border-[#94a3b8] hover:text-[#0f172a]',
                      },
                      {
                        code: 'FULL',
                        label: 'FULL',
                        activeCls:
                          'bg-[#16a34a] border-[#15803d] text-white shadow-[0_2px_6px_rgba(22,163,74,0.28)]',
                        idleCls:
                          'bg-[#f8fafc] border-[#e2e8f0] text-[#334155] hover:bg-[#f0fdf4] hover:border-[#86efac] hover:text-[#15803d]',
                      },
                      {
                        code: 'P',
                        label: 'P',
                        activeCls:
                          'bg-[#7e22ce] border-[#6b21a8] text-white shadow-[0_2px_6px_rgba(126,34,206,0.28)]',
                        idleCls:
                          'bg-[#f8fafc] border-[#e2e8f0] text-[#334155] hover:bg-[#faf5ff] hover:border-[#d8b4fe] hover:text-[#7e22ce]',
                      },
                    ];

                    const isToday = day.iso === todayIso;
                    return (
                      <div
                        key={day.key}
                        className={`px-3.5 sm:px-4 py-2.5 sm:py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 transition-colors ${
                          isToday
                            ? 'bg-[#eff6ff]'
                            : isWeekend
                            ? 'bg-[#fcfcfd]'
                            : 'bg-white'
                        }`}
                      >
                        {/* Date & Weekday (never wraps) */}
                        <div className="flex items-center justify-between sm:justify-start gap-2.5 sm:w-[195px] shrink-0">
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`inline-flex items-center justify-center rounded-lg px-2.5 py-1 text-[13px] md:text-[14px] font-extrabold tabular-nums whitespace-nowrap ${
                                isToday
                                  ? 'bg-[#2563eb] text-white'
                                  : isWeekend
                                  ? 'bg-[#eff6ff] text-[#2563eb]'
                                  : 'bg-[#f1f5f9] text-[#0f172a]'
                              }`}
                            >
                              {day.key}
                            </span>
                            <span
                              className={`text-[13.5px] md:text-[14.5px] font-bold whitespace-nowrap ${
                                isToday
                                  ? 'text-[#1d4ed8]'
                                  : isWeekend
                                  ? 'text-[#2563eb]'
                                  : 'text-[#334155]'
                              }`}
                            >
                              {isToday ? `${day.weekdayLabel} · Hôm nay` : day.weekdayLabel}
                            </span>
                          </div>

                          {/* Mobile status label */}
                          <span
                            className={`sm:hidden text-[12px] font-semibold ${
                              currentCode ? 'text-[#0f172a]' : 'text-[#94a3b8]'
                            }`}
                          >
                            {activeDesc}
                          </span>
                        </div>

                        {/* 1-Tap Color-Coded Shift Buttons */}
                        <div className="grid grid-cols-5 gap-1.5 sm:flex sm:items-center sm:gap-2 flex-1 sm:justify-center">
                          {shiftOptions.map((opt) => {
                            const isSelected = currentCode === opt.code;
                            return (
                              <button
                                key={opt.code}
                                type="button"
                                onClick={() =>
                                  setRegDraft((prev) => ({
                                    ...prev,
                                    [day.key]: prev[day.key] === opt.code ? '' : opt.code,
                                  }))
                                }
                                className={`h-[38px] sm:h-[36px] sm:min-w-[66px] px-2 sm:px-3 rounded-xl border text-[12.5px] md:text-[13.5px] font-extrabold tracking-[0.01em] transition-all active:scale-[0.97] cursor-pointer whitespace-nowrap ${
                                  isSelected ? opt.activeCls : opt.idleCls
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>

                        {/* Desktop Selected Status + Clear */}
                        <div className="hidden sm:flex items-center justify-end gap-2 w-[112px] shrink-0">
                          <span
                            className={`text-[12.5px] md:text-[13px] font-semibold whitespace-nowrap ${
                              currentCode ? 'text-[#0f172a]' : 'text-[#94a3b8]'
                            }`}
                          >
                            {activeDesc}
                          </span>
                          {currentCode && (
                            <button
                              type="button"
                              onClick={() =>
                                setRegDraft((prev) => ({
                                  ...prev,
                                  [day.key]: '',
                                }))
                              }
                              title="Xóa ca ngày này"
                              aria-label={`Xóa ca ngày ${day.key}`}
                              className="inline-flex items-center justify-center w-6 h-6 rounded-md text-[#94a3b8] hover:text-[#dc2626] hover:bg-[#fef2f2] transition-colors cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Pinned Footer Buttons (never clipped) */}
              <div className="px-4 sm:px-6 py-3.5 border-t border-[#e2e8f0] bg-[#f8fafc] flex items-center justify-between gap-3 shrink-0">
                <p className="hidden sm:block text-[12px] text-[#64748b]">
                  Nhấn vào ca để chọn nhanh · Nhấn lại ca đang chọn để bỏ chọn
                </p>
                <div className="flex items-center justify-end gap-2.5 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => setIsRegisterOpen(false)}
                    className="min-h-[42px] px-4 rounded-xl border border-[#cbd5e1] bg-white text-[13.5px] md:text-[14.5px] font-semibold text-[#475569] hover:bg-[#f1f5f9] transition-colors cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingReg}
                    className="min-h-[42px] px-5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-white text-[13.5px] md:text-[14.5px] font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>{isSavingReg ? 'Đang lưu...' : 'Lưu đăng kí'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: THÊM / CHỈNH SỬA NHÂN VIÊN ==================== */}
      {staffModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[1.5px] sm:p-4"
          onClick={() => setStaffModalOpen(false)}
        >
          <div
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-xl border border-[#e2e8f0] overflow-hidden pb-[env(safe-area-inset-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#e2e8f0]">
              <h3 className="text-[15.5px] md:text-[18px] font-bold text-[#0f172a]">
                {editingStaff ? 'Chỉnh sửa nhân sự' : 'Thêm nhân sự mới'}
              </h3>
              <button
                type="button"
                onClick={() => setStaffModalOpen(false)}
                aria-label="Đóng"
                className="p-1.5 rounded-lg text-[#64748b] hover:bg-[#f1f5f9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveStaffModal} className="p-5 space-y-3.5">
              <div>
                <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                  Họ và tên nhân viên *
                </label>
                <input
                  required
                  type="text"
                  value={staffNameInput}
                  onChange={(e) => setStaffNameInput(e.target.value)}
                  placeholder="VD: Nguyễn Văn A"
                  className="w-full h-[42px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3.5 text-[13.5px] md:text-[15.5px] text-[#0f172a] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                  Mã nhân viên *
                </label>
                <input
                  required
                  type="text"
                  value={staffCodeInput}
                  onChange={(e) => setStaffCodeInput(e.target.value)}
                  placeholder="VD: HTJ1235"
                  className="w-full h-[42px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3.5 text-[13.5px] md:text-[15.5px] uppercase text-[#0f172a] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                  Số điện thoại (tùy chọn)
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  maxLength={32}
                  value={staffPhoneInput}
                  onChange={(e) => setStaffPhoneInput(e.target.value)}
                  placeholder="VD: 0972975637"
                  className="w-full h-[42px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3.5 text-[13.5px] md:text-[15.5px] tabular-nums text-[#0f172a] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-2">
                {editingStaff ? (
                  <button
                    type="button"
                    onClick={handleDeleteStaff}
                    className="min-h-[40px] px-3.5 rounded-xl border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[12.5px] md:text-[14.5px] font-semibold text-[#be123c] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Xóa NV</span>
                  </button>
                ) : (
                  <div />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStaffModalOpen(false)}
                    className="min-h-[40px] rounded-xl border border-[#e2e8f0] bg-white px-4 text-[13px] md:text-[15px] font-semibold text-[#475569] cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    className="min-h-[40px] rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-5 text-[13px] md:text-[15px] font-semibold text-white cursor-pointer"
                  >
                    {editingStaff ? 'Cập nhật' : 'Thêm nhân sự'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: ADMIN CẬP NHẬT SĐT NHÂN VIÊN ==================== */}
      {isAdmin && phoneModalStaff && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[1.5px] sm:p-4"
          onClick={() => !isSavingPhone && setPhoneModalStaff(null)}
        >
          <div
            className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl shadow-xl border border-[#e2e8f0] overflow-hidden pb-[env(safe-area-inset-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#e2e8f0]">
              <div className="min-w-0">
                <h3 className="text-[15px] md:text-[17px] font-bold text-[#0f172a] truncate">
                  Số điện thoại nhân viên
                </h3>
                <p className="text-[12px] text-[#64748b] truncate mt-0.5">
                  {phoneModalStaff.name} ({phoneModalStaff.code})
                </p>
              </div>
              <button
                type="button"
                disabled={isSavingPhone}
                onClick={() => setPhoneModalStaff(null)}
                aria-label="Đóng"
                className="p-1.5 rounded-lg text-[#64748b] hover:bg-[#f1f5f9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSavePhoneModal} className="p-5 space-y-4">
              <div>
                <label className="block text-[12px] md:text-[13.5px] font-semibold text-[#334155] mb-1.5">
                  Số điện thoại liên hệ
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  autoFocus
                  maxLength={32}
                  value={phoneDraftInput}
                  onChange={(e) => setPhoneDraftInput(e.target.value)}
                  placeholder="VD: 0972975637 (để trống nếu chưa có)"
                  className="w-full h-[42px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3.5 text-[14px] md:text-[15.5px] tabular-nums text-[#0f172a] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                />
                <p className="mt-1.5 text-[11.5px] text-[#64748b]">
                  Nhân viên có thể bấm trực tiếp vào số điện thoại trên lịch làm việc để gọi ngay.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isSavingPhone}
                  onClick={() => setPhoneModalStaff(null)}
                  className="min-h-[40px] rounded-xl border border-[#e2e8f0] bg-white px-4 text-[13px] font-semibold text-[#475569] hover:bg-[#f8fafc] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingPhone}
                  className="min-h-[40px] rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 px-5 text-[13px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSavingPhone ? 'Đang lưu...' : 'Lưu SĐT'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Xem trước & Tải ảnh lịch làm việc tuần */}
      {exportModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-3 sm:p-5"
          onClick={() => setExportModalOpen(false)}
        >
          <div
            className="w-full max-w-5xl max-h-[92vh] bg-white rounded-2xl border border-[#e2e8f0] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-4 sm:px-5 py-3.5 border-b border-[#e2e8f0] bg-[#f8fafc] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#2563eb] text-white shrink-0">
                  <ImageDown className="w-4.5 h-4.5" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-[15.5px] md:text-[17.5px] font-extrabold text-[#0f172a] leading-tight">
                    Xuất ảnh lịch làm việc theo tuần
                  </h3>
                  <p className="text-[12px] text-[#64748b] truncate">
                    Ảnh PNG độ nét cao — tiện gửi nhóm Zalo hoặc lưu vào điện thoại
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <select
                  aria-label="Chọn tuần cần xuất ảnh"
                  value={exportWeekId}
                  onChange={(e) =>
                    handleChangeExportWeek(e.target.value as Exclude<WeekTabId, 'all'>)
                  }
                  className="h-[38px] rounded-xl border border-[#cbd5e1] bg-white px-3 text-[13px] font-bold text-[#2563eb] focus:border-[#2563eb] focus:outline-none cursor-pointer"
                >
                  {monthWeeks.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setExportModalOpen(false)}
                  aria-label="Đóng"
                  className="w-9 h-9 rounded-xl inline-flex items-center justify-center text-[#64748b] hover:bg-[#e2e8f0] hover:text-[#0f172a] cursor-pointer"
                >
                  <X className="w-4.5 h-4.5" />
                </button>
              </div>
            </div>

            {/* Preview Canvas */}
            <div className="flex-1 overflow-auto bg-[#e9eff6] p-3 sm:p-5 flex items-center justify-center min-h-[280px]">
              {isGeneratingImage || !exportResult ? (
                <div className="flex flex-col items-center gap-2.5 py-12 text-[#475569]">
                  <Loader2 className="w-7 h-7 animate-spin text-[#2563eb]" />
                  <span className="text-[13.5px] font-semibold">
                    Đang tạo hình ảnh lịch làm việc...
                  </span>
                </div>
              ) : (
                <img
                  src={exportResult.dataUrl}
                  alt={`Lịch làm việc ${exportResult.weekLabel}`}
                  className="max-w-full h-auto rounded-xl shadow-lg border border-white/80 select-auto"
                />
              )}
            </div>

            {/* Footer Actions */}
            <div className="px-4 sm:px-5 py-3.5 border-t border-[#e2e8f0] bg-[#f8fafc] flex flex-wrap items-center justify-between gap-2.5">
              <p className="text-[12px] text-[#64748b]">
                Mẹo trên điện thoại: có thể bấm giữ trực tiếp vào ảnh phía trên để lưu nhanh vào Thư viện.
              </p>
              <div className="flex items-center gap-2 ml-auto">
                {canShareImageFile && (
                  <button
                    type="button"
                    disabled={isGeneratingImage || !exportResult}
                    onClick={() => void handleShareScheduleImage()}
                    className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#bfd0ee] bg-[#eff6ff] hover:bg-[#dbeafe] disabled:opacity-50 px-4 py-2 text-[13.5px] font-bold text-[#2563eb] transition-colors cursor-pointer"
                  >
                    <Share2 className="w-4 h-4 shrink-0" />
                    <span>Chia sẻ ảnh</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isGeneratingImage || !exportResult}
                  onClick={handleDownloadScheduleImage}
                  className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] active:scale-[0.98] disabled:opacity-50 px-5 py-2 text-[13.5px] font-bold text-white shadow-xs transition-all cursor-pointer"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>Tải ảnh PNG</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: AI xếp ca làm việc theo tuần */}
      {allowScheduleAi && (
        <ScheduleAiModal
          open={isAiScheduleOpen}
          onClose={() => setIsAiScheduleOpen(false)}
          store={store}
          selectedYear={selectedYear}
          selectedMonth={selectedMonth}
          monthWeeks={monthWeeks}
          initialWeekId={aiInitialWeekId}
          isScheduleLocked={isScheduleLocked}
          canUnlockSchedule={Boolean(onRequestUnlockSchedule)}
          onApplySchedule={handleApplyAiSchedule}
        />
      )}
    </div>
  );
};
