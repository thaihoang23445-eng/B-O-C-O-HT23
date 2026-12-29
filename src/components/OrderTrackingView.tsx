import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock,
  Loader2,
  Lock,
  PackageCheck,
  Pencil,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { OrderRecord, TrackingStatusFilter } from '../types/order';
import { matchesStaffDisplayName } from '../types/auth';
import {
  extractPreReturnedCode,
  formatDateVN,
  formatExactDateTimeVN,
  formatProductCodes,
  formatRelativeTimeVN,
  formatVND,
  getOrderEnteredAtInfo,
  getTodayVN,
  isReturnedOrderInMonth,
  loadOrderEnteredAtMap,
  sortReturnedOrdersNewestFirst,
} from '../services/sheetsApi';

import type { NotificationFocusRequest } from '../services/activityNotificationApi';
import {
  FOCUS_ROW_HIGHLIGHT_CLASS,
  matchesFocusQuery,
  normalizeFocusMatchText,
  useNotificationRowHighlight,
  useTimedHighlightState,
} from '../utils/notificationFocus';

interface OrderTrackingViewProps {
  orders: OrderRecord[];
  staffList: string[];
  isLoading: boolean;
  isAdmin?: boolean;
  canEditOrder?: boolean;
  canUpdateOrderStatus?: boolean;
  canEditAllOrders?: boolean;
  currentUserName?: string;
  isEditMode: boolean;
  isSavingTracking?: boolean;
  focusRequest?: NotificationFocusRequest | null;
  onStartEditTracking: () => void;
  onSaveTracking: () => void;
  onCancelEditTracking: () => void;
  onToggleHasGoods: (order: OrderRecord) => void;
  onToggleReturned: (order: OrderRecord) => void;
  onPartialReturn: (order: OrderRecord) => void;
  onEditOrder: (order: OrderRecord) => void;
  onDeleteOrder: (order: OrderRecord) => void;
}

