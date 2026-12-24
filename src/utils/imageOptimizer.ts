/**
 * Client-side image compression and deterministic content fingerprinting
 * for fast, sharp textbook/document analysis with zero wasted uploads.
 */

export interface OptimizedFileResult {
  name: string;
  size: number;
  originalSize: number;
  mimeType: string;
  dataBase64: string;
  previewUrl?: string;
  compressed: boolean;
  width?: number;
  height?: number;
  fileHash: string;
}

const MAX_IMAGE_DIMENSION = 1600;
const SKIP_COMPRESSION_BYTE_LIMIT = 250 * 1024; // 250 KB
const JPEG_QUALITY = 0.82;

export function formatFileSizeShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Fallback pure-JS deterministic hash (used only if SubtleCrypto is unavailable).
 */
function fallbackHashString(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}-${input.length.toString(16)}`;
}

export async function sha256HexFromText(text: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoded = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      return bytesToHex(new Uint8Array(digest));
    }
  } catch {
    // Fallback below
  }
  return fallbackHashString(text);
}

export async function sha256HexFromBase64(base64: string): Promise<string> {
  const clean = base64.replace(/^data:[^;]+;base64,/, '');
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const binaryLen = clean.length;
      // Hash full data for files up to ~12MB base64, or structured sample + length for huge files
      const source =
        binaryLen <= 12 * 1024 * 1024
          ? clean
          : `${binaryLen}:${clean.slice(0, 262144)}:${clean.slice(Math.floor(binaryLen / 2), Math.floor(binaryLen / 2) + 262144)}:${clean.slice(-262144)}`;
      const encoded = new TextEncoder().encode(source);
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      return bytesToHex(new Uint8Array(digest));
    }
  } catch {
    // Fallback below
  }
  return fallbackHashString(`${clean.length}:${clean.slice(0, 4096)}:${clean.slice(-4096)}`);
}

/**
 * Compute stable content fingerprint for caching & deduplication across Worksheet and Game modules.
 */
export async function computeMaterialContentHash(params: {
  sourceType: 'upload' | 'manual';
  manualText?: string;
  files?: Array<{ name: string; size: number; mimeType: string; fileHash?: string; dataBase64?: string }>;
  forcePdfOcr?: boolean;
}): Promise<string> {
  const versionTag = 'v2-fast';
  if (params.sourceType === 'manual') {
    const normalized = (params.manualText || '').replace(/\s+/g, ' ').trim();
    return sha256HexFromText(`${versionTag}:manual:${normalized}`);
  }

  const fileParts: string[] = [];
  const files = params.files || [];
  for (const f of files) {
    const fHash = f.fileHash || (f.dataBase64 ? await sha256HexFromBase64(f.dataBase64) : `${f.name}:${f.size}`);
    fileParts.push(`${f.mimeType}|${f.size}|${fHash}`);
  }
  fileParts.sort();
  return sha256HexFromText(`${versionTag}:upload:ocr=${params.forcePdfOcr ? '1' : '0'}:${fileParts.join('::')}`);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Không thể đọc tệp "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể giải mã hình ảnh để tối ưu.'));
    img.src = dataUrl;
  });
}

/**
 * Optimize textbook/document image client-side before sending to AI:
 * - Resizes oversized phone photos (> 1600px) down to max 1600px edge (keeps Vietnamese diacritics & diagrams sharp)
 * - Encodes large images to JPEG q=0.82 on white background to eliminate huge PNG/raw payloads
 * - Leaves already-small sharp images untouched
 */
export async function optimizeDocumentImage(
  file: File,
  normalizedMime: string
): Promise<OptimizedFileResult> {
  const originalDataUrl = await readFileAsDataUrl(file);
  const originalBase64 = originalDataUrl.split(',')[1] || '';

  try {
    const img = await loadImageElement(originalDataUrl);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    const maxEdge = Math.max(width, height);

    const needsResize = maxEdge > MAX_IMAGE_DIMENSION;
    const needsCompression = file.size > SKIP_COMPRESSION_BYTE_LIMIT;

    if (!needsResize && !needsCompression) {
      const fileHash = await sha256HexFromBase64(originalBase64);
      return {
        name: file.name,
        size: file.size,
        originalSize: file.size,
        mimeType: normalizedMime,
        dataBase64: originalBase64,
        previewUrl: originalDataUrl,
        compressed: false,
        width,
        height,
        fileHash,
      };
    }

    const scale = needsResize ? MAX_IMAGE_DIMENSION / maxEdge : 1;
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      const fileHash = await sha256HexFromBase64(originalBase64);
      return {
        name: file.name,
        size: file.size,
        originalSize: file.size,
        mimeType: normalizedMime,
        dataBase64: originalBase64,
        previewUrl: originalDataUrl,
        compressed: false,
        width,
        height,
        fileHash,
      };
    }

    // Crisp white background so transparent PNG textbook screenshots stay readable in JPEG
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // Choose JPEG quality slightly higher for PNG screenshots containing thin text/icons
    const quality = normalizedMime === 'image/png' ? 0.85 : JPEG_QUALITY;
    const optimizedDataUrl = canvas.toDataURL('image/jpeg', quality);
    const optimizedBase64 = optimizedDataUrl.split(',')[1] || '';
    const estimatedBytes = Math.round((optimizedBase64.length * 3) / 4);

    // Only keep compressed output if it is genuinely smaller than the original
    if (estimatedBytes < file.size * 0.92 && optimizedBase64.length > 0) {
      const fileHash = await sha256HexFromBase64(optimizedBase64);
      return {
        name: file.name,
        size: estimatedBytes,
        originalSize: file.size,
        mimeType: 'image/jpeg',
        dataBase64: optimizedBase64,
        previewUrl: optimizedDataUrl,
        compressed: true,
        width: targetW,
        height: targetH,
        fileHash,
      };
    }

    const fileHash = await sha256HexFromBase64(originalBase64);
    return {
      name: file.name,
      size: file.size,
      originalSize: file.size,
      mimeType: normalizedMime,
      dataBase64: originalBase64,
      previewUrl: originalDataUrl,
      compressed: false,
      width,
      height,
      fileHash,
    };
  } catch {
    // Graceful fallback: send original file unaltered
    const fileHash = await sha256HexFromBase64(originalBase64);
    return {
      name: file.name,
      size: file.size,
      originalSize: file.size,
      mimeType: normalizedMime,
      dataBase64: originalBase64,
      previewUrl: originalDataUrl,
      compressed: false,
      fileHash,
    };
  }
}

export async function readNonImageDocumentFile(
  file: File,
  normalizedMime: string
): Promise<OptimizedFileResult> {
  const dataUrl = await readFileAsDataUrl(file);
  const base64Data = dataUrl.split(',')[1] || '';
  const fileHash = await sha256HexFromBase64(base64Data);
  return {
    name: file.name,
    size: file.size,
    originalSize: file.size,
    mimeType: normalizedMime,
    dataBase64: base64Data,
    compressed: false,
    fileHash,
  };
}
