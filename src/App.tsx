import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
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
  FolderSearch,
  Gem,
  Gift,
  Loader2,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Target,
  Users,
  X,
} from 'lucide-react';
import type {
  ActiveTab,
  AppModule,
  OrderFormValues,
  OrderLocalOverride,
  OrderRecord,
} from './types/order';
import {
  buildNewOrderRecord,
  fetchOrdersFromCloud,
  formatVND,
  getNowTimestampVN,
  getTodayVN,
  hasPendingOrderWrites,
  pruneReturnedOrdersFromPreviousMonths,
  saveOrdersToCloud,
  sortOrdersNewestFirst,
  subscribeOrdersFromCloud,
  upsertPreReturnedNote,
  type SaveOrdersCloudOptions,
} from './services/sheetsApi';
import {
  applyDriveKpiCountsToReport,
  buildFreshMonthlyReport,
  buildInitialFallbackReport,
  computeSummaryReportFromSalesRows,
  computeTradeInDeductionsFromRows,
  computeTopItemsFromSalesRows,
  computeSlowMovingFromInventoryRows,
  reconcileSlowMovingWithSales,
  fetchDriveKpiCounts,
  fetchSummaryMonthsIndexFromCloud,
  fetchSummaryReportMonthFromCloud,
  fetchTotalDataColRCodesFromSheet,
  findUnreturnedOrdersMatchingColR,
  formatMonthLabelVN,
  getCurrentMonthIdVN,
  isAllowedReportMonthId,
  listLocalSummaryMonths,
  loadCachedDriveKpiCounts,
  loadCachedSummaryReportForMonth,
  loadCachedTotalDataColRCodes,
  loadLatestCachedSummaryTemplate,
  mergeStaffIntoSummaryReport,
  MIN_REPORT_MONTH_ID,
  normalizeOrderCodeForMatch,
  pruneSummaryReportsBeforeMonth,
  recalculateSummaryReport,
  saveCachedSummaryReportForMonth,
  saveCachedTotalDataColRCodes,
  saveSummaryReportMonthToCloud,
  shouldRunDailyDriveKpiScan,
  subscribeSummaryReportMonth,
  type HT23ReportData,
  type LiveKpiChecklistRow,
} from './services/reportApi';
import type { CellPrimitive } from './services/sheetImportApi';
import {
  buildDefaultCloudKpiData,
  buildEmptyArchivedBonusReport,
  buildInitialBonusFallback,
  computeTikTokPostCountsByStaff,
  computeVoucherSnCountsByStaff,
  computeThuCuMoiCountsByStaff,
  computeVongKiengCountsByStaff,
  computeComboCountsByStaff,
  computeBill15mCountsByStaff,
  isThuCuMoiKpiTitle,
  isBill15mKpiTitle,
  fetchAllBonusSheetsForMonth,
  fetchBonusKpiMonthFromCloud,
  fetchBonusReportMonthFromCloud,
  getCurrentBonusMonthIdVN,
  isAllowedBonusMonthId,
  listLocalBonusMonths,
  loadCachedBonusData,
  loadCachedBonusGoogleSheetUrl,
  loadCachedBonusKpiForMonth,
  loadCachedBonusReportForMonth,
  MIN_BONUS_MONTH_ID,
  pruneBonusReportsBeforeMonth,
  runAutomatedTiktokDriveScan,
  sanitizeBonusGoogleSheetUrl,
  saveBonusGoogleSheetUrlToCloud,
  saveBonusKpiMonthToCloud,
  saveBonusReportMonthToCloud,
  saveCachedBonusData,
  saveCachedBonusKpiForMonth,
  saveCachedBonusReportForMonth,
  shouldRunDailyTiktokDriveScan,
  subscribeBonusKpiMonth,
  subscribeBonusMonthsIndex,
  subscribeBonusReportMonth,
  type LiveBonusData,
} from './services/bonusApi';
import {
  getAdjacentMonthBoundaryInfo,
  getCurrentScheduleMonthYear,
  isJewelerStaffMember,
  JEWELER_STAFF,
  loadScheduleLockedForMonth,
  loadWorkScheduleStore,
  mergeAdjacentMonthBoundarySchedule,
  mergeStaffIntoWorkSchedule,
  pruneExpiredLocalWorkSchedules,
  saveScheduleLockedForMonth,
  saveWorkScheduleStore,
  type ScheduleSubMode,
  type WorkScheduleStore,
} from './data/workScheduleData';
import {
  markCloudConnectionHealthy,
  registerCloudToastHandler,
  reportCloudConnectionError,
  useCloudReconnectEpoch,
} from './services/cloudConnection';
import {
  pruneExpiredCloudWorkSchedules,
  saveWorkScheduleToCloud,
  subscribeWorkScheduleMonth,
} from './services/scheduleApi';
import {
  loadBirthdayCustomers,
  saveBirthdayCustomers,
  type BirthdayCustomer,
} from './data/customerCareData';
import {
  fetchBirthdayCustomersFromCloud,
  saveBirthdayCustomersToCloud,
  subscribeBirthdayCustomersFromCloud,
} from './services/customerCareApi';
import type { SummarySubTab } from './data/ht23ReportData';
import { BONUS_STAFF_LIST, type BonusSubTab } from './data/bonusReportData';
import { HomeView } from './components/HomeView';
import { WorkspaceShell } from './components/WorkspaceShell';
import { LoginView } from './components/LoginView';
import { OfflineIndicator } from './components/PWAInstallButton';
import { usePinchSpringBack } from './hooks/usePinchSpringBack';
import {
  getPermissionsForRole,
  isExcludedFromReportsStaff,
  matchesStaffDisplayName,
  normalizeStaffCode,
  type AccountPermissionsMap,
  type AuthUser,
  type ManagedAccount,
  type UserRole,
} from './types/auth';
import {
  logoutSession,
  readCachedDirectorySync,
  readPersistedUserSync,
  restorePersistedSession,
  subscribeManagedAccountsFromCloud,
  syncLocalAccountsToCloudIfNeeded,
} from './services/authApi';
import {
  fetchAccountPermissionsFromCloud,
  readCachedAccountPermissionsSync,
  removeDeletedAccountPermissionFromCloud,
  subscribeAccountPermissionsFromCloud,
} from './services/permissionsApi';
import { NotificationCenter } from './components/NotificationCenter';
import { StaffReminderBell } from './components/StaffReminderBell';
import {
  ReminderAlertBanner,
  type ActiveReminderAlert,
} from './components/ReminderAlertBanner';
import {
  formatIsoDateVN,
  getEmployeeShiftWindowForToday,
  getFiredReminderSlotsForToday,
  getVNNowParts,
  isReminderCompletedForDate,
  isReminderScheduledForDate,
  isReminderTargetedForNotification,
  isReminderVisibleToUser,
  markReminderSlotFired,
  postponeStoreReminder,
  readCachedReminders,
  showBrowserReminderNotification,
  subscribeStoreReminders,
  toggleStoreReminderDone,
  type StoreReminderItem,
} from './services/remindersApi';
import { formatCloudSyncError } from './firebase';

// Code-split secondary views & heavy modals with explicit loaders for instant idle/hover prefetching
const loadOrderEntryView = () =>
  import('./components/OrderEntryView').then((m) => ({ default: m.OrderEntryView }));
const loadOrderTrackingView = () =>
  import('./components/OrderTrackingView').then((m) => ({ default: m.OrderTrackingView }));
const loadSummaryReportView = () =>
  import('./components/SummaryReportView').then((m) => ({ default: m.SummaryReportView }));
const loadSheetImportBar = () =>
  import('./components/SheetImportBar').then((m) => ({ default: m.SheetImportBar }));
const loadBonusReportView = () =>
  import('./components/BonusReportView').then((m) => ({ default: m.BonusReportView }));
const loadWorkScheduleView = () =>
  import('./components/WorkScheduleView').then((m) => ({ default: m.WorkScheduleView }));
const loadCustomerCareView = () =>
  import('./components/CustomerCareView').then((m) => ({ default: m.CustomerCareView }));
const loadInventoryCheckView = () =>
  import('./components/InventoryCheckView').then((m) => ({ default: m.InventoryCheckView }));
const loadPromotionsView = () =>
  import('./components/PromotionsView').then((m) => ({ default: m.PromotionsView }));
const loadGoldCalculatorView = () =>
  import('./components/GoldCalculatorView').then((m) => ({ default: m.GoldCalculatorView }));
const loadContactsView = () =>
  import('./components/ContactsView').then((m) => ({ default: m.ContactsView }));
const loadFileArchiveView = () =>
  import('./components/FileArchiveView').then((m) => ({ default: m.FileArchiveView }));
const loadRemindersView = () =>
  import('./components/RemindersView').then((m) => ({ default: m.RemindersView }));
const loadShiftCloseView = () =>
  import('./components/ShiftCloseView').then((m) => ({ default: m.ShiftCloseView }));
const loadPermissionsManagementView = () =>
  import('./components/PermissionsManagementView').then((m) => ({
    default: m.PermissionsManagementView,
  }));
const loadGoogleSheetView = () =>
  import('./components/GoogleSheetView').then((m) => ({
    default: m.GoogleSheetView,
  }));

const MODULE_PRELOADERS: Partial<Record<AppModule, Array<() => Promise<unknown>>>> = {
  orders: [loadOrderEntryView, loadOrderTrackingView],
  summary: [loadSummaryReportView, loadSheetImportBar],
  bonus: [loadBonusReportView],
  schedule: [loadWorkScheduleView],
  customer_care: [loadCustomerCareView],
  inventory: [loadInventoryCheckView],
  promotions: [loadPromotionsView],
  gold_calc: [loadGoldCalculatorView],
  contacts: [loadContactsView],
  file_archive: [loadFileArchiveView],
  reminders: [loadRemindersView],
  shift_close: [loadShiftCloseView],
  permissions: [loadPermissionsManagementView],
  google_sheet: [loadGoogleSheetView],
};

// Only gently idle-preload lightweight core tabs; heavy modules load on hover/tap
const IDLE_PRELOAD_ORDER: AppModule[] = ['orders', 'schedule', 'reminders'];

const preloadedModulesSet = new Set<AppModule>();

function preloadModuleChunk(mod: AppModule): void {
  if (mod === 'home' || preloadedModulesSet.has(mod)) return;
  const loaders = MODULE_PRELOADERS[mod];
  if (!loaders || loaders.length === 0) return;
  preloadedModulesSet.add(mod);
  loaders.forEach((loader) => {
    void loader().catch(() => {
      preloadedModulesSet.delete(mod);
    });
  });
}

const OrderEntryView = lazy(loadOrderEntryView);
const OrderTrackingView = lazy(loadOrderTrackingView);
const OrderDataImportModal = lazy(() =>
  import('./components/OrderDataImportModal').then((m) => ({ default: m.OrderDataImportModal }))
);
const SummaryReportView = lazy(loadSummaryReportView);
const MultiMonthPdfExportModal = lazy(() =>
  import('./components/MultiMonthPdfExportModal').then((m) => ({
    default: m.MultiMonthPdfExportModal,
  }))
);
const SheetImportBar = lazy(loadSheetImportBar);
const BonusReportView = lazy(loadBonusReportView);
const WorkScheduleView = lazy(loadWorkScheduleView);
const CustomerCareView = lazy(loadCustomerCareView);
const InventoryCheckView = lazy(loadInventoryCheckView);
const PromotionsView = lazy(loadPromotionsView);
const GoldCalculatorView = lazy(loadGoldCalculatorView);
const ContactsView = lazy(loadContactsView);
const FileArchiveView = lazy(loadFileArchiveView);
const RemindersView = lazy(loadRemindersView);
const ShiftCloseView = lazy(loadShiftCloseView);
const PermissionsManagementView = lazy(loadPermissionsManagementView);
const GoogleSheetView = lazy(loadGoogleSheetView);
const AccountManagementModal = lazy(() =>
  import('./components/AccountManagementModal').then((m) => ({
    default: m.AccountManagementModal,
  }))
);
const ChangePasswordModal = lazy(() =>
  import('./components/AccountManagementModal').then((m) => ({
    default: m.ChangePasswordModal,
  }))
);
const DeleteConfirmModal = lazy(() =>
  import('./components/OrderModals').then((m) => ({ default: m.DeleteConfirmModal }))
);
const EditOrderModal = lazy(() =>
  import('./components/OrderModals').then((m) => ({ default: m.EditOrderModal }))
);
const PartialReturnModal = lazy(() =>
  import('./components/OrderModals').then((m) => ({ default: m.PartialReturnModal }))
);

// Smooth shimmer skeleton fallback (delayed 110ms so preloaded/cached views never flash, while slow loads show a clean animated reveal)
const ModuleLoadingFallback = () => {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setVisible(true), 110);
    return () => window.clearTimeout(id);
  }, []);
  if (!visible) return <div className="w-full min-h-[240px]" />;
  return (
    <div className="w-full space-y-3 ht23-view-enter" aria-busy="true" aria-label="Đang mở nội dung">
      <div className="ht23-top-loader" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="rounded-xl sm:rounded-2xl border border-[#e5ebf3] bg-white p-3.5 sm:p-4 space-y-2.5"
          >
            <div className="h-3 w-24 rounded-md ht23-shimmer" />
            <div className="h-6 w-28 rounded-lg ht23-shimmer" />
          </div>
        ))}
      </div>
      <div className="rounded-xl sm:rounded-2xl border border-[#e5ebf3] bg-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="h-4 w-44 rounded-md ht23-shimmer" />
          <div className="h-8 w-24 rounded-lg ht23-shimmer" />
        </div>
        <div className="space-y-2.5 pt-1">
          {[0, 1, 2, 3, 4].map((row) => (
            <div key={row} className="h-11 w-full rounded-xl ht23-shimmer" />
          ))}
        </div>
      </div>
    </div>
  );
};
import {
  type ActivityNotificationItem,
  type ActivityNotificationTarget,
  type NotificationFocusRequest,
  disableWebPushNotifications,
  isOwnPublishedActivity,
  parseNotificationDeepLinkUrl,
  playActivityNotificationChime,
  publishActivityNotification,
  readCachedActivityFeed,
  readLastReadNotificationIso,
  resolveNotificationTarget,
  showLocalNotificationForActivity,
  subscribeActivityFeedFromCloud,
  syncPushSubscriptionOnSession,
  writeLastReadNotificationIso,
} from './services/activityNotificationApi';

const LOCAL_OVERRIDES_KEY = 'ql_don_dat_hang_overrides_v1';
const LOCAL_ORDERS_CACHE_KEY = 'ql_don_dat_hang_orders_cache_v1';
const CLOUD_CLEANUP_SENTINEL_PREFIX = 'ht23_cloud_cleanup_v1_';

interface ToastState {
  type: 'success' | 'error';
  message: string;
}

function saveCachedOrders(orders: OrderRecord[]) {
  try {
    localStorage.setItem(LOCAL_ORDERS_CACHE_KEY, JSON.stringify(orders));
  } catch {
    // ignore storage quota issues
  }
}

function loadInitialOrders(): OrderRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_ORDERS_CACHE_KEY);
    const base: OrderRecord[] = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(base)) return [];
    const rawOverrides = localStorage.getItem(LOCAL_OVERRIDES_KEY);
    let merged = base;
    if (rawOverrides) {
      const overridesMap = JSON.parse(rawOverrides) as Record<string, OrderLocalOverride>;
      merged = base
        .filter((o) => !overridesMap[o.id]?.deleted)
        .map((o) => (overridesMap[o.id] ? { ...o, ...overridesMap[o.id] } : o));
    }
    const { keptOrders, removedCount } = pruneReturnedOrdersFromPreviousMonths(
      merged,
      getCurrentMonthIdVN()
    );
    const sorted = sortOrdersNewestFirst(keptOrders);
    if (removedCount > 0) {
      saveCachedOrders(sorted);
    }
    return sorted;
  } catch {
    return [];
  }
}

const MANUALLY_UNRETURNED_ORDERS_KEY = 'ht23_manually_unreturned_orders_v1';

function loadManuallyUnreturnedKeys(): Set<string> {
  try {
    const raw = localStorage.getItem(MANUALLY_UNRETURNED_ORDERS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.map((v) => String(v || '').trim()).filter(Boolean));
  } catch {
    return new Set();
  }
}

