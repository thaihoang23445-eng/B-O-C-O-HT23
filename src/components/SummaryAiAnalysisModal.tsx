import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Check,
  Copy,
  FileDown,
  FileText,
  Loader2,
  MessageSquareText,
  RefreshCw,
  X,
} from 'lucide-react';
import { copyTextToClipboard } from '../services/drivePdfApi';
import { exportSummaryAiAnalysisPdf } from '../services/aiSummaryPdfExport';
import {
  formatDecimalVN,
  formatPctVN,
  formatShortVND,
} from '../data/ht23ReportData';
import {
  formatBossScriptForCopy,
  formatFullAnalysisAsText,
  type SummaryAiAnalysisResult,
  type SummaryAiBossBrief,
  type SummaryAiSnapshot,
} from '../services/summaryAiApi';

interface SummaryAiAnalysisModalProps {
  isOpen: boolean;
  monthLabel: string;
  analysis: SummaryAiAnalysisResult | null;
  snapshot?: SummaryAiSnapshot | null;
  isLoading: boolean;
  error: string | null;
  onClose: () => void;
  onRegenerate: () => void;
}

const RATING_ACCENT_MAP: Record<
  SummaryAiAnalysisResult['overallRating'],
  { text: string; bar: string; surface: string; label: string }
> = {
  excellent: {
    text: 'text-[#15803d]',
    bar: 'bg-[#16a34a]',
    surface: 'bg-[#f0fdf4]',
    label: 'Vượt tiến độ',
  },
  good: {
    text: 'text-[#1d4ed8]',
    bar: 'bg-[#243b70]',
    surface: 'bg-[#f8faff]',
    label: 'Bám sát mục tiêu',
  },
  warning: {
    text: 'text-[#b45309]',
    bar: 'bg-[#d97706]',
    surface: 'bg-[#fffbeb]',
    label: 'Cần tăng tốc',
  },
  critical: {
    text: 'text-[#b91c1c]',
    bar: 'bg-[#dc2626]',
    surface: 'bg-[#fef2f2]',
    label: 'Cảnh báo hụt mục tiêu',
  },
};

const STAFF_STATUS_STYLE: Record<
  'top' | 'on_track' | 'needs_support',
  { label: string; text: string; bar: string }
> = {
  top: {
    label: 'Dẫn đầu',
    text: 'text-[#15803d]',
    bar: 'bg-[#16a34a]',
  },
  on_track: {
    label: 'Ổn định',
    text: 'text-[#243b70]',
    bar: 'bg-[#243b70]',
  },
  needs_support: {
    label: 'Cần đẩy số',
    text: 'text-[#c2410c]',
    bar: 'bg-[#ea580c]',
  },
};

const ROMAN_NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI'];

function normalizeStaffKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Splits "Nhãn ngắn: phần nội dung..." so the lead-in renders bold and scannable.
 */
function renderScannableBullet(text: string): React.ReactNode {
  const colonIdx = text.indexOf(':');
  if (colonIdx > 2 && colonIdx <= 48) {
    const head = text.slice(0, colonIdx).trim();
    const tail = text.slice(colonIdx + 1).trim();
    if (head && tail) {
      return (
        <>
          <span className="font-bold text-[#0f172a]">{head}:</span>{' '}
          <span className="text-[#334155]">{tail}</span>
        </>
      );
    }
  }
  return <span className="text-[#334155]">{text}</span>;
}

/**
 * Builds a clean structured Boss Brief even if an older cached analysis lacks `bossBrief`.
 */
function resolveBossBrief(
  analysis: SummaryAiAnalysisResult,
  monthLabel: string
): SummaryAiBossBrief {
  if (analysis.bossBrief && analysis.bossBrief.sections.length > 0) {
    return analysis.bossBrief;
  }

  const sections: Array<{ title: string; bullets: string[] }> = [];
  if (analysis.highlights.length > 0) {
    sections.push({
      title: 'Tiến độ doanh thu & điểm sáng nổi bật',
      bullets: analysis.highlights,
    });
  }
  if (analysis.staffEvaluation.length > 0) {
    sections.push({
      title: 'Hiệu suất đội ngũ nhân sự',
      bullets: analysis.staffEvaluation.map((s) => `${s.name}: ${s.summary}`),
    });
  }
  const ops = [...analysis.productAndInventoryInsights, ...analysis.kpiEvaluation].slice(0, 4);
  if (ops.length > 0) {
    sections.push({
      title: 'Sản phẩm, tồn kho & KPI hoạt động',
      bullets: ops,
    });
  }
  const actions = [
    ...analysis.risksAndGaps.slice(0, 2),
    ...analysis.actionPlan.map((a) => `${a.action} — Kỳ vọng: ${a.expectedImpact}`),
  ];
  if (actions.length > 0) {
    sections.push({
      title: 'Vấn đề tồn đọng & kế hoạch hành động',
      bullets: actions,
    });
  }

  return {
    greeting: `Em xin gửi Anh/Chị báo cáo tổng hợp kết quả kinh doanh cửa hàng HT23 — ${monthLabel}:`,
    headline: analysis.executiveSummary,
    sections,
    closing:
      'Cửa hàng sẽ bám sát tiến độ hằng ngày theo các đầu mục trên và cập nhật kịp thời đến Anh/Chị.',
  };
}

