import type { DepartmentContactItem, ShippingContactItem } from '../types/contacts';

export const DEFAULT_SHIPPING_CONTACTS: ShippingContactItem[] = [
  {
    id: 'ship_gui_tau',
    phone: '',
    code: 'GỬI TÀU',
    city: '',
    region: '',
    detail: 'CHỊ THÙY LINH 0912453317   23/100 ĐỘI CẤN - ĐỘI CẤN - BA ĐÌNH - HN',
    highlight: 'yellow',
  },
  {
    id: 'ship_ct_mua_lai',
    phone: '',
    code: 'CHỨNG TỪ MUA LẠI',
    city: '',
    region: '',
    detail: 'CHỊ HUYỀN  0384270945  23/100 ĐỘI CẤN - ĐỘI CẤN - BA ĐÌNH - HN',
    highlight: 'red',
  },
  {
    id: 'ship_rac_tho',
    phone: '',
    code: 'RÁC THỢ',
    city: 'XƯỞNG',
    region: '',
    detail:
      'THU THỦY - 0363602148 - CTY Sơn Dương Vàng. KCN Hà Nội - Đài Tư. Số 386 Nguyễn Văn Linh, P.Phúc Lợi, Hà Nội',
    highlight: 'none',
  },
  {
    id: 'ship_tmdt',
    phone: '',
    code: 'TMĐT',
    city: '',
    region: '',
    detail: 'HIẾU ĐINH - 0986829201 23/100 ĐỘI CẤN - ĐỘI CẤN - BA ĐÌNH - HN',
    highlight: 'none',
  },
  {
    id: 'ship_cung_ung',
    phone: '',
    code: 'CUNG ỨNG',
    city: 'XƯỞNG',
    region: '',
    detail:
      'CHỊ THÙY LINH 0912453317  KCN HÀ NỘI, ĐÀI TƯ, 386 NGUYỄN VĂN LINH, P PHÚC LỢI, TP HÀ NỘI',
    highlight: 'none',
  },
  // MIỀN NAM
  {
    id: 'ship_ht24',
    phone: '0287 300 0896',
    code: 'HT24',
    city: 'SÀI GÒN',
    region: 'MIỀN NAM',
    detail: 'HUY THANH HT24 - 02873000896 - SỐ 3 HẬU GIANG-P2-Q6- HCM',
    highlight: 'none',
  },
  {
    id: 'ship_ht10',
    phone: '0287 300 0239',
    code: 'HT10',
    city: 'SÀI GÒN',
    region: 'MIỀN NAM',
    detail: 'HUY THANH HT10 - 02873000239 - SỐ 484 CMT8- P11-Q3-HCM',
    highlight: 'none',
  },
  {
    id: 'ship_ht22',
    phone: '0287 300 0291',
    code: 'HT22',
    city: 'SÀI GÒN',
    region: 'MIỀN NAM',
    detail: 'HUY THANH HT22 - 02873000291 - 137 BẠCH ĐẰNG-P 15 - Quận Bình Thạnh-HCM',
    highlight: 'none',
  },
  {
    id: 'ship_ht20',
    phone: '0287 300 2196',
    code: 'HT20',
    city: 'SÀI GÒN',
    region: 'MIỀN NAM',
    detail: 'HUY THANH HT20 - 02873002196  221A HOÀNG VĂN THỤ- P8- QUẬN PHÚ NHUẬN-HCM',
    highlight: 'none',
  },
  {
    id: 'ship_ht30',
    phone: '0282 201 2299',
    code: 'HT30',
    city: 'SÀI GÒN',
    region: 'MIỀN NAM',
    detail: 'HUY THANH HT30 - 02822012299  10 - 12 NGUYỄN TRÃI, P.BẾN THÀNH, Q.1, HCM',
    highlight: 'none',
  },
  {
    id: 'ship_ht27',
    phone: '0282 201 1234',
    code: 'HT27',
    city: 'SÀI GÒN',
    region: 'MIỀN NAM',
    detail: 'HUY THANH HT27 - 02822011234 - 1031 Phan Văn Trị - P10 - Gò Vấp - HCM',
    highlight: 'none',
  },
  {
    id: 'ship_ht31',
    phone: '0282 268 8988',
    code: 'HT31',
    city: 'SÀI GÒN',
    region: 'MIỀN NAM',
    detail: 'HUY THANH HT31 - 02822688988 - 172 VÕ VĂN NGÂN , P BÌNH THỌ , TP THỦ ĐỨC , HCM',
    highlight: 'none',
  },
  {
    id: 'ship_ht36',
    phone: '02862788866',
    code: 'HT36',
    city: 'SÀI GÒN',
    region: 'MIỀN NAM',
    detail: 'HUY THANH HT36 - 02862788866 - 603 NGUYỄN THỊ THẬP, PHƯƠNG TÂN PHONG, QUẬN 7, TPHCM',
    highlight: 'none',
  },
  {
    id: 'ship_ht32',
    phone: '0292 223 9666',
    code: 'HT32',
    city: 'CẦN THƠ',
    region: 'MIỀN NAM',
    detail: 'HUY THANH HT32 - 02922239666 - 209 ĐƯỜNG 30/4, P XUÂN KHÁNH, QUẬN NINH KIỀU, TP CẦN THƠ',
    highlight: 'none',
  },
  // MIỀN TRUNG
  {
    id: 'ship_ht3',
    phone: '',
    code: 'HT3',
    city: 'ĐÀ NẴNG',
    region: 'MIỀN TRUNG',
    detail: 'HUY THANH HT3 - 02363747068 - 276 NGUYỄN VĂN LINH - THẠC GIÁN - THANH KHÊ - ĐN',
    highlight: 'none',
  },
  {
    id: 'ship_ht47',
    phone: '',
    code: 'HT47',
    city: 'ĐÀ NẴNG',
    region: 'MIỀN TRUNG',
    detail: 'HUY THANH HT47 02363565668 - 689 Tôn Đức Thắng, Liên Chiểu, Đà Nẵng',
    highlight: 'none',
  },
  {
    id: 'ship_ht26',
    phone: '',
    code: 'HT26',
    city: 'ĐÀ NẴNG',
    region: 'MIỀN TRUNG',
    detail: 'HUY THANH HT26 - 02363868885 - 136 -138 TRẦN PHÚ-ĐÀ NẴNG',
    highlight: 'none',
  },
  {
    id: 'ship_ht34',
    phone: '',
    code: 'HT34',
    city: 'QUẢNG NGÃI',
    region: 'MIỀN TRUNG',
    detail: 'HUY THANH HT34 - 02553811479 26 Phan Chu Trinh - Nguyễn Nghiêm - TP Quảng Ngãi',
    highlight: 'none',
  },
  {
    id: 'ship_ht39',
    phone: '',
    code: 'HT39',
    city: 'BMT',
    region: 'MIỀN TRUNG',
    detail: 'HUY THANH HT39- 02623792789  39-41 QUANG TRUNG- TP BUÔN MA THUỘT- ĐAKLAK',
    highlight: 'none',
  },
  // MIỀN BẮC
  {
    id: 'ship_ht35',
    phone: '',
    code: 'HT35',
    city: 'HẢI PHÒNG',
    region: 'MIỀN BẮC',
    detail:
      'HUY THANH HT35 - 02253222283 SỐ 28 Lạch Tray, Phường Lạch Tray, Quận Ngô Quyền, TP. Hải Phòng',
    highlight: 'none',
  },
  {
    id: 'ship_ht1',
    phone: '',
    code: 'HT1',
    city: 'HN',
    region: 'MIỀN BẮC',
    detail:
      'HUY THANH HT1 - 02438232351 - Số 10 Đội Cấn, Phường Đội Cấn, Quận Ba Đình, TP. Hà Nội',
    highlight: 'none',
  },
  {
    id: 'ship_ht4',
    phone: '',
    code: 'HT4',
    city: 'HN',
    region: 'MIỀN BẮC',
    detail:
      'HUY THANH HT4 - 02436833888 - Số 324 Cầu Giấy, Phường Dịch Vọng, Quận Cầu Giấy, TP. Hà Nội',
    highlight: 'none',
  },
  {
    id: 'ship_ht6',
    phone: '',
    code: 'HT6',
    city: 'HN',
    region: 'MIỀN BẮC',
    detail:
      'HUY THANH HT6 - 02438718666 Số 287 – 289 Nguyễn Văn Cừ, Phường Ngọc Lâm, Quận Long Biên, TP. Hà Nội',
    highlight: 'none',
  },
  {
    id: 'ship_ht8',
    phone: '',
    code: 'HT8',
    city: 'HN',
    region: 'MIỀN BẮC',
    detail:
      'HUY THANH HT8 - 02438336999 - Số 407 Bạch Mai, Phường Bạch Mai, Quận Hai Bà Trưng, TP. Hà Nội',
    highlight: 'none',
  },
  {
    id: 'ship_ht9',
    phone: '',
    code: 'HT9',
    city: 'HN',
    region: 'MIỀN BẮC',
    detail:
      'HUY THANH HT9 - 02438221999 - 320A Nguyễn Trãi, Phường Thanh Xuân Trung, Quận Nam Từ Liêm, TP. Hà Nội',
    highlight: 'none',
  },
  {
    id: 'ship_ht12',
    phone: '',
    code: 'HT12',
    city: 'HN',
    region: 'MIỀN BẮC',
    detail:
      'HUY THANH HT12 - 02439741999 -Số 209 Xã Đàn, Phường Nam Đồng, Quận Đống Đa, TP. Hà Nội',
    highlight: 'none',
  },
  {
    id: 'ship_ht33',
    phone: '',
    code: 'HT33',
    city: 'HN',
    region: 'MIỀN BẮC',
    detail:
      'HUY THANH HT33- 02432015622- 17B-BT2 Bắc Linh Đàm, Hoàng Liệt, Hoàng Mai, Hà Nội',
    highlight: 'none',
  },
  {
    id: 'ship_ht28',
    phone: '',
    code: 'HT28',
    city: 'HN',
    region: 'MIỀN BẮC',
    detail:
      'HUY THANH HT28 - 02432383868 - 73-75 Trần Duy Hưng, Trung Hòa, Cầu Giấy, Hà Nội',
    highlight: 'none',
  },
];

