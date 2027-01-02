import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Copy,
  ExternalLink,
  FileText,
  Filter,
  FolderSearch,
  Gem,
  Gift,
  Link2,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Target,
  Trash2,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { formatDateVN, formatVND, getTodayVN } from '../services/sheetsApi';
import {
  BONUS_KPI_SHORT_STAFF,
  BONUS_STAFF_LIST,
  BONUS_STAFF_STYLE_BY_RANK,
  computeBillReward,
  type BillBonusRecord,
  type BonusSubTab,
  type ComboBonusRecord,
  type KpiTiktokRecord,
  type ThuCuMoiRecord,
  type VnttCategory,
  type VnttRecord,
  type VongKiengRecord,
  type VoucherSnRecord,
} from '../data/bonusReportData';
import {
  APPS_SCRIPT_REPLACE_COL_A_SNIPPET,
  BONUS_SHEET_NAMES,
  clearTikTokLinksFromKpiRows,
  countTikTokLinksInKpiRows,
  deleteBonusRowFromSheet,
  fetchFreshTiktokOrderDriveFolderIds,
  fetchKpiTiktokSheet,
  fetchVongKiengSheet,
  getCurrentBonusMonthIdVN,
  isAllowedBonusMonthId,
  MIN_BONUS_MONTH_ID,
  postBonusRowToSheet,
  replaceKpiTiktokColumnA,
  sanitizeBonusGoogleSheetUrl,
  saveBonusKpiMonthToCloud,
  saveCachedBonusKpiForMonth,
  scanTiktokDriveSubfolders,
  updateBonusRowInSheet,
  type LiveBonusData,
  type TiktokDriveFolderEntry,
} from '../services/bonusApi';
import {
  formatMonthLabelVN,
  resolveBonusTabKpiTargets,
  type BonusKpiLinkTab,
  type LiveKpiChecklistRow,
} from '../services/reportApi';
import {
  publishActivityNotification,
  type NotificationFocusRequest,
} from '../services/activityNotificationApi';
import {
  FOCUS_ROW_HIGHLIGHT_CLASS,
  matchesFocusQuery,
  normalizeFocusMatchText,
  useNotificationRowHighlight,
  useTimedHighlightState,
} from '../utils/notificationFocus';
import { isExcludedFromReportsStaff, matchesStaffDisplayName } from '../types/auth';
import {
  clearDriveAccessToken,
  formatFirebaseAuthError,
  getDriveAccessToken,
  signInWithGoogleDrive,
} from '../firebase';
import {
  buildAndUploadImagesPdfToDrive,
  copyTextToClipboard,
  DriveAuthError,
  extractGoogleDriveFolderId,
  inspectDriveFolderForPdf,
  isKpiPdfMergeRow,
} from '../services/drivePdfApi';
import {
  DrivePdfCopyModal,
  type DrivePdfModalState,
} from './DrivePdfCopyModal';
import { KpiTargetConfigModal } from './KpiTargetConfigModal';

interface BonusReportViewProps {
  activeSubTab: BonusSubTab;
  bonusData: LiveBonusData;
  activeMonthId: string;
  availableMonths: string[];
  onChangeMonth: (monthId: string) => void;
  isLoadingMonth?: boolean;
  kpiChecklist?: LiveKpiChecklistRow[];
  kpiMonthId?: string;
  isSavingKpiTargets?: boolean;
  onSaveKpiChecklist?: (nextChecklist: LiveKpiChecklistRow[]) => Promise<void> | void;
  isAdmin: boolean;
  canSelectAllStaff?: boolean;
  currentUserName?: string;
  currentUserCode?: string;
  staffOptions?: string[];
  onUpdateBonusData: (updater: (prev: LiveBonusData) => LiveBonusData) => void;
  onRefreshBonus: () => void;
  isSyncingSheet?: boolean;
  isSavingSheetConfig?: boolean;
  defaultGoogleSheetUrl?: string;
  onToggleMonthSync?: () => Promise<void> | void;
  onSaveMonthSheetUrl?: (url: string) => Promise<{ synced: boolean; errorMessage?: string }>;
  addModalTrigger: number;
  focusRequest?: NotificationFocusRequest | null;
  onNotify?: (type: 'success' | 'error', message: string) => void;
}

