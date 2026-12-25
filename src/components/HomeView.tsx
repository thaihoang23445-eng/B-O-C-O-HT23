import React, { useState } from 'react';
import {
  ArrowRight,
  Award,
  BarChart3,
  CalendarDays,
  ClipboardList,
  Gift,
  KeyRound,
  LogOut,
  QrCode,
  RefreshCw,
  Scale,
  Shield,
  Tag,
  Users,
} from 'lucide-react';
import type { AppModule, OrderRecord } from '../types/order';
import type { AuthUser } from '../types/auth';
import type { HT23ReportData } from '../services/reportApi';
import { PWAInstallButton } from './PWAInstallButton';
import { GoldPriceBoard } from './GoldPriceBoard';

interface HomeViewProps {
  currentUser: AuthUser;
  orders: OrderRecord[];
  staffList: string[];
  reportData: HT23ReportData;
  bonusTotalReward: number;
  isSyncing: boolean;
  notificationBell?: React.ReactNode;
  onSelectModule: (module: AppModule) => void;
  onRefresh: () => void;
  onOpenAccountManager: () => void;
  onOpenChangePassword: () => void;
  onLogout: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  currentUser,
  isSyncing,
  notificationBell,
  onSelectModule,
  onRefresh,
  onOpenAccountManager,
  onOpenChangePassword,
  onLogout,
}) => {
  const [goldRefreshSignal, setGoldRefreshSignal] = useState(0);

  const handleRefreshAll = () => {
    setGoldRefreshSignal((n) => n + 1);
    onRefresh();
  };

  const modules: Array<{
    id: AppModule;
    index: string;
    title: string;
    shortDesc: string;
    subtitle: string;
    icon: React.FC<{ className?: string }>;
    iconBg: string;
    iconText: string;
    hoverBorder: string;
    hoverArrow: string;
    featured?: boolean;
  }> = [
    {
      id: 'summary',
      index: '01',
      title: 'Báo cáo tổng hợp',
      shortDesc: 'Doanh thu, target & KPI',
      subtitle: 'Doanh thu theo ngày, tuần, tháng, xếp hạng nhân viên & KPI.',
      icon: BarChart3,
      iconBg: 'bg-[#eff6ff]',
      iconText: 'text-[#1d4ed8]',
      hoverBorder: 'hover:border-[#93c5fd]',
      hoverArrow: 'group-hover:bg-[#1d4ed8] group-hover:text-white',
    },
    {
      id: 'bonus',
      index: '02',
      title: 'Báo cáo thưởng',
      shortDesc: 'Combo, Bill, VNTT & KPI',
      subtitle: 'Tổng hợp thưởng bán hàng, Voucher SN & phiếu thu cũ mới.',
      icon: Award,
      iconBg: 'bg-[#fef3c7]',
      iconText: 'text-[#b45309]',
      hoverBorder: 'hover:border-[#fcd34d]',
      hoverArrow: 'group-hover:bg-[#d97706] group-hover:text-white',
    },
    {
      id: 'orders',
      index: '03',
      title: 'Theo dõi đặt hàng',
      shortDesc: 'Nhận đơn & bàn giao',
      subtitle: 'Nhập nhanh đơn đặt, theo dõi có hàng, trả trước & trả khách.',
      icon: ClipboardList,
      iconBg: 'bg-[#243b70]',
      iconText: 'text-white',
      hoverBorder: 'border-[#bfd0ec] hover:border-[#243b70]',
      hoverArrow: 'group-hover:bg-[#243b70] group-hover:text-white',
      featured: true,
    },
    {
      id: 'schedule',
      index: '04',
      title: 'Lịch làm việc',
      shortDesc: 'Phân ca tuần & tháng',
      subtitle: 'Phân ca S, C, OFF, FULL, P, đăng kí ca tuần & xuất ảnh lịch.',
      icon: CalendarDays,
      iconBg: 'bg-[#ecfdf5]',
      iconText: 'text-[#047857]',
      hoverBorder: 'hover:border-[#6ee7b7]',
      hoverArrow: 'group-hover:bg-[#059669] group-hover:text-white',
    },
    {
      id: 'customer_care',
      index: '05',
      title: 'Chăm sóc khách hàng',
      shortDesc: 'Sinh nhật KH & mẫu tin',
      subtitle: 'Chăm sóc sinh nhật khách hàng HT23 theo ngày & hạng thẻ.',
      icon: Gift,
      iconBg: 'bg-[#f3ece2]',
      iconText: 'text-[#70441e]',
      hoverBorder: 'hover:border-[#cbb090]',
      hoverArrow: 'group-hover:bg-[#70441e] group-hover:text-white',
    },
    {
      id: 'inventory',
      index: '06',
      title: 'Kiểm kê hàng',
      shortDesc: 'Excel tồn & quét QR',
      subtitle: 'Nhập Excel tồn kho, quét QR/Barcode & đối chiếu hàng lệch.',
      icon: QrCode,
      iconBg: 'bg-[#ecfeff]',
      iconText: 'text-[#0e7490]',
      hoverBorder: 'hover:border-[#67e8f9]',
      hoverArrow: 'group-hover:bg-[#0e7490] group-hover:text-white',
    },
    {
      id: 'promotions',
      index: '07',
      title: 'Chương trình khuyến mãi & Quy định & Hậu Mãi',
      shortDesc: 'KM, Quy định & Hậu mãi',
      subtitle: 'Tải lên hình ảnh, PDF, bảng biểu cho Khuyến mãi, Hậu mãi & Quy định.',
      icon: Tag,
      iconBg: 'bg-[#fff1f2]',
      iconText: 'text-[#be123c]',
      hoverBorder: 'hover:border-[#fda4af]',
      hoverArrow: 'group-hover:bg-[#e11d48] group-hover:text-white',
    },
    {
      id: 'gold_calc',
      index: '08',
      title: 'Tính trọng lượng & hao vàng',
      shortDesc: 'Hao vàng, chỉ · phân · ly',
      subtitle: 'Tính hao chế tác, trừ đá, quy đổi chỉ/gram & tuổi vàng 10K–24K.',
      icon: Scale,
      iconBg: 'bg-[#fffbeb]',
      iconText: 'text-[#b45309]',
      hoverBorder: 'hover:border-[#fbbf24]',
      hoverArrow: 'group-hover:bg-[#d97706] group-hover:text-white',
    },
  ];

  return (
    <div className="min-h-screen lg:h-dvh lg:min-h-0 lg:overflow-y-auto flex flex-col bg-[#f1f5f9] text-[#0f172a]">
      <div className="w-full flex-1 min-h-0 flex flex-col px-2.5 sm:px-5 lg:px-7 xl:px-9 py-2.5 sm:py-3.5 lg:py-4 gap-2.5 sm:gap-3 lg:gap-4">
        {/* Bold Full-Width Executive Top Bar */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 shrink-0">
          <div className="min-w-0 flex items-baseline gap-3 flex-wrap">
            <h1 className="text-[18px] sm:text-[22px] lg:text-[26px] xl:text-[28px] font-extrabold tracking-[-0.025em] text-[#0f172a] leading-tight whitespace-nowrap">
              Chọn phân hệ làm việc
            </h1>
            <p className="text-[11px] sm:text-[13px] lg:text-[14px] font-semibold tracking-[0.03em] text-[#64748b] truncate">
              HT23 · 102 Quang Trung
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 lg:gap-2 shrink-0">
            <div className="inline-flex items-center gap-1.5 lg:gap-2 rounded-xl border border-[#dce3ee] bg-white px-2.5 lg:px-3.5 h-8 sm:h-9 lg:h-10 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <span
                className={`inline-flex items-center gap-1 text-[11px] sm:text-[12px] lg:text-[13px] font-bold ${
                  currentUser.role === 'admin' ? 'text-[#243b70]' : 'text-[#475569]'
                }`}
              >
                {currentUser.role === 'admin' && <Shield className="w-3.5 h-3.5 shrink-0" />}
                {currentUser.role === 'admin' ? 'Quản lý' : 'NV'}
              </span>
              <span aria-hidden="true" className="text-[#cbd5e1]">
                ·
              </span>
              <span className="text-[12px] sm:text-[13.5px] lg:text-[14.5px] font-bold text-[#0f172a] truncate max-w-[115px] sm:max-w-[180px]">
                {currentUser.name}
              </span>
              <span className="hidden lg:inline font-mono-code text-[12px] text-[#64748b]">
                ({currentUser.code})
              </span>
            </div>

            {currentUser.role === 'admin' && (
              <button
                type="button"
                onClick={onOpenAccountManager}
                title="Quản lý tài khoản & phân quyền"
                className="inline-flex items-center justify-center gap-1.5 h-8 sm:h-9 lg:h-10 px-2.5 sm:px-3.5 lg:px-4 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] text-[12px] sm:text-[13px] lg:text-[14px] font-bold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Users className="w-3.5 h-3.5 lg:w-4 lg:h-4 shrink-0" />
                <span>Tài khoản</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenChangePassword}
              title="Đổi mật khẩu"
              aria-label="Đổi mật khẩu"
              className="inline-flex items-center justify-center h-8 w-8 sm:h-9 sm:w-9 lg:h-10 lg:w-10 rounded-xl border border-[#dce3ee] bg-white hover:bg-[#f8fafc] text-[#475569] transition-colors cursor-pointer shrink-0"
            >
              <KeyRound className="w-3.5 h-3.5 sm:w-4 sm:h-4 lg:w-4.5 lg:h-4.5" />
            </button>

            {notificationBell}

            <PWAInstallButton />

            <button
              type="button"
              onClick={handleRefreshAll}
              disabled={isSyncing}
              title="Đồng bộ dữ liệu & giá vàng mới nhất"
              aria-label="Đồng bộ dữ liệu"
              className="inline-flex items-center justify-center gap-1.5 h-8 w-8 sm:h-9 sm:w-auto sm:px-3 lg:h-10 lg:px-3.5 rounded-xl border border-[#dce3ee] bg-white hover:bg-[#f8fafc] text-[12px] sm:text-[13px] lg:text-[14px] font-semibold text-[#475569] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 lg:w-4 lg:h-4 ${isSyncing ? 'animate-spin' : ''}`} />
              <span className="hidden md:inline">Đồng bộ</span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              title="Đăng xuất"
              aria-label="Đăng xuất"
              className="inline-flex items-center justify-center gap-1.5 h-8 w-8 sm:h-9 sm:w-auto sm:px-2.5 lg:h-10 lg:px-3.5 rounded-xl border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[12px] sm:text-[13px] lg:text-[14px] font-semibold text-[#be123c] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5 lg:w-4 lg:h-4 shrink-0" />
              <span className="hidden md:inline">Thoát</span>
            </button>
          </div>
        </header>

        {/* 8-Module Full-Width Symmetric Grid: 2x4 on Mobile, 4x2 bold full-screen cards on Desktop */}
        <section
          aria-label="Danh mục chức năng"
          className="w-full shrink-0 lg:shrink lg:flex-[0.95] lg:min-h-[240px] flex"
        >
          <div className="w-full grid grid-cols-2 sm:grid-cols-2 md:grid-cols-4 lg:grid-rows-2 gap-2 sm:gap-3 lg:gap-4">
            {modules.map((mod) => {
              const Icon = mod.icon;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => onSelectModule(mod.id)}
                  className={`group w-full lg:h-full text-left flex items-center justify-between gap-2 sm:gap-3 lg:gap-3.5 rounded-xl sm:rounded-2xl border bg-white px-2.5 py-2.5 sm:px-3.5 sm:py-3.5 lg:px-5 lg:py-4 xl:px-6 xl:py-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] hover:shadow-[0_10px_28px_rgba(15,23,42,0.09)] hover:-translate-y-0.5 active:scale-[0.99] transition-all duration-150 cursor-pointer ${
                    mod.featured
                      ? 'border-[#bfd0ec] ring-1 ring-[#243b70]/12 hover:border-[#243b70]'
                      : `border-[#dce3ee] ${mod.hoverBorder}`
                  }`}
                >
                  <div className="flex items-center gap-2 sm:gap-3 lg:gap-4 min-w-0 flex-1">
                    <div
                      className={`w-8 h-8 sm:w-10 sm:h-10 lg:w-12 lg:h-12 xl:w-14 xl:h-14 rounded-lg sm:rounded-xl lg:rounded-2xl flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105 ${mod.iconBg} ${mod.iconText}`}
                    >
                      <Icon className="w-4 h-4 sm:w-5 sm:h-5 lg:w-6 lg:h-6 xl:w-7 xl:h-7" />
                    </div>

                    <div className="min-w-0 flex-1">
                      <h2 className="text-[12px] sm:text-[14px] lg:text-[16.5px] xl:text-[19px] 2xl:text-[21px] font-extrabold text-[#0f172a] tracking-[-0.02em] leading-snug group-hover:text-[#243b70] transition-colors">
                        {mod.title}
                      </h2>
                      <p className="sm:hidden mt-0.5 text-[10.5px] text-[#64748b] leading-tight truncate">
                        {mod.shortDesc}
                      </p>
                      <p className="hidden sm:block mt-0.5 lg:mt-1 text-[11.5px] lg:text-[13px] xl:text-[14.5px] text-[#475569] leading-snug line-clamp-2">
                        {mod.subtitle}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`hidden 2xl:inline-flex items-center justify-center w-9 h-9 rounded-full bg-[#f1f5f9] text-[#475569] transition-colors shrink-0 ${mod.hoverArrow}`}
                  >
                    <ArrowRight className="w-4.5 h-4.5 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Live Full-Screen Gold Price Board right below modules */}
        <GoldPriceBoard
          refreshSignal={goldRefreshSignal}
          className="lg:flex-[1.28] lg:min-h-[340px]"
        />
      </div>
    </div>
  );
};
