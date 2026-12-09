import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Plus, RotateCcw, X } from 'lucide-react';
import type { OrderLocalOverride, OrderRecord } from '../types/order';
import { BONUS_STAFF_LIST } from '../data/bonusReportData';
import {
  extractPreReturnedCode,
  parseVNDInput,
  splitProductCodes,
} from '../services/sheetsApi';

interface PartialReturnModalProps {
  order: OrderRecord | null;
  onClose: () => void;
  onConfirm: (order: OrderRecord, nextMaHang: string, preReturnedCode: string) => void;
}

export const PartialReturnModal: React.FC<PartialReturnModalProps> = ({
  order,
  onClose,
  onConfirm,
}) => {
  const [remainingItems, setRemainingItems] = useState<string[]>([]);
  const [returnedItems, setReturnedItems] = useState<string[]>([]);
  const [customCode, setCustomCode] = useState('');

  useEffect(() => {
    if (order) {
      setRemainingItems(splitProductCodes(order.maHang));
      setReturnedItems(splitProductCodes(extractPreReturnedCode(order.ghiChu)));
      setCustomCode('');
    }
  }, [order]);

  if (!order) return null;

  const handleSelectForReturn = (index: number) => {
    const picked = remainingItems[index];
    if (!picked) return;
    setRemainingItems((prev) => prev.filter((_, i) => i !== index));
    setReturnedItems((prev) => [...prev, picked]);
  };

  const handleUndoReturn = (index: number) => {
    const restored = returnedItems[index];
    if (!restored) return;
    setReturnedItems((prev) => prev.filter((_, i) => i !== index));
    setRemainingItems((prev) => [...prev, restored]);
  };

  const handleAddCustomCode = () => {
    const additions = splitProductCodes(customCode);
    if (additions.length === 0) return;
    setReturnedItems((prev) => [...prev, ...additions]);
    setCustomCode('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const pendingAdditions = splitProductCodes(customCode);
    const finalReturned =
      pendingAdditions.length > 0 ? [...returnedItems, ...pendingAdditions] : returnedItems;
    onConfirm(order, remainingItems.join(', '), finalReturned.join(', '));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[2px] sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border-t sm:border border-[#e2e8f0] shadow-xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1 rounded-full bg-[#cbd5e1]" />
        </div>

        <div className="flex items-center justify-between px-5 py-3.5 sm:py-4 border-b border-[#e2e8f0]">
          <div className="min-w-0 pr-2">
            <h3 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
              Ghi nhận trả 1 phần
            </h3>
            <p className="text-[12px] md:text-[14px] text-[#64748b] mt-0.5 truncate">
              {order.khachHang} {order.maDon ? `· ${order.maDon}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Available Product Code Buttons from Mã hàng */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="text-[12px] md:text-[14px] font-bold text-[#0f172a]">
                Mã hàng còn lại trong đơn
              </label>
              <span className="text-[11px] md:text-[12.5px] font-medium text-[#64748b]">
                Bấm vào mã để chuyển sang Trả trước
              </span>
            </div>

            {remainingItems.length > 0 ? (
              <div className="flex flex-wrap gap-2 rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-3">
                {remainingItems.map((item, idx) => (
                  <button
                    key={`${item}-${idx}`}
                    type="button"
                    onClick={() => handleSelectForReturn(idx)}
                    className="inline-flex items-center gap-1.5 min-h-[38px] rounded-lg border border-[#cbd5e1] bg-white hover:border-[#ea580c] hover:bg-[#fff7ed] hover:text-[#c2410c] active:scale-[0.97] px-3 py-1.5 text-[13px] md:text-[14px] font-bold text-[#1e293b] shadow-2xs transition-all cursor-pointer"
                  >
                    <span>{item}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-[#94a3b8]" />
                  </button>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[#cbd5e1] bg-[#f8fafc] px-3.5 py-3 text-[12.5px] md:text-[13.5px] text-[#64748b] text-center">
                Không còn mã hàng nào trong cột Mã hàng.
              </div>
            )}
          </div>

          {/* Selected Pre-Returned Codes */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="text-[12px] md:text-[14px] font-bold text-[#c2410c]">
                Đã chọn trả 1 phần (cột Trả trước)
              </label>
              {returnedItems.length > 0 && (
                <span className="text-[11px] md:text-[12.5px] font-medium text-[#64748b]">
                  Bấm ↺ để hoàn lại về Mã hàng
                </span>
              )}
            </div>

            {returnedItems.length > 0 ? (
              <div className="flex flex-wrap gap-2 rounded-xl border border-[#fed7aa] bg-[#fff7ed] p-3">
                {returnedItems.map((item, idx) => (
                  <button
                    key={`ret-${item}-${idx}`}
                    type="button"
                    onClick={() => handleUndoReturn(idx)}
                    title="Bấm để hoàn mã này về cột Mã hàng"
                    className="inline-flex items-center gap-1.5 min-h-[36px] rounded-lg border border-[#fdba74] bg-white hover:bg-[#ffedd5] px-3 py-1 text-[13px] md:text-[14px] font-bold text-[#c2410c] transition-colors cursor-pointer"
                  >
                    <span>{item}</span>
                    <RotateCcw className="w-3.5 h-3.5 text-[#ea580c]" />
                  </button>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-[#fed7aa] bg-[#fff7ed]/40 px-3.5 py-3 text-[12.5px] md:text-[13.5px] text-[#9a3412]/75 text-center">
                Chưa chọn sản phẩm trả trước.
              </div>
            )}
          </div>

          {/* Optional Manual Add */}
          <div>
            <label className="block text-[11.5px] md:text-[13px] font-semibold text-[#475569] mb-1">
              Hoặc nhập thêm mã trả trước khác (nếu cần)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={customCode}
                onChange={(e) => setCustomCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && customCode.trim()) {
                    e.preventDefault();
                    handleAddCustomCode();
                  }
                }}
                placeholder="VD: BTAM66"
                className="flex-1 h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13.5px] md:text-[14.5px] text-[#0f172a] focus:bg-white focus:border-[#243b70] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddCustomCode}
                disabled={!customCode.trim()}
                className="h-[40px] px-3 rounded-xl border border-[#e2e8f0] bg-white hover:bg-[#f8fafc] disabled:opacity-45 text-[12.5px] md:text-[13.5px] font-semibold text-[#334155] inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[46px] sm:min-h-[38px] rounded-xl sm:rounded-[10px] border border-[#e2e8f0] bg-white hover:bg-[#f8fafc] px-4 py-2 text-[14px] md:text-[15px] font-semibold text-[#475569] transition-colors cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="min-h-[46px] sm:min-h-[38px] rounded-xl sm:rounded-[10px] bg-[#ea580c] hover:bg-[#c2410c] px-4 py-2 text-[14px] md:text-[15px] font-semibold text-white transition-colors cursor-pointer"
            >
              Lưu trả 1 phần
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface EditOrderModalProps {
  order: OrderRecord | null;
  staffList: string[];
  canSelectAllStaff?: boolean;
  currentUserName?: string;
  onClose: () => void;
  onSave: (order: OrderRecord, updates: OrderLocalOverride) => void;
}

export const EditOrderModal: React.FC<EditOrderModalProps> = ({
  order,
  staffList,
  canSelectAllStaff = true,
  currentUserName = '',
  onClose,
  onSave,
}) => {
  const lockedStaffName = !canSelectAllStaff ? currentUserName.trim() : '';
  const [khachHang, setKhachHang] = useState('');
  const [maDon, setMaDon] = useState('');
  const [loaiDon, setLoaiDon] = useState('Đặt mới');
  const [nhanVien, setNhanVien] = useState('');
  const [ngayLap, setNgayLap] = useState('');
  const [maHang, setMaHang] = useState('');
  const [soLuong, setSoLuong] = useState(1);
  const [tongTien, setTongTien] = useState('');
  const [ngayHen, setNgayHen] = useState('');
  const [ghiChu, setGhiChu] = useState('');

  useEffect(() => {
    if (order) {
      setKhachHang(order.khachHang);
      setMaDon(order.maDon);
      setLoaiDon(order.loaiDon || 'Đặt mới');
      setNhanVien(lockedStaffName || order.nhanVien);
      setNgayLap(order.ngayLap);
      setMaHang(order.maHang);
      setSoLuong(order.soLuong);
      setTongTien(order.tongTien ? order.tongTien.toLocaleString('vi-VN') : '');
      setNgayHen(order.ngayHen);
      setGhiChu(order.ghiChu);
    }
  }, [order, lockedStaffName]);

  const staffOptions = useMemo(() => {
    if (lockedStaffName) {
      return [lockedStaffName];
    }
    const set = new Set<string>([...BONUS_STAFF_LIST, ...staffList]);
    if (nhanVien.trim()) set.add(nhanVien.trim());
    return Array.from(set)
      .map((s) => s.trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'vi'));
  }, [staffList, nhanVien, lockedStaffName]);

  if (!order) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!khachHang.trim()) return;
    onSave(order, {
      khachHang: khachHang.trim(),
      maDon: maDon.trim(),
      loaiDon,
      nhanVien: (lockedStaffName || nhanVien).trim(),
      ngayLap,
      maHang: maHang.trim(),
      soLuong: Number(soLuong) || 0,
      tongTien: parseVNDInput(tongTien),
      ngayHen,
      ghiChu: ghiChu.trim(),
    });
  };

  const inputClass =
    'w-full h-[44px] sm:h-[40px] rounded-xl sm:rounded-[10px] border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[14px] md:text-[15px] text-[#0f172a] focus:bg-white focus:border-[#243b70] focus:outline-none focus:ring-2 focus:ring-[#243b70]/12';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[2px] sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[90vh] flex flex-col bg-white rounded-t-3xl sm:rounded-2xl border-t sm:border border-[#e2e8f0] shadow-xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="w-10 h-1 rounded-full bg-[#cbd5e1]" />
        </div>

        <div className="flex items-center justify-between px-5 sm:px-6 py-3.5 sm:py-4 border-b border-[#e2e8f0] shrink-0">
          <h3 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">Chỉnh sửa đơn hàng</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col min-h-0 overflow-hidden">
          <div className="p-5 sm:p-6 space-y-3.5 sm:space-y-4 overflow-y-auto">
            <div className="grid grid-cols-2 gap-3 sm:gap-4">
              <div className="col-span-2 sm:col-span-1">
                <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                  Khách hàng *
                </label>
                <input
                  type="text"
                  required
                  value={khachHang}
                  onChange={(e) => setKhachHang(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                  Mã đơn
                </label>
                <input
                  type="text"
                  value={maDon}
                  onChange={(e) => setMaDon(e.target.value)}
                  className={`${inputClass} font-mono-code`}
                />
              </div>
              <div className="col-span-1">
                <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                  Loại đơn
                </label>
                <select
                  value={loaiDon}
                  onChange={(e) => setLoaiDon(e.target.value)}
                  className={`${inputClass} cursor-pointer`}
                >
                  <option value="Đặt mới">Đặt mới</option>
                  <option value="Lấy quầy">Lấy quầy</option>
                  <option value="Sửa / Bảo hành">Sửa / Bảo hành</option>
                </select>
              </div>
              <div className="col-span-1">
                <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                  Nhân viên
                </label>
                <select
                  value={lockedStaffName || nhanVien}
                  disabled={Boolean(lockedStaffName)}
                  onChange={(e) => {
                    if (lockedStaffName) return;
                    setNhanVien(e.target.value);
                  }}
                  className={`${inputClass} ${
                    lockedStaffName
                      ? 'bg-[#edf1f7] font-semibold text-[#334155] cursor-not-allowed'
                      : 'cursor-pointer'
                  }`}
                >
                  {!lockedStaffName && <option value="">Chọn nhân viên</option>}
                  {staffOptions.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                  Mã hàng
                </label>
                <input
                  type="text"
                  value={maHang}
                  onChange={(e) => setMaHang(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="col-span-2 sm:col-span-1 grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                    Số lượng
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={soLuong}
                    onChange={(e) => setSoLuong(Math.max(0, Number(e.target.value) || 0))}
                    className={`${inputClass} tabular-nums`}
                  />
                </div>
                <div>
                  <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                    Tổng tiền (VND)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={tongTien}
                    onChange={(e) => {
                      const d = e.target.value.replace(/[^\d]/g, '');
                      setTongTien(d ? Number(d).toLocaleString('vi-VN') : '');
                    }}
                    className={`${inputClass} tabular-nums`}
                  />
                </div>
              </div>
              <div className="col-span-1">
                <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                  Ngày lập
                </label>
                <input
                  type="date"
                  value={ngayLap}
                  onChange={(e) => setNgayLap(e.target.value)}
                  className={`${inputClass} tabular-nums`}
                />
              </div>
              <div className="col-span-1">
                <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                  Ngày hẹn
                </label>
                <input
                  type="date"
                  value={ngayHen}
                  onChange={(e) => setNgayHen(e.target.value)}
                  className={`${inputClass} tabular-nums`}
                />
              </div>
            </div>

            <div>
              <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                Ghi chú
              </label>
              <input
                type="text"
                value={ghiChu}
                onChange={(e) => setGhiChu(e.target.value)}
                className={inputClass}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 px-5 sm:px-6 py-3.5 bg-[#f8fafc] border-t border-[#e2e8f0] shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[46px] sm:min-h-[38px] rounded-xl sm:rounded-[10px] border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] px-4 py-2 text-[14px] md:text-[15px] font-semibold text-[#475569] transition-colors cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="min-h-[46px] sm:min-h-[38px] rounded-xl sm:rounded-[10px] bg-[#243b70] hover:bg-[#1c2f5c] px-4 py-2 text-[14px] md:text-[15px] font-semibold text-white transition-colors cursor-pointer"
            >
              Cập nhật đơn
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface DeleteConfirmModalProps {
  order: OrderRecord | null;
  onClose: () => void;
  onConfirm: (order: OrderRecord) => void;
}

export const DeleteConfirmModal: React.FC<DeleteConfirmModalProps> = ({
  order,
  onClose,
  onConfirm,
}) => {
  if (!order) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[2px] sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-2xl border-t sm:border border-[#e2e8f0] shadow-xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1 rounded-full bg-[#cbd5e1]" />
        </div>

        <div className="p-5">
          <h3 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">Xác nhận xóa đơn hàng</h3>
          <p className="mt-2 text-[14px] md:text-[15px] text-[#475569] leading-relaxed">
            Bạn có chắc muốn xóa đơn{' '}
            <span className="font-semibold text-[#0f172a]">{order.maDon || order.khachHang}</span>{' '}
            của khách hàng <span className="font-semibold text-[#0f172a]">{order.khachHang}</span>{' '}
            khỏi danh sách hiển thị?
          </p>
        </div>
        <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2.5 px-5 py-3.5 bg-[#f8fafc] border-t border-[#e2e8f0]">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] sm:min-h-[38px] rounded-xl sm:rounded-[10px] border border-[#e2e8f0] bg-white hover:bg-[#f1f5f9] px-4 py-2 text-[14px] md:text-[15px] font-semibold text-[#475569] transition-colors cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={() => onConfirm(order)}
            className="min-h-[46px] sm:min-h-[38px] rounded-xl sm:rounded-[10px] bg-[#e11d48] hover:bg-[#be123c] px-4 py-2 text-[14px] md:text-[15px] font-semibold text-white transition-colors cursor-pointer"
          >
            Xóa đơn
          </button>
        </div>
      </div>
    </div>
  );
};
