import React, { useEffect, useRef, useState } from 'react';
import {
  FileSpreadsheet,
  FolderPlus,
  Loader2,
  Paperclip,
  Pencil,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_CUSTOM_CARE_MESSAGE_TEMPLATE,
  type BirthdayCustomer,
  type CustomCustomerCareSectionMeta,
} from '../data/customerCareData';
import {
  parseCustomCareCustomersFromFile,
  type ParsedCustomerImportResult,
} from '../services/customerCareApi';

interface CustomCareSectionModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialSection?: CustomCustomerCareSectionMeta | null;
  isSubmitting: boolean;
  onClose: () => void;
  onSubmitCreate: (payload: {
    name: string;
    messageTemplate: string;
    sourceFileName: string;
    initialCustomers: BirthdayCustomer[];
  }) => Promise<void>;
  onSubmitEdit: (payload: {
    sectionId: string;
    name: string;
    messageTemplate: string;
  }) => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export const CustomCareSectionModal: React.FC<CustomCareSectionModalProps> = ({
  open,
  mode,
  initialSection,
  isSubmitting,
  onClose,
  onSubmitCreate,
  onSubmitEdit,
  onNotify,
}) => {
  const [name, setName] = useState('');
  const [messageTemplate, setMessageTemplate] = useState(DEFAULT_CUSTOM_CARE_MESSAGE_TEMPLATE);
  const [parsingFile, setParsingFile] = useState(false);
  const [parsedFile, setParsedFile] = useState<ParsedCustomerImportResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    if (mode === 'edit' && initialSection) {
      setName(initialSection.name);
      setMessageTemplate(
        initialSection.messageTemplate || DEFAULT_CUSTOM_CARE_MESSAGE_TEMPLATE
      );
      setParsedFile(null);
    } else {
      setName('');
      setMessageTemplate(DEFAULT_CUSTOM_CARE_MESSAGE_TEMPLATE);
      setParsedFile(null);
    }
  }, [open, mode, initialSection]);

  if (!open) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setParsingFile(true);
    try {
      const result = await parseCustomCareCustomersFromFile(file);
      if (result.customers.length === 0) {
        onNotify(
          'error',
          'Không tìm thấy dòng khách hàng hợp lệ trong file Excel. Vui lòng kiểm tra cột Tên KH / SĐT.'
        );
        return;
      }
      setParsedFile(result);
      if (!name.trim()) {
        const cleanFileTitle = file.name.replace(/\.(xlsx|xls|csv|ods)$/i, '').trim();
        if (cleanFileTitle) {
          setName(cleanFileTitle.slice(0, 80));
        }
      }
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error
          ? err.message
          : 'Không thể đọc file Excel. Vui lòng chọn file .xlsx, .xls hoặc .csv hợp lệ.'
      );
    } finally {
      setParsingFile(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const trimmed = name.trim();
    if (!trimmed) {
      onNotify('error', 'Vui lòng nhập tên mục chăm sóc khách hàng.');
      return;
    }

    if (mode === 'edit' && initialSection) {
      await onSubmitEdit({
        sectionId: initialSection.sectionId,
        name: trimmed,
        messageTemplate: messageTemplate.trim() || DEFAULT_CUSTOM_CARE_MESSAGE_TEMPLATE,
      });
    } else {
      await onSubmitCreate({
        name: trimmed,
        messageTemplate: messageTemplate.trim() || DEFAULT_CUSTOM_CARE_MESSAGE_TEMPLATE,
        sourceFileName: parsedFile?.fileName || '',
        initialCustomers: parsedFile?.customers || [],
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0f172a]/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => !isSubmitting && onClose()}
    >
      <div
        className="w-full sm:max-w-xl max-h-[92vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#f8fafc] border border-[#dce4ef] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#dce4ef] bg-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#2563eb] text-white shrink-0">
              {mode === 'edit' ? (
                <Pencil className="w-4 h-4" />
              ) : (
                <FolderPlus className="w-4.5 h-4.5" />
              )}
            </span>
            <div className="min-w-0">
              <h3 className="text-[15.5px] sm:text-[17px] font-extrabold text-[#0f172a] leading-tight truncate">
                {mode === 'edit'
                  ? 'Chỉnh sửa mục chăm sóc'
                  : 'Tạo mục chăm sóc khách hàng mới'}
              </h3>
              <p className="text-[11.5px] text-[#64748b] truncate">
                {mode === 'edit'
                  ? 'Đổi tên mục và tùy chỉnh mẫu tin nhắn gửi khách hàng'
                  : 'Giao diện tương tự Chăm sóc sinh nhật, nhập dữ liệu từ file Excel'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Đóng"
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#475569] hover:bg-[#eff6ff] hover:text-[#0f172a] disabled:opacity-40 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1"
        >
          <div>
            <label className="block text-[12px] font-bold text-[#334155] mb-1">
              Tên mục chăm sóc *
            </label>
            <input
              type="text"
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ví dụ: CSKH sau mua T12, Chăm sóc khách VIP, Bảo hành..."
              className="w-full rounded-xl bg-white border border-[#dce4ef] px-3.5 py-2.5 text-[13.5px] font-semibold text-[#0f172a] placeholder:font-normal placeholder:text-[#94a3b8] focus:border-[#2563eb] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/15"
            />
          </div>

          {mode === 'create' && (
            <div>
              <label className="block text-[12px] font-bold text-[#334155] mb-1">
                Đính kèm file Excel / CSV (tùy chọn)
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv,.ods"
                className="hidden"
                onChange={(e) => void handleFileChange(e)}
              />
              <div className="rounded-xl border-2 border-dashed border-[#cbd5e1] bg-white p-3.5 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-[#eff6ff] border border-[#dce4ef] text-[#2563eb] shrink-0">
                    {parsingFile ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : parsedFile ? (
                      <FileSpreadsheet className="w-4.5 h-4.5" />
                    ) : (
                      <Paperclip className="w-4 h-4" />
                    )}
                  </span>
                  <div className="min-w-0 text-center sm:text-left">
                    <p className="text-[12.5px] font-bold text-[#0f172a] truncate">
                      {parsedFile
                        ? parsedFile.fileName
                        : 'Chọn file Excel để nạp danh sách ngay'}
                    </p>
                    <p className="text-[11px] text-[#64748b] mt-0.5">
                      {parsedFile
                        ? `Nhận diện ${parsedFile.customers.length.toLocaleString('vi-VN')} khách hàng hợp lệ từ file đính kèm`
                        : 'Hỗ trợ .xlsx, .xls, .csv — hoặc tạo mục trống rồi đính kèm sau'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {parsedFile && (
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => setParsedFile(null)}
                      className="rounded-lg border border-[#dce4ef] bg-white hover:bg-[#fef2f2] hover:text-[#dc2626] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#64748b] cursor-pointer"
                    >
                      Bỏ file
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={parsingFile || isSubmitting}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#eff6ff] hover:bg-[#dbeafe] border border-[#bfdbfe] px-3 py-1.5 text-[12px] font-bold text-[#2563eb] cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{parsedFile ? 'Đổi file' : 'Chọn Excel'}</span>
                  </button>
                </div>
              </div>

              {parsedFile && parsedFile.customers.length > 0 && (
                <div className="mt-2 rounded-xl border border-[#dce4ef] bg-white overflow-x-auto">
                  <table className="w-full min-w-[420px] text-left border-collapse text-[11.5px]">
                    <thead>
                      <tr className="bg-[#f8fafc] border-b border-[#e2e8f0] text-[10px] font-bold uppercase text-[#475569]">
                        <th className="py-1.5 px-2.5">Tên KH</th>
                        <th className="py-1.5 px-2.5">SĐT</th>
                        <th className="py-1.5 px-2.5">Ngày</th>
                        <th className="py-1.5 px-2.5">Hạng thẻ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f1f5f9]">
                      {parsedFile.customers.slice(0, 4).map((c) => (
                        <tr key={c.id}>
                          <td className="py-1.5 px-2.5 font-semibold text-[#0f172a] truncate max-w-[160px]">
                            {c.tenKh}
                          </td>
                          <td className="py-1.5 px-2.5 tabular-nums text-[#334155]">
                            {c.sdt || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-[#475569]">
                            {c.ngaySinh || '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-[#475569]">
                            {c.cap || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="block text-[12px] font-bold text-[#334155]">
                Mẫu tin nhắn chăm sóc
              </label>
              <span className="text-[10.5px] text-[#64748b]">
                Biến hỗ trợ: <code className="text-[#2563eb]">{'{xung_ho}'}</code>,{' '}
                <code className="text-[#2563eb]">{'{ten_kh}'}</code>
              </span>
            </div>
            <textarea
              rows={5}
              maxLength={2000}
              value={messageTemplate}
              onChange={(e) => setMessageTemplate(e.target.value)}
              placeholder={DEFAULT_CUSTOM_CARE_MESSAGE_TEMPLATE}
              className="w-full rounded-xl bg-white border border-[#dce4ef] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#0f172a] focus:border-[#2563eb] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/15"
            />
          </div>

          <div className="pt-2 border-t border-[#e2e8f0] flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="rounded-xl border border-[#dce4ef] bg-white hover:bg-[#eff6ff] px-4 py-2 text-[13px] font-semibold text-[#334155] cursor-pointer disabled:opacity-50"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSubmitting || parsingFile}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-60 px-5 py-2 text-[13px] font-bold text-white shadow-xs cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang lưu...</span>
                </>
              ) : mode === 'edit' ? (
                <span>Lưu thay đổi</span>
              ) : parsedFile ? (
                <span>Tạo mục &amp; nạp {parsedFile.customers.length} KH</span>
              ) : (
                <span>Tạo mục chăm sóc</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
