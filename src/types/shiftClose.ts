export interface ShiftCloseDailySlipData {
  tongDoanhThu?: string;
  tienDatCu?: string;
  tienCaThe?: string;
  tienDatMoi?: string;
  khac?: string;
  tiepQuy?: string;
  thucNop?: string;
  visaDat?: string;
  hangMuaLai?: string;
  gold10k?: string;
  gold14k?: string;
  gold18k?: string;
  gold24k?: string;
  goldCe?: string;
}

export interface ShiftCloseDailyEntry {
  day: number; // 1..31
  doanhThu: number; // B: DOANH THU
  caThe: number; // C: CÀ THẺ
  ckQrMb: number; // D: CHUYỂN KHOẢN QR MB
  cod: number; // E: COD
  tm24k: number; // F: TM 24K
  traCoc: number; // H: TRẢ CỌC (Tiền mặt)
  traCocCk?: number; // TRẢ CỌC (Chuyển khoản - theo dõi)
  cocMoi: number; // I: CỌC MỚI (Tiền mặt)
  cocMoiCk?: number; // CỌC MỚI (Chuyển khoản - theo dõi)
  bHanh: number; // K: BHANH (Tiền mặt)
  tiepQuy: number; // L: TIẾP QUỸ (rút từ Tiền mặt PM vào Quỹ)
  nopThem?: number; // NỘP THÊM (bên cạnh Thực nộp)
  muaLaiTm: number; // O: MUA LẠI - Tiền mặt
  muaLaiKtCk: number; // P: MUA LẠI - KT Chuyển khoản
  haoVang: number; // Q: HAO VÀNG (Tiền mặt)
  maDonHaoVang: string; // R: MÃ ĐƠN HAO VÀNG
  unsubmitted?: boolean; // Legacy flag (kept for backward compatibility)
  submitted?: boolean; // true = Đã nộp tiền hàng ngày này về công ty/ngân hàng
  submittedDate?: string; // Ngày thực hiện nộp tiền (YYYY-MM-DD theo giờ VN)
  submittedAtIso?: string; // Thời điểm bấm "Đã nộp"
  submittedAmount?: number; // Số tiền đã nộp tại thời điểm xác nhận
  dailySlip?: ShiftCloseDailySlipData; // Khung thông tin cuối ngày (Thông tin đầy đủ)
}

export interface ShiftCloseExpenseItem {
  id: string;
  day: string; // Ngày (VD: "1", "15", "")
  content: string; // Nội dung chi
  amount: number; // Số tiền (nghìn đồng)
  checked: boolean; // Legacy field
}

export interface ShiftCloseAdjustmentItem {
  id: string;
  label: string; // VD: Tiền ông địa, MKT, Thảo
  expression: string; // Hỗ trợ số hoặc phép cộng trừ VD: "891+1104-995"
  amount: number; // Giá trị đã tính từ expression
}

export interface ShiftCloseCashCountItem {
  id: string;
  label: string; // VD: Tiền mặt két 1, Tiền mặt két 2...
  expression: string; // Hỗ trợ số hoặc phép cộng trừ
  amount: number;
  linkedSubmittedDay?: number; // Nếu là dòng tự động trừ khi bấm "Đã nộp" tiền hàng ngày d
}

export interface ShiftCloseReportSnapshot {
  reportDate: string; // YYYY-MM-DD (A5 của BC CUỐI NGÀY)
  nguoiLap: string; // A13 của BC CUỐI NGÀY
  tonDauKy: number; // G43: TỒN ĐẦU KỲ
  thuKhac: number; // G46: 2. Thu khác
  ckCaNhan: number; // C37: CK CÁ NHÂN
  phanMem: number; // C39 & B10: PHẦN MỀM
  tienLech?: number; // Tiền lệch (tự trừ khỏi Tổng thực tế = Quỹ + Chưa nộp)
  lyDoLech?: string; // Lý do chênh lệch trong BC cuối ngày
  dailyEntries: ShiftCloseDailyEntry[]; // 31 ngày (1..31)
  chiPhiKhac: ShiftCloseExpenseItem[]; // T..W (sum V71)
  chiShip: ShiftCloseExpenseItem[]; // X..AA (sum Z71)
  adjustments: ShiftCloseAdjustmentItem[]; // I36:J43 (sum J44)
  cashCounts: ShiftCloseCashCountItem[]; // M43:M52 (sum M53)
  savedAtIso?: string;
  savedByName?: string;
  savedByCode?: string;
}

