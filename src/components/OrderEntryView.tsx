import React, { useMemo, useState } from 'react';
import {
  FilePlus2,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import type { OrderFormValues, OrderRecord } from '../types/order';
import {
  formatDateVN,
  formatProductCodes,
  formatVND,
  getTodayVN,
  parseVNDInput,
} from '../services/sheetsApi';

interface OrderEntryViewProps {
  orders: OrderRecord[];
  staffList: string[];
  isLoading: boolean;
  isSaving: boolean;
  canEditOrder?: boolean;
  onSaveOrder: (values: OrderFormValues) => Promise<boolean>;
  onRefresh: () => void;
  onEditOrder: (order: OrderRecord) => void;
  onDeleteOrder: (order: OrderRecord) => void;
}

const createInitialForm = (): OrderFormValues => ({
  khachHang: '',
  maDon: '',
  loaiDon: 'Đặt mới',
  nhanVien: '',
  ngayLap: getTodayVN(),
  maHang: '',
  soLuong: 1,
  tongTien: '',
  ngayHen: '',
  ghiChu: '',
});

export const OrderEntryView: React.FC<OrderEntryViewProps> = ({
  orders,
  staffList,
  isLoading,
  isSaving,
  canEditOrder = true,
  onSaveOrder,
  onRefresh,
  onEditOrder,
  onDeleteOrder,
}) => {
  const [form, setForm] = useState<OrderFormValues>(createInitialForm);
  const [formError, setFormError] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [staffFilter, setStaffFilter] = useState('all');

  const todayStr = getTodayVN();

  const handleMoneyChange = (raw: string) => {
    const digits = raw.replace(/[^\d]/g, '');
    if (!digits) {
      setForm((prev) => ({ ...prev, tongTien: '' }));
      return;
    }
    const formatted = Number(digits).toLocaleString('vi-VN');
    setForm((prev) => ({ ...prev, tongTien: formatted }));
  };

  const handleResetForm = () => {
    setForm(createInitialForm());
    setFormError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.khachHang.trim()) {
      setFormError('Vui lòng nhập tên khách hàng.');
      return;
    }
    setFormError('');
    const success = await onSaveOrder(form);
    if (success) {
      setForm((prev) => ({
        ...createInitialForm(),
        nhanVien: prev.nhanVien,
        ngayLap: prev.ngayLap,
      }));
    }
  };

  const targetDate = form.ngayLap || todayStr;

  const dailyOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((order) => {
      if (order.ngayLap !== targetDate) return false;
      if (typeFilter !== 'all' && order.loaiDon !== typeFilter) return false;
      if (staffFilter !== 'all' && order.nhanVien !== staffFilter) return false;
      if (q) {
        const hay = `${order.maDon} ${order.khachHang} ${order.maHang} ${order.nhanVien} ${order.ghiChu}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orders, targetDate, typeFilter, staffFilter, searchQuery]);

  // text-[15px] md:text-[17.5px] on mobile prevents iOS Safari auto-zoom on focus; sm:text-[15.5px] matches desktop spec
  const inputClass =
    'w-full h-[46px] sm:h-[42px] rounded-[11px] sm:rounded-[10px] border border-[#e2e8f0] bg-[#f8fafc] px-3.5 text-[14px] md:text-[15.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:bg-white focus:border-[#243b70] focus:outline-none focus:ring-2 focus:ring-[#243b70]/12 transition-colors';

  const labelClass = 'block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1.5';

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Card 1: Phiếu nhập nhanh */}
      <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-4 py-4 sm:px-6 sm:py-5">
        <div className="flex items-center justify-between gap-3 mb-4 sm:mb-5">
          <div className="flex items-center gap-2">
            <FilePlus2 className="w-[18px] h-[18px] text-[#243b70] shrink-0" strokeWidth={2} />
            <h2 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a] tracking-[-0.01em]">
              Phiếu nhập nhanh
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              handleResetForm();
              onRefresh();
            }}
            className="inline-flex items-center justify-center gap-1.5 min-h-[38px] text-[12.5px] md:text-[14.5px] font-medium text-[#64748b] hover:text-[#243b70] px-2.5 py-1.5 rounded-lg hover:bg-[#f1f5f9] active:bg-[#e2e8f0]/70 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Làm mới</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 sm:space-y-4">
          {/* Row 1: Paired 2-col layout on mobile for ergonomic input; 5-col exact desktop layout on lg */}
          <div className="grid grid-cols-2 lg:grid-cols-[2.05fr_1fr_1fr_1fr_1fr] gap-3 sm:gap-4">
            <div className="col-span-2 lg:col-span-1">
              <label htmlFor="entry-khach-hang" className={labelClass}>
                Khách hàng <span className="text-[#e11d48]">*</span>
              </label>
              <input
                id="entry-khach-hang"
                type="text"
                value={form.khachHang}
                onChange={(e) => {
                  setForm((p) => ({ ...p, khachHang: e.target.value }));
                  if (formError) setFormError('');
                }}
                placeholder="Nhập tên khách hàng"
                className={inputClass}
                required
              />
            </div>

            <div className="col-span-1">
              <label htmlFor="entry-ma-don" className={labelClass}>
                Mã đơn
              </label>
              <input
                id="entry-ma-don"
                type="text"
                value={form.maDon}
                onChange={(e) => setForm((p) => ({ ...p, maDon: e.target.value }))}
                placeholder="VD: PDH..."
                className={`${inputClass} font-mono-code`}
              />
            </div>

            <div className="col-span-1">
              <label htmlFor="entry-loai-don" className={labelClass}>
                Loại đơn
              </label>
              <select
                id="entry-loai-don"
                value={form.loaiDon}
                onChange={(e) => setForm((p) => ({ ...p, loaiDon: e.target.value }))}
                className={`${inputClass} cursor-pointer`}
              >
                <option value="Đặt mới">Đặt mới</option>
                <option value="Lấy quầy">Lấy quầy</option>
              </select>
            </div>

            <div className="col-span-1">
              <label htmlFor="entry-nhan-vien" className={labelClass}>
                Nhân viên
              </label>
              <input
                id="entry-nhan-vien"
                type="text"
                list="staff-suggestions"
                value={form.nhanVien}
                onChange={(e) => setForm((p) => ({ ...p, nhanVien: e.target.value }))}
                placeholder="Tên nhân viên"
                className={inputClass}
              />
              <datalist id="staff-suggestions">
                {staffList.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>

            <div className="col-span-1">
              <label htmlFor="entry-ngay-lap" className={labelClass}>
                Ngày lập
              </label>
              <input
                id="entry-ngay-lap"
                type="date"
                value={form.ngayLap}
                onChange={(e) => setForm((p) => ({ ...p, ngayLap: e.target.value }))}
                className={`${inputClass} tabular-nums`}
              />
            </div>
          </div>

          {/* Row 2 */}
          <div className="grid grid-cols-2 lg:grid-cols-[2.05fr_1fr_1fr_1fr_1fr] gap-3 sm:gap-4">
            <div className="col-span-2 lg:col-span-1">
              <label htmlFor="entry-ma-hang" className={labelClass}>
                Mã hàng
              </label>
              <input
                id="entry-ma-hang"
                type="text"
                value={form.maHang}
                onChange={(e) => setForm((p) => ({ ...p, maHang: e.target.value }))}
                placeholder="Nhập mã sản phẩm"
                className={inputClass}
              />
            </div>

            <div className="col-span-1">
              <label htmlFor="entry-so-luong" className={labelClass}>
                Số lượng
              </label>
              <input
                id="entry-so-luong"
                type="number"
                inputMode="numeric"
                min={0}
                value={form.soLuong}
                onChange={(e) =>
                  setForm((p) => ({ ...p, soLuong: Math.max(0, Number(e.target.value) || 0) }))
                }
                className={`${inputClass} tabular-nums`}
              />
            </div>

            <div className="col-span-1">
              <label htmlFor="entry-tong-tien" className={labelClass}>
                Tổng tiền (sau giảm)
              </label>
              <input
                id="entry-tong-tien"
                type="text"
                inputMode="numeric"
                value={form.tongTien}
                onChange={(e) => handleMoneyChange(e.target.value)}
                placeholder="VND"
                className={`${inputClass} tabular-nums`}
              />
            </div>

            <div className="col-span-1">
              <label htmlFor="entry-ngay-hen" className={labelClass}>
                Ngày hẹn
              </label>
              <input
                id="entry-ngay-hen"
                type="date"
                value={form.ngayHen}
                onChange={(e) => setForm((p) => ({ ...p, ngayHen: e.target.value }))}
                className={`${inputClass} tabular-nums`}
              />
            </div>

            <div className="col-span-1">
              <label htmlFor="entry-ghi-chu" className={labelClass}>
                Ghi chú
              </label>
              <input
                id="entry-ghi-chu"
                type="text"
                value={form.ghiChu}
                onChange={(e) => setForm((p) => ({ ...p, ghiChu: e.target.value }))}
                placeholder="Ghi chú thêm..."
                className={inputClass}
              />
            </div>
          </div>

          {/* Submit Row: Full-width 48px button on mobile, right-aligned compact CTA on desktop */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div>
              {formError ? (
                <p className="text-[12.5px] md:text-[14.5px] font-medium text-[#dc2626]">{formError}</p>
              ) : parseVNDInput(form.tongTien) > 0 ? (
                <p className="text-[12.5px] md:text-[14.5px] text-[#64748b] tabular-nums">
                  Giá trị đơn:{' '}
                  <span className="font-bold text-[#243b70]">
                    {formatVND(parseVNDInput(form.tongTien))}
                  </span>
                </p>
              ) : null}
            </div>

            <button
              type="submit"
              disabled={isSaving}
              className="w-full sm:w-auto min-h-[48px] sm:min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl sm:rounded-[10px] bg-[#243b70] hover:bg-[#1c2f5c] active:scale-[0.99] disabled:opacity-65 px-5 py-2.5 text-[14px] md:text-[15.5px] font-semibold text-white shadow-sm transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang lưu...</span>
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" strokeWidth={2.5} />
                  <span>Lưu đơn hàng</span>
                </>
              )}
            </button>
          </div>
        </form>
      </section>

      {/* Card 2: Danh sách đơn nhập trong ngày */}
      <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <h2 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a] tracking-[-0.01em]">
              Danh sách đơn nhập trong ngày
            </h2>
            <span className="inline-flex items-center justify-center min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#f1f5f9] text-[#475569] text-[12px] md:text-[14px] font-semibold tabular-nums">
              {dailyOrders.length}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 sm:gap-2.5">
            <div className="relative col-span-2 sm:col-span-1">
              <Search className="w-3.5 h-3.5 text-[#94a3b8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm kiếm..."
                className="h-[42px] sm:h-[34px] w-full sm:w-48 rounded-[10px] sm:rounded-[9px] border border-[#e2e8f0] bg-[#f8fafc] pl-8.5 pr-3 text-[14px] md:text-[14.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:bg-white focus:border-[#243b70] focus:outline-none transition-colors"
              />
            </div>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="h-[42px] sm:h-[34px] rounded-[10px] sm:rounded-[9px] border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[14px] md:text-[14.5px] font-medium text-[#334155] focus:bg-white focus:border-[#243b70] focus:outline-none cursor-pointer"
            >
              <option value="all">Tất cả loại đơn</option>
              <option value="Đặt mới">Đặt mới</option>
              <option value="Lấy quầy">Lấy quầy</option>
            </select>

            <select
              value={staffFilter}
              onChange={(e) => setStaffFilter(e.target.value)}
              className="h-[42px] sm:h-[34px] rounded-[10px] sm:rounded-[9px] border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[14px] md:text-[14.5px] font-medium text-[#334155] focus:bg-white focus:border-[#243b70] focus:outline-none cursor-pointer"
            >
              <option value="all">Tất cả nhân viên</option>
              {staffList.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Mobile Card View (< md) */}
        <div className="md:hidden border-t border-[#eef2f6]">
          {isLoading ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div key={idx} className="rounded-xl border border-[#e2e8f0] p-3.5 animate-pulse space-y-2.5">
                  <div className="h-4 bg-[#f1f5f9] rounded w-1/2" />
                  <div className="h-3.5 bg-[#f1f5f9] rounded w-3/4" />
                </div>
              ))}
            </div>
          ) : dailyOrders.length === 0 ? (
            <div className="py-12 px-4 text-center text-[13.5px] md:text-[15.5px] text-[#94a3b8]">
              Chưa có đơn hàng nào phù hợp
            </div>
          ) : (
            <div className="divide-y divide-[#eef2f6]">
              {dailyOrders.map((order) => (
                <div key={order.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[13.5px] md:text-[16px] font-bold text-[#0f172a] leading-snug">
                          {order.khachHang}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] md:text-[13px] font-semibold ${
                            order.loaiDon === 'Lấy quầy'
                              ? 'bg-[#f3e8ff] text-[#7e22ce]'
                              : 'bg-[#eff6ff] text-[#2563eb]'
                          }`}
                        >
                          {order.loaiDon}
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono-code text-[11.5px] md:text-[13.5px] text-[#64748b]">
                        {order.maDon || 'Chưa có mã đơn'} · {formatDateVN(order.ngayLap)}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[14px] md:text-[16.5px] font-extrabold text-[#243b70] tabular-nums">
                        {formatVND(order.tongTien)}
                      </div>
                      <div className="text-[11px] md:text-[13px] text-[#64748b] tabular-nums">
                        SL: {order.soLuong}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] md:text-[14px] text-[#475569]">
                    <span>
                      Mã hàng: <strong className="font-semibold text-[#1e293b]">{formatProductCodes(order.maHang)}</strong>
                    </span>
                    <span>·</span>
                    <span>NV: {order.nhanVien || '—'}</span>
                    {order.ngayHen && (
                      <>
                        <span>·</span>
                        <span className="tabular-nums">Hẹn: {formatDateVN(order.ngayHen)}</span>
                      </>
                    )}
                  </div>

                  {order.ghiChu && (
                    <p className="text-[12px] md:text-[14px] text-[#64748b] bg-[#f8fafc] rounded-lg px-2.5 py-1.5 border border-[#eef2f6]">
                      Ghi chú: {order.ghiChu}
                    </p>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-1">
                    {canEditOrder && (
                      <button
                        type="button"
                        onClick={() => onEditOrder(order)}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-[#e2e8f0] bg-white text-[12px] md:text-[14px] font-semibold text-[#334155] active:bg-[#f1f5f9] cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Sửa</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteOrder(order)}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-[#fecdd3] bg-[#fff1f2] text-[12px] md:text-[14px] font-semibold text-[#e11d48] active:bg-[#ffe4e6] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Xóa</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Desktop Table View (>= md) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full min-w-[1200px] text-left border-collapse">
            <thead>
              <tr className="bg-[#f8fafc] border-y border-[#e2e8f0]/90 text-[11px] md:text-[13px] font-semibold uppercase tracking-[0.04em] text-[#64748b]">
                <th className="py-3 pl-6 pr-3 whitespace-nowrap">Ngày lập</th>
                <th className="py-3 px-3 whitespace-nowrap">Mã đơn</th>
                <th className="py-3 px-3 whitespace-nowrap">Khách hàng</th>
                <th className="py-3 px-3 whitespace-nowrap">Loại</th>
                <th className="py-3 px-3 whitespace-nowrap">Mã hàng</th>
                <th className="py-3 px-3 text-center whitespace-nowrap">SL</th>
                <th className="py-3 px-3 text-right whitespace-nowrap">Tổng tiền</th>
                <th className="py-3 px-3 whitespace-nowrap">Nhân viên</th>
                <th className="py-3 px-3 whitespace-nowrap">Ngày hẹn</th>
                <th className="py-3 px-3 whitespace-nowrap">Ghi chú</th>
                <th className="py-3 pl-3 pr-6 text-right whitespace-nowrap">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eef2f6] text-[13px] md:text-[15px]">
              {isLoading ? (
                Array.from({ length: 3 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td colSpan={11} className="py-4 px-6">
                      <div className="h-4 bg-[#f1f5f9] rounded w-full" />
                    </td>
                  </tr>
                ))
              ) : dailyOrders.length === 0 ? (
                <tr>
                  <td
                    colSpan={11}
                    className="py-12 px-6 text-center text-[13.5px] md:text-[15.5px] text-[#94a3b8]"
                  >
                    Chưa có đơn hàng nào phù hợp
                  </td>
                </tr>
              ) : (
                dailyOrders.map((order) => (
                  <tr
                    key={order.id}
                    className="hover:bg-[#f8fafc] transition-colors"
                  >
                    <td className="py-3.5 pl-6 pr-3 text-[#475569] tabular-nums whitespace-nowrap">
                      {formatDateVN(order.ngayLap)}
                    </td>
                    <td className="py-3.5 px-3 font-mono-code text-[12px] md:text-[14px] text-[#475569] whitespace-nowrap">
                      {order.maDon || '—'}
                    </td>
                    <td className="py-3.5 px-3 font-semibold text-[#0f172a]">
                      {order.khachHang}
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] md:text-[13px] font-semibold ${
                          order.loaiDon === 'Lấy quầy'
                            ? 'bg-[#f3e8ff] text-[#7e22ce]'
                            : 'bg-[#eff6ff] text-[#2563eb]'
                        }`}
                      >
                        {order.loaiDon}
                      </span>
                    </td>
                    <td
                      className="py-3.5 px-3 text-[#334155] max-w-[180px] truncate"
                      title={formatProductCodes(order.maHang)}
                    >
                      {formatProductCodes(order.maHang)}
                    </td>
                    <td className="py-3.5 px-3 text-center text-[#334155] font-medium tabular-nums">
                      {order.soLuong}
                    </td>
                    <td className="py-3.5 px-3 text-right font-bold text-[#0f172a] tabular-nums whitespace-nowrap">
                      {formatVND(order.tongTien)}
                    </td>
                    <td className="py-3.5 px-3 text-[#334155] whitespace-nowrap">
                      {order.nhanVien || '—'}
                    </td>
                    <td className="py-3.5 px-3 text-[#475569] tabular-nums whitespace-nowrap">
                      {formatDateVN(order.ngayHen)}
                    </td>
                    <td
                      className="py-3.5 px-3 text-[#475569] max-w-[160px] truncate"
                      title={order.ghiChu || ''}
                    >
                      {order.ghiChu || '—'}
                    </td>
                    <td className="py-3.5 pl-3 pr-6 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {canEditOrder && (
                          <button
                            type="button"
                            onClick={() => onEditOrder(order)}
                            title="Chỉnh sửa đơn hàng"
                            className="p-1.5 rounded-lg text-[#64748b] hover:text-[#243b70] hover:bg-[#eff6ff] transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteOrder(order)}
                          title="Xóa đơn hàng"
                          className="p-1.5 rounded-lg text-[#64748b] hover:text-[#dc2626] hover:bg-[#fef2f2] transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
