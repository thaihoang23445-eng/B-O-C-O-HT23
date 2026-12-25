import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  BookmarkPlus,
  Calculator,
  Check,
  Copy,
  Gem,
  RotateCcw,
  Scale,
  Trash2,
} from 'lucide-react';

interface GoldCalculatorViewProps {
  onNotify: (type: 'success' | 'error', message: string) => void;
}

type CalcTab = 'loss' | 'convert';
type WeightUnit = 'chi' | 'phan' | 'ly' | 'gram' | 'luong';
type StoneUnit = 'ct' | 'gram' | 'phan' | 'ly';
type LossMode = 'by_percent' | 'by_actual';

interface SavedCalcEntry {
  id: string;
  label: string;
  summary: string;
  detail: string;
  createdAt: string;
}

// Standard Vietnamese gold weights: 1 Lượng = 10 Chỉ = 100 Phân = 1000 Ly = 37.5g
const GRAMS_PER_UNIT: Record<WeightUnit, number> = {
  luong: 37.5,
  chi: 3.75,
  phan: 0.375,
  ly: 0.0375,
  gram: 1,
};

const UNIT_LABELS: Record<WeightUnit, string> = {
  chi: 'Chỉ',
  phan: 'Phân',
  ly: 'Ly',
  gram: 'Gram (g)',
  luong: 'Lượng (Cây)',
};

const STONE_GRAMS_PER_UNIT: Record<StoneUnit, number> = {
  ct: 0.2, // 1 carat = 0.2 gram
  gram: 1,
  phan: 0.375,
  ly: 0.0375,
};

const GOLD_PURITY_PRESETS = [
  { id: '24k', label: '24K (99,99%)', purity: 99.99 },
  { id: '18k', label: '18K (75%)', purity: 75 },
  { id: '680', label: 'Vàng 680 (68%)', purity: 68 },
  { id: '610', label: 'Vàng 610 (61%)', purity: 61 },
  { id: '14k', label: '14K (58,5%)', purity: 58.5 },
  { id: '10k', label: '10K (41,7%)', purity: 41.7 },
] as const;

const LOSS_PERCENT_PRESETS = [1, 2, 3, 5, 7, 10];
const HISTORY_STORAGE_KEY = 'ht23_gold_calc_history_v1';

function parseNum(raw: string): number {
  const cleaned = raw.replace(/\s+/g, '').replace(/,/g, '.');
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function parseVnd(raw: string): number {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return 0;
  const n = Number.parseInt(digits, 10);
  return Number.isFinite(n) ? n : 0;
}

function fmtNum(val: number, maxDecimals = 4): string {
  if (!Number.isFinite(val)) return '0';
  const rounded = Math.abs(val) < 1e-9 ? 0 : val;
  return rounded.toLocaleString('vi-VN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  });
}

function fmtVnd(val: number): string {
  if (!Number.isFinite(val)) return '0 đ';
  return `${Math.round(val).toLocaleString('vi-VN')} đ`;
}

/** Format a weight in grams as Vietnamese jewelry notation: e.g. "1 chỉ 2 phân 5,3 ly" */
function formatChiPhanLy(grams: number): string {
  if (!Number.isFinite(grams) || Math.abs(grams) < 1e-7) return '0 chỉ';
  const sign = grams < 0 ? '-' : '';
  const absChi = Math.abs(grams) / 3.75;
  const totalLy = absChi * 100;
  const chi = Math.floor(totalLy / 100 + 1e-9);
  const remAfterChi = totalLy - chi * 100;
  const phan = Math.floor(remAfterChi / 10 + 1e-9);
  const ly = Math.max(0, remAfterChi - phan * 10);

  const parts: string[] = [];
  if (chi > 0) parts.push(`${chi} chỉ`);
  if (phan > 0) parts.push(`${phan} phân`);
  if (ly >= 0.005 || parts.length === 0) {
    parts.push(`${fmtNum(ly, 2)} ly`);
  }
  return `${sign}${parts.join(' ')}`;
}

function readSavedHistory(): SavedCalcEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 20) : [];
  } catch {
    return [];
  }
}

