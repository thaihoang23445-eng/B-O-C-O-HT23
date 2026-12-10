import React from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  X,
} from 'lucide-react';
import type {
  DriveFolderPdfInspection,
  DrivePdfUploadResult,
} from '../services/drivePdfApi';

export type DrivePdfModalStep =
  | 'needs_auth'
  | 'inspecting'
  | 'confirm'
  | 'processing'
  | 'done'
  | 'error';

export interface DrivePdfModalState {
  cellKey: string;
  rowStt: string;
  rowLabel: string;
  cellLabel: string;
  folderUrl: string;
  folderId: string;
  step: DrivePdfModalStep;
  statusText: string;
  errorMessage: string | null;
  inspection: DriveFolderPdfInspection | null;
  result: DrivePdfUploadResult | null;
  copiedAutomatically: boolean;
}

interface DrivePdfCopyModalProps {
  state: DrivePdfModalState | null;
  isSigningIn: boolean;
  onClose: () => void;
  onSignInGoogle: () => void;
  onConfirmMerge: () => void;
  onCopyLink: (url: string, label?: string) => void;
  onRetryInspect: () => void;
}

export const DrivePdfCopyModal: React.FC<DrivePdfCopyModalProps> = ({
  state,
  isSigningIn,
  onClose,
  onSignInGoogle,
  onConfirmMerge,
  onCopyLink,
  onRetryInspect,
}) => {
  if (!state) return null;

  const isBusy = state.step === 'inspecting' || state.step === 'processing' || isSigningIn;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-[#0f172a]/50 backdrop-blur-[2px] p-3 sm:p-4"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        className="w-full max-w-[480px] rounded-2xl bg-white border border-[#e2e8f0] shadow-[0_24px_60px_rgba(15,23,42,0.22)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#eef2f6] flex items-center justify-between gap-3 bg-[#f8fafc]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#eef3fc] text-[#243b70] flex items-center justify-center shrink-0">
              <FileText className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[14px] sm:text-[15px] font-bold text-[#0f172a] truncate">
                Gộp ảnh Google Drive thành PDF
              </h3>
              <p className="text-[11.5px] text-[#64748b] truncate">
                Dòng {state.rowStt} · {state.cellLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="w-8 h-8 rounded-lg hover:bg-[#e2e8f0]/60 disabled:opacity-40 text-[#64748b] flex items-center justify-center transition-colors cursor-pointer"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-4">
          {/* Step 1: Needs Google Drive Sign-In */}
          {state.step === 'needs_auth' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-[#dbeafe] bg-[#eff6ff] p-3.5 text-[12.5px] text-[#1e3a8a] leading-relaxed">
                Để tự động vào thư mục <strong>{state.cellLabel}</strong> trên Google Drive, gom toàn bộ hình ảnh thành 1 file PDF và lưu trực tiếp vào thư mục đó, vui lòng đăng nhập tài khoản Google có quyền chỉnh sửa thư mục Drive này.
              </div>

              {state.errorMessage && (
                <div className="rounded-xl border border-[#fecdd3] bg-[#fff1f2] px-3.5 py-2.5 text-[12px] text-[#be123c] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{state.errorMessage}</span>
                </div>
              )}

              <div className="flex flex-col items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={onSignInGoogle}
                  className="w-full h-[44px] rounded-xl border border-[#dadce0] bg-white hover:bg-[#f8fafc] active:bg-[#f1f5f9] disabled:opacity-60 px-4 inline-flex items-center justify-center gap-3 text-[14px] font-semibold text-[#1f1f1f] shadow-[0_1px_2px_rgba(15,23,42,0.06)] transition-colors cursor-pointer"
                >
                  {isSigningIn ? (
                    <Loader2 className="w-4.5 h-4.5 animate-spin text-[#4285F4]" />
                  ) : (
                    <svg
                      version="1.1"
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 48 48"
                      className="w-5 h-5 shrink-0"
                    >
                      <path
                        fill="#EA4335"
                        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                      />
                      <path
                        fill="#4285F4"
                        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                      />
                      <path
                        fill="#34A853"
                        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                      />
                      <path fill="none" d="M0 0h48v48H0z" />
                    </svg>
                  )}
                  <span>{isSigningIn ? 'Đang kết nối Google Drive...' : 'Sign in with Google'}</span>
                </button>
                <button
                  type="button"
                  disabled={isSigningIn}
                  onClick={onClose}
                  className="text-[12.5px] font-semibold text-[#64748b] hover:text-[#334155] py-1 cursor-pointer"
                >
                  Hủy bỏ
                </button>
              </div>
            </div>
          )}

          {/* Step 2: Inspecting Drive folder */}
          {state.step === 'inspecting' && (
            <div className="py-6 flex flex-col items-center justify-center text-center gap-3">
              <Loader2 className="w-8 h-8 animate-spin text-[#243b70]" />
              <div>
                <p className="text-[13.5px] font-bold text-[#0f172a]">
                  {state.statusText || 'Đang quét hình ảnh trong thư mục Google Drive...'}
                </p>
                <p className="text-[12px] text-[#64748b] mt-1">
                  Hệ thống đang kiểm tra danh sách hình ảnh và file PDF trong thư mục này.
                </p>
              </div>
            </div>
          )}

          {/* Step 3: Explicit User Confirmation before creating/updating PDF in Drive */}
          {state.step === 'confirm' && state.inspection && (
            <div className="space-y-3.5">
              <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-3.5 space-y-2.5 text-[12.5px]">
                <div className="flex items-start gap-2.5">
                  <FolderOpen className="w-4 h-4 text-[#243b70] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <span className="text-[#64748b]">Thư mục Drive: </span>
                    <strong className="text-[#0f172a] break-words">
                      {state.inspection.folderName}
                    </strong>
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <ImageIcon className="w-4 h-4 text-[#2563eb] shrink-0 mt-0.5" />
                  <div>
                    <span className="text-[#64748b]">Số hình ảnh tìm thấy: </span>
                    <strong className="text-[#0f172a] tabular-nums">
                      {state.inspection.images.length} hình ảnh
                    </strong>
                    {state.inspection.fromSubfolders && (
                      <span className="text-[11.5px] text-[#64748b]"> (từ các thư mục con)</span>
                    )}
                  </div>
                </div>

                <div className="flex items-start gap-2.5">
                  <FileText className="w-4 h-4 text-[#7c3aed] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <span className="text-[#64748b]">
                      {state.inspection.existingPdf ? 'File PDF sẽ được cập nhật: ' : 'File PDF sẽ được tạo mới: '}
                    </span>
                    <strong className="text-[#0f172a] break-all">
                      {state.inspection.targetPdfName}
                    </strong>
                  </div>
                </div>
              </div>

              {state.inspection.images.length === 0 ? (
                <div className="rounded-xl border border-[#fde68a] bg-[#fffbeb] p-3 text-[12.5px] text-[#92400e]">
                  Thư mục Google Drive này hiện chưa có hình ảnh nào để gộp thành PDF.
                </div>
              ) : (
                <div className="rounded-xl border border-[#fde68a] bg-[#fffbeb] p-3 text-[12px] text-[#92400e] leading-relaxed">
                  {state.inspection.existingPdf ? (
                    <>
                      Thư mục này đã có sẵn file <strong>{state.inspection.existingPdf.name}</strong>. Bấm <strong>Xác nhận gộp &amp; cập nhật</strong> để gom lại toàn bộ {state.inspection.images.length} hình ảnh mới nhất, ghi đè file PDF đó trong thư mục Drive và sao chép link PDF.
                    </>
                  ) : (
                    <>
                      Xác nhận gom <strong>{state.inspection.images.length} hình ảnh</strong> thành 1 file PDF, lưu trực tiếp file <strong>{state.inspection.targetPdfName}</strong> vào thư mục Google Drive này và sao chép link file PDF?
                    </>
                  )}
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-[40px] rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f8fafc] px-4 text-[13px] font-semibold text-[#475569] transition-colors cursor-pointer"
                >
                  Hủy
                </button>

                {state.inspection.existingPdf && (
                  <button
                    type="button"
                    onClick={() => onCopyLink(state.inspection!.existingPdf!.webViewLink, state.inspection!.existingPdf!.name)}
                    className="h-[40px] rounded-xl border border-[#c7d7f4] bg-[#eef3fc] hover:bg-[#e1eaf9] px-3.5 text-[12.5px] font-bold text-[#243b70] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Chép link PDF cũ</span>
                  </button>
                )}

                {state.inspection.images.length > 0 && (
                  <button
                    type="button"
                    onClick={onConfirmMerge}
                    className="h-[40px] rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] px-4 text-[13px] font-bold text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <FileText className="w-4 h-4" />
                    <span>
                      {state.inspection.existingPdf
                        ? 'Xác nhận gộp & cập nhật PDF'
                        : 'Xác nhận tạo PDF & chép link'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Step 4: Processing / Uploading */}
          {state.step === 'processing' && (
            <div className="py-6 flex flex-col items-center justify-center text-center gap-3">
              <Loader2 className="w-8 h-8 animate-spin text-[#243b70]" />
              <div>
                <p className="text-[13.5px] font-bold text-[#0f172a]">
                  {state.statusText || 'Đang tạo file PDF và lưu lên Google Drive...'}
                </p>
                <p className="text-[12px] text-[#64748b] mt-1">
                  Vui lòng giữ cửa sổ này mở cho đến khi hoàn tất.
                </p>
              </div>
            </div>
          )}

          {/* Step 5: Completed */}
          {state.step === 'done' && state.result && (
            <div className="space-y-3.5">
              <div className="rounded-xl border border-[#bbf7d0] bg-[#f0fdf4] p-3.5 flex items-start gap-2.5">
                <div className="w-6 h-6 rounded-full bg-[#16a34a] text-white flex items-center justify-center shrink-0 mt-0.5">
                  <Check className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0 text-[12.5px] text-[#14532d]">
                  <p className="font-bold">
                    {state.copiedAutomatically
                      ? 'Đã tạo file PDF trong Drive & sao chép link PDF!'
                      : 'Đã tạo file PDF trong Google Drive!'}
                  </p>
                  <p className="mt-0.5 text-[12px] text-[#166534]">
                    Gộp thành công <strong>{state.result.imageCount} hình ảnh</strong> vào file{' '}
                    <strong className="break-all">{state.result.fileName}</strong>
                    {state.result.skippedCount > 0
                      ? ` (bỏ qua ${state.result.skippedCount} ảnh lỗi định dạng)`
                      : ''}
                    .
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-3">
                <p className="text-[11px] font-bold uppercase tracking-[0.04em] text-[#64748b] mb-1">
                  Link file PDF trong Google Drive
                </p>
                <p className="text-[12px] font-mono text-[#243b70] break-all select-all">
                  {state.result.webViewLink}
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2">
                <a
                  href={state.result.webViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-[40px] rounded-xl border border-[#d6e2f5] bg-[#eef3fc] hover:bg-[#e1eaf9] px-3.5 text-[12.5px] font-bold text-[#243b70] inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <span>Mở file PDF</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => onCopyLink(state.result!.webViewLink, state.result!.fileName)}
                  className="h-[40px] rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] px-4 text-[13px] font-bold text-white inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Copy className="w-4 h-4" />
                  <span>Sao chép link PDF</span>
                </button>
              </div>
            </div>
          )}

          {/* Step 6: Error */}
          {state.step === 'error' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-[#fecdd3] bg-[#fff1f2] p-3.5 text-[12.5px] text-[#be123c] flex items-start gap-2.5">
                <AlertTriangle className="w-4.5 h-4.5 shrink-0 mt-0.5" />
                <span>{state.errorMessage || 'Có lỗi xảy ra khi xử lý thư mục Google Drive.'}</span>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-[38px] rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f8fafc] px-4 text-[12.5px] font-semibold text-[#475569] cursor-pointer"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  onClick={onRetryInspect}
                  className="h-[38px] rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] px-4 text-[12.5px] font-bold text-white cursor-pointer"
                >
                  Thử lại
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
