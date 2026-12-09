import React, { useEffect, useMemo, useState } from 'react';
import { CalendarRange, Check, Plus, RotateCcw, SlidersHorizontal, Trash2, Users, X } from 'lucide-react';
import { formatVND } from '../services/sheetsApi';
import {
  formatMonthLabelVN,
  getDaysInMonth,
  type HT23ReportData,
  type LiveWeeklyTarget,
} from '../services/reportApi';

interface SummaryTargetConfigModalProps {
  open: boolean;
  reportData: HT23ReportData;
  isSaving?: boolean;
  onClose: () => void;
  onSave: (payload: {
    storeMonthTarget: number;
    staffTargets: Array<{ name: string; monthTarget: number }>;
    weeklyTargets: Array<{
      label: string;
      startDay: number;
      endDay: number;
      target: number;
    }>;
  }) => Promise<void> | void;
}

interface DraftWeekItem {
  id: number;
  label: string;
  startDay: number;
  endDay: number;
  targetText: string;
}

function parseMoneyInput(val: string): number {
  const digits = val.replace(/[^\d]/g, '');
  if (!digits) return 0;
  const num = Number(digits);
  return Number.isFinite(num) ? Math.min(1_000_000_000_000, Math.max(0, num)) : 0;
}

function formatNumberInput(num: number): string {
  if (!Number.isFinite(num) || num <= 0) return '0';
  return Math.round(num).toLocaleString('vi-VN');
}

