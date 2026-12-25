import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  Filter,
  LayoutList,
  Search,
  Table2,
  X,
} from 'lucide-react';
import type { PromotionItem, PromotionSheetPreview } from '../types/promotion';
import { extractFullExcelSheetsFromDataUrl } from '../services/promotionsApi';

interface ExcelPromotionListProps {
  item: PromotionItem;
  blobUrl: string | null;
  showTitleHeader?: boolean;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

type CopyMode = 'primary' | 'full';
type ListViewMode = 'list' | 'table';

function normalizeSearchText(str: string): string {
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

function isSttHeader(label: string): boolean {
  const norm = normalizeSearchText(label).replace(/[^a-z0-9]/g, '');
  return norm === 'stt' || norm === 'tt' || norm === 'no' || norm === 'so';
}

function detectSheetStructure(sheet: PromotionSheetPreview): {
  bannerLines: string[];
  headers: string[];
  dataRows: string[][];
  primaryColIdx: number;
} {
  const rows = sheet.rows;
  if (rows.length === 0) {
    return { bannerLines: [], headers: [], dataRows: [], primaryColIdx: 0 };
  }

  const maxCols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const scanLimit = Math.min(rows.length, 6);

  // Pick the header row: first row with >= 2 non-empty cells that has the highest column density
  let headerRowIdx = 0;
  let bestNonEmpty = 0;
  for (let i = 0; i < scanLimit; i += 1) {
    const nonEmptyCount = rows[i].filter((c) => c.trim() !== '').length;
    if (nonEmptyCount > bestNonEmpty) {
      bestNonEmpty = nonEmptyCount;
      headerRowIdx = i;
    }
  }

  // If the entire sheet is single-column, check whether row 0 looks like a header or pure data
  if (maxCols === 1) {
    const firstCell = (rows[0]?.[0] || '').trim();
    const looksLikeHeader =
      rows.length > 1 &&
      /(mã|ma|sku|code|tên|ten|sản phẩm|san pham|danh sách|danh sach|voucher|coupon|mục|muc|nội dung)/i.test(
        firstCell
      );
    if (looksLikeHeader) {
      return {
        bannerLines: [],
        headers: [firstCell || 'Nội dung'],
        dataRows: rows.slice(1).map((r) => [r[0] || '']),
        primaryColIdx: 0,
      };
    }
    return {
      bannerLines: [],
      headers: ['Nội dung'],
      dataRows: rows.map((r) => [r[0] || '']),
      primaryColIdx: 0,
    };
  }

  // Collect banner notes above the detected header row
  const bannerLines = rows
    .slice(0, headerRowIdx)
    .map((r) => r.filter((c) => c.trim() !== '').join(' · '))
    .filter((line) => line.trim() !== '');

  const rawHeaderRow = rows[headerRowIdx] || [];
  const headers = Array.from({ length: maxCols }, (_, idx) => {
    const val = (rawHeaderRow[idx] || '').trim();
    return val || `Cột ${idx + 1}`;
  });

  const dataRows = rows
    .slice(headerRowIdx + 1)
    .map((r) => Array.from({ length: maxCols }, (_, idx) => (r[idx] || '').trim()))
    .filter((r) => r.some((cell) => cell !== ''));

  // Determine the best primary column (e.g., Mã SP / Code / Voucher / Tên SP, skipping STT)
  let primaryColIdx = -1;
  for (let c = 0; c < headers.length; c += 1) {
    if (isSttHeader(headers[c])) continue;
    const norm = normalizeSearchText(headers[c]);
    if (
      norm.includes('ma ') ||
      norm === 'ma' ||
      norm.includes('code') ||
      norm.includes('sku') ||
      norm.includes('voucher') ||
      norm.includes('coupon')
    ) {
      primaryColIdx = c;
      break;
    }
  }
  if (primaryColIdx === -1) {
    for (let c = 0; c < headers.length; c += 1) {
      if (!isSttHeader(headers[c])) {
        primaryColIdx = c;
        break;
      }
    }
  }
  if (primaryColIdx === -1) primaryColIdx = 0;

  return { bannerLines, headers, dataRows, primaryColIdx };
}

export const ExcelPromotionList: React.FC<ExcelPromotionListProps> = ({
  item,
  blobUrl,
  showTitleHeader = true,
  onNotify,
}) => {
  const sheets = useMemo<PromotionSheetPreview[]>(() => {
    if (item.dataUrl) {
      const full = extractFullExcelSheetsFromDataUrl(item.dataUrl);
      if (full.length > 0) return full;
    }
    return item.tablePreview || [];
  }, [item.dataUrl, item.tablePreview]);

  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [columnFilters, setColumnFilters] = useState<Record<number, string>>({});
  const [copyMode, setCopyMode] = useState<CopyMode>('primary');
  const [viewMode, setViewMode] = useState<ListViewMode>('list');
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const safeSheetIdx = Math.min(activeSheetIdx, Math.max(0, sheets.length - 1));
  const activeSheet = sheets[safeSheetIdx] || null;

  const structure = useMemo(() => {
    if (!activeSheet) {
      return { bannerLines: [], headers: [], dataRows: [], primaryColIdx: 0 };
    }
    return detectSheetStructure(activeSheet);
  }, [activeSheet]);

  // Identify useful categorical columns for 1-click filtering
  const filterableColumns = useMemo(() => {
    const { headers, dataRows } = structure;
    if (dataRows.length < 2) return [];

    const candidates: Array<{ colIdx: number; label: string; values: string[] }> = [];
    for (let c = 0; c < headers.length; c += 1) {
      if (isSttHeader(headers[c])) continue;
      const valueSet = new Set<string>();
      for (const row of dataRows) {
        const v = (row[c] || '').trim();
        if (v) valueSet.add(v);
        if (valueSet.size > 60) break;
      }
      const uniqueCount = valueSet.size;
      const isTooUnique = dataRows.length > 12 && uniqueCount > dataRows.length * 0.85;
      if (uniqueCount >= 2 && uniqueCount <= 60 && !isTooUnique) {
        const sorted = Array.from(valueSet).sort((a, b) =>
          a.localeCompare(b, 'vi', { numeric: true, sensitivity: 'base' })
        );
        candidates.push({ colIdx: c, label: headers[c], values: sorted });
      }
    }
    return candidates.sort((a, b) => a.values.length - b.values.length).slice(0, 6);
  }, [structure]);

  const activeFilterCount = useMemo(() => {
    return Object.values(columnFilters).filter((v) => v && v.trim() !== '').length;
  }, [columnFilters]);

  const hasAnyFilter = searchQuery.trim() !== '' || activeFilterCount > 0;

  // Filtered rows
  const filteredRows = useMemo(() => {
    const { dataRows } = structure;
    const normQuery = normalizeSearchText(searchQuery);
    const activeColEntries = Object.entries(columnFilters).filter(
      ([, val]) => val && val.trim() !== ''
    );

    if (!normQuery && activeColEntries.length === 0) {
      return dataRows;
    }

    return dataRows.filter((row) => {
      for (const [colIdxStr, expectedVal] of activeColEntries) {
        const colIdx = Number(colIdxStr);
        if ((row[colIdx] || '').trim() !== expectedVal) {
          return false;
        }
      }
      if (normQuery) {
        const joined = normalizeSearchText(row.join(' '));
        return joined.includes(normQuery);
      }
      return true;
    });
  }, [structure, searchQuery, columnFilters]);

  const visibleRows = useMemo(
    () => filteredRows.slice(0, visibleLimit),
    [filteredRows, visibleLimit]
  );

  const handleSheetChange = (nextIdx: number) => {
    setActiveSheetIdx(nextIdx);
    setSearchQuery('');
    setColumnFilters({});
    setVisibleLimit(60);
  };

  const handleClearFilters = () => {
    setSearchQuery('');
    setColumnFilters({});
    setVisibleLimit(60);
  };

  const formatRowText = (row: string[], mode: CopyMode): string => {
    const { headers, primaryColIdx } = structure;
    if (mode === 'primary' || headers.length <= 1) {
      return (row[primaryColIdx] || row.find((c) => c.trim() !== '') || '').trim();
    }
    return row
      .map((cell, idx) => ({ cell: cell.trim(), label: headers[idx] }))
      .filter((x) => x.cell !== '' && !isSttHeader(x.label))
      .map((x) => x.cell)
      .join(' - ');
  };

  const triggerCopy = async (key: string, text: string, successMessage: string) => {
    const cleaned = text.trim();
    if (!cleaned) {
      onNotify('error', 'Không có nội dung để sao chép.');
      return;
    }
    try {
      await navigator.clipboard.writeText(cleaned);
      setCopiedKey(key);
      onNotify('success', successMessage);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
    } catch {
      onNotify('error', 'Trình duyệt chưa cho phép sao chép tự động.');
    }
  };

  const handleCopyFilteredList = () => {
    if (filteredRows.length === 0) {
      onNotify('error', 'Danh sách đang lọc không có mục nào để sao chép.');
      return;
    }
    const lines = filteredRows
      .map((row) => formatRowText(row, copyMode))
      .filter((line) => line !== '');
    const modeLabel =
      copyMode === 'primary' && structure.headers.length > 1
        ? `cột "${structure.headers[structure.primaryColIdx]}"`
        : 'danh sách';
    void triggerCopy(
      'copy_all',
      lines.join('\n'),
      `Đã sao chép ${lines.length} mục (${modeLabel}).`
    );
  };

  if (!activeSheet || structure.dataRows.length === 0) {
    return null;
  }

  const primaryHeaderName = structure.headers[structure.primaryColIdx] || 'Mã / Nội dung';
  const hasMultipleCols = structure.headers.length > 1;

  return (
    <div className="bg-white">
      {/* Top Extracted List Header (useful especially for non-admin where admin card bar is hidden) */}
      {showTitleHeader && (
        <div className="px-3.5 py-2.5 sm:px-4 bg-[#f8fafc] border-b border-[#e2e8f0] flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-[#ecfdf5] border border-[#a7f3d0] text-[#047857] inline-flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-4 h-4" />
            </span>
            <h3 className="text-[13.5px] sm:text-[15px] font-extrabold text-[#0f172a] truncate">
              {item.title}
            </h3>
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#eef2fb] text-[#243b70] text-[11px] font-extrabold tabular-nums shrink-0">
              {structure.dataRows.length} mục
            </span>
          </div>

          {blobUrl && (
            <a
              href={blobUrl}
              download={item.fileName}
              className="inline-flex items-center gap-1 rounded-lg border border-[#cbd7f0] bg-white hover:bg-[#eef2fb] px-2.5 py-1 text-[11.5px] font-bold text-[#243b70] whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Tải Excel</span>
            </a>
          )}
        </div>
      )}

      {/* Sheet Switcher Tabs (if Excel has multiple sheets) */}
      {sheets.length > 1 && (
        <div className="px-3.5 py-2 bg-[#f8fafc] border-b border-[#e2e8f0] flex items-center gap-1.5 overflow-x-auto">
          {sheets.map((sheet, idx) => (
            <button
              key={`${sheet.sheetName}-${idx}`}
              type="button"
              onClick={() => handleSheetChange(idx)}
              className={`px-3 py-1.5 rounded-lg text-[12px] font-bold whitespace-nowrap transition-colors cursor-pointer ${
                idx === safeSheetIdx
                  ? 'bg-[#047857] text-white shadow-2xs'
                  : 'bg-white border border-[#dce3ee] text-[#475569] hover:bg-[#f1f5f9]'
              }`}
            >
              {sheet.sheetName}
            </button>
          ))}
        </div>
      )}

      {/* Optional Sheet Title Banner Lines (detected above header row) */}
      {structure.bannerLines.length > 0 && (
        <div className="px-3.5 py-2 bg-[#fffbeb] border-b border-[#fde68a] text-[12px] sm:text-[13px] font-bold text-[#92400e] space-y-0.5">
          {structure.bannerLines.map((line, idx) => (
            <p key={idx}>{line}</p>
          ))}
        </div>
      )}

      {/* Search + Filter + Copy Toolbar */}
      <div className="p-3 sm:px-4 bg-white border-b border-[#edf1f7] space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          {/* Search Input */}
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-[#94a3b8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setVisibleLimit(60);
              }}
              placeholder={`Tìm nhanh trong ${structure.dataRows.length} mục...`}
              className="w-full h-[38px] sm:h-[40px] rounded-xl border border-[#dce3ee] bg-[#f8fafc] pl-9 pr-8 text-[13px] sm:text-[14px] font-medium text-[#0f172a] placeholder:text-[#94a3b8] focus:bg-white focus:border-[#243b70] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Xóa từ khóa tìm kiếm"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md text-[#64748b] hover:bg-[#e2e8f0] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Action Buttons: Filter + Copy + View Toggle */}
          <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
            {filterableColumns.length > 0 && (
              <button
                type="button"
                onClick={() => setShowFilters((v) => !v)}
                className={`h-[38px] sm:h-[40px] px-3 rounded-xl border text-[12.5px] sm:text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                  showFilters || activeFilterCount > 0
                    ? 'border-[#243b70] bg-[#eef2fb] text-[#243b70]'
                    : 'border-[#dce3ee] bg-white hover:bg-[#f8fafc] text-[#334155]'
                }`}
              >
                <Filter className="w-3.5 h-3.5 shrink-0" />
                <span>Lọc{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
              </button>
            )}

            {hasMultipleCols && (
              <select
                value={copyMode}
                onChange={(e) => setCopyMode(e.target.value as CopyMode)}
                aria-label="Chọn kiểu sao chép"
                className="h-[38px] sm:h-[40px] rounded-xl border border-[#dce3ee] bg-[#f8fafc] px-2.5 text-[12px] sm:text-[13px] font-bold text-[#334155] focus:border-[#243b70] focus:outline-none cursor-pointer"
              >
                <option value="primary">Chép: {primaryHeaderName}</option>
                <option value="full">Chép: Cả dòng</option>
              </select>
            )}

            <button
              type="button"
              disabled={filteredRows.length === 0}
              onClick={handleCopyFilteredList}
              className="h-[38px] sm:h-[40px] px-3.5 rounded-xl bg-[#243b70] hover:bg-[#1c2f5c] disabled:opacity-45 text-white text-[12.5px] sm:text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-2xs"
            >
              {copiedKey === 'copy_all' ? (
                <Check className="w-3.5 h-3.5 text-[#86efac] shrink-0" />
              ) : (
                <Copy className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Sao chép ({filteredRows.length})</span>
            </button>

            {/* Desktop List / Table View Toggle */}
            <div className="hidden sm:inline-flex items-center rounded-xl bg-[#f1f5f9] p-0.5 border border-[#e2e8f0]">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                title="Xem dạng danh sách"
                aria-label="Xem dạng danh sách"
                className={`h-[34px] w-8 rounded-lg inline-flex items-center justify-center cursor-pointer ${
                  viewMode === 'list' ? 'bg-white text-[#243b70] shadow-2xs' : 'text-[#64748b]'
                }`}
              >
                <LayoutList className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                title="Xem dạng bảng"
                aria-label="Xem dạng bảng"
                className={`h-[34px] w-8 rounded-lg inline-flex items-center justify-center cursor-pointer ${
                  viewMode === 'table' ? 'bg-white text-[#243b70] shadow-2xs' : 'text-[#64748b]'
                }`}
              >
                <Table2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Expandable Column Filter Bar */}
        {showFilters && filterableColumns.length > 0 && (
          <div className="rounded-xl bg-[#f8fafc] border border-[#dce3ee] p-2.5 sm:p-3 space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {filterableColumns.map((col) => {
                const selectedVal = columnFilters[col.colIdx] || '';
                return (
                  <div key={col.colIdx} className="flex flex-col gap-1">
                    <label className="text-[11px] font-bold text-[#64748b] truncate">
                      {col.label}
                    </label>
                    <select
                      value={selectedVal}
                      onChange={(e) => {
                        const val = e.target.value;
                        setColumnFilters((prev) => {
                          const next = { ...prev };
                          if (!val) {
                            delete next[col.colIdx];
                          } else {
                            next[col.colIdx] = val;
                          }
                          return next;
                        });
                        setVisibleLimit(60);
                      }}
                      className="h-9 rounded-lg border border-[#cbd5e1] bg-white px-2.5 text-[12.5px] font-semibold text-[#0f172a] focus:border-[#243b70] focus:outline-none"
                    >
                      <option value="">Tất cả ({col.values.length})</option>
                      {col.values.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Active Filter Status Summary */}
        {hasAnyFilter && (
          <div className="flex items-center justify-between gap-2 flex-wrap text-[12px]">
            <span className="font-semibold text-[#475569] tabular-nums">
              Đang hiển thị <strong className="text-[#243b70]">{filteredRows.length}</strong> /{' '}
              {structure.dataRows.length} mục khớp bộ lọc
            </span>
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center gap-1 font-bold text-[#dc2626] hover:underline cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Xóa bộ lọc</span>
            </button>
          </div>
        )}
      </div>

      {/* Extracted Items Body */}
      {filteredRows.length === 0 ? (
        <div className="px-4 py-8 text-center text-[13px] font-semibold text-[#64748b]">
          Không tìm thấy mục nào phù hợp với bộ lọc đang chọn.
        </div>
      ) : viewMode === 'table' ? (
        /* Optional PC Table View with Per-Row Copy Button */
        <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
          <table className="w-full border-collapse text-left text-[12.5px] sm:text-[13.5px]">
            <thead className="sticky top-0 z-10 bg-[#f1f5f9] text-[#1e293b]">
              <tr>
                <th className="px-3 py-2 font-extrabold border-b border-[#dce3ee] w-11 text-center">
                  #
                </th>
                {structure.headers.map((h, cIdx) => (
                  <th
                    key={cIdx}
                    className="px-3 py-2 font-extrabold border-b border-[#dce3ee] whitespace-nowrap"
                  >
                    {h}
                  </th>
                ))}
                <th className="px-3 py-2 font-extrabold border-b border-[#dce3ee] text-right whitespace-nowrap w-24">
                  Sao chép
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1f7]">
              {visibleRows.map((row, rIdx) => {
                const rowKey = `tbl_${safeSheetIdx}_${rIdx}`;
                const textToCopy = formatRowText(row, copyMode);
                return (
                  <tr key={rowKey} className="hover:bg-[#f8fafc]">
                    <td className="px-3 py-2 text-center text-[12px] font-bold text-[#94a3b8] tabular-nums">
                      {rIdx + 1}
                    </td>
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className={`px-3 py-2 align-top ${
                          cIdx === structure.primaryColIdx
                            ? 'font-extrabold text-[#0f172a]'
                            : 'text-[#334155]'
                        }`}
                      >
                        {cell}
                      </td>
                    ))}
                    <td className="px-3 py-1.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          void triggerCopy(rowKey, textToCopy, `Đã sao chép "${textToCopy.slice(0, 48)}"`)
                        }
                        className={`h-7 px-2.5 rounded-lg border text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                          copiedKey === rowKey
                            ? 'border-[#86efac] bg-[#dcfce7] text-[#15803d]'
                            : 'border-[#dce3ee] bg-white hover:bg-[#eef2fb] hover:border-[#cbd7f0] text-[#243b70]'
                        }`}
                      >
                        {copiedKey === rowKey ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Đã chép</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Chép</span>
                          </>
                        )}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        /* Default Clean Scannable List View (Zero Horizontal Scroll on Mobile) */
        <ul className="divide-y divide-[#edf1f7] max-h-[540px] overflow-y-auto">
          {visibleRows.map((row, rIdx) => {
            const rowKey = `row_${safeSheetIdx}_${rIdx}`;
            const primaryVal = (
              row[structure.primaryColIdx] ||
              row.find((c) => c.trim() !== '') ||
              ''
            ).trim();
            const textToCopy = formatRowText(row, copyMode);

            const secondaryPairs = row
              .map((val, cIdx) => ({
                colIdx: cIdx,
                label: structure.headers[cIdx],
                val: val.trim(),
              }))
              .filter(
                (p) =>
                  p.colIdx !== structure.primaryColIdx &&
                  p.val !== '' &&
                  !isSttHeader(p.label)
              );

            return (
              <li
                key={rowKey}
                className="px-3.5 py-2.5 sm:px-4 sm:py-3 hover:bg-[#f8fafc] flex items-start justify-between gap-2.5 transition-colors"
              >
                <div className="min-w-0 flex-1 flex items-start gap-2.5">
                  <span className="mt-0.5 min-w-[24px] h-5 px-1 rounded-md bg-[#f1f5f9] text-[#64748b] text-[11px] font-extrabold tabular-nums inline-flex items-center justify-center shrink-0">
                    {rIdx + 1}
                  </span>

                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() =>
                        void triggerCopy(
                          `${rowKey}_primary`,
                          primaryVal,
                          `Đã sao chép "${primaryVal.slice(0, 48)}"`
                        )
                      }
                      title="Nhấn để sao chép nhanh"
                      className="text-left text-[13.5px] sm:text-[15px] font-extrabold text-[#0f172a] hover:text-[#243b70] break-words cursor-pointer leading-snug"
                    >
                      {primaryVal}
                    </button>

                    {secondaryPairs.length > 0 && (
                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] sm:text-[12.5px] text-[#475569]">
                        {secondaryPairs.map((pair) => (
                          <span
                            key={pair.colIdx}
                            className="inline-flex items-baseline gap-1 rounded-md bg-[#f8fafc] border border-[#e2e8f0] px-2 py-0.5 max-w-full"
                          >
                            <span className="font-semibold text-[#64748b] shrink-0">
                              {pair.label}:
                            </span>
                            <span className="font-bold text-[#1e293b] break-words">
                              {pair.val}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Per-Row Quick Copy Button */}
                <button
                  type="button"
                  onClick={() =>
                    void triggerCopy(
                      rowKey,
                      textToCopy,
                      `Đã sao chép "${textToCopy.slice(0, 48)}"`
                    )
                  }
                  className={`h-8 px-2.5 sm:px-3 rounded-lg border text-[11.5px] sm:text-[12.5px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${
                    copiedKey === rowKey || copiedKey === `${rowKey}_primary`
                      ? 'border-[#86efac] bg-[#dcfce7] text-[#15803d]'
                      : 'border-[#cbd7f0] bg-[#eef2fb]/70 hover:bg-[#e0e8f8] text-[#243b70]'
                  }`}
                >
                  {copiedKey === rowKey || copiedKey === `${rowKey}_primary` ? (
                    <>
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span>Đã chép</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 shrink-0" />
                      <span>Sao chép</span>
                    </>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* Pagination / Footer */}
      <div className="px-3.5 py-2.5 sm:px-4 bg-[#f8fafc] border-t border-[#edf1f7] flex items-center justify-between gap-2 flex-wrap text-[12px] text-[#64748b]">
        <span className="inline-flex items-center gap-1.5 font-semibold tabular-nums">
          <FileSpreadsheet className="w-3.5 h-3.5 text-[#047857] shrink-0" />
          <span>
            Hiển thị {visibleRows.length}/{filteredRows.length} mục
            {hasAnyFilter ? ` (tổng ${structure.dataRows.length})` : ''} · {item.fileName}
          </span>
        </span>

        {filteredRows.length > visibleLimit && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setVisibleLimit((prev) => prev + 60)}
              className="px-2.5 py-1 rounded-lg border border-[#cbd7f0] bg-white hover:bg-[#eef2fb] text-[12px] font-bold text-[#243b70] cursor-pointer"
            >
              Xem thêm (+60)
            </button>
            <button
              type="button"
              onClick={() => setVisibleLimit(filteredRows.length)}
              className="px-2.5 py-1 rounded-lg bg-[#243b70] hover:bg-[#1c2f5c] text-[12px] font-bold text-white cursor-pointer"
            >
              Xem tất cả ({filteredRows.length})
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
