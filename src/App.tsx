import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  BarChart2,
  CalendarPlus,
  Check,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Coins,
  FileDown,
  FilePlus2,
  Gift,
  Home,
  Loader2,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Target,
  Users,
} from 'lucide-react';
import type {
  ActiveTab,
  AppModule,
  OrderFormValues,
  OrderLocalOverride,
  OrderRecord,
} from './types/order';
import {
  deleteOrderFromSheet,
  fetchOrdersFromSheet,
  getTodayVN,
  parseVNDInput,
  saveOrderToSheet,
  updateOrderInSheet,
  upsertPreReturnedNote,
} from './services/sheetsApi';
import {
  applyDriveKpiCountsToReport,
  buildInitialFallbackReport,
  fetchDriveKpiCounts,
  fetchHT23ReportFromSheet,
  loadCachedDriveKpiCounts,
  loadCachedHT23Report,
  saveCachedHT23Report,
  type HT23ReportData,
  type LiveKpiChecklistRow,
} from './services/reportApi';
import {
  buildInitialBonusFallback,
  fetchAllBonusSheets,
  loadCachedBonusData,
  saveCachedBonusData,
  type LiveBonusData,
} from './services/bonusApi';
import {
  DEFAULT_SCHEDULE_MONTH,
  DEFAULT_SCHEDULE_YEAR,
  loadScheduleLockedForMonth,
  loadWorkScheduleStore,
  saveScheduleLockedForMonth,
  saveWorkScheduleStore,
  type WorkScheduleStore,
} from './data/workScheduleData';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  signInWithGoogleForSchedule,
  signOutGoogleForSchedule,
  subscribeFirebaseAuth,
} from './firebase';
import {
  ensureScheduleMembership,
  saveWorkScheduleToCloud,
  subscribeWorkScheduleMonth,
} from './services/scheduleApi';
import {
  loadBirthdayCustomers,
  saveBirthdayCustomers,
  type BirthdayCustomer,
} from './data/customerCareData';
import { fetchBirthdayCustomersFromSheet } from './services/customerCareApi';
import type { SummarySubTab } from './data/ht23ReportData';
import type { BonusSubTab } from './data/bonusReportData';
import { HomeView } from './components/HomeView';
import { OrderEntryView } from './components/OrderEntryView';
import { OrderTrackingView } from './components/OrderTrackingView';
import { OrderDataImportModal } from './components/OrderDataImportModal';
import { SummaryReportView } from './components/SummaryReportView';
import { SheetImportBar } from './components/SheetImportBar';
import { BonusReportView } from './components/BonusReportView';
import { WorkScheduleView } from './components/WorkScheduleView';
import { CustomerCareView } from './components/CustomerCareView';
import { InventoryCheckView } from './components/InventoryCheckView';
import { LoginView } from './components/LoginView';
import {
  AccountManagementModal,
  ChangePasswordModal,
} from './components/AccountManagementModal';
import {
  DeleteConfirmModal,
  EditOrderModal,
  PartialReturnModal,
} from './components/OrderModals';
import {
  OfflineIndicator,
  PWAInstallButton,
} from './components/PWAInstallButton';
import { usePinchSpringBack } from './hooks/usePinchSpringBack';
import {
  getPermissionsForRole,
  type AuthUser,
} from './types/auth';
import {
  logoutSession,
  readPersistedUserSync,
  restorePersistedSession,
} from './services/authApi';
import { exportCombinedReportPdf } from './services/pdfExport';

const LOCAL_OVERRIDES_KEY = 'ql_don_dat_hang_overrides_v1';
const LOCAL_ORDERS_CACHE_KEY = 'ql_don_dat_hang_orders_cache_v1';

interface ToastState {
  type: 'success' | 'error';
  message: string;
}

