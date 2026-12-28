import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Bell,
  BellOff,
  BellRing,
  CalendarDays,
  CheckCheck,
  ClipboardList,
  Contact,
  FolderArchive,
  Gift,
  Info,
  Loader2,
  QrCode,
  Send,
  Tag,
  Users,
  X,
} from 'lucide-react';
import type { AuthUser } from '../types/auth';
import type { AppModule } from '../types/order';
import {
  type ActivityModuleKey,
  type ActivityNotificationItem,
  type PushEnvironmentStatus,
  disableWebPushNotifications,
  enableWebPushNotifications,
  getPushEnvironmentStatus,
  sendRealBackgroundTestPush,
  syncPushSubscriptionOnSession,
} from '../services/activityNotificationApi';

interface NotificationCenterProps {
  currentUser: AuthUser;
  items: ActivityNotificationItem[];
  unreadCount: number;
  lastReadIso: string;
  variant?: 'default' | 'warm';
  onMarkAllRead: () => void;
  onNavigateModule: (module: AppModule) => void;
  onSelectNotification?: (item: ActivityNotificationItem) => void;
  onNotify?: (type: 'success' | 'error', message: string) => void;
}

function getModuleVisual(module: ActivityModuleKey): {
  icon: React.FC<{ className?: string }>;
  badgeClass: string;
  iconBgClass: string;
} {
  switch (module) {
    case 'orders':
      return {
        icon: ClipboardList,
        badgeClass: 'bg-[#eef2fb] text-[#2563eb] border-[#cbd7f0]',
        iconBgClass: 'bg-[#2563eb] text-white',
      };
    case 'summary':
      return {
        icon: BarChart3,
        badgeClass: 'bg-[#eff6ff] text-[#1d4ed8] border-[#bfdbfe]',
        iconBgClass: 'bg-[#1d4ed8] text-white',
      };
    case 'bonus':
      return {
        icon: Award,
        badgeClass: 'bg-[#fef3c7] text-[#b45309] border-[#fde68a]',
        iconBgClass: 'bg-[#d97706] text-white',
      };
    case 'schedule':
      return {
        icon: CalendarDays,
        badgeClass: 'bg-[#ecfdf5] text-[#047857] border-[#a7f3d0]',
        iconBgClass: 'bg-[#059669] text-white',
      };
    case 'customer_care':
      return {
        icon: Gift,
        badgeClass: 'bg-[#f3ece2] text-[#70441e] border-[#e0cdb5]',
        iconBgClass: 'bg-[#70441e] text-white',
      };
    case 'inventory':
      return {
        icon: QrCode,
        badgeClass: 'bg-[#ecfeff] text-[#0e7490] border-[#a5f3fc]',
        iconBgClass: 'bg-[#0891b2] text-white',
      };
    case 'promotions':
      return {
        icon: Tag,
        badgeClass: 'bg-[#fff1f2] text-[#be123c] border-[#fecdd3]',
        iconBgClass: 'bg-[#e11d48] text-white',
      };
    case 'contacts':
      return {
        icon: Contact,
        badgeClass: 'bg-[#eef2ff] text-[#3730a3] border-[#c7d2fe]',
        iconBgClass: 'bg-[#4f46e5] text-white',
      };
    case 'file_archive':
      return {
        icon: FolderArchive,
        badgeClass: 'bg-[#f0fdf4] text-[#166534] border-[#bbf7d0]',
        iconBgClass: 'bg-[#16a34a] text-white',
      };
    case 'reminders':
      return {
        icon: BellRing,
        badgeClass: 'bg-[#eff6ff] text-[#2563eb] border-[#bfdbfe]',
        iconBgClass: 'bg-[#2563eb] text-white',
      };
    case 'accounts':
      return {
        icon: Users,
        badgeClass: 'bg-[#f5f3ff] text-[#6d28d9] border-[#ddd6fe]',
        iconBgClass: 'bg-[#7c3aed] text-white',
      };
    default:
      return {
        icon: Bell,
        badgeClass: 'bg-[#f1f5f9] text-[#334155] border-[#cbd5e1]',
        iconBgClass: 'bg-[#334155] text-white',
      };
  }
}

