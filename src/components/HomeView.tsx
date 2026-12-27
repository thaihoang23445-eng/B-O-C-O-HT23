import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BellRing,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Loader2,
  Moon,
  Pencil,
  Plus,
  Repeat,
  Sun,
  Trash2,
  Trophy,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type { AppModule, OrderRecord } from '../types/order';
import type { AuthUser } from '../types/auth';
import {
  getTodayVNCalendarInfo,
  parseBirthdayDay,
  type BirthdayCustomer,
} from '../data/customerCareData';
import type { HT23ReportData } from '../services/reportApi';
import {
  loadWorkScheduleStore,
  type ShiftCode,
  type WorkScheduleStore,
} from '../data/workScheduleData';
import { getTodayVN } from '../services/sheetsApi';
import {
  addDaysToIso,
  addStoreReminder,
  deleteStoreReminder,
  formatIsoDateVN,
  getVNNowParts,
  isReminderCompletedForDate,
  isReminderVisibleToUser,
  postponeStoreReminder,
  REPEAT_TYPE_LABELS,
  toggleStoreReminderDone,
  updateStoreReminder,
  type ReminderPriority,
  type StoreReminderItem,
} from '../services/remindersApi';
import { formatCloudSyncError } from '../firebase';
import { GoldPriceBoard } from './GoldPriceBoard';

interface HomeViewProps {
  orders: OrderRecord[];
  birthdayCustomers: BirthdayCustomer[];
  reportData: HT23ReportData;
  scheduleStore: WorkScheduleStore;
  scheduleYear: number;
  scheduleMonth: number;
  bonusTotalReward: number;
  goldRefreshSignal: number;
  reminders: StoreReminderItem[];
  staffOptions: Array<{ code: string; name: string }>;
  onRemindersUpdated: (items: StoreReminderItem[]) => void;
  currentUser: AuthUser;
  isAdmin: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onSelectModule: (module: AppModule) => void;
  onPrefetchModule?: (module: AppModule) => void;
}

const WEEKDAY_VN = [
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
];

function formatCompactMoneyVN(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  if (Math.abs(safe) >= 1_000_000_000) {
    const billions = safe / 1_000_000_000;
    return `${billions.toLocaleString('vi-VN', {
      minimumFractionDigits: billions >= 100 ? 0 : 1,
      maximumFractionDigits: 2,
    })} tỷ`;
  }
  if (Math.abs(safe) >= 1_000_000) {
    const millions = safe / 1_000_000;
    return `${millions.toLocaleString('vi-VN', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    })} triệu`;
  }
  return `${Math.round(safe).toLocaleString('vi-VN')} đ`;
}

function formatShortMillionsVN(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  if (Math.abs(safe) >= 1_000_000_000) {
    const b = safe / 1_000_000_000;
    return `${b.toLocaleString('vi-VN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} tỷ`;
  }
  if (Math.abs(safe) >= 1_000_000) {
    const m = safe / 1_000_000;
    return `${m.toLocaleString('vi-VN', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })} tr`;
  }
  if (safe === 0) return '0 đ';
  return `${Math.round(safe).toLocaleString('vi-VN')} đ`;
}

