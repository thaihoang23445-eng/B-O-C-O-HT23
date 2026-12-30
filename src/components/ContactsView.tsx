import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  Loader2,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Search,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import type { AuthUser } from '../types/auth';
import type {
  DepartmentCategory,
  DepartmentContactGroup,
  DepartmentContactItem,
  ShippingContactItem,
  ShippingHighlight,
  StoreContactsData,
} from '../types/contacts';
import {
  extractFirstEmail,
  extractFirstPhoneNumber,
  resolveDepartmentCategory,
} from '../data/contactsData';
import {
  readCachedStoreContacts,
  saveStoreContacts,
  subscribeStoreContacts,
} from '../services/contactsApi';
import { formatCloudSyncError } from '../firebase';
import type { NotificationFocusRequest } from '../services/activityNotificationApi';

interface ContactsViewProps {
  currentUser: AuthUser;
  canManageContacts: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
  focusRequest?: NotificationFocusRequest | null;
}

type RegionFilter = 'all' | 'MIỀN NAM' | 'MIỀN TRUNG' | 'MIỀN BẮC';
type MobileSectionView = 'shipping' | 'departments';

interface ShippingFormState {
  id: string | null;
  phone: string;
  internalPhone: string;
  code: string;
  contactPerson: string;
  city: string;
  region: string;
  detail: string;
  highlight: ShippingHighlight;
}

interface DepartmentFormState {
  id: string | null;
  group: DepartmentContactGroup;
  department: string;
  contactName: string;
  contactInfo: string;
  address: string;
}

const REGION_PRESETS = ['MIỀN NAM', 'MIỀN TRUNG', 'MIỀN BẮC', ''] as const;

const REGION_ORDER: Record<string, number> = {
  'MIỀN NAM': 0,
  'MIỀN TRUNG': 1,
  'MIỀN BẮC': 2,
};

const DEPARTMENT_CATEGORIES: Array<{
  id: DepartmentCategory;
  label: string;
  headerClass: string;
  deptCellClass: string;
}> = [
  {
    id: 'hr',
    label: 'Nhân sự',
    headerClass: 'bg-[#dbeafe] text-[#1e3a8a]',
    deptCellClass: 'bg-[#eff6ff] text-[#0f172a]',
  },
  {
    id: 'merchandise',
    label: 'Hàng hóa',
    headerClass: 'bg-[#fef3c7] text-[#92400e]',
    deptCellClass: 'bg-[#fffbeb] text-[#0f172a]',
  },
  {
    id: 'accounting',
    label: 'Kế toán',
    headerClass: 'bg-[#dcfce7] text-[#166534]',
    deptCellClass: 'bg-[#f0fdf4] text-[#0f172a]',
  },
  {
    id: 'it',
    label: 'IT',
    headerClass: 'bg-[#ede9fe] text-[#5b21b6]',
    deptCellClass: 'bg-[#f5f3ff] text-[#0f172a]',
  },
];

function resolveInternalShippingCategory(item: ShippingContactItem): DepartmentCategory {
  const haystack = `${item.code} ${item.city} ${item.detail}`.toUpperCase();
  if (haystack.includes('NHÂN SỰ')) return 'hr';
  if (
    haystack.includes('CHỨNG TỪ') ||
    haystack.includes('KẾ TOÁN') ||
    haystack.includes('PHIẾU CHI') ||
    haystack.includes('BẢO VỆ') ||
    haystack.includes('BẢNG KÊ') ||
    haystack.includes('CÀ THẺ')
  ) {
    return 'accounting';
  }
  if (haystack.includes('PHẦN MỀM') || /\b(IT|BI)\b/.test(haystack)) return 'it';
  return 'merchandise';
}

function parseInternalShippingDetail(
  detail: string,
  phoneFallback?: string
): { contactName: string; phone: string; address: string } {
  const raw = detail.trim();
  const phoneRegex = /(?:\+84|0)(?:[\s.\-]?\d){8,10}/;
  const match = phoneRegex.exec(raw);
  if (match && typeof match.index === 'number') {
    const before = raw
      .slice(0, match.index)
      .replace(/[\s\-–:,]+$/g, '')
      .trim();
    const after = raw
      .slice(match.index + match[0].length)
      .replace(/^[\s\-–:,]+/g, '')
      .trim();
    const digits = match[0].replace(/\D/g, '');
    const phone =
      digits.length >= 9 && digits.length <= 12
        ? digits
        : extractFirstPhoneNumber(phoneFallback);
    return {
      contactName: before,
      phone,
      address: after,
    };
  }
  return {
    contactName: '',
    phone: extractFirstPhoneNumber(phoneFallback),
    address: raw,
  };
}

type UnifiedContactEntry =
  | {
      kind: 'department';
      id: string;
      departmentLabel: string;
      item: DepartmentContactItem;
    }
  | {
      kind: 'shipping';
      id: string;
      departmentLabel: string;
      item: ShippingContactItem;
    };

function normalizeGroupKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toUpperCase();
}

function groupStoresByRegionAndCity(items: ShippingContactItem[]): ShippingContactItem[] {
  const regionBuckets = new Map<string, ShippingContactItem[]>();
  for (const item of items) {
    const rKey = normalizeGroupKey(item.region);
    const bucket = regionBuckets.get(rKey);
    if (bucket) {
      bucket.push(item);
    } else {
      regionBuckets.set(rKey, [item]);
    }
  }

  const sortedRegionKeys = Array.from(regionBuckets.keys()).sort((a, b) => {
    const rankA = REGION_ORDER[a] ?? 99;
    const rankB = REGION_ORDER[b] ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    return 0;
  });

  const result: ShippingContactItem[] = [];
  for (const rKey of sortedRegionKeys) {
    const regionItems = regionBuckets.get(rKey) ?? [];
    const cityBuckets = new Map<string, ShippingContactItem[]>();
    for (const item of regionItems) {
      const cKey = normalizeGroupKey(item.city);
      const cBucket = cityBuckets.get(cKey);
      if (cBucket) {
        cBucket.push(item);
      } else {
        cityBuckets.set(cKey, [item]);
      }
    }
    for (const cItems of cityBuckets.values()) {
      result.push(...cItems);
    }
  }
  return result;
}

function computeRowSpans<T>(items: T[], getKey: (item: T) => string): number[] {
  const spans = new Array<number>(items.length).fill(1);
  let i = 0;
  while (i < items.length) {
    const key = getKey(items[i]).trim();
    if (!key) {
      spans[i] = 1;
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < items.length && getKey(items[j]).trim() === key) {
      spans[j] = 0;
      j += 1;
    }
    spans[i] = j - i;
    i = j;
  }
  return spans;
}

