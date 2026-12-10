export type BonusSubTab =
  | 'combo'
  | 'bill'
  | 'vntt'
  | 'kpi'
  | 'kpi_tiktok'
  | 'vong_kieng'
  | 'voucher_sn'
  | 'thu_cu_moi';

export interface ComboBonusRecord {
  id: string;
  hoaDon: string;
  khachHang: string;
  sp10K: string;
  sp14K: string;
  sp18K: string;
  charm24K: string;
  slCombo: number;
  nhanVien: string;
  thuong: number; // VND
}

export interface BillBonusRecord {
  id: string;
  hoaDon: string;
  maHang: string;
  giaTriBill: number;
  nhanVien: string;
}

export type VnttCategory = 'VNTT' | 'TTP' | 'LN';

export interface VnttRecord {
  id: string;
  hoaDon: string;
  maHang: string;
  khachHang: string;
  phanLoai: VnttCategory[];
  soLuong: number;
  thanhTien: number;
  nhanVien: string;
}

export interface VoucherSnRecord {
  id: string;
  rowNumber?: number;
  cuaHang: string;
  ngay: string; // YYYY-MM-DD
  soHd: string;
  tenKh: string;
  sanPham: string;
  thanhTien: number;
  nhanVien: string;
}

export interface ThuCuMoiRecord {
  id: string;
  rowNumber?: number;
  cuaHang: string;
  hoaDonDoi: string;
  khachHang: string;
  sanPhamMoi: string;
  thanhTien: number;
  nhanVien: string;
}

export interface KpiTiktokRecord {
  id: string;
  hoaDon: string;
  khachHang: string;
  sanPham: string;
  thanhTien: number;
  fileDinhKem: string;
  nhanVien: string;
  cuaHang: string;
}

export interface VongKiengRecord {
  id: string;
  rowNumber?: number;
  hoaDon: string;
  khachHang: string;
  sanPham: string;
  giaTriBill: number;
  nhanVien: string;
}

export interface KpiEntryState {
  // key: `${rowKey}:${staffShort}` -> text/url
  cells: Record<string, string>;
  livestreamUrl: string;
}

export interface BonusReportStore {
  combo: ComboBonusRecord[];
  bill: BillBonusRecord[];
  vntt: VnttRecord[];
  kpi: KpiEntryState;
  voucherSn: VoucherSnRecord[];
  thuCuMoi: ThuCuMoiRecord[];
}

export const BONUS_STAFF_LIST = [
  'Nguyễn Thị Hà Trang',
  'Võ Hồng Thu',
  'Đỗ Khánh Quỳnh',
  'Lê Nguyễn Khả Nhi',
  'Nguyễn Thị Trúc Vy',
] as const;

export const BONUS_KPI_SHORT_STAFF = ['Nhi', 'Vy', 'Quỳnh', 'Thu', 'Trang'] as const;

export const BONUS_STAFF_STYLE_BY_RANK = [
  { dot: '#1e3a8a', bar: '#243b70' },
  { dot: '#2563eb', bar: '#3b5bdb' },
  { dot: '#60a5fa', bar: '#6b85d6' },
  { dot: '#c084fc', bar: '#bd75d8' },
  { dot: '#9333ea', bar: '#9d4edd' },
];

export const BONUS_STORAGE_KEY = 'ht23_bonus_report_store_v1';

