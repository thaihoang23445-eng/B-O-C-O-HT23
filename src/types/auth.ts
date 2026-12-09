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
  // Quản trị tài khoản
  canManageAccounts: boolean;
}

export function getPermissionsForRole(role: UserRole): RolePermissions {
  const isAdmin = role === 'admin';
  const staffAllowedBonusTabs = new Set<BonusSubTab>(['voucher_sn', 'thu_cu_moi']);

  return {
    isAdmin,
    // Nhân viên: toàn quyền nhập, sửa, xóa và cập nhật trạng thái trong mục Theo dõi đặt hàng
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
    // Quản lý tài khoản: chỉ Admin
    canManageAccounts: isAdmin,
  };
}
