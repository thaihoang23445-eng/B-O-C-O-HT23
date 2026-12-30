import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Lock,
  Pencil,
  RotateCcw,
  Save,
  X,
} from 'lucide-react';
import type {
  ShiftCloseDailyComputed,
  ShiftCloseDailySlipData,
} from '../types/shiftClose';
import { formatShiftAmount, normalizeDailySlipData } from '../services/shiftCloseApi';
import { getTodayVN } from '../services/sheetsApi';

interface ShiftCloseDailySlipCardProps {
  year: number;
  month: number;
  monthId: string;
  dailyRows: ShiftCloseDailyComputed[];
  canEditPastDay: boolean;
  isSavingExternal?: boolean;
  onSaveDailySlip: (day: number, nextSlip: ShiftCloseDailySlipData | undefined) => Promise<void>;
}

type AutoSlipFieldKey =
  | 'tongDoanhThu'
  | 'tienDatCu'
  | 'tienCaThe'
  | 'tienDatMoi'
  | 'khac'
  | 'tiepQuy'
  | 'thucNop'
  | 'visaDat'
  | 'hangMuaLai';

type ManualSlipFieldKey = 'gold10k' | 'gold14k' | 'gold18k' | 'gold24k' | 'goldCe';

type AnySlipFieldKey = AutoSlipFieldKey | ManualSlipFieldKey;

const AUTO_FIELD_KEYS: AutoSlipFieldKey[] = [
  'tongDoanhThu',
  'tienDatCu',
  'tienCaThe',
  'tienDatMoi',
  'khac',
  'tiepQuy',
  'thucNop',
  'visaDat',
  'hangMuaLai',
];

const MANUAL_GOLD_FIELDS: Array<{ key: ManualSlipFieldKey; label: string }> = [
  { key: 'gold10k', label: '- 10K :' },
  { key: 'gold14k', label: '- 14K :' },
  { key: 'gold18k', label: '- 18K :' },
  { key: 'gold24k', label: '- 24K :' },
  { key: 'goldCe', label: '- CE :' },
];

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function formatAutoAmount(val: number): string {
  const rounded = Math.round((val + Number.EPSILON) * 1000) / 1000;
  if (rounded === 0) return '';
  return formatShiftAmount(rounded, false);
}

function computeAutoValues(row: ShiftCloseDailyComputed | undefined): Record<AutoSlipFieldKey, string> {
  if (!row) {
    return {
      tongDoanhThu: '',
      tienDatCu: '',
      tienCaThe: '',
      tienDatMoi: '',
      khac: '',
      tiepQuy: '',
      thucNop: '',
      visaDat: '',
      hangMuaLai: '',
    };
  }
  const tongCaThe = row.caThe + row.ckQrMb;
  const tongHangMuaLai = row.muaLaiTm + row.muaLaiKtCk + row.haoVang;
  return {
    tongDoanhThu: formatAutoAmount(row.doanhThu),
    tienDatCu: formatAutoAmount(row.traCoc),
    tienCaThe: formatAutoAmount(tongCaThe),
    tienDatMoi: formatAutoAmount(row.cocMoi),
    khac: formatAutoAmount(row.bHanh),
    tiepQuy: formatAutoAmount(row.tiepQuy),
    thucNop: formatAutoAmount(row.stThucNop),
    visaDat: formatAutoAmount(row.cocMoiCk || 0),
    hangMuaLai: formatAutoAmount(tongHangMuaLai),
  };
}

function buildDisplayDraft(
  autoValues: Record<AutoSlipFieldKey, string>,
  savedSlip: ShiftCloseDailySlipData | undefined
): Record<AnySlipFieldKey, string> {
  return {
    tongDoanhThu: savedSlip?.tongDoanhThu ?? autoValues.tongDoanhThu,
    tienDatCu: savedSlip?.tienDatCu ?? autoValues.tienDatCu,
    tienCaThe: savedSlip?.tienCaThe ?? autoValues.tienCaThe,
    tienDatMoi: savedSlip?.tienDatMoi ?? autoValues.tienDatMoi,
    khac: savedSlip?.khac ?? autoValues.khac,
    tiepQuy: savedSlip?.tiepQuy ?? autoValues.tiepQuy,
    thucNop: savedSlip?.thucNop ?? autoValues.thucNop,
    visaDat: savedSlip?.visaDat ?? autoValues.visaDat,
    hangMuaLai: savedSlip?.hangMuaLai ?? autoValues.hangMuaLai,
    gold10k: savedSlip?.gold10k ?? '',
    gold14k: savedSlip?.gold14k ?? '',
    gold18k: savedSlip?.gold18k ?? '',
    gold24k: savedSlip?.gold24k ?? '',
    goldCe: savedSlip?.goldCe ?? '',
  };
}