export const KPI_TABLE_ITEMS = [
  {
    key: 'gg_maps',
    stt: '1',
    label: 'BÁO CÁO ĐÁNH GIÁ GOOGLE MAP 20 LƯỢT/ NHÂN VIÊN',
    type: 'drive_per_staff' as const,
    suffix: '23-GG',
    checklistMatch: 'google maps',
  },
  {
    key: 'livestream',
    stt: '2',
    label: 'BÁO CÁO PHIÊN LIVESTREAM 5 PHIÊN/ NHÂN VIÊN',
    type: 'single_link' as const,
    linkLabel: 'LIVESTREAM',
  },
  {
    key: 'tiktok_header',
    stt: '3',
    label: 'BÁO CÁO VIDEO TIKTOK (5 VIDEO)',
    type: 'section_header' as const,
  },
  { key: 'tiktok_1', stt: '—', label: 'Link video 1', type: 'input' as const },
  { key: 'tiktok_2', stt: '—', label: 'Link video 2', type: 'input' as const },
  { key: 'tiktok_3', stt: '—', label: 'Link video 3', type: 'input' as const },
  { key: 'tiktok_4', stt: '—', label: 'Link video 4', type: 'input' as const },
  { key: 'tiktok_5', stt: '—', label: 'Link video 5', type: 'input' as const },
  {
    key: 'don_tiktok',
    stt: '4',
    label: 'ĐƠN BÁN TIKTOK ( TỪ 5 BILL)',
    type: 'drive_per_staff' as const,
    suffix: '23-TT',
    checklistMatch: 'đơn bán tiktok',
  },
  {
    key: 'feedback',
    stt: '5',
    label: 'FEEDBACK ( TỪ 5 FEEDBACK)',
    type: 'drive_per_staff' as const,
    suffix: '23-FB',
    checklistMatch: 'feedback',
  },
  {
    key: 'checkin',
    stt: '6',
    label: 'BÁO CÁO CHECK-IN GG MAPS',
    type: 'drive_per_staff' as const,
    suffix: '23-CHECK',
    checklistMatch: 'checkin',
  },
] as const;

