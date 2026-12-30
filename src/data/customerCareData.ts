export type CustomerTier = 'KH Thân thiết' | 'Thẻ Gold' | 'Thẻ Platinum' | '';

export type CustomerCareTab = 'today' | 'calendar' | 'list';

export interface BirthdayCustomer {
  id: string;
  rowNumber?: number;
  maKh: string;
  tenKh: string;
  sdt: string;
  ngaySinh: string; // DD/MM/YYYY
  diaChi: string;
  dsTichLuy: number;
  cap: CustomerTier;
  daChamSoc: boolean;
  ghiChu?: string;
  hoanThanh?: string;
  ketQua?: string;
  thongTinThem?: string;
}

export interface CustomCustomerCareSectionMeta {
  sectionId: string;
  name: string;
  messageTemplate: string;
  sourceFileName: string;
  totalCount: number;
  chunkCount: number;
  revision: number;
  createdAtIso: string;
  updatedAtIso: string;
}

export const CUSTOM_CARE_COMPLETION_PRESETS = [
  'Đã hoàn thành',
  'Đang chăm sóc',
  'Chưa liên hệ được',
  'Hẹn gọi lại',
] as const;

export const CUSTOM_CARE_RESULT_PRESETS = [
  'Khách quan tâm / Hẹn ghé',
  'Đã ghé / Chốt đơn',
  'Đã nhắn Zalo',
  'Không nghe máy / Thuê bao',
  'Chưa có nhu cầu',
] as const;

export const DEFAULT_CUSTOM_CARE_MESSAGE_TEMPLATE = `Dạ em chào {xung_ho} {ten_kh}. Em là nhân viên Huy Thanh Jewelry ạ.
Em xin phép liên hệ chăm sóc và gửi đến {xung_ho} thông tin ưu đãi mới nhất tại cửa hàng Huy Thanh 102 Quang Trung.
Khi nào tiện {xung_ho} ghé cửa hàng để bên em hỗ trợ chu đáo nhé ạ!`;

const STORAGE_KEY = 'ht23_customer_care_live_cache_v2';

export function formatCurrencyVND(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '—';
  return `${Math.round(amount).toLocaleString('vi-VN')} ₫`;
}

export function parseBirthdayDay(ngaySinh: string): number | null {
  const trimmed = (ngaySinh || '').trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = Number(trimmed.slice(8, 10));
    return d >= 1 && d <= 31 ? d : null;
  }
  const parts = trimmed.split(/[/-]/);
  if (parts.length >= 2) {
    const d = Number(parts[0]);
    return d >= 1 && d <= 31 ? d : null;
  }
  return null;
}

export function normalizeDateToDisplay(input: string): string {
  const trimmed = (input || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-');
    return `${d}/${m}/${y}`;
  }
  return trimmed;
}

