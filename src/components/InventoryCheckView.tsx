import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  Loader2,
  Minus,
  Package,
  Plus,
  QrCode,
  RotateCcw,
  ScanBarcode,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  markCloudConnectionHealthy,
  reportCloudConnectionError,
  useCloudReconnectEpoch,
} from '../services/cloudConnection';
import type { AuthUser } from '../types/auth';
import type {
  InventoryCheckOverride,
  InventoryDatasetMeta,
  InventoryItem,
  ScanLogEntry,
} from '../types/inventory';
import {
  clearAllInventoryStorage,
  clearSavedInventoryDataset,
  exportInventoryToExcel,
  extractScannedBarcode,
  fetchDefaultInventoryCsv,
  formatNowVN,
  getDiscrepancyDiff,
  getDiscrepancyType,
  loadInventoryCheckOverrides,
  loadInventoryExtraItems,
  loadSavedInventoryDataset,
  loadSavedInventoryDatasetRevision,
  parseInventoryUploadedFile,
  resetInventorySessionToCloud,
  saveInventoryCheckOverrides,
  saveInventoryChecksToCloud,
  saveInventoryExtraItems,
  saveSavedInventoryDataset,
  saveSavedInventoryDatasetRevision,
  subscribeInventoryFromCloud,
  uploadInventoryDatasetToCloud,
} from '../services/inventoryApi';
import { formatVND } from '../services/sheetsApi';
import { playScanSound, unlockScanAudio } from '../services/scanSound';
import { publishActivityNotification } from '../services/activityNotificationApi';
import { QrScannerModal } from './QrScannerModal';

interface InventoryCheckViewProps {
  currentUser: AuthUser;
  canImportExcel?: boolean;
  isActive?: boolean;
  onNotify?: (type: 'success' | 'error', message: string) => void;
}

type InventoryTab = 'scan' | 'reconcile';
type ScanListFilter = 'all' | 'unscanned' | 'matched' | 'discrepancy';
type ReconcileFilter = 'all_issues' | 'unscanned' | 'qty_diff' | 'extra' | 'matched';

const PAGE_SIZE = 50;

let defaultInventoryMemoryCache: {
  items: InventoryItem[];
  meta: InventoryDatasetMeta;
} | null = null;

function createFallbackInventoryMeta(): InventoryDatasetMeta {
  return {
    title: 'TỒN KHO HÀNG HOÁ',
    fileName: 'KIỂM HÀNG HT23 (Mặc định)',
    reportDate: 'Ngày 08/11/2026',
    warehouseCode: '23',
    warehouseName: 'HT 23',
    importedAt: formatNowVN(),
  };
}

