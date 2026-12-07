import type { BirthdayCustomer, CustomerTier } from '../data/customerCareData';

export const CUSTOMER_CARE_API_URL =
  'https://script.google.com/macros/s/AKfycbz5QG4stznU1ePhoHuIdFAGN2CwwrOiSsAA0T5CoByEByLAgO7KIvvjoi1k5OaXd6u9/exec';

function normalizeText(val: unknown): string {
  return String(val ?? '')
    .normalize('NFC')
    .trim();
}

function normalizeTier(raw: unknown): CustomerTier {
  const s = normalizeText(raw).toLowerCase();
  if (!s) return '';
  if (s.includes('platinum')) return 'Thẻ Platinum';
  if (s.includes('gold')) return 'Thẻ Gold';
  if (s.includes('thân thiết') || s.includes('than thiet')) return 'KH Thân thiết';
  return '';
}

function normalizeMoney(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  const digits = String(raw ?? '').replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

export async function fetchBirthdayCustomersFromSheet(): Promise<BirthdayCustomer[]> {
  const res = await fetch(CUSTOMER_CARE_API_URL, {
    method: 'GET',
    redirect: 'follow',
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`Không thể tải danh sách khách hàng (HTTP ${res.status}).`);
  }

  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Dữ liệu Chăm sóc khách hàng trả về không đúng định dạng JSON.');
  }

  if (parsed && typeof parsed === 'object' && 'error' in parsed) {
    throw new Error(String((parsed as { error: unknown }).error));
  }

  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed &&
      typeof parsed === 'object' &&
      Array.isArray((parsed as { customers?: unknown[] }).customers)
    ? (parsed as { customers: unknown[] }).customers
    : [];

  const result: BirthdayCustomer[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i] as Record<string, unknown>;
    if (!item || typeof item !== 'object') continue;

    const rowNumber =
      typeof item.rowNumber === 'number' && Number.isFinite(item.rowNumber)
        ? item.rowNumber
        : i + 2;
    const maKh = normalizeText(item.maKh);
    const tenKh = normalizeText(item.tenKh);
    const sdt = normalizeText(item.sdt);
    const ngaySinh = normalizeText(item.ngaySinh);
    const diaChi = normalizeText(item.diaChi);
    const dsTichLuy = normalizeMoney(item.dsTichLuy);
    const cap = normalizeTier(item.cap);
    const daChamSoc = Boolean(item.daChamSoc);
    const ghiChu = normalizeText(item.ghiChu);

    if (!maKh && !tenKh && !sdt) continue;

    result.push({
      id: `${maKh || 'row'}-${rowNumber}`,
      rowNumber,
      maKh,
      tenKh,
      sdt,
      ngaySinh,
      diaChi,
      dsTichLuy,
      cap,
      daChamSoc,
      ghiChu,
    });
  }

  return result;
}

async function postCustomerCareAction(
  payload: Record<string, unknown>
): Promise<{ synced: boolean; rowNumber?: number; error?: string }> {
  try {
    const res = await fetch(CUSTOMER_CARE_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      return { synced: false, error: `HTTP ${res.status}` };
    }

    const txt = await res.text();
    if (!txt || txt.includes('<!DOCTYPE')) {
      return { synced: false, error: 'Phản hồi từ Google Sheets không hợp lệ.' };
    }

    const json = JSON.parse(txt) as Record<string, unknown>;
    const synced = Boolean(json.saved === true || json.status === 'success');
    return {
      synced,
      rowNumber:
        typeof json.rowNumber === 'number' ? json.rowNumber : undefined,
      error: json.error ? String(json.error) : undefined,
    };
  } catch (err) {
    return {
      synced: false,
      error: err instanceof Error ? err.message : 'Lỗi kết nối Google Sheets.',
    };
  }
}

export async function addBirthdayCustomerToSheet(
  customer: BirthdayCustomer
): Promise<{ synced: boolean; rowNumber?: number; error?: string }> {
  return postCustomerCareAction({
    action: 'add',
    maKh: customer.maKh,
    tenKh: customer.tenKh,
    sdt: customer.sdt,
    ngaySinh: customer.ngaySinh,
    diaChi: customer.diaChi,
    dsTichLuy: customer.dsTichLuy,
    cap: customer.cap,
    daChamSoc: customer.daChamSoc,
    ghiChu: customer.ghiChu || '',
  });
}

export async function updateBirthdayCustomerInSheet(
  updated: BirthdayCustomer,
  original: BirthdayCustomer
): Promise<{ synced: boolean; error?: string }> {
  return postCustomerCareAction({
    action: 'update',
    rowNumber: original.rowNumber ?? updated.rowNumber,
    originalMaKh: original.maKh,
    originalSdt: original.sdt,
    originalTenKh: original.tenKh,
    maKh: updated.maKh,
    tenKh: updated.tenKh,
    sdt: updated.sdt,
    ngaySinh: updated.ngaySinh,
    diaChi: updated.diaChi,
    dsTichLuy: updated.dsTichLuy,
    cap: updated.cap,
    daChamSoc: updated.daChamSoc,
    ghiChu: updated.ghiChu || '',
  });
}

export async function toggleBirthdayCustomerCaredInSheet(
  customer: BirthdayCustomer,
  daChamSoc: boolean
): Promise<{ synced: boolean; error?: string }> {
  return postCustomerCareAction({
    action: 'toggle_cared',
    rowNumber: customer.rowNumber,
    maKh: customer.maKh,
    sdt: customer.sdt,
    tenKh: customer.tenKh,
    daChamSoc,
  });
}

export async function deleteBirthdayCustomerFromSheet(
  customer: BirthdayCustomer
): Promise<{ synced: boolean; error?: string }> {
  return postCustomerCareAction({
    action: 'delete',
    rowNumber: customer.rowNumber,
    maKh: customer.maKh,
    sdt: customer.sdt,
    tenKh: customer.tenKh,
  });
}
