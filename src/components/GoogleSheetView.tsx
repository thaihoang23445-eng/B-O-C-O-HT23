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

type EmbedMode = 'edit' | 'preview';

function parseGoogleSheetMeta(rawUrl: string): {
  spreadsheetId: string | null;
  gid: string | null;
  cleanUrl: string;
} {
  const cleanUrl = (rawUrl || '').trim();
  if (!isValidGoogleSheetUrl(cleanUrl)) {
    return { spreadsheetId: null, gid: null, cleanUrl: '' };
  }
  const idMatch = cleanUrl.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  const gidMatch = cleanUrl.match(/[#?&]gid=(\d+)/);
  return {
    spreadsheetId: idMatch ? idMatch[1] : null,
    gid: gidMatch ? gidMatch[1] : null,
    cleanUrl,
  };
}

function buildEmbedUrl(
  spreadsheetId: string | null,
  gid: string | null,
  fallbackUrl: string,
  mode: EmbedMode
): string {
  if (!spreadsheetId) return fallbackUrl;
  const gidParam = gid ? `&gid=${gid}` : '';
  if (mode === 'preview') {
    return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/preview${gid ? `?gid=${gid}` : ''}`;
  }
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit?rm=minimal${gidParam}`;
}

export const GoogleSheetView: React.FC<GoogleSheetViewProps> = ({
  sheetUrl,
  onSaveSheetUrl,
}) => {
  const [embedMode, setEmbedMode] = useState<EmbedMode>('edit');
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
    return buildEmbedUrl(meta.spreadsheetId, meta.gid, meta.cleanUrl, embedMode);
  }, [hasValidSheet, meta.spreadsheetId, meta.gid, meta.cleanUrl, embedMode]);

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
      {/* Compact Admin Sheet Control Toolbar */}
      <div className="px-3 sm:px-4 py-2.5 border-b border-[#e2e8f0] bg-[#f8fafc] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#ecfdf5] border border-[#a7f3d0] text-[#059669] flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-[13.5px] sm:text-[15px] font-extrabold text-[#0f172a] truncate">
              Trang tính Google Sheet HT23
            </h2>
            <p className="hidden sm:block text-[11.5px] text-[#64748b] truncate">
              {hasValidSheet
                ? 'Hiển thị trực tiếp trên ứng dụng · Chỉ dành cho Admin'
                : 'Dán link Google Sheet cửa hàng để xem và thao tác trực tiếp tại đây'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {hasValidSheet && (
            <>
              {/* View Mode Switcher: Edit vs Preview */}
              <div className="inline-flex items-center rounded-xl bg-white border border-[#cbd5e1] p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setEmbedMode('edit');
                    setIsIframeLoading(true);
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
                <button
                  type="button"
                  onClick={() => {
                    setEmbedMode('preview');
                    setIsIframeLoading(true);
                  }}
                  className={`h-7 px-2.5 rounded-lg text-[11.5px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                    embedMode === 'preview'
                      ? 'bg-[#2563eb] text-white'
                      : 'text-[#475569] hover:text-[#0f172a]'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>Xem gọn</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleReload}
                title="Tải lại trang tính"
                className="h-8 px-2.5 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] text-[#334155] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isIframeLoading ? 'animate-spin text-[#059669]' : ''}`} />
                <span className="hidden sm:inline">Tải lại</span>
              </button>

              <button
                type="button"
                onClick={() => setIsFullscreen((v) => !v)}
                title={isFullscreen ? 'Thu gọn' : 'Mở toàn màn hình'}
                className="h-8 px-2.5 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] text-[#334155] text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Thu gọn</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Toàn màn hình</span>
                  </>
                )}
              </button>

              <a
                href={meta.cleanUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Mở trang tính trong tab trình duyệt riêng"
                className="h-8 px-2.5 rounded-xl border border-[#a7f3d0] bg-[#ecfdf5] hover:bg-[#d1fae5] text-[#047857] text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Tab mới</span>
              </a>
            </>
          )}

          <button
            type="button"
            onClick={() => (isEditingLink ? setIsEditingLink(false) : handleOpenLinkEditor())}
            className="h-8 px-2.5 rounded-xl border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] text-[#1d4ed8] text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>{hasValidSheet ? 'Đổi link' : 'Gắn link Sheet'}</span>
          </button>
        </div>
      </div>

      {/* Inline URL Config Form */}
      {isEditingLink && (
        <form
          onSubmit={handleSaveLink}
          className="px-3 sm:px-4 py-3 bg-[#eff6ff]/70 border-b border-[#bfdbfe] space-y-2 shrink-0"
        >
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={linkDraft}
              onChange={(e) => {
                setLinkDraft(e.target.value);
                if (linkError) setLinkError(null);
              }}
              placeholder="https://docs.google.com/spreadsheets/d/..."
              className="flex-1 h-9 rounded-xl border border-[#93c5fd] bg-white px-3 text-[13px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none"
              autoFocus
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
          <p className="text-[11.5px] text-[#475569]">
            Lưu ý: Để hiển thị mượt trên ứng dụng, file Google Sheet nên bật chia sẻ &ldquo;Bất kỳ ai có đường liên kết&rdquo; hoặc trình duyệt đã đăng nhập tài khoản Google có quyền truy cập Sheet.
          </p>
        </form>
      )}

      {/* Main Embedded Google Sheet Viewport */}
      {!hasValidSheet ? (
        <div className="p-6 sm:p-10 text-center max-w-xl mx-auto space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#ecfdf5] border border-[#a7f3d0] text-[#059669] flex items-center justify-center mx-auto">
            <FileSpreadsheet className="w-7 h-7" />
          </div>
          <div className="space-y-1.5">
            <h3 className="text-[16px] font-extrabold text-[#0f172a]">
              Chưa gắn link Google Sheet cửa hàng
            </h3>
            <p className="text-[13px] text-[#64748b] leading-relaxed">
              Dán đường link trang tính <strong>BÁO CÁO TỔNG HỢP HT23</strong> một lần duy nhất bên dưới. Trang tính sẽ hiển thị trực tiếp ngay trong ứng dụng cho Admin xem và chỉnh sửa.
            </p>
          </div>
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
              <span>Lưu &amp; hiển thị Google Sheet trên ứng dụng</span>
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
                Đang tải trang tính Google Sheet...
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
