import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  FolderOpen,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Target,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { OrderRecord } from '../types/order';
import { formatVND, getTodayVN } from '../services/sheetsApi';
import {
  formatDecimalVN,
  formatPctVN,
  formatShortVND,
  type SummarySubTab,
} from '../data/ht23ReportData';
import {
  applyDriveKpiCountsToReport,
  enumerateIsoDates,
  extractPerStaffTarget,
  formatIsoDateUTC,
  formatMonthLabelVN,
  formatWeekRangeLabel,
  getCurrentMonthIdVN,
  getMondayToSundayWeekIsoRanges,
  getWeek1MondayIso,
  isAllowedReportMonthId,
  isExcludedTop3mItem,
  loadCachedDriveKpiCounts,
  MIN_REPORT_MONTH_ID,
  normalizeKpiChecklistRow,
  recalculateSummaryReport,
  type HT23ReportData,
  type LiveKpiChecklistRow,
} from '../services/reportApi';
import {
  computeBonusKpiCountsForRowTitleInMonth,
  resolveBonusMonthInfo,
  type LiveBonusData,
} from '../services/bonusApi';
import { SlowMovingProductsCard } from './SlowMovingProductsCard';
import { SummaryTargetConfigModal } from './SummaryTargetConfigModal';
import { KpiTargetConfigModal } from './KpiTargetConfigModal';
import {
  buildSummaryAiSnapshot,
  requestSummaryAiAnalysis,
  type SummaryAiAnalysisResult,
  type SummaryAiSnapshot,
} from '../services/summaryAiApi';
import { SummaryAiAnalysisModal } from './SummaryAiAnalysisModal';

import type { NotificationFocusRequest } from '../services/activityNotificationApi';
import {
  FOCUS_ROW_HIGHLIGHT_CLASS,
  matchesFocusQuery,
  useNotificationRowHighlight,
  useTimedHighlightState,
} from '../utils/notificationFocus';

