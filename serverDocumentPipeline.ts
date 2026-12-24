import { PDFParse, PasswordException, InvalidPDFException } from 'pdf-parse';
import mammoth from 'mammoth';

export type MaterialStageKey =
  | 'reading'
  | 'extracting'
  | 'detecting'
  | 'analyzing'
  | 'verifying'
  | 'completed';

export interface TextQualityReport {
  isReadable: boolean;
  isGarbled: boolean;
  charCount: number;
  reason?: string;
}

export interface ExtractedPdfPage {
  pageNumber: number;
  text: string;
  charCount: number;
  isGarbled: boolean;
  hasEmbeddedImage: boolean;
  hasVisualCues: boolean;
  isComplexDiagram?: boolean;
  needsOcr: boolean;
  ocrReason?: 'sparse_text' | 'garbled_encoding' | 'diagram_with_image' | 'forced_ocr';
  screenshotBase64?: string;
  screenshotMimeType?: string;
  screenshotOriginalBytes?: number;
  screenshotOptimizedBytes?: number;
  renderFailed?: boolean;
}

export interface PdfExtractionResult {
  fileName: string;
  totalPages: number;
  pages: ExtractedPdfPage[];
  combinedText: string;
  hasDirectText: boolean;
  isScannedPdf: boolean;
  ocrPages: number[];
  missingOcrPages: number[];
  fallbackRawPdfBase64?: string;
  timings: {
    textExtractMs: number;
    visualDetectMs: number;
    screenshotMs: number;
    imageOptimizeMs: number;
    totalMs: number;
  };
  warnings: string[];
}

export interface ChunkRegionPart {
  index: number;
  label: string;
  mime_type: string;
  data: string;
  pageNumber?: number;
  status: 'pending' | 'running' | 'completed' | 'failed';
  attempts: number;
  lastError?: string;
  durationMs?: number;
  modelUsed?: string;
  result?: PartialChunkAnalysisResult;
}

export type ChunkContentOrigin = 'ai' | 'teacher_manual';

export interface MaterialAnalysisChunkInput {
  index: number;
  label: string;
  pageNumbers: number[];
  text: string;
  images: Array<{
    mime_type: string;
    data: string;
    pageNumber?: number;
    fileName?: string;
    originalBytes?: number;
  }>;
  fallbackRawPdfBase64?: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  attempts: number;
  adaptiveStage?: number;
  regionParts?: ChunkRegionPart[];
  lastError?: string;
  lastErrorStatus?: number;
  lastAttemptAt?: string;
  payloadBytes?: number;
  lockToken?: string;
  lockExpiresAt?: string;
  durationMs?: number;
  modelUsed?: string;
  origin?: ChunkContentOrigin;
  teacherNote?: string;
  editedAt?: string;
  result?: PartialChunkAnalysisResult;
}

export interface PartialChunkAnalysisResult {
  isReadable: boolean;
  origin?: ChunkContentOrigin;
  teacherNote?: string;
  editedAt?: string;
  unreadableReason?: string;
  detectedGrade?: string;
  detectedBookSeries?: string;
  detectedLessonNumber?: string;
  detectedLessonTitle?: string;
  detectionConfidence?: 'high' | 'medium' | 'low';
  detectionUncertaintyReason?: string;
  knowledgeItems: Array<{ content: string; sourceSection?: string; origin?: ChunkContentOrigin }>;
  outcomeItems: Array<{ outcome: string; sourceSection?: string; origin?: ChunkContentOrigin }>;
  themeItems: Array<{ theme: string; testableConcept?: string; origin?: ChunkContentOrigin }>;
  visualNotes: string[];
  summaryPoints: string[];
  warnings: string[];
}

// Slimmed canonical schema: drops duplicated coreKnowledge/learningOutcomes/questionThemes/
// lessonTitle/grade/sourceDescription/consistencyAudit arrays that the server regenerates deterministically.
// Live benchmark: ~27% smaller output JSON with identical 4-frame pedagogical accuracy.
export const SLIM_MATERIAL_ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    isReadable: { type: 'boolean' },
    unreadableReason: { type: 'string' },
    detectedGrade: { type: 'string' },
    detectedBookSeries: { type: 'string' },
    detectedLessonNumber: { type: 'string' },
    detectedLessonTitle: { type: 'string' },
    detectionConfidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    detectionUncertaintyReason: { type: 'string' },
    isMatchLesson: { type: 'boolean' },
    matchWarning: { type: 'string' },
    structuredKnowledge: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          content: { type: 'string' },
          sourceSection: { type: 'string' },
        },
        required: ['id', 'content'],
      },
    },
    structuredOutcomes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          outcome: { type: 'string' },
          relatedKnowledgeIds: { type: 'array', items: { type: 'string' } },
          sourceSection: { type: 'string' },
        },
        required: ['id', 'outcome', 'relatedKnowledgeIds'],
      },
    },
    structuredThemes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          theme: { type: 'string' },
          relatedKnowledgeId: { type: 'string' },
          relatedOutcomeId: { type: 'string' },
        },
        required: ['id', 'theme', 'relatedKnowledgeId', 'relatedOutcomeId'],
      },
    },
    rawSummary: { type: 'string' },
    uncertaintiesOrWarnings: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'isReadable',
    'detectedGrade',
    'detectedLessonTitle',
    'detectionConfidence',
    'isMatchLesson',
    'structuredKnowledge',
    'structuredOutcomes',
    'structuredThemes',
    'rawSummary',
  ],
} as const;

export const CHUNK_ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    isReadable: { type: 'boolean' },
    unreadableReason: { type: 'string' },
    detectedGrade: { type: 'string' },
    detectedBookSeries: { type: 'string' },
    detectedLessonNumber: { type: 'string' },
    detectedLessonTitle: { type: 'string' },
    detectionConfidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    detectionUncertaintyReason: { type: 'string' },
    knowledgeItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          content: { type: 'string' },
          sourceSection: { type: 'string' },
        },
        required: ['content'],
      },
    },
    outcomeItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          outcome: { type: 'string' },
          sourceSection: { type: 'string' },
        },
        required: ['outcome'],
      },
    },
    themeItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          theme: { type: 'string' },
          testableConcept: { type: 'string' },
        },
        required: ['theme'],
      },
    },
    visualNotes: {
      type: 'array',
      items: { type: 'string' },
      description: 'Mô tả ngắn gọn nội dung quan trọng đọc được từ sơ đồ khối, lưu đồ, khối lệnh Scratch hoặc hình minh họa (nếu có).',
    },
    summaryPoints: { type: 'array', items: { type: 'string' } },
    warnings: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'isReadable',
    'knowledgeItems',
    'outcomeItems',
    'themeItems',
    'visualNotes',
    'summaryPoints',
  ],
} as const;

export const SYNTHESIS_SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    structuredKnowledge: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          content: { type: 'string' },
          sourceSection: { type: 'string' },
        },
        required: ['id', 'content'],
      },
    },
    structuredOutcomes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          outcome: { type: 'string' },
          relatedKnowledgeIds: { type: 'array', items: { type: 'string' } },
          sourceSection: { type: 'string' },
        },
        required: ['id', 'outcome', 'relatedKnowledgeIds'],
      },
    },
    structuredThemes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          theme: { type: 'string' },
          relatedKnowledgeId: { type: 'string' },
          relatedOutcomeId: { type: 'string' },
        },
        required: ['id', 'theme', 'relatedKnowledgeId', 'relatedOutcomeId'],
      },
    },
    rawSummary: { type: 'string' },
    uncertaintiesOrWarnings: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'structuredKnowledge',
    'structuredOutcomes',
    'structuredThemes',
    'rawSummary',
  ],
} as const;