export const InventoryCheckView: React.FC<InventoryCheckViewProps> = ({
  currentUser,
  canImportExcel = false,
  isActive = true,
  onNotify,
}) => {
  const initialDatasetRef = useRef<{
    items: InventoryItem[];
    meta: InventoryDatasetMeta;
    mode: 'default' | 'custom';
    hydrated: boolean;
  } | null>(null);
  if (initialDatasetRef.current === null) {
    const saved = loadSavedInventoryDataset();
    if (saved && saved.items.length > 0) {
      initialDatasetRef.current = {
        items: saved.items,
        meta: saved.meta,
        mode: 'custom',
        hydrated: true,
      };
    } else if (defaultInventoryMemoryCache && defaultInventoryMemoryCache.items.length > 0) {
      initialDatasetRef.current = {
        items: defaultInventoryMemoryCache.items,
        meta: defaultInventoryMemoryCache.meta,
        mode: 'default',
        hydrated: true,
      };
    } else {
      initialDatasetRef.current = {
        items: [],
        meta: createFallbackInventoryMeta(),
        mode: 'default',
        hydrated: false,
      };
    }
  }
  const initialDataset = initialDatasetRef.current;

  const [activeTab, setActiveTab] = useState<InventoryTab>('scan');
  const [baseItems, setBaseItems] = useState<InventoryItem[]>(() => initialDataset.items);
  const [meta, setMeta] = useState<InventoryDatasetMeta>(() => initialDataset.meta);
  const [isLoading, setIsLoading] = useState(() => !initialDataset.hydrated);

  const [checkOverrides, setCheckOverrides] = useState<
    Record<string, InventoryCheckOverride>
  >(() => loadInventoryCheckOverrides());
  const [extraItems, setExtraItems] = useState<InventoryItem[]>(() =>
    loadInventoryExtraItems()
  );

  // Filters & Pagination
  const [scanFilter, setScanFilter] = useState<ScanListFilter>('all');
  const [reconcileFilter, setReconcileFilter] = useState<ReconcileFilter>('all_issues');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLoai, setSelectedLoai] = useState<string>('all');
  const [selectedNhomGia, setSelectedNhomGia] = useState<string>('all');
  const [page, setPage] = useState(1);

  // Quick scan bar
  const [quickBarcode, setQuickBarcode] = useState('');
  const [recentLogs, setRecentLogs] = useState<ScanLogEntry[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [duplicateAlert, setDuplicateAlert] = useState<{
    code: string;
    itemName: string;
    scannedAt: string;
  } | null>(null);

  // Modals & compact mobile toggles
  const [editItemTarget, setEditItemTarget] = useState<InventoryItem | null>(null);
  const [editSlKiem, setEditSlKiem] = useState('1');
  const [editNote, setEditNote] = useState('');
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [showCategoryTableMobile, setShowCategoryTableMobile] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const checkOverridesRef = useRef(checkOverrides);
  const extraItemsRef = useRef(extraItems);
  const baseItemsRef = useRef(baseItems);
  const metaRef = useRef(meta);
  const datasetModeRef = useRef<'default' | 'custom'>(initialDataset.mode);
  const datasetRevisionRef = useRef<number | null>(loadSavedInventoryDatasetRevision());
  const pendingDeletedChecksRef = useRef<Set<string>>(new Set());
  const pendingDeletedExtrasRef = useRef<Set<string>>(new Set());

  // Auto-close barcode camera modal when switching to another module (keep-alive safety)
  useEffect(() => {
    if (!isActive && scannerOpen) {
      setScannerOpen(false);
    }
  }, [isActive, scannerOpen]);
  const syncTimerRef = useRef<number | null>(null);
  const cloudSyncChainRef = useRef<Promise<void>>(Promise.resolve());
  const syncGenerationRef = useRef(0);
  const onNotifyRef = useRef(onNotify);
  const hadPendingSyncErrorRef = useRef(false);
  const cloudReconnectEpoch = useCloudReconnectEpoch();

  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  useEffect(() => {
    checkOverridesRef.current = checkOverrides;
    saveInventoryCheckOverrides(checkOverrides);
  }, [checkOverrides]);

  useEffect(() => {
    extraItemsRef.current = extraItems;
    saveInventoryExtraItems(extraItems);
  }, [extraItems]);

  useEffect(() => {
    baseItemsRef.current = baseItems;
  }, [baseItems]);

  useEffect(() => {
    metaRef.current = meta;
  }, [meta]);

  const queueCloudChecksFlush = useCallback(
    (generation: number) => {
      const deletedCheckBarcodes = Array.from(pendingDeletedChecksRef.current);
      const deletedExtraBarcodes = Array.from(pendingDeletedExtrasRef.current);
      pendingDeletedChecksRef.current.clear();
      pendingDeletedExtrasRef.current.clear();

      cloudSyncChainRef.current = cloudSyncChainRef.current.then(async () => {
        if (generation !== syncGenerationRef.current) return;
        const res = await saveInventoryChecksToCloud({
          checkOverrides: checkOverridesRef.current,
          extraItems: extraItemsRef.current,
          meta: metaRef.current,
          datasetMode: datasetModeRef.current,
          customBaseItems:
            datasetModeRef.current === 'custom' ? baseItemsRef.current : undefined,
          expectedDatasetRevision: datasetRevisionRef.current,
          deletedCheckBarcodes,
          deletedExtraBarcodes,
          userInfo: { code: currentUser.code, name: currentUser.name },
        });
        if (generation !== syncGenerationRef.current) return;
        if (res.synced) {
          hadPendingSyncErrorRef.current = false;
          if (res.datasetRevision) {
            datasetRevisionRef.current = res.datasetRevision;
            saveSavedInventoryDatasetRevision(res.datasetRevision);
          }
          markCloudConnectionHealthy();
          return;
        }
        for (const bc of deletedCheckBarcodes) {
          pendingDeletedChecksRef.current.add(bc);
        }
        for (const bc of deletedExtraBarcodes) {
          pendingDeletedExtrasRef.current.add(bc);
        }
        if (res.conflict) {
          onNotifyRef.current?.(
            'error',
            res.errorMessage || 'Phiên kiểm kê vừa thay đổi trên thiết bị khác. Đang tải lại...'
          );
        } else {
          hadPendingSyncErrorRef.current = true;
          reportCloudConnectionError(
            new Error(res.errorMessage || res.reason || 'sync-failed'),
            res.errorMessage || 'Chưa đồng bộ được kiểm kê lên đám mây.'
          );
        }
      });
      return cloudSyncChainRef.current;
    },
    [currentUser.code, currentUser.name]
  );

  const scheduleChecksCloudSync = useCallback(
    (options?: {
      deletedCheckBarcode?: string;
      deletedExtraBarcode?: string;
      immediate?: boolean;
    }) => {
      if (options?.deletedCheckBarcode) {
        pendingDeletedChecksRef.current.add(options.deletedCheckBarcode);
      }
      if (options?.deletedExtraBarcode) {
        pendingDeletedExtrasRef.current.add(options.deletedExtraBarcode);
      }
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      const generation = syncGenerationRef.current;
      if (options?.immediate) {
        void queueCloudChecksFlush(generation);
        return;
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        void queueCloudChecksFlush(generation);
      }, 400);
    },
    [queueCloudChecksFlush]
  );

  // Flush any pending debounced scan on unmount
  useEffect(() => {
    return () => {
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
        void queueCloudChecksFlush(syncGenerationRef.current);
      }
    };
  }, [queueCloudChecksFlush]);

  // Automatically flush pending local scans once cloud connection is restored
  useEffect(() => {
    if (cloudReconnectEpoch > 0 && hadPendingSyncErrorRef.current) {
      scheduleChecksCloudSync({ immediate: true });
    }
  }, [cloudReconnectEpoch, scheduleChecksCloudSync]);

  // Load initial local cache / default CSV immediately and subscribe to live Firestore cloud inventory sync
  useEffect(() => {
    let cancelled = false;
    let unsubscribeCloud: (() => void) | null = null;

    const loadInitial = async () => {
      if (initialDataset.hydrated) {
        setIsLoading(false);
        return;
      }
      setIsLoading(true);
      try {
        const res = await fetchDefaultInventoryCsv();
        defaultInventoryMemoryCache = res;
        if (!cancelled) {
          datasetModeRef.current = 'default';
          baseItemsRef.current = res.items;
          metaRef.current = res.meta;
          setBaseItems(res.items);
          setMeta(res.meta);
        }
      } catch (err) {
        if (!cancelled) {
          onNotifyRef.current?.(
            'error',
            err instanceof Error ? err.message : 'Không thể tải danh mục tồn kho mặc định.'
          );
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void loadInitial();

    unsubscribeCloud = subscribeInventoryFromCloud(
      (snapshot) => {
        if (cancelled) return;
        markCloudConnectionHealthy();
        if (!snapshot) return;

        const prevRev = datasetRevisionRef.current;
        const isNewDatasetSession = prevRev !== null && prevRev !== snapshot.datasetRevision;
        datasetRevisionRef.current = snapshot.datasetRevision;
        saveSavedInventoryDatasetRevision(snapshot.datasetRevision);

        if (snapshot.datasetMode === 'custom' && snapshot.baseItems && snapshot.baseItems.length > 0) {
          datasetModeRef.current = 'custom';
          baseItemsRef.current = snapshot.baseItems;
          metaRef.current = snapshot.meta;
          setBaseItems(snapshot.baseItems);
          setMeta(snapshot.meta);
          saveSavedInventoryDataset(snapshot.baseItems, snapshot.meta);
        } else if (snapshot.datasetMode === 'default') {
          const wasCustom = datasetModeRef.current !== 'default';
          datasetModeRef.current = 'default';
          metaRef.current = snapshot.meta;
          setMeta(snapshot.meta);
          clearSavedInventoryDataset();
          if (wasCustom || baseItemsRef.current.length === 0) {
            void fetchDefaultInventoryCsv()
              .then((res) => {
                if (cancelled || datasetModeRef.current !== 'default') return;
                baseItemsRef.current = res.items;
                setBaseItems(res.items);
              })
              .catch(() => {
                // ignore transient fetch errors
              });
          }
        }

        if (isNewDatasetSession) {
          if (syncTimerRef.current !== null) {
            window.clearTimeout(syncTimerRef.current);
            syncTimerRef.current = null;
          }
          pendingDeletedChecksRef.current.clear();
          pendingDeletedExtrasRef.current.clear();
          checkOverridesRef.current = snapshot.checkOverrides;
          extraItemsRef.current = snapshot.extraItems;
          setCheckOverrides(snapshot.checkOverrides);
          setExtraItems(snapshot.extraItems);
          setRecentLogs([]);
          setEditItemTarget(null);
          return;
        }

        const hasPendingLocalWrite =
          syncTimerRef.current !== null ||
          pendingDeletedChecksRef.current.size > 0 ||
          pendingDeletedExtrasRef.current.size > 0;

        if (!hasPendingLocalWrite) {
          checkOverridesRef.current = snapshot.checkOverrides;
          extraItemsRef.current = snapshot.extraItems;
          setCheckOverrides(snapshot.checkOverrides);
          setExtraItems(snapshot.extraItems);
          return;
        }

        // Preserve un-flushed local scans/deletions while absorbing other staff updates
        const mergedChecks: Record<string, InventoryCheckOverride> = {
          ...snapshot.checkOverrides,
        };
        for (const deletedBc of pendingDeletedChecksRef.current) {
          delete mergedChecks[deletedBc];
        }
        for (const [bc, localOv] of Object.entries(checkOverridesRef.current)) {
          if (pendingDeletedChecksRef.current.has(bc)) continue;
          const cloudOv = mergedChecks[bc];
          if (!cloudOv || localOv.updatedAt >= cloudOv.updatedAt) {
            mergedChecks[bc] = localOv;
          }
        }
        checkOverridesRef.current = mergedChecks;
        setCheckOverrides(mergedChecks);

        const mergedExtrasMap = new Map<string, InventoryItem>();
        for (const item of snapshot.extraItems) {
          if (!pendingDeletedExtrasRef.current.has(item.barcode)) {
            mergedExtrasMap.set(item.barcode, item);
          }
        }
        for (const localItem of extraItemsRef.current) {
          if (!pendingDeletedExtrasRef.current.has(localItem.barcode)) {
            mergedExtrasMap.set(localItem.barcode, localItem);
          }
        }
        const mergedExtras = Array.from(mergedExtrasMap.values());
        extraItemsRef.current = mergedExtras;
        setExtraItems(mergedExtras);
      },
      (err) => {
        if (!cancelled) {
          reportCloudConnectionError(
            err,
            'Không thể kết nối đồng bộ Kiểm kê hàng hóa với đám mây.'
          );
        }
      }
    );

    return () => {
      cancelled = true;
      unsubscribeCloud?.();
    };
  }, [cloudReconnectEpoch]);

  // Merged list with local scan counts & overrides
  const mergedItems = useMemo<InventoryItem[]>(() => {
    return baseItems.map((item) => {
      const ov = item.barcode ? checkOverrides[item.barcode] : undefined;
      if (!ov) return item;
      return {
        ...item,
        checked: ov.slKiem > 0,
        slKiem: ov.slKiem,
        nguoiKiem: ov.nguoiKiem,
        thoiGianKiem: ov.thoiGianKiem,
        ghiChuKiem: ov.ghiChuKiem,
      };
    });
  }, [baseItems, checkOverrides]);

  // Fast O(1) lookup by barcode for instant QR/Barcode scanning
  const barcodeIndex = useMemo(() => {
    const map = new Map<string, InventoryItem>();
    for (const item of mergedItems) {
      if (item.barcode && !map.has(item.barcode)) {
        map.set(item.barcode, item);
      }
    }
    return map;
  }, [mergedItems]);

  // Dropdown options
  const loaiOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of mergedItems) {
      if (item.loai) set.add(item.loai);
    }
    return Array.from(set).sort();
  }, [mergedItems]);

  const nhomGiaOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of mergedItems) {
      if (item.nhomGia) set.add(item.nhomGia);
    }
    return Array.from(set).sort();
  }, [mergedItems]);

  // Overall reconciliation metrics & per-category breakdown
  const { stats, categorySummary } = useMemo(() => {
    let matchedCount = 0;
    let unscannedCount = 0;
    let qtyDiffCount = 0;
    let scannedItemCount = 0;
    let totalExcelQty = 0;
    let totalScannedQty = 0;
    let totalTlv = 0;
    let matchedTlv = 0;
    let unscannedTlv = 0;

    const byLoai = new Map<
      string,
      {
        loai: string;
        total: number;
        matched: number;
        unscanned: number;
        qtyDiff: number;
        totalTlv: number;
        unscannedTlv: number;
      }
    >();

    for (const item of mergedItems) {
      const t = getDiscrepancyType(item);
      totalExcelQty += item.soLuong;
      totalScannedQty += item.slKiem;
      totalTlv += item.tlv;

      const loaiKey = item.loai || 'KHÁC';
      let cat = byLoai.get(loaiKey);
      if (!cat) {
        cat = {
          loai: loaiKey,
          total: 0,
          matched: 0,
          unscanned: 0,
          qtyDiff: 0,
          totalTlv: 0,
          unscannedTlv: 0,
        };
        byLoai.set(loaiKey, cat);
      }
      cat.total += 1;
      cat.totalTlv += item.tlv;

      if (t === 'matched') {
        matchedCount += 1;
        scannedItemCount += 1;
        matchedTlv += item.tlv;
        cat.matched += 1;
      } else if (t === 'unscanned') {
        unscannedCount += 1;
        unscannedTlv += item.tlv;
        cat.unscanned += 1;
        cat.unscannedTlv += item.tlv;
      } else {
        qtyDiffCount += 1;
        scannedItemCount += 1;
        cat.qtyDiff += 1;
      }
    }

    const extraCount = extraItems.length;
    const extraQty = extraItems.reduce((s, i) => s + (i.slKiem || 1), 0);
    const totalCount = mergedItems.length;
    const totalIssues = unscannedCount + qtyDiffCount + extraCount;
    const pct =
      totalCount > 0 ? Math.round((scannedItemCount / totalCount) * 1000) / 10 : 0;

    const categoryList = Array.from(byLoai.values()).sort(
      (a, b) => b.unscanned + b.qtyDiff - (a.unscanned + a.qtyDiff) || b.total - a.total
    );

    return {
      stats: {
        totalCount,
        totalExcelQty,
        totalScannedQty: totalScannedQty + extraQty,
        scannedItemCount,
        matchedCount,
        unscannedCount,
        qtyDiffCount,
        extraCount,
        totalDiscrepancyCount: qtyDiffCount + extraCount,
        totalIssues,
        totalTlv,
        matchedTlv,
        unscannedTlv,
        pct,
      },
      categorySummary: categoryList,
    };
  }, [mergedItems, extraItems]);

  // Filtered rows depending on active tab
  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    let sourceList: InventoryItem[];
    if (activeTab === 'reconcile') {
      if (reconcileFilter === 'extra') {
        sourceList = extraItems;
      } else if (reconcileFilter === 'all_issues') {
        const issuesFromExcel = mergedItems.filter(
          (i) => getDiscrepancyType(i) !== 'matched'
        );
        // Put extra & qty_diff right at the top so discrepancies stand out immediately
        const qtyDiffs = issuesFromExcel.filter((i) => {
          const t = getDiscrepancyType(i);
          return t === 'shortage' || t === 'overage';
        });
        const unscanned = issuesFromExcel.filter(
          (i) => getDiscrepancyType(i) === 'unscanned'
        );
        sourceList = [...extraItems, ...qtyDiffs, ...unscanned];
      } else if (reconcileFilter === 'qty_diff') {
        sourceList = mergedItems.filter((i) => {
          const t = getDiscrepancyType(i);
          return t === 'shortage' || t === 'overage';
        });
      } else if (reconcileFilter === 'unscanned') {
        sourceList = mergedItems.filter(
          (i) => getDiscrepancyType(i) === 'unscanned'
        );
      } else {
        sourceList = mergedItems.filter(
          (i) => getDiscrepancyType(i) === 'matched'
        );
      }
    } else {
      if (scanFilter === 'discrepancy') {
        const qtyDiffs = mergedItems.filter((i) => {
          const t = getDiscrepancyType(i);
          return t === 'shortage' || t === 'overage';
        });
        sourceList = [...extraItems, ...qtyDiffs];
      } else if (scanFilter === 'unscanned') {
        sourceList = mergedItems.filter(
          (i) => getDiscrepancyType(i) === 'unscanned'
        );
      } else if (scanFilter === 'matched') {
        sourceList = mergedItems.filter(
          (i) => getDiscrepancyType(i) === 'matched'
        );
      } else {
        sourceList = [...extraItems, ...mergedItems];
      }
    }

    return sourceList.filter((item) => {
      if (selectedLoai !== 'all') {
        if (item.isExtra) return false;
        if ((item.loai || 'KHÁC') !== selectedLoai) return false;
      }
      if (selectedNhomGia !== 'all') {
        if (item.isExtra || item.nhomGia !== selectedNhomGia) return false;
      }
      if (q) {
        return (
          (item.barcode || '').toLowerCase().includes(q) ||
          (item.maHang || '').toLowerCase().includes(q) ||
          (item.tenHang || '').toLowerCase().includes(q) ||
          (item.thongTinSp || '').toLowerCase().includes(q) ||
          (item.ghiChuKiem || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [
    activeTab,
    reconcileFilter,
    scanFilter,
    extraItems,
    mergedItems,
    selectedLoai,
    selectedNhomGia,
    searchQuery,
  ]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, scanFilter, reconcileFilter, selectedLoai, selectedNhomGia, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedItems = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredItems.slice(start, start + PAGE_SIZE);
  }, [filteredItems, safePage]);

  const scanActivityTimerRef = useRef<number | null>(null);
  const scanActivityCodesRef = useRef<string[]>([]);

  useEffect(() => {
    return () => {
      if (scanActivityTimerRef.current !== null) {
        window.clearTimeout(scanActivityTimerRef.current);
      }
    };
  }, []);

  const queueScanActivityNotify = useCallback(
    (barcode: string, result: ScanLogEntry['result']) => {
      if (result === 'duplicate') return;
      scanActivityCodesRef.current.push(barcode);
      if (scanActivityTimerRef.current !== null) {
        window.clearTimeout(scanActivityTimerRef.current);
      }
      scanActivityTimerRef.current = window.setTimeout(() => {
        const codes = scanActivityCodesRef.current;
        scanActivityCodesRef.current = [];
        scanActivityTimerRef.current = null;
        if (codes.length === 0) return;
        const lastCode = codes[codes.length - 1];
        void publishActivityNotification({
          module: 'inventory',
          actionText:
            codes.length === 1
              ? `Vừa quét kiểm kê mã ${lastCode}`
              : `Vừa quét kiểm kê ${codes.length} mã hàng`,
          detail: codes.length > 1 ? `Mã gần nhất: ${lastCode}` : undefined,
          actor: { code: currentUser.code, name: currentUser.name },
        });
      }, 6500);
    },
    [currentUser.code, currentUser.name]
  );

  // Core QR / Barcode scan handler (rejects duplicates without saving and alerts clearly)
  const handleProcessScan = useCallback(
    (rawCode: string): ScanLogEntry | null => {
      const { code } = extractScannedBarcode(rawCode);
      if (!code) return null;

      const nowStr = formatNowVN();
      const matched = barcodeIndex.get(code);

      if (matched) {
        const currentSl = checkOverridesRef.current[matched.barcode]?.slKiem ?? matched.slKiem ?? 0;
        const maxAllowedQty = Math.max(1, matched.soLuong || 1);

        // Duplicate check: already scanned up to its stock quantity -> DO NOT save or increment!
        if (currentSl >= maxAllowedQty) {
          const prevTime =
            checkOverridesRef.current[matched.barcode]?.thoiGianKiem ||
            matched.thoiGianKiem ||
            'trước đó';
          setDuplicateAlert({
            code,
            itemName: matched.maHang ? `${matched.maHang} · ${matched.tenHang}` : matched.tenHang,
            scannedAt: prevTime,
          });
          onNotify?.(
            'error',
            `Cảnh báo mã trùng: ${code} đã được quét trước đó (${currentSl}/${matched.soLuong}) — hệ thống không lưu trùng!`
          );
          return {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            code,
            result: 'duplicate',
            itemName: matched.tenHang,
            maHang: matched.maHang,
            loai: matched.loai,
            slKiem: currentSl,
            soLuong: matched.soLuong,
            scannedBy: currentUser.name,
            scannedAt: prevTime,
          };
        }

        const nextSl = currentSl + 1;
        const override: InventoryCheckOverride = {
          checked: true,
          slKiem: nextSl,
          nguoiKiem: currentUser.name,
          thoiGianKiem: nowStr,
          ghiChuKiem: matched.ghiChuKiem || '',
          updatedAt: Date.now(),
        };
        checkOverridesRef.current = {
          ...checkOverridesRef.current,
          [matched.barcode]: override,
        };
        pendingDeletedChecksRef.current.delete(matched.barcode);
        setCheckOverrides(checkOverridesRef.current);
        setDuplicateAlert(null);
        scheduleChecksCloudSync();

        const result: ScanLogEntry['result'] =
          nextSl === matched.soLuong
            ? 'checked'
            : nextSl < matched.soLuong
            ? 'incremented'
            : 'overage';

        const entry: ScanLogEntry = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          code,
          result,
          itemName: matched.tenHang,
          maHang: matched.maHang,
          loai: matched.loai,
          slKiem: nextSl,
          soLuong: matched.soLuong,
          scannedBy: currentUser.name,
          scannedAt: nowStr,
        };
        setRecentLogs((prev) => [entry, ...prev].slice(0, 30));
        return entry;
      }

      // Not found in Excel file -> reject duplicate if already scanned before!
      const existingExtra = extraItemsRef.current.find((i) => i.barcode === code);
      if (existingExtra) {
        const prevTime = existingExtra.thoiGianKiem || 'trước đó';
        setDuplicateAlert({
          code,
          itemName: existingExtra.tenHang || 'Mã thừa ngoài file Excel',
          scannedAt: prevTime,
        });
        onNotify?.(
          'error',
          `Cảnh báo mã trùng: ${code} đã được quét trước đó — hệ thống không lưu trùng!`
        );
        return {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          code,
          result: 'duplicate',
          itemName: existingExtra.tenHang || 'Mã thừa ngoài file Excel',
          slKiem: existingExtra.slKiem || 1,
          soLuong: 0,
          scannedBy: currentUser.name,
          scannedAt: prevTime,
        };
      }

      const extra: InventoryItem = {
        id: `extra-${code}-${Date.now()}`,
        stt: extraItemsRef.current.length + 1,
        barcode: code,
        maHang: '',
        tenHang: 'Mã thừa ngoài file Excel',
        thongTinSp: '',
        ho: '',
        nhomGia: '',
        loai: 'NGOÀI EXCEL',
        size: '',
        mau: '',
        soLuong: 0,
        ttl: 0,
        tlDa: 0,
        tlv: 0,
        giaBan: 0,
        giaCong: 0,
        ghiChu2Nl: '',
        checked: true,
        slKiem: 1,
        nguoiKiem: currentUser.name,
        thoiGianKiem: nowStr,
        ghiChuKiem: 'Không có trong file Excel tồn kho',
        isExtra: true,
      };
      extraItemsRef.current = [extra, ...extraItemsRef.current];
      pendingDeletedExtrasRef.current.delete(extra.barcode);
      setExtraItems(extraItemsRef.current);
      setDuplicateAlert(null);
      scheduleChecksCloudSync();

      const entry: ScanLogEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        code,
        result: 'surplus',
        itemName: 'Không có trong file Excel tồn kho',
        slKiem: 1,
        soLuong: 0,
        scannedBy: currentUser.name,
        scannedAt: nowStr,
      };
      setRecentLogs((prev) => [entry, ...prev].slice(0, 30));
      if (entry.result !== 'duplicate') {
        queueScanActivityNotify(entry.code, entry.result);
      }
      return entry;
    },
    [barcodeIndex, currentUser.name, onNotify, scheduleChecksCloudSync, queueScanActivityNotify]
  );

  const handleQuickBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    unlockScanAudio();
    if (!quickBarcode.trim()) return;
    const entry = handleProcessScan(quickBarcode);
    setQuickBarcode('');
    if (!entry) return;
    const isSuccess = entry.result === 'checked' || entry.result === 'incremented';
    playScanSound(isSuccess ? 'success' : 'error');
    if (entry.result === 'duplicate') {
      // Already alerted via handleProcessScan toast + inline banner
      return;
    }
    if (entry.result === 'checked') {
      onNotify?.(
        'success',
        `Đã scan khớp ${entry.code} (${entry.slKiem}/${entry.soLuong}).`
      );
    } else if (entry.result === 'incremented') {
      onNotify?.(
        'success',
        `Đã scan ${entry.code} (${entry.slKiem}/${entry.soLuong}).`
      );
    } else if (entry.result === 'overage') {
      onNotify?.(
        'error',
        `Cảnh báo lệch thừa: ${entry.code} đã scan ${entry.slKiem} / tồn Excel ${entry.soLuong}.`
      );
    } else {
      onNotify?.(
        'error',
        `Mã ${entry.code} không có trong file Excel — đã đưa vào mục Hàng lệch.`
      );
    }
  };

  const handleSetItemQty = (item: InventoryItem, nextSl: number) => {
    const safeSl = Math.max(0, nextSl);
    const nowStr = safeSl > 0 ? formatNowVN() : '';
    if (item.isExtra) {
      if (safeSl === 0) {
        const nextExtras = extraItemsRef.current.filter((i) => i.id !== item.id);
        extraItemsRef.current = nextExtras;
        setExtraItems(nextExtras);
        scheduleChecksCloudSync({ deletedExtraBarcode: item.barcode });
        return;
      }
      const nextExtras = extraItemsRef.current.map((i) =>
        i.id === item.id
          ? {
              ...i,
              slKiem: safeSl,
              nguoiKiem: currentUser.name,
              thoiGianKiem: nowStr,
            }
          : i
      );
      extraItemsRef.current = nextExtras;
      pendingDeletedExtrasRef.current.delete(item.barcode);
      setExtraItems(nextExtras);
      scheduleChecksCloudSync();
      return;
    }

    const prevMap = checkOverridesRef.current;
    if (safeSl === 0 && !item.ghiChuKiem) {
      const copy = { ...prevMap };
      delete copy[item.barcode];
      checkOverridesRef.current = copy;
      setCheckOverrides(copy);
      scheduleChecksCloudSync({ deletedCheckBarcode: item.barcode });
      return;
    }
    const nextMap: Record<string, InventoryCheckOverride> = {
      ...prevMap,
      [item.barcode]: {
        checked: safeSl > 0,
        slKiem: safeSl,
        nguoiKiem: safeSl > 0 ? currentUser.name : '',
        thoiGianKiem: nowStr,
        ghiChuKiem: item.ghiChuKiem || '',
        updatedAt: Date.now(),
      },
    };
    checkOverridesRef.current = nextMap;
    pendingDeletedChecksRef.current.delete(item.barcode);
    setCheckOverrides(nextMap);
    scheduleChecksCloudSync();
  };

  const handleToggleItemChecked = (item: InventoryItem) => {
    if (item.isExtra) return;
    handleSetItemQty(item, item.slKiem > 0 ? 0 : item.soLuong || 1);
  };

  const handleOpenEditModal = (item: InventoryItem) => {
    setEditItemTarget(item);
    setEditSlKiem(String(item.slKiem > 0 ? item.slKiem : item.soLuong || 1));
    setEditNote(item.ghiChuKiem || '');
  };

  const handleSaveEditItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editItemTarget) return;
    const sl = Math.max(0, Number(editSlKiem) || 0);
    const note = editNote.trim();
    const nowStr = sl > 0 ? formatNowVN() : '';

    if (editItemTarget.isExtra) {
      if (sl === 0) {
        const nextExtras = extraItemsRef.current.filter((i) => i.id !== editItemTarget.id);
        extraItemsRef.current = nextExtras;
        setExtraItems(nextExtras);
        scheduleChecksCloudSync({ deletedExtraBarcode: editItemTarget.barcode, immediate: true });
      } else {
        const nextExtras = extraItemsRef.current.map((i) =>
          i.id === editItemTarget.id
            ? {
                ...i,
                slKiem: sl,
                ghiChuKiem: note,
                nguoiKiem: currentUser.name,
                thoiGianKiem: nowStr,
              }
            : i
        );
        extraItemsRef.current = nextExtras;
        pendingDeletedExtrasRef.current.delete(editItemTarget.barcode);
        setExtraItems(nextExtras);
        scheduleChecksCloudSync({ immediate: true });
      }
    } else if (sl === 0 && !note) {
      const copy = { ...checkOverridesRef.current };
      delete copy[editItemTarget.barcode];
      checkOverridesRef.current = copy;
      setCheckOverrides(copy);
      scheduleChecksCloudSync({ deletedCheckBarcode: editItemTarget.barcode, immediate: true });
    } else {
      const nextMap: Record<string, InventoryCheckOverride> = {
        ...checkOverridesRef.current,
        [editItemTarget.barcode]: {
          checked: sl > 0,
          slKiem: sl,
          nguoiKiem: sl > 0 ? currentUser.name : '',
          thoiGianKiem: nowStr,
          ghiChuKiem: note,
          updatedAt: Date.now(),
        },
      };
      checkOverridesRef.current = nextMap;
      pendingDeletedChecksRef.current.delete(editItemTarget.barcode);
      setCheckOverrides(nextMap);
      scheduleChecksCloudSync({ immediate: true });
    }

    setEditItemTarget(null);
    onNotify?.('success', `Đã cập nhật SL kiểm cho mã ${editItemTarget.barcode}.`);
    void publishActivityNotification({
      module: 'inventory',
      actionText: `Vừa cập nhật SL kiểm mã ${editItemTarget.barcode} thành ${sl}`,
      detail: editItemTarget.tenHang || note || undefined,
      actor: { code: currentUser.code, name: currentUser.name },
    });
  };

  const handleUploadExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!canImportExcel || !file) return;
    setIsLoading(true);
    try {
      const parsed = await parseInventoryUploadedFile(file);
      if (parsed.items.length === 0) {
        onNotify?.(
          'error',
          'Không tìm thấy dòng sản phẩm hợp lệ nào trong file Excel. Hãy kiểm tra cột BARCODE / MÃ HÀNG.'
        );
        return;
      }

      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      syncGenerationRef.current += 1;
      pendingDeletedChecksRef.current.clear();
      pendingDeletedExtrasRef.current.clear();

      // Wipe all old inventory check data, extra items, and previous uploaded dataset first
      clearAllInventoryStorage();
      saveSavedInventoryDataset(parsed.items, parsed.meta);

      datasetModeRef.current = 'custom';
      baseItemsRef.current = parsed.items;
      metaRef.current = parsed.meta;
      checkOverridesRef.current = {};
      extraItemsRef.current = [];

      setBaseItems(parsed.items);
      setMeta(parsed.meta);
      setCheckOverrides({});
      setExtraItems([]);
      setRecentLogs([]);
      setEditItemTarget(null);
      setSelectedLoai('all');
      setSelectedNhomGia('all');
      setSearchQuery('');
      setPage(1);
      setActiveTab('scan');

      const cloudRes = await uploadInventoryDatasetToCloud({
        items: parsed.items,
        meta: parsed.meta,
        userInfo: { code: currentUser.code, name: currentUser.name },
      });

      if (cloudRes.synced) {
        if (cloudRes.datasetRevision) {
          datasetRevisionRef.current = cloudRes.datasetRevision;
          saveSavedInventoryDatasetRevision(cloudRes.datasetRevision);
        }
        markCloudConnectionHealthy();
        onNotify?.(
          'success',
          `Đã xóa dữ liệu kiểm kê cũ, nhập file "${file.name}" (${parsed.items.length.toLocaleString('vi-VN')} sản phẩm) và đồng bộ đám mây.`
        );
        void publishActivityNotification({
          module: 'inventory',
          actionText: `Vừa nhập file Excel tồn kho mới (${parsed.items.length.toLocaleString('vi-VN')} sản phẩm)`,
          detail: `File: ${file.name}`,
          actor: { code: currentUser.code, name: currentUser.name },
        });
      } else {
        reportCloudConnectionError(
          new Error(cloudRes.errorMessage || cloudRes.reason || 'upload-failed'),
          cloudRes.errorMessage ||
            `Đã nhập file "${file.name}" trên máy nhưng chưa đồng bộ được lên đám mây.`,
          { forceToast: true }
        );
      }
    } catch (err) {
      onNotify?.(
        'error',
        err instanceof Error ? err.message : 'Không thể đọc file Excel.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleResetAllChecks = async () => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    syncGenerationRef.current += 1;
    pendingDeletedChecksRef.current.clear();
    pendingDeletedExtrasRef.current.clear();

    checkOverridesRef.current = {};
    extraItemsRef.current = [];
    setCheckOverrides({});
    setExtraItems([]);
    setRecentLogs([]);
    setResetConfirmOpen(false);

    const cloudRes = await resetInventorySessionToCloud({
      meta: metaRef.current,
      datasetMode: datasetModeRef.current,
      datasetTotalCount: baseItemsRef.current.length,
      userInfo: { code: currentUser.code, name: currentUser.name },
    });

    if (cloudRes.synced) {
      if (cloudRes.datasetRevision) {
        datasetRevisionRef.current = cloudRes.datasetRevision;
        saveSavedInventoryDatasetRevision(cloudRes.datasetRevision);
      }
      markCloudConnectionHealthy();
      onNotify?.('success', 'Đã đặt lại toàn bộ phiên kiểm kê về 0 và đồng bộ đám mây.');
      void publishActivityNotification({
        module: 'inventory',
        actionText: 'Vừa đặt lại toàn bộ phiên kiểm kê về 0',
        detail: `Tổng danh mục: ${baseItemsRef.current.length.toLocaleString('vi-VN')} mã`,
        actor: { code: currentUser.code, name: currentUser.name },
      });
    } else {
      reportCloudConnectionError(
        new Error(cloudRes.errorMessage || cloudRes.reason || 'reset-failed'),
        cloudRes.errorMessage || 'Đã đặt lại trên máy nhưng chưa đồng bộ được lên đám mây.',
        { forceToast: true }
      );
    }
  };

  const renderStatusBadge = (item: InventoryItem) => {
    const type = getDiscrepancyType(item);
    const diff = getDiscrepancyDiff(item);
    switch (type) {
      case 'matched':
        return (
          <span className="inline-flex items-center gap-0.5 sm:gap-1 rounded-md bg-[#ecfdf5] border border-[#a7f3d0] px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11px] font-bold text-[#047857] whitespace-nowrap">
            <CheckCircle2 className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
            Khớp đủ
          </span>
        );
      case 'unscanned':
        return (
          <span className="inline-flex items-center gap-0.5 sm:gap-1 rounded-md bg-[#fffbeb] border border-[#fde68a] px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11px] font-bold text-[#b45309] whitespace-nowrap">
            Chưa scan ({diff})
          </span>
        );
      case 'shortage':
        return (
          <span className="inline-flex items-center gap-0.5 sm:gap-1 rounded-md bg-[#fff7ed] border border-[#fdba74] px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11px] font-bold text-[#c2410c] whitespace-nowrap">
            Thiếu ({diff})
          </span>
        );
      case 'overage':
        return (
          <span className="inline-flex items-center gap-0.5 sm:gap-1 rounded-md bg-[#fff1f2] border border-[#fda4af] px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11px] font-bold text-[#be123c] whitespace-nowrap">
            Thừa (+{diff})
          </span>
        );
      case 'extra':
        return (
          <span className="inline-flex items-center gap-0.5 sm:gap-1 rounded-md bg-[#fdf2f8] border border-[#f9a8d4] px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11px] font-bold text-[#9d174d] whitespace-nowrap">
            Ngoài file (+{diff})
          </span>
        );
    }
  };

  const activeAdvancedFilterCount =
    (selectedLoai !== 'all' ? 1 : 0) + (selectedNhomGia !== 'all' ? 1 : 0);

  return (
    <div className="space-y-1.5 sm:space-y-4">
      {canImportExcel && (
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          onChange={(e) => void handleUploadExcel(e)}
          className="hidden"
        />
      )}

      {/* Main 2-Tab Mode Switcher: Quét hàng vs Đối chiếu kiểm kê (Lệch & Chưa scan) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2">
        <div className="flex sm:inline-flex items-center gap-0.5 sm:gap-1 rounded-xl bg-[#e6edf7] border border-[#cbd5e1] p-0.5 sm:p-1 w-full sm:w-auto overflow-hidden">
          <button
            type="button"
            onClick={() => setActiveTab('scan')}
            className={`flex-1 sm:flex-initial min-w-0 min-h-[30px] sm:min-h-[40px] inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-lg px-1.5 sm:px-5 py-1 sm:py-1.5 text-[11.5px] sm:text-[14px] font-extrabold transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'scan'
                ? 'bg-[#2563eb] text-white shadow-xs'
                : 'text-[#334155] hover:text-[#0f172a]'
            }`}
          >
            <ScanBarcode className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span>Quét mã &amp; Danh sách</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('reconcile')}
            className={`flex-[1.15] sm:flex-initial min-w-0 min-h-[30px] sm:min-h-[40px] inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-lg px-1.5 sm:px-5 py-1 sm:py-1.5 text-[11.5px] sm:text-[14px] font-extrabold transition-all cursor-pointer whitespace-nowrap ${
              activeTab === 'reconcile'
                ? 'bg-[#0e7490] text-white shadow-xs'
                : 'text-[#334155] hover:text-[#0f172a]'
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span>Đối chiếu kiểm kê</span>
            {stats.totalIssues > 0 && (
              <span
                className={`inline-flex items-center justify-center h-[16px] sm:h-[20px] px-1.5 rounded-full text-[9.5px] sm:text-[11px] font-extrabold tabular-nums leading-none shrink-0 ${
                  activeTab === 'reconcile'
                    ? 'bg-white/25 text-white'
                    : 'bg-[#fef3c7] text-[#b45309]'
                }`}
              >
                {stats.totalIssues.toLocaleString('vi-VN')}
              </span>
            )}
          </button>
        </div>

        {/* Desktop Import / Export / Reset Actions (Mobile renders them inline in scanner bar to save a row) */}
        <div className="hidden sm:flex flex-wrap items-center gap-1.5">
          {canImportExcel && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-3.5 py-1.5 text-[12.5px] font-bold text-white shadow-xs cursor-pointer whitespace-nowrap"
            >
              <Upload className="w-4 h-4 shrink-0" />
              <span>Nhập file Excel</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              exportInventoryToExcel(mergedItems, extraItems, meta);
              onNotify?.('success', 'Đã xuất file Excel báo cáo đối chiếu kiểm kê.');
            }}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[#a7f3d0] bg-[#ecfdf5] hover:bg-[#d1fae5] px-3 py-1.5 text-[12.5px] font-bold text-[#047857] cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Xuất Excel</span>
          </button>

          {(stats.scannedItemCount > 0 || stats.extraCount > 0) && (
            <button
              type="button"
              onClick={() => setResetConfirmOpen(true)}
              title="Đặt lại phiên kiểm kê"
              className="min-h-[38px] inline-flex items-center gap-1 rounded-xl border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] px-3 py-1.5 text-[12.5px] font-semibold text-[#be123c] cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span>Kiểm lại</span>
            </button>
          )}
        </div>
      </div>

      {/* Scanner & Quick Barcode Input Card (Single row on mobile + compact file/actions strip) */}
      <section className="rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white p-1.5 sm:p-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-1.5 sm:space-y-2">
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => {
              unlockScanAudio();
              setScannerOpen(true);
            }}
            className="h-[34px] sm:h-[42px] inline-flex items-center justify-center gap-1 sm:gap-2 rounded-lg sm:rounded-xl bg-gradient-to-r from-[#0e7490] via-[#0284c7] to-[#2563eb] hover:brightness-105 active:scale-[0.99] px-2.5 sm:px-4 text-[11.5px] sm:text-[14.5px] xl:text-[15.5px] font-extrabold text-white shadow-[0_3px_10px_rgba(14,116,144,0.25)] transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            <QrCode className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
            <span className="sm:hidden">Quét QR</span>
            <span className="hidden sm:inline">Quét mã QR / Barcode</span>
          </button>

          <form
            onSubmit={handleQuickBarcodeSubmit}
            className="flex-1 flex items-center gap-1 sm:gap-1.5 min-w-0"
          >
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#94a3b8] absolute left-2 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={quickBarcode}
                onChange={(e) => setQuickBarcode(e.target.value)}
                placeholder="Nhập mã Barcode..."
                className="w-full h-[34px] sm:h-[46px] rounded-lg sm:rounded-xl border border-[#cbd5e1] bg-[#f8fafc] focus:bg-white pl-7 sm:pl-9 pr-2 sm:pr-3 text-[12px] sm:text-[13.5px] font-mono-code uppercase text-[#0f172a] placeholder:font-sans placeholder:normal-case placeholder:text-[#94a3b8] focus:border-[#0e7490] focus:outline-none transition-colors"
              />
            </div>
            <button
              type="submit"
              className="h-[34px] sm:h-[46px] px-2.5 sm:px-4 rounded-lg sm:rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-[11.5px] sm:text-[13px] font-bold text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              Scan
            </button>
          </form>
        </div>

        <div className="flex items-center justify-between gap-1.5 sm:gap-2 text-[10.5px] sm:text-[12px] text-[#64748b] pt-1 sm:pt-1.5 border-t border-[#f1f5f9]">
          <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
            <FileSpreadsheet className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#059669] shrink-0" />
            <span className="font-semibold text-[#334155] truncate">
              <span className="hidden sm:inline">File đang kiểm: </span>
              <strong>{meta.fileName}</strong>
            </span>
            {meta.reportDate && (
              <span className="hidden sm:inline text-[#64748b] shrink-0">· {meta.reportDate}</span>
            )}
          </div>

          {/* Mobile inline compact action buttons */}
          <div className="flex sm:hidden items-center gap-1 shrink-0">
            {canImportExcel && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-[24px] inline-flex items-center gap-1 rounded-md bg-[#2563eb] px-2 text-[10.5px] font-bold text-white cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3 h-3 shrink-0" />
                <span>Nhập</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                exportInventoryToExcel(mergedItems, extraItems, meta);
                onNotify?.('success', 'Đã xuất file Excel báo cáo đối chiếu kiểm kê.');
              }}
              className="h-[24px] inline-flex items-center gap-1 rounded-md border border-[#a7f3d0] bg-[#ecfdf5] px-2 text-[10.5px] font-bold text-[#047857] cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3 h-3 shrink-0" />
              <span>Xuất</span>
            </button>
            {(stats.scannedItemCount > 0 || stats.extraCount > 0) && (
              <button
                type="button"
                onClick={() => setResetConfirmOpen(true)}
                title="Đặt lại phiên kiểm kê"
                aria-label="Kiểm lại từ đầu"
                className="h-[24px] w-[24px] inline-flex items-center justify-center rounded-md border border-[#fecdd3] bg-[#fff1f2] text-[#be123c] cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Desktop progress text */}
          <span className="hidden sm:inline tabular-nums font-semibold text-[#475569] shrink-0">
            Tiến độ quét: <strong className="text-[#0e7490]">{stats.pct}%</strong> ({stats.scannedItemCount.toLocaleString('vi-VN')}/{stats.totalCount.toLocaleString('vi-VN')})
          </span>
        </div>
      </section>

      {/* 4 Compact KPI Summary Strip: 4-col single row on mobile, 2/4-col cards on tablet/desktop */}
      <section className="grid grid-cols-4 sm:grid-cols-2 lg:grid-cols-4 gap-1 sm:gap-2">
        <button
          type="button"
          onClick={() => {
            setActiveTab('scan');
            setScanFilter('all');
          }}
          className="text-center sm:text-left rounded-lg sm:rounded-xl border border-[#e2e8f0] hover:border-[#2563eb] bg-white px-1.5 py-1.5 sm:px-3 sm:py-2 transition-all cursor-pointer min-w-0"
        >
          <p className="text-[9.5px] sm:text-[11.5px] xl:text-[12px] font-bold uppercase tracking-[0.02em] sm:tracking-[0.04em] text-[#64748b] truncate">
            <span className="sm:hidden">Tổng</span>
            <span className="hidden sm:inline">Tổng file Excel</span>
          </p>
          <p className="mt-0.5 text-[15px] sm:text-[20px] lg:text-[22px] xl:text-[24px] font-extrabold text-[#0f172a] tabular-nums leading-tight">
            {stats.totalCount.toLocaleString('vi-VN')}
            <span className="hidden sm:inline text-[12px] xl:text-[12.5px] font-semibold text-[#64748b] ml-1">mã</span>
          </p>
          <p className="hidden sm:block mt-0.5 text-[11.5px] xl:text-[12px] text-[#64748b] tabular-nums">
            SL: <strong>{stats.totalExcelQty.toLocaleString('vi-VN')}</strong> · TLV:{' '}
            <strong>{stats.totalTlv.toLocaleString('vi-VN', { maximumFractionDigits: 3 })}</strong>
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('reconcile');
            setReconcileFilter('matched');
          }}
          className="text-center sm:text-left rounded-lg sm:rounded-xl border border-[#e2e8f0] hover:border-[#059669] bg-white px-1.5 py-1.5 sm:px-3 sm:py-2 transition-all cursor-pointer min-w-0"
        >
          <div className="flex items-center justify-center sm:justify-between gap-1">
            <p className="text-[9.5px] sm:text-[11.5px] xl:text-[12px] font-bold uppercase tracking-[0.02em] sm:tracking-[0.04em] text-[#047857] truncate">
              <span className="sm:hidden">Khớp {stats.pct}%</span>
              <span className="hidden sm:inline">Đã scan khớp</span>
            </p>
            <span className="hidden sm:inline text-[11.5px] xl:text-[12.5px] font-extrabold text-[#059669] tabular-nums">
              {stats.pct}%
            </span>
          </div>
          <p className="mt-0.5 text-[15px] sm:text-[20px] lg:text-[22px] xl:text-[24px] font-extrabold text-[#059669] tabular-nums leading-tight">
            {stats.matchedCount.toLocaleString('vi-VN')}
            <span className="hidden sm:inline text-[12px] xl:text-[12.5px] font-semibold text-[#047857]/75 ml-1">mã</span>
          </p>
          <div className="mt-1 sm:mt-1.5 h-1 sm:h-1.5 w-full rounded-full bg-[#e2e8f0] overflow-hidden">
            <div
              className="h-full rounded-full bg-[#10b981] transition-all duration-300"
              style={{ width: `${Math.min(100, stats.pct)}%` }}
            />
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('reconcile');
            setReconcileFilter('unscanned');
          }}
          className="text-center sm:text-left rounded-lg sm:rounded-xl border border-[#fde68a] hover:border-[#d97706] bg-[#fffbeb]/50 px-1.5 py-1.5 sm:px-3 sm:py-2 transition-all cursor-pointer min-w-0"
        >
          <p className="text-[9.5px] sm:text-[11.5px] xl:text-[12px] font-bold uppercase tracking-[0.02em] sm:tracking-[0.04em] text-[#b45309] truncate">
            <span className="sm:hidden">Chưa quét</span>
            <span className="hidden sm:inline">Hàng chưa scan</span>
          </p>
          <p className="mt-0.5 text-[15px] sm:text-[20px] lg:text-[22px] xl:text-[24px] font-extrabold text-[#d97706] tabular-nums leading-tight">
            {stats.unscannedCount.toLocaleString('vi-VN')}
            <span className="hidden sm:inline text-[12px] xl:text-[12.5px] font-semibold text-[#b45309]/75 ml-1">mã</span>
          </p>
          <p className="hidden sm:block mt-0.5 text-[11.5px] xl:text-[12px] text-[#92400e] tabular-nums">
            TLV thiếu:{' '}
            <strong>{stats.unscannedTlv.toLocaleString('vi-VN', { maximumFractionDigits: 3 })}</strong> chỉ
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('reconcile');
            setReconcileFilter(stats.qtyDiffCount > 0 ? 'qty_diff' : 'extra');
          }}
          className="text-center sm:text-left rounded-lg sm:rounded-xl border border-[#fecdd3] hover:border-[#e11d48] bg-[#fff1f2]/50 px-1.5 py-1.5 sm:px-3 sm:py-2 transition-all cursor-pointer min-w-0"
        >
          <p className="text-[9.5px] sm:text-[11.5px] xl:text-[12px] font-bold uppercase tracking-[0.02em] sm:tracking-[0.04em] text-[#be123c] truncate">
            <span className="sm:hidden">Lệch/Thừa</span>
            <span className="hidden sm:inline">Hàng lệch &amp; Thừa</span>
          </p>
          <p className="mt-0.5 text-[15px] sm:text-[20px] lg:text-[22px] xl:text-[24px] font-extrabold text-[#be123c] tabular-nums leading-tight">
            {stats.totalDiscrepancyCount.toLocaleString('vi-VN')}
            <span className="hidden sm:inline text-[12px] xl:text-[12.5px] font-semibold text-[#be123c]/75 ml-1">mã</span>
          </p>
          <p className="hidden sm:block mt-0.5 text-[11.5px] xl:text-[12px] text-[#9f1239] tabular-nums">
            Lệch SL: <strong>{stats.qtyDiffCount}</strong> · Ngoài file:{' '}
            <strong>{stats.extraCount}</strong>
          </p>
        </button>
      </section>

      {/* Prominent Duplicate Scan Warning Banner */}
      {duplicateAlert && (
        <section className="rounded-xl border-2 border-[#f43f5e] bg-[#fff1f2] px-2.5 py-1.5 sm:px-3.5 sm:py-2.5 flex items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5 text-[#e11d48] shrink-0" />
            <div className="min-w-0">
              <p className="text-[11.5px] sm:text-[13px] font-extrabold text-[#be123c] leading-snug truncate">
                MÃ TRÙNG: <span className="font-mono-code">{duplicateAlert.code}</span> (Không lưu trùng)
              </p>
              <p className="text-[10.5px] sm:text-[12px] text-[#9f1239] truncate">
                {duplicateAlert.itemName} · Đã quét {duplicateAlert.scannedAt}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDuplicateAlert(null)}
            aria-label="Đóng cảnh báo mã trùng"
            className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg text-[#be123c] hover:bg-[#ffe4e6] inline-flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </button>
        </section>
      )}

      {/* Recent Scan Log Strip */}
      {recentLogs.length > 0 && (
        <section className="rounded-lg sm:rounded-xl border border-[#e2e8f0] bg-white px-2 sm:px-3 py-1 sm:py-2 flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar">
          <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.03em] text-[#64748b] whitespace-nowrap shrink-0">
            Vừa scan:
          </span>
          {recentLogs.slice(0, 6).map((log) => (
            <span
              key={log.id}
              className={`inline-flex items-center gap-1 rounded-md sm:rounded-lg border px-1.5 sm:px-2 py-0.5 text-[10.5px] sm:text-[11.5px] font-semibold whitespace-nowrap shrink-0 tabular-nums ${
                log.result === 'checked' || log.result === 'incremented'
                  ? 'border-[#a7f3d0] bg-[#ecfdf5] text-[#065f46]'
                  : log.result === 'overage'
                  ? 'border-[#fde68a] bg-[#fffbeb] text-[#92400e]'
                  : 'border-[#fecdd3] bg-[#fff1f2] text-[#9f1239]'
              }`}
            >
              <span className="font-mono-code font-extrabold">{log.code}</span>
              <span>
                {log.result === 'surplus'
                  ? `Ngoài (+${log.slKiem})`
                  : `${log.slKiem}/${log.soLuong}`}
              </span>
            </span>
          ))}
        </section>
      )}

      {/* ==================== TAB 2 EXTRA: CATEGORY RECONCILIATION BREAKDOWN (Collapsible on mobile) ==================== */}
      {activeTab === 'reconcile' && categorySummary.length > 0 && (
        <section className="rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
          <div
            onClick={() => setShowCategoryTableMobile((v) => !v)}
            className="px-2.5 sm:px-4 py-1.5 sm:py-2.5 sm:border-b border-[#eef2f6] flex items-center justify-between gap-2 cursor-pointer sm:cursor-default"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <h2 className="text-[12px] sm:text-[14.5px] font-extrabold text-[#0f172a] truncate">
                <span className="sm:hidden">Đối chiếu theo Loại ({categorySummary.length})</span>
                <span className="hidden sm:inline">Tổng hợp đối chiếu theo Loại hàng</span>
              </h2>
              {selectedLoai !== 'all' && (
                <span className="sm:hidden inline-flex items-center rounded bg-[#2563eb] px-1.5 py-0.5 text-[10px] font-bold text-white shrink-0">
                  {selectedLoai}
                </span>
              )}
              <p className="hidden sm:block text-[11.5px] text-[#64748b]">
                Bấm vào từng loại hàng để lọc danh sách lệch / chưa scan bên dưới
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {selectedLoai !== 'all' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedLoai('all');
                  }}
                  className="text-[11px] sm:text-[12px] font-bold text-[#2563eb] hover:underline cursor-pointer whitespace-nowrap"
                >
                  Bỏ lọc
                </button>
              )}
              <button
                type="button"
                aria-label={showCategoryTableMobile ? 'Thu gọn bảng loại' : 'Xem bảng loại'}
                className="sm:hidden inline-flex items-center gap-0.5 text-[11px] font-bold text-[#0e7490]"
              >
                <span>{showCategoryTableMobile ? 'Thu gọn' : 'Mở bảng'}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${
                    showCategoryTableMobile ? 'rotate-180' : ''
                  }`}
                />
              </button>
            </div>
          </div>

          <div
            className={`${
              showCategoryTableMobile ? 'block border-t border-[#eef2f6]' : 'hidden'
            } sm:block overflow-x-auto`}
          >
            <table className="w-full text-left border-collapse text-[11.5px] sm:text-[12.5px]">
              <thead>
                <tr className="border-b border-[#e2e8f0] bg-[#f8fafc] text-[10px] sm:text-[10.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                  <th className="py-1.5 sm:py-2 pl-2.5 sm:pl-3.5 pr-1.5 sm:pr-2">Loại</th>
                  <th className="py-1.5 sm:py-2 px-1.5 sm:px-2 text-right">Excel</th>
                  <th className="py-1.5 sm:py-2 px-1.5 sm:px-2 text-right text-[#047857]">Khớp</th>
                  <th className="py-1.5 sm:py-2 px-1.5 sm:px-2 text-right text-[#b45309]">Chưa</th>
                  <th className="py-1.5 sm:py-2 px-1.5 sm:px-2 text-right text-[#be123c]">Lệch</th>
                  <th className="py-1.5 sm:py-2 pl-1.5 sm:pl-2 pr-2.5 sm:pr-3.5 text-right">TLV thiếu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f1f5f9] tabular-nums">
                {categorySummary.map((cat) => {
                  const active = selectedLoai === cat.loai;
                  return (
                    <tr
                      key={cat.loai}
                      onClick={() => {
                        setSelectedLoai(active ? 'all' : cat.loai);
                        setShowCategoryTableMobile(false);
                      }}
                      className={`cursor-pointer transition-colors ${
                        active ? 'bg-[#eff6ff]' : 'hover:bg-[#f8fafc]'
                      }`}
                    >
                      <td className="py-1.5 sm:py-2 pl-2.5 sm:pl-3.5 pr-1.5 sm:pr-2 font-extrabold text-[#0f172a]">
                        <span
                          className={`inline-block rounded px-1.5 sm:px-2 py-0.5 text-[10.5px] sm:text-[11px] font-bold ${
                            active
                              ? 'bg-[#2563eb] text-white'
                              : 'bg-[#eff6ff] text-[#1d4ed8]'
                          }`}
                        >
                          {cat.loai}
                        </span>
                      </td>
                      <td className="py-1.5 sm:py-2 px-1.5 sm:px-2 text-right font-semibold text-[#334155]">
                        {cat.total.toLocaleString('vi-VN')}
                      </td>
                      <td className="py-1.5 sm:py-2 px-1.5 sm:px-2 text-right font-bold text-[#059669]">
                        {cat.matched.toLocaleString('vi-VN')}
                      </td>
                      <td className="py-1.5 sm:py-2 px-1.5 sm:px-2 text-right font-extrabold text-[#d97706]">
                        {cat.unscanned.toLocaleString('vi-VN')}
                      </td>
                      <td className="py-1.5 sm:py-2 px-1.5 sm:px-2 text-right font-extrabold text-[#be123c]">
                        {cat.qtyDiff.toLocaleString('vi-VN')}
                      </td>
                      <td className="py-1.5 sm:py-2 pl-1.5 sm:pl-2 pr-2.5 sm:pr-3.5 text-right font-semibold text-[#475569] whitespace-nowrap">
                        {cat.unscannedTlv > 0
                          ? `${cat.unscannedTlv.toLocaleString('vi-VN', {
                              maximumFractionDigits: 3,
                            })}c`
                          : '0'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ==================== MAIN LIST / RECONCILIATION TABLE ==================== */}
      <section className="rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        {/* Sub-Filter Pills */}
        <div className="px-2 sm:px-4 py-1.5 sm:pt-3 sm:pb-2 border-b border-[#f1f5f9] flex items-center gap-1 sm:gap-1.5 overflow-x-auto no-scrollbar">
          {activeTab === 'reconcile' ? (
            <>
              {(
                [
                  {
                    id: 'all_issues',
                    label: `Lệch & Chưa (${stats.totalIssues.toLocaleString('vi-VN')})`,
                  },
                  {
                    id: 'unscanned',
                    label: `Chưa scan (${stats.unscannedCount.toLocaleString('vi-VN')})`,
                  },
                  {
                    id: 'qty_diff',
                    label: `Lệch SL (${stats.qtyDiffCount.toLocaleString('vi-VN')})`,
                  },
                  {
                    id: 'extra',
                    label: `Ngoài file (${stats.extraCount.toLocaleString('vi-VN')})`,
                  },
                  {
                    id: 'matched',
                    label: `Khớp đủ (${stats.matchedCount.toLocaleString('vi-VN')})`,
                  },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setReconcileFilter(pill.id)}
                  className={`min-h-[26px] sm:min-h-[32px] rounded-md sm:rounded-lg px-2 sm:px-3 py-0.5 sm:py-1 text-[11px] sm:text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    reconcileFilter === pill.id
                      ? 'bg-[#0e7490] text-white'
                      : 'bg-[#f1f5f9] text-[#475569] hover:text-[#0f172a]'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </>
          ) : (
            <>
              {(
                [
                  {
                    id: 'all',
                    label: `Tất cả (${(stats.totalCount + stats.extraCount).toLocaleString('vi-VN')})`,
                  },
                  {
                    id: 'unscanned',
                    label: `Chưa scan (${stats.unscannedCount.toLocaleString('vi-VN')})`,
                  },
                  {
                    id: 'matched',
                    label: `Đã khớp (${stats.matchedCount.toLocaleString('vi-VN')})`,
                  },
                  {
                    id: 'discrepancy',
                    label: `Lệch/Thừa (${stats.totalDiscrepancyCount.toLocaleString('vi-VN')})`,
                  },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setScanFilter(pill.id)}
                  className={`min-h-[26px] sm:min-h-[32px] rounded-md sm:rounded-lg px-2 sm:px-3 py-0.5 sm:py-1 text-[11px] sm:text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    scanFilter === pill.id
                      ? 'bg-[#2563eb] text-white'
                      : 'bg-[#f1f5f9] text-[#475569] hover:text-[#0f172a]'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </>
          )}
        </div>

        {/* Search + Collapsible Mobile Category Dropdowns */}
        <div className="px-2 py-1.5 sm:px-4 sm:py-3 border-b border-[#eef2f6] flex flex-col lg:flex-row lg:items-center gap-1.5 sm:gap-2">
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#94a3b8] absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm Barcode, Mã hàng, Tên hàng..."
                className="w-full h-[32px] sm:h-[38px] rounded-lg sm:rounded-xl border border-[#e2e8f0] bg-[#f8fafc] focus:bg-white pl-8 sm:pl-9 pr-2.5 sm:pr-3 text-[12px] sm:text-[13px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowMobileFilters((v) => !v)}
              className={`sm:hidden h-[32px] px-2 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer ${
                showMobileFilters || activeAdvancedFilterCount > 0
                  ? 'border-[#2563eb] bg-[#eff6ff] text-[#2563eb]'
                  : 'border-[#e2e8f0] bg-white text-[#475569]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span>Lọc</span>
              {activeAdvancedFilterCount > 0 && (
                <span className="inline-flex items-center justify-center min-w-[15px] h-[15px] px-1 rounded-full bg-[#2563eb] text-white text-[9.5px] leading-none">
                  {activeAdvancedFilterCount}
                </span>
              )}
            </button>

            <span className="sm:hidden text-[11px] font-bold text-[#64748b] tabular-nums shrink-0">
              {filteredItems.length.toLocaleString('vi-VN')}
            </span>
          </div>

          <div
            className={`${
              showMobileFilters ? 'grid grid-cols-2' : 'hidden'
            } sm:flex sm:flex-wrap items-center gap-1.5`}
          >
            <select
              aria-label="Lọc theo loại"
              value={selectedLoai}
              onChange={(e) => setSelectedLoai(e.target.value)}
              className="h-[32px] sm:h-[38px] rounded-lg sm:rounded-xl border border-[#e2e8f0] bg-white px-2 sm:px-2.5 text-[11.5px] sm:text-[12.5px] font-semibold text-[#334155] focus:border-[#2563eb] focus:outline-none cursor-pointer min-w-0"
            >
              <option value="all">Tất cả Loại ({loaiOptions.length})</option>
              {loaiOptions.map((loai) => (
                <option key={loai} value={loai}>
                  Loại: {loai}
                </option>
              ))}
            </select>

            <select
              aria-label="Lọc theo nhóm giá"
              value={selectedNhomGia}
              onChange={(e) => setSelectedNhomGia(e.target.value)}
              className="h-[32px] sm:h-[38px] rounded-lg sm:rounded-xl border border-[#e2e8f0] bg-white px-2 sm:px-2.5 text-[11.5px] sm:text-[12.5px] font-semibold text-[#334155] focus:border-[#2563eb] focus:outline-none cursor-pointer min-w-0"
            >
              <option value="all">Tất cả Nhóm giá</option>
              {nhomGiaOptions.map((ng) => (
                <option key={ng} value={ng}>
                  {ng}
                </option>
              ))}
            </select>

            <span className="hidden sm:inline text-[12px] font-semibold text-[#64748b] px-1.5 tabular-nums">
              {filteredItems.length.toLocaleString('vi-VN')} dòng
            </span>
          </div>
        </div>

        {/* Loading / Empty / Data */}
        {isLoading ? (
          <div className="p-4 sm:p-5 space-y-2.5 ht23-view-enter" aria-busy="true">
            <div className="ht23-top-loader mb-3" />
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-11 w-full rounded-xl ht23-shimmer" />
            ))}
          </div>
        ) : pagedItems.length === 0 ? (
          <div className="py-10 sm:py-14 flex flex-col items-center justify-center gap-1.5 sm:gap-2 text-[#64748b] px-4 text-center">
            <Package className="w-8 h-8 sm:w-9 sm:h-9 text-[#cbd5e1]" />
            <p className="text-[13.5px] sm:text-[14px] font-bold text-[#334155]">
              Không có sản phẩm nào trong mục này
            </p>
            <p className="text-[12px] sm:text-[12.5px]">
              Hãy thử chọn bộ lọc khác hoặc quét thêm mã sản phẩm.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#e2e8f0] bg-[#f8fafc] text-[11px] xl:text-[12px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-2 pl-3 pr-2 w-[60px]">Chọn</th>
                    <th className="py-2 px-2">Barcode</th>
                    <th className="py-2 px-2">Mã hàng / Tên hàng</th>
                    <th className="py-2 px-2">Loại / Nhóm</th>
                    <th className="py-2 px-2 text-center">SL Excel</th>
                    <th className="py-2 px-2 text-center">SL Scan</th>
                    <th className="py-2 px-2">Trạng thái / Lệch</th>
                    <th className="py-2 px-2 text-right">TLV / Giá</th>
                    <th className="py-2 pl-2 pr-3">Ghi chú</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] xl:text-[13.5px]">
                  {pagedItems.map((item) => {
                    const type = getDiscrepancyType(item);
                    const rowBg =
                      type === 'matched'
                        ? 'bg-[#ecfdf5]/50 hover:bg-[#d1fae5]/45'
                        : type === 'extra' || type === 'overage'
                        ? 'bg-[#fff1f2]/55 hover:bg-[#ffe4e6]/45'
                        : type === 'shortage'
                        ? 'bg-[#fff7ed]/60 hover:bg-[#ffedd5]/50'
                        : 'hover:bg-[#f8fafc]';

                    return (
                      <tr key={item.id} className={`transition-colors ${rowBg}`}>
                        <td className="py-2 pl-4 pr-2 align-middle">
                          {item.isExtra ? (
                            <button
                              type="button"
                              onClick={() => handleSetItemQty(item, 0)}
                              title="Xóa mã ngoài file Excel"
                              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-[#fecdd3] bg-white text-[#be123c] hover:bg-[#ffe4e6] cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleToggleItemChecked(item)}
                              aria-label={item.slKiem > 0 ? 'Bỏ scan' : 'Đánh dấu đủ SL'}
                              className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-all cursor-pointer ${
                                type === 'matched'
                                  ? 'bg-[#059669] border-[#047857] text-white'
                                  : item.slKiem > 0
                                  ? 'bg-[#d97706] border-[#b45309] text-white'
                                  : 'bg-white border-[#cbd5e1] text-transparent hover:border-[#059669]'
                              }`}
                            >
                              <Check className="w-4 h-4" strokeWidth={2.8} />
                            </button>
                          )}
                        </td>

                        <td className="py-2 px-2">
                          <span className="font-mono-code font-extrabold text-[#0f172a]">
                            {item.barcode}
                          </span>
                        </td>

                        <td className="py-2 px-2 max-w-[260px]">
                          <div className="font-bold text-[#0f172a] leading-snug truncate" title={item.maHang}>
                            {item.maHang || '—'}
                          </div>
                          <div className="text-[11.5px] text-[#64748b] truncate" title={item.tenHang}>
                            {item.tenHang}
                            {item.mau ? ` · ${item.mau}` : ''}
                            {item.size && item.size !== '0' ? ` · Size ${item.size}` : ''}
                          </div>
                        </td>

                        <td className="py-2 px-2 whitespace-nowrap">
                          <span className="inline-block rounded bg-[#eff6ff] px-1.5 py-0.5 text-[11px] font-bold text-[#1d4ed8]">
                            {item.loai || '—'}
                          </span>
                          {item.nhomGia && (
                            <span className="ml-1 inline-block rounded bg-[#f1f5f9] px-1.5 py-0.5 text-[11px] font-semibold text-[#475569]">
                              {item.nhomGia}
                            </span>
                          )}
                        </td>

                        <td className="py-2 px-2 text-center font-bold text-[#334155] tabular-nums">
                          {item.soLuong}
                        </td>

                        <td className="py-2 px-2 text-center">
                          <div className="inline-flex items-center gap-1 rounded-lg border border-[#e2e8f0] bg-white p-0.5">
                            <button
                              type="button"
                              onClick={() => handleSetItemQty(item, item.slKiem - 1)}
                              aria-label="Giảm SL"
                              className="w-6 h-6 rounded inline-flex items-center justify-center text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a] cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="min-w-[24px] text-center font-extrabold text-[#0f172a] tabular-nums text-[12.5px] xl:text-[15px]">
                              {item.slKiem}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleSetItemQty(item, item.slKiem + 1)}
                              aria-label="Tăng SL"
                              className="w-6 h-6 rounded inline-flex items-center justify-center text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a] cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>

                        <td className="py-2 px-2">{renderStatusBadge(item)}</td>

                        <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">
                          <div className="text-[12.5px] xl:text-[15px] font-bold text-[#0f172a]">
                            {item.tlv > 0
                              ? `${item.tlv.toLocaleString('vi-VN', { maximumFractionDigits: 3 })} chỉ`
                              : '—'}
                          </div>
                          {item.giaBan > 0 && (
                            <div className="text-[11px] xl:text-[13px] text-[#64748b]">
                              {formatVND(item.giaBan)}
                            </div>
                          )}
                        </td>

                        <td className="py-2 pl-2 pr-4">
                          <button
                            type="button"
                            onClick={() => handleOpenEditModal(item)}
                            className="text-left w-full rounded-lg px-2 py-1 -mx-2 hover:bg-white/80 transition-colors cursor-pointer"
                          >
                            <div className="text-[12px] text-[#334155] truncate max-w-[160px]">
                              {item.ghiChuKiem || (
                                <span className="text-[#94a3b8]">+ Ghi chú</span>
                              )}
                            </div>
                            {item.thoiGianKiem && (
                              <div className="text-[10.5px] text-[#64748b] truncate">
                                {item.nguoiKiem} · {item.thoiGianKiem.split(' ')[1] || item.thoiGianKiem}
                              </div>
                            )}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Ultra-Compact 2-Line Mobile Rows */}
            <div className="md:hidden divide-y divide-[#f1f5f9]">
              {pagedItems.map((item) => {
                const type = getDiscrepancyType(item);
                const cardBg =
                  type === 'matched'
                    ? 'bg-[#ecfdf5]/55'
                    : type === 'extra' || type === 'overage'
                    ? 'bg-[#fff1f2]/55'
                    : type === 'shortage'
                    ? 'bg-[#fff7ed]/60'
                    : 'bg-white';

                return (
                  <div key={item.id} className={`px-2 py-1.5 flex items-center gap-2 ${cardBg}`}>
                    {item.isExtra ? (
                      <button
                        type="button"
                        onClick={() => handleSetItemQty(item, 0)}
                        aria-label="Xóa"
                        className="w-7 h-7 rounded-lg border border-[#fecdd3] bg-white text-[#be123c] inline-flex items-center justify-center shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleToggleItemChecked(item)}
                        aria-label="Đánh dấu kiểm"
                        className={`w-7 h-7 rounded-lg border inline-flex items-center justify-center shrink-0 ${
                          type === 'matched'
                            ? 'bg-[#059669] border-[#047857] text-white'
                            : item.slKiem > 0
                            ? 'bg-[#d97706] border-[#b45309] text-white'
                            : 'bg-white border-[#cbd5e1] text-transparent'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" strokeWidth={2.8} />
                      </button>
                    )}

                    <div className="min-w-0 flex-1">
                      {/* Line 1: Barcode + Badge + Inline Qty Stepper */}
                      <div className="flex items-center justify-between gap-1.5">
                        <div
                          onClick={() => handleOpenEditModal(item)}
                          className="flex items-center gap-1.5 min-w-0 cursor-pointer"
                        >
                          <span className="font-mono-code text-[12.5px] font-extrabold text-[#0f172a] truncate">
                            {item.barcode}
                          </span>
                          {renderStatusBadge(item)}
                        </div>

                        <div className="inline-flex items-center gap-0.5 rounded-md border border-[#e2e8f0] bg-white p-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleSetItemQty(item, item.slKiem - 1)}
                            aria-label="Giảm SL"
                            className="w-5 h-5 rounded inline-flex items-center justify-center text-[#64748b] active:bg-[#f1f5f9]"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="min-w-[18px] text-center text-[11.5px] font-extrabold text-[#0f172a] tabular-nums">
                            {item.slKiem}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleSetItemQty(item, item.slKiem + 1)}
                            aria-label="Tăng SL"
                            className="w-5 h-5 rounded inline-flex items-center justify-center text-[#64748b] active:bg-[#f1f5f9]"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      {/* Line 2: Category + Code/Name + Excel Qty & TLV */}
                      <div
                        onClick={() => handleOpenEditModal(item)}
                        className="mt-0.5 flex items-center justify-between gap-2 text-[11px] cursor-pointer"
                      >
                        <p className="truncate min-w-0 text-[#334155]">
                          {item.loai && (
                            <span className="font-extrabold text-[#1d4ed8] mr-1">{item.loai}</span>
                          )}
                          <span className="font-semibold text-[#1e293b]">
                            {item.maHang ? `${item.maHang} · ` : ''}
                          </span>
                          <span className="text-[#64748b]">{item.tenHang}</span>
                          {item.ghiChuKiem && (
                            <span className="ml-1 text-[#0e7490] font-semibold">· {item.ghiChuKiem}</span>
                          )}
                        </p>
                        <span className="shrink-0 text-[10.5px] text-[#64748b] tabular-nums">
                          SL:<strong>{item.soLuong}</strong>
                          {item.tlv > 0 && (
                            <> · <strong>{item.tlv.toLocaleString('vi-VN', { maximumFractionDigits: 3 })}</strong>c</>
                          )}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Pagination Footer */}
            {totalPages > 1 && (
              <div className="px-2.5 sm:px-4 py-1.5 sm:py-2.5 border-t border-[#eef2f6] bg-[#f8fafc] flex items-center justify-between gap-2">
                <span className="text-[11.5px] sm:text-[12px] text-[#64748b] tabular-nums">
                  Trang <strong>{safePage}</strong> / {totalPages}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="h-[30px] sm:h-[34px] px-2 sm:px-2.5 rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] disabled:opacity-45 text-[11.5px] sm:text-[12px] font-bold text-[#334155] inline-flex items-center gap-0.5 sm:gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    <span>Trước</span>
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="h-[30px] sm:h-[34px] px-2 sm:px-2.5 rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] disabled:opacity-45 text-[11.5px] sm:text-[12px] font-bold text-[#334155] inline-flex items-center gap-0.5 sm:gap-1 cursor-pointer"
                  >
                    <span>Sau</span>
                    <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {/* ==================== QR / BARCODE CAMERA SCANNER MODAL ==================== */}
      <QrScannerModal
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScanCode={handleProcessScan}
        recentLogs={recentLogs}
        checkedCount={stats.scannedItemCount}
        totalCount={stats.totalCount}
      />

      {/* ==================== MODAL: CẬP NHẬT SL & GHI CHÚ KIỂM KÊ ==================== */}
      {editItemTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-[1.5px] sm:p-4"
          onClick={() => setEditItemTarget(null)}
        >
          <div
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-[#e2e8f0] overflow-hidden pb-[env(safe-area-inset-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#e2e8f0] flex items-center justify-between">
              <div className="min-w-0">
                <h3 className="text-[15px] font-extrabold text-[#0f172a] font-mono-code truncate">
                  {editItemTarget.barcode}
                </h3>
                <p className="text-[12px] text-[#64748b] truncate">
                  {editItemTarget.maHang} · {editItemTarget.tenHang}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditItemTarget(null)}
                className="p-1.5 rounded-lg text-[#64748b] hover:bg-[#f1f5f9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditItem} className="p-5 space-y-3.5">
              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">
                  Số lượng thực tế kiểm được (SL tồn Excel: {editItemTarget.soLuong})
                </label>
                <input
                  type="number"
                  min={0}
                  value={editSlKiem}
                  onChange={(e) => setEditSlKiem(e.target.value)}
                  className="w-full h-[42px] rounded-xl border border-[#cbd5e1] px-3 text-[14px] font-bold text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">
                  Ghi chú kiểm kê
                </label>
                <textarea
                  rows={2}
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="VD: Đủ hàng tại tủ A2, thiếu 1 chiếc đang gửi xưởng..."
                  className="w-full rounded-xl border border-[#cbd5e1] p-3 text-[13px] text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditItemTarget(null)}
                  className="min-h-[40px] px-4 rounded-xl border border-[#cbd5e1] bg-white text-[13px] font-semibold text-[#475569] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] px-5 rounded-xl bg-[#059669] hover:bg-[#047857] text-[13px] font-bold text-white cursor-pointer"
                >
                  Lưu kiểm kê
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: XÁC NHẬN KIỂM LẠI TỪ ĐẦU ==================== */}
      {resetConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1.5px] p-4"
          onClick={() => setResetConfirmOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-2xl shadow-2xl border border-[#e2e8f0] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <span className="w-10 h-10 rounded-xl bg-[#fff1f2] text-[#be123c] inline-flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </span>
              <div>
                <h3 className="text-[15px] font-extrabold text-[#0f172a]">
                  Đặt lại toàn bộ phiên kiểm kê?
                </h3>
                <p className="mt-1 text-[12.5px] text-[#64748b] leading-relaxed">
                  Toàn bộ {stats.scannedItemCount.toLocaleString('vi-VN')} mã đã scan và{' '}
                  {stats.extraCount.toLocaleString('vi-VN')} mã ngoài file Excel sẽ được đặt lại về 0.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetConfirmOpen(false)}
                className="min-h-[38px] px-4 rounded-xl border border-[#cbd5e1] bg-white text-[13px] font-semibold text-[#475569] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => void handleResetAllChecks()}
                className="min-h-[38px] px-4 rounded-xl bg-[#be123c] hover:bg-[#9f1239] text-[13px] font-bold text-white cursor-pointer"
              >
                Xác nhận kiểm lại
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
