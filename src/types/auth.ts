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
  // Kiểm kê hàng hóa
  canCheckInventory: boolean;
  canManageInventoryConfig: boolean;
  // Quyền chọn tất cả nhân viên khi nhập liệu (Admin + tài khoản HTJ1231)
  canSelectAllStaff: boolean;
  // Quản trị tài khoản
  canManageAccounts: boolean;
}

export const ALL_STAFF_PRIVILEGED_CODE = 'HTJ1231';

export function normalizeStaffCode(code?: string | null): string {
  return String(code || '')
    .trim()
    .toUpperCase();
}

export function isSpecialAllStaffAccount(code?: string | null): boolean {
  return normalizeStaffCode(code) === ALL_STAFF_PRIVILEGED_CODE;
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

  return stripVietnameseAccents(userNorm) === stripVietnameseAccents(candNorm);
}

export function getPermissionsForRole(
  role: UserRole,
  userCode?: string | null
): RolePermissions {
  const isAdmin = role === 'admin';
  const canSelectAllStaff = isAdmin || isSpecialAllStaffAccount(userCode);
  const staffAllowedBonusTabs = new Set<BonusSubTab>(['voucher_sn', 'thu_cu_moi']);

  return {
    isAdmin,
    // Nhân viên: được nhập, sửa, xóa và cập nhật trạng thái trong mục Theo dõi đặt hàng
    canAddOrder: true,
    canDeleteOrder: true,
    canEditOrder: true,
    canUpdateOrderStatus: true,
    // Nhân viên & Quản lý: đều được đính kèm file dữ liệu và xuất PDF Báo cáo tổng hợp; chỉ Admin được sửa target/tuần/KPI
    canImportSummaryReport: true,
    canExportSummaryPdf: true,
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
    // Chăm sóc khách hàng: Admin toàn quyền, Nhân viên chỉ xem & chép mẫu tin nhắn
    canManageCustomerCare: isAdmin,
    // Kiểm kê hàng hóa: cả Quản lý & Nhân viên đều quét QR và nhập kiểm kê
    canCheckInventory: true,
    canManageInventoryConfig: true,
    // Nhập liệu: Nhân viên chỉ được chọn tên mình; riêng HTJ1231 và Admin được chọn tất cả nhân viên
    canSelectAllStaff,
    // Quản lý tài khoản: chỉ Admin
    canManageAccounts: isAdmin,
  };
}