function formatRelativeTimeVN(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'Vừa xong';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} giờ trước`;
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${hh}:${mm} · ${dd}/${mo}`;
}

export const NotificationCenter: React.FC<NotificationCenterProps> = ({
  currentUser,
  items,
  unreadCount,
  lastReadIso,
  variant = 'default',
  onMarkAllRead,
  onNavigateModule,
  onSelectNotification,
  onNotify,
}) => {
  const [open, setOpen] = useState(false);
  const [pushStatus, setPushStatus] = useState<PushEnvironmentStatus | null>(null);
  const [isTogglingPush, setIsTogglingPush] = useState(false);
  const [testCountdown, setTestCountdown] = useState<number | null>(null);
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [filterModule, setFilterModule] = useState<'all' | 'shift_reg' | ActivityModuleKey>('all');
  const containerRef = useRef<HTMLDivElement>(null);
  const countdownIntervalRef = useRef<number | null>(null);

  useEffect(() => {
    void getPushEnvironmentStatus().then(setPushStatus);
    return () => {
      if (countdownIntervalRef.current !== null) {
        window.clearInterval(countdownIntervalRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    void getPushEnvironmentStatus().then(async (status) => {
      setPushStatus(status);
      if (status.permission === 'granted' && !status.isBackgroundPushActive && status.hasInAppOnlyFallback) {
        await syncPushSubscriptionOnSession(currentUser);
        const refreshed = await getPushEnvironmentStatus();
        setPushStatus(refreshed);
      }
    });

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
  }, [open, currentUser]);

  const filteredItems = useMemo(() => {
    if (filterModule === 'all') return items;
    if (filterModule === 'shift_reg') {
      return items.filter(
        (item) =>
          item.module === 'schedule' &&
          (item.moduleLabel === 'Đăng kí ca' || /đăng kí ca|đăng ký ca/i.test(item.actionText))
      );
    }
    return items.filter((item) => item.module === filterModule);
  }, [items, filterModule]);

  const handleToggleOpen = () => {
    setOpen((prev) => !prev);
  };

  const handleTogglePush = async () => {
    if (isTogglingPush) return;
    setIsTogglingPush(true);
    try {
      if (pushStatus?.isBackgroundPushActive) {
        await disableWebPushNotifications(currentUser);
        const next = await getPushEnvironmentStatus();
        setPushStatus(next);
        onNotify?.('success', 'Đã tắt thông báo đẩy trên thiết bị này.');
      } else {
        const res = await enableWebPushNotifications(currentUser);
        const next = await getPushEnvironmentStatus();
        setPushStatus(next);
        onNotify?.(res.ok ? 'success' : 'error', res.message);
      }
    } finally {
      setIsTogglingPush(false);
    }
  };

  const handleSendBackgroundTest = () => {
    if (isSendingTest || testCountdown !== null) return;
    setTestCountdown(5);
    setIsSendingTest(true);
    onNotify?.(
      'success',
      'Đã hẹn gửi tin đẩy nền sau 5 giây — bạn có thể thoát app hoặc khóa màn hình ngay!'
    );

    let remaining = 5;
    countdownIntervalRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining > 0) {
        setTestCountdown(remaining);
        return;
      }
      if (countdownIntervalRef.current !== null) {
        window.clearInterval(countdownIntervalRef.current);
        countdownIntervalRef.current = null;
      }
      setTestCountdown(null);
    }, 1000);

    // Fire immediately with server-side 5000ms delay so locking/closing the phone won't suspend dispatch
    void sendRealBackgroundTestPush(currentUser, 5000)
      .then((res) => {
        onNotify?.(res.ok ? 'success' : 'error', res.message);
        void getPushEnvironmentStatus().then(setPushStatus);
      })
      .finally(() => {
        if (countdownIntervalRef.current !== null) {
          window.clearInterval(countdownIntervalRef.current);
          countdownIntervalRef.current = null;
        }
        setTestCountdown(null);
        setIsSendingTest(false);
      });
  };

  const handleItemClick = (item: ActivityNotificationItem) => {
    onMarkAllRead();
    setOpen(false);
    if (onSelectNotification) {
      onSelectNotification(item);
      return;
    }
    if (item.module !== 'accounts' && item.module !== 'home') {
      onNavigateModule(item.module);
    }
  };

  const isWarm = variant === 'warm';
  const pushActive = Boolean(pushStatus?.isBackgroundPushActive);
  const inAppOnly = Boolean(pushStatus?.hasInAppOnlyFallback);
  const deviceCount = pushStatus?.cloudDeviceCount || 0;

  if (currentUser.role !== 'admin') {
    return null;
  }

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={handleToggleOpen}
        aria-label="Thông báo hoạt động & Thông báo đẩy"
        title={
          pushActive
            ? 'Thông báo đẩy nền đang bật (tắt app vẫn nhận)'
            : inAppOnly
            ? 'Chỉ nhận thông báo khi mở app (nhấn để bật đẩy nền)'
            : 'Thông báo hoạt động (Nhấn để bật thông báo đẩy)'
        }
        className={`relative inline-flex items-center justify-center min-h-[36px] min-w-[36px] sm:min-h-[40px] sm:min-w-[40px] rounded-xl border transition-colors cursor-pointer shrink-0 ${
          isWarm
            ? open
              ? 'border-[#6b3f1a] bg-[#f3ece2] text-[#6b3f1a]'
              : 'border-[#e5dacb] bg-white hover:bg-[#f3ece2] text-[#5b4b3c]'
            : open
            ? 'border-[#2563eb] bg-[#eef2fb] text-[#2563eb]'
            : 'border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[#475569]'
        }`}
      >
        {pushActive ? (
          <BellRing className="w-4 h-4 text-[#2563eb]" />
        ) : (
          <Bell className="w-4 h-4" />
        )}

        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#dc2626] text-white text-[10px] font-extrabold leading-none inline-flex items-center justify-center shadow-xs ring-2 ring-white tabular-nums">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}

        {unreadCount === 0 && pushActive && (
          <span
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#16a34a] ring-2 ring-white"
          />
        )}

        {unreadCount === 0 && !pushActive && inAppOnly && (
          <span
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#d97706] ring-2 ring-white"
          />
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
            aria-label="Trung tâm thông báo hoạt động"
            className="fixed sm:absolute inset-x-2.5 top-14 sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 z-50 w-auto sm:w-[420px] max-h-[82vh] sm:max-h-[580px] flex flex-col rounded-2xl border border-[#e2e8f0] bg-white shadow-[0_20px_50px_rgba(15,23,42,0.18)] overflow-hidden"
          >
            {/* Header */}
            <div className="px-4 py-3 border-b border-[#e2e8f0] bg-[#f8fafc] flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-[14.5px] font-extrabold text-[#0f172a] truncate">
                    Thông báo nhập liệu
                  </h2>
                  {unreadCount > 0 && (
                    <span className="inline-flex items-center rounded-md bg-[#fee2e2] px-1.5 py-0.5 text-[10.5px] font-bold text-[#b91c1c] tabular-nums">
                      {unreadCount} mới
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#64748b] truncate">
                  Chỉ Admin xem · Lịch sử tự động xóa sau 3 ngày
                </p>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={onMarkAllRead}
                    title="Đánh dấu tất cả là đã đọc"
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold text-[#2563eb] hover:bg-[#eef2fb] transition-colors cursor-pointer"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>Đã đọc</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Đóng thông báo"
                  className="p-1.5 rounded-lg text-[#64748b] hover:bg-[#e2e8f0]/60 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Push Notification Control Banner */}
            <div className="px-3.5 py-2.5 border-b border-[#e2e8f0] bg-white shrink-0 space-y-2">
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                      pushActive
                        ? 'bg-[#dcfce7] text-[#15803d]'
                        : inAppOnly
                        ? 'bg-[#fef3c7] text-[#b45309]'
                        : 'bg-[#eef2fb] text-[#2563eb]'
                    }`}
                  >
                    {pushActive ? (
                      <BellRing className="w-4 h-4" />
                    ) : inAppOnly ? (
                      <AlertTriangle className="w-4 h-4" />
                    ) : (
                      <BellOff className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-bold text-[#0f172a] leading-tight truncate">
                      {pushActive
                        ? 'Đẩy nền đang bật (tắt app vẫn nhận)'
                        : inAppOnly
                        ? 'Chỉ báo khi mở app'
                        : 'Thông báo đẩy chưa bật'}
                    </p>
                    <p className="text-[11px] text-[#64748b] leading-tight truncate">
                      {pushActive
                        ? deviceCount > 0
                          ? `${deviceCount} thiết bị HT23 đang nhận tin đẩy nền`
                          : 'Đã kết nối kênh đẩy nền về thiết bị'
                        : inAppOnly
                        ? 'Chưa kết nối đẩy nền — bấm Bật đẩy để nhận khi khóa máy'
                        : 'Bật để nhận tin đẩy kể cả khi tắt app'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {pushActive && (
                    <button
                      type="button"
                      onClick={handleSendBackgroundTest}
                      disabled={isSendingTest || testCountdown !== null}
                      title="Gửi tin đẩy thật sau 5 giây để bạn khóa màn hình / thoát app kiểm tra"
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#f1f5f9] px-2 py-1.5 text-[11px] font-semibold text-[#334155] cursor-pointer disabled:opacity-60 whitespace-nowrap tabular-nums"
                    >
                      {isSendingTest ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Send className="w-3 h-3" />
                      )}
                      <span>
                        {testCountdown !== null ? `${testCountdown}s...` : 'Thử (5s)'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleTogglePush()}
                    disabled={isTogglingPush}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[11.5px] font-bold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap ${
                      pushActive
                        ? 'border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[#be123c]'
                        : 'bg-[#2563eb] hover:bg-[#1d4ed8] text-white shadow-xs'
                    }`}
                  >
                    {isTogglingPush && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{pushActive ? 'Tắt đẩy' : 'Bật đẩy'}</span>
                  </button>
                </div>
              </div>

              {testCountdown !== null && (
                <div className="rounded-lg bg-[#ecfdf5] border border-[#a7f3d0] px-2.5 py-2 text-[11px] text-[#065f46] flex items-start gap-1.5 leading-snug">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#059669]" />
                  <span>
                    Hãy <strong>thoát ra màn hình chính hoặc khóa màn hình</strong> ngay — tin đẩy nền sẽ tới sau{' '}
                    <strong className="tabular-nums">{testCountdown} giây</strong>.
                  </span>
                </div>
              )}

              {pushStatus?.needsIosHomeScreenInstall && (
                <div className="rounded-lg bg-[#eff6ff] border border-[#bfdbfe] px-2.5 py-2 text-[11px] text-[#1e3a8a] flex items-start gap-1.5 leading-snug">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#2563eb]" />
                  <span>
                    Trên iPhone/iPad: bấm nút <strong>Chia sẻ</strong> ở Safari →{' '}
                    <strong>Thêm vào MH chính</strong>, sau đó mở app từ màn hình chính để nhận thông báo đẩy khi tắt app.
                  </span>
                </div>
              )}

              {pushStatus?.isAndroidDevice && pushActive && (
                <div className="rounded-lg bg-[#f8fafc] border border-[#e2e8f0] px-2.5 py-1.5 text-[10.5px] text-[#475569] flex items-start gap-1.5 leading-snug">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#64748b]" />
                  <span>
                    Android (Samsung/Xiaomi/Oppo): nếu tắt màn hình không hiện tin, hãy vào Cài đặt ứng dụng Chrome → Pin chọn{' '}
                    <strong>Không hạn chế</strong> và bật <strong>Thông báo</strong>.
                  </span>
                </div>
              )}

              {pushStatus?.permission === 'denied' && (
                <div className="rounded-lg bg-[#fff1f2] border border-[#fecdd3] px-2.5 py-2 text-[11px] text-[#be123c] flex items-start gap-1.5 leading-snug">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    Quyền thông báo đang bị trình duyệt chặn. Hãy bật lại trong phần Cài đặt trang web.
                  </span>
                </div>
              )}
            </div>

            {/* Module Quick Filter */}
            <div className="px-3 py-2 border-b border-[#f1f5f9] bg-[#f8fafc]/70 flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'shift_reg', label: 'Đăng kí ca' },
                  { id: 'orders', label: 'Đơn đặt' },
                  { id: 'summary', label: 'Báo cáo' },
                  { id: 'bonus', label: 'Thưởng' },
                  { id: 'schedule', label: 'Phân ca' },
                ] as const
              ).map((tab) => {
                const active = filterModule === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilterModule(tab.id)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                      active
                        ? 'bg-[#2563eb] text-white'
                        : 'bg-white border border-[#e2e8f0] text-[#475569] hover:text-[#0f172a]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Activity Feed List */}
            <div className="flex-1 overflow-y-auto divide-y divide-[#f1f5f9]">
              {filteredItems.length === 0 ? (
                <div className="py-12 px-5 text-center">
                  <div className="w-11 h-11 rounded-2xl bg-[#f1f5f9] text-[#94a3b8] mx-auto flex items-center justify-center mb-2.5">
                    <Bell className="w-5 h-5" />
                  </div>
                  <p className="text-[13px] font-bold text-[#334155]">
                    Chưa có hoạt động nhập liệu nào
                  </p>
                  <p className="mt-1 text-[11.5px] text-[#64748b]">
                    Khi nhân viên thêm, sửa, xóa hoặc nhập file (trừ thao tác của Admin, CSKH và Kiểm kê), thông báo sẽ hiện ngay tại đây.
                  </p>
                </div>
              ) : (
                filteredItems.map((item) => {
                  const visual = getModuleVisual(item.module);
                  const ModIcon = visual.icon;
                  const isUnread =
                    (!lastReadIso || item.createdAtIso > lastReadIso) &&
                    item.actorCode.toUpperCase() !== currentUser.code.toUpperCase();
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleItemClick(item)}
                      className={`w-full text-left px-3.5 py-2.5 flex items-start gap-2.5 transition-colors cursor-pointer ${
                        isUnread
                          ? 'bg-[#eff6ff]/65 hover:bg-[#eff6ff]'
                          : 'bg-white hover:bg-[#f8fafc]'
                      }`}
                    >
                      <div
                        className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${visual.iconBgClass}`}
                      >
                        <ModIcon className="w-4 h-4" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[12.5px] font-extrabold text-[#0f172a] truncate">
                              {item.actorName}
                            </span>
                            <span className="font-mono-code text-[10.5px] font-semibold text-[#64748b] shrink-0">
                              ({item.actorCode})
                            </span>
                          </div>
                          <span className="text-[10.5px] font-medium text-[#94a3b8] whitespace-nowrap shrink-0 tabular-nums">
                            {formatRelativeTimeVN(item.createdAtIso)}
                          </span>
                        </div>

                        <p className="mt-0.5 text-[12px] font-semibold text-[#1e293b] leading-snug">
                          {item.actionText}
                        </p>

                        {item.detail && (
                          <p className="mt-0.5 text-[11px] text-[#64748b] leading-snug line-clamp-2">
                            {item.detail}
                          </p>
                        )}

                        <div className="mt-1.5 flex items-center gap-1.5">
                          <span
                            className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${visual.badgeClass}`}
                          >
                            {item.moduleLabel}
                          </span>
                          {isUnread && (
                            <span className="inline-block w-1.5 h-1.5 rounded-full bg-[#2563eb]" />
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
