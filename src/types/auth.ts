import type { BonusSubTab } from '../data/bonusReportData';

export type UserRole = 'admin' | 'staff';

export interface AuthUser {
  code: string;
  name: string;
  role: UserRole;
}

export interface ManagedAccount extends AuthUser {
  createdAt: string;
  updatedAt: string;
  isEnvManaged?: boolean;
}

export interface RolePermissions {
  isAdmin: boolean;
  // Theo dõi đặt hàng
  canAddOrder: boolean;
  canDeleteOrder: boolean;
  canEditOrder: boolean;
  canUpdateOrderStatus: boolean;
  canEditAllOrders: boolean;
  // Báo cáo tổng hợp
  canImportSummaryReport: boolean;
  canExportSummaryPdf: boolean;
  canEditSummaryConfig: boolean;
  // Báo cáo thưởng
  canAddBonusTab: (tab: BonusSubTab) => boolean;
  canEditBonusTab: (tab: BonusSubTab) => boolean;
  canDeleteBonusTab: (tab: BonusSubTab) => boolean;
  canEditKpiInline: boolean;
  // Lịch làm việc
  canRegisterShift: boolean;
  canEditOfficialShift: boolean;
  canManageScheduleStaff: boolean;
  canSaveOfficialSchedule: boolean;
  // Chăm sóc khách hàng
  canManageCustomerCare: boolean;
  canImportCustomerCareExcel: boolean;
  // Kiểm kê hàng hóa
  canCheckInventory: boolean;
  canManageInventoryConfig: boolean;
  canImportInventoryExcel: boolean;
  // Quyền chọn tất cả nhân viên khi nhập liệu (Admin + tài khoản HTJ1231, HTJ213)
  canSelectAllStaff: boolean;
  // Thông tin liên hệ (Admin + Lâm Đạo Thắng + Võ Hồng Thu được thêm/sửa/xóa)
  canManageContacts: boolean;
  // Kết ca: Xuất Sổ quỹ & Xuất Tiếp quỹ (Admin + Võ Hồng Thu + Lâm Đạo Thắng)
  canExportShiftCloseFunds: boolean;
  // Kết ca: Chỉnh sửa dữ liệu các tháng trước tháng hiện tại (Admin + Lâm Đạo Thắng + Võ Hồng Thu)
  canEditPastShiftCloseMonths: boolean;
  // Quản trị tài khoản
  canManageAccounts: boolean;
}

export const ALL_STAFF_PRIVILEGED_CODE = 'HTJ1231';
export const ALL_STAFF_PRIVILEGED_CODES = ['HTJ1231', 'HTJ213'] as const;

export function normalizeStaffCode(code?: string | null): string {
  return String(code || '')
    .trim()
    .toUpperCase();
}

export function isSpecialAllStaffAccount(code?: string | null): boolean {
  const normalized = normalizeStaffCode(code);
  return (ALL_STAFF_PRIVILEGED_CODES as readonly string[]).includes(normalized);
}

