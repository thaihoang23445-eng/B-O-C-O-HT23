import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Tag,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import type { AuthUser } from '../types/auth';
import type {
  PromotionItem,
  PromotionItemKind,
  PromotionSection,
} from '../types/promotion';
import {
  dataUrlToBlobUrl,
  deletePromotionItem,
  fetchPromotionItemsByIds,
  formatFileSizeVN,
  renamePromotionItem,
  reorderPromotionItem,
  subscribePromotionsMeta,
  uploadPromotionItems,
} from '../services/promotionsApi';
import { formatCloudSyncError } from '../firebase';
import { ExcelPromotionList } from './ExcelPromotionList';

interface PromotionsViewProps {
  currentUser: AuthUser;
  isAdmin: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

type PromoTab = 'image' | 'file' | 'after_sales' | 'regulations';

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
    badgeClass: 'bg-[#eef2fb] text-[#243b70] border-[#cbd7f0]',
  };
}

interface PromotionCardProps {
  item: PromotionItem;
  index: number;
  total: number;
  isAdmin: boolean;
  busyItemId: string | null;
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

  // Create & cleanly revoke a Blob URL for PDF viewing and reliable file downloads
  const blobUrl = useMemo(() => {
    if (!item.dataUrl) return null;
    return dataUrlToBlobUrl(item.dataUrl, item.mimeType);
  }, [item.dataUrl, item.mimeType]);

