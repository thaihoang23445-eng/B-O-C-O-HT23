import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Loader2,
  LockOpen,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  ScheduleWeekDef,
  ShiftCode,
  WeekTabId,
  WorkScheduleStore,
} from '../data/workScheduleData';
import {
  loadSavedAiScheduleConditions,
  requestAiWorkSchedule,
  saveAiScheduleConditions,
  type AiProposedShiftCode,
  type AiScheduleResponseData,
} from '../services/scheduleAiApi';

interface ScheduleAiModalProps {
  open: boolean;
  onClose: () => void;
  store: WorkScheduleStore;
  selectedYear: number;
  selectedMonth: number;
  monthWeeks: ScheduleWeekDef[];
  initialWeekId: Exclude<WeekTabId, 'all'>;
  isScheduleLocked: boolean;
  canUnlockSchedule: boolean;
  onApplySchedule: (
    weekId: Exclude<WeekTabId, 'all'>,
    proposedShifts: Record<string, AiProposedShiftCode>
  ) => Promise<void>;
}

const PREVIEW_SHIFT_CYCLE: AiProposedShiftCode[] = ['S', 'C', 'OFF', 'FULL', 'P'];

const SHORT_WEEKDAY_MAP: Record<string, string> = {
  'Thứ Hai': 'T2',
  'Thứ Ba': 'T3',
  'Thứ Tư': 'T4',
  'Thứ Năm': 'T5',
  'Thứ Sáu': 'T6',
  'Thứ Bảy': 'T7',
  'Chủ Nhật': 'CN',
};

const CONDITION_PRESETS: Array<{ label: string; text: string }> = [
  { label: 'Tối phải 3 người', text: 'Ca Chiều/Tối (C) mỗi ngày bắt buộc phải đủ 3 người.' },
  { label: 'Luân phiên sáng - chiều', text: 'Xếp luân phiên ca Sáng và ca Chiều/Tối cho từng nhân viên.' },
  {
    label: 'Hạn chế S/C liên tục ≥ 3 ngày',
    text: 'Hạn chế xếp ca Sáng liên tục hoặc ca Chiều/Tối liên tục từ 3 ngày trở lên.',
  },
  {
    label: 'Giữ nguyên P & OFF',
    text: 'Bắt buộc giữ nguyên các ngày nhân viên đăng ký nghỉ phép (P) và nghỉ tuần (OFF).',
  },
  {
    label: 'Chia đều số ca',
    text: 'Chia đều tổng số ca Sáng, ca Chiều/Tối và số ngày nghỉ giữa các nhân viên.',
  },
  { label: 'Mỗi NV 1 ngày OFF/tuần', text: 'Mỗi nhân viên có 1 ngày nghỉ OFF trong tuần.' },
  {
    label: 'Cuối tuần 3 người/ca',
    text: 'Thứ 7 và Chủ Nhật ưu tiên đủ 3 nhân viên cho cả ca Sáng và ca Chiều/Tối.',
  },
];

function getPreviewBadgeClass(code: AiProposedShiftCode): string {
  switch (code) {
    case 'S':
      return 'bg-[#dbeafe] border-[#bfdbfe] text-[#1d4ed8]';
    case 'C':
      return 'bg-[#fef0bd] border-[#fde68a] text-[#92400e]';
    case 'OFF':
      return 'bg-[#e5e7eb] border-[#d1d5db] text-[#334155]';
    case 'FULL':
      return 'bg-[#dcfce7] border-[#bbf7d0] text-[#15803d]';
    case 'P':
      return 'bg-[#f3e8ff] border-[#d8b4fe] text-[#7e22ce]';
  }
}

