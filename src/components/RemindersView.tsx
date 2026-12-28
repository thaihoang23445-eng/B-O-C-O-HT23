import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CalendarClock,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  Users,
  X,
  Loader2,
} from 'lucide-react';
import type { AuthUser } from '../types/auth';
import type { WorkScheduleStore } from '../data/workScheduleData';
import {
  addDaysToIso,
  addStoreReminder,
  deleteStoreReminder,
  formatIsoDateVN,
  getEmployeeShiftWindowForToday,
  getFiredReminderSlotsForToday,
  getVNNowParts,
  isReminderCompletedForDate,
  isReminderScheduledForDate,
  isReminderVisibleToUser,
  postponeStoreReminder,
  readReminderDeviceNotifEnabled,
  REPEAT_TYPE_LABELS,
  toggleStoreReminderDone,
  updateStoreReminder,
  writeReminderDeviceNotifEnabled,
  type ReminderAssigneeType,
  type ReminderPriority,
  type ReminderRepeatType,
  type StoreReminderItem,
} from '../services/remindersApi';
import { formatCloudSyncError } from '../firebase';
import type { NotificationFocusRequest } from '../services/activityNotificationApi';

export interface ReminderStaffOption {
  code: string;
  name: string;
}

interface RemindersViewProps {
  reminders: StoreReminderItem[];
  currentUser: AuthUser;
  isAdmin: boolean;
  staffOptions: ReminderStaffOption[];
  scheduleStore: WorkScheduleStore;
  scheduleYear: number;
  scheduleMonth: number;
  onRemindersUpdated: (items: StoreReminderItem[]) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  focusRequest?: NotificationFocusRequest | null;
}

const PRIORITY_META: Record<
  ReminderPriority,
  { label: string; textClass: string; activeBtnClass: string; order: number }
> = {
  urgent: {
    label: 'Gấp',
    textClass: 'text-[#dc2626]',
    activeBtnClass: 'bg-[#dc2626] text-white border-[#dc2626]',
    order: 0,
  },
  important: {
    label: 'Quan trọng',
    textClass: 'text-[#b45309]',
    activeBtnClass: 'bg-[#d97706] text-white border-[#d97706]',
    order: 1,
  },
  normal: {
    label: 'Thường',
    textClass: 'text-[#2563eb]',
    activeBtnClass: 'bg-[#2563eb] text-white border-[#2563eb]',
    order: 2,
  },
};

