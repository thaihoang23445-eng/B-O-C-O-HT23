import { PDFDocument } from 'pdf-lib';

export class DriveAuthError extends Error {
  constructor(message = 'Phiên kết nối Google Drive đã hết hạn hoặc chưa đủ quyền.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export interface DriveImageFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  subfolderName?: string;
}

export interface DriveExistingPdfInfo {
  id: string;
  name: string;
  webViewLink: string;
}

export interface DriveFolderPdfInspection {
  folderId: string;
  folderName: string;
  targetPdfName: string;
  images: DriveImageFile[];
  fromSubfolders: boolean;
  existingPdf: DriveExistingPdfInfo | null;
}

export interface DrivePdfUploadResult {
  fileId: string;
  fileName: string;
  webViewLink: string;
  imageCount: number;
  skippedCount: number;
  updatedExisting: boolean;
}

/**
 * Extracts a Google Drive folder ID from standard Drive folder URLs.
 */
export function extractGoogleDriveFolderId(url: string): string | null {
  const clean = (url || '').trim();
  if (!clean) return null;

  const folderMatch = clean.match(/\/folders\/([a-zA-Z0-9_-]{10,120})/);
  if (folderMatch?.[1]) return folderMatch[1];

  const queryMatch = clean.match(/[?&]id=([a-zA-Z0-9_-]{10,120})/);
  if (queryMatch?.[1] && /drive\.google\.com/i.test(clean) && !/\/file\/d\//i.test(clean)) {
    return queryMatch[1];
  }

  return null;
}

/**
 * Rows 1, 2, 6 in BC KPI automatically merge folder images into a PDF inside that Drive folder.
 */
export function isKpiPdfMergeRow(stt: string): boolean {
  const normalized = (stt || '').trim().replace(/\.$/, '');
  return normalized === '1' || normalized === '2' || normalized === '6';
}

/**
 * Robust clipboard copy supporting modern Clipboard API + fallback for iOS/iframes.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  const value = (text || '').trim();
  if (!value) return false;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fallback below (common on Safari after async work)
    }
  }

  if (typeof document !== 'undefined') {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = value;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.top = '-9999px';
      textarea.style.left = '-9999px';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      textarea.setSelectionRange(0, value.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }

  return false;
}

function sanitizePdfBaseName(raw: string): string {
  const cleaned = (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (m) => (m === 'đ' ? 'd' : 'D'))
    .replace(/[^a-zA-Z0-9._ -]+/g, ' ')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 64);
  return cleaned || 'KPI_Hinh_Anh';
}

async function driveJsonFetch<T>(url: string, accessToken: string): Promise<T> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 401 || res.status === 403) {
    let detail = '';
    try {
      const errJson = await res.json();
      detail = errJson?.error?.message || '';
    } catch {
      // ignore
    }
    if (res.status === 401 || /insufficient|scope|credentials|unauthorized/i.test(detail)) {
      throw new DriveAuthError(
        'Phiên kết nối Google Drive đã hết hạn hoặc chưa đủ quyền truy cập. Vui lòng đăng nhập Google lại.'
      );
    }
    throw new Error(
      detail
        ? `Tài khoản Google hiện tại không có quyền truy cập thư mục Drive này (${detail}).`
        : 'Tài khoản Google hiện tại không có quyền truy cập thư mục Drive này.'
    );
  }

  if (!res.ok) {
    let detail = '';
    try {
      const errJson = await res.json();
      detail = errJson?.error?.message || '';
    } catch {
      // ignore
    }
    throw new Error(detail || `Lỗi Google Drive (${res.status}).`);
  }

  return (await res.json()) as T;
}

async function listFolderFiles(
  folderId: string,
  extraQuery: string,
  fields: string,
  accessToken: string,
  maxItems = 300
): Promise<Array<Record<string, unknown>>> {
  const results: Array<Record<string, unknown>> = [];
  let pageToken = '';

  do {
    const q = `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false${
      extraQuery ? ` and (${extraQuery})` : ''
    }`;
    const params = new URLSearchParams({
      q,
      fields: `nextPageToken,files(${fields})`,
      orderBy: 'name',
      pageSize: '200',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const data = await driveJsonFetch<{
      nextPageToken?: string;
      files?: Array<Record<string, unknown>>;
    }>(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, accessToken);

    if (Array.isArray(data.files)) {
      results.push(...data.files);
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken && results.length < maxItems);

  return results.slice(0, maxItems);
}

/**
 * Inspects a Google Drive folder to discover images to merge and check if a merged PDF already exists.
 */
export async function inspectDriveFolderForPdf(
  folderId: string,
  accessToken: string,
  preferredLabel?: string
): Promise<DriveFolderPdfInspection> {
  let folderName = preferredLabel?.trim() || folderId;
  try {
    const meta = await driveJsonFetch<{ id?: string; name?: string }>(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        folderId
      )}?fields=id,name&supportsAllDrives=true`,
      accessToken
    );
    if (meta?.name) folderName = meta.name;
  } catch (err) {
    if (err instanceof DriveAuthError) throw err;
    // Continue with preferred label if folder metadata fetch fails for shared link
  }

  const targetPdfName = `Tong_hop_hinh_${sanitizePdfBaseName(folderName || preferredLabel || '')}.pdf`;

  const [directImageFiles, existingPdfFiles] = await Promise.all([
    listFolderFiles(
      folderId,
      "mimeType contains 'image/'",
      'id,name,mimeType,size',
      accessToken,
      300
    ),
    listFolderFiles(
      folderId,
      `mimeType = 'application/pdf' and name = '${targetPdfName.replace(/'/g, "\\'")}'`,
      'id,name,webViewLink',
      accessToken,
      5
    ),
  ]);

  let images: DriveImageFile[] = directImageFiles.map((f) => ({
    id: String(f.id || ''),
    name: String(f.name || 'image'),
    mimeType: String(f.mimeType || 'image/jpeg'),
    size: f.size ? String(f.size) : undefined,
  })).filter((f) => Boolean(f.id));

  let fromSubfolders = false;

  // If no direct images inside the folder, also check immediate subfolders (e.g. Livestream / date subfolders)
  if (images.length === 0) {
    const subfolders = await listFolderFiles(
      folderId,
      "mimeType = 'application/vnd.google-apps.folder'",
      'id,name',
      accessToken,
      40
    );
    const subImages: DriveImageFile[] = [];
    for (const sf of subfolders) {
      const sfId = String(sf.id || '');
      const sfName = String(sf.name || '');
      if (!sfId) continue;
      const files = await listFolderFiles(
        sfId,
        "mimeType contains 'image/'",
        'id,name,mimeType,size',
        accessToken,
        100
      );
      for (const f of files) {
        const id = String(f.id || '');
        if (!id) continue;
        subImages.push({
          id,
          name: String(f.name || 'image'),
          mimeType: String(f.mimeType || 'image/jpeg'),
          size: f.size ? String(f.size) : undefined,
          subfolderName: sfName,
        });
      }
      if (subImages.length >= 250) break;
    }
    if (subImages.length > 0) {
      images = subImages;
      fromSubfolders = true;
    }
  }

  const firstExisting = existingPdfFiles[0];
  const existingPdf: DriveExistingPdfInfo | null =
    firstExisting && firstExisting.id
      ? {
          id: String(firstExisting.id),
          name: String(firstExisting.name || targetPdfName),
          webViewLink:
            String(firstExisting.webViewLink || '') ||
            `https://drive.google.com/file/d/${String(firstExisting.id)}/view?usp=sharing`,
        }
      : null;

  return {
    folderId,
    folderName,
    targetPdfName,
    images,
    fromSubfolders,
    existingPdf,
  };
}

