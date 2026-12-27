import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Filter,
  Loader2,
  Pencil,
  Plus,
  Repeat,
  Search,
  Trash2,
  UserCheck,
  Users,
  X,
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
}

const PRIORITY_META: Record<
  ReminderPriority,
  { label: string; badgeClass: string; activeBtnClass: string; order: number }
> = {
  urgent: {
    label: 'Gấp',
    badgeClass: 'bg-[#fef2f2] text-[#dc2626] border-[#fecaca]',
    activeBtnClass: 'bg-[#ef4444] text-white border-[#ef4444]',
    order: 0,
  },
  important: {
    label: 'Quan trọng',
    badgeClass: 'bg-[#fffbeb] text-[#b45309] border-[#fde68a]',
    activeBtnClass: 'bg-[#f59e0b] text-white border-[#f59e0b]',
    order: 1,
  },
  normal: {
    label: 'Thường',
    badgeClass: 'bg-[#eff6ff] text-[#2563eb] border-[#bfdbfe]',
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
  return `${dd}/${mm} · ${hh}:${mi}`;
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

  // Device browser notification preference (available to BOTH Staff & Admin)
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
      onNotify('error', 'Trình duyệt hiện tại không hỗ trợ thông báo thiết bị (vẫn báo trong app).');
      return;
    }

    if (deviceNotifPref && browserPermission === 'granted') {
      writeReminderDeviceNotifEnabled(false);
      setDeviceNotifPref(false);
      onNotify('success', 'Đã tắt thông báo trình duyệt trên thiết bị này (vẫn hiện bảng nhắc trong app).');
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
          : 'Đã thêm nhắc nhở mới và bật thông báo tự động theo ca.'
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
        !item.notifyEnabled ? 'Đã bật thông báo cho công việc này.' : 'Đã tắt thông báo cho công việc này.'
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

  const deviceNotifActive = browserPermission === 'granted' && deviceNotifPref;

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Shift & 5-Slot Notification Status Strip */}
      <section className="bg-white rounded-2xl border border-[#e5ebf3] shadow-[0_1px_4px_rgba(15,23,42,0.04)] p-3.5 sm:p-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span
              className={`w-10 h-10 rounded-xl inline-flex items-center justify-center shrink-0 ${
                shiftWindow.isCurrentlyInShift
                  ? 'bg-[#ecfdf5] text-[#059669]'
                  : shiftWindow.isWorkingToday
                    ? 'bg-[#eff6ff] text-[#2563eb]'
                    : 'bg-[#f1f5f9] text-[#64748b]'
              }`}
            >
              <Clock className="w-5 h-5" />
            </span>

            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[13.5px] sm:text-[14.5px] font-extrabold text-[#0f172a]">
                  Ca hôm nay của bạn: {shiftWindow.shiftLabel}
                </h2>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                    shiftWindow.isCurrentlyInShift
                      ? 'bg-[#ecfdf5] text-[#047857] border-[#a7f3d0]'
                      : shiftWindow.isWorkingToday
                        ? 'bg-[#fffbeb] text-[#b45309] border-[#fde68a]'
                        : 'bg-[#f8fafc] text-[#64748b] border-[#e2e8f0]'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      shiftWindow.isCurrentlyInShift
                        ? 'bg-[#10b981]'
                        : shiftWindow.isWorkingToday
                          ? 'bg-[#f59e0b]'
                          : 'bg-[#94a3b8]'
                    }`}
                  />
                  <span>
                    {shiftWindow.isCurrentlyInShift
                      ? `Đang trong ca (${shiftWindow.windowLabel})`
                      : shiftWindow.isWorkingToday
                        ? `Ngoài giờ ca (${shiftWindow.windowLabel})`
                        : shiftWindow.windowLabel}
                  </span>
                </span>
              </div>

              <p className="mt-1 text-[11.5px] sm:text-[12px] text-[#64748b] leading-snug">
                Hệ thống tự động báo <strong>5 lần đều trong ca làm việc</strong> (Ca sáng 08:30–16:00, Ca chiều 14:30–21:30) và chỉ tắt khi công việc được tích <strong>Hoàn thành</strong>.
              </p>

              {/* 5 Shift Notification Slots Timeline */}
              {shiftWindow.slots.length > 0 && (
                <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-bold text-[#475569] mr-0.5">
                    5 mốc nhắc hôm nay:
                  </span>
                  {shiftWindow.slots.map((slot) => {
                    const passed = shiftWindow.nowMinutes >= slot.minutes;
                    return (
                      <span
                        key={slot.index}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold tabular-nums border ${
                          passed
                            ? 'bg-[#eff6ff] border-[#bfdbfe] text-[#1d4ed8]'
                            : 'bg-[#f8fafc] border-[#e2e8f0] text-[#475569]'
                        }`}
                      >
                        <span className="text-[10px] opacity-70">L{slot.index + 1}</span>
                        <span>{slot.label}</span>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right Controls: Device Notification Toggle + Admin Add Task Button */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => void handleToggleDeviceNotif()}
              className={`h-9 px-3 inline-flex items-center gap-1.5 rounded-xl border text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                deviceNotifActive
                  ? 'border-[#bbf7d0] bg-[#f0fdf4] text-[#15803d] hover:bg-[#dcfce7]'
                  : 'border-[#dce4ef] bg-white text-[#334155] hover:bg-[#f8fafc]'
              }`}
            >
              {deviceNotifActive ? (
                <BellRing className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <BellOff className="w-3.5 h-3.5 shrink-0 text-[#64748b]" />
              )}
              <span>{deviceNotifActive ? 'Thông báo máy: Đang bật' : 'Bật thông báo máy'}</span>
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={openCreateForm}
                className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[12.5px] font-bold shadow-xs transition-colors cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Thêm công việc</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Summary Stats */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
        <div className="bg-white rounded-xl sm:rounded-2xl border border-[#e5ebf3] p-3 sm:p-3.5">
          <p className="text-[11px] sm:text-[12px] font-semibold text-[#64748b]">Chưa hoàn thành</p>
          <p className="mt-1 text-[20px] sm:text-[24px] font-extrabold text-[#0f172a] tabular-nums leading-none">
            {stats.active}
          </p>
        </div>
        <div className="bg-white rounded-xl sm:rounded-2xl border border-[#e5ebf3] p-3 sm:p-3.5">
          <p className="text-[11px] sm:text-[12px] font-semibold text-[#64748b]">Đang nhắc hôm nay</p>
          <p className="mt-1 text-[20px] sm:text-[24px] font-extrabold text-[#2563eb] tabular-nums leading-none">
            {stats.dueTodayNotifying}
          </p>
        </div>
        <div className="bg-white rounded-xl sm:rounded-2xl border border-[#e5ebf3] p-3 sm:p-3.5">
          <p className="text-[11px] sm:text-[12px] font-semibold text-[#64748b]">Gấp / Quá hạn</p>
          <p className="mt-1 text-[20px] sm:text-[24px] font-extrabold text-[#dc2626] tabular-nums leading-none">
            {stats.urgentOrOverdue}
          </p>
        </div>
        <div className="bg-white rounded-xl sm:rounded-2xl border border-[#e5ebf3] p-3 sm:p-3.5">
          <p className="text-[11px] sm:text-[12px] font-semibold text-[#64748b]">Đã hoàn thành</p>
          <p className="mt-1 text-[20px] sm:text-[24px] font-extrabold text-[#059669] tabular-nums leading-none">
            {stats.done}
          </p>
        </div>
      </section>

      {/* Admin-Only Create / Edit Task Form */}
      {isAdmin && formOpen && (
        <section className="bg-white rounded-2xl border-2 border-[#bfdbfe] shadow-[0_6px_22px_rgba(37,99,235,0.10)] overflow-hidden">
          <div className="px-4 py-3 bg-[#eff6ff] border-b border-[#dbeafe] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BellRing className="w-4 h-4 text-[#2563eb]" />
              <h3 className="text-[14px] font-extrabold text-[#0f172a]">
                {editingId ? 'Chỉnh sửa công việc nhắc nhở' : 'Tạo công việc nhắc nhở mới'}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingId(null);
              }}
              aria-label="Đóng biểu mẫu"
              className="p-1 rounded-lg text-[#64748b] hover:bg-white/80 hover:text-[#0f172a] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmitForm(e)} className="p-4 space-y-4">
            {/* Content */}
            <div>
              <label className="block text-[12px] font-bold text-[#334155] mb-1.5">
                Nội dung công việc <span className="text-[#dc2626]">*</span>
              </label>
              <textarea
                rows={2}
                maxLength={400}
                value={formState.content}
                onChange={(e) => setFormState((prev) => ({ ...prev, content: e.target.value }))}
                placeholder="VD: Kiểm tra quầy trưng bày nhẫn cưới & cập nhật đơn khách hẹn lấy..."
                autoFocus
                className="w-full rounded-xl border border-[#cbd5e1] bg-white px-3 py-2 text-[13px] text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/20 focus:border-[#2563eb]"
              />
            </div>

            {/* Priority + Repeat Type + Due Date */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* Priority */}
              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1.5">
                  Mức độ ưu tiên
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['normal', 'important', 'urgent'] as ReminderPriority[]).map((p) => {
                    const active = formState.priority === p;
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setFormState((prev) => ({ ...prev, priority: p }))}
                        className={`h-9 rounded-xl border text-[12px] font-bold transition-colors cursor-pointer ${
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

              {/* Repeat Type */}
              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1.5">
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
                  className="w-full h-9 rounded-xl border border-[#cbd5e1] bg-white px-2.5 text-[12.5px] font-semibold text-[#0f172a] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/20 focus:border-[#2563eb]"
                >
                  <option value="once">Báo 1 lần (có nút hẹn ngày)</option>
                  <option value="daily">Lặp hàng ngày</option>
                  <option value="weekly">Lặp hàng tuần</option>
                  <option value="monthly">Lặp hàng tháng</option>
                </select>
              </div>

              {/* Due Date */}
              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1.5">
                  {formState.repeatType === 'once' ? 'Ngày đến hạn' : 'Ngày bắt đầu áp dụng'}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={formState.dueDate}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, dueDate: e.target.value }))
                    }
                    className="flex-1 min-w-0 h-9 rounded-xl border border-[#cbd5e1] bg-white px-2.5 text-[12.5px] font-semibold text-[#0f172a] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/20 focus:border-[#2563eb]"
                  />
                  <button
                    type="button"
                    onClick={() => setFormState((prev) => ({ ...prev, dueDate: todayIso }))}
                    className="h-9 px-2 rounded-xl border border-[#dce4ef] bg-[#f8fafc] hover:bg-[#eff6ff] hover:text-[#2563eb] text-[11px] font-bold text-[#475569] cursor-pointer shrink-0"
                  >
                    Hôm nay
                  </button>
                </div>
              </div>
            </div>

            {/* Assignee Scope */}
            <div className="rounded-xl border border-[#e5ebf3] bg-[#fafcff] p-3 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-[12px] font-bold text-[#334155]">
                  Phạm vi giao nhắc nhở
                </span>
                <div className="inline-flex items-center rounded-xl bg-white border border-[#dce4ef] p-0.5 self-start">
                  <button
                    type="button"
                    onClick={() =>
                      setFormState((prev) => ({
                        ...prev,
                        assigneeType: 'all',
                        assigneeCodes: [],
                      }))
                    }
                    className={`px-3 py-1.5 rounded-lg text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      formState.assigneeType === 'all'
                        ? 'bg-[#2563eb] text-white'
                        : 'text-[#64748b] hover:text-[#0f172a]'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>Toàn cửa hàng</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setFormState((prev) => ({ ...prev, assigneeType: 'staff' }))
                    }
                    className={`px-3 py-1.5 rounded-lg text-[12px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      formState.assigneeType === 'staff'
                        ? 'bg-[#2563eb] text-white'
                        : 'text-[#64748b] hover:text-[#0f172a]'
                    }`}
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Giao từng nhân viên</span>
                  </button>
                </div>
              </div>

              {formState.assigneeType === 'all' ? (
                <p className="text-[11.5px] text-[#64748b]">
                  Toàn bộ nhân viên trong cửa hàng sẽ thấy và nhận cùng thông báo theo đúng ca làm việc của từng người.
                </p>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11.5px] text-[#64748b]">
                      Chỉ nhân viên được chọn mới nhận thông báo riêng cho công việc này (đã chọn{' '}
                      <strong className="text-[#0f172a]">{formState.assigneeCodes.length}</strong>):
                    </p>
                    {formState.assigneeCodes.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setFormState((prev) => ({ ...prev, assigneeCodes: [] }))}
                        className="text-[11px] font-bold text-[#dc2626] hover:underline cursor-pointer"
                      >
                        Bỏ chọn tất cả
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {staffOptions.map((st) => {
                      const codeUpper = st.code.toUpperCase();
                      const selected = formState.assigneeCodes.includes(codeUpper);
                      return (
                        <button
                          key={codeUpper}
                          type="button"
                          onClick={() => toggleStaffAssignee(codeUpper)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[12px] font-semibold transition-colors cursor-pointer ${
                            selected
                              ? 'bg-[#2563eb] border-[#2563eb] text-white shadow-xs'
                              : 'bg-white border-[#dce4ef] text-[#334155] hover:border-[#93c5fd]'
                          }`}
                        >
                          {selected ? (
                            <Check className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <span className="w-3.5 h-3.5 rounded-full border border-[#cbd5e1] shrink-0" />
                          )}
                          <span>{st.name}</span>
                          <span
                            className={`text-[10.5px] font-mono ${
                              selected ? 'text-white/80' : 'text-[#94a3b8]'
                            }`}
                          >
                            {codeUpper}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Notification Auto-On Toggle + Submit */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={formState.notifyEnabled}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, notifyEnabled: e.target.checked }))
                  }
                  className="w-4 h-4 rounded accent-[#2563eb] cursor-pointer"
                />
                <span className="text-[12.5px] font-bold text-[#0f172a]">
                  Bật thông báo nhắc nhở (5 lần đều theo ca làm việc)
                </span>
              </label>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setFormOpen(false);
                    setEditingId(null);
                  }}
                  className="h-9 px-3.5 rounded-xl border border-[#dce4ef] bg-white hover:bg-[#f8fafc] text-[12.5px] font-bold text-[#475569] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingForm || !formState.content.trim()}
                  className="h-9 px-4 inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white text-[12.5px] font-bold shadow-xs cursor-pointer"
                >
                  {isSavingForm ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4" />
                  )}
                  <span>{editingId ? 'Lưu thay đổi' : 'Thêm & Bật thông báo'}</span>
                </button>
              </div>
            </div>
          </form>
        </section>
      )}

      {/* Search & Filter Bar */}
      <section className="bg-white rounded-2xl border border-[#e5ebf3] shadow-[0_1px_4px_rgba(15,23,42,0.04)] p-3 sm:p-3.5 space-y-2.5">
        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2">
          {/* Search */}
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#94a3b8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm nội dung nhắc nhở hoặc tên nhân viên..."
              className="w-full h-9 pl-9 pr-3 rounded-xl border border-[#dce4ef] bg-[#fafcff] text-[12.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2563eb]/20 focus:border-[#2563eb]"
            />
          </div>

          {/* Status Tabs */}
          <div className="inline-flex items-center rounded-xl bg-[#f1f5f9] p-0.5 shrink-0">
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
                className={`px-2.5 py-1.5 rounded-lg text-[11.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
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

        {/* Secondary Filters */}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center gap-1 text-[11.5px] font-bold text-[#64748b]">
            <Filter className="w-3.5 h-3.5" />
            <span>Lọc:</span>
          </span>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as 'all' | ReminderPriority)}
            aria-label="Lọc mức độ ưu tiên"
            className="h-8 rounded-lg border border-[#dce4ef] bg-white px-2 text-[12px] font-semibold text-[#334155]"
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
            className="h-8 rounded-lg border border-[#dce4ef] bg-white px-2 text-[12px] font-semibold text-[#334155]"
          >
            <option value="all">Toàn cửa hàng &amp; Giao riêng</option>
            <option value="store">Toàn cửa hàng</option>
            <option value="personal">Giao riêng nhân viên</option>
          </select>

          {isAdmin && (
            <select
              value={staffFilterCode}
              onChange={(e) => setStaffFilterCode(e.target.value)}
              aria-label="Lọc theo nhân viên"
              className="h-8 rounded-lg border border-[#dce4ef] bg-white px-2 text-[12px] font-semibold text-[#334155]"
            >
              <option value="ALL">Tất cả nhân viên</option>
              {staffOptions.map((st) => (
                <option key={st.code} value={st.code}>
                  {st.name} ({st.code})
                </option>
              ))}
            </select>
          )}
        </div>
      </section>

      {/* Reminders List */}
      <section className="bg-white rounded-2xl border border-[#e5ebf3] shadow-[0_1px_4px_rgba(15,23,42,0.04)] overflow-hidden">
        {filteredReminders.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <div className="w-12 h-12 rounded-2xl bg-[#f1f5f9] text-[#94a3b8] mx-auto flex items-center justify-center mb-3">
              <Bell className="w-5.5 h-5.5" />
            </div>
            <p className="text-[14px] font-bold text-[#334155]">
              Không có công việc nhắc nhở nào phù hợp
            </p>
            <p className="mt-1 text-[12px] text-[#64748b]">
              {isAdmin
                ? 'Nhấn "Thêm công việc" để tạo nhắc nhở cho toàn cửa hàng hoặc giao riêng từng nhân viên.'
                : 'Bạn không có nhắc nhở nào cần xử lý trong bộ lọc này.'}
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

              const firedTodayCount = getFiredReminderSlotsForToday(
                currentUser.code,
                item.id,
                todayIso
              ).filter((k) => k !== 'new').length;

              const assigneeLabels =
                item.assigneeType === 'staff'
                  ? item.assigneeCodes.map(
                      (code) => staffNameByCode.get(code.toUpperCase()) || code
                    )
                  : [];

              return (
                <li
                  key={item.id}
                  className={`p-3.5 sm:p-4 transition-colors ${
                    completed
                      ? 'bg-[#fafcff]/80'
                      : isOverdue
                        ? 'bg-[#fffbfb] hover:bg-[#fef2f2]/40'
                        : 'hover:bg-[#f8fafc]/80'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    {/* Left: Checkbox + Details */}
                    <div className="flex items-start gap-2.5 sm:gap-3 min-w-0 flex-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleDone(item)}
                        title={
                          completed
                            ? 'Bỏ tích hoàn thành'
                            : 'Tích hoàn thành (sẽ tắt thông báo công việc này)'
                        }
                        aria-label={completed ? 'Bỏ tích hoàn thành' : 'Đánh dấu hoàn thành'}
                        className="mt-0.5 shrink-0 cursor-pointer disabled:opacity-50 transition-transform active:scale-95"
                      >
                        {isBusy ? (
                          <Loader2 className="w-5 h-5 animate-spin text-[#2563eb]" />
                        ) : completed ? (
                          <CheckCircle2 className="w-5 h-5 text-[#0ea75b]" />
                        ) : (
                          <Circle className="w-5 h-5 text-[#cbd5e1] hover:text-[#2563eb]" />
                        )}
                      </button>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        {/* Main Content */}
                        <div className="flex items-start gap-2 flex-wrap">
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded-md border text-[10.5px] font-bold leading-none shrink-0 mt-0.5 ${pMeta.badgeClass}`}
                          >
                            {pMeta.label}
                          </span>
                          <p
                            className={`text-[13.5px] sm:text-[14px] leading-snug break-words flex-1 min-w-[180px] ${
                              completed
                                ? 'line-through text-[#94a3b8] font-medium'
                                : 'text-[#0f172a] font-bold'
                            }`}
                          >
                            {item.content}
                          </p>
                        </div>

                        {/* Metadata Chips */}
                        <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                          {/* Repeat Type */}
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#f8fafc] border border-[#e2e8f0] font-semibold text-[#475569]">
                            <Repeat className="w-3 h-3 text-[#64748b]" />
                            <span>{REPEAT_TYPE_LABELS[item.repeatType]}</span>
                          </span>

                          {/* Due Date */}
                          {item.dueDate && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-semibold tabular-nums ${
                                isOverdue
                                  ? 'bg-[#fef2f2] border-[#fecaca] text-[#dc2626]'
                                  : isFutureDue
                                    ? 'bg-[#eff6ff] border-[#bfdbfe] text-[#1d4ed8]'
                                    : 'bg-[#fffbeb] border-[#fde68a] text-[#b45309]'
                              }`}
                            >
                              {isOverdue ? (
                                <AlertTriangle className="w-3 h-3" />
                              ) : (
                                <Calendar className="w-3 h-3" />
                              )}
                              <span>
                                Hạn: {formatIsoDateVN(item.dueDate)}
                                {isOverdue ? ' · Quá hạn' : item.dueDate === todayIso ? ' · Hôm nay' : ''}
                              </span>
                            </span>
                          )}

                          {/* Scope / Assignee */}
                          {item.assigneeType === 'all' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#eef2ff] border border-[#c7d2fe] font-semibold text-[#3730a3]">
                              <Users className="w-3 h-3" />
                              <span>Toàn cửa hàng</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#fdf2f8] border border-[#fbcfe8] font-semibold text-[#9d174d]">
                              <UserCheck className="w-3 h-3" />
                              <span>Giao: {assigneeLabels.join(', ')}</span>
                            </span>
                          )}

                          {/* Notification status */}
                          {!completed && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-semibold tabular-nums ${
                                !item.notifyEnabled
                                  ? 'bg-[#f8fafc] border-[#e2e8f0] text-[#94a3b8]'
                                  : isFutureDue
                                    ? 'bg-[#f0fdf4] border-[#bbf7d0] text-[#15803d]'
                                    : scheduledToday
                                      ? 'bg-[#eff6ff] border-[#bfdbfe] text-[#2563eb]'
                                      : 'bg-[#f8fafc] border-[#e2e8f0] text-[#64748b]'
                              }`}
                            >
                              {item.notifyEnabled ? (
                                <BellRing className="w-3 h-3" />
                              ) : (
                                <BellOff className="w-3 h-3" />
                              )}
                              <span>
                                {!item.notifyEnabled
                                  ? 'Đã tắt thông báo'
                                  : isFutureDue
                                    ? `Sẽ báo ngày ${formatIsoDateVN(item.dueDate)}`
                                    : scheduledToday
                                      ? `Đang nhắc theo ca (${Math.min(5, firedTodayCount)}/5 lần)`
                                      : 'Chờ chu kỳ lặp tiếp theo'}
                              </span>
                            </span>
                          )}

                          {item.postponedCount > 0 && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-[#f8fafc] border border-[#e2e8f0] text-[#64748b] font-medium tabular-nums">
                              Đã hẹn lại {item.postponedCount} lần
                            </span>
                          )}
                        </div>

                        {/* Creator & Completion Footer */}
                        <p className="text-[11px] text-[#94a3b8] tabular-nums">
                          Tạo bởi {item.createdByName} · {formatReminderTimestampVN(item.createdAtIso)}
                          {completed && item.completedByName && (
                            <span className="text-[#059669] font-semibold ml-1.5">
                              · Hoàn thành bởi {item.completedByName}
                              {item.completedAtIso
                                ? ` (${formatReminderTimestampVN(item.completedAtIso)})`
                                : ''}
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    {/* Right Action Buttons */}
                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                      {/* Postpone button for incomplete ONE-TIME reminders (both Staff & Admin!) */}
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
                          className={`h-8 px-2.5 inline-flex items-center gap-1 rounded-xl border text-[11.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                            isPostponeOpen
                              ? 'border-[#2563eb] bg-[#eff6ff] text-[#2563eb]'
                              : 'border-[#dce4ef] bg-white hover:bg-[#eff6ff] hover:text-[#2563eb] text-[#334155]'
                          }`}
                        >
                          <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                          <span>Hẹn ngày</span>
                        </button>
                      )}

                      {/* Admin-only controls: Bell toggle, Edit, Delete */}
                      {isAdmin && (
                        <>
                          {!completed && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleNotifyEnabled(item)}
                              title={item.notifyEnabled ? 'Tắt thông báo công việc này' : 'Bật thông báo công việc này'}
                              aria-label={item.notifyEnabled ? 'Tắt thông báo' : 'Bật thông báo'}
                              className={`h-8 w-8 inline-flex items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                                item.notifyEnabled
                                  ? 'border-[#bfdbfe] bg-[#eff6ff] text-[#2563eb] hover:bg-[#dbeafe]'
                                  : 'border-[#e2e8f0] bg-white text-[#94a3b8] hover:text-[#334155]'
                              }`}
                            >
                              {item.notifyEnabled ? (
                                <BellRing className="w-3.5 h-3.5" />
                              ) : (
                                <BellOff className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openEditForm(item)}
                            title="Sửa công việc"
                            aria-label="Sửa công việc"
                            className="h-8 w-8 inline-flex items-center justify-center rounded-xl border border-[#e5ebf3] bg-white hover:bg-[#eff6ff] hover:text-[#2563eb] text-[#64748b] transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          {isConfirmDelete ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDelete(item.id)}
                                className="h-8 px-2.5 rounded-xl bg-[#dc2626] hover:bg-[#b91c1c] text-white text-[11px] font-bold cursor-pointer"
                              >
                                Xóa
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="h-8 px-2 rounded-xl border border-[#e2e8f0] bg-white text-[#64748b] text-[11px] font-semibold cursor-pointer"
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
                              className="h-8 w-8 inline-flex items-center justify-center rounded-xl border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[#be123c] transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {/* Inline Postpone Panel (for 'once' reminders) */}
                  {!completed && item.repeatType === 'once' && isPostponeOpen && (
                    <div className="mt-3 ml-7 sm:ml-8 p-3 rounded-xl bg-[#f8fbff] border border-[#bfdbfe] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="space-y-1.5">
                        <p className="text-[12px] font-bold text-[#1e3a8a]">
                          Hẹn ngày hoàn thành mới (dời lịch nhắc sang ngày chọn):
                        </p>
                        <div className="flex items-center gap-1.5 flex-wrap">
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
                                className="px-2.5 py-1 rounded-lg bg-white border border-[#cbd5e1] hover:border-[#2563eb] hover:text-[#2563eb] text-[11.5px] font-bold text-[#334155] transition-colors cursor-pointer"
                              >
                                {preset.label} ({formatIsoDateVN(targetIso).slice(0, 5)})
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          type="date"
                          min={todayIso}
                          value={postponeDateInput}
                          onChange={(e) => setPostponeDateInput(e.target.value)}
                          className="h-8.5 rounded-xl border border-[#cbd5e1] bg-white px-2.5 text-[12px] font-semibold text-[#0f172a]"
                        />
                        <button
                          type="button"
                          disabled={isBusy || !postponeDateInput}
                          onClick={() => void handleConfirmPostpone(item, postponeDateInput)}
                          className="h-8.5 px-3 inline-flex items-center gap-1 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white text-[12px] font-bold cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Lưu hẹn</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPostponeTargetId(null)}
                          className="h-8.5 w-8.5 inline-flex items-center justify-center rounded-xl border border-[#dce4ef] bg-white text-[#64748b] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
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