export function displayDateToInput(ngaySinh: string): string {
  const trimmed = (ngaySinh || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parts = trimmed.split('/');
  if (parts.length === 3) {
    const [d, m, y] = parts;
    return `${y.padStart(4, '0')}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return '';
}

export function getTodayVNCalendarInfo(): {
  day: number;
  month: number;
  year: number;
  formatted: string;
} {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).formatToParts(new Date());
    const day = Number(parts.find((p) => p.type === 'day')?.value || '7');
    const month = Number(parts.find((p) => p.type === 'month')?.value || '12');
    const year = Number(parts.find((p) => p.type === 'year')?.value || '2026');
    if (month === 12) {
      return {
        day,
        month,
        year,
        formatted: `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`,
      };
    }
  } catch {
    // fallback below
  }
  return {
    day: 7,
    month: 12,
    year: 2026,
    formatted: '07/12/2026',
  };
}

export function inferPronoun(tenKh: string): 'chị' | 'anh' {
  const upper = (tenKh || '').toUpperCase();
  if (
    /\b(THỊ|NGỌC|THÚY|LAN|YẾN|TRINH|PHƯƠNG|MAI|HUYỀN|HÀ|LINH|UYÊN|TÂM|CHÂU|DUNG|THỦY|OANH|HẢO|TRANG|NHƯ|XUÂN|LOAN|LÀNH|HẠNH|VY|TRÂM|QUỲNH|THẢO)\b/.test(
      upper
    )
  ) {
    return 'chị';
  }
  if (
    /\b(VĂN|XUÂN HUY|ANH TÚ|NHẬT CƯỜNG|HÙNG|MINH TÂN|VIẾT ĐỨC|XUÂN HƯỚNG|HOÀNG VINH|TẤN SƠN|TRUNG ANH|BÁ LUÂN|THÀNH THÁI|TRÍ THẠCH|CÔNG MINH|XUÂN KHANG|QUỐC|TUẤN|MINH|HÙNG|PHÚC)\b/.test(
      upper
    )
  ) {
    return 'anh';
  }
  return 'chị';
}

export function buildBirthdayMessage(
  customer: BirthdayCustomer | null,
  pronounOverride?: 'chị' | 'anh'
): string {
  const pronoun = pronounOverride || (customer ? inferPronoun(customer.tenKh) : 'chị');
  const greeting = customer
    ? `Dạ em chào ${pronoun} ${customer.tenKh}. Em là nhân viên Huy Thanh ạ.`
    : `Dạ em chào ${pronoun}. Em là nhân viên Huy Thanh ạ.`;

  return `${greeting}
Mình là khách hàng thân thiết có sinh nhật trong tháng 12, bên em có gửi tặng mình voucher sinh nhật giảm 15% (Thời hạn sử dụng từ: 01/12-30/12) áp dụng cho toàn bộ sản phẩm trang sức vàng 10K, 14K, 18K tại cửa hàng (không áp dụng đối với vàng 22K - 24K).
Khi nào tiện ${pronoun} ghé cửa hàng để sử dụng voucher và nhận quà tặng nhé ạ.
Nhân dịp sinh nhật, em kính chúc ${pronoun} thật nhiều sức khỏe, niềm vui và luôn gặp nhiều may mắn. Mong sớm được đón tiếp ${pronoun} tại Huy Thanh ạ! 🎂 /-rose`;
}

export function buildCustomCareMessage(
  template: string | undefined,
  customer: BirthdayCustomer | null,
  pronounOverride?: 'chị' | 'anh'
): string {
  const pronoun = pronounOverride || (customer ? inferPronoun(customer.tenKh) : 'chị');
  const capPronoun = pronoun === 'anh' ? 'Anh' : 'Chị';
  const baseTemplate = (template || '').trim() || DEFAULT_CUSTOM_CARE_MESSAGE_TEMPLATE;
  const customerName = customer?.tenKh?.trim() || '';

  return baseTemplate
    .replace(/\{Xung_ho\}/g, capPronoun)
    .replace(/\{xung_ho\}/gi, pronoun)
    .replace(/\{ten_kh\}/gi, customerName)
    .replace(/\{ma_kh\}/gi, customer?.maKh?.trim() || '')
    .replace(/\{sdt\}/gi, customer?.sdt?.trim() || '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ \./g, '.');
}

export const INITIAL_BIRTHDAY_CUSTOMERS: BirthdayCustomer[] = [
  // Danh sách top rows (exact match to Screenshot 3)
  {
    id: 'kh-1068897',
    maKh: 'KH1068897',
    tenKh: 'NHƯ NGỌC',
    sdt: '0888501504',
    ngaySinh: '20/12/1989',
    diaChi: 'Phường Tân Lập, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1071204',
    maKh: 'KH1071204',
    tenKh: 'ĐOÀN THỊ LÀNH',
    sdt: '0905269058',
    ngaySinh: '30/12/1990',
    diaChi: 'Phường Phước Hải, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1069581',
    maKh: 'KH1069581',
    tenKh: 'NHẬT LINH',
    sdt: '0352940993',
    ngaySinh: '08/12/1991',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1071288',
    maKh: 'KH1071288',
    tenKh: 'NGỌC UYÊN',
    sdt: '0329937280',
    ngaySinh: '27/12/1996',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1317061',
    maKh: 'KH1317061',
    tenKh: 'LÊ VIẾT ĐỨC',
    sdt: '0977271299',
    ngaySinh: '27/12/1999',
    diaChi: 'Phường Vĩnh Hòa, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 1948800,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1195632',
    maKh: 'KH1195632',
    tenKh: 'LANA COETSEE',
    sdt: '0378702962',
    ngaySinh: '30/12/1965',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 885000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1216993',
    maKh: 'KH1216993',
    tenKh: 'CÔ LOAN',
    sdt: '0818695968',
    ngaySinh: '22/12/1967',
    diaChi: 'Phường Phước Tiến, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1141139',
    maKh: 'KH1141139',
    tenKh: 'LÊ XUÂN HƯỚNG',
    sdt: '0905022009',
    ngaySinh: '25/12/1967',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1336114',
    maKh: 'KH1336114',
    tenKh: 'HUỲNH THỊ THU TRANG',
    sdt: '0935309768',
    ngaySinh: '11/12/1968',
    diaChi: 'Phường Phương Sài, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1258061',
    maKh: 'KH1258061',
    tenKh: 'ĐỖ THỊ HƯƠNG MAI',
    sdt: '0905058154',
    ngaySinh: '10/12/1969',
    diaChi: 'Phường Tân Lập, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 1519000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1330305',
    maKh: 'KH1330305',
    tenKh: 'NGUYỄN THỊ CHUNG',
    sdt: '0982506705',
    ngaySinh: '20/12/1969',
    diaChi: 'Thị xã Ninh Hòa, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1104137',
    maKh: 'KH1104137',
    tenKh: 'CHI LINH',
    sdt: '0906454554',
    ngaySinh: '10/12/1970',
    diaChi: 'Phường Phước Hòa, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1329052',
    maKh: 'KH1329052',
    tenKh: 'NGÔ ANH PHƯƠNG LAN',
    sdt: '0914455984',
    ngaySinh: '26/12/1975',
    diaChi: 'Phường Xương Huân, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 1668000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1079907',
    maKh: 'KH1079907',
    tenKh: 'THANH TÂM',
    sdt: '0903218687',
    ngaySinh: '30/12/1975',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1096769',
    maKh: 'KH1096769',
    tenKh: 'THANH TÂM',
    sdt: '0945853808',
    ngaySinh: '30/12/1975',
    diaChi: 'Phường Vĩnh Hải, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1191836',
    maKh: 'KH1191836',
    tenKh: 'PHẠM THỊ THANH TÂM',
    sdt: '0903218786',
    ngaySinh: '30/12/1975',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 2041000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },

  // Ngày 07/12 — 14 khách hàng khớp chính xác hình mẫu Tab 1 & Tab 2
  {
    id: 'kh-1217458',
    maKh: 'KH1217458',
    tenKh: 'NGUYỄN KHOA ANH TÚ',
    sdt: '0905733098',
    ngaySinh: '07/12/1987',
    diaChi: 'Phường Phước Tiến, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 2599000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1168293',
    maKh: 'KH1168293',
    tenKh: 'NGUYỄN XUÂN HUY',
    sdt: '0336354491',
    ngaySinh: '07/12/1991',
    diaChi: 'Thị trấn Diên Khánh, Diên Khánh, Khánh Hòa',
    dsTichLuy: 999000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1192297',
    maKh: 'KH1192297',
    tenKh: 'SETLANA AKIMOVA',
    sdt: '0374690200',
    ngaySinh: '07/12/1994',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 10372000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1118530',
    maKh: 'KH1118530',
    tenKh: 'TRẦN THỊ THÚY NHƯ',
    sdt: '0368464985',
    ngaySinh: '07/12/1995',
    diaChi: 'Phường Tân Lập, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 22478000,
    cap: 'Thẻ Gold',
    daChamSoc: false,
  },
  {
    id: 'kh-1319049',
    maKh: 'KH1319049',
    tenKh: 'ĐÀO THANH XUÂN',
    sdt: '0347104012',
    ngaySinh: '07/12/1995',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 737800,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1174246',
    maKh: 'KH1174246',
    tenKh: 'NGUYỄN NHẬT CƯỜNG',
    sdt: '0886602260',
    ngaySinh: '07/12/1996',
    diaChi: 'Thị xã Ninh Hòa, Khánh Hòa',
    dsTichLuy: 6360000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1153410',
    maKh: 'KH1153410',
    tenKh: 'LÊ HÙNG TÚ',
    sdt: '0354629482',
    ngaySinh: '07/12/1997',
    diaChi: 'Vĩnh Thạnh, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1379147',
    maKh: 'KH1379147',
    tenKh: 'HỒ VŨ MINH TÂN',
    sdt: '0342490712',
    ngaySinh: '07/12/1997',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 9297900,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1241890',
    maKh: 'KH1241890',
    tenKh: 'HỒ THỊ HOÀNG YẾN',
    sdt: '0916312674',
    ngaySinh: '07/12/1997',
    diaChi: 'Phường Phước Hòa, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 4850000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1265321',
    maKh: 'KH1265321',
    tenKh: 'TRẦN THỊ LAN ANH',
    sdt: '0387246058',
    ngaySinh: '07/12/1998',
    diaChi: 'Phường Vĩnh Hải, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 3120000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1289402',
    maKh: 'KH1289402',
    tenKh: 'TRẦN THỊ THẾ NAM',
    sdt: '0398639414',
    ngaySinh: '07/12/1994',
    diaChi: 'Phường Xương Huân, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 2890000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1304115',
    maKh: 'KH1304115',
    tenKh: 'LÊ PHÙNG NGỌC TRINH',
    sdt: '0901906671',
    ngaySinh: '07/12/1996',
    diaChi: 'Phường Phước Long, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 5420000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1312884',
    maKh: 'KH1312884',
    tenKh: 'NGUYỄN HỒNG HUY PHƯƠNG',
    sdt: '0325430230',
    ngaySinh: '07/12/1993',
    diaChi: 'Phường Tân Lập, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 7650000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1338219',
    maKh: 'KH1338219',
    tenKh: 'PHẠM NGỌC BẢO CHÂU',
    sdt: '0905884216',
    ngaySinh: '07/12/1992',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 48650000,
    cap: 'Thẻ Platinum',
    daChamSoc: false,
  },

  // Các ngày còn lại trong Tháng 12 (khớp các tên hiển thị trên lịch Tháng 12)
  {
    id: 'kh-1100101',
    maKh: 'KH1100101',
    tenKh: 'TRẦN LÊ ĐÔNG NGHI',
    sdt: '0905112233',
    ngaySinh: '01/12/1993',
    diaChi: 'Phường Phước Tiến, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 4250000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100102',
    maKh: 'KH1100102',
    tenKh: 'HUỲNH THỊ THANH THẢO',
    sdt: '0935221144',
    ngaySinh: '01/12/1991',
    diaChi: 'Phường Tân Lập, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100103',
    maKh: 'KH1100103',
    tenKh: 'ANH TUẤN',
    sdt: '0988445512',
    ngaySinh: '01/12/1988',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100104',
    maKh: 'KH1100104',
    tenKh: 'NGÔ THỊ HUYỀN',
    sdt: '0905678123',
    ngaySinh: '02/12/1990',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 24800000,
    cap: 'Thẻ Gold',
    daChamSoc: false,
  },
  {
    id: 'kh-1100105',
    maKh: 'KH1100105',
    tenKh: 'MAI THỊ CẨM LAI',
    sdt: '0914231876',
    ngaySinh: '02/12/1986',
    diaChi: 'Phường Vĩnh Hải, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 3450000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100106',
    maKh: 'KH1100106',
    tenKh: 'BÁ LUÂN',
    sdt: '0389124567',
    ngaySinh: '02/12/1995',
    diaChi: 'Diên Khánh, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100107',
    maKh: 'KH1100107',
    tenKh: 'RENAT',
    sdt: '0378442190',
    ngaySinh: '03/12/1984',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 6780000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100108',
    maKh: 'KH1100108',
    tenKh: 'NGUYỄN THỊ ÁNH PHƯỢNG',
    sdt: '0905319822',
    ngaySinh: '03/12/1992',
    diaChi: 'Phường Phước Hòa, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 5120000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100109',
    maKh: 'KH1100109',
    tenKh: 'LÊ THỊ TÙY ANH',
    sdt: '0934881120',
    ngaySinh: '03/12/1996',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100110',
    maKh: 'KH1100110',
    tenKh: 'NGÔ BÍCH NGỌC',
    sdt: '0905772341',
    ngaySinh: '04/12/1994',
    diaChi: 'Phường Tân Lập, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100111',
    maKh: 'KH1100111',
    tenKh: 'NGUYỄN THÀNH THÁI',
    sdt: '0987341209',
    ngaySinh: '04/12/1989',
    diaChi: 'Cam Lâm, Khánh Hòa',
    dsTichLuy: 4680000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100112',
    maKh: 'KH1100112',
    tenKh: 'TRỊNH THỊ VÂN ANH',
    sdt: '0913890456',
    ngaySinh: '04/12/1997',
    diaChi: 'Phường Xương Huân, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100113',
    maKh: 'KH1100113',
    tenKh: 'LIZHANNA',
    sdt: '0359001287',
    ngaySinh: '05/12/1991',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 8920000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100114',
    maKh: 'KH1100114',
    tenKh: 'PHẠM THANH LỘC',
    sdt: '0905992311',
    ngaySinh: '05/12/1987',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100115',
    maKh: 'KH1100115',
    tenKh: 'NGUYỄN TRÍ THẠCH',
    sdt: '0976541208',
    ngaySinh: '05/12/1990',
    diaChi: 'Thị xã Ninh Hòa, Khánh Hòa',
    dsTichLuy: 2150000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100116',
    maKh: 'KH1100116',
    tenKh: 'ĐẶNG THỊ THỦY',
    sdt: '0935610984',
    ngaySinh: '06/12/1985',
    diaChi: 'Phường Phước Long, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100117',
    maKh: 'KH1100117',
    tenKh: 'NGUYỄN HOÀNG ANH',
    sdt: '0905214879',
    ngaySinh: '06/12/1993',
    diaChi: 'Phường Phước Tiến, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 6490000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100118',
    maKh: 'KH1100118',
    tenKh: 'IGOR KOLCHEV',
    sdt: '0348902311',
    ngaySinh: '06/12/1982',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 52300000,
    cap: 'Thẻ Platinum',
    daChamSoc: false,
  },
  {
    id: 'kh-1100119',
    maKh: 'KH1100119',
    tenKh: 'NGUYỄN THỊ HỒNG LIÊN',
    sdt: '0905456721',
    ngaySinh: '08/12/1990',
    diaChi: 'Phường Tân Lập, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 3980000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100120',
    maKh: 'KH1100120',
    tenKh: 'TRẦN TRUNG ANH',
    sdt: '0918762341',
    ngaySinh: '08/12/1994',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100121',
    maKh: 'KH1100121',
    tenKh: 'HUỲNH PHẠM TRẦN KHANH',
    sdt: '0932145980',
    ngaySinh: '09/12/1995',
    diaChi: 'Phường Phương Sài, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100122',
    maKh: 'KH1100122',
    tenKh: 'PHAN SĨ BÌNH',
    sdt: '0905671234',
    ngaySinh: '09/12/1988',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 4120000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100123',
    maKh: 'KH1100123',
    tenKh: 'HUỲNH THỊ PHƯƠNG UYÊN',
    sdt: '0387123490',
    ngaySinh: '09/12/1998',
    diaChi: 'Phường Vĩnh Hải, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100124',
    maKh: 'KH1100124',
    tenKh: 'NGUYỄN THỊ PHƯỢNG',
    sdt: '0905889123',
    ngaySinh: '10/12/1986',
    diaChi: 'Phường Phước Hòa, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 7850000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100125',
    maKh: 'KH1100125',
    tenKh: 'LÊ THỊ PHƯƠNG NAM',
    sdt: '0914772209',
    ngaySinh: '11/12/1992',
    diaChi: 'Phường Tân Lập, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 2940000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100126',
    maKh: 'KH1100126',
    tenKh: 'LÊ THỊ THANH HUYỀN',
    sdt: '0983441129',
    ngaySinh: '11/12/1995',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100127',
    maKh: 'KH1100127',
    tenKh: 'NGUYỄN HOÀNG VINH',
    sdt: '0905334890',
    ngaySinh: '12/12/1989',
    diaChi: 'Phường Xương Huân, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 6150000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100128',
    maKh: 'KH1100128',
    tenKh: 'NGUYỄN TẤN SƠN',
    sdt: '0974112288',
    ngaySinh: '12/12/1991',
    diaChi: 'Diên Khánh, Khánh Hòa',
    dsTichLuy: 3450000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100129',
    maKh: 'KH1100129',
    tenKh: 'TRẦN THỊ THANH TUYỀN',
    sdt: '0365889910',
    ngaySinh: '12/12/1996',
    diaChi: 'Phường Phước Long, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100130',
    maKh: 'KH1100130',
    tenKh: 'NGUYỄN HỒNG ANH',
    sdt: '0905712398',
    ngaySinh: '13/12/1994',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 4890000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100131',
    maKh: 'KH1100131',
    tenKh: 'MINH HUẤN',
    sdt: '0935098123',
    ngaySinh: '13/12/1987',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100132',
    maKh: 'KH1100132',
    tenKh: 'LÊ NGỌC ANH',
    sdt: '0905129834',
    ngaySinh: '13/12/1999',
    diaChi: 'Phường Phước Tiến, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100133',
    maKh: 'KH1100133',
    tenKh: 'CAO KIM OANH',
    sdt: '0915342980',
    ngaySinh: '14/12/1988',
    diaChi: 'Phường Tân Lập, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 5620000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100134',
    maKh: 'KH1100134',
    tenKh: 'NIKOLAI KABANOV',
    sdt: '0372910455',
    ngaySinh: '14/12/1983',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100135',
    maKh: 'KH1100135',
    tenKh: 'MAXIMILIANO',
    sdt: '0394812093',
    ngaySinh: '14/12/1990',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 26400000,
    cap: 'Thẻ Gold',
    daChamSoc: false,
  },
  {
    id: 'kh-1100136',
    maKh: 'KH1100136',
    tenKh: 'LÊ THỊ THANH HẢO',
    sdt: '0905832145',
    ngaySinh: '15/12/1992',
    diaChi: 'Phường Phước Hải, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 3780000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100137',
    maKh: 'KH1100137',
    tenKh: 'PHAN THỊ THÙY VI',
    sdt: '0345678912',
    ngaySinh: '15/12/1996',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 2450000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100138',
    maKh: 'KH1100138',
    tenKh: 'NGUYỄN KHÁNH BÌNH',
    sdt: '0984512309',
    ngaySinh: '15/12/1991',
    diaChi: 'Phường Vĩnh Hòa, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100139',
    maKh: 'KH1100139',
    tenKh: 'NGUYỄN THỊ THÙY DUNG',
    sdt: '0905667788',
    ngaySinh: '16/12/1993',
    diaChi: 'Phường Tân Lập, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 21850000,
    cap: 'Thẻ Gold',
    daChamSoc: false,
  },
  {
    id: 'kh-1100140',
    maKh: 'KH1100140',
    tenKh: 'NGUYỄN LÊ NHƯ HẢO',
    sdt: '0935778899',
    ngaySinh: '16/12/1995',
    diaChi: 'Phường Phước Tiến, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 4100000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100141',
    maKh: 'KH1100141',
    tenKh: 'TRUNG NGUYÊN',
    sdt: '0912345670',
    ngaySinh: '16/12/1989',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100142',
    maKh: 'KH1100142',
    tenKh: 'MAI KHANH',
    sdt: '0905441298',
    ngaySinh: '17/12/1994',
    diaChi: 'Phường Xương Huân, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 3290000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100143',
    maKh: 'KH1100143',
    tenKh: 'BÙI LÊ THANH TRÀ',
    sdt: '0987654120',
    ngaySinh: '17/12/1997',
    diaChi: 'Phường Phước Hòa, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100144',
    maKh: 'KH1100144',
    tenKh: 'VIKTORIIA',
    sdt: '0389765123',
    ngaySinh: '17/12/1991',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100145',
    maKh: 'KH1100145',
    tenKh: 'NGUYỆT HUYỀN',
    sdt: '0905312490',
    ngaySinh: '18/12/1990',
    diaChi: 'Phường Tân Lập, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100146',
    maKh: 'KH1100146',
    tenKh: 'ĐỖ KHÁNH NGUYÊN',
    sdt: '0914887766',
    ngaySinh: '18/12/1992',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 25120000,
    cap: 'Thẻ Gold',
    daChamSoc: false,
  },
  {
    id: 'kh-1100147',
    maKh: 'KH1100147',
    tenKh: 'KHÁNH HÀ',
    sdt: '0935991144',
    ngaySinh: '18/12/1995',
    diaChi: 'Phường Phước Tiến, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 20890000,
    cap: 'Thẻ Gold',
    daChamSoc: false,
  },
  {
    id: 'kh-1100148',
    maKh: 'KH1100148',
    tenKh: 'TRẦN THỊ NGỌC ĐỨC',
    sdt: '0905781239',
    ngaySinh: '19/12/1988',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 5400000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100149',
    maKh: 'KH1100149',
    tenKh: 'VŨ MINH THÀNH',
    sdt: '0978234190',
    ngaySinh: '19/12/1993',
    diaChi: 'Phường Vĩnh Hải, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 2890000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100150',
    maKh: 'KH1100150',
    tenKh: 'NGUYỄN ĐỨC HÀ',
    sdt: '0905912834',
    ngaySinh: '20/12/1985',
    diaChi: 'Phường Phước Long, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 6250000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100151',
    maKh: 'KH1100151',
    tenKh: 'KHOTEEV ANTON',
    sdt: '0378112299',
    ngaySinh: '21/12/1987',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 9120000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100152',
    maKh: 'KH1100152',
    tenKh: 'NGUYỄN PHÚC BẮC',
    sdt: '0905419283',
    ngaySinh: '21/12/1990',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100153',
    maKh: 'KH1100153',
    tenKh: 'LÊ TRẦN THẢO VY',
    sdt: '0367891234',
    ngaySinh: '22/12/1998',
    diaChi: 'Phường Tân Lập, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 3720000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100154',
    maKh: 'KH1100154',
    tenKh: 'ĐỖ THỊ THANH TRÂM',
    sdt: '0934129876',
    ngaySinh: '22/12/1994',
    diaChi: 'Phường Phước Hòa, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 5180000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100155',
    maKh: 'KH1100155',
    tenKh: 'THANH TÙNG',
    sdt: '0905298123',
    ngaySinh: '23/12/1991',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100156',
    maKh: 'KH1100156',
    tenKh: 'TAN NGUYEN',
    sdt: '0918234567',
    ngaySinh: '23/12/1988',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 4480000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100157',
    maKh: 'KH1100157',
    tenKh: 'LÊ THỊ HOÀI VÂN',
    sdt: '0989123450',
    ngaySinh: '23/12/1993',
    diaChi: 'Diên Khánh, Khánh Hòa',
    dsTichLuy: 2890000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100158',
    maKh: 'KH1100158',
    tenKh: 'ALEX',
    sdt: '0356789123',
    ngaySinh: '24/12/1986',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 7450000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100159',
    maKh: 'KH1100159',
    tenKh: 'ANTON B',
    sdt: '0378901234',
    ngaySinh: '24/12/1989',
    diaChi: 'Phường Vĩnh Hòa, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100160',
    maKh: 'KH1100160',
    tenKh: 'TRẦN VÕ THỤY MINH THƯ',
    sdt: '0905678932',
    ngaySinh: '24/12/1996',
    diaChi: 'Phường Phước Tiến, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 42800000,
    cap: 'Thẻ Platinum',
    daChamSoc: false,
  },
  {
    id: 'kh-1100161',
    maKh: 'KH1100161',
    tenKh: 'HOÀNG DUNG',
    sdt: '0914567890',
    ngaySinh: '25/12/1992',
    diaChi: 'Phường Tân Lập, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 3920000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100162',
    maKh: 'KH1100162',
    tenKh: 'LƯƠNG CÔNG MINH',
    sdt: '0905112398',
    ngaySinh: '25/12/1990',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 5210000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100163',
    maKh: 'KH1100163',
    tenKh: 'LÊ THỊ THU HÀ',
    sdt: '0935678210',
    ngaySinh: '26/12/1991',
    diaChi: 'Phường Phước Hải, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 4320000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100164',
    maKh: 'KH1100164',
    tenKh: 'NGUYỄN THỊ MINH KHUÊ',
    sdt: '0982345198',
    ngaySinh: '26/12/1997',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 2670000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100165',
    maKh: 'KH1100165',
    tenKh: 'NGUYỄN XUÂN KHANG',
    sdt: '0905891234',
    ngaySinh: '27/12/1994',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100166',
    maKh: 'KH1100166',
    tenKh: 'TRẦN THỊ TRANG',
    sdt: '0935412890',
    ngaySinh: '28/12/1993',
    diaChi: 'Phường Vĩnh Hải, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 3890000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100167',
    maKh: 'KH1100167',
    tenKh: 'NGUYỄN LƯƠNG HIỀN NHI',
    sdt: '0913456890',
    ngaySinh: '28/12/1996',
    diaChi: 'Phường Phước Hòa, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 6120000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100168',
    maKh: 'KH1100168',
    tenKh: 'PHƯƠNG LINH',
    sdt: '0347891209',
    ngaySinh: '28/12/1998',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100169',
    maKh: 'KH1100169',
    tenKh: 'NGUYỄN THỊ TỐ TRINH',
    sdt: '0905712890',
    ngaySinh: '29/12/1992',
    diaChi: 'Phường Tân Lập, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 5490000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100170',
    maKh: 'KH1100170',
    tenKh: 'HOÀNG TRẦN NHƯ Ý',
    sdt: '0932891045',
    ngaySinh: '29/12/1995',
    diaChi: 'Phường Phước Tiến, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 2980000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100171',
    maKh: 'KH1100171',
    tenKh: 'PHẠM THỊ THÙY DUNG',
    sdt: '0987123098',
    ngaySinh: '29/12/1990',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
  {
    id: 'kh-1100172',
    maKh: 'KH1100172',
    tenKh: 'NGUYỄN NGỌC PHƯỚC',
    sdt: '0905456190',
    ngaySinh: '31/12/1989',
    diaChi: 'Phường Lộc Thọ, Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 4720000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100173',
    maKh: 'KH1100173',
    tenKh: 'NGUYỄN VIẾT THÀNH',
    sdt: '0914231908',
    ngaySinh: '31/12/1991',
    diaChi: 'Thị xã Ninh Hòa, Khánh Hòa',
    dsTichLuy: 3150000,
    cap: 'KH Thân thiết',
    daChamSoc: false,
  },
  {
    id: 'kh-1100174',
    maKh: 'KH1100174',
    tenKh: 'CẢNH TIÊN',
    sdt: '0365128904',
    ngaySinh: '31/12/1997',
    diaChi: 'Thành phố Nha Trang, Khánh Hòa',
    dsTichLuy: 0,
    cap: '',
    daChamSoc: false,
  },
];

export function loadCachedBirthdayCustomers(): BirthdayCustomer[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function loadBirthdayCustomers(): BirthdayCustomer[] {
  const cached = loadCachedBirthdayCustomers();
  return cached.length > 0 ? cached : INITIAL_BIRTHDAY_CUSTOMERS;
}

export function saveBirthdayCustomers(customers: BirthdayCustomer[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(customers));
  } catch {
    // ignore quota errors
  }
}