export const INITIAL_BONUS_STORE: BonusReportStore = {
  combo: [
    {
      id: 'cb-1',
      hoaDon: '261205-HT23-341821',
      khachHang: 'NGÔ THỊ KIM HIẾN',
      sp10K: 'BT500, CHOTBTHOA, CHOTBTHOA',
      sp14K: 'NC345KCM, NC345KCW',
      sp18K: '',
      charm24K: '',
      slCombo: 1,
      nhanVien: 'Đỗ Khánh Quỳnh',
      thuong: 40000,
    },
    {
      id: 'cb-2',
      hoaDon: '261205-HT23-341469',
      khachHang: 'BODO HERBERT GRAUSS',
      sp10K: '',
      sp14K: 'BT118, DCZ142LDIA',
      sp18K: '',
      charm24K: '',
      slCombo: 1,
      nhanVien: 'Võ Hồng Thu',
      thuong: 40000,
    },
    {
      id: 'cb-3',
      hoaDon: '261204-HT23-340619',
      khachHang: 'PHẠM THỊ HẢI',
      sp10K: '',
      sp14K: 'NC709LDIAW, NC709LDIAM, DCD01, MDMAMD701',
      sp18K: '',
      charm24K: '',
      slCombo: 2,
      nhanVien: 'Nguyễn Thị Hà Trang',
      thuong: 60000,
    },
    {
      id: 'cb-4',
      hoaDon: '261204-HT23-340380',
      khachHang: 'Trần Hồ Xuân Ly',
      sp10K: 'BTAM100, CHOTBTHOA, CHOTBTHOA',
      sp14K: 'BT367',
      sp18K: '',
      charm24K: '',
      slCombo: 1,
      nhanVien: 'Nguyễn Thị Trúc Vy',
      thuong: 40000,
    },
    {
      id: 'cb-5',
      hoaDon: '261203-HT23-339476',
      khachHang: 'VŨ LÊ YẾN PHƯƠNG',
      sp10K: 'LCZ04, BTAM66, MDMAMD690, CHOTBTHOA, CHOTBTHOA',
      sp14K: 'DC00',
      sp18K: '',
      charm24K: '',
      slCombo: 3,
      nhanVien: 'Nguyễn Thị Hà Trang',
      thuong: 90000,
    },
    {
      id: 'cb-6',
      hoaDon: '261202-HT23-337920',
      khachHang: 'Ngọc Hà',
      sp10K: 'DCPTB427',
      sp14K: 'BT388',
      sp18K: '',
      charm24K: '',
      slCombo: 1,
      nhanVien: 'Đỗ Khánh Quỳnh',
      thuong: 40000,
    },
    {
      id: 'cb-7',
      hoaDon: '261202-HT23-337857',
      khachHang: 'Đỗ Minh Tiến',
      sp10K: 'NC670MOW, NC670MOM, NZ019',
      sp14K: '',
      sp18K: '',
      charm24K: '',
      slCombo: 1,
      nhanVien: 'Lê Nguyễn Khả Nhi',
      thuong: 40000,
    },
    {
      id: 'cb-8',
      hoaDon: '261201-HT23-335111',
      khachHang: 'Trịnh Thị Tú Sương',
      sp10K: 'BT496, BT178',
      sp14K: '',
      sp18K: '',
      charm24K: '',
      slCombo: 1,
      nhanVien: 'Võ Hồng Thu',
      thuong: 40000,
    },
    {
      id: 'cb-9',
      hoaDon: '261201-HT23-335073',
      khachHang: 'LÂM THỊ KIM DIỆU',
      sp10K: 'NC786M, NC786W, NZ019',
      sp14K: '',
      sp18K: '',
      charm24K: '',
      slCombo: 1,
      nhanVien: 'Võ Hồng Thu',
      thuong: 40000,
    },
    {
      id: 'cb-10',
      hoaDon: '261201-HT23-333314',
      khachHang: 'NGUYỄN THỊ BÍCH NGỌC',
      sp10K: 'NC643MOW, NC858MOM',
      sp14K: '',
      sp18K: '',
      charm24K: '',
      slCombo: 1,
      nhanVien: 'Nguyễn Thị Hà Trang',
      thuong: 30000,
    },
  ],
  bill: [
    {
      id: 'bl-1',
      hoaDon: '261206-HT23-342194',
      maHang: 'NC841W, NC841M',
      giaTriBill: 15108800,
      nhanVien: 'Đỗ Khánh Quỳnh',
    },
    {
      id: 'bl-2',
      hoaDon: '261205-HT23-341963',
      maHang: 'NC851M, NC851W',
      giaTriBill: 15410900,
      nhanVien: 'Đỗ Khánh Quỳnh',
    },
    {
      id: 'bl-3',
      hoaDon: '261205-HT23-341821',
      maHang: 'NC345KCM, NC345KCW, BT500, CHOTBTHOA, CHOTBTHOA',
      giaTriBill: 26303300,
      nhanVien: 'Đỗ Khánh Quỳnh',
    },
    {
      id: 'bl-4',
      hoaDon: '261205-HT23-341520',
      maHang: 'NDINO248LDIA, LDIA5.0',
      giaTriBill: 28356300,
      nhanVien: 'Võ Hồng Thu',
    },
    {
      id: 'bl-5',
      hoaDon: '261205-HT23-341469',
      maHang: 'BT118, DCZ142LDIA, LDIA4.0',
      giaTriBill: 15575400,
      nhanVien: 'Võ Hồng Thu',
    },
    {
      id: 'bl-6',
      hoaDon: '261204-HT23-340619',
      maHang: 'NC709LDIAW, LDIA3.65, NC709LDIAM, LDIA3.6, DCD01, MDMAMD701',
      giaTriBill: 49931250,
      nhanVien: 'Nguyễn Thị Hà Trang',
    },
    {
      id: 'bl-7',
      hoaDon: '261204-HT23-340265',
      maHang: 'LDIA5.09, NDINO206LDIA',
      giaTriBill: 25131300,
      nhanVien: 'Đỗ Khánh Quỳnh',
    },
    {
      id: 'bl-8',
      hoaDon: '261201-HT23-335073',
      maHang: 'NC786M, NC786W, NZ019',
      giaTriBill: 19708200,
      nhanVien: 'Võ Hồng Thu',
    },
    {
      id: 'bl-9',
      hoaDon: '261201-HT23-333314',
      maHang: 'NDINO252MO, MOIS5.0, NC643MOW, NC858MOM',
      giaTriBill: 36135000,
      nhanVien: 'Nguyễn Thị Hà Trang',
    },
  ],
  vntt: [
    {
      id: 'vn-1',
      hoaDon: '261206-HT23-342387',
      maHang: 'THANTAIPHATO 1',
      khachHang: 'PHẠM HUỲNH NHƯ Ý',
      phanLoai: ['TTP'],
      soLuong: 2,
      thanhTien: 1375000,
      nhanVien: 'Nguyễn Thị Hà Trang',
    },
    {
      id: 'vn-2',
      hoaDon: '261206-HT23-342147',
      maHang: 'THUY, THANTAIPHATO 1',
      khachHang: 'NGUYỄN CHÍNH',
      phanLoai: ['TTP', 'LN'],
      soLuong: 5,
      thanhTien: 4125000,
      nhanVien: 'Đỗ Khánh Quỳnh',
    },
    {
      id: 'vn-3',
      hoaDon: '261205-HT23-341855',
      maHang: 'VNTT0.5C',
      khachHang: 'NGUYỄN XUÂN BẢO TRÂM',
      phanLoai: ['VNTT'],
      soLuong: 2,
      thanhTien: 6875000,
      nhanVien: 'Nguyễn Thị Trúc Vy',
    },
    {
      id: 'vn-4',
      hoaDon: '261205-HT23-341763',
      maHang: 'HOA',
      khachHang: 'TRẦN NGUYỄN PHƯƠNG LINH',
      phanLoai: ['LN'],
      soLuong: 1,
      thanhTien: 1375000,
      nhanVien: 'Nguyễn Thị Trúc Vy',
    },
    {
      id: 'vn-5',
      hoaDon: '261205-HT23-341299',
      maHang: 'VNTT0.5C',
      khachHang: 'TRẦN QUỐC VŨ',
      phanLoai: ['VNTT'],
      soLuong: 2,
      thanhTien: 6875000,
      nhanVien: 'Lê Nguyễn Khả Nhi',
    },
    {
      id: 'vn-6',
      hoaDon: '261204-HT23-340633',
      maHang: 'KIM, MOC, THO',
      khachHang: 'ĐOÀN VĂN ĐỊNH',
      phanLoai: ['LN'],
      soLuong: 3,
      thanhTien: 4050000,
      nhanVien: 'Lê Nguyễn Khả Nhi',
    },
    {
      id: 'vn-7',
      hoaDon: '261203-HT23-339246',
      maHang: 'VNTT0.5C',
      khachHang: 'Ngô Văn Hưng',
      phanLoai: ['VNTT'],
      soLuong: 2,
      thanhTien: 6700000,
      nhanVien: 'Nguyễn Thị Trúc Vy',
    },
    {
      id: 'vn-8',
      hoaDon: '261203-HT23-338534',
      maHang: 'KIM',
      khachHang: 'NGUYỄN MINH THẢO',
      phanLoai: ['LN'],
      soLuong: 1,
      thanhTien: 1340000,
      nhanVien: 'Đỗ Khánh Quỳnh',
    },
    {
      id: 'vn-9',
      hoaDon: '261202-HT23-337936',
      maHang: 'VNTT1C',
      khachHang: 'ĐỖ QUỐC HUY',
      phanLoai: ['VNTT'],
      soLuong: 10,
      thanhTien: 66850000,
      nhanVien: 'Lê Nguyễn Khả Nhi',
    },
    {
      id: 'vn-10',
      hoaDon: '261202-HT23-337751',
      maHang: 'VNTT2C, VNTT1C',
      khachHang: 'Đỗ Xuân Tĩnh',
      phanLoai: ['VNTT'],
      soLuong: 17,
      thanhTien: 133700000,
      nhanVien: 'Lê Nguyễn Khả Nhi',
    },
    {
      id: 'vn-11',
      hoaDon: '261201-HT23-335912',
      maHang: 'VNTT1C',
      khachHang: 'LÊ THỊ BÍCH PHƯỢNG',
      phanLoai: ['VNTT'],
      soLuong: 1,
      thanhTien: 6685000,
      nhanVien: 'Lê Nguyễn Khả Nhi',
    },
    {
      id: 'vn-12',
      hoaDon: '261201-HT23-334820',
      maHang: 'KIM, THUY',
      khachHang: 'NGUYỄN THỊ HỒNG NHUNG',
      phanLoai: ['LN'],
      soLuong: 2,
      thanhTien: 2674000,
      nhanVien: 'Nguyễn Thị Trúc Vy',
    },
  ],
  kpi: {
    cells: {},
    livestreamUrl: 'https://drive.google.com',
  },
  voucherSn: [],
  thuCuMoi: [
    {
      id: 'tcm-1',
      cuaHang: 'HT23',
      hoaDonDoi: '261205-HT23-341350',
      khachHang: 'NGUYỄN TIẾN THÀNH',
      sanPhamMoi: 'NC757MO',
      thanhTien: 13202100,
      nhanVien: 'Võ Hồng Thu',
    },
    {
      id: 'tcm-2',
      cuaHang: 'HT23',
      hoaDonDoi: '261204-HT23-340591',
      khachHang: 'Lê Thanh Thư',
      sanPhamMoi: 'LZ055',
      thanhTien: 2988000,
      nhanVien: 'Nguyễn Thị Trúc Vy',
    },
    {
      id: 'tcm-3',
      cuaHang: 'HT23',
      hoaDonDoi: '261204-HT23-340511',
      khachHang: 'Hồ Thị Như Thủy',
      sanPhamMoi: 'BT500',
      thanhTien: 2348100,
      nhanVien: 'Nguyễn Thị Hà Trang',
    },
    {
      id: 'tcm-4',
      cuaHang: 'HT23',
      hoaDonDoi: '261204-HT23-340177',
      khachHang: 'Văn Thị Hương Trà',
      sanPhamMoi: 'NDINO229MO',
      thanhTien: 12210300,
      nhanVien: 'Lê Nguyễn Khả Nhi',
    },
  ],
};