interface PreparedImageBytes {
  bytes: Uint8Array;
  format: 'jpeg' | 'png';
}

async function normalizeImageBlobForPdf(blob: Blob): Promise<PreparedImageBytes | null> {
  // Use createImageBitmap / HTMLImageElement + canvas to normalize EXIF rotation, WebP, PNG, HEIC-supported browsers, and huge phone photos
  try {
    if (typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
      const bitmap = await createImageBitmap(blob);
      try {
        const maxSide = 1600;
        const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height, 1));
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(bitmap, 0, 0, width, height);
          const jpegBlob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/jpeg', 0.85)
          );
          if (jpegBlob) {
            const buf = await jpegBlob.arrayBuffer();
            return { bytes: new Uint8Array(buf), format: 'jpeg' };
          }
        }
      } finally {
        bitmap.close();
      }
    }
  } catch {
    // Fall back to HTMLImageElement or raw bytes below
  }

  try {
    if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
      const objectUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Image load failed'));
          el.src = objectUrl;
        });
        const maxSide = 1600;
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight, 1));
        const width = Math.max(1, Math.round(img.naturalWidth * scale));
        const height = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          const jpegBlob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, 'image/jpeg', 0.85)
          );
          if (jpegBlob) {
            const buf = await jpegBlob.arrayBuffer();
            return { bytes: new Uint8Array(buf), format: 'jpeg' };
          }
        }
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    }
  } catch {
    // Fall back to raw bytes for standard JPEG/PNG
  }

  const mime = (blob.type || '').toLowerCase();
  const rawBytes = new Uint8Array(await blob.arrayBuffer());
  if (mime.includes('png')) return { bytes: rawBytes, format: 'png' };
  if (mime.includes('jpeg') || mime.includes('jpg')) return { bytes: rawBytes, format: 'jpeg' };
  return null;
}

