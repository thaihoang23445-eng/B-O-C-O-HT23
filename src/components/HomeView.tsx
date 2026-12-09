import React from 'react';
import {
  ArrowRight,
  Award,
  BarChart3,
  CalendarDays,
  ClipboardList,
  Gift,
  KeyRound,
  LogOut,
  RefreshCw,
  Shield,
  Users,
} from 'lucide-react';
import type { AppModule, OrderRecord } from '../types/order';
import type { AuthUser } from '../types/auth';
import type { HT23ReportData } from '../services/reportApi';
import { PWAInstallButton } from './PWAInstallButton';

interface HomeViewProps {
  currentUser: AuthUser;
  orders: OrderRecord[];
  staffList: string[];
  reportData: HT23ReportData;
  bonusTotalReward: number;
  isSyncing: boolean;
  onSelectModule: (module: AppModule) => void;
  onRefresh: () => void;
  onOpenAccountManager: () => void;
  onOpenChangePassword: () => void;
  onLogout: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  currentUser,
  isSyncing,
  onSelectModule,
  onRefresh,
  onOpenAccountManager,
  onOpenChangePassword,
  onLogout,
}) => {
  const modules: Array<{
    id: AppModule;
    index: string;
    title: string;
    subtitle: string;
    highlights: string[];
    actionLabel: string;
    icon: React.FC<{ className?: string }>;
    iconBg: string;
    iconText: string;
    hoverBorder: string;
    hoverArrow: string;
    dashColor: string;
    featured?: boolean;
  }> = [
    {
      id: 'summary',
      index: '01',
      title: 'Báo cáo tổng hợp',
      subtitle:
        'Theo dõi bức tranh doanh thu toàn cửa hàng theo ngày, tuần và tháng.',
      highlights: [
        'Doanh số & tiến độ đạt target',
        'Xếp hạng nhân viên & nhóm hàng',
        'Tổng hợp chỉ tiêu KPI cửa hàng',
      ],
      actionLabel: 'Xem báo cáo',
      icon: BarChart3,
      iconBg: 'bg-[#eff6ff]',
      iconText: 'text-[#1d4ed8]',
      hoverBorder: 'hover:border-[#93c5fd]',
      hoverArrow: 'group-hover:bg-[#1d4ed8] group-hover:text-white',
      dashColor: 'text-[#2563eb]',
    },
    {
      id: 'bonus',
      index: '02',
      title: 'Báo cáo thưởng',
      subtitle:
        'Tổng hợp các khoản thưởng bán hàng và nhập liệu phiếu phát sinh.',
      highlights: [
        'Thưởng Combo & thưởng Bill',
        'Báo cáo VNTT, TTP & chỉ tiêu KPI',
        'Nhập liệu Voucher SN & Thu cũ mới',
      ],
      actionLabel: 'Xem thưởng',
      icon: Award,
      iconBg: 'bg-[#fef3c7]',
      iconText: 'text-[#b45309]',
      hoverBorder: 'hover:border-[#fcd34d]',
      hoverArrow: 'group-hover:bg-[#d97706] group-hover:text-white',
      dashColor: 'text-[#d97706]',
    },
    {
      id: 'orders',
      index: '03',
      title: 'Theo dõi đặt hàng',
      subtitle:
        'Quản lý trọn quy trình từ lúc nhận đơn đến khi giao hàng cho khách.',
      highlights: [
        'Nhập nhanh đơn đặt hàng mới',
        'Cập nhật trạng thái có hàng & trả trước',
        'Theo dõi ngày hẹn & bàn giao khách',
      ],
      actionLabel: 'Mở đơn đặt hàng',
      icon: ClipboardList,
      iconBg: 'bg-[#243b70]',
      iconText: 'text-white',
      hoverBorder: 'border-[#bfd0ec] hover:border-[#243b70]',
      hoverArrow: 'group-hover:bg-[#243b70] group-hover:text-white',
      dashColor: 'text-[#243b70]',
      featured: true,
    },
    {
      id: 'schedule',
      index: '04',
      title: 'Lịch làm việc',
      subtitle:
        'Sắp xếp ca trực trực quan theo tuần và toàn tháng cho đội ngũ cửa hàng.',
      highlights: [
        'Phân ca sáng, ca chiều, nghỉ & full ca',
        'Đăng kí ca làm việc theo tuần',
        'Danh sách nhân sự trực từng ca',
      ],
      actionLabel: 'Mở lịch phân ca',
      icon: CalendarDays,
      iconBg: 'bg-[#ecfdf5]',
      iconText: 'text-[#047857]',
      hoverBorder: 'hover:border-[#6ee7b7]',
      hoverArrow: 'group-hover:bg-[#059669] group-hover:text-white',
      dashColor: 'text-[#059669]',
    },
    {
      id: 'customer_care',
      index: '05',
      title: 'Chăm sóc khách hàng',
      subtitle:
        'Chăm sóc sinh nhật khách hàng HT23 theo ngày, lịch tháng và hạng thẻ.',
      highlights: [
        'Khách sinh nhật hôm nay & mẫu tin nhắn',
        'Lịch sinh nhật trực quan theo tháng 12',
        'Danh sách khách hàng, doanh số & hạng thẻ',
      ],
      actionLabel: 'Mở chăm sóc KH',
      icon: Gift,
      iconBg: 'bg-[#f3ece2]',
      iconText: 'text-[#70441e]',
      hoverBorder: 'hover:border-[#cbb090]',
      hoverArrow: 'group-hover:bg-[#70441e] group-hover:text-white',
      dashColor: 'text-[#8b5425]',
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#f8fafc] text-[#0f172a]">
      <div className="w-full flex-1 flex flex-col px-3 sm:px-6 lg:px-8 py-3 sm:py-7">
        {/* Top Bar */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3 sm:mb-7 shrink-0">
          <div className="min-w-0">
            <p className="text-[10px] md:text-[13px] font-semibold uppercase tracking-[0.11em] sm:tracking-[0.14em] text-[#64748b] truncate">
              HT23 · 102 QUANG TRUNG · QUẢN LÝ CỬA HÀNG
            </p>
            <h1 className="mt-0.5 sm:mt-1 text-[18px] sm:text-[26px] md:text-[38px] font-extrabold tracking-[-0.025em] text-[#0f172a] leading-tight">
              Chọn phân hệ làm việc
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
            <div className="inline-flex items-center gap-1.5 sm:gap-2 rounded-xl border border-[#e2e8f0] bg-white px-2 sm:px-3 min-h-[36px] sm:min-h-[40px]">
              <span
                className={`inline-flex items-center gap-1 rounded-md px-1.5 sm:px-2 py-0.5 text-[10px] md:text-[11.5px] font-bold ${
                  currentUser.role === 'admin'
                    ? 'bg-[#eef2fb] text-[#243b70]'
                    : 'bg-[#f1f5f9] text-[#475569]'
                }`}
              >
                {currentUser.role === 'admin' && <Shield className="w-3 h-3 shrink-0" />}
                {currentUser.role === 'admin' ? 'Quản lý' : 'Nhân viên'}
              </span>
              <span className="text-[11.5px] md:text-[13.5px] font-bold text-[#0f172a] truncate max-w-[125px] sm:max-w-[180px]">
                {currentUser.name}
              </span>
              <span className="hidden md:inline font-mono-code text-[11.5px] text-[#64748b]">
                ({currentUser.code})
              </span>
            </div>

            {currentUser.role === 'admin' && (
              <button
                type="button"
                onClick={onOpenAccountManager}
                title="Quản lý tài khoản & phân quyền"
                className="inline-flex items-center justify-center gap-1.5 min-h-[36px] sm:min-h-[40px] px-2.5 sm:px-3.5 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] text-[11.5px] md:text-[13.5px] font-bold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span>Tài khoản</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenChangePassword}
              title="Đổi mật khẩu"
              aria-label="Đổi mật khẩu"
              className="inline-flex items-center justify-center min-h-[36px] min-w-[36px] sm:min-h-[40px] sm:min-w-[40px] rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[#475569] transition-colors cursor-pointer shrink-0"
            >
              <KeyRound className="w-4 h-4" />
            </button>

            <PWAInstallButton />

            <button
              type="button"
              onClick={onRefresh}
              disabled={isSyncing}
              title="Đồng bộ dữ liệu mới nhất"
              aria-label="Đồng bộ dữ liệu"
              className="inline-flex items-center justify-center gap-1.5 min-h-[36px] min-w-[36px] sm:min-h-[40px] sm:min-w-[40px] sm:px-3.5 rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[12.5px] md:text-[14.5px] font-semibold text-[#475569] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span className="hidden md:inline">Đồng bộ</span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              title="Đăng xuất"
              aria-label="Đăng xuất"
              className="inline-flex items-center justify-center gap-1.5 min-h-[36px] min-w-[36px] sm:min-h-[40px] sm:min-w-[40px] sm:px-3 rounded-xl border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[12px] md:text-[13.5px] font-semibold text-[#be123c] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span className="hidden md:inline">Thoát</span>
            </button>
          </div>
        </header>

        {/* Full-Height 5 Equal-Sized Module Cards (Compact horizontal rows on mobile) */}
        <section
          aria-label="Danh mục chức năng"
          className="flex-1 flex flex-col"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 sm:auto-rows-fr gap-2 sm:gap-4 xl:gap-5 flex-1">
            {modules.map((mod) => {
              const Icon = mod.icon;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => onSelectModule(mod.id)}
                  className={`group w-full sm:h-full text-left flex flex-row sm:flex-col items-center sm:items-stretch justify-between gap-3 sm:gap-0 rounded-xl sm:rounded-2xl border bg-white px-3.5 py-3 sm:p-5 xl:p-6 shadow-[0_1px_3px_rgba(15,23,42,0.03)] hover:shadow-[0_12px_32px_rgba(15,23,42,0.07)] hover:-translate-y-0.5 active:scale-[0.99] transition-all duration-200 cursor-pointer sm:min-h-[340px] ${
                    mod.featured
                      ? 'border-[#bfd0ec] ring-1 ring-[#243b70]/10 hover:border-[#243b70]'
                      : `border-[#e2e8f0] ${mod.hoverBorder}`
                  }`}
                >
                  <div className="w-full flex flex-row sm:flex-col items-center sm:items-stretch flex-1 min-w-0 gap-3 sm:gap-0">
                    {/* Top Row: Icon + Quiet Index */}
                    <div className="sm:w-full flex items-center sm:items-start justify-between gap-3 shrink-0 sm:shrink">
                      <div
                        className={`w-11 h-11 sm:w-13 sm:h-13 xl:w-14 xl:h-14 rounded-xl sm:rounded-2xl flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 ${mod.iconBg} ${mod.iconText}`}
                      >
                        <Icon className="w-5 h-5 sm:w-6 sm:h-6 xl:w-7 xl:h-7" />
                      </div>
                      <span className="hidden sm:inline text-[14px] xl:text-[15px] font-bold text-[#cbd5e1] group-hover:text-[#64748b] tabular-nums transition-colors shrink-0">
                        {mod.index}
                      </span>
                    </div>

                    {/* Mobile Compact Title + 1-line Subtitle */}
                    <div className="sm:hidden min-w-0 flex-1">
                      <h2 className="text-[15px] font-extrabold text-[#0f172a] tracking-[-0.02em] leading-snug truncate">
                        {mod.title}
                      </h2>
                      <p className="mt-0.5 text-[11.5px] text-[#64748b] leading-snug line-clamp-1">
                        {mod.subtitle}
                      </p>
                    </div>

                    {/* Desktop Title & Shared Subtitle (aligned rails across all 5 cards) */}
                    <h2 className="hidden sm:flex sm:items-start mt-5 xl:mt-6 sm:min-h-[54px] xl:min-h-[64px] text-[19px] lg:text-[18.5px] xl:text-[22px] 2xl:text-[24px] font-extrabold text-[#0f172a] tracking-[-0.02em] group-hover:text-[#243b70] transition-colors leading-snug">
                      {mod.title}
                    </h2>
                    <p className="hidden sm:block mt-2 sm:min-h-[66px] xl:min-h-[74px] text-[12.5px] lg:text-[13px] xl:text-[14.5px] text-[#64748b] leading-relaxed">
                      {mod.subtitle}
                    </p>

                    {/* Key Capabilities List (Desktop/Tablet) */}
                    <ul className="hidden sm:block w-full mt-5 pt-4 border-t border-[#f1f5f9] space-y-2.5 flex-1">
                      {mod.highlights.map((item) => (
                        <li
                          key={item}
                          className="flex items-start gap-2 text-[12px] lg:text-[13px] xl:text-[14.5px] font-medium text-[#334155]"
                        >
                          <span
                            aria-hidden="true"
                            className={`font-bold leading-snug shrink-0 ${mod.dashColor}`}
                          >
                            –
                          </span>
                          <span className="leading-snug">{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Bottom Direct Action Bar (Compact Arrow on Mobile) */}
                  <div className="sm:w-full sm:mt-6 sm:pt-4 sm:border-t sm:border-[#f1f5f9] flex items-center justify-between gap-2.5 shrink-0">
                    <span className="hidden sm:inline text-[12.5px] lg:text-[13px] xl:text-[14.5px] font-bold text-[#243b70] truncate">
                      {mod.actionLabel}
                    </span>
                    <span
                      className={`inline-flex items-center justify-center w-8 h-8 xl:w-9 xl:h-9 rounded-full bg-[#f1f5f9] text-[#475569] transition-colors shrink-0 ${mod.hoverArrow}`}
                    >
                      <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
