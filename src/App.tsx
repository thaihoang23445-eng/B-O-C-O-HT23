import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  FileText,
  RefreshCw,
} from 'lucide-react';
import type {
  ActiveTab,
  OrderFormValues,
  OrderLocalOverride,
  OrderRecord,
} from './types/order';
import {
  fetchOrdersFromSheet,
  getTodayVN,
  saveOrderToSheet,
  upsertPreReturnedNote,
} from './services/sheetsApi';
import { OrderEntryView } from './components/OrderEntryView';
import { OrderTrackingView } from './components/OrderTrackingView';
import {
  DeleteConfirmModal,
  EditOrderModal,
  PartialReturnModal,
} from './components/OrderModals';
import {
  OfflineIndicator,
  PWAInstallButton,
} from './components/PWAInstallButton';

const LOCAL_OVERRIDES_KEY = 'ql_don_dat_hang_overrides_v1';
const LOCAL_ORDERS_CACHE_KEY = 'ql_don_dat_hang_orders_cache_v1';

interface ToastState {
  type: 'success' | 'error';
  message: string;
}

function loadOverrides(): Record<string, OrderLocalOverride> {
  try {
    const raw = localStorage.getItem(LOCAL_OVERRIDES_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveOverrides(map: Record<string, OrderLocalOverride>) {
  try {
    localStorage.setItem(LOCAL_OVERRIDES_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota issues
  }
}

function loadCachedOrders(): OrderRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_ORDERS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCachedOrders(orders: OrderRecord[]) {
  try {
    localStorage.setItem(LOCAL_ORDERS_CACHE_KEY, JSON.stringify(orders));
  } catch {
    // ignore storage quota issues
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('entry');

  // Hydrate immediately from localStorage cache so the UI renders instantly without blocking on loading
  const [rawOrders, setRawOrders] = useState<OrderRecord[]>(() => loadCachedOrders());
  const [overrides, setOverrides] = useState<Record<string, OrderLocalOverride>>(loadOverrides);
  const [isLoadingOrders, setIsLoadingOrders] = useState<boolean>(
    () => loadCachedOrders().length === 0
  );
  const [isSyncingOrders, setIsSyncingOrders] = useState(false);
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  const [ordersError, setOrdersError] = useState<string | null>(null);

  const hasDataRef = useRef(rawOrders.length > 0);
  useEffect(() => {
    hasDataRef.current = rawOrders.length > 0;
  }, [rawOrders.length]);

  // Modals
  const [partialReturnTarget, setPartialReturnTarget] = useState<OrderRecord | null>(null);
  const [editTarget, setEditTarget] = useState<OrderRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OrderRecord | null>(null);

  // Toast feedback
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadOrders = useCallback(async (options?: { background?: boolean }) => {
    const isBackground = options?.background ?? hasDataRef.current;

    if (!isBackground && !hasDataRef.current) {
      setIsLoadingOrders(true);
    }
    setIsSyncingOrders(true);
    setOrdersError(null);

    try {
      const { orders } = await fetchOrdersFromSheet();
      setRawOrders(orders);
      saveCachedOrders(orders);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Không thể kết nối Google Sheets.';
      // Keep cached orders visible cleanly during silent background refresh failures
      if (!hasDataRef.current || !isBackground) {
        setOrdersError(msg);
      }
    } finally {
      setIsLoadingOrders(false);
      setIsSyncingOrders(false);
    }
  }, []);

  // Silently sync latest Google Sheets data in the background on app open
  useEffect(() => {
    loadOrders({ background: hasDataRef.current });
  }, [loadOrders]);

  // Merge Google Sheets rows with any local status toggles / edits / deletions
  const orders = useMemo(() => {
    return rawOrders
      .filter((o) => !overrides[o.id]?.deleted)
      .map((o) => {
        const patch = overrides[o.id];
        return patch ? { ...o, ...patch } : o;
      });
  }, [rawOrders, overrides]);

  const staffList = useMemo(() => {
    const set = new Set<string>();
    for (const o of orders) {
      if (o.nhanVien) set.add(o.nhanVien);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [orders]);

  const applyOverride = useCallback(
    (orderId: string, patch: Partial<OrderLocalOverride>) => {
      setOverrides((prev) => {
        const next = {
          ...prev,
          [orderId]: {
            ...(prev[orderId] || {}),
            ...patch,
          },
        };
        saveOverrides(next);
        return next;
      });
    },
    []
  );

  // POST new order to Google Sheets and auto-reload latest sheet data
  const handleSaveOrder = async (values: OrderFormValues): Promise<boolean> => {
    setIsSavingOrder(true);
    try {
      const maxStt = rawOrders.reduce((max, o) => (o.stt > max ? o.stt : max), 0);
      await saveOrderToSheet(values, maxStt + 1);
      await loadOrders({ background: true });
      showToast('success', `Đã lưu đơn hàng của ${values.khachHang.trim()} lên Google Sheets.`);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi lưu đơn hàng.';
      showToast('error', msg);
      return false;
    } finally {
      setIsSavingOrder(false);
    }
  };

  // Status toggles on tracking view
  const handleToggleHasGoods = (order: OrderRecord) => {
    const nextVal = !order.daCoHang;
    applyOverride(order.id, {
      daCoHang: nextVal,
      ngayNhanHang: nextVal ? getTodayVN() : '',
    });
    showToast(
      'success',
      nextVal
        ? `Đã chuyển đơn ${order.maDon || order.khachHang} sang "Đã có hàng".`
        : `Đã chuyển đơn ${order.maDon || order.khachHang} về trạng thái "Chờ".`
    );
  };

  const handleToggleReturned = (order: OrderRecord) => {
    const nextVal = !order.traHang;
    applyOverride(order.id, {
      traHang: nextVal,
      ngayTra: nextVal ? getTodayVN() : '',
    });
    showToast(
      'success',
      nextVal
        ? `Đã xác nhận trả hàng cho ${order.khachHang}.`
        : `Đã hoàn tác trạng thái trả hàng cho ${order.khachHang}.`
    );
  };

  const handleConfirmPartialReturn = (order: OrderRecord, code: string) => {
    const nextNote = upsertPreReturnedNote(order.ghiChu, code);
    applyOverride(order.id, { ghiChu: nextNote });
    setPartialReturnTarget(null);
    showToast(
      'success',
      code
        ? `Đã ghi nhận trả trước mã ${code} cho ${order.khachHang}.`
        : `Đã xóa thông tin trả trước cho ${order.khachHang}.`
    );
  };

  const handleSaveEditOrder = (order: OrderRecord, updates: OrderLocalOverride) => {
    applyOverride(order.id, updates);
    setEditTarget(null);
    showToast('success', `Đã cập nhật thông tin đơn ${updates.maDon || updates.khachHang}.`);
  };

  const handleConfirmDeleteOrder = (order: OrderRecord) => {
    applyOverride(order.id, { deleted: true });
    setDeleteTarget(null);
    showToast('success', `Đã xóa đơn ${order.maDon || order.khachHang} khỏi danh sách.`);
  };

  const unreturnedCount = useMemo(
    () => orders.filter((o) => !o.traHang).length,
    [orders]
  );

  const pageEyebrow = `NHẬP LIỆU ĐẶT HÀNG · ${orders.length} ĐƠN HIỆN CÓ`;
  const pageTitle =
    activeTab === 'entry'
      ? 'Nhập đơn đặt hàng mới'
      : 'Theo dõi trạng thái đơn hàng';

  return (
    <div className="min-h-screen bg-[#f8fafc] text-[#0f172a] pb-24 md:pb-6">
      <div className="w-full px-2.5 sm:px-4 lg:px-5 pt-4 sm:pt-5">
        {/* Top Page Header (Matches Canvas reference on desktop, compact on mobile) */}
        <header className="flex items-center justify-between gap-3 mb-4 sm:mb-5">
          <div className="min-w-0">
            <p className="text-[10.5px] sm:text-[11px] font-semibold uppercase tracking-[0.12em] sm:tracking-[0.14em] text-[#64748b] tabular-nums truncate">
              {pageEyebrow}
            </p>
            <h1 className="mt-0.5 sm:mt-1 text-[21px] sm:text-[28px] font-extrabold tracking-[-0.025em] text-[#0f172a] leading-tight">
              {pageTitle}
            </h1>
          </div>

          {/* Right Actions: PWA Install + Mobile Refresh / Desktop 2-Tab Switcher */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />

            <button
              type="button"
              onClick={() => loadOrders({ background: false })}
              disabled={isSyncingOrders}
              aria-label="Tải lại dữ liệu"
              className="md:hidden min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl border border-[#e2e8f0] bg-white text-[#475569] active:bg-[#f1f5f9] shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${isSyncingOrders ? 'animate-spin' : ''}`} />
            </button>

            <nav
              aria-label="Chuyển đổi màn hình"
              className="hidden md:inline-flex items-center gap-1 rounded-[12px] bg-[#edf1f7] p-1 shrink-0"
            >
              <button
                type="button"
                onClick={() => setActiveTab('entry')}
                className={`inline-flex items-center gap-2 rounded-[9px] px-4 py-2 text-[12px] font-bold tracking-[0.02em] transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === 'entry'
                    ? 'bg-[#243b70] text-white shadow-sm'
                    : 'text-[#475569] hover:text-[#0f172a]'
                }`}
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span>ĐƠN ĐẶT</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('tracking')}
                className={`inline-flex items-center gap-2 rounded-[9px] px-4 py-2 text-[12px] font-bold tracking-[0.02em] transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === 'tracking'
                    ? 'bg-[#243b70] text-white shadow-sm'
                    : 'text-[#475569] hover:text-[#0f172a]'
                }`}
              >
                <ClipboardList className="w-3.5 h-3.5 shrink-0" />
                <span>THEO DÕI</span>
              </button>
            </nav>
          </div>
        </header>

        {/* Offline Connectivity Indicator */}
        <OfflineIndicator />

        {/* Connection Error Banner */}
        {ordersError && (
          <div className="mb-4 rounded-xl border border-[#fecdd3] bg-[#fff1f2] px-4 py-3 text-[13px] text-[#be123c] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">{ordersError}</span>
            </div>
            <button
              type="button"
              onClick={() => loadOrders({ background: false })}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white border border-[#fecdd3] px-3 py-1.5 text-[12px] font-semibold text-[#be123c] hover:bg-[#ffe4e6] cursor-pointer whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Tải lại</span>
            </button>
          </div>
        )}

        {/* Active View */}
        <main>
          {activeTab === 'entry' ? (
            <OrderEntryView
              orders={orders}
              staffList={staffList}
              isLoading={isLoadingOrders}
              isSaving={isSavingOrder}
              onSaveOrder={handleSaveOrder}
              onRefresh={() => loadOrders({ background: false })}
              onEditOrder={(order) => setEditTarget(order)}
              onDeleteOrder={(order) => setDeleteTarget(order)}
            />
          ) : (
            <OrderTrackingView
              orders={orders}
              staffList={staffList}
              isLoading={isLoadingOrders}
              onToggleHasGoods={handleToggleHasGoods}
              onToggleReturned={handleToggleReturned}
              onPartialReturn={(order) => setPartialReturnTarget(order)}
              onEditOrder={(order) => setEditTarget(order)}
              onDeleteOrder={(order) => setDeleteTarget(order)}
            />
          )}
        </main>
      </div>

      {/* Mobile Fixed Thumb-Zone Bottom Navigation Bar (< md) */}
      <nav
        aria-label="Điều hướng di động"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#e2e8f0] shadow-[0_-4px_16px_rgba(15,23,42,0.06)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-2 gap-2 px-3 py-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab('entry');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className={`min-h-[46px] flex items-center justify-center gap-2 rounded-xl text-[13px] font-bold transition-all cursor-pointer ${
              activeTab === 'entry'
                ? 'bg-[#243b70] text-white shadow-sm'
                : 'text-[#475569] active:bg-[#f1f5f9]'
            }`}
          >
            <FileText className="w-4 h-4 shrink-0" />
            <span>ĐƠN ĐẶT</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('tracking');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className={`min-h-[46px] flex items-center justify-center gap-2 rounded-xl text-[13px] font-bold transition-all cursor-pointer ${
              activeTab === 'tracking'
                ? 'bg-[#243b70] text-white shadow-sm'
                : 'text-[#475569] active:bg-[#f1f5f9]'
            }`}
          >
            <ClipboardList className="w-4 h-4 shrink-0" />
            <span>THEO DÕI</span>
            <span
              className={`inline-flex items-center justify-center min-w-[20px] h-[20px] px-1.5 rounded-full text-[11px] font-bold tabular-nums ${
                activeTab === 'tracking'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#e2e8f0] text-[#334155]'
              }`}
            >
              {unreturnedCount}
            </span>
          </button>
        </div>
      </nav>

      {/* Modals */}
      <PartialReturnModal
        order={partialReturnTarget}
        onClose={() => setPartialReturnTarget(null)}
        onConfirm={handleConfirmPartialReturn}
      />

      <EditOrderModal
        order={editTarget}
        staffList={staffList}
        onClose={() => setEditTarget(null)}
        onSave={handleSaveEditOrder}
      />

      <DeleteConfirmModal
        order={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDeleteOrder}
      />

      {/* Floating Toast Notification */}
      {toast && (
        <div className="fixed bottom-[76px] md:bottom-5 left-3.5 right-3.5 md:left-auto md:right-5 z-50 md:max-w-md">
          <div
            className={`flex items-center gap-2.5 rounded-xl px-4 py-3 text-[13px] font-medium shadow-lg border ${
              toast.type === 'success'
                ? 'bg-[#0f172a] text-white border-[#1e293b]'
                : 'bg-[#be123c] text-white border-[#9f1239]'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-[#34d399] shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-[#fecdd3] shrink-0" />
            )}
            <span>{toast.message}</span>
          </div>
        </div>
      )}
    </div>
  );
}