async function downloadDriveFileBlob(fileId: string, accessToken: string): Promise<Blob> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      fileId
    )}?alt=media&supportsAllDrives=true`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  if (res.status === 401 || res.status === 403) {
    throw new DriveAuthError('Phiên Google Drive đã hết hạn khi tải hình ảnh. Vui lòng đăng nhập lại.');
  }
  if (!res.ok) {
    throw new Error(`Không tải được ảnh (${res.status}).`);
  }
  return await res.blob();
}

function buildMultipartBody(
  metadata: Record<string, unknown>,
  pdfBytes: Uint8Array
): { body: Blob; contentType: string } {
  const boundary = `ht23_pdf_boundary_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const metaPart =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    'Content-Type: application/pdf\r\n\r\n';
  const closingPart = `\r\n--${boundary}--`;

  const body = new Blob([metaPart, pdfBytes.slice().buffer, closingPart], {
    type: `multipart/related; boundary=${boundary}`,
  });

  return {
    body,
    contentType: `multipart/related; boundary=${boundary}`,
  };
}

/**
 * Downloads all images in a Google Drive folder, merges them into a single PDF,
 * and saves the PDF directly inside that exact Google Drive folder.
 */
export async function buildAndUploadImagesPdfToDrive(params: {
  folderId: string;
  targetPdfName: string;
  images: DriveImageFile[];
  existingPdfId?: string | null;
  accessToken: string;
  onProgress?: (statusText: string) => void;
}): Promise<DrivePdfUploadResult> {
  const { folderId, targetPdfName, images, existingPdfId, accessToken, onProgress } = params;
  if (!images.length) {
    throw new Error('Thư mục Google Drive này chưa có hình ảnh nào để gộp PDF.');
  }

  const total = images.length;
  const prepared: Array<PreparedImageBytes | null> = new Array(total).fill(null);
  let completed = 0;
  let skippedCount = 0;

  onProgress?.(`Đang tải hình ảnh từ Google Drive (0/${total})...`);

  // Download & normalize up to 4 images concurrently while preserving original order
  let cursor = 0;
  const workerCount = Math.min(4, total);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = cursor;
        cursor += 1;
        if (idx >= total) break;
        try {
          const blob = await downloadDriveFileBlob(images[idx].id, accessToken);
          prepared[idx] = await normalizeImageBlobForPdf(blob);
          if (!prepared[idx]) skippedCount += 1;
        } catch (err) {
          if (err instanceof DriveAuthError) throw err;
          skippedCount += 1;
        }
        completed += 1;
        onProgress?.(`Đang tải & xử lý hình ảnh (${completed}/${total})...`);
      }
    })
  );

  const validImages = prepared.filter((item): item is PreparedImageBytes => item !== null);
  if (validImages.length === 0) {
    throw new Error('Không đọc được định dạng hình ảnh nào trong thư mục Drive này để gộp PDF.');
  }

  onProgress?.(`Đang gộp ${validImages.length} hình ảnh thành 1 file PDF...`);

  const pdfDoc = await PDFDocument.create();
  const PORTRAIT_PAGE_WIDTH = 595.28;
  const LANDSCAPE_PAGE_WIDTH = 841.89;

  for (const item of validImages) {
    try {
      const embedded =
        item.format === 'png'
          ? await pdfDoc.embedPng(item.bytes)
          : await pdfDoc.embedJpg(item.bytes);

      const safeImgW = Math.max(embedded.width, 1);
      const safeImgH = Math.max(embedded.height, 1);
      const isLandscape = safeImgW > safeImgH;
      const pageWidth = isLandscape ? LANDSCAPE_PAGE_WIDTH : PORTRAIT_PAGE_WIDTH;
      const pageHeight = (safeImgH / safeImgW) * pageWidth;
      const page = pdfDoc.addPage([pageWidth, pageHeight]);

      page.drawImage(embedded, {
        x: 0,
        y: 0,
        width: pageWidth,
        height: pageHeight,
      });
    } catch {
      skippedCount += 1;
    }
  }

  if (pdfDoc.getPageCount() === 0) {
    throw new Error('Không thể tạo trang PDF từ các hình ảnh trong thư mục này.');
  }

  const pdfBytes = await pdfDoc.save();

  onProgress?.(
    existingPdfId
      ? `Đang cập nhật "${targetPdfName}" trên Google Drive...`
      : `Đang lưu "${targetPdfName}" vào thư mục Google Drive...`
  );

  const uploadEndpoint = existingPdfId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        existingPdfId
      )}?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink';

  const metadata: Record<string, unknown> = existingPdfId
    ? { name: targetPdfName, mimeType: 'application/pdf' }
    : { name: targetPdfName, mimeType: 'application/pdf', parents: [folderId] };

  const { body, contentType } = buildMultipartBody(metadata, pdfBytes);

  const uploadRes = await fetch(uploadEndpoint, {
    method: existingPdfId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': contentType,
    },
    body,
  });

  if (uploadRes.status === 401 || uploadRes.status === 403) {
    let detail = '';
    try {
      const errJson = await uploadRes.json();
      detail = errJson?.error?.message || '';
    } catch {
      // ignore
    }
    if (uploadRes.status === 401 || /insufficient|scope|credentials|unauthorized/i.test(detail)) {
      throw new DriveAuthError('Phiên Google Drive đã hết hạn. Vui lòng đăng nhập Google lại.');
    }
    throw new Error(
      detail
        ? `Không có quyền lưu file PDF vào thư mục Drive này (${detail}). Hãy kiểm tra tài khoản Google của bạn có quyền Chỉnh sửa (Editor) thư mục này.`
        : 'Không có quyền lưu file PDF vào thư mục Drive này. Tài khoản Google cần có quyền Chỉnh sửa (Editor) thư mục.'
    );
  }

  if (!uploadRes.ok) {
    let detail = '';
    try {
      const errJson = await uploadRes.json();
      detail = errJson?.error?.message || '';
    } catch {
      // ignore
    }
    throw new Error(detail || `Lưu file PDF lên Google Drive thất bại (${uploadRes.status}).`);
  }

  const uploaded = (await uploadRes.json()) as {
    id?: string;
    name?: string;
    webViewLink?: string;
  };
  const fileId = String(uploaded.id || existingPdfId || '');
  const webViewLink =
    String(uploaded.webViewLink || '') ||
    `https://drive.google.com/file/d/${fileId}/view?usp=sharing`;

  return {
    fileId,
    fileName: String(uploaded.name || targetPdfName),
    webViewLink,
    imageCount: pdfDoc.getPageCount(),
    skippedCount,
    updatedExisting: Boolean(existingPdfId),
  };
}
