import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Loader2,
  X,
} from 'lucide-react';
import type { AuthUser } from '../types/auth';
import type { WorkScheduleStore } from '../data/workScheduleData';
import {
  addDaysToIso,
  formatIsoDateVN,
  getEmployeeShiftWindowForToday,
  getFiredReminderSlotsForToday,
  getVNNowParts,
  isReminderCompletedForDate,
  isReminderScheduledForDate,
  isReminderVisibleToUser,
  readReminderDeviceNotifEnabled,
  REPEAT_TYPE_LABELS,
  writeReminderDeviceNotifEnabled,
  type ReminderPriority,
  type StoreReminderItem,
} from '../services/remindersApi';

interface StaffReminderBellProps {
  currentUser: AuthUser;
  reminders: StoreReminderItem[];
  scheduleStore: WorkScheduleStore;
  scheduleYear: number;
  scheduleMonth: number;
  variant?: 'default' | 'warm';
  onToggleDone: (reminderId: string) => Promise<void>;
  onPostpone: (reminderId: string, nextDueDate: string) => Promise<void>;
  onOpenReminders: () => void;
  onNotify?: (type: 'success' | 'error', message: string) => void;
}

const PRIORITY_ORDER: Record<ReminderPriority, number> = {
  urgent: 0,
  important: 1,
  normal: 2,
};

