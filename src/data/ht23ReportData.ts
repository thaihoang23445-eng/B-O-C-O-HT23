export type SummarySubTab = 'overview' | 'staff_groups' | 'kpi';

export interface StaffReportItem {
  name: string;
  dotColor: string;
  barColor: string;
  monthActual: number;
  todayActual: number;
  todayTarget: number;
  monthTarget: number;
  projectedPct: number;
  aovCurrent: number; // in VND
  aovWeek: number;
  iptCurrent: number;
  iptWeek: number;
  weekDaily: Array<number | null>; // [T2 30-11, T3 01-12, T4 02-12, T5 03-12, T6 04-12, T7 05-12, CN 06-12]
  groupCounts: Record<string, number>;
}

export interface DailySalesEntry {
  day: number; // 1..31
  label: string; // "01-12"
  sales: number;
  dailyTarget: number | null; // null for completed historical days without target column
}

export interface WeeklyTargetConfig {
  id: number;
  label: string;
  target: number;
  actual: number;
  projected: number;
}

export interface StoreTargetConfig {
  storeMonthTarget: number;
  storeTodayTarget: number;
  missingUntilToday: number;
  weeklyTargets: [number, number, number, number];
}

export const HT23_TARGET_STORAGE_KEY = 'ht23_report_target_config_v1';

export const DEFAULT_TARGET_CONFIG: StoreTargetConfig = {
  storeMonthTarget: 1979000000,
  storeTodayTarget: 61901294,
  missingUntilToday: 13500000,
  weeklyTargets: [539100000, 463900000, 550400000, 525600000],
};

