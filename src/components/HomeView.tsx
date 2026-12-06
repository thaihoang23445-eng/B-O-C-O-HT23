import React from 'react';
import {
  ArrowRight,
  Award,
  BarChart3,
  CalendarDays,
  ClipboardList,
  RefreshCw,
} from 'lucide-react';
import type { AppModule, OrderRecord } from '../types/order';
import type { HT23ReportData } from '../services/reportApi';
import { PWAInstallButton } from './PWAInstallButton';

interface HomeViewProps {
  orders: OrderRecord[];
  staffList: string[];
  reportData: HT23ReportData;
  bonusTotalReward: number;
  isSyncing: boolean;
  onSelectModule: (module: AppModule) => void;
  onRefresh: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  isSyncing,
  onSelectModule,
  onRefresh,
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
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#f8fafc] text-[#0f172a]">
      <div className="w-full flex-1 flex flex-col px-4 sm:px-6 lg:px-8 py-5 sm:py-7">
        {/* Top Bar */}
        <header className="flex items-center justify-between gap-3 mb-5 sm:mb-7 shrink-0">
          <div className="min-w-0">
            <p className="text-[13px] font-semibold uppercase tracking-[0.14em] text-[#64748b]">
              HT23 · 102 QUANG TRUNG · HỆ THỐNG QUẢN LÝ CỬA HÀNG
            </p>
            <h1 className="mt-1 text-[28px] sm:text-[38px] font-extrabold tracking-[-0.025em] text-[#0f172a] leading-tight">
              Chọn phân hệ làm việc
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={onRefresh}
              disabled={isSyncing}
              title="Đồng bộ dữ liệu mới nhất"
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[14.5px] font-semibold text-[#475569] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Đồng bộ</span>
            </button>
          </div>
        </header>

        {/* Full-Height 4 Module Cards */}
        <section
          aria-label="Danh mục chức năng"
          className="flex-1 flex flex-col"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-5 flex-1">
            {modules.map((mod) => {
              const Icon = mod.icon;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => onSelectModule(mod.id)}
                  className={`group text-left flex flex-col justify-between rounded-2xl border bg-white p-6 sm:p-7 shadow-[0_1px_3px_rgba(15,23,42,0.03)] hover:shadow-[0_12px_32px_rgba(15,23,42,0.07)] hover:-translate-y-0.5 active:scale-[0.99] transition-all duration-200 cursor-pointer h-full min-h-[240px] sm:min-h-[340px] ${
                    mod.featured
                      ? 'border-[#bfd0ec] ring-1 ring-[#243b70]/10 hover:border-[#243b70]'
                      : `border-[#e2e8f0] ${mod.hoverBorder}`
                  }`}
                >
                  <div className="flex flex-col flex-1">
                    {/* Top Row: Icon + Quiet Index */}
                    <div className="flex items-start justify-between gap-3">
                      <div
                        className={`w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 ${mod.iconBg} ${mod.iconText}`}
                      >
                        <Icon className="w-7 h-7" />
                      </div>
                      <span className="text-[15px] font-bold text-[#cbd5e1] group-hover:text-[#64748b] tabular-nums transition-colors">
                        {mod.index}
                      </span>
                    </div>

                    {/* Title & Subtitle */}
                    <h2 className="mt-7 text-[25px] sm:text-[27px] font-extrabold text-[#0f172a] tracking-[-0.02em] group-hover:text-[#243b70] transition-colors leading-snug">
                      {mod.title}
                    </h2>
                    <p className="mt-2.5 text-[15.5px] text-[#64748b] leading-relaxed">
                      {mod.subtitle}
                    </p>

                    {/* Key Capabilities List */}
                    <ul className="mt-6 pt-5 border-t border-[#f1f5f9] space-y-2.5">
                      {mod.highlights.map((item) => (
                        <li
                          key={item}
                          className="flex items-start gap-2.5 text-[15px] font-medium text-[#334155]"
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

                  {/* Bottom Direct Action Bar */}
                  <div className="mt-8 pt-4 border-t border-[#f1f5f9] flex items-center justify-between gap-3">
                    <span className="text-[15px] font-bold text-[#243b70]">
                      {mod.actionLabel}
                    </span>
                    <span
                      className={`inline-flex items-center justify-center w-10 h-10 rounded-full bg-[#f1f5f9] text-[#475569] transition-colors shrink-0 ${mod.hoverArrow}`}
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
