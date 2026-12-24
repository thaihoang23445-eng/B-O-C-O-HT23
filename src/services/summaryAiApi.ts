import type { OrderRecord } from '../types/order';
import { isExcludedFromReportsStaff } from '../types/auth';
import { getTodayVN } from './sheetsApi';
import {
  formatMonthLabelVN,
  getCurrentMonthIdVN,
  isAllowedSlowMovingGroup,
  isExcludedSlowMovingSilver,
  isExcludedTop3mItem,
  type HT23ReportData,
} from './reportApi';
import {
  computeBonusKpiCountsForRowTitleInMonth,
  type LiveBonusData,
} from './bonusApi';

export interface SummaryAiStaffEvaluation {
  name: string;
  status: 'top' | 'on_track' | 'needs_support';
  summary: string;
}

export interface SummaryAiActionItem {
  priority: 'high' | 'medium';
  action: string;
  expectedImpact: string;
}

export interface SummaryAiBossBriefSection {
  title: string;
  bullets: string[];
}

export interface SummaryAiBossBrief {
  greeting: string;
  headline: string;
  sections: SummaryAiBossBriefSection[];
  closing: string;
}

export interface SummaryAiAnalysisResult {
  executiveSummary: string;
  overallRating: 'excellent' | 'good' | 'warning' | 'critical';
  overallVerdictLabel: string;
  highlights: string[];
  risksAndGaps: string[];
  staffEvaluation: SummaryAiStaffEvaluation[];
  productAndInventoryInsights: string[];
  kpiEvaluation: string[];
  actionPlan: SummaryAiActionItem[];
  bossBrief?: SummaryAiBossBrief;
  bossPresentationScript: string;
  generatedAt: string;
}

export interface SummaryAiSnapshot {
  storeName: string;
  period: {
    monthId: string;
    monthLabel: string;
    todayIso: string;
    daysInMonth: number;
    elapsedDays: number;
    remainingDays: number;
    isCurrentMonth: boolean;
  };
  storeRevenue: {
    monthTargetVnd: number;
    actualNetVnd: number;
    completionPct: number;
    missingUntilTodayVnd: number;
    projectedMonthEndVnd: number;
    projectedPct: number;
    projectedWithOrdersVnd: number;
    projectedWithOrdersPct: number;
    todayTargetVnd: number;
    pendingOrdersCount: number;
    pendingOrdersValueVnd: number;
    tradeInDeductionVnd: number;
    excluded24kVnd: number;
  };
  weeklyProgress: Array<{
    label: string;
    range: string;
    targetVnd: number;
    actualVnd: number;
    completionPct: number;
    missingVnd: number;
  }>;
  staffPerformance: Array<{
    name: string;
    shortName: string;
    monthTargetVnd: number;
    monthActualVnd: number;
    monthPct: number;
    missingUntilTodayVnd: number;
    projectedVnd: number;
    projectedPct: number;
    pendingOrdersVnd: number;
    projectedWithOrdersVnd: number;
    projectedWithOrdersPct: number;
    aovVnd: number;
    ipt: number;
    todayActualVnd: number;
    todayTargetVnd: number;
  }>;
  productMix: {
    currentMonthGroups: Array<{ code: string; count: number }>;
    topBestSellingSkus: Array<{ code: string; count: number }>;
    topBestSellingGroups: Array<{ code: string; count: number }>;
    slowMovingSummary: {
      hasData: boolean;
      reportDate?: string;
      totalStockItems?: number;
      deadStockItems?: number;
      slowStockItems?: number;
      agedOver90Items?: number;
      topSlowSkus?: Array<{
        sku: string;
        groupCode: string;
        stockCount: number;
        sold3M: number;
        maxStockAgeDays: number;
        status: string;
      }>;
      topSlowGroups?: Array<{
        groupCode: string;
        stockCount: number;
        sold3M: number;
        sellThroughPct: number;
        maxStockAgeDays: number;
      }>;
    };
  };
  kpiProgress: Array<{
    title: string;
    targetDesc: string;
    total: number;
    byStaff: Array<{ staff: string; count: number }>;
  }>;
}

function round1(val: number): number {
  return Number.isFinite(val) ? Math.round(val * 10) / 10 : 0;
}

function roundMoney(val: number): number {
  return Number.isFinite(val) ? Math.round(val) : 0;
}