export const ScheduleAiModal: React.FC<ScheduleAiModalProps> = ({
  open,
  onClose,
  store,
  selectedYear,
  selectedMonth,
  monthWeeks,
  initialWeekId,
  isScheduleLocked,
  canUnlockSchedule,
  onApplySchedule,
}) => {
  const [targetWeekId, setTargetWeekId] = useState<Exclude<WeekTabId, 'all'>>(initialWeekId);
  const [conditions, setConditions] = useState<string>(() => loadSavedAiScheduleConditions());
  const [keepExistingShifts, setKeepExistingShifts] = useState<boolean>(false);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isApplying, setIsApplying] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<AiScheduleResponseData | null>(null);
  const [editableShifts, setEditableShifts] = useState<Record<string, AiProposedShiftCode>>({});

  useEffect(() => {
    if (!open) return;
    setTargetWeekId(initialWeekId);
    setErrorMessage(null);
    setAiResult(null);
    setEditableShifts({});
  }, [open, initialWeekId]);

  const targetWeek = useMemo(() => {
    return monthWeeks.find((w) => w.id === targetWeekId) || monthWeeks[0];
  }, [monthWeeks, targetWeekId]);

  const weekStats = useMemo(() => {
    if (!targetWeek) return { regCount: 0, existingCount: 0, totalCells: 0 };
    let regCount = 0;
    let existingCount = 0;
    const totalCells = store.staff.length * targetWeek.days.length;
    for (const s of store.staff) {
      for (const d of targetWeek.days) {
        const key = `${s.id}__${d.key}`;
        if (store.registrations[key]) regCount += 1;
        if (store.shifts[key]) existingCount += 1;
      }
    }
    return { regCount, existingCount, totalCells };
  }, [store.registrations, store.shifts, store.staff, targetWeek]);

  const dailyHeadcounts = useMemo(() => {
    if (!targetWeek || !aiResult) return {} as Record<string, { s: number; c: number }>;
    const map: Record<string, { s: number; c: number }> = {};
    for (const d of targetWeek.days) {
      let sCount = 0;
      let cCount = 0;
      for (const member of store.staff) {
        const shift = editableShifts[`${member.id}__${d.key}`];
        if (shift === 'S' || shift === 'FULL') sCount += 1;
        if (shift === 'C' || shift === 'FULL') cCount += 1;
      }
      map[d.key] = { s: sCount, c: cCount };
    }
    return map;
  }, [aiResult, editableShifts, store.staff, targetWeek]);

  const handleConditionsChange = (nextVal: string) => {
    setConditions(nextVal);
    saveAiScheduleConditions(nextVal);
  };

  const handleAppendPreset = (presetText: string) => {
    const trimmed = conditions.trim();
    if (trimmed.toLowerCase().includes(presetText.toLowerCase())) return;
    const next = trimmed ? `${trimmed}\n- ${presetText}` : `- ${presetText}`;
    handleConditionsChange(next);
  };

  const handleSelectWeek = (nextWeekId: Exclude<WeekTabId, 'all'>) => {
    setTargetWeekId(nextWeekId);
    setAiResult(null);
    setEditableShifts({});
    setErrorMessage(null);
  };

  const handleGenerate = async () => {
    if (!targetWeek || isGenerating) return;
    if (store.staff.length === 0) {
      setErrorMessage('Chưa có nhân viên nào trong danh sách để xếp ca.');
      return;
    }

    setIsGenerating(true);
    setErrorMessage(null);
    saveAiScheduleConditions(conditions);

    const weekRegistrations: Record<string, ShiftCode> = {};
    const weekCurrentShifts: Record<string, ShiftCode> = {};

    for (const member of store.staff) {
      for (const d of targetWeek.days) {
        const cellKey = `${member.id}__${d.key}`;
        if (store.registrations[cellKey]) {
          weekRegistrations[cellKey] = store.registrations[cellKey];
        }
        if (store.shifts[cellKey]) {
          weekCurrentShifts[cellKey] = store.shifts[cellKey];
        }
      }
    }

    try {
      const result = await requestAiWorkSchedule({
        year: selectedYear,
        month: selectedMonth,
        weekLabel: targetWeek.label,
        days: targetWeek.days.map((d) => ({
          key: d.key,
          iso: d.iso,
          weekdayLabel: d.weekdayLabel,
          isWeekend: d.isWeekend,
        })),
        staff: store.staff.map((s) => ({
          id: s.id,
          name: s.name,
          code: s.code,
        })),
        registrations: weekRegistrations,
        currentShifts: weekCurrentShifts,
        customConditions: conditions.trim(),
        keepExistingShifts,
      });

      setAiResult(result);
      setEditableShifts({ ...result.shifts });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Không thể xếp ca bằng AI lúc này. Vui lòng thử lại.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCyclePreviewCell = (cellKey: string) => {
    setEditableShifts((prev) => {
      const current = prev[cellKey] || 'S';
      const idx = PREVIEW_SHIFT_CYCLE.indexOf(current);
      const next = PREVIEW_SHIFT_CYCLE[(idx + 1) % PREVIEW_SHIFT_CYCLE.length];
      return { ...prev, [cellKey]: next };
    });
  };

  const handleApply = async () => {
    if (!targetWeek || !aiResult || isApplying) return;
    if (isScheduleLocked && !canUnlockSchedule) return;
    setIsApplying(true);
    try {
      await onApplySchedule(targetWeek.id, editableShifts);
      onClose();
    } finally {
      setIsApplying(false);
    }
  };

  if (!open || !targetWeek) return null;

  const canApplyNow = !isScheduleLocked || canUnlockSchedule;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-[2px] p-2.5 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[92vh] bg-white rounded-2xl border border-[#e2e8f0] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#e2e8f0] bg-[#f8fafc] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-gradient-to-br from-[#4f46e5] to-[#2563eb] text-white shadow-xs shrink-0">
              <Sparkles className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-[15.5px] md:text-[17.5px] font-extrabold text-[#0f172a] leading-tight">
                AI xếp ca làm việc
              </h3>
              <p className="text-[12px] text-[#64748b] truncate">
                {store.staff.length} nhân viên · {weekStats.regCount} ô đã đăng ký ĐK
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label="Chọn tuần cần AI xếp ca"
              value={targetWeek.id}
              disabled={isGenerating}
              onChange={(e) => handleSelectWeek(e.target.value as Exclude<WeekTabId, 'all'>)}
              className="h-[38px] rounded-xl border border-[#cbd5e1] bg-white px-3 text-[13px] font-bold text-[#2563eb] focus:border-[#2563eb] focus:outline-none cursor-pointer disabled:opacity-60"
            >
              {monthWeeks.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="w-9 h-9 rounded-xl inline-flex items-center justify-center text-[#64748b] hover:bg-[#e2e8f0] hover:text-[#0f172a] cursor-pointer"
            >
              <X className="w-4.5 h-4.5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* Conditions Input Card */}
          <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="ai-schedule-conditions"
                className="text-[13.5px] font-extrabold text-[#0f172a]"
              >
                Điều kiện xếp ca bổ sung
              </label>
              {conditions.trim() && (
                <button
                  type="button"
                  onClick={() => handleConditionsChange('')}
                  className="text-[12px] font-semibold text-[#64748b] hover:text-[#dc2626] transition-colors cursor-pointer"
                >
                  Xóa nội dung
                </button>
              )}
            </div>

            <textarea
              id="ai-schedule-conditions"
              rows={3}
              value={conditions}
              onChange={(e) => handleConditionsChange(e.target.value)}
              disabled={isGenerating}
              placeholder="Ví dụ: Mỗi ca S và C tối thiểu 2 người, T7 & CN ưu tiên 3 người/ca, giữ nguyên ngày nghỉ phép P và OFF đã đăng ký, tránh xếp ca Sáng liền sau ca Chiều..."
              className="w-full rounded-xl border border-[#cbd5e1] bg-white px-3.5 py-2.5 text-[13.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#4f46e5] focus:ring-2 focus:ring-[#4f46e5]/15 focus:outline-none resize-y leading-relaxed disabled:opacity-60"
            />

            {/* Quick preset buttons */}
            <div className="flex flex-wrap gap-1.5">
              {CONDITION_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={isGenerating}
                  onClick={() => handleAppendPreset(preset.text)}
                  className="inline-flex items-center rounded-lg border border-[#dbe4f3] bg-white hover:bg-[#eff6ff] hover:border-[#93c5fd] px-2.5 py-1 text-[11.5px] font-semibold text-[#334155] hover:text-[#1d4ed8] transition-colors cursor-pointer disabled:opacity-50"
                >
                  + {preset.label}
                </button>
              ))}
            </div>

            {/* Options + Generate trigger */}
            <div className="pt-1 flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-[12.5px] font-semibold text-[#334155] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={keepExistingShifts}
                  disabled={isGenerating}
                  onChange={(e) => setKeepExistingShifts(e.target.checked)}
                  className="w-4 h-4 rounded border-[#cbd5e1] text-[#4f46e5] focus:ring-[#4f46e5] cursor-pointer"
                />
                <span>
                  Giữ nguyên các ô đã xếp sẵn
                  {weekStats.existingCount > 0 ? ` (${weekStats.existingCount} ô)` : ''}
                </span>
              </label>

              <button
                type="button"
                disabled={isGenerating}
                onClick={() => void handleGenerate()}
                className="min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4f46e5] to-[#2563eb] hover:from-[#4338ca] hover:to-[#1d4ed8] active:scale-[0.98] disabled:opacity-60 px-4.5 py-2 text-[13.5px] font-bold text-white shadow-xs transition-all cursor-pointer whitespace-nowrap"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>AI đang xếp ca...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span>{aiResult ? 'AI xếp lại' : 'AI tự xếp ca'}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Error state */}
          {errorMessage && (
            <div className="rounded-xl border border-[#fecaca] bg-[#fef2f2] px-4 py-3 flex items-start gap-2.5 text-[13px] text-[#b91c1c]">
              <AlertTriangle className="w-4.5 h-4.5 shrink-0 mt-0.5" />
              <span className="font-medium leading-relaxed">{errorMessage}</span>
            </div>
          )}

          {/* Generating shimmer */}
          {isGenerating && !aiResult && (
            <div className="rounded-xl border border-[#e0e7ff] bg-[#eef2ff]/60 px-4 py-8 flex flex-col items-center justify-center gap-2.5 text-center">
              <Loader2 className="w-7 h-7 animate-spin text-[#4f46e5]" />
              <p className="text-[14px] font-bold text-[#1e1b4b]">
                Đang đối chiếu lịch đăng ký và cân đối ca làm việc...
              </p>
            </div>
          )}

          {/* Proposed Schedule Result */}
          {aiResult && (
            <div className="space-y-3">
              {/* Summary & Warnings */}
              <div className="rounded-xl border border-[#c7d2fe] bg-[#eef2ff]/65 px-4 py-3 space-y-2">
                <p className="text-[13px] font-semibold text-[#1e293b] leading-relaxed">
                  {aiResult.summary}
                </p>
                {aiResult.warnings.length > 0 && (
                  <div className="rounded-lg border border-[#fde68a] bg-[#fffbeb] px-3 py-2 space-y-1">
                    {aiResult.warnings.map((warn, idx) => (
                      <div
                        key={idx}
                        className="flex items-start gap-1.5 text-[12px] text-[#92400e] leading-snug"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#d97706]" />
                        <span>{warn}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Interactive Preview Grid */}
              <div className="rounded-xl border border-[#e2e8f0] overflow-hidden bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse min-w-[680px]">
                    <thead>
                      <tr className="bg-[#f8fafc] border-b border-[#e2e8f0]">
                        <th className="sticky left-0 z-10 bg-[#f8fafc] text-left px-3 py-2.5 text-[11.5px] font-extrabold uppercase tracking-wider text-[#475569] border-r border-[#e2e8f0] w-[165px]">
                          Nhân viên
                        </th>
                        {targetWeek.days.map((day) => {
                          const counts = dailyHeadcounts[day.key] || { s: 0, c: 0 };
                          return (
                            <th
                              key={day.key}
                              className={`px-2 py-2 text-center border-r border-[#e2e8f0] ${
                                day.isWeekend ? 'bg-[#fefce8]' : ''
                              }`}
                            >
                              <div className="text-[12px] font-extrabold text-[#1d4ed8] tabular-nums">
                                {day.key}
                              </div>
                              <div className="text-[11px] font-semibold text-[#64748b]">
                                {SHORT_WEEKDAY_MAP[day.weekdayLabel] || day.weekdayLabel}
                              </div>
                              <div className="text-[10.5px] font-bold text-[#475569] tabular-nums mt-0.5">
                                S:{counts.s} · C:{counts.c}
                              </div>
                            </th>
                          );
                        })}
                        <th className="px-2.5 py-2 text-center text-[11px] font-extrabold uppercase text-[#475569] w-[86px]">
                          Tổng ca
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eef2f6]">
                      {store.staff.map((member) => {
                        let sCount = 0;
                        let cCount = 0;
                        let offDays = 0;
                        for (const d of targetWeek.days) {
                          const sh = editableShifts[`${member.id}__${d.key}`];
                          if (sh === 'S') sCount += 1;
                          else if (sh === 'C') cCount += 1;
                          else if (sh === 'FULL') {
                            sCount += 1;
                            cCount += 1;
                          } else if (sh === 'OFF' || sh === 'P') offDays += 1;
                        }

                        return (
                          <tr key={member.id} className="hover:bg-[#f8fafc]/70">
                            <td className="sticky left-0 z-10 bg-white px-3 py-2 border-r border-[#e2e8f0]">
                              <div className="text-[12.5px] font-bold text-[#0f172a] leading-tight truncate max-w-[148px]">
                                {member.name}
                              </div>
                              <div className="text-[10.5px] font-semibold text-[#64748b] tabular-nums">
                                {member.code}
                              </div>
                            </td>

                            {targetWeek.days.map((day) => {
                              const cellKey = `${member.id}__${day.key}`;
                              const proposed = editableShifts[cellKey] || 'S';
                              const reg = store.registrations[cellKey] || '';
                              const differsFromReg = Boolean(reg) && reg !== proposed;

                              return (
                                <td
                                  key={day.key}
                                  className={`px-1.5 py-1.5 text-center border-r border-[#eef2f6] ${
                                    day.isWeekend ? 'bg-[#fefce8]/45' : ''
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => handleCyclePreviewCell(cellKey)}
                                    title={`Bấm để đổi nhanh ca cho ${member.name} ngày ${day.key}${
                                      reg ? ` (ĐK: ${reg})` : ''
                                    }`}
                                    className={`relative w-full min-h-[34px] rounded-lg border text-[12px] font-extrabold transition-all cursor-pointer active:scale-[0.97] ${getPreviewBadgeClass(
                                      proposed
                                    )} ${
                                      differsFromReg
                                        ? 'ring-2 ring-[#f59e0b]/70 ring-offset-1'
                                        : ''
                                    }`}
                                  >
                                    {proposed}
                                  </button>
                                  {reg && (
                                    <div
                                      className={`mt-0.5 text-[10px] font-bold leading-none ${
                                        differsFromReg ? 'text-[#d97706]' : 'text-[#2563eb]'
                                      }`}
                                    >
                                      ĐK: {reg}
                                    </div>
                                  )}
                                </td>
                              );
                            })}

                            <td className="px-2 py-2 text-center text-[11px] font-bold text-[#334155] tabular-nums whitespace-nowrap">
                              <div>S:{sCount} · C:{cCount}</div>
                              <div className="text-[10px] font-semibold text-[#64748b]">
                                {offDays} nghỉ
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3.5 border-t border-[#e2e8f0] bg-[#f8fafc] flex flex-wrap items-center justify-between gap-2.5">
          {aiResult ? (
            <div className="flex items-center gap-2 text-[12px] text-[#64748b]">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#f59e0b]" />
              <span>Viền cam: ca AI điều chỉnh khác ĐK · Bấm vào ô để chỉnh tay nếu cần</span>
            </div>
          ) : (
            <div className="text-[12px] text-[#64748b]">
              {isScheduleLocked && !canUnlockSchedule
                ? 'Lịch đang khóa — hãy mở khóa (Sửa ca) trước khi áp dụng.'
                : ''}
            </div>
          )}

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={isApplying}
              className="min-h-[40px] rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f1f5f9] px-4 text-[13px] font-bold text-[#475569] transition-colors cursor-pointer disabled:opacity-50"
            >
              Đóng
            </button>

            {aiResult && (
              <>
                <button
                  type="button"
                  disabled={isGenerating || isApplying}
                  onClick={() => void handleGenerate()}
                  className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#c7d2fe] bg-[#eef2ff] hover:bg-[#e0e7ff] px-3.5 text-[13px] font-bold text-[#4338ca] transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Xếp lại</span>
                </button>

                <button
                  type="button"
                  disabled={!canApplyNow || isGenerating || isApplying}
                  onClick={() => void handleApply()}
                  title={
                    !canApplyNow
                      ? 'Lịch đang khóa. Vui lòng bấm Sửa ca trước khi áp dụng.'
                      : 'Áp dụng lịch AI vào bảng phân ca tuần này'
                  }
                  className="min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#15803d] hover:bg-[#166534] active:scale-[0.98] disabled:opacity-55 px-4.5 text-[13.5px] font-bold text-white shadow-xs transition-all cursor-pointer"
                >
                  {isApplying ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : isScheduleLocked ? (
                    <LockOpen className="w-4 h-4 shrink-0" />
                  ) : (
                    <Check className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {isApplying
                      ? 'Đang áp dụng...'
                      : isScheduleLocked
                      ? 'Mở khóa & Áp dụng'
                      : 'Áp dụng vào lịch'}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
