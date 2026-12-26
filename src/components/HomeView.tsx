import React, { useMemo } from 'react';
import { ArrowUpRight, ChevronRight, Moon, Sun, Trophy, CalendarClock } from 'lucide-react';
import type { AppModule, OrderRecord } from '../types/order';
import type { HT23ReportData } from '../services/reportApi';
import {
  loadWorkScheduleStore,
  type ShiftCode,
  type WorkScheduleStore,
} from '../data/workScheduleData';
import { getTodayVN } from '../services/sheetsApi';
import { GoldPriceBoard } from './GoldPriceBoard';

interface HomeViewProps {
  orders: OrderRecord[];
  staffList: string[];
  reportData: HT23ReportData;
  scheduleStore: WorkScheduleStore;
  scheduleYear: number;
  scheduleMonth: number;
  bonusTotalReward: number;
  goldRefreshSignal: number;
  onSelectModule: (module: AppModule) => void;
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
      minimumFractionDigits: m >= 100 ? 1 : 1,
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
  };
}

export const HomeView: React.FC<HomeViewProps> = ({
  orders,
  staffList,
  reportData,
  scheduleStore,
  scheduleYear,
  scheduleMonth,
  bonusTotalReward,
  goldRefreshSignal,
  onSelectModule,
}) => {
  const unreturnedCount = useMemo(
    () => orders.filter((o) => !o.traHang).length,
    [orders]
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

  const kpiCards: Array<{
    id: Exclude<AppModule, 'home'>;
    label: string;
    value: string;
    trend: string;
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
        'bg-gradient-to-br from-[#2563eb] via-[#2f71f5] to-[#4185fa] shadow-[0_8px_20px_rgba(37,99,235,0.20)]',
    },
    {
      id: 'orders',
      label: 'Tổng đơn đặt hàng',
      value: orders.length.toLocaleString('vi-VN'),
      trend: `${unreturnedCount} chưa trả`,
      gradientClass:
        'bg-gradient-to-br from-[#0ea75b] via-[#13b96b] to-[#1ed07d] shadow-[0_8px_20px_rgba(16,185,129,0.20)]',
    },
    {
      id: 'bonus',
      label: 'Tổng thưởng tạm tính',
      value: formatCompactMoneyVN(bonusTotalReward),
      trend: 'Báo cáo thưởng',
      gradientClass:
        'bg-gradient-to-br from-[#f58a07] via-[#f99b1c] to-[#fb9f3a] shadow-[0_8px_20px_rgba(245,158,11,0.20)]',
    },
    {
      id: 'schedule',
      label: 'Nhân sự cửa hàng',
      value: `${staffList.length} nhân sự`,
      trend: `${todayRoster.workingCount} đi làm hôm nay`,
      gradientClass:
        'bg-gradient-to-br from-[#7b5cf8] via-[#8d6ef9] to-[#a37efb] shadow-[0_8px_20px_rgba(124,92,248,0.20)]',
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
    <div className="w-full flex-1 flex flex-col px-3 sm:px-4 py-2.5 sm:py-3.5 gap-3.5">
      {/* Section Title Row */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h1 className="text-[16px] sm:text-[18px] font-bold tracking-[-0.02em] text-[#0f172a]">
          Tổng quan
        </h1>
        <p className="text-[11.5px] sm:text-[12.5px] font-medium text-[#64748b]">
          HT23 · 102 Quang Trung · {todayMeta.displayDate}
        </p>
      </div>

      {/* 4 Vibrant Gradient KPI Cards */}
      <section aria-label="Chỉ số tổng quan nhanh" className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {kpiCards.map((card) => (
          <button
            key={card.id}
            type="button"
            onClick={() => onSelectModule(card.id)}
            className={`group rounded-2xl p-3 sm:p-4 text-left text-white transition-all duration-150 hover:-translate-y-0.5 hover:brightness-[1.03] active:scale-[0.99] cursor-pointer flex flex-col justify-between min-h-[82px] sm:min-h-[92px] ${card.gradientClass}`}
          >
            <span className="text-[11.5px] sm:text-[12.5px] font-medium text-white/90 leading-snug truncate">
              {card.label}
            </span>

            <div className="mt-2 flex items-baseline justify-between gap-2 flex-wrap">
              <span className="text-[17px] sm:text-[21px] xl:text-[24px] font-extrabold tracking-[-0.02em] leading-none tabular-nums">
                {card.value}
              </span>
              <span className="inline-flex items-center gap-0.5 text-[10.5px] sm:text-[11.5px] font-semibold text-white/90 whitespace-nowrap tabular-nums">
                <ArrowUpRight className="w-3 h-3 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                <span>{card.trend}</span>
              </span>
            </div>
          </button>
        ))}
      </section>

      {/* 2-Column Equal-Width, Equal-Height Executive Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-stretch">
        {/* LEFT COLUMN (50%): Staff Sales Leaderboard & Target Completion */}
        <section
          aria-label="Bảng xếp hạng doanh số nhân viên và tiến độ target"
          className="bg-white rounded-2xl border border-[#e5ebf3] shadow-[0_1px_4px_rgba(15,23,42,0.04)] overflow-hidden flex flex-col h-full"
        >
          {/* Card Header */}
          <div className="px-4 sm:px-5 py-3 border-b border-[#eef2f7] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-xl bg-[#fff7ed] text-[#ea580c] inline-flex items-center justify-center shrink-0">
                <Trophy className="w-4 h-4" strokeWidth={2.2} />
              </span>
              <div className="min-w-0">
                <h2 className="text-[14px] sm:text-[14.5px] font-bold text-[#0f172a] leading-tight truncate">
                  Xếp hạng doanh số &amp; Target nhân viên
                </h2>
                <p className="mt-0.5 text-[11px] sm:text-[11.5px] text-[#64748b] tabular-nums truncate">
                  Cửa hàng đạt {formatPctVN(achievementPct)} · {formatShortMillionsVN(reportData.storeActual)} / {formatShortMillionsVN(reportData.storeMonthTarget)}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onSelectModule('summary')}
              className="inline-flex items-center gap-0.5 text-[11.5px] font-semibold text-[#2563eb] hover:text-[#1d4ed8] hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Chi tiết</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Store-wide Target Progress Strip */}
          <div className="px-4 sm:px-5 py-2.5 bg-[#fafcff] border-b border-[#eef2f7] shrink-0">
            <div className="flex items-baseline justify-between gap-2 text-[11.5px] tabular-nums">
              <span className="font-semibold text-[#334155]">
                Tiến độ mục tiêu tháng cửa hàng
              </span>
              <span className="font-bold text-[#0f172a]">
                {formatPctVN(achievementPct)}
                <span className="font-normal text-[#64748b] ml-1.5">
                  · Hôm nay: {formatShortMillionsVN(reportData.storeTodayTarget)}
                </span>
              </span>
            </div>
            <div className="mt-1.5 h-2 w-full rounded-full bg-[#e6edf7] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#2563eb] via-[#3b82f6] to-[#10b981] transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(0, achievementPct))}%` }}
              />
            </div>
          </div>

          {/* Ranked Horizontal Bar Leaderboard */}
          <div className="flex-1 flex flex-col justify-between divide-y divide-[#f1f5f9]">
            {rankedStaff.length === 0 ? (
              <div className="px-5 py-10 text-center text-[13px] text-[#64748b]">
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
                    className="flex-1 flex flex-col justify-center px-4 sm:px-5 py-2.5 hover:bg-[#f8fafc]/80 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="flex items-baseline gap-2 min-w-0">
                        <span
                          className={`w-5 text-[12.5px] tabular-nums shrink-0 ${rankTextClass}`}
                        >
                          #{rank}
                        </span>
                        <span className="text-[13px] font-bold text-[#0f172a] truncate">
                          {staff.name}
                        </span>
                        <span className="hidden sm:inline text-[11px] text-[#64748b] tabular-nums whitespace-nowrap">
                          · Mục tiêu {formatShortMillionsVN(staff.target)}
                        </span>
                      </div>

                      <div className="flex items-baseline gap-2 shrink-0 tabular-nums">
                        <span className="text-[13px] sm:text-[13.5px] font-extrabold text-[#0f172a]">
                          {formatShortMillionsVN(staff.actual)}
                        </span>
                        <span
                          className={`text-[11.5px] font-bold min-w-[44px] text-right ${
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

                    {/* Dual Progress Visualization */}
                    <div className="mt-1.5 pl-7 space-y-1">
                      <div className="h-2 w-full rounded-full bg-[#f1f5f9] overflow-hidden">
                        <div
                          className={`h-full rounded-full bg-gradient-to-r ${getRankBarGradient(
                            idx,
                            staff.pct
                          )} transition-all duration-500`}
                          style={{ width: `${barWidthPct}%` }}
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748b] tabular-nums">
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
        <div className="flex flex-col gap-3.5 min-w-0 h-full">
          {/* Today's Duty Roster */}
          <section
            aria-label="Lịch làm việc hôm nay"
            className="bg-white rounded-2xl border border-[#e5ebf3] shadow-[0_1px_4px_rgba(15,23,42,0.04)] overflow-hidden shrink-0"
          >
            <div className="px-4 sm:px-5 py-3 border-b border-[#eef2f7] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-xl bg-[#eff6ff] text-[#2563eb] inline-flex items-center justify-center shrink-0">
                  <CalendarClock className="w-4 h-4" strokeWidth={2.2} />
                </span>
                <div className="min-w-0">
                  <h2 className="text-[14px] sm:text-[14.5px] font-bold text-[#0f172a] leading-tight truncate">
                    Lịch làm việc hôm nay
                  </h2>
                  <p className="mt-0.5 text-[11px] sm:text-[11.5px] text-[#64748b] tabular-nums truncate">
                    {todayMeta.displayDate} · {todayRoster.workingCount}/{todayRoster.totalStaff} đi làm
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onSelectModule('schedule')}
                className="inline-flex items-center gap-0.5 text-[11.5px] font-semibold text-[#2563eb] hover:text-[#1d4ed8] hover:underline cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>Xem lịch</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 2-Lane Morning & Afternoon Duty Split */}
            <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#eef2f7]">
              {/* Ca Sáng */}
              <div className="px-4 sm:px-5 py-3">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#f1f5f9]">
                  <div className="flex items-center gap-1.5 text-[12px] font-bold text-[#d97706]">
                    <Sun className="w-3.5 h-3.5 shrink-0" />
                    <span>Ca Sáng</span>
                  </div>
                  <span className="text-[11px] font-semibold text-[#64748b] tabular-nums">
                    {todayRoster.morning.length} NV
                  </span>
                </div>

                {todayRoster.morning.length === 0 ? (
                  <p className="mt-2.5 text-[12px] text-[#94a3b8]">Chưa có nhân sự ca sáng</p>
                ) : (
                  <ul className="mt-2 space-y-1.5">
                    {todayRoster.morning.map((item) => (
                      <li
                        key={`m-${item.id}`}
                        className="flex items-center justify-between gap-2 text-[12.5px]"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#f59e0b] shrink-0" />
                          <span className="font-semibold text-[#0f172a] truncate">
                            {item.name}
                          </span>
                        </span>
                        {item.code !== 'S' && (
                          <span className="text-[10.5px] font-bold text-[#059669] uppercase shrink-0">
                            {item.code === 'FULL' ? 'Full' : item.code}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Ca Chiều */}
              <div className="px-4 sm:px-5 py-3">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#f1f5f9]">
                  <div className="flex items-center gap-1.5 text-[12px] font-bold text-[#2563eb]">
                    <Moon className="w-3.5 h-3.5 shrink-0" />
                    <span>Ca Chiều</span>
                  </div>
                  <span className="text-[11px] font-semibold text-[#64748b] tabular-nums">
                    {todayRoster.afternoon.length} NV
                  </span>
                </div>

                {todayRoster.afternoon.length === 0 ? (
                  <p className="mt-2.5 text-[12px] text-[#94a3b8]">Chưa có nhân sự ca chiều</p>
                ) : (
                  <ul className="mt-2 space-y-1.5">
                    {todayRoster.afternoon.map((item) => (
                      <li
                        key={`a-${item.id}`}
                        className="flex items-center justify-between gap-2 text-[12.5px]"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#3b82f6] shrink-0" />
                          <span className="font-semibold text-[#0f172a] truncate">
                            {item.name}
                          </span>
                        </span>
                        {item.code === 'FULL' && (
                          <span className="text-[10.5px] font-bold text-[#059669] uppercase shrink-0">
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
              <div className="px-4 sm:px-5 py-2 bg-[#f8fafc] border-t border-[#eef2f7] text-[11.5px] text-[#64748b] flex flex-wrap items-center gap-x-3 gap-y-1">
                {todayRoster.offList.length > 0 && (
                  <span>
                    Nghỉ hôm nay:{' '}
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
    </div>
  );
};