export function normalizeVietnameseText(value?: string | null): string {
  return String(value || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function stripVietnameseAccents(value?: string | null): string {
  return normalizeVietnameseText(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

/**
 * Identifies store manager / non-report staff (e.g. Lâm Đạo Thắng / HTJ1231)
 * who should remain active in Login, Account Management, and Work Schedule,
 * but must NEVER appear in Summary Report, Bonus Report, or exported PDFs.
 */
export function isExcludedFromReportsStaff(
  code?: string | null,
  name?: string | null
): boolean {
  const normCode = normalizeStaffCode(code);
  if (normCode === 'HTJ1231') return true;

  const isExcludedLabel = (value?: string | null): boolean => {
    const ascii = stripVietnameseAccents(value);
    if (!ascii) return false;
    return (
      ascii === 'lam dao thang' ||
      ascii === 'dao thang' ||
      ascii === 'htj1231' ||
      ascii === 'quan ly cua hang' ||
      ascii === 'quan ly' ||
      ascii === 'admin'
    );
  };

  return isExcludedLabel(code) || isExcludedLabel(name);
}

/**
 * Matches a logged-in user's full name against either a full staff name
 * (e.g. "Nguyễn Thị Hà Trang") or a short KPI column name (e.g. "Trang").
 */
export function matchesStaffDisplayName(
  userFullName?: string | null,
  candidateName?: string | null
): boolean {
  const userNorm = normalizeVietnameseText(userFullName);
  const candNorm = normalizeVietnameseText(candidateName);
  if (!userNorm || !candNorm) return false;
  if (userNorm === candNorm) return true;

  const userParts = userNorm.split(' ').filter(Boolean);
  const candParts = candNorm.split(' ').filter(Boolean);

  if (candParts.length === 1) {
    const userLast = userParts[userParts.length - 1] || '';
    if (userLast === candNorm) return true;
    return stripVietnameseAccents(userLast) === stripVietnameseAccents(candNorm);
  }

  if (userParts.length === 1) {
    const candLast = candParts[candParts.length - 1] || '';
    if (candLast === userNorm) return true;
    return stripVietnameseAccents(candLast) === stripVietnameseAccents(userNorm);
  }

  return stripVietnameseAccents(userNorm) === stripVietnameseAccents(candNorm);
}

export function getPermissionsForRole(
  role: UserRole,
  userCode?: string | null,
  userName?: string | null
): RolePermissions {
  const isAdmin = role === 'admin';
  const canSelectAllStaff = isAdmin || isSpecialAllStaffAccount(userCode);
  const normalizedNameAscii = stripVietnameseAccents(userName);
  const canManageContacts =
    canSelectAllStaff ||
    normalizedNameAscii === 'lam dao thang' ||
    normalizedNameAscii === 'vo hong thu';
  const staffAllowedBonusTabs = new Set<BonusSubTab>(['voucher_sn', 'thu_cu_moi']);

  return {
    isAdmin,
    // Nhân viên: được nhập đơn; khi sửa/xóa/cập nhật trạng thái ở Theo dõi chỉ thao tác được dòng của chính mình (trừ Admin, HTJ1231, HTJ213)
    canAddOrder: true,
    canDeleteOrder: true,
    canEditOrder: true,
    canUpdateOrderStatus: true,
    canEditAllOrders: canSelectAllStaff,
    // Chỉ Admin được đính kèm file Dữ liệu tổng/Mua đổi/Bán chạy/Tồn kho và sửa target/tuần/KPI; Admin, HTJ1231, HTJ213 được xuất PDF Báo cáo tổng hợp
    canImportSummaryReport: isAdmin,
    canExportSummaryPdf: canSelectAllStaff,
    canEditSummaryConfig: isAdmin,
    // Nhân viên: được nhập và xóa ở mục Voucher SN & Thu cũ mới, và nhập các ô Video TikTok trong BC KPI
    canAddBonusTab: (tab) => isAdmin || staffAllowedBonusTabs.has(tab),
    canEditBonusTab: () => isAdmin,
    canDeleteBonusTab: (tab) => isAdmin || staffAllowedBonusTabs.has(tab),
    canEditKpiInline: true,
    // Nhân viên: chỉ được nhập Đăng kí ca trong Lịch làm việc
    canRegisterShift: true,
    canEditOfficialShift: isAdmin,
    canManageScheduleStaff: isAdmin,
    canSaveOfficialSchedule: isAdmin,
    // Chăm sóc khách hàng: Admin toàn quyền CRUD; chỉ Admin, HTJ1231, HTJ213 được nhập file Excel
    canManageCustomerCare: isAdmin,
    canImportCustomerCareExcel: canSelectAllStaff,
    // Kiểm kê hàng hóa: cả Quản lý & Nhân viên đều quét QR và nhập kiểm kê; chỉ Admin, HTJ1231, HTJ213 được nhập file Excel
    canCheckInventory: true,
    canManageInventoryConfig: true,
    canImportInventoryExcel: canSelectAllStaff,
    // Nhập liệu: Nhân viên chỉ được chọn tên mình; riêng HTJ1231, HTJ213 và Admin được chọn tất cả nhân viên
    canSelectAllStaff,
    // Thông tin liên hệ: Admin, Lâm Đạo Thắng, Võ Hồng Thu được thêm/sửa/xóa
    canManageContacts,
    // Kết ca: Xuất Sổ quỹ & Xuất Tiếp quỹ chỉ dành cho Admin, Võ Hồng Thu và Lâm Đạo Thắng
    canExportShiftCloseFunds: canManageContacts,
    // Kết ca: Chỉnh sửa dữ liệu tháng trước chỉ dành cho Admin, Lâm Đạo Thắng và Võ Hồng Thu
    canEditPastShiftCloseMonths: canManageContacts,
    // Quản lý tài khoản: chỉ Admin
    canManageAccounts: isAdmin,
  };
}
