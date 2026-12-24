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
      className={`w-full rounded-xl sm:rounded-2xl border border-[#e2e8f0] bg-white overflow-hidden flex flex-col ${className}`}
    >
      {/* Compact Header Bar */}
      <div className="px-3 sm:px-4 lg:px-5 py-2 sm:py-2.5 bg-[#fffbeb]/80 border-b border-[#f3e5b8] flex flex-wrap items-center justify-between gap-x-3 gap-y-1 shrink-0">
        <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h2 className="text-[13.5px] sm:text-[15px] lg:text-[16px] font-extrabold text-[#0f172a] tracking-[-0.015em] whitespace-nowrap">
            Bảng giá vàng hôm nay
          </h2>
          <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] sm:text-[12px] text-[#78350f] tabular-nums">
            {data?.updatedAtText ? (
              <span>{data.updatedAtText}</span>
            ) : (
              <span>Huy Thành Jewelry</span>
            )}
            <span aria-hidden="true" className="text-[#d97706]/60">
              ·
            </span>
            <span className="font-semibold">{data?.unitText || 'Đơn vị: Đồng/chỉ'}</span>
            <span aria-hidden="true" className="hidden lg:inline text-[#d97706]/60">
              ·
            </span>
            <span
              className="hidden lg:inline text-[#92400e]/85"
              title={`Tự động cập nhật 5 lần/ngày lúc ${DAILY_GOLD_REFRESH_LABELS.join(', ')}`}
            >
              Tự cập nhật 5 lần/ngày ({DAILY_GOLD_REFRESH_LABELS.join(' · ')})
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href={HUY_THANH_GOLD_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] sm:text-[12px] font-semibold text-[#92400e] hover:text-[#78350f] hover:underline whitespace-nowrap"
          >
            <span className="hidden sm:inline">huythanhjewelry.vn</span>
            <span className="sm:hidden">Nguồn</span>
            <ExternalLink className="w-3 h-3 shrink-0" />
          </a>
          <button
            type="button"
            onClick={() => void loadPrices(true)}
            disabled={isRefreshing}
            title="Cập nhật giá vàng mới nhất"
            className="inline-flex items-center justify-center gap-1 h-7 px-2.5 rounded-lg border border-[#e7d399] bg-white hover:bg-[#fef9e7] text-[11px] sm:text-[12px] font-bold text-[#92400e] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 shrink-0 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Cập nhật</span>
          </button>
        </div>
      </div>

      {/* Inline error notice when cached data exists */}
      {error && data && (
        <div className="px-3 sm:px-4 py-1.5 bg-[#fef2f2] border-b border-[#fecaca] text-[11px] text-[#b91c1c] flex items-center justify-between gap-2 shrink-0">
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

      {/* Table Body — stretches smoothly on desktop to fit viewport */}
      {isLoading && !data ? (
        <div className="p-3 sm:p-4 space-y-2 flex-1" aria-busy="true">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="grid grid-cols-12 gap-2 items-center py-1.5 border-b border-[#f1f5f9] last:border-b-0"
            >
              <div className="col-span-6 h-4 rounded bg-[#f1f5f9] animate-pulse" />
              <div className="col-span-3 h-4 rounded bg-[#f1f5f9] animate-pulse" />
              <div className="col-span-3 h-4 rounded bg-[#f1f5f9] animate-pulse" />
            </div>
          ))}
        </div>
      ) : error && !data ? (
        <div className="px-4 py-5 flex-1 flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
          <div className="flex items-center gap-2 text-[12.5px] text-[#b91c1c]">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadPrices(true)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#243b70] hover:bg-[#1c2f5c] text-[12px] font-bold text-white cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Tải lại giá vàng</span>
          </button>
        </div>
      ) : data && data.rows.length > 0 ? (
        <div className="w-full flex-1 min-h-0 flex flex-col">
          <div className="w-full flex-1 min-h-0 overflow-x-auto flex flex-col">
            <table className="w-full lg:h-full border-collapse text-left">
              <thead>
                <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] sm:text-[12px] lg:text-[12.5px] font-bold text-[#475569]">
                  <th className="py-1.5 sm:py-2 pl-3 sm:pl-4 lg:pl-5 pr-2 font-bold w-[46%]">
                    Loại vàng
                  </th>
                  <th className="py-1.5 sm:py-2 px-2 sm:px-4 text-right font-bold whitespace-nowrap w-[27%]">
                    Giá mua
                  </th>
                  <th className="py-1.5 sm:py-2 pl-2 pr-3 sm:pr-4 lg:pr-5 text-right font-bold whitespace-nowrap w-[27%]">
                    Giá bán
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2f6]">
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
                          ? 'bg-[#fffdf5] hover:bg-[#fef9e7]'
                          : 'bg-white hover:bg-[#f8fafc]'
                      }`}
                    >
                      <td
                        className={`py-1.5 sm:py-2 lg:py-2 pl-3 sm:pl-4 lg:pl-5 pr-2 text-[12px] sm:text-[13.5px] lg:text-[14.5px] leading-snug ${
                          isFlagship
                            ? 'font-extrabold text-[#92400e]'
                            : 'font-semibold text-[#0f172a]'
                        }`}
                      >
                        {row.name}
                      </td>
                      <td
                        className={`py-1.5 sm:py-2 lg:py-2 px-2 sm:px-4 text-right tabular-nums whitespace-nowrap text-[12px] sm:text-[13.5px] lg:text-[14.5px] ${
                          buyEmpty
                            ? 'text-[#94a3b8]'
                            : isFlagship
                              ? 'font-extrabold text-[#0f172a]'
                              : 'font-bold text-[#1e293b]'
                        }`}
                      >
                        <span className="hidden sm:inline">{buyEmpty ? '—' : row.buyPrice}</span>
                        <span className="sm:hidden">{formatCompactMobilePrice(row.buyPrice)}</span>
                      </td>
                      <td
                        className={`py-1.5 sm:py-2 lg:py-2 pl-2 pr-3 sm:pr-4 lg:pr-5 text-right tabular-nums whitespace-nowrap text-[12px] sm:text-[13.5px] lg:text-[14.5px] ${
                          sellEmpty
                            ? 'text-[#94a3b8]'
                            : isFlagship
                              ? 'font-extrabold text-[#b45309]'
                              : 'font-bold text-[#243b70]'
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

          {data.noteText && (
            <div className="px-3 sm:px-4 lg:px-5 py-1.5 bg-[#f8fafc] border-t border-[#eef2f6] text-[10.5px] sm:text-[11.5px] text-[#64748b] italic leading-snug shrink-0 flex flex-wrap items-center justify-between gap-2">
              <span>{data.noteText}</span>
              <span className="lg:hidden not-italic font-medium text-[#92400e]">
                Tự cập nhật 5 lần/ngày từ 09:01
              </span>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
};
