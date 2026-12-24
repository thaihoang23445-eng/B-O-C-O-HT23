import type { Content, TDocumentDefinitions, TableCell } from 'pdfmake/interfaces';
import type { OrderRecord } from '../types/order';
import { formatVND, getTodayVN } from './sheetsApi';
import { formatDecimalVN, formatPctVN, formatShortVND } from '../data/ht23ReportData';
import {
  formatMonthLabelVN,
  isAllowedSlowMovingGroup,
  isExcludedSlowMovingSilver,
  isExcludedTop3mItem,
  normalizeKpiChecklistRow,
  type HT23ReportData,
} from './reportApi';
import {
  computeBonusKpiCountsForRowTitleInMonth,
  computeTikTokPostCountsByStaff,
  resolveBonusMonthInfo,
  sanitizeBonusDataForReports,
  type LiveBonusData,
} from './bonusApi';
import {
  BONUS_KPI_SHORT_STAFF,
  BONUS_STAFF_LIST,
  computeBillReward,
} from '../data/bonusReportData';
import { isExcludedFromReportsStaff } from '../types/auth';

export interface ExportCombinedReportPdfInput {
  reportData: HT23ReportData;
  bonusData: LiveBonusData;
  orders: OrderRecord[];
  exportedBy?: string;
  monthId?: string;
  bonusMonthOverride?: string | null;
}

const NAVY = '#243b70';
const NAVY_DARK = '#16274f';
const NAVY_SOFT = '#eef3fb';
const SLATE_900 = '#0f172a';
const SLATE_700 = '#334155';
const SLATE_500 = '#64748b';
const BORDER = '#cbd5e1';
const BORDER_LIGHT = '#e2e8f0';
const ROW_ALT = '#f8fafc';
const GREEN_BG = '#dcfce7';
const GREEN_TEXT = '#15803d';
const RED_BG = '#fee2e2';
const RED_TEXT = '#b91c1c';
const PURPLE_ACCENT = '#6d28d9';
const PURPLE_SOFT = '#f5f3ff';

function extractPerStaffTarget(targetDesc: string): number | null {
  if (!targetDesc) return null;
  const match = targetDesc.match(
    /(\d+(?:[.,]\d+)?)\s*[^\n/]*?\/\s*(?:1\s*)?(?:nv|nhân\s*viên)\b/i
  );
  if (!match) return null;
  const val = Number(match[1].replace(',', '.'));
  return Number.isFinite(val) && val > 0 ? val : null;
}

function formatNowVN(): string {
  try {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return `${get('hour')}:${get('minute')} · ${get('day')}/${get('month')}/${get('year')}`;
  } catch {
    return new Date().toLocaleString('vi-VN');
  }
}

function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function getShortName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  return parts[parts.length - 1] || fullName;
}

function formatDateDMY(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso || '—';
  return `${m[3]}/${m[2]}/${m[1]}`;
}

const CLEAN_TABLE_LAYOUT = {
  hLineWidth: (i: number, node: { table: { body: unknown[][] } }) =>
    i === 0 || i === 1 || i === node.table.body.length ? 0.8 : 0.4,
  vLineWidth: () => 0.4,
  hLineColor: (i: number) => (i === 0 || i === 1 ? NAVY : BORDER_LIGHT),
  vLineColor: () => BORDER_LIGHT,
  paddingLeft: () => 5,
  paddingRight: () => 5,
  paddingTop: () => 4,
  paddingBottom: () => 4,
};

const COMPACT_TABLE_LAYOUT = {
  hLineWidth: (i: number, node: { table: { body: unknown[][] } }) =>
    i === 0 || i === 1 || i === node.table.body.length ? 0.7 : 0.35,
  vLineWidth: () => 0.35,
  hLineColor: (i: number) => (i === 0 || i === 1 ? NAVY : BORDER_LIGHT),
  vLineColor: () => BORDER_LIGHT,
  paddingLeft: () => 3,
  paddingRight: () => 3,
  paddingTop: () => 3.5,
  paddingBottom: () => 3.5,
};

function makeSectionTitle(
  num: string,
  title: string,
  subtitle?: string,
  accent = NAVY,
  pageBreakBefore = false
): Content {
  return {
    ...(pageBreakBefore ? { pageBreak: 'before' as const } : {}),
    margin: [0, pageBreakBefore ? 2 : 10, 0, 5],
    unbreakable: true,
    columns: [
      {
        width: 4,
        canvas: [{ type: 'rect', x: 0, y: 1, w: 3.5, h: subtitle ? 23 : 13, color: accent, r: 1.5 }],
      },
      {
        width: '*',
        margin: [6, 0, 0, 0],
        stack: [
          {
            text: `${num}  ${title}`,
            fontSize: 10.5,
            bold: true,
            color: SLATE_900,
          },
          ...(subtitle
            ? [
                {
                  text: subtitle,
                  fontSize: 7.5,
                  color: SLATE_500,
                  margin: [0, 1, 0, 0] as [number, number, number, number],
                },
              ]
            : []),
        ],
      },
    ],
  };
}

/**
 * Flows each section's heading and content continuously right after the previous section,
 * avoiding forced page breaks and large empty gaps between sections.
 */
function makeSectionBlock(
  titleBlock: Content,
  bodyContent: Content | Content[],
  _rowCount: number
): Content {
  const bodyItems = Array.isArray(bodyContent) ? bodyContent : [bodyContent];
  return {
    stack: [titleBlock, ...bodyItems],
  };
}

function makePartBanner(
  partLabel: string,
  title: string,
  subtitle: string,
  bgColor: string,
  pageBreakBefore = false
): Content {
  return {
    ...(pageBreakBefore ? { pageBreak: 'before' as const } : {}),
    margin: [0, pageBreakBefore ? 0 : 2, 0, 8],
    table: {
      widths: ['*'],
      body: [
        [
          {
            fillColor: bgColor,
            margin: [10, 8, 10, 8],
            columns: [
              {
                width: '*',
                stack: [
                  {
                    text: partLabel,
                    fontSize: 7.5,
                    bold: true,
                    color: '#cbd5e1',
                    characterSpacing: 0.8,
                  },
                  {
                    text: title,
                    fontSize: 14,
                    bold: true,
                    color: '#ffffff',
                    margin: [0, 2, 0, 0],
                  },
                ],
              },
              {
                width: 'auto',
                alignment: 'right',
                stack: [
                  {
                    text: subtitle,
                    fontSize: 8,
                    color: '#e2e8f0',
                    margin: [0, 10, 0, 0],
                  },
                ],
              },
            ],
          },
        ],
      ],
    },
    layout: 'noBorders',
  };
}

function headerCell(text: string, alignment: 'left' | 'center' | 'right' = 'left'): TableCell {
  return {
    text,
    bold: true,
    fontSize: 7.5,
    color: '#ffffff',
    fillColor: NAVY,
    alignment,
  };
}

function buildPendingByStaff(
  reportData: HT23ReportData,
  orders: OrderRecord[]
): { totalPending: number; byStaffName: Map<string, number> } {
  const byStaffName = new Map<string, number>();
  const unreturned = orders.filter((o) => !o.traHang);

  if (unreturned.length === 0) {
    let fallbackTotal = 0;
    for (const st of reportData.staff) {
      const v = st.pendingOrdersValue || 0;
      byStaffName.set(normalizeName(st.name), v);
      fallbackTotal += v;
    }
    return { totalPending: fallbackTotal, byStaffName };
  }

  for (const st of reportData.staff) {
    byStaffName.set(normalizeName(st.name), 0);
  }

  let totalPending = 0;
  for (const order of unreturned) {
    const val = Number(order.tongTien) || 0;
    totalPending += val;
    const orderStaffNorm = normalizeName(order.nhanVien || '');
    const orderShortNorm = normalizeName(getShortName(order.nhanVien || ''));
    const matched = reportData.staff.find((st) => {
      const fullNorm = normalizeName(st.name);
      const shortNorm = normalizeName(st.shortName || getShortName(st.name));
      return (
        (orderStaffNorm && fullNorm === orderStaffNorm) ||
        (orderShortNorm && shortNorm === orderShortNorm)
      );
    });
    if (matched) {
      const key = normalizeName(matched.name);
      byStaffName.set(key, (byStaffName.get(key) || 0) + val);
    }
  }
  return { totalPending, byStaffName };
}