function loadOverrides(): Record<string, OrderLocalOverride> {
  try {
    const raw = localStorage.getItem(LOCAL_OVERRIDES_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveOverrides(map: Record<string, OrderLocalOverride>) {
  try {
    localStorage.setItem(LOCAL_OVERRIDES_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota issues
  }
}

function loadCachedOrders(): OrderRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_ORDERS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCachedOrders(orders: OrderRecord[]) {
  try {
    localStorage.setItem(LOCAL_ORDERS_CACHE_KEY, JSON.stringify(orders));
  } catch {
    // ignore storage quota issues
  }
}

export default function App() {
  // Smooth mobile pinch-to-zoom that springs back to default 1x size when fingers are released
  usePinchSpringBack();

  // Authenticated session (permanently persisted across reloads & time until explicit logout)
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(() => readPersistedUserSync());
  const [isRestoringSession, setIsRestoringSession] = useState<boolean>(
    () => readPersistedUserSync() === null
  );
  const [accountManagerOpen, setAccountManagerOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  const permissions = useMemo(
    () => getPermissionsForRole(currentUser?.role || 'staff'),
    [currentUser?.role]
  );

  useEffect(() => {
    let cancelled = false;
    const initSession = async () => {
      try {
        const restored = await restorePersistedSession();
        if (cancelled) return;
        if (restored) {
          setCurrentUser((prev) => prev ?? restored);
        }
      } finally {
        if (!cancelled) {
          setIsRestoringSession(false);
        }
      }
    };
    void initSession();
    return () => {
      cancelled = true;
    };
  }, []);

  // Start on the Home portal screen; clicking "Theo dõi đặt hàng" enters the Orders module
  const [activeModule, setActiveModule] = useState<AppModule>('home');
  const [activeTab, setActiveTab] = useState<ActiveTab>('entry');
  const [summarySubTab, setSummarySubTab] = useState<SummarySubTab>('overview');
  const [bonusSubTab, setBonusSubTab] = useState<BonusSubTab>('combo');
  const [bonusAddTrigger, setBonusAddTrigger] = useState(0);
  const [orderImportModalOpen, setOrderImportModalOpen] = useState(false);

  // Hydrate immediately from localStorage cache so the UI renders instantly without blocking on loading
  const [rawOrders, setRawOrders] = useState<OrderRecord[]>(() => loadCachedOrders());
  const [overrides, setOverrides] = useState<Record<string, OrderLocalOverride>>(loadOverrides);
  const [isLoadingOrders, setIsLoadingOrders] = useState<boolean>(
    () => loadCachedOrders().length === 0
  );
  const [isSyncingOrders, setIsSyncingOrders] = useState(false);
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  const [ordersError, setOrdersError] = useState<string | null>(null);

  // Hydrate Summary Report immediately from localStorage cache, falling back to snapshot until live sync finishes
  const [reportData, setReportData] = useState<HT23ReportData>(() =>
    applyDriveKpiCountsToReport(
      loadCachedHT23Report() || buildInitialFallbackReport(),
      loadCachedDriveKpiCounts()
    )
  );
  const [isSyncingReport, setIsSyncingReport] = useState(false);
  const [isSyncingDriveKpi, setIsSyncingDriveKpi] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  // Hydrate 6-sheet Bonus Report immediately from localStorage cache
  const [bonusData, setBonusData] = useState<LiveBonusData>(
    () => loadCachedBonusData() || buildInitialBonusFallback()
  );
  const [isSyncingBonus, setIsSyncingBonus] = useState(false);
  const [bonusError, setBonusError] = useState<string | null>(null);

  // Multi-month Work Schedule state (defaults to Dec 2026)
  const [scheduleYear, setScheduleYear] = useState<number>(DEFAULT_SCHEDULE_YEAR);
  const [scheduleMonth, setScheduleMonth] = useState<number>(DEFAULT_SCHEDULE_MONTH);
  const scheduleMonthRef = useRef({
    year: DEFAULT_SCHEDULE_YEAR,
    month: DEFAULT_SCHEDULE_MONTH,
  });

  const [scheduleStore, setScheduleStore] = useState<WorkScheduleStore>(() =>
    loadWorkScheduleStore(DEFAULT_SCHEDULE_YEAR, DEFAULT_SCHEDULE_MONTH)
  );
  const [scheduleRegTrigger, setScheduleRegTrigger] = useState(0);
  const [scheduleAddStaffTrigger, setScheduleAddStaffTrigger] = useState(0);
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);
  const [isScheduleLocked, setIsScheduleLocked] = useState<boolean>(() =>
    loadScheduleLockedForMonth(DEFAULT_SCHEDULE_YEAR, DEFAULT_SCHEDULE_MONTH)
  );
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [isCloudAuthBusy, setIsCloudAuthBusy] = useState(false);

  const updateScheduleLocked = useCallback(
    (locked: boolean) => {
      setIsScheduleLocked(locked);
      saveScheduleLockedForMonth(scheduleYear, scheduleMonth, locked);
    },
    [scheduleYear, scheduleMonth]
  );

  useEffect(() => {
    return subscribeFirebaseAuth((user) => {
      setFirebaseUser(user);
    });
  }, []);

  // Hydrate Birthday Customer Care immediately from localStorage cache, then live-sync 623 rows from Google Sheets
  const [birthdayCustomers, setBirthdayCustomers] = useState<BirthdayCustomer[]>(() =>
    loadBirthdayCustomers()
  );
  const [isSyncingCustomerCare, setIsSyncingCustomerCare] = useState(false);

  const hasDataRef = useRef(rawOrders.length > 0);
  useEffect(() => {
    hasDataRef.current = rawOrders.length > 0;
  }, [rawOrders.length]);

  const hasReportCacheRef = useRef(loadCachedHT23Report() !== null);
  const hasBonusCacheRef = useRef(loadCachedBonusData() !== null);

  // Modals
  const [partialReturnTarget, setPartialReturnTarget] = useState<OrderRecord | null>(null);
  const [editTarget, setEditTarget] = useState<OrderRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OrderRecord | null>(null);

  // Toast feedback
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadOrders = useCallback(async (options?: { background?: boolean }) => {
    const isBackground = options?.background ?? hasDataRef.current;

    if (!isBackground && !hasDataRef.current) {
      setIsLoadingOrders(true);
    }
    setIsSyncingOrders(true);
    setOrdersError(null);

    try {
      const { orders } = await fetchOrdersFromSheet();
      setRawOrders(orders);
      saveCachedOrders(orders);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Không thể kết nối Google Sheets.';
      if (!hasDataRef.current || !isBackground) {
        setOrdersError(msg);
      }
    } finally {
      setIsLoadingOrders(false);
      setIsSyncingOrders(false);
    }
  }, []);

  const syncDriveKpiCounts = useCallback(
    async (
      kpiChecklist: LiveKpiChecklistRow[],
      options?: { forceRefresh?: boolean; notify?: boolean }
    ) => {
      if (!Array.isArray(kpiChecklist) || kpiChecklist.length === 0) return;
      setIsSyncingDriveKpi(true);
      try {
        const outcome = await fetchDriveKpiCounts(kpiChecklist, {
          forceRefresh: options?.forceRefresh,
        });
        if (outcome.counts) {
          setReportData((prev) => {
            const enriched = applyDriveKpiCountsToReport(prev, outcome.counts!);
            saveCachedHT23Report(enriched);
            return enriched;
          });
          if (options?.notify) {
            showToast('success', 'Đã cập nhật số hình ảnh & thư mục con từ Google Drive.');
          }
        } else if (options?.notify) {
          showToast(
            'error',
            outcome.errorMessage ||
              'Không thể đọc thư mục Google Drive lúc này. Vui lòng thử lại.'
          );
        }
      } finally {
        setIsSyncingDriveKpi(false);
      }
    },
    [showToast]
  );

  const loadSummaryReport = useCallback(async (options?: { background?: boolean }) => {
    const isBackground = options?.background ?? true;
    setIsSyncingReport(true);
    setReportError(null);

    try {
      const rawReport = await fetchHT23ReportFromSheet();
      const hydratedReport = applyDriveKpiCountsToReport(
        rawReport,
        loadCachedDriveKpiCounts()
      );
      setReportData(hydratedReport);
      saveCachedHT23Report(hydratedReport);
      hasReportCacheRef.current = true;

      // Refresh live Google Drive image/subfolder counts without blocking initial render
      void syncDriveKpiCounts(rawReport.kpiChecklist, {
        forceRefresh: !isBackground,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Không thể đồng bộ Báo cáo tổng hợp từ Google Sheets.';
      if (!isBackground || !hasReportCacheRef.current) {
        setReportError(msg);
      }
    } finally {
      setIsSyncingReport(false);
    }
  }, [syncDriveKpiCounts]);

  const loadBonusData = useCallback(async (options?: { background?: boolean }) => {
    const isBackground = options?.background ?? true;
    setIsSyncingBonus(true);
    setBonusError(null);

    try {
      const freshBonus = await fetchAllBonusSheets();
      setBonusData(freshBonus);
      saveCachedBonusData(freshBonus);
      hasBonusCacheRef.current = true;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Không thể đồng bộ Báo cáo thưởng từ Google Sheets.';
      if (!isBackground || !hasBonusCacheRef.current) {
        setBonusError(msg);
      }
    } finally {
      setIsSyncingBonus(false);
    }
  }, []);

  const handleUpdateBonusData = useCallback(
    (updater: (prev: LiveBonusData) => LiveBonusData) => {
      setBonusData((prev) => {
        const next = updater(prev);
        saveCachedBonusData(next);
        return next;
      });
    },
    []
  );

  const handleUpdateScheduleStore = useCallback(
    (updater: (prev: WorkScheduleStore) => WorkScheduleStore) => {
      setScheduleStore((prev) => {
        const next = updater(prev);
        saveWorkScheduleStore(next, scheduleYear, scheduleMonth);
        return next;
      });
    },
    [scheduleYear, scheduleMonth]
  );

  // Subscribe to real-time Firestore updates for the active schedule month when Google cloud sync is connected
  useEffect(() => {
    if (!firebaseUser) return;
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;

    const targetYear = scheduleYear;
    const targetMonth = scheduleMonth;

    const startSync = async () => {
      try {
        await ensureScheduleMembership(firebaseUser, {
          code: currentUser?.code,
          name: currentUser?.name,
        });
        if (cancelled) return;
        unsubscribe = subscribeWorkScheduleMonth(
          targetYear,
          targetMonth,
          (cloudData) => {
            if (
              cancelled ||
              scheduleMonthRef.current.year !== targetYear ||
              scheduleMonthRef.current.month !== targetMonth
            ) {
              return;
            }
            if (cloudData) {
              setScheduleStore(cloudData.store);
              saveWorkScheduleStore(cloudData.store, targetYear, targetMonth);
              setIsScheduleLocked(cloudData.isLocked);
              saveScheduleLockedForMonth(targetYear, targetMonth, cloudData.isLocked);
            }
          }
        );
      } catch {
        // Keep local cache safely if offline or temporarily unreachable
      }
    };

    void startSync();
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [firebaseUser, scheduleYear, scheduleMonth, currentUser?.code, currentUser?.name]);

  const handleConnectScheduleCloud = useCallback(async () => {
    if (isCloudAuthBusy) return;
    setIsCloudAuthBusy(true);
    try {
      const user = await signInWithGoogleForSchedule();
      await ensureScheduleMembership(user, {
        code: currentUser?.code,
        name: currentUser?.name,
      });
      showToast(
        'success',
        `Đã kết nối đồng bộ đám mây (${user.email || 'Google'}) cho Lịch phân ca.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (
        !msg.includes('popup-closed-by-user') &&
        !msg.includes('cancelled-popup-request')
      ) {
        showToast('error', 'Không thể đăng nhập Google để đồng bộ đám mây.');
      }
    } finally {
      setIsCloudAuthBusy(false);
    }
  }, [isCloudAuthBusy, currentUser?.code, currentUser?.name, showToast]);

  const handleDisconnectScheduleCloud = useCallback(async () => {
    if (isCloudAuthBusy) return;
    setIsCloudAuthBusy(true);
    try {
      await signOutGoogleForSchedule();
      showToast(
        'success',
        'Đã ngắt kết nối tài khoản Google. Lịch phân ca vẫn được lưu trên thiết bị.'
      );
    } catch {
      showToast('error', 'Không thể đăng xuất tài khoản Google lúc này.');
    } finally {
      setIsCloudAuthBusy(false);
    }
  }, [isCloudAuthBusy, showToast]);

  const handleSaveOfficialSchedule = useCallback(async () => {
    if (isSavingSchedule || isScheduleLocked) return;
    saveWorkScheduleStore(scheduleStore, scheduleYear, scheduleMonth);

    if (!firebaseUser) {
      updateScheduleLocked(true);
      showToast(
        'success',
        `Đã lưu lịch phân ca Tháng ${scheduleMonth}/${scheduleYear} trên thiết bị và khóa chỉnh sửa.`
      );
      return;
    }

    setIsSavingSchedule(true);
    const result = await saveWorkScheduleToCloud({
      store: scheduleStore,
      year: scheduleYear,
      month: scheduleMonth,
      isLocked: true,
      updatedByCode: currentUser?.code,
      updatedByName: currentUser?.name,
    });
    setIsSavingSchedule(false);

    if (result.synced) {
      updateScheduleLocked(true);
      showToast(
        'success',
        `Đã lưu lịch phân ca Tháng ${scheduleMonth}/${scheduleYear} lên đám mây và khóa chỉnh sửa.`
      );
    } else if (result.reason === 'permission-denied') {
      showToast(
        'error',
        result.errorMessage || 'Tài khoản Google này chưa có quyền cập nhật lịch đã khóa.'
      );
    } else {
      updateScheduleLocked(true);
      showToast(
        'success',
        `Đã lưu lịch phân ca Tháng ${scheduleMonth}/${scheduleYear} trên thiết bị và khóa chỉnh sửa.`
      );
    }
  }, [
    isSavingSchedule,
    isScheduleLocked,
    scheduleStore,
    scheduleYear,
    scheduleMonth,
    firebaseUser,
    currentUser?.code,
    currentUser?.name,
    updateScheduleLocked,
    showToast,
  ]);

  const handleUnlockSchedule = useCallback(async () => {
    if (!isScheduleLocked || isSavingSchedule) return;

    if (!firebaseUser) {
      updateScheduleLocked(false);
      showToast('success', 'Đã mở khóa chỉnh sửa lịch phân ca.');
      return;
    }

    setIsSavingSchedule(true);
    const result = await saveWorkScheduleToCloud({
      store: scheduleStore,
      year: scheduleYear,
      month: scheduleMonth,
      isLocked: false,
      updatedByCode: currentUser?.code,
      updatedByName: currentUser?.name,
    });
    setIsSavingSchedule(false);

    if (!result.synced && result.reason === 'permission-denied') {
      showToast(
        'error',
        result.errorMessage || 'Chỉ tài khoản quản trị Google mới có quyền mở khóa lịch trên đám mây.'
      );
      return;
    }

    updateScheduleLocked(false);
    showToast('success', 'Đã mở khóa chỉnh sửa lịch phân ca.');
  }, [
    isScheduleLocked,
    isSavingSchedule,
    firebaseUser,
    scheduleStore,
    scheduleYear,
    scheduleMonth,
    currentUser?.code,
    currentUser?.name,
    updateScheduleLocked,
    showToast,
  ]);

  const handleChangeScheduleMonthYear = useCallback(
    (nextYear: number, nextMonth: number) => {
      scheduleMonthRef.current = { year: nextYear, month: nextMonth };
      setScheduleYear(nextYear);
      setScheduleMonth(nextMonth);
      setScheduleStore((prev) =>
        loadWorkScheduleStore(nextYear, nextMonth, prev.staff)
      );
      setIsScheduleLocked(loadScheduleLockedForMonth(nextYear, nextMonth));
    },
    []
  );

  const handleUpdateBirthdayCustomers = useCallback(
    (updater: (prev: BirthdayCustomer[]) => BirthdayCustomer[]) => {
      setBirthdayCustomers((prev) => {
        const next = updater(prev);
        saveBirthdayCustomers(next);
        return next;
      });
    },
    []
  );

  const loadCustomerCareData = useCallback(
    async (options?: { notifyOnError?: boolean }) => {
      setIsSyncingCustomerCare(true);
      try {
        const fresh = await fetchBirthdayCustomersFromSheet();
        if (fresh.length > 0) {
          setBirthdayCustomers(fresh);
          saveBirthdayCustomers(fresh);
        }
      } catch (err) {
        if (options?.notifyOnError) {
          const msg =
            err instanceof Error
              ? err.message
              : 'Không thể đồng bộ danh sách Chăm sóc khách hàng từ Google Sheets.';
          showToast('error', msg);
        }
      } finally {
        setIsSyncingCustomerCare(false);
      }
    },
    [showToast]
  );

  // Silently sync latest Orders, Summary Report, Bonus Report & Customer Care on app open
  useEffect(() => {
    loadOrders({ background: hasDataRef.current });
    loadSummaryReport({ background: true });
    loadBonusData({ background: true });
    loadCustomerCareData();
  }, [
    loadOrders,
    loadSummaryReport,
    loadBonusData,
    loadCustomerCareData,
  ]);

  // Merge Google Sheets rows with any local status toggles / edits / deletions
  const orders = useMemo(() => {
    return rawOrders
      .filter((o) => !overrides[o.id]?.deleted)
      .map((o) => {
        const patch = overrides[o.id];
        return patch ? { ...o, ...patch } : o;
      });
  }, [rawOrders, overrides]);

  const staffList = useMemo(() => {
    const set = new Set<string>();
    for (const o of orders) {
      if (o.nhanVien) set.add(o.nhanVien);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [orders]);

  const unreturnedCount = useMemo(
    () => orders.filter((o) => !o.traHang).length,
    [orders]
  );

  const applyOverride = useCallback(
    (orderId: string, patch: Partial<OrderLocalOverride>) => {
      setOverrides((prev) => {
        const next = {
          ...prev,
          [orderId]: {
            ...(prev[orderId] || {}),
            ...patch,
          },
        };
        saveOverrides(next);
        return next;
      });
    },
    []
  );

  const clearOverride = useCallback((orderId: string) => {
    setOverrides((prev) => {
      if (!(orderId in prev)) return prev;
      const next = { ...prev };
      delete next[orderId];
      saveOverrides(next);
      return next;
    });
  }, []);

  const handleSaveOrder = async (values: OrderFormValues): Promise<boolean> => {
    setIsSavingOrder(true);
    try {
      const nextStt = orders.reduce((max, o) => (o.stt > max ? o.stt : max), 0) + 1;
      await saveOrderToSheet(values, nextStt);

      const nextRowNumber =
        rawOrders.reduce((max, o) => (o.rowNumber > max ? o.rowNumber : max), 2) + 1;
      const optimisticOrder: OrderRecord = {
        id: `row-${nextRowNumber}-${Date.now()}`,
        rowNumber: nextRowNumber,
        stt: nextStt,
        ngayLap: values.ngayLap || getTodayVN(),
        nhanVien: values.nhanVien.trim(),
        khachHang: values.khachHang.trim(),
        maDon: values.maDon.trim(),
        loaiDon: values.loaiDon || 'Đặt mới',
        maHang: values.maHang.trim(),
        soLuong: Number(values.soLuong) || 0,
        tongTien: parseVNDInput(values.tongTien),
        ngayHen: values.ngayHen || '',
        daCoHang: false,
        ngayNhanHang: '',
        traHang: false,
        ngayTra: '',
        ghiChu: values.ghiChu.trim(),
      };

      setRawOrders((prev) => {
        const next = [optimisticOrder, ...prev];
        saveCachedOrders(next);
        return next;
      });
      showToast(
        'success',
        `Đã lưu đơn ${values.maDon.trim() || values.khachHang.trim()} vào Google Sheets.`
      );
      void loadOrders({ background: true });
      return true;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Không thể lưu đơn hàng lên Google Sheets. Vui lòng thử lại.';
      showToast('error', msg);
      return false;
    } finally {
      setIsSavingOrder(false);
    }
  };

  const syncOrderUpdate = async (
    originalOrder: OrderRecord,
    patch: Partial<OrderRecord>,
    successMsg: string
  ) => {
    const updatedOrder: OrderRecord = { ...originalOrder, ...patch };
    // Optimistically update UI & cache immediately
    setRawOrders((prev) => {
      const next = prev.map((o) => (o.id === originalOrder.id ? updatedOrder : o));
      saveCachedOrders(next);
      return next;
    });
    clearOverride(originalOrder.id);

    const res = await updateOrderInSheet(updatedOrder, originalOrder);
    if (!res.synced) {
      // Revert to original state if Google Sheets rejected or doesn't support update yet
      setRawOrders((prev) => {
        const next = prev.map((o) => (o.id === originalOrder.id ? originalOrder : o));
        saveCachedOrders(next);
        return next;
      });
      showToast(
        'error',
        res.unsupported
          ? 'Chưa cập nhật được lên Google Sheets: vui lòng cập nhật script cho file Đặt hàng.'
          : 'Không thể cập nhật đơn hàng lên Google Sheets. Vui lòng thử lại.'
      );
      return;
    }

    showToast('success', successMsg);
    void loadOrders({ background: true });
  };

  // Status toggles on tracking view
  const handleToggleHasGoods = (order: OrderRecord) => {
    if (!permissions.canUpdateOrderStatus) return;
    const nextVal = !order.daCoHang;
    void syncOrderUpdate(
      order,
      {
        daCoHang: nextVal,
        ngayNhanHang: nextVal ? getTodayVN() : '',
      },
      nextVal
        ? `Đã chuyển đơn ${order.maDon || order.khachHang} sang "Đã có hàng" trên Google Sheets.`
        : `Đã chuyển đơn ${order.maDon || order.khachHang} về trạng thái "Chờ" trên Google Sheets.`
    );
  };

  const handleToggleReturned = (order: OrderRecord) => {
    if (!permissions.canUpdateOrderStatus) return;
    const nextVal = !order.traHang;
    const patch: Partial<OrderRecord> = {
      traHang: nextVal,
      ngayTra: nextVal ? getTodayVN() : '',
    };
    if (nextVal && !order.daCoHang) {
      patch.daCoHang = true;
      patch.ngayNhanHang = order.ngayNhanHang || getTodayVN();
    }
    void syncOrderUpdate(
      order,
      patch,
      nextVal
        ? !order.daCoHang
          ? `Đã xác nhận trả hàng và tự động chuyển sang "Đã có hàng" cho ${order.khachHang} trên Google Sheets.`
          : `Đã xác nhận trả hàng cho ${order.khachHang} trên Google Sheets.`
        : `Đã hoàn tác trạng thái trả hàng cho ${order.khachHang} trên Google Sheets.`
    );
  };

  const handleConfirmPartialReturn = (
    order: OrderRecord,
    nextMaHang: string,
    preReturnedCode: string
  ) => {
    if (!permissions.canUpdateOrderStatus) return;
    const nextNote = upsertPreReturnedNote(order.ghiChu, preReturnedCode);
    setPartialReturnTarget(null);
    void syncOrderUpdate(
      order,
      {
        maHang: nextMaHang,
        ghiChu: nextNote,
      },
      preReturnedCode
        ? `Đã chuyển mã ${preReturnedCode} sang Trả trước cho ${order.khachHang} trên Google Sheets.`
        : `Đã cập nhật lại thông tin trả trước cho ${order.khachHang} trên Google Sheets.`
    );
  };

  const handleSaveEditOrder = (order: OrderRecord, updates: OrderLocalOverride) => {
    if (!permissions.canEditOrder) return;
    setEditTarget(null);
    void syncOrderUpdate(
      order,
      updates,
      `Đã cập nhật thông tin đơn ${updates.maDon || updates.khachHang || order.khachHang} lên Google Sheets.`
    );
  };

  const handleConfirmDeleteOrder = async (order: OrderRecord) => {
    setDeleteTarget(null);
    const res = await deleteOrderFromSheet(order);
    if (!res.synced) {
      showToast(
        'error',
        res.unsupported
          ? 'Chưa xóa được trên Google Sheets: vui lòng cập nhật script cho file Đặt hàng.'
          : 'Không thể xóa đơn hàng trên Google Sheets. Vui lòng thử lại.'
      );
      return;
    }

    clearOverride(order.id);
    setRawOrders((prev) => {
      const next = prev
        .filter((o) => o.id !== order.id)
        .map((o) =>
          o.rowNumber > order.rowNumber ? { ...o, rowNumber: o.rowNumber - 1 } : o
        );
      saveCachedOrders(next);
      return next;
    });
    showToast('success', `Đã xóa đơn ${order.maDon || order.khachHang} trên Google Sheets.`);
    void loadOrders({ background: true });
  };

  const bonusTotalReward = useMemo(() => {
    const comboTotal =
      bonusData.comboStaffSummary.length > 0
        ? bonusData.comboStaffSummary.reduce((s, r) => s + r.reward, 0)
        : bonusData.combo.reduce((s, r) => s + r.thuong, 0);
    const billTotal =
      bonusData.billStaffSummary.length > 0
        ? bonusData.billStaffSummary.reduce((s, r) => s + r.reward, 0)
        : bonusData.bill.reduce(
            (s, r) => s + (r.giaTriBill >= 25_000_000 ? Math.round(r.giaTriBill * 0.005) : 0),
            0
          );
    return comboTotal + billTotal;
  }, [bonusData]);

  const handleLogout = async () => {
    await logoutSession();
    setCurrentUser(null);
    setAccountManagerOpen(false);
    setChangePasswordOpen(false);
    setActiveModule('home');
  };

  // Wait briefly for persisted session restoration before rendering login screen
  if (isRestoringSession) {
    return (
      <div className="min-h-screen bg-[#f1f5f9] flex items-center justify-center px-4">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="w-10 h-10 rounded-full border-3 border-[#cbd5e1] border-t-[#243b70] animate-spin" />
          <p className="text-[13.5px] font-medium text-[#475569]">
            Đang khôi phục phiên đăng nhập...
          </p>
        </div>
      </div>
    );
  }

  // Authentication Gate: Require Mã NV + Mật khẩu login
  if (!currentUser) {
    return (
      <LoginView
        onAuthenticated={(user) => {
          setCurrentUser(user);
          setActiveModule('home');
          showToast(
            'success',
            `Xin chào ${user.name} (${user.role === 'admin' ? 'Quản lý' : 'Nhân viên'}).`
          );
        }}
      />
    );
  }

  // Start Screen (Home Portal)
  if (activeModule === 'home') {
    return (
      <>
        <HomeView
          currentUser={currentUser}
          orders={orders}
          staffList={scheduleStore.staff.map((s) => s.name)}
          reportData={reportData}
          bonusTotalReward={bonusTotalReward}
          isSyncing={
            isSyncingOrders ||
            isSyncingReport ||
            isSyncingBonus ||
            isSyncingCustomerCare
          }
          onSelectModule={(mod) => {
            setActiveModule(mod);
            if (mod === 'summary') {
              loadSummaryReport({ background: true });
              loadBonusData({ background: true });
            } else if (mod === 'bonus') {
              loadBonusData({ background: true });
            } else if (mod === 'customer_care') {
              loadCustomerCareData();
            }
            window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
          }}
          onRefresh={() => {
            loadOrders({ background: false });
            loadSummaryReport({ background: false });
            loadBonusData({ background: false });
            loadCustomerCareData();
          }}
          onOpenAccountManager={() => setAccountManagerOpen(true)}
          onOpenChangePassword={() => setChangePasswordOpen(true)}
          onLogout={() => void handleLogout()}
        />

        {permissions.canManageAccounts && (
          <AccountManagementModal
            open={accountManagerOpen}
            currentUser={currentUser}
            storeStaff={scheduleStore.staff}
            onClose={() => setAccountManagerOpen(false)}
            onNotify={showToast}
          />
        )}

        <ChangePasswordModal
          open={changePasswordOpen}
          onClose={() => setChangePasswordOpen(false)}
          onNotify={showToast}
        />

        {toast && (
          <div className="fixed bottom-5 left-3.5 right-3.5 md:left-auto md:right-5 z-50 md:max-w-md">
            <div
              className={`flex items-center gap-2.5 rounded-xl px-4 py-3 text-[13px] md:text-[15px] font-medium shadow-lg border ${
                toast.type === 'success'
                  ? 'bg-[#0f172a] text-white border-[#1e293b]'
                  : 'bg-[#be123c] text-white border-[#9f1239]'
              }`}
            >
              {toast.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-[#34d399] shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-[#fecdd3] shrink-0" />
              )}
              <span>{toast.message}</span>
            </div>
          </div>
        )}
      </>
    );
  }

  // Dedicated Warm Ivory Huy Thanh Jewelry Theme for Chăm sóc khách hàng
  if (activeModule === 'customer_care') {
    return (
      <>
        <CustomerCareView
          customers={birthdayCustomers}
          isSyncing={isSyncingCustomerCare}
          isAdmin={permissions.canManageCustomerCare}
          onUpdateCustomers={handleUpdateBirthdayCustomers}
          onRefresh={() => loadCustomerCareData({ notifyOnError: true })}
          onBackHome={() => {
            setActiveModule('home');
            window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
          }}
          onNotify={showToast}
        />

        {/* Mobile Fixed Floating Home Button (always stays bottom-right while scrolling) */}
        <button
          type="button"
          onClick={() => {
            setActiveModule('home');
            window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
          }}
          aria-label="Về trang bắt đầu"
          title="Về trang bắt đầu"
          className="md:hidden fixed right-4 bottom-[calc(20px+env(safe-area-inset-bottom))] z-40 w-12 h-12 rounded-full bg-[#6b3f1a] active:bg-[#573214] active:scale-95 text-white shadow-[0_8px_24px_rgba(107,63,26,0.35)] border border-white/15 flex items-center justify-center transition-transform cursor-pointer"
        >
          <Home className="w-5 h-5" strokeWidth={2.2} />
        </button>

        {/* Floating Toast Notification */}
        {toast && (
          <div className="fixed bottom-5 left-3.5 right-3.5 md:left-auto md:right-5 z-50 md:max-w-md">
            <div
              className={`flex items-center gap-2.5 rounded-xl px-4 py-3 text-[13px] md:text-[15px] font-medium shadow-lg border ${
                toast.type === 'success'
                  ? 'bg-[#1c140d] text-white border-[#3a2a1d]'
                  : 'bg-[#be123c] text-white border-[#9f1239]'
              }`}
            >
              {toast.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-[#34d399] shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-[#fecdd3] shrink-0" />
              )}
              <span>{toast.message}</span>
            </div>
          </div>
        )}
      </>
    );
  }

  // Bonus sub-tab metadata (exact 2-tone title & 6-tab pill config matching screenshots)
  const bonusTabs: Array<{
    id: BonusSubTab;
    label: string;
    icon: typeof Award;
    titlePrefix: string;
    titleAccent: string;
  }> = [
    {
      id: 'combo',
      label: 'BC Thưởng Combo',
      icon: Award,
      titlePrefix: 'Báo cáo thưởng',
      titleAccent: 'Combo',
    },
    {
      id: 'bill',
      label: 'BC Thưởng Bill',
      icon: Receipt,
      titlePrefix: 'Báo cáo thưởng',
      titleAccent: 'Bill',
    },
    {
      id: 'vntt',
      label: 'BC VNTT',
      icon: Coins,
      titlePrefix: 'Báo cáo',
      titleAccent: 'VNTT',
    },
    {
      id: 'kpi',
      label: 'BC KPI',
      icon: ClipboardCheck,
      titlePrefix: 'Nhập liệu',
      titleAccent: 'Báo cáo KPI',
    },
    {
      id: 'voucher_sn',
      label: 'Voucher SN',
      icon: Gift,
      titlePrefix: 'Nhập liệu',
      titleAccent: 'Voucher SN',
    },
    {
      id: 'thu_cu_moi',
      label: 'Thu cũ mới',
      icon: RefreshCw,
      titlePrefix: 'Nhập liệu',
      titleAccent: 'Thu cũ mới',
    },
  ];

  const activeBonusTabMeta =
    bonusTabs.find((t) => t.id === bonusSubTab) || bonusTabs[0];

  // Dynamic Header Copy for Sub-Modules
  const headerConfig: Record<
    Exclude<AppModule, 'home' | 'customer_care'>,
    { eyebrow: string; title: string; titleAccent?: string }
  > = {
    orders: {
      eyebrow:
        activeTab === 'entry'
          ? `QUẢN LÝ ĐƠN ĐẶT HÀNG · ${orders.length} ĐƠN HIỆN CÓ`
          : `THEO DÕI ĐẶT HÀNG · ${orders.length} ĐƠN HIỆN CÓ`,
      title:
        activeTab === 'entry'
          ? 'Nhập đơn đặt hàng'
          : 'Theo dõi trạng thái đơn hàng',
    },
    summary: {
      eyebrow: `HT23 RETAIL ANALYTICS · ${reportData.todayTargetLabel}`,
      title: reportData.title,
    },
    bonus: {
      eyebrow: 'TỔNG HỢP DOANH SỐ & THƯỞNG NHÂN VIÊN',
      title: activeBonusTabMeta.titlePrefix,
      titleAccent: activeBonusTabMeta.titleAccent,
    },
    schedule: {
      eyebrow: `HT23 · 102 QUANG TRUNG · THÁNG ${scheduleMonth}/${scheduleYear}`,
      title: 'Lịch phân ca nhân viên',
      titleAccent: `(${scheduleStore.staff.length} nhân sự)`,
    },
    inventory: {
      eyebrow: 'HT23 · KHO 23 · NHẬP EXCEL · QUÉT QR · ĐỐI CHIẾU KIỂM KÊ',
      title: 'Kiểm kê hàng hóa',
    },
  };

  const {
    eyebrow: pageEyebrow,
    title: pageTitle,
    titleAccent: pageTitleAccent,
  } = headerConfig[activeModule];

  return (
    <div
      className={`min-h-screen bg-[#f8fafc] text-[#0f172a] ${
        activeModule === 'orders' ? 'pb-22 md:pb-6' : 'pb-16 md:pb-8'
      }`}
    >
      <div className="w-full px-2 sm:px-4 lg:px-5 pt-2.5 sm:pt-5">
        {/* Top Page Header */}
        <header className="flex items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-5">
          <div className="min-w-0 flex items-center gap-2 sm:gap-3.5">
            <button
              type="button"
              onClick={() => setActiveModule('home')}
              aria-label="Quay lại trang bắt đầu"
              title="Về trang bắt đầu"
              className="min-h-[36px] sm:min-h-[40px] px-2 sm:px-3 inline-flex items-center gap-1.5 rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[12.5px] md:text-[14.5px] font-semibold text-[#334155] transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Trang chủ</span>
            </button>

            <div className="min-w-0">
              <p className="text-[10px] sm:text-[11px] md:text-[13px] font-semibold uppercase tracking-[0.1em] sm:tracking-[0.14em] text-[#64748b] tabular-nums truncate">
                {pageEyebrow}
              </p>
              <h1 className="sm:mt-1 text-[16.5px] sm:text-[18.5px] md:text-[30px] font-extrabold tracking-[-0.025em] text-[#0f172a] leading-tight truncate">
                {pageTitle}
                {pageTitleAccent && (
                  <span className="text-[#243b70]"> {pageTitleAccent}</span>
                )}
              </h1>
            </div>
          </div>

          {/* Right Actions */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />

            {activeModule === 'summary' && permissions.canExportSummaryPdf && (
              <button
                type="button"
                onClick={async () => {
                  if (!permissions.canExportSummaryPdf || isExportingPdf) return;
                  setIsExportingPdf(true);
                  try {
                    let latestBonus = bonusData;
                    if (!latestBonus.lastSyncedAt) {
                      try {
                        const freshBonus = await fetchAllBonusSheets();
                        latestBonus = freshBonus;
                        setBonusData(freshBonus);
                        saveCachedBonusData(freshBonus);
                        hasBonusCacheRef.current = true;
                      } catch {
                        // Fall back cleanly to currently loaded bonus data if offline
                      }
                    }
                    await exportCombinedReportPdf({
                      reportData,
                      bonusData: latestBonus,
                      orders,
                      exportedBy: currentUser?.name,
                    });
                    showToast(
                      'success',
                      'Đã xuất file PDF Báo cáo tổng hợp & Báo cáo thưởng thành công.'
                    );
                  } catch (err) {
                    const msg =
                      err instanceof Error
                        ? err.message
                        : 'Không thể xuất file PDF. Vui lòng thử lại.';
                    showToast('error', msg);
                  } finally {
                    setIsExportingPdf(false);
                  }
                }}
                disabled={isExportingPdf}
                title="Xuất file PDF gồm Báo cáo tổng hợp và Báo cáo thưởng"
                className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] active:scale-[0.98] disabled:opacity-65 px-3 sm:px-3.5 py-2 text-[12px] md:text-[13.5px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                {isExportingPdf ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <FileDown className="w-4 h-4 shrink-0" />
                )}
                <span>{isExportingPdf ? 'Đang xuất...' : 'Xuất PDF'}</span>
              </button>
            )}

            {activeModule !== 'bonus' &&
              activeModule !== 'schedule' &&
              activeModule !== 'inventory' && (
              <button
                type="button"
                onClick={() => {
                  if (activeModule === 'summary') {
                    loadSummaryReport({ background: false });
                    loadOrders({ background: true });
                  } else {
                    loadOrders({ background: false });
                  }
                }}
                disabled={activeModule === 'summary' ? isSyncingReport : isSyncingOrders}
                aria-label="Tải lại dữ liệu"
                title="Đồng bộ dữ liệu mới nhất từ Google Sheets"
                className="min-h-[36px] sm:min-h-[40px] min-w-[36px] sm:min-w-[40px] sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[12.5px] md:text-[14.5px] font-semibold text-[#475569] active:bg-[#f1f5f9] shrink-0 cursor-pointer"
              >
                <RefreshCw
                  className={`w-4 h-4 ${
                    (activeModule === 'summary' ? isSyncingReport : isSyncingOrders)
                      ? 'animate-spin'
                      : ''
                  }`}
                />
                {activeModule !== 'summary' && (
                  <span className="hidden sm:inline">Đồng bộ</span>
                )}
              </button>
            )}

            {activeModule === 'orders' && (
              <nav
                aria-label="Chuyển đổi mục đơn đặt hàng"
                className="hidden md:inline-flex items-center gap-1.5 rounded-2xl bg-[#e6edf7] border border-[#cbd5e1] p-1.5 shadow-xs shrink-0"
              >
                <button
                  type="button"
                  onClick={() => setActiveTab('entry')}
                  className={`min-h-[48px] inline-flex items-center gap-2.5 rounded-xl px-6 py-2.5 text-[15px] lg:text-[16px] font-extrabold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    activeTab === 'entry'
                      ? 'bg-[#243b70] text-white shadow-md'
                      : 'bg-white/75 text-[#334155] hover:bg-white hover:text-[#0f172a]'
                  }`}
                >
                  <FilePlus2 className="w-5 h-5 shrink-0" strokeWidth={2.2} />
                  <span>Đơn đặt</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('tracking')}
                  className={`min-h-[48px] inline-flex items-center gap-2.5 rounded-xl px-6 py-2.5 text-[15px] lg:text-[16px] font-extrabold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    activeTab === 'tracking'
                      ? 'bg-[#243b70] text-white shadow-md'
                      : 'bg-white/75 text-[#334155] hover:bg-white hover:text-[#0f172a]'
                  }`}
                >
                  <ClipboardList className="w-5 h-5 shrink-0" strokeWidth={2.2} />
                  <span>Theo dõi</span>
                  {unreturnedCount > 0 && (
                    <span
                      className={`inline-flex items-center justify-center min-w-[26px] h-[26px] px-2 rounded-full text-[13px] font-extrabold tabular-nums ${
                        activeTab === 'tracking'
                          ? 'bg-white/25 text-white'
                          : 'bg-[#dbe4f3] text-[#1e3a8a]'
                      }`}
                    >
                      {unreturnedCount}
                    </span>
                  )}
                </button>
              </nav>
            )}

            {/* Desktop 3-Tab Segmented Switcher for Báo cáo tổng hợp HT23 */}
            {activeModule === 'summary' && (
              <nav
                aria-label="Chuyển đổi mục báo cáo tổng hợp"
                className="hidden md:inline-flex items-center gap-1 rounded-[12px] bg-[#edf1f7] p-1 shrink-0"
              >
                <button
                  type="button"
                  onClick={() => setSummarySubTab('overview')}
                  className={`inline-flex items-center gap-1.5 rounded-[9px] px-3.5 py-2 text-[12px] md:text-[14px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    summarySubTab === 'overview'
                      ? 'bg-[#243b70] text-white shadow-sm'
                      : 'text-[#475569] hover:text-[#0f172a]'
                  }`}
                >
                  <BarChart2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Tổng quan</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSummarySubTab('staff_groups')}
                  className={`inline-flex items-center gap-1.5 rounded-[9px] px-3.5 py-2 text-[12px] md:text-[14px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    summarySubTab === 'staff_groups'
                      ? 'bg-[#243b70] text-white shadow-sm'
                      : 'text-[#475569] hover:text-[#0f172a]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  <span>Nhân viên & Nhóm hàng</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSummarySubTab('kpi')}
                  className={`inline-flex items-center gap-1.5 rounded-[9px] px-3.5 py-2 text-[12px] md:text-[14px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    summarySubTab === 'kpi'
                      ? 'bg-[#243b70] text-white shadow-sm'
                      : 'text-[#475569] hover:text-[#0f172a]'
                  }`}
                >
                  <Target className="w-3.5 h-3.5 shrink-0" />
                  <span>Chỉ tiêu KPI</span>
                </button>
              </nav>
            )}
            {/* Desktop 6-Tab Pill Switcher + "+ Thêm mới" for Báo cáo thưởng */}
            {activeModule === 'bonus' && (
              <div className="flex items-center gap-2 shrink-0">
                <nav
                  aria-label="Chuyển đổi mục báo cáo thưởng"
                  className="hidden 2xl:inline-flex items-center gap-0.5 rounded-full bg-[#edf1f7] border border-[#e2e8f0] p-1 shrink-0"
                >
                  {bonusTabs.map((tab) => {
                    const Icon = tab.icon;
                    const active = bonusSubTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setBonusSubTab(tab.id)}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] md:text-[13.5px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-[#243b70] text-white shadow-xs'
                            : 'text-[#334155] hover:text-[#0f172a]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </nav>

                <button
                  type="button"
                  onClick={() => loadBonusData({ background: false })}
                  disabled={isSyncingBonus}
                  aria-label="Đồng bộ báo cáo thưởng"
                  title="Đồng bộ dữ liệu mới nhất từ Google Sheets"
                  className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-full border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[#475569] transition-colors cursor-pointer shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingBonus ? 'animate-spin' : ''}`} />
                </button>

                {permissions.canAddBonusTab(bonusSubTab) && (
                  <button
                    type="button"
                    onClick={() => setBonusAddTrigger((c) => c + 1)}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full bg-[#243b70] hover:bg-[#1c2f5c] px-4 py-1.5 text-[12px] md:text-[14px] font-bold text-white shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>Thêm mới</span>
                  </button>
                )}
              </div>
            )}

            {/* Top Action Pill Buttons for Lịch làm việc (Desktop & Tablet inline) */}
            {activeModule === 'schedule' && (
              <div className="hidden sm:flex items-center gap-2 shrink-0 flex-wrap justify-end">
                <button
                  type="button"
                  onClick={() => setScheduleRegTrigger((c) => c + 1)}
                  className="min-h-[48px] inline-flex items-center gap-2.5 rounded-2xl bg-gradient-to-r from-[#2563eb] via-[#4f46e5] to-[#7c3aed] hover:from-[#1d4ed8] hover:via-[#4338ca] hover:to-[#6d28d9] active:scale-[0.98] pl-2.5 pr-5 py-2 text-[14px] md:text-[15.5px] font-extrabold text-white shadow-[0_6px_18px_rgba(79,70,229,0.34)] transition-all cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-white/20 ring-1 ring-white/25 shrink-0">
                    <CalendarPlus className="w-4.5 h-4.5 text-white" />
                  </span>
                  <span className="flex flex-col items-start leading-tight">
                    <span>Đăng kí ca tuần</span>
                    <span className="text-[10px] font-semibold text-white/85">
                      Chọn ca S · C · OFF · FULL · P
                    </span>
                  </span>
                </button>

                {permissions.canManageScheduleStaff && !isScheduleLocked && (
                  <button
                    type="button"
                    onClick={() => setScheduleAddStaffTrigger((c) => c + 1)}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full bg-[#243b70] hover:bg-[#1c2f5c] px-3.5 py-1.5 text-[12px] md:text-[14px] font-bold text-white shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>Thêm NV</span>
                  </button>
                )}

                {permissions.canSaveOfficialSchedule && (
                  <>
                    <button
                      type="button"
                      disabled={isSavingSchedule || isScheduleLocked}
                      onClick={() => void handleSaveOfficialSchedule()}
                      className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] md:text-[14px] font-bold text-white shadow-xs transition-all whitespace-nowrap shrink-0 ${
                        isScheduleLocked
                          ? 'bg-[#15803d]/55 opacity-55 cursor-not-allowed'
                          : 'bg-[#15803d] hover:bg-[#166534] disabled:opacity-60 cursor-pointer'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {isSavingSchedule
                          ? 'Đang lưu...'
                          : isScheduleLocked
                          ? 'Đã lưu'
                          : 'Lưu ca'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={!isScheduleLocked || isSavingSchedule}
                      onClick={() => void handleUnlockSchedule()}
                      className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] md:text-[14px] font-bold shadow-xs transition-all whitespace-nowrap shrink-0 ${
                        isScheduleLocked
                          ? 'bg-[#d97706] hover:bg-[#b45309] text-white cursor-pointer'
                          : 'border border-[#cbd5e1] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <Pencil className="w-3.5 h-3.5 shrink-0" />
                      <span>Sửa ca</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </header>

        {/* Mobile Action Bar for Lịch làm việc (single compact row) */}
        {activeModule === 'schedule' && (
          <div className="sm:hidden flex items-center gap-1.5 mb-2.5">
            <button
              type="button"
              onClick={() => setScheduleRegTrigger((c) => c + 1)}
              className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#2563eb] via-[#4f46e5] to-[#7c3aed] active:scale-[0.98] px-2.5 py-1.5 text-[12px] font-extrabold text-white shadow-[0_3px_10px_rgba(79,70,229,0.28)] transition-transform cursor-pointer whitespace-nowrap"
            >
              <CalendarPlus className="w-4 h-4 text-white shrink-0" />
              <span>Đăng kí ca</span>
            </button>

            {permissions.canManageScheduleStaff && !isScheduleLocked && (
              <button
                type="button"
                onClick={() => setScheduleAddStaffTrigger((c) => c + 1)}
                className="min-h-[38px] inline-flex items-center justify-center gap-1 rounded-xl bg-[#243b70] active:bg-[#1c2f5c] px-2.5 py-1.5 text-[12px] font-bold text-white shadow-xs cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Thêm NV</span>
              </button>
            )}

            {permissions.canSaveOfficialSchedule && (
              <>
                <button
                  type="button"
                  disabled={isSavingSchedule || isScheduleLocked}
                  onClick={() => void handleSaveOfficialSchedule()}
                  className={`min-h-[38px] inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-1.5 text-[12px] font-bold text-white shadow-xs whitespace-nowrap shrink-0 ${
                    isScheduleLocked
                      ? 'bg-[#15803d]/55 opacity-55 cursor-not-allowed'
                      : 'bg-[#15803d] active:bg-[#166534] disabled:opacity-60 cursor-pointer'
                  }`}
                >
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {isSavingSchedule
                      ? 'Đang lưu...'
                      : isScheduleLocked
                      ? 'Đã lưu'
                      : 'Lưu ca'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!isScheduleLocked || isSavingSchedule}
                  onClick={() => void handleUnlockSchedule()}
                  className={`min-h-[38px] inline-flex items-center justify-center gap-1 rounded-xl px-2.5 py-1.5 text-[12px] font-bold shadow-xs whitespace-nowrap shrink-0 ${
                    isScheduleLocked
                      ? 'bg-[#d97706] active:bg-[#b45309] text-white cursor-pointer'
                      : 'border border-[#cbd5e1] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                  }`}
                >
                  <Pencil className="w-3.5 h-3.5 shrink-0" />
                  <span>Sửa ca</span>
                </button>
              </>
            )}
          </div>
        )}

        {/* Tablet/Mobile Scrollable 6-Tab Pill Switcher for Báo cáo thưởng */}
        {activeModule === 'bonus' && (
          <div className="2xl:hidden mb-4 flex items-center gap-1 rounded-full bg-[#edf1f7] border border-[#e2e8f0] p-1 overflow-x-auto no-scrollbar">
            {bonusTabs.map((tab) => {
              const Icon = tab.icon;
              const active = bonusSubTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setBonusSubTab(tab.id)}
                  className={`min-h-[32px] sm:min-h-[36px] inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-full px-2.5 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-[11.5px] md:text-[13.5px] font-bold whitespace-nowrap cursor-pointer shrink-0 ${
                    active
                      ? 'bg-[#243b70] text-white shadow-xs'
                      : 'text-[#475569] hover:text-[#0f172a]'
                  }`}
                >
                  <Icon className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Mobile 3-Tab Switcher for Báo cáo tổng hợp */}
        {activeModule === 'summary' && (
          <div className="md:hidden mb-2.5 flex items-center gap-1 rounded-xl bg-[#edf1f7] p-1 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setSummarySubTab('overview')}
              className={`flex-1 min-h-[34px] inline-flex items-center justify-center gap-1 rounded-[8px] px-2 py-1 text-[11.5px] font-bold whitespace-nowrap cursor-pointer ${
                summarySubTab === 'overview'
                  ? 'bg-[#243b70] text-white shadow-xs'
                  : 'text-[#475569]'
              }`}
            >
              <BarChart2 className="w-3.5 h-3.5 shrink-0" />
              <span>Tổng quan</span>
            </button>

            <button
              type="button"
              onClick={() => setSummarySubTab('staff_groups')}
              className={`flex-1 min-h-[34px] inline-flex items-center justify-center gap-1 rounded-[8px] px-2 py-1 text-[11.5px] font-bold whitespace-nowrap cursor-pointer ${
                summarySubTab === 'staff_groups'
                  ? 'bg-[#243b70] text-white shadow-xs'
                  : 'text-[#475569]'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>NV & Nhóm</span>
            </button>

            <button
              type="button"
              onClick={() => setSummarySubTab('kpi')}
              className={`flex-1 min-h-[34px] inline-flex items-center justify-center gap-1 rounded-[8px] px-2 py-1 text-[11.5px] font-bold whitespace-nowrap cursor-pointer ${
                summarySubTab === 'kpi'
                  ? 'bg-[#243b70] text-white shadow-xs'
                  : 'text-[#475569]'
              }`}
            >
              <Target className="w-3.5 h-3.5 shrink-0" />
              <span>Chỉ tiêu KPI</span>
            </button>
          </div>
        )}

        {/* Offline Connectivity Indicator */}
        <OfflineIndicator />

        {/* Connection Error Banner */}
        {(activeModule === 'summary'
          ? reportError
          : activeModule === 'bonus'
          ? bonusError
          : activeModule === 'orders'
          ? ordersError
          : null) && (
          <div className="mb-4 rounded-xl border border-[#fecdd3] bg-[#fff1f2] px-4 py-3 text-[13px] md:text-[15px] text-[#be123c] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {activeModule === 'summary'
                  ? reportError
                  : activeModule === 'bonus'
                  ? bonusError
                  : ordersError}
              </span>
            </div>
            <button
              type="button"
              onClick={() =>
                activeModule === 'summary'
                  ? loadSummaryReport({ background: false })
                  : activeModule === 'bonus'
                  ? loadBonusData({ background: false })
                  : loadOrders({ background: false })
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-[#fecdd3] px-3 py-1.5 text-[12px] md:text-[14px] font-semibold text-[#be123c] hover:bg-[#ffe4e6] cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Tải lại</span>
            </button>
          </div>
        )}

        {/* Active Module Content */}
        <main>
          {activeModule === 'orders' && activeTab === 'entry' && (
            <OrderEntryView
              orders={orders}
              staffList={staffList}
              isLoading={isLoadingOrders}
              isSaving={isSavingOrder}
              canEditOrder={permissions.canEditOrder}
              onSaveOrder={handleSaveOrder}
              onRefresh={() => loadOrders({ background: false })}
              onEditOrder={(order) => {
                if (permissions.canEditOrder) setEditTarget(order);
              }}
              onDeleteOrder={(order) => setDeleteTarget(order)}
              onOpenImportModal={() => setOrderImportModalOpen(true)}
            />
          )}

          {activeModule === 'orders' && activeTab === 'tracking' && (
            <OrderTrackingView
              orders={orders}
              staffList={staffList}
              isLoading={isLoadingOrders}
              canEditOrder={permissions.canEditOrder}
              canUpdateOrderStatus={permissions.canUpdateOrderStatus}
              onToggleHasGoods={handleToggleHasGoods}
              onToggleReturned={handleToggleReturned}
              onPartialReturn={(order) => {
                if (permissions.canUpdateOrderStatus) setPartialReturnTarget(order);
              }}
              onEditOrder={(order) => {
                if (permissions.canEditOrder) setEditTarget(order);
              }}
              onDeleteOrder={(order) => setDeleteTarget(order)}
            />
          )}

          {activeModule === 'summary' && (
            <>
              {permissions.canImportSummaryReport && (
                <SheetImportBar
                  onSuccess={(msg) => showToast('success', msg)}
                  onError={(msg) => showToast('error', msg)}
                  onAfterImport={async () => {
                    await Promise.all([
                      loadSummaryReport({ background: false }),
                      loadBonusData({ background: true }),
                    ]);
                  }}
                />
              )}
              <SummaryReportView
                reportData={reportData}
                orders={orders}
                activeSubTab={summarySubTab}
                bonusData={bonusData}
                isSyncingDriveKpi={isSyncingDriveKpi}
                onRefreshDriveKpi={() =>
                  void syncDriveKpiCounts(reportData.kpiChecklist, {
                    forceRefresh: true,
                    notify: true,
                  })
                }
              />
            </>
          )}

          {activeModule === 'bonus' && (
            <BonusReportView
              activeSubTab={bonusSubTab}
              bonusData={bonusData}
              isAdmin={permissions.isAdmin}
              onUpdateBonusData={handleUpdateBonusData}
              onRefreshBonus={() => loadBonusData({ background: true })}
              addModalTrigger={bonusAddTrigger}
              onNotify={showToast}
            />
          )}

          {activeModule === 'schedule' && (
            <WorkScheduleView
              store={scheduleStore}
              selectedYear={scheduleYear}
              selectedMonth={scheduleMonth}
              onChangeMonthYear={handleChangeScheduleMonthYear}
              isAdmin={permissions.isAdmin}
              isScheduleLocked={isScheduleLocked}
              currentUserCode={currentUser.code}
              currentUserName={currentUser.name}
              cloudUserEmail={firebaseUser?.email ?? null}
              isCloudAuthBusy={isCloudAuthBusy}
              onConnectCloud={() => void handleConnectScheduleCloud()}
              onDisconnectCloud={() => void handleDisconnectScheduleCloud()}
              onUpdateStore={handleUpdateScheduleStore}
              openRegisterTrigger={scheduleRegTrigger}
              openAddStaffTrigger={scheduleAddStaffTrigger}
              onNotify={showToast}
            />
          )}

          {activeModule === 'inventory' && (
            <InventoryCheckView
              currentUser={currentUser}
              onNotify={showToast}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar for Quản lý đơn đặt hàng */}
      {activeModule === 'orders' && (
        <nav
          aria-label="Chuyển đổi mục đơn đặt hàng"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#cbd5e1] px-2.5 pt-1.5 pb-[calc(8px+env(safe-area-inset-bottom))] shadow-[0_-6px_20px_rgba(15,23,42,0.08)]"
        >
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveTab('entry');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className={`min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl text-[14.5px] font-extrabold transition-all cursor-pointer ${
                activeTab === 'entry'
                  ? 'bg-[#243b70] text-white shadow-md'
                  : 'bg-[#eef2f7] text-[#334155] active:bg-[#e2e8f0]'
              }`}
            >
              <FilePlus2 className="w-4.5 h-4.5 shrink-0" strokeWidth={2.2} />
              <span>Đơn đặt</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTab('tracking');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className={`min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl text-[14.5px] font-extrabold transition-all cursor-pointer ${
                activeTab === 'tracking'
                  ? 'bg-[#243b70] text-white shadow-md'
                  : 'bg-[#eef2f7] text-[#334155] active:bg-[#e2e8f0]'
              }`}
            >
              <ClipboardList className="w-4.5 h-4.5 shrink-0" strokeWidth={2.2} />
              <span>Theo dõi</span>
              {unreturnedCount > 0 && (
                <span
                  className={`inline-flex items-center justify-center min-w-[22px] h-[22px] px-1.5 rounded-full text-[12px] font-extrabold tabular-nums ${
                    activeTab === 'tracking'
                      ? 'bg-white/25 text-white'
                      : 'bg-[#dbe4f3] text-[#1e3a8a]'
                  }`}
                >
                  {unreturnedCount}
                </span>
              )}
            </button>
          </div>
        </nav>
      )}

      {/* Mobile Fixed Floating Home Button (bottom-right, always visible while scrolling) */}
      <button
        type="button"
        onClick={() => {
          setActiveModule('home');
          window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        }}
        aria-label="Về trang bắt đầu"
        title="Về trang bắt đầu"
        className={`md:hidden fixed right-3.5 z-40 w-11 h-11 rounded-full bg-[#243b70] active:bg-[#1c2f5c] active:scale-95 text-white shadow-[0_6px_20px_rgba(36,59,112,0.35)] border border-white/15 flex items-center justify-center transition-transform cursor-pointer ${
          activeModule === 'orders'
            ? 'bottom-[calc(72px+env(safe-area-inset-bottom))]'
            : 'bottom-[calc(16px+env(safe-area-inset-bottom))]'
        }`}
      >
        <Home className="w-4.5 h-4.5" strokeWidth={2.2} />
      </button>

      {/* Modals */}
      <OrderDataImportModal
        isOpen={orderImportModalOpen}
        existingOrders={orders}
        staffList={staffList}
        onClose={() => setOrderImportModalOpen(false)}
        onSuccess={(msg) => showToast('success', msg)}
        onError={(msg) => showToast('error', msg)}
        onAfterImport={async () => {
          await loadOrders({ background: false });
        }}
      />

      <PartialReturnModal
        order={partialReturnTarget}
        onClose={() => setPartialReturnTarget(null)}
        onConfirm={handleConfirmPartialReturn}
      />

      <EditOrderModal
        order={editTarget}
        staffList={staffList}
        onClose={() => setEditTarget(null)}
        onSave={handleSaveEditOrder}
      />

      <DeleteConfirmModal
        order={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDeleteOrder}
      />

      {/* Floating Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 left-3.5 right-3.5 md:left-auto md:right-5 z-50 md:max-w-md">
          <div
            className={`flex items-center gap-2.5 rounded-xl px-4 py-3 text-[13px] md:text-[15px] font-medium shadow-lg border ${
              toast.type === 'success'
                ? 'bg-[#0f172a] text-white border-[#1e293b]'
                : 'bg-[#be123c] text-white border-[#9f1239]'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-[#34d399] shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-[#fecdd3] shrink-0" />
            )}
            <span>{toast.message}</span>
          </div>
        </div>
      )}
    </div>
  );
}