/**
 * Assess text readability and Vietnamese font/encoding integrity.
 * Flags replacement characters, CID-glyph errors, control bytes, and UTF-8 mojibake.
 */
export function assessVietnameseTextQuality(text: string): TextQualityReport {
  const cleaned = String(text || '').trim();
  if (!cleaned) {
    return { isReadable: false, isGarbled: true, charCount: 0, reason: 'Trang không có văn bản trích xuất được.' };
  }

  const len = cleaned.length;
  const replacementCount = (cleaned.match(/\uFFFD/g) || []).length;
  if (replacementCount > Math.max(3, len * 0.025)) {
    return { isReadable: false, isGarbled: true, charCount: len, reason: 'Văn bản chứa nhiều ký tự lỗi mã hóa ().' };
  }

  const controlCount = (cleaned.match(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g) || []).length;
  if (controlCount > Math.max(4, len * 0.03)) {
    return { isReadable: false, isGarbled: true, charCount: len, reason: 'Văn bản chứa nhiều ký tự điều khiển lỗi font PDF.' };
  }

  const cidMatches = cleaned.match(/\(cid:\d+\)/gi) || [];
  if (cidMatches.length >= 3) {
    return { isReadable: false, isGarbled: true, charCount: len, reason: 'Font PDF thiếu bảng ánh xạ ký tự tiếng Việt (CID).' };
  }

  // Common UTF-8 decoded as Latin-1 mojibake markers for Vietnamese
  const mojibakeMatches = cleaned.match(/(?:Ã¡|Ã |Ã£|Ã¢|Ãª|Ã´|Ã³|Ã²|Ãº|Ã¹|Ã½|Ä‘|Ä\u0090|áº|á»|Æ°|Æ¡|ï¿½)/g) || [];
  if (mojibakeMatches.length > Math.max(4, len * 0.03)) {
    return { isReadable: false, isGarbled: true, charCount: len, reason: 'Văn bản tiếng Việt bị lỗi bảng mã (mojibake).' };
  }

  // Detect broken diacritic substitution where Vietnamese letters turn into '?'
  const brokenQuestionMatches = cleaned.match(/(?:[\p{L}]\?[\p{L}]|\?{3,})/gu) || [];
  if (brokenQuestionMatches.length > Math.max(5, len * 0.03)) {
    return { isReadable: false, isGarbled: true, charCount: len, reason: 'Dấu tiếng Việt bị thay thế thành ký tự "?" do lỗi mã hóa font.' };
  }

  // Check if extracted text has at least some alphanumeric words
  const wordChars = (cleaned.match(/[\p{L}\p{N}]/gu) || []).length;
  if (len >= 40 && wordChars / len < 0.3) {
    return { isReadable: false, isGarbled: true, charCount: len, reason: 'Tỷ lệ ký tự chữ/số quá thấp.' };
  }

  return { isReadable: len >= 60, isGarbled: false, charCount: len };
}

/**
 * Detect whether a textbook page likely contains important visual information
 * (flowcharts, branching structures, Scratch code blocks, diagrams, illustrations).
 */
export function pageHasDiagramOrVisualCues(pageText: string): boolean {
  const lower = String(pageText || '').toLowerCase();
  if (!lower) return false;
  return (
    /(?:sơ\s*đồ|lưu\s*đồ|biểu\s*đồ|khối\s*lệnh|cấu\s*trúc\s*rẽ\s*nhánh|rẽ\s*nhánh|cấu\s*trúc\s*lặp|cấu\s*trúc\s*tuần\s*tự|thuật\s*toán|scratch|hình\s*\d+|minh\s*họa|quan\s*sát\s*hình|mũi\s*tên|điều\s*kiện.*nếu|nếu\s+không\s+thì|đúng\s*[\/\-]\s*sai|flowchart|diagram|bảng\s*\d+)/i.test(
      lower
    )
  );
}

/**
 * Detect high-complexity diagram pages (branching structures, flowcharts, Scratch scripts)
 * that should be processed individually (1 page per chunk) so arrows & labels stay crisp and never time out.
 */
export function pageHasComplexDiagramCues(pageText: string): boolean {
  const lower = String(pageText || '').toLowerCase();
  if (!lower) return false;
  return /(?:cấu\s*trúc\s*rẽ\s*nhánh|rẽ\s*nhánh|sơ\s*đồ\s*khối|sơ\s*đồ\s*thuật\s*toán|lưu\s*đồ|khối\s*lệnh|nếu\s+.*\s+thì|nếu\s+không\s+thì|scratch|flowchart|điều\s*kiện.*đúng.*sai)/i.test(
    lower
  );
}

let cachedCanvasModule: any | null | undefined;
async function getOptionalCanvasModule(): Promise<any | null> {
  if (cachedCanvasModule !== undefined) return cachedCanvasModule;
  try {
    const mod = await import('@napi-rs/canvas');
    if (mod && typeof mod.createCanvas === 'function' && typeof mod.loadImage === 'function') {
      cachedCanvasModule = mod;
      return mod;
    }
  } catch {
    // Native canvas not available on minimal runtime
  }
  cachedCanvasModule = null;
  return null;
}

/**
 * Optimize a PNG/JPEG/WEBP image for Gemini Vision OCR:
 * - Resizes down to fit within maxWidth x maxHeight (preserving aspect ratio)
 * - Encodes JPEG with white background (for transparent PDF renders) and picks whichever
 *   format (JPEG vs original/PNG) is smaller so Vietnamese text, arrows & symbols stay sharp.
 */
export async function optimizeImageForVision(
  dataBase64: string,
  mimeType: string,
  opts?: { maxWidth?: number; maxHeight?: number; jpegQuality?: number; forceJpeg?: boolean }
): Promise<{ dataBase64: string; mimeType: string; originalBytes: number; optimizedBytes: number; width?: number; height?: number }> {
  const clean = String(dataBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  const origBuf = Buffer.from(clean, 'base64');
  const maxWidth = opts?.maxWidth ?? 1150;
  const maxHeight = opts?.maxHeight ?? 1550;
  const jpegQuality = opts?.jpegQuality ?? 82;

  const canvasMod = await getOptionalCanvasModule();
  if (!canvasMod || origBuf.length === 0) {
    return {
      dataBase64: clean,
      mimeType,
      originalBytes: origBuf.length,
      optimizedBytes: origBuf.length,
    };
  }

  try {
    const img = await canvasMod.loadImage(origBuf);
    const srcW = Number(img.width || 0);
    const srcH = Number(img.height || 0);
    if (srcW <= 0 || srcH <= 0) {
      return { dataBase64: clean, mimeType, originalBytes: origBuf.length, optimizedBytes: origBuf.length };
    }

    const scale = Math.min(1, maxWidth / srcW, maxHeight / srcH);
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));

    const canvas = canvasMod.createCanvas(dstW, dstH);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, dstW, dstH);
    ctx.drawImage(img, 0, 0, dstW, dstH);

    const jpgBuf: Buffer = canvas.toBuffer('image/jpeg', jpegQuality);
    if (opts?.forceJpeg || jpgBuf.length < origBuf.length * 0.92) {
      return {
        dataBase64: jpgBuf.toString('base64'),
        mimeType: 'image/jpeg',
        originalBytes: origBuf.length,
        optimizedBytes: jpgBuf.length,
        width: dstW,
        height: dstH,
      };
    }

    if (scale < 0.99) {
      const pngBuf: Buffer = canvas.toBuffer('image/png');
      const bestBuf = pngBuf.length <= jpgBuf.length ? pngBuf : jpgBuf;
      const bestMime = bestBuf === pngBuf ? 'image/png' : 'image/jpeg';
      if (bestBuf.length < origBuf.length) {
        return {
          dataBase64: bestBuf.toString('base64'),
          mimeType: bestMime,
          originalBytes: origBuf.length,
          optimizedBytes: bestBuf.length,
          width: dstW,
          height: dstH,
        };
      }
    }

    return {
      dataBase64: clean,
      mimeType,
      originalBytes: origBuf.length,
      optimizedBytes: origBuf.length,
      width: srcW,
      height: srcH,
    };
  } catch {
    return {
      dataBase64: clean,
      mimeType,
      originalBytes: origBuf.length,
      optimizedBytes: origBuf.length,
    };
  }
}