function buildDocumentDefinition({
  reportData: rawReportData,
  bonusData: rawBonusData,
  orders,
  exportedBy,
  monthId,
  bonusMonthOverride,
}: ExportCombinedReportPdfInput): TDocumentDefinitions {
  const keptStaffIndices: number[] = [];
  rawReportData.staff.forEach((st, idx) => {
    if (!isExcludedFromReportsStaff(undefined, st.name)) {
      keptStaffIndices.push(idx);
    }
  });
  const staffFiltered = keptStaffIndices.length !== rawReportData.staff.length;
  const reportData: HT23ReportData = staffFiltered
    ? {
        ...rawReportData,
        staff: keptStaffIndices.map((idx) => rawReportData.staff[idx]),
        kpiShortNames:
          rawReportData.kpiShortNames.length === rawReportData.staff.length
            ? keptStaffIndices.map((idx) => rawReportData.kpiShortNames[idx])
            : keptStaffIndices.map((idx) => rawReportData.staff[idx].shortName),
        kpiChecklist: rawReportData.kpiChecklist.map((row) => {
          const norm = normalizeKpiChecklistRow(row);
          if (norm.counts.length !== rawReportData.staff.length) return norm;
          const counts = keptStaffIndices.map((idx) => norm.counts[idx] ?? 0);
          const driveFolders = keptStaffIndices.map((idx) => norm.driveFolders[idx] ?? null);
          return {
            ...norm,
            counts,
            total: counts.reduce((s, v) => s + v, 0),
            driveFolders,
          };
        }),
      }
    : rawReportData;

  const bonusData = sanitizeBonusDataForReports(rawBonusData);

  const exportedAt = formatNowVN();
  const targetMonthId = monthId || reportData.monthId || '';
  const bonusMonthInfo = resolveBonusMonthInfo(bonusData, bonusMonthOverride);
  const staffCount = reportData.staff.length || 5;
  const staffMonthlyTarget = Math.round(reportData.storeMonthTarget / staffCount);
  const pendingSummary = buildPendingByStaff(reportData, orders);
  const isAhead = reportData.storeMissingUntilToday < 0;

  const content: Content[] = [];

  // ==================== PART I: BÁO CÁO TỔNG HỢP ====================
  content.push(
    makePartBanner(
      'PHẦN I · BÁO CÁO TỔNG HỢP CỬA HÀNG',
      reportData.title || 'BÁO CÁO TỔNG HỢP HT23',
      `Xuất lúc: ${exportedAt}${exportedBy ? `  |  Người xuất: ${exportedBy}` : ''}`,
      NAVY_DARK,
      false
    )
  );

  // 1. Executive KPI Cards Row
  const kpiCards: TableCell[] = [
    {
      fillColor: NAVY_SOFT,
      margin: [7, 6, 7, 6],
      stack: [
        { text: 'TARGET THÁNG', fontSize: 6.8, bold: true, color: SLATE_500 },
        { text: formatShortVND(reportData.storeMonthTarget), fontSize: 13, bold: true, color: NAVY_DARK, margin: [0, 2, 0, 1] },
        { text: formatVND(reportData.storeMonthTarget), fontSize: 6.8, color: SLATE_500 },
      ],
    },
    {
      fillColor: '#eff6ff',
      margin: [7, 6, 7, 6],
      stack: [
        { text: 'THỰC ĐẠT HIỆN TẠI', fontSize: 6.8, bold: true, color: '#1d4ed8' },
        { text: formatShortVND(reportData.storeActual), fontSize: 13, bold: true, color: NAVY, margin: [0, 2, 0, 1] },
        {
          text: `Đạt ${formatPctVN(reportData.storeCompletionPct)} chỉ tiêu tháng`,
          fontSize: 7,
          bold: true,
          color: reportData.storeCompletionPct >= 100 ? GREEN_TEXT : '#1d4ed8',
        },
      ],
    },
    {
      fillColor: ROW_ALT,
      margin: [7, 6, 7, 6],
      stack: [
        { text: 'DỰ KIẾN CUỐI THÁNG', fontSize: 6.8, bold: true, color: SLATE_500 },
        { text: formatPctVN(reportData.storeProjectedPct), fontSize: 13, bold: true, color: reportData.storeProjectedPct >= 100 ? GREEN_TEXT : SLATE_900, margin: [0, 2, 0, 1] },
        { text: `≈ ${formatShortVND(reportData.storeProjectedRevenue)}`, fontSize: 7, color: SLATE_700 },
      ],
    },
    {
      fillColor: PURPLE_SOFT,
      margin: [7, 6, 7, 6],
      stack: [
        { text: 'DỰ KIẾN KÈM HÀNG ĐẶT', fontSize: 6.8, bold: true, color: PURPLE_ACCENT },
        { text: formatPctVN(reportData.storeProjectedWithOrdersPct), fontSize: 13, bold: true, color: PURPLE_ACCENT, margin: [0, 2, 0, 1] },
        { text: `Hàng đặt chưa trả: ${formatShortVND(pendingSummary.totalPending)}`, fontSize: 7, color: SLATE_700 },
      ],
    },
    {
      fillColor: isAhead ? GREEN_BG : '#fff7ed',
      margin: [7, 6, 7, 6],
      stack: [
        { text: isAhead ? 'VƯỢT TIẾN ĐỘ ĐẾN HÔM NAY' : 'CÒN THIẾU ĐẾN HÔM NAY', fontSize: 6.8, bold: true, color: isAhead ? GREEN_TEXT : '#c2410c' },
        {
          text: `${isAhead ? '+' : ''}${formatShortVND(Math.abs(reportData.storeMissingUntilToday))}`,
          fontSize: 13,
          bold: true,
          color: isAhead ? GREEN_TEXT : RED_TEXT,
          margin: [0, 2, 0, 1],
        },
        { text: `Target hôm nay: ${formatShortVND(reportData.storeTodayTarget)}`, fontSize: 7, color: SLATE_700 },
      ],
    },
  ];

  content.push({
    margin: [0, 0, 0, 6],
    table: {
      widths: ['*', '*', '*', '*', '*'],
      body: [kpiCards],
    },
    layout: {
      hLineWidth: () => 0.6,
      vLineWidth: () => 0.6,
      hLineColor: () => BORDER,
      vLineColor: () => '#ffffff',
      paddingLeft: () => 0,
      paddingRight: () => 0,
      paddingTop: () => 0,
      paddingBottom: () => 0,
    },
  });

  // 2. Weekly Target Progress Table (4 Weeks)
  const weeklyBody: TableCell[][] = [
    [
      headerCell('Tuần'),
      headerCell('Target tuần', 'right'),
      headerCell('Thực đạt', 'right'),
      headerCell('% Hoàn thành', 'right'),
      headerCell('Dự kiến đạt', 'right'),
      headerCell('Còn thiếu / Vượt', 'right'),
    ],
  ];

  let wkSumTarget = 0;
  let wkSumActual = 0;
  let wkSumProjected = 0;

  reportData.weeklyTargets.forEach((wk, idx) => {
    const pct = wk.target > 0 ? (wk.actual / wk.target) * 100 : 0;
    const exceeded = wk.missing < 0;
    wkSumTarget += wk.target;
    wkSumActual += wk.actual;
    wkSumProjected += wk.projected;
    const fill = idx % 2 === 1 ? ROW_ALT : undefined;
    const mStr = String(reportData.month || 1).padStart(2, '0');
    let rangeSuffix = '';
    if (wk.startIso && wk.endIso) {
      const [, sm, sd] = wk.startIso.split('-');
      const [, em, ed] = wk.endIso.split('-');
      rangeSuffix =
        sm === em ? ` (${sd}–${ed}/${em})` : ` (${sd}/${sm}–${ed}/${em})`;
    } else if (Number.isFinite(wk.startDay) && Number.isFinite(wk.endDay) && wk.startDay > 0) {
      rangeSuffix = ` (${String(wk.startDay).padStart(2, '0')}–${String(wk.endDay).padStart(2, '0')}/${mStr})`;
    }
    weeklyBody.push([
      { text: `${wk.label || `TUẦN ${idx + 1}`}${rangeSuffix}`, bold: true, fontSize: 7.8, color: SLATE_900, fillColor: fill },
      { text: formatVND(wk.target), alignment: 'right', fontSize: 8, color: SLATE_700, fillColor: fill },
      { text: wk.actual > 0 ? formatVND(wk.actual) : '0 đ', alignment: 'right', bold: true, fontSize: 8, color: NAVY, fillColor: fill },
      {
        text: formatPctVN(pct),
        alignment: 'right',
        bold: true,
        fontSize: 8,
        color: pct >= 100 ? GREEN_TEXT : pct > 0 ? NAVY : SLATE_500,
        fillColor: pct >= 100 ? GREEN_BG : fill,
      },
      { text: wk.projected > 0 ? formatVND(wk.projected) : '0 đ', alignment: 'right', fontSize: 8, color: SLATE_700, fillColor: fill },
      {
        text: exceeded ? `+${formatVND(Math.abs(wk.missing))}` : formatVND(wk.missing),
        alignment: 'right',
        bold: true,
        fontSize: 8,
        color: exceeded ? GREEN_TEXT : RED_TEXT,
        fillColor: fill,
      },
    ]);
  });

  const wkTotalMissing = wkSumTarget - wkSumActual;
  weeklyBody.push([
    { text: `TỔNG ${reportData.weeklyTargets.length} TUẦN`, bold: true, fontSize: 8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: formatVND(wkSumTarget), alignment: 'right', bold: true, fontSize: 8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: formatVND(wkSumActual), alignment: 'right', bold: true, fontSize: 8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    {
      text: formatPctVN(wkSumTarget > 0 ? (wkSumActual / wkSumTarget) * 100 : 0),
      alignment: 'right',
      bold: true,
      fontSize: 8,
      color: NAVY_DARK,
      fillColor: NAVY_SOFT,
    },
    { text: formatVND(wkSumProjected), alignment: 'right', bold: true, fontSize: 8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    {
      text: wkTotalMissing < 0 ? `+${formatVND(Math.abs(wkTotalMissing))}` : formatVND(wkTotalMissing),
      alignment: 'right',
      bold: true,
      fontSize: 8,
      color: wkTotalMissing < 0 ? GREEN_TEXT : RED_TEXT,
      fillColor: NAVY_SOFT,
    },
  ]);

  content.push(
    makeSectionBlock(
      makeSectionTitle('1.', 'Chỉ tiêu Doanh số theo Tuần', 'Tiến độ thực đạt, dự kiến và mức chênh lệch từng tuần trong tháng'),
      {
        table: {
          headerRows: 1,
          dontBreakRows: true,
          keepWithHeaderRows: 1,
          widths: [115, '*', '*', 75, '*', '*'],
          body: weeklyBody,
        },
        layout: CLEAN_TABLE_LAYOUT,
      },
      weeklyBody.length
    )
  );

  // 3. Consolidated Staff Performance (Sales, Target, Projection, Pending Orders, AOV, IPT)
  const sortedStaff = [...reportData.staff].sort((a, b) => b.monthActual - a.monthActual);

  const staffPerfBody: TableCell[][] = [
    [
      headerCell('#', 'center'),
      headerCell('Nhân viên'),
      headerCell('Thực đạt', 'right'),
      headerCell('Target tháng', 'right'),
      headerCell('% Đạt', 'right'),
      headerCell('Dự kiến', 'right'),
      headerCell('DK + Hàng đặt', 'right'),
      headerCell('Hàng đặt chưa trả', 'right'),
      headerCell('AOV HT / Tuần', 'right'),
      headerCell('IPT HT / Tuần', 'right'),
    ],
  ];

  sortedStaff.forEach((st, idx) => {
    const target = st.monthTarget || staffMonthlyTarget;
    const pct = st.monthPct > 0 ? st.monthPct : target > 0 ? (st.monthActual / target) * 100 : 0;
    const pendingVal = pendingSummary.byStaffName.get(normalizeName(st.name)) || 0;
    const fill = idx % 2 === 1 ? ROW_ALT : undefined;
    staffPerfBody.push([
      { text: String(idx + 1), alignment: 'center', bold: true, fontSize: 7.5, color: idx === 0 ? NAVY : SLATE_500, fillColor: fill },
      { text: st.name, bold: true, fontSize: 8, color: SLATE_900, fillColor: fill },
      { text: formatVND(st.monthActual), alignment: 'right', bold: true, fontSize: 7.8, color: NAVY, fillColor: fill },
      { text: formatVND(target), alignment: 'right', fontSize: 7.5, color: SLATE_500, fillColor: fill },
      {
        text: formatPctVN(pct),
        alignment: 'right',
        bold: true,
        fontSize: 7.8,
        color: pct >= 100 ? GREEN_TEXT : SLATE_900,
        fillColor: pct >= 100 ? GREEN_BG : fill,
      },
      {
        text: formatPctVN(st.projectedPct),
        alignment: 'right',
        bold: true,
        fontSize: 7.8,
        color: st.projectedPct >= 100 ? GREEN_TEXT : SLATE_700,
        fillColor: fill,
      },
      {
        text: formatPctVN(st.projectedWithOrdersPct),
        alignment: 'right',
        bold: true,
        fontSize: 7.8,
        color: PURPLE_ACCENT,
        fillColor: fill,
      },
      {
        text: pendingVal > 0 ? formatVND(pendingVal) : '0 đ',
        alignment: 'right',
        fontSize: 7.5,
        color: SLATE_700,
        fillColor: fill,
      },
      {
        text: `${formatShortVND(st.aovCurrent)} / ${formatShortVND(st.aovWeek)}`,
        alignment: 'right',
        fontSize: 7.3,
        color: SLATE_700,
        fillColor: fill,
      },
      {
        text: `${formatDecimalVN(st.iptCurrent)} / ${formatDecimalVN(st.iptWeek)}`,
        alignment: 'right',
        fontSize: 7.3,
        color: SLATE_700,
        fillColor: fill,
      },
    ]);
  });

  // Store total row
  const avgAovCur =
    sortedStaff.length > 0
      ? sortedStaff.reduce((s, st) => s + st.aovCurrent, 0) / sortedStaff.length
      : 0;
  const avgIptCur =
    sortedStaff.length > 0
      ? sortedStaff.reduce((s, st) => s + st.iptCurrent, 0) / sortedStaff.length
      : 0;

  staffPerfBody.push([
    { text: 'Σ', alignment: 'center', bold: true, fontSize: 8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: 'TỔNG / TB CỬA HÀNG', bold: true, fontSize: 8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: formatVND(reportData.storeActual), alignment: 'right', bold: true, fontSize: 8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: formatVND(reportData.storeMonthTarget), alignment: 'right', bold: true, fontSize: 7.8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: formatPctVN(reportData.storeCompletionPct), alignment: 'right', bold: true, fontSize: 8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: formatPctVN(reportData.storeProjectedPct), alignment: 'right', bold: true, fontSize: 8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: formatPctVN(reportData.storeProjectedWithOrdersPct), alignment: 'right', bold: true, fontSize: 8, color: PURPLE_ACCENT, fillColor: NAVY_SOFT },
    { text: formatVND(pendingSummary.totalPending), alignment: 'right', bold: true, fontSize: 7.8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: `TB ${formatShortVND(avgAovCur)}`, alignment: 'right', bold: true, fontSize: 7.3, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: `TB ${formatDecimalVN(avgIptCur)}`, alignment: 'right', bold: true, fontSize: 7.3, color: NAVY_DARK, fillColor: NAVY_SOFT },
  ]);

  content.push(
    makeSectionBlock(
      makeSectionTitle(
        '2.',
        'Bảng Tổng hợp Doanh số, Dự kiến, Hàng đặt & Chỉ số AOV / IPT theo Nhân viên',
        'Xếp hạng theo doanh số thực đạt trong tháng (từ cao đến thấp)'
      ),
      {
        table: {
          headerRows: 1,
          dontBreakRows: true,
          keepWithHeaderRows: 1,
          widths: [18, 112, 76, 74, 44, 46, 52, 72, 74, 56],
          body: staffPerfBody,
        },
        layout: COMPACT_TABLE_LAYOUT,
      },
      staffPerfBody.length
    )
  );

  // 3. Product Groups Matrix by Week + Top Product Groups / Top 3M
  if (reportData.productGroupColumns.length > 0) {
    const cols = reportData.productGroupColumns;
    const pgBody: TableCell[][] = [
      [
        headerCell('Nhân viên'),
        ...cols.map((c) => headerCell(c, 'center')),
        headerCell('Tổng', 'right'),
      ],
    ];

    const colTotals: number[] = cols.map(() => 0);
    let pgGrandTotal = 0;

    reportData.staff.forEach((st, idx) => {
      const fill = idx % 2 === 1 ? ROW_ALT : undefined;
      let rowTotal = 0;
      const cells: TableCell[] = cols.map((c, cIdx) => {
        const val = st.groupCountsWeek[c] || 0;
        rowTotal += val;
        colTotals[cIdx] += val;
        return {
          text: val > 0 ? String(val) : '—',
          alignment: 'center' as const,
          bold: val > 0,
          fontSize: 7.2,
          color: val > 0 ? SLATE_900 : '#94a3b8',
          fillColor: fill,
        };
      });
      pgGrandTotal += rowTotal;
      pgBody.push([
        { text: st.name, bold: true, fontSize: 7.5, color: SLATE_900, fillColor: fill },
        ...cells,
        { text: String(rowTotal), alignment: 'right', bold: true, fontSize: 7.8, color: NAVY, fillColor: fill },
      ]);
    });

    pgBody.push([
      { text: 'TỔNG CỘNG', bold: true, fontSize: 7.5, color: NAVY_DARK, fillColor: NAVY_SOFT },
      ...colTotals.map((t) => ({
        text: t > 0 ? String(t) : '0',
        alignment: 'center' as const,
        bold: true,
        fontSize: 7.3,
        color: NAVY_DARK,
        fillColor: NAVY_SOFT,
      })),
      { text: String(pgGrandTotal), alignment: 'right', bold: true, fontSize: 8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    ]);

    content.push(
      makeSectionBlock(
        makeSectionTitle(
          '3.',
          'Nhóm hàng bán theo Tuần',
          'Số lượng món bán theo từng nhóm sản phẩm của từng nhân viên trong tuần'
        ),
        {
          table: {
            headerRows: 1,
            dontBreakRows: true,
            keepWithHeaderRows: 1,
            widths: [110, ...cols.map(() => '*'), 34],
            body: pgBody,
          },
          layout: COMPACT_TABLE_LAYOUT,
        },
        pgBody.length
      )
    );

    // Full-month per-staff product group matrix (Đầu tháng đến nay / Nguyên tháng)
    const pgMonthBody: TableCell[][] = [
      [
        headerCell('Nhân viên'),
        ...cols.map((c) => headerCell(c, 'center')),
        headerCell('Tổng', 'right'),
      ],
    ];
    const colMonthTotals: number[] = cols.map(() => 0);
    let pgMonthGrandTotal = 0;

    reportData.staff.forEach((st, idx) => {
      const fill = idx % 2 === 1 ? ROW_ALT : undefined;
      let rowTotal = 0;
      const cells: TableCell[] = cols.map((c, cIdx) => {
        const val = st.groupCountsToDate?.[c] || 0;
        rowTotal += val;
        colMonthTotals[cIdx] += val;
        return {
          text: val > 0 ? String(val) : '—',
          alignment: 'center' as const,
          bold: val > 0,
          fontSize: 7.2,
          color: val > 0 ? SLATE_900 : '#94a3b8',
          fillColor: fill,
        };
      });
      pgMonthGrandTotal += rowTotal;
      pgMonthBody.push([
        { text: st.name, bold: true, fontSize: 7.5, color: SLATE_900, fillColor: fill },
        ...cells,
        { text: String(rowTotal), alignment: 'right', bold: true, fontSize: 7.8, color: NAVY, fillColor: fill },
      ]);
    });

    pgMonthBody.push([
      { text: 'TỔNG CỘNG', bold: true, fontSize: 7.5, color: NAVY_DARK, fillColor: NAVY_SOFT },
      ...colMonthTotals.map((t) => ({
        text: t > 0 ? String(t) : '0',
        alignment: 'center' as const,
        bold: true,
        fontSize: 7.3,
        color: NAVY_DARK,
        fillColor: NAVY_SOFT,
      })),
      { text: String(pgMonthGrandTotal), alignment: 'right', bold: true, fontSize: 8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    ]);

    content.push(
      makeSectionBlock(
        makeSectionTitle(
          '3B.',
          'Nhóm hàng bán từ đầu tháng đến nay (Nguyên tháng)',
          'Tổng số lượng món bán lũy kế từ đầu tháng theo từng nhóm sản phẩm của từng nhân viên'
        ),
        {
          table: {
            headerRows: 1,
            dontBreakRows: true,
            keepWithHeaderRows: 1,
            widths: [110, ...cols.map(() => '*'), 34],
            body: pgMonthBody,
          },
          layout: COMPACT_TABLE_LAYOUT,
        },
        pgMonthBody.length
      )
    );

    // Side-by-side summary: Nhóm hàng bán đến hiện tại | Top Nhóm hàng 3T | Top Mã hàng 3T
    const topCurBody: TableCell[][] = [
      [headerCell('Nhóm hàng bán đến HT'), headerCell('SL món', 'right')],
      ...reportData.productGroupsCurrent.slice(0, 8).map((g, i) => [
        { text: g.code, bold: true, fontSize: 7.5, color: SLATE_900, fillColor: i % 2 === 1 ? ROW_ALT : undefined },
        { text: String(g.count), alignment: 'right' as const, bold: true, fontSize: 7.5, color: NAVY, fillColor: i % 2 === 1 ? ROW_ALT : undefined },
      ]),
    ];

    const filteredTopGroups3M = reportData.topGroups3M.filter((g) => !isExcludedTop3mItem(g.code));
    const filteredTopSkus3M = reportData.topSkus3M.filter((g) => !isExcludedTop3mItem(g.code));

    const formatTopMetric = (item: { count: number; revenue?: number }) => {
      if (!item.revenue && item.count >= 100000) {
        return `${item.count.toLocaleString('vi-VN')} đ`;
      }
      const base = `${item.count.toLocaleString('vi-VN')} món`;
      return item.revenue && item.revenue > 0 ? `${base} (${formatShortVND(item.revenue)})` : base;
    };

    const topGroup3mBody: TableCell[][] = [
      [headerCell('Top Nhóm 3T (Nhóm-Vàng-Màu)'), headerCell('SL bán', 'right')],
      ...filteredTopGroups3M.slice(0, 10).map((g, i) => [
        { text: `${i + 1}. ${g.code}`, bold: true, fontSize: 7.5, color: SLATE_900, fillColor: i % 2 === 1 ? ROW_ALT : undefined },
        { text: formatTopMetric(g), alignment: 'right' as const, bold: true, fontSize: 7.2, color: NAVY, fillColor: i % 2 === 1 ? ROW_ALT : undefined },
      ]),
    ];

    const topSku3mBody: TableCell[][] = [
      [headerCell('Top Mã hàng bán chạy 3T'), headerCell('SL bán', 'right')],
      ...filteredTopSkus3M.slice(0, 12).map((g, i) => [
        { text: `${i + 1}. ${g.code}`, bold: true, fontSize: 7.5, color: SLATE_900, fillColor: i % 2 === 1 ? ROW_ALT : undefined },
        { text: formatTopMetric(g), alignment: 'right' as const, bold: true, fontSize: 7.2, color: PURPLE_ACCENT, fillColor: i % 2 === 1 ? ROW_ALT : undefined },
      ]),
    ];

    content.push({
      margin: [0, 8, 0, 0],
      stack: [
        makeSectionTitle(
          '3B.',
          'Thống kê Nhóm hàng & Top Sản phẩm bán chạy 3 Tháng',
          'Đếm theo số món bán được · Top nhóm ghép Nhóm hàng - Loại vàng - Màu · Không tính 24K & 0K'
        ),
        {
          columnGap: 10,
          columns: [
            {
              width: '28%',
              table: { headerRows: 1, dontBreakRows: true, keepWithHeaderRows: 1, widths: ['*', 40], body: topCurBody },
              layout: COMPACT_TABLE_LAYOUT,
            },
            {
              width: '38%',
              table: { headerRows: 1, dontBreakRows: true, keepWithHeaderRows: 1, widths: ['*', 68], body: topGroup3mBody },
              layout: COMPACT_TABLE_LAYOUT,
            },
            {
              width: '34%',
              table: { headerRows: 1, dontBreakRows: true, keepWithHeaderRows: 1, widths: ['*', 68], body: topSku3mBody },
              layout: COMPACT_TABLE_LAYOUT,
            },
          ],
        },
      ],
    });
  }

  // 5C. Slow-Moving Products & Inventory Analysis (if uploaded)
  if (reportData.slowMovingReport && (reportData.slowMovingReport.slowSkus.length > 0 || reportData.slowMovingReport.slowGroups.length > 0)) {
    const sm = reportData.slowMovingReport;
    const reportDateDMY = sm.reportDate && /^\d{4}-\d{2}-\d{2}$/.test(sm.reportDate)
      ? sm.reportDate.split('-').reverse().join('/')
      : sm.reportDate;

    const filteredSlowSkus = sm.slowSkus
      .filter(
        (item) =>
          isAllowedSlowMovingGroup(item.groupCode, item.groupLabel) &&
          !isExcludedSlowMovingSilver({
            sku: item.sku,
            groupCode: item.groupCode,
            groupLabel: item.groupLabel,
            goldType: item.goldType,
            color: item.color,
            info: item.info,
          })
      )
      .slice(0, 10);
    const filteredSlowGroups = sm.slowGroups
      .filter(
        (g) =>
          isAllowedSlowMovingGroup(g.groupCode, g.groupLabel) &&
          !isExcludedSlowMovingSilver({
            groupCode: g.groupCode,
            groupLabel: g.groupLabel,
          })
      )
      .slice(0, 7);

    const slowSkuBody: TableCell[][] = [
      [
        headerCell('Top 10 Mã hàng chậm nhất'),
        headerCell('Nhóm'),
        headerCell('Tồn', 'right'),
        headerCell('Bán 3T', 'right'),
        headerCell('Tuổi tồn', 'right'),
      ],
      ...filteredSlowSkus.map((item, i) => {
        const fill = i % 2 === 1 ? ROW_ALT : undefined;
        return [
          { text: `${i + 1}. ${item.sku}`, bold: true, fontSize: 7.2, color: SLATE_900, fillColor: fill },
          { text: item.groupLabel, fontSize: 6.8, color: SLATE_700, fillColor: fill },
          { text: String(item.stockCount), alignment: 'right' as const, bold: true, fontSize: 7.2, color: SLATE_900, fillColor: fill },
          {
            text: String(item.sold3M),
            alignment: 'right' as const,
            bold: true,
            fontSize: 7.2,
            color: item.sold3M === 0 ? RED_TEXT : NAVY,
            fillColor: fill,
          },
          {
            text: item.maxStockAgeDays > 0 ? `${item.maxStockAgeDays}n` : '—',
            alignment: 'right' as const,
            bold: true,
            fontSize: 7.0,
            color: item.maxStockAgeDays >= 90 ? RED_TEXT : SLATE_700,
            fillColor: fill,
          },
        ];
      }),
    ];

    const slowGroupBody: TableCell[][] = [
      [
        headerCell('Top 7 Nhóm hàng chậm nhất'),
        headerCell('Tồn', 'right'),
        headerCell('Bán 3T', 'right'),
        headerCell('Tỷ lệ', 'right'),
        headerCell('Lâu nhất', 'right'),
      ],
      ...filteredSlowGroups.map((g, i) => {
        const fill = i % 2 === 1 ? ROW_ALT : undefined;
        return [
          { text: `${i + 1}. ${g.groupLabel}`, bold: true, fontSize: 7.1, color: SLATE_900, fillColor: fill },
          { text: String(g.stockCount), alignment: 'right' as const, bold: true, fontSize: 7.1, color: SLATE_900, fillColor: fill },
          { text: String(g.sold3M), alignment: 'right' as const, bold: true, fontSize: 7.1, color: g.sold3M === 0 ? RED_TEXT : NAVY, fillColor: fill },
          { text: `${g.sellThroughPct.toFixed(1).replace('.', ',')}%`, alignment: 'right' as const, fontSize: 7.0, color: SLATE_700, fillColor: fill },
          {
            text: g.maxStockAgeDays > 0 ? `${g.maxStockAgeDays}n` : '—',
            alignment: 'right' as const,
            bold: true,
            fontSize: 7.0,
            color: g.maxStockAgeDays >= 90 ? RED_TEXT : SLATE_700,
            fillColor: fill,
          },
        ];
      }),
    ];

    content.push({
      margin: [0, 8, 0, 0],
      stack: [
        makeSectionTitle(
          '3C.',
          `Top Sản phẩm Bán chậm 3 Tháng (10 mã · 7 nhóm · Tồn ngày ${reportDateDMY})`,
          `Tổng tồn: ${sm.totalStockItems.toLocaleString('vi-VN')} SP (${sm.totalStockSkus} mã) · Tồn chết (Bán = 0): ${sm.deadStockItems} SP (${sm.deadStockSkus} mã) · Tồn > 90 ngày: ${sm.agedOver90Items} SP · Không tính 24K, 0K & Bạc`,
          '#0f766e'
        ),
        {
          columnGap: 10,
          columns: [
            {
              width: '54%',
              table: {
                headerRows: 1,
                dontBreakRows: true,
                keepWithHeaderRows: 1,
                widths: ['*', 82, 26, 32, 36],
                body: slowSkuBody,
              },
              layout: COMPACT_TABLE_LAYOUT,
            },
            {
              width: '46%',
              table: {
                headerRows: 1,
                dontBreakRows: true,
                keepWithHeaderRows: 1,
                widths: ['*', 26, 32, 34, 38],
                body: slowGroupBody,
              },
              layout: COMPACT_TABLE_LAYOUT,
            },
          ],
        },
      ],
    });
  }

  // 6. KPI Activity & Customer Care Checklist
  if (reportData.kpiChecklist.length > 0) {
    const kpiNames = reportData.kpiShortNames;
    const kpiBody: TableCell[][] = [
      [
        headerCell('Nội dung KPI'),
        headerCell('Chỉ tiêu'),
        ...kpiNames.map((n) => headerCell(n, 'center')),
        headerCell('Tổng', 'right'),
      ],
    ];

    reportData.kpiChecklist.forEach((rawRow, rIdx) => {
      const baseRow = normalizeKpiChecklistRow(rawRow);
      const liveCounts = computeBonusKpiCountsForRowTitleInMonth(
        baseRow.title,
        bonusData,
        kpiNames,
        targetMonthId,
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
      const fill = rIdx % 2 === 1 ? ROW_ALT : undefined;

      kpiBody.push([
        { text: row.title, bold: true, fontSize: 7.8, color: SLATE_900, fillColor: fill },
        { text: row.targetDesc.replace(/\n+/g, ' · '), fontSize: 7.4, color: SLATE_700, fillColor: fill },
        ...row.counts.map((cnt) => {
          const isMet = targetPerStaff !== null && cnt >= targetPerStaff;
          if (isMet) {
            return {
              text: `✓ ${cnt}`,
              alignment: 'center' as const,
              bold: true,
              fontSize: 8.2,
              color: GREEN_TEXT,
              fillColor: GREEN_BG,
            };
          }
          return {
            text: String(cnt),
            alignment: 'center' as const,
            bold: cnt > 0,
            fontSize: 8,
            color: cnt > 0 ? SLATE_900 : '#94a3b8',
            fillColor: cnt > 0 ? '#fef2f2' : fill,
          };
        }),
        {
          text: String(row.total),
          alignment: 'right',
          bold: true,
          fontSize: 8.2,
          color: row.total > 0 ? NAVY : SLATE_500,
          fillColor: row.total > 0 ? NAVY_SOFT : fill,
        },
      ]);
    });

    content.push(
      makeSectionBlock(
        makeSectionTitle(
          '4.',
          'Bảng Chỉ tiêu KPI Hoạt động & Chăm sóc Khách hàng',
          'Ô màu xanh lá (✓) thể hiện nhân viên đã đạt chỉ tiêu định mức trên mỗi nhân viên'
        ),
        {
          table: {
            headerRows: 1,
            dontBreakRows: true,
            keepWithHeaderRows: 1,
            widths: [160, 175, ...kpiNames.map(() => '*'), 46],
            body: kpiBody,
          },
          layout: CLEAN_TABLE_LAYOUT,
        },
        kpiBody.length
      )
    );
  }

  // ==================== PART II: BÁO CÁO THƯỞNG ====================
  const part2Banner = makePartBanner(
    `PHẦN II · BÁO CÁO THƯỞNG & GHI NHẬN HIỆU SUẤT (${formatMonthLabelVN(bonusMonthInfo.monthId).toUpperCase()})`,
    `BÁO CÁO THƯỞNG CỬA HÀNG HT23 — ${formatMonthLabelVN(bonusMonthInfo.monthId).toUpperCase()}`,
    'Combo · Thưởng Bill · VNTT/TTP/LN · Voucher SN · Thu cũ mới',
    '#312e81',
    false
  );

  // Executive Bonus Summary across all staff
  const allStaffSet = new Map<string, string>();
  const addBonusStaff = (name?: string | null) => {
    const clean = (name || '').trim();
    if (!clean || isExcludedFromReportsStaff(undefined, clean)) return;
    const k = normalizeName(clean);
    if (!allStaffSet.has(k)) allStaffSet.set(k, clean);
  };
  BONUS_STAFF_LIST.forEach((name) => addBonusStaff(name));
  reportData.staff.forEach((s) => addBonusStaff(s.name));
  bonusData.combo.forEach((c) => addBonusStaff(c.nhanVien));
  bonusData.bill.forEach((b) => addBonusStaff(b.nhanVien));
  (bonusData.vongKieng || []).forEach((vk) => addBonusStaff(vk.nhanVien));

  const staffNamesList = Array.from(allStaffSet.values());
  const shortStaffForTikTok = bonusData.kpiStaffNames.length
    ? bonusData.kpiStaffNames
    : [...BONUS_KPI_SHORT_STAFF];
  const tikTokCountsByIdx = computeTikTokPostCountsByStaff(bonusData, shortStaffForTikTok);

  const bonusSummaryBody: TableCell[][] = [
    [
      headerCell('Nhân viên'),
      headerCell('SL Combo', 'center'),
      headerCell('Thưởng Combo', 'right'),
      headerCell('Bill thưởng', 'center'),
      headerCell('Thưởng Bill', 'right'),
      headerCell('VNTT/TTP/LN (Đơn)', 'center'),
      headerCell('DS VNTT/TTP/LN', 'right'),
      headerCell('Voucher SN', 'center'),
      headerCell('Thu cũ mới', 'center'),
      headerCell('Video TikTok', 'center'),
      headerCell('Tổng thưởng', 'right'),
    ],
  ];

  let totComboCnt = 0;
  let totComboReward = 0;
  let totBillCnt = 0;
  let totBillReward = 0;
  let totVnttCnt = 0;
  let totVnttVal = 0;
  let totVoucherCnt = 0;
  let totThuCuCnt = 0;
  let totTikTokCnt = 0;

  staffNamesList.forEach((staffName, idx) => {
    const key = normalizeName(staffName);
    const short = getShortName(staffName);

    const sheetComboSum = bonusData.comboStaffSummary.find((s) => normalizeName(s.name) === key);
    const comboRows = bonusData.combo.filter((r) => normalizeName(r.nhanVien) === key);
    const comboCnt = sheetComboSum
      ? sheetComboSum.count
      : comboRows.reduce((s, r) => s + (r.slCombo || 1), 0);
    const comboReward = sheetComboSum
      ? sheetComboSum.reward
      : comboRows.reduce((s, r) => s + (r.thuong || 0), 0);

    const sheetBillSum = bonusData.billStaffSummary.find((s) => normalizeName(s.name) === key);
    const billRows = bonusData.bill.filter((r) => normalizeName(r.nhanVien) === key);
    const billCnt = sheetBillSum ? sheetBillSum.count : billRows.length;
    const billReward = sheetBillSum
      ? sheetBillSum.reward
      : billRows.reduce((s, r) => s + computeBillReward(r.giaTriBill), 0);

    const vnttRows = bonusData.vntt.filter((r) => normalizeName(r.nhanVien) === key);
    const vnttCnt = vnttRows.length;
    const vnttVal = vnttRows.reduce((s, r) => s + r.thanhTien, 0);

    const voucherCnt = bonusData.voucherSn.filter((r) => normalizeName(r.nhanVien) === key).length;
    const thuCuCnt = bonusData.thuCuMoi.filter((r) => normalizeName(r.nhanVien) === key).length;

    const ttIdx = shortStaffForTikTok.findIndex(
      (n) => normalizeName(n) === normalizeName(short)
    );
    const ttCnt = ttIdx >= 0 ? tikTokCountsByIdx[ttIdx] || 0 : 0;

    const totalBonus = comboReward + billReward;

    totComboCnt += comboCnt;
    totComboReward += comboReward;
    totBillCnt += billCnt;
    totBillReward += billReward;
    totVnttCnt += vnttCnt;
    totVnttVal += vnttVal;
    totVoucherCnt += voucherCnt;
    totThuCuCnt += thuCuCnt;
    totTikTokCnt += ttCnt;

    const fill = idx % 2 === 1 ? ROW_ALT : undefined;
    bonusSummaryBody.push([
      { text: staffName, bold: true, fontSize: 7.8, color: SLATE_900, fillColor: fill },
      { text: String(comboCnt), alignment: 'center', fontSize: 7.8, color: SLATE_700, fillColor: fill },
      { text: comboReward > 0 ? formatVND(comboReward) : '0 đ', alignment: 'right', fontSize: 7.5, color: SLATE_900, fillColor: fill },
      { text: String(billCnt), alignment: 'center', fontSize: 7.8, color: SLATE_700, fillColor: fill },
      { text: billReward > 0 ? formatVND(billReward) : '0 đ', alignment: 'right', fontSize: 7.5, color: SLATE_900, fillColor: fill },
      { text: String(vnttCnt), alignment: 'center', fontSize: 7.8, color: SLATE_700, fillColor: fill },
      { text: vnttVal > 0 ? formatShortVND(vnttVal) : '0', alignment: 'right', fontSize: 7.5, color: SLATE_700, fillColor: fill },
      { text: String(voucherCnt), alignment: 'center', fontSize: 7.8, color: SLATE_700, fillColor: fill },
      { text: String(thuCuCnt), alignment: 'center', fontSize: 7.8, color: SLATE_700, fillColor: fill },
      {
        text: `${ttCnt}/5`,
        alignment: 'center',
        bold: true,
        fontSize: 7.8,
        color: ttCnt >= 5 ? GREEN_TEXT : SLATE_700,
        fillColor: ttCnt >= 5 ? GREEN_BG : fill,
      },
      {
        text: formatVND(totalBonus),
        alignment: 'right',
        bold: true,
        fontSize: 8,
        color: totalBonus > 0 ? GREEN_TEXT : SLATE_500,
        fillColor: fill,
      },
    ]);
  });

  bonusSummaryBody.push([
    { text: 'TỔNG CỬA HÀNG', bold: true, fontSize: 7.8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: String(totComboCnt), alignment: 'center', bold: true, fontSize: 7.8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: formatVND(totComboReward), alignment: 'right', bold: true, fontSize: 7.6, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: String(totBillCnt), alignment: 'center', bold: true, fontSize: 7.8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: formatVND(totBillReward), alignment: 'right', bold: true, fontSize: 7.6, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: String(totVnttCnt), alignment: 'center', bold: true, fontSize: 7.8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: formatShortVND(totVnttVal), alignment: 'right', bold: true, fontSize: 7.6, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: String(totVoucherCnt), alignment: 'center', bold: true, fontSize: 7.8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: String(totThuCuCnt), alignment: 'center', bold: true, fontSize: 7.8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: String(totTikTokCnt), alignment: 'center', bold: true, fontSize: 7.8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    { text: formatVND(totComboReward + totBillReward), alignment: 'right', bold: true, fontSize: 8.2, color: GREEN_TEXT, fillColor: NAVY_SOFT },
  ]);

  content.push({
    margin: [0, 14, 0, 0],
    stack: [
      part2Banner,
      makeSectionTitle(
        '1.',
        'Tổng hợp Thưởng & Kết quả theo Nhân viên',
        'Tổng hợp tự động từ các bảng Thưởng Combo, Thưởng Bill, VNTT/TTP/LN, Voucher SN và Thu cũ mới',
        '#312e81'
      ),
      {
        table: {
          headerRows: 1,
          dontBreakRows: true,
          keepWithHeaderRows: 1,
          widths: [108, 38, 66, 42, 66, 48, 64, 42, 42, 44, '*'],
          body: bonusSummaryBody,
        },
        layout: COMPACT_TABLE_LAYOUT,
      },
    ],
  });

  // 2.1 Detailed Combo Table
  const comboTitle = makeSectionTitle(
    '2.',
    `Chi tiết Thưởng Combo (${bonusData.combo.length} đơn)`,
    `Tổng SL combo: ${bonusData.combo.reduce((s, r) => s + r.slCombo, 0)} · Tổng thưởng: ${formatVND(totComboReward)}`,
    '#312e81'
  );

  if (bonusData.combo.length === 0) {
    content.push(
      makeSectionBlock(
        comboTitle,
        {
          text: 'Chưa có đơn thưởng Combo trong kỳ báo cáo.',
          fontSize: 8,
          italics: true,
          color: SLATE_500,
          margin: [0, 2, 0, 6],
        },
        1
      )
    );
  } else {
    const comboBody: TableCell[][] = [
      [
        headerCell('STT', 'center'),
        headerCell('Số hoá đơn'),
        headerCell('Khách hàng'),
        headerCell('SP 10K'),
        headerCell('SP 14K'),
        headerCell('SP 18K / 24K'),
        headerCell('SL', 'center'),
        headerCell('Nhân viên'),
        headerCell('Thưởng', 'right'),
      ],
      ...bonusData.combo.map((r, i) => {
        const fill = i % 2 === 1 ? ROW_ALT : undefined;
        const sp1824 = [r.sp18K, r.charm24K].filter(Boolean).join(' / ') || '—';
        return [
          { text: String(i + 1), alignment: 'center' as const, fontSize: 7.3, color: SLATE_500, fillColor: fill },
          { text: r.hoaDon || '—', bold: true, fontSize: 7.3, color: NAVY, fillColor: fill },
          { text: r.khachHang || '—', fontSize: 7.4, color: SLATE_900, fillColor: fill },
          { text: r.sp10K || '—', fontSize: 7.1, color: SLATE_700, fillColor: fill },
          { text: r.sp14K || '—', fontSize: 7.1, color: SLATE_700, fillColor: fill },
          { text: sp1824, fontSize: 7.1, color: SLATE_700, fillColor: fill },
          { text: String(r.slCombo), alignment: 'center' as const, bold: true, fontSize: 7.6, color: SLATE_900, fillColor: fill },
          { text: r.nhanVien || '—', fontSize: 7.4, color: SLATE_900, fillColor: fill },
          { text: formatVND(r.thuong), alignment: 'right' as const, bold: true, fontSize: 7.5, color: GREEN_TEXT, fillColor: fill },
        ];
      }),
    ];
    content.push(
      makeSectionBlock(
        comboTitle,
        {
          table: {
            headerRows: 1,
            dontBreakRows: true,
            keepWithHeaderRows: 1,
            widths: [22, 92, 102, 100, 100, 68, 24, 96, '*'],
            body: comboBody,
          },
          layout: COMPACT_TABLE_LAYOUT,
        },
        bonusData.combo.length
      )
    );
  }

  // 2.2 Detailed Bill Bonus Table
  const billTotalValue = bonusData.bill.reduce((s, r) => s + r.giaTriBill, 0);
  const billTitle = makeSectionTitle(
    '3.',
    `Chi tiết Thưởng Bill (${bonusData.bill.length} hoá đơn)`,
    `Tổng giá trị Bill: ${formatVND(billTotalValue)} · Tổng thưởng Bill: ${formatVND(totBillReward)}`,
    '#312e81'
  );

  if (bonusData.bill.length === 0) {
    content.push(
      makeSectionBlock(
        billTitle,
        {
          text: 'Chưa có hoá đơn thưởng Bill trong kỳ báo cáo.',
          fontSize: 8,
          italics: true,
          color: SLATE_500,
          margin: [0, 2, 0, 6],
        },
        1
      )
    );
  } else {
    const billBody: TableCell[][] = [
      [
        headerCell('STT', 'center'),
        headerCell('Số hoá đơn'),
        headerCell('Mã hàng'),
        headerCell('Giá trị Bill', 'right'),
        headerCell('Thưởng Bill', 'right'),
        headerCell('Nhân viên'),
      ],
      ...bonusData.bill.map((r, i) => {
        const fill = i % 2 === 1 ? ROW_ALT : undefined;
        const reward = computeBillReward(r.giaTriBill);
        return [
          { text: String(i + 1), alignment: 'center' as const, fontSize: 7.3, color: SLATE_500, fillColor: fill },
          { text: r.hoaDon || '—', bold: true, fontSize: 7.5, color: NAVY, fillColor: fill },
          { text: r.maHang || '—', fontSize: 7.3, color: SLATE_700, fillColor: fill },
          { text: formatVND(r.giaTriBill), alignment: 'right' as const, bold: true, fontSize: 7.6, color: SLATE_900, fillColor: fill },
          {
            text: reward > 0 ? formatVND(reward) : '0 đ',
            alignment: 'right' as const,
            bold: reward > 0,
            fontSize: 7.6,
            color: reward > 0 ? GREEN_TEXT : SLATE_500,
            fillColor: fill,
          },
          { text: r.nhanVien || '—', fontSize: 7.5, color: SLATE_900, fillColor: fill },
        ];
      }),
    ];
    content.push(
      makeSectionBlock(
        billTitle,
        {
          table: {
            headerRows: 1,
            dontBreakRows: true,
            keepWithHeaderRows: 1,
            widths: [24, 108, '*', 95, 82, 115],
            body: billBody,
          },
          layout: COMPACT_TABLE_LAYOUT,
        },
        bonusData.bill.length
      )
    );
  }

  // 2.3 Detailed VNTT / TTP / LN Table
  const vnttTitle = makeSectionTitle(
    '4.',
    `Báo cáo VNTT / TTP / LN (${bonusData.vntt.length} đơn)`,
    `Tổng SL: ${bonusData.vntt.reduce((s, r) => s + r.soLuong, 0)} món · Tổng doanh số: ${formatVND(totVnttVal)}`,
    '#312e81'
  );

  if (bonusData.vntt.length === 0) {
    content.push(
      makeSectionBlock(
        vnttTitle,
        {
          text: 'Chưa có dữ liệu VNTT / TTP / LN trong kỳ báo cáo.',
          fontSize: 8,
          italics: true,
          color: SLATE_500,
          margin: [0, 2, 0, 6],
        },
        1
      )
    );
  } else {
    const vnttBody: TableCell[][] = [
      [
        headerCell('STT', 'center'),
        headerCell('Số hoá đơn'),
        headerCell('Khách hàng'),
        headerCell('Mã hàng'),
        headerCell('Phân loại', 'center'),
        headerCell('SL', 'center'),
        headerCell('Thành tiền', 'right'),
        headerCell('Nhân viên'),
      ],
      ...bonusData.vntt.map((r, i) => {
        const fill = i % 2 === 1 ? ROW_ALT : undefined;
        return [
          { text: String(i + 1), alignment: 'center' as const, fontSize: 7.3, color: SLATE_500, fillColor: fill },
          { text: r.hoaDon || '—', bold: true, fontSize: 7.4, color: NAVY, fillColor: fill },
          { text: r.khachHang || '—', fontSize: 7.4, color: SLATE_900, fillColor: fill },
          { text: r.maHang || '—', fontSize: 7.3, color: SLATE_700, fillColor: fill },
          { text: r.phanLoai.join(', ') || '—', alignment: 'center' as const, bold: true, fontSize: 7.3, color: PURPLE_ACCENT, fillColor: fill },
          { text: String(r.soLuong), alignment: 'center' as const, bold: true, fontSize: 7.5, color: SLATE_900, fillColor: fill },
          { text: formatVND(r.thanhTien), alignment: 'right' as const, bold: true, fontSize: 7.5, color: NAVY, fillColor: fill },
          { text: r.nhanVien || '—', fontSize: 7.4, color: SLATE_900, fillColor: fill },
        ];
      }),
    ];
    content.push(
      makeSectionBlock(
        vnttTitle,
        {
          table: {
            headerRows: 1,
            dontBreakRows: true,
            keepWithHeaderRows: 1,
            widths: [24, 98, 120, '*', 56, 28, 86, 108],
            body: vnttBody,
          },
          layout: COMPACT_TABLE_LAYOUT,
        },
        bonusData.vntt.length
      )
    );
  }

  // 2.4 Voucher Sinh Nhật
  const voucherTotal = bonusData.voucherSn.reduce((s, r) => s + r.thanhTien, 0);
  const voucherTitle = makeSectionTitle(
    '5.',
    `Voucher Sinh Nhật (${bonusData.voucherSn.length} đơn)`,
    `Tổng thành tiền: ${formatVND(voucherTotal)}`,
    '#312e81'
  );

  if (bonusData.voucherSn.length === 0) {
    content.push(
      makeSectionBlock(
        voucherTitle,
        {
          text: 'Chưa có đơn sử dụng Voucher Sinh Nhật trong kỳ báo cáo.',
          fontSize: 8,
          italics: true,
          color: SLATE_500,
          margin: [0, 2, 0, 6],
        },
        1
      )
    );
  } else {
    const vBody: TableCell[][] = [
      [
        headerCell('STT', 'center'),
        headerCell('Ngày', 'center'),
        headerCell('Số HĐ'),
        headerCell('Tên khách hàng'),
        headerCell('Sản phẩm'),
        headerCell('Thành tiền', 'right'),
        headerCell('Nhân viên'),
      ],
      ...bonusData.voucherSn.map((r, i) => {
        const fill = i % 2 === 1 ? ROW_ALT : undefined;
        return [
          { text: String(i + 1), alignment: 'center' as const, fontSize: 7.3, color: SLATE_500, fillColor: fill },
          { text: formatDateDMY(r.ngay), alignment: 'center' as const, fontSize: 7.4, color: SLATE_700, fillColor: fill },
          { text: r.soHd || '—', bold: true, fontSize: 7.4, color: NAVY, fillColor: fill },
          { text: r.tenKh || '—', fontSize: 7.4, color: SLATE_900, fillColor: fill },
          { text: r.sanPham || '—', fontSize: 7.3, color: SLATE_700, fillColor: fill },
          { text: formatVND(r.thanhTien), alignment: 'right' as const, bold: true, fontSize: 7.5, color: NAVY, fillColor: fill },
          { text: r.nhanVien || '—', fontSize: 7.4, color: SLATE_900, fillColor: fill },
        ];
      }),
    ];
    content.push(
      makeSectionBlock(
        voucherTitle,
        {
          table: {
            headerRows: 1,
            dontBreakRows: true,
            keepWithHeaderRows: 1,
            widths: [24, 62, 102, 130, '*', 88, 112],
            body: vBody,
          },
          layout: COMPACT_TABLE_LAYOUT,
        },
        bonusData.voucherSn.length
      )
    );
  }

  // 2.5 Thu cũ đổi mới
  const thuCuTotal = bonusData.thuCuMoi.reduce((s, r) => s + r.thanhTien, 0);
  const thuCuTitle = makeSectionTitle(
    '6.',
    `Thu cũ đổi mới (${bonusData.thuCuMoi.length} đơn)`,
    `Tổng thành tiền sản phẩm mới: ${formatVND(thuCuTotal)}`,
    '#312e81'
  );

  if (bonusData.thuCuMoi.length === 0) {
    content.push(
      makeSectionBlock(
        thuCuTitle,
        {
          text: 'Chưa có đơn Thu cũ đổi mới trong kỳ báo cáo.',
          fontSize: 8,
          italics: true,
          color: SLATE_500,
          margin: [0, 2, 0, 6],
        },
        1
      )
    );
  } else {
    const tcmBody: TableCell[][] = [
      [
        headerCell('STT', 'center'),
        headerCell('Hoá đơn đổi'),
        headerCell('Khách hàng'),
        headerCell('Sản phẩm mới'),
        headerCell('Thành tiền', 'right'),
        headerCell('Nhân viên'),
      ],
      ...bonusData.thuCuMoi.map((r, i) => {
        const fill = i % 2 === 1 ? ROW_ALT : undefined;
        return [
          { text: String(i + 1), alignment: 'center' as const, fontSize: 7.3, color: SLATE_500, fillColor: fill },
          { text: r.hoaDonDoi || '—', bold: true, fontSize: 7.5, color: NAVY, fillColor: fill },
          { text: r.khachHang || '—', fontSize: 7.5, color: SLATE_900, fillColor: fill },
          { text: r.sanPhamMoi || '—', fontSize: 7.4, color: SLATE_700, fillColor: fill },
          { text: formatVND(r.thanhTien), alignment: 'right' as const, bold: true, fontSize: 7.6, color: NAVY, fillColor: fill },
          { text: r.nhanVien || '—', fontSize: 7.5, color: SLATE_900, fillColor: fill },
        ];
      }),
    ];
    content.push(
      makeSectionBlock(
        thuCuTitle,
        {
          table: {
            headerRows: 1,
            dontBreakRows: true,
            keepWithHeaderRows: 1,
            widths: [24, 114, 150, '*', 95, 118],
            body: tcmBody,
          },
          layout: COMPACT_TABLE_LAYOUT,
        },
        bonusData.thuCuMoi.length
      )
    );
  }

  // 2.6 Vòng/Kiềng Table
  const vongKiengRows = Array.isArray(bonusData.vongKieng) ? bonusData.vongKieng : [];
  const totalVongKiengVal = vongKiengRows.reduce((s, r) => s + (r.giaTriBill || 0), 0);
  const vongKiengTitle = makeSectionTitle(
    '7.',
    `Báo cáo Vòng/Kiềng (${vongKiengRows.length} hoá đơn)`,
    `Tổng giá trị bill Vòng/Kiềng: ${formatVND(totalVongKiengVal)}`,
    '#312e81'
  );

  if (vongKiengRows.length === 0) {
    content.push(
      makeSectionBlock(
        vongKiengTitle,
        {
          text: 'Chưa có hoá đơn Vòng/Kiềng trong kỳ báo cáo.',
          fontSize: 8,
          italics: true,
          color: SLATE_500,
          margin: [0, 2, 0, 6],
        },
        1
      )
    );
  } else {
    const vkBody: TableCell[][] = [
      [
        headerCell('STT', 'center'),
        headerCell('Hoá đơn'),
        headerCell('Khách hàng'),
        headerCell('Sản phẩm'),
        headerCell('Giá trị bill', 'right'),
        headerCell('Nhân viên'),
      ],
      ...vongKiengRows.map((r, i) => {
        const fill = i % 2 === 1 ? ROW_ALT : undefined;
        return [
          { text: String(i + 1), alignment: 'center' as const, fontSize: 7.3, color: SLATE_500, fillColor: fill },
          { text: r.hoaDon || '—', bold: true, fontSize: 7.4, color: NAVY, fillColor: fill },
          { text: r.khachHang || '—', fontSize: 7.4, color: SLATE_900, fillColor: fill },
          { text: r.sanPham || '—', fontSize: 7.3, color: SLATE_700, fillColor: fill },
          { text: formatVND(r.giaTriBill), alignment: 'right' as const, bold: true, fontSize: 7.5, color: SLATE_900, fillColor: fill },
          { text: r.nhanVien || '—', fontSize: 7.4, color: SLATE_900, fillColor: fill },
        ];
      }),
    ];
    content.push(
      makeSectionBlock(
        vongKiengTitle,
        {
          table: {
            headerRows: 1,
            dontBreakRows: true,
            keepWithHeaderRows: 1,
            widths: [24, 120, 150, '*', 95, 118],
            body: vkBody,
          },
          layout: COMPACT_TABLE_LAYOUT,
        },
        vongKiengRows.length
      )
    );
  }

  return {
    pageSize: 'A4',
    pageOrientation: 'landscape',
    pageMargins: [24, 38, 24, 32],
    defaultStyle: {
      font: 'Roboto',
      fontSize: 8,
      color: SLATE_900,
      lineHeight: 1.2,
    },
    header: (currentPage) => {
      if (currentPage === 1) return { text: '' };
      return {
        margin: [24, 14, 24, 0],
        stack: [
          {
            columns: [
              {
                text: 'HT23 · BÁO CÁO TỔNG HỢP & BÁO CÁO THƯỞNG',
                fontSize: 7.5,
                bold: true,
                color: NAVY,
              },
              {
                text: `Ngày xuất: ${exportedAt}`,
                fontSize: 7.5,
                color: SLATE_500,
                alignment: 'right',
              },
            ],
          },
          {
            canvas: [{ type: 'line', x1: 0, y1: 4, x2: 793.8, y2: 4, lineWidth: 0.6, lineColor: BORDER }],
          },
        ],
      };
    },
    footer: (currentPage, pageCount) => ({
      margin: [24, 8, 24, 0],
      stack: [
        {
          canvas: [{ type: 'line', x1: 0, y1: 0, x2: 793.8, y2: 0, lineWidth: 0.5, lineColor: BORDER_LIGHT }],
        },
        {
          margin: [0, 4, 0, 0],
          columns: [
            {
              text: 'Hệ thống quản lý cửa hàng HT23 · Lưu trữ & đồng bộ đám mây',
              fontSize: 7,
              color: SLATE_500,
            },
            {
              text: `Trang ${currentPage} / ${pageCount}`,
              fontSize: 7.5,
              bold: true,
              color: NAVY,
              alignment: 'right',
            },
          ],
        },
      ],
    }),
    info: {
      title: `Bao cao Tong hop & Thuong HT23 (${reportData.monthId || getTodayVN()})`,
      author: exportedBy || 'HT23',
      subject: 'Báo cáo tổng hợp doanh số, KPI và Báo cáo thưởng HT23',
    },
    content,
  };
}

interface PdfMakeRuntime {
  addVirtualFileSystem?: (vfs: Record<string, string>) => void;
  vfs?: Record<string, string>;
  createPdf: (docDefinition: TDocumentDefinitions) => {
    download: (defaultFileName?: string) => Promise<void> | void;
  };
}

let pdfMakeReadyPromise: Promise<PdfMakeRuntime> | null = null;

function isDynamicChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('importing a module script failed') ||
    lower.includes('loading chunk') ||
    lower.includes('chunkloaderror') ||
    lower.includes('error loading dynamically imported module')
  );
}

export async function getPdfMakeRuntime(): Promise<PdfMakeRuntime> {
  if (!pdfMakeReadyPromise) {
    pdfMakeReadyPromise = (async () => {
      const [pdfMakeMod, pdfFontsMod] = await Promise.all([
        import('pdfmake/build/pdfmake'),
        import('pdfmake/build/vfs_fonts'),
      ]);

      const pdfMake = ((pdfMakeMod as { default?: PdfMakeRuntime }).default ??
        pdfMakeMod) as PdfMakeRuntime;

      const rawFonts = ((pdfFontsMod as { default?: unknown }).default ??
        pdfFontsMod) as Record<string, unknown>;

      const vfs =
        ((rawFonts as { pdfMake?: { vfs?: Record<string, string> } })?.pdfMake?.vfs) ??
        (rawFonts as Record<string, string>);

      if (typeof pdfMake.addVirtualFileSystem === 'function') {
        pdfMake.addVirtualFileSystem(vfs);
      } else {
        pdfMake.vfs = vfs;
      }

      return pdfMake;
    })().catch((err) => {
      // Never poison the cache with a rejected promise
      pdfMakeReadyPromise = null;

      if (isDynamicChunkLoadError(err) && typeof window !== 'undefined') {
        try {
          const guardKey = 'ht23_chunk_reload_ts';
          const lastTs = Number(sessionStorage.getItem(guardKey) || '0');
          const now = Date.now();
          if (!lastTs || now - lastTs > 15_000) {
            sessionStorage.setItem(guardKey, String(now));
            window.setTimeout(() => {
              window.location.reload();
            }, 350);
            throw new Error(
              'Ứng dụng vừa có bản cập nhật mới. Đang tự tải lại trang, vui lòng bấm Xuất PDF lại sau vài giây.'
            );
          }
        } catch (inner) {
          if (inner instanceof Error && inner.message.includes('bản cập nhật mới')) {
            throw inner;
          }
        }
        throw new Error(
          'Không thể tải bộ xuất PDF do ứng dụng đang dùng bản cũ hoặc mất kết nối. Vui lòng tải lại trang (F5) rồi thử lại.'
        );
      }

      throw err;
    });
  }
  return pdfMakeReadyPromise;
}

export async function exportCombinedReportPdf(
  input: ExportCombinedReportPdfInput
): Promise<string> {
  const pdfMake = await getPdfMakeRuntime();
  const docDefinition = buildDocumentDefinition(input);
  const dateStr = getTodayVN();
  const periodTag = input.monthId || input.reportData.monthId || dateStr;
  const fileName = `Bao_Cao_Tong_Hop_Thuong_HT23_${periodTag}.pdf`;
  await pdfMake.createPdf(docDefinition).download(fileName);
  return fileName;
}
