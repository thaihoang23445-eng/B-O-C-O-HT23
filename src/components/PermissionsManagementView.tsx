import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Eye,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  User,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import {
  ALL_CONFIGURABLE_PERMISSION_KEYS,
  ALL_CONTROLLABLE_MODULES,
  CONTROLLABLE_MODULE_LABELS,
  getDefaultConfigurablePermissions,
  normalizeStaffCode,
  PERMISSION_GROUPS,
  stripVietnameseAccents,
  type AccountPermissionOverride,
  type AccountPermissionsMap,
  type AuthUser,
  type ConfigurablePermissionKey,
  type ControllableModuleId,
  type ManagedAccount,
  type UserRole,
} from '../types/auth';
import {
  fetchManagedAccounts,
  updateManagedAccount,
} from '../services/authApi';
import { saveAccountPermissionOverrideToCloud } from '../services/permissionsApi';
import { publishActivityNotification } from '../services/activityNotificationApi';

interface PermissionsManagementViewProps {
  currentUser: AuthUser;
  accounts: ManagedAccount[];
  permissionsMap: AccountPermissionsMap;
  initialSelectedCode?: string | null;
  onClearInitialSelectedCode?: () => void;
  onPermissionsMapChanged: (nextMap: AccountPermissionsMap) => void;
  onAccountsChanged: (nextAccounts: ManagedAccount[]) => void;
  onOpenAccountManager: () => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

type AccountFilterTab = 'all' | 'custom' | 'admin' | 'staff';

interface AccountDraftState {
  role: UserRole;
  allowedModules: ControllableModuleId[];
  permissions: Record<ConfigurablePermissionKey, boolean>;
}

function resolveAccountEffectiveState(
  account: ManagedAccount,
  override?: AccountPermissionOverride | null
): AccountDraftState {
  const basePerms = getDefaultConfigurablePermissions(
    account.role,
    account.code,
    account.name
  );
  const perms: Record<ConfigurablePermissionKey, boolean> = { ...basePerms };
  if (override?.permissions) {
    for (const key of ALL_CONFIGURABLE_PERMISSION_KEYS) {
      const val = override.permissions[key];
      if (typeof val === 'boolean') {
        perms[key] = val;
      }
    }
  }
  const validModuleSet = new Set<string>(ALL_CONTROLLABLE_MODULES);
  const allowedModules: ControllableModuleId[] = Array.isArray(override?.allowedModules)
    ? Array.from(
        new Set(
          override.allowedModules.filter((m): m is ControllableModuleId =>
            validModuleSet.has(m)
          )
        )
      )
    : [...ALL_CONTROLLABLE_MODULES];

  return {
    role: account.role,
    allowedModules,
    permissions: perms,
  };
}

function buildCompactOverrideIfChanged(
  account: ManagedAccount,
  draft: AccountDraftState
): AccountPermissionOverride | null {
  const defaults = getDefaultConfigurablePermissions(
    draft.role,
    account.code,
    account.name
  );

  const permDiff: Partial<Record<ConfigurablePermissionKey, boolean>> = {};
  for (const key of ALL_CONFIGURABLE_PERMISSION_KEYS) {
    if (draft.permissions[key] !== defaults[key]) {
      permDiff[key] = draft.permissions[key];
    }
  }

  const allModulesSelected =
    draft.allowedModules.length === ALL_CONTROLLABLE_MODULES.length &&
    ALL_CONTROLLABLE_MODULES.every((m) => draft.allowedModules.includes(m));

  const hasPermDiff = Object.keys(permDiff).length > 0;
  if (!hasPermDiff && allModulesSelected) {
    return null;
  }

  const nextOverride: AccountPermissionOverride = {
    updatedAtIso: new Date().toISOString(),
  };
  if (!allModulesSelected) {
    nextOverride.allowedModules = [...draft.allowedModules];
  }
  if (hasPermDiff) {
    nextOverride.permissions = permDiff;
  }
  return nextOverride;
}

function areDraftsEqual(a: AccountDraftState, b: AccountDraftState): boolean {
  if (a.role !== b.role) return false;
  if (a.allowedModules.length !== b.allowedModules.length) return false;
  const setA = new Set(a.allowedModules);
  for (const m of b.allowedModules) {
    if (!setA.has(m)) return false;
  }
  for (const key of ALL_CONFIGURABLE_PERMISSION_KEYS) {
    if (a.permissions[key] !== b.permissions[key]) return false;
  }
  return true;
}

function countEnabledPermissions(
  perms: Record<ConfigurablePermissionKey, boolean>
): number {
  let count = 0;
  for (const key of ALL_CONFIGURABLE_PERMISSION_KEYS) {
    if (perms[key]) count += 1;
  }
  return count;
}

export const PermissionsManagementView: React.FC<PermissionsManagementViewProps> = ({
  currentUser,
  accounts,
  permissionsMap,
  initialSelectedCode,
  onClearInitialSelectedCode,
  onPermissionsMapChanged,
  onAccountsChanged,
  onOpenAccountManager,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterTab, setFilterTab] = useState<AccountFilterTab>('all');
  const [selectedCode, setSelectedCode] = useState<string>('');
  const [draft, setDraft] = useState<AccountDraftState | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Mobile (< lg) 2-step view: 'list' (choose account) <-> 'editor' (edit selected account)
  const [mobileScreen, setMobileScreen] = useState<'list' | 'editor'>('list');
  // Collapsible permission groups (great for compact mobile scrolling)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const normalizedCurrentCode = normalizeStaffCode(currentUser.code);

  // Sync incoming deep-link account selection (e.g., from AccountManagementModal)
  useEffect(() => {
    if (!initialSelectedCode) return;
    const norm = normalizeStaffCode(initialSelectedCode);
    if (accounts.some((a) => normalizeStaffCode(a.code) === norm)) {
      setSelectedCode(norm);
      setMobileScreen('editor');
      onClearInitialSelectedCode?.();
    }
  }, [initialSelectedCode, accounts, onClearInitialSelectedCode]);

  // Default to first available account
  useEffect(() => {
    if (accounts.length === 0) {
      setSelectedCode('');
      setDraft(null);
      return;
    }
    const stillExists = accounts.some(
      (a) => normalizeStaffCode(a.code) === selectedCode
    );
    if (!selectedCode || !stillExists) {
      const firstStaff = accounts.find((a) => a.role === 'staff');
      setSelectedCode(normalizeStaffCode((firstStaff || accounts[0]).code));
    }
  }, [accounts, selectedCode]);

  const selectedAccount = useMemo(
    () =>
      accounts.find((a) => normalizeStaffCode(a.code) === selectedCode) || null,
    [accounts, selectedCode]
  );

  const savedEffectiveState = useMemo(() => {
    if (!selectedAccount) return null;
    const code = normalizeStaffCode(selectedAccount.code);
    return resolveAccountEffectiveState(selectedAccount, permissionsMap[code]);
  }, [selectedAccount, permissionsMap]);

  // Reset draft whenever selected account or cloud permissions change
  useEffect(() => {
    if (!savedEffectiveState) {
      setDraft(null);
      return;
    }
    setDraft(savedEffectiveState);
    setSaveError(null);
  }, [selectedCode, savedEffectiveState]);

  const isSelfAccount =
    Boolean(selectedAccount) &&
    normalizeStaffCode(selectedAccount?.code) === normalizedCurrentCode;

  const isDirty = useMemo(() => {
    if (!draft || !savedEffectiveState) return false;
    return !areDraftsEqual(draft, savedEffectiveState);
  }, [draft, savedEffectiveState]);

  const defaultFlagsForDraftRole = useMemo(() => {
    if (!selectedAccount || !draft) return null;
    return getDefaultConfigurablePermissions(
      draft.role,
      selectedAccount.code,
      selectedAccount.name
    );
  }, [selectedAccount, draft]);

  const filteredAccounts = useMemo(() => {
    const q = stripVietnameseAccents(searchQuery);
    return accounts.filter((acc) => {
      const code = normalizeStaffCode(acc.code);
      const hasCustom = Boolean(permissionsMap[code]);
      if (filterTab === 'custom' && !hasCustom) return false;
      if (filterTab === 'admin' && acc.role !== 'admin') return false;
      if (filterTab === 'staff' && acc.role !== 'staff') return false;
      if (!q) return true;
      const hay = `${stripVietnameseAccents(acc.name)} ${stripVietnameseAccents(acc.code)}`;
      return hay.includes(q);
    });
  }, [accounts, permissionsMap, searchQuery, filterTab]);

  const customAccountCount = useMemo(
    () =>
      accounts.filter((a) => Boolean(permissionsMap[normalizeStaffCode(a.code)])).length,
    [accounts, permissionsMap]
  );

  const handleSelectAccount = (code: string) => {
    setSelectedCode(code);
    setMobileScreen('editor');
    if (window.innerWidth < 1024) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleRefreshAccounts = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      const list = await fetchManagedAccounts();
      onAccountsChanged(list);
      onNotify('success', 'Đã đồng bộ danh sách tài khoản mới nhất.');
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Không thể đồng bộ danh sách tài khoản.'
      );
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleToggleModule = (moduleId: ControllableModuleId) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const exists = prev.allowedModules.includes(moduleId);
      const nextModules = exists
        ? prev.allowedModules.filter((m) => m !== moduleId)
        : [...prev.allowedModules, moduleId];
      return {
        ...prev,
        allowedModules: nextModules,
      };
    });
  };

  const handleSelectAllModules = (enabled: boolean) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        allowedModules: enabled ? [...ALL_CONTROLLABLE_MODULES] : [],
      };
    });
  };

  const handleTogglePermission = (key: ConfigurablePermissionKey) => {
    if (isSelfAccount && key === 'canManageAccounts') return;
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        permissions: {
          ...prev.permissions,
          [key]: !prev.permissions[key],
        },
      };
    });
  };

  const handleToggleGroup = (
    keys: ConfigurablePermissionKey[],
    nextValue: boolean
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextPerms = { ...prev.permissions };
      for (const key of keys) {
        if (isSelfAccount && key === 'canManageAccounts' && !nextValue) {
          continue;
        }
        nextPerms[key] = nextValue;
      }
      return {
        ...prev,
        permissions: nextPerms,
      };
    });
  };

  const handleChangeRole = (nextRole: UserRole) => {
    if (!selectedAccount || isSelfAccount) return;
    const nextDefaults = getDefaultConfigurablePermissions(
      nextRole,
      selectedAccount.code,
      selectedAccount.name
    );
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        role: nextRole,
        permissions: nextDefaults,
        allowedModules: [...ALL_CONTROLLABLE_MODULES],
      };
    });
  };

  const applyPreset = (
    preset: 'role_default' | 'standard_staff' | 'shift_leader' | 'read_only' | 'full_access'
  ) => {
    if (!selectedAccount || !draft) return;

    if (preset === 'role_default') {
      const defs = getDefaultConfigurablePermissions(
        draft.role,
        selectedAccount.code,
        selectedAccount.name
      );
      setDraft({
        role: draft.role,
        allowedModules: [...ALL_CONTROLLABLE_MODULES],
        permissions: defs,
      });
      return;
    }

    if (preset === 'standard_staff') {
      const perms = getDefaultConfigurablePermissions('staff', '__STD__', '__STD__');
      if (isSelfAccount) perms.canManageAccounts = true;
      setDraft({
        ...draft,
        allowedModules: [...ALL_CONTROLLABLE_MODULES],
        permissions: perms,
      });
      return;
    }

    if (preset === 'shift_leader') {
      const perms = getDefaultConfigurablePermissions('staff', 'HTJ213', 'Võ Hồng Thu');
      if (isSelfAccount) perms.canManageAccounts = true;
      setDraft({
        ...draft,
        allowedModules: [...ALL_CONTROLLABLE_MODULES],
        permissions: perms,
      });
      return;
    }

    if (preset === 'read_only') {
      const perms = {} as Record<ConfigurablePermissionKey, boolean>;
      for (const key of ALL_CONFIGURABLE_PERMISSION_KEYS) {
        perms[key] = isSelfAccount && key === 'canManageAccounts';
      }
      setDraft({
        ...draft,
        allowedModules: [...ALL_CONTROLLABLE_MODULES],
        permissions: perms,
      });
      return;
    }

    if (preset === 'full_access') {
      const perms = {} as Record<ConfigurablePermissionKey, boolean>;
      for (const key of ALL_CONFIGURABLE_PERMISSION_KEYS) {
        perms[key] = key === 'canManageAccounts' ? draft.role === 'admin' || isSelfAccount : true;
      }
      setDraft({
        ...draft,
        allowedModules: [...ALL_CONTROLLABLE_MODULES],
        permissions: perms,
      });
    }
  };

  const handleSave = async () => {
    if (!selectedAccount || !draft || isSaving) return;
    setIsSaving(true);
    setSaveError(null);

    try {
      const targetCode = normalizeStaffCode(selectedAccount.code);
      const roleChanged = draft.role !== selectedAccount.role;

      if (roleChanged && !isSelfAccount) {
        await updateManagedAccount(targetCode, {
          name: selectedAccount.name,
          role: draft.role,
        });
        const updatedList = await fetchManagedAccounts();
        onAccountsChanged(updatedList);
      }

      const overrideToSave = buildCompactOverrideIfChanged(selectedAccount, draft);
      const nextMap = await saveAccountPermissionOverrideToCloud(
        currentUser,
        targetCode,
        overrideToSave
      );
      onPermissionsMapChanged(nextMap);

      const enabledPermsCount = countEnabledPermissions(draft.permissions);
      const detailText = overrideToSave
        ? `${draft.allowedModules.length}/${ALL_CONTROLLABLE_MODULES.length} mục · ${enabledPermsCount}/${ALL_CONFIGURABLE_PERMISSION_KEYS.length} quyền${roleChanged ? ` · Vai trò: ${draft.role === 'admin' ? 'Quản lý' : 'Nhân viên'}` : ''}`
        : `Khôi phục mặc định (${draft.role === 'admin' ? 'Quản lý' : 'Nhân viên'})`;

      void publishActivityNotification({
        actor: currentUser,
        module: 'accounts',
        actionText: `cập nhật phân quyền cho ${selectedAccount.name} (${targetCode})`,
        detail: detailText,
      });

      onNotify(
        'success',
        `Đã lưu phân quyền cho ${selectedAccount.name} (${targetCode}) và đồng bộ ngay tới các thiết bị.`
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Không thể lưu phân quyền. Vui lòng thử lại.';
      setSaveError(message);
      onNotify('error', message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetToDefaultNow = async () => {
    if (!selectedAccount || isSaving) return;
    const defaults = getDefaultConfigurablePermissions(
      selectedAccount.role,
      selectedAccount.code,
      selectedAccount.name
    );
    const defaultDraft: AccountDraftState = {
      role: selectedAccount.role,
      allowedModules: [...ALL_CONTROLLABLE_MODULES],
      permissions: defaults,
    };
    setDraft(defaultDraft);

    const targetCode = normalizeStaffCode(selectedAccount.code);
    if (!permissionsMap[targetCode]) {
      return;
    }

    setIsSaving(true);
    setSaveError(null);
    try {
      const nextMap = await saveAccountPermissionOverrideToCloud(
        currentUser,
        targetCode,
        null
      );
      onPermissionsMapChanged(nextMap);
      onNotify(
        'success',
        `Đã khôi phục phân quyền mặc định cho ${selectedAccount.name} (${targetCode}).`
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Không thể khôi phục phân quyền mặc định.';
      setSaveError(message);
      onNotify('error', message);
    } finally {
      setIsSaving(false);
    }
  };

  const allGroupsCollapsed = PERMISSION_GROUPS.every((g) => Boolean(collapsedGroups[g.id]));
  const toggleAllGroupsCollapsed = () => {
    const nextVal = !allGroupsCollapsed;
    const nextState: Record<string, boolean> = {};
    for (const g of PERMISSION_GROUPS) {
      nextState[g.id] = nextVal;
    }
    setCollapsedGroups(nextState);
  };

  const totalPermKeys = ALL_CONFIGURABLE_PERMISSION_KEYS.length;
  const enabledDraftPermsCount = draft ? countEnabledPermissions(draft.permissions) : 0;
  const enabledDraftModulesCount = draft ? draft.allowedModules.length : 0;
  const adminCount = accounts.filter((a) => a.role === 'admin').length;
  const staffCount = accounts.filter((a) => a.role === 'staff').length;

  return (
    <div className={`space-y-2.5 sm:space-y-4 ${isDirty ? 'pb-24 lg:pb-0' : ''}`}>
      {/* Top Overview & Actions Bar — compact on mobile list, hidden on mobile editor so screen focuses on toggles */}
      <div
        className={`rounded-2xl bg-white border border-[#e5e9f2] p-3 sm:p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
          mobileScreen === 'editor' ? 'hidden lg:block' : 'block'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-start gap-2.5 sm:gap-3 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#eff6ff] border border-[#dbeafe] text-[#2563eb] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4.5 h-4.5 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[14.5px] sm:text-[16.5px] font-extrabold text-[#0f172a] leading-snug">
                Phân quyền theo từng tài khoản
              </h2>
              <p className="text-[11.5px] sm:text-[13px] text-[#64748b] mt-0.5 leading-snug sm:leading-relaxed">
                Chọn tài khoản để bật/tắt mục menu và quyền thao tác chi tiết. Đồng bộ ngay lập tức trên mọi thiết bị.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenAccountManager}
              className="flex-1 sm:flex-initial h-8.5 sm:h-9 px-2.5 sm:px-3 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[#334155] text-[12px] sm:text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Users className="w-3.5 h-3.5 text-[#2563eb] shrink-0" />
              <span>Quản lý tài khoản</span>
            </button>
            <button
              type="button"
              onClick={() => void handleRefreshAccounts()}
              disabled={isRefreshing}
              className="h-8.5 sm:h-9 px-2.5 sm:px-3 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[#475569] text-[12px] sm:text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-[#2563eb]' : ''}`} />
              <span>Đồng bộ</span>
            </button>
          </div>
        </div>

        {/* Summary KPI Strip — tight 4-col bar even on phones */}
        <div className="mt-2.5 sm:mt-3 pt-2.5 sm:pt-3 border-t border-[#f1f5f9] grid grid-cols-4 gap-1.5 sm:gap-2">
          <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-2 sm:px-3 py-1.5 sm:py-2 text-center sm:text-left">
            <p className="text-[10px] sm:text-[11px] font-semibold text-[#64748b] truncate">Tài khoản</p>
            <p className="text-[15px] sm:text-[17px] font-extrabold text-[#0f172a] tabular-nums">
              {accounts.length}
            </p>
          </div>
          <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-2 sm:px-3 py-1.5 sm:py-2 text-center sm:text-left">
            <p className="text-[10px] sm:text-[11px] font-semibold text-[#64748b] truncate">Admin</p>
            <p className="text-[15px] sm:text-[17px] font-extrabold text-[#2563eb] tabular-nums">
              {adminCount}
            </p>
          </div>
          <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-2 sm:px-3 py-1.5 sm:py-2 text-center sm:text-left">
            <p className="text-[10px] sm:text-[11px] font-semibold text-[#64748b] truncate">Nhân viên</p>
            <p className="text-[15px] sm:text-[17px] font-extrabold text-[#334155] tabular-nums">
              {staffCount}
            </p>
          </div>
          <div className="rounded-xl bg-[#fffbeb] border border-[#fde68a] px-2 sm:px-3 py-1.5 sm:py-2 text-center sm:text-left">
            <p className="text-[10px] sm:text-[11px] font-semibold text-[#b45309] truncate">Tùy chỉnh</p>
            <p className="text-[15px] sm:text-[17px] font-extrabold text-[#b45309] tabular-nums">
              {customAccountCount}
            </p>
          </div>
        </div>
      </div>

      {/* Main 2-Pane Workspace (Desktop) / 2-Step Switcher (Mobile) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 items-start">
        {/* Left Pane: Account Selector List */}
        <section
          className={`lg:col-span-4 xl:col-span-4 rounded-2xl bg-white border border-[#e5e9f2] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden lg:sticky lg:top-[64px] ${
            mobileScreen === 'editor' ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="p-2.5 sm:p-3 border-b border-[#eef2f7] space-y-2 bg-[#fafcff]">
            <div className="relative">
              <Search className="w-4 h-4 text-[#94a3b8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên hoặc mã nhân viên..."
                className="w-full h-9 pl-9 pr-8 rounded-xl border border-[#cbd5e1] bg-white text-[13px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Xóa tìm kiếm"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#94a3b8] hover:text-[#475569] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-4 gap-1 rounded-xl bg-[#f1f5f9] p-1">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'custom', label: 'Riêng' },
                  { id: 'staff', label: 'NV' },
                  { id: 'admin', label: 'Admin' },
                ] as Array<{ id: AccountFilterTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`h-7 rounded-lg text-[11.5px] font-bold transition-colors cursor-pointer ${
                    filterTab === tab.id
                      ? 'bg-white text-[#2563eb] shadow-xs'
                      : 'text-[#64748b] hover:text-[#0f172a]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="lg:max-h-[calc(100dvh-230px)] lg:overflow-y-auto divide-y divide-[#f1f5f9]">
            {filteredAccounts.length === 0 ? (
              <div className="py-10 px-4 text-center text-[12.5px] text-[#64748b]">
                Không tìm thấy tài khoản phù hợp.
              </div>
            ) : (
              filteredAccounts.map((acc) => {
                const code = normalizeStaffCode(acc.code);
                const isSelected = code === selectedCode;
                const override = permissionsMap[code];
                const effective = resolveAccountEffectiveState(acc, override);
                const enabledPerms = countEnabledPermissions(effective.permissions);
                const isSelf = code === normalizedCurrentCode;

                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => handleSelectAccount(code)}
                    className={`w-full px-3 sm:px-3.5 py-2.5 sm:py-3 text-left transition-colors cursor-pointer flex items-center gap-2.5 active:bg-[#eff6ff] ${
                      isSelected
                        ? 'bg-[#eff6ff] lg:border-l-[3px] lg:border-l-[#2563eb]'
                        : 'hover:bg-[#f8fafc] lg:border-l-[3px] lg:border-l-transparent'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        acc.role === 'admin'
                          ? 'bg-[#dbeafe] text-[#2563eb]'
                          : 'bg-[#f1f5f9] text-[#475569]'
                      }`}
                    >
                      {acc.role === 'admin' ? (
                        <Shield className="w-4 h-4" />
                      ) : (
                        <User className="w-4 h-4" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[13.5px] font-bold text-[#0f172a] truncate">
                          {acc.name}
                        </span>
                        {isSelf && (
                          <span className="rounded bg-[#dbeafe] px-1.5 py-0.5 text-[10px] font-bold text-[#1d4ed8]">
                            Bạn
                          </span>
                        )}
                        {override && (
                          <span className="rounded bg-[#fef3c7] border border-[#fde68a] px-1.5 py-0.5 text-[10px] font-bold text-[#b45309]">
                            Tùy chỉnh
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-[#64748b] tabular-nums flex-wrap">
                        <span className="font-mono-code font-bold text-[#475569]">{code}</span>
                        <span className="text-[#cbd5e1]">·</span>
                        <span
                          className={`font-bold ${
                            acc.role === 'admin' ? 'text-[#2563eb]' : 'text-[#64748b]'
                          }`}
                        >
                          {acc.role === 'admin' ? 'Quản lý' : 'Nhân viên'}
                        </span>
                        <span className="text-[#cbd5e1]">·</span>
                        <span>
                          {effective.allowedModules.length}/{ALL_CONTROLLABLE_MODULES.length} mục
                        </span>
                        <span className="text-[#cbd5e1]">·</span>
                        <span>
                          {enabledPerms}/{totalPermKeys} quyền
                        </span>
                      </div>
                    </div>

                    <ChevronRight className="w-4 h-4 text-[#94a3b8] shrink-0 lg:hidden" />
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Right Pane: Granular Permissions Matrix for Selected Account */}
        <section
          className={`lg:col-span-8 xl:col-span-8 space-y-2.5 sm:space-y-4 ${
            mobileScreen === 'list' ? 'hidden lg:block' : 'block'
          }`}
        >
          {!selectedAccount || !draft ? (
            <div className="rounded-2xl bg-white border border-[#e5e9f2] p-10 text-center">
              <UserCog className="w-10 h-10 text-[#94a3b8] mx-auto mb-2.5" />
              <p className="text-[14px] font-bold text-[#334155]">
                Chưa chọn tài khoản
              </p>
              <p className="text-[12.5px] text-[#64748b] mt-1">
                Chọn một tài khoản ở danh sách bên trái hoặc tạo tài khoản mới để bắt đầu phân quyền.
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Compact Top Switcher Bar (< lg) — 1 crisp row to go back or jump between accounts */}
              <div className="lg:hidden sticky top-[48px] z-20 -mx-2.5 px-2.5 py-2 bg-white/95 backdrop-blur-md border-b border-[#e2e8f0] flex items-center gap-2 shadow-[0_2px_8px_rgba(15,23,42,0.04)]">
                <button
                  type="button"
                  onClick={() => setMobileScreen('list')}
                  className="h-9 px-2.5 rounded-xl border border-[#cbd5e1] bg-[#f8fafc] active:bg-[#f1f5f9] text-[#334155] text-[12px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Danh sách</span>
                </button>

                <div className="relative flex-1 min-w-0">
                  <select
                    aria-label="Chuyển nhanh tài khoản"
                    value={selectedCode}
                    onChange={(e) => setSelectedCode(e.target.value)}
                    className="appearance-none w-full h-9 rounded-xl border border-[#bfdbfe] bg-[#eff6ff] pl-2.5 pr-7 text-[12.5px] font-extrabold text-[#1e3a8a] truncate focus:border-[#2563eb] focus:outline-none"
                  >
                    {accounts.map((acc) => {
                      const code = normalizeStaffCode(acc.code);
                      return (
                        <option key={code} value={code}>
                          {acc.name} ({code})
                        </option>
                      );
                    })}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-[#2563eb] absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>

                {isDirty && (
                  <button
                    type="button"
                    onClick={() => void handleSave()}
                    disabled={isSaving}
                    className="h-9 px-3 rounded-xl bg-[#2563eb] text-white text-[12px] font-bold inline-flex items-center gap-1 shrink-0 shadow-xs cursor-pointer disabled:opacity-60"
                  >
                    {isSaving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    <span>Lưu</span>
                  </button>
                )}
              </div>

              {/* Selected Account Header + Role + Quick Presets (Sticky on Desktop only, normal flow on Mobile so it never blocks screen!) */}
              <div className="rounded-2xl bg-white border border-[#e5e9f2] p-3 sm:p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:sticky lg:top-[52px] lg:z-20">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-3">
                  <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                    <div
                      className={`w-10 h-10 sm:w-11 sm:h-11 rounded-xl flex items-center justify-center shrink-0 ${
                        draft.role === 'admin'
                          ? 'bg-[#2563eb] text-white'
                          : 'bg-[#f1f5f9] text-[#334155]'
                      }`}
                    >
                      {draft.role === 'admin' ? (
                        <Shield className="w-5 h-5" />
                      ) : (
                        <User className="w-5 h-5" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                        <h3 className="text-[15px] sm:text-[17px] font-extrabold text-[#0f172a] truncate">
                          {selectedAccount.name}
                        </h3>
                        <span className="font-mono-code text-[11.5px] sm:text-[12px] font-bold text-[#2563eb] bg-[#eff6ff] border border-[#bfdbfe] px-1.5 sm:px-2 py-0.5 rounded-lg">
                          {normalizeStaffCode(selectedAccount.code)}
                        </span>
                        {isDirty && (
                          <span className="rounded-lg bg-[#fff7ed] border border-[#fed7aa] px-1.5 sm:px-2 py-0.5 text-[10.5px] sm:text-[11px] font-bold text-[#c2410c]">
                            Chưa lưu
                          </span>
                        )}
                      </div>

                      <div className="mt-1 flex items-center gap-2 flex-wrap text-[11.5px] sm:text-[12px] text-[#64748b]">
                        <label className="inline-flex items-center gap-1.5 font-semibold text-[#475569]">
                          <span>Vai trò:</span>
                          <select
                            value={draft.role}
                            disabled={isSelfAccount || isSaving}
                            onChange={(e) => handleChangeRole(e.target.value as UserRole)}
                            className="h-7 rounded-lg border border-[#cbd5e1] bg-white disabled:bg-[#f1f5f9] px-2 text-[11.5px] sm:text-[12px] font-bold text-[#0f172a] focus:border-[#2563eb] focus:outline-none cursor-pointer disabled:cursor-not-allowed"
                          >
                            <option value="staff">Nhân viên</option>
                            <option value="admin">Quản lý (Admin)</option>
                          </select>
                        </label>
                        <span className="text-[#cbd5e1]">·</span>
                        <span className="tabular-nums font-medium">
                          <strong className="text-[#0f172a]">
                            {enabledDraftModulesCount}/{ALL_CONTROLLABLE_MODULES.length}
                          </strong>{' '}
                          mục ·{' '}
                          <strong className="text-[#0f172a]">
                            {enabledDraftPermsCount}/{totalPermKeys}
                          </strong>{' '}
                          quyền
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Desktop Save / Discard / Reset Buttons (Mobile uses floating bottom bar + compact reset) */}
                  <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap shrink-0">
                    {permissionsMap[normalizeStaffCode(selectedAccount.code)] && (
                      <button
                        type="button"
                        onClick={() => void handleResetToDefaultNow()}
                        disabled={isSaving}
                        title="Xóa toàn bộ cấu hình riêng và quay về mặc định theo vai trò"
                        className="h-8.5 sm:h-9 px-2.5 sm:px-3 rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f8fafc] text-[#475569] text-[11.5px] sm:text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Khôi phục mặc định</span>
                      </button>
                    )}
                    {isDirty && (
                      <button
                        type="button"
                        onClick={() => savedEffectiveState && setDraft(savedEffectiveState)}
                        disabled={isSaving}
                        className="hidden lg:inline-flex items-center justify-center h-9 px-3 rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f8fafc] text-[#64748b] text-[12px] font-bold cursor-pointer disabled:opacity-50"
                      >
                        Hủy
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleSave()}
                      disabled={isSaving || !isDirty}
                      className="hidden lg:inline-flex items-center justify-center h-9 px-4 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:bg-[#94a3b8] text-white text-[12.5px] font-bold gap-1.5 shadow-xs cursor-pointer disabled:cursor-not-allowed transition-colors"
                    >
                      {isSaving ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Save className="w-4 h-4" />
                      )}
                      <span>{isSaving ? 'Đang lưu...' : 'Lưu phân quyền'}</span>
                    </button>
                  </div>
                </div>

                {saveError && (
                  <div className="mt-2.5 rounded-xl border border-[#fecdd3] bg-[#fff1f2] px-3 py-2 text-[12px] font-medium text-[#be123c] flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{saveError}</span>
                  </div>
                )}

                {/* Quick Presets Bar — 1-line horizontal scroll on mobile so it stays super compact */}
                <div className="mt-2.5 pt-2.5 border-t border-[#f1f5f9] flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:flex-wrap">
                  <span className="inline-flex items-center gap-1 text-[11px] sm:text-[11.5px] font-bold text-[#64748b] mr-0.5 shrink-0">
                    <Sparkles className="w-3.5 h-3.5 text-[#2563eb]" />
                    <span>Mẫu:</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => applyPreset('role_default')}
                    className="h-7 px-2.5 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#eff6ff] hover:border-[#93c5fd] hover:text-[#1d4ed8] text-[11px] sm:text-[11.5px] font-semibold text-[#334155] cursor-pointer transition-colors whitespace-nowrap shrink-0"
                  >
                    Mặc định
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('standard_staff')}
                    className="h-7 px-2.5 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#eff6ff] hover:border-[#93c5fd] hover:text-[#1d4ed8] text-[11px] sm:text-[11.5px] font-semibold text-[#334155] cursor-pointer transition-colors whitespace-nowrap shrink-0"
                  >
                    NV chuẩn
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('shift_leader')}
                    className="h-7 px-2.5 rounded-lg border border-[#fde68a] bg-[#fffbeb] hover:bg-[#fef3c7] text-[11px] sm:text-[11.5px] font-semibold text-[#92400e] cursor-pointer transition-colors whitespace-nowrap shrink-0"
                  >
                    Quản lý ca
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('read_only')}
                    className="h-7 px-2.5 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#f1f5f9] text-[11px] sm:text-[11.5px] font-semibold text-[#475569] inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                  >
                    <Eye className="w-3 h-3" />
                    <span>Chỉ xem</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => applyPreset('full_access')}
                    className="h-7 px-2.5 rounded-lg border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] text-[11px] sm:text-[11.5px] font-semibold text-[#1d4ed8] inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                  >
                    <CheckCheck className="w-3 h-3" />
                    <span>Bật hết</span>
                  </button>
                </div>
              </div>

              {/* Section 1: Module Access Visibility (2 columns on mobile for compact scanning) */}
              <div className="rounded-2xl bg-white border border-[#e5e9f2] p-3 sm:p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex items-center justify-between gap-2 flex-wrap mb-2.5 sm:mb-3">
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-[#2563eb] shrink-0" />
                    <h4 className="text-[13px] sm:text-[14.5px] font-extrabold text-[#0f172a]">
                      1. Mục hiển thị trên menu ({enabledDraftModulesCount}/
                      {ALL_CONTROLLABLE_MODULES.length})
                    </h4>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleSelectAllModules(true)}
                      className="text-[11.5px] font-bold text-[#2563eb] hover:underline px-1.5 py-0.5 cursor-pointer"
                    >
                      Hiện tất cả
                    </button>
                    <span className="text-[#cbd5e1]">|</span>
                    <button
                      type="button"
                      onClick={() => handleSelectAllModules(false)}
                      className="text-[11.5px] font-bold text-[#64748b] hover:text-[#be123c] px-1.5 py-0.5 cursor-pointer"
                    >
                      Ẩn tất cả
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 xl:grid-cols-3 gap-1.5 sm:gap-2">
                  {ALL_CONTROLLABLE_MODULES.map((modId) => {
                    const isEnabled = draft.allowedModules.includes(modId);
                    return (
                      <button
                        key={modId}
                        type="button"
                        role="switch"
                        aria-checked={isEnabled}
                        onClick={() => handleToggleModule(modId)}
                        className={`min-h-[46px] rounded-xl border px-2.5 sm:px-3 py-2 flex items-center justify-between gap-2 text-left transition-all cursor-pointer active:scale-[0.99] ${
                          isEnabled
                            ? 'bg-[#f8fbff] border-[#bfdbfe] text-[#0f172a]'
                            : 'bg-[#f8fafc] border-[#e2e8f0] text-[#94a3b8]'
                        }`}
                      >
                        <span className="text-[11.5px] sm:text-[12.5px] font-bold leading-tight">
                          {CONTROLLABLE_MODULE_LABELS[modId]}
                        </span>
                        <span
                          className={`w-8.5 sm:w-9 h-5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                            isEnabled ? 'bg-[#2563eb] justify-end' : 'bg-[#cbd5e1] justify-start'
                          }`}
                        >
                          <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Section 2: Granular Action Permissions by Module (Collapsible accordions for mobile comfort) */}
              <div className="space-y-2.5 sm:space-y-3">
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <KeyRound className="w-4 h-4 text-[#2563eb] shrink-0" />
                    <h4 className="text-[13px] sm:text-[14.5px] font-extrabold text-[#0f172a]">
                      2. Quyền thao tác chi tiết
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={toggleAllGroupsCollapsed}
                    className="text-[11.5px] font-bold text-[#2563eb] hover:underline cursor-pointer"
                  >
                    {allGroupsCollapsed ? 'Mở tất cả nhóm' : 'Thu gọn nhóm'}
                  </button>
                </div>

                {PERMISSION_GROUPS.map((group) => {
                  const groupKeys = group.items.map((item) => item.key);
                  const enabledInGroup = groupKeys.filter((k) => draft.permissions[k]).length;
                  const allOn = enabledInGroup === groupKeys.length;
                  const moduleHidden =
                    Boolean(group.moduleId) &&
                    !draft.allowedModules.includes(group.moduleId!);
                  const isCollapsed = Boolean(collapsedGroups[group.id]);

                  return (
                    <div
                      key={group.id}
                      className={`rounded-2xl bg-white border shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden ${
                        moduleHidden ? 'border-[#e2e8f0] opacity-80' : 'border-[#e5e9f2]'
                      }`}
                    >
                      <div className="px-3 sm:px-4 py-2.5 bg-[#f8fafc] border-b border-[#eef2f7] flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedGroups((prev) => ({
                              ...prev,
                              [group.id]: !prev[group.id],
                            }))
                          }
                          className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <ChevronDown
                            className={`w-4 h-4 text-[#64748b] shrink-0 transition-transform ${
                              isCollapsed ? '-rotate-90' : ''
                            }`}
                          />
                          <h5 className="text-[12.5px] sm:text-[13.5px] font-extrabold text-[#0f172a] truncate">
                            {group.title}
                          </h5>
                          <span className="rounded-md bg-white border border-[#e2e8f0] px-1.5 py-0.5 text-[10.5px] sm:text-[11px] font-bold text-[#475569] tabular-nums shrink-0">
                            {enabledInGroup}/{groupKeys.length}
                          </span>
                          {moduleHidden && (
                            <span className="hidden sm:inline-flex rounded-md bg-[#fef2f2] border border-[#fecaca] px-1.5 py-0.5 text-[10.5px] font-bold text-[#b91c1c] shrink-0">
                              Đang ẩn
                            </span>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleToggleGroup(groupKeys, !allOn)}
                          className="text-[11px] sm:text-[11.5px] font-bold text-[#2563eb] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {allOn ? 'Tắt nhóm' : 'Bật nhóm'}
                        </button>
                      </div>

                      {!isCollapsed && (
                        <div className="divide-y divide-[#f1f5f9]">
                          {group.items.map((item) => {
                            const checked = draft.permissions[item.key];
                            const isDefaultVal =
                              defaultFlagsForDraftRole?.[item.key] === checked;
                            const isLockedSelfAdmin =
                              isSelfAccount && item.key === 'canManageAccounts';

                            return (
                              <div
                                key={item.key}
                                onClick={() => {
                                  if (!isLockedSelfAdmin) handleTogglePermission(item.key);
                                }}
                                className={`px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2.5 sm:gap-3 transition-colors ${
                                  isLockedSelfAdmin
                                    ? 'bg-[#fafcff] cursor-not-allowed'
                                    : 'hover:bg-[#f8fafc] active:bg-[#f1f5f9] cursor-pointer'
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-[12.5px] sm:text-[13px] font-bold text-[#0f172a] leading-snug">
                                      {item.label}
                                    </span>
                                    {!isDefaultVal && (
                                      <span className="rounded bg-[#fffbeb] border border-[#fde68a] px-1.5 py-0.5 text-[9.5px] sm:text-[10px] font-bold text-[#b45309]">
                                        Đã sửa
                                      </span>
                                    )}
                                    {item.adminOnlyCaution && (
                                      <span className="rounded bg-[#eff6ff] border border-[#bfdbfe] px-1.5 py-0.5 text-[9.5px] sm:text-[10px] font-bold text-[#1d4ed8]">
                                        Cấp cao
                                      </span>
                                    )}
                                    {isLockedSelfAdmin && (
                                      <span className="inline-flex items-center gap-1 rounded bg-[#f1f5f9] px-1.5 py-0.5 text-[9.5px] sm:text-[10px] font-bold text-[#475569]">
                                        <Lock className="w-2.5 h-2.5" />
                                        <span>Đang đăng nhập</span>
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] sm:text-[12px] text-[#64748b] mt-0.5 leading-snug sm:leading-relaxed">
                                    {item.description}
                                  </p>
                                </div>

                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={checked}
                                  aria-label={item.label}
                                  disabled={isLockedSelfAdmin}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleTogglePermission(item.key);
                                  }}
                                  className={`w-11 h-6 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                                    checked
                                      ? 'bg-[#2563eb] justify-end'
                                      : 'bg-[#cbd5e1] justify-start'
                                  } ${
                                    isLockedSelfAdmin
                                      ? 'opacity-60 cursor-not-allowed'
                                      : 'cursor-pointer'
                                  }`}
                                >
                                  <span className="w-5 h-5 rounded-full bg-white shadow-xs flex items-center justify-center">
                                    {checked && (
                                      <Check className="w-3 h-3 text-[#2563eb]" strokeWidth={3} />
                                    )}
                                  </span>
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Mobile Fixed Floating Save Bar (< lg) whenever there are unsaved changes */}
              {isDirty && (
                <div className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#cbd5e1] px-3 pt-2 pb-[calc(10px+env(safe-area-inset-bottom))] shadow-[0_-6px_20px_rgba(15,23,42,0.1)]">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => savedEffectiveState && setDraft(savedEffectiveState)}
                      disabled={isSaving}
                      className="h-11 px-4 rounded-xl border border-[#cbd5e1] bg-white text-[#475569] text-[13px] font-bold cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSave()}
                      disabled={isSaving}
                      className="flex-1 h-11 px-4 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] active:scale-[0.99] disabled:bg-[#94a3b8] text-white text-[13.5px] font-extrabold inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-all"
                    >
                      {isSaving ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Save className="w-4 h-4" />
                      )}
                      <span>
                        {isSaving ? 'Đang lưu...' : `Lưu phân quyền (${selectedAccount.name})`}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
};