function formatReminderTimestampVN(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${mi}`;
}

interface ReminderFormState {
  content: string;
  priority: ReminderPriority;
  repeatType: ReminderRepeatType;
  dueDate: string;
  notifyEnabled: boolean;
  assigneeType: ReminderAssigneeType;
  assigneeCodes: string[];
}

function buildDefaultFormState(todayIso: string): ReminderFormState {
  return {
    content: '',
    priority: 'normal',
    repeatType: 'once',
    dueDate: todayIso,
    notifyEnabled: true,
    assigneeType: 'all',
    assigneeCodes: [],
  };
}

export const RemindersView: React.FC<RemindersViewProps> = ({
  reminders,
  currentUser,
  isAdmin,
  staffOptions,
  scheduleStore,
  scheduleYear,
  scheduleMonth,
  onRemindersUpdated,
  onNotify,
  focusRequest,
}) => {
  const [clockTick, setClockTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setClockTick((n) => n + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const vnNow = useMemo(() => getVNNowParts(), [clockTick]);
  const todayIso = vnNow.todayIso;

  const shiftWindow = useMemo(
    () => getEmployeeShiftWindowForToday(currentUser, scheduleStore, scheduleYear, scheduleMonth),
    [currentUser, scheduleStore, scheduleYear, scheduleMonth, vnNow.minutesOfDay, todayIso]
  );

  // Device browser notification preference (for Staff — Admin is assigner and doesn't receive reminder alerts)
  const [deviceNotifPref, setDeviceNotifPref] = useState<boolean>(() =>
    readReminderDeviceNotifEnabled()
  );
  const [browserPermission, setBrowserPermission] = useState<NotificationPermission | 'unsupported'>(
    () =>
      typeof window !== 'undefined' && 'Notification' in window
        ? Notification.permission
        : 'unsupported'
  );

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'done'>('active');
  const [priorityFilter, setPriorityFilter] = useState<'all' | ReminderPriority>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'store' | 'personal'>('all');
  const [staffFilterCode, setStaffFilterCode] = useState<string>('ALL');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  useEffect(() => {
    if (!focusRequest || focusRequest.module !== 'reminders') return;
    setStatusFilter('all');
    setPriorityFilter('all');
    setScopeFilter('all');
    setStaffFilterCode('ALL');
    if (focusRequest.target.searchQuery) {
      setSearchQuery(focusRequest.target.searchQuery);
    }
  }, [focusRequest?.token]);

  // Admin Create / Edit Form
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formState, setFormState] = useState<ReminderFormState>(() =>
    buildDefaultFormState(todayIso)
  );
  const [isSavingForm, setIsSavingForm] = useState(false);

  // Per-item busy & postpone picker state
  const [busyId, setBusyId] = useState<string | null>(null);
  const [postponeTargetId, setPostponeTargetId] = useState<string | null>(null);
  const [postponeDateInput, setPostponeDateInput] = useState<string>(() =>
    addDaysToIso(todayIso, 1)
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const staffNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of staffOptions) {
      map.set(s.code.toUpperCase(), s.name);
    }
    return map;
  }, [staffOptions]);

  const visibleReminders = useMemo(
    () => reminders.filter((item) => isReminderVisibleToUser(item, currentUser)),
    [reminders, currentUser]
  );

  const activeExtraFiltersCount =
    (priorityFilter !== 'all' ? 1 : 0) +
    (scopeFilter !== 'all' ? 1 : 0) +
    (isAdmin && staffFilterCode !== 'ALL' ? 1 : 0);

  const stats = useMemo(() => {
    let active = 0;
    let done = 0;
    let dueTodayNotifying = 0;
    let urgentOrOverdue = 0;
    for (const item of visibleReminders) {
      const completed = isReminderCompletedForDate(item, todayIso);
      if (completed) {
        done += 1;
      } else {
        active += 1;
        if (item.notifyEnabled && isReminderScheduledForDate(item, todayIso)) {
          dueTodayNotifying += 1;
        }
        const overdue = Boolean(item.dueDate && item.dueDate < todayIso);
        if (item.priority === 'urgent' || overdue) {
          urgentOrOverdue += 1;
        }
      }
    }
    return { total: visibleReminders.length, active, done, dueTodayNotifying, urgentOrOverdue };
  }, [visibleReminders, todayIso]);

  const filteredReminders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleReminders
      .filter((item) => {
        const completed = isReminderCompletedForDate(item, todayIso);
        if (statusFilter === 'active' && completed) return false;
        if (statusFilter === 'done' && !completed) return false;
        if (priorityFilter !== 'all' && item.priority !== priorityFilter) return false;
        if (scopeFilter === 'store' && item.assigneeType !== 'all') return false;
        if (scopeFilter === 'personal' && item.assigneeType !== 'staff') return false;
        if (isAdmin && staffFilterCode !== 'ALL') {
          const codeUpper = staffFilterCode.toUpperCase();
          const appliesToStaff =
            item.assigneeType === 'all' ||
            item.assigneeCodes.some((c) => c.toUpperCase() === codeUpper);
          if (!appliesToStaff) return false;
        }
        if (q) {
          const assigneeNames = item.assigneeCodes
            .map((c) => `${c} ${staffNameByCode.get(c.toUpperCase()) || ''}`)
            .join(' ')
            .toLowerCase();
          const match =
            item.content.toLowerCase().includes(q) ||
            item.createdByName.toLowerCase().includes(q) ||
            assigneeNames.includes(q);
          if (!match) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aDone = isReminderCompletedForDate(a, todayIso);
        const bDone = isReminderCompletedForDate(b, todayIso);
        if (aDone !== bDone) return aDone ? 1 : -1;

        const aOverdue = Boolean(!aDone && a.dueDate && a.dueDate < todayIso);
        const bOverdue = Boolean(!bDone && b.dueDate && b.dueDate < todayIso);
        if (aOverdue !== bOverdue) return aOverdue ? -1 : 1;

        const pDiff = PRIORITY_META[a.priority].order - PRIORITY_META[b.priority].order;
        if (pDiff !== 0) return pDiff;

        if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
          return a.dueDate.localeCompare(b.dueDate);
        }
        return Date.parse(b.createdAtIso) - Date.parse(a.createdAtIso);
      });
  }, [
    visibleReminders,
    todayIso,
    statusFilter,
    priorityFilter,
    scopeFilter,
    isAdmin,
    staffFilterCode,
    searchQuery,
    staffNameByCode,
  ]);

  const handleToggleDeviceNotif = async () => {
    if (browserPermission === 'unsupported') {
      onNotify(
        'error',
        'Trình duyệt hiện tại không hỗ trợ thông báo thiết bị (vẫn báo trong app).'
      );
      return;
    }

    if (deviceNotifPref && browserPermission === 'granted') {
      writeReminderDeviceNotifEnabled(false);
      setDeviceNotifPref(false);
      onNotify(
        'success',
        'Đã tắt thông báo trình duyệt trên thiết bị này (vẫn hiện bảng nhắc trong app).'
      );
      return;
    }

    let perm = Notification.permission;
    if (perm === 'default') {
      perm = await Notification.requestPermission();
      setBrowserPermission(perm);
    }

    if (perm === 'granted') {
      writeReminderDeviceNotifEnabled(true);
      setDeviceNotifPref(true);
      onNotify('success', 'Đã bật thông báo nhắc nhở theo ca làm việc trên thiết bị này!');
    } else {
      onNotify(
        'error',
        'Quyền thông báo đang bị chặn trên trình duyệt. Hãy bật lại trong Cài đặt trang web.'
      );
    }
  };

  const openCreateForm = () => {
    if (!isAdmin) return;
    setEditingId(null);
    setFormState(buildDefaultFormState(todayIso));
    setFormOpen(true);
  };

  const openEditForm = (item: StoreReminderItem) => {
    if (!isAdmin) return;
    setEditingId(item.id);
    setFormState({
      content: item.content,
      priority: item.priority,
      repeatType: item.repeatType,
      dueDate: item.dueDate || todayIso,
      notifyEnabled: item.notifyEnabled,
      assigneeType: item.assigneeType,
      assigneeCodes: [...item.assigneeCodes],
    });
    setFormOpen(true);
  };

  const toggleStaffAssignee = (code: string) => {
    const upper = code.toUpperCase();
    setFormState((prev) => {
      const exists = prev.assigneeCodes.includes(upper);
      const nextCodes = exists
        ? prev.assigneeCodes.filter((c) => c !== upper)
        : [...prev.assigneeCodes, upper];
      return { ...prev, assigneeCodes: nextCodes };
    });
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || isSavingForm) return;
    const trimmed = formState.content.trim();
    if (!trimmed) {
      onNotify('error', 'Vui lòng nhập nội dung công việc nhắc nhở.');
      return;
    }
    if (formState.assigneeType === 'staff' && formState.assigneeCodes.length === 0) {
      onNotify('error', 'Vui lòng chọn ít nhất 1 nhân viên nhận nhắc nhở.');
      return;
    }

    setIsSavingForm(true);
    try {
      const payload = {
        content: trimmed,
        priority: formState.priority,
        repeatType: formState.repeatType,
        dueDate: formState.dueDate,
        notifyEnabled: formState.notifyEnabled,
        assigneeType: formState.assigneeType,
        assigneeCodes: formState.assigneeType === 'staff' ? formState.assigneeCodes : [],
      };
      const actor = { code: currentUser.code, name: currentUser.name };
      const next = editingId
        ? await updateStoreReminder(editingId, payload, actor)
        : await addStoreReminder(payload, actor);
      onRemindersUpdated(next);
      setFormOpen(false);
      setEditingId(null);
      setFormState(buildDefaultFormState(todayIso));
      onNotify(
        'success',
        editingId
          ? 'Đã cập nhật công việc nhắc nhở.'
          : 'Đã thêm nhắc nhở mới và bật thông báo tự động cho nhân viên trong ca.'
      );
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể lưu nhắc nhở.'));
    } finally {
      setIsSavingForm(false);
    }
  };

  const handleToggleDone = async (item: StoreReminderItem) => {
    if (busyId) return;
    setBusyId(item.id);
    try {
      const wasDone = isReminderCompletedForDate(item, todayIso);
      const next = await toggleStoreReminderDone(item.id, {
        code: currentUser.code,
        name: currentUser.name,
      });
      onRemindersUpdated(next);
      setPostponeTargetId((prev) => (prev === item.id ? null : prev));
      onNotify(
        'success',
        wasDone
          ? 'Đã mở lại công việc nhắc nhở.'
          : 'Đã hoàn thành công việc — thông báo nhắc nhở đã tắt.'
      );
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể cập nhật trạng thái hoàn thành.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleNotifyEnabled = async (item: StoreReminderItem) => {
    if (!isAdmin || busyId) return;
    setBusyId(item.id);
    try {
      const next = await updateStoreReminder(
        item.id,
        {
          content: item.content,
          priority: item.priority,
          repeatType: item.repeatType,
          dueDate: item.dueDate,
          notifyEnabled: !item.notifyEnabled,
          assigneeType: item.assigneeType,
          assigneeCodes: item.assigneeCodes,
        },
        { code: currentUser.code, name: currentUser.name }
      );
      onRemindersUpdated(next);
      onNotify(
        'success',
        !item.notifyEnabled
          ? 'Đã bật thông báo cho công việc này.'
          : 'Đã tắt thông báo cho công việc này.'
      );
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể thay đổi trạng thái thông báo.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmPostpone = async (item: StoreReminderItem, nextDate: string) => {
    if (busyId || !nextDate) return;
    setBusyId(item.id);
    try {
      const next = await postponeStoreReminder(item.id, nextDate, {
        code: currentUser.code,
        name: currentUser.name,
      });
      onRemindersUpdated(next);
      setPostponeTargetId(null);
      onNotify('success', `Đã hẹn ngày hoàn thành mới sang ${formatIsoDateVN(nextDate)}.`);
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể hẹn lại ngày hoàn thành.'));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!isAdmin || busyId) return;
    setBusyId(id);
    try {
      const next = await deleteStoreReminder(id, {
        code: currentUser.code,
        name: currentUser.name,
      });
      onRemindersUpdated(next);
      setConfirmDeleteId(null);
      onNotify('success', 'Đã xóa công việc nhắc nhở.');
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể xóa nhắc nhở.'));
    } finally {
      setBusyId(null);
    }
  };

  const resetFilters = () => {
    setPriorityFilter('all');
    setScopeFilter('all');
    setStaffFilterCode('ALL');
    setSearchQuery('');
  };

  const deviceNotifActive = browserPermission === 'granted' && deviceNotifPref;

  return (
    <div className="space-y-2.5 sm:space-y-4">
      {/* Top Contextual Strip: Admin Assigner Bar vs Staff Shift Notification Card */}
      {isAdmin ? (
        <section className="bg-white rounded-2xl border border-[#e5ebf3] p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[14px] sm:text-[15px] font-bold text-[#0f172a] leading-snug">
              Giao việc &amp; quản lý nhắc nhở
            </h2>
          </div>
          <button
            type="button"
            onClick={openCreateForm}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] active:scale-[0.99] text-white text-[13.5px] sm:text-[12.5px] font-bold transition-transform cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Thêm công việc</span>
          </button>
        </section>
      ) : (
        <section className="bg-white rounded-2xl border border-[#e5ebf3] p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="min-w-0">
              <div className="flex items-baseline gap-2 flex-wrap">
                <h2 className="text-[14px] sm:text-[15px] font-bold text-[#0f172a] leading-snug">
                  {shiftWindow.shiftLabel}
                </h2>
                <span
                  className={`text-[12px] font-semibold tabular-nums ${
                    shiftWindow.isCurrentlyInShift
                      ? 'text-[#059669]'
                      : shiftWindow.isWorkingToday
                        ? 'text-[#b45309]'
                        : 'text-[#64748b]'
                  }`}
                >
                  {shiftWindow.isCurrentlyInShift
                    ? `Đang trong ca · ${shiftWindow.windowLabel}`
                    : shiftWindow.isWorkingToday
                      ? `Ngoài giờ ca · ${shiftWindow.windowLabel}`
                      : shiftWindow.windowLabel}
                </span>
              </div>
              <p className="mt-0.5 text-[12px] text-[#64748b] leading-snug">
                Nhắc 5 lần đều trong ca làm việc, tự tắt khi tích Hoàn thành.
              </p>
            </div>

            <button
              type="button"
              onClick={() => void handleToggleDeviceNotif()}
              className={`w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-3.5 inline-flex items-center justify-center gap-1.5 rounded-xl border text-[13px] sm:text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                deviceNotifActive
                  ? 'border-[#bbf7d0] bg-[#f0fdf4] text-[#15803d] hover:bg-[#dcfce7]'
                  : 'border-[#dce4ef] bg-[#f8fafc] text-[#334155] hover:bg-[#eff6ff] hover:text-[#2563eb]'
              }`}
            >
              {deviceNotifActive ? (
                <BellRing className="w-4 h-4 shrink-0" />
              ) : (
                <BellOff className="w-4 h-4 shrink-0 text-[#64748b]" />
              )}
              <span>{deviceNotifActive ? 'Thông báo máy: Đang bật' : 'Bật thông báo máy'}</span>
            </button>
          </div>

          {shiftWindow.slots.length > 0 && (
            <div className="pt-2 border-t border-[#f1f5f9]">
              <p className="text-[11px] font-semibold text-[#64748b] mb-1.5">
                5 mốc nhắc trong ca hôm nay
              </p>
              <div className="grid grid-cols-5 gap-1.5">
                {shiftWindow.slots.map((slot) => {
                  const passed = shiftWindow.nowMinutes >= slot.minutes;
                  return (
                    <div
                      key={slot.index}
                      className={`py-1.5 px-1 rounded-lg text-center tabular-nums border ${
                        passed
                          ? 'bg-[#eff6ff] border-[#bfdbfe] text-[#1d4ed8]'
                          : 'bg-[#f8fafc] border-[#e5ebf3] text-[#475569]'
                      }`}
                    >
                      <div className="text-[10px] font-medium opacity-75 leading-none">
                        Lần {slot.index + 1}
                      </div>
                      <div className="mt-1 text-[12px] sm:text-[12.5px] font-bold leading-none">
                        {slot.label}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Compact 4-Column Summary Metrics (Single clean row on mobile & desktop) */}
      <section className="grid grid-cols-4 gap-1.5 sm:gap-3">
        <button
          type="button"
          onClick={() => {
            setStatusFilter('active');
            setPriorityFilter('all');
          }}
          className={`bg-white rounded-xl sm:rounded-2xl border p-2.5 sm:p-3.5 text-left transition-colors cursor-pointer ${
            statusFilter === 'active' && priorityFilter === 'all'
              ? 'border-[#93c5fd] bg-[#fafcff]'
              : 'border-[#e5ebf3] hover:border-[#cbd5e1]'
          }`}
        >
          <p className="text-[10.5px] sm:text-[12px] font-semibold text-[#64748b] truncate">
            Chưa xong
          </p>
          <p className="mt-1 text-[19px] sm:text-[24px] font-extrabold text-[#0f172a] tabular-nums leading-none">
            {stats.active}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('active');
            setPriorityFilter('all');
          }}
          className="bg-white rounded-xl sm:rounded-2xl border border-[#e5ebf3] hover:border-[#cbd5e1] p-2.5 sm:p-3.5 text-left transition-colors cursor-pointer"
        >
          <p className="text-[10.5px] sm:text-[12px] font-semibold text-[#64748b] truncate">
            Nhắc nay
          </p>
          <p className="mt-1 text-[19px] sm:text-[24px] font-extrabold text-[#2563eb] tabular-nums leading-none">
            {stats.dueTodayNotifying}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('active');
            setPriorityFilter('urgent');
          }}
          className={`bg-white rounded-xl sm:rounded-2xl border p-2.5 sm:p-3.5 text-left transition-colors cursor-pointer ${
            priorityFilter === 'urgent'
              ? 'border-[#fca5a5] bg-[#fffbfb]'
              : 'border-[#e5ebf3] hover:border-[#cbd5e1]'
          }`}
        >
          <p className="text-[10.5px] sm:text-[12px] font-semibold text-[#64748b] truncate">
            Gấp / Trễ
          </p>
          <p className="mt-1 text-[19px] sm:text-[24px] font-extrabold text-[#dc2626] tabular-nums leading-none">
            {stats.urgentOrOverdue}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('done');
            setPriorityFilter('all');
          }}
          className={`bg-white rounded-xl sm:rounded-2xl border p-2.5 sm:p-3.5 text-left transition-colors cursor-pointer ${
            statusFilter === 'done'
              ? 'border-[#86efac] bg-[#f7fef9]'
              : 'border-[#e5ebf3] hover:border-[#cbd5e1]'
          }`}
        >
          <p className="text-[10.5px] sm:text-[12px] font-semibold text-[#64748b] truncate">
            Đã xong
          </p>
          <p className="mt-1 text-[19px] sm:text-[24px] font-extrabold text-[#059669] tabular-nums leading-none">
            {stats.done}
          </p>
        </button>
      </section>

      {/* Admin-Only Create / Edit Form: Bottom Sheet on Mobile, Clean Inline Card on Desktop */}
      {isAdmin && formOpen && (
        <div className="fixed inset-0 z-50 flex items-end md:static md:z-auto md:block">
          {/* Mobile backdrop */}
          <div
            className="md:hidden fixed inset-0 bg-[#0f172a]/45 backdrop-blur-[1px]"
            onClick={() => {
              setFormOpen(false);
              setEditingId(null);
            }}
          />

          <section
            role="dialog"
            aria-label={editingId ? 'Chỉnh sửa công việc nhắc nhở' : 'Tạo công việc nhắc nhở mới'}
            className="relative z-10 w-full max-h-[90dvh] md:max-h-none flex flex-col bg-white rounded-t-3xl md:rounded-2xl border border-[#bfdbfe] shadow-[0_-12px_36px_rgba(15,23,42,0.22)] md:shadow-[0_6px_20px_rgba(37,99,235,0.08)] overflow-hidden"
          >
            {/* Mobile Sheet Grab Handle */}
            <div className="md:hidden pt-2.5 pb-1 flex justify-center bg-[#eff6ff]">
              <span className="w-10 h-1 rounded-full bg-[#93c5fd]" />
            </div>

            <div className="px-4 py-3 bg-[#eff6ff] border-b border-[#dbeafe] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <BellRing className="w-4 h-4 text-[#2563eb] shrink-0" />
                <h3 className="text-[14.5px] font-extrabold text-[#0f172a] truncate">
                  {editingId ? 'Chỉnh sửa công việc' : 'Tạo công việc nhắc nhở'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setEditingId(null);
                }}
                aria-label="Đóng biểu mẫu"
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl text-[#64748b] hover:bg-white/80 hover:text-[#0f172a] cursor-pointer"
              >
                <X className="w-4.5 h-4.5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSubmitForm(e)}
              className="flex-1 flex flex-col min-h-0"
            >
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {/* Content */}
                <div>
                  <label className="block text-[12.5px] font-bold text-[#334155] mb-1.5">
                    Nội dung công việc <span className="text-[#dc2626]">*</span>
                  </label>
                  <textarea
                    rows={3}
                    maxLength={400}
                    value={formState.content}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, content: e.target.value }))
                    }
                    placeholder="VD: Kiểm tra quầy trưng bày nhẫn cưới & cập nhật đơn khách hẹn lấy..."
                    autoFocus
                    className="w-full rounded-xl border border-[#cbd5e1] bg-white px-3.5 py-2.5 text-[14px] sm:text-[13px] text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/20 focus:border-[#2563eb]"
                  />
                </div>

                {/* Priority */}
                <div>
                  <label className="block text-[12.5px] font-bold text-[#334155] mb-1.5">
                    Mức độ ưu tiên
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(['normal', 'important', 'urgent'] as ReminderPriority[]).map((p) => {
                      const active = formState.priority === p;
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setFormState((prev) => ({ ...prev, priority: p }))}
                          className={`min-h-[42px] sm:min-h-[38px] rounded-xl border text-[13px] sm:text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? PRIORITY_META[p].activeBtnClass
                              : 'border-[#dce4ef] bg-white text-[#475569] hover:bg-[#f8fafc]'
                          }`}
                        >
                          {PRIORITY_META[p].label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Repeat Type + Due Date */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12.5px] font-bold text-[#334155] mb-1.5">
                      Chế độ nhắc nhở
                    </label>
                    <select
                      value={formState.repeatType}
                      onChange={(e) =>
                        setFormState((prev) => ({
                          ...prev,
                          repeatType: e.target.value as ReminderRepeatType,
                        }))
                      }
                      className="w-full h-11 sm:h-9.5 rounded-xl border border-[#cbd5e1] bg-white px-3 text-[13.5px] sm:text-[12.5px] font-semibold text-[#0f172a] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/20 focus:border-[#2563eb]"
                    >
                      <option value="once">Báo 1 lần (có hẹn ngày)</option>
                      <option value="daily">Lặp hàng ngày</option>
                      <option value="weekly">Lặp hàng tuần</option>
                      <option value="monthly">Lặp hàng tháng</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[12.5px] font-bold text-[#334155] mb-1.5">
                      {formState.repeatType === 'once' ? 'Ngày đến hạn' : 'Ngày bắt đầu'}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="date"
                        value={formState.dueDate}
                        onChange={(e) =>
                          setFormState((prev) => ({ ...prev, dueDate: e.target.value }))
                        }
                        className="flex-1 min-w-0 h-11 sm:h-9.5 rounded-xl border border-[#cbd5e1] bg-white px-3 text-[13.5px] sm:text-[12.5px] font-semibold text-[#0f172a] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/20 focus:border-[#2563eb]"
                      />
                      <button
                        type="button"
                        onClick={() => setFormState((prev) => ({ ...prev, dueDate: todayIso }))}
                        className="h-11 sm:h-9.5 px-3 rounded-xl border border-[#dce4ef] bg-[#f8fafc] hover:bg-[#eff6ff] hover:text-[#2563eb] text-[12px] font-bold text-[#475569] cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Hôm nay
                      </button>
                    </div>
                  </div>
                </div>

                {/* Assignee Scope */}
                <div className="pt-2 border-t border-[#eef2f7] space-y-2.5">
                  <label className="block text-[12.5px] font-bold text-[#334155]">
                    Giao cho đối tượng
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#f1f5f9]">
                    <button
                      type="button"
                      onClick={() =>
                        setFormState((prev) => ({
                          ...prev,
                          assigneeType: 'all',
                          assigneeCodes: [],
                        }))
                      }
                      className={`min-h-[40px] sm:min-h-[36px] px-2.5 rounded-lg text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                        formState.assigneeType === 'all'
                          ? 'bg-white text-[#2563eb] shadow-xs'
                          : 'text-[#64748b] hover:text-[#0f172a]'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5 shrink-0" />
                      <span>Toàn cửa hàng</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setFormState((prev) => ({ ...prev, assigneeType: 'staff' }))
                      }
                      className={`min-h-[40px] sm:min-h-[36px] px-2.5 rounded-lg text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                        formState.assigneeType === 'staff'
                          ? 'bg-white text-[#2563eb] shadow-xs'
                          : 'text-[#64748b] hover:text-[#0f172a]'
                      }`}
                    >
                      <UserCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>Từng nhân viên</span>
                    </button>
                  </div>

                  {formState.assigneeType === 'all' ? (
                    <p className="text-[12px] text-[#64748b] leading-snug">
                      Tất cả nhân viên trong ca làm việc sẽ nhận cùng thông báo nhắc nhở.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[12px] text-[#64748b]">
                          Đã chọn{' '}
                          <strong className="text-[#0f172a]">
                            {formState.assigneeCodes.length}
                          </strong>{' '}
                          nhân viên:
                        </p>
                        {formState.assigneeCodes.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setFormState((prev) => ({ ...prev, assigneeCodes: [] }))
                            }
                            className="text-[12px] font-bold text-[#dc2626] hover:underline cursor-pointer"
                          >
                            Bỏ chọn tất cả
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5">
                        {staffOptions
                          .filter((st) => st.code.toUpperCase() !== 'ADMIN')
                          .map((st) => {
                            const codeUpper = st.code.toUpperCase();
                            const selected = formState.assigneeCodes.includes(codeUpper);
                            return (
                              <button
                                key={codeUpper}
                                type="button"
                                onClick={() => toggleStaffAssignee(codeUpper)}
                                className={`min-h-[40px] sm:min-h-[34px] px-2.5 py-1.5 rounded-xl border text-[12.5px] sm:text-[12px] font-semibold inline-flex items-center gap-1.5 text-left transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-[#2563eb] border-[#2563eb] text-white'
                                    : 'bg-white border-[#dce4ef] text-[#334155] hover:border-[#93c5fd]'
                                }`}
                              >
                                {selected ? (
                                  <Check className="w-3.5 h-3.5 shrink-0" />
                                ) : (
                                  <span className="w-3.5 h-3.5 rounded-full border border-[#cbd5e1] shrink-0" />
                                )}
                                <span className="truncate">{st.name}</span>
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Auto-Notify Toggle */}
                <label className="flex items-center gap-2.5 pt-2 border-t border-[#eef2f7] cursor-pointer select-none min-h-[40px]">
                  <input
                    type="checkbox"
                    checked={formState.notifyEnabled}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, notifyEnabled: e.target.checked }))
                    }
                    className="w-4.5 h-4.5 rounded accent-[#2563eb] cursor-pointer shrink-0"
                  />
                  <span className="text-[13px] font-bold text-[#0f172a] leading-snug">
                    Bật thông báo nhắc nhở (5 lần/ca làm việc của nhân viên)
                  </span>
                </label>
              </div>

              {/* Sticky Footer Actions (always reachable on mobile above safe area) */}
              <div className="px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))] md:pb-3 bg-[#fafcff] border-t border-[#e5ebf3] flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setFormOpen(false);
                    setEditingId(null);
                  }}
                  className="flex-1 md:flex-none min-h-[44px] md:min-h-[38px] px-4 rounded-xl border border-[#dce4ef] bg-white hover:bg-[#f8fafc] text-[13.5px] md:text-[12.5px] font-bold text-[#475569] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingForm || !formState.content.trim()}
                  className="flex-[2] md:flex-none min-h-[44px] md:min-h-[38px] px-5 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white text-[13.5px] md:text-[12.5px] font-bold cursor-pointer whitespace-nowrap"
                >
                  {isSavingForm ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4" />
                  )}
                  <span>{editingId ? 'Lưu thay đổi' : 'Thêm & Bật thông báo'}</span>
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* Search & Filter Toolbar (Mobile-streamlined with collapsible secondary filters) */}
      <section className="bg-white rounded-2xl border border-[#e5ebf3] p-3 sm:p-3.5 space-y-2.5">
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#94a3b8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm công việc hoặc nhân viên..."
              className="w-full h-10 sm:h-9 pl-9 pr-8 rounded-xl border border-[#dce4ef] bg-[#fafcff] text-[13.5px] sm:text-[12.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563eb]/20 focus:border-[#2563eb]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Xóa tìm kiếm"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 inline-flex items-center justify-center rounded-md text-[#94a3b8] hover:text-[#334155] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Mobile Filter Drawer Toggle */}
          <button
            type="button"
            onClick={() => setMobileFiltersOpen((v) => !v)}
            className={`md:hidden h-10 px-3 inline-flex items-center gap-1.5 rounded-xl border text-[12.5px] font-bold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
              mobileFiltersOpen || activeExtraFiltersCount > 0
                ? 'border-[#2563eb] bg-[#eff6ff] text-[#2563eb]'
                : 'border-[#dce4ef] bg-white text-[#475569]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span>Lọc</span>
            {activeExtraFiltersCount > 0 && (
              <span className="tabular-nums">({activeExtraFiltersCount})</span>
            )}
          </button>

          {/* Desktop Status Segmented Tabs */}
          <div className="hidden md:inline-flex items-center rounded-xl bg-[#f1f5f9] p-0.5 shrink-0">
            {(
              [
                { id: 'active', label: `Chưa xong (${stats.active})` },
                { id: 'done', label: `Đã xong (${stats.done})` },
                { id: 'all', label: `Tất cả (${stats.total})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  statusFilter === tab.id
                    ? 'bg-white text-[#2563eb] shadow-xs'
                    : 'text-[#64748b] hover:text-[#0f172a]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Mobile Full-Width 3-Segment Status Tabs */}
        <div className="md:hidden grid grid-cols-3 gap-1 rounded-xl bg-[#f1f5f9] p-1">
          {(
            [
              { id: 'active', label: `Chưa xong (${stats.active})` },
              { id: 'done', label: `Đã xong (${stats.done})` },
              { id: 'all', label: `Tất cả (${stats.total})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`min-h-[36px] px-1.5 rounded-lg text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap truncate ${
                statusFilter === tab.id
                  ? 'bg-white text-[#2563eb] shadow-xs'
                  : 'text-[#64748b]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Secondary Filters (always visible on md+, toggled on mobile) */}
        <div
          className={`${
            mobileFiltersOpen ? 'grid' : 'hidden md:flex'
          } grid-cols-2 md:flex-wrap items-center gap-2 pt-0.5`}
        >
          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as 'all' | ReminderPriority)}
            aria-label="Lọc mức độ ưu tiên"
            className="h-10 md:h-8.5 rounded-xl md:rounded-lg border border-[#dce4ef] bg-white px-2.5 text-[12.5px] md:text-[12px] font-semibold text-[#334155]"
          >
            <option value="all">Mọi mức ưu tiên</option>
            <option value="urgent">Gấp</option>
            <option value="important">Quan trọng</option>
            <option value="normal">Thường</option>
          </select>

          <select
            value={scopeFilter}
            onChange={(e) => setScopeFilter(e.target.value as 'all' | 'store' | 'personal')}
            aria-label="Lọc phạm vi giao việc"
            className="h-10 md:h-8.5 rounded-xl md:rounded-lg border border-[#dce4ef] bg-white px-2.5 text-[12.5px] md:text-[12px] font-semibold text-[#334155]"
          >
            <option value="all">Mọi phạm vi</option>
            <option value="store">Toàn cửa hàng</option>
            <option value="personal">Giao riêng NV</option>
          </select>

          {isAdmin && (
            <select
              value={staffFilterCode}
              onChange={(e) => setStaffFilterCode(e.target.value)}
              aria-label="Lọc theo nhân viên"
              className="col-span-2 md:col-span-1 h-10 md:h-8.5 rounded-xl md:rounded-lg border border-[#dce4ef] bg-white px-2.5 text-[12.5px] md:text-[12px] font-semibold text-[#334155]"
            >
              <option value="ALL">Tất cả nhân viên</option>
              {staffOptions
                .filter((st) => st.code.toUpperCase() !== 'ADMIN')
                .map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.name} ({st.code})
                  </option>
                ))}
            </select>
          )}

          {(activeExtraFiltersCount > 0 || searchQuery) && (
            <button
              type="button"
              onClick={resetFilters}
              className="col-span-2 md:col-span-1 h-9 md:h-8 px-2.5 text-[12px] font-bold text-[#2563eb] hover:underline cursor-pointer text-left md:text-center"
            >
              Đặt lại bộ lọc
            </button>
          )}
        </div>
      </section>

      {/* Reminders List */}
      <section className="bg-white rounded-2xl border border-[#e5ebf3] overflow-hidden">
        {filteredReminders.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[#f1f5f9] text-[#94a3b8] mx-auto flex items-center justify-center mb-3">
              <Bell className="w-5.5 h-5.5" />
            </div>
            <p className="text-[14px] font-bold text-[#334155]">
              Không có công việc nhắc nhở nào
            </p>
            <p className="mt-1 text-[12.5px] text-[#64748b]">
              {isAdmin
                ? 'Nhấn "Thêm công việc" để tạo nhắc nhở cho toàn cửa hàng hoặc từng nhân viên.'
                : 'Bạn không có nhắc nhở nào cần xử lý trong mục này.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[#eef2f7]">
            {filteredReminders.map((item) => {
              const completed = isReminderCompletedForDate(item, todayIso);
              const isOverdue = Boolean(!completed && item.dueDate && item.dueDate < todayIso);
              const isFutureDue = Boolean(!completed && item.dueDate && item.dueDate > todayIso);
              const scheduledToday = isReminderScheduledForDate(item, todayIso);
              const pMeta = PRIORITY_META[item.priority];
              const isBusy = busyId === item.id;
              const isPostponeOpen = postponeTargetId === item.id;
              const isConfirmDelete = confirmDeleteId === item.id;

              const firedTodayCount = !isAdmin
                ? getFiredReminderSlotsForToday(currentUser.code, item.id, todayIso).filter(
                    (k) => k !== 'new'
                  ).length
                : 0;

              const assigneeLabels =
                item.assigneeType === 'staff'
                  ? item.assigneeCodes.map(
                      (code) => staffNameByCode.get(code.toUpperCase()) || code
                    )
                  : [];

              const notifySummary = completed
                ? ''
                : !item.notifyEnabled
                  ? 'Tắt thông báo'
                  : isFutureDue
                    ? `Báo ngày ${formatIsoDateVN(item.dueDate).slice(0, 5)}`
                    : scheduledToday
                      ? isAdmin
                        ? 'Đang nhắc 5 lần/ca'
                        : `Nhắc trong ca (${Math.min(5, firedTodayCount)}/5)`
                      : 'Chờ chu kỳ lặp';

              const hasActions = (!completed && item.repeatType === 'once') || isAdmin;

              return (
                <li
                  key={item.id}
                  className={`p-3.5 sm:p-4 transition-colors ${
                    completed
                      ? 'bg-[#fafcff]/80'
                      : isOverdue
                        ? 'bg-[#fffbfb]'
                        : 'hover:bg-[#f8fafc]/70'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5 sm:gap-3">
                    {/* Left: Generous 44px Touch Checkbox + Task Content & Unboxed Metadata */}
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleDone(item)}
                        title={
                          completed
                            ? 'Bỏ tích hoàn thành'
                            : 'Tích hoàn thành (tắt thông báo công việc này)'
                        }
                        aria-label={completed ? 'Bỏ tích hoàn thành' : 'Đánh dấu hoàn thành'}
                        className="min-w-[44px] min-h-[44px] -ml-2.5 -mt-2.5 -mb-2 inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50 active:scale-95 transition-transform"
                      >
                        {isBusy ? (
                          <Loader2 className="w-5 h-5 animate-spin text-[#2563eb]" />
                        ) : completed ? (
                          <CheckCircle2 className="w-5.5 h-5.5 text-[#0ea75b]" />
                        ) : (
                          <Circle className="w-5.5 h-5.5 text-[#cbd5e1] hover:text-[#2563eb]" />
                        )}
                      </button>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        {/* Primary Content */}
                        <p
                          className={`text-[14.5px] sm:text-[14px] leading-[1.4] break-words ${
                            completed
                              ? 'line-through text-[#94a3b8] font-medium'
                              : 'text-[#0f172a] font-bold'
                          }`}
                        >
                          {!completed && item.priority !== 'normal' && (
                            <span className={`font-extrabold mr-1.5 ${pMeta.textClass}`}>
                              {pMeta.label} ·
                            </span>
                          )}
                          {item.content}
                        </p>

                        {/* Clean Unboxed Metadata Line (zero pill clutter) */}
                        <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-[12px] text-[#64748b] tabular-nums leading-snug">
                          <span className="font-medium text-[#475569]">
                            {REPEAT_TYPE_LABELS[item.repeatType]}
                          </span>

                          {item.dueDate && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  isOverdue
                                    ? 'font-bold text-[#dc2626]'
                                    : item.dueDate === todayIso && !completed
                                      ? 'font-semibold text-[#b45309]'
                                      : 'font-medium text-[#475569]'
                                }
                              >
                                Hạn {formatIsoDateVN(item.dueDate)}
                                {isOverdue ? ' (Quá hạn)' : item.dueDate === todayIso ? ' (Hôm nay)' : ''}
                              </span>
                            </>
                          )}

                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              item.assigneeType === 'staff'
                                ? 'font-semibold text-[#9d174d]'
                                : 'font-semibold text-[#3730a3]'
                            }
                          >
                            {item.assigneeType === 'all'
                              ? 'Toàn cửa hàng'
                              : `Giao: ${assigneeLabels.join(', ')}`}
                          </span>

                          {notifySummary && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  !item.notifyEnabled
                                    ? 'text-[#94a3b8]'
                                    : scheduledToday
                                      ? 'font-semibold text-[#2563eb]'
                                      : 'text-[#64748b]'
                                }
                              >
                                {notifySummary}
                              </span>
                            </>
                          )}

                          {item.postponedCount > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Hẹn lại {item.postponedCount} lần</span>
                            </>
                          )}
                        </div>

                        {/* Creator / Completion Sub-line */}
                        <p className="text-[11.5px] text-[#94a3b8] tabular-nums leading-snug">
                          {item.createdByName} · {formatReminderTimestampVN(item.createdAtIso)}
                          {completed && item.completedByName && (
                            <span className="text-[#059669] font-semibold">
                              {' '}
                              · Xong bởi {item.completedByName}
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    {/* Action Bar: Full-width thumb row on mobile, compact right-aligned on desktop */}
                    {hasActions && (
                      <div className="flex items-center justify-end sm:justify-end gap-1.5 pt-2 sm:pt-0 border-t border-[#f1f5f9] sm:border-t-0 shrink-0 flex-wrap">
                        {!completed && item.repeatType === 'once' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              if (isPostponeOpen) {
                                setPostponeTargetId(null);
                              } else {
                                const base =
                                  item.dueDate && item.dueDate > todayIso ? item.dueDate : todayIso;
                                setPostponeDateInput(addDaysToIso(base, 1));
                                setPostponeTargetId(item.id);
                              }
                            }}
                            className={`flex-1 sm:flex-none min-h-[38px] sm:min-h-[34px] px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border text-[12.5px] sm:text-[11.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                              isPostponeOpen
                                ? 'border-[#2563eb] bg-[#eff6ff] text-[#2563eb]'
                                : 'border-[#dce4ef] bg-white hover:bg-[#eff6ff] hover:text-[#2563eb] text-[#334155]'
                            }`}
                          >
                            <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                            <span>Hẹn ngày</span>
                          </button>
                        )}

                        {isAdmin && (
                          <>
                            {!completed && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleNotifyEnabled(item)}
                                title={
                                  item.notifyEnabled
                                    ? 'Tắt thông báo công việc này'
                                    : 'Bật thông báo công việc này'
                                }
                                aria-label={item.notifyEnabled ? 'Tắt thông báo' : 'Bật thông báo'}
                                className={`min-h-[38px] sm:min-h-[34px] px-2.5 sm:px-0 sm:w-8.5 inline-flex items-center justify-center gap-1 rounded-xl border text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                                  item.notifyEnabled
                                    ? 'border-[#bfdbfe] bg-[#eff6ff] text-[#2563eb] hover:bg-[#dbeafe]'
                                    : 'border-[#e2e8f0] bg-white text-[#64748b] hover:text-[#334155]'
                                }`}
                              >
                                {item.notifyEnabled ? (
                                  <BellRing className="w-3.5 h-3.5 shrink-0" />
                                ) : (
                                  <BellOff className="w-3.5 h-3.5 shrink-0" />
                                )}
                                <span className="sm:hidden">
                                  {item.notifyEnabled ? 'Đang báo' : 'Tắt báo'}
                                </span>
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openEditForm(item)}
                              title="Sửa công việc"
                              aria-label="Sửa công việc"
                              className="min-h-[38px] sm:min-h-[34px] px-2.5 sm:px-0 sm:w-8.5 inline-flex items-center justify-center gap-1 rounded-xl border border-[#e5ebf3] bg-white hover:bg-[#eff6ff] hover:text-[#2563eb] text-[#475569] text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Pencil className="w-3.5 h-3.5 shrink-0" />
                              <span className="sm:hidden">Sửa</span>
                            </button>

                            {isConfirmDelete ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDelete(item.id)}
                                  className="min-h-[38px] sm:min-h-[34px] px-3 rounded-xl bg-[#dc2626] hover:bg-[#b91c1c] text-white text-[12px] font-bold cursor-pointer whitespace-nowrap"
                                >
                                  Xác nhận xóa
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="min-h-[38px] sm:min-h-[34px] px-2.5 rounded-xl border border-[#e2e8f0] bg-white text-[#64748b] text-[12px] font-semibold cursor-pointer whitespace-nowrap"
                                >
                                  Hủy
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteId(item.id)}
                                title="Xóa công việc"
                                aria-label="Xóa công việc"
                                className="min-h-[38px] sm:min-h-[34px] px-2.5 sm:px-0 sm:w-8.5 inline-flex items-center justify-center gap-1 rounded-xl border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[#be123c] text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                <span className="sm:hidden">Xóa</span>
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Full-width Mobile-Friendly Inline Postpone Panel */}
                  {!completed && item.repeatType === 'once' && isPostponeOpen && (
                    <div className="mt-3 p-3 rounded-xl bg-[#f8fbff] border border-[#bfdbfe] space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[12.5px] font-bold text-[#1e3a8a] flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>Hẹn ngày hoàn thành mới</span>
                        </p>
                        <button
                          type="button"
                          onClick={() => setPostponeTargetId(null)}
                          aria-label="Đóng hẹn ngày"
                          className="w-7 h-7 inline-flex items-center justify-center rounded-lg text-[#64748b] hover:bg-white cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-1.5">
                        {[
                          { label: 'Ngày mai', days: 1 },
                          { label: '+2 ngày', days: 2 },
                          { label: '+3 ngày', days: 3 },
                          { label: 'Tuần sau', days: 7 },
                        ].map((preset) => {
                          const targetIso = addDaysToIso(todayIso, preset.days);
                          return (
                            <button
                              key={preset.days}
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleConfirmPostpone(item, targetIso)}
                              className="min-h-[38px] sm:min-h-[32px] px-2.5 rounded-xl bg-white border border-[#cbd5e1] hover:border-[#2563eb] hover:text-[#2563eb] text-[12px] font-bold text-[#334155] tabular-nums transition-colors cursor-pointer whitespace-nowrap"
                            >
                              {preset.label} ({formatIsoDateVN(targetIso).slice(0, 5)})
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center gap-2">
                        <input
                          type="date"
                          min={todayIso}
                          value={postponeDateInput}
                          onChange={(e) => setPostponeDateInput(e.target.value)}
                          className="flex-1 min-w-0 h-10 sm:h-9 rounded-xl border border-[#cbd5e1] bg-white px-3 text-[13px] sm:text-[12px] font-semibold text-[#0f172a]"
                        />
                        <button
                          type="button"
                          disabled={isBusy || !postponeDateInput}
                          onClick={() => void handleConfirmPostpone(item, postponeDateInput)}
                          className="h-10 sm:h-9 px-4 inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white text-[13px] sm:text-[12px] font-bold cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Lưu hẹn</span>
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