export const ContactsView: React.FC<ContactsViewProps> = ({
  currentUser,
  canManageContacts,
  onNotify,
  focusRequest,
}) => {
  const [contactsData, setContactsData] = useState<StoreContactsData>(() =>
    readCachedStoreContacts()
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [regionFilter, setRegionFilter] = useState<RegionFilter>('all');
  const [mobileSection, setMobileSection] = useState<MobileSectionView>('shipping');

  useEffect(() => {
    if (!focusRequest || focusRequest.module !== 'contacts') return;
    setRegionFilter('all');
    if (focusRequest.target.searchQuery) {
      setSearchQuery(focusRequest.target.searchQuery);
    }
  }, [focusRequest?.token]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Modals
  const [shippingModal, setShippingModal] = useState<ShippingFormState | null>(null);
  const [departmentModal, setDepartmentModal] = useState<DepartmentFormState | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{
    kind: 'shipping' | 'department';
    id: string;
    label: string;
  } | null>(null);

  useEffect(() => {
    const unsub = subscribeStoreContacts(
      (data) => {
        setContactsData(data);
      },
      () => {
        // Keep cached/default contacts silently when offline
      }
    );
    return () => unsub();
  }, []);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const storeContacts = useMemo(
    () =>
      groupStoresByRegionAndCity(
        contactsData.shippingContacts.filter((item) => item.region.trim() !== '')
      ),
    [contactsData.shippingContacts]
  );

  const internalShippingContacts = useMemo(
    () => contactsData.shippingContacts.filter((item) => item.region.trim() === ''),
    [contactsData.shippingContacts]
  );

  const filteredStores = useMemo(() => {
    return storeContacts.filter((item) => {
      if (regionFilter !== 'all') {
        if (normalizeGroupKey(item.region) !== regionFilter) return false;
      }

      if (!normalizedQuery) return true;
      const haystack = `${item.phone} ${item.internalPhone || ''} ${item.code} ${item.contactPerson || ''} ${item.city} ${item.region} ${item.detail}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [storeContacts, regionFilter, normalizedQuery]);

  const filteredInternalShipping = useMemo(() => {
    if (!normalizedQuery) return internalShippingContacts;
    return internalShippingContacts.filter((item) => {
      const haystack = `${item.phone} ${item.code} ${item.city} ${item.detail}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [internalShippingContacts, normalizedQuery]);

  const filteredDepartments = useMemo(() => {
    if (!normalizedQuery) return contactsData.departmentContacts;
    return contactsData.departmentContacts.filter((item) => {
      const haystack = `${item.department} ${item.contactName} ${item.contactInfo} ${item.address || ''}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [contactsData.departmentContacts, normalizedQuery]);

  const unifiedDepartmentRows = useMemo(() => {
    const buckets: Record<DepartmentCategory, UnifiedContactEntry[]> = {
      hr: [],
      merchandise: [],
      accounting: [],
      it: [],
    };
    for (const item of filteredDepartments) {
      buckets[resolveDepartmentCategory(item)].push({
        kind: 'department',
        id: item.id,
        departmentLabel: item.department,
        item,
      });
    }
    for (const item of filteredInternalShipping) {
      buckets[resolveInternalShippingCategory(item)].push({
        kind: 'shipping',
        id: item.id,
        departmentLabel: item.city ? `${item.code} (${item.city})` : item.code,
        item,
      });
    }
    const sections = DEPARTMENT_CATEGORIES.map((cat) => {
      // Group matching department names contiguously inside each category
      const byDept = new Map<string, UnifiedContactEntry[]>();
      for (const entry of buckets[cat.id]) {
        const key = normalizeGroupKey(entry.departmentLabel);
        const list = byDept.get(key);
        if (list) list.push(entry);
        else byDept.set(key, [entry]);
      }
      const items: UnifiedContactEntry[] = [];
      for (const list of byDept.values()) items.push(...list);
      return { ...cat, items };
    });
    return {
      sections,
      totalCount: filteredDepartments.length + filteredInternalShipping.length,
    };
  }, [filteredDepartments, filteredInternalShipping]);

  const shippingCitySpans = useMemo(
    () =>
      computeRowSpans(filteredStores, (it) => {
        const cityKey = normalizeGroupKey(it.city);
        return cityKey ? `${normalizeGroupKey(it.region)}::${cityKey}` : '';
      }),
    [filteredStores]
  );

  const shippingRegionSpans = useMemo(
    () => computeRowSpans(filteredStores, (it) => normalizeGroupKey(it.region)),
    [filteredStores]
  );

  const handleCopyText = async (id: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onNotify('success', `Đã sao chép ${label}.`);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      onNotify('error', 'Không thể sao chép vào bộ nhớ tạm.');
    }
  };

  const openAddShipping = () => {
    setShippingModal({
      id: null,
      phone: '',
      internalPhone: '',
      code: '',
      contactPerson: '',
      city: '',
      region: regionFilter === 'all' ? 'MIỀN NAM' : regionFilter,
      detail: '',
      highlight: 'none',
    });
  };

  const openEditShipping = (item: ShippingContactItem) => {
    setShippingModal({
      id: item.id,
      phone: item.phone,
      internalPhone: item.internalPhone || '',
      code: item.code,
      contactPerson: item.contactPerson || '',
      city: item.city,
      region: item.region,
      detail: item.detail,
      highlight: item.highlight,
    });
  };

  const handleSaveShippingForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shippingModal || !canManageContacts) return;
    const code = shippingModal.code.trim();
    const detail = shippingModal.detail.trim();
    if (!code || !detail) {
      onNotify('error', 'Vui lòng nhập đầy đủ Mã/Mục và Thông tin địa chỉ gửi hàng.');
      return;
    }

    setIsSaving(true);
    try {
      const isEdit = Boolean(shippingModal.id);
      const entryId =
        shippingModal.id ||
        `ship_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const entry: ShippingContactItem = {
        id: entryId,
        phone: shippingModal.phone.trim(),
        internalPhone: shippingModal.internalPhone.trim(),
        code,
        contactPerson: shippingModal.contactPerson.trim(),
        city: shippingModal.city.trim(),
        region: shippingModal.region.trim(),
        detail,
        highlight: shippingModal.highlight,
      };

      const saved = await saveStoreContacts(
        (current) => {
          const updated = isEdit
            ? current.shippingContacts.map((it) => (it.id === entryId ? entry : it))
            : [...current.shippingContacts, entry];
          const internalRows = updated.filter((it) => it.region.trim() === '');
          const storeRows = groupStoresByRegionAndCity(
            updated.filter((it) => it.region.trim() !== '')
          );
          return {
            shippingContacts: [...internalRows, ...storeRows],
            departmentContacts: current.departmentContacts,
          };
        },
        { code: currentUser.code, name: currentUser.name },
        {
          actionText: isEdit
            ? `đã cập nhật liên hệ "${code}"`
            : `đã thêm liên hệ "${code}"`,
          detail: detail.slice(0, 120),
        }
      );
      setContactsData(saved);
      setShippingModal(null);
      onNotify(
        'success',
        isEdit ? `Đã cập nhật mục "${code}".` : `Đã thêm mục "${code}".`
      );
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể lưu thông tin liên hệ.'));
    } finally {
      setIsSaving(false);
    }
  };

  const openAddDepartment = () => {
    setDepartmentModal({
      id: null,
      group: 'hr',
      department: '',
      contactName: '',
      contactInfo: '',
      address: '',
    });
  };

  const openEditDepartment = (item: DepartmentContactItem) => {
    setDepartmentModal({
      id: item.id,
      group: resolveDepartmentCategory(item),
      department: item.department,
      contactName: item.contactName,
      contactInfo: item.contactInfo,
      address: item.address || '',
    });
  };

  const handleSaveDepartmentForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!departmentModal || !canManageContacts) return;
    const department = departmentModal.department.trim();
    if (!department) {
      onNotify('error', 'Vui lòng nhập tên bộ phận / hạng mục.');
      return;
    }

    setIsSaving(true);
    try {
      const isEdit = Boolean(departmentModal.id);
      const entryId =
        departmentModal.id ||
        `dept_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const entry: DepartmentContactItem = {
        id: entryId,
        group: departmentModal.group,
        department,
        contactName: departmentModal.contactName.trim(),
        contactInfo: departmentModal.contactInfo.trim(),
        address: departmentModal.address.trim(),
      };

      const saved = await saveStoreContacts(
        (current) => {
          const nextDepartments = isEdit
            ? current.departmentContacts.map((it) => (it.id === entryId ? entry : it))
            : [...current.departmentContacts, entry];
          return {
            shippingContacts: current.shippingContacts,
            departmentContacts: nextDepartments,
          };
        },
        { code: currentUser.code, name: currentUser.name },
        {
          actionText: isEdit
            ? `đã cập nhật liên hệ bộ phận "${department}"`
            : `đã thêm liên hệ bộ phận "${department}"`,
          detail: `${entry.contactName} ${entry.contactInfo}`.trim().slice(0, 120),
        }
      );
      setContactsData(saved);
      setDepartmentModal(null);
      onNotify(
        'success',
        isEdit ? `Đã cập nhật bộ phận "${department}".` : `Đã thêm bộ phận "${department}".`
      );
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể lưu thông tin bộ phận.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteConfirm || !canManageContacts) return;
    setIsSaving(true);
    try {
      const target = deleteConfirm;
      const saved = await saveStoreContacts(
        (current) => ({
          shippingContacts:
            target.kind === 'shipping'
              ? current.shippingContacts.filter((it) => it.id !== target.id)
              : current.shippingContacts,
          departmentContacts:
            target.kind === 'department'
              ? current.departmentContacts.filter((it) => it.id !== target.id)
              : current.departmentContacts,
        }),
        { code: currentUser.code, name: currentUser.name },
        {
          actionText: `đã xóa liên hệ "${target.label}"`,
          detail: target.kind === 'shipping' ? 'Danh sách cửa hàng / Gửi hàng' : 'Danh sách các bộ phận',
        }
      );
      setContactsData(saved);
      setDeleteConfirm(null);
      onNotify('success', `Đã xóa "${target.label}".`);
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể xóa mục liên hệ này.'));
    } finally {
      setIsSaving(false);
    }
  };

  const renderMobileGroupedDeptRows = (
    entries: UnifiedContactEntry[],
    deptCellClass: string
  ) => {
    const groups: Array<{ department: string; items: UnifiedContactEntry[] }> = [];
    for (const entry of entries) {
      const deptKey = normalizeGroupKey(entry.departmentLabel);
      const last = groups[groups.length - 1];
      if (last && normalizeGroupKey(last.department) === deptKey && deptKey !== '') {
        last.items.push(entry);
      } else {
        groups.push({ department: entry.departmentLabel, items: [entry] });
      }
    }

    return groups.map((group, gIdx) => (
      <div
        key={`${group.department}-${gIdx}`}
        className="border-b border-[#cbd5e1]/80 last:border-b-0"
      >
        <div
          className={`px-2.5 py-1 text-[11px] font-extrabold tracking-[0.01em] border-b border-[#cbd5e1]/60 ${deptCellClass}`}
        >
          {group.department}
        </div>
        <div className="divide-y divide-[#e2e8f0]/80">
          {group.items.map((entry) => {
            if (entry.kind === 'shipping') {
              const row = entry.item;
              const isYellow = row.highlight === 'yellow';
              const isRed = row.highlight === 'red';
              const parsed = parseInternalShippingDetail(row.detail, row.phone);
              const phoneDigits = parsed.phone;
              const label = entry.departmentLabel;

              return (
                <div
                  key={row.id}
                  className={`px-2.5 py-1.5 flex items-start justify-between gap-2 ${
                    isYellow ? 'bg-[#fef08a]' : 'bg-white'
                  }`}
                >
                  <div className="min-w-0 flex-1 leading-[1.35]">
                    {parsed.contactName && (
                      <p
                        className={`text-[11.5px] break-words ${
                          isYellow || isRed
                            ? 'font-extrabold text-[#dc2626]'
                            : 'font-bold text-[#0f172a]'
                        }`}
                      >
                        {parsed.contactName}
                      </p>
                    )}
                    {phoneDigits && (
                      <div className="inline-flex items-center gap-1 mt-0.5">
                        <a
                          href={`tel:${phoneDigits}`}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-[#2563eb] tabular-nums"
                        >
                          <Phone className="w-3 h-3 shrink-0" />
                          <span>{phoneDigits}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(row.id, phoneDigits, `SĐT ${label}: ${phoneDigits}`)
                          }
                          title={`Sao chép SĐT ${phoneDigits}`}
                          aria-label={`Sao chép SĐT ${label}`}
                          className="w-5 h-5 rounded-md bg-[#f8fafc] active:bg-[#eff6ff] text-[#64748b] inline-flex items-center justify-center cursor-pointer shrink-0"
                        >
                          {copiedId === row.id ? (
                            <Check className="w-2.5 h-2.5 text-[#16a34a]" />
                          ) : (
                            <Copy className="w-2.5 h-2.5" />
                          )}
                        </button>
                      </div>
                    )}
                    {parsed.address && (
                      <p
                        className={`mt-0.5 text-[11px] leading-[1.35] break-words flex items-start gap-1 ${
                          isYellow || isRed
                            ? 'font-bold text-[#dc2626]'
                            : 'font-medium text-[#475569]'
                        }`}
                      >
                        <MapPin className="w-3 h-3 shrink-0 mt-0.5 opacity-80" />
                        <span>{parsed.address}</span>
                      </p>
                    )}
                  </div>
                  {canManageContacts && (
                    <div className="inline-flex items-center gap-0.5 shrink-0 -mr-1">
                      <button
                        type="button"
                        onClick={() => openEditShipping(row)}
                        title="Sửa dòng này"
                        aria-label={`Sửa ${label}`}
                        className="w-6.5 h-6.5 rounded-md active:bg-[#eff6ff] text-[#64748b] inline-flex items-center justify-center cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteConfirm({
                            kind: 'shipping',
                            id: row.id,
                            label: row.code,
                          })
                        }
                        title="Xóa dòng này"
                        aria-label={`Xóa ${label}`}
                        className="w-6.5 h-6.5 rounded-md active:bg-[#fff1f2] text-[#94a3b8] inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              );
            }

            const row = entry.item;
            const phoneDigits =
              extractFirstPhoneNumber(row.contactInfo) ||
              extractFirstPhoneNumber(row.contactName);
            const emailAddr =
              extractFirstEmail(row.contactName) || extractFirstEmail(row.contactInfo);

            return (
              <div
                key={row.id}
                className="px-2.5 py-1.5 bg-white flex items-start justify-between gap-2"
              >
                <div className="min-w-0 flex-1 leading-[1.35]">
                  <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[11.5px]">
                    {row.contactName && (
                      <span className="font-medium text-[#0f172a] break-words">
                        {row.contactName}
                      </span>
                    )}
                    {row.contactInfo && (
                      <span className="font-bold text-[#0f172a] tabular-nums break-words">
                        {row.contactInfo}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5">
                    {phoneDigits && (
                      <span className="inline-flex items-center gap-1">
                        <a
                          href={`tel:${phoneDigits}`}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-[#2563eb] tabular-nums"
                        >
                          <Phone className="w-3 h-3 shrink-0" />
                          <span>{phoneDigits}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText(
                              row.id,
                              phoneDigits,
                              `SĐT ${row.department}: ${phoneDigits}`
                            )
                          }
                          title={`Sao chép SĐT ${phoneDigits}`}
                          aria-label={`Sao chép SĐT ${row.department}`}
                          className="w-5 h-5 rounded-md bg-[#f8fafc] active:bg-[#eff6ff] text-[#64748b] inline-flex items-center justify-center cursor-pointer shrink-0"
                        >
                          {copiedId === row.id ? (
                            <Check className="w-2.5 h-2.5 text-[#16a34a]" />
                          ) : (
                            <Copy className="w-2.5 h-2.5" />
                          )}
                        </button>
                      </span>
                    )}
                    {emailAddr && (
                      <a
                        href={`mailto:${emailAddr}`}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563eb] hover:underline break-all"
                      >
                        <Mail className="w-3 h-3 shrink-0" />
                        <span>{emailAddr}</span>
                      </a>
                    )}
                  </div>
                  {row.address && (
                    <p className="mt-0.5 text-[11px] text-[#475569] leading-[1.35] break-words flex items-start gap-1">
                      <MapPin className="w-3 h-3 shrink-0 mt-0.5 text-[#64748b]" />
                      <span>{row.address}</span>
                    </p>
                  )}
                </div>
                {canManageContacts && (
                  <div className="inline-flex items-center gap-0.5 shrink-0 -mr-1">
                    <button
                      type="button"
                      onClick={() => openEditDepartment(row)}
                      title="Sửa dòng này"
                      aria-label={`Sửa ${row.department}`}
                      className="w-6.5 h-6.5 rounded-md active:bg-[#eff6ff] text-[#64748b] inline-flex items-center justify-center cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteConfirm({
                          kind: 'department',
                          id: row.id,
                          label: `${row.department}${row.contactName ? ` - ${row.contactName}` : ''}`,
                        })
                      }
                      title="Xóa dòng này"
                      aria-label={`Xóa ${row.department}`}
                      className="w-6.5 h-6.5 rounded-md active:bg-[#fff1f2] text-[#94a3b8] inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    ));
  };

  const renderUnifiedDepartmentTable = () => {
    const { sections } = unifiedDepartmentRows;
    const visibleSections = normalizedQuery
      ? sections.filter((sec) => sec.items.length > 0)
      : sections;

    return (
      <>
        {/* MOBILE COMPACT LIST (no horizontal scroll) */}
        <div className="md:hidden">
          {visibleSections.map((sec) => (
            <div key={sec.id} className="border-b border-[#cbd5e1]/80 last:border-b-0">
              <div
                className={`px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.03em] border-b border-[#cbd5e1]/70 flex items-center justify-between ${sec.headerClass}`}
              >
                <span>{sec.label}</span>
                <span className="tabular-nums opacity-80 font-bold">{sec.items.length}</span>
              </div>
              {sec.items.length === 0 ? (
                <div className="px-2.5 py-2 text-[11.5px] text-[#94a3b8] italic bg-white">
                  Chưa có liên hệ trong mục {sec.label}.
                </div>
              ) : (
                renderMobileGroupedDeptRows(sec.items, sec.deptCellClass)
              )}
            </div>
          ))}
        </div>

        {/* DESKTOP / TABLET TABLE */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full border-collapse text-[11.5px] sm:text-[12px]">
            <thead>
              <tr className="bg-[#f8fafc] border-b border-[#cbd5e1] text-[10.5px] font-bold text-[#475569]">
                <th className="px-1.5 py-2 text-center border-r border-[#cbd5e1]/80 w-[20%]">
                  Bộ phận
                </th>
                <th className="px-1.5 py-2 text-left border-r border-[#cbd5e1]/80 w-[24%]">
                  Người liên hệ
                </th>
                <th className="px-1.5 py-2 text-center border-r border-[#cbd5e1]/80 w-[23%] whitespace-nowrap">
                  SĐT / Ghi chú
                </th>
                <th className={`px-2 py-2 text-left ${canManageContacts ? 'border-r border-[#cbd5e1]/80' : ''}`}>
                  Địa chỉ
                </th>
                {canManageContacts && (
                  <th className="px-1.5 py-2 text-center whitespace-nowrap w-[1%]">
                    Thao tác
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {visibleSections.map((sec) => {
                const spans = computeRowSpans(sec.items, (it) =>
                  normalizeGroupKey(it.departmentLabel)
                );
                const colCount = canManageContacts ? 5 : 4;
                return (
                  <React.Fragment key={sec.id}>
                    <tr className={`border-b border-[#cbd5e1]/80 ${sec.headerClass}`}>
                      <td
                        colSpan={colCount}
                        className="px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.03em]"
                      >
                        <div className="flex items-center justify-between">
                          <span>{sec.label}</span>
                          <span className="tabular-nums opacity-80 font-bold">
                            {sec.items.length}
                          </span>
                        </div>
                      </td>
                    </tr>
                    {sec.items.length === 0 ? (
                      <tr className="border-b border-[#cbd5e1]/80 bg-white">
                        <td
                          colSpan={colCount}
                          className="px-3 py-2.5 text-center text-[12px] text-[#94a3b8] italic"
                        >
                          Chưa có liên hệ trong mục {sec.label}.
                        </td>
                      </tr>
                    ) : (
                      sec.items.map((entry, idx) => {
                        const span = spans[idx];

                        if (entry.kind === 'shipping') {
                          const row = entry.item;
                          const isYellow = row.highlight === 'yellow';
                          const isRed = row.highlight === 'red';
                          const parsed = parseInternalShippingDetail(row.detail, row.phone);
                          const phoneDigits = parsed.phone;
                          const label = entry.departmentLabel;

                          return (
                            <tr
                              key={row.id}
                              className={`border-b border-[#cbd5e1]/80 transition-colors ${
                                isYellow
                                  ? 'bg-[#fef08a] hover:bg-[#fde047]/80'
                                  : 'bg-white hover:bg-[#f8fafc]/80'
                              }`}
                            >
                              {span > 0 && (
                                <td
                                  rowSpan={span}
                                  className={`align-middle px-2 py-2 font-extrabold text-center border-r border-[#cbd5e1]/80 w-[19%] leading-snug ${
                                    isYellow
                                      ? 'bg-[#fef08a] text-[#dc2626]'
                                      : 'bg-[#fef2f2]/80 text-[#dc2626]'
                                  }`}
                                >
                                  <div>{row.code}</div>
                                  {row.city && (
                                    <div className="text-[11px] font-bold opacity-90 mt-0.5">
                                      {row.city}
                                    </div>
                                  )}
                                </td>
                              )}
                              <td
                                className={`px-2 py-2 text-left border-r border-[#cbd5e1]/80 w-[22%] leading-snug ${
                                  isYellow || isRed
                                    ? 'font-extrabold text-[#dc2626]'
                                    : 'font-semibold text-[#0f172a]'
                                }`}
                              >
                                <span className="break-words">
                                  {parsed.contactName || '—'}
                                </span>
                              </td>
                              <td className="px-2 py-2 text-center font-bold text-[#0f172a] border-r border-[#cbd5e1]/80 w-[21%] tabular-nums leading-snug">
                                {phoneDigits ? (
                                  <div className="flex flex-col items-center justify-center gap-1">
                                    <span className="font-bold">{phoneDigits}</span>
                                    <div className="inline-flex items-center justify-center gap-1">
                                      <a
                                        href={`tel:${phoneDigits}`}
                                        title={`Gọi ${phoneDigits}`}
                                        aria-label={`Gọi ${label}`}
                                        className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[#eff6ff] hover:bg-[#dbeafe] text-[#2563eb] transition-colors shrink-0"
                                      >
                                        <Phone className="w-3 h-3" />
                                      </a>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleCopyText(
                                            row.id,
                                            phoneDigits,
                                            `SĐT ${label}: ${phoneDigits}`
                                          )
                                        }
                                        title={`Sao chép SĐT ${phoneDigits}`}
                                        aria-label={`Sao chép SĐT ${label}`}
                                        className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[#f8fafc] hover:bg-[#eff6ff] text-[#64748b] hover:text-[#2563eb] transition-colors cursor-pointer shrink-0"
                                      >
                                        {copiedId === row.id ? (
                                          <Check className="w-3 h-3 text-[#16a34a]" />
                                        ) : (
                                          <Copy className="w-3 h-3" />
                                        )}
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-[#94a3b8] font-normal">—</span>
                                )}
                              </td>
                              <td
                                className={`px-2.5 py-2 text-left leading-snug ${
                                  canManageContacts ? 'border-r border-[#cbd5e1]/80' : ''
                                } ${
                                  isYellow || isRed
                                    ? 'font-bold text-[#dc2626]'
                                    : 'font-medium text-[#334155]'
                                }`}
                              >
                                <span className="break-words">
                                  {parsed.address || '—'}
                                </span>
                              </td>
                              {canManageContacts && (
                                <td className="px-1.5 py-1.5 w-[1%] whitespace-nowrap">
                                  <div className="inline-flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      onClick={() => openEditShipping(row)}
                                      title="Sửa dòng này"
                                      aria-label={`Sửa ${label}`}
                                      className="w-7 h-7 rounded-lg hover:bg-[#eff6ff] text-[#64748b] hover:text-[#2563eb] inline-flex items-center justify-center cursor-pointer transition-colors"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setDeleteConfirm({
                                          kind: 'shipping',
                                          id: row.id,
                                          label: row.code,
                                        })
                                      }
                                      title="Xóa dòng này"
                                      aria-label={`Xóa ${label}`}
                                      className="w-7 h-7 rounded-lg hover:bg-[#fff1f2] text-[#94a3b8] hover:text-[#dc2626] inline-flex items-center justify-center cursor-pointer transition-colors"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              )}
                            </tr>
                          );
                        }

                        const row = entry.item;
                        const phoneDigits =
                          extractFirstPhoneNumber(row.contactInfo) ||
                          extractFirstPhoneNumber(row.contactName);
                        const emailAddr =
                          extractFirstEmail(row.contactName) ||
                          extractFirstEmail(row.contactInfo);
                        const infoHasPhone = Boolean(extractFirstPhoneNumber(row.contactInfo));

                        return (
                          <tr
                            key={row.id}
                            className="border-b border-[#cbd5e1]/80 hover:bg-[#f8fafc]/80 transition-colors"
                          >
                            {span > 0 && (
                              <td
                                rowSpan={span}
                                className={`align-middle px-2 py-2 font-bold text-center border-r border-[#cbd5e1]/80 w-[19%] leading-snug ${sec.deptCellClass}`}
                              >
                                {row.department}
                              </td>
                            )}
                            <td className="px-2 py-2 text-left text-[#0f172a] border-r border-[#cbd5e1]/80 w-[22%] leading-snug">
                              <div className="flex flex-col items-start justify-center gap-0.5">
                                <span className="font-medium break-words">
                                  {row.contactName || '—'}
                                </span>
                                {emailAddr && (
                                  <a
                                    href={`mailto:${emailAddr}`}
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563eb] hover:underline break-all"
                                  >
                                    <Mail className="w-3 h-3 shrink-0" />
                                    <span>{emailAddr}</span>
                                  </a>
                                )}
                              </div>
                            </td>
                            <td className="px-2 py-2 text-center font-semibold text-[#0f172a] border-r border-[#cbd5e1]/80 w-[21%] tabular-nums leading-snug">
                              <div className="flex flex-col items-center justify-center gap-1">
                                {row.contactInfo && (
                                  <span className="break-words">{row.contactInfo}</span>
                                )}
                                {!infoHasPhone && phoneDigits && (
                                  <span className="font-bold text-[#0f172a]">{phoneDigits}</span>
                                )}
                                {phoneDigits && (
                                  <div className="inline-flex items-center justify-center gap-1">
                                    <a
                                      href={`tel:${phoneDigits}`}
                                      title={`Gọi ${phoneDigits}`}
                                      aria-label={`Gọi ${row.department}`}
                                      className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[#eff6ff] hover:bg-[#dbeafe] text-[#2563eb] transition-colors shrink-0"
                                    >
                                      <Phone className="w-3 h-3" />
                                    </a>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleCopyText(
                                          row.id,
                                          phoneDigits,
                                          `SĐT ${row.department}: ${phoneDigits}`
                                        )
                                      }
                                      title={`Sao chép SĐT ${phoneDigits}`}
                                      aria-label={`Sao chép SĐT ${row.department}`}
                                      className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-[#f8fafc] hover:bg-[#eff6ff] text-[#64748b] hover:text-[#2563eb] transition-colors cursor-pointer shrink-0"
                                    >
                                      {copiedId === row.id ? (
                                        <Check className="w-3 h-3 text-[#16a34a]" />
                                      ) : (
                                        <Copy className="w-3 h-3" />
                                      )}
                                    </button>
                                  </div>
                                )}
                                {!row.contactInfo && !phoneDigits && (
                                  <span className="text-[#94a3b8] font-normal">—</span>
                                )}
                              </div>
                            </td>
                            <td
                              className={`px-2.5 py-2 text-left text-[#334155] leading-snug ${
                                canManageContacts ? 'border-r border-[#cbd5e1]/80' : ''
                              }`}
                            >
                              {row.address ? (
                                <span className="break-words">{row.address}</span>
                              ) : (
                                <span className="text-[#94a3b8]">—</span>
                              )}
                            </td>
                            {canManageContacts && (
                              <td className="px-1.5 py-1.5 w-[1%] whitespace-nowrap">
                                <div className="inline-flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    onClick={() => openEditDepartment(row)}
                                    title="Sửa dòng này"
                                    aria-label={`Sửa ${row.department}`}
                                    className="w-7 h-7 rounded-lg hover:bg-[#eff6ff] text-[#64748b] hover:text-[#2563eb] inline-flex items-center justify-center cursor-pointer transition-colors"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDeleteConfirm({
                                        kind: 'department',
                                        id: row.id,
                                        label: `${row.department}${row.contactName ? ` - ${row.contactName}` : ''}`,
                                      })
                                    }
                                    title="Xóa dòng này"
                                    aria-label={`Xóa ${row.department}`}
                                    className="w-7 h-7 rounded-lg hover:bg-[#fff1f2] text-[#94a3b8] hover:text-[#dc2626] inline-flex items-center justify-center cursor-pointer transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </>
    );
  };

  return (
    <div className="w-full flex flex-col gap-3">
      {/* Top Search, Filter & Authorized CRUD Controls */}
      <section className="rounded-2xl border border-[#e2e8f0] bg-white p-2 sm:p-3 shadow-[0_1px_3px_rgba(15,23,42,0.03)] flex flex-col gap-1.5 sm:gap-2.5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-1.5 sm:gap-2">
          {/* Live Search Input */}
          <div className="relative flex-1 min-w-0 max-w-md">
            <Search className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#94a3b8] absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm mã CH, SĐT, số nội bộ, người liên hệ, địa chỉ, bộ phận..."
              className="w-full h-8.5 sm:h-9.5 pl-8 sm:pl-9 pr-8 rounded-xl border border-[#dce3ee] bg-[#f8fafc] focus:bg-white text-[12.5px] sm:text-[13px] text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Xóa từ khóa"
                className="w-6 h-6 rounded-md hover:bg-[#e2e8f0] text-[#64748b] inline-flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Authorized Add Buttons (Admin, Lâm Đạo Thắng, Võ Hồng Thu) */}
          {canManageContacts && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={openAddShipping}
                className="flex-1 md:flex-initial h-8 sm:h-9 px-2.5 sm:px-3 inline-flex items-center justify-center gap-1 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[12px] sm:text-[12.5px] font-bold shadow-[0_2px_8px_rgba(37,99,235,0.22)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Thêm cửa hàng</span>
              </button>
              <button
                type="button"
                onClick={openAddDepartment}
                className="flex-1 md:flex-initial h-8 sm:h-9 px-2.5 sm:px-3 inline-flex items-center justify-center gap-1 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[#0f172a] text-[12px] sm:text-[12.5px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0 text-[#2563eb]" />
                <span>Thêm bộ phận</span>
              </button>
            </div>
          )}
        </div>

        {/* Mobile 2-Section Switcher: Danh sách cửa hàng / Danh sách các bộ phận */}
        <div
          role="tablist"
          aria-label="Chọn danh sách liên hệ"
          className="xl:hidden grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#f1f5f9] border border-[#e2e8f0]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileSection === 'shipping'}
            onClick={() => setMobileSection('shipping')}
            className={`px-2 py-2 rounded-lg text-[11.5px] sm:text-[12.5px] font-extrabold leading-tight transition-all cursor-pointer inline-flex items-center justify-center gap-1.5 text-center ${
              mobileSection === 'shipping'
                ? 'bg-white text-[#dc2626] shadow-xs ring-1 ring-[#cbd5e1]/60'
                : 'text-[#64748b] hover:text-[#0f172a]'
            }`}
          >
            <Truck className="hidden sm:block w-3.5 h-3.5 shrink-0" />
            <span>
              Danh sách cửa hàng{' '}
              <span className="tabular-nums opacity-80">({filteredStores.length})</span>
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileSection === 'departments'}
            onClick={() => setMobileSection('departments')}
            className={`px-2 py-2 rounded-lg text-[11.5px] sm:text-[12.5px] font-extrabold leading-tight transition-all cursor-pointer inline-flex items-center justify-center gap-1.5 text-center ${
              mobileSection === 'departments'
                ? 'bg-white text-[#2563eb] shadow-xs ring-1 ring-[#cbd5e1]/60'
                : 'text-[#64748b] hover:text-[#0f172a]'
            }`}
          >
            <Building2 className="hidden sm:block w-3.5 h-3.5 shrink-0" />
            <span>
              Danh sách các bộ phận{' '}
              <span className="tabular-nums opacity-80">({unifiedDepartmentRows.totalCount})</span>
            </span>
          </button>
        </div>

        {/* Region Filter (shown on desktop always, and on mobile when viewing Danh sách cửa hàng) */}
        <div
          className={`${
            mobileSection === 'departments' ? 'hidden xl:flex' : 'flex'
          } flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2`}
        >
          <div className="grid grid-cols-4 sm:flex items-center gap-0.5 sm:gap-1 p-0.5 sm:p-1 rounded-xl bg-[#f1f5f9] border border-[#e2e8f0] w-full sm:w-auto">
            {(
              [
                { id: 'all', full: `Tất cả cửa hàng (${storeContacts.length})`, short: `Tất cả (${storeContacts.length})` },
                { id: 'MIỀN NAM', full: 'Miền Nam', short: 'Nam' },
                { id: 'MIỀN TRUNG', full: 'Miền Trung', short: 'Trung' },
                { id: 'MIỀN BẮC', full: 'Miền Bắc', short: 'Bắc' },
              ] as Array<{ id: RegionFilter; full: string; short: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRegionFilter(opt.id)}
                className={`px-1.5 sm:px-2.5 py-1 rounded-lg text-[11px] sm:text-[12px] font-bold whitespace-nowrap transition-colors cursor-pointer text-center ${
                  regionFilter === opt.id
                    ? 'bg-white text-[#2563eb] shadow-2xs'
                    : 'text-[#64748b] hover:text-[#0f172a]'
                }`}
              >
                <span className="sm:hidden">{opt.short}</span>
                <span className="hidden sm:inline">{opt.full}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Main Two-Column Directory Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.72fr)_minmax(0,0.88fr)] gap-3 items-start">
        {/* LEFT TABLE: DANH SÁCH CỬA HÀNG */}
        <section
          className={`rounded-2xl border border-[#cbd5e1] bg-white overflow-hidden shadow-[0_1px_4px_rgba(15,23,42,0.04)] ${
            mobileSection === 'departments' ? 'hidden xl:block' : 'block'
          }`}
        >
          <div className="px-3 sm:px-3.5 py-2 sm:py-2.5 bg-white border-b border-[#cbd5e1] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              <Truck className="w-4 h-4 text-[#dc2626] shrink-0" />
              <h2 className="text-[13px] sm:text-[14.5px] font-extrabold tracking-[0.02em] text-[#dc2626] truncate">
                DANH SÁCH CỬA HÀNG
              </h2>
            </div>
            <span className="text-[11px] sm:text-[11.5px] font-semibold text-[#64748b] tabular-nums shrink-0">
              {filteredStores.length} CH
            </span>
          </div>

          {filteredStores.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px] text-[#64748b]">
              Không tìm thấy cửa hàng phù hợp với từ khóa.
            </div>
          ) : (
            <>
              {/* MOBILE COMPACT STORE CARDS (no horizontal scroll) */}
              <div className="md:hidden">
                {(() => {
                  const regionGroups: Array<{ region: string; items: ShippingContactItem[] }> = [];
                  for (const item of filteredStores) {
                    const key = item.region.trim().toUpperCase();
                    const last = regionGroups[regionGroups.length - 1];
                    if (last && last.region === key) {
                      last.items.push(item);
                    } else {
                      regionGroups.push({ region: key, items: [item] });
                    }
                  }
                  return regionGroups.map((group, gIdx) => (
                    <div key={`${group.region}-${gIdx}`}>
                      <div className="px-2.5 py-1 bg-[#f1f5f9] border-b border-[#cbd5e1]/80 flex items-center justify-between text-[10.5px] font-extrabold text-[#475569]">
                        <span>{group.region || 'KHÁC'}</span>
                        <span className="tabular-nums font-semibold">{group.items.length} CH</span>
                      </div>
                      <div className="divide-y divide-[#cbd5e1]/75 border-b border-[#cbd5e1]/80 last:border-b-0">
                        {group.items.map((row) => {
                          const isYellow = row.highlight === 'yellow';
                          const isRed = row.highlight === 'red';
                          const dialablePhone =
                            extractFirstPhoneNumber(row.phone) ||
                            extractFirstPhoneNumber(row.detail);

                          return (
                            <div
                              key={row.id}
                              className={`px-2.5 py-1.5 ${
                                isYellow ? 'bg-[#fef08a]' : 'bg-white'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-baseline gap-x-1.5 gap-y-0.5 flex-wrap min-w-0 leading-tight">
                                  <span className="text-[12px] font-extrabold text-[#dc2626]">
                                    {row.code}
                                  </span>
                                  {row.city && (
                                    <span className="text-[10.5px] font-bold text-[#dc2626]/80">
                                      · {row.city}
                                    </span>
                                  )}
                                  {row.phone && (
                                    <span className="inline-flex items-center gap-0.5">
                                      <a
                                        href={dialablePhone ? `tel:${dialablePhone}` : undefined}
                                        className="text-[11px] font-bold text-[#2563eb] tabular-nums mr-0.5"
                                      >
                                        {row.phone}
                                      </a>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleCopyText(
                                            row.id,
                                            dialablePhone || row.phone,
                                            `SĐT ${row.code}: ${dialablePhone || row.phone}`
                                          )
                                        }
                                        title={`Sao chép SĐT ${dialablePhone || row.phone}`}
                                        aria-label={`Sao chép SĐT ${row.code}`}
                                        className="w-5 h-5 rounded-md bg-[#f8fafc] active:bg-[#eff6ff] text-[#64748b] inline-flex items-center justify-center cursor-pointer shrink-0"
                                      >
                                        {copiedId === row.id ? (
                                          <Check className="w-2.5 h-2.5 text-[#16a34a]" />
                                        ) : (
                                          <Copy className="w-2.5 h-2.5" />
                                        )}
                                      </button>
                                      {dialablePhone && (
                                        <a
                                          href={`tel:${dialablePhone}`}
                                          title={`Gọi ${dialablePhone}`}
                                          aria-label={`Gọi ${row.code}`}
                                          className="w-5 h-5 rounded-md bg-[#eff6ff] active:bg-[#dbeafe] text-[#2563eb] inline-flex items-center justify-center shrink-0"
                                        >
                                          <Phone className="w-2.5 h-2.5" />
                                        </a>
                                      )}
                                    </span>
                                  )}
                                  {row.internalPhone && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleCopyText(
                                          `${row.id}:internal`,
                                          row.internalPhone!,
                                          `Số nội bộ ${row.code}: ${row.internalPhone}`
                                        )
                                      }
                                      title={`Sao chép số nội bộ ${row.internalPhone}`}
                                      aria-label={`Sao chép số nội bộ ${row.code}`}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#f0fdfa] active:bg-[#ccfbf1] text-[10.5px] font-bold text-[#0f766e] tabular-nums cursor-pointer"
                                    >
                                      <span>NB {row.internalPhone}</span>
                                      {copiedId === `${row.id}:internal` ? (
                                        <Check className="w-2.5 h-2.5 text-[#16a34a] shrink-0" />
                                      ) : (
                                        <Copy className="w-2.5 h-2.5 opacity-75 shrink-0" />
                                      )}
                                    </button>
                                  )}
                                </div>
                                <div className="inline-flex items-center gap-0.5 shrink-0 -mr-1">
                                  {!row.phone && dialablePhone && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleCopyText(
                                            row.id,
                                            dialablePhone,
                                            `SĐT ${row.code}: ${dialablePhone}`
                                          )
                                        }
                                        title={`Sao chép SĐT ${dialablePhone}`}
                                        aria-label={`Sao chép SĐT ${row.code}`}
                                        className="w-6.5 h-6.5 rounded-md inline-flex items-center justify-center active:bg-[#eff6ff] text-[#64748b] cursor-pointer"
                                      >
                                        {copiedId === row.id ? (
                                          <Check className="w-3 h-3 text-[#16a34a]" />
                                        ) : (
                                          <Copy className="w-3 h-3" />
                                        )}
                                      </button>
                                      <a
                                        href={`tel:${dialablePhone}`}
                                        title={`Gọi ${dialablePhone}`}
                                        aria-label={`Gọi ${row.code}`}
                                        className="w-6.5 h-6.5 rounded-md bg-[#eff6ff] active:bg-[#dbeafe] text-[#2563eb] inline-flex items-center justify-center"
                                      >
                                        <Phone className="w-3 h-3" />
                                      </a>
                                    </>
                                  )}
                                  {canManageContacts && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => openEditShipping(row)}
                                        title="Sửa dòng này"
                                        aria-label={`Sửa ${row.code}`}
                                        className="w-6.5 h-6.5 rounded-md active:bg-[#eff6ff] text-[#64748b] inline-flex items-center justify-center cursor-pointer"
                                      >
                                        <Pencil className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setDeleteConfirm({
                                            kind: 'shipping',
                                            id: row.id,
                                            label: row.code,
                                          })
                                        }
                                        title="Xóa dòng này"
                                        aria-label={`Xóa ${row.code}`}
                                        className="w-6.5 h-6.5 rounded-md active:bg-[#fff1f2] text-[#94a3b8] inline-flex items-center justify-center cursor-pointer"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>
                              {row.contactPerson && (
                                <p className="mt-0.5 text-[11px] font-semibold text-[#334155] leading-tight break-words">
                                  LH: {row.contactPerson}
                                </p>
                              )}
                              <p
                                className={`mt-0.5 text-[11.5px] leading-[1.35] break-words ${
                                  isYellow || isRed
                                    ? 'font-extrabold text-[#dc2626]'
                                    : 'font-medium text-[#0f172a]'
                                }`}
                              >
                                {row.detail}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ));
                })()}
              </div>

              {/* DESKTOP / TABLET TABLE */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full border-collapse text-[12px] sm:text-[12.5px]">
                  <thead>
                    <tr className="bg-[#f8fafc] border-b border-[#cbd5e1] text-[11px] font-bold text-[#475569]">
                      <th className="px-2 py-2 text-center border-r border-[#cbd5e1]/80 whitespace-nowrap">
                        SĐT
                      </th>
                      <th className="px-2 py-2 text-center border-r border-[#cbd5e1]/80 whitespace-nowrap">
                        Số nội bộ
                      </th>
                      <th className="px-2 py-2 text-center border-r border-[#cbd5e1]/80 whitespace-nowrap">
                        Mã CH
                      </th>
                      <th className="px-2.5 py-2 text-left border-r border-[#cbd5e1]/80 whitespace-nowrap">
                        Người liên hệ
                      </th>
                      <th className="px-2 py-2 text-center border-r border-[#cbd5e1]/80 whitespace-nowrap">
                        Khu vực
                      </th>
                      <th className="px-2 py-2 text-center border-r border-[#cbd5e1]/80 whitespace-nowrap">
                        Miền
                      </th>
                      <th className="px-3 py-2 text-left">
                        Thông tin nhận hàng &amp; Địa chỉ
                      </th>
                      <th className="px-2 py-2 text-center border-l border-[#cbd5e1]/80 whitespace-nowrap">
                        Thao tác
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredStores.map((row, idx) => {
                      const isYellow = row.highlight === 'yellow';
                      const isRed = row.highlight === 'red';
                      const citySpan = shippingCitySpans[idx];
                      const regionSpan = shippingRegionSpans[idx];
                      const dialablePhone =
                        extractFirstPhoneNumber(row.phone) ||
                        extractFirstPhoneNumber(row.detail);

                      return (
                        <tr
                          key={row.id}
                          className={`border-b border-[#cbd5e1]/80 transition-colors ${
                            isYellow
                              ? 'bg-[#fef08a] hover:bg-[#fde047]/80'
                              : 'bg-white hover:bg-[#f8fafc]'
                          }`}
                        >
                          <td className="px-2 py-2 text-center font-bold text-[#dc2626] border-r border-[#cbd5e1]/80 whitespace-nowrap tabular-nums">
                            {row.phone ? (
                              <div className="inline-flex items-center justify-center gap-0.5">
                                <span className="mr-0.5">{row.phone}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopyText(
                                      row.id,
                                      dialablePhone || row.phone,
                                      `SĐT ${row.code}: ${dialablePhone || row.phone}`
                                    )
                                  }
                                  title={`Sao chép SĐT ${dialablePhone || row.phone}`}
                                  aria-label={`Sao chép SĐT ${row.code}`}
                                  className="w-6 h-6 rounded-md hover:bg-[#eff6ff] text-[#64748b] hover:text-[#2563eb] inline-flex items-center justify-center cursor-pointer transition-colors shrink-0"
                                >
                                  {copiedId === row.id ? (
                                    <Check className="w-3 h-3 text-[#16a34a]" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                                {dialablePhone && (
                                  <a
                                    href={`tel:${dialablePhone}`}
                                    title={`Gọi ${dialablePhone}`}
                                    aria-label={`Gọi ${row.code}`}
                                    className="w-6 h-6 rounded-md bg-[#eff6ff] hover:bg-[#dbeafe] text-[#2563eb] inline-flex items-center justify-center transition-colors shrink-0"
                                  >
                                    <Phone className="w-3 h-3" />
                                  </a>
                                )}
                              </div>
                            ) : (
                              <span className="text-[#cbd5e1] font-normal">—</span>
                            )}
                          </td>
                          <td className="px-2 py-2 text-center font-bold text-[#0f766e] border-r border-[#cbd5e1]/80 whitespace-nowrap tabular-nums">
                            {row.internalPhone ? (
                              <div className="inline-flex items-center justify-center gap-1">
                                <span>{row.internalPhone}</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopyText(
                                      `${row.id}:internal`,
                                      row.internalPhone!,
                                      `Số nội bộ ${row.code}: ${row.internalPhone}`
                                    )
                                  }
                                  title={`Sao chép số nội bộ ${row.internalPhone}`}
                                  aria-label={`Sao chép số nội bộ ${row.code}`}
                                  className="w-6 h-6 rounded-md hover:bg-[#f0fdfa] text-[#0f766e]/75 hover:text-[#0f766e] inline-flex items-center justify-center cursor-pointer transition-colors shrink-0"
                                >
                                  {copiedId === `${row.id}:internal` ? (
                                    <Check className="w-3 h-3 text-[#16a34a]" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              </div>
                            ) : (
                              <span className="text-[#cbd5e1] font-normal">—</span>
                            )}
                          </td>
                          <td className="px-2 py-2 text-center font-extrabold text-[#dc2626] border-r border-[#cbd5e1]/80 whitespace-nowrap leading-snug">
                            {row.code}
                          </td>
                          <td className="px-2.5 py-2 text-left font-semibold text-[#0f172a] border-r border-[#cbd5e1]/80 leading-snug min-w-[115px]">
                            {row.contactPerson ? (
                              <span className="break-words">{row.contactPerson}</span>
                            ) : (
                              <span className="text-[#cbd5e1] font-normal">—</span>
                            )}
                          </td>
                          {citySpan > 0 && (
                            <td
                              rowSpan={citySpan}
                              className={`px-2 py-2 text-center font-extrabold text-[#dc2626] border-r border-[#cbd5e1]/80 align-middle whitespace-nowrap leading-snug ${
                                isYellow ? 'bg-[#fef08a]' : 'bg-white'
                              }`}
                            >
                              {row.city}
                            </td>
                          )}
                          {regionSpan > 0 && (
                            <td
                              rowSpan={regionSpan}
                              className={`px-2 py-2 text-center font-extrabold text-[#dc2626] border-r border-[#cbd5e1]/80 align-middle whitespace-nowrap leading-snug ${
                                isYellow ? 'bg-[#fef08a]' : 'bg-white'
                              }`}
                            >
                              {row.region}
                            </td>
                          )}
                          <td
                            className={`px-3 py-2 text-left leading-snug ${
                              isYellow || isRed
                                ? 'font-extrabold text-[#dc2626]'
                                : 'font-medium text-[#0f172a]'
                            }`}
                          >
                            <span className="break-words">{row.detail}</span>
                          </td>
                          <td className="px-1.5 py-1.5 border-l border-[#cbd5e1]/70 whitespace-nowrap text-center">
                            <div className="inline-flex items-center gap-0.5">
                              {!row.phone && dialablePhone && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleCopyText(
                                        row.id,
                                        dialablePhone,
                                        `SĐT ${row.code}: ${dialablePhone}`
                                      )
                                    }
                                    title={`Sao chép SĐT ${dialablePhone}`}
                                    aria-label={`Sao chép SĐT ${row.code}`}
                                    className="w-7 h-7 rounded-lg hover:bg-[#eff6ff] text-[#64748b] hover:text-[#2563eb] inline-flex items-center justify-center transition-colors cursor-pointer"
                                  >
                                    {copiedId === row.id ? (
                                      <Check className="w-3.5 h-3.5 text-[#16a34a]" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <a
                                    href={`tel:${dialablePhone}`}
                                    title={`Gọi ${dialablePhone}`}
                                    aria-label={`Gọi ${row.code}`}
                                    className="w-7 h-7 rounded-lg hover:bg-[#eff6ff] text-[#2563eb] inline-flex items-center justify-center transition-colors"
                                  >
                                    <Phone className="w-3.5 h-3.5" />
                                  </a>
                                </>
                              )}
                              {canManageContacts && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditShipping(row)}
                                    title="Sửa dòng này"
                                    aria-label={`Sửa ${row.code}`}
                                    className="w-7 h-7 rounded-lg hover:bg-[#eff6ff] text-[#64748b] hover:text-[#2563eb] inline-flex items-center justify-center cursor-pointer transition-colors"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDeleteConfirm({
                                        kind: 'shipping',
                                        id: row.id,
                                        label: row.code,
                                      })
                                    }
                                    title="Xóa dòng này"
                                    aria-label={`Xóa ${row.code}`}
                                    className="w-7 h-7 rounded-lg hover:bg-[#fff1f2] text-[#94a3b8] hover:text-[#dc2626] inline-flex items-center justify-center cursor-pointer transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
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

        {/* RIGHT TABLE: DANH SÁCH CÁC BỘ PHẬN (gộp chung Gửi hàng nội bộ, Bộ phận, Chứng từ & Bảng kê) */}
        <section
          className={`rounded-2xl border border-[#cbd5e1] bg-white overflow-hidden shadow-[0_1px_4px_rgba(15,23,42,0.04)] ${
            mobileSection === 'shipping' ? 'hidden xl:block' : 'block'
          }`}
        >
          <div className="px-3 sm:px-3.5 py-2 sm:py-2.5 bg-[#f7d8dc] border-b border-[#cbd5e1] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              <Building2 className="w-4 h-4 text-[#0f172a] shrink-0" />
              <h2 className="text-[12.5px] sm:text-[14.5px] font-extrabold tracking-[0.02em] text-[#0f172a] truncate">
                DANH SÁCH CÁC BỘ PHẬN
              </h2>
            </div>
            <span className="text-[11px] sm:text-[11.5px] font-semibold text-[#475569] tabular-nums shrink-0">
              {unifiedDepartmentRows.totalCount} mục
            </span>
          </div>

          {unifiedDepartmentRows.totalCount === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-[#64748b]">
              Không tìm thấy bộ phận liên hệ phù hợp.
            </div>
          ) : (
            renderUnifiedDepartmentTable()
          )}
        </section>
      </div>

      {/* Add / Edit Store / Shipping Contact Modal */}
      {shippingModal && canManageContacts && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/50 backdrop-blur-[2px] p-3"
          onClick={() => !isSaving && setShippingModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#eef2f7] flex items-center justify-between gap-2">
              <h3 className="text-[15px] font-extrabold text-[#0f172a]">
                {shippingModal.id ? 'Chỉnh sửa thông tin cửa hàng / gửi hàng' : 'Thêm cửa hàng mới'}
              </h3>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setShippingModal(null)}
                className="w-8 h-8 rounded-lg hover:bg-[#f1f5f9] text-[#64748b] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveShippingForm(e)} className="p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-bold text-[#334155] mb-1">
                    Mã / Mục gửi hàng <span className="text-[#dc2626]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={shippingModal.code}
                    onChange={(e) =>
                      setShippingModal((prev) => (prev ? { ...prev, code: e.target.value } : null))
                    }
                    placeholder="VD: HT24, GỬI TÀU, XƯỞNG..."
                    className="w-full h-9.5 px-3 rounded-xl border border-[#cbd5e1] text-[13px] text-[#0f172a] focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#334155] mb-1">
                    Số điện thoại (cột trái)
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={shippingModal.phone}
                    onChange={(e) =>
                      setShippingModal((prev) =>
                        prev ? { ...prev, phone: e.target.value } : null
                      )
                    }
                    placeholder="VD: 0287 300 0896"
                    className="w-full h-9.5 px-3 rounded-xl border border-[#cbd5e1] text-[13px] text-[#0f172a] tabular-nums focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-bold text-[#334155] mb-1">
                    Số nội bộ
                  </label>
                  <input
                    type="text"
                    maxLength={40}
                    value={shippingModal.internalPhone}
                    onChange={(e) =>
                      setShippingModal((prev) =>
                        prev ? { ...prev, internalPhone: e.target.value } : null
                      )
                    }
                    placeholder="VD: 101, 2024..."
                    className="w-full h-9.5 px-3 rounded-xl border border-[#cbd5e1] text-[13px] text-[#0f172a] tabular-nums focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#334155] mb-1">
                    Tên người liên hệ
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={shippingModal.contactPerson}
                    onChange={(e) =>
                      setShippingModal((prev) =>
                        prev ? { ...prev, contactPerson: e.target.value } : null
                      )
                    }
                    placeholder="VD: Chị Lan, Anh Minh..."
                    className="w-full h-9.5 px-3 rounded-xl border border-[#cbd5e1] text-[13px] text-[#0f172a] focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-bold text-[#334155] mb-1">
                    Khu vực / Tỉnh TP
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={shippingModal.city}
                    onChange={(e) =>
                      setShippingModal((prev) => (prev ? { ...prev, city: e.target.value } : null))
                    }
                    placeholder="VD: SÀI GÒN, ĐÀ NẴNG, HN, XƯỞNG..."
                    className="w-full h-9.5 px-3 rounded-xl border border-[#cbd5e1] text-[13px] text-[#0f172a] focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-[#334155] mb-1">
                    Miền
                  </label>
                  <select
                    value={shippingModal.region}
                    onChange={(e) =>
                      setShippingModal((prev) =>
                        prev ? { ...prev, region: e.target.value } : null
                      )
                    }
                    className="w-full h-9.5 px-3 rounded-xl border border-[#cbd5e1] bg-white text-[13px] text-[#0f172a] focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
                  >
                    {REGION_PRESETS.map((r) => (
                      <option key={r || 'none'} value={r}>
                        {r || 'Nội bộ / Không phân miền'}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">
                  Thông tin người nhận &amp; Địa chỉ đầy đủ <span className="text-[#dc2626]">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  maxLength={500}
                  value={shippingModal.detail}
                  onChange={(e) =>
                    setShippingModal((prev) =>
                      prev ? { ...prev, detail: e.target.value } : null
                    )
                  }
                  placeholder="VD: HUY THANH HT24 - 02873000896 - SỐ 3 HẬU GIANG-P2-Q6- HCM"
                  className="w-full p-3 rounded-xl border border-[#cbd5e1] text-[13px] text-[#0f172a] focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
                />
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">
                  Đánh dấu nổi bật
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  {(
                    [
                      { id: 'none', label: 'Bình thường' },
                      { id: 'yellow', label: 'Nền vàng (chữ đỏ)' },
                      { id: 'red', label: 'Chữ đỏ nổi bật' },
                    ] as Array<{ id: ShippingHighlight; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        setShippingModal((prev) =>
                          prev ? { ...prev, highlight: opt.id } : null
                        )
                      }
                      className={`px-3 py-1.5 rounded-lg border text-[12px] font-bold cursor-pointer transition-colors ${
                        shippingModal.highlight === opt.id
                          ? 'border-[#2563eb] bg-[#eff6ff] text-[#2563eb]'
                          : 'border-[#cbd5e1] bg-white text-[#475569] hover:bg-[#f8fafc]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[#eef2f7]">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setShippingModal(null)}
                  className="h-9 px-3.5 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[13px] font-semibold text-[#475569] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="h-9 px-4 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-[13px] font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{shippingModal.id ? 'Lưu thay đổi' : 'Thêm mới'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add / Edit Department Contact Modal */}
      {departmentModal && canManageContacts && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/50 backdrop-blur-[2px] p-3"
          onClick={() => !isSaving && setDepartmentModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#eef2f7] flex items-center justify-between gap-2">
              <h3 className="text-[15px] font-extrabold text-[#0f172a]">
                {departmentModal.id ? 'Chỉnh sửa liên hệ bộ phận' : 'Thêm liên hệ bộ phận mới'}
              </h3>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setDepartmentModal(null)}
                className="w-8 h-8 rounded-lg hover:bg-[#f1f5f9] text-[#64748b] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveDepartmentForm(e)} className="p-4 space-y-3">
              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">
                  Nhóm hiển thị
                </label>
                <select
                  value={departmentModal.group}
                  onChange={(e) =>
                    setDepartmentModal((prev) =>
                      prev
                        ? { ...prev, group: e.target.value as DepartmentContactGroup }
                        : null
                    )
                  }
                  className="w-full h-9.5 px-3 rounded-xl border border-[#cbd5e1] bg-white text-[13px] text-[#0f172a] focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
                >
                  {DEPARTMENT_CATEGORIES.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">
                  Tên bộ phận / Hạng mục <span className="text-[#dc2626]">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={departmentModal.department}
                  onChange={(e) =>
                    setDepartmentModal((prev) =>
                      prev ? { ...prev, department: e.target.value } : null
                    )
                  }
                  placeholder="VD: NHÂN SỰ, KẾ TOÁN - CHỨNG TỪ, CT PHIẾU CHI..."
                  className="w-full h-9.5 px-3 rounded-xl border border-[#cbd5e1] text-[13px] text-[#0f172a] focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
                />
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">
                  Người liên hệ / Facebook / Zalo / Email
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={departmentModal.contactName}
                  onChange={(e) =>
                    setDepartmentModal((prev) =>
                      prev ? { ...prev, contactName: e.target.value } : null
                    )
                  }
                  placeholder="VD: FB- MINH CHI hoặc EMAIL: chile@htj.vn"
                  className="w-full h-9.5 px-3 rounded-xl border border-[#cbd5e1] text-[13px] text-[#0f172a] focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
                />
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">
                  Số điện thoại / Ghi chú công việc
                </label>
                <input
                  type="text"
                  maxLength={160}
                  value={departmentModal.contactInfo}
                  onChange={(e) =>
                    setDepartmentModal((prev) =>
                      prev ? { ...prev, contactInfo: e.target.value } : null
                    )
                  }
                  placeholder="VD: 0818290081 hoặc SỬA PM, TẠO MÃ NV"
                  className="w-full h-9.5 px-3 rounded-xl border border-[#cbd5e1] text-[13px] text-[#0f172a] tabular-nums focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
                />
              </div>

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">
                  Địa chỉ
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={departmentModal.address}
                  onChange={(e) =>
                    setDepartmentModal((prev) =>
                      prev ? { ...prev, address: e.target.value } : null
                    )
                  }
                  placeholder="VD: 23/100 Đội Cấn - Ba Đình - Hà Nội"
                  className="w-full h-9.5 px-3 rounded-xl border border-[#cbd5e1] text-[13px] text-[#0f172a] focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-[#eef2f7]">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => setDepartmentModal(null)}
                  className="h-9 px-3.5 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[13px] font-semibold text-[#475569] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="h-9 px-4 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-[13px] font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{departmentModal.id ? 'Lưu thay đổi' : 'Thêm mới'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirm && canManageContacts && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/50 backdrop-blur-[2px] p-3"
          onClick={() => !isSaving && setDeleteConfirm(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-extrabold text-[#0f172a]">Xác nhận xóa liên hệ</h3>
            <p className="text-[13px] text-[#475569] leading-relaxed">
              Bạn có chắc chắn muốn xóa mục{' '}
              <strong className="text-[#0f172a]">&ldquo;{deleteConfirm.label}&rdquo;</strong> khỏi
              danh sách không?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#eef2f7]">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setDeleteConfirm(null)}
                className="h-9 px-3.5 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[13px] font-semibold text-[#475569] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleConfirmDelete()}
                className="h-9 px-4 rounded-xl bg-[#dc2626] hover:bg-[#b91c1c] disabled:opacity-60 text-[13px] font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Xóa ngay</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
