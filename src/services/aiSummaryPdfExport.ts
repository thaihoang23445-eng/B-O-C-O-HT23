import type { Content, TDocumentDefinitions, TableCell } from 'pdfmake/interfaces';
import { getTodayVN } from './sheetsApi';
import { formatDecimalVN, formatPctVN, formatShortVND } from '../data/ht23ReportData';
import {
  type SummaryAiAnalysisResult,
  type SummaryAiBossBrief,
  type SummaryAiSnapshot,
} from './summaryAiApi';
import { getPdfMakeRuntime } from './pdfExport';

const NAVY = '#243b70';
const SLATE_900 = '#0f172a';
const SLATE_700 = '#334155';
const SLATE_500 = '#64748b';
const BORDER = '#dbe3ee';
const ROW_ALT = '#f8fafc';
const GREEN_TEXT = '#15803d';
const AMBER_TEXT = '#b45309';
const RED_TEXT = '#b91c1c';
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];

const TABLE_LAYOUT = {
  hLineWidth: (i: number, node: { table: { body: unknown[][] } }) =>
    i === 0 || i === 1 || i === node.table.body.length ? 0.75 : 0.45,
  vLineWidth: () => 0.45,
  hLineColor: (i: number) => (i === 1 ? '#94a3b8' : BORDER),
  vLineColor: () => '#e2e8f0',
  paddingLeft: () => 6,
  paddingRight: () => 6,
  paddingTop: () => 4.5,
  paddingBottom: () => 4.5,
};