  useEffect(() => {
    return () => {
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
      }
    };
  }, [blobUrl]);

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
    <article className="rounded-2xl border border-[#dce3ee] bg-white shadow-[0_2px_10px_rgba(15,23,42,0.04)] overflow-hidden">
      {/* Card Header (Admin management controls only; non-admin sees pure images & files) */}
      {isAdmin && (
      <div className="px-3 py-2 border-b border-[#edf1f7] bg-[#fbfcfe] flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 flex items-center gap-1.5 flex-wrap">
          <span className="inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-md bg-[#243b70] text-white text-[10.5px] font-extrabold tabular-nums shrink-0">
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
                className="flex-1 min-w-0 h-7 rounded-lg border border-[#93c5fd] bg-white px-2 text-[12.5px] font-bold text-[#0f172a] focus:outline-none focus:ring-2 focus:ring-[#243b70]/25"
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

          {blobUrl && (
            <a
              href={blobUrl}
              download={item.fileName}
              title={`Tải xuống ${item.fileName}`}
              className="h-7 px-2 inline-flex items-center justify-center gap-1 rounded-lg border border-[#cbd7f0] bg-[#eef2fb] hover:bg-[#e0e8f8] text-[11px] font-bold text-[#243b70] transition-colors whitespace-nowrap"
            >
              <Download className="w-3 h-3 shrink-0" />
              <span>Tải về</span>
            </a>
          )}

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

      {/* Card Body: Full-Width Vertical Content */}
      {item.kind === 'image' && item.dataUrl ? (
        <div className="relative group bg-[#f8fafc]">
          <button
            type="button"
            onClick={() => onOpenZoom(item)}
            className="block w-full text-left cursor-zoom-in focus:outline-none"
            title="Nhấn để phóng to hình ảnh"
          >
            <img
              src={item.dataUrl}
              alt={item.title}
              loading="lazy"
              className="w-full h-auto block mx-auto"
            />
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => onOpenZoom(item)}
              className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-xl bg-[#0f172a]/75 hover:bg-[#0f172a]/90 text-white px-2.5 py-1.5 text-[11.5px] font-bold backdrop-blur-xs shadow-sm transition-opacity cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
              <span>Phóng to</span>
            </button>
          )}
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
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#243b70] hover:bg-[#1c2f5c] text-white px-3 py-1.5 text-[12px] font-bold transition-colors whitespace-nowrap"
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
            <div className="w-11 h-11 rounded-xl bg-[#eef2fb] text-[#243b70] flex items-center justify-center shrink-0">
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
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#cbd7f0] bg-white hover:bg-[#eef2fb] text-[#243b70] px-3 py-2 text-[12.5px] font-bold transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Mở file</span>
              </a>
              <a
                href={blobUrl}
                download={item.fileName}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] text-white px-3.5 py-2 text-[12.5px] font-bold transition-colors whitespace-nowrap"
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
}) => {
  const [items, setItems] = useState<PromotionItem[]>([]);
  const [itemIds, setItemIds] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadingLabel, setUploadingLabel] = useState('');
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<PromoTab>('image');
  const [selectedFileId, setSelectedFileId] = useState<string>('');
  const [hasAutoPickedTab, setHasAutoPickedTab] = useState(false);
  const [zoomItem, setZoomItem] = useState<PromotionItem | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
        setItemIds(meta.itemIds);
        void loadItemsForIds(meta.itemIds, false);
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
      : 'promo';

  const handleUploadFiles = async (fileList: FileList | File[], kind: PromotionItemKind) => {
    const selected = Array.from(fileList);
    if (selected.length === 0) return;

    const targetSection = activeUploadSection;
    const sectionName =
      targetSection === 'after_sales'
        ? 'Hậu mãi'
        : targetSection === 'regulations'
        ? 'Quy định'
        : 'Khuyến mãi';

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
        targetSection
      );
      if (created.length > 0) {
        if (targetSection === 'promo') {
          const uploadedFile = created.find((it) => it.kind === 'file');
          const hasUploadedImage = created.some((it) => it.kind === 'image');
          if (uploadedFile && !hasUploadedImage) {
            setActiveTab('file');
            setSelectedFileId(uploadedFile.itemId);
          } else if (hasUploadedImage && !uploadedFile) {
            setActiveTab('image');
          } else if (uploadedFile) {
            setSelectedFileId(uploadedFile.itemId);
          }
        }
        onNotify(
          'success',
          `Đã thêm ${created.length} ${kind === 'image' ? 'hình ảnh' : 'tài liệu'} vào mục ${sectionName}.`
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
    const dropped = Array.from(e.dataTransfer.files || []);
    if (dropped.length === 0) return;
    const allImages = dropped.every((f) => f.type.startsWith('image/'));
    void handleUploadFiles(dropped, allImages ? 'image' : 'file');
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

  const imageCount = imageItems.length;
  const fileCount = fileItems.length;
  const afterSalesCount = afterSalesItems.length;
  const regulationCount = regulationItems.length;

  // On first load, if there are no promo images yet, open the first non-empty tab
  useEffect(() => {
    if (isLoading || hasAutoPickedTab) return;
    if (imageCount === 0) {
      if (fileCount > 0) setActiveTab('file');
      else if (afterSalesCount > 0) setActiveTab('after_sales');
      else if (regulationCount > 0) setActiveTab('regulations');
    }
    setHasAutoPickedTab(true);
  }, [isLoading, hasAutoPickedTab, imageCount, fileCount, afterSalesCount, regulationCount]);

  const effectiveSelectedFileId = useMemo(() => {
    if (fileItems.length === 0) return '';
    if (selectedFileId && fileItems.some((it) => it.itemId === selectedFileId)) {
      return selectedFileId;
    }
    return fileItems[0].itemId;
  }, [fileItems, selectedFileId]);

  const tabItems =
    activeTab === 'image'
      ? imageItems
      : activeTab === 'file'
      ? fileItems
      : activeTab === 'after_sales'
      ? afterSalesItems
      : regulationItems;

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

  const sectionTabs: Array<{
    id: PromoTab;
    label: string;
    count: number;
    activeClass: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'image',
      label: 'Hình ảnh',
      count: imageCount,
      activeClass: 'bg-white text-[#be123c] shadow-xs',
      icon: <ImageIcon className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      id: 'file',
      label: 'Danh sách & File',
      count: fileCount,
      activeClass: 'bg-white text-[#243b70] shadow-xs',
      icon: <FileText className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      id: 'after_sales',
      label: 'Hậu mãi',
      count: afterSalesCount,
      activeClass: 'bg-white text-[#047857] shadow-xs',
      icon: <ShieldCheck className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      id: 'regulations',
      label: 'Quy định',
      count: regulationCount,
      activeClass: 'bg-white text-[#b45309] shadow-xs',
      icon: <BookOpen className="w-3.5 h-3.5 shrink-0" />,
    },
  ];

  const activeSectionTargetLabel =
    activeTab === 'after_sales'
      ? 'Hậu mãi'
      : activeTab === 'regulations'
      ? 'Quy định'
      : 'Khuyến mãi';

  return (
    <div
      className={`w-full mx-auto flex flex-col gap-2.5 sm:gap-3.5 ${
        hasWideFileContent ? 'max-w-full' : 'max-w-6xl'
      }`}
      onDragOver={
        isAdmin
          ? (e) => {
              e.preventDefault();
              setIsDragging(true);
            }
          : undefined
      }
      onDragLeave={
        isAdmin
          ? (e) => {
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
                void handleUploadFiles(e.target.files, 'image');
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
                void handleUploadFiles(e.target.files, 'file');
              }
            }}
          />
        </>
      )}

      {/* Top Upload Toolbar (Admin) or Compact 4-Section Tab Bar (Non-Admin) */}
      {isAdmin ? (
        <section
          className={`rounded-2xl border bg-white p-2.5 sm:p-3.5 shadow-[0_2px_10px_rgba(15,23,42,0.04)] transition-colors ${
            isDragging ? 'border-[#e11d48] ring-2 ring-[#e11d48]/20 bg-[#fff1f2]/30' : 'border-[#dce3ee]'
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 sm:gap-2.5">
            {/* Two Primary Buttons: Nhập hình & Nhập file (uploads directly into current section) */}
            <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isUploading}
                onClick={() => imageInputRef.current?.click()}
                className="min-h-[40px] sm:min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#e11d48] hover:bg-[#be123c] active:scale-[0.98] disabled:opacity-60 px-3 sm:px-4 py-2 text-[13px] sm:text-[14px] font-extrabold text-white shadow-[0_4px_12px_rgba(225,29,72,0.24)] transition-all cursor-pointer whitespace-nowrap"
              >
                {isUploading ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <ImagePlus className="w-4 h-4 shrink-0" />
                )}
                <span>Nhập hình</span>
              </button>

              <button
                type="button"
                disabled={isUploading}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[40px] sm:min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] active:scale-[0.98] disabled:opacity-60 px-3 sm:px-4 py-2 text-[13px] sm:text-[14px] font-extrabold text-white shadow-[0_4px_12px_rgba(36,59,112,0.22)] transition-all cursor-pointer whitespace-nowrap"
              >
                {isUploading ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <FileUp className="w-4 h-4 shrink-0" />
                )}
                <span>Nhập file</span>
              </button>

              {(activeTab === 'after_sales' || activeTab === 'regulations') && (
                <span className="hidden xl:inline-flex items-center rounded-lg bg-[#f1f5f9] border border-[#dce3ee] px-2.5 py-1 text-[11.5px] font-bold text-[#475569] whitespace-nowrap">
                  Mục: <strong className="ml-1 text-[#0f172a]">{activeSectionTargetLabel}</strong>
                </span>
              )}
            </div>

            {/* 4 Section Tabs (Hình ảnh | Danh sách & File | Hậu mãi | Quy định) + Refresh */}
            <div className="flex items-center justify-between lg:justify-end gap-1.5 min-w-0">
              <div className="flex-1 lg:flex-initial overflow-x-auto no-scrollbar">
                <div className="inline-flex items-center gap-1 rounded-xl bg-[#f1f5f9] p-1 border border-[#e2e8f0] min-w-max">
                  {sectionTabs.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-[11.5px] sm:text-[13px] font-extrabold transition-colors cursor-pointer whitespace-nowrap ${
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
                className="h-9 w-9 inline-flex items-center justify-center rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[#475569] cursor-pointer shrink-0"
              >
                <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {isUploading && (
            <div className="mt-2.5 flex items-center gap-2 rounded-xl bg-[#eff6ff] border border-[#bfdbfe] px-3 py-2 text-[12.5px] font-semibold text-[#1d4ed8]">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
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
                className={`inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-1.5 sm:py-2 rounded-lg text-[12px] sm:text-[13.5px] font-extrabold transition-colors cursor-pointer whitespace-nowrap ${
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
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {fileItems.map((fi, idx) => {
            const active = effectiveSelectedFileId === fi.itemId;
            return (
              <button
                key={fi.itemId}
                type="button"
                onClick={() => setSelectedFileId(fi.itemId)}
                className={`px-3 py-1.5 rounded-xl border text-[12px] sm:text-[13px] font-bold whitespace-nowrap cursor-pointer transition-colors max-w-[240px] truncate ${
                  active
                    ? 'border-[#243b70] bg-[#243b70] text-white shadow-2xs'
                    : 'border-[#dce3ee] bg-white hover:bg-[#f8fafc] text-[#475569]'
                }`}
              >
                {idx + 1}. {fi.title}
              </button>
            );
          })}
        </div>
      )}

      {/* Vertical Top-to-Bottom Display Stream for Active Section */}
      {isLoading ? (
        <div className="rounded-2xl border border-[#dce3ee] bg-white p-10 flex flex-col items-center justify-center gap-2.5 text-[#64748b]">
          <Loader2 className="w-7 h-7 animate-spin text-[#243b70]" />
          <p className="text-[13.5px] font-semibold">
            Đang tải Chương trình khuyến mãi, Quy định &amp; Hậu mãi...
          </p>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#cbd5e1] bg-white px-5 py-10 sm:py-14 text-center flex flex-col items-center justify-center gap-3">
          <div
            className={`w-14 h-14 rounded-2xl flex items-center justify-center ${
              activeTab === 'image'
                ? 'bg-[#fff1f2] text-[#e11d48]'
                : activeTab === 'file'
                ? 'bg-[#eef2fb] text-[#243b70]'
                : activeTab === 'after_sales'
                ? 'bg-[#ecfdf5] text-[#047857]'
                : 'bg-[#fffbeb] text-[#b45309]'
            }`}
          >
            {activeTab === 'image' ? (
              <Tag className="w-7 h-7" />
            ) : activeTab === 'file' ? (
              <FileText className="w-7 h-7" />
            ) : activeTab === 'after_sales' ? (
              <ShieldCheck className="w-7 h-7" />
            ) : (
              <BookOpen className="w-7 h-7" />
            )}
          </div>
          <div>
            <h2 className="text-[16px] sm:text-[18px] font-extrabold text-[#0f172a]">
              {activeTab === 'image'
                ? 'Chưa có hình ảnh khuyến mãi nào'
                : activeTab === 'file'
                ? 'Chưa có danh sách Excel hoặc tệp tin nào'
                : activeTab === 'after_sales'
                ? 'Chưa có hình ảnh hoặc tài liệu Hậu mãi nào'
                : 'Chưa có hình ảnh hoặc tài liệu Quy định nào'}
            </h2>
            <p className="mt-1 text-[12.5px] sm:text-[13.5px] text-[#64748b] max-w-md mx-auto">
              {isAdmin
                ? activeTab === 'image'
                  ? 'Nhấn "Nhập hình" để tải poster hoặc ảnh ưu đãi — hiển thị dọc từ trên xuống dưới.'
                  : activeTab === 'file'
                  ? 'Nhấn "Nhập file" để tải lên file Excel, PDF, Word — file Excel sẽ tự động trích xuất thành danh sách có bộ lọc.'
                  : activeTab === 'after_sales'
                  ? 'Nhấn "Nhập hình" hoặc "Nhập file" để tải ảnh, PDF, Excel chính sách Hậu mãi & bảo hành.'
                  : 'Nhấn "Nhập hình" hoặc "Nhập file" để tải ảnh, PDF, Excel tài liệu Quy định cửa hàng.'
                : activeTab === 'image'
                ? 'Quản lý cửa hàng chưa đăng hình ảnh khuyến mãi nào.'
                : activeTab === 'file'
                ? 'Quản lý cửa hàng chưa đăng danh sách hoặc tệp tin khuyến mãi nào.'
                : activeTab === 'after_sales'
                ? 'Quản lý cửa hàng chưa đăng tài liệu Hậu mãi nào.'
                : 'Quản lý cửa hàng chưa đăng tài liệu Quy định nào.'}
            </p>
          </div>
          {isAdmin && (
            <div className="mt-1 flex items-center gap-2 flex-wrap justify-center">
              {(activeTab === 'image' ||
                activeTab === 'after_sales' ||
                activeTab === 'regulations') && (
                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#fff1f2] hover:bg-[#ffe4e6] border border-[#fecdd3] px-3.5 py-2 text-[13px] font-bold text-[#be123c] cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4" />
                  <span>Chọn hình ảnh</span>
                </button>
              )}
              {(activeTab === 'file' ||
                activeTab === 'after_sales' ||
                activeTab === 'regulations') && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#eef2fb] hover:bg-[#e0e8f8] border border-[#cbd7f0] px-3.5 py-2 text-[13px] font-bold text-[#243b70] cursor-pointer"
                >
                  <FileText className="w-4 h-4" />
                  <span>Chọn file / Excel</span>
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3.5 sm:gap-5">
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
          onClick={() => setZoomItem(null)}
          className="fixed inset-0 z-50 bg-[#0f172a]/90 backdrop-blur-xs p-3 sm:p-6 flex flex-col items-center justify-center gap-3"
        >
          <div
            className="w-full max-w-5xl flex items-center justify-between gap-2 text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-[13.5px] sm:text-[15.5px] font-bold truncate">{zoomItem.title}</p>
            <button
              type="button"
              onClick={() => setZoomItem(null)}
              aria-label="Đóng xem ảnh"
              className="h-9 w-9 rounded-full bg-white/15 hover:bg-white/25 text-white inline-flex items-center justify-center cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div
            className="max-w-full max-h-[85vh] overflow-auto rounded-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={zoomItem.dataUrl}
              alt={zoomItem.title}
              className="max-w-full max-h-[85vh] w-auto h-auto object-contain rounded-xl shadow-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
};
