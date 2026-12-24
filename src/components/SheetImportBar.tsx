import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  Check,
  Copy,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import {
  APPS_SCRIPT_REPLACE_SHEET_SNIPPET,
  parseSpreadsheetFile,
  replaceReportSheetData,
  SHEET_IMPORT_CONFIGS,
  type CellPrimitive,
  type ParsedSpreadsheetResult,
  type SheetImportKind,
} from '../services/sheetImportApi';
import {
  computeSummaryReportFromSalesRows,
  computeTradeInDeductionsFromRows,
  computeTopItemsFromSalesRows,
  computeSlowMovingFromInventoryRows,
  formatMonthLabelVN,
  loadCachedSummaryReportForMonth,
  type HT23ReportData,
  type SalesFileComputeResult,
  type TradeInFileComputeResult,
  type TopItemsComputeResult,
  type SlowMovingComputeResult,
} from '../services/reportApi';
import { formatVND } from '../services/sheetsApi';
import { formatShortVND } from '../data/ht23ReportData';
import type { OrderRecord } from '../types/order';

interface SheetImportBarProps {
  reportData?: HT23ReportData;
  orders?: OrderRecord[];
  activeMonthId?: string;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  onParsedTotalData?: (rows: CellPrimitive[][], fileName: string) => Promise<string | void> | string | void;
  onParsedTradeInData?: (rows: CellPrimitive[][], fileName: string) => Promise<string | void> | string | void;
  onParsedTopItemsData?: (rows: CellPrimitive[][], fileName: string) => Promise<string | void> | string | void;
  onParsedInventoryData?: (rows: CellPrimitive[][], fileName: string) => Promise<string | void> | string | void;
  onAfterImport: () => Promise<void> | void;
}

interface PendingImportState {
  kind: SheetImportKind;
  fileName: string;
  parsed: ParsedSpreadsheetResult;
}

type PreviewComputeResult =
  | { kind: 'du_lieu'; ok: true; data: SalesFileComputeResult }
  | { kind: 'mua_doi'; ok: true; data: TradeInFileComputeResult }
  | { kind: 'ban_chay'; ok: true; data: TopItemsComputeResult }
  | { kind: 'ton_kho'; ok: true; data: SlowMovingComputeResult }
  | { kind: 'error'; ok: false; message: string };

const PREFERRED_SHEET_NAMES: Record<SheetImportKind, string[]> = {
  du_lieu: ['Tổng hợp', 'Tong hop', 'Dữ liệu tổng', 'Du lieu tong', 'BÁN HÀNG', 'Ban hang', 'Dữ liệu', 'Du lieu', 'Data'],
  mua_doi: ['Mua đổi', 'Mua doi', 'Mua-doi'],
  ban_chay: ['Bán chạy', 'Ban chay', 'Top', 'Bestseller'],
  ton_kho: ['Tồn kho', 'Ton kho', 'Hàng tồn', 'Hang ton', 'Báo cáo tồn', 'Bao cao ton', 'Inventory'],
};

