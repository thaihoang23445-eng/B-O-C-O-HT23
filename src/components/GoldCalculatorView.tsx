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

// 1 Lượng = 10 Chỉ = 100 Phân = 1000 Ly = 37.5g; 1 Carat = 0.2g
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

const ALLOWED_LOSS_PRESETS = [2, 3, 4, 5];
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

function fmtCompactVnd(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  if (val >= 1_000_000) {
    return `${(val / 1_000_000).toFixed(2).replace(/\.?0+$/, '').replace('.', ',')}tr`;
  }
  return `${Math.round(val / 1000)}k`;
}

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

type AllowedGoldKarat = '24K' | '18K' | '14K' | '10K';
const ALLOWED_GOLD_KARATS: readonly AllowedGoldKarat[] = ['24K', '18K', '14K', '10K'];

function extractAllowedGoldKarat(name: string): AllowedGoldKarat | null {
  const upper = name.toUpperCase();
  if (upper.includes('24K') || upper.includes('999')) return '24K';
  if (upper.includes('18K') || upper.includes('750')) return '18K';
  if (upper.includes('14K') || upper.includes('585')) return '14K';
  if (upper.includes('10K') || upper.includes('417') || upper.includes('416')) return '10K';
  return null;
}

export const GoldCalculatorView: React.FC<GoldCalculatorViewProps> = ({ onNotify }) => {
  const [mobileTab, setMobileTab] = useState<CalcTab>('loss');

  const [goldPriceData, setGoldPriceData] = useState<GoldPriceData | null>(() =>
    loadCachedGoldPrice()
  );
  const [isRefreshingGoldPrice, setIsRefreshingGoldPrice] = useState(false);

  // --- Section 1: Bảng tính hao vàng chỉnh size ---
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

  const liveBuybackOptions = useMemo(() => {
    if (!goldPriceData?.rows?.length) return [];
    const byKarat = new Map<
      AllowedGoldKarat,
      { shortLabel: AllowedGoldKarat; label: string; fullName: string; buybackVnd: number; priority: number }
    >();

    for (const row of goldPriceData.rows) {
      const price = parseVnd(row.buyPrice);
      if (price <= 0) continue;
      const karat = extractAllowedGoldKarat(row.name);
      if (!karat) continue;

      const upper = row.name.toUpperCase();
      // Prefer "Vàng Huy Thanh 24k" over "Vàng thị trường 24k"
      const priority =
        karat === '24K'
          ? upper.includes('HUY THANH')
            ? 2
            : upper.includes('THỊ TRƯỜNG') || upper.includes('THI TRUONG')
            ? 0
            : 1
          : 1;

      const existing = byKarat.get(karat);
      if (!existing || priority > existing.priority) {
        byKarat.set(karat, {
          shortLabel: karat,
          label: `Vàng ${karat}`,
          fullName: row.name,
          buybackVnd: price,
          priority,
        });
      }
    }

    return ALLOWED_GOLD_KARATS.map((k) => byKarat.get(k)).filter(
      (item): item is NonNullable<typeof item> => Boolean(item)
    );
  }, [goldPriceData]);

  useEffect(() => {
    if (hasAutoPickedPrice || buybackPriceStr || liveBuybackOptions.length === 0) return;
    const preferred =
      liveBuybackOptions.find((o) => o.shortLabel === '10K') ||
      liveBuybackOptions.find((o) => o.shortLabel === '14K') ||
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
    const hasWeights =
      initialWeightStr.trim() !== '' && afterWeightStr.trim() !== '' && rawInitial > 0;

    const initialChi = inputUnit === 'chi' ? rawInitial : round3(rawInitial / 3.75);
    const afterChi = inputUnit === 'chi' ? rawAfter : round3(rawAfter / 3.75);

    const allowedPct = Math.min(100, Math.max(0, parseNum(allowedPctStr)));
    const buybackPrice = parseVnd(buybackPriceStr);

    const diffChi = hasWeights ? round3(initialChi - afterChi) : 0;
    const allowedLossChi = initialChi > 0 ? trunc3(initialChi * (allowedPct / 100)) : 0;
    const excessChi = hasWeights && diffChi > allowedLossChi ? round3(diffChi - allowedLossChi) : 0;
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
    <div className="w-full space-y-2.5 lg:space-y-3.5">
      {/* Mobile-only Compact 2-Tab Switcher */}
      <div className="lg:hidden inline-flex w-full items-center gap-1 rounded-xl bg-[#edf1f7] p-1 border border-[#dce3ee]">
        <button
          type="button"
          onClick={() => setMobileTab('loss')}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-extrabold transition-all cursor-pointer whitespace-nowrap ${
            mobileTab === 'loss'
              ? 'bg-[#2563eb] text-white shadow-xs'
              : 'text-[#475569] hover:text-[#0f172a]'
          }`}
        >
          <Scale className="w-3.5 h-3.5 shrink-0" />
          <span>Bảng tính hao vàng</span>
        </button>

        <button
          type="button"
          onClick={() => setMobileTab('convert')}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-extrabold transition-all cursor-pointer whitespace-nowrap ${
            mobileTab === 'convert'
              ? 'bg-[#2563eb] text-white shadow-xs'
              : 'text-[#475569] hover:text-[#0f172a]'
          }`}
        >
          <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" />
          <span>Quy đổi trọng lượng</span>
        </button>
      </div>

      {/* ==================== ROW 1: BẢNG TÍNH HAO VÀNG (COMPACT) ==================== */}
      <div
        className={`${
          mobileTab === 'loss' ? 'grid' : 'hidden lg:grid'
        } grid-cols-1 lg:grid-cols-12 gap-2 lg:gap-2.5 items-stretch`}
      >
        {/* Left: Compact Input Form (5 cols on PC) */}
        <section className="lg:col-span-5 bg-white rounded-2xl border border-[#dce3ee] shadow-[0_2px_8px_rgba(15,23,42,0.04)] p-2.5 sm:p-3 flex flex-col justify-between gap-2 lg:gap-2.5">
          <div className="space-y-2 lg:space-y-2.5">
            {/* Single-Line Header + Unit Toggle + Reset */}
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#eef2f6]">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-[#eef2fb] text-[#2563eb] flex items-center justify-center shrink-0">
                  <Scale className="w-4 h-4" />
                </div>
                <h2 className="text-[14px] sm:text-[15px] lg:text-[16px] font-extrabold text-[#0f172a] truncate">
                  Nhập số liệu chỉnh size
                </h2>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <div className="inline-flex items-center rounded-lg bg-[#f1f5f9] p-0.5">
                  <button
                    type="button"
                    onClick={() => setInputUnit('chi')}
                    className={`px-2 py-0.5 rounded-md text-[11.5px] lg:text-[12.5px] font-bold cursor-pointer ${
                      inputUnit === 'chi' ? 'bg-[#2563eb] text-white' : 'text-[#64748b]'
                    }`}
                  >
                    Chỉ
                  </button>
                  <button
                    type="button"
                    onClick={() => setInputUnit('gram')}
                    className={`px-2 py-0.5 rounded-md text-[11.5px] lg:text-[12.5px] font-bold cursor-pointer ${
                      inputUnit === 'gram' ? 'bg-[#2563eb] text-white' : 'text-[#64748b]'
                    }`}
                  >
                    Gram
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleResetInputs}
                  title="Nhập mới"
                  className="h-7 w-7 rounded-lg border border-[#e2e8f0] bg-white hover:bg-[#f8fafc] text-[#64748b] inline-flex items-center justify-center cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* 3-Column Compact Weight + Allowed % Row */}
            <div className="grid grid-cols-12 gap-2">
              <div className="col-span-5">
                <label className="block text-[11.5px] lg:text-[12.5px] font-bold text-[#334155] mb-1">
                  Ban đầu ({inputUnit === 'chi' ? 'chỉ' : 'g'})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={initialWeightStr}
                  onChange={(e) => setInitialWeightStr(e.target.value)}
                  placeholder={inputUnit === 'chi' ? '0.787' : '2.95'}
                  className="w-full h-[38px] lg:h-[40px] rounded-xl border border-[#cbd5e1] bg-white px-2.5 lg:px-3 text-[15px] lg:text-[16.5px] xl:text-[17.5px] font-black text-[#0f172a] placeholder:font-medium placeholder:text-[#94a3b8] tabular-nums focus:border-[#2563eb] focus:outline-none"
                />
              </div>

              <div className="col-span-5">
                <label className="block text-[11.5px] lg:text-[12.5px] font-bold text-[#334155] mb-1">
                  Sau chỉnh ({inputUnit === 'chi' ? 'chỉ' : 'g'})
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={afterWeightStr}
                  onChange={(e) => setAfterWeightStr(e.target.value)}
                  placeholder={inputUnit === 'chi' ? '0.747' : '2.80'}
                  className="w-full h-[38px] lg:h-[40px] rounded-xl border border-[#cbd5e1] bg-white px-2.5 lg:px-3 text-[15px] lg:text-[16.5px] xl:text-[17.5px] font-black text-[#0f172a] placeholder:font-medium placeholder:text-[#94a3b8] tabular-nums focus:border-[#2563eb] focus:outline-none"
                />
              </div>

              <div className="col-span-2">
                <label className="block text-[11.5px] lg:text-[12.5px] font-bold text-[#334155] mb-1 truncate">
                  Hao %
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={allowedPctStr}
                  onChange={(e) => setAllowedPctStr(e.target.value)}
                  className="w-full h-[38px] lg:h-[40px] rounded-xl border border-[#cbd5e1] bg-[#f8fafc] px-2 text-center text-[14px] lg:text-[15.5px] font-black text-[#2563eb] tabular-nums focus:bg-white focus:border-[#2563eb] focus:outline-none"
                />
              </div>
            </div>

            {/* Quick Allowed % Chips + Gram->Chi Conversion Hint */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1">
                <span className="text-[11px] lg:text-[12px] font-semibold text-[#64748b] mr-0.5">
                  Định mức:
                </span>
                {ALLOWED_LOSS_PRESETS.map((pct) => {
                  const active = Math.abs(parseNum(allowedPctStr) - pct) < 1e-6;
                  return (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => setAllowedPctStr(String(pct))}
                      className={`h-6 px-2 rounded-md border text-[11px] lg:text-[12px] font-bold tabular-nums cursor-pointer ${
                        active
                          ? 'border-[#2563eb] bg-[#2563eb] text-white'
                          : 'border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#eef2f6] text-[#475569]'
                      }`}
                    >
                      {pct}%
                    </button>
                  );
                })}
              </div>

              {inputUnit === 'gram' && (calc.initialChi > 0 || calc.afterChi > 0) && (
                <span className="text-[11px] font-semibold text-[#64748b] tabular-nums">
                  {fmtNum(calc.initialChi, 3)} → {fmtNum(calc.afterChi, 3)} chỉ
                </span>
              )}
            </div>

            {/* Buyback Price + Single-Line Live Huy Thanh Quick Chips */}
            <div className="space-y-1.5 pt-2 border-t border-[#eef2f6]">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11.5px] lg:text-[13px] font-bold text-[#334155]">
                  Loại vàng &amp; Giá mua lại (đ/chỉ)
                </label>
                <button
                  type="button"
                  disabled={isRefreshingGoldPrice}
                  onClick={() => void handleRefreshLivePrices()}
                  className="inline-flex items-center gap-1 text-[11px] lg:text-[12px] font-bold text-[#2563eb] hover:underline cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3 h-3 ${isRefreshingGoldPrice ? 'animate-spin' : ''}`}
                  />
                  <span>Giá HT hôm nay</span>
                </button>
              </div>

              <div className="grid grid-cols-12 gap-2">
                <input
                  type="text"
                  value={selectedGoldType}
                  onChange={(e) => setSelectedGoldType(e.target.value)}
                  placeholder="Vàng 10K"
                  className="col-span-5 h-[38px] lg:h-[40px] rounded-xl border border-[#dce3ee] bg-[#f8fafc] px-2.5 text-[13px] lg:text-[14.5px] font-bold text-[#334155] focus:bg-white focus:border-[#2563eb] focus:outline-none"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  value={buybackPriceStr}
                  onChange={(e) => {
                    const num = parseVnd(e.target.value);
                    setBuybackPriceStr(num > 0 ? num.toLocaleString('vi-VN') : '');
                  }}
                  placeholder="5.311.000"
                  className="col-span-7 h-[38px] lg:h-[40px] rounded-xl border border-[#cbd5e1] bg-white px-3 text-[14.5px] lg:text-[16px] font-black text-[#0f172a] placeholder:font-medium placeholder:text-[#94a3b8] tabular-nums focus:border-[#2563eb] focus:outline-none"
                />
              </div>

              {liveBuybackOptions.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {liveBuybackOptions.map((opt) => {
                    const isSelected =
                      parseVnd(buybackPriceStr) === opt.buybackVnd &&
                      selectedGoldType === opt.label;
                    return (
                      <button
                        key={opt.shortLabel}
                        type="button"
                        onClick={() => {
                          setSelectedGoldType(opt.label);
                          setBuybackPriceStr(opt.buybackVnd.toLocaleString('vi-VN'));
                        }}
                        title={`${opt.fullName}: ${opt.buybackVnd.toLocaleString('vi-VN')} đ/chỉ`}
                        className={`rounded-lg border px-2 py-1 text-[11px] lg:text-[12px] font-bold tabular-nums cursor-pointer transition-colors whitespace-nowrap text-center ${
                          isSelected
                            ? 'border-[#2563eb] bg-[#eef2fb] text-[#2563eb]'
                            : 'border-[#e2e8f0] bg-[#f8fafc] hover:bg-[#eef2fb]/60 text-[#475569]'
                        }`}
                      >
                        <span className="font-extrabold">{opt.shortLabel}</span> ·{' '}
                        {fmtCompactVnd(opt.buybackVnd)}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Compact Note + Action Row */}
          <div className="pt-2 border-t border-[#eef2f6] flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              value={noteStr}
              onChange={(e) => setNoteStr(e.target.value)}
              placeholder="Mã SP / Tên khách..."
              maxLength={100}
              className="flex-1 min-w-0 h-[36px] lg:h-[38px] rounded-xl border border-[#dce3ee] bg-[#f8fafc] px-3 text-[12.5px] lg:text-[13.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:bg-white focus:border-[#2563eb] focus:outline-none"
            />
            <div className="grid grid-cols-2 sm:flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleAddRowToTable}
                className="h-[36px] lg:h-[38px] px-3 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[12.5px] lg:text-[13.5px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>Lưu bảng</span>
              </button>
              <button
                type="button"
                disabled={!calc.hasWeights}
                onClick={() => void handleCopyText('current_loss', buildCopyText())}
                className="h-[36px] lg:h-[38px] px-3 rounded-xl border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] disabled:opacity-50 text-[#0f172a] text-[12.5px] lg:text-[13.5px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
              >
                {copiedId === 'current_loss' ? (
                  <Check className="w-3.5 h-3.5 text-[#15803d] shrink-0" />
                ) : (
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>Chép</span>
              </button>
            </div>
          </div>
        </section>

        {/* Right: Compact 3-KPI Strip + 4-Row Breakdown Table (7 cols on PC) */}
        <section className="lg:col-span-7 bg-white rounded-2xl border border-[#dce3ee] shadow-[0_2px_8px_rgba(15,23,42,0.04)] p-2.5 sm:p-3 flex flex-col justify-between gap-2 lg:gap-2.5">
          {/* Always 3-column horizontal KPI bar (zero vertical stacking on mobile!) */}
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl bg-[#f8fafc] border border-[#dce3ee] px-2 py-2 sm:px-2.5 lg:px-3.5 lg:py-2.5 min-w-0">
              <p className="text-[10.5px] lg:text-[12px] font-bold text-[#64748b] leading-snug">
                Chênh lệch
              </p>
              <p className="mt-0.5 text-[14px] sm:text-[17px] lg:text-[19px] xl:text-[21px] font-black text-[#0f172a] tabular-nums leading-tight break-words">
                {calc.hasWeights
                  ? `${calc.isWeightIncreased ? '+' : ''}${fmtNum(Math.abs(calc.diffChi), 3)} chỉ`
                  : '—'}
              </p>
              <p className="text-[10px] sm:text-[10.5px] lg:text-[12px] font-medium text-[#64748b] tabular-nums leading-snug break-words">
                {calc.hasWeights ? `${fmtNum(Math.abs(calc.diffChi) * 3.75, 2)} g` : 'Ban đầu − Sau'}
              </p>
            </div>

            <div className="rounded-xl bg-[#f8fafc] border border-[#dce3ee] px-2 py-2 sm:px-2.5 lg:px-3.5 lg:py-2.5 min-w-0">
              <p className="text-[10.5px] lg:text-[12px] font-bold text-[#64748b] leading-snug">
                Vượt mức ({fmtNum(calc.allowedPct, 2)}%)
              </p>
              <p
                className={`mt-0.5 text-[14px] sm:text-[17px] lg:text-[19px] xl:text-[21px] font-black tabular-nums leading-tight break-words ${
                  calc.excessChi > 0
                    ? 'text-[#dc2626]'
                    : calc.hasWeights
                    ? 'text-[#15803d]'
                    : 'text-[#0f172a]'
                }`}
              >
                {calc.hasWeights ? `${fmtNum(calc.excessChi, 3)} chỉ` : '—'}
              </p>
              <p className="text-[10px] sm:text-[10.5px] lg:text-[12px] font-medium text-[#64748b] tabular-nums leading-snug break-words">
                {calc.hasWeights
                  ? calc.excessChi > 0
                    ? formatChiPhanLy(calc.excessChi * 3.75)
                    : 'Miễn phí'
                  : `Cho phép ${fmtNum(calc.allowedLossChi, 3)} chỉ`}
              </p>
            </div>

            <div
              className={`rounded-xl border px-2 py-2 sm:px-2.5 lg:px-3.5 lg:py-2.5 min-w-0 ${
                calc.excessChi > 0
                  ? 'bg-[#2563eb] border-[#2563eb] text-white'
                  : calc.hasWeights
                  ? 'bg-[#ecfdf5] border-[#a7f3d0] text-[#065f46]'
                  : 'bg-[#eef2fb] border-[#cbd7f0] text-[#2563eb]'
              }`}
            >
              <p
                className={`text-[10.5px] lg:text-[12px] font-bold leading-snug ${
                  calc.excessChi > 0 ? 'text-white/80' : 'opacity-80'
                }`}
              >
                Thành tiền
              </p>
              <p className="mt-0.5 text-[14px] sm:text-[17px] lg:text-[19px] xl:text-[21px] font-black tabular-nums leading-tight break-words">
                {!calc.hasWeights
                  ? '—'
                  : calc.excessChi > 0
                  ? `~${fmtVnd(calc.roundedAmountVnd)}`
                  : '0 đ'}
              </p>
              <p
                className={`text-[10px] sm:text-[10.5px] lg:text-[12px] font-semibold tabular-nums leading-snug break-words ${
                  calc.excessChi > 0 ? 'text-white/85' : 'opacity-80'
                }`}
              >
                {!calc.hasWeights
                  ? 'Làm tròn nghìn'
                  : calc.excessChi > 0
                  ? fmtVnd(calc.exactAmountVnd)
                  : 'Không tính phí'}
              </p>
            </div>
          </div>

          {/* Dense 4-Step Calculation Table */}
          <div className="rounded-xl border border-[#dce3ee] overflow-hidden flex-1 flex flex-col justify-between">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] lg:text-[12px] font-bold text-[#475569] uppercase">
                    <th className="py-2 px-2.5 lg:px-3 w-8 text-center">#</th>
                    <th className="py-2 px-2 lg:px-3">Bước tính hao vàng</th>
                    <th className="py-2 px-2 lg:px-3 hidden sm:table-cell">Phép tính</th>
                    <th className="py-2 px-2.5 lg:px-3 text-right whitespace-nowrap">Kết quả</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eef2f6] text-[12.5px] lg:text-[13.5px] xl:text-[14px]">
                  <tr>
                    <td className="py-2 px-2.5 lg:px-3.5 text-center font-extrabold text-[#2563eb]">
                      1
                    </td>
                    <td className="py-2 px-2 lg:px-3">
                      <span className="font-bold text-[#0f172a]">Chênh lệch thực tế</span>
                      <div className="sm:hidden text-[11px] text-[#64748b] tabular-nums">
                        {calc.hasWeights
                          ? `${fmtNum(calc.initialChi, 3)} − ${fmtNum(calc.afterChi, 3)} chỉ`
                          : 'Ban đầu − Sau chỉnh'}
                      </div>
                    </td>
                    <td className="py-2 px-2 lg:px-3 hidden sm:table-cell font-semibold text-[#475569] tabular-nums">
                      {calc.hasWeights
                        ? `${fmtNum(calc.initialChi, 3)} − ${fmtNum(calc.afterChi, 3)} chỉ`
                        : 'Ban đầu − Sau chỉnh'}
                    </td>
                    <td className="py-2 px-2.5 lg:px-3.5 text-right font-black text-[#0f172a] tabular-nums whitespace-nowrap">
                      {calc.hasWeights ? `${fmtNum(calc.diffChi, 3)} chỉ` : '—'}
                    </td>
                  </tr>

                  <tr>
                    <td className="py-2 px-2.5 lg:px-3.5 text-center font-extrabold text-[#2563eb]">
                      2
                    </td>
                    <td className="py-2 px-2 lg:px-3">
                      <span className="font-bold text-[#0f172a]">
                        Hao cho phép ({fmtNum(calc.allowedPct, 2)}%)
                      </span>
                      <div className="sm:hidden text-[11px] text-[#64748b] tabular-nums">
                        {calc.initialChi > 0
                          ? `${fmtNum(calc.initialChi, 3)} × ${fmtNum(calc.allowedPct, 2)}% (miễn phí)`
                          : 'Hao tự nhiên miễn phí'}
                      </div>
                    </td>
                    <td className="py-2 px-2 lg:px-3 hidden sm:table-cell font-semibold text-[#475569] tabular-nums">
                      {calc.initialChi > 0
                        ? `${fmtNum(calc.initialChi, 3)} × ${fmtNum(calc.allowedPct, 2)}% (miễn phí)`
                        : `Ban đầu × ${fmtNum(calc.allowedPct, 2)}%`}
                    </td>
                    <td className="py-2 px-2.5 lg:px-3.5 text-right font-black text-[#2563eb] tabular-nums whitespace-nowrap">
                      {calc.initialChi > 0 ? `${fmtNum(calc.allowedLossChi, 3)} chỉ` : '—'}
                    </td>
                  </tr>

                  <tr>
                    <td className="py-2 px-2.5 lg:px-3.5 text-center font-extrabold text-[#2563eb]">
                      3
                    </td>
                    <td className="py-2 px-2 lg:px-3">
                      <span className="font-bold text-[#0f172a]">Vàng vượt định mức</span>
                      <div className="sm:hidden text-[11px] text-[#64748b] tabular-nums">
                        {!calc.hasWeights
                          ? 'Chênh lệch − Cho phép'
                          : calc.isWithinAllowed
                          ? 'Trong ngưỡng cho phép'
                          : `${fmtNum(calc.diffChi, 3)} − ${fmtNum(calc.allowedLossChi, 3)} chỉ`}
                      </div>
                    </td>
                    <td className="py-2 px-2 lg:px-3 hidden sm:table-cell font-semibold text-[#475569] tabular-nums">
                      {!calc.hasWeights
                        ? 'Chênh lệch − Cho phép'
                        : calc.isWeightIncreased
                        ? 'Tăng trọng lượng, không hao'
                        : calc.isWithinAllowed
                        ? `${fmtNum(calc.diffChi, 3)} ≤ ${fmtNum(calc.allowedLossChi, 3)} chỉ (miễn phí)`
                        : `${fmtNum(calc.diffChi, 3)} − ${fmtNum(calc.allowedLossChi, 3)} chỉ`}
                    </td>
                    <td
                      className={`py-2 px-2.5 lg:px-3.5 text-right font-black tabular-nums whitespace-nowrap ${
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

                  <tr className="bg-[#f8fafc]">
                    <td className="py-2.5 px-2.5 lg:px-3.5 text-center font-extrabold text-[#2563eb]">
                      4
                    </td>
                    <td className="py-2.5 px-2 lg:px-3">
                      <span className="font-extrabold text-[#0f172a]">Thành tiền quy đổi</span>
                      <div className="sm:hidden text-[11px] text-[#64748b] tabular-nums">
                        {calc.hasWeights && calc.buybackPrice > 0
                          ? `${fmtNum(calc.excessChi, 3)} × ${fmtVnd(calc.buybackPrice)}`
                          : selectedGoldType}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 lg:px-3 hidden sm:table-cell font-semibold text-[#475569] tabular-nums">
                      {calc.hasWeights && calc.buybackPrice > 0
                        ? `${fmtNum(calc.excessChi, 3)} chỉ × ${fmtVnd(calc.buybackPrice)}`
                        : `${selectedGoldType || 'Loại vàng'} × Giá mua lại`}
                    </td>
                    <td className="py-2.5 px-2.5 lg:px-3.5 text-right tabular-nums whitespace-nowrap">
                      {!calc.hasWeights ? (
                        <span className="font-black text-[#0f172a]">—</span>
                      ) : calc.excessChi > 0 ? (
                        <span className="font-black text-[#2563eb] text-[14px] lg:text-[16px]">
                          {fmtVnd(calc.exactAmountVnd)}{' '}
                          <span className="text-[#dc2626]">(~{fmtVnd(calc.roundedAmountVnd)})</span>
                        </span>
                      ) : (
                        <span className="font-black text-[#15803d]">0 đ (Miễn phí)</span>
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Compact Status Footer inside Table */}
            <div className="px-3 py-1.5 bg-[#f8fafc] border-t border-[#e2e8f0] text-[11.5px] lg:text-[12.5px] flex items-center justify-between gap-2">
              {calc.hasWeights && calc.isWithinAllowed ? (
                <span className="inline-flex items-center gap-1 font-bold text-[#15803d]">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  Hao trong định mức {fmtNum(calc.allowedPct, 2)}% — không thu phí.
                </span>
              ) : calc.hasWeights && calc.isWeightIncreased ? (
                <span className="inline-flex items-center gap-1 font-bold text-[#1d4ed8]">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  Tăng thêm {fmtNum(Math.abs(calc.diffChi), 3)} chỉ sau chỉnh size.
                </span>
              ) : (
                <span className="text-[#64748b] font-medium">
                  Chỉ tính phần hao vượt quá {fmtNum(calc.allowedPct, 2)}% · 1 chỉ = 3,75g
                </span>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* ==================== MULTI-ITEM SAVED SUMMARY TABLE ==================== */}
      {savedRows.length > 0 && (
        <section className="bg-white rounded-2xl border border-[#dce3ee] shadow-[0_2px_8px_rgba(15,23,42,0.04)] overflow-hidden">
          <div className="px-3.5 py-2 lg:px-5 border-b border-[#eef2f6] flex items-center justify-between gap-2">
            <h3 className="text-[13px] lg:text-[15px] font-extrabold text-[#0f172a]">
              Bảng tổng hợp ({savedRows.length} sản phẩm)
            </h3>
            <button
              type="button"
              onClick={() => setSavedRows([])}
              className="text-[11.5px] lg:text-[12.5px] font-bold text-[#dc2626] hover:underline cursor-pointer"
            >
              Xóa bảng
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] lg:text-[12px] font-bold text-[#475569] uppercase">
                  <th className="py-2 px-3">Sản phẩm</th>
                  <th className="py-2 px-2.5 text-right whitespace-nowrap">Ban đầu → Sau</th>
                  <th className="py-2 px-2.5 text-right whitespace-nowrap">Chênh lệch</th>
                  <th className="py-2 px-2.5 text-right whitespace-nowrap">Vượt mức</th>
                  <th className="py-2 px-2.5 text-right whitespace-nowrap">Thành tiền</th>
                  <th className="py-2 px-2.5 text-right whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2f6] text-[12px] lg:text-[13.5px]">
                {savedRows.map((row) => (
                  <tr key={row.id} className="hover:bg-[#f8fafc]/80">
                    <td className="py-2 px-3">
                      <span className="font-bold text-[#0f172a]">{row.label}</span>
                      <span className="ml-1.5 text-[11px] text-[#64748b]">{row.goldType}</span>
                    </td>
                    <td className="py-2 px-2.5 text-right font-semibold tabular-nums whitespace-nowrap">
                      {fmtNum(row.initialChi, 3)} → {fmtNum(row.afterChi, 3)}
                    </td>
                    <td className="py-2 px-2.5 text-right font-bold tabular-nums whitespace-nowrap">
                      {fmtNum(row.diffChi, 3)} chỉ
                    </td>
                    <td
                      className={`py-2 px-2.5 text-right font-extrabold tabular-nums whitespace-nowrap ${
                        row.excessChi > 0 ? 'text-[#dc2626]' : 'text-[#15803d]'
                      }`}
                    >
                      {fmtNum(row.excessChi, 3)} chỉ
                    </td>
                    <td className="py-2 px-2.5 text-right font-black text-[#2563eb] tabular-nums whitespace-nowrap">
                      {row.excessChi > 0 ? `~${fmtVnd(row.roundedAmountVnd)}` : '0 đ'}
                    </td>
                    <td className="py-2 px-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleCopyText(row.id, row.copyText)}
                          aria-label="Sao chép"
                          className="h-7 w-7 rounded-md border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] text-[#475569] inline-flex items-center justify-center cursor-pointer"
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
                          className="h-7 w-7 rounded-md border border-[#fecdd3] bg-[#fff1f2] hover:bg-[#ffe4e6] text-[#be123c] inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-[#eef2fb] border-t border-[#cbd7f0] text-[12.5px] lg:text-[14px] font-black text-[#2563eb]">
                  <td colSpan={3} className="py-2 px-3">
                    TỔNG CỘNG ({savedRows.length})
                  </td>
                  <td className="py-2 px-2.5 text-right text-[#dc2626] tabular-nums whitespace-nowrap">
                    {fmtNum(savedTotals.excessChi, 3)} chỉ
                  </td>
                  <td className="py-2 px-2.5 text-right tabular-nums whitespace-nowrap">
                    ~{fmtVnd(savedTotals.roundedVnd)}
                  </td>
                  <td className="py-2 px-2.5" />
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      )}

      {/* ==================== ROW 2: QUY ĐỔI ĐƠN VỊ TRỌNG LƯỢNG (COMPACT) ==================== */}
      <div className={mobileTab === 'convert' ? 'block' : 'hidden lg:block'}>
        <section className="w-full bg-white rounded-2xl border border-[#dce3ee] shadow-[0_2px_8px_rgba(15,23,42,0.04)] p-2.5 sm:p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-[#eef2f6]">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-[#eff6ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                <ArrowRightLeft className="w-4 h-4" />
              </div>
              <h2 className="text-[14px] sm:text-[15px] lg:text-[16px] font-extrabold text-[#0f172a]">
                Quy đổi đơn vị trọng lượng &amp; Carat
              </h2>
            </div>

            <div className="rounded-lg bg-[#eef2fb]/80 border border-[#cbd7f0] px-2.5 py-1 flex items-center gap-1.5 text-[12px] lg:text-[13px]">
              <span className="font-bold text-[#475569]">Đọc:</span>
              <span className="font-black text-[#2563eb] tabular-nums">
                {formatChiPhanLy(convGram)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 lg:grid-cols-6 gap-2">
            {(['chi', 'gram', 'phan', 'ly', 'luong', 'carat'] as WeightUnit[]).map((u) => (
              <div key={u}>
                <label className="block text-[11px] lg:text-[12px] font-bold text-[#334155] mb-1 truncate">
                  {UNIT_LABELS[u]}
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={convInputs[u]}
                  onChange={(e) => handleConvInputChange(u, e.target.value)}
                  placeholder="0"
                  className={`w-full h-[36px] lg:h-[38px] rounded-xl border bg-white px-2.5 text-[14px] lg:text-[16px] font-extrabold tabular-nums focus:border-[#2563eb] focus:outline-none ${
                    u === 'carat'
                      ? 'border-[#bfd0ec] text-[#1d4ed8]'
                      : 'border-[#dce3ee] text-[#0f172a]'
                  }`}
                />
              </div>
            ))}
          </div>

          <p className="text-[11px] lg:text-[12px] font-semibold text-[#64748b] tabular-nums text-center">
            1 Lượng = 10 chỉ = 37,5g · 1 Chỉ = 10 phân = 3,75g = 18,75 ct · 1 Carat = 0,2g = 5,33 ly
          </p>
        </section>
      </div>
    </div>
  );
};