export const ShiftCloseDailySlipCard: React.FC<ShiftCloseDailySlipCardProps> = ({
  year,
  month,
  monthId,
  dailyRows,
  canEditPastDay,
  isSavingExternal = false,
  onSaveDailySlip,
}) => {
  const daysInMonth = useMemo(() => getDaysInMonth(year, month), [year, month]);
  const todayVN = getTodayVN();
  const todayMonthId = todayVN.slice(0, 7);
  const todayDayNum = Math.min(daysInMonth, Math.max(1, Number(todayVN.slice(8, 10)) || 1));

  const getDefaultDayForMonth = (): number => {
    if (monthId === todayMonthId) {
      return todayDayNum;
    }
    for (let d = daysInMonth; d >= 1; d -= 1) {
      if (dailyRows[d - 1]?.hasAnyValue) return d;
    }
    return 1;
  };

  const [slipDay, setSlipDay] = useState<number>(() => getDefaultDayForMonth());
  const [isPastUnlocked, setIsPastUnlocked] = useState(false);
  const [isSavingLocal, setIsSavingLocal] = useState(false);
  const [justSavedDay, setJustSavedDay] = useState<number | null>(null);

  // Reset selected day cleanly whenever the active month changes
  useEffect(() => {
    setIsPastUnlocked(false);
    setJustSavedDay(null);
    if (monthId === todayMonthId) {
      setSlipDay(todayDayNum);
    } else {
      let picked = 1;
      for (let d = daysInMonth; d >= 1; d -= 1) {
        if (dailyRows[d - 1]?.hasAnyValue) {
          picked = d;
          break;
        }
      }
      setSlipDay(picked);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthId]);

  const safeDay = Math.min(daysInMonth, Math.max(1, slipDay));
  const selectedDateIso = `${year}-${String(month).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
  const isToday = selectedDateIso === todayVN;
  const isPastDay = selectedDateIso < todayVN;
  const isEditable = isPastDay ? canEditPastDay && isPastUnlocked : true;

  const selectedRow = dailyRows[safeDay - 1];
  const autoValues = useMemo(() => computeAutoValues(selectedRow), [selectedRow]);
  const savedSlip = selectedRow?.dailySlip;

  const baselineDraft = useMemo(
    () => buildDisplayDraft(autoValues, savedSlip),
    [autoValues, savedSlip]
  );

  const [draft, setDraft] = useState<Record<AnySlipFieldKey, string>>(baselineDraft);

  // Sync draft when day, month, or cloud data changes (and not actively dirty)
  useEffect(() => {
    setDraft(baselineDraft);
  }, [baselineDraft, safeDay, monthId]);

  // Auto-lock when switching away from a past day
  useEffect(() => {
    setIsPastUnlocked(false);
    setJustSavedDay(null);
  }, [safeDay]);

  const isDirty = useMemo(() => {
    return (Object.keys(baselineDraft) as AnySlipFieldKey[]).some(
      (k) => (draft[k] || '').trim() !== (baselineDraft[k] || '').trim()
    );
  }, [baselineDraft, draft]);

  const hasManualAutoOverrides = useMemo(() => {
    return AUTO_FIELD_KEYS.some((k) => Boolean(savedSlip?.[k]));
  }, [savedSlip]);

  const handleFieldChange = (key: AnySlipFieldKey, value: string) => {
    if (!isEditable) return;
    setDraft((prev) => ({ ...prev, [key]: value.slice(0, 64) }));
    if (justSavedDay !== null) setJustSavedDay(null);
  };

  const handleCancelEdit = () => {
    setDraft(baselineDraft);
    setIsPastUnlocked(false);
  };

  const handleResetAutoFields = () => {
    if (!isEditable) return;
    setDraft((prev) => ({
      ...prev,
      ...autoValues,
    }));
  };

  const handleSave = async () => {
    if (!isEditable || isSavingLocal || isSavingExternal) return;

    const payload: ShiftCloseDailySlipData = {};
    for (const k of AUTO_FIELD_KEYS) {
      const nextVal = (draft[k] || '').trim();
      const autoVal = (autoValues[k] || '').trim();
      // Only store an override if user explicitly changed it away from the auto-computed figure
      if (nextVal !== autoVal) {
        if (nextVal !== '') {
          payload[k] = nextVal;
        }
      }
    }
    for (const { key } of MANUAL_GOLD_FIELDS) {
      const v = (draft[key] || '').trim();
      if (v !== '') {
        payload[key] = v;
      }
    }

    const normalized = normalizeDailySlipData(payload);
    setIsSavingLocal(true);
    try {
      await onSaveDailySlip(safeDay, normalized);
      setIsPastUnlocked(false);
      setJustSavedDay(safeDay);
    } finally {
      setIsSavingLocal(false);
    }
  };

  const leftItems: Array<{ key: AutoSlipFieldKey; label: string; hint: string }> = [
    { key: 'tongDoanhThu', label: '1. Tổng doanh thu:', hint: 'Doanh thu tổng ngày đó' },
    { key: 'tienDatCu', label: '2. Tiền đặt cũ:', hint: 'Trả cọc' },
    { key: 'tienCaThe', label: '3. Tiền cà thẻ:', hint: 'Cà thẻ + CK QR MB' },
    { key: 'tienDatMoi', label: '4. Tiền đặt mới:', hint: 'Cọc mới' },
    { key: 'khac', label: '5. Khác:', hint: 'Tiền bảo hành' },
    { key: 'tiepQuy', label: '6. Tiếp quỹ:', hint: 'Tiếp quỹ' },
    { key: 'thucNop', label: '7. Thực nộp:', hint: 'Thực nộp' },
  ];

  const rightAutoItems: Array<{ key: AutoSlipFieldKey; label: string; hint: string }> = [
    { key: 'visaDat', label: '8. Visa đặt:', hint: 'Đặt cọc CK' },
    { key: 'hangMuaLai', label: '9. Hàng mua lại:', hint: 'Mua lại TM + Mua lại CK + Hao vàng' },
  ];

  const busy = isSavingLocal || isSavingExternal;
  const displayDateLabel = `${String(safeDay).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;

  const renderSlipLine = (
    key: AnySlipFieldKey,
    label: string,
    options?: { indent?: boolean; hint?: string; compactGrid?: boolean }
  ) => {
    const val = draft[key] ?? '';
    const isAutoKey = (AUTO_FIELD_KEYS as string[]).includes(key);
    const isOverridden =
      isAutoKey && val.trim() !== (autoValues[key as AutoSlipFieldKey] || '').trim();

    return (
      <div
        key={key}
        className={`flex items-end gap-1.5 sm:gap-3 ${
          options?.compactGrid ? 'min-h-[28px] md:min-h-[34px]' : 'min-h-[28px] sm:min-h-[34px]'
        }`}
        title={options?.hint}
      >
        <label
          htmlFor={`daily-slip-${key}`}
          className={`shrink-0 text-[12.5px] sm:text-[14.5px] font-bold text-[#0f172a] leading-snug select-none ${
            options?.compactGrid
              ? 'w-[54px] md:pl-7 md:w-[144px]'
              : options?.indent
              ? 'pl-4 sm:pl-7 w-[112px] sm:w-[144px]'
              : 'w-[126px] sm:w-[162px]'
          }`}
        >
          {label}
        </label>
        <div
          className={`flex-1 min-w-0 border-b border-dotted transition-colors pb-0.5 ${
            isEditable
              ? 'border-[#64748b] focus-within:border-[#2563eb] focus-within:border-solid'
              : 'border-[#94a3b8]'
          }`}
        >
          {isEditable ? (
            <input
              id={`daily-slip-${key}`}
              type="text"
              value={val}
              disabled={busy}
              onChange={(e) => handleFieldChange(key, e.target.value)}
              placeholder=""
              className={`w-full bg-transparent text-center text-[13.5px] sm:text-[15.5px] font-bold tabular-nums outline-none px-1 py-0 sm:py-0.5 rounded-t ${
                isOverridden
                  ? 'text-[#1d4ed8] bg-[#eff6ff]/60'
                  : 'text-[#0f172a] hover:bg-[#f8fafc] focus:bg-[#eff6ff]/40'
              }`}
            />
          ) : (
            <div className="w-full min-h-[22px] sm:min-h-[26px] text-center text-[13.5px] sm:text-[15.5px] font-bold text-[#0f172a] tabular-nums px-1 py-0 sm:py-0.5">
              {val || '\u00A0'}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <section className="rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
      {/* Header bar with date picker + permissioned edit controls */}
      <div className="px-2.5 sm:px-5 py-2 sm:py-3 border-b border-[#e2e8f0] bg-[#f8fafc] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="hidden sm:flex w-8 h-8 rounded-lg bg-[#eff6ff] border border-[#bfdbfe] text-[#1d4ed8] items-center justify-center shrink-0">
            <CalendarDays className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <h2 className="text-[13px] sm:text-[15px] font-extrabold text-[#0f172a] leading-tight">
                <span className="sm:hidden">Phiếu ngày {displayDateLabel}</span>
                <span className="hidden sm:inline">
                  Khung thông tin kết ca ngày {displayDateLabel}
                </span>
              </h2>
              {isToday && (
                <span className="text-[11px] font-bold text-[#15803d]">· Hôm nay</span>
              )}
              {isPastDay && !isEditable && (
                <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#64748b]">
                  <Lock className="w-3 h-3" />
                  <span>Ngày cũ</span>
                </span>
              )}
              {justSavedDay === safeDay && !isDirty && (
                <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-[#059669]">
                  <Check className="w-3.5 h-3.5" />
                  <span>Đã lưu</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Date Selector & Action Buttons */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto justify-between sm:justify-end">
          <div className="inline-flex items-center rounded-lg border border-[#cbd5e1] bg-white overflow-hidden">
            <button
              type="button"
              disabled={safeDay <= 1 || busy}
              onClick={() => setSlipDay((d) => Math.max(1, d - 1))}
              aria-label="Ngày trước"
              className="h-8 w-7 inline-flex items-center justify-center text-[#475569] hover:bg-[#f1f5f9] disabled:opacity-35 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <select
              aria-label="Chọn ngày xem khung thông tin"
              value={safeDay}
              disabled={busy}
              onChange={(e) => setSlipDay(Number(e.target.value))}
              className="h-8 bg-white px-1.5 sm:px-2 text-[12px] sm:text-[12.5px] font-bold text-[#0f172a] outline-none cursor-pointer tabular-nums"
            >
              {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => {
                const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                const hasVal = dailyRows[d - 1]?.hasAnyValue;
                const tag = iso === todayVN ? ' (Hôm nay)' : hasVal ? ' •' : '';
                return (
                  <option key={d} value={d}>
                    Ngày {String(d).padStart(2, '0')}/{String(month).padStart(2, '0')}
                    {tag}
                  </option>
                );
              })}
            </select>
            <button
              type="button"
              disabled={safeDay >= daysInMonth || busy}
              onClick={() => setSlipDay((d) => Math.min(daysInMonth, d + 1))}
              aria-label="Ngày sau"
              className="h-8 w-7 inline-flex items-center justify-center text-[#475569] hover:bg-[#f1f5f9] disabled:opacity-35 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {monthId === todayMonthId && safeDay !== todayDayNum && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setSlipDay(todayDayNum)}
                className="h-8 px-2.5 rounded-lg border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] text-[12px] font-bold text-[#1d4ed8] cursor-pointer whitespace-nowrap"
              >
                Hôm nay
              </button>
            )}

            {/* Past day: permission-gated Edit button */}
            {isPastDay && canEditPastDay && !isPastUnlocked && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setIsPastUnlocked(true)}
                className="h-8 px-2.5 sm:px-3 rounded-lg border border-[#bfdbfe] bg-[#eff6ff] hover:bg-[#dbeafe] text-[#1d4ed8] text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Sửa</span>
              </button>
            )}

            {/* Reset overrides button when editing */}
            {isEditable && (hasManualAutoOverrides || AUTO_FIELD_KEYS.some((k) => (draft[k] || '').trim() !== (autoValues[k] || '').trim())) && (
              <button
                type="button"
                disabled={busy}
                onClick={handleResetAutoFields}
                title="Lấy lại toàn bộ số liệu tự động từ Sổ quỹ ngày này"
                className="h-8 px-2 sm:px-2.5 rounded-lg border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[#475569] text-[11.5px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span className="hidden sm:inline">Số tự động</span>
              </button>
            )}

            {/* Save / Cancel controls */}
            {isEditable && (isDirty || (isPastDay && isPastUnlocked)) && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCancelEdit}
                  className="h-8 px-2 sm:px-2.5 rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] text-[#475569] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Hủy</span>
                </button>
                <button
                  type="button"
                  disabled={busy || (!isDirty && !isPastDay)}
                  onClick={() => void handleSave()}
                  className="h-8 px-2.5 sm:px-3 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-55 text-white text-[12px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                >
                  {busy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>Lưu</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 2-Column Paper Slip Body (Compact single-screen fit on Mobile, classic 2-col on md+) */}
      <div className="p-3 sm:p-6 bg-white">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-y-2 md:gap-y-0">
          {/* Left Column: 1 → 7 */}
          <div className="space-y-1.5 sm:space-y-2.5 md:pr-7 md:border-r md:border-[#94a3b8]/70">
            {leftItems.map((item) =>
              renderSlipLine(item.key, item.label, { hint: item.hint })
            )}
          </div>

          {/* Right Column: 8 → 9 + sub-items (- 10K, - 14K, - 18K, - 24K, - CE) */}
          <div className="space-y-1.5 sm:space-y-2.5 md:pl-7 pt-2 md:pt-0 border-t md:border-t-0 border-[#e2e8f0]">
            {rightAutoItems.map((item) =>
              renderSlipLine(item.key, item.label, { hint: item.hint })
            )}
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-0.5 md:block md:space-y-2.5 md:pt-0">
              {MANUAL_GOLD_FIELDS.map((item) =>
                renderSlipLine(item.key, item.label, { indent: true, compactGrid: true })
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