export function loadStoreTargetConfig(): StoreTargetConfig {
  try {
    const raw = localStorage.getItem(HT23_TARGET_STORAGE_KEY);
    if (!raw) return DEFAULT_TARGET_CONFIG;
    return { ...DEFAULT_TARGET_CONFIG, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_TARGET_CONFIG;
  }
}

export function saveStoreTargetConfig(cfg: StoreTargetConfig) {
  try {
    localStorage.setItem(HT23_TARGET_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}

export const PRODUCT_GROUP_COLUMNS = [
  'NC',
  'NO',
  'BT',
  '24K',
  'DC',
  'MD',
  'L',
  'C',
  'DPT',
  'LDIA',
  'LN',
  'MOIS',
  'NAM',
  'V',
  'NCKC',
] as const;

export const WEEK_DAYS_HEADER = [
  { dayName: 'THỨ HAI', date: '30-11' },
  { dayName: 'THỨ BA', date: '01-12' },
  { dayName: 'THỨ TƯ', date: '02-12' },
  { dayName: 'THỨ NĂM', date: '03-12' },
  { dayName: 'THỨ SÁU', date: '04-12' },
  { dayName: 'THỨ BẢY', date: '05-12' },
  { dayName: 'CHỦ NHẬT', date: '06-12' },
];

export const HT23_STAFF_REPORT: StaffReportItem[] = [
  {
    name: 'Lê Nguyễn Khả Nhi',
    dotColor: '#1e3a8a',
    barColor: '#243b70',
    monthActual: 30000000,
    todayActual: 0,
    todayTarget: 14100000,
    monthTarget: 395800000,
    projectedPct: 39.2,
    aovCurrent: 3000000,
    aovWeek: 3000000,
    iptCurrent: 1.5,
    iptWeek: 1.5,
    weekDaily: [null, null, 12700000, null, 17300000, null, null],
    groupCounts: {
      NC: 2,
      NO: 1,
      BT: 0,
      '24K': 19,
      DC: 1,
      MD: 0,
      L: 0,
      C: 0,
      DPT: 0,
      LDIA: 0,
      LN: 0,
      MOIS: 1,
      NAM: 1,
      V: 0,
      NCKC: 0,
    },
  },
  {
    name: 'Nguyễn Thị Trúc Vy',
    dotColor: '#2563eb',
    barColor: '#3b5bdb',
    monthActual: 50400000,
    todayActual: 0,
    todayTarget: 13300000,
    monthTarget: 395800000,
    projectedPct: 65.8,
    aovCurrent: 7200000,
    aovWeek: 7200000,
    iptCurrent: 1.71,
    iptWeek: 1.71,
    weekDaily: [null, 3400000, 14500000, 9400000, 11300000, 11900000, null],
    groupCounts: {
      NC: 0,
      NO: 1,
      BT: 3,
      '24K': 5,
      DC: 0,
      MD: 0,
      L: 3,
      C: 0,
      DPT: 0,
      LDIA: 2,
      LN: 0,
      MOIS: 1,
      NAM: 1,
      V: 0,
      NCKC: 0,
    },
  },
  {
    name: 'Đỗ Khánh Quỳnh',
    dotColor: '#60a5fa',
    barColor: '#6b85d6',
    monthActual: 87800000,
    todayActual: 0,
    todayTarget: 11800000,
    monthTarget: 395800000,
    projectedPct: 114.7,
    aovCurrent: 8000000,
    aovWeek: 8000000,
    iptCurrent: 1.91,
    iptWeek: 1.91,
    weekDaily: [null, 4400000, 10100000, null, 29400000, 43900000, null],
    groupCounts: {
      NC: 2,
      NO: 1,
      BT: 8,
      '24K': 1,
      DC: 1,
      MD: 0,
      L: 0,
      C: 0,
      DPT: 0,
      LDIA: 2,
      LN: 1,
      MOIS: 0,
      NAM: 2,
      V: 0,
      NCKC: 2,
    },
  },
  {
    name: 'Võ Hồng Thu',
    dotColor: '#b779db',
    barColor: '#b779db',
    monthActual: 88900000,
    todayActual: 0,
    todayTarget: 11800000,
    monthTarget: 395800000,
    projectedPct: 116.1,
    aovCurrent: 9900000,
    aovWeek: 9900000,
    iptCurrent: 1.89,
    iptWeek: 1.89,
    weekDaily: [null, 30700000, null, null, null, 58200000, null],
    groupCounts: {
      NC: 4,
      NO: 0,
      BT: 5,
      '24K': 0,
      DC: 0,
      MD: 1,
      L: 1,
      C: 0,
      DPT: 0,
      LDIA: 4,
      LN: 1,
      MOIS: 0,
      NAM: 1,
      V: 0,
      NCKC: 0,
    },
  },
  {
    name: 'Nguyễn Thị Hà Trang',
    dotColor: '#9333ea',
    barColor: '#9333ea',
    monthActual: 112466350,
    todayActual: 0,
    todayTarget: 10900000,
    monthTarget: 395800000,
    projectedPct: 146.7,
    aovCurrent: 12500000,
    aovWeek: 12500000,
    iptCurrent: 2.44,
    iptWeek: 2.44,
    weekDaily: [null, 36100000, null, 18800000, 55100000, 2400000, null],
    groupCounts: {
      NC: 2,
      NO: 1,
      BT: 4,
      '24K': 0,
      DC: 2,
      MD: 2,
      L: 1,
      C: 0,
      DPT: 0,
      LDIA: 2,
      LN: 0,
      MOIS: 1,
      NAM: 3,
      V: 0,
      NCKC: 0,
    },
  },
];

// Daily store sales for December (01-12 to 31-12)
export const HT23_DAILY_SALES: DailySalesEntry[] = [
  { day: 1, label: '01-12', sales: 74608150, dailyTarget: null },
  { day: 2, label: '02-12', sales: 37267850, dailyTarget: null },
  { day: 3, label: '03-12', sales: 28188700, dailyTarget: null },
  { day: 4, label: '04-12', sales: 113118350, dailyTarget: null },
  { day: 5, label: '05-12', sales: 116383300, dailyTarget: null },
  ...Array.from({ length: 26 }, (_, idx) => {
    const day = idx + 6;
    return {
      day,
      label: `${String(day).padStart(2, '0')}-12`,
      sales: 0,
      dailyTarget: 61901294,
    };
  }),
];

export const TOP_PRODUCT_GROUPS_CURRENT = [
  { code: '24K', count: 25, color: '#243b70' },
  { code: 'BT', count: 20, color: '#3b5bdb' },
  { code: 'NC', count: 10, color: '#758fd6' },
  { code: 'LDIA', count: 10, color: '#bd83dc' },
  { code: 'NAM', count: 8, color: '#a84fd8' },
  { code: 'L', count: 5, color: '#8431a8' },
  { code: 'NO', count: 4, color: '#243b70' },
  { code: 'DC', count: 4, color: '#3b5bdb' },
  { code: 'MD', count: 3, color: '#758fd6' },
  { code: 'MOIS', count: 3, color: '#bd83dc' },
  { code: 'LN', count: 2, color: '#a84fd8' },
];

export const TOP_SKU_3M = [
  { code: 'CHOTBTHOA', count: 9 },
  { code: 'NC641M', count: 8 },
  { code: 'DC00', count: 7 },
  { code: 'NZ019', count: 7 },
  { code: 'DC3P', count: 6 },
  { code: 'NC641MOW', count: 6 },
  { code: 'NC861M', count: 5 },
  { code: 'NC858MOW', count: 4 },
  { code: 'NC337M', count: 3 },
  { code: 'NC564M', count: 3 },
  { code: 'NC643MOW', count: 3 },
  { code: 'NDINO19', count: 3 },
  { code: 'NLF442', count: 3 },
  { code: 'NZ027', count: 3 },
];

export const TOP_GROUP_3M = [
  { code: 'NC - VV - 14K', count: 43 },
  { code: '24K - VV - 24K', count: 22 },
  { code: 'NC - VV - 10K', count: 21 },
  { code: 'NAM - VV - 10K', count: 16 },
  { code: 'NO - VT - 14K', count: 16 },
  { code: 'BT - VV - 14K', count: 15 },
  { code: 'HOP - - 0K', count: 15 },
  { code: 'MOIS - D - 0K', count: 12 },
  { code: 'L - VV - 10K', count: 10 },
  { code: 'LN - VV - 24K', count: 10 },
];

/**
 * Formats VND compactly in Vietnamese: 30000000 -> "30 tr", 112400000 -> "112,4 tr", 1910000000 -> "1,91 tỷ"
 */
export function formatShortVND(amount: number): string {
  if (!amount || amount <= 0) return '0';
  if (amount >= 1_000_000_000) {
    const val = amount / 1_000_000_000;
    const formatted = Number(val.toFixed(2)).toLocaleString('vi-VN');
    return `${formatted} tỷ`;
  }
  const millions = amount / 1_000_000;
  const formatted = Number(millions.toFixed(1)).toLocaleString('vi-VN');
  return `${formatted} tr`;
}

export function formatPctVN(pct: number): string {
  return `${pct.toFixed(1).replace('.', ',')}%`;
}

export function formatDecimalVN(num: number): string {
  return String(num).replace('.', ',');
}
