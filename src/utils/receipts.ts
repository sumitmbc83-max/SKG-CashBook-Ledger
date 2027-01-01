export interface PreparedReceipt {
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
  sizeBytes: number;
  dataUrl: string;
}

const MAX_PDF_BYTES = 600 * 1024; // 600 KB raw PDF cap so base64 stays safely under 1MB Firestore limit
const MAX_IMAGE_TARGET_BYTES = 180 * 1024; // Compress receipt photos to <= 180 KB JPEG
const MAX_IMAGE_DIMENSION = 1200;

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  return Math.floor((base64.length * 3) / 4);
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._\- ]/g, '_').slice(0, 110) || 'receipt';
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not process this image file.'));
    img.src = dataUrl;
  });
}

export async function prepareReceiptFile(file: File): Promise<PreparedReceipt> {
  const safeName = sanitizeFileName(file.name);

  if (file.type === 'application/pdf') {
    if (file.size > MAX_PDF_BYTES) {
      throw new Error(
        `PDF is too large (${Math.round(file.size / 1024)} KB). Please upload a PDF under 600 KB or upload a photo of the bill.`
      );
    }
    const dataUrl = await readFileAsDataUrl(file);
    return {
      fileName: safeName,
      mimeType: 'application/pdf',
      sizeBytes: file.size,
      dataUrl,
    };
  }

  if (!file.type.startsWith('image/')) {
    throw new Error('Only image files (JPG, PNG, WebP) or PDF receipts under 600 KB are supported.');
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadImage(rawDataUrl);

  let width = img.naturalWidth || img.width;
  let height = img.naturalHeight || img.height;
  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
    const ratio = Math.min(MAX_IMAGE_DIMENSION / width, MAX_IMAGE_DIMENSION / height);
    width = Math.max(1, Math.round(width * ratio));
    height = Math.max(1, Math.round(height * ratio));
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable for compressing the receipt.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  let quality = 0.72;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  let bytes = estimateDataUrlBytes(dataUrl);

  while (bytes > MAX_IMAGE_TARGET_BYTES && quality > 0.35) {
    quality -= 0.1;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
    bytes = estimateDataUrlBytes(dataUrl);
  }

  if (bytes > 700 * 1024) {
    // Scale down once more for huge high-resolution phone photos
    const scale = 0.65;
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    dataUrl = canvas.toDataURL('image/jpeg', 0.55);
    bytes = estimateDataUrlBytes(dataUrl);
  }

  if (bytes > 740 * 1024) {
    throw new Error('Image is still too large after compression. Please capture a smaller photo.');
  }

  const jpgName = safeName.replace(/\.[^.]+$/, '') + '.jpg';
  return {
    fileName: jpgName,
    mimeType: 'image/jpeg',
    sizeBytes: bytes,
    dataUrl,
  };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
