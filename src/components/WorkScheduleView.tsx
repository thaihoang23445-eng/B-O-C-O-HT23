import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Download,
  ImageDown,
  Loader2,
  LogOut,
  Moon,
  Pencil,
  Search,
  Share2,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  getDefaultWeekForMonth,
  getMonthDays,
  getMonthWeeks,
  type ScheduleDayInfo,
  type ScheduleStaffMember,
  type ShiftCode,
  type WeekTabId,
  type WorkScheduleStore,
} from '../data/workScheduleData';
import { saveWorkScheduleToCloud } from '../services/scheduleApi';
import {
  generateWeeklyScheduleImage,
  type WeeklyScheduleImageResult,
} from '../services/scheduleImageExport';
import { matchesStaffDisplayName, normalizeStaffCode } from '../types/auth';

interface WorkScheduleViewProps {
  store: WorkScheduleStore;
  selectedYear: number;
  selectedMonth: number;
  onChangeMonthYear: (year: number, month: number) => void;
  isAdmin: boolean;
  canSelectAllStaff?: boolean;
  isScheduleLocked?: boolean;
  currentUserCode?: string;
  currentUserName?: string;
  cloudUserEmail?: string | null;
  isCloudAuthBusy?: boolean;
  onConnectCloud?: () => void;
  onDisconnectCloud?: () => void;
  onUpdateStore: (updater: (prev: WorkScheduleStore) => WorkScheduleStore) => void;
  openRegisterTrigger: number;
  openAddStaffTrigger: number;
  onNotify?: (type: 'success' | 'error', message: string) => void;
}

const SHIFT_CYCLE: ShiftCode[] = ['S', 'C', 'OFF', 'FULL', 'P', ''];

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
      return 'bg-[#dcfce7] border-[#bbf7d0] text-[#15803d] hover:bg-[#cef8dc]';
    case 'P':
      return 'bg-[#f3e8ff] border-[#d8b4fe] text-[#7e22ce] hover:bg-[#e9d5ff]';
    default:
      return 'bg-white border-[#e2e8f0] text-[#94a3b8] hover:border-[#cbd5e1] hover:bg-[#f8fafc]';
  }
}

