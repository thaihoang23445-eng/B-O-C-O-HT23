export type ShippingHighlight = 'none' | 'yellow' | 'red';

export interface ShippingContactItem {
  id: string;
  phone: string;
  code: string;
  city: string;
  region: string;
  detail: string;
  highlight: ShippingHighlight;
}

export type DepartmentContactGroup = 'department' | 'utility' | 'document';

export interface DepartmentContactItem {
  id: string;
  group: DepartmentContactGroup;
  department: string;
  contactName: string;
  contactInfo: string;
}

export interface StoreContactsData {
  shippingContacts: ShippingContactItem[];
  departmentContacts: DepartmentContactItem[];
  revision: number;
}
