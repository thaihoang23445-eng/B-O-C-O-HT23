import React, { useMemo, useState } from 'react';
import { ExternalLink, FolderOpen, Pencil, RotateCcw, X } from 'lucide-react';
import type { OrderRecord } from '../types/order';
import { formatVND } from '../services/sheetsApi';
import {
  formatDecimalVN,
  formatPctVN,
  formatShortVND,
  type SummarySubTab,
} from '../data/ht23ReportData';
import {
  normalizeKpiChecklistRow,
  saveStoreTargetsToSheet,
  type HT23ReportData,
} from '../services/reportApi';
import {
  computeTikTokPostCountsByStaff,
  type LiveBonusData,
} from '../services/bonusApi';

interface TargetOverrideConfig {
  storeMonthTarget: number;
  storeTodayTarget: number;
  weeklyTargets: [number, number, number, number];
}

const TARGET_OVERRIDE_KEY = 'ht23_report_target_override_v1';

function loadTargetOverride(): TargetOverrideConfig | null {
  try {
    const raw = localStorage.getItem(TARGET_OVERRIDE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TargetOverrideConfig;
    if (!parsed || typeof parsed.storeMonthTarget !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveTargetOverride(cfg: TargetOverrideConfig | null) {
  try {
    if (!cfg) {
      localStorage.removeItem(TARGET_OVERRIDE_KEY);
    } else {
      localStorage.setItem(TARGET_OVERRIDE_KEY, JSON.stringify(cfg));
    }
  } catch {
    // ignore storage errors
  }
}

interface SummaryReportViewProps {
  reportData: HT23ReportData;
  orders: OrderRecord[];
  activeSubTab: SummarySubTab;
  bonusData?: LiveBonusData;
  onRefreshReport?: () => Promise<void> | void;
  onNotify?: (type: 'success' | 'error', message: string) => void;
}

export const SummaryReportView: React.FC<SummaryReportViewProps> = ({
  reportData,
  orders,
  activeSubTab,
  bonusData,
  onRefreshReport,
  onNotify,
}) => {
  const [targetOverride, setTargetOverride] = useState<TargetOverrideConfig | null>(
    loadTargetOverride
  );
  const [selectedStaff, setSelectedStaff] = useState<string | null>(null);
  const [rankingPeriod, setRankingPeriod] = useState<'day' | 'week' | 'month'>('month');
  const [showFullMonth, setShowFullMonth] = useState(false);
  const [showEditTargetModal, setShowEditTargetModal] = useState(false);
  const [isSavingTarget, setIsSavingTarget] = useState(false);

  // Edit target modal draft state
  const [draftMonthTarget, setDraftMonthTarget] = useState('');
  const [draftTodayTarget, setDraftTodayTarget] = useState('');
  const [draftWeekly, setDraftWeekly] = useState<[string, string, string, string]>([
    '',
    '',
    '',
    '',
  ]);

  // Effective store targets: live from Google Sheets unless overridden locally
  const effectiveMonthTarget =
    targetOverride?.storeMonthTarget ?? reportData.storeMonthTarget;
  const effectiveTodayTarget =
    targetOverride?.storeTodayTarget ?? reportData.storeTodayTarget;
  const effectiveWeeklyTargets = useMemo<[number, number, number, number]>(() => {
    if (targetOverride?.weeklyTargets) {
      return targetOverride.weeklyTargets;
    }
    return [
      reportData.weeklyTargets[0]?.target ?? 539100000,
      reportData.weeklyTargets[1]?.target ?? 463900000,
      reportData.weeklyTargets[2]?.target ?? 550400000,
      reportData.weeklyTargets[3]?.target ?? 525600000,
    ];
  }, [targetOverride, reportData.weeklyTargets]);

  const openEditTarget = () => {
    setDraftMonthTarget(Math.round(effectiveMonthTarget).toLocaleString('vi-VN'));
    setDraftTodayTarget(Math.round(effectiveTodayTarget).toLocaleString('vi-VN'));
    setDraftWeekly([
      Math.round(effectiveWeeklyTargets[0]).toLocaleString('vi-VN'),
      Math.round(effectiveWeeklyTargets[1]).toLocaleString('vi-VN'),
      Math.round(effectiveWeeklyTargets[2]).toLocaleString('vi-VN'),
      Math.round(effectiveWeeklyTargets[3]).toLocaleString('vi-VN'),
    ]);
    setShowEditTargetModal(true);
  };

  const handleSaveTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    const parseDigits = (s: string, fallback: number) => {
      const d = s.replace(/[^\d]/g, '');
      return d ? Number(d) : fallback;
    };
    const next: TargetOverrideConfig = {
      storeMonthTarget: parseDigits(draftMonthTarget, reportData.storeMonthTarget),
      storeTodayTarget: parseDigits(draftTodayTarget, reportData.storeTodayTarget),
      weeklyTargets: [
        parseDigits(draftWeekly[0], reportData.weeklyTargets[0]?.target ?? 539100000),
        parseDigits(draftWeekly[1], reportData.weeklyTargets[1]?.target ?? 463900000),
        parseDigits(draftWeekly[2], reportData.weeklyTargets[2]?.target ?? 550400000),
        parseDigits(draftWeekly[3], reportData.weeklyTargets[3]?.target ?? 525600000),
      ],
    };

    setIsSavingTarget(true);
    try {
      const res = await saveStoreTargetsToSheet({
        monthTargetRow: reportData.monthTargetRowNumber || 19,
        storeMonthTarget: next.storeMonthTarget,
        storeTodayTarget: next.storeTodayTarget,
        weeklyTargets: [0, 1, 2, 3].map((idx) => ({
          row: reportData.weeklyTargets[idx]?.rowNumber || 62 + idx,
          label: reportData.weeklyTargets[idx]?.label || `TUẦN ${idx + 1}`,
          target: next.weeklyTargets[idx],
        })),
      });

      if (res.synced) {
        setTargetOverride(null);
        saveTargetOverride(null);
        setShowEditTargetModal(false);
        await onRefreshReport?.();
        onNotify?.(
          'success',
          'Đã cập nhật Target lên Google Sheets (đồng bộ tất cả thiết bị).'
        );
      } else {
        setTargetOverride(next);
        saveTargetOverride(next);
        setShowEditTargetModal(false);
        onNotify?.(
          'error',
          res.unsupported
            ? 'Mới lưu tạm trên thiết bị này: Apps Script Báo cáo chưa có lệnh cập nhật Target lên Google Sheets.'
            : 'Không thể kết nối Google Sheets để lưu Target. Đã lưu tạm trên thiết bị này.'
        );
      }
    } finally {
      setIsSavingTarget(false);
    }
  };

  const handleResetTargetToSheet = () => {
    setTargetOverride(null);
    saveTargetOverride(null);
    setShowEditTargetModal(false);
  };

  const staffCount = reportData.staff.length || 5;
  const storeActual = reportData.storeActual;

  // Derived store percentages (uses exact Sheet values when not overridden)
  const storeCompletionPct = targetOverride
    ? effectiveMonthTarget > 0
      ? (storeActual / effectiveMonthTarget) * 100
      : 0
    : reportData.storeCompletionPct;

  const projectedMonthEnd = reportData.storeProjectedRevenue;
  const projectedMonthPct = targetOverride
    ? effectiveMonthTarget > 0
      ? (projectedMonthEnd / effectiveMonthTarget) * 100
      : 0
    : reportData.storeProjectedPct;

  const projectedWithOrders = reportData.storeProjectedWithOrdersRevenue;
  const projectedWithOrdersPct = targetOverride
    ? effectiveMonthTarget > 0
      ? (projectedWithOrders / effectiveMonthTarget) * 100
      : 0
    : reportData.storeProjectedWithOrdersPct;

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

  // Ranking list sorted descending
  const rankedStaff = useMemo(() => {
    const weekTargetPerStaff = Math.round(effectiveWeeklyTargets[0] / staffCount);
    return [...reportData.staff]
      .map((s) => {
        const val =
          rankingPeriod === 'day'
            ? s.todayActual
            : rankingPeriod === 'week'
            ? s.weekTotal
            : s.monthActual;
        const target =
          rankingPeriod === 'day'
            ? s.todayTarget
            : rankingPeriod === 'week'
            ? weekTargetPerStaff
            : targetOverride
            ? staffMonthlyTarget
            : s.monthTarget || staffMonthlyTarget;
        const pct =
          rankingPeriod === 'month' && !targetOverride && s.monthPct > 0
            ? s.monthPct
            : target > 0
            ? (val / target) * 100
            : 0;
        return { ...s, displayVal: val, displayTarget: target, displayPct: pct };
      })
      .sort((a, b) => b.displayVal - a.displayVal);
  }, [
    reportData.staff,
    rankingPeriod,
    effectiveWeeklyTargets,
    staffCount,
    targetOverride,
    staffMonthlyTarget,
  ]);

  // Daily chart rows (entire store or filtered by selectedStaff)
  const chartDailyRows = useMemo(() => {
    const base = showFullMonth ? reportData.dailySales : reportData.dailySales.slice(0, 10);
    if (!selectedStaff) {
      if (!targetOverride) return base;
      return base.map((d) => ({
        ...d,
        dailyTarget: d.dailyTarget ? effectiveTodayTarget : null,
      }));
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
  }, [
    showFullMonth,
    reportData.dailySales,
    reportData.staff,
    selectedStaff,
    targetOverride,
    effectiveTodayTarget,
  ]);

  const chartTotalSales = useMemo(
    () => chartDailyRows.reduce((s, r) => s + r.sales, 0),
    [chartDailyRows]
  );

  const chartMaxY = useMemo(() => {
    const maxSale = chartDailyRows.reduce((m, r) => Math.max(m, r.sales), 0);
    const maxTarget = chartDailyRows.reduce((m, r) => Math.max(m, r.dailyTarget || 0), 0);
    return Math.max(maxSale, maxTarget, 10000000);
  }, [chartDailyRows]);

  // Weekly target cards directly from Sheet (with optional target override)
  const weeklyCards = useMemo(() => {
    return [0, 1, 2, 3].map((idx) => {
      const sheetWk = reportData.weeklyTargets[idx];
      const target = effectiveWeeklyTargets[idx];
      const actual = sheetWk?.actual ?? 0;
      const projected = sheetWk?.projected ?? 0;
      const missing = targetOverride ? target - actual : sheetWk?.missing ?? target - actual;
      return {
        label: sheetWk?.label || `TUẦN ${idx + 1}`,
        actual,
        target,
        projected,
        missing,
      };
    });
  }, [reportData.weeklyTargets, effectiveWeeklyTargets, targetOverride]);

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

  return (
    <div className="space-y-4">
      {/* ==================== TAB 1: TỔNG QUAN ==================== */}
      {activeSubTab === 'overview' && (
        <>
          {/* Section 1: TIẾN ĐỘ TARGET CỬA HÀNG */}
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-6">
            <div className="grid grid-cols-1 xl:grid-cols-[1.05fr_1.45fr] gap-5 items-center">
              {/* Left Progress Block */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] md:text-[13px] font-bold uppercase tracking-[0.06em] text-[#64748b]">
                    Tiến độ target cửa hàng
                  </span>
                  <button
                    type="button"
                    onClick={openEditTarget}
                    className="inline-flex items-center gap-1 text-[12px] md:text-[14px] font-semibold text-[#243b70] hover:text-[#1c2f5c] hover:underline cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Sửa Target</span>
                  </button>
                </div>

                <div className="mt-2 flex flex-wrap items-baseline gap-2">
                  <span className="text-[24px] md:text-[42px] font-extrabold tracking-[-0.03em] text-[#243b70] tabular-nums leading-none">
                    {formatVND(storeActual)}
                  </span>
                  <span className="text-[13.5px] md:text-[16.5px] font-semibold text-[#64748b] tabular-nums">
                    / {formatVND(effectiveMonthTarget)}
                  </span>
                </div>

                {/* Progress Track */}
                <div className="mt-3.5 h-2.5 w-full rounded-full bg-[#edf1f7] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#243b70] transition-all duration-300"
                    style={{ width: `${Math.min(100, storeCompletionPct)}%` }}
                  />
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12px] md:text-[14px]">
                  <span className="font-semibold text-[#243b70] tabular-nums">
                    Hoàn thành: {formatPctVN(storeCompletionPct)}
                  </span>
                  <span className="text-[#64748b] tabular-nums">
                    {isAheadOfSchedule ? (
                      <>
                        Vượt tiến độ đến hôm nay:{' '}
                        <strong className="font-bold text-[#15803d]">
                          +{formatShortVND(Math.abs(reportData.storeMissingUntilToday))}
                        </strong>
                      </>
                    ) : (
                      <>
                        Còn thiếu đến hôm nay:{' '}
                        <strong className="font-bold text-[#dc2626]">
                          {formatShortVND(reportData.storeMissingUntilToday)}
                        </strong>
                      </>
                    )}
                  </span>
                </div>
              </div>

              {/* Right 3 Metric Sub-Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl bg-[#f4f7fc] border border-[#e6edf7] px-4 py-3.5">
                  <p className="text-[11.5px] md:text-[13.5px] font-medium text-[#64748b]">
                    Dự kiến đạt cuối tháng
                  </p>
                  <p
                    className={`mt-1.5 text-[21px] md:text-[30px] font-extrabold tabular-nums leading-tight ${
                      projectedMonthPct >= 100 ? 'text-[#15803d]' : 'text-[#0f172a]'
                    }`}
                  >
                    {formatPctVN(projectedMonthPct)}
                  </p>
                  <p className="mt-1 text-[12px] md:text-[14px] font-bold text-[#243b70] tabular-nums">
                    {formatShortVND(projectedMonthEnd)}
                  </p>
                </div>

                <div className="rounded-xl bg-[#f4f7fc] border border-[#e6edf7] px-4 py-3.5">
                  <p className="text-[11.5px] md:text-[13.5px] font-medium text-[#64748b]">
                    Dự kiến (nếu trả hết hàng đặt)
                  </p>
                  <p className="mt-1.5 text-[21px] md:text-[30px] font-extrabold text-[#15803d] tabular-nums leading-tight">
                    {formatPctVN(projectedWithOrdersPct)}
                  </p>
                  <p className="mt-1 text-[12px] md:text-[14px] font-bold text-[#15803d] tabular-nums">
                    {formatShortVND(projectedWithOrders)}
                  </p>
                </div>

                <div className="rounded-xl bg-[#f4f7fc] border border-[#e6edf7] px-4 py-3.5">
                  <p className="text-[11.5px] md:text-[13.5px] font-medium text-[#64748b]">
                    Target hôm nay (Cửa hàng)
                  </p>
                  <p className="mt-1.5 text-[21px] md:text-[30px] font-extrabold text-[#9333ea] tabular-nums leading-tight">
                    {formatShortVND(effectiveTodayTarget)}
                  </p>
                  <p className="mt-1 text-[11.5px] md:text-[13.5px] text-[#64748b]">
                    {staffCount} nhân viên · Nhấp tên để lọc
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Section 2: Target hôm nay của từng nhân viên */}
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <h2 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                  Target hôm nay của từng nhân viên
                </h2>
                {selectedStaff && (
                  <button
                    type="button"
                    onClick={() => setSelectedStaff(null)}
                    className="inline-flex items-center gap-1 rounded-full bg-[#eff6ff] border border-[#bfdbfe] px-2.5 py-0.5 text-[11px] md:text-[13px] font-semibold text-[#243b70] hover:bg-[#dbeafe] cursor-pointer"
                  >
                    <span>Đang lọc: {selectedStaff}</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <span className="inline-flex items-center rounded-full bg-[#eff6ff] px-3 py-1 text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.05em] text-[#243b70]">
                {reportData.todayTargetLabel}
              </span>
            </div>

            <div className="flex lg:grid lg:grid-cols-5 gap-3 overflow-x-auto lg:overflow-visible snap-x snap-mandatory no-scrollbar pb-0.5">
              {reportData.staff.map((staff) => {
                const targetForStaff = targetOverride
                  ? staffMonthlyTarget
                  : staff.monthTarget || staffMonthlyTarget;
                const monthPct =
                  !targetOverride && staff.monthPct > 0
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
                    className={`min-w-[215px] lg:min-w-0 snap-start shrink-0 text-left rounded-xl border p-4 transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#eff6ff]/70 border-[#243b70] ring-1 ring-[#243b70]/20'
                        : 'bg-[#fcfdff] border-[#e8eef6] hover:border-[#cbd5e1] hover:bg-white'
                    }`}
                  >
                    <p className="text-[11px] md:text-[13px] font-medium text-[#64748b]">Thực đạt & % tháng</p>
                    <div className="mt-1 flex items-center gap-1.5">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: staff.dotColor }}
                      />
                      <span className="text-[13px] md:text-[15px] font-bold text-[#0f172a] truncate">
                        {staff.name}
                      </span>
                    </div>

                    <div className="mt-2.5 text-[19px] md:text-[25px] font-extrabold text-[#243b70] tabular-nums leading-tight">
                      {formatShortVND(staff.monthActual)}
                    </div>
                    <div className="text-[14px] md:text-[16.5px] font-bold text-[#9333ea] tabular-nums">
                      {formatPctVN(monthPct)}
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-[#eef2f6] space-y-1 text-[11.5px] md:text-[13.5px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#64748b]">Target hôm nay:</span>
                        <span className="font-bold text-[#0f172a] tabular-nums">
                          {formatShortVND(staff.todayTarget)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#64748b]">Đạt hôm nay:</span>
                        <span
                          className={`tabular-nums ${
                            todayPct >= 100
                              ? 'font-bold text-[#15803d]'
                              : staff.todayActual > 0
                              ? 'font-semibold text-[#243b70]'
                              : 'font-medium text-[#64748b]'
                          }`}
                        >
                          {staff.todayActual > 0 ? formatShortVND(staff.todayActual) : '0'} (
                          {formatPctVN(todayPct)})
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Section 3: Ranking Left + Daily Chart & Table Right */}
          <section className="grid grid-cols-1 xl:grid-cols-[465px_1fr] gap-4 items-start">
            {/* Left: Bảng xếp hạng Doanh số Cá nhân */}
            <div className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5">
              <div className="flex items-start justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                    Bảng xếp hạng Doanh số Cá nhân
                  </h2>
                  <p className="text-[11.5px] md:text-[13.5px] text-[#64748b] mt-0.5">Nhấp nhân viên để lọc</p>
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
                      className={`px-2.5 py-1 rounded-md text-[11.5px] md:text-[13.5px] font-bold transition-colors cursor-pointer ${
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

              <div className="space-y-3">
                {rankedStaff.map((staff, idx) => {
                  const isSelected = selectedStaff === staff.name;
                  return (
                    <button
                      key={staff.name}
                      type="button"
                      onClick={() => toggleStaffFilter(staff.name)}
                      className={`w-full text-left rounded-xl border p-3.5 transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-[#eff6ff]/70 border-[#243b70]'
                          : 'bg-[#fcfdff] border-[#edf1f7] hover:border-[#cbd5e1] hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[11px] md:text-[13px] font-bold shrink-0 ${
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
                          <span className="text-[13px] md:text-[15px] font-bold text-[#0f172a] truncate">
                            {staff.name}
                          </span>
                        </div>

                        <div className="text-right shrink-0 tabular-nums">
                          <span className="text-[14px] md:text-[16.5px] font-extrabold text-[#243b70]">
                            {staff.displayVal > 0 ? formatShortVND(staff.displayVal) : '0'}
                          </span>
                          <span className="text-[11.5px] md:text-[13.5px] text-[#94a3b8]">
                            {' '}
                            / {formatShortVND(staff.displayTarget)}
                          </span>
                        </div>
                      </div>

                      <div className="mt-2.5 h-2 w-full rounded-full bg-[#edf1f7] overflow-hidden">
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

                      <div className="mt-2 flex items-center justify-between gap-2 text-[11.5px] md:text-[13.5px] tabular-nums">
                        <span className="text-[#64748b]">
                          Đạt {formatPctVN(staff.displayPct)} · Target ngày:{' '}
                          {formatShortVND(staff.todayTarget)}
                        </span>
                        <span
                          className={`font-bold ${
                            staff.projectedPct >= 100 ? 'text-[#15803d]' : 'text-[#64748b]'
                          }`}
                        >
                          Dự kiến: {formatPctVN(staff.projectedPct)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right: Doanh số theo từng ngày + Bảng số liệu chi tiết */}
            <div className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
                <div>
                  <h2 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                    Doanh số theo từng ngày
                  </h2>
                  <p className="text-[11.5px] md:text-[13.5px] text-[#64748b] mt-0.5">
                    {selectedStaff ? `Nhân viên: ${selectedStaff}` : 'Tổng doanh số toàn cửa hàng'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowFullMonth((p) => !p)}
                  className="rounded-lg border border-[#bfdbfe] bg-white hover:bg-[#eff6ff] px-3 py-1.5 text-[11.5px] md:text-[13.5px] font-bold text-[#243b70] transition-colors cursor-pointer whitespace-nowrap"
                >
                  {showFullMonth
                    ? 'Thu gọn (10 ngày)'
                    : `Xem cả tháng (${reportData.dailySales.length} ngày)`}
                </button>
              </div>

              {/* Clean Responsive Bar Chart with Dashed Target Lines */}
              <div className="overflow-x-auto pb-2">
                <div
                  className={`relative flex items-end gap-2 sm:gap-3 pt-7 pb-7 pl-12 pr-2 h-[270px] ${
                    showFullMonth ? 'min-w-[960px]' : 'min-w-[540px]'
                  }`}
                >
                  {/* Y-axis horizontal gridlines */}
                  {[1, 0.75, 0.5, 0.25, 0].map((ratio) => {
                    const yVal = chartMaxY * ratio;
                    const bottomPct = ratio * 100;
                    return (
                      <div
                        key={ratio}
                        className="absolute left-12 right-2 border-b border-[#f1f5f9] pointer-events-none"
                        style={{ bottom: `calc(28px + ${bottomPct * 0.78}%)` }}
                      >
                        <span className="absolute -left-12 -top-2 w-10 text-right text-[11px] md:text-[12.5px] font-medium text-[#64748b] tabular-nums">
                          {ratio === 0 ? '0' : formatShortVND(yVal)}
                        </span>
                      </div>
                    );
                  })}

                  {/* Bars */}
                  <div className="relative z-10 flex-1 h-full flex items-end justify-around gap-1.5 sm:gap-3">
                    {chartDailyRows.map((row) => {
                      const barPct = chartMaxY > 0 ? (row.sales / chartMaxY) * 100 : 0;
                      const targetPct =
                        row.dailyTarget && chartMaxY > 0
                          ? (row.dailyTarget / chartMaxY) * 100
                          : 0;
                      const isToday = row.isoDate === reportData.todayIso;

                      return (
                        <div
                          key={row.label}
                          className="flex-1 h-full flex flex-col items-center justify-end relative group"
                        >
                          {/* Dashed crimson daily target line for today & upcoming days */}
                          {row.dailyTarget && row.dailyTarget > 0 && (
                            <div
                              className="absolute left-1 right-1 border-t-2 border-dashed border-[#b91c1c] z-20 pointer-events-none"
                              style={{ bottom: `${Math.min(95, targetPct * 0.88)}%` }}
                              title={`Target ngày ${row.label}: ${formatVND(row.dailyTarget)}`}
                            />
                          )}

                          {/* Actual bar */}
                          {row.sales > 0 && (
                            <div className="w-full max-w-[38px] flex flex-col items-center justify-end h-full">
                              <span className="mb-1 text-[10.5px] md:text-[12px] font-bold text-[#243b70] tabular-nums whitespace-nowrap">
                                {formatShortVND(row.sales)}
                              </span>
                              <div
                                className={`w-full rounded-t-[5px] transition-all ${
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
                            className={`absolute -bottom-6 text-[11px] md:text-[12.5px] tabular-nums whitespace-nowrap ${
                              isToday
                                ? 'font-bold text-[#243b70]'
                                : 'font-medium text-[#64748b]'
                            }`}
                          >
                            {row.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Detail Daily Data Table */}
              <div className="mt-5 pt-4 border-t border-[#eef2f6]">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-[11px] md:text-[13px] font-bold uppercase tracking-[0.05em] text-[#64748b]">
                    Số liệu chi tiết theo ngày ({chartDailyRows.length} ngày)
                  </span>
                  <span className="text-[12.5px] md:text-[14.5px] font-extrabold text-[#243b70] tabular-nums">
                    Tổng: {formatVND(chartTotalSales)}
                  </span>
                </div>

                <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
                  <table className="w-full min-w-[420px] text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#e2e8f0] text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                        <th className="py-2.5 pr-3">Ngày</th>
                        <th className="py-2.5 px-3 text-right">Doanh số</th>
                        <th className="py-2.5 px-3 text-right">Target ngày</th>
                        <th className="py-2.5 pl-3 text-right">Đạt (%)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] md:text-[14.5px]">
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
                            <td className="py-2.5 pr-3 font-semibold text-[#334155] tabular-nums">
                              {row.label}
                              {isToday && (
                                <span className="ml-1.5 text-[10.5px] md:text-[12px] font-bold uppercase text-[#243b70]">
                                  (Hôm nay)
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold text-[#243b70] tabular-nums">
                              {row.sales > 0 ? formatVND(row.sales) : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right text-[#64748b] tabular-nums">
                              {row.dailyTarget ? formatVND(row.dailyTarget) : '—'}
                            </td>
                            <td
                              className={`py-2.5 pl-3 text-right font-bold tabular-nums ${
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

          {/* Section 4: Chỉ tiêu Doanh số theo Tuần */}
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5">
            <h2 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a] mb-4">
              Chỉ tiêu Doanh số theo Tuần
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {weeklyCards.map((wk) => {
                const pct = wk.target > 0 ? (wk.actual / wk.target) * 100 : 0;
                const isExceeded = wk.missing < 0;
                return (
                  <div
                    key={wk.label}
                    className="rounded-xl bg-[#f4f7fc] border border-[#e6edf7] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] md:text-[13.5px] font-extrabold uppercase tracking-[0.04em] text-[#0f172a]">
                        {wk.label}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] md:text-[13px] font-bold tabular-nums ${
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

                    <div className="mt-2 text-[20px] md:text-[26px] font-extrabold text-[#243b70] tabular-nums leading-tight">
                      {wk.actual > 0 ? formatShortVND(wk.actual) : '0'}
                    </div>
                    <div className="mt-0.5 text-[11.5px] md:text-[13.5px] text-[#64748b] tabular-nums">
                      Target: {formatShortVND(wk.target)}
                    </div>

                    <div className="mt-3 h-1.5 w-full rounded-full bg-[#dce4f0] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#243b70]"
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-[#e2e8f0] space-y-1 text-[11.5px] md:text-[13.5px] tabular-nums">
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748b]">Dự kiến đạt:</span>
                        <span className="font-bold text-[#0f172a]">
                          {wk.projected > 0 ? formatShortVND(wk.projected) : '0'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748b]">
                          {isExceeded ? 'Vượt chỉ tiêu:' : 'Còn thiếu:'}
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

          {/* Section 5: Tổng giá trị hàng đặt (Tất cả đơn chưa trả) */}
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                  Tổng giá trị hàng đặt (Tất cả đơn chưa trả)
                </h2>
                <p className="text-[12px] md:text-[14px] text-[#64748b] mt-0.5">
                  Bao gồm tất cả đơn đặt chưa có hàng và đã có hàng (đồng bộ trực tiếp từ Google Sheets)
                </p>
              </div>

              <div className="rounded-xl bg-[#f1f5fb] border border-[#dce5f4] px-4 py-2 sm:text-right self-start sm:self-auto">
                <p className="text-[11px] md:text-[12.5px] font-semibold text-[#64748b]">Tổng cả cửa hàng</p>
                <p className="text-[18.5px] md:text-[24px] font-extrabold text-[#243b70] tabular-nums leading-tight">
                  {formatVND(pendingOrdersSummary.totalPending)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {pendingOrdersSummary.byStaff.map((item) => (
                <div
                  key={item.name}
                  className="rounded-xl border border-[#e8eef6] bg-[#fcfdff] px-4 py-3.5"
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: item.dotColor }}
                    />
                    <span className="text-[12.5px] md:text-[14.5px] font-bold text-[#0f172a] truncate">
                      {item.name}
                    </span>
                  </div>
                  <div className="mt-2 text-[17px] md:text-[21px] font-extrabold text-[#243b70] tabular-nums">
                    {formatVND(item.value)}
                  </div>
                  <div className="mt-2 pt-2 border-t border-[#f1f5f9] flex items-center justify-between text-[11.5px] md:text-[13.5px]">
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
          {/* Section 1: Chỉ số AOV & IPT (Hiện tại & Theo tuần) */}
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5">
            <h2 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a] mb-4">
              Chỉ số AOV & IPT (Hiện tại & Theo tuần)
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {reportData.staff.map((staff) => (
                <div
                  key={staff.name}
                  className="rounded-xl bg-[#f4f7fc] border border-[#e6edf7] p-4"
                >
                  <h3 className="text-[13px] md:text-[15px] font-bold text-[#0f172a] mb-3 truncate">
                    {staff.name}
                  </h3>

                  <div className="space-y-1.5 text-[12px] md:text-[14px] tabular-nums">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#64748b]">AOV hiện tại:</span>
                      <span className="font-extrabold text-[#243b70]">
                        {formatShortVND(staff.aovCurrent)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#64748b]">AOV tuần:</span>
                      <span className="font-bold text-[#0f172a]">
                        {formatShortVND(staff.aovWeek)}
                      </span>
                    </div>
                    <div className="pt-1.5 mt-1.5 border-t border-[#e2e8f0]/80 flex items-center justify-between gap-2">
                      <span className="text-[#64748b]">IPT hiện tại:</span>
                      <span className="font-extrabold text-[#9333ea]">
                        {formatDecimalVN(staff.iptCurrent)} món/bill
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#64748b]">IPT tuần:</span>
                      <span className="font-bold text-[#0f172a]">
                        {formatDecimalVN(staff.iptWeek)} món/bill
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 2: Doanh số theo Tuần (Heatmap Matrix) */}
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#eef2f6]">
              <h2 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">Doanh số theo Tuần</h2>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] md:min-w-[1040px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#e2e8f0] text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="sticky left-0 z-10 bg-white py-3 pl-4 md:pl-5 pr-3 w-[145px] md:w-[200px] shadow-[1px_0_0_#eef2f6] md:shadow-none">Nhân viên</th>
                    {reportData.weekDaysHeader.map((d) => (
                      <th key={d.date || d.dayName} className="py-3 px-2 text-right">
                        <div>{d.dayName}</div>
                        <div className="text-[10.5px] md:text-[12px] font-medium text-[#94a3b8] tabular-nums">
                          {d.date}
                        </div>
                      </th>
                    ))}
                    <th className="py-3 pl-2 pr-4 md:pr-5 text-right w-[110px] md:w-[135px]">Tổng tuần</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] md:text-[14.5px]">
                  {reportData.staff.map((staff) => (
                    <tr key={staff.name} className="hover:bg-[#f8fafc]/70">
                      <td className="sticky left-0 z-10 bg-white py-3 pl-4 md:pl-5 pr-3 font-bold text-[#0f172a] whitespace-nowrap shadow-[1px_0_0_#eef2f6] md:shadow-none">
                        {staff.name}
                      </td>
                      {reportData.weekDaysHeader.map((_, idx) => {
                        const val = staff.weekDaily[idx];
                        return (
                          <td key={idx} className="py-2.5 px-1.5 text-right tabular-nums">
                            {val ? (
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
                        <div className="rounded-lg bg-[#fde8e8] px-3 py-1.5 font-extrabold text-[#243b70]">
                          {formatShortVND(staff.weekTotal)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 3: Product Groups Horizontal Bars + Top 3M Best Sellers */}
          <section className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Left: Nhóm hàng bán đến ngày hiện tại */}
            <div className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5">
              <h2 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a] mb-4">
                Nhóm hàng bán đến ngày hiện tại (Toàn cửa hàng)
              </h2>

              <div className="space-y-3">
                {reportData.productGroupsCurrent.map((g) => {
                  const pct = Math.round((g.count / maxGroupCount) * 100);
                  return (
                    <div key={g.code} className="flex items-center gap-3">
                      <span className="w-11 text-[11.5px] md:text-[13.5px] font-bold text-[#334155] shrink-0">
                        {g.code}
                      </span>
                      <div className="flex-1 h-2.5 rounded-full bg-[#f1f5f9] overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${pct}%`, backgroundColor: g.color }}
                        />
                      </div>
                      <span className="w-7 text-right text-[12px] md:text-[14px] font-extrabold text-[#0f172a] tabular-nums shrink-0">
                        {g.count}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Bán chạy 3 tháng gần nhất */}
            <div className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5">
              <h2 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a] mb-4">
                Bán chạy 3 tháng gần nhất ({reportData.topSkus3M.length} mã ·{' '}
                {reportData.topGroups3M.length} nhóm)
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Top SKUs */}
                <div>
                  <p className="text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.05em] text-[#64748b] mb-2">
                    Top mã hàng ({reportData.topSkus3M.length})
                  </p>
                  <div className="space-y-1.5">
                    {reportData.topSkus3M.map((sku) => (
                      <div
                        key={sku.code}
                        className="flex items-center justify-between rounded-lg bg-[#f4f7fc] px-3 py-1.5 text-[12px] md:text-[14px]"
                      >
                        <span className="font-bold text-[#0f172a] font-mono-code text-[11.5px] md:text-[13.5px]">
                          {sku.code}
                        </span>
                        <span className="font-extrabold text-[#243b70] tabular-nums">
                          {sku.count}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Top Product Groups */}
                <div>
                  <p className="text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.05em] text-[#64748b] mb-2">
                    Top nhóm hàng ({reportData.topGroups3M.length})
                  </p>
                  <div className="space-y-1.5">
                    {reportData.topGroups3M.map((grp) => (
                      <div
                        key={grp.code}
                        className="flex items-center justify-between rounded-lg bg-[#f4f7fc] px-3 py-1.5 text-[12px] md:text-[14px]"
                      >
                        <span className="font-bold text-[#0f172a] text-[11.5px] md:text-[13.5px] truncate pr-2">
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

          {/* Section 4: Nhóm hàng bán theo Tuần (Full 15-Group Matrix) */}
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-5 py-4 border-b border-[#eef2f6]">
              <h2 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                Nhóm hàng bán theo Tuần
              </h2>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] md:min-w-[1320px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#e2e8f0] text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="sticky left-0 z-10 bg-white py-3 pl-4 md:pl-5 pr-3 w-[145px] md:w-[180px] shadow-[1px_0_0_#eef2f6] md:shadow-none">Nhân viên</th>
                    {reportData.productGroupColumns.map((col) => (
                      <th key={col} className="py-3 px-1.5 text-center">
                        {col}
                      </th>
                    ))}
                    <th className="py-3 pl-2 pr-4 md:pr-5 text-right w-[90px] md:w-[110px]">Tổng món</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12px] md:text-[14px] tabular-nums">
                  {reportData.staff.map((staff) => {
                    const rowTotal = reportData.productGroupColumns.reduce(
                      (s, col) => s + (staff.groupCountsWeek[col] || 0),
                      0
                    );
                    return (
                      <tr key={staff.name} className="hover:bg-[#f8fafc]/70">
                        <td className="sticky left-0 z-10 bg-white py-3 pl-4 md:pl-5 pr-3 font-bold text-[#0f172a] whitespace-nowrap shadow-[1px_0_0_#eef2f6] md:shadow-none">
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
                    <td className="sticky left-0 z-10 bg-[#f8fafc] py-3 pl-4 md:pl-5 pr-3 text-[11px] md:text-[13.5px] font-extrabold uppercase text-[#0f172a] whitespace-nowrap shadow-[1px_0_0_#eef2f6] md:shadow-none">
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
        <section className="space-y-4">
          <div className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                Thiết lập & Theo dõi Chỉ tiêu KPI
              </h2>
              <p className="text-[12px] md:text-[14px] text-[#64748b] mt-0.5">
                Target tháng hiện tại:{' '}
                <strong className="text-[#243b70] tabular-nums">
                  {formatVND(effectiveMonthTarget)}
                </strong>{' '}
                · Bình quân mỗi nhân viên:{' '}
                <strong className="text-[#243b70] tabular-nums">
                  {formatVND(staffMonthlyTarget)}
                </strong>
              </p>
            </div>

            <div className="flex items-center gap-2">
              {targetOverride && (
                <button
                  type="button"
                  onClick={handleResetTargetToSheet}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f8fafc] px-3.5 py-2 text-[12px] md:text-[14px] font-semibold text-[#475569] cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Theo Sheet</span>
                </button>
              )}
              <button
                type="button"
                onClick={openEditTarget}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] px-4 py-2 text-[12.5px] md:text-[14.5px] font-semibold text-white cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Chỉnh sửa Target</span>
              </button>
            </div>
          </div>

          {/* Live KPI Checklist from Google Sheet R3..R15 */}
          {reportData.kpiChecklist.length > 0 && (
            <div className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
              <div className="px-4 md:px-6 py-3.5 md:py-4 border-b border-[#eef2f6] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[15.5px] md:text-[19px] font-extrabold text-[#0f172a]">
                    Bảng Chỉ tiêu KPI Hoạt động & Chăm sóc Khách hàng
                  </h3>
                  <p className="text-[12px] md:text-[14px] text-[#64748b] mt-0.5">
                    Đồng bộ trực tiếp từ Google Sheets · Nhấp biểu tượng thư mục để mở bằng chứng Drive
                  </p>
                </div>
              </div>

              {/* Mobile Compact Zero-Scroll Cards (< md) */}
              <div className="md:hidden divide-y divide-[#eef2f6]">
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
                  return (
                    <div key={row.id} className="p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="min-w-0">
                          <h4 className="text-[13.5px] font-bold text-[#0f172a] leading-snug">
                            {row.title}
                          </h4>
                          <p className="mt-0.5 text-[11.5px] text-[#64748b] leading-snug whitespace-pre-line">
                            {row.targetDesc}
                          </p>
                        </div>
                        <span
                          className={`inline-flex items-center justify-center min-w-[38px] rounded-lg px-2.5 py-1 text-[14px] font-extrabold tabular-nums shrink-0 ${
                            row.total > 0
                              ? 'bg-[#eff6ff] text-[#243b70]'
                              : 'bg-[#f1f5f9] text-[#64748b]'
                          }`}
                        >
                          {row.total}
                        </span>
                      </div>

                      <div className="grid grid-cols-5 gap-1.5">
                        {row.counts.map((cnt, idx) => {
                          const folderId = row.driveFolders[idx];
                          const shortName = reportData.kpiShortNames[idx] || `NV${idx + 1}`;
                          return (
                            <div
                              key={idx}
                              className="rounded-lg bg-[#f8fafc] border border-[#eef2f6] px-1 py-1.5 flex flex-col items-center justify-center gap-1"
                            >
                              <span className="text-[10.5px] font-semibold text-[#64748b] truncate max-w-full">
                                {shortName}
                              </span>
                              <div className="flex items-center justify-center gap-1">
                                <span
                                  className={`text-[14px] font-extrabold tabular-nums leading-none ${
                                    cnt > 0
                                      ? 'rounded-md bg-[#fde8e8] px-1.5 py-0.5 text-[#0f172a]'
                                      : 'text-[#94a3b8] font-semibold'
                                  }`}
                                >
                                  {cnt}
                                </span>
                                {folderId && (
                                  <a
                                    href={`https://drive.google.com/drive/folders/${folderId}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label={`Mở Drive của ${shortName}`}
                                    className="inline-flex items-center justify-center w-5 h-5 rounded bg-[#eff6ff] text-[#243b70]"
                                  >
                                    <FolderOpen className="w-3 h-3" />
                                  </a>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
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
                      return (
                        <tr key={row.id} className="hover:bg-[#f8fafc]/80">
                          <td className="py-4 pl-6 pr-3 text-[16px] font-bold text-[#0f172a] leading-snug align-middle">
                            {row.title}
                          </td>
                          <td className="py-4 px-3 text-[15px] font-medium text-[#475569] leading-snug whitespace-pre-line align-middle">
                            {row.targetDesc}
                          </td>
                          {row.counts.map((cnt, idx) => {
                            const folderId = row.driveFolders[idx];
                            return (
                              <td key={idx} className="py-3.5 px-2 text-center align-middle">
                                <div className="inline-flex items-center justify-center gap-2">
                                  {cnt > 0 ? (
                                    <span className="inline-flex items-center justify-center min-w-[48px] rounded-xl bg-[#fde8e8] px-3 py-1.5 text-[22px] font-extrabold text-[#0f172a] leading-none">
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
                const targetForStaff = targetOverride
                  ? staffMonthlyTarget
                  : staff.monthTarget || staffMonthlyTarget;
                const pct =
                  !targetOverride && staff.monthPct > 0
                    ? staff.monthPct
                    : targetForStaff > 0
                    ? (staff.monthActual / targetForStaff) * 100
                    : 0;
                return (
                  <div key={staff.name} className="p-3.5 space-y-2 tabular-nums">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: staff.dotColor }}
                        />
                        <span className="text-[13.5px] font-bold text-[#0f172a] truncate">
                          {staff.name}
                        </span>
                      </div>
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold shrink-0 ${
                          staff.projectedPct >= 100
                            ? 'bg-[#dcfce7] text-[#15803d]'
                            : 'bg-[#f1f5f9] text-[#475569]'
                        }`}
                      >
                        Dự kiến {formatPctVN(staff.projectedPct)}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[12px] pt-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748b]">Thực đạt:</span>
                        <span className="font-bold text-[#243b70]">
                          {formatShortVND(staff.monthActual)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748b]">Target tháng:</span>
                        <span className="font-medium text-[#475569]">
                          {formatShortVND(targetForStaff)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748b]">Target ngày:</span>
                        <span className="font-semibold text-[#0f172a]">
                          {formatShortVND(staff.todayTarget)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748b]">Đạt (%):</span>
                        <span className="font-bold text-[#9333ea]">{formatPctVN(pct)}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748b]">AOV:</span>
                        <span className="font-semibold text-[#243b70]">
                          {formatShortVND(staff.aovCurrent)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748b]">IPT:</span>
                        <span className="font-bold text-[#9333ea]">
                          {formatDecimalVN(staff.iptCurrent)} món/bill
                        </span>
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
                    const targetForStaff = targetOverride
                      ? staffMonthlyTarget
                      : staff.monthTarget || staffMonthlyTarget;
                    const pct =
                      !targetOverride && staff.monthPct > 0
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

      {/* Edit Target Modal */}
      {showEditTargetModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[2px] sm:p-4"
          onClick={() => setShowEditTargetModal(false)}
        >
          <div
            className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border-t sm:border border-[#e2e8f0] shadow-xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#e2e8f0]">
              <h3 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                Chỉnh sửa Target Cửa hàng HT23
              </h3>
              <button
                type="button"
                onClick={() => setShowEditTargetModal(false)}
                className="p-1.5 rounded-lg text-[#64748b] hover:bg-[#f1f5f9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTarget} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                    Target cả tháng (VND)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={draftMonthTarget}
                    onChange={(e) => {
                      const d = e.target.value.replace(/[^\d]/g, '');
                      setDraftMonthTarget(d ? Number(d).toLocaleString('vi-VN') : '');
                    }}
                    className="w-full h-[42px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[14px] md:text-[15.5px] tabular-nums focus:bg-white focus:border-[#243b70] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                    Target hôm nay (VND)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={draftTodayTarget}
                    onChange={(e) => {
                      const d = e.target.value.replace(/[^\d]/g, '');
                      setDraftTodayTarget(d ? Number(d).toLocaleString('vi-VN') : '');
                    }}
                    className="w-full h-[42px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[14px] md:text-[15.5px] tabular-nums focus:bg-white focus:border-[#243b70] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <p className="text-[12px] md:text-[14px] font-semibold text-[#334155] mb-2">
                  Target theo từng tuần (VND)
                </p>
                <div className="grid grid-cols-2 gap-3">
                  {([0, 1, 2, 3] as const).map((idx) => (
                    <div key={idx}>
                      <label className="block text-[11px] md:text-[13px] font-medium text-[#64748b] mb-1">
                        Tuần {idx + 1}
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={draftWeekly[idx]}
                        onChange={(e) => {
                          const d = e.target.value.replace(/[^\d]/g, '');
                          const formatted = d ? Number(d).toLocaleString('vi-VN') : '';
                          setDraftWeekly((prev) => {
                            const copy = [...prev] as [string, string, string, string];
                            copy[idx] = formatted;
                            return copy;
                          });
                        }}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[14px] md:text-[15px] tabular-nums focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2">
                {targetOverride ? (
                  <button
                    type="button"
                    onClick={handleResetTargetToSheet}
                    className="inline-flex items-center gap-1.5 min-h-[38px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#f1f5f9] px-3.5 text-[12.5px] md:text-[14.5px] font-semibold text-[#475569] cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Khôi phục theo Sheet</span>
                  </button>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isSavingTarget}
                    onClick={() => setShowEditTargetModal(false)}
                    className="min-h-[42px] sm:min-h-[38px] rounded-xl border border-[#e2e8f0] bg-white px-4 text-[13px] md:text-[15px] font-semibold text-[#475569] disabled:opacity-50 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingTarget}
                    className="min-h-[42px] sm:min-h-[38px] rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] disabled:opacity-60 px-4 text-[13px] md:text-[15px] font-semibold text-white cursor-pointer"
                  >
                    {isSavingTarget ? 'Đang lưu...' : 'Lưu Target'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
