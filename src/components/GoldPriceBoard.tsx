import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Coins, ExternalLink, RefreshCw } from 'lucide-react';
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
  compact?: boolean;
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
  compact = false,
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

  // Initial load: when cached prices exist, render instantly and defer background refresh past startup settle
  useEffect(() => {
    const needsForce = shouldForceRefreshGoldPrice(dataRef.current);
    if (dataRef.current) {
      const timer = window.setTimeout(() => {
        void loadPrices(needsForce);
      }, 1200);
      return () => window.clearTimeout(timer);
    }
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
      className={`w-full rounded-xl sm:rounded-2xl border border-[#e5ebf3] bg-white shadow-[0_1px_4px_rgba(15,23,42,0.04)] overflow-hidden flex flex-col min-h-0 ${className}`}
    >
      {/* Header Bar */}
      <div
        className={`${
          compact
            ? 'px-3 sm:px-5 py-2 sm:py-3 bg-white border-b border-[#eef2f7] gap-x-2 gap-y-1'
            : 'px-3 sm:px-4 lg:px-5 py-2 sm:py-2.5 bg-gradient-to-r from-[#fffbeb] via-[#fef7d8] to-[#fffbeb] border-b border-[#edd99f] gap-x-3 gap-y-1'
        } flex flex-wrap items-center justify-between shrink-0`}
      >
        <div className="min-w-0 flex items-center gap-2 sm:gap-2.5">
          {compact && (
            <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-[#fffbeb] text-[#d97706] inline-flex items-center justify-center shrink-0">
              <Coins className="w-3.5 h-3.5 sm:w-4 sm:h-4" strokeWidth={2.2} />
            </span>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <h2
                className={`${
                  compact
                    ? 'text-[13px] sm:text-[14.5px] font-bold leading-snug'
                    : 'text-[14px] sm:text-[15.5px] lg:text-[17px] xl:text-[18.5px] font-extrabold leading-tight'
                } text-[#0f172a] tracking-[-0.02em]`}
              >
                Bảng giá vàng hôm nay
              </h2>
              {!compact && (
                <div className="flex flex-wrap items-center gap-x-2 text-[11px] sm:text-[12px] lg:text-[13px] xl:text-[13.5px] text-[#78350f] tabular-nums">
                  <span className="font-medium">{data?.updatedAtText || 'Huy Thành Jewelry'}</span>
                  <span aria-hidden="true" className="text-[#d97706]/50">
                    ·
                  </span>
                  <span className="font-bold">{data?.unitText || 'Đơn vị: Đồng/chỉ'}</span>
                </div>
              )}
            </div>
            {compact && (
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[#64748b] tabular-nums">
                <span className="font-medium">{data?.updatedAtText || 'Huy Thành Jewelry'}</span>
                <span aria-hidden="true" className="text-[#cbd5e1]">
                  ·
                </span>
                <span className="font-semibold text-[#475569]">{data?.unitText || 'Đồng/chỉ'}</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href={HUY_THANH_GOLD_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="Mở trang giá vàng Huy Thành Jewelry"
            className={`inline-flex items-center gap-1 ${
              compact
                ? 'text-[11.5px] font-semibold text-[#2563eb] hover:text-[#1d4ed8]'
                : 'text-[11.5px] sm:text-[12px] lg:text-[13px] font-semibold text-[#92400e] hover:text-[#78350f]'
            } hover:underline whitespace-nowrap`}
          >
            {compact ? (
              <span>Nguồn</span>
            ) : (
              <>
                <span className="hidden sm:inline">huythanhjewelry.vn</span>
                <span className="sm:hidden">Nguồn</span>
              </>
            )}
            <ExternalLink className="w-3 h-3 shrink-0" />
          </a>
          <button
            type="button"
            onClick={() => void loadPrices(true)}
            disabled={isRefreshing}
            title="Cập nhật giá vàng mới nhất"
            className={`inline-flex items-center justify-center gap-1 ${
              compact
                ? 'h-7 px-2.5 rounded-lg text-[11px] border border-[#dce4ef] bg-[#f8fafc] hover:bg-[#eff6ff] hover:border-[#bfdbfe] text-[#2563eb]'
                : 'h-7.5 sm:h-8 lg:h-8.5 px-2.5 sm:px-3 lg:px-3.5 rounded-lg text-[11.5px] sm:text-[12px] lg:text-[13px] border border-[#e3c87d] bg-white hover:bg-[#fef9e7] text-[#92400e]'
            } font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60`}
          >
            <RefreshCw className={`w-3 h-3 shrink-0 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Cập nhật</span>
          </button>
        </div>
      </div>

      {/* Inline error notice when cached data exists */}
      {error && data && (
        <div className="px-3.5 py-1.5 bg-[#fef2f2] border-b border-[#fecaca] text-[11px] text-[#b91c1c] flex items-center justify-between gap-2 shrink-0">
          <span className="leading-snug">{error} (Dữ liệu gần nhất)</span>
          <button
            type="button"
            onClick={() => void loadPrices(true)}
            className="font-bold underline shrink-0 cursor-pointer"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Table Body */}
      {isLoading && !data ? (
        <div className={`${compact ? 'p-3.5 space-y-2' : 'p-3 sm:p-5 lg:px-6 space-y-3 flex-1'}`} aria-busy="true">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="grid grid-cols-12 gap-3 items-center py-1.5 border-b border-[#f1f5f9] last:border-b-0"
            >
              <div className="col-span-6 h-4 rounded bg-[#f1f5f9] animate-pulse" />
              <div className="col-span-3 h-4 rounded bg-[#f1f5f9] animate-pulse" />
              <div className="col-span-3 h-4 rounded bg-[#f1f5f9] animate-pulse" />
            </div>
          ))}
        </div>
      ) : error && !data ? (
        <div className="px-4 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-center sm:text-left">
          <div className="flex items-center gap-2 text-[12.5px] text-[#b91c1c]">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadPrices(true)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#2563eb] hover:bg-[#1d4ed8] text-[12px] font-bold text-white cursor-pointer whitespace-nowrap"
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
                <tr
                  className={`bg-[#f8fafc] border-b border-[#e5ebf3] ${
                    compact
                      ? 'text-[10px] sm:text-[10.5px]'
                      : 'text-[11px] sm:text-[12px] lg:text-[13px] xl:text-[13.5px]'
                  } font-bold uppercase tracking-[0.04em] text-[#64748b]`}
                >
                  <th
                    className={
                      compact
                        ? 'py-1.5 pl-3.5 pr-2 font-bold w-[46%]'
                        : 'py-2 pl-3 sm:pl-4 lg:pl-5 pr-2 font-extrabold w-[44%]'
                    }
                  >
                    Loại vàng
                  </th>
                  <th
                    className={
                      compact
                        ? 'py-1.5 px-2 text-right font-bold whitespace-nowrap w-[27%]'
                        : 'py-2 px-2 sm:px-4 lg:px-5 text-right font-extrabold whitespace-nowrap w-[28%]'
                    }
                  >
                    Giá mua
                  </th>
                  <th
                    className={
                      compact
                        ? 'py-1.5 pl-2 pr-3.5 text-right font-bold whitespace-nowrap w-[27%]'
                        : 'py-2 pl-2 pr-3 sm:pr-4 lg:pr-5 text-right font-extrabold whitespace-nowrap w-[28%]'
                    }
                  >
                    Giá bán
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef2f7]">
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
                          ? 'bg-[#fffbeb]/90 hover:bg-[#fef3c7]/65'
                          : idx % 2 === 0
                            ? 'bg-white hover:bg-[#f8fafc]'
                            : 'bg-[#fafcff] hover:bg-[#f1f5f9]/70'
                      }`}
                    >
                      <td
                        className={
                          compact
                            ? `py-1.5 sm:py-2 pl-3 sm:pl-3.5 pr-2 leading-snug ${
                                isFlagship
                                  ? 'text-[11.5px] sm:text-[12.5px] font-extrabold text-[#92400e]'
                                  : 'text-[11px] sm:text-[12px] font-semibold text-[#1e293b]'
                              }`
                            : `py-2 sm:py-2.5 pl-3 sm:pl-4 lg:pl-5 pr-2 leading-snug ${
                                isFlagship
                                  ? 'text-[12.5px] sm:text-[14px] lg:text-[15.5px] xl:text-[17px] font-extrabold text-[#92400e]'
                                  : 'text-[12px] sm:text-[13.5px] lg:text-[14.5px] xl:text-[15.5px] font-bold text-[#0f172a]'
                              }`
                        }
                      >
                        {row.name}
                      </td>
                      <td
                        className={
                          compact
                            ? `py-1.5 sm:py-2 px-1.5 sm:px-2 text-right tabular-nums whitespace-nowrap ${
                                buyEmpty
                                  ? 'text-[11px] sm:text-[11.5px] text-[#94a3b8]'
                                  : isFlagship
                                    ? 'text-[12px] sm:text-[13px] font-extrabold text-[#0f172a]'
                                    : 'text-[11.5px] sm:text-[12.5px] font-bold text-[#1e293b]'
                              }`
                            : `py-2 sm:py-2.5 px-2 sm:px-4 lg:px-5 text-right tabular-nums whitespace-nowrap ${
                                buyEmpty
                                  ? 'text-[12px] sm:text-[13.5px] lg:text-[15px] text-[#94a3b8]'
                                  : isFlagship
                                    ? 'text-[13px] sm:text-[14.5px] lg:text-[17px] xl:text-[19px] font-extrabold text-[#0f172a]'
                                    : 'text-[12.5px] sm:text-[14px] lg:text-[15.5px] xl:text-[17px] font-extrabold text-[#1e293b]'
                              }`
                        }
                      >
                        {compact ? (
                          <span>{formatCompactMobilePrice(row.buyPrice)}</span>
                        ) : (
                          <>
                            <span className="hidden sm:inline">{buyEmpty ? '—' : row.buyPrice}</span>
                            <span className="sm:hidden">{formatCompactMobilePrice(row.buyPrice)}</span>
                          </>
                        )}
                      </td>
                      <td
                        className={
                          compact
                            ? `py-1.5 sm:py-2 pl-1.5 sm:pl-2 pr-3 sm:pr-3.5 text-right tabular-nums whitespace-nowrap ${
                                sellEmpty
                                  ? 'text-[11px] sm:text-[11.5px] text-[#94a3b8]'
                                  : isFlagship
                                    ? 'text-[12px] sm:text-[13px] font-extrabold text-[#b45309]'
                                    : 'text-[11.5px] sm:text-[12.5px] font-bold text-[#2563eb]'
                              }`
                            : `py-2 sm:py-2.5 pl-2 pr-3 sm:pr-4 lg:pr-5 text-right tabular-nums whitespace-nowrap ${
                                sellEmpty
                                  ? 'text-[12px] sm:text-[13.5px] lg:text-[15px] text-[#94a3b8]'
                                  : isFlagship
                                    ? 'text-[13px] sm:text-[14.5px] lg:text-[17px] xl:text-[19px] font-extrabold text-[#b45309]'
                                    : 'text-[12.5px] sm:text-[14px] lg:text-[15.5px] xl:text-[17px] font-extrabold text-[#2563eb]'
                              }`
                        }
                      >
                        {compact ? (
                          <span>{formatCompactMobilePrice(row.sellPrice)}</span>
                        ) : (
                          <>
                            <span className="hidden sm:inline">{sellEmpty ? '—' : row.sellPrice}</span>
                            <span className="sm:hidden">{formatCompactMobilePrice(row.sellPrice)}</span>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div
            className={`${
              compact
                ? 'px-3.5 py-1.5 text-[10.5px]'
                : 'px-3 sm:px-4 lg:px-5 py-1.5 lg:py-2 text-[10.5px] sm:text-[11.5px] lg:text-[12.5px]'
            } bg-[#f8fafc] border-t border-[#e5ebf3] text-[#64748b] leading-snug shrink-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5`}
          >
            {compact ? (
              <span>Đơn vị: VNĐ/chỉ · Huy Thành Jewelry</span>
            ) : data.noteText ? (
              <span className="italic">{data.noteText}</span>
            ) : (
              <span>Nguồn dữ liệu trực tiếp từ Huy Thành Jewelry</span>
            )}
            <span
              className="font-semibold text-[#92400e] tabular-nums"
              title={`Tự động cập nhật 5 lần/ngày lúc ${DAILY_GOLD_REFRESH_LABELS.join(', ')}`}
            >
              {compact ? (
                <span>Tự cập nhật 5 lần/ngày</span>
              ) : (
                <>
                  <span className="hidden sm:inline">
                    Tự cập nhật 5 lần/ngày: {DAILY_GOLD_REFRESH_LABELS.join(' · ')}
                  </span>
                  <span className="sm:hidden">Tự cập nhật 5 lần/ngày từ 09:01</span>
                </>
              )}
            </span>
          </div>
        </div>
      ) : null}
    </section>
  );
};
