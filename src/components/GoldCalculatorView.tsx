import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Check,
  CheckCircle2,
  Copy,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  Trash2,
} from 'lucide-react';
import {
  fetchLiveGoldPrices,
  loadCachedGoldPrice,
  type GoldPriceData,
} from '../services/goldPriceApi';

interface GoldCalculatorViewProps {
  onNotify: (type: 'success' | 'error', message: string) => void;
}

type CalcTab = 'loss' | 'convert';
type WeightUnit = 'chi' | 'phan' | 'ly' | 'gram' | 'luong' | 'carat';
type LossInputUnit = 'chi' | 'gram';

interface SavedLossRow {
  id: string;
  label: string;
  goldType: string;
  initialChi: number;
  afterChi: number;
  diffChi: number;
  allowedPct: number;
  allowedLossChi: number;
  excessChi: number;
  buybackPrice: number;
  exactAmountVnd: number;
  roundedAmountVnd: number;
  createdAt: string;
  copyText: string;
}

// Standard Vietnamese gold weights: 1 Lượng = 10 Chỉ = 100 Phân = 1000 Ly = 37.5g; 1 Carat = 0.2g
const GRAMS_PER_UNIT: Record<WeightUnit, number> = {
  luong: 37.5,
  chi: 3.75,
  phan: 0.375,
  ly: 0.0375,
  gram: 1,
  carat: 0.2,
};

const UNIT_LABELS: Record<WeightUnit, string> = {
  chi: 'Chỉ',
  gram: 'Gram (g)',
  phan: 'Phân',
  ly: 'Ly',
  luong: 'Lượng (Cây)',
  carat: 'Carat (ct)',
};

const ALLOWED_LOSS_PRESETS = [3, 2, 4, 5];
const HISTORY_STORAGE_KEY = 'ht23_gold_loss_table_v3';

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