function formatPctVN(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${safe.toLocaleString('vi-VN', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;
}

function formatReminderTimeVN(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} · ${hh}:${mi}`;
}

function getTodayVNMeta() {
  const iso = getTodayVN(); // YYYY-MM-DD
  const [yStr, mStr, dStr] = iso.split('-');
  const year = Number(yStr) || 2026;
  const month = Number(mStr) || 12;
  const day = Number(dStr) || 1;
  const dt = new Date(Date.UTC(year, month - 1, day));
  const weekday = WEEKDAY_VN[dt.getUTCDay()] || '';
  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  return {
    iso,
    year,
    month,
    dayKey: `${dd}-${mm}`,
    displayDate: `${weekday}, ${dd}/${mm}/${year}`,
    shortDate: `${dd}/${mm}/${year}`,
  };
}

const PRIORITY_META: Record<
  ReminderPriority,
  { label: string; dotClass: string; badgeClass: string; order: number }
> = {
  urgent: {
    label: 'Gấp',
    dotClass: 'bg-[#ef4444]',
    badgeClass: 'bg-[#fef2f2] text-[#dc2626] border-[#fecaca]',
    order: 0,
  },
  important: {
    label: 'Quan trọng',
    dotClass: 'bg-[#f59e0b]',
    badgeClass: 'bg-[#fffbeb] text-[#b45309] border-[#fde68a]',
    order: 1,
  },
  normal: {
    label: 'Thường',
    dotClass: 'bg-[#2563eb]',
    badgeClass: 'bg-[#eff6ff] text-[#2563eb] border-[#bfdbfe]',
    order: 2,
  },
};

export const HomeView: React.FC<HomeViewProps> = ({
  orders,
  birthdayCustomers,
  reportData,
  scheduleStore,
  scheduleYear,
  scheduleMonth,
  bonusTotalReward,
  goldRefreshSignal,
  reminders,
  staffOptions,
  onRemindersUpdated,
  currentUser,
  isAdmin,
  onNotify,
  onSelectModule,
  onPrefetchModule,
}) => {
  const [isAddingReminder, setIsAddingReminder] = useState(false);
  const [newReminderText, setNewReminderText] = useState('');
  const [newReminderPriority, setNewReminderPriority] = useState<ReminderPriority>('normal');
  const [isSavingReminder, setIsSavingReminder] = useState(false);
  const [busyReminderId, setBusyReminderId] = useState<string | null>(null);
  const [editingReminderId, setEditingReminderId] = useState<string | null>(null);
  const [editingReminderText, setEditingReminderText] = useState('');
  const [editingReminderPriority, setEditingReminderPriority] = useState<ReminderPriority>('normal');
  const [postponeReminderId, setPostponeReminderId] = useState<string | null>(null);
  const [postponeDateValue, setPostponeDateValue] = useState<string>(() =>
    addDaysToIso(getVNNowParts().todayIso, 1)
  );

  const unreturnedOrders = useMemo(
    () => orders.filter((o) => !o.traHang),
    [orders]
  );

  const unreturnedCount = unreturnedOrders.length;

  const unreturnedOrdersValue = useMemo(
    () => unreturnedOrders.reduce((sum, o) => sum + (Number(o.tongTien) || 0), 0),
    [unreturnedOrders]
  );

  const todayCustomerInfo = useMemo(() => getTodayVNCalendarInfo(), []);

  const todayBirthdayCustomers = useMemo(
    () =>
      birthdayCustomers.filter(
        (c) => parseBirthdayDay(c.ngaySinh) === todayCustomerInfo.day
      ),
    [birthdayCustomers, todayCustomerInfo.day]
  );

  const uncaredTodayCustomersCount = useMemo(
    () => todayBirthdayCustomers.filter((c) => !c.daChamSoc).length,
    [todayBirthdayCustomers]
  );

  const caredTodayCustomersCount = useMemo(
    () => Math.max(0, todayBirthdayCustomers.length - uncaredTodayCustomersCount),
    [todayBirthdayCustomers.length, uncaredTodayCustomersCount]
  );

  const achievementPct = useMemo(() => {
    if (!reportData.storeMonthTarget || reportData.storeMonthTarget <= 0) return 0;
    return (reportData.storeActual / reportData.storeMonthTarget) * 100;
  }, [reportData.storeActual, reportData.storeMonthTarget]);

  const rankedStaff = useMemo(() => {
    const list = reportData.staff || [];
    const fallbackPerStaffTarget =
      list.length > 0 && reportData.storeMonthTarget > 0
        ? reportData.storeMonthTarget / list.length
        : 0;
    const enriched = list.map((s) => {
      const target = s.monthTarget > 0 ? s.monthTarget : fallbackPerStaffTarget;
      const pct =
        s.monthPct > 0
          ? s.monthPct
          : target > 0
            ? (s.monthActual / target) * 100
            : 0;
      return {
        name: s.name,
        shortName: s.shortName || s.name,
        actual: s.monthActual,
        target,
        pct,
        todayActual: s.todayActual,
        todayTarget: s.todayTarget,
      };
    });
    return enriched.sort((a, b) => b.actual - a.actual || b.pct - a.pct);
  }, [reportData.staff, reportData.storeMonthTarget]);

  const maxStaffActual = useMemo(() => {
    const maxVal = rankedStaff.reduce((acc, s) => Math.max(acc, s.actual), 0);
    return maxVal > 0 ? maxVal : 1;
  }, [rankedStaff]);

  const todayMeta = useMemo(() => getTodayVNMeta(), []);

  const todayRoster = useMemo(() => {
    const effectiveStore =
      scheduleYear === todayMeta.year && scheduleMonth === todayMeta.month
        ? scheduleStore
        : loadWorkScheduleStore(todayMeta.year, todayMeta.month, scheduleStore.staff);

    const morning: Array<{ id: string; name: string; code: ShiftCode }> = [];
    const afternoon: Array<{ id: string; name: string; code: ShiftCode }> = [];
    const offList: Array<{ id: string; name: string; code: ShiftCode }> = [];
    const unassigned: Array<{ id: string; name: string }> = [];

    for (const member of effectiveStore.staff) {
      const cellKey = `${member.id}__${todayMeta.dayKey}`;
      const shift = (effectiveStore.shifts[cellKey] || '') as ShiftCode;
      if (shift === 'S' || shift === 'HC2') {
        morning.push({ id: member.id, name: member.name, code: shift });
      } else if (shift === 'C') {
        afternoon.push({ id: member.id, name: member.name, code: shift });
      } else if (shift === 'FULL') {
        morning.push({ id: member.id, name: member.name, code: 'FULL' });
        afternoon.push({ id: member.id, name: member.name, code: 'FULL' });
      } else if (shift === 'OFF' || shift === 'P') {
        offList.push({ id: member.id, name: member.name, code: shift });
      } else {
        unassigned.push({ id: member.id, name: member.name });
      }
    }

    const workingUnique = new Set([
      ...morning.map((m) => m.id),
      ...afternoon.map((m) => m.id),
    ]).size;

    return {
      totalStaff: effectiveStore.staff.length,
      workingCount: workingUnique,
      morning,
      afternoon,
      offList,
      unassigned,
    };
  }, [scheduleStore, scheduleYear, scheduleMonth, todayMeta]);

  const todayIsoVN = todayMeta.iso;

  const staffNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const st of staffOptions) {
      map.set(st.code.toUpperCase(), st.name);
    }
    return map;
  }, [staffOptions]);

  const visibleReminders = useMemo(
    () => reminders.filter((r) => isReminderVisibleToUser(r, currentUser)),
    [reminders, currentUser]
  );

  const sortedReminders = useMemo(() => {
    return [...visibleReminders].sort((a, b) => {
      const aDone = isReminderCompletedForDate(a, todayIsoVN);
      const bDone = isReminderCompletedForDate(b, todayIsoVN);
      if (aDone !== bDone) return aDone ? 1 : -1;
      const pDiff = PRIORITY_META[a.priority].order - PRIORITY_META[b.priority].order;
      if (pDiff !== 0) return pDiff;
      return Date.parse(b.createdAtIso) - Date.parse(a.createdAtIso);
    });
  }, [visibleReminders, todayIsoVN]);

  const activeRemindersCount = useMemo(
    () => visibleReminders.filter((r) => !isReminderCompletedForDate(r, todayIsoVN)).length,
    [visibleReminders, todayIsoVN]
  );

  const handleCreateReminder = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!isAdmin) return;
    const trimmed = newReminderText.trim();
    if (!trimmed || isSavingReminder) return;
    setIsSavingReminder(true);
    try {
      const next = await addStoreReminder(trimmed, newReminderPriority, {
        code: currentUser.code,
        name: currentUser.name,
      });
      onRemindersUpdated(next);
      setNewReminderText('');
      setNewReminderPriority('normal');
      setIsAddingReminder(false);
      onNotify('success', 'Đã thêm nhắc nhở mới và bật thông báo theo ca.');
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể lưu nhắc nhở.'));
    } finally {
      setIsSavingReminder(false);
    }
  };

  const handleToggleDone = async (id: string) => {
    if (busyReminderId) return;
    setBusyReminderId(id);
    try {
      const next = await toggleStoreReminderDone(id, {
        code: currentUser.code,
        name: currentUser.name,
      });
      onRemindersUpdated(next);
      setPostponeReminderId((prev) => (prev === id ? null : prev));
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể cập nhật trạng thái nhắc nhở.'));
    } finally {
      setBusyReminderId(null);
    }
  };

  const handlePostponeReminder = async (id: string, nextDate: string) => {
    if (busyReminderId || !nextDate) return;
    setBusyReminderId(id);
    try {
      const next = await postponeStoreReminder(id, nextDate, {
        code: currentUser.code,
        name: currentUser.name,
      });
      onRemindersUpdated(next);
      setPostponeReminderId(null);
      onNotify('success', `Đã hẹn ngày hoàn thành mới sang ${formatIsoDateVN(nextDate)}.`);
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể hẹn lại ngày hoàn thành.'));
    } finally {
      setBusyReminderId(null);
    }
  };

  const handleSaveEditReminder = async (id: string) => {
    if (!isAdmin) return;
    const trimmed = editingReminderText.trim();
    if (!trimmed || busyReminderId) return;
    setBusyReminderId(id);
    try {
      const next = await updateStoreReminder(id, trimmed, editingReminderPriority, {
        code: currentUser.code,
        name: currentUser.name,
      });
      onRemindersUpdated(next);
      setEditingReminderId(null);
      onNotify('success', 'Đã cập nhật nhắc nhở.');
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể sửa nhắc nhở.'));
    } finally {
      setBusyReminderId(null);
    }
  };

  const handleDeleteReminder = async (id: string) => {
    if (!isAdmin || busyReminderId) return;
    setBusyReminderId(id);
    try {
      const next = await deleteStoreReminder(id, {
        code: currentUser.code,
        name: currentUser.name,
      });
      onRemindersUpdated(next);
      onNotify('success', 'Đã xóa nhắc nhở.');
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể xóa nhắc nhở.'));
    } finally {
      setBusyReminderId(null);
    }
  };

  const kpiCards: Array<{
    id: Exclude<AppModule, 'home'>;
    label: string;
    value: string;
    trend: string;
    mobileTrend?: string;
    gradientClass: string;
  }> = [
    {
      id: 'summary',
      label: 'Doanh số tháng',
      value: formatCompactMoneyVN(reportData.storeActual),
      trend: `${achievementPct.toLocaleString('vi-VN', {
        maximumFractionDigits: 1,
      })}% mục tiêu`,
      gradientClass:
        'bg-gradient-to-br from-[#2563eb] via-[#2f71f5] to-[#4185fa] shadow-[0_6px_16px_rgba(37,99,235,0.20)]',
    },
    {
      id: 'orders',
      label: 'Tổng giá trị hàng đặt',
      value: formatCompactMoneyVN(unreturnedOrdersValue),
      trend: `${unreturnedCount} đơn chưa trả`,
      gradientClass:
        'bg-gradient-to-br from-[#0ea75b] via-[#13b96b] to-[#1ed07d] shadow-[0_6px_16px_rgba(16,185,129,0.20)]',
    },
    {
      id: 'bonus',
      label: 'Tổng thưởng tạm tính',
      value: formatCompactMoneyVN(bonusTotalReward),
      trend: 'Báo cáo thưởng',
      gradientClass:
        'bg-gradient-to-br from-[#f58a07] via-[#f99b1c] to-[#fb9f3a] shadow-[0_6px_16px_rgba(245,158,11,0.20)]',
    },
    {
      id: 'customer_care',
      label: 'Tổng khách hàng chưa chăm sóc',
      value: `${uncaredTodayCustomersCount.toLocaleString('vi-VN')} khách`,
      trend: `Hôm nay · Đã CS ${caredTodayCustomersCount}/${todayBirthdayCustomers.length}`,
      mobileTrend: `Hôm nay ${caredTodayCustomersCount}/${todayBirthdayCustomers.length}`,
      gradientClass:
        'bg-gradient-to-br from-[#7b5cf8] via-[#8d6ef9] to-[#a37efb] shadow-[0_6px_16px_rgba(124,92,248,0.20)]',
    },
  ];

  const getRankBarGradient = (index: number, pct: number) => {
    if (pct >= 100) return 'from-[#10b981] to-[#059669]';
    if (index === 0) return 'from-[#f59e0b] to-[#f97316]';
    if (index === 1) return 'from-[#2563eb] to-[#3b82f6]';
    if (index === 2) return 'from-[#6366f1] to-[#818cf8]';
    return 'from-[#64748b] to-[#94a3b8]';
  };

  return (
    <div className="w-full flex-1 flex flex-col px-2.5 sm:px-4 py-2 sm:py-3.5 gap-2.5 sm:gap-3.5">
      {/* Section Title Row */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <h1 className="text-[15px] sm:text-[18px] font-bold tracking-[-0.02em] text-[#0f172a]">
          Tổng quan
        </h1>
        <p className="text-[11px] sm:text-[12.5px] font-medium text-[#64748b] leading-snug">
          <span className="hidden sm:inline">HUY THANH · HT23 · 102 Quang Trung · {todayMeta.displayDate}</span>
          <span className="sm:hidden">HT23 · {todayMeta.displayDate}</span>
        </p>
      </div>

      {/* 4 Vibrant Gradient KPI Cards (compact 2x2 on mobile to minimize scrolling, zero text clipping) */}
      <section aria-label="Chỉ số tổng quan nhanh" className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 items-stretch">
        {kpiCards.map((card) => (
          <button
            key={card.id}
            type="button"
            onClick={() => onSelectModule(card.id)}
            onMouseEnter={() => onPrefetchModule?.(card.id)}
            onPointerDown={() => onPrefetchModule?.(card.id)}
            className={`group h-full rounded-xl sm:rounded-2xl p-2.5 sm:p-4 text-left text-white transition-all duration-150 hover:-translate-y-0.5 hover:brightness-[1.03] active:scale-[0.99] cursor-pointer flex flex-col justify-between min-h-[72px] sm:min-h-[96px] ${card.gradientClass}`}
          >
            <span className="text-[11px] sm:text-[12.5px] font-medium text-white/95 leading-[1.3] break-words">
              {card.label}
            </span>

            <div className="mt-1.5 sm:mt-2 flex items-baseline justify-between gap-x-1.5 gap-y-1 flex-wrap">
              <span className="text-[15.5px] sm:text-[21px] xl:text-[24px] font-extrabold tracking-[-0.02em] leading-none tabular-nums">
                {card.value}
              </span>
              <span className="inline-flex items-center gap-0.5 text-[10px] sm:text-[11.5px] font-semibold text-white/90 leading-snug tabular-nums">
                <ArrowUpRight className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                {card.mobileTrend ? (
                  <>
                    <span className="sm:hidden">{card.mobileTrend}</span>
                    <span className="hidden sm:inline">{card.trend}</span>
                  </>
                ) : (
                  <span>{card.trend}</span>
                )}
              </span>
            </div>
          </button>
        ))}
      </section>

      {/* 2-Column Equal-Width, Equal-Height Executive Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 sm:gap-3.5 items-stretch">
        {/* LEFT COLUMN (50%): Staff Sales Leaderboard & Target Completion */}
        <section
          aria-label="Bảng xếp hạng doanh số nhân viên và tiến độ target"
          className="bg-white rounded-xl sm:rounded-2xl border border-[#e5ebf3] shadow-[0_1px_4px_rgba(15,23,42,0.04)] overflow-hidden flex flex-col h-full"
        >
          {/* Card Header */}
          <div className="px-3 sm:px-5 py-2 sm:py-3 border-b border-[#eef2f7] flex items-start sm:items-center justify-between gap-2 shrink-0">
            <div className="flex items-start sm:items-center gap-2 sm:gap-2.5 min-w-0">
              <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-[#fff7ed] text-[#ea580c] inline-flex items-center justify-center shrink-0">
                <Trophy className="w-3.5 h-3.5 sm:w-4 sm:h-4" strokeWidth={2.2} />
              </span>
              <div className="min-w-0">
                <h2 className="text-[13px] sm:text-[14.5px] font-bold text-[#0f172a] leading-snug">
                  Xếp hạng doanh số &amp; Target nhân viên
                </h2>
                <p className="mt-0.5 text-[10.5px] sm:text-[11.5px] text-[#64748b] leading-snug tabular-nums">
                  Đạt {formatPctVN(achievementPct)} · {formatShortMillionsVN(reportData.storeActual)} / {formatShortMillionsVN(reportData.storeMonthTarget)}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onSelectModule('summary')}
              onMouseEnter={() => onPrefetchModule?.('summary')}
              onPointerDown={() => onPrefetchModule?.('summary')}
              className="mt-0.5 sm:mt-0 inline-flex items-center gap-0.5 text-[11px] sm:text-[11.5px] font-semibold text-[#2563eb] hover:text-[#1d4ed8] hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Chi tiết</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Store-wide Target Progress Strip */}
          <div className="px-3 sm:px-5 py-1.5 sm:py-2.5 bg-[#fafcff] border-b border-[#eef2f7] shrink-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[11px] sm:text-[11.5px] tabular-nums">
              <span className="font-semibold text-[#334155]">
                Tiến độ mục tiêu tháng
              </span>
              <span className="font-bold text-[#0f172a]">
                {formatPctVN(achievementPct)}
                <span className="font-normal text-[#64748b] ml-1.5">
                  · Hôm nay: {formatShortMillionsVN(reportData.storeTodayTarget)}
                </span>
              </span>
            </div>
            <div className="mt-1 sm:mt-1.5 h-1.5 sm:h-2 w-full rounded-full bg-[#e6edf7] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#2563eb] via-[#3b82f6] to-[#10b981] transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(0, achievementPct))}%` }}
              />
            </div>
          </div>

          {/* Ranked Horizontal Bar Leaderboard (compact rows on mobile) */}
          <div className="flex-1 flex flex-col justify-between divide-y divide-[#f1f5f9]">
            {rankedStaff.length === 0 ? (
              <div className="px-4 py-6 sm:py-10 text-center text-[12.5px] text-[#64748b]">
                Chưa có dữ liệu doanh số nhân viên tháng này.
              </div>
            ) : (
              rankedStaff.map((staff, idx) => {
                const rank = idx + 1;
                const barWidthPct = Math.max(
                  staff.actual > 0 ? 6 : 0,
                  Math.min(100, (staff.actual / maxStaffActual) * 100)
                );
                const targetPctClamped = Math.min(100, Math.max(0, staff.pct));
                const rankTextClass =
                  rank === 1
                    ? 'text-[#d97706] font-extrabold'
                    : rank === 2
                      ? 'text-[#2563eb] font-extrabold'
                      : rank === 3
                        ? 'text-[#7c3aed] font-extrabold'
                        : 'text-[#64748b] font-bold';

                return (
                  <div
                    key={staff.name}
                    className="flex-1 flex flex-col justify-center px-3 sm:px-5 py-1.5 sm:py-2.5 hover:bg-[#f8fafc]/80 transition-colors"
                  >
                    <div className="flex items-start sm:items-center justify-between gap-2">
                      <div className="flex items-baseline gap-1.5 sm:gap-2 min-w-0 flex-wrap">
                        <span
                          className={`w-4 sm:w-5 text-[11.5px] sm:text-[12.5px] tabular-nums shrink-0 ${rankTextClass}`}
                        >
                          #{rank}
                        </span>
                        <span className="text-[12px] sm:text-[13px] font-bold text-[#0f172a] leading-snug break-words">
                          {staff.name}
                        </span>
                        <span className="hidden sm:inline text-[11px] text-[#64748b] tabular-nums whitespace-nowrap">
                          · Mục tiêu {formatShortMillionsVN(staff.target)}
                        </span>
                      </div>

                      <div className="flex items-baseline gap-1.5 sm:gap-2 shrink-0 tabular-nums">
                        <span className="text-[12px] sm:text-[13.5px] font-extrabold text-[#0f172a]">
                          {formatShortMillionsVN(staff.actual)}
                        </span>
                        <span
                          className={`text-[11px] sm:text-[11.5px] font-bold min-w-[40px] sm:min-w-[44px] text-right ${
                            staff.pct >= 100
                              ? 'text-[#059669]'
                              : staff.pct >= 70
                                ? 'text-[#2563eb]'
                                : 'text-[#d97706]'
                          }`}
                        >
                          {formatPctVN(staff.pct)}
                        </span>
                      </div>
                    </div>

                    {/* Progress Visualization (ultra-compact on mobile) */}
                    <div className="mt-1 sm:mt-1.5 pl-5.5 sm:pl-7 space-y-0.5 sm:space-y-1">
                      <div className="h-1.5 sm:h-2 w-full rounded-full bg-[#f1f5f9] overflow-hidden">
                        <div
                          className={`h-full rounded-full bg-gradient-to-r ${getRankBarGradient(
                            idx,
                            staff.pct
                          )} transition-all duration-500`}
                          style={{ width: `${barWidthPct}%` }}
                        />
                      </div>

                      <div className="hidden sm:flex items-center justify-between gap-2 text-[11px] text-[#64748b] tabular-nums">
                        <span>
                          Hoàn thành target:{' '}
                          <strong className="font-semibold text-[#334155]">
                            {formatPctVN(targetPctClamped)}
                            {staff.pct > 100 ? ` (vượt ${formatPctVN(staff.pct - 100)})` : ''}
                          </strong>
                        </span>
                        <span className="whitespace-nowrap">
                          Hôm nay:{' '}
                          <strong
                            className={`font-semibold ${
                              staff.todayActual > 0 ? 'text-[#0f172a]' : 'text-[#94a3b8]'
                            }`}
                          >
                            {staff.todayActual > 0
                              ? formatShortMillionsVN(staff.todayActual)
                              : '0 đ'}
                          </strong>
                          <span className="text-[#94a3b8]">
                            {' '}
                            / {formatShortMillionsVN(staff.todayTarget)}
                          </span>
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* RIGHT COLUMN (50%): Today's Work Schedule Roster + Compact Gold Price Board */}
        <div className="flex flex-col gap-2.5 sm:gap-3.5 min-w-0 h-full">
          {/* Today's Duty Roster (Ca Sáng & Ca Chiều ALWAYS side-by-side in 1 row!) */}
          <section
            aria-label="Lịch làm việc hôm nay"
            className="bg-white rounded-xl sm:rounded-2xl border border-[#e5ebf3] shadow-[0_1px_4px_rgba(15,23,42,0.04)] overflow-hidden shrink-0"
          >
            <div className="px-3 sm:px-5 py-2 sm:py-3 border-b border-[#eef2f7] flex items-start sm:items-center justify-between gap-2">
              <div className="flex items-start sm:items-center gap-2 sm:gap-2.5 min-w-0">
                <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-[#eff6ff] text-[#2563eb] inline-flex items-center justify-center shrink-0">
                  <CalendarClock className="w-3.5 h-3.5 sm:w-4 sm:h-4" strokeWidth={2.2} />
                </span>
                <div className="min-w-0">
                  <h2 className="text-[13px] sm:text-[14.5px] font-bold text-[#0f172a] leading-snug">
                    Lịch làm việc hôm nay
                  </h2>
                  <p className="mt-0.5 text-[10.5px] sm:text-[11.5px] text-[#64748b] leading-snug tabular-nums">
                    {todayMeta.displayDate} · {todayRoster.workingCount}/{todayRoster.totalStaff} đi làm
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onSelectModule('schedule')}
                onMouseEnter={() => onPrefetchModule?.('schedule')}
                onPointerDown={() => onPrefetchModule?.('schedule')}
                className="mt-0.5 sm:mt-0 inline-flex items-center gap-0.5 text-[11px] sm:text-[11.5px] font-semibold text-[#2563eb] hover:text-[#1d4ed8] hover:underline cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>Xem lịch</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 2-Column Morning & Afternoon Duty Split on ALL screen widths (zero name clipping) */}
            <div className="grid grid-cols-2 divide-x divide-[#eef2f7]">
              {/* Ca Sáng */}
              <div className="px-2 sm:px-5 py-2 sm:py-3 min-w-0">
                <div className="flex items-center justify-between gap-1 pb-1.5 sm:pb-2 border-b border-[#f1f5f9]">
                  <div className="flex items-center gap-1 sm:gap-1.5 text-[11.5px] sm:text-[12px] font-bold text-[#d97706] whitespace-nowrap">
                    <Sun className="w-3.5 h-3.5 shrink-0" />
                    <span>Ca Sáng</span>
                  </div>
                  <span className="text-[10.5px] sm:text-[11px] font-semibold text-[#64748b] tabular-nums shrink-0 whitespace-nowrap">
                    {todayRoster.morning.length} NV
                  </span>
                </div>

                {todayRoster.morning.length === 0 ? (
                  <p className="mt-2 text-[11px] sm:text-[12px] text-[#94a3b8]">Chưa có nhân sự</p>
                ) : (
                  <ul className="mt-1.5 sm:mt-2 space-y-1 sm:space-y-1.5">
                    {todayRoster.morning.map((item) => (
                      <li
                        key={`m-${item.id}`}
                        className="flex items-start justify-between gap-1 text-[11px] sm:text-[12.5px]"
                      >
                        <span className="flex items-start gap-1.5 sm:gap-2 min-w-0">
                          <span className="mt-[5px] sm:mt-[6px] w-1.5 h-1.5 rounded-full bg-[#f59e0b] shrink-0" />
                          <span className="font-semibold text-[#0f172a] leading-[1.3] break-words">
                            {item.name}
                          </span>
                        </span>
                        {item.code !== 'S' && (
                          <span className="mt-[1px] text-[9.5px] sm:text-[10.5px] font-bold text-[#059669] uppercase shrink-0">
                            {item.code === 'FULL' ? 'Full' : item.code}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Ca Chiều */}
              <div className="px-2 sm:px-5 py-2 sm:py-3 min-w-0">
                <div className="flex items-center justify-between gap-1 pb-1.5 sm:pb-2 border-b border-[#f1f5f9]">
                  <div className="flex items-center gap-1 sm:gap-1.5 text-[11.5px] sm:text-[12px] font-bold text-[#2563eb] whitespace-nowrap">
                    <Moon className="w-3.5 h-3.5 shrink-0" />
                    <span>Ca Chiều</span>
                  </div>
                  <span className="text-[10.5px] sm:text-[11px] font-semibold text-[#64748b] tabular-nums shrink-0 whitespace-nowrap">
                    {todayRoster.afternoon.length} NV
                  </span>
                </div>

                {todayRoster.afternoon.length === 0 ? (
                  <p className="mt-2 text-[11px] sm:text-[12px] text-[#94a3b8]">Chưa có nhân sự</p>
                ) : (
                  <ul className="mt-1.5 sm:mt-2 space-y-1 sm:space-y-1.5">
                    {todayRoster.afternoon.map((item) => (
                      <li
                        key={`a-${item.id}`}
                        className="flex items-start justify-between gap-1 text-[11px] sm:text-[12.5px]"
                      >
                        <span className="flex items-start gap-1.5 sm:gap-2 min-w-0">
                          <span className="mt-[5px] sm:mt-[6px] w-1.5 h-1.5 rounded-full bg-[#3b82f6] shrink-0" />
                          <span className="font-semibold text-[#0f172a] leading-[1.3] break-words">
                            {item.name}
                          </span>
                        </span>
                        {item.code === 'FULL' && (
                          <span className="mt-[1px] text-[9.5px] sm:text-[10.5px] font-bold text-[#059669] uppercase shrink-0">
                            Full
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* Quiet Footer Line for Off / Leave / Unassigned Staff */}
            {(todayRoster.offList.length > 0 || todayRoster.unassigned.length > 0) && (
              <div className="px-3 sm:px-5 py-1.5 sm:py-2 bg-[#f8fafc] border-t border-[#eef2f7] text-[11px] sm:text-[11.5px] text-[#64748b] flex flex-wrap items-center gap-x-3 gap-y-0.5">
                {todayRoster.offList.length > 0 && (
                  <span>
                    Nghỉ:{' '}
                    <strong className="font-semibold text-[#475569]">
                      {todayRoster.offList
                        .map((o) => (o.code === 'P' ? `${o.name} (Phép)` : o.name))
                        .join(' · ')}
                    </strong>
                  </span>
                )}
                {todayRoster.unassigned.length > 0 && (
                  <span>
                    Chưa xếp ca:{' '}
                    <span className="text-[#475569]">
                      {todayRoster.unassigned.map((u) => u.name).join(' · ')}
                    </span>
                  </span>
                )}
              </div>
            )}
          </section>

          {/* Compact Gold Price Board stretched cleanly to match Left column bottom edge */}
          <GoldPriceBoard refreshSignal={goldRefreshSignal} compact className="flex-1" />
        </div>
      </div>

      {/* BOTTOM SECTION: Store Reminders Board (Admin can add / edit / check / delete) */}
      <section
        aria-label="Nhắc nhở cửa hàng"
        className="bg-white rounded-xl sm:rounded-2xl border border-[#e5ebf3] shadow-[0_1px_4px_rgba(15,23,42,0.04)] overflow-hidden"
      >
        <div className="px-3 sm:px-5 py-2 sm:py-3 border-b border-[#eef2f7] flex items-start sm:items-center justify-between gap-2">
          <div className="flex items-start sm:items-center gap-2 sm:gap-2.5 min-w-0">
            <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-[#eff6ff] text-[#2563eb] inline-flex items-center justify-center shrink-0">
              <BellRing className="w-3.5 h-3.5 sm:w-4 sm:h-4" strokeWidth={2.2} />
            </span>
            <div className="min-w-0">
              <h2 className="text-[13px] sm:text-[14.5px] font-bold text-[#0f172a] leading-snug">
                Nhắc nhở
              </h2>
              <p className="mt-0.5 text-[10.5px] sm:text-[11.5px] text-[#64748b] leading-snug tabular-nums">
                {visibleReminders.length === 0
                  ? 'Chưa có nhắc nhở nào dành cho bạn'
                  : `${activeRemindersCount} việc cần lưu ý · Đồng bộ với mục Nhắc nhở`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onSelectModule('reminders')}
              onMouseEnter={() => onPrefetchModule?.('reminders')}
              onPointerDown={() => onPrefetchModule?.('reminders')}
              className="inline-flex items-center gap-0.5 text-[11px] sm:text-[11.5px] font-semibold text-[#2563eb] hover:text-[#1d4ed8] hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Mở mục Nhắc nhở</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setIsAddingReminder((v) => !v);
                  setEditingReminderId(null);
                }}
                className="h-7.5 sm:h-8 px-2.5 sm:px-3 inline-flex items-center justify-center gap-1 rounded-lg sm:rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[11.5px] sm:text-[12px] font-bold shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isAddingReminder ? (
                  <>
                    <X className="w-3.5 h-3.5 shrink-0" />
                    <span>Đóng</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">Thêm nhanh</span>
                    <span className="sm:hidden">Thêm</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Admin Inline Add Reminder Composer */}
        {isAdmin && isAddingReminder && (
          <form
            onSubmit={(e) => void handleCreateReminder(e)}
            className="px-3 sm:px-5 py-2.5 sm:py-3 bg-[#f8fbff] border-b border-[#e5ebf3] flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
          >
            <input
              type="text"
              value={newReminderText}
              onChange={(e) => setNewReminderText(e.target.value)}
              placeholder="Nhập nội dung nhắc nhở (vd: Kiểm tra đơn khách hẹn lấy chiều nay)..."
              maxLength={400}
              autoFocus
              className="flex-1 min-w-0 h-8.5 sm:h-9 rounded-xl border border-[#bfdbfe] bg-white px-3 text-[12.5px] sm:text-[13px] text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/20"
            />
            <div className="flex items-center justify-between sm:justify-end gap-1.5 shrink-0">
              <div className="inline-flex items-center rounded-xl bg-white border border-[#dce4ef] p-0.5">
                {(['normal', 'important', 'urgent'] as ReminderPriority[]).map((p) => {
                  const active = newReminderPriority === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setNewReminderPriority(p)}
                      className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? p === 'urgent'
                            ? 'bg-[#ef4444] text-white'
                            : p === 'important'
                              ? 'bg-[#f59e0b] text-white'
                              : 'bg-[#2563eb] text-white'
                          : 'text-[#64748b] hover:text-[#0f172a]'
                      }`}
                    >
                      {PRIORITY_META[p].label}
                    </button>
                  );
                })}
              </div>

              <button
                type="submit"
                disabled={isSavingReminder || !newReminderText.trim()}
                className="h-8.5 sm:h-9 px-3.5 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isSavingReminder ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>Lưu</span>
              </button>
            </div>
          </form>
        )}

        {/* Reminders List */}
        {sortedReminders.length === 0 ? (
          <div className="px-4 py-4 sm:py-5 text-center text-[12px] sm:text-[12.5px] text-[#64748b]">
            {isAdmin
              ? 'Chưa có nhắc nhở nào. Nhấn "Thêm nhắc nhở" để ghi chú công việc cần lưu ý cho toàn cửa hàng.'
              : 'Hiện chưa có nhắc nhở nào từ quản lý cửa hàng.'}
          </div>
        ) : (
          <ul className="divide-y divide-[#f1f5f9]">
            {sortedReminders.map((item) => {
              const pMeta = PRIORITY_META[item.priority];
              const isBusy = busyReminderId === item.id;
              const isEditing = editingReminderId === item.id;
              const completed = isReminderCompletedForDate(item, todayIsoVN);
              const isOverdue = Boolean(!completed && item.dueDate && item.dueDate < todayIsoVN);
              const isPostponeOpen = postponeReminderId === item.id;
              const assigneeNames =
                item.assigneeType === 'staff'
                  ? item.assigneeCodes.map((c) => staffNameByCode.get(c.toUpperCase()) || c)
                  : [];

              return (
                <li
                  key={item.id}
                  className={`px-3 sm:px-5 py-2 sm:py-2.5 transition-colors ${
                    completed ? 'bg-[#fafcff]/80' : 'hover:bg-[#f8fafc]/80'
                  }`}
                >
                  <div className="flex items-start sm:items-center justify-between gap-2">
                    {isEditing ? (
                      <div className="flex-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5">
                        <input
                          type="text"
                          value={editingReminderText}
                          onChange={(e) => setEditingReminderText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              void handleSaveEditReminder(item.id);
                            } else if (e.key === 'Escape') {
                              setEditingReminderId(null);
                            }
                          }}
                          maxLength={400}
                          autoFocus
                          className="flex-1 min-w-0 h-8 rounded-lg border border-[#93c5fd] bg-white px-2.5 text-[12.5px] text-[#0f172a] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/20"
                        />
                        <div className="flex items-center gap-1 shrink-0">
                          {(['normal', 'important', 'urgent'] as ReminderPriority[]).map((p) => (
                            <button
                              key={p}
                              type="button"
                              onClick={() => setEditingReminderPriority(p)}
                              className={`h-7 px-2 rounded-lg text-[10.5px] font-bold border cursor-pointer ${
                                editingReminderPriority === p
                                  ? PRIORITY_META[p].badgeClass
                                  : 'border-[#e2e8f0] bg-white text-[#64748b]'
                              }`}
                            >
                              {PRIORITY_META[p].label}
                            </button>
                          ))}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSaveEditReminder(item.id)}
                            aria-label="Lưu sửa"
                            className="h-7 w-7 inline-flex items-center justify-center rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingReminderId(null)}
                            aria-label="Hủy sửa"
                            className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-[#dce4ef] bg-white text-[#64748b] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-start gap-2 sm:gap-2.5 min-w-0 flex-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleDone(item.id)}
                            title={completed ? 'Đánh dấu chưa xong' : 'Đánh dấu đã xong'}
                            aria-label={completed ? 'Đánh dấu chưa xong' : 'Đánh dấu đã xong'}
                            className="mt-0.5 text-[#64748b] hover:text-[#2563eb] transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                          >
                            {completed ? (
                              <CheckCircle2 className="w-4 h-4 text-[#0ea75b]" />
                            ) : (
                              <Circle className="w-4 h-4 text-[#cbd5e1] hover:text-[#2563eb]" />
                            )}
                          </button>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {item.priority !== 'normal' && !completed && (
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded-md border text-[10px] font-bold leading-none shrink-0 ${pMeta.badgeClass}`}
                                >
                                  {pMeta.label}
                                </span>
                              )}
                              <span
                                className={`text-[12.5px] sm:text-[13px] leading-snug break-words ${
                                  completed
                                    ? 'line-through text-[#94a3b8] font-medium'
                                    : 'text-[#0f172a] font-semibold'
                                }`}
                              >
                                {item.content}
                              </span>
                            </div>
                            <div className="mt-1 flex items-center gap-1.5 flex-wrap text-[10.5px] text-[#64748b] tabular-nums">
                              <span className="inline-flex items-center gap-0.5">
                                <Repeat className="w-2.5 h-2.5" />
                                <span>{REPEAT_TYPE_LABELS[item.repeatType]}</span>
                              </span>
                              {item.dueDate && (
                                <span
                                  className={`inline-flex items-center gap-0.5 font-semibold ${
                                    isOverdue ? 'text-[#dc2626]' : 'text-[#475569]'
                                  }`}
                                >
                                  <span>·</span>
                                  <Calendar className="w-2.5 h-2.5" />
                                  <span>Hạn {formatIsoDateVN(item.dueDate)}</span>
                                </span>
                              )}
                              <span>·</span>
                              {item.assigneeType === 'staff' ? (
                                <span className="inline-flex items-center gap-0.5 font-semibold text-[#9d174d]">
                                  <UserCheck className="w-2.5 h-2.5" />
                                  <span>{assigneeNames.join(', ')}</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-0.5 font-semibold text-[#3730a3]">
                                  <Users className="w-2.5 h-2.5" />
                                  <span>Toàn cửa hàng</span>
                                </span>
                              )}
                              <span className="text-[#94a3b8]">
                                · {item.createdByName} ({formatReminderTimeVN(item.createdAtIso)})
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {!completed && item.repeatType === 'once' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                if (isPostponeOpen) {
                                  setPostponeReminderId(null);
                                } else {
                                  const base =
                                    item.dueDate && item.dueDate > todayIsoVN
                                      ? item.dueDate
                                      : todayIsoVN;
                                  setPostponeDateValue(addDaysToIso(base, 1));
                                  setPostponeReminderId(item.id);
                                }
                              }}
                              title="Hẹn ngày hoàn thành"
                              className={`h-7 px-2 inline-flex items-center gap-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                                isPostponeOpen
                                  ? 'border-[#2563eb] bg-[#eff6ff] text-[#2563eb]'
                                  : 'border-[#e5ebf3] bg-white hover:bg-[#eff6ff] hover:text-[#2563eb] text-[#475569]'
                              }`}
                            >
                              <CalendarClock className="w-3 h-3 shrink-0" />
                              <span className="hidden sm:inline">Hẹn ngày</span>
                            </button>
                          )}

                          {isAdmin && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setEditingReminderId(item.id);
                                  setEditingReminderText(item.content);
                                  setEditingReminderPriority(item.priority);
                                }}
                                title="Sửa nhắc nhở"
                                aria-label="Sửa nhắc nhở"
                                className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-[#e5ebf3] bg-white hover:bg-[#eff6ff] hover:text-[#2563eb] text-[#64748b] transition-colors cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteReminder(item.id)}
                                title="Xóa nhắc nhở"
                                aria-label="Xóa nhắc nhở"
                                className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[#be123c] transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Quick Inline Postpone Bar on Home */}
                  {!completed && item.repeatType === 'once' && isPostponeOpen && (
                    <div className="mt-2 ml-6 p-2 rounded-xl bg-[#f8fbff] border border-[#bfdbfe] flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1 flex-wrap">
                        {[
                          { label: 'Ngày mai', days: 1 },
                          { label: '+2 ngày', days: 2 },
                          { label: 'Tuần sau', days: 7 },
                        ].map((opt) => {
                          const target = addDaysToIso(todayIsoVN, opt.days);
                          return (
                            <button
                              key={opt.days}
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handlePostponeReminder(item.id, target)}
                              className="px-2 py-1 rounded-lg bg-white border border-[#cbd5e1] hover:border-[#2563eb] hover:text-[#2563eb] text-[11px] font-bold text-[#334155] cursor-pointer"
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex items-center gap-1">
                        <input
                          type="date"
                          min={todayIsoVN}
                          value={postponeDateValue}
                          onChange={(e) => setPostponeDateValue(e.target.value)}
                          className="h-7 rounded-lg border border-[#cbd5e1] bg-white px-2 text-[11.5px] font-semibold text-[#0f172a]"
                        />
                        <button
                          type="button"
                          disabled={isBusy || !postponeDateValue}
                          onClick={() => void handlePostponeReminder(item.id, postponeDateValue)}
                          className="h-7 px-2.5 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[11px] font-bold cursor-pointer"
                        >
                          Lưu
                        </button>
                        <button
                          type="button"
                          onClick={() => setPostponeReminderId(null)}
                          className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-[#dce4ef] bg-white text-[#64748b] cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};
