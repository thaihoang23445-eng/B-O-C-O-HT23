import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import type { OrderRecord } from '../types/order';
import { BONUS_STAFF_LIST } from '../data/bonusReportData';
import {
  fetchOrdersFromSheet,
  formatDateVN,
  formatVND,
  parseVNDInput,
} from '../services/sheetsApi';
import {
  parseSpreadsheetFile,
  type ParsedSpreadsheetResult,
} from '../services/sheetImportApi';
import {
  appendImportedOrdersToSheet,
  extractOrdersFromRawRows,
  type ImportedOrderDraft,
} from '../services/orderImportApi';

interface OrderDataImportModalProps {
  isOpen: boolean;
  existingOrders: OrderRecord[];
  staffList: string[];
  onClose: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  onAfterImport: () => Promise<void>;
}

export const OrderDataImportModal: React.FC<OrderDataImportModalProps> = ({
  isOpen,
  existingOrders,
  staffList,
  onClose,
  onSuccess,
  onError,
  onAfterImport,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [fileName, setFileName] = useState<string | null>(null);
  const [parsedSheet, setParsedSheet] = useState<ParsedSpreadsheetResult | null>(null);
  const [drafts, setDrafts] = useState<ImportedOrderDraft[]>([]);
  const [isParsing, setIsParsing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressText, setProgressText] = useState('');

  const [liveOrders, setLiveOrders] = useState<OrderRecord[] | null>(null);

  const allStaffOptions = useMemo(() => {
    const set = new Set<string>([...BONUS_STAFF_LIST, ...staffList]);
    return Array.from(set).filter(Boolean).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [staffList]);

  if (!isOpen) return null;

  const selectedDrafts = drafts.filter((d) => d.selected);
  const newCount = drafts.filter((d) => !d.isDuplicate).length;
  const duplicateDrafts = drafts.filter((d) => d.isDuplicate);
  const dupCount = duplicateDrafts.length;
  const allSelected = drafts.length > 0 && selectedDrafts.length === drafts.length;

  const resetState = () => {
    setFileName(null);
    setParsedSheet(null);
    setDrafts([]);
    setLiveOrders(null);
    setProgressPct(0);
    setProgressText('');
  };

  const handleClose = () => {
    if (isSubmitting) return;
    resetState();
    onClose();
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setIsParsing(true);
    setProgressPct(0);
    setProgressText('');

    try {
      const [parsed, freshResult] = await Promise.all([
        parseSpreadsheetFile(file),
        fetchOrdersFromSheet().catch(() => null),
      ]);
      const latestExisting = freshResult ? freshResult.orders : existingOrders;
      setLiveOrders(latestExisting);
      const extracted = extractOrdersFromRawRows(parsed.rows, latestExisting);
      setFileName(file.name);
      setParsedSheet(parsed);
      setDrafts(extracted);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Không thể đọc file đính kèm. Vui lòng chọn file Excel (.xlsx, .xls) hoặc CSV hợp lệ.';
      onError(msg);
    } finally {
      setIsParsing(false);
    }
  };

  const updateDraft = (tempId: string, patch: Partial<ImportedOrderDraft>) => {
    setDrafts((prev) => prev.map((d) => (d.tempId === tempId ? { ...d, ...patch } : d)));
  };

  const toggleSelectAll = (checked: boolean) => {
    setDrafts((prev) => prev.map((d) => ({ ...d, selected: checked })));
  };

  const handleConfirmImport = async () => {
    if (!parsedSheet || selectedDrafts.length === 0 || isSubmitting) return;
    setIsSubmitting(true);
    setProgressPct(8);
    setProgressText(`Đang nhập ${selectedDrafts.length} đơn vào sheet "ĐẶT HÀNG"...`);

    try {
      const refOrders = liveOrders ?? existingOrders;
      const maxStt = refOrders.reduce((max, o) => (o.stt > max ? o.stt : max), 0);
      const syncRes = await appendImportedOrdersToSheet(
        selectedDrafts,
        maxStt + 1,
        (pct, text) => {
          setProgressPct(pct);
          setProgressText(text);
        }
      );

      setProgressPct(100);
      setProgressText('Đang tải lại bảng theo dõi chi tiết...');
      await onAfterImport();

      resetState();
      onClose();
      const parts: string[] = [];
      if (syncRes.insertedCount > 0) {
        parts.push(`đã thêm mới ${syncRes.insertedCount} đơn vào sheet "ĐẶT HÀNG"`);
      }
      if (syncRes.updatedCount > 0) {
        parts.push(`đã cập nhật ${syncRes.updatedCount} đơn trong sheet "ĐẶT HÀNG"`);
      }
      const msg = parts.join(' & ') || 'Đã đồng bộ dữ liệu thành công';
      onSuccess(msg.charAt(0).toUpperCase() + msg.slice(1) + ' và cập nhật bảng theo dõi.');
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Đã xảy ra lỗi khi đồng bộ dữ liệu lên Google Sheets.';
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Nhập dữ liệu đơn đặt hàng"
    >
      <div className="w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#e2e8f0] bg-[#f8fafc] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-[#243b70] text-white shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-[16px] md:text-[18px] font-extrabold text-[#0f172a] leading-tight">
                Nhập dữ liệu đặt hàng từ file
              </h2>
              <p className="text-[12px] md:text-[13px] text-[#64748b] truncate">
                Đọc file Excel/CSV → Tự động gộp mã hàng & nhập thẳng vào bảng theo dõi và sheet{' '}
                <strong>ĐẶT HÀNG</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleClose}
            aria-label="Đóng"
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:bg-[#e2e8f0] hover:text-[#0f172a] disabled:opacity-40 cursor-pointer shrink-0"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv,.ods"
            className="hidden"
            onChange={(e) => void handleFileChange(e)}
          />

          {/* File Picker Dropzone */}
          <div className="rounded-2xl border-2 border-dashed border-[#bfd0ee] bg-[#f4f8ff] p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <span className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-white border border-[#dce6f7] text-[#243b70] shadow-xs shrink-0">
                {isParsing ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <Upload className="w-5 h-5" />
                )}
              </span>
              <div className="min-w-0 text-center sm:text-left">
                <p className="text-[13.5px] md:text-[15px] font-bold text-[#0f172a] truncate">
                  {fileName ? `Đã chọn: ${fileName}` : 'Chọn file Bảng kê đặt hàng (Excel / CSV)'}
                </p>
                <p className="text-[12px] text-[#64748b] mt-0.5">
                  {parsedSheet
                    ? `${parsedSheet.rowCount.toLocaleString('vi-VN')} dòng × ${parsedSheet.colCount} cột · Nhận diện ${drafts.length} đơn đặt hàng`
                    : 'Hỗ trợ .xlsx, .xls, .csv — tự động gộp nhiều mã hàng cùng phiếu đặt'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={isParsing || isSubmitting}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] active:scale-[0.98] disabled:opacity-60 px-4 py-2 text-[13px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" />
              <span>{fileName ? 'Chọn file khác' : 'Đính kèm file'}</span>
            </button>
          </div>

          {/* Parsed Summary + Mapped Orders Table */}
          {parsedSheet && (
            <>
              {drafts.length === 0 ? (
                <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-4 text-center text-[13px] text-[#475569]">
                  File đã đọc thành công ({parsedSheet.rowCount} dòng) nhưng chưa nhận diện được dòng đơn hàng nào để nhập vào sheet <strong>ĐẶT HÀNG</strong>. Vui lòng kiểm tra lại đúng file Bảng kê đặt hàng.
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-[13.5px] md:text-[15px] font-bold text-[#0f172a]">
                        Danh sách đơn nhận diện từ file ({drafts.length} đơn)
                      </h3>
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#dcfce7] px-2.5 py-0.5 text-[11.5px] font-bold text-[#15803d]">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {newCount} đơn mới
                      </span>
                      {dupCount > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#fef3c7] border border-[#fde68a] px-2.5 py-0.5 text-[11.5px] font-bold text-[#b45309]">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          {dupCount} đơn / SP đã nhập trước đó
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {dupCount > 0 && !allSelected && (
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => toggleSelectAll(true)}
                          className="rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] px-2.5 py-1 text-[11.5px] font-bold text-[#243b70] cursor-pointer"
                        >
                          Chọn tất cả ({drafts.length} đơn) để cập nhật sang ĐẶT HÀNG
                        </button>
                      )}
                      <p className="text-[11.5px] text-[#64748b]">
                        Chỉnh nhanh Nhân viên / Loại đơn / Tổng tiền trước khi lưu
                      </p>
                    </div>
                  </div>

                  {dupCount > 0 && (
                    <div
                      role="alert"
                      className="rounded-xl border border-[#f59e0b]/60 bg-[#fffbeb] px-4 py-3 text-[#92400e] space-y-2"
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle className="w-5 h-5 text-[#d97706] shrink-0 mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] md:text-[14px] font-extrabold text-[#92400e]">
                            Cảnh báo: Phát hiện {dupCount} đơn / sản phẩm trong file đã được nhập bên mục Theo dõi
                          </p>
                          <p className="text-[12px] text-[#b45309] mt-0.5">
                            Các dòng bị trùng đã được tự động bỏ chọn để tránh nhập lặp. Tích chọn lại nếu bạn muốn cập nhật đè lên dòng cũ.
                          </p>
                        </div>
                      </div>

                      <div className="max-h-32 overflow-y-auto rounded-lg border border-[#fde68a] bg-white/85 divide-y divide-[#fef3c7] text-[11.5px] md:text-[12px]">
                        {duplicateDrafts.map((dup) => (
                          <div
                            key={`warn-${dup.tempId}`}
                            className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
                          >
                            <div className="flex items-center gap-2 flex-wrap min-w-0">
                              <span className="inline-flex items-center rounded-md bg-[#fef3c7] px-1.5 py-0.5 text-[10.5px] font-bold text-[#b45309] shrink-0">
                                {dup.duplicateReason === 'san_pham'
                                  ? 'Trùng sản phẩm'
                                  : 'Trùng mã phiếu'}
                              </span>
                              <span className="font-mono-code font-bold text-[#243b70]">
                                {dup.maDon || dup.existingOrder?.maDon || 'Không mã'}
                              </span>
                              <span className="font-semibold text-[#0f172a]">
                                {dup.khachHang || '—'}
                              </span>
                              <span className="text-[#475569] truncate">
                                SP:{' '}
                                <strong className="text-[#b45309]">
                                  {dup.matchedProductCodes && dup.matchedProductCodes.length > 0
                                    ? dup.matchedProductCodes.join(', ')
                                    : dup.maHang || '—'}
                                </strong>
                              </span>
                            </div>
                            {dup.existingOrder && (
                              <span className="text-[11px] text-[#64748b] tabular-nums shrink-0">
                                Đã có ngày {formatDateVN(dup.existingOrder.ngayLap)}
                                {dup.existingOrder.maDon && dup.duplicateReason === 'san_pham'
                                  ? ` · ${dup.existingOrder.maDon}`
                                  : ''}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="rounded-xl border border-[#e2e8f0] overflow-x-auto">
                    <table className="w-full min-w-[820px] text-left border-collapse text-[12px]">
                      <thead>
                        <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] font-bold uppercase text-[#475569]">
                          <th className="py-2.5 px-2.5 text-center w-10">
                            <input
                              type="checkbox"
                              checked={allSelected}
                              disabled={isSubmitting || drafts.length === 0}
                              onChange={(e) => toggleSelectAll(e.target.checked)}
                              title="Chọn / bỏ chọn tất cả"
                              className="w-4 h-4 rounded border-[#cbd5e1] text-[#243b70] cursor-pointer"
                            />
                          </th>
                          <th className="py-2.5 px-2.5">Mã đơn & Ngày</th>
                          <th className="py-2.5 px-2.5">Khách hàng</th>
                          <th className="py-2.5 px-2.5">Mã hàng (SL)</th>
                          <th className="py-2.5 px-2.5 w-[155px]">Nhân viên</th>
                          <th className="py-2.5 px-2.5 w-[108px]">Loại đơn</th>
                          <th className="py-2.5 px-2.5 text-right w-[130px]">Tổng tiền</th>
                          <th className="py-2.5 px-2.5 text-center w-[105px]">Trạng thái</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#eef2f6]">
                        {drafts.map((d) => (
                          <tr
                            key={d.tempId}
                            className={
                              d.isDuplicate
                                ? d.selected
                                  ? 'bg-[#fffbeb]'
                                  : 'bg-[#fffbeb]/60 opacity-80'
                                : d.selected
                                ? 'bg-white'
                                : 'bg-[#f8fafc]/80 opacity-65'
                            }
                          >
                            <td className="py-2 px-2.5 text-center align-middle">
                              <input
                                type="checkbox"
                                checked={d.selected}
                                disabled={isSubmitting}
                                onChange={(e) =>
                                  updateDraft(d.tempId, { selected: e.target.checked })
                                }
                                className="w-4 h-4 rounded border-[#cbd5e1] text-[#243b70] cursor-pointer"
                              />
                            </td>
                            <td className="py-2 px-2.5 align-middle">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-[#243b70]">{d.maDon || '—'}</span>
                                {d.isDuplicate && (
                                  <AlertTriangle
                                    className="w-3.5 h-3.5 text-[#d97706] shrink-0"
                                    aria-label="Đã có trong mục Theo dõi"
                                  />
                                )}
                              </div>
                              <div className="text-[11px] text-[#64748b] tabular-nums">
                                Lập: {formatDateVN(d.ngayLap)}
                                {d.ngayHen ? ` · Hẹn: ${formatDateVN(d.ngayHen)}` : ''}
                              </div>
                            </td>
                            <td className="py-2 px-2.5 align-middle font-semibold text-[#0f172a]">
                              {d.khachHang || '—'}
                            </td>
                            <td className="py-2 px-2.5 align-middle">
                              <div className="font-semibold text-[#334155]">{d.maHang || '—'}</div>
                              <div className="text-[11px] text-[#64748b]">SL: {d.soLuong}</div>
                              {d.isDuplicate && (
                                <div className="mt-0.5 text-[10.5px] font-semibold text-[#b45309]">
                                  {d.matchedProductCodes && d.matchedProductCodes.length > 0
                                    ? `Đã nhập SP: ${d.matchedProductCodes.join(', ')}`
                                    : `Trùng mã phiếu${
                                        d.existingOrder?.ngayLap
                                          ? ` (${formatDateVN(d.existingOrder.ngayLap)})`
                                          : ''
                                      }`}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-2.5 align-middle">
                              <select
                                value={d.nhanVien}
                                disabled={isSubmitting}
                                onChange={(e) =>
                                  updateDraft(d.tempId, { nhanVien: e.target.value })
                                }
                                className={`w-full rounded-lg border px-2 py-1 text-[12px] font-medium bg-white ${
                                  !d.nhanVien && d.selected
                                    ? 'border-[#f59e0b] bg-[#fffbeb] text-[#92400e]'
                                    : 'border-[#cbd5e1] text-[#0f172a]'
                                }`}
                              >
                                <option value="">— Chọn NV —</option>
                                {d.nhanVien && !allStaffOptions.includes(d.nhanVien) && (
                                  <option value={d.nhanVien}>{d.nhanVien}</option>
                                )}
                                {allStaffOptions.map((st) => (
                                  <option key={st} value={st}>
                                    {st}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 px-2.5 align-middle">
                              <select
                                value={d.loaiDon}
                                disabled={isSubmitting}
                                onChange={(e) =>
                                  updateDraft(d.tempId, { loaiDon: e.target.value })
                                }
                                className="w-full rounded-lg border border-[#cbd5e1] bg-white px-2 py-1 text-[12px] font-medium text-[#0f172a]"
                              >
                                <option value="Đặt mới">Đặt mới</option>
                                <option value="Lấy quầy">Lấy quầy</option>
                                <option value="Sửa / Bảo hành">Sửa / Bảo hành</option>
                              </select>
                            </td>
                            <td className="py-2 px-2.5 align-middle text-right">
                              <input
                                type="text"
                                inputMode="numeric"
                                disabled={isSubmitting}
                                value={d.tongTien ? d.tongTien.toLocaleString('vi-VN') : ''}
                                onChange={(e) =>
                                  updateDraft(d.tempId, {
                                    tongTien: parseVNDInput(e.target.value),
                                  })
                                }
                                className="w-full rounded-lg border border-[#cbd5e1] bg-white px-2 py-1 text-right text-[12px] font-bold text-[#243b70] tabular-nums"
                              />
                              {d.tongDuTinhRaw > 0 && d.tongDuTinhRaw !== d.tongTien && (
                                <div className="text-[10px] text-[#64748b] tabular-nums mt-0.5">
                                  Dự tính: {formatVND(d.tongDuTinhRaw)}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-2.5 align-middle text-center">
                              {d.isDuplicate ? (
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                                    d.selected
                                      ? 'bg-[#dbeafe] text-[#1d4ed8]'
                                      : 'bg-[#fef3c7] text-[#b45309]'
                                  }`}
                                >
                                  {d.selected
                                    ? 'Cập nhật'
                                    : d.duplicateReason === 'san_pham'
                                    ? 'Trùng SP'
                                    : 'Trùng mã'}
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded-full bg-[#dcfce7] px-2 py-0.5 text-[10.5px] font-bold text-[#15803d]">
                                  Đơn mới
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}

          {/* Upload Progress */}
          {isSubmitting && (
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

        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#e2e8f0] bg-[#f8fafc] flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleClose}
            className="min-h-[40px] rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] disabled:opacity-50 px-4 py-2 text-[13px] font-bold text-[#475569] cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={!parsedSheet || selectedDrafts.length === 0 || isSubmitting}
            onClick={() => void handleConfirmImport()}
            className="min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] disabled:opacity-50 px-4.5 py-2 text-[13px] font-bold text-white shadow-xs cursor-pointer"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Đang đồng bộ...</span>
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" />
                <span>
                  {selectedDrafts.length > 0
                    ? `Nhập ${selectedDrafts.length} đơn vào ĐẶT HÀNG`
                    : 'Chưa chọn đơn nào'}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
