import type { BonusSubTab } from '../data/bonusReportData';
import type { AppModule } from './order';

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

export type ControllableModuleId =
  | 'summary'
  | 'bonus'
  | 'orders'
  | 'schedule'
  | 'customer_care'
  | 'inventory'
  | 'promotions'
  | 'gold_calc'
  | 'contacts'
  | 'file_archive'
  | 'reminders'
  | 'shift_close';

export const ALL_CONTROLLABLE_MODULES: readonly ControllableModuleId[] = [
  'summary',
  'bonus',
  'orders',
  'schedule',
  'customer_care',
  'inventory',
  'promotions',
  'gold_calc',
  'contacts',
  'file_archive',
  'reminders',
  'shift_close',
] as const;

export const CONTROLLABLE_MODULE_LABELS: Record<ControllableModuleId, string> = {
  summary: 'Báo cáo tổng hợp',
  bonus: 'Báo cáo thưởng',
  orders: 'Theo dõi đặt hàng',
  schedule: 'Lịch làm việc',
  customer_care: 'Chăm sóc khách hàng',
  inventory: 'Kiểm kê hàng',
  promotions: 'CTKM, Hậu mãi, Quy định',
  gold_calc: 'Tính trọng lượng & hao vàng',
  contacts: 'Thông tin liên hệ',
  file_archive: 'Lưu trữ file',
  reminders: 'Nhắc nhở',
  shift_close: 'Kết ca',
};

export type ConfigurablePermissionKey =
  | 'canSelectAllStaff'
  | 'canAddOrder'
  | 'canEditOrder'
  | 'canDeleteOrder'
  | 'canUpdateOrderStatus'
  | 'canEditAllOrders'
  | 'canImportOrdersExcel'
  | 'canImportSummaryReport'
  | 'canExportSummaryPdf'
  | 'canEditSummaryConfig'
  | 'canUseSummaryAiAnalysis'
  | 'canManageBonusReport'
  | 'canManageBonusSheetSync'
  | 'canEditKpiInline'
  | 'canRegisterShift'
  | 'canEditOfficialShift'
  | 'canManageScheduleStaff'
  | 'canSaveOfficialSchedule'
  | 'canUseScheduleAi'
  | 'canViewLeaveReport'
  | 'canManageJewelerSchedule'
  | 'canExportScheduleExcel'
  | 'canManageCustomerCare'
  | 'canImportCustomerCareExcel'
  | 'canCheckInventory'
  | 'canManageInventoryConfig'
  | 'canImportInventoryExcel'
  | 'canManagePromotions'
  | 'canManageContacts'
  | 'canManageFileArchive'
  | 'canManageReminders'
  | 'canExportShiftCloseFunds'
  | 'canEditPastShiftCloseMonths'
  | 'canManageShiftCloseSheetSync'
  | 'canManageAccounts';

export const ALL_CONFIGURABLE_PERMISSION_KEYS: readonly ConfigurablePermissionKey[] = [
  'canSelectAllStaff',
  'canAddOrder',
  'canEditOrder',
  'canDeleteOrder',
  'canUpdateOrderStatus',
  'canEditAllOrders',
  'canImportOrdersExcel',
  'canImportSummaryReport',
  'canExportSummaryPdf',
  'canEditSummaryConfig',
  'canUseSummaryAiAnalysis',
  'canManageBonusReport',
  'canManageBonusSheetSync',
  'canEditKpiInline',
  'canRegisterShift',
  'canEditOfficialShift',
  'canManageScheduleStaff',
  'canSaveOfficialSchedule',
  'canUseScheduleAi',
  'canViewLeaveReport',
  'canManageJewelerSchedule',
  'canExportScheduleExcel',
  'canManageCustomerCare',
  'canImportCustomerCareExcel',
  'canCheckInventory',
  'canManageInventoryConfig',
  'canImportInventoryExcel',
  'canManagePromotions',
  'canManageContacts',
  'canManageFileArchive',
  'canManageReminders',
  'canExportShiftCloseFunds',
  'canEditPastShiftCloseMonths',
  'canManageShiftCloseSheetSync',
  'canManageAccounts',
] as const;

