import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  prepareZXingModule,
  readBarcodes,
  type ReaderOptions,
} from 'zxing-wasm/reader';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Flashlight,
  ImagePlus,
  Keyboard,
  Link2,
  Loader2,
  QrCode,
  RefreshCw,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from 'lucide-react';
import type { ScanLogEntry } from '../types/inventory';
import { extractScannedBarcode } from '../services/inventoryApi';

interface QrScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScanCode: (code: string) => ScanLogEntry | null;
  recentLogs: ScanLogEntry[];
  checkedCount: number;
  totalCount: number;
}

interface NativeBarcodeDetector {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

type NativeBarcodeDetectorCtor = new (options?: {
  formats?: string[];
}) => NativeBarcodeDetector;

const NATIVE_FORMATS = [
  'qr_code',
  'code_128',
  'code_39',
  'ean_13',
  'ean_8',
  'code_93',
  'itf',
  'upc_a',
  'upc_e',
  'data_matrix',
];

const HTML5_FORMATS: Html5QrcodeSupportedFormats[] = [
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

const ZXING_FORMATS: NonNullable<ReaderOptions['formats']> = [
  'QRCode',
  'MicroQRCode',
  'RMQRCode',
  'Code128',
  'Code39',
  'Code93',
  'EAN-13',
  'EAN-8',
  'DataMatrix',
  'UPC-A',
  'UPC-E',
  'ITF',
];

const ZXING_LIVE_OPTIONS: ReaderOptions = {
  formats: ZXING_FORMATS,
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  maxNumberOfSymbols: 1,
};

const ZXING_PHOTO_OPTIONS: ReaderOptions = {
  formats: ZXING_FORMATS,
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  maxNumberOfSymbols: 5,
};

let zxingInitPromise: Promise<boolean> | null = null;

/**
 * Loads the bundled zxing-cpp WebAssembly reader from local /wasm/zxing_reader.wasm.
 * Required to decode QR Code Model 1 (used on Huy Thanh thermal jewelry tags),
 * Model 2, MicroQR, DataMatrix, and 1D barcodes both online and offline.
 */
function ensureZXingReady(): Promise<boolean> {
  if (!zxingInitPromise) {
    zxingInitPromise = Promise.resolve(
      prepareZXingModule({
        overrides: {
          locateFile: (path: string, prefix: string) => {
            if (path.endsWith('.wasm')) {
              return '/wasm/zxing_reader.wasm';
            }
            return prefix + path;
          },
        },
        fireImmediately: true,
      })
    )
      .then(() => true)
      .catch((err) => {
        console.warn('ZXing WASM init failed, will retry:', err);
        zxingInitPromise = null;
        return false;
      });
  }
  return zxingInitPromise;
}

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
      // Unmistakable two-tone warning buzz for duplicate barcode
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(520, ctx.currentTime);
      osc.frequency.setValueAtTime(310, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.setValueAtTime(0.02, ctx.currentTime + 0.1);
      gain.gain.setValueAtTime(0.22, ctx.currentTime + 0.12);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
      osc.start();
      osc.stop(ctx.currentTime + 0.31);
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
    }, 420);
  } catch {
    // Ignore audio context autoplay errors
  }
}

/**
 * Enhances contrast & stretches luminance on glossy jewelry tags so small Version-1 QR codes
 * with narrow quiet zones decode reliably under uneven showcase lighting.
 */
function buildHighContrastImageData(source: ImageData): ImageData {
  const src = source.data;
  const out = new Uint8ClampedArray(src.length);
  let minL = 255;
  let maxL = 0;

  // Sample luminance bounds quickly
  for (let i = 0; i < src.length; i += 16) {
    const lum = (src[i] * 77 + src[i + 1] * 150 + src[i + 2] * 29) >> 8;
    if (lum < minL) minL = lum;
    if (lum > maxL) maxL = lum;
  }

  const range = Math.max(24, maxL - minL);
  const mid = minL + range * 0.5;

  for (let i = 0; i < src.length; i += 4) {
    const lum = (src[i] * 77 + src[i + 1] * 150 + src[i + 2] * 29) >> 8;
    // Strong S-curve contrast around local midpoint
    const norm = (lum - mid) / (range * 0.38);
    const val = norm <= -1 ? 0 : norm >= 1 ? 255 : Math.round((norm + 1) * 127.5);
    out[i] = val;
    out[i + 1] = val;
    out[i + 2] = val;
    out[i + 3] = 255;
  }

  return new ImageData(out, source.width, source.height);
}

