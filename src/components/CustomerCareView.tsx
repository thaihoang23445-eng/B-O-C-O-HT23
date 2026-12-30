import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Copy,
  Download,
  FileSpreadsheet,
  FolderPlus,
  Gift,
  Loader2,
  MapPin,
  MessageSquare,
  Paperclip,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  buildBirthdayMessage,
  buildCustomCareMessage,
  displayDateToInput,
  formatCurrencyVND,
  getTodayVNCalendarInfo,
  inferPronoun,
  normalizeDateToDisplay,
  parseBirthdayDay,
  type BirthdayCustomer,
  type CustomCustomerCareSectionMeta,
  type CustomerCareTab,
  type CustomerTier,
} from '../data/customerCareData';
import {
  createCustomCareSection,
  deleteCustomCareSection,
  exportCustomCareSectionToExcel,
  fetchCustomCareSectionCustomers,
  fetchCustomCareSectionsFromCloud,
  mergeImportedBirthdayCustomers,
  parseBirthdayCustomersFromFile,
  parseCustomCareCustomersFromFile,
  readCachedCustomCareSectionCustomers,
  readCachedCustomCareSections,
  saveCustomCareSectionCustomers,
  subscribeCustomCareSections,
  updateCustomCareSectionMeta,
  writeCachedCustomCareSectionCustomers,
  type ParsedCustomerImportResult,
} from '../services/customerCareApi';
import { getTodayVN } from '../services/sheetsApi';
import { PWAInstallButton } from './PWAInstallButton';
import { CustomCareSectionModal } from './CustomCareSectionModal';

interface CustomerCareViewProps {
  customers: BirthdayCustomer[];
  isSyncing: boolean;
  isAdmin: boolean;
  canImportExcel?: boolean;
  onCommitCustomers: (
    nextCustomers: BirthdayCustomer[],
    successMessage?: string
  ) => Promise<boolean>;
  onRefresh: () => void;
  onBackHome: () => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  notificationBell?: React.ReactNode;
  embeddedInShell?: boolean;
}

type TierFilter = 'all' | 'KH Thân thiết' | 'Thẻ Gold' | 'Thẻ Platinum';

const TIER_FILTERS: Array<{
  id: TierFilter;
  label: string;
  dotColor?: string;
}> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'KH Thân thiết', label: 'KH Thân thiết', dotColor: '#16803d' },
  { id: 'Thẻ Gold', label: 'Thẻ Gold', dotColor: '#d97706' },
  { id: 'Thẻ Platinum', label: 'Thẻ Platinum', dotColor: '#7c3aed' },
];

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

// December 2026 starts on Tuesday (T3) => 1 leading empty cell under T2, 31 days total
const DEC_2026_LEADING_BLANKS = 1;
const DEC_2026_DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

function getTierBadgeStyle(cap: CustomerTier): {
  pill: string;
  dot: string;
  chip: string;
} {
  switch (cap) {
    case 'KH Thân thiết':
      return {
        pill: 'bg-[#e8f5ee] text-[#156d3e] border border-[#cde6d7]',
        dot: 'bg-[#16803d]',
        chip: 'bg-[#e6f3ec] text-[#1f5136]',
      };
    case 'Thẻ Gold':
      return {
        pill: 'bg-[#fef3c7] text-[#a16207] border border-[#fde68a]',
        dot: 'bg-[#d97706]',
        chip: 'bg-[#fcf0c8] text-[#7c4d0f]',
      };
    case 'Thẻ Platinum':
      return {
        pill: 'bg-[#f3e8ff] text-[#6b21a8] border border-[#e9d5ff]',
        dot: 'bg-[#7c3aed]',
        chip: 'bg-[#f1e5fd] text-[#5e238f]',
      };
    default:
      return {
        pill: '',
        dot: 'bg-[#94a3b8]',
        chip: 'bg-[#f2ede6] text-[#453d36]',
      };
  }
}

interface CustomerFormState {
  maKh: string;
  tenKh: string;
  sdt: string;
  ngaySinhInput: string; // YYYY-MM-DD
  diaChi: string;
  dsTichLuy: string;
  cap: CustomerTier;
  ghiChu: string;
  thongTinThem: string;
}

const EMPTY_FORM: CustomerFormState = {
  maKh: '',
  tenKh: '',
  sdt: '',
  ngaySinhInput: '1995-12-07',
  diaChi: 'Thành phố Nha Trang, Khánh Hòa',
  dsTichLuy: '',
  cap: 'KH Thân thiết',
  ghiChu: '',
  thongTinThem: '',
};

function normalizeSearchText(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
}

const CARED_TODAY_DATES_STORAGE_KEY = 'ht23_customer_care_cared_dates_v1';

function loadCaredTodayMap(todayIso: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(CARED_TODAY_DATES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    if (!parsed || typeof parsed !== 'object') return {};
    const pruned: Record<string, string> = {};
    let hadStale = false;
    for (const [id, dateStr] of Object.entries(parsed)) {
      if (dateStr === todayIso) {
        pruned[id] = dateStr;
      } else {
        hadStale = true;
      }
    }
    if (hadStale) {
      localStorage.setItem(CARED_TODAY_DATES_STORAGE_KEY, JSON.stringify(pruned));
    }
    return pruned;
  } catch {
    return {};
  }
}