function stepBonusMonthId(monthId: string, delta: number): string {
  const [y, m] = monthId.split('-').map(Number);
  const d = new Date(y || 2026, (m || 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function parseVndInput(val: string): number {
  const digits = val.replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

function formatVndInput(val: string): string {
  const digits = val.replace(/[^\d]/g, '');
  return digits ? Number(digits).toLocaleString('vi-VN') : '';
}

type MobileBonusDetailModal =
  | { type: 'combo'; row: ComboBonusRecord }
  | { type: 'kpi_tiktok'; row: KpiTiktokRecord }
  | { type: 'vong_kieng'; row: VongKiengRecord }
  | { type: 'bill'; row: BillBonusRecord }
  | { type: 'vntt'; row: VnttRecord }
  | { type: 'kpi_row'; rowIdx: number }
  | { type: 'voucher_sn'; row: VoucherSnRecord }
  | { type: 'thu_cu_moi'; row: ThuCuMoiRecord };

export const BonusReportView: React.FC<BonusReportViewProps> = ({
  activeSubTab,
  bonusData,
  activeMonthId,
  availableMonths,
  onChangeMonth,
  isLoadingMonth = false,
  kpiChecklist = [],
  kpiMonthId,
  isSavingKpiTargets = false,
  onSaveKpiChecklist,
  isAdmin: rawIsAdmin,
  canSelectAllStaff,
  currentUserName,
  currentUserCode,
  staffOptions,
  onUpdateBonusData,
  onRefreshBonus,
  isSyncingSheet = false,
  isSavingSheetConfig = false,
  defaultGoogleSheetUrl = '',
  onToggleMonthSync,
  onSaveMonthSheetUrl,
  addModalTrigger,
  focusRequest,
  onNotify,
}) => {
  const currentMonthIdVN = getCurrentBonusMonthIdVN();
  const maxSelectableMonthId = stepBonusMonthId(currentMonthIdVN, 1);
  const isSyncPaused = Boolean(bonusData.sheetSyncPaused);
  const customMonthSheetUrl = sanitizeBonusGoogleSheetUrl(bonusData.googleSheetUrl);
  const effectiveOpenSheetUrl = customMonthSheetUrl || sanitizeBonusGoogleSheetUrl(defaultGoogleSheetUrl);
  // Per-month pause/resume controls whether this month is frozen; crossing into a new calendar month no longer locks past months
  const isArchivedMonth = isSyncPaused;
  const isAdmin = rawIsAdmin && !isSyncPaused;
  const allowAllStaff = canSelectAllStaff ?? rawIsAdmin;
  const lockedStaffName = !allowAllStaff ? (currentUserName || '').trim() : '';

  const [isSheetLinkOpen, setIsSheetLinkOpen] = useState(false);
  const [sheetUrlDraft, setSheetUrlDraft] = useState<string>(customMonthSheetUrl);

  useEffect(() => {
    setIsSheetLinkOpen(false);
    setSheetUrlDraft(customMonthSheetUrl);
  }, [activeMonthId]);

  useEffect(() => {
    if (!isSheetLinkOpen) {
      setSheetUrlDraft(customMonthSheetUrl);
    }
  }, [customMonthSheetUrl, isSheetLinkOpen]);

  const handleSubmitMonthSheetUrl = async (e?: React.FormEvent, explicitValue?: string) => {
    if (e) e.preventDefault();
    if (!onSaveMonthSheetUrl || isSavingSheetConfig) return;
    const raw = explicitValue !== undefined ? explicitValue : sheetUrlDraft;
    const res = await onSaveMonthSheetUrl(raw);
    if (res?.synced) {
      setIsSheetLinkOpen(false);
    }
  };

  const isManagerRoleLabel = (value?: string | null): boolean => {
    return isExcludedFromReportsStaff(undefined, value);
  };

  const mergedStaffList = useMemo(() => {
    const list: string[] = [...BONUS_STAFF_LIST];
    for (const candidate of staffOptions || []) {
      const trimmed = (candidate || '').trim();
      if (
        trimmed &&
        !isManagerRoleLabel(trimmed) &&
        !list.some((st) => matchesStaffDisplayName(trimmed, st))
      ) {
        list.push(trimmed);
      }
    }
    return list;
  }, [staffOptions]);

  const entryStaffOptions = useMemo(() => {
    if (lockedStaffName && !isManagerRoleLabel(lockedStaffName)) {
      return [lockedStaffName];
    }
    const list: string[] = [...mergedStaffList];
    const trimmedCurrent = (currentUserName || '').trim();
    if (
      trimmedCurrent &&
      !isManagerRoleLabel(trimmedCurrent) &&
      !list.some((st) => matchesStaffDisplayName(trimmedCurrent, st))
    ) {
      list.push(trimmedCurrent);
    }
    return list;
  }, [lockedStaffName, mergedStaffList, currentUserName]);

  // Voucher SN & Thu cũ mới allow choosing from ALL employees for every account
  const allStaffEntryOptions = useMemo(() => {
    const list: string[] = [...mergedStaffList];
    const candidates = [
      ...(bonusData.voucherStaffOptions || []),
      ...(bonusData.thuCuStaffOptions || []),
      (currentUserName || '').trim(),
    ];
    for (const candidate of candidates) {
      const trimmed = (candidate || '').trim();
      if (
        trimmed &&
        !isManagerRoleLabel(trimmed) &&
        !list.some((st) => matchesStaffDisplayName(trimmed, st))
      ) {
        list.push(trimmed);
      }
    }
    return list;
  }, [mergedStaffList, bonusData.voucherStaffOptions, bonusData.thuCuStaffOptions, currentUserName]);

  const bonusMonthLabel = formatMonthLabelVN(activeMonthId);
  const monthOptions = useMemo(
    () =>
      Array.from(new Set([currentMonthIdVN, activeMonthId, ...availableMonths]))
        .filter(isAllowedBonusMonthId)
        .sort((a, b) => b.localeCompare(a)),
    [currentMonthIdVN, activeMonthId, availableMonths]
  );
  const prevMonthId = stepBonusMonthId(activeMonthId, -1);
  const nextMonthId = stepBonusMonthId(activeMonthId, 1);
  const canGoPrev = prevMonthId >= MIN_BONUS_MONTH_ID;
  const canGoNext = nextMonthId <= maxSelectableMonthId;
  // Per-tab search & staff filter
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStaff, setSelectedStaff] = useState<string | null>(null);
  const [isSubmittingInline, setIsSubmittingInline] = useState(false);
  const [deletingRowId, setDeletingRowId] = useState<string | null>(null);
  const [highlightedBonusKey, setHighlightedBonusKey, highlightPulse, triggerBonusHighlight] =
    useTimedHighlightState();
  const lastHandledFocusTokenRef = useRef<number>(0);

  useNotificationRowHighlight(
    highlightedBonusKey ? `bonus:${highlightedBonusKey}` : null,
    highlightPulse,
    () => setHighlightedBonusKey(null)
  );

  useEffect(() => {
    if (!focusRequest || focusRequest.module !== 'bonus') return;
    if (lastHandledFocusTokenRef.current === focusRequest.token) return;
    const { subTab, recordId, searchQuery: focusQ, monthId } = focusRequest.target;
    if (monthId && isAllowedBonusMonthId(monthId) && monthId !== activeMonthId) {
      onChangeMonth(monthId);
      return;
    }

    const effectiveTab = (subTab || activeSubTab) as BonusSubTab;
    const qNorm = normalizeFocusMatchText(focusQ);

    if (effectiveTab === 'kpi') {
      const idx = bonusData.kpiRows.findIndex((item) => {
        if (recordId && String(item.rowIndex) === recordId) return true;
        return Boolean(qNorm && matchesFocusQuery([item.label, item.stt], focusQ));
      });
      if (idx >= 0) {
        lastHandledFocusTokenRef.current = focusRequest.token;
        setSelectedStaff(null);
        triggerBonusHighlight(`kpi-${idx}`);
      } else if (!recordId && !qNorm) {
        lastHandledFocusTokenRef.current = focusRequest.token;
      }
      return;
    }

    const matchList = <T extends { id: string }>(
      list: T[],
      getFields: (r: T) => Array<string | number | undefined>
    ): T | undefined => {
      if (recordId) {
        const byId = list.find((r) => r.id === recordId);
        if (byId) return byId;
      }
      if (qNorm) {
        return (
          list.find((r) => getFields(r).some((f) => normalizeFocusMatchText(String(f || '')) === qNorm)) ||
          list.find((r) => matchesFocusQuery(getFields(r), focusQ))
        );
      }
      return undefined;
    };

    let matchedId: string | undefined;
    if (effectiveTab === 'combo') {
      matchedId = matchList(bonusData.combo, (r) => [r.hoaDon, r.khachHang, r.nhanVien])?.id;
    } else if (effectiveTab === 'vong_kieng') {
      matchedId = matchList(bonusData.vongKieng || [], (r) => [r.hoaDon, r.khachHang, r.nhanVien])?.id;
    } else if (effectiveTab === 'bill') {
      matchedId = matchList(bonusData.bill, (r) => [r.hoaDon, r.maHang, r.nhanVien])?.id;
    } else if (effectiveTab === 'vntt') {
      matchedId = matchList(bonusData.vntt, (r) => [r.hoaDon, r.khachHang, r.nhanVien])?.id;
    } else if (effectiveTab === 'voucher_sn') {
      matchedId = matchList(bonusData.voucherSn, (r) => [r.soHd, r.tenKh, r.nhanVien])?.id;
    } else if (effectiveTab === 'thu_cu_moi') {
      matchedId = matchList(bonusData.thuCuMoi, (r) => [r.hoaDonDoi, r.khachHang, r.nhanVien])?.id;
    }

    if (matchedId) {
      lastHandledFocusTokenRef.current = focusRequest.token;
      setSelectedStaff(null);
      setSearchQuery('');
      triggerBonusHighlight(matchedId);
    } else if (!recordId && !qNorm) {
      lastHandledFocusTokenRef.current = focusRequest.token;
    }
  }, [focusRequest, activeSubTab, activeMonthId, bonusData, onChangeMonth, triggerBonusHighlight]);

  // Admin-only KPI Target Configuration modal (synced with SummaryReportView kpiChecklist)
  const [kpiTargetModalOpen, setKpiTargetModalOpen] = useState(false);
  const [kpiModalHighlightTab, setKpiModalHighlightTab] = useState<BonusKpiLinkTab | null>(null);

  const bonusKpiTargets = useMemo(
    () => resolveBonusTabKpiTargets(kpiChecklist),
    [kpiChecklist]
  );

  const openKpiTargetModal = (tab?: BonusKpiLinkTab | null) => {
    if (!rawIsAdmin || !onSaveKpiChecklist) return;
    setKpiModalHighlightTab(tab ?? (activeSubTab as BonusKpiLinkTab));
    setKpiTargetModalOpen(true);
  };

  // KPI Tiktok (inside Báo cáo thưởng Combo) state
  const [tiktokSearchQuery, setTiktokSearchQuery] = useState('');
  const [tiktokSelectedStaff, setTiktokSelectedStaff] = useState<string | null>(null);
  const [isScanningTiktokDrive, setIsScanningTiktokDrive] = useState(false);
  const [isRefreshingTiktokSheet, setIsRefreshingTiktokSheet] = useState(false);
  const [tiktokScriptHelp, setTiktokScriptHelp] = useState<{
    names: string[];
    entries: TiktokDriveFolderEntry[];
    error: string;
    title?: string;
  } | null>(null);
  const [copiedTiktokSnippet, setCopiedTiktokSnippet] = useState(false);
  const [copiedTiktokNames, setCopiedTiktokNames] = useState(false);

  // Mobile tap-to-open detail popup state (< md)
  const [mobileDetailModal, setMobileDetailModal] = useState<MobileBonusDetailModal | null>(null);

  // Reset search, staff filter & mobile popups when switching sub-tab
  useEffect(() => {
    setSearchQuery('');
    setSelectedStaff(null);
    setTiktokSearchQuery('');
    setTiktokSelectedStaff(null);
    setMobileDetailModal(null);
  }, [activeSubTab]);

  // ==================== KPI TAB STATE ====================
  // Top selector strictly lists the 5 Video TikTok report rows (Link video 1..5)
  const kpiSelectableRows = useMemo(
    () => bonusData.kpiRows.filter((r) => r.type === 'input').slice(0, 5),
    [bonusData.kpiRows]
  );

  const [kpiSelectedRowIdx, setKpiSelectedRowIdx] = useState<number>(0);
  const [kpiSelectedStaffIdx, setKpiSelectedStaffIdx] = useState<number>(0);
  const [kpiDraftValue, setKpiDraftValue] = useState<string>('');
  const [isSavingKpi, setIsSavingKpi] = useState(false);
  const kpiInputRef = useRef<HTMLInputElement>(null);

  // Copy link & Google Drive PDF merge (rows 1, 2, 6) state
  const [copiedKpiCellKey, setCopiedKpiCellKey] = useState<string | null>(null);
  const [mobileKpiStaffFilter, setMobileKpiStaffFilter] = useState<'all' | number>('all');
  const copiedKpiTimerRef = useRef<number | null>(null);
  const [drivePdfModal, setDrivePdfModal] = useState<DrivePdfModalState | null>(null);
  const [isSigningInDrive, setIsSigningInDrive] = useState(false);

  useEffect(() => {
    return () => {
      if (copiedKpiTimerRef.current !== null) {
        window.clearTimeout(copiedKpiTimerRef.current);
      }
    };
  }, []);

  const markKpiCellCopied = (cellKey: string) => {
    setCopiedKpiCellKey(cellKey);
    if (copiedKpiTimerRef.current !== null) {
      window.clearTimeout(copiedKpiTimerRef.current);
    }
    copiedKpiTimerRef.current = window.setTimeout(() => {
      setCopiedKpiCellKey((prev) => (prev === cellKey ? null : prev));
      copiedKpiTimerRef.current = null;
    }, 2200);
  };

  const handleCopyPlainKpiLink = async (cellKey: string, rawUrl: string, label?: string) => {
    if (!isAdmin) return;
    const clean = (rawUrl || '').trim();
    if (!clean) {
      onNotify?.('error', 'Ô này chưa có link để sao chép.');
      return;
    }
    const ok = await copyTextToClipboard(clean);
    if (ok) {
      markKpiCellCopied(cellKey);
      onNotify?.('success', label ? `Đã sao chép link ${label}.` : 'Đã sao chép link.');
    } else {
      onNotify?.('error', 'Không thể sao chép tự động trên trình duyệt này. Vui lòng thử lại.');
    }
  };

  const runDriveFolderInspect = async (
    base: Pick<
      DrivePdfModalState,
      'cellKey' | 'rowStt' | 'rowLabel' | 'cellLabel' | 'folderUrl' | 'folderId'
    >,
    accessToken: string
  ) => {
    setDrivePdfModal({
      ...base,
      step: 'inspecting',
      statusText: `Đang kiểm tra hình ảnh trong thư mục ${base.cellLabel}...`,
      errorMessage: null,
      inspection: null,
      result: null,
      copiedAutomatically: false,
    });

    try {
      const inspection = await inspectDriveFolderForPdf(
        base.folderId,
        accessToken,
        base.cellLabel
      );
      setDrivePdfModal((prev) =>
        prev && prev.cellKey === base.cellKey
          ? {
              ...prev,
              step: 'confirm',
              statusText: '',
              errorMessage: null,
              inspection,
            }
          : prev
      );
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearDriveAccessToken();
        setDrivePdfModal((prev) =>
          prev && prev.cellKey === base.cellKey
            ? {
                ...prev,
                step: 'needs_auth',
                statusText: '',
                errorMessage: err.message,
              }
            : prev
        );
        return;
      }
      setDrivePdfModal((prev) =>
        prev && prev.cellKey === base.cellKey
          ? {
              ...prev,
              step: 'error',
              statusText: '',
              errorMessage:
                err instanceof Error ? err.message : 'Không thể đọc thư mục Google Drive này.',
            }
          : prev
      );
    }
  };

  const handleCopyKpiCellAction = (params: {
    cellKey: string;
    rowStt: string;
    rowLabel: string;
    cellLabel: string;
    url: string;
  }) => {
    if (!isAdmin) return;
    const cleanUrl = (params.url || '').trim();
    if (!cleanUrl || cleanUrl === 'https://drive.google.com') {
      onNotify?.('error', `Ô "${params.cellLabel}" chưa có link Google Drive hợp lệ.`);
      return;
    }

    const folderId = isKpiPdfMergeRow(params.rowStt)
      ? extractGoogleDriveFolderId(cleanUrl)
      : null;

    if (!folderId) {
      void handleCopyPlainKpiLink(params.cellKey, cleanUrl, params.cellLabel);
      return;
    }

    const base = {
      cellKey: params.cellKey,
      rowStt: params.rowStt,
      rowLabel: params.rowLabel,
      cellLabel: params.cellLabel,
      folderUrl: cleanUrl,
      folderId,
    };

    const token = getDriveAccessToken();
    if (!token) {
      setDrivePdfModal({
        ...base,
        step: 'needs_auth',
        statusText: '',
        errorMessage: null,
        inspection: null,
        result: null,
        copiedAutomatically: false,
      });
      return;
    }

    void runDriveFolderInspect(base, token);
  };

  const handleSignInDriveForPdf = () => {
    if (!isAdmin || !drivePdfModal || isSigningInDrive) return;
    const target = {
      cellKey: drivePdfModal.cellKey,
      rowStt: drivePdfModal.rowStt,
      rowLabel: drivePdfModal.rowLabel,
      cellLabel: drivePdfModal.cellLabel,
      folderUrl: drivePdfModal.folderUrl,
      folderId: drivePdfModal.folderId,
    };
    setIsSigningInDrive(true);
    // Call signInWithPopup synchronously inside user click so iOS Safari & Chrome keep user activation
    signInWithGoogleDrive()
      .then(({ accessToken }) => {
        setIsSigningInDrive(false);
        void runDriveFolderInspect(target, accessToken);
      })
      .catch((err) => {
        setIsSigningInDrive(false);
        const diag = formatFirebaseAuthError(err);
        if (diag.isUserCancelled) return;
        setDrivePdfModal((prev) =>
          prev && prev.cellKey === target.cellKey
            ? {
                ...prev,
                step: 'needs_auth',
                errorMessage:
                  diag.message ||
                  (err instanceof Error ? err.message : 'Không thể đăng nhập Google Drive.'),
              }
            : prev
        );
      });
  };

  const handleConfirmDrivePdfMerge = async () => {
    if (!isAdmin || !drivePdfModal || !drivePdfModal.inspection) return;
    const token = getDriveAccessToken();
    if (!token) {
      setDrivePdfModal((prev) =>
        prev
          ? {
              ...prev,
              step: 'needs_auth',
              errorMessage: 'Phiên kết nối Google Drive đã hết hạn. Vui lòng đăng nhập lại.',
            }
          : prev
      );
      return;
    }

    const activeCellKey = drivePdfModal.cellKey;
    const inspection = drivePdfModal.inspection;

    setDrivePdfModal((prev) =>
      prev
        ? {
            ...prev,
            step: 'processing',
            statusText: `Đang tải ${inspection.images.length} hình ảnh từ Google Drive...`,
            errorMessage: null,
          }
        : prev
    );

    try {
      const result = await buildAndUploadImagesPdfToDrive({
        folderId: inspection.folderId,
        targetPdfName: inspection.targetPdfName,
        images: inspection.images,
        existingPdfId: inspection.existingPdf?.id || null,
        accessToken: token,
        onProgress: (statusText) => {
          setDrivePdfModal((prev) =>
            prev && prev.cellKey === activeCellKey ? { ...prev, statusText } : prev
          );
        },
      });

      const copied = await copyTextToClipboard(result.webViewLink);
      if (copied) {
        markKpiCellCopied(activeCellKey);
        onNotify?.(
          'success',
          `Đã tạo file ${result.fileName} (${result.imageCount} ảnh) trong Drive & sao chép link PDF!`
        );
      } else {
        onNotify?.(
          'success',
          `Đã tạo file ${result.fileName} (${result.imageCount} ảnh) trong Drive. Bấm "Sao chép link PDF" để copy.`
        );
      }

      setDrivePdfModal((prev) =>
        prev && prev.cellKey === activeCellKey
          ? {
              ...prev,
              step: 'done',
              statusText: '',
              errorMessage: null,
              result,
              copiedAutomatically: copied,
            }
          : prev
      );
    } catch (err) {
      if (err instanceof DriveAuthError) {
        clearDriveAccessToken();
        setDrivePdfModal((prev) =>
          prev && prev.cellKey === activeCellKey
            ? {
                ...prev,
                step: 'needs_auth',
                statusText: '',
                errorMessage: err.message,
              }
            : prev
        );
        return;
      }
      setDrivePdfModal((prev) =>
        prev && prev.cellKey === activeCellKey
          ? {
              ...prev,
              step: 'error',
              statusText: '',
              errorMessage:
                err instanceof Error ? err.message : 'Không thể tạo và lưu file PDF lên Google Drive.',
            }
          : prev
      );
    }
  };

  const handleRetryDrivePdfInspect = () => {
    if (!drivePdfModal) return;
    const token = getDriveAccessToken();
    const target = {
      cellKey: drivePdfModal.cellKey,
      rowStt: drivePdfModal.rowStt,
      rowLabel: drivePdfModal.rowLabel,
      cellLabel: drivePdfModal.cellLabel,
      folderUrl: drivePdfModal.folderUrl,
      folderId: drivePdfModal.folderId,
    };
    if (!token) {
      setDrivePdfModal((prev) =>
        prev ? { ...prev, step: 'needs_auth', errorMessage: null } : prev
      );
      return;
    }
    void runDriveFolderInspect(target, token);
  };

  const safeKpiRowIdx =
    kpiSelectedRowIdx < kpiSelectableRows.length ? kpiSelectedRowIdx : 0;
  const selectedKpiRow = kpiSelectableRows[safeKpiRowIdx] || kpiSelectableRows[0];
  const kpiStaffNames = useMemo(
    () =>
      bonusData.kpiStaffNames.length > 0
        ? bonusData.kpiStaffNames
        : [...BONUS_KPI_SHORT_STAFF],
    [bonusData.kpiStaffNames]
  );

  const allowedKpiStaffIndices = useMemo(() => {
    if (allowAllStaff) return kpiStaffNames.map((_, idx) => idx);
    return kpiStaffNames
      .map((st, idx) => (matchesStaffDisplayName(currentUserName, st) ? idx : -1))
      .filter((idx) => idx >= 0);
  }, [allowAllStaff, kpiStaffNames, currentUserName]);

  const effectiveKpiStaffIdx = allowedKpiStaffIndices.includes(kpiSelectedStaffIdx)
    ? kpiSelectedStaffIdx
    : (allowedKpiStaffIndices[0] ?? -1);

  useEffect(() => {
    if (
      !allowAllStaff &&
      allowedKpiStaffIndices.length > 0 &&
      !allowedKpiStaffIndices.includes(kpiSelectedStaffIdx)
    ) {
      setKpiSelectedStaffIdx(allowedKpiStaffIndices[0]);
    }
  }, [allowAllStaff, allowedKpiStaffIndices, kpiSelectedStaffIdx]);

  useEffect(() => {
    if (!selectedKpiRow || effectiveKpiStaffIdx < 0) {
      setKpiDraftValue('');
      return;
    }
    setKpiDraftValue(selectedKpiRow.values[effectiveKpiStaffIdx] || '');
  }, [selectedKpiRow, effectiveKpiStaffIdx]);

  const totalTiktokVideoLinks = useMemo(
    () => countTikTokLinksInKpiRows(bonusData.kpiRows),
    [bonusData.kpiRows]
  );
  const [confirmClearTiktokOpen, setConfirmClearTiktokOpen] = useState(false);
  const [isClearingTiktokLinks, setIsClearingTiktokLinks] = useState(false);

  const handleSaveKpiTopForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedKpiRow || isSavingKpi || isArchivedMonth) return;
    if (effectiveKpiStaffIdx < 0) {
      onNotify?.(
        'error',
        'Không tìm thấy cột KPI khớp với tên nhân viên hiện tại. Vui lòng liên hệ Quản trị viên.'
      );
      return;
    }
    const trimmed = kpiDraftValue.trim();

    // Build updated 5-staff values array for this Video TikTok KPI row
    const nextVals = [...selectedKpiRow.values];
    while (nextVals.length < 5) nextVals.push('');
    nextVals[effectiveKpiStaffIdx] = trimmed;

    const nextKpiRows = bonusData.kpiRows.map((row) => {
      if (row.type !== 'input' || row.rowIndex !== selectedKpiRow.rowIndex) return row;
      return { ...row, values: nextVals };
    });

    // Optimistic update in UI table + local cloud cache
    onUpdateBonusData((prev) => ({
      ...prev,
      kpiRows: nextKpiRows,
    }));
    saveCachedBonusKpiForMonth(activeMonthId, {
      kpiStaffNames,
      kpiRows: nextKpiRows,
    });

    setIsSavingKpi(true);
    try {
      const staffName = kpiStaffNames[effectiveKpiStaffIdx] || '';
      const { synced, errorMessage } = await saveBonusKpiMonthToCloud(
        activeMonthId,
        { kpiStaffNames, kpiRows: nextKpiRows },
        { code: currentUserCode, name: currentUserName }
      );
      if (synced) {
        onNotify?.(
          'success',
          `Đã cập nhật ${selectedKpiRow.label} của ${staffName} và lưu lên đám mây.`
        );
        void publishActivityNotification({
          module: 'bonus',
          actionText: `Vừa cập nhật Báo cáo KPI: ${selectedKpiRow.label}`,
          detail: `Nhân viên: ${staffName}${trimmed ? ` · Giá trị: ${trimmed}` : ' · Đã xóa link'}`,
          target: {
            subTab: 'kpi',
            recordId: String(selectedKpiRow.rowIndex),
            searchQuery: selectedKpiRow.label,
            monthId: activeMonthId,
            staffName,
          },
          actor: { code: currentUserCode, name: currentUserName },
        });
      } else {
        onNotify?.(
          'error',
          errorMessage ||
            `Đã cập nhật ${selectedKpiRow.label} tạm trên máy, nhưng chưa đồng bộ được lên đám mây.`
        );
      }
    } finally {
      setIsSavingKpi(false);
    }
  };

  const handleConfirmClearAllTiktokLinks = async () => {
    if (!isAdmin || isClearingTiktokLinks) return;
    const previousCount = countTikTokLinksInKpiRows(bonusData.kpiRows);
    const clearedRows = clearTikTokLinksFromKpiRows(bonusData.kpiRows);

    onUpdateBonusData((prev) => ({
      ...prev,
      kpiRows: clearedRows,
    }));
    saveCachedBonusKpiForMonth(activeMonthId, {
      kpiStaffNames,
      kpiRows: clearedRows,
    });
    setKpiDraftValue('');

    setIsClearingTiktokLinks(true);
    try {
      const { synced, errorMessage } = await saveBonusKpiMonthToCloud(
        activeMonthId,
        { kpiStaffNames, kpiRows: clearedRows },
        { code: currentUserCode, name: currentUserName }
      );
      setConfirmClearTiktokOpen(false);
      if (synced) {
        onNotify?.(
          'success',
          `Đã xóa toàn bộ ${previousCount} link Video TikTok trong ${bonusMonthLabel} và đồng bộ đám mây.`
        );
        void publishActivityNotification({
          module: 'bonus',
          actionText: `Đã xóa toàn bộ link Video TikTok (${bonusMonthLabel})`,
          detail: `Đã xóa ${previousCount} link Video TikTok trong BC KPI`,
          actor: { code: currentUserCode, name: currentUserName },
        });
      } else {
        onNotify?.(
          'error',
          errorMessage ||
            'Đã xóa tạm trên máy nhưng chưa đồng bộ được lên đám mây. Vui lòng thử lại.'
        );
      }
    } finally {
      setIsClearingTiktokLinks(false);
    }
  };

  // ==================== VOUCHER SN INLINE FORM & EDIT-LOCK STATE ====================
  const [vNgay, setVNgay] = useState(getTodayVN());
  const [vSoHd, setVSoHd] = useState('');
  const [vTenKh, setVTenKh] = useState('');
  const [vSanPham, setVSanPham] = useState('');
  const [vThanhTien, setVThanhTien] = useState('');
  const [vNhanVien, setVNhanVien] = useState('');
  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null);
  const voucherHdRef = useRef<HTMLInputElement>(null);

  const [isVoucherListEditMode, setIsVoucherListEditMode] = useState(false);
  const [isSavingVoucherList, setIsSavingVoucherList] = useState(false);
  const voucherEditSnapshotRef = useRef<VoucherSnRecord[] | null>(null);
  const pendingVoucherUpdatesRef = useRef<
    Map<string, { original: VoucherSnRecord; updated: VoucherSnRecord }>
  >(new Map());
  const pendingVoucherDeletesRef = useRef<VoucherSnRecord[]>([]);

  const resetVoucherForm = () => {
    setEditingVoucherId(null);
    setVNgay(getTodayVN());
    setVSoHd('');
    setVTenKh('');
    setVSanPham('');
    setVThanhTien('');
    setVNhanVien('');
  };

  const handleStartEditVoucherList = () => {
    if (isVoucherListEditMode || isSavingVoucherList) return;
    voucherEditSnapshotRef.current = bonusData.voucherSn.map((r) => ({ ...r }));
    pendingVoucherUpdatesRef.current = new Map();
    pendingVoucherDeletesRef.current = [];
    setIsVoucherListEditMode(true);
  };

  const handleCancelEditVoucherList = () => {
    if (!isVoucherListEditMode || isSavingVoucherList) return;
    const snapshot = voucherEditSnapshotRef.current;
    if (snapshot) {
      onUpdateBonusData((prev) => ({
        ...prev,
        voucherSn: snapshot,
      }));
    }
    voucherEditSnapshotRef.current = null;
    pendingVoucherUpdatesRef.current = new Map();
    pendingVoucherDeletesRef.current = [];
    if (editingVoucherId) {
      resetVoucherForm();
    }
    setIsVoucherListEditMode(false);
    onNotify?.('success', 'Đã hủy các thay đổi chưa lưu và khóa lại danh sách Voucher SN.');
  };

  const handleBeginEditVoucherRow = (row: VoucherSnRecord) => {
    if (!isVoucherListEditMode || !isAdmin) return;
    setEditingVoucherId(row.id);
    setVNgay(row.ngay);
    setVSoHd(row.soHd);
    setVTenKh(row.tenKh);
    setVSanPham(row.sanPham);
    setVThanhTien(row.thanhTien.toLocaleString('vi-VN'));
    setVNhanVien(row.nhanVien);
    setMobileDetailModal(null);
    voucherHdRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    voucherHdRef.current?.focus();
  };

  const handleSaveVoucherForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveStaff = vNhanVien.trim();
    if (!vSoHd.trim() || !vTenKh.trim() || !effectiveStaff) {
      onNotify?.('error', 'Vui lòng nhập Số HĐ, Tên KH và chọn Nhân viên.');
      return;
    }

    const existingRow = editingVoucherId
      ? bonusData.voucherSn.find((r) => r.id === editingVoucherId)
      : undefined;
    const amount = parseVndInput(vThanhTien);
    const payload: VoucherSnRecord = {
      id: editingVoucherId || `vsn-${Date.now()}`,
      rowNumber: existingRow?.rowNumber,
      cuaHang: 'HT23',
      ngay: vNgay || getTodayVN(),
      soHd: vSoHd.trim(),
      tenKh: vTenKh.trim(),
      sanPham: vSanPham.trim(),
      thanhTien: amount,
      nhanVien: effectiveStaff,
    };

    if (editingVoucherId) {
      if (!isVoucherListEditMode) {
        onNotify?.('error', 'Vui lòng bấm nút Sửa ở danh sách để chỉnh sửa phiếu.');
        return;
      }
      if (existingRow) {
        const prevPending = pendingVoucherUpdatesRef.current.get(editingVoucherId);
        pendingVoucherUpdatesRef.current.set(editingVoucherId, {
          original: prevPending ? prevPending.original : { ...existingRow },
          updated: payload,
        });
      }
      onUpdateBonusData((prev) => ({
        ...prev,
        voucherSn: prev.voucherSn.map((r) => (r.id === editingVoucherId ? payload : r)),
      }));
      resetVoucherForm();
      onNotify?.(
        'success',
        `Đã cập nhật tạm phiếu ${payload.soHd}. Bấm nút Lưu ở danh sách để chốt lên Google Sheets.`
      );
      return;
    }

    const rowValues: Array<string | number> = [
      payload.cuaHang,
      payload.ngay,
      payload.soHd,
      payload.tenKh,
      payload.sanPham,
      payload.thanhTien,
      payload.nhanVien,
    ];

    setIsSubmittingInline(true);
    onUpdateBonusData((prev) => ({
      ...prev,
      voucherSn: [payload, ...prev.voucherSn],
    }));
    const res = await postBonusRowToSheet(BONUS_SHEET_NAMES.voucherSn, rowValues);
    if (res.synced) {
      if (isVoucherListEditMode && voucherEditSnapshotRef.current) {
        voucherEditSnapshotRef.current = [payload, ...voucherEditSnapshotRef.current];
      }
      onRefreshBonus();
    }
    setIsSubmittingInline(false);
    if (res.synced) {
      onNotify?.('success', 'Đã lưu phiếu Voucher Sinh Nhật lên Google Sheets.');
      void publishActivityNotification({
        module: 'bonus',
        actionText: `Vừa nhập phiếu Voucher Sinh Nhật (${payload.soHd})`,
        detail: `KH: ${payload.tenKh} · NV: ${payload.nhanVien}`,
        target: {
          subTab: 'voucher_sn',
          recordId: payload.id,
          searchQuery: payload.soHd || payload.tenKh,
          monthId: activeMonthId,
          staffName: payload.nhanVien,
        },
        actor: { code: currentUserCode, name: currentUserName },
      });
    } else {
      onNotify?.(
        'error',
        'Đã lưu tạm phiếu Voucher Sinh Nhật trên thiết bị, nhưng chưa đồng bộ được lên Google Sheets. Vui lòng thử lại.'
      );
    }

    resetVoucherForm();
  };

  const handleDeleteVoucher = (row: VoucherSnRecord) => {
    if (!isVoucherListEditMode || isSavingVoucherList) return;

    const pendingUpdate = pendingVoucherUpdatesRef.current.get(row.id);
    const originalForDelete = pendingUpdate ? pendingUpdate.original : { ...row };
    pendingVoucherUpdatesRef.current.delete(row.id);
    if (!pendingVoucherDeletesRef.current.some((d) => d.id === row.id)) {
      pendingVoucherDeletesRef.current.push(originalForDelete);
    }

    if (editingVoucherId === row.id) {
      resetVoucherForm();
    }

    onUpdateBonusData((prev) => ({
      ...prev,
      voucherSn: prev.voucherSn.filter((v) => v.id !== row.id),
    }));
    onNotify?.(
      'success',
      `Đã xóa tạm phiếu Voucher ${row.soHd}. Bấm nút Lưu để chốt hoặc Hủy để hoàn tác.`
    );
  };

  const handleSaveVoucherList = async () => {
    if (!isVoucherListEditMode || isSavingVoucherList) return;

    // If user edited fields in the top form without clicking "Cập nhật" first, fold that edit in before saving
    if (editingVoucherId) {
      const effectiveStaff = vNhanVien.trim();
      if (!vSoHd.trim() || !vTenKh.trim() || !effectiveStaff) {
        onNotify?.('error', 'Vui lòng nhập đủ Số HĐ, Tên KH và Nhân viên trước khi bấm Lưu.');
        return;
      }
      const existingRow = bonusData.voucherSn.find((r) => r.id === editingVoucherId);
      if (existingRow) {
        const payload: VoucherSnRecord = {
          id: editingVoucherId,
          rowNumber: existingRow.rowNumber,
          cuaHang: 'HT23',
          ngay: vNgay || getTodayVN(),
          soHd: vSoHd.trim(),
          tenKh: vTenKh.trim(),
          sanPham: vSanPham.trim(),
          thanhTien: parseVndInput(vThanhTien),
          nhanVien: effectiveStaff,
        };
        const prevPending = pendingVoucherUpdatesRef.current.get(editingVoucherId);
        pendingVoucherUpdatesRef.current.set(editingVoucherId, {
          original: prevPending ? prevPending.original : { ...existingRow },
          updated: payload,
        });
        onUpdateBonusData((prev) => ({
          ...prev,
          voucherSn: prev.voucherSn.map((r) => (r.id === editingVoucherId ? payload : r)),
        }));
      }
      resetVoucherForm();
    }

    const updates = Array.from(pendingVoucherUpdatesRef.current.entries());
    const deletes = [...pendingVoucherDeletesRef.current].sort(
      (a, b) => (b.rowNumber || 0) - (a.rowNumber || 0)
    );

    if (updates.length === 0 && deletes.length === 0) {
      voucherEditSnapshotRef.current = null;
      setIsVoucherListEditMode(false);
      onNotify?.('success', 'Đã lưu và khóa lại danh sách phiếu Voucher SN.');
      return;
    }

    setIsSavingVoucherList(true);
    let updatedCount = 0;
    let deletedCount = 0;
    let failedCount = 0;
    let unsupportedError = false;
    const failedDeletes: VoucherSnRecord[] = [];

    for (const [id, entry] of updates) {
      const { original, updated } = entry;
      const rowValues: Array<string | number> = [
        updated.cuaHang,
        updated.ngay,
        updated.soHd,
        updated.tenKh,
        updated.sanPham,
        updated.thanhTien,
        updated.nhanVien,
      ];
      const res = await updateBonusRowInSheet(
        BONUS_SHEET_NAMES.voucherSn,
        original.rowNumber,
        rowValues,
        { col: 2, value: original.soHd, col2: 3, value2: original.tenKh }
      );
      if (res.synced) {
        updatedCount += 1;
        pendingVoucherUpdatesRef.current.delete(id);
      } else {
        failedCount += 1;
        if (res.unsupported) unsupportedError = true;
      }
    }

    for (const row of deletes) {
      const res = await deleteBonusRowFromSheet(BONUS_SHEET_NAMES.voucherSn, row.rowNumber, 7, {
        col: 2,
        value: row.soHd,
        col2: 3,
        value2: row.tenKh,
      });
      if (res.synced) {
        deletedCount += 1;
      } else {
        failedCount += 1;
        if (res.unsupported) unsupportedError = true;
        failedDeletes.push(row);
      }
    }

    pendingVoucherDeletesRef.current = failedDeletes;
    setIsSavingVoucherList(false);

    if (updatedCount > 0 || deletedCount > 0) {
      onRefreshBonus();
    }

    if (failedCount > 0) {
      onNotify?.(
        'error',
        unsupportedError
          ? 'Một số thay đổi chưa đồng bộ được: Apps Script hiện tại chưa hỗ trợ lệnh sửa/xóa.'
          : `Có ${failedCount} thao tác chưa đồng bộ được lên Google Sheets. Vui lòng thử bấm Lưu lại hoặc Hủy.`
      );
      return;
    }

    voucherEditSnapshotRef.current = null;
    pendingVoucherUpdatesRef.current = new Map();
    pendingVoucherDeletesRef.current = [];
    setIsVoucherListEditMode(false);

    const summaryParts: string[] = [];
    if (updatedCount > 0) summaryParts.push(`sửa ${updatedCount} phiếu`);
    if (deletedCount > 0) summaryParts.push(`xóa ${deletedCount} phiếu`);
    const summaryText = summaryParts.join(', ');

    onNotify?.('success', `Đã lưu thay đổi (${summaryText}) Voucher Sinh Nhật lên Google Sheets.`);
    void publishActivityNotification({
      module: 'bonus',
      actionText: `Vừa cập nhật danh sách Voucher Sinh Nhật (${summaryText})`,
      detail: `Cửa hàng: HT23`,
      actor: { code: currentUserCode, name: currentUserName },
    });
  };

  // ==================== THU CŨ MỚI INLINE FORM & EDIT-LOCK STATE ====================
  const [tHoaDonDoi, setTHoaDonDoi] = useState('');
  const [tKhachHang, setTKhachHang] = useState('');
  const [tSanPhamMoi, setTSanPhamMoi] = useState('');
  const [tThanhTien, setTThanhTien] = useState('');
  const [tNhanVien, setTNhanVien] = useState('');
  const [editingThuCuId, setEditingThuCuId] = useState<string | null>(null);
  const thuCuHdRef = useRef<HTMLInputElement>(null);

  const [isThuCuListEditMode, setIsThuCuListEditMode] = useState(false);
  const [isSavingThuCuList, setIsSavingThuCuList] = useState(false);
  const thuCuEditSnapshotRef = useRef<ThuCuMoiRecord[] | null>(null);
  const pendingThuCuUpdatesRef = useRef<
    Map<string, { original: ThuCuMoiRecord; updated: ThuCuMoiRecord }>
  >(new Map());
  const pendingThuCuDeletesRef = useRef<ThuCuMoiRecord[]>([]);

  const resetThuCuForm = () => {
    setEditingThuCuId(null);
    setTHoaDonDoi('');
    setTKhachHang('');
    setTSanPhamMoi('');
    setTThanhTien('');
    setTNhanVien('');
  };

  const handleStartEditThuCuList = () => {
    if (isThuCuListEditMode || isSavingThuCuList) return;
    thuCuEditSnapshotRef.current = bonusData.thuCuMoi.map((r) => ({ ...r }));
    pendingThuCuUpdatesRef.current = new Map();
    pendingThuCuDeletesRef.current = [];
    setIsThuCuListEditMode(true);
  };

  const handleCancelEditThuCuList = () => {
    if (!isThuCuListEditMode || isSavingThuCuList) return;
    const snapshot = thuCuEditSnapshotRef.current;
    if (snapshot) {
      onUpdateBonusData((prev) => ({
        ...prev,
        thuCuMoi: snapshot,
      }));
    }
    thuCuEditSnapshotRef.current = null;
    pendingThuCuUpdatesRef.current = new Map();
    pendingThuCuDeletesRef.current = [];
    if (editingThuCuId) {
      resetThuCuForm();
    }
    setIsThuCuListEditMode(false);
    onNotify?.('success', 'Đã hủy các thay đổi chưa lưu và khóa lại danh sách Thu cũ mới.');
  };

  const handleBeginEditThuCuRow = (row: ThuCuMoiRecord) => {
    if (!isThuCuListEditMode || !isAdmin) return;
    setEditingThuCuId(row.id);
    setTHoaDonDoi(row.hoaDonDoi);
    setTKhachHang(row.khachHang);
    setTSanPhamMoi(row.sanPhamMoi);
    setTThanhTien(row.thanhTien.toLocaleString('vi-VN'));
    setTNhanVien(row.nhanVien);
    setMobileDetailModal(null);
    thuCuHdRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    thuCuHdRef.current?.focus();
  };

  const handleSaveThuCuForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveStaff = tNhanVien.trim();
    if (!tHoaDonDoi.trim() || !tKhachHang.trim() || !effectiveStaff) {
      onNotify?.('error', 'Vui lòng nhập Hoá đơn đổi, Khách hàng và chọn Nhân viên.');
      return;
    }

    const existingRow = editingThuCuId
      ? bonusData.thuCuMoi.find((r) => r.id === editingThuCuId)
      : undefined;
    const amount = parseVndInput(tThanhTien);
    const payload: ThuCuMoiRecord = {
      id: editingThuCuId || `tcm-${Date.now()}`,
      rowNumber: existingRow?.rowNumber,
      cuaHang: 'HT23',
      hoaDonDoi: tHoaDonDoi.trim(),
      khachHang: tKhachHang.trim(),
      sanPhamMoi: tSanPhamMoi.trim(),
      thanhTien: amount,
      nhanVien: effectiveStaff,
    };

    if (editingThuCuId) {
      if (!isThuCuListEditMode) {
        onNotify?.('error', 'Vui lòng bấm nút Sửa ở danh sách để chỉnh sửa phiếu.');
        return;
      }
      if (existingRow) {
        const prevPending = pendingThuCuUpdatesRef.current.get(editingThuCuId);
        pendingThuCuUpdatesRef.current.set(editingThuCuId, {
          original: prevPending ? prevPending.original : { ...existingRow },
          updated: payload,
        });
      }
      onUpdateBonusData((prev) => ({
        ...prev,
        thuCuMoi: prev.thuCuMoi.map((r) => (r.id === editingThuCuId ? payload : r)),
      }));
      resetThuCuForm();
      onNotify?.(
        'success',
        `Đã cập nhật tạm phiếu ${payload.hoaDonDoi}. Bấm nút Lưu ở danh sách để chốt lên Google Sheets.`
      );
      return;
    }

    const rowValues: Array<string | number> = [
      payload.cuaHang,
      payload.hoaDonDoi,
      payload.khachHang,
      payload.sanPhamMoi,
      payload.thanhTien,
      payload.nhanVien,
    ];

    setIsSubmittingInline(true);
    onUpdateBonusData((prev) => ({
      ...prev,
      thuCuMoi: [payload, ...prev.thuCuMoi],
    }));
    const res = await postBonusRowToSheet(BONUS_SHEET_NAMES.thuCuMoi, rowValues);
    if (res.synced) {
      if (isThuCuListEditMode && thuCuEditSnapshotRef.current) {
        thuCuEditSnapshotRef.current = [payload, ...thuCuEditSnapshotRef.current];
      }
      onRefreshBonus();
    }
    setIsSubmittingInline(false);
    if (res.synced) {
      onNotify?.('success', 'Đã lưu phiếu Thu cũ đổi mới lên Google Sheets.');
      void publishActivityNotification({
        module: 'bonus',
        actionText: `Vừa nhập phiếu Thu cũ đổi mới (${payload.hoaDonDoi})`,
        detail: `KH: ${payload.khachHang} · NV: ${payload.nhanVien}`,
        target: {
          subTab: 'thu_cu_moi',
          recordId: payload.id,
          searchQuery: payload.hoaDonDoi || payload.khachHang,
          monthId: activeMonthId,
          staffName: payload.nhanVien,
        },
        actor: { code: currentUserCode, name: currentUserName },
      });
    } else {
      onNotify?.(
        'error',
        'Đã lưu tạm phiếu Thu cũ đổi mới trên thiết bị, nhưng chưa đồng bộ được lên Google Sheets. Vui lòng thử lại.'
      );
    }

    resetThuCuForm();
  };

  const handleDeleteThuCu = (row: ThuCuMoiRecord) => {
    if (!isThuCuListEditMode || isSavingThuCuList) return;

    const pendingUpdate = pendingThuCuUpdatesRef.current.get(row.id);
    const originalForDelete = pendingUpdate ? pendingUpdate.original : { ...row };
    pendingThuCuUpdatesRef.current.delete(row.id);
    if (!pendingThuCuDeletesRef.current.some((d) => d.id === row.id)) {
      pendingThuCuDeletesRef.current.push(originalForDelete);
    }

    if (editingThuCuId === row.id) {
      resetThuCuForm();
    }

    onUpdateBonusData((prev) => ({
      ...prev,
      thuCuMoi: prev.thuCuMoi.filter((t) => t.id !== row.id),
    }));
    onNotify?.(
      'success',
      `Đã xóa tạm phiếu Thu cũ mới ${row.hoaDonDoi}. Bấm nút Lưu để chốt hoặc Hủy để hoàn tác.`
    );
  };

  const handleSaveThuCuList = async () => {
    if (!isThuCuListEditMode || isSavingThuCuList) return;

    if (editingThuCuId) {
      const effectiveStaff = tNhanVien.trim();
      if (!tHoaDonDoi.trim() || !tKhachHang.trim() || !effectiveStaff) {
        onNotify?.('error', 'Vui lòng nhập đủ Hoá đơn đổi, Khách hàng và Nhân viên trước khi bấm Lưu.');
        return;
      }
      const existingRow = bonusData.thuCuMoi.find((r) => r.id === editingThuCuId);
      if (existingRow) {
        const payload: ThuCuMoiRecord = {
          id: editingThuCuId,
          rowNumber: existingRow.rowNumber,
          cuaHang: 'HT23',
          hoaDonDoi: tHoaDonDoi.trim(),
          khachHang: tKhachHang.trim(),
          sanPhamMoi: tSanPhamMoi.trim(),
          thanhTien: parseVndInput(tThanhTien),
          nhanVien: effectiveStaff,
        };
        const prevPending = pendingThuCuUpdatesRef.current.get(editingThuCuId);
        pendingThuCuUpdatesRef.current.set(editingThuCuId, {
          original: prevPending ? prevPending.original : { ...existingRow },
          updated: payload,
        });
        onUpdateBonusData((prev) => ({
          ...prev,
          thuCuMoi: prev.thuCuMoi.map((r) => (r.id === editingThuCuId ? payload : r)),
        }));
      }
      resetThuCuForm();
    }

    const updates = Array.from(pendingThuCuUpdatesRef.current.entries());
    const deletes = [...pendingThuCuDeletesRef.current].sort(
      (a, b) => (b.rowNumber || 0) - (a.rowNumber || 0)
    );

    if (updates.length === 0 && deletes.length === 0) {
      thuCuEditSnapshotRef.current = null;
      setIsThuCuListEditMode(false);
      onNotify?.('success', 'Đã lưu và khóa lại danh sách phiếu Thu cũ mới.');
      return;
    }

    setIsSavingThuCuList(true);
    let updatedCount = 0;
    let deletedCount = 0;
    let failedCount = 0;
    let unsupportedError = false;
    const failedDeletes: ThuCuMoiRecord[] = [];

    for (const [id, entry] of updates) {
      const { original, updated } = entry;
      const rowValues: Array<string | number> = [
        updated.cuaHang,
        updated.hoaDonDoi,
        updated.khachHang,
        updated.sanPhamMoi,
        updated.thanhTien,
        updated.nhanVien,
      ];
      const res = await updateBonusRowInSheet(
        BONUS_SHEET_NAMES.thuCuMoi,
        original.rowNumber,
        rowValues,
        { col: 1, value: original.hoaDonDoi, col2: 2, value2: original.khachHang }
      );
      if (res.synced) {
        updatedCount += 1;
        pendingThuCuUpdatesRef.current.delete(id);
      } else {
        failedCount += 1;
        if (res.unsupported) unsupportedError = true;
      }
    }

    for (const row of deletes) {
      const res = await deleteBonusRowFromSheet(BONUS_SHEET_NAMES.thuCuMoi, row.rowNumber, 6, {
        col: 1,
        value: row.hoaDonDoi,
        col2: 2,
        value2: row.khachHang,
      });
      if (res.synced) {
        deletedCount += 1;
      } else {
        failedCount += 1;
        if (res.unsupported) unsupportedError = true;
        failedDeletes.push(row);
      }
    }

    pendingThuCuDeletesRef.current = failedDeletes;
    setIsSavingThuCuList(false);

    if (updatedCount > 0 || deletedCount > 0) {
      onRefreshBonus();
    }

    if (failedCount > 0) {
      onNotify?.(
        'error',
        unsupportedError
          ? 'Một số thay đổi chưa đồng bộ được: Apps Script hiện tại chưa hỗ trợ lệnh sửa/xóa.'
          : `Có ${failedCount} thao tác chưa đồng bộ được lên Google Sheets. Vui lòng thử bấm Lưu lại hoặc Hủy.`
      );
      return;
    }

    thuCuEditSnapshotRef.current = null;
    pendingThuCuUpdatesRef.current = new Map();
    pendingThuCuDeletesRef.current = [];
    setIsThuCuListEditMode(false);

    const summaryParts: string[] = [];
    if (updatedCount > 0) summaryParts.push(`sửa ${updatedCount} phiếu`);
    if (deletedCount > 0) summaryParts.push(`xóa ${deletedCount} phiếu`);
    const summaryText = summaryParts.join(', ');

    onNotify?.('success', `Đã lưu thay đổi (${summaryText}) Thu cũ đổi mới lên Google Sheets.`);
    void publishActivityNotification({
      module: 'bonus',
      actionText: `Vừa cập nhật danh sách Thu cũ đổi mới (${summaryText})`,
      detail: `Cửa hàng: HT23`,
      actor: { code: currentUserCode, name: currentUserName },
    });
  };

  // Auto-revert uncommitted list edits if user navigates away from Voucher SN or Thu cũ mới sub-tab
  useEffect(() => {
    if (activeSubTab !== 'voucher_sn' && isVoucherListEditMode && !isSavingVoucherList) {
      const snapshot = voucherEditSnapshotRef.current;
      if (snapshot) {
        onUpdateBonusData((prev) => ({ ...prev, voucherSn: snapshot }));
      }
      voucherEditSnapshotRef.current = null;
      pendingVoucherUpdatesRef.current = new Map();
      pendingVoucherDeletesRef.current = [];
      if (editingVoucherId) resetVoucherForm();
      setIsVoucherListEditMode(false);
    }
    if (activeSubTab !== 'thu_cu_moi' && isThuCuListEditMode && !isSavingThuCuList) {
      const snapshot = thuCuEditSnapshotRef.current;
      if (snapshot) {
        onUpdateBonusData((prev) => ({ ...prev, thuCuMoi: snapshot }));
      }
      thuCuEditSnapshotRef.current = null;
      pendingThuCuUpdatesRef.current = new Map();
      pendingThuCuDeletesRef.current = [];
      if (editingThuCuId) resetThuCuForm();
      setIsThuCuListEditMode(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSubTab]);

  // ==================== ADD / EDIT MODAL FOR COMBO, BILL, VNTT, VÒNG/KIỀNG ====================
  const [modalMode, setModalMode] = useState<'combo' | 'bill' | 'vntt' | 'vong_kieng' | null>(
    null
  );
  const [editingRecordId, setEditingRecordId] = useState<string | null>(null);

  // Combo draft
  const [cHoaDon, setCHoaDon] = useState('');
  const [cKhachHang, setCKhachHang] = useState('');
  const [c10K, setC10K] = useState('');
  const [c14K, setC14K] = useState('');
  const [c18K, setC18K] = useState('');
  const [cCharm24K, setCCharm24K] = useState('');
  const [cSlCombo, setCSlCombo] = useState('1');
  const [cThuong, setCThuong] = useState('40.000');
  const [cNhanVien, setCNhanVien] = useState<string>(
    () => lockedStaffName || BONUS_STAFF_LIST[0]
  );

  // Bill draft
  const [bHoaDon, setBHoaDon] = useState('');
  const [bMaHang, setBMaHang] = useState('');
  const [bGiaTri, setBGiaTri] = useState('');
  const [bNhanVien, setBNhanVien] = useState<string>(
    () => lockedStaffName || BONUS_STAFF_LIST[0]
  );

  // VNTT draft
  const [vnHoaDon, setVnHoaDon] = useState('');
  const [vnMaHang, setVnMaHang] = useState('');
  const [vnKhachHang, setVnKhachHang] = useState('');
  const [vnCategories, setVnCategories] = useState<VnttCategory[]>(['VNTT']);
  const [vnSoLuong, setVnSoLuong] = useState('1');
  const [vnThanhTien, setVnThanhTien] = useState('');
  const [vnNhanVien, setVnNhanVien] = useState<string>(
    () => lockedStaffName || BONUS_STAFF_LIST[3]
  );

  // Vòng/Kiềng draft
  const [vkHoaDon, setVkHoaDon] = useState('');
  const [vkKhachHang, setVkKhachHang] = useState('');
  const [vkSanPham, setVkSanPham] = useState('');
  const [vkGiaTriBill, setVkGiaTriBill] = useState('');
  const [vkNhanVien, setVkNhanVien] = useState<string>(
    () => lockedStaffName || BONUS_STAFF_LIST[0]
  );

  useEffect(() => {
    if (!lockedStaffName) return;
    setCNhanVien(lockedStaffName);
    setBNhanVien(lockedStaffName);
    setVnNhanVien(lockedStaffName);
    setVkNhanVien(lockedStaffName);
  }, [lockedStaffName]);

  useEffect(() => {
    if (!isArchivedMonth) return;
    setIsVoucherListEditMode(false);
    setIsThuCuListEditMode(false);
    setEditingVoucherId(null);
    setEditingThuCuId(null);
    setModalMode(null);
  }, [isArchivedMonth]);

  const openAddForActiveTab = () => {
    if (isArchivedMonth) return;
    if (!isAdmin && activeSubTab !== 'voucher_sn' && activeSubTab !== 'thu_cu_moi') {
      return;
    }
    setEditingRecordId(null);
    if (activeSubTab === 'combo') {
      setCHoaDon('');
      setCKhachHang('');
      setC10K('');
      setC14K('');
      setC18K('');
      setCCharm24K('');
      setCSlCombo('1');
      setCThuong('40.000');
      setCNhanVien(lockedStaffName || mergedStaffList[0] || BONUS_STAFF_LIST[0]);
      setModalMode('combo');
    } else if (activeSubTab === 'bill') {
      setBHoaDon('');
      setBMaHang('');
      setBGiaTri('');
      setBNhanVien(lockedStaffName || mergedStaffList[0] || BONUS_STAFF_LIST[0]);
      setModalMode('bill');
    } else if (activeSubTab === 'vntt') {
      setVnHoaDon('');
      setVnMaHang('');
      setVnKhachHang('');
      setVnCategories(['VNTT']);
      setVnSoLuong('1');
      setVnThanhTien('');
      setVnNhanVien(lockedStaffName || mergedStaffList[3] || BONUS_STAFF_LIST[3]);
      setModalMode('vntt');
    } else if (activeSubTab === 'vong_kieng') {
      setVkHoaDon('');
      setVkKhachHang('');
      setVkSanPham('');
      setVkGiaTriBill('');
      setVkNhanVien(lockedStaffName || mergedStaffList[0] || BONUS_STAFF_LIST[0]);
      setModalMode('vong_kieng');
    } else if (activeSubTab === 'voucher_sn') {
      setEditingVoucherId(null);
      voucherHdRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      voucherHdRef.current?.focus();
    } else if (activeSubTab === 'thu_cu_moi') {
      setEditingThuCuId(null);
      thuCuHdRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      thuCuHdRef.current?.focus();
    } else if (activeSubTab === 'kpi') {
      kpiInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      kpiInputRef.current?.focus();
    }
  };

  const prevTriggerRef = useRef(addModalTrigger);
  useEffect(() => {
    if (addModalTrigger !== prevTriggerRef.current) {
      prevTriggerRef.current = addModalTrigger;
      openAddForActiveTab();
    }
  });

  const handleSubmitModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (modalMode === 'combo') {
      if (!cHoaDon.trim() || !cKhachHang.trim()) return;
      const sl = Math.max(1, Number(cSlCombo) || 1);
      const rewardVal = parseVndInput(cThuong) || sl * 40000;
      const payload: ComboBonusRecord = {
        id: editingRecordId || `cb-${Date.now()}`,
        hoaDon: cHoaDon.trim(),
        khachHang: cKhachHang.trim(),
        sp10K: c10K.trim(),
        sp14K: c14K.trim(),
        sp18K: c18K.trim(),
        charm24K: cCharm24K.trim(),
        slCombo: sl,
        thuong: rewardVal,
        nhanVien: cNhanVien,
      };
      onUpdateBonusData((prev) => ({
        ...prev,
        combo: editingRecordId
          ? prev.combo.map((r) => (r.id === editingRecordId ? payload : r))
          : [payload, ...prev.combo],
        // Clear static sheet override summary so totals recalculate accurately after local edits
        comboStaffSummary: [],
      }));
      onNotify?.('success', editingRecordId ? 'Đã cập nhật đơn Combo.' : 'Đã thêm đơn thưởng Combo.');
      void publishActivityNotification({
        module: 'bonus',
        actionText: editingRecordId
          ? `Vừa cập nhật đơn thưởng Combo (${payload.hoaDon})`
          : `Vừa thêm đơn thưởng Combo (${payload.hoaDon})`,
        detail: `KH: ${payload.khachHang} · NV: ${payload.nhanVien}`,
        actor: { code: currentUserCode, name: currentUserName },
      });
    } else if (modalMode === 'bill') {
      if (!bHoaDon.trim()) return;
      const payload: BillBonusRecord = {
        id: editingRecordId || `bl-${Date.now()}`,
        hoaDon: bHoaDon.trim(),
        maHang: bMaHang.trim(),
        giaTriBill: parseVndInput(bGiaTri),
        nhanVien: bNhanVien,
      };
      onUpdateBonusData((prev) => ({
        ...prev,
        bill: editingRecordId
          ? prev.bill.map((r) => (r.id === editingRecordId ? payload : r))
          : [payload, ...prev.bill],
        billStaffSummary: [],
      }));
      onNotify?.('success', editingRecordId ? 'Đã cập nhật đơn thưởng Bill.' : 'Đã thêm đơn thưởng Bill.');
      void publishActivityNotification({
        module: 'bonus',
        actionText: editingRecordId
          ? `Vừa cập nhật đơn thưởng Bill (${payload.hoaDon})`
          : `Vừa thêm đơn thưởng Bill (${payload.hoaDon})`,
        detail: `NV: ${payload.nhanVien}`,
        actor: { code: currentUserCode, name: currentUserName },
      });
    } else if (modalMode === 'vntt') {
      if (!vnHoaDon.trim()) return;
      const payload: VnttRecord = {
        id: editingRecordId || `vn-${Date.now()}`,
        hoaDon: vnHoaDon.trim(),
        maHang: vnMaHang.trim(),
        khachHang: vnKhachHang.trim(),
        phanLoai: vnCategories.length > 0 ? vnCategories : ['VNTT'],
        soLuong: Math.max(1, Number(vnSoLuong) || 1),
        thanhTien: parseVndInput(vnThanhTien),
        nhanVien: vnNhanVien,
      };
      onUpdateBonusData((prev) => ({
        ...prev,
        vntt: editingRecordId
          ? prev.vntt.map((r) => (r.id === editingRecordId ? payload : r))
          : [payload, ...prev.vntt],
      }));
      onNotify?.('success', editingRecordId ? 'Đã cập nhật đơn VNTT.' : 'Đã thêm đơn VNTT & TTP.');
      void publishActivityNotification({
        module: 'bonus',
        actionText: editingRecordId
          ? `Vừa cập nhật đơn VNTT (${payload.hoaDon})`
          : `Vừa thêm đơn VNTT & TTP (${payload.hoaDon})`,
        detail: `KH: ${payload.khachHang || '—'} · NV: ${payload.nhanVien}`,
        actor: { code: currentUserCode, name: currentUserName },
      });
    } else if (modalMode === 'vong_kieng') {
      if (!vkHoaDon.trim() || !vkKhachHang.trim()) return;
      const existingRow = editingRecordId
        ? (bonusData.vongKieng || []).find((r) => r.id === editingRecordId)
        : undefined;
      const payload: VongKiengRecord = {
        id: editingRecordId || `vk-${Date.now()}`,
        rowNumber: existingRow?.rowNumber,
        hoaDon: vkHoaDon.trim(),
        khachHang: vkKhachHang.trim(),
        sanPham: vkSanPham.trim(),
        giaTriBill: parseVndInput(vkGiaTriBill),
        nhanVien: vkNhanVien,
      };
      const rowValues: Array<string | number> = [
        payload.hoaDon,
        payload.khachHang,
        payload.sanPham,
        payload.giaTriBill,
        payload.nhanVien,
      ];
      const targetSheet = bonusData.vongKiengSheetName || BONUS_SHEET_NAMES.vongKieng;
      const currentEditId = editingRecordId;

      onUpdateBonusData((prev) => {
        const list = Array.isArray(prev.vongKieng) ? prev.vongKieng : [];
        return {
          ...prev,
          vongKieng: currentEditId
            ? list.map((r) => (r.id === currentEditId ? payload : r))
            : [payload, ...list],
        };
      });

      setModalMode(null);
      setEditingRecordId(null);

      if (currentEditId) {
        const res = await updateBonusRowInSheet(
          targetSheet,
          existingRow?.rowNumber,
          rowValues,
          existingRow
            ? { col: 0, value: existingRow.hoaDon, col2: 1, value2: existingRow.khachHang }
            : undefined
        );
        if (res.synced) {
          onRefreshBonus();
          onNotify?.('success', 'Đã cập nhật hoá đơn Vòng/Kiềng lên Google Sheets.');
          void publishActivityNotification({
            module: 'bonus',
            actionText: `Vừa cập nhật hoá đơn Vòng/Kiềng (${payload.hoaDon})`,
            detail: `KH: ${payload.khachHang} · NV: ${payload.nhanVien}`,
            actor: { code: currentUserCode, name: currentUserName },
          });
        } else {
          onNotify?.(
            'success',
            'Đã cập nhật hoá đơn Vòng/Kiềng trên ứng dụng (chờ đồng bộ Google Sheets).'
          );
        }
      } else {
        const res = await postBonusRowToSheet(targetSheet, rowValues);
        if (res.synced) {
          onRefreshBonus();
          onNotify?.('success', 'Đã lưu hoá đơn Vòng/Kiềng lên sheet VÒNG/KIỀNG.');
          void publishActivityNotification({
            module: 'bonus',
            actionText: `Vừa thêm hoá đơn Vòng/Kiềng (${payload.hoaDon})`,
            detail: `KH: ${payload.khachHang} · NV: ${payload.nhanVien}`,
            actor: { code: currentUserCode, name: currentUserName },
          });
        } else {
          onNotify?.(
            'success',
            'Đã lưu hoá đơn Vòng/Kiềng trên ứng dụng (chờ đồng bộ sheet VÒNG/KIỀNG).'
          );
        }
      }
      return;
    }
    setModalMode(null);
    setEditingRecordId(null);
  };

  const handleDeleteVongKieng = async (row: VongKiengRecord) => {
    if (deletingRowId) return;
    setDeletingRowId(row.id);
    const targetSheet = bonusData.vongKiengSheetName || BONUS_SHEET_NAMES.vongKieng;
    const res = await deleteBonusRowFromSheet(targetSheet, row.rowNumber, 5, {
      col: 0,
      value: row.hoaDon,
      col2: 1,
      value2: row.khachHang,
    });
    setDeletingRowId(null);

    onUpdateBonusData((prev) => ({
      ...prev,
      vongKieng: (prev.vongKieng || [])
        .filter((v) => v.id !== row.id)
        .map((v) =>
          row.rowNumber && v.rowNumber && v.rowNumber > row.rowNumber
            ? { ...v, rowNumber: v.rowNumber - 1 }
            : v
        ),
    }));

    if (res.synced) {
      onRefreshBonus();
      onNotify?.('success', `Đã xóa hoá đơn Vòng/Kiềng ${row.hoaDon} trên Google Sheets.`);
      void publishActivityNotification({
        module: 'bonus',
        actionText: `Vừa xóa hoá đơn Vòng/Kiềng (${row.hoaDon})`,
        detail: `KH: ${row.khachHang} · NV: ${row.nhanVien}`,
        actor: { code: currentUserCode, name: currentUserName },
      });
    } else {
      onNotify?.('success', `Đã xóa hoá đơn Vòng/Kiềng ${row.hoaDon} trên ứng dụng.`);
    }
  };

  // Automatically sync Vòng/Kiềng from Google Sheet "VÒNG/KIỀNG" when viewing current month & periodically in background
  useEffect(() => {
    if (activeSubTab !== 'vong_kieng' || isArchivedMonth) return;
    let cancelled = false;

    const syncVongKiengSilently = async () => {
      try {
        const res = await fetchVongKiengSheet();
        if (cancelled) return;
        onUpdateBonusData((prev) => ({
          ...prev,
          vongKieng: res.records,
          vongKiengSheetName: res.sheetName,
          lastSyncedAt: new Date().toISOString(),
        }));
      } catch {
        // Silent background sync; preserve existing data if offline
      }
    };

    void syncVongKiengSilently();

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncVongKiengSilently();
      }
    }, 45_000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncVongKiengSilently();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [activeSubTab, isArchivedMonth, onUpdateBonusData]);

  const toggleStaffFilter = (name: string) => {
    setSelectedStaff((prev) => (prev === name ? null : name));
  };

  // ==================== AGGREGATIONS FOR TAB 1 (COMBO) ====================
  const comboSummary = useMemo(() => {
    const map = new Map<string, { combos: number; reward: number }>();
    for (const s of mergedStaffList) map.set(s, { combos: 0, reward: 0 });

    if (bonusData.comboStaffSummary.length > 0) {
      for (const s of bonusData.comboStaffSummary) {
        if (isExcludedFromReportsStaff(undefined, s.name)) continue;
        map.set(s.name, { combos: s.count, reward: s.reward });
      }
    } else {
      for (const r of bonusData.combo) {
        if (isExcludedFromReportsStaff(undefined, r.nhanVien)) continue;
        const cur = map.get(r.nhanVien) || { combos: 0, reward: 0 };
        cur.combos += r.slCombo;
        cur.reward += r.thuong;
        map.set(r.nhanVien, cur);
      }
    }

    const rows = Array.from(map.entries())
      .map(([name, val]) => ({ name, ...val }))
      .sort((a, b) => b.reward - a.reward || b.combos - a.combos)
      .map((row, idx) => ({
        ...row,
        dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
        bar: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].bar,
      }));
    const totalCombos = rows.reduce((s, r) => s + r.combos, 0);
    const totalReward = rows.reduce((s, r) => s + r.reward, 0);
    const maxReward = Math.max(1, ...rows.map((r) => r.reward));
    return { rows, totalCombos, totalReward, maxReward };
  }, [bonusData.combo, bonusData.comboStaffSummary, mergedStaffList]);

  const filteredCombo = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bonusData.combo.filter((r) => {
      if (isExcludedFromReportsStaff(undefined, r.nhanVien)) return false;
      if (selectedStaff && r.nhanVien !== selectedStaff) return false;
      if (!q) return true;
      return (
        r.hoaDon.toLowerCase().includes(q) ||
        r.khachHang.toLowerCase().includes(q) ||
        r.sp10K.toLowerCase().includes(q) ||
        r.sp14K.toLowerCase().includes(q) ||
        r.sp18K.toLowerCase().includes(q) ||
        r.charm24K.toLowerCase().includes(q) ||
        r.nhanVien.toLowerCase().includes(q)
      );
    });
  }, [bonusData.combo, searchQuery, selectedStaff]);

  // ==================== AGGREGATIONS & ACTIONS FOR KPI TIKTOK ====================
  const kpiTiktokRecords: KpiTiktokRecord[] = useMemo(
    () =>
      (Array.isArray(bonusData.kpiTiktok) ? bonusData.kpiTiktok : []).filter(
        (r) => !isExcludedFromReportsStaff(undefined, r.nhanVien)
      ),
    [bonusData.kpiTiktok]
  );

  const kpiTiktokSummary = useMemo(() => {
    const map = new Map<string, { count: number; revenue: number }>();
    for (const s of mergedStaffList) map.set(s, { count: 0, revenue: 0 });
    for (const r of kpiTiktokRecords) {
      const staffKey = r.nhanVien || 'Chưa phân NV';
      if (isExcludedFromReportsStaff(undefined, staffKey)) continue;
      const cur = map.get(staffKey) || { count: 0, revenue: 0 };
      cur.count += 1;
      cur.revenue += r.thanhTien || 0;
      map.set(staffKey, cur);
    }

    const rows = Array.from(map.entries())
      .map(([name, val]) => ({ name, ...val }))
      .sort((a, b) => b.count - a.count || b.revenue - a.revenue)
      .map((row, idx) => ({
        ...row,
        dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
        bar: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].bar,
      }));
    const totalOrders = kpiTiktokRecords.length;
    const totalRevenue = kpiTiktokRecords.reduce((s, r) => s + (r.thanhTien || 0), 0);
    const maxCount = Math.max(5, ...rows.map((r) => r.count));
    return { rows, totalOrders, totalRevenue, maxCount };
  }, [kpiTiktokRecords, mergedStaffList]);

  const filteredKpiTiktok = useMemo(() => {
    const q = tiktokSearchQuery.trim().toLowerCase();
    return kpiTiktokRecords.filter((r) => {
      if (tiktokSelectedStaff) {
        const staffLabel = r.nhanVien || 'Chưa phân NV';
        if (staffLabel !== tiktokSelectedStaff) return false;
      }
      if (!q) return true;
      return (
        r.hoaDon.toLowerCase().includes(q) ||
        r.khachHang.toLowerCase().includes(q) ||
        r.sanPham.toLowerCase().includes(q) ||
        r.nhanVien.toLowerCase().includes(q) ||
        r.cuaHang.toLowerCase().includes(q)
      );
    });
  }, [kpiTiktokRecords, tiktokSearchQuery, tiktokSelectedStaff]);

  // ==================== AGGREGATIONS FOR VÒNG/KIỀNG ====================
  const vongKiengRecords: VongKiengRecord[] = useMemo(
    () =>
      (Array.isArray(bonusData.vongKieng) ? bonusData.vongKieng : []).filter(
        (r) => !isExcludedFromReportsStaff(undefined, r.nhanVien)
      ),
    [bonusData.vongKieng]
  );

  const vongKiengSummary = useMemo(() => {
    const map = new Map<string, { bills: number; totalValue: number }>();
    for (const s of mergedStaffList) map.set(s, { bills: 0, totalValue: 0 });
    for (const r of vongKiengRecords) {
      const staffKey = r.nhanVien || 'Chưa phân NV';
      if (isExcludedFromReportsStaff(undefined, staffKey)) continue;
      const cur = map.get(staffKey) || { bills: 0, totalValue: 0 };
      cur.bills += 1;
      cur.totalValue += r.giaTriBill || 0;
      map.set(staffKey, cur);
    }

    const rows = Array.from(map.entries())
      .map(([name, val]) => ({ name, ...val }))
      .sort((a, b) => b.totalValue - a.totalValue || b.bills - a.bills)
      .map((row, idx) => ({
        ...row,
        dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
        bar: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].bar,
      }));
    const totalBills = vongKiengRecords.length;
    const totalValue = vongKiengRecords.reduce((s, r) => s + (r.giaTriBill || 0), 0);
    const maxValue = Math.max(1, ...rows.map((r) => r.totalValue));
    return { rows, totalBills, totalValue, maxValue };
  }, [vongKiengRecords, mergedStaffList]);

  const filteredVongKieng = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return vongKiengRecords.filter((r) => {
      if (selectedStaff) {
        const staffLabel = r.nhanVien || 'Chưa phân NV';
        if (staffLabel !== selectedStaff) return false;
      }
      if (!q) return true;
      return (
        r.hoaDon.toLowerCase().includes(q) ||
        r.khachHang.toLowerCase().includes(q) ||
        r.sanPham.toLowerCase().includes(q) ||
        r.nhanVien.toLowerCase().includes(q)
      );
    });
  }, [vongKiengRecords, searchQuery, selectedStaff]);

  const handleRefreshKpiTiktok = async () => {
    if (isArchivedMonth || isRefreshingTiktokSheet || isScanningTiktokDrive) return;
    setIsRefreshingTiktokSheet(true);
    try {
      const res = await fetchKpiTiktokSheet();
      onUpdateBonusData((prev) => ({
        ...prev,
        kpiTiktok: res.records,
        kpiTiktokSheetName: res.sheetName,
        lastSyncedAt: new Date().toISOString(),
      }));
      onNotify?.('success', `Đã tải lại dữ liệu sheet "${res.sheetName}" (${res.records.length} đơn).`);
    } catch (err) {
      onNotify?.(
        'error',
        err instanceof Error ? err.message : 'Không thể tải dữ liệu sheet KPI tiktok.'
      );
    } finally {
      setIsRefreshingTiktokSheet(false);
    }
  };

  const handleScanTiktokDrive = async () => {
    if (isArchivedMonth || isScanningTiktokDrive) return;
    setIsScanningTiktokDrive(true);
    setTiktokScriptHelp(null);
    try {
      const folderIds = await fetchFreshTiktokOrderDriveFolderIds(bonusData.kpiRows);
      if (folderIds.length === 0) {
        onNotify?.(
          'error',
          'Chưa tìm thấy 5 link thư mục Google Drive ở dòng "Đơn bán TikTok" trong bảng nhập liệu Báo cáo KPI.'
        );
        return;
      }

      const scanRes = await scanTiktokDriveSubfolders(folderIds);
      if (!scanRes.ok) {
        onNotify?.(
          'error',
          scanRes.errorMessage || 'Không thể quét thư mục Google Drive lúc này.'
        );
        return;
      }

      if (scanRes.names.length === 0 && (scanRes.partialFailureCount ?? 0) > 0) {
        onNotify?.(
          'error',
          'Không thể đọc được các link Google Drive (kiểm tra quyền chia sẻ công khai) nên tạm giữ nguyên cột A sheet KPI tiktok.'
        );
        return;
      }

      const replaceRes = await replaceKpiTiktokColumnA(
        scanRes.entries,
        bonusData.kpiTiktokSheetName
      );

      if (!replaceRes.synced) {
        if (replaceRes.unsupported) {
          setTiktokScriptHelp({
            names: scanRes.names,
            entries: scanRes.entries,
            error:
              replaceRes.error ||
              'Google Apps Script chưa có lệnh xử lý "replace_col_a" để tự xóa cột A & cột E từ dòng 2 và dán dữ liệu mới.',
          });
        }
        onNotify?.(
          'error',
          replaceRes.error || 'Chưa cập nhật được sheet KPI tiktok.'
        );
        return;
      }

      let latestRecords = replaceRes.records;
      let resolvedSheetName = replaceRes.sheetName || bonusData.kpiTiktokSheetName;
      if (!latestRecords) {
        try {
          const fetched = await fetchKpiTiktokSheet();
          latestRecords = fetched.records;
          resolvedSheetName = fetched.sheetName;
        } catch {
          latestRecords = bonusData.kpiTiktok;
        }
      }

      onUpdateBonusData((prev) => ({
        ...prev,
        kpiTiktok: latestRecords || [],
        kpiTiktokSheetName: resolvedSheetName || prev.kpiTiktokSheetName,
        lastSyncedAt: new Date().toISOString(),
      }));
      setTiktokSelectedStaff(null);
      setTiktokSearchQuery('');

      const needsColEScriptUpgrade =
        scanRes.entries.some((e) => Boolean(e.link)) && replaceRes.colEUpdated === false;
      if (needsColEScriptUpgrade) {
        setTiktokScriptHelp({
          title:
            'Đã cập nhật cột A — Cần cập nhật đoạn mã "replace_col_a" để tự động dán link vào cột E (File đính kèm)',
          names: scanRes.names,
          entries: scanRes.entries,
          error:
            'Apps Script hiện tại đang dùng bản cũ nên mới chỉ ghi cột A. Hãy thay thế đoạn lệnh "replace_col_a" bên dưới vào Apps Script và triển khai phiên bản mới để tự dán link thư mục vào cột E.',
        });
      }

      if (scanRes.names.length === 0) {
        onNotify?.(
          'success',
          `Không có thư mục con nào có dấu "-". Đã xóa dữ liệu cột A & cột E từ dòng 2 của sheet ${
            resolvedSheetName || 'KPI tiktok'
          }.`
        );
      } else if (needsColEScriptUpgrade) {
        onNotify?.(
          'error',
          `Đã dán ${scanRes.names.length} mã vào cột A, nhưng cần cập nhật mã Apps Script mới để dán link vào cột E (File đính kèm).`
        );
      } else {
        const partialNote =
          scanRes.partialFailureCount && scanRes.partialFailureCount > 0
            ? ` (lưu ý: ${scanRes.partialFailureCount} link Drive chưa đọc được)`
            : '';
        onNotify?.(
          'success',
          `Đã quét ${scanRes.names.length} mã có dấu "-" từ Drive và cập nhật cột A + cột E (File đính kèm) sheet ${
            resolvedSheetName || 'KPI tiktok'
          }${partialNote}.`
        );
      }
    } finally {
      setIsScanningTiktokDrive(false);
    }
  };

  const handleCopyTiktokSnippet = async () => {
    try {
      await navigator.clipboard.writeText(APPS_SCRIPT_REPLACE_COL_A_SNIPPET);
      setCopiedTiktokSnippet(true);
      window.setTimeout(() => setCopiedTiktokSnippet(false), 2500);
    } catch {
      onNotify?.('error', 'Không thể tự copy mã. Vui lòng bôi đen đoạn mã và copy thủ công.');
    }
  };

  const handleCopyTiktokNames = async (items: Array<string | TiktokDriveFolderEntry>) => {
    try {
      const text = items
        .map((item) =>
          typeof item === 'string'
            ? item
            : item.link
            ? `${item.name}\t${item.link}`
            : item.name
        )
        .join('\n');
      await navigator.clipboard.writeText(text);
      setCopiedTiktokNames(true);
      window.setTimeout(() => setCopiedTiktokNames(false), 2500);
    } catch {
      onNotify?.('error', 'Không thể tự copy danh sách mã.');
    }
  };

  // ==================== AGGREGATIONS FOR TAB 2 (BILL) ====================
  const billSummary = useMemo(() => {
    const map = new Map<string, { c15to25: number; cGe25: number; total: number; reward: number }>();
    for (const s of mergedStaffList) map.set(s, { c15to25: 0, cGe25: 0, total: 0, reward: 0 });
    for (const r of bonusData.bill) {
      if (isExcludedFromReportsStaff(undefined, r.nhanVien)) continue;
      const cur = map.get(r.nhanVien) || { c15to25: 0, cGe25: 0, total: 0, reward: 0 };
      if (r.giaTriBill >= 25_000_000) {
        cur.cGe25 += 1;
      } else {
        cur.c15to25 += 1;
      }
      cur.total += 1;
      cur.reward += computeBillReward(r.giaTriBill);
      map.set(r.nhanVien, cur);
    }

    // Apply exact rounded sheet rewards when present
    if (bonusData.billStaffSummary.length > 0) {
      for (const s of bonusData.billStaffSummary) {
        if (isExcludedFromReportsStaff(undefined, s.name)) continue;
        const cur = map.get(s.name);
        if (cur) {
          cur.reward = s.reward;
        }
      }
    }

    const rows = Array.from(map.entries())
      .map(([name, val]) => ({ name, ...val }))
      .sort((a, b) => b.reward - a.reward || b.total - a.total)
      .map((row, idx) => ({
        ...row,
        dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
        bar: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].bar,
      }));
    const totalBills = rows.reduce((s, r) => s + r.total, 0);
    const totalReward = rows.reduce((s, r) => s + r.reward, 0);
    const maxReward = Math.max(1, ...rows.map((r) => r.reward));
    return { rows, totalBills, totalReward, maxReward };
  }, [bonusData.bill, bonusData.billStaffSummary, mergedStaffList]);

  const filteredBill = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bonusData.bill.filter((r) => {
      if (isExcludedFromReportsStaff(undefined, r.nhanVien)) return false;
      if (selectedStaff && r.nhanVien !== selectedStaff) return false;
      if (!q) return true;
      return (
        r.hoaDon.toLowerCase().includes(q) ||
        r.maHang.toLowerCase().includes(q) ||
        r.nhanVien.toLowerCase().includes(q)
      );
    });
  }, [bonusData.bill, searchQuery, selectedStaff]);

  // ==================== AGGREGATIONS FOR TAB 3 (VNTT) ====================
  const vnttSummary = useMemo(() => {
    const map = new Map<string, { orders: number; revenue: number }>();
    for (const s of mergedStaffList) map.set(s, { orders: 0, revenue: 0 });
    for (const r of bonusData.vntt) {
      if (isExcludedFromReportsStaff(undefined, r.nhanVien)) continue;
      const cur = map.get(r.nhanVien) || { orders: 0, revenue: 0 };
      cur.orders += 1;
      cur.revenue += r.thanhTien;
      map.set(r.nhanVien, cur);
    }
    const rows = Array.from(map.entries())
      .map(([name, val]) => ({ name, ...val }))
      .sort((a, b) => b.orders - a.orders || b.revenue - a.revenue)
      .map((row, idx) => ({
        ...row,
        dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
        bar: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].bar,
      }));
    const totalOrders = rows.reduce((s, r) => s + r.orders, 0);
    const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
    const maxRevenue = Math.max(1, ...rows.map((r) => r.revenue));
    return { rows, totalOrders, totalRevenue, maxRevenue };
  }, [bonusData.vntt, mergedStaffList]);

  const filteredVntt = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bonusData.vntt.filter((r) => {
      if (isExcludedFromReportsStaff(undefined, r.nhanVien)) return false;
      if (selectedStaff && r.nhanVien !== selectedStaff) return false;
      if (!q) return true;
      return (
        r.hoaDon.toLowerCase().includes(q) ||
        r.maHang.toLowerCase().includes(q) ||
        r.khachHang.toLowerCase().includes(q) ||
        r.nhanVien.toLowerCase().includes(q)
      );
    });
  }, [bonusData.vntt, searchQuery, selectedStaff]);

  // ==================== FILTERED TAB 5 (VOUCHER SN) & TAB 6 (THU CŨ MỚI) ====================
  const filteredVoucherSn = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bonusData.voucherSn.filter((r) => {
      if (isExcludedFromReportsStaff(undefined, r.nhanVien)) return false;
      if (selectedStaff && r.nhanVien !== selectedStaff) return false;
      if (!q) return true;
      return (
        r.soHd.toLowerCase().includes(q) ||
        r.tenKh.toLowerCase().includes(q) ||
        r.sanPham.toLowerCase().includes(q) ||
        r.nhanVien.toLowerCase().includes(q)
      );
    });
  }, [bonusData.voucherSn, searchQuery, selectedStaff]);

  const voucherStaffPills = useMemo(() => {
    const names = Array.from(
      new Set([
        ...mergedStaffList,
        ...bonusData.voucherStaffOptions,
        ...bonusData.voucherSn.map((r) => r.nhanVien).filter(Boolean),
      ])
    ).filter((n) => !isManagerRoleLabel(n));
    return names.map((name, idx) => ({
      name,
      dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
    }));
  }, [mergedStaffList, bonusData.voucherStaffOptions, bonusData.voucherSn]);

  const filteredThuCu = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bonusData.thuCuMoi.filter((r) => {
      if (isExcludedFromReportsStaff(undefined, r.nhanVien)) return false;
      if (selectedStaff && r.nhanVien !== selectedStaff) return false;
      if (!q) return true;
      return (
        r.hoaDonDoi.toLowerCase().includes(q) ||
        r.khachHang.toLowerCase().includes(q) ||
        r.sanPhamMoi.toLowerCase().includes(q) ||
        r.nhanVien.toLowerCase().includes(q)
      );
    });
  }, [bonusData.thuCuMoi, searchQuery, selectedStaff]);

  const thuCuStaffPills = useMemo(() => {
    const names = Array.from(
      new Set([
        ...mergedStaffList,
        ...bonusData.thuCuStaffOptions,
        ...bonusData.thuCuMoi.map((r) => r.nhanVien).filter(Boolean),
      ])
    ).filter((n) => !isManagerRoleLabel(n));
    return names.map((name, idx) => ({
      name,
      dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
    }));
  }, [mergedStaffList, bonusData.thuCuStaffOptions, bonusData.thuCuMoi]);

  const voucherSummary = useMemo(() => {
    const map = new Map<string, { count: number; totalValue: number }>();
    for (const s of mergedStaffList) map.set(s, { count: 0, totalValue: 0 });
    for (const r of bonusData.voucherSn) {
      if (isExcludedFromReportsStaff(undefined, r.nhanVien)) continue;
      const key = (r.nhanVien || '').trim();
      if (!key) continue;
      const matchedKey =
        Array.from(map.keys()).find((k) => matchesStaffDisplayName(k, key)) || key;
      const cur = map.get(matchedKey) || { count: 0, totalValue: 0 };
      cur.count += 1;
      cur.totalValue += r.thanhTien || 0;
      map.set(matchedKey, cur);
    }
    const rows = Array.from(map.entries())
      .map(([name, val]) => ({ name, ...val }))
      .sort((a, b) => b.count - a.count || b.totalValue - a.totalValue)
      .map((row, idx) => ({
        ...row,
        dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
        bar: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].bar,
      }));
    const totalCount = rows.reduce((s, r) => s + r.count, 0);
    const totalValue = rows.reduce((s, r) => s + r.totalValue, 0);
    return { rows, totalCount, totalValue };
  }, [bonusData.voucherSn, mergedStaffList]);

  const thuCuSummary = useMemo(() => {
    const map = new Map<string, { count: number; totalValue: number }>();
    for (const s of mergedStaffList) map.set(s, { count: 0, totalValue: 0 });
    for (const r of bonusData.thuCuMoi) {
      if (isExcludedFromReportsStaff(undefined, r.nhanVien)) continue;
      const key = (r.nhanVien || '').trim();
      if (!key) continue;
      const matchedKey =
        Array.from(map.keys()).find((k) => matchesStaffDisplayName(k, key)) || key;
      const cur = map.get(matchedKey) || { count: 0, totalValue: 0 };
      cur.count += 1;
      cur.totalValue += r.thanhTien || 0;
      map.set(matchedKey, cur);
    }
    const rows = Array.from(map.entries())
      .map(([name, val]) => ({ name, ...val }))
      .sort((a, b) => b.count - a.count || b.totalValue - a.totalValue)
      .map((row, idx) => ({
        ...row,
        dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
        bar: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].bar,
      }));
    const totalCount = rows.reduce((s, r) => s + r.count, 0);
    const totalValue = rows.reduce((s, r) => s + r.totalValue, 0);
    return { rows, totalCount, totalValue };
  }, [bonusData.thuCuMoi, mergedStaffList]);

  const kpiVideoSummary = useMemo(() => {
    const rows = kpiStaffNames
      .map((shortName, staffIdx) => {
        let count = 0;
        for (const r of kpiSelectableRows) {
          const val = (r.values[staffIdx] || '').trim();
          if (val.length > 0) count += 1;
        }
        const fullName =
          mergedStaffList.find((st) => matchesStaffDisplayName(st, shortName)) || shortName;
        return {
          staffIdx,
          shortName,
          name: fullName,
          count,
        };
      })
      .sort((a, b) => b.count - a.count)
      .map((row, idx) => ({
        ...row,
        dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
        bar: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].bar,
      }));
    const totalVideos = rows.reduce((s, r) => s + r.count, 0);
    return { rows, totalVideos };
  }, [kpiStaffNames, kpiSelectableRows, mergedStaffList]);

  // Reusable KPI Target Chip + 5-Card Progress Grid (matching KPI Tiktok design across all tabs)
  const renderKpiTargetChip = (tab: BonusKpiLinkTab) => {
    const cfg = bonusKpiTargets[tab];
    const hasTarget = cfg.target !== null && cfg.target > 0;
    const label = hasTarget
      ? `Target KPI: ${cfg.target} ${cfg.unit}/NV`
      : 'Chưa đặt Target KPI';

    if (rawIsAdmin && onSaveKpiChecklist) {
      return (
        <button
          type="button"
          onClick={() => openKpiTargetModal(tab)}
          title="Nhấn để chỉnh sửa Target KPI cho mục này"
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-bold transition-colors cursor-pointer ${
            hasTarget
              ? 'bg-[#eff6ff] hover:bg-[#dbeafe] border-[#bfdbfe] text-[#1d4ed8]'
              : 'bg-[#fffbeb] hover:bg-[#fef3c7] border-[#fde68a] text-[#b45309]'
          }`}
        >
          <Target className="w-3 h-3 shrink-0" />
          <span>{label}</span>
          <Pencil className="w-2.5 h-2.5 shrink-0 opacity-75" />
        </button>
      );
    }

    if (!hasTarget) return null;
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[#bfdbfe] bg-[#eff6ff] px-2 py-0.5 text-[10.5px] font-bold text-[#1d4ed8]">
        <Target className="w-3 h-3 shrink-0" />
        <span>{label}</span>
      </span>
    );
  };

  const renderStaffKpiProgressGrid = (
    tab: BonusKpiLinkTab,
    items: Array<{
      name: string;
      count: number;
      bar: string;
      secondaryText?: string;
      subMetaText?: string;
      isSelected?: boolean;
      onClick?: () => void;
    }>
  ) => {
    const cfg = bonusKpiTargets[tab];
    const target = cfg.target !== null && cfg.target > 0 ? cfg.target : null;
    const maxCount = Math.max(1, ...items.map((it) => it.count));

    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-1.5 sm:gap-2">
        {items.map((item) => {
          const isMet = target !== null && item.count >= target;
          const pct = target
            ? Math.min(100, Math.round((item.count / target) * 100))
            : Math.min(100, Math.round((item.count / maxCount) * 100));

          return (
            <button
              key={item.name}
              type="button"
              onClick={item.onClick}
              className={`text-left rounded-xl border px-3 py-2 sm:py-2.5 transition-all cursor-pointer space-y-1 sm:space-y-1.5 ${
                item.isSelected
                  ? 'bg-[#eff6ff]/80 border-[#2563eb] ring-1 ring-[#2563eb]/15'
                  : 'bg-[#fcfdff] border-[#edf1f7] hover:border-[#cbd5e1] hover:bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] sm:text-[13px] font-bold text-[#0f172a] truncate">
                  {item.name}
                </span>
                <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                  {item.secondaryText && (
                    <span className="sm:hidden text-[11px] font-bold text-[#2563eb]">
                      {item.secondaryText}
                    </span>
                  )}
                  <span
                    className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10.5px] font-extrabold shrink-0 ${
                      isMet
                        ? 'bg-[#dcfce7] text-[#15803d]'
                        : 'bg-[#f1f5f9] text-[#334155]'
                    }`}
                  >
                    {target !== null
                      ? `${item.count}/${target} ${cfg.unit}`
                      : `${item.count} ${cfg.unit}`}
                  </span>
                </div>
              </div>

              <div className="h-[6px] rounded-full bg-[#f1f5f9] overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${item.count > 0 ? Math.max(8, pct) : 0}%`,
                    backgroundColor: isMet ? '#16a34a' : item.bar,
                  }}
                />
              </div>

              {(item.secondaryText || item.subMetaText || target !== null) && (
                <div className="hidden sm:flex items-center justify-between gap-1.5 text-[11px] font-semibold text-[#64748b] tabular-nums">
                  <span className="truncate">
                    {item.subMetaText ? (
                      item.subMetaText
                    ) : target !== null ? (
                      <span className={isMet ? 'text-[#15803d] font-bold' : 'text-[#64748b]'}>
                        {isMet ? '✓ Đạt KPI' : `${pct}% KPI`}
                      </span>
                    ) : (
                      ''
                    )}
                  </span>
                  {item.secondaryText && (
                    <span className="shrink-0 text-right font-bold text-[#334155]">
                      {item.secondaryText}
                    </span>
                  )}
                </div>
              )}
            </button>
          );
        })}
      </div>
    );
  };

  // Reusable Search + Staff Pills Bar
  const renderFilterBar = (
    placeholder: string,
    staffPills: Array<{ name: string; dot: string }>
  ) => (
    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 sm:gap-3">
      <div className="relative w-full lg:w-[270px] shrink-0">
        <Search className="w-3.5 h-3.5 text-[#94a3b8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={placeholder}
          className="w-full h-[36px] sm:h-[38px] rounded-xl border border-[#e2e8f0] bg-white pl-9 pr-3 text-[12px] sm:text-[12.5px] md:text-[14.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none"
        />
      </div>

      <div className="flex flex-nowrap items-center gap-1 sm:gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        <span className="hidden sm:inline-flex items-center gap-1 text-[11.5px] md:text-[13.5px] font-medium text-[#64748b] mr-1 shrink-0">
          <Filter className="w-3.5 h-3.5" />
          <span>Nhân viên:</span>
        </span>
        <button
          type="button"
          onClick={() => setSelectedStaff(null)}
          className={`px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-[11.5px] md:text-[13.5px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            selectedStaff === null
              ? 'bg-[#2563eb] text-white shadow-xs'
              : 'bg-white border border-[#e2e8f0] text-[#475569] hover:border-[#cbd5e1]'
          }`}
        >
          Tất cả
        </button>
        {staffPills.map((p) => {
          const active = selectedStaff === p.name;
          return (
            <button
              key={p.name}
              type="button"
              onClick={() => toggleStaffFilter(p.name)}
              className={`inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#2563eb] text-white border border-[#2563eb]'
                  : 'bg-white border border-[#e2e8f0] text-[#334155] hover:border-[#cbd5e1]'
              }`}
            >
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: active ? '#ffffff' : p.dot }}
              />
              <span>{p.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="space-y-2 sm:space-y-2.5">
      {/* Per-Month Google Sheet Sync & Month Switcher Bar */}
      <div className="space-y-2">
        <div className="rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white px-2.5 sm:px-4 py-2 sm:py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 overflow-hidden">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-6 h-6 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-[#eff6ff] border border-[#bfdbfe] text-[#2563eb] shrink-0">
              <Calendar className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 sm:gap-2">
                <span className="text-[12px] sm:text-[14px] font-extrabold text-[#0f172a] leading-tight">
                  Báo cáo thưởng: <span className="text-[#2563eb]">{bonusMonthLabel}</span>
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[9.5px] sm:text-[11px] font-bold leading-none sm:leading-tight ${
                    isSyncPaused
                      ? 'bg-[#fef3c7] text-[#92400e]'
                      : 'bg-[#dcfce7] text-[#15803d]'
                  }`}
                >
                  {isSyncPaused
                    ? 'Ngưng đồng bộ Sheet'
                    : activeSubTab === 'kpi'
                    ? 'Lưu trực tiếp trên đám mây'
                    : customMonthSheetUrl
                    ? 'Đang đồng bộ Sheet riêng'
                    : 'Đang đồng bộ Google Sheet'}
                </span>
                {(isLoadingMonth || isSyncingSheet) && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563eb] shrink-0" />
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-row flex-wrap items-center gap-1 sm:gap-1.5 w-full lg:w-auto lg:shrink-0">
            {onToggleMonthSync && (
              <button
                type="button"
                disabled={isSavingSheetConfig}
                onClick={() => void onToggleMonthSync()}
                title={
                  isSyncPaused
                    ? `Bật lại đồng bộ Google Sheet cho ${bonusMonthLabel}`
                    : `Ngưng đồng bộ Google Sheet để giữ nguyên dữ liệu ${bonusMonthLabel}`
                }
                className={`shrink-0 h-7 sm:h-8 inline-flex items-center justify-center gap-1 rounded-lg border px-2 sm:px-2.5 text-[10.5px] sm:text-[12px] font-bold cursor-pointer whitespace-nowrap transition-colors disabled:opacity-55 ${
                  isSyncPaused
                    ? 'border-[#f59e0b] bg-[#fffbeb] hover:bg-[#fef3c7] text-[#b45309]'
                    : 'border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[#334155]'
                }`}
              >
                {isSavingSheetConfig ? (
                  <Loader2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 animate-spin shrink-0" />
                ) : isSyncPaused ? (
                  <Unlock className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#059669] shrink-0" />
                ) : (
                  <Lock className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#d97706] shrink-0" />
                )}
                <span className="hidden sm:inline">
                  {isSyncPaused ? 'Đồng bộ lại' : 'Ngưng đồng bộ'}
                </span>
                <span className="sm:hidden">{isSyncPaused ? 'Bật ĐB' : 'Ngưng ĐB'}</span>
              </button>
            )}

            <button
              type="button"
              disabled={isSyncPaused || isSyncingSheet || isSavingSheetConfig}
              onClick={onRefreshBonus}
              title={
                isSyncPaused
                  ? 'Đang ngưng đồng bộ — Bấm "Đồng bộ lại" để tiếp tục'
                  : `Đồng bộ dữ liệu mới nhất từ Google Sheet cho ${bonusMonthLabel}`
              }
              className="shrink-0 h-7 sm:h-8 inline-flex items-center justify-center gap-1 rounded-lg border border-[#cbd5e1] bg-[#f8fafc] hover:bg-[#f1f5f9] disabled:opacity-45 disabled:cursor-not-allowed px-2 sm:px-2.5 text-[10.5px] sm:text-[12px] font-bold text-[#0f172a] cursor-pointer whitespace-nowrap transition-colors"
            >
              <RefreshCw
                className={`w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#2563eb] shrink-0 ${
                  isSyncingSheet ? 'animate-spin' : ''
                }`}
              />
              <span className="hidden sm:inline">
                {isSyncingSheet ? 'Đang đồng bộ...' : 'Đồng bộ Sheet'}
              </span>
              <span className="sm:hidden">Đồng bộ</span>
            </button>

            {onSaveMonthSheetUrl && (
              <button
                type="button"
                onClick={() => {
                  setSheetUrlDraft(customMonthSheetUrl);
                  setIsSheetLinkOpen((prev) => !prev);
                }}
                title={`Nhập hoặc đổi link Google Sheet riêng cho ${bonusMonthLabel}`}
                className={`shrink-0 h-7 sm:h-8 inline-flex items-center justify-center gap-1 rounded-lg border px-2 sm:px-2.5 text-[10.5px] sm:text-[12px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  isSheetLinkOpen
                    ? 'border-[#2563eb] bg-[#eff6ff] text-[#1d4ed8]'
                    : customMonthSheetUrl
                    ? 'border-[#bbf7d0] bg-[#ecfdf5] text-[#047857] hover:bg-[#d1fae5]'
                    : 'border-[#e2e8f0] bg-white hover:bg-[#f8fafc] text-[#475569] hover:text-[#1d4ed8]'
                }`}
              >
                <Link2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span className="hidden sm:inline">Link Sheet</span>
                <span className="sm:hidden">Link</span>
              </button>
            )}

            {effectiveOpenSheetUrl && (
              <a
                href={effectiveOpenSheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={`Mở Google Sheet của ${bonusMonthLabel}`}
                className="shrink-0 h-7 sm:h-8 inline-flex items-center justify-center gap-1 rounded-lg border border-[#e2e8f0] bg-white hover:bg-[#f8fafc] px-2 text-[10.5px] sm:text-[12px] font-semibold text-[#475569] hover:text-[#1d4ed8] whitespace-nowrap transition-colors"
              >
                <ExternalLink className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span className="hidden xl:inline">Mở Sheet</span>
              </a>
            )}

            {rawIsAdmin && onSaveKpiChecklist && (
              <button
                type="button"
                onClick={() => openKpiTargetModal()}
                title="Cài đặt Target KPI cho các mục Báo cáo thưởng & Bảng KPI"
                className="shrink-0 h-7 sm:h-8 inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-lg border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] px-2 sm:px-2.5 text-[10.5px] sm:text-[12px] font-bold text-[#1d4ed8] cursor-pointer whitespace-nowrap transition-colors"
              >
                <Target className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span className="hidden sm:inline">Sửa Target KPI</span>
                <span className="sm:hidden">Target</span>
              </button>
            )}

            <div className="flex items-center gap-0.5 sm:gap-1 flex-1 sm:flex-initial min-w-0">
              <button
                type="button"
                disabled={!canGoPrev}
                onClick={() => {
                  if (canGoPrev) onChangeMonth(prevMonthId);
                }}
                title={
                  canGoPrev
                    ? `Xem ${formatMonthLabelVN(prevMonthId)}`
                    : 'Tính từ Tháng 12/2026 trở về sau'
                }
                aria-label="Tháng trước"
                className="w-6 h-7 sm:w-8 sm:h-8 shrink-0 inline-flex items-center justify-center rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] disabled:opacity-40 disabled:cursor-not-allowed text-[#334155] cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </button>

              <div className="relative flex-1 sm:flex-initial min-w-0 h-7 sm:h-8">
                <select
                  aria-label="Chọn tháng xem Báo cáo thưởng"
                  value={activeMonthId}
                  onChange={(e) => onChangeMonth(e.target.value)}
                  className="appearance-none w-full sm:w-auto h-full rounded-lg border border-[#cbd5e1] bg-[#f8fafc] pl-1.5 sm:pl-2.5 pr-5 sm:pr-6 text-[10.5px] sm:text-[12px] font-bold text-[#0f172a] focus:border-[#2563eb] focus:bg-white focus:outline-none cursor-pointer"
                >
                  {monthOptions.map((mId) => (
                    <option key={mId} value={mId}>
                      {formatMonthLabelVN(mId)}
                      {mId === currentMonthIdVN ? ' (Tháng này)' : ''}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#475569] absolute right-1 sm:right-1.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              </div>

              <button
                type="button"
                disabled={!canGoNext}
                onClick={() => {
                  if (canGoNext) onChangeMonth(nextMonthId);
                }}
                title={
                  canGoNext
                    ? `Xem ${formatMonthLabelVN(nextMonthId)}`
                    : 'Đã đến tháng mới nhất có thể tạo'
                }
                aria-label="Tháng sau"
                className="w-6 h-7 sm:w-8 sm:h-8 shrink-0 inline-flex items-center justify-center rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] disabled:opacity-40 disabled:cursor-not-allowed text-[#334155] cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </button>
            </div>

            {activeMonthId !== currentMonthIdVN && (
              <button
                type="button"
                onClick={() => onChangeMonth(currentMonthIdVN)}
                title={`Chuyển nhanh về ${formatMonthLabelVN(currentMonthIdVN)}`}
                className="shrink-0 h-7 sm:h-8 inline-flex items-center justify-center gap-1 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] px-2.5 text-[10.5px] sm:text-[11.5px] font-bold text-white cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Tháng này</span>
              </button>
            )}
          </div>
        </div>

        {/* Inline Per-Month Google Sheet Link Editor Panel */}
        {isSheetLinkOpen && onSaveMonthSheetUrl && (
          <form
            onSubmit={(e) => void handleSubmitMonthSheetUrl(e)}
            className="rounded-xl sm:rounded-2xl border border-[#bfdbfe] bg-[#f8fafc] p-3 sm:p-3.5 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12.5px] sm:text-[13px] font-extrabold text-[#1e3a8a]">
                <Link2 className="w-4 h-4 text-[#2563eb] shrink-0" />
                <span>Link Google Sheet · {bonusMonthLabel}</span>
              </div>
              <div className="flex items-center gap-2">
                {isSyncPaused ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#b45309]">
                    <Lock className="w-3 h-3" />
                    Đang ngưng đồng bộ
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-[#047857]">
                    Tự động đồng bộ liên tục
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setIsSheetLinkOpen(false)}
                  className="p-1 rounded-lg text-[#64748b] hover:bg-[#e2e8f0] hover:text-[#0f172a] cursor-pointer"
                  title="Đóng"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={sheetUrlDraft}
                onChange={(e) => setSheetUrlDraft(e.target.value)}
                disabled={isSavingSheetConfig}
                placeholder="https://docs.google.com/spreadsheets/d/... (để trống = dùng Sheet mặc định)"
                className="flex-1 min-w-0 h-9 sm:h-10 rounded-xl border border-[#cbd5e1] bg-white px-3 text-[12.5px] sm:text-[13px] text-[#0f172a] outline-none focus:border-[#2563eb]"
              />
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="submit"
                  disabled={isSavingSheetConfig}
                  className="flex-1 sm:flex-none h-9 sm:h-10 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-55 px-3.5 text-[12px] sm:text-[12.5px] font-bold text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isSavingSheetConfig ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isSavingSheetConfig
                      ? 'Đang lưu...'
                      : !isSyncPaused
                      ? 'Lưu & Đồng bộ'
                      : 'Lưu link'}
                  </span>
                </button>
                {customMonthSheetUrl && (
                  <button
                    type="button"
                    disabled={isSavingSheetConfig}
                    onClick={() => void handleSubmitMonthSheetUrl(undefined, '')}
                    title="Gỡ link riêng để dùng Google Sheet mặc định"
                    className="h-9 sm:h-10 inline-flex items-center justify-center gap-1 rounded-xl border border-[#fecdd3] bg-white hover:bg-[#fff1f2] disabled:opacity-55 px-2.5 text-[12px] font-semibold text-[#be123c] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Gỡ link</span>
                  </button>
                )}
              </div>
            </div>

            <p className="text-[11px] sm:text-[11.5px] text-[#64748b] leading-relaxed">
              Mỗi tháng có thể dán 1 link Google Sheet riêng (bật chia sẻ &ldquo;Bất kỳ ai có đường
              liên kết đều có thể xem&rdquo;), hoặc để trống để dùng link mặc định của cửa hàng.
            </p>
          </form>
        )}

        {/* Sync Paused Banner */}
        {isSyncPaused && (
          <div className="rounded-xl border border-[#fcd34d] bg-[#fffbeb] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[#92400e]">
            <div className="flex items-center gap-2 min-w-0">
              <Lock className="w-4 h-4 shrink-0 text-[#d97706]" />
              <p className="text-[12px] sm:text-[12.5px] font-bold truncate">
                Đã ngưng đồng bộ Google Sheet · {bonusMonthLabel}
                {bonusData.sheetSyncPausedBy ? ` (${bonusData.sheetSyncPausedBy})` : ''} — Dữ liệu
                được giữ nguyên
              </p>
            </div>
            {onToggleMonthSync && (
              <button
                type="button"
                disabled={isSavingSheetConfig}
                onClick={() => void onToggleMonthSync()}
                className="inline-flex items-center gap-1 rounded-lg border border-[#f59e0b] bg-white hover:bg-[#fef3c7] disabled:opacity-55 px-2.5 py-1 text-[11.5px] font-bold text-[#b45309] cursor-pointer whitespace-nowrap shrink-0"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>Bật đồng bộ lại</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* ==================== TAB 1: BC THƯỞNG COMBO ==================== */}
      {activeSubTab === 'combo' && (
        <>
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-4">
              <div className="flex items-center gap-2 sm:gap-3">
                <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef2fb] text-[#2563eb] flex items-center justify-center shrink-0">
                  <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <h2 className="text-[13px] sm:text-[14px] md:text-[16.5px] font-bold text-[#0f172a]">
                      Thưởng Combo theo nhân viên
                    </h2>
                    {renderKpiTargetChip('combo')}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 sm:gap-4 text-[12px] sm:text-[13px] md:text-[14px] tabular-nums">
                <span className="text-[#64748b]">
                  Tổng:{' '}
                  <strong className="font-extrabold text-[#0f172a]">
                    {comboSummary.totalCombos}
                  </strong>
                </span>
                <span className="text-[#64748b]">
                  Thưởng:{' '}
                  <strong className="font-extrabold text-[#2563eb]">
                    {formatVND(comboSummary.totalReward)}
                  </strong>
                </span>
              </div>
            </div>

            {renderStaffKpiProgressGrid(
              'combo',
              comboSummary.rows.map((row) => ({
                name: row.name,
                count: row.combos,
                bar: row.bar,
                secondaryText: formatVND(row.reward),
                isSelected: selectedStaff === row.name,
                onClick: () => toggleStaffFilter(row.name),
              }))
            )}

          </section>

          {renderFilterBar(
            'Tìm hoá đơn, khách hàng, mã SP...',
            comboSummary.rows.map((r) => ({ name: r.name, dot: r.dot }))
          )}

          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-4 py-2 sm:py-2.5 border-b border-[#eef2f6] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#9333ea] shrink-0" />
                <h3 className="text-[12.5px] sm:text-[13.5px] md:text-[15.5px] font-bold text-[#0f172a] truncate">
                  Danh sách hoá đơn đạt thưởng Combo
                </h3>
              </div>
              <span className="text-[11px] sm:text-[12px] md:text-[14px] font-medium text-[#64748b] tabular-nums shrink-0">
                {filteredCombo.length} bản ghi
              </span>
            </div>

            {/* Mobile Compact 2-Line Tap Rows (Full Customer & Staff Name) -> Opens Full Detail Popup */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {filteredCombo.length === 0 ? (
                <div className="py-8 px-4 text-center text-[12px] text-[#64748b]">
                  Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                </div>
              ) : (
                filteredCombo.map((row) => (
                  <button
                    key={row.id}
                    data-notif-focus-id={`bonus:${row.id}`}
                    type="button"
                    onClick={() => setMobileDetailModal({ type: 'combo', row })}
                    className={`w-full text-left px-3 py-2 flex items-center gap-2 transition-colors cursor-pointer ${
                      highlightedBonusKey === row.id
                        ? FOCUS_ROW_HIGHLIGHT_CLASS
                        : 'active:bg-[#f1f5f9]'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[12.5px] font-bold text-[#0f172a] leading-snug break-words">
                          {row.khachHang || '—'}
                        </span>
                        <span className="rounded-md bg-[#dcfce7] px-1.5 py-0.5 text-[10.5px] font-extrabold text-[#15803d] tabular-nums whitespace-nowrap shrink-0">
                          {row.slCombo} CB
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] leading-snug">
                        <span className="font-medium text-[#475569] truncate">
                          {row.nhanVien || '—'}
                        </span>
                        <span className="font-mono-code text-[10.5px] font-semibold text-[#1e3a8a] whitespace-nowrap shrink-0">
                          {row.hoaDon}
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#94a3b8] shrink-0" />
                  </button>
                ))
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[1180px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] md:text-[13px] xl:text-[14px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-2 pl-4 pr-3">Hoá đơn</th>
                    <th className="py-2 px-3">Khách hàng</th>
                    <th className="py-2 px-3">10K</th>
                    <th className="py-2 px-3">14K</th>
                    <th className="py-2 px-3">18K</th>
                    <th className="py-2 px-3">Charm 24K</th>
                    <th className="py-2 px-3 text-center">SL Combo</th>
                    <th className="py-2 pl-3 pr-4">Nhân viên</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] md:text-[13px] xl:text-[13.5px]">
                  {filteredCombo.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-[#64748b]">
                        Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    filteredCombo.map((row) => (
                      <tr
                        key={row.id}
                        data-notif-focus-id={`bonus:${row.id}`}
                        className={
                          highlightedBonusKey === row.id
                            ? FOCUS_ROW_HIGHLIGHT_CLASS
                            : 'hover:bg-[#f8fafc]/80'
                        }
                      >
                        <td className="py-3 pl-5 pr-3 font-mono-code text-[12px] md:text-[14px] text-[#334155] whitespace-nowrap">
                          {row.hoaDon}
                        </td>
                        <td className="py-3 px-3 font-semibold text-[#0f172a] whitespace-nowrap">
                          {row.khachHang}
                        </td>
                        <td className="py-3 px-3 text-[12px] md:text-[14px] text-[#334155]">
                          {row.sp10K || <span className="text-[#94a3b8]">—</span>}
                        </td>
                        <td className="py-3 px-3 text-[12px] md:text-[14px] text-[#334155]">
                          {row.sp14K || <span className="text-[#94a3b8]">—</span>}
                        </td>
                        <td className="py-3 px-3 text-[12px] md:text-[14px] text-[#334155]">
                          {row.sp18K || <span className="text-[#94a3b8]">—</span>}
                        </td>
                        <td className="py-3 px-3 text-[12px] md:text-[14px] text-[#334155]">
                          {row.charm24K || <span className="text-[#94a3b8]">—</span>}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span className="inline-flex items-center justify-center min-w-[26px] rounded-md bg-[#dcfce7] px-2 py-0.5 text-[11.5px] md:text-[13.5px] font-bold text-[#15803d] tabular-nums">
                            {row.slCombo}
                          </span>
                        </td>
                        <td className="py-3 pl-3 pr-5 font-medium text-[#334155] whitespace-nowrap">
                          {row.nhanVien}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ==================== TAB KPI TIKTOK ==================== */}
      {activeSubTab === 'kpi_tiktok' && (
        <>
          <section
            id="kpi-tiktok-section"
            className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden"
          >
            <div className="px-3 sm:px-5 py-3 sm:py-4 border-b border-[#eef2f6] flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3">
              <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef2fb] text-[#2563eb] flex items-center justify-center shrink-0">
                  <FolderSearch className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <h2 className="text-[13px] sm:text-[14.5px] md:text-[16.5px] font-bold text-[#0f172a]">
                      KPI Tiktok
                    </h2>
                    {renderKpiTargetChip('kpi_tiktok')}
                    <span className="inline-flex items-center rounded-md bg-[#f0fdf4] border border-[#bbf7d0] px-2 py-0.5 text-[10.5px] font-bold text-[#15803d]">
                      Tự động quét Drive hàng ngày
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between lg:justify-end gap-2 sm:gap-3">
                <div className="flex items-center gap-3 text-[11.5px] sm:text-[12.5px] md:text-[14px] tabular-nums">
                  <span className="text-[#64748b]">
                    Số đơn:{' '}
                    <strong className="font-extrabold text-[#0f172a]">
                      {kpiTiktokSummary.totalOrders}
                    </strong>
                  </span>
                  <span className="text-[#64748b]">
                    Doanh thu:{' '}
                    <strong className="font-extrabold text-[#2563eb]">
                      {formatVND(kpiTiktokSummary.totalRevenue)}
                    </strong>
                  </span>
                </div>

                {!isArchivedMonth && (
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <button
                      type="button"
                      onClick={() => void handleRefreshKpiTiktok()}
                      disabled={isRefreshingTiktokSheet || isScanningTiktokDrive}
                      title="Tải lại dữ liệu mới nhất từ sheet KPI tiktok"
                      className="min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] disabled:opacity-55 px-3 py-1.5 text-[12px] sm:text-[12.5px] font-semibold text-[#475569] cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${isRefreshingTiktokSheet ? 'animate-spin' : ''}`}
                      />
                      <span className="hidden sm:inline">Tải lại</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleScanTiktokDrive()}
                      disabled={isScanningTiktokDrive}
                      className="min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] active:scale-[0.98] disabled:opacity-65 px-3.5 py-1.5 text-[12px] sm:text-[13px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap"
                    >
                      {isScanningTiktokDrive ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <FolderSearch className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{isScanningTiktokDrive ? 'Đang quét Drive...' : 'Quét Drive'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {tiktokScriptHelp && (
              <div className="mx-3 sm:mx-5 mt-3 rounded-xl border border-[#fecdd3] bg-[#fff1f2] p-3.5 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="text-[12px] sm:text-[12.5px] text-[#9f1239] space-y-1">
                    <p className="font-extrabold">
                      {tiktokScriptHelp.title ||
                        'Cần cập nhật lệnh "replace_col_a" trong Google Apps Script (1 lần duy nhất)'}
                    </p>
                    <p>
                      Mở Google Sheet <strong>BÁO CÁO TỔNG HỢP HT23</strong> →{' '}
                      <strong>Tiện ích mở rộng</strong> → <strong>Apps Script</strong>, thay thế (hoặc dán) đoạn mã bên dưới vào hàm{' '}
                      <code>doPost(e)</code> (ngay trước dòng <code>if (action === &apos;replace_sheet&apos;)</code>), rồi bấm{' '}
                      <strong>Triển khai → Quản lý triển khai → Chỉnh sửa → Phiên bản mới</strong>.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyTiktokSnippet()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] px-3 py-1.5 text-[11.5px] font-bold text-white cursor-pointer whitespace-nowrap"
                    >
                      {copiedTiktokSnippet ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Đã copy mã</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy mã</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTiktokScriptHelp(null)}
                      aria-label="Đóng hướng dẫn"
                      className="p-1.5 rounded-lg text-[#9f1239] hover:bg-[#ffe4e6] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {tiktokScriptHelp.names.length > 0 && (
                  <div className="rounded-lg bg-white border border-[#fecdd3] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11.5px] text-[#334155]">
                      Đã quét được <strong>{tiktokScriptHelp.names.length}</strong> mã &amp; link thư mục:{' '}
                      <span className="font-mono-code text-[#1e3a8a]">
                        {tiktokScriptHelp.names.slice(0, 4).join(', ')}
                        {tiktokScriptHelp.names.length > 4
                          ? `, +${tiktokScriptHelp.names.length - 4} mã khác`
                          : ''}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyTiktokNames(
                          tiktokScriptHelp.entries.length > 0
                            ? tiktokScriptHelp.entries
                            : tiktokScriptHelp.names
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-[#cbd5e1] bg-[#f8fafc] hover:bg-[#f1f5f9] px-2.5 py-1 text-[11px] font-bold text-[#334155] cursor-pointer whitespace-nowrap"
                    >
                      {copiedTiktokNames ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>
                        {copiedTiktokNames
                          ? 'Đã copy mã & link'
                          : `Copy ${tiktokScriptHelp.names.length} mã & link`}
                      </span>
                    </button>
                  </div>
                )}

                <pre className="rounded-lg bg-[#0f172a] text-[#e2e8f0] p-3 text-[11px] leading-relaxed overflow-x-auto max-h-48">
                  <code>{APPS_SCRIPT_REPLACE_COL_A_SNIPPET}</code>
                </pre>
              </div>
            )}

            {/* Per-staff TikTok KPI summary */}
            <div className="p-2.5 sm:p-3.5 space-y-2 sm:space-y-2.5 border-b border-[#eef2f6]">
              {renderStaffKpiProgressGrid(
                'kpi_tiktok',
                kpiTiktokSummary.rows.map((row) => ({
                  name: row.name,
                  count: row.count,
                  bar: row.bar,
                  secondaryText: formatVND(row.revenue),
                  isSelected: tiktokSelectedStaff === row.name,
                  onClick: () =>
                    setTiktokSelectedStaff((prev) => (prev === row.name ? null : row.name)),
                }))
              )}

              {/* Independent search & staff filter for KPI Tiktok */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
                <div className="relative w-full lg:w-[270px] shrink-0">
                  <Search className="w-3.5 h-3.5 text-[#94a3b8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={tiktokSearchQuery}
                    onChange={(e) => setTiktokSearchQuery(e.target.value)}
                    placeholder="Tìm hoá đơn, khách hàng, sản phẩm..."
                    className="w-full h-[36px] rounded-xl border border-[#e2e8f0] bg-white pl-9 pr-3 text-[12px] sm:text-[13px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  <button
                    type="button"
                    onClick={() => setTiktokSelectedStaff(null)}
                    className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-[12px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      tiktokSelectedStaff === null
                        ? 'bg-[#2563eb] text-white'
                        : 'bg-white border border-[#e2e8f0] text-[#475569] hover:border-[#cbd5e1]'
                    }`}
                  >
                    Tất cả ({kpiTiktokRecords.length})
                  </button>
                  {kpiTiktokSummary.rows.map((r) => {
                    const active = tiktokSelectedStaff === r.name;
                    return (
                      <button
                        key={r.name}
                        type="button"
                        onClick={() =>
                          setTiktokSelectedStaff((prev) => (prev === r.name ? null : r.name))
                        }
                        className={`px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-[12px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-[#2563eb] text-white border border-[#2563eb]'
                            : 'bg-white border border-[#e2e8f0] text-[#334155] hover:border-[#cbd5e1]'
                        }`}
                      >
                        <span>{r.name}</span> ({r.count})
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Mobile Compact 2-Line Tap Rows (Full Customer & Staff Name) -> Opens Full Detail Popup */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {filteredKpiTiktok.length === 0 ? (
                <div className="py-8 px-4 text-center text-[12px] text-[#64748b]">
                  {kpiTiktokRecords.length === 0
                    ? 'Chưa có dữ liệu KPI Tiktok. Hãy bấm "Quét Drive" để quét 5 thư mục Google Drive và cập nhật từ sheet.'
                    : 'Không tìm thấy đơn KPI Tiktok phù hợp với bộ lọc.'}
                </div>
              ) : (
                filteredKpiTiktok.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => setMobileDetailModal({ type: 'kpi_tiktok', row })}
                    className="w-full text-left px-3 py-2 flex items-center gap-2 active:bg-[#f1f5f9] transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[12.5px] font-bold text-[#0f172a] leading-snug break-words">
                          {row.khachHang || '—'}
                        </span>
                        <span className="text-[12px] font-extrabold text-[#2563eb] tabular-nums whitespace-nowrap shrink-0">
                          {row.thanhTien > 0 ? formatVND(row.thanhTien) : '—'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] leading-snug">
                        <span className="font-medium text-[#475569] truncate">
                          {row.nhanVien || '—'}
                        </span>
                        <span className="font-mono-code text-[10.5px] font-semibold text-[#1e3a8a] whitespace-nowrap shrink-0">
                          {row.hoaDon}
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#94a3b8] shrink-0" />
                  </button>
                ))
              )}
            </div>

            {/* Desktop Table matching KPI tiktok Google Sheet */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[1060px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] md:text-[13px] xl:text-[14px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-3 pl-5 pr-3">Hoá đơn</th>
                    <th className="py-3 px-3">Khách hàng</th>
                    <th className="py-3 px-3">Sản phẩm (Không tính 24K)</th>
                    <th className="py-3 px-3 text-right">Thành tiền</th>
                    <th className="py-3 px-3">File đính kèm</th>
                    <th className="py-3 px-3">Nhân viên</th>
                    <th className="py-3 pl-3 pr-5 text-center">Cửa Hàng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] md:text-[13px] xl:text-[13.5px]">
                  {filteredKpiTiktok.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-[#64748b]">
                        {kpiTiktokRecords.length === 0
                          ? 'Chưa có dữ liệu KPI Tiktok. Bấm nút "Quét Drive" để quét 5 link Drive và cập nhật từ sheet.'
                          : 'Không tìm thấy dữ liệu phù hợp với bộ lọc hiện tại.'}
                      </td>
                    </tr>
                  ) : (
                    filteredKpiTiktok.map((row) => {
                      const hasUrl = /^https?:\/\//i.test(row.fileDinhKem);
                      return (
                        <tr key={row.id} className="hover:bg-[#f8fafc]/80">
                          <td className="py-3 pl-5 pr-3 font-mono-code text-[12px] md:text-[13.5px] font-bold text-[#1e3a8a] whitespace-nowrap">
                            {row.hoaDon}
                          </td>
                          <td className="py-3 px-3 font-semibold text-[#0f172a] whitespace-nowrap">
                            {row.khachHang || <span className="text-[#94a3b8]">—</span>}
                          </td>
                          <td className="py-3 px-3 text-[12px] md:text-[13.5px] text-[#334155] max-w-[320px]">
                            {row.sanPham || <span className="text-[#94a3b8]">—</span>}
                          </td>
                          <td className="py-3 px-3 text-right font-extrabold text-[#0f172a] tabular-nums whitespace-nowrap">
                            {row.thanhTien > 0 ? (
                              formatVND(row.thanhTien)
                            ) : (
                              <span className="text-[#94a3b8] font-normal">—</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-[12px] md:text-[13px] max-w-[200px]">
                            {row.fileDinhKem ? (
                              hasUrl ? (
                                <a
                                  href={row.fileDinhKem}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-semibold text-[#2563eb] hover:underline"
                                >
                                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                                  <span>Mở file</span>
                                </a>
                              ) : (
                                <span className="text-[#334155] truncate block" title={row.fileDinhKem}>
                                  {row.fileDinhKem}
                                </span>
                              )
                            ) : (
                              <span className="text-[#94a3b8]">—</span>
                            )}
                          </td>
                          <td className="py-3 px-3 font-medium text-[#334155] whitespace-nowrap">
                            {row.nhanVien || <span className="text-[#94a3b8]">—</span>}
                          </td>
                          <td className="py-3 pl-3 pr-5 text-center whitespace-nowrap">
                            {row.cuaHang ? (
                              <span className="inline-flex items-center rounded-md bg-[#eef2fb] px-2 py-0.5 text-[11.5px] font-bold text-[#2563eb]">
                                {row.cuaHang}
                              </span>
                            ) : (
                              <span className="text-[#94a3b8]">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ==================== TAB VÒNG/KIỀNG (AFTER KPI TIKTOK) ==================== */}
      {activeSubTab === 'vong_kieng' && (
        <>
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-4">
              <div className="flex items-center gap-2 sm:gap-3">
                <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef2fb] text-[#2563eb] flex items-center justify-center shrink-0">
                  <Gem className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </div>
                <div>
                  <h2 className="text-[13px] sm:text-[14px] md:text-[16.5px] font-bold text-[#0f172a]">
                    Doanh số Vòng/Kiềng theo nhân viên
                  </h2>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-[11.5px] sm:text-[12.5px] md:text-[14.5px] tabular-nums">
                <span className="text-[#64748b]">
                  Tổng bill:{' '}
                  <strong className="font-extrabold text-[#0f172a]">
                    {vongKiengSummary.totalBills}
                  </strong>
                </span>
                <span className="text-[#64748b]">
                  Giá trị bill:{' '}
                  <strong className="font-extrabold text-[#16a34a]">
                    {formatVND(vongKiengSummary.totalValue)}
                  </strong>
                </span>
                {renderKpiTargetChip('vong_kieng')}
              </div>
            </div>

            {renderStaffKpiProgressGrid(
              'vong_kieng',
              vongKiengSummary.rows.map((row) => ({
                name: row.name,
                count: row.bills,
                bar: row.bar,
                secondaryText: formatVND(row.totalValue),
                isSelected: selectedStaff === row.name,
                onClick: () => toggleStaffFilter(row.name),
              }))
            )}

          </section>

          {renderFilterBar(
            'Tìm hoá đơn, khách hàng, sản phẩm, nhân viên...',
            vongKiengSummary.rows.map((r) => ({ name: r.name, dot: r.dot }))
          )}

          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="flex items-center justify-between px-3 sm:px-5 py-2.5 sm:py-3.5 border-b border-[#e2e8f0]">
              <h3 className="text-[13px] sm:text-[13.5px] md:text-[16px] font-bold text-[#0f172a]">
                Danh sách hoá đơn Vòng/Kiềng
              </h3>
              <span className="text-[11px] sm:text-[12px] md:text-[14px] font-medium text-[#64748b] tabular-nums">
                {filteredVongKieng.length} / {vongKiengRecords.length} hoá đơn
              </span>
            </div>

            {/* Mobile Compact 2-Line Tap Rows (Full Customer & Staff Name) -> Opens Full Detail Popup */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {filteredVongKieng.length === 0 ? (
                <div className="py-8 px-4 text-center text-[12px] text-[#64748b]">
                  {vongKiengRecords.length === 0
                    ? 'Chưa có dữ liệu trên sheet VÒNG/KIỀNG của trang tính BÁO CÁO TỔNG HỢP HT23.'
                    : 'Không tìm thấy hoá đơn Vòng/Kiềng phù hợp với bộ lọc.'}
                </div>
              ) : (
                filteredVongKieng.map((row) => (
                  <button
                    key={row.id}
                    data-notif-focus-id={`bonus:${row.id}`}
                    type="button"
                    onClick={() => setMobileDetailModal({ type: 'vong_kieng', row })}
                    className={`w-full text-left px-3 py-2 flex items-center gap-2 transition-colors cursor-pointer ${
                      highlightedBonusKey === row.id
                        ? FOCUS_ROW_HIGHLIGHT_CLASS
                        : 'active:bg-[#f1f5f9]'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[12.5px] font-bold text-[#0f172a] leading-snug break-words">
                          {row.khachHang || '—'}
                        </span>
                        <span className="text-[12px] font-extrabold text-[#16a34a] tabular-nums whitespace-nowrap shrink-0">
                          {row.giaTriBill > 0 ? formatVND(row.giaTriBill) : '0 đ'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] leading-snug">
                        <span className="font-medium text-[#475569] truncate">
                          {row.nhanVien || '—'}
                        </span>
                        <span className="font-mono-code text-[10.5px] font-semibold text-[#1e3a8a] whitespace-nowrap shrink-0">
                          {row.hoaDon || '—'}
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#94a3b8] shrink-0" />
                  </button>
                ))
              )}
            </div>

            {/* Desktop 5-Column Table matching sheet VÒNG/KIỀNG: Hoá đơn | Khách hàng | Sản phẩm | Giá trị bill | Nhân viên */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[900px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] md:text-[13px] xl:text-[14px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-3 pl-5 pr-3">Hoá đơn</th>
                    <th className="py-3 px-3">Khách hàng</th>
                    <th className="py-3 px-3">Sản phẩm</th>
                    <th className="py-3 px-3 text-right">Giá trị bill</th>
                    <th className="py-3 pl-3 pr-5">Nhân viên</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] md:text-[13px] xl:text-[13.5px]">
                  {filteredVongKieng.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-[#64748b]">
                        {vongKiengRecords.length === 0
                          ? 'Chưa có dữ liệu trên sheet VÒNG/KIỀNG của trang tính BÁO CÁO TỔNG HỢP HT23.'
                          : 'Không tìm thấy hoá đơn Vòng/Kiềng phù hợp với bộ lọc.'}
                      </td>
                    </tr>
                  ) : (
                    filteredVongKieng.map((row) => (
                      <tr
                        key={row.id}
                        data-notif-focus-id={`bonus:${row.id}`}
                        className={
                          highlightedBonusKey === row.id
                            ? FOCUS_ROW_HIGHLIGHT_CLASS
                            : 'hover:bg-[#f8fafc]/80'
                        }
                      >
                        <td className="py-3 pl-5 pr-3 font-mono-code text-[12px] md:text-[13.5px] font-bold text-[#1e3a8a] whitespace-nowrap">
                          {row.hoaDon || <span className="text-[#94a3b8]">—</span>}
                        </td>
                        <td className="py-3 px-3 font-semibold text-[#0f172a] whitespace-nowrap">
                          {row.khachHang || <span className="text-[#94a3b8]">—</span>}
                        </td>
                        <td className="py-3 px-3 text-[12px] md:text-[13.5px] text-[#334155] max-w-[340px]">
                          {row.sanPham || <span className="text-[#94a3b8]">—</span>}
                        </td>
                        <td className="py-3 px-3 text-right font-extrabold text-[#16a34a] tabular-nums whitespace-nowrap">
                          {row.giaTriBill > 0 ? (
                            formatVND(row.giaTriBill)
                          ) : (
                            <span className="text-[#94a3b8] font-normal">0 đ</span>
                          )}
                        </td>
                        <td className="py-3 pl-3 pr-5 font-medium text-[#334155] whitespace-nowrap">
                          {row.nhanVien || <span className="text-[#94a3b8]">—</span>}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ==================== TAB 2: BC THƯỞNG BILL ==================== */}
      {activeSubTab === 'bill' && (
        <>
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-4">
              <div className="flex items-center gap-2 sm:gap-3">
                <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef2fb] text-[#2563eb] flex items-center justify-center shrink-0">
                  <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </div>
                <div>
                  <h2 className="text-[13px] sm:text-[14px] md:text-[16.5px] font-bold text-[#0f172a]">
                    Thưởng Bill theo nhân viên
                  </h2>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 sm:gap-4 text-[11.5px] sm:text-[12.5px] md:text-[14.5px] tabular-nums">
                <span className="text-[#64748b]">
                  Tổng:{' '}
                  <strong className="font-extrabold text-[#0f172a]">
                    {billSummary.totalBills}
                  </strong>
                </span>
                <span className="text-[#64748b]">
                  Thưởng:{' '}
                  <strong className="font-extrabold text-[#2563eb]">
                    {formatVND(billSummary.totalReward)}
                  </strong>
                </span>
                {renderKpiTargetChip('bill')}
              </div>
            </div>

            {renderStaffKpiProgressGrid(
              'bill',
              billSummary.rows.map((row) => ({
                name: row.name,
                count: row.total,
                bar: row.bar,
                subMetaText: `15-25: ${row.c15to25} · ≥25: ${row.cGe25}`,
                secondaryText: formatVND(row.reward),
                isSelected: selectedStaff === row.name,
                onClick: () => toggleStaffFilter(row.name),
              }))
            )}

          </section>

          {renderFilterBar(
            'Tìm hoá đơn, nhân viên...',
            billSummary.rows.map((r) => ({ name: r.name, dot: r.dot }))
          )}

          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-4 py-2 sm:py-2.5 border-b border-[#eef2f6] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#9333ea] shrink-0" />
                <h3 className="text-[12.5px] sm:text-[13.5px] md:text-[15.5px] font-bold text-[#0f172a] truncate">
                  Danh sách hoá đơn đạt thưởng Bill
                </h3>
              </div>
              <span className="text-[11px] sm:text-[12px] md:text-[14px] font-medium text-[#64748b] tabular-nums shrink-0">
                {filteredBill.length} bản ghi
              </span>
            </div>

            {/* Mobile Compact 2-Line Tap Rows (Full Staff Name + Invoice) -> Opens Full Detail Popup */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {filteredBill.length === 0 ? (
                <div className="py-8 px-4 text-center text-[12px] text-[#64748b]">
                  Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                </div>
              ) : (
                filteredBill.map((row) => {
                  const isOver25 = row.giaTriBill >= 25_000_000;
                  return (
                    <button
                      key={row.id}
                      data-notif-focus-id={`bonus:${row.id}`}
                      type="button"
                      onClick={() => setMobileDetailModal({ type: 'bill', row })}
                      className={`w-full text-left px-3 py-2 flex items-center gap-2 transition-colors cursor-pointer ${
                        highlightedBonusKey === row.id
                          ? FOCUS_ROW_HIGHLIGHT_CLASS
                          : 'active:bg-[#f1f5f9]'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-[12.5px] font-bold text-[#0f172a] leading-snug break-words">
                            {row.nhanVien || '—'}
                          </span>
                          <span className="text-[12px] font-extrabold text-[#0f172a] tabular-nums whitespace-nowrap shrink-0">
                            {formatVND(row.giaTriBill)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] leading-snug">
                          <span
                            className={`rounded px-1.5 py-[1px] text-[10px] font-bold whitespace-nowrap shrink-0 ${
                              isOver25
                                ? 'bg-[#dcfce7] text-[#15803d]'
                                : 'bg-[#dbeafe] text-[#1d4ed8]'
                            }`}
                          >
                            {isOver25 ? '≥25tr' : '15-25tr'}
                          </span>
                          <span className="font-mono-code text-[10.5px] font-semibold text-[#1e3a8a] whitespace-nowrap shrink-0">
                            {row.hoaDon}
                          </span>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#94a3b8] shrink-0" />
                    </button>
                  );
                })
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[1040px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-3 pl-5 pr-3">Hoá đơn</th>
                    <th className="py-3 px-3">Mã hàng</th>
                    <th className="py-3 px-3">Phân loại bill</th>
                    <th className="py-3 px-3 text-right">Giá trị bill</th>
                    <th className="py-3 pl-4 pr-5">Nhân viên</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] md:text-[13px] xl:text-[13.5px]">
                  {filteredBill.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-[#64748b]">
                        Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    filteredBill.map((row) => {
                      const isOver25 = row.giaTriBill >= 25_000_000;
                      return (
                        <tr
                          key={row.id}
                          data-notif-focus-id={`bonus:${row.id}`}
                          className={
                            highlightedBonusKey === row.id
                              ? FOCUS_ROW_HIGHLIGHT_CLASS
                              : 'hover:bg-[#f8fafc]/80'
                          }
                        >
                          <td className="py-3 pl-5 pr-3 font-mono-code text-[12px] md:text-[14px] text-[#334155] whitespace-nowrap">
                            {row.hoaDon}
                          </td>
                          <td className="py-3 px-3 text-[12px] md:text-[14px] text-[#334155]">{row.maHang}</td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center rounded-md px-2.5 py-0.5 text-[11px] md:text-[13px] font-bold ${
                                isOver25
                                  ? 'bg-[#dcfce7] text-[#15803d]'
                                  : 'bg-[#dbeafe] text-[#1d4ed8]'
                              }`}
                            >
                              {isOver25 ? 'Bill từ 25tr' : 'Bill từ 15 tr - 25tr'}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-extrabold text-[#0f172a] tabular-nums whitespace-nowrap">
                            {formatVND(row.giaTriBill)}
                          </td>
                          <td className="py-3 pl-4 pr-5 font-medium text-[#334155] whitespace-nowrap">
                            {row.nhanVien}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ==================== TAB 3: BC VNTT ==================== */}
      {activeSubTab === 'vntt' && (
        <>
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-4">
              <div className="flex items-center gap-2 sm:gap-3">
                <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef2fb] text-[#2563eb] flex items-center justify-center shrink-0">
                  <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </div>
                <div>
                  <h2 className="text-[13px] sm:text-[14px] md:text-[16.5px] font-bold text-[#0f172a]">
                    Doanh số VNTT & TTP theo nhân viên
                  </h2>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 sm:gap-4 text-[11.5px] sm:text-[12.5px] md:text-[14.5px] tabular-nums">
                <span className="text-[#64748b]">
                  Đơn:{' '}
                  <strong className="font-extrabold text-[#0f172a]">
                    {vnttSummary.totalOrders}
                  </strong>
                </span>
                <span className="text-[#64748b]">
                  Tổng:{' '}
                  <strong className="font-extrabold text-[#2563eb]">
                    {formatVND(vnttSummary.totalRevenue)}
                  </strong>
                </span>
                {renderKpiTargetChip('vntt')}
              </div>
            </div>

            {renderStaffKpiProgressGrid(
              'vntt',
              vnttSummary.rows.map((row) => ({
                name: row.name,
                count: row.orders,
                bar: row.bar,
                secondaryText: formatVND(row.revenue),
                isSelected: selectedStaff === row.name,
                onClick: () => toggleStaffFilter(row.name),
              }))
            )}

          </section>

          {renderFilterBar(
            'Tìm hoá đơn, khách hàng, mã SP...',
            vnttSummary.rows.map((r) => ({ name: r.name, dot: r.dot }))
          )}

          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-4 py-2 sm:py-2.5 border-b border-[#eef2f6] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#9333ea] shrink-0" />
                <h3 className="text-[12.5px] sm:text-[13.5px] md:text-[15.5px] font-bold text-[#0f172a] truncate">
                  Danh sách hoá đơn VNTT & TTP
                </h3>
              </div>
              <span className="text-[11px] sm:text-[12px] md:text-[14px] font-medium text-[#64748b] tabular-nums shrink-0">
                {filteredVntt.length} bản ghi
              </span>
            </div>

            {/* Mobile Compact 2-Line Tap Rows (Full Customer & Staff Name) -> Opens Full Detail Popup */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {filteredVntt.length === 0 ? (
                <div className="py-8 px-4 text-center text-[12px] text-[#64748b]">
                  Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                </div>
              ) : (
                filteredVntt.map((row) => (
                  <button
                    key={row.id}
                    data-notif-focus-id={`bonus:${row.id}`}
                    type="button"
                    onClick={() => setMobileDetailModal({ type: 'vntt', row })}
                    className={`w-full text-left px-3 py-2 flex items-center gap-2 transition-colors cursor-pointer ${
                      highlightedBonusKey === row.id
                        ? FOCUS_ROW_HIGHLIGHT_CLASS
                        : 'active:bg-[#f1f5f9]'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[12.5px] font-bold text-[#0f172a] leading-snug break-words">
                          {row.khachHang || '—'}
                        </span>
                        <span className="text-[12px] font-extrabold text-[#0f172a] tabular-nums whitespace-nowrap shrink-0">
                          {formatVND(row.thanhTien)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] leading-snug">
                        <span className="font-medium text-[#475569] truncate">
                          {row.nhanVien || '—'}
                        </span>
                        <span className="font-mono-code text-[10.5px] font-semibold text-[#1e3a8a] whitespace-nowrap shrink-0">
                          {row.hoaDon}
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#94a3b8] shrink-0" />
                  </button>
                ))
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[1120px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-3 pl-5 pr-3">Hoá đơn</th>
                    <th className="py-3 px-3">Mã hàng</th>
                    <th className="py-3 px-3">Khách hàng</th>
                    <th className="py-3 px-3">Phân loại</th>
                    <th className="py-3 px-3 text-right">Số lượng</th>
                    <th className="py-3 px-3 text-right">Thành tiền</th>
                    <th className="py-3 pl-4 pr-5">Nhân viên</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] md:text-[13px] xl:text-[13.5px]">
                  {filteredVntt.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-[#64748b]">
                        Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    filteredVntt.map((row) => (
                      <tr
                        key={row.id}
                        data-notif-focus-id={`bonus:${row.id}`}
                        className={
                          highlightedBonusKey === row.id
                            ? FOCUS_ROW_HIGHLIGHT_CLASS
                            : 'hover:bg-[#f8fafc]/80'
                        }
                      >
                        <td className="py-3 pl-5 pr-3 font-mono-code text-[12px] md:text-[14px] text-[#334155] whitespace-nowrap">
                          {row.hoaDon}
                        </td>
                        <td className="py-3 px-3 text-[12px] md:text-[14px] text-[#334155]">{row.maHang}</td>
                        <td className="py-3 px-3 font-semibold text-[#0f172a] whitespace-nowrap">
                          {row.khachHang}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {row.phanLoai.map((cat) => (
                              <span
                                key={cat}
                                className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] md:text-[12.5px] font-bold ${
                                  cat === 'TTP'
                                    ? 'bg-[#fef3c7] text-[#b45309]'
                                    : cat === 'LN'
                                    ? 'bg-[#dcfce7] text-[#15803d]'
                                    : 'bg-[#dbeafe] text-[#1d4ed8]'
                                }`}
                              >
                                {cat}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-[#0f172a] tabular-nums">
                          {row.soLuong}
                        </td>
                        <td className="py-3 px-3 text-right font-extrabold text-[#0f172a] tabular-nums whitespace-nowrap">
                          {formatVND(row.thanhTien)}
                        </td>
                        <td className="py-3 pl-4 pr-5 font-medium text-[#334155] whitespace-nowrap">
                          {row.nhanVien}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ==================== TAB 4: BC KPI ==================== */}
      {activeSubTab === 'kpi' && (
        <>
          {!isArchivedMonth && kpiSelectableRows.length > 0 && (
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3.5">
            <div className="flex items-center gap-2 sm:gap-3 mb-2.5 sm:mb-4">
              <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef2fb] text-[#2563eb] flex items-center justify-center shrink-0">
                <ClipboardCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </div>
              <div>
                <h2 className="text-[13px] sm:text-[14px] md:text-[16.5px] font-bold text-[#0f172a]">
                  Nhập liệu Video TikTok (BC KPI)
                </h2>
              </div>
            </div>

            <form
              onSubmit={handleSaveKpiTopForm}
              className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                  Báo cáo video
                </label>
                <select
                  value={safeKpiRowIdx}
                  onChange={(e) => setKpiSelectedRowIdx(Number(e.target.value))}
                  className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[12.5px] md:text-[14.5px] font-medium text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                >
                  {kpiSelectableRows.map((item, idx) => (
                    <option key={`${item.rowIndex}-${idx}`} value={idx}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                  Nhân viên
                </label>
                <select
                  value={effectiveKpiStaffIdx}
                  disabled={!allowAllStaff && allowedKpiStaffIndices.length <= 1}
                  onChange={(e) => setKpiSelectedStaffIdx(Number(e.target.value))}
                  className={`w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] px-2.5 sm:px-3 text-[12px] sm:text-[12.5px] md:text-[14.5px] font-medium focus:border-[#2563eb] focus:outline-none ${
                    !allowAllStaff && allowedKpiStaffIndices.length <= 1
                      ? 'bg-[#edf1f7] text-[#334155] cursor-not-allowed'
                      : 'bg-white text-[#0f172a]'
                  }`}
                >
                  {allowedKpiStaffIndices.length === 0 ? (
                    <option value={-1}>
                      Chưa khớp tên cột KPI ({currentUserName || currentUserCode || 'NV'})
                    </option>
                  ) : (
                    allowedKpiStaffIndices.map((idx) => (
                      <option key={kpiStaffNames[idx]} value={idx}>
                        {kpiStaffNames[idx]}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="col-span-2 lg:col-span-1">
                <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                  Nội dung / Link video
                </label>
                <input
                  ref={kpiInputRef}
                  type="text"
                  value={kpiDraftValue}
                  onChange={(e) => setKpiDraftValue(e.target.value)}
                  placeholder="Dán link video TikTok (để trống để xóa)..."
                  className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[12.5px] md:text-[14.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={isSavingKpi || effectiveKpiStaffIdx < 0}
                className="col-span-2 lg:col-span-1 h-[38px] sm:h-[42px] rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-white text-[12.5px] sm:text-[13px] md:text-[15px] font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>{isSavingKpi ? 'Đang cập nhật...' : 'Cập nhật KPI'}</span>
              </button>
            </form>
          </section>
          )}

          {/* Per-staff Video TikTok KPI progress cards */}
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <h3 className="text-[13px] sm:text-[14px] md:text-[15.5px] font-bold text-[#0f172a]">
                  Tiến độ Video TikTok theo nhân viên
                </h3>
                {renderKpiTargetChip('kpi')}
              </div>
              <span className="text-[11.5px] sm:text-[12.5px] font-semibold text-[#64748b] tabular-nums">
                Tổng đã nộp:{' '}
                <strong className="font-extrabold text-[#0f172a]">
                  {kpiVideoSummary.totalVideos}
                </strong>{' '}
                video
              </span>
            </div>

            {renderStaffKpiProgressGrid(
              'kpi',
              kpiVideoSummary.rows.map((row) => ({
                name: row.name,
                count: row.count,
                bar: row.bar,
                isSelected: mobileKpiStaffFilter === row.staffIdx,
                onClick: () => {
                  setMobileKpiStaffFilter((prev) =>
                    prev === row.staffIdx ? 'all' : row.staffIdx
                  );
                  if (allowedKpiStaffIndices.includes(row.staffIdx)) {
                    setKpiSelectedStaffIdx(row.staffIdx);
                  }
                },
              }))
            )}
          </section>

          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-5 py-2.5 sm:py-4 border-b border-[#eef2f6] flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <h3 className="text-[13px] sm:text-[13.5px] md:text-[16px] font-bold text-[#0f172a]">
                  Bảng nhập liệu KPI theo nhân viên
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isAdmin ? (
                  <button
                    type="button"
                    disabled={totalTiktokVideoLinks === 0 || isClearingTiktokLinks}
                    onClick={() => setConfirmClearTiktokOpen(true)}
                    title={
                      totalTiktokVideoLinks > 0
                        ? `Xóa toàn bộ ${totalTiktokVideoLinks} link Video TikTok đã nhập (chỉ xóa link Video TikTok, giữ nguyên các thư mục Google Drive)`
                        : 'Hiện chưa có link Video TikTok nào để xóa'
                    }
                    className="h-8 sm:h-9 inline-flex items-center gap-1.5 rounded-xl border border-[#fecaca] bg-[#fef2f2] hover:bg-[#fee2e2] disabled:opacity-50 disabled:cursor-not-allowed px-2.5 sm:px-3 text-[11px] sm:text-[12.5px] font-bold text-[#dc2626] transition-colors cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Xóa link TikTok ({totalTiktokVideoLinks})</span>
                  </button>
                ) : (
                  <span className="hidden md:inline text-[11.5px] md:text-[13.5px] font-medium text-[#64748b]">
                    Để thêm hoặc sửa Link video, vui lòng chọn ở khung phía trên và bấm Cập nhật KPI
                  </span>
                )}
              </div>
            </div>

            {/* Mobile Compact Zero-Horizontal-Scroll & Minimal-Vertical-Scroll KPI View */}
            <div className="md:hidden">
              {/* Compact Staff Switcher Bar */}
              <div className="px-2.5 py-1.5 bg-[#f8fafc] border-b border-[#eef2f6] flex flex-wrap items-center gap-1">
                {kpiStaffNames.map((shortName, sIdx) => {
                  const isActive = mobileKpiStaffFilter === sIdx;
                  return (
                    <button
                      key={`m-kpi-filter-${shortName}`}
                      type="button"
                      onClick={() => setMobileKpiStaffFilter(sIdx)}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#2563eb] text-white shadow-xs'
                          : 'bg-white border border-[#dce3ee] text-[#475569]'
                      }`}
                    >
                      {shortName}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setMobileKpiStaffFilter('all')}
                  className={`h-7 px-2.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                    mobileKpiStaffFilter === 'all'
                      ? 'bg-[#2563eb] text-white shadow-xs'
                      : 'bg-white border border-[#dce3ee] text-[#475569]'
                  }`}
                >
                  Tất cả
                </button>
              </div>

              {(() => {
                const videoRows = bonusData.kpiRows
                  .map((r, idx) => ({ row: r, rowIdx: idx }))
                  .filter(({ row }) => row.type !== 'section_header' && row.type !== 'single_link' && row.type !== 'drive_per_staff');
                const nonVideoRows = bonusData.kpiRows
                  .map((r, idx) => ({ row: r, rowIdx: idx }))
                  .filter(({ row }) => row.type === 'single_link' || row.type === 'drive_per_staff');
                const videoSectionHeader = bonusData.kpiRows.find((r) => r.type === 'section_header');

                const selectedStaffIdx =
                  typeof mobileKpiStaffFilter === 'number' &&
                  mobileKpiStaffFilter >= 0 &&
                  mobileKpiStaffFilter < kpiStaffNames.length
                    ? mobileKpiStaffFilter
                    : null;

                // ---- SINGLE STAFF COMPACT VIEW (fits in < 1 phone screen!) ----
                if (selectedStaffIdx !== null) {
                  const staffName = kpiStaffNames[selectedStaffIdx];
                  const filledVideos = videoRows.filter(
                    ({ row }) => (row.values[selectedStaffIdx] || '').trim().length > 0
                  ).length;

                  return (
                    <div className="divide-y divide-[#eef2f6]">
                      {nonVideoRows.map(({ row: item, rowIdx }) => {
                        const isPdfRow = isKpiPdfMergeRow(item.stt);
                        const isSingle = item.type === 'single_link';
                        const linkIdx = isSingle ? 0 : selectedStaffIdx;
                        const url = item.links[linkIdx] || 'https://drive.google.com';
                        const hasValidUrl = Boolean(
                          item.links[linkIdx] && item.links[linkIdx] !== 'https://drive.google.com'
                        );
                        const label = isSingle
                          ? item.values[0] || 'LIVESTREAM'
                          : item.values[selectedStaffIdx] || `${staffName}-Drive`;
                        const cellKey = `kpi-${rowIdx}-${linkIdx}`;
                        const isCopied = copiedKpiCellKey === cellKey;

                        return (
                          <div
                            key={`m-s-row-${rowIdx}`}
                            className="px-2.5 py-2 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1 text-[11.5px] font-bold text-[#0f172a] leading-tight">
                              {item.stt && (
                                <span className="text-[#64748b] mr-1 tabular-nums">{item.stt}.</span>
                              )}
                              <span>{item.label}</span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <a
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="h-[30px] max-w-[120px] rounded-lg border border-[#d6e2f5] bg-[#eef3fc] active:bg-[#e1eaf9] text-[#2563eb] font-bold text-[11px] inline-flex items-center justify-center gap-1 px-2 transition-colors"
                              >
                                <span className="truncate">{label}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                              {isAdmin && (
                                <button
                                  type="button"
                                  disabled={!hasValidUrl}
                                  onClick={() =>
                                    handleCopyKpiCellAction({
                                      cellKey,
                                      rowStt: item.stt,
                                      rowLabel: item.label,
                                      cellLabel: label,
                                      url,
                                    })
                                  }
                                  title={
                                    isPdfRow
                                      ? `Tạo PDF & sao chép link PDF ${label}`
                                      : `Sao chép link ${label}`
                                  }
                                  aria-label={isPdfRow ? `Chép PDF ${label}` : `Sao chép ${label}`}
                                  className={`h-[30px] w-[30px] shrink-0 rounded-lg border inline-flex items-center justify-center transition-colors disabled:opacity-40 cursor-pointer ${
                                    isCopied
                                      ? 'border-[#86efac] bg-[#dcfce7] text-[#15803d]'
                                      : isPdfRow
                                      ? 'border-[#ddd6fe] bg-[#f5f3ff] active:bg-[#ede9fe] text-[#6d28d9]'
                                      : 'border-[#d6e2f5] bg-white active:bg-[#eef3fc] text-[#2563eb]'
                                  }`}
                                >
                                  {isCopied ? (
                                    <Check className="w-3.5 h-3.5" />
                                  ) : isPdfRow ? (
                                    <FileText className="w-3.5 h-3.5" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {/* Compact Video TikTok Block for Selected Staff */}
                      {videoRows.length > 0 && (
                        <div className="px-2.5 py-2 space-y-1.5 bg-[#fcfdff]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11.5px] font-bold text-[#0f172a]">
                              {videoSectionHeader?.stt ? `${videoSectionHeader.stt}. ` : ''}
                              {videoSectionHeader?.label || 'BÁO CÁO VIDEO TIKTOK'}
                            </span>
                            <span className="text-[11px] font-extrabold text-[#15803d] tabular-nums">
                              {filledVideos}/{videoRows.length} video
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            {videoRows.map(({ row, rowIdx }, vIdx) => {
                              const val = (row.values[selectedStaffIdx] || '').trim();
                              const isHttpUrl = /^https?:\/\/\S+$/i.test(val);
                              const cellKey = `kpi-${rowIdx}-${selectedStaffIdx}`;
                              const isCopied = copiedKpiCellKey === cellKey;
                              return (
                                <div
                                  key={`m-s-vid-${rowIdx}`}
                                  className="flex items-center gap-1 min-w-0"
                                >
                                  {isHttpUrl ? (
                                    <a
                                      href={val}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="flex-1 min-w-0 h-[30px] rounded-lg border border-[#bbf7d0] bg-[#f0fdf4] active:bg-[#dcfce7] px-2 text-[11px] font-bold text-[#15803d] inline-flex items-center justify-between gap-1"
                                    >
                                      <span className="truncate">Video {vIdx + 1}</span>
                                      <ExternalLink className="w-3 h-3 shrink-0" />
                                    </a>
                                  ) : (
                                    <div className="flex-1 min-w-0 h-[30px] rounded-lg border border-[#edf1f7] bg-[#f8fafc] px-2 text-[11px] text-[#94a3b8] inline-flex items-center justify-between gap-1">
                                      <span className="truncate font-semibold text-[#64748b]">
                                        Video {vIdx + 1}
                                      </span>
                                      <span className="text-[10px]">{val || '—'}</span>
                                    </div>
                                  )}
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      disabled={!val}
                                      onClick={() =>
                                        void handleCopyPlainKpiLink(
                                          cellKey,
                                          val,
                                          `${row.label} (${staffName})`
                                        )
                                      }
                                      aria-label={`Sao chép Video ${vIdx + 1} ${staffName}`}
                                      className={`w-[28px] h-[30px] shrink-0 rounded-lg border inline-flex items-center justify-center disabled:opacity-35 cursor-pointer ${
                                        isCopied
                                          ? 'border-[#86efac] bg-[#dcfce7] text-[#15803d]'
                                          : 'border-[#e2e8f0] bg-white text-[#475569]'
                                      }`}
                                    >
                                      {isCopied ? (
                                        <Check className="w-3 h-3" />
                                      ) : (
                                        <Copy className="w-3 h-3" />
                                      )}
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                }

                // ---- ALL STAFF ULTRA-COMPACT MATRIX VIEW (minimal vertical scroll, zero horizontal scroll) ----
                return (
                  <div className="divide-y divide-[#eef2f6]">
                    {nonVideoRows.map(({ row: item, rowIdx }) => {
                      const isPdfRow = isKpiPdfMergeRow(item.stt);

                      if (item.type === 'single_link') {
                        const url = item.links[0] || 'https://drive.google.com';
                        const hasValidUrl = Boolean(
                          item.links[0] && item.links[0] !== 'https://drive.google.com'
                        );
                        const textLabel = item.values[0] || 'LIVESTREAM';
                        const cellKey = `kpi-${rowIdx}-0`;
                        const isCopied = copiedKpiCellKey === cellKey;
                        return (
                          <div
                            key={`m-all-sl-${rowIdx}`}
                            className="px-2.5 py-2 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1 text-[11.5px] font-bold text-[#0f172a] leading-tight">
                              {item.stt && (
                                <span className="text-[#64748b] mr-1 tabular-nums">{item.stt}.</span>
                              )}
                              <span>{item.label}</span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <a
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="h-[30px] rounded-lg border border-[#d6e2f5] bg-[#eef3fc] active:bg-[#e1eaf9] text-[#2563eb] font-bold text-[11px] inline-flex items-center justify-center gap-1 px-2.5"
                              >
                                <span>{textLabel}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                              {isAdmin && (
                                <button
                                  type="button"
                                  disabled={!hasValidUrl}
                                  onClick={() =>
                                    handleCopyKpiCellAction({
                                      cellKey,
                                      rowStt: item.stt,
                                      rowLabel: item.label,
                                      cellLabel: textLabel,
                                      url,
                                    })
                                  }
                                  className={`h-[30px] w-[30px] shrink-0 rounded-lg border inline-flex items-center justify-center disabled:opacity-40 cursor-pointer ${
                                    isCopied
                                      ? 'border-[#86efac] bg-[#dcfce7] text-[#15803d]'
                                      : isPdfRow
                                      ? 'border-[#ddd6fe] bg-[#f5f3ff] text-[#6d28d9]'
                                      : 'border-[#d6e2f5] bg-white text-[#2563eb]'
                                  }`}
                                >
                                  {isCopied ? (
                                    <Check className="w-3.5 h-3.5" />
                                  ) : isPdfRow ? (
                                    <FileText className="w-3.5 h-3.5" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      }

                      // drive_per_staff -> compact 3-col (non-admin) or 2-col (admin with copy icon) chips
                      return (
                        <div key={`m-all-dps-${rowIdx}`} className="px-2.5 py-2 space-y-1.5">
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="text-[11.5px] font-bold text-[#0f172a] leading-tight">
                              {item.stt && (
                                <span className="text-[#64748b] mr-1 tabular-nums">{item.stt}.</span>
                              )}
                              <span>{item.label}</span>
                            </div>
                            {isAdmin && isPdfRow && (
                              <span className="shrink-0 px-1.5 py-0.5 rounded bg-[#f5f3ff] border border-[#ddd6fe] text-[9px] font-extrabold text-[#6d28d9]">
                                PDF
                              </span>
                            )}
                          </div>
                          <div
                            className={`grid gap-1 ${
                              isAdmin ? 'grid-cols-2' : 'grid-cols-3'
                            }`}
                          >
                            {kpiStaffNames.map((shortName, sIdx) => {
                              const url = item.links[sIdx] || 'https://drive.google.com';
                              const hasValidUrl = Boolean(
                                item.links[sIdx] && item.links[sIdx] !== 'https://drive.google.com'
                              );
                              const label = item.values[sIdx] || `${shortName}-Drive`;
                              const cellKey = `kpi-${rowIdx}-${sIdx}`;
                              const isCopied = copiedKpiCellKey === cellKey;
                              return (
                                <div
                                  key={`m-all-dps-${rowIdx}-${shortName}`}
                                  className="flex items-center gap-0.5 min-w-0"
                                >
                                  <a
                                    href={url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex-1 min-w-0 h-[28px] rounded-md border border-[#d6e2f5] bg-[#eef3fc] active:bg-[#e1eaf9] text-[#2563eb] font-bold text-[11px] inline-flex items-center justify-center gap-1 px-1.5"
                                  >
                                    <span className="truncate">{shortName}</span>
                                    <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                                  </a>
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      disabled={!hasValidUrl}
                                      onClick={() =>
                                        handleCopyKpiCellAction({
                                          cellKey,
                                          rowStt: item.stt,
                                          rowLabel: item.label,
                                          cellLabel: label,
                                          url,
                                        })
                                      }
                                      aria-label={isPdfRow ? `Chép PDF ${label}` : `Chép ${label}`}
                                      className={`w-[26px] h-[28px] shrink-0 rounded-md border inline-flex items-center justify-center disabled:opacity-40 cursor-pointer ${
                                        isCopied
                                          ? 'border-[#86efac] bg-[#dcfce7] text-[#15803d]'
                                          : isPdfRow
                                          ? 'border-[#ddd6fe] bg-[#f5f3ff] text-[#6d28d9]'
                                          : 'border-[#d6e2f5] bg-white text-[#2563eb]'
                                      }`}
                                    >
                                      {isCopied ? (
                                        <Check className="w-3 h-3" />
                                      ) : isPdfRow ? (
                                        <FileText className="w-3 h-3" />
                                      ) : (
                                        <Copy className="w-3 h-3" />
                                      )}
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}

                    {/* Compact 5-Staff × 5-Video Matrix (5 tight lines total instead of 5 huge cards!) */}
                    {videoRows.length > 0 && (
                      <div className="px-2.5 py-2 space-y-1.5 bg-[#fcfdff]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11.5px] font-bold text-[#0f172a]">
                            {videoSectionHeader?.stt ? `${videoSectionHeader.stt}. ` : ''}
                            {videoSectionHeader?.label || 'BÁO CÁO VIDEO TIKTOK'}
                          </span>
                          <span className="text-[10.5px] font-semibold text-[#64748b]">
                            Chọn tên NV ở trên để chép link
                          </span>
                        </div>
                        <div className="space-y-1">
                          {kpiStaffNames.map((shortName, sIdx) => (
                            <div
                              key={`m-vid-staff-${shortName}`}
                              className="flex items-center gap-1.5"
                            >
                              <button
                                type="button"
                                onClick={() => setMobileKpiStaffFilter(sIdx)}
                                className="w-[52px] shrink-0 text-left text-[11px] font-bold text-[#0f172a] truncate hover:text-[#2563eb] cursor-pointer"
                              >
                                {shortName}
                              </button>
                              <div className="flex-1 grid grid-cols-5 gap-1">
                                {videoRows.map(({ row, rowIdx }, vIdx) => {
                                  const val = (row.values[sIdx] || '').trim();
                                  const isHttpUrl = /^https?:\/\/\S+$/i.test(val);
                                  return isHttpUrl ? (
                                    <a
                                      key={`m-vid-cell-${rowIdx}-${sIdx}`}
                                      href={val}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="h-[26px] rounded-md border border-[#bbf7d0] bg-[#f0fdf4] active:bg-[#dcfce7] text-[#15803d] text-[10.5px] font-extrabold inline-flex items-center justify-center gap-0.5 tabular-nums"
                                    >
                                      <span>V{vIdx + 1}</span>
                                      <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                                    </a>
                                  ) : (
                                    <span
                                      key={`m-vid-cell-${rowIdx}-${sIdx}`}
                                      className="h-[26px] rounded-md border border-[#edf1f7] bg-[#f8fafc] text-[#cbd5e1] text-[10.5px] font-semibold inline-flex items-center justify-center tabular-nums"
                                    >
                                      {val ? `V${vIdx + 1}` : '—'}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[1160px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-3 pl-5 pr-2 w-[54px]">STT</th>
                    <th className="py-3 px-3 w-[320px]">KPI công việc</th>
                    {kpiStaffNames.map((shortName) => (
                      <th
                        key={shortName}
                        className="py-3.5 px-2.5 text-left text-[15px] md:text-[16px] font-black normal-case tracking-normal text-[#0f172a]"
                      >
                        {shortName}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12px] md:text-[13px] xl:text-[13.5px]">
                  {bonusData.kpiRows.map((item, rowIdx) => {
                    const isPdfRow = isKpiPdfMergeRow(item.stt);

                    if (item.type === 'section_header') {
                      return (
                        <tr key={`hdr-${rowIdx}`} className="bg-[#fcfdff]">
                          <td className="py-3 pl-5 pr-2 font-semibold text-[#64748b]">
                            {item.stt}
                          </td>
                          <td
                            colSpan={6}
                            className="py-3 px-3 font-bold text-[#0f172a] uppercase tracking-[0.01em]"
                          >
                            {item.label}
                          </td>
                        </tr>
                      );
                    }

                    if (item.type === 'single_link') {
                      const url = item.links[0] || 'https://drive.google.com';
                      const hasValidUrl = Boolean(
                        item.links[0] && item.links[0] !== 'https://drive.google.com'
                      );
                      const textLabel = item.values[0] || 'LIVESTREAM';
                      const cellKey = `kpi-${rowIdx}-0`;
                      const isCopied = copiedKpiCellKey === cellKey;
                      return (
                        <tr key={`sl-${rowIdx}`} className="hover:bg-[#f8fafc]/60">
                          <td className="py-2.5 pl-5 pr-2 font-semibold text-[#64748b]">
                            {item.stt}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-[#0f172a]">
                            <div>{item.label}</div>
                            {isAdmin && isPdfRow && (
                              <span className="inline-block mt-0.5 text-[10.5px] font-semibold text-[#6d28d9]">
                                Sao chép link → Tự gộp ảnh thành PDF trong Drive
                              </span>
                            )}
                          </td>
                          <td colSpan={5} className="py-2 px-2.5">
                            <div className="flex items-center gap-1.5">
                              <a
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex-1 h-[36px] rounded-lg border border-[#d6e2f5] bg-[#eef3fc] hover:bg-[#e1eaf9] text-[#2563eb] font-bold text-[12px] md:text-[14px] inline-flex items-center justify-center gap-1.5 transition-colors"
                              >
                                <span>{textLabel}</span>
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                              {isAdmin && (
                                <button
                                  type="button"
                                  disabled={!hasValidUrl}
                                  onClick={() =>
                                    handleCopyKpiCellAction({
                                      cellKey,
                                      rowStt: item.stt,
                                      rowLabel: item.label,
                                      cellLabel: textLabel,
                                      url,
                                    })
                                  }
                                  title={
                                    isPdfRow
                                      ? 'Gom toàn bộ hình ảnh trong thư mục Drive thành 1 file PDF lưu trong Drive & sao chép link PDF'
                                      : 'Sao chép link'
                                  }
                                  className={`h-[36px] px-3 shrink-0 rounded-lg border text-[12px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-40 cursor-pointer ${
                                    isCopied
                                      ? 'border-[#86efac] bg-[#dcfce7] text-[#15803d]'
                                      : isPdfRow
                                      ? 'border-[#ddd6fe] bg-[#f5f3ff] hover:bg-[#ede9fe] text-[#6d28d9]'
                                      : 'border-[#d6e2f5] bg-white hover:bg-[#eef3fc] text-[#2563eb]'
                                  }`}
                                >
                                  {isCopied ? (
                                    <>
                                      <Check className="w-3.5 h-3.5" />
                                      <span>Đã chép</span>
                                    </>
                                  ) : isPdfRow ? (
                                    <>
                                      <FileText className="w-3.5 h-3.5" />
                                      <span>Chép link PDF</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3.5 h-3.5" />
                                      <span>Sao chép</span>
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    }

                    if (item.type === 'drive_per_staff') {
                      return (
                        <tr key={`dps-${rowIdx}`} className="hover:bg-[#f8fafc]/60">
                          <td className="py-2.5 pl-5 pr-2 font-semibold text-[#64748b]">
                            {item.stt}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-[#0f172a]">
                            <div>{item.label}</div>
                            {isAdmin && isPdfRow && (
                              <span className="inline-block mt-0.5 text-[10.5px] font-semibold text-[#6d28d9]">
                                Sao chép link → Tự gộp ảnh thành PDF trong Drive
                              </span>
                            )}
                          </td>
                          {kpiStaffNames.map((shortName, sIdx) => {
                            const url = item.links[sIdx] || 'https://drive.google.com';
                            const hasValidUrl = Boolean(
                              item.links[sIdx] && item.links[sIdx] !== 'https://drive.google.com'
                            );
                            const label = item.values[sIdx] || `${shortName}-Drive`;
                            const cellKey = `kpi-${rowIdx}-${sIdx}`;
                            const isCopied = copiedKpiCellKey === cellKey;
                            return (
                              <td key={shortName} className="py-2 px-1.5">
                                <div className="flex items-center gap-1">
                                  <a
                                    href={url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex-1 min-w-0 h-[36px] rounded-lg border border-[#d6e2f5] bg-[#eef3fc] hover:bg-[#e1eaf9] text-[#2563eb] font-bold text-[11.5px] md:text-[13px] inline-flex items-center justify-center gap-1 px-2 transition-colors whitespace-nowrap"
                                  >
                                    <span className="truncate">{label}</span>
                                    <ExternalLink className="w-3 h-3 shrink-0" />
                                  </a>
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      disabled={!hasValidUrl}
                                      onClick={() =>
                                        handleCopyKpiCellAction({
                                          cellKey,
                                          rowStt: item.stt,
                                          rowLabel: item.label,
                                          cellLabel: label,
                                          url,
                                        })
                                      }
                                      title={
                                        isPdfRow
                                          ? `Gom ảnh trong ${label} thành PDF lưu trong Drive & sao chép link PDF`
                                          : `Sao chép link ${label}`
                                      }
                                      aria-label={
                                        isPdfRow
                                          ? `Tạo PDF và sao chép link PDF ${label}`
                                          : `Sao chép link ${label}`
                                      }
                                      className={`w-[34px] h-[36px] shrink-0 rounded-lg border inline-flex items-center justify-center transition-colors disabled:opacity-40 cursor-pointer ${
                                        isCopied
                                          ? 'border-[#86efac] bg-[#dcfce7] text-[#15803d]'
                                          : isPdfRow
                                          ? 'border-[#ddd6fe] bg-[#f5f3ff] hover:bg-[#ede9fe] text-[#6d28d9]'
                                          : 'border-[#d6e2f5] bg-white hover:bg-[#eef3fc] text-[#2563eb]'
                                      }`}
                                    >
                                      {isCopied ? (
                                        <Check className="w-3.5 h-3.5" />
                                      ) : isPdfRow ? (
                                        <FileText className="w-3.5 h-3.5" />
                                      ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  )}
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    }

                    // Read-only Link video cells (updated strictly via top "Cập nhật KPI" form)
                    return (
                      <tr
                        key={`inp-${rowIdx}`}
                        data-notif-focus-id={`bonus:kpi-${rowIdx}`}
                        className={
                          highlightedBonusKey === `kpi-${rowIdx}`
                            ? FOCUS_ROW_HIGHLIGHT_CLASS
                            : 'hover:bg-[#f8fafc]/60'
                        }
                      >
                        <td className="py-2 pl-5 pr-2 text-[#94a3b8]">{item.stt}</td>
                        <td className="py-2 px-3 font-semibold text-[#334155]">{item.label}</td>
                        {kpiStaffNames.map((shortName, sIdx) => {
                          const val = (item.values[sIdx] || '').trim();
                          const isHttpUrl = /^https?:\/\/\S+$/i.test(val);
                          const cellKey = `kpi-${rowIdx}-${sIdx}`;
                          const isCopied = copiedKpiCellKey === cellKey;
                          return (
                            <td key={shortName} className="py-1.5 px-1.5 max-w-[195px]">
                              <div className="flex items-center gap-1">
                                {isHttpUrl ? (
                                  <a
                                    href={val}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={val}
                                    className="flex-1 min-w-0 h-[36px] rounded-lg border border-[#d6e2f5] bg-[#eef3fc] hover:bg-[#e1eaf9] px-2 text-[12px] md:text-[13px] font-semibold text-[#2563eb] inline-flex items-center justify-between gap-1 transition-colors"
                                  >
                                    <span className="truncate">{val}</span>
                                    <ExternalLink className="w-3 h-3 shrink-0" />
                                  </a>
                                ) : (
                                  <div
                                    title={val || undefined}
                                    className={`flex-1 min-w-0 h-[36px] rounded-lg border px-2 text-[12px] md:text-[13px] flex items-center select-none ${
                                      val
                                        ? 'border-[#e2e8f0] bg-[#f8fafc] font-medium text-[#0f172a]'
                                        : 'border-[#f1f5f9] bg-[#f8fafc]/70 text-[#94a3b8]'
                                    }`}
                                  >
                                    <span className="truncate">{val || '—'}</span>
                                  </div>
                                )}
                                {isAdmin && (
                                  <button
                                    type="button"
                                    disabled={!val}
                                    onClick={() =>
                                      void handleCopyPlainKpiLink(
                                        cellKey,
                                        val,
                                        `${item.label} (${shortName})`
                                      )
                                    }
                                    title={val ? 'Sao chép link trong ô này' : 'Ô chưa có link'}
                                    aria-label={`Sao chép ${item.label} ${shortName}`}
                                    className={`w-[32px] h-[36px] shrink-0 rounded-lg border inline-flex items-center justify-center transition-colors disabled:opacity-35 cursor-pointer ${
                                      isCopied
                                        ? 'border-[#86efac] bg-[#dcfce7] text-[#15803d]'
                                        : 'border-[#e2e8f0] bg-white hover:bg-[#eef3fc] text-[#475569] hover:text-[#2563eb]'
                                    }`}
                                  >
                                    {isCopied ? (
                                      <Check className="w-3.5 h-3.5" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                )}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ==================== TAB 5: VOUCHER SN ==================== */}
      {activeSubTab === 'voucher_sn' && (
        <>
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <h2 className="text-[13px] sm:text-[14px] md:text-[16px] font-bold text-[#0f172a]">
                  Tiến độ Voucher Sinh Nhật theo nhân viên
                </h2>
                {renderKpiTargetChip('voucher_sn')}
              </div>
              <div className="flex items-center gap-3 text-[11.5px] sm:text-[12.5px] md:text-[14px] tabular-nums">
                <span className="text-[#64748b]">
                  Tổng phiếu:{' '}
                  <strong className="font-extrabold text-[#0f172a]">
                    {voucherSummary.totalCount}
                  </strong>
                </span>
                <span className="text-[#64748b]">
                  Giá trị:{' '}
                  <strong className="font-extrabold text-[#2563eb]">
                    {formatVND(voucherSummary.totalValue)}
                  </strong>
                </span>
              </div>
            </div>

            {renderStaffKpiProgressGrid(
              'voucher_sn',
              voucherSummary.rows.map((row) => ({
                name: row.name,
                count: row.count,
                bar: row.bar,
                secondaryText: formatVND(row.totalValue),
                isSelected: selectedStaff === row.name,
                onClick: () => toggleStaffFilter(row.name),
              }))
            )}
          </section>

          {!isArchivedMonth && (
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-4">
              <div className="flex items-center gap-2 sm:gap-3">
                <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef2fb] text-[#2563eb] flex items-center justify-center shrink-0">
                  <Gift className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </div>
                <div>
                  <h2 className="text-[13px] sm:text-[14px] md:text-[16.5px] font-bold text-[#0f172a]">
                    {editingVoucherId
                      ? 'Đang chỉnh sửa phiếu Voucher Sinh Nhật'
                      : 'Nhập phiếu Voucher Sinh Nhật'}
                  </h2>
                </div>
              </div>
              {editingVoucherId && (
                <button
                  type="button"
                  onClick={resetVoucherForm}
                  className="min-h-[32px] inline-flex items-center gap-1 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#fef2f2] hover:border-[#fca5a5] hover:text-[#dc2626] px-3 py-1 text-[12px] md:text-[13.5px] font-bold text-[#475569] transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Hủy sửa dòng này</span>
                </button>
              )}
            </div>

            <form onSubmit={handleSaveVoucherForm} className="space-y-2 sm:space-y-3">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Cửa hàng
                  </label>
                  <input
                    type="text"
                    value="HT23"
                    readOnly
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-[#edf1f7] px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] font-semibold text-[#475569] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Ngày
                  </label>
                  <input
                    type="date"
                    value={vNgay}
                    onChange={(e) => setVNgay(e.target.value)}
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Số HĐ
                  </label>
                  <input
                    ref={voucherHdRef}
                    type="text"
                    value={vSoHd}
                    onChange={(e) => setVSoHd(e.target.value)}
                    placeholder="Số hoá đơn..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Tên KH
                  </label>
                  <input
                    type="text"
                    value={vTenKh}
                    onChange={(e) => setVTenKh(e.target.value)}
                    placeholder="Tên khách hàng..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 items-end">
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Sản phẩm
                  </label>
                  <input
                    type="text"
                    value={vSanPham}
                    onChange={(e) => setVSanPham(e.target.value)}
                    placeholder="Mã / tên SP..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Thành tiền
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={vThanhTien}
                    onChange={(e) => setVThanhTien(formatVndInput(e.target.value))}
                    placeholder="Thành tiền..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] tabular-nums text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Nhân viên
                  </label>
                  <select
                    value={vNhanVien}
                    onChange={(e) => setVNhanVien(e.target.value)}
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                  >
                    <option value="">Chọn nhân viên...</option>
                    {allStaffEntryOptions.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={isSubmittingInline || isSavingVoucherList}
                  className="h-[36px] sm:h-[42px] rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-white text-[12px] sm:text-[13px] md:text-[15px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  {editingVoucherId ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  <span>{editingVoucherId ? 'Cập nhật tạm' : 'Lưu phiếu'}</span>
                </button>
              </div>
            </form>
          </section>
          )}

          {renderFilterBar(
            'Tìm hoá đơn, khách hàng, mã SP...',
            voucherStaffPills
          )}

          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-4 py-2 sm:py-2.5 border-b border-[#eef2f6] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#9333ea] shrink-0" />
                <h3 className="text-[12.5px] sm:text-[13.5px] md:text-[15.5px] font-bold text-[#0f172a] truncate">
                  Danh sách phiếu Voucher SN đã nhập
                </h3>
                <span className="inline-flex items-center justify-center min-w-[22px] h-[20px] sm:h-[22px] px-1.5 sm:px-2 rounded-full bg-[#f1f5f9] text-[#475569] text-[11px] sm:text-[12px] md:text-[13px] font-semibold tabular-nums shrink-0">
                  {filteredVoucherSn.length}
                </span>
              </div>

              {!isArchivedMonth && (
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isVoucherListEditMode || isSavingVoucherList}
                  onClick={handleStartEditVoucherList}
                  className={`min-h-[34px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl px-3 sm:px-3.5 py-1.5 text-[12px] sm:text-[12.5px] md:text-[13.5px] font-bold shadow-xs transition-all whitespace-nowrap shrink-0 ${
                    isVoucherListEditMode
                      ? 'border border-[#cbd5e1] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                      : 'bg-[#d97706] hover:bg-[#b45309] active:scale-[0.98] text-white cursor-pointer'
                  }`}
                >
                  <Pencil className="w-3.5 h-3.5 shrink-0" />
                  <span>Sửa</span>
                </button>

                <button
                  type="button"
                  disabled={!isVoucherListEditMode || isSavingVoucherList}
                  onClick={() => void handleSaveVoucherList()}
                  className={`min-h-[34px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl px-3 sm:px-3.5 py-1.5 text-[12px] sm:text-[12.5px] md:text-[13.5px] font-bold shadow-xs transition-all whitespace-nowrap shrink-0 ${
                    !isVoucherListEditMode
                      ? 'bg-[#15803d]/50 text-white/90 opacity-55 cursor-not-allowed'
                      : 'bg-[#15803d] hover:bg-[#166534] active:scale-[0.98] text-white disabled:opacity-60 cursor-pointer'
                  }`}
                >
                  {isSavingVoucherList ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <Save className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{isSavingVoucherList ? 'Đang lưu...' : 'Lưu'}</span>
                </button>

                <button
                  type="button"
                  disabled={!isVoucherListEditMode || isSavingVoucherList}
                  onClick={handleCancelEditVoucherList}
                  title="Hủy các thay đổi chưa lưu và khóa lại danh sách"
                  className={`min-h-[34px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl px-3 sm:px-3.5 py-1.5 text-[12px] sm:text-[12.5px] md:text-[13.5px] font-bold shadow-xs transition-all whitespace-nowrap shrink-0 ${
                    !isVoucherListEditMode
                      ? 'border border-[#e2e8f0] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                      : 'border border-[#cbd5e1] bg-white hover:bg-[#fef2f2] hover:border-[#fca5a5] hover:text-[#dc2626] active:scale-[0.98] text-[#475569] disabled:opacity-60 cursor-pointer'
                  }`}
                >
                  <X className="w-3.5 h-3.5 shrink-0" />
                  <span>Hủy</span>
                </button>
              </div>
              )}
            </div>

            <div
              className={`px-3 sm:px-5 py-1.5 border-b text-[11.5px] sm:text-[12px] md:text-[13px] font-medium flex items-center gap-1.5 ${
                isVoucherListEditMode
                  ? 'bg-[#fffbeb] border-[#fde68a] text-[#b45309]'
                  : 'bg-[#f8fafc] border-[#eef2f6] text-[#64748b]'
              }`}
            >
              {isVoucherListEditMode ? (
                <>
                  <Pencil className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Đang mở chỉnh sửa — Chọn sửa hoặc xóa dòng bên dưới, sau đó bấm{' '}
                    <strong className="font-bold text-[#15803d]">Lưu</strong> để đồng bộ Google
                    Sheets (hoặc bấm <strong className="font-bold text-[#dc2626]">Hủy</strong> để
                    hoàn tác).
                  </span>
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5 shrink-0 text-[#94a3b8]" />
                  <span>
                    Danh sách đang khóa để tránh bấm nhầm — Bấm nút{' '}
                    <strong className="font-bold text-[#d97706]">Sửa</strong> ở trên để mở khóa sửa
                    / xóa phiếu.
                  </span>
                </>
              )}
            </div>

            {filteredVoucherSn.length === 0 ? (
              <div className="py-10 sm:py-16 px-4 text-center text-[12px] sm:text-[13px] md:text-[15px] text-[#64748b]">
                Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
              </div>
            ) : (
              <>
                {/* Mobile Compact 2-Line Tap Rows (Full Customer & Staff Name) -> Opens Full Detail Popup */}
                <div className="md:hidden divide-y divide-[#eef2f6]">
                  {filteredVoucherSn.map((row) => {
                    const isRowBeingEdited = editingVoucherId === row.id;
                    return (
                      <button
                        key={row.id}
                        data-notif-focus-id={`bonus:${row.id}`}
                        type="button"
                        onClick={() => setMobileDetailModal({ type: 'voucher_sn', row })}
                        className={`w-full text-left px-3 py-2 flex items-center gap-2 transition-colors cursor-pointer ${
                          highlightedBonusKey === row.id
                            ? FOCUS_ROW_HIGHLIGHT_CLASS
                            : isRowBeingEdited
                            ? 'bg-[#fffbeb]'
                            : 'active:bg-[#f1f5f9]'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-[12.5px] font-bold text-[#0f172a] leading-snug break-words">
                              {row.tenKh || '—'}
                            </span>
                            <span className="text-[12px] font-extrabold text-[#0f172a] tabular-nums whitespace-nowrap shrink-0">
                              {formatVND(row.thanhTien)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px] leading-snug">
                            <span className="font-medium text-[#475569] truncate">
                              {row.nhanVien || '—'}
                            </span>
                            <span className="font-mono-code text-[10.5px] font-semibold text-[#1e3a8a] whitespace-nowrap shrink-0">
                              {row.soHd}
                            </span>
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-[#94a3b8] shrink-0" />
                      </button>
                    );
                  })}
                </div>

                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full min-w-[1000px] text-left border-collapse">
                    <thead>
                      <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                        <th className="py-3 pl-5 pr-3">Cửa hàng</th>
                        <th className="py-3 px-3">Ngày</th>
                        <th className="py-3 px-3">Số HĐ</th>
                        <th className="py-3 px-3">Tên KH</th>
                        <th className="py-3 px-3">Sản phẩm</th>
                        <th className="py-3 px-3 text-right">Thành tiền</th>
                        <th className="py-3 px-4">Nhân viên</th>
                        <th className="py-3 pl-3 pr-5 text-right w-[90px]">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] md:text-[13px] xl:text-[13.5px]">
                      {filteredVoucherSn.map((row) => {
                        const isRowBeingEdited = editingVoucherId === row.id;
                        return (
                          <tr
                            key={row.id}
                            data-notif-focus-id={`bonus:${row.id}`}
                            className={`transition-colors ${
                              highlightedBonusKey === row.id
                                ? FOCUS_ROW_HIGHLIGHT_CLASS
                                : isRowBeingEdited
                                ? 'bg-[#fffbeb]'
                                : 'hover:bg-[#f8fafc]/80'
                            }`}
                          >
                            <td className="py-3 pl-5 pr-3 font-medium text-[#334155]">
                              {row.cuaHang}
                            </td>
                            <td className="py-3 px-3 tabular-nums text-[#334155]">
                              {formatDateVN(row.ngay)}
                            </td>
                            <td className="py-3 px-3 font-mono-code text-[12px] md:text-[14px] text-[#334155]">
                              {row.soHd}
                            </td>
                            <td className="py-3 px-3 font-semibold text-[#0f172a]">{row.tenKh}</td>
                            <td className="py-3 px-3 text-[#334155]">{row.sanPham || '—'}</td>
                            <td className="py-3 px-3 text-right font-extrabold text-[#0f172a] tabular-nums">
                              {formatVND(row.thanhTien)}
                            </td>
                            <td className="py-3 px-4 font-medium text-[#334155]">{row.nhanVien}</td>
                            <td className="py-3 pl-3 pr-5 text-right">
                              <div className="inline-flex items-center gap-2">
                                {isAdmin && (
                                  <button
                                    type="button"
                                    disabled={!isVoucherListEditMode || isSavingVoucherList}
                                    onClick={() => handleBeginEditVoucherRow(row)}
                                    title={
                                      isVoucherListEditMode
                                        ? 'Chỉnh sửa'
                                        : 'Bấm nút Sửa ở trên để mở khóa chỉnh sửa'
                                    }
                                    className={`p-1 rounded-md transition-colors ${
                                      isVoucherListEditMode
                                        ? 'text-[#64748b] hover:text-[#2563eb] hover:bg-[#eff6ff] cursor-pointer'
                                        : 'text-[#cbd5e1] opacity-50 cursor-not-allowed'
                                    }`}
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={!isVoucherListEditMode || isSavingVoucherList}
                                  onClick={() => handleDeleteVoucher(row)}
                                  title={
                                    isVoucherListEditMode
                                      ? 'Xóa phiếu'
                                      : 'Bấm nút Sửa ở trên để mở khóa xóa phiếu'
                                  }
                                  className={`p-1 rounded-md transition-colors ${
                                    isVoucherListEditMode
                                      ? 'text-[#ef4444] hover:text-[#dc2626] hover:bg-[#fee2e2] cursor-pointer'
                                      : 'text-[#cbd5e1] opacity-50 cursor-not-allowed'
                                  }`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </>
      )}

      {/* ==================== TAB 6: THU CŨ MỚI ==================== */}
      {activeSubTab === 'thu_cu_moi' && (
        <>
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <h2 className="text-[13px] sm:text-[14px] md:text-[16px] font-bold text-[#0f172a]">
                  Tiến độ Thu Cũ Đổi Mới theo nhân viên
                </h2>
                {renderKpiTargetChip('thu_cu_moi')}
              </div>
              <div className="flex items-center gap-3 text-[11.5px] sm:text-[12.5px] md:text-[14px] tabular-nums">
                <span className="text-[#64748b]">
                  Tổng phiếu:{' '}
                  <strong className="font-extrabold text-[#0f172a]">
                    {thuCuSummary.totalCount}
                  </strong>
                </span>
                <span className="text-[#64748b]">
                  Giá trị:{' '}
                  <strong className="font-extrabold text-[#2563eb]">
                    {formatVND(thuCuSummary.totalValue)}
                  </strong>
                </span>
              </div>
            </div>

            {renderStaffKpiProgressGrid(
              'thu_cu_moi',
              thuCuSummary.rows.map((row) => ({
                name: row.name,
                count: row.count,
                bar: row.bar,
                secondaryText: formatVND(row.totalValue),
                isSelected: selectedStaff === row.name,
                onClick: () => toggleStaffFilter(row.name),
              }))
            )}
          </section>

          {!isArchivedMonth && (
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-4">
              <div className="flex items-center gap-2 sm:gap-3">
                <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef2fb] text-[#2563eb] flex items-center justify-center shrink-0">
                  <RefreshCw className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </div>
                <div>
                  <h2 className="text-[13px] sm:text-[14px] md:text-[16.5px] font-bold text-[#0f172a]">
                    {editingThuCuId
                      ? 'Đang chỉnh sửa phiếu Thu Cũ Đổi Mới'
                      : 'Nhập phiếu Thu Cũ Đổi Mới'}
                  </h2>
                </div>
              </div>
              {editingThuCuId && (
                <button
                  type="button"
                  onClick={resetThuCuForm}
                  className="min-h-[32px] inline-flex items-center gap-1 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#fef2f2] hover:border-[#fca5a5] hover:text-[#dc2626] px-3 py-1 text-[12px] md:text-[13.5px] font-bold text-[#475569] transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Hủy sửa dòng này</span>
                </button>
              )}
            </div>

            <form onSubmit={handleSaveThuCuForm} className="space-y-2 sm:space-y-3">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Cửa hàng
                  </label>
                  <input
                    type="text"
                    value="HT23"
                    readOnly
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-[#edf1f7] px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] font-semibold text-[#475569] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Hoá đơn đổi
                  </label>
                  <input
                    ref={thuCuHdRef}
                    type="text"
                    value={tHoaDonDoi}
                    onChange={(e) => setTHoaDonDoi(e.target.value)}
                    placeholder="Số HĐ đổi..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Khách hàng
                  </label>
                  <input
                    type="text"
                    value={tKhachHang}
                    onChange={(e) => setTKhachHang(e.target.value)}
                    placeholder="Tên khách hàng..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Sản phẩm mới
                  </label>
                  <input
                    type="text"
                    value={tSanPhamMoi}
                    onChange={(e) => setTSanPhamMoi(e.target.value)}
                    placeholder="Mã / tên SP mới..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-[1fr_1fr_2fr] gap-2 sm:gap-3 items-end">
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Thành tiền
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={tThanhTien}
                    onChange={(e) => setTThanhTien(formatVndInput(e.target.value))}
                    placeholder="Thành tiền..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] tabular-nums text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Nhân viên
                  </label>
                  <select
                    value={tNhanVien}
                    onChange={(e) => setTNhanVien(e.target.value)}
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                  >
                    <option value="">Chọn nhân viên...</option>
                    {allStaffEntryOptions.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={isSubmittingInline || isSavingThuCuList}
                  className="col-span-2 lg:col-span-1 h-[38px] sm:h-[42px] rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-white text-[12.5px] sm:text-[13px] md:text-[15px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  {editingThuCuId ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  <span>{editingThuCuId ? 'Cập nhật tạm' : 'Lưu phiếu'}</span>
                </button>
              </div>
            </form>
          </section>
          )}

          {renderFilterBar(
            'Tìm hoá đơn, khách hàng, mã SP...',
            thuCuStaffPills
          )}

          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-4 py-2 sm:py-2.5 border-b border-[#eef2f6] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#9333ea] shrink-0" />
                <h3 className="text-[12.5px] sm:text-[13.5px] md:text-[15.5px] font-bold text-[#0f172a] truncate">
                  Danh sách phiếu Thu cũ mới đã nhập
                </h3>
                <span className="inline-flex items-center justify-center min-w-[22px] h-[20px] sm:h-[22px] px-1.5 sm:px-2 rounded-full bg-[#f1f5f9] text-[#475569] text-[11px] sm:text-[12px] md:text-[13px] font-semibold tabular-nums shrink-0">
                  {filteredThuCu.length}
                </span>
              </div>

              {!isArchivedMonth && (
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isThuCuListEditMode || isSavingThuCuList}
                  onClick={handleStartEditThuCuList}
                  className={`min-h-[34px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl px-3 sm:px-3.5 py-1.5 text-[12px] sm:text-[12.5px] md:text-[13.5px] font-bold shadow-xs transition-all whitespace-nowrap shrink-0 ${
                    isThuCuListEditMode
                      ? 'border border-[#cbd5e1] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                      : 'bg-[#d97706] hover:bg-[#b45309] active:scale-[0.98] text-white cursor-pointer'
                  }`}
                >
                  <Pencil className="w-3.5 h-3.5 shrink-0" />
                  <span>Sửa</span>
                </button>

                <button
                  type="button"
                  disabled={!isThuCuListEditMode || isSavingThuCuList}
                  onClick={() => void handleSaveThuCuList()}
                  className={`min-h-[34px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl px-3 sm:px-3.5 py-1.5 text-[12px] sm:text-[12.5px] md:text-[13.5px] font-bold shadow-xs transition-all whitespace-nowrap shrink-0 ${
                    !isThuCuListEditMode
                      ? 'bg-[#15803d]/50 text-white/90 opacity-55 cursor-not-allowed'
                      : 'bg-[#15803d] hover:bg-[#166534] active:scale-[0.98] text-white disabled:opacity-60 cursor-pointer'
                  }`}
                >
                  {isSavingThuCuList ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <Save className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{isSavingThuCuList ? 'Đang lưu...' : 'Lưu'}</span>
                </button>

                <button
                  type="button"
                  disabled={!isThuCuListEditMode || isSavingThuCuList}
                  onClick={handleCancelEditThuCuList}
                  title="Hủy các thay đổi chưa lưu và khóa lại danh sách"
                  className={`min-h-[34px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl px-3 sm:px-3.5 py-1.5 text-[12px] sm:text-[12.5px] md:text-[13.5px] font-bold shadow-xs transition-all whitespace-nowrap shrink-0 ${
                    !isThuCuListEditMode
                      ? 'border border-[#e2e8f0] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                      : 'border border-[#cbd5e1] bg-white hover:bg-[#fef2f2] hover:border-[#fca5a5] hover:text-[#dc2626] active:scale-[0.98] text-[#475569] disabled:opacity-60 cursor-pointer'
                  }`}
                >
                  <X className="w-3.5 h-3.5 shrink-0" />
                  <span>Hủy</span>
                </button>
              </div>
              )}
            </div>

            <div
              className={`px-3 sm:px-5 py-1.5 border-b text-[11.5px] sm:text-[12px] md:text-[13px] font-medium flex items-center gap-1.5 ${
                isThuCuListEditMode
                  ? 'bg-[#fffbeb] border-[#fde68a] text-[#b45309]'
                  : 'bg-[#f8fafc] border-[#eef2f6] text-[#64748b]'
              }`}
            >
              {isThuCuListEditMode ? (
                <>
                  <Pencil className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Đang mở chỉnh sửa — Chọn sửa hoặc xóa dòng bên dưới, sau đó bấm{' '}
                    <strong className="font-bold text-[#15803d]">Lưu</strong> để đồng bộ Google
                    Sheets (hoặc bấm <strong className="font-bold text-[#dc2626]">Hủy</strong> để
                    hoàn tác).
                  </span>
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5 shrink-0 text-[#94a3b8]" />
                  <span>
                    Danh sách đang khóa để tránh bấm nhầm — Bấm nút{' '}
                    <strong className="font-bold text-[#d97706]">Sửa</strong> ở trên để mở khóa sửa
                    / xóa phiếu.
                  </span>
                </>
              )}
            </div>

            {/* Mobile Compact 2-Line Tap Rows (Full Customer & Staff Name) -> Opens Full Detail Popup */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {filteredThuCu.length === 0 ? (
                <div className="py-8 px-4 text-center text-[12px] text-[#64748b]">
                  Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                </div>
              ) : (
                filteredThuCu.map((row) => {
                  const isRowBeingEdited = editingThuCuId === row.id;
                  return (
                    <button
                      key={row.id}
                      data-notif-focus-id={`bonus:${row.id}`}
                      type="button"
                      onClick={() => setMobileDetailModal({ type: 'thu_cu_moi', row })}
                      className={`w-full text-left px-3 py-2 flex items-center gap-2 transition-colors cursor-pointer ${
                        highlightedBonusKey === row.id
                          ? FOCUS_ROW_HIGHLIGHT_CLASS
                          : isRowBeingEdited
                          ? 'bg-[#fffbeb]'
                          : 'active:bg-[#f1f5f9]'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-[12.5px] font-bold text-[#0f172a] leading-snug break-words">
                            {row.khachHang || '—'}
                          </span>
                          <span className="text-[12px] font-extrabold text-[#0f172a] tabular-nums whitespace-nowrap shrink-0">
                            {formatVND(row.thanhTien)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] leading-snug">
                          <span className="font-medium text-[#475569] truncate">
                            {row.nhanVien || '—'}
                          </span>
                          <span className="font-mono-code text-[10.5px] font-semibold text-[#1e3a8a] whitespace-nowrap shrink-0">
                            {row.hoaDonDoi}
                          </span>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-[#94a3b8] shrink-0" />
                    </button>
                  );
                })
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[980px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-3 pl-5 pr-3">Cửa hàng</th>
                    <th className="py-3 px-3">Hoá đơn đổi</th>
                    <th className="py-3 px-3">Khách hàng</th>
                    <th className="py-3 px-3">Sản phẩm mới</th>
                    <th className="py-3 px-3 text-right">Thành tiền</th>
                    <th className="py-3 px-4">Nhân viên</th>
                    <th className="py-3 pl-3 pr-5 text-right w-[90px]">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] md:text-[13px] xl:text-[13.5px]">
                  {filteredThuCu.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-[#64748b]">
                        Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    filteredThuCu.map((row) => {
                      const isRowBeingEdited = editingThuCuId === row.id;
                      return (
                        <tr
                          key={row.id}
                          data-notif-focus-id={`bonus:${row.id}`}
                          className={`transition-colors ${
                            highlightedBonusKey === row.id
                              ? FOCUS_ROW_HIGHLIGHT_CLASS
                              : isRowBeingEdited
                              ? 'bg-[#fffbeb]'
                              : 'hover:bg-[#f8fafc]/80'
                          }`}
                        >
                          <td className="py-3 pl-5 pr-3 font-medium text-[#334155]">
                            {row.cuaHang}
                          </td>
                          <td className="py-3 px-3 font-mono-code text-[12px] md:text-[14px] text-[#334155] whitespace-nowrap">
                            {row.hoaDonDoi}
                          </td>
                          <td className="py-3 px-3 font-semibold text-[#0f172a] whitespace-nowrap">
                            {row.khachHang}
                          </td>
                          <td className="py-3 px-3 text-[#334155]">{row.sanPhamMoi}</td>
                          <td className="py-3 px-3 text-right font-extrabold text-[#0f172a] tabular-nums whitespace-nowrap">
                            {formatVND(row.thanhTien)}
                          </td>
                          <td className="py-3 px-4 font-medium text-[#334155] whitespace-nowrap">
                            {row.nhanVien}
                          </td>
                          <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              {isAdmin && (
                                <button
                                  type="button"
                                  disabled={!isThuCuListEditMode || isSavingThuCuList}
                                  onClick={() => handleBeginEditThuCuRow(row)}
                                  title={
                                    isThuCuListEditMode
                                      ? 'Chỉnh sửa'
                                      : 'Bấm nút Sửa ở trên để mở khóa chỉnh sửa'
                                  }
                                  className={`p-1 rounded-md transition-colors ${
                                    isThuCuListEditMode
                                      ? 'text-[#64748b] hover:text-[#2563eb] hover:bg-[#eff6ff] cursor-pointer'
                                      : 'text-[#cbd5e1] opacity-50 cursor-not-allowed'
                                  }`}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={!isThuCuListEditMode || isSavingThuCuList}
                                onClick={() => handleDeleteThuCu(row)}
                                title={
                                  isThuCuListEditMode
                                    ? 'Xóa phiếu'
                                    : 'Bấm nút Sửa ở trên để mở khóa xóa phiếu'
                                }
                                className={`p-1 rounded-md transition-colors ${
                                  isThuCuListEditMode
                                    ? 'text-[#ef4444] hover:text-[#dc2626] hover:bg-[#fee2e2] cursor-pointer'
                                    : 'text-[#cbd5e1] opacity-50 cursor-not-allowed'
                                }`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ==================== MODAL: THÊM MỚI / CHỈNH SỬA (COMBO, BILL, VNTT) ==================== */}
      {modalMode && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[2px] sm:p-4"
          onClick={() => setModalMode(null)}
        >
          <div
            className="w-full sm:max-w-lg max-h-[90vh] flex flex-col bg-white rounded-t-3xl sm:rounded-2xl border-t sm:border border-[#e2e8f0] shadow-xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
              <div className="w-10 h-1 rounded-full bg-[#cbd5e1]" />
            </div>

            <div className="flex items-center justify-between px-5 py-3.5 sm:py-4 border-b border-[#e2e8f0] shrink-0">
              <h3 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                {editingRecordId ? 'Chỉnh sửa bản ghi' : 'Thêm mới'}{' '}
                {modalMode === 'combo'
                  ? 'Thưởng Combo'
                  : modalMode === 'bill'
                  ? 'Thưởng Bill'
                  : modalMode === 'vong_kieng'
                  ? 'Vòng/Kiềng'
                  : 'Đơn VNTT & TTP'}
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="p-1.5 rounded-lg text-[#64748b] hover:bg-[#f1f5f9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitModal} className="p-5 space-y-3.5 overflow-y-auto">
              {modalMode === 'combo' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Số hoá đơn *
                      </label>
                      <input
                        required
                        type="text"
                        value={cHoaDon}
                        onChange={(e) => setCHoaDon(e.target.value)}
                        placeholder="261206-HT23-..."
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Khách hàng *
                      </label>
                      <input
                        required
                        type="text"
                        value={cKhachHang}
                        onChange={(e) => setCKhachHang(e.target.value)}
                        placeholder="Họ tên khách hàng"
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Mã SP 10K
                      </label>
                      <input
                        type="text"
                        value={c10K}
                        onChange={(e) => setC10K(e.target.value)}
                        placeholder="VD: BT500, CHOTBTHOA"
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Mã SP 14K
                      </label>
                      <input
                        type="text"
                        value={c14K}
                        onChange={(e) => setC14K(e.target.value)}
                        placeholder="VD: NC345KCM"
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Mã SP 18K
                      </label>
                      <input
                        type="text"
                        value={c18K}
                        onChange={(e) => setC18K(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Charm 24K
                      </label>
                      <input
                        type="text"
                        value={cCharm24K}
                        onChange={(e) => setCCharm24K(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        SL Combo
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={cSlCombo}
                        onChange={(e) => setCSlCombo(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] tabular-nums focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Tiền thưởng (VND)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={cThuong}
                        onChange={(e) => setCThuong(formatVndInput(e.target.value))}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] tabular-nums focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Nhân viên
                      </label>
                      <select
                        value={lockedStaffName || cNhanVien}
                        disabled={Boolean(lockedStaffName)}
                        onChange={(e) => setCNhanVien(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-2.5 text-[12.5px] md:text-[14.5px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      >
                        {entryStaffOptions.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </>
              )}

              {modalMode === 'bill' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Số hoá đơn *
                      </label>
                      <input
                        required
                        type="text"
                        value={bHoaDon}
                        onChange={(e) => setBHoaDon(e.target.value)}
                        placeholder="261206-HT23-..."
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Nhân viên
                      </label>
                      <select
                        value={lockedStaffName || bNhanVien}
                        disabled={Boolean(lockedStaffName)}
                        onChange={(e) => setBNhanVien(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      >
                        {entryStaffOptions.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                      Mã hàng
                    </label>
                    <input
                      type="text"
                      value={bMaHang}
                      onChange={(e) => setBMaHang(e.target.value)}
                      placeholder="VD: NC841W, NC841M"
                      className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                      Giá trị Bill (VND) *
                    </label>
                    <input
                      required
                      type="text"
                      inputMode="numeric"
                      value={bGiaTri}
                      onChange={(e) => setBGiaTri(formatVndInput(e.target.value))}
                      placeholder="VD: 26.303.300"
                      className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] tabular-nums focus:bg-white focus:border-[#2563eb] focus:outline-none"
                    />
                  </div>
                </>
              )}

              {modalMode === 'vntt' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Số hoá đơn *
                      </label>
                      <input
                        required
                        type="text"
                        value={vnHoaDon}
                        onChange={(e) => setVnHoaDon(e.target.value)}
                        placeholder="261206-HT23-..."
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Khách hàng
                      </label>
                      <input
                        type="text"
                        value={vnKhachHang}
                        onChange={(e) => setVnKhachHang(e.target.value)}
                        placeholder="Họ tên khách hàng"
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Mã hàng
                      </label>
                      <input
                        type="text"
                        value={vnMaHang}
                        onChange={(e) => setVnMaHang(e.target.value)}
                        placeholder="VD: VNTT0.5C"
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Phân loại
                      </label>
                      <div className="flex items-center gap-2 h-[40px]">
                        {(['VNTT', 'TTP', 'LN'] as const).map((cat) => {
                          const active = vnCategories.includes(cat);
                          return (
                            <button
                              key={cat}
                              type="button"
                              onClick={() =>
                                setVnCategories((prev) =>
                                  prev.includes(cat)
                                    ? prev.length > 1
                                      ? prev.filter((c) => c !== cat)
                                      : prev
                                    : [...prev, cat]
                                )
                              }
                              className={`px-3 py-1.5 rounded-lg text-[11.5px] md:text-[13.5px] font-bold border cursor-pointer ${
                                active
                                  ? 'bg-[#2563eb] text-white border-[#2563eb]'
                                  : 'bg-[#f8fafc] text-[#475569] border-[#e2e8f0]'
                              }`}
                            >
                              {cat}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Số lượng
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={vnSoLuong}
                        onChange={(e) => setVnSoLuong(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] tabular-nums focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Thành tiền
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={vnThanhTien}
                        onChange={(e) => setVnThanhTien(formatVndInput(e.target.value))}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] tabular-nums focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Nhân viên
                      </label>
                      <select
                        value={lockedStaffName || vnNhanVien}
                        disabled={Boolean(lockedStaffName)}
                        onChange={(e) => setVnNhanVien(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-2.5 text-[12.5px] md:text-[14.5px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      >
                        {entryStaffOptions.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </>
              )}

              {modalMode === 'vong_kieng' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Hoá đơn *
                      </label>
                      <input
                        required
                        type="text"
                        value={vkHoaDon}
                        onChange={(e) => setVkHoaDon(e.target.value)}
                        placeholder="261206-HT23-..."
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Khách hàng *
                      </label>
                      <input
                        required
                        type="text"
                        value={vkKhachHang}
                        onChange={(e) => setVkKhachHang(e.target.value)}
                        placeholder="Họ tên khách hàng"
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                      Sản phẩm
                    </label>
                    <input
                      type="text"
                      value={vkSanPham}
                      onChange={(e) => setVkSanPham(e.target.value)}
                      placeholder="Nhập mã / tên sản phẩm Vòng/Kiềng"
                      className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Giá trị bill (VND) *
                      </label>
                      <input
                        required
                        type="text"
                        inputMode="numeric"
                        value={vkGiaTriBill}
                        onChange={(e) => setVkGiaTriBill(formatVndInput(e.target.value))}
                        placeholder="VD: 18.500.000"
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] tabular-nums focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Nhân viên
                      </label>
                      <select
                        value={lockedStaffName || vkNhanVien}
                        disabled={Boolean(lockedStaffName)}
                        onChange={(e) => setVkNhanVien(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                      >
                        {entryStaffOptions.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="min-h-[40px] rounded-xl border border-[#e2e8f0] bg-white px-4 text-[13px] md:text-[15px] font-semibold text-[#475569] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-5 text-[13px] md:text-[15px] font-semibold text-white cursor-pointer"
                >
                  {editingRecordId ? 'Cập nhật' : 'Lưu bản ghi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isAdmin && (
        <DrivePdfCopyModal
          state={drivePdfModal}
          isSigningIn={isSigningInDrive}
          onClose={() => setDrivePdfModal(null)}
          onSignInGoogle={handleSignInDriveForPdf}
          onConfirmMerge={() => void handleConfirmDrivePdfMerge()}
          onCopyLink={(url, label) => {
            if (drivePdfModal) {
              void handleCopyPlainKpiLink(drivePdfModal.cellKey, url, label || 'file PDF');
            }
          }}
          onRetryInspect={handleRetryDrivePdfInspect}
        />
      )}

      {rawIsAdmin && onSaveKpiChecklist && (
        <KpiTargetConfigModal
          open={kpiTargetModalOpen}
          monthId={kpiMonthId || activeMonthId}
          kpiChecklist={kpiChecklist}
          staffCount={mergedStaffList.length || 5}
          isSaving={isSavingKpiTargets}
          highlightTab={kpiModalHighlightTab}
          onClose={() => setKpiTargetModalOpen(false)}
          onSave={async (nextChecklist) => {
            await onSaveKpiChecklist(nextChecklist);
            setKpiTargetModalOpen(false);
          }}
        />
      )}

      {/* Admin-only confirmation warning modal before clearing all Video TikTok links in BC KPI */}
      {isAdmin && confirmClearTiktokOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0f172a]/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isClearingTiktokLinks) {
              setConfirmClearTiktokOpen(false);
            }
          }}
        >
          <div className="w-full max-w-md rounded-2xl bg-white border border-[#fecaca] shadow-xl overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[#fee2e2] bg-[#fef2f2]">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#fee2e2] border border-[#fecaca] text-[#dc2626] shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-[14.5px] font-extrabold text-[#991b1b]">
                    Xác nhận xóa toàn bộ link Video TikTok?
                  </h3>
                  <p className="text-[11.5px] text-[#b91c1c] mt-0.5">
                    Cảnh báo thao tác hàng loạt · Chỉ dành cho Admin
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isClearingTiktokLinks}
                onClick={() => setConfirmClearTiktokOpen(false)}
                aria-label="Đóng"
                className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-[#991b1b] hover:bg-[#fee2e2] disabled:opacity-50 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-[13px] text-[#334155] leading-relaxed">
              <p>
                Bạn sắp xóa cùng lúc toàn bộ{' '}
                <strong className="text-[#dc2626]">
                  {totalTiktokVideoLinks} link Video TikTok
                </strong>{' '}
                đã nhập của tất cả nhân viên trong{' '}
                <strong className="text-[#0f172a]">{bonusMonthLabel}</strong>.
              </p>
              <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3.5 py-2.5 text-[12px] text-[#475569]">
                Chỉ xóa các <strong>link Video TikTok</strong> (mục 3). Các đường dẫn thư mục Google Drive (Google Map, Livestream, Đơn bán TikTok, Feedback, Check-in) vẫn được <strong>giữ nguyên</strong>.
              </div>
              <p className="font-bold text-[#991b1b]">
                Thao tác này sẽ đồng bộ lên đám mây và không thể hoàn tác. Bạn có chắc chắn muốn xóa không?
              </p>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isClearingTiktokLinks}
                  onClick={() => setConfirmClearTiktokOpen(false)}
                  className="min-h-[38px] rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] disabled:opacity-50 px-4 text-[12.5px] font-semibold text-[#475569] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={isClearingTiktokLinks}
                  onClick={() => void handleConfirmClearAllTiktokLinks()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[#dc2626] hover:bg-[#b91c1c] disabled:opacity-60 px-4 text-[12.5px] font-bold text-white cursor-pointer"
                >
                  {isClearingTiktokLinks ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span>{isClearingTiktokLinks ? 'Đang xóa...' : 'Chắc chắn, xóa toàn bộ'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Mobile Tap-to-View Full Record Detail Popup */}
      {mobileDetailModal && (() => {
        const closeDetail = () => setMobileDetailModal(null);

        const renderInfoRow = (label: string, value: React.ReactNode, accentClass = 'text-[#0f172a]') => (
          <div className="flex items-start justify-between gap-3 py-2 border-b border-[#f1f5f9] last:border-b-0 text-[13px]">
            <span className="text-[#64748b] font-medium shrink-0">{label}</span>
            <span className={`font-bold text-right break-words min-w-0 ${accentClass}`}>
              {value}
            </span>
          </div>
        );

        let modalTitle = 'Chi tiết bản ghi';
        let modalSubtitle = '';
        let modalBody: React.ReactNode = null;
        let modalActions: React.ReactNode = null;

        if (mobileDetailModal.type === 'combo') {
          const { row } = mobileDetailModal;
          const rewardVal = row.thuong > 0 ? row.thuong : row.slCombo * 40000;
          modalTitle = row.hoaDon || 'Hoá đơn Combo';
          modalSubtitle = 'Chi tiết thưởng Combo';
          modalBody = (
            <div>
              {renderInfoRow('Khách hàng', row.khachHang || '—')}
              {renderInfoRow('Nhân viên', row.nhanVien || '—')}
              {renderInfoRow('SL Combo', `${row.slCombo} combo`, 'text-[#15803d] tabular-nums')}
              {renderInfoRow('Thưởng Combo', formatVND(rewardVal), 'text-[#2563eb] tabular-nums')}
              {renderInfoRow('Sản phẩm 10K', row.sp10K || '—')}
              {renderInfoRow('Sản phẩm 14K', row.sp14K || '—')}
              {renderInfoRow('Sản phẩm 18K', row.sp18K || '—')}
              {renderInfoRow('Charm 24K', row.charm24K || '—', row.charm24K ? 'text-[#854d0e]' : 'text-[#94a3b8]')}
            </div>
          );
        } else if (mobileDetailModal.type === 'kpi_tiktok') {
          const { row } = mobileDetailModal;
          const hasUrl = /^https?:\/\//i.test(row.fileDinhKem);
          modalTitle = row.hoaDon || 'Đơn KPI TikTok';
          modalSubtitle = row.cuaHang ? `KPI TikTok · ${row.cuaHang}` : 'Chi tiết đơn KPI TikTok';
          modalBody = (
            <div>
              {renderInfoRow('Khách hàng', row.khachHang || '—')}
              {renderInfoRow('Nhân viên', row.nhanVien || '—')}
              {renderInfoRow('Cửa hàng', row.cuaHang || '—')}
              {renderInfoRow(
                'Thành tiền',
                row.thanhTien > 0 ? formatVND(row.thanhTien) : '—',
                'text-[#2563eb] tabular-nums'
              )}
              {renderInfoRow('Sản phẩm (không tính 24K)', row.sanPham || '—')}
              {row.fileDinhKem &&
                renderInfoRow(
                  'File đính kèm',
                  hasUrl ? (
                    <a
                      href={row.fileDinhKem}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#2563eb] underline"
                    >
                      <span>Mở file Drive</span>
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    </a>
                  ) : (
                    row.fileDinhKem
                  )
                )}
            </div>
          );
        } else if (mobileDetailModal.type === 'vong_kieng') {
          const { row } = mobileDetailModal;
          modalTitle = row.hoaDon || 'Hoá đơn Vòng/Kiềng';
          modalSubtitle = 'Chi tiết doanh số Vòng/Kiềng';
          modalBody = (
            <div>
              {renderInfoRow('Khách hàng', row.khachHang || '—')}
              {renderInfoRow('Nhân viên', row.nhanVien || '—')}
              {renderInfoRow(
                'Giá trị bill',
                row.giaTriBill > 0 ? formatVND(row.giaTriBill) : '0 đ',
                'text-[#16a34a] tabular-nums'
              )}
              {renderInfoRow('Sản phẩm', row.sanPham || '—')}
            </div>
          );
        } else if (mobileDetailModal.type === 'bill') {
          const { row } = mobileDetailModal;
          const isOver25 = row.giaTriBill >= 25_000_000;
          const reward = computeBillReward(row.giaTriBill);
          modalTitle = row.hoaDon || 'Hoá đơn thưởng Bill';
          modalSubtitle = 'Chi tiết thưởng Bill';
          modalBody = (
            <div>
              {renderInfoRow('Nhân viên', row.nhanVien || '—')}
              {renderInfoRow(
                'Phân loại bill',
                isOver25 ? 'Bill từ 25tr' : 'Bill từ 15tr - 25tr',
                isOver25 ? 'text-[#15803d]' : 'text-[#1d4ed8]'
              )}
              {renderInfoRow('Giá trị bill', formatVND(row.giaTriBill), 'text-[#0f172a] tabular-nums')}
              {renderInfoRow('Thưởng Bill', formatVND(reward), 'text-[#2563eb] tabular-nums')}
              {renderInfoRow('Mã hàng', row.maHang || '—')}
            </div>
          );
        } else if (mobileDetailModal.type === 'vntt') {
          const { row } = mobileDetailModal;
          modalTitle = row.hoaDon || 'Hoá đơn VNTT & TTP';
          modalSubtitle = 'Chi tiết hoá đơn VNTT & TTP';
          modalBody = (
            <div>
              {renderInfoRow('Khách hàng', row.khachHang || '—')}
              {renderInfoRow('Nhân viên', row.nhanVien || '—')}
              {renderInfoRow('Phân loại', row.phanLoai.join(' · ') || '—', 'text-[#1d4ed8]')}
              {renderInfoRow('Số lượng', `${row.soLuong}`, 'text-[#0f172a] tabular-nums')}
              {renderInfoRow('Thành tiền', formatVND(row.thanhTien), 'text-[#2563eb] tabular-nums')}
              {renderInfoRow('Mã hàng', row.maHang || '—')}
            </div>
          );
        } else if (mobileDetailModal.type === 'voucher_sn') {
          const { row } = mobileDetailModal;
          modalTitle = row.soHd || 'Phiếu Voucher SN';
          modalSubtitle = 'Chi tiết phiếu Voucher Sinh Nhật';
          modalBody = (
            <div>
              {renderInfoRow('Cửa hàng', row.cuaHang || 'HT23')}
              {renderInfoRow('Ngày', formatDateVN(row.ngay), 'tabular-nums')}
              {renderInfoRow('Tên khách hàng', row.tenKh || '—')}
              {renderInfoRow('Sản phẩm', row.sanPham || '—')}
              {renderInfoRow('Thành tiền', formatVND(row.thanhTien), 'text-[#2563eb] tabular-nums')}
              {renderInfoRow('Nhân viên', row.nhanVien || '—')}
            </div>
          );
          if (!isArchivedMonth) {
            modalActions = isVoucherListEditMode ? (
              <div className="flex items-center gap-2">
                {isAdmin && (
                  <button
                    type="button"
                    disabled={isSavingVoucherList}
                    onClick={() => handleBeginEditVoucherRow(row)}
                    className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8] text-[13px] font-bold cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Sửa phiếu</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isSavingVoucherList}
                  onClick={() => {
                    handleDeleteVoucher(row);
                    closeDetail();
                  }}
                  className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#fecaca] bg-[#fef2f2] text-[#dc2626] text-[13px] font-bold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa phiếu</span>
                </button>
              </div>
            ) : (
              <p className="text-[11.5px] text-[#64748b] text-center">
                Bấm nút <strong className="text-[#d97706]">Sửa</strong> ở đầu danh sách để mở khóa sửa / xóa phiếu.
              </p>
            );
          }
        } else if (mobileDetailModal.type === 'thu_cu_moi') {
          const { row } = mobileDetailModal;
          modalTitle = row.hoaDonDoi || 'Phiếu Thu cũ mới';
          modalSubtitle = 'Chi tiết phiếu Thu Cũ Đổi Mới';
          modalBody = (
            <div>
              {renderInfoRow('Cửa hàng', row.cuaHang || 'HT23')}
              {renderInfoRow('Khách hàng', row.khachHang || '—')}
              {renderInfoRow('Sản phẩm mới', row.sanPhamMoi || '—')}
              {renderInfoRow('Thành tiền', formatVND(row.thanhTien), 'text-[#2563eb] tabular-nums')}
              {renderInfoRow('Nhân viên', row.nhanVien || '—')}
            </div>
          );
          if (!isArchivedMonth) {
            modalActions = isThuCuListEditMode ? (
              <div className="flex items-center gap-2">
                {isAdmin && (
                  <button
                    type="button"
                    disabled={isSavingThuCuList}
                    onClick={() => handleBeginEditThuCuRow(row)}
                    className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8] text-[13px] font-bold cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Sửa phiếu</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isSavingThuCuList}
                  onClick={() => {
                    handleDeleteThuCu(row);
                    closeDetail();
                  }}
                  className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#fecaca] bg-[#fef2f2] text-[#dc2626] text-[13px] font-bold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa phiếu</span>
                </button>
              </div>
            ) : (
              <p className="text-[11.5px] text-[#64748b] text-center">
                Bấm nút <strong className="text-[#d97706]">Sửa</strong> ở đầu danh sách để mở khóa sửa / xóa phiếu.
              </p>
            );
          }
        } else if (mobileDetailModal.type === 'kpi_row') {
          const item = bonusData.kpiRows[mobileDetailModal.rowIdx];
          if (!item) return null;
          const rowIdx = mobileDetailModal.rowIdx;
          const isPdfRow = isKpiPdfMergeRow(item.stt);
          modalTitle = `${item.stt ? `${item.stt}. ` : ''}${item.label}`;
          modalSubtitle = isAdmin && isPdfRow ? 'Mở Drive hoặc gom ảnh thành PDF' : 'Chi tiết link theo nhân viên';

          if (item.type === 'single_link') {
            const url = item.links[0] || 'https://drive.google.com';
            const hasValidUrl = Boolean(item.links[0] && item.links[0] !== 'https://drive.google.com');
            const textLabel = item.values[0] || 'LIVESTREAM';
            const cellKey = `kpi-${rowIdx}-0`;
            const isCopied = copiedKpiCellKey === cellKey;
            modalBody = (
              <div className="flex items-center gap-2 py-1">
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 min-h-[44px] rounded-xl border border-[#d6e2f5] bg-[#eef3fc] px-3 text-[#2563eb] font-bold text-[13px] inline-flex items-center justify-center gap-1.5"
                >
                  <span>{textLabel}</span>
                  <ExternalLink className="w-4 h-4" />
                </a>
                {isAdmin && (
                  <button
                    type="button"
                    disabled={!hasValidUrl}
                    onClick={() =>
                      handleCopyKpiCellAction({
                        cellKey,
                        rowStt: item.stt,
                        rowLabel: item.label,
                        cellLabel: textLabel,
                        url,
                      })
                    }
                    className={`min-h-[44px] px-3.5 rounded-xl border inline-flex items-center justify-center gap-1.5 text-[12.5px] font-bold disabled:opacity-40 cursor-pointer ${
                      isCopied
                        ? 'border-[#86efac] bg-[#dcfce7] text-[#15803d]'
                        : isPdfRow
                        ? 'border-[#ddd6fe] bg-[#f5f3ff] text-[#6d28d9]'
                        : 'border-[#d6e2f5] bg-white text-[#2563eb]'
                    }`}
                  >
                    {isCopied ? (
                      <>
                        <Check className="w-4 h-4" />
                        <span>Đã chép</span>
                      </>
                    ) : isPdfRow ? (
                      <>
                        <FileText className="w-4 h-4" />
                        <span>Tạo PDF</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        <span>Chép</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            );
          } else if (item.type === 'drive_per_staff') {
            modalBody = (
              <div className="space-y-2 py-1">
                {kpiStaffNames.map((shortName, sIdx) => {
                  const url = item.links[sIdx] || 'https://drive.google.com';
                  const hasValidUrl = Boolean(
                    item.links[sIdx] && item.links[sIdx] !== 'https://drive.google.com'
                  );
                  const label = item.values[sIdx] || `${shortName}-Drive`;
                  const cellKey = `kpi-${rowIdx}-${sIdx}`;
                  const isCopied = copiedKpiCellKey === cellKey;
                  return (
                    <div key={shortName} className="flex items-center gap-2">
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 min-w-0 min-h-[42px] rounded-xl border border-[#d6e2f5] bg-[#eef3fc] px-3 text-[#2563eb] font-bold text-[12.5px] inline-flex items-center justify-between gap-2"
                      >
                        <span className="truncate">{label}</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      </a>
                      {isAdmin && (
                        <button
                          type="button"
                          disabled={!hasValidUrl}
                          onClick={() =>
                            handleCopyKpiCellAction({
                              cellKey,
                              rowStt: item.stt,
                              rowLabel: item.label,
                              cellLabel: label,
                              url,
                            })
                          }
                          className={`min-h-[42px] px-3 shrink-0 rounded-xl border inline-flex items-center justify-center gap-1 text-[12px] font-bold disabled:opacity-40 cursor-pointer ${
                            isCopied
                              ? 'border-[#86efac] bg-[#dcfce7] text-[#15803d]'
                              : isPdfRow
                              ? 'border-[#ddd6fe] bg-[#f5f3ff] text-[#6d28d9]'
                              : 'border-[#d6e2f5] bg-white text-[#2563eb]'
                          }`}
                        >
                          {isCopied ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : isPdfRow ? (
                            <>
                              <FileText className="w-3.5 h-3.5" />
                              <span>PDF</span>
                            </>
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          } else {
            modalBody = (
              <div className="space-y-2 py-1">
                {kpiStaffNames.map((shortName, sIdx) => {
                  const val = (item.values[sIdx] || '').trim();
                  const isHttpUrl = /^https?:\/\/\S+$/i.test(val);
                  const cellKey = `kpi-${rowIdx}-${sIdx}`;
                  const isCopied = copiedKpiCellKey === cellKey;
                  return (
                    <div key={shortName} className="flex items-center gap-2">
                      {isHttpUrl ? (
                        <a
                          href={val}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 min-w-0 min-h-[42px] rounded-xl border border-[#d6e2f5] bg-[#eef3fc] px-3 text-[12.5px] font-bold text-[#2563eb] inline-flex items-center justify-between gap-2"
                        >
                          <span className="truncate">{shortName} · Mở video</span>
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                        </a>
                      ) : (
                        <div className="flex-1 min-w-0 min-h-[42px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[12.5px] flex items-center justify-between gap-2">
                          <span className="font-bold text-[#0f172a] shrink-0">{shortName}</span>
                          <span className="text-[#64748b] truncate">{val || 'Chưa nộp'}</span>
                        </div>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          disabled={!val}
                          onClick={() =>
                            void handleCopyPlainKpiLink(
                              cellKey,
                              val,
                              `${item.label} (${shortName})`
                            )
                          }
                          aria-label={`Sao chép ${item.label} ${shortName}`}
                          className={`w-[42px] h-[42px] shrink-0 rounded-xl border inline-flex items-center justify-center disabled:opacity-35 cursor-pointer ${
                            isCopied
                              ? 'border-[#86efac] bg-[#dcfce7] text-[#15803d]'
                              : 'border-[#e2e8f0] bg-white text-[#475569]'
                          }`}
                        >
                          {isCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          }
        }

        return (
          <div
            className="fixed inset-0 z-50 bg-[#0f172a]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeDetail();
            }}
          >
            <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white border-t sm:border border-[#e2e8f0] shadow-2xl max-h-[85dvh] flex flex-col overflow-hidden">
              <div className="w-10 h-1 rounded-full bg-[#cbd5e1] mx-auto mt-2.5 sm:hidden shrink-0" />

              <div className="flex items-start justify-between gap-3 px-4 pt-3 pb-3 border-b border-[#eef2f6] shrink-0">
                <div className="min-w-0">
                  <h3 className="text-[15px] font-extrabold text-[#0f172a] leading-snug break-words">
                    {modalTitle}
                  </h3>
                  {modalSubtitle && (
                    <p className="text-[11.5px] font-medium text-[#64748b] mt-0.5">
                      {modalSubtitle}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={closeDetail}
                  aria-label="Đóng chi tiết"
                  className="w-9 h-9 rounded-xl bg-[#f1f5f9] hover:bg-[#e2e8f0] text-[#475569] inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="px-4 py-2 overflow-y-auto flex-1">{modalBody}</div>

              <div className="px-4 py-3 border-t border-[#eef2f6] bg-[#f8fafc] space-y-2 shrink-0">
                {modalActions}
                <button
                  type="button"
                  onClick={closeDetail}
                  className="w-full min-h-[42px] rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[13px] font-bold cursor-pointer"
                >
                  Đóng
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