interface SummaryReportViewProps {
  reportData: HT23ReportData;
  orders: OrderRecord[];
  activeSubTab: SummarySubTab;
  bonusData?: LiveBonusData;
  bonusMonthOverride?: string | null;
  isAdmin?: boolean;
  canUseAiAnalysis?: boolean;
  activeMonthId: string;
  availableMonths: string[];
  onChangeMonth: (monthId: string) => void;
  onSaveReportUpdates?: (
    updatedReport: HT23ReportData,
    successMessage: string
  ) => Promise<void> | void;
  isSavingReport?: boolean;
  isSyncingDriveKpi?: boolean;
  focusRequest?: NotificationFocusRequest | null;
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

function normalizeStaffKeyLocal(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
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
  rangeLabel: string; // e.g. "01–07/12"
  days: SalesWeekDaySlot[];
}

export const SummaryReportView: React.FC<SummaryReportViewProps> = ({
  reportData,
  orders,
  activeSubTab,
  bonusData,
  bonusMonthOverride,
  isAdmin = false,
  canUseAiAnalysis,
  activeMonthId,
  availableMonths,
  onChangeMonth,
  onSaveReportUpdates,
  isSavingReport = false,
  isSyncingDriveKpi = false,
  focusRequest,
  onRefreshDriveKpi,
}) => {
  const allowAiAnalysis = canUseAiAnalysis ?? isAdmin;
  const [selectedStaff, setSelectedStaff] = useState<string | null>(null);
  const [rankingPeriod, setRankingPeriod] = useState<'day' | 'week' | 'month'>('month');
  const [selectedRankWeekIdx, setSelectedRankWeekIdx] = useState<number | null>(null);
  const [selectedRankDayIdx, setSelectedRankDayIdx] = useState<number | null>(null);
  const [showFullMonth, setShowFullMonth] = useState(false);
  const [highlightedKpiRowId, setHighlightedKpiRowId, highlightPulse, triggerKpiHighlight] =
    useTimedHighlightState();
  const lastHandledFocusTokenRef = useRef<number>(0);

  useNotificationRowHighlight(
    highlightedKpiRowId ? `summary-kpi:${highlightedKpiRowId}` : null,
    highlightPulse,
    () => setHighlightedKpiRowId(null)
  );

  useEffect(() => {
    if (!focusRequest || focusRequest.module !== 'summary') return;
    if (lastHandledFocusTokenRef.current === focusRequest.token) return;
    const { recordId, searchQuery: focusQ, monthId } = focusRequest.target;
    if (monthId && isAllowedReportMonthId(monthId) && monthId !== activeMonthId) {
      onChangeMonth(monthId);
      return;
    }
    const matchedRow =
      (recordId ? reportData.kpiChecklist.find((r) => r.id === recordId) : undefined) ||
      (focusQ
        ? reportData.kpiChecklist.find((r) => matchesFocusQuery([r.title, r.targetDesc], focusQ))
        : undefined);
    if (matchedRow) {
      lastHandledFocusTokenRef.current = focusRequest.token;
      triggerKpiHighlight(matchedRow.id);
    } else if (!recordId && !focusQ) {
      lastHandledFocusTokenRef.current = focusRequest.token;
    }
  }, [focusRequest, activeMonthId, reportData.kpiChecklist, onChangeMonth, triggerKpiHighlight]);
  const [activeChartDayIso, setActiveChartDayIso] = useState<string | null>(null);
  const [selectedSalesWeekIdx, setSelectedSalesWeekIdx] = useState<number | null>(null);
  const [mobileOverviewPanel, setMobileOverviewPanel] = useState<
    'target' | 'ranking' | 'daily' | 'orders' | 'metrics_sales'
  >('target');
  const [mobileStaffGroupPanel, setMobileStaffGroupPanel] = useState<
    'groups' | 'top3m' | 'slow'
  >('groups');
  const [mobileGroupMatrixMode, setMobileGroupMatrixMode] = useState<'month' | 'week'>('month');
  const [mobileTop3mTab, setMobileTop3mTab] = useState<'skus' | 'groups'>('skus');
  const [targetConfigOpen, setTargetConfigOpen] = useState(false);
  const [kpiTargetModalOpen, setKpiTargetModalOpen] = useState(false);
  const [isEditingKpi, setIsEditingKpi] = useState(false);
  const [kpiDraftRows, setKpiDraftRows] = useState<LiveKpiChecklistRow[]>([]);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiAnalysisByMonth, setAiAnalysisByMonth] = useState<
    Record<string, { analysis: SummaryAiAnalysisResult; snapshot: SummaryAiSnapshot }>
  >({});
  const [isAnalyzingAi, setIsAnalyzingAi] = useState(false);
  const [aiAnalysisError, setAiAnalysisError] = useState<string | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);

  const liveAiSnapshot = useMemo(
    () =>
      buildSummaryAiSnapshot({
        reportData,
        orders,
        bonusData,
        activeMonthId,
        bonusMonthOverride,
      }),
    [reportData, orders, bonusData, activeMonthId, bonusMonthOverride]
  );

  useEffect(() => {
    return () => {
      aiAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    // Cancel any in-flight analysis when switching report months
    if (aiAbortRef.current) {
      aiAbortRef.current.abort();
      aiAbortRef.current = null;
      setIsAnalyzingAi(false);
    }
    setAiAnalysisError(null);
  }, [activeMonthId]);

  const handleOpenAiAnalysis = async (forceRegenerate = false) => {
    if (!allowAiAnalysis) return;
    setAiModalOpen(true);
    const targetMonthId = activeMonthId;

    if (!forceRegenerate && aiAnalysisByMonth[targetMonthId] && !aiAnalysisError) {
      return;
    }

    if (aiAbortRef.current) {
      aiAbortRef.current.abort();
    }
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setIsAnalyzingAi(true);
    setAiAnalysisError(null);

    try {
      const snapshot = buildSummaryAiSnapshot({
        reportData,
        orders,
        bonusData,
        activeMonthId: targetMonthId,
        bonusMonthOverride,
      });
      const result = await requestSummaryAiAnalysis(snapshot, controller.signal);
      if (controller.signal.aborted) return;
      setAiAnalysisByMonth((prev) => ({
        ...prev,
        [targetMonthId]: { analysis: result, snapshot },
      }));
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError')
      ) {
        return;
      }
      setAiAnalysisError(
        err instanceof Error
          ? err.message
          : 'Không thể phân tích báo cáo lúc này. Vui lòng thử lại.'
      );
    } finally {
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
        setIsAnalyzingAi(false);
      }
    }
  };

  const currentMonthIdVN = useMemo(() => getCurrentMonthIdVN(), []);
  const monthOptions = useMemo(() => {
    const set = new Set<string>([currentMonthIdVN, activeMonthId, ...availableMonths]);
    return Array.from(set)
      .filter(isAllowedReportMonthId)
      .sort((a, b) => b.localeCompare(a));
  }, [currentMonthIdVN, activeMonthId, availableMonths]);

  const effectiveMonthTarget = reportData.storeMonthTarget;
  const effectiveWeeklyTargets = useMemo<number[]>(
    () => reportData.weeklyTargets.map((w) => w.target || 0),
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

  // Pending order values: ALWAYS linked directly to Theo dõi đặt hàng (`orders`)
  const pendingOrdersSummary = useMemo(() => {
    const unreturned = orders.filter((o) => !o.traHang);
    const totalPending = unreturned.reduce((sum, o) => sum + (o.tongTien || 0), 0);

    const byStaff = reportData.staff.map((staff) => {
      const targetFull = normalizeStaffKeyLocal(staff.name);
      const targetShort = normalizeStaffKeyLocal(staff.shortName);
      const value = unreturned
        .filter((o) => {
          const orderStaff = normalizeStaffKeyLocal(o.nhanVien || '');
          if (!orderStaff) return false;
          if (orderStaff === targetFull) return true;
          const parts = orderStaff.split(' ');
          const ordShort = parts[parts.length - 1] || '';
          return Boolean(targetShort && (orderStaff === targetShort || ordShort === targetShort));
        })
        .reduce((s, o) => s + (o.tongTien || 0), 0);
      return {
        name: staff.name,
        dotColor: staff.dotColor,
        value,
        pct: totalPending > 0 ? (value / totalPending) * 100 : 0,
      };
    });
    return { totalPending, byStaff };
  }, [reportData.staff, orders]);

  // Build selectable week groups strictly matching Admin's configured weeklyTargets date ranges
  const todayIsoVN = useMemo(() => getTodayVN(), []);
  const salesWeekGroups = useMemo<SalesWeekGroup[]>(() => {
    const sheetHeaderIdxByIso = new Map<string, number>();
    reportData.weekDaysHeader.forEach((h, idx) => {
      if (h.isoDate) sheetHeaderIdxByIso.set(h.isoDate, idx);
    });

    const monthPrefix = `${reportData.monthId}-`;
    const daysInMonth = reportData.dailySales.length || 31;
    const monthStartIso = formatIsoDateUTC(reportData.year, reportData.month, 1);
    const week1MondayIso = getWeek1MondayIso(reportData.year, reportData.month);

    if (reportData.weeklyTargets.length > 0) {
      return reportData.weeklyTargets.map((wk, idx) => {
        const sDay = Math.max(1, wk.startDay || 1);
        const eDay = Math.min(daysInMonth, Math.max(sDay, wk.endDay || sDay));
        const fallbackStart =
          idx === 0 && sDay === 1 && week1MondayIso < monthStartIso
            ? week1MondayIso
            : formatIsoDateUTC(reportData.year, reportData.month, sDay);
        const startIso = wk.startIso && wk.startIso <= `${monthPrefix}31` ? wk.startIso : fallbackStart;
        const fallbackEnd = formatIsoDateUTC(reportData.year, reportData.month, eDay);
        const endIso = wk.endIso && wk.endIso >= startIso ? wk.endIso : fallbackEnd >= startIso ? fallbackEnd : startIso;

        const days: SalesWeekDaySlot[] = enumerateIsoDates(startIso, endIso).map((iso) => {
          const dow = getUtcWeekdayFromIso(iso);
          const dNum = iso.startsWith(monthPrefix) ? Number(iso.slice(8, 10)) || 0 : 0;
          const dailyIdx = dNum >= 1 && dNum <= daysInMonth ? dNum - 1 : -1;
          return {
            dayName: WEEKDAY_NAMES_UPPER[dow],
            date: `${iso.slice(8, 10)}-${iso.slice(5, 7)}`,
            isoDate: iso,
            dailyIdx,
            sheetWeekIdx: sheetHeaderIdxByIso.get(iso) ?? -1,
          };
        });

        return {
          weekNumber: idx + 1,
          label: wk.label || `Tuần ${idx + 1}`,
          rangeLabel: formatWeekRangeLabel(startIso, endIso),
          days,
        };
      });
    }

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

    const fallbackIsoWeeks = getMondayToSundayWeekIsoRanges(reportData.year, reportData.month);
    return fallbackIsoWeeks.map((range, idx) => {
      const days: SalesWeekDaySlot[] = enumerateIsoDates(range.startIso, range.endIso).map((iso) => {
        const dow = getUtcWeekdayFromIso(iso);
        const dNum = iso.startsWith(monthPrefix) ? Number(iso.slice(8, 10)) || 0 : 0;
        const dailyIdx = dNum >= 1 && dNum <= daysInMonth ? dNum - 1 : -1;
        return {
          dayName: WEEKDAY_NAMES_UPPER[dow],
          date: `${iso.slice(8, 10)}-${iso.slice(5, 7)}`,
          isoDate: iso,
          dailyIdx,
          sheetWeekIdx: sheetHeaderIdxByIso.get(iso) ?? -1,
        };
      });
      return {
        weekNumber: idx + 1,
        label: `Tuần ${idx + 1}`,
        rangeLabel: formatWeekRangeLabel(range.startIso, range.endIso),
        days,
      };
    });
  }, [
    reportData.dailySales.length,
    reportData.weekDaysHeader,
    reportData.weeklyTargets,
    reportData.monthId,
    reportData.year,
    reportData.month,
  ]);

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
              } else if (s.extraDailyByIso && s.extraDailyByIso[slot.isoDate] !== undefined) {
                sumSales += s.extraDailyByIso[slot.isoDate] || 0;
              } else if (slot.sheetWeekIdx >= 0 && slot.sheetWeekIdx < s.weekDaily.length) {
                sumSales += s.weekDaily[slot.sheetWeekIdx] || 0;
              }
            }
            val = sumSales;
            target =
              fallbackWeekTargetPerStaff > 0 ? fallbackWeekTargetPerStaff : Math.round(sumTargets);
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

  const effectiveTodayIso = useMemo(() => {
    if (reportData.dailySales.some((d) => d.isoDate === todayIsoVN)) {
      return todayIsoVN;
    }
    return reportData.todayIso;
  }, [reportData.dailySales, reportData.todayIso, todayIsoVN]);

  // Daily chart rows (entire store or filtered by selectedStaff)
  // In 10-day mode, always include today (effectiveTodayIso): days [today-9 .. today] (or 1..10 early in month)
  const chartDailyRows = useMemo(() => {
    const allDays = reportData.dailySales;
    let startIdx = 0;
    let base = allDays;

    if (!showFullMonth && allDays.length > 10) {
      let anchorIdx = allDays.findIndex((d) => d.isoDate === effectiveTodayIso);
      if (anchorIdx < 0) {
        for (let i = allDays.length - 1; i >= 0; i--) {
          if (allDays[i].sales > 0) {
            anchorIdx = i;
            break;
          }
        }
      }
      if (anchorIdx < 0) anchorIdx = 0;
      startIdx = Math.max(0, Math.min(anchorIdx - 9, allDays.length - 10));
      base = allDays.slice(startIdx, startIdx + 10);
    }

    if (!selectedStaff) {
      return base;
    }

    const staff = reportData.staff.find((s) => s.name === selectedStaff);
    if (!staff) return base;

    return base.map((d, idx) => {
      const dayIdx = startIdx + idx;
      const val = staff.dailySales[dayIdx] ?? 0;
      const tVal = staff.dailyTargets[dayIdx] ?? 0;
      return {
        ...d,
        sales: val,
        dailyTarget: tVal > 0 ? Math.round(tVal) : null,
      };
    });
  }, [showFullMonth, reportData.dailySales, reportData.staff, selectedStaff, effectiveTodayIso]);

  const chartTotalSales = useMemo(
    () => chartDailyRows.reduce((s, r) => s + r.sales, 0),
    [chartDailyRows]
  );

  const chartMaxY = useMemo(() => {
    const maxSale = chartDailyRows.reduce((m, r) => Math.max(m, r.sales), 0);
    const maxTarget = chartDailyRows.reduce((m, r) => Math.max(m, r.dailyTarget || 0), 0);
    return Math.max(maxSale, maxTarget, 10000000);
  }, [chartDailyRows]);

  const inspectedChartDay = useMemo(() => {
    if (chartDailyRows.length === 0) return null;
    if (activeChartDayIso) {
      const matched = chartDailyRows.find((r) => r.isoDate === activeChartDayIso);
      if (matched) return matched;
    }
    const todayRow = chartDailyRows.find((r) => r.isoDate === effectiveTodayIso);
    if (todayRow) return todayRow;
    for (let i = chartDailyRows.length - 1; i >= 0; i--) {
      if (chartDailyRows[i].sales > 0) return chartDailyRows[i];
    }
    return chartDailyRows[0];
  }, [chartDailyRows, activeChartDayIso, effectiveTodayIso]);

  // Weekly target cards computed from each week's Monday-start ISO range
  const weeklyCards = useMemo(() => {
    const week1MondayIso = getWeek1MondayIso(reportData.year, reportData.month);
    const monthStartIso = formatIsoDateUTC(reportData.year, reportData.month, 1);
    return reportData.weeklyTargets.map((wk, idx) => {
      const target = wk.target || 0;
      const actual = wk.actual || 0;
      const projected = wk.projected || 0;
      const missing = wk.missing ?? target - actual;
      const sDay = Math.max(1, wk.startDay || 1);
      const eDay = Math.max(sDay, wk.endDay || sDay);
      const startIso =
        wk.startIso ||
        (idx === 0 && sDay === 1 && week1MondayIso < monthStartIso
          ? week1MondayIso
          : formatIsoDateUTC(reportData.year, reportData.month, sDay));
      const endIso = wk.endIso || formatIsoDateUTC(reportData.year, reportData.month, eDay);
      const rangeLabel = formatWeekRangeLabel(startIso, endIso);
      return {
        id: wk.id || idx + 1,
        label: wk.label || `TUẦN ${idx + 1}`,
        rangeLabel,
        actual,
        target,
        projected,
        missing,
      };
    });
  }, [reportData.weeklyTargets, reportData.year, reportData.month]);

  const toggleStaffFilter = (name: string) => {
    setSelectedStaff((prev) => (prev === name ? null : name));
  };

  // Product Group Totals for Tab 2 bottom tables (Tuần & Đầu tháng đến nay / Nguyên tháng)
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

  const monthGroupTotalsRow = useMemo(() => {
    const totals: Record<string, number> = {};
    let grandTotal = 0;
    for (const col of reportData.productGroupColumns) {
      let sum = 0;
      for (const s of reportData.staff) {
        sum += s.groupCountsToDate?.[col] || 0;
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
        } else if (staff.extraDailyByIso && staff.extraDailyByIso[slot.isoDate] !== undefined) {
          val = staff.extraDailyByIso[slot.isoDate] || 0;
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

  const handleSaveTargetConfig = async (payload: {
    storeMonthTarget: number;
    staffTargets: Array<{ name: string; monthTarget: number }>;
    weeklyTargets: Array<{
      label: string;
      startDay: number;
      endDay: number;
      startIso?: string;
      endIso?: string;
      target: number;
    }>;
  }) => {
    if (!isAdmin || !onSaveReportUpdates) return;
    const targetByStaff = new Map(
      payload.staffTargets.map((s) => [normalizeStaffKeyLocal(s.name), s.monthTarget])
    );
    const updatedStaff = reportData.staff.map((st) => {
      const nextTarget = targetByStaff.get(normalizeStaffKeyLocal(st.name));
      return nextTarget !== undefined ? { ...st, monthTarget: nextTarget } : st;
    });
    const updatedWeeks = payload.weeklyTargets.map((w, idx) => ({
      id: idx + 1,
      label: w.label,
      startDay: w.startDay,
      endDay: w.endDay,
      ...(w.startIso ? { startIso: w.startIso } : {}),
      ...(w.endIso ? { endIso: w.endIso } : {}),
      target: w.target,
      projected: 0,
      actual: 0,
      missing: w.target,
    }));

    const recalculated = recalculateSummaryReport(
      {
        ...reportData,
        storeMonthTarget: payload.storeMonthTarget,
        staff: updatedStaff,
        weeklyTargets: updatedWeeks,
        lastSyncedAt: new Date().toISOString(),
      },
      orders
    );

    await onSaveReportUpdates(
      recalculated,
      `Đã cập nhật Target & Khoảng ngày tuần cho ${formatMonthLabelVN(reportData.monthId)}.`
    );
    setTargetConfigOpen(false);
  };

  const bonusMonthInfo = useMemo(
    () => resolveBonusMonthInfo(bonusData, bonusMonthOverride),
    [bonusData, bonusMonthOverride]
  );
  const isBonusSameMonth = bonusMonthInfo.monthId === activeMonthId;

  const handleStartEditKpi = () => {
    if (!isAdmin) return;
    setKpiDraftRows(
      reportData.kpiChecklist.map((rawRow) => {
        const base = normalizeKpiChecklistRow(rawRow);
        const liveCounts = computeBonusKpiCountsForRowTitleInMonth(
          base.title,
          bonusData,
          reportData.kpiShortNames,
          activeMonthId,
          bonusMonthOverride,
          base.targetDesc
        );
        const counts = liveCounts ? [...liveCounts] : [...base.counts];
        return {
          ...base,
          counts,
          total: counts.reduce((s, n) => s + n, 0),
          driveFolders: [...base.driveFolders],
        };
      })
    );
    setIsEditingKpi(true);
  };

  const handleAddKpiRow = () => {
    if (!isAdmin) return;
    const len = reportData.kpiShortNames.length || reportData.staff.length || 5;
    setKpiDraftRows((prev) => [
      ...prev,
      {
        id: `kpi-custom-${Date.now()}`,
        title: 'Chỉ tiêu KPI mới',
        targetDesc: 'Nhập định mức/nv',
        counts: Array.from({ length: len }, () => 0),
        total: 0,
        driveFolders: Array.from({ length: len }, () => null),
        driveCountMode: null,
      },
    ]);
  };

  const handleSaveKpiEdits = async () => {
    if (!isAdmin || !onSaveReportUpdates) return;
    const cleaned = kpiDraftRows
      .filter((r) => r.title.trim().length > 0)
      .map((r, idx) => {
        const counts = r.counts.map((c) => Math.max(0, Math.round(Number(c) || 0)));
        const norm = normalizeKpiChecklistRow({
          ...r,
          id: r.id || `kpi-${idx + 1}`,
          title: r.title.trim(),
          targetDesc: r.targetDesc.trim(),
          counts,
          total: counts.reduce((s, n) => s + n, 0),
        });
        return norm;
      });

    const nextReport: HT23ReportData = {
      ...reportData,
      kpiChecklist: cleaned,
      lastSyncedAt: new Date().toISOString(),
    };

    await onSaveReportUpdates(
      nextReport,
      `Đã lưu bảng chỉ tiêu KPI hoạt động (${formatMonthLabelVN(reportData.monthId)}).`
    );
    setIsEditingKpi(false);
  };

  const handleSaveKpiTargets = async (nextChecklist: LiveKpiChecklistRow[]) => {
    if (!isAdmin || !onSaveReportUpdates) return;
    const baseNextReport: HT23ReportData = {
      ...reportData,
      kpiChecklist: nextChecklist,
      lastSyncedAt: new Date().toISOString(),
    };
    const nextReport =
      activeMonthId === getCurrentMonthIdVN()
        ? applyDriveKpiCountsToReport(baseNextReport, loadCachedDriveKpiCounts())
        : baseNextReport;
    await onSaveReportUpdates(
      nextReport,
      `Đã cập nhật Target KPI (${formatMonthLabelVN(reportData.monthId)}) và đồng bộ sang Báo cáo thưởng.`
    );
    setKpiTargetModalOpen(false);
  };

  const canGoPrevMonth = activeMonthId > MIN_REPORT_MONTH_ID;

  const stepMonth = (delta: number) => {
    const [y, m] = activeMonthId.split('-').map(Number);
    let nextM = m + delta;
    let nextY = y;
    while (nextM <= 0) {
      nextM += 12;
      nextY -= 1;
    }
    while (nextM > 12) {
      nextM -= 12;
      nextY += 1;
    }
    const nextMonthId = `${nextY}-${String(nextM).padStart(2, '0')}`;
    if (nextY >= 2024 && nextY <= 2035 && nextMonthId >= MIN_REPORT_MONTH_ID) {
      onChangeMonth(nextMonthId);
    }
  };

  return (
    <div className="space-y-2 sm:space-y-3">
      {/* Compact Month Switcher & AI Analysis Bar */}
      <div className="rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white px-2 py-1.5 sm:px-4 sm:py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col gap-1.5 sm:gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex items-center justify-between gap-1 sm:gap-2 min-w-0 w-full sm:w-auto sm:flex-1">
          <div className="flex items-center gap-1 sm:gap-2 min-w-0 flex-1 sm:flex-initial">
            <button
              type="button"
              disabled={!canGoPrevMonth}
              onClick={() => {
                if (canGoPrevMonth) stepMonth(-1);
              }}
              aria-label="Tháng trước"
              className="w-6 h-7.5 sm:w-8 sm:h-8 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#eff6ff] disabled:opacity-40 disabled:cursor-not-allowed text-[#334155] inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>

            <div className="relative inline-flex items-center rounded-lg border border-[#cbd5e1] bg-white h-7.5 sm:h-8 min-w-0 flex-1 sm:flex-initial">
              <Calendar className="hidden sm:block w-3.5 h-3.5 text-[#2563eb] shrink-0 ml-2.5 pointer-events-none" />
              <select
                aria-label="Chọn tháng báo cáo"
                value={activeMonthId}
                onChange={(e) => {
                  setIsEditingKpi(false);
                  onChangeMonth(e.target.value);
                }}
                className="appearance-none w-full sm:w-auto min-w-0 h-full pl-2 sm:pl-1.5 pr-5 sm:pr-6 text-[11px] sm:text-[13px] font-extrabold text-[#0f172a] bg-transparent focus:outline-none cursor-pointer tabular-nums"
              >
                {monthOptions.map((mId) => (
                  <option key={mId} value={mId}>
                    {formatMonthLabelVN(mId)}
                    {mId === currentMonthIdVN ? ' (Hiện tại)' : ''}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[#475569] absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>

            <button
              type="button"
              onClick={() => stepMonth(1)}
              aria-label="Tháng sau"
              className="w-6 h-7.5 sm:w-8 sm:h-8 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#eff6ff] text-[#334155] inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>

            {activeMonthId !== currentMonthIdVN && (
              <button
                type="button"
                onClick={() => {
                  setIsEditingKpi(false);
                  onChangeMonth(currentMonthIdVN);
                }}
                className="hidden sm:inline-flex items-center rounded-lg bg-[#eff6ff] border border-[#bfdbfe] hover:bg-[#dbeafe] px-2.5 h-8 text-[12px] font-bold text-[#1d4ed8] cursor-pointer whitespace-nowrap shrink-0"
              >
                Về tháng nay
              </button>
            )}
          </div>

          {allowAiAnalysis && (
            <button
              type="button"
              onClick={() => void handleOpenAiAnalysis(false)}
              className="inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white px-2 sm:px-3.5 h-7.5 sm:h-8 text-[11px] sm:text-[12.5px] font-bold shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="AI tự động phân tích toàn bộ báo cáo tổng hợp và tạo bản đánh giá trình bày với sếp"
            >
              {isAnalyzingAi ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{isAnalyzingAi ? 'Đang phân tích...' : 'Phân tích AI'}</span>
            </button>
          )}
        </div>

        {activeMonthId !== currentMonthIdVN && (
          <button
            type="button"
            onClick={() => {
              setIsEditingKpi(false);
              onChangeMonth(currentMonthIdVN);
            }}
            className="sm:hidden w-full rounded-lg bg-[#eff6ff] border border-[#bfdbfe] active:bg-[#dbeafe] py-1.5 text-[11.5px] font-bold text-[#1d4ed8] cursor-pointer whitespace-nowrap text-center"
          >
            Quay về tháng hiện tại
          </button>
        )}
      </div>

      {/* ==================== TAB 1: TỔNG QUAN ==================== */}
      {activeSubTab === 'overview' && (
        <>
          {/* Mobile Quick Sub-View Switcher (< md) — avoids excessive vertical scrolling */}
          <div className="md:hidden sticky top-1 z-20 rounded-xl border border-[#e2e8f0] bg-white/95 backdrop-blur-xs p-0.5 shadow-[0_2px_8px_rgba(15,23,42,0.06)]">
            <div
              role="tablist"
              aria-label="Chuyển nhanh mục Tổng quan"
              className="flex items-center gap-0.5 overflow-x-auto no-scrollbar"
            >
              {(
                [
                  { id: 'target', label: 'Target' },
                  { id: 'ranking', label: 'Xếp hạng' },
                  { id: 'daily', label: 'Biểu đồ' },
                  { id: 'orders', label: 'Đặt hàng' },
                  { id: 'metrics_sales', label: 'Chỉ số & Ds' },
                ] as const
              ).map((item) => {
                const active = mobileOverviewPanel === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setMobileOverviewPanel(item.id)}
                    className={`flex-1 min-w-fit h-8 rounded-lg px-1.5 text-[10.5px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#2563eb] text-white shadow-xs'
                        : 'text-[#475569] active:bg-[#f1f5f9]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 1: TIẾN ĐỘ TARGET CỬA HÀNG */}
          <section
            className={`bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3.5 ${
              mobileOverviewPanel === 'target' ? 'block' : 'hidden md:block'
            }`}
          >
            <div className="grid grid-cols-1 xl:grid-cols-[1.05fr_1.45fr] gap-2.5 sm:gap-3.5 items-center">
              {/* Left Progress Block */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] sm:text-[11px] md:text-[13px] font-bold uppercase tracking-[0.06em] text-[#64748b]">
                    Tiến độ target cửa hàng
                  </span>
                  {isAdmin && onSaveReportUpdates && (
                    <button
                      type="button"
                      onClick={() => setTargetConfigOpen(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] px-2.5 py-1 text-[11px] sm:text-[12px] font-bold text-[#1d4ed8] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                      <span>Sửa Target &amp; Tuần</span>
                    </button>
                  )}
                </div>

                <div className="mt-1.5 sm:mt-2 flex flex-wrap items-baseline gap-1.5 sm:gap-2">
                  <span className="text-[19px] sm:text-[22px] md:text-[28px] xl:text-[32px] 2xl:text-[36px] font-extrabold tracking-[-0.03em] text-[#2563eb] tabular-nums leading-none">
                    {formatVND(storeActual)}
                  </span>
                  <span className="text-[11.5px] sm:text-[13px] md:text-[14.5px] xl:text-[16px] font-semibold text-[#64748b] tabular-nums">
                    / {formatVND(effectiveMonthTarget)}
                  </span>
                </div>

                {/* Progress Track */}
                <div className="mt-2 sm:mt-3 h-2 w-full rounded-full bg-[#edf1f7] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#2563eb] transition-all duration-300"
                    style={{ width: `${Math.min(100, storeCompletionPct)}%` }}
                  />
                </div>

                <div className="mt-1.5 sm:mt-2 flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 text-[11px] sm:text-[12px] md:text-[13px]">
                  <span className="font-semibold text-[#2563eb] tabular-nums">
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
              <div className="grid grid-cols-3 gap-1.5 sm:gap-2.5">
                <div className="rounded-lg sm:rounded-xl bg-[#f4f7fc] border border-[#e6edf7] px-2 py-2 sm:px-3 sm:py-2.5">
                  <p className="text-[10px] sm:text-[11.5px] md:text-[12.5px] font-medium text-[#64748b] leading-tight">
                    <span className="sm:hidden">Dự kiến tháng</span>
                    <span className="hidden sm:inline">Dự kiến đạt cuối tháng</span>
                  </p>
                  <p
                    className={`mt-1 text-[15px] sm:text-[19px] md:text-[23px] xl:text-[26px] font-extrabold tabular-nums leading-tight ${
                      projectedMonthPct >= 100 ? 'text-[#15803d]' : 'text-[#0f172a]'
                    }`}
                  >
                    {formatPctVN(projectedMonthPct)}
                  </p>
                  <p className="mt-0.5 text-[10.5px] sm:text-[12px] md:text-[13px] font-bold text-[#2563eb] tabular-nums truncate">
                    {formatShortVND(projectedMonthEnd)}
                  </p>
                </div>

                <div className="rounded-lg sm:rounded-xl bg-[#f4f7fc] border border-[#e6edf7] px-2 py-2 sm:px-3 sm:py-2.5">
                  <p className="text-[10px] sm:text-[11.5px] md:text-[12.5px] font-medium text-[#64748b] leading-tight">
                    <span className="sm:hidden">Cả hàng đặt</span>
                    <span className="hidden sm:inline">Dự kiến (nếu trả hết hàng đặt)</span>
                  </p>
                  <p className="mt-1 text-[15px] sm:text-[19px] md:text-[23px] xl:text-[26px] font-extrabold text-[#15803d] tabular-nums leading-tight">
                    {formatPctVN(projectedWithOrdersPct)}
                  </p>
                  <p className="mt-0.5 text-[10.5px] sm:text-[12px] md:text-[13px] font-bold text-[#15803d] tabular-nums truncate">
                    {formatShortVND(projectedWithOrders)}
                  </p>
                </div>

                <div className="rounded-lg sm:rounded-xl bg-[#f4f7fc] border border-[#e6edf7] px-2 py-2 sm:px-3 sm:py-2.5">
                  <p className="text-[10px] sm:text-[11.5px] md:text-[12.5px] font-medium text-[#64748b] leading-tight">
                    <span className="sm:hidden">Target hôm nay</span>
                    <span className="hidden sm:inline">Target hôm nay (Cửa hàng)</span>
                  </p>
                  <p className="mt-1 text-[15px] sm:text-[19px] md:text-[23px] xl:text-[26px] font-extrabold text-[#9333ea] tabular-nums leading-tight truncate">
                    {formatShortVND(reportData.storeTodayTarget)}
                  </p>
                  <p className="mt-0.5 text-[10px] sm:text-[11.5px] md:text-[12.5px] text-[#64748b] truncate">
                    {staffCount} NV
                    <span className="hidden sm:inline"> · Nhấp tên để lọc</span>
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Section 2: Target hôm nay của từng nhân viên (compact table on mobile, 5-col cards on desktop) */}
          <section
            className={`bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3.5 ${
              mobileOverviewPanel === 'target' ? 'block' : 'hidden md:block'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2 sm:mb-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-[13px] sm:text-[14.5px] md:text-[16px] font-bold text-[#0f172a] truncate">
                  Target tháng và ngày theo nhân viên
                </h2>
                {selectedStaff && (
                  <button
                    type="button"
                    onClick={() => setSelectedStaff(null)}
                    className="inline-flex items-center gap-1 rounded-full bg-[#eff6ff] border border-[#bfdbfe] px-2 py-0.5 text-[10.5px] sm:text-[11.5px] font-semibold text-[#2563eb] hover:bg-[#dbeafe] cursor-pointer shrink-0"
                  >
                    <span>{selectedStaff}</span>
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <span className="inline-flex items-center rounded-full bg-[#eff6ff] px-2 sm:px-2.5 py-0.5 text-[10px] sm:text-[11.5px] md:text-[12px] font-bold uppercase tracking-[0.04em] text-[#2563eb] shrink-0">
                {reportData.todayTargetLabel}
              </span>
            </div>

            {/* Mobile Compact Interactive Staff Target Table (< md) */}
            <div className="md:hidden overflow-hidden rounded-lg border border-[#e6edf7]">
              <table className="w-full border-collapse text-left tabular-nums">
                <thead>
                  <tr className="bg-[#f4f7fc] border-b border-[#e6edf7] text-[9.5px] font-bold uppercase text-[#64748b]">
                    <th className="py-1.5 pl-2.5 pr-1">Nhân viên</th>
                    <th className="py-1.5 px-1.5 text-right whitespace-nowrap">Đạt tháng (%)</th>
                    <th className="py-1.5 pl-1.5 pr-2.5 text-right whitespace-nowrap">Hôm nay / T.Ngày</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef2f6] text-[11.5px]">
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
                      <tr
                        key={staff.name}
                        onClick={() => toggleStaffFilter(staff.name)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-[#eff6ff]' : 'bg-white active:bg-[#f8fafc]'
                        }`}
                      >
                        <td className="py-2 pl-2.5 pr-1">
                          <div className="flex items-start gap-1.5 min-w-0">
                            <span
                              className="w-2 h-2 rounded-full shrink-0 mt-1"
                              style={{ backgroundColor: staff.dotColor }}
                            />
                            <span className="font-bold text-[#0f172a] leading-snug break-words">
                              {staff.name}
                            </span>
                          </div>
                          <div className="text-[9.5px] text-[#64748b] pl-3.5">
                            T: {formatShortVND(targetForStaff)}
                          </div>
                        </td>
                        <td className="py-2 px-1.5 text-right whitespace-nowrap">
                          <div className="font-extrabold text-[#2563eb] leading-tight">
                            {formatShortVND(staff.monthActual)}
                          </div>
                          <div className="text-[10px] font-bold text-[#9333ea] leading-tight">
                            {formatPctVN(monthPct)}
                          </div>
                        </td>
                        <td className="py-2 pl-1.5 pr-2.5 text-right whitespace-nowrap">
                          <div
                            className={`font-bold leading-tight ${
                              todayPct >= 100
                                ? 'text-[#15803d]'
                                : staff.todayActual > 0
                                ? 'text-[#2563eb]'
                                : 'text-[#64748b]'
                            }`}
                          >
                            {staff.todayActual > 0 ? formatShortVND(staff.todayActual) : '0'}
                          </div>
                          <div className="text-[10px] text-[#64748b] leading-tight">
                            / {formatShortVND(staff.todayTarget)}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-2.5">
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
                    className={`text-left rounded-xl border p-2.5 sm:p-3 transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#eff6ff]/70 border-[#2563eb] ring-1 ring-[#2563eb]/20'
                        : 'bg-[#fcfdff] border-[#e8eef6] hover:border-[#cbd5e1] hover:bg-white'
                    }`}
                  >
                    <p className="hidden sm:block text-[11px] md:text-[11.5px] font-medium text-[#64748b]">Thực đạt & % tháng</p>
                    <div className="sm:mt-0.5 flex items-center gap-1.5">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: staff.dotColor }}
                      />
                      <span className="text-[12px] sm:text-[13px] md:text-[13.5px] font-bold text-[#0f172a] truncate">
                        {staff.name}
                      </span>
                    </div>

                    <div className="mt-1 sm:mt-1.5 flex sm:block items-baseline justify-between gap-1">
                      <div className="text-[15px] sm:text-[18px] md:text-[20px] xl:text-[22px] font-extrabold text-[#2563eb] tabular-nums leading-tight">
                        {formatShortVND(staff.monthActual)}
                      </div>
                      <div className="text-[12px] sm:text-[13.5px] md:text-[14.5px] font-bold text-[#9333ea] tabular-nums">
                        {formatPctVN(monthPct)}
                      </div>
                    </div>

                    <div className="mt-1.5 sm:mt-2 pt-1.5 sm:pt-2 border-t border-[#eef2f6] space-y-0.5 text-[11px] sm:text-[12px] md:text-[12.5px]">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[#64748b]">
                          <span className="sm:hidden">T.Tháng:</span>
                          <span className="hidden sm:inline">Target tháng:</span>
                        </span>
                        <span className="font-bold text-[#2563eb] tabular-nums">
                          {formatShortVND(targetForStaff)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[#64748b]">
                          <span className="sm:hidden">T.Ngày:</span>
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
                              ? 'font-semibold text-[#2563eb]'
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
          <section
            className={`grid-cols-1 xl:grid-cols-[465px_minmax(0,1fr)] gap-2 sm:gap-3 items-start ${
              mobileOverviewPanel === 'ranking' || mobileOverviewPanel === 'daily'
                ? 'grid'
                : 'hidden md:grid'
            }`}
          >
            {/* Left: Bảng xếp hạng Doanh số Cá nhân */}
            <div
              className={`min-w-0 bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3.5 ${
                mobileOverviewPanel === 'ranking' ? 'block' : 'hidden md:block'
              }`}
            >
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
                          ? 'bg-[#2563eb] text-white shadow-xs'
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
                            ? 'bg-[#2563eb] text-white shadow-xs'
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
                      className="flex-1 h-7 sm:h-8 rounded-lg border border-[#e2e8f0] bg-white px-2 text-[11.5px] sm:text-[12.5px] font-bold text-[#0f172a] tabular-nums focus:border-[#2563eb] focus:outline-none cursor-pointer"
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
                        className="h-7 sm:h-8 px-2 rounded-lg bg-[#eff6ff] border border-[#bfdbfe] text-[10.5px] sm:text-[11.5px] font-bold text-[#2563eb] whitespace-nowrap cursor-pointer"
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
                                ? 'bg-[#2563eb] border-[#2563eb] text-white'
                                : isTodaySlot
                                ? 'bg-[#eff6ff] border-[#bfdbfe] text-[#2563eb]'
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
                          ? 'bg-[#eff6ff]/70 border-[#2563eb]'
                          : 'bg-[#fcfdff] border-[#edf1f7] hover:border-[#cbd5e1] hover:bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                          <span
                            className={`w-4.5 h-4.5 sm:w-5 sm:h-5 rounded-full inline-flex items-center justify-center text-[10.5px] sm:text-[11px] md:text-[13px] font-bold shrink-0 ${
                              idx === 0
                                ? 'bg-[#2563eb] text-white'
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
                          <span className="text-[13px] sm:text-[14px] md:text-[16.5px] font-extrabold text-[#2563eb]">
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
            <div
              className={`min-w-0 overflow-hidden bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5 ${
                mobileOverviewPanel === 'daily' ? 'block' : 'hidden md:block'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 sm:mb-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a] truncate">
                      Doanh số theo từng ngày
                    </h2>
                  </div>
                  <p className="text-[11px] sm:text-[11.5px] md:text-[13.5px] text-[#64748b] mt-0.5 truncate">
                    {selectedStaff ? `Nhân viên: ${selectedStaff}` : 'Tổng doanh số toàn cửa hàng'}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowFullMonth((p) => !p)}
                  className={`rounded-lg border px-2.5 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-[11.5px] md:text-[13.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    showFullMonth
                      ? 'border-[#2563eb] bg-[#2563eb] text-white hover:bg-[#1d4ed8]'
                      : 'border-[#bfdbfe] bg-white text-[#2563eb] hover:bg-[#eff6ff]'
                  }`}
                >
                  {showFullMonth
                    ? 'Thu gọn (10n)'
                    : `Cả tháng (${reportData.dailySales.length}n)`}
                </button>
              </div>

              {/* Mobile Per-Staff Chart Filter — lets user inspect daily chart for any staff directly */}
              <div className="md:hidden mb-2.5 flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0">
                  <Users className="w-3.5 h-3.5 text-[#2563eb] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    aria-label="Xem biểu đồ theo từng nhân viên"
                    value={selectedStaff ?? ''}
                    onChange={(e) => setSelectedStaff(e.target.value || null)}
                    className="appearance-none w-full h-8 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] pl-8 pr-7 text-[11.5px] font-bold text-[#0f172a] focus:border-[#2563eb] focus:bg-white focus:outline-none cursor-pointer"
                  >
                    <option value="">Toàn cửa hàng (Tất cả nhân viên)</option>
                    {rankedStaff.map((st) => (
                      <option key={st.name} value={st.name}>
                        {st.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-[#475569] absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
                {selectedStaff && (
                  <button
                    type="button"
                    onClick={() => setSelectedStaff(null)}
                    className="h-8 px-2.5 rounded-lg border border-[#bfdbfe] bg-[#eff6ff] active:bg-[#dbeafe] text-[11px] font-bold text-[#2563eb] whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Toàn CH
                  </button>
                )}
              </div>

              {/* Active day readout strip for full-month view (keeps 28–31 bars clean & readable inside frame) */}
              {showFullMonth && inspectedChartDay && (() => {
                const inspectedPct =
                  inspectedChartDay.dailyTarget && inspectedChartDay.dailyTarget > 0
                    ? (inspectedChartDay.sales / inspectedChartDay.dailyTarget) * 100
                    : null;
                const inspectedIsToday = inspectedChartDay.isoDate === effectiveTodayIso;
                return (
                  <div className="mb-3 rounded-xl bg-[#f4f7fc] border border-[#e6edf7] px-2.5 sm:px-3.5 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] sm:text-[12.5px] tabular-nums">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="inline-block w-2 h-2 rounded-full bg-[#3b5bdb] shrink-0" />
                      <span className="font-bold text-[#0f172a]">
                        Ngày {inspectedChartDay.label}
                      </span>
                      {inspectedIsToday && (
                        <span className="rounded bg-[#dbeafe] px-1.5 py-0.5 text-[9.5px] sm:text-[10.5px] font-bold text-[#1d4ed8]">
                          Hôm nay
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2.5 sm:gap-x-3.5 gap-y-0.5">
                      <span className="text-[#475569]">
                        DS:{' '}
                        <strong className="font-extrabold text-[#2563eb]">
                          {inspectedChartDay.sales > 0 ? formatShortVND(inspectedChartDay.sales) : '0'}
                        </strong>
                      </span>
                      <span className="text-[#64748b]">
                        Target:{' '}
                        <strong className="font-semibold text-[#334155]">
                          {inspectedChartDay.dailyTarget
                            ? formatShortVND(inspectedChartDay.dailyTarget)
                            : '—'}
                        </strong>
                      </span>
                      {inspectedPct !== null && (
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] sm:text-[11px] font-bold ${
                            inspectedPct >= 100
                              ? 'bg-[#dcfce7] text-[#15803d]'
                              : inspectedPct > 0
                              ? 'bg-[#dbeafe] text-[#1d4ed8]'
                              : 'bg-[#e2e8f0] text-[#475569]'
                          }`}
                        >
                          {formatPctVN(inspectedPct)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Responsive Bar Chart — Fits 100% inside card frame on both 10-day and Full-Month views */}
              <div className="w-full pb-1 sm:pb-1.5">
                <div className="w-full pt-5 sm:pt-7 pb-6 sm:pb-7 pl-9 sm:pl-12 pr-0.5 sm:pr-1.5">
                  <div
                    className={`relative w-full ${
                      showFullMonth ? 'h-[155px] sm:h-[200px]' : 'h-[150px] sm:h-[215px]'
                    }`}
                  >
                    {/* Y-axis horizontal gridlines */}
                    {[1, 0.75, 0.5, 0.25, 0].map((ratio) => {
                      const yVal = chartMaxY * ratio;
                      const bottomPct = ratio * 100;
                      return (
                        <div
                          key={ratio}
                          className="absolute left-0 right-0 border-b border-[#f1f5f9] pointer-events-none"
                          style={{ bottom: `${bottomPct}%` }}
                        >
                          <span className="absolute -left-9 sm:-left-12 -top-2 w-8 sm:w-10 text-right text-[9.5px] sm:text-[11px] md:text-[12px] font-medium text-[#64748b] tabular-nums">
                            {ratio === 0 ? '0' : formatShortVND(yVal)}
                          </span>
                        </div>
                      );
                    })}

                    {/* Bars — uses div[role="button"] + absolute bottom-0 bars so iOS Safari never collapses bar heights */}
                    <div
                      className={`absolute inset-0 z-10 flex items-stretch ${
                        showFullMonth
                          ? 'gap-[2px] sm:gap-[3px] md:gap-1'
                          : 'justify-around gap-1 sm:gap-2.5'
                      }`}
                    >
                      {chartDailyRows.map((row, rowIdx) => {
                        const rawBarPct =
                          chartMaxY > 0 ? (Math.max(0, row.sales) / chartMaxY) * 100 : 0;
                        const barHeightPct =
                          row.sales > 0 ? Math.min(100, Math.max(3, rawBarPct)) : 0;
                        const targetPct =
                          row.dailyTarget && chartMaxY > 0
                            ? Math.min(100, (row.dailyTarget / chartMaxY) * 100)
                            : 0;
                        const isToday = row.isoDate === effectiveTodayIso;
                        const isInspected =
                          showFullMonth && inspectedChartDay?.isoDate === row.isoDate;
                        const shortDayLabel = row.label.split('-')[0] || row.label;
                        const numericDay = Number(shortDayLabel) || rowIdx + 1;
                        const isLastDay = rowIdx === chartDailyRows.length - 1;
                        const showMobileMonthTick =
                          numericDay === 1 || numericDay % 5 === 0 || isLastDay;

                        return (
                          <div
                            key={row.label}
                            role="button"
                            tabIndex={0}
                            onMouseEnter={() => {
                              if (showFullMonth) setActiveChartDayIso(row.isoDate);
                            }}
                            onFocus={() => {
                              if (showFullMonth) setActiveChartDayIso(row.isoDate);
                            }}
                            onClick={() => {
                              if (showFullMonth) setActiveChartDayIso(row.isoDate);
                            }}
                            onKeyDown={(e) => {
                              if (showFullMonth && (e.key === 'Enter' || e.key === ' ')) {
                                e.preventDefault();
                                setActiveChartDayIso(row.isoDate);
                              }
                            }}
                            aria-label={`Ngày ${row.label}: Doanh số ${formatVND(row.sales)}${
                              row.dailyTarget ? `, Target ${formatVND(row.dailyTarget)}` : ''
                            }`}
                            className={`flex-1 min-w-0 h-full relative group cursor-pointer focus:outline-none rounded-t-[4px] transition-colors ${
                              isInspected
                                ? 'bg-[#eff6ff]/90'
                                : showFullMonth
                                ? 'hover:bg-[#f8fafc]'
                                : ''
                            }`}
                          >
                            {/* Dashed crimson daily target line for today & upcoming days */}
                            {row.dailyTarget && row.dailyTarget > 0 && (
                              <div
                                className={`absolute border-dashed border-[#b91c1c] z-20 pointer-events-none ${
                                  showFullMonth
                                    ? 'left-0 right-0 border-t-[1.5px] sm:border-t-2 opacity-85'
                                    : 'left-0.5 right-0.5 sm:left-1 sm:right-1 border-t-2'
                                }`}
                                style={{ bottom: `${targetPct}%` }}
                                title={`Target ngày ${row.label}: ${formatVND(row.dailyTarget)}`}
                              />
                            )}

                            {/* Actual bar + value label */}
                            {row.sales > 0 && (
                              <>
                                {!showFullMonth && (
                                  <span
                                    className="absolute left-1/2 -translate-x-1/2 z-10 text-[8.5px] sm:text-[10.5px] md:text-[12px] font-bold text-[#2563eb] tabular-nums whitespace-nowrap pointer-events-none leading-none"
                                    style={{ bottom: `calc(${barHeightPct}% + 4px)` }}
                                  >
                                    {formatShortVND(row.sales).replace('tr', '')}
                                    <span className="hidden sm:inline">
                                      {formatShortVND(row.sales).includes('tr') ? 'tr' : ''}
                                    </span>
                                  </span>
                                )}
                                <div
                                  className={`absolute bottom-0 left-1/2 -translate-x-1/2 w-full transition-all ${
                                    showFullMonth
                                      ? 'max-w-[18px] rounded-t-[2px] sm:rounded-t-[3px]'
                                      : 'max-w-[24px] sm:max-w-[38px] rounded-t-[4px] sm:rounded-t-[5px]'
                                  } ${
                                    isInspected
                                      ? 'bg-[#2563eb] ring-1 ring-[#1d4ed8]/40'
                                      : isToday
                                      ? 'bg-[#3b5bdb] group-hover:bg-[#2563eb]'
                                      : 'bg-[#2563eb] group-hover:bg-[#1d4ed8]'
                                  }`}
                                  style={{ height: `${barHeightPct}%` }}
                                  title={`${row.label}: ${formatVND(row.sales)}`}
                                />
                              </>
                            )}

                            {showFullMonth ? (
                              <span
                                className={`absolute left-1/2 -translate-x-1/2 -bottom-5 sm:-bottom-6 tabular-nums whitespace-nowrap leading-none ${
                                  isInspected || isToday
                                    ? 'font-extrabold text-[#2563eb]'
                                    : 'font-medium text-[#64748b]'
                                } text-[9px] sm:text-[9.5px] md:text-[10px] ${
                                  showMobileMonthTick ? 'inline' : 'hidden md:inline'
                                }`}
                              >
                                {numericDay}
                              </span>
                            ) : (
                              <span
                                className={`absolute left-1/2 -translate-x-1/2 -bottom-5 sm:-bottom-6 text-[9.5px] sm:text-[11px] md:text-[12.5px] tabular-nums whitespace-nowrap ${
                                  isToday
                                    ? 'font-bold text-[#2563eb]'
                                    : 'font-medium text-[#64748b]'
                                }`}
                              >
                                <span className="sm:hidden">{shortDayLabel}</span>
                                <span className="hidden sm:inline">{row.label}</span>
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {showFullMonth && (
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] sm:text-[11px] text-[#64748b]">
                    <div className="flex items-center gap-3">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-[2px] bg-[#2563eb]" />
                        Doanh số
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-3 border-t-2 border-dashed border-[#b91c1c]" />
                        Target ngày
                      </span>
                    </div>
                    <span className="text-[#94a3b8]">Chạm cột để xem chi tiết từng ngày</span>
                  </div>
                )}
              </div>

              {/* Detail Daily Data Table (fits mobile width cleanly without horizontal scroll) */}
              <div className="mt-3 sm:mt-5 pt-3 sm:pt-4 border-t border-[#eef2f6]">
                <div className="flex items-center justify-between gap-2 mb-2 sm:mb-3">
                  <span className="text-[10.5px] sm:text-[11px] md:text-[13px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    Chi tiết ngày ({chartDailyRows.length}n)
                  </span>
                  <span className="text-[11.5px] sm:text-[12.5px] md:text-[14.5px] font-extrabold text-[#2563eb] tabular-nums">
                    Tổng: {formatVND(chartTotalSales)}
                  </span>
                </div>

                <div
                  className={`overflow-x-auto ${
                    showFullMonth ? 'max-h-[260px] sm:max-h-[380px] overflow-y-auto' : ''
                  }`}
                >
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
                        const isToday = row.isoDate === effectiveTodayIso;
                        return (
                          <tr
                            key={row.label}
                            className={isToday ? 'bg-[#eff6ff]/50' : 'hover:bg-[#f8fafc]'}
                          >
                            <td className="py-1.5 sm:py-2.5 pr-1.5 sm:pr-3 font-semibold text-[#334155] tabular-nums whitespace-nowrap">
                              {row.label}
                              {isToday && (
                                <span className="ml-1 text-[9.5px] sm:text-[10.5px] md:text-[12px] font-bold uppercase text-[#2563eb]">
                                  (Nay)
                                </span>
                              )}
                            </td>
                            <td className="py-1.5 sm:py-2.5 px-1.5 sm:px-3 text-right font-bold text-[#2563eb] tabular-nums whitespace-nowrap">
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
                                  ? 'text-[#2563eb]'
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

          {/* Section 4: Chỉ tiêu Doanh số theo Tuần (inside Target on mobile, Overview on desktop) */}
          <section
            className={`bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5 ${
              mobileOverviewPanel === 'target' ? 'block' : 'hidden md:block'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 sm:mb-4">
              <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                Chỉ tiêu Doanh số theo Tuần
              </h2>
              {isAdmin && onSaveReportUpdates && (
                <button
                  type="button"
                  onClick={() => setTargetConfigOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] hover:bg-[#eff6ff] hover:border-[#bfdbfe] px-2.5 py-1 text-[11px] sm:text-[12px] font-bold text-[#2563eb] transition-colors cursor-pointer"
                >
                  <Pencil className="w-3 h-3 shrink-0" />
                  <span>Sửa Target &amp; Ngày tuần</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-2.5">
              {weeklyCards.map((wk) => {
                const pct = wk.target > 0 ? (wk.actual / wk.target) * 100 : 0;
                const isExceeded = wk.missing < 0;
                return (
                  <div
                    key={`${wk.id}-${wk.label}`}
                    className="rounded-xl bg-[#f4f7fc] border border-[#e6edf7] p-2.5 sm:p-3 lg:p-3.5"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <div className="min-w-0">
                        <span className="text-[10.5px] sm:text-[12px] md:text-[14px] xl:text-[16px] font-extrabold uppercase tracking-[0.04em] text-[#0f172a]">
                          {wk.label}
                        </span>
                        <span className="ml-1.5 text-[9.5px] sm:text-[11px] xl:text-[13px] font-semibold text-[#64748b] tabular-nums">
                          ({wk.rangeLabel})
                        </span>
                      </div>
                      <span
                        className={`inline-flex items-center rounded-full px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11.5px] md:text-[12px] font-bold tabular-nums shrink-0 ${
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

                    <div className="mt-1 sm:mt-1.5 text-[16px] sm:text-[19px] md:text-[22px] xl:text-[24px] font-extrabold text-[#2563eb] tabular-nums leading-tight">
                      {wk.actual > 0 ? formatShortVND(wk.actual) : '0'}
                    </div>
                    <div className="mt-0.5 text-[10.5px] sm:text-[12px] md:text-[12.5px] text-[#64748b] tabular-nums">
                      Target: {formatShortVND(wk.target)}
                    </div>

                    <div className="mt-1.5 sm:mt-2 h-1.5 w-full rounded-full bg-[#dce4f0] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#2563eb]"
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>

                    <div className="mt-1.5 sm:mt-2 pt-1.5 sm:pt-2 border-t border-[#e2e8f0] space-y-0.5 text-[10.5px] sm:text-[12px] md:text-[12.5px] tabular-nums">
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

          {/* Section 5: Tổng giá trị hàng đặt (compact table on mobile under Đặt hàng, 5-col cards on desktop) */}
          <section
            className={`bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3.5 ${
              mobileOverviewPanel === 'orders' ? 'block' : 'hidden md:block'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-2 sm:mb-3">
              <div className="min-w-0">
                <h2 className="text-[13.5px] sm:text-[14.5px] md:text-[16px] font-bold text-[#0f172a] leading-tight">
                  Tổng giá trị hàng đặt
                  <span className="hidden sm:inline"> (Tất cả đơn chưa trả)</span>
                </h2>
              </div>

              <div className="rounded-lg sm:rounded-xl bg-[#f1f5fb] border border-[#dce5f4] px-2.5 py-1.5 sm:px-3.5 sm:py-2 text-right shrink-0">
                <p className="text-[10px] sm:text-[11px] md:text-[12px] font-semibold text-[#64748b]">Tổng cửa hàng</p>
                <p className="text-[14px] sm:text-[17px] md:text-[20px] xl:text-[22px] font-extrabold text-[#2563eb] tabular-nums leading-tight">
                  {formatVND(pendingOrdersSummary.totalPending)}
                </p>
              </div>
            </div>

            {/* Mobile Compact Pending Orders Table (< md) */}
            <div className="md:hidden overflow-hidden rounded-lg border border-[#e6edf7]">
              <table className="w-full border-collapse text-left tabular-nums">
                <thead>
                  <tr className="bg-[#f4f7fc] border-b border-[#e6edf7] text-[9.5px] font-bold uppercase text-[#64748b]">
                    <th className="py-1.5 pl-2.5 pr-1">Nhân viên</th>
                    <th className="py-1.5 px-1.5 text-right">Giá trị đặt</th>
                    <th className="py-1.5 pl-1.5 pr-2.5 text-right">Tỷ trọng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef2f6] text-[11.5px]">
                  {pendingOrdersSummary.byStaff.map((item) => (
                    <tr key={item.name} className="bg-white">
                      <td className="py-1.5 pl-2.5 pr-1 max-w-[140px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: item.dotColor }}
                          />
                          <span className="font-bold text-[#0f172a] truncate">{item.name}</span>
                        </div>
                      </td>
                      <td className="py-1.5 px-1.5 text-right font-extrabold text-[#2563eb] whitespace-nowrap">
                        {formatVND(item.value)}
                      </td>
                      <td className="py-1.5 pl-1.5 pr-2.5 text-right font-bold text-[#475569] whitespace-nowrap">
                        {formatPctVN(item.pct)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-2.5">
              {pendingOrdersSummary.byStaff.map((item) => (
                <div
                  key={item.name}
                  className="rounded-xl border border-[#e8eef6] bg-[#fcfdff] px-3 py-2.5"
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: item.dotColor }}
                    />
                    <span className="text-[12px] sm:text-[13px] md:text-[13.5px] font-bold text-[#0f172a] truncate">
                      {item.name}
                    </span>
                  </div>
                  <div className="mt-1 sm:mt-1.5 text-[14.5px] sm:text-[16.5px] md:text-[18px] xl:text-[19.5px] font-extrabold text-[#2563eb] tabular-nums">
                    {formatVND(item.value)}
                  </div>
                  <div className="mt-1 sm:mt-1.5 pt-1 sm:pt-1.5 border-t border-[#f1f5f9] flex items-center justify-between text-[11px] sm:text-[12px] md:text-[12.5px]">
                    <span className="text-[#64748b]">Tỷ trọng</span>
                    <span className="font-bold text-[#0f172a] tabular-nums">
                      {formatPctVN(item.pct)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </section>
          {/* Section 6: Tổng hợp Doanh số, AOV & IPT Cá nhân (under Chỉ số&Doanh số on mobile, Overview on desktop) */}
          <section
            className={`bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden ${
              mobileOverviewPanel === 'metrics_sales' ? 'block' : 'hidden md:block'
            }`}
          >
            <div className="px-3 sm:px-4 py-2 sm:py-2.5 border-b border-[#eef2f6] flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] sm:text-[14.5px] md:text-[16px] font-bold text-[#0f172a]">
                Tổng hợp Doanh số, AOV &amp; IPT Cá nhân
              </h2>
              <span className="hidden sm:inline-flex items-center gap-1 text-[11px] md:text-[12px] font-semibold text-[#64748b]">
                <Cloud className="w-3.5 h-3.5 text-[#2563eb]" />
                <span>Tự tính từ Dữ liệu tổng &amp; lưu đám mây</span>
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
                        <strong className="font-bold text-[#2563eb]">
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
                        <strong className="font-semibold text-[#2563eb]">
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
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11.5px] xl:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-2 pl-4 pr-3">Nhân viên</th>
                    <th className="py-2 px-3 text-right">Target tháng</th>
                    <th className="py-2 px-3 text-right">Thực đạt</th>
                    <th className="py-2 px-3 text-right">Target ngày</th>
                    <th className="py-2 px-3 text-right">AOV</th>
                    <th className="py-2 px-3 text-right">IPT</th>
                    <th className="py-2 px-3 text-right">Đạt (%)</th>
                    <th className="py-2 pl-3 pr-4 text-right">Dự kiến cuối tháng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef2f6] text-[13px] xl:text-[13.5px] tabular-nums">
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
                        <td className="py-2 pl-4 pr-3 font-bold text-[#0f172a]">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: staff.dotColor }}
                            />
                            <span>{staff.name}</span>
                          </div>
                        </td>
                        <td className="py-2 px-3 text-right text-[#64748b]">
                          {formatVND(targetForStaff)}
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-[#2563eb]">
                          {formatVND(staff.monthActual)}
                        </td>
                        <td className="py-2 px-3 text-right font-semibold text-[#0f172a]">
                          {formatShortVND(staff.todayTarget)}
                        </td>
                        <td className="py-2 px-3 text-right font-semibold text-[#2563eb]">
                          {formatShortVND(staff.aovCurrent)}
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-[#9333ea]">
                          {formatDecimalVN(staff.iptCurrent)} món/bill
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-[#9333ea]">
                          {formatPctVN(pct)}
                        </td>
                        <td className="py-2 pl-3 pr-4 text-right">
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[12px] xl:text-[12.5px] font-bold ${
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
          </section>

          {/* Section 7: Chỉ số AOV & IPT (Hiện tại & Theo tuần) (under Chỉ số&Doanh số on mobile, Overview on desktop) */}
          <section
            className={`bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-5 ${
              mobileOverviewPanel === 'metrics_sales' ? 'block' : 'hidden md:block'
            }`}
          >
            <h2 className="text-[13px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a] mb-2 sm:mb-4">
              Chỉ số AOV &amp; IPT (Hiện tại &amp; Theo tuần)
            </h2>

            {/* Mobile Compact Comparison Table (< md) */}
            <div className="md:hidden overflow-hidden rounded-lg border border-[#e6edf7]">
              <table className="w-full border-collapse text-left tabular-nums">
                <thead>
                  <tr className="bg-[#f4f7fc] border-b border-[#e6edf7] text-[10px] font-bold uppercase text-[#64748b]">
                    <th className="py-1.5 pl-2.5 pr-1">Nhân viên</th>
                    <th className="py-1.5 px-1.5 text-right whitespace-nowrap">AOV nay / tuần</th>
                    <th className="py-1.5 pl-1.5 pr-2.5 text-right whitespace-nowrap">IPT nay / tuần</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef2f6] text-[11.5px]">
                  {reportData.staff.map((staff) => (
                    <tr key={staff.name} className="bg-white">
                      <td className="py-1.5 pl-2.5 pr-1 font-bold text-[#0f172a] leading-snug break-words">
                        {staff.name}
                      </td>
                      <td className="py-1.5 px-1.5 text-right whitespace-nowrap">
                        <span className="font-extrabold text-[#2563eb]">
                          {formatShortVND(staff.aovCurrent)}
                        </span>
                        <span className="text-[#94a3b8] mx-0.5">/</span>
                        <span className="font-semibold text-[#475569]">
                          {formatShortVND(staff.aovWeek)}
                        </span>
                      </td>
                      <td className="py-1.5 pl-1.5 pr-2.5 text-right whitespace-nowrap">
                        <span className="font-extrabold text-[#9333ea]">
                          {formatDecimalVN(staff.iptCurrent)}
                        </span>
                        <span className="text-[#94a3b8] mx-0.5">/</span>
                        <span className="font-semibold text-[#475569]">
                          {formatDecimalVN(staff.iptWeek)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Desktop Full 5-Column AOV & IPT Cards (>= md) */}
            <div className="hidden md:grid md:grid-cols-3 lg:grid-cols-5 gap-3">
              {reportData.staff.map((staff) => (
                <div
                  key={staff.name}
                  className="rounded-xl bg-[#f4f7fc] border border-[#e6edf7] p-4"
                >
                  <h3 className="text-[13px] md:text-[15px] font-bold text-[#0f172a] mb-3 truncate">
                    {staff.name}
                  </h3>

                  <div className="space-y-1.5 text-[12px] md:text-[14px] tabular-nums">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[#64748b]">AOV nay:</span>
                      <span className="font-extrabold text-[#2563eb]">
                        {formatShortVND(staff.aovCurrent)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[#64748b]">AOV tuần:</span>
                      <span className="font-bold text-[#0f172a]">
                        {formatShortVND(staff.aovWeek)}
                      </span>
                    </div>
                    <div className="pt-1.5 mt-1.5 border-t border-[#e2e8f0]/80 flex items-center justify-between gap-1">
                      <span className="text-[#64748b]">IPT nay:</span>
                      <span className="font-extrabold text-[#9333ea]">
                        {formatDecimalVN(staff.iptCurrent)}
                        <span> món/bill</span>
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[#64748b]">IPT tuần:</span>
                      <span className="font-bold text-[#0f172a]">
                        {formatDecimalVN(staff.iptWeek)}
                        <span> món/bill</span>
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 8: Doanh số theo Tuần (under Chỉ số&Doanh số on mobile, Overview on desktop) */}
          <section
            className={`bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden ${
              mobileOverviewPanel === 'metrics_sales' ? 'block' : 'hidden md:block'
            }`}
          >
            <div className="px-3 sm:px-5 py-2.5 sm:py-4 border-b border-[#eef2f6] flex flex-col lg:flex-row lg:items-center justify-between gap-2 sm:gap-3">
              <div>
                <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                  Doanh số theo Tuần
                </h2>
                {activeSalesWeek && (
                  <p className="text-[11px] sm:text-[12px] md:text-[13.5px] text-[#64748b] mt-0.5 tabular-nums">
                    <strong className="text-[#2563eb]">{activeSalesWeek.label}</strong> ({activeSalesWeek.rangeLabel}) · Tổng:{' '}
                    <strong className="text-[#2563eb]">{formatShortVND(activeWeekRows.grandTotal)}</strong>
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
                          ? 'bg-[#2563eb] text-white shadow-xs'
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
                        total > 0 ? 'bg-[#fde8e8] text-[#2563eb]' : 'bg-[#f1f5f9] text-[#64748b]'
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
                              val > 0 ? 'text-[#0f172a]' : val < 0 ? 'text-[#be123c]' : 'text-[#94a3b8]'
                            }`}
                          >
                            {val > 0
                              ? formatShortVND(val).replace('tr', 't')
                              : val < 0
                              ? `-${formatShortVND(Math.abs(val)).replace('tr', 't')}`
                              : '—'}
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
                  <span className="rounded-md bg-[#2563eb] px-2 py-0.5 text-[11.5px] font-extrabold text-white">
                    {activeWeekRows.grandTotal !== 0
                      ? activeWeekRows.grandTotal > 0
                        ? formatShortVND(activeWeekRows.grandTotal)
                        : `-${formatShortVND(Math.abs(activeWeekRows.grandTotal))}`
                      : '0'}
                  </span>
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {activeWeekRows.dayTotals.map((daySum, idx) => {
                    const slot = activeSalesWeek?.days[idx];
                    const dayNum = slot?.date?.split('-')[0] || '';
                    return (
                      <div key={idx} className="rounded-md bg-[#eff6ff] px-0.5 py-1 text-center">
                        <div className="text-[9px] font-semibold text-[#64748b] leading-none">{dayNum}</div>
                        <div className="mt-0.5 text-[9.5px] font-extrabold text-[#2563eb] leading-none truncate">
                          {daySum > 0
                            ? formatShortVND(daySum).replace('tr', 't')
                            : daySum < 0
                            ? `-${formatShortVND(Math.abs(daySum)).replace('tr', 't')}`
                            : '—'}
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
                          <div className={isTodayCol ? 'text-[#2563eb]' : ''}>{d.dayName}</div>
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
                            ) : val < 0 ? (
                              <div className="rounded-lg bg-[#fff1f2] border border-[#fecdd3] px-3 py-1.5 font-bold text-[#be123c]">
                                -{formatShortVND(Math.abs(val))}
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
                              ? 'bg-[#fde8e8] text-[#2563eb]'
                              : total < 0
                              ? 'bg-[#fff1f2] text-[#be123c]'
                              : 'bg-[#f1f5f9] text-[#64748b]'
                          }`}
                        >
                          {total > 0
                            ? formatShortVND(total)
                            : total < 0
                            ? `-${formatShortVND(Math.abs(total))}`
                            : '0'}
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
                          <div className="rounded-lg bg-[#eff6ff] px-3 py-1.5 font-extrabold text-[#2563eb]">
                            {formatShortVND(daySum)}
                          </div>
                        ) : daySum < 0 ? (
                          <div className="rounded-lg bg-[#fff1f2] px-3 py-1.5 font-extrabold text-[#be123c]">
                            -{formatShortVND(Math.abs(daySum))}
                          </div>
                        ) : (
                          <span className="text-[#94a3b8] px-3">—</span>
                        )}
                      </td>
                    ))}
                    <td className="py-2.5 pl-1.5 pr-5 text-right tabular-nums">
                      <div className="rounded-lg bg-[#2563eb] px-3 py-1.5 font-extrabold text-white">
                        {activeWeekRows.grandTotal > 0
                          ? formatShortVND(activeWeekRows.grandTotal)
                          : activeWeekRows.grandTotal < 0
                          ? `-${formatShortVND(Math.abs(activeWeekRows.grandTotal))}`
                          : '0'}
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ==================== TAB 2: NHÓM HÀNG ==================== */}
      {activeSubTab === 'staff_groups' && (
        <>
          {/* Mobile Quick Sub-View Switcher (< md) — eliminates endless vertical scrolling */}
          <div className="md:hidden sticky top-1 z-20 rounded-xl border border-[#e2e8f0] bg-white/95 backdrop-blur-xs p-1 shadow-[0_2px_8px_rgba(15,23,42,0.06)]">
            <div
              role="tablist"
              aria-label="Chuyển nhanh mục Nhóm hàng"
              className="grid grid-cols-3 gap-1"
            >
              {(
                [
                  { id: 'groups', label: 'Nhóm hàng' },
                  { id: 'top3m', label: 'Bán chạy' },
                  { id: 'slow', label: 'Bán chậm' },
                ] as const
              ).map((item) => {
                const active = mobileStaffGroupPanel === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setMobileStaffGroupPanel(item.id)}
                    className={`h-8 rounded-lg px-1.5 text-[11px] font-bold transition-all cursor-pointer whitespace-nowrap truncate ${
                      active
                        ? 'bg-[#2563eb] text-white shadow-xs'
                        : 'text-[#475569] active:bg-[#f1f5f9]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section 3: Product Groups Horizontal Bars + Top 3M Best Sellers */}
          <section
            className={`grid-cols-1 xl:grid-cols-2 gap-2.5 sm:gap-4 ${
              mobileStaffGroupPanel === 'groups' || mobileStaffGroupPanel === 'top3m'
                ? 'grid'
                : 'hidden md:grid'
            }`}
          >
            {/* Left: Nhóm hàng bán đến ngày hiện tại */}
            <div
              className={`bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5 ${
                mobileStaffGroupPanel === 'groups' ? 'block' : 'hidden md:block'
              }`}
            >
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
            {(() => {
              const visibleTopSkus3M = reportData.topSkus3M.filter((sku) => !isExcludedTop3mItem(sku.code));
              const visibleTopGroups3M = reportData.topGroups3M.filter((grp) => !isExcludedTop3mItem(grp.code));
              const hasLegacyMoneyOnly =
                visibleTopSkus3M.some((s) => !s.revenue && s.count >= 100000) ||
                visibleTopGroups3M.some((g) => !g.revenue && g.count >= 100000);
              const totalTopSkuCount = hasLegacyMoneyOnly
                ? 0
                : visibleTopSkus3M.reduce((sum, s) => sum + (s.count || 0), 0);
              const totalTopGroupCount = hasLegacyMoneyOnly
                ? 0
                : visibleTopGroups3M.reduce((sum, g) => sum + (g.count || 0), 0);

              return (
                <div
                  className={`bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5 ${
                    mobileStaffGroupPanel === 'top3m' ? 'block' : 'hidden md:block'
                  }`}
                >
                  <div className="mb-2.5 sm:mb-4">
                    <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                      Bán chạy 3 tháng ({visibleTopSkus3M.length} mã · {visibleTopGroups3M.length} nhóm)
                    </h2>
                  </div>

                  {/* Mobile 2-tab switcher inside Bán chạy 3 tháng so Top mã & Top nhóm don't stack endlessly */}
                  <div className="sm:hidden grid grid-cols-2 gap-1 rounded-xl bg-[#f1f5f9] p-1 mb-2.5">
                    <button
                      type="button"
                      onClick={() => setMobileTop3mTab('skus')}
                      className={`h-8 rounded-lg text-[11.5px] font-bold transition-all cursor-pointer tabular-nums ${
                        mobileTop3mTab === 'skus'
                          ? 'bg-white text-[#2563eb] shadow-xs'
                          : 'text-[#64748b]'
                      }`}
                    >
                      Top mã ({visibleTopSkus3M.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setMobileTop3mTab('groups')}
                      className={`h-8 rounded-lg text-[11.5px] font-bold transition-all cursor-pointer tabular-nums ${
                        mobileTop3mTab === 'groups'
                          ? 'bg-white text-[#9333ea] shadow-xs'
                          : 'text-[#64748b]'
                      }`}
                    >
                      Top nhóm ({visibleTopGroups3M.length})
                    </button>
                  </div>

                  {hasLegacyMoneyOnly && (
                    <div className="mb-3 rounded-lg border border-[#fde68a] bg-[#fffbeb] px-2.5 py-2 text-[11px] sm:text-[12px] text-[#92400e]">
                      Dữ liệu cũ đang lưu theo tiền (VNĐ). Vui lòng tải lại file <strong>Dữ liệu bán chạy</strong> để hiển thị đủ <strong>số món bán được</strong>, 10+ mã và 7+ nhóm (Nhóm hàng - Loại vàng - Màu).
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                    {/* Top SKUs */}
                    <div className={mobileTop3mTab === 'skus' ? 'block' : 'hidden sm:block'}>
                      <div className="flex items-center justify-between gap-1 mb-1.5 sm:mb-2">
                        <p className="text-[10px] sm:text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                          Top mã ({visibleTopSkus3M.length})
                        </p>
                        {totalTopSkuCount > 0 && (
                          <span className="text-[10px] sm:text-[11px] font-bold text-[#2563eb] tabular-nums">
                            {totalTopSkuCount.toLocaleString('vi-VN')} món
                          </span>
                        )}
                      </div>
                      <div className="space-y-1 sm:space-y-1.5">
                        {visibleTopSkus3M.map((sku, idx) => {
                          const isLegacyMoney = !sku.revenue && sku.count >= 100000;
                          return (
                            <div
                              key={sku.code}
                              className="flex items-center justify-between gap-2 rounded-lg bg-[#f4f7fc] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-[12px] md:text-[13.5px]"
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[10px] font-bold text-[#94a3b8] tabular-nums w-4 shrink-0">
                                  {idx + 1}.
                                </span>
                                <span className="font-bold text-[#0f172a] font-mono-code text-[10.5px] sm:text-[11.5px] md:text-[13px] truncate">
                                  {sku.code}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0 tabular-nums text-right">
                                {isLegacyMoney ? (
                                  <span className="font-extrabold text-[#2563eb]">
                                    {sku.count.toLocaleString('vi-VN')} đ
                                  </span>
                                ) : (
                                  <>
                                    <span className="font-extrabold text-[#2563eb]">
                                      {sku.count.toLocaleString('vi-VN')} món
                                    </span>
                                    {sku.revenue && sku.revenue > 0 ? (
                                      <span
                                        className="text-[10px] sm:text-[11px] font-semibold text-[#64748b]"
                                        title={formatVND(sku.revenue)}
                                      >
                                        · {formatShortVND(sku.revenue)}
                                      </span>
                                    ) : null}
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Top Product Groups */}
                    <div className={mobileTop3mTab === 'groups' ? 'block' : 'hidden sm:block'}>
                      <div className="flex items-center justify-between gap-1 mb-1.5 sm:mb-2">
                        <p className="text-[10px] sm:text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                          Top nhóm ({visibleTopGroups3M.length})
                        </p>
                        {totalTopGroupCount > 0 && (
                          <span className="text-[10px] sm:text-[11px] font-bold text-[#9333ea] tabular-nums">
                            {totalTopGroupCount.toLocaleString('vi-VN')} món
                          </span>
                        )}
                      </div>
                      <div className="space-y-1 sm:space-y-1.5">
                        {visibleTopGroups3M.map((grp, idx) => {
                          const isLegacyMoney = !grp.revenue && grp.count >= 100000;
                          return (
                            <div
                              key={grp.code}
                              className="flex items-center justify-between gap-2 rounded-lg bg-[#f4f7fc] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-[12px] md:text-[13.5px]"
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[10px] font-bold text-[#94a3b8] tabular-nums w-4 shrink-0">
                                  {idx + 1}.
                                </span>
                                <span className="font-bold text-[#0f172a] text-[10.5px] sm:text-[11.5px] md:text-[13px] truncate" title={grp.code}>
                                  {grp.code}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0 tabular-nums text-right">
                                {isLegacyMoney ? (
                                  <span className="font-extrabold text-[#9333ea]">
                                    {grp.count.toLocaleString('vi-VN')} đ
                                  </span>
                                ) : (
                                  <>
                                    <span className="font-extrabold text-[#9333ea]">
                                      {grp.count.toLocaleString('vi-VN')} món
                                    </span>
                                    {grp.revenue && grp.revenue > 0 ? (
                                      <span
                                        className="text-[10px] sm:text-[11px] font-semibold text-[#64748b]"
                                        title={formatVND(grp.revenue)}
                                      >
                                        · {formatShortVND(grp.revenue)}
                                      </span>
                                    ) : null}
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </section>

          {/* Section 3C: Sản phẩm Bán chậm & Tồn kho (Đối chiếu 3 tháng) */}
          <div className={mobileStaffGroupPanel === 'slow' ? 'block' : 'hidden md:block'}>
            <SlowMovingProductsCard data={reportData.slowMovingReport} />
          </div>

          {/* Mobile Period Toggle for Staff Product Groups (Nguyên tháng vs Tuần này) */}
          {mobileStaffGroupPanel === 'groups' && (
            <div className="md:hidden grid grid-cols-2 gap-1 rounded-xl bg-white border border-[#e2e8f0] p-1 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              <button
                type="button"
                onClick={() => setMobileGroupMatrixMode('month')}
                className={`h-8 rounded-lg text-[11.5px] font-bold transition-all cursor-pointer tabular-nums ${
                  mobileGroupMatrixMode === 'month'
                    ? 'bg-[#2563eb] text-white shadow-xs'
                    : 'text-[#475569]'
                }`}
              >
                Nguyên tháng ({monthGroupTotalsRow.grandTotal} món)
              </button>
              <button
                type="button"
                onClick={() => setMobileGroupMatrixMode('week')}
                className={`h-8 rounded-lg text-[11.5px] font-bold transition-all cursor-pointer tabular-nums ${
                  mobileGroupMatrixMode === 'week'
                    ? 'bg-[#2563eb] text-white shadow-xs'
                    : 'text-[#475569]'
                }`}
              >
                Theo tuần ({groupTotalsRow.grandTotal} món)
              </button>
            </div>
          )}

          {/* Section 4: Nhóm hàng bán theo Tuần (Zero-scroll pills on mobile, full 15-group matrix on desktop) */}
          <section
            className={`bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden ${
              mobileStaffGroupPanel === 'groups' && mobileGroupMatrixMode === 'week'
                ? 'block'
                : 'hidden md:block'
            }`}
          >
            <div className="px-3 sm:px-5 py-2.5 sm:py-4 border-b border-[#eef2f6] flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                Nhóm hàng bán theo Tuần
              </h2>
              <span className="md:hidden rounded-md bg-[#fde8e8] px-2 py-0.5 text-[11px] font-extrabold text-[#2563eb] tabular-nums">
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
                      <span className="rounded-md bg-[#fde8e8] px-2 py-0.5 text-[11px] font-extrabold text-[#2563eb]">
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
                            <strong className="font-extrabold text-[#2563eb]">{cnt}</strong>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Full Product-Group Matrix (>= md, fits 100% horizontally on desktop >= lg) */}
            <div className="hidden md:block overflow-x-auto lg:overflow-x-visible">
              <table className="w-full min-w-[820px] lg:min-w-0 lg:table-fixed text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#e2e8f0] text-[10px] xl:text-[11px] 2xl:text-[12px] font-bold uppercase tracking-[0.01em] text-[#64748b]">
                    <th className="py-2.5 pl-3 xl:pl-4 pr-1.5 w-[136px] xl:w-[160px] 2xl:w-[180px]">
                      Nhân viên
                    </th>
                    {reportData.productGroupColumns.map((col) => (
                      <th
                        key={col}
                        className="py-2.5 px-0.5 text-center truncate"
                        title={col}
                      >
                        {col}
                      </th>
                    ))}
                    <th className="py-2.5 pl-1 pr-3 xl:pr-4 text-center w-[62px] xl:w-[76px] 2xl:w-[92px] leading-tight">
                      Tổng món
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[11.5px] xl:text-[12.5px] 2xl:text-[13.5px] tabular-nums">
                  {reportData.staff.map((staff) => {
                    const rowTotal = reportData.productGroupColumns.reduce(
                      (s, col) => s + (staff.groupCountsWeek[col] || 0),
                      0
                    );
                    return (
                      <tr key={staff.name} className="hover:bg-[#f8fafc]/70">
                        <td
                          className="py-2.5 pl-3 xl:pl-4 pr-1.5 font-bold text-[#0f172a] truncate"
                          title={staff.name}
                        >
                          {staff.name}
                        </td>
                        {reportData.productGroupColumns.map((col) => {
                          const cnt = staff.groupCountsWeek[col] || 0;
                          return (
                            <td key={col} className="py-1.5 px-0.5 text-center">
                              {cnt > 0 ? (
                                <div className="mx-auto max-w-[38px] rounded-md bg-[#fde8e8] py-1 font-bold text-[#0f172a] leading-none">
                                  {cnt}
                                </div>
                              ) : (
                                <span className="text-[#64748b]">0</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="py-1.5 pl-1 pr-3 xl:pr-4 text-center">
                          <div className="rounded-md bg-[#fde8e8] px-1.5 py-1 font-extrabold text-[#2563eb] leading-none">
                            {rowTotal}
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {/* Summary Footer Row */}
                  <tr className="bg-[#f8fafc] border-t border-[#e2e8f0]">
                    <td
                      className="py-2.5 pl-3 xl:pl-4 pr-1.5 text-[10.5px] xl:text-[11.5px] 2xl:text-[12.5px] font-extrabold uppercase text-[#0f172a] leading-tight"
                      title="Tổng món theo nhóm hàng"
                    >
                      Tổng nhóm hàng
                    </td>
                    {reportData.productGroupColumns.map((col) => {
                      const cnt = groupTotalsRow.totals[col] || 0;
                      return (
                        <td key={col} className="py-2 px-0.5 text-center">
                          {cnt > 0 ? (
                            <div className="mx-auto max-w-[38px] rounded-md bg-[#fde8e8] py-1 font-extrabold text-[#0f172a] leading-none">
                              {cnt}
                            </div>
                          ) : (
                            <span className="text-[#94a3b8]">0</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="py-2 pl-1 pr-3 xl:pr-4 text-center">
                      <div className="rounded-md bg-[#fde8e8] px-1.5 py-1 font-extrabold text-[#2563eb] leading-none">
                        {groupTotalsRow.grandTotal}
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* Section 4B: Nhóm hàng bán từ đầu tháng đến nay (Nguyên tháng) */}
          <section
            className={`bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden ${
              mobileStaffGroupPanel === 'groups' && mobileGroupMatrixMode === 'month'
                ? 'block'
                : 'hidden md:block'
            }`}
          >
            <div className="px-3 sm:px-5 py-2.5 sm:py-4 border-b border-[#eef2f6] flex items-center justify-between gap-2">
              <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
                <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                  Nhóm hàng bán từ đầu tháng đến nay (Nguyên tháng)
                </h2>
                <span className="text-[11px] sm:text-[12px] font-semibold text-[#64748b] tabular-nums">
                  {formatMonthLabelVN(activeMonthId)}
                </span>
              </div>
              <span className="md:hidden rounded-md bg-[#e8effc] px-2 py-0.5 text-[11px] font-extrabold text-[#1e3a8a] tabular-nums shrink-0">
                Tổng: {monthGroupTotalsRow.grandTotal} món
              </span>
            </div>

            {/* Mobile Zero-Horizontal-Scroll Monthly Product Group Cards (< md) */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {reportData.staff.map((staff) => {
                const nonZeroCols = reportData.productGroupColumns
                  .map((col) => ({ col, cnt: staff.groupCountsToDate?.[col] || 0 }))
                  .filter((x) => x.cnt > 0);
                const rowTotal = nonZeroCols.reduce((s, x) => s + x.cnt, 0);
                return (
                  <div key={`month-${staff.name}`} className="p-2.5 space-y-1.5 tabular-nums">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-bold text-[#0f172a] truncate">{staff.name}</span>
                      <span className="rounded-md bg-[#e8effc] px-2 py-0.5 text-[11px] font-extrabold text-[#1e3a8a]">
                        {rowTotal} món
                      </span>
                    </div>
                    {nonZeroCols.length === 0 ? (
                      <p className="text-[11px] text-[#94a3b8]">Chưa có dữ liệu nhóm hàng trong tháng</p>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {nonZeroCols.map(({ col, cnt }) => (
                          <span
                            key={col}
                            className="inline-flex items-center gap-1 rounded-md bg-[#eff4ff] border border-[#dbeafe] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#334155]"
                          >
                            <span>{col}:</span>
                            <strong className="font-extrabold text-[#1e3a8a]">{cnt}</strong>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Full Monthly Product-Group Matrix (>= md, aligned column-for-column with Weekly matrix) */}
            <div className="hidden md:block overflow-x-auto lg:overflow-x-visible">
              <table className="w-full min-w-[820px] lg:min-w-0 lg:table-fixed text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#e2e8f0] text-[10px] xl:text-[11px] 2xl:text-[12px] font-bold uppercase tracking-[0.01em] text-[#64748b]">
                    <th className="py-2.5 pl-3 xl:pl-4 pr-1.5 w-[136px] xl:w-[160px] 2xl:w-[180px]">
                      Nhân viên
                    </th>
                    {reportData.productGroupColumns.map((col) => (
                      <th
                        key={col}
                        className="py-2.5 px-0.5 text-center truncate"
                        title={col}
                      >
                        {col}
                      </th>
                    ))}
                    <th className="py-2.5 pl-1 pr-3 xl:pr-4 text-center w-[62px] xl:w-[76px] 2xl:w-[92px] leading-tight">
                      Tổng món
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[11.5px] xl:text-[12.5px] 2xl:text-[13.5px] tabular-nums">
                  {reportData.staff.map((staff) => {
                    const rowTotal = reportData.productGroupColumns.reduce(
                      (s, col) => s + (staff.groupCountsToDate?.[col] || 0),
                      0
                    );
                    return (
                      <tr key={`month-${staff.name}`} className="hover:bg-[#f8fafc]/70">
                        <td
                          className="py-2.5 pl-3 xl:pl-4 pr-1.5 font-bold text-[#0f172a] truncate"
                          title={staff.name}
                        >
                          {staff.name}
                        </td>
                        {reportData.productGroupColumns.map((col) => {
                          const cnt = staff.groupCountsToDate?.[col] || 0;
                          return (
                            <td key={col} className="py-1.5 px-0.5 text-center">
                              {cnt > 0 ? (
                                <div className="mx-auto max-w-[38px] rounded-md bg-[#e8effc] py-1 font-bold text-[#0f172a] leading-none">
                                  {cnt}
                                </div>
                              ) : (
                                <span className="text-[#64748b]">0</span>
                              )}
                            </td>
                          );
                        })}
                        <td className="py-1.5 pl-1 pr-3 xl:pr-4 text-center">
                          <div className="rounded-md bg-[#e8effc] px-1.5 py-1 font-extrabold text-[#1e3a8a] leading-none">
                            {rowTotal}
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {/* Monthly Summary Footer Row */}
                  <tr className="bg-[#f8fafc] border-t border-[#e2e8f0]">
                    <td
                      className="py-2.5 pl-3 xl:pl-4 pr-1.5 text-[10.5px] xl:text-[11.5px] 2xl:text-[12.5px] font-extrabold uppercase text-[#0f172a] leading-tight"
                      title="Tổng món theo nhóm hàng nguyên tháng"
                    >
                      Tổng nhóm hàng
                    </td>
                    {reportData.productGroupColumns.map((col) => {
                      const cnt = monthGroupTotalsRow.totals[col] || 0;
                      return (
                        <td key={col} className="py-2 px-0.5 text-center">
                          {cnt > 0 ? (
                            <div className="mx-auto max-w-[38px] rounded-md bg-[#e8effc] py-1 font-extrabold text-[#0f172a] leading-none">
                              {cnt}
                            </div>
                          ) : (
                            <span className="text-[#94a3b8]">0</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="py-2 pl-1 pr-3 xl:pr-4 text-center">
                      <div className="rounded-md bg-[#e8effc] px-1.5 py-1 font-extrabold text-[#1e3a8a] leading-none">
                        {monthGroupTotalsRow.grandTotal}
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
          <div className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-5 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
            <div>
              <h2 className="text-[13px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                Theo dõi Target &amp; Chỉ tiêu KPI
              </h2>
              <p className="text-[11px] sm:text-[12px] md:text-[14px] text-[#64748b] mt-0.5">
                Target tháng:{' '}
                <strong className="text-[#2563eb] tabular-nums">
                  {formatVND(effectiveMonthTarget)}
                </strong>{' '}
                · BQ/NV:{' '}
                <strong className="text-[#2563eb] tabular-nums">
                  {formatVND(staffMonthlyTarget)}
                </strong>
              </p>
            </div>
            {isAdmin && onSaveReportUpdates && (
              <button
                type="button"
                onClick={() => setTargetConfigOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] px-2.5 sm:px-3 py-1 sm:py-1.5 text-[11.5px] sm:text-[12px] font-bold text-[#1d4ed8] transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>Sửa Target &amp; Tuần</span>
              </button>
            )}
          </div>

          {/* KPI Activity & Customer Care Checklist (Editable by Admin) */}
          {(reportData.kpiChecklist.length > 0 || isAdmin) && (
            <div className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
              <div className="px-3 md:px-6 py-2.5 md:py-4 border-b border-[#eef2f6] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[13.5px] sm:text-[15.5px] md:text-[19px] font-extrabold text-[#0f172a]">
                      Bảng Chỉ tiêu KPI Hoạt động &amp; CSKH
                    </h3>
                    <span className="inline-flex items-center rounded-md bg-[#eff6ff] border border-[#bfdbfe] px-2 py-0.5 text-[11px] sm:text-[12px] font-extrabold text-[#2563eb]">
                      {formatMonthLabelVN(activeMonthId)}
                    </span>
                  </div>
                </div>

                {/* Controls: Admin Edit/Save + Drive Recount + Legend */}
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-[10.5px] sm:text-[11.5px] md:text-[12.5px] font-bold">
                  {isAdmin && onSaveReportUpdates && !isEditingKpi && (
                    <>
                      <button
                        type="button"
                        onClick={() => setKpiTargetModalOpen(true)}
                        className="inline-flex items-center gap-1 rounded-md sm:rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] px-2.5 py-1 text-white shadow-xs transition-colors cursor-pointer"
                      >
                        <Target className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                        <span>Sửa Target KPI</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleStartEditKpi}
                        className="inline-flex items-center gap-1 rounded-md sm:rounded-lg bg-[#f59e0b] hover:bg-[#d97706] px-2.5 py-1 text-white shadow-xs transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                        <span>Sửa bảng KPI</span>
                      </button>
                    </>
                  )}

                  {isAdmin && isEditingKpi && (
                    <>
                      <button
                        type="button"
                        onClick={handleAddKpiRow}
                        className="inline-flex items-center gap-1 rounded-md sm:rounded-lg bg-[#eff6ff] hover:bg-[#dbeafe] border border-[#bfdbfe] px-2.5 py-1 text-[#1d4ed8] cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5 shrink-0" />
                        <span>Thêm dòng</span>
                      </button>
                      <button
                        type="button"
                        disabled={isSavingReport}
                        onClick={() => setIsEditingKpi(false)}
                        className="inline-flex items-center gap-1 rounded-md sm:rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] px-2.5 py-1 text-[#475569] cursor-pointer"
                      >
                        <span>Hủy</span>
                      </button>
                      <button
                        type="button"
                        disabled={isSavingReport}
                        onClick={() => void handleSaveKpiEdits()}
                        className="inline-flex items-center gap-1 rounded-md sm:rounded-lg bg-[#15803d] hover:bg-[#166534] disabled:opacity-60 px-2.5 py-1 text-white shadow-xs cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>{isSavingReport ? 'Đang lưu...' : 'Lưu KPI'}</span>
                      </button>
                    </>
                  )}

                  {!isEditingKpi && onRefreshDriveKpi && activeMonthId === getCurrentMonthIdVN() && (
                    <>
                      <span
                        title="Hệ thống tự động quét các thư mục Google Drive hàng ngày"
                        className="hidden sm:inline-flex items-center gap-1 rounded-md sm:rounded-lg bg-[#f0fdf4] border border-[#bbf7d0] px-2 py-0.5 sm:py-1 text-[#15803d]"
                      >
                        <span>Tự động quét hàng ngày</span>
                      </span>
                      <button
                        type="button"
                        onClick={onRefreshDriveKpi}
                        disabled={isSyncingDriveKpi}
                        title="Hệ thống đã tự động quét hàng ngày · Bấm để quét lại Google Drive ngay lập tức"
                        className="inline-flex items-center gap-1 rounded-md sm:rounded-lg bg-[#eff6ff] hover:bg-[#dbeafe] border border-[#bfdbfe] px-2 sm:px-2.5 py-0.5 sm:py-1 text-[#1d4ed8] transition-colors cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw
                          className={`w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0 ${
                            isSyncingDriveKpi ? 'animate-spin' : ''
                          }`}
                        />
                        <span>{isSyncingDriveKpi ? 'Đang quét Drive...' : 'Quét Drive'}</span>
                      </button>
                    </>
                  )}

                  {!isEditingKpi && (
                    <>
                      <span className="inline-flex items-center gap-1 rounded-md sm:rounded-lg bg-[#dcfce7] border border-[#22c55e] px-2 sm:px-2.5 py-0.5 sm:py-1 text-[#15803d]">
                        <CheckCircle2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#16a34a] shrink-0" />
                        <span>Đạt</span>
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md sm:rounded-lg bg-[#fde8e8] border border-[#fecdd3] px-2 sm:px-2.5 py-0.5 sm:py-1 text-[#9f1239]">
                        <span>Chưa đạt</span>
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Admin Inline Edit Mode Banner */}
              {isAdmin && isEditingKpi && (
                <div className="px-3 md:px-6 py-2 bg-[#fffbeb] border-b border-[#fde68a] text-[11.5px] sm:text-[12.5px] font-semibold text-[#92400e]">
                  Đang mở chế độ chỉnh sửa KPI (chỉ dành cho Admin). Chỉnh tên nội dung, định mức hoặc số lượng từng nhân viên, sau đó bấm <strong>Lưu KPI</strong>.
                </div>
              )}

              {/* Mobile View (< md) */}
              <div className="md:hidden">
                {isAdmin && isEditingKpi ? (
                  <div className="divide-y divide-[#eef2f6]">
                    {kpiDraftRows.map((row, rIdx) => {
                      const rowTotal = row.counts.reduce((s, n) => s + (Number(n) || 0), 0);
                      return (
                        <div key={row.id} className="p-2.5 space-y-2 bg-white">
                          <div className="flex items-start gap-1.5">
                            <div className="flex-1 space-y-1.5">
                              <input
                                type="text"
                                value={row.title}
                                placeholder="Tên nội dung KPI"
                                onChange={(e) =>
                                  setKpiDraftRows((prev) =>
                                    prev.map((item, i) =>
                                      i === rIdx ? { ...item, title: e.target.value } : item
                                    )
                                  )
                                }
                                className="w-full h-8 rounded-lg border border-[#cbd5e1] px-2 text-[12px] font-bold text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                              />
                              <input
                                type="text"
                                value={row.targetDesc}
                                placeholder="Chỉ tiêu định mức (VD: 20 đánh giá/nv)"
                                onChange={(e) =>
                                  setKpiDraftRows((prev) =>
                                    prev.map((item, i) =>
                                      i === rIdx ? { ...item, targetDesc: e.target.value } : item
                                    )
                                  )
                                }
                                className="w-full h-7 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] px-2 text-[11px] font-medium text-[#475569] focus:border-[#2563eb] focus:outline-none"
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setKpiDraftRows((prev) => prev.filter((_, i) => i !== rIdx))
                              }
                              aria-label="Xóa dòng KPI"
                              className="w-8 h-8 rounded-lg border border-[#fecdd3] bg-[#fff1f2] text-[#e11d48] inline-flex items-center justify-center shrink-0 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                            {reportData.kpiShortNames.map((shortName, cIdx) => (
                              <div key={`${shortName}-${cIdx}`} className="flex-1 min-w-[44px] text-center">
                                <div className="text-[12px] font-extrabold text-[#0f172a] truncate mb-1">
                                  {shortName}
                                </div>
                                <input
                                  type="number"
                                  min={0}
                                  inputMode="numeric"
                                  value={row.counts[cIdx] ?? 0}
                                  onChange={(e) => {
                                    const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                                    setKpiDraftRows((prev) =>
                                      prev.map((item, i) => {
                                        if (i !== rIdx) return item;
                                        const nextCounts = [...item.counts];
                                        nextCounts[cIdx] = val;
                                        return {
                                          ...item,
                                          counts: nextCounts,
                                          total: nextCounts.reduce((s, n) => s + n, 0),
                                        };
                                      })
                                    );
                                  }}
                                  className="w-full h-7 rounded-md border border-[#cbd5e1] text-center text-[11.5px] font-extrabold text-[#0f172a] tabular-nums focus:border-[#2563eb] focus:outline-none"
                                />
                              </div>
                            ))}
                            <div className="flex-1 min-w-[44px] text-center">
                              <div className="text-[12px] font-extrabold text-[#2563eb] mb-1">Tổng</div>
                              <div className="h-7 rounded-md bg-[#eff6ff] flex items-center justify-center text-[11.5px] font-extrabold text-[#2563eb] tabular-nums">
                                {rowTotal}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <>
                    {/* Single Sticky Staff Header Row */}
                    <div className="flex items-center gap-1 px-2 py-2.5 bg-[#f1f5f9] border-b border-[#cbd5e1] text-[13px] sm:text-[14px] font-black tracking-[0.01em] text-[#0f172a] text-center overflow-x-auto no-scrollbar">
                      {reportData.kpiShortNames.map((shortName, i) => (
                        <span key={`${shortName}-${i}`} className="flex-1 min-w-[42px] truncate leading-tight">
                          {shortName}
                        </span>
                      ))}
                      <span className="flex-1 min-w-[42px] text-[#1d4ed8] font-black leading-tight">Tổng</span>
                    </div>

                    <div className="divide-y divide-[#eef2f6]">
                      {reportData.kpiChecklist.map((rawRow) => {
                        const baseRow = normalizeKpiChecklistRow(rawRow);
                        const liveCounts = computeBonusKpiCountsForRowTitleInMonth(
                          baseRow.title,
                          bonusData,
                          reportData.kpiShortNames,
                          activeMonthId,
                          bonusMonthOverride,
                          baseRow.targetDesc
                        );

                        const row = liveCounts
                          ? {
                              ...baseRow,
                              counts: liveCounts,
                              total: liveCounts.reduce((s, n) => s + n, 0),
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

                            <div className="flex items-center gap-1 tabular-nums overflow-x-auto no-scrollbar">
                              {row.counts.map((cnt, idx) => {
                                const folderId = row.driveFolders[idx];
                                const shortName = reportData.kpiShortNames[idx] || `NV${idx + 1}`;
                                const isMet = targetPerStaff !== null && cnt >= targetPerStaff;
                                const cellClass = `flex-1 min-w-[42px] relative h-[26px] rounded-md px-0.5 flex items-center justify-center border text-[11.5px] font-extrabold leading-none tabular-nums ${
                                  isMet
                                    ? 'bg-[#dcfce7] border-[#22c55e] text-[#15803d]'
                                    : cnt > 0
                                    ? 'bg-[#fde8e8] border-[#fecdd3] text-[#0f172a]'
                                    : 'bg-[#f8fafc] border-[#f1f5f9] text-[#94a3b8] font-semibold'
                                }`;
                                const content = (
                                  <>
                                    {isMet && (
                                      <CheckCircle2 className="w-2.5 h-2.5 text-[#16a34a] absolute left-1 top-1/2 -translate-y-1/2" />
                                    )}
                                    <span className="w-full text-center tabular-nums">{cnt}</span>
                                    {folderId && (
                                      <FolderOpen className="w-2.5 h-2.5 text-[#2563eb] absolute right-1 top-1/2 -translate-y-1/2" />
                                    )}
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
                                className={`flex-1 min-w-[42px] h-[26px] rounded-md flex items-center justify-center text-[11.5px] font-extrabold leading-none tabular-nums ${
                                  row.total > 0
                                    ? 'bg-[#eff6ff] text-[#2563eb]'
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
                  </>
                )}
              </div>

              {/* Desktop Full Large-Number Table (>= md) */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[980px] text-left border-collapse">
                  <thead>
                    <tr className="bg-[#f1f5f9] border-b-2 border-[#cbd5e1] text-[14px] font-extrabold uppercase tracking-[0.04em] text-[#475569]">
                      <th className="py-4 pl-6 pr-3 w-[250px]">Nội dung</th>
                      <th className="py-4 px-3 w-[280px]">Chỉ tiêu</th>
                      {reportData.kpiShortNames.map((shortName, i) => (
                        <th
                          key={`${shortName}-${i}`}
                          className="py-4 px-1.5 w-[116px] text-center text-[17px] lg:text-[18px] font-black normal-case tracking-normal text-[#0f172a]"
                        >
                          <div className="inline-flex items-center justify-center gap-1.5">
                            <span className="w-[72px] text-center truncate">{shortName}</span>
                            <span className="w-7 shrink-0" aria-hidden="true" />
                          </div>
                        </th>
                      ))}
                      <th className="py-4 pl-2 pr-6 text-center w-[108px] text-[15.5px] font-black text-[#1d4ed8]">
                        Tổng
                      </th>
                      {isAdmin && isEditingKpi && (
                        <th className="py-4 pr-4 text-center w-[56px]">Xóa</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef2f6] text-[15.5px] tabular-nums">
                    {isAdmin && isEditingKpi
                      ? kpiDraftRows.map((row, rIdx) => {
                          const rowTotal = row.counts.reduce((s, n) => s + (Number(n) || 0), 0);
                          return (
                            <tr key={row.id} className="bg-white hover:bg-[#f8fafc]">
                              <td className="py-2.5 pl-6 pr-2 align-middle">
                                <input
                                  type="text"
                                  value={row.title}
                                  onChange={(e) =>
                                    setKpiDraftRows((prev) =>
                                      prev.map((item, i) =>
                                        i === rIdx ? { ...item, title: e.target.value } : item
                                      )
                                    )
                                  }
                                  className="w-full h-9 rounded-lg border border-[#cbd5e1] px-2.5 text-[14px] font-bold text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                                />
                              </td>
                              <td className="py-2.5 px-2 align-middle">
                                <input
                                  type="text"
                                  value={row.targetDesc}
                                  onChange={(e) =>
                                    setKpiDraftRows((prev) =>
                                      prev.map((item, i) =>
                                        i === rIdx ? { ...item, targetDesc: e.target.value } : item
                                      )
                                    )
                                  }
                                  className="w-full h-9 rounded-lg border border-[#cbd5e1] px-2.5 text-[13.5px] font-medium text-[#475569] focus:border-[#2563eb] focus:outline-none"
                                />
                              </td>
                              {reportData.kpiShortNames.map((_, cIdx) => (
                                <td key={cIdx} className="py-2.5 px-1.5 w-[116px] text-center align-middle">
                                  <div className="inline-flex items-center justify-center gap-1.5">
                                    <input
                                      type="number"
                                      min={0}
                                      inputMode="numeric"
                                      value={row.counts[cIdx] ?? 0}
                                      onChange={(e) => {
                                        const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                                        setKpiDraftRows((prev) =>
                                          prev.map((item, i) => {
                                            if (i !== rIdx) return item;
                                            const nextCounts = [...item.counts];
                                            nextCounts[cIdx] = val;
                                            return {
                                              ...item,
                                              counts: nextCounts,
                                              total: nextCounts.reduce((s, n) => s + n, 0),
                                            };
                                          })
                                        );
                                      }}
                                      className="w-[72px] h-[38px] rounded-xl border border-[#cbd5e1] bg-white text-center text-[17px] font-extrabold text-[#0f172a] tabular-nums focus:border-[#2563eb] focus:outline-none"
                                    />
                                    <span className="w-7 h-7 shrink-0" aria-hidden="true" />
                                  </div>
                                </td>
                              ))}
                              <td className="py-2.5 pl-2 pr-6 text-center align-middle">
                                <span className="w-[72px] h-[38px] inline-flex items-center justify-center rounded-xl bg-[#eff6ff] text-[18px] font-extrabold text-[#2563eb] leading-none tabular-nums">
                                  {rowTotal}
                                </span>
                              </td>
                              <td className="py-2.5 pr-4 text-center align-middle">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setKpiDraftRows((prev) => prev.filter((_, i) => i !== rIdx))
                                  }
                                  title="Xóa dòng KPI"
                                  className="w-8 h-8 rounded-lg border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[#e11d48] inline-flex items-center justify-center cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </td>
                            </tr>
                          );
                        })
                      : reportData.kpiChecklist.map((rawRow) => {
                          const baseRow = normalizeKpiChecklistRow(rawRow);
                          const liveCounts = computeBonusKpiCountsForRowTitleInMonth(
                            baseRow.title,
                            bonusData,
                            reportData.kpiShortNames,
                            activeMonthId,
                            bonusMonthOverride,
                            baseRow.targetDesc
                          );

                          const row = liveCounts
                            ? {
                                ...baseRow,
                                counts: liveCounts,
                                total: liveCounts.reduce((s, n) => s + n, 0),
                              }
                            : baseRow;
                          const targetPerStaff = extractPerStaffTarget(row.targetDesc);
                          const isNotifFocused = highlightedKpiRowId === row.id;
                          return (
                            <tr
                              key={row.id}
                              data-notif-focus-id={`summary-kpi:${row.id}`}
                              className={
                                isNotifFocused ? FOCUS_ROW_HIGHLIGHT_CLASS : 'hover:bg-[#f8fafc]/80'
                              }
                            >
                              <td className="py-4 pl-6 pr-3 text-[16px] font-bold text-[#0f172a] leading-snug align-middle">
                                <div>{row.title}</div>
                              </td>
                              <td className="py-4 px-3 text-[15px] font-medium text-[#475569] leading-snug whitespace-pre-line align-middle">
                                {row.targetDesc}
                              </td>
                              {row.counts.map((cnt, idx) => {
                                const folderId = row.driveFolders[idx];
                                const isMet = targetPerStaff !== null && cnt >= targetPerStaff;
                                return (
                                  <td key={idx} className="py-3.5 px-1.5 w-[116px] text-center align-middle">
                                    <div className="inline-flex items-center justify-center gap-1.5">
                                      {isMet ? (
                                        <span
                                          title={`Đạt chỉ tiêu (${cnt}/${targetPerStaff})`}
                                          className="w-[72px] h-[38px] inline-flex items-center justify-center gap-1 rounded-xl bg-[#dcfce7] border-2 border-[#22c55e] text-[19px] font-extrabold text-[#15803d] shadow-[0_2px_8px_rgba(22,163,74,0.2)] leading-none tabular-nums"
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
                                          className="w-[72px] h-[38px] inline-flex items-center justify-center rounded-xl bg-[#fde8e8] border border-[#fecdd3] text-[19px] font-extrabold text-[#0f172a] leading-none tabular-nums"
                                        >
                                          {cnt}
                                        </span>
                                      ) : (
                                        <span className="w-[72px] h-[38px] inline-flex items-center justify-center rounded-xl bg-[#f8fafc] border border-[#e2e8f0] text-[18px] font-bold text-[#94a3b8] leading-none tabular-nums">
                                          0
                                        </span>
                                      )}
                                      {folderId ? (
                                        <a
                                          href={`https://drive.google.com/drive/folders/${folderId}`}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          title={`Mở thư mục Drive của ${reportData.kpiShortNames[idx] || 'nhân viên'}`}
                                          className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-[#eff6ff] text-[#2563eb] hover:bg-[#dbeafe] transition-colors shrink-0"
                                        >
                                          <FolderOpen className="w-3.5 h-3.5" />
                                        </a>
                                      ) : (
                                        <span className="w-7 h-7 shrink-0" aria-hidden="true" />
                                      )}
                                    </div>
                                  </td>
                                );
                              })}
                              <td className="py-3.5 pl-2 pr-6 text-center align-middle">
                                <span
                                  className={`w-[72px] h-[38px] inline-flex items-center justify-center rounded-xl text-[20px] font-extrabold leading-none tabular-nums ${
                                    row.total > 0
                                      ? 'bg-[#eff6ff] text-[#2563eb]'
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
        </section>
      )}

      {/* Admin-only Target & Weekly Date Range Configuration Modal */}
      {isAdmin && onSaveReportUpdates && (
        <>
          <SummaryTargetConfigModal
            open={targetConfigOpen}
            reportData={reportData}
            isSaving={isSavingReport}
            onClose={() => setTargetConfigOpen(false)}
            onSave={handleSaveTargetConfig}
          />
          <KpiTargetConfigModal
            open={kpiTargetModalOpen}
            monthId={activeMonthId}
            kpiChecklist={reportData.kpiChecklist}
            staffCount={reportData.kpiShortNames.length || reportData.staff.length || 5}
            isSaving={isSavingReport}
            onClose={() => setKpiTargetModalOpen(false)}
            onSave={handleSaveKpiTargets}
          />
        </>
      )}

      {/* AI Executive Report Analysis Modal */}
      {allowAiAnalysis && (
        <SummaryAiAnalysisModal
          isOpen={aiModalOpen}
          monthLabel={formatMonthLabelVN(activeMonthId)}
          analysis={aiAnalysisByMonth[activeMonthId]?.analysis || null}
          snapshot={aiAnalysisByMonth[activeMonthId]?.snapshot || liveAiSnapshot}
          isLoading={isAnalyzingAi}
          error={aiAnalysisError}
          onClose={() => setAiModalOpen(false)}
          onRegenerate={() => void handleOpenAiAnalysis(true)}
        />
      )}
    </div>
  );
};
