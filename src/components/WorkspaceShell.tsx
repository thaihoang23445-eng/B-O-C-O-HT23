import React, { useState } from 'react';
import {
  Award,
  BarChart3,
  BellRing,
  Calculator,
  CalendarDays,
  ChevronDown,
  ClipboardList,
  Contact,
  FileSpreadsheet,
  FolderArchive,
  Gift,
  KeyRound,
  LayoutGrid,
  LogOut,
  Menu,
  QrCode,
  RefreshCw,
  Scale,
  Shield,
  ShieldCheck,
  Tag,
  Users,
  X,
} from 'lucide-react';
import type { AppModule } from '../types/order';
import type { AuthUser, ControllableModuleId } from '../types/auth';
import { PWAInstallButton } from './PWAInstallButton';

interface WorkspaceShellProps {
  activeModule: AppModule;
  currentUser: AuthUser;
  canManageAccounts?: boolean;
  canAccessGoogleSheet?: boolean;
  allowedModules?: ControllableModuleId[];
  unreturnedOrderCount: number;
  activeReminderCount?: number;
  isSyncing: boolean;
  notificationBell?: React.ReactNode;
  onSelectModule: (module: AppModule) => void;
  onPrefetchModule?: (module: AppModule) => void;
  onRefresh: () => void;
  onOpenAccountManager: () => void;
  onOpenChangePassword: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}

export const SIDEBAR_MODULES: Array<{
  id: ControllableModuleId;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'summary', label: 'Báo cáo tổng hợp', icon: BarChart3 },
  { id: 'bonus', label: 'Báo cáo thưởng', icon: Award },
  { id: 'orders', label: 'Theo dõi đặt hàng', icon: ClipboardList },
  { id: 'schedule', label: 'Lịch làm việc', icon: CalendarDays },
  { id: 'customer_care', label: 'Chăm sóc khách hàng', icon: Gift },
  { id: 'inventory', label: 'Kiểm kê hàng', icon: QrCode },
  { id: 'promotions', label: 'CTKM, Hậu mãi, Quy định', icon: Tag },
  { id: 'gold_calc', label: 'Tính trọng lượng & hao vàng', icon: Scale },
  { id: 'contacts', label: 'Thông tin liên hệ', icon: Contact },
  { id: 'file_archive', label: 'Lưu trữ file', icon: FolderArchive },
  { id: 'reminders', label: 'Nhắc nhở', icon: BellRing },
  { id: 'shift_close', label: 'Kết ca', icon: Calculator },
];

