import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Loader2,
  Plus,
  SlidersHorizontal,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import {
  applyPerStaffTargetToDesc,
  BONUS_KPI_LINK_META,
  extractPerStaffTarget,
  formatMonthLabelVN,
  matchKpiRowToBonusTab,
  normalizeKpiChecklistRow,
  type BonusKpiLinkTab,
  type LiveKpiChecklistRow,
} from '../services/reportApi';

interface KpiTargetConfigModalProps {
  open: boolean;
  monthId: string;
  kpiChecklist: LiveKpiChecklistRow[];
  staffCount: number;
  isSaving?: boolean;
  highlightTab?: BonusKpiLinkTab | null;
  onClose: () => void;
  onSave: (nextChecklist: LiveKpiChecklistRow[]) => Promise<void> | void;
}

interface DraftTargetRow {
  row: LiveKpiChecklistRow;
  targetInput: string;
  targetDesc: string;
  title: string;
  linkedTab: BonusKpiLinkTab | null;
}

function inferUnitForKpiRow(title: string, linkedTab: BonusKpiLinkTab | null): string {
  if (linkedTab) return BONUS_KPI_LINK_META[linkedTab].defaultUnit;
  if (/đánh\s*giá|maps/i.test(title)) return 'đánh giá';
  if (/live/i.test(title)) return 'phiên';
  if (/feedback/i.test(title)) return 'Feedback';
  if (/check-?in/i.test(title)) return 'KH';
  return 'mục';
}