export interface PermissionItemDescriptor {
  key: ConfigurablePermissionKey;
  label: string;
  description: string;
  adminOnlyCaution?: boolean;
}

export interface PermissionGroupDescriptor {
  id: string;
  title: string;
  moduleId?: ControllableModuleId;
  items: PermissionItemDescriptor[];
}

export const PERMISSION_GROUPS: readonly PermissionGroupDescriptor[] = [
  {
    id: 'general',
    title: 'Quyền chung & Quản trị hệ thống',
    items: [
      {
        key: 'canSelectAllStaff',
        label: 'Chọn & nhập thay cho tất cả nhân viên',
        description: 'Cho phép chọn tên bất kỳ nhân viên nào khi nhập đơn, thưởng và lịch kim hoàn.',
      },
      {
        key: 'canManageAccounts',
        label: 'Quản lý tài khoản & Phân quyền',
        description: 'Mở mục Tài khoản và mục Phân quyền để tạo, sửa, xóa tài khoản và cấp quyền.',
        adminOnlyCaution: true,
      },
    ],
  },
  {
    id: 'orders',
    title: 'Theo dõi đặt hàng',
    moduleId: 'orders',
    items: [
      {
        key: 'canAddOrder',
        label: 'Nhập đơn đặt hàng mới',
        description: 'Cho phép tạo đơn đặt mới hoặc lấy quầy.',
      },
      {
        key: 'canEditOrder',
        label: 'Sửa đơn đặt hàng',
        description: 'Chỉnh sửa thông tin đơn hàng (theo phạm vi bản thân hoặc tất cả).',
      },
      {
        key: 'canDeleteOrder',
        label: 'Xóa đơn đặt hàng',
        description: 'Xóa đơn đặt hàng đã nhập.',
      },
      {
        key: 'canUpdateOrderStatus',
        label: 'Cập nhật trạng thái đơn',
        description: 'Đánh dấu Đã có hàng, Trả hàng hoặc Trả một phần.',
      },
      {
        key: 'canEditAllOrders',
        label: 'Thao tác đơn của tất cả nhân viên',
        description: 'Sửa, xóa và đổi trạng thái cả đơn do nhân viên khác tạo.',
      },
      {
        key: 'canImportOrdersExcel',
        label: 'Nhập danh sách đơn từ file Excel',
        description: 'Cho phép mở công cụ nhập hàng loạt đơn đặt hàng từ Excel.',
      },
    ],
  },
  {
    id: 'summary',
    title: 'Báo cáo tổng hợp',
    moduleId: 'summary',
    items: [
      {
        key: 'canImportSummaryReport',
        label: 'Nhập file Dữ liệu tổng / Mua đổi / Bán chạy / Tồn kho',
        description: 'Cho phép tải lên các file Excel báo cáo để cập nhật số liệu tháng.',
      },
      {
        key: 'canEditSummaryConfig',
        label: 'Chỉnh sửa mục tiêu (Target), tuần & KPI',
        description: 'Sửa chỉ tiêu doanh số cửa hàng, chỉ tiêu nhân viên và thiết lập tuần.',
      },
      {
        key: 'canExportSummaryPdf',
        label: 'Xuất file PDF Báo cáo tổng hợp',
        description: 'Cho phép xuất báo cáo tổng hợp theo tháng ra file PDF.',
      },
      {
        key: 'canUseSummaryAiAnalysis',
        label: 'Phân tích Báo cáo tổng hợp bằng AI',
        description: 'Hiển thị nút Phân tích AI để AI nhận xét doanh số, KPI và xuất bản phân tích PDF.',
      },
    ],
  },
  {
    id: 'bonus',
    title: 'Báo cáo thưởng',
    moduleId: 'bonus',
    items: [
      {
        key: 'canManageBonusReport',
        label: 'Toàn quyền Báo cáo thưởng',
        description: 'Thêm, sửa, xóa mọi tab thưởng (Bill, Combo, Vòng kiềng, VNTT...) và cài đặt Target KPI.',
      },
      {
        key: 'canManageBonusSheetSync',
        label: 'Cài đặt link Google Sheet & Ngưng / Đồng bộ lại theo tháng',
        description: 'Cho phép gắn/đổi link Google Sheet từng tháng, ngưng đồng bộ hoặc đồng bộ lại và mở mục Google Sheet nguồn.',
      },
      {
        key: 'canEditKpiInline',
        label: 'Nhập link Video TikTok trong BC KPI',
        description: 'Cho phép tự cập nhật ô Video TikTok trong bảng BC KPI.',
      },
    ],
  },
  {
    id: 'schedule',
    title: 'Lịch làm việc',
    moduleId: 'schedule',
    items: [
      {
        key: 'canRegisterShift',
        label: 'Đăng ký ca làm việc',
        description: 'Nhân viên được đăng ký nguyện vọng ca làm việc theo tuần.',
      },
      {
        key: 'canEditOfficialShift',
        label: 'Sửa lịch phân ca chính thức',
        description: 'Chỉnh sửa trực tiếp ca Sáng / Chiều / Full / Off trên bảng lịch chính thức.',
      },
      {
        key: 'canManageScheduleStaff',
        label: 'Quản lý danh sách nhân sự trong lịch',
        description: 'Thêm hoặc ẩn nhân sự hiển thị trên bảng lịch phân ca.',
      },
      {
        key: 'canSaveOfficialSchedule',
        label: 'Lưu & khóa / mở khóa lịch chính thức',
        description: 'Chốt lưu lịch tháng lên đám mây và bật/tắt khóa lịch.',
      },
      {
        key: 'canUseScheduleAi',
        label: 'Dùng AI xếp ca làm việc tự động',
        description: 'Hiển thị nút AI xếp ca để tự động đề xuất lịch phân ca theo tuần.',
      },
      {
        key: 'canViewLeaveReport',
        label: 'Xem & sao chép Báo cáo đăng kí lịch nghỉ',
        description: 'Hiển thị mục Báo cáo đăng kí lịch nghỉ (mẫu HT23) dựa theo lịch phân ca đã lưu.',
      },
      {
        key: 'canManageJewelerSchedule',
        label: 'Xem & phân ca Thợ kim hoàn (HTJ1266)',
        description: 'Hiển thị tab Phân ca Thợ kim hoàn theo tháng, chỉnh sửa, lưu ca và xuất Excel thợ kim hoàn.',
      },
      {
        key: 'canExportScheduleExcel',
        label: 'Xuất file Excel lịch phân ca nhân viên',
        description: 'Hiển thị nút Xuất file Excel lịch phân ca nhân viên theo tuần.',
      },
    ],
  },
  {
    id: 'customer_care',
    title: 'Chăm sóc khách hàng',
    moduleId: 'customer_care',
    items: [
      {
        key: 'canManageCustomerCare',
        label: 'Thêm / sửa / xóa dữ liệu khách hàng',
        description: 'Toàn quyền quản lý hồ sơ khách hàng sinh nhật & lịch sử chăm sóc.',
      },
      {
        key: 'canImportCustomerCareExcel',
        label: 'Nhập danh sách khách hàng từ Excel',
        description: 'Tải lên file Excel để cập nhật danh sách khách hàng sinh nhật.',
      },
    ],
  },
  {
    id: 'inventory',
    title: 'Kiểm kê hàng hóa',
    moduleId: 'inventory',
    items: [
      {
        key: 'canCheckInventory',
        label: 'Quét QR & nhập kiểm kê',
        description: 'Quét mã QR/barcode và đánh dấu số lượng hàng hóa thực kiểm.',
      },
      {
        key: 'canManageInventoryConfig',
        label: 'Quản lý phiên kiểm kê',
        description: 'Thêm sản phẩm phát sinh ngoài danh sách và cập nhật ghi chú kiểm kê.',
      },
      {
        key: 'canImportInventoryExcel',
        label: 'Nhập file Excel danh mục kiểm kê',
        description: 'Tải lên file danh mục tồn kho mới để bắt đầu phiên kiểm kê.',
      },
    ],
  },
  {
    id: 'promotions',
    title: 'CTKM, Hậu mãi & Quy định',
    moduleId: 'promotions',
    items: [
      {
        key: 'canManagePromotions',
        label: 'Tải lên, sửa tên, sắp xếp thứ tự & xóa tài liệu CTKM / Quy định',
        description: 'Quản lý hình ảnh, file tài liệu, kéo thả sắp xếp thứ tự mục/file và các nhóm quy trình, nội quy, bảng giá.',
      },
    ],
  },
  {
    id: 'contacts',
    title: 'Thông tin liên hệ',
    moduleId: 'contacts',
    items: [
      {
        key: 'canManageContacts',
        label: 'Thêm / sửa / xóa danh bạ liên hệ',
        description: 'Chỉnh sửa danh sách gửi hàng và danh sách liên hệ các bộ phận.',
      },
    ],
  },
  {
    id: 'file_archive',
    title: 'Lưu trữ file',
    moduleId: 'file_archive',
    items: [
      {
        key: 'canManageFileArchive',
        label: 'Tạo thư mục, tải lên, sửa & xóa file',
        description: 'Toàn quyền quản lý thư mục và tài liệu trong kho Lưu trữ file.',
      },
    ],
  },
  {
    id: 'reminders',
    title: 'Nhắc nhở',
    moduleId: 'reminders',
    items: [
      {
        key: 'canManageReminders',
        label: 'Tạo, sửa, xóa & giao việc nhắc nhở',
        description: 'Lập nhắc nhở mới, chỉnh sửa nội dung và phân công cho từng nhân viên.',
      },
    ],
  },
  {
    id: 'shift_close',
    title: 'Kết ca (Sổ quỹ & Báo cáo cuối ngày)',
    moduleId: 'shift_close',
    items: [
      {
        key: 'canExportShiftCloseFunds',
        label: 'Xuất file Sổ quỹ & Xuất Tiếp quỹ',
        description: 'Hiển thị nút Xuất Sổ quỹ và Xuất Tiếp quỹ ra Excel.',
      },
      {
        key: 'canEditPastShiftCloseMonths',
        label: 'Sửa Thông tin đầy đủ & dữ liệu ngày/tháng cũ',
        description:
          'Hiển thị nút Sửa ở mục Thông tin đầy đủ, xác nhận nộp tiền hàng và chỉnh sửa số liệu ngày/tháng cũ.',
      },
      {
        key: 'canManageShiftCloseSheetSync',
        label: 'Cài đặt link Google Sheet & Khóa / Mở khóa đồng bộ',
        description:
          'Cho phép nhập, đổi, gỡ link Google Sheet từng tháng và khóa hoặc mở khóa đồng bộ Kết ca.',
      },
    ],
  },
] as const;