export const SummaryAiAnalysisModal: React.FC<SummaryAiAnalysisModalProps> = ({
  isOpen,
  monthLabel,
  analysis,
  snapshot,
  isLoading,
  error,
  onClose,
  onRegenerate,
}) => {
  const [activeView, setActiveView] = useState<'visual' | 'boss'>('visual');
  const [bossSubView, setBossSubView] = useState<'sheet' | 'text'>('sheet');
  const [copiedMode, setCopiedMode] = useState<'boss' | 'full' | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfFeedback, setPdfFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const formattedBossPlainText = useMemo(() => {
    if (!analysis) return '';
    return formatBossScriptForCopy(analysis, monthLabel);
  }, [analysis, monthLabel]);

  const structuredBossBrief = useMemo(() => {
    if (!analysis) return null;
    return resolveBossBrief(analysis, monthLabel);
  }, [analysis, monthLabel]);

  const staffRows = useMemo(() => {
    const perfList = snapshot?.staffPerformance || [];
    const evalList = analysis?.staffEvaluation || [];

    if (perfList.length > 0) {
      return perfList.map((perf) => {
        const keyFull = normalizeStaffKey(perf.name);
        const keyShort = normalizeStaffKey(perf.shortName);
        const matchedEval = evalList.find((ev) => {
          const evKey = normalizeStaffKey(ev.name);
          return (
            evKey === keyFull ||
            evKey === keyShort ||
            evKey.endsWith(` ${keyShort}`) ||
            keyFull.includes(evKey)
          );
        });
        const status: 'top' | 'on_track' | 'needs_support' =
          matchedEval?.status ||
          (perf.projectedWithOrdersPct >= 100
            ? 'top'
            : perf.projectedWithOrdersPct >= 80
              ? 'on_track'
              : 'needs_support');

        return {
          name: perf.name,
          status,
          summary: matchedEval?.summary || '',
          monthTargetVnd: perf.monthTargetVnd,
          monthActualVnd: perf.monthActualVnd,
          monthPct: perf.monthPct,
          projectedWithOrdersVnd: perf.projectedWithOrdersVnd,
          projectedWithOrdersPct: perf.projectedWithOrdersPct,
          pendingOrdersVnd: perf.pendingOrdersVnd,
          aovVnd: perf.aovVnd,
          ipt: perf.ipt,
        };
      });
    }

    return evalList.map((ev) => ({
      name: ev.name,
      status: ev.status,
      summary: ev.summary,
      monthTargetVnd: 0,
      monthActualVnd: 0,
      monthPct: 0,
      projectedWithOrdersVnd: 0,
      projectedWithOrdersPct: 0,
      pendingOrdersVnd: 0,
      aovVnd: 0,
      ipt: 0,
    }));
  }, [snapshot, analysis]);

  if (!isOpen) return null;

  const handleCopy = async (mode: 'boss' | 'full') => {
    if (!analysis) return;
    const text =
      mode === 'boss'
        ? formattedBossPlainText
        : formatFullAnalysisAsText(analysis, monthLabel);
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedMode(mode);
      window.setTimeout(() => {
        setCopiedMode((prev) => (prev === mode ? null : prev));
      }, 2200);
    }
  };

  const handleExportPdf = async () => {
    if (!analysis || isExportingPdf) return;
    setIsExportingPdf(true);
    setPdfFeedback(null);
    try {
      await exportSummaryAiAnalysisPdf({
        monthLabel,
        analysis,
        snapshot,
      });
      setPdfFeedback({ type: 'ok', text: 'Đã tải xuống file PDF báo cáo phân tích AI.' });
      window.setTimeout(() => {
        setPdfFeedback((prev) => (prev?.type === 'ok' ? null : prev));
      }, 3200);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Không thể xuất file PDF lúc này. Vui lòng thử lại.';
      setPdfFeedback({ type: 'err', text: msg });
    } finally {
      setIsExportingPdf(false);
    }
  };

  const accent = analysis
    ? RATING_ACCENT_MAP[analysis.overallRating] || RATING_ACCENT_MAP.good
    : RATING_ACCENT_MAP.good;

  const formattedTime = analysis?.generatedAt
    ? new Date(analysis.generatedAt).toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

  const rev = snapshot?.storeRevenue;
  const period = snapshot?.period;
  const weeks = snapshot?.weeklyProgress || [];
  const topGroups = snapshot?.productMix?.currentMonthGroups?.slice(0, 6) || [];
  const maxGroupCount = Math.max(1, ...topGroups.map((g) => g.count));
  const slowSummary = snapshot?.productMix?.slowMovingSummary;
  const timeProgressPct =
    period && period.daysInMonth > 0
      ? Math.min(100, Math.round((period.elapsedDays / period.daysInMonth) * 100))
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0f172a]/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isLoading) {
          onClose();
        }
      }}
    >
      <div className="w-full sm:max-w-5xl max-h-[93vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl overflow-hidden">
        {/* Clean Header */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-[#e2e8f0] bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-[15px] sm:text-[17px] font-extrabold text-[#0f172a] leading-tight truncate">
              Báo cáo Phân tích AI — {monthLabel}
            </h2>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] sm:text-[12px] text-[#64748b] mt-0.5">
              <span>Huy Thành Jewelry HT23</span>
              {analysis && !isLoading && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className={`font-bold ${accent.text}`}>
                    {analysis.overallVerdictLabel}
                  </span>
                </>
              )}
              {formattedTime && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">Cập nhật {formattedTime}</span>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a] cursor-pointer shrink-0 transition-colors"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Navigation Tabs & Primary Actions */}
        {analysis && !isLoading && (
          <div className="px-4 sm:px-6 py-2.5 border-b border-[#e2e8f0] bg-[#f8fafc] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 shrink-0">
            <div className="inline-flex rounded-lg bg-[#e2e8f0]/70 p-0.5 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setActiveView('visual')}
                className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-md px-3.5 py-1.5 text-[12px] sm:text-[12.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  activeView === 'visual'
                    ? 'bg-white text-[#0f172a] shadow-xs'
                    : 'text-[#475569] hover:text-[#0f172a]'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                <span>Báo cáo trực quan</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveView('boss')}
                className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-md px-3.5 py-1.5 text-[12px] sm:text-[12.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  activeView === 'boss'
                    ? 'bg-white text-[#0f172a] shadow-xs'
                    : 'text-[#475569] hover:text-[#0f172a]'
                }`}
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span>Bản trình bày gửi Sếp</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => void handleExportPdf()}
                disabled={isExportingPdf}
                className="flex-1 sm:flex-initial h-8.5 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0f766e] hover:bg-[#0d5f59] disabled:opacity-60 px-3.5 text-[12px] font-bold text-white cursor-pointer whitespace-nowrap transition-colors"
              >
                {isExportingPdf ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang xuất PDF...</span>
                  </>
                ) : (
                  <>
                    <FileDown className="w-3.5 h-3.5" />
                    <span>Xuất PDF</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void handleCopy(activeView === 'boss' ? 'boss' : 'full')}
                className="flex-1 sm:flex-initial h-8.5 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#243b70] hover:bg-[#1c2f5c] px-3.5 text-[12px] font-bold text-white cursor-pointer whitespace-nowrap transition-colors"
              >
                {copiedMode ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#86efac]" />
                    <span>Đã sao chép!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>
                      {activeView === 'boss' ? 'Chép gửi Zalo / Email' : 'Sao chép báo cáo'}
                    </span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={onRegenerate}
                className="h-8.5 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] px-3 text-[12px] font-bold text-[#334155] cursor-pointer whitespace-nowrap transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Phân tích lại</span>
              </button>
            </div>
          </div>
        )}

        {pdfFeedback && (
          <div
            className={`px-4 sm:px-6 py-2 border-b text-[12px] font-semibold flex items-center justify-between gap-2 shrink-0 ${
              pdfFeedback.type === 'ok'
                ? 'bg-[#f0fdf4] border-[#bbf7d0] text-[#15803d]'
                : 'bg-[#fef2f2] border-[#fecaca] text-[#b91c1c]'
            }`}
          >
            <span>{pdfFeedback.text}</span>
            <button
              type="button"
              onClick={() => setPdfFeedback(null)}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer"
              aria-label="Đóng thông báo"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Main Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-6">
          {isLoading ? (
            <div className="py-16 flex flex-col items-center justify-center text-center space-y-3">
              <div className="w-11 h-11 rounded-xl bg-[#eff6ff] border border-[#bfdbfe] text-[#243b70] flex items-center justify-center">
                <Loader2 className="w-5 h-5 animate-spin" />
              </div>
              <div className="space-y-1 max-w-md">
                <p className="text-[14.5px] font-extrabold text-[#0f172a]">
                  Đang phân tích Báo cáo tổng hợp {monthLabel}...
                </p>
                <p className="text-[12.5px] text-[#64748b] leading-relaxed">
                  Tổng hợp tiến độ target, dự kiến cộng đơn chờ trả, hiệu suất nhân sự, cơ cấu sản phẩm và KPI hoạt động.
                </p>
              </div>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-[#fecaca] bg-[#fef2f2] p-6 text-center space-y-3 max-w-lg mx-auto my-6">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-[#fee2e2] text-[#dc2626]">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <p className="text-[14px] font-extrabold text-[#991b1b]">
                  Không thể hoàn tất phân tích AI
                </p>
                <p className="text-[12.5px] text-[#b91c1c] leading-relaxed">{error}</p>
              </div>
              <button
                type="button"
                onClick={onRegenerate}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#dc2626] hover:bg-[#b91c1c] px-4 py-2 text-[12.5px] font-bold text-white cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Thử phân tích lại</span>
              </button>
            </div>
          ) : analysis ? (
            activeView === 'boss' ? (
              /* ==================== TAB 2: BẢN TRÌNH BÀY GỬI SẾP ==================== */
              <div className="max-w-3xl mx-auto space-y-4">
                {/* View switcher: Visual Executive Memo vs Plain Zalo/Email Message */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#e2e8f0]">
                  <div className="inline-flex rounded-lg bg-[#f1f5f9] p-0.5">
                    <button
                      type="button"
                      onClick={() => setBossSubView('sheet')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-[12px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                        bossSubView === 'sheet'
                          ? 'bg-white text-[#0f172a] shadow-xs'
                          : 'text-[#64748b] hover:text-[#0f172a]'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Trình bày trực quan</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setBossSubView('text')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-[12px] font-bold cursor-pointer transition-colors whitespace-nowrap ${
                        bossSubView === 'text'
                          ? 'bg-white text-[#0f172a] shadow-xs'
                          : 'text-[#64748b] hover:text-[#0f172a]'
                      }`}
                    >
                      <MessageSquareText className="w-3.5 h-3.5" />
                      <span>Tin nhắn Zalo / Email</span>
                    </button>
                  </div>

                  <span className="text-[11.5px] text-[#64748b]">
                    {bossSubView === 'sheet'
                      ? 'Dùng để trình chiếu hoặc đọc trực tiếp khi họp với Sếp'
                      : 'Định dạng xuống dòng rõ ràng, sẵn sàng dán gửi Zalo / Email'}
                  </span>
                </div>

                {bossSubView === 'sheet' && structuredBossBrief ? (
                  /* Presentation-Ready Executive Briefing Sheet */
                  <article className="rounded-xl border border-[#e2e8f0] bg-white overflow-hidden">
                    {/* Document Top Band */}
                    <div className="px-5 sm:px-7 py-5 bg-[#0f172a] text-white">
                      <div className="text-[11px] font-semibold tracking-[0.06em] uppercase text-[#94a3b8]">
                        Huy Thành Jewelry · Cửa hàng HT23 · {monthLabel}
                      </div>
                      <h3 className="text-[17px] sm:text-[20px] font-extrabold mt-1 leading-snug">
                        Báo cáo Kết quả Kinh doanh Trình Ban Giám Đốc
                      </h3>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[#cbd5e1] mt-2">
                        <span>
                          Trạng thái:{' '}
                          <strong className="text-white">{analysis.overallVerdictLabel}</strong>
                        </span>
                        {period && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              Tiến độ thời gian: Ngày {period.elapsedDays}/{period.daysInMonth}
                              {period.remainingDays > 0 ? ` (còn ${period.remainingDays} ngày)` : ''}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* 4-Figure Executive Strip right at top of memo */}
                    {rev && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#e2e8f0] border-b border-[#e2e8f0] bg-[#f8fafc]">
                        <div className="px-4 py-3">
                          <div className="text-[11px] font-semibold text-[#64748b]">
                            Target tháng
                          </div>
                          <div className="text-[15px] sm:text-[16px] font-extrabold text-[#0f172a] tabular-nums mt-0.5">
                            {formatShortVND(rev.monthTargetVnd)}
                          </div>
                        </div>
                        <div className="px-4 py-3">
                          <div className="text-[11px] font-semibold text-[#64748b]">
                            Thực đạt thuần
                          </div>
                          <div className="text-[15px] sm:text-[16px] font-extrabold text-[#243b70] tabular-nums mt-0.5">
                            {formatShortVND(rev.actualNetVnd)}
                          </div>
                          <div className="text-[11px] font-bold text-[#475569] tabular-nums">
                            {formatPctVN(rev.completionPct)} target
                          </div>
                        </div>
                        <div className="px-4 py-3">
                          <div className="text-[11px] font-semibold text-[#64748b]">
                            Dự kiến (chưa đơn)
                          </div>
                          <div className="text-[15px] sm:text-[16px] font-extrabold text-[#0f172a] tabular-nums mt-0.5">
                            {formatShortVND(rev.projectedMonthEndVnd)}
                          </div>
                          <div className="text-[11px] font-bold text-[#475569] tabular-nums">
                            {formatPctVN(rev.projectedPct)}
                          </div>
                        </div>
                        <div className="px-4 py-3">
                          <div className="text-[11px] font-semibold text-[#64748b]">
                            Dự kiến (+ {rev.pendingOrdersCount} đơn chờ)
                          </div>
                          <div
                            className={`text-[15px] sm:text-[16px] font-extrabold tabular-nums mt-0.5 ${
                              rev.projectedWithOrdersPct >= 100
                                ? 'text-[#15803d]'
                                : 'text-[#b45309]'
                            }`}
                          >
                            {formatShortVND(rev.projectedWithOrdersVnd)}
                          </div>
                          <div
                            className={`text-[11px] font-bold tabular-nums ${
                              rev.projectedWithOrdersPct >= 100
                                ? 'text-[#15803d]'
                                : 'text-[#b45309]'
                            }`}
                          >
                            {formatPctVN(rev.projectedWithOrdersPct)}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Structured Sections with clear typography and line breaks */}
                    <div className="px-5 sm:px-7 py-5 space-y-6">
                      {/* Greeting & Headline */}
                      <div className="space-y-2 pb-4 border-b border-[#e2e8f0]">
                        <p className="text-[13.5px] text-[#334155] leading-relaxed">
                          {structuredBossBrief.greeting}
                        </p>
                        <p className="text-[14px] sm:text-[14.5px] font-bold text-[#0f172a] leading-relaxed">
                          {structuredBossBrief.headline}
                        </p>
                      </div>

                      {/* Numbered Sections */}
                      <div className="space-y-5">
                        {structuredBossBrief.sections.map((section, secIdx) => {
                          const roman = ROMAN_NUMERALS[secIdx] || String(secIdx + 1);
                          return (
                            <section key={secIdx} className="space-y-2.5">
                              <h4 className="text-[13px] sm:text-[13.5px] font-extrabold uppercase tracking-[0.04em] text-[#243b70] pb-1.5 border-b border-[#eef2f6]">
                                {roman}. {section.title}
                              </h4>
                              <ul className="space-y-2">
                                {section.bullets.map((bullet, bIdx) => (
                                  <li
                                    key={bIdx}
                                    className="flex items-start gap-2.5 text-[13px] sm:text-[13.5px] leading-[1.65]"
                                  >
                                    <span className="mt-[9px] w-1.5 h-1.5 rounded-full bg-[#243b70] shrink-0" />
                                    <div className="min-w-0">
                                      {renderScannableBullet(bullet)}
                                    </div>
                                  </li>
                                ))}
                              </ul>
                            </section>
                          );
                        })}
                      </div>

                      {/* Closing Commitment */}
                      <div className="pt-4 border-t border-[#e2e8f0] text-[13px] sm:text-[13.5px] text-[#334155] leading-relaxed font-medium">
                        {structuredBossBrief.closing}
                      </div>
                    </div>
                  </article>
                ) : (
                  /* Plain Text Preview for Zalo / Email with Guaranteed Line Breaks */
                  <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-[#e2e8f0] bg-white flex items-center justify-between gap-2">
                      <span className="text-[12px] font-bold text-[#334155]">
                        Xem trước nội dung khi dán vào Zalo / Email
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopy('boss')}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#243b70] hover:bg-[#1c2f5c] px-2.5 py-1 text-[11.5px] font-bold text-white cursor-pointer"
                      >
                        {copiedMode === 'boss' ? (
                          <>
                            <Check className="w-3 h-3 text-[#86efac]" />
                            <span>Đã chép</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Sao chép</span>
                          </>
                        )}
                      </button>
                    </div>
                    <div className="p-4 sm:p-6 bg-white">
                      <div className="space-y-1.5 text-[13px] sm:text-[13.5px] text-[#0f172a] leading-[1.7] font-sans">
                        {formattedBossPlainText.split('\n').map((line, i) => {
                          const trimmed = line.trim();
                          if (!trimmed) {
                            return <div key={i} className="h-2" />;
                          }
                          const isMainTitle = i === 0;
                          const isSectionHeader = /^[IVX]+\.\s+/.test(trimmed);
                          if (isMainTitle) {
                            return (
                              <p key={i} className="font-extrabold text-[#0f172a] text-[14px]">
                                {trimmed}
                              </p>
                            );
                          }
                          if (isSectionHeader) {
                            return (
                              <p
                                key={i}
                                className="font-extrabold text-[#243b70] pt-1 text-[13px] tracking-[0.02em]"
                              >
                                {trimmed}
                              </p>
                            );
                          }
                          return (
                            <p key={i} className="text-[#1e293b]">
                              {trimmed}
                            </p>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* ==================== TAB 1: BÁO CÁO TRỰC QUAN ==================== */
              <div className="space-y-6">
                {/* 1. Executive KPI Strip + Store Progress Bar */}
                {rev && (
                  <section className="rounded-xl border border-[#e2e8f0] bg-white overflow-hidden">
                    <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-[#e2e8f0]">
                      {/* Metric 1: Thực đạt */}
                      <div className="p-3.5 sm:p-4">
                        <div className="text-[11.5px] font-semibold text-[#64748b]">
                          Thực đạt thuần / Target
                        </div>
                        <div className="mt-1 flex items-baseline gap-1.5 flex-wrap">
                          <span className="text-[18px] sm:text-[20px] font-extrabold text-[#0f172a] tabular-nums">
                            {formatShortVND(rev.actualNetVnd)}
                          </span>
                          <span className="text-[12px] font-semibold text-[#64748b] tabular-nums">
                            / {formatShortVND(rev.monthTargetVnd)}
                          </span>
                        </div>
                        <div className="mt-2 h-2 w-full rounded-full bg-[#e2e8f0] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${accent.bar}`}
                            style={{ width: `${Math.min(100, Math.max(2, rev.completionPct))}%` }}
                          />
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums">
                          <span className={`font-bold ${accent.text}`}>
                            Đạt {formatPctVN(rev.completionPct)}
                          </span>
                          {rev.missingUntilTodayVnd > 0 ? (
                            <span className="text-[#c2410c] font-semibold">
                              Thiếu {formatShortVND(rev.missingUntilTodayVnd)}
                            </span>
                          ) : (
                            <span className="text-[#15803d] font-semibold">Đạt tiến độ ngày</span>
                          )}
                        </div>
                      </div>

                      {/* Metric 2: Dự kiến chưa đơn */}
                      <div className="p-3.5 sm:p-4">
                        <div className="text-[11.5px] font-semibold text-[#64748b]">
                          Dự kiến cuối tháng
                        </div>
                        <div className="mt-1 text-[18px] sm:text-[20px] font-extrabold text-[#0f172a] tabular-nums">
                          {formatShortVND(rev.projectedMonthEndVnd)}
                        </div>
                        <div className="mt-2 h-2 w-full rounded-full bg-[#e2e8f0] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              rev.projectedPct >= 100 ? 'bg-[#16a34a]' : 'bg-[#243b70]'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(2, rev.projectedPct))}%` }}
                          />
                        </div>
                        <div className="mt-1 text-[11px] font-bold text-[#475569] tabular-nums">
                          {formatPctVN(rev.projectedPct)} target (chưa gồm đơn chờ)
                        </div>
                      </div>

                      {/* Metric 3: Dự kiến + đơn chờ trả */}
                      <div className="p-3.5 sm:p-4">
                        <div className="text-[11.5px] font-semibold text-[#64748b]">
                          Dự kiến (+ đơn chờ trả)
                        </div>
                        <div
                          className={`mt-1 text-[18px] sm:text-[20px] font-extrabold tabular-nums ${
                            rev.projectedWithOrdersPct >= 100
                              ? 'text-[#15803d]'
                              : 'text-[#b45309]'
                          }`}
                        >
                          {formatShortVND(rev.projectedWithOrdersVnd)}
                        </div>
                        <div className="mt-2 h-2 w-full rounded-full bg-[#e2e8f0] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              rev.projectedWithOrdersPct >= 100 ? 'bg-[#16a34a]' : 'bg-[#d97706]'
                            }`}
                            style={{
                              width: `${Math.min(100, Math.max(2, rev.projectedWithOrdersPct))}%`,
                            }}
                          />
                        </div>
                        <div className="mt-1 text-[11px] font-semibold text-[#475569] tabular-nums">
                          {formatPctVN(rev.projectedWithOrdersPct)} · {rev.pendingOrdersCount} đơn (
                          {formatShortVND(rev.pendingOrdersValueVnd)})
                        </div>
                      </div>

                      {/* Metric 4: Tiến độ thời gian & mục tiêu ngày */}
                      <div className="p-3.5 sm:p-4">
                        <div className="text-[11.5px] font-semibold text-[#64748b]">
                          Thời gian &amp; Mục tiêu ngày
                        </div>
                        <div className="mt-1 text-[18px] sm:text-[20px] font-extrabold text-[#0f172a] tabular-nums">
                          {period ? `${period.elapsedDays}/${period.daysInMonth} ngày` : '—'}
                        </div>
                        <div className="mt-2 h-2 w-full rounded-full bg-[#e2e8f0] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#64748b]"
                            style={{ width: `${timeProgressPct}%` }}
                          />
                        </div>
                        <div className="mt-1 text-[11px] text-[#475569] tabular-nums">
                          {period && period.remainingDays > 0
                            ? `Còn ${period.remainingDays} ngày · Hôm nay: ${formatShortVND(rev.todayTargetVnd)}`
                            : 'Đã kết thúc kỳ tháng'}
                        </div>
                      </div>
                    </div>

                    {/* Executive Summary Banner inside same single-elevation block */}
                    <div className={`px-4 sm:px-5 py-3.5 border-t border-[#e2e8f0] ${accent.surface}`}>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-1">
                        <span className="text-[11.5px] font-extrabold uppercase tracking-[0.04em] text-[#475569]">
                          Nhận định điều hành
                        </span>
                        <span aria-hidden="true" className="text-[#cbd5e1]">
                          ·
                        </span>
                        <span className={`text-[12px] font-extrabold ${accent.text}`}>
                          {analysis.overallVerdictLabel}
                        </span>
                      </div>
                      <p className="text-[13px] sm:text-[13.5px] text-[#0f172a] leading-[1.6] font-medium">
                        {analysis.executiveSummary}
                      </p>
                    </div>
                  </section>
                )}

                {/* 2. Weekly Progress Bars + Highlights & Risks */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  {/* Weekly Progress Bars (5 cols) */}
                  {weeks.length > 0 && (
                    <section className="lg:col-span-5 rounded-xl border border-[#e2e8f0] bg-white p-4">
                      <h3 className="text-[13px] font-extrabold text-[#0f172a] mb-3.5">
                        Tiến độ doanh thu theo tuần
                      </h3>
                      <div className="space-y-3">
                        {weeks.map((w, idx) => {
                          const barWidth = Math.min(100, Math.max(w.actualVnd > 0 ? 3 : 0, w.completionPct));
                          const isDone = w.completionPct >= 100;
                          const isMid = w.completionPct >= 75 && w.completionPct < 100;
                          return (
                            <div key={idx} className="space-y-1">
                              <div className="flex items-baseline justify-between gap-2 text-[12px]">
                                <div className="min-w-0 truncate">
                                  <span className="font-bold text-[#0f172a]">{w.label}</span>
                                  {w.range && (
                                    <span className="text-[#64748b] ml-1.5 text-[11px] tabular-nums">
                                      ({w.range})
                                    </span>
                                  )}
                                </div>
                                <span
                                  className={`font-extrabold tabular-nums shrink-0 ${
                                    isDone
                                      ? 'text-[#15803d]'
                                      : isMid
                                        ? 'text-[#243b70]'
                                        : 'text-[#c2410c]'
                                  }`}
                                >
                                  {formatPctVN(w.completionPct)}
                                </span>
                              </div>
                              <div className="h-2 w-full rounded-full bg-[#f1f5f9] overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    isDone
                                      ? 'bg-[#16a34a]'
                                      : isMid
                                        ? 'bg-[#243b70]'
                                        : 'bg-[#f59e0b]'
                                  }`}
                                  style={{ width: `${barWidth}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-[#64748b] tabular-nums">
                                <span>
                                  Đạt <strong className="text-[#334155]">{formatShortVND(w.actualVnd)}</strong> /{' '}
                                  {formatShortVND(w.targetVnd)}
                                </span>
                                {w.missingVnd > 0 ? (
                                  <span className="text-[#c2410c]">
                                    Thiếu {formatShortVND(w.missingVnd)}
                                  </span>
                                ) : w.actualVnd > 0 ? (
                                  <span className="text-[#15803d] font-semibold">Vượt target</span>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Highlights & Risks (7 cols) */}
                  <section
                    className={`${
                      weeks.length > 0 ? 'lg:col-span-7' : 'lg:col-span-12'
                    } rounded-xl border border-[#e2e8f0] bg-white divide-y divide-[#e2e8f0]`}
                  >
                    <div className="p-4">
                      <h3 className="text-[13px] font-extrabold text-[#15803d] mb-2.5">
                        Điểm sáng nổi bật
                      </h3>
                      <ul className="space-y-2 text-[12.5px] sm:text-[13px] leading-[1.55]">
                        {analysis.highlights.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-2.5">
                            <span className="mt-[7px] w-1.5 h-1.5 rounded-full bg-[#16a34a] shrink-0" />
                            <div className="min-w-0">{renderScannableBullet(item)}</div>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="p-4">
                      <h3 className="text-[13px] font-extrabold text-[#c2410c] mb-2.5">
                        Điểm nghẽn &amp; Rủi ro cần xử lý
                      </h3>
                      <ul className="space-y-2 text-[12.5px] sm:text-[13px] leading-[1.55]">
                        {analysis.risksAndGaps.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-2.5">
                            <span className="mt-[7px] w-1.5 h-1.5 rounded-full bg-[#ea580c] shrink-0" />
                            <div className="min-w-0">{renderScannableBullet(item)}</div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </section>
                </div>

                {/* 3. Visual Staff Performance Comparison */}
                {staffRows.length > 0 && (
                  <section className="rounded-xl border border-[#e2e8f0] bg-white overflow-hidden">
                    <div className="px-4 py-3 border-b border-[#e2e8f0] flex items-center justify-between gap-2">
                      <h3 className="text-[13px] font-extrabold text-[#0f172a]">
                        Hiệu suất nhân sự &amp; Nhận xét từng nhân viên
                      </h3>
                      <span className="text-[11px] text-[#64748b] tabular-nums">
                        {staffRows.length} nhân viên
                      </span>
                    </div>

                    <div className="divide-y divide-[#eef2f6]">
                      {staffRows.map((st, idx) => {
                        const style = STAFF_STATUS_STYLE[st.status] || STAFF_STATUS_STYLE.on_track;
                        const hasMetrics = st.monthTargetVnd > 0 || st.monthActualVnd > 0;
                        const pctBar = Math.min(100, Math.max(st.monthPct > 0 ? 3 : 0, st.monthPct));
                        return (
                          <div
                            key={`${st.name}-${idx}`}
                            className="px-4 py-3 hover:bg-[#f8fafc]/70 transition-colors space-y-2"
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-4">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="text-[13px] font-extrabold text-[#0f172a] truncate">
                                  {st.name}
                                </span>
                                <span aria-hidden="true" className="text-[#cbd5e1]">
                                  ·
                                </span>
                                <span className={`text-[11.5px] font-bold shrink-0 ${style.text}`}>
                                  {style.label}
                                </span>
                              </div>

                              {hasMetrics && (
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-[#475569] tabular-nums">
                                  <span>
                                    Thực đạt:{' '}
                                    <strong className="text-[#0f172a]">
                                      {formatShortVND(st.monthActualVnd)}
                                    </strong>{' '}
                                    ({formatPctVN(st.monthPct)})
                                  </span>
                                  <span>
                                    Dự kiến+đơn:{' '}
                                    <strong
                                      className={
                                        st.projectedWithOrdersPct >= 100
                                          ? 'text-[#15803d]'
                                          : 'text-[#0f172a]'
                                      }
                                    >
                                      {formatPctVN(st.projectedWithOrdersPct)}
                                    </strong>
                                  </span>
                                  {st.aovVnd > 0 && (
                                    <span>AOV {formatShortVND(st.aovVnd)}</span>
                                  )}
                                  {st.ipt > 0 && (
                                    <span>IPT {formatDecimalVN(st.ipt)}</span>
                                  )}
                                </div>
                              )}
                            </div>

                            {hasMetrics && (
                              <div className="h-1.5 w-full rounded-full bg-[#f1f5f9] overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${style.bar}`}
                                  style={{ width: `${pctBar}%` }}
                                />
                              </div>
                            )}

                            {st.summary && (
                              <p className="text-[12.5px] text-[#475569] leading-relaxed">
                                {st.summary}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* 4. Products/Inventory + KPI Activity */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  <section className="rounded-xl border border-[#e2e8f0] bg-white p-4 space-y-3.5">
                    <h3 className="text-[13px] font-extrabold text-[#0f172a]">
                      Sản phẩm bán chạy &amp; Tồn kho bán chậm
                    </h3>

                    {/* Mini horizontal bar for top product groups */}
                    {topGroups.length > 0 && (
                      <div className="space-y-1.5 pb-3 border-b border-[#eef2f6]">
                        <div className="text-[11px] font-semibold text-[#64748b]">
                          Top nhóm hàng bán ra trong tháng (SL)
                        </div>
                        <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                          {topGroups.map((g) => (
                            <div key={g.code} className="space-y-0.5">
                              <div className="flex items-center justify-between text-[11.5px] tabular-nums">
                                <span className="font-bold text-[#0f172a]">{g.code}</span>
                                <span className="font-bold text-[#243b70]">{g.count} sp</span>
                              </div>
                              <div className="h-1.5 rounded-full bg-[#f1f5f9] overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-[#243b70]"
                                  style={{
                                    width: `${Math.max(8, Math.round((g.count / maxGroupCount) * 100))}%`,
                                  }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Slow stock headline numbers if available */}
                    {slowSummary?.hasData && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[#475569] tabular-nums pb-2 border-b border-[#eef2f6]">
                        <span>
                          Tổng tồn: <strong className="text-[#0f172a]">{slowSummary.totalStockItems}</strong>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Tồn chết:{' '}
                          <strong className="text-[#b91c1c]">{slowSummary.deadStockItems}</strong>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Bán chậm:{' '}
                          <strong className="text-[#b45309]">{slowSummary.slowStockItems}</strong>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          &gt;90 ngày:{' '}
                          <strong className="text-[#0f172a]">{slowSummary.agedOver90Items}</strong>
                        </span>
                      </div>
                    )}

                    <ul className="space-y-2 text-[12.5px] leading-[1.55]">
                      {analysis.productAndInventoryInsights.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2.5">
                          <span className="mt-[7px] w-1.5 h-1.5 rounded-full bg-[#243b70] shrink-0" />
                          <div className="min-w-0">{renderScannableBullet(item)}</div>
                        </li>
                      ))}
                    </ul>
                  </section>

                  <section className="rounded-xl border border-[#e2e8f0] bg-white p-4 space-y-3">
                    <h3 className="text-[13px] font-extrabold text-[#0f172a]">
                      Tiến độ KPI hoạt động
                    </h3>
                    <ul className="space-y-2 text-[12.5px] leading-[1.55]">
                      {analysis.kpiEvaluation.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2.5">
                          <span className="mt-[7px] w-1.5 h-1.5 rounded-full bg-[#0284c7] shrink-0" />
                          <div className="min-w-0">{renderScannableBullet(item)}</div>
                        </li>
                      ))}
                    </ul>
                  </section>
                </div>

                {/* 5. Action Plan */}
                {analysis.actionPlan.length > 0 && (
                  <section className="rounded-xl border border-[#e2e8f0] bg-white overflow-hidden">
                    <div className="px-4 py-3 border-b border-[#e2e8f0]">
                      <h3 className="text-[13px] font-extrabold text-[#0f172a]">
                        Đề xuất kế hoạch hành động trình Sếp
                      </h3>
                    </div>
                    <div className="divide-y divide-[#eef2f6]">
                      {analysis.actionPlan.map((act, idx) => (
                        <div key={idx} className="px-4 py-3 flex items-start gap-3">
                          <span className="text-[13px] font-extrabold text-[#94a3b8] tabular-nums shrink-0 mt-0.5">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="text-[13px] font-bold text-[#0f172a] leading-snug">
                                {act.action}
                              </span>
                              <span
                                className={`text-[11px] font-bold ${
                                  act.priority === 'high' ? 'text-[#dc2626]' : 'text-[#243b70]'
                                }`}
                              >
                                ({act.priority === 'high' ? 'Ưu tiên cao' : 'Đề xuất'})
                              </span>
                            </div>
                            <p className="text-[12px] text-[#64748b] leading-relaxed">
                              Kỳ vọng: {act.expectedImpact}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
};