export function buildSummaryAiSnapshot(params: {
  reportData: HT23ReportData;
  orders: OrderRecord[];
  bonusData?: LiveBonusData;
  activeMonthId: string;
  bonusMonthOverride?: string | null;
}): SummaryAiSnapshot {
  const { reportData, orders, bonusData, activeMonthId, bonusMonthOverride } = params;
  const todayIso = getTodayVN();
  const currentMonthId = getCurrentMonthIdVN();
  const isCurrentMonth = activeMonthId === currentMonthId;
  const [yStr, mStr] = activeMonthId.split('-');
  const year = Number(yStr) || reportData.year || new Date().getFullYear();
  const month = Number(mStr) || reportData.month || new Date().getMonth() + 1;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  let elapsedDays = daysInMonth;
  if (isCurrentMonth) {
    const d = Number(todayIso.slice(8, 10));
    elapsedDays = Number.isFinite(d) && d > 0 ? Math.min(daysInMonth, d) : 1;
  } else if (activeMonthId > currentMonthId) {
    elapsedDays = 0;
  }
  const remainingDays = Math.max(0, daysInMonth - elapsedDays);

  const unreturnedOrders = orders.filter((o) => !o.traHang);
  const pendingOrdersValueVnd = roundMoney(
    unreturnedOrders.reduce((sum, o) => sum + (o.tongTien || 0), 0)
  );

  const weeklyProgress = (reportData.weeklyTargets || []).map((w) => {
    const targetVnd = roundMoney(w.target);
    const actualVnd = roundMoney(w.actual);
    const pct = targetVnd > 0 ? round1((actualVnd / targetVnd) * 100) : 0;
    return {
      label: w.label,
      range: `${String(w.startDay).padStart(2, '0')}–${String(w.endDay).padStart(2, '0')}/${String(month).padStart(2, '0')}`,
      targetVnd,
      actualVnd,
      completionPct: pct,
      missingVnd: roundMoney(w.missing),
    };
  });

  const staffPerformance = (reportData.staff || [])
    .filter((s) => !isExcludedFromReportsStaff(undefined, s.name))
    .map((s) => ({
      name: s.name,
      shortName: s.shortName,
      monthTargetVnd: roundMoney(s.monthTarget),
      monthActualVnd: roundMoney(s.monthActual),
      monthPct: round1(s.monthPct),
      missingUntilTodayVnd: roundMoney(s.missingUntilToday),
      projectedVnd: roundMoney(s.projectedRevenue),
      projectedPct: round1(s.projectedPct),
      pendingOrdersVnd: roundMoney(s.pendingOrdersValue),
      projectedWithOrdersVnd: roundMoney(s.projectedWithOrdersRevenue),
      projectedWithOrdersPct: round1(s.projectedWithOrdersPct),
      aovVnd: roundMoney(s.aovCurrent),
      ipt: round1(s.iptCurrent),
      todayActualVnd: roundMoney(s.todayActual),
      todayTargetVnd: roundMoney(s.todayTarget),
    }))
    .sort((a, b) => b.monthActualVnd - a.monthActualVnd);

  const currentMonthGroups = (reportData.productGroupsCurrent || [])
    .filter((g) => g.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 15)
    .map((g) => ({ code: g.code, count: Math.round(g.count) }));

  const topBestSellingSkus = (reportData.topSkus3M || [])
    .filter((item) => !isExcludedTop3mItem(item.code))
    .slice(0, 10)
    .map((item) => ({ code: item.code, count: Math.round(item.count) }));

  const topBestSellingGroups = (reportData.topGroups3M || [])
    .filter((item) => !isExcludedTop3mItem(item.code))
    .slice(0, 7)
    .map((item) => ({ code: item.code, count: Math.round(item.count) }));

  const slow = reportData.slowMovingReport;
  const slowMovingSummary: SummaryAiSnapshot['productMix']['slowMovingSummary'] = slow
    ? {
        hasData: true,
        reportDate: slow.reportDate,
        totalStockItems: slow.totalStockItems,
        deadStockItems: slow.deadStockItems,
        slowStockItems: slow.slowStockItems,
        agedOver90Items: slow.agedOver90Items,
        topSlowSkus: (slow.slowSkus || [])
          .filter(
            (s) =>
              isAllowedSlowMovingGroup(s.groupCode, s.groupLabel) &&
              !isExcludedSlowMovingSilver({
                sku: s.sku,
                groupCode: s.groupCode,
                groupLabel: s.groupLabel,
                goldType: s.goldType,
                color: s.color,
                info: s.info,
              })
          )
          .slice(0, 10)
          .map((s) => ({
            sku: s.sku,
            groupCode: s.groupCode,
            stockCount: s.stockCount,
            sold3M: s.sold3M,
            maxStockAgeDays: s.maxStockAgeDays,
            status: s.status === 'dead' ? 'Chưa bán được (0 sp)' : 'Bán chậm',
          })),
        topSlowGroups: (slow.slowGroups || [])
          .filter(
            (g) =>
              isAllowedSlowMovingGroup(g.groupCode, g.groupLabel) &&
              !isExcludedSlowMovingSilver({
                groupCode: g.groupCode,
                groupLabel: g.groupLabel,
              })
          )
          .slice(0, 7)
          .map((g) => ({
            groupCode: g.groupCode,
            stockCount: g.stockCount,
            sold3M: g.sold3M,
            sellThroughPct: round1(g.sellThroughPct),
            maxStockAgeDays: g.maxStockAgeDays,
          })),
      }
    : { hasData: false };

  const kpiShortNames = reportData.kpiShortNames || [];
  const kpiProgress = (reportData.kpiChecklist || []).slice(0, 18).map((row) => {
    const liveBonusCounts =
      bonusData && isCurrentMonth
        ? computeBonusKpiCountsForRowTitleInMonth(
            row.title,
            bonusData,
            kpiShortNames,
            bonusMonthOverride ?? activeMonthId,
            row.targetDesc
          )
        : null;
    const effectiveCounts = liveBonusCounts || row.counts || [];
    const total = effectiveCounts.reduce((sum, n) => sum + (Number(n) || 0), 0);
    return {
      title: row.title,
      targetDesc: row.targetDesc,
      total,
      byStaff: kpiShortNames.map((staff, idx) => ({
        staff,
        count: Number(effectiveCounts[idx]) || 0,
      })),
    };
  });

  return {
    storeName: 'Huy Thành Jewelry — Cửa hàng HT23',
    period: {
      monthId: activeMonthId,
      monthLabel: formatMonthLabelVN(activeMonthId),
      todayIso,
      daysInMonth,
      elapsedDays,
      remainingDays,
      isCurrentMonth,
    },
    storeRevenue: {
      monthTargetVnd: roundMoney(reportData.storeMonthTarget),
      actualNetVnd: roundMoney(reportData.storeActual),
      completionPct: round1(reportData.storeCompletionPct),
      missingUntilTodayVnd: roundMoney(reportData.storeMissingUntilToday),
      projectedMonthEndVnd: roundMoney(reportData.storeProjectedRevenue),
      projectedPct: round1(reportData.storeProjectedPct),
      projectedWithOrdersVnd: roundMoney(reportData.storeProjectedWithOrdersRevenue),
      projectedWithOrdersPct: round1(reportData.storeProjectedWithOrdersPct),
      todayTargetVnd: roundMoney(reportData.storeTodayTarget),
      pendingOrdersCount: unreturnedOrders.length,
      pendingOrdersValueVnd,
      tradeInDeductionVnd: roundMoney(reportData.formulaBreakdown?.tradeInDeductionAmount || 0),
      excluded24kVnd: roundMoney(reportData.formulaBreakdown?.excludedSkuAmount || 0),
    },
    weeklyProgress,
    staffPerformance,
    productMix: {
      currentMonthGroups,
      topBestSellingSkus,
      topBestSellingGroups,
      slowMovingSummary,
    },
    kpiProgress,
  };
}

