import React, { useMemo, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, ExternalLink, FolderOpen, RefreshCw, X } from 'lucide-react';
import type { OrderRecord } from '../types/order';
import { formatVND, getTodayVN } from '../services/sheetsApi';
import {
  formatDecimalVN,
  formatPctVN,
  formatShortVND,
  type SummarySubTab,
} from '../data/ht23ReportData';
import {
  getKpiDriveCountMode,
  normalizeKpiChecklistRow,
  type HT23ReportData,
} from '../services/reportApi';
import {
  computeTikTokPostCountsByStaff,
  type LiveBonusData,
} from '../services/bonusApi';

/**
 * Extracts numeric per-staff target from KPI target description (e.g. "20 đánh giá/nv" -> 20,
 * "Min 5 bill / nv" -> 5, "1sp/nv" -> 1, "15 KH/nv" -> 15).
 * Returns null if the row does not specify a fixed numeric target per staff.
 */
function extractPerStaffTarget(targetDesc: string): number | null {
  if (!targetDesc) return null;
  const match = targetDesc.match(
    /(\d+(?:[.,]\d+)?)\s*[^\n/]*?\/\s*(?:1\s*)?(?:nv|nhân\s*viên)\b/i
  );
  if (!match) return null;
  const val = Number(match[1].replace(',', '.'));
  return Number.isFinite(val) && val > 0 ? val : null;
}

interface SummaryReportViewProps {
  reportData: HT23ReportData;
  orders: OrderRecord[];
  activeSubTab: SummarySubTab;
  bonusData?: LiveBonusData;
  isSyncingDriveKpi?: boolean;
  onRefreshDriveKpi?: () => void;
}

const WEEKDAY_NAMES_UPPER = [
  'CHỦ NHẬT',
  'THỨ HAI',
  'THỨ BA',
  'THỨ TƯ',
  'THỨ NĂM',
  'THỨ SÁU',
  'THỨ BẢY',
];

function getUtcWeekdayFromIso(iso: string): number {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return 1;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
}

interface SalesWeekDaySlot {
  dayName: string;
  date: string; // DD-MM
  isoDate: string; // YYYY-MM-DD
  dailyIdx: number; // index in reportData.dailySales / staff.dailySales (-1 if from weekDaysHeader only)
  sheetWeekIdx: number; // matching index in reportData.weekDaysHeader (-1 if none)
}

interface SalesWeekGroup {
  weekNumber: number;
  label: string; // e.g. "Tuần 1"
  rangeLabel: string; // e.g. "01–06/12"
  days: SalesWeekDaySlot[];
}