export function loadBonusReportStore(): BonusReportStore {
  try {
    const raw = localStorage.getItem(BONUS_STORAGE_KEY);
    if (!raw) return INITIAL_BONUS_STORE;
    const parsed = JSON.parse(raw) as Partial<BonusReportStore>;
    return {
      combo: Array.isArray(parsed.combo) ? parsed.combo : INITIAL_BONUS_STORE.combo,
      bill: Array.isArray(parsed.bill) ? parsed.bill : INITIAL_BONUS_STORE.bill,
      vntt: Array.isArray(parsed.vntt) ? parsed.vntt : INITIAL_BONUS_STORE.vntt,
      kpi: parsed.kpi ? { ...INITIAL_BONUS_STORE.kpi, ...parsed.kpi } : INITIAL_BONUS_STORE.kpi,
      voucherSn: Array.isArray(parsed.voucherSn) ? parsed.voucherSn : INITIAL_BONUS_STORE.voucherSn,
      thuCuMoi: Array.isArray(parsed.thuCuMoi) ? parsed.thuCuMoi : INITIAL_BONUS_STORE.thuCuMoi,
    };
  } catch {
    return INITIAL_BONUS_STORE;
  }
}

export function saveBonusReportStore(store: BonusReportStore): void {
  try {
    localStorage.setItem(BONUS_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage errors
  }
}

export function computeBillReward(giaTriBill: number): number {
  if (giaTriBill >= 25_000_000) {
    return Math.round(giaTriBill * 0.005);
  }
  return 0;
}