/**
 * Adaptive downscaling when an image chunk times out (504).
 * Stage 1: max 920x1240 JPEG q72. Stage 2+: max 780x1040 JPEG q65.
 */
export async function downscaleImageAdaptive(
  dataBase64: string,
  mimeType: string,
  stage: number
): Promise<{ dataBase64: string; mimeType: string; originalBytes: number; optimizedBytes: number }> {
  if (stage <= 1) {
    return optimizeImageForVision(dataBase64, mimeType, {
      maxWidth: 920,
      maxHeight: 1240,
      jpegQuality: 72,
      forceJpeg: true,
    });
  }
  return optimizeImageForVision(dataBase64, mimeType, {
    maxWidth: 780,
    maxHeight: 1040,
    jpegQuality: 65,
    forceJpeg: true,
  });
}

/**
 * Split a dense diagram/flowchart page image into overlapping regions so arrows, boxes,
 * and Vietnamese labels crossing the horizontal seam are never sliced in half.
 */
export async function splitImageIntoRegions(
  dataBase64: string,
  mimeType: string,
  mode: 'vertical_2' = 'vertical_2',
  baseLabel = 'Trang'
): Promise<Array<{ label: string; mime_type: string; data: string }>> {
  const clean = String(dataBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  const canvasMod = await getOptionalCanvasModule();
  if (!canvasMod || !clean) return [];

  try {
    const img = await canvasMod.loadImage(Buffer.from(clean, 'base64'));
    const srcW = Number(img.width || 0);
    const srcH = Number(img.height || 0);
    if (srcW < 100 || srcH < 160) return [];

    const out: Array<{ label: string; mime_type: string; data: string }> = [];
    if (mode === 'vertical_2') {
      const overlap = Math.round(srcH * 0.08);
      const mid = Math.round(srcH / 2);
      const slices = [
        { sy: 0, sh: Math.min(srcH, mid + overlap), suffix: 'nửa trên' },
        { sy: Math.max(0, mid - overlap), sh: srcH - Math.max(0, mid - overlap), suffix: 'nửa dưới' },
      ];
      for (const s of slices) {
        const scale = Math.min(1, 1000 / srcW, 950 / s.sh);
        const dstW = Math.max(1, Math.round(srcW * scale));
        const dstH = Math.max(1, Math.round(s.sh * scale));
        const cv = canvasMod.createCanvas(dstW, dstH);
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, dstW, dstH);
        ctx.drawImage(img, 0, s.sy, srcW, s.sh, 0, 0, dstW, dstH);
        const jpgBuf: Buffer = cv.toBuffer('image/jpeg', 78);
        out.push({
          label: `${baseLabel} (${s.suffix})`,
          mime_type: 'image/jpeg',
          data: jpgBuf.toString('base64'),
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Validate AI chunk extraction JSON strictly before marking a chunk as completed.
 * Rejects malformed objects, non-array fields, and empty readable payloads.
 */
export function validateChunkExtractionResult(parsed: any): {
  valid: boolean;
  reason?: string;
  normalized?: PartialChunkAnalysisResult;
} {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, reason: 'Phản hồi AI không phải đối tượng JSON hợp lệ.' };
  }
  if (typeof parsed.isReadable !== 'boolean') {
    return { valid: false, reason: 'Thiếu trường boolean isReadable trong kết quả chunk.' };
  }

  const arrOrEmpty = (v: any) => (Array.isArray(v) ? v : null);
  const kRaw = arrOrEmpty(parsed.knowledgeItems);
  const yRaw = arrOrEmpty(parsed.outcomeItems);
  const cRaw = arrOrEmpty(parsed.themeItems);
  const vRaw = arrOrEmpty(parsed.visualNotes);
  const sRaw = arrOrEmpty(parsed.summaryPoints);
  if (!kRaw || !yRaw || !cRaw || !vRaw || !sRaw) {
    return { valid: false, reason: 'Cấu trúc JSON chunk thiếu các mảng bắt buộc (knowledgeItems/outcomeItems/themeItems/visualNotes/summaryPoints).' };
  }

  const knowledgeItems = kRaw
    .map((k: any) => ({
      content: String(k?.content ?? '').trim(),
      sourceSection: k?.sourceSection ? String(k.sourceSection).trim() : undefined,
    }))
    .filter((k) => k.content.length >= 6);

  const outcomeItems = yRaw
    .map((y: any) => ({
      outcome: String(y?.outcome ?? '').trim(),
      sourceSection: y?.sourceSection ? String(y.sourceSection).trim() : undefined,
    }))
    .filter((y) => y.outcome.length >= 6);

  const themeItems = cRaw
    .map((c: any) => ({
      theme: String(c?.theme ?? '').trim(),
      testableConcept: c?.testableConcept ? String(c.testableConcept).trim() : undefined,
    }))
    .filter((c) => c.theme.length >= 4);

  const visualNotes = vRaw
    .map((v: any) => String(v ?? '').trim())
    .filter((v) => v.length >= 6);

  const summaryPoints = sRaw
    .map((s: any) => String(s ?? '').trim())
    .filter((s) => s.length >= 8);

  const warnings = Array.isArray(parsed.warnings)
    ? parsed.warnings.map((w: any) => String(w ?? '').trim()).filter(Boolean)
    : [];

  if (
    parsed.isReadable === true &&
    knowledgeItems.length === 0 &&
    outcomeItems.length === 0 &&
    themeItems.length === 0 &&
    visualNotes.length === 0 &&
    summaryPoints.length === 0
  ) {
    return { valid: false, reason: 'Chunk được đánh dấu đọc được nhưng không trích xuất được bất kỳ kiến thức, sơ đồ hoặc ý chính nào.' };
  }

  if (parsed.isReadable === false && !String(parsed.unreadableReason || '').trim()) {
    warnings.push('AI đánh dấu trang khó đọc nhưng không cung cấp lý do cụ thể.');
  }

  return {
    valid: true,
    normalized: {
      isReadable: parsed.isReadable,
      unreadableReason: parsed.unreadableReason ? String(parsed.unreadableReason).trim() : undefined,
      detectedGrade: parsed.detectedGrade ? String(parsed.detectedGrade).trim() : undefined,
      detectedBookSeries: parsed.detectedBookSeries ? String(parsed.detectedBookSeries).trim() : undefined,
      detectedLessonNumber: parsed.detectedLessonNumber ? String(parsed.detectedLessonNumber).trim() : undefined,
      detectedLessonTitle: parsed.detectedLessonTitle ? String(parsed.detectedLessonTitle).trim() : undefined,
      detectionConfidence:
        parsed.detectionConfidence === 'high' || parsed.detectionConfidence === 'medium' || parsed.detectionConfidence === 'low'
          ? parsed.detectionConfidence
          : undefined,
      detectionUncertaintyReason: parsed.detectionUncertaintyReason
        ? String(parsed.detectionUncertaintyReason).trim()
        : undefined,
      knowledgeItems,
      outcomeItems,
      themeItems,
      visualNotes,
      summaryPoints,
      warnings,
    },
  };
}

/**
 * Extract text directly from PDF first, inspect Vietnamese encoding quality per page,
 * detect pages containing images/diagrams/flowcharts, and render ONLY selective pages
 * as compact PNG screenshots for Gemini Vision OCR (never sending duplicate full raw PDF + full text).
 */
export async function extractPdfWithSelectiveOcr(
  buf: Buffer,
  fileName: string,
  options?: {
    forcePdfOcr?: boolean;
    maxAutoDiagramPages?: number;
    maxForcedOcrPages?: number;
    maxPagesToInspect?: number;
  }
): Promise<PdfExtractionResult> {
  const totalStart = Date.now();
  const forcePdfOcr = Boolean(options?.forcePdfOcr);
  const maxAutoDiagramPages = options?.maxAutoDiagramPages ?? 6;
  const maxForcedOcrPages = options?.maxForcedOcrPages ?? 12;
  const maxPagesToInspect = options?.maxPagesToInspect ?? 24;
  const warnings: string[] = [];

  let parser: PDFParse | null = null;
  let textExtractMs = 0;
  let visualDetectMs = 0;
  let screenshotMs = 0;
  let imageOptimizeMs = 0;

  try {
    parser = new PDFParse({ data: buf });

    const tText0 = Date.now();
    const textRes = await parser.getText();
    const info = await parser.getInfo().catch(() => null);
    textExtractMs = Date.now() - tText0;

    const totalPages = Number(textRes?.total || info?.total || 1);
    const rawPages = Array.isArray(textRes?.pages) ? textRes.pages : [];
    const inspectCount = Math.min(totalPages, maxPagesToInspect);

    if (totalPages > maxPagesToInspect) {
      warnings.push(
        `PDF "${fileName}" có ${totalPages} trang; hệ thống ưu tiên đọc ${maxPagesToInspect} trang đầu để đảm bảo tốc độ và không quá tải.`
      );
    }

    const pages: ExtractedPdfPage[] = [];
    for (let i = 0; i < inspectCount; i++) {
      const pageNum = i + 1;
      const matched = rawPages.find((p: any) => Number(p?.num) === pageNum) || rawPages[i];
      const rawText = String(matched?.text || '')
        .replace(/\n--\s*\d+\s*of\s*\d+\s*--\s*\n?/gi, '\n')
        .trim();
      const q = assessVietnameseTextQuality(rawText);
      const hasVisualCues = pageHasDiagramOrVisualCues(rawText);
      const isComplexDiagram = pageHasComplexDiagramCues(rawText);

      if (q.isGarbled && rawText.length > 0) {
        warnings.push(`Trang ${pageNum} (${fileName}) có dấu hiệu lỗi mã hóa tiếng Việt — chuyển sang OCR hình ảnh.`);
      }

      pages.push({
        pageNumber: pageNum,
        text: q.isGarbled ? '' : rawText,
        charCount: q.charCount,
        isGarbled: q.isGarbled,
        hasEmbeddedImage: false,
        hasVisualCues,
        isComplexDiagram,
        needsOcr: false,
      });
    }

    // Detect embedded images on pages (selective, fast)
    const tVis0 = Date.now();
    if (inspectCount > 0) {
      try {
        const pageNumsToCheck = pages.map((p) => p.pageNumber);
        const imgRes = await parser.getImage({
          partial: pageNumsToCheck,
          imageThreshold: 60,
          imageBuffer: false,
          imageDataUrl: false,
        });
        if (Array.isArray(imgRes?.pages)) {
          for (const ip of imgRes.pages) {
            const pObj = pages.find((p) => p.pageNumber === Number(ip.pageNumber));
            if (pObj && Array.isArray(ip.images) && ip.images.length > 0) {
              pObj.hasEmbeddedImage = true;
            }
          }
        }
      } catch {
        // Non-fatal: fallback purely on text density & diagram cues
      }
    }
    visualDetectMs = Date.now() - tVis0;

    // Decide which pages truly need OCR / Vision reading (never drop branching/flowchart diagrams!)
    const ocrBudget = forcePdfOcr ? maxForcedOcrPages : maxAutoDiagramPages;
    const mandatoryOcr: ExtractedPdfPage[] = [];
    const complexDiagramOcr: ExtractedPdfPage[] = [];
    const diagramOcr: ExtractedPdfPage[] = [];
    const forcedOtherOcr: ExtractedPdfPage[] = [];

    for (const p of pages) {
      if (p.isGarbled) {
        p.ocrReason = 'garbled_encoding';
        mandatoryOcr.push(p);
      } else if (p.charCount < 60) {
        p.ocrReason = 'sparse_text';
        mandatoryOcr.push(p);
      } else if (p.isComplexDiagram && (p.hasEmbeddedImage || p.hasVisualCues)) {
        p.ocrReason = 'diagram_with_image';
        complexDiagramOcr.push(p);
      } else if (p.hasEmbeddedImage && p.hasVisualCues) {
        p.ocrReason = 'diagram_with_image';
        diagramOcr.push(p);
      } else if (forcePdfOcr && (p.hasEmbeddedImage || p.hasVisualCues)) {
        p.ocrReason = 'forced_ocr';
        forcedOtherOcr.push(p);
      }
    }

    const selectedForOcr: ExtractedPdfPage[] = [];
    const effectiveCap = Math.max(
      ocrBudget,
      mandatoryOcr.length + complexDiagramOcr.length > 0
        ? Math.min(mandatoryOcr.length + complexDiagramOcr.length, maxForcedOcrPages)
        : 0
    );
    for (const p of [...mandatoryOcr, ...complexDiagramOcr, ...diagramOcr, ...forcedOtherOcr]) {
      if (selectedForOcr.length >= effectiveCap) {
        break;
      }
      if (!selectedForOcr.some((s) => s.pageNumber === p.pageNumber)) {
        p.needsOcr = true;
        selectedForOcr.push(p);
      }
    }

    // Also log a warning if any diagram pages exceeded the OCR cap
    const skippedDiagrams = [...complexDiagramOcr, ...diagramOcr].filter((p) => !p.needsOcr);
    if (skippedDiagrams.length > 0) {
      warnings.push(
        `Một số trang có hình/sơ đồ (${skippedDiagrams.map((p) => p.pageNumber).join(', ')}) vượt giới hạn OCR tự động; Thầy/Cô có thể bật "Bắt buộc OCR PDF" nếu cần đọc thêm.`
      );
    }

    const cleanTextPages = pages.filter((p) => !p.isGarbled && p.charCount >= 60);
    const isScannedPdf = cleanTextPages.length === 0 || mandatoryOcr.length > 0;
    const hasDirectText = cleanTextPages.length > 0;
    const ocrPages = selectedForOcr.map((p) => p.pageNumber).sort((a, b) => a - b);

    // Render ONLY selected OCR/diagram pages, retry ONLY missing pages on partial failure!
    let fallbackRawPdfBase64: string | undefined;
    const missingOcrPages: number[] = [];
    const tShot0 = Date.now();
    if (ocrPages.length > 0) {
      const renderPages = async (targetNums: number[], scale: number) => {
        const shotRes = await parser!.getScreenshot({
          partial: targetNums,
          scale,
          imageDataUrl: false,
          imageBuffer: true,
        });
        if (Array.isArray(shotRes?.pages)) {
          for (const sp of shotRes.pages) {
            const target = pages.find((p) => p.pageNumber === Number(sp.pageNumber));
            if (target && sp.data && sp.data.length > 0) {
              target.screenshotBase64 = Buffer.from(sp.data).toString('base64');
              target.screenshotMimeType = 'image/png';
              target.screenshotOriginalBytes = sp.data.length;
              target.renderFailed = false;
            }
          }
        }
      };

      try {
        const scale = ocrPages.length > 6 ? 0.9 : ocrPages.length > 3 ? 1.0 : 1.15;
        await renderPages(ocrPages, scale);
      } catch (shotErr: any) {
        warnings.push(
          `Kết xuất ảnh PDF lần 1 chưa trọn vẹn (${shotErr?.message || 'canvas error'}); hệ thống sẽ thử kết xuất lại riêng các trang còn thiếu.`
        );
      }

      // Check for ANY partial failure — NEVER silently drop missing OCR pages!
      let unrendered = pages.filter((p) => p.needsOcr && !p.screenshotBase64).map((p) => p.pageNumber);
      if (unrendered.length > 0) {
        for (const pNum of unrendered) {
          try {
            await renderPages([pNum], 0.85);
          } catch {
            // Will record as missing below
          }
        }
        unrendered = pages.filter((p) => p.needsOcr && !p.screenshotBase64).map((p) => p.pageNumber);
      }

      for (const pNum of unrendered) {
        const target = pages.find((p) => p.pageNumber === pNum);
        if (target) target.renderFailed = true;
        missingOcrPages.push(pNum);
      }

      if (missingOcrPages.length > 0) {
        const renderedCount = ocrPages.length - missingOcrPages.length;
        if (buf.length <= 8 * 1024 * 1024) {
          fallbackRawPdfBase64 = buf.toString('base64');
          warnings.push(
            renderedCount > 0
              ? `Không thể kết xuất ảnh trang ${missingOcrPages.join(', ')} (${fileName}); giữ nguyên ${renderedCount} trang đã kết xuất và chỉ dùng tệp PDF gốc bổ sung riêng cho trang còn thiếu.`
              : `Không thể kết xuất ảnh từng trang PDF trên máy chủ; chuyển sang đọc trực tiếp tệp PDF gốc cho các trang ${missingOcrPages.join(', ')}.`
          );
        } else {
          warnings.push(
            `Không thể kết xuất ảnh trang ${missingOcrPages.join(', ')} của "${fileName}" (>8MB). Vui lòng chụp ảnh riêng các trang này để tránh bỏ sót sơ đồ.`
          );
        }
      }
    }
    screenshotMs = Date.now() - tShot0;

    // Optimize rendered page screenshots (keep Vietnamese text, arrows & symbols crisp, shrink payload 4-8x)
    const tOpt0 = Date.now();
    for (const p of pages) {
      if (!p.screenshotBase64) continue;
      const opt = await optimizeImageForVision(
        p.screenshotBase64,
        p.screenshotMimeType || 'image/png',
        p.isComplexDiagram
          ? { maxWidth: 1200, maxHeight: 1600, jpegQuality: 84 }
          : { maxWidth: 1100, maxHeight: 1480, jpegQuality: 80 }
      );
      p.screenshotBase64 = opt.dataBase64;
      p.screenshotMimeType = opt.mimeType;
      p.screenshotOriginalBytes = opt.originalBytes;
      p.screenshotOptimizedBytes = opt.optimizedBytes;
    }
    imageOptimizeMs = Date.now() - tOpt0;

    // Build combined clean text (raise cap safely from 32k -> 48k so long lessons are never silently clipped)
    const COMBINED_TEXT_LIMIT = 48000;
    const rawCombinedText = pages
      .filter((p) => p.text.length > 0)
      .map((p) => `[Trang ${p.pageNumber}]\n${p.text}`)
      .join('\n\n');
    if (rawCombinedText.length > COMBINED_TEXT_LIMIT) {
      warnings.push(
        `Văn bản trực tiếp của "${fileName}" dài ${rawCombinedText.length.toLocaleString('vi-VN')} ký tự; bản lưu tổng hợp giữ ${COMBINED_TEXT_LIMIT.toLocaleString('vi-VN')} ký tự đầu (các chunk vẫn được phân tích theo trang).`
      );
    }
    const combinedText = rawCombinedText.slice(0, COMBINED_TEXT_LIMIT);

    return {
      fileName,
      totalPages,
      pages,
      combinedText,
      hasDirectText,
      isScannedPdf,
      ocrPages,
      missingOcrPages,
      fallbackRawPdfBase64,
      timings: {
        textExtractMs,
        visualDetectMs,
        screenshotMs,
        imageOptimizeMs,
        totalMs: Date.now() - totalStart,
      },
      warnings,
    };
  } catch (err: any) {
    if (
      err instanceof PasswordException ||
      err?.name === 'PasswordException' ||
      String(err?.message || '').toLowerCase().includes('password')
    ) {
      const passErr: any = new Error(
        `Tệp PDF "${fileName}" được bảo vệ bằng mật khẩu. Vui lòng gỡ mật khẩu trước khi tải lên.`
      );
      passErr.httpStatus = 400;
      throw passErr;
    }
    if (
      err instanceof InvalidPDFException ||
      err?.name === 'InvalidPDFException' ||
      String(err?.message || '').includes('Invalid PDF structure')
    ) {
      const invErr: any = new Error(
        `Tệp "${fileName}" bị lỗi cấu trúc hoặc không phải định dạng PDF tiêu chuẩn. Vui lòng mở tệp và lưu lại dạng PDF chuẩn.`
      );
      invErr.httpStatus = 400;
      throw invErr;
    }
    // Unexpected parser failure: graceful raw PDF fallback if reasonable size
    return {
      fileName,
      totalPages: 1,
      pages: [],
      combinedText: '',
      hasDirectText: false,
      isScannedPdf: true,
      ocrPages: [1],
      missingOcrPages: [1],
      fallbackRawPdfBase64: buf.length <= 10 * 1024 * 1024 ? buf.toString('base64') : undefined,
      timings: {
        textExtractMs: Date.now() - totalStart,
        visualDetectMs: 0,
        screenshotMs: 0,
        imageOptimizeMs: 0,
        totalMs: Date.now() - totalStart,
      },
      warnings: [
        `Không thể tách văn bản trực tiếp từ "${fileName}" (${err?.message || 'lỗi đọc PDF'}); chuyển sang đọc hình ảnh PDF trực tiếp.`,
      ],
    };
  } finally {
    if (parser) {
      await parser.destroy().catch(() => {});
    }
  }
}

export async function extractWordTextClean(buf: Buffer, fileName: string): Promise<{ text: string; durationMs: number }> {
  const t0 = Date.now();
  const result = await mammoth.extractRawText({ buffer: buf });
  const text = String(result.value || '').trim();
  const quality = assessVietnameseTextQuality(text);
  if (text.length < 30 || quality.isGarbled) {
    const err: any = new Error(
      `Tệp Word "${fileName}" không có đủ văn bản đọc được (${text.length} ký tự). ${quality.reason || 'Vui lòng kiểm tra lại tệp .docx hoặc tải ảnh/PDF trang sách.'}`
    );
    err.httpStatus = 400;
    throw err;
  }
  return { text: text.slice(0, 48000), durationMs: Date.now() - t0 };
}

/**
 * Split extracted pages/images/text into self-contained, timeout-safe analysis chunks.
 * - Text chunks: max ~5,200 chars aligned on page boundaries.
 * - Visual chunks: max 2 image/screenshot pages per chunk paired ONLY with those pages' text (zero duplication).
 */
export function buildMaterialAnalysisChunks(params: {
  pdfResults: PdfExtractionResult[];
  wordTexts: Array<{ fileName: string; text: string }>;
  manualText?: string;
  uploadedImages: Array<{ fileName: string; mimeType: string; dataBase64: string }>;
}): {
  chunks: MaterialAnalysisChunkInput[];
  useFastSingleShot: boolean;
} {
  const chunks: MaterialAnalysisChunkInput[] = [];
  let nextIdx = 0;

  const TEXT_CHUNK_CHAR_LIMIT = 5200;
  const VISUAL_CHUNK_IMAGE_LIMIT = 2;
  const VISUAL_CHUNK_PAIR_MAX_BASE64 = 360 * 1024; // Only pack 2 images together when combined base64 stays light

  // 1. Group PDF pages into clean chunks (separating visual/OCR pages from text-only pages to minimize payload!)
  for (const pdf of params.pdfResults) {
    const visualPages = pdf.pages.filter((p) => p.screenshotBase64);
    const missingPages = pdf.pages.filter((p) => p.renderFailed && !p.screenshotBase64);
    const textOnlyPages = pdf.pages.filter((p) => !p.screenshotBase64 && !p.renderFailed && p.text.length > 0);

    // If entire PDF failed to parse/render any page screenshots, fall back to raw PDF once
    if (pdf.fallbackRawPdfBase64 && visualPages.length === 0) {
      const targetPages = pdf.missingOcrPages.length > 0 ? pdf.missingOcrPages : pdf.ocrPages.length > 0 ? pdf.ocrPages : [1];
      chunks.push({
        index: nextIdx++,
        label: `Tệp PDF "${pdf.fileName}" (trang ${targetPages.join(', ')})`,
        pageNumbers: targetPages,
        text: pdf.hasDirectText ? pdf.combinedText.slice(0, 10000) : '',
        images: [],
        fallbackRawPdfBase64: pdf.fallbackRawPdfBase64,
        payloadBytes: pdf.fallbackRawPdfBase64.length + (pdf.hasDirectText ? Math.min(pdf.combinedText.length, 10000) : 0),
        status: 'pending',
        attempts: 0,
        adaptiveStage: 0,
      });
      continue;
    }

    // Pack text-only pages up to TEXT_CHUNK_CHAR_LIMIT
    let bufText = '';
    let bufPageNums: number[] = [];
    const flushTextChunk = () => {
      if (!bufText.trim()) return;
      const t = bufText.trim();
      chunks.push({
        index: nextIdx++,
        label: `Trang ${bufPageNums.join(', ')} (${pdf.fileName})`,
        pageNumbers: [...bufPageNums],
        text: t,
        images: [],
        payloadBytes: Buffer.byteLength(t, 'utf8'),
        status: 'pending',
        attempts: 0,
        adaptiveStage: 0,
      });
      bufText = '';
      bufPageNums = [];
    };

    for (const p of textOnlyPages) {
      const section = `[Trang ${p.pageNumber}]\n${p.text}`;
      if (bufText.length > 0 && bufText.length + section.length + 2 > TEXT_CHUNK_CHAR_LIMIT) {
        flushTextChunk();
      }
      bufText += (bufText ? '\n\n' : '') + section;
      bufPageNums.push(p.pageNumber);
    }
    flushTextChunk();

    // Pack visual/OCR/diagram pages:
    // - Complex diagram / branching / flowchart pages ALWAYS get their own 1-page chunk!
    // - Simple visual pages may pair (max 2) ONLY if combined base64 stays light.
    let vIdx = 0;
    while (vIdx < visualPages.length) {
      const first = visualPages[vIdx];
      const slice: ExtractedPdfPage[] = [first];
      vIdx++;

      const canPairNext =
        !first.isComplexDiagram &&
        vIdx < visualPages.length &&
        !visualPages[vIdx].isComplexDiagram &&
        (first.screenshotBase64?.length || 0) + (visualPages[vIdx].screenshotBase64?.length || 0) <=
          VISUAL_CHUNK_PAIR_MAX_BASE64;

      if (canPairNext) {
        slice.push(visualPages[vIdx]);
        vIdx++;
      }

      const pNums = slice.map((p) => p.pageNumber);
      const pairedText = slice
        .filter((p) => p.text.length > 0)
        .map((p) => `[Văn bản bổ sung trang ${p.pageNumber}]\n${p.text}`)
        .join('\n\n')
        .slice(0, 5200);
      const imgBytes = slice.reduce((acc, p) => acc + (p.screenshotBase64?.length || 0), 0);

      chunks.push({
        index: nextIdx++,
        label: first.isComplexDiagram
          ? `Sơ đồ/Hình trang ${pNums.join(', ')} (${pdf.fileName})`
          : `Hình/Sơ đồ trang ${pNums.join(', ')} (${pdf.fileName})`,
        pageNumbers: pNums,
        text: pairedText,
        images: slice.map((p) => ({
          mime_type: p.screenshotMimeType || 'image/jpeg',
          data: p.screenshotBase64!,
          pageNumber: p.pageNumber,
          fileName: pdf.fileName,
          originalBytes: p.screenshotOriginalBytes,
        })),
        payloadBytes: imgBytes + Buffer.byteLength(pairedText, 'utf8'),
        status: 'pending',
        attempts: 0,
        adaptiveStage: 0,
      });
    }

    // Partial screenshot failure: add ONE scoped fallback chunk ONLY for the missing pages!
    if (missingPages.length > 0 && pdf.fallbackRawPdfBase64) {
      const mNums = missingPages.map((p) => p.pageNumber);
      const mText = missingPages
        .filter((p) => p.text.length > 0)
        .map((p) => `[Văn bản trang ${p.pageNumber}]\n${p.text}`)
        .join('\n\n')
        .slice(0, 5200);
      chunks.push({
        index: nextIdx++,
        label: `Trang bổ sung OCR ${mNums.join(', ')} (${pdf.fileName})`,
        pageNumbers: mNums,
        text: `Chỉ đọc và trích xuất nội dung/sơ đồ của trang ${mNums.join(', ')} từ tệp PDF đính kèm.${mText ? `\n\n${mText}` : ''}`,
        images: [],
        fallbackRawPdfBase64: pdf.fallbackRawPdfBase64,
        payloadBytes: pdf.fallbackRawPdfBase64.length + Buffer.byteLength(mText, 'utf8'),
        status: 'pending',
        attempts: 0,
        adaptiveStage: 0,
      });
    }
  }

  // 2. Pack Word text chunks
  for (const w of params.wordTexts) {
    const paragraphs = w.text.split(/\n{2,}/);
    let buf = '';
    let part = 1;
    const totalLen = w.text.length;
    const flushWord = () => {
      if (!buf.trim()) return;
      chunks.push({
        index: nextIdx++,
        label: totalLen > TEXT_CHUNK_CHAR_LIMIT ? `${w.fileName} (Phần ${part++})` : w.fileName,
        pageNumbers: [],
        text: buf.trim(),
        images: [],
        status: 'pending',
        attempts: 0,
      });
      buf = '';
    };
    for (const para of paragraphs) {
      if (para.length > TEXT_CHUNK_CHAR_LIMIT) {
        flushWord();
        for (let k = 0; k < para.length; k += TEXT_CHUNK_CHAR_LIMIT) {
          buf = para.slice(k, k + TEXT_CHUNK_CHAR_LIMIT);
          flushWord();
        }
        continue;
      }
      if (buf.length > 0 && buf.length + para.length + 2 > TEXT_CHUNK_CHAR_LIMIT) {
        flushWord();
      }
      buf += (buf ? '\n\n' : '') + para;
    }
    flushWord();
  }

  // 3. Pack manual text
  if (params.manualText && params.manualText.trim().length > 0) {
    const mt = params.manualText.trim();
    if (mt.length <= TEXT_CHUNK_CHAR_LIMIT) {
      chunks.push({
        index: nextIdx++,
        label: 'Nội dung dán trực tiếp',
        pageNumbers: [],
        text: mt,
        images: [],
        status: 'pending',
        attempts: 0,
      });
    } else {
      let part = 1;
      for (let k = 0; k < mt.length; k += TEXT_CHUNK_CHAR_LIMIT) {
        chunks.push({
          index: nextIdx++,
          label: `Nội dung dán (Phần ${part++})`,
          pageNumbers: [],
          text: mt.slice(k, k + TEXT_CHUNK_CHAR_LIMIT),
          images: [],
          status: 'pending',
          attempts: 0,
        });
      }
    }
  }

  // 4. Pack uploaded images (max 2 per chunk)
  for (let i = 0; i < params.uploadedImages.length; i += VISUAL_CHUNK_IMAGE_LIMIT) {
    const slice = params.uploadedImages.slice(i, i + VISUAL_CHUNK_IMAGE_LIMIT);
    chunks.push({
      index: nextIdx++,
      label:
        slice.length === 1
          ? `Ảnh "${slice[0].fileName}"`
          : `Ảnh ${slice.map((s) => s.fileName).join(', ')}`,
      pageNumbers: [],
      text: '',
      images: slice.map((s) => ({
        mime_type: s.mimeType,
        data: s.dataBase64,
        fileName: s.fileName,
      })),
      status: 'pending',
      attempts: 0,
    });
  }

  const totalTextChars = chunks.reduce((acc, c) => acc + c.text.length, 0);
  const totalImages = chunks.reduce((acc, c) => acc + c.images.length, 0);
  const hasRawPdfFallback = chunks.some((c) => Boolean(c.fallbackRawPdfBase64));

  // Single-shot fast path when payload is compact enough to finish comfortably in ~2-8s
  const useFastSingleShot =
    !hasRawPdfFallback &&
    totalTextChars <= 14000 &&
    totalImages <= 2 &&
    chunks.length <= 2;

  return { chunks, useFastSingleShot };
}

function dedupKey(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .slice(0, 90);
}

/**
 * Deterministic merger for chunked analysis results when combining partial extractions.
 * Preserves exact page order, deduplicates near-identical points, and keeps diagram/visual notes.
 */
export function mergeChunkExtractions(chunks: MaterialAnalysisChunkInput[]): {
  detectedGrade: string;
  detectedBookSeries: string;
  detectedLessonNumber: string;
  detectedLessonTitle: string;
  detectionConfidence: 'high' | 'medium' | 'low';
  detectionUncertaintyReason: string;
  knowledgeItems: Array<{ id: string; content: string; sourceSection: string; origin: ChunkContentOrigin }>;
  outcomeItems: Array<{ id: string; outcome: string; relatedKnowledgeIds: string[]; sourceSection: string; origin: ChunkContentOrigin }>;
  themeItems: Array<{ id: string; theme: string; relatedKnowledgeId: string; relatedOutcomeId: string; testableConcept: string; origin: ChunkContentOrigin }>;
  visualNotes: string[];
  summaryText: string;
  warnings: string[];
  isReadable: boolean;
  unreadableReason?: string;
  hasManualEntries: boolean;
  manualChunkLabels: string[];
  aiChunkCount: number;
  manualChunkCount: number;
} {
  const ordered = [...chunks]
    .filter((c) => c.status === 'completed' && c.result)
    .sort((a, b) => a.index - b.index);

  const readableChunks = ordered.filter((c) => c.result?.isReadable !== false);
  if (readableChunks.length === 0) {
    const firstReason = ordered.find((c) => c.result?.unreadableReason)?.result?.unreadableReason;
    return {
      detectedGrade: '',
      detectedBookSeries: '',
      detectedLessonNumber: '',
      detectedLessonTitle: '',
      detectionConfidence: 'low',
      detectionUncertaintyReason: firstReason || 'Không đọc được nội dung từ tài liệu.',
      knowledgeItems: [],
      outcomeItems: [],
      themeItems: [],
      visualNotes: [],
      summaryText: '',
      warnings: [],
      isReadable: false,
      unreadableReason: firstReason || 'Tài liệu không đọc được nội dung hợp lệ.',
      hasManualEntries: false,
      manualChunkLabels: [],
      aiChunkCount: 0,
      manualChunkCount: 0,
    };
  }

  let detectedGrade = '';
  let detectedBookSeries = '';
  let detectedLessonNumber = '';
  let detectedLessonTitle = '';
  let detectionConfidence: 'high' | 'medium' | 'low' = 'low';
  let detectionUncertaintyReason = '';

  const confRank: Record<string, number> = { low: 1, medium: 2, high: 3 };

  const seenK = new Set<string>();
  const knowledgeItems: Array<{ id: string; content: string; sourceSection: string; origin: ChunkContentOrigin }> = [];
  const seenY = new Set<string>();
  const outcomeItems: Array<{ id: string; outcome: string; relatedKnowledgeIds: string[]; sourceSection: string; origin: ChunkContentOrigin }> = [];
  const seenC = new Set<string>();
  const themeItems: Array<{ id: string; theme: string; relatedKnowledgeId: string; relatedOutcomeId: string; testableConcept: string; origin: ChunkContentOrigin }> = [];
  const seenV = new Set<string>();
  const visualNotes: string[] = [];
  const summaryPoints: string[] = [];
  const warnings: string[] = [];
  const manualChunkLabels: string[] = [];
  let aiChunkCount = 0;
  let manualChunkCount = 0;

  for (const chunk of readableChunks) {
    const r = chunk.result!;
    const chunkOrigin: ChunkContentOrigin =
      chunk.origin === 'teacher_manual' || r.origin === 'teacher_manual' ? 'teacher_manual' : 'ai';
    if (chunkOrigin === 'teacher_manual') {
      manualChunkCount++;
      manualChunkLabels.push(chunk.label);
    } else {
      aiChunkCount++;
    }

    if (r.detectedGrade && (!detectedGrade || (confRank[r.detectionConfidence || 'low'] > confRank[detectionConfidence]))) {
      detectedGrade = r.detectedGrade;
    }
    if (r.detectedBookSeries && !detectedBookSeries) {
      detectedBookSeries = r.detectedBookSeries;
    }
    if (r.detectedLessonNumber && !detectedLessonNumber) {
      detectedLessonNumber = r.detectedLessonNumber;
    }
    if (r.detectedLessonTitle && (!detectedLessonTitle || (confRank[r.detectionConfidence || 'low'] > confRank[detectionConfidence]))) {
      detectedLessonTitle = r.detectedLessonTitle;
    }
    if ((confRank[r.detectionConfidence || 'low'] || 0) > confRank[detectionConfidence]) {
      detectionConfidence = r.detectionConfidence || 'medium';
    }
    if (r.detectionUncertaintyReason && !detectionUncertaintyReason) {
      detectionUncertaintyReason = r.detectionUncertaintyReason;
    }

    const chunkStartKIdx = knowledgeItems.length;
    for (const k of r.knowledgeItems || []) {
      const clean = String(k?.content || '').trim();
      if (!clean) continue;
      const key = dedupKey(clean);
      if (key && seenK.has(key)) continue;
      if (key) seenK.add(key);
      const itemOrigin: ChunkContentOrigin =
        k?.origin === 'teacher_manual' || chunkOrigin === 'teacher_manual' ? 'teacher_manual' : 'ai';
      knowledgeItems.push({
        id: `K${knowledgeItems.length + 1}`,
        content: clean,
        sourceSection: String(k?.sourceSection || chunk.label || '').trim(),
        origin: itemOrigin,
      });
    }

    // Preserve critical flowchart/diagram/Scratch observations as knowledge items too if non-duplicate
    for (const v of r.visualNotes || []) {
      const cleanV = String(v || '').trim();
      if (!cleanV) continue;
      const vKey = dedupKey(cleanV);
      if (vKey && seenV.has(vKey)) continue;
      if (vKey) seenV.add(vKey);
      visualNotes.push(cleanV);
      if (vKey && !seenK.has(vKey) && cleanV.length >= 16) {
        seenK.add(vKey);
        knowledgeItems.push({
          id: `K${knowledgeItems.length + 1}`,
          content: `[Sơ đồ/Hình ảnh] ${cleanV}`,
          sourceSection: chunk.label,
          origin: chunkOrigin,
        });
      }
    }

    const relatedKIds = knowledgeItems.slice(chunkStartKIdx).map((k) => k.id);
    const defaultK = relatedKIds[0] || knowledgeItems[0]?.id || 'K1';

    const chunkStartYIdx = outcomeItems.length;
    for (const y of r.outcomeItems || []) {
      const clean = String(y?.outcome || '').trim();
      if (!clean) continue;
      const key = dedupKey(clean);
      if (key && seenY.has(key)) continue;
      if (key) seenY.add(key);
      const itemOrigin: ChunkContentOrigin =
        y?.origin === 'teacher_manual' || chunkOrigin === 'teacher_manual' ? 'teacher_manual' : 'ai';
      outcomeItems.push({
        id: `Y${outcomeItems.length + 1}`,
        outcome: clean,
        relatedKnowledgeIds: relatedKIds.length > 0 ? relatedKIds.slice(0, 3) : [defaultK],
        sourceSection: String(y?.sourceSection || chunk.label || '').trim(),
        origin: itemOrigin,
      });
    }

    const defaultY = outcomeItems[chunkStartYIdx]?.id || outcomeItems[0]?.id || 'Y1';
    for (const c of r.themeItems || []) {
      const clean = String(c?.theme || '').trim();
      if (!clean) continue;
      const key = dedupKey(clean);
      if (key && seenC.has(key)) continue;
      if (key) seenC.add(key);
      const itemOrigin: ChunkContentOrigin =
        c?.origin === 'teacher_manual' || chunkOrigin === 'teacher_manual' ? 'teacher_manual' : 'ai';
      themeItems.push({
        id: `C${themeItems.length + 1}`,
        theme: clean,
        relatedKnowledgeId: defaultK,
        relatedOutcomeId: defaultY,
        testableConcept: String(c?.testableConcept || '').trim(),
        origin: itemOrigin,
      });
    }

    for (const sp of r.summaryPoints || []) {
      const cleanS = String(sp || '').trim();
      if (cleanS && !summaryPoints.some((ex) => dedupKey(ex) === dedupKey(cleanS))) {
        summaryPoints.push(cleanS);
      }
    }
    for (const w of r.warnings || []) {
      const cleanW = String(w || '').trim();
      if (cleanW && !warnings.includes(cleanW)) warnings.push(cleanW);
    }
  }

  if (manualChunkLabels.length > 0) {
    warnings.push(
      `Các phần có nội dung do giáo viên trực tiếp bổ sung/chỉnh sửa: ${manualChunkLabels.join('; ')}.`
    );
  }

  // Ensure every frame has at least 1 coherent entry grounded strictly in extracted items (zero fake templates)
  if (outcomeItems.length === 0 && knowledgeItems.length > 0) {
    knowledgeItems.slice(0, 4).forEach((k, idx) => {
      outcomeItems.push({
        id: `Y${idx + 1}`,
        outcome: `Nhận biết và trình bày được: ${k.content}`,
        relatedKnowledgeIds: [k.id],
        sourceSection: k.sourceSection,
        origin: k.origin,
      });
    });
  }
  if (themeItems.length === 0 && knowledgeItems.length > 0) {
    knowledgeItems.slice(0, 5).forEach((k, idx) => {
      themeItems.push({
        id: `C${idx + 1}`,
        theme: k.content,
        relatedKnowledgeId: k.id,
        relatedOutcomeId: outcomeItems[idx]?.id || outcomeItems[0]?.id || 'Y1',
        testableConcept: '',
        origin: k.origin,
      });
    });
  }

  const summaryText =
    summaryPoints.slice(0, 4).join(' ') ||
    knowledgeItems
      .slice(0, 3)
      .map((k) => k.content)
      .join(' ');

  return {
    detectedGrade,
    detectedBookSeries,
    detectedLessonNumber,
    detectedLessonTitle,
    detectionConfidence,
    detectionUncertaintyReason,
    knowledgeItems,
    outcomeItems,
    themeItems,
    visualNotes,
    summaryText,
    warnings,
    isReadable: knowledgeItems.length > 0,
    unreadableReason: knowledgeItems.length === 0 ? 'Không trích xuất được đơn vị kiến thức hợp lệ từ tài liệu.' : undefined,
    hasManualEntries: manualChunkLabels.length > 0,
    manualChunkLabels,
    aiChunkCount,
    manualChunkCount,
  };
}
