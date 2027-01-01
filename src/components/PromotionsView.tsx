import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  FolderPlus,
  GripVertical,
  Image as ImageIcon,
  ImagePlus,
  ListChecks,
  Loader2,
  Pencil,
  Plus,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Store,
  Tag,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import type { AuthUser } from '../types/auth';
import type {
  GroupedPromotionSection,
  ProcedureGroupMeta,
  PromotionItem,
  PromotionItemKind,
  PromotionSection,
} from '../types/promotion';
import {
  createProcedureGroup,
  dataUrlToBlobUrl,
  deleteProcedureGroup,
  deletePromotionItem,
  ensurePromotionItemPayload,
  fetchPromotionItemsByIds,
  formatFileSizeVN,
  readCachedPromotionsSnapshot,
  renameProcedureGroup,
  renamePromotionItem,
  reorderProcedureGroups,
  reorderPromotionItem,
  reorderPromotionItemsSubset,
  subscribePromotionsMeta,
  uploadPromotionItems,
} from '../services/promotionsApi';
import { formatCloudSyncError } from '../firebase';
import { ExcelPromotionList } from './ExcelPromotionList';
import type { NotificationFocusRequest } from '../services/activityNotificationApi';

interface PromotionsViewProps {
  currentUser: AuthUser;
  isAdmin: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
  focusRequest?: NotificationFocusRequest | null;
}

type PromoTab =
  | 'image'
  | 'file'
  | 'after_sales'
  | 'regulations'
  | 'procedures'
  | 'store_rules'
  | 'price_lists';

function buildGroupedSubSections(
  sectionItems: PromotionItem[],
  registeredGroups: ProcedureGroupMeta[]
): Array<{ groupId: string; name: string; items: PromotionItem[] }> {
  const itemsByGroup = new Map<string, PromotionItem[]>();
  const legacyOrder: Array<{ groupId: string; name: string }> = [];
  const registeredIds = new Set(registeredGroups.map((g) => g.groupId));

  for (const it of sectionItems) {
    const gId = it.groupId || it.itemId;
    const existing = itemsByGroup.get(gId);
    if (existing) {
      existing.push(it);
    } else {
      itemsByGroup.set(gId, [it]);
      if (!registeredIds.has(gId)) {
        legacyOrder.push({
          groupId: gId,
          name: it.groupName || it.title,
        });
      }
    }
  }

  const groups: Array<{ groupId: string; name: string; items: PromotionItem[] }> = [];
  for (const legacy of legacyOrder) {
    groups.push({
      groupId: legacy.groupId,
      name: legacy.name,
      items: itemsByGroup.get(legacy.groupId) ?? [],
    });
  }
  for (const reg of registeredGroups) {
    groups.push({
      groupId: reg.groupId,
      name: reg.name,
      items: itemsByGroup.get(reg.groupId) ?? [],
    });
  }
  return groups;
}

