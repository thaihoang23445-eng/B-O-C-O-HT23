import React, { useState } from 'react';
import { AlertTriangle, Archive } from 'lucide-react';
import {
  isAllowedSlowMovingGroup,
  isExcludedSlowMovingSilver,
  type SlowMovingReportData,
} from '../services/reportApi';

interface SlowMovingProductsCardProps {
  data?: SlowMovingReportData;
}

const MAX_SLOW_SKUS = 10;
const MAX_SLOW_GROUPS = 7;

function formatIsoDMY(iso: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export const SlowMovingProductsCard: React.FC<SlowMovingProductsCardProps> = ({ data }) => {
  const [mobileSlowTab, setMobileSlowTab] = useState<'skus' | 'groups'>('skus');

  if (!data) {
    return (
      <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3.5 sm:p-5">
        <div className="flex items-start gap-2.5">
          <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#f0fdfa] border border-[#99f6e4] text-[#0f766e] shrink-0">
            <Archive className="w-4.5 h-4.5" />
          </span>
          <div>
            <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
              Bán chậm 3 tháng (10 mã · 7 nhóm)
            </h2>
            <p className="text-[11px] sm:text-[12.5px] text-[#64748b] mt-0.5">
              Bấm nút <strong className="text-[#0f766e]">Dữ liệu tồn kho</strong> ở thanh phía trên để đối chiếu tồn kho với lịch sử bán 3 tháng và thống kê 10 mã &amp; 7 nhóm bán chậm nhất.
            </p>
          </div>
        </div>
      </section>
    );
  }

  const topSlowSkus = data.slowSkus
    .filter(
      (item) =>
        isAllowedSlowMovingGroup(item.groupCode, item.groupLabel) &&
        !isExcludedSlowMovingSilver({
          sku: item.sku,
          groupCode: item.groupCode,
          groupLabel: item.groupLabel,
          goldType: item.goldType,
          color: item.color,
          info: item.info,
        })
    )
    .slice(0, MAX_SLOW_SKUS);
  const topSlowGroups = data.slowGroups
    .filter(
      (grp) =>
        isAllowedSlowMovingGroup(grp.groupCode, grp.groupLabel) &&
        !isExcludedSlowMovingSilver({
          groupCode: grp.groupCode,
          groupLabel: grp.groupLabel,
        })
    )
    .slice(0, MAX_SLOW_GROUPS);
  const totalSlowSkuStock = topSlowSkus.reduce((sum, s) => sum + (s.stockCount || 0), 0);
  const totalSlowGroupStock = topSlowGroups.reduce((sum, g) => sum + (g.stockCount || 0), 0);

  return (
    <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
      <div className="mb-2.5 sm:mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[13.5px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
            Bán chậm 3 tháng ({topSlowSkus.length} mã · {topSlowGroups.length} nhóm)
          </h2>
          <p className="text-[10.5px] sm:text-[11.5px] text-[#64748b] mt-0.5">
            Đối chiếu tồn kho ngày {formatIsoDMY(data.reportDate)} với bán 3 tháng · Nhóm = Nhóm hàng - Loại vàng - Màu · Không tính 24K, 0K &amp; Bạc
          </p>
        </div>
        <span className="inline-flex items-center rounded-md bg-[#fef2f2] border border-[#fecaca] px-2 py-0.5 text-[10.5px] sm:text-[11.5px] font-bold text-[#dc2626] tabular-nums shrink-0">
          Tồn chết: {data.deadStockItems.toLocaleString('vi-VN')} SP ({data.deadStockSkus} mã)
        </span>
      </div>

      {/* Mobile 2-tab switcher inside Bán chậm 3 tháng so Top mã & Top nhóm match Bán chạy */}
      <div className="sm:hidden grid grid-cols-2 gap-1 rounded-xl bg-[#f1f5f9] p-1 mb-2.5">
        <button
          type="button"
          onClick={() => setMobileSlowTab('skus')}
          className={`h-8 rounded-lg text-[11.5px] font-bold transition-all cursor-pointer tabular-nums ${
            mobileSlowTab === 'skus'
              ? 'bg-white text-[#dc2626] shadow-xs'
              : 'text-[#64748b]'
          }`}
        >
          Top mã ({topSlowSkus.length})
        </button>
        <button
          type="button"
          onClick={() => setMobileSlowTab('groups')}
          className={`h-8 rounded-lg text-[11.5px] font-bold transition-all cursor-pointer tabular-nums ${
            mobileSlowTab === 'groups'
              ? 'bg-white text-[#c2410c] shadow-xs'
              : 'text-[#64748b]'
          }`}
        >
          Top nhóm ({topSlowGroups.length})
        </button>
      </div>

      {!data.hasFullSalesMap && (
        <div className="mb-3 rounded-lg border border-[#fde68a] bg-[#fffbeb] px-2.5 py-2 flex items-start gap-2 text-[11px] sm:text-[12px] text-[#92400e]">
          <AlertTriangle className="w-4 h-4 text-[#d97706] shrink-0 mt-0.5" />
          <span>
            Vui lòng tải lại file <strong>Dữ liệu bán chạy</strong> một lần để đối chiếu đủ 100% mọi mã đã bán trong 3 tháng (không chỉ Top 12 cũ).
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
        {/* Top 10 Slowest SKUs */}
        <div className={mobileSlowTab === 'skus' ? 'block' : 'hidden sm:block'}>
          <div className="flex items-center justify-between gap-1 mb-1.5 sm:mb-2">
            <p className="text-[10px] sm:text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
              Top mã chậm nhất ({topSlowSkus.length})
            </p>
            {totalSlowSkuStock > 0 && (
              <span className="text-[10px] sm:text-[11px] font-bold text-[#dc2626] tabular-nums">
                {totalSlowSkuStock.toLocaleString('vi-VN')} tồn
              </span>
            )}
          </div>
          {topSlowSkus.length === 0 ? (
            <p className="rounded-lg bg-[#f4f7fc] px-3 py-3 text-[11.5px] text-[#64748b] text-center">
              Không có mã hàng bán chậm.
            </p>
          ) : (
            <div className="space-y-1 sm:space-y-1.5">
              {topSlowSkus.map((item, idx) => (
                <div
                  key={item.sku}
                  title={`${item.sku} (${item.groupLabel}) · Tồn: ${item.stockCount} · Bán 3T: ${item.sold3M} (${item.sellThroughPct}%) · Nhập cũ nhất: ${formatIsoDMY(item.oldestImportDate)} (${item.maxStockAgeDays} ngày)`}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[#f4f7fc] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-[12px] md:text-[13.5px]"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[10px] font-bold text-[#94a3b8] tabular-nums w-4 shrink-0">
                      {idx + 1}.
                    </span>
                    <span className="font-bold text-[#0f172a] font-mono-code text-[10.5px] sm:text-[11.5px] md:text-[13px] truncate">
                      {item.sku}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 tabular-nums text-right">
                    <span
                      className={`font-extrabold ${
                        item.sold3M === 0 ? 'text-[#dc2626]' : 'text-[#ea580c]'
                      }`}
                    >
                      {item.stockCount.toLocaleString('vi-VN')} tồn
                    </span>
                    <span className="text-[10px] sm:text-[11px] font-semibold text-[#64748b]">
                      · bán {item.sold3M}
                      {item.maxStockAgeDays > 0 ? ` · ${item.maxStockAgeDays}n` : ''}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Top 7 Slowest Product Groups */}
        <div className={mobileSlowTab === 'groups' ? 'block' : 'hidden sm:block'}>
          <div className="flex items-center justify-between gap-1 mb-1.5 sm:mb-2">
            <p className="text-[10px] sm:text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
              Top nhóm chậm nhất ({topSlowGroups.length})
            </p>
            {totalSlowGroupStock > 0 && (
              <span className="text-[10px] sm:text-[11px] font-bold text-[#c2410c] tabular-nums">
                {totalSlowGroupStock.toLocaleString('vi-VN')} tồn
              </span>
            )}
          </div>
          {topSlowGroups.length === 0 ? (
            <p className="rounded-lg bg-[#f4f7fc] px-3 py-3 text-[11.5px] text-[#64748b] text-center">
              Không có nhóm hàng bán chậm.
            </p>
          ) : (
            <div className="space-y-1 sm:space-y-1.5">
              {topSlowGroups.map((grp, idx) => (
                <div
                  key={grp.groupLabel}
                  title={`${grp.groupLabel} · Tồn: ${grp.stockCount} SP (${grp.skuCount} mã, ${grp.deadSkuCount} bán 0) · Bán 3T: ${grp.sold3M} (${grp.sellThroughPct}%) · Lâu nhất: ${grp.maxStockAgeDays} ngày`}
                  className="flex items-center justify-between gap-2 rounded-lg bg-[#f4f7fc] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-[12px] md:text-[13.5px]"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[10px] font-bold text-[#94a3b8] tabular-nums w-4 shrink-0">
                      {idx + 1}.
                    </span>
                    <span
                      className="font-bold text-[#0f172a] text-[10.5px] sm:text-[11.5px] md:text-[13px] truncate"
                      title={grp.groupLabel}
                    >
                      {grp.groupLabel}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 tabular-nums text-right">
                    <span
                      className={`font-extrabold ${
                        grp.sold3M === 0 ? 'text-[#dc2626]' : 'text-[#c2410c]'
                      }`}
                    >
                      {grp.stockCount.toLocaleString('vi-VN')} tồn
                    </span>
                    <span className="text-[10px] sm:text-[11px] font-semibold text-[#64748b]">
                      · bán {grp.sold3M}
                      {grp.maxStockAgeDays > 0 ? ` · ${grp.maxStockAgeDays}n` : ''}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
