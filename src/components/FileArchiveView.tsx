import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Loader2,
  Pencil,
  Presentation,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AuthUser } from '../types/auth';
import type {
  ArchiveFileCategory,
  ArchiveFileItem,
  ArchiveFolderMeta,
} from '../types/fileArchive';
import {
  ARCHIVE_FILE_ACCEPT,
  createArchiveFolder,
  dataUrlToBlobUrl,
  deleteArchiveFile,
  deleteArchiveFolder,
  ensureArchiveItemPayload,
  extractFullExcelSheetsFromDataUrl,
  fetchArchiveItemsByIds,
  formatFileSizeVN,
  readCachedFileArchiveSnapshot,
  renameArchiveFolder,
  subscribeFileArchiveMeta,
  updateArchiveFileMeta,
  uploadArchiveFiles,
} from '../services/fileArchiveApi';
import { formatCloudSyncError } from '../firebase';
import type { NotificationFocusRequest } from '../services/activityNotificationApi';

interface FileArchiveViewProps {
  currentUser: AuthUser;
  canManageAll: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
  focusRequest?: NotificationFocusRequest | null;
}

type CategoryFilter = 'all' | ArchiveFileCategory;

const CATEGORY_META: Record<
  ArchiveFileCategory,
  {
    label: string;
    shortLabel: string;
    icon: React.FC<{ className?: string }>;
    iconBoxClass: string;
    textAccentClass: string;
  }
> = {
  excel: {
    label: 'Excel',
    shortLabel: 'XLSX',
    icon: FileSpreadsheet,
    iconBoxClass: 'bg-[#ecfdf5] text-[#059669] border-[#a7f3d0]',
    textAccentClass: 'text-[#059669]',
  },
  pdf: {
    label: 'PDF',
    shortLabel: 'PDF',
    icon: FileText,
    iconBoxClass: 'bg-[#fef2f2] text-[#dc2626] border-[#fecaca]',
    textAccentClass: 'text-[#dc2626]',
  },
  word: {
    label: 'Word',
    shortLabel: 'DOCX',
    icon: FileText,
    iconBoxClass: 'bg-[#eff6ff] text-[#2563eb] border-[#bfdbfe]',
    textAccentClass: 'text-[#2563eb]',
  },
  powerpoint: {
    label: 'PowerPoint',
    shortLabel: 'PPTX',
    icon: Presentation,
    iconBoxClass: 'bg-[#fff7ed] text-[#ea580c] border-[#fed7aa]',
    textAccentClass: 'text-[#ea580c]',
  },
};