function saveManuallyUnreturnedKeys(keys: Set<string>): void {
  try {
    const trimmed = Array.from(keys).slice(-500);
    localStorage.setItem(MANUALLY_UNRETURNED_ORDERS_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota issues
  }
}

export default function App() {
  // Smooth mobile pinch-to-zoom that springs back to default 1x size when fingers are released
  usePinchSpringBack();

  // Authenticated session (permanently persisted across reloads & time until explicit logout)
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(() => readPersistedUserSync());
  // Defer heavy Firestore listener setup until right after the first interactive frame paints
  const [isCloudReady, setIsCloudReady] = useState(false);
  const [accountManagerOpen, setAccountManagerOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfExportModalOpen, setPdfExportModalOpen] = useState(false);
  const [accountPermissionsMap, setAccountPermissionsMap] = useState<AccountPermissionsMap>(() =>
    readCachedAccountPermissionsSync()
  );
  const [permissionsFocusCode, setPermissionsFocusCode] = useState<string | null>(null);

  const cloudReconnectEpoch = useCloudReconnectEpoch();

  const currentUserPermissionOverride = useMemo(() => {
    if (!currentUser?.code) return null;
    return accountPermissionsMap[normalizeStaffCode(currentUser.code)] || null;
  }, [accountPermissionsMap, currentUser?.code]);

  const permissions = useMemo(
    () =>
      getPermissionsForRole(
        currentUser?.role || 'staff',
        currentUser?.code,
        currentUser?.name,
        currentUserPermissionOverride
      ),
    [
      currentUser?.role,
      currentUser?.code,
      currentUser?.name,
      currentUserPermissionOverride,
    ]
  );

  useEffect(() => {
    let timerId: number | null = null;
    const rafId = window.requestAnimationFrame(() => {
      timerId = window.setTimeout(() => {
        setIsCloudReady(true);
      }, 60);
    });
    return () => {
      window.cancelAnimationFrame(rafId);
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const initSession = async () => {
      try {
        const restored = await restorePersistedSession();
        if (cancelled) return;
        if (restored) {
          setCurrentUser((prev) => prev ?? restored);
        }
      } catch {
        // ignore silent background restoration errors
      }
    };
    void initSession();
    return () => {
      cancelled = true;
    };
  }, []);

  // Start on the Home portal screen (or deep-link module when opened from a push notification)
  const [activeModule, setActiveModule] = useState<AppModule>(() => {
    try {
      const mod = new URLSearchParams(window.location.search).get('module');
      const allowed: AppModule[] = [
        'home',
        'orders',
        'summary',
        'bonus',
        'schedule',
        'customer_care',
        'inventory',
        'promotions',
        'gold_calc',
        'contacts',
        'file_archive',
        'reminders',
        'shift_close',
      ];
      if (mod && allowed.includes(mod as AppModule)) {
        return mod as AppModule;
      }
    } catch {
      // ignore invalid URL
    }
    return 'home';
  });
  const [activeTab, setActiveTab] = useState<ActiveTab>('entry');
  const [visitedModules, setVisitedModules] = useState<AppModule[]>(() =>
    activeModule === 'home' ? ['home'] : ['home', activeModule]
  );
  const [visitedOrderTabs, setVisitedOrderTabs] = useState<ActiveTab[]>(['entry']);
  const lastModuleBgSyncRef = useRef<Partial<Record<AppModule, number>>>({});
  const lastSummaryDriveScanAtRef = useRef<number>(0);
  const [summarySubTab, setSummarySubTab] = useState<SummarySubTab>('overview');
  const [bonusSubTab, setBonusSubTab] = useState<BonusSubTab>('combo');
  const [bonusAddTrigger, setBonusAddTrigger] = useState(0);
  const [orderImportModalOpen, setOrderImportModalOpen] = useState(false);
  const [notificationFocus, setNotificationFocus] = useState<NotificationFocusRequest | null>(null);
  const notificationFocusClearTimerRef = useRef<number | null>(null);
  const applyNotificationDeepLinkRef = useRef<
    ((module: AppModule, target?: ActivityNotificationTarget | null, summaryText?: string) => void) | null
  >(null);

  // Keep visited modules & order sub-tabs mounted for 0ms instant switching
  useEffect(() => {
    setVisitedModules((prev) => (prev.includes(activeModule) ? prev : [...prev, activeModule]));
  }, [activeModule]);

  // Immediately bounce user to Home if Admin revokes access to their currently open module
  useEffect(() => {
    if (!currentUser) return;
    if (activeModule !== 'home' && !permissions.canAccessModule(activeModule)) {
      setActiveModule('home');
    }
  }, [currentUser, activeModule, permissions]);

  useEffect(() => {
    setVisitedOrderTabs((prev) => (prev.includes(activeTab) ? prev : [...prev, activeTab]));
  }, [activeTab]);

  // Gently preload a few lightweight core modules after startup settles (skip on Save-Data / 2G)
  useEffect(() => {
    if (!currentUser || !isCloudReady) return;
    const navConn = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    if (
      navConn?.saveData ||
      navConn?.effectiveType === 'slow-2g' ||
      navConn?.effectiveType === '2g'
    ) {
      return;
    }

    let cancelled = false;
    let idx = 0;
    let timerId: number | null = null;
    const winWithIdle = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let idleId: number | null = null;

    const preloadNext = () => {
      if (cancelled || idx >= IDLE_PRELOAD_ORDER.length) return;
      const mod = IDLE_PRELOAD_ORDER[idx++];
      preloadModuleChunk(mod);
      if (idx < IDLE_PRELOAD_ORDER.length) {
        timerId = window.setTimeout(scheduleNext, 700);
      }
    };

    const scheduleNext = () => {
      if (cancelled) return;
      if (typeof winWithIdle.requestIdleCallback === 'function') {
        idleId = winWithIdle.requestIdleCallback(preloadNext, { timeout: 1500 });
      } else {
        timerId = window.setTimeout(preloadNext, 300);
      }
    };

    // Wait 3.5s so initial boot, fonts, and active Firestore sync finish cleanly first
    timerId = window.setTimeout(scheduleNext, 3500);

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      if (idleId !== null && typeof winWithIdle.cancelIdleCallback === 'function') {
        winWithIdle.cancelIdleCallback(idleId);
      }
    };
  }, [currentUser, isCloudReady]);

  // Hydrate immediately from localStorage cache; cloud Firestore syncs automatically when Google is connected
  const [orders, setOrders] = useState<OrderRecord[]>(() => loadInitialOrders());
  const [isLoadingOrders, setIsLoadingOrders] = useState<boolean>(false);
  const [isSyncingOrders, setIsSyncingOrders] = useState(false);
  const isSyncingOrdersRef = useRef(false);
  const hasHydratedOrdersFromCloudRef = useRef(false);
  const [hasHydratedOrdersFromCloud, setHasHydratedOrdersFromCloud] = useState(false);
  const pendingDeletedOrderIdsRef = useRef<Set<string>>(new Set());
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  const [isTrackingEditMode, setIsTrackingEditMode] = useState(false);
  const [isSavingTracking, setIsSavingTracking] = useState(false);
  const isAutoCheckingReturnedRef = useRef(false);
  const lastColRSheetFetchAtRef = useRef<number>(0);
  const manuallyUnreturnedIdsRef = useRef<Set<string>>(loadManuallyUnreturnedKeys());
  const [ordersError, setOrdersError] = useState<string | null>(null);

  // Multi-month Cloud Summary Report state (automatically rolls over to current VN calendar month)
  const [summaryMonthId, setSummaryMonthId] = useState<string>(() => getCurrentMonthIdVN());
  const summaryMonthIdRef = useRef<string>(summaryMonthId);
  const lastKnownCalendarMonthRef = useRef<string>(getCurrentMonthIdVN());
  const [availableSummaryMonths, setAvailableSummaryMonths] = useState<string[]>(() =>
    Array.from(new Set([getCurrentMonthIdVN(), ...listLocalSummaryMonths()])).sort((a, b) =>
      b.localeCompare(a)
    )
  );
  const [reportData, setReportData] = useState<HT23ReportData>(() => {
    const initialMonthId = getCurrentMonthIdVN();
    const initialOrders = orders;
    const cachedForCurrent = loadCachedSummaryReportForMonth(initialMonthId);
    let base: HT23ReportData;
    if (cachedForCurrent) {
      base = cachedForCurrent;
    } else {
      const latestTemplate = loadLatestCachedSummaryTemplate();
      base = latestTemplate
        ? buildFreshMonthlyReport(initialMonthId, latestTemplate, initialOrders)
        : buildInitialFallbackReport(initialOrders);
    }
    const hydrated = applyDriveKpiCountsToReport(base, loadCachedDriveKpiCounts());
    return recalculateSummaryReport(hydrated, initialOrders);
  });
  const [isSyncingReport, setIsSyncingReport] = useState(false);
  const [isSavingReport, setIsSavingReport] = useState(false);
  const [isSyncingDriveKpi, setIsSyncingDriveKpi] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  // Hydrate live Bonus Report (always bound to current VN calendar month) & archive any stale cached previous month
  const pendingOfflineBonusArchiveRef = useRef<LiveBonusData | null>(null);
  const seededKpiMonthsRef = useRef<Set<string>>(new Set());
  const [liveCalendarMonthId, setLiveCalendarMonthId] = useState<string>(() =>
    getCurrentBonusMonthIdVN()
  );
  const [bonusData, setBonusData] = useState<LiveBonusData>(() => {
    const currentMonthId = getCurrentBonusMonthIdVN();
    const cachedKpi = loadCachedBonusKpiForMonth(currentMonthId);
    const cached = loadCachedBonusData();
    let base: LiveBonusData;
    if (cached) {
      if (cached.monthId && cached.monthId < currentMonthId) {
        saveCachedBonusReportForMonth(cached.monthId, cached);
        pendingOfflineBonusArchiveRef.current = cached;
        base = loadCachedBonusReportForMonth(currentMonthId) || buildInitialBonusFallback();
      } else {
        base = { ...cached, monthId: currentMonthId };
      }
    } else {
      base = loadCachedBonusReportForMonth(currentMonthId) || buildInitialBonusFallback();
    }
    if (cachedKpi) {
      return {
        ...base,
        monthId: currentMonthId,
        kpiStaffNames: cachedKpi.kpiStaffNames,
        kpiRows: cachedKpi.kpiRows,
      };
    }
    return base;
  });
  const [bonusMonthId, setBonusMonthId] = useState<string>(() => getCurrentBonusMonthIdVN());
  const bonusMonthIdRef = useRef<string>(bonusMonthId);
  const [availableBonusMonths, setAvailableBonusMonths] = useState<string[]>(() =>
    Array.from(new Set([getCurrentBonusMonthIdVN(), ...listLocalBonusMonths()])).sort((a, b) =>
      b.localeCompare(a)
    )
  );
  const [archivedBonusData, setArchivedBonusData] = useState<LiveBonusData | null>(null);
  const [bonusGoogleSheetUrl, setBonusGoogleSheetUrl] = useState<string>(() =>
    loadCachedBonusGoogleSheetUrl()
  );
  const [isLoadingBonusMonth, setIsLoadingBonusMonth] = useState(false);
  const [isSyncingBonus, setIsSyncingBonus] = useState(false);
  const [isSavingBonusSheetConfig, setIsSavingBonusSheetConfig] = useState(false);
  const [bonusError, setBonusError] = useState<string | null>(null);

  const displayedBonusData = useMemo<LiveBonusData>(() => {
    if (bonusMonthId === liveCalendarMonthId) {
      return bonusData;
    }
    return (
      archivedBonusData ||
      loadCachedBonusReportForMonth(bonusMonthId) ||
      buildEmptyArchivedBonusReport(bonusMonthId)
    );
  }, [bonusMonthId, liveCalendarMonthId, bonusData, archivedBonusData]);

  const displayedBonusDataRef = useRef<LiveBonusData>(displayedBonusData);
  useEffect(() => {
    displayedBonusDataRef.current = displayedBonusData;
  }, [displayedBonusData]);

  const bonusSyncReqIdRef = useRef<number>(0);
  const isBonusSyncInFlightRef = useRef<boolean>(false);
  const prevBonusCloudPausedRef = useRef<boolean | null>(null);
  const lastSyncedBonusSheetUrlRef = useRef<string>('');
  const hasReceivedBonusCloudMonthRef = useRef<boolean>(false);

  // Multi-month Work Schedule state (defaults to current Vietnam month & current week)
  const [scheduleYear, setScheduleYear] = useState<number>(
    () => getCurrentScheduleMonthYear().year
  );
  const [scheduleMonth, setScheduleMonth] = useState<number>(
    () => getCurrentScheduleMonthYear().month
  );
  const scheduleMonthRef = useRef(getCurrentScheduleMonthYear());

  const [scheduleStore, setScheduleStore] = useState<WorkScheduleStore>(() => {
    const cur = getCurrentScheduleMonthYear();
    return loadWorkScheduleStore(cur.year, cur.month);
  });
  const [adjacentScheduleStores, setAdjacentScheduleStores] = useState<{
    prev: WorkScheduleStore | null;
    next: WorkScheduleStore | null;
  }>(() => {
    const cur = getCurrentScheduleMonthYear();
    const boundary = getAdjacentMonthBoundaryInfo(cur.year, cur.month);
    return {
      prev:
        boundary.prevDayKeys.length > 0
          ? loadWorkScheduleStore(boundary.prev.year, boundary.prev.month)
          : null,
      next:
        boundary.nextDayKeys.length > 0
          ? loadWorkScheduleStore(boundary.next.year, boundary.next.month)
          : null,
    };
  });
  const effectiveScheduleStore = useMemo(
    () =>
      mergeAdjacentMonthBoundarySchedule(
        scheduleStore,
        scheduleYear,
        scheduleMonth,
        adjacentScheduleStores.prev,
        adjacentScheduleStores.next
      ),
    [scheduleStore, scheduleYear, scheduleMonth, adjacentScheduleStores]
  );
  const [scheduleSubMode, setScheduleSubMode] = useState<ScheduleSubMode>('staff');
  const [scheduleRegTrigger, setScheduleRegTrigger] = useState(0);
  const [scheduleAddStaffTrigger, setScheduleAddStaffTrigger] = useState(0);
  const [isSavingSchedule, setIsSavingSchedule] = useState(false);
  const [isScheduleLocked, setIsScheduleLocked] = useState<boolean>(() => {
    const cur = getCurrentScheduleMonthYear();
    return loadScheduleLockedForMonth(cur.year, cur.month);
  });

  const updateScheduleLocked = useCallback(
    (locked: boolean) => {
      setIsScheduleLocked(locked);
      saveScheduleLockedForMonth(scheduleYear, scheduleMonth, locked);
    },
    [scheduleYear, scheduleMonth]
  );

  // Managed accounts directory (keeps newly created employees synced across all modules)
  const [managedAccounts, setManagedAccounts] = useState<ManagedAccount[]>(() =>
    readCachedDirectorySync()
  );

  // Sales staff names for Báo cáo tổng hợp, Báo cáo thưởng, and Quản lý đơn đặt hàng
  const dynamicSalesStaffNames = useMemo(() => {
    const list: string[] = [...BONUS_STAFF_LIST];
    for (const acc of managedAccounts) {
      if (acc.role !== 'staff') continue;
      if (isExcludedFromReportsStaff(acc.code, acc.name)) continue;
      if (isJewelerStaffMember(acc.code, acc.name)) continue;
      const trimmed = (acc.name || '').trim();
      if (trimmed && !list.some((existing) => matchesStaffDisplayName(trimmed, existing))) {
        list.push(trimmed);
      }
    }
    return list;
  }, [managedAccounts]);

  // Schedule staff members for Lịch làm việc (excludes Thợ kim hoàn HTJ1266)
  const dynamicScheduleStaffMembers = useMemo(
    () =>
      managedAccounts
        .filter(
          (a) =>
            (a.role === 'staff' || a.code.toUpperCase() === 'HTJ1231') &&
            !isJewelerStaffMember(a.code, a.name)
        )
        .map((a) => ({ code: a.code, name: a.name })),
    [managedAccounts]
  );

  const dynamicScheduleStaffMembersRef = useRef(dynamicScheduleStaffMembers);
  useEffect(() => {
    dynamicScheduleStaffMembersRef.current = dynamicScheduleStaffMembers;
  }, [dynamicScheduleStaffMembers]);

  // Automatically flush any queued/created accounts up to Cloud Firestore & subscribe to live account directory and custom permissions changes
  useEffect(() => {
    if (!currentUser) return;
    void syncLocalAccountsToCloudIfNeeded(currentUser);
    const unsubAccounts = subscribeManagedAccountsFromCloud((accounts) => {
      setManagedAccounts(accounts);
      const myCode = normalizeStaffCode(currentUser.code);
      const matched = accounts.find((a) => normalizeStaffCode(a.code) === myCode);
      if (matched && (matched.role !== currentUser.role || matched.name !== currentUser.name)) {
        setCurrentUser((prev) =>
          prev && normalizeStaffCode(prev.code) === myCode
            ? { ...prev, role: matched.role, name: matched.name }
            : prev
        );
      }
    });
    const unsubPermissions = subscribeAccountPermissionsFromCloud((nextMap) => {
      setAccountPermissionsMap(nextMap);
    });
    const onOnline = () => {
      void syncLocalAccountsToCloudIfNeeded(currentUser);
      void fetchAccountPermissionsFromCloud().then(setAccountPermissionsMap).catch(() => {});
    };
    window.addEventListener('online', onOnline);
    return () => {
      unsubAccounts();
      unsubPermissions();
      window.removeEventListener('online', onOnline);
    };
  }, [currentUser, cloudReconnectEpoch]);

  // Hydrate Birthday Customer Care immediately from localStorage cache; syncs with Firebase Firestore when connected
  const [birthdayCustomers, setBirthdayCustomers] = useState<BirthdayCustomer[]>(() =>
    loadBirthdayCustomers()
  );
  const [isSyncingCustomerCare, setIsSyncingCustomerCare] = useState(false);
  const [goldRefreshSignal, setGoldRefreshSignal] = useState(0);

  const ordersRef = useRef<OrderRecord[]>(orders);
  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);

  const isTrackingEditModeRef = useRef<boolean>(isTrackingEditMode);
  const hasUnsavedTrackingChangesRef = useRef<boolean>(false);
  const trackingEditSnapshotRef = useRef<OrderRecord[] | null>(null);
  const scheduleEditSnapshotRef = useRef<WorkScheduleStore | null>(null);
  useEffect(() => {
    isTrackingEditModeRef.current = isTrackingEditMode;
  }, [isTrackingEditMode]);

  const birthdayCustomersRef = useRef<BirthdayCustomer[]>(birthdayCustomers);
  useEffect(() => {
    birthdayCustomersRef.current = birthdayCustomers;
  }, [birthdayCustomers]);

  const reportDataRef = useRef<HT23ReportData>(reportData);
  useEffect(() => {
    reportDataRef.current = reportData;
  }, [reportData]);

  const bonusDataRef = useRef<LiveBonusData>(bonusData);
  useEffect(() => {
    bonusDataRef.current = bonusData;
  }, [bonusData]);

  const currentUserRef = useRef(currentUser);
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  const isAutoScanningTiktokDriveRef = useRef<boolean>(false);
  const hasHydratedBonusKpiFromCloudRef = useRef<boolean>(false);

  // Guards to prevent duplicate Firestore cleanup writes or snapshot feedback loops
  const lastPrunedCloudOrdersSigRef = useRef<string>('');
  const cloudCleanupRanKeyRef = useRef<string>('');

  // Prune expired local Work Schedules (>= 2 months old) on startup while preserving ALL past Summary & Bonus Reports
  useEffect(() => {
    const nowMonthId = getCurrentMonthIdVN();
    pruneExpiredLocalWorkSchedules(nowMonthId, 2);
  }, []);

  // Automatically merge any newly created employees from Account Management into Lịch làm việc
  useEffect(() => {
    setScheduleStore((prev) => {
      const merged = mergeStaffIntoWorkSchedule(prev, dynamicScheduleStaffMembers);
      if (merged !== prev) {
        saveWorkScheduleStore(merged, scheduleYear, scheduleMonth);
      }
      return merged;
    });
  }, [dynamicScheduleStaffMembers, scheduleYear, scheduleMonth]);

  // Always link live "Theo dõi đặt hàng" unreturned orders and dynamic employees into Summary Report projections
  const liveReportData = useMemo(
    () =>
      recalculateSummaryReport(
        mergeStaffIntoSummaryReport(reportData, dynamicSalesStaffNames),
        orders
      ),
    [reportData, dynamicSalesStaffNames, orders]
  );

  const hasBonusCacheRef = useRef(loadCachedBonusData() !== null);

  // Modals
  const [partialReturnTarget, setPartialReturnTarget] = useState<OrderRecord | null>(null);
  const [editTarget, setEditTarget] = useState<OrderRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OrderRecord | null>(null);

  // Toast feedback
  const [toast, setToast] = useState<ToastState | null>(null);

  // Real-time Activity Feed & Push Notifications
  const [activityFeed, setActivityFeed] = useState<ActivityNotificationItem[]>(() =>
    readCachedActivityFeed()
  );
  const [lastReadNotifIso, setLastReadNotifIso] = useState<string>(() =>
    readLastReadNotificationIso()
  );
  const [liveActivityBanner, setLiveActivityBanner] =
    useState<ActivityNotificationItem | null>(null);
  const activityFeedInitializedRef = useRef(false);
  const seenActivityIdsRef = useRef<Set<string>>(
    new Set(readCachedActivityFeed().map((i) => i.id))
  );

  // Store Reminders (shared between HomeView, RemindersView, and shift-aware 5-slot notifier)
  const [reminders, setReminders] = useState<StoreReminderItem[]>(() => readCachedReminders());
  const [activeReminderAlerts, setActiveReminderAlerts] = useState<ActiveReminderAlert[]>([]);
  const remindersInitializedRef = useRef(false);
  const seenReminderIdsRef = useRef<Set<string>>(
    new Set(readCachedReminders().map((r) => r.id))
  );
  const scheduleStoreRef = useRef(scheduleStore);
  const reminderScheduleYearRef = useRef(scheduleYear);
  const reminderScheduleMonthRef = useRef(scheduleMonth);
  useEffect(() => {
    scheduleStoreRef.current = scheduleStore;
    reminderScheduleYearRef.current = scheduleYear;
    reminderScheduleMonthRef.current = scheduleMonth;
  }, [scheduleStore, scheduleYear, scheduleMonth]);

  const reminderStaffOptions = useMemo(() => {
    const byCode = new Map<string, { code: string; name: string }>();
    for (const acc of managedAccounts) {
      const code = (acc.code || '').trim().toUpperCase();
      const name = (acc.name || '').trim();
      if (!code || !name) continue;
      byCode.set(code, { code, name });
    }
    for (const member of scheduleStore.staff) {
      const code = (member.code || '').trim().toUpperCase();
      const name = (member.name || '').trim();
      if (!code || !name || byCode.has(code)) continue;
      byCode.set(code, { code, name });
    }
    return Array.from(byCode.values()).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [managedAccounts, scheduleStore.staff]);

  const activeReminderCountForUser = useMemo(() => {
    if (!currentUser) return 0;
    const todayIso = getVNNowParts().todayIso;
    return reminders.filter(
      (r) => isReminderVisibleToUser(r, currentUser) && !isReminderCompletedForDate(r, todayIso)
    ).length;
  }, [reminders, currentUser]);

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
  }, []);

  useEffect(() => {
    registerCloudToastHandler(showToast);
    return () => registerCloudToastHandler(null);
  }, [showToast]);

  const notifyCloudListenerError = useCallback(
    (err: unknown, fallbackMessage: string) => {
      reportCloudConnectionError(err, fallbackMessage);
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const duration = toast.type === 'error' ? 7500 : 3500;
    const timer = window.setTimeout(() => setToast(null), duration);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!liveActivityBanner) return;
    const timer = window.setTimeout(() => setLiveActivityBanner(null), 6500);
    return () => window.clearTimeout(timer);
  }, [liveActivityBanner]);

  // Sync Web Push subscription & subscribe to real-time Cloud Activity Feed (Admin only)
  useEffect(() => {
    if (!currentUser || !isCloudReady) return;

    if (currentUser.role !== 'admin') {
      setActivityFeed([]);
      setLiveActivityBanner(null);
      void disableWebPushNotifications(currentUser, { preservePreference: true });
      return;
    }

    const pushSyncTimer = window.setTimeout(() => {
      void syncPushSubscriptionOnSession(currentUser);
    }, 3500);

    activityFeedInitializedRef.current = false;
    const unsubActivity = subscribeActivityFeedFromCloud((items) => {
      setActivityFeed(items);

      if (!activityFeedInitializedRef.current) {
        activityFeedInitializedRef.current = true;
        for (const item of items) {
          seenActivityIdsRef.current.add(item.id);
        }
        return;
      }

      const freshFromOthers: ActivityNotificationItem[] = [];
      for (const item of items) {
        if (seenActivityIdsRef.current.has(item.id)) continue;
        seenActivityIdsRef.current.add(item.id);
        if (!isOwnPublishedActivity(item.id)) {
          freshFromOthers.push(item);
        }
      }

      if (freshFromOthers.length > 0) {
        const latest = freshFromOthers[0];
        setLiveActivityBanner(latest);
        playActivityNotificationChime();
        void showLocalNotificationForActivity(latest);
      }
    });

    return () => {
      window.clearTimeout(pushSyncTimer);
      unsubActivity();
    };
  }, [currentUser, isCloudReady, cloudReconnectEpoch]);

  // Re-sync Web Push registration when returning to the app (Admin only)
  useEffect(() => {
    if (!currentUser || currentUser.role !== 'admin') return;
    let lastSyncAt = Date.now();
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastSyncAt < 60_000) return;
      lastSyncAt = Date.now();
      void syncPushSubscriptionOnSession(currentUser);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [currentUser]);

  // Listen for Service Worker notification click & push subscription rotation messages
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; module?: string; url?: string } | null;
      if (data?.type === 'HT23_PUSH_SUB_CHANGED' && currentUser?.role === 'admin') {
        void syncPushSubscriptionOnSession(currentUser);
        return;
      }
      if (data?.type !== 'HT23_NOTIFICATION_CLICK') return;
      const parsedFromUrl = data.url ? parseNotificationDeepLinkUrl(data.url) : null;
      const rawModule = parsedFromUrl?.module || data.module;
      if (!rawModule) return;
      const allowed: AppModule[] = [
        'home',
        'orders',
        'summary',
        'bonus',
        'schedule',
        'customer_care',
        'inventory',
        'promotions',
        'gold_calc',
        'contacts',
        'file_archive',
        'reminders',
        'shift_close',
        'google_sheet',
        'permissions',
      ];
      if (allowed.includes(rawModule as AppModule)) {
        if (applyNotificationDeepLinkRef.current) {
          applyNotificationDeepLinkRef.current(
            rawModule as AppModule,
            parsedFromUrl?.target ?? null
          );
        } else {
          setActiveModule(rawModule as AppModule);
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, [currentUser]);

  // Apply initial URL query deep-link (when opened fresh from an OS/Web Push notification)
  useEffect(() => {
    if (!currentUser) return;
    try {
      if (!window.location.search) return;
      const parsed = parseNotificationDeepLinkUrl(window.location.href);
      if (!parsed || !parsed.module) return;
      const targetMod = parsed.module === 'accounts' ? 'permissions' : parsed.module;
      const hasDeepParams = Boolean(
        parsed.target &&
          (parsed.target.subTab ||
            parsed.target.recordId ||
            parsed.target.searchQuery ||
            parsed.target.monthId ||
            parsed.target.dateIso ||
            parsed.target.staffName)
      );
      if (hasDeepParams && applyNotificationDeepLinkRef.current) {
        applyNotificationDeepLinkRef.current(targetMod as AppModule, parsed.target);
      }
      const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
      window.history.replaceState({}, '', cleanUrl);
    } catch {
      // ignore invalid URL
    }
  }, [currentUser]);

  // Real-time Firestore subscription for Store Reminders + instant notification when a new task is added during shift
  useEffect(() => {
    if (!currentUser) {
      setActiveReminderAlerts([]);
      return;
    }
    if (!isCloudReady) return;

    remindersInitializedRef.current = false;
    const unsubReminders = subscribeStoreReminders(
      (items) => {
        setReminders(items);
        const todayIso = getVNNowParts().todayIso;

        // Auto-clear any active alert banner whose reminder was completed, deleted, disabled, or postponed
        setActiveReminderAlerts((prev) =>
          prev.filter((alert) => {
            const latest = items.find((r) => r.id === alert.reminder.id);
            if (!latest) return false;
            if (!latest.notifyEnabled) return false;
            return isReminderScheduledForDate(latest, todayIso);
          })
        );

        if (!remindersInitializedRef.current) {
          remindersInitializedRef.current = true;
          for (const item of items) {
            seenReminderIdsRef.current.add(item.id);
          }
          return;
        }

        // Admin is the assigner and does not receive reminder notifications
        if (currentUser.role === 'admin') {
          setActiveReminderAlerts([]);
          for (const item of items) {
            seenReminderIdsRef.current.add(item.id);
          }
          return;
        }

        const shiftWindow = getEmployeeShiftWindowForToday(
          currentUser,
          scheduleStoreRef.current,
          reminderScheduleYearRef.current,
          reminderScheduleMonthRef.current
        );

        const newlyAdded: StoreReminderItem[] = [];
        for (const item of items) {
          if (seenReminderIdsRef.current.has(item.id)) continue;
          seenReminderIdsRef.current.add(item.id);
          if (
            item.notifyEnabled &&
            isReminderTargetedForNotification(item, currentUser) &&
            isReminderScheduledForDate(item, shiftWindow.todayIso)
          ) {
            newlyAdded.push(item);
          }
        }

        // Only notify when employee is currently inside their scheduled shift
        if (newlyAdded.length > 0 && shiftWindow.isCurrentlyInShift) {
          const freshAlerts: ActiveReminderAlert[] = [];
          for (const item of newlyAdded) {
            const fired = getFiredReminderSlotsForToday(
              currentUser.code,
              item.id,
              shiftWindow.todayIso
            );
            if (fired.includes('new')) continue;
            markReminderSlotFired(currentUser.code, item.id, 'new', shiftWindow.todayIso);

            const alertKey = `${item.id}__${shiftWindow.todayIso}__new`;
            freshAlerts.push({
              alertKey,
              reminder: item,
              slotLabel: 'Công việc nhắc nhở mới',
              shiftLabel: `${shiftWindow.shiftLabel} (${shiftWindow.windowLabel})`,
              firedAtIso: new Date().toISOString(),
            });
            void showBrowserReminderNotification({
              reminder: item,
              slotLabel: 'Công việc mới',
              shiftLabel: shiftWindow.shiftLabel,
              tag: alertKey,
            });
          }

          if (freshAlerts.length > 0) {
            playActivityNotificationChime();
            setActiveReminderAlerts((prev) => {
              const existingKeys = new Set(prev.map((a) => a.alertKey));
              const deduped = freshAlerts.filter((a) => !existingKeys.has(a.alertKey));
              return [...deduped, ...prev];
            });
          }
        }
      },
      () => {
        // Keep cached reminders silently if offline
      }
    );

    return () => unsubReminders();
  }, [currentUser, isCloudReady, cloudReconnectEpoch]);

  // Shift-aware 5-times-per-shift notification scheduler (Staff only — Admin is the assigner)
  useEffect(() => {
    if (!currentUser || currentUser.role === 'admin') {
      setActiveReminderAlerts([]);
      return;
    }

    const evaluateShiftSlots = () => {
      const shiftWindow = getEmployeeShiftWindowForToday(
        currentUser,
        scheduleStore,
        scheduleYear,
        scheduleMonth
      );

      // Strictly only notify while the employee is actively inside their work shift window
      if (!shiftWindow.isCurrentlyInShift || shiftWindow.slots.length === 0) {
        return;
      }

      const newlyTriggered: ActiveReminderAlert[] = [];

      for (const item of reminders) {
        if (!item.notifyEnabled) continue;
        if (!isReminderTargetedForNotification(item, currentUser)) continue;
        if (!isReminderScheduledForDate(item, shiftWindow.todayIso)) continue;

        const firedKeys = getFiredReminderSlotsForToday(
          currentUser.code,
          item.id,
          shiftWindow.todayIso
        );
        const elapsedUnfired = shiftWindow.slots.filter(
          (slot) => slot.minutes <= shiftWindow.nowMinutes && !firedKeys.includes(String(slot.index))
        );
        if (elapsedUnfired.length === 0) continue;

        // Mark all elapsed slots up to the latest as handled; surface ONLY the latest slot to avoid duplicate popups
        const latestSlot = elapsedUnfired[elapsedUnfired.length - 1];
        for (const s of elapsedUnfired) {
          markReminderSlotFired(
            currentUser.code,
            item.id,
            String(s.index),
            shiftWindow.todayIso
          );
        }

        const slotLabel = `Nhắc lần ${latestSlot.index + 1}/5 · ${latestSlot.label}`;
        const alertKey = `${item.id}__${shiftWindow.todayIso}__slot_${latestSlot.index}`;

        newlyTriggered.push({
          alertKey,
          reminder: item,
          slotLabel,
          shiftLabel: `${shiftWindow.shiftLabel} (${shiftWindow.windowLabel})`,
          firedAtIso: new Date().toISOString(),
        });

        void showBrowserReminderNotification({
          reminder: item,
          slotLabel,
          shiftLabel: shiftWindow.shiftLabel,
          tag: alertKey,
        });
      }

      if (newlyTriggered.length > 0) {
        playActivityNotificationChime();
        setActiveReminderAlerts((prev) => {
          const existingKeys = new Set(prev.map((a) => a.alertKey));
          const merged = [
            ...newlyTriggered.filter((a) => !existingKeys.has(a.alertKey)),
            ...prev,
          ];
          return merged;
        });
      }
    };

    evaluateShiftSlots();
    const timer = window.setInterval(evaluateShiftSlots, 30_000);
    return () => window.clearInterval(timer);
  }, [currentUser, reminders, scheduleStore, scheduleYear, scheduleMonth]);

  const handleCompleteReminderFromBanner = useCallback(
    async (reminderId: string) => {
      if (!currentUser) return;
      try {
        const next = await toggleStoreReminderDone(reminderId, {
          code: currentUser.code,
          name: currentUser.name,
        });
        setReminders(next);
        showToast('success', 'Đã tích hoàn thành — thông báo nhắc nhở đã tắt.');
      } catch (err) {
        showToast('error', formatCloudSyncError(err, 'Không thể đánh dấu hoàn thành nhắc nhở.'));
      }
    },
    [currentUser, showToast]
  );

  const handlePostponeReminderFromBanner = useCallback(
    async (reminderId: string, nextDueDate: string) => {
      if (!currentUser) return;
      try {
        const next = await postponeStoreReminder(reminderId, nextDueDate, {
          code: currentUser.code,
          name: currentUser.name,
        });
        setReminders(next);
        showToast('success', `Đã hẹn ngày hoàn thành sang ${formatIsoDateVN(nextDueDate)}.`);
      } catch (err) {
        showToast('error', formatCloudSyncError(err, 'Không thể hẹn ngày hoàn thành.'));
      }
    },
    [currentUser, showToast]
  );

  const unreadActivityCount = useMemo(() => {
    if (!currentUser || currentUser.role !== 'admin') return 0;
    const myCode = currentUser.code.toUpperCase();
    return activityFeed.filter(
      (item) =>
        item.actorCode.toUpperCase() !== myCode &&
        (!lastReadNotifIso || item.createdAtIso > lastReadNotifIso)
    ).length;
  }, [activityFeed, currentUser, lastReadNotifIso]);

  const handleMarkAllNotificationsRead = useCallback(() => {
    const newestIso = activityFeed[0]?.createdAtIso || new Date().toISOString();
    setLastReadNotifIso(newestIso);
    writeLastReadNotificationIso(newestIso);
  }, [activityFeed]);

  // Archive live KPI / Combo / Bill / Voucher / Thu cũ / Vòng-Kiềng counts into the CURRENT month's Summary Report only
  useEffect(() => {
    if (!bonusData) return;
    const targetMonth = getCurrentMonthIdVN();
    const isViewingTargetMonth = summaryMonthIdRef.current === targetMonth;
    const baseReport = isViewingTargetMonth
      ? reportDataRef.current
      : loadCachedSummaryReportForMonth(targetMonth);
    if (
      !baseReport ||
      !Array.isArray(baseReport.kpiChecklist) ||
      baseReport.kpiChecklist.length === 0
    ) {
      return;
    }

    const liveTikTokCounts =
      bonusData.kpiRows.length > 0
        ? computeTikTokPostCountsByStaff(bonusData, baseReport.kpiShortNames)
        : null;
    const liveVoucherCounts = computeVoucherSnCountsByStaff(bonusData, baseReport.kpiShortNames);
    const liveThuCuCounts = computeThuCuMoiCountsByStaff(bonusData, baseReport.kpiShortNames);
    const liveVongKiengCounts = computeVongKiengCountsByStaff(bonusData, baseReport.kpiShortNames);
    const liveComboCounts = computeComboCountsByStaff(bonusData, baseReport.kpiShortNames);
    const liveBill15mCounts = computeBill15mCountsByStaff(bonusData, baseReport.kpiShortNames);

    let changed = false;
    const nextChecklist = baseReport.kpiChecklist.map((row) => {
      let nextCounts: number[] | null = null;
      if (/bài\s*đăng\s*tiktok|video\s*tiktok/i.test(row.title)) {
        const isUnloadedZeroOverride =
          !hasHydratedBonusKpiFromCloudRef.current &&
          liveTikTokCounts !== null &&
          liveTikTokCounts.every((v) => v === 0) &&
          row.counts.some((v) => v > 0);
        nextCounts = isUnloadedZeroOverride ? null : liveTikTokCounts;
      } else if (/voucher\s*sinh\s*nhật/i.test(row.title)) {
        nextCounts = liveVoucherCounts;
      } else if (isThuCuMoiKpiTitle(row.title)) {
        nextCounts = liveThuCuCounts;
      } else if (/vòng|kiềng/i.test(row.title)) {
        nextCounts = liveVongKiengCounts;
      } else if (/combo/i.test(row.title)) {
        nextCounts = liveComboCounts;
      } else if (isBill15mKpiTitle(row.title, row.targetDesc)) {
        nextCounts = liveBill15mCounts;
      }
      if (!nextCounts) return row;
      const sameLen = row.counts.length === nextCounts.length;
      const sameVals = sameLen && row.counts.every((v, idx) => v === nextCounts[idx]);
      if (sameVals) return row;
      changed = true;
      return {
        ...row,
        counts: nextCounts,
        total: nextCounts.reduce((s, n) => s + n, 0),
      };
    });

    if (!changed) return;
    const updatedReport: HT23ReportData = {
      ...baseReport,
      kpiChecklist: nextChecklist,
    };
    saveCachedSummaryReportForMonth(targetMonth, updatedReport);
    if (isViewingTargetMonth) {
      setReportData(updatedReport);
    }
  }, [bonusData]);

  const loadOrders = useCallback(
    async (options?: { notifyIfOffline?: boolean }) => {
      setIsSyncingOrders(true);
      setOrdersError(null);
      try {
        const cloudOrders = await fetchOrdersFromCloud();
        if (!hasHydratedOrdersFromCloudRef.current) {
          hasHydratedOrdersFromCloudRef.current = true;
          setHasHydratedOrdersFromCloud(true);
        }
        if (cloudOrders !== null) {
          const nowMonthId = getCurrentMonthIdVN();
          const { keptOrders, removedCount } = pruneReturnedOrdersFromPreviousMonths(
            cloudOrders,
            nowMonthId
          );
          const sortedKept = sortOrdersNewestFirst(keptOrders);
          if (!isTrackingEditModeRef.current && !hasPendingOrderWrites()) {
            ordersRef.current = sortedKept;
            setOrders(sortedKept);
            saveCachedOrders(sortedKept);
          }
          if (removedCount > 0 && permissions.isAdmin) {
            const sig = `${nowMonthId}:${cloudOrders.length}:${removedCount}`;
            if (lastPrunedCloudOrdersSigRef.current !== sig) {
              lastPrunedCloudOrdersSigRef.current = sig;
              const pruneSave = await saveOrdersToCloud(
                sortedKept,
                {
                  code: currentUser?.code,
                  name: currentUser?.name,
                },
                { mode: 'merge', pruneBeforeMonthId: nowMonthId }
              );
              if (!pruneSave.synced) {
                reportCloudConnectionError(
                  new Error(pruneSave.errorMessage || 'sync-failed'),
                  pruneSave.errorMessage || 'Không thể cập nhật dữ liệu đặt hàng lên đám mây.',
                  { forceToast: true }
                );
              } else {
                markCloudConnectionHealthy();
              }
            } else {
              markCloudConnectionHealthy();
            }
          } else {
            markCloudConnectionHealthy();
          }
          if (options?.notifyIfOffline) {
            showToast(
              'success',
              removedCount > 0 && permissions.isAdmin
                ? `Đã đồng bộ đơn đặt hàng & tự động dọn ${removedCount} đơn đã trả của tháng trước.`
                : 'Đã đồng bộ dữ liệu đặt hàng mới nhất từ đám mây.'
            );
          }
        } else if (permissions.isAdmin && ordersRef.current.length > 0) {
          const nowMonthId = getCurrentMonthIdVN();
          const { keptOrders } = pruneReturnedOrdersFromPreviousMonths(
            ordersRef.current,
            nowMonthId
          );
          const seedRes = await saveOrdersToCloud(
            keptOrders,
            {
              code: currentUser?.code,
              name: currentUser?.name,
            },
            { mode: 'merge', pruneBeforeMonthId: nowMonthId }
          );
          if (!seedRes.synced) {
            reportCloudConnectionError(
              new Error(seedRes.errorMessage || 'seed-failed'),
              seedRes.errorMessage || 'Không thể tải lên dữ liệu đặt hàng lên đám mây.',
              { forceToast: true }
            );
          } else {
            markCloudConnectionHealthy();
            if (options?.notifyIfOffline) {
              showToast('success', 'Đã sao lưu dữ liệu đơn đặt hàng lên đám mây.');
            }
          }
        } else {
          markCloudConnectionHealthy();
          if (options?.notifyIfOffline) {
            showToast('success', 'Đã cập nhật dữ liệu đơn đặt hàng mới nhất.');
          }
        }
      } catch (err) {
        const msg = reportCloudConnectionError(
          err,
          'Không thể đồng bộ đơn đặt hàng từ đám mây.',
          { forceToast: Boolean(options?.notifyIfOffline) }
        );
        setOrdersError(msg);
      } finally {
        setIsLoadingOrders(false);
        setIsSyncingOrders(false);
      }
    },
    [permissions.isAdmin, currentUser?.code, currentUser?.name, showToast]
  );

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
          const driveCounts = outcome.counts;
          const activeMonth = summaryMonthIdRef.current;
          let changed = false;
          let latestEnriched: HT23ReportData | null = null;
          setReportData((prev) => {
            const next = applyDriveKpiCountsToReport(prev, driveCounts);
            changed = next !== prev;
            latestEnriched = next;
            reportDataRef.current = next;
            return next;
          });
          if (latestEnriched) {
            saveCachedSummaryReportForMonth(activeMonth, latestEnriched);
          }

          if (
            changed &&
            latestEnriched &&
            permissions.isAdmin &&
            currentUser &&
            activeMonth === getCurrentMonthIdVN()
          ) {
            void saveSummaryReportMonthToCloud(activeMonth, latestEnriched, {
              code: currentUser.code,
              name: currentUser.name,
            });
          }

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
    [permissions.isAdmin, currentUser, showToast]
  );

  // Auto-scan Google Drive KPI folders (including TikTok Live) when opening Báo cáo tổng hợp
  useEffect(() => {
    if (!currentUser || activeModule !== 'summary') return;
    if (summaryMonthId !== getCurrentMonthIdVN()) return;
    const now = Date.now();
    if (now - lastSummaryDriveScanAtRef.current < 45_000) return;
    lastSummaryDriveScanAtRef.current = now;
    void syncDriveKpiCounts(reportDataRef.current.kpiChecklist, {
      forceRefresh: true,
    });
  }, [currentUser, activeModule, summaryMonthId, syncDriveKpiCounts]);

  const loadSummaryReport = useCallback(
    async (options?: { background?: boolean }) => {
      const isBackground = options?.background ?? true;
      const targetMonthId = summaryMonthIdRef.current;

      setIsSyncingReport(true);
      setReportError(null);

      try {
        const [cloudMonths, cloudReport] = await Promise.all([
          fetchSummaryMonthsIndexFromCloud(),
          fetchSummaryReportMonthFromCloud(targetMonthId),
        ]);

        if (cloudMonths && cloudMonths.length > 0) {
          setAvailableSummaryMonths((prev) =>
            Array.from(
              new Set([getCurrentMonthIdVN(), targetMonthId, ...prev, ...cloudMonths, ...listLocalSummaryMonths()])
            ).sort((a, b) => b.localeCompare(a))
          );
        }

        if (cloudReport && summaryMonthIdRef.current === targetMonthId) {
          const hydrated =
            targetMonthId === getCurrentMonthIdVN()
              ? applyDriveKpiCountsToReport(cloudReport, loadCachedDriveKpiCounts())
              : cloudReport;
          setReportData(hydrated);
          saveCachedSummaryReportForMonth(targetMonthId, hydrated);
          markCloudConnectionHealthy();

          if (targetMonthId === getCurrentMonthIdVN()) {
            void syncDriveKpiCounts(hydrated.kpiChecklist, {
              forceRefresh: !isBackground,
            });
          }
          if (!isBackground) {
            showToast(
              'success',
              `Đã đồng bộ Báo cáo tổng hợp ${formatMonthLabelVN(targetMonthId)} từ đám mây.`
            );
          }
        } else if (summaryMonthIdRef.current === targetMonthId) {
          const currentLocal = reportDataRef.current;
          if (
            permissions.isAdmin &&
            currentLocal &&
            currentLocal.monthId === targetMonthId
          ) {
            const seedRes = await saveSummaryReportMonthToCloud(targetMonthId, currentLocal, {
              code: currentUser?.code,
              name: currentUser?.name,
            });
            if (!seedRes.synced) {
              const errMsg = reportCloudConnectionError(
                new Error(seedRes.errorMessage || 'seed-failed'),
                seedRes.errorMessage ||
                  'Không thể đồng bộ Báo cáo tổng hợp lên đám mây lúc này.',
                { forceToast: !isBackground }
              );
              setReportError(errMsg);
            } else {
              markCloudConnectionHealthy();
              if (!isBackground) {
                showToast(
                  'success',
                  `Đã sao lưu Báo cáo tổng hợp ${formatMonthLabelVN(targetMonthId)} lên đám mây.`
                );
              }
            }
          } else {
            markCloudConnectionHealthy();
            if (!isBackground) {
              showToast(
                'success',
                `Đã cập nhật dữ liệu Báo cáo tổng hợp ${formatMonthLabelVN(targetMonthId)}.`
              );
            }
          }
        }
      } catch (err) {
        const msg = reportCloudConnectionError(
          err,
          'Không thể đồng bộ Báo cáo tổng hợp từ đám mây.',
          { forceToast: !isBackground }
        );
        setReportError(msg);
      } finally {
        setIsSyncingReport(false);
      }
    },
    [permissions.isAdmin, currentUser?.code, currentUser?.name, showToast, syncDriveKpiCounts]
  );

  const handleChangeSummaryMonth = useCallback((nextMonthId: string) => {
    if (!nextMonthId || !isAllowedReportMonthId(nextMonthId) || nextMonthId === summaryMonthIdRef.current) return;
    summaryMonthIdRef.current = nextMonthId;
    setSummaryMonthId(nextMonthId);
    setReportError(null);

    const cached = loadCachedSummaryReportForMonth(nextMonthId);
    const nextReport = cached
      ? cached
      : buildFreshMonthlyReport(
          nextMonthId,
          loadLatestCachedSummaryTemplate() || reportDataRef.current,
          ordersRef.current
        );
    const hydrated =
      nextMonthId === getCurrentMonthIdVN()
        ? applyDriveKpiCountsToReport(nextReport, loadCachedDriveKpiCounts())
        : nextReport;
    setReportData(hydrated);
    setAvailableSummaryMonths((prev) =>
      Array.from(new Set([getCurrentMonthIdVN(), nextMonthId, ...prev])).sort((a, b) =>
        b.localeCompare(a)
      )
    );
  }, []);

  const handleSaveSummaryReport = useCallback(
    async (updatedReport: HT23ReportData, successMessage: string) => {
      const targetMonthId = updatedReport.monthId || summaryMonthIdRef.current;
      const recalculated = recalculateSummaryReport(updatedReport, ordersRef.current);
      setReportData(recalculated);
      saveCachedSummaryReportForMonth(targetMonthId, recalculated);
      setAvailableSummaryMonths((prev) =>
        Array.from(new Set([getCurrentMonthIdVN(), targetMonthId, ...prev])).sort((a, b) =>
          b.localeCompare(a)
        )
      );

      setIsSavingReport(true);
      const res = await saveSummaryReportMonthToCloud(targetMonthId, recalculated, {
        code: currentUser?.code,
        name: currentUser?.name,
      });
      setIsSavingReport(false);

      if (res.synced) {
        markCloudConnectionHealthy();
        showToast('success', `${successMessage} (Đã đồng bộ đám mây)`);
        void publishActivityNotification({
          module: 'summary',
          actionText: `Vừa cập nhật Báo cáo tổng hợp ${formatMonthLabelVN(targetMonthId)}`,
          detail: successMessage,
          actor: currentUser,
        });
      } else {
        reportCloudConnectionError(
          new Error(res.errorMessage || 'sync-failed'),
          res.errorMessage ||
            `${successMessage} Nhưng không thể gửi lên đám mây. Kiểm tra kết nối mạng.`,
          { forceToast: true }
        );
      }
    },
    [currentUser?.code, currentUser?.name, showToast]
  );

  const handleParsedTotalData = useCallback(
    async (rows: CellPrimitive[][], fileName: string): Promise<string> => {
      if (!permissions.canImportSummaryReport) {
        throw new Error('Bạn không có quyền nhập Dữ liệu tổng.');
      }
      const initialResult = computeSummaryReportFromSalesRows(
        rows,
        reportDataRef.current,
        ordersRef.current,
        summaryMonthIdRef.current,
        fileName
      );
      const targetMonthId = initialResult.detectedMonthId;

      // If the uploaded file belongs to another month that already has saved targets/KPI, preserve that month's config
      let finalResult = initialResult;
      if (targetMonthId !== summaryMonthIdRef.current) {
        const cachedTargetMonth = loadCachedSummaryReportForMonth(targetMonthId);
        if (cachedTargetMonth) {
          finalResult = computeSummaryReportFromSalesRows(
            rows,
            cachedTargetMonth,
            ordersRef.current,
            targetMonthId,
            fileName
          );
        }
      }

      const finalReport =
        targetMonthId === getCurrentMonthIdVN()
          ? applyDriveKpiCountsToReport(finalResult.report, loadCachedDriveKpiCounts())
          : finalResult.report;

      summaryMonthIdRef.current = targetMonthId;
      setSummaryMonthId(targetMonthId);
      setReportData(finalReport);
      saveCachedSummaryReportForMonth(targetMonthId, finalReport);
      if (finalReport.totalDataColRCodes && finalReport.totalDataColRCodes.length > 0) {
        saveCachedTotalDataColRCodes({
          codes: finalReport.totalDataColRCodes,
          sourceFile: finalReport.totalDataColRSourceFile || fileName || null,
          updatedAt: finalReport.totalDataColRUpdatedAt || new Date().toISOString(),
        });
      }
      setAvailableSummaryMonths((prev) =>
        Array.from(new Set([getCurrentMonthIdVN(), targetMonthId, ...prev])).sort((a, b) =>
          b.localeCompare(a)
        )
      );

      const cloudRes = await saveSummaryReportMonthToCloud(targetMonthId, finalReport, {
        code: currentUser?.code,
        name: currentUser?.name,
      });

      if (!cloudRes.synced) {
        reportCloudConnectionError(
          new Error(cloudRes.errorMessage || 'sync-failed'),
          cloudRes.errorMessage || 'Chưa đồng bộ được Báo cáo tổng hợp lên đám mây.',
          { forceToast: true }
        );
      } else {
        markCloudConnectionHealthy();
        void publishActivityNotification({
          module: 'summary',
          actionText: `Vừa nhập Dữ liệu tổng ${formatMonthLabelVN(targetMonthId)}`,
          detail: `Thực đạt ${formatVND(finalResult.totalRevenue)} (${finalResult.matchedRows} dòng) · File: ${fileName}`,
          actor: currentUser,
        });
      }

      const excludedNote =
        finalResult.excludedRows > 0
          ? `, đã trừ ${finalResult.excludedRows} dòng V24K giữ C/LN/VONG/KIENG (${formatVND(finalResult.excludedRevenue)})`
          : '';
      const syncNote = cloudRes.synced
        ? ' · Đã đồng bộ đám mây'
        : ' · Chưa đồng bộ đám mây';

      return `Đã tính Báo cáo ${formatMonthLabelVN(targetMonthId)}: Thực đạt ${formatVND(finalResult.totalRevenue)} (${finalResult.matchedRows} dòng${excludedNote})${syncNote}.`;
    },
    [permissions.canImportSummaryReport, currentUser?.code, currentUser?.name, showToast]
  );

  const handleParsedTradeInData = useCallback(
    async (rows: CellPrimitive[][], fileName: string): Promise<string> => {
      if (!permissions.canImportSummaryReport) {
        throw new Error('Bạn không có quyền nhập Dữ liệu mua đổi.');
      }
      const initialResult = computeTradeInDeductionsFromRows(
        rows,
        reportDataRef.current,
        ordersRef.current,
        summaryMonthIdRef.current,
        fileName
      );
      const targetMonthId = initialResult.detectedMonthId;

      let finalResult = initialResult;
      if (targetMonthId !== summaryMonthIdRef.current) {
        const cachedTargetMonth = loadCachedSummaryReportForMonth(targetMonthId);
        if (cachedTargetMonth) {
          finalResult = computeTradeInDeductionsFromRows(
            rows,
            cachedTargetMonth,
            ordersRef.current,
            targetMonthId,
            fileName
          );
        }
      }

      const finalReport =
        targetMonthId === getCurrentMonthIdVN()
          ? applyDriveKpiCountsToReport(finalResult.report, loadCachedDriveKpiCounts())
          : finalResult.report;

      summaryMonthIdRef.current = targetMonthId;
      setSummaryMonthId(targetMonthId);
      setReportData(finalReport);
      saveCachedSummaryReportForMonth(targetMonthId, finalReport);
      setAvailableSummaryMonths((prev) =>
        Array.from(new Set([getCurrentMonthIdVN(), targetMonthId, ...prev])).sort((a, b) =>
          b.localeCompare(a)
        )
      );

      const cloudRes = await saveSummaryReportMonthToCloud(targetMonthId, finalReport, {
        code: currentUser?.code,
        name: currentUser?.name,
      });

      if (!cloudRes.synced) {
        reportCloudConnectionError(
          new Error(cloudRes.errorMessage || 'sync-failed'),
          cloudRes.errorMessage || 'Chưa đồng bộ được Báo cáo tổng hợp lên đám mây.',
          { forceToast: true }
        );
      } else {
        markCloudConnectionHealthy();
        void publishActivityNotification({
          module: 'summary',
          actionText: `Vừa nhập Dữ liệu mua đổi ${formatMonthLabelVN(targetMonthId)}`,
          detail: `Trừ ${formatVND(finalResult.totalDeduction)} → Còn ${formatVND(finalResult.netFinalTotal)} · File: ${fileName}`,
          actor: currentUser,
        });
      }

      const syncNote = cloudRes.synced
        ? ' · Đã đồng bộ đám mây'
        : ' · Chưa đồng bộ đám mây';
      return `Đã khấu trừ Mua đổi (100%) ${formatMonthLabelVN(targetMonthId)}: Trừ ${formatVND(finalResult.totalDeduction)} → Còn ${formatVND(finalResult.netFinalTotal)}${syncNote}.`;
    },
    [permissions.canImportSummaryReport, currentUser?.code, currentUser?.name, showToast]
  );

  const handleParsedTopItemsData = useCallback(
    async (rows: CellPrimitive[][], fileName: string): Promise<string> => {
      if (!permissions.canImportSummaryReport) {
        throw new Error('Bạn không có quyền nhập Dữ liệu bán chạy.');
      }
      const res = computeTopItemsFromSalesRows(rows, reportDataRef.current);
      const salesLabel = `Dữ liệu bán chạy (${fileName})`;
      const reconciledSlowMoving = reportDataRef.current.slowMovingReport
        ? reconcileSlowMovingWithSales(
            reportDataRef.current.slowMovingReport,
            res.skuCounts,
            res.groupCounts,
            salesLabel
          )
        : undefined;
      const updatedReport: HT23ReportData = {
        ...reportDataRef.current,
        topSkus3M: res.topSkus,
        topGroups3M: res.topGroups,
        sales3mSkuCounts: res.skuCounts,
        sales3mGroupCounts: res.groupCounts,
        sales3mSourceLabel: salesLabel,
        ...(reconciledSlowMoving ? { slowMovingReport: reconciledSlowMoving } : {}),
        lastSyncedAt: new Date().toISOString(),
      };
      setReportData(updatedReport);
      reportDataRef.current = updatedReport;
      saveCachedSummaryReportForMonth(summaryMonthIdRef.current, updatedReport);

      const cloudRes = await saveSummaryReportMonthToCloud(summaryMonthIdRef.current, updatedReport, {
        code: currentUser?.code,
        name: currentUser?.name,
      });

      if (!cloudRes.synced) {
        reportCloudConnectionError(
          new Error(cloudRes.errorMessage || 'sync-failed'),
          cloudRes.errorMessage || 'Chưa đồng bộ được Báo cáo tổng hợp lên đám mây.',
          { forceToast: true }
        );
      } else {
        markCloudConnectionHealthy();
        void publishActivityNotification({
          module: 'summary',
          actionText: `Vừa nhập Dữ liệu bán chạy 3 tháng`,
          detail: `${res.totalItemsCounted.toLocaleString('vi-VN')} mã hàng · ${res.topSkus.length} top mã · ${res.topGroups.length} top nhóm (loại 24K & 0K) · File: ${fileName}`,
          actor: currentUser,
        });
      }

      const syncNote = cloudRes.synced ? ' · Đã đồng bộ đám mây' : ' · Chưa đồng bộ đám mây';
      const excludedNote =
        res.excluded24k0kRows > 0
          ? ` (đã loại ${res.excluded24k0kRows.toLocaleString('vi-VN')} dòng 24K/0K)`
          : ' (không tính 24K & 0K)';
      return `Đã thống kê ${res.totalItemsCounted.toLocaleString('vi-VN')} mã hàng (${res.topSkus.length} top mã, ${res.topGroups.length} top nhóm)${excludedNote} từ "${fileName}"${syncNote}.`;
    },
    [permissions.canImportSummaryReport, currentUser?.code, currentUser?.name]
  );

  const handleParsedInventoryData = useCallback(
    async (rows: CellPrimitive[][], fileName: string): Promise<string> => {
      if (!permissions.canImportSummaryReport) {
        throw new Error('Bạn không có quyền nhập Dữ liệu tồn kho.');
      }
      const res = computeSlowMovingFromInventoryRows(rows, reportDataRef.current, fileName);
      const sm = res.slowMovingReport;
      const updatedReport: HT23ReportData = {
        ...reportDataRef.current,
        slowMovingReport: sm,
        lastSyncedAt: new Date().toISOString(),
      };
      setReportData(updatedReport);
      reportDataRef.current = updatedReport;
      saveCachedSummaryReportForMonth(summaryMonthIdRef.current, updatedReport);

      const cloudRes = await saveSummaryReportMonthToCloud(summaryMonthIdRef.current, updatedReport, {
        code: currentUser?.code,
        name: currentUser?.name,
      });

      if (!cloudRes.synced) {
        reportCloudConnectionError(
          new Error(cloudRes.errorMessage || 'sync-failed'),
          cloudRes.errorMessage || 'Chưa đồng bộ được phân tích Hàng tồn lên đám mây.',
          { forceToast: true }
        );
      } else {
        markCloudConnectionHealthy();
        void publishActivityNotification({
          module: 'summary',
          actionText: `Vừa nhập Dữ liệu tồn kho & Sản phẩm bán chậm`,
          detail: `${sm.totalStockItems.toLocaleString('vi-VN')} SP tồn · ${sm.deadStockSkus} mã bán = 0 · ${sm.slowStockSkus} mã bán chậm · File: ${fileName}`,
          actor: currentUser,
        });
      }

      const syncNote = cloudRes.synced ? ' · Đã đồng bộ đám mây' : ' · Chưa đồng bộ đám mây';
      return `Đã phân tích ${sm.totalStockItems.toLocaleString('vi-VN')} SP tồn (${sm.deadStockSkus} mã bán = 0, ${sm.slowStockSkus} mã bán chậm, ${sm.agedOver90Items} SP tồn > 90 ngày) từ "${fileName}"${syncNote}.`;
    },
    [permissions.canImportSummaryReport, currentUser?.code, currentUser?.name]
  );

  const handleExportPdfForMonth = useCallback(
    async (targetMonthId: string) => {
      if (!permissions.canExportSummaryPdf || isExportingPdf) return;
      setIsExportingPdf(true);
      try {
        let targetReport: HT23ReportData | null = null;
        if (targetMonthId === summaryMonthIdRef.current) {
          targetReport = reportDataRef.current;
        } else {
          try {
            targetReport = await fetchSummaryReportMonthFromCloud(targetMonthId);
          } catch {
            // Fall back to local cache
          }
          if (!targetReport) {
            targetReport = loadCachedSummaryReportForMonth(targetMonthId);
          }
          if (!targetReport) {
            targetReport = buildFreshMonthlyReport(
              targetMonthId,
              loadLatestCachedSummaryTemplate() || reportDataRef.current,
              ordersRef.current
            );
          }
        }

        const recalculatedTarget = recalculateSummaryReport(
          targetReport,
          ordersRef.current
        );

        const currentBonusMonthId = getCurrentBonusMonthIdVN();
        let latestBonus: LiveBonusData;
        if (targetMonthId === currentBonusMonthId) {
          latestBonus = bonusData;
          if (!latestBonus.lastSyncedAt && !latestBonus.sheetSyncPaused) {
            try {
              const customUrl = sanitizeBonusGoogleSheetUrl(latestBonus.googleSheetUrl);
              const freshBonus = await fetchAllBonusSheetsForMonth(currentBonusMonthId, {
                googleSheetUrl: customUrl,
              });
              const preservedKpi =
                loadCachedBonusKpiForMonth(currentBonusMonthId) ||
                (bonusDataRef.current.kpiRows.length > 0
                  ? {
                      kpiStaffNames: bonusDataRef.current.kpiStaffNames,
                      kpiRows: bonusDataRef.current.kpiRows,
                    }
                  : {
                      kpiStaffNames: freshBonus.kpiStaffNames,
                      kpiRows: freshBonus.kpiRows,
                    });
              const mergedFresh: LiveBonusData = {
                ...freshBonus,
                monthId: currentBonusMonthId,
                googleSheetUrl: customUrl,
                sheetSyncPaused: false,
                kpiStaffNames: preservedKpi.kpiStaffNames,
                kpiRows: preservedKpi.kpiRows,
              };
              latestBonus = mergedFresh;
              setBonusData(mergedFresh);
              saveCachedBonusData(mergedFresh);
              saveCachedBonusReportForMonth(currentBonusMonthId, mergedFresh);
              hasBonusCacheRef.current = true;
            } catch {
              // Fall back cleanly to currently loaded bonus data if offline
            }
          }
        } else {
          let archivedForPdf: LiveBonusData | null = null;
          let archivedKpiForPdf = loadCachedBonusKpiForMonth(targetMonthId);
          try {
            const [cloudArchived, cloudKpi] = await Promise.all([
              fetchBonusReportMonthFromCloud(targetMonthId),
              fetchBonusKpiMonthFromCloud(targetMonthId),
            ]);
            archivedForPdf = cloudArchived;
            if (cloudKpi) {
              archivedKpiForPdf = cloudKpi;
              saveCachedBonusKpiForMonth(targetMonthId, cloudKpi);
            }
          } catch {
            // Fall back to local archive
          }
          if (!archivedForPdf) {
            archivedForPdf = loadCachedBonusReportForMonth(targetMonthId);
          }
          const baseArchived = archivedForPdf || buildEmptyArchivedBonusReport(targetMonthId);
          latestBonus = archivedKpiForPdf
            ? {
                ...baseArchived,
                kpiStaffNames: archivedKpiForPdf.kpiStaffNames,
                kpiRows: archivedKpiForPdf.kpiRows,
              }
            : baseArchived;
        }

        const { exportCombinedReportPdf } = await import('./services/pdfExport');
        await exportCombinedReportPdf({
          reportData: recalculatedTarget,
          bonusData: latestBonus,
          orders: ordersRef.current,
          exportedBy: currentUser?.name,
          monthId: targetMonthId,
          bonusMonthOverride: targetMonthId,
        });
        setPdfExportModalOpen(false);
        showToast(
          'success',
          `Đã xuất file PDF Báo cáo tổng hợp ${formatMonthLabelVN(targetMonthId)} & Báo cáo thưởng thành công.`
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
    },
    [
      permissions.canExportSummaryPdf,
      isExportingPdf,
      bonusData,
      currentUser?.name,
      showToast,
    ]
  );

  const autoScanKpiTiktokDrive = useCallback(async (sourceBonus?: LiveBonusData) => {
    if (isAutoScanningTiktokDriveRef.current) return;
    const targetBonus = sourceBonus || bonusDataRef.current;
    if (!targetBonus || !Array.isArray(targetBonus.kpiRows) || targetBonus.kpiRows.length === 0) {
      return;
    }

    isAutoScanningTiktokDriveRef.current = true;
    try {
      const res = await runAutomatedTiktokDriveScan(
        targetBonus.kpiRows,
        targetBonus.kpiTiktokSheetName
      );
      if (res.scanned && res.records) {
        const currentMonthId = getCurrentBonusMonthIdVN();
        setBonusData((prev) => {
          const next: LiveBonusData = {
            ...prev,
            monthId: currentMonthId,
            kpiTiktok: res.records || prev.kpiTiktok,
            kpiTiktokSheetName: res.sheetName || prev.kpiTiktokSheetName,
            lastSyncedAt: new Date().toISOString(),
          };
          bonusDataRef.current = next;
          saveCachedBonusData(next);
          if (currentUserRef.current) {
            void saveBonusReportMonthToCloud(currentMonthId, next, {
              code: currentUserRef.current.code,
              name: currentUserRef.current.name,
            });
          }
          return next;
        });
      }
    } finally {
      isAutoScanningTiktokDriveRef.current = false;
    }
  }, []);

  const getSnapshotForBonusMonth = useCallback((targetMonthId: string): LiveBonusData => {
    const currentCalMonthId = getCurrentBonusMonthIdVN();
    if (targetMonthId === currentCalMonthId && bonusDataRef.current.monthId === targetMonthId) {
      return bonusDataRef.current;
    }
    if (
      targetMonthId === bonusMonthIdRef.current &&
      displayedBonusDataRef.current.monthId === targetMonthId
    ) {
      return displayedBonusDataRef.current;
    }
    return loadCachedBonusReportForMonth(targetMonthId) || buildEmptyArchivedBonusReport(targetMonthId);
  }, []);

  const applyBonusDataForMonth = useCallback(
    (
      targetMonthId: string,
      nextData: LiveBonusData,
      options?: { syncToCloud?: boolean; forceCloud?: boolean }
    ) => {
      const stamped: LiveBonusData = { ...nextData, monthId: targetMonthId };
      const currentCalMonthId = getCurrentBonusMonthIdVN();
      saveCachedBonusReportForMonth(targetMonthId, stamped);

      if (targetMonthId === currentCalMonthId) {
        bonusDataRef.current = stamped;
        setBonusData(stamped);
        saveCachedBonusData(stamped);
      }
      if (targetMonthId === bonusMonthIdRef.current) {
        displayedBonusDataRef.current = stamped;
        if (targetMonthId !== currentCalMonthId) {
          setArchivedBonusData(stamped);
        }
      }

      hasBonusCacheRef.current = true;
      setAvailableBonusMonths((prev) =>
        Array.from(new Set([currentCalMonthId, targetMonthId, ...prev, ...listLocalBonusMonths()])).sort(
          (a, b) => b.localeCompare(a)
        )
      );

      if (options?.syncToCloud && currentUserRef.current) {
        void saveBonusReportMonthToCloud(
          targetMonthId,
          stamped,
          {
            code: currentUserRef.current.code,
            name: currentUserRef.current.name,
          },
          { force: options.forceCloud }
        );
      }
    },
    []
  );

  const loadBonusData = useCallback(
    async (options?: {
      background?: boolean;
      targetMonthId?: string;
      forceRefresh?: boolean;
      overrideSheetUrl?: string;
      ignorePauseCheck?: boolean;
    }) => {
      const isBackground = options?.background ?? true;
      const targetMonthId =
        options?.targetMonthId || bonusMonthIdRef.current || getCurrentBonusMonthIdVN();
      const existing = getSnapshotForBonusMonth(targetMonthId);

      if (!options?.ignorePauseCheck && existing.sheetSyncPaused) {
        if (!isBackground) {
          showToast(
            'error',
            `Báo cáo thưởng ${formatMonthLabelVN(targetMonthId)} đang ngưng đồng bộ Google Sheet. Bấm "Đồng bộ lại" để tiếp tục.`
          );
        }
        return false;
      }

      if (isBackground && isBonusSyncInFlightRef.current) {
        return false;
      }

      const resolvedSheetUrl =
        options?.overrideSheetUrl !== undefined
          ? sanitizeBonusGoogleSheetUrl(options.overrideSheetUrl)
          : sanitizeBonusGoogleSheetUrl(existing.googleSheetUrl);

      const reqId = ++bonusSyncReqIdRef.current;
      isBonusSyncInFlightRef.current = true;
      if (!isBackground) {
        setIsSyncingBonus(true);
        setBonusError(null);
      }

      try {
        const [freshBonus, cloudKpi] = await Promise.all([
          fetchAllBonusSheetsForMonth(targetMonthId, {
            googleSheetUrl: resolvedSheetUrl,
            forceRefresh: options?.forceRefresh || !isBackground,
          }),
          fetchBonusKpiMonthFromCloud(targetMonthId).catch(() => null),
        ]);

        if (bonusSyncReqIdRef.current !== reqId) return false;
        const latestBeforeApply = getSnapshotForBonusMonth(targetMonthId);
        if (!options?.ignorePauseCheck && latestBeforeApply.sheetSyncPaused) return false;

        if (cloudKpi) {
          hasHydratedBonusKpiFromCloudRef.current = true;
          saveCachedBonusKpiForMonth(targetMonthId, cloudKpi);
        }
        const preservedKpi =
          cloudKpi ||
          loadCachedBonusKpiForMonth(targetMonthId) ||
          (latestBeforeApply.kpiRows.length > 0
            ? {
                kpiStaffNames: latestBeforeApply.kpiStaffNames,
                kpiRows: latestBeforeApply.kpiRows,
              }
            : {
                kpiStaffNames: freshBonus.kpiStaffNames,
                kpiRows: freshBonus.kpiRows,
              });
        const mergedBonus: LiveBonusData = {
          ...freshBonus,
          monthId: targetMonthId,
          googleSheetUrl: resolvedSheetUrl,
          sheetSyncPaused: false,
          sheetSyncPausedAtIso: undefined,
          sheetSyncPausedBy: undefined,
          kpiStaffNames: preservedKpi.kpiStaffNames,
          kpiRows: preservedKpi.kpiRows,
        };

        lastSyncedBonusSheetUrlRef.current = resolvedSheetUrl;
        setBonusError(null);
        applyBonusDataForMonth(targetMonthId, mergedBonus, { syncToCloud: true });

        // Automatically run daily TikTok Drive scan on current month if not yet scanned today
        if (
          targetMonthId === getCurrentBonusMonthIdVN() &&
          !resolvedSheetUrl &&
          shouldRunDailyTiktokDriveScan(getTodayVN())
        ) {
          void autoScanKpiTiktokDrive(mergedBonus);
        }
        return true;
      } catch (err) {
        if (bonusSyncReqIdRef.current !== reqId) return false;
        const msg =
          err instanceof Error
            ? err.message
            : 'Không thể đồng bộ Báo cáo thưởng từ Google Sheets.';
        if (!isBackground || !hasBonusCacheRef.current) {
          setBonusError(msg);
        }
        if (!isBackground) {
          showToast('error', msg);
        }
        return false;
      } finally {
        if (bonusSyncReqIdRef.current === reqId) {
          isBonusSyncInFlightRef.current = false;
          if (!isBackground) {
            setIsSyncingBonus(false);
          }
        }
      }
    },
    [autoScanKpiTiktokDrive, applyBonusDataForMonth, getSnapshotForBonusMonth, showToast]
  );

  const handleUpdateBonusData = useCallback(
    (updater: (prev: LiveBonusData) => LiveBonusData) => {
      const targetMonthId = bonusMonthIdRef.current || getCurrentBonusMonthIdVN();
      const currentCalMonthId = getCurrentBonusMonthIdVN();
      const currentBase = getSnapshotForBonusMonth(targetMonthId);
      const updated = updater(currentBase);
      const next: LiveBonusData = { ...updated, monthId: targetMonthId };
      applyBonusDataForMonth(targetMonthId, next, { syncToCloud: true });
      if (targetMonthId === currentCalMonthId) {
        bonusDataRef.current = next;
      }
    },
    [applyBonusDataForMonth, getSnapshotForBonusMonth]
  );

  const handleToggleBonusMonthSync = useCallback(
    async (targetMonthId: string) => {
      if (!isAllowedBonusMonthId(targetMonthId) || isSavingBonusSheetConfig) return;
      const current = getSnapshotForBonusMonth(targetMonthId);
      const nextPaused = !Boolean(current.sheetSyncPaused);
      const actor = currentUserRef.current
        ? { code: currentUserRef.current.code, name: currentUserRef.current.name }
        : { code: 'HT23', name: 'Nhân viên' };

      setIsSavingBonusSheetConfig(true);
      try {
        if (nextPaused) {
          ++bonusSyncReqIdRef.current;
          isBonusSyncInFlightRef.current = false;
          setIsSyncingBonus(false);
          setBonusError(null);
        }

        const nextData: LiveBonusData = {
          ...current,
          monthId: targetMonthId,
          sheetSyncPaused: nextPaused,
          sheetSyncPausedAtIso: nextPaused ? new Date().toISOString() : undefined,
          sheetSyncPausedBy: nextPaused ? actor.name || actor.code : undefined,
        };

        prevBonusCloudPausedRef.current = nextPaused;
        if (!nextPaused) {
          lastSyncedBonusSheetUrlRef.current = sanitizeBonusGoogleSheetUrl(nextData.googleSheetUrl);
        }

        applyBonusDataForMonth(targetMonthId, nextData, { syncToCloud: false });
        const saveRes = await saveBonusReportMonthToCloud(targetMonthId, nextData, actor, {
          force: true,
        });
        if (!saveRes.synced && saveRes.errorMessage) {
          showToast('error', saveRes.errorMessage);
        }

        if (nextPaused) {
          showToast(
            'success',
            `Đã ngưng đồng bộ Google Sheet cho ${formatMonthLabelVN(targetMonthId)}. Dữ liệu tháng này được giữ nguyên.`
          );
        } else {
          showToast(
            'success',
            `Đã bật lại đồng bộ Google Sheet cho ${formatMonthLabelVN(targetMonthId)}.`
          );
          await loadBonusData({
            background: false,
            targetMonthId,
            forceRefresh: true,
            overrideSheetUrl: sanitizeBonusGoogleSheetUrl(nextData.googleSheetUrl),
            ignorePauseCheck: true,
          });
        }
      } finally {
        setIsSavingBonusSheetConfig(false);
      }
    },
    [
      isSavingBonusSheetConfig,
      getSnapshotForBonusMonth,
      applyBonusDataForMonth,
      loadBonusData,
      showToast,
    ]
  );

  const handleSaveBonusMonthSheetUrl = useCallback(
    async (targetMonthId: string, rawUrl: string) => {
      if (!isAllowedBonusMonthId(targetMonthId) || isSavingBonusSheetConfig) {
        return { synced: false, errorMessage: 'Mã tháng không hợp lệ.' };
      }
      const trimmed = (rawUrl || '').trim();
      const sanitized = trimmed ? sanitizeBonusGoogleSheetUrl(trimmed) : '';
      if (trimmed && !sanitized) {
        const errorMessage =
          'Link Google Sheet không hợp lệ. Vui lòng dán link dạng https://docs.google.com/spreadsheets/d/...';
        showToast('error', errorMessage);
        return { synced: false, errorMessage };
      }

      const current = getSnapshotForBonusMonth(targetMonthId);
      const actor = currentUserRef.current
        ? { code: currentUserRef.current.code, name: currentUserRef.current.name }
        : { code: 'HT23', name: 'Nhân viên' };

      setIsSavingBonusSheetConfig(true);
      try {
        const nextData: LiveBonusData = {
          ...current,
          monthId: targetMonthId,
          googleSheetUrl: sanitized,
        };

        lastSyncedBonusSheetUrlRef.current = sanitized;
        applyBonusDataForMonth(targetMonthId, nextData, { syncToCloud: false });
        const saveRes = await saveBonusReportMonthToCloud(targetMonthId, nextData, actor, {
          force: true,
        });

        if (!saveRes.synced && saveRes.errorMessage) {
          showToast('error', saveRes.errorMessage);
        }

        if (nextData.sheetSyncPaused) {
          showToast(
            'success',
            sanitized
              ? `Đã lưu link Google Sheet cho ${formatMonthLabelVN(targetMonthId)} (đang ngưng đồng bộ — bật đồng bộ để tải dữ liệu mới).`
              : `Đã chuyển ${formatMonthLabelVN(targetMonthId)} về Google Sheet mặc định.`
          );
        } else {
          const syncedNow = await loadBonusData({
            background: false,
            targetMonthId,
            forceRefresh: true,
            overrideSheetUrl: sanitized,
            ignorePauseCheck: true,
          });
          if (syncedNow) {
            showToast(
              'success',
              sanitized
                ? `Đã lưu link Google Sheet và đồng bộ dữ liệu cho ${formatMonthLabelVN(targetMonthId)}.`
                : `Đã chuyển ${formatMonthLabelVN(targetMonthId)} về Google Sheet mặc định và đồng bộ lại.`
            );
          }
        }

        return { synced: true };
      } finally {
        setIsSavingBonusSheetConfig(false);
      }
    },
    [
      isSavingBonusSheetConfig,
      getSnapshotForBonusMonth,
      applyBonusDataForMonth,
      loadBonusData,
      showToast,
    ]
  );

  const handleChangeBonusMonth = useCallback(
    async (nextMonthId: string) => {
      if (!nextMonthId || !isAllowedBonusMonthId(nextMonthId) || nextMonthId === bonusMonthIdRef.current)
        return;
      const currentMonthId = getCurrentBonusMonthIdVN();
      ++bonusSyncReqIdRef.current;
      isBonusSyncInFlightRef.current = false;
      setIsSyncingBonus(false);

      bonusMonthIdRef.current = nextMonthId;
      setBonusMonthId(nextMonthId);
      setBonusError(null);
      setAvailableBonusMonths((prev) =>
        Array.from(new Set([currentMonthId, nextMonthId, ...prev])).sort((a, b) =>
          b.localeCompare(a)
        )
      );

      if (nextMonthId === currentMonthId) {
        setArchivedBonusData(null);
        setIsLoadingBonusMonth(false);
        return;
      }

      const localMonth = loadCachedBonusReportForMonth(nextMonthId);
      const localKpi = loadCachedBonusKpiForMonth(nextMonthId);
      const initialBase = localMonth || buildEmptyArchivedBonusReport(nextMonthId);
      setArchivedBonusData(
        localKpi
          ? {
              ...initialBase,
              kpiStaffNames: localKpi.kpiStaffNames,
              kpiRows: localKpi.kpiRows,
            }
          : initialBase
      );
      setIsLoadingBonusMonth(true);
    },
    []
  );

  const handleSaveBonusGoogleSheetUrl = useCallback(
    async (nextUrl: string) => {
      if (!permissions.isAdmin) {
        return {
          synced: false,
          errorMessage: 'Chỉ quản trị viên mới được cập nhật link Google Sheet.',
        };
      }
      const res = await saveBonusGoogleSheetUrlToCloud(
        nextUrl,
        currentUser ? { code: currentUser.code, name: currentUser.name } : undefined
      );
      if (res.url || nextUrl.trim() === '') {
        setBonusGoogleSheetUrl(res.url);
      }
      if (res.synced) {
        showToast(
          'success',
          res.url
            ? 'Đã lưu link Google Sheet liên kết cho Báo cáo thưởng.'
            : 'Đã gỡ link Google Sheet liên kết.'
        );
      } else if (res.errorMessage) {
        showToast('error', res.errorMessage);
      }
      return res;
    },
    [permissions.isAdmin, currentUser, showToast]
  );

  // Subscribe to cloud Bonus Report archive index & Google Sheet URL when viewing Bonus or Google Sheet module
  useEffect(() => {
    if (!currentUser || (activeModule !== 'bonus' && activeModule !== 'google_sheet')) return;
    let cancelled = false;
    const actor = { code: currentUser.code, name: currentUser.name };

    const unsubscribe = subscribeBonusMonthsIndex(
      (cloudMonths) => {
        if (cancelled) return;
        const currentMonthId = getCurrentBonusMonthIdVN();
        setAvailableBonusMonths((prev) =>
          Array.from(
            new Set([
              currentMonthId,
              bonusMonthIdRef.current,
              ...prev,
              ...cloudMonths,
              ...listLocalBonusMonths(),
            ])
          ).sort((a, b) => b.localeCompare(a))
        );
      },
      undefined,
      (cloudSheetUrl) => {
        if (!cancelled) {
          setBonusGoogleSheetUrl(cloudSheetUrl);
        }
      }
    );

    // If an offline month rollover occurred before app opened, archive the previous month to cloud if missing
    const pendingOld = pendingOfflineBonusArchiveRef.current;
    if (pendingOld && pendingOld.monthId) {
      pendingOfflineBonusArchiveRef.current = null;
      const oldMonthId = pendingOld.monthId;
      void fetchBonusReportMonthFromCloud(oldMonthId).then((existingCloud) => {
        if (!existingCloud && !cancelled) {
          void saveBonusReportMonthToCloud(oldMonthId, pendingOld, actor, { force: true });
        }
      });
    }

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [currentUser, activeModule]);

  // Real-time Firestore sync for the selected Bonus Report month (syncs per-month Sheet URL & pause/resume state across devices)
  useEffect(() => {
    if (!currentUser || activeModule !== 'bonus') return;
    let cancelled = false;
    const targetMonthId = bonusMonthId;
    hasReceivedBonusCloudMonthRef.current = false;
    prevBonusCloudPausedRef.current = null;
    lastSyncedBonusSheetUrlRef.current = '';

    const unsubscribeMonth = subscribeBonusReportMonth(
      targetMonthId,
      (cloudMonth) => {
        if (cancelled) return;
        setIsLoadingBonusMonth(false);
        const isFirst = !hasReceivedBonusCloudMonthRef.current;
        hasReceivedBonusCloudMonthRef.current = true;

        const cloudPaused = Boolean(cloudMonth?.sheetSyncPaused);
        const cloudUrl = sanitizeBonusGoogleSheetUrl(cloudMonth?.googleSheetUrl);
        const wasPaused = prevBonusCloudPausedRef.current;
        prevBonusCloudPausedRef.current = cloudPaused;

        if (cloudMonth) {
          const localKpi = loadCachedBonusKpiForMonth(targetMonthId);
          const mergedCloud: LiveBonusData =
            localKpi && localKpi.kpiRows.length > 0
              ? {
                  ...cloudMonth,
                  kpiStaffNames: localKpi.kpiStaffNames,
                  kpiRows: localKpi.kpiRows,
                }
              : cloudMonth;
          applyBonusDataForMonth(targetMonthId, mergedCloud, { syncToCloud: false });
        }

        if (cloudPaused) {
          ++bonusSyncReqIdRef.current;
          isBonusSyncInFlightRef.current = false;
          setIsSyncingBonus(false);
          setBonusError(null);
          return;
        }

        if (isFirst) {
          lastSyncedBonusSheetUrlRef.current = cloudUrl;
          void loadBonusData({
            background: true,
            targetMonthId,
            overrideSheetUrl: cloudUrl,
            ignorePauseCheck: true,
          });
          return;
        }

        const resumedFromRemote = wasPaused === true;
        const urlChangedFromRemote = cloudUrl !== lastSyncedBonusSheetUrlRef.current;
        if (resumedFromRemote || urlChangedFromRemote) {
          lastSyncedBonusSheetUrlRef.current = cloudUrl;
          void loadBonusData({
            background: true,
            targetMonthId,
            forceRefresh: true,
            overrideSheetUrl: cloudUrl,
            ignorePauseCheck: true,
          });
        }
      },
      () => {
        if (cancelled) return;
        setIsLoadingBonusMonth(false);
        if (!hasReceivedBonusCloudMonthRef.current) {
          hasReceivedBonusCloudMonthRef.current = true;
          const fallback = getSnapshotForBonusMonth(targetMonthId);
          if (!fallback.sheetSyncPaused) {
            void loadBonusData({
              background: true,
              targetMonthId,
              overrideSheetUrl: sanitizeBonusGoogleSheetUrl(fallback.googleSheetUrl),
            });
          }
        }
      }
    );

    return () => {
      cancelled = true;
      unsubscribeMonth();
    };
  }, [
    currentUser,
    activeModule,
    bonusMonthId,
    cloudReconnectEpoch,
    applyBonusDataForMonth,
    getSnapshotForBonusMonth,
    loadBonusData,
  ]);

  // Real-time cloud Firestore sync for BC KPI when viewing Bonus, Summary, or Home module
  useEffect(() => {
    if (
      !currentUser ||
      (activeModule !== 'bonus' && activeModule !== 'summary' && activeModule !== 'home')
    ) {
      return;
    }
    let cancelled = false;
    const actor = { code: currentUser.code, name: currentUser.name };
    const targetMonthId = activeModule === 'bonus' ? bonusMonthId : liveCalendarMonthId;

    const applyKpiToMonthState = (kpiPayload: {
      kpiStaffNames: string[];
      kpiRows: LiveBonusData['kpiRows'];
    }) => {
      const currentCalMonthId = getCurrentBonusMonthIdVN();
      const mergeInto = (prev: LiveBonusData): LiveBonusData => {
        const sameStaff =
          JSON.stringify(prev.kpiStaffNames) === JSON.stringify(kpiPayload.kpiStaffNames);
        const sameRows = JSON.stringify(prev.kpiRows) === JSON.stringify(kpiPayload.kpiRows);
        if (sameStaff && sameRows) return prev;
        return {
          ...prev,
          monthId: targetMonthId,
          kpiStaffNames: kpiPayload.kpiStaffNames,
          kpiRows: kpiPayload.kpiRows,
        };
      };

      if (targetMonthId === currentCalMonthId) {
        setBonusData((prev) => {
          const next = mergeInto(prev);
          if (next === prev) return prev;
          bonusDataRef.current = next;
          saveCachedBonusData(next);
          saveCachedBonusReportForMonth(targetMonthId, next);
          return next;
        });
      } else if (targetMonthId === bonusMonthIdRef.current) {
        setArchivedBonusData((prev) => {
          const base = prev || getSnapshotForBonusMonth(targetMonthId);
          const next = mergeInto(base);
          if (next === base && prev) return prev;
          displayedBonusDataRef.current = next;
          saveCachedBonusReportForMonth(targetMonthId, next);
          return next;
        });
      }
    };

    const unsubscribeKpi = subscribeBonusKpiMonth(
      targetMonthId,
      (cloudKpi) => {
        if (cancelled) return;
        markCloudConnectionHealthy();

        if (cloudKpi) {
          hasHydratedBonusKpiFromCloudRef.current = true;
          saveCachedBonusKpiForMonth(targetMonthId, cloudKpi);
          applyKpiToMonthState(cloudKpi);
          return;
        }

        if (activeModule === 'bonus' && !seededKpiMonthsRef.current.has(targetMonthId)) {
          hasHydratedBonusKpiFromCloudRef.current = true;
          seededKpiMonthsRef.current.add(targetMonthId);
          const localCachedKpi = loadCachedBonusKpiForMonth(targetMonthId);
          const existingMonthSnap = getSnapshotForBonusMonth(targetMonthId);
          const existingLiveKpi =
            existingMonthSnap.kpiRows.length > 0
              ? {
                  kpiStaffNames: existingMonthSnap.kpiStaffNames,
                  kpiRows: existingMonthSnap.kpiRows,
                }
              : null;
          const seedPayload =
            localCachedKpi || existingLiveKpi || buildDefaultCloudKpiData();
          saveCachedBonusKpiForMonth(targetMonthId, seedPayload);
          applyKpiToMonthState(seedPayload);
          void saveBonusKpiMonthToCloud(targetMonthId, seedPayload, actor);
        }
      },
      (err) => {
        if (!cancelled) {
          notifyCloudListenerError(err, 'Không thể đồng bộ BC KPI từ đám mây.');
        }
      }
    );

    return () => {
      cancelled = true;
      unsubscribeKpi();
    };
  }, [
    currentUser,
    activeModule,
    bonusMonthId,
    liveCalendarMonthId,
    cloudReconnectEpoch,
    notifyCloudListenerError,
    getSnapshotForBonusMonth,
  ]);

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

  // Subscribe to real-time Firestore updates for the active schedule month (automatic for all accounts)
  useEffect(() => {
    if (!currentUser || !isCloudReady) return;
    let cancelled = false;
    const targetYear = scheduleYear;
    const targetMonth = scheduleMonth;

    const unsubscribe = subscribeWorkScheduleMonth(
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
        markCloudConnectionHealthy();
        if (cloudData) {
          const mergedStore = mergeStaffIntoWorkSchedule(
            cloudData.store,
            dynamicScheduleStaffMembersRef.current
          );
          if (cloudData.isLocked || !scheduleEditSnapshotRef.current) {
            scheduleEditSnapshotRef.current = {
              staff: mergedStore.staff.map((m) => ({ ...m })),
              shifts: { ...mergedStore.shifts },
              registrations: { ...mergedStore.registrations },
            };
          }
          setScheduleStore(mergedStore);
          saveWorkScheduleStore(mergedStore, targetYear, targetMonth);
          setIsScheduleLocked(cloudData.isLocked);
          saveScheduleLockedForMonth(targetYear, targetMonth, cloudData.isLocked);
        }
      },
      (err) => {
        if (!cancelled) {
          notifyCloudListenerError(
            err,
            'Không thể kết nối đồng bộ Lịch phân ca với đám mây.'
          );
        }
      }
    );

    const boundary = getAdjacentMonthBoundaryInfo(targetYear, targetMonth);
    setAdjacentScheduleStores({
      prev:
        boundary.prevDayKeys.length > 0
          ? loadWorkScheduleStore(boundary.prev.year, boundary.prev.month)
          : null,
      next:
        boundary.nextDayKeys.length > 0
          ? loadWorkScheduleStore(boundary.next.year, boundary.next.month)
          : null,
    });

    const unsubPrev =
      boundary.prevDayKeys.length > 0
        ? subscribeWorkScheduleMonth(
            boundary.prev.year,
            boundary.prev.month,
            (cloudData) => {
              if (
                cancelled ||
                scheduleMonthRef.current.year !== targetYear ||
                scheduleMonthRef.current.month !== targetMonth
              ) {
                return;
              }
              if (cloudData) {
                saveWorkScheduleStore(cloudData.store, boundary.prev.year, boundary.prev.month);
                setAdjacentScheduleStores((prev) => ({ ...prev, prev: cloudData.store }));
              }
            }
          )
        : null;

    const unsubNext =
      boundary.nextDayKeys.length > 0
        ? subscribeWorkScheduleMonth(
            boundary.next.year,
            boundary.next.month,
            (cloudData) => {
              if (
                cancelled ||
                scheduleMonthRef.current.year !== targetYear ||
                scheduleMonthRef.current.month !== targetMonth
              ) {
                return;
              }
              if (cloudData) {
                saveWorkScheduleStore(cloudData.store, boundary.next.year, boundary.next.month);
                setAdjacentScheduleStores((prev) => ({ ...prev, next: cloudData.store }));
              }
            }
          )
        : null;

    return () => {
      cancelled = true;
      unsubscribe();
      unsubPrev?.();
      unsubNext?.();
    };
  }, [currentUser, isCloudReady, scheduleYear, scheduleMonth, cloudReconnectEpoch, notifyCloudListenerError]);

  // Subscribe to real-time Firestore updates for Orders & Customer Care (automatic for all accounts)
  useEffect(() => {
    if (!currentUser || !isCloudReady) return;
    let cancelled = false;
    let seededOrders = false;
    let seededCustomers = false;

    const unsubOrders = subscribeOrdersFromCloud(
      (cloudOrders) => {
        if (cancelled) return;
        setOrdersError(null);
        markCloudConnectionHealthy();
        if (!hasHydratedOrdersFromCloudRef.current) {
          hasHydratedOrdersFromCloudRef.current = true;
          setHasHydratedOrdersFromCloud(true);
        }
        const nowMonthId = getCurrentMonthIdVN();
        if (cloudOrders !== null) {
          const { keptOrders, removedCount } = pruneReturnedOrdersFromPreviousMonths(
            cloudOrders,
            nowMonthId
          );
          const sortedKept = sortOrdersNewestFirst(keptOrders);
          if (
            !isTrackingEditModeRef.current &&
            !hasPendingOrderWrites() &&
            !isSyncingOrdersRef.current
          ) {
            ordersRef.current = sortedKept;
            setOrders(sortedKept);
            saveCachedOrders(sortedKept);
          }
          if (removedCount > 0 && permissions.isAdmin) {
            const sig = `${nowMonthId}:${cloudOrders.length}:${removedCount}`;
            if (lastPrunedCloudOrdersSigRef.current !== sig) {
              lastPrunedCloudOrdersSigRef.current = sig;
              void saveOrdersToCloud(
                sortedKept,
                {
                  code: currentUser.code,
                  name: currentUser.name,
                },
                { mode: 'merge', pruneBeforeMonthId: nowMonthId }
              ).then((res) => {
                if (!res.synced && !cancelled) {
                  notifyCloudListenerError(
                    new Error(res.errorMessage || 'sync-failed'),
                    res.errorMessage || 'Không thể đồng bộ đơn đặt hàng lên đám mây.'
                  );
                }
              });
            }
          }
        } else if (permissions.isAdmin && !seededOrders && ordersRef.current.length > 0) {
          seededOrders = true;
          const { keptOrders } = pruneReturnedOrdersFromPreviousMonths(
            ordersRef.current,
            nowMonthId
          );
          void saveOrdersToCloud(
            keptOrders,
            {
              code: currentUser.code,
              name: currentUser.name,
            },
            { mode: 'merge', pruneBeforeMonthId: nowMonthId }
          ).then((res) => {
            if (!res.synced && !cancelled) {
              notifyCloudListenerError(
                new Error(res.errorMessage || 'seed-failed'),
                res.errorMessage || 'Không thể tải dữ liệu đặt hàng lên đám mây.'
              );
            }
          });
        }
      },
      (err) => {
        if (!cancelled) {
          notifyCloudListenerError(
            err,
            'Không thể kết nối đồng bộ Đơn đặt hàng với đám mây.'
          );
        }
      }
    );

    const unsubCustomers = subscribeBirthdayCustomersFromCloud(
      (cloudCustomers) => {
        if (cancelled) return;
        markCloudConnectionHealthy();
        if (cloudCustomers !== null) {
          setBirthdayCustomers(cloudCustomers);
          saveBirthdayCustomers(cloudCustomers);
        } else if (
          permissions.isAdmin &&
          !seededCustomers &&
          birthdayCustomersRef.current.length > 0
        ) {
          seededCustomers = true;
          void saveBirthdayCustomersToCloud(birthdayCustomersRef.current, {
            code: currentUser.code,
            name: currentUser.name,
          }).then((res) => {
            if (!res.synced && !cancelled) {
              notifyCloudListenerError(
                new Error(res.errorMessage || 'seed-failed'),
                res.errorMessage || 'Không thể tải danh sách khách hàng lên đám mây.'
              );
            }
          });
        }
      },
      (err) => {
        if (!cancelled) {
          notifyCloudListenerError(
            err,
            'Không thể kết nối đồng bộ Chăm sóc khách hàng với đám mây.'
          );
        }
      }
    );

    return () => {
      cancelled = true;
      unsubOrders();
      unsubCustomers();
    };
  }, [currentUser, isCloudReady, permissions.isAdmin, cloudReconnectEpoch, notifyCloudListenerError]);

  // Subscribe to real-time Firestore updates for active Summary Report month (automatic for all accounts)
  useEffect(() => {
    if (!currentUser || !isCloudReady) return;
    let cancelled = false;
    let seededReport = false;
    const targetMonthId = summaryMonthId;

    const unsubscribe = subscribeSummaryReportMonth(
      targetMonthId,
      (cloudReport) => {
        if (cancelled || summaryMonthIdRef.current !== targetMonthId) return;
        setReportError(null);
        markCloudConnectionHealthy();
        if (cloudReport) {
          const hydrated =
            targetMonthId === getCurrentMonthIdVN()
              ? applyDriveKpiCountsToReport(cloudReport, loadCachedDriveKpiCounts())
              : cloudReport;
          setReportData(hydrated);
          saveCachedSummaryReportForMonth(targetMonthId, hydrated);
          setAvailableSummaryMonths((prev) =>
            Array.from(new Set([getCurrentMonthIdVN(), targetMonthId, ...prev])).sort((a, b) =>
              b.localeCompare(a)
            )
          );
        } else if (
          permissions.isAdmin &&
          !seededReport &&
          reportDataRef.current &&
          reportDataRef.current.monthId === targetMonthId
        ) {
          seededReport = true;
          void saveSummaryReportMonthToCloud(targetMonthId, reportDataRef.current, {
            code: currentUser.code,
            name: currentUser.name,
          }).then((res) => {
            if (!res.synced && !cancelled) {
              notifyCloudListenerError(
                new Error(res.errorMessage || 'seed-failed'),
                res.errorMessage || 'Không thể đồng bộ Báo cáo tổng hợp lên đám mây.'
              );
            }
          });
        }
      },
      (cloudMonths) => {
        if (cancelled) return;
        setAvailableSummaryMonths((prev) =>
          Array.from(
            new Set([
              getCurrentMonthIdVN(),
              summaryMonthIdRef.current,
              ...prev,
              ...cloudMonths,
              ...listLocalSummaryMonths(),
            ])
          ).sort((a, b) => b.localeCompare(a))
        );
      },
      (err) => {
        if (!cancelled) {
          notifyCloudListenerError(
            err,
            'Không thể kết nối đồng bộ Báo cáo tổng hợp với đám mây.'
          );
        }
      }
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [currentUser, isCloudReady, permissions.isAdmin, summaryMonthId, cloudReconnectEpoch, notifyCloudListenerError]);

  // Guarded automatic cloud retention cleanup (runs at most once per month & on month rollover):
  // 1) Delete Summary Reports >= 2 months older than current month
  // 2) Delete Work Schedules >= 2 months older than current month
  // 3) Delete returned orders (traHang === true) whose "Trạng thái trả" date (ngayTra) is in previous months
  const runMonthlyCloudCleanup = useCallback(
    async (targetMonthId: string, options?: { force?: boolean }) => {
      if (!permissions.isAdmin || !currentUser) return;
      const runKey = `${currentUser.code}:${targetMonthId}`;
      const sentinelStorageKey = `${CLOUD_CLEANUP_SENTINEL_PREFIX}ht23_${currentUser.code}`;

      if (!options?.force) {
        if (cloudCleanupRanKeyRef.current === runKey) return;
        try {
          if (localStorage.getItem(sentinelStorageKey) === targetMonthId) {
            cloudCleanupRanKeyRef.current = runKey;
            return;
          }
        } catch {
          // ignore storage errors
        }
      }

      cloudCleanupRanKeyRef.current = runKey;

      const actor = { code: currentUser.code, name: currentUser.name };

      const scheduleRes = await pruneExpiredCloudWorkSchedules(targetMonthId, 2);
      await Promise.all([
        pruneSummaryReportsBeforeMonth(MIN_REPORT_MONTH_ID, actor),
        pruneBonusReportsBeforeMonth(MIN_BONUS_MONTH_ID, actor),
      ]);
      setAvailableSummaryMonths((prev) => prev.filter(isAllowedReportMonthId));
      setAvailableBonusMonths((prev) => prev.filter(isAllowedBonusMonthId));

      let removedReturnedOrders = 0;
      if (!isTrackingEditModeRef.current && ordersRef.current.length > 0) {
        const { keptOrders, removedCount } = pruneReturnedOrdersFromPreviousMonths(
          ordersRef.current,
          targetMonthId
        );
        if (removedCount > 0) {
          const sortedKept = sortOrdersNewestFirst(keptOrders);
          const sig = `${targetMonthId}:${ordersRef.current.length}:${removedCount}`;
          ordersRef.current = sortedKept;
          setOrders(sortedKept);
          saveCachedOrders(sortedKept);
          if (lastPrunedCloudOrdersSigRef.current !== sig) {
            lastPrunedCloudOrdersSigRef.current = sig;
            const saveRes = await saveOrdersToCloud(sortedKept, actor, {
              mode: 'merge',
              pruneBeforeMonthId: targetMonthId,
            });
            if (saveRes.synced) {
              removedReturnedOrders = removedCount;
            }
          }
        }
      }

      try {
        localStorage.setItem(sentinelStorageKey, targetMonthId);
      } catch {
        // ignore storage errors
      }

      const summaryParts: string[] = [];
      if (scheduleRes.deletedCloudMonths.length > 0) {
        summaryParts.push(`${scheduleRes.deletedCloudMonths.length} tháng lịch làm việc cũ`);
      }
      if (removedReturnedOrders > 0) {
        summaryParts.push(`${removedReturnedOrders} đơn đã trả tháng trước`);
      }
      if (summaryParts.length > 0) {
        showToast('success', `Đã tự động dọn dữ liệu đám mây: ${summaryParts.join(', ')}.`);
      }
    },
    [permissions.isAdmin, currentUser, showToast]
  );

  // Trigger guarded monthly cloud cleanup after initial render settles when Admin signs in
  useEffect(() => {
    if (!permissions.isAdmin || !currentUser) return;
    const timer = window.setTimeout(() => {
      void runMonthlyCloudCleanup(getCurrentMonthIdVN());
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [permissions.isAdmin, currentUser, runMonthlyCloudCleanup]);

  // One-time cloud purge of Summary & Bonus reports before 2026-12 (deferred off critical startup path)
  useEffect(() => {
    if (!permissions.isAdmin || !currentUser) return;
    const cutoffKey = `ht23_cutoff_2026_12_v1_${currentUser.code}`;
    try {
      if (localStorage.getItem(cutoffKey) === 'done') return;
    } catch {
      // ignore storage errors
    }
    const actor = { code: currentUser.code, name: currentUser.name };
    const timer = window.setTimeout(() => {
      void Promise.all([
        pruneSummaryReportsBeforeMonth(MIN_REPORT_MONTH_ID, actor),
        pruneBonusReportsBeforeMonth(MIN_BONUS_MONTH_ID, actor),
      ]).then(() => {
        setAvailableSummaryMonths((prev) => prev.filter(isAllowedReportMonthId));
        setAvailableBonusMonths((prev) => prev.filter(isAllowedBonusMonthId));
        try {
          localStorage.setItem(cutoffKey, 'done');
        } catch {
          // ignore storage errors
        }
      });
    }, 7000);
    return () => window.clearTimeout(timer);
  }, [permissions.isAdmin, currentUser]);

  // Automatic Month Rollover:
  // - Summary Report: archives previous month & resets cleanly to a fresh report for the new month (all past months remain saved)
  // - Bonus Report: archives previous month (local + Firestore) & automatically jumps to the new current month linked to Google Sheets
  useEffect(() => {
    const checkMonthRollover = () => {
      const nowMonthId = getCurrentMonthIdVN();
      if (nowMonthId === lastKnownCalendarMonthRef.current) return;
      const prevMonthId = lastKnownCalendarMonthRef.current;
      lastKnownCalendarMonthRef.current = nowMonthId;

      // Preserve previous month Summary Report & Bonus Report snapshots before rolling over
      if (summaryMonthIdRef.current === prevMonthId) {
        saveCachedSummaryReportForMonth(prevMonthId, reportDataRef.current);
      }
      const prevBonusSnapshot: LiveBonusData = {
        ...bonusDataRef.current,
        monthId: prevMonthId,
      };
      saveCachedBonusReportForMonth(prevMonthId, prevBonusSnapshot);
      if (currentUser) {
        void saveBonusReportMonthToCloud(
          prevMonthId,
          prevBonusSnapshot,
          { code: currentUser.code, name: currentUser.name },
          { force: true }
        );
      }

      // Prune expired local Work Schedules & returned orders (never prune past Summary/Bonus Reports)
      pruneExpiredLocalWorkSchedules(nowMonthId, 2);
      let nextOrders = ordersRef.current;
      if (!isTrackingEditModeRef.current && nextOrders.length > 0) {
        const { keptOrders, removedCount } = pruneReturnedOrdersFromPreviousMonths(
          nextOrders,
          nowMonthId
        );
        if (removedCount > 0) {
          nextOrders = sortOrdersNewestFirst(keptOrders);
          ordersRef.current = nextOrders;
          setOrders(nextOrders);
          saveCachedOrders(nextOrders);
          if (permissions.isAdmin && currentUser) {
            const sig = `${nowMonthId}:${ordersRef.current.length}:${removedCount}`;
            if (lastPrunedCloudOrdersSigRef.current !== sig) {
              lastPrunedCloudOrdersSigRef.current = sig;
              void saveOrdersToCloud(
                nextOrders,
                {
                  code: currentUser.code,
                  name: currentUser.name,
                },
                { mode: 'merge', pruneBeforeMonthId: nowMonthId }
              );
            }
          }
        }
      }

      // Roll Summary Report over to the new month with reset data while keeping all past months
      summaryMonthIdRef.current = nowMonthId;
      setSummaryMonthId(nowMonthId);

      const existing = loadCachedSummaryReportForMonth(nowMonthId);
      const nextReport = existing
        ? existing
        : buildFreshMonthlyReport(
            nowMonthId,
            reportDataRef.current,
            nextOrders
          );
      setReportData(nextReport);
      saveCachedSummaryReportForMonth(nowMonthId, nextReport);
      setAvailableSummaryMonths((prev) =>
        Array.from(new Set([nowMonthId, prevMonthId, ...prev])).sort((a, b) =>
          b.localeCompare(a)
        )
      );

      // Preserve previous month BC KPI snapshot locally & on cloud before resetting for new month
      if (bonusDataRef.current.kpiRows.length > 0) {
        saveCachedBonusKpiForMonth(prevMonthId, {
          kpiStaffNames: bonusDataRef.current.kpiStaffNames,
          kpiRows: bonusDataRef.current.kpiRows,
        });
      }

      // Update calendar month marker & add new month to Bonus Report list without forcibly archiving the previous month
      setLiveCalendarMonthId(nowMonthId);
      setAvailableBonusMonths((prev) =>
        Array.from(new Set([nowMonthId, prevMonthId, ...prev])).sort((a, b) =>
          b.localeCompare(a)
        )
      );

      const existingNewKpi = loadCachedBonusKpiForMonth(nowMonthId);
      const freshMonthKpi =
        existingNewKpi ||
        buildDefaultCloudKpiData({
          kpiStaffNames: bonusDataRef.current.kpiStaffNames,
          kpiRows: bonusDataRef.current.kpiRows,
        });
      saveCachedBonusKpiForMonth(nowMonthId, freshMonthKpi);
      if (currentUser) {
        void saveBonusKpiMonthToCloud(nowMonthId, freshMonthKpi, {
          code: currentUser.code,
          name: currentUser.name,
        });
      }

      // If user was viewing prevMonthId in Bonus Report, preserve it as active without locking it
      if (bonusMonthIdRef.current === prevMonthId) {
        setArchivedBonusData(prevBonusSnapshot);
      } else {
        bonusMonthIdRef.current = nowMonthId;
        setBonusMonthId(nowMonthId);
        setArchivedBonusData(null);
        void loadBonusData({ background: true, targetMonthId: nowMonthId });
      }

      if (permissions.isAdmin && currentUser) {
        void saveSummaryReportMonthToCloud(nowMonthId, nextReport, {
          code: currentUser.code,
          name: currentUser.name,
        }).then((res) => {
          if (!res.synced) {
            showToast(
              'error',
              res.errorMessage || 'Không thể đồng bộ Báo cáo tháng mới lên đám mây.'
            );
          }
        });
        void runMonthlyCloudCleanup(nowMonthId, { force: true });
      }
      showToast(
        'success',
        `Đã tự động chuyển sang kỳ ${formatMonthLabelVN(nowMonthId)} (dữ liệu tháng cũ vẫn được lưu trữ để xem lại).`
      );
    };

    checkMonthRollover();
    const intervalId = window.setInterval(checkMonthRollover, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkMonthRollover();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [permissions.isAdmin, currentUser, showToast, runMonthlyCloudCleanup, loadBonusData]);

  const handleSaveOfficialSchedule = useCallback(async () => {
    if (isSavingSchedule || isScheduleLocked) return;
    saveWorkScheduleStore(scheduleStore, scheduleYear, scheduleMonth);

    const canLockOnCloud = permissions.canSaveOfficialSchedule;

    setIsSavingSchedule(true);
    const result = await saveWorkScheduleToCloud({
      store: scheduleStore,
      year: scheduleYear,
      month: scheduleMonth,
      isLocked: canLockOnCloud,
      updatedByCode: currentUser?.code,
      updatedByName: currentUser?.name,
    });
    setIsSavingSchedule(false);

    if (result.synced) {
      markCloudConnectionHealthy();
      scheduleEditSnapshotRef.current = {
        staff: scheduleStore.staff.map((m) => ({ ...m })),
        shifts: { ...scheduleStore.shifts },
        registrations: { ...scheduleStore.registrations },
      };
      if (canLockOnCloud) {
        updateScheduleLocked(true);
        showToast(
          'success',
          `Đã lưu lịch phân ca Tháng ${scheduleMonth}/${scheduleYear} lên đám mây và khóa chỉnh sửa.`
        );
      } else {
        showToast(
          'success',
          `Đã lưu lịch phân ca Tháng ${scheduleMonth}/${scheduleYear} lên đám mây.`
        );
      }
      void publishActivityNotification({
        module: 'schedule',
        actionText: `Vừa lưu lịch phân ca nhân viên Tháng ${scheduleMonth}/${scheduleYear}`,
        detail: canLockOnCloud ? 'Đã chốt & khóa chỉnh sửa trên đám mây' : 'Đã cập nhật lên đám mây',
        actor: currentUser,
      });
    } else {
      reportCloudConnectionError(
        new Error(result.errorMessage || 'sync-failed'),
        result.errorMessage ||
          `Đã lưu tạm lịch phân ca Tháng ${scheduleMonth}/${scheduleYear} trên thiết bị, nhưng chưa đồng bộ được lên đám mây.`,
        { forceToast: true }
      );
    }
  }, [
    isSavingSchedule,
    isScheduleLocked,
    scheduleStore,
    scheduleYear,
    scheduleMonth,
    permissions.canSaveOfficialSchedule,
    currentUser?.code,
    currentUser?.name,
    updateScheduleLocked,
    showToast,
  ]);

  const handleUnlockSchedule = useCallback(async () => {
    if (!isScheduleLocked || isSavingSchedule) return;

    if (!permissions.canSaveOfficialSchedule) return;

    // Capture clean pre-edit snapshot so clicking "Hủy" reverts all unsaved changes
    scheduleEditSnapshotRef.current = {
      staff: scheduleStore.staff.map((m) => ({ ...m })),
      shifts: { ...scheduleStore.shifts },
      registrations: { ...scheduleStore.registrations },
    };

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

    if (!result.synced) {
      reportCloudConnectionError(
        new Error(result.errorMessage || 'sync-failed'),
        result.errorMessage || 'Không thể mở khóa lịch trên đám mây lúc này. Kiểm tra kết nối mạng.',
        { forceToast: true }
      );
      return;
    }

    markCloudConnectionHealthy();
    updateScheduleLocked(false);
    showToast('success', 'Đã mở khóa chỉnh sửa lịch phân ca trên đám mây.');
    void publishActivityNotification({
      module: 'schedule',
      actionText: `Vừa mở khóa chỉnh sửa lịch phân ca Tháng ${scheduleMonth}/${scheduleYear}`,
      actor: currentUser,
    });
  }, [
    isScheduleLocked,
    isSavingSchedule,
    permissions.canSaveOfficialSchedule,
    scheduleStore,
    scheduleYear,
    scheduleMonth,
    currentUser?.code,
    currentUser?.name,
    updateScheduleLocked,
    showToast,
  ]);

  const handleCancelEditSchedule = useCallback(async () => {
    if (isSavingSchedule || isScheduleLocked) return;

    const snapshot = scheduleEditSnapshotRef.current;
    const restoredStore: WorkScheduleStore = snapshot
      ? {
          staff: snapshot.staff.map((m) => ({ ...m })),
          shifts: { ...snapshot.shifts },
          registrations: { ...scheduleStore.registrations },
        }
      : scheduleStore;

    setScheduleStore(restoredStore);
    saveWorkScheduleStore(restoredStore, scheduleYear, scheduleMonth);

    if (permissions.isAdmin) {
      setIsSavingSchedule(true);
      const result = await saveWorkScheduleToCloud({
        store: restoredStore,
        year: scheduleYear,
        month: scheduleMonth,
        isLocked: true,
        updatedByCode: currentUser?.code,
        updatedByName: currentUser?.name,
      });
      setIsSavingSchedule(false);

      if (result.synced) {
        markCloudConnectionHealthy();
        updateScheduleLocked(true);
        showToast(
          'success',
          `Đã hủy các thay đổi lịch phân ca Tháng ${scheduleMonth}/${scheduleYear} và khóa chỉnh sửa.`
        );
      } else {
        updateScheduleLocked(true);
        reportCloudConnectionError(
          new Error(result.errorMessage || 'sync-failed'),
          result.errorMessage ||
            `Đã hủy các thay đổi trên thiết bị, nhưng chưa đồng bộ lại trạng thái khóa Tháng ${scheduleMonth}/${scheduleYear} lên đám mây.`,
          { forceToast: true }
        );
      }
    } else {
      showToast('success', 'Đã hủy các thay đổi lịch phân ca chưa lưu.');
    }
  }, [
    isSavingSchedule,
    isScheduleLocked,
    scheduleStore,
    scheduleYear,
    scheduleMonth,
    permissions.isAdmin,
    currentUser?.code,
    currentUser?.name,
    updateScheduleLocked,
    showToast,
  ]);

  const handleChangeScheduleMonthYear = useCallback(
    (nextYear: number, nextMonth: number) => {
      scheduleMonthRef.current = { year: nextYear, month: nextMonth };
      scheduleEditSnapshotRef.current = null;
      setScheduleYear(nextYear);
      setScheduleMonth(nextMonth);
      setScheduleStore((prev) => {
        const nextStore = mergeStaffIntoWorkSchedule(
          loadWorkScheduleStore(nextYear, nextMonth, prev.staff),
          dynamicScheduleStaffMembersRef.current
        );
        scheduleEditSnapshotRef.current = {
          staff: nextStore.staff.map((m) => ({ ...m })),
          shifts: { ...nextStore.shifts },
          registrations: { ...nextStore.registrations },
        };
        return nextStore;
      });
      setIsScheduleLocked(loadScheduleLockedForMonth(nextYear, nextMonth));
      const boundary = getAdjacentMonthBoundaryInfo(nextYear, nextMonth);
      setAdjacentScheduleStores({
        prev:
          boundary.prevDayKeys.length > 0
            ? loadWorkScheduleStore(boundary.prev.year, boundary.prev.month)
            : null,
        next:
          boundary.nextDayKeys.length > 0
            ? loadWorkScheduleStore(boundary.next.year, boundary.next.month)
            : null,
      });
    },
    []
  );

  const handleCommitBirthdayCustomers = useCallback(
    async (nextCustomers: BirthdayCustomer[], successMessage?: string): Promise<boolean> => {
      setBirthdayCustomers(nextCustomers);
      saveBirthdayCustomers(nextCustomers);

      setIsSyncingCustomerCare(true);
      const res = await saveBirthdayCustomersToCloud(nextCustomers, {
        code: currentUser?.code,
        name: currentUser?.name,
      });
      setIsSyncingCustomerCare(false);

      if (res.synced) {
        markCloudConnectionHealthy();
        if (successMessage) {
          showToast('success', `${successMessage} (Đã đồng bộ đám mây)`);
        }
        void publishActivityNotification({
          module: 'customer_care',
          actionText: successMessage || 'Vừa cập nhật danh sách Chăm sóc khách hàng',
          detail: `Tổng ${nextCustomers.length} khách hàng`,
          actor: currentUser,
        });
        return true;
      }

      reportCloudConnectionError(
        new Error(res.errorMessage || 'sync-failed'),
        res.errorMessage ||
          'Chưa đồng bộ được danh sách khách hàng lên đám mây. Kiểm tra kết nối mạng.',
        { forceToast: true }
      );
      return false;
    },
    [currentUser?.code, currentUser?.name, showToast]
  );

  const loadCustomerCareData = useCallback(
    async (options?: { notifyOnError?: boolean }) => {
      setIsSyncingCustomerCare(true);
      try {
        const fresh = await fetchBirthdayCustomersFromCloud();
        if (fresh !== null) {
          setBirthdayCustomers(fresh);
          saveBirthdayCustomers(fresh);
          markCloudConnectionHealthy();
          if (options?.notifyOnError) {
            showToast('success', 'Đã đồng bộ danh sách khách hàng mới nhất từ đám mây.');
          }
        } else if (permissions.isAdmin && birthdayCustomersRef.current.length > 0) {
          const seedRes = await saveBirthdayCustomersToCloud(birthdayCustomersRef.current, {
            code: currentUser?.code,
            name: currentUser?.name,
          });
          if (!seedRes.synced) {
            reportCloudConnectionError(
              new Error(seedRes.errorMessage || 'sync-failed'),
              seedRes.errorMessage || 'Chưa đồng bộ được danh sách khách hàng lên đám mây.',
              { forceToast: true }
            );
          } else {
            markCloudConnectionHealthy();
            if (options?.notifyOnError) {
              showToast('success', 'Đã sao lưu danh sách khách hàng lên đám mây.');
            }
          }
        } else {
          markCloudConnectionHealthy();
          if (options?.notifyOnError) {
            showToast('success', 'Đã cập nhật danh sách khách hàng mới nhất.');
          }
        }
      } catch (err) {
        reportCloudConnectionError(
          err,
          'Không thể đồng bộ danh sách Chăm sóc khách hàng từ đám mây.',
          { forceToast: Boolean(options?.notifyOnError) }
        );
      } finally {
        setIsSyncingCustomerCare(false);
      }
    },
    [permissions.isAdmin, currentUser?.code, currentUser?.name, showToast]
  );

  const lastBgBonusSyncAtRef = useRef<number>(0);

  // Automatically sync Bonus Report & run daily Drive scans for both Chỉ tiêu KPI and KPI Tiktok
  // Deferred slightly after login so initial Home render & Firestore listeners complete without congestion
  useEffect(() => {
    if (!currentUser) return;

    const triggerBackgroundSync = (respectCooldown: boolean) => {
      const now = Date.now();
      if (respectCooldown && now - lastBgBonusSyncAtRef.current < 2 * 60_000) {
        return;
      }
      lastBgBonusSyncAtRef.current = now;
      void loadBonusData({ background: true });
    };

    const runScheduledDailyDriveScans = () => {
      const todayIso = getTodayVN();
      if (summaryMonthIdRef.current === getCurrentMonthIdVN()) {
        const needsDailyKpiScan = shouldRunDailyDriveKpiScan(todayIso);
        if (needsDailyKpiScan) {
          void syncDriveKpiCounts(reportDataRef.current.kpiChecklist, {
            forceRefresh: true,
          });
        }
      }
      if (shouldRunDailyTiktokDriveScan(todayIso)) {
        void autoScanKpiTiktokDrive();
      }
    };

    const startupTimerId = window.setTimeout(() => {
      triggerBackgroundSync(true);
      runScheduledDailyDriveScans();
    }, 1800);

    const intervalId = window.setInterval(() => {
      triggerBackgroundSync(false);
      runScheduledDailyDriveScans();
    }, 15 * 60_000);

    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      triggerBackgroundSync(true);
      runScheduledDailyDriveScans();
    };

    const onOnline = () => {
      triggerBackgroundSync(false);
      runScheduledDailyDriveScans();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    return () => {
      window.clearTimeout(startupTimerId);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  }, [currentUser, loadBonusData, syncDriveKpiCounts, autoScanKpiTiktokDrive]);

  // Continuously sync active Bonus Report month from Google Sheets every 20s while viewing Báo cáo thưởng (paused if sheetSyncPaused)
  useEffect(() => {
    if (activeModule !== 'bonus') return;
    const runBonusContinuousSync = () => {
      if (document.visibilityState !== 'visible') return;
      if (!hasReceivedBonusCloudMonthRef.current) return;
      const targetMonthId = bonusMonthIdRef.current || getCurrentBonusMonthIdVN();
      const snap = getSnapshotForBonusMonth(targetMonthId);
      if (snap.sheetSyncPaused) return;
      lastModuleBgSyncRef.current.bonus = Date.now();
      void loadBonusData({ background: true, targetMonthId });
    };

    const id = window.setInterval(runBonusContinuousSync, 20_000);
    const onFocusQuick = () => {
      if (Date.now() - (lastModuleBgSyncRef.current.bonus || 0) < 6_000) return;
      runBonusContinuousSync();
    };
    window.addEventListener('focus', onFocusQuick);
    window.addEventListener('online', onFocusQuick);
    document.addEventListener('visibilitychange', onFocusQuick);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', onFocusQuick);
      window.removeEventListener('online', onFocusQuick);
      document.removeEventListener('visibilitychange', onFocusQuick);
    };
  }, [activeModule, bonusMonthId, loadBonusData, getSnapshotForBonusMonth]);

  const staffList = useMemo(() => {
    const list: string[] = [...dynamicSalesStaffNames];
    for (const o of orders) {
      const trimmed = (o.nhanVien || '').trim();
      if (isJewelerStaffMember(undefined, trimmed)) continue;
      if (isExcludedFromReportsStaff(undefined, trimmed)) continue;
      if (trimmed && !list.some((existing) => matchesStaffDisplayName(trimmed, existing))) {
        list.push(trimmed);
      }
    }
    return list;
  }, [dynamicSalesStaffNames, orders]);

  const handleAccountDirectoryChanged = useCallback(
    (
      nextAccounts: ManagedAccount[],
      changedAccount?: {
        code: string;
        name: string;
        role: UserRole;
        action: 'created' | 'updated' | 'deleted';
      }
    ) => {
      setManagedAccounts(nextAccounts);

      if (changedAccount) {
        const actionVerb =
          changedAccount.action === 'created'
            ? 'Vừa tạo tài khoản mới'
            : changedAccount.action === 'updated'
            ? 'Vừa cập nhật tài khoản'
            : 'Vừa xóa tài khoản';
        void publishActivityNotification({
          module: 'accounts',
          actionText: `${actionVerb}: ${changedAccount.name} (${changedAccount.code})`,
          detail: `Vai trò: ${changedAccount.role === 'admin' ? 'Quản lý' : 'Nhân viên'}`,
          actor: currentUser,
        });
        if (changedAccount.action === 'deleted' && currentUser) {
          void removeDeletedAccountPermissionFromCloud(currentUser, changedAccount.code);
        }
      }

      if (
        changedAccount &&
        changedAccount.role === 'staff' &&
        (changedAccount.action === 'created' || changedAccount.action === 'updated')
      ) {
        const nextSalesNames: string[] = [...BONUS_STAFF_LIST];
        for (const acc of nextAccounts) {
          if (acc.role !== 'staff') continue;
          if (isExcludedFromReportsStaff(acc.code, acc.name)) continue;
          if (isJewelerStaffMember(acc.code, acc.name)) continue;
          const trimmed = (acc.name || '').trim();
          if (
            trimmed &&
            !nextSalesNames.some((existing) => matchesStaffDisplayName(trimmed, existing))
          ) {
            nextSalesNames.push(trimmed);
          }
        }

        const mergedReport = recalculateSummaryReport(
          mergeStaffIntoSummaryReport(reportDataRef.current, nextSalesNames),
          ordersRef.current
        );
        reportDataRef.current = mergedReport;
        setReportData(mergedReport);
        saveCachedSummaryReportForMonth(summaryMonthIdRef.current, mergedReport);
        if (permissions.isAdmin && currentUser) {
          void saveSummaryReportMonthToCloud(summaryMonthIdRef.current, mergedReport, {
            code: currentUser.code,
            name: currentUser.name,
          });
        }

        const nextScheduleMembers = nextAccounts
          .filter(
            (a) =>
              (a.role === 'staff' || a.code.toUpperCase() === 'HTJ1231') &&
              !isJewelerStaffMember(a.code, a.name)
          )
          .map((a) => ({ code: a.code, name: a.name }));

        setScheduleStore((prev) => {
          const mergedSchedule = mergeStaffIntoWorkSchedule(prev, nextScheduleMembers);
          saveWorkScheduleStore(mergedSchedule, scheduleYear, scheduleMonth);
          if (currentUser) {
            void saveWorkScheduleToCloud({
              store: mergedSchedule,
              year: scheduleYear,
              month: scheduleMonth,
              isLocked: isScheduleLocked,
              updatedByCode: currentUser.code,
              updatedByName: currentUser.name,
            });
          }
          return mergedSchedule;
        });
      }
    },
    [permissions.isAdmin, currentUser, scheduleYear, scheduleMonth, isScheduleLocked]
  );

  const unreturnedCount = useMemo(
    () => orders.filter((o) => !o.traHang).length,
    [orders]
  );

  const persistOrders = useCallback(
    async (
      nextOrders: OrderRecord[],
      options?: {
        syncCloud?: boolean;
        successMessage?: string;
        cloudOptions?: SaveOrdersCloudOptions;
      }
    ): Promise<boolean> => {
      const currentMonthId = getCurrentMonthIdVN();
      const { keptOrders } = pruneReturnedOrdersFromPreviousMonths(
        nextOrders,
        currentMonthId
      );
      const sorted = sortOrdersNewestFirst(keptOrders);
      ordersRef.current = sorted;
      setOrders(sorted);
      saveCachedOrders(sorted);

      if (options?.syncCloud === false) {
        if (options?.successMessage) {
          showToast('success', options.successMessage);
        }
        return true;
      }

      isSyncingOrdersRef.current = true;
      setIsSyncingOrders(true);
      let res: Awaited<ReturnType<typeof saveOrdersToCloud>>;
      try {
        res = await saveOrdersToCloud(
          sorted,
          {
            code: currentUser?.code,
            name: currentUser?.name,
          },
          {
            mode: 'merge',
            pruneBeforeMonthId: currentMonthId,
            ...options?.cloudOptions,
          }
        );
      } finally {
        isSyncingOrdersRef.current = false;
        setIsSyncingOrders(false);
      }

      if (res.synced) {
        if (res.mergedOrders && !isTrackingEditModeRef.current) {
          ordersRef.current = res.mergedOrders;
          setOrders(res.mergedOrders);
          saveCachedOrders(res.mergedOrders);
        }
        markCloudConnectionHealthy();
        if (options?.successMessage) {
          showToast('success', `${options.successMessage} (Đã đồng bộ đám mây)`);
        }
        return true;
      }

      reportCloudConnectionError(
        new Error(res.errorMessage || 'sync-failed'),
        res.errorMessage ||
          (options?.successMessage
            ? `${options.successMessage} Nhưng chưa đồng bộ được lên đám mây.`
            : 'Chưa đồng bộ được dữ liệu đặt hàng lên đám mây.'),
        { forceToast: true }
      );
      return false;
    },
    [currentUser?.code, currentUser?.name, showToast]
  );

  const handleSaveOrder = async (values: OrderFormValues): Promise<boolean> => {
    if (!permissions.canAddOrder) {
      showToast('error', 'Tài khoản của bạn chưa được cấp quyền nhập đơn đặt hàng mới.');
      return false;
    }
    setIsSavingOrder(true);
    try {
      const newOrder = buildNewOrderRecord(values, ordersRef.current);
      const nextOrders = [newOrder, ...ordersRef.current];
      const synced = await persistOrders(nextOrders, {
        syncCloud: true,
        successMessage: `Đã lưu đơn ${values.maDon.trim() || values.khachHang.trim()}.`,
      });
      if (synced) {
        void publishActivityNotification({
          module: 'orders',
          actionText: `Vừa thêm đơn đặt hàng mới: ${values.maDon.trim() || values.khachHang.trim()}`,
          detail: `KH: ${values.khachHang.trim()} · NV: ${values.nhanVien.trim() || currentUser?.name || ''}`,
          actor: currentUser,
          target: {
            subTab: 'tracking',
            recordId: newOrder.id,
            searchQuery: newOrder.maDon || newOrder.khachHang,
            staffName: newOrder.nhanVien,
          },
        });
      }
      return true;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Không thể lưu đơn hàng. Vui lòng thử lại.';
      showToast('error', msg);
      return false;
    } finally {
      setIsSavingOrder(false);
    }
  };

  const handleCommitImportedOrders = async (
    nextOrders: OrderRecord[],
    summary: { insertedCount: number; updatedCount: number }
  ): Promise<void> => {
    if (!permissions.canImportOrdersExcel) {
      showToast('error', 'Tài khoản của bạn chưa được cấp quyền nhập đơn đặt hàng từ file.');
      return;
    }
    const parts: string[] = [];
    if (summary.insertedCount > 0) {
      parts.push(`đã thêm mới ${summary.insertedCount} đơn`);
    }
    if (summary.updatedCount > 0) {
      parts.push(`đã cập nhật ${summary.updatedCount} đơn`);
    }
    const baseMsg = parts.join(' & ') || 'Đã nhập dữ liệu đơn hàng thành công';
    const message = baseMsg.charAt(0).toUpperCase() + baseMsg.slice(1) + '.';
    const synced = await persistOrders(nextOrders, { syncCloud: true, successMessage: message });
    if (synced) {
      void publishActivityNotification({
        module: 'orders',
        actionText: `Vừa nhập file Excel đơn đặt hàng`,
        detail: message,
        actor: currentUser,
        target: {
          subTab: 'tracking',
          recordId: nextOrders[0]?.id,
          searchQuery: nextOrders[0]?.maDon || nextOrders[0]?.khachHang,
        },
      });
    }
  };

  const flushPendingTrackingEdits = useCallback(async () => {
    if (!isTrackingEditModeRef.current && !hasUnsavedTrackingChangesRef.current) return;
    setIsTrackingEditMode(false);
    trackingEditSnapshotRef.current = null;
    if (!hasUnsavedTrackingChangesRef.current) {
      pendingDeletedOrderIdsRef.current.clear();
      return;
    }
    hasUnsavedTrackingChangesRef.current = false;
    const deletedIds = Array.from(pendingDeletedOrderIdsRef.current);
    const nowMonthId = getCurrentMonthIdVN();
    const { keptOrders, removedCount } = pruneReturnedOrdersFromPreviousMonths(
      ordersRef.current,
      nowMonthId
    );
    const cleanedOrders = removedCount > 0 ? sortOrdersNewestFirst(keptOrders) : ordersRef.current;
    if (removedCount > 0) {
      ordersRef.current = cleanedOrders;
      setOrders(cleanedOrders);
    }
    saveCachedOrders(cleanedOrders);
    const res = await saveOrdersToCloud(
      cleanedOrders,
      {
        code: currentUser?.code,
        name: currentUser?.name,
      },
      {
        mode: 'merge',
        deletedIds,
        pruneBeforeMonthId: nowMonthId,
      }
    );
    if (!res.synced) {
      reportCloudConnectionError(
        new Error(res.errorMessage || 'sync-failed'),
        res.errorMessage || 'Thay đổi Theo dõi đặt hàng vừa rồi chưa đồng bộ được lên đám mây.',
        { forceToast: true }
      );
    } else {
      pendingDeletedOrderIdsRef.current.clear();
      if (res.mergedOrders) {
        ordersRef.current = res.mergedOrders;
        setOrders(res.mergedOrders);
        saveCachedOrders(res.mergedOrders);
      }
      markCloudConnectionHealthy();
      void publishActivityNotification({
        module: 'orders',
        actionText: 'Vừa cập nhật trạng thái Theo dõi đặt hàng',
        detail: `Tổng ${ordersRef.current.length} đơn đang theo dõi`,
        actor: currentUser,
        target: { subTab: 'tracking' },
      });
    }
  }, [currentUser]);

  const handleStartEditTracking = () => {
    trackingEditSnapshotRef.current = ordersRef.current.map((o) => ({ ...o }));
    hasUnsavedTrackingChangesRef.current = false;
    pendingDeletedOrderIdsRef.current.clear();
    setIsTrackingEditMode(true);
  };

  const handleCancelEditTracking = () => {
    if (!isTrackingEditMode || isSavingTracking) return;
    const hadUnsaved = hasUnsavedTrackingChangesRef.current;
    const snapshot = trackingEditSnapshotRef.current;
    if (snapshot) {
      ordersRef.current = snapshot;
      setOrders(snapshot);
      saveCachedOrders(snapshot);
    }
    trackingEditSnapshotRef.current = null;
    hasUnsavedTrackingChangesRef.current = false;
    pendingDeletedOrderIdsRef.current.clear();
    setEditTarget(null);
    setDeleteTarget(null);
    setPartialReturnTarget(null);
    setIsTrackingEditMode(false);
    showToast(
      'success',
      hadUnsaved
        ? 'Đã hủy các thay đổi chưa lưu và khóa chỉnh sửa.'
        : 'Đã thoát chế độ chỉnh sửa và khóa bảng theo dõi.'
    );
  };

  const handleSaveTracking = async () => {
    if (!isTrackingEditMode || isSavingTracking) return;
    setIsSavingTracking(true);
    try {
      const deletedIds = Array.from(pendingDeletedOrderIdsRef.current);
      const nowMonthId = getCurrentMonthIdVN();
      const { keptOrders, removedCount } = pruneReturnedOrdersFromPreviousMonths(
        ordersRef.current,
        nowMonthId
      );
      const cleanedOrders =
        removedCount > 0 ? sortOrdersNewestFirst(keptOrders) : ordersRef.current;
      if (removedCount > 0) {
        ordersRef.current = cleanedOrders;
        setOrders(cleanedOrders);
      }
      saveCachedOrders(cleanedOrders);

      const res = await saveOrdersToCloud(
        cleanedOrders,
        {
          code: currentUser?.code,
          name: currentUser?.name,
        },
        {
          mode: 'merge',
          deletedIds,
          pruneBeforeMonthId: nowMonthId,
        }
      );

      if (res.synced) {
        pendingDeletedOrderIdsRef.current.clear();
        if (res.mergedOrders) {
          ordersRef.current = res.mergedOrders;
          setOrders(res.mergedOrders);
          saveCachedOrders(res.mergedOrders);
        }
        markCloudConnectionHealthy();
        trackingEditSnapshotRef.current = null;
        hasUnsavedTrackingChangesRef.current = false;
        setIsTrackingEditMode(false);
        showToast(
          'success',
          'Đã lưu thay đổi theo dõi đặt hàng lên đám mây và khóa chỉnh sửa.'
        );
        void publishActivityNotification({
          module: 'orders',
          actionText: 'Vừa lưu thay đổi trạng thái Theo dõi đặt hàng',
          detail: `Tổng ${ordersRef.current.length} đơn hiện có`,
          actor: currentUser,
          target: { subTab: 'tracking' },
        });
      } else {
        reportCloudConnectionError(
          new Error(res.errorMessage || 'sync-failed'),
          res.errorMessage || 'Chưa lưu được thay đổi theo dõi đặt hàng lên đám mây. Vui lòng thử lại.',
          { forceToast: true }
        );
      }
    } finally {
      setIsSavingTracking(false);
    }
  };

  const runAutoCheckReturnedOrders = useCallback(
    async (options?: { allowSheetFetch?: boolean }) => {
      if (!currentUser) return;
      // CRITICAL: Never auto-return & write to cloud before cloud orders have hydrated or while a local save is in flight!
      if (!hasHydratedOrdersFromCloudRef.current) return;
      if (hasPendingOrderWrites() || isSyncingOrdersRef.current) return;
      if (isAutoCheckingReturnedRef.current) return;
      if (isTrackingEditModeRef.current || hasUnsavedTrackingChangesRef.current) return;

      const currentOrders = ordersRef.current;
      if (!currentOrders.some((o) => !o.traHang)) return;

      isAutoCheckingReturnedRef.current = true;
      try {
        const codeSet = new Set<string>();
        const addCodes = (list?: string[] | null) => {
          if (!list) return;
          for (const raw of list) {
            const cleaned = String(raw || '').normalize('NFC').trim();
            if (cleaned) codeSet.add(cleaned);
          }
        };

        const reportCodes = reportDataRef.current.totalDataColRCodes || [];
        const cachedColR = loadCachedTotalDataColRCodes();
        const cachedCodes = cachedColR?.codes || [];

        addCodes(reportCodes);
        addCodes(cachedCodes);

        const now = Date.now();
        const shouldRefreshSheet =
          (Boolean(options?.allowSheetFetch) && now - lastColRSheetFetchAtRef.current >= 45_000) ||
          (codeSet.size === 0 && now - lastColRSheetFetchAtRef.current >= 30_000);

        if (shouldRefreshSheet) {
          lastColRSheetFetchAtRef.current = now;
          const sheetRes = await fetchTotalDataColRCodesFromSheet();
          if (sheetRes.codes.length > 0) {
            addCodes(sheetRes.codes);
            if (reportCodes.length === 0) {
              saveCachedTotalDataColRCodes({
                codes: sheetRes.codes,
                sourceFile: `Sheet "${sheetRes.sheetName}"`,
                updatedAt: new Date().toISOString(),
              });
            }
          }
        }

        if (codeSet.size === 0) return;

        // Re-check locks & in-flight saves after async fetch
        if (
          !hasHydratedOrdersFromCloudRef.current ||
          hasPendingOrderWrites() ||
          isSyncingOrdersRef.current ||
          isTrackingEditModeRef.current ||
          hasUnsavedTrackingChangesRef.current
        ) {
          return;
        }
        const latestOrders = ordersRef.current;
        const matches = findUnreturnedOrdersMatchingColR(latestOrders, Array.from(codeSet));

        const matchedIds = Object.keys(matches).filter((id) => {
          if (manuallyUnreturnedIdsRef.current.has(id)) return false;
          const target = latestOrders.find((o) => o.id === id);
          const normCode = target ? normalizeOrderCodeForMatch(target.maDon) : '';
          if (normCode && manuallyUnreturnedIdsRef.current.has(`code:${normCode}`)) {
            return false;
          }
          return true;
        });
        if (matchedIds.length === 0) return;

        const matchedIdSet = new Set(matchedIds);
        const nowTimestamp = getNowTimestampVN();
        const todayVN = getTodayVN();
        const autoReturnedOrders: OrderRecord[] = [];

        const nextOrders = latestOrders.map((order) => {
          if (!matchedIdSet.has(order.id) || order.traHang) return order;
          const updated: OrderRecord = {
            ...order,
            traHang: true,
            ngayTra: nowTimestamp,
            daCoHang: true,
            ngayNhanHang: order.ngayNhanHang || todayVN,
          };
          autoReturnedOrders.push(updated);
          return updated;
        });

        if (autoReturnedOrders.length === 0) return;

        const previewCodes = autoReturnedOrders
          .slice(0, 3)
          .map((o) => o.maDon || o.khachHang)
          .join(', ');
        const extraCount = autoReturnedOrders.length - 3;
        const summaryMsg =
          autoReturnedOrders.length === 1
            ? `Tự động trả đủ đơn ${previewCodes} (trùng cột R).`
            : `Tự động trả đủ ${autoReturnedOrders.length} đơn trùng cột R (${previewCodes}${
                extraCount > 0 ? ` +${extraCount}` : ''
              }).`;

        // Use patchOnlyIds so background auto-return ONLY updates these exact IDs on top of latest cloud state
        await persistOrders(nextOrders, {
          syncCloud: true,
          successMessage: summaryMsg,
          cloudOptions: {
            mode: 'merge',
            patchOnlyIds: matchedIds,
          },
        });
      } finally {
        isAutoCheckingReturnedRef.current = false;
      }
    },
    [currentUser, persistOrders]
  );

  // Immediately check & auto-mark returned orders once cloud orders are hydrated and no write is in flight
  useEffect(() => {
    if (!currentUser || !hasHydratedOrdersFromCloud || isTrackingEditMode || isSyncingOrders) {
      return;
    }
    void runAutoCheckReturnedOrders({ allowSheetFetch: activeModule === 'orders' });
  }, [
    currentUser,
    hasHydratedOrdersFromCloud,
    activeModule,
    activeTab,
    orders,
    reportData.totalDataColRCodes,
    isTrackingEditMode,
    isSyncingOrders,
    runAutoCheckReturnedOrders,
  ]);

  // Continuously poll Column R while in Theo dõi trạng thái đơn hàng so newly returned orders are auto-marked Trả đủ
  useEffect(() => {
    if (!currentUser || activeModule !== 'orders') return;
    const tick = () => {
      if (document.visibilityState === 'visible') {
        void runAutoCheckReturnedOrders({ allowSheetFetch: true });
      }
    };
    const intervalId = window.setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('online', tick);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('online', tick);
    };
  }, [currentUser, activeModule, runAutoCheckReturnedOrders]);

  const applyOrderChange = (
    originalOrder: OrderRecord,
    patch: Partial<OrderRecord>,
    successMsg: string
  ) => {
    const updatedOrder: OrderRecord = { ...originalOrder, ...patch };
    const nextOrders = ordersRef.current.map((o) =>
      o.id === originalOrder.id ? updatedOrder : o
    );
    // Inside Tracking tab edit mode, save locally immediately and flush to cloud when clicking "Lưu" (or navigating away)
    const shouldSyncImmediately = activeTab !== 'tracking';
    if (!shouldSyncImmediately) {
      hasUnsavedTrackingChangesRef.current = true;
    }
    void persistOrders(nextOrders, {
      syncCloud: shouldSyncImmediately,
      successMessage: successMsg,
    });
  };

  const canModifyOrderRecord = useCallback(
    (order: OrderRecord) => {
      if (!currentUser) return false;
      if (permissions.canEditAllOrders) return true;
      return matchesStaffDisplayName(currentUser.name, order.nhanVien);
    },
    [currentUser, permissions.canEditAllOrders]
  );

  // Status toggles on tracking view (only enabled when isTrackingEditMode === true and user owns the row or has all-staff edit permission)
  const handleToggleHasGoods = (order: OrderRecord) => {
    if (!permissions.canUpdateOrderStatus || !isTrackingEditMode) return;
    if (!canModifyOrderRecord(order)) {
      showToast('error', 'Chỉ được chỉnh sửa đơn hàng của nhân viên mình.');
      return;
    }
    const nextVal = !order.daCoHang;
    applyOrderChange(
      order,
      {
        daCoHang: nextVal,
        ngayNhanHang: nextVal ? getTodayVN() : '',
      },
      nextVal
        ? `Đã chuyển đơn ${order.maDon || order.khachHang} sang "Đã có hàng". Bấm Lưu để chốt.`
        : `Đã chuyển đơn ${order.maDon || order.khachHang} về "Chờ". Bấm Lưu để chốt.`
    );
  };

  const handleToggleReturned = (order: OrderRecord) => {
    if (!permissions.canUpdateOrderStatus || !isTrackingEditMode) return;
    if (!canModifyOrderRecord(order)) {
      showToast('error', 'Chỉ được chỉnh sửa đơn hàng của nhân viên mình.');
      return;
    }
    const nextVal = !order.traHang;
    const normCode = normalizeOrderCodeForMatch(order.maDon);
    if (nextVal) {
      manuallyUnreturnedIdsRef.current.delete(order.id);
      if (normCode) manuallyUnreturnedIdsRef.current.delete(`code:${normCode}`);
    } else {
      manuallyUnreturnedIdsRef.current.add(order.id);
      if (normCode) manuallyUnreturnedIdsRef.current.add(`code:${normCode}`);
    }
    saveManuallyUnreturnedKeys(manuallyUnreturnedIdsRef.current);
    const patch: Partial<OrderRecord> = {
      traHang: nextVal,
      ngayTra: nextVal ? getNowTimestampVN() : '',
    };
    if (nextVal && !order.daCoHang) {
      patch.daCoHang = true;
      patch.ngayNhanHang = order.ngayNhanHang || getTodayVN();
    }
    applyOrderChange(
      order,
      patch,
      nextVal
        ? `Đã đánh dấu trả hàng cho ${order.khachHang}. Bấm Lưu để chốt.`
        : `Đã hoàn tác trả hàng cho ${order.khachHang}. Bấm Lưu để chốt.`
    );
  };

  const handleConfirmPartialReturn = (
    order: OrderRecord,
    nextMaHang: string,
    preReturnedCode: string
  ) => {
    if (!permissions.canUpdateOrderStatus || !isTrackingEditMode) return;
    if (!canModifyOrderRecord(order)) {
      showToast('error', 'Chỉ được chỉnh sửa đơn hàng của nhân viên mình.');
      return;
    }
    const nextNote = upsertPreReturnedNote(order.ghiChu, preReturnedCode);
    setPartialReturnTarget(null);
    applyOrderChange(
      order,
      {
        maHang: nextMaHang,
        ghiChu: nextNote,
      },
      preReturnedCode
        ? `Đã chuyển mã ${preReturnedCode} sang Trả trước cho ${order.khachHang}. Bấm Lưu để chốt.`
        : `Đã cập nhật thông tin trả trước cho ${order.khachHang}. Bấm Lưu để chốt.`
    );
  };

  const handleSaveEditOrder = (order: OrderRecord, updates: OrderLocalOverride) => {
    if (!permissions.canEditOrder) return;
    if (!canModifyOrderRecord(order)) {
      showToast('error', 'Chỉ được chỉnh sửa đơn hàng của nhân viên mình.');
      return;
    }
    setEditTarget(null);
    applyOrderChange(
      order,
      updates,
      activeTab === 'tracking'
        ? `Đã sửa đơn ${updates.maDon || updates.khachHang || order.khachHang}. Bấm Lưu để chốt.`
        : `Đã cập nhật thông tin đơn ${updates.maDon || updates.khachHang || order.khachHang}.`
    );
    if (activeTab !== 'tracking') {
      void publishActivityNotification({
        module: 'orders',
        actionText: `Vừa sửa đơn đặt hàng: ${updates.maDon || order.maDon || order.khachHang}`,
        detail: `KH: ${updates.khachHang || order.khachHang}`,
        actor: currentUser,
        target: {
          subTab: 'tracking',
          recordId: order.id,
          searchQuery: updates.maDon || order.maDon || updates.khachHang || order.khachHang,
        },
      });
    }
  };

  const handleConfirmDeleteOrder = async (order: OrderRecord) => {
    if (!canModifyOrderRecord(order)) {
      setDeleteTarget(null);
      showToast('error', 'Chỉ được xóa đơn hàng của nhân viên mình.');
      return;
    }
    setDeleteTarget(null);
    const nextOrders = ordersRef.current.filter((o) => o.id !== order.id);
    const shouldSyncImmediately = activeTab !== 'tracking';
    if (!shouldSyncImmediately) {
      hasUnsavedTrackingChangesRef.current = true;
      pendingDeletedOrderIdsRef.current.add(order.id);
    }
    const synced = await persistOrders(nextOrders, {
      syncCloud: shouldSyncImmediately,
      cloudOptions: shouldSyncImmediately
        ? { mode: 'merge', deletedIds: [order.id] }
        : undefined,
      successMessage:
        activeTab === 'tracking'
          ? `Đã xóa đơn ${order.maDon || order.khachHang}. Bấm Lưu để chốt.`
          : `Đã xóa đơn ${order.maDon || order.khachHang}.`,
    });
    if (shouldSyncImmediately && synced) {
      void publishActivityNotification({
        module: 'orders',
        actionText: `Vừa xóa đơn đặt hàng: ${order.maDon || order.khachHang}`,
        detail: `KH: ${order.khachHang}`,
        actor: currentUser,
      });
    }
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

  // Authentication Gate: Require Mã NV + Mật khẩu login (renders immediately with zero blocking spinner)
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

  const handleNavigateModuleFromNotification = (mod: AppModule) => {
    preloadModuleChunk(mod);
    setVisitedModules((prev) => (prev.includes(mod) ? prev : [...prev, mod]));
    setActiveModule(mod);
    const now = Date.now();
    if (mod === 'schedule') {
      const cur = getCurrentScheduleMonthYear();
      if (
        scheduleMonthRef.current.year !== cur.year ||
        scheduleMonthRef.current.month !== cur.month
      ) {
        handleChangeScheduleMonthYear(cur.year, cur.month);
      }
    } else if (mod === 'orders') {
      trackingEditSnapshotRef.current = null;
      hasUnsavedTrackingChangesRef.current = false;
      setIsTrackingEditMode(false);
    } else if (mod === 'summary') {
      if (now - (lastModuleBgSyncRef.current.summary || 0) > 45_000) {
        lastModuleBgSyncRef.current.summary = now;
        loadSummaryReport({ background: true });
        loadBonusData({ background: true });
      }
    } else if (mod === 'bonus') {
      if (now - (lastModuleBgSyncRef.current.bonus || 0) > 45_000) {
        lastModuleBgSyncRef.current.bonus = now;
        loadBonusData({ background: true });
      }
    } else if (mod === 'customer_care') {
      if (now - (lastModuleBgSyncRef.current.customer_care || 0) > 45_000) {
        lastModuleBgSyncRef.current.customer_care = now;
        void loadCustomerCareData();
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const applyNotificationDeepLink = (
    mod: AppModule,
    target?: ActivityNotificationTarget | null,
    summaryText?: string
  ) => {
    if (mod === 'home') return;
    if (!permissions.canAccessModule(mod)) {
      showToast('error', 'Tài khoản của bạn chưa được cấp quyền truy cập mục này.');
      return;
    }

    handleNavigateModuleFromNotification(mod);

    if (mod === 'orders') {
      const nextOrderTab: ActiveTab = target?.subTab === 'entry' ? 'entry' : 'tracking';
      setActiveTab(nextOrderTab);
      setVisitedOrderTabs((prev) => (prev.includes(nextOrderTab) ? prev : [...prev, nextOrderTab]));
    } else if (mod === 'bonus') {
      const validBonusTabs: BonusSubTab[] = [
        'combo',
        'bill',
        'vntt',
        'kpi',
        'vong_kieng',
        'voucher_sn',
        'thu_cu_moi',
      ];
      if (target?.subTab && validBonusTabs.includes(target.subTab as BonusSubTab)) {
        setBonusSubTab(target.subTab as BonusSubTab);
      }
      if (target?.monthId && target.monthId !== bonusMonthId) {
        void handleChangeBonusMonth(target.monthId);
      }
    } else if (mod === 'summary') {
      const validSummaryTabs: SummarySubTab[] = ['overview', 'staff_groups', 'kpi'];
      if (target?.subTab && validSummaryTabs.includes(target.subTab as SummarySubTab)) {
        setSummarySubTab(target.subTab as SummarySubTab);
      }
      if (target?.monthId && isAllowedReportMonthId(target.monthId)) {
        handleChangeSummaryMonth(target.monthId);
      }
    } else if (mod === 'schedule') {
      if (target?.monthId && /^\d{4}-\d{2}$/.test(target.monthId)) {
        const [yrStr, moStr] = target.monthId.split('-');
        const yr = Number(yrStr);
        const mo = Number(moStr);
        if (yr >= 2024 && mo >= 1 && mo <= 12) {
          handleChangeScheduleMonthYear(yr, mo);
        }
      }
    }

    const focusToken = Date.now();
    if (notificationFocusClearTimerRef.current !== null) {
      window.clearTimeout(notificationFocusClearTimerRef.current);
    }
    setNotificationFocus({
      token: focusToken,
      module: mod as NotificationFocusRequest['module'],
      target: target || {},
      summaryText,
    });
    notificationFocusClearTimerRef.current = window.setTimeout(() => {
      setNotificationFocus((prev) => (prev?.token === focusToken ? null : prev));
      notificationFocusClearTimerRef.current = null;
    }, 1500);
  };
  applyNotificationDeepLinkRef.current = applyNotificationDeepLink;

  const handleSelectNotification = (item: ActivityNotificationItem) => {
    const resolvedTarget = resolveNotificationTarget(item);
    const targetMod: AppModule | null =
      item.module === 'accounts'
        ? permissions.canManageAccounts
          ? 'permissions'
          : null
        : item.module === 'home'
        ? null
        : (item.module as AppModule);
    if (!targetMod) return;
    applyNotificationDeepLink(targetMod, resolvedTarget, item.actionText);
  };

  const renderLiveActivityBanner = () =>
    currentUser.role === 'admin' && liveActivityBanner ? (
      <div className="fixed top-3 left-3 right-3 sm:left-auto sm:right-5 z-50 sm:max-w-sm">
        <div
          role="status"
          onClick={() => {
            const clickedItem = liveActivityBanner;
            setLiveActivityBanner(null);
            handleMarkAllNotificationsRead();
            handleSelectNotification(clickedItem);
          }}
          className="rounded-2xl border border-[#bfdbfe] bg-white/95 backdrop-blur-md px-3.5 py-3 shadow-[0_14px_34px_rgba(15,23,42,0.18)] cursor-pointer hover:border-[#60a5fa] transition-colors"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="inline-block w-2 h-2 rounded-full bg-[#2563eb] shrink-0" />
                <p className="text-[12.5px] font-extrabold text-[#0f172a] truncate">
                  {liveActivityBanner.actorName}{' '}
                  <span className="font-mono-code font-semibold text-[#64748b]">
                    ({liveActivityBanner.actorCode})
                  </span>
                </p>
              </div>
              <p className="mt-0.5 text-[12px] font-semibold text-[#1e293b] leading-snug">
                [{liveActivityBanner.moduleLabel}] {liveActivityBanner.actionText}
              </p>
              {liveActivityBanner.detail && (
                <p className="mt-0.5 text-[11px] text-[#64748b] line-clamp-1">
                  {liveActivityBanner.detail}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLiveActivityBanner(null);
              }}
              aria-label="Đóng thông báo"
              className="text-[#94a3b8] hover:text-[#475569] text-[12px] font-bold px-1 cursor-pointer"
            >
              ✕
            </button>
          </div>
        </div>
      </div>
    ) : null;

  const renderNotificationBell = (variant: 'default' | 'warm' = 'default') =>
    currentUser.role === 'admin' ? (
      <NotificationCenter
        currentUser={currentUser}
        items={activityFeed}
        unreadCount={unreadActivityCount}
        lastReadIso={lastReadNotifIso}
        variant={variant}
        onMarkAllRead={handleMarkAllNotificationsRead}
        onNavigateModule={handleNavigateModuleFromNotification}
        onSelectNotification={handleSelectNotification}
        onNotify={showToast}
      />
    ) : (
      <StaffReminderBell
        currentUser={currentUser}
        reminders={reminders}
        scheduleStore={scheduleStore}
        scheduleYear={scheduleYear}
        scheduleMonth={scheduleMonth}
        variant={variant}
        onToggleDone={handleCompleteReminderFromBanner}
        onPostpone={handlePostponeReminderFromBanner}
        onOpenReminders={() => handleSelectModuleFromShell('reminders')}
        onNotify={showToast}
      />
    );

  const handleSelectModuleFromShell = (targetModule: AppModule) => {
    if (!permissions.canAccessModule(targetModule)) {
      showToast('error', 'Tài khoản của bạn chưa được cấp quyền truy cập mục này.');
      return;
    }
    if (activeModule === 'orders' && targetModule !== 'orders') {
      void flushPendingTrackingEdits();
    }
    if (notificationFocusClearTimerRef.current !== null) {
      window.clearTimeout(notificationFocusClearTimerRef.current);
      notificationFocusClearTimerRef.current = null;
    }
    setNotificationFocus(null);
    handleNavigateModuleFromNotification(targetModule);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const handleGlobalShellRefresh = () => {
    if (activeModule === 'home') {
      setGoldRefreshSignal((n) => n + 1);
      void loadOrders();
      loadSummaryReport({ background: false });
      loadBonusData({ background: false });
      void loadCustomerCareData();
      return;
    }
    if (activeModule === 'summary') {
      void loadSummaryReport({ background: false });
      void loadOrders();
      return;
    }
    if (activeModule === 'bonus') {
      loadBonusData({ background: false });
      return;
    }
    if (activeModule === 'customer_care') {
      void loadCustomerCareData({ notifyOnError: true });
      return;
    }
    if (activeModule === 'orders') {
      void loadOrders({ notifyIfOffline: true });
      return;
    }
    if (activeModule === 'permissions') {
      void fetchAccountPermissionsFromCloud().then(setAccountPermissionsMap).catch(() => {});
      return;
    }
    void loadOrders();
  };

  const isGlobalSyncing =
    isSyncingOrders ||
    isSyncingReport ||
    isSyncingBonus ||
    isSyncingCustomerCare;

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
      id: 'kpi_tiktok',
      label: 'KPI Tiktok',
      icon: FolderSearch,
      titlePrefix: 'Báo cáo',
      titleAccent: 'KPI Tiktok',
    },
    {
      id: 'vong_kieng',
      label: 'Vòng/Kiềng',
      icon: Gem,
      titlePrefix: 'Báo cáo',
      titleAccent: 'Vòng/Kiềng',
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
      eyebrow: 'HUY THANH · HT23 · 102 QUANG TRUNG',
      title:
        activeTab === 'entry'
          ? 'Nhập đơn đặt hàng'
          : 'Theo dõi trạng thái đơn hàng',
    },
    summary: {
      eyebrow: 'HUY THANH · HT23 · 102 QUANG TRUNG',
      title: liveReportData.title,
    },
    bonus: {
      eyebrow: 'HUY THANH · HT23 · 102 QUANG TRUNG',
      title: activeBonusTabMeta.titlePrefix,
      titleAccent: activeBonusTabMeta.titleAccent,
    },
    schedule: {
      eyebrow: 'HUY THANH · HT23 · 102 QUANG TRUNG',
      title:
        permissions.canManageJewelerSchedule && scheduleSubMode === 'jeweler'
          ? 'Phân ca Thợ kim hoàn'
          : 'Lịch phân ca nhân viên',
      titleAccent:
        permissions.canManageJewelerSchedule && scheduleSubMode === 'jeweler'
          ? `(${JEWELER_STAFF.name} · ${JEWELER_STAFF.code})`
          : `(${scheduleStore.staff.length} nhân sự)`,
    },
    inventory: {
      eyebrow: 'HUY THANH · HT23 · 102 QUANG TRUNG',
      title: 'Kiểm kê hàng hóa',
    },
    promotions: {
      eyebrow: 'HUY THANH · HT23 · 102 QUANG TRUNG',
      title: 'CTKM, Hậu mãi, Quy định',
    },
    gold_calc: {
      eyebrow: 'HUY THANH · HT23 · 102 QUANG TRUNG',
      title: 'Tính trọng lượng & hao vàng',
    },
    contacts: {
      eyebrow: 'HUY THANH · HT23 · 102 QUANG TRUNG',
      title: 'Thông tin liên hệ',
    },
    file_archive: {
      eyebrow: 'HUY THANH · HT23 · 102 QUANG TRUNG',
      title: 'Lưu trữ file',
    },
    reminders: {
      eyebrow: 'HUY THANH · HT23 · 102 QUANG TRUNG',
      title: 'Nhắc nhở',
    },
    shift_close: {
      eyebrow: 'HUY THANH · HT23 · 102 QUANG TRUNG',
      title: 'Kết ca · Sổ quỹ & Báo cáo cuối ngày',
    },
    permissions: {
      eyebrow: 'HUY THANH · HT23 · QUẢN TRỊ HỆ THỐNG',
      title: 'Phân quyền tài khoản',
    },
    google_sheet: {
      eyebrow: 'HUY THANH · HT23 · QUẢN TRỊ HỆ THỐNG',
      title: 'Google Sheet cửa hàng',
    },
  };

  const activeHeaderMeta =
    activeModule !== 'home' && activeModule !== 'customer_care'
      ? headerConfig[activeModule]
      : null;

  return (
    <WorkspaceShell
      activeModule={activeModule}
      currentUser={currentUser}
      canManageAccounts={permissions.canManageAccounts}
      canAccessGoogleSheet={
        permissions.canManageAccounts ||
        permissions.canManageBonusReport ||
        permissions.canManageBonusSheetSync ||
        permissions.isAdmin
      }
      allowedModules={permissions.allowedModules}
      unreturnedOrderCount={unreturnedCount}
      activeReminderCount={activeReminderCountForUser}
      isSyncing={isGlobalSyncing}
      notificationBell={renderNotificationBell('default')}
      onSelectModule={handleSelectModuleFromShell}
      onPrefetchModule={preloadModuleChunk}
      onRefresh={handleGlobalShellRefresh}
      onOpenAccountManager={() => setAccountManagerOpen(true)}
      onOpenChangePassword={() => setChangePasswordOpen(true)}
      onLogout={() => void handleLogout()}
    >
      {/* Keep-Alive HomeView: stays mounted so switching back to Tổng quan is 0ms */}
      <div className={activeModule === 'home' ? 'flex-1 flex flex-col min-w-0 ht23-view-enter' : 'hidden'}>
        <HomeView
          orders={orders}
          birthdayCustomers={birthdayCustomers}
          reportData={liveReportData}
          scheduleStore={scheduleStore}
          scheduleYear={scheduleYear}
          scheduleMonth={scheduleMonth}
          bonusTotalReward={bonusTotalReward}
          goldRefreshSignal={goldRefreshSignal}
          reminders={reminders}
          staffOptions={reminderStaffOptions}
          onRemindersUpdated={setReminders}
          currentUser={currentUser}
          isAdmin={permissions.canManageReminders}
          onNotify={showToast}
          onSelectModule={handleSelectModuleFromShell}
          onPrefetchModule={preloadModuleChunk}
        />
      </div>

      {/* Keep-Alive CustomerCareView: mounted on first visit, then toggled instantaneously */}
      {visitedModules.includes('customer_care') && (
        <div className={activeModule === 'customer_care' ? 'flex-1 flex flex-col min-w-0 ht23-view-enter' : 'hidden'}>
          <Suspense fallback={<ModuleLoadingFallback />}>
            <CustomerCareView
              customers={birthdayCustomers}
              isSyncing={isSyncingCustomerCare}
              isAdmin={permissions.canManageCustomerCare}
              canImportExcel={permissions.canImportCustomerCareExcel}
              embeddedInShell
              onCommitCustomers={handleCommitBirthdayCustomers}
              onRefresh={() => void loadCustomerCareData({ notifyOnError: true })}
              onBackHome={() => handleSelectModuleFromShell('home')}
              onNotify={showToast}
            />
          </Suspense>
        </div>
      )}

      {/* Keep-Alive Standard Workspace Modules Shell */}
      <div
        className={
          activeModule !== 'home' && activeModule !== 'customer_care'
            ? `flex-1 bg-[#f4f7fb] text-[#0f172a] ${
                activeModule === 'orders' ? 'pb-22 md:pb-4' : 'pb-16 md:pb-4'
              }`
            : 'hidden'
        }
      >
        <div className="w-full px-2.5 sm:px-4 pt-2.5 sm:pt-3">
          {/* Top Page Header for Active Module */}
          <header className="flex items-center justify-between gap-1.5 sm:gap-3 mb-2 sm:mb-3">
              <div className="min-w-0 flex-1 flex items-center gap-1.5 sm:gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[9.5px] sm:text-[11px] md:text-[12px] font-semibold uppercase tracking-[0.04em] sm:tracking-[0.1em] text-[#64748b] leading-tight tabular-nums">
                    {activeHeaderMeta?.eyebrow}
                  </p>
                  <h1 className="mt-0.5 text-[14.5px] sm:text-[17px] md:text-[20px] font-extrabold tracking-[-0.02em] text-[#0f172a] leading-[1.2] sm:leading-tight">
                    {activeHeaderMeta?.title}
                    {activeHeaderMeta?.titleAccent && (
                      <span className="text-[#2563eb]"> {activeHeaderMeta.titleAccent}</span>
                    )}
                  </h1>
                </div>
              </div>

              {/* Right Module-Specific Actions */}
              <div className="flex items-center gap-1 sm:gap-2 shrink-0">

            {activeModule === 'summary' && permissions.canExportSummaryPdf && (
              <button
                type="button"
                onClick={() => setPdfExportModalOpen(true)}
                disabled={isExportingPdf}
                title="Chọn tháng hiện tại hoặc các tháng trước đó để xuất PDF"
                className="min-h-[32px] sm:min-h-[36px] inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-lg sm:rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] active:scale-[0.98] disabled:opacity-65 px-2 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-[12px] md:text-[12.5px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                {isExportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <FileDown className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{isExportingPdf ? 'Đang xuất...' : 'Xuất PDF'}</span>
              </button>
            )}

            {activeModule !== 'bonus' &&
              activeModule !== 'schedule' &&
              activeModule !== 'inventory' &&
              activeModule !== 'promotions' &&
              activeModule !== 'gold_calc' &&
              activeModule !== 'contacts' &&
              activeModule !== 'file_archive' &&
              activeModule !== 'reminders' &&
              activeModule !== 'shift_close' && (
              <button
                type="button"
                onClick={() => {
                  if (activeModule === 'summary') {
                    void loadSummaryReport({ background: false });
                    void loadOrders();
                  } else {
                    void loadOrders({ notifyIfOffline: true });
                  }
                }}
                disabled={activeModule === 'summary' ? isSyncingReport : isSyncingOrders}
                aria-label="Tải lại dữ liệu"
                title={
                  activeModule === 'summary'
                    ? 'Đồng bộ Báo cáo tổng hợp từ đám mây'
                    : 'Đồng bộ đơn đặt hàng từ đám mây'
                }
                className="min-h-[32px] sm:min-h-[36px] min-w-[32px] sm:min-w-[36px] sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-lg sm:rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[12px] md:text-[13px] font-semibold text-[#475569] active:bg-[#f1f5f9] shrink-0 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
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
                className="hidden md:inline-flex items-center gap-1 rounded-xl bg-[#e6edf7] border border-[#cbd5e1] p-1 shadow-xs shrink-0"
              >
                <button
                  type="button"
                  onClick={() => {
                    void flushPendingTrackingEdits();
                    setActiveTab('entry');
                  }}
                  className={`min-h-[36px] inline-flex items-center gap-2 rounded-lg px-4 py-1.5 text-[13px] lg:text-[13.5px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    activeTab === 'entry'
                      ? 'bg-[#2563eb] text-white shadow-sm'
                      : 'bg-white/75 text-[#334155] hover:bg-white hover:text-[#0f172a]'
                  }`}
                >
                  <FilePlus2 className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                  <span>Đơn đặt</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('tracking')}
                  className={`min-h-[36px] inline-flex items-center gap-2 rounded-lg px-4 py-1.5 text-[13px] lg:text-[13.5px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    activeTab === 'tracking'
                      ? 'bg-[#2563eb] text-white shadow-sm'
                      : 'bg-white/75 text-[#334155] hover:bg-white hover:text-[#0f172a]'
                  }`}
                >
                  <ClipboardList className="w-4 h-4 shrink-0" strokeWidth={2.2} />
                  <span>Theo dõi</span>
                  {unreturnedCount > 0 && (
                    <span
                      className={`inline-flex items-center justify-center min-w-[20px] h-[20px] px-1.5 rounded-full text-[11px] font-extrabold tabular-nums ${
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
                className="hidden md:inline-flex items-center gap-1 rounded-[10px] bg-[#edf1f7] p-1 shrink-0"
              >
                <button
                  type="button"
                  onClick={() => setSummarySubTab('overview')}
                  className={`inline-flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[12px] md:text-[12.5px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    summarySubTab === 'overview'
                      ? 'bg-[#2563eb] text-white shadow-sm'
                      : 'text-[#475569] hover:text-[#0f172a]'
                  }`}
                >
                  <BarChart2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Tổng quan</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSummarySubTab('staff_groups')}
                  className={`inline-flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[12px] md:text-[12.5px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    summarySubTab === 'staff_groups'
                      ? 'bg-[#2563eb] text-white shadow-sm'
                      : 'text-[#475569] hover:text-[#0f172a]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  <span>Nhóm hàng</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSummarySubTab('kpi')}
                  className={`inline-flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[12px] md:text-[12.5px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    summarySubTab === 'kpi'
                      ? 'bg-[#2563eb] text-white shadow-sm'
                      : 'text-[#475569] hover:text-[#0f172a]'
                  }`}
                >
                  <Target className="w-3.5 h-3.5 shrink-0" />
                  <span>Chỉ tiêu KPI</span>
                </button>
              </nav>
            )}
            {/* Desktop Tab Pill Switcher for Báo cáo thưởng */}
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
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] md:text-[12.5px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-[#2563eb] text-white shadow-xs'
                            : 'text-[#334155] hover:text-[#0f172a]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </nav>
              </div>
            )}

            {/* Top Action Pill Buttons for Lịch làm việc (Desktop & Tablet inline) */}
            {activeModule === 'schedule' && scheduleSubMode === 'staff' && (
              <div className="hidden sm:flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                <button
                  type="button"
                  onClick={() => setScheduleRegTrigger((c) => c + 1)}
                  className="min-h-[40px] inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#2563eb] via-[#4f46e5] to-[#7c3aed] hover:from-[#1d4ed8] hover:via-[#4338ca] hover:to-[#6d28d9] active:scale-[0.98] pl-2 pr-3.5 py-1.5 text-[12.5px] md:text-[13.5px] font-extrabold text-white shadow-[0_4px_12px_rgba(79,70,229,0.28)] transition-all cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-white/20 ring-1 ring-white/25 shrink-0">
                    <CalendarPlus className="w-4 h-4 text-white" />
                  </span>
                  <span className="flex flex-col items-start leading-tight">
                    <span>Đăng kí ca tuần</span>
                    <span className="text-[9.5px] font-semibold text-white/85">
                      Chọn ca S · C · OFF · FULL · P
                    </span>
                  </span>
                </button>

                {permissions.canManageScheduleStaff && !isScheduleLocked && (
                  <button
                    type="button"
                    onClick={() => setScheduleAddStaffTrigger((c) => c + 1)}
                    className="min-h-[34px] inline-flex items-center gap-1.5 rounded-full bg-[#2563eb] hover:bg-[#1d4ed8] px-3 py-1 text-[12px] md:text-[12.5px] font-bold text-white shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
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
                      className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] md:text-[12.5px] font-bold text-white shadow-xs transition-all whitespace-nowrap shrink-0 ${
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
                      className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] md:text-[12.5px] font-bold shadow-xs transition-all whitespace-nowrap shrink-0 ${
                        isScheduleLocked
                          ? 'bg-[#d97706] hover:bg-[#b45309] text-white cursor-pointer'
                          : 'border border-[#cbd5e1] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <Pencil className="w-3.5 h-3.5 shrink-0" />
                      <span>Sửa ca</span>
                    </button>

                    <button
                      type="button"
                      disabled={isScheduleLocked || isSavingSchedule}
                      onClick={() => void handleCancelEditSchedule()}
                      title="Hủy các chỉnh sửa ca chưa lưu và khóa lại"
                      className={`min-h-[34px] inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] md:text-[12.5px] font-bold shadow-xs transition-all whitespace-nowrap shrink-0 ${
                        isScheduleLocked
                          ? 'border border-[#e2e8f0] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                          : 'border border-[#cbd5e1] bg-white hover:bg-[#fef2f2] hover:border-[#fca5a5] hover:text-[#dc2626] text-[#475569] disabled:opacity-60 cursor-pointer'
                      }`}
                    >
                      <X className="w-3.5 h-3.5 shrink-0" />
                      <span>Hủy</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </header>

        {/* Mobile Action Bar for Lịch làm việc (ultra-compact, zero clipping or overflow) */}
        {activeModule === 'schedule' && scheduleSubMode === 'staff' && (
          <div className="sm:hidden mb-2 space-y-1.5">
            {permissions.canSaveOfficialSchedule && !(permissions.canManageScheduleStaff && !isScheduleLocked) ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setScheduleRegTrigger((c) => c + 1)}
                  className="flex-[1.35] min-w-0 h-8 inline-flex items-center justify-center gap-1 rounded-lg bg-gradient-to-r from-[#2563eb] via-[#4f46e5] to-[#7c3aed] active:scale-[0.98] px-2 text-[11px] font-extrabold text-white shadow-[0_2px_6px_rgba(79,70,229,0.22)] transition-transform cursor-pointer whitespace-nowrap"
                >
                  <CalendarPlus className="w-3.5 h-3.5 text-white shrink-0" />
                  <span>Đăng kí ca</span>
                </button>

                <button
                  type="button"
                  disabled={isSavingSchedule || isScheduleLocked}
                  onClick={() => void handleSaveOfficialSchedule()}
                  className={`flex-1 min-w-0 h-8 inline-flex items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-bold text-white shadow-xs whitespace-nowrap ${
                    isScheduleLocked
                      ? 'bg-[#15803d]/55 opacity-55 cursor-not-allowed'
                      : 'bg-[#15803d] active:bg-[#166534] disabled:opacity-60 cursor-pointer'
                  }`}
                >
                  <Check className="w-3 h-3 shrink-0" />
                  <span>
                    {isSavingSchedule
                      ? 'Lưu...'
                      : isScheduleLocked
                      ? 'Đã lưu'
                      : 'Lưu ca'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!isScheduleLocked || isSavingSchedule}
                  onClick={() => void handleUnlockSchedule()}
                  className={`flex-1 min-w-0 h-8 inline-flex items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-bold shadow-xs whitespace-nowrap ${
                    isScheduleLocked
                      ? 'bg-[#d97706] active:bg-[#b45309] text-white cursor-pointer'
                      : 'border border-[#cbd5e1] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                  }`}
                >
                  <Pencil className="w-3 h-3 shrink-0" />
                  <span>Sửa ca</span>
                </button>

                <button
                  type="button"
                  disabled={isScheduleLocked || isSavingSchedule}
                  onClick={() => void handleCancelEditSchedule()}
                  title="Hủy các chỉnh sửa ca chưa lưu và khóa lại"
                  className={`flex-[0.8] min-w-0 h-8 inline-flex items-center justify-center gap-0.5 rounded-lg px-1.5 text-[11px] font-bold shadow-xs whitespace-nowrap ${
                    isScheduleLocked
                      ? 'border border-[#e2e8f0] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                      : 'border border-[#cbd5e1] bg-white active:bg-[#fef2f2] active:border-[#fca5a5] text-[#475569] disabled:opacity-60 cursor-pointer'
                  }`}
                >
                  <X className="w-3 h-3 shrink-0" />
                  <span>Hủy</span>
                </button>
              </div>
            ) : (
              <>
                <div
                  className={`grid gap-1.5 ${
                    permissions.canManageScheduleStaff && !isScheduleLocked
                      ? 'grid-cols-2'
                      : 'grid-cols-1'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setScheduleRegTrigger((c) => c + 1)}
                    className="h-8 inline-flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-[#2563eb] via-[#4f46e5] to-[#7c3aed] active:scale-[0.98] px-2.5 text-[11.5px] font-extrabold text-white shadow-[0_2px_6px_rgba(79,70,229,0.22)] transition-transform cursor-pointer whitespace-nowrap"
                  >
                    <CalendarPlus className="w-3.5 h-3.5 text-white shrink-0" />
                    <span>Đăng kí ca</span>
                  </button>

                  {permissions.canManageScheduleStaff && !isScheduleLocked && (
                    <button
                      type="button"
                      onClick={() => setScheduleAddStaffTrigger((c) => c + 1)}
                      className="h-8 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#2563eb] active:bg-[#1d4ed8] px-2.5 text-[11.5px] font-bold text-white shadow-xs cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>Thêm NV</span>
                    </button>
                  )}
                </div>

                {permissions.canSaveOfficialSchedule && (
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      disabled={isSavingSchedule || isScheduleLocked}
                      onClick={() => void handleSaveOfficialSchedule()}
                      className={`h-8 inline-flex items-center justify-center gap-1 rounded-lg px-2 text-[11.5px] font-bold text-white shadow-xs whitespace-nowrap ${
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
                      className={`h-8 inline-flex items-center justify-center gap-1 rounded-lg px-2 text-[11.5px] font-bold shadow-xs whitespace-nowrap ${
                        isScheduleLocked
                          ? 'bg-[#d97706] active:bg-[#b45309] text-white cursor-pointer'
                          : 'border border-[#cbd5e1] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <Pencil className="w-3.5 h-3.5 shrink-0" />
                      <span>Sửa ca</span>
                    </button>

                    <button
                      type="button"
                      disabled={isScheduleLocked || isSavingSchedule}
                      onClick={() => void handleCancelEditSchedule()}
                      title="Hủy các chỉnh sửa ca chưa lưu và khóa lại"
                      className={`h-8 inline-flex items-center justify-center gap-1 rounded-lg px-2 text-[11.5px] font-bold shadow-xs whitespace-nowrap ${
                        isScheduleLocked
                          ? 'border border-[#e2e8f0] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                          : 'border border-[#cbd5e1] bg-white active:bg-[#fef2f2] active:border-[#fca5a5] text-[#475569] disabled:opacity-60 cursor-pointer'
                      }`}
                    >
                      <X className="w-3.5 h-3.5 shrink-0" />
                      <span>Hủy</span>
                    </button>
                  </div>
                )}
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
                      ? 'bg-[#2563eb] text-white shadow-xs'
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
                  ? 'bg-[#2563eb] text-white shadow-xs'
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
                  ? 'bg-[#2563eb] text-white shadow-xs'
                  : 'text-[#475569]'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>Nhóm hàng</span>
            </button>

            <button
              type="button"
              onClick={() => setSummarySubTab('kpi')}
              className={`flex-1 min-h-[34px] inline-flex items-center justify-center gap-1 rounded-[8px] px-2 py-1 text-[11.5px] font-bold whitespace-nowrap cursor-pointer ${
                summarySubTab === 'kpi'
                  ? 'bg-[#2563eb] text-white shadow-xs'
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
                  : void loadOrders({ notifyIfOffline: true })
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-[#fecdd3] px-3 py-1.5 text-[12px] md:text-[14px] font-semibold text-[#be123c] hover:bg-[#ffe4e6] cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Tải lại</span>
            </button>
          </div>
        )}

        {/* Active Module Content (Keep-Alive: visited modules remain mounted for instant 0ms switching) */}
        <main>
          <Suspense fallback={<ModuleLoadingFallback />}>
          {visitedModules.includes('orders') && (
            <div className={activeModule === 'orders' ? 'ht23-view-enter' : 'hidden'}>
              {visitedOrderTabs.includes('entry') && (
                <div className={activeTab === 'entry' ? 'ht23-view-enter' : 'hidden'}>
                  <OrderEntryView
                    orders={orders}
                    staffList={staffList}
                    isLoading={isLoadingOrders}
                    isSaving={isSavingOrder}
                    canEditOrder={permissions.canEditOrder}
                    canSelectAllStaff={permissions.canSelectAllStaff}
                    currentUserName={currentUser.name}
                    onSaveOrder={handleSaveOrder}
                    onRefresh={() => void loadOrders({ notifyIfOffline: true })}
                    onEditOrder={(order) => {
                      if (permissions.canEditOrder && canModifyOrderRecord(order)) {
                        setEditTarget(order);
                      }
                    }}
                    onDeleteOrder={(order) => {
                      if (permissions.canDeleteOrder && canModifyOrderRecord(order)) {
                        setDeleteTarget(order);
                      }
                    }}
                    onOpenImportModal={
                      permissions.canImportOrdersExcel
                        ? () => setOrderImportModalOpen(true)
                        : undefined
                    }
                  />
                </div>
              )}

              {visitedOrderTabs.includes('tracking') && (
                <div className={activeTab === 'tracking' ? 'ht23-view-enter' : 'hidden'}>
                  <OrderTrackingView
                    orders={orders}
                    staffList={staffList}
                    isLoading={isLoadingOrders}
                    isAdmin={permissions.isAdmin}
                    canEditOrder={permissions.canEditOrder}
                    canUpdateOrderStatus={permissions.canUpdateOrderStatus}
                    canEditAllOrders={permissions.canEditAllOrders}
                    currentUserName={currentUser.name}
                    isEditMode={isTrackingEditMode}
                    isSavingTracking={isSavingTracking}
                    onStartEditTracking={handleStartEditTracking}
                    onSaveTracking={() => void handleSaveTracking()}
                    onCancelEditTracking={handleCancelEditTracking}
                    onToggleHasGoods={handleToggleHasGoods}
                    onToggleReturned={handleToggleReturned}
                    onPartialReturn={(order) => {
                      if (
                        permissions.canUpdateOrderStatus &&
                        isTrackingEditMode &&
                        canModifyOrderRecord(order)
                      ) {
                        setPartialReturnTarget(order);
                      }
                    }}
                    onEditOrder={(order) => {
                      if (
                        permissions.canEditOrder &&
                        isTrackingEditMode &&
                        canModifyOrderRecord(order)
                      ) {
                        setEditTarget(order);
                      }
                    }}
                    onDeleteOrder={(order) => {
                      if (
                        permissions.canDeleteOrder &&
                        isTrackingEditMode &&
                        canModifyOrderRecord(order)
                      ) {
                        setDeleteTarget(order);
                      }
                    }}
                    focusRequest={notificationFocus}
                  />
                </div>
              )}
            </div>
          )}

          {visitedModules.includes('summary') && (
            <div className={activeModule === 'summary' ? 'ht23-view-enter' : 'hidden'}>
              {permissions.canImportSummaryReport && (
                <SheetImportBar
                  reportData={liveReportData}
                  orders={orders}
                  activeMonthId={summaryMonthId}
                  onSuccess={(msg) => showToast('success', msg)}
                  onError={(msg) => showToast('error', msg)}
                  onParsedTotalData={handleParsedTotalData}
                  onParsedTradeInData={handleParsedTradeInData}
                  onParsedTopItemsData={handleParsedTopItemsData}
                  onParsedInventoryData={handleParsedInventoryData}
                  onAfterImport={async () => {
                    await loadBonusData({ background: true });
                  }}
                />
              )}
              <SummaryReportView
                reportData={liveReportData}
                orders={orders}
                activeSubTab={summarySubTab}
                bonusData={bonusData}
                isAdmin={permissions.canEditSummaryConfig}
                canUseAiAnalysis={permissions.canUseSummaryAiAnalysis}
                activeMonthId={summaryMonthId}
                availableMonths={availableSummaryMonths}
                onChangeMonth={handleChangeSummaryMonth}
                onSaveReportUpdates={handleSaveSummaryReport}
                isSavingReport={isSavingReport}
                isSyncingDriveKpi={isSyncingDriveKpi}
                onRefreshDriveKpi={() =>
                  void syncDriveKpiCounts(liveReportData.kpiChecklist, {
                    forceRefresh: true,
                    notify: true,
                  })
                }
                focusRequest={notificationFocus}
              />
            </div>
          )}

          {visitedModules.includes('bonus') && (
            <div className={activeModule === 'bonus' ? 'ht23-view-enter' : 'hidden'}>
              <BonusReportView
                activeSubTab={bonusSubTab}
                bonusData={displayedBonusData}
                activeMonthId={bonusMonthId}
                availableMonths={availableBonusMonths}
                onChangeMonth={(mId) => void handleChangeBonusMonth(mId)}
                isLoadingMonth={isLoadingBonusMonth}
                kpiChecklist={liveReportData.kpiChecklist}
                kpiMonthId={summaryMonthId}
                isSavingKpiTargets={isSavingReport}
                onSaveKpiChecklist={
                  permissions.canEditSummaryConfig || permissions.canManageBonusReport
                    ? async (nextChecklist) => {
                        const baseNextReport = {
                          ...liveReportData,
                          kpiChecklist: nextChecklist,
                          lastSyncedAt: new Date().toISOString(),
                        };
                        const nextReport =
                          summaryMonthId === getCurrentMonthIdVN()
                            ? applyDriveKpiCountsToReport(
                                baseNextReport,
                                loadCachedDriveKpiCounts()
                              )
                            : baseNextReport;
                        await handleSaveSummaryReport(
                          nextReport,
                          `Đã cập nhật Target KPI (${formatMonthLabelVN(summaryMonthId)}) và áp dụng cho Báo cáo thưởng.`
                        );
                      }
                    : undefined
                }
                isAdmin={permissions.canManageBonusReport}
                canSelectAllStaff={permissions.canSelectAllStaff}
                currentUserName={currentUser.name}
                currentUserCode={currentUser.code}
                staffOptions={dynamicSalesStaffNames}
                onUpdateBonusData={handleUpdateBonusData}
                onRefreshBonus={() =>
                  void loadBonusData({
                    background: false,
                    targetMonthId: bonusMonthId,
                    forceRefresh: true,
                  })
                }
                isSyncingSheet={isSyncingBonus}
                isSavingSheetConfig={isSavingBonusSheetConfig}
                defaultGoogleSheetUrl={bonusGoogleSheetUrl}
                onToggleMonthSync={
                  permissions.canManageBonusSheetSync
                    ? () => void handleToggleBonusMonthSync(bonusMonthId)
                    : undefined
                }
                onSaveMonthSheetUrl={
                  permissions.canManageBonusSheetSync
                    ? (url) => handleSaveBonusMonthSheetUrl(bonusMonthId, url)
                    : undefined
                }
                addModalTrigger={bonusAddTrigger}
                onNotify={showToast}
                focusRequest={notificationFocus}
              />
            </div>
          )}

          {visitedModules.includes('schedule') && (
            <div className={activeModule === 'schedule' ? 'ht23-view-enter' : 'hidden'}>
              <WorkScheduleView
                store={effectiveScheduleStore}
                selectedYear={scheduleYear}
                selectedMonth={scheduleMonth}
                onChangeMonthYear={handleChangeScheduleMonthYear}
                isAdmin={permissions.canEditOfficialShift}
                canSelectAllStaff={permissions.canSelectAllStaff}
                canUseScheduleAi={permissions.canUseScheduleAi}
                canViewLeaveReport={permissions.canViewLeaveReport}
                canManageJewelerSchedule={permissions.canManageJewelerSchedule}
                canExportScheduleExcel={permissions.canExportScheduleExcel}
                isScheduleLocked={isScheduleLocked}
                onRequestUnlockSchedule={handleUnlockSchedule}
                currentUserCode={currentUser.code}
                currentUserName={currentUser.name}
                onUpdateStore={handleUpdateScheduleStore}
                openRegisterTrigger={scheduleRegTrigger}
                openAddStaffTrigger={scheduleAddStaffTrigger}
                scheduleSubMode={scheduleSubMode}
                onChangeScheduleSubMode={setScheduleSubMode}
                onNotify={showToast}
                focusRequest={notificationFocus}
              />
            </div>
          )}

          {visitedModules.includes('inventory') && (
            <div className={activeModule === 'inventory' ? 'ht23-view-enter' : 'hidden'}>
              <InventoryCheckView
                currentUser={currentUser}
                canImportExcel={permissions.canImportInventoryExcel}
                isActive={activeModule === 'inventory'}
                onNotify={showToast}
              />
            </div>
          )}

          {visitedModules.includes('promotions') && (
            <div className={activeModule === 'promotions' ? 'ht23-view-enter' : 'hidden'}>
              <PromotionsView
                currentUser={currentUser}
                isAdmin={permissions.canManagePromotions}
                onNotify={showToast}
                focusRequest={notificationFocus}
              />
            </div>
          )}

          {visitedModules.includes('gold_calc') && (
            <div className={activeModule === 'gold_calc' ? 'ht23-view-enter' : 'hidden'}>
              <GoldCalculatorView onNotify={showToast} />
            </div>
          )}

          {visitedModules.includes('contacts') && (
            <div className={activeModule === 'contacts' ? 'ht23-view-enter' : 'hidden'}>
              <ContactsView
                currentUser={currentUser}
                canManageContacts={permissions.canManageContacts}
                onNotify={showToast}
                focusRequest={notificationFocus}
              />
            </div>
          )}

          {visitedModules.includes('file_archive') && (
            <div className={activeModule === 'file_archive' ? 'ht23-view-enter' : 'hidden'}>
              <FileArchiveView
                currentUser={currentUser}
                canManageAll={permissions.canManageFileArchive}
                onNotify={showToast}
                focusRequest={notificationFocus}
              />
            </div>
          )}

          {visitedModules.includes('reminders') && (
            <div className={activeModule === 'reminders' ? 'ht23-view-enter' : 'hidden'}>
              <RemindersView
                reminders={reminders}
                currentUser={currentUser}
                isAdmin={permissions.canManageReminders}
                staffOptions={reminderStaffOptions}
                scheduleStore={scheduleStore}
                scheduleYear={scheduleYear}
                scheduleMonth={scheduleMonth}
                onRemindersUpdated={setReminders}
                onNotify={showToast}
                focusRequest={notificationFocus}
              />
            </div>
          )}

          {visitedModules.includes('shift_close') && (
            <div className={activeModule === 'shift_close' ? 'ht23-view-enter' : 'hidden'}>
              <ShiftCloseView
                currentUser={currentUser}
                canExportFunds={permissions.canExportShiftCloseFunds}
                canEditPastMonths={permissions.canEditPastShiftCloseMonths}
                canManageSheetSync={permissions.canManageShiftCloseSheetSync}
                onNotify={showToast}
                focusRequest={notificationFocus}
              />
            </div>
          )}

          {(permissions.canManageAccounts ||
            permissions.canManageBonusReport ||
            permissions.canManageBonusSheetSync ||
            permissions.isAdmin) &&
            visitedModules.includes('google_sheet') && (
              <div className={activeModule === 'google_sheet' ? 'ht23-view-enter' : 'hidden'}>
                <GoogleSheetView
                  sheetUrl={bonusGoogleSheetUrl}
                  onSaveSheetUrl={handleSaveBonusGoogleSheetUrl}
                />
              </div>
            )}

          {permissions.canManageAccounts && visitedModules.includes('permissions') && (
            <div className={activeModule === 'permissions' ? 'ht23-view-enter' : 'hidden'}>
              <PermissionsManagementView
                currentUser={currentUser}
                accounts={managedAccounts}
                permissionsMap={accountPermissionsMap}
                initialSelectedCode={permissionsFocusCode}
                onClearInitialSelectedCode={() => setPermissionsFocusCode(null)}
                onPermissionsMapChanged={setAccountPermissionsMap}
                onAccountsChanged={setManagedAccounts}
                onOpenAccountManager={() => setAccountManagerOpen(true)}
                onNotify={showToast}
              />
            </div>
          )}
          </Suspense>
        </main>
        </div>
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
                void flushPendingTrackingEdits();
                setActiveTab('entry');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className={`min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl text-[14.5px] font-extrabold transition-all cursor-pointer ${
                activeTab === 'entry'
                  ? 'bg-[#2563eb] text-white shadow-md'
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
                  ? 'bg-[#2563eb] text-white shadow-md'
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
                      : 'bg-[#dbeafe] text-[#1d4ed8]'
                  }`}
                >
                  {unreturnedCount}
                </span>
              )}
            </button>
          </div>
        </nav>
      )}

      {/* Account & Password Modals (lazy-loaded only when opened) */}
      <Suspense fallback={null}>
        {permissions.canManageAccounts && accountManagerOpen && (
          <AccountManagementModal
            open={accountManagerOpen}
            currentUser={currentUser}
            storeStaff={scheduleStore.staff}
            onClose={() => setAccountManagerOpen(false)}
            onNotify={showToast}
            onOpenPermissionsForAccount={(code) => {
              setPermissionsFocusCode(code);
              handleSelectModuleFromShell('permissions');
            }}
            onDirectoryChanged={handleAccountDirectoryChanged}
          />
        )}

        {changePasswordOpen && (
          <ChangePasswordModal
            open={changePasswordOpen}
            onClose={() => setChangePasswordOpen(false)}
            onNotify={showToast}
          />
        )}

        {/* Order & Report Modals */}
        {permissions.canImportOrdersExcel && orderImportModalOpen && (
          <OrderDataImportModal
            isOpen={orderImportModalOpen}
            existingOrders={orders}
            staffList={staffList}
            canSelectAllStaff={permissions.canSelectAllStaff}
            currentUserName={currentUser.name}
            onClose={() => setOrderImportModalOpen(false)}
            onError={(msg) => showToast('error', msg)}
            onCommitOrders={handleCommitImportedOrders}
          />
        )}

        {partialReturnTarget && (
          <PartialReturnModal
            order={partialReturnTarget}
            onClose={() => setPartialReturnTarget(null)}
            onConfirm={handleConfirmPartialReturn}
          />
        )}

        {editTarget && (
          <EditOrderModal
            order={editTarget}
            staffList={staffList}
            canSelectAllStaff={permissions.canSelectAllStaff}
            currentUserName={currentUser.name}
            onClose={() => setEditTarget(null)}
            onSave={handleSaveEditOrder}
          />
        )}

        {deleteTarget && (
          <DeleteConfirmModal
            order={deleteTarget}
            onClose={() => setDeleteTarget(null)}
            onConfirm={handleConfirmDeleteOrder}
          />
        )}

        {permissions.canExportSummaryPdf && pdfExportModalOpen && (
          <MultiMonthPdfExportModal
            open={pdfExportModalOpen}
            activeMonthId={summaryMonthId}
            availableMonths={availableSummaryMonths}
            isExporting={isExportingPdf}
            onClose={() => setPdfExportModalOpen(false)}
            onConfirmExport={handleExportPdfForMonth}
          />
        )}
      </Suspense>

      {renderLiveActivityBanner()}

      {currentUser.role !== 'admin' && (
        <ReminderAlertBanner
          alerts={activeReminderAlerts}
          todayIso={getVNNowParts().todayIso}
          onComplete={handleCompleteReminderFromBanner}
          onPostpone={handlePostponeReminderFromBanner}
          onOpenReminders={() => handleSelectModuleFromShell('reminders')}
          onDismiss={(alertKey) =>
            setActiveReminderAlerts((prev) => prev.filter((a) => a.alertKey !== alertKey))
          }
          onDismissAll={() => setActiveReminderAlerts([])}
        />
      )}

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
    </WorkspaceShell>
  );
}