export interface ShiftCloseMonthData {
  monthId: string; // YYYY-MM
  year: number;
  month: number;
  reportDate: string; // YYYY-MM-DD (A5 của BC CUỐI NGÀY)
  nguoiLap: string; // A13 của BC CUỐI NGÀY
  tonDauKy: number; // G43: TỒN ĐẦU KỲ
  thuKhac: number; // G46: 2. Thu khác
  ckCaNhan: number; // C37: CK CÁ NHÂN
  phanMem: number; // C39 & B10: PHẦN MỀM
  tienLech?: number; // Tiền lệch (tự trừ khỏi Tổng thực tế = Quỹ + Chưa nộp)
  lyDoLech?: string; // Lý do chênh lệch trong BC cuối ngày
  unsubmittedMode: 'auto' | 'manual'; // auto = cộng dồn các ngày chưa bấm "Đã nộp"; manual = nhập tay
  tienHangChuaNopManual: number; // Giá trị nhập tay cho B8 khi unsubmittedMode === 'manual'
  dailyEntries: ShiftCloseDailyEntry[]; // 31 ngày (1..31)
  chiPhiKhac: ShiftCloseExpenseItem[]; // T..W (sum V71)
  chiShip: ShiftCloseExpenseItem[]; // X..AA (sum Z71)
  adjustments: ShiftCloseAdjustmentItem[]; // I36:J43 (sum J44)
  cashCounts: ShiftCloseCashCountItem[]; // M43:M52 (sum M53)
  /** Bản lưu chính thức hiển thị ở mục Thông tin đầy đủ (tách biệt với phần Nhập dữ liệu) */
  savedReport?: ShiftCloseReportSnapshot;
  /** Link Google Sheet riêng của tháng này (để thay đổi linh hoạt theo từng tháng) */
  googleSheetUrl?: string;
  /** true = Khóa đồng bộ Google Sheet (không tự đồng bộ / không cho đồng bộ lại cho đến khi mở khóa) */
  googleSheetSyncLocked?: boolean;
  googleSheetSyncLockedAtIso?: string;
  googleSheetSyncLockedBy?: string;
  updatedAtIso: string;
  updatedByName: string;
  updatedByCode: string;
}

export interface ShiftCloseDailyComputed extends ShiftCloseDailyEntry {
  dtNop: number; // J = B - C - D - E - H + I - F
  tienMat: number; // G = J
  tienMatPm: number; // Tiền mặt (PM) trước khi tiếp quỹ = J + K
  stThucNop: number; // M = (J + K) - L + nopThem (còn lại sau khi tiếp quỹ + nộp thêm)
  dt24k: number; // N = F
  pendingAmount: number; // Tiền hàng cần nộp ngày này = max(0, M) + max(0, N)
  isPendingSubmission: boolean; // true nếu pendingAmount > 0 && !submitted
  hasAnyValue: boolean;
}

export interface ShiftCloseComputedTotals {
  doanhThu: number; // B34
  caThe: number; // C34
  ckQrMb: number; // D34
  cod: number; // E34
  tm24k: number; // F34
  tienMat: number; // G34
  traCoc: number; // H34
  traCocCk: number;
  cocMoi: number; // I34
  cocMoiCk: number;
  dtNop: number; // J34 = SUM(J3:J33)
  bHanh: number; // K34
  tiepQuy: number; // L34
  stThucNop: number; // M34
  nopThem: number; // Tổng Nộp thêm
  dt24k: number; // N34
  muaLaiTm: number; // O34
  muaLaiKtCk: number; // P34
  haoVang: number; // Q34
  tongMuaLai: number; // P35 = O34 + Q34
}

export interface ShiftCloseComputedSummary {
  daily: ShiftCloseDailyComputed[];
  totals: ShiftCloseComputedTotals;
  // Chi phí khác & Chi ship
  tongChiPhiKhac: number; // V71 = SUM(V3:V70)
  tongChiShip: number; // Z71 = SUM(Z3:Z70)
  // Tổng hợp quỹ trong kỳ (G43..G50)
  tonDauKy: number; // G43
  tiepQuyTrongKy: number; // G45 = L34
  thuKhac: number; // G46
  nhapTrongKy: number; // G44 = G45 + G46
  muaLaiTrongKy: number; // G48 = P35 = O34 + Q34
  chiKhacTrongKy: number; // G49 = V71 + Z71
  xuatTrongKy: number; // G47 = G48 + G49
  tonCuoiKy: number; // G50 = G43 + G44 - G47
  // Kiểm đếm & đối chiếu Sổ Quỹ (C36..C40, J44, M53)
  tongQuyLe: number; // J44 = SUM(J36:J43)
  tongKiemDemTienMat: number; // M53 = SUM(M43:M52)
  tienLech: number; // Tiền lệch tự trừ khỏi Tổng thực tế (Quỹ + Chưa nộp)
  tonTienMat: number; // Tổng tiền mặt kiểm đếm = M53
  tienMatThucTe: number; // C36 = M53 + J44
  ckCaNhan: number; // C37
  unsubmittedDays: number[]; // Các ngày đang còn tiền hàng chưa nộp về
  submittedDays: number[]; // Các ngày đã xác nhận nộp tiền
  tienHangChuaNopAuto: number; // Tổng tiền hàng chưa nộp cộng dồn qua các ngày chưa bấm "Đã nộp"
  tienHangChuaNopVe: number; // B8 thực tế dùng trong công thức (auto)
  tongSoQuy: number; // C38 = G50 + tienHangChuaNopVe - tienLech
  phanMem: number; // C39 & B10
  chenhLechSoQuy: number; // C40 = C36 + C37 - C38
  // Báo cáo cuối ngày (BC CUỐI NGÀY: B7..B11)
  bcQuy: number; // B7 = G50
  bcTienHangChuaNopVe: number; // B8 = tienHangChuaNopVe
  bcTongThucTe: number; // B9 = B7 + B8 - tienLech
  bcPhanMem: number; // B10 = phanMem
  bcChenhLech: number; // B11 = B10 - B9
}
