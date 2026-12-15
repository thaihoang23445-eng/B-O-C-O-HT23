import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  FilePlus2,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { OrderFormValues, OrderRecord } from '../types/order';
import { matchesStaffDisplayName } from '../types/auth';
import { BONUS_STAFF_LIST } from '../data/bonusReportData';
import {
  formatDateVN,
  formatExactDateTimeVN,
  formatProductCodes,
  formatRelativeTimeVN,
  formatVND,
  getOrderEnteredAtInfo,
  getTodayVN,
  loadOrderEnteredAtMap,
  parseVNDInput,
  splitProductCodes,
} from '../services/sheetsApi';

interface OrderEntryViewProps {
  orders: OrderRecord[];
  staffList: string[];
  isLoading: boolean;
  isSaving: boolean;
  canEditOrder?: boolean;
  canSelectAllStaff?: boolean;
  currentUserName?: string;
  onSaveOrder: (values: OrderFormValues) => Promise<boolean>;
  onRefresh: () => void;
  onEditOrder: (order: OrderRecord) => void;
  onDeleteOrder: (order: OrderRecord) => void;
  onOpenImportModal?: () => void;
}

const normalizeMatchKey = (value: string): string =>
  value.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

const createInitialForm = (defaultStaffName = ''): OrderFormValues => ({
  khachHang: '',
  maDon: '',
  loaiDon: 'Đặt mới',
  nhanVien: defaultStaffName,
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
  canSelectAllStaff = true,
  currentUserName = '',
  onSaveOrder,
  onRefresh,
  onEditOrder,
  onDeleteOrder,
  onOpenImportModal,
}) => {
  const lockedStaffName = !canSelectAllStaff ? currentUserName.trim() : '';
  const [form, setForm] = useState<OrderFormValues>(() =>
    createInitialForm(lockedStaffName)
  );
  const [formError, setFormError] = useState<string>('');
  const [confirmDuplicateOpen, setConfirmDuplicateOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [staffFilter, setStaffFilter] = useState('all');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (lockedStaffName) {
      setForm((prev) =>
        prev.nhanVien === lockedStaffName
          ? prev
          : { ...prev, nhanVien: lockedStaffName }
      );
    }
  }, [lockedStaffName]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const enteredAtMap = useMemo(() => loadOrderEnteredAtMap(), [orders]);

  const staffOptions = useMemo(() => {
    if (lockedStaffName) {
      return [lockedStaffName];
    }
    const set = new Set<string>([...BONUS_STAFF_LIST, ...staffList]);
    return Array.from(set)
      .map((s) => s.trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'vi'));
  }, [staffList, lockedStaffName]);

  const todayStr = getTodayVN();

  // Check real-time duplicate Mã phiếu đặt (maDon) against ALL rows in Theo dõi
  const duplicateByMaDon = useMemo(() => {
    const targetCode = normalizeMatchKey(form.maDon);
    if (!targetCode) return [];
    return orders.filter(
      (order) => order.maDon && normalizeMatchKey(order.maDon) === targetCode
    );
  }, [orders, form.maDon]);

  // Also warn if same customer + overlapping product code(s) already exist in Theo dõi
  const duplicateByProduct = useMemo(() => {
    const targetCustomer = normalizeMatchKey(form.khachHang);
    const inputCodes = splitProductCodes(form.maHang);
    if (!targetCustomer || inputCodes.length === 0) return [];
    const inputCodeSet = new Set(inputCodes.map((c) => normalizeMatchKey(c)));
    const matchedMaDonIds = new Set(duplicateByMaDon.map((o) => o.id));

    const matches: Array<{ order: OrderRecord; matchedCodes: string[] }> = [];
    for (const order of orders) {
      if (matchedMaDonIds.has(order.id)) continue;
      if (normalizeMatchKey(order.khachHang) !== targetCustomer) continue;
      const existingCodes = splitProductCodes(order.maHang);
      const overlap = existingCodes.filter((c) => inputCodeSet.has(normalizeMatchKey(c)));
      if (overlap.length > 0) {
        matches.push({ order, matchedCodes: overlap });
      }
    }
    return matches;
  }, [orders, form.khachHang, form.maHang, duplicateByMaDon]);

  const hasDuplicateWarning =
    duplicateByMaDon.length > 0 || duplicateByProduct.length > 0;

  useEffect(() => {
    setConfirmDuplicateOpen(false);
  }, [form.maDon, form.khachHang, form.maHang]);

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
    setForm(createInitialForm(lockedStaffName));
    setFormError('');
    setConfirmDuplicateOpen(false);
  };

  const executeSave = async () => {
    setFormError('');
    setConfirmDuplicateOpen(false);
    const payload = lockedStaffName
      ? { ...form, nhanVien: lockedStaffName }
      : form;
    const success = await onSaveOrder(payload);
    if (success) {
      setForm((prev) => ({
        ...createInitialForm(lockedStaffName),
        nhanVien: lockedStaffName || prev.nhanVien,
        ngayLap: prev.ngayLap,
      }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.khachHang.trim()) {
      setFormError('Vui lòng nhập tên khách hàng.');
      return;
    }
    if (hasDuplicateWarning && !confirmDuplicateOpen) {
      setConfirmDuplicateOpen(true);
      return;
    }
    await executeSave();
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
    'w-full h-[38px] sm:h-[42px] rounded-[9px] sm:rounded-[10px] border border-[#e2e8f0] bg-[#f8fafc] px-2.5 sm:px-3.5 text-[13.5px] sm:text-[14px] md:text-[15.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:bg-white focus:border-[#243b70] focus:outline-none focus:ring-2 focus:ring-[#243b70]/12 transition-colors';

  const labelClass = 'block text-[11.5px] sm:text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1 sm:mb-1.5';

  return (
    <div className="space-y-2.5 sm:space-y-5">
      {/* Card 1: Phiếu nhập nhanh */}
      <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] px-3 py-3 sm:px-6 sm:py-5">
        <div className="flex items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-5">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <FilePlus2 className="w-[16px] h-[16px] sm:w-[18px] sm:h-[18px] text-[#243b70] shrink-0" strokeWidth={2} />
            <h2 className="text-[14px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a] tracking-[-0.01em]">
              Phiếu nhập nhanh
            </h2>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {onOpenImportModal && (
              <button
                type="button"
                onClick={onOpenImportModal}
                className="inline-flex items-center justify-center gap-1 sm:gap-1.5 min-h-[34px] sm:min-h-[38px] text-[12px] sm:text-[12.5px] md:text-[14px] font-bold text-[#243b70] bg-[#eff6ff] hover:bg-[#dbeafe] border border-[#bfdbfe] px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Nhập từ file</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                handleResetForm();
                onRefresh();
              }}
              className="inline-flex items-center justify-center gap-1 sm:gap-1.5 min-h-[34px] sm:min-h-[38px] text-[12px] sm:text-[12.5px] md:text-[14.5px] font-medium text-[#64748b] hover:text-[#243b70] px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg hover:bg-[#f1f5f9] active:bg-[#e2e8f0]/70 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Làm mới</span>
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-2.5 sm:space-y-4">
          {/* Row 1: Paired 2-col layout on mobile for ergonomic input; 5-col exact desktop layout on lg */}
          <div className="grid grid-cols-2 lg:grid-cols-[2.05fr_1fr_1fr_1fr_1fr] gap-2 sm:gap-4">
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
              <div className="flex items-center justify-between gap-1 mb-1 sm:mb-1.5">
                <label htmlFor="entry-ma-don" className="block text-[11.5px] sm:text-[12px] md:text-[14px] font-semibold text-[#334155]">
                  Mã đơn
                </label>
                {duplicateByMaDon.length > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-[#d97706]">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    Trùng
                  </span>
                )}
              </div>
              <input
                id="entry-ma-don"
                type="text"
                value={form.maDon}
                onChange={(e) => setForm((p) => ({ ...p, maDon: e.target.value }))}
                placeholder="VD: PDH..."
                className={`${inputClass} font-mono-code ${
                  duplicateByMaDon.length > 0
                    ? '!border-[#f59e0b] !bg-[#fffbeb] focus:!border-[#d97706] focus:!ring-[#f59e0b]/20'
                    : ''
                }`}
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
                <option value="Sửa / Bảo hành">Sửa / Bảo hành</option>
              </select>
            </div>

            <div className="col-span-1">
              <label htmlFor="entry-nhan-vien" className={labelClass}>
                Nhân viên
              </label>
              <select
                id="entry-nhan-vien"
                value={lockedStaffName || form.nhanVien}
                disabled={Boolean(lockedStaffName)}
                onChange={(e) => {
                  if (lockedStaffName) return;
                  setForm((p) => ({ ...p, nhanVien: e.target.value }));
                }}
                className={`${inputClass} ${
                  lockedStaffName
                    ? 'bg-[#edf1f7] text-[#334155] font-semibold cursor-not-allowed'
                    : 'cursor-pointer'
                }`}
              >
                {!lockedStaffName && <option value="">Chọn nhân viên</option>}
                {staffOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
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
          <div className="grid grid-cols-2 lg:grid-cols-[2.05fr_1fr_1fr_1fr_1fr] gap-2 sm:gap-4">
            <div className="col-span-2 lg:col-span-1">
              <div className="flex items-center justify-between gap-1 mb-1 sm:mb-1.5">
                <label htmlFor="entry-ma-hang" className="block text-[11.5px] sm:text-[12px] md:text-[14px] font-semibold text-[#334155]">
                  Mã hàng
                </label>
                {duplicateByProduct.length > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-[#d97706]">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    SP đã nhập
                  </span>
                )}
              </div>
              <input
                id="entry-ma-hang"
                type="text"
                value={form.maHang}
                onChange={(e) => setForm((p) => ({ ...p, maHang: e.target.value }))}
                placeholder="Nhập mã sản phẩm"
                className={`${inputClass} ${
                  duplicateByProduct.length > 0
                    ? '!border-[#f59e0b] !bg-[#fffbeb] focus:!border-[#d97706] focus:!ring-[#f59e0b]/20'
                    : ''
                }`}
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

          {/* Duplicate Order / Product Warning Banner */}
          {hasDuplicateWarning && (
            <div
              role="alert"
              className="rounded-xl border border-[#f59e0b]/70 bg-[#fffbeb] px-4 py-3 text-[#92400e] space-y-2.5"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-[#d97706] shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] md:text-[14.5px] font-extrabold text-[#92400e]">
                    {duplicateByMaDon.length > 0
                      ? `Cảnh báo trùng mã phiếu đặt "${form.maDon.trim()}" — đã có ${duplicateByMaDon.length} dòng bên mục Theo dõi`
                      : `Cảnh báo: Sản phẩm của khách "${form.khachHang.trim()}" đã từng được nhập bên mục Theo dõi`}
                  </p>
                  <p className="text-[12px] md:text-[13px] text-[#b45309] mt-0.5">
                    Vui lòng kiểm tra lại thông tin bên dưới để tránh nhập trùng đơn hàng.
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-[#fde68a] bg-white/90 divide-y divide-[#fef3c7] text-[12px] md:text-[13px]">
                {duplicateByMaDon.map((matched) => (
                  <div
                    key={`dup-code-${matched.id}`}
                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
                  >
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      <span className="inline-flex items-center rounded-md bg-[#fee2e2] px-1.5 py-0.5 text-[10.5px] font-bold text-[#b91c1c] shrink-0">
                        Trùng mã phiếu
                      </span>
                      <span className="font-mono-code font-bold text-[#243b70]">
                        {matched.maDon}
                      </span>
                      <span className="font-bold text-[#0f172a]">{matched.khachHang}</span>
                      <span className="text-[#475569]">
                        SP: <strong className="text-[#1e293b]">{formatProductCodes(matched.maHang)}</strong>
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11.5px] text-[#64748b] tabular-nums shrink-0">
                      <span>Lập: {formatDateVN(matched.ngayLap)}</span>
                      <span>·</span>
                      <span className="font-bold text-[#243b70]">{formatVND(matched.tongTien)}</span>
                      {matched.nhanVien && (
                        <>
                          <span>·</span>
                          <span>{matched.nhanVien}</span>
                        </>
                      )}
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                          matched.traHang
                            ? 'bg-[#dcfce7] text-[#15803d]'
                            : matched.daCoHang
                            ? 'bg-[#dbeafe] text-[#1d4ed8]'
                            : 'bg-[#fef3c7] text-[#b45309]'
                        }`}
                      >
                        {matched.traHang ? 'Đã trả' : matched.daCoHang ? 'Đã có hàng' : 'Chờ'}
                      </span>
                    </div>
                  </div>
                ))}

                {duplicateByProduct.map(({ order: matched, matchedCodes }) => (
                  <div
                    key={`dup-sp-${matched.id}`}
                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
                  >
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      <span className="inline-flex items-center rounded-md bg-[#fef3c7] px-1.5 py-0.5 text-[10.5px] font-bold text-[#b45309] shrink-0">
                        Trùng sản phẩm
                      </span>
                      <span className="font-mono-code font-bold text-[#243b70]">
                        {matched.maDon || 'Không mã'}
                      </span>
                      <span className="font-bold text-[#0f172a]">{matched.khachHang}</span>
                      <span className="text-[#475569]">
                        SP trùng: <strong className="text-[#b45309]">{matchedCodes.join(', ')}</strong>
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11.5px] text-[#64748b] tabular-nums shrink-0">
                      <span>Lập: {formatDateVN(matched.ngayLap)}</span>
                      <span>·</span>
                      <span className="font-bold text-[#243b70]">{formatVND(matched.tongTien)}</span>
                    </div>
                  </div>
                ))}
              </div>

              {confirmDuplicateOpen && (
                <div className="pt-1 border-t border-[#fde68a] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <p className="text-[12.5px] md:text-[13.5px] font-bold text-[#b91c1c]">
                    Đơn này đang bị trùng với mục Theo dõi. Bạn có chắc chắn vẫn muốn lưu mới?
                  </p>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => setConfirmDuplicateOpen(false)}
                      className="min-h-[36px] rounded-lg border border-[#cbd5e1] bg-white hover:bg-[#f8fafc] px-3 py-1.5 text-[12.5px] font-bold text-[#334155] cursor-pointer"
                    >
                      Kiểm tra lại
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void executeSave()}
                      className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-[#d97706] hover:bg-[#b45309] px-3.5 py-1.5 text-[12.5px] font-bold text-white shadow-xs cursor-pointer"
                    >
                      {isSaving ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      )}
                      <span>Vẫn lưu đơn trùng</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Submit Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 pt-0.5 sm:pt-1">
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
              className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl sm:rounded-[10px] bg-[#243b70] hover:bg-[#1c2f5c] active:scale-[0.99] disabled:opacity-65 px-5 py-2 text-[13.5px] sm:text-[14px] md:text-[15.5px] font-semibold text-white shadow-sm transition-all cursor-pointer whitespace-nowrap shrink-0"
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
      <section className="bg-white rounded-xl sm:rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 sm:gap-3 px-3 py-2.5 sm:px-6 sm:py-4">
          <div className="flex items-center gap-2">
            <h2 className="text-[14px] sm:text-[15px] md:text-[17.5px] font-bold text-[#0f172a] tracking-[-0.01em]">
              Danh sách đơn nhập trong ngày
            </h2>
            <span className="inline-flex items-center justify-center min-w-[20px] h-[20px] sm:h-[22px] px-1.5 rounded-full bg-[#f1f5f9] text-[#475569] text-[11.5px] sm:text-[12px] md:text-[14px] font-semibold tabular-nums">
              {dailyOrders.length}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2.5">
            <div className="relative col-span-2 sm:col-span-1">
              <Search className="w-3.5 h-3.5 text-[#94a3b8] absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm kiếm..."
                className="h-[36px] sm:h-[34px] w-full sm:w-48 rounded-[9px] border border-[#e2e8f0] bg-[#f8fafc] pl-8 pr-2.5 text-[13px] md:text-[14.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:bg-white focus:border-[#243b70] focus:outline-none transition-colors"
              />
            </div>

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="h-[36px] sm:h-[34px] rounded-[9px] border border-[#e2e8f0] bg-[#f8fafc] px-2.5 sm:px-3 text-[12.5px] sm:text-[14px] md:text-[14.5px] font-medium text-[#334155] focus:bg-white focus:border-[#243b70] focus:outline-none cursor-pointer"
            >
              <option value="all">Tất cả loại đơn</option>
              <option value="Đặt mới">Đặt mới</option>
              <option value="Lấy quầy">Lấy quầy</option>
            </select>

            <select
              value={staffFilter}
              onChange={(e) => setStaffFilter(e.target.value)}
              className="h-[36px] sm:h-[34px] rounded-[9px] border border-[#e2e8f0] bg-[#f8fafc] px-2.5 sm:px-3 text-[12.5px] sm:text-[14px] md:text-[14.5px] font-medium text-[#334155] focus:bg-white focus:border-[#243b70] focus:outline-none cursor-pointer"
            >
              <option value="all">Tất cả NV</option>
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
            <div className="p-3 space-y-2.5">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div key={idx} className="rounded-xl border border-[#e2e8f0] p-3 animate-pulse space-y-2">
                  <div className="h-4 bg-[#f1f5f9] rounded w-1/2" />
                  <div className="h-3.5 bg-[#f1f5f9] rounded w-3/4" />
                </div>
              ))}
            </div>
          ) : dailyOrders.length === 0 ? (
            <div className="py-10 px-4 text-center text-[13px] md:text-[15.5px] text-[#94a3b8]">
              Chưa có đơn hàng nào phù hợp
            </div>
          ) : (
            <div className="divide-y divide-[#eef2f6]">
              {dailyOrders.map((order) => {
                const enteredInfo = getOrderEnteredAtInfo(order, enteredAtMap);
                const relativeEnteredText = enteredInfo
                  ? formatRelativeTimeVN(enteredInfo.timestampMs, nowMs)
                  : '';
                const exactEnteredTooltip = enteredInfo
                  ? `${enteredInfo.isExact ? 'Nhập lúc' : 'Ngày lập'}: ${formatExactDateTimeVN(enteredInfo.timestampMs)}`
                  : '';
                const canModifyThisOrder =
                  canSelectAllStaff ||
                  matchesStaffDisplayName(currentUserName, order.nhanVien);
                return (
                <div key={order.id} className="p-3 space-y-1.5">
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
                      {relativeEnteredText && (
                        <p
                          className="mt-0.5 inline-flex items-center gap-1 text-[10.5px] font-medium text-[#64748b] tabular-nums"
                          title={exactEnteredTooltip}
                        >
                          <Clock className="w-2.5 h-2.5 text-[#94a3b8] shrink-0" />
                          <span>Nhập {relativeEnteredText}</span>
                        </p>
                      )}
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
                        disabled={!canModifyThisOrder}
                        onClick={() => canModifyThisOrder && onEditOrder(order)}
                        title={
                          canModifyThisOrder
                            ? 'Chỉnh sửa đơn hàng'
                            : 'Chỉ được chỉnh sửa đơn hàng của nhân viên mình'
                        }
                        className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border text-[12px] md:text-[14px] font-semibold ${
                          canModifyThisOrder
                            ? 'border-[#e2e8f0] bg-white text-[#334155] active:bg-[#f1f5f9] cursor-pointer'
                            : 'border-[#eef2f6] bg-[#f8fafc] text-[#cbd5e1] cursor-not-allowed'
                        }`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Sửa</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!canModifyThisOrder}
                      onClick={() => canModifyThisOrder && onDeleteOrder(order)}
                      title={
                        canModifyThisOrder
                          ? 'Xóa đơn hàng'
                          : 'Chỉ được xóa đơn hàng của nhân viên mình'
                      }
                      className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border text-[12px] md:text-[14px] font-semibold ${
                        canModifyThisOrder
                          ? 'border-[#fecdd3] bg-[#fff1f2] text-[#e11d48] active:bg-[#ffe4e6] cursor-pointer'
                          : 'border-[#eef2f6] bg-[#f8fafc] text-[#cbd5e1] cursor-not-allowed'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Xóa</span>
                    </button>
                  </div>
                </div>
                );
              })}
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
                dailyOrders.map((order) => {
                  const enteredInfo = getOrderEnteredAtInfo(order, enteredAtMap);
                  const relativeEnteredText = enteredInfo
                    ? formatRelativeTimeVN(enteredInfo.timestampMs, nowMs)
                    : '';
                  const exactEnteredTooltip = enteredInfo
                    ? `${enteredInfo.isExact ? 'Nhập lúc' : 'Ngày lập'}: ${formatExactDateTimeVN(enteredInfo.timestampMs)}`
                    : '';
                  const canModifyThisOrder =
                    canSelectAllStaff ||
                    matchesStaffDisplayName(currentUserName, order.nhanVien);
                  return (
                  <tr
                    key={order.id}
                    className="hover:bg-[#f8fafc] transition-colors"
                  >
                    <td className="py-3.5 pl-6 pr-3 text-[#475569] tabular-nums whitespace-nowrap">
                      <div>{formatDateVN(order.ngayLap)}</div>
                      {relativeEnteredText && (
                        <div
                          className="mt-0.5 inline-flex items-center gap-1 text-[10.5px] font-medium text-[#64748b] tabular-nums"
                          title={exactEnteredTooltip}
                        >
                          <Clock className="w-2.5 h-2.5 text-[#94a3b8] shrink-0" />
                          <span>{relativeEnteredText}</span>
                        </div>
                      )}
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
                      className="py-3.5 px-3 text-[#334155] max-w-[220px] whitespace-normal break-words leading-snug"
                      title={formatProductCodes(order.maHang)}
                    >
                      <div className="flex flex-col gap-0.5">
                        {formatProductCodes(order.maHang)
                          .split(/,\s*/)
                          .map((code, idx) => (
                            <span key={`${order.id}-entry-code-${idx}`} className="break-words">
                              {code}
                            </span>
                          ))}
                      </div>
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
                            disabled={!canModifyThisOrder}
                            onClick={() => canModifyThisOrder && onEditOrder(order)}
                            title={
                              canModifyThisOrder
                                ? 'Chỉnh sửa đơn hàng'
                                : 'Chỉ được chỉnh sửa đơn hàng của nhân viên mình'
                            }
                            className={`p-1.5 rounded-lg transition-colors ${
                              canModifyThisOrder
                                ? 'text-[#64748b] hover:text-[#243b70] hover:bg-[#eff6ff] cursor-pointer'
                                : 'text-[#cbd5e1] cursor-not-allowed'
                            }`}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={!canModifyThisOrder}
                          onClick={() => canModifyThisOrder && onDeleteOrder(order)}
                          title={
                            canModifyThisOrder
                              ? 'Xóa đơn hàng'
                              : 'Chỉ được xóa đơn hàng của nhân viên mình'
                          }
                          className={`p-1.5 rounded-lg transition-colors ${
                            canModifyThisOrder
                              ? 'text-[#64748b] hover:text-[#dc2626] hover:bg-[#fef2f2] cursor-pointer'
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
    </div>
  );
};
