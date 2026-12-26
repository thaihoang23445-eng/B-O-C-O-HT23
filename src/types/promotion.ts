export type PromotionItemKind = 'image' | 'file';
export type PromotionSection =
  | 'promo'
  | 'after_sales'
  | 'regulations'
  | 'procedures'
  | 'store_rules';

export type GroupedPromotionSection = 'procedures' | 'store_rules';

export interface PromotionSheetPreview {
  sheetName: string;
  rows: string[][];
  totalRows: number;
  totalCols: number;
}

export interface PromotionItem {
  itemId: string;
  kind: PromotionItemKind;
  section: PromotionSection;
  groupId?: string;
  groupName?: string;
  title: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  chunkCount: number;
  dataUrl: string;
  tablePreview: PromotionSheetPreview[];
  textPreview: string;
  uploadedByName: string;
  uploadedByCode: string;
  createdAtIso: string;
}

export interface ProcedureGroupMeta {
  groupId: string;
  name: string;
}

export interface PromotionsMeta {
  itemIds: string[];
  procedureGroups: ProcedureGroupMeta[];
  storeRuleGroups: ProcedureGroupMeta[];
  revision: number;
}