export const WorkScheduleView: React.FC<WorkScheduleViewProps> = ({
  store,
  selectedYear,
  selectedMonth,
  onChangeMonthYear,
  isAdmin,
  canSelectAllStaff = isAdmin,
  isScheduleLocked = false,
  currentUserCode,
  currentUserName,
  cloudUserEmail = null,
  isCloudAuthBusy = false,
  onConnectCloud,
  onDisconnectCloud,
  onUpdateStore,
  openRegisterTrigger,
  openAddStaffTrigger,
  onNotify,
}) => {
  const canEditShifts = isAdmin && !isScheduleLocked;
  const allowAllStaffSelection = canSelectAllStaff;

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

  // Modal: Thêm / Sửa nhân viên
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<ScheduleStaffMember | null>(null);
  const [staffNameInput, setStaffNameInput] = useState('');
  const [staffCodeInput, setStaffCodeInput] = useState('');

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
      setStaffModalOpen(true);
    }
  }, [openAddStaffTrigger, canEditShifts]);

  // Visible days for current tab
  const visibleDays: ScheduleDayInfo[] = useMemo(() => {
    if (activeWeek === 'all') return monthDays;
    const weekDef = monthWeeks.find((w) => w.id === activeWeek) || monthWeeks[0];
    return monthDays.filter(
      (d) => d.day >= weekDef.startDay && d.day <= weekDef.endDay
    );
  }, [activeWeek, monthDays, monthWeeks]);

  // Days inside the registration modal week
  const regWeekDays: ScheduleDayInfo[] = useMemo(() => {
    const weekDef = monthWeeks.find((w) => w.id === regWeekId) || monthWeeks[0];
    return monthDays.filter(
      (d) => d.day >= weekDef.startDay && d.day <= weekDef.endDay
    );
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
        s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q)
    );
  }, [store.staff, searchQuery]);

  // Daily S & C summary counts (based on all staff in store so totals reflect full store coverage)
  const dailyCounts = useMemo(() => {
    const counts: Record<string, { s: number; c: number; morningStaff: string[]; afternoonStaff: string[] }> = {};
    for (const d of monthDays) {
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
  }, [store.staff, store.shifts, monthDays]);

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
    for (const d of regWeekDays) {
      const key = `${targetStaffId}__${d.key}`;
      const val = regDraft[d.key] || '';
      if (val) {
        nextRegs[key] = val;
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
    });
    setIsSavingReg(false);
    setIsRegisterOpen(false);

    if (synced) {
      onNotify?.(
        'success',
        `Đã lưu đăng kí ca ${weekDef?.label || ''} cho ${staffMember?.name || 'nhân viên'} lên đám mây.`
      );
    } else {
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
    setStaffModalOpen(true);
  };

  const handleSaveStaffModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = staffNameInput.trim();
    const code = staffCodeInput.trim().toUpperCase();
    if (!name || !code) {
      onNotify?.('error', 'Vui lòng nhập đầy đủ Họ tên và Mã nhân viên.');
      return;
    }

    let nextStore: WorkScheduleStore;
    if (editingStaff) {
      nextStore = {
        ...store,
        staff: store.staff.map((s) =>
          s.id === editingStaff.id ? { ...s, name, code } : s
        ),
      };
    } else {
      const newId = store.staff.some((s) => s.id === code)
        ? `${code}-${Date.now()}`
        : code;
      nextStore = {
        ...store,
        staff: [...store.staff, { id: newId, name, code }],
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

  const isFullMonth = activeWeek === 'all';

  return (
    <div className="space-y-2 sm:space-y-3.5">
      {/* Cloud Sync Account Control */}
      {(onConnectCloud || onDisconnectCloud) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e2e8f0] bg-white px-3 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
          <div className="flex items-center gap-2 min-w-0">
            <Cloud
              className={`w-4 h-4 shrink-0 ${
                cloudUserEmail ? 'text-[#15803d]' : 'text-[#243b70]'
              }`}
            />
            {cloudUserEmail ? (
              <span className="text-[12px] sm:text-[13px] font-semibold text-[#334155] truncate">
                Đồng bộ đám mây:{' '}
                <strong className="font-bold text-[#0f172a]">{cloudUserEmail}</strong>
              </span>
            ) : (
              <span className="text-[12px] sm:text-[13px] font-medium text-[#475569]">
                Đăng nhập Google để đồng bộ lịch phân ca giữa các thiết bị
              </span>
            )}
          </div>

          {cloudUserEmail ? (
            <button
              type="button"
              disabled={isCloudAuthBusy}
              onClick={onDisconnectCloud}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#f1f5f9] px-2.5 py-1 text-[11.5px] sm:text-[12.5px] font-semibold text-[#475569] transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {isCloudAuthBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <LogOut className="w-3.5 h-3.5" />
              )}
              <span>Ngắt kết nối</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isCloudAuthBusy}
              onClick={onConnectCloud}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#243b70] hover:bg-[#1c2f5c] px-3 py-1.5 text-[11.5px] sm:text-[12.5px] font-bold text-white shadow-xs transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {isCloudAuthBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Cloud className="w-3.5 h-3.5" />
              )}
              <span>Kết nối Google</span>
            </button>
          )}
        </div>
      )}

      {/* Top Controls: Month/Year Selector + Search + Export Image */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        {/* Month & Year Picker */}
        <div className="inline-flex items-center gap-1 rounded-xl border border-[#cbd5e1] bg-white p-1 shadow-[0_1px_2px_rgba(15,23,42,0.03)] shrink-0">
          <button
            type="button"
            onClick={() => handleStepMonth(-1)}
            aria-label="Tháng trước"
            title="Tháng trước"
            className="w-8 h-8 sm:w-8.5 sm:h-8.5 rounded-lg inline-flex items-center justify-center text-[#475569] hover:bg-[#f1f5f9] hover:text-[#243b70] transition-colors cursor-pointer shrink-0"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="inline-flex items-center gap-1.5 px-1.5 flex-1 sm:flex-initial justify-center">
            <CalendarDays className="w-4 h-4 text-[#243b70] shrink-0" />
            <select
              aria-label="Chọn tháng"
              value={selectedMonth}
              onChange={(e) => onChangeMonthYear(selectedYear, Number(e.target.value))}
              className="h-[32px] sm:h-[34px] rounded-lg bg-[#f8fafc] border border-[#e2e8f0] px-2 text-[12.5px] sm:text-[13.5px] md:text-[14.5px] font-extrabold text-[#243b70] focus:border-[#243b70] focus:outline-none cursor-pointer"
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
              className="h-[32px] sm:h-[34px] rounded-lg bg-[#f8fafc] border border-[#e2e8f0] px-2 text-[12.5px] sm:text-[13.5px] md:text-[14.5px] font-bold text-[#334155] focus:border-[#243b70] focus:outline-none cursor-pointer tabular-nums"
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
            className="w-8 h-8 sm:w-8.5 sm:h-8.5 rounded-lg inline-flex items-center justify-center text-[#475569] hover:bg-[#f1f5f9] hover:text-[#243b70] transition-colors cursor-pointer shrink-0"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Search Input + Export Image Button */}
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#94a3b8] absolute left-3 sm:left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm nhân viên..."
              className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white pl-8.5 sm:pl-10 pr-3 sm:pr-4 text-[13px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#243b70] focus:outline-none transition-colors"
            />
          </div>

          <button
            type="button"
            onClick={handleOpenExportImageModal}
            title="Xuất hình ảnh lịch phân ca tuần trực quan để gửi nhóm hoặc lưu về máy"
            className="h-[36px] sm:h-[42px] inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] active:scale-[0.98] px-3 sm:px-4 text-[12px] sm:text-[13px] md:text-[14.5px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            <ImageDown className="w-4 h-4 shrink-0" />
            <span className="sm:hidden">Xuất ảnh</span>
            <span className="hidden sm:inline">Xuất ảnh lịch tuần</span>
          </button>
        </div>
      </div>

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
                  ? 'bg-white text-[#243b70] font-bold shadow-[0_1px_2px_rgba(15,23,42,0.08)]'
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
              ? 'bg-white text-[#243b70] font-bold shadow-[0_1px_2px_rgba(15,23,42,0.08)]'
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
            className={`w-full text-left border-collapse ${
              isFullMonth
                ? 'min-w-[1480px] md:min-w-[2650px]'
                : 'table-fixed md:table-auto md:min-w-[980px]'
            }`}
          >
            <thead>
              <tr className="border-b border-[#e2e8f0] bg-[#fcfdff]">
                <th
                  className={`py-2 md:py-3.5 pl-2 md:pl-5 pr-1 md:pr-3 text-[9.5px] md:text-[13px] font-bold uppercase tracking-[0.03em] text-[#64748b] align-middle sticky left-0 z-20 bg-[#fcfdff] shadow-[1px_0_0_#e2e8f0] ${
                    isFullMonth
                      ? 'w-[104px] min-w-[104px] md:w-[225px] md:min-w-[225px]'
                      : 'w-[100px] sm:w-[132px] md:w-[240px] md:min-w-[205px] md:shadow-none'
                  }`}
                >
                  <span className="md:hidden">NHÂN VIÊN</span>
                  <span className="hidden md:inline">NHÂN VIÊN</span>
                </th>
                {visibleDays.map((day) => {
                  const stat = dailyCounts[day.key] || { s: 0, c: 0 };
                  const shortWd = SHORT_WEEKDAY_MAP[day.weekdayLabel] || day.weekdayLabel;
                  const dayNum = day.key.split('-')[0];
                  return (
                    <th
                      key={day.key}
                      className={`py-1.5 md:py-3 px-0.5 md:px-1.5 text-center align-middle ${
                        day.isWeekend ? 'bg-[#fefce8]/70' : ''
                      } ${isFullMonth ? 'w-[44px] min-w-[44px] md:w-[70px] md:min-w-[66px]' : ''}`}
                    >
                      <div className="text-[11px] md:text-[14.5px] font-extrabold text-[#0f172a] tabular-nums leading-tight">
                        <span className="md:hidden">{dayNum}</span>
                        <span className="hidden md:inline">{day.key}</span>
                      </div>
                      <div className="text-[9.5px] md:text-[13px] font-semibold md:font-medium text-[#64748b] mt-0.5 whitespace-nowrap leading-none">
                        <span className="md:hidden">{shortWd}</span>
                        <span className="hidden md:inline">{day.weekdayLabel}</span>
                      </div>
                      <div className="text-[8.5px] md:text-[12.5px] font-medium text-[#64748b] mt-0.5 md:mt-1 tabular-nums whitespace-nowrap leading-none">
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
                filteredStaff.map((member) => (
                  <tr
                    key={member.id}
                    className="hover:bg-[#f8fafc]/60 transition-colors"
                  >
                    <td
                      className={`py-1.5 md:py-3.5 pl-2 md:pl-5 pr-1 md:pr-3 align-middle sticky left-0 z-10 bg-white shadow-[1px_0_0_#eef2f6] ${
                        isFullMonth ? '' : 'md:shadow-none'
                      }`}
                    >
                      {canEditShifts ? (
                        <button
                          type="button"
                          onClick={() => openEditStaffModal(member)}
                          title={`Bấm để sửa ${member.name}`}
                          className="text-left w-full cursor-pointer md:cursor-default md:pointer-events-none"
                        >
                          <div className="text-[10.5px] sm:text-[12px] md:text-[15px] font-bold text-[#0f172a] leading-[1.2] whitespace-normal break-words">
                            {member.name}
                          </div>
                          <div className="hidden md:block text-[13px] font-medium text-[#64748b] tabular-nums mt-0.5">
                            {member.code}
                          </div>
                        </button>
                      ) : (
                        <>
                          <div className="text-[10.5px] sm:text-[12px] md:text-[15px] font-bold text-[#0f172a] leading-[1.2] whitespace-normal break-words">
                            {member.name}
                          </div>
                          <div className="hidden md:block text-[13px] font-medium text-[#64748b] tabular-nums mt-0.5">
                            {member.code}
                          </div>
                        </>
                      )}
                    </td>

                    {visibleDays.map((day) => {
                      const cellKey = `${member.id}__${day.key}`;
                      const code = store.shifts[cellKey] || '';
                      const regCode = store.registrations[cellKey] || '';
                      return (
                        <td
                          key={day.key}
                          className={`py-1.5 md:py-2.5 ${
                            isFullMonth ? 'px-0.5 md:px-1' : 'px-[2px] sm:px-1 md:px-1.5'
                          } text-center align-middle ${
                            day.isWeekend ? 'bg-[#fefce8]/45' : ''
                          }`}
                        >
                          <div className="flex flex-col items-center justify-center">
                            <button
                              type="button"
                              disabled={!canEditShifts}
                              onClick={() => handleCycleShift(member.id, day.key)}
                              title={`${member.name} · ${day.key} (${day.weekdayLabel})${
                                regCode ? ` · ĐK: ${regCode}` : ''
                              }${isScheduleLocked && isAdmin ? ' · Đã lưu (bấm Sửa ca để chỉnh)' : ''}`}
                              className={`w-full ${
                                isFullMonth
                                  ? 'h-[28px] md:h-[38px] px-0.5 md:px-1.5'
                                  : 'h-[30px] sm:h-[34px] md:h-[40px] px-0.5 sm:px-1.5 md:px-2.5'
                              } rounded-[6px] md:rounded-[9px] border text-[10px] sm:text-[11.5px] md:text-[14px] font-extrabold transition-all flex items-center justify-center leading-none ${
                                canEditShifts
                                  ? 'active:scale-[0.95] cursor-pointer'
                                  : 'cursor-default opacity-95'
                              } ${getShiftCellStyle(
                                code
                              )}`}
                            >
                              {code || '—'}
                            </button>
                            {regCode && (
                              <span className="mt-0.5 md:mt-1 text-[8px] md:text-[12px] font-bold text-[#243b70] leading-none whitespace-nowrap">
                                <span className="md:hidden">ĐK:{regCode}</span>
                                <span className="hidden md:inline">ĐK: {regCode}</span>
                              </span>
                            )}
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
                          className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#243b70] hover:bg-[#eff6ff] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Bottom Summary Card: Danh sách nhân viên theo ca */}
      <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="px-3.5 sm:px-5 py-2.5 sm:py-3.5 border-b border-[#eef2f6] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#243b70] shrink-0" />
            <h2 className="text-[13px] sm:text-[13.5px] md:text-[15.5px] font-bold text-[#0f172a]">
              Danh sách nhân viên theo ca
            </h2>
          </div>
          <span className="text-[11px] sm:text-[12px] md:text-[14px] font-medium text-[#64748b]">
            Theo tuần đang chọn
          </span>
        </div>

        <div className="overflow-x-auto">
          <table
            className={`w-full text-left border-collapse ${
              isFullMonth
                ? 'min-w-[1550px] md:min-w-[3450px]'
                : 'table-fixed md:table-auto md:min-w-[1040px]'
            }`}
          >
            <thead>
              <tr className="border-b border-[#eef2f6] bg-[#fcfdff]">
                <th
                  className={`py-1.5 md:py-3 pl-1.5 md:pl-5 pr-1 md:pr-3 text-[9.5px] md:text-[13px] font-bold uppercase tracking-[0.04em] text-[#64748b] text-center md:text-left align-middle sticky left-0 z-20 bg-[#fcfdff] shadow-[1px_0_0_#e2e8f0] ${
                    isFullMonth
                      ? 'w-[36px] min-w-[36px] md:w-[160px] md:min-w-[160px]'
                      : 'w-[34px] min-w-[34px] md:w-[185px] md:min-w-[160px] md:shadow-none'
                  }`}
                >
                  <span className="md:hidden">CA</span>
                  <span className="hidden md:inline">CA LÀM VIỆC</span>
                </th>
                {visibleDays.map((day) => {
                  const shortWd = SHORT_WEEKDAY_MAP[day.weekdayLabel] || day.weekdayLabel;
                  const dayNum = day.key.split('-')[0] || day.key;
                  return (
                    <th
                      key={day.key}
                      className={`py-1.5 md:py-2.5 px-0.5 md:px-2 text-center align-middle ${
                        day.isWeekend ? 'bg-[#fefce8]/60' : ''
                      } ${isFullMonth ? 'w-[54px] min-w-[54px] md:w-[138px] md:min-w-[132px]' : ''}`}
                    >
                      <div className="text-[10.5px] md:text-[14px] font-extrabold text-[#0f172a] tabular-nums leading-tight">
                        <span className="md:hidden">{dayNum}</span>
                        <span className="hidden md:inline">{day.key}</span>
                      </div>
                      <div className="text-[9px] md:text-[12.5px] font-semibold md:font-medium text-[#64748b] whitespace-nowrap leading-none mt-0.5">
                        <span className="md:hidden">{shortWd}</span>
                        <span className="hidden md:inline">{day.weekdayLabel}</span>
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
                  return (
                    <td
                      key={day.key}
                      className={`py-1.5 md:py-3 px-[2px] md:px-1.5 align-top ${
                        day.isWeekend ? 'bg-[#fefce8]/45' : ''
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
                  return (
                    <td
                      key={day.key}
                      className={`py-1.5 md:py-3 px-[2px] md:px-1.5 align-top ${
                        day.isWeekend ? 'bg-[#fefce8]/45' : ''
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
                      className={`w-full h-[44px] rounded-xl border border-[#cbd5e1] px-3.5 text-[14px] md:text-[15px] font-semibold focus:border-[#243b70] focus:outline-none ${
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
                      className="w-full h-[44px] rounded-xl border border-[#cbd5e1] bg-white px-3.5 text-[14px] md:text-[15px] font-semibold text-[#0f172a] focus:border-[#243b70] focus:outline-none tabular-nums"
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

                    return (
                      <div
                        key={day.key}
                        className={`px-3.5 sm:px-4 py-2.5 sm:py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 transition-colors ${
                          isWeekend ? 'bg-[#fcfcfd]' : 'bg-white'
                        }`}
                      >
                        {/* Date & Weekday (never wraps) */}
                        <div className="flex items-center justify-between sm:justify-start gap-2.5 sm:w-[195px] shrink-0">
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`inline-flex items-center justify-center rounded-lg px-2.5 py-1 text-[13px] md:text-[14px] font-extrabold tabular-nums whitespace-nowrap ${
                                isWeekend
                                  ? 'bg-[#eff6ff] text-[#243b70]'
                                  : 'bg-[#f1f5f9] text-[#0f172a]'
                              }`}
                            >
                              {day.key}
                            </span>
                            <span
                              className={`text-[13.5px] md:text-[14.5px] font-bold whitespace-nowrap ${
                                isWeekend ? 'text-[#243b70]' : 'text-[#334155]'
                              }`}
                            >
                              {day.weekdayLabel}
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
                    className="min-h-[42px] px-5 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] disabled:opacity-60 text-white text-[13.5px] md:text-[14.5px] font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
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
                  className="w-full h-[42px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3.5 text-[13.5px] md:text-[15.5px] text-[#0f172a] focus:bg-white focus:border-[#243b70] focus:outline-none"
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
                  className="w-full h-[42px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3.5 text-[13.5px] md:text-[15.5px] uppercase text-[#0f172a] focus:bg-white focus:border-[#243b70] focus:outline-none"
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
                    className="min-h-[40px] rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] px-5 text-[13px] md:text-[15px] font-semibold text-white cursor-pointer"
                  >
                    {editingStaff ? 'Cập nhật' : 'Thêm nhân sự'}
                  </button>
                </div>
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
                <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#243b70] text-white shrink-0">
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
                  className="h-[38px] rounded-xl border border-[#cbd5e1] bg-white px-3 text-[13px] font-bold text-[#243b70] focus:border-[#243b70] focus:outline-none cursor-pointer"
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
                  <Loader2 className="w-7 h-7 animate-spin text-[#243b70]" />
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
                    className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#bfd0ee] bg-[#eff6ff] hover:bg-[#dbeafe] disabled:opacity-50 px-4 py-2 text-[13.5px] font-bold text-[#243b70] transition-colors cursor-pointer"
                  >
                    <Share2 className="w-4 h-4 shrink-0" />
                    <span>Chia sẻ ảnh</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isGeneratingImage || !exportResult}
                  onClick={handleDownloadScheduleImage}
                  className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] active:scale-[0.98] disabled:opacity-50 px-5 py-2 text-[13.5px] font-bold text-white shadow-xs transition-all cursor-pointer"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>Tải ảnh PNG</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