export async function requestSummaryAiAnalysis(
  snapshot: SummaryAiSnapshot,
  signal?: AbortSignal
): Promise<SummaryAiAnalysisResult> {
  const response = await fetch('/api/ai/analyze-summary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ snapshot }),
    signal,
  });

  let payload: { ok?: boolean; analysis?: SummaryAiAnalysisResult; error?: string } | null = null;
  try {
    payload = (await response.json()) as {
      ok?: boolean;
      analysis?: SummaryAiAnalysisResult;
      error?: string;
    };
  } catch {
    payload = null;
  }

  if (!response.ok || !payload?.analysis) {
    throw new Error(
      payload?.error ||
        `Không thể phân tích báo cáo lúc này (mã lỗi ${response.status}). Vui lòng thử lại.`
    );
  }

  return payload.analysis;
}

const ROMAN_NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI'];

function stripLeadingSectionPrefix(title: string): string {
  return title.replace(/^(?:[IVX]+|\d+)[.)\-:\s]+/i, '').trim();
}

/**
 * Normalizes any plain-text boss script or structured bossBrief into cleanly
 * separated paragraphs & bullet lines (guaranteed proper line breaks for Zalo/Email).
 */
export function formatBossScriptForCopy(
  analysis: SummaryAiAnalysisResult,
  monthLabel: string
): string {
  if (analysis.bossBrief && analysis.bossBrief.sections.length > 0) {
    const blocks: string[] = [];
    blocks.push(`BÁO CÁO KẾT QUẢ KINH DOANH — HT23 (${monthLabel.toUpperCase()})`);
    if (analysis.overallVerdictLabel) {
      blocks.push(`Trạng thái chung: ${analysis.overallVerdictLabel}`);
    }
    if (analysis.bossBrief.greeting) {
      blocks.push('');
      blocks.push(analysis.bossBrief.greeting.trim());
    }
    if (analysis.bossBrief.headline) {
      blocks.push('');
      blocks.push(`Tóm tắt nhanh: ${analysis.bossBrief.headline.trim()}`);
    }
    analysis.bossBrief.sections.forEach((sec, idx) => {
      const roman = ROMAN_NUMERALS[idx] || String(idx + 1);
      const cleanTitle = stripLeadingSectionPrefix(sec.title).toUpperCase();
      blocks.push('');
      blocks.push(`${roman}. ${cleanTitle}`);
      sec.bullets.forEach((b) => {
        const cleanBullet = b.replace(/^[-•*]\s*/, '').trim();
        if (cleanBullet) {
          blocks.push(`- ${cleanBullet}`);
        }
      });
    });
    if (analysis.bossBrief.closing) {
      blocks.push('');
      blocks.push(analysis.bossBrief.closing.trim());
    }
    return blocks.join('\n');
  }

  // Fallback normalizer if only raw bossPresentationScript exists
  const raw = (analysis.bossPresentationScript || '').trim();
  if (!raw) {
    return formatFullAnalysisAsText(analysis, monthLabel);
  }
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\s+(?=(?:[IVX]+|\d+)\.\s+[A-ZÀ-Ỹ])/g, '\n\n')
    .replace(/\s+(?=-\s+)/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function formatFullAnalysisAsText(
  analysis: SummaryAiAnalysisResult,
  monthLabel: string
): string {
  const lines: string[] = [];
  lines.push(`BẢN ĐÁNH GIÁ BÁO CÁO TỔNG HỢP HT23 — ${monthLabel.toUpperCase()}`);
  lines.push(`Nhận định chung: ${analysis.overallVerdictLabel}`);
  lines.push('');
  lines.push('1. TÓM TẮT ĐIỀU HÀNH');
  lines.push(analysis.executiveSummary);

  if (analysis.highlights.length > 0) {
    lines.push('');
    lines.push('2. ĐIỂM SÁNG NỔI BẬT');
    for (const item of analysis.highlights) {
      lines.push(`- ${item}`);
    }
  }

  if (analysis.risksAndGaps.length > 0) {
    lines.push('');
    lines.push('3. ĐIỂM NGHẼN & RỦI RO CẦN LƯU Ý');
    for (const item of analysis.risksAndGaps) {
      lines.push(`- ${item}`);
    }
  }

  if (analysis.staffEvaluation.length > 0) {
    lines.push('');
    lines.push('4. ĐÁNH GIÁ HIỆU SUẤT NHÂN VIÊN');
    for (const st of analysis.staffEvaluation) {
      const tag =
        st.status === 'top'
          ? '[Xuất sắc]'
          : st.status === 'needs_support'
            ? '[Cần hỗ trợ]'
            : '[Ổn định]';
      lines.push(`- ${st.name} ${tag}: ${st.summary}`);
    }
  }

  if (analysis.productAndInventoryInsights.length > 0) {
    lines.push('');
    lines.push('5. PHÂN TÍCH SẢN PHẨM & TỒN KHO');
    for (const item of analysis.productAndInventoryInsights) {
      lines.push(`- ${item}`);
    }
  }

  if (analysis.kpiEvaluation.length > 0) {
    lines.push('');
    lines.push('6. ĐÁNH GIÁ CHỈ TIÊU KPI HOẠT ĐỘNG');
    for (const item of analysis.kpiEvaluation) {
      lines.push(`- ${item}`);
    }
  }

  if (analysis.actionPlan.length > 0) {
    lines.push('');
    lines.push('7. ĐỀ XUẤT HÀNH ĐỘNG TRÌNH SẾP');
    for (const act of analysis.actionPlan) {
      const prio = act.priority === 'high' ? '[Ưu tiên cao]' : '[Đề xuất]';
      lines.push(`- ${prio} ${act.action}`);
      lines.push(`  Kỳ vọng: ${act.expectedImpact}`);
    }
  }

  return lines.join('\n');
}