function sanitizeFileSlug(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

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

function ratingColor(rating: SummaryAiAnalysisResult['overallRating']): string {
  switch (rating) {
    case 'excellent':
      return GREEN_TEXT;
    case 'warning':
      return AMBER_TEXT;
    case 'critical':
      return RED_TEXT;
    default:
      return NAVY;
  }
}

function staffStatusLabel(status: 'top' | 'on_track' | 'needs_support'): {
  label: string;
  color: string;
} {
  if (status === 'top') return { label: 'Dẫn đầu', color: GREEN_TEXT };
  if (status === 'needs_support') return { label: 'Cần đẩy số', color: '#c2410c' };
  return { label: 'Ổn định', color: NAVY };
}

function headerCell(text: string, alignment: 'left' | 'right' | 'center' = 'left'): TableCell {
  return {
    text,
    bold: true,
    fontSize: 8.2,
    color: '#ffffff',
    fillColor: NAVY,
    alignment,
  };
}

function formatBulletParts(text: string): Content {
  const colonIdx = text.indexOf(':');
  if (colonIdx > 2 && colonIdx <= 48) {
    const head = text.slice(0, colonIdx).trim();
    const tail = text.slice(colonIdx + 1).trim();
    if (head && tail) {
      return {
        text: [
          { text: `${head}: `, bold: true, color: SLATE_900 },
          { text: tail, color: SLATE_700 },
        ],
        fontSize: 9,
        lineHeight: 1.38,
        margin: [0, 0, 0, 3],
      };
    }
  }
  return {
    text,
    fontSize: 9,
    color: SLATE_700,
    lineHeight: 1.38,
    margin: [0, 0, 0, 3],
  };
}

function makeSectionHeader(num: string, title: string, accent = NAVY): Content {
  return {
    margin: [0, 11, 0, 5],
    table: {
      widths: ['*'],
      body: [
        [
          {
            text: [
              { text: `${num}  `, bold: true, color: accent },
              { text: title, bold: true, color: SLATE_900 },
            ],
            fontSize: 10.5,
            border: [false, false, false, true],
            borderColor: ['', '', '', accent],
            margin: [0, 0, 0, 3],
          },
        ],
      ],
    },
    layout: {
      hLineWidth: (i: number) => (i === 1 ? 1.2 : 0),
      vLineWidth: () => 0,
      paddingLeft: () => 0,
      paddingRight: () => 0,
      paddingTop: () => 0,
      paddingBottom: () => 2,
    },
  };
}

function resolveBossBriefForPdf(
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

export interface ExportSummaryAiPdfInput {
  monthLabel: string;
  analysis: SummaryAiAnalysisResult;
  snapshot?: SummaryAiSnapshot | null;
}

export async function exportSummaryAiAnalysisPdf(
  input: ExportSummaryAiPdfInput
): Promise<string> {
  const { monthLabel, analysis, snapshot } = input;
  const pdfMake = await getPdfMakeRuntime();

  const rev = snapshot?.storeRevenue;
  const period = snapshot?.period;
  const weeks = snapshot?.weeklyProgress || [];
  const slowSummary = snapshot?.productMix?.slowMovingSummary;
  const bossBrief = resolveBossBriefForPdf(analysis, monthLabel);

  const generatedTimeText = analysis.generatedAt
    ? new Date(analysis.generatedAt).toLocaleString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      })
    : getTodayVN();

  const content: Content[] = [];

  // 1. Executive Header Banner
  content.push({
    table: {
      widths: ['*'],
      body: [
        [
          {
            fillColor: SLATE_900,
            margin: [10, 8, 10, 8],
            stack: [
              {
                text: 'HUY THÀNH JEWELRY · CỬA HÀNG HT23 (102 QUANG TRUNG)',
                fontSize: 7.8,
                bold: true,
                color: '#cbd5e1',
                characterSpacing: 0.6,
              },
              {
                text: `BÁO CÁO PHÂN TÍCH AI — ${monthLabel.toUpperCase()}`,
                fontSize: 15,
                bold: true,
                color: '#ffffff',
                margin: [0, 3, 0, 4],
              },
              {
                text: [
                  { text: 'Đánh giá chung: ', color: '#cbd5e1', fontSize: 8.8 },
                  { text: analysis.overallVerdictLabel, bold: true, color: '#fde68a', fontSize: 8.8 },
                  ...(period
                    ? [
                        { text: '   ·   ', color: '#64748b', fontSize: 8.8 },
                        {
                          text: `Tiến độ thời gian: Ngày ${period.elapsedDays}/${period.daysInMonth}${
                            period.remainingDays > 0 ? ` (còn ${period.remainingDays} ngày)` : ''
                          }`,
                          color: '#e2e8f0',
                          fontSize: 8.8,
                        },
                      ]
                    : []),
                  { text: '   ·   ', color: '#64748b', fontSize: 8.8 },
                  { text: `Tạo lúc: ${generatedTimeText}`, color: '#cbd5e1', fontSize: 8.5 },
                ],
              },
            ],
          },
        ],
      ],
    },
    layout: 'noBorders',
    margin: [0, 0, 0, 8],
  });

  // 2. 4-Column Executive KPI Strip
  if (rev) {
    content.push({
      table: {
        widths: ['*', '*', '*', '*'],
        body: [
          [
            {
              fillColor: ROW_ALT,
              stack: [
                { text: 'TARGET THÁNG', fontSize: 7.2, bold: true, color: SLATE_500 },
                {
                  text: formatShortVND(rev.monthTargetVnd),
                  fontSize: 12,
                  bold: true,
                  color: SLATE_900,
                  margin: [0, 3, 0, 1],
                },
                {
                  text:
                    period && period.remainingDays > 0
                      ? `Hôm nay: ${formatShortVND(rev.todayTargetVnd)}`
                      : 'Kỳ tháng đã khép',
                  fontSize: 7.5,
                  color: SLATE_500,
                },
              ],
            },
            {
              fillColor: ROW_ALT,
              stack: [
                { text: 'THỰC ĐẠT THUẦN', fontSize: 7.2, bold: true, color: SLATE_500 },
                {
                  text: formatShortVND(rev.actualNetVnd),
                  fontSize: 12,
                  bold: true,
                  color: NAVY,
                  margin: [0, 3, 0, 1],
                },
                {
                  text: `Đạt ${formatPctVN(rev.completionPct)} target${
                    rev.missingUntilTodayVnd > 0
                      ? ` · Thiếu ${formatShortVND(rev.missingUntilTodayVnd)}`
                      : ''
                  }`,
                  fontSize: 7.5,
                  bold: true,
                  color: ratingColor(analysis.overallRating),
                },
              ],
            },
            {
              fillColor: ROW_ALT,
              stack: [
                { text: 'DỰ KIẾN (CHƯA ĐƠN)', fontSize: 7.2, bold: true, color: SLATE_500 },
                {
                  text: formatShortVND(rev.projectedMonthEndVnd),
                  fontSize: 12,
                  bold: true,
                  color: SLATE_900,
                  margin: [0, 3, 0, 1],
                },
                {
                  text: `${formatPctVN(rev.projectedPct)} target`,
                  fontSize: 7.5,
                  bold: true,
                  color: SLATE_700,
                },
              ],
            },
            {
              fillColor: ROW_ALT,
              stack: [
                {
                  text: `DỰ KIẾN (+ ${rev.pendingOrdersCount} ĐƠN CHỜ)`,
                  fontSize: 7.2,
                  bold: true,
                  color: SLATE_500,
                },
                {
                  text: formatShortVND(rev.projectedWithOrdersVnd),
                  fontSize: 12,
                  bold: true,
                  color: rev.projectedWithOrdersPct >= 100 ? GREEN_TEXT : AMBER_TEXT,
                  margin: [0, 3, 0, 1],
                },
                {
                  text: `${formatPctVN(rev.projectedWithOrdersPct)} · ${formatShortVND(
                    rev.pendingOrdersValueVnd
                  )} đơn chờ`,
                  fontSize: 7.5,
                  bold: true,
                  color: rev.projectedWithOrdersPct >= 100 ? GREEN_TEXT : AMBER_TEXT,
                },
              ],
            },
          ],
        ],
      },
      layout: TABLE_LAYOUT,
      margin: [0, 0, 0, 8],
    });
  }

  // 3. Executive Summary Callout
  content.push({
    table: {
      widths: ['*'],
      body: [
        [
          {
            fillColor: '#f8faff',
            stack: [
              {
                text: `NHẬN ĐỊNH ĐIỀU HÀNH · ${analysis.overallVerdictLabel.toUpperCase()}`,
                fontSize: 7.8,
                bold: true,
                color: ratingColor(analysis.overallRating),
                margin: [0, 0, 0, 3],
              },
              {
                text: analysis.executiveSummary,
                fontSize: 9.4,
                color: SLATE_900,
                lineHeight: 1.42,
              },
            ],
          },
        ],
      ],
    },
    layout: TABLE_LAYOUT,
    margin: [0, 0, 0, 4],
  });

  // 4. Weekly Revenue Progress Table
  if (weeks.length > 0) {
    content.push(makeSectionHeader('1.', 'Tiến độ doanh thu theo tuần'));
    const weekBody: TableCell[][] = [
      [
        headerCell('Tuần'),
        headerCell('Khoảng ngày'),
        headerCell('Thực đạt', 'right'),
        headerCell('Target tuần', 'right'),
        headerCell('% Đạt', 'right'),
        headerCell('Chênh lệch', 'right'),
      ],
      ...weeks.map((w, idx) => {
        const fill = idx % 2 === 1 ? ROW_ALT : undefined;
        const pctColor =
          w.completionPct >= 100
            ? GREEN_TEXT
            : w.completionPct >= 75
              ? NAVY
              : '#c2410c';
        return [
          { text: w.label, bold: true, fontSize: 8.5, color: SLATE_900, fillColor: fill },
          { text: w.range || '—', fontSize: 8.3, color: SLATE_500, fillColor: fill },
          {
            text: formatShortVND(w.actualVnd),
            alignment: 'right' as const,
            bold: true,
            fontSize: 8.5,
            color: SLATE_900,
            fillColor: fill,
          },
          {
            text: formatShortVND(w.targetVnd),
            alignment: 'right' as const,
            fontSize: 8.5,
            color: SLATE_700,
            fillColor: fill,
          },
          {
            text: formatPctVN(w.completionPct),
            alignment: 'right' as const,
            bold: true,
            fontSize: 8.5,
            color: pctColor,
            fillColor: fill,
          },
          {
            text:
              w.missingVnd > 0
                ? `Thiếu ${formatShortVND(w.missingVnd)}`
                : w.actualVnd > 0
                  ? 'Đạt / Vượt'
                  : '—',
            alignment: 'right' as const,
            fontSize: 8.3,
            bold: w.missingVnd <= 0 && w.actualVnd > 0,
            color: w.missingVnd > 0 ? '#c2410c' : GREEN_TEXT,
            fillColor: fill,
          },
        ];
      }),
    ];
    content.push({
      table: {
        headerRows: 1,
        dontBreakRows: true,
        widths: [58, '*', 72, 72, 48, 86],
        body: weekBody,
      },
      layout: TABLE_LAYOUT,
    });
  }

  // 5. Highlights & Risks (2 columns)
  if (analysis.highlights.length > 0 || analysis.risksAndGaps.length > 0) {
    content.push(makeSectionHeader('2.', 'Điểm sáng nổi bật & Điểm nghẽn cần xử lý'));
    content.push({
      columnGap: 14,
      columns: [
        {
          width: '50%',
          stack: [
            {
              text: 'ĐIỂM SÁNG NỔI BẬT',
              fontSize: 8.2,
              bold: true,
              color: GREEN_TEXT,
              margin: [0, 0, 0, 4],
            },
            {
              ul: analysis.highlights.map((item) => formatBulletParts(item)),
              color: GREEN_TEXT,
            },
          ],
        },
        {
          width: '50%',
          stack: [
            {
              text: 'ĐIỂM NGHẼN & RỦI RO',
              fontSize: 8.2,
              bold: true,
              color: '#c2410c',
              margin: [0, 0, 0, 4],
            },
            {
              ul: analysis.risksAndGaps.map((item) => formatBulletParts(item)),
              color: '#c2410c',
            },
          ],
        },
      ],
    });
  }

  // 6. Staff Performance Table
  const perfList = snapshot?.staffPerformance || [];
  const evalList = analysis.staffEvaluation || [];
  const staffMerged =
    perfList.length > 0
      ? perfList.map((perf) => {
          const keyFull = normalizeStaffKey(perf.name);
          const keyShort = normalizeStaffKey(perf.shortName);
          const matched = evalList.find((ev) => {
            const evKey = normalizeStaffKey(ev.name);
            return (
              evKey === keyFull ||
              evKey === keyShort ||
              evKey.endsWith(` ${keyShort}`) ||
              keyFull.includes(evKey)
            );
          });
          const status: 'top' | 'on_track' | 'needs_support' =
            matched?.status ||
            (perf.projectedWithOrdersPct >= 100
              ? 'top'
              : perf.projectedWithOrdersPct >= 80
                ? 'on_track'
                : 'needs_support');
          return {
            name: perf.name,
            status,
            actualText: `${formatShortVND(perf.monthActualVnd)} (${formatPctVN(perf.monthPct)})`,
            projText: formatPctVN(perf.projectedWithOrdersPct),
            metricsText: [
              perf.aovVnd > 0 ? `AOV ${formatShortVND(perf.aovVnd)}` : '',
              perf.ipt > 0 ? `IPT ${formatDecimalVN(perf.ipt)}` : '',
            ]
              .filter(Boolean)
              .join(' · '),
            summary: matched?.summary || '',
          };
        })
      : evalList.map((ev) => ({
          name: ev.name,
          status: ev.status,
          actualText: '—',
          projText: '—',
          metricsText: '',
          summary: ev.summary,
        }));

  if (staffMerged.length > 0) {
    content.push(makeSectionHeader('3.', 'Hiệu suất nhân sự & Nhận xét từng nhân viên'));
    const staffBody: TableCell[][] = [
      [
        headerCell('Nhân viên'),
        headerCell('Đánh giá', 'center'),
        headerCell('Thực đạt', 'right'),
        headerCell('DK+đơn', 'right'),
        headerCell('Nhận xét điều hành'),
      ],
      ...staffMerged.map((st, idx) => {
        const fill = idx % 2 === 1 ? ROW_ALT : undefined;
        const badge = staffStatusLabel(st.status);
        const detailLines = [st.summary, st.metricsText ? `Chỉ số: ${st.metricsText}` : '']
          .filter(Boolean)
          .join('\n');
        return [
          { text: st.name, bold: true, fontSize: 8.3, color: SLATE_900, fillColor: fill },
          {
            text: badge.label,
            alignment: 'center' as const,
            bold: true,
            fontSize: 8,
            color: badge.color,
            fillColor: fill,
          },
          {
            text: st.actualText,
            alignment: 'right' as const,
            fontSize: 8,
            color: SLATE_900,
            fillColor: fill,
          },
          {
            text: st.projText,
            alignment: 'right' as const,
            bold: true,
            fontSize: 8,
            color: st.status === 'top' ? GREEN_TEXT : SLATE_900,
            fillColor: fill,
          },
          {
            text: detailLines || '—',
            fontSize: 8.1,
            color: SLATE_700,
            lineHeight: 1.32,
            fillColor: fill,
          },
        ];
      }),
    ];

    content.push({
      table: {
        headerRows: 1,
        dontBreakRows: true,
        widths: [86, 52, 74, 42, '*'],
        body: staffBody,
      },
      layout: TABLE_LAYOUT,
    });
  }

  // 7. Products/Inventory + KPI Activity
  if (
    analysis.productAndInventoryInsights.length > 0 ||
    analysis.kpiEvaluation.length > 0
  ) {
    content.push(makeSectionHeader('4.', 'Cơ cấu sản phẩm, Tồn kho & Tiến độ KPI'));
    if (slowSummary?.hasData) {
      content.push({
        text: [
          { text: 'Tổng quan tồn kho (không tính 24K, 0K & Bạc): ', bold: true, color: SLATE_900 },
          { text: `Tổng tồn ${slowSummary.totalStockItems ?? 0} SP · `, color: SLATE_700 },
          { text: `Tồn chết ${slowSummary.deadStockItems ?? 0} SP`, bold: true, color: RED_TEXT },
          { text: ` · Bán chậm ${slowSummary.slowStockItems ?? 0} SP · `, color: AMBER_TEXT },
          { text: `Tồn > 90 ngày: ${slowSummary.agedOver90Items ?? 0} SP`, color: SLATE_700 },
        ],
        fontSize: 8.5,
        margin: [0, 0, 0, 6],
      });
    }
    content.push({
      columnGap: 14,
      columns: [
        {
          width: '50%',
          stack: [
            {
              text: 'SẢN PHẨM & TỒN KHO',
              fontSize: 8.2,
              bold: true,
              color: NAVY,
              margin: [0, 0, 0, 4],
            },
            {
              ul: analysis.productAndInventoryInsights.map((item) => formatBulletParts(item)),
              color: NAVY,
            },
          ],
        },
        {
          width: '50%',
          stack: [
            {
              text: 'TIẾN ĐỘ KPI HOẠT ĐỘNG',
              fontSize: 8.2,
              bold: true,
              color: '#0369a1',
              margin: [0, 0, 0, 4],
            },
            {
              ul: analysis.kpiEvaluation.map((item) => formatBulletParts(item)),
              color: '#0369a1',
            },
          ],
        },
      ],
    });
  }

  // 8. Action Plan
  if (analysis.actionPlan.length > 0) {
    content.push(makeSectionHeader('5.', 'Đề xuất kế hoạch hành động trình Sếp'));
    const actionBody: TableCell[][] = [
      [
        headerCell('#', 'center'),
        headerCell('Mức độ', 'center'),
        headerCell('Hành động cụ thể'),
        headerCell('Kỳ vọng tác động'),
      ],
      ...analysis.actionPlan.map((act, idx) => {
        const fill = idx % 2 === 1 ? ROW_ALT : undefined;
        const isHigh = act.priority === 'high';
        return [
          {
            text: String(idx + 1).padStart(2, '0'),
            alignment: 'center' as const,
            bold: true,
            fontSize: 8.4,
            color: SLATE_500,
            fillColor: fill,
          },
          {
            text: isHigh ? 'Ưu tiên cao' : 'Đề xuất',
            alignment: 'center' as const,
            bold: true,
            fontSize: 8,
            color: isHigh ? RED_TEXT : NAVY,
            fillColor: fill,
          },
          {
            text: act.action,
            bold: true,
            fontSize: 8.5,
            color: SLATE_900,
            lineHeight: 1.34,
            fillColor: fill,
          },
          {
            text: act.expectedImpact,
            fontSize: 8.3,
            color: SLATE_700,
            lineHeight: 1.34,
            fillColor: fill,
          },
        ];
      }),
    ];

    content.push({
      table: {
        headerRows: 1,
        dontBreakRows: true,
        widths: [22, 56, '*', 160],
        body: actionBody,
      },
      layout: TABLE_LAYOUT,
    });
  }

  // 9. Executive Briefing Memo (Bản trình bày gửi Sếp)
  content.push({
    pageBreak: 'before',
    stack: [
      {
        table: {
          widths: ['*'],
          body: [
            [
              {
                fillColor: NAVY,
                margin: [10, 7, 10, 7],
                stack: [
                  {
                    text: `HUY THÀNH JEWELRY · HT23 · ${monthLabel.toUpperCase()}`,
                    fontSize: 7.8,
                    bold: true,
                    color: '#cbd5e1',
                  },
                  {
                    text: 'BẢN TRÌNH BÀY GỬI BAN GIÁM ĐỐC',
                    fontSize: 13.5,
                    bold: true,
                    color: '#ffffff',
                    margin: [0, 2, 0, 0],
                  },
                ],
              },
            ],
          ],
        },
        layout: 'noBorders',
        margin: [0, 0, 0, 10],
      },
      {
        text: bossBrief.greeting,
        fontSize: 9.5,
        color: SLATE_700,
        lineHeight: 1.45,
        margin: [0, 0, 0, 5],
      },
      {
        text: bossBrief.headline,
        fontSize: 9.8,
        bold: true,
        color: SLATE_900,
        lineHeight: 1.45,
        margin: [0, 0, 0, 10],
      },
      ...bossBrief.sections.flatMap((section, sIdx): Content[] => {
        const roman = ROMAN[sIdx] || String(sIdx + 1);
        return [
          {
            text: `${roman}. ${section.title.toUpperCase()}`,
            fontSize: 9.3,
            bold: true,
            color: NAVY,
            margin: [0, 6, 0, 4],
          },
          {
            ul: section.bullets.map((b) => formatBulletParts(b)),
            color: NAVY,
            margin: [4, 0, 0, 4],
          },
        ];
      }),
      {
        text: bossBrief.closing,
        fontSize: 9.3,
        italics: true,
        color: SLATE_700,
        lineHeight: 1.45,
        margin: [0, 10, 0, 0],
      },
    ],
  });

  const docDefinition: TDocumentDefinitions = {
    pageSize: 'A4',
    pageOrientation: 'portrait',
    pageMargins: [28, 28, 28, 34],
    defaultStyle: {
      font: 'Roboto',
      fontSize: 9,
      color: SLATE_900,
    },
    info: {
      title: `Báo cáo Phân tích AI HT23 - ${monthLabel}`,
      author: 'Huy Thành Jewelry HT23',
      subject: `Phân tích điều hành báo cáo tổng hợp ${monthLabel}`,
    },
    footer: (currentPage: number, pageCount: number) => ({
      margin: [28, 8, 28, 0],
      columns: [
        {
          text: `Huy Thành Jewelry HT23 · Báo cáo Phân tích AI (${monthLabel})`,
          fontSize: 7.5,
          color: SLATE_500,
        },
        {
          text: `Trang ${currentPage}/${pageCount}`,
          alignment: 'right',
          fontSize: 7.5,
          color: SLATE_500,
        },
      ],
    }),
    content,
  };

  const slug = sanitizeFileSlug(monthLabel) || getTodayVN();
  const fileName = `Phan_Tich_AI_HT23_${slug}.pdf`;
  await pdfMake.createPdf(docDefinition).download(fileName);
  return fileName;
}