function formatDateTimeVN(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} · ${hh}:${mi}`;
}

export const FileArchiveView: React.FC<FileArchiveViewProps> = ({
  currentUser,
  canManageAll,
  onNotify,
  focusRequest,
}) => {
  const initialCacheRef = useRef<ReturnType<typeof readCachedFileArchiveSnapshot> | null>(null);
  if (initialCacheRef.current === null) {
    initialCacheRef.current = readCachedFileArchiveSnapshot();
  }
  const initialCache = initialCacheRef.current;

  const [folders, setFolders] = useState<ArchiveFolderMeta[]>(() => initialCache.folders);
  const [itemIds, setItemIds] = useState<string[]>(() => initialCache.itemIds);
  const [items, setItems] = useState<ArchiveFileItem[]>(() => initialCache.items);
  const [selectedFolderId, setSelectedFolderId] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (!focusRequest || focusRequest.module !== 'file_archive') return;
    setCategoryFilter('all');
    if (focusRequest.target.subTab) {
      setSelectedFolderId(focusRequest.target.subTab);
    } else {
      setSelectedFolderId('all');
    }
    if (focusRequest.target.searchQuery) {
      setSearchQuery(focusRequest.target.searchQuery);
    }
  }, [focusRequest?.token]);

  const [isLoading, setIsLoading] = useState(() => !initialCache.hasCache);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadingLabel, setUploadingLabel] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // Folder modals
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [isSavingFolder, setIsSavingFolder] = useState(false);

  const [renameFolderTarget, setRenameFolderTarget] = useState<ArchiveFolderMeta | null>(null);
  const [renameFolderDraft, setRenameFolderDraft] = useState('');
  const [deleteFolderTarget, setDeleteFolderTarget] = useState<ArchiveFolderMeta | null>(null);

  // File modals
  const [previewItem, setPreviewItem] = useState<ArchiveFileItem | null>(null);
  const [previewSheetIdx, setPreviewSheetIdx] = useState(0);
  const [previewPdfUrl, setPreviewPdfUrl] = useState<string | null>(null);
  const [isLoadingPreviewPayload, setIsLoadingPreviewPayload] = useState(false);
  const [loadingPayloadItemId, setLoadingPayloadItemId] = useState<string | null>(null);

  const [editFileTarget, setEditFileTarget] = useState<ArchiveFileItem | null>(null);
  const [editTitleDraft, setEditTitleDraft] = useState('');
  const [editFolderDraft, setEditFolderDraft] = useState('');
  const [editNoteDraft, setEditNoteDraft] = useState('');
  const [isSavingFileMeta, setIsSavingFileMeta] = useState(false);

  const [deleteFileTarget, setDeleteFileTarget] = useState<ArchiveFileItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadItemsForIds = useCallback(
    async (ids: string[], forceRefresh = false) => {
      setIsSyncing(true);
      try {
        const fetched = await fetchArchiveItemsByIds(ids, { forceRefresh });
        setItems(fetched);
      } catch (err) {
        onNotify('error', formatCloudSyncError(err, 'Không thể tải danh sách file lưu trữ.'));
      } finally {
        setIsLoading(false);
        setIsSyncing(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    const unsub = subscribeFileArchiveMeta(
      (meta) => {
        setFolders(meta.folders);
        setItemIds(meta.itemIds);
        void loadItemsForIds(meta.itemIds);
      },
      (err) => {
        setIsLoading(false);
        onNotify('error', formatCloudSyncError(err, 'Không thể kết nối kho lưu trữ file.'));
      }
    );
    return () => unsub();
  }, [loadItemsForIds, onNotify]);

  // Keep selectedFolderId valid if a folder gets deleted
  useEffect(() => {
    if (
      selectedFolderId !== 'all' &&
      !folders.some((f) => f.folderId === selectedFolderId)
    ) {
      setSelectedFolderId('all');
    }
  }, [folders, selectedFolderId]);

  // Manage PDF blob URL for preview modal
  useEffect(() => {
    if (!previewItem || previewItem.fileCategory !== 'pdf' || !previewItem.dataUrl) {
      setPreviewPdfUrl(null);
      return;
    }
    const url = dataUrlToBlobUrl(previewItem.dataUrl, 'application/pdf');
    setPreviewPdfUrl(url);
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [previewItem]);

  const folderMap = useMemo(() => {
    const map = new Map<string, ArchiveFolderMeta>();
    for (const f of folders) {
      map.set(f.folderId, f);
    }
    return map;
  }, [folders]);

  const folderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      counts.set(item.folderId, (counts.get(item.folderId) || 0) + 1);
    }
    return counts;
  }, [items]);

  const activeFolder = useMemo(
    () => (selectedFolderId === 'all' ? null : folderMap.get(selectedFolderId) || null),
    [selectedFolderId, folderMap]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const visibleFiles = useMemo(() => {
    return items.filter((item) => {
      if (selectedFolderId !== 'all' && item.folderId !== selectedFolderId) {
        return false;
      }
      if (categoryFilter !== 'all' && item.fileCategory !== categoryFilter) {
        return false;
      }
      if (!normalizedQuery) return true;
      const folderName = folderMap.get(item.folderId)?.name || '';
      const haystack = `${item.title} ${item.fileName} ${item.note} ${item.uploadedByName} ${folderName}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [items, selectedFolderId, categoryFilter, normalizedQuery, folderMap]);

  const previewExcelSheets = useMemo(() => {
    if (!previewItem || previewItem.fileCategory !== 'excel') return [];
    if (previewItem.dataUrl) {
      const full = extractFullExcelSheetsFromDataUrl(previewItem.dataUrl);
      if (full.length > 0) return full;
    }
    return previewItem.tablePreview || [];
  }, [previewItem]);

  const isAdmin = canManageAll;
  const canModifyFile = () => isAdmin;

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const cleaned = newFolderName.trim();
    if (!cleaned) {
      onNotify('error', 'Vui lòng nhập tên mục nhỏ.');
      return;
    }
    setIsSavingFolder(true);
    try {
      const created = await createArchiveFolder(cleaned, {
        code: currentUser.code,
        name: currentUser.name,
      });
      setFolders((prev) =>
        prev.some((f) => f.folderId === created.folderId) ? prev : [...prev, created]
      );
      setSelectedFolderId(created.folderId);
      setNewFolderName('');
      setCreateFolderOpen(false);
      onNotify('success', `Đã tạo mục nhỏ "${created.name}".`);
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể tạo mục nhỏ mới.'));
    } finally {
      setIsSavingFolder(false);
    }
  };

  const handleRenameFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !renameFolderTarget) return;
    const cleaned = renameFolderDraft.trim();
    if (!cleaned) {
      onNotify('error', 'Tên mục nhỏ không được để trống.');
      return;
    }
    setIsSavingFolder(true);
    try {
      const savedName = await renameArchiveFolder(renameFolderTarget.folderId, cleaned, {
        code: currentUser.code,
        name: currentUser.name,
      });
      setFolders((prev) =>
        prev.map((f) =>
          f.folderId === renameFolderTarget.folderId ? { ...f, name: savedName } : f
        )
      );
      setRenameFolderTarget(null);
      onNotify('success', `Đã đổi tên mục thành "${savedName}".`);
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể đổi tên mục nhỏ.'));
    } finally {
      setIsSavingFolder(false);
    }
  };

  const handleConfirmDeleteFolder = async () => {
    if (!isAdmin || !deleteFolderTarget) return;
    setIsDeleting(true);
    try {
      const itemsInFolder = items.filter((i) => i.folderId === deleteFolderTarget.folderId);
      await deleteArchiveFolder(
        deleteFolderTarget.folderId,
        deleteFolderTarget.name,
        itemsInFolder,
        { code: currentUser.code, name: currentUser.name }
      );
      setFolders((prev) => prev.filter((f) => f.folderId !== deleteFolderTarget.folderId));
      setItems((prev) => prev.filter((i) => i.folderId !== deleteFolderTarget.folderId));
      setDeleteFolderTarget(null);
      onNotify('success', `Đã xóa mục "${deleteFolderTarget.name}".`);
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể xóa mục nhỏ này.'));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    if (!isAdmin) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const targetFolderId =
      activeFolder?.folderId || folders[0]?.folderId || '';
    const targetFolderName =
      activeFolder?.name || folders[0]?.name || 'Tài liệu chung';

    setIsUploading(true);
    setUploadingLabel(`Đang tải lên ${files.length} file vào "${targetFolderName}"...`);
    try {
      const { items: created, resolvedFolder } = await uploadArchiveFiles(
        files,
        targetFolderId,
        { code: currentUser.code, name: currentUser.name },
        '',
        targetFolderName
      );
      if (resolvedFolder) {
        setFolders((prev) =>
          prev.some((f) => f.folderId === resolvedFolder.folderId)
            ? prev
            : [...prev, resolvedFolder]
        );
        if (selectedFolderId === 'all' && folders.length === 0) {
          setSelectedFolderId(resolvedFolder.folderId);
        }
      }
      setItems((prev) => [...created, ...prev]);
      onNotify(
        'success',
        `Đã lưu ${created.length} file vào mục "${resolvedFolder?.name || targetFolderName}".`
      );
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể tải file lên kho lưu trữ.'));
    } finally {
      setIsUploading(false);
      setUploadingLabel('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const hydrateItemPayload = useCallback(async (item: ArchiveFileItem): Promise<ArchiveFileItem> => {
    if (item.dataUrl || item.chunkCount <= 0) return item;
    const hydrated = await ensureArchiveItemPayload(item);
    setItems((prev) =>
      prev.map((it) => (it.itemId === hydrated.itemId ? { ...it, dataUrl: hydrated.dataUrl } : it))
    );
    return hydrated;
  }, []);

  const handleOpenPreview = useCallback(
    async (item: ArchiveFileItem) => {
      setPreviewSheetIdx(0);
      setPreviewItem(item);
      if (item.dataUrl || item.chunkCount <= 0) {
        setIsLoadingPreviewPayload(false);
        return;
      }
      setIsLoadingPreviewPayload(true);
      try {
        const hydrated = await hydrateItemPayload(item);
        setPreviewItem((cur) =>
          cur && cur.itemId === hydrated.itemId ? hydrated : cur
        );
      } catch (err) {
        onNotify('error', formatCloudSyncError(err, 'Không thể tải nội dung file từ đám mây.'));
      } finally {
        setIsLoadingPreviewPayload(false);
      }
    },
    [hydrateItemPayload, onNotify]
  );

  const handleDownloadFile = async (item: ArchiveFileItem) => {
    let target = item;
    if (!target.dataUrl && target.chunkCount > 0) {
      setLoadingPayloadItemId(target.itemId);
      try {
        target = await hydrateItemPayload(target);
      } catch (err) {
        onNotify('error', formatCloudSyncError(err, 'Không thể tải nội dung file để tải về.'));
        return;
      } finally {
        setLoadingPayloadItemId((cur) => (cur === item.itemId ? null : cur));
      }
    }
    if (!target.dataUrl) {
      onNotify('error', 'File này vượt giới hạn dung lượng lưu file gốc, chỉ có bản xem bảng.');
      return;
    }
    const blobUrl = dataUrlToBlobUrl(target.dataUrl, target.mimeType);
    if (!blobUrl) {
      onNotify('error', 'Không thể tạo liên kết tải xuống cho file này.');
      return;
    }
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = target.fileName || target.title;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
  };

  const handleOpenEditFile = (item: ArchiveFileItem) => {
    if (!isAdmin) return;
    setEditFileTarget(item);
    setEditTitleDraft(item.title);
    setEditFolderDraft(item.folderId);
    setEditNoteDraft(item.note);
  };

  const handleSaveFileMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !editFileTarget) return;
    const cleanTitle = editTitleDraft.trim();
    if (!cleanTitle) {
      onNotify('error', 'Tiêu đề file không được để trống.');
      return;
    }
    setIsSavingFileMeta(true);
    try {
      await updateArchiveFileMeta(
        editFileTarget.itemId,
        {
          title: cleanTitle,
          folderId: editFolderDraft || editFileTarget.folderId,
          note: editNoteDraft,
        },
        { code: currentUser.code, name: currentUser.name }
      );
      setItems((prev) =>
        prev.map((it) =>
          it.itemId === editFileTarget.itemId
            ? {
                ...it,
                title: cleanTitle,
                folderId: editFolderDraft || it.folderId,
                note: editNoteDraft.trim(),
              }
            : it
        )
      );
      setEditFileTarget(null);
      onNotify('success', 'Đã cập nhật thông tin file.');
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể cập nhật thông tin file.'));
    } finally {
      setIsSavingFileMeta(false);
    }
  };

  const handleConfirmDeleteFile = async () => {
    if (!isAdmin || !deleteFileTarget) return;
    setIsDeleting(true);
    try {
      await deleteArchiveFile(deleteFileTarget, {
        code: currentUser.code,
        name: currentUser.name,
      });
      setItems((prev) => prev.filter((it) => it.itemId !== deleteFileTarget.itemId));
      if (previewItem?.itemId === deleteFileTarget.itemId) {
        setPreviewItem(null);
      }
      setDeleteFileTarget(null);
      onNotify('success', `Đã xóa file "${deleteFileTarget.title}".`);
    } catch (err) {
      onNotify('error', formatCloudSyncError(err, 'Không thể xóa file này.'));
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div
      className="w-full flex flex-col gap-3"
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
              if (e.currentTarget === e.target) setIsDragging(false);
            }
          : undefined
      }
      onDrop={
        isAdmin
          ? (e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                void handleUploadFiles(e.dataTransfer.files);
              }
            }
          : undefined
      }
    >
      {isAdmin && (
        <input
          ref={fileInputRef}
          type="file"
          accept={ARCHIVE_FILE_ACCEPT}
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void handleUploadFiles(e.target.files);
            }
          }}
        />
      )}

      {/* Top Action & Search Toolbar */}
      <section
        className={`rounded-2xl border bg-white p-2.5 sm:p-3 shadow-[0_1px_3px_rgba(15,23,42,0.03)] transition-colors ${
          isAdmin && isDragging
            ? 'border-[#2563eb] ring-2 ring-[#2563eb]/20 bg-[#eff6ff]/40'
            : 'border-[#e2e8f0]'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            {isAdmin && (
              <>
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="h-9.5 px-3.5 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-white text-[13px] font-bold shadow-[0_2px_8px_rgba(37,99,235,0.22)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isUploading ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : (
                    <Upload className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    Tải file lên{activeFolder ? ` · ${activeFolder.name}` : ''}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setNewFolderName('');
                    setCreateFolderOpen(true);
                  }}
                  className="h-9.5 px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[#0f172a] text-[13px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FolderPlus className="w-4 h-4 text-[#2563eb] shrink-0" />
                  <span>Tạo mục nhỏ</span>
                </button>
              </>
            )}

            <button
              type="button"
              disabled={isSyncing}
              onClick={() => void loadItemsForIds(itemIds, true)}
              title="Tải lại danh sách file"
              aria-label="Tải lại danh sách file"
              className="h-9.5 w-9.5 inline-flex items-center justify-center rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[#475569] cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-1 lg:justify-end min-w-0">
            <div className="relative flex-1 sm:max-w-xs min-w-0">
              <Search className="w-4 h-4 text-[#94a3b8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên file, ghi chú..."
                className="w-full h-9 pl-9 pr-7 rounded-xl border border-[#dce3ee] bg-[#f8fafc] focus:bg-white text-[12.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:outline-none focus:border-[#2563eb]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="w-6 h-6 rounded-md hover:bg-[#e2e8f0] text-[#64748b] inline-flex items-center justify-center absolute right-1 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#f1f5f9] border border-[#e2e8f0] overflow-x-auto no-scrollbar shrink-0">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'excel', label: 'Excel' },
                  { id: 'pdf', label: 'PDF' },
                  { id: 'word', label: 'Word' },
                  { id: 'powerpoint', label: 'PowerPoint' },
                ] as Array<{ id: CategoryFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategoryFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-[12px] font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    categoryFilter === tab.id
                      ? 'bg-white text-[#2563eb] shadow-2xs'
                      : 'text-[#64748b] hover:text-[#0f172a]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {isAdmin && (
          <p className="mt-2 text-[11.5px] text-[#64748b]">
            Hỗ trợ tệp <strong>Excel</strong> (.xlsx, .xls, .csv), <strong>PDF</strong> (.pdf),{' '}
            <strong>Word</strong> (.doc, .docx), <strong>PowerPoint</strong> (.ppt, .pptx) · Tối đa 3,6 MB/tệp · Kéo thả file trực tiếp vào đây để lưu.
          </p>
        )}

        {isAdmin && isUploading && (
          <div className="mt-2 flex items-center gap-2 rounded-xl bg-[#eff6ff] border border-[#bfdbfe] px-3 py-2 text-[12.5px] font-semibold text-[#1d4ed8]">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>{uploadingLabel}</span>
          </div>
        )}
      </section>

      {/* Main 2-Pane Archive Workspace: Left Sub-Folders Panel + Right Files List */}
      <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-3 items-start">
        {/* Sub-Folders Navigation */}
        <aside className="rounded-2xl border border-[#e2e8f0] bg-white p-2.5 shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
          <div className="flex items-center justify-between gap-2 px-1.5 pb-2 mb-2 border-b border-[#eef2f7]">
            <span className="text-[12px] font-extrabold text-[#334155]">
              Mục lưu trữ ({folders.length})
            </span>
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setNewFolderName('');
                  setCreateFolderOpen(true);
                }}
                className="text-[11.5px] font-bold text-[#2563eb] hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Thêm</span>
              </button>
            )}
          </div>

          <div className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-x-visible no-scrollbar">
            <button
              type="button"
              onClick={() => setSelectedFolderId('all')}
              className={`min-h-[38px] px-2.5 py-2 rounded-xl text-left inline-flex items-center justify-between gap-2 transition-colors cursor-pointer shrink-0 lg:w-full ${
                selectedFolderId === 'all'
                  ? 'bg-[#eff6ff] text-[#2563eb] font-bold'
                  : 'text-[#334155] hover:bg-[#f8fafc] font-medium'
              }`}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <FolderOpen className="w-4 h-4 shrink-0" />
                <span className="text-[13px] whitespace-nowrap lg:whitespace-normal">
                  Tất cả file
                </span>
              </span>
              <span className="text-[11.5px] font-bold tabular-nums opacity-80 shrink-0">
                {items.length}
              </span>
            </button>

            {folders.map((folder) => {
              const active = selectedFolderId === folder.folderId;
              const count = folderCounts.get(folder.folderId) || 0;
              return (
                <div
                  key={folder.folderId}
                  className={`group rounded-xl transition-colors flex items-center justify-between gap-1 shrink-0 lg:w-full ${
                    active ? 'bg-[#eff6ff] text-[#2563eb]' : 'text-[#334155] hover:bg-[#f8fafc]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedFolderId(folder.folderId)}
                    className="flex-1 min-w-0 min-h-[38px] px-2.5 py-2 text-left inline-flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      {active ? (
                        <FolderOpen className="w-4 h-4 shrink-0 text-[#2563eb]" />
                      ) : (
                        <Folder className="w-4 h-4 shrink-0 text-[#64748b]" />
                      )}
                      <span
                        className={`text-[13px] whitespace-nowrap lg:whitespace-normal break-words ${
                          active ? 'font-bold' : 'font-medium'
                        }`}
                      >
                        {folder.name}
                      </span>
                    </span>
                    <span className="text-[11.5px] font-bold tabular-nums opacity-75 shrink-0">
                      {count}
                    </span>
                  </button>

                  {isAdmin && (
                    <div className="hidden lg:flex items-center gap-0.5 pr-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setRenameFolderTarget(folder);
                          setRenameFolderDraft(folder.name);
                        }}
                        title="Đổi tên mục nhỏ"
                        aria-label={`Đổi tên ${folder.name}`}
                        className="w-6.5 h-6.5 rounded-lg hover:bg-white text-[#64748b] hover:text-[#2563eb] inline-flex items-center justify-center cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteFolderTarget(folder)}
                        title="Xóa mục nhỏ"
                        aria-label={`Xóa ${folder.name}`}
                        className="w-6.5 h-6.5 rounded-lg hover:bg-[#fff1f2] text-[#94a3b8] hover:text-[#dc2626] inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {folders.length === 0 && !isLoading && (
            <p className="mt-2 px-1.5 text-[11.5px] text-[#64748b] leading-relaxed">
              {isAdmin ? (
                <>
                  Chưa có mục nhỏ nào. Nhấn <strong>Tạo mục nhỏ</strong> để phân loại nhóm file (VD: Biểu mẫu, Báo cáo, Đào tạo...).
                </>
              ) : (
                'Chưa có mục lưu trữ nào.'
              )}
            </p>
          )}
        </aside>

        {/* Files List Panel */}
        <section className="rounded-2xl border border-[#e2e8f0] bg-white overflow-hidden shadow-[0_1px_3px_rgba(15,23,42,0.03)]">
          {/* Active Folder Header Bar */}
          <div className="px-3.5 py-2.5 border-b border-[#eef2f7] flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <FolderOpen className="w-4 h-4 text-[#2563eb] shrink-0" />
              <h2 className="text-[14px] font-extrabold text-[#0f172a] truncate">
                {activeFolder ? activeFolder.name : 'Tất cả file lưu trữ'}
              </h2>
              <span className="text-[12px] font-semibold text-[#64748b] tabular-nums shrink-0">
                · {visibleFiles.length} file
              </span>
            </div>

            {isAdmin && activeFolder && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setRenameFolderTarget(activeFolder);
                    setRenameFolderDraft(activeFolder.name);
                  }}
                  className="h-8 px-2.5 rounded-lg border border-[#e2e8f0] bg-white hover:bg-[#f8fafc] text-[12px] font-semibold text-[#475569] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Đổi tên mục</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteFolderTarget(activeFolder)}
                  className="h-8 px-2.5 rounded-lg border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[12px] font-semibold text-[#be123c] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa mục</span>
                </button>
              </div>
            )}
          </div>

          {isLoading ? (
            <div className="p-4 sm:p-5 space-y-3" aria-busy="true">
              <div className="ht23-top-loader" />
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-14 rounded-xl ht23-shimmer"
                />
              ))}
            </div>
          ) : visibleFiles.length === 0 ? (
            <div className="px-4 py-12 text-center flex flex-col items-center gap-2.5">
              <div className="w-12 h-12 rounded-2xl bg-[#eff6ff] text-[#2563eb] inline-flex items-center justify-center">
                {isAdmin ? <Upload className="w-6 h-6" /> : <FolderOpen className="w-6 h-6" />}
              </div>
              <div className="space-y-1 max-w-sm">
                <p className="text-[14px] font-bold text-[#0f172a]">
                  {activeFolder
                    ? `Mục "${activeFolder.name}" chưa có file nào`
                    : 'Kho lưu trữ chưa có file nào'}
                </p>
                <p className="text-[12.5px] text-[#64748b] leading-relaxed">
                  {isAdmin
                    ? 'Tải lên file Excel, PDF, Word hoặc PowerPoint để lưu trữ gọn gàng và truy cập nhanh trên mọi thiết bị.'
                    : 'Hiện chưa có tài liệu nào được đăng tải trong mục này.'}
                </p>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-1 h-9 px-4 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>Chọn file tải lên</span>
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#eef2f7]">
              {visibleFiles.map((item) => {
                const meta = CATEGORY_META[item.fileCategory];
                const Icon = meta.icon;
                const folderName = folderMap.get(item.folderId)?.name || 'Chưa phân mục';
                const editable = canModifyFile();

                return (
                  <div
                    key={item.itemId}
                    className="px-3.5 py-3 hover:bg-[#f8fafc]/80 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div
                        className={`w-10 h-10 rounded-xl border inline-flex flex-col items-center justify-center shrink-0 ${meta.iconBoxClass}`}
                      >
                        <Icon className="w-4.5 h-4.5" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => void handleOpenPreview(item)}
                          className="text-left text-[13.5px] font-bold text-[#0f172a] hover:text-[#2563eb] transition-colors cursor-pointer break-words leading-snug"
                        >
                          {item.title}
                        </button>

                        <div className="mt-0.5 flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11.5px] text-[#64748b]">
                          <span className={`font-bold ${meta.textAccentClass}`}>
                            {meta.label}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatFileSizeVN(item.fileSize)}</span>
                          {selectedFolderId === 'all' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-[#334155]">{folderName}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span>{item.uploadedByName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatDateTimeVN(item.createdAtIso)}</span>
                        </div>

                        {item.note && (
                          <p className="mt-1 text-[12px] text-[#475569] leading-snug break-words">
                            {item.note}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                      <button
                        type="button"
                        onClick={() => void handleOpenPreview(item)}
                        className="h-8 px-2.5 rounded-lg border border-[#e2e8f0] bg-white hover:bg-[#eff6ff] hover:border-[#bfdbfe] hover:text-[#2563eb] text-[12px] font-semibold text-[#334155] inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Xem</span>
                      </button>

                      <button
                        type="button"
                        disabled={loadingPayloadItemId === item.itemId}
                        onClick={() => void handleDownloadFile(item)}
                        className="h-8 px-2.5 rounded-lg bg-[#eff6ff] hover:bg-[#dbeafe] disabled:opacity-60 text-[12px] font-bold text-[#2563eb] inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        {loadingPayloadItemId === item.itemId ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>{loadingPayloadItemId === item.itemId ? 'Đang tải...' : 'Tải về'}</span>
                      </button>

                      {editable && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleOpenEditFile(item)}
                            title="Sửa tên / chuyển mục"
                            aria-label={`Sửa ${item.title}`}
                            className="w-8 h-8 rounded-lg border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[#475569] inline-flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteFileTarget(item)}
                            title="Xóa file"
                            aria-label={`Xóa ${item.title}`}
                            className="w-8 h-8 rounded-lg border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[#be123c] inline-flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Create Sub-Folder Modal */}
      {createFolderOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/50 backdrop-blur-[2px] p-3"
          onClick={() => !isSavingFolder && setCreateFolderOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#eef2f7] flex items-center justify-between">
              <h3 className="text-[15px] font-extrabold text-[#0f172a]">Tạo mục nhỏ lưu trữ file</h3>
              <button
                type="button"
                disabled={isSavingFolder}
                onClick={() => setCreateFolderOpen(false)}
                className="w-8 h-8 rounded-lg hover:bg-[#f1f5f9] text-[#64748b] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleCreateFolder(e)} className="p-4 space-y-3">
              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">
                  Tên mục nhỏ <span className="text-[#dc2626]">*</span>
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  maxLength={120}
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="VD: Biểu mẫu cửa hàng, Báo cáo tháng, Tài liệu đào tạo..."
                  className="w-full h-10 px-3 rounded-xl border border-[#cbd5e1] text-[13px] text-[#0f172a] focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#eef2f7]">
                <button
                  type="button"
                  disabled={isSavingFolder}
                  onClick={() => setCreateFolderOpen(false)}
                  className="h-9 px-3.5 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[13px] font-semibold text-[#475569] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingFolder}
                  className="h-9 px-4 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-[13px] font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSavingFolder && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Tạo mục</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rename Sub-Folder Modal */}
      {renameFolderTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/50 backdrop-blur-[2px] p-3"
          onClick={() => !isSavingFolder && setRenameFolderTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#eef2f7] flex items-center justify-between">
              <h3 className="text-[15px] font-extrabold text-[#0f172a]">Đổi tên mục nhỏ</h3>
              <button
                type="button"
                disabled={isSavingFolder}
                onClick={() => setRenameFolderTarget(null)}
                className="w-8 h-8 rounded-lg hover:bg-[#f1f5f9] text-[#64748b] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleRenameFolder(e)} className="p-4 space-y-3">
              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">
                  Tên mục mới <span className="text-[#dc2626]">*</span>
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  maxLength={120}
                  value={renameFolderDraft}
                  onChange={(e) => setRenameFolderDraft(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-[#cbd5e1] text-[13px] text-[#0f172a] focus:outline-none focus:border-[#2563eb] focus:ring-2 focus:ring-[#2563eb]/15"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#eef2f7]">
                <button
                  type="button"
                  disabled={isSavingFolder}
                  onClick={() => setRenameFolderTarget(null)}
                  className="h-9 px-3.5 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[13px] font-semibold text-[#475569] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingFolder}
                  className="h-9 px-4 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-[13px] font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSavingFolder ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Lưu tên</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Folder Confirmation Modal */}
      {deleteFolderTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/50 backdrop-blur-[2px] p-3"
          onClick={() => !isDeleting && setDeleteFolderTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-extrabold text-[#0f172a]">Xác nhận xóa mục nhỏ</h3>
            <p className="text-[13px] text-[#475569] leading-relaxed">
              Bạn có chắc chắn muốn xóa mục{' '}
              <strong className="text-[#0f172a]">&ldquo;{deleteFolderTarget.name}&rdquo;</strong>
              {(folderCounts.get(deleteFolderTarget.folderId) || 0) > 0
                ? ` cùng toàn bộ ${folderCounts.get(deleteFolderTarget.folderId)} file bên trong`
                : ''}
              ?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#eef2f7]">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeleteFolderTarget(null)}
                className="h-9 px-3.5 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[13px] font-semibold text-[#475569] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmDeleteFolder()}
                className="h-9 px-4 rounded-xl bg-[#dc2626] hover:bg-[#b91c1c] disabled:opacity-60 text-[13px] font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Xóa mục</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit File Meta / Move Folder Modal */}
      {editFileTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/50 backdrop-blur-[2px] p-3"
          onClick={() => !isSavingFileMeta && setEditFileTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#eef2f7] flex items-center justify-between">
              <h3 className="text-[15px] font-extrabold text-[#0f172a]">Chỉnh sửa thông tin file</h3>
              <button
                type="button"
                disabled={isSavingFileMeta}
                onClick={() => setEditFileTarget(null)}
                className="w-8 h-8 rounded-lg hover:bg-[#f1f5f9] text-[#64748b] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveFileMeta(e)} className="p-4 space-y-3">
              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">
                  Tên hiển thị <span className="text-[#dc2626]">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={editTitleDraft}
                  onChange={(e) => setEditTitleDraft(e.target.value)}
                  className="w-full h-9.5 px-3 rounded-xl border border-[#cbd5e1] text-[13px] text-[#0f172a] focus:outline-none focus:border-[#2563eb]"
                />
              </div>

              {folders.length > 0 && (
                <div>
                  <label className="block text-[12px] font-bold text-[#334155] mb-1">
                    Chuyển sang mục nhỏ
                  </label>
                  <select
                    value={editFolderDraft}
                    onChange={(e) => setEditFolderDraft(e.target.value)}
                    className="w-full h-9.5 px-3 rounded-xl border border-[#cbd5e1] bg-white text-[13px] text-[#0f172a] focus:outline-none focus:border-[#2563eb]"
                  >
                    {folders.map((f) => (
                      <option key={f.folderId} value={f.folderId}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[12px] font-bold text-[#334155] mb-1">
                  Ghi chú ngắn
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={editNoteDraft}
                  onChange={(e) => setEditNoteDraft(e.target.value)}
                  placeholder="Mô tả nội dung file (không bắt buộc)..."
                  className="w-full p-2.5 rounded-xl border border-[#cbd5e1] text-[13px] text-[#0f172a] focus:outline-none focus:border-[#2563eb]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#eef2f7]">
                <button
                  type="button"
                  disabled={isSavingFileMeta}
                  onClick={() => setEditFileTarget(null)}
                  className="h-9 px-3.5 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[13px] font-semibold text-[#475569] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSavingFileMeta}
                  className="h-9 px-4 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-[13px] font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isSavingFileMeta && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Lưu thay đổi</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete File Confirmation Modal */}
      {deleteFileTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/50 backdrop-blur-[2px] p-3"
          onClick={() => !isDeleting && setDeleteFileTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-extrabold text-[#0f172a]">Xác nhận xóa file</h3>
            <p className="text-[13px] text-[#475569] leading-relaxed">
              Bạn có chắc chắn muốn xóa file{' '}
              <strong className="text-[#0f172a]">&ldquo;{deleteFileTarget.title}&rdquo;</strong>{' '}
              khỏi kho lưu trữ không?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#eef2f7]">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeleteFileTarget(null)}
                className="h-9 px-3.5 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[13px] font-semibold text-[#475569] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => void handleConfirmDeleteFile()}
                className="h-9 px-4 rounded-xl bg-[#dc2626] hover:bg-[#b91c1c] disabled:opacity-60 text-[13px] font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Xóa file</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* File Preview Modal */}
      {previewItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/60 backdrop-blur-[2px] p-2 sm:p-4"
          onClick={() => setPreviewItem(null)}
        >
          <div
            className="w-full max-w-5xl max-h-[90dvh] rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#eef2f7] flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="text-[14.5px] font-extrabold text-[#0f172a] truncate">
                  {previewItem.title}
                </h3>
                <p className="text-[11.5px] text-[#64748b] truncate">
                  {previewItem.fileName} · {formatFileSizeVN(previewItem.fileSize)} ·{' '}
                  {previewItem.uploadedByName}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={loadingPayloadItemId === previewItem.itemId}
                  onClick={() => void handleDownloadFile(previewItem)}
                  className="h-8.5 px-3 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-white text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {loadingPayloadItemId === previewItem.itemId ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{loadingPayloadItemId === previewItem.itemId ? 'Đang tải...' : 'Tải về'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewItem(null)}
                  className="w-8.5 h-8.5 rounded-lg hover:bg-[#f1f5f9] text-[#64748b] inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-3 sm:p-4 bg-[#f8fafc]">
              {isLoadingPreviewPayload &&
              !previewItem.dataUrl &&
              previewItem.chunkCount > 0 &&
              !(previewItem.fileCategory === 'excel' && previewExcelSheets.length > 0) ? (
                <div className="py-16 px-4 flex flex-col items-center justify-center gap-2.5 bg-white rounded-xl border border-[#e2e8f0] text-[#475569]">
                  <Loader2 className="w-6 h-6 animate-spin text-[#2563eb]" />
                  <p className="text-[13px] font-semibold">Đang tải nội dung file từ đám mây...</p>
                </div>
              ) : previewItem.fileCategory === 'excel' && previewExcelSheets.length > 0 ? (
                <div className="flex flex-col gap-2.5">
                  {previewExcelSheets.length > 1 && (
                    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                      {previewExcelSheets.map((sh, idx) => (
                        <button
                          key={sh.sheetName}
                          type="button"
                          onClick={() => setPreviewSheetIdx(idx)}
                          className={`px-3 py-1.5 rounded-lg text-[12px] font-bold whitespace-nowrap cursor-pointer transition-colors ${
                            previewSheetIdx === idx
                              ? 'bg-[#059669] text-white'
                              : 'bg-white border border-[#e2e8f0] text-[#475569] hover:text-[#0f172a]'
                          }`}
                        >
                          {sh.sheetName} ({sh.totalRows} dòng)
                        </button>
                      ))}
                    </div>
                  )}

                  {(() => {
                    const sheet = previewExcelSheets[previewSheetIdx] || previewExcelSheets[0];
                    if (!sheet) return null;
                    return (
                      <div className="rounded-xl border border-[#dce3ee] bg-white overflow-auto max-h-[68dvh]">
                        <table className="w-full border-collapse text-[12px]">
                          <tbody>
                            {sheet.rows.map((row, rIdx) => (
                              <tr
                                key={rIdx}
                                className={`border-b border-[#eef2f7] ${
                                  rIdx === 0 ? 'bg-[#f1f5f9] font-bold text-[#0f172a]' : 'hover:bg-[#f8fafc]'
                                }`}
                              >
                                <td className="px-2 py-1.5 text-center text-[11px] text-[#94a3b8] border-r border-[#eef2f7] tabular-nums w-10">
                                  {rIdx + 1}
                                </td>
                                {row.map((cell, cIdx) => (
                                  <td
                                    key={cIdx}
                                    className="px-2.5 py-1.5 border-r border-[#eef2f7] text-[#0f172a] whitespace-pre-wrap min-w-[80px] max-w-[320px]"
                                  >
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}
                </div>
              ) : previewItem.fileCategory === 'pdf' && previewPdfUrl ? (
                <div className="flex flex-col gap-2">
                  <iframe
                    src={previewPdfUrl}
                    title={previewItem.title}
                    className="w-full h-[68dvh] rounded-xl border border-[#dce3ee] bg-white"
                  />
                  <div className="flex justify-end">
                    <a
                      href={previewPdfUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#2563eb] hover:underline"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Mở PDF trong tab mới</span>
                    </a>
                  </div>
                </div>
              ) : (
                <div className="py-12 px-4 flex flex-col items-center justify-center text-center gap-3 bg-white rounded-xl border border-[#e2e8f0]">
                  {(() => {
                    const meta = CATEGORY_META[previewItem.fileCategory];
                    const Icon = meta.icon;
                    return (
                      <div
                        className={`w-14 h-14 rounded-2xl border inline-flex items-center justify-center ${meta.iconBoxClass}`}
                      >
                        <Icon className="w-7 h-7" />
                      </div>
                    );
                  })()}
                  <div className="space-y-1 max-w-md">
                    <p className="text-[15px] font-extrabold text-[#0f172a]">
                      {previewItem.fileName}
                    </p>
                    <p className="text-[12.5px] text-[#64748b] leading-relaxed">
                      Định dạng{' '}
                      <strong>{CATEGORY_META[previewItem.fileCategory].label}</strong> không hiển
                      thị trực tiếp trên trình duyệt. Nhấn nút bên dưới để tải file gốc về máy và mở
                      bằng ứng dụng Office.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={loadingPayloadItemId === previewItem.itemId}
                    onClick={() => void handleDownloadFile(previewItem)}
                    className="mt-1 h-10 px-5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-white text-[13px] font-bold inline-flex items-center gap-2 cursor-pointer"
                  >
                    {loadingPayloadItemId === previewItem.itemId ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    <span>
                      {loadingPayloadItemId === previewItem.itemId
                        ? 'Đang tải file...'
                        : 'Tải file về máy'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
