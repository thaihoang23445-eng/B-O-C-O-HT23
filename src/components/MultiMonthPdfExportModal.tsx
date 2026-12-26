import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, FileDown, Loader2, X } from 'lucide-react';
import {
  formatMonthLabelVN,
  getCurrentMonthIdVN,
  isAllowedReportMonthId,
  MIN_REPORT_MONTH_ID,
} from '../services/reportApi';

interface MultiMonthPdfExportModalProps {
  open: boolean;
  activeMonthId: string;
  availableMonths: string[];
  isExporting: boolean;
  onClose: () => void;
  onConfirmExport: (monthId: string) => Promise<void> | void;
}

export const MultiMonthPdfExportModal: React.FC<MultiMonthPdfExportModalProps> = ({
  open,
  activeMonthId,
  availableMonths,
  isExporting,
  onClose,
  onConfirmExport,
}) => {
  const currentMonthId = useMemo(() => getCurrentMonthIdVN(), []);
  const [selectedMonthId, setSelectedMonthId] = useState<string>(activeMonthId);

  useEffect(() => {
    if (open) {
      setSelectedMonthId(activeMonthId);
    }
  }, [open, activeMonthId]);

  const sortedOptions = useMemo(() => {
    const set = new Set<string>([currentMonthId, activeMonthId, ...availableMonths]);
    // Also offer up to 3 immediately preceding months so user can easily check/export past months
    const [cy, cm] = currentMonthId.split('-').map(Number);
    for (let offset = 1; offset <= 3; offset++) {
      let y = cy;
      let m = cm - offset;
      while (m <= 0) {
        m += 12;
        y -= 1;
      }
      if (y >= 2024) {
        set.add(`${y}-${String(m).padStart(2, '0')}`);
      }
    }
    return Array.from(set)
      .filter(isAllowedReportMonthId)
      .sort((a, b) => b.localeCompare(a));
  }, [availableMonths, activeMonthId, currentMonthId]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Chọn tháng xuất PDF"
    >
      <div className="w-full max-w-md rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#e2e8f0] bg-[#f8fafc] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#2563eb] text-white shrink-0">
              <FileDown className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-[15.5px] font-extrabold text-[#0f172a] leading-tight">
                Xuất PDF Báo cáo theo tháng
              </h3>
              <p className="text-[12px] text-[#64748b] truncate">
                Chọn tháng hiện tại hoặc các tháng trước đó đã lưu
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            aria-label="Đóng"
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:bg-[#e2e8f0] hover:text-[#0f172a] cursor-pointer shrink-0"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-2">
            <label className="block text-[12px] font-bold uppercase tracking-[0.04em] text-[#475569]">
              Chọn tháng cần xuất PDF
            </label>
            <div className="max-h-60 overflow-y-auto space-y-1.5 pr-0.5">
              {sortedOptions.map((mId) => {
                const isSelected = selectedMonthId === mId;
                const isCurrent = mId === currentMonthId;
                const hasArchivedData = availableMonths.includes(mId);
                return (
                  <button
                    key={mId}
                    type="button"
                    disabled={isExporting}
                    onClick={() => setSelectedMonthId(mId)}
                    className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#eff6ff] border-[#2563eb] ring-1 ring-[#2563eb]/25'
                        : 'bg-white border-[#e2e8f0] hover:bg-[#f8fafc]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Calendar
                        className={`w-4 h-4 shrink-0 ${
                          isSelected ? 'text-[#2563eb]' : 'text-[#64748b]'
                        }`}
                      />
                      <span className="text-[13.5px] font-bold text-[#0f172a]">
                        {formatMonthLabelVN(mId)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isCurrent && (
                        <span className="rounded-md bg-[#dcfce7] px-2 py-0.5 text-[10.5px] font-bold text-[#15803d]">
                          Hiện tại
                        </span>
                      )}
                      {!isCurrent && hasArchivedData && (
                        <span className="rounded-md bg-[#eff6ff] px-2 py-0.5 text-[10.5px] font-bold text-[#1d4ed8]">
                          Đã lưu
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-2 border-t border-[#eef2f6]">
            <label
              htmlFor="custom-pdf-month-input"
              className="block text-[11.5px] font-semibold text-[#64748b] mb-1.5"
            >
              Hoặc chọn tháng bất kỳ khác:
            </label>
            <input
              id="custom-pdf-month-input"
              type="month"
              min={MIN_REPORT_MONTH_ID}
              max="2035-12"
              value={selectedMonthId}
              disabled={isExporting}
              onChange={(e) => {
                if (isAllowedReportMonthId(e.target.value)) {
                  setSelectedMonthId(e.target.value);
                }
              }}
              className="w-full h-10 rounded-xl border border-[#cbd5e1] bg-white px-3 text-[13.5px] font-bold text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
            />
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-[#e2e8f0] bg-[#f8fafc] flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            className="min-h-[40px] rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] px-4 py-2 text-[13px] font-bold text-[#475569] cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={isExporting || !isAllowedReportMonthId(selectedMonthId)}
            onClick={() => void onConfirmExport(selectedMonthId)}
            className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 px-4.5 py-2 text-[13px] font-bold text-white shadow-xs cursor-pointer"
          >
            {isExporting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Đang xuất PDF...</span>
              </>
            ) : (
              <>
                <FileDown className="w-4 h-4" />
                <span>Xuất PDF {formatMonthLabelVN(selectedMonthId)}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
