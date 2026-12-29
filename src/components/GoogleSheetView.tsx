import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Edit3,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Link2,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { isValidGoogleSheetUrl } from '../services/bonusApi';

interface GoogleSheetViewProps {
  sheetUrl: string;
  onSaveSheetUrl: (
    url: string
  ) => Promise<{ synced: boolean; url?: string; errorMessage?: string }>;
}

type EmbedMode = 'preview' | 'edit';

interface ParsedSheetMeta {
  spreadsheetId: string | null;
  publishedId: string | null;
  gid: string | null;
  cleanUrl: string;
}

interface SheetTabData {
  name: string;
  rows: string[][];
  totalRows: number;
  totalCols: number;
  truncated: boolean;
}

interface SheetPreviewResponse {
  ok: boolean;
  sheets?: SheetTabData[];
  fetchedAtIso?: string;
  requiresPublicShare?: boolean;
  error?: string;
}

function parseGoogleSheetMeta(rawUrl: string): ParsedSheetMeta {
  const cleanUrl = (rawUrl || '').trim();
  if (!isValidGoogleSheetUrl(cleanUrl)) {
    return { spreadsheetId: null, publishedId: null, gid: null, cleanUrl: '' };
  }

  const gidMatch = cleanUrl.match(/[#?&]gid=(\d+)/);
  const gid = gidMatch ? gidMatch[1] : null;

  const pubMatch = cleanUrl.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/e\/([a-zA-Z0-9-_]+)/);
  if (pubMatch) {
    return {
      spreadsheetId: null,
      publishedId: pubMatch[1],
      gid,
      cleanUrl,
    };
  }

  const idMatch = cleanUrl.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9-_]{12,})/);
  return {
    spreadsheetId: idMatch ? idMatch[1] : null,
    publishedId: null,
    gid,
    cleanUrl,
  };
}

function buildEditIframeUrl(meta: ParsedSheetMeta): string {
  if (meta.publishedId) {
    const gidParam = meta.gid ? `&gid=${meta.gid}` : '';
    return `https://docs.google.com/spreadsheets/d/e/${meta.publishedId}/pubhtml?widget=true&headers=false${gidParam}`;
  }
  if (!meta.spreadsheetId) {
    return meta.cleanUrl;
  }
  const gidHash = meta.gid ? `#gid=${meta.gid}` : '';
  return `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit?usp=sharing${gidHash}`;
}

