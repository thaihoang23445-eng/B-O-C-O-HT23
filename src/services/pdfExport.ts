import type { Content, TDocumentDefinitions, TableCell } from 'pdfmake/interfaces';
import type { OrderRecord } from '../types/order';
import { formatVND, getTodayVN } from './sheetsApi';
import { formatDecimalVN, formatPctVN, formatShortVND } from '../data/ht23ReportData';
import { normalizeKpiChecklistRow, type HT23ReportData } from './reportApi';
import {
  computeTikTokPostCountsByStaff,
  type LiveBonusData,
} from './bonusApi';
import {
  BONUS_KPI_SHORT_STAFF,
  BONUS_STAFF_LIST,
  computeBillReward,
} from '../data/bonusReportData';

export interface ExportCombinedReportPdfInput {
  reportData: HT23ReportData;
  bonusData: LiveBonusData;
  orders: OrderRecord[];
  exportedBy?: string;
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
  return name.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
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

function shortenLinkDisplay(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned) return '—';
  const stripped = cleaned.replace(/^https?:\/\/(www\.)?/i, '');
  return stripped.length > 34 ? `${stripped.slice(0, 31)}...` : stripped;
}

function isHttpUrl(raw: string): boolean {
  return /^https?:\/\/\S+/i.test(raw.trim());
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

function makeSectionTitle(num: string, title: string, subtitle?: string, accent = NAVY): Content {
  return {
    margin: [0, 10, 0, 5],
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
  const sheetTotal = reportData.staff.reduce((s, st) => s + (st.pendingOrdersValue || 0), 0);

  if (sheetTotal > 0) {
    for (const st of reportData.staff) {
      byStaffName.set(normalizeName(st.name), st.pendingOrdersValue || 0);
    }
    return { totalPending: sheetTotal, byStaffName };
  }

  const unreturned = orders.filter((o) => !o.traHang);
  let totalPending = 0;
  for (const st of reportData.staff) {
    const val = unreturned
      .filter((o) => normalizeName(o.nhanVien) === normalizeName(st.name))
      .reduce((s, o) => s + o.tongTien, 0);
    byStaffName.set(normalizeName(st.name), val);
    totalPending += val;
  }
  return { totalPending, byStaffName };
}

function buildActiveWeekMatrix(reportData: HT23ReportData): {
  weekTitle: string;
  headers: Array<{ dayName: string; date: string }>;
  rows: Array<{ name: string; values: Array<number | null>; total: number }>;
  colTotals: number[];
  grandTotal: number;
} {
  const WEEKDAY_NAMES = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const getDow = (iso: string) => {
    const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return 1;
    return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  };

  if (reportData.dailySales.length === 0) {
    const headers = reportData.weekDaysHeader.map((h) => ({
      dayName: h.dayName,
      date: h.date,
    }));
    const rows = reportData.staff.map((s) => ({
      name: s.name,
      values: headers.map((_, i) => s.weekDaily[i] ?? null),
      total: s.weekTotal,
    }));
    const colTotals = headers.map((_, i) =>
      rows.reduce((sum, r) => sum + (r.values[i] || 0), 0)
    );
    const grandTotal = rows.reduce((sum, r) => sum + r.total, 0);
    return {
      weekTitle: 'Tuần hiện tại',
      headers,
      rows,
      colTotals,
      grandTotal,
    };
  }

  // Partition dailySales into Monday..Sunday weeks, pick the week containing today (or latest week with data)
  const groups: Array<{
    weekNumber: number;
    slots: Array<{ dayName: string; date: string; isoDate: string; dailyIdx: number }>;
  }> = [];
  let cur: Array<{ dayName: string; date: string; isoDate: string; dailyIdx: number }> = [];

  reportData.dailySales.forEach((d, idx) => {
    const dow = getDow(d.isoDate);
    if (dow === 1 && cur.length > 0) {
      groups.push({ weekNumber: groups.length + 1, slots: cur });
      cur = [];
    }
    cur.push({
      dayName: WEEKDAY_NAMES[dow] || '',
      date: d.label,
      isoDate: d.isoDate,
      dailyIdx: idx,
    });
  });
  if (cur.length > 0) {
    groups.push({ weekNumber: groups.length + 1, slots: cur });
  }

  const todayIso = getTodayVN();
  let targetIdx = groups.findIndex((g) => g.slots.some((s) => s.isoDate === todayIso));
  if (targetIdx < 0) {
    // fallback to last week that has sales
    for (let i = groups.length - 1; i >= 0; i--) {
      if (groups[i].slots.some((s) => (reportData.dailySales[s.dailyIdx]?.sales || 0) > 0)) {
        targetIdx = i;
        break;
      }
    }
  }
  if (targetIdx < 0) targetIdx = 0;

  const chosen = groups[targetIdx];
  const sheetIdxByIso = new Map<string, number>();
  reportData.weekDaysHeader.forEach((h, i) => {
    if (h.isoDate) sheetIdxByIso.set(h.isoDate, i);
  });

  const headers = chosen.slots.map((s) => ({ dayName: s.dayName, date: s.date }));
  const rows = reportData.staff.map((st) => {
    const values = chosen.slots.map((s) => {
      const val = st.dailySales[s.dailyIdx];
      if (typeof val === 'number' && val > 0) return val;
      const shIdx = sheetIdxByIso.get(s.isoDate);
      if (shIdx !== undefined) {
        const wv = st.weekDaily[shIdx];
        if (typeof wv === 'number' && wv > 0) return wv;
      }
      return null;
    });
    const total = values.reduce<number>((sum, v) => sum + (v || 0), 0);
    return { name: st.name, values, total };
  });

  const colTotals = chosen.slots.map((_, i) =>
    rows.reduce((sum, r) => sum + (r.values[i] || 0), 0)
  );
  const grandTotal = rows.reduce((sum, r) => sum + r.total, 0);
  const firstD = chosen.slots[0]?.date || '';
  const lastD = chosen.slots[chosen.slots.length - 1]?.date || '';

  return {
    weekTitle: `Tuần ${chosen.weekNumber} (${firstD} – ${lastD})`,
    headers,
    rows,
    colTotals,
    grandTotal,
  };
}

function buildDocumentDefinition({
  reportData,
  bonusData,
  orders,
  exportedBy,
}: ExportCombinedReportPdfInput): TDocumentDefinitions {
  const exportedAt = formatNowVN();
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
  content.push(
    makeSectionTitle('1.', 'Chỉ tiêu Doanh số theo Tuần', 'Tiến độ thực đạt, dự kiến và mức chênh lệch từng tuần trong tháng')
  );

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
    weeklyBody.push([
      { text: wk.label || `TUẦN ${idx + 1}`, bold: true, fontSize: 8, color: SLATE_900, fillColor: fill },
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
    { text: 'TỔNG 4 TUẦN', bold: true, fontSize: 8, color: NAVY_DARK, fillColor: NAVY_SOFT },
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

  content.push({
    table: {
      headerRows: 1,
      widths: [75, '*', '*', 75, '*', '*'],
      body: weeklyBody,
    },
    layout: CLEAN_TABLE_LAYOUT,
  });

  // 3. Consolidated Staff Performance (Sales, Target, Projection, Pending Orders, AOV, IPT)
  content.push(
    makeSectionTitle(
      '2.',
      'Bảng Tổng hợp Doanh số, Dự kiến, Hàng đặt & Chỉ số AOV / IPT theo Nhân viên',
      'Xếp hạng theo doanh số thực đạt trong tháng (từ cao đến thấp)'
    )
  );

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

  content.push({
    table: {
      headerRows: 1,
      widths: [18, 112, 76, 74, 44, 46, 52, 72, 74, 56],
      body: staffPerfBody,
    },
    layout: COMPACT_TABLE_LAYOUT,
  });

  // 4. Weekly Sales Matrix (Active Week)
  const weekMatrix = buildActiveWeekMatrix(reportData);
  content.push(
    makeSectionTitle(
      '3.',
      `Doanh số Chi tiết theo Ngày — ${weekMatrix.weekTitle}`,
      `Tổng doanh số tuần: ${formatVND(weekMatrix.grandTotal)}`
    )
  );

  const weekSalesBody: TableCell[][] = [
    [
      headerCell('Nhân viên'),
      ...weekMatrix.headers.map((h) => headerCell(`${h.dayName}\n${h.date}`, 'right')),
      headerCell('Tổng tuần', 'right'),
    ],
  ];

  weekMatrix.rows.forEach((r, idx) => {
    const fill = idx % 2 === 1 ? ROW_ALT : undefined;
    weekSalesBody.push([
      { text: r.name, bold: true, fontSize: 7.8, color: SLATE_900, fillColor: fill },
      ...r.values.map((v) => ({
        text: v && v > 0 ? formatShortVND(v) : '—',
        alignment: 'right' as const,
        fontSize: 7.5,
        bold: Boolean(v && v > 0),
        color: v && v > 0 ? SLATE_900 : '#94a3b8',
        fillColor: fill,
      })),
      {
        text: r.total > 0 ? formatVND(r.total) : '0 đ',
        alignment: 'right',
        bold: true,
        fontSize: 7.8,
        color: NAVY,
        fillColor: fill,
      },
    ]);
  });

  weekSalesBody.push([
    { text: 'TỔNG CỬA HÀNG', bold: true, fontSize: 7.8, color: NAVY_DARK, fillColor: NAVY_SOFT },
    ...weekMatrix.colTotals.map((t) => ({
      text: t > 0 ? formatShortVND(t) : '—',
      alignment: 'right' as const,
      bold: true,
      fontSize: 7.5,
      color: NAVY_DARK,
      fillColor: NAVY_SOFT,
    })),
    {
      text: formatVND(weekMatrix.grandTotal),
      alignment: 'right',
      bold: true,
      fontSize: 8,
      color: NAVY_DARK,
      fillColor: NAVY_SOFT,
    },
  ]);

  const weekWidths: Array<number | string> = [
    120,
    ...weekMatrix.headers.map(() => '*'),
    85,
  ];
  content.push({
    table: {
      headerRows: 1,
      widths: weekWidths,
      body: weekSalesBody,
    },
    layout: COMPACT_TABLE_LAYOUT,
  });

  // 5. Product Groups Matrix by Week + Top Product Groups / Top 3M
  if (reportData.productGroupColumns.length > 0) {
    content.push(
      makeSectionTitle(
        '4.',
        'Nhóm hàng bán theo Tuần & Top Sản phẩm 3 Tháng',
        'Số lượng món bán theo từng nhóm sản phẩm của từng nhân viên'
      )
    );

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

    content.push({
      table: {
        headerRows: 1,
        widths: [110, ...cols.map(() => '*'), 34],
        body: pgBody,
      },
      layout: COMPACT_TABLE_LAYOUT,
    });

    // Side-by-side summary: Nhóm hàng bán đến hiện tại | Top Nhóm hàng 3T | Top Mã hàng 3T
    const topCurBody: TableCell[][] = [
      [headerCell('Nhóm hàng bán đến HT'), headerCell('SL món', 'right')],
      ...reportData.productGroupsCurrent.slice(0, 8).map((g, i) => [
        { text: g.code, bold: true, fontSize: 7.5, color: SLATE_900, fillColor: i % 2 === 1 ? ROW_ALT : undefined },
        { text: String(g.count), alignment: 'right' as const, bold: true, fontSize: 7.5, color: NAVY, fillColor: i % 2 === 1 ? ROW_ALT : undefined },
      ]),
    ];

    const topGroup3mBody: TableCell[][] = [
      [headerCell('Top Nhóm hàng 3 tháng'), headerCell('SL món', 'right')],
      ...reportData.topGroups3M.slice(0, 8).map((g, i) => [
        { text: g.code, bold: true, fontSize: 7.5, color: SLATE_900, fillColor: i % 2 === 1 ? ROW_ALT : undefined },
        { text: String(g.count), alignment: 'right' as const, bold: true, fontSize: 7.5, color: NAVY, fillColor: i % 2 === 1 ? ROW_ALT : undefined },
      ]),
    ];

    const topSku3mBody: TableCell[][] = [
      [headerCell('Top Mã hàng bán chạy 3T'), headerCell('SL món', 'right')],
      ...reportData.topSkus3M.slice(0, 8).map((g, i) => [
        { text: g.code, bold: true, fontSize: 7.5, color: SLATE_900, fillColor: i % 2 === 1 ? ROW_ALT : undefined },
        { text: String(g.count), alignment: 'right' as const, bold: true, fontSize: 7.5, color: PURPLE_ACCENT, fillColor: i % 2 === 1 ? ROW_ALT : undefined },
      ]),
    ];

    content.push({
      margin: [0, 6, 0, 0],
      columnGap: 10,
      columns: [
        {
          width: '*',
          table: { headerRows: 1, widths: ['*', 44], body: topCurBody },
          layout: COMPACT_TABLE_LAYOUT,
        },
        {
          width: '*',
          table: { headerRows: 1, widths: ['*', 44], body: topGroup3mBody },
          layout: COMPACT_TABLE_LAYOUT,
        },
        {
          width: '*',
          table: { headerRows: 1, widths: ['*', 44], body: topSku3mBody },
          layout: COMPACT_TABLE_LAYOUT,
        },
      ],
    });
  }

  // 6. KPI Activity & Customer Care Checklist
  if (reportData.kpiChecklist.length > 0) {
    content.push(
      makeSectionTitle(
        '5.',
        'Bảng Chỉ tiêu KPI Hoạt động & Chăm sóc Khách hàng',
        'Ô màu xanh lá (✓) thể hiện nhân viên đã đạt chỉ tiêu định mức trên mỗi nhân viên'
      )
    );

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
      const isTikTokPostRow = /bài\s*đăng\s*tiktok|video\s*tiktok/i.test(baseRow.title);
      const liveTikTokCounts = isTikTokPostRow
        ? computeTikTokPostCountsByStaff(bonusData, kpiNames)
        : null;
      const row = liveTikTokCounts
        ? {
            ...baseRow,
            counts: liveTikTokCounts,
            total: liveTikTokCounts.reduce((s, n) => s + n, 0),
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

    content.push({
      table: {
        headerRows: 1,
        widths: [160, 175, ...kpiNames.map(() => '*'), 46],
        body: kpiBody,
      },
      layout: CLEAN_TABLE_LAYOUT,
    });
  }

  // ==================== PART II: BÁO CÁO THƯỞNG ====================
  content.push(
    makePartBanner(
      'PHẦN II · BÁO CÁO THƯỞNG & GHI NHẬN HIỆU SUẤT',
      'BÁO CÁO THƯỞNG CỬA HÀNG HT23',
      `Combo · Thưởng Bill · VNTT/TTP/LN · Voucher SN · Thu cũ mới · BC KPI`,
      '#312e81',
      true
    )
  );

  // Executive Bonus Summary across all staff
  const allStaffSet = new Map<string, string>();
  BONUS_STAFF_LIST.forEach((name) => allStaffSet.set(normalizeName(name), name));
  reportData.staff.forEach((s) => {
    const k = normalizeName(s.name);
    if (!allStaffSet.has(k)) allStaffSet.set(k, s.name);
  });
  bonusData.combo.forEach((c) => {
    if (c.nhanVien) allStaffSet.set(normalizeName(c.nhanVien), c.nhanVien);
  });
  bonusData.bill.forEach((b) => {
    if (b.nhanVien) allStaffSet.set(normalizeName(b.nhanVien), b.nhanVien);
  });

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

  content.push(
    makeSectionTitle(
      '1.',
      'Tổng hợp Thưởng & Kết quả theo Nhân viên',
      'Tổng hợp tự động từ các bảng Thưởng Combo, Thưởng Bill, VNTT/TTP/LN, Voucher SN, Thu cũ mới và BC KPI',
      '#312e81'
    )
  );
  content.push({
    table: {
      headerRows: 1,
      widths: [108, 38, 66, 42, 66, 48, 64, 42, 42, 44, '*'],
      body: bonusSummaryBody,
    },
    layout: COMPACT_TABLE_LAYOUT,
  });

  // 2.1 Detailed Combo Table
  content.push(
    makeSectionTitle(
      '2.',
      `Chi tiết Thưởng Combo (${bonusData.combo.length} đơn)`,
      `Tổng SL combo: ${bonusData.combo.reduce((s, r) => s + r.slCombo, 0)} · Tổng thưởng: ${formatVND(totComboReward)}`,
      '#312e81'
    )
  );

  if (bonusData.combo.length === 0) {
    content.push({
      text: 'Chưa có đơn thưởng Combo trong kỳ báo cáo.',
      fontSize: 8,
      italics: true,
      color: SLATE_500,
      margin: [0, 2, 0, 6],
    });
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
    content.push({
      table: {
        headerRows: 1,
        widths: [22, 92, 102, 100, 100, 68, 24, 96, '*'],
        body: comboBody,
      },
      layout: COMPACT_TABLE_LAYOUT,
    });
  }

  // 2.2 Detailed Bill Bonus Table
  const billTotalValue = bonusData.bill.reduce((s, r) => s + r.giaTriBill, 0);
  content.push(
    makeSectionTitle(
      '3.',
      `Chi tiết Thưởng Bill (${bonusData.bill.length} hoá đơn)`,
      `Tổng giá trị Bill: ${formatVND(billTotalValue)} · Tổng thưởng Bill: ${formatVND(totBillReward)}`,
      '#312e81'
    )
  );

  if (bonusData.bill.length === 0) {
    content.push({
      text: 'Chưa có hoá đơn thưởng Bill trong kỳ báo cáo.',
      fontSize: 8,
      italics: true,
      color: SLATE_500,
      margin: [0, 2, 0, 6],
    });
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
    content.push({
      table: {
        headerRows: 1,
        widths: [24, 108, '*', 95, 82, 115],
        body: billBody,
      },
      layout: COMPACT_TABLE_LAYOUT,
    });
  }

  // 2.3 Detailed VNTT / TTP / LN Table
  content.push(
    makeSectionTitle(
      '4.',
      `Báo cáo VNTT / TTP / LN (${bonusData.vntt.length} đơn)`,
      `Tổng SL: ${bonusData.vntt.reduce((s, r) => s + r.soLuong, 0)} món · Tổng doanh số: ${formatVND(totVnttVal)}`,
      '#312e81'
    )
  );

  if (bonusData.vntt.length === 0) {
    content.push({
      text: 'Chưa có dữ liệu VNTT / TTP / LN trong kỳ báo cáo.',
      fontSize: 8,
      italics: true,
      color: SLATE_500,
      margin: [0, 2, 0, 6],
    });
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
    content.push({
      table: {
        headerRows: 1,
        widths: [24, 98, 120, '*', 56, 28, 86, 108],
        body: vnttBody,
      },
      layout: COMPACT_TABLE_LAYOUT,
    });
  }

  // 2.4 Voucher Sinh Nhật
  const voucherTotal = bonusData.voucherSn.reduce((s, r) => s + r.thanhTien, 0);
  content.push(
    makeSectionTitle(
      '5.',
      `Voucher Sinh Nhật (${bonusData.voucherSn.length} đơn)`,
      `Tổng thành tiền: ${formatVND(voucherTotal)}`,
      '#312e81'
    )
  );

  if (bonusData.voucherSn.length === 0) {
    content.push({
      text: 'Chưa có đơn sử dụng Voucher Sinh Nhật trong kỳ báo cáo.',
      fontSize: 8,
      italics: true,
      color: SLATE_500,
      margin: [0, 2, 0, 6],
    });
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
    content.push({
      table: {
        headerRows: 1,
        widths: [24, 62, 102, 130, '*', 88, 112],
        body: vBody,
      },
      layout: COMPACT_TABLE_LAYOUT,
    });
  }

  // 2.5 Thu cũ đổi mới
  const thuCuTotal = bonusData.thuCuMoi.reduce((s, r) => s + r.thanhTien, 0);
  content.push(
    makeSectionTitle(
      '6.',
      `Thu cũ đổi mới (${bonusData.thuCuMoi.length} đơn)`,
      `Tổng thành tiền sản phẩm mới: ${formatVND(thuCuTotal)}`,
      '#312e81'
    )
  );

  if (bonusData.thuCuMoi.length === 0) {
    content.push({
      text: 'Chưa có đơn Thu cũ đổi mới trong kỳ báo cáo.',
      fontSize: 8,
      italics: true,
      color: SLATE_500,
      margin: [0, 2, 0, 6],
    });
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
    content.push({
      table: {
        headerRows: 1,
        widths: [24, 114, 150, '*', 95, 118],
        body: tcmBody,
      },
      layout: COMPACT_TABLE_LAYOUT,
    });
  }

  // 2.6 BC KPI & TikTok Video Links
  if (bonusData.kpiRows.length > 0) {
    content.push(
      makeSectionTitle(
        '7.',
        'Báo cáo KPI & Link Video TikTok (BC KPI)',
        'Các đường dẫn có thể nhấp trực tiếp ngay trên file PDF để mở',
        '#312e81'
      )
    );

    const kpiCols = shortStaffForTikTok;
    const bcKpiBody: TableCell[][] = [
      [
        headerCell('STT', 'center'),
        headerCell('Hạng mục KPI'),
        ...kpiCols.map((n) => headerCell(n, 'center')),
      ],
    ];

    bonusData.kpiRows.forEach((row, rIdx) => {
      if (row.type === 'section_header') {
        bcKpiBody.push([
          { text: row.stt || '3', alignment: 'center', bold: true, fontSize: 7.5, color: NAVY_DARK, fillColor: NAVY_SOFT },
          {
            text: row.label,
            bold: true,
            fontSize: 7.8,
            color: NAVY_DARK,
            fillColor: NAVY_SOFT,
            colSpan: 1 + kpiCols.length,
          },
          ...kpiCols.map(() => ({ text: '', fillColor: NAVY_SOFT })),
        ]);
        return;
      }

      if (row.type === 'single_link') {
        const firstVal = row.values.find(Boolean) || 'LIVESTREAM';
        const firstLink = row.links.find((l) => isHttpUrl(l)) || (isHttpUrl(firstVal) ? firstVal : '');
        bcKpiBody.push([
          { text: row.stt || '—', alignment: 'center', fontSize: 7.5, color: SLATE_500, fillColor: rIdx % 2 === 1 ? ROW_ALT : undefined },
          { text: row.label, bold: true, fontSize: 7.5, color: SLATE_900, fillColor: rIdx % 2 === 1 ? ROW_ALT : undefined },
          {
            text: firstLink ? `${shortenLinkDisplay(firstVal)} (Mở link)` : firstVal || '—',
            ...(firstLink ? { link: firstLink, decoration: 'underline' as const, color: '#1d4ed8' } : { color: SLATE_500 }),
            alignment: 'center',
            fontSize: 7.4,
            colSpan: kpiCols.length,
            fillColor: rIdx % 2 === 1 ? ROW_ALT : undefined,
          },
          ...kpiCols.slice(1).map(() => ({ text: '', fillColor: rIdx % 2 === 1 ? ROW_ALT : undefined })),
        ]);
        return;
      }

      const fill = rIdx % 2 === 1 ? ROW_ALT : undefined;
      bcKpiBody.push([
        { text: row.stt || '—', alignment: 'center', fontSize: 7.3, color: SLATE_500, fillColor: fill },
        { text: row.label, bold: row.type !== 'input', fontSize: 7.4, color: SLATE_900, fillColor: fill },
        ...kpiCols.map((_, cIdx) => {
          const val = (row.values[cIdx] || '').trim();
          const link = (row.links[cIdx] || '').trim();
          const targetUrl = isHttpUrl(link) ? link : isHttpUrl(val) ? val : '';
          if (!val && !targetUrl) {
            return { text: '—', alignment: 'center' as const, fontSize: 7.2, color: '#94a3b8', fillColor: fill };
          }
          if (targetUrl) {
            return {
              text: shortenLinkDisplay(val || targetUrl),
              link: targetUrl,
              decoration: 'underline' as const,
              alignment: 'center' as const,
              fontSize: 6.9,
              color: '#1d4ed8',
              fillColor: row.type === 'input' ? GREEN_BG : fill,
            };
          }
          return {
            text: shortenLinkDisplay(val),
            alignment: 'center' as const,
            fontSize: 7.2,
            color: SLATE_900,
            fillColor: row.type === 'input' ? GREEN_BG : fill,
          };
        }),
      ]);
    });

    content.push({
      table: {
        headerRows: 1,
        widths: [24, 158, ...kpiCols.map(() => '*')],
        body: bcKpiBody,
      },
      layout: COMPACT_TABLE_LAYOUT,
    });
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
              text: 'Hệ thống quản lý cửa hàng HT23 · Dữ liệu đồng bộ từ Google Sheets',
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
      title: `Bao cao Tong hop & Thuong HT23 (${getTodayVN()})`,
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

async function getPdfMakeRuntime(): Promise<PdfMakeRuntime> {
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
    })();
  }
  return pdfMakeReadyPromise;
}

export async function exportCombinedReportPdf(
  input: ExportCombinedReportPdfInput
): Promise<string> {
  const pdfMake = await getPdfMakeRuntime();
  const docDefinition = buildDocumentDefinition(input);
  const dateStr = getTodayVN();
  const fileName = `Bao_Cao_Tong_Hop_Thuong_HT23_${dateStr}.pdf`;
  await pdfMake.createPdf(docDefinition).download(fileName);
  return fileName;
}
