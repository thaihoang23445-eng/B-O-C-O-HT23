export type InventoryDiscrepancyType =
  | 'matched'      // Đã scan khớp đúng SL tồn (slKiem === soLuong)
  | 'unscanned'    // Chưa scan (slKiem === 0)
  | 'shortage'     // Lệch thiếu SL (0 < slKiem < soLuong)
  | 'overage'      // Lệch thừa SL (slKiem > soLuong)
  | 'extra';       // Hàng thừa ngoài file Excel

export interface InventoryItem {
  id: string;
  stt: number;
  barcode: string;
  maHang: string;
  tenHang: string;
  thongTinSp: string;
  ho: string;
  nhomGia: string;
  loai: string;
  size: string;
  mau: string;
  soLuong: number; // SL tồn theo file Excel
  ttl: number; // Tổng trọng lượng
  tlDa: number; // Trọng lượng đá
  tlv: number; // Trọng lượng vàng
  giaBan: number;
  giaCong: number;
  ghiChu2Nl: string;
  // Kết quả kiểm kê thực tế
  checked: boolean;
  slKiem: number;
  nguoiKiem: string;
  thoiGianKiem: string;
  ghiChuKiem: string;
  isExtra?: boolean; // Mã quét không có trong file Excel
}

export interface InventoryCheckOverride {
  checked: boolean;
  slKiem: number;
  nguoiKiem: string;
  thoiGianKiem: string;
  ghiChuKiem: string;
  updatedAt: number;
}

export interface InventoryDatasetMeta {
  title: string;
  fileName: string;
  reportDate: string;
  warehouseCode: string;
  warehouseName: string;
  importedAt: string;
}

export interface ScanLogEntry {
  id: string;
  code: string;
  result: 'checked' | 'incremented' | 'overage' | 'surplus' | 'duplicate';
  itemName?: string;
  maHang?: string;
  loai?: string;
  slKiem: number;
  soLuong: number;
  scannedBy: string;
  scannedAt: string;
}