/**
 * Decodes ImageData with zxing-wasm (supports QR Code Model 1 + Model 2 + MicroQR + 1D barcodes).
 */
async function tryDecodeImageDataWithZXing(
  imgData: ImageData,
  includeHighContrast: boolean
): Promise<string | null> {
  try {
    const ready = await ensureZXingReady();
    if (!ready) return null;

    const results = await readBarcodes(imgData, ZXING_LIVE_OPTIONS);
    const valid = results.find((r) => r.isValid && r.text?.trim()) || results.find((r) => r.text?.trim());
    if (valid?.text?.trim()) {
      return valid.text.trim();
    }

    if (includeHighContrast) {
      const boosted = buildHighContrastImageData(imgData);
      const boostedResults = await readBarcodes(boosted, ZXING_LIVE_OPTIONS);
      const boostedValid =
        boostedResults.find((r) => r.isValid && r.text?.trim()) ||
        boostedResults.find((r) => r.text?.trim());
      if (boostedValid?.text?.trim()) {
        return boostedValid.text.trim();
      }
    }
  } catch {
    // Ignore transient WASM decode errors and fall through to secondary decoders
  }
  return null;
}

/**
 * Runs multi-pass jsQR decoding (normal + high-contrast) as a lightweight secondary fallback.
 */