export const KpiTargetConfigModal: React.FC<KpiTargetConfigModalProps> = ({
  open,
  monthId,
  kpiChecklist,
  staffCount,
  isSaving = false,
  highlightTab = null,
  onClose,
  onSave,
}) => {
  const [drafts, setDrafts] = useState<DraftTargetRow[]>([]);

  useEffect(() => {
    if (!open) return;
    const rows = (kpiChecklist || []).map((raw) => {
      const norm = normalizeKpiChecklistRow(raw);
      const parsedTarget = extractPerStaffTarget(norm.targetDesc);
      const linkedTab = matchKpiRowToBonusTab(norm);
      return {
        row: norm,
        title: norm.title,
        targetDesc: norm.targetDesc,
        targetInput: parsedTarget !== null ? String(parsedTarget) : '',
        linkedTab,
      };
    });
    setDrafts(rows);
  }, [open, kpiChecklist]);

  if (!open) return null;

  const existingLinkedTabs = new Set<BonusKpiLinkTab>(
    drafts.map((d) => d.linkedTab).filter((t): t is BonusKpiLinkTab => Boolean(t))
  );

  const missingBonusTabs: BonusKpiLinkTab[] = (
    ['combo', 'bill', 'vntt', 'kpi', 'kpi_tiktok', 'vong_kieng', 'voucher_sn', 'thu_cu_moi'] as BonusKpiLinkTab[]
  ).filter((tab) => !existingLinkedTabs.has(tab));

  const handleUpdateTargetInput = (index: number, rawVal: string) => {
    setDrafts((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        const cleanNumStr = rawVal.replace(/[^\d.,]/g, '');
        const parsed = cleanNumStr ? Number(cleanNumStr.replace(',', '.')) : null;
        const validNum = parsed !== null && Number.isFinite(parsed) && parsed > 0 ? parsed : null;
        const unit = inferUnitForKpiRow(item.title, item.linkedTab);
        const nextDesc = applyPerStaffTargetToDesc(item.targetDesc, validNum, unit);
        return {
          ...item,
          targetInput: cleanNumStr,
          targetDesc: nextDesc,
        };
      })
    );
  };

  const handleUpdateDescInput = (index: number, nextDesc: string) => {
    setDrafts((prev) =>
      prev.map((item, idx) => {
        if (idx !== index) return item;
        const parsed = extractPerStaffTarget(nextDesc);
        return {
          ...item,
          targetDesc: nextDesc,
          targetInput: parsed !== null ? String(parsed) : '',
        };
      })
    );
  };

  const handleAddBonusKpiRow = (tab: BonusKpiLinkTab) => {
    const meta = BONUS_KPI_LINK_META[tab];
    const len = Math.max(1, staffCount || 5);
    const defaultNum = tab === 'vntt' ? 5 : tab === 'thu_cu_moi' ? 3 : 5;
    const newRow: LiveKpiChecklistRow = {
      id: meta.defaultRowId,
      title: meta.defaultTitle,
      targetDesc: `${defaultNum} ${meta.defaultUnit}/nv`,
      counts: Array.from({ length: len }, () => 0),
      total: 0,
      driveFolders: Array.from({ length: len }, () => null),
      driveCountMode: null,
    };
    setDrafts((prev) => [
      ...prev,
      {
        row: newRow,
        title: newRow.title,
        targetDesc: newRow.targetDesc,
        targetInput: String(defaultNum),
        linkedTab: tab,
      },
    ]);
  };

  const handleAddCustomRow = () => {
    const len = Math.max(1, staffCount || 5);
    const newRow: LiveKpiChecklistRow = {
      id: `kpi-custom-${Date.now()}`,
      title: 'Chỉ tiêu KPI mới',
      targetDesc: '5 mục/nv',
      counts: Array.from({ length: len }, () => 0),
      total: 0,
      driveFolders: Array.from({ length: len }, () => null),
      driveCountMode: null,
    };
    setDrafts((prev) => [
      ...prev,
      {
        row: newRow,
        title: newRow.title,
        targetDesc: newRow.targetDesc,
        targetInput: '5',
        linkedTab: null,
      },
    ]);
  };

  const handleRemoveRow = (index: number) => {
    setDrafts((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    const nextChecklist: LiveKpiChecklistRow[] = drafts
      .filter((d) => d.title.trim().length > 0)
      .map((d, idx) =>
        normalizeKpiChecklistRow({
          ...d.row,
          id: d.row.id || `kpi-${idx + 1}`,
          title: d.title.trim(),
          targetDesc: d.targetDesc.trim(),
        })
      );

    await onSave(nextChecklist);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0f172a]/50 backdrop-blur-[2px] p-0 sm:p-4"
      onClick={() => !isSaving && onClose()}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-3xl max-h-[92dvh] bg-white rounded-t-2xl sm:rounded-2xl border border-[#e2e8f0] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#e2e8f0] bg-[#f8fafc] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#eff6ff] border border-[#bfdbfe] text-[#2563eb] flex items-center justify-center shrink-0">
              <Target className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[15px] sm:text-[16.5px] font-extrabold text-[#0f172a] leading-tight">
                Cài đặt Target KPI ({formatMonthLabelVN(monthId)})
              </h3>
              <p className="text-[11.5px] sm:text-[12px] text-[#64748b] mt-0.5 leading-snug">
                Định mức/NV quyết định trạng thái <strong className="text-[#15803d]">Đạt</strong> ở Bảng KPI và thanh tiến độ trong toàn bộ Báo cáo thưởng.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            aria-label="Đóng"
            className="w-8 h-8 rounded-lg hover:bg-[#e2e8f0]/70 text-[#64748b] inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Scrollable KPI Target List */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2.5">
          {/* Quick add buttons for Bonus Report tabs that don't yet have a KPI row */}
          {missingBonusTabs.length > 0 && (
            <div className="rounded-xl border border-[#bfdbfe] bg-[#eff6ff]/70 p-2.5 sm:p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-[11.5px] sm:text-[12px] font-bold text-[#1e3a8a]">
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>Thêm nhanh chỉ tiêu KPI cho các mục Báo cáo thưởng chưa có target:</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {missingBonusTabs.map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => handleAddBonusKpiRow(tab)}
                    className="h-7 px-2.5 rounded-lg border border-[#93c5fd] bg-white hover:bg-[#dbeafe] text-[#1d4ed8] text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{BONUS_KPI_LINK_META[tab].tabLabel}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {drafts.map((item, idx) => {
            const parsedNum = extractPerStaffTarget(item.targetDesc);
            const isHighlighted = Boolean(highlightTab && item.linkedTab === highlightTab);
            const unit = inferUnitForKpiRow(item.title, item.linkedTab);

            return (
              <div
                key={`${item.row.id}-${idx}`}
                className={`rounded-xl border p-2.5 sm:p-3 space-y-2 transition-colors ${
                  isHighlighted
                    ? 'border-[#2563eb] bg-[#eff6ff]/60 ring-1 ring-[#2563eb]/20'
                    : 'border-[#e2e8f0] bg-white'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] font-extrabold text-[#64748b] tabular-nums">
                        #{idx + 1}
                      </span>
                      {item.linkedTab && (
                        <span className="inline-flex items-center rounded-md bg-[#dcfce7] border border-[#86efac] px-1.5 py-0.5 text-[10px] font-extrabold text-[#15803d]">
                          Liên kết: {BONUS_KPI_LINK_META[item.linkedTab].tabLabel}
                        </span>
                      )}
                      {parsedNum !== null ? (
                        <span className="inline-flex items-center gap-0.5 rounded-md bg-[#eff6ff] px-1.5 py-0.5 text-[10px] font-bold text-[#1d4ed8] tabular-nums">
                          <CheckCircle2 className="w-2.5 h-2.5" />
                          <span>Đạt khi ≥ {parsedNum} {unit}/NV</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-md bg-[#f1f5f9] px-1.5 py-0.5 text-[10px] font-semibold text-[#64748b]">
                          Chưa đặt mốc số
                        </span>
                      )}
                    </div>

                    <input
                      type="text"
                      value={item.title}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDrafts((prev) =>
                          prev.map((d, i) =>
                            i === idx
                              ? {
                                  ...d,
                                  title: val,
                                  linkedTab: matchKpiRowToBonusTab({
                                    id: d.row.id,
                                    title: val,
                                    targetDesc: d.targetDesc,
                                  }),
                                }
                              : d
                          )
                        );
                      }}
                      placeholder="Tên mục KPI..."
                      className="w-full h-8.5 rounded-lg border border-[#cbd5e1] bg-white px-2.5 text-[13px] font-bold text-[#0f172a] focus:border-[#2563eb] focus:outline-none"
                    />
                  </div>

                  {/* Dedicated Numeric Target / Staff Input */}
                  <div className="flex items-end gap-1.5 shrink-0">
                    <div className="w-[120px] sm:w-[130px]">
                      <label className="block text-[10.5px] font-bold text-[#475569] mb-1">
                        Target / NV ({unit})
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        inputMode="decimal"
                        value={item.targetInput}
                        onChange={(e) => handleUpdateTargetInput(idx, e.target.value)}
                        placeholder="Không đặt"
                        className="w-full h-8.5 rounded-lg border border-[#93c5fd] bg-[#f8fbff] px-2.5 text-center text-[14px] font-extrabold text-[#1d4ed8] tabular-nums focus:border-[#2563eb] focus:bg-white focus:outline-none"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemoveRow(idx)}
                      title="Xóa mục KPI này"
                      aria-label="Xóa mục KPI"
                      className="w-8.5 h-8.5 rounded-lg border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[#e11d48] inline-flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Full Display Description synced with numeric Target */}
                <div>
                  <label className="block text-[10.5px] font-semibold text-[#64748b] mb-0.5">
                    Mô tả hiển thị cột Chỉ tiêu
                  </label>
                  <input
                    type="text"
                    value={item.targetDesc}
                    onChange={(e) => handleUpdateDescInput(idx, e.target.value)}
                    placeholder={`VD: 10 ${unit}/nv`}
                    className="w-full h-8 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] px-2.5 text-[12px] text-[#334155] focus:border-[#2563eb] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>
            );
          })}

          <button
            type="button"
            onClick={handleAddCustomRow}
            className="w-full h-9 rounded-xl border border-dashed border-[#cbd5e1] bg-[#f8fafc] hover:bg-[#eff6ff] hover:border-[#93c5fd] text-[#475569] hover:text-[#2563eb] text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Thêm chỉ tiêu KPI khác</span>
          </button>
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-5 py-3 border-t border-[#e2e8f0] bg-[#f8fafc] flex items-center justify-between gap-2 shrink-0 pb-[calc(12px+env(safe-area-inset-bottom))] sm:pb-3">
          <span className="hidden sm:inline text-[11.5px] text-[#64748b]">
            Để trống ô Target nếu mục không tính mốc Đạt/Chưa đạt.
          </span>
          <div className="flex items-center gap-2 ml-auto w-full sm:w-auto">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="flex-1 sm:flex-initial h-9.5 px-4 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] text-[#475569] text-[13px] font-bold cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="flex-1 sm:flex-initial h-9.5 px-5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 text-white text-[13px] font-extrabold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>{isSaving ? 'Đang lưu...' : 'Lưu Target KPI'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
