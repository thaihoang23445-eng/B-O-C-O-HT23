import React, { useState } from 'react';
import { Download, Share, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // Hide button if already launched in standalone PWA mode
  if (isInstalled) {
    return null;
  }

  // Chromium / Android / Desktop native install prompt
  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[38px] rounded-[10px] border border-[#bfd0ec] bg-[#f1f5fb] hover:bg-[#e5edf9] px-3 py-1.5 text-[12px] md:text-[14px] font-bold text-[#243b70] transition-colors cursor-pointer whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Cài app</span>
      </button>
    );
  }

  // iOS Safari guided install sheet
  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[38px] rounded-[10px] border border-[#bfd0ec] bg-[#f1f5fb] hover:bg-[#e5edf9] px-3 py-1.5 text-[12px] md:text-[14px] font-bold text-[#243b70] transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Cài app</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[2px] sm:p-4"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl border-t sm:border border-[#e2e8f0] shadow-xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sm:hidden flex justify-center pt-2.5 pb-1">
                <div className="w-10 h-1 rounded-full bg-[#cbd5e1]" />
              </div>

              <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#e2e8f0]">
                <h3 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                  Cài đặt trên iPhone / iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Đóng"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#64748b] hover:bg-[#f1f5f9] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-3 text-[13.5px] md:text-[15.5px] text-[#334155] leading-relaxed">
                <p className="flex items-start gap-2.5">
                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#eff6ff] text-[#243b70] text-[12px] md:text-[14px] font-bold shrink-0">
                    1
                  </span>
                  <span>
                    Nhấn vào biểu tượng <strong className="inline-flex items-center gap-1 text-[#0f172a]">Chia sẻ <Share className="w-3.5 h-3.5 inline" /></strong> trên thanh công cụ Safari.
                  </span>
                </p>
                <p className="flex items-start gap-2.5">
                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#eff6ff] text-[#243b70] text-[12px] md:text-[14px] font-bold shrink-0">
                    2
                  </span>
                  <span>
                    Cuộn xuống và chọn <strong className="text-[#0f172a]">Thêm vào MH chính</strong> (Add to Home Screen).
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="mt-2 w-full min-h-[44px] rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] text-white text-[13.5px] md:text-[15.5px] font-semibold transition-colors cursor-pointer"
                >
                  Đã hiểu
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="mb-4 rounded-xl border border-[#fde68a] bg-[#fffbeb] px-4 py-2.5 text-[12.5px] md:text-[14.5px] font-medium text-[#92400e] flex items-center gap-2">
      <WifiOff className="w-4 h-4 shrink-0 text-[#d97706]" />
      <span>Đang ở chế độ ngoại tuyến — Dữ liệu hiển thị từ bộ nhớ đệm.</span>
    </div>
  );
};