function tryDecodeImageDataWithJsQR(
  imgData: ImageData,
  includeHighContrast: boolean
): string | null {
  const { width, height } = imgData;
  if (width < 24 || height < 24) return null;

  const direct = jsQR(imgData.data, width, height, {
    inversionAttempts: 'attemptBoth',
  });
  if (direct?.data?.trim()) {
    return direct.data.trim();
  }

  if (includeHighContrast) {
    const boosted = buildHighContrastImageData(imgData);
    const enhanced = jsQR(boosted.data, width, height, {
      inversionAttempts: 'attemptBoth',
    });
    if (enhanced?.data?.trim()) {
      return enhanced.data.trim();
    }
  }

  return null;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  isOpen,
  onClose,
  onScanCode,
  recentLogs,
  checkedCount,
  totalCount,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const workCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cropCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const nativeDetectorRef = useRef<NativeBarcodeDetector | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const hiddenFileRegionId = 'ht23-qr-file-fallback-region';

  const scanTimerRef = useRef<number | null>(null);
  const isDecodingFrameRef = useRef(false);
  const frameCounterRef = useRef(0);
  const lastScannedRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });
  const onScanCodeRef = useRef(onScanCode);
  onScanCodeRef.current = onScanCode;

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isScanningPhoto, setIsScanningPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number } | null>(null);
  const [digitalZoom, setDigitalZoom] = useState<number>(1);
  const [focusPulse, setFocusPulse] = useState(false);
  const [duplicatePulse, setDuplicatePulse] = useState(false);

  const [manualInput, setManualInput] = useState('');
  const [lastResult, setLastResult] = useState<{
    entry: ScanLogEntry;
    fromUrl: boolean;
    rawText: string;
  } | null>(null);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    isDecodingFrameRef.current = false;

    const stream = streamRef.current;
    streamRef.current = null;
    trackRef.current = null;

    if (stream) {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
    }

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
    setZoomRange(null);
    setZoomLevel(1);
    setDigitalZoom(1);
  }, []);

  const handleDecoded = useCallback((rawText: string) => {
    const extracted = extractScannedBarcode(rawText);
    if (!extracted.code) return;

    const now = Date.now();
    // Debounce identical rapid frames (1.8 seconds cooldown for the same tag)
    if (
      lastScannedRef.current.code === extracted.code &&
      now - lastScannedRef.current.time < 1800
    ) {
      return;
    }
    lastScannedRef.current = { code: extracted.code, time: now };

    const entry = onScanCodeRef.current(extracted.rawText);
    if (!entry) return;

    setPhotoError(null);
    setLastResult({
      entry,
      fromUrl: extracted.fromUrl,
      rawText: extracted.rawText,
    });

    if (entry.result === 'duplicate') {
      setDuplicatePulse(true);
      window.setTimeout(() => setDuplicatePulse(false), 900);
    }

    if (soundEnabledRef.current) {
      if (entry.result === 'checked' || entry.result === 'incremented') playBeep('success');
      else if (entry.result === 'duplicate' || entry.result === 'overage') playBeep('duplicate');
      else playBeep('warning');
    }

    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(
          entry.result === 'duplicate'
            ? [130, 70, 130]
            : entry.result === 'surplus' || entry.result === 'overage'
            ? [80, 60, 80]
            : 55
        );
      }
    } catch {
      // Ignore vibrate errors
    }
  }, []);

  const applyHardwareZoom = useCallback(async (targetZoom: number) => {
    const track = trackRef.current;
    if (track && zoomRange) {
      const clamped = Math.max(zoomRange.min, Math.min(zoomRange.max, targetZoom));
      try {
        await track.applyConstraints({
          advanced: [{ zoom: clamped } as MediaTrackConstraintSet],
        });
        setZoomLevel(clamped);
        setDigitalZoom(1);
        return;
      } catch {
        // Fallback to digital zoom if hardware constraint fails
      }
    }
    setZoomLevel(targetZoom);
    setDigitalZoom(targetZoom);
  }, [zoomRange]);

  const handleTapFocus = useCallback(async () => {
    setFocusPulse(true);
    window.setTimeout(() => setFocusPulse(false), 650);
    const track = trackRef.current;
    if (!track) return;
    try {
      await track.applyConstraints({
        advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
      });
    } catch {
      // Ignore focus mode errors on unsupported cameras
    }
  }, []);

  const decodeLiveFrame = useCallback(async () => {
    if (isDecodingFrameRef.current) return;
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return;
    }

    isDecodingFrameRef.current = true;
    frameCounterRef.current += 1;
    const tick = frameCounterRef.current;

    try {
      if (!workCanvasRef.current) {
        workCanvasRef.current = document.createElement('canvas');
      }
      if (!cropCanvasRef.current) {
        cropCanvasRef.current = document.createElement('canvas');
      }

      const vw = video.videoWidth;
      const vh = video.videoHeight;

      // 1. Center Macro Crop (ideal for tiny 8mm jewelry QR tags — preserves native full-HD pixels!)
      const minEdge = Math.min(vw, vh);
      const cropFraction = tick % 3 === 0 ? 0.38 : 0.56;
      const cropSize = Math.max(160, Math.round(minEdge * cropFraction));
      const sx = Math.max(0, Math.round((vw - cropSize) / 2));
      const sy = Math.max(0, Math.round((vh - cropSize) / 2));

      const cropCanvas = cropCanvasRef.current;
      // Add subtle white quiet-zone padding around crop so tight jewelry tags decode reliably
      const targetCropDim = Math.min(640, cropSize);
      const pad = 20;
      cropCanvas.width = targetCropDim + pad * 2;
      cropCanvas.height = targetCropDim + pad * 2;
      const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });

      if (cropCtx) {
        cropCtx.fillStyle = '#ffffff';
        cropCtx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
        cropCtx.drawImage(
          video,
          sx,
          sy,
          cropSize,
          cropSize,
          pad,
          pad,
          targetCropDim,
          targetCropDim
        );

        const cropImgData = cropCtx.getImageData(0, 0, cropCanvas.width, cropCanvas.height);

        // Tier 1A: ZXing-WASM on zoomed center crop (supports QR Code Model 1 jewelry tags, Model 2, MicroQR, 1D barcodes)
        const zxingCropHit = await tryDecodeImageDataWithZXing(cropImgData, tick % 2 === 0);
        if (zxingCropHit) {
          handleDecoded(zxingCropHit);
          return;
        }

        // Tier 1B: Native hardware BarcodeDetector on zoomed center crop
        if (nativeDetectorRef.current) {
          try {
            const barcodes = await nativeDetectorRef.current.detect(cropCanvas);
            const first = barcodes.find((b) => b.rawValue && b.rawValue.trim());
            if (first?.rawValue) {
              handleDecoded(first.rawValue);
              return;
            }
          } catch {
            // ignore detector transient error
          }
        }

        // Tier 1C: jsQR fallback on zoomed center crop
        const qrCropHit = tryDecodeImageDataWithJsQR(cropImgData, tick % 2 === 0);
        if (qrCropHit) {
          handleDecoded(qrCropHit);
          return;
        }
      }

      // 2. Full Frame pass (every 2nd tick) for wide 1D barcodes & off-center QR codes
      if (tick % 2 === 0) {
        const scale = Math.min(1, 960 / Math.max(vw, vh));
        const fw = Math.max(320, Math.round(vw * scale));
        const fh = Math.max(240, Math.round(vh * scale));

        const workCanvas = workCanvasRef.current;
        workCanvas.width = fw;
        workCanvas.height = fh;
        const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });

        if (workCtx) {
          workCtx.drawImage(video, 0, 0, fw, fh);
          const fullImgData = workCtx.getImageData(0, 0, fw, fh);

          const zxingFullHit = await tryDecodeImageDataWithZXing(fullImgData, tick % 4 === 0);
          if (zxingFullHit) {
            handleDecoded(zxingFullHit);
            return;
          }

          if (nativeDetectorRef.current) {
            try {
              const fullBarcodes = await nativeDetectorRef.current.detect(workCanvas);
              const first = fullBarcodes.find((b) => b.rawValue && b.rawValue.trim());
              if (first?.rawValue) {
                handleDecoded(first.rawValue);
                return;
              }
            } catch {
              // ignore
            }
          }

          const qrFullHit = tryDecodeImageDataWithJsQR(fullImgData, tick % 4 === 0);
          if (qrFullHit) {
            handleDecoded(qrFullHit);
            return;
          }
        }
      }
    } finally {
      isDecodingFrameRef.current = false;
    }
  }, [handleDecoded]);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      stopCamera();
      setCameraError(null);
      setPhotoError(null);
      setIsStarting(true);

      // Initialize native BarcodeDetector once if supported (Android Chrome / Edge / Safari 17+)
      if (!nativeDetectorRef.current && typeof window !== 'undefined') {
        const DetectorCtor = (
          window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }
        ).BarcodeDetector;
        if (DetectorCtor) {
          try {
            nativeDetectorRef.current = new DetectorCtor({ formats: NATIVE_FORMATS });
          } catch {
            try {
              nativeDetectorRef.current = new DetectorCtor();
            } catch {
              nativeDetectorRef.current = null;
            }
          }
        }
      }

      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error('NO_CAMERA_API');
        }

        // Request Full HD so small 8mm jewelry QR tags stay crystal-sharp
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              facingMode: { ideal: mode },
              width: { ideal: 1920, min: 1280 },
              height: { ideal: 1080, min: 720 },
            },
          });
        } catch {
          // Graceful fallback for lower-resolution cameras
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { facingMode: mode },
          });
        }

        streamRef.current = stream;
        const track = stream.getVideoTracks()[0] || null;
        trackRef.current = track;

        if (track && typeof track.getCapabilities === 'function') {
          try {
            const caps = track.getCapabilities() as MediaTrackCapabilities & {
              torch?: boolean;
              zoom?: { min?: number; max?: number; step?: number };
              focusMode?: string[];
            };

            if (caps.torch) {
              setTorchSupported(true);
            }

            const adv: Record<string, unknown> = {};
            if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
              adv.focusMode = 'continuous';
            }

            if (caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number' && caps.zoom.max > caps.zoom.min) {
              const minZ = caps.zoom.min;
              const maxZ = Math.min(caps.zoom.max, 5);
              setZoomRange({ min: minZ, max: maxZ });
              // Automatically start at 1.8x macro-friendly zoom on rear camera if supported
              const initialZ = mode === 'environment' && maxZ >= 1.8 ? Math.min(2, maxZ) : minZ;
              adv.zoom = initialZ;
              setZoomLevel(initialZ);
            } else {
              setZoomRange(null);
              setZoomLevel(1);
            }

            if (Object.keys(adv).length > 0) {
              await track.applyConstraints({
                advanced: [adv as MediaTrackConstraintSet],
              });
            }
          } catch {
            // Non-critical camera capability errors
          }
        }

        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          video.setAttribute('playsinline', 'true');
          await video.play();
        }

        frameCounterRef.current = 0;
        scanTimerRef.current = window.setInterval(() => {
          void decodeLiveFrame();
        }, 90);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
          setCameraError(
            'Trình duyệt chưa được cấp quyền Camera. Hãy bấm "Cho phép" quyền Camera hoặc dùng nút "Chụp / Chọn ảnh mã" bên dưới.'
          );
        } else if (
          msg === 'NO_CAMERA_API' ||
          msg.toLowerCase().includes('notfound') ||
          msg.toLowerCase().includes('no camera')
        ) {
          setCameraError(
            'Không tìm thấy camera trực tiếp. Bạn có thể bấm "Chụp / Chọn ảnh mã" hoặc nhập mã Barcode bên dưới.'
          );
        } else {
          setCameraError(
            'Không thể mở camera trực tiếp (yêu cầu HTTPS trên điện thoại). Bạn có thể bấm "Chụp / Chọn ảnh mã" hoặc nhập mã bên dưới.'
          );
        }
      } finally {
        setIsStarting(false);
      }
    },
    [decodeLiveFrame, stopCamera]
  );

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      return;
    }
    setLastResult(null);
    setPhotoError(null);
    void ensureZXingReady();
    void startCamera(facingMode);
    return () => {
      stopCamera();
    };
  }, [isOpen, facingMode, startCamera, stopCamera]);

  const handleToggleTorch = async () => {
    const track = trackRef.current;
    if (!track || !torchSupported) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      // ignore unsupported torch errors
    }
  };

  /**
   * High-accuracy multi-pass decoder for uploaded/captured still photos of tiny jewelry tags.
   * Scans full image, zoomed crops across the tag, high-contrast binarized passes, native BarcodeDetector,
   * and Html5Qrcode fallback so even rotated/glossy/small tags decode accurately.
   */
  const handleScanImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsScanningPhoto(true);
    setPhotoError(null);

    try {
      let decodedText: string | null = null;

      // Pass 1: Direct full-resolution ZXing-WASM decode on the uploaded File/Blob
      // (Handles Huy Thanh QR Code Model 1 jewelry tags, Model 2, MicroQR, DataMatrix & 1D barcodes natively)
      try {
        const ready = await ensureZXingReady();
        if (ready) {
          const directResults = await readBarcodes(file, ZXING_PHOTO_OPTIONS);
          const best =
            directResults.find((r) => r.isValid && r.text?.trim()) ||
            directResults.find((r) => r.text?.trim());
          if (best?.text?.trim()) {
            decodedText = best.text.trim();
          }
        }
      } catch {
        // Fall through to multi-region canvas scan
      }

      // Pass 2: Multi-region macro crops with ZXing-WASM + native BarcodeDetector + jsQR
      if (!decodedText) {
        const bitmapUrl = URL.createObjectURL(file);
        try {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Không thể đọc file ảnh.'));
            el.src = bitmapUrl;
          });

          const canvas = document.createElement('canvas');
          const ctx = canvas.getContext('2d', { willReadFrequently: true });

          if (ctx) {
            const iw = img.naturalWidth || img.width;
            const ih = img.naturalHeight || img.height;

            // Try multiple crops & resolutions (full image + center + sliding macro tiles)
            const regions: Array<{ sx: number; sy: number; sw: number; sh: number; maxDim: number }> = [
              { sx: 0, sy: 0, sw: iw, sh: ih, maxDim: 1600 },
              { sx: iw * 0.15, sy: ih * 0.15, sw: iw * 0.7, sh: ih * 0.7, maxDim: 1100 },
              { sx: iw * 0.25, sy: ih * 0.25, sw: iw * 0.5, sh: ih * 0.5, maxDim: 900 },
              { sx: iw * 0.15, sy: ih * 0.15, sw: iw * 0.45, sh: ih * 0.55, maxDim: 800 },
              { sx: iw * 0.35, sy: ih * 0.2, sw: iw * 0.45, sh: ih * 0.55, maxDim: 800 },
              { sx: 0, sy: 0, sw: iw * 0.6, sh: ih * 0.6, maxDim: 800 },
              { sx: iw * 0.4, sy: 0, sw: iw * 0.6, sh: ih * 0.6, maxDim: 800 },
              { sx: 0, sy: ih * 0.4, sw: iw * 0.6, sh: ih * 0.6, maxDim: 800 },
              { sx: iw * 0.4, sy: ih * 0.4, sw: iw * 0.6, sh: ih * 0.6, maxDim: 800 },
            ];

            for (const reg of regions) {
              const scale = Math.min(1, reg.maxDim / Math.max(reg.sw, reg.sh));
              const dw = Math.max(64, Math.round(reg.sw * scale));
              const dh = Math.max(64, Math.round(reg.sh * scale));
              const pad = 24;
              canvas.width = dw + pad * 2;
              canvas.height = dh + pad * 2;
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              ctx.drawImage(img, reg.sx, reg.sy, reg.sw, reg.sh, pad, pad, dw, dh);

              const cropImgData = ctx.getImageData(0, 0, canvas.width, canvas.height);

              const zxingHit = await tryDecodeImageDataWithZXing(cropImgData, true);
              if (zxingHit) {
                decodedText = zxingHit;
                break;
              }

              if (nativeDetectorRef.current) {
                try {
                  const found = await nativeDetectorRef.current.detect(canvas);
                  const hit = found.find((b) => b.rawValue && b.rawValue.trim());
                  if (hit?.rawValue) {
                    decodedText = hit.rawValue.trim();
                    break;
                  }
                } catch {
                  // continue to jsQR
                }
              }

              const jsQrHit = tryDecodeImageDataWithJsQR(cropImgData, true);
              if (jsQrHit) {
                decodedText = jsQrHit;
                break;
              }
            }
          }
        } finally {
          URL.revokeObjectURL(bitmapUrl);
        }
      }

      // Pass 3: Fallback to Html5Qrcode.scanFile for 1D linear barcodes
      if (!decodedText) {
        try {
          const fallbackScanner = new Html5Qrcode(hiddenFileRegionId, {
            formatsToSupport: HTML5_FORMATS,
            verbose: false,
          });
          decodedText = await fallbackScanner.scanFile(file, false);
          try {
            fallbackScanner.clear();
          } catch {
            // ignore
          }
        } catch {
          decodedText = null;
        }
      }

      if (decodedText) {
        // Bypass debounce for explicit photo scan
        lastScannedRef.current = { code: '', time: 0 };
        handleDecoded(decodedText);
      } else {
        setPhotoError(
          'Không nhận diện được mã QR/Barcode trong ảnh. Hãy chụp rõ nét mã QR vào giữa khung hình hoặc nhập tay mã bên dưới.'
        );
      }
    } catch {
      setPhotoError('Không thể xử lý ảnh vừa chọn. Vui lòng thử lại.');
    } finally {
      setIsScanningPhoto(false);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualInput.trim();
    if (!cleaned) return;
    lastScannedRef.current = { code: '', time: 0 };
    handleDecoded(cleaned);
    setManualInput('');
  };

  if (!isOpen) return null;

  const zoomOptions = zoomRange
    ? [1, 2, 3].filter((z) => z >= zoomRange.min && z <= zoomRange.max)
    : [1, 1.5, 2];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/75 backdrop-blur-xs sm:p-4"
      onClick={onClose}
    >
      {/* Hidden container for Html5Qrcode still-image fallback */}
      <div id={hiddenFileRegionId} className="hidden" />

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
                Đã kiểm:{' '}
                <strong className="text-emerald-300">
                  {checkedCount.toLocaleString('vi-VN')}
                </strong>{' '}
                / {totalCount.toLocaleString('vi-VN')} món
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

        {/* High-Res Macro Camera Viewport */}
        <div
          onClick={() => void handleTapFocus()}
          className="relative bg-slate-950 w-full h-[270px] sm:h-[310px] flex items-center justify-center overflow-hidden shrink-0 select-none"
        >
          <video
            ref={videoRef}
            muted
            playsInline
            autoPlay
            className="w-full h-full object-cover transition-transform duration-150"
            style={digitalZoom > 1 ? { transform: `scale(${digitalZoom})` } : undefined}
          />

          {/* Crisp Square Viewfinder Overlay tailored for tiny jewelry QR tags */}
          {!cameraError && !isStarting && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <div
                className={`relative w-[205px] h-[205px] sm:w-[225px] sm:h-[225px] rounded-2xl border-2 transition-colors ${
                  duplicatePulse
                    ? 'border-rose-500 bg-rose-500/15'
                    : focusPulse
                    ? 'border-amber-300'
                    : 'border-cyan-400/85'
                } shadow-[0_0_0_9999px_rgba(2,6,23,0.45)]`}
              >
                <span className={`absolute -top-1 -left-1 w-6 h-6 border-t-4 border-l-4 rounded-tl-xl ${duplicatePulse ? 'border-rose-400' : 'border-cyan-300'}`} />
                <span className={`absolute -top-1 -right-1 w-6 h-6 border-t-4 border-r-4 rounded-tr-xl ${duplicatePulse ? 'border-rose-400' : 'border-cyan-300'}`} />
                <span className={`absolute -bottom-1 -left-1 w-6 h-6 border-b-4 border-l-4 rounded-bl-xl ${duplicatePulse ? 'border-rose-400' : 'border-cyan-300'}`} />
                <span className={`absolute -bottom-1 -right-1 w-6 h-6 border-b-4 border-r-4 rounded-br-xl ${duplicatePulse ? 'border-rose-400' : 'border-cyan-300'}`} />
              </div>

              {/* Zoom Preset Buttons (1x / 2x / 3x) for sharp macro scanning of tiny jewelry tags */}
              {zoomOptions.length > 1 && (
                <div
                  className="pointer-events-auto absolute bottom-2.5 left-1/2 -translate-x-1/2 flex items-center gap-1 rounded-full bg-slate-950/75 border border-white/15 px-2 py-1 backdrop-blur-xs"
                  onClick={(e) => e.stopPropagation()}
                >
                  <ZoomIn className="w-3.5 h-3.5 text-cyan-300 ml-1 mr-0.5" />
                  {zoomOptions.map((z) => {
                    const active = Math.abs(zoomLevel - z) < 0.25;
                    return (
                      <button
                        key={z}
                        type="button"
                        onClick={() => void applyHardwareZoom(z)}
                        className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold tabular-nums transition-colors cursor-pointer ${
                          active
                            ? 'bg-cyan-400 text-slate-950'
                            : 'text-white/85 hover:bg-white/15'
                        }`}
                      >
                        {z}x
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {isStarting && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950/85 text-white">
              <Camera className="w-7 h-7 animate-pulse text-cyan-400" />
              <span className="text-[13px] font-semibold">Đang mở camera độ nét cao...</span>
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
                onClick={(e) => {
                  e.stopPropagation();
                  void startCamera(facingMode);
                }}
                className="mt-1 px-4 py-2 rounded-xl bg-[#0e7490] hover:bg-[#0c637b] text-[12.5px] font-bold text-white cursor-pointer"
              >
                Thử mở lại camera
              </button>
            </div>
          )}
        </div>

        {/* Live Scan Feedback Banner */}
        <div className="px-4 py-2.5 border-b border-[#e2e8f0] bg-[#f8fafc] shrink-0 space-y-1.5">
          {lastResult ? (
            <div
              className={`rounded-xl px-3 py-2 flex items-start gap-2.5 ${
                lastResult.entry.result === 'duplicate'
                  ? 'border-2 bg-[#ffe4e6] border-[#f43f5e] text-[#9f1239]'
                  : lastResult.entry.result === 'checked' ||
                    lastResult.entry.result === 'incremented'
                  ? 'border bg-[#ecfdf5] border-[#6ee7b7] text-[#065f46]'
                  : lastResult.entry.result === 'overage'
                  ? 'border bg-[#fffbeb] border-[#fcd34d] text-[#92400e]'
                  : 'border bg-[#fff1f2] border-[#fda4af] text-[#9f1239]'
              }`}
            >
              {lastResult.entry.result === 'checked' ||
              lastResult.entry.result === 'incremented' ? (
                <CheckCircle2 className="w-5 h-5 text-[#059669] shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle
                  className={`w-5 h-5 shrink-0 mt-0.5 ${
                    lastResult.entry.result === 'duplicate' ? 'text-[#e11d48]' : ''
                  }`}
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-mono-code text-[13.5px] font-extrabold truncate">
                      {lastResult.entry.code}
                    </span>
                    {lastResult.fromUrl && (
                      <span
                        title={`Trích từ link: ${lastResult.rawText}`}
                        className="inline-flex items-center gap-0.5 rounded bg-white/80 border border-current/20 px-1.5 py-0.5 text-[10px] font-bold shrink-0"
                      >
                        <Link2 className="w-2.5 h-2.5" />
                        Từ link
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-extrabold uppercase whitespace-nowrap tabular-nums">
                    {lastResult.entry.result === 'duplicate'
                      ? 'MÃ TRÙNG · KHÔNG LƯU'
                      : lastResult.entry.result === 'checked'
                      ? `Khớp đủ (${lastResult.entry.slKiem}/${lastResult.entry.soLuong})`
                      : lastResult.entry.result === 'incremented'
                      ? `Đã scan ${lastResult.entry.slKiem}/${lastResult.entry.soLuong}`
                      : lastResult.entry.result === 'overage'
                      ? `Lệch thừa (+${lastResult.entry.slKiem - lastResult.entry.soLuong})`
                      : `Ngoài file Excel (SL: ${lastResult.entry.slKiem})`}
                  </span>
                </div>
                <p className="text-[12px] truncate mt-0.5 opacity-95 font-medium">
                  {lastResult.entry.result === 'duplicate'
                    ? `Mã đã được quét trước đó (${lastResult.entry.scannedAt}) — không lưu trùng!`
                    : `${lastResult.entry.maHang ? `${lastResult.entry.maHang} · ` : ''}${
                        lastResult.entry.itemName || 'Mã không có trong file Excel tồn kho'
                      }`}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-[12px] text-[#64748b] text-center leading-snug">
              Giữ điện thoại cách tem ~12cm (nên chọn mức <strong>2x</strong> cho tem nhỏ). QR dạng link tự động tách mã sau dấu <strong>/</strong> cuối cùng.
            </p>
          )}

          {photoError && (
            <div className="rounded-lg border border-[#fecdd3] bg-[#fff1f2] px-2.5 py-1.5 text-[11.5px] font-medium text-[#be123c]">
              {photoError}
            </div>
          )}
        </div>

        {/* Photo Scan Fallback + Manual Barcode Input + Recent Scans */}
        <div className="p-3.5 sm:p-4 space-y-2.5 overflow-y-auto flex-1">
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handleScanImageFile(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={isScanningPhoto}
              onClick={() => fileInputRef.current?.click()}
              className="w-full min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl border border-[#bae6fd] bg-[#f0f9ff] hover:bg-[#e0f2fe] disabled:opacity-60 px-3 py-1.5 text-[12.5px] font-bold text-[#0369a1] transition-colors cursor-pointer"
            >
              {isScanningPhoto ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Đang đọc mã từ ảnh...</span>
                </>
              ) : (
                <>
                  <ImagePlus className="w-4 h-4 shrink-0" />
                  <span>Chụp / Chọn ảnh tem mã QR (hỗ trợ tem rất nhỏ)</span>
                </>
              )}
            </button>
          </div>

          <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Keyboard className="w-4 h-4 text-[#94a3b8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder="Nhập tay mã hoặc dán link QR (vd: EN2601963)..."
                className="w-full h-[40px] rounded-xl border border-[#cbd5e1] bg-white pl-9 pr-3 text-[13px] font-mono-code text-[#0f172a] placeholder:font-sans placeholder:text-[#94a3b8] focus:border-[#0e7490] focus:outline-none"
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
              <div className="space-y-1 max-h-[110px] overflow-y-auto">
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