export const SheetImportBar: React.FC<SheetImportBarProps> = ({
  reportData,
  orders = [],
  activeMonthId,
  onSuccess,
  onError,
  onParsedTotalData,
  onParsedTradeInData,
  onParsedTopItemsData,
  onParsedInventoryData,
  onAfterImport,
}) => {
  const totalInputRef = useRef<HTMLInputElement | null>(null);
  const tradeInputRef = useRef<HTMLInputElement | null>(null);
  const bestsellerInputRef = useRef<HTMLInputElement | null>(null);
  const inventoryInputRef = useRef<HTMLInputElement | null>(null);

  const [parsingKind, setParsingKind] = useState<SheetImportKind | null>(null);
  const [pendingImport, setPendingImport] = useState<PendingImportState | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressText, setProgressText] = useState('');
  const [scriptNeededError, setScriptNeededError] = useState<string | null>(null);
  const [calcErrorBanner, setCalcErrorBanner] = useState<string | null>(null);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const handleFileChosen = async (
    kind: SheetImportKind,
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    // Reset input value so selecting the same filename again still triggers onChange
    event.target.value = '';
    if (!file) return;

    setParsingKind(kind);
    setScriptNeededError(null);
    setCalcErrorBanner(null);
    setProgressPct(0);
    setProgressText('');

    try {
      const parsed = await parseSpreadsheetFile(file, {
        preferredSheetNames: PREFERRED_SHEET_NAMES[kind],
      });
      setPendingImport({
        kind,
        fileName: file.name,
        parsed,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Không thể đọc file đính kèm. Vui lòng chọn file Excel (.xlsx, .xls) hoặc CSV hợp lệ.';
      onError(msg);
    } finally {
      setParsingKind(null);
    }
  };

  // Compute live preview of the Excel formula BEFORE user confirms upload
  const previewCalculation = useMemo<PreviewComputeResult | null>(() => {
    if (!pendingImport || !reportData) return null;
    try {
      if (pendingImport.kind === 'du_lieu') {
        const first = computeSummaryReportFromSalesRows(
          pendingImport.parsed.rows,
          reportData,
          orders,
          activeMonthId,
          pendingImport.fileName
        );
        if (first.detectedMonthId !== reportData.monthId) {
          const cachedTarget = loadCachedSummaryReportForMonth(first.detectedMonthId);
          if (cachedTarget) {
            return {
              kind: 'du_lieu',
              ok: true,
              data: computeSummaryReportFromSalesRows(
                pendingImport.parsed.rows,
                cachedTarget,
                orders,
                first.detectedMonthId,
                pendingImport.fileName
              ),
            };
          }
        }
        return { kind: 'du_lieu', ok: true, data: first };
      } else if (pendingImport.kind === 'mua_doi') {
        const first = computeTradeInDeductionsFromRows(
          pendingImport.parsed.rows,
          reportData,
          orders,
          activeMonthId,
          pendingImport.fileName
        );
        if (first.detectedMonthId !== reportData.monthId) {
          const cachedTarget = loadCachedSummaryReportForMonth(first.detectedMonthId);
          if (cachedTarget) {
            return {
              kind: 'mua_doi',
              ok: true,
              data: computeTradeInDeductionsFromRows(
                pendingImport.parsed.rows,
                cachedTarget,
                orders,
                first.detectedMonthId,
                pendingImport.fileName
              ),
            };
          }
        }
        return { kind: 'mua_doi', ok: true, data: first };
      } else if (pendingImport.kind === 'ban_chay') {
        const res = computeTopItemsFromSalesRows(pendingImport.parsed.rows, reportData);
        return { kind: 'ban_chay', ok: true, data: res };
      } else {
        const res = computeSlowMovingFromInventoryRows(
          pendingImport.parsed.rows,
          reportData,
          pendingImport.fileName
        );
        return { kind: 'ton_kho', ok: true, data: res };
      }
    } catch (err) {
      return {
        kind: 'error',
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'Không thể đọc đúng cấu trúc cột trong file vừa chọn.',
      };
    }
  }, [pendingImport, reportData, orders, activeMonthId]);

  const handleConfirmUpload = async () => {
    if (!pendingImport || isUploading) return;
    const config = SHEET_IMPORT_CONFIGS[pendingImport.kind];

    setIsUploading(true);
    setScriptNeededError(null);
    setCalcErrorBanner(null);
    setProgressPct(5);
    setProgressText(
      pendingImport.kind === 'du_lieu'
        ? 'Đang phân tích file Dữ liệu tổng & tính toán chỉ số Báo cáo tổng hợp...'
        : pendingImport.kind === 'mua_doi'
        ? 'Đang phân tích file Mua đổi (tỷ lệ 100%) & khấu trừ vào Báo cáo tổng hợp...'
        : pendingImport.kind === 'ban_chay'
        ? 'Đang thống kê Top SKUs và Top Nhóm sản phẩm bán chạy 3 tháng...'
        : 'Đang đối chiếu Dữ liệu tồn kho với lịch sử bán 3 tháng để lọc hàng bán chậm...'
    );

    let cloudSummaryNote = '';
    const hasLocalParser =
      (pendingImport.kind === 'du_lieu' && Boolean(onParsedTotalData)) ||
      (pendingImport.kind === 'mua_doi' && Boolean(onParsedTradeInData)) ||
      (pendingImport.kind === 'ban_chay' && Boolean(onParsedTopItemsData)) ||
      (pendingImport.kind === 'ton_kho' && Boolean(onParsedInventoryData));

    try {
      if (pendingImport.kind === 'du_lieu' && onParsedTotalData) {
        try {
          const note = await onParsedTotalData(
            pendingImport.parsed.rows,
            pendingImport.fileName
          );
          if (typeof note === 'string' && note) {
            cloudSummaryNote = note;
          }
          setProgressPct(25);
          setProgressText(`Đã cập nhật Báo cáo tổng hợp. Đang dán vào Google Sheet "${config.sheetName}"...`);
        } catch (calcErr) {
          const calcMsg =
            calcErr instanceof Error
              ? calcErr.message
              : 'Không thể tự động tính chỉ số từ file Dữ liệu tổng.';
          setCalcErrorBanner(calcMsg);
          onError(calcMsg);
          return;
        }
      } else if (pendingImport.kind === 'mua_doi' && onParsedTradeInData) {
        try {
          const note = await onParsedTradeInData(
            pendingImport.parsed.rows,
            pendingImport.fileName
          );
          if (typeof note === 'string' && note) {
            cloudSummaryNote = note;
          }
          setProgressPct(25);
          setProgressText(`Đã khấu trừ Mua đổi vào Báo cáo tổng hợp. Đang dán vào Google Sheet "${config.sheetName}"...`);
        } catch (calcErr) {
          const calcMsg =
            calcErr instanceof Error
              ? calcErr.message
              : 'Không thể tự động tính khấu trừ từ file Dữ liệu mua đổi.';
          setCalcErrorBanner(calcMsg);
          onError(calcMsg);
          return;
        }
      } else if (pendingImport.kind === 'ban_chay' && onParsedTopItemsData) {
        try {
          const note = await onParsedTopItemsData(
            pendingImport.parsed.rows,
            pendingImport.fileName
          );
          if (typeof note === 'string' && note) {
            cloudSummaryNote = note;
          }
          setPendingImport(null);
          onSuccess(cloudSummaryNote || `Đã thống kê thành công Bán chạy 3 tháng từ "${pendingImport.fileName}".`);
          await onAfterImport();
          return;
        } catch (calcErr) {
          const calcMsg =
            calcErr instanceof Error
              ? calcErr.message
              : 'Không thể thống kê bán chạy từ file đính kèm.';
          setCalcErrorBanner(calcMsg);
          onError(calcMsg);
          return;
        }
      } else if (pendingImport.kind === 'ton_kho' && onParsedInventoryData) {
        try {
          const note = await onParsedInventoryData(
            pendingImport.parsed.rows,
            pendingImport.fileName
          );
          if (typeof note === 'string' && note) {
            cloudSummaryNote = note;
          }
          setPendingImport(null);
          onSuccess(
            cloudSummaryNote ||
              `Đã thống kê Sản phẩm bán chậm & Tồn kho từ "${pendingImport.fileName}".`
          );
          await onAfterImport();
          return;
        } catch (calcErr) {
          const calcMsg =
            calcErr instanceof Error
              ? calcErr.message
              : 'Không thể phân tích file tồn kho đính kèm.';
          setCalcErrorBanner(calcMsg);
          onError(calcMsg);
          return;
        }
      }

      const result = await replaceReportSheetData(
        config.sheetName,
        pendingImport.parsed.rows,
        (pct, text) => {
          const scaled = hasLocalParser ? 25 + Math.round(pct * 0.75) : pct;
          setProgressPct(scaled);
          setProgressText(text);
        }
      );

      if (result.synced) {
        setPendingImport(null);
        onSuccess(
          cloudSummaryNote
            ? `${cloudSummaryNote} Đồng thời đã dán ${result.rowsWritten.toLocaleString('vi-VN')} dòng vào Google Sheet "${config.sheetName}".`
            : `Đã xóa dữ liệu cũ và dán ${result.rowsWritten.toLocaleString('vi-VN')} dòng từ "${pendingImport.fileName}" vào sheet "${config.sheetName}".`
        );
        await onAfterImport();
        return;
      }

      if (cloudSummaryNote) {
        setPendingImport(null);
        onSuccess(
          `${cloudSummaryNote} (Lưu ý: chưa dán được lên Google Sheet "${config.sheetName}": ${result.error || 'lỗi kết nối'}).`
        );
        await onAfterImport();
        return;
      }

      if (result.unsupported) {
        setScriptNeededError(
          result.error ||
            'Apps Script của Google Sheet BÁO CÁO TỔNG HỢP HT23 cần bổ sung đoạn lệnh xử lý "replace_sheet".'
        );
        return;
      }

      onError(result.error || `Không thể cập nhật sheet "${config.sheetName}".`);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : `Đã xảy ra lỗi khi dán dữ liệu vào sheet "${config.sheetName}".`;
      onError(msg);
    } finally {
      setIsUploading(false);
    }
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(APPS_SCRIPT_REPLACE_SHEET_SNIPPET);
      setCopiedSnippet(true);
      window.setTimeout(() => setCopiedSnippet(false), 2200);
    } catch {
      onError('Không thể tự động sao chép. Vui lòng bôi đen đoạn mã và copy thủ công.');
    }
  };

  const previewRows = pendingImport ? pendingImport.parsed.rows.slice(0, 6) : [];
  const previewMaxCols = pendingImport ? Math.min(pendingImport.parsed.colCount, 6) : 0;

  return (
    <>
      <div className="mb-2.5 sm:mb-4 rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white px-2.5 py-2 sm:px-4 sm:py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <span className="inline-flex items-center justify-center w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef3fb] text-[#243b70] shrink-0">
            <FileSpreadsheet className="w-3.5 h-3.5 sm:w-4.5 sm:h-4.5" />
          </span>
          <div className="min-w-0">
            <p className="text-[12px] sm:text-[13px] md:text-[14.5px] font-bold text-[#0f172a] leading-tight truncate">
              Đính kèm file dữ liệu
              <span className="hidden sm:inline"> (Tự tính Báo cáo tổng hợp &amp; dán Google Sheet)</span>
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
          <input
            ref={totalInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.ods"
            className="hidden"
            onChange={(e) => void handleFileChosen('du_lieu', e)}
          />
          <input
            ref={tradeInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.ods"
            className="hidden"
            onChange={(e) => void handleFileChosen('mua_doi', e)}
          />
          <input
            ref={bestsellerInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.ods"
            className="hidden"
            onChange={(e) => void handleFileChosen('ban_chay', e)}
          />
          <input
            ref={inventoryInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.ods"
            className="hidden"
            onChange={(e) => void handleFileChosen('ton_kho', e)}
          />

          <button
            type="button"
            disabled={parsingKind !== null || isUploading}
            onClick={() => totalInputRef.current?.click()}
            title='Đính kèm file để dán vào sheet "Dữ liệu"'
            className="min-h-[34px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-lg sm:rounded-xl border border-[#bfd0ee] bg-[#eef4ff] hover:bg-[#e0ebff] active:scale-[0.98] disabled:opacity-60 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-[11.5px] sm:text-[12.5px] md:text-[13.5px] font-bold text-[#1e3a8a] transition-all cursor-pointer whitespace-nowrap"
          >
            {parsingKind === 'du_lieu' ? (
              <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin shrink-0" />
            ) : (
              <Upload className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            )}
            <span>Dữ liệu tổng</span>
          </button>

          <button
            type="button"
            disabled={parsingKind !== null || isUploading}
            onClick={() => tradeInputRef.current?.click()}
            title='Đính kèm file để dán vào sheet "Mua đổi"'
            className="min-h-[34px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-lg sm:rounded-xl border border-[#d8ccf5] bg-[#f5f0ff] hover:bg-[#ebe3ff] active:scale-[0.98] disabled:opacity-60 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-[11.5px] sm:text-[12.5px] md:text-[13.5px] font-bold text-[#5b21b6] transition-all cursor-pointer whitespace-nowrap"
          >
            {parsingKind === 'mua_doi' ? (
              <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin shrink-0" />
            ) : (
              <Upload className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            )}
            <span>Dữ liệu mua đổi</span>
          </button>

          <button
            type="button"
            disabled={parsingKind !== null || isUploading}
            onClick={() => bestsellerInputRef.current?.click()}
            title='Đính kèm file Dữ liệu bán chạy để thống kê Bán chạy 3 tháng'
            className="min-h-[34px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-lg sm:rounded-xl border border-[#fed7aa] bg-[#fff7ed] hover:bg-[#ffedd5] active:scale-[0.98] disabled:opacity-60 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-[11.5px] sm:text-[12.5px] md:text-[13.5px] font-bold text-[#c2410c] transition-all cursor-pointer whitespace-nowrap"
          >
            {parsingKind === 'ban_chay' ? (
              <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin shrink-0" />
            ) : (
              <Upload className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            )}
            <span>Dữ liệu bán chạy</span>
          </button>

          <button
            type="button"
            disabled={parsingKind !== null || isUploading}
            onClick={() => inventoryInputRef.current?.click()}
            title='Đính kèm file Báo cáo danh sách hàng tồn để đối chiếu & thống kê Sản phẩm bán chậm'
            className="min-h-[34px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-lg sm:rounded-xl border border-[#99f6e4] bg-[#f0fdfa] hover:bg-[#ccfbf1] active:scale-[0.98] disabled:opacity-60 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-[11.5px] sm:text-[12.5px] md:text-[13.5px] font-bold text-[#0f766e] transition-all cursor-pointer whitespace-nowrap"
          >
            {parsingKind === 'ton_kho' ? (
              <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin shrink-0" />
            ) : (
              <Upload className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            )}
            <span>Dữ liệu tồn kho</span>
          </button>
        </div>
      </div>

      {/* Confirmation & Upload Progress Modal */}
      {pendingImport && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-[#e2e8f0] flex items-center justify-between gap-3 bg-[#f8fafc]">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#243b70] text-white shrink-0">
                  <FileSpreadsheet className="w-4.5 h-4.5" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-[15.5px] md:text-[17px] font-extrabold text-[#0f172a] leading-tight">
                    {pendingImport.kind === 'ban_chay'
                      ? 'Xác nhận thống kê Dữ liệu bán chạy'
                      : pendingImport.kind === 'ton_kho'
                      ? 'Xác nhận phân tích Hàng tồn & Sản phẩm bán chậm'
                      : `Xác nhận dán ${SHEET_IMPORT_CONFIGS[pendingImport.kind].buttonLabel}`}
                  </h3>
                  <p className="text-[12px] text-[#64748b] truncate">
                    {pendingImport.kind === 'ban_chay' || pendingImport.kind === 'ton_kho' ? (
                      <>Xử lý trực tiếp trên ứng dụng &amp; lưu đám mây (không dán vào Google Sheet)</>
                    ) : (
                      <>
                        Đọc sheet{' '}
                        <strong className="text-[#0f172a]">"{pendingImport.parsed.sourceSheetName}"</strong>{' '}
                        → Đích{' '}
                        <strong className="text-[#243b70]">
                          "{SHEET_IMPORT_CONFIGS[pendingImport.kind].sheetName}"
                        </strong>
                      </>
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isUploading}
                onClick={() => {
                  setPendingImport(null);
                  setScriptNeededError(null);
                  setCalcErrorBanner(null);
                }}
                aria-label="Đóng"
                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:bg-[#e2e8f0] hover:text-[#0f172a] disabled:opacity-40 cursor-pointer shrink-0"
              >
                <X className="w-4.5 h-4.5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4 overflow-y-auto">
              {/* File Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-3.5 py-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748b]">
                    File đính kèm
                  </p>
                  <p className="mt-0.5 text-[13px] font-bold text-[#0f172a] truncate" title={pendingImport.fileName}>
                    {pendingImport.fileName}
                  </p>
                </div>
                <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-3.5 py-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748b]">
                    Sheet đã chọn {pendingImport.parsed.allSheetNames.length > 1 ? `(1/${pendingImport.parsed.allSheetNames.length})` : ''}
                  </p>
                  <p className="mt-0.5 text-[13px] font-extrabold text-[#243b70] truncate" title={pendingImport.parsed.allSheetNames.join(', ')}>
                    {pendingImport.parsed.sourceSheetName}
                  </p>
                </div>
                <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-3.5 py-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#64748b]">
                    Quy mô dữ liệu
                  </p>
                  <p className="mt-0.5 text-[13px] font-extrabold text-[#0f172a] tabular-nums">
                    {pendingImport.parsed.rowCount.toLocaleString('vi-VN')} dòng ×{' '}
                    {pendingImport.parsed.colCount} cột
                  </p>
                </div>
              </div>

              {/* Live Formula Calculation Preview */}
              {previewCalculation && previewCalculation.ok && previewCalculation.kind === 'du_lieu' && (
                <div className="rounded-xl border border-[#bfdbfe] bg-[#eff6ff] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[12.5px] font-extrabold text-[#1e3a8a]">
                      <Calculator className="w-4 h-4 shrink-0" />
                      <span>Kết quả dự kiến · {formatMonthLabelVN(previewCalculation.data.detectedMonthId)}</span>
                    </span>
                    <span className="text-[11.5px] font-bold text-[#1d4ed8] tabular-nums">
                      {previewCalculation.data.matchedRows.toLocaleString('vi-VN')} dòng hợp lệ
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
                    <div className="rounded-lg bg-white/85 border border-[#dbeafe] px-2.5 py-1.5">
                      <p className="text-[10.5px] text-[#64748b]">Doanh số gộp</p>
                      <p className="font-bold text-[#0f172a] tabular-nums">
                        {formatVND(previewCalculation.data.rawTotalBeforeSkuExclusion)}
                      </p>
                    </div>
                    <div className="rounded-lg bg-white/85 border border-[#dbeafe] px-2.5 py-1.5">
                      <p className="text-[10.5px] text-[#64748b]">
                        Trừ V24K trừ C/LN/VONG/KIENG ({previewCalculation.data.excludedRows} dòng)
                      </p>
                      <p className="font-bold text-[#dc2626] tabular-nums">
                        −{formatVND(previewCalculation.data.excludedRevenue)}
                      </p>
                    </div>
                    <div className="rounded-lg bg-white/85 border border-[#dbeafe] px-2.5 py-1.5">
                      <p className="text-[10.5px] text-[#64748b]">Mua đổi (100%)</p>
                      <p className="font-bold text-[#7c3aed] tabular-nums">
                        −{formatVND(previewCalculation.data.tradeInDeductionAmount)}
                      </p>
                    </div>
                    <div className="rounded-lg bg-[#243b70] px-2.5 py-1.5 text-white">
                      <p className="text-[10.5px] text-white/80">Thực đạt mới</p>
                      <p className="font-extrabold tabular-nums">
                        {formatVND(previewCalculation.data.totalRevenue)}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {previewCalculation && previewCalculation.ok && previewCalculation.kind === 'mua_doi' && (
                <div className="rounded-xl border border-[#ddd6fe] bg-[#f5f3ff] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[12.5px] font-extrabold text-[#5b21b6]">
                      <Calculator className="w-4 h-4 shrink-0" />
                      <span>Khấu trừ Mua đổi (100%) · {formatMonthLabelVN(previewCalculation.data.detectedMonthId)}</span>
                    </span>
                    <span className="text-[11.5px] font-bold text-[#6d28d9] tabular-nums">
                      {previewCalculation.data.matchedRows.toLocaleString('vi-VN')} dòng khớp NV
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px]">
                    <div className="rounded-lg bg-white/90 border border-[#e9d5ff] px-3 py-1.5">
                      <p className="text-[10.5px] text-[#64748b]">Tổng tiền Mua đổi (cột K = 100)</p>
                      <p className="font-extrabold text-[#dc2626] tabular-nums">
                        −{formatVND(previewCalculation.data.totalDeduction)}
                      </p>
                    </div>
                    <div className="rounded-lg bg-[#5b21b6] px-3 py-1.5 text-white">
                      <p className="text-[10.5px] text-white/80">Thực đạt sau khấu trừ</p>
                      <p className="font-extrabold tabular-nums">
                        {formatVND(previewCalculation.data.netFinalTotal)}
                      </p>
                    </div>
                  </div>
                  {previewCalculation.data.unmatchedStaffRows > 0 && (
                    <p className="text-[11.5px] text-[#92400e]">
                      Lưu ý: có {previewCalculation.data.unmatchedStaffRows} dòng không khớp tên nhân viên (
                      {previewCalculation.data.unmatchedStaffNames.join(', ') || 'trống'}).
                    </p>
                  )}
                </div>
              )}

              {previewCalculation && previewCalculation.ok && previewCalculation.kind === 'ban_chay' && (
                <div className="rounded-xl border border-[#fed7aa] bg-[#fff7ed] p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[12.5px] font-extrabold text-[#c2410c]">
                      <Calculator className="w-4 h-4 shrink-0" />
                      <span>
                        Thống kê Bán chạy 3 tháng · {previewCalculation.data.totalItemsCounted.toLocaleString('vi-VN')} món
                      </span>
                    </span>
                    <span className="text-[11px] font-bold text-[#c2410c] tabular-nums">
                      {previewCalculation.data.topSkus.length} top mã · {previewCalculation.data.topGroups.length} top nhóm
                      {previewCalculation.data.excluded24k0kRows > 0
                        ? ` · Đã loại ${previewCalculation.data.excluded24k0kRows.toLocaleString('vi-VN')} dòng 24K/0K`
                        : ' · Loại trừ 24K & 0K'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px]">
                    <div className="rounded-lg bg-white/90 border border-[#ffedd5] px-3 py-2">
                      <p className="text-[10.5px] font-bold text-[#64748b] mb-1">
                        Top mã hàng ({previewCalculation.data.topSkus.length})
                      </p>
                      <div className="space-y-0.5 max-h-48 overflow-y-auto pr-1">
                        {previewCalculation.data.topSkus.map((s, idx) => (
                          <div key={s.code} className="flex items-center justify-between gap-2 font-mono text-[11px]">
                            <span className="text-[#0f172a] font-bold truncate">
                              {idx + 1}. {s.code}
                            </span>
                            <span className="text-[#c2410c] font-extrabold tabular-nums shrink-0">
                              {s.count.toLocaleString('vi-VN')} món
                              {s.revenue && s.revenue > 0 ? (
                                <span className="text-[#64748b] font-semibold"> · {formatShortVND(s.revenue)}</span>
                              ) : null}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="rounded-lg bg-white/90 border border-[#ffedd5] px-3 py-2">
                      <p className="text-[10.5px] font-bold text-[#64748b] mb-1">
                        Top nhóm — Nhóm hàng · Loại vàng · Màu ({previewCalculation.data.topGroups.length})
                      </p>
                      <div className="space-y-0.5 max-h-48 overflow-y-auto pr-1">
                        {previewCalculation.data.topGroups.map((g, idx) => (
                          <div key={g.code} className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-[#0f172a] font-bold truncate">
                              {idx + 1}. {g.code}
                            </span>
                            <span className="text-[#9333ea] font-extrabold tabular-nums shrink-0">
                              {g.count.toLocaleString('vi-VN')} món
                              {g.revenue && g.revenue > 0 ? (
                                <span className="text-[#64748b] font-semibold"> · {formatShortVND(g.revenue)}</span>
                              ) : null}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {previewCalculation && previewCalculation.ok && previewCalculation.kind === 'ton_kho' && (() => {
                const sm = previewCalculation.data.slowMovingReport;
                return (
                  <div className="rounded-xl border border-[#99f6e4] bg-[#f0fdfa] p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[12.5px] font-extrabold text-[#0f766e]">
                        <Calculator className="w-4 h-4 shrink-0" />
                        <span>
                          Phân tích Tồn kho ({sm.reportDate.split('-').reverse().join('/')})
                        </span>
                      </span>
                      <span className="text-[11px] font-bold text-[#0f766e] tabular-nums">
                        {sm.excluded24k0kItems > 0
                          ? `Đã loại ${sm.excluded24k0kItems.toLocaleString('vi-VN')} SP 24K/0K/Bạc`
                          : 'Loại trừ 24K, 0K & Bạc'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#475569]">{sm.salesBasisLabel}</p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
                      <div className="rounded-lg bg-white/90 border border-[#ccfbf1] px-2.5 py-1.5">
                        <p className="text-[10.5px] text-[#64748b]">Tổng tồn (trừ 24K/0K/Bạc)</p>
                        <p className="font-extrabold text-[#0f172a] tabular-nums">
                          {sm.totalStockItems.toLocaleString('vi-VN')} SP
                        </p>
                        <p className="text-[10px] text-[#64748b]">{sm.totalStockSkus} mã hàng</p>
                      </div>
                      <div className="rounded-lg bg-white/90 border border-[#fecdd3] px-2.5 py-1.5">
                        <p className="text-[10.5px] text-[#be123c]">Tồn chết (Bán = 0)</p>
                        <p className="font-extrabold text-[#dc2626] tabular-nums">
                          {sm.deadStockItems.toLocaleString('vi-VN')} SP
                        </p>
                        <p className="text-[10px] text-[#64748b]">{sm.deadStockSkus} mã hàng</p>
                      </div>
                      <div className="rounded-lg bg-white/90 border border-[#fed7aa] px-2.5 py-1.5">
                        <p className="text-[10.5px] text-[#c2410c]">Bán chậm (vòng quay thấp)</p>
                        <p className="font-extrabold text-[#ea580c] tabular-nums">
                          {sm.slowStockItems.toLocaleString('vi-VN')} SP
                        </p>
                        <p className="text-[10px] text-[#64748b]">{sm.slowStockSkus} mã hàng</p>
                      </div>
                      <div className="rounded-lg bg-[#0f766e] px-2.5 py-1.5 text-white">
                        <p className="text-[10.5px] text-white/80">Tồn lâu &gt; 90 ngày</p>
                        <p className="font-extrabold tabular-nums">
                          {sm.agedOver90Items.toLocaleString('vi-VN')} SP
                        </p>
                        <p className="text-[10px] text-white/80">{sm.slowGroups.length} nhóm hàng</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px]">
                      <div className="rounded-lg bg-white/90 border border-[#ccfbf1] px-3 py-2">
                        <p className="text-[10.5px] font-bold text-[#64748b] mb-1">
                          Top mã chậm nhất ({Math.min(10, sm.slowSkus.length)})
                        </p>
                        <div className="space-y-0.5 max-h-44 overflow-y-auto pr-1">
                          {sm.slowSkus.slice(0, 10).map((s, idx) => (
                            <div key={s.sku} className="flex items-center justify-between gap-2 font-mono text-[11px]">
                              <span className="text-[#0f172a] font-bold truncate">
                                {idx + 1}. {s.sku}
                              </span>
                              <span className="text-[#dc2626] font-extrabold tabular-nums shrink-0">
                                {s.stockCount} tồn
                                <span className="text-[#64748b] font-semibold">
                                  {' '}· bán {s.sold3M}
                                  {s.maxStockAgeDays > 0 ? ` · ${s.maxStockAgeDays}n` : ''}
                                </span>
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                      <div className="rounded-lg bg-white/90 border border-[#ccfbf1] px-3 py-2">
                        <p className="text-[10.5px] font-bold text-[#64748b] mb-1">
                          Top nhóm chậm nhất ({Math.min(7, sm.slowGroups.length)})
                        </p>
                        <div className="space-y-0.5 max-h-44 overflow-y-auto pr-1">
                          {sm.slowGroups.slice(0, 7).map((g, idx) => (
                            <div key={g.groupLabel} className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="text-[#0f172a] font-bold truncate">
                                {idx + 1}. {g.groupLabel}
                              </span>
                              <span className="text-[#c2410c] font-extrabold tabular-nums shrink-0">
                                {g.stockCount} tồn
                                <span className="text-[#64748b] font-semibold">
                                  {' '}· bán {g.sold3M}
                                  {g.maxStockAgeDays > 0 ? ` · ${g.maxStockAgeDays}n` : ''}
                                </span>
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {(calcErrorBanner || (previewCalculation && !previewCalculation.ok)) && (
                <div className="rounded-xl border border-[#fecdd3] bg-[#fff1f2] px-3.5 py-2.5 flex items-start gap-2.5 text-[12.5px] text-[#be123c]">
                  <AlertTriangle className="w-4 h-4 text-[#e11d48] shrink-0 mt-0.5" />
                  <span>
                    {calcErrorBanner || (previewCalculation && !previewCalculation.ok ? previewCalculation.message : '')}
                  </span>
                </div>
              )}

              {/* Warning Banner */}
              {pendingImport.kind !== 'ban_chay' && pendingImport.kind !== 'ton_kho' && (
                <div className="rounded-xl border border-[#fde68a] bg-[#fffbeb] px-3.5 py-2.5 flex items-start gap-2.5 text-[12.5px] text-[#92400e]">
                  <AlertTriangle className="w-4 h-4 text-[#d97706] shrink-0 mt-0.5" />
                  <span>
                    Toàn bộ dữ liệu cũ trong sheet{' '}
                    <strong>"{SHEET_IMPORT_CONFIGS[pendingImport.kind].sheetName}"</strong> sẽ được{' '}
                    <strong>xóa sạch trước khi dán</strong> dữ liệu mới từ file này.
                  </span>
                </div>
              )}

              {/* Quick Data Preview */}
              <div>
                <p className="text-[12px] font-bold text-[#475569] mb-1.5">
                  Xem trước {previewRows.length} dòng đầu tiên (hiển thị {previewMaxCols}/{pendingImport.parsed.colCount} cột):
                </p>
                <div className="rounded-xl border border-[#e2e8f0] overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[11.5px]">
                    <tbody className="divide-y divide-[#eef2f6]">
                      {previewRows.map((row, rIdx) => (
                        <tr key={rIdx} className={rIdx % 2 === 1 ? 'bg-[#f8fafc]' : 'bg-white'}>
                          <td className="px-2 py-1.5 text-[10.5px] font-bold text-[#94a3b8] border-r border-[#eef2f6] w-8 text-center">
                            {rIdx + 1}
                          </td>
                          {Array.from({ length: previewMaxCols }).map((_, cIdx) => {
                            const val = row[cIdx];
                            const str = val === '' || val === undefined ? '—' : String(val);
                            return (
                              <td
                                key={cIdx}
                                className="px-2 py-1.5 text-[#334155] border-r border-[#eef2f6] last:border-r-0 max-w-[140px] truncate"
                                title={str}
                              >
                                {str}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Upload Progress */}
              {isUploading && (
                <div className="rounded-xl bg-[#eff6ff] border border-[#bfdbfe] px-4 py-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[12.5px] font-bold text-[#1e40af]">
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                      <span className="truncate">{progressText}</span>
                    </span>
                    <span className="tabular-nums shrink-0">{progressPct}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-[#dbeafe] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#243b70] transition-all duration-300"
                      style={{ width: `${Math.max(8, progressPct)}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Apps Script Update Helper (only shown if remote script lacks replace_sheet handler) */}
              {scriptNeededError && (
                <div className="rounded-xl border border-[#fecdd3] bg-[#fff1f2] p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-[12.5px] text-[#9f1239]">
                      <p className="font-extrabold">Cần bổ sung lệnh "replace_sheet" vào Google Apps Script (1 lần duy nhất)</p>
                      <p className="mt-0.5 text-[12px]">
                        Mở Google Sheet <strong>BÁO CÁO TỔNG HỢP HT23</strong> → <strong>Tiện ích mở rộng</strong> →{' '}
                        <strong>Apps Script</strong>, dán đoạn mã bên dưới vào trong hàm <code>doPost(e)</code> (ngay trước dòng{' '}
                        <code>if (action === 'delete')</code>), rồi bấm <strong>Triển khai → Quản lý triển khai → Chỉnh sửa → Phiên bản mới</strong>.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopySnippet()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#243b70] hover:bg-[#1c2f5c] px-3 py-1.5 text-[11.5px] font-bold text-white cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copiedSnippet ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Đã copy</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy mã</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="rounded-lg bg-[#0f172a] text-[#e2e8f0] p-3 text-[11px] leading-relaxed overflow-x-auto max-h-48">
                    <code>{APPS_SCRIPT_REPLACE_SHEET_SNIPPET}</code>
                  </pre>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-[#e2e8f0] bg-[#f8fafc] flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isUploading}
                onClick={() => {
                  setPendingImport(null);
                  setScriptNeededError(null);
                  setCalcErrorBanner(null);
                }}
                className="min-h-[40px] rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] disabled:opacity-50 px-4 py-2 text-[13px] font-bold text-[#475569] cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isUploading}
                onClick={() => void handleConfirmUpload()}
                className="min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] disabled:opacity-60 px-4.5 py-2 text-[13px] font-bold text-white shadow-xs cursor-pointer"
              >
                {isUploading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang lưu dữ liệu...</span>
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" />
                    <span>
                      {pendingImport.kind === 'ban_chay'
                        ? 'Cập nhật mục Bán chạy 3 tháng'
                        : pendingImport.kind === 'ton_kho'
                        ? 'Cập nhật mục Sản phẩm bán chậm'
                        : 'Cập nhật báo cáo & Dán Sheet'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