export const SummaryTargetConfigModal: React.FC<SummaryTargetConfigModalProps> = ({
  open,
  reportData,
  isSaving = false,
  onClose,
  onSave,
}) => {
  const daysInMonth = useMemo(
    () => getDaysInMonth(reportData.year, reportData.month),
    [reportData.year, reportData.month]
  );

  const [storeTargetText, setStoreTargetText] = useState('0');
  const [staffDrafts, setStaffDrafts] = useState<
    Array<{ name: string; dotColor: string; targetText: string }>
  >([]);
  const [weekDrafts, setWeekDrafts] = useState<DraftWeekItem[]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStoreTargetText(formatNumberInput(reportData.storeMonthTarget));
    setStaffDrafts(
      reportData.staff.map((s) => ({
        name: s.name,
        dotColor: s.dotColor,
        targetText: formatNumberInput(s.monthTarget),
      }))
    );
    setWeekDrafts(
      reportData.weeklyTargets.map((w: LiveWeeklyTarget, idx: number) => ({
        id: idx + 1,
        label: w.label || `TUẦN ${idx + 1}`,
        startDay: Math.min(daysInMonth, Math.max(1, w.startDay || 1)),
        endDay: Math.min(daysInMonth, Math.max(w.startDay || 1, w.endDay || daysInMonth)),
        targetText: formatNumberInput(w.target),
      }))
    );
    setValidationError(null);
  }, [open, reportData, daysInMonth]);

  const storeTargetNum = useMemo(() => parseMoneyInput(storeTargetText), [storeTargetText]);
  const staffTargetSum = useMemo(
    () => staffDrafts.reduce((s, st) => s + parseMoneyInput(st.targetText), 0),
    [staffDrafts]
  );
  const weekTargetSum = useMemo(
    () => weekDrafts.reduce((s, w) => s + parseMoneyInput(w.targetText), 0),
    [weekDrafts]
  );

  if (!open) return null;

  const handleSplitEvenToStaff = () => {
    if (staffDrafts.length === 0) return;
    const per = Math.floor(storeTargetNum / staffDrafts.length);
    const remainder = storeTargetNum - per * staffDrafts.length;
    setStaffDrafts((prev) =>
      prev.map((s, idx) => ({
        ...s,
        targetText: formatNumberInput(idx === 0 ? per + remainder : per),
      }))
    );
  };

  const handleUseStaffSumAsStore = () => {
    setStoreTargetText(formatNumberInput(staffTargetSum));
  };

  const handleResetStandardWeeks = () => {
    const baseQuarter = Math.round(storeTargetNum / 4);
    const ranges: Array<[number, number]> = [
      [1, Math.min(7, daysInMonth)],
      [Math.min(8, daysInMonth), Math.min(14, daysInMonth)],
      [Math.min(15, daysInMonth), Math.min(21, daysInMonth)],
      [Math.min(22, daysInMonth), daysInMonth],
    ];
    setWeekDrafts(
      ranges.map(([s, e], idx) => ({
        id: idx + 1,
        label: `TUẦN ${idx + 1}`,
        startDay: s,
        endDay: e,
        targetText: formatNumberInput(
          idx === 3 ? Math.max(0, storeTargetNum - baseQuarter * 3) : baseQuarter
        ),
      }))
    );
  };

  const handleAddWeek = () => {
    if (weekDrafts.length >= 6) return;
    const last = weekDrafts[weekDrafts.length - 1];
    const nextStart = last ? Math.min(daysInMonth, last.endDay + 1) : 1;
    setWeekDrafts((prev) => [
      ...prev,
      {
        id: prev.length + 1,
        label: `TUẦN ${prev.length + 1}`,
        startDay: nextStart,
        endDay: daysInMonth,
        targetText: '0',
      },
    ]);
  };

  const handleRemoveWeek = (idx: number) => {
    if (weekDrafts.length <= 1) return;
    setWeekDrafts((prev) => prev.filter((_, i) => i !== idx));
  };

  const getSalesInRange = (startDay: number, endDay: number): number => {
    let total = 0;
    for (let d = startDay; d <= endDay; d++) {
      total += reportData.dailySales[d - 1]?.sales || 0;
    }
    return total;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    if (weekDrafts.length === 0) {
      setValidationError('Phải có ít nhất 1 tuần trong tháng.');
      return;
    }

    for (let i = 0; i < weekDrafts.length; i++) {
      const w = weekDrafts[i];
      if (!w.label.trim()) {
        setValidationError(`Tên tuần thứ ${i + 1} không được để trống.`);
        return;
      }
      if (w.startDay < 1 || w.startDay > daysInMonth || w.endDay < w.startDay || w.endDay > daysInMonth) {
        setValidationError(
          `${w.label}: khoảng ngày không hợp lệ (Từ ngày phải nhỏ hơn hoặc bằng Đến ngày, trong phạm vi 1–${daysInMonth}).`
        );
        return;
      }
    }

    await onSave({
      storeMonthTarget: storeTargetNum,
      staffTargets: staffDrafts.map((s) => ({
        name: s.name,
        monthTarget: parseMoneyInput(s.targetText),
      })),
      weeklyTargets: weekDrafts.map((w) => ({
        label: w.label.trim(),
        startDay: w.startDay,
        endDay: w.endDay,
        target: parseMoneyInput(w.targetText),
      })),
    });
  };

  const dayOptions = Array.from({ length: daysInMonth }, (_, i) => i + 1);
  const mmPad = String(reportData.month).padStart(2, '0');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-2.5 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Cấu hình Target & Tuần"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl bg-white border border-[#e2e8f0] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#e2e8f0] bg-[#f8fafc] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#243b70] text-white shrink-0">
              <SlidersHorizontal className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-[15px] sm:text-[17px] font-extrabold text-[#0f172a] leading-tight">
                Chỉnh sửa Target &amp; Khoảng ngày Tuần
              </h3>
              <p className="text-[11.5px] sm:text-[12.5px] text-[#64748b] truncate">
                {formatMonthLabelVN(reportData.monthId)} · Quyền Quản trị viên (Admin)
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            aria-label="Đóng"
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:bg-[#e2e8f0] hover:text-[#0f172a] cursor-pointer shrink-0"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-5 overflow-y-auto">
          {validationError && (
            <div className="rounded-xl border border-[#fecdd3] bg-[#fff1f2] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#be123c]">
              {validationError}
            </div>
          )}

          {/* 1. Target tổng cửa hàng */}
          <div className="rounded-xl border border-[#dbeafe] bg-[#f8fbff] p-3.5 sm:p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="store-month-target-input"
                className="text-[12px] sm:text-[13px] font-extrabold uppercase tracking-[0.04em] text-[#1e3a8a]"
              >
                1. Target tổng cửa hàng ({formatMonthLabelVN(reportData.monthId)})
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSplitEvenToStaff}
                  className="rounded-lg border border-[#bfdbfe] bg-white hover:bg-[#eff6ff] px-2.5 py-1 text-[11px] font-bold text-[#1d4ed8] cursor-pointer"
                >
                  Chia đều cho {staffDrafts.length} NV
                </button>
                <button
                  type="button"
                  onClick={handleUseStaffSumAsStore}
                  className="rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] px-2.5 py-1 text-[11px] font-bold text-[#475569] cursor-pointer"
                >
                  Lấy tổng NV
                </button>
              </div>
            </div>
            <div className="relative">
              <input
                id="store-month-target-input"
                type="text"
                inputMode="numeric"
                value={storeTargetText}
                onChange={(e) => {
                  const num = parseMoneyInput(e.target.value);
                  setStoreTargetText(formatNumberInput(num));
                }}
                className="w-full h-11 rounded-xl border border-[#cbd5e1] bg-white px-3.5 pr-10 text-[16px] sm:text-[18px] font-extrabold text-[#243b70] tabular-nums focus:border-[#243b70] focus:outline-none"
              />
              <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[13px] font-bold text-[#64748b]">
                đ
              </span>
            </div>
          </div>

          {/* 2. Target cá nhân */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[#243b70]" />
                <h4 className="text-[12.5px] sm:text-[13.5px] font-extrabold uppercase tracking-[0.04em] text-[#0f172a]">
                  2. Target cá nhân từng nhân viên
                </h4>
              </div>
              <span
                className={`text-[11.5px] font-bold tabular-nums ${
                  Math.abs(staffTargetSum - storeTargetNum) < 1000
                    ? 'text-[#15803d]'
                    : 'text-[#b45309]'
                }`}
              >
                Tổng NV: {formatVND(staffTargetSum)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {staffDrafts.map((st, idx) => (
                <div
                  key={st.name}
                  className="rounded-xl border border-[#e2e8f0] bg-[#fcfdff] px-3 py-2.5 flex items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: st.dotColor }}
                    />
                    <span className="text-[13px] font-bold text-[#0f172a] truncate">
                      {st.name}
                    </span>
                  </div>
                  <div className="relative w-36 sm:w-40 shrink-0">
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label={`Target tháng của ${st.name}`}
                      value={st.targetText}
                      onChange={(e) => {
                        const num = parseMoneyInput(e.target.value);
                        setStaffDrafts((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, targetText: formatNumberInput(num) } : item
                          )
                        );
                      }}
                      className="w-full h-9 rounded-lg border border-[#cbd5e1] bg-white px-2.5 pr-6 text-right text-[13.5px] font-bold text-[#243b70] tabular-nums focus:border-[#243b70] focus:outline-none"
                    />
                    <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-[#64748b]">
                      đ
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 3. Target tuần & Khoảng ngày của từng tuần */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <CalendarRange className="w-4 h-4 text-[#243b70]" />
                <h4 className="text-[12.5px] sm:text-[13.5px] font-extrabold uppercase tracking-[0.04em] text-[#0f172a]">
                  3. Target tuần &amp; Khoảng ngày tính doanh số
                </h4>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`text-[11.5px] font-bold tabular-nums ${
                    Math.abs(weekTargetSum - storeTargetNum) < 1000
                      ? 'text-[#15803d]'
                      : 'text-[#b45309]'
                  }`}
                >
                  Tổng tuần: {formatVND(weekTargetSum)}
                </span>
                <button
                  type="button"
                  onClick={handleResetStandardWeeks}
                  title="Chia lại 4 tuần mặc định"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] px-2 py-1 text-[11px] font-bold text-[#475569] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>4 tuần chuẩn</span>
                </button>
                {weekDrafts.length < 6 && (
                  <button
                    type="button"
                    onClick={handleAddWeek}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#eff6ff] border border-[#bfdbfe] hover:bg-[#dbeafe] px-2 py-1 text-[11px] font-bold text-[#1d4ed8] cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Thêm tuần</span>
                  </button>
                )}
              </div>
            </div>

            <p className="text-[11.5px] text-[#64748b]">
              Chọn rõ <strong>Từ ngày</strong> đến <strong>Đến ngày</strong> để quy định doanh số các ngày đó cộng vào Target tuần tương ứng.
            </p>

            <div className="space-y-2">
              {weekDrafts.map((wk, idx) => {
                const previewActual = getSalesInRange(wk.startDay, wk.endDay);
                return (
                  <div
                    key={idx}
                    className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-3 space-y-2"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-[120px_1fr_1fr_1fr_auto] gap-2 items-center">
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-[#64748b] mb-0.5">
                          Tên tuần
                        </label>
                        <input
                          type="text"
                          value={wk.label}
                          onChange={(e) =>
                            setWeekDrafts((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, label: e.target.value } : item
                              )
                            )
                          }
                          className="w-full h-9 rounded-lg border border-[#cbd5e1] bg-white px-2.5 text-[12.5px] font-extrabold text-[#0f172a] focus:border-[#243b70] focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold uppercase text-[#64748b] mb-0.5">
                          Từ ngày
                        </label>
                        <select
                          value={wk.startDay}
                          onChange={(e) => {
                            const nextStart = Number(e.target.value);
                            setWeekDrafts((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      startDay: nextStart,
                                      endDay: Math.max(nextStart, item.endDay),
                                    }
                                  : item
                              )
                            );
                          }}
                          className="w-full h-9 rounded-lg border border-[#cbd5e1] bg-white px-2 text-[12.5px] font-bold text-[#0f172a] tabular-nums focus:border-[#243b70] focus:outline-none cursor-pointer"
                        >
                          {dayOptions.map((d) => (
                            <option key={d} value={d}>
                              Ngày {String(d).padStart(2, '0')}/{mmPad}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold uppercase text-[#64748b] mb-0.5">
                          Đến ngày
                        </label>
                        <select
                          value={wk.endDay}
                          onChange={(e) => {
                            const nextEnd = Number(e.target.value);
                            setWeekDrafts((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, endDay: nextEnd } : item
                              )
                            );
                          }}
                          className="w-full h-9 rounded-lg border border-[#cbd5e1] bg-white px-2 text-[12.5px] font-bold text-[#0f172a] tabular-nums focus:border-[#243b70] focus:outline-none cursor-pointer"
                        >
                          {dayOptions
                            .filter((d) => d >= wk.startDay)
                            .map((d) => (
                              <option key={d} value={d}>
                                Ngày {String(d).padStart(2, '0')}/{mmPad}
                              </option>
                            ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold uppercase text-[#64748b] mb-0.5">
                          Target tuần (VNĐ)
                        </label>
                        <div className="relative">
                          <input
                            type="text"
                            inputMode="numeric"
                            value={wk.targetText}
                            onChange={(e) => {
                              const num = parseMoneyInput(e.target.value);
                              setWeekDrafts((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, targetText: formatNumberInput(num) } : item
                                )
                              );
                            }}
                            className="w-full h-9 rounded-lg border border-[#cbd5e1] bg-white px-2.5 pr-6 text-right text-[13px] font-bold text-[#243b70] tabular-nums focus:border-[#243b70] focus:outline-none"
                          />
                          <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-[#64748b]">
                            đ
                          </span>
                        </div>
                      </div>

                      <div className="flex items-end justify-end sm:pt-4">
                        {weekDrafts.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveWeek(idx)}
                            title="Xóa tuần này"
                            className="w-9 h-9 rounded-lg border border-[#fecdd3] bg-white hover:bg-[#fff1f2] text-[#e11d48] inline-flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-[#64748b] tabular-nums pt-1 border-t border-[#e2e8f0]/70">
                      <span>
                        Phạm vi: <strong>{String(wk.startDay).padStart(2, '0')}/{mmPad}</strong> –{' '}
                        <strong>{String(wk.endDay).padStart(2, '0')}/{mmPad}</strong> ({wk.endDay - wk.startDay + 1} ngày)
                      </span>
                      <span>
                        Doanh số thực đạt trong khoảng:{' '}
                        <strong className="text-[#243b70]">{formatVND(previewActual)}</strong>
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-[#e2e8f0] bg-[#f8fafc] flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="min-h-[40px] rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] px-4 py-2 text-[13px] font-bold text-[#475569] cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] disabled:opacity-60 px-5 py-2 text-[13px] font-bold text-white shadow-xs cursor-pointer"
          >
            <Check className="w-4 h-4" />
            <span>{isSaving ? 'Đang lưu...' : 'Lưu cấu hình'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
