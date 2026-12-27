import React, { useEffect, useState } from 'react';
import {
  BellRing,
  CalendarClock,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  X,
} from 'lucide-react';
import {
  addDaysToIso,
  formatIsoDateVN,
  REPEAT_TYPE_LABELS,
  type StoreReminderItem,
} from '../services/remindersApi';

export interface ActiveReminderAlert {
  alertKey: string;
  reminder: StoreReminderItem;
  slotLabel: string;
  shiftLabel: string;
  firedAtIso: string;
}

interface ReminderAlertBannerProps {
  alerts: ActiveReminderAlert[];
  todayIso: string;
  onComplete: (reminderId: string) => Promise<void>;
  onPostpone: (reminderId: string, nextDueDate: string) => Promise<void>;
  onOpenReminders: () => void;
  onDismiss: (alertKey: string) => void;
  onDismissAll: () => void;
}

export const ReminderAlertBanner: React.FC<ReminderAlertBannerProps> = ({
  alerts,
  todayIso,
  onComplete,
  onPostpone,
  onOpenReminders,
  onDismiss,
  onDismissAll,
}) => {
  const current = alerts[0] || null;
  const [busyAction, setBusyAction] = useState<'done' | 'postpone' | null>(null);
  const [showPostponePicker, setShowPostponePicker] = useState(false);
  const [postponeDate, setPostponeDate] = useState(() => addDaysToIso(todayIso, 1));

  useEffect(() => {
    setShowPostponePicker(false);
    setBusyAction(null);
    if (current) {
      const base =
        current.reminder.dueDate && current.reminder.dueDate > todayIso
          ? current.reminder.dueDate
          : todayIso;
      setPostponeDate(addDaysToIso(base, 1));
    }
  }, [current?.alertKey, current?.reminder.dueDate, todayIso]);

  if (!current) return null;

  const { reminder, slotLabel, shiftLabel, alertKey } = current;
  const remainingCount = alerts.length - 1;
  const isUrgent = reminder.priority === 'urgent';
  const isImportant = reminder.priority === 'important';

  const accentBorder = isUrgent
    ? 'border-[#fca5a5]'
    : isImportant
      ? 'border-[#fcd34d]'
      : 'border-[#93c5fd]';

  const accentBar = isUrgent
    ? 'bg-[#dc2626]'
    : isImportant
      ? 'bg-[#d97706]'
      : 'bg-[#2563eb]';

  const iconBg = isUrgent
    ? 'bg-[#fef2f2] text-[#dc2626]'
    : isImportant
      ? 'bg-[#fffbeb] text-[#d97706]'
      : 'bg-[#eff6ff] text-[#2563eb]';

  const handleMarkDone = async () => {
    if (busyAction) return;
    setBusyAction('done');
    try {
      await onComplete(reminder.id);
      onDismiss(alertKey);
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmPostpone = async (targetDate: string) => {
    if (busyAction || !targetDate) return;
    setBusyAction('postpone');
    try {
      await onPostpone(reminder.id, targetDate);
      setShowPostponePicker(false);
      onDismiss(alertKey);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      role="alertdialog"
      aria-label="Thông báo nhắc nhở công việc"
      className="fixed bottom-3 sm:bottom-auto sm:top-4 left-2.5 right-2.5 sm:left-auto sm:right-5 z-50 sm:w-[400px] pb-[env(safe-area-inset-bottom)] sm:pb-0"
    >
      <div
        className={`rounded-2xl border ${accentBorder} bg-white/98 backdrop-blur-md shadow-[0_18px_42px_rgba(15,23,42,0.22)] overflow-hidden`}
      >
        <div className={`h-1.5 w-full ${accentBar}`} />

        <div className="p-3.5">
          {/* Header Row */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0">
              <span
                className={`w-9 h-9 rounded-xl inline-flex items-center justify-center shrink-0 ${iconBg}`}
              >
                <BellRing className="w-4.5 h-4.5" strokeWidth={2.2} />
              </span>

              <div className="min-w-0">
                <p className="text-[12px] font-extrabold text-[#0f172a] leading-snug">
                  {slotLabel}
                  {isUrgent && <span className="text-[#dc2626] ml-1.5">· Gấp</span>}
                  {isImportant && <span className="text-[#b45309] ml-1.5">· Quan trọng</span>}
                </p>
                <p className="mt-0.5 text-[11.5px] font-medium text-[#64748b] truncate">
                  {shiftLabel} ·{' '}
                  {reminder.assigneeType === 'staff' ? 'Giao riêng cho bạn' : 'Toàn cửa hàng'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onDismiss(alertKey)}
              aria-label="Đóng nhắc nhở này"
              className="min-w-[34px] min-h-[34px] -mr-1 -mt-1 inline-flex items-center justify-center rounded-xl text-[#94a3b8] hover:text-[#334155] hover:bg-[#f1f5f9] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Content */}
          <p className="mt-2.5 text-[14px] font-bold text-[#0f172a] leading-snug break-words">
            {reminder.content}
          </p>

          {/* Clean Unboxed Metadata */}
          <p className="mt-1.5 text-[11.5px] text-[#64748b] tabular-nums">
            <span className="font-medium text-[#475569]">
              {REPEAT_TYPE_LABELS[reminder.repeatType]}
            </span>
            {reminder.dueDate && (
              <>
                {' · '}
                <span
                  className={
                    reminder.dueDate < todayIso
                      ? 'font-bold text-[#dc2626]'
                      : 'font-medium text-[#475569]'
                  }
                >
                  Hạn {formatIsoDateVN(reminder.dueDate)}
                  {reminder.dueDate < todayIso ? ' (Quá hạn)' : ''}
                </span>
              </>
            )}
          </p>

          {/* Inline Postpone Picker (only for 'once' reminders) */}
          {reminder.repeatType === 'once' && showPostponePicker && (
            <div className="mt-2.5 p-2.5 rounded-xl bg-[#f8fbff] border border-[#bfdbfe] space-y-2">
              <p className="text-[12px] font-bold text-[#1e3a8a]">
                Chọn ngày hẹn hoàn thành mới:
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {[
                  { label: 'Ngày mai', days: 1 },
                  { label: '+2 ngày', days: 2 },
                  { label: '+3 ngày', days: 3 },
                  { label: 'Tuần sau', days: 7 },
                ].map((opt) => {
                  const target = addDaysToIso(todayIso, opt.days);
                  return (
                    <button
                      key={opt.days}
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleConfirmPostpone(target)}
                      className="min-h-[36px] px-2 rounded-lg bg-white border border-[#cbd5e1] hover:border-[#2563eb] hover:text-[#2563eb] text-[11.5px] font-bold text-[#334155] transition-colors cursor-pointer whitespace-nowrap"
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
                  className="flex-1 min-w-0 h-10 sm:h-8.5 rounded-xl border border-[#cbd5e1] bg-white px-2.5 text-[12.5px] font-semibold text-[#0f172a]"
                />
                <button
                  type="button"
                  disabled={busyAction !== null || !postponeDate}
                  onClick={() => void handleConfirmPostpone(postponeDate)}
                  className="h-10 sm:h-8.5 px-3 inline-flex items-center gap-1 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white text-[12px] font-bold cursor-pointer whitespace-nowrap shrink-0"
                >
                  {busyAction === 'postpone' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Lưu hẹn</span>
                </button>
              </div>
            </div>
          )}

          {/* Thumb-Friendly Action Row */}
          <div className="mt-3 pt-2.5 border-t border-[#f1f5f9] flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleMarkDone()}
              className="flex-1 sm:flex-none min-h-[40px] sm:min-h-[36px] px-3.5 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0ea75b] hover:bg-[#059669] disabled:opacity-60 text-white text-[13px] sm:text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap"
            >
              {busyAction === 'done' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>Hoàn thành</span>
            </button>

            {reminder.repeatType === 'once' && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => setShowPostponePicker((v) => !v)}
                className={`min-h-[40px] sm:min-h-[36px] px-3 inline-flex items-center justify-center gap-1 rounded-xl border text-[13px] sm:text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  showPostponePicker
                    ? 'border-[#2563eb] bg-[#eff6ff] text-[#2563eb]'
                    : 'border-[#dce4ef] bg-white hover:bg-[#f8fafc] text-[#334155]'
                }`}
              >
                <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                <span>Hẹn ngày</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                onDismiss(alertKey);
                onOpenReminders();
              }}
              className="min-h-[40px] sm:min-h-[36px] px-2.5 ml-auto inline-flex items-center justify-center gap-1 rounded-xl text-[12px] font-bold text-[#2563eb] hover:bg-[#eff6ff] transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>Xem</span>
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            </button>

            {remainingCount > 0 && (
              <button
                type="button"
                onClick={onDismissAll}
                className="w-full sm:w-auto text-center text-[11.5px] font-semibold text-[#64748b] hover:text-[#0f172a] cursor-pointer py-1"
              >
                Ẩn tất cả (+{remainingCount} nhắc nhở)
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