export const DEFAULT_DEPARTMENT_CONTACTS: DepartmentContactItem[] = [
  // Nhân sự
  {
    id: 'dept_ns_hoang',
    group: 'hr',
    department: 'NHÂN SỰ',
    contactName: 'THÔNG TIN NHẬN HỒ SƠ: Người nhận: Mr. Hoàng - 0867 111 709',
    contactInfo: '0867 111 709',
  },
  {
    id: 'dept_ns_huyen',
    group: 'hr',
    department: 'NHÂN SỰ',
    contactName: 'HUYỀN',
    contactInfo: '0964305509',
  },
  {
    id: 'dept_ns_ngoc_anh',
    group: 'hr',
    department: 'NHÂN SỰ',
    contactName: 'NGỌC ANH',
    contactInfo: '0903434132',
  },
  // Hàng hóa
  {
    id: 'dept_xuong_thu',
    group: 'merchandise',
    department: 'XƯỞNG',
    contactName: 'NGUYỄN HÀ THU',
    contactInfo: '',
  },
  {
    id: 'dept_xuong_dat',
    group: 'merchandise',
    department: 'XƯỞNG',
    contactName: 'HOÀNG TUẤN ĐẠT',
    contactInfo: '',
  },
  {
    id: 'util_nuoc_uong',
    group: 'merchandise',
    department: 'NƯỚC UỐNG',
    contactName: '',
    contactInfo: '0915801585',
  },
  {
    id: 'util_co_cf',
    group: 'merchandise',
    department: 'CÔ CF',
    contactName: '',
    contactInfo: '0355 163 785',
  },
  // Kế toán
  {
    id: 'dept_kt_ct',
    group: 'accounting',
    department: 'KẾ TOÁN - CHỨNG TỪ',
    contactName: 'FB- MINH CHI',
    contactInfo: '0818290081',
  },
  {
    id: 'dept_kt_thue',
    group: 'accounting',
    department: 'KẾ TOÁN THUẾ',
    contactName: 'ZALO BẰNG TRANG',
    contactInfo: '',
  },
  {
    id: 'doc_ct_phieu_chi_1',
    group: 'accounting',
    department: 'CT PHIẾU CHI',
    contactName: 'C. MINH CHI- Kế Toán',
    contactInfo: '0818290081',
  },
  {
    id: 'doc_ct_phieu_chi_2',
    group: 'accounting',
    department: 'CT PHIẾU CHI',
    contactName: 'EMAIL: chile@htj.vn',
    contactInfo: '',
  },
  {
    id: 'doc_ct_mua_lai',
    group: 'accounting',
    department: 'CT MUA LẠI + hàng mua lại',
    contactName: 'C. Hương Lan - ML',
    contactInfo: '',
  },
  {
    id: 'doc_ct_bao_ve',
    group: 'accounting',
    department: 'CT BẢO VỆ',
    contactName: 'C. Hằng - Kế Toán',
    contactInfo: '0969997859',
  },
  {
    id: 'doc_bang_ke',
    group: 'accounting',
    department: 'BẢNG KÊ, CÀ THẺ',
    contactName: 'CHỊ LINH TRANG',
    contactInfo: '0918303951',
  },
  // IT
  {
    id: 'dept_bi',
    group: 'it',
    department: 'BI',
    contactName: 'FB ANH NGUYỄN - MÀU XANH',
    contactInfo: 'SỬA PM, TẠO MÃ NV',
  },
];

