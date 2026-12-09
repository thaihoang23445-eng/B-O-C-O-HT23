import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Flashlight,
  Keyboard,
  QrCode,
  RefreshCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { ScanLogEntry } from '../types/inventory';

interface QrScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScanCode: (code: string) => ScanLogEntry | null;
  recentLogs: ScanLogEntry[];
  checkedCount: number;
  totalCount: number;
}

const SUPPORTED_FORMATS: Html5QrcodeSupportedFormats[] = [
  Html5QrcodeSupportedFormats.QR_CODE,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.CODE_93,
  Html5QrcodeSupportedFormats.ITF,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E,
  Html5QrcodeSupportedFormats.DATA_MATRIX,
];

function playBeep(kind: 'success' | 'duplicate' | 'warning') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (kind === 'success') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1046, ctx.currentTime);
      gain.gain.setValueAtTime(0.18, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
    } else if (kind === 'duplicate') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.18);
      osc.start();
      osc.stop(ctx.currentTime + 0.19);
    } else {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(320, ctx.currentTime);
      gain.gain.setValueAtTime(0.14, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.start();
      osc.stop(ctx.currentTime + 0.26);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 350);
  } catch {
    // Ignore audio context autoplay errors
  }
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  isOpen,
  onClose,
  onScanCode,
  recentLogs,
  checkedCount,
  totalCount,
}) => {
  const scannerRegionId = 'ht23-qr-scanner-region';
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const lastScannedRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });
  const onScanCodeRef = useRef(onScanCode);
  onScanCodeRef.current = onScanCode;

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [manualInput, setManualInput] = useState('');
  const [lastResult, setLastResult] = useState<ScanLogEntry | null>(null);

  const stopScanner = useCallback(async () => {
    const inst = scannerRef.current;
    scannerRef.current = null;
    setTorchOn(false);
    setTorchSupported(false);
    if (!inst) return;
    try {
      if (inst.isScanning) {
        await inst.stop();
      }
    } catch {
      // Ignore stop errors
    }
    try {
      inst.clear();
    } catch {
      // Ignore clear errors
    }
  }, []);

  const handleDecoded = useCallback((rawText: string) => {
    const code = rawText.trim().toUpperCase();
    if (!code) return;
    const now = Date.now();
    // Debounce identical rapid frames (1.8 seconds cooldown for the same tag)
    if (
      lastScannedRef.current.code === code &&
      now - lastScannedRef.current.time < 1800
    ) {
      return;
    }
    lastScannedRef.current = { code, time: now };

    const entry = onScanCodeRef.current(code);
    if (!entry) return;
    setLastResult(entry);

    if (soundEnabledRef.current) {
      if (entry.result === 'checked' || entry.result === 'incremented') playBeep('success');
      else if (entry.result === 'overage') playBeep('duplicate');
      else playBeep('warning');
    }

    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(
          entry.result === 'surplus' || entry.result === 'overage' ? [80, 60, 80] : 55
        );
      }
    } catch {
      // Ignore vibrate errors
    }
  }, []);

  const startScanner = useCallback(
    async (mode: 'environment' | 'user') => {
      await stopScanner();
      setCameraError(null);
      setIsStarting(true);

      // Wait a tick for DOM container to be ready
      await new Promise((r) => window.setTimeout(r, 80));
      const el = document.getElementById(scannerRegionId);
      if (!el) {
        setIsStarting(false);
        return;
      }

      try {
        const html5Qr = new Html5Qrcode(scannerRegionId, {
          formatsToSupport: SUPPORTED_FORMATS,
          verbose: false,
        });
        scannerRef.current = html5Qr;

        await html5Qr.start(
          { facingMode: mode },
          {
            fps: 12,
            qrbox: (viewfinderWidth, viewfinderHeight) => {
              const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
              const size = Math.max(180, Math.min(280, Math.round(minEdge * 0.72)));
              return { width: size, height: Math.round(size * 0.72) };
            },
            aspectRatio: 1.333,
          },
          (decodedText) => {
            handleDecoded(decodedText);
          },
          () => {
            // Frame had no QR/barcode; ignore silently
          }
        );

        // Check torch/flashlight capability
        try {
          const caps = html5Qr.getRunningTrackCameraCapabilities();
          const torchFeature = caps?.torchFeature?.();
          if (torchFeature && torchFeature.isSupported()) {
            setTorchSupported(true);
          }
        } catch {
          setTorchSupported(false);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
          setCameraError(
            'Trình duyệt chưa được cấp quyền Camera. Hãy bấm "Cho phép" quyền Camera trong cài đặt trình duyệt rồi thử lại.'
          );
        } else if (msg.toLowerCase().includes('notfound') || msg.toLowerCase().includes('no camera')) {
          setCameraError(
            'Thiết bị này không tìm thấy camera. Bạn có thể nhập mã Barcode trực tiếp ở ô bên dưới.'
          );
        } else {
          setCameraError(
            'Không thể mở camera (yêu cầu HTTPS trên điện thoại). Bạn vẫn có thể nhập hoặc dùng máy quét cầm tay ở ô bên dưới.'
          );
        }
      } finally {
        setIsStarting(false);
      }
    },
    [handleDecoded, stopScanner]
  );

  useEffect(() => {
    if (!isOpen) {
      void stopScanner();
      return;
    }
    setLastResult(null);
    void startScanner(facingMode);
    return () => {
      void stopScanner();
    };
  }, [isOpen, facingMode, startScanner, stopScanner]);

  const handleToggleTorch = async () => {
    const inst = scannerRef.current;
    if (!inst || !torchSupported) return;
    try {
      const caps = inst.getRunningTrackCameraCapabilities();
      const torchFeature = caps.torchFeature();
      const next = !torchOn;
      await torchFeature.apply(next);
      setTorchOn(next);
    } catch {
      // ignore unsupported torch errors
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualInput.trim();
    if (!cleaned) return;
    // Allow immediate manual re-check even if same code
    lastScannedRef.current = { code: '', time: 0 };
    handleDecoded(cleaned);
    setManualInput('');
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/75 backdrop-blur-xs sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[94vh] flex flex-col bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-[#e2e8f0] overflow-hidden pb-[env(safe-area-inset-bottom)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <div className="px-4 py-3 border-b border-[#e2e8f0] bg-[#0f172a] text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-[#0e7490] text-white shrink-0">
              <QrCode className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-[14.5px] font-extrabold leading-tight truncate">
                Quét mã QR / Barcode kiểm hàng
              </h3>
              <p className="text-[11px] text-slate-300 tabular-nums">
                Đã kiểm: <strong className="text-emerald-300">{checkedCount.toLocaleString('vi-VN')}</strong> /{' '}
                {totalCount.toLocaleString('vi-VN')} món
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              title={soundEnabled ? 'Tắt âm thanh quét' : 'Bật âm thanh quét'}
              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 inline-flex items-center justify-center text-white cursor-pointer"
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            {torchSupported && (
              <button
                type="button"
                onClick={() => void handleToggleTorch()}
                title="Bật/tắt đèn flash"
                className={`w-8 h-8 rounded-lg inline-flex items-center justify-center cursor-pointer ${
                  torchOn ? 'bg-amber-400 text-slate-900' : 'bg-white/10 hover:bg-white/20 text-white'
                }`}
              >
                <Flashlight className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))
              }
              title="Đổi camera trước/sau"
              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 inline-flex items-center justify-center text-white cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng máy quét"
              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 inline-flex items-center justify-center text-white cursor-pointer"
            >
              <X className="w-4.5 h-4.5" />
            </button>
          </div>
        </div>

        {/* Camera Viewport */}
        <div className="relative bg-slate-950 w-full min-h-[250px] sm:min-h-[290px] flex items-center justify-center overflow-hidden shrink-0">
          <div id={scannerRegionId} className="w-full" />

          {isStarting && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/85 text-white">
              <Camera className="w-7 h-7 animate-pulse text-cyan-400" />
              <span className="text-[13px] font-semibold">Đang mở camera...</span>
            </div>
          )}

          {cameraError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 p-5 text-center bg-slate-950/92 text-white">
              <AlertTriangle className="w-8 h-8 text-amber-400" />
              <p className="text-[13px] leading-relaxed text-slate-200 max-w-sm">
                {cameraError}
              </p>
              <button
                type="button"
                onClick={() => void startScanner(facingMode)}
                className="mt-1 px-4 py-2 rounded-xl bg-[#0e7490] hover:bg-[#0c637b] text-[12.5px] font-bold text-white cursor-pointer"
              >
                Thử mở lại camera
              </button>
            </div>
          )}
        </div>

        {/* Live Scan Feedback Banner */}
        <div className="px-4 py-3 border-b border-[#e2e8f0] bg-[#f8fafc] shrink-0">
          {lastResult ? (
            <div
              className={`rounded-xl border px-3 py-2 flex items-start gap-2.5 ${
                lastResult.result === 'checked' || lastResult.result === 'incremented'
                  ? 'bg-[#ecfdf5] border-[#6ee7b7] text-[#065f46]'
                  : lastResult.result === 'overage'
                  ? 'bg-[#fffbeb] border-[#fcd34d] text-[#92400e]'
                  : 'bg-[#fff1f2] border-[#fda4af] text-[#9f1239]'
              }`}
            >
              {lastResult.result === 'checked' || lastResult.result === 'incremented' ? (
                <CheckCircle2 className="w-5 h-5 text-[#059669] shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-code text-[13.5px] font-extrabold truncate">
                    {lastResult.code}
                  </span>
                  <span className="text-[11px] font-bold uppercase whitespace-nowrap tabular-nums">
                    {lastResult.result === 'checked'
                      ? `Khớp đủ (${lastResult.slKiem}/${lastResult.soLuong})`
                      : lastResult.result === 'incremented'
                      ? `Đã scan ${lastResult.slKiem}/${lastResult.soLuong}`
                      : lastResult.result === 'overage'
                      ? `Lệch thừa (+${lastResult.slKiem - lastResult.soLuong})`
                      : `Ngoài file Excel (SL: ${lastResult.slKiem})`}
                  </span>
                </div>
                <p className="text-[12px] truncate mt-0.5 opacity-90">
                  {lastResult.maHang ? `${lastResult.maHang} · ` : ''}
                  {lastResult.itemName || 'Mã không có trong file Excel tồn kho'}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-[12.5px] text-[#64748b] text-center">
              Đưa mã QR hoặc mã vạch trên tem sản phẩm vào khung camera để quét liên tục.
            </p>
          )}
        </div>

        {/* Quick Manual Barcode Fallback + Recent Scans */}
        <div className="p-4 space-y-3 overflow-y-auto flex-1">
          <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Keyboard className="w-4 h-4 text-[#94a3b8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder="Nhập tay mã Barcode (vd: KL2602940)..."
                className="w-full h-[40px] rounded-xl border border-[#cbd5e1] bg-white pl-9 pr-3 text-[13.5px] font-mono-code uppercase text-[#0f172a] placeholder:font-sans placeholder:normal-case placeholder:text-[#94a3b8] focus:border-[#0e7490] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="h-[40px] px-4 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] text-white text-[13px] font-bold cursor-pointer shrink-0"
            >
              Scan
            </button>
          </form>

          {recentLogs.length > 0 && (
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.04em] text-[#64748b] mb-1.5">
                Vừa quét gần nhất ({recentLogs.length})
              </p>
              <div className="space-y-1 max-h-[120px] overflow-y-auto">
                {recentLogs.slice(0, 6).map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[#f8fafc] border border-[#e2e8f0] px-2.5 py-1.5 text-[12px]"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          log.result === 'checked' || log.result === 'incremented'
                            ? 'bg-[#10b981]'
                            : log.result === 'overage'
                            ? 'bg-[#f59e0b]'
                            : 'bg-[#e11d48]'
                        }`}
                      />
                      <span className="font-mono-code font-bold text-[#0f172a] shrink-0">
                        {log.code}
                      </span>
                      <span className="text-[#64748b] truncate">
                        {log.maHang || log.itemName || 'Ngoài file Excel'}
                      </span>
                    </div>
                    <span className="text-[11px] font-bold text-[#334155] tabular-nums shrink-0">
                      {log.result === 'surplus'
                        ? `+${log.slKiem}`
                        : `${log.slKiem}/${log.soLuong}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
