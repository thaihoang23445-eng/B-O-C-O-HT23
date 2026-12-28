import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Edit3,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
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

function parseGoogleSheetMeta(rawUrl: string): ParsedSheetMeta {
  const cleanUrl = (rawUrl || '').trim();
  if (!isValidGoogleSheetUrl(cleanUrl)) {
    return { spreadsheetId: null, publishedId: null, gid: null, cleanUrl: '' };
  }

  const gidMatch = cleanUrl.match(/[#?&]gid=(\d+)/);
  const gid = gidMatch ? gidMatch[1] : null;

  // Published-to-web URLs: https://docs.google.com/spreadsheets/d/e/2PACX-.../pubhtml
  const pubMatch = cleanUrl.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/e\/([a-zA-Z0-9-_]+)/);
  if (pubMatch) {
    return {
      spreadsheetId: null,
      publishedId: pubMatch[1],
      gid,
      cleanUrl,
    };
  }

  // Standard Google Sheets URLs (including /u/0/d/<id>)
  const idMatch = cleanUrl.match(/\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9-_]{12,})/);
  return {
    spreadsheetId: idMatch ? idMatch[1] : null,
    publishedId: null,
    gid,
    cleanUrl,
  };
}

function buildEmbedUrl(meta: ParsedSheetMeta, mode: EmbedMode): string {
  if (meta.publishedId) {
    const gidParam = meta.gid ? `&gid=${meta.gid}` : '';
    return `https://docs.google.com/spreadsheets/d/e/${meta.publishedId}/pubhtml?widget=true&headers=false${gidParam}`;
  }
  if (!meta.spreadsheetId) {
    return meta.cleanUrl;
  }
  const gidHash = meta.gid ? `#gid=${meta.gid}` : '';
  if (mode === 'preview') {
    return `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/htmlview${gidHash}`;
  }
  // Standard /edit URL without rm=minimal or &gid query param (avoids Google 400 Bad Request)
  return `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit?usp=sharing${gidHash}`;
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

  const meta = useMemo(() => parseGoogleSheetMeta(sheetUrl), [sheetUrl]);
  const hasValidSheet = Boolean(meta.cleanUrl);

  const iframeSrc = useMemo(() => {
    if (!hasValidSheet) return '';
    return buildEmbedUrl(meta, embedMode);
  }, [hasValidSheet, meta, embedMode]);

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
    setIsIframeLoading(true);
    setReloadNonce((n) => n + 1);
  };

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
                    setIsIframeLoading(true);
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
                <RefreshCw className={`w-3.5 h-3.5 ${isIframeLoading ? 'animate-spin' : ''}`} />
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

      {/* Main Embedded Google Sheet Viewport */}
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
      ) : (
        <div
          className={`relative w-full bg-[#f8fafc] ${
            isFullscreen ? 'flex-1 min-h-0' : 'h-[calc(100dvh-180px)] min-h-[540px]'
          }`}
        >
          {isIframeLoading && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-white/85 backdrop-blur-[1px] pointer-events-none">
              <Loader2 className="w-6 h-6 animate-spin text-[#059669]" />
              <span className="text-[12.5px] font-semibold text-[#475569]">
                Đang tải trang tính...
              </span>
            </div>
          )}

          <iframe
            key={`${iframeSrc}-${reloadNonce}`}
            src={iframeSrc}
            title="Google Sheet HT23"
            onLoad={() => setIsIframeLoading(false)}
            className="w-full h-full border-0 bg-white"
            allow="clipboard-read; clipboard-write; fullscreen"
            referrerPolicy="no-referrer-when-downgrade"
          />
        </div>
      )}
    </div>
  );
};