export const StaffReminderBell: React.FC<StaffReminderBellProps> = ({
  currentUser,
  reminders,
  scheduleStore,
  scheduleYear,
  scheduleMonth,
  variant = 'default',
  onToggleDone,
  onPostpone,
  onOpenReminders,
  onNotify,
}) => {
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [postponeId, setPostponeId] = useState<string | null>(null);
  const [postponeDate, setPostponeDate] = useState(() =>
    addDaysToIso(getVNNowParts().todayIso, 1)
  );
  const [deviceNotifPref, setDeviceNotifPref] = useState<boolean>(() =>
    readReminderDeviceNotifEnabled()
  );
  const [browserPermission, setBrowserPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setDeviceNotifPref(readReminderDeviceNotifEnabled());
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setBrowserPermission(Notification.permission);
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  const vnNow = getVNNowParts();
  const todayIso = vnNow.todayIso;

  const shiftWindow = useMemo(
    () => getEmployeeShiftWindowForToday(currentUser, scheduleStore, scheduleYear, scheduleMonth),
    [currentUser, scheduleStore, scheduleYear, scheduleMonth, open, todayIso]
  );

  // Only show reminders belonging to this staff member (store-wide + assigned directly)
  const myActiveReminders = useMemo(() => {
    return reminders
      .filter(
        (item) =>
          isReminderVisibleToUser(item, currentUser) &&
          !isReminderCompletedForDate(item, todayIso)
      )
      .sort((a, b) => {
        const aOverdue = Boolean(a.dueDate && a.dueDate < todayIso);
        const bOverdue = Boolean(b.dueDate && b.dueDate < todayIso);
        if (aOverdue !== bOverdue) return aOverdue ? -1 : 1;
        const pDiff = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
        if (pDiff !== 0) return pDiff;
        return Date.parse(b.createdAtIso) - Date.parse(a.createdAtIso);
      });
  }, [reminders, currentUser, todayIso]);

  const activeCount = myActiveReminders.length;
  const deviceNotifActive = browserPermission === 'granted' && deviceNotifPref;

  if (currentUser.role === 'admin') {
    return null;
  }

  const handleToggleDeviceNotif = async () => {
    if (browserPermission === 'unsupported') {
      onNotify?.('error', 'Trình duyệt không hỗ trợ thông báo máy (vẫn nhắc trong app).');
      return;
    }

    if (deviceNotifActive) {
      writeReminderDeviceNotifEnabled(false);
      setDeviceNotifPref(false);
      onNotify?.('success', 'Đã tắt thông báo trình duyệt (vẫn hiện bảng nhắc trong app).');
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
      onNotify?.('success', 'Đã bật thông báo nhắc nhở theo ca trên thiết bị này.');
    } else {
      onNotify?.('error', 'Quyền thông báo đang bị chặn trên trình duyệt.');
    }
  };

  const handleComplete = async (id: string) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await onToggleDone(id);
      setPostponeId((prev) => (prev === id ? null : prev));
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmPostpone = async (id: string, targetDate: string) => {
    if (busyId || !targetDate) return;
    setBusyId(id);
    try {
      await onPostpone(id, targetDate);
      setPostponeId(null);
    } finally {
      setBusyId(null);
    }
  };

  const isWarm = variant === 'warm';

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Thông báo nhắc nhở"
        title={
          activeCount > 0
            ? `Bạn có ${activeCount} nhắc nhở cần hoàn thành`
            : 'Thông báo nhắc nhở'
        }
        className={`relative inline-flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl border transition-colors cursor-pointer shrink-0 ${
          isWarm
            ? open
              ? 'border-[#6b3f1a] bg-[#f3ece2] text-[#6b3f1a]'
              : 'border-[#e5dacb] bg-white hover:bg-[#f3ece2] text-[#5b4b3c]'
            : open
              ? 'border-[#2563eb] bg-[#eff6ff] text-[#2563eb]'
              : 'border-[#e5e9f2] bg-white hover:bg-[#f4f7fb] text-[#475569]'
        }`}
      >
        {activeCount > 0 ? (
          <BellRing className="w-4 h-4 text-[#2563eb]" />
        ) : (
          <Bell className="w-4 h-4" />
        )}

        {activeCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[#dc2626] text-white text-[10px] font-extrabold leading-none inline-flex items-center justify-center ring-2 ring-white tabular-nums">
            {activeCount > 99 ? '99+' : activeCount}
          </span>
        )}
      </button>

      {open && (
        <>
          {/* Mobile backdrop */}
          <div
            className="sm:hidden fixed inset-0 z-40 bg-[#0f172a]/40 backdrop-blur-[1px]"
            onClick={() => setOpen(false)}
          />

          <div
            role="dialog"
            aria-label="Danh sách thông báo nhắc nhở"
            className="fixed sm:absolute inset-x-2.5 top-14 sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 z-50 w-auto sm:w-[390px] max-h-[80dvh] sm:max-h-[540px] flex flex-col rounded-2xl border border-[#e2e8f0] bg-white shadow-[0_20px_48px_rgba(15,23,42,0.18)] overflow-hidden"
          >
            {/* Header */}
            <div className="px-4 py-3 border-b border-[#eef2f7] bg-[#f8fafc] flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h2 className="text-[14px] font-extrabold text-[#0f172a] leading-snug">
                  Thông báo nhắc nhở
                </h2>
                <p className="mt-0.5 text-[11.5px] text-[#64748b] tabular-nums truncate">
                  {activeCount > 0
                    ? `${activeCount} việc cần hoàn thành · ${shiftWindow.shiftLabel}`
                    : `${shiftWindow.shiftLabel} · ${shiftWindow.windowLabel}`}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Đóng thông báo nhắc nhở"
                className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-[#64748b] hover:bg-[#e2e8f0]/60 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Shift & Device Notification Bar */}
            <div className="px-3.5 py-2.5 border-b border-[#eef2f7] bg-white flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <p className="text-[12px] font-bold text-[#0f172a] truncate">
                  {shiftWindow.isCurrentlyInShift
                    ? `Đang trong ca (${shiftWindow.windowLabel})`
                    : shiftWindow.isWorkingToday
                      ? `Ngoài giờ ca (${shiftWindow.windowLabel})`
                      : 'Không có ca làm hôm nay'}
                </p>
                <p className="text-[11px] text-[#64748b] truncate">
                  Nhắc 5 lần đều trong ca đến khi hoàn thành
                </p>
              </div>

              <button
                type="button"
                onClick={() => void handleToggleDeviceNotif()}
                className={`min-h-[34px] px-2.5 inline-flex items-center gap-1 rounded-lg border text-[11.5px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  deviceNotifActive
                    ? 'border-[#bbf7d0] bg-[#f0fdf4] text-[#15803d]'
                    : 'border-[#dce4ef] bg-[#f8fafc] text-[#334155] hover:text-[#2563eb]'
                }`}
              >
                {deviceNotifActive ? (
                  <BellRing className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <BellOff className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{deviceNotifActive ? 'Đang bật' : 'Bật báo máy'}</span>
              </button>
            </div>

            {/* Reminders List */}
            <div className="flex-1 overflow-y-auto divide-y divide-[#f1f5f9]">
              {myActiveReminders.length === 0 ? (
                <div className="py-10 px-5 text-center">
                  <div className="w-11 h-11 rounded-2xl bg-[#f1f5f9] text-[#94a3b8] mx-auto flex items-center justify-center mb-2.5">
                    <CheckCircle2 className="w-5 h-5 text-[#10b981]" />
                  </div>
                  <p className="text-[13.5px] font-bold text-[#334155]">
                    Không có nhắc nhở nào đang chờ
                  </p>
                  <p className="mt-1 text-[12px] text-[#64748b]">
                    Khi quản lý giao công việc mới cho cửa hàng hoặc riêng bạn, thông báo sẽ hiện tại đây.
                  </p>
                </div>
              ) : (
                myActiveReminders.map((item) => {
                  const isBusy = busyId === item.id;
                  const isOverdue = Boolean(item.dueDate && item.dueDate < todayIso);
                  const isPostponeOpen = postponeId === item.id;
                  const scheduledToday = isReminderScheduledForDate(item, todayIso);
                  const firedCount = getFiredReminderSlotsForToday(
                    currentUser.code,
                    item.id,
                    todayIso
                  ).filter((k) => k !== 'new').length;

                  return (
                    <div
                      key={item.id}
                      className={`px-3.5 py-3 transition-colors ${
                        isOverdue ? 'bg-[#fffbfb]' : 'bg-white hover:bg-[#f8fafc]'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleComplete(item.id)}
                          title="Tích hoàn thành (tắt nhắc nhở)"
                          aria-label="Đánh dấu hoàn thành"
                          className="min-w-[36px] min-h-[36px] -ml-1.5 -mt-1.5 inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="w-4.5 h-4.5 animate-spin text-[#2563eb]" />
                          ) : (
                            <Circle className="w-4.5 h-4.5 text-[#cbd5e1] hover:text-[#0ea75b]" />
                          )}
                        </button>

                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => {
                              setOpen(false);
                              onOpenReminders();
                            }}
                            className="w-full text-left cursor-pointer group"
                          >
                            <p className="text-[13px] font-bold text-[#0f172a] group-hover:text-[#2563eb] leading-snug break-words">
                              {item.priority === 'urgent' && (
                                <span className="text-[#dc2626] font-extrabold mr-1">Gấp ·</span>
                              )}
                              {item.priority === 'important' && (
                                <span className="text-[#b45309] font-extrabold mr-1">
                                  Quan trọng ·
                                </span>
                              )}
                              {item.content}
                            </p>
                          </button>

                          <p className="mt-1 text-[11.5px] text-[#64748b] tabular-nums leading-snug">
                            <span>{REPEAT_TYPE_LABELS[item.repeatType]}</span>
                            {item.dueDate && (
                              <>
                                {' · '}
                                <span
                                  className={
                                    isOverdue
                                      ? 'font-bold text-[#dc2626]'
                                      : item.dueDate === todayIso
                                        ? 'font-semibold text-[#b45309]'
                                        : ''
                                  }
                                >
                                  Hạn {formatIsoDateVN(item.dueDate)}
                                </span>
                              </>
                            )}
                            {' · '}
                            <span
                              className={
                                item.assigneeType === 'staff'
                                  ? 'font-semibold text-[#9d174d]'
                                  : 'font-semibold text-[#3730a3]'
                              }
                            >
                              {item.assigneeType === 'staff' ? 'Giao riêng' : 'Toàn cửa hàng'}
                            </span>
                            {item.notifyEnabled && scheduledToday && (
                              <>
                                {' · '}
                                <span className="text-[#2563eb] font-semibold">
                                  {Math.min(5, firedCount)}/5 lần
                                </span>
                              </>
                            )}
                          </p>

                          {/* Quick Hẹn ngày button for one-time reminders */}
                          {item.repeatType === 'once' && (
                            <div className="mt-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  if (isPostponeOpen) {
                                    setPostponeId(null);
                                  } else {
                                    const base =
                                      item.dueDate && item.dueDate > todayIso
                                        ? item.dueDate
                                        : todayIso;
                                    setPostponeDate(addDaysToIso(base, 1));
                                    setPostponeId(item.id);
                                  }
                                }}
                                className={`min-h-[32px] px-2.5 inline-flex items-center gap-1 rounded-lg border text-[11.5px] font-bold transition-colors cursor-pointer ${
                                  isPostponeOpen
                                    ? 'border-[#2563eb] bg-[#eff6ff] text-[#2563eb]'
                                    : 'border-[#e2e8f0] bg-white hover:border-[#93c5fd] text-[#475569]'
                                }`}
                              >
                                <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                                <span>Hẹn ngày hoàn thành</span>
                              </button>
                            </div>
                          )}

                          {item.repeatType === 'once' && isPostponeOpen && (
                            <div className="mt-2 p-2.5 rounded-xl bg-[#f8fbff] border border-[#bfdbfe] space-y-2">
                              <div className="grid grid-cols-3 gap-1">
                                {[
                                  { label: 'Ngày mai', days: 1 },
                                  { label: '+2 ngày', days: 2 },
                                  { label: 'Tuần sau', days: 7 },
                                ].map((opt) => {
                                  const target = addDaysToIso(todayIso, opt.days);
                                  return (
                                    <button
                                      key={opt.days}
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleConfirmPostpone(item.id, target)}
                                      className="min-h-[32px] px-1.5 rounded-lg bg-white border border-[#cbd5e1] hover:border-[#2563eb] hover:text-[#2563eb] text-[11px] font-bold text-[#334155] cursor-pointer whitespace-nowrap"
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="date"
                                  min={todayIso}
                                  value={postponeDate}
                                  onChange={(e) => setPostponeDate(e.target.value)}
                                  className="flex-1 min-w-0 h-8.5 rounded-lg border border-[#cbd5e1] bg-white px-2 text-[12px] font-semibold text-[#0f172a]"
                                />
                                <button
                                  type="button"
                                  disabled={isBusy || !postponeDate}
                                  onClick={() =>
                                    void handleConfirmPostpone(item.id, postponeDate)
                                  }
                                  className="h-8.5 px-2.5 inline-flex items-center gap-1 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[11.5px] font-bold cursor-pointer shrink-0"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Lưu</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer Link */}
            <div className="px-3.5 py-2.5 border-t border-[#eef2f7] bg-[#fafcff] shrink-0">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenReminders();
                }}
                className="w-full min-h-[38px] inline-flex items-center justify-center gap-1 rounded-xl bg-[#eff6ff] hover:bg-[#dbeafe] text-[#2563eb] text-[12.5px] font-bold transition-colors cursor-pointer"
              >
                <span>Mở mục Nhắc nhở</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
