export type PromotionItemKind = 'image' | 'file';

export interface PromotionSheetPreview {
  sheetName: string;
  rows: string[][];
  totalRows: number;
  totalCols: number;
}

export interface PromotionItem {
  itemId: string;
  kind: PromotionItemKind;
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

export interface PromotionsMeta {
  itemIds: string[];
  revision: number;
}
