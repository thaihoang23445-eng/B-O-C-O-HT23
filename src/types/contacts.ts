export type ShippingHighlight = 'none' | 'yellow' | 'red';

export interface ShippingContactItem {
  id: string;
  phone: string;
  internalPhone?: string;
  code: string;
  contactPerson?: string;
  city: string;
  region: string;
  detail: string;
  highlight: ShippingHighlight;
}

export type DepartmentCategory = 'hr' | 'merchandise' | 'accounting' | 'it';
export type LegacyDepartmentContactGroup = 'department' | 'utility' | 'document';
export type DepartmentContactGroup = DepartmentCategory | LegacyDepartmentContactGroup;

export interface DepartmentContactItem {
  id: string;
  group: DepartmentContactGroup;
  department: string;
  contactName: string;
  contactInfo: string;
  address?: string;
}

export interface StoreContactsData {
  shippingContacts: ShippingContactItem[];
  departmentContacts: DepartmentContactItem[];
  revision: number;
}