export interface AccountPermissionOverride {
  allowedModules?: ControllableModuleId[];
  permissions?: Partial<Record<ConfigurablePermissionKey, boolean>>;
  updatedAtIso?: string;
}

export type AccountPermissionsMap = Record<string, AccountPermissionOverride>;

export interface RolePermissions {
  isAdmin: boolean;
  // Quyền truy cập các mục trên thanh menu
  allowedModules: ControllableModuleId[];
  canAccessModule: (moduleId: AppModule) => boolean;
  // Theo dõi đặt hàng
  canAddOrder: boolean;
  canDeleteOrder: boolean;
  canEditOrder: boolean;
  canUpdateOrderStatus: boolean;
  canEditAllOrders: boolean;
  canImportOrdersExcel: boolean;
  // Báo cáo tổng hợp
  canImportSummaryReport: boolean;
  canExportSummaryPdf: boolean;
  canEditSummaryConfig: boolean;
  canUseSummaryAiAnalysis: boolean;
  // Báo cáo thưởng
  canManageBonusReport: boolean;
  canManageBonusSheetSync: boolean;
  canAddBonusTab: (tab: BonusSubTab) => boolean;
  canEditBonusTab: (tab: BonusSubTab) => boolean;
  canDeleteBonusTab: (tab: BonusSubTab) => boolean;
  canEditKpiInline: boolean;
  // Lịch làm việc
  canRegisterShift: boolean;
  canEditOfficialShift: boolean;
  canManageScheduleStaff: boolean;
  canSaveOfficialSchedule: boolean;
  canUseScheduleAi: boolean;
  canViewLeaveReport: boolean;
  canManageJewelerSchedule: boolean;
  canExportScheduleExcel: boolean;
  // Chăm sóc khách hàng
  canManageCustomerCare: boolean;
  canImportCustomerCareExcel: boolean;
  // Kiểm kê hàng hóa
  canCheckInventory: boolean;
  canManageInventoryConfig: boolean;
  canImportInventoryExcel: boolean;
  // CTKM, Hậu mãi, Quy định
  canManagePromotions: boolean;
  // Quyền chọn tất cả nhân viên khi nhập liệu (mặc định Admin + HTJ1231, HTJ213)
  canSelectAllStaff: boolean;
  // Thông tin liên hệ
  canManageContacts: boolean;
  // Lưu trữ file
  canManageFileArchive: boolean;
  // Nhắc nhở
  canManageReminders: boolean;
  // Kết ca: Xuất Sổ quỹ & Xuất Tiếp quỹ
  canExportShiftCloseFunds: boolean;
  // Kết ca: Chỉnh sửa dữ liệu tháng trước & nút Sửa ở Thông tin đầy đủ
  canEditPastShiftCloseMonths: boolean;
  // Kết ca: Cài đặt link Google Sheet & Khóa/Mở khóa đồng bộ
  canManageShiftCloseSheetSync: boolean;
  // Quản trị tài khoản & phân quyền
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

export function getDefaultConfigurablePermissions(
  role: UserRole,
  userCode?: string | null,
  userName?: string | null
): Record<ConfigurablePermissionKey, boolean> {
  const isAdmin = role === 'admin';
  const canSelectAllStaff = isAdmin || isSpecialAllStaffAccount(userCode);
  const normalizedNameAscii = stripVietnameseAccents(userName);
  const canManageContacts =
    canSelectAllStaff ||
    normalizedNameAscii === 'lam dao thang' ||
    normalizedNameAscii === 'vo hong thu';

  return {
    canSelectAllStaff,
    canAddOrder: true,
    canDeleteOrder: true,
    canEditOrder: true,
    canUpdateOrderStatus: true,
    canEditAllOrders: canSelectAllStaff,
    canImportOrdersExcel: isAdmin,
    canImportSummaryReport: isAdmin,
    canExportSummaryPdf: canSelectAllStaff,
    canEditSummaryConfig: isAdmin,
    canUseSummaryAiAnalysis: isAdmin,
    canManageBonusReport: isAdmin,
    canManageBonusSheetSync: isAdmin,
    canEditKpiInline: true,
    canRegisterShift: true,
    canEditOfficialShift: isAdmin,
    canManageScheduleStaff: isAdmin,
    canSaveOfficialSchedule: isAdmin,
    canUseScheduleAi: isAdmin,
    canViewLeaveReport: isAdmin,
    canManageJewelerSchedule: canSelectAllStaff,
    canExportScheduleExcel: canSelectAllStaff,
    canManageCustomerCare: isAdmin,
    canImportCustomerCareExcel: canSelectAllStaff,
    canCheckInventory: true,
    canManageInventoryConfig: true,
    canImportInventoryExcel: canSelectAllStaff,
    canManagePromotions: isAdmin,
    canManageContacts,
    canManageFileArchive: isAdmin,
    canManageReminders: isAdmin,
    canExportShiftCloseFunds: canManageContacts,
    canEditPastShiftCloseMonths: canManageContacts,
    canManageShiftCloseSheetSync: canManageContacts,
    canManageAccounts: isAdmin,
  };
}

export function getPermissionsForRole(
  role: UserRole,
  userCode?: string | null,
  userName?: string | null,
  customOverride?: AccountPermissionOverride | null
): RolePermissions {
  const isAdmin = role === 'admin';
  const baseFlags = getDefaultConfigurablePermissions(role, userCode, userName);
  const mergedFlags: Record<ConfigurablePermissionKey, boolean> = { ...baseFlags };

  if (customOverride?.permissions) {
    for (const key of ALL_CONFIGURABLE_PERMISSION_KEYS) {
      const val = customOverride.permissions[key];
      if (typeof val === 'boolean') {
        mergedFlags[key] = val;
      }
    }
  }

  const validModulesSet = new Set<string>(ALL_CONTROLLABLE_MODULES);
  const allowedModules: ControllableModuleId[] = Array.isArray(customOverride?.allowedModules)
    ? Array.from(
        new Set(
          customOverride.allowedModules.filter((m): m is ControllableModuleId =>
            validModulesSet.has(m)
          )
        )
      )
    : [...ALL_CONTROLLABLE_MODULES];

  const allowedModulesSet = new Set<string>(allowedModules);
  const staffAllowedBonusTabs = new Set<BonusSubTab>(['voucher_sn', 'thu_cu_moi']);

  return {
    isAdmin,
    allowedModules,
    canAccessModule: (moduleId: AppModule) => {
      if (moduleId === 'home') return true;
      if (moduleId === 'permissions') return mergedFlags.canManageAccounts || isAdmin;
      if (moduleId === 'google_sheet') {
        return (
          mergedFlags.canManageAccounts ||
          mergedFlags.canManageBonusReport ||
          mergedFlags.canManageBonusSheetSync ||
          isAdmin
        );
      }
      return allowedModulesSet.has(moduleId);
    },
    canAddOrder: mergedFlags.canAddOrder,
    canDeleteOrder: mergedFlags.canDeleteOrder,
    canEditOrder: mergedFlags.canEditOrder,
    canUpdateOrderStatus: mergedFlags.canUpdateOrderStatus,
    canEditAllOrders: mergedFlags.canEditAllOrders,
    canImportOrdersExcel: mergedFlags.canImportOrdersExcel,
    canImportSummaryReport: mergedFlags.canImportSummaryReport,
    canExportSummaryPdf: mergedFlags.canExportSummaryPdf,
    canEditSummaryConfig: mergedFlags.canEditSummaryConfig,
    canUseSummaryAiAnalysis: mergedFlags.canUseSummaryAiAnalysis,
    canManageBonusReport: mergedFlags.canManageBonusReport,
    canManageBonusSheetSync: mergedFlags.canManageBonusSheetSync,
    canAddBonusTab: (tab) => mergedFlags.canManageBonusReport || staffAllowedBonusTabs.has(tab),
    canEditBonusTab: () => mergedFlags.canManageBonusReport,
    canDeleteBonusTab: (tab) => mergedFlags.canManageBonusReport || staffAllowedBonusTabs.has(tab),
    canEditKpiInline: mergedFlags.canEditKpiInline,
    canRegisterShift: mergedFlags.canRegisterShift,
    canEditOfficialShift: mergedFlags.canEditOfficialShift,
    canManageScheduleStaff: mergedFlags.canManageScheduleStaff,
    canSaveOfficialSchedule: mergedFlags.canSaveOfficialSchedule,
    canUseScheduleAi: mergedFlags.canUseScheduleAi,
    canViewLeaveReport: mergedFlags.canViewLeaveReport,
    canManageJewelerSchedule: mergedFlags.canManageJewelerSchedule,
    canExportScheduleExcel: mergedFlags.canExportScheduleExcel,
    canManageCustomerCare: mergedFlags.canManageCustomerCare,
    canImportCustomerCareExcel: mergedFlags.canImportCustomerCareExcel,
    canCheckInventory: mergedFlags.canCheckInventory,
    canManageInventoryConfig: mergedFlags.canManageInventoryConfig,
    canImportInventoryExcel: mergedFlags.canImportInventoryExcel,
    canManagePromotions: mergedFlags.canManagePromotions,
    canSelectAllStaff: mergedFlags.canSelectAllStaff,
    canManageContacts: mergedFlags.canManageContacts,
    canManageFileArchive: mergedFlags.canManageFileArchive,
    canManageReminders: mergedFlags.canManageReminders,
    canExportShiftCloseFunds: mergedFlags.canExportShiftCloseFunds,
    canEditPastShiftCloseMonths: mergedFlags.canEditPastShiftCloseMonths,
    canManageShiftCloseSheetSync: mergedFlags.canManageShiftCloseSheetSync,
    canManageAccounts: mergedFlags.canManageAccounts || isAdmin,
  };
}