function formatShortDateVN(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} · ${hh}:${mi}`;
}

function getFileBadgeLabel(item: PromotionItem): { label: string; badgeClass: string } {
  if (item.kind === 'image') {
    return {
      label: 'HÌNH ẢNH',
      badgeClass: 'bg-[#fff1f2] text-[#be123c] border-[#fecdd3]',
    };
  }
  const lower = item.fileName.toLowerCase();
  if (item.mimeType.includes('pdf') || lower.endsWith('.pdf')) {
    return {
      label: 'PDF',
      badgeClass: 'bg-[#fef2f2] text-[#b91c1c] border-[#fecaca]',
    };
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
    return {
      label: 'EXCEL',
      badgeClass: 'bg-[#ecfdf5] text-[#047857] border-[#a7f3d0]',
    };
  }
  if (lower.endsWith('.doc') || lower.endsWith('.docx')) {
    return {
      label: 'WORD',
      badgeClass: 'bg-[#eff6ff] text-[#1d4ed8] border-[#bfdbfe]',
    };
  }
  if (lower.endsWith('.ppt') || lower.endsWith('.pptx')) {
    return {
      label: 'SLIDE',
      badgeClass: 'bg-[#fff7ed] text-[#c2410c] border-[#fed7aa]',
    };
  }
  if (lower.endsWith('.txt') || lower.endsWith('.md')) {
    return {
      label: 'VĂN BẢN',
      badgeClass: 'bg-[#f1f5f9] text-[#334155] border-[#cbd5e1]',
    };
  }
  const ext = lower.includes('.') ? lower.split('.').pop()?.toUpperCase().slice(0, 6) : '';
  return {
    label: ext || 'TỆP',
    badgeClass: 'bg-[#eff6ff] text-[#2563eb] border-[#bfdbfe]',
  };
}

interface PromotionCardProps {
  item: PromotionItem;
  index: number;
  total: number;
  isAdmin: boolean;
  busyItemId: string | null;
  isLoadingPayload?: boolean;
  onMove: (itemId: string, dir: 'up' | 'down') => void;
  onRename: (itemId: string, nextTitle: string) => Promise<void>;
  onDelete: (item: PromotionItem) => Promise<void>;
  onOpenZoom: (item: PromotionItem) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

const PromotionCard: React.FC<PromotionCardProps> = ({
  item,
  index,
  total,
  isAdmin,
  busyItemId,
  isLoadingPayload = false,
  onMove,
  onRename,
  onDelete,
  onOpenZoom,
  onNotify,
}) => {
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(item.title);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setTitleDraft(item.title);
  }, [item.title]);

  // Create & cleanly revoke a Blob URL only for non-image files (PDF viewing / file downloads)
  const blobUrl = useMemo(() => {
    if (item.kind === 'image' || !item.dataUrl) return null;
    return dataUrlToBlobUrl(item.dataUrl, item.mimeType);
  }, [item.kind, item.dataUrl, item.mimeType]);

  useEffect(() => {
    return () => {
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
      }
    };
  }, [blobUrl]);

  const handleDownloadImage = () => {
    if (!item.dataUrl) return;
    const url = dataUrlToBlobUrl(item.dataUrl, item.mimeType);
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = item.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const isBusy = busyItemId === item.itemId;
  const lowerName = item.fileName.toLowerCase();
  const isPdf =
    item.kind === 'file' &&
    (item.mimeType.toLowerCase().includes('pdf') || lowerName.endsWith('.pdf'));
  const isSpreadsheet =
    item.kind === 'file' &&
    (item.tablePreview.length > 0 ||
      lowerName.endsWith('.xlsx') ||
      lowerName.endsWith('.xls') ||
      lowerName.endsWith('.csv'));
  const hasText = item.kind === 'file' && item.textPreview.trim().length > 0;
  const badge = getFileBadgeLabel(item);

  const handleSaveTitle = async () => {
    const trimmed = titleDraft.trim();
    if (!trimmed) return;
    if (trimmed === item.title) {
      setIsEditingTitle(false);
      return;
    }
    await onRename(item.itemId, trimmed);
    setIsEditingTitle(false);
  };

  return (
    <article
      className={`rounded-2xl border border-[#dce3ee] bg-white shadow-[0_2px_10px_rgba(15,23,42,0.04)] overflow-hidden ${
        item.kind === 'image' ? 'w-full md:max-w-[780px] xl:max-w-[820px] mx-auto' : 'w-full'
      }`}
    >
      {/* Card Header (Admin management controls only; non-admin sees pure images & files) */}
      {isAdmin && (
      <div className="px-3 py-2 border-b border-[#edf1f7] bg-[#fbfcfe] flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 flex items-center gap-1.5 flex-wrap">
          <span className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-md bg-[#2563eb] text-white text-[10.5px] font-extrabold tabular-nums shrink-0">
            #{index + 1}
          </span>
          <span
            className={`inline-flex items-center px-1.5 py-0.5 rounded-md border text-[10px] font-extrabold tracking-wide shrink-0 ${badge.badgeClass}`}
          >
            {badge.label}
          </span>

          {isEditingTitle ? (
            <div className="flex items-center gap-1.5 flex-1 min-w-[160px]">
              <input
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    void handleSaveTitle();
                  } else if (e.key === 'Escape') {
                    setTitleDraft(item.title);
                    setIsEditingTitle(false);
                  }
                }}
                maxLength={200}
                autoFocus
                className="flex-1 min-w-0 h-7 rounded-lg border border-[#93c5fd] bg-white px-2 text-[12.5px] font-bold text-[#0f172a] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/25"
              />
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleSaveTitle()}
                aria-label="Lưu tiêu đề"
                className="h-7 w-7 inline-flex items-center justify-center rounded-lg bg-[#15803d] hover:bg-[#166534] text-white cursor-pointer shrink-0"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setTitleDraft(item.title);
                  setIsEditingTitle(false);
                }}
                aria-label="Hủy sửa tiêu đề"
                className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-[#dce3ee] bg-white hover:bg-[#f1f5f9] text-[#475569] cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <div className="min-w-0 flex items-baseline gap-2 flex-wrap">
              <h3 className="text-[13px] sm:text-[14.5px] font-extrabold text-[#0f172a] leading-snug break-all sm:break-words">
                {item.title}
              </h3>
              <span className="text-[11px] text-[#64748b] tabular-nums hidden sm:inline">
                {formatShortDateVN(item.createdAtIso)}
                {item.fileSize > 0 ? ` · ${formatFileSizeVN(item.fileSize)}` : ''}
              </span>
            </div>
          )}
        </div>

        {/* Compact Actions */}
        <div className="flex items-center gap-1 shrink-0">
          {!isEditingTitle && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setIsEditingTitle(true)}
              title="Đổi tên tiêu đề"
              aria-label="Đổi tên tiêu đề"
              className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[#475569] transition-colors cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            disabled={isBusy || index === 0}
            onClick={() => onMove(item.itemId, 'up')}
            title="Đưa lên trên"
            aria-label="Đưa lên trên"
            className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] disabled:opacity-35 text-[#475569] transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            disabled={isBusy || index === total - 1}
            onClick={() => onMove(item.itemId, 'down')}
            title="Đưa xuống dưới"
            aria-label="Đưa xuống dưới"
            className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] disabled:opacity-35 text-[#475569] transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            <ArrowDown className="w-3.5 h-3.5" />
          </button>

          {item.kind === 'image' && item.dataUrl ? (
            <button
              type="button"
              onClick={handleDownloadImage}
              title={`Tải xuống ${item.fileName}`}
              className="h-7 px-2 inline-flex items-center justify-center gap-1 rounded-lg border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] text-[11px] font-bold text-[#2563eb] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3 h-3 shrink-0" />
              <span>Tải về</span>
            </button>
          ) : blobUrl ? (
            <a
              href={blobUrl}
              download={item.fileName}
              title={`Tải xuống ${item.fileName}`}
              className="h-7 px-2 inline-flex items-center justify-center gap-1 rounded-lg border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] text-[11px] font-bold text-[#2563eb] transition-colors whitespace-nowrap"
            >
              <Download className="w-3 h-3 shrink-0" />
              <span>Tải về</span>
            </a>
          ) : null}

          {confirmDelete ? (
            <div className="inline-flex items-center gap-1 rounded-lg bg-[#fff1f2] border border-[#fecdd3] px-1 py-0.5">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onDelete(item)}
                className="h-6 px-2 rounded-md bg-[#e11d48] hover:bg-[#be123c] text-[11px] font-bold text-white cursor-pointer whitespace-nowrap"
              >
                {isBusy ? '...' : 'Xóa'}
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setConfirmDelete(false)}
                className="h-6 px-1.5 rounded-md bg-white border border-[#e2e8f0] text-[11px] font-semibold text-[#475569] cursor-pointer"
              >
                Hủy
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setConfirmDelete(true)}
              title="Xóa mục này"
              aria-label="Xóa mục này"
              className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[#be123c] transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
      )}

      {/* Card Body: Responsive Viewport-Fitted Image on PC, Full-Width on Mobile */}
      {item.kind === 'image' && item.dataUrl ? (
        <div className="relative group bg-[#f4f7fb] md:p-3.5 flex items-center justify-center">
          <button
            type="button"
            onClick={() => onOpenZoom(item)}
            className="block w-full md:w-auto max-w-full text-left cursor-zoom-in focus:outline-none"
            title="Nhấn để phóng to hình ảnh"
          >
            <img
              src={item.dataUrl}
              alt={item.title}
              loading="lazy"
              decoding="async"
              className="w-full md:w-auto md:max-w-full md:max-h-[72vh] h-auto object-contain block mx-auto md:rounded-xl md:shadow-[0_4px_18px_rgba(15,23,42,0.08)] md:border md:border-[#e2e8f0]"
            />
          </button>
          <button
            type="button"
            onClick={() => onOpenZoom(item)}
            className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-xl bg-[#0f172a]/75 hover:bg-[#0f172a]/90 text-white px-2.5 py-1.5 text-[11.5px] font-bold backdrop-blur-xs shadow-sm transition-opacity md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
            <span>Phóng to</span>
          </button>
        </div>
      ) : (isLoadingPayload || (item.chunkCount > 0 && !item.dataUrl)) &&
        !isSpreadsheet &&
        !hasText ? (
        <div className="p-8 bg-[#f8fafc] flex items-center justify-center gap-2.5 text-[#475569]">
          <Loader2 className="w-5 h-5 animate-spin text-[#2563eb]" />
          <span className="text-[12.5px] font-semibold">
            Đang tải nội dung {item.kind === 'image' ? 'hình ảnh' : 'tệp'} từ đám mây...
          </span>
        </div>
      ) : isPdf && blobUrl ? (
        <div className="bg-[#f1f5f9]">
          <iframe
            src={blobUrl}
            title={item.title}
            className="w-full h-[500px] sm:h-[700px] bg-white border-0 block"
          />
          <div className="px-3 py-2 sm:px-4 bg-[#f8fafc] border-t border-[#e2e8f0] flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11.5px] text-[#64748b] truncate max-w-full sm:max-w-[60%]">
              {item.fileName}
            </span>
            <div className="flex items-center gap-2">
              <a
                href={blobUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-white px-3 py-1.5 text-[12px] font-bold transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Mở xem toàn màn hình</span>
              </a>
            </div>
          </div>
        </div>
      ) : isSpreadsheet ? (
        <ExcelPromotionList
          item={item}
          blobUrl={blobUrl}
          showTitleHeader={!isAdmin}
          onNotify={onNotify}
        />
      ) : hasText ? (
        <div className="p-3.5 sm:p-5 bg-[#fcfdff]">
          <pre className="whitespace-pre-wrap break-words font-sans text-[13px] sm:text-[14px] leading-relaxed text-[#1e293b] max-h-[520px] overflow-y-auto">
            {item.textPreview}
          </pre>
        </div>
      ) : (
        <div className="p-4 sm:p-6 bg-[#f8fafc] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[#eff6ff] text-[#2563eb] flex items-center justify-center shrink-0">
              <FileText className="w-5.5 h-5.5" />
            </div>
            <div className="min-w-0">
              <p className="text-[13.5px] sm:text-[14.5px] font-bold text-[#0f172a] break-all">
                {item.fileName}
              </p>
              <p className="text-[12px] text-[#64748b] mt-0.5">
                Tệp đính kèm ({formatFileSizeVN(item.fileSize)}) · Nhấn tải về hoặc mở trực tiếp
              </p>
            </div>
          </div>

          {blobUrl && (
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={blobUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#bfdbfe] bg-white hover:bg-[#eff6ff] text-[#2563eb] px-3 py-2 text-[12.5px] font-bold transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Mở file</span>
              </a>
              <a
                href={blobUrl}
                download={item.fileName}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-white px-3.5 py-2 text-[12.5px] font-bold transition-colors whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>Tải xuống</span>
              </a>
            </div>
          )}
        </div>
      )}
    </article>
  );
};

export const PromotionsView: React.FC<PromotionsViewProps> = ({
  currentUser,
  isAdmin,
  onNotify,
  focusRequest,
}) => {
  const initialCacheRef = useRef<ReturnType<typeof readCachedPromotionsSnapshot> | null>(null);
  if (initialCacheRef.current === null) {
    initialCacheRef.current = readCachedPromotionsSnapshot();
  }
  const initialCache = initialCacheRef.current;

  const [items, setItems] = useState<PromotionItem[]>(() => initialCache.items);
  const [itemIds, setItemIds] = useState<string[]>(() => initialCache.itemIds);
  const [metaPromoGroups, setMetaPromoGroups] = useState<ProcedureGroupMeta[]>(
    () => initialCache.promoGroups
  );
  const [metaAfterSalesGroups, setMetaAfterSalesGroups] = useState<ProcedureGroupMeta[]>(
    () => initialCache.afterSalesGroups
  );
  const [metaRegulationGroups, setMetaRegulationGroups] = useState<ProcedureGroupMeta[]>(
    () => initialCache.regulationGroups
  );
  const [metaProcedureGroups, setMetaProcedureGroups] = useState<ProcedureGroupMeta[]>(
    () => initialCache.procedureGroups
  );
  const [metaStoreRuleGroups, setMetaStoreRuleGroups] = useState<ProcedureGroupMeta[]>(
    () => initialCache.storeRuleGroups
  );
  const [metaPriceListGroups, setMetaPriceListGroups] = useState<ProcedureGroupMeta[]>(
    () => initialCache.priceListGroups
  );
  const [isLoading, setIsLoading] = useState(() => !initialCache.hasCache);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadingLabel, setUploadingLabel] = useState('');
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<PromoTab>('image');
  const [selectedFileId, setSelectedFileId] = useState<string>('');
  const [selectedPromoGroupId, setSelectedPromoGroupId] = useState<string>('');
  const [selectedAfterSalesGroupId, setSelectedAfterSalesGroupId] = useState<string>('');
  const [selectedRegulationGroupId, setSelectedRegulationGroupId] = useState<string>('');
  const [selectedProcedureGroupId, setSelectedProcedureGroupId] = useState<string>('');
  const [selectedStoreRuleGroupId, setSelectedStoreRuleGroupId] = useState<string>('');
  const [selectedPriceListGroupId, setSelectedPriceListGroupId] = useState<string>('');
  const [isRenamingProcedureTab, setIsRenamingProcedureTab] = useState(false);
  const [procedureTitleDraft, setProcedureTitleDraft] = useState('');
  const [isSavingProcedureGroupName, setIsSavingProcedureGroupName] = useState(false);
  const [isCreatingProcedureGroup, setIsCreatingProcedureGroup] = useState(false);
  const [isDeletingProcedureGroup, setIsDeletingProcedureGroup] = useState(false);
  const [isReorderingGroups, setIsReorderingGroups] = useState(false);
  const [draggingGroupId, setDraggingGroupId] = useState<string | null>(null);
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null);
  const [draggingFileTabId, setDraggingFileTabId] = useState<string | null>(null);
  const [dragOverFileTabId, setDragOverFileTabId] = useState<string | null>(null);
  const [hasAutoPickedTab, setHasAutoPickedTab] = useState(false);
  const [zoomItem, setZoomItem] = useState<PromotionItem | null>(null);
  const [zoomFullSize, setZoomFullSize] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [loadingPayloadIds, setLoadingPayloadIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!focusRequest || focusRequest.module !== 'promotions') return;
    const validTabs: PromoTab[] = [
      'image',
      'file',
      'after_sales',
      'regulations',
      'procedures',
      'store_rules',
      'price_lists',
    ];
    const sub = focusRequest.target.subTab as PromoTab | undefined;
    if (sub && validTabs.includes(sub)) {
      setActiveTab(sub);
      setHasAutoPickedTab(true);
    }
    if (focusRequest.target.recordId) {
      if (sub === 'file') {
        setSelectedFileId(focusRequest.target.recordId);
      } else if (sub === 'image') {
        setSelectedPromoGroupId(focusRequest.target.recordId);
      } else if (sub === 'after_sales') {
        setSelectedAfterSalesGroupId(focusRequest.target.recordId);
      } else if (sub === 'regulations') {
        setSelectedRegulationGroupId(focusRequest.target.recordId);
      } else if (sub === 'procedures') {
        setSelectedProcedureGroupId(focusRequest.target.recordId);
      } else if (sub === 'store_rules') {
        setSelectedStoreRuleGroupId(focusRequest.target.recordId);
      } else if (sub === 'price_lists') {
        setSelectedPriceListGroupId(focusRequest.target.recordId);
      }
    }
  }, [focusRequest?.token]);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const appendProcedureImageInputRef = useRef<HTMLInputElement | null>(null);
  const lastMetaRef = useRef<{ idsKey: string; groupsKey: string; revision: number } | null>(null);
  const draggingPillRef = useRef(false);

  const loadItemsForIds = useCallback(
    async (ids: string[], forceRefresh = false) => {
      if (ids.length === 0) {
        setItems([]);
        setIsLoading(false);
        setIsSyncing(false);
        return;
      }
      setIsSyncing(true);
      try {
        const fetched = await fetchPromotionItemsByIds(ids, { forceRefresh });
        setItems(fetched);
      } catch (err) {
        onNotify(
          'error',
          formatCloudSyncError(err, 'Không thể tải danh sách chương trình khuyến mãi.')
        );
      } finally {
        setIsLoading(false);
        setIsSyncing(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    let active = true;
    const unsub = subscribePromotionsMeta(
      (meta) => {
        if (!active) return;
        const idsKey = meta.itemIds.join(',');
        const groupsKey = JSON.stringify([
          meta.promoGroups,
          meta.afterSalesGroups,
          meta.regulationGroups,
          meta.procedureGroups,
          meta.storeRuleGroups,
          meta.priceListGroups,
        ]);
        const prev = lastMetaRef.current;
        const onlyGroupsChanged =
          prev !== null && prev.idsKey === idsKey && prev.groupsKey !== groupsKey;
        const shouldForceRefresh =
          prev !== null &&
          prev.idsKey === idsKey &&
          prev.revision !== meta.revision &&
          !onlyGroupsChanged;
        lastMetaRef.current = { idsKey, groupsKey, revision: meta.revision };
        setItemIds(meta.itemIds);
        setMetaPromoGroups(meta.promoGroups);
        setMetaAfterSalesGroups(meta.afterSalesGroups);
        setMetaRegulationGroups(meta.regulationGroups);
        setMetaProcedureGroups(meta.procedureGroups);
        setMetaStoreRuleGroups(meta.storeRuleGroups);
        setMetaPriceListGroups(meta.priceListGroups);
        if (!onlyGroupsChanged) {
          void loadItemsForIds(meta.itemIds, shouldForceRefresh);
        }
      },
      (err) => {
        if (!active) return;
        setIsLoading(false);
        onNotify(
          'error',
          formatCloudSyncError(err, 'Không thể đồng bộ dữ liệu Chương trình khuyến mãi.')
        );
      }
    );
    return () => {
      active = false;
      unsub();
    };
  }, [loadItemsForIds, onNotify]);

  // Close lightbox on Escape key
  useEffect(() => {
    if (!zoomItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setZoomItem(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomItem]);

  const activeUploadSection: PromotionSection =
    activeTab === 'after_sales'
      ? 'after_sales'
      : activeTab === 'regulations'
      ? 'regulations'
      : activeTab === 'procedures'
      ? 'procedures'
      : activeTab === 'store_rules'
      ? 'store_rules'
      : activeTab === 'price_lists'
      ? 'price_lists'
      : 'promo';

  const handleUploadFiles = async (
    fileList: FileList | File[],
    kind: PromotionItemKind,
    groupOverride?: { groupId: string; groupName: string } | null
  ) => {
    const selected = Array.from(fileList);
    if (selected.length === 0) return;

    const targetSection = activeUploadSection;
    const isTargetGrouped =
      targetSection === 'after_sales' ||
      targetSection === 'regulations' ||
      targetSection === 'procedures' ||
      targetSection === 'store_rules' ||
      targetSection === 'price_lists' ||
      (targetSection === 'promo' && kind === 'image');
    const sectionName =
      targetSection === 'after_sales'
        ? 'Hậu mãi'
        : targetSection === 'regulations'
        ? 'Quy định'
        : targetSection === 'procedures'
        ? 'Quy trình'
        : targetSection === 'store_rules'
        ? 'Quy định cửa hàng'
        : targetSection === 'price_lists'
        ? 'Các bảng giá'
        : 'CTKM';

    setIsUploading(true);
    setUploadingLabel(
      kind === 'image'
        ? `Đang nén & tải lên ${selected.length} hình ảnh (${sectionName})...`
        : `Đang xử lý & tải lên ${selected.length} tệp tin (${sectionName})...`
    );

    try {
      const created = await uploadPromotionItems(
        selected,
        kind,
        {
          code: currentUser.code,
          name: currentUser.name,
        },
        targetSection,
        isTargetGrouped ? groupOverride : null
      );
      if (created.length > 0) {
        if (targetSection === 'promo') {
          const uploadedFile = created.find((it) => it.kind === 'file');
          const uploadedImage = created.find((it) => it.kind === 'image');
          if (uploadedFile && !uploadedImage) {
            setActiveTab('file');
            setSelectedFileId(uploadedFile.itemId);
          } else if (uploadedImage) {
            const batchGroupId = uploadedImage.groupId || uploadedImage.itemId;
            setActiveTab('image');
            setSelectedPromoGroupId(batchGroupId);
            setIsRenamingProcedureTab(false);
            if (uploadedFile) setSelectedFileId(uploadedFile.itemId);
          } else if (uploadedFile) {
            setSelectedFileId(uploadedFile.itemId);
          }
        } else if (targetSection === 'after_sales') {
          const batchGroupId = created[0].groupId || created[0].itemId;
          setActiveTab('after_sales');
          setSelectedAfterSalesGroupId(batchGroupId);
          setIsRenamingProcedureTab(false);
        } else if (targetSection === 'regulations') {
          const batchGroupId = created[0].groupId || created[0].itemId;
          setActiveTab('regulations');
          setSelectedRegulationGroupId(batchGroupId);
          setIsRenamingProcedureTab(false);
        } else if (targetSection === 'procedures') {
          const batchGroupId = created[0].groupId || created[0].itemId;
          setActiveTab('procedures');
          setSelectedProcedureGroupId(batchGroupId);
          setIsRenamingProcedureTab(false);
        } else if (targetSection === 'store_rules') {
          const batchGroupId = created[0].groupId || created[0].itemId;
          setActiveTab('store_rules');
          setSelectedStoreRuleGroupId(batchGroupId);
          setIsRenamingProcedureTab(false);
        } else if (targetSection === 'price_lists') {
          const batchGroupId = created[0].groupId || created[0].itemId;
          setActiveTab('price_lists');
          setSelectedPriceListGroupId(batchGroupId);
          setIsRenamingProcedureTab(false);
        }
        onNotify(
          'success',
          isTargetGrouped && groupOverride
            ? `Đã thêm ${created.length} ${kind === 'image' ? 'hình ảnh' : 'tài liệu'} vào mục "${groupOverride.groupName}".`
            : `Đã thêm ${created.length} ${kind === 'image' ? 'hình ảnh' : 'tài liệu'} vào mục ${sectionName}.`
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message && !err.message.startsWith('{')
          ? err.message
          : formatCloudSyncError(err, 'Không thể tải tệp lên. Vui lòng thử lại.');
      onNotify('error', msg);
    } finally {
      setIsUploading(false);
      setUploadingLabel('');
      if (imageInputRef.current) imageInputRef.current.value = '';
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (appendProcedureImageInputRef.current) appendProcedureImageInputRef.current.value = '';
    }
  };

  const handleMove = async (itemId: string, direction: 'up' | 'down', swapWithItemId?: string) => {
    setBusyItemId(itemId);
    try {
      await reorderPromotionItem(
        itemId,
        direction,
        {
          code: currentUser.code,
          name: currentUser.name,
        },
        swapWithItemId
      );
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể đổi thứ tự mục này.'));
    } finally {
      setBusyItemId(null);
    }
  };

  const handleRename = async (itemId: string, nextTitle: string) => {
    setBusyItemId(itemId);
    try {
      const saved = await renamePromotionItem(itemId, nextTitle, {
        code: currentUser.code,
        name: currentUser.name,
      });
      setItems((prev) =>
        prev.map((it) => (it.itemId === itemId ? { ...it, title: saved } : it))
      );
      onNotify('success', 'Đã cập nhật tiêu đề.');
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể đổi tiêu đề.'));
    } finally {
      setBusyItemId(null);
    }
  };

  const handleDelete = async (item: PromotionItem) => {
    setBusyItemId(item.itemId);
    try {
      await deletePromotionItem(item, {
        code: currentUser.code,
        name: currentUser.name,
      });
      onNotify('success', `Đã xóa "${item.title}".`);
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể xóa mục này.'));
    } finally {
      setBusyItemId(null);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (draggingPillRef.current) return;
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length === 0) return;
    const allImages = dropped.every((f) => f.type.startsWith('image/'));
    const targetGroup =
      activeGroupedSection && activeGroup
        ? { groupId: activeGroup.groupId, groupName: activeGroup.name }
        : null;
    void handleUploadFiles(dropped, allImages ? 'image' : 'file', targetGroup);
  };

  const imageItems = useMemo(
    () => items.filter((it) => it.section === 'promo' && it.kind === 'image'),
    [items]
  );
  const fileItems = useMemo(
    () => items.filter((it) => it.section === 'promo' && it.kind === 'file'),
    [items]
  );
  const afterSalesItems = useMemo(
    () => items.filter((it) => it.section === 'after_sales'),
    [items]
  );
  const regulationItems = useMemo(
    () => items.filter((it) => it.section === 'regulations'),
    [items]
  );
  const procedureItems = useMemo(
    () => items.filter((it) => it.section === 'procedures'),
    [items]
  );
  const storeRuleItems = useMemo(
    () => items.filter((it) => it.section === 'store_rules'),
    [items]
  );
  const priceListItems = useMemo(
    () => items.filter((it) => it.section === 'price_lists'),
    [items]
  );

  // Merge legacy item-derived groups and persistent registered groups (including empty newly-created tabs) in stable order
  const promoGroups = useMemo(
    () => buildGroupedSubSections(imageItems, metaPromoGroups),
    [imageItems, metaPromoGroups]
  );

  const afterSalesGroups = useMemo(
    () => buildGroupedSubSections(afterSalesItems, metaAfterSalesGroups),
    [afterSalesItems, metaAfterSalesGroups]
  );

  const regulationGroups = useMemo(
    () => buildGroupedSubSections(regulationItems, metaRegulationGroups),
    [regulationItems, metaRegulationGroups]
  );

  const procedureGroups = useMemo(
    () => buildGroupedSubSections(procedureItems, metaProcedureGroups),
    [procedureItems, metaProcedureGroups]
  );

  const storeRuleGroups = useMemo(
    () => buildGroupedSubSections(storeRuleItems, metaStoreRuleGroups),
    [storeRuleItems, metaStoreRuleGroups]
  );

  const priceListGroups = useMemo(
    () => buildGroupedSubSections(priceListItems, metaPriceListGroups),
    [priceListItems, metaPriceListGroups]
  );

  const imageCount = promoGroups.length;
  const fileCount = fileItems.length;
  const afterSalesCount = afterSalesGroups.length;
  const regulationCount = regulationGroups.length;
  const procedureCount = procedureGroups.length;
  const storeRuleCount = storeRuleGroups.length;
  const priceListCount = priceListGroups.length;

  // On first load, if there are no promo images yet, open the first non-empty tab
  useEffect(() => {
    if (isLoading || hasAutoPickedTab) return;
    if (imageCount === 0) {
      if (fileCount > 0) setActiveTab('file');
      else if (afterSalesCount > 0) setActiveTab('after_sales');
      else if (regulationCount > 0) setActiveTab('regulations');
      else if (procedureCount > 0) setActiveTab('procedures');
      else if (storeRuleCount > 0) setActiveTab('store_rules');
      else if (priceListCount > 0) setActiveTab('price_lists');
    }
    setHasAutoPickedTab(true);
  }, [
    isLoading,
    hasAutoPickedTab,
    imageCount,
    fileCount,
    afterSalesCount,
    regulationCount,
    procedureCount,
    storeRuleCount,
    priceListCount,
  ]);

  const effectiveSelectedFileId = useMemo(() => {
    if (fileItems.length === 0) return '';
    if (selectedFileId && fileItems.some((it) => it.itemId === selectedFileId)) {
      return selectedFileId;
    }
    return fileItems[0].itemId;
  }, [fileItems, selectedFileId]);

  const effectiveSelectedPromoGroupId = useMemo(() => {
    if (promoGroups.length === 0) return '';
    if (
      selectedPromoGroupId &&
      promoGroups.some((g) => g.groupId === selectedPromoGroupId)
    ) {
      return selectedPromoGroupId;
    }
    return promoGroups[0].groupId;
  }, [promoGroups, selectedPromoGroupId]);

  const effectiveSelectedAfterSalesGroupId = useMemo(() => {
    if (afterSalesGroups.length === 0) return '';
    if (
      selectedAfterSalesGroupId &&
      afterSalesGroups.some((g) => g.groupId === selectedAfterSalesGroupId)
    ) {
      return selectedAfterSalesGroupId;
    }
    return afterSalesGroups[0].groupId;
  }, [afterSalesGroups, selectedAfterSalesGroupId]);

  const effectiveSelectedRegulationGroupId = useMemo(() => {
    if (regulationGroups.length === 0) return '';
    if (
      selectedRegulationGroupId &&
      regulationGroups.some((g) => g.groupId === selectedRegulationGroupId)
    ) {
      return selectedRegulationGroupId;
    }
    return regulationGroups[0].groupId;
  }, [regulationGroups, selectedRegulationGroupId]);

  const effectiveSelectedProcedureGroupId = useMemo(() => {
    if (procedureGroups.length === 0) return '';
    if (
      selectedProcedureGroupId &&
      procedureGroups.some((g) => g.groupId === selectedProcedureGroupId)
    ) {
      return selectedProcedureGroupId;
    }
    return procedureGroups[0].groupId;
  }, [procedureGroups, selectedProcedureGroupId]);

  const effectiveSelectedStoreRuleGroupId = useMemo(() => {
    if (storeRuleGroups.length === 0) return '';
    if (
      selectedStoreRuleGroupId &&
      storeRuleGroups.some((g) => g.groupId === selectedStoreRuleGroupId)
    ) {
      return selectedStoreRuleGroupId;
    }
    return storeRuleGroups[0].groupId;
  }, [storeRuleGroups, selectedStoreRuleGroupId]);

  const effectiveSelectedPriceListGroupId = useMemo(() => {
    if (priceListGroups.length === 0) return '';
    if (
      selectedPriceListGroupId &&
      priceListGroups.some((g) => g.groupId === selectedPriceListGroupId)
    ) {
      return selectedPriceListGroupId;
    }
    return priceListGroups[0].groupId;
  }, [priceListGroups, selectedPriceListGroupId]);

  const activePromoGroup = useMemo(
    () => promoGroups.find((g) => g.groupId === effectiveSelectedPromoGroupId) ?? null,
    [promoGroups, effectiveSelectedPromoGroupId]
  );

  const activeAfterSalesGroup = useMemo(
    () =>
      afterSalesGroups.find((g) => g.groupId === effectiveSelectedAfterSalesGroupId) ?? null,
    [afterSalesGroups, effectiveSelectedAfterSalesGroupId]
  );

  const activeRegulationGroup = useMemo(
    () =>
      regulationGroups.find((g) => g.groupId === effectiveSelectedRegulationGroupId) ?? null,
    [regulationGroups, effectiveSelectedRegulationGroupId]
  );

  const activeProcedureGroup = useMemo(
    () =>
      procedureGroups.find((g) => g.groupId === effectiveSelectedProcedureGroupId) ?? null,
    [procedureGroups, effectiveSelectedProcedureGroupId]
  );

  const activeStoreRuleGroup = useMemo(
    () =>
      storeRuleGroups.find((g) => g.groupId === effectiveSelectedStoreRuleGroupId) ?? null,
    [storeRuleGroups, effectiveSelectedStoreRuleGroupId]
  );

  const activePriceListGroup = useMemo(
    () =>
      priceListGroups.find((g) => g.groupId === effectiveSelectedPriceListGroupId) ?? null,
    [priceListGroups, effectiveSelectedPriceListGroupId]
  );

  const activeGroupedSection: GroupedPromotionSection | null =
    activeTab === 'image'
      ? 'promo'
      : activeTab === 'after_sales'
      ? 'after_sales'
      : activeTab === 'regulations'
      ? 'regulations'
      : activeTab === 'procedures'
      ? 'procedures'
      : activeTab === 'store_rules'
      ? 'store_rules'
      : activeTab === 'price_lists'
      ? 'price_lists'
      : null;

  const getSectionLabel = (section: GroupedPromotionSection): string =>
    section === 'promo'
      ? 'CTKM'
      : section === 'after_sales'
      ? 'Hậu mãi'
      : section === 'regulations'
      ? 'Quy định'
      : section === 'store_rules'
      ? 'Quy định cửa hàng'
      : section === 'price_lists'
      ? 'Các bảng giá'
      : 'Quy trình';

  const activeGroupedLabel = activeGroupedSection
    ? getSectionLabel(activeGroupedSection)
    : 'Quy trình';

  const activeGroupedList =
    activeGroupedSection === 'promo'
      ? promoGroups
      : activeGroupedSection === 'after_sales'
      ? afterSalesGroups
      : activeGroupedSection === 'regulations'
      ? regulationGroups
      : activeGroupedSection === 'store_rules'
      ? storeRuleGroups
      : activeGroupedSection === 'price_lists'
      ? priceListGroups
      : procedureGroups;

  const activeGroupedSelectedId =
    activeGroupedSection === 'promo'
      ? effectiveSelectedPromoGroupId
      : activeGroupedSection === 'after_sales'
      ? effectiveSelectedAfterSalesGroupId
      : activeGroupedSection === 'regulations'
      ? effectiveSelectedRegulationGroupId
      : activeGroupedSection === 'store_rules'
      ? effectiveSelectedStoreRuleGroupId
      : activeGroupedSection === 'price_lists'
      ? effectiveSelectedPriceListGroupId
      : effectiveSelectedProcedureGroupId;

  const activeGroup =
    activeGroupedSection === 'promo'
      ? activePromoGroup
      : activeGroupedSection === 'after_sales'
      ? activeAfterSalesGroup
      : activeGroupedSection === 'regulations'
      ? activeRegulationGroup
      : activeGroupedSection === 'store_rules'
      ? activeStoreRuleGroup
      : activeGroupedSection === 'price_lists'
      ? activePriceListGroup
      : activeProcedureGroup;

  const selectGroupForActiveSection = (groupId: string) => {
    if (activeGroupedSection === 'promo') {
      setSelectedPromoGroupId(groupId);
    } else if (activeGroupedSection === 'after_sales') {
      setSelectedAfterSalesGroupId(groupId);
    } else if (activeGroupedSection === 'regulations') {
      setSelectedRegulationGroupId(groupId);
    } else if (activeGroupedSection === 'store_rules') {
      setSelectedStoreRuleGroupId(groupId);
    } else if (activeGroupedSection === 'price_lists') {
      setSelectedPriceListGroupId(groupId);
    } else {
      setSelectedProcedureGroupId(groupId);
    }
  };

  useEffect(() => {
    setIsRenamingProcedureTab(false);
    setProcedureTitleDraft(activeGroup?.name ?? '');
  }, [activeGroupedSection, activeGroupedSelectedId, activeGroup?.name]);

  const handleCreateGroupedSubSection = async () => {
    if (!activeGroupedSection || isCreatingProcedureGroup) return;
    const section = activeGroupedSection;
    const sectionLabel = getSectionLabel(section);
    const currentGroups =
      section === 'promo'
        ? promoGroups
        : section === 'after_sales'
        ? afterSalesGroups
        : section === 'regulations'
        ? regulationGroups
        : section === 'store_rules'
        ? storeRuleGroups
        : section === 'price_lists'
        ? priceListGroups
        : procedureGroups;
    setIsCreatingProcedureGroup(true);
    try {
      const nextNum = currentGroups.length + 1;
      const defaultName = `${sectionLabel} ${nextNum}`;
      const created = await createProcedureGroup(
        defaultName,
        {
          code: currentUser.code,
          name: currentUser.name,
        },
        section
      );
      if (section === 'promo') {
        setMetaPromoGroups((prev) =>
          prev.some((g) => g.groupId === created.groupId) ? prev : [...prev, created]
        );
        setActiveTab('image');
        setSelectedPromoGroupId(created.groupId);
      } else if (section === 'after_sales') {
        setMetaAfterSalesGroups((prev) =>
          prev.some((g) => g.groupId === created.groupId) ? prev : [...prev, created]
        );
        setActiveTab('after_sales');
        setSelectedAfterSalesGroupId(created.groupId);
      } else if (section === 'regulations') {
        setMetaRegulationGroups((prev) =>
          prev.some((g) => g.groupId === created.groupId) ? prev : [...prev, created]
        );
        setActiveTab('regulations');
        setSelectedRegulationGroupId(created.groupId);
      } else if (section === 'store_rules') {
        setMetaStoreRuleGroups((prev) =>
          prev.some((g) => g.groupId === created.groupId) ? prev : [...prev, created]
        );
        setActiveTab('store_rules');
        setSelectedStoreRuleGroupId(created.groupId);
      } else if (section === 'price_lists') {
        setMetaPriceListGroups((prev) =>
          prev.some((g) => g.groupId === created.groupId) ? prev : [...prev, created]
        );
        setActiveTab('price_lists');
        setSelectedPriceListGroupId(created.groupId);
      } else {
        setMetaProcedureGroups((prev) =>
          prev.some((g) => g.groupId === created.groupId) ? prev : [...prev, created]
        );
        setActiveTab('procedures');
        setSelectedProcedureGroupId(created.groupId);
      }
      setProcedureTitleDraft(created.name);
      setIsRenamingProcedureTab(false);
      onNotify(
        'success',
        `Đã tạo mục "${created.name}". Bạn có thể thêm ảnh vào mục này hoặc đổi tên mục.`
      );
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, `Không thể tạo mục ${sectionLabel} mới.`));
    } finally {
      setIsCreatingProcedureGroup(false);
    }
  };

  const handleSaveGroupedTabTitle = async () => {
    if (!activeGroupedSection || !activeGroup) return;
    const section = activeGroupedSection;
    const sectionLabel = getSectionLabel(section);
    const trimmed = procedureTitleDraft.trim();
    if (!trimmed) return;
    if (trimmed === activeGroup.name) {
      setIsRenamingProcedureTab(false);
      return;
    }
    setIsSavingProcedureGroupName(true);
    try {
      const targetIds = activeGroup.items.map((it) => it.itemId);
      const saved = await renameProcedureGroup(
        activeGroup.groupId,
        targetIds,
        trimmed,
        {
          code: currentUser.code,
          name: currentUser.name,
        },
        section
      );
      const idSet = new Set(targetIds);
      if (targetIds.length > 0) {
        setItems((prev) =>
          prev.map((it) => (idSet.has(it.itemId) ? { ...it, groupName: saved } : it))
        );
      }
      const updateGroupList = (prev: ProcedureGroupMeta[]) => {
        const exists = prev.some((g) => g.groupId === activeGroup.groupId);
        if (exists) {
          return prev.map((g) =>
            g.groupId === activeGroup.groupId ? { ...g, name: saved } : g
          );
        }
        return [{ groupId: activeGroup.groupId, name: saved }, ...prev];
      };
      if (section === 'promo') {
        setMetaPromoGroups(updateGroupList);
      } else if (section === 'after_sales') {
        setMetaAfterSalesGroups(updateGroupList);
      } else if (section === 'regulations') {
        setMetaRegulationGroups(updateGroupList);
      } else if (section === 'store_rules') {
        setMetaStoreRuleGroups(updateGroupList);
      } else if (section === 'price_lists') {
        setMetaPriceListGroups(updateGroupList);
      } else {
        setMetaProcedureGroups(updateGroupList);
      }
      onNotify('success', `Đã đổi tên mục ${sectionLabel}.`);
      setIsRenamingProcedureTab(false);
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, `Không thể đổi tên mục ${sectionLabel}.`));
    } finally {
      setIsSavingProcedureGroupName(false);
    }
  };

  const handleDeleteEmptyGroupedSubSection = async () => {
    if (
      !activeGroupedSection ||
      !activeGroup ||
      activeGroup.items.length > 0 ||
      isDeletingProcedureGroup
    ) {
      return;
    }
    const section = activeGroupedSection;
    const sectionLabel = getSectionLabel(section);
    setIsDeletingProcedureGroup(true);
    try {
      const removedName = activeGroup.name;
      await deleteProcedureGroup(
        activeGroup.groupId,
        [],
        {
          code: currentUser.code,
          name: currentUser.name,
        },
        section
      );
      if (section === 'promo') {
        setMetaPromoGroups((prev) =>
          prev.filter((g) => g.groupId !== activeGroup.groupId)
        );
      } else if (section === 'after_sales') {
        setMetaAfterSalesGroups((prev) =>
          prev.filter((g) => g.groupId !== activeGroup.groupId)
        );
      } else if (section === 'regulations') {
        setMetaRegulationGroups((prev) =>
          prev.filter((g) => g.groupId !== activeGroup.groupId)
        );
      } else if (section === 'store_rules') {
        setMetaStoreRuleGroups((prev) =>
          prev.filter((g) => g.groupId !== activeGroup.groupId)
        );
      } else if (section === 'price_lists') {
        setMetaPriceListGroups((prev) =>
          prev.filter((g) => g.groupId !== activeGroup.groupId)
        );
      } else {
        setMetaProcedureGroups((prev) =>
          prev.filter((g) => g.groupId !== activeGroup.groupId)
        );
      }
      onNotify('success', `Đã xóa mục trống "${removedName}".`);
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, `Không thể xóa mục ${sectionLabel} này.`));
    } finally {
      setIsDeletingProcedureGroup(false);
    }
  };

  const setMetaGroupsForSection = (
    section: GroupedPromotionSection,
    next: ProcedureGroupMeta[]
  ) => {
    if (section === 'promo') setMetaPromoGroups(next);
    else if (section === 'after_sales') setMetaAfterSalesGroups(next);
    else if (section === 'regulations') setMetaRegulationGroups(next);
    else if (section === 'store_rules') setMetaStoreRuleGroups(next);
    else if (section === 'price_lists') setMetaPriceListGroups(next);
    else setMetaProcedureGroups(next);
  };

  const getMetaGroupsForSection = (section: GroupedPromotionSection): ProcedureGroupMeta[] => {
    if (section === 'promo') return metaPromoGroups;
    if (section === 'after_sales') return metaAfterSalesGroups;
    if (section === 'regulations') return metaRegulationGroups;
    if (section === 'store_rules') return metaStoreRuleGroups;
    if (section === 'price_lists') return metaPriceListGroups;
    return metaProcedureGroups;
  };

  const handleReorderGroupedSubSections = async (fromIndex: number, toIndex: number) => {
    if (
      !isAdmin ||
      !activeGroupedSection ||
      isReorderingGroups ||
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= activeGroupedList.length ||
      toIndex >= activeGroupedList.length
    ) {
      return;
    }

    const section = activeGroupedSection;
    const sectionLabel = getSectionLabel(section);
    const prevMeta = getMetaGroupsForSection(section);
    const reordered = [...activeGroupedList];
    const [moved] = reordered.splice(fromIndex, 1);
    reordered.splice(toIndex, 0, moved);
    const nextMeta: ProcedureGroupMeta[] = reordered.map((g) => ({
      groupId: g.groupId,
      name: g.name,
    }));

    setMetaGroupsForSection(section, nextMeta);
    setIsReorderingGroups(true);
    try {
      const saved = await reorderProcedureGroups(nextMeta, section, {
        code: currentUser.code,
        name: currentUser.name,
      });
      setMetaGroupsForSection(section, saved);
    } catch (err) {
      setMetaGroupsForSection(section, prevMeta);
      onNotify(
        'error',
        formatCloudSyncError(err, `Không thể đổi thứ tự mục ${sectionLabel}.`)
      );
    } finally {
      setIsReorderingGroups(false);
    }
  };

  const handleMoveActiveGroup = (delta: -1 | 1) => {
    if (!activeGroup) return;
    const currentIdx = activeGroupedList.findIndex((g) => g.groupId === activeGroup.groupId);
    if (currentIdx === -1) return;
    void handleReorderGroupedSubSections(currentIdx, currentIdx + delta);
  };

  const handleReorderFileTabs = async (fromIndex: number, toIndex: number) => {
    if (
      !isAdmin ||
      isReorderingGroups ||
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= fileItems.length ||
      toIndex >= fileItems.length
    ) {
      return;
    }

    const reorderedFiles = [...fileItems];
    const [moved] = reorderedFiles.splice(fromIndex, 1);
    reorderedFiles.splice(toIndex, 0, moved);
    const orderedFileIds = reorderedFiles.map((f) => f.itemId);

    // Optimistically reorder file items in local state
    const prevItems = items;
    const fileIdSet = new Set(orderedFileIds);
    const slots: number[] = [];
    items.forEach((it, idx) => {
      if (fileIdSet.has(it.itemId)) slots.push(idx);
    });
    if (slots.length === reorderedFiles.length) {
      const nextItems = [...items];
      slots.forEach((slotIdx, i) => {
        nextItems[slotIdx] = reorderedFiles[i];
      });
      setItems(nextItems);
    }

    setIsReorderingGroups(true);
    try {
      await reorderPromotionItemsSubset(orderedFileIds, {
        code: currentUser.code,
        name: currentUser.name,
      });
    } catch (err) {
      setItems(prevItems);
      onNotify('error', formatCloudSyncError(err, 'Không thể đổi thứ tự tệp.'));
    } finally {
      setIsReorderingGroups(false);
    }
  };

  const activeGroupIndex = activeGroup
    ? activeGroupedList.findIndex((g) => g.groupId === activeGroup.groupId)
    : -1;
  const activeFileIndex = effectiveSelectedFileId
    ? fileItems.findIndex((fi) => fi.itemId === effectiveSelectedFileId)
    : -1;

  const tabItems =
    activeTab === 'image'
      ? activePromoGroup?.items ?? []
      : activeTab === 'file'
      ? fileItems
      : activeTab === 'after_sales'
      ? activeAfterSalesGroup?.items ?? []
      : activeTab === 'regulations'
      ? activeRegulationGroup?.items ?? []
      : activeTab === 'procedures'
      ? activeProcedureGroup?.items ?? []
      : activeTab === 'store_rules'
      ? activeStoreRuleGroup?.items ?? []
      : activePriceListGroup?.items ?? [];

  const visibleItems = useMemo(() => {
    if (activeTab === 'file') {
      if (!effectiveSelectedFileId) return [];
      return fileItems.filter((it) => it.itemId === effectiveSelectedFileId);
    }
    return tabItems;
  }, [activeTab, fileItems, effectiveSelectedFileId, tabItems]);

  const hasWideFileContent = useMemo(
    () =>
      activeTab === 'file' ||
      visibleItems.some((it) => it.kind === 'file'),
    [activeTab, visibleItems]
  );

  // Lazy-load multi-chunk file/image payloads ONLY for items currently visible in the active tab
  useEffect(() => {
    const pending = visibleItems.filter((it) => it.chunkCount > 0 && !it.dataUrl);
    if (pending.length === 0) return;

    let cancelled = false;
    const pendingIds = pending.map((it) => it.itemId);
    setLoadingPayloadIds((prev) => {
      const next = { ...prev };
      for (const id of pendingIds) next[id] = true;
      return next;
    });

    const hydrateVisible = async () => {
      let cursor = 0;
      const workerCount = Math.min(2, pending.length);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (!cancelled && cursor < pending.length) {
            const target = pending[cursor++];
            try {
              const hydrated = await ensurePromotionItemPayload(target);
              if (cancelled) return;
              setItems((prev) =>
                prev.map((it) =>
                  it.itemId === hydrated.itemId
                    ? { ...it, dataUrl: hydrated.dataUrl }
                    : it
                )
              );
            } catch {
              // Keep card usable with preview/fallback
            } finally {
              if (!cancelled) {
                setLoadingPayloadIds((prev) => {
                  if (!prev[target.itemId]) return prev;
                  const next = { ...prev };
                  delete next[target.itemId];
                  return next;
                });
              }
            }
          }
        })
      );
    };

    void hydrateVisible();
    return () => {
      cancelled = true;
    };
  }, [visibleItems]);

  const sectionTabs: Array<{
    id: PromoTab;
    label: string;
    count: number;
    activeClass: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'image',
      label: 'CTKM',
      count: imageCount,
      activeClass: 'bg-white text-[#2563eb] shadow-xs',
      icon: <ImageIcon className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      id: 'file',
      label: 'Danh sách & File',
      count: fileCount,
      activeClass: 'bg-white text-[#1d4ed8] shadow-xs',
      icon: <FileText className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      id: 'after_sales',
      label: 'Hậu mãi',
      count: afterSalesCount,
      activeClass: 'bg-white text-[#0ea75b] shadow-xs',
      icon: <ShieldCheck className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      id: 'regulations',
      label: 'Quy định',
      count: regulationCount,
      activeClass: 'bg-white text-[#f58a07] shadow-xs',
      icon: <BookOpen className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      id: 'procedures',
      label: 'Quy trình',
      count: procedureCount,
      activeClass: 'bg-white text-[#7b5cf8] shadow-xs',
      icon: <ListChecks className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      id: 'store_rules',
      label: 'Quy định cửa hàng',
      count: storeRuleCount,
      activeClass: 'bg-white text-[#0d9488] shadow-xs',
      icon: <Store className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      id: 'price_lists',
      label: 'Các bảng giá',
      count: priceListCount,
      activeClass: 'bg-white text-[#be123c] shadow-xs',
      icon: <ReceiptText className="w-3.5 h-3.5 shrink-0" />,
    },
  ];

  const activeSectionTargetLabel =
    activeTab === 'after_sales'
      ? 'Hậu mãi'
      : activeTab === 'regulations'
      ? 'Quy định'
      : activeTab === 'procedures'
      ? 'Quy trình'
      : activeTab === 'store_rules'
      ? 'Quy định cửa hàng'
      : activeTab === 'price_lists'
      ? 'Các bảng giá'
      : 'Khuyến mãi';

  const groupBarTheme =
    activeGroupedSection === 'promo'
      ? {
          wrapper: 'border-[#bfdbfe] bg-[#eff6ff]/85',
          divider: 'border-[#bfdbfe]/70',
          pillActive: 'border-[#2563eb] bg-[#2563eb] text-white shadow-xs',
          pillIdle: 'border-[#bfdbfe] bg-white hover:bg-[#eff6ff] text-[#1e40af]',
          pillCountIdle: 'text-[#2563eb]',
          emptyHint: 'text-[#1d4ed8]/85',
          addBtn: 'bg-[#2563eb] hover:bg-[#1d4ed8]',
          secondaryBtn: 'border-[#93c5fd] bg-white hover:bg-[#eff6ff] text-[#1d4ed8]',
          input: 'border-[#60a5fa] focus:ring-[#2563eb]/25',
        }
      : activeGroupedSection === 'after_sales'
      ? {
          wrapper: 'border-[#a7f3d0] bg-[#ecfdf5]/85',
          divider: 'border-[#a7f3d0]/70',
          pillActive: 'border-[#059669] bg-[#059669] text-white shadow-xs',
          pillIdle: 'border-[#a7f3d0] bg-white hover:bg-[#ecfdf5] text-[#065f46]',
          pillCountIdle: 'text-[#059669]',
          emptyHint: 'text-[#047857]/85',
          addBtn: 'bg-[#059669] hover:bg-[#047857]',
          secondaryBtn: 'border-[#6ee7b7] bg-white hover:bg-[#ecfdf5] text-[#047857]',
          input: 'border-[#34d399] focus:ring-[#059669]/25',
        }
      : activeGroupedSection === 'regulations'
      ? {
          wrapper: 'border-[#fde68a] bg-[#fffbeb]/90',
          divider: 'border-[#fde68a]/80',
          pillActive: 'border-[#d97706] bg-[#d97706] text-white shadow-xs',
          pillIdle: 'border-[#fde68a] bg-white hover:bg-[#fffbeb] text-[#92400e]',
          pillCountIdle: 'text-[#d97706]',
          emptyHint: 'text-[#b45309]/85',
          addBtn: 'bg-[#d97706] hover:bg-[#b45309]',
          secondaryBtn: 'border-[#fcd34d] bg-white hover:bg-[#fffbeb] text-[#b45309]',
          input: 'border-[#fbbf24] focus:ring-[#d97706]/25',
        }
      : activeGroupedSection === 'store_rules'
      ? {
          wrapper: 'border-[#99f6e4] bg-[#f0fdfa]/85',
          divider: 'border-[#99f6e4]/70',
          pillActive: 'border-[#0d9488] bg-[#0d9488] text-white shadow-xs',
          pillIdle: 'border-[#99f6e4] bg-white hover:bg-[#f0fdfa] text-[#115e59]',
          pillCountIdle: 'text-[#0d9488]',
          emptyHint: 'text-[#0f766e]/85',
          addBtn: 'bg-[#0d9488] hover:bg-[#0f766e]',
          secondaryBtn: 'border-[#5eead4] bg-white hover:bg-[#f0fdfa] text-[#0f766e]',
          input: 'border-[#2dd4bf] focus:ring-[#0d9488]/25',
        }
      : activeGroupedSection === 'price_lists'
      ? {
          wrapper: 'border-[#fecdd3] bg-[#fff1f2]/85',
          divider: 'border-[#fecdd3]/70',
          pillActive: 'border-[#be123c] bg-[#be123c] text-white shadow-xs',
          pillIdle: 'border-[#fecdd3] bg-white hover:bg-[#fff1f2] text-[#9f1239]',
          pillCountIdle: 'text-[#be123c]',
          emptyHint: 'text-[#9f1239]/85',
          addBtn: 'bg-[#be123c] hover:bg-[#9f1239]',
          secondaryBtn: 'border-[#fda4af] bg-white hover:bg-[#fff1f2] text-[#be123c]',
          input: 'border-[#fb7185] focus:ring-[#be123c]/25',
        }
      : {
          wrapper: 'border-[#ddd6fe] bg-[#faf5ff]/85',
          divider: 'border-[#ddd6fe]/70',
          pillActive: 'border-[#6d28d9] bg-[#6d28d9] text-white shadow-xs',
          pillIdle: 'border-[#ddd6fe] bg-white hover:bg-[#f5f3ff] text-[#4c1d95]',
          pillCountIdle: 'text-[#7c3aed]',
          emptyHint: 'text-[#6d28d9]/80',
          addBtn: 'bg-[#6d28d9] hover:bg-[#5b21b6]',
          secondaryBtn: 'border-[#c4b5fd] bg-white hover:bg-[#f5f3ff] text-[#6d28d9]',
          input: 'border-[#a78bfa] focus:ring-[#6d28d9]/25',
        };

  return (
    <div
      className="w-full flex flex-col gap-2 sm:gap-2.5"
      onDragOver={
        isAdmin
          ? (e) => {
              if (draggingPillRef.current || !e.dataTransfer.types.includes('Files')) return;
              e.preventDefault();
              setIsDragging(true);
            }
          : undefined
      }
      onDragLeave={
        isAdmin
          ? (e) => {
              if (draggingPillRef.current) return;
              if (e.currentTarget === e.target) {
                setIsDragging(false);
              }
            }
          : undefined
      }
      onDrop={isAdmin ? handleDrop : undefined}
    >
      {/* Hidden Multi-Select Inputs (Admin only) */}
      {isAdmin && (
        <>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                const targetGroup =
                  activeGroupedSection && activeGroup
                    ? {
                        groupId: activeGroup.groupId,
                        groupName: activeGroup.name,
                      }
                    : null;
                void handleUploadFiles(e.target.files, 'image', targetGroup);
              }
            }}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.xlsx,.xls,.csv,.txt,.md,.doc,.docx,.ppt,.pptx,image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                const targetGroup =
                  activeGroupedSection && activeGroup
                    ? {
                        groupId: activeGroup.groupId,
                        groupName: activeGroup.name,
                      }
                    : null;
                void handleUploadFiles(e.target.files, 'file', targetGroup);
              }
            }}
          />
          <input
            ref={appendProcedureImageInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (
                e.target.files &&
                e.target.files.length > 0 &&
                activeGroupedSection &&
                activeGroup
              ) {
                void handleUploadFiles(e.target.files, 'image', {
                  groupId: activeGroup.groupId,
                  groupName: activeGroup.name,
                });
              }
            }}
          />
        </>
      )}

      {/* Top Upload Toolbar (Admin) or Compact 6-Section Tab Bar (Non-Admin) */}
      {isAdmin ? (
        <section
          className={`rounded-2xl border bg-white p-2 sm:p-2.5 shadow-[0_1px_4px_rgba(15,23,42,0.04)] transition-colors ${
            isDragging ? 'border-[#2563eb] ring-2 ring-[#2563eb]/20 bg-[#eff6ff]/40' : 'border-[#e5ebf3]'
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
            {/* Two Primary Buttons: Nhập hình & Nhập file (uploads directly into current section / selected sub-section) */}
            <div className="grid grid-cols-2 sm:flex sm:items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                disabled={isUploading}
                onClick={() => imageInputRef.current?.click()}
                className="min-h-[34px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] active:scale-[0.98] disabled:opacity-60 px-2.5 sm:px-3 py-1.5 text-[12px] sm:text-[13px] font-bold text-white shadow-[0_3px_10px_rgba(37,99,235,0.22)] transition-all cursor-pointer whitespace-nowrap"
              >
                {isUploading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>Nhập hình</span>
              </button>

              <button
                type="button"
                disabled={isUploading}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[34px] sm:min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] active:scale-[0.98] disabled:opacity-60 px-2.5 sm:px-3 py-1.5 text-[12px] sm:text-[13px] font-bold text-white shadow-[0_3px_10px_rgba(37,99,235,0.2)] transition-all cursor-pointer whitespace-nowrap"
              >
                {isUploading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <FileUp className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>Nhập file</span>
              </button>

              {(activeTab === 'after_sales' ||
                activeTab === 'regulations' ||
                activeTab === 'procedures' ||
                activeTab === 'store_rules' ||
                activeTab === 'price_lists') && (
                <span className="hidden xl:inline-flex items-center rounded-lg bg-[#f1f5f9] border border-[#dce3ee] px-2 py-1 text-[11.5px] font-semibold text-[#475569] whitespace-nowrap">
                  Mục: <strong className="ml-1 text-[#0f172a]">{activeSectionTargetLabel}</strong>
                </span>
              )}
            </div>

            {/* 5 Section Tabs (CTKM | Danh sách & File | Hậu mãi | Quy định | Quy trình) + Refresh */}
            <div className="flex items-center justify-between lg:justify-end gap-1.5 min-w-0">
              <div className="flex-1 lg:flex-initial overflow-x-auto no-scrollbar">
                <div className="inline-flex items-center gap-1 rounded-xl bg-[#f1f5f9] p-1 border border-[#e2e8f0] min-w-max">
                  {sectionTabs.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] sm:text-[12.5px] xl:text-[13px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        activeTab === tab.id
                          ? tab.activeClass
                          : 'text-[#64748b] hover:text-[#0f172a]'
                      }`}
                    >
                      {tab.icon}
                      <span>
                        {tab.label} ({tab.count})
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                disabled={isSyncing}
                onClick={() => void loadItemsForIds(itemIds, true)}
                title="Tải lại danh sách"
                aria-label="Tải lại danh sách"
                className="h-8.5 w-8.5 inline-flex items-center justify-center rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[#475569] cursor-pointer shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {isUploading && (
            <div className="mt-2 flex items-center gap-2 rounded-xl bg-[#eff6ff] border border-[#bfdbfe] px-3 py-1.5 text-[12px] font-semibold text-[#1d4ed8]">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>{uploadingLabel}</span>
            </div>
          )}
        </section>
      ) : (
        <div className="w-full overflow-x-auto no-scrollbar">
          <div className="inline-flex items-center gap-1 rounded-xl bg-[#eef2f6] p-1 border border-[#dce3ee] min-w-max">
            {sectionTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[11.5px] sm:text-[13px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === tab.id
                    ? tab.activeClass
                    : 'text-[#64748b] hover:text-[#0f172a]'
                }`}
              >
                {tab.icon}
                <span>
                  {tab.label} ({tab.count})
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Quick File Picker Bar when multiple files exist in Danh sách & File */}
      {activeTab === 'file' && fileItems.length > 1 && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 min-w-0">
            {fileItems.map((fi, idx) => {
              const active = effectiveSelectedFileId === fi.itemId;
              const isBeingDragged = draggingFileTabId === fi.itemId;
              const isDropTarget =
                dragOverFileTabId === fi.itemId &&
                draggingFileTabId !== null &&
                draggingFileTabId !== fi.itemId;
              return (
                <button
                  key={fi.itemId}
                  type="button"
                  draggable={isAdmin && !isReorderingGroups}
                  onDragStart={(e) => {
                    if (!isAdmin || isReorderingGroups) return;
                    draggingPillRef.current = true;
                    setDraggingFileTabId(fi.itemId);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', fi.itemId);
                  }}
                  onDragOver={(e) => {
                    if (!isAdmin || !draggingFileTabId) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverFileTabId !== fi.itemId) {
                      setDragOverFileTabId(fi.itemId);
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverFileTabId === fi.itemId) {
                      setDragOverFileTabId(null);
                    }
                  }}
                  onDrop={(e) => {
                    if (!isAdmin || !draggingFileTabId) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const fromIdx = fileItems.findIndex((x) => x.itemId === draggingFileTabId);
                    draggingPillRef.current = false;
                    setDraggingFileTabId(null);
                    setDragOverFileTabId(null);
                    if (fromIdx !== -1 && fromIdx !== idx) {
                      void handleReorderFileTabs(fromIdx, idx);
                    }
                  }}
                  onDragEnd={() => {
                    draggingPillRef.current = false;
                    setDraggingFileTabId(null);
                    setDragOverFileTabId(null);
                  }}
                  onClick={() => setSelectedFileId(fi.itemId)}
                  title={isAdmin ? `${fi.title} (Kéo thả để đổi thứ tự)` : fi.title}
                  className={`px-2.5 py-1.5 rounded-xl border text-[12px] font-bold whitespace-nowrap transition-all shrink-0 inline-flex items-center gap-1 ${
                    isAdmin && !isReorderingGroups ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                  } ${
                    active
                      ? 'border-[#2563eb] bg-[#2563eb] text-white shadow-2xs'
                      : 'border-[#dce3ee] bg-white hover:bg-[#f8fafc] text-[#475569]'
                  } ${isBeingDragged ? 'opacity-45 scale-[0.97]' : ''} ${
                    isDropTarget ? 'ring-2 ring-[#2563eb] ring-offset-1' : ''
                  }`}
                >
                  {isAdmin && (
                    <GripVertical
                      className={`w-3 h-3 shrink-0 ${active ? 'text-white/75' : 'text-[#94a3b8]'}`}
                    />
                  )}
                  <span>
                    {idx + 1}. {fi.title}
                  </span>
                </button>
              );
            })}
          </div>

          {isAdmin && activeFileIndex !== -1 && (
            <div className="inline-flex items-center rounded-xl border border-[#dce3ee] bg-white overflow-hidden shrink-0">
              <button
                type="button"
                disabled={isReorderingGroups || activeFileIndex <= 0}
                onClick={() => void handleReorderFileTabs(activeFileIndex, activeFileIndex - 1)}
                title="Chuyển tệp đang chọn sang trái"
                aria-label="Chuyển tệp đang chọn sang trái"
                className="h-7.5 w-7.5 inline-flex items-center justify-center text-[#475569] hover:bg-[#eff6ff] hover:text-[#2563eb] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors border-r border-[#e2e8f0]"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={isReorderingGroups || activeFileIndex >= fileItems.length - 1}
                onClick={() => void handleReorderFileTabs(activeFileIndex, activeFileIndex + 1)}
                title="Chuyển tệp đang chọn sang phải"
                aria-label="Chuyển tệp đang chọn sang phải"
                className="h-7.5 w-7.5 inline-flex items-center justify-center text-[#475569] hover:bg-[#eff6ff] hover:text-[#2563eb] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Sub-Section Picker Bar for grouped sections: switch, drag-and-drop or arrow-reorder, create (+ Thêm mục), add images, or rename */}
      {activeGroupedSection && (isAdmin || activeGroupedList.length > 0) && (
        <div
          className={`rounded-2xl border px-2.5 py-2 flex flex-col gap-2 ${groupBarTheme.wrapper}`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
            <div className="w-full lg:w-auto lg:flex-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0 py-0.5">
              {activeGroupedList.map((grp, idx) => {
                const active = activeGroupedSelectedId === grp.groupId;
                const canReorder = isAdmin && activeGroupedList.length > 1 && !isReorderingGroups;
                const isBeingDragged = draggingGroupId === grp.groupId;
                const isDropTarget =
                  dragOverGroupId === grp.groupId &&
                  draggingGroupId !== null &&
                  draggingGroupId !== grp.groupId;
                return (
                  <button
                    key={grp.groupId}
                    type="button"
                    draggable={canReorder}
                    onDragStart={(e) => {
                      if (!canReorder) return;
                      draggingPillRef.current = true;
                      setDraggingGroupId(grp.groupId);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', grp.groupId);
                    }}
                    onDragOver={(e) => {
                      if (!isAdmin || !draggingGroupId) return;
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverGroupId !== grp.groupId) {
                        setDragOverGroupId(grp.groupId);
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverGroupId === grp.groupId) {
                        setDragOverGroupId(null);
                      }
                    }}
                    onDrop={(e) => {
                      if (!isAdmin || !draggingGroupId) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const fromIdx = activeGroupedList.findIndex(
                        (g) => g.groupId === draggingGroupId
                      );
                      draggingPillRef.current = false;
                      setDraggingGroupId(null);
                      setDragOverGroupId(null);
                      if (fromIdx !== -1 && fromIdx !== idx) {
                        void handleReorderGroupedSubSections(fromIdx, idx);
                      }
                    }}
                    onDragEnd={() => {
                      draggingPillRef.current = false;
                      setDraggingGroupId(null);
                      setDragOverGroupId(null);
                    }}
                    onClick={() => selectGroupForActiveSection(grp.groupId)}
                    title={canReorder ? `${grp.name} (Kéo thả để đổi thứ tự)` : grp.name}
                    className={`px-2.5 py-1.5 rounded-xl border text-[12px] sm:text-[13px] font-bold whitespace-nowrap transition-all shrink-0 inline-flex items-center gap-1.5 ${
                      canReorder ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                    } ${active ? groupBarTheme.pillActive : groupBarTheme.pillIdle} ${
                      isBeingDragged ? 'opacity-45 scale-[0.97]' : ''
                    } ${isDropTarget ? 'ring-2 ring-[#2563eb] ring-offset-1' : ''}`}
                  >
                    {isAdmin && activeGroupedList.length > 1 && (
                      <GripVertical
                        className={`w-3.5 h-3.5 -ml-1 shrink-0 ${
                          active ? 'text-white/75' : 'opacity-45'
                        }`}
                      />
                    )}
                    <span>
                      {idx + 1}. {grp.name}
                    </span>
                    <span
                      className={`text-[10.5px] font-bold tabular-nums shrink-0 ${
                        active ? 'text-white/85' : groupBarTheme.pillCountIdle
                      }`}
                    >
                      ({grp.items.length})
                    </span>
                  </button>
                );
              })}

              {activeGroupedList.length === 0 && isAdmin && (
                <span className={`text-[12px] font-medium px-1 ${groupBarTheme.emptyHint}`}>
                  Nhấn &ldquo;Thêm mục&rdquo; để tạo mục {activeGroupedLabel.toLowerCase()} mới rồi chọn thêm ảnh vào.
                </span>
              )}
            </div>

            {isAdmin && !isRenamingProcedureTab && (
              <div
                className={`flex items-center gap-1.5 shrink-0 flex-wrap pt-2 border-t lg:pt-0 lg:border-t-0 ${groupBarTheme.divider}`}
              >
                {activeGroup && activeGroupedList.length > 1 && (
                  <div
                    className={`inline-flex items-center rounded-xl border overflow-hidden shrink-0 ${groupBarTheme.secondaryBtn}`}
                  >
                    <button
                      type="button"
                      disabled={isReorderingGroups || activeGroupIndex <= 0}
                      onClick={() => handleMoveActiveGroup(-1)}
                      title={`Chuyển mục "${activeGroup.name}" sang trái`}
                      aria-label="Chuyển mục sang trái"
                      className="h-8 w-7.5 inline-flex items-center justify-center disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors hover:bg-black/5 border-r border-current/20"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={
                        isReorderingGroups ||
                        activeGroupIndex === -1 ||
                        activeGroupIndex >= activeGroupedList.length - 1
                      }
                      onClick={() => handleMoveActiveGroup(1)}
                      title={`Chuyển mục "${activeGroup.name}" sang phải`}
                      aria-label="Chuyển mục sang phải"
                      className="h-8 w-7.5 inline-flex items-center justify-center disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors hover:bg-black/5"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  disabled={isCreatingProcedureGroup}
                  onClick={() => void handleCreateGroupedSubSection()}
                  title={`Tạo thêm mục ${activeGroupedLabel.toLowerCase()} mới`}
                  className={`h-8 px-2.5 inline-flex items-center justify-center gap-1 rounded-xl disabled:opacity-60 text-[11.5px] sm:text-[12.5px] font-bold text-white shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 ${groupBarTheme.addBtn}`}
                >
                  {isCreatingProcedureGroup ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <FolderPlus className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>Thêm mục</span>
                </button>

                {activeGroup && (
                  <>
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={() => appendProcedureImageInputRef.current?.click()}
                      title={`Thêm hình ảnh vào mục "${activeGroup.name}"`}
                      className={`h-8 px-2.5 inline-flex items-center justify-center gap-1 rounded-xl border text-[11.5px] sm:text-[12.5px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${groupBarTheme.secondaryBtn}`}
                    >
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      <span>Thêm ảnh</span>
                    </button>
                    <button
                      type="button"
                      disabled={isSavingProcedureGroupName}
                      onClick={() => {
                        setProcedureTitleDraft(activeGroup.name);
                        setIsRenamingProcedureTab(true);
                      }}
                      className={`h-8 px-2.5 inline-flex items-center justify-center gap-1 rounded-xl border text-[11.5px] sm:text-[12.5px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${groupBarTheme.secondaryBtn}`}
                    >
                      <Pencil className="w-3.5 h-3.5 shrink-0" />
                      <span>Sửa tên mục</span>
                    </button>
                    {activeGroup.items.length === 0 && (
                      <button
                        type="button"
                        disabled={isDeletingProcedureGroup}
                        onClick={() => void handleDeleteEmptyGroupedSubSection()}
                        title="Xóa mục trống này"
                        aria-label="Xóa mục trống này"
                        className="h-8 w-8 inline-flex items-center justify-center rounded-xl border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[#be123c] transition-colors cursor-pointer shrink-0"
                      >
                        {isDeletingProcedureGroup ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {isAdmin && activeGroup && isRenamingProcedureTab && (
            <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
              <input
                type="text"
                value={procedureTitleDraft}
                onChange={(e) => setProcedureTitleDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    void handleSaveGroupedTabTitle();
                  } else if (e.key === 'Escape') {
                    setProcedureTitleDraft(activeGroup.name);
                    setIsRenamingProcedureTab(false);
                  }
                }}
                placeholder={`Nhập tên mục ${activeGroupedLabel.toLowerCase()}...`}
                maxLength={200}
                autoFocus
                className={`flex-1 min-w-[180px] h-8.5 rounded-xl border bg-white px-3 text-[12.5px] sm:text-[13.5px] font-bold text-[#0f172a] focus:outline-none focus:ring-2 ${groupBarTheme.input}`}
              />
              <button
                type="button"
                disabled={isSavingProcedureGroupName}
                onClick={() => void handleSaveGroupedTabTitle()}
                className={`h-8.5 px-3 inline-flex items-center justify-center gap-1 rounded-xl text-white text-[12px] font-bold cursor-pointer shrink-0 whitespace-nowrap ${groupBarTheme.addBtn}`}
              >
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>Lưu tên</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setProcedureTitleDraft(activeGroup.name);
                  setIsRenamingProcedureTab(false);
                }}
                className="h-8.5 px-2.5 inline-flex items-center justify-center rounded-xl border border-[#dce3ee] bg-white hover:bg-[#f1f5f9] text-[#475569] text-[12px] font-bold cursor-pointer shrink-0"
              >
                Hủy
              </button>
            </div>
          )}
        </div>
      )}

      {/* Vertical Top-to-Bottom Display Stream for Active Section */}
      {isLoading ? (
        <div className="space-y-3 ht23-view-enter" aria-busy="true">
          <div className="ht23-top-loader" />
          {[0, 1].map((i) => (
            <div
              key={i}
              className="rounded-2xl border border-[#dce3ee] bg-white p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="h-4 w-52 rounded-md ht23-shimmer" />
                <div className="h-7 w-20 rounded-lg ht23-shimmer" />
              </div>
              <div className="h-44 sm:h-56 w-full rounded-xl ht23-shimmer" />
            </div>
          ))}
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-white px-5 py-10 sm:py-14 text-center flex flex-col items-center justify-center gap-3">
          <div
            className={`w-13 h-13 rounded-2xl flex items-center justify-center ${
              activeTab === 'image'
                ? 'bg-[#fff1f2] text-[#e11d48]'
                : activeTab === 'file'
                ? 'bg-[#eef2fb] text-[#2563eb]'
                : activeTab === 'after_sales'
                ? 'bg-[#ecfdf5] text-[#047857]'
                : activeTab === 'regulations'
                ? 'bg-[#fffbeb] text-[#b45309]'
                : activeTab === 'procedures'
                ? 'bg-[#f5f3ff] text-[#6d28d9]'
                : activeTab === 'price_lists'
                ? 'bg-[#fff1f2] text-[#be123c]'
                : 'bg-[#f0fdfa] text-[#0d9488]'
            }`}
          >
            {activeTab === 'image' ? (
              <Tag className="w-6.5 h-6.5" />
            ) : activeTab === 'file' ? (
              <FileText className="w-6.5 h-6.5" />
            ) : activeTab === 'after_sales' ? (
              <ShieldCheck className="w-6.5 h-6.5" />
            ) : activeTab === 'regulations' ? (
              <BookOpen className="w-6.5 h-6.5" />
            ) : activeTab === 'procedures' ? (
              <ListChecks className="w-6.5 h-6.5" />
            ) : activeTab === 'price_lists' ? (
              <ReceiptText className="w-6.5 h-6.5" />
            ) : (
              <Store className="w-6.5 h-6.5" />
            )}
          </div>
          <div>
            <h2 className="text-[15px] sm:text-[16.5px] font-extrabold text-[#0f172a]">
              {activeTab === 'file'
                ? 'Chưa có danh sách Excel hoặc tệp tin nào'
                : activeGroup
                ? `Mục "${activeGroup.name}" chưa có ảnh nào`
                : `Chưa có mục ${activeGroupedLabel} nào`}
            </h2>
            <p className="mt-1 text-[12px] sm:text-[13px] text-[#64748b] max-w-md mx-auto">
              {isAdmin
                ? activeTab === 'file'
                  ? 'Nhấn "Nhập file" để tải lên file Excel, PDF, Word — file Excel sẽ tự động trích xuất thành danh sách có bộ lọc.'
                  : activeGroup
                  ? `Nhấn "Thêm ảnh" bên dưới để tải hình ảnh trực tiếp vào mục "${activeGroup.name}".`
                  : `Nhấn "Thêm mục" để tạo các mục nhỏ trong ${activeGroupedLabel}, sau đó chọn mục bất kỳ để up hình ảnh vào.`
                : activeTab === 'file'
                ? 'Quản lý cửa hàng chưa đăng danh sách hoặc tệp tin khuyến mãi nào.'
                : `Quản lý cửa hàng chưa đăng tài liệu ${activeGroupedLabel} nào.`}
            </p>
          </div>
          {isAdmin && (
            <div className="mt-1 flex items-center gap-2 flex-wrap justify-center">
              {activeGroupedSection && !activeGroup && (
                <button
                  type="button"
                  disabled={isCreatingProcedureGroup}
                  onClick={() => void handleCreateGroupedSubSection()}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-[12.5px] font-bold text-white cursor-pointer ${groupBarTheme.addBtn}`}
                >
                  <FolderPlus className="w-4 h-4" />
                  <span>Thêm mục mới</span>
                </button>
              )}
              {(activeTab === 'image' ||
                activeTab === 'after_sales' ||
                activeTab === 'regulations' ||
                activeTab === 'procedures' ||
                activeTab === 'store_rules' ||
                activeTab === 'price_lists') && (
                <button
                  type="button"
                  onClick={() =>
                    activeGroupedSection && activeGroup
                      ? appendProcedureImageInputRef.current?.click()
                      : imageInputRef.current?.click()
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#eff6ff] hover:bg-[#dbeafe] border border-[#bfdbfe] px-3 py-1.5 text-[12.5px] font-bold text-[#2563eb] cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4" />
                  <span>
                    {activeGroupedSection && activeGroup
                      ? 'Thêm ảnh vào mục này'
                      : 'Chọn hình ảnh'}
                  </span>
                </button>
              )}
              {(activeTab === 'file' ||
                activeTab === 'after_sales' ||
                activeTab === 'regulations' ||
                activeTab === 'procedures' ||
                activeTab === 'store_rules' ||
                activeTab === 'price_lists') && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#f8fafc] hover:bg-[#eff6ff] border border-[#dce3ee] px-3 py-1.5 text-[12.5px] font-bold text-[#334155] cursor-pointer"
                >
                  <FileText className="w-4 h-4" />
                  <span>Chọn file / Excel</span>
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 sm:gap-3">
          {visibleItems.map((item) => {
            const tabIdx = tabItems.findIndex((x) => x.itemId === item.itemId);
            const safeIdx = tabIdx >= 0 ? tabIdx : 0;
            const prevItem = safeIdx > 0 ? tabItems[safeIdx - 1] : null;
            const nextItem = safeIdx < tabItems.length - 1 ? tabItems[safeIdx + 1] : null;
            return (
              <PromotionCard
                key={item.itemId}
                item={item}
                index={safeIdx}
                total={tabItems.length}
                isAdmin={isAdmin}
                busyItemId={busyItemId}
                isLoadingPayload={Boolean(loadingPayloadIds[item.itemId])}
                onMove={(id, dir) =>
                  void handleMove(
                    id,
                    dir,
                    dir === 'up' ? prevItem?.itemId : nextItem?.itemId
                  )
                }
                onRename={handleRename}
                onDelete={handleDelete}
                onOpenZoom={setZoomItem}
                onNotify={onNotify}
              />
            );
          })}
        </div>
      )}

      {/* Fullscreen Image Zoom Lightbox */}
      {zoomItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={zoomItem.title}
          onClick={() => {
            setZoomItem(null);
            setZoomFullSize(false);
          }}
          className="fixed inset-0 z-50 bg-[#0f172a]/90 backdrop-blur-xs p-3 sm:p-5 flex flex-col items-center justify-center gap-3"
        >
          <div
            className="w-full max-w-5xl flex items-center justify-between gap-2 text-white shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-[13.5px] sm:text-[15.5px] font-bold truncate">{zoomItem.title}</p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setZoomFullSize((v) => !v)}
                className="h-9 px-3 rounded-full bg-white/15 hover:bg-white/25 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <ZoomIn className="w-4 h-4" />
                <span>{zoomFullSize ? 'Vừa màn hình' : 'Xem cỡ gốc'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoomItem(null);
                  setZoomFullSize(false);
                }}
                aria-label="Đóng xem ảnh"
                className="h-9 w-9 rounded-full bg-white/15 hover:bg-white/25 text-white inline-flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
          <div
            className={`max-w-full max-h-[86vh] rounded-xl ${
              zoomFullSize ? 'overflow-auto' : 'overflow-hidden flex items-center justify-center'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={zoomItem.dataUrl}
              alt={zoomItem.title}
              onClick={() => setZoomFullSize((v) => !v)}
              title={zoomFullSize ? 'Nhấn để thu vừa màn hình' : 'Nhấn để xem cỡ gốc'}
              className={
                zoomFullSize
                  ? 'max-w-none w-auto h-auto rounded-xl shadow-2xl cursor-zoom-out'
                  : 'max-w-full max-h-[86vh] w-auto h-auto object-contain rounded-xl shadow-2xl cursor-zoom-in'
              }
            />
          </div>
        </div>
      )}
    </div>
  );
};