export function resolveDepartmentCategory(item: Pick<DepartmentContactItem, 'group' | 'department'>): 'hr' | 'merchandise' | 'accounting' | 'it' {
  if (
    item.group === 'hr' ||
    item.group === 'merchandise' ||
    item.group === 'accounting' ||
    item.group === 'it'
  ) {
    return item.group;
  }
  const dept = item.department.trim().toUpperCase();
  if (dept.includes('NHÂN SỰ') || dept === 'NS') return 'hr';
  if (dept === 'BI' || dept === 'IT' || dept.includes('PHẦN MỀM') || dept.includes('MÁY TÍNH')) return 'it';
  if (
    dept.includes('KẾ TOÁN') ||
    dept.includes('PHIẾU CHI') ||
    dept.includes('BẢO VỆ') ||
    dept.includes('BẢNG KÊ') ||
    dept.includes('CÀ THẺ') ||
    dept.includes('CHỨNG TỪ') ||
    dept.includes('MUA LẠI')
  ) {
    return 'accounting';
  }
  return 'merchandise';
}

export function extractFirstPhoneNumber(text?: string | null): string {
  const raw = String(text || '');
  const match = raw.match(/(?:\+84|0)(?:[\s.\-]?\d){8,10}/);
  if (!match) return '';
  const digits = match[0].replace(/\D/g, '');
  return digits.length >= 9 && digits.length <= 12 ? digits : '';
}

export function extractFirstEmail(text?: string | null): string {
  const raw = String(text || '');
  const match = raw.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/);
  return match ? match[0] : '';
}