function round3(n: number): number {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

function trunc3(n: number): number {
  if (n <= 0) return 0;
  return Math.floor(n * 1000 + 1e-9) / 1000;
}

function fmtNum(val: number, maxDecimals = 3): string {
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

/** Format weight in grams as Vietnamese jewelry notation: e.g. "1 chỉ 2 phân 5,3 ly" */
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

function readSavedRows(): SavedLossRow[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
  } catch {
    return [];
  }
}

function extractShortGoldLabel(name: string): string {
  const upper = name.toUpperCase();
  if (upper.includes('24K') || upper.includes('999')) return 'Vàng 24K';
  if (upper.includes('18K') || upper.includes('750')) return 'Vàng 18K';
  if (upper.includes('14K') || upper.includes('585')) return 'Vàng 14K';
  if (upper.includes('10K') || upper.includes('417') || upper.includes('416')) return 'Vàng 10K';
  return name.trim().slice(0, 24);
}

export const GoldCalculatorView: React.FC<GoldCalculatorViewProps> = ({ onNotify }) => {
  const [mobileTab, setMobileTab] = useState<CalcTab>('loss');

  // Live Huy Thanh buyback prices
  const [goldPriceData, setGoldPriceData] = useState<GoldPriceData | null>(() =>
    loadCachedGoldPrice()
  );
  const [isRefreshingGoldPrice, setIsRefreshingGoldPrice] = useState(false);

  // --- Section 1: Bảng tính hao vàng khi chỉnh size ---
  const [inputUnit, setInputUnit] = useState<LossInputUnit>('chi');
  const [initialWeightStr, setInitialWeightStr] = useState('');
  const [afterWeightStr, setAfterWeightStr] = useState('');
  const [allowedPctStr, setAllowedPctStr] = useState('3');
  const [selectedGoldType, setSelectedGoldType] = useState('Vàng 10K');
  const [buybackPriceStr, setBuybackPriceStr] = useState('');
  const [noteStr, setNoteStr] = useState('');
  const [hasAutoPickedPrice, setHasAutoPickedPrice] = useState(false);

  // --- Section 2: Quy đổi đơn vị trọng lượng (bao gồm Carat) ---
  const [convGram, setConvGram] = useState<number>(3.75);
  const [convInputs, setConvInputs] = useState<Record<WeightUnit, string>>({
    luong: '0.1',
    chi: '1',
    phan: '10',
    ly: '100',
    gram: '3.75',
    carat: '18.75',
  });

  // --- Saved multi-item gold loss table ---
  const [savedRows, setSavedRows] = useState<SavedLossRow[]>(() => readSavedRows());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchLiveGoldPrices({ forceRefresh: false })
      .then((fresh) => {
        if (active) setGoldPriceData(fresh);
      })
      .catch(() => {
        // silent fallback if offline
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(savedRows.slice(0, 30)));
    } catch {
      // ignore storage quota errors
    }
  }, [savedRows]);

  // Extract valid buyback price options from live Huy Thanh price board
  const liveBuybackOptions = useMemo(() => {
    if (!goldPriceData?.rows?.length) return [];
    const items: Array<{ label: string; fullName: string; buybackVnd: number }> = [];
    for (const row of goldPriceData.rows) {
      const price = parseVnd(row.buyPrice);
      if (price > 0) {
        items.push({
          label: extractShortGoldLabel(row.name),
          fullName: row.name,
          buybackVnd: price,
        });
      }
    }
    return items;
  }, [goldPriceData]);

  // Auto-fill initial buyback price from live Huy Thanh data once available
  useEffect(() => {
    if (hasAutoPickedPrice || buybackPriceStr || liveBuybackOptions.length === 0) return;
    const preferred =
      liveBuybackOptions.find((o) => o.label.includes('10K')) ||
      liveBuybackOptions.find((o) => o.label.includes('14K')) ||
      liveBuybackOptions[0];
    if (preferred) {
      setSelectedGoldType(preferred.label);
      setBuybackPriceStr(preferred.buybackVnd.toLocaleString('vi-VN'));
      setHasAutoPickedPrice(true);
    }
  }, [liveBuybackOptions, hasAutoPickedPrice, buybackPriceStr]);

  const handleRefreshLivePrices = async () => {
    setIsRefreshingGoldPrice(true);
    try {
      const fresh = await fetchLiveGoldPrices({ forceRefresh: true });
      setGoldPriceData(fresh);
      onNotify('success', 'Đã cập nhật giá vàng mua lại mới nhất từ Huy Thành.');
    } catch {
      onNotify('error', 'Không thể tải giá vàng trực tiếp lúc này.');
    } finally {
      setIsRefreshingGoldPrice(false);
    }
  };

  // --- Exact 4-Step Gold Loss Calculation ---
  const calc = useMemo(() => {
    const rawInitial = Math.max(0, parseNum(initialWeightStr));
    const rawAfter = Math.max(0, parseNum(afterWeightStr));
    const hasWeights = initialWeightStr.trim() !== '' && afterWeightStr.trim() !== '' && rawInitial > 0;

    const initialChi = inputUnit === 'chi' ? rawInitial : round3(rawInitial / 3.75);
    const afterChi = inputUnit === 'chi' ? rawAfter : round3(rawAfter / 3.75);

    const allowedPct = Math.min(100, Math.max(0, parseNum(allowedPctStr)));
    const buybackPrice = parseVnd(buybackPriceStr);

    // 1. Chênh lệch thực tế = Trọng lượng ban đầu - Trọng lượng sau chỉnh
    const diffChi = hasWeights ? round3(initialChi - afterChi) : 0;

    // 2. Hao vàng quy định = Trọng lượng ban đầu × % được phép (lấy 3 chữ số thập phân)
    const allowedLossChi = initialChi > 0 ? trunc3(initialChi * (allowedPct / 100)) : 0;

    // 3. Lượng vàng vượt định mức = Chênh lệch - Hao vàng quy định (chỉ tính phần vượt)
    const excessChi = hasWeights && diffChi > allowedLossChi ? round3(diffChi - allowedLossChi) : 0;

    // 4. Thành tiền quy đổi = Vàng vượt mức × Giá mua lại loại vàng
    const exactAmountVnd = Math.round(excessChi * buybackPrice);
    const roundedAmountVnd = Math.round(exactAmountVnd / 1000) * 1000;

    const isWeightIncreased = hasWeights && diffChi < -1e-9;
    const isWithinAllowed = hasWeights && !isWeightIncreased && excessChi <= 0;

    return {
      hasWeights,
      initialChi,
      afterChi,
      allowedPct,
      buybackPrice,
      diffChi,
      allowedLossChi,
      excessChi,
      exactAmountVnd,
      roundedAmountVnd,
      isWeightIncreased,
      isWithinAllowed,
    };
  }, [inputUnit, initialWeightStr, afterWeightStr, allowedPctStr, buybackPriceStr]);

  // --- Handlers for Section 2 (Unit converter) ---
  const handleConvInputChange = (unit: WeightUnit, rawValue: string) => {
    const val = Math.max(0, parseNum(rawValue));
    const grams = val * GRAMS_PER_UNIT[unit];
    setConvGram(grams);
    const fmt = (n: number) => (n === 0 ? '' : Number(n.toFixed(4)).toString());
    setConvInputs({
      luong: unit === 'luong' ? rawValue : fmt(grams / GRAMS_PER_UNIT.luong),
      chi: unit === 'chi' ? rawValue : fmt(grams / GRAMS_PER_UNIT.chi),
      phan: unit === 'phan' ? rawValue : fmt(grams / GRAMS_PER_UNIT.phan),
      ly: unit === 'ly' ? rawValue : fmt(grams / GRAMS_PER_UNIT.ly),
      gram: unit === 'gram' ? rawValue : fmt(grams),
      carat: unit === 'carat' ? rawValue : fmt(grams / GRAMS_PER_UNIT.carat),
    });
  };

  const buildCopyText = () => {
    const title = `BẢNG TÍNH HAO VÀNG CHỈNH SIZE${noteStr.trim() ? ` - ${noteStr.trim()}` : ''}`;
    const lines = [
      title,
      `• Trọng lượng ban đầu: ${fmtNum(calc.initialChi, 3)} chỉ`,
      `• Trọng lượng sau chỉnh: ${fmtNum(calc.afterChi, 3)} chỉ`,
      `1. Chênh lệch thực tế: ${fmtNum(calc.initialChi, 3)} - ${fmtNum(
        calc.afterChi,
        3
      )} = ${fmtNum(calc.diffChi, 3)} chỉ`,
      `2. Hao vàng cho phép (${fmtNum(calc.allowedPct, 2)}%): ${fmtNum(
        calc.initialChi,
        3
      )} × ${fmtNum(calc.allowedPct, 2)}% = ${fmtNum(calc.allowedLossChi, 3)} chỉ (miễn phí)`,
    ];

    if (calc.isWeightIncreased) {
      lines.push(
        `3. Vàng vượt định mức: 0 chỉ (tăng thêm ${fmtNum(Math.abs(calc.diffChi), 3)} chỉ)`
      );
      lines.push(`4. Thành tiền: 0 đ`);
    } else if (calc.isWithinAllowed) {
      lines.push(`3. Vàng vượt định mức: 0 chỉ (hao trong mức cho phép ${fmtNum(calc.allowedPct, 2)}%)`);
      lines.push(`4. Thành tiền: 0 đ (Miễn phí)`);
    } else {
      lines.push(
        `3. Vàng vượt định mức: ${fmtNum(calc.diffChi, 3)} - ${fmtNum(
          calc.allowedLossChi,
          3
        )} = ${fmtNum(calc.excessChi, 3)} chỉ`
      );
      lines.push(
        `4. Thành tiền (${selectedGoldType} ${fmtVnd(calc.buybackPrice)}/chỉ): ${fmtNum(
          calc.excessChi,
          3
        )} × ${fmtVnd(calc.buybackPrice)} = ${fmtVnd(calc.exactAmountVnd)} (Làm tròn: ~${fmtVnd(
          calc.roundedAmountVnd
        )})`
      );
    }
    return lines.join('\n');
  };

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onNotify('success', 'Đã sao chép kết quả tính hao vàng.');
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      onNotify('error', 'Trình duyệt chưa cho phép sao chép tự động.');
    }
  };

  const handleAddRowToTable = () => {
    if (!calc.hasWeights) {
      onNotify('error', 'Vui lòng nhập trọng lượng ban đầu và sau chỉnh.');
      return;
    }
    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(
      now.getMinutes()
    ).padStart(2, '0')} · ${String(now.getDate()).padStart(2, '0')}/${String(
      now.getMonth() + 1
    ).padStart(2, '0')}`;

    const row: SavedLossRow = {
      id: `gl_${Date.now()}`,
      label: noteStr.trim() || `Sản phẩm #${savedRows.length + 1}`,
      goldType: selectedGoldType || 'Vàng',
      initialChi: calc.initialChi,
      afterChi: calc.afterChi,
      diffChi: calc.diffChi,
      allowedPct: calc.allowedPct,
      allowedLossChi: calc.allowedLossChi,
      excessChi: calc.excessChi,
      buybackPrice: calc.buybackPrice,
      exactAmountVnd: calc.exactAmountVnd,
      roundedAmountVnd: calc.roundedAmountVnd,
      createdAt: timeStr,
      copyText: buildCopyText(),
    };
    setSavedRows((prev) => [row, ...prev].slice(0, 30));
    setNoteStr('');
    onNotify('success', 'Đã thêm vào bảng tổng hợp hao vàng.');
  };

  const handleResetInputs = () => {
    setInitialWeightStr('');
    setAfterWeightStr('');
    setAllowedPctStr('3');
    setNoteStr('');
  };

  const savedTotals = useMemo(() => {
    return savedRows.reduce(
      (acc, r) => ({
        excessChi: round3(acc.excessChi + r.excessChi),
        exactVnd: acc.exactVnd + r.exactAmountVnd,
        roundedVnd: acc.roundedVnd + r.roundedAmountVnd,
      }),
      { excessChi: 0, exactVnd: 0, roundedVnd: 0 }
    );
  }, [savedRows]);

  return (
    <div className="w-full space-y-3 sm:space-y-4 lg:space-y-5">
      {/* Mobile-only 2-Tab Switcher (PC shows full 2-row workspace) */}
      <div className="lg:hidden inline-flex w-full items-center gap-1 rounded-xl bg-[#edf1f7] p-1 border border-[#dce3ee]">
        <button
          type="button"
          onClick={() => setMobileTab('loss')}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] sm:text-[14px] font-extrabold transition-all cursor-pointer whitespace-nowrap ${
            mobileTab === 'loss'
              ? 'bg-[#243b70] text-white shadow-xs'
              : 'text-[#475569] hover:text-[#0f172a]'
          }`}
        >
          <Scale className="w-4 h-4 shrink-0" />
          <span>Bảng tính hao vàng</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileTab('convert')}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[12.5px] sm:text-[14px] font-extrabold transition-all cursor-pointer whitespace-nowrap ${
            mobileTab === 'convert'
              ? 'bg-[#243b70] text-white shadow-xs'
              : 'text-[#475569] hover:text-[#0f172a]'
          }`}
        >
          <ArrowRightLeft className="w-4 h-4 shrink-0" />
          <span>Quy đổi trọng lượng</span>
        </button>
      </div>

      {/* ==================== ROW 1: BẢNG TÍNH HAO VÀNG ==================== */}
      <div
        className={`${
          mobileTab === 'loss' ? 'grid' : 'hidden lg:grid'
        } grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 xl:gap-5 items-stretch`}
      >
        {/* Left: Input Form (5 cols on PC) */}
        <section className="lg:col-span-5 bg-white rounded-2xl border border-[#dce3ee] shadow-[0_2px_10px_rgba(15,23,42,0.04)] p-4 sm:p-5 lg:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#eef2f6]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 lg:w-11 lg:h-11 rounded-xl bg-[#eef2fb] text-[#243b70] flex items-center justify-center shrink-0">
                  <Scale className="w-5 h-5 lg:w-6 lg:h-6" />
                </div>
                <div>
                  <h2 className="text-[15px] sm:text-[17px] lg:text-[20px] font-extrabold text-[#0f172a] leading-tight">
                    Bảng tính hao vàng chỉnh size
                  </h2>
                  <p className="text-[12px] lg:text-[13.5px] text-[#64748b] mt-0.5">
                    Miễn phí hao tự nhiên trong ngưỡng cho phép (3%)
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleResetInputs}
                className="inline-flex items-center gap-1 h-8 lg:h-9 px-2.5 lg:px-3 rounded-lg border border-[#e2e8f0] bg-white hover:bg-[#f8fafc] text-[11.5px] lg:text-[13px] font-semibold text-[#64748b] cursor-pointer shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Nhập mới</span>
              </button>
            </div>

            {/* Unit selector */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] lg:text-[14.5px] font-bold text-[#334155]">
                Đơn vị trọng lượng
              </span>
              <div className="inline-flex items-center gap-1 rounded-xl bg-[#f1f5f9] p-1">
                <button
                  type="button"
                  onClick={() => setInputUnit('chi')}
                  className={`px-3.5 py-1 rounded-lg text-[12px] lg:text-[13.5px] font-bold cursor-pointer transition-colors ${
                    inputUnit === 'chi'
                      ? 'bg-[#243b70] text-white shadow-xs'
                      : 'text-[#64748b] hover:text-[#0f172a]'
                  }`}
                >
                  Chỉ
                </button>
                <button
                  type="button"
                  onClick={() => setInputUnit('gram')}
                  className={`px-3.5 py-1 rounded-lg text-[12px] lg:text-[13.5px] font-bold cursor-pointer transition-colors ${
                    inputUnit === 'gram'
                      ? 'bg-[#243b70] text-white shadow-xs'
                      : 'text-[#64748b] hover:text-[#0f172a]'
                  }`}
                >
                  Gram (g)
                </button>
              </div>
            </div>

            {/* Initial & After weights */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] sm:text-[13px] lg:text-[14.5px] font-bold text-[#334155] mb-1.5">
                  Trọng lượng ban đầu ({inputUnit === 'chi' ? 'chỉ' : 'g'})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={initialWeightStr}
                  onChange={(e) => setInitialWeightStr(e.target.value)}
                  placeholder={inputUnit === 'chi' ? 'VD: 0.787' : 'VD: 2.95'}
                  className="w-full h-[44px] lg:h-[50px] rounded-xl border border-[#cbd5e1] bg-white px-3.5 text-[16px] lg:text-[20px] font-black text-[#0f172a] placeholder:font-medium placeholder:text-[#94a3b8] tabular-nums focus:border-[#243b70] focus:ring-2 focus:ring-[#243b70]/15 focus:outline-none"
                />
                {inputUnit === 'gram' && calc.initialChi > 0 && (
                  <p className="mt-1 text-[11.5px] font-semibold text-[#64748b] tabular-nums">
                    = {fmtNum(calc.initialChi, 3)} chỉ
                  </p>
                )}
              </div>

              <div>
                <label className="block text-[12px] sm:text-[13px] lg:text-[14.5px] font-bold text-[#334155] mb-1.5">
                  Trọng lượng sau chỉnh ({inputUnit === 'chi' ? 'chỉ' : 'g'})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={afterWeightStr}
                  onChange={(e) => setAfterWeightStr(e.target.value)}
                  placeholder={inputUnit === 'chi' ? 'VD: 0.747' : 'VD: 2.80'}
                  className="w-full h-[44px] lg:h-[50px] rounded-xl border border-[#cbd5e1] bg-white px-3.5 text-[16px] lg:text-[20px] font-black text-[#0f172a] placeholder:font-medium placeholder:text-[#94a3b8] tabular-nums focus:border-[#243b70] focus:ring-2 focus:ring-[#243b70]/15 focus:outline-none"
                />
                {inputUnit === 'gram' && calc.afterChi > 0 && (
                  <p className="mt-1 text-[11.5px] font-semibold text-[#64748b] tabular-nums">
                    = {fmtNum(calc.afterChi, 3)} chỉ
                  </p>
                )}
              </div>
            </div>

            {/* Allowed loss % */}
            <div className="space-y-1.5">
              <label className="block text-[12px] sm:text-[13px] lg:text-[14.5px] font-bold text-[#334155]">
                Định mức hao cho phép (%)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  value={allowedPctStr}
                  onChange={(e) => setAllowedPctStr(e.target.value)}
                  className="w-22 h-[40px] lg:h-[44px] rounded-xl border border-[#cbd5e1] bg-white px-3 text-[15px] lg:text-[17px] font-black text-[#243b70] tabular-nums focus:border-[#243b70] focus:outline-none"
                />
                {ALLOWED_LOSS_PRESETS.map((pct) => {
                  const active = Math.abs(parseNum(allowedPctStr) - pct) < 1e-6;
                  return (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setAllowedPctStr(String(pct))}
                      className={`h-[36px] lg:h-[42px] px-3 lg:px-3.5 rounded-xl border text-[12.5px] lg:text-[14px] font-bold tabular-nums cursor-pointer transition-colors ${
                        active
                          ? 'border-[#243b70] bg-[#243b70] text-white'
                          : 'border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#eef2f6] text-[#475569]'
                      }`}
                    >
                      {pct}%{pct === 3 ? ' (Chuẩn)' : ''}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Buyback price + live Huy Thanh selector */}
            <div className="space-y-2.5 pt-3 border-t border-[#eef2f6]">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[12px] sm:text-[13px] lg:text-[14.5px] font-bold text-[#334155]">
                  Loại vàng &amp; Giá mua lại (đ/chỉ)
                </label>
                <button
                  type="button"
                  disabled={isRefreshingGoldPrice}
                  onClick={() => void handleRefreshLivePrices()}
                  className="inline-flex items-center gap-1 text-[11.5px] lg:text-[13px] font-bold text-[#243b70] hover:underline cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isRefreshingGoldPrice ? 'animate-spin' : ''}`}
                  />
                  <span>Cập nhật giá HT</span>
                </button>
              </div>

              <div className="grid grid-cols-12 gap-2">
                <input
                  type="text"
                  value={selectedGoldType}
                  onChange={(e) => setSelectedGoldType(e.target.value)}
                  placeholder="VD: Vàng 10K"
                  className="col-span-5 h-[42px] lg:h-[48px] rounded-xl border border-[#dce3ee] bg-[#f8fafc] px-3 text-[13.5px] lg:text-[15.5px] font-bold text-[#334155] focus:bg-white focus:border-[#243b70] focus:outline-none"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  value={buybackPriceStr}
                  onChange={(e) => {
                    const num = parseVnd(e.target.value);
                    setBuybackPriceStr(num > 0 ? num.toLocaleString('vi-VN') : '');
                  }}
                  placeholder="VD: 5.311.000"
                  className="col-span-7 h-[42px] lg:h-[48px] rounded-xl border border-[#cbd5e1] bg-white px-3.5 text-[15px] lg:text-[18px] font-black text-[#0f172a] placeholder:font-medium placeholder:text-[#94a3b8] tabular-nums focus:border-[#243b70] focus:outline-none"
                />
              </div>

              {liveBuybackOptions.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] lg:text-[12.5px] font-semibold text-[#64748b]">
                    Giá mua lại Huy Thành ({goldPriceData?.updatedAtText || 'Hôm nay'}):
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {liveBuybackOptions.slice(0, 6).map((opt) => {
                      const isSelected =
                        parseVnd(buybackPriceStr) === opt.buybackVnd &&
                        selectedGoldType === opt.label;
                      return (
                        <button
                          key={opt.fullName}
                          type="button"
                          onClick={() => {
                            setSelectedGoldType(opt.label);
                            setBuybackPriceStr(opt.buybackVnd.toLocaleString('vi-VN'));
                          }}
                          className={`rounded-xl border px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                            isSelected
                              ? 'border-[#243b70] bg-[#eef2fb] text-[#243b70]'
                              : 'border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#eef2fb]/60 text-[#334155]'
                          }`}
                        >
                          <div className="text-[11.5px] lg:text-[13px] font-extrabold truncate">
                            {opt.label}
                          </div>
                          <div className="text-[11px] lg:text-[12.5px] font-bold text-[#64748b] tabular-nums">
                            {opt.buybackVnd.toLocaleString('vi-VN')} đ
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Note + Add to Table / Copy */}
          <div className="space-y-2.5 pt-3 border-t border-[#eef2f6]">
            <input
              type="text"
              value={noteStr}
              onChange={(e) => setNoteStr(e.target.value)}
              placeholder="Ghi chú mã sản phẩm / tên khách (tùy chọn)..."
              maxLength={100}
              className="w-full h-[40px] lg:h-[44px] rounded-xl border border-[#dce3ee] bg-[#f8fafc] px-3.5 text-[13px] lg:text-[14.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:bg-white focus:border-[#243b70] focus:outline-none"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleAddRowToTable}
                className="h-[42px] lg:h-[46px] px-3.5 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] text-white text-[13px] lg:text-[15px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4 lg:w-5 lg:h-5 shrink-0" />
                <span>Thêm vào bảng</span>
              </button>
              <button
                type="button"
                disabled={!calc.hasWeights}
                onClick={() => void handleCopyText('current_loss', buildCopyText())}
                className="h-[42px] lg:h-[46px] px-3.5 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] disabled:opacity-50 text-[#0f172a] text-[13px] lg:text-[15px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {copiedId === 'current_loss' ? (
                  <Check className="w-4 h-4 lg:w-5 lg:h-5 text-[#15803d] shrink-0" />
                ) : (
                  <Copy className="w-4 h-4 lg:w-5 lg:h-5 shrink-0" />
                )}
                <span>Chép kết quả</span>
              </button>
            </div>
          </div>
        </section>

        {/* Right: Clean Structured Gold Loss Calculation Table (7 cols on PC) */}
        <section className="lg:col-span-7 bg-white rounded-2xl border border-[#dce3ee] shadow-[0_2px_10px_rgba(15,23,42,0.04)] p-4 sm:p-5 lg:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            {/* Top 3 KPI Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 lg:gap-3">
              <div className="rounded-xl bg-[#f8fafc] border border-[#dce3ee] p-3.5 lg:p-4">
                <p className="text-[11.5px] lg:text-[13px] font-bold text-[#64748b]">
                  Chênh lệch thực tế
                </p>
                <p className="mt-1 text-[20px] lg:text-[24px] font-black text-[#0f172a] tabular-nums leading-tight">
                  {calc.hasWeights
                    ? `${calc.isWeightIncreased ? '+' : ''}${fmtNum(Math.abs(calc.diffChi), 3)} chỉ`
                    : '—'}
                </p>
                <p className="mt-0.5 text-[11.5px] lg:text-[13px] font-medium text-[#64748b] tabular-nums">
                  {calc.hasWeights ? `${fmtNum(Math.abs(calc.diffChi) * 3.75, 3)} g` : 'Chờ nhập trọng lượng'}
                </p>
              </div>

              <div className="rounded-xl bg-[#f8fafc] border border-[#dce3ee] p-3.5 lg:p-4">
                <p className="text-[11.5px] lg:text-[13px] font-bold text-[#64748b]">
                  Vàng hao vượt định mức
                </p>
                <p
                  className={`mt-1 text-[20px] lg:text-[24px] font-black tabular-nums leading-tight ${
                    calc.excessChi > 0
                      ? 'text-[#dc2626]'
                      : calc.hasWeights
                      ? 'text-[#15803d]'
                      : 'text-[#0f172a]'
                  }`}
                >
                  {calc.hasWeights ? `${fmtNum(calc.excessChi, 3)} chỉ` : '—'}
                </p>
                <p className="mt-0.5 text-[11.5px] lg:text-[13px] font-medium text-[#64748b] tabular-nums">
                  {calc.hasWeights
                    ? calc.excessChi > 0
                      ? formatChiPhanLy(calc.excessChi * 3.75)
                      : `Trong mức cho phép (${fmtNum(calc.allowedPct, 2)}%)`
                    : `Cho phép ${fmtNum(calc.allowedPct, 2)}%`}
                </p>
              </div>

              <div
                className={`rounded-xl border p-3.5 lg:p-4 ${
                  calc.excessChi > 0
                    ? 'bg-[#243b70] border-[#243b70] text-white'
                    : calc.hasWeights
                    ? 'bg-[#ecfdf5] border-[#a7f3d0] text-[#065f46]'
                    : 'bg-[#eef2fb] border-[#cbd7f0] text-[#243b70]'
                }`}
              >
                <p
                  className={`text-[11.5px] lg:text-[13px] font-bold ${
                    calc.excessChi > 0 ? 'text-white/80' : 'opacity-80'
                  }`}
                >
                  Thành tiền hao vàng
                </p>
                <p className="mt-1 text-[22px] lg:text-[26px] font-black tabular-nums leading-tight">
                  {!calc.hasWeights
                    ? '—'
                    : calc.excessChi > 0
                    ? `~${fmtVnd(calc.roundedAmountVnd)}`
                    : '0 đ'}
                </p>
                <p
                  className={`mt-0.5 text-[11.5px] lg:text-[13px] font-semibold tabular-nums ${
                    calc.excessChi > 0 ? 'text-white/85' : 'opacity-80'
                  }`}
                >
                  {!calc.hasWeights
                    ? 'Tự động tính & làm tròn'
                    : calc.excessChi > 0
                    ? `Chính xác: ${fmtVnd(calc.exactAmountVnd)}`
                    : calc.isWeightIncreased
                    ? 'Trọng lượng tăng, không hao'
                    : 'Miễn phí hao tự nhiên'}
                </p>
              </div>
            </div>

            {/* Clean Calculation Table */}
            <div className="rounded-xl border border-[#dce3ee] overflow-hidden">
              <div className="px-4 py-2.5 bg-[#f8fafc] border-b border-[#dce3ee] flex items-center justify-between gap-2">
                <h3 className="text-[13.5px] lg:text-[15.5px] font-extrabold text-[#0f172a]">
                  Chi tiết bảng tính (4 bước)
                </h3>
                <span className="text-[11.5px] lg:text-[13px] font-semibold text-[#64748b] tabular-nums">
                  1 chỉ = 3,75g
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#f1f5f9]/70 border-b border-[#e2e8f0] text-[11.5px] lg:text-[13px] font-bold text-[#475569] uppercase tracking-wider">
                      <th className="py-2.5 px-3.5 lg:px-4 w-10 text-center">#</th>
                      <th className="py-2.5 px-3 lg:px-4">Hạng mục</th>
                      <th className="py-2.5 px-3 lg:px-4">Phép tính áp dụng</th>
                      <th className="py-2.5 px-3.5 lg:px-4 text-right whitespace-nowrap">Kết quả</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eef2f6] text-[13px] lg:text-[15px]">
                    {/* Row 1 */}
                    <tr className="hover:bg-[#f8fafc]/70">
                      <td className="py-3 px-3.5 lg:px-4 text-center font-extrabold text-[#243b70]">
                        1
                      </td>
                      <td className="py-3 px-3 lg:px-4">
                        <div className="font-bold text-[#0f172a]">Độ chênh lệch thực tế</div>
                        <div className="text-[11.5px] lg:text-[13px] text-[#64748b]">
                          Ban đầu − Sau chỉnh
                        </div>
                      </td>
                      <td className="py-3 px-3 lg:px-4 font-semibold text-[#334155] tabular-nums">
                        {calc.hasWeights
                          ? `${fmtNum(calc.initialChi, 3)} chỉ − ${fmtNum(calc.afterChi, 3)} chỉ`
                          : 'Trọng lượng ban đầu − Trọng lượng sau chỉnh'}
                      </td>
                      <td className="py-3 px-3.5 lg:px-4 text-right font-black text-[#0f172a] tabular-nums whitespace-nowrap">
                        {calc.hasWeights ? `${fmtNum(calc.diffChi, 3)} chỉ` : '—'}
                      </td>
                    </tr>

                    {/* Row 2 */}
                    <tr className="hover:bg-[#f8fafc]/70">
                      <td className="py-3 px-3.5 lg:px-4 text-center font-extrabold text-[#243b70]">
                        2
                      </td>
                      <td className="py-3 px-3 lg:px-4">
                        <div className="font-bold text-[#0f172a]">
                          Hao vàng được phép ({fmtNum(calc.allowedPct, 2)}%)
                        </div>
                        <div className="text-[11.5px] lg:text-[13px] text-[#64748b]">
                          Hao tự nhiên khi gia công (miễn phí)
                        </div>
                      </td>
                      <td className="py-3 px-3 lg:px-4 font-semibold text-[#334155] tabular-nums">
                        {calc.initialChi > 0
                          ? `${fmtNum(calc.initialChi, 3)} chỉ × ${fmtNum(calc.allowedPct, 2)}%`
                          : `Trọng lượng ban đầu × ${fmtNum(calc.allowedPct, 2)}%`}
                      </td>
                      <td className="py-3 px-3.5 lg:px-4 text-right font-black text-[#243b70] tabular-nums whitespace-nowrap">
                        {calc.initialChi > 0 ? `${fmtNum(calc.allowedLossChi, 3)} chỉ` : '—'}
                      </td>
                    </tr>

                    {/* Row 3 */}
                    <tr className="hover:bg-[#f8fafc]/70">
                      <td className="py-3 px-3.5 lg:px-4 text-center font-extrabold text-[#243b70]">
                        3
                      </td>
                      <td className="py-3 px-3 lg:px-4">
                        <div className="font-bold text-[#0f172a]">Vàng hao vượt định mức</div>
                        <div className="text-[11.5px] lg:text-[13px] text-[#64748b]">
                          Chỉ tính phần vượt quá {fmtNum(calc.allowedPct, 2)}%
                        </div>
                      </td>
                      <td className="py-3 px-3 lg:px-4 font-semibold text-[#334155] tabular-nums">
                        {!calc.hasWeights
                          ? 'Chênh lệch − Hao vàng quy định'
                          : calc.isWeightIncreased
                          ? 'Trọng lượng tăng, không bị hao'
                          : calc.isWithinAllowed
                          ? `${fmtNum(calc.diffChi, 3)} ≤ ${fmtNum(calc.allowedLossChi, 3)} chỉ (miễn phí)`
                          : `${fmtNum(calc.diffChi, 3)} chỉ − ${fmtNum(calc.allowedLossChi, 3)} chỉ`}
                      </td>
                      <td
                        className={`py-3 px-3.5 lg:px-4 text-right font-black tabular-nums whitespace-nowrap ${
                          calc.excessChi > 0
                            ? 'text-[#dc2626]'
                            : calc.hasWeights
                            ? 'text-[#15803d]'
                            : 'text-[#0f172a]'
                        }`}
                      >
                        {calc.hasWeights ? `${fmtNum(calc.excessChi, 3)} chỉ` : '—'}
                      </td>
                    </tr>

                    {/* Row 4 */}
                    <tr className="bg-[#f8fafc]">
                      <td className="py-3.5 px-3.5 lg:px-4 text-center font-extrabold text-[#243b70]">
                        4
                      </td>
                      <td className="py-3.5 px-3 lg:px-4">
                        <div className="font-extrabold text-[#0f172a]">Thành tiền quy đổi</div>
                        <div className="text-[11.5px] lg:text-[13px] text-[#64748b]">
                          {selectedGoldType || 'Loại vàng'} ·{' '}
                          {calc.buybackPrice > 0
                            ? `${fmtVnd(calc.buybackPrice)}/chỉ`
                            : 'Chưa nhập giá mua lại'}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 lg:px-4 font-semibold text-[#334155] tabular-nums">
                        {calc.hasWeights && calc.buybackPrice > 0
                          ? `${fmtNum(calc.excessChi, 3)} chỉ × ${fmtVnd(calc.buybackPrice)}`
                          : 'Vàng vượt mức × Giá mua lại'}
                      </td>
                      <td className="py-3.5 px-3.5 lg:px-4 text-right tabular-nums whitespace-nowrap">
                        {!calc.hasWeights ? (
                          <span className="font-black text-[#0f172a]">—</span>
                        ) : calc.excessChi > 0 ? (
                          <div>
                            <div className="font-black text-[16px] lg:text-[19px] text-[#243b70]">
                              {fmtVnd(calc.exactAmountVnd)}
                            </div>
                            <div className="text-[12px] lg:text-[13.5px] font-extrabold text-[#dc2626]">
                              Làm tròn: ~{fmtVnd(calc.roundedAmountVnd)}
                            </div>
                          </div>
                        ) : (
                          <span className="font-black text-[#15803d]">0 đ</span>
                        )}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Status note bar */}
          <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap text-[12px] lg:text-[13.5px]">
            {calc.hasWeights && calc.isWithinAllowed ? (
              <span className="inline-flex items-center gap-1.5 font-bold text-[#15803d]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                Hao vàng thực tế ({fmtNum(calc.diffChi, 3)} chỉ) nằm trong định mức{' '}
                {fmtNum(calc.allowedPct, 2)}% ({fmtNum(calc.allowedLossChi, 3)} chỉ) — không thu phí.
              </span>
            ) : calc.hasWeights && calc.isWeightIncreased ? (
              <span className="inline-flex items-center gap-1.5 font-bold text-[#1d4ed8]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                Sản phẩm tăng thêm {fmtNum(Math.abs(calc.diffChi), 3)} chỉ sau khi chỉnh size.
              </span>
            ) : calc.hasWeights && calc.excessChi > 0 && calc.buybackPrice === 0 ? (
              <span className="font-bold text-[#b45309]">
                Vui lòng chọn hoặc nhập giá mua lại của loại vàng để quy đổi thành tiền.
              </span>
            ) : (
              <span className="text-[#64748b] font-medium">
                Nhập trọng lượng ban đầu &amp; sau chỉnh bên trái để hệ thống tự động tính chi tiết.
              </span>
            )}
          </div>
        </section>
      </div>

      {/* ==================== MULTI-ITEM SAVED SUMMARY TABLE ==================== */}
      {savedRows.length > 0 && (
        <section className="bg-white rounded-2xl border border-[#dce3ee] shadow-[0_2px_10px_rgba(15,23,42,0.04)] overflow-hidden">
          <div className="px-4 py-3 lg:px-6 lg:py-3.5 border-b border-[#eef2f6] flex items-center justify-between gap-2">
            <div>
              <h3 className="text-[14px] lg:text-[16.5px] font-extrabold text-[#0f172a]">
                Bảng tổng hợp hao vàng ({savedRows.length} sản phẩm)
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setSavedRows([])}
              className="text-[12px] lg:text-[13.5px] font-bold text-[#dc2626] hover:underline cursor-pointer"
            >
              Xóa toàn bộ bảng
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11.5px] lg:text-[13px] font-bold text-[#475569] uppercase">
                  <th className="py-2.5 px-3.5 lg:px-4">Sản phẩm / Ghi chú</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Ban đầu</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Sau chỉnh</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Chênh lệch</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Cho phép</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Vượt mức</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Giá mua lại</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Thành tiền</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2f6] text-[12.5px] lg:text-[14px]">
                {savedRows.map((row) => (
                  <tr key={row.id} className="hover:bg-[#f8fafc]/80">
                    <td className="py-2.5 px-3.5 lg:px-4">
                      <div className="font-bold text-[#0f172a]">{row.label}</div>
                      <div className="text-[11px] lg:text-[12.5px] text-[#64748b]">
                        {row.goldType} · {row.createdAt}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold tabular-nums whitespace-nowrap">
                      {fmtNum(row.initialChi, 3)} chỉ
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold tabular-nums whitespace-nowrap">
                      {fmtNum(row.afterChi, 3)} chỉ
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold tabular-nums whitespace-nowrap">
                      {fmtNum(row.diffChi, 3)} chỉ
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#64748b] tabular-nums whitespace-nowrap">
                      {fmtNum(row.allowedLossChi, 3)} chỉ ({fmtNum(row.allowedPct, 2)}%)
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-extrabold tabular-nums whitespace-nowrap ${
                        row.excessChi > 0 ? 'text-[#dc2626]' : 'text-[#15803d]'
                      }`}
                    >
                      {fmtNum(row.excessChi, 3)} chỉ
                    </td>
                    <td className="py-2.5 px-3 text-right text-[#475569] tabular-nums whitespace-nowrap">
                      {fmtVnd(row.buybackPrice)}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                      {row.excessChi > 0 ? (
                        <div>
                          <div className="font-black text-[#243b70]">
                            ~{fmtVnd(row.roundedAmountVnd)}
                          </div>
                          <div className="text-[11px] text-[#64748b]">
                            ({fmtVnd(row.exactAmountVnd)})
                          </div>
                        </div>
                      ) : (
                        <span className="font-bold text-[#15803d]">0 đ</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyText(row.id, row.copyText)}
                          aria-label="Sao chép"
                          className="h-8 w-8 rounded-lg border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[#475569] inline-flex items-center justify-center cursor-pointer"
                        >
                          {copiedId === row.id ? (
                            <Check className="w-3.5 h-3.5 text-[#15803d]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSavedRows((prev) => prev.filter((x) => x.id !== row.id))}
                          aria-label="Xóa dòng"
                          className="h-8 w-8 rounded-lg border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[#be123c] inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-[#eef2fb] border-t border-[#cbd7f0] text-[13px] lg:text-[15px] font-black text-[#243b70]">
                  <td colSpan={5} className="py-3 px-3.5 lg:px-4">
                    TỔNG CỘNG ({savedRows.length} sản phẩm)
                  </td>
                  <td className="py-3 px-3 text-right text-[#dc2626] tabular-nums whitespace-nowrap">
                    {fmtNum(savedTotals.excessChi, 3)} chỉ
                  </td>
                  <td className="py-3 px-3" />
                  <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                    <div>~{fmtVnd(savedTotals.roundedVnd)}</div>
                    <div className="text-[11px] font-semibold text-[#475569]">
                      ({fmtVnd(savedTotals.exactVnd)})
                    </div>
                  </td>
                  <td className="py-3 px-3" />
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}

      {/* ==================== ROW 2: QUY ĐỔI ĐƠN VỊ TRỌNG LƯỢNG (CHỈ, GRAM, PHÂN, LY, LƯỢNG, CARAT) ==================== */}
      <div className={mobileTab === 'convert' ? 'block' : 'hidden lg:block'}>
        <section className="w-full bg-white rounded-2xl border border-[#dce3ee] shadow-[0_2px_10px_rgba(15,23,42,0.04)] p-4 sm:p-5 lg:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#eef2f6]">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 lg:w-11 lg:h-11 rounded-xl bg-[#eff6ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                <ArrowRightLeft className="w-5 h-5 lg:w-6 lg:h-6" />
              </div>
              <div>
                <h2 className="text-[15px] sm:text-[17px] lg:text-[20px] font-extrabold text-[#0f172a] leading-tight">
                  Quy đổi đơn vị trọng lượng vàng &amp; đá (Carat)
                </h2>
                <p className="text-[12px] sm:text-[13px] lg:text-[14px] text-[#64748b] mt-0.5">
                  Nhập vào bất kỳ ô nào — tự động quy đổi chuẩn ngành vàng &amp; Carat (1 ct = 0,2g)
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-[#eef2fb]/80 border border-[#cbd7f0] px-3.5 py-2 flex items-center gap-2">
              <span className="text-[12px] lg:text-[13.5px] font-bold text-[#475569]">
                Đọc theo chỉ · phân · ly:
              </span>
              <span className="text-[14px] lg:text-[17px] font-black text-[#243b70] tabular-nums">
                {formatChiPhanLy(convGram)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 lg:gap-3.5">
            {(['chi', 'gram', 'phan', 'ly', 'luong', 'carat'] as WeightUnit[]).map((u) => (
              <div key={u}>
                <label className="block text-[12px] lg:text-[14px] font-bold text-[#334155] mb-1.5">
                  {UNIT_LABELS[u]}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={convInputs[u]}
                  onChange={(e) => handleConvInputChange(u, e.target.value)}
                  placeholder="0"
                  className={`w-full h-[42px] lg:h-[48px] rounded-xl border bg-white px-3.5 text-[15px] lg:text-[18px] font-extrabold tabular-nums focus:border-[#243b70] focus:outline-none ${
                    u === 'carat'
                      ? 'border-[#bfd0ec] text-[#1d4ed8]'
                      : 'border-[#dce3ee] text-[#0f172a]'
                  }`}
                />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-2 sm:gap-3 text-center">
            <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-2.5 py-2">
              <p className="text-[11px] lg:text-[12.5px] font-semibold text-[#64748b]">1 Lượng (Cây)</p>
              <p className="text-[13px] lg:text-[15px] font-extrabold text-[#0f172a] tabular-nums">
                10 chỉ · 37,5g · 187,5 ct
              </p>
            </div>
            <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-2.5 py-2">
              <p className="text-[11px] lg:text-[12.5px] font-semibold text-[#64748b]">1 Chỉ</p>
              <p className="text-[13px] lg:text-[15px] font-extrabold text-[#0f172a] tabular-nums">
                10 phân · 3,75g · 18,75 ct
              </p>
            </div>
            <div className="rounded-xl bg-[#f8fafc] border border-[#e2e8f0] px-2.5 py-2">
              <p className="text-[11px] lg:text-[12.5px] font-semibold text-[#64748b]">1 Carat (ct)</p>
              <p className="text-[13px] lg:text-[15px] font-extrabold text-[#1d4ed8] tabular-nums">
                0,2g · 5,33 ly · 0,0533 chỉ
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