export const OrderTrackingView: React.FC<OrderTrackingViewProps> = ({
  orders,
  staffList,
  isLoading,
  isAdmin = false,
  canEditOrder = true,
  canUpdateOrderStatus = true,
  canEditAllOrders = false,
  currentUserName = '',
  isEditMode,
  isSavingTracking = false,
  focusRequest,
  onStartEditTracking,
  onSaveTracking,
  onCancelEditTracking,
  onToggleHasGoods,
  onToggleReturned,
  onPartialReturn,
  onEditOrder,
  onDeleteOrder,
}) => {
  const effectiveCanEdit = canEditOrder && isEditMode;
  const effectiveCanUpdateStatus = canUpdateOrderStatus && isEditMode;
  const effectiveCanDelete = isEditMode;
  const lockedTooltip = 'Bấm nút Sửa ở trên để mở khóa chỉnh sửa';
  const otherStaffLockedTooltip = 'Chỉ được chỉnh sửa dòng đơn hàng của nhân viên mình';
  const [searchQuery, setSearchQuery] = useState('');
  const [staffFilter, setStaffFilter] = useState('all');
  const [activeTab, setActiveTab] = useState<'active' | 'returned'>('active');
  const [statusFilter, setStatusFilter] = useState<TrackingStatusFilter>('all');
  const [mobileDetailOrderId, setMobileDetailOrderId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [highlightedOrderId, setHighlightedOrderId, highlightPulse, triggerOrderHighlight] =
    useTimedHighlightState();
  const lastHandledFocusTokenRef = useRef<number>(0);

  useNotificationRowHighlight(
    highlightedOrderId ? `order:${highlightedOrderId}` : null,
    highlightPulse,
    () => setHighlightedOrderId(null)
  );

  useEffect(() => {
    if (!focusRequest || focusRequest.module !== 'orders') return;
    if (lastHandledFocusTokenRef.current === focusRequest.token) return;
    const { recordId, searchQuery: focusQ } = focusRequest.target;

    let matched: OrderRecord | undefined;
    if (recordId) {
      matched = orders.find((o) => o.id === recordId);
    }
    if (!matched && focusQ) {
      const qNorm = normalizeFocusMatchText(focusQ);
      matched =
        orders.find((o) => normalizeFocusMatchText(o.maDon) === qNorm) ||
        orders.find((o) => matchesFocusQuery([o.maDon, o.khachHang, o.maHang], focusQ));
    }

    if (matched) {
      lastHandledFocusTokenRef.current = focusRequest.token;
      setStaffFilter('all');
      setStatusFilter('all');
      setActiveTab(matched.traHang ? 'returned' : 'active');
      setSearchQuery('');
      triggerOrderHighlight(matched.id);
    } else if (!recordId && !focusQ) {
      lastHandledFocusTokenRef.current = focusRequest.token;
    }
  }, [focusRequest, orders, triggerOrderHighlight]);

  const mobileDetailOrder = useMemo(
    () => (mobileDetailOrderId ? orders.find((o) => o.id === mobileDetailOrderId) ?? null : null),
    [orders, mobileDetailOrderId]
  );

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!mobileDetailOrderId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileDetailOrderId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileDetailOrderId]);

  // Refresh recorded entry timestamps whenever orders list updates (e.g. right after import)
  const enteredAtMap = useMemo(() => loadOrderEnteredAtMap(), [orders]);

  const today = getTodayVN();
  const currentMonthId = today.slice(0, 7);
  const currentMonthLabel = `${today.slice(5, 7)}/${today.slice(0, 4)}`;

  const revenueSummary = useMemo(() => {
    const unreturned = orders.filter((o) => !o.traHang);
    const totalCount = unreturned.length;
    const totalValue = unreturned.reduce((sum, o) => sum + o.tongTien, 0);

    const byStaffMap = new Map<string, { name: string; count: number; value: number }>();
    for (const o of unreturned) {
      const staffName = o.nhanVien || 'Chưa phân công';
      const entry = byStaffMap.get(staffName) || { name: staffName, count: 0, value: 0 };
      entry.count += 1;
      entry.value += o.tongTien;
      byStaffMap.set(staffName, entry);
    }

    const staffBreakdown = Array.from(byStaffMap.values()).sort((a, b) => b.value - a.value);

    return { totalCount, totalValue, staffBreakdown };
  }, [orders]);

  const staffScopedOrders = useMemo(() => {
    if (staffFilter === 'all') return orders;
    return orders.filter((o) => (o.nhanVien || 'Chưa phân công') === staffFilter);
  }, [orders, staffFilter]);

  const kpis = useMemo(() => {
    let dueUnreturned = 0;
    let totalUnreturned = 0;
    let noGoods = 0;
    let hasGoodsUnreturned = 0;
    let dueNoGoods = 0;
    let totalReturned = 0;

    for (const o of staffScopedOrders) {
      const isDue = Boolean(o.ngayHen && o.ngayHen <= today);
      if (!o.traHang) {
        totalUnreturned += 1;
        if (isDue) dueUnreturned += 1;
        if (o.daCoHang) hasGoodsUnreturned += 1;
        if (!o.daCoHang) {
          noGoods += 1;
          if (isDue) dueNoGoods += 1;
        }
      } else if (isReturnedOrderInMonth(o, currentMonthId)) {
        totalReturned += 1;
      }
    }

    return {
      dueUnreturned,
      totalUnreturned,
      noGoods,
      hasGoodsUnreturned,
      dueNoGoods,
      totalReturned,
    };
  }, [staffScopedOrders, today, currentMonthId]);

  const { activeFilteredOrders, returnedFilteredOrders } = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const activeList: OrderRecord[] = [];
    const returnedList: OrderRecord[] = [];

    for (const o of orders) {
      if (staffFilter !== 'all' && (o.nhanVien || 'Chưa phân công') !== staffFilter) {
        continue;
      }

      if (q) {
        const hay = `${o.maDon} ${o.khachHang} ${o.maHang} ${o.nhanVien} ${o.ghiChu} ${o.loaiDon}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      if (o.traHang) {
        if (isReturnedOrderInMonth(o, currentMonthId)) {
          returnedList.push(o);
        }
        continue;
      }

      const isDue = Boolean(o.ngayHen && o.ngayHen <= today);
      switch (statusFilter) {
        case 'due_unreturned':
          if (!isDue) continue;
          break;
        case 'no_goods':
          if (o.daCoHang) continue;
          break;
        case 'has_goods_unreturned':
          if (!o.daCoHang) continue;
          break;
        case 'due_no_goods':
          if (o.daCoHang || !isDue) continue;
          break;
        default:
          break;
      }

      activeList.push(o);
    }

    return {
      activeFilteredOrders: activeList,
      returnedFilteredOrders: sortReturnedOrdersNewestFirst(returnedList),
    };
  }, [
    orders,
    staffFilter,
    statusFilter,
    searchQuery,
    today,
    currentMonthId,
  ]);

  const displayedOrders = activeTab === 'returned' ? returnedFilteredOrders : activeFilteredOrders;
  const returnedTotalValue = useMemo(
    () => returnedFilteredOrders.reduce((sum, o) => sum + o.tongTien, 0),
    [returnedFilteredOrders]
  );

  const toggleKpiFilter = (key: TrackingStatusFilter) => {
    setActiveTab('active');
    setStatusFilter((prev) => (prev === key ? 'all' : key));
  };

  const toggleStaffCardFilter = (staffName: string) => {
    setStaffFilter((prev) => (prev === staffName ? 'all' : staffName));
  };

  return (
    <div className="space-y-2 sm:space-y-2.5">
      {/* Section 1: Revenue Summary Card */}
      <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-2.5 sm:p-3">
        <div className="flex flex-col xl:flex-row gap-2 sm:gap-2.5">
          {/* Store Total */}
          <div className="xl:w-[240px] shrink-0">
            <div className="hidden sm:block text-[11px] md:text-[13px] xl:text-[14px] font-semibold uppercase tracking-[0.05em] text-[#64748b] mb-1.5">
              Tổng giá trị cửa hàng
            </div>
            <button
              type="button"
              onClick={() => setStaffFilter('all')}
              className={`w-full text-left rounded-xl bg-[#f1f5fb] border px-3 py-2 sm:px-3.5 sm:py-2 transition-all cursor-pointer flex sm:block items-center justify-between gap-2 ${
                staffFilter === 'all'
                  ? 'border-[#bfd0ec] ring-1 ring-[#2563eb]/15'
                  : 'border-[#dce5f4] hover:border-[#bfd0ec]'
              }`}
            >
              <div className="flex items-center sm:justify-between gap-1.5 sm:gap-2 min-w-0">
                <span className="text-[12px] sm:text-[13px] md:text-[13.5px] font-bold text-[#1e293b] whitespace-nowrap">
                  Toàn cửa hàng
                </span>
                <span className="inline-flex items-center rounded-full bg-white border border-[#e2e8f0] px-1.5 sm:px-2 py-0.5 text-[10.5px] sm:text-[11.5px] font-semibold text-[#475569] tabular-nums whitespace-nowrap">
                  {revenueSummary.totalCount} đơn
                </span>
              </div>
              <div className="sm:mt-1 text-[14px] md:text-[19px] xl:text-[21px] font-extrabold text-[#2563eb] tracking-[-0.02em] tabular-nums whitespace-nowrap leading-tight">
                {formatVND(revenueSummary.totalValue)}
              </div>
            </button>
          </div>

          {/* Staff Breakdown: Swipeable horizontal snap carousel on mobile, 5-col grid on xl desktop */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between mb-1 sm:mb-1.5">
              <span className="text-[10px] sm:text-[11px] md:text-[13px] xl:text-[14px] font-semibold uppercase tracking-[0.05em] text-[#64748b]">
                Theo nhân viên
              </span>
              <span className="xl:hidden text-[10px] sm:text-[11px] md:text-[13px] text-[#94a3b8]">Vuốt ngang</span>
            </div>
            <div className="flex xl:grid xl:grid-cols-5 gap-2 sm:gap-2.5 overflow-x-auto xl:overflow-visible snap-x snap-mandatory no-scrollbar -mx-0.5 px-0.5 pb-0.5">
              {isLoading && revenueSummary.staffBreakdown.length === 0
                ? Array.from({ length: 5 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="min-w-[148px] sm:min-w-[185px] xl:min-w-0 shrink-0 rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 py-2 sm:px-3.5 sm:py-2 animate-pulse"
                    >
                      <div className="h-3 bg-[#e2e8f0] rounded w-20 mb-2" />
                      <div className="h-4 bg-[#e2e8f0] rounded w-24" />
                    </div>
                  ))
                : revenueSummary.staffBreakdown.map((staff) => {
                    const isSelected = staffFilter === staff.name;
                    return (
                      <button
                        key={staff.name}
                        type="button"
                        onClick={() => toggleStaffCardFilter(staff.name)}
                        className={`min-w-[148px] sm:min-w-[205px] xl:min-w-0 snap-start shrink-0 text-left rounded-xl border px-2.5 py-2 sm:px-3 sm:py-2 transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-[#eff6ff] border-[#2563eb] ring-1 ring-[#2563eb]/20'
                            : 'bg-[#fafbfd] border-[#e2e8f0] hover:border-[#cbd5e1] hover:bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 sm:gap-1.5">
                          <span
                            className="text-[11.5px] sm:text-[12.5px] md:text-[13px] font-bold text-[#1e293b] truncate"
                            title={staff.name}
                          >
                            {staff.name}
                          </span>
                          <span className="inline-flex items-center rounded-full bg-white border border-[#e2e8f0] px-1.5 py-0.5 text-[10px] sm:text-[11px] font-semibold text-[#64748b] tabular-nums whitespace-nowrap shrink-0">
                            {staff.count} đơn
                          </span>
                        </div>
                        <div className="mt-1 text-[13.5px] sm:text-[15px] md:text-[17px] xl:text-[18.5px] font-extrabold text-[#2563eb] tracking-[-0.02em] tabular-nums leading-tight">
                          {formatVND(staff.value)}
                        </div>
                      </button>
                    );
                  })}
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: 5 KPI Filter Cards (2 compact rows 3+2 on mobile, 5-col on lg) */}
      <section className="grid grid-cols-6 lg:grid-cols-5 gap-1.5 sm:gap-2.5">
        <button
          type="button"
          onClick={() => toggleKpiFilter('due_unreturned')}
          className={`col-span-2 lg:col-span-1 text-left bg-white rounded-xl sm:rounded-2xl border px-2.5 py-2 sm:px-3.5 sm:py-2.5 transition-all cursor-pointer active:scale-[0.98] ${
            statusFilter === 'due_unreturned'
              ? 'border-[#e11d48] ring-2 ring-[#e11d48]/15'
              : 'border-[#fecdd3] hover:border-[#fda4af]'
          }`}
        >
          <div className="flex items-center gap-1 text-[10.5px] sm:text-[12px] md:text-[12.5px] font-semibold text-[#e11d48]">
            <AlertTriangle className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span className="truncate">Đến hạn</span>
          </div>
          <div className="mt-1 sm:mt-1.5 text-[18px] sm:text-[20px] md:text-[24px] xl:text-[26px] font-extrabold text-[#dc2626] leading-none tabular-nums">
            {kpis.dueUnreturned}
          </div>
        </button>

        <button
          type="button"
          onClick={() => toggleKpiFilter('unreturned')}
          className={`col-span-2 lg:col-span-1 text-left bg-white rounded-xl sm:rounded-2xl border px-2.5 py-2 sm:px-3.5 sm:py-2.5 transition-all cursor-pointer active:scale-[0.98] ${
            statusFilter === 'unreturned'
              ? 'border-[#2563eb] ring-2 ring-[#2563eb]/15'
              : 'border-[#e2e8f0] hover:border-[#cbd5e1]'
          }`}
        >
          <div className="text-[10.5px] sm:text-[12px] md:text-[12.5px] font-semibold text-[#475569] truncate">
            <span className="sm:hidden">Chưa trả</span>
            <span className="hidden sm:inline">Tổng đơn chưa trả</span>
          </div>
          <div className="mt-1 sm:mt-1.5 text-[18px] sm:text-[20px] md:text-[24px] xl:text-[26px] font-extrabold text-[#0f172a] leading-none tabular-nums">
            {kpis.totalUnreturned}
          </div>
        </button>

        <button
          type="button"
          onClick={() => toggleKpiFilter('no_goods')}
          className={`col-span-2 lg:col-span-1 text-left bg-white rounded-xl sm:rounded-2xl border px-2.5 py-2 sm:px-3.5 sm:py-2.5 transition-all cursor-pointer active:scale-[0.98] ${
            statusFilter === 'no_goods'
              ? 'border-[#d97706] ring-2 ring-[#d97706]/15'
              : 'border-[#fde68a] hover:border-[#fcd34d]'
          }`}
        >
          <div className="text-[10.5px] sm:text-[12px] md:text-[12.5px] font-semibold text-[#d97706] truncate">
            Chưa có hàng
          </div>
          <div className="mt-1 sm:mt-1.5 text-[18px] sm:text-[20px] md:text-[24px] xl:text-[26px] font-extrabold text-[#d97706] leading-none tabular-nums">
            {kpis.noGoods}
          </div>
        </button>

        <button
          type="button"
          onClick={() => toggleKpiFilter('has_goods_unreturned')}
          className={`col-span-3 lg:col-span-1 text-left bg-white rounded-xl sm:rounded-2xl border px-2.5 py-2 sm:px-3.5 sm:py-2.5 transition-all cursor-pointer active:scale-[0.98] ${
            statusFilter === 'has_goods_unreturned'
              ? 'border-[#059669] ring-2 ring-[#059669]/15'
              : 'border-[#a7f3d0] hover:border-[#6ee7b7]'
          }`}
        >
          <div className="text-[10.5px] sm:text-[12px] md:text-[12.5px] font-semibold text-[#059669] truncate">
            Có hàng chưa trả
          </div>
          <div className="mt-1 sm:mt-1.5 text-[18px] sm:text-[20px] md:text-[24px] xl:text-[26px] font-extrabold text-[#059669] leading-none tabular-nums">
            {kpis.hasGoodsUnreturned}
          </div>
        </button>

        <button
          type="button"
          onClick={() => toggleKpiFilter('due_no_goods')}
          className={`col-span-3 lg:col-span-1 text-left bg-white rounded-xl sm:rounded-2xl border px-2.5 py-2 sm:px-3.5 sm:py-2.5 transition-all cursor-pointer active:scale-[0.98] ${
            statusFilter === 'due_no_goods'
              ? 'border-[#ea580c] ring-2 ring-[#ea580c]/15'
              : 'border-[#fed7aa] hover:border-[#fdba74]'
          }`}
        >
          <div className="text-[10.5px] sm:text-[12px] md:text-[12.5px] font-semibold text-[#ea580c] truncate">
            Đến hạn chưa có hàng
          </div>
          <div className="mt-1 sm:mt-1.5 text-[18px] sm:text-[20px] md:text-[24px] xl:text-[26px] font-extrabold text-[#ea580c] leading-none tabular-nums">
            {kpis.dueNoGoods}
          </div>
        </button>
      </section>

      {/* Section 3: Bảng theo dõi chi tiết (tách riêng Đơn đang theo dõi & Đơn đã trả) */}
      <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        {/* Top Segmented Tabs: Đang theo dõi vs Đơn đã trả */}
        <div className="px-3 pt-2 sm:px-3.5 sm:pt-2.5 border-b border-[#e2e8f0] bg-[#f8fafc]/70 flex flex-wrap items-end justify-between gap-2">
          <div className="flex items-center gap-1.5 sm:gap-2" role="tablist" aria-label="Phân loại trạng thái trả hàng">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'active'}
              onClick={() => setActiveTab('active')}
              className={`relative inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-t-xl text-[13px] sm:text-[14px] md:text-[15.5px] xl:text-[16.5px] font-bold transition-all cursor-pointer border-b-2 ${
                activeTab === 'active'
                  ? 'bg-white text-[#2563eb] border-[#2563eb] shadow-[0_-1px_2px_rgba(15,23,42,0.04)]'
                  : 'text-[#64748b] border-transparent hover:text-[#0f172a] hover:bg-white/60'
              }`}
            >
              <span>Đang theo dõi</span>
              <span
                className={`inline-flex items-center justify-center min-w-[22px] h-[20px] px-1.5 rounded-full text-[11px] sm:text-[12.5px] font-extrabold tabular-nums ${
                  activeTab === 'active'
                    ? 'bg-[#2563eb] text-white'
                    : 'bg-[#e2e8f0] text-[#475569]'
                }`}
              >
                {activeFilteredOrders.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'returned'}
              onClick={() => setActiveTab('returned')}
              className={`relative inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-t-xl text-[13px] sm:text-[14px] md:text-[15.5px] xl:text-[16.5px] font-bold transition-all cursor-pointer border-b-2 ${
                activeTab === 'returned'
                  ? 'bg-white text-[#047857] border-[#059669] shadow-[0_-1px_2px_rgba(15,23,42,0.04)]'
                  : 'text-[#64748b] border-transparent hover:text-[#047857] hover:bg-white/60'
              }`}
            >
              <PackageCheck className="w-4 h-4 shrink-0" />
              <span>Đơn đã trả</span>
              <span
                className={`inline-flex items-center justify-center min-w-[22px] h-[20px] px-1.5 rounded-full text-[11px] sm:text-[12.5px] font-extrabold tabular-nums ${
                  activeTab === 'returned'
                    ? 'bg-[#059669] text-white'
                    : 'bg-[#d1fae5] text-[#047857]'
                }`}
              >
                {returnedFilteredOrders.length}
              </span>
            </button>
          </div>

          {activeTab === 'returned' && returnedFilteredOrders.length > 0 && (
            <div className="pb-1.5 text-[12px] sm:text-[13.5px] xl:text-[15px] font-semibold text-[#047857] tabular-nums">
              Tổng giá trị đã trả:{' '}
              <strong className="font-extrabold">{formatVND(returnedTotalValue)}</strong>
            </div>
          )}
        </div>

        {/* Toolbar: Edit/Save + Search & Filters */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 sm:gap-2.5 px-3 py-2 sm:px-3.5 sm:py-2.5">
          <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-[13.5px] sm:text-[15px] md:text-[17px] xl:text-[18.5px] font-bold text-[#0f172a] tracking-[-0.01em]">
                {activeTab === 'returned'
                  ? `Danh sách đơn đã trả tháng ${currentMonthLabel}`
                  : 'Bảng theo dõi đơn chưa trả'}
              </h2>
              <span className="inline-flex items-center justify-center min-w-[22px] h-[20px] sm:h-[22px] px-1.5 sm:px-2 rounded-full bg-[#f1f5f9] text-[#475569] text-[11.5px] sm:text-[12.5px] md:text-[14px] font-semibold tabular-nums">
                {displayedOrders.length}
              </span>
            </div>

            {/* Edit / Save Lock Controls */}
            {(canEditOrder || canUpdateOrderStatus) && (
              <div className="flex items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  disabled={isEditMode || isSavingTracking}
                  onClick={onStartEditTracking}
                  className={`min-h-[34px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl px-3 sm:px-3.5 py-1.5 text-[12px] sm:text-[12.5px] md:text-[13.5px] font-bold shadow-xs transition-all whitespace-nowrap shrink-0 ${
                    isEditMode
                      ? 'border border-[#cbd5e1] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                      : 'bg-[#d97706] hover:bg-[#b45309] active:scale-[0.98] text-white cursor-pointer'
                  }`}
                >
                  <Pencil className="w-3.5 h-3.5 shrink-0" />
                  <span>Sửa</span>
                </button>

                <button
                  type="button"
                  disabled={!isEditMode || isSavingTracking}
                  onClick={onSaveTracking}
                  className={`min-h-[34px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl px-3 sm:px-3.5 py-1.5 text-[12px] sm:text-[12.5px] md:text-[13.5px] font-bold shadow-xs transition-all whitespace-nowrap shrink-0 ${
                    !isEditMode
                      ? 'bg-[#15803d]/50 text-white/90 opacity-55 cursor-not-allowed'
                      : 'bg-[#15803d] hover:bg-[#166534] active:scale-[0.98] text-white disabled:opacity-60 cursor-pointer'
                  }`}
                >
                  {isSavingTracking ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <Save className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{isSavingTracking ? 'Đang lưu...' : 'Lưu'}</span>
                </button>

                <button
                  type="button"
                  disabled={!isEditMode || isSavingTracking}
                  onClick={onCancelEditTracking}
                  title="Hủy các thay đổi chưa lưu và khóa lại bảng theo dõi"
                  className={`min-h-[34px] sm:min-h-[36px] inline-flex items-center gap-1.5 rounded-xl px-3 sm:px-3.5 py-1.5 text-[12px] sm:text-[12.5px] md:text-[13.5px] font-bold shadow-xs transition-all whitespace-nowrap shrink-0 ${
                    !isEditMode
                      ? 'border border-[#e2e8f0] bg-[#f1f5f9] text-[#94a3b8] opacity-60 cursor-not-allowed'
                      : 'border border-[#cbd5e1] bg-white hover:bg-[#fef2f2] hover:border-[#fca5a5] hover:text-[#dc2626] active:scale-[0.98] text-[#475569] disabled:opacity-60 cursor-pointer'
                  }`}
                >
                  <X className="w-3.5 h-3.5 shrink-0" />
                  <span>Hủy</span>
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2.5">
            <div className="relative col-span-2 sm:col-span-1">
              <Search className="w-3.5 h-3.5 text-[#94a3b8] absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm tên, mã đơn, mã hàng..."
                className="h-[36px] sm:h-[34px] w-full sm:w-52 rounded-[9px] border border-[#e2e8f0] bg-[#f8fafc] pl-8 pr-2.5 text-[13px] md:text-[14.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:bg-white focus:border-[#2563eb] focus:outline-none transition-colors"
              />
            </div>

            <select
              value={staffFilter}
              onChange={(e) => setStaffFilter(e.target.value)}
              className={`h-[36px] sm:h-[34px] rounded-[9px] border border-[#e2e8f0] bg-[#f8fafc] px-2.5 sm:px-3 text-[12.5px] sm:text-[14px] md:text-[14.5px] font-medium text-[#334155] focus:bg-white focus:border-[#2563eb] focus:outline-none cursor-pointer ${
                activeTab === 'returned' ? 'col-span-2 sm:col-span-1' : ''
              }`}
            >
              <option value="all">Tất cả NV</option>
              {staffList.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            {activeTab === 'active' && (
              <select
                value={statusFilter === 'returned' ? 'all' : statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as TrackingStatusFilter)}
                className="h-[36px] sm:h-[34px] rounded-[9px] border border-[#e2e8f0] bg-[#f8fafc] px-2.5 sm:px-3 text-[12.5px] sm:text-[14px] md:text-[14.5px] font-medium text-[#334155] focus:bg-white focus:border-[#2563eb] focus:outline-none cursor-pointer"
              >
                <option value="all">Tất cả chưa trả</option>
                <option value="due_unreturned">Đến hạn chưa trả</option>
                <option value="no_goods">Chưa có hàng</option>
                <option value="has_goods_unreturned">Có hàng chưa trả</option>
                <option value="due_no_goods">Đến hạn chưa có hàng</option>
              </select>
            )}
          </div>
        </div>

        {/* Subtle Edit Mode Status Strip (always visible on desktop; on mobile only when editing to save vertical space) */}
        <div
          className={`px-3 sm:px-5 py-2 border-t text-[11.5px] sm:text-[12.5px] font-medium items-center gap-2 ${
            isEditMode
              ? 'flex bg-[#fffbeb] border-[#fde68a] text-[#92400e]'
              : 'hidden lg:flex bg-[#f8fafc] border-[#eef2f6] text-[#64748b]'
          }`}
        >
          {isEditMode ? (
            <>
              <Pencil className="w-3.5 h-3.5 text-[#d97706] shrink-0" />
              <span>
                {activeTab === 'returned' ? (
                  <>
                    Đang mở chỉnh sửa — Bấm <strong className="text-[#0f172a]">Hoàn tác</strong> nếu muốn đưa đơn về lại mục Đang theo dõi, rồi bấm{' '}
                    <strong className="text-[#15803d]">Lưu</strong> (hoặc bấm <strong className="text-[#dc2626]">Hủy</strong> để hoàn tác).
                  </>
                ) : canEditAllOrders || !currentUserName.trim() ? (
                  <>
                    Đang mở chỉnh sửa — Bấm <strong className="text-[#047857]">Đã có</strong> khi hàng về, bấm{' '}
                    <strong className="text-[#2563eb]">Trả đủ</strong> khi giao xong cho khách (đơn tự chuyển sang mục Đơn đã trả), rồi bấm{' '}
                    <strong className="text-[#15803d]">Lưu</strong> (hoặc bấm <strong className="text-[#dc2626]">Hủy</strong> để hoàn tác).
                  </>
                ) : (
                  <>
                    Đang mở chỉnh sửa — Cập nhật đơn của{' '}
                    <strong className="text-[#0f172a]">{currentUserName.trim()}</strong> rồi bấm{' '}
                    <strong className="text-[#15803d]">Lưu</strong> để chốt (hoặc bấm <strong className="text-[#dc2626]">Hủy</strong> để hoàn tác).
                  </>
                )}
              </span>
            </>
          ) : (
            <>
              <Lock className="w-3.5 h-3.5 text-[#64748b] shrink-0" />
              <span>
                Bảng đang khóa — Bấm nút <strong className="text-[#b45309]">Sửa</strong> ở trên để cập nhật trạng thái hàng về / trả hàng{' '}
                {canEditAllOrders || !currentUserName.trim()
                  ? 'cho các đơn bên dưới.'
                  : `cho các đơn của ${currentUserName.trim()}.`}
              </span>
            </>
          )}
        </div>

        {/* Mobile Compact 2-Line Tap List (< lg) -> Tap any order to open full detail & action popup */}
        <div className="lg:hidden border-t border-[#eef2f6]">
          {isLoading ? (
            <div className="divide-y divide-[#eef2f6]">
              {Array.from({ length: 5 }).map((_, idx) => (
                <div key={idx} className="px-3 py-2.5 animate-pulse space-y-1.5">
                  <div className="flex justify-between gap-2">
                    <div className="h-3.5 bg-[#f1f5f9] rounded w-36" />
                    <div className="h-3.5 bg-[#f1f5f9] rounded w-20" />
                  </div>
                  <div className="h-3 bg-[#f1f5f9] rounded w-2/3" />
                </div>
              ))}
            </div>
          ) : displayedOrders.length === 0 ? (
            <div className="py-10 px-4 text-center text-[13px] md:text-[15.5px] text-[#94a3b8]">
              {activeTab === 'returned'
                ? 'Chưa có đơn hàng nào trong mục Đơn đã trả'
                : 'Không có đơn chưa trả nào khớp với bộ lọc hiện tại'}
            </div>
          ) : (
            <div className="divide-y divide-[#eef2f6]">
              {displayedOrders.map((order) => {
                const isDueUnreturned = Boolean(
                  !order.traHang && order.ngayHen && order.ngayHen <= today
                );
                const preReturnedCode = extractPreReturnedCode(order.ghiChu);
                const canModifyThisOrder =
                  canEditAllOrders ||
                  matchesStaffDisplayName(currentUserName, order.nhanVien);
                const rowCanUpdateStatus = effectiveCanUpdateStatus && canModifyThisOrder;

                const rowTint = isDueUnreturned
                  ? 'bg-[#fef2f2]/75 border-l-[3px] border-l-[#e11d48]'
                  : order.traHang
                  ? 'bg-white border-l-[3px] border-l-[#10b981]'
                  : 'bg-white';

                const isNotifFocused = highlightedOrderId === order.id;

                return (
                  <div
                    key={order.id}
                    data-notif-focus-id={`order:${order.id}`}
                    className={`${isNotifFocused ? FOCUS_ROW_HIGHLIGHT_CLASS : rowTint} transition-colors`}
                  >
                    <button
                      type="button"
                      onClick={() => setMobileDetailOrderId(order.id)}
                      className="w-full text-left px-3 py-2 flex items-center gap-2 active:bg-[#f1f5f9] cursor-pointer"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        {/* Line 1: Full Customer Name + Compact Status Badge (left) & Amount (right) */}
                        <div className="flex items-baseline justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1 min-w-0">
                            <span className="text-[12.5px] font-bold text-[#0f172a] leading-snug break-words">
                              {order.khachHang}
                            </span>
                            {order.traHang ? (
                              <span className="rounded bg-[#dcfce7] px-1.5 py-[1px] text-[9.5px] font-bold text-[#15803d] leading-tight shrink-0">
                                Đã trả
                              </span>
                            ) : order.daCoHang ? (
                              <span className="rounded bg-[#d1fae5] px-1.5 py-[1px] text-[9.5px] font-bold text-[#047857] leading-tight shrink-0">
                                Đã có
                              </span>
                            ) : (
                              <span className="rounded bg-[#fef3c7] px-1.5 py-[1px] text-[9.5px] font-bold text-[#92400e] leading-tight shrink-0">
                                Chờ hàng
                              </span>
                            )}
                            {preReturnedCode && (
                              <span className="rounded bg-[#fff7ed] border border-[#fed7aa] px-1 py-[1px] text-[9px] font-bold text-[#c2410c] leading-tight shrink-0">
                                Trả trước
                              </span>
                            )}
                          </div>
                          <span className="text-[12px] font-extrabold text-[#0f172a] leading-tight tabular-nums whitespace-nowrap shrink-0">
                            {formatVND(order.tongTien)}
                          </span>
                        </div>

                        {/* Line 2: Full Staff Name (left) & Order Code (right) */}
                        <div className="flex items-center justify-between gap-2 text-[11px] leading-snug">
                          <span className="font-medium text-[#475569] truncate">
                            {order.nhanVien || '—'}
                          </span>
                          <span className="font-mono-code text-[10.5px] font-semibold text-[#1e3a8a] whitespace-nowrap shrink-0">
                            {order.maDon || '—'}
                          </span>
                        </div>
                      </div>

                      <ChevronRight className="w-4 h-4 text-[#94a3b8] shrink-0" />
                    </button>

                    {/* Slim 1-Row Quick Status Strip shown ONLY while Edit Mode is unlocked */}
                    {rowCanUpdateStatus && (
                      <div className="px-3 pb-2 flex items-center gap-1.5">
                        {order.traHang ? (
                          <button
                            type="button"
                            onClick={() => onToggleReturned(order)}
                            className="h-7 flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-[#cbd5e1] bg-white px-2 text-[11px] font-bold text-[#475569] active:scale-[0.98] cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3 shrink-0" />
                            <span>Hoàn tác về Đang theo dõi</span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => onToggleHasGoods(order)}
                              className={`h-7 flex-1 inline-flex items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-bold active:scale-[0.98] cursor-pointer ${
                                order.daCoHang
                                  ? 'bg-[#10b981] text-white'
                                  : 'bg-[#fef3c7] border border-[#fcd34d] text-[#92400e]'
                              }`}
                            >
                              {order.daCoHang ? (
                                <>
                                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                                  <span>Đã có</span>
                                </>
                              ) : (
                                <>
                                  <Clock className="w-3 h-3 shrink-0" />
                                  <span>Chờ hàng</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => onToggleReturned(order)}
                              className={`h-7 flex-1 inline-flex items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-bold active:scale-[0.98] cursor-pointer ${
                                order.daCoHang
                                  ? 'bg-[#2563eb] text-white'
                                  : 'border border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8]'
                              }`}
                            >
                              <PackageCheck className="w-3 h-3 shrink-0" />
                              <span>Trả đủ</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onPartialReturn(order)}
                              className="h-7 flex-1 inline-flex items-center justify-center rounded-lg border border-[#fdba74] bg-[#fff7ed] px-2 text-[11px] font-bold text-[#c2410c] active:scale-[0.98] cursor-pointer"
                            >
                              Trả 1 phần
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Desktop Table View (>= lg, fits 100% horizontally without scrolling) */}
        <div className="hidden lg:block overflow-hidden">
          <table className="w-full table-fixed text-left border-collapse">
            <colgroup>
              {activeTab === 'active' ? (
                <>
                  <col className="w-[6.6%]" />
                  <col className="w-[9.8%]" />
                  <col className="w-[7.8%]" />
                  <col className="w-[5.3%]" />
                  <col className="w-[8.6%]" />
                  <col className="w-[2.6%]" />
                  <col className="w-[7.4%]" />
                  <col className="w-[6.8%]" />
                  <col className="w-[6.4%]" />
                  <col className="w-[7.9%]" />
                  <col className="w-[6.3%]" />
                  <col className="w-[14.5%]" />
                  <col className="w-[5.2%]" />
                  <col className="w-[4.8%]" />
                </>
              ) : (
                <>
                  <col className="w-[7.3%]" />
                  <col className="w-[11.0%]" />
                  <col className="w-[9.2%]" />
                  <col className="w-[6.0%]" />
                  <col className="w-[10.5%]" />
                  <col className="w-[3.0%]" />
                  <col className="w-[8.3%]" />
                  <col className="w-[8.2%]" />
                  <col className="w-[7.0%]" />
                  <col className="w-[11.5%]" />
                  <col className="w-[8.0%]" />
                  <col className="w-[10.0%]" />
                </>
              )}
            </colgroup>
            <thead>
              <tr className="bg-[#f8fafc] border-y border-[#e2e8f0]/90 text-[10.5px] xl:text-[11.5px] font-semibold uppercase tracking-[0.02em] text-[#64748b]">
                <th className="py-2 pl-2.5 xl:pl-3 pr-1 whitespace-nowrap">Ngày lập</th>
                <th className="py-2 px-1 xl:px-1.5 whitespace-nowrap">Mã đơn</th>
                <th className="py-2 px-1 xl:px-1.5 whitespace-nowrap">Khách hàng</th>
                <th className="py-2 px-1 xl:px-1.5 whitespace-nowrap">Loại</th>
                <th className="py-2 px-1 xl:px-1.5 whitespace-nowrap">Mã hàng</th>
                <th className="py-2 px-0.5 text-center whitespace-nowrap">SL</th>
                <th className="py-2 px-1 xl:px-1.5 text-right whitespace-nowrap">Tổng tiền</th>
                <th className="py-2 px-1 xl:px-1.5 whitespace-nowrap">Nhân viên</th>
                {activeTab === 'active' ? (
                  <>
                    <th className="py-2 px-1 xl:px-1.5 whitespace-nowrap">Ngày hẹn</th>
                    <th className="py-2 px-1 text-center whitespace-nowrap">Hàng về</th>
                    <th className="py-2 px-1 xl:px-1.5 whitespace-nowrap">Ngày nhận</th>
                    <th className="py-2 px-1 text-center whitespace-nowrap">Trả hàng</th>
                  </>
                ) : (
                  <>
                    <th className="py-2 px-1 xl:px-1.5 whitespace-nowrap">Ngày nhận</th>
                    <th className="py-2 px-1 xl:px-1.5 whitespace-nowrap">Trạng thái trả</th>
                  </>
                )}
                <th className="py-2 px-1 xl:px-1.5 whitespace-nowrap">Ghi chú</th>
                <th className="py-2 pl-1 pr-2.5 xl:pr-3 text-right whitespace-nowrap">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef2f6] text-[11.5px] xl:text-[13px]">
              {isLoading ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td colSpan={activeTab === 'active' ? 14 : 12} className="py-4 px-4">
                      <div className="h-5 bg-[#f1f5f9] rounded w-full" />
                    </td>
                  </tr>
                ))
              ) : displayedOrders.length === 0 ? (
                <tr>
                  <td
                    colSpan={activeTab === 'active' ? 14 : 12}
                    className="py-14 px-6 text-center text-[13.5px] md:text-[15.5px] text-[#94a3b8]"
                  >
                    {activeTab === 'returned'
                      ? 'Chưa có đơn hàng nào trong mục Đơn đã trả'
                      : 'Không có đơn chưa trả nào khớp với bộ lọc hiện tại'}
                  </td>
                </tr>
              ) : (
                displayedOrders.map((order) => {
                  const isDueUnreturned = Boolean(
                    !order.traHang && order.ngayHen && order.ngayHen <= today
                  );
                  const preReturnedCode = extractPreReturnedCode(order.ghiChu);
                  const productCodes = formatProductCodes(order.maHang);
                  const enteredInfo = getOrderEnteredAtInfo(order, enteredAtMap);
                  const elapsedLabel = enteredInfo
                    ? formatRelativeTimeVN(enteredInfo.timestampMs, nowMs)
                    : '';
                  const isJustEntered = Boolean(
                    enteredInfo?.isExact && nowMs - enteredInfo.timestampMs < 3600 * 1000
                  );
                  const elapsedTooltip = enteredInfo
                    ? enteredInfo.isExact
                      ? `Nhập dữ liệu lúc: ${formatExactDateTimeVN(enteredInfo.timestampMs)}`
                      : `Ngày lập đơn: ${formatDateVN(order.ngayLap)}`
                    : '';

                  const canModifyThisOrder =
                    canEditAllOrders ||
                    matchesStaffDisplayName(currentUserName, order.nhanVien);
                  const isOtherStaffRow = !canModifyThisOrder;
                  const rowCanEdit = effectiveCanEdit && canModifyThisOrder;
                  const rowCanUpdateStatus = effectiveCanUpdateStatus && canModifyThisOrder;
                  const rowCanDelete = effectiveCanDelete && canModifyThisOrder;
                  const rowLockedTooltip = isOtherStaffRow
                    ? otherStaffLockedTooltip
                    : !isEditMode
                    ? lockedTooltip
                    : '';

                  const rowBgClass = isDueUnreturned
                    ? 'bg-[#fef2f2] hover:bg-[#fee2e2]/70'
                    : order.traHang
                    ? 'bg-white hover:bg-[#f0fdf4]/60'
                    : 'bg-white hover:bg-[#f8fafc]';

                  const isNotifFocused = highlightedOrderId === order.id;

                  return (
                    <tr
                      key={order.id}
                      data-notif-focus-id={`order:${order.id}`}
                      className={`${isNotifFocused ? FOCUS_ROW_HIGHLIGHT_CLASS : rowBgClass} transition-colors`}
                    >
                      <td className="py-2.5 pl-2.5 xl:pl-3.5 pr-1 text-[#475569] tabular-nums whitespace-nowrap">
                        <div>{formatDateVN(order.ngayLap)}</div>
                        {elapsedLabel && (
                          <div
                            title={elapsedTooltip}
                            className={`mt-0.5 inline-flex items-center gap-0.5 text-[9.5px] xl:text-[10px] font-medium leading-none tabular-nums max-w-full truncate ${
                              isJustEntered ? 'text-[#2563eb]' : 'text-[#94a3b8]'
                            }`}
                          >
                            <Clock className="w-2.5 h-2.5 shrink-0" />
                            <span className="truncate">{elapsedLabel}</span>
                          </div>
                        )}
                      </td>
                      <td
                        className="py-2.5 px-1 xl:px-1.5 align-middle"
                        title={order.maDon || ''}
                      >
                        <div className="font-mono-code text-[11px] xl:text-[12.5px] font-bold text-[#0f172a] truncate">
                          {order.maDon || '—'}
                        </div>
                      </td>
                      <td
                        className="py-2.5 px-1 xl:px-1.5 font-semibold text-[#0f172a] leading-tight break-words"
                        title={order.khachHang}
                      >
                        {order.khachHang}
                      </td>
                      <td className="py-2.5 px-1 xl:px-1.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center rounded-full px-1.5 xl:px-2 py-0.5 text-[10px] xl:text-[11px] font-semibold ${
                            order.loaiDon === 'Lấy quầy'
                              ? 'bg-[#f3e8ff] text-[#7e22ce]'
                              : 'bg-[#eff6ff] text-[#2563eb]'
                          }`}
                        >
                          {order.loaiDon}
                        </span>
                      </td>
                      <td
                        className="py-2.5 px-1 xl:px-1.5 text-[#334155] whitespace-normal break-words leading-snug"
                        title={productCodes}
                      >
                        <div className="flex flex-col gap-0.5">
                          {productCodes.split(/,\s*/).map((code, idx) => (
                            <span key={`${order.id}-code-${idx}`} className="break-words">
                              {code}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 px-0.5 text-center font-medium text-[#334155] tabular-nums">
                        {order.soLuong}
                      </td>
                      <td className="py-2.5 px-1 xl:px-1.5 text-right font-bold text-[#0f172a] tabular-nums whitespace-nowrap">
                        {formatVND(order.tongTien)}
                      </td>
                      <td
                        className="py-2.5 px-1 xl:px-1.5 text-[#334155] leading-tight break-words"
                        title={order.nhanVien || ''}
                      >
                        {order.nhanVien || '—'}
                      </td>

                      {activeTab === 'active' ? (
                        <>
                          <td className="py-2.5 px-1 xl:px-1.5 tabular-nums whitespace-nowrap">
                            <span
                              className={
                                isDueUnreturned
                                  ? 'font-bold text-[#dc2626]'
                                  : 'font-medium text-[#475569]'
                              }
                            >
                              {formatDateVN(order.ngayHen)}
                            </span>
                          </td>

                          {/* Hàng về: Nút cố định kích thước + dòng phụ Bấm để nhận */}
                          <td className="py-2.5 px-1 text-center align-middle">
                            <button
                              type="button"
                              disabled={!rowCanUpdateStatus}
                              onClick={() => rowCanUpdateStatus && onToggleHasGoods(order)}
                              title={
                                rowCanUpdateStatus
                                  ? order.daCoHang
                                    ? 'Bấm để chuyển về Chờ hàng'
                                    : 'Bấm xác nhận hàng đã về cửa hàng'
                                  : rowLockedTooltip
                              }
                              className={`w-full max-w-[100px] h-[38px] xl:h-[42px] inline-flex flex-col items-center justify-center gap-0.5 rounded-[9px] px-1 text-center transition-all ${
                                rowCanUpdateStatus
                                  ? 'cursor-pointer'
                                  : isOtherStaffRow
                                  ? 'cursor-not-allowed opacity-25 grayscale select-none'
                                  : 'cursor-not-allowed opacity-70'
                              } ${
                                order.daCoHang
                                  ? rowCanUpdateStatus
                                    ? 'bg-[#10b981] text-white hover:bg-[#059669] shadow-[0_1px_2px_rgba(16,185,129,0.2)]'
                                    : 'bg-[#10b981] text-white shadow-[0_1px_2px_rgba(16,185,129,0.2)]'
                                  : rowCanUpdateStatus
                                  ? 'bg-[#fef3c7] border border-[#fcd34d] text-[#92400e] hover:bg-[#fde68a]'
                                  : 'bg-[#fef3c7] border border-[#fcd34d] text-[#92400e]'
                              }`}
                            >
                              {order.daCoHang ? (
                                <>
                                  <span className="inline-flex items-center gap-0.5 xl:gap-1 text-[10.5px] xl:text-[12px] font-bold leading-none whitespace-nowrap">
                                    <CheckCircle2 className="w-3 h-3 xl:w-3.5 xl:h-3.5 shrink-0" />
                                    <span>Đã có</span>
                                  </span>
                                  <span className="text-[9px] xl:text-[10px] font-medium leading-none opacity-90 whitespace-nowrap">
                                    Đã nhận hàng
                                  </span>
                                </>
                              ) : (
                                <>
                                  <span className="inline-flex items-center gap-0.5 xl:gap-1 text-[10.5px] xl:text-[12px] font-bold leading-none whitespace-nowrap">
                                    <Clock className="w-3 h-3 xl:w-3.5 xl:h-3.5 shrink-0" />
                                    <span>Chờ hàng</span>
                                  </span>
                                  <span className="text-[9px] xl:text-[10px] font-medium leading-none opacity-85 whitespace-nowrap">
                                    Bấm để nhận
                                  </span>
                                </>
                              )}
                            </button>
                          </td>

                          {/* Cột Ngày nhận riêng biệt */}
                          <td className="py-2.5 px-1 xl:px-1.5 text-[#334155] font-medium tabular-nums align-middle whitespace-nowrap">
                            {order.ngayNhanHang ? formatDateVN(order.ngayNhanHang) : '—'}
                          </td>

                          {/* Trả hàng khách: 2 nút cố định cùng kích thước, thẳng hàng tuyệt đối */}
                          <td className="py-2.5 px-1 text-center align-middle">
                            <div
                              className={
                                canUpdateOrderStatus
                                  ? 'grid grid-cols-2 gap-1 max-w-[196px] mx-auto'
                                  : 'grid grid-cols-1 max-w-[96px] mx-auto'
                              }
                            >
                              <button
                                type="button"
                                disabled={!rowCanUpdateStatus}
                                onClick={() => rowCanUpdateStatus && onToggleReturned(order)}
                                title={
                                  rowCanUpdateStatus
                                    ? 'Xác nhận trả đủ hàng cho khách (chuyển sang mục Đơn đã trả)'
                                    : rowLockedTooltip
                                }
                                className={`w-full h-[38px] xl:h-[42px] inline-flex flex-col items-center justify-center gap-0.5 rounded-[9px] px-1 text-center transition-all ${
                                  rowCanUpdateStatus
                                    ? 'cursor-pointer'
                                    : isOtherStaffRow
                                    ? 'cursor-not-allowed opacity-25 grayscale select-none'
                                    : 'cursor-not-allowed opacity-70'
                                } ${
                                  order.daCoHang
                                    ? rowCanUpdateStatus
                                      ? 'bg-[#2563eb] hover:bg-[#1d4ed8] text-white shadow-xs'
                                      : 'bg-[#2563eb] text-white shadow-xs'
                                    : rowCanUpdateStatus
                                    ? 'border border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8] hover:bg-[#dbeafe]'
                                    : 'border border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8]'
                                }`}
                              >
                                <span className="inline-flex items-center gap-0.5 xl:gap-1 text-[10.5px] xl:text-[12px] font-bold leading-none whitespace-nowrap">
                                  <PackageCheck className="w-3 h-3 xl:w-3.5 xl:h-3.5 shrink-0" />
                                  <span>Trả đủ</span>
                                </span>
                                <span className="text-[9px] xl:text-[10px] font-medium leading-none opacity-85 whitespace-nowrap">
                                  Bấm để trả
                                </span>
                              </button>

                              {canUpdateOrderStatus && (
                                <button
                                  type="button"
                                  disabled={!rowCanUpdateStatus}
                                  onClick={() => rowCanUpdateStatus && onPartialReturn(order)}
                                  title={
                                    rowCanUpdateStatus
                                      ? 'Trả trước một phần sản phẩm trong đơn'
                                      : rowLockedTooltip
                                  }
                                  className={`w-full h-[38px] xl:h-[42px] inline-flex flex-col items-center justify-center gap-0.5 rounded-[9px] border border-[#fdba74] bg-[#fff7ed] px-1 text-center text-[#c2410c] transition-colors ${
                                    rowCanUpdateStatus
                                      ? 'hover:bg-[#ffedd5] cursor-pointer'
                                      : isOtherStaffRow
                                      ? 'opacity-20 grayscale cursor-not-allowed select-none'
                                      : 'opacity-45 cursor-not-allowed'
                                  }`}
                                >
                                  <span className="text-[10.5px] xl:text-[12px] font-bold leading-none whitespace-nowrap">
                                    Trả 1 phần
                                  </span>
                                  <span className="text-[9px] xl:text-[10px] font-medium leading-none opacity-85 whitespace-nowrap">
                                    Bấm để trả
                                  </span>
                                </button>
                              )}
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="py-2.5 px-1 xl:px-1.5 text-[#475569] tabular-nums align-middle whitespace-nowrap">
                            {formatDateVN(order.ngayNhanHang)}
                          </td>
                          <td className="py-2.5 px-1 xl:px-1.5 align-middle whitespace-nowrap">
                            <span className="inline-flex items-center gap-1 rounded-lg bg-[#ecfdf5] border border-[#a7f3d0] px-2 py-0.5 text-[10.5px] xl:text-[12px] font-bold text-[#047857] tabular-nums max-w-full truncate">
                              <PackageCheck className="w-3 h-3 xl:w-3.5 xl:h-3.5 shrink-0" />
                              <span className="truncate">
                                Đã trả
                                {order.ngayTra ? ` · ${formatDateVN(order.ngayTra)}` : ''}
                              </span>
                            </span>
                          </td>
                        </>
                      )}

                      <td
                        className="py-2.5 px-1 xl:px-1.5 text-[#475569] align-middle"
                        title={order.ghiChu || ''}
                      >
                        <div className="flex flex-col gap-0.5 min-w-0">
                          {preReturnedCode && (
                            <span
                              className="inline-flex items-center self-start rounded-md bg-[#fff7ed] border border-[#fed7aa] px-1 py-0.5 text-[9.5px] xl:text-[10px] font-semibold text-[#c2410c] max-w-full truncate"
                              title={`Đã trả trước: ${preReturnedCode}`}
                            >
                              Trả trước: {preReturnedCode}
                            </span>
                          )}
                          <span className="truncate">{order.ghiChu || (!preReturnedCode ? '—' : '')}</span>
                        </div>
                      </td>

                      <td className="py-2.5 pl-1 pr-2.5 xl:pr-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-0.5 xl:gap-1">
                          {activeTab === 'returned' && canUpdateOrderStatus && (
                            <button
                              type="button"
                              disabled={!rowCanUpdateStatus}
                              onClick={() => rowCanUpdateStatus && onToggleReturned(order)}
                              title={
                                rowCanUpdateStatus
                                  ? 'Hoàn tác — đưa đơn về lại mục Đang theo dõi'
                                  : rowLockedTooltip
                              }
                              className={`inline-flex items-center gap-1 rounded-lg border border-[#cbd5e1] bg-white px-2 py-1 text-[10.5px] xl:text-[11.5px] font-bold text-[#475569] transition-colors mr-0.5 ${
                                rowCanUpdateStatus
                                  ? 'hover:bg-[#f1f5f9] hover:text-[#0f172a] cursor-pointer'
                                  : isOtherStaffRow
                                  ? 'opacity-25 grayscale cursor-not-allowed select-none'
                                  : 'opacity-50 cursor-not-allowed'
                              }`}
                            >
                              <RotateCcw className="w-3 h-3 shrink-0" />
                              <span>Hoàn tác</span>
                            </button>
                          )}
                          {canEditOrder && (
                            <button
                              type="button"
                              disabled={!rowCanEdit}
                              onClick={() => rowCanEdit && onEditOrder(order)}
                              title={rowCanEdit ? 'Chỉnh sửa đơn hàng' : rowLockedTooltip}
                              className={`p-1 xl:p-1.5 rounded-lg transition-colors ${
                                rowCanEdit
                                  ? 'text-[#64748b] hover:text-[#2563eb] hover:bg-[#eff6ff] cursor-pointer'
                                  : isOtherStaffRow
                                  ? 'text-[#cbd5e1] opacity-30 cursor-not-allowed'
                                  : 'text-[#cbd5e1] cursor-not-allowed'
                              }`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={!rowCanDelete}
                            onClick={() => rowCanDelete && onDeleteOrder(order)}
                            title={rowCanDelete ? 'Xóa đơn hàng' : rowLockedTooltip}
                            className={`p-1 xl:p-1.5 rounded-lg transition-colors ${
                              rowCanDelete
                                ? 'text-[#64748b] hover:text-[#dc2626] hover:bg-[#fef2f2] cursor-pointer'
                                : isOtherStaffRow
                                ? 'text-[#cbd5e1] opacity-30 cursor-not-allowed'
                                : 'text-[#cbd5e1] cursor-not-allowed'
                            }`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Sticky Mobile Save/Cancel Bar when Edit Mode is unlocked */}
      {isEditMode && (
        <div className="lg:hidden sticky bottom-2 z-30 flex items-center justify-between gap-2 rounded-xl border border-[#fde68a] bg-[#fffbeb]/95 backdrop-blur-xs px-3 py-2 shadow-[0_6px_20px_rgba(15,23,42,0.14)]">
          <div className="flex items-center gap-1.5 min-w-0">
            <Pencil className="w-3.5 h-3.5 text-[#d97706] shrink-0" />
            <span className="text-[11.5px] font-bold text-[#92400e] truncate">
              Đang mở chỉnh sửa
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isSavingTracking}
              onClick={onCancelEditTracking}
              className="h-8 rounded-lg border border-[#cbd5e1] bg-white px-3 text-[12px] font-bold text-[#475569] active:scale-[0.98] cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={isSavingTracking}
              onClick={onSaveTracking}
              className="h-8 inline-flex items-center gap-1 rounded-lg bg-[#15803d] px-3.5 text-[12px] font-bold text-white shadow-xs active:scale-[0.98] disabled:opacity-60 cursor-pointer"
            >
              {isSavingTracking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Save className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{isSavingTracking ? 'Đang lưu...' : 'Lưu'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Mobile Full Order Detail & Quick Action Popup */}
      {mobileDetailOrder &&
        (() => {
          const order = mobileDetailOrder;
          const isDueUnreturned = Boolean(
            !order.traHang && order.ngayHen && order.ngayHen <= today
          );
          const preReturnedCode = extractPreReturnedCode(order.ghiChu);
          const productCodes = formatProductCodes(order.maHang);
          const enteredInfo = getOrderEnteredAtInfo(order, enteredAtMap);
          const elapsedLabel = enteredInfo
            ? formatRelativeTimeVN(enteredInfo.timestampMs, nowMs)
            : '';
          const canModifyThisOrder =
            canEditAllOrders ||
            matchesStaffDisplayName(currentUserName, order.nhanVien);
          const rowCanEdit = effectiveCanEdit && canModifyThisOrder;
          const rowCanUpdateStatus = effectiveCanUpdateStatus && canModifyThisOrder;
          const rowCanDelete = effectiveCanDelete && canModifyThisOrder;

          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Chi tiết đơn hàng ${order.maDon || order.khachHang}`}
              onClick={() => setMobileDetailOrderId(null)}
              className="fixed inset-0 z-50 bg-[#0f172a]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full sm:max-w-md max-h-[88dvh] bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl border border-[#e2e8f0] flex flex-col overflow-hidden"
              >
                {/* Header */}
                <div className="px-4 py-3 border-b border-[#e2e8f0] bg-[#f8fafc] flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-[14.5px] font-extrabold text-[#0f172a] leading-snug break-words">
                        {order.khachHang}
                      </h3>
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                          order.loaiDon === 'Lấy quầy'
                            ? 'bg-[#f3e8ff] text-[#7e22ce]'
                            : 'bg-[#eff6ff] text-[#2563eb]'
                        }`}
                      >
                        {order.loaiDon}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11.5px] font-mono-code font-bold text-[#1e3a8a]">
                      {order.maDon || 'Chưa có mã đơn'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMobileDetailOrderId(null)}
                    aria-label="Đóng chi tiết đơn hàng"
                    className="w-8 h-8 rounded-lg border border-[#e2e8f0] bg-white text-[#475569] flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Body */}
                <div className="p-4 overflow-y-auto space-y-3 text-[12.5px]">
                  {/* Highlight Value & Status */}
                  <div className="rounded-xl bg-[#f4f7fc] border border-[#e6edf7] px-3.5 py-2.5 flex items-center justify-between gap-2 tabular-nums">
                    <div>
                      <div className="text-[10.5px] font-semibold uppercase text-[#64748b]">
                        Tổng tiền (SL: {order.soLuong})
                      </div>
                      <div className="text-[18px] font-extrabold text-[#2563eb] leading-tight mt-0.5">
                        {formatVND(order.tongTien)}
                      </div>
                    </div>
                    <div>
                      {order.traHang ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#dcfce7] px-2.5 py-1 text-[11.5px] font-bold text-[#15803d]">
                          <PackageCheck className="w-3.5 h-3.5" />
                          <span>Đã trả khách</span>
                        </span>
                      ) : order.daCoHang ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#d1fae5] px-2.5 py-1 text-[11.5px] font-bold text-[#047857]">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Đã có hàng</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#fef3c7] border border-[#fcd34d] px-2.5 py-1 text-[11.5px] font-bold text-[#92400e]">
                          <Clock className="w-3.5 h-3.5" />
                          <span>Chờ hàng</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Full Order Fields */}
                  <div className="divide-y divide-[#eef2f6] rounded-xl border border-[#e2e8f0] bg-white px-3">
                    <div className="py-2 flex items-start justify-between gap-3">
                      <span className="text-[#64748b] shrink-0">Nhân viên</span>
                      <span className="font-bold text-[#0f172a] text-right">
                        {order.nhanVien || '—'}
                      </span>
                    </div>
                    <div className="py-2 flex items-start justify-between gap-3">
                      <span className="text-[#64748b] shrink-0">Mã hàng</span>
                      <span className="font-semibold text-[#1e293b] text-right break-words">
                        {productCodes}
                      </span>
                    </div>
                    <div className="py-2 flex items-start justify-between gap-3 tabular-nums">
                      <span className="text-[#64748b] shrink-0">Ngày lập</span>
                      <span className="font-medium text-[#0f172a] text-right">
                        {formatDateVN(order.ngayLap)}
                        {elapsedLabel && (
                          <span className="text-[11px] text-[#64748b] ml-1.5">
                            ({elapsedLabel})
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="py-2 flex items-start justify-between gap-3 tabular-nums">
                      <span className="text-[#64748b] shrink-0">Ngày hẹn</span>
                      <span
                        className={`font-bold text-right ${
                          isDueUnreturned ? 'text-[#dc2626]' : 'text-[#0f172a]'
                        }`}
                      >
                        {formatDateVN(order.ngayHen)}
                        {isDueUnreturned && ' (Đến hạn)'}
                      </span>
                    </div>
                    {order.ngayNhanHang && (
                      <div className="py-2 flex items-start justify-between gap-3 tabular-nums">
                        <span className="text-[#64748b] shrink-0">Ngày nhận hàng</span>
                        <span className="font-semibold text-[#334155] text-right">
                          {formatDateVN(order.ngayNhanHang)}
                        </span>
                      </div>
                    )}
                    {order.ngayTra && (
                      <div className="py-2 flex items-start justify-between gap-3 tabular-nums">
                        <span className="text-[#64748b] shrink-0">Ngày trả khách</span>
                        <span className="font-bold text-[#047857] text-right">
                          {formatDateVN(order.ngayTra)}
                        </span>
                      </div>
                    )}
                    {preReturnedCode && (
                      <div className="py-2 flex items-start justify-between gap-3">
                        <span className="text-[#64748b] shrink-0">Đã trả trước</span>
                        <span className="font-bold text-[#c2410c] text-right">
                          {preReturnedCode}
                        </span>
                      </div>
                    )}
                    {order.ghiChu && (
                      <div className="py-2 flex items-start justify-between gap-3">
                        <span className="text-[#64748b] shrink-0">Ghi chú</span>
                        <span className="text-[#334155] text-right break-words">
                          {order.ghiChu}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Action Footer */}
                <div className="px-4 py-3 border-t border-[#e2e8f0] bg-[#f8fafc] space-y-2">
                  {!isEditMode ? (
                    canModifyThisOrder && (canEditOrder || canUpdateOrderStatus) ? (
                      <button
                        type="button"
                        onClick={onStartEditTracking}
                        className="w-full h-10 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#d97706] active:bg-[#b45309] text-white text-[13px] font-bold shadow-xs cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5 shrink-0" />
                        <span>Mở khóa để cập nhật trạng thái / sửa đơn</span>
                      </button>
                    ) : (
                      <div className="text-center text-[11.5px] font-medium text-[#64748b] py-1">
                        {!canModifyThisOrder
                          ? otherStaffLockedTooltip
                          : 'Chế độ chỉ xem'}
                      </div>
                    )
                  ) : !canModifyThisOrder ? (
                    <div className="text-center text-[11.5px] font-medium text-[#64748b] py-1">
                      {otherStaffLockedTooltip}
                    </div>
                  ) : (
                    <>
                      {rowCanUpdateStatus &&
                        (order.traHang ? (
                          <button
                            type="button"
                            onClick={() => onToggleReturned(order)}
                            className="w-full h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#cbd5e1] bg-white text-[12.5px] font-bold text-[#334155] active:bg-[#f1f5f9] cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                            <span>Hoàn tác — đưa về Đang theo dõi</span>
                          </button>
                        ) : (
                          <div className="grid grid-cols-3 gap-1.5">
                            <button
                              type="button"
                              onClick={() => onToggleHasGoods(order)}
                              className={`h-10 inline-flex items-center justify-center gap-1 rounded-xl text-[12px] font-bold active:scale-[0.98] cursor-pointer ${
                                order.daCoHang
                                  ? 'bg-[#10b981] text-white'
                                  : 'bg-[#fef3c7] border border-[#fcd34d] text-[#92400e]'
                              }`}
                            >
                              {order.daCoHang ? (
                                <>
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                  <span>Đã có</span>
                                </>
                              ) : (
                                <>
                                  <Clock className="w-3.5 h-3.5 shrink-0" />
                                  <span>Chờ hàng</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => onToggleReturned(order)}
                              className={`h-10 inline-flex items-center justify-center gap-1 rounded-xl text-[12px] font-bold active:scale-[0.98] cursor-pointer ${
                                order.daCoHang
                                  ? 'bg-[#2563eb] text-white'
                                  : 'border border-[#bfdbfe] bg-[#eff6ff] text-[#1d4ed8]'
                              }`}
                            >
                              <PackageCheck className="w-3.5 h-3.5 shrink-0" />
                              <span>Trả đủ</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setMobileDetailOrderId(null);
                                onPartialReturn(order);
                              }}
                              className="h-10 inline-flex items-center justify-center rounded-xl border border-[#fdba74] bg-[#fff7ed] text-[12px] font-bold text-[#c2410c] active:scale-[0.98] cursor-pointer"
                            >
                              Trả 1 phần
                            </button>
                          </div>
                        ))}

                      <div className="flex items-center gap-2">
                        {rowCanEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setMobileDetailOrderId(null);
                              onEditOrder(order);
                            }}
                            className="flex-1 h-9 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#cbd5e1] bg-white text-[12px] font-bold text-[#2563eb] active:bg-[#eff6ff] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5 shrink-0" />
                            <span>Sửa thông tin</span>
                          </button>
                        )}
                        {rowCanDelete && (
                          <button
                            type="button"
                            onClick={() => {
                              setMobileDetailOrderId(null);
                              onDeleteOrder(order);
                            }}
                            className="h-9 px-3.5 inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#fecaca] bg-[#fef2f2] text-[12px] font-bold text-[#dc2626] active:bg-[#fee2e2] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Xóa</span>
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })()}
    </div>
  );
};
