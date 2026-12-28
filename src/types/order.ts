export type AppModule = 'home' | 'orders' | 'summary' | 'bonus' | 'schedule' | 'customer_care' | 'inventory' | 'promotions' | 'gold_calc' | 'contacts' | 'file_archive' | 'reminders' | 'shift_close' | 'permissions' | 'google_sheet';

export type ActiveTab = 'entry' | 'tracking';

export type OrderType = 'Đặt mới' | 'Lấy quầy' | string;

export type TrackingStatusFilter =
  | 'all'
  | 'due_unreturned'
  | 'unreturned'
  | 'no_goods'
  | 'has_goods_unreturned'
  | 'due_no_goods'
  | 'returned';

export interface OrderRecord {
  id: string;
  rowNumber: number;
  stt: number;
  ngayLap: string; // YYYY-MM-DD
  nhanVien: string;
  khachHang: string;
  maDon: string;
  loaiDon: OrderType;
  maHang: string;
  soLuong: number;
  tongTien: number;
  ngayHen: string; // YYYY-MM-DD or ''
  daCoHang: boolean;
  ngayNhanHang: string; // YYYY-MM-DD or ''
  ghiChu: string;
  traHang: boolean;
  ngayTra: string; // YYYY-MM-DD or ''
}

export interface OrderFormValues {
  khachHang: string;
  maDon: string;
  loaiDon: string;
  nhanVien: string;
  ngayLap: string; // YYYY-MM-DD
  maHang: string;
  soLuong: number;
  tongTien: string;
  ngayHen: string; // YYYY-MM-DD
  ghiChu: string;
}

export interface OrderLocalOverride {
  daCoHang?: boolean;
  ngayNhanHang?: string;
  traHang?: boolean;
  ngayTra?: string;
  ghiChu?: string;
  khachHang?: string;
  maDon?: string;
  loaiDon?: string;
  nhanVien?: string;
  ngayLap?: string;
  maHang?: string;
  soLuong?: number;
  tongTien?: number;
  ngayHen?: string;
  deleted?: boolean;
}
