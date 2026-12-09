import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardCheck,
  ExternalLink,
  Filter,
  Gift,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { formatDateVN, formatVND, getTodayVN } from '../services/sheetsApi';
import {
  BONUS_KPI_SHORT_STAFF,
  BONUS_STAFF_LIST,
  BONUS_STAFF_STYLE_BY_RANK,
  computeBillReward,
  type BillBonusRecord,
  type BonusSubTab,
  type ComboBonusRecord,
  type ThuCuMoiRecord,
  type VnttCategory,
  type VnttRecord,
  type VoucherSnRecord,
} from '../data/bonusReportData';
import {
  BONUS_SHEET_NAMES,
  deleteBonusRowFromSheet,
  postBonusRowToSheet,
  updateBonusRowInSheet,
  type LiveBonusData,
} from '../services/bonusApi';

interface BonusReportViewProps {
  activeSubTab: BonusSubTab;
  bonusData: LiveBonusData;
  isAdmin: boolean;
  onUpdateBonusData: (updater: (prev: LiveBonusData) => LiveBonusData) => void;
  onRefreshBonus: () => void;
  addModalTrigger: number;
  onNotify?: (type: 'success' | 'error', message: string) => void;
}

function parseVndInput(val: string): number {
  const digits = val.replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

function formatVndInput(val: string): string {
  const digits = val.replace(/[^\d]/g, '');
  return digits ? Number(digits).toLocaleString('vi-VN') : '';
}

export const BonusReportView: React.FC<BonusReportViewProps> = ({
  activeSubTab,
  bonusData,
  isAdmin,
  onUpdateBonusData,
  onRefreshBonus,
  addModalTrigger,
  onNotify,
}) => {
  // Per-tab search & staff filter
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStaff, setSelectedStaff] = useState<string | null>(null);
  const [isSubmittingInline, setIsSubmittingInline] = useState(false);
  const [deletingRowId, setDeletingRowId] = useState<string | null>(null);

  // Reset search & staff filter when switching sub-tab
  useEffect(() => {
    setSearchQuery('');
    setSelectedStaff(null);
  }, [activeSubTab]);

  // ==================== KPI TAB STATE ====================
  // Top selector strictly lists the 5 Video TikTok report rows (Link video 1..5)
  const kpiSelectableRows = useMemo(
    () => bonusData.kpiRows.filter((r) => r.type === 'input').slice(0, 5),
    [bonusData.kpiRows]
  );

  const [kpiSelectedRowIdx, setKpiSelectedRowIdx] = useState<number>(0);
  const [kpiSelectedStaffIdx, setKpiSelectedStaffIdx] = useState<number>(0);
  const [kpiDraftValue, setKpiDraftValue] = useState<string>('');
  const [isSavingKpi, setIsSavingKpi] = useState(false);
  const kpiInputRef = useRef<HTMLInputElement>(null);

  const safeKpiRowIdx =
    kpiSelectedRowIdx < kpiSelectableRows.length ? kpiSelectedRowIdx : 0;
  const selectedKpiRow = kpiSelectableRows[safeKpiRowIdx] || kpiSelectableRows[0];
  const kpiStaffNames =
    bonusData.kpiStaffNames.length > 0 ? bonusData.kpiStaffNames : [...BONUS_KPI_SHORT_STAFF];

  useEffect(() => {
    if (!selectedKpiRow) return;
    setKpiDraftValue(selectedKpiRow.values[kpiSelectedStaffIdx] || '');
  }, [selectedKpiRow, kpiSelectedStaffIdx]);

  const handleSaveKpiTopForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedKpiRow || isSavingKpi) return;
    const trimmed = kpiDraftValue.trim();

    // Build updated 5-staff values array for this exact Google Sheet row (rows 5..9 -> C5:G9)
    const nextVals = [...selectedKpiRow.values];
    while (nextVals.length < 5) nextVals.push('');
    nextVals[kpiSelectedStaffIdx] = trimmed;

    // Optimistic update in UI table
    onUpdateBonusData((prev) => ({
      ...prev,
      kpiRows: prev.kpiRows.map((row) => {
        if (row.type !== 'input' || row.rowIndex !== selectedKpiRow.rowIndex) return row;
        return { ...row, values: nextVals };
      }),
    }));

    // Preserve col A & col B on row 5 (merged header cell) while writing exact C..G row on Google Sheets
    const isFirstTikTokRow = Boolean(selectedKpiRow.sheetLabel) || safeKpiRowIdx === 0;
    const sheetRowPayload: Array<string | number> = [
      isFirstTikTokRow ? Number(selectedKpiRow.sheetStt) || 3 : '',
      isFirstTikTokRow
        ? selectedKpiRow.sheetLabel || 'BÁO CÁO VIDEO TIKTOK (5 VIDEO)'
        : '',
      nextVals[0] || '',
      nextVals[1] || '',
      nextVals[2] || '',
      nextVals[3] || '',
      nextVals[4] || '',
    ];

    setIsSavingKpi(true);
    try {
      const staffName = kpiStaffNames[kpiSelectedStaffIdx] || '';
      const { synced } = await updateBonusRowInSheet(
        BONUS_SHEET_NAMES.kpi,
        selectedKpiRow.rowIndex,
        sheetRowPayload
      );
      if (synced) {
        onRefreshBonus();
        onNotify?.(
          'success',
          `Đã cập nhật ${selectedKpiRow.label} của ${staffName} lên Google Sheets.`
        );
      } else {
        onNotify?.(
          'error',
          `Đã cập nhật ${selectedKpiRow.label} tạm trên máy, nhưng chưa đồng bộ được lên Google Sheets.`
        );
      }
    } finally {
      setIsSavingKpi(false);
    }
  };

  // ==================== VOUCHER SN INLINE FORM STATE ====================
  const [vNgay, setVNgay] = useState(getTodayVN());
  const [vSoHd, setVSoHd] = useState('');
  const [vTenKh, setVTenKh] = useState('');
  const [vSanPham, setVSanPham] = useState('');
  const [vThanhTien, setVThanhTien] = useState('');
  const [vNhanVien, setVNhanVien] = useState('');
  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null);
  const voucherHdRef = useRef<HTMLInputElement>(null);

  const handleSaveVoucherForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vSoHd.trim() || !vTenKh.trim() || !vNhanVien) {
      onNotify?.('error', 'Vui lòng nhập Số HĐ, Tên KH và chọn Nhân viên.');
      return;
    }

    const existingRow = editingVoucherId
      ? bonusData.voucherSn.find((r) => r.id === editingVoucherId)
      : undefined;
    const amount = parseVndInput(vThanhTien);
    const payload: VoucherSnRecord = {
      id: editingVoucherId || `vsn-${Date.now()}`,
      rowNumber: existingRow?.rowNumber,
      cuaHang: 'HT23',
      ngay: vNgay || getTodayVN(),
      soHd: vSoHd.trim(),
      tenKh: vTenKh.trim(),
      sanPham: vSanPham.trim(),
      thanhTien: amount,
      nhanVien: vNhanVien,
    };

    const rowValues: Array<string | number> = [
      payload.cuaHang,
      payload.ngay,
      payload.soHd,
      payload.tenKh,
      payload.sanPham,
      payload.thanhTien,
      payload.nhanVien,
    ];

    setIsSubmittingInline(true);

    if (editingVoucherId) {
      const res = await updateBonusRowInSheet(
        BONUS_SHEET_NAMES.voucherSn,
        existingRow?.rowNumber,
        rowValues,
        existingRow
          ? { col: 2, value: existingRow.soHd, col2: 3, value2: existingRow.tenKh }
          : undefined
      );
      setIsSubmittingInline(false);
      if (!res.synced) {
        onNotify?.(
          'error',
          res.unsupported
            ? 'Chưa cập nhật được trên Google Sheets: Apps Script hiện tại chưa có lệnh sửa (update).'
            : 'Cập nhật phiếu Voucher lên Google Sheets thất bại.'
        );
        return;
      }
      onUpdateBonusData((prev) => ({
        ...prev,
        voucherSn: prev.voucherSn.map((r) => (r.id === editingVoucherId ? payload : r)),
      }));
      onRefreshBonus();
      onNotify?.('success', 'Đã cập nhật phiếu Voucher Sinh Nhật lên Google Sheets.');
    } else {
      onUpdateBonusData((prev) => ({
        ...prev,
        voucherSn: [payload, ...prev.voucherSn],
      }));
      const res = await postBonusRowToSheet(BONUS_SHEET_NAMES.voucherSn, rowValues);
      if (res.synced) onRefreshBonus();
      setIsSubmittingInline(false);
      onNotify?.(
        'success',
        res.synced
          ? 'Đã lưu phiếu Voucher Sinh Nhật lên Google Sheets.'
          : 'Đã lưu tạm phiếu Voucher Sinh Nhật.'
      );
    }

    setEditingVoucherId(null);
    setVSoHd('');
    setVTenKh('');
    setVSanPham('');
    setVThanhTien('');
    setVNhanVien('');
  };

  const handleDeleteVoucher = async (row: VoucherSnRecord) => {
    if (deletingRowId) return;

    setDeletingRowId(row.id);
    const res = await deleteBonusRowFromSheet(BONUS_SHEET_NAMES.voucherSn, row.rowNumber, 7, {
      col: 2,
      value: row.soHd,
      col2: 3,
      value2: row.tenKh,
    });
    setDeletingRowId(null);

    if (!res.synced) {
      onNotify?.(
        'error',
        res.unsupported
          ? 'Chưa xóa được trên Google Sheets: Apps Script của bạn hiện chỉ có lệnh thêm dòng (chưa có lệnh delete). Hãy cập nhật hàm doPost trong Apps Script.'
          : 'Không thể xóa phiếu trên Google Sheets. Vui lòng thử lại.'
      );
      return;
    }

    onUpdateBonusData((prev) => ({
      ...prev,
      voucherSn: prev.voucherSn
        .filter((v) => v.id !== row.id)
        .map((v) =>
          row.rowNumber && v.rowNumber && v.rowNumber > row.rowNumber
            ? { ...v, rowNumber: v.rowNumber - 1 }
            : v
        ),
    }));
    onRefreshBonus();
    onNotify?.('success', `Đã xóa phiếu Voucher ${row.soHd} trên Google Sheets.`);
  };

  // ==================== THU CŨ MỚI INLINE FORM STATE ====================
  const [tHoaDonDoi, setTHoaDonDoi] = useState('');
  const [tKhachHang, setTKhachHang] = useState('');
  const [tSanPhamMoi, setTSanPhamMoi] = useState('');
  const [tThanhTien, setTThanhTien] = useState('');
  const [tNhanVien, setTNhanVien] = useState('');
  const [editingThuCuId, setEditingThuCuId] = useState<string | null>(null);
  const thuCuHdRef = useRef<HTMLInputElement>(null);

  const handleSaveThuCuForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tHoaDonDoi.trim() || !tKhachHang.trim() || !tNhanVien) {
      onNotify?.('error', 'Vui lòng nhập Hoá đơn đổi, Khách hàng và chọn Nhân viên.');
      return;
    }

    const existingRow = editingThuCuId
      ? bonusData.thuCuMoi.find((r) => r.id === editingThuCuId)
      : undefined;
    const amount = parseVndInput(tThanhTien);
    const payload: ThuCuMoiRecord = {
      id: editingThuCuId || `tcm-${Date.now()}`,
      rowNumber: existingRow?.rowNumber,
      cuaHang: 'HT23',
      hoaDonDoi: tHoaDonDoi.trim(),
      khachHang: tKhachHang.trim(),
      sanPhamMoi: tSanPhamMoi.trim(),
      thanhTien: amount,
      nhanVien: tNhanVien,
    };

    const rowValues: Array<string | number> = [
      payload.cuaHang,
      payload.hoaDonDoi,
      payload.khachHang,
      payload.sanPhamMoi,
      payload.thanhTien,
      payload.nhanVien,
    ];

    setIsSubmittingInline(true);

    if (editingThuCuId) {
      const res = await updateBonusRowInSheet(
        BONUS_SHEET_NAMES.thuCuMoi,
        existingRow?.rowNumber,
        rowValues,
        existingRow
          ? { col: 1, value: existingRow.hoaDonDoi, col2: 2, value2: existingRow.khachHang }
          : undefined
      );
      setIsSubmittingInline(false);
      if (!res.synced) {
        onNotify?.(
          'error',
          res.unsupported
            ? 'Chưa cập nhật được trên Google Sheets: Apps Script hiện tại chưa có lệnh sửa (update).'
            : 'Cập nhật phiếu Thu cũ đổi mới lên Google Sheets thất bại.'
        );
        return;
      }
      onUpdateBonusData((prev) => ({
        ...prev,
        thuCuMoi: prev.thuCuMoi.map((r) => (r.id === editingThuCuId ? payload : r)),
      }));
      onRefreshBonus();
      onNotify?.('success', 'Đã cập nhật phiếu Thu cũ đổi mới lên Google Sheets.');
    } else {
      onUpdateBonusData((prev) => ({
        ...prev,
        thuCuMoi: [payload, ...prev.thuCuMoi],
      }));
      const res = await postBonusRowToSheet(BONUS_SHEET_NAMES.thuCuMoi, rowValues);
      if (res.synced) onRefreshBonus();
      setIsSubmittingInline(false);
      onNotify?.(
        'success',
        res.synced
          ? 'Đã lưu phiếu Thu cũ đổi mới lên Google Sheets.'
          : 'Đã lưu tạm phiếu Thu cũ đổi mới.'
      );
    }

    setEditingThuCuId(null);
    setTHoaDonDoi('');
    setTKhachHang('');
    setTSanPhamMoi('');
    setTThanhTien('');
    setTNhanVien('');
  };

  const handleDeleteThuCu = async (row: ThuCuMoiRecord) => {
    if (deletingRowId) return;

    setDeletingRowId(row.id);
    const res = await deleteBonusRowFromSheet(BONUS_SHEET_NAMES.thuCuMoi, row.rowNumber, 6, {
      col: 1,
      value: row.hoaDonDoi,
      col2: 2,
      value2: row.khachHang,
    });
    setDeletingRowId(null);

    if (!res.synced) {
      onNotify?.(
        'error',
        res.unsupported
          ? 'Chưa xóa được trên Google Sheets: Apps Script của bạn hiện chỉ có lệnh thêm dòng (chưa có lệnh delete). Hãy cập nhật hàm doPost trong Apps Script.'
          : 'Không thể xóa phiếu trên Google Sheets. Vui lòng thử lại.'
      );
      return;
    }

    onUpdateBonusData((prev) => ({
      ...prev,
      thuCuMoi: prev.thuCuMoi
        .filter((t) => t.id !== row.id)
        .map((t) =>
          row.rowNumber && t.rowNumber && t.rowNumber > row.rowNumber
            ? { ...t, rowNumber: t.rowNumber - 1 }
            : t
        ),
    }));
    onRefreshBonus();
    onNotify?.('success', `Đã xóa phiếu Thu cũ mới ${row.hoaDonDoi} trên Google Sheets.`);
  };

  // ==================== ADD / EDIT MODAL FOR COMBO, BILL, VNTT ====================
  const [modalMode, setModalMode] = useState<'combo' | 'bill' | 'vntt' | null>(null);
  const [editingRecordId, setEditingRecordId] = useState<string | null>(null);

  // Combo draft
  const [cHoaDon, setCHoaDon] = useState('');
  const [cKhachHang, setCKhachHang] = useState('');
  const [c10K, setC10K] = useState('');
  const [c14K, setC14K] = useState('');
  const [c18K, setC18K] = useState('');
  const [cCharm24K, setCCharm24K] = useState('');
  const [cSlCombo, setCSlCombo] = useState('1');
  const [cThuong, setCThuong] = useState('40.000');
  const [cNhanVien, setCNhanVien] = useState<string>(BONUS_STAFF_LIST[0]);

  // Bill draft
  const [bHoaDon, setBHoaDon] = useState('');
  const [bMaHang, setBMaHang] = useState('');
  const [bGiaTri, setBGiaTri] = useState('');
  const [bNhanVien, setBNhanVien] = useState<string>(BONUS_STAFF_LIST[0]);

  // VNTT draft
  const [vnHoaDon, setVnHoaDon] = useState('');
  const [vnMaHang, setVnMaHang] = useState('');
  const [vnKhachHang, setVnKhachHang] = useState('');
  const [vnCategories, setVnCategories] = useState<VnttCategory[]>(['VNTT']);
  const [vnSoLuong, setVnSoLuong] = useState('1');
  const [vnThanhTien, setVnThanhTien] = useState('');
  const [vnNhanVien, setVnNhanVien] = useState<string>(BONUS_STAFF_LIST[3]);

  const openAddForActiveTab = () => {
    if (!isAdmin && activeSubTab !== 'voucher_sn' && activeSubTab !== 'thu_cu_moi') {
      return;
    }
    setEditingRecordId(null);
    if (activeSubTab === 'combo') {
      setCHoaDon('');
      setCKhachHang('');
      setC10K('');
      setC14K('');
      setC18K('');
      setCCharm24K('');
      setCSlCombo('1');
      setCThuong('40.000');
      setCNhanVien(BONUS_STAFF_LIST[0]);
      setModalMode('combo');
    } else if (activeSubTab === 'bill') {
      setBHoaDon('');
      setBMaHang('');
      setBGiaTri('');
      setBNhanVien(BONUS_STAFF_LIST[0]);
      setModalMode('bill');
    } else if (activeSubTab === 'vntt') {
      setVnHoaDon('');
      setVnMaHang('');
      setVnKhachHang('');
      setVnCategories(['VNTT']);
      setVnSoLuong('1');
      setVnThanhTien('');
      setVnNhanVien(BONUS_STAFF_LIST[3]);
      setModalMode('vntt');
    } else if (activeSubTab === 'voucher_sn') {
      setEditingVoucherId(null);
      voucherHdRef.current?.focus();
    } else if (activeSubTab === 'thu_cu_moi') {
      setEditingThuCuId(null);
      thuCuHdRef.current?.focus();
    } else if (activeSubTab === 'kpi') {
      kpiInputRef.current?.focus();
    }
  };

  const prevTriggerRef = useRef(addModalTrigger);
  useEffect(() => {
    if (addModalTrigger !== prevTriggerRef.current) {
      prevTriggerRef.current = addModalTrigger;
      openAddForActiveTab();
    }
  });

  const openEditCombo = (rec: ComboBonusRecord) => {
    setEditingRecordId(rec.id);
    setCHoaDon(rec.hoaDon);
    setCKhachHang(rec.khachHang);
    setC10K(rec.sp10K);
    setC14K(rec.sp14K);
    setC18K(rec.sp18K);
    setCCharm24K(rec.charm24K);
    setCSlCombo(String(rec.slCombo));
    setCThuong(rec.thuong.toLocaleString('vi-VN'));
    setCNhanVien(rec.nhanVien);
    setModalMode('combo');
  };

  const openEditBill = (rec: BillBonusRecord) => {
    setEditingRecordId(rec.id);
    setBHoaDon(rec.hoaDon);
    setBMaHang(rec.maHang);
    setBGiaTri(rec.giaTriBill.toLocaleString('vi-VN'));
    setBNhanVien(rec.nhanVien);
    setModalMode('bill');
  };

  const openEditVntt = (rec: VnttRecord) => {
    setEditingRecordId(rec.id);
    setVnHoaDon(rec.hoaDon);
    setVnMaHang(rec.maHang);
    setVnKhachHang(rec.khachHang);
    setVnCategories(rec.phanLoai.length > 0 ? rec.phanLoai : ['VNTT']);
    setVnSoLuong(String(rec.soLuong));
    setVnThanhTien(rec.thanhTien.toLocaleString('vi-VN'));
    setVnNhanVien(rec.nhanVien);
    setModalMode('vntt');
  };

  const handleSubmitModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (modalMode === 'combo') {
      if (!cHoaDon.trim() || !cKhachHang.trim()) return;
      const sl = Math.max(1, Number(cSlCombo) || 1);
      const rewardVal = parseVndInput(cThuong) || sl * 40000;
      const payload: ComboBonusRecord = {
        id: editingRecordId || `cb-${Date.now()}`,
        hoaDon: cHoaDon.trim(),
        khachHang: cKhachHang.trim(),
        sp10K: c10K.trim(),
        sp14K: c14K.trim(),
        sp18K: c18K.trim(),
        charm24K: cCharm24K.trim(),
        slCombo: sl,
        thuong: rewardVal,
        nhanVien: cNhanVien,
      };
      onUpdateBonusData((prev) => ({
        ...prev,
        combo: editingRecordId
          ? prev.combo.map((r) => (r.id === editingRecordId ? payload : r))
          : [payload, ...prev.combo],
        // Clear static sheet override summary so totals recalculate accurately after local edits
        comboStaffSummary: [],
      }));
      onNotify?.('success', editingRecordId ? 'Đã cập nhật đơn Combo.' : 'Đã thêm đơn thưởng Combo.');
    } else if (modalMode === 'bill') {
      if (!bHoaDon.trim()) return;
      const payload: BillBonusRecord = {
        id: editingRecordId || `bl-${Date.now()}`,
        hoaDon: bHoaDon.trim(),
        maHang: bMaHang.trim(),
        giaTriBill: parseVndInput(bGiaTri),
        nhanVien: bNhanVien,
      };
      onUpdateBonusData((prev) => ({
        ...prev,
        bill: editingRecordId
          ? prev.bill.map((r) => (r.id === editingRecordId ? payload : r))
          : [payload, ...prev.bill],
        billStaffSummary: [],
      }));
      onNotify?.('success', editingRecordId ? 'Đã cập nhật đơn thưởng Bill.' : 'Đã thêm đơn thưởng Bill.');
    } else if (modalMode === 'vntt') {
      if (!vnHoaDon.trim()) return;
      const payload: VnttRecord = {
        id: editingRecordId || `vn-${Date.now()}`,
        hoaDon: vnHoaDon.trim(),
        maHang: vnMaHang.trim(),
        khachHang: vnKhachHang.trim(),
        phanLoai: vnCategories.length > 0 ? vnCategories : ['VNTT'],
        soLuong: Math.max(1, Number(vnSoLuong) || 1),
        thanhTien: parseVndInput(vnThanhTien),
        nhanVien: vnNhanVien,
      };
      onUpdateBonusData((prev) => ({
        ...prev,
        vntt: editingRecordId
          ? prev.vntt.map((r) => (r.id === editingRecordId ? payload : r))
          : [payload, ...prev.vntt],
      }));
      onNotify?.('success', editingRecordId ? 'Đã cập nhật đơn VNTT.' : 'Đã thêm đơn VNTT & TTP.');
    }
    setModalMode(null);
    setEditingRecordId(null);
  };

  const toggleStaffFilter = (name: string) => {
    setSelectedStaff((prev) => (prev === name ? null : name));
  };

  // ==================== AGGREGATIONS FOR TAB 1 (COMBO) ====================
  const comboSummary = useMemo(() => {
    const map = new Map<string, { combos: number; reward: number }>();
    for (const s of BONUS_STAFF_LIST) map.set(s, { combos: 0, reward: 0 });

    if (bonusData.comboStaffSummary.length > 0) {
      for (const s of bonusData.comboStaffSummary) {
        map.set(s.name, { combos: s.count, reward: s.reward });
      }
    } else {
      for (const r of bonusData.combo) {
        const cur = map.get(r.nhanVien) || { combos: 0, reward: 0 };
        cur.combos += r.slCombo;
        cur.reward += r.thuong;
        map.set(r.nhanVien, cur);
      }
    }

    const rows = Array.from(map.entries())
      .map(([name, val]) => ({ name, ...val }))
      .sort((a, b) => b.reward - a.reward || b.combos - a.combos)
      .map((row, idx) => ({
        ...row,
        dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
        bar: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].bar,
      }));
    const totalCombos = rows.reduce((s, r) => s + r.combos, 0);
    const totalReward = rows.reduce((s, r) => s + r.reward, 0);
    const maxReward = Math.max(1, ...rows.map((r) => r.reward));
    return { rows, totalCombos, totalReward, maxReward };
  }, [bonusData.combo, bonusData.comboStaffSummary]);

  const filteredCombo = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bonusData.combo.filter((r) => {
      if (selectedStaff && r.nhanVien !== selectedStaff) return false;
      if (!q) return true;
      return (
        r.hoaDon.toLowerCase().includes(q) ||
        r.khachHang.toLowerCase().includes(q) ||
        r.sp10K.toLowerCase().includes(q) ||
        r.sp14K.toLowerCase().includes(q) ||
        r.sp18K.toLowerCase().includes(q) ||
        r.charm24K.toLowerCase().includes(q) ||
        r.nhanVien.toLowerCase().includes(q)
      );
    });
  }, [bonusData.combo, searchQuery, selectedStaff]);

  // ==================== AGGREGATIONS FOR TAB 2 (BILL) ====================
  const billSummary = useMemo(() => {
    const map = new Map<string, { c15to25: number; cGe25: number; total: number; reward: number }>();
    for (const s of BONUS_STAFF_LIST) map.set(s, { c15to25: 0, cGe25: 0, total: 0, reward: 0 });
    for (const r of bonusData.bill) {
      const cur = map.get(r.nhanVien) || { c15to25: 0, cGe25: 0, total: 0, reward: 0 };
      if (r.giaTriBill >= 25_000_000) {
        cur.cGe25 += 1;
      } else {
        cur.c15to25 += 1;
      }
      cur.total += 1;
      cur.reward += computeBillReward(r.giaTriBill);
      map.set(r.nhanVien, cur);
    }

    // Apply exact rounded sheet rewards when present
    if (bonusData.billStaffSummary.length > 0) {
      for (const s of bonusData.billStaffSummary) {
        const cur = map.get(s.name);
        if (cur) {
          cur.reward = s.reward;
        }
      }
    }

    const rows = Array.from(map.entries())
      .map(([name, val]) => ({ name, ...val }))
      .sort((a, b) => b.reward - a.reward || b.total - a.total)
      .map((row, idx) => ({
        ...row,
        dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
        bar: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].bar,
      }));
    const totalBills = rows.reduce((s, r) => s + r.total, 0);
    const totalReward = rows.reduce((s, r) => s + r.reward, 0);
    const maxReward = Math.max(1, ...rows.map((r) => r.reward));
    return { rows, totalBills, totalReward, maxReward };
  }, [bonusData.bill, bonusData.billStaffSummary]);

  const filteredBill = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bonusData.bill.filter((r) => {
      if (selectedStaff && r.nhanVien !== selectedStaff) return false;
      if (!q) return true;
      return (
        r.hoaDon.toLowerCase().includes(q) ||
        r.maHang.toLowerCase().includes(q) ||
        r.nhanVien.toLowerCase().includes(q)
      );
    });
  }, [bonusData.bill, searchQuery, selectedStaff]);

  // ==================== AGGREGATIONS FOR TAB 3 (VNTT) ====================
  const vnttSummary = useMemo(() => {
    const map = new Map<string, { orders: number; revenue: number }>();
    for (const r of bonusData.vntt) {
      const cur = map.get(r.nhanVien) || { orders: 0, revenue: 0 };
      cur.orders += 1;
      cur.revenue += r.thanhTien;
      map.set(r.nhanVien, cur);
    }
    const rows = Array.from(map.entries())
      .map(([name, val]) => ({ name, ...val }))
      .sort((a, b) => b.revenue - a.revenue || b.orders - a.orders)
      .map((row, idx) => ({
        ...row,
        dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
        bar: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].bar,
      }));
    const totalOrders = rows.reduce((s, r) => s + r.orders, 0);
    const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0);
    const maxRevenue = Math.max(1, ...rows.map((r) => r.revenue));
    return { rows, totalOrders, totalRevenue, maxRevenue };
  }, [bonusData.vntt]);

  const filteredVntt = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bonusData.vntt.filter((r) => {
      if (selectedStaff && r.nhanVien !== selectedStaff) return false;
      if (!q) return true;
      return (
        r.hoaDon.toLowerCase().includes(q) ||
        r.maHang.toLowerCase().includes(q) ||
        r.khachHang.toLowerCase().includes(q) ||
        r.nhanVien.toLowerCase().includes(q)
      );
    });
  }, [bonusData.vntt, searchQuery, selectedStaff]);

  // ==================== FILTERED TAB 5 (VOUCHER SN) & TAB 6 (THU CŨ MỚI) ====================
  const filteredVoucherSn = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bonusData.voucherSn.filter((r) => {
      if (selectedStaff && r.nhanVien !== selectedStaff) return false;
      if (!q) return true;
      return (
        r.soHd.toLowerCase().includes(q) ||
        r.tenKh.toLowerCase().includes(q) ||
        r.sanPham.toLowerCase().includes(q) ||
        r.nhanVien.toLowerCase().includes(q)
      );
    });
  }, [bonusData.voucherSn, searchQuery, selectedStaff]);

  const voucherStaffPills = useMemo(() => {
    const names = Array.from(
      new Set([
        ...bonusData.voucherStaffOptions,
        ...bonusData.voucherSn.map((r) => r.nhanVien).filter(Boolean),
      ])
    );
    return names.map((name, idx) => ({
      name,
      dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
    }));
  }, [bonusData.voucherStaffOptions, bonusData.voucherSn]);

  const filteredThuCu = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bonusData.thuCuMoi.filter((r) => {
      if (selectedStaff && r.nhanVien !== selectedStaff) return false;
      if (!q) return true;
      return (
        r.hoaDonDoi.toLowerCase().includes(q) ||
        r.khachHang.toLowerCase().includes(q) ||
        r.sanPhamMoi.toLowerCase().includes(q) ||
        r.nhanVien.toLowerCase().includes(q)
      );
    });
  }, [bonusData.thuCuMoi, searchQuery, selectedStaff]);

  const thuCuStaffPills = useMemo(() => {
    const names = Array.from(
      new Set([
        ...bonusData.thuCuStaffOptions,
        ...bonusData.thuCuMoi.map((r) => r.nhanVien).filter(Boolean),
      ])
    );
    return names.map((name, idx) => ({
      name,
      dot: BONUS_STAFF_STYLE_BY_RANK[idx % BONUS_STAFF_STYLE_BY_RANK.length].dot,
    }));
  }, [bonusData.thuCuStaffOptions, bonusData.thuCuMoi]);

  // Reusable Search + Staff Pills Bar
  const renderFilterBar = (
    placeholder: string,
    staffPills: Array<{ name: string; dot: string }>
  ) => (
    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2 sm:gap-3">
      <div className="relative w-full lg:w-[270px] shrink-0">
        <Search className="w-3.5 h-3.5 text-[#94a3b8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={placeholder}
          className="w-full h-[34px] sm:h-[38px] rounded-xl border border-[#e2e8f0] bg-white pl-9 pr-3 text-[12px] sm:text-[12.5px] md:text-[14.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#243b70] focus:outline-none"
        />
      </div>

      <div className="flex flex-wrap sm:flex-nowrap items-center gap-1 sm:gap-1.5 sm:overflow-x-auto no-scrollbar pb-0.5">
        <span className="hidden sm:inline-flex items-center gap-1 text-[11.5px] md:text-[13.5px] font-medium text-[#64748b] mr-1 shrink-0">
          <Filter className="w-3.5 h-3.5" />
          <span>Nhân viên:</span>
        </span>
        <button
          type="button"
          onClick={() => setSelectedStaff(null)}
          className={`px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-[11.5px] md:text-[13.5px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            selectedStaff === null
              ? 'bg-[#243b70] text-white shadow-xs'
              : 'bg-white border border-[#e2e8f0] text-[#475569] hover:border-[#cbd5e1]'
          }`}
        >
          Tất cả
        </button>
        {staffPills.map((p) => {
          const active = selectedStaff === p.name;
          return (
            <button
              key={p.name}
              type="button"
              onClick={() => toggleStaffFilter(p.name)}
              className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#243b70] text-white border border-[#243b70]'
                  : 'bg-white border border-[#e2e8f0] text-[#334155] hover:border-[#cbd5e1]'
              }`}
            >
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: active ? '#ffffff' : p.dot }}
              />
              <span>{p.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="space-y-2.5 sm:space-y-4">
      {/* ==================== TAB 1: BC THƯỞNG COMBO ==================== */}
      {activeSubTab === 'combo' && (
        <>
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-4">
              <div className="flex items-center gap-2 sm:gap-3">
                <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef2fb] text-[#243b70] flex items-center justify-center shrink-0">
                  <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </div>
                <div>
                  <h2 className="text-[13px] sm:text-[14px] md:text-[16.5px] font-bold text-[#0f172a]">
                    Thưởng Combo theo nhân viên
                  </h2>
                  <p className="hidden sm:block text-[11.5px] md:text-[13.5px] text-[#64748b]">
                    Nhấn vào từng nhân viên để lọc nhanh danh sách hoá đơn bên dưới
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 sm:gap-4 text-[11.5px] sm:text-[12.5px] md:text-[14.5px] tabular-nums">
                <span className="text-[#64748b]">
                  Tổng:{' '}
                  <strong className="font-extrabold text-[#0f172a]">
                    {comboSummary.totalCombos}
                  </strong>
                </span>
                <span className="text-[#64748b]">
                  Thưởng:{' '}
                  <strong className="font-extrabold text-[#243b70]">
                    {formatVND(comboSummary.totalReward)}
                  </strong>
                </span>
              </div>
            </div>

            <div className="space-y-1.5 sm:space-y-2.5">
              {comboSummary.rows.map((row) => {
                const widthPct =
                  row.reward > 0 ? Math.max(5, (row.reward / comboSummary.maxReward) * 100) : 3.5;
                const isSelected = selectedStaff === row.name;
                return (
                  <button
                    key={row.name}
                    type="button"
                    onClick={() => toggleStaffFilter(row.name)}
                    className={`w-full text-left rounded-xl border px-2.5 py-2 sm:px-4 sm:py-3 transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-4 ${
                      isSelected
                        ? 'bg-[#eff6ff]/70 border-[#243b70] ring-1 ring-[#243b70]/15'
                        : 'bg-[#fcfdff] border-[#edf1f7] hover:border-[#cbd5e1] hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 sm:w-[195px] shrink-0">
                      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: row.dot }}
                        />
                        <span className="text-[12px] sm:text-[13px] md:text-[15px] font-bold text-[#0f172a] truncate">
                          {row.name}
                        </span>
                      </div>
                      <span className="sm:hidden text-[11.5px] font-extrabold text-[#0f172a] tabular-nums shrink-0">
                        <span className="text-[10.5px] font-medium text-[#64748b] mr-1.5">{row.combos} cb ·</span>
                        {formatVND(row.reward)}
                      </span>
                    </div>

                    <div className="flex-1 h-[7px] sm:h-[10px] rounded-full bg-[#f1f5f9] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${widthPct}%`, backgroundColor: row.bar }}
                      />
                    </div>

                    <div className="hidden sm:flex items-center justify-end gap-3 w-[165px] shrink-0 tabular-nums">
                      <span className="text-[11.5px] md:text-[13.5px] text-[#64748b]">{row.combos} combo</span>
                      <span className="text-[13px] md:text-[15px] font-extrabold text-[#0f172a] w-[82px] text-right">
                        {formatVND(row.reward)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {renderFilterBar(
            'Tìm hoá đơn, khách hàng, mã SP...',
            comboSummary.rows.map((r) => ({ name: r.name, dot: r.dot }))
          )}

          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-5 py-2.5 sm:py-3.5 border-b border-[#eef2f6] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#9333ea] shrink-0" />
                <h3 className="text-[12.5px] sm:text-[13.5px] md:text-[15.5px] font-bold text-[#0f172a] truncate">
                  Danh sách hoá đơn đạt thưởng Combo
                </h3>
              </div>
              <span className="text-[11px] sm:text-[12px] md:text-[14px] font-medium text-[#64748b] tabular-nums shrink-0">
                {filteredCombo.length} bản ghi
              </span>
            </div>

            {/* Mobile Compact Card View (Zero Horizontal Scroll) */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {filteredCombo.length === 0 ? (
                <div className="py-8 px-4 text-center text-[12px] text-[#64748b]">
                  Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                </div>
              ) : (
                filteredCombo.map((row) => (
                  <div key={row.id} className="px-3 py-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono-code text-[11.5px] font-bold text-[#1e3a8a] truncate">
                          {row.hoaDon}
                        </span>
                        <span className="inline-flex items-center justify-center rounded-md bg-[#dcfce7] px-1.5 py-0.5 text-[10.5px] font-bold text-[#15803d] tabular-nums shrink-0">
                          {row.slCombo} CB
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[11px] font-semibold text-[#475569] truncate max-w-[115px]">
                          {row.nhanVien}
                        </span>
                        {isAdmin && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditCombo(row)}
                              title="Chỉnh sửa"
                              className="p-1 rounded-md text-[#64748b] hover:text-[#243b70] bg-[#f8fafc] border border-[#e2e8f0]"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onUpdateBonusData((prev) => ({
                                  ...prev,
                                  combo: prev.combo.filter((c) => c.id !== row.id),
                                  comboStaffSummary: [],
                                }));
                                onNotify?.('success', `Đã xóa đơn Combo ${row.hoaDon}.`);
                              }}
                              title="Xóa"
                              className="p-1 rounded-md text-[#ef4444] bg-[#fef2f2] border border-[#fecaca]"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="text-[12px] font-semibold text-[#0f172a] leading-snug">
                      {row.khachHang}
                    </div>
                    {(row.sp10K || row.sp14K || row.sp18K || row.charm24K) && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {row.sp10K && (
                          <span className="inline-flex items-center rounded bg-[#f1f5f9] px-1.5 py-0.5 text-[10.5px] text-[#334155]">
                            <strong className="mr-1 text-[#64748b]">10K:</strong>{row.sp10K}
                          </span>
                        )}
                        {row.sp14K && (
                          <span className="inline-flex items-center rounded bg-[#f1f5f9] px-1.5 py-0.5 text-[10.5px] text-[#334155]">
                            <strong className="mr-1 text-[#64748b]">14K:</strong>{row.sp14K}
                          </span>
                        )}
                        {row.sp18K && (
                          <span className="inline-flex items-center rounded bg-[#f1f5f9] px-1.5 py-0.5 text-[10.5px] text-[#334155]">
                            <strong className="mr-1 text-[#64748b]">18K:</strong>{row.sp18K}
                          </span>
                        )}
                        {row.charm24K && (
                          <span className="inline-flex items-center rounded bg-[#fef9c3] px-1.5 py-0.5 text-[10.5px] text-[#854d0e]">
                            <strong className="mr-1">24K:</strong>{row.charm24K}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[1180px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-3 pl-5 pr-3">Hoá đơn</th>
                    <th className="py-3 px-3">Khách hàng</th>
                    <th className="py-3 px-3">10K</th>
                    <th className="py-3 px-3">14K</th>
                    <th className="py-3 px-3">18K</th>
                    <th className="py-3 px-3">Charm 24K</th>
                    <th className="py-3 px-3 text-center">SL Combo</th>
                    <th className="py-3 px-3">Nhân viên</th>
                    <th className="py-3 pl-3 pr-5 text-right w-[80px]">Sửa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] md:text-[14.5px]">
                  {filteredCombo.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-[#64748b]">
                        Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    filteredCombo.map((row) => (
                      <tr key={row.id} className="hover:bg-[#f8fafc]/80">
                        <td className="py-3 pl-5 pr-3 font-mono-code text-[12px] md:text-[14px] text-[#334155] whitespace-nowrap">
                          {row.hoaDon}
                        </td>
                        <td className="py-3 px-3 font-semibold text-[#0f172a] whitespace-nowrap">
                          {row.khachHang}
                        </td>
                        <td className="py-3 px-3 text-[12px] md:text-[14px] text-[#334155]">
                          {row.sp10K || <span className="text-[#94a3b8]">—</span>}
                        </td>
                        <td className="py-3 px-3 text-[12px] md:text-[14px] text-[#334155]">
                          {row.sp14K || <span className="text-[#94a3b8]">—</span>}
                        </td>
                        <td className="py-3 px-3 text-[12px] md:text-[14px] text-[#334155]">
                          {row.sp18K || <span className="text-[#94a3b8]">—</span>}
                        </td>
                        <td className="py-3 px-3 text-[12px] md:text-[14px] text-[#334155]">
                          {row.charm24K || <span className="text-[#94a3b8]">—</span>}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span className="inline-flex items-center justify-center min-w-[26px] rounded-md bg-[#dcfce7] px-2 py-0.5 text-[11.5px] md:text-[13.5px] font-bold text-[#15803d] tabular-nums">
                            {row.slCombo}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-medium text-[#334155] whitespace-nowrap">
                          {row.nhanVien}
                        </td>
                        <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                          {isAdmin ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openEditCombo(row)}
                                title="Chỉnh sửa"
                                className="p-1 rounded-md text-[#64748b] hover:text-[#243b70] hover:bg-[#eff6ff] cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onUpdateBonusData((prev) => ({
                                    ...prev,
                                    combo: prev.combo.filter((c) => c.id !== row.id),
                                    comboStaffSummary: [],
                                  }));
                                  onNotify?.('success', `Đã xóa đơn Combo ${row.hoaDon}.`);
                                }}
                                title="Xóa"
                                className="p-1 rounded-md text-[#ef4444] hover:text-[#dc2626] hover:bg-[#fee2e2] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-[#cbd5e1]">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ==================== TAB 2: BC THƯỞNG BILL ==================== */}
      {activeSubTab === 'bill' && (
        <>
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-4">
              <div className="flex items-center gap-2 sm:gap-3">
                <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef2fb] text-[#243b70] flex items-center justify-center shrink-0">
                  <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </div>
                <div>
                  <h2 className="text-[13px] sm:text-[14px] md:text-[16.5px] font-bold text-[#0f172a]">
                    Thưởng Bill theo nhân viên
                  </h2>
                  <p className="hidden sm:block text-[11.5px] md:text-[13.5px] text-[#64748b]">
                    Nhấn vào từng nhân viên để lọc nhanh danh sách hoá đơn bên dưới
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 sm:gap-4 text-[11.5px] sm:text-[12.5px] md:text-[14.5px] tabular-nums">
                <span className="text-[#64748b]">
                  Tổng:{' '}
                  <strong className="font-extrabold text-[#0f172a]">
                    {billSummary.totalBills}
                  </strong>
                </span>
                <span className="text-[#64748b]">
                  Thưởng:{' '}
                  <strong className="font-extrabold text-[#243b70]">
                    {formatVND(billSummary.totalReward)}
                  </strong>
                </span>
              </div>
            </div>

            <div className="space-y-1.5 sm:space-y-2.5">
              {billSummary.rows.map((row) => {
                const widthPct =
                  row.reward > 0 ? Math.max(5, (row.reward / billSummary.maxReward) * 100) : 3.5;
                const isSelected = selectedStaff === row.name;
                return (
                  <button
                    key={row.name}
                    type="button"
                    onClick={() => toggleStaffFilter(row.name)}
                    className={`w-full text-left rounded-xl border px-2.5 py-2 sm:px-4 sm:py-3 transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-4 ${
                      isSelected
                        ? 'bg-[#eff6ff]/70 border-[#243b70] ring-1 ring-[#243b70]/15'
                        : 'bg-[#fcfdff] border-[#edf1f7] hover:border-[#cbd5e1] hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 sm:w-[195px] shrink-0">
                      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: row.dot }}
                        />
                        <span className="text-[12px] sm:text-[13px] md:text-[15px] font-bold text-[#0f172a] truncate">
                          {row.name}
                        </span>
                      </div>
                      <span className="sm:hidden text-[11.5px] font-extrabold text-[#0f172a] tabular-nums shrink-0">
                        <span className="text-[10.5px] font-medium text-[#64748b] mr-1.5">
                          {row.total} bill ·
                        </span>
                        {formatVND(row.reward)}
                      </span>
                    </div>

                    <div className="flex-1 h-[7px] sm:h-[10px] rounded-full bg-[#f1f5f9] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${widthPct}%`, backgroundColor: row.bar }}
                      />
                    </div>

                    <div className="hidden sm:flex items-center justify-end gap-2.5 w-[265px] shrink-0 tabular-nums text-[11.5px] md:text-[13.5px] text-[#64748b]">
                      <span>
                        15-25: <strong className="text-[#0f172a]">{row.c15to25}</strong>
                      </span>
                      <span>·</span>
                      <span>
                        ≥25: <strong className="text-[#0f172a]">{row.cGe25}</strong>
                      </span>
                      <span>·</span>
                      <span>
                        Tổng: <strong className="text-[#0f172a]">{row.total}</strong>
                      </span>
                      <span className="text-[13px] md:text-[15px] font-extrabold text-[#0f172a] w-[82px] text-right">
                        {formatVND(row.reward)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {renderFilterBar(
            'Tìm hoá đơn, nhân viên...',
            billSummary.rows.map((r) => ({ name: r.name, dot: r.dot }))
          )}

          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-5 py-2.5 sm:py-3.5 border-b border-[#eef2f6] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#9333ea] shrink-0" />
                <h3 className="text-[12.5px] sm:text-[13.5px] md:text-[15.5px] font-bold text-[#0f172a] truncate">
                  Danh sách hoá đơn đạt thưởng Bill
                </h3>
              </div>
              <span className="text-[11px] sm:text-[12px] md:text-[14px] font-medium text-[#64748b] tabular-nums shrink-0">
                {filteredBill.length} bản ghi
              </span>
            </div>

            {/* Mobile Compact Card View (Zero Horizontal Scroll) */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {filteredBill.length === 0 ? (
                <div className="py-8 px-4 text-center text-[12px] text-[#64748b]">
                  Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                </div>
              ) : (
                filteredBill.map((row) => {
                  const isOver25 = row.giaTriBill >= 25_000_000;
                  return (
                    <div key={row.id} className="px-3 py-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono-code text-[11.5px] font-bold text-[#1e3a8a] truncate">
                            {row.hoaDon}
                          </span>
                          <span
                            className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${
                              isOver25
                                ? 'bg-[#dcfce7] text-[#15803d]'
                                : 'bg-[#dbeafe] text-[#1d4ed8]'
                            }`}
                          >
                            {isOver25 ? '≥ 25tr' : '15–25tr'}
                          </span>
                        </div>
                        <span className="text-[12.5px] font-extrabold text-[#0f172a] tabular-nums shrink-0">
                          {formatVND(row.giaTriBill)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#475569]">
                        <span className="truncate">{row.maHang || '—'}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="font-semibold text-[#334155]">{row.nhanVien}</span>
                          {isAdmin && (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditBill(row)}
                                title="Chỉnh sửa"
                                className="p-1 rounded-md text-[#64748b] hover:text-[#243b70] bg-[#f8fafc] border border-[#e2e8f0]"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onUpdateBonusData((prev) => ({
                                    ...prev,
                                    bill: prev.bill.filter((b) => b.id !== row.id),
                                    billStaffSummary: [],
                                  }));
                                  onNotify?.('success', `Đã xóa đơn thưởng Bill ${row.hoaDon}.`);
                                }}
                                title="Xóa"
                                className="p-1 rounded-md text-[#ef4444] bg-[#fef2f2] border border-[#fecaca]"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[1040px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-3 pl-5 pr-3">Hoá đơn</th>
                    <th className="py-3 px-3">Mã hàng</th>
                    <th className="py-3 px-3">Phân loại bill</th>
                    <th className="py-3 px-3 text-right">Giá trị bill</th>
                    <th className="py-3 px-4">Nhân viên</th>
                    <th className="py-3 pl-3 pr-5 text-right w-[80px]">Sửa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] md:text-[14.5px]">
                  {filteredBill.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-[#64748b]">
                        Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    filteredBill.map((row) => {
                      const isOver25 = row.giaTriBill >= 25_000_000;
                      return (
                        <tr key={row.id} className="hover:bg-[#f8fafc]/80">
                          <td className="py-3 pl-5 pr-3 font-mono-code text-[12px] md:text-[14px] text-[#334155] whitespace-nowrap">
                            {row.hoaDon}
                          </td>
                          <td className="py-3 px-3 text-[12px] md:text-[14px] text-[#334155]">{row.maHang}</td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center rounded-md px-2.5 py-0.5 text-[11px] md:text-[13px] font-bold ${
                                isOver25
                                  ? 'bg-[#dcfce7] text-[#15803d]'
                                  : 'bg-[#dbeafe] text-[#1d4ed8]'
                              }`}
                            >
                              {isOver25 ? 'Bill từ 25tr' : 'Bill từ 15 tr - 25tr'}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-extrabold text-[#0f172a] tabular-nums whitespace-nowrap">
                            {formatVND(row.giaTriBill)}
                          </td>
                          <td className="py-3 px-4 font-medium text-[#334155] whitespace-nowrap">
                            {row.nhanVien}
                          </td>
                          <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                            {isAdmin ? (
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openEditBill(row)}
                                  title="Chỉnh sửa"
                                  className="p-1 rounded-md text-[#64748b] hover:text-[#243b70] hover:bg-[#eff6ff] cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onUpdateBonusData((prev) => ({
                                      ...prev,
                                      bill: prev.bill.filter((b) => b.id !== row.id),
                                      billStaffSummary: [],
                                    }));
                                    onNotify?.('success', `Đã xóa đơn thưởng Bill ${row.hoaDon}.`);
                                  }}
                                  title="Xóa"
                                  className="p-1 rounded-md text-[#ef4444] hover:text-[#dc2626] hover:bg-[#fee2e2] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-[#cbd5e1]">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ==================== TAB 3: BC VNTT ==================== */}
      {activeSubTab === 'vntt' && (
        <>
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-4">
              <div className="flex items-center gap-2 sm:gap-3">
                <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef2fb] text-[#243b70] flex items-center justify-center shrink-0">
                  <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </div>
                <div>
                  <h2 className="text-[13px] sm:text-[14px] md:text-[16.5px] font-bold text-[#0f172a]">
                    Doanh số VNTT & TTP theo nhân viên
                  </h2>
                  <p className="hidden sm:block text-[11.5px] md:text-[13.5px] text-[#64748b]">
                    Nhấn vào từng nhân viên để lọc nhanh danh sách hoá đơn bên dưới
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 sm:gap-4 text-[11.5px] sm:text-[12.5px] md:text-[14.5px] tabular-nums">
                <span className="text-[#64748b]">
                  Đơn:{' '}
                  <strong className="font-extrabold text-[#0f172a]">
                    {vnttSummary.totalOrders}
                  </strong>
                </span>
                <span className="text-[#64748b]">
                  Tổng:{' '}
                  <strong className="font-extrabold text-[#243b70]">
                    {formatVND(vnttSummary.totalRevenue)}
                  </strong>
                </span>
              </div>
            </div>

            <div className="space-y-1.5 sm:space-y-2.5">
              {vnttSummary.rows.map((row) => {
                const widthPct = Math.max(4, (row.revenue / vnttSummary.maxRevenue) * 100);
                const isSelected = selectedStaff === row.name;
                return (
                  <button
                    key={row.name}
                    type="button"
                    onClick={() => toggleStaffFilter(row.name)}
                    className={`w-full text-left rounded-xl border px-2.5 py-2 sm:px-4 sm:py-3 transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-4 ${
                      isSelected
                        ? 'bg-[#eff6ff]/70 border-[#243b70] ring-1 ring-[#243b70]/15'
                        : 'bg-[#fcfdff] border-[#edf1f7] hover:border-[#cbd5e1] hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 sm:w-[195px] shrink-0">
                      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: row.dot }}
                        />
                        <span className="text-[12px] sm:text-[13px] md:text-[15px] font-bold text-[#0f172a] truncate">
                          {row.name}
                        </span>
                      </div>
                      <span className="sm:hidden text-[11.5px] font-extrabold text-[#0f172a] tabular-nums shrink-0">
                        <span className="text-[10.5px] font-medium text-[#64748b] mr-1.5">{row.orders} đơn ·</span>
                        {formatVND(row.revenue)}
                      </span>
                    </div>

                    <div className="flex-1 h-[7px] sm:h-[10px] rounded-full bg-[#f1f5f9] overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${widthPct}%`, backgroundColor: row.bar }}
                      />
                    </div>

                    <div className="hidden sm:flex items-center justify-end gap-3 w-[180px] shrink-0 tabular-nums">
                      <span className="text-[11.5px] md:text-[13.5px] text-[#64748b]">{row.orders} đơn</span>
                      <span className="text-[13px] md:text-[15px] font-extrabold text-[#0f172a] w-[108px] text-right">
                        {formatVND(row.revenue)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {renderFilterBar(
            'Tìm hoá đơn, khách hàng, mã SP...',
            vnttSummary.rows.map((r) => ({ name: r.name, dot: r.dot }))
          )}

          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-5 py-2.5 sm:py-3.5 border-b border-[#eef2f6] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#9333ea] shrink-0" />
                <h3 className="text-[12.5px] sm:text-[13.5px] md:text-[15.5px] font-bold text-[#0f172a] truncate">
                  Danh sách hoá đơn VNTT & TTP
                </h3>
              </div>
              <span className="text-[11px] sm:text-[12px] md:text-[14px] font-medium text-[#64748b] tabular-nums shrink-0">
                {filteredVntt.length} bản ghi
              </span>
            </div>

            {/* Mobile Compact Card View (Zero Horizontal Scroll) */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {filteredVntt.length === 0 ? (
                <div className="py-8 px-4 text-center text-[12px] text-[#64748b]">
                  Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                </div>
              ) : (
                filteredVntt.map((row) => (
                  <div key={row.id} className="px-3 py-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                        <span className="font-mono-code text-[11.5px] font-bold text-[#1e3a8a]">
                          {row.hoaDon}
                        </span>
                        {row.phanLoai.map((cat) => (
                          <span
                            key={cat}
                            className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              cat === 'TTP'
                                ? 'bg-[#fef3c7] text-[#b45309]'
                                : cat === 'LN'
                                ? 'bg-[#dcfce7] text-[#15803d]'
                                : 'bg-[#dbeafe] text-[#1d4ed8]'
                            }`}
                          >
                            {cat}
                          </span>
                        ))}
                      </div>
                      <span className="text-[12.5px] font-extrabold text-[#0f172a] tabular-nums shrink-0">
                        {formatVND(row.thanhTien)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11.5px]">
                      <span className="font-semibold text-[#0f172a] truncate">
                        {row.khachHang}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0 text-[11px] text-[#475569]">
                        <span className="tabular-nums">SL {row.soLuong}</span>
                        <span>·</span>
                        <span className="font-semibold text-[#334155]">{row.nhanVien}</span>
                        {isAdmin && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditVntt(row)}
                              title="Chỉnh sửa"
                              className="p-1 rounded-md text-[#64748b] hover:text-[#243b70] bg-[#f8fafc] border border-[#e2e8f0]"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onUpdateBonusData((prev) => ({
                                  ...prev,
                                  vntt: prev.vntt.filter((v) => v.id !== row.id),
                                }));
                                onNotify?.('success', `Đã xóa đơn VNTT ${row.hoaDon}.`);
                              }}
                              title="Xóa"
                              className="p-1 rounded-md text-[#ef4444] bg-[#fef2f2] border border-[#fecaca]"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    {row.maHang && (
                      <div className="text-[10.5px] text-[#64748b] break-words">
                        {row.maHang}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[1120px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-3 pl-5 pr-3">Hoá đơn</th>
                    <th className="py-3 px-3">Mã hàng</th>
                    <th className="py-3 px-3">Khách hàng</th>
                    <th className="py-3 px-3">Phân loại</th>
                    <th className="py-3 px-3 text-right">Số lượng</th>
                    <th className="py-3 px-3 text-right">Thành tiền</th>
                    <th className="py-3 px-4">Nhân viên</th>
                    <th className="py-3 pl-3 pr-5 text-right w-[80px]">Sửa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] md:text-[14.5px]">
                  {filteredVntt.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-[#64748b]">
                        Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    filteredVntt.map((row) => (
                      <tr key={row.id} className="hover:bg-[#f8fafc]/80">
                        <td className="py-3 pl-5 pr-3 font-mono-code text-[12px] md:text-[14px] text-[#334155] whitespace-nowrap">
                          {row.hoaDon}
                        </td>
                        <td className="py-3 px-3 text-[12px] md:text-[14px] text-[#334155]">{row.maHang}</td>
                        <td className="py-3 px-3 font-semibold text-[#0f172a] whitespace-nowrap">
                          {row.khachHang}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {row.phanLoai.map((cat) => (
                              <span
                                key={cat}
                                className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] md:text-[12.5px] font-bold ${
                                  cat === 'TTP'
                                    ? 'bg-[#fef3c7] text-[#b45309]'
                                    : cat === 'LN'
                                    ? 'bg-[#dcfce7] text-[#15803d]'
                                    : 'bg-[#dbeafe] text-[#1d4ed8]'
                                }`}
                              >
                                {cat}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-[#0f172a] tabular-nums">
                          {row.soLuong}
                        </td>
                        <td className="py-3 px-3 text-right font-extrabold text-[#0f172a] tabular-nums whitespace-nowrap">
                          {formatVND(row.thanhTien)}
                        </td>
                        <td className="py-3 px-4 font-medium text-[#334155] whitespace-nowrap">
                          {row.nhanVien}
                        </td>
                        <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                          {isAdmin ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openEditVntt(row)}
                                title="Chỉnh sửa"
                                className="p-1 rounded-md text-[#64748b] hover:text-[#243b70] hover:bg-[#eff6ff] cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onUpdateBonusData((prev) => ({
                                    ...prev,
                                    vntt: prev.vntt.filter((v) => v.id !== row.id),
                                  }));
                                  onNotify?.('success', `Đã xóa đơn VNTT ${row.hoaDon}.`);
                                }}
                                title="Xóa"
                                className="p-1 rounded-md text-[#ef4444] hover:text-[#dc2626] hover:bg-[#fee2e2] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-[#cbd5e1]">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ==================== TAB 4: BC KPI ==================== */}
      {activeSubTab === 'kpi' && (
        <>
          {kpiSelectableRows.length > 0 && (
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
            <div className="flex items-center gap-2 sm:gap-3 mb-2.5 sm:mb-4">
              <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef2fb] text-[#243b70] flex items-center justify-center shrink-0">
                <ClipboardCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </div>
              <div>
                <h2 className="text-[13px] sm:text-[14px] md:text-[16.5px] font-bold text-[#0f172a]">
                  Nhập liệu Video TikTok (BC KPI)
                </h2>
                <p className="hidden sm:block text-[11.5px] md:text-[13.5px] text-[#64748b]">
                  Chọn dòng Link video (1–5), nhân viên, dán link rồi bấm Cập nhật KPI để ghi vào bảng và Google Sheets
                </p>
              </div>
            </div>

            <form
              onSubmit={handleSaveKpiTopForm}
              className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                  Báo cáo video
                </label>
                <select
                  value={safeKpiRowIdx}
                  onChange={(e) => setKpiSelectedRowIdx(Number(e.target.value))}
                  className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[12.5px] md:text-[14.5px] font-medium text-[#0f172a] focus:border-[#243b70] focus:outline-none"
                >
                  {kpiSelectableRows.map((item, idx) => (
                    <option key={`${item.rowIndex}-${idx}`} value={idx}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                  Nhân viên
                </label>
                <select
                  value={kpiSelectedStaffIdx}
                  onChange={(e) => setKpiSelectedStaffIdx(Number(e.target.value))}
                  className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[12.5px] md:text-[14.5px] font-medium text-[#0f172a] focus:border-[#243b70] focus:outline-none"
                >
                  {kpiStaffNames.map((st, idx) => (
                    <option key={st} value={idx}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              <div className="col-span-2 lg:col-span-1">
                <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                  Nội dung / Link video
                </label>
                <input
                  ref={kpiInputRef}
                  type="text"
                  value={kpiDraftValue}
                  onChange={(e) => setKpiDraftValue(e.target.value)}
                  placeholder="Dán link video TikTok (để trống để xóa)..."
                  className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[12.5px] md:text-[14.5px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#243b70] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={isSavingKpi}
                className="col-span-2 lg:col-span-1 h-[38px] sm:h-[42px] rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] disabled:opacity-60 text-white text-[12.5px] sm:text-[13px] md:text-[15px] font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>{isSavingKpi ? 'Đang cập nhật...' : 'Cập nhật KPI'}</span>
              </button>
            </form>
          </section>
          )}

          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-5 py-2.5 sm:py-4 border-b border-[#eef2f6] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[12.5px] sm:text-[13.5px] md:text-[16px] font-bold text-[#0f172a]">
                  Bảng nhập liệu KPI theo nhân viên
                </h3>
                <p className="hidden sm:block text-[11.5px] md:text-[13.5px] text-[#64748b] mt-0.5">
                  Đồng bộ trực tiếp từ tab sheet "BÁO CÁO KPI" trong Google Sheets (nhấp link để mở thư mục Drive hoặc xem video)
                </p>
              </div>
              <span className="hidden md:inline text-[11.5px] md:text-[13.5px] font-medium text-[#64748b]">
                Để thêm hoặc sửa Link video, vui lòng chọn ở khung phía trên và bấm Cập nhật KPI
              </span>
            </div>

            {/* Mobile Zero-Horizontal-Scroll KPI Cards */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {bonusData.kpiRows.map((item, rowIdx) => {
                if (item.type === 'section_header') {
                  return (
                    <div
                      key={`m-hdr-${rowIdx}`}
                      className="px-3 py-1.5 bg-[#f8fafc] flex items-center gap-1.5 text-[11px] font-extrabold text-[#0f172a] uppercase tracking-[0.02em]"
                    >
                      {item.stt && <span className="text-[#64748b]">{item.stt}.</span>}
                      <span>{item.label}</span>
                    </div>
                  );
                }

                if (item.type === 'single_link') {
                  const url = item.links[0] || 'https://drive.google.com';
                  const textLabel = item.values[0] || 'LIVESTREAM';
                  return (
                    <div key={`m-sl-${rowIdx}`} className="px-3 py-2 flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-bold text-[#0f172a]">
                        {item.stt ? `${item.stt}. ` : ''}{item.label}
                      </span>
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-[30px] rounded-lg border border-[#d6e2f5] bg-[#eef3fc] px-2.5 text-[#243b70] font-bold text-[11px] inline-flex items-center gap-1 shrink-0"
                      >
                        <span>{textLabel}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  );
                }

                if (item.type === 'drive_per_staff') {
                  return (
                    <div key={`m-dps-${rowIdx}`} className="px-3 py-2 space-y-1.5">
                      <div className="text-[11.5px] font-bold text-[#0f172a]">
                        {item.stt ? `${item.stt}. ` : ''}{item.label}
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {kpiStaffNames.map((shortName, sIdx) => {
                          const url = item.links[sIdx] || 'https://drive.google.com';
                          const label = item.values[sIdx] || `${shortName}-Drive`;
                          return (
                            <a
                              key={shortName}
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="h-[30px] rounded-lg border border-[#d6e2f5] bg-[#eef3fc] px-1.5 text-[#243b70] font-bold text-[10.5px] inline-flex items-center justify-center gap-1 truncate"
                            >
                              <span className="truncate">{label}</span>
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                            </a>
                          );
                        })}
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={`m-inp-${rowIdx}`} className="px-3 py-2 space-y-1.5">
                    <div className="text-[11.5px] font-semibold text-[#334155]">
                      {item.stt ? `${item.stt}. ` : ''}{item.label}
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {kpiStaffNames.map((shortName, sIdx) => {
                        const val = (item.values[sIdx] || '').trim();
                        const isHttpUrl = /^https?:\/\/\S+$/i.test(val);
                        if (isHttpUrl) {
                          return (
                            <a
                              key={shortName}
                              href={val}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={val}
                              className="h-[28px] rounded-lg border border-[#d6e2f5] bg-[#eef3fc] px-2 text-[10.5px] font-bold text-[#243b70] inline-flex items-center justify-between gap-1"
                            >
                              <span className="truncate">{shortName}</span>
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                            </a>
                          );
                        }
                        return (
                          <div
                            key={shortName}
                            title={val || undefined}
                            className={`h-[28px] rounded-lg border px-2 text-[10.5px] flex items-center justify-between gap-1 ${
                              val
                                ? 'border-[#e2e8f0] bg-[#f8fafc] font-semibold text-[#0f172a]'
                                : 'border-[#f1f5f9] bg-[#f8fafc]/60 text-[#94a3b8]'
                            }`}
                          >
                            <span className="truncate">{shortName}</span>
                            <span className="text-[9.5px] truncate max-w-[44px]">{val || '—'}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[1120px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-3 pl-5 pr-2 w-[54px]">STT</th>
                    <th className="py-3 px-3 w-[340px]">KPI công việc</th>
                    {kpiStaffNames.map((shortName) => (
                      <th key={shortName} className="py-3 px-2.5 text-left uppercase">
                        {shortName}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12px] md:text-[14px]">
                  {bonusData.kpiRows.map((item, rowIdx) => {
                    if (item.type === 'section_header') {
                      return (
                        <tr key={`hdr-${rowIdx}`} className="bg-[#fcfdff]">
                          <td className="py-3 pl-5 pr-2 font-semibold text-[#64748b]">
                            {item.stt}
                          </td>
                          <td
                            colSpan={6}
                            className="py-3 px-3 font-bold text-[#0f172a] uppercase tracking-[0.01em]"
                          >
                            {item.label}
                          </td>
                        </tr>
                      );
                    }

                    if (item.type === 'single_link') {
                      const url = item.links[0] || 'https://drive.google.com';
                      const textLabel = item.values[0] || 'LIVESTREAM';
                      return (
                        <tr key={`sl-${rowIdx}`} className="hover:bg-[#f8fafc]/60">
                          <td className="py-2.5 pl-5 pr-2 font-semibold text-[#64748b]">
                            {item.stt}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-[#0f172a]">{item.label}</td>
                          <td colSpan={5} className="py-2 px-2.5">
                            <a
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-full h-[36px] rounded-lg border border-[#d6e2f5] bg-[#eef3fc] hover:bg-[#e1eaf9] text-[#243b70] font-bold text-[12px] md:text-[14px] inline-flex items-center justify-center gap-1.5 transition-colors"
                            >
                              <span>{textLabel}</span>
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          </td>
                        </tr>
                      );
                    }

                    if (item.type === 'drive_per_staff') {
                      return (
                        <tr key={`dps-${rowIdx}`} className="hover:bg-[#f8fafc]/60">
                          <td className="py-2.5 pl-5 pr-2 font-semibold text-[#64748b]">
                            {item.stt}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-[#0f172a]">{item.label}</td>
                          {kpiStaffNames.map((shortName, sIdx) => {
                            const url = item.links[sIdx] || 'https://drive.google.com';
                            const label = item.values[sIdx] || `${shortName}-Drive`;
                            return (
                              <td key={shortName} className="py-2 px-2">
                                <a
                                  href={url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="w-full h-[36px] rounded-lg border border-[#d6e2f5] bg-[#eef3fc] hover:bg-[#e1eaf9] text-[#243b70] font-bold text-[11.5px] md:text-[13.5px] inline-flex items-center justify-center gap-1.5 px-2 transition-colors whitespace-nowrap"
                                >
                                  <span>{label}</span>
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    }

                    // Read-only Link video cells (updated strictly via top "Cập nhật KPI" form)
                    return (
                      <tr key={`inp-${rowIdx}`} className="hover:bg-[#f8fafc]/60">
                        <td className="py-2 pl-5 pr-2 text-[#94a3b8]">{item.stt}</td>
                        <td className="py-2 px-3 font-semibold text-[#334155]">{item.label}</td>
                        {kpiStaffNames.map((shortName, sIdx) => {
                          const val = (item.values[sIdx] || '').trim();
                          const isHttpUrl = /^https?:\/\/\S+$/i.test(val);
                          return (
                            <td key={shortName} className="py-1.5 px-2 max-w-[190px]">
                              {isHttpUrl ? (
                                <a
                                  href={val}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={val}
                                  className="w-full h-[36px] rounded-lg border border-[#d6e2f5] bg-[#eef3fc] hover:bg-[#e1eaf9] px-2.5 text-[12px] md:text-[13.5px] font-semibold text-[#243b70] inline-flex items-center justify-between gap-1.5 transition-colors"
                                >
                                  <span className="truncate">{val}</span>
                                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                                </a>
                              ) : (
                                <div
                                  title={val || undefined}
                                  className={`w-full h-[36px] rounded-lg border px-2.5 text-[12px] md:text-[13.5px] flex items-center select-none ${
                                    val
                                      ? 'border-[#e2e8f0] bg-[#f8fafc] font-medium text-[#0f172a]'
                                      : 'border-[#f1f5f9] bg-[#f8fafc]/70 text-[#94a3b8]'
                                  }`}
                                >
                                  <span className="truncate">{val || '—'}</span>
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ==================== TAB 5: VOUCHER SN ==================== */}
      {activeSubTab === 'voucher_sn' && (
        <>
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
            <div className="flex items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-4">
              <div className="flex items-center gap-2 sm:gap-3">
                <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef2fb] text-[#243b70] flex items-center justify-center shrink-0">
                  <Gift className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </div>
                <div>
                  <h2 className="text-[13px] sm:text-[14px] md:text-[16.5px] font-bold text-[#0f172a]">
                    Nhập phiếu Voucher Sinh Nhật
                  </h2>
                  <p className="hidden sm:block text-[11.5px] md:text-[13.5px] text-[#64748b]">
                    Điền thông tin bên dưới để ghi trực tiếp vào bảng tính
                  </p>
                </div>
              </div>
              {editingVoucherId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingVoucherId(null);
                    setVSoHd('');
                    setVTenKh('');
                    setVSanPham('');
                    setVThanhTien('');
                    setVNhanVien('');
                  }}
                  className="text-[11.5px] sm:text-[12px] md:text-[14px] font-semibold text-[#64748b] hover:text-[#0f172a] cursor-pointer"
                >
                  Hủy sửa
                </button>
              )}
            </div>

            <form onSubmit={handleSaveVoucherForm} className="space-y-2 sm:space-y-3">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Cửa hàng
                  </label>
                  <input
                    type="text"
                    value="HT23"
                    readOnly
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-[#edf1f7] px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] font-semibold text-[#475569] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Ngày
                  </label>
                  <input
                    type="date"
                    value={vNgay}
                    onChange={(e) => setVNgay(e.target.value)}
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] focus:border-[#243b70] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Số HĐ
                  </label>
                  <input
                    ref={voucherHdRef}
                    type="text"
                    value={vSoHd}
                    onChange={(e) => setVSoHd(e.target.value)}
                    placeholder="Số hoá đơn..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#243b70] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Tên KH
                  </label>
                  <input
                    type="text"
                    value={vTenKh}
                    onChange={(e) => setVTenKh(e.target.value)}
                    placeholder="Tên khách hàng..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#243b70] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3 items-end">
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Sản phẩm
                  </label>
                  <input
                    type="text"
                    value={vSanPham}
                    onChange={(e) => setVSanPham(e.target.value)}
                    placeholder="Mã / tên SP..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#243b70] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Thành tiền
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={vThanhTien}
                    onChange={(e) => setVThanhTien(formatVndInput(e.target.value))}
                    placeholder="Thành tiền..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] tabular-nums text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#243b70] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Nhân viên
                  </label>
                  <select
                    value={vNhanVien}
                    onChange={(e) => setVNhanVien(e.target.value)}
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] focus:border-[#243b70] focus:outline-none"
                  >
                    <option value="">Chọn nhân viên...</option>
                    {BONUS_STAFF_LIST.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={isSubmittingInline}
                  className="h-[36px] sm:h-[42px] rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] disabled:opacity-60 text-white text-[12px] sm:text-[13px] md:text-[15px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{editingVoucherId ? 'Cập nhật' : 'Lưu phiếu'}</span>
                </button>
              </div>
            </form>
          </section>

          {renderFilterBar('Tìm hoá đơn, khách hàng, mã SP...', voucherStaffPills)}

          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-5 py-2.5 sm:py-3.5 border-b border-[#eef2f6] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#9333ea] shrink-0" />
                <h3 className="text-[12.5px] sm:text-[13.5px] md:text-[15.5px] font-bold text-[#0f172a] truncate">
                  Danh sách phiếu Voucher SN đã nhập
                </h3>
              </div>
              <span className="text-[11px] sm:text-[12px] md:text-[14px] font-medium text-[#64748b] tabular-nums shrink-0">
                {filteredVoucherSn.length} bản ghi
              </span>
            </div>

            {filteredVoucherSn.length === 0 ? (
              <div className="py-10 sm:py-16 px-4 text-center text-[12px] sm:text-[13px] md:text-[15px] text-[#64748b]">
                Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
              </div>
            ) : (
              <>
                {/* Mobile Compact Card View */}
                <div className="md:hidden divide-y divide-[#eef2f6]">
                  {filteredVoucherSn.map((row) => (
                    <div key={row.id} className="px-3 py-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono-code text-[11.5px] font-bold text-[#1e3a8a] truncate">
                            {row.soHd}
                          </span>
                          <span className="text-[10.5px] text-[#64748b] tabular-nums shrink-0">
                            {formatDateVN(row.ngay)}
                          </span>
                        </div>
                        <span className="text-[12.5px] font-extrabold text-[#0f172a] tabular-nums shrink-0">
                          {formatVND(row.thanhTien)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11.5px]">
                        <span className="font-semibold text-[#0f172a] truncate">{row.tenKh}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[11px] font-medium text-[#475569]">{row.nhanVien}</span>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingVoucherId(row.id);
                                setVNgay(row.ngay);
                                setVSoHd(row.soHd);
                                setVTenKh(row.tenKh);
                                setVSanPham(row.sanPham);
                                setVThanhTien(row.thanhTien.toLocaleString('vi-VN'));
                                setVNhanVien(row.nhanVien);
                                voucherHdRef.current?.focus();
                              }}
                              title="Chỉnh sửa"
                              className="p-1 rounded-md text-[#64748b] hover:text-[#243b70] bg-[#f8fafc] border border-[#e2e8f0]"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={deletingRowId === row.id}
                            onClick={() => void handleDeleteVoucher(row)}
                            title="Xóa"
                            className="p-1 rounded-md text-[#ef4444] bg-[#fef2f2] border border-[#fecaca] disabled:opacity-40"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      {row.sanPham && (
                        <div className="text-[10.5px] text-[#64748b] truncate">{row.sanPham}</div>
                      )}
                    </div>
                  ))}
                </div>

                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full min-w-[1000px] text-left border-collapse">
                    <thead>
                      <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                        <th className="py-3 pl-5 pr-3">Cửa hàng</th>
                        <th className="py-3 px-3">Ngày</th>
                        <th className="py-3 px-3">Số HĐ</th>
                        <th className="py-3 px-3">Tên KH</th>
                        <th className="py-3 px-3">Sản phẩm</th>
                        <th className="py-3 px-3 text-right">Thành tiền</th>
                        <th className="py-3 px-4">Nhân viên</th>
                        <th className="py-3 pl-3 pr-5 text-right w-[80px]">Sửa</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] md:text-[14.5px]">
                      {filteredVoucherSn.map((row) => (
                        <tr key={row.id} className="hover:bg-[#f8fafc]/80">
                          <td className="py-3 pl-5 pr-3 font-medium text-[#334155]">
                            {row.cuaHang}
                          </td>
                          <td className="py-3 px-3 tabular-nums text-[#334155]">
                            {formatDateVN(row.ngay)}
                          </td>
                          <td className="py-3 px-3 font-mono-code text-[12px] md:text-[14px] text-[#334155]">
                            {row.soHd}
                          </td>
                          <td className="py-3 px-3 font-semibold text-[#0f172a]">{row.tenKh}</td>
                          <td className="py-3 px-3 text-[#334155]">{row.sanPham || '—'}</td>
                          <td className="py-3 px-3 text-right font-extrabold text-[#0f172a] tabular-nums">
                            {formatVND(row.thanhTien)}
                          </td>
                          <td className="py-3 px-4 font-medium text-[#334155]">{row.nhanVien}</td>
                          <td className="py-3 pl-3 pr-5 text-right">
                            <div className="inline-flex items-center gap-2">
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingVoucherId(row.id);
                                    setVNgay(row.ngay);
                                    setVSoHd(row.soHd);
                                    setVTenKh(row.tenKh);
                                    setVSanPham(row.sanPham);
                                    setVThanhTien(row.thanhTien.toLocaleString('vi-VN'));
                                    setVNhanVien(row.nhanVien);
                                    voucherHdRef.current?.focus();
                                  }}
                                  title="Chỉnh sửa"
                                  className="p-1 rounded-md text-[#64748b] hover:text-[#243b70] hover:bg-[#eff6ff] cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={deletingRowId === row.id}
                                onClick={() => void handleDeleteVoucher(row)}
                                title="Xóa"
                                className="p-1 rounded-md text-[#ef4444] hover:text-[#dc2626] hover:bg-[#fee2e2] disabled:opacity-40 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </>
      )}

      {/* ==================== TAB 6: THU CŨ MỚI ==================== */}
      {activeSubTab === 'thu_cu_moi' && (
        <>
          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] p-3 sm:p-5">
            <div className="flex items-center justify-between gap-2 sm:gap-3 mb-2.5 sm:mb-4">
              <div className="flex items-center gap-2 sm:gap-3">
                <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl bg-[#eef2fb] text-[#243b70] flex items-center justify-center shrink-0">
                  <RefreshCw className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </div>
                <div>
                  <h2 className="text-[13px] sm:text-[14px] md:text-[16.5px] font-bold text-[#0f172a]">
                    Nhập phiếu Thu Cũ Đổi Mới
                  </h2>
                  <p className="hidden sm:block text-[11.5px] md:text-[13.5px] text-[#64748b]">
                    Điền thông tin bên dưới để ghi trực tiếp vào bảng tính
                  </p>
                </div>
              </div>
              {editingThuCuId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingThuCuId(null);
                    setTHoaDonDoi('');
                    setTKhachHang('');
                    setTSanPhamMoi('');
                    setTThanhTien('');
                    setTNhanVien('');
                  }}
                  className="text-[11.5px] sm:text-[12px] md:text-[14px] font-semibold text-[#64748b] hover:text-[#0f172a] cursor-pointer"
                >
                  Hủy sửa
                </button>
              )}
            </div>

            <form onSubmit={handleSaveThuCuForm} className="space-y-2 sm:space-y-3">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Cửa hàng
                  </label>
                  <input
                    type="text"
                    value="HT23"
                    readOnly
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-[#edf1f7] px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] font-semibold text-[#475569] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Hoá đơn đổi
                  </label>
                  <input
                    ref={thuCuHdRef}
                    type="text"
                    value={tHoaDonDoi}
                    onChange={(e) => setTHoaDonDoi(e.target.value)}
                    placeholder="Số HĐ đổi..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#243b70] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Khách hàng
                  </label>
                  <input
                    type="text"
                    value={tKhachHang}
                    onChange={(e) => setTKhachHang(e.target.value)}
                    placeholder="Tên khách hàng..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#243b70] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Sản phẩm mới
                  </label>
                  <input
                    type="text"
                    value={tSanPhamMoi}
                    onChange={(e) => setTSanPhamMoi(e.target.value)}
                    placeholder="Mã / tên SP mới..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#243b70] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-[1fr_1fr_2fr] gap-2 sm:gap-3 items-end">
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Thành tiền
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={tThanhTien}
                    onChange={(e) => setTThanhTien(formatVndInput(e.target.value))}
                    placeholder="Thành tiền..."
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] tabular-nums text-[#0f172a] placeholder:text-[#94a3b8] focus:border-[#243b70] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] sm:text-[11.5px] md:text-[13.5px] font-semibold text-[#334155] mb-1">
                    Nhân viên
                  </label>
                  <select
                    value={tNhanVien}
                    onChange={(e) => setTNhanVien(e.target.value)}
                    className="w-full h-[36px] sm:h-[42px] rounded-xl border border-[#e2e8f0] bg-white px-2.5 sm:px-3 text-[12px] sm:text-[13px] md:text-[15px] text-[#0f172a] focus:border-[#243b70] focus:outline-none"
                  >
                    <option value="">Chọn nhân viên...</option>
                    {BONUS_STAFF_LIST.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={isSubmittingInline}
                  className="col-span-2 lg:col-span-1 h-[38px] sm:h-[42px] rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] disabled:opacity-60 text-white text-[12.5px] sm:text-[13px] md:text-[15px] font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{editingThuCuId ? 'Cập nhật phiếu' : 'Lưu phiếu'}</span>
                </button>
              </div>
            </form>
          </section>

          {renderFilterBar('Tìm hoá đơn, khách hàng, mã SP...', thuCuStaffPills)}

          <section className="bg-white rounded-2xl border border-[#e2e8f0] shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="px-3 sm:px-5 py-2.5 sm:py-3.5 border-b border-[#eef2f6] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#9333ea] shrink-0" />
                <h3 className="text-[12.5px] sm:text-[13.5px] md:text-[15.5px] font-bold text-[#0f172a] truncate">
                  Danh sách phiếu Thu cũ mới đã nhập
                </h3>
              </div>
              <span className="text-[11px] sm:text-[12px] md:text-[14px] font-medium text-[#64748b] tabular-nums shrink-0">
                {filteredThuCu.length} bản ghi
              </span>
            </div>

            {/* Mobile Compact Card View */}
            <div className="md:hidden divide-y divide-[#eef2f6]">
              {filteredThuCu.length === 0 ? (
                <div className="py-8 px-4 text-center text-[12px] text-[#64748b]">
                  Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                </div>
              ) : (
                filteredThuCu.map((row) => (
                  <div key={row.id} className="px-3 py-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-code text-[11.5px] font-bold text-[#1e3a8a] truncate">
                        {row.hoaDonDoi}
                      </span>
                      <span className="text-[12.5px] font-extrabold text-[#0f172a] tabular-nums shrink-0">
                        {formatVND(row.thanhTien)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11.5px]">
                      <span className="font-semibold text-[#0f172a] truncate">{row.khachHang}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[11px] font-medium text-[#475569]">{row.nhanVien}</span>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingThuCuId(row.id);
                              setTHoaDonDoi(row.hoaDonDoi);
                              setTKhachHang(row.khachHang);
                              setTSanPhamMoi(row.sanPhamMoi);
                              setTThanhTien(row.thanhTien.toLocaleString('vi-VN'));
                              setTNhanVien(row.nhanVien);
                              thuCuHdRef.current?.focus();
                            }}
                            title="Chỉnh sửa"
                            className="p-1 rounded-md text-[#64748b] hover:text-[#243b70] bg-[#f8fafc] border border-[#e2e8f0]"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={deletingRowId === row.id}
                          onClick={() => void handleDeleteThuCu(row)}
                          title="Xóa"
                          className="p-1 rounded-md text-[#ef4444] bg-[#fef2f2] border border-[#fecaca] disabled:opacity-40"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    {row.sanPhamMoi && (
                      <div className="text-[10.5px] text-[#64748b] truncate">{row.sanPhamMoi}</div>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[980px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[11px] md:text-[12.5px] font-bold uppercase tracking-[0.04em] text-[#64748b]">
                    <th className="py-3 pl-5 pr-3">Cửa hàng</th>
                    <th className="py-3 px-3">Hoá đơn đổi</th>
                    <th className="py-3 px-3">Khách hàng</th>
                    <th className="py-3 px-3">Sản phẩm mới</th>
                    <th className="py-3 px-3 text-right">Thành tiền</th>
                    <th className="py-3 px-4">Nhân viên</th>
                    <th className="py-3 pl-3 pr-5 text-right w-[80px]">Sửa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f5f9] text-[12.5px] md:text-[14.5px]">
                  {filteredThuCu.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-12 text-center text-[#64748b]">
                        Chưa có dữ liệu phù hợp với bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    filteredThuCu.map((row) => (
                      <tr key={row.id} className="hover:bg-[#f8fafc]/80">
                        <td className="py-3 pl-5 pr-3 font-medium text-[#334155]">
                          {row.cuaHang}
                        </td>
                        <td className="py-3 px-3 font-mono-code text-[12px] md:text-[14px] text-[#334155] whitespace-nowrap">
                          {row.hoaDonDoi}
                        </td>
                        <td className="py-3 px-3 font-semibold text-[#0f172a] whitespace-nowrap">
                          {row.khachHang}
                        </td>
                        <td className="py-3 px-3 text-[#334155]">{row.sanPhamMoi}</td>
                        <td className="py-3 px-3 text-right font-extrabold text-[#0f172a] tabular-nums whitespace-nowrap">
                          {formatVND(row.thanhTien)}
                        </td>
                        <td className="py-3 px-4 font-medium text-[#334155] whitespace-nowrap">
                          {row.nhanVien}
                        </td>
                        <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingThuCuId(row.id);
                                  setTHoaDonDoi(row.hoaDonDoi);
                                  setTKhachHang(row.khachHang);
                                  setTSanPhamMoi(row.sanPhamMoi);
                                  setTThanhTien(row.thanhTien.toLocaleString('vi-VN'));
                                  setTNhanVien(row.nhanVien);
                                  thuCuHdRef.current?.focus();
                                }}
                                title="Chỉnh sửa"
                                className="p-1 rounded-md text-[#64748b] hover:text-[#243b70] hover:bg-[#eff6ff] cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={deletingRowId === row.id}
                              onClick={() => void handleDeleteThuCu(row)}
                              title="Xóa"
                              className="p-1 rounded-md text-[#ef4444] hover:text-[#dc2626] hover:bg-[#fee2e2] disabled:opacity-40 cursor-pointer"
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
        </>
      )}

      {/* ==================== MODAL: THÊM MỚI / CHỈNH SỬA (COMBO, BILL, VNTT) ==================== */}
      {modalMode && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/45 backdrop-blur-[2px] sm:p-4"
          onClick={() => setModalMode(null)}
        >
          <div
            className="w-full sm:max-w-lg max-h-[90vh] flex flex-col bg-white rounded-t-3xl sm:rounded-2xl border-t sm:border border-[#e2e8f0] shadow-xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
              <div className="w-10 h-1 rounded-full bg-[#cbd5e1]" />
            </div>

            <div className="flex items-center justify-between px-5 py-3.5 sm:py-4 border-b border-[#e2e8f0] shrink-0">
              <h3 className="text-[15px] md:text-[17.5px] font-bold text-[#0f172a]">
                {editingRecordId ? 'Chỉnh sửa bản ghi' : 'Thêm mới'}{' '}
                {modalMode === 'combo'
                  ? 'Thưởng Combo'
                  : modalMode === 'bill'
                  ? 'Thưởng Bill'
                  : 'Đơn VNTT & TTP'}
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="p-1.5 rounded-lg text-[#64748b] hover:bg-[#f1f5f9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitModal} className="p-5 space-y-3.5 overflow-y-auto">
              {modalMode === 'combo' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Số hoá đơn *
                      </label>
                      <input
                        required
                        type="text"
                        value={cHoaDon}
                        onChange={(e) => setCHoaDon(e.target.value)}
                        placeholder="261206-HT23-..."
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Khách hàng *
                      </label>
                      <input
                        required
                        type="text"
                        value={cKhachHang}
                        onChange={(e) => setCKhachHang(e.target.value)}
                        placeholder="Họ tên khách hàng"
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Mã SP 10K
                      </label>
                      <input
                        type="text"
                        value={c10K}
                        onChange={(e) => setC10K(e.target.value)}
                        placeholder="VD: BT500, CHOTBTHOA"
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Mã SP 14K
                      </label>
                      <input
                        type="text"
                        value={c14K}
                        onChange={(e) => setC14K(e.target.value)}
                        placeholder="VD: NC345KCM"
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Mã SP 18K
                      </label>
                      <input
                        type="text"
                        value={c18K}
                        onChange={(e) => setC18K(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Charm 24K
                      </label>
                      <input
                        type="text"
                        value={cCharm24K}
                        onChange={(e) => setCCharm24K(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        SL Combo
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={cSlCombo}
                        onChange={(e) => setCSlCombo(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] tabular-nums focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Tiền thưởng (VND)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={cThuong}
                        onChange={(e) => setCThuong(formatVndInput(e.target.value))}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] tabular-nums focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Nhân viên
                      </label>
                      <select
                        value={cNhanVien}
                        onChange={(e) => setCNhanVien(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-2.5 text-[12.5px] md:text-[14.5px] focus:bg-white focus:border-[#243b70] focus:outline-none"
                      >
                        {BONUS_STAFF_LIST.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </>
              )}

              {modalMode === 'bill' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Số hoá đơn *
                      </label>
                      <input
                        required
                        type="text"
                        value={bHoaDon}
                        onChange={(e) => setBHoaDon(e.target.value)}
                        placeholder="261206-HT23-..."
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Nhân viên
                      </label>
                      <select
                        value={bNhanVien}
                        onChange={(e) => setBNhanVien(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#243b70] focus:outline-none"
                      >
                        {BONUS_STAFF_LIST.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                      Mã hàng
                    </label>
                    <input
                      type="text"
                      value={bMaHang}
                      onChange={(e) => setBMaHang(e.target.value)}
                      placeholder="VD: NC841W, NC841M"
                      className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#243b70] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                      Giá trị Bill (VND) *
                    </label>
                    <input
                      required
                      type="text"
                      inputMode="numeric"
                      value={bGiaTri}
                      onChange={(e) => setBGiaTri(formatVndInput(e.target.value))}
                      placeholder="VD: 26.303.300"
                      className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] tabular-nums focus:bg-white focus:border-[#243b70] focus:outline-none"
                    />
                  </div>
                </>
              )}

              {modalMode === 'vntt' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Số hoá đơn *
                      </label>
                      <input
                        required
                        type="text"
                        value={vnHoaDon}
                        onChange={(e) => setVnHoaDon(e.target.value)}
                        placeholder="261206-HT23-..."
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Khách hàng
                      </label>
                      <input
                        type="text"
                        value={vnKhachHang}
                        onChange={(e) => setVnKhachHang(e.target.value)}
                        placeholder="Họ tên khách hàng"
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Mã hàng
                      </label>
                      <input
                        type="text"
                        value={vnMaHang}
                        onChange={(e) => setVnMaHang(e.target.value)}
                        placeholder="VD: VNTT0.5C"
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Phân loại
                      </label>
                      <div className="flex items-center gap-2 h-[40px]">
                        {(['VNTT', 'TTP', 'LN'] as const).map((cat) => {
                          const active = vnCategories.includes(cat);
                          return (
                            <button
                              key={cat}
                              type="button"
                              onClick={() =>
                                setVnCategories((prev) =>
                                  prev.includes(cat)
                                    ? prev.length > 1
                                      ? prev.filter((c) => c !== cat)
                                      : prev
                                    : [...prev, cat]
                                )
                              }
                              className={`px-3 py-1.5 rounded-lg text-[11.5px] md:text-[13.5px] font-bold border cursor-pointer ${
                                active
                                  ? 'bg-[#243b70] text-white border-[#243b70]'
                                  : 'bg-[#f8fafc] text-[#475569] border-[#e2e8f0]'
                              }`}
                            >
                              {cat}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Số lượng
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={vnSoLuong}
                        onChange={(e) => setVnSoLuong(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] tabular-nums focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Thành tiền
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={vnThanhTien}
                        onChange={(e) => setVnThanhTien(formatVndInput(e.target.value))}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-3 text-[13px] md:text-[15px] tabular-nums focus:bg-white focus:border-[#243b70] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] md:text-[14px] font-semibold text-[#334155] mb-1">
                        Nhân viên
                      </label>
                      <select
                        value={vnNhanVien}
                        onChange={(e) => setVnNhanVien(e.target.value)}
                        className="w-full h-[40px] rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-2.5 text-[12.5px] md:text-[14.5px] focus:bg-white focus:border-[#243b70] focus:outline-none"
                      >
                        {BONUS_STAFF_LIST.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="min-h-[40px] rounded-xl border border-[#e2e8f0] bg-white px-4 text-[13px] md:text-[15px] font-semibold text-[#475569] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] px-5 text-[13px] md:text-[15px] font-semibold text-white cursor-pointer"
                >
                  {editingRecordId ? 'Cập nhật' : 'Lưu bản ghi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