function columnIndexToLetter(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

export const GoogleSheetView: React.FC<GoogleSheetViewProps> = ({
  sheetUrl,
  onSaveSheetUrl,
}) => {
  const [embedMode, setEmbedMode] = useState<EmbedMode>('preview');
  const [isEditingLink, setIsEditingLink] = useState(false);
  const [linkDraft, setLinkDraft] = useState(sheetUrl || '');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [isSavingLink, setIsSavingLink] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [isIframeLoading, setIsIframeLoading] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Native server-side preview state (works on iOS Safari / PWA with zero third-party cookie blocking)
  const [sheets, setSheets] = useState<SheetTabData[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [isLoadingNative, setIsLoadingNative] = useState(false);
  const [nativeError, setNativeError] = useState<string | null>(null);
  const [requiresPublicShare, setRequiresPublicShare] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const meta = useMemo(() => parseGoogleSheetMeta(sheetUrl), [sheetUrl]);
  const hasValidSheet = Boolean(meta.cleanUrl);

  const editIframeSrc = useMemo(() => {
    if (!hasValidSheet) return '';
    return buildEditIframeUrl(meta);
  }, [hasValidSheet, meta]);

  const fetchNativePreview = useCallback(
    async (targetUrl: string, forceRefresh = false) => {
      if (!targetUrl) {
        setSheets([]);
        setNativeError(null);
        setRequiresPublicShare(false);
        return;
      }
      setIsLoadingNative(true);
      setNativeError(null);
      setRequiresPublicShare(false);
      try {
        const params = new URLSearchParams({ url: targetUrl });
        if (forceRefresh) params.set('refresh', '1');
        const res = await fetch(`/api/google-sheet/preview?${params.toString()}`, {
          credentials: 'same-origin',
        });
        const data = (await res.json()) as SheetPreviewResponse;
        if (data.ok && Array.isArray(data.sheets)) {
          setSheets(data.sheets);
          setActiveSheetIdx((prev) => (prev < data.sheets!.length ? prev : 0));
          setNativeError(null);
          setRequiresPublicShare(false);
        } else {
          setSheets([]);
          setRequiresPublicShare(Boolean(data.requiresPublicShare));
          setNativeError(
            data.error || 'Không thể tải dữ liệu Google Sheet lúc này.'
          );
        }
      } catch {
        setSheets([]);
        setNativeError('Không thể kết nối máy chủ để đọc Google Sheet.');
      } finally {
        setIsLoadingNative(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!hasValidSheet) {
      setSheets([]);
      return;
    }
    if (embedMode === 'preview') {
      void fetchNativePreview(meta.cleanUrl, reloadNonce > 0);
    }
  }, [hasValidSheet, meta.cleanUrl, embedMode, reloadNonce, fetchNativePreview]);

  const activeSheet = sheets[activeSheetIdx] || null;

  const filteredRows = useMemo(() => {
    if (!activeSheet) return [] as Array<{ rowIndex: number; cells: string[] }>;
    const q = searchQuery.trim().toLowerCase();
    const out: Array<{ rowIndex: number; cells: string[] }> = [];
    activeSheet.rows.forEach((cells, idx) => {
      if (!q || idx === 0 || cells.some((c) => c.toLowerCase().includes(q))) {
        out.push({ rowIndex: idx, cells });
      }
    });
    return out;
  }, [activeSheet, searchQuery]);

  const handleOpenLinkEditor = () => {
    setLinkDraft(meta.cleanUrl || '');
    setLinkError(null);
    setIsEditingLink(true);
  };

  const handleSaveLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingLink) return;
    const trimmed = linkDraft.trim();
    if (trimmed && !isValidGoogleSheetUrl(trimmed)) {
      setLinkError(
        'Link Google Sheet phải bắt đầu bằng https://docs.google.com/spreadsheets/...'
      );
      return;
    }
    setLinkError(null);
    setIsSavingLink(true);
    try {
      const res = await onSaveSheetUrl(trimmed);
      if (res.synced || res.url || trimmed === '') {
        setIsEditingLink(false);
        setActiveSheetIdx(0);
        setSearchQuery('');
        setIsIframeLoading(true);
        setReloadNonce((n) => n + 1);
      } else if (res.errorMessage) {
        setLinkError(res.errorMessage);
      }
    } finally {
      setIsSavingLink(false);
    }
  };

  const handleReload = () => {
    if (embedMode === 'edit') {
      setIsIframeLoading(true);
    }
    setReloadNonce((n) => n + 1);
  };

  const isBusy = embedMode === 'preview' ? isLoadingNative : isIframeLoading;

  const containerClass = isFullscreen
    ? 'fixed inset-0 z-50 bg-white flex flex-col'
    : 'rounded-2xl bg-white border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden flex flex-col';

  return (
    <div className={containerClass}>
      {/* Compact Toolbar */}
      <div className="px-3 sm:px-4 py-2.5 border-b border-[#e2e8f0] bg-[#f8fafc] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#ecfdf5] border border-[#a7f3d0] text-[#059669] flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-4 h-4" />
          </div>
          <h2 className="text-[13.5px] sm:text-[14.5px] font-extrabold text-[#0f172a] truncate">
            Trang tính Google Sheet HT23
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasValidSheet && !meta.publishedId && (
            <div className="inline-flex items-center rounded-xl border border-[#e2e8f0] bg-white p-0.5">
              <button
                type="button"
                onClick={() => {
                  if (embedMode !== 'preview') {
                    setEmbedMode('preview');
                  }
                }}
                className={`h-7 px-2.5 rounded-lg text-[11.5px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                  embedMode === 'preview'
                    ? 'bg-[#059669] text-white'
                    : 'text-[#475569] hover:text-[#0f172a]'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>Xem bảng tính</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (embedMode !== 'edit') {
                    setEmbedMode('edit');
                    setIsIframeLoading(true);
                  }
                }}
                className={`h-7 px-2.5 rounded-lg text-[11.5px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                  embedMode === 'edit'
                    ? 'bg-[#059669] text-white'
                    : 'text-[#475569] hover:text-[#0f172a]'
                }`}
              >
                <Edit3 className="w-3 h-3" />
                <span>Chỉnh sửa</span>
              </button>
            </div>
          )}

          {hasValidSheet && (
            <>
              <button
                type="button"
                onClick={handleReload}
                title="Tải lại trang tính"
                className="h-8 w-8 rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[#475569] inline-flex items-center justify-center cursor-pointer transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setIsFullscreen((prev) => !prev)}
                title={isFullscreen ? 'Thu gọn' : 'Toàn màn hình'}
                className="h-8 w-8 rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[#475569] inline-flex items-center justify-center cursor-pointer transition-colors"
              >
                {isFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
              <a
                href={meta.cleanUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Mở trên Google Sheets"
                className="h-8 px-2.5 rounded-xl border border-[#a7f3d0] bg-[#ecfdf5] hover:bg-[#d1fae5] text-[#047857] text-[11.5px] font-bold inline-flex items-center gap-1 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Mở ngoài</span>
              </a>
            </>
          )}

          <button
            type="button"
            onClick={handleOpenLinkEditor}
            className="h-8 px-2.5 rounded-xl border border-[#cbd7f0] bg-[#eef2fb] hover:bg-[#e1eaf9] text-[#1d4ed8] text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>{hasValidSheet ? 'Đổi link' : 'Gắn link Sheet'}</span>
          </button>
        </div>
      </div>

      {/* Inline Link Editor Panel */}
      {isEditingLink && (
        <form
          onSubmit={handleSaveLink}
          className="px-3 sm:px-4 py-3 border-b border-[#e2e8f0] bg-[#eff6ff]/60 space-y-2 shrink-0"
        >
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <input
              type="url"
              value={linkDraft}
              onChange={(e) => {
                setLinkDraft(e.target.value);
                if (linkError) setLinkError(null);
              }}
              placeholder="https://docs.google.com/spreadsheets/d/..."
              autoFocus
              className="flex-1 h-9 rounded-xl border border-[#cbd5e1] bg-white px-3 text-[13px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#059669] focus:outline-none"
            />
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="submit"
                disabled={isSavingLink}
                className="h-9 px-3.5 rounded-xl bg-[#059669] hover:bg-[#047857] disabled:opacity-60 text-white text-[12.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isSavingLink ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>Lưu &amp; hiển thị</span>
              </button>
              <button
                type="button"
                onClick={() => setIsEditingLink(false)}
                className="h-9 px-3 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[#475569] text-[12.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Đóng</span>
              </button>
            </div>
          </div>
          {linkError && (
            <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#be123c]">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{linkError}</span>
            </div>
          )}
        </form>
      )}

      {/* Main Sheet Viewport */}
      {!hasValidSheet ? (
        <div className="p-6 sm:p-10 text-center max-w-xl mx-auto space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#ecfdf5] border border-[#a7f3d0] text-[#059669] flex items-center justify-center mx-auto">
            <FileSpreadsheet className="w-7 h-7" />
          </div>
          <h3 className="text-[16px] font-extrabold text-[#0f172a]">
            Chưa gắn link Google Sheet cửa hàng
          </h3>
          <form onSubmit={handleSaveLink} className="space-y-2.5 text-left">
            <input
              type="url"
              value={linkDraft}
              onChange={(e) => {
                setLinkDraft(e.target.value);
                if (linkError) setLinkError(null);
              }}
              placeholder="https://docs.google.com/spreadsheets/d/..."
              className="w-full h-10 rounded-xl border border-[#cbd5e1] bg-white px-3.5 text-[13px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#059669] focus:outline-none"
            />
            {linkError && (
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#be123c]">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{linkError}</span>
              </div>
            )}
            <button
              type="submit"
              disabled={isSavingLink || !linkDraft.trim()}
              className="w-full h-10 rounded-xl bg-[#059669] hover:bg-[#047857] disabled:opacity-50 text-white text-[13.5px] font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              {isSavingLink ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-4 h-4" />
              )}
              <span>Lưu &amp; hiển thị Google Sheet</span>
            </button>
          </form>
        </div>
      ) : embedMode === 'preview' ? (
        <div
          className={`flex flex-col w-full bg-white ${
            isFullscreen ? 'flex-1 min-h-0' : 'h-[calc(100dvh-180px)] min-h-[520px]'
          }`}
        >
          {isLoadingNative && sheets.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2.5 p-6">
              <Loader2 className="w-6 h-6 animate-spin text-[#059669]" />
              <span className="text-[13px] font-semibold text-[#475569]">
                Đang tải dữ liệu bảng tính...
              </span>
            </div>
          ) : nativeError ? (
            <div className="flex-1 flex items-center justify-center p-5 sm:p-8 bg-[#f8fafc]">
              <div className="max-w-md w-full rounded-2xl border border-[#e2e8f0] bg-white p-5 sm:p-6 text-center space-y-4 shadow-sm">
                <div className="w-12 h-12 rounded-2xl bg-[#fff7ed] border border-[#fed7aa] text-[#ea580c] flex items-center justify-center mx-auto">
                  {requiresPublicShare ? (
                    <Lock className="w-6 h-6" />
                  ) : (
                    <AlertCircle className="w-6 h-6" />
                  )}
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-[15px] font-extrabold text-[#0f172a]">
                    {requiresPublicShare
                      ? 'Trang tính chưa bật chia sẻ công khai'
                      : 'Chưa thể tải trang tính'}
                  </h3>
                  <p className="text-[12.5px] text-[#475569] leading-relaxed">
                    {requiresPublicShare
                      ? 'Trong Google Sheets, hãy bấm Chia sẻ → chọn "Bất kỳ ai có đường liên kết" (Người xem) để hiển thị trực tiếp trên điện thoại mà không bị chặn cookie Google.'
                      : nativeError}
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2 pt-1">
                  <a
                    href={meta.cleanUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-4 rounded-xl bg-[#059669] hover:bg-[#047857] text-white text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Mở trên Google Sheets</span>
                  </a>
                  <button
                    type="button"
                    onClick={handleReload}
                    className="h-9 px-4 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[#334155] text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Thử tải lại</span>
                  </button>
                </div>
              </div>
            </div>
          ) : activeSheet ? (
            <>
              {/* Sheet Tabs + Search Bar */}
              <div className="px-3 py-2 border-b border-[#e2e8f0] bg-[#f8fafc] flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1 overflow-x-auto pb-0.5 sm:pb-0">
                  {sheets.map((sheet, idx) => {
                    const isActive = idx === activeSheetIdx;
                    return (
                      <button
                        key={`${sheet.name}-${idx}`}
                        type="button"
                        onClick={() => {
                          setActiveSheetIdx(idx);
                          setSearchQuery('');
                        }}
                        className={`h-7 px-2.5 rounded-lg text-[11.5px] font-bold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                          isActive
                            ? 'bg-[#059669] text-white shadow-xs'
                            : 'bg-white border border-[#e2e8f0] text-[#475569] hover:bg-[#f1f5f9] hover:text-[#0f172a]'
                        }`}
                      >
                        {sheet.name}
                      </button>
                    );
                  })}
                </div>

                <div className="relative w-full sm:w-56 shrink-0">
                  <Search className="w-3.5 h-3.5 text-[#94a3b8] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm trong trang tính..."
                    className="w-full h-7 pl-8 pr-7 rounded-lg border border-[#cbd5e1] bg-white text-[12px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#059669] focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Xóa tìm kiếm"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#94a3b8] hover:text-[#475569] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Native 2D Scrollable Spreadsheet Table */}
              <div className="flex-1 min-h-0 overflow-auto bg-white">
                {activeSheet.rows.length === 0 ? (
                  <div className="py-16 text-center text-[13px] font-medium text-[#64748b]">
                    Trang tính "{activeSheet.name}" hiện chưa có dữ liệu.
                  </div>
                ) : (
                  <table className="border-collapse text-left text-[12px] min-w-full">
                    <thead className="sticky top-0 z-10">
                      <tr className="bg-[#f1f5f9] border-b border-[#cbd5e1]">
                        <th className="sticky left-0 z-20 bg-[#e2e8f0] border-r border-[#cbd5e1] px-2 py-1.5 text-center text-[10.5px] font-bold text-[#64748b] w-10 select-none">
                          #
                        </th>
                        {Array.from({ length: activeSheet.totalCols }, (_, colIdx) => (
                          <th
                            key={colIdx}
                            className="border-r border-[#cbd5e1] px-2.5 py-1.5 text-center text-[10.5px] font-bold text-[#475569] whitespace-nowrap select-none"
                          >
                            {columnIndexToLetter(colIdx)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.map(({ rowIndex, cells }) => {
                        const isFirstRow = rowIndex === 0;
                        return (
                          <tr
                            key={rowIndex}
                            className={
                              isFirstRow
                                ? 'bg-[#ecfdf5]/75 font-bold text-[#0f172a]'
                                : rowIndex % 2 === 0
                                ? 'bg-white hover:bg-[#f8fafc]'
                                : 'bg-[#f8fafc]/60 hover:bg-[#f1f5f9]/70'
                            }
                          >
                            <td className="sticky left-0 z-[1] bg-[#f1f5f9] border-b border-r border-[#e2e8f0] px-2 py-1.5 text-center text-[10.5px] font-semibold text-[#64748b] tabular-nums select-none">
                              {rowIndex + 1}
                            </td>
                            {cells.map((cellVal, colIdx) => (
                              <td
                                key={colIdx}
                                className="border-b border-r border-[#e2e8f0] px-2.5 py-1.5 text-[#1e293b] whitespace-nowrap max-w-[320px] truncate tabular-nums"
                                title={cellVal}
                              >
                                {cellVal}
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          ) : null}
        </div>
      ) : (
        <div
          className={`relative w-full bg-[#f8fafc] flex flex-col ${
            isFullscreen ? 'flex-1 min-h-0' : 'h-[calc(100dvh-180px)] min-h-[540px]'
          }`}
        >
          <div className="px-3 py-1.5 bg-[#fefce8] border-b border-[#fde68a] flex items-center justify-between gap-2 text-[11.5px] text-[#854d0e] shrink-0">
            <span className="truncate font-medium">
              Trên iPhone, nếu Google chặn đăng nhập trong khung này, hãy bấm Mở trên Google Sheets.
            </span>
            <a
              href={meta.cleanUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 font-bold text-[#047857] hover:underline inline-flex items-center gap-1"
            >
              <span>Mở Google Sheets</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <div className="relative flex-1 min-h-0">
            {isIframeLoading && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-white/85 backdrop-blur-[1px] pointer-events-none">
                <Loader2 className="w-6 h-6 animate-spin text-[#059669]" />
                <span className="text-[12.5px] font-semibold text-[#475569]">
                  Đang tải trình chỉnh sửa...
                </span>
              </div>
            )}

            <iframe
              key={`${editIframeSrc}-${reloadNonce}`}
              src={editIframeSrc}
              title="Google Sheet HT23"
              onLoad={() => setIsIframeLoading(false)}
              className="w-full h-full border-0 bg-white"
              allow="clipboard-read; clipboard-write; fullscreen"
              referrerPolicy="no-referrer-when-downgrade"
            />
          </div>
        </div>
      )}
    </div>
  );
};