function saveCaredTodayMap(map: Record<string, string>) {
  try {
    localStorage.setItem(CARED_TODAY_DATES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export const CustomerCareView: React.FC<CustomerCareViewProps> = ({
  customers,
  isSyncing,
  isAdmin,
  canImportExcel = false,
  onCommitCustomers,
  onRefresh,
  onBackHome,
  onNotify,
  notificationBell,
  embeddedInShell = false,
}) => {
  const todayInfo = useMemo(() => getTodayVNCalendarInfo(), []);
  const todayIso = useMemo(() => getTodayVN(), []);
  const canManageSections = isAdmin || canImportExcel;

  // Custom Customer Care Sections (in addition to default "Chăm sóc sinh nhật")
  const [customSections, setCustomSections] = useState<CustomCustomerCareSectionMeta[]>(() =>
    readCachedCustomCareSections()
  );
  const [activeSectionId, setActiveSectionId] = useState<string>('birthday');
  const [customCustomersBySection, setCustomCustomersBySection] = useState<
    Record<string, BirthdayCustomer[]>
  >({});
  const [loadingCustomSectionId, setLoadingCustomSectionId] = useState<string | null>(null);
  const loadedSectionRevisionsRef = useRef<Record<string, number>>({});

  // Section create/edit/delete modals
  const [sectionModalState, setSectionModalState] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
    target: CustomCustomerCareSectionMeta | null;
  }>({ open: false, mode: 'create', target: null });
  const [sectionMutationBusy, setSectionMutationBusy] = useState(false);
  const [deleteSectionTarget, setDeleteSectionTarget] =
    useState<CustomCustomerCareSectionMeta | null>(null);

  const [activeTab, setActiveTab] = useState<CustomerCareTab>('today');
  const [searchQuery, setSearchQuery] = useState('');
  const [tierFilter, setTierFilter] = useState<TierFilter>('all');
  const [isSaving, setIsSaving] = useState(false);
  const [caredTodayMap, setCaredTodayMap] = useState<Record<string, string>>(() =>
    loadCaredTodayMap(getTodayVN())
  );

  // Tab 1 message selection
  const [selectedMessageCustomerId, setSelectedMessageCustomerId] = useState<string | null>(null);
  const [pronounOverride, setPronounOverride] = useState<'chị' | 'anh' | null>(null);
  const [copiedMessage, setCopiedMessage] = useState(false);
  const [copiedPhoneKey, setCopiedPhoneKey] = useState<string | null>(null);
  const messageTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Tab 2 calendar selected day & customer detail popup
  const [selectedCalendarDay, setSelectedCalendarDay] = useState<number>(todayInfo.day);
  const [previewCustomerModal, setPreviewCustomerModal] = useState<BirthdayCustomer | null>(null);
  const [modalPronounOverride, setModalPronounOverride] = useState<'chị' | 'anh' | null>(null);
  const [mobileTemplateExpanded, setMobileTemplateExpanded] = useState(false);

  // Subscribe to custom sections manifest from Firestore
  useEffect(() => {
    const unsub = subscribeCustomCareSections(
      (sections) => {
        setCustomSections(sections);
      },
      () => {
        // fallback to cached sections silently
      }
    );
    return () => unsub();
  }, []);

  const activeCustomSection = useMemo(
    () =>
      activeSectionId === 'birthday'
        ? null
        : customSections.find((s) => s.sectionId === activeSectionId) || null,
    [activeSectionId, customSections]
  );

  // Fall back to 'birthday' if active custom section was deleted remotely
  useEffect(() => {
    if (activeSectionId !== 'birthday' && !activeCustomSection) {
      setActiveSectionId('birthday');
      setSelectedMessageCustomerId(null);
      setPreviewCustomerModal(null);
    }
  }, [activeSectionId, activeCustomSection]);

  // Load customers for active custom section whenever section or revision changes
  useEffect(() => {
    if (!activeCustomSection) return;
    const secId = activeCustomSection.sectionId;
    const cached = readCachedCustomCareSectionCustomers(secId);
    setCustomCustomersBySection((prev) =>
      prev[secId] !== undefined ? prev : { ...prev, [secId]: cached }
    );

    if (loadedSectionRevisionsRef.current[secId] === activeCustomSection.revision) {
      return;
    }

    let cancelled = false;
    setLoadingCustomSectionId(secId);
    void fetchCustomCareSectionCustomers(secId, activeCustomSection.chunkCount)
      .then((items) => {
        if (cancelled) return;
        loadedSectionRevisionsRef.current[secId] = activeCustomSection.revision;
        setCustomCustomersBySection((prev) => ({ ...prev, [secId]: items }));
      })
      .catch(() => {
        // keep cached items if offline
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingCustomSectionId((prev) => (prev === secId ? null : prev));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeCustomSection]);

  const isCustomSection = Boolean(activeCustomSection);
  const activeCustomers: BirthdayCustomer[] = useMemo(() => {
    if (activeCustomSection) {
      return customCustomersBySection[activeCustomSection.sectionId] || [];
    }
    return customers;
  }, [activeCustomSection, customCustomersBySection, customers]);

  const effectiveIsSyncing = isCustomSection
    ? loadingCustomSectionId === activeCustomSection?.sectionId
    : isSyncing;

  const handleSelectSection = (nextSectionId: string) => {
    if (nextSectionId === activeSectionId) return;
    setActiveSectionId(nextSectionId);
    setActiveTab('today');
    setSearchQuery('');
    setTierFilter('all');
    setSelectedMessageCustomerId(null);
    setPronounOverride(null);
    setPreviewCustomerModal(null);
  };

  const commitActiveCustomers = async (
    nextList: BirthdayCustomer[],
    successMessage?: string,
    extraMeta?: { sourceFileName?: string }
  ): Promise<boolean> => {
    if (!activeCustomSection) {
      return await onCommitCustomers(nextList, successMessage);
    }

    const secId = activeCustomSection.sectionId;
    setCustomCustomersBySection((prev) => ({ ...prev, [secId]: nextList }));
    writeCachedCustomCareSectionCustomers(secId, nextList);
    setCustomSections((prev) =>
      prev.map((s) =>
        s.sectionId === secId
          ? {
              ...s,
              totalCount: nextList.length,
              sourceFileName:
                extraMeta?.sourceFileName !== undefined
                  ? extraMeta.sourceFileName
                  : s.sourceFileName,
            }
          : s
      )
    );

    const res = await saveCustomCareSectionCustomers(secId, nextList, extraMeta);
    if (res.synced) {
      loadedSectionRevisionsRef.current[secId] = activeCustomSection.revision + 1;
      if (successMessage) onNotify('success', successMessage);
      return true;
    }
    onNotify(
      'error',
      res.errorMessage || 'Không thể đồng bộ dữ liệu mục chăm sóc lên đám mây.'
    );
    return false;
  };

  const handleRefreshActive = () => {
    if (!activeCustomSection) {
      onRefresh();
      return;
    }
    const secId = activeCustomSection.sectionId;
    setLoadingCustomSectionId(secId);
    void fetchCustomCareSectionsFromCloud()
      .then(async (sections) => {
        setCustomSections(sections);
        const target = sections.find((s) => s.sectionId === secId);
        if (target) {
          const items = await fetchCustomCareSectionCustomers(secId, target.chunkCount);
          loadedSectionRevisionsRef.current[secId] = target.revision;
          setCustomCustomersBySection((prev) => ({ ...prev, [secId]: items }));
        }
        onNotify('success', `Đã tải lại dữ liệu mục "${activeCustomSection.name}".`);
      })
      .catch(() => {
        onNotify('error', 'Không thể tải lại dữ liệu từ đám mây.');
      })
      .finally(() => {
        setLoadingCustomSectionId((prev) => (prev === secId ? null : prev));
      });
  };

  const handleCreateCustomSectionSubmit = async (payload: {
    name: string;
    messageTemplate: string;
    sourceFileName: string;
    initialCustomers: BirthdayCustomer[];
  }) => {
    setSectionMutationBusy(true);
    try {
      const res = await createCustomCareSection(payload);
      if (!res.synced || !res.section) {
        onNotify('error', res.errorMessage || 'Không thể tạo mục chăm sóc mới.');
        return;
      }
      const created = res.section;
      loadedSectionRevisionsRef.current[created.sectionId] = created.revision;
      setCustomSections((prev) =>
        prev.some((s) => s.sectionId === created.sectionId) ? prev : [...prev, created]
      );
      setCustomCustomersBySection((prev) => ({
        ...prev,
        [created.sectionId]: payload.initialCustomers,
      }));
      setSectionModalState({ open: false, mode: 'create', target: null });
      handleSelectSection(created.sectionId);
      onNotify(
        'success',
        payload.initialCustomers.length > 0
          ? `Đã tạo mục "${created.name}" với ${payload.initialCustomers.length} khách hàng.`
          : `Đã tạo mục "${created.name}". Bạn có thể bấm Đính kèm để nạp file Excel.`
      );
    } finally {
      setSectionMutationBusy(false);
    }
  };

  const handleEditCustomSectionSubmit = async (payload: {
    sectionId: string;
    name: string;
    messageTemplate: string;
  }) => {
    setSectionMutationBusy(true);
    try {
      const res = await updateCustomCareSectionMeta(payload.sectionId, {
        name: payload.name,
        messageTemplate: payload.messageTemplate,
      });
      if (!res.synced || !res.section) {
        onNotify('error', res.errorMessage || 'Không thể cập nhật mục chăm sóc.');
        return;
      }
      const updated = res.section;
      setCustomSections((prev) =>
        prev.map((s) => (s.sectionId === updated.sectionId ? updated : s))
      );
      setSectionModalState({ open: false, mode: 'edit', target: null });
      onNotify('success', `Đã cập nhật mục "${updated.name}".`);
    } finally {
      setSectionMutationBusy(false);
    }
  };

  const handleConfirmDeleteSection = async () => {
    if (!deleteSectionTarget || sectionMutationBusy) return;
    const target = deleteSectionTarget;
    setSectionMutationBusy(true);
    try {
      const res = await deleteCustomCareSection(target.sectionId);
      if (!res.synced) {
        onNotify('error', res.errorMessage || 'Không thể xóa mục chăm sóc.');
        return;
      }
      setCustomSections((prev) => prev.filter((s) => s.sectionId !== target.sectionId));
      setCustomCustomersBySection((prev) => {
        const next = { ...prev };
        delete next[target.sectionId];
        return next;
      });
      if (activeSectionId === target.sectionId) {
        handleSelectSection('birthday');
      }
      setDeleteSectionTarget(null);
      onNotify('success', `Đã xóa mục "${target.name}".`);
    } finally {
      setSectionMutationBusy(false);
    }
  };

  const openCustomerDetail = (customer: BirthdayCustomer) => {
    setPreviewCustomerModal(customer);
    setModalPronounOverride(null);
  };

  // Add / Edit & Delete modals
  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<BirthdayCustomer | null>(null);
  const [formState, setFormState] = useState<CustomerFormState>(EMPTY_FORM);
  const [deleteTarget, setDeleteTarget] = useState<BirthdayCustomer | null>(null);

  // Attachment / Excel Upload modal (uploading a new file always deletes and replaces old data)
  const importFileInputRef = useRef<HTMLInputElement | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importParsing, setImportParsing] = useState(false);
  const [importResult, setImportResult] = useState<ParsedCustomerImportResult | null>(null);
  const [importUploading, setImportUploading] = useState(false);

  // Filtered customers across search + tier (diacritic-insensitive)
  const filteredCustomers = useMemo(() => {
    const q = normalizeSearchText(searchQuery.trim());
    return activeCustomers.filter((c) => {
      if (tierFilter !== 'all' && c.cap !== tierFilter) return false;
      if (!q) return true;
      return (
        normalizeSearchText(c.tenKh).includes(q) ||
        normalizeSearchText(c.sdt).includes(q) ||
        normalizeSearchText(c.maKh).includes(q) ||
        normalizeSearchText(c.diaChi).includes(q) ||
        normalizeSearchText(c.ghiChu || '').includes(q) ||
        normalizeSearchText(c.thongTinThem || '').includes(q)
      );
    });
  }, [activeCustomers, searchQuery, tierFilter]);

  // All today customers (unfiltered count for tab badge) & filtered today customers (Birthday mode)
  const todayAllCustomers = useMemo(
    () =>
      isCustomSection
        ? activeCustomers.filter((c) => !c.daChamSoc)
        : activeCustomers.filter((c) => parseBirthdayDay(c.ngaySinh) === todayInfo.day),
    [activeCustomers, isCustomSection, todayInfo.day]
  );

  const customCaredAllCount = useMemo(
    () => activeCustomers.filter((c) => c.daChamSoc).length,
    [activeCustomers]
  );

  const todayFilteredCustomers = useMemo(
    () =>
      isCustomSection
        ? filteredCustomers
        : filteredCustomers.filter((c) => parseBirthdayDay(c.ngaySinh) === todayInfo.day),
    [filteredCustomers, isCustomSection, todayInfo.day]
  );

  // Pending customers (disappear immediately from pending box when marked "Đã chăm sóc")
  const todayPendingCustomers = useMemo(
    () => todayFilteredCustomers.filter((c) => !c.daChamSoc),
    [todayFilteredCustomers]
  );

  // Cared customers (Birthday: cared today; Custom section: all cared in this section)
  const todayCaredCustomers = useMemo(
    () =>
      isCustomSection
        ? filteredCustomers.filter((c) => c.daChamSoc)
        : filteredCustomers.filter(
            (c) =>
              c.daChamSoc &&
              (caredTodayMap[c.id] === todayIso ||
                parseBirthdayDay(c.ngaySinh) === todayInfo.day)
          ),
    [filteredCustomers, isCustomSection, caredTodayMap, todayIso, todayInfo.day]
  );

  // Map day 1..31 -> filtered customers for calendar (Birthday mode)
  const customersByDay = useMemo(() => {
    const map: Record<number, BirthdayCustomer[]> = {};
    for (let d = 1; d <= 31; d++) map[d] = [];
    for (const c of filteredCustomers) {
      const day = parseBirthdayDay(c.ngaySinh);
      if (day && map[day]) {
        map[day].push(c);
      }
    }
    return map;
  }, [filteredCustomers]);

  const selectedDayCustomers = customersByDay[selectedCalendarDay] || [];

  const selectedMessageCustomer = useMemo(
    () => activeCustomers.find((c) => c.id === selectedMessageCustomerId) || null,
    [activeCustomers, selectedMessageCustomerId]
  );

  const activePronoun: 'chị' | 'anh' = useMemo(() => {
    if (pronounOverride) return pronounOverride;
    return selectedMessageCustomer ? inferPronoun(selectedMessageCustomer.tenKh) : 'chị';
  }, [pronounOverride, selectedMessageCustomer]);

  const activeMessageText = useMemo(
    () =>
      activeCustomSection
        ? buildCustomCareMessage(
            activeCustomSection.messageTemplate,
            selectedMessageCustomer,
            activePronoun
          )
        : buildBirthdayMessage(selectedMessageCustomer, activePronoun),
    [activeCustomSection, selectedMessageCustomer, activePronoun]
  );

  const handleToggleCared = async (customer: BirthdayCustomer) => {
    const nextVal = !customer.daChamSoc;
    const nextList = activeCustomers.map((c) =>
      c.id === customer.id ? { ...c, daChamSoc: nextVal } : c
    );

    if (!isCustomSection) {
      setCaredTodayMap((prev) => {
        const next = { ...prev };
        if (nextVal) {
          next[customer.id] = todayIso;
        } else {
          delete next[customer.id];
        }
        saveCaredTodayMap(next);
        return next;
      });
    }
    if (previewCustomerModal?.id === customer.id) {
      setPreviewCustomerModal((prev) =>
        prev ? { ...prev, daChamSoc: nextVal } : null
      );
    }

    await commitActiveCustomers(
      nextList,
      nextVal
        ? isCustomSection
          ? `Đã đánh dấu hoàn thành chăm sóc ${customer.tenKh}.`
          : `Đã chăm sóc ${customer.tenKh} — chuyển sang mục Đã chăm sóc hôm nay.`
        : `Đã hoàn tác trạng thái chăm sóc cho ${customer.tenKh}.`
    );
  };

  const handleUpdateCustomFields = async (
    customer: BirthdayCustomer,
    patch: Partial<Pick<BirthdayCustomer, 'ghiChu'>>
  ) => {
    if (!isCustomSection) return;
    const updatedItem: BirthdayCustomer = {
      ...customer,
      ...patch,
    };
    const nextList = activeCustomers.map((c) =>
      c.id === customer.id ? updatedItem : c
    );

    if (previewCustomerModal?.id === customer.id) {
      setPreviewCustomerModal(updatedItem);
    }

    await commitActiveCustomers(nextList);
  };

  const handleSelectMessageForCustomer = (customer: BirthdayCustomer) => {
    setSelectedMessageCustomerId(customer.id);
    setPronounOverride(null);
    setCopiedMessage(false);
    // On mobile, scroll gently to the message box
    if (window.innerWidth < 1280 && messageTextareaRef.current) {
      messageTextareaRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const handleCopyMessage = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMessage(true);
      onNotify('success', 'Đã sao chép mẫu tin nhắn chăm sóc.');
      window.setTimeout(() => setCopiedMessage(false), 2000);
    } catch {
      if (messageTextareaRef.current) {
        messageTextareaRef.current.focus();
        messageTextareaRef.current.select();
      }
      onNotify('success', 'Đã bôi đen nội dung tin nhắn để sao chép.');
    }
  };

  const handleCopyPhone = async (
    phone: string,
    key: string,
    e?: React.MouseEvent
  ) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    const cleanPhone = (phone || '').trim();
    if (!cleanPhone) return;

    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(cleanPhone);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const temp = document.createElement('textarea');
        temp.value = cleanPhone;
        temp.setAttribute('readonly', '');
        temp.style.position = 'fixed';
        temp.style.opacity = '0';
        document.body.appendChild(temp);
        temp.focus();
        temp.select();
        copied = document.execCommand('copy');
        document.body.removeChild(temp);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedPhoneKey(key);
      onNotify('success', `Đã copy số điện thoại ${cleanPhone}.`);
      window.setTimeout(() => {
        setCopiedPhoneKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } else {
      onNotify('error', 'Không thể tự động copy số điện thoại trên trình duyệt này.');
    }
  };

  const renderCopyPhoneBtn = (
    phone: string,
    key: string,
    compact = false
  ) => {
    const clean = (phone || '').trim();
    if (!clean) return null;
    const isCopied = copiedPhoneKey === key;
    return (
      <button
        type="button"
        onClick={(e) => handleCopyPhone(clean, key, e)}
        title={`Copy số ${clean}`}
        aria-label={`Copy số điện thoại ${clean}`}
        className={`inline-flex items-center gap-1 rounded-md border font-semibold transition-all active:scale-[0.97] cursor-pointer shrink-0 ${
          compact ? 'px-1.5 py-0.5 text-[10.5px]' : 'px-2 py-0.5 text-[11px]'
        } ${
          isCopied
            ? 'bg-[#dcfce7] border-[#86efac] text-[#15803d]'
            : 'bg-[#f8fafc] hover:bg-[#eadfcf] border-[#e3d7c8] text-[#2563eb]'
        }`}
      >
        {isCopied ? (
          <>
            <Check className="w-3 h-3 shrink-0" />
            <span>Đã copy</span>
          </>
        ) : (
          <>
            <Copy className="w-3 h-3 shrink-0" />
            <span>Copy số</span>
          </>
        )}
      </button>
    );
  };

  const openAddModal = () => {
    setEditingCustomer(null);
    const defaultDay =
      activeTab === 'calendar' ? selectedCalendarDay : todayInfo.day;
    setFormState({
      ...EMPTY_FORM,
      maKh: `KH${Math.floor(1380000 + Math.random() * 90000)}`,
      ngaySinhInput: isCustomSection
        ? todayIso
        : `1995-12-${String(defaultDay).padStart(2, '0')}`,
    });
    setFormModalOpen(true);
  };

  const openEditModal = (customer: BirthdayCustomer) => {
    setEditingCustomer(customer);
    setFormState({
      maKh: customer.maKh,
      tenKh: customer.tenKh,
      sdt: customer.sdt,
      ngaySinhInput: displayDateToInput(customer.ngaySinh) || (isCustomSection ? '' : '1995-12-07'),
      diaChi: customer.diaChi,
      dsTichLuy: customer.dsTichLuy > 0 ? String(customer.dsTichLuy) : '',
      cap: customer.cap,
      ghiChu: customer.ghiChu || '',
      thongTinThem: customer.thongTinThem || '',
    });
    setFormModalOpen(true);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    const tenKh = formState.tenKh.trim().toUpperCase();
    const sdt = formState.sdt.trim();
    if (!tenKh) {
      onNotify('error', 'Vui lòng nhập tên khách hàng.');
      return;
    }
    if (!sdt) {
      onNotify('error', 'Vui lòng nhập số điện thoại khách hàng.');
      return;
    }
    const maKh =
      formState.maKh.trim().toUpperCase() ||
      `KH${Math.floor(1380000 + Math.random() * 90000)}`;
    const ngaySinh = formState.ngaySinhInput
      ? normalizeDateToDisplay(formState.ngaySinhInput)
      : isCustomSection
      ? ''
      : todayInfo.formatted;
    const rawNumber = Number(formState.dsTichLuy.replace(/[^\d]/g, ''));
    const dsTichLuy = Number.isFinite(rawNumber) ? rawNumber : 0;

    setIsSaving(true);
    try {
      if (editingCustomer) {
        const updatedRecord: BirthdayCustomer = {
          ...editingCustomer,
          maKh,
          tenKh,
          sdt,
          ngaySinh,
          diaChi: formState.diaChi.trim(),
          dsTichLuy,
          cap: formState.cap,
          ghiChu: formState.ghiChu.trim(),
          ...(isCustomSection
            ? {
                thongTinThem: formState.thongTinThem.trim(),
              }
            : {}),
        };
        const nextList = activeCustomers.map((c) =>
          c.id === editingCustomer.id ? updatedRecord : c
        );
        await commitActiveCustomers(nextList, `Đã cập nhật khách hàng ${tenKh}.`);
        setFormModalOpen(false);
        setEditingCustomer(null);
      } else {
        const newRecord: BirthdayCustomer = {
          id: `${maKh}-${Date.now()}`,
          maKh,
          tenKh,
          sdt,
          ngaySinh,
          diaChi: formState.diaChi.trim() || 'Thành phố Nha Trang, Khánh Hòa',
          dsTichLuy,
          cap: formState.cap,
          daChamSoc: false,
          ghiChu: formState.ghiChu.trim(),
          ...(isCustomSection
            ? {
                thongTinThem: formState.thongTinThem.trim(),
              }
            : {}),
        };
        const nextList = [newRecord, ...activeCustomers];
        await commitActiveCustomers(nextList, `Đã thêm khách hàng ${tenKh}.`);
        setFormModalOpen(false);
        setEditingCustomer(null);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isSaving) return;
    const target = deleteTarget;
    setIsSaving(true);
    try {
      const nextList = activeCustomers.filter((c) => c.id !== target.id);
      await commitActiveCustomers(nextList, `Đã xóa khách hàng ${target.tenKh}.`);
      if (selectedMessageCustomerId === target.id) {
        setSelectedMessageCustomerId(null);
      }
      setDeleteTarget(null);
    } finally {
      setIsSaving(false);
    }
  };

  const handleAttachmentFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!canImportExcel || !file) return;

    setImportParsing(true);
    try {
      const parsed = isCustomSection
        ? await parseCustomCareCustomersFromFile(file)
        : await parseBirthdayCustomersFromFile(file);
      if (parsed.customers.length === 0) {
        onNotify(
          'error',
          'Không tìm thấy dòng khách hàng hợp lệ trong file đính kèm. Vui lòng kiểm tra cột Tên KH / SĐT.'
        );
        return;
      }
      setImportResult(parsed);
      setImportModalOpen(true);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Không thể đọc file đính kèm. Vui lòng chọn file Excel (.xlsx, .xls) hoặc CSV hợp lệ.';
      onNotify('error', msg);
    } finally {
      setImportParsing(false);
    }
  };

  const handleConfirmImportCustomers = async () => {
    if (!canImportExcel || !importResult || importResult.customers.length === 0 || importUploading) return;
    setImportUploading(true);
    try {
      const { nextCustomers, addedCount } = mergeImportedBirthdayCustomers(
        activeCustomers,
        importResult.customers,
        'replace'
      );

      const summaryMsg = activeCustomSection
        ? `Đã cập nhật ${addedCount} khách hàng vào mục "${activeCustomSection.name}" từ file "${importResult.fileName}".`
        : `Đã xóa toàn bộ dữ liệu cũ và thay thế bằng ${addedCount} khách hàng từ file "${importResult.fileName}".`;

      await commitActiveCustomers(nextCustomers, summaryMsg, {
        sourceFileName: importResult.fileName,
      });
      setSelectedMessageCustomerId(null);
      setImportModalOpen(false);
      setImportResult(null);
    } finally {
      setImportUploading(false);
    }
  };

  return (
    <div
      className={`${
        embeddedInShell ? 'flex-1 min-h-full' : 'min-h-screen'
      } bg-[#f8fafc] text-[#0f172a] pb-16 md:pb-4`}
    >
      <div className="w-full px-2 sm:px-4 pt-2.5 sm:pt-3">
        {/* Section Switcher Bar: Chăm sóc sinh nhật + Custom Sections + Tạo mục mới */}
        <section
          aria-label="Chọn mục chăm sóc khách hàng"
          className="flex flex-wrap items-center justify-between gap-2 mb-2 sm:mb-2.5"
        >
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full py-0.5">
            <button
              type="button"
              onClick={() => handleSelectSection('birthday')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11.5px] sm:text-[12.5px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 border ${
                !isCustomSection
                  ? 'bg-[#2563eb] text-white border-[#2563eb] shadow-xs'
                  : 'bg-white text-[#334155] border-[#dce4ef] hover:border-[#93c5fd] hover:text-[#2563eb]'
              }`}
            >
              <Gift className="w-3.5 h-3.5 shrink-0" />
              <span>Chăm sóc sinh nhật</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums leading-none ${
                  !isCustomSection
                    ? 'bg-white/20 text-white'
                    : 'bg-[#eff6ff] text-[#2563eb]'
                }`}
              >
                {customers.length}
              </span>
            </button>

            {customSections.map((sec) => {
              const active = activeSectionId === sec.sectionId;
              const liveCount =
                customCustomersBySection[sec.sectionId]?.length ?? sec.totalCount;
              return (
                <button
                  key={sec.sectionId}
                  type="button"
                  onClick={() => handleSelectSection(sec.sectionId)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11.5px] sm:text-[12.5px] font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 border ${
                    active
                      ? 'bg-[#2563eb] text-white border-[#2563eb] shadow-xs'
                      : 'bg-white text-[#334155] border-[#dce4ef] hover:border-[#93c5fd] hover:text-[#2563eb]'
                  }`}
                >
                  <ClipboardList className="w-3.5 h-3.5 shrink-0" />
                  <span className="max-w-[160px] sm:max-w-[220px] truncate">{sec.name}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums leading-none ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-[#eff6ff] text-[#2563eb]'
                    }`}
                  >
                    {liveCount}
                  </span>
                </button>
              );
            })}

            {canManageSections && (
              <button
                type="button"
                onClick={() =>
                  setSectionModalState({ open: true, mode: 'create', target: null })
                }
                className="inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-[11.5px] sm:text-[12.5px] font-bold border border-dashed border-[#2563eb]/60 bg-[#eff6ff] hover:bg-[#dbeafe] text-[#2563eb] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <FolderPlus className="w-3.5 h-3.5 shrink-0" />
                <span>Tạo mục mới</span>
              </button>
            )}
          </div>

          {activeCustomSection && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  exportCustomCareSectionToExcel(
                    activeCustomSection.name,
                    activeCustomers
                  );
                  onNotify(
                    'success',
                    `Đã xuất Excel danh sách "${activeCustomSection.name}".`
                  );
                }}
                disabled={activeCustomers.length === 0}
                title="Xuất danh sách ra file Excel (.xlsx)"
                className="inline-flex items-center gap-1 rounded-lg border border-[#dce4ef] bg-white hover:bg-[#eff6ff] hover:text-[#2563eb] disabled:opacity-50 px-2.5 py-1.5 text-[11px] sm:text-[12px] font-semibold text-[#334155] transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>Xuất Excel</span>
              </button>

              {canManageSections && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setSectionModalState({
                        open: true,
                        mode: 'edit',
                        target: activeCustomSection,
                      })
                    }
                    title="Đổi tên mục và sửa mẫu tin nhắn"
                    className="inline-flex items-center gap-1 rounded-lg border border-[#dce4ef] bg-white hover:bg-[#eff6ff] hover:text-[#2563eb] px-2.5 py-1.5 text-[11px] sm:text-[12px] font-semibold text-[#334155] transition-colors cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">Sửa mục</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteSectionTarget(activeCustomSection)}
                    title="Xóa mục chăm sóc này"
                    className="inline-flex items-center gap-1 rounded-lg border border-[#fecaca] bg-white hover:bg-[#fef2f2] px-2.5 py-1.5 text-[11px] sm:text-[12px] font-semibold text-[#dc2626] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">Xóa mục</span>
                  </button>
                </>
              )}
            </div>
          )}
        </section>

        {/* Top Header */}
        <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-1.5 sm:gap-2.5 mb-2 sm:mb-2.5">
          <div className="flex flex-col gap-1.5 sm:gap-2 min-w-0">
            <div className="flex items-center justify-between gap-1.5 sm:gap-3.5 min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-3.5 min-w-0 flex-1">
                {!embeddedInShell && (
                  <button
                    type="button"
                    onClick={onBackHome}
                    aria-label="Quay lại trang bắt đầu"
                    title="Về trang bắt đầu"
                    className="min-h-[32px] min-w-[32px] sm:min-h-[38px] px-1.5 sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-lg sm:rounded-xl border border-[#dce4ef] bg-white hover:bg-[#eff6ff] text-[12px] md:text-[13.5px] font-semibold text-[#334155] transition-colors cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                    <span className="hidden sm:inline">Trang chủ</span>
                  </button>
                )}

                <div className="min-w-0 flex-1">
                  <p className="text-[9px] sm:text-[10px] md:text-[11.5px] font-semibold uppercase tracking-[0.08em] sm:tracking-[0.16em] text-[#64748b] truncate leading-tight">
                    HUY THANH · HT23 · 102 QUANG TRUNG
                    {activeCustomSection?.sourceFileName
                      ? ` · ${activeCustomSection.sourceFileName}`
                      : ''}
                  </p>
                  <h1 className="text-[14.5px] sm:text-[18px] md:text-[21px] font-extrabold tracking-[-0.02em] text-[#0f172a] leading-tight truncate">
                    {activeCustomSection
                      ? activeCustomSection.name.toUpperCase()
                      : 'CHĂM SÓC SINH NHẬT'}{' '}
                    <span className="text-[#2563eb] tabular-nums">
                      ({activeCustomers.length})
                    </span>
                  </h1>
                </div>
              </div>

              {/* Mobile compact icon-only utilities so title stays 100% readable */}
              <div className="flex lg:hidden items-center gap-1.5 shrink-0">
                {notificationBell}
                <button
                  type="button"
                  onClick={handleRefreshActive}
                  disabled={effectiveIsSyncing}
                  title="Tải lại dữ liệu từ đám mây"
                  aria-label="Tải lại dữ liệu từ đám mây"
                  className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg border border-[#dce4ef] bg-white active:bg-[#eff6ff] text-[#334155] cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${effectiveIsSyncing ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {/* Mobile balanced primary actions row (Đính kèm + Thêm khách hàng) */}
            {(canImportExcel || isAdmin) && (
              <div
                className={`lg:hidden grid gap-1.5 ${
                  canImportExcel && isAdmin ? 'grid-cols-2' : 'grid-cols-1'
                }`}
              >
                {canImportExcel && (
                  <button
                    type="button"
                    onClick={() => {
                      setImportResult(null);
                      setImportModalOpen(true);
                    }}
                    disabled={importParsing}
                    title="Đính kèm file dữ liệu khách hàng (Excel / CSV)"
                    aria-label="Đính kèm file khách hàng"
                    className="h-8 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#d6c2a8] bg-[#eff6ff] active:bg-[#eadfcf] px-2.5 text-[11.5px] font-bold text-[#2563eb] cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    {importParsing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Paperclip className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>Đính kèm Excel</span>
                  </button>
                )}
                {isAdmin && (
                  <button
                    type="button"
                    onClick={openAddModal}
                    aria-label="Thêm khách hàng"
                    className="h-8 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#2563eb] active:scale-[0.98] px-2.5 text-[11.5px] font-bold text-white shadow-xs cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>Thêm khách hàng</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Right Action Controls: 3-Tab Switcher + Desktop Attachment/Refresh/Add */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2.5 shrink-0">
            {!embeddedInShell && (
              <div className="hidden sm:flex items-center gap-2">
                {notificationBell}
                <PWAInstallButton />
              </div>
            )}

            <nav
              aria-label="Chuyển chế độ xem chăm sóc khách hàng"
              className="w-full lg:w-auto grid grid-cols-3 lg:inline-flex items-center gap-0.5 sm:gap-1 rounded-lg sm:rounded-xl bg-[#f1e9de] border border-[#e2e8f0] p-0.5 sm:p-1"
            >
              <button
                type="button"
                onClick={() => setActiveTab('today')}
                className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-md sm:rounded-lg px-1.5 sm:px-3.5 py-1 sm:py-2 text-[11px] sm:text-[12px] md:text-[13.5px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                  activeTab === 'today'
                    ? 'bg-[#2563eb] text-white shadow-xs'
                    : 'text-[#1e293b] hover:text-[#0f172a]'
                }`}
              >
                <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span>
                  {isCustomSection
                    ? `Chờ CS (${todayAllCustomers.length})`
                    : `Hôm nay (${todayAllCustomers.length})`}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('calendar')}
                className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-md sm:rounded-lg px-1.5 sm:px-3.5 py-1 sm:py-2 text-[11px] sm:text-[12px] md:text-[13.5px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                  activeTab === 'calendar'
                    ? 'bg-[#2563eb] text-white shadow-xs'
                    : 'text-[#1e293b] hover:text-[#0f172a]'
                }`}
              >
                {isCustomSection ? (
                  <CheckCircle2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                ) : (
                  <Calendar className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                )}
                <span>
                  {isCustomSection ? `Đã CS (${customCaredAllCount})` : 'Lịch T12'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('list')}
                className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-md sm:rounded-lg px-1.5 sm:px-3.5 py-1 sm:py-2 text-[11px] sm:text-[12px] md:text-[13.5px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                  activeTab === 'list'
                    ? 'bg-[#2563eb] text-white shadow-xs'
                    : 'text-[#1e293b] hover:text-[#0f172a]'
                }`}
              >
                <Users className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span>Danh sách</span>
              </button>
            </nav>

            {canImportExcel && (
              <button
                type="button"
                onClick={() => {
                  setImportResult(null);
                  setImportModalOpen(true);
                }}
                disabled={importParsing}
                title="Đính kèm file Excel / CSV để tải dữ liệu khách hàng lên đám mây"
                className="hidden lg:inline-flex items-center gap-1.5 rounded-xl border border-[#d6c2a8] bg-[#eff6ff] hover:bg-[#eadfcf] active:scale-[0.98] px-3.5 py-2 sm:py-2.5 text-[12px] md:text-[13.5px] font-bold text-[#2563eb] shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                {importParsing ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Paperclip className="w-4 h-4 shrink-0" />
                )}
                <span>Đính kèm</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleRefreshActive}
              disabled={effectiveIsSyncing}
              title="Tải lại danh sách khách hàng từ đám mây"
              aria-label="Tải lại dữ liệu từ đám mây"
              className="hidden lg:inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-[#dce4ef] bg-white hover:bg-[#eff6ff] text-[#334155] transition-colors cursor-pointer shrink-0 disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${effectiveIsSyncing ? 'animate-spin' : ''}`} />
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={openAddModal}
                className="hidden lg:inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] active:scale-[0.98] px-3.5 sm:px-4 py-2 sm:py-2.5 text-[12px] md:text-[13.5px] font-semibold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Thêm khách hàng</span>
              </button>
            )}
          </div>
        </header>

        {/* Search & Tier Filter Bar */}
        <section
          aria-label="Tìm kiếm và lọc hạng thẻ"
          className="flex flex-col lg:flex-row lg:items-center justify-between gap-1.5 sm:gap-2 mb-2 sm:mb-2.5"
        >
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <div className="relative w-full sm:w-[240px] md:w-[260px]">
              <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#64748b] absolute left-2.5 sm:left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isCustomSection
                    ? 'Tìm tên, SĐT, mã KH, kết quả...'
                    : 'Tìm tên, SĐT, mã KH...'
                }
                className="w-full h-8 sm:h-auto pl-8 sm:pl-9 pr-7 py-1 sm:py-2 rounded-lg sm:rounded-xl bg-white border border-[#dce4ef] focus:border-[#2563eb] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/15 text-[12px] md:text-[13.5px] text-[#0f172a] placeholder:text-[#a69889]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Xóa tìm kiếm"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#4a3b2e] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5 overflow-x-auto no-scrollbar max-w-full py-0">
              {TIER_FILTERS.map((tier) => {
                const active = tierFilter === tier.id;
                return (
                  <button
                    key={tier.id}
                    type="button"
                    onClick={() => setTierFilter(tier.id)}
                    className={`inline-flex items-center gap-1 sm:gap-1.5 rounded-full px-2 sm:px-3.5 py-0.5 sm:py-1.5 text-[10.5px] sm:text-[11.5px] md:text-[13px] font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#2563eb] text-white border border-[#2563eb] shadow-xs'
                        : 'bg-white text-[#1e293b] border border-[#dce4ef] hover:border-[#c8b6a0]'
                    }`}
                  >
                    {tier.dotColor && (
                      <span
                        className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full shrink-0"
                        style={{
                          backgroundColor: active ? '#ffffff' : tier.dotColor,
                        }}
                      />
                    )}
                    <span>{tier.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <p className="hidden sm:block text-[11.5px] md:text-[13px] font-medium text-[#64748b] tabular-nums lg:text-right">
            {activeTab === 'today'
              ? isCustomSection
                ? `Còn ${todayPendingCustomers.length} chờ chăm sóc · ${todayCaredCustomers.length} đã chăm sóc / ${activeCustomers.length} khách`
                : `Còn ${todayPendingCustomers.length} chờ chăm sóc · ${todayCaredCustomers.length} đã chăm sóc hôm nay (${todayInfo.formatted})`
              : `Đang lọc ${filteredCustomers.length} / ${activeCustomers.length} khách hàng`}
          </p>
        </section>

        {/* TAB 1: HÔM NAY */}
        {activeTab === 'today' && (
          <div className="grid grid-cols-1 xl:grid-cols-[1fr_420px] 2xl:grid-cols-[1fr_460px] gap-2 sm:gap-2.5 items-start">
            {/* Left Column: Pending Today + Cared Today */}
            <div className="space-y-2 sm:space-y-2.5">
              {/* Pending Customers Container */}
              <section className="rounded-xl sm:rounded-2xl bg-[#eff6ff] border border-[#e7ddd0] p-2.5 sm:p-3">
                <div className="flex items-center justify-between gap-2 mb-2 sm:mb-2.5">
                  <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                    {isCustomSection ? (
                      <ClipboardList className="w-4 h-4 sm:w-5 sm:h-5 text-[#2563eb] shrink-0" />
                    ) : (
                      <Gift className="w-4 h-4 sm:w-5 sm:h-5 text-[#2563eb] shrink-0" />
                    )}
                    <h2 className="tracking-[-0.015em] text-[14.5px] sm:text-[16px] md:text-[17.5px] font-bold text-[#0f172a] truncate">
                      {activeCustomSection
                        ? `${activeCustomSection.name} · Chờ chăm sóc`
                        : `Sinh nhật · ${todayInfo.formatted}`}
                    </h2>
                  </div>

                  <span className="inline-flex items-center rounded-full bg-[#2563eb] px-2.5 sm:px-3 py-0.5 sm:py-1 text-[11px] sm:text-[11.5px] md:text-[12.5px] font-bold text-white tabular-nums shrink-0">
                    {todayPendingCustomers.length} chờ CS
                  </span>
                </div>

                {todayPendingCustomers.length === 0 ? (
                  <div className="rounded-xl bg-white border border-[#e5ebf3] py-10 px-4 text-center">
                    {activeCustomSection && activeCustomers.length === 0 ? (
                      <>
                        <FileSpreadsheet className="w-9 h-9 text-[#2563eb] mx-auto mb-2" />
                        <p className="text-[14px] md:text-[15.5px] font-bold text-[#0f172a]">
                          Mục "{activeCustomSection.name}" chưa có khách hàng nào
                        </p>
                        <p className="mt-1 text-[12px] md:text-[13.5px] text-[#64748b]">
                          Đính kèm file Excel / CSV hoặc thêm khách hàng thủ công để bắt đầu chăm sóc.
                        </p>
                        {canImportExcel && (
                          <button
                            type="button"
                            onClick={() => {
                              setImportResult(null);
                              setImportModalOpen(true);
                            }}
                            className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] px-4 py-2 text-[12.5px] font-bold text-white shadow-xs cursor-pointer"
                          >
                            <Paperclip className="w-4 h-4" />
                            <span>Đính kèm file Excel</span>
                          </button>
                        )}
                      </>
                    ) : todayFilteredCustomers.length > 0 ? (
                      <>
                        <CheckCircle2 className="w-9 h-9 text-[#16a34a] mx-auto mb-2" />
                        <p className="text-[14px] md:text-[15.5px] font-bold text-[#15803d]">
                          {isCustomSection
                            ? 'Đã hoàn thành chăm sóc toàn bộ danh sách!'
                            : 'Đã chăm sóc hết khách sinh nhật hôm nay!'}
                        </p>
                        <p className="mt-1 text-[12px] md:text-[13.5px] text-[#475569]">
                          {isCustomSection
                            ? 'Bạn có thể xem lại kết quả ở mục Đã chăm sóc bên dưới hoặc xuất Excel.'
                            : 'Danh sách khách vừa chăm sóc được lưu ở mục bên dưới và tự động làm mới vào ngày mai.'}
                        </p>
                      </>
                    ) : (
                      <>
                        <Gift className="w-8 h-8 text-[#c4b19b] mx-auto mb-2" />
                        <p className="text-[13.5px] md:text-[15px] font-semibold text-[#4a3b2e]">
                          Không tìm thấy khách hàng phù hợp bộ lọc.
                        </p>
                        <p className="mt-1 text-[12px] md:text-[13.5px] text-[#64748b]">
                          Thử chọn "Tất cả" hoặc xóa từ khóa tìm kiếm để xem đủ danh sách.
                        </p>
                      </>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Mobile Compact 2-Line Tap Rows -> Opens Full Detail & Birthday Message Popup */}
                    <div className="md:hidden rounded-xl bg-white border border-[#e5ebf3] divide-y divide-[#eef2f7] overflow-hidden">
                      {todayPendingCustomers.map((customer) => {
                        const tierStyle = getTierBadgeStyle(customer.cap);
                        const shortTier = customer.cap
                          ? customer.cap.replace(/^KH\s+/i, '').replace(/^Thẻ\s+/i, '')
                          : '';
                        return (
                          <div
                            key={customer.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => openCustomerDetail(customer)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openCustomerDetail(customer);
                              }
                            }}
                            className="flex items-center gap-2 px-2.5 py-2 active:bg-[#f8fafc] transition-colors cursor-pointer"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                <span className="text-[12.5px] font-extrabold text-[#0f172a] uppercase leading-snug">
                                  {customer.tenKh}
                                </span>
                                {shortTier && (
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold leading-none whitespace-nowrap shrink-0 ${tierStyle.pill}`}
                                  >
                                    <span className={`w-1.5 h-1.5 rounded-full ${tierStyle.dot}`} />
                                    {shortTier}
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#475569] tabular-nums">
                                <a
                                  href={`tel:${customer.sdt}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="font-semibold text-[#2d231a] hover:text-[#2563eb]"
                                >
                                  {customer.sdt}
                                </a>
                                {renderCopyPhoneBtn(customer.sdt, `today-mb-${customer.id}`, true)}
                                {customer.dsTichLuy > 0 && (
                                  <span className="text-[10.5px] font-bold text-[#2563eb]">
                                    · {formatCurrencyVND(customer.dsTichLuy)}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleToggleCared(customer);
                                }}
                                title="Xác nhận đã chăm sóc"
                                aria-label={`Xác nhận đã chăm sóc ${customer.tenKh}`}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#d97706]/65 bg-[#fffbeb] active:bg-[#fef3c7] px-2 py-1.5 text-[10.5px] font-bold text-[#92400e] cursor-pointer whitespace-nowrap"
                              >
                                <Square className="w-3 h-3 text-[#d97706] shrink-0" strokeWidth={2.2} />
                                <span>Đã CS</span>
                              </button>
                              <ChevronRight className="w-4 h-4 text-[#94a3b8] shrink-0" />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop & Tablet Cards */}
                    <div className="hidden md:grid md:grid-cols-2 2xl:grid-cols-3 gap-2 sm:gap-2.5">
                      {todayPendingCustomers.map((customer) => {
                        const tierStyle = getTierBadgeStyle(customer.cap);
                        const isMsgSelected = selectedMessageCustomerId === customer.id;
                        return (
                          <article
                            key={customer.id}
                            className={`rounded-xl bg-white border p-2.5 sm:p-3 transition-all flex flex-col justify-between ${
                              isMsgSelected
                                ? 'border-[#2563eb] ring-1 ring-[#2563eb]/25 shadow-sm'
                                : 'border-[#e5ebf3] hover:border-[#cbb69c]'
                            }`}
                          >
                            <div>
                              {/* Name + Tier Pill */}
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <h3 className="text-[13px] sm:text-[14px] md:text-[14.5px] font-extrabold text-[#0f172a] uppercase tracking-[0.01em] leading-snug">
                                    {customer.tenKh}
                                  </h3>
                                  <p className="mt-0.5 text-[10.5px] sm:text-[11.5px] md:text-[12.5px] xl:text-[13.5px] font-medium text-[#64748b] tabular-nums">
                                    <span className="font-mono-code">{customer.maKh}</span>
                                    {' · '}
                                    {customer.ngaySinh}
                                  </p>
                                </div>

                                {customer.cap && (
                                  <span
                                    className={`inline-flex items-center gap-1 sm:gap-1.5 rounded-full px-2 sm:px-2.5 py-0.5 text-[10px] sm:text-[11px] md:text-[12px] xl:text-[13px] font-semibold whitespace-nowrap shrink-0 ${tierStyle.pill}`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${tierStyle.dot}`}
                                    />
                                    {customer.cap}
                                  </span>
                                )}
                              </div>

                              {/* Contact, Address & Revenue */}
                              <div className="mt-2 space-y-1 text-[11.5px] sm:text-[12.5px] md:text-[14px] xl:text-[15px] text-[#4f4338]">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                                    <Phone className="w-3.5 h-3.5 text-[#64748b] shrink-0" />
                                    <a
                                      href={`tel:${customer.sdt}`}
                                      className="font-semibold text-[#2d231a] hover:text-[#2563eb] tabular-nums truncate"
                                    >
                                      {customer.sdt}
                                    </a>
                                  </div>
                                  {renderCopyPhoneBtn(customer.sdt, `today-${customer.id}`, true)}
                                </div>

                                <div className="flex items-start gap-1.5 sm:gap-2">
                                  <MapPin className="w-3.5 h-3.5 text-[#64748b] mt-0.5 shrink-0" />
                                  <span className="leading-snug text-[#475569] line-clamp-2">
                                    {customer.diaChi || 'Chưa cập nhật địa chỉ'}
                                  </span>
                                </div>

                                <div className="flex items-center gap-1.5 sm:gap-2">
                                  <Award className="w-3.5 h-3.5 text-[#64748b] shrink-0" />
                                  <span className="text-[#475569]">
                                    DS tích lũy:{' '}
                                    <strong
                                      className={`tabular-nums ${
                                        customer.dsTichLuy > 0
                                          ? 'text-[#2563eb] font-bold'
                                          : 'text-[#64748b] font-medium'
                                      }`}
                                    >
                                      {formatCurrencyVND(customer.dsTichLuy)}
                                    </strong>
                                  </span>
                                </div>

                                {isCustomSection && (customer.thongTinThem || customer.ghiChu) && (
                                  <div className="pt-1.5 mt-1.5 border-t border-[#f1f5f9] space-y-1">
                                    {customer.thongTinThem && (
                                      <p className="text-[11px] text-[#475569] line-clamp-2">
                                        {customer.thongTinThem}
                                      </p>
                                    )}
                                    {customer.ghiChu && (
                                      <p className="text-[11px] italic text-[#64748b] line-clamp-1">
                                        Ghi chú: {customer.ghiChu}
                                      </p>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Footer Actions */}
                            <div className="mt-2.5 sm:mt-3.5 pt-2 sm:pt-3 border-t border-[#f2ebe2] flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => handleSelectMessageForCustomer(customer)}
                                className={`inline-flex items-center gap-1 sm:gap-1.5 rounded-lg px-2.5 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-[11.5px] md:text-[12.5px] font-semibold transition-colors cursor-pointer ${
                                  isMsgSelected
                                    ? 'bg-[#2563eb] text-white border border-[#2563eb]'
                                    : 'bg-[#f8fafc] hover:bg-[#ede3d5] text-[#3d3126] border border-[#e2e8f0]'
                                }`}
                              >
                                <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                                <span>Mẫu tin nhắn</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleToggleCared(customer)}
                                title="Bấm để xác nhận đã chăm sóc khách hàng này"
                                className="inline-flex items-center gap-1 sm:gap-1.5 rounded-lg border-[1.5px] border-[#d97706]/60 bg-[#fffbeb] hover:bg-[#fef3c7] hover:border-[#b45309] active:scale-[0.98] px-2.5 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-[11.5px] md:text-[12.5px] font-bold text-[#92400e] transition-all cursor-pointer"
                              >
                                <Square className="w-3.5 h-3.5 text-[#d97706] shrink-0" strokeWidth={2.2} />
                                <span>Xác nhận đã CS</span>
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </>
                )}
              </section>

              {/* New Section: Customers Cared Today */}
              <section className="rounded-xl sm:rounded-2xl bg-[#eef8f1] border border-[#cde7d5] p-2.5 sm:p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2 sm:mb-2.5">
                  <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                    <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5 text-[#15803d] shrink-0" />
                    <div className="min-w-0">
                      <h2 className="tracking-[-0.015em] text-[14px] sm:text-[15.5px] md:text-[17px] font-bold text-[#14532d] truncate">
                        {isCustomSection ? 'Khách đã chăm sóc' : 'Khách đã chăm sóc hôm nay'}
                      </h2>
                    </div>
                  </div>

                  <span className="inline-flex items-center rounded-full bg-[#15803d] px-2.5 sm:px-3 py-0.5 sm:py-1 text-[11px] sm:text-[11.5px] md:text-[12.5px] font-bold text-white tabular-nums shrink-0">
                    {todayCaredCustomers.length} đã CS
                  </span>
                </div>

                {todayCaredCustomers.length === 0 ? (
                  <div className="rounded-xl bg-white/80 border border-dashed border-[#b7dfc4] py-4 sm:py-6 px-4 text-center">
                    <p className="text-[12px] sm:text-[12.5px] md:text-[13.5px] font-medium text-[#4d7c5f]">
                      {isCustomSection
                        ? 'Chưa có khách hàng nào được đánh dấu "Đã chăm sóc" trong mục này.'
                        : 'Chưa có khách hàng nào được đánh dấu "Đã chăm sóc" trong hôm nay.'}
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Mobile Compact 2-Line Tap Rows for Cared Customers */}
                    <div className="md:hidden rounded-xl bg-white border border-[#bfe0cd] divide-y divide-[#e7f4eb] overflow-hidden">
                      {todayCaredCustomers.map((customer) => {
                        const tierStyle = getTierBadgeStyle(customer.cap);
                        const shortTier = customer.cap
                          ? customer.cap.replace(/^KH\s+/i, '').replace(/^Thẻ\s+/i, '')
                          : '';
                        return (
                          <div
                            key={customer.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => openCustomerDetail(customer)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openCustomerDetail(customer);
                              }
                            }}
                            className="flex items-center gap-2 px-2.5 py-2 active:bg-[#f4faf6] transition-colors cursor-pointer"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                <span className="text-[12.5px] font-extrabold text-[#14532d] uppercase leading-snug">
                                  {customer.tenKh}
                                </span>
                                {shortTier && (
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold leading-none whitespace-nowrap shrink-0 ${tierStyle.pill}`}
                                  >
                                    <span className={`w-1.5 h-1.5 rounded-full ${tierStyle.dot}`} />
                                    {shortTier}
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#3f5d4a] tabular-nums">
                                <a
                                  href={`tel:${customer.sdt}`}
                                  onClick={(e) => e.stopPropagation()}
                                  className="font-semibold hover:underline"
                                >
                                  {customer.sdt}
                                </a>
                                {renderCopyPhoneBtn(customer.sdt, `cared-mb-${customer.id}`, true)}
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#dcfce7] px-1.5 py-0.5 text-[9.5px] font-bold text-[#15803d]">
                                  <Check className="w-2.5 h-2.5 shrink-0" />
                                  <span>Đã CS</span>
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleToggleCared(customer);
                                }}
                                title="Hoàn tác trạng thái chăm sóc"
                                aria-label={`Hoàn tác ${customer.tenKh}`}
                                className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-white border border-[#e2e8f0] active:bg-[#fef2f2] text-[#64748b] hover:text-[#dc2626] cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                              <ChevronRight className="w-4 h-4 text-[#86b899] shrink-0" />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Desktop & Tablet Cards (unchanged) */}
                    <div className="hidden md:grid md:grid-cols-2 2xl:grid-cols-3 gap-2 sm:gap-2.5">
                      {todayCaredCustomers.map((customer) => {
                        const tierStyle = getTierBadgeStyle(customer.cap);
                        return (
                          <article
                            key={customer.id}
                            className="rounded-xl bg-white border border-[#bfe0cd] p-2.5 sm:p-3 flex flex-col justify-between shadow-[0_1px_2px_rgba(21,128,61,0.05)]"
                          >
                            <div>
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <h3 className="text-[13px] sm:text-[13.5px] md:text-[14.5px] font-extrabold text-[#14532d] uppercase leading-snug">
                                    {customer.tenKh}
                                  </h3>
                                  <p className="mt-0.5 text-[10.5px] sm:text-[11px] md:text-[12px] font-medium text-[#5f7d6a] tabular-nums">
                                    <span className="font-mono-code">{customer.maKh}</span>
                                    {' · '}
                                    {customer.ngaySinh}
                                  </p>
                                </div>

                                {customer.cap && (
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] md:text-[11px] font-semibold whitespace-nowrap shrink-0 ${tierStyle.pill}`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${tierStyle.dot}`}
                                    />
                                    {customer.cap}
                                  </span>
                                )}
                              </div>

                              <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[11.5px] sm:text-[12px] text-[#3f5d4a]">
                                <div className="inline-flex items-center gap-1.5 flex-wrap">
                                  <span className="inline-flex items-center gap-1 font-semibold tabular-nums">
                                    <Phone className="w-3.5 h-3.5 text-[#15803d] shrink-0" />
                                    <a href={`tel:${customer.sdt}`} className="hover:underline">
                                      {customer.sdt}
                                    </a>
                                  </span>
                                  {renderCopyPhoneBtn(customer.sdt, `cared-${customer.id}`, true)}
                                </div>
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#dcfce7] px-2 py-0.5 text-[10px] sm:text-[10.5px] font-bold text-[#15803d]">
                                  <Check className="w-3 h-3 shrink-0" />
                                  <span>Đã CS</span>
                                </span>
                              </div>
                            </div>

                            <div className="mt-2 sm:mt-3 pt-2 sm:pt-2.5 border-t border-[#e7f4eb] flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => handleSelectMessageForCustomer(customer)}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#f4faf6] hover:bg-[#e6f4ea] border border-[#cde6d6] px-2.5 py-1 text-[11px] sm:text-[11.5px] font-semibold text-[#166534] transition-colors cursor-pointer"
                              >
                                <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                                <span>Xem tin nhắn</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleToggleCared(customer)}
                                className="inline-flex items-center gap-1 rounded-lg bg-white hover:bg-[#fef2f2] border border-[#e2e8f0] hover:border-[#fecaca] px-2.5 py-1 text-[11px] sm:text-[11.5px] font-semibold text-[#64748b] hover:text-[#dc2626] transition-colors cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3 shrink-0" />
                                <span>Hoàn tác</span>
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </>
                )}
              </section>
            </div>

            {/* Right Sticky Message Template Card (Compact collapsible bar on mobile; always open sticky on >= md) */}
            <aside className="rounded-xl sm:rounded-2xl bg-white border border-[#e5ebf3] p-2.5 sm:p-3 xl:sticky xl:top-3">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setMobileTemplateExpanded((v) => !v)}
                  className="md:pointer-events-none flex items-center gap-1.5 sm:gap-2 min-w-0 text-left cursor-pointer md:cursor-default"
                >
                  <MessageSquare className="w-4 h-4 text-[#2563eb] shrink-0" />
                  <h2 className="tracking-[-0.015em] text-[13.5px] sm:text-[18px] font-bold text-[#0f172a] truncate">
                    Mẫu tin nhắn chăm sóc
                  </h2>
                  <span className="md:hidden text-[10.5px] font-semibold text-[#2563eb] shrink-0">
                    {mobileTemplateExpanded ? 'Thu gọn' : 'Mở xem'}
                  </span>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  {activeCustomSection && canManageSections && (
                    <button
                      type="button"
                      onClick={() =>
                        setSectionModalState({
                          open: true,
                          mode: 'edit',
                          target: activeCustomSection,
                        })
                      }
                      title="Sửa mẫu tin nhắn của mục này"
                      className="inline-flex items-center gap-1 rounded-lg bg-white hover:bg-[#eff6ff] border border-[#dce4ef] px-2 py-1 text-[11px] font-semibold text-[#334155] hover:text-[#2563eb] transition-colors cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      <span className="hidden sm:inline">Sửa mẫu</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleCopyMessage(activeMessageText)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#eff6ff] hover:bg-[#e8dccb] border border-[#e3d7c8] px-2.5 py-1 text-[11.5px] font-semibold text-[#5b3516] transition-colors cursor-pointer shrink-0"
                  >
                    {copiedMessage ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#15803d]" />
                        <span>Đã chép</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Sao chép</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className={mobileTemplateExpanded ? 'block' : 'hidden md:block'}>
                <div className="mt-1.5 sm:mt-2 text-[11.5px] sm:text-[12px] md:text-[13px] text-[#64748b] leading-relaxed">
                  {selectedMessageCustomer ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>
                        Cá nhân hóa:{' '}
                        <strong className="text-[#0f172a]">
                          {selectedMessageCustomer.tenKh}
                        </strong>{' '}
                        ({selectedMessageCustomer.sdt})
                      </span>
                      {renderCopyPhoneBtn(
                        selectedMessageCustomer.sdt,
                        `msg-${selectedMessageCustomer.id}`,
                        true
                      )}
                    </div>
                  ) : (
                    'Chọn khách hàng để cá nhân hóa mẫu tin nhắn chúc mừng.'
                  )}
                </div>

                {/* Quick Pronoun Switcher */}
                <div className="mt-2 sm:mt-3 flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1 rounded-lg bg-[#f5efe6] p-0.5 border border-[#e5ebf3]">
                    <button
                      type="button"
                      onClick={() => setPronounOverride('chị')}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                        activePronoun === 'chị'
                          ? 'bg-[#2563eb] text-white'
                          : 'text-[#475569] hover:text-[#0f172a]'
                      }`}
                    >
                      Xưng Chị
                    </button>
                    <button
                      type="button"
                      onClick={() => setPronounOverride('anh')}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                        activePronoun === 'anh'
                          ? 'bg-[#2563eb] text-white'
                          : 'text-[#475569] hover:text-[#0f172a]'
                      }`}
                    >
                      Xưng Anh
                    </button>
                  </div>

                  {selectedMessageCustomer && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMessageCustomerId(null);
                        setPronounOverride(null);
                      }}
                      className="text-[11.5px] font-semibold text-[#2563eb] hover:underline cursor-pointer"
                    >
                      Mặc định
                    </button>
                  )}
                </div>

                {/* Selectable Soft Beige Message Box */}
                <div className="mt-2 sm:mt-3 rounded-xl bg-[#f7f2eb] border border-[#eae1d5] p-2.5 sm:p-4">
                  <textarea
                    ref={messageTextareaRef}
                    readOnly
                    value={activeMessageText}
                    rows={8}
                    onClick={(e) => {
                      e.currentTarget.focus();
                      e.currentTarget.select();
                    }}
                    aria-label="Nội dung mẫu tin nhắn chăm sóc sinh nhật"
                    className="w-full bg-transparent resize-none focus:outline-none text-[12px] sm:text-[12.5px] md:text-[13.5px] leading-[1.55] sm:leading-[1.65] text-[#2a2018] cursor-text"
                  />
                </div>

                <p className="hidden sm:block mt-2.5 text-[11.5px] md:text-[12px] text-[#64748b]">
                  Nhấn vào khung văn bản để bôi đen toàn bộ nội dung tin nhắn.
                </p>
              </div>
            </aside>
          </div>
        )}

        {/* TAB 2: LỊCH THÁNG 12 (Birthday) OR ĐÃ CHĂM SÓC (Custom Section) */}
        {activeTab === 'calendar' && isCustomSection && (
          <section className="rounded-xl sm:rounded-2xl bg-[#eef8f1] border border-[#cde7d5] p-2.5 sm:p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2 sm:mb-2.5">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5 text-[#15803d] shrink-0" />
                <h2 className="tracking-[-0.015em] text-[14.5px] sm:text-[16px] md:text-[17.5px] font-bold text-[#14532d] truncate">
                  {activeCustomSection?.name} · Đã chăm sóc
                </h2>
              </div>
              <span className="inline-flex items-center rounded-full bg-[#15803d] px-2.5 sm:px-3 py-0.5 sm:py-1 text-[11px] sm:text-[11.5px] md:text-[12.5px] font-bold text-white tabular-nums shrink-0">
                {todayCaredCustomers.length} đã CS
              </span>
            </div>

            {todayCaredCustomers.length === 0 ? (
              <div className="rounded-xl bg-white border border-[#cde7d5] py-10 px-4 text-center">
                <CheckCircle2 className="w-8 h-8 text-[#86efac] mx-auto mb-2" />
                <p className="text-[13.5px] md:text-[15px] font-semibold text-[#166534]">
                  Chưa có khách hàng nào hoàn thành chăm sóc.
                </p>
                <p className="mt-1 text-[12px] md:text-[13px] text-[#4d7c5f]">
                  Đánh dấu "Xác nhận đã CS" hoặc chọn "Đã hoàn thành" ở mục Chờ CS để chuyển vào đây.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-2.5">
                {todayCaredCustomers.map((customer) => {
                  const tierStyle = getTierBadgeStyle(customer.cap);
                  return (
                    <article
                      key={customer.id}
                      className="rounded-xl bg-white border border-[#bfe0cd] p-3 flex flex-col justify-between gap-2.5 shadow-[0_1px_2px_rgba(21,128,61,0.05)]"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => openCustomerDetail(customer)}
                              className="text-left text-[13.5px] font-extrabold text-[#14532d] hover:text-[#2563eb] uppercase leading-snug cursor-pointer"
                            >
                              {customer.tenKh}
                            </button>
                            <p className="mt-0.5 text-[11px] font-medium text-[#5f7d6a] tabular-nums">
                              <span className="font-mono-code">{customer.maKh}</span>
                              {customer.ngaySinh ? ` · ${customer.ngaySinh}` : ''}
                            </p>
                          </div>
                          {customer.cap && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap shrink-0 ${tierStyle.pill}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tierStyle.dot}`} />
                              {customer.cap}
                            </span>
                          )}
                        </div>

                        <div className="mt-2 flex items-center justify-between gap-2 text-[12px] text-[#3f5d4a]">
                          <a href={`tel:${customer.sdt}`} className="font-semibold tabular-nums hover:underline">
                            {customer.sdt}
                          </a>
                          {renderCopyPhoneBtn(customer.sdt, `cared-tab-${customer.id}`, true)}
                        </div>

                        {customer.ghiChu && (
                          <p className="mt-1.5 text-[11px] text-[#4d7c5f] italic line-clamp-2">
                            Ghi chú: {customer.ghiChu}
                          </p>
                        )}
                      </div>

                      <div className="pt-2 border-t border-[#e7f4eb] flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => openCustomerDetail(customer)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#f4faf6] hover:bg-[#e6f4ea] border border-[#cde6d6] px-2.5 py-1 text-[11.5px] font-semibold text-[#166534] cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>Chi tiết &amp; Tin nhắn</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleCared(customer)}
                          className="inline-flex items-center gap-1 rounded-lg bg-white hover:bg-[#fef2f2] border border-[#e2e8f0] hover:border-[#fecaca] px-2.5 py-1 text-[11.5px] font-semibold text-[#64748b] hover:text-[#dc2626] cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Hoàn tác</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {activeTab === 'calendar' && !isCustomSection && (
          <div className="grid grid-cols-1 xl:grid-cols-[1fr_380px] 2xl:grid-cols-[1fr_420px] gap-2 sm:gap-2.5 items-start">
            {/* Left White Calendar Card */}
            <section className="rounded-xl sm:rounded-2xl bg-white border border-[#e5ebf3] p-2.5 sm:p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2 sm:mb-2.5">
                <h2 className="tracking-[-0.015em] text-[15px] sm:text-[16.5px] md:text-[18px] font-bold text-[#0f172a]">
                  Lịch sinh nhật Tháng 12
                </h2>
                <span className="hidden sm:inline text-[11.5px] md:text-[13px] xl:text-[14px] text-[#64748b]">
                  Nhấn vào ngày để xem danh sách chi tiết
                </span>
              </div>

              {/* Weekday Header Pills */}
              <div className="grid grid-cols-7 gap-1 sm:gap-1.5 mb-1.5">
                {WEEKDAYS.map((wd) => (
                  <div
                    key={wd}
                    className="rounded-md sm:rounded-lg bg-[#eff6ff] py-1 sm:py-1.5 text-center text-[10.5px] sm:text-[12.5px] xl:text-[14px] font-bold text-[#7d6c5d]"
                  >
                    {wd}
                  </div>
                ))}
              </div>

              {/* 7-Column Calendar Grid */}
              <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                {Array.from({ length: DEC_2026_LEADING_BLANKS }).map((_, idx) => (
                  <div
                    key={`blank-${idx}`}
                    className="rounded-lg sm:rounded-xl bg-[#fcfaf7] border border-transparent min-h-[44px] sm:min-h-[112px] xl:min-h-[124px]"
                  />
                ))}

                {DEC_2026_DAYS.map((day) => {
                  const dayList = customersByDay[day] || [];
                  const isSelected = selectedCalendarDay === day;
                  const visibleChips = dayList.slice(0, 3);
                  const overflowCount = Math.max(0, dayList.length - 3);

                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => setSelectedCalendarDay(day)}
                      className={`text-left rounded-lg sm:rounded-xl p-1 sm:p-2 min-h-[44px] sm:min-h-[112px] xl:min-h-[124px] flex flex-col justify-between transition-all cursor-pointer ${
                        isSelected
                          ? 'border-2 border-[#2563eb] bg-[#fdfaf5] shadow-xs'
                          : 'border border-[#eee6dc] bg-white hover:border-[#cbb69c]'
                      }`}
                    >
                      <div className="w-full">
                        <div className="flex items-center justify-between gap-0.5 sm:gap-1 mb-0.5 sm:mb-1">
                          <span
                            className={`text-[11px] sm:text-[14px] xl:text-[16px] font-bold tabular-nums ${
                              isSelected ? 'text-[#2563eb]' : 'text-[#2b2119]'
                            }`}
                          >
                            {day}
                          </span>
                          {dayList.length > 0 && (
                            <span
                              className={`inline-flex items-center justify-center rounded px-1 sm:px-1.5 py-0.5 text-[9.5px] sm:text-[11px] xl:text-[12.5px] font-bold tabular-nums leading-none ${
                                isSelected
                                  ? 'bg-[#2563eb] text-white'
                                  : 'bg-[#eff6ff] text-[#7d6c5d]'
                              }`}
                            >
                              {dayList.length}
                            </span>
                          )}
                        </div>

                        {/* Desktop/Tablet Name Chips */}
                        <div className="hidden sm:flex flex-col gap-1">
                          {visibleChips.map((c) => {
                            const style = getTierBadgeStyle(c.cap);
                            return (
                              <span
                                key={c.id}
                                className={`block w-full truncate rounded px-1.5 py-0.5 text-[10.5px] md:text-[11.5px] xl:text-[12.5px] font-semibold leading-tight ${style.chip}`}
                              >
                                {c.tenKh}
                              </span>
                            );
                          })}
                        </div>

                        {/* Mobile Tier Dots */}
                        {dayList.length > 0 && (
                          <div className="flex sm:hidden flex-wrap gap-0.5 mt-0.5">
                            {dayList.slice(0, 4).map((c) => {
                              const style = getTierBadgeStyle(c.cap);
                              return (
                                <span
                                  key={c.id}
                                  className={`w-1.5 h-1.5 rounded-full ${style.dot}`}
                                />
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {overflowCount > 0 && (
                        <span className="hidden sm:block mt-1 text-[10px] font-semibold text-[#64748b] tabular-nums">
                          +{overflowCount} khách
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Right Warm Sand Day Detail Sidebar */}
            <aside className="rounded-xl sm:rounded-2xl bg-[#eff6ff] border border-[#e7ddd0] p-2.5 sm:p-4 xl:sticky xl:top-5">
              <div className="flex items-center justify-between gap-2 mb-2 sm:mb-3">
                <h3 className="tracking-[-0.015em] text-[15px] sm:text-[19px] font-bold text-[#0f172a]">
                  Ngày {selectedCalendarDay}/12
                </h3>
                <span className="inline-flex items-center rounded-full bg-[#2563eb] px-2.5 sm:px-3 py-0.5 text-[11px] sm:text-[11.5px] font-bold text-white tabular-nums">
                  {selectedDayCustomers.length} khách
                </span>
              </div>

              {selectedDayCustomers.length === 0 ? (
                <div className="rounded-xl bg-white border border-[#e5ebf3] py-6 sm:py-8 px-4 text-center">
                  <p className="text-[12px] sm:text-[12.5px] font-medium text-[#64748b]">
                    Không có khách hàng sinh nhật ngày {selectedCalendarDay}/12 khớp bộ lọc.
                  </p>
                </div>
              ) : (
                <>
                  {/* Mobile Compact 2-Line Tap Rows */}
                  <div className="md:hidden rounded-xl bg-white border border-[#e5ebf3] divide-y divide-[#eef2f7] overflow-hidden">
                    {selectedDayCustomers.map((customer) => {
                      const tierStyle = getTierBadgeStyle(customer.cap);
                      const shortTier = customer.cap
                        ? customer.cap.replace(/^KH\s+/i, '').replace(/^Thẻ\s+/i, '')
                        : '';
                      return (
                        <div
                          key={customer.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => openCustomerDetail(customer)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openCustomerDetail(customer);
                            }
                          }}
                          className="flex items-center gap-2 px-2.5 py-2 active:bg-[#f8fafc] transition-colors cursor-pointer"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                              <span className="text-[12.5px] font-extrabold text-[#0f172a] uppercase leading-snug">
                                {customer.tenKh}
                              </span>
                              {shortTier && (
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold leading-none whitespace-nowrap shrink-0 ${tierStyle.pill}`}
                                >
                                  <span className={`w-1.5 h-1.5 rounded-full ${tierStyle.dot}`} />
                                  {shortTier}
                                </span>
                              )}
                              {customer.daChamSoc && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#dcfce7] px-1.5 py-0.5 text-[9.5px] font-bold text-[#15803d]">
                                  <Check className="w-2.5 h-2.5 shrink-0" />
                                  <span>Đã CS</span>
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#334155] tabular-nums">
                              <a
                                href={`tel:${customer.sdt}`}
                                onClick={(e) => e.stopPropagation()}
                                className="font-semibold"
                              >
                                {customer.sdt}
                              </a>
                              {renderCopyPhoneBtn(customer.sdt, `cal-mb-${customer.id}`, true)}
                              {customer.dsTichLuy > 0 && (
                                <span className="text-[10.5px] font-bold text-[#2563eb]">
                                  · {formatCurrencyVND(customer.dsTichLuy)}
                                </span>
                              )}
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-[#94a3b8] shrink-0" />
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop & Tablet Cards (unchanged) */}
                  <div className="hidden md:block space-y-2 max-h-[680px] overflow-y-auto pr-0.5">
                    {selectedDayCustomers.map((customer) => {
                      const tierStyle = getTierBadgeStyle(customer.cap);
                      return (
                        <div
                          key={customer.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => openCustomerDetail(customer)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openCustomerDetail(customer);
                            }
                          }}
                          className="w-full text-left rounded-xl bg-white border border-[#e5ebf3] hover:border-[#b59472] p-3 transition-all cursor-pointer group"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12.5px] md:text-[13.5px] font-extrabold text-[#0f172a] uppercase truncate">
                              {customer.tenKh}
                            </span>
                            <ChevronRight className="w-4 h-4 text-[#64748b] group-hover:text-[#2563eb] group-hover:translate-x-0.5 transition-all shrink-0" />
                          </div>

                          <div className="mt-1.5 flex items-center justify-between gap-2 flex-wrap">
                            <div className="inline-flex items-center gap-1.5">
                              <span className="text-[11.5px] md:text-[12px] font-semibold text-[#334155] tabular-nums">
                                {customer.sdt}
                              </span>
                              {renderCopyPhoneBtn(customer.sdt, `cal-${customer.id}`, true)}
                            </div>
                            {customer.cap ? (
                              <span
                                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] md:text-[11px] font-semibold whitespace-nowrap ${tierStyle.pill}`}
                              >
                                {customer.cap}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </aside>
          </div>
        )}

        {/* TAB 3: DANH SÁCH */}
        {activeTab === 'list' && (
          <section>
            {/* Desktop Table matching Screenshot 3 */}
            <div className="hidden md:block rounded-2xl bg-white border border-[#e5ebf3] overflow-hidden shadow-[0_1px_3px_rgba(28,20,13,0.03)]">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="bg-[#eff6ff] text-[#475569] text-[12.5px] xl:text-[14px] font-bold">
                      <th className="py-2.5 px-3 whitespace-nowrap">Mã KH</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Tên khách hàng</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Điện thoại</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">
                        {isCustomSection ? 'Ngày' : 'Ngày sinh'}
                      </th>
                      <th className="py-2.5 px-3 whitespace-nowrap text-right">
                        DS tích lũy
                      </th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Cấp</th>
                      <th className="py-2.5 px-3 whitespace-nowrap text-right">
                        Thao tác
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef2f7] text-[13px] xl:text-[13.5px]">
                    {filteredCustomers.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="py-12 px-4 text-center text-[#64748b] font-medium"
                        >
                          Không có khách hàng nào khớp điều kiện tìm kiếm.
                        </td>
                      </tr>
                    ) : (
                      filteredCustomers.map((customer) => {
                        const tierStyle = getTierBadgeStyle(customer.cap);
                        return (
                          <tr
                            key={customer.id}
                            className="hover:bg-[#fcfaf6] transition-colors"
                          >
                            <td className="py-2 px-3 font-mono-code text-[12.5px] xl:text-[14.5px] text-[#64748b] whitespace-nowrap">
                              {customer.maKh}
                            </td>
                            <td className="py-2 px-3 font-bold text-[#0f172a] uppercase">
                              <button
                                type="button"
                                onClick={() => openCustomerDetail(customer)}
                                className="text-left hover:text-[#2563eb] transition-colors cursor-pointer"
                              >
                                {customer.tenKh}
                              </button>
                            </td>
                            <td className="py-2 px-3 text-[#1e293b] tabular-nums whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <a
                                  href={`tel:${customer.sdt}`}
                                  className="font-semibold hover:text-[#2563eb]"
                                >
                                  {customer.sdt}
                                </a>
                                {renderCopyPhoneBtn(customer.sdt, `list-dt-${customer.id}`, true)}
                              </div>
                            </td>
                            <td className="py-2 px-3 text-[#4f4338] tabular-nums whitespace-nowrap">
                              {customer.ngaySinh || '—'}
                            </td>
                            <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                              {customer.dsTichLuy > 0 ? (
                                <span className="font-bold text-[#2563eb]">
                                  {formatCurrencyVND(customer.dsTichLuy)}
                                </span>
                              ) : (
                                <span className="text-[#94a3b8]">—</span>
                              )}
                            </td>
                            <td className="py-2 px-3 whitespace-nowrap">
                              {customer.cap ? (
                                <span
                                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] xl:text-[13px] font-semibold ${tierStyle.pill}`}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${tierStyle.dot}`}
                                  />
                                  {customer.cap}
                                </span>
                              ) : (
                                <span className="text-[#94a3b8]">—</span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              {isAdmin ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(customer)}
                                    title="Chỉnh sửa thông tin khách hàng"
                                    aria-label={`Sửa ${customer.tenKh}`}
                                    className="p-1.5 rounded-lg text-[#475569] hover:text-[#2563eb] hover:bg-[#eff6ff] transition-colors cursor-pointer"
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteTarget(customer)}
                                    title="Xóa khách hàng"
                                    aria-label={`Xóa ${customer.tenKh}`}
                                    className="p-1.5 rounded-lg text-[#dc2626] hover:text-[#b91c1c] hover:bg-[#fef2f2] transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[#c5b9aa]">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Mobile Compact 2-Line Tap Rows -> Opens Full Detail, Message & Edit/Delete Popup */}
            <div className="md:hidden rounded-xl bg-white border border-[#e5ebf3] divide-y divide-[#eef2f7] overflow-hidden">
              {filteredCustomers.length === 0 ? (
                <div className="py-8 px-4 text-center text-[12.5px] text-[#64748b]">
                  Không có khách hàng nào khớp điều kiện tìm kiếm.
                </div>
              ) : (
                filteredCustomers.map((customer) => {
                  const tierStyle = getTierBadgeStyle(customer.cap);
                  const shortTier = customer.cap
                    ? customer.cap.replace(/^KH\s+/i, '').replace(/^Thẻ\s+/i, '')
                    : '';
                  return (
                    <div
                      key={customer.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => openCustomerDetail(customer)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openCustomerDetail(customer);
                        }
                      }}
                      className="flex items-center gap-2 px-2.5 py-2 active:bg-[#f8fafc] transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span className="text-[12.5px] font-extrabold text-[#0f172a] uppercase leading-snug">
                            {customer.tenKh}
                          </span>
                          {shortTier && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold leading-none whitespace-nowrap shrink-0 ${tierStyle.pill}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${tierStyle.dot}`} />
                              {shortTier}
                            </span>
                          )}
                          {customer.daChamSoc && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-[#dcfce7] px-1.5 py-0.5 text-[9.5px] font-bold text-[#15803d]">
                              <Check className="w-2.5 h-2.5 shrink-0" />
                              <span>Đã CS</span>
                            </span>
                          )}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#475569] tabular-nums">
                          <a
                            href={`tel:${customer.sdt}`}
                            onClick={(e) => e.stopPropagation()}
                            className="font-semibold text-[#1e293b]"
                          >
                            {customer.sdt}
                          </a>
                          {renderCopyPhoneBtn(customer.sdt, `list-mb-${customer.id}`, true)}
                          <span className="text-[#64748b]">· {customer.ngaySinh}</span>
                          {customer.dsTichLuy > 0 && (
                            <span className="font-bold text-[#2563eb]">
                              · {formatCurrencyVND(customer.dsTichLuy)}
                            </span>
                          )}
                        </div>
                      </div>

                      <ChevronRight className="w-4 h-4 text-[#94a3b8] shrink-0" />
                    </div>
                  );
                })
              )}
            </div>
          </section>
        )}
      </div>

      {/* Quick Customer Detail & Care Message Modal */}
      {previewCustomerModal && (() => {
        const modalPronoun =
          modalPronounOverride || inferPronoun(previewCustomerModal.tenKh);
        const modalMessageText = activeCustomSection
          ? buildCustomCareMessage(
              activeCustomSection.messageTemplate,
              previewCustomerModal,
              modalPronoun
            )
          : buildBirthdayMessage(previewCustomerModal, modalPronoun);
        return (
          <div
            className="fixed inset-0 z-50 bg-[#0f172a]/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setPreviewCustomerModal(null)}
          >
            <div
              className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl bg-[#f8fafc] border border-[#dce4ef] shadow-2xl max-h-[90vh] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-3.5 sm:py-4 bg-[#eff6ff] border-b border-[#e2e8f0]">
                <div className="min-w-0">
                  <p className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#64748b]">
                    {previewCustomerModal.maKh}
                    {previewCustomerModal.ngaySinh
                      ? isCustomSection
                        ? ` · ${previewCustomerModal.ngaySinh}`
                        : ` · SINH NHẬT ${previewCustomerModal.ngaySinh}`
                      : ''}
                  </p>
                  <h3 className="mt-0.5 tracking-[-0.015em] text-[17px] sm:text-[19px] font-bold text-[#0f172a] uppercase leading-snug">
                    {previewCustomerModal.tenKh}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewCustomerModal(null)}
                  className="p-1.5 rounded-lg text-[#475569] hover:bg-[#e7dccd] cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3.5 sm:p-5 space-y-3 sm:space-y-3.5 overflow-y-auto">
                <div className="rounded-xl bg-white border border-[#e5ebf3] p-3 sm:p-3.5 space-y-1.5 text-[12px] sm:text-[12.5px] md:text-[13.5px]">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="inline-flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#0f172a] tabular-nums">
                        <Phone className="w-3.5 h-3.5 text-[#2563eb]" />
                        <a href={`tel:${previewCustomerModal.sdt}`}>
                          {previewCustomerModal.sdt}
                        </a>
                      </span>
                      {renderCopyPhoneBtn(
                        previewCustomerModal.sdt,
                        `modal-${previewCustomerModal.id}`
                      )}
                    </div>
                    {previewCustomerModal.cap && (
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          getTierBadgeStyle(previewCustomerModal.cap).pill
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            getTierBadgeStyle(previewCustomerModal.cap).dot
                          }`}
                        />
                        {previewCustomerModal.cap}
                      </span>
                    )}
                  </div>

                  <div className="flex items-start gap-2 text-[#475569]">
                    <MapPin className="w-3.5 h-3.5 text-[#64748b] mt-0.5 shrink-0" />
                    <span>{previewCustomerModal.diaChi || 'Chưa cập nhật địa chỉ'}</span>
                  </div>

                  <div className="flex items-center gap-2 text-[#475569]">
                    <Award className="w-3.5 h-3.5 text-[#64748b] shrink-0" />
                    <span>
                      DS tích lũy:{' '}
                      <strong className="text-[#2563eb] tabular-nums">
                        {formatCurrencyVND(previewCustomerModal.dsTichLuy)}
                      </strong>
                    </span>
                  </div>

                  {isCustomSection && previewCustomerModal.thongTinThem && (
                    <div className="pt-1 text-[12px] text-[#475569]">
                      <span className="font-semibold text-[#334155]">Thông tin thêm: </span>
                      {previewCustomerModal.thongTinThem}
                    </div>
                  )}
                </div>

                {isCustomSection && (
                  <div className="rounded-xl bg-white border border-[#e5ebf3] p-3">
                    <label className="block text-[11px] font-bold text-[#334155] mb-1">
                      Ghi chú chăm sóc
                    </label>
                    <input
                      type="text"
                      value={previewCustomerModal.ghiChu || ''}
                      onChange={(e) =>
                        setPreviewCustomerModal((prev) =>
                          prev ? { ...prev, ghiChu: e.target.value } : null
                        )
                      }
                      onBlur={(e) =>
                        void handleUpdateCustomFields(previewCustomerModal, {
                          ghiChu: e.target.value.trim(),
                        })
                      }
                      placeholder="Nhập ghi chú nhanh (tự lưu khi rời ô)..."
                      className="w-full rounded-lg border border-[#dce4ef] bg-[#f8fafc] px-2.5 py-1.5 text-[12.5px] text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <div className="inline-flex items-center gap-1 rounded-lg bg-[#eff6ff] p-0.5 border border-[#e2e8f0]">
                      <button
                        type="button"
                        onClick={() => setModalPronounOverride('chị')}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                          modalPronoun === 'chị'
                            ? 'bg-[#2563eb] text-white'
                            : 'text-[#475569] hover:text-[#0f172a]'
                        }`}
                      >
                        Xưng Chị
                      </button>
                      <button
                        type="button"
                        onClick={() => setModalPronounOverride('anh')}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                          modalPronoun === 'anh'
                            ? 'bg-[#2563eb] text-white'
                            : 'text-[#475569] hover:text-[#0f172a]'
                        }`}
                      >
                        Xưng Anh
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyMessage(modalMessageText)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] px-2.5 py-1 text-[11.5px] font-semibold text-white cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Sao chép tin</span>
                    </button>
                  </div>
                  <textarea
                    readOnly
                    rows={7}
                    value={modalMessageText}
                    onClick={(e) => {
                      e.currentTarget.focus();
                      e.currentTarget.select();
                    }}
                    className="w-full rounded-xl bg-white border border-[#e5ebf3] p-2.5 sm:p-3 text-[12px] sm:text-[12.5px] leading-relaxed text-[#2a2018] resize-none focus:outline-none"
                  />
                </div>
              </div>

              <div className="px-3.5 sm:px-5 py-3 sm:py-3.5 bg-[#eff6ff] border-t border-[#e2e8f0] flex items-center justify-between gap-2">
                {isAdmin ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const target = previewCustomerModal;
                        setPreviewCustomerModal(null);
                        openEditModal(target);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-[#e3d7c8] px-3 py-2 text-[12px] sm:text-[12.5px] font-semibold text-[#4a3b2e] hover:bg-[#f8fafc] cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Sửa</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const target = previewCustomerModal;
                        setPreviewCustomerModal(null);
                        setDeleteTarget(target);
                      }}
                      aria-label={`Xóa ${previewCustomerModal.tenKh}`}
                      title="Xóa khách hàng"
                      className="inline-flex items-center justify-center rounded-xl bg-white border border-[#fecaca] px-2.5 py-2 text-[#dc2626] hover:bg-[#fef2f2] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <span />
                )}

                <button
                  type="button"
                  onClick={() => handleToggleCared(previewCustomerModal)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 sm:px-4 py-2 text-[12px] sm:text-[12.5px] font-bold transition-colors cursor-pointer ${
                    previewCustomerModal.daChamSoc
                      ? 'bg-[#e8f5ee] text-[#156d3e] border border-[#bfe0cd] hover:bg-[#dcfce7]'
                      : 'border-[1.5px] border-[#d97706]/65 bg-[#fffbeb] hover:bg-[#fef3c7] text-[#92400e]'
                  }`}
                >
                  {previewCustomerModal.daChamSoc ? (
                    <Check className="w-4 h-4 shrink-0" />
                  ) : (
                    <Square className="w-4 h-4 text-[#d97706] shrink-0" strokeWidth={2.2} />
                  )}
                  <span>
                    {previewCustomerModal.daChamSoc
                      ? 'Đã CS (Hoàn tác)'
                      : 'Xác nhận đã CS'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Add / Edit Customer Modal */}
      {formModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0f172a]/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setFormModalOpen(false)}
        >
          <div
            className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl bg-[#f8fafc] border border-[#dce4ef] shadow-2xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 sm:px-5 py-4 bg-[#eff6ff] border-b border-[#e2e8f0]">
              <h3 className="tracking-[-0.015em] text-[18px] sm:text-[20px] font-bold text-[#0f172a]">
                {editingCustomer
                  ? 'Chỉnh sửa khách hàng'
                  : activeCustomSection
                  ? `Thêm khách vào "${activeCustomSection.name}"`
                  : 'Thêm khách hàng sinh nhật'}
              </h3>
              <button
                type="button"
                onClick={() => setFormModalOpen(false)}
                className="p-1.5 rounded-lg text-[#475569] hover:bg-[#e7dccd] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSubmitForm}
              className="p-4 sm:p-5 space-y-3.5 overflow-y-auto"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11.5px] font-bold text-[#334155] mb-1">
                    Mã khách hàng
                  </label>
                  <input
                    type="text"
                    value={formState.maKh}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, maKh: e.target.value }))
                    }
                    placeholder="KH1380001"
                    className="w-full rounded-xl bg-white border border-[#dce4ef] px-3 py-2 text-[13px] font-mono-code text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11.5px] font-bold text-[#334155] mb-1">
                    Hạng thẻ
                  </label>
                  <select
                    value={formState.cap}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        cap: e.target.value as CustomerTier,
                      }))
                    }
                    className="w-full rounded-xl bg-white border border-[#dce4ef] px-3 py-2 text-[13px] text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                  >
                    <option value="">Chưa phân hạng</option>
                    <option value="KH Thân thiết">KH Thân thiết</option>
                    <option value="Thẻ Gold">Thẻ Gold</option>
                    <option value="Thẻ Platinum">Thẻ Platinum</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11.5px] font-bold text-[#334155] mb-1">
                  Tên khách hàng *
                </label>
                <input
                  type="text"
                  required
                  value={formState.tenKh}
                  onChange={(e) =>
                    setFormState((s) => ({ ...s, tenKh: e.target.value }))
                  }
                  placeholder="NGUYỄN THỊ MINH ANH"
                  className="w-full rounded-xl bg-white border border-[#dce4ef] px-3 py-2 text-[13px] text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11.5px] font-bold text-[#334155] mb-1">
                    Số điện thoại *
                  </label>
                  <input
                    type="tel"
                    required
                    value={formState.sdt}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, sdt: e.target.value }))
                    }
                    placeholder="0905xxxxxx"
                    className="w-full rounded-xl bg-white border border-[#dce4ef] px-3 py-2 text-[13px] tabular-nums text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11.5px] font-bold text-[#334155] mb-1">
                    {isCustomSection ? 'Ngày (tùy chọn)' : 'Ngày sinh *'}
                  </label>
                  <input
                    type="date"
                    required={!isCustomSection}
                    value={formState.ngaySinhInput}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, ngaySinhInput: e.target.value }))
                    }
                    className="w-full rounded-xl bg-white border border-[#dce4ef] px-3 py-2 text-[13px] tabular-nums text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11.5px] font-bold text-[#334155] mb-1">
                  Doanh số tích lũy (VNĐ)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formState.dsTichLuy}
                  onChange={(e) =>
                    setFormState((s) => ({ ...s, dsTichLuy: e.target.value }))
                  }
                  placeholder="2500000"
                  className="w-full rounded-xl bg-white border border-[#dce4ef] px-3 py-2 text-[13px] tabular-nums text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11.5px] font-bold text-[#334155] mb-1">
                  Địa chỉ
                </label>
                <input
                  type="text"
                  value={formState.diaChi}
                  onChange={(e) =>
                    setFormState((s) => ({ ...s, diaChi: e.target.value }))
                  }
                  placeholder="Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa"
                  className="w-full rounded-xl bg-white border border-[#dce4ef] px-3 py-2 text-[13px] text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                />
              </div>

              {isCustomSection && (
                <div>
                  <label className="block text-[11.5px] font-bold text-[#334155] mb-1">
                    Ghi chú
                  </label>
                  <input
                    type="text"
                    value={formState.ghiChu}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, ghiChu: e.target.value }))
                    }
                    placeholder="Ghi chú chăm sóc..."
                    className="w-full rounded-xl bg-white border border-[#dce4ef] px-3 py-2 text-[13px] text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                  />
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setFormModalOpen(false)}
                  className="rounded-xl border border-[#dce4ef] bg-white hover:bg-[#eff6ff] px-4 py-2 text-[13px] font-semibold text-[#334155] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 px-5 py-2 text-[13px] font-semibold text-white shadow-xs cursor-pointer"
                >
                  {isSaving
                    ? 'Đang lưu...'
                    : editingCustomer
                    ? 'Lưu thay đổi'
                    : 'Thêm khách hàng'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Attachment / Excel Customer Upload Modal */}
      {canImportExcel && importModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0f172a]/50 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
          onClick={() => !importUploading && setImportModalOpen(false)}
        >
          <div
            className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl bg-[#f8fafc] border border-[#dce4ef] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-[#dce4ef] bg-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-[#2563eb] text-white shrink-0">
                  <FileSpreadsheet className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-[16px] md:text-[18px] font-extrabold text-[#0f172a] leading-tight">
                    {activeCustomSection
                      ? `Đính kèm Excel vào "${activeCustomSection.name}"`
                      : 'Đính kèm dữ liệu khách hàng'}
                  </h3>
                  <p className="text-[12px] text-[#475569] truncate">
                    Tải file Excel (.xlsx, .xls) hoặc CSV để cập nhật danh sách chăm sóc lên đám mây
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={importUploading}
                onClick={() => setImportModalOpen(false)}
                aria-label="Đóng"
                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#475569] hover:bg-[#eff6ff] hover:text-[#0f172a] disabled:opacity-40 cursor-pointer shrink-0"
              >
                <X className="w-4.5 h-4.5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
              <input
                ref={importFileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.ods"
                className="hidden"
                onChange={(e) => void handleAttachmentFileChange(e)}
              />

              {/* File Dropzone */}
              <div className="rounded-2xl border-2 border-dashed border-[#d6c2a8] bg-white p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-[#eff6ff] border border-[#dce4ef] text-[#2563eb] shrink-0">
                    {importParsing ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      <Paperclip className="w-5 h-5" />
                    )}
                  </span>
                  <div className="min-w-0 text-center sm:text-left">
                    <p className="text-[13.5px] md:text-[15px] font-bold text-[#0f172a] truncate">
                      {importResult
                        ? `Đã chọn: ${importResult.fileName}`
                        : 'Chọn file danh sách khách hàng (Excel / CSV)'}
                    </p>
                    <p className="text-[12px] text-[#475569] mt-0.5">
                      {importResult
                        ? `Nhận diện ${importResult.customers.length.toLocaleString('vi-VN')} khách hàng hợp lệ${
                            importResult.skippedRows > 0
                              ? ` · bỏ qua ${importResult.skippedRows} dòng trống/tiêu đề`
                              : ''
                          }`
                        : isCustomSection
                        ? 'Tự động nhận diện cột: Mã KH, Tên KH, SĐT, Ngày, Địa chỉ, DS tích lũy, Hạng thẻ, Ghi chú'
                        : 'Tự động nhận diện cột: Mã KH, Tên KH, SĐT, Ngày sinh, Địa chỉ, DS tích lũy, Hạng thẻ'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={importParsing || importUploading}
                  onClick={() => importFileInputRef.current?.click()}
                  className="min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] active:scale-[0.98] disabled:opacity-60 px-4 py-2 text-[13px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Upload className="w-4 h-4" />
                  <span>{importResult ? 'Chọn file khác' : 'Chọn file'}</span>
                </button>
              </div>

              {importResult && importResult.customers.length > 0 && (
                <>
                  {/* Auto-Replace Notice */}
                  <div className="rounded-xl border border-[#fecaca] bg-[#fef2f2] p-3.5">
                    <div className="flex items-start gap-2.5">
                      <CheckCircle2 className="w-4 h-4 text-[#dc2626] shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="text-[13px] font-bold text-[#991b1b]">
                          Tự động xóa dữ liệu cũ &amp; thay thế bằng file mới
                        </p>
                        <p className="mt-1 text-[12px] text-[#7f1d1d] leading-relaxed">
                          Khi xác nhận tải lên, toàn bộ{' '}
                          <span className="font-bold">{activeCustomers.length}</span> khách hàng cũ trong mục{' '}
                          <span className="font-bold">
                            {activeCustomSection ? activeCustomSection.name : 'Chăm sóc sinh nhật'}
                          </span>{' '}
                          sẽ được thay thế hoàn toàn bằng{' '}
                          <span className="font-bold">{importResult.customers.length}</span> khách hàng từ file mới.
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Preview Sample Table */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[12px] text-[#475569]">
                      <span className="font-bold text-[#0f172a]">
                        Xem trước dữ liệu ({Math.min(8, importResult.customers.length)}/{importResult.customers.length} khách hàng)
                      </span>
                      <span>Lưu trực tiếp trên thiết bị &amp; đám mây</span>
                    </div>
                    <div className="rounded-xl border border-[#dce4ef] bg-white overflow-x-auto">
                      <table className="w-full min-w-[620px] text-left border-collapse text-[12px]">
                        <thead>
                          <tr className="bg-[#f8fafc] border-b border-[#dce4ef] text-[10.5px] font-bold uppercase text-[#334155]">
                            <th className="py-2 px-2.5">Mã KH</th>
                            <th className="py-2 px-2.5">Tên khách hàng</th>
                            <th className="py-2 px-2.5">SĐT</th>
                            <th className="py-2 px-2.5">{isCustomSection ? 'Ngày' : 'Ngày sinh'}</th>
                            <th className="py-2 px-2.5">Hạng thẻ</th>
                            <th className="py-2 px-2.5 text-right">DS tích lũy</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#f1e9de]">
                          {importResult.customers.slice(0, 8).map((c) => (
                            <tr key={c.id}>
                              <td className="py-2 px-2.5 font-mono-code text-[#475569] whitespace-nowrap">
                                {c.maKh || '—'}
                              </td>
                              <td className="py-2 px-2.5 font-semibold text-[#0f172a]">
                                {c.tenKh}
                              </td>
                              <td className="py-2 px-2.5 tabular-nums text-[#1e293b] whitespace-nowrap">
                                {c.sdt || '—'}
                              </td>
                              <td className="py-2 px-2.5 tabular-nums text-[#1e293b] whitespace-nowrap">
                                {c.ngaySinh || '—'}
                              </td>
                              <td className="py-2 px-2.5 whitespace-nowrap text-[#334155]">
                                {c.cap || '—'}
                              </td>
                              <td className="py-2 px-2.5 text-right tabular-nums font-semibold text-[#2563eb] whitespace-nowrap">
                                {formatCurrencyVND(c.dsTichLuy)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-[#dce4ef] bg-white flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={importUploading}
                onClick={() => setImportModalOpen(false)}
                className="min-h-[38px] rounded-xl border border-[#dce4ef] bg-white hover:bg-[#eff6ff] disabled:opacity-50 px-4 py-2 text-[13px] font-semibold text-[#334155] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={!importResult || importResult.customers.length === 0 || importUploading}
                onClick={() => void handleConfirmImportCustomers()}
                className="min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 px-4.5 py-2 text-[13px] font-bold text-white shadow-xs cursor-pointer"
              >
                {importUploading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang tải lên...</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" />
                    <span>
                      {importResult
                        ? `Tải lên ${importResult.customers.length} khách hàng`
                        : 'Chọn file trước'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Custom Customer Care Section Modal */}
      <CustomCareSectionModal
        open={sectionModalState.open}
        mode={sectionModalState.mode}
        initialSection={sectionModalState.target}
        isSubmitting={sectionMutationBusy}
        onClose={() =>
          setSectionModalState((prev) => ({ ...prev, open: false }))
        }
        onSubmitCreate={handleCreateCustomSectionSubmit}
        onSubmitEdit={handleEditCustomSectionSubmit}
        onNotify={onNotify}
      />

      {/* Delete Custom Section Confirmation Modal */}
      {deleteSectionTarget && (
        <div
          className="fixed inset-0 z-50 bg-[#0f172a]/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => !sectionMutationBusy && setDeleteSectionTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white border border-[#e5ebf3] p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="tracking-[-0.015em] text-[18px] font-bold text-[#0f172a]">
              Xác nhận xóa mục chăm sóc
            </h3>
            <p className="mt-2 text-[13px] text-[#475569] leading-relaxed">
              Bạn có chắc chắn muốn xóa mục{' '}
              <strong className="text-[#0f172a]">{deleteSectionTarget.name}</strong> cùng toàn bộ{' '}
              <strong className="text-[#dc2626]">{deleteSectionTarget.totalCount}</strong> khách hàng bên trong không?
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={sectionMutationBusy}
                onClick={() => setDeleteSectionTarget(null)}
                className="rounded-xl border border-[#dce4ef] bg-white hover:bg-[#eff6ff] px-4 py-2 text-[13px] font-semibold text-[#334155] cursor-pointer disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={sectionMutationBusy}
                onClick={() => void handleConfirmDeleteSection()}
                className="rounded-xl bg-[#dc2626] hover:bg-[#b91c1c] disabled:opacity-60 px-4 py-2 text-[13px] font-semibold text-white cursor-pointer"
              >
                {sectionMutationBusy ? 'Đang xóa...' : 'Xóa mục'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Customer Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-[#0f172a]/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white border border-[#e5ebf3] p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="tracking-[-0.015em] text-[18px] font-bold text-[#0f172a]">
              Xác nhận xóa khách hàng
            </h3>
            <p className="mt-2 text-[13px] text-[#475569] leading-relaxed">
              Bạn có chắc chắn muốn xóa{' '}
              <strong className="text-[#0f172a]">{deleteTarget.tenKh}</strong> (
              {deleteTarget.maKh}) khỏi danh sách{' '}
              {activeCustomSection ? activeCustomSection.name : 'chăm sóc sinh nhật'} không?
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl border border-[#dce4ef] bg-white hover:bg-[#eff6ff] px-4 py-2 text-[13px] font-semibold text-[#334155] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={handleConfirmDelete}
                className="rounded-xl bg-[#dc2626] hover:bg-[#b91c1c] disabled:opacity-60 px-4 py-2 text-[13px] font-semibold text-white cursor-pointer"
              >
                {isSaving ? 'Đang xóa...' : 'Xóa khách hàng'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
