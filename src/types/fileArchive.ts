export type ArchiveFileCategory = 'excel' | 'pdf' | 'word' | 'powerpoint';

export interface ArchiveFolderMeta {
  folderId: string;
  name: string;
  createdAtIso: string;
}

export interface ArchiveSheetPreview {
  sheetName: string;
  rows: string[][];
  totalRows: number;
  totalCols: number;
}

export interface ArchiveFileItem {
  itemId: string;
  folderId: string;
  fileCategory: ArchiveFileCategory;
  title: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  chunkCount: number;
  dataUrl: string;
  tablePreview: ArchiveSheetPreview[];
  note: string;
  uploadedByName: string;
  uploadedByCode: string;
  createdAtIso: string;
}

export interface FileArchiveMeta {
  folders: ArchiveFolderMeta[];
  itemIds: string[];
  revision: number;
}