function getInitials(name: string): string {
  const parts = (name || 'HT').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'HT';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export const WorkspaceShell: React.FC<WorkspaceShellProps> = ({
  activeModule,
  currentUser,
  canManageAccounts,
  canAccessGoogleSheet,
  allowedModules,
  unreturnedOrderCount,
  activeReminderCount = 0,
  isSyncing,
  notificationBell,
  onSelectModule,
  onPrefetchModule,
  onRefresh,
  onOpenAccountManager,
  onOpenChangePassword,
  onLogout,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const canAdminManage = canManageAccounts ?? currentUser.role === 'admin';
  const canOpenGoogleSheet = canAccessGoogleSheet ?? canAdminManage;
  const visibleSidebarModules = allowedModules
    ? SIDEBAR_MODULES.filter((mod) => allowedModules.includes(mod.id))
    : SIDEBAR_MODULES;

  const handleNavClick = (mod: AppModule) => {
    onSelectModule(mod);
    setMobileMenuOpen(false);
  };

  const handlePrefetch = (mod: AppModule) => {
    onPrefetchModule?.(mod);
  };

  const renderSidebarNav = () => (
    <nav aria-label="Danh mục chức năng chính" className="flex flex-col gap-1.5 p-2.5">
      {/* Start / Overview Item */}
      <button
        type="button"
        onClick={() => handleNavClick('home')}
        className={`group w-full min-h-[42px] flex items-center justify-between gap-2 px-2.5 py-2.5 rounded-[10px] text-left transition-colors cursor-pointer ${
          activeModule === 'home'
            ? 'bg-[#eff6ff] text-[#2563eb] font-semibold'
            : 'text-[#334155] hover:bg-[#f4f7fb] hover:text-[#0f172a] font-medium'
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <LayoutGrid
            className={`w-[16px] h-[16px] shrink-0 transition-colors ${
              activeModule === 'home'
                ? 'text-[#2563eb]'
                : 'text-[#64748b] group-hover:text-[#2563eb]'
            }`}
          />
          <span className="text-[13px] leading-[1.35]">
            Tổng quan
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform ${
            activeModule === 'home' ? 'text-[#2563eb] rotate-180' : 'text-[#94a3b8]'
          }`}
        />
      </button>

      {/* Subtle Divider */}
      <div className="my-1 border-t border-[#eef2f7]" />

      {/* Main Modules List (filtered by account's allowedModules) */}
      <div className="flex flex-col gap-2 pl-1.5 border-l border-[#edf2f7] ml-1.5">
        {visibleSidebarModules.map((mod) => {
          const Icon = mod.icon;
          const isActive = activeModule === mod.id;
          return (
            <button
              key={mod.id}
              type="button"
              onClick={() => handleNavClick(mod.id)}
              onMouseEnter={() => handlePrefetch(mod.id)}
              onPointerDown={() => handlePrefetch(mod.id)}
              onFocus={() => handlePrefetch(mod.id)}
              title={mod.label}
              className={`group w-full min-h-[42px] flex items-center justify-between gap-2 px-2.5 py-2.5 rounded-[10px] text-left transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#eff6ff] text-[#2563eb] font-semibold'
                  : 'text-[#334155] hover:bg-[#f4f7fb] hover:text-[#0f172a] font-medium'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`w-[16px] h-[16px] shrink-0 transition-colors ${
                    isActive
                      ? 'text-[#2563eb]'
                      : 'text-[#64748b] group-hover:text-[#2563eb]'
                  }`}
                />
                <span className="text-[13px] leading-[1.35] whitespace-normal">
                  {mod.label}
                </span>
              </span>

              {mod.id === 'orders' && unreturnedOrderCount > 0 && (
                <span
                  className={`text-[11px] font-bold tabular-nums shrink-0 ${
                    isActive ? 'text-[#2563eb]' : 'text-[#64748b]'
                  }`}
                >
                  {unreturnedOrderCount}
                </span>
              )}

              {mod.id === 'reminders' && activeReminderCount > 0 && (
                <span
                  className={`min-w-[20px] h-[20px] px-1.5 rounded-full text-[10.5px] font-extrabold tabular-nums inline-flex items-center justify-center shrink-0 ${
                    isActive
                      ? 'bg-[#2563eb] text-white'
                      : 'bg-[#fef2f2] text-[#dc2626] border border-[#fecaca]'
                  }`}
                >
                  {activeReminderCount > 99 ? '99+' : activeReminderCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Admin / Sheet Management Section */}
      {(canAdminManage || canOpenGoogleSheet) && (
        <>
          <div className="my-1.5 border-t border-[#eef2f7]" />
          <div className="px-2 pt-0.5 pb-1">
            <span className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-[#94a3b8]">
              Quản trị
            </span>
          </div>
          {canOpenGoogleSheet && (
            <button
              type="button"
              onClick={() => handleNavClick('google_sheet')}
              onMouseEnter={() => handlePrefetch('google_sheet')}
              onPointerDown={() => handlePrefetch('google_sheet')}
              onFocus={() => handlePrefetch('google_sheet')}
              title="Xem và chỉnh sửa trang tính Google Sheet trực tiếp trên ứng dụng"
              className={`group w-full min-h-[42px] flex items-center justify-between gap-2 px-2.5 py-2.5 rounded-[10px] text-left transition-colors cursor-pointer ${
                activeModule === 'google_sheet'
                  ? 'bg-[#ecfdf5] text-[#047857] font-semibold'
                  : 'text-[#334155] hover:bg-[#f4f7fb] hover:text-[#0f172a] font-medium'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <FileSpreadsheet
                  className={`w-[16px] h-[16px] shrink-0 transition-colors ${
                    activeModule === 'google_sheet'
                      ? 'text-[#059669]'
                      : 'text-[#64748b] group-hover:text-[#059669]'
                  }`}
                />
                <span className="text-[13px] leading-[1.35] whitespace-normal">
                  Google Sheet
                </span>
              </span>
            </button>
          )}
          {canAdminManage && (
            <button
              type="button"
              onClick={() => handleNavClick('permissions')}
              onMouseEnter={() => handlePrefetch('permissions')}
              onPointerDown={() => handlePrefetch('permissions')}
              onFocus={() => handlePrefetch('permissions')}
              title="Phân quyền chi tiết cho tất cả tài khoản"
              className={`group w-full min-h-[42px] flex items-center justify-between gap-2 px-2.5 py-2.5 rounded-[10px] text-left transition-colors cursor-pointer ${
                activeModule === 'permissions'
                  ? 'bg-[#eff6ff] text-[#2563eb] font-semibold'
                  : 'text-[#334155] hover:bg-[#f4f7fb] hover:text-[#0f172a] font-medium'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <ShieldCheck
                  className={`w-[16px] h-[16px] shrink-0 transition-colors ${
                    activeModule === 'permissions'
                      ? 'text-[#2563eb]'
                      : 'text-[#64748b] group-hover:text-[#2563eb]'
                  }`}
                />
                <span className="text-[13px] leading-[1.35] whitespace-normal">
                  Phân quyền
                </span>
              </span>
            </button>
          )}
        </>
      )}
    </nav>
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#f4f7fb] text-[#0f172a]">
      {/* Fixed Crisp White Top Bar (Data360 Style, zero mobile overlap) */}
      <header className="sticky top-0 z-40 h-12 sm:h-13 bg-white border-b border-[#e5e9f2] px-2 sm:px-3.5 flex items-center justify-between gap-2 shrink-0">
        {/* Left: Mobile Drawer Button + Brand Lockup */}
        <div className="flex items-center gap-2 min-w-0 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label={mobileMenuOpen ? 'Đóng danh mục' : 'Mở danh mục'}
            className="md:hidden inline-flex items-center justify-center gap-1 h-8 px-2 rounded-lg border border-[#e5e9f2] bg-white hover:bg-[#f4f7fb] text-[#2563eb] text-[12px] font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            {mobileMenuOpen ? <X className="w-3.5 h-3.5 shrink-0" /> : <Menu className="w-3.5 h-3.5 shrink-0" />}
            <span>Danh mục</span>
          </button>

          <button
            type="button"
            onClick={() => handleNavClick('home')}
            className="inline-flex items-center gap-2 min-w-0 cursor-pointer group focus:outline-none shrink-0"
          >
            <span className="inline-flex w-7 h-7 sm:w-7.5 sm:h-7.5 rounded-[8px] bg-gradient-to-br from-[#1e40af] via-[#2563eb] to-[#1d4ed8] text-white items-center justify-center shadow-[0_2px_6px_rgba(37,99,235,0.28)] shrink-0 group-hover:brightness-105 transition-all">
              <svg
                className="w-[18px] h-[18px] sm:w-[19px] sm:h-[19px]"
                viewBox="0 0 48 48"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
              >
                <path
                  d="M14.5 11H33.5L41 20.5L24 39.5L7 20.5L14.5 11Z"
                  fill="rgba(255,255,255,0.14)"
                  stroke="#ffffff"
                  strokeWidth="2.4"
                  strokeLinejoin="round"
                />
                <path
                  d="M7 20.5H41"
                  stroke="#f6dc9b"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                />
                <path
                  d="M14.5 11L18.5 20.5L24 39.5L29.5 20.5L33.5 11"
                  stroke="#ffffff"
                  strokeWidth="1.95"
                  strokeLinejoin="round"
                  strokeOpacity="0.95"
                />
                <path
                  d="M18.5 20.5L24 11L29.5 20.5"
                  stroke="#f6dc9b"
                  strokeWidth="1.85"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className="text-[14.5px] sm:text-[16px] font-extrabold tracking-[-0.02em] text-[#0f172a] whitespace-nowrap">
              HT23
            </span>
            <span className="hidden md:inline text-[12px] font-medium text-[#64748b] whitespace-nowrap">
              · 102 Quang Trung
            </span>
          </button>
        </div>

        {/* Right: Clean Utility Actions (Account/Password move into mobile drawer on < sm so icons never overlap) */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {canAdminManage && (
            <button
              type="button"
              onClick={onOpenAccountManager}
              title="Quản lý tài khoản & thêm nhân viên"
              className="hidden sm:inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-lg bg-[#eff6ff] hover:bg-[#dbeafe] text-[#2563eb] text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>Tài khoản</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenChangePassword}
            title="Đổi mật khẩu"
            aria-label="Đổi mật khẩu"
            className="hidden sm:inline-flex items-center justify-center w-8 h-8 rounded-lg text-[#475569] hover:bg-[#f4f7fb] hover:text-[#0f172a] transition-colors cursor-pointer shrink-0"
          >
            <KeyRound className="w-4 h-4" />
          </button>

          {notificationBell}

          <div className="hidden sm:block">
            <PWAInstallButton />
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={isSyncing}
            title="Đồng bộ dữ liệu mới nhất"
            aria-label="Đồng bộ dữ liệu"
            className="inline-flex items-center justify-center gap-1.5 h-8 w-8 sm:w-auto sm:px-2 rounded-lg text-[#475569] hover:bg-[#f4f7fb] hover:text-[#0f172a] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin text-[#2563eb]' : ''}`} />
            <span className="hidden xl:inline text-[12px] font-medium">Đồng bộ</span>
          </button>

          <div className="hidden sm:flex items-center gap-2 pl-2 ml-0.5 border-l border-[#e5e9f2]">
            <span className="w-7.5 h-7.5 rounded-full bg-[#eff6ff] text-[#2563eb] text-[11px] font-bold inline-flex items-center justify-center shrink-0">
              {getInitials(currentUser.name)}
            </span>
            <div className="hidden lg:flex flex-col leading-tight min-w-0">
              <span className="text-[12px] font-semibold text-[#0f172a] whitespace-nowrap">
                {currentUser.name}
              </span>
              <span className="text-[10.5px] font-medium text-[#64748b] inline-flex items-center gap-1">
                {currentUser.role === 'admin' && (
                  <Shield className="w-2.5 h-2.5 text-[#2563eb] shrink-0" />
                )}
                <span>{currentUser.role === 'admin' ? 'Quản lý' : 'Nhân viên'}</span>
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            title="Đăng xuất"
            aria-label="Đăng xuất"
            className="inline-flex items-center justify-center gap-1 h-8 w-8 sm:w-auto sm:px-2 rounded-lg text-[#be123c] hover:bg-[#fff1f2] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span className="hidden xl:inline text-[12px] font-semibold">Thoát</span>
          </button>
        </div>
      </header>

      {/* Main 2-Pane Body: Persistent Left Sidebar + Dynamic Right Content */}
      <div className="flex-1 flex min-h-0 min-w-0">
        {/* Desktop Persistent Left Taskbar (always visible md+) */}
        <aside
          aria-label="Thanh điều hướng trái"
          className="hidden md:flex md:flex-col w-[256px] lg:w-[268px] xl:w-[276px] shrink-0 bg-white border-r border-[#e5e9f2] sticky top-13 h-[calc(100dvh-52px)] overflow-y-auto"
        >
          <div className="flex-1">{renderSidebarNav()}</div>

          {/* Subtle User Footer inside Sidebar */}
          <div className="px-3 py-2.5 border-t border-[#eef2f7] text-[11px] text-[#64748b] flex items-center justify-between gap-2">
            <span className="truncate font-medium text-[#475569]">{currentUser.code}</span>
            <span className="shrink-0 text-[#94a3b8]">HT23</span>
          </div>
        </aside>

        {/* Mobile Slide-Over Sidebar Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden fixed inset-0 top-12 z-40 flex">
            <div
              className="fixed inset-0 top-12 bg-[#0f172a]/35 backdrop-blur-[1px]"
              onClick={() => setMobileMenuOpen(false)}
            />
            <aside
              aria-label="Thanh điều hướng di động"
              className="relative z-10 w-[288px] max-w-[86vw] h-full bg-white border-r border-[#e5e9f2] shadow-xl flex flex-col overflow-y-auto"
            >
              <div className="px-3 py-2.5 border-b border-[#eef2f7] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[12.5px] font-bold text-[#0f172a] leading-snug break-words">
                    {currentUser.name}
                  </p>
                  <p className="text-[11px] text-[#64748b] leading-snug break-words">
                    {currentUser.role === 'admin' ? 'Quản lý' : 'Nhân viên'} · {currentUser.code}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Đóng menu"
                  className="w-7.5 h-7.5 rounded-lg hover:bg-[#f4f7fb] text-[#64748b] inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1">{renderSidebarNav()}</div>

              {/* Mobile-accessible Account & Password Controls */}
              <div className="p-2.5 border-t border-[#eef2f7] flex flex-col gap-1.5 bg-[#fafcff]">
                {canAdminManage && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenAccountManager();
                    }}
                    className="w-full h-9 px-3 rounded-lg bg-[#eff6ff] hover:bg-[#dbeafe] text-[#2563eb] text-[12.5px] font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Users className="w-4 h-4 shrink-0" />
                    <span>Quản lý tài khoản</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenChangePassword();
                  }}
                  className="w-full h-9 px-3 rounded-lg border border-[#e5e9f2] bg-white hover:bg-[#f4f7fb] text-[#334155] text-[12.5px] font-medium inline-flex items-center gap-2 cursor-pointer"
                >
                  <KeyRound className="w-4 h-4 shrink-0 text-[#64748b]" />
                  <span>Đổi mật khẩu</span>
                </button>
                <div className="flex items-center justify-between pt-0.5">
                  <PWAInstallButton />
                </div>
              </div>
            </aside>
          </div>
        )}

        {/* Right Main Content Viewport */}
        <div className="flex-1 min-w-0 flex flex-col bg-[#f4f7fb]">
          {children}
        </div>
      </div>
    </div>
  );
};