export const GoldCalculatorView: React.FC<GoldCalculatorViewProps> = ({ onNotify }) => {
  const [activeTab, setActiveTab] = useState<CalcTab>('loss');

  // --- Tab 1: Hao vàng & Chế tác ---
  const [lossMode, setLossMode] = useState<LossMode>('by_percent');
  const [lossUnit, setLossUnit] = useState<WeightUnit>('chi');
  const [initialWeightStr, setInitialWeightStr] = useState('1');
  const [lossPercentStr, setLossPercentStr] = useState('3');
  const [afterWeightStr, setAfterWeightStr] = useState('0.97');
  const [stoneDeductStr, setStoneDeductStr] = useState('');
  const [stoneDeductUnit, setStoneDeductUnit] = useState<StoneUnit>('ct');
  const [pricePerChiStr, setPricePerChiStr] = useState('');
  const [noteStr, setNoteStr] = useState('');

  // --- Tab 2: Quy đổi trọng lượng & Tuổi vàng ---
  const [convGram, setConvGram] = useState<number>(3.75); // default 1 chỉ
  const [convInputs, setConvInputs] = useState<Record<WeightUnit, string>>({
    luong: '0.1',
    chi: '1',
    phan: '10',
    ly: '100',
    gram: '3.75',
  });
  const [purityWeightStr, setPurityWeightStr] = useState('1');
  const [purityUnit, setPurityUnit] = useState<WeightUnit>('chi');
  const [sourcePurityStr, setSourcePurityStr] = useState('58.5');
  const [targetPurityStr, setTargetPurityStr] = useState('75');

  // --- Saved local history ---
  const [history, setHistory] = useState<SavedCalcEntry[]>(() => readSavedHistory());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history.slice(0, 20)));
    } catch {
      // ignore storage quota errors
    }
  }, [history]);

  // --- Calculations for Tab 1 (Hao vàng) ---
  const lossResult = useMemo(() => {
    const grossVal = Math.max(0, parseNum(initialWeightStr));
    const grossGrams = grossVal * GRAMS_PER_UNIT[lossUnit];

    const stoneVal = Math.max(0, parseNum(stoneDeductStr));
    const stoneGrams = stoneVal * STONE_GRAMS_PER_UNIT[stoneDeductUnit];

    const netStartGrams = Math.max(0, grossGrams - stoneGrams);
    const pricePerChi = parseVnd(pricePerChiStr);

    if (lossMode === 'by_percent') {
      const pct = Math.min(99.9, Math.max(0, parseNum(lossPercentStr)));
      const lossGrams = netStartGrams * (pct / 100);
      const remainGrams = Math.max(0, netStartGrams - lossGrams);
      // Amount of raw gold needed BEFORE crafting to finish with exactly netStartGrams
      const neededGrossGrams = pct < 99.9 ? netStartGrams / (1 - pct / 100) : 0;
      const compensateGrams = Math.max(0, neededGrossGrams - netStartGrams);

      return {
        grossGrams,
        stoneGrams,
        netStartGrams,
        lossGrams,
        remainGrams,
        lossPercent: pct,
        neededGrossGrams,
        compensateGrams,
        isGain: false,
        lossValueVnd: (lossGrams / 3.75) * pricePerChi,
        remainValueVnd: (remainGrams / 3.75) * pricePerChi,
        pricePerChi,
      };
    }

    const afterVal = Math.max(0, parseNum(afterWeightStr));
    const afterGrams = afterVal * GRAMS_PER_UNIT[lossUnit];
    const diffGrams = netStartGrams - afterGrams; // positive = hao, negative = dư
    const lossPercent = netStartGrams > 0 ? (diffGrams / netStartGrams) * 100 : 0;

    return {
      grossGrams,
      stoneGrams,
      netStartGrams,
      lossGrams: diffGrams,
      remainGrams: afterGrams,
      lossPercent,
      neededGrossGrams: 0,
      compensateGrams: 0,
      isGain: diffGrams < -1e-7,
      lossValueVnd: (Math.abs(diffGrams) / 3.75) * pricePerChi,
      remainValueVnd: (afterGrams / 3.75) * pricePerChi,
      pricePerChi,
    };
  }, [
    initialWeightStr,
    lossUnit,
    stoneDeductStr,
    stoneDeductUnit,
    lossMode,
    lossPercentStr,
    afterWeightStr,
    pricePerChiStr,
  ]);

  // --- Handlers for Tab 2 (Unit converter) ---
  const handleConvInputChange = (unit: WeightUnit, rawValue: string) => {
    const val = Math.max(0, parseNum(rawValue));
    const grams = val * GRAMS_PER_UNIT[unit];
    setConvGram(grams);
    const fmt = (n: number) =>
      n === 0 ? '' : Number(n.toFixed(4)).toString();
    setConvInputs({
      luong: unit === 'luong' ? rawValue : fmt(grams / GRAMS_PER_UNIT.luong),
      chi: unit === 'chi' ? rawValue : fmt(grams / GRAMS_PER_UNIT.chi),
      phan: unit === 'phan' ? rawValue : fmt(grams / GRAMS_PER_UNIT.phan),
      ly: unit === 'ly' ? rawValue : fmt(grams / GRAMS_PER_UNIT.ly),
      gram: unit === 'gram' ? rawValue : fmt(grams),
    });
  };

  // --- Calculations for Tab 2 (Purity conversion) ---
  const purityResult = useMemo(() => {
    const weightVal = Math.max(0, parseNum(purityWeightStr));
    const totalGrams = weightVal * GRAMS_PER_UNIT[purityUnit];
    const srcPct = Math.min(100, Math.max(0, parseNum(sourcePurityStr)));
    const dstPct = Math.min(100, Math.max(0, parseNum(targetPurityStr)));

    const pure24kGrams = totalGrams * (srcPct / 100);
    const alloyGrams = Math.max(0, totalGrams - pure24kGrams);
    const equivalentTargetGrams = dstPct > 0 ? pure24kGrams / (dstPct / 100) : 0;

    // To upgrade from lower purity to higher purity by adding 24K (99.99%):
    // (pure24k + x * 0.9999) / (total + x) = dstPct / 100
    let add24kGrams = 0;
    let addAlloyGrams = 0;
    if (totalGrams > 0 && dstPct > srcPct && dstPct < 99.99) {
      add24kGrams = (totalGrams * (dstPct - srcPct)) / (99.99 - dstPct);
    } else if (totalGrams > 0 && dstPct > 0 && dstPct < srcPct) {
      // To lower purity by adding alloy: pure24k / (total + y) = dstPct / 100
      addAlloyGrams = equivalentTargetGrams - totalGrams;
    }

    return {
      totalGrams,
      srcPct,
      dstPct,
      pure24kGrams,
      alloyGrams,
      equivalentTargetGrams,
      add24kGrams,
      addAlloyGrams,
    };
  }, [purityWeightStr, purityUnit, sourcePurityStr, targetPurityStr]);

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onNotify('success', 'Đã sao chép kết quả tính.');
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      onNotify('error', 'Trình duyệt chưa cho phép sao chép tự động.');
    }
  };

  const handleSaveLossEntry = () => {
    if (lossResult.netStartGrams <= 0) {
      onNotify('error', 'Vui lòng nhập trọng lượng vàng trước khi lưu.');
      return;
    }
    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')} · ${String(now.getDate()).padStart(2, '0')}/${String(
      now.getMonth() + 1
    ).padStart(2, '0')}`;
    const label = noteStr.trim() || (lossMode === 'by_percent' ? 'Tính hao theo %' : 'Đối chiếu hao thực tế');
    const summary = `Vàng gốc ${fmtNum(lossResult.netStartGrams / 3.75, 4)} chỉ → Còn ${fmtNum(
      lossResult.remainGrams / 3.75,
      4
    )} chỉ (${lossResult.isGain ? 'Dư' : 'Hao'} ${fmtNum(Math.abs(lossResult.lossPercent), 2)}%)`;
    const detail = `${lossResult.isGain ? 'Dư' : 'Hao'}: ${formatChiPhanLy(
      Math.abs(lossResult.lossGrams)
    )} (${fmtNum(Math.abs(lossResult.lossGrams), 3)}g)${
      lossResult.pricePerChi > 0 ? ` · Tiền hao: ${fmtVnd(lossResult.lossValueVnd)}` : ''
    }`;

    const entry: SavedCalcEntry = {
      id: `gc_${Date.now()}`,
      label,
      summary,
      detail,
      createdAt: timeStr,
    };
    setHistory((prev) => [entry, ...prev].slice(0, 20));
    setNoteStr('');
    onNotify('success', 'Đã lưu phép tính vào danh sách gần đây.');
  };

  const handleResetLoss = () => {
    setInitialWeightStr('1');
    setLossPercentStr('3');
    setAfterWeightStr('0.97');
    setStoneDeductStr('');
    setPricePerChiStr('');
    setNoteStr('');
  };

  const copySummaryText = useMemo(() => {
    const lines = [
      `[Tính trọng lượng & hao vàng HT23]${noteStr.trim() ? ` - ${noteStr.trim()}` : ''}`,
      `- Trọng lượng vàng ban đầu: ${fmtNum(lossResult.netStartGrams / 3.75, 4)} chỉ (${formatChiPhanLy(
        lossResult.netStartGrams
      )} · ${fmtNum(lossResult.netStartGrams, 3)} g)`,
    ];
    if (lossResult.stoneGrams > 0) {
      lines.push(
        `- Đã trừ đá: ${fmtNum(lossResult.stoneGrams, 3)} g (${fmtNum(
          lossResult.stoneGrams / 0.2,
          2
        )} ct)`
      );
    }
    lines.push(
      `- ${lossResult.isGain ? 'Dư cân' : 'Hao vàng'} (${fmtNum(
        Math.abs(lossResult.lossPercent),
        2
      )}%): ${fmtNum(Math.abs(lossResult.lossGrams) / 3.75, 4)} chỉ (${formatChiPhanLy(
        Math.abs(lossResult.lossGrams)
      )} · ${fmtNum(Math.abs(lossResult.lossGrams), 3)} g)`
    );
    lines.push(
      `- Trọng lượng còn lại: ${fmtNum(lossResult.remainGrams / 3.75, 4)} chỉ (${formatChiPhanLy(
        lossResult.remainGrams
      )} · ${fmtNum(lossResult.remainGrams, 3)} g)`
    );
    if (lossResult.pricePerChi > 0) {
      lines.push(`- Giá trị hao: ${fmtVnd(lossResult.lossValueVnd)}`);
      lines.push(`- Giá trị còn lại: ${fmtVnd(lossResult.remainValueVnd)}`);
    }
    return lines.join('\n');
  }, [lossResult, noteStr]);

  return (
    <div className="max-w-5xl mx-auto space-y-3 sm:space-y-4">
      {/* Segmented Switcher: 2 Main Calculators */}
      <div className="inline-flex w-full sm:w-auto items-center gap-1 rounded-xl bg-[#edf1f7] p-1 border border-[#dce3ee]">
        <button
          type="button"
          onClick={() => setActiveTab('loss')}
          className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 sm:px-5 py-2 text-[12.5px] sm:text-[14px] font-extrabold transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'loss'
              ? 'bg-[#243b70] text-white shadow-xs'
              : 'text-[#475569] hover:text-[#0f172a]'
          }`}
        >
          <Scale className="w-4 h-4 shrink-0" />
          <span>Tính hao vàng</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('convert')}
          className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 sm:px-5 py-2 text-[12.5px] sm:text-[14px] font-extrabold transition-all cursor-pointer whitespace-nowrap ${
            activeTab === 'convert'
              ? 'bg-[#243b70] text-white shadow-xs'
              : 'text-[#475569] hover:text-[#0f172a]'
          }`}
        >
          <ArrowRightLeft className="w-4 h-4 shrink-0" />
          <span>Quy đổi trọng lượng &amp; tuổi</span>
        </button>
      </div>

      {/* ==================== TAB 1: TÍNH HAO VÀNG ==================== */}
      {activeTab === 'loss' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 items-start">
          {/* Input Panel */}
          <section className="lg:col-span-7 bg-white rounded-2xl border border-[#dce3ee] shadow-[0_2px_10px_rgba(15,23,42,0.04)] p-3.5 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 rounded-xl bg-[#f1f5f9] p-1">
                <button
                  type="button"
                  onClick={() => setLossMode('by_percent')}
                  className={`px-3 py-1.5 rounded-lg text-[12px] sm:text-[13px] font-bold transition-colors cursor-pointer ${
                    lossMode === 'by_percent'
                      ? 'bg-white text-[#243b70] shadow-xs'
                      : 'text-[#64748b] hover:text-[#0f172a]'
                  }`}
                >
                  Tính theo % hao
                </button>
                <button
                  type="button"
                  onClick={() => setLossMode('by_actual')}
                  className={`px-3 py-1.5 rounded-lg text-[12px] sm:text-[13px] font-bold transition-colors cursor-pointer ${
                    lossMode === 'by_actual'
                      ? 'bg-white text-[#243b70] shadow-xs'
                      : 'text-[#64748b] hover:text-[#0f172a]'
                  }`}
                >
                  Cân trước &amp; sau
                </button>
              </div>

              <button
                type="button"
                onClick={handleResetLoss}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#e2e8f0] bg-white hover:bg-[#f8fafc] text-[12px] font-semibold text-[#64748b] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Đặt lại</span>
              </button>
            </div>

            {/* Unit + Initial Weight */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-5">
                <label className="block text-[11.5px] sm:text-[12.5px] font-bold text-[#334155] mb-1">
                  Đơn vị cân
                </label>
                <select
                  value={lossUnit}
                  onChange={(e) => setLossUnit(e.target.value as WeightUnit)}
                  className="w-full h-[40px] rounded-xl border border-[#dce3ee] bg-white px-3 text-[13px] sm:text-[14px] font-bold text-[#0f172a] focus:border-[#243b70] focus:outline-none"
                >
                  {(Object.keys(UNIT_LABELS) as WeightUnit[]).map((u) => (
                    <option key={u} value={u}>
                      {UNIT_LABELS[u]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-7">
                <label className="block text-[11.5px] sm:text-[12.5px] font-bold text-[#334155] mb-1">
                  Trọng lượng ban đầu ({UNIT_LABELS[lossUnit]})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={initialWeightStr}
                  onChange={(e) => setInitialWeightStr(e.target.value)}
                  placeholder="Ví dụ: 1.5"
                  className="w-full h-[40px] rounded-xl border border-[#dce3ee] bg-white px-3 text-[14px] sm:text-[15px] font-extrabold text-[#0f172a] tabular-nums focus:border-[#243b70] focus:outline-none"
                />
              </div>
            </div>

            {/* Mode-Specific Field */}
            {lossMode === 'by_percent' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11.5px] sm:text-[12.5px] font-bold text-[#334155]">
                    Tỷ lệ hao vàng (%)
                  </label>
                  <span className="text-[11px] font-semibold text-[#64748b]">
                    Chọn nhanh hoặc tự nhập
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={lossPercentStr}
                    onChange={(e) => setLossPercentStr(e.target.value)}
                    placeholder="%"
                    className="w-24 h-[38px] rounded-xl border border-[#dce3ee] bg-white px-3 text-[14px] font-extrabold text-[#b45309] tabular-nums focus:border-[#243b70] focus:outline-none"
                  />
                  {LOSS_PERCENT_PRESETS.map((pct) => {
                    const active = Math.abs(parseNum(lossPercentStr) - pct) < 1e-6;
                    return (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setLossPercentStr(String(pct))}
                        className={`h-[34px] px-2.5 rounded-lg border text-[12px] font-bold tabular-nums transition-colors cursor-pointer ${
                          active
                            ? 'border-[#f59e0b] bg-[#fef3c7] text-[#92400e]'
                            : 'border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#eef2f6] text-[#475569]'
                        }`}
                      >
                        {pct}%
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-[11.5px] sm:text-[12.5px] font-bold text-[#334155] mb-1">
                  Trọng lượng sau khi chế tác / thu lại ({UNIT_LABELS[lossUnit]})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={afterWeightStr}
                  onChange={(e) => setAfterWeightStr(e.target.value)}
                  placeholder="Ví dụ: 0.96"
                  className="w-full h-[40px] rounded-xl border border-[#dce3ee] bg-white px-3 text-[14px] sm:text-[15px] font-extrabold text-[#0f172a] tabular-nums focus:border-[#243b70] focus:outline-none"
                />
              </div>
            )}

            {/* Optional Stone Deduction & Price per Chỉ */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-[#f1f5f9]">
              <div>
                <label className="flex items-center gap-1 text-[11.5px] sm:text-[12px] font-bold text-[#475569] mb-1">
                  <Gem className="w-3.5 h-3.5 text-[#0e7490]" />
                  <span>Trừ trọng lượng đá (tùy chọn)</span>
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={stoneDeductStr}
                    onChange={(e) => setStoneDeductStr(e.target.value)}
                    placeholder="0"
                    className="flex-1 min-w-0 h-[38px] rounded-xl border border-[#dce3ee] bg-white px-2.5 text-[13.5px] font-bold text-[#0f172a] tabular-nums focus:border-[#243b70] focus:outline-none"
                  />
                  <select
                    value={stoneDeductUnit}
                    onChange={(e) => setStoneDeductUnit(e.target.value as StoneUnit)}
                    className="h-[38px] rounded-xl border border-[#dce3ee] bg-[#f8fafc] px-2 text-[12px] font-bold text-[#334155] focus:outline-none"
                  >
                    <option value="ct">Carat (ct)</option>
                    <option value="gram">Gram (g)</option>
                    <option value="phan">Phân</option>
                    <option value="ly">Ly</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11.5px] sm:text-[12px] font-bold text-[#475569] mb-1">
                  Đơn giá vàng / 1 chỉ (đ · tùy chọn)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={pricePerChiStr}
                  onChange={(e) => {
                    const num = parseVnd(e.target.value);
                    setPricePerChiStr(num > 0 ? num.toLocaleString('vi-VN') : '');
                  }}
                  placeholder="Ví dụ: 8.500.000"
                  className="w-full h-[38px] rounded-xl border border-[#dce3ee] bg-white px-3 text-[13.5px] font-bold text-[#0f172a] tabular-nums focus:border-[#243b70] focus:outline-none"
                />
              </div>
            </div>

            {/* Optional Note + Action Buttons */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
              <input
                type="text"
                value={noteStr}
                onChange={(e) => setNoteStr(e.target.value)}
                placeholder="Ghi chú mã hàng / tên khách (tùy chọn)..."
                maxLength={100}
                className="flex-1 h-[38px] rounded-xl border border-[#dce3ee] bg-[#f8fafc] px-3 text-[12.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:bg-white focus:border-[#243b70] focus:outline-none"
              />
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleSaveLossEntry}
                  className="flex-1 sm:flex-initial h-[38px] px-3.5 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] text-white text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <BookmarkPlus className="w-4 h-4" />
                  <span>Lưu kết quả</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyText('current_loss', copySummaryText)}
                  className="h-[38px] px-3 rounded-xl border border-[#dce3ee] bg-white hover:bg-[#f1f5f9] text-[#334155] text-[12.5px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {copiedId === 'current_loss' ? (
                    <Check className="w-4 h-4 text-[#15803d]" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  <span>Chép</span>
                </button>
              </div>
            </div>
          </section>

          {/* Live Results Panel */}
          <section className="lg:col-span-5 bg-white rounded-2xl border border-[#dce3ee] shadow-[0_2px_10px_rgba(15,23,42,0.04)] overflow-hidden">
            <div className="px-4 py-3 bg-[#243b70] text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calculator className="w-4.5 h-4.5 text-[#fcd34d]" />
                <h2 className="text-[14px] sm:text-[15px] font-extrabold">Kết quả tính toán</h2>
              </div>
              <span className="text-[11px] font-semibold text-white/80">1 chỉ = 3,75g</span>
            </div>

            <div className="p-3.5 sm:p-4 space-y-2.5">
              {lossResult.stoneGrams > 0 && (
                <div className="rounded-xl bg-[#ecfeff] border border-[#a5f3fc] px-3 py-2 flex items-center justify-between gap-2 text-[12px]">
                  <span className="font-semibold text-[#0e7490]">Vàng gốc sau trừ đá</span>
                  <span className="font-extrabold text-[#0f172a] tabular-nums">
                    {fmtNum(lossResult.netStartGrams / 3.75, 4)} chỉ ({fmtNum(lossResult.netStartGrams, 3)} g)
                  </span>
                </div>
              )}

              {/* Highlight 1: Hao vàng */}
              <div
                className={`rounded-xl border p-3 ${
                  lossResult.isGain
                    ? 'bg-[#ecfdf5] border-[#a7f3d0]'
                    : 'bg-[#fffbeb] border-[#fde68a]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-[11.5px] font-bold uppercase tracking-wide ${
                      lossResult.isGain ? 'text-[#047857]' : 'text-[#b45309]'
                    }`}
                  >
                    {lossResult.isGain ? 'Lượng vàng dư cân' : 'Lượng vàng hao'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11.5px] font-extrabold tabular-nums ${
                      lossResult.isGain
                        ? 'bg-[#d1fae5] text-[#047857]'
                        : 'bg-[#fef3c7] text-[#92400e]'
                    }`}
                  >
                    {fmtNum(Math.abs(lossResult.lossPercent), 2)}%
                  </span>
                </div>
                <p className="mt-1 text-[20px] sm:text-[22px] font-black text-[#0f172a] tabular-nums leading-tight">
                  {fmtNum(Math.abs(lossResult.lossGrams) / 3.75, 4)} chỉ
                </p>
                <p className="mt-0.5 text-[12px] font-semibold text-[#475569] tabular-nums">
                  {formatChiPhanLy(Math.abs(lossResult.lossGrams))} ·{' '}
                  {fmtNum(Math.abs(lossResult.lossGrams), 3)} gram
                </p>
                {lossResult.pricePerChi > 0 && (
                  <p className="mt-1 text-[12.5px] font-extrabold text-[#b45309] tabular-nums">
                    Thành tiền hao: {fmtVnd(lossResult.lossValueVnd)}
                  </p>
                )}
              </div>

              {/* Highlight 2: Còn lại */}
              <div className="rounded-xl border border-[#cbd7f0] bg-[#eef2fb]/70 p-3">
                <span className="text-[11.5px] font-bold uppercase tracking-wide text-[#243b70]">
                  Trọng lượng thành phẩm / còn lại
                </span>
                <p className="mt-1 text-[20px] sm:text-[22px] font-black text-[#0f172a] tabular-nums leading-tight">
                  {fmtNum(lossResult.remainGrams / 3.75, 4)} chỉ
                </p>
                <p className="mt-0.5 text-[12px] font-semibold text-[#475569] tabular-nums">
                  {formatChiPhanLy(lossResult.remainGrams)} ·{' '}
                  {fmtNum(lossResult.remainGrams, 3)} gram
                </p>
                {lossResult.pricePerChi > 0 && (
                  <p className="mt-1 text-[12.5px] font-extrabold text-[#243b70] tabular-nums">
                    Giá trị còn lại: {fmtVnd(lossResult.remainValueVnd)}
                  </p>
                )}
              </div>

              {/* Bonus: Gold needed to compensate loss in by_percent mode */}
              {lossMode === 'by_percent' && lossResult.lossPercent > 0 && lossResult.netStartGrams > 0 && (
                <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 py-2.5 text-[12px] space-y-0.5">
                  <p className="font-bold text-[#334155]">
                    Nếu muốn thành phẩm đạt đúng {fmtNum(lossResult.netStartGrams / 3.75, 4)} chỉ:
                  </p>
                  <p className="text-[#475569] tabular-nums">
                    Cần cấp tổng{' '}
                    <strong className="text-[#0f172a]">
                      {fmtNum(lossResult.neededGrossGrams / 3.75, 4)} chỉ
                    </strong>{' '}
                    ({fmtNum(lossResult.neededGrossGrams, 3)} g) · bù thêm{' '}
                    <strong className="text-[#b45309]">
                      +{fmtNum(lossResult.compensateGrams / 3.75, 4)} chỉ
                    </strong>
                  </p>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 2: QUY ĐỔI TRỌNG LƯỢNG & TUỔI VÀNG ==================== */}
      {activeTab === 'convert' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 items-start">
          {/* Instant Weight Unit Converter */}
          <section className="lg:col-span-6 bg-white rounded-2xl border border-[#dce3ee] shadow-[0_2px_10px_rgba(15,23,42,0.04)] p-3.5 sm:p-5 space-y-3">
            <div>
              <h2 className="text-[14.5px] sm:text-[16px] font-extrabold text-[#0f172a]">
                Quy đổi đơn vị trọng lượng vàng
              </h2>
              <p className="text-[11.5px] sm:text-[12.5px] text-[#64748b] mt-0.5">
                Nhập vào bất kỳ ô nào — hệ thống tự quy đổi chuẩn Việt Nam (1 lượng = 10 chỉ = 37,5g)
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {(['chi', 'gram', 'phan', 'ly', 'luong'] as WeightUnit[]).map((u) => (
                <div key={u} className={u === 'luong' ? 'col-span-2' : ''}>
                  <label className="block text-[11.5px] font-bold text-[#334155] mb-1">
                    {UNIT_LABELS[u]}
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={convInputs[u]}
                    onChange={(e) => handleConvInputChange(u, e.target.value)}
                    placeholder="0"
                    className="w-full h-[38px] rounded-xl border border-[#dce3ee] bg-white px-3 text-[14px] font-extrabold text-[#0f172a] tabular-nums focus:border-[#243b70] focus:outline-none"
                  />
                </div>
              ))}
            </div>

            <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-3 py-2.5 flex items-center justify-between gap-2 flex-wrap text-[12.5px]">
              <span className="font-semibold text-[#64748b]">Đọc theo chỉ · phân · ly:</span>
              <span className="font-extrabold text-[#243b70] tabular-nums">
                {formatChiPhanLy(convGram)}
              </span>
            </div>
          </section>

          {/* Gold Purity (Tuổi vàng 10K / 14K / 18K / 24K) Converter */}
          <section className="lg:col-span-6 bg-white rounded-2xl border border-[#dce3ee] shadow-[0_2px_10px_rgba(15,23,42,0.04)] p-3.5 sm:p-5 space-y-3">
            <div>
              <h2 className="text-[14.5px] sm:text-[16px] font-extrabold text-[#0f172a]">
                Quy đổi tuổi vàng &amp; pha hội
              </h2>
              <p className="text-[11.5px] sm:text-[12.5px] text-[#64748b] mt-0.5">
                Tính lượng vàng 24K nguyên chất &amp; công thức lên tuổi / hạ tuổi vàng
              </p>
            </div>

            <div className="grid grid-cols-12 gap-2">
              <div className="col-span-7">
                <label className="block text-[11.5px] font-bold text-[#334155] mb-1">
                  Trọng lượng vàng hiện có
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={purityWeightStr}
                  onChange={(e) => setPurityWeightStr(e.target.value)}
                  className="w-full h-[38px] rounded-xl border border-[#dce3ee] bg-white px-3 text-[14px] font-extrabold text-[#0f172a] tabular-nums focus:border-[#243b70] focus:outline-none"
                />
              </div>
              <div className="col-span-5">
                <label className="block text-[11.5px] font-bold text-[#334155] mb-1">Đơn vị</label>
                <select
                  value={purityUnit}
                  onChange={(e) => setPurityUnit(e.target.value as WeightUnit)}
                  className="w-full h-[38px] rounded-xl border border-[#dce3ee] bg-white px-2.5 text-[13px] font-bold text-[#0f172a] focus:outline-none"
                >
                  <option value="chi">Chỉ</option>
                  <option value="gram">Gram (g)</option>
                  <option value="phan">Phân</option>
                  <option value="luong">Lượng</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-bold text-[#334155]">
                  Tuổi vàng hiện có (%)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={sourcePurityStr}
                  onChange={(e) => setSourcePurityStr(e.target.value)}
                  className="w-full h-[38px] rounded-xl border border-[#dce3ee] bg-white px-3 text-[14px] font-extrabold text-[#b45309] tabular-nums focus:border-[#243b70] focus:outline-none"
                />
                <div className="flex flex-wrap gap-1">
                  {GOLD_PURITY_PRESETS.map((p) => (
                    <button
                      key={`src-${p.id}`}
                      type="button"
                      onClick={() => setSourcePurityStr(String(p.purity))}
                      className={`px-2 py-0.5 rounded-md border text-[10.5px] font-bold cursor-pointer ${
                        Math.abs(parseNum(sourcePurityStr) - p.purity) < 0.05
                          ? 'border-[#f59e0b] bg-[#fef3c7] text-[#92400e]'
                          : 'border-[#e2e8f0] bg-[#f8fafc] text-[#475569]'
                      }`}
                    >
                      {p.id.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11.5px] font-bold text-[#334155]">
                  Tuổi vàng muốn đổi (%)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={targetPurityStr}
                  onChange={(e) => setTargetPurityStr(e.target.value)}
                  className="w-full h-[38px] rounded-xl border border-[#dce3ee] bg-white px-3 text-[14px] font-extrabold text-[#243b70] tabular-nums focus:border-[#243b70] focus:outline-none"
                />
                <div className="flex flex-wrap gap-1">
                  {GOLD_PURITY_PRESETS.map((p) => (
                    <button
                      key={`dst-${p.id}`}
                      type="button"
                      onClick={() => setTargetPurityStr(String(p.purity))}
                      className={`px-2 py-0.5 rounded-md border text-[10.5px] font-bold cursor-pointer ${
                        Math.abs(parseNum(targetPurityStr) - p.purity) < 0.05
                          ? 'border-[#243b70] bg-[#eef2fb] text-[#243b70]'
                          : 'border-[#e2e8f0] bg-[#f8fafc] text-[#475569]'
                      }`}
                    >
                      {p.id.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-[#f8fafc] border border-[#dce3ee] p-3 space-y-2 text-[12.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#475569]">Vàng nguyên chất (24K):</span>
                <span className="font-extrabold text-[#b45309] tabular-nums">
                  {fmtNum(purityResult.pure24kGrams / 3.75, 4)} chỉ ({fmtNum(purityResult.pure24kGrams, 3)} g)
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#475569]">Hợp kim (hội):</span>
                <span className="font-bold text-[#334155] tabular-nums">
                  {fmtNum(purityResult.alloyGrams / 3.75, 4)} chỉ ({fmtNum(purityResult.alloyGrams, 3)} g)
                </span>
              </div>
              <div className="pt-1.5 border-t border-[#e2e8f0] flex items-center justify-between gap-2">
                <span className="font-bold text-[#243b70]">
                  Quy đổi sang vàng {fmtNum(purityResult.dstPct, 2)}%:
                </span>
                <span className="font-black text-[#0f172a] text-[14px] tabular-nums">
                  {fmtNum(purityResult.equivalentTargetGrams / 3.75, 4)} chỉ ({fmtNum(purityResult.equivalentTargetGrams, 3)} g)
                </span>
              </div>

              {purityResult.add24kGrams > 0 && (
                <div className="rounded-lg bg-[#fffbeb] border border-[#fde68a] px-2.5 py-2 text-[12px] text-[#92400e]">
                  Để nâng từ <strong>{fmtNum(purityResult.srcPct, 2)}%</strong> lên{' '}
                  <strong>{fmtNum(purityResult.dstPct, 2)}%</strong>: thêm{' '}
                  <strong className="tabular-nums">
                    {fmtNum(purityResult.add24kGrams / 3.75, 4)} chỉ vàng 24K
                  </strong>{' '}
                  ({fmtNum(purityResult.add24kGrams, 3)} g) → tổng sau nấu{' '}
                  <strong className="tabular-nums">
                    {fmtNum((purityResult.totalGrams + purityResult.add24kGrams) / 3.75, 4)} chỉ
                  </strong>.
                </div>
              )}

              {purityResult.addAlloyGrams > 0 && (
                <div className="rounded-lg bg-[#eef2fb] border border-[#cbd7f0] px-2.5 py-2 text-[12px] text-[#243b70]">
                  Để hạ từ <strong>{fmtNum(purityResult.srcPct, 2)}%</strong> xuống{' '}
                  <strong>{fmtNum(purityResult.dstPct, 2)}%</strong>: pha thêm{' '}
                  <strong className="tabular-nums">
                    {fmtNum(purityResult.addAlloyGrams / 3.75, 4)} chỉ hội
                  </strong>{' '}
                  ({fmtNum(purityResult.addAlloyGrams, 3)} g) → tổng sau nấu{' '}
                  <strong className="tabular-nums">
                    {fmtNum(purityResult.equivalentTargetGrams / 3.75, 4)} chỉ
                  </strong>.
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* ==================== SAVED HISTORY ==================== */}
      {history.length > 0 && (
        <section className="bg-white rounded-2xl border border-[#dce3ee] shadow-[0_2px_10px_rgba(15,23,42,0.04)] overflow-hidden">
          <div className="px-3.5 py-2.5 sm:px-4 border-b border-[#eef2f6] flex items-center justify-between gap-2">
            <h3 className="text-[13px] sm:text-[14px] font-extrabold text-[#0f172a]">
              Phép tính đã lưu ({history.length})
            </h3>
            <button
              type="button"
              onClick={() => setHistory([])}
              className="text-[11.5px] font-bold text-[#dc2626] hover:underline cursor-pointer"
            >
              Xóa tất cả
            </button>
          </div>

          <div className="divide-y divide-[#f1f5f9]">
            {history.map((item) => (
              <div
                key={item.id}
                className="px-3.5 py-2.5 sm:px-4 flex items-start justify-between gap-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[12.5px] sm:text-[13.5px] font-extrabold text-[#0f172a]">
                      {item.label}
                    </span>
                    <span className="text-[11px] font-medium text-[#94a3b8] tabular-nums">
                      {item.createdAt}
                    </span>
                  </div>
                  <p className="text-[12px] sm:text-[12.5px] font-bold text-[#243b70] mt-0.5 tabular-nums">
                    {item.summary}
                  </p>
                  <p className="text-[11.5px] text-[#64748b] tabular-nums">{item.detail}</p>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(item.id, `${item.label}\n${item.summary}\n${item.detail}`)
                    }
                    aria-label="Sao chép kết quả"
                    className="h-8 w-8 rounded-lg border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[#475569] inline-flex items-center justify-center cursor-pointer"
                  >
                    {copiedId === item.id ? (
                      <Check className="w-3.5 h-3.5 text-[#15803d]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setHistory((prev) => prev.filter((x) => x.id !== item.id))}
                    aria-label="Xóa dòng này"
                    className="h-8 w-8 rounded-lg border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[#be123c] inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
