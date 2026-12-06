import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { OrderLocalOverride, OrderRecord } from '../types/order';
import {
  extractPreReturnedCode,
  parseVNDInput,
} from '../services/sheetsApi';

interface PartialReturnModalProps {
  order: OrderRecord | null;
  onClose: () => void;
  onConfirm: (order: OrderRecord, productCode: string) => void;
}

export const PartialReturnModal: React.FC<PartialReturnModalProps> = ({
  order,
  onClose,
  onConfirm,
}) => {
  const [code, setCode] = useState('');

  useEffect(() => {
    if (order) {
      setCode(extractPreReturnedCode(order.ghiChu));
    }
  }, [order]);

  if (!order) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirm(order, code.trim());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[2px] sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border-t sm:border border-[#e2e8f0] shadow-xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1 rounded-full bg-[#cbd5e1]" />
        </div>

        <div className="flex items-center justify-between px-5 py-3.5 sm:py-4 border-b border-[#e2e8f0]">
          <div className="min-w-0 pr-2">
            <h3 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">Ghi nhận trả 1 phần</h3>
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
          <div>
            <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1.5">
              Mã sản phẩm đã trả trước
            </label>
            <input
              type="text"
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="VD: BTAM66 (để trống để xóa)"
              className="w-full h-[46px] sm:h-[42px] rounded-xl sm:rounded-[10px] border border-[#e2e8f0] bg-[#f8fafc] px-3.5 text-[14px] md:text-[15.5px] text-[#0f172a] focus:bg-white focus:border-[#243b70] focus:outline-none focus:ring-2 focus:ring-[#243b70]/12"
            />
            <p className="mt-1.5 text-[11.5px] md:text-[13.5px] text-[#64748b]">
              Sẽ lưu vào ghi chú dạng <span className="font-mono-code text-[#ea580c]">[Trả trước: MÃ SP]</span> và hiển thị ở cột Trả trước.
            </p>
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
  onClose: () => void;
  onSave: (order: OrderRecord, updates: OrderLocalOverride) => void;
}

export const EditOrderModal: React.FC<EditOrderModalProps> = ({
  order,
  staffList,
  onClose,
  onSave,
}) => {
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
      setNhanVien(order.nhanVien);
      setNgayLap(order.ngayLap);
      setMaHang(order.maHang);
      setSoLuong(order.soLuong);
      setTongTien(order.tongTien ? order.tongTien.toLocaleString('vi-VN') : '');
      setNgayHen(order.ngayHen);
      setGhiChu(order.ghiChu);
    }
  }, [order]);

  if (!order) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!khachHang.trim()) return;
    onSave(order, {
      khachHang: khachHang.trim(),
      maDon: maDon.trim(),
      loaiDon,
      nhanVien: nhanVien.trim(),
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
                  className={inputClass}
                >
                  <option value="Đặt mới">Đặt mới</option>
                  <option value="Lấy quầy">Lấy quầy</option>
                </select>
              </div>
              <div className="col-span-1">
                <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                  Nhân viên
                </label>
                <input
                  type="text"
                  list="edit-staff-list"
                  value={nhanVien}
                  onChange={(e) => setNhanVien(e.target.value)}
                  className={inputClass}
                />
                <datalist id="edit-staff-list">
                  {staffList.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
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