export const SummaryReportView: React.FC<SummaryReportViewProps> = ({
  reportData,
  orders,
  activeSubTab,
  bonusData,
  isSyncingDriveKpi = false,
  onRefreshDriveKpi,
}) => {
  const [selectedStaff, setSelectedStaff] = useState<string | null>(null);
  const [rankingPeriod, setRankingPeriod] = useState<'day' | 'week' | 'month'>('month');
  const [selectedRankWeekIdx, setSelectedRankWeekIdx] = useState<number | null>(null);
  const [selectedRankDayIdx, setSelectedRankDayIdx] = useState<number | null>(null);
  const [showFullMonth, setShowFullMonth] = useState(false);
  const [selectedSalesWeekIdx, setSelectedSalesWeekIdx] = useState<number | null>(null);

  // Store targets directly from Google Sheets
  const effectiveMonthTarget = reportData.storeMonthTarget;
  const effectiveWeeklyTargets = useMemo<[number, number, number, number]>(
    () => [
      reportData.weeklyTargets[0]?.target ?? 539100000,
      reportData.weeklyTargets[1]?.target ?? 463900000,
      reportData.weeklyTargets[2]?.target ?? 550400000,
      reportData.weeklyTargets[3]?.target ?? 525600000,
    ],
    [reportData.weeklyTargets]
  );

  const staffCount = reportData.staff.length || 5;
  const storeActual = reportData.storeActual;

  const storeCompletionPct = reportData.storeCompletionPct;
  const projectedMonthEnd = reportData.storeProjectedRevenue;
  const projectedMonthPct = reportData.storeProjectedPct;
  const projectedWithOrders = reportData.storeProjectedWithOrdersRevenue;
  const projectedWithOrdersPct = reportData.storeProjectedWithOrdersPct;

  const staffMonthlyTarget = Math.round(effectiveMonthTarget / staffCount);

  // Pending order values: prefer exact values from the Report Sheet (R24..R28 col 31),
  // falling back to the Orders sheet if all values are 0
  const pendingOrdersSummary = useMemo(() => {
    const sheetTotal = reportData.staff.reduce((s, st) => s + (st.pendingOrdersValue || 0), 0);
    if (sheetTotal > 0) {
      const byStaff = reportData.staff.map((st) => {
        const value = st.pendingOrdersValue || 0;
        return {
          name: st.name,
          dotColor: st.dotColor,
          value,
          pct: sheetTotal > 0 ? (value / sheetTotal) * 100 : 0,
        };
      });
      return { totalPending: sheetTotal, byStaff };
    }

    const unreturned = orders.filter((o) => !o.traHang);
    const totalPending = unreturned.reduce((sum, o) => sum + o.tongTien, 0);
    const byStaff = reportData.staff.map((staff) => {
      const value = unreturned
        .filter((o) => o.nhanVien === staff.name)
        .reduce((s, o) => s + o.tongTien, 0);
      return {
        name: staff.name,
        dotColor: staff.dotColor,
        value,
        pct: totalPending > 0 ? (value / totalPending) * 100 : 0,
      };
    });
    return { totalPending, byStaff };
  }, [reportData.staff, orders]);

  // Build selectable Monday-to-Sunday weeks from full-month dailySales (with sheet fallback)
  const todayIsoVN = useMemo(() => getTodayVN(), []);
  const salesWeekGroups = useMemo<SalesWeekGroup[]>(() => {
    const sheetHeaderIdxByIso = new Map<string, number>();
    reportData.weekDaysHeader.forEach((h, idx) => {
      if (h.isoDate) sheetHeaderIdxByIso.set(h.isoDate, idx);
    });

    if (reportData.dailySales.length === 0) {
      return [
        {
          weekNumber: 1,
          label: 'Tuần 1',
          rangeLabel:
            reportData.weekDaysHeader.length > 0
              ? `${reportData.weekDaysHeader[0].date} – ${
                  reportData.weekDaysHeader[reportData.weekDaysHeader.length - 1].date
                }`
              : '',
          days: reportData.weekDaysHeader.map((h, idx) => ({
            dayName: h.dayName,
            date: h.date,
            isoDate: h.isoDate,
            dailyIdx: -1,
            sheetWeekIdx: idx,
          })),
        },
      ];
    }

    const rawWeeks: SalesWeekDaySlot[][] = [];
    let current: SalesWeekDaySlot[] = [];

    reportData.dailySales.forEach((entry, idx) => {
      const dow = getUtcWeekdayFromIso(entry.isoDate);
      if (current.length > 0 && dow === 1) {
        rawWeeks.push(current);
        current = [];
      }
      current.push({
        dayName: WEEKDAY_NAMES_UPPER[dow],
        date: entry.label,
        isoDate: entry.isoDate,
        dailyIdx: idx,
        sheetWeekIdx: sheetHeaderIdxByIso.get(entry.isoDate) ?? -1,
      });
    });
    if (current.length > 0) {
      rawWeeks.push(current);
    }

    return rawWeeks.map((days, idx) => {
      const first = days[0];
      const last = days[days.length - 1];
      const monthPart = first.date.includes('-') ? first.date.split('-')[1] : '';
      const startDd = first.date.split('-')[0] || first.date;
      const endDd = last.date.split('-')[0] || last.date;
      const rangeLabel = monthPart
        ? `${startDd}–${endDd}/${monthPart}`
        : `${first.date}–${last.date}`;
      return {
        weekNumber: idx + 1,
        label: `Tuần ${idx + 1}`,
        rangeLabel,
        days,
      };
    });
  }, [reportData.dailySales, reportData.weekDaysHeader]);

  // Default to the week containing today (or reportData.todayIso), falling back to Week 1
  const defaultSalesWeekIdx = useMemo(() => {
    const targetIso = reportData.todayIso || todayIsoVN;
    const matchIdx = salesWeekGroups.findIndex((wk) =>
      wk.days.some((d) => d.isoDate === targetIso)
    );
    if (matchIdx >= 0) return matchIdx;
    const vnIdx = salesWeekGroups.findIndex((wk) =>
      wk.days.some((d) => d.isoDate === todayIsoVN)
    );
    return vnIdx >= 0 ? vnIdx : 0;
  }, [salesWeekGroups, reportData.todayIso, todayIsoVN]);

  // Default day index for Daily Ranking (today, or latest day with sales)
  const defaultRankDayIdx = useMemo(() => {
    if (reportData.dailySales.length === 0) return 0;
    const targetIso = reportData.todayIso || todayIsoVN;
    const exact = reportData.dailySales.findIndex((d) => d.isoDate === targetIso);
    if (exact >= 0) return exact;
    const vnExact = reportData.dailySales.findIndex((d) => d.isoDate === todayIsoVN);
    if (vnExact >= 0) return vnExact;
    for (let i = reportData.dailySales.length - 1; i >= 0; i--) {
      if (reportData.dailySales[i].sales > 0) return i;
    }
    return 0;
  }, [reportData.dailySales, reportData.todayIso, todayIsoVN]);

  const activeRankDayIdx =
    selectedRankDayIdx !== null && selectedRankDayIdx < reportData.dailySales.length
      ? selectedRankDayIdx
      : defaultRankDayIdx;
  const activeRankDay = reportData.dailySales[activeRankDayIdx] || null;

  const activeRankWeekIdx =
    selectedRankWeekIdx !== null && selectedRankWeekIdx < salesWeekGroups.length
      ? selectedRankWeekIdx
      : defaultSalesWeekIdx;
  const activeRankWeek = salesWeekGroups[activeRankWeekIdx] || salesWeekGroups[0];

  // Week group containing the currently selected ranking day (for 1-tap week day buttons)
  const activeRankDayWeek = useMemo(() => {
    if (!activeRankDay) return salesWeekGroups[0] || null;
    return (
      salesWeekGroups.find((wk) =>
        wk.days.some((d) => d.isoDate === activeRankDay.isoDate)
      ) ||
      salesWeekGroups[0] ||
      null
    );
  }, [salesWeekGroups, activeRankDay]);

  // Ranking list sorted descending (supports selectable Day, selectable Week, and Month)
  const rankedStaff = useMemo(() => {
    const fallbackWeekTargetPerStaff = Math.round(
      (effectiveWeeklyTargets[Math.min(activeRankWeekIdx, effectiveWeeklyTargets.length - 1)] ??
        effectiveWeeklyTargets[0]) / staffCount
    );

    return [...reportData.staff]
      .map((s) => {
        let val = 0;
        let target = 0;

        if (rankingPeriod === 'day') {
          if (activeRankDay) {
            const hasDailyVal = activeRankDayIdx < s.dailySales.length;
            val = hasDailyVal
              ? s.dailySales[activeRankDayIdx] ?? 0
              : activeRankDay.isoDate === reportData.todayIso
              ? s.todayActual
              : 0;
            const dailyT = s.dailyTargets[activeRankDayIdx] ?? 0;
            target =
              dailyT > 0
                ? Math.round(dailyT)
                : activeRankDay.dailyTarget && activeRankDay.dailyTarget > 0
                ? Math.round(activeRankDay.dailyTarget / staffCount)
                : s.todayTarget;
          } else {
            val = s.todayActual;
            target = s.todayTarget;
          }
        } else if (rankingPeriod === 'week') {
          if (activeRankWeek && activeRankWeek.days.length > 0) {
            let sumSales = 0;
            let sumTargets = 0;
            for (const slot of activeRankWeek.days) {
              if (slot.dailyIdx >= 0 && slot.dailyIdx < s.dailySales.length) {
                sumSales += s.dailySales[slot.dailyIdx] || 0;
                sumTargets += s.dailyTargets[slot.dailyIdx] || 0;
              } else if (slot.sheetWeekIdx >= 0 && slot.sheetWeekIdx < s.weekDaily.length) {
                sumSales += s.weekDaily[slot.sheetWeekIdx] || 0;
              }
            }
            val = sumSales;
            target = sumTargets > 0 ? Math.round(sumTargets) : fallbackWeekTargetPerStaff;
          } else {
            val = s.weekTotal;
            target = fallbackWeekTargetPerStaff;
          }
        } else {
          val = s.monthActual;
          target = s.monthTarget || staffMonthlyTarget;
        }

        const pct =
          rankingPeriod === 'month' && s.monthPct > 0
            ? s.monthPct
            : target > 0
            ? (val / target) * 100
            : 0;
        return { ...s, displayVal: val, displayTarget: target, displayPct: pct };
      })
      .sort((a, b) => b.displayVal - a.displayVal);
  }, [
    reportData.staff,
    reportData.todayIso,
    rankingPeriod,
    activeRankDay,
    activeRankDayIdx,
    activeRankWeek,
    activeRankWeekIdx,
    effectiveWeeklyTargets,
    staffCount,
    staffMonthlyTarget,
  ]);

  // Daily chart rows (entire store or filtered by selectedStaff)
  const chartDailyRows = useMemo(() => {
    const base = showFullMonth ? reportData.dailySales : reportData.dailySales.slice(0, 10);
    if (!selectedStaff) {
      return base;
    }

    const staff = reportData.staff.find((s) => s.name === selectedStaff);
    if (!staff) return base;

    return base.map((d, idx) => {
      const val = staff.dailySales[idx] ?? 0;
      const tVal = staff.dailyTargets[idx] ?? 0;
      return {
        ...d,
        sales: val,
        dailyTarget: tVal > 0 ? Math.round(tVal) : null,
      };
    });
  }, [showFullMonth, reportData.dailySales, reportData.staff, selectedStaff]);

  const chartTotalSales = useMemo(
    () => chartDailyRows.reduce((s, r) => s + r.sales, 0),
    [chartDailyRows]
  );

  const chartMaxY = useMemo(() => {
    const maxSale = chartDailyRows.reduce((m, r) => Math.max(m, r.sales), 0);
    const maxTarget = chartDailyRows.reduce((m, r) => Math.max(m, r.dailyTarget || 0), 0);
    return Math.max(maxSale, maxTarget, 10000000);
  }, [chartDailyRows]);

  // Weekly target cards directly from Sheet
  const weeklyCards = useMemo(() => {
    return [0, 1, 2, 3].map((idx) => {
      const sheetWk = reportData.weeklyTargets[idx];
      const target = effectiveWeeklyTargets[idx];
      const actual = sheetWk?.actual ?? 0;
      const projected = sheetWk?.projected ?? 0;
      const missing = sheetWk?.missing ?? target - actual;
      return {
        label: sheetWk?.label || `TUẦN ${idx + 1}`,
        actual,
        target,
        projected,
        missing,
      };
    });
  }, [reportData.weeklyTargets, effectiveWeeklyTargets]);

  const toggleStaffFilter = (name: string) => {
    setSelectedStaff((prev) => (prev === name ? null : name));
  };

  // Product Group Totals for Tab 2 bottom table (Nhóm hàng bán theo Tuần)
  const groupTotalsRow = useMemo(() => {
    const totals: Record<string, number> = {};
    let grandTotal = 0;
    for (const col of reportData.productGroupColumns) {
      let sum = 0;
      for (const s of reportData.staff) {
        sum += s.groupCountsWeek[col] || 0;
      }
      totals[col] = sum;
      grandTotal += sum;
    }
    return { totals, grandTotal };
  }, [reportData.productGroupColumns, reportData.staff]);

  const maxGroupCount = reportData.productGroupsCurrent[0]?.count || 1;
  const isAheadOfSchedule = reportData.storeMissingUntilToday < 0;

  const activeSalesWeekIdx =
    selectedSalesWeekIdx !== null && selectedSalesWeekIdx < salesWeekGroups.length
      ? selectedSalesWeekIdx
      : defaultSalesWeekIdx;

  const activeSalesWeek = salesWeekGroups[activeSalesWeekIdx] || salesWeekGroups[0];

  const activeWeekRows = useMemo(() => {
    if (!activeSalesWeek) {
      return { staffRows: [], dayTotals: [] as number[], grandTotal: 0 };
    }
    const dayTotals = activeSalesWeek.days.map(() => 0);
    let grandTotal = 0;

    const staffRows = reportData.staff.map((staff) => {
      const values = activeSalesWeek.days.map((slot, colIdx) => {
        let val = 0;
        if (slot.dailyIdx >= 0 && slot.dailyIdx < staff.dailySales.length) {
          val = staff.dailySales[slot.dailyIdx] || 0;
        } else if (slot.sheetWeekIdx >= 0 && slot.sheetWeekIdx < staff.weekDaily.length) {
          val = staff.weekDaily[slot.sheetWeekIdx] || 0;
        }
        dayTotals[colIdx] += val;
        return val;
      });
      const total = values.reduce((sum, v) => sum + v, 0);
      grandTotal += total;
      return { staff, values, total };
    });

    return { staffRows, dayTotals, grandTotal };
  }, [activeSalesWeek, reportData.staff]);

  return (
    <div className="space-y-2.5 sm:space-y-4">
      {/* ==================== TAB 1: TỔNG QUAN ==================== */}
      {activeSubTab === 'overview' && (
        <>
          {/* Section 1: TIẾN ĐỘ TARGET CỬA HÀNG */}
          <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-6">
            <div className="grid grid-cols-1 xl:grid-cols-[1.05fr_1.45fr] gap-3 sm:gap-5 items-center">
              {/* Left Progress Block */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] sm:text-[11px] md:text-[13px] font-bold uppercase tracking-[0.06em] text-[#64748b]">
                    Tiến độ target cửa hàng
                  </span>
                </div>

                <div className="mt-1.5 sm:mt-2 flex flex-wrap items-baseline gap-1.5 sm:gap-2">
                  <span className="text-[20px] sm:text-[24px] md:text-[42px] font-extrabold tracking-[-0.03em] text-[#243b70] tabular-nums leading-none">
                    {formatVND(storeActual)}
                  </span>
                  <span className="text-[12px] sm:text-[13.5px] md:text-[16.5px] font-semibold text-[#64748b] tabular-nums">
                    / {formatVND(effectiveMonthTarget)}
                  </span>
                </div>

                {/* Progress Track */}
                <div className="mt-2.5 sm:mt-3.5 h-2 sm:h-2.5 w-full rounded-full bg-[#edf1f7] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#243b70] transition-all duration-300"
                    style={{ width: `${Math.min(100, storeCompletionPct)}%` }}
                  />
                </div>

                <div className="mt-1.5 sm:mt-2 flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 text-[11px] sm:text-[12px] md:text-[14px]">
                  <span className="font-semibold text-[#243b70] tabular-nums">
                    Hoàn thành: {formatPctVN(storeCompletionPct)}
                  </span>
                  <span className="text-[#64748b] tabular-nums">
                    {isAheadOfSchedule ? (
                      <>
                        Vượt tiến độ:{' '}
                        <strong className="font-bold text-[#15803d]">
                          +{formatShortVND(Math.abs(reportData.storeMissingUntilToday))}
                        </strong>
                      </>
                    ) : (
                      <>
                        Còn thiếu:{' '}
                        <strong className="font-bold text-[#dc2626]">
                          {formatShortVND(reportData.storeMissingUntilToday)}
                        </strong>
                      </>
                    )}
                  </span>
                </div>
              </div>

              {/* Right 3 Metric Sub-Cards (3-col compact row on mobile) */}
              <div className="grid grid-cols-3 gap-1.5 sm:gap-3">
                <div className="rounded-lg sm:rounded-xl bg-[#f4f7fc] border border-[#e6edf7] px-2 py-2 sm:px-4 sm:py-3.5">
                  <p className="text-[10px] sm:text-[11.5px] md:text-[13.5px] font-medium text-[#64748b] leading-tight">
                    <span className="sm:hidden">Dự kiến tháng</span>
                    <span className="hidden sm:inline">Dự kiến đạt cuối tháng</span>
                  </p>
                  <p
                    className={`mt-1 sm:mt-1.5 text-[15px] sm:text-[21px] md:text-[30px] font-extrabold tabular-nums leading-tight ${
                      projectedMonthPct >= 100 ? 'text-[#15803d]' : 'text-[#0f172a]'
                    }`}
                  >
                    {formatPctVN(projectedMonthPct)}
                  </p>
                  <p className="mt-0.5 sm:mt-1 text-[10.5px] sm:text-[12px] md:text-[14px] font-bold text-[#243b70] tabular-nums truncate">
                    {formatShortVND(projectedMonthEnd)}
                  </p>
                </div>

                <div className="rounded-lg sm:rounded-xl bg-[#f4f7fc] border border-[#e6edf7] px-2 py-2 sm:px-4 sm:py-3.5">
                  <p className="text-[10px] sm:text-[11.5px] md:text-[13.5px] font-medium text-[#64748b] leading-tight">
                    <span className="sm:hidden">Cả hàng đặt</span>
                    <span className="hidden sm:inline">Dự kiến (nếu trả hết hàng đặt)</span>
                  </p>
                  <p className="mt-1 sm:mt-1.5 text-[15px] sm:text-[21px] md:text-[30px] font-extrabold text-[#15803d] tabular-nums leading-tight">
                    {formatPctVN(projectedWithOrdersPct)}
                  </p>
                  <p className="mt-0.5 sm:mt-1 text-[10.5px] sm:text-[12px] md:text-[14px] font-bold text-[#15803d] tabular-nums truncate">
                    {formatShortVND(projectedWithOrders)}
                  </p>
                </div>

                <div className="rounded-lg sm:rounded-xl bg-[#f4f7fc] border border-[#e6edf7] px-2 py-2 sm:px-4 sm:py-3.5">
                  <p className="text-[10px] sm:text-[11.5px] md:text-[13.5px] font-medium text-[#64748b] leading-tight">
                    <span className="sm:hidden">Target hôm nay</span>
                    <span className="hidden sm:inline">Target hôm nay (Cửa hàng)</span>
                  </p>
                  <p className="mt-1 sm:mt-1.5 text-[15px] sm:text-[21px] md:text-[30px] font-extrabold text-[#9333ea] tabular-nums leading-tight truncate">
                    {formatShortVND(reportData.storeTodayTarget)}
                  </p>
                  <p className="mt-0.5 sm:mt-1 text-[10px] sm:text-[11.5px] md:text-[13.5px] text-[#64748b] truncate">
                    {staffCount} NV
                    <span className="hidden sm:inline"> · Nhấp tên để lọc</span>
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Section 2: Target hôm nay của từng nhân viên (2-col compact grid on mobile, zero horizontal scroll) */}
          <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 sm:mb-4">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a] truncate">
                  Target hôm nay theo nhân viên
                </h2>
                {selectedStaff && (
                  <button
                    type="button"
                    onClick={() => setSelectedStaff(null)}
                    className="inline-flex items-center gap-1 rounded-full bg-[#eff6ff] border border-[#bfdbfe] px-2 py-0.5 text-[10.5px] sm:text-[11px] md:text-[13px] font-semibold text-[#243b70] hover:bg-[#dbeafe] cursor-pointer shrink-0"
                  >
                    <span>{selectedStaff}</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <span className="inline-flex items-center rounded-full bg-[#eff6ff] px-2.5 sm:px-3 py-0.5 sm:py-1 text-[10px] sm:text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#243b70] shrink-0">
                {reportData.todayTargetLabel}
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-3">
              {reportData.staff.map((staff) => {
                const targetForStaff = staff.monthTarget || staffMonthlyTarget;
                const monthPct =
                  staff.monthPct > 0
                    ? staff.monthPct
                    : targetForStaff > 0
                    ? (staff.monthActual / targetForStaff) * 100
                    : 0;
                const todayPct =
                  staff.todayTarget > 0 ? (staff.todayActual / staff.todayTarget) * 100 : 0;
                const isSelected = selectedStaff === staff.name;

                return (
                  <button
                    key={staff.name}
                    type="button"
                    onClick={() => toggleStaffFilter(staff.name)}
                    className={`text-left rounded-xl border p-2.5 sm:p-4 transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#eff6ff]/70 border-[#243b70] ring-1 ring-[#243b70]/20'
                        : 'bg-[#fcfdff] border-[#e8eef6] hover:border-[#cbd5e1] hover:bg-white'
                    }`}
                  >
                    <p className="hidden sm:block text-[11px] md:text-[13px] font-medium text-[#64748b]">Thực đạt & % tháng</p>
                    <div className="sm:mt-1 flex items-center gap-1.5">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: staff.dotColor }}
                      />
                      <span className="text-[11.5px] sm:text-[13px] md:text-[15px] font-bold text-[#0f172a] truncate">
                        {staff.name}
                      </span>
                    </div>

                    <div className="mt-1 sm:mt-2.5 flex sm:block items-baseline justify-between gap-1">
                      <div className="text-[14.5px] sm:text-[19px] md:text-[25px] font-extrabold text-[#243b70] tabular-nums leading-tight">
                        {formatShortVND(staff.monthActual)}
                      </div>
                      <div className="text-[11.5px] sm:text-[14px] md:text-[16.5px] font-bold text-[#9333ea] tabular-nums">
                        {formatPctVN(monthPct)}
                      </div>
                    </div>

                    <div className="mt-1.5 sm:mt-3 pt-1.5 sm:pt-2.5 border-t border-[#eef2f6] space-y-0.5 sm:space-y-1 text-[10.5px] sm:text-[11.5px] md:text-[13.5px]">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[#64748b]">
                          <span className="sm:hidden">Target:</span>
                          <span className="hidden sm:inline">Target hôm nay:</span>
                        </span>
                        <span className="font-bold text-[#0f172a] tabular-nums">
                          {formatShortVND(staff.todayTarget)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[#64748b]">
                          <span className="sm:hidden">Đạt:</span>
                          <span className="hidden sm:inline">Đạt hôm nay:</span>
                        </span>
                        <span
                          className={`tabular-nums truncate ${
                            todayPct >= 100
                              ? 'font-bold text-[#15803d]'
                              : staff.todayActual > 0
                              ? 'font-semibold text-[#243b70]'
                              : 'font-medium text-[#64748b]'
                          }`}
                        >
                          {staff.todayActual > 0 ? formatShortVND(staff.todayActual) : '0'} ({formatPctVN(todayPct)})
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Section 3: Ranking Left + Daily Chart & Table Right */}
          <section className="grid grid-cols-1 xl:grid-cols-[465px_1fr] gap-2.5 sm:gap-4 items-start">
            {/* Left: Bảng xếp hạng Doanh số Cá nhân */}
            <div className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
              <div className="flex items-center justify-between gap-2 mb-2 sm:mb-3">
                <div className="min-w-0">
                  <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a] truncate">
                    Bảng xếp hạng Doanh số
                  </h2>
                  <p className="hidden sm:block text-[11.5px] md:text-[13.5px] text-[#64748b] mt-0.5">
                    {rankingPeriod === 'day' && activeRankDay
                      ? `Ngày ${activeRankDay.label}${activeRankDay.isoDate === reportData.todayIso ? ' (Hôm nay)' : ''}`
                      : rankingPeriod === 'week' && activeRankWeek
                      ? `${activeRankWeek.label} (${activeRankWeek.rangeLabel})`
                      : 'Nhấp nhân viên để lọc'}
                  </p>
                </div>

                <div className="inline-flex items-center rounded-lg bg-[#edf1f7] p-0.5 shrink-0">
                  {(
                    [
                      { id: 'day', label: 'Ngày' },
                      { id: 'week', label: 'Tuần' },
                      { id: 'month', label: 'Tháng' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setRankingPeriod(opt.id)}
                      className={`px-2 sm:px-2.5 py-1 rounded-md text-[11px] sm:text-[11.5px] md:text-[13.5px] font-bold transition-colors cursor-pointer ${
                        rankingPeriod === opt.id
                          ? 'bg-[#243b70] text-white shadow-xs'
                          : 'text-[#64748b] hover:text-[#0f172a]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Selectable Week Buttons when viewing Weekly Ranking */}
              {rankingPeriod === 'week' && salesWeekGroups.length > 0 && (
                <div
                  role="tablist"
                  aria-label="Chọn tuần xếp hạng"
                  className="mb-2.5 sm:mb-3 flex flex-wrap items-center gap-1 sm:gap-1.5"
                >
                  {salesWeekGroups.map((wk, idx) => {
                    const isActive = idx === activeRankWeekIdx;
                    return (
                      <button
                        key={wk.weekNumber}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => setSelectedRankWeekIdx(idx)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2 sm:px-2.5 py-1 text-[10.5px] sm:text-[11.5px] md:text-[12.5px] font-bold transition-colors cursor-pointer tabular-nums ${
                          isActive
                            ? 'bg-[#243b70] text-white shadow-xs'
                            : 'bg-[#f1f5f9] text-[#475569] hover:bg-[#e2e8f0] hover:text-[#0f172a]'
                        }`}
                      >
                        <span>{wk.label}</span>
                        <span
                          className={`text-[9.5px] sm:text-[10.5px] font-semibold ${
                            isActive ? 'text-white/80' : 'text-[#64748b]'
                          }`}
                        >
                          ({wk.rangeLabel})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Selectable Day Picker + Quick Week Day Buttons when viewing Daily Ranking */}
              {rankingPeriod === 'day' && reportData.dailySales.length > 0 && (
                <div className="mb-2.5 sm:mb-3 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={activeRankDayIdx <= 0}
                      onClick={() => setSelectedRankDayIdx(Math.max(0, activeRankDayIdx - 1))}
                      aria-label="Ngày trước"
                      className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#eff6ff] disabled:opacity-40 text-[#334155] flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <select
                      aria-label="Chọn ngày xem bảng xếp hạng"
                      value={activeRankDayIdx}
                      onChange={(e) => setSelectedRankDayIdx(Number(e.target.value))}
                      className="flex-1 h-7 sm:h-8 rounded-lg border border-[#e2e8f0] bg-white px-2 text-[11.5px] sm:text-[12.5px] font-bold text-[#0f172a] tabular-nums focus:border-[#243b70] focus:outline-none cursor-pointer"
                    >
                      {reportData.dailySales.map((d, idx) => {
                        const isTodayOpt = d.isoDate === reportData.todayIso;
                        return (
                          <option key={d.isoDate || d.label} value={idx}>
                            Ngày {d.label}{isTodayOpt ? ' (Hôm nay)' : ''}
                          </option>
                        );
                      })}
                    </select>
                    <button
                      type="button"
                      disabled={activeRankDayIdx >= reportData.dailySales.length - 1}
                      onClick={() =>
                        setSelectedRankDayIdx(
                          Math.min(reportData.dailySales.length - 1, activeRankDayIdx + 1)
                        )
                      }
                      aria-label="Ngày sau"
                      className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#eff6ff] disabled:opacity-40 text-[#334155] flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    {activeRankDayIdx !== defaultRankDayIdx && (
                      <button
                        type="button"
                        onClick={() => setSelectedRankDayIdx(defaultRankDayIdx)}
                        className="h-7 sm:h-8 px-2 rounded-lg bg-[#eff6ff] border border-[#bfdbfe] text-[10.5px] sm:text-[11.5px] font-bold text-[#243b70] whitespace-nowrap cursor-pointer"
                      >
                        Hôm nay
                      </button>
                    )}
                  </div>

                  {activeRankDayWeek && activeRankDayWeek.days.length > 0 && (
                    <div className="grid grid-cols-7 gap-1">
                      {activeRankDayWeek.days.map((slot) => {
                        if (slot.dailyIdx < 0) return null;
                        const isActive = slot.dailyIdx === activeRankDayIdx;
                        const isTodaySlot = slot.isoDate === reportData.todayIso;
                        const dayNum = slot.date.split('-')[0] || slot.date;
                        const shortWd =
                          slot.dayName === 'CHỦ NHẬT'
                            ? 'CN'
                            : slot.dayName === 'THỨ HAI'
                            ? 'T2'
                            : slot.dayName === 'THỨ BA'
                            ? 'T3'
                            : slot.dayName === 'THỨ TƯ'
                            ? 'T4'
                            : slot.dayName === 'THỨ NĂM'
                            ? 'T5'
                            : slot.dayName === 'THỨ SÁU'
                            ? 'T6'
                            : 'T7';
                        return (
                          <button
                            key={slot.isoDate || slot.date}
                            type="button"
                            onClick={() => setSelectedRankDayIdx(slot.dailyIdx)}
                            className={`rounded-lg py-1 px-0.5 text-center transition-colors cursor-pointer tabular-nums border ${
                              isActive
                                ? 'bg-[#243b70] border-[#243b70] text-white'
                                : isTodaySlot
                                ? 'bg-[#eff6ff] border-[#bfdbfe] text-[#243b70]'
                                : 'bg-[#f8fafc] border-[#edf1f7] text-[#475569] hover:bg-[#edf1f7]'
                            }`}
                          >
                            <div className={`text-[9px] font-semibold leading-none ${isActive ? 'text-white/80' : 'text-[#64748b]'}`}>
                              {shortWd}
                            </div>
                            <div className="mt-0.5 text-[10.5px] sm:text-[11px] font-extrabold leading-none">
                              {dayNum}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-1.5 sm:space-y-3">
                {rankedStaff.map((staff, idx) => {
                  const isSelected = selectedStaff === staff.name;
                  return (
                    <button
                      key={staff.name}
                      type="button"
                      onClick={() => toggleStaffFilter(staff.name)}
                      className={`w-full text-left rounded-xl border p-2.5 sm:p-3.5 transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-[#eff6ff]/70 border-[#243b70]'
                          : 'bg-[#fcfdff] border-[#edf1f7] hover:border-[#cbd5e1] hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                          <span
                            className={`w-4.5 h-4.5 sm:w-5 sm:h-5 rounded-full inline-flex items-center justify-center text-[10.5px] sm:text-[11px] md:text-[13px] font-bold shrink-0 ${
                              idx === 0
                                ? 'bg-[#243b70] text-white'
                                : 'bg-[#edf1f7] text-[#475569]'
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: staff.dotColor }}
                          />
                          <span className="text-[12px] sm:text-[13px] md:text-[15px] font-bold text-[#0f172a] truncate">
                            {staff.name}
                          </span>
                        </div>

                        <div className="text-right shrink-0 tabular-nums">
                          <span className="text-[13px] sm:text-[14px] md:text-[16.5px] font-extrabold text-[#243b70]">
                            {staff.displayVal > 0 ? formatShortVND(staff.displayVal) : '0'}
                          </span>
                          <span className="text-[10.5px] sm:text-[11.5px] md:text-[13.5px] text-[#94a3b8]">
                            {' '}
                            / {formatShortVND(staff.displayTarget)}
                          </span>
                        </div>
                      </div>

                      <div className="mt-1.5 sm:mt-2.5 h-1.5 sm:h-2 w-full rounded-full bg-[#edf1f7] overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${Math.min(
                              100,
                              Math.max(staff.displayVal > 0 ? 4 : 0, staff.displayPct)
                            )}%`,
                            backgroundColor: staff.barColor,
                          }}
                        />
                      </div>

                      <div className="mt-1.5 sm:mt-2 flex items-center justify-between gap-2 text-[10.5px] sm:text-[11.5px] md:text-[13.5px] tabular-nums">
                        <span className="text-[#64748b] truncate">
                          Đạt {formatPctVN(staff.displayPct)} · Ngày: {formatShortVND(staff.todayTarget)}
                        </span>
                        <span
                          className={`font-bold shrink-0 ${
                            staff.projectedPct >= 100 ? 'text-[#15803d]' : 'text-[#64748b]'
                          }`}
                        >
                          DK: {formatPctVN(staff.projectedPct)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right: Doanh số theo từng ngày + Bảng số liệu chi tiết */}
            <div className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3 sm:mb-5">
                <div className="min-w-0">
                  <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                    Doanh số theo từng ngày
                  </h2>
                  <p className="text-[11px] sm:text-[11.5px] md:text-[13.5px] text-[#64748b] mt-0.5 truncate">
                    {selectedStaff ? `Nhân viên: ${selectedStaff}` : 'Tổng doanh số toàn cửa hàng'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowFullMonth((p) => !p)}
                  className="rounded-lg border border-[#bfdbfe] bg-white hover:bg-[#eff6ff] px-2.5 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-[11.5px] md:text-[13.5px] font-bold text-[#243b70] transition-colors cursor-pointer whitespace-nowrap"
                >
                  {showFullMonth
                    ? '10 ngày'
                    : `Cả tháng (${reportData.dailySales.length}n)`}
                </button>
              </div>

              {/* Clean Responsive Bar Chart (10-day view fits mobile width cleanly without horizontal scroll) */}
              <div className="overflow-x-auto pb-1 sm:pb-2">
                <div
                  className={`relative flex items-end gap-1 sm:gap-3 pt-5 sm:pt-7 pb-6 sm:pb-7 pl-9 sm:pl-12 pr-1 sm:pr-2 h-[185px] sm:h-[270px] ${
                    showFullMonth ? 'min-w-[820px] sm:min-w-[960px]' : 'w-full sm:min-w-[540px]'
                  }`}
                >
                  {/* Y-axis horizontal gridlines */}
                  {[1, 0.75, 0.5, 0.25, 0].map((ratio) => {
                    const yVal = chartMaxY * ratio;
                    const bottomPct = ratio * 100;
                    return (
                      <div
                        key={ratio}
                        className="absolute left-9 sm:left-12 right-1 sm:right-2 border-b border-[#f1f5f9] pointer-events-none"
                        style={{ bottom: `calc(24px + ${bottomPct * 0.76}%)` }}
                      >
                        <span className="absolute -left-9 sm:-left-12 -top-2 w-8 sm:w-10 text-right text-[9.5px] sm:text-[11px] md:text-[12.5px] font-medium text-[#64748b] tabular-nums">
                          {ratio === 0 ? '0' : formatShortVND(yVal)}
                        </span>
                      </div>
                    );
                  })}

                  {/* Bars */}
                  <div className="relative z-10 flex-1 h-full flex items-end justify-around gap-0.5 sm:gap-3">
                    {chartDailyRows.map((row) => {
                      const barPct = chartMaxY > 0 ? (row.sales / chartMaxY) * 100 : 0;
                      const targetPct =
                        row.dailyTarget && chartMaxY > 0
                          ? (row.dailyTarget / chartMaxY) * 100
                          : 0;
                      const isToday = row.isoDate === reportData.todayIso;
                      const shortDayLabel = row.label.split('-')[0] || row.label;

                      return (
                        <div
                          key={row.label}
                          className="flex-1 h-full flex flex-col items-center justify-end relative group min-w-0"
                        >
                          {/* Dashed crimson daily target line for today & upcoming days */}
                          {row.dailyTarget && row.dailyTarget > 0 && (
                            <div
                              className="absolute left-0.5 right-0.5 sm:left-1 sm:right-1 border-t-2 border-dashed border-[#b91c1c] z-20 pointer-events-none"
                              style={{ bottom: `${Math.min(95, targetPct * 0.88)}%` }}
                              title={`Target ngày ${row.label}: ${formatVND(row.dailyTarget)}`}
                            />
                          )}

                          {/* Actual bar */}
                          {row.sales > 0 && (
                            <div className="w-full max-w-[24px] sm:max-w-[38px] flex flex-col items-center justify-end h-full">
                              <span className="mb-0.5 sm:mb-1 text-[8.5px] sm:text-[10.5px] md:text-[12px] font-bold text-[#243b70] tabular-nums whitespace-nowrap">
                                {formatShortVND(row.sales).replace('tr', '')}
                                <span className="hidden sm:inline">{formatShortVND(row.sales).includes('tr') ? 'tr' : ''}</span>
                              </span>
                              <div
                                className={`w-full rounded-t-[4px] sm:rounded-t-[5px] transition-all ${
                                  isToday
                                    ? 'bg-[#3b5bdb] group-hover:bg-[#243b70]'
                                    : 'bg-[#243b70] group-hover:bg-[#1c2f5c]'
                                }`}
                                style={{ height: `${Math.max(4, barPct * 0.88)}%` }}
                                title={`${row.label}: ${formatVND(row.sales)}`}
                              />
                            </div>
                          )}

                          <span
                            className={`absolute -bottom-5 sm:-bottom-6 text-[9.5px] sm:text-[11px] md:text-[12.5px] tabular-nums whitespace-nowrap ${
                              isToday
                                ? 'font-bold text-[#243b70]'
                                : 'font-medium text-[#64748b]'
                            }`}
                          >
                            <span className="sm:hidden">{shortDayLabel}</span>
                            <span className="hidden sm:inline">{row.label}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Detail Daily Data Table (fits mobile width cleanly without horizontal scroll) */}
              <div className="mt-3 sm:mt-5 pt-3 sm:pt-4 border-t border-[#eef2f6]">
                <div className="flex items-center justify-between gap-2 mb-2 sm:mb-3">
                  <span className="text-[10.5px] sm:text-[11px] md:text-[13px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    Chi tiết ngày ({chartDailyRows.length}n)
                  </span>
                  <span className="text-[11.5px] sm:text-[12.5px] md:text-[14.5px] font-extrabold text-[#243b70] tabular-nums">
                    Tổng: {formatVND(chartTotalSales)}
                  </span>
                </div>

                <div className="overflow-x-auto max-h-[260px] sm:max-h-[380px] overflow-y-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#e2e8f0] text-[10px] sm:text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                        <th className="py-1.5 sm:py-2.5 pr-1.5 sm:pr-3">Ngày</th>
                        <th className="py-1.5 sm:py-2.5 px-1.5 sm:px-3 text-right">Doanh số</th>
                        <th className="py-1.5 sm:py-2.5 px-1.5 sm:px-3 text-right">Target</th>
                        <th className="py-1.5 sm:py-2.5 pl-1.5 sm:pl-3 text-right">Đạt (%)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f1f5f9] text-[11.5px] sm:text-[12.5px] md:text-[14.5px]">
                      {chartDailyRows.map((row) => {
                        const pct =
                          row.dailyTarget && row.dailyTarget > 0
                            ? (row.sales / row.dailyTarget) * 100
                            : null;
                        const isToday = row.isoDate === reportData.todayIso;
                        return (
                          <tr
                            key={row.label}
                            className={isToday ? 'bg-[#eff6ff]/50' : 'hover:bg-[#f8fafc]'}
                          >
                            <td className="py-1.5 sm:py-2.5 pr-1.5 sm:pr-3 font-semibold text-[#334155] tabular-nums whitespace-nowrap">
                              {row.label}
                              {isToday && (
                                <span className="ml-1 text-[9.5px] sm:text-[10.5px] md:text-[12px] font-bold uppercase text-[#243b70]">
                                  (Nay)
                                </span>
                              )}
                            </td>
                            <td className="py-1.5 sm:py-2.5 px-1.5 sm:px-3 text-right font-bold text-[#243b70] tabular-nums whitespace-nowrap">
                              <span className="sm:hidden">{row.sales > 0 ? formatShortVND(row.sales) : '—'}</span>
                              <span className="hidden sm:inline">{row.sales > 0 ? formatVND(row.sales) : '—'}</span>
                            </td>
                            <td className="py-1.5 sm:py-2.5 px-1.5 sm:px-3 text-right text-[#64748b] tabular-nums whitespace-nowrap">
                              <span className="sm:hidden">{row.dailyTarget ? formatShortVND(row.dailyTarget) : '—'}</span>
                              <span className="hidden sm:inline">{row.dailyTarget ? formatVND(row.dailyTarget) : '—'}</span>
                            </td>
                            <td
                              className={`py-1.5 sm:py-2.5 pl-1.5 sm:pl-3 text-right font-bold tabular-nums whitespace-nowrap ${
                                pct !== null && pct >= 100
                                  ? 'text-[#15803d]'
                                  : pct !== null && pct > 0
                                  ? 'text-[#243b70]'
                                  : 'text-[#0f172a]'
                              }`}
                            >
                              {pct !== null ? formatPctVN(pct) : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </section>

          {/* Section 4: Chỉ tiêu Doanh số theo Tuần (2-col compact grid on mobile) */}
          <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
            <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a] mb-2.5 sm:mb-4">
              Chỉ tiêu Doanh số theo Tuần
            </h2>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3.5">
              {weeklyCards.map((wk) => {
                const pct = wk.target > 0 ? (wk.actual / wk.target) * 100 : 0;
                const isExceeded = wk.missing < 0;
                return (
                  <div
                    key={wk.label}
                    className="rounded-xl bg-[#f4f7fc] border border-[#e6edf7] p-2.5 sm:p-4"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10.5px] sm:text-[11.5px] md:text-[13.5px] font-extrabold uppercase tracking-[0.04em] text-[#0f172a]">
                        {wk.label}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full px-1.5 sm:px-2.5 py-0.5 text-[10px] sm:text-[11px] md:text-[13px] font-bold tabular-nums ${
                          pct >= 100
                            ? 'bg-[#dcfce7] text-[#15803d]'
                            : pct > 0
                            ? 'bg-[#dbeafe] text-[#1d4ed8]'
                            : 'bg-[#e2e8f0] text-[#475569]'
                        }`}
                      >
                        {formatPctVN(pct)}
                      </span>
                    </div>

                    <div className="mt-1 sm:mt-2 text-[15px] sm:text-[20px] md:text-[26px] font-extrabold text-[#243b70] tabular-nums leading-tight">
                      {wk.actual > 0 ? formatShortVND(wk.actual) : '0'}
                    </div>
                    <div className="mt-0.5 text-[10.5px] sm:text-[11.5px] md:text-[13.5px] text-[#64748b] tabular-nums">
                      Target: {formatShortVND(wk.target)}
                    </div>

                    <div className="mt-2 sm:mt-3 h-1.5 w-full rounded-full bg-[#dce4f0] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#243b70]"
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>

                    <div className="mt-2 sm:mt-3 pt-1.5 sm:pt-2.5 border-t border-[#e2e8f0] space-y-0.5 sm:space-y-1 text-[10.5px] sm:text-[11.5px] md:text-[13.5px] tabular-nums">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[#64748b]">Dự kiến:</span>
                        <span className="font-bold text-[#0f172a]">
                          {wk.projected > 0 ? formatShortVND(wk.projected) : '0'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[#64748b]">
                          {isExceeded ? 'Vượt:' : 'Thiếu:'}
                        </span>
                        <span
                          className={`font-bold ${
                            isExceeded ? 'text-[#15803d]' : 'text-[#dc2626]'
                          }`}
                        >
                          {isExceeded
                            ? `+${formatShortVND(Math.abs(wk.missing))}`
                            : formatShortVND(wk.missing)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Section 5: Tổng giá trị hàng đặt (2-col compact grid on mobile) */}
          <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
            <div className="flex items-center justify-between gap-2 mb-2.5 sm:mb-4">
              <div className="min-w-0">
                <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a] leading-tight">
                  Tổng giá trị hàng đặt
                  <span className="hidden sm:inline"> (Tất cả đơn chưa trả)</span>
                </h2>
                <p className="hidden sm:block text-[12px] md:text-[14px] text-[#64748b] mt-0.5">
                  Bao gồm tất cả đơn đặt chưa có hàng và đã có hàng (đồng bộ trực tiếp từ Google Sheets)
                </p>
              </div>

              <div className="rounded-lg sm:rounded-xl bg-[#f1f5fb] border border-[#dce5f4] px-2.5 py-1.5 sm:px-4 sm:py-2 text-right shrink-0">
                <p className="text-[10px] sm:text-[11px] md:text-[12.5px] font-semibold text-[#64748b]">Tổng cửa hàng</p>
                <p className="text-[14px] sm:text-[18.5px] md:text-[24px] font-extrabold text-[#243b70] tabular-nums leading-tight">
                  {formatVND(pendingOrdersSummary.totalPending)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-3">
              {pendingOrdersSummary.byStaff.map((item) => (
                <div
                  key={item.name}
                  className="rounded-xl border border-[#e8eef6] bg-[#fcfdff] px-2.5 py-2 sm:px-4 sm:py-3.5"
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: item.dotColor }}
                    />
                    <span className="text-[11.5px] sm:text-[12.5px] md:text-[14.5px] font-bold text-[#0f172a] truncate">
                      {item.name}
                    </span>
                  </div>
                  <div className="mt-1 sm:mt-2 text-[13.5px] sm:text-[17px] md:text-[21px] font-extrabold text-[#243b70] tabular-nums">
                    {formatVND(item.value)}
                  </div>
                  <div className="mt-1 sm:mt-2 pt-1 sm:pt-2 border-t border-[#f1f5f9] flex items-center justify-between text-[10.5px] sm:text-[11.5px] md:text-[13.5px]">
                    <span className="text-[#64748b]">Tỷ trọng</span>
                    <span className="font-bold text-[#0f172a] tabular-nums">
                      {formatPctVN(item.pct)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {/* ==================== TAB 2: NHÂN VIÊN & NHÓM HÀNG ==================== */}
      {activeSubTab === 'staff_groups' && (
        <>
          {/* Section 1: Chỉ số AOV & IPT (2-col compact grid on mobile) */}
          <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
            <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a] mb-2.5 sm:mb-4">
              Chỉ số AOV & IPT (Hiện tại & Theo tuần)
            </h2>

            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-3">
              {reportData.staff.map((staff) => (
                <div
                  key={staff.name}
                  className="rounded-xl bg-[#f4f7fc] border border-[#e6edf7] p-2.5 sm:p-4"
                >
                  <h3 className="text-[11.5px] sm:text-[13px] md:text-[15px] font-bold text-[#0f172a] mb-1.5 sm:mb-3 truncate">
                    {staff.name}
                  </h3>

                  <div className="space-y-1 sm:space-y-1.5 text-[11px] sm:text-[12px] md:text-[14px] tabular-nums">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[#64748b]">AOV nay:</span>
                      <span className="font-extrabold text-[#243b70]">
                        {formatShortVND(staff.aovCurrent)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[#64748b]">AOV tuần:</span>
                      <span className="font-bold text-[#0f172a]">
                        {formatShortVND(staff.aovWeek)}
                      </span>
                    </div>
                    <div className="pt-1 sm:pt-1.5 mt-1 sm:mt-1.5 border-t border-[#e2e8f0]/80 flex items-center justify-between gap-1">
                      <span className="text-[#64748b]">IPT nay:</span>
                      <span className="font-extrabold text-[#9333ea]">
                        {formatDecimalVN(staff.iptCurrent)}
                        <span className="hidden sm:inline"> món/bill</span>
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[#64748b]">IPT tuần:</span>
                      <span className="font-bold text-[#0f172a]">
                        {formatDecimalVN(staff.iptWeek)}
                        <span className="hidden sm:inline"> món/bill</span>
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 2: Doanh số theo Tuần (Zero-scroll compact cards on mobile, heatmap matrix on desktop) */}
          <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-5 py-2.5 sm:py-4 border-b border-[#eef2f6] flex flex-col lg:flex-row lg:items-center justify-between gap-2 sm:gap-3">
              <div>
                <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                  Doanh số theo Tuần
                </h2>
                {activeSalesWeek && (
                  <p className="text-[11px] sm:text-[12px] md:text-[13.5px] text-[#64748b] mt-0.5 tabular-nums">
                    <strong className="text-[#243b70]">{activeSalesWeek.label}</strong> ({activeSalesWeek.rangeLabel}) · Tổng:{' '}
                    <strong className="text-[#243b70]">{formatShortVND(activeWeekRows.grandTotal)}</strong>
                  </p>
                )}
              </div>

              {/* Week Selector Pills */}
              <div
                role="tablist"
                aria-label="Chọn tuần xem doanh số"
                className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
              >
                {salesWeekGroups.map((wk, idx) => {
                  const isActive = idx === activeSalesWeekIdx;
                  return (
                    <button
                      key={wk.weekNumber}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setSelectedSalesWeekIdx(idx)}
                      className={`inline-flex items-center gap-1 sm:gap-1.5 rounded-lg sm:rounded-xl px-2.5 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-[12px] md:text-[13.5px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                        isActive
                          ? 'bg-[#243b70] text-white shadow-xs'
                          : 'bg-[#f1f5f9] text-[#475569] hover:bg-[#e2e8f0] hover:text-[#0f172a]'
                      }`}
                    >
                      <span>{wk.label}</span>
                      <span
                        className={`text-[10px] sm:text-[10.5px] md:text-[11.5px] font-semibold ${
                          isActive ? 'text-white/80' : 'text-[#64748b]'
                        }`}
                      >
                        ({wk.rangeLabel})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Mobile Zero-Horizontal-Scroll Weekly Cards (< md) */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {activeWeekRows.staffRows.map(({ staff, values, total }) => (
                <div key={staff.name} className="p-2.5 space-y-1.5 tabular-nums">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-bold text-[#0f172a] truncate">{staff.name}</span>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[11.5px] font-extrabold ${
                        total > 0 ? 'bg-[#fde8e8] text-[#243b70]' : 'bg-[#f1f5f9] text-[#64748b]'
                      }`}
                    >
                      {total > 0 ? formatShortVND(total) : '0'}
                    </span>
                  </div>
                  <div className="grid grid-cols-7 gap-1">
                    {values.map((val, idx) => {
                      const slot = activeSalesWeek?.days[idx];
                      const isTodayCol = slot?.isoDate === todayIsoVN;
                      const dayNum = slot?.date?.split('-')[0] || '';
                      return (
                        <div
                          key={slot?.isoDate || idx}
                          className={`rounded-md px-0.5 py-1 text-center border ${
                            isTodayCol
                              ? 'border-[#93c5fd] bg-[#eff6ff]'
                              : val > 0
                              ? 'border-[#fecaca] bg-[#fde8e8]/70'
                              : 'border-[#f1f5f9] bg-[#f8fafc]'
                          }`}
                        >
                          <div className="text-[9px] font-semibold text-[#64748b] leading-none">{dayNum}</div>
                          <div
                            className={`mt-0.5 text-[9.5px] font-extrabold leading-none truncate ${
                              val > 0 ? 'text-[#0f172a]' : 'text-[#94a3b8]'
                            }`}
                          >
                            {val > 0 ? formatShortVND(val).replace('tr', 't') : '—'}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
              {/* Store totals mobile strip */}
              <div className="p-2.5 bg-[#f8fafc] space-y-1.5 tabular-nums">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-extrabold uppercase text-[#0f172a]">Tổng cửa hàng</span>
                  <span className="rounded-md bg-[#243b70] px-2 py-0.5 text-[11.5px] font-extrabold text-white">
                    {activeWeekRows.grandTotal > 0 ? formatShortVND(activeWeekRows.grandTotal) : '0'}
                  </span>
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {activeWeekRows.dayTotals.map((daySum, idx) => {
                    const slot = activeSalesWeek?.days[idx];
                    const dayNum = slot?.date?.split('-')[0] || '';
                    return (
                      <div key={idx} className="rounded-md bg-[#eff6ff] px-0.5 py-1 text-center">
                        <div className="text-[9px] font-semibold text-[#64748b] leading-none">{dayNum}</div>
                        <div className="mt-0.5 text-[9.5px] font-extrabold text-[#243b70] leading-none truncate">
                          {daySum > 0 ? formatShortVND(daySum).replace('tr', 't') : '—'}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Desktop Full Heatmap Matrix (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[980px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#e2e8f0] text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-3 pl-5 pr-3 w-[200px]">Nhân viên</th>
                    {(activeSalesWeek?.days || []).map((d) => {
                      const isTodayCol = d.isoDate === todayIsoVN;
                      return (
                        <th
                          key={d.isoDate || d.date}
                          className={`py-3 px-2 text-right ${isTodayCol ? 'bg-[#eff6ff]/70' : ''}`}
                        >
                          <div className={isTodayCol ? 'text-[#243b70]' : ''}>{d.dayName}</div>
                          <div
                            className={`text-[12px] font-medium tabular-nums ${
                              isTodayCol ? 'text-[#2563eb] font-bold' : 'text-[#94a3b8]'
                            }`}
                          >
                            {d.date}
                          </div>
                        </th>
                      );
                    })}
                    <th className="py-3 pl-2 pr-5 text-right w-[140px]">Tổng tuần</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[14.5px]">
                  {activeWeekRows.staffRows.map(({ staff, values, total }) => (
                    <tr key={staff.name} className="hover:bg-[#f8fafc]/70">
                      <td className="py-3 pl-5 pr-3 font-bold text-[#0f172a] whitespace-nowrap">
                        {staff.name}
                      </td>
                      {values.map((val, idx) => {
                        const slot = activeSalesWeek?.days[idx];
                        const isTodayCol = slot?.isoDate === todayIsoVN;
                        return (
                          <td
                            key={slot?.isoDate || idx}
                            className={`py-2.5 px-1.5 text-right tabular-nums ${
                              isTodayCol ? 'bg-[#eff6ff]/40' : ''
                            }`}
                          >
                            {val > 0 ? (
                              <div className="rounded-lg bg-[#fde8e8] px-3 py-1.5 font-bold text-[#0f172a]">
                                {formatShortVND(val)}
                              </div>
                            ) : (
                              <span className="text-[#94a3b8] px-3">—</span>
                            )}
                          </td>
                        );
                      })}
                      <td className="py-2.5 pl-1.5 pr-5 text-right tabular-nums">
                        <div
                          className={`rounded-lg px-3 py-1.5 font-extrabold ${
                            total > 0
                              ? 'bg-[#fde8e8] text-[#243b70]'
                              : 'bg-[#f1f5f9] text-[#64748b]'
                          }`}
                        >
                          {total > 0 ? formatShortVND(total) : '0'}
                        </div>
                      </td>
                    </tr>
                  ))}

                  {/* Store Weekly Totals Footer Row */}
                  <tr className="bg-[#f8fafc] border-t border-[#e2e8f0]">
                    <td className="py-3 pl-5 pr-3 text-[13.5px] font-extrabold uppercase text-[#0f172a] whitespace-nowrap">
                      Tổng cửa hàng
                    </td>
                    {activeWeekRows.dayTotals.map((daySum, idx) => (
                      <td key={idx} className="py-2.5 px-1.5 text-right tabular-nums">
                        {daySum > 0 ? (
                          <div className="rounded-lg bg-[#eff6ff] px-3 py-1.5 font-extrabold text-[#243b70]">
                            {formatShortVND(daySum)}
                          </div>
                        ) : (
                          <span className="text-[#94a3b8] px-3">—</span>
                        )}
                      </td>
                    ))}
                    <td className="py-2.5 pl-1.5 pr-5 text-right tabular-nums">
                      <div className="rounded-lg bg-[#243b70] px-3 py-1.5 font-extrabold text-white">
                        {activeWeekRows.grandTotal > 0
                          ? formatShortVND(activeWeekRows.grandTotal)
                          : '0'}
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 3: Product Groups Horizontal Bars + Top 3M Best Sellers */}
          <section className="grid grid-cols-1 xl:grid-cols-2 gap-2.5 sm:gap-4">
            {/* Left: Nhóm hàng bán đến ngày hiện tại */}
            <div className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
              <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a] mb-2.5 sm:mb-4">
                Nhóm hàng bán đến hôm nay
              </h2>

              <div className="grid grid-cols-2 sm:grid-cols-1 gap-x-3 gap-y-2 sm:space-y-3 sm:gap-0">
                {reportData.productGroupsCurrent.map((g) => {
                  const pct = Math.round((g.count / maxGroupCount) * 100);
                  return (
                    <div key={g.code} className="flex items-center gap-2 sm:gap-3">
                      <span className="w-9 sm:w-11 text-[10.5px] sm:text-[11.5px] md:text-[13.5px] font-bold text-[#334155] shrink-0">
                        {g.code}
                      </span>
                      <div className="flex-1 h-2 sm:h-2.5 rounded-full bg-[#f1f5f9] overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${pct}%`, backgroundColor: g.color }}
                        />
                      </div>
                      <span className="w-6 sm:w-7 text-right text-[11px] sm:text-[12px] md:text-[14px] font-extrabold text-[#0f172a] tabular-nums shrink-0">
                        {g.count}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Bán chạy 3 tháng gần nhất */}
            <div className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
              <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a] mb-2.5 sm:mb-4">
                Bán chạy 3 tháng ({reportData.topSkus3M.length} mã · {reportData.topGroups3M.length} nhóm)
              </h2>

              <div className="grid grid-cols-2 gap-2 sm:gap-4">
                {/* Top SKUs */}
                <div>
                  <p className="text-[10px] sm:text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b] mb-1.5 sm:mb-2">
                    Top mã ({reportData.topSkus3M.length})
                  </p>
                  <div className="space-y-1 sm:space-y-1.5">
                    {reportData.topSkus3M.map((sku) => (
                      <div
                        key={sku.code}
                        className="flex items-center justify-between rounded-lg bg-[#f4f7fc] px-2 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-[12px] md:text-[14px]"
                      >
                        <span className="font-bold text-[#0f172a] font-mono-code text-[10.5px] sm:text-[11.5px] md:text-[13.5px] truncate pr-1">
                          {sku.code}
                        </span>
                        <span className="font-extrabold text-[#243b70] tabular-nums shrink-0">
                          {sku.count}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Top Product Groups */}
                <div>
                  <p className="text-[10px] sm:text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b] mb-1.5 sm:mb-2">
                    Top nhóm ({reportData.topGroups3M.length})
                  </p>
                  <div className="space-y-1 sm:space-y-1.5">
                    {reportData.topGroups3M.map((grp) => (
                      <div
                        key={grp.code}
                        className="flex items-center justify-between rounded-lg bg-[#f4f7fc] px-2 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-[12px] md:text-[14px]"
                      >
                        <span className="font-bold text-[#0f172a] text-[10.5px] sm:text-[11.5px] md:text-[13.5px] truncate pr-1">
                          {grp.code}
                        </span>
                        <span className="font-extrabold text-[#9333ea] tabular-nums shrink-0">
                          {grp.count}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Section 4: Nhóm hàng bán theo Tuần (Zero-scroll pills on mobile, full 15-group matrix on desktop) */}
          <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-5 py-2.5 sm:py-4 border-b border-[#eef2f6] flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                Nhóm hàng bán theo Tuần
              </h2>
              <span className="md:hidden rounded-md bg-[#fde8e8] px-2 py-0.5 text-[11px] font-extrabold text-[#243b70] tabular-nums">
                Tổng: {groupTotalsRow.grandTotal} món
              </span>
            </div>

            {/* Mobile Zero-Horizontal-Scroll Product Group Cards (< md) */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {reportData.staff.map((staff) => {
                const nonZeroCols = reportData.productGroupColumns
                  .map((col) => ({ col, cnt: staff.groupCountsWeek[col] || 0 }))
                  .filter((x) => x.cnt > 0);
                const rowTotal = nonZeroCols.reduce((s, x) => s + x.cnt, 0);
                return (
                  <div key={staff.name} className="p-2.5 space-y-1.5 tabular-nums">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-bold text-[#0f172a] truncate">{staff.name}</span>
                      <span className="rounded-md bg-[#fde8e8] px-2 py-0.5 text-[11px] font-extrabold text-[#243b70]">
                        {rowTotal} món
                      </span>
                    </div>
                    {nonZeroCols.length === 0 ? (
                      <p className="text-[11px] text-[#94a3b8]">Chưa có dữ liệu nhóm hàng trong tuần</p>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {nonZeroCols.map(({ col, cnt }) => (
                          <span
                            key={col}
                            className="inline-flex items-center gap-1 rounded-md bg-[#f4f7fc] border border-[#e2e8f0] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#334155]"
                          >
                            <span>{col}:</span>
                            <strong className="font-extrabold text-[#243b70]">{cnt}</strong>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Full 15-Group Matrix (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[1320px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#e2e8f0] text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-3 pl-5 pr-3 w-[180px]">Nhân viên</th>
                    {reportData.productGroupColumns.map((col) => (
                      <th key={col} className="py-3 px-1.5 text-center">
                        {col}
                      </th>
                    ))}
                    <th className="py-3 pl-2 pr-5 text-right w-[110px]">Tổng món</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[14px] tabular-nums">
                  {reportData.staff.map((staff) => {
                    const rowTotal = reportData.productGroupColumns.reduce(
                      (s, col) => s + (staff.groupCountsWeek[col] || 0),
                      0
                    );
                    return (
                      <tr key={staff.name} className="hover:bg-[#f8fafc]/70">
                        <td className="py-3 pl-5 pr-3 font-bold text-[#0f172a] whitespace-nowrap">
                          {staff.name}
                        </td>
                        {reportData.productGroupColumns.map((col) => {
                          const cnt = staff.groupCountsWeek[col] || 0;
                          return (
                            <td key={col} className="py-2 px-1 text-center">
                              {cnt > 0 ? (
                                <div className="rounded-lg bg-[#fde8e8] py-1.5 font-bold text-[#0f172a]">
                                  {cnt}
                                </div>
                              ) : (
                                <span className="text-[#64748b]">0</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="py-2 pl-2 pr-5 text-right">
                          <div className="rounded-lg bg-[#fde8e8] px-3 py-1.5 font-extrabold text-[#243b70]">
                            {rowTotal}
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {/* Summary Footer Row */}
                  <tr className="bg-[#f8fafc] border-t border-[#e2e8f0]">
                    <td className="py-3 pl-5 pr-3 text-[13.5px] font-extrabold uppercase text-[#0f172a] whitespace-nowrap">
                      Tổng món theo nhóm hàng
                    </td>
                    {reportData.productGroupColumns.map((col) => {
                      const cnt = groupTotalsRow.totals[col] || 0;
                      return (
                        <td key={col} className="py-2.5 px-1 text-center">
                          {cnt > 0 ? (
                            <div className="rounded-lg bg-[#fde8e8] py-1.5 font-extrabold text-[#0f172a]">
                              {cnt}
                            </div>
                          ) : (
                            <span className="text-[#94a3b8]">0</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="py-2.5 pl-2 pr-5 text-right">
                      <div className="rounded-lg bg-[#fde8e8] px-3 py-1.5 font-extrabold text-[#243b70]">
                        {groupTotalsRow.grandTotal}
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ==================== TAB 3: CHỈ TIÊU KPI ==================== */}
      {activeSubTab === 'kpi' && (
        <section className="space-y-2.5 sm:space-y-4">
          <div className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
            <div>
              <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                Theo dõi Target & Chỉ tiêu KPI
              </h2>
              <p className="text-[11px] sm:text-[12px] md:text-[14px] text-[#64748b] mt-0.5">
                Target tháng:{' '}
                <strong className="text-[#243b70] tabular-nums">
                  {formatVND(effectiveMonthTarget)}
                </strong>{' '}
                · BQ/NV:{' '}
                <strong className="text-[#243b70] tabular-nums">
                  {formatVND(staffMonthlyTarget)}
                </strong>
              </p>
            </div>
          </div>

          {/* Live KPI Checklist from Google Sheet R3..R15 */}
          {reportData.kpiChecklist.length > 0 && (
            <div className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
              <div className="px-3 md:px-6 py-2.5 md:py-4 border-b border-[#eef2f6] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[13.5px] sm:text-[15.5px] md:text-[19px] font-extrabold text-[#0f172a]">
                    Bảng Chỉ tiêu KPI Hoạt động & CSKH
                  </h3>
                  <p className="hidden sm:block text-[12px] md:text-[14px] text-[#64748b] mt-0.5">
                    Đồng bộ Google Sheets · Tự động đếm số ảnh (Maps, Check-in) &amp; thư mục con có ảnh (TikTok, Feedback) trên Drive
                  </p>
                </div>

                {/* Achieved vs In-Progress Legend + Drive Recount Trigger */}
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[10.5px] sm:text-[11.5px] md:text-[12.5px] font-bold">
                  {onRefreshDriveKpi && (
                    <button
                      type="button"
                      onClick={onRefreshDriveKpi}
                      disabled={isSyncingDriveKpi}
                      title="Quét lại số hình ảnh và thư mục con trên Google Drive"
                      className="inline-flex items-center gap-1 rounded-md sm:rounded-lg bg-[#eff6ff] hover:bg-[#dbeafe] border border-[#bfdbfe] px-2 sm:px-2.5 py-0.5 sm:py-1 text-[#1d4ed8] transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw
                        className={`w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0 ${
                          isSyncingDriveKpi ? 'animate-spin' : ''
                        }`}
                      />
                      <span>{isSyncingDriveKpi ? 'Đang quét Drive...' : 'Quét Drive'}</span>
                    </button>
                  )}
                  <span className="inline-flex items-center gap-1 rounded-md sm:rounded-lg bg-[#dcfce7] border border-[#22c55e] px-2 sm:px-2.5 py-0.5 sm:py-1 text-[#15803d]">
                    <CheckCircle2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#16a34a] shrink-0" />
                    <span>Đạt</span>
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-md sm:rounded-lg bg-[#fde8e8] border border-[#fecdd3] px-2 sm:px-2.5 py-0.5 sm:py-1 text-[#9f1239]">
                    <span>Chưa đạt</span>
                  </span>
                </div>
              </div>

              {/* Mobile Ultra-Compact Zero-Scroll KPI Grid (< md) */}
              <div className="md:hidden">
                {/* Single Sticky Staff Header Row (eliminates repeating 5 names on every KPI row) */}
                <div className="grid grid-cols-6 gap-1 px-2 py-1.5 bg-[#f8fafc] border-b border-[#e2e8f0] text-[9.5px] font-extrabold uppercase tracking-[0.02em] text-[#475569] text-center">
                  {reportData.kpiShortNames.map((shortName, i) => (
                    <span key={`${shortName}-${i}`} className="truncate">
                      {shortName}
                    </span>
                  ))}
                  <span className="text-[#243b70]">Tổng</span>
                </div>

                <div className="divide-y divide-[#eef2f6]">
                  {reportData.kpiChecklist.map((rawRow) => {
                    const baseRow = normalizeKpiChecklistRow(rawRow);
                    const isTikTokPostRow = /bài\s*đăng\s*tiktok|video\s*tiktok/i.test(baseRow.title);
                    const liveTikTokCounts = isTikTokPostRow
                      ? computeTikTokPostCountsByStaff(bonusData, reportData.kpiShortNames)
                      : null;
                    const row = liveTikTokCounts
                      ? {
                          ...baseRow,
                          counts: liveTikTokCounts,
                          total: liveTikTokCounts.reduce((s, n) => s + n, 0),
                        }
                      : baseRow;
                    const targetPerStaff = extractPerStaffTarget(row.targetDesc);
                    const compactTarget = row.targetDesc.replace(/\s*\n+\s*/g, ' · ').trim();
                    return (
                      <div key={row.id} className="px-2 py-1.5 space-y-1">
                        <div className="flex items-baseline justify-between gap-1.5 min-w-0">
                          <h4 className="text-[11px] font-bold text-[#0f172a] leading-tight truncate">
                            {row.title}
                          </h4>
                          {compactTarget && (
                            <span className="text-[9.5px] text-[#64748b] leading-tight truncate max-w-[46%] shrink-0">
                              {compactTarget}
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-6 gap-1 tabular-nums">
                          {row.counts.map((cnt, idx) => {
                            const folderId = row.driveFolders[idx];
                            const shortName = reportData.kpiShortNames[idx] || `NV${idx + 1}`;
                            const isMet = targetPerStaff !== null && cnt >= targetPerStaff;
                            const cellClass = `h-[24px] rounded-md px-0.5 flex items-center justify-center gap-0.5 border text-[11.5px] font-extrabold leading-none ${
                              isMet
                                ? 'bg-[#dcfce7] border-[#22c55e] text-[#15803d]'
                                : cnt > 0
                                ? 'bg-[#fde8e8] border-[#fecdd3] text-[#0f172a]'
                                : 'bg-[#f8fafc] border-[#f1f5f9] text-[#94a3b8] font-semibold'
                            }`;
                            const content = (
                              <>
                                {isMet && <CheckCircle2 className="w-2.5 h-2.5 text-[#16a34a] shrink-0" />}
                                <span>{cnt}</span>
                                {folderId && <FolderOpen className="w-2.5 h-2.5 text-[#243b70] shrink-0" />}
                              </>
                            );

                            if (folderId) {
                              return (
                                <a
                                  key={idx}
                                  href={`https://drive.google.com/drive/folders/${folderId}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label={`Mở Drive của ${shortName}`}
                                  title={`${shortName}: ${cnt}${targetPerStaff ? `/${targetPerStaff}` : ''} · Mở Drive`}
                                  className={cellClass}
                                >
                                  {content}
                                </a>
                              );
                            }

                            return (
                              <div
                                key={idx}
                                title={
                                  isMet
                                    ? `Đạt chỉ tiêu (${cnt}/${targetPerStaff})`
                                    : targetPerStaff !== null
                                    ? `${cnt}/${targetPerStaff}`
                                    : undefined
                                }
                                className={cellClass}
                              >
                                {content}
                              </div>
                            );
                          })}
                          <div
                            className={`h-[24px] rounded-md flex items-center justify-center text-[11.5px] font-extrabold leading-none ${
                              row.total > 0
                                ? 'bg-[#eff6ff] text-[#243b70]'
                                : 'bg-[#f1f5f9] text-[#64748b]'
                            }`}
                          >
                            {row.total}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Desktop Full Large-Number Table (>= md) */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[980px] text-left border-collapse">
                  <thead>
                    <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[13.5px] font-extrabold uppercase tracking-[0.04em] text-[#475569]">
                      <th className="py-3.5 pl-6 pr-3 w-[250px]">Nội dung</th>
                      <th className="py-3.5 px-3 w-[280px]">Chỉ tiêu</th>
                      {reportData.kpiShortNames.map((shortName, i) => (
                        <th key={`${shortName}-${i}`} className="py-3.5 px-2.5 text-center">
                          {shortName}
                        </th>
                      ))}
                      <th className="py-3.5 pl-2.5 pr-6 text-right w-[110px]">Tổng</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef2f6] text-[15.5px] tabular-nums">
                    {reportData.kpiChecklist.map((rawRow) => {
                      const baseRow = normalizeKpiChecklistRow(rawRow);
                      const isTikTokPostRow = /bài\s*đăng\s*tiktok|video\s*tiktok/i.test(baseRow.title);
                      const liveTikTokCounts = isTikTokPostRow
                        ? computeTikTokPostCountsByStaff(bonusData, reportData.kpiShortNames)
                        : null;
                      const row = liveTikTokCounts
                        ? {
                            ...baseRow,
                            counts: liveTikTokCounts,
                            total: liveTikTokCounts.reduce((s, n) => s + n, 0),
                          }
                        : baseRow;
                      const targetPerStaff = extractPerStaffTarget(row.targetDesc);
                      const driveMode = getKpiDriveCountMode(row);
                      const driveHint =
                        driveMode === 'images'
                          ? 'Tự đếm số hình ảnh trong thư mục Drive'
                          : driveMode === 'subfolders_with_images'
                          ? 'Tự đếm số thư mục con có hình ảnh trong Drive'
                          : null;
                      return (
                        <tr key={row.id} className="hover:bg-[#f8fafc]/80">
                          <td className="py-4 pl-6 pr-3 text-[16px] font-bold text-[#0f172a] leading-snug align-middle">
                            <div>{row.title}</div>
                            {driveHint && (
                              <div className="mt-0.5 text-[11.5px] font-semibold text-[#2563eb]">
                                {driveHint}
                              </div>
                            )}
                          </td>
                          <td className="py-4 px-3 text-[15px] font-medium text-[#475569] leading-snug whitespace-pre-line align-middle">
                            {row.targetDesc}
                          </td>
                          {row.counts.map((cnt, idx) => {
                            const folderId = row.driveFolders[idx];
                            const isMet = targetPerStaff !== null && cnt >= targetPerStaff;
                            return (
                              <td key={idx} className="py-3.5 px-2 text-center align-middle">
                                <div className="inline-flex items-center justify-center gap-2">
                                  {isMet ? (
                                    <span
                                      title={`Đạt chỉ tiêu (${cnt}/${targetPerStaff})`}
                                      className="inline-flex items-center justify-center gap-1 min-w-[60px] rounded-xl bg-[#dcfce7] border-2 border-[#22c55e] px-2.5 py-1.5 text-[21px] font-extrabold text-[#15803d] shadow-[0_2px_8px_rgba(22,163,74,0.2)] leading-none"
                                    >
                                      <CheckCircle2 className="w-4 h-4 text-[#16a34a] shrink-0" />
                                      <span>{cnt}</span>
                                    </span>
                                  ) : cnt > 0 ? (
                                    <span
                                      title={
                                        targetPerStaff !== null
                                          ? `Chưa đạt chỉ tiêu (${cnt}/${targetPerStaff})`
                                          : undefined
                                      }
                                      className="inline-flex items-center justify-center min-w-[48px] rounded-xl bg-[#fde8e8] px-3 py-1.5 text-[22px] font-extrabold text-[#0f172a] leading-none"
                                    >
                                      {cnt}
                                    </span>
                                  ) : (
                                    <span className="text-[19px] text-[#94a3b8] font-bold leading-none">
                                      0
                                    </span>
                                  )}
                                  {folderId && (
                                    <a
                                      href={`https://drive.google.com/drive/folders/${folderId}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      title={`Mở thư mục Drive của ${reportData.kpiShortNames[idx] || 'nhân viên'}`}
                                      className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#eff6ff] text-[#243b70] hover:bg-[#dbeafe] transition-colors shrink-0"
                                    >
                                      <FolderOpen className="w-4 h-4" />
                                    </a>
                                  )}
                                </div>
                              </td>
                            );
                          })}
                          <td className="py-3.5 pl-2.5 pr-6 text-right align-middle">
                            <span
                              className={`inline-flex items-center justify-center min-w-[54px] rounded-xl px-3.5 py-1.5 text-[22px] font-extrabold leading-none ${
                                row.total > 0
                                  ? 'bg-[#eff6ff] text-[#243b70]'
                                  : 'bg-[#f1f5f9] text-[#64748b]'
                              }`}
                            >
                              {row.total}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Sales, AOV & IPT KPI Summary Table */}
          <div className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-4 md:px-5 py-3.5 md:py-4 border-b border-[#eef2f6] flex items-center justify-between gap-2">
              <h3 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                Tổng hợp Doanh số, AOV & IPT Cá nhân
              </h3>
              <span className="hidden sm:inline-flex items-center gap-1 text-[11px] md:text-[13px] font-semibold text-[#64748b]">
                <ExternalLink className="w-3 h-3" />
                <span>Dữ liệu thực từ Google Sheets</span>
              </span>
            </div>

            {/* Mobile Compact Cards (< md) */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {reportData.staff.map((staff) => {
                const targetForStaff = staff.monthTarget || staffMonthlyTarget;
                const pct =
                  staff.monthPct > 0
                    ? staff.monthPct
                    : targetForStaff > 0
                    ? (staff.monthActual / targetForStaff) * 100
                    : 0;
                return (
                  <div key={staff.name} className="px-2.5 py-2 space-y-1 tabular-nums">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: staff.dotColor }}
                        />
                        <span className="text-[12px] font-bold text-[#0f172a] truncate">
                          {staff.name}
                        </span>
                      </div>
                      <span
                        className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${
                          staff.projectedPct >= 100
                            ? 'bg-[#dcfce7] text-[#15803d]'
                            : 'bg-[#f1f5f9] text-[#475569]'
                        }`}
                      >
                        DK {formatPctVN(staff.projectedPct)}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-x-2 gap-y-0.5 text-[10.5px]">
                      <div className="truncate">
                        <span className="text-[#64748b]">Đạt: </span>
                        <strong className="font-bold text-[#243b70]">
                          {formatShortVND(staff.monthActual)}
                        </strong>
                      </div>
                      <div className="truncate">
                        <span className="text-[#64748b]">Target: </span>
                        <span className="font-semibold text-[#475569]">
                          {formatShortVND(targetForStaff)}
                        </span>
                      </div>
                      <div className="text-right truncate">
                        <span className="text-[#64748b]">%: </span>
                        <strong className="font-bold text-[#9333ea]">{formatPctVN(pct)}</strong>
                      </div>
                      <div className="truncate">
                        <span className="text-[#64748b]">Ngày: </span>
                        <strong className="font-semibold text-[#0f172a]">
                          {formatShortVND(staff.todayTarget)}
                        </strong>
                      </div>
                      <div className="truncate">
                        <span className="text-[#64748b]">AOV: </span>
                        <strong className="font-semibold text-[#243b70]">
                          {formatShortVND(staff.aovCurrent)}
                        </strong>
                      </div>
                      <div className="text-right truncate">
                        <span className="text-[#64748b]">IPT: </span>
                        <strong className="font-bold text-[#9333ea]">
                          {formatDecimalVN(staff.iptCurrent)}
                        </strong>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Full Table (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[960px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-3 pl-5 pr-3">Nhân viên</th>
                    <th className="py-3 px-3 text-right">Target tháng</th>
                    <th className="py-3 px-3 text-right">Thực đạt</th>
                    <th className="py-3 px-3 text-right">Target ngày</th>
                    <th className="py-3 px-3 text-right">AOV</th>
                    <th className="py-3 px-3 text-right">IPT</th>
                    <th className="py-3 px-3 text-right">Đạt (%)</th>
                    <th className="py-3 pl-3 pr-5 text-right">Dự kiến cuối tháng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef2f6] text-[15px] tabular-nums">
                  {reportData.staff.map((staff) => {
                    const targetForStaff = staff.monthTarget || staffMonthlyTarget;
                    const pct =
                      staff.monthPct > 0
                        ? staff.monthPct
                        : targetForStaff > 0
                        ? (staff.monthActual / targetForStaff) * 100
                        : 0;
                    return (
                      <tr key={staff.name} className="hover:bg-[#f8fafc]">
                        <td className="py-3.5 pl-5 pr-3 font-bold text-[#0f172a]">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: staff.dotColor }}
                            />
                            <span>{staff.name}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-3 text-right text-[#64748b]">
                          {formatVND(targetForStaff)}
                        </td>
                        <td className="py-3.5 px-3 text-right font-bold text-[#243b70]">
                          {formatVND(staff.monthActual)}
                        </td>
                        <td className="py-3.5 px-3 text-right font-semibold text-[#0f172a]">
                          {formatShortVND(staff.todayTarget)}
                        </td>
                        <td className="py-3.5 px-3 text-right font-semibold text-[#243b70]">
                          {formatShortVND(staff.aovCurrent)}
                        </td>
                        <td className="py-3.5 px-3 text-right font-bold text-[#9333ea]">
                          {formatDecimalVN(staff.iptCurrent)} món/bill
                        </td>
                        <td className="py-3.5 px-3 text-right font-bold text-[#9333ea]">
                          {formatPctVN(pct)}
                        </td>
                        <td className="py-3.5 pl-3 pr-5 text-right">
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[13.5px] font-bold ${
                              staff.projectedPct >= 100
                                ? 'bg-[#dcfce7] text-[#15803d]'
                                : 'bg-[#f1f5f9] text-[#475569]'
                            }`}
                          >
                            {formatPctVN(staff.projectedPct)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
