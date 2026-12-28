import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import type { AuthUser, ManagedAccount, UserRole } from '../types/auth';
import { isSpecialAllStaffAccount } from '../types/auth';
import type { ScheduleStaffMember } from '../data/workScheduleData';
import {
  changeOwnPassword,
  createManagedAccount,
  deleteManagedAccount,
  fetchManagedAccounts,
  subscribeManagedAccountsFromCloud,
  syncLocalAccountsToCloudIfNeeded,
  updateManagedAccount,
} from '../services/authApi';

interface AccountManagementModalProps {
  open: boolean;
  currentUser: AuthUser;
  storeStaff: ScheduleStaffMember[];
  onClose: () => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onOpenPermissionsForAccount?: (code: string) => void;
  onDirectoryChanged?: (
    accounts: ManagedAccount[],
    changedAccount?: { code: string; name: string; role: UserRole; action: 'created' | 'updated' | 'deleted' }
  ) => void;
}

export const AccountManagementModal: React.FC<AccountManagementModalProps> = ({
  open,
  currentUser,
  storeStaff,
  onClose,
  onNotify,
  onOpenPermissionsForAccount,
  onDirectoryChanged,
}) => {
  const [accounts, setAccounts] = useState<ManagedAccount[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create / Edit state
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [roleInput, setRoleInput] = useState<UserRole>('staff');
  const [passwordInput, setPasswordInput] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const loadAccounts = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      await syncLocalAccountsToCloudIfNeeded(currentUser);
      const list = await fetchManagedAccounts();
      setAccounts(list);
      onDirectoryChanged?.(list);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể tải danh sách tài khoản.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [currentUser, onDirectoryChanged]);

  useEffect(() => {
    if (!open) return;
    void loadAccounts();
    const unsubscribe = subscribeManagedAccountsFromCloud(
      (list) => {
        setAccounts(list);
        onDirectoryChanged?.(list);
      },
      (err) => {
        setErrorMsg((prev) => prev || err.message);
      }
    );
    return () => unsubscribe();
  }, [open, loadAccounts, onDirectoryChanged]);

  if (!open) return null;

  const resetForm = () => {
    setEditingCode(null);
    setCodeInput('');
    setNameInput('');
    setRoleInput('staff');
    setPasswordInput('');
    setErrorMsg(null);
  };

  const handleQuickFillStaff = (member: { code: string; name: string; role?: UserRole }) => {
    setEditingCode(null);
    setCodeInput(member.code.toUpperCase());
    setNameInput(member.name);
    setRoleInput(member.role || 'staff');
    setPasswordInput('');
    setErrorMsg(null);
  };

  const handleStartEdit = (acc: ManagedAccount) => {
    setEditingCode(acc.code);
    setCodeInput(acc.code);
    setNameInput(acc.name);
    setRoleInput(acc.role);
    setPasswordInput('');
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setErrorMsg(null);

    const code = codeInput.trim().toUpperCase();
    const name = nameInput.trim();

    if (!code) {
      setErrorMsg('Vui lòng nhập Mã NV.');
      return;
    }
    if (name.length < 2) {
      setErrorMsg('Vui lòng nhập họ tên.');
      return;
    }
    if (!editingCode && passwordInput.length < 4) {
      setErrorMsg('Mật khẩu tài khoản mới cần tối thiểu 4 ký tự.');
      return;
    }
    if (editingCode && passwordInput.length > 0 && passwordInput.length < 4) {
      setErrorMsg('Mật khẩu mới cần tối thiểu 4 ký tự.');
      return;
    }

    setIsSaving(true);
    try {
      if (editingCode) {
        await updateManagedAccount(editingCode, {
          name,
          role: roleInput,
          password: passwordInput || undefined,
        });
        const list = await fetchManagedAccounts();
        setAccounts(list);
        onDirectoryChanged?.(list, {
          code: editingCode,
          name,
          role: roleInput,
          action: 'updated',
        });
        onNotify(
          'success',
          roleInput === 'staff'
            ? `Đã cập nhật nhân viên ${name} (${editingCode}) và đồng bộ vào tất cả các mục, Báo cáo tổng hợp & Lịch làm việc.`
            : `Đã cập nhật và đồng bộ tài khoản ${editingCode} lên đám mây.`
        );
      } else {
        await createManagedAccount({
          code,
          name,
          role: roleInput,
          password: passwordInput,
        });
        const list = await fetchManagedAccounts();
        setAccounts(list);
        onDirectoryChanged?.(list, {
          code,
          name,
          role: roleInput,
          action: 'created',
        });
        onNotify(
          'success',
          roleInput === 'staff'
            ? `Đã tạo nhân viên ${name} (${code}) và tự động thêm vào các lựa chọn nhân viên, Báo cáo tổng hợp & Lịch làm việc.`
            : `Đã tạo và đồng bộ tài khoản ${code} (${name}) lên đám mây.`
        );
      }
      resetForm();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể lưu tài khoản.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (acc: ManagedAccount) => {
    setErrorMsg(null);
    try {
      await deleteManagedAccount(acc.code);
      const list = await fetchManagedAccounts();
      setAccounts(list);
      onDirectoryChanged?.(list, {
        code: acc.code,
        name: acc.name,
        role: acc.role,
        action: 'deleted',
      });
      onNotify('success', `Đã xóa tài khoản ${acc.code} trên đám mây.`);
      if (editingCode === acc.code) resetForm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể xóa tài khoản.');
    }
  };

  const existingCodes = new Set(accounts.map((a) => a.code.toUpperCase()));
  const selfNeedsCloudSync = !existingCodes.has(currentUser.code.toUpperCase());
  const unprovisionedStaff = storeStaff.filter(
    (s) => !existingCodes.has(s.code.toUpperCase())
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0f172a]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl rounded-t-2xl sm:rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#e2e8f0] bg-[#f8fafc] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#2563eb] text-white flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[16px] md:text-[18px] font-extrabold text-[#0f172a] truncate">
                Quản lý tài khoản &amp; thêm nhân viên
              </h2>
              <p className="text-[11.5px] md:text-[13px] text-[#64748b] truncate">
                Tạo nhân viên mới để tự động đồng bộ vào các mục, Báo cáo tổng hợp &amp; Lịch làm việc
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadAccounts()}
              disabled={isLoading}
              title="Đồng bộ danh sách tài khoản từ đám mây"
              className="p-2 rounded-lg text-[#475569] hover:bg-[#e2e8f0]/60 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="p-2 rounded-lg text-[#64748b] hover:bg-[#e2e8f0]/60 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 sm:p-5 space-y-5 overflow-y-auto">
          {errorMsg && (
            <div className="rounded-xl border border-[#fecdd3] bg-[#fff1f2] px-3.5 py-2.5 text-[12.5px] font-medium text-[#be123c] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Prompt to sync current Admin account if migrating from old Google Sheet */}
          {!editingCode && selfNeedsCloudSync && (
            <div className="rounded-xl border border-[#bfdbfe] bg-[#eff6ff] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#1e3a8a]">
              <span>
                Tài khoản Quản lý <strong>{currentUser.code}</strong> chưa có mật khẩu trên đám mây mới. Bấm để tạo mật khẩu &amp; đồng bộ lên đám mây.
              </span>
              <button
                type="button"
                onClick={() =>
                  handleQuickFillStaff({
                    code: currentUser.code,
                    name: currentUser.name,
                    role: 'admin',
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg bg-[#2563eb] px-2.5 py-1 text-[11.5px] font-bold text-white cursor-pointer shrink-0"
              >
                <Plus className="w-3 h-3" />
                <span>Đồng bộ {currentUser.code}</span>
              </button>
            </div>
          )}

          {/* Quick-fill chips from Store Staff */}
          {!editingCode && unprovisionedStaff.length > 0 && (
            <div>
              <p className="text-[11.5px] md:text-[12.5px] font-bold text-[#64748b] mb-2">
                Chọn nhanh nhân viên cửa hàng chưa có tài khoản trên đám mây:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {unprovisionedStaff.map((st) => (
                  <button
                    key={st.code}
                    type="button"
                    onClick={() => handleQuickFillStaff(st)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] hover:bg-[#eff6ff] hover:border-[#93c5fd] px-2.5 py-1.5 text-[11.5px] md:text-[12.5px] font-semibold text-[#1e293b] transition-colors cursor-pointer"
                  >
                    <Plus className="w-3 h-3 text-[#2563eb]" />
                    <span className="font-mono-code text-[#2563eb]">{st.code}</span>
                    <span>· {st.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Create / Edit Form */}
          <form
            onSubmit={handleSubmit}
            className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-3.5 sm:p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h3 className="text-[13px] md:text-[14.5px] font-bold text-[#0f172a]">
                  {editingCode
                    ? `Cập nhật nhân viên / tài khoản ${editingCode}`
                    : 'Thêm nhân viên / tài khoản mới'}
                </h3>
                <p className="text-[11px] md:text-[12px] text-[#64748b] mt-0.5">
                  Khi tạo vai trò <strong>Nhân viên</strong>, hệ thống tự động thêm vào các lựa chọn nhân viên ở tất cả các mục, Báo cáo tổng hợp và Lịch làm việc.
                </p>
              </div>
              {editingCode && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-[12px] font-semibold text-[#64748b] hover:text-[#0f172a] cursor-pointer"
                >
                  Hủy sửa
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11.5px] font-bold text-[#475569] mb-1">
                  Mã NV *
                </label>
                <input
                  type="text"
                  disabled={Boolean(editingCode)}
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                  placeholder="VD: HTJ213"
                  className="w-full h-[40px] rounded-lg border border-[#cbd5e1] bg-white disabled:bg-[#f1f5f9] px-3 text-[13px] font-mono-code font-semibold text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11.5px] font-bold text-[#475569] mb-1">
                  Họ tên *
                </label>
                <input
                  type="text"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="VD: Võ Hồng Thu"
                  className="w-full h-[40px] rounded-lg border border-[#cbd5e1] bg-white px-3 text-[13px] text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11.5px] font-bold text-[#475569] mb-1">
                  Vai trò *
                </label>
                <select
                  value={roleInput}
                  onChange={(e) => setRoleInput(e.target.value as UserRole)}
                  className="w-full h-[40px] rounded-lg border border-[#cbd5e1] bg-white px-3 text-[13px] font-semibold text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                >
                  <option value="staff">Nhân viên</option>
                  <option value="admin">Quản lý (Admin)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11.5px] font-bold text-[#475569] mb-1">
                  {editingCode ? 'Đổi mật khẩu (bỏ trống nếu giữ nguyên)' : 'Mật khẩu *'}
                </label>
                <input
                  type="password"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder={editingCode ? 'Nhập mật khẩu mới...' : 'Tối thiểu 4 ký tự'}
                  className="w-full h-[40px] rounded-lg border border-[#cbd5e1] bg-white px-3 text-[13px] text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                />
              </div>
            </div>

            <p className="text-[11.5px] text-[#64748b]">
              Phân quyền nhập liệu: Tài khoản <strong>Nhân viên</strong> chỉ chọn được tên của chính mình; riêng mã <strong className="font-mono-code text-[#2563eb]">HTJ1231</strong> và <strong className="font-mono-code text-[#2563eb]">HTJ213</strong> được chọn/sửa cho tất cả nhân viên, xuất PDF và nhập file Excel; <strong>Admin</strong> toàn quyền.
            </p>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 px-4 py-2 text-[12.5px] md:text-[13.5px] font-bold text-white cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {isSaving
                    ? 'Đang đồng bộ...'
                    : editingCode
                    ? 'Lưu thay đổi'
                    : roleInput === 'staff'
                    ? 'Tạo thêm nhân viên & đồng bộ'
                    : 'Tạo tài khoản & đồng bộ'}
                </span>
              </button>
            </div>
          </form>

          {/* Accounts List */}
          <div>
            <h3 className="text-[13px] md:text-[14.5px] font-bold text-[#0f172a] mb-2.5">
              Danh sách tài khoản trên đám mây ({accounts.length})
            </h3>

            {isLoading && accounts.length === 0 ? (
              <div className="py-6 text-center text-[13px] text-[#64748b]">
                Đang tải từ đám mây...
              </div>
            ) : accounts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#cbd5e1] bg-[#f8fafc] py-6 px-4 text-center text-[12.5px] text-[#64748b]">
                Chưa có tài khoản nào trên đám mây. Hãy chọn nhân viên phía trên hoặc điền biểu mẫu để tạo và tự động đồng bộ.
              </div>
            ) : (
              <div className="space-y-2">
                {accounts.map((acc) => {
                  const isSelf = acc.code === currentUser.code;
                  const isAllStaffSpecial =
                    acc.role !== 'admin' && isSpecialAllStaffAccount(acc.code);
                  return (
                    <div
                      key={acc.code}
                      className="rounded-xl border border-[#e2e8f0] bg-white px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                            acc.role === 'admin'
                              ? 'bg-[#eef2fb] text-[#2563eb]'
                              : 'bg-[#f1f5f9] text-[#475569]'
                          }`}
                        >
                          {acc.role === 'admin' ? (
                            <Shield className="w-4 h-4" />
                          ) : (
                            <User className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono-code text-[12.5px] font-bold text-[#0f172a]">
                              {acc.code}
                            </span>
                            <span className="text-[13px] font-semibold text-[#334155] truncate">
                              {acc.name}
                            </span>
                            {isSelf && (
                              <span className="rounded bg-[#eff6ff] px-1.5 py-0.5 text-[10px] font-bold text-[#1d4ed8]">
                                Bạn
                              </span>
                            )}
                            {isAllStaffSpecial && (
                              <span className="rounded bg-[#fef3c7] px-1.5 py-0.5 text-[10px] font-bold text-[#b45309]">
                                Nhập cho tất cả NV
                              </span>
                            )}
                          </div>
                          <span
                            className={`inline-block mt-0.5 text-[11px] font-bold ${
                              acc.role === 'admin'
                                ? 'text-[#2563eb]'
                                : 'text-[#64748b]'
                            }`}
                          >
                            {acc.role === 'admin'
                              ? 'Quản lý (Toàn quyền)'
                              : isAllStaffSpecial
                              ? 'Nhân viên đặc biệt (Nhập tất cả NV)'
                              : 'Nhân viên (Chỉ nhập tên mình)'}
                          </span>
                        </div>
                      </div>

                      {!acc.isEnvManaged && (
                        <div className="inline-flex items-center gap-1 shrink-0">
                          {onOpenPermissionsForAccount && (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenPermissionsForAccount(acc.code);
                              }}
                              title="Phân quyền chi tiết cho tài khoản này"
                              className="h-8 px-2 rounded-lg text-[#2563eb] bg-[#eff6ff] hover:bg-[#dbeafe] text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                              <span className="hidden sm:inline">Phân quyền</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleStartEdit(acc)}
                            title="Sửa vai trò / đặt lại mật khẩu"
                            className="p-2 rounded-lg text-[#64748b] hover:text-[#2563eb] hover:bg-[#eff6ff] cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          {!isSelf && (
                            <button
                              type="button"
                              onClick={() => void handleDelete(acc)}
                              title="Xóa tài khoản"
                              className="p-2 rounded-lg text-[#dc2626] hover:bg-[#fef2f2] cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

interface ChangePasswordModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  open,
  onClose,
  onNotify,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setErrorMsg(null);

    if (newPassword.length < 4) {
      setErrorMsg('Mật khẩu mới cần tối thiểu 4 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('Mật khẩu nhập lại chưa khớp.');
      return;
    }

    setIsSaving(true);
    try {
      await changeOwnPassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onNotify('success', 'Đã đổi mật khẩu thành công.');
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể đổi mật khẩu.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0f172a]/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#e2e8f0] bg-[#f8fafc] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#2563eb]" />
            <h3 className="text-[15.5px] font-extrabold text-[#0f172a]">
              Đổi mật khẩu
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#64748b] hover:bg-[#e2e8f0]/60 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5">
          {errorMsg && (
            <div className="rounded-xl border border-[#fecdd3] bg-[#fff1f2] px-3 py-2 text-[12.5px] text-[#be123c] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label className="block text-[12px] font-bold text-[#475569] mb-1">
              Mật khẩu hiện tại
            </label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full h-[42px] rounded-xl border border-[#cbd5e1] px-3 text-[13.5px] focus:border-[#2563eb] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[12px] font-bold text-[#475569] mb-1">
              Mật khẩu mới
            </label>
            <input
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full h-[42px] rounded-xl border border-[#cbd5e1] px-3 text-[13.5px] focus:border-[#2563eb] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[12px] font-bold text-[#475569] mb-1">
              Nhập lại mật khẩu mới
            </label>
            <input
              type="password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full h-[42px] rounded-xl border border-[#cbd5e1] px-3 text-[13.5px] focus:border-[#2563eb] focus:outline-none"
            />
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f8fafc] px-4 py-2 text-[13px] font-semibold text-[#475569] cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 px-4 py-2 text-[13px] font-bold text-white cursor-pointer"
            >
              {isSaving ? 'Đang lưu...' : 'Lưu mật khẩu'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
