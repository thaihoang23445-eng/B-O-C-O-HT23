import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, ExternalLink, RefreshCw } from 'lucide-react';
import {
  DAILY_GOLD_REFRESH_LABELS,
  fetchLiveGoldPrices,
  getMsUntilNextScheduledGoldRefresh,
  loadCachedGoldPrice,
  shouldForceRefreshGoldPrice,
  type GoldPriceData,
} from '../services/goldPriceApi';

interface GoldPriceBoardProps {
  refreshSignal?: number;
  className?: string;
}

const HUY_THANH_GOLD_URL = 'https://huythanhjewelry.vn/gia-vang-hom-nay';

function formatCompactMobilePrice(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-' || trimmed === '—') return '—';
  return trimmed.replace(/\s*VNĐ$/i, '').trim();
}

export const GoldPriceBoard: React.FC<GoldPriceBoardProps> = ({
  refreshSignal = 0,
  className = '',
}) => {
  const [data, setData] = useState<GoldPriceData | null>(() => loadCachedGoldPrice());
  const [isLoading, setIsLoading] = useState<boolean>(() => !loadCachedGoldPrice());
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const dataRef = useRef<GoldPriceData | null>(data);
  const inFlightRef = useRef(false);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  const loadPrices = useCallback(async (forceRefresh = false) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setError(null);
    if (forceRefresh) {
      setIsRefreshing(true);
    } else {
      setIsLoading((prev) => prev || !dataRef.current);
      setIsRefreshing(true);
    }

    try {
      const fresh = await fetchLiveGoldPrices({ forceRefresh });
      setData(fresh);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Không thể tải bảng giá vàng hôm nay. Vui lòng thử lại.';
      setError(msg);
    } finally {
      inFlightRef.current = false;
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  // Initial load: force refresh if cache belongs to an earlier daily slot
  useEffect(() => {
    const needsForce = shouldForceRefreshGoldPrice(dataRef.current);
    void loadPrices(needsForce);
  }, [loadPrices]);

  // Auto-refresh 5 times daily (09:01, 11:30, 14:00, 16:30, 19:00 VN) + resume check on focus/visibility
  useEffect(() => {
    let slotTimer: number | null = null;

    const scheduleNextSlot = () => {
      const delayMs = getMsUntilNextScheduledGoldRefresh();
      slotTimer = window.setTimeout(() => {
        void loadPrices(true).finally(() => {
          scheduleNextSlot();
        });
      }, delayMs);
    };

    scheduleNextSlot();

    const handleResumeCheck = () => {
      if (document.visibilityState === 'hidden') return;
      if (shouldForceRefreshGoldPrice(dataRef.current)) {
        void loadPrices(true);
      }
    };

    const backupTickId = window.setInterval(() => {
      if (document.visibilityState !== 'hidden' && shouldForceRefreshGoldPrice(dataRef.current)) {
        void loadPrices(true);
      }
    }, 5 * 60 * 1000);

    document.addEventListener('visibilitychange', handleResumeCheck);
    window.addEventListener('focus', handleResumeCheck);

    return () => {
      if (slotTimer !== null) window.clearTimeout(slotTimer);
      window.clearInterval(backupTickId);
      document.removeEventListener('visibilitychange', handleResumeCheck);
      window.removeEventListener('focus', handleResumeCheck);
    };
  }, [loadPrices]);

  useEffect(() => {
    if (refreshSignal > 0) {
      void loadPrices(true);
    }
  }, [refreshSignal, loadPrices]);

  return (
    <section
      aria-label="Bảng giá vàng hôm nay Huy Thành Jewelry"
      className={`w-full rounded-xl sm:rounded-2xl border border-[#dce3ee] bg-white shadow-[0_2px_8px_rgba(15,23,42,0.05)] overflow-hidden flex flex-col min-h-0 ${className}`}
    >
      {/* Prominent Showroom Header Bar */}
      <div className="px-3 sm:px-5 lg:px-7 xl:px-8 py-2.5 sm:py-3 lg:py-3.5 xl:py-4 bg-gradient-to-r from-[#fffbeb] via-[#fef7d8] to-[#fffbeb] border-b border-[#edd99f] flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 shrink-0">
        <div className="min-w-0 flex flex-wrap items-baseline gap-x-3.5 gap-y-0.5">
          <h2 className="text-[14.5px] sm:text-[17px] lg:text-[24px] xl:text-[28px] 2xl:text-[32px] font-extrabold text-[#0f172a] tracking-[-0.02em] whitespace-nowrap">
            Bảng giá vàng hôm nay
          </h2>
          <div className="flex flex-wrap items-center gap-x-2 text-[11px] sm:text-[13px] lg:text-[16px] xl:text-[18px] 2xl:text-[20px] text-[#78350f] tabular-nums">
            <span className="font-medium">{data?.updatedAtText || 'Huy Thành Jewelry'}</span>
            <span aria-hidden="true" className="text-[#d97706]/50">
              ·
            </span>
            <span className="font-bold">{data?.unitText || 'Đơn vị: Đồng/chỉ'}</span>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <a
            href={HUY_THANH_GOLD_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-[11.5px] sm:text-[13px] lg:text-[15px] xl:text-[16.5px] font-semibold text-[#92400e] hover:text-[#78350f] hover:underline whitespace-nowrap"
          >
            <span className="hidden sm:inline">huythanhjewelry.vn</span>
            <span className="sm:hidden">Nguồn</span>
            <ExternalLink className="w-3.5 h-3.5 lg:w-4 lg:h-4 shrink-0" />
          </a>
          <button
            type="button"
            onClick={() => void loadPrices(true)}
            disabled={isRefreshing}
            title="Cập nhật giá vàng mới nhất"
            className="inline-flex items-center justify-center gap-1.5 h-7.5 sm:h-8 lg:h-10 xl:h-11 px-2.5 sm:px-3 lg:px-4 xl:px-5 rounded-xl border border-[#e3c87d] bg-white hover:bg-[#fef9e7] text-[11.5px] sm:text-[13px] lg:text-[15px] xl:text-[16px] font-bold text-[#92400e] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 lg:w-4 lg:h-4 shrink-0 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Cập nhật</span>
          </button>
        </div>
      </div>

      {/* Inline error notice when cached data exists */}
      {error && data && (
        <div className="px-3 sm:px-5 lg:px-7 py-1.5 bg-[#fef2f2] border-b border-[#fecaca] text-[11.5px] lg:text-[13px] text-[#b91c1c] flex items-center justify-between gap-2 shrink-0">
          <span className="truncate">{error} (Đang hiển thị dữ liệu gần nhất)</span>
          <button
            type="button"
            onClick={() => void loadPrices(true)}
            className="font-bold underline shrink-0 cursor-pointer"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Table Body — fills remaining viewport smoothly on desktop with large crisp numerals */}
      {isLoading && !data ? (
        <div className="p-3 sm:p-5 lg:px-7 space-y-3 flex-1" aria-busy="true">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="grid grid-cols-12 gap-3 items-center py-2 border-b border-[#f1f5f9] last:border-b-0"
            >
              <div className="col-span-6 h-5 rounded bg-[#f1f5f9] animate-pulse" />
              <div className="col-span-3 h-5 rounded bg-[#f1f5f9] animate-pulse" />
              <div className="col-span-3 h-5 rounded bg-[#f1f5f9] animate-pulse" />
            </div>
          ))}
        </div>
      ) : error && !data ? (
        <div className="px-4 py-6 flex-1 flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
          <div className="flex items-center gap-2 text-[13px] lg:text-[15px] text-[#b91c1c]">
            <AlertCircle className="w-4 h-4 lg:w-5 lg:h-5 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadPrices(true)}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] text-[13px] lg:text-[14px] font-bold text-white cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Tải lại giá vàng</span>
          </button>
        </div>
      ) : data && data.rows.length > 0 ? (
        <div className="w-full flex-1 min-h-0 flex flex-col">
          <div className="w-full flex-1 min-h-0 overflow-x-auto flex flex-col">
            <table className="w-full lg:h-full border-collapse text-left">
              <thead>
                <tr className="bg-[#f8fafc] border-b border-[#dce3ee] text-[11px] sm:text-[12.5px] lg:text-[16px] xl:text-[18px] 2xl:text-[20px] font-extrabold uppercase tracking-[0.03em] text-[#475569]">
                  <th className="py-2 lg:py-3 pl-3 sm:pl-5 lg:pl-7 xl:pl-8 pr-2 font-extrabold w-[44%]">
                    Loại vàng
                  </th>
                  <th className="py-2 lg:py-3 px-2 sm:px-5 lg:px-7 xl:px-8 text-right font-extrabold whitespace-nowrap w-[28%]">
                    Giá mua
                  </th>
                  <th className="py-2 lg:py-3 pl-2 pr-3 sm:pr-5 lg:pr-7 xl:pr-8 text-right font-extrabold whitespace-nowrap w-[28%]">
                    Giá bán
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e8eef5]">
                {data.rows.map((row, idx) => {
                  const isFlagship =
                    idx === 0 || row.name.toLowerCase().includes('huy thanh 24k');
                  const buyEmpty = !row.buyPrice || row.buyPrice === '-' || row.buyPrice === '—';
                  const sellEmpty = !row.sellPrice || row.sellPrice === '-' || row.sellPrice === '—';

                  return (
                    <tr
                      key={`${row.name}-${idx}`}
                      className={`transition-colors ${
                        isFlagship
                          ? 'bg-[#fffbeb] hover:bg-[#fef3c7]/75'
                          : idx % 2 === 0
                            ? 'bg-white hover:bg-[#f1f5f9]/70'
                            : 'bg-[#f8fafc]/65 hover:bg-[#f1f5f9]/85'
                      }`}
                    >
                      <td
                        className={`py-2 sm:py-2.5 lg:py-3 pl-3 sm:pl-5 lg:pl-7 xl:pl-8 pr-2 leading-snug ${
                          isFlagship
                            ? 'text-[12.5px] sm:text-[15px] lg:text-[21px] xl:text-[25px] 2xl:text-[29px] font-extrabold text-[#92400e]'
                            : 'text-[12px] sm:text-[14.5px] lg:text-[19.5px] xl:text-[23px] 2xl:text-[27px] font-bold text-[#0f172a]'
                        }`}
                      >
                        {row.name}
                      </td>
                      <td
                        className={`py-2 sm:py-2.5 lg:py-3 px-2 sm:px-5 lg:px-7 xl:px-8 text-right tabular-nums whitespace-nowrap ${
                          buyEmpty
                            ? 'text-[12px] sm:text-[14.5px] lg:text-[20px] xl:text-[24px] 2xl:text-[28px] text-[#94a3b8]'
                            : isFlagship
                              ? 'text-[13px] sm:text-[16px] lg:text-[24px] xl:text-[29px] 2xl:text-[35px] font-extrabold text-[#0f172a]'
                              : 'text-[12.5px] sm:text-[15px] lg:text-[21px] xl:text-[26px] 2xl:text-[31px] font-extrabold text-[#1e293b]'
                        }`}
                      >
                        <span className="hidden sm:inline">{buyEmpty ? '—' : row.buyPrice}</span>
                        <span className="sm:hidden">{formatCompactMobilePrice(row.buyPrice)}</span>
                      </td>
                      <td
                        className={`py-2 sm:py-2.5 lg:py-3 pl-2 pr-3 sm:pr-5 lg:pr-7 xl:pr-8 text-right tabular-nums whitespace-nowrap ${
                          sellEmpty
                            ? 'text-[12px] sm:text-[14.5px] lg:text-[20px] xl:text-[24px] 2xl:text-[28px] text-[#94a3b8]'
                            : isFlagship
                              ? 'text-[13px] sm:text-[16px] lg:text-[24px] xl:text-[29px] 2xl:text-[35px] font-extrabold text-[#b45309]'
                              : 'text-[12.5px] sm:text-[15px] lg:text-[21px] xl:text-[26px] 2xl:text-[31px] font-extrabold text-[#243b70]'
                        }`}
                      >
                        <span className="hidden sm:inline">{sellEmpty ? '—' : row.sellPrice}</span>
                        <span className="sm:hidden">{formatCompactMobilePrice(row.sellPrice)}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="px-3 sm:px-5 lg:px-7 xl:px-8 py-2 lg:py-2.5 bg-[#f8fafc] border-t border-[#dce3ee] text-[10.5px] sm:text-[12px] lg:text-[14.5px] xl:text-[16px] 2xl:text-[17.5px] text-[#64748b] leading-snug shrink-0 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            {data.noteText ? (
              <span className="italic">{data.noteText}</span>
            ) : (
              <span>Nguồn dữ liệu trực tiếp từ Huy Thành Jewelry</span>
            )}
            <span
              className="font-semibold text-[#92400e] tabular-nums"
              title={`Tự động cập nhật 5 lần/ngày lúc ${DAILY_GOLD_REFRESH_LABELS.join(', ')}`}
            >
              <span className="hidden sm:inline">
                Tự cập nhật 5 lần/ngày: {DAILY_GOLD_REFRESH_LABELS.join(' · ')}
              </span>
              <span className="sm:hidden">Tự cập nhật 5 lần/ngày từ 09:01</span>
            </span>
          </div>
        </div>
      ) : null}
    </section>
  );
};
