import type { LessonMaterial, MaterialAnalysisResult, ContentQualityAuditReport, GradeLevel } from '../types/index.ts';
import { getTeacherAuthHeaders, fetchWithTeacherAuth } from '../utils/authToken';
import { normalizeWorksheetExercise } from './worksheetValidator';

export type AnalysisStageKey =
  | 'reading'
  | 'extracting'
  | 'detecting'
  | 'analyzing'
  | 'verifying'
  | 'completed';

export const ANALYSIS_STAGE_LABELS: Record<AnalysisStageKey, string> = {
  reading: 'Đang đọc tài liệu',
  extracting: 'Đang trích xuất văn bản và hình ảnh',
  detecting: 'Đang nhận diện bài học',
  analyzing: 'Đang phân tích 4 khung nội dung',
  verifying: 'Đang kiểm tra tính nhất quán',
  completed: 'Hoàn thành',
};

export interface AnalysisChunkProgress {
  completed: number;
  total: number;
  currentLabel?: string;
}

export interface AnalysisStageEvent {
  stage: AnalysisStageKey;
  message: string;
  detail?: string;
  elapsedMs: number;
  chunkProgress?: AnalysisChunkProgress;
}

export type GeminiQuotaKind =
  | 'none'
  | 'minute_rate_limit'
  | 'daily_quota'
  | 'unknown_quota'
  | 'upstream_503'
  | 'timeout_504'
  | 'auth_error'
  | 'bad_request'
  | 'server_error';

export type GeminiRetrySource =
  | 'retry_after_header'
  | 'retry_info'
  | 'message_hint'
  | 'backoff_estimate'
  | 'unknown';

export interface AiQuotaStatusSnapshot {
  checkedAt: string;
  apiKeyConfigured: boolean;
  overallStatus: 'ready' | 'daily_quota' | 'unknown_quota' | 'minute_rate_limit' | 'upstream_503' | 'cooling';
  anyAvailable: boolean;
  geminiCallsUsed: number;
  models: Array<{
    model: string;
    status: 'available' | 'cooling';
    cooling: boolean;
    reason?: string;
    quotaKind: GeminiQuotaKind;
    retrySource: GeminiRetrySource;
    quotaMetric?: string;
    remainingMs: number;
    untilIso?: string;
    consecutiveFailures: number;
  }>;
}

export interface ChunkResultPayload {
  isReadable: boolean;
  origin?: 'ai' | 'teacher_manual';
  teacherNote?: string;
  editedAt?: string;
  unreadableReason?: string;
  knowledgeItems: Array<{ content: string; sourceSection?: string; origin?: 'ai' | 'teacher_manual' }>;
  outcomeItems: Array<{ outcome: string; sourceSection?: string; origin?: 'ai' | 'teacher_manual' }>;
  themeItems: Array<{ theme: string; testableConcept?: string; origin?: 'ai' | 'teacher_manual' }>;
  visualNotes: string[];
  summaryPoints: string[];
  warnings?: string[];
}

export interface MaterialAnalysisJobChunkSummary {
  index: number;
  label: string;
  pageNumbers: number[];
  imageCount: number;
  textLength: number;
  payloadBytes?: number;
  status: 'pending' | 'running' | 'completed' | 'failed';
  attempts: number;
  adaptiveStage?: number;
  regionCompleted?: number;
  regionTotal?: number;
  lastError?: string;
  lastErrorStatus?: number;
  durationMs?: number;
  modelUsed?: string;
  origin?: 'ai' | 'teacher_manual';
  teacherNote?: string;
  editedAt?: string;
  result?: ChunkResultPayload;
}

export interface MaterialAnalysisJobClient {
  id: string;
  grade: string;
  lessonTitle: string;
  schoolYear?: string;
  sourceType: 'upload' | 'manual';
  contentHash: string;
  extractionMethod: 'direct_text' | 'word_text' | 'vision_ocr' | 'hybrid_pdf' | 'manual_text';
  totalPages: number;
  isScannedPdf: boolean;
  ocrPages: number[];
  status: 'pending' | 'running' | 'paused_error' | 'paused_service' | 'completed' | 'cancelled';
  failedStage?: AnalysisStageKey;
  lastError?: string;
  lastErrorStatus?: number;
  lastErrorRetryable?: boolean;
  quotaKind?: GeminiQuotaKind;
  retrySource?: GeminiRetrySource;
  quotaMetric?: string;
  retryAfterMs?: number;
  nextRetryAt?: string;
  pausedReason?:
    | 'all_models_overloaded'
    | 'rate_limit_429'
    | 'daily_quota'
    | 'unknown_quota'
    | 'timeout_504'
    | 'transient_error';
  extractionDurationMs: number;
  totalDurationMs: number;
  materialId?: string;
  chunksCompleted: number;
  chunksTotal: number;
  missingChunkLabels?: string[];
  hasManualEntries?: boolean;
  manualChunkCount?: number;
  isLocked?: boolean;
  createdAt?: string;
  updatedAt?: string;
  chunks: MaterialAnalysisJobChunkSummary[];
  warnings: string[];
}

export interface PendingMaterialJobMeta {
  jobId: string;
  grade: string;
  lessonTitle: string;
  sourceType: 'upload' | 'manual';
  forcePdfOcr: boolean;
  contentHash?: string;
  fileNames?: string[];
  chunksCompleted: number;
  chunksTotal: number;
  missingChunkLabels?: string[];
  status: 'pending' | 'running' | 'paused_error' | 'paused_service' | 'completed' | 'cancelled';
  lastError?: string;
  quotaKind?: GeminiQuotaKind;
  retrySource?: GeminiRetrySource;
  nextRetryAt?: string;
  updatedAt: string;
}

export type InspectMaterialJobResult =
  | {
      state: 'found';
      job: MaterialAnalysisJobClient;
      material?: LessonMaterial;
      analysis?: MaterialAnalysisResult;
      reclaimedStale?: boolean;
    }
  | { state: 'not_found'; message: string }
  | { state: 'auth_error'; status: number; message: string }
  | { state: 'network_error'; status?: number; message: string };

const PENDING_MATERIAL_JOB_PREFIX = 'tin_hoc_pending_material_job_v1:';

function buildPendingJobStorageKey(scope: {
  grade: string;
  lessonTitle: string;
  sourceType: 'upload' | 'manual';
  forcePdfOcr: boolean;
}): string {
  const g = String(scope.grade || '').trim().toLowerCase();
  const l = String(scope.lessonTitle || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return `${PENDING_MATERIAL_JOB_PREFIX}${g}|${l}|${scope.sourceType}|ocr=${scope.forcePdfOcr ? '1' : '0'}`;
}

export function savePendingMaterialJobMeta(meta: PendingMaterialJobMeta): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const key = buildPendingJobStorageKey(meta);
    window.localStorage.setItem(key, JSON.stringify(meta));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadPendingMaterialJobMeta(scope: {
  grade: string;
  lessonTitle: string;
  sourceType: 'upload' | 'manual';
  forcePdfOcr: boolean;
}): PendingMaterialJobMeta | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const key = buildPendingJobStorageKey(scope);
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingMaterialJobMeta;
    if (!parsed || !parsed.jobId || parsed.status === 'cancelled' || parsed.status === 'completed') {
      window.localStorage.removeItem(key);
      return null;
    }
    // Discard stale local pointers older than 12 hours (matching server TTL)
    const ts = new Date(parsed.updatedAt || 0).getTime();
    if (!Number.isFinite(ts) || Date.now() - ts > 12 * 60 * 60 * 1000) {
      window.localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingMaterialJobMeta(scope: {
  grade: string;
  lessonTitle: string;
  sourceType: 'upload' | 'manual';
  forcePdfOcr: boolean;
}): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(buildPendingJobStorageKey(scope));
  } catch {
    // Ignore
  }
}

export class MaterialAnalysisError extends Error {
  failedStage?: AnalysisStageKey;
  retryable: boolean;
  jobId?: string;
  status?: number;
  code?: string;
  quotaKind?: GeminiQuotaKind;
  retrySource?: GeminiRetrySource;
  quotaMetric?: string;
  retryAfterMs?: number;
  nextRetryAt?: string;
  job?: MaterialAnalysisJobClient;

  constructor(
    message: string,
    opts?: {
      failedStage?: AnalysisStageKey;
      retryable?: boolean;
      jobId?: string;
      status?: number;
      code?: string;
      quotaKind?: GeminiQuotaKind;
      retrySource?: GeminiRetrySource;
      quotaMetric?: string;
      retryAfterMs?: number;
      nextRetryAt?: string;
      job?: MaterialAnalysisJobClient;
    }
  ) {
    super(message);
    this.name = 'MaterialAnalysisError';
    this.failedStage = opts?.failedStage;
    this.retryable = opts?.retryable ?? true;
    this.jobId = opts?.jobId;
    this.status = opts?.status;
    this.code = opts?.code;
    this.quotaKind = opts?.quotaKind;
    this.retrySource = opts?.retrySource;
    this.quotaMetric = opts?.quotaMetric;
    this.retryAfterMs = opts?.retryAfterMs;
    this.nextRetryAt = opts?.nextRetryAt;
    this.job = opts?.job;
  }
}

export interface AnalyzePayload {
  grade: GradeLevel | string;
  lessonTitle: string;
  schoolYear?: string;
  sourceType: 'upload' | 'manual';
  manualText?: string;
  contentHash?: string;
  forcePdfOcr?: boolean;
  forceReanalyze?: boolean;
  files?: Array<{
    name: string;
    size: number;
    mimeType: string;
    dataBase64: string;
  }>;
}

export interface WorksheetJobState {
  id: string;
  materialId: string;
  analysisVersion: string;
  grade: string;
  lessonTitle: string;
  requestedCount: number;
  status: 'pending' | 'running' | 'paused_error' | 'paused_service' | 'completed' | 'cancelled';
  batchSize: number;
  batchesCompleted: number;
  batchesTotal: number;
  validExercises: any[];
  lastError?: string;
  lastErrorStatus?: number;
  lastErrorRetryable?: boolean;
  retryAfterMs?: number;
  nextRetryAt?: string;
  quotaKind?: GeminiQuotaKind;
  retrySource?: GeminiRetrySource;
  quotaMetric?: string;
  consecutiveTransientErrors?: number;
  pausedReason?:
    | 'all_models_overloaded'
    | 'rate_limit_429'
    | 'daily_quota'
    | 'unknown_quota'
    | 'timeout_504'
    | 'transient_error';
  totalDurationMs: number;
  cacheHit?: boolean;
  modelUsed?: string;
  generationSource?: string;
  worksheetId?: string;
  stageTimings?: Array<{
    batchIndex: number;
    requested: number;
    returnedRaw: number;
    acceptedValid: number;
    prepMs: number;
    aiMs: number;
    parseMs: number;
    validateMs: number;
    saveMs: number;
    totalMs: number;
    modelUsed: string;
    cacheHit?: boolean;
    error?: string;
  }>;
  studentType?: string;
  schoolName?: string;
  teacherName?: string;
  includeExtensionQuestions?: boolean;
  forceRegenerate?: boolean;
  formatDistribution?: any;
  cognitiveDistribution?: any;
  bonusStarChallenge?: string;
  topUpAttempts?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface GameJobState {
  id: string;
  materialId: string;
  analysisVersion: string;
  grade: string;
  lessonTitle: string;
  gameType: string;
  targetBucket: 'questions' | 'memoryPairs' | 'matchingPairs' | 'sequenceItems' | 'crosswordItems';
  difficulty: string;
  includeExtensionQuestions?: boolean;
  forceRegenerate?: boolean;
  requestedCount: number;
  status: 'pending' | 'running' | 'paused_error' | 'paused_service' | 'completed' | 'cancelled';
  batchSize: number;
  batchesCompleted: number;
  batchesTotal: number;
  topUpAttempts?: number;
  validItems: any[];
  lastError?: string;
  lastErrorStatus?: number;
  lastErrorRetryable?: boolean;
  retryAfterMs?: number;
  nextRetryAt?: string;
  quotaKind?: GeminiQuotaKind;
  retrySource?: GeminiRetrySource;
  quotaMetric?: string;
  consecutiveTransientErrors?: number;
  pausedReason?:
    | 'all_models_overloaded'
    | 'rate_limit_429'
    | 'daily_quota'
    | 'unknown_quota'
    | 'timeout_504'
    | 'transient_error';
  totalDurationMs: number;
  cacheHit?: boolean;
  modelUsed?: string;
  generationSource?: string;
  generationWarning?: string;
  gameId?: string;
  stageTimings?: Array<{
    batchIndex: number;
    requested: number;
    returnedRaw: number;
    acceptedValid: number;
    prepMs: number;
    aiMs: number;
    parseMs: number;
    validateMs: number;
    saveMs: number;
    totalMs: number;
    modelUsed: string;
    cacheHit?: boolean;
    error?: string;
  }>;
  createdAt?: string;
  updatedAt?: string;
}

export function buildSlimMaterialSnapshot(material?: LessonMaterial | null): any | undefined {
  if (!material || !material.id || !material.analysis) return undefined;
  return {
    id: material.id,
    grade: material.grade,
    lessonTitle: material.lessonTitle,
    sourceType: material.sourceType,
    manualText: material.manualText ? String(material.manualText).slice(0, 6000) : undefined,
    files: Array.isArray(material.files)
      ? material.files.map((f: any) => ({
          id: f.id,
          name: f.name,
          size: f.size,
          mimeType: f.mimeType,
          extractedText: f.extractedText ? String(f.extractedText).slice(0, 6000) : undefined,
        }))
      : [],
    analysis: material.analysis,
  };
}

export async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) {
    const err = new Error('Đã hủy tác vụ.');
    err.name = 'AbortError';
    throw err;
  }
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      const err = new Error('Đã hủy tác vụ.');
      err.name = 'AbortError';
      reject(err);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function isTransientRetryableHttp(status?: number, retryableFlag?: boolean): boolean {
  if (typeof status === 'number' && [400, 401, 403, 404, 409].includes(status)) {
    return false;
  }
  if (typeof retryableFlag === 'boolean') return retryableFlag;
  if (typeof status === 'number' && [429, 500, 502, 503, 504].includes(status)) {
    return true;
  }
  // Network error with no status
  return status === undefined;
}

export function formatFriendlyGenerationError(status?: number, serverMessage?: string): string {
  if (serverMessage && serverMessage.trim().length > 0) return serverMessage;
  switch (status) {
    case 400:
      return 'Yêu cầu chưa hợp lệ (Mã 400). Vui lòng kiểm tra lại tài liệu nguồn và số lượng câu hỏi.';
    case 401:
      return 'Phiên đăng nhập giáo viên đã hết hạn (Mã 401). Vui lòng đăng nhập lại Google để tiếp tục.';
    case 403:
      return 'Tài khoản hiện tại không có quyền thực hiện thao tác này (Mã 403).';
    case 429:
      return 'Dịch vụ Gemini AI đang chạm giới hạn tốc độ (Mã 429). Vui lòng đợi khoảng 15–30 giây rồi bấm Tiếp tục.';
    case 500:
      return 'Máy chủ gặp lỗi tạm thời (Mã 500). Các mục đã tạo vẫn được lưu an toàn — bấm Tiếp tục để hoàn thành.';
    case 503:
      return 'Dịch vụ Gemini AI đang quá tải tạm thời (Mã 503). Bấm Tiếp tục sau vài giây.';
    case 504:
      return 'Lô câu hỏi phản hồi quá lâu (Mã 504 Timeout). Hệ thống sẽ tự động chia lô nhỏ hơn (3 câu) — các câu đã tạo vẫn được giữ nguyên.';
    default:
      return 'Có sự cố kết nối tạm thời. Các câu hỏi đã tạo vẫn được lưu an toàn — Thầy/Cô có thể bấm Tiếp tục.';
  }
}

/**
 * Safely parse JSON response from API.
 * Validates Content-Type and HTTP status before attempting JSON parse,
 * providing accurate Vietnamese error messages without failing with 'Unexpected token <'.
 */
export async function safeFetchJson<T = any>(
  url: string,
  options: RequestInit,
  customFallbackError = 'Không kết nối được dịch vụ phân tích bài học. Vui lòng kiểm tra máy chủ hoặc cấu hình API.'
): Promise<T> {
  let res: Response;
  try {
    res = await fetchWithTeacherAuth(url, options);
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    throw new Error('Không thể kết nối đến máy chủ. Vui lòng kiểm tra mạng hoặc khởi động lại ứng dụng.');
  }

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');

  // Handle specific HTTP error status codes first (Requirement 9)
  if (!res.ok) {
    if (res.status === 429) {
      if (isJson) {
        try {
          const errJson = await res.json();
          if (errJson?.error) throw new Error(errJson.error);
        } catch (parseErr: any) {
          if (parseErr?.message && !parseErr.message.includes('JSON')) throw parseErr;
        }
      }
      throw new Error('Dịch vụ Gemini AI trả về mã 429 (chạm giới hạn tốc độ hoặc hạn mức). Vui lòng kiểm tra trạng thái API trước khi thử lại.');
    }
    if (res.status === 401 || res.status === 403) {
      if (isJson) {
        try {
          const errJson = await res.json();
          if (errJson?.error) throw new Error(errJson.error);
        } catch (parseErr: any) {
          if (parseErr?.message && !parseErr.message.includes('JSON')) throw parseErr;
        }
      }
      throw new Error(
        res.status === 401
          ? 'Phiên đăng nhập Giáo viên đã hết hạn hoặc bị thu hồi (Mã 401). Vui lòng đăng nhập lại bằng Google.'
          : 'Tài khoản hiện tại không có quyền thực hiện thao tác Giáo viên này (Mã 403).'
      );
    }
    if (res.status === 502) {
      throw new Error('Phản hồi từ AI chưa đúng định dạng JSON (Mã 502). Vui lòng nhấn Thử lại.');
    }
    if (res.status === 503) {
      throw new Error('Dịch vụ Gemini AI hiện đang quá tải tạm thời (Mã 503 High Demand). Vui lòng thử lại sau vài giây.');
    }
    if (res.status === 504) {
      throw new Error('Thời gian phản hồi từ máy chủ quá lâu (Mã 504 Timeout). Vui lòng thử lại hoặc giảm bớt số lượng câu hỏi.');
    }

    if (!isJson) {
      // Received HTML or other non-JSON content (Requirement 8)
      throw new Error('Không kết nối được dịch vụ phân tích bài học. Vui lòng kiểm tra máy chủ hoặc cấu hình API.');
    }

    // Try parsing JSON error message returned by server
    try {
      const errData = await res.json();
      throw new Error(errData.error || errData.message || customFallbackError);
    } catch (e: any) {
      if (e.message && !e.message.includes('Unexpected token') && !e.message.includes('is not valid JSON')) {
        throw e;
      }
      throw new Error('Không kết nối được dịch vụ phân tích bài học. Vui lòng kiểm tra máy chủ hoặc cấu hình API.');
    }
  }

  // Response is ok (200), verify it is JSON and not HTML (e.g. SPA fallback index.html) (Requirement 7 & 8)
  if (!isJson) {
    throw new Error('Không kết nối được dịch vụ phân tích bài học. Vui lòng kiểm tra máy chủ hoặc cấu hình API.');
  }

  try {
    return await res.json();
  } catch {
    throw new Error('Không kết nối được dịch vụ phân tích bài học. Vui lòng kiểm tra máy chủ hoặc cấu hình API.');
  }
}

async function safeFetchJsonWithTimeout<T = any>(
  url: string,
  options: RequestInit,
  opts: {
    timeoutMs?: number;
    externalSignal?: AbortSignal;
    fallbackError: string;
    timeoutError: string;
  }
): Promise<T> {
  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? 45000;
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (opts.externalSignal) {
    if (opts.externalSignal.aborted) {
      const abortErr = new Error('Đã hủy yêu cầu.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    opts.externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await safeFetchJson<T>(url, { ...options, signal: controller.signal }, opts.fallbackError);
  } catch (err: any) {
    if (timedOut) {
      throw new Error(opts.timeoutError);
    }
    if (err?.name === 'AbortError' || controller.signal.aborted) {
      const abortErr = new Error('Đã hủy yêu cầu.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    throw err;
  } finally {
    clearTimeout(timeoutHandle);
    if (opts.externalSignal) {
      opts.externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function makeAbortError(message = 'Đã hủy phân tích tài liệu.'): Error {
  const abortErr = new Error(message);
  abortErr.name = 'AbortError';
  return abortErr;
}

async function fetchJsonWithAbort(
  url: string,
  options: RequestInit,
  opts: { timeoutMs: number; externalSignal?: AbortSignal }
): Promise<{ res: Response; data: any; isJson: boolean }> {
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (opts.externalSignal) {
    if (opts.externalSignal.aborted) throw makeAbortError();
    opts.externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, opts.timeoutMs);

  try {
    const res = await fetchWithTeacherAuth(url, { ...options, signal: controller.signal });
    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const data = isJson ? await res.json().catch(() => null) : null;
    return { res, data, isJson };
  } catch (err: any) {
    if (timedOut) {
      throw new MaterialAnalysisError(
        `Thời gian phản hồi từ máy chủ AI quá lâu (${Math.round(opts.timeoutMs / 1000)} giây).`,
        { status: 504, retryable: true }
      );
    }
    if (err?.name === 'AbortError' || controller.signal.aborted) {
      throw makeAbortError();
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (opts.externalSignal) {
      opts.externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export class MaterialService {
  // Lightweight cache lookup by SHA-256 contentHash (avoids re-uploading multi-MB files)
  static async checkMaterialCache(params: {
    contentHash: string;
    grade: GradeLevel | string;
    lessonTitle: string;
    signal?: AbortSignal;
  }): Promise<{
    hit: boolean;
    material?: LessonMaterial;
    analysis?: MaterialAnalysisResult;
  }> {
    if (!params.contentHash) return { hit: false };
    try {
      const res = await fetchWithTeacherAuth('/api/materials/check-cache', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contentHash: params.contentHash,
          grade: params.grade,
          lessonTitle: params.lessonTitle,
        }),
        signal: params.signal,
      });
      if (!res.ok) return { hit: false };
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return { hit: false };
      const data = await res.json();
      if (data?.hit && data.material && data.analysis) {
        return { hit: true, material: data.material, analysis: data.analysis };
      }
      return { hit: false };
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err;
      return { hit: false };
    }
  }

  // Create a durable chunked material analysis job (Vercel-compatible)
  static async createMaterialAnalysisJob(
    payload: AnalyzePayload,
    opts?: { signal?: AbortSignal; timeoutMs?: number }
  ): Promise<{
    cacheHit: boolean;
    useFastSingleShot?: boolean;
    job?: MaterialAnalysisJobClient;
    material?: LessonMaterial;
    analysis?: MaterialAnalysisResult;
  }> {
    try {
      const { res, data } = await fetchJsonWithAbort(
        '/api/materials/analyze-jobs',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        { timeoutMs: opts?.timeoutMs ?? 45000, externalSignal: opts?.signal }
      );
      if (!res.ok || !data?.success) {
        throw new MaterialAnalysisError(
          data?.error || `Không thể trích xuất và khởi tạo tác vụ đọc tài liệu (HTTP ${res.status}).`,
          {
            failedStage: (data?.failedStage as AnalysisStageKey) || 'extracting',
            retryable: data?.retryable ?? res.status >= 500,
            status: res.status,
          }
        );
      }
      return {
        cacheHit: Boolean(data.cacheHit),
        useFastSingleShot: Boolean(data.useFastSingleShot),
        job: data.job,
        material: data.material,
        analysis: data.analysis,
      };
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err;
      if (err instanceof MaterialAnalysisError) {
        if (!err.failedStage) err.failedStage = 'extracting';
        throw err;
      }
      throw new MaterialAnalysisError(err?.message || 'Không thể đọc và trích xuất tài liệu nguồn.', {
        failedStage: 'extracting',
        retryable: true,
      });
    }
  }

  static async getAiQuotaStatus(opts?: { signal?: AbortSignal }): Promise<AiQuotaStatusSnapshot> {
    const { res, data } = await fetchJsonWithAbort(
      '/api/ai/quota-status',
      { method: 'GET' },
      { timeoutMs: 8000, externalSignal: opts?.signal }
    );
    if (!res.ok || !data?.success) {
      throw new Error(data?.error || 'Không thể kiểm tra trạng thái hạn mức API trên máy chủ.');
    }
    return data as AiQuotaStatusSnapshot;
  }

  static async saveManualChunkContent(
    jobId: string,
    chunkIndex: number,
    content: {
      knowledgeItems: string[];
      outcomeItems: string[];
      themeItems: string[];
      visualNotes: string[];
      summaryPoints: string[];
      teacherNote?: string;
    },
    opts?: { jobSnapshot?: any; signal?: AbortSignal }
  ): Promise<{
    done: boolean;
    chunkIndex: number;
    geminiCallsUsed: number;
    job: MaterialAnalysisJobClient;
  }> {
    const { res, data } = await fetchJsonWithAbort(
      `/api/materials/analyze-jobs/${encodeURIComponent(jobId)}/chunks/${chunkIndex}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...content,
          ...(opts?.jobSnapshot ? { jobSnapshot: opts.jobSnapshot } : {}),
        }),
      },
      { timeoutMs: 15000, externalSignal: opts?.signal }
    );
    if (!res.ok || !data?.success || !data?.job) {
      throw new MaterialAnalysisError(data?.error || 'Không thể lưu nội dung bổ sung thủ công.', {
        failedStage: 'analyzing',
        retryable: res.status >= 500,
        jobId,
        status: res.status,
        code: data?.code,
        job: data?.job,
      });
    }
    return {
      done: Boolean(data.done),
      chunkIndex: Number(data.chunkIndex ?? chunkIndex),
      geminiCallsUsed: Number(data.geminiCallsUsed ?? 0),
      job: data.job,
    };
  }

  static async inspectMaterialAnalysisJob(
    jobId: string,
    opts?: { signal?: AbortSignal }
  ): Promise<InspectMaterialJobResult> {
    if (!jobId) {
      return { state: 'not_found', message: 'Không có mã tác vụ phân tích.' };
    }
    try {
      const { res, data } = await fetchJsonWithAbort(
        `/api/materials/analyze-jobs/${encodeURIComponent(jobId)}`,
        { method: 'GET' },
        { timeoutMs: 12000, externalSignal: opts?.signal }
      );
      if (res.status === 404) {
        return {
          state: 'not_found',
          message:
            data?.error ||
            'Tác vụ phân tích cũ không còn tồn tại trên máy chủ (có thể đã hết hạn hoặc máy chủ đã khởi động lại).',
        };
      }
      if (res.status === 401 || res.status === 403) {
        return {
          state: 'auth_error',
          status: res.status,
          message:
            res.status === 401
              ? 'Phiên đăng nhập Giáo viên đã hết hạn (Mã 401). Vui lòng đăng nhập lại Google để kiểm tra và tiếp tục tác vụ cũ.'
              : 'Tài khoản hiện tại không có quyền truy cập tác vụ phân tích này (Mã 403).',
        };
      }
      if (!res.ok || !data?.success || !data?.job) {
        return {
          state: 'network_error',
          status: res.status,
          message:
            data?.error ||
            `Không thể kiểm tra tiến độ tác vụ cũ trên máy chủ (HTTP ${res.status}). Chưa tạo tác vụ mới.`,
        };
      }
      return {
        state: 'found',
        job: data.job,
        material: data.material,
        analysis: data.analysis,
        reclaimedStale: Boolean(data.reclaimedStale),
      };
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err;
      return {
        state: 'network_error',
        status: err instanceof MaterialAnalysisError ? err.status : undefined,
        message:
          err?.message ||
          'Lỗi kết nối mạng khi kiểm tra tác vụ cũ. Chưa tạo tác vụ mới để giữ nguyên tiến độ.',
      };
    }
  }

  static async getMaterialAnalysisJob(
    jobId: string,
    opts?: { signal?: AbortSignal }
  ): Promise<{
    job: MaterialAnalysisJobClient;
    material?: LessonMaterial;
    analysis?: MaterialAnalysisResult;
  } | null> {
    const inspected = await this.inspectMaterialAnalysisJob(jobId, opts);
    if (inspected.state !== 'found') return null;
    return {
      job: inspected.job,
      material: inspected.material,
      analysis: inspected.analysis,
    };
  }

  static async runMaterialAnalysisNextChunk(
    jobId: string,
    opts?: { chunkIndex?: number; signal?: AbortSignal; timeoutMs?: number }
  ): Promise<{
    done: boolean;
    chunkIndex?: number;
    job: MaterialAnalysisJobClient;
  }> {
    try {
      const { res, data } = await fetchJsonWithAbort(
        `/api/materials/analyze-jobs/${encodeURIComponent(jobId)}/next-chunk`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            typeof opts?.chunkIndex === 'number' ? { chunkIndex: opts.chunkIndex } : {}
          ),
        },
        { timeoutMs: opts?.timeoutMs ?? 48000, externalSignal: opts?.signal }
      );
      if (!res.ok || !data?.success) {
        const fallbackMsg =
          res.status === 429
            ? 'Dịch vụ Gemini AI đang vượt hạn mức (Mã 429). Vui lòng đợi ít giây rồi nhấn Thử lại phần lỗi.'
            : res.status === 503
              ? 'Dịch vụ Gemini AI đang quá tải tạm thời (Mã 503). Nhấn Thử lại để tiếp tục phần bị gián đoạn.'
              : res.status === 504
                ? 'Thời gian phản hồi từ máy chủ AI quá lâu (Mã 504 Timeout). Các phần đã hoàn tất vẫn được giữ an toàn — nhấn Thử lại để hệ thống tự nén nhẹ hoặc chia vùng ảnh.'
                : res.status === 409 && data?.code === 'CHUNK_LOCKED'
                  ? 'Phần tài liệu này đang được xử lý bởi một yêu cầu khác. Vui lòng chờ giây lát.'
                  : res.status === 401 || res.status === 403
                    ? 'Phiên đăng nhập Giáo viên không hợp lệ (Mã 401/403). Vui lòng đăng nhập lại Google.'
                    : data?.error || `Lỗi phân tích phần tài liệu (HTTP ${res.status}).`;
        throw new MaterialAnalysisError(data?.error || fallbackMsg, {
          failedStage: (data?.failedStage as AnalysisStageKey) || 'analyzing',
          retryable:
            data?.retryable ??
            (res.status === 503 ||
              res.status === 504 ||
              res.status === 502 ||
              (res.status === 409 && data?.code === 'CHUNK_LOCKED')),
          jobId,
          status: res.status,
          code: data?.code,
          quotaKind: data?.quotaKind,
          retrySource: data?.retrySource,
          quotaMetric: data?.quotaMetric,
          retryAfterMs: typeof data?.retryAfterMs === 'number' ? data.retryAfterMs : undefined,
          nextRetryAt: data?.nextRetryAt,
          job: data?.job,
        });
      }
      return {
        done: Boolean(data.done),
        chunkIndex: data.chunkIndex,
        job: data.job,
      };
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err;
      if (err instanceof MaterialAnalysisError) {
        if (!err.failedStage) err.failedStage = 'analyzing';
        if (!err.jobId) err.jobId = jobId;
        throw err;
      }
      throw new MaterialAnalysisError(err?.message || 'Lỗi kết nối khi phân tích phần tài liệu.', {
        failedStage: 'analyzing',
        retryable: true,
        jobId,
      });
    }
  }

  static async finalizeMaterialAnalysisJob(
    jobId: string,
    opts?: { signal?: AbortSignal; timeoutMs?: number; jobSnapshot?: any }
  ): Promise<{
    material: LessonMaterial;
    analysis: MaterialAnalysisResult;
    job: MaterialAnalysisJobClient;
  }> {
    try {
      const { res, data } = await fetchJsonWithAbort(
        `/api/materials/analyze-jobs/${encodeURIComponent(jobId)}/finalize`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(opts?.jobSnapshot ? { jobSnapshot: opts.jobSnapshot } : {}),
        },
        { timeoutMs: opts?.timeoutMs ?? 25000, externalSignal: opts?.signal }
      );
      if (!res.ok || !data?.success || !data?.material || !data?.analysis) {
        throw new MaterialAnalysisError(
          data?.error || 'Không thể tổng hợp và kiểm tra nhất quán 4 khung nội dung.',
          {
            failedStage: (data?.failedStage as AnalysisStageKey) || 'verifying',
            retryable: res.status >= 500,
            jobId,
            status: res.status,
            job: data?.job,
          }
        );
      }
      return {
        material: data.material,
        analysis: data.analysis,
        job: data.job,
      };
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err;
      if (err instanceof MaterialAnalysisError) {
        if (!err.failedStage) err.failedStage = 'verifying';
        if (!err.jobId) err.jobId = jobId;
        throw err;
      }
      throw new MaterialAnalysisError(err?.message || 'Lỗi kiểm tra nhất quán 4 khung nội dung.', {
        failedStage: 'verifying',
        retryable: true,
        jobId,
      });
    }
  }

  static async cancelMaterialAnalysisJob(jobId: string): Promise<void> {
    if (!jobId) return;
    try {
      await fetchWithTeacherAuth(`/api/materials/analyze-jobs/${encodeURIComponent(jobId)}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
    } catch {
      // Non-fatal
    }
  }

  // End-to-end 6-stage resumable analysis (saves every valid chunk, retries ONLY failed chunk)
  static async analyzeMaterialResumable(
    payload: AnalyzePayload,
    options?: {
      signal?: AbortSignal;
      resumeJobId?: string | null;
      onStage?: (evt: AnalysisStageEvent) => void;
      onJobUpdated?: (job: MaterialAnalysisJobClient) => void;
    }
  ): Promise<{
    material: LessonMaterial;
    analysis: MaterialAnalysisResult;
    cacheHit: boolean;
    job?: MaterialAnalysisJobClient;
  }> {
    const startedAt = Date.now();
    const emit = (
      stage: AnalysisStageKey,
      message: string,
      detail?: string,
      chunkProgress?: AnalysisChunkProgress
    ) => {
      options?.onStage?.({
        stage,
        message,
        detail,
        elapsedMs: Date.now() - startedAt,
        chunkProgress,
      });
    };

    let job: MaterialAnalysisJobClient | undefined;

    // Resume existing job STRICTLY without silently creating a duplicate new job!
    if (options?.resumeJobId) {
      emit('reading', 'Đang xác minh tiến độ tác vụ trước đó...', `Tác vụ: ${options.resumeJobId}`);
      const inspected = await this.inspectMaterialAnalysisJob(options.resumeJobId, {
        signal: options.signal,
      });

      if (inspected.state === 'auth_error') {
        throw new MaterialAnalysisError(inspected.message, {
          failedStage: 'reading',
          retryable: false,
          jobId: options.resumeJobId,
          status: inspected.status,
          code: 'AUTH_ERROR',
        });
      }
      if (inspected.state === 'network_error') {
        throw new MaterialAnalysisError(inspected.message, {
          failedStage: 'reading',
          retryable: true,
          jobId: options.resumeJobId,
          status: inspected.status,
          code: 'NETWORK_ERROR',
        });
      }
      if (inspected.state === 'not_found') {
        throw new MaterialAnalysisError(inspected.message, {
          failedStage: 'reading',
          retryable: false,
          jobId: options.resumeJobId,
          status: 404,
          code: 'JOB_NOT_FOUND',
        });
      }
      if (inspected.job.status === 'cancelled') {
        throw new MaterialAnalysisError(
          'Tác vụ phân tích trước đã bị hủy. Vui lòng nhấn "Phân tích" để bắt đầu lại nếu cần.',
          {
            failedStage: 'reading',
            retryable: false,
            jobId: options.resumeJobId,
            status: 409,
            code: 'JOB_CANCELLED',
            job: inspected.job,
          }
        );
      }
      if (inspected.job.status === 'completed' && inspected.material && inspected.analysis) {
        emit('completed', 'Đã hoàn thành phân tích tài liệu nguồn!');
        return {
          material: inspected.material,
          analysis: inspected.analysis,
          cacheHit: true,
          job: inspected.job,
        };
      }
      job = inspected.job;
      options.onJobUpdated?.(job);
    }

    if (!job) {
      emit(
        'reading',
        'Đang đọc tài liệu nguồn...',
        payload.sourceType === 'upload'
          ? `Tải và kiểm tra ${payload.files?.length || 0} tệp`
          : 'Chuẩn bị văn bản bài học'
      );
      emit(
        'extracting',
        'Đang trích xuất văn bản và hình ảnh...',
        payload.forcePdfOcr
          ? 'Ưu tiên chữ trực tiếp + OCR chọn lọc trang sơ đồ/hình ảnh'
          : 'Ưu tiên trích xuất chữ trực tiếp, chỉ OCR trang thiếu chữ hoặc có sơ đồ'
      );

      const created = await this.createMaterialAnalysisJob(payload, { signal: options?.signal });
      if (created.cacheHit && created.material && created.analysis) {
        emit('detecting', 'Tìm thấy bản phân tích hợp lệ trong bộ nhớ đệm', 'Không cần gọi lại AI');
        emit('verifying', 'Đã kiểm tra dữ liệu lưu trữ hợp lệ');
        emit('completed', 'Hoàn thành! Tái sử dụng kết quả đã phân tích.');
        return {
          material: created.material,
          analysis: created.analysis,
          cacheHit: true,
        };
      }
      if (!created.job) {
        throw new MaterialAnalysisError('Máy chủ không khởi tạo được tác vụ phân tích tài liệu.', {
          failedStage: 'extracting',
          retryable: true,
        });
      }
      job = created.job;
      options?.onJobUpdated?.(job);
    }

    // Stage 3: Detection summary
    const methodLabel =
      job.extractionMethod === 'direct_text'
        ? 'Trích xuất văn bản PDF trực tiếp'
        : job.extractionMethod === 'hybrid_pdf'
          ? `PDF kết hợp OCR chọn lọc (${job.ocrPages.length} trang)`
          : job.extractionMethod === 'word_text'
            ? 'Trích xuất văn bản Word trực tiếp'
            : job.extractionMethod === 'vision_ocr'
              ? 'OCR hình ảnh / PDF quét'
              : 'Văn bản dán trực tiếp';
    emit(
      'detecting',
      'Đang nhận diện khối lớp, số bài và tên bài học...',
      `${methodLabel} • ${job.totalPages} trang • ${job.chunksTotal} phần`
    );

    // Stage 4: Run only incomplete chunks sequentially (safe for Vercel & preserves every valid chunk)
    let safetyCounter = 0;
    const maxIterations = Math.max(2, job.chunksTotal + 3);
    while (job.chunks.some((c) => c.status !== 'completed') && safetyCounter < maxIterations) {
      safetyCounter++;
      const nextChunk =
        job.chunks.find((c) => c.status === 'failed') ||
        job.chunks.find((c) => c.status === 'pending') ||
        job.chunks.find((c) => c.status !== 'completed');
      if (!nextChunk) break;

      const completedCount = job.chunks.filter((c) => c.status === 'completed').length;
      const adaptiveLabel =
        (nextChunk.adaptiveStage || 0) === 1
          ? ' (nén nhẹ ảnh thích ứng)'
          : (nextChunk.adaptiveStage || 0) >= 2
            ? ' (chia vùng ảnh/sơ đồ thích ứng)'
            : '';
      emit(
        'analyzing',
        job.chunksTotal > 1
          ? `Đang phân tích 4 khung nội dung (${completedCount + 1}/${job.chunksTotal})${adaptiveLabel}...`
          : `Đang phân tích 4 khung nội dung${adaptiveLabel}...`,
        nextChunk.label,
        {
          completed: completedCount,
          total: job.chunksTotal,
          currentLabel: nextChunk.label,
        }
      );

      const step = await this.runMaterialAnalysisNextChunk(job.id, {
        chunkIndex: nextChunk.index,
        signal: options?.signal,
      });
      job = step.job;
      options?.onJobUpdated?.(job);

      const doneNow = job.chunks.filter((c) => c.status === 'completed').length;
      emit(
        'analyzing',
        job.chunksTotal > 1
          ? `Đã lưu an toàn ${doneNow}/${job.chunksTotal} phần tài liệu`
          : 'Đã trích xuất xong 4 khung nội dung',
        nextChunk.label,
        {
          completed: doneNow,
          total: job.chunksTotal,
          currentLabel: nextChunk.label,
        }
      );
    }

    // Stage 5: Deterministic merge + consistency verification
    emit(
      'verifying',
      'Đang kiểm tra tính nhất quán 4 khung nội dung...',
      job.chunksTotal > 1 ? `Hợp nhất ${job.chunksTotal} phần theo thứ tự trang` : 'Kiểm tra K – Y – C – Tóm tắt'
    );
    const finalized = await this.finalizeMaterialAnalysisJob(job.id, {
      signal: options?.signal,
    });
    options?.onJobUpdated?.(finalized.job);

    // Stage 6: Completed
    emit(
      'completed',
      'Hoàn thành phân tích tài liệu nguồn!',
      `Tổng thời gian: ${((Date.now() - startedAt) / 1000).toFixed(1)}s • ${methodLabel}`
    );

    return {
      material: finalized.material,
      analysis: finalized.analysis,
      cacheHit: false,
      job: finalized.job,
    };
  }

  // Analyze source material with real-time SSE stages, hard timeout, and AbortSignal support
  static async analyzeMaterialStream(
    payload: AnalyzePayload,
    options?: {
      signal?: AbortSignal;
      timeoutMs?: number;
      onStage?: (evt: AnalysisStageEvent) => void;
    }
  ): Promise<{
    material: LessonMaterial;
    analysis: MaterialAnalysisResult;
    cacheHit?: boolean;
  }> {
    const controller = new AbortController();
    const externalSignal = options?.signal;
    const timeoutMs = options?.timeoutMs ?? 55000;
    let timedOut = false;
    let lastStage: AnalysisStageKey = 'reading';

    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        const abortErr = new Error('Đã hủy phân tích tài liệu.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }

    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const headers = await getTeacherAuthHeaders({
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      });

      const res = await fetch('/api/materials/analyze', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      const contentType = res.headers.get('content-type') || '';

      // Non-SSE response (HTTP error or JSON fallback)
      if (!contentType.includes('text/event-stream')) {
        if (!res.ok) {
          if (contentType.includes('application/json')) {
            const errJson = await res.json().catch(() => null);
            throw new MaterialAnalysisError(
              errJson?.error || 'Không thể đọc hiểu và phân tích bài học.',
              {
                failedStage: (errJson?.failedStage as AnalysisStageKey) || lastStage,
                retryable: errJson?.retryable ?? res.status >= 500,
                status: res.status,
              }
            );
          }
          if (res.status === 429) {
            throw new MaterialAnalysisError('Dịch vụ Gemini AI trả về mã 429 (chạm giới hạn tốc độ hoặc hạn mức). Vui lòng kiểm tra trạng thái API trước khi thử lại.', { failedStage: lastStage, retryable: false, status: 429, quotaKind: 'unknown_quota', retrySource: 'unknown' });
          }
          if (res.status === 401 || res.status === 403) {
            throw new MaterialAnalysisError('Lỗi xác thực hoặc không có quyền truy cập dịch vụ phân tích (Mã 401/403). Vui lòng đăng nhập lại tài khoản Giáo viên.', { failedStage: lastStage, retryable: false, status: res.status });
          }
          if (res.status === 503) {
            throw new MaterialAnalysisError('Dịch vụ Gemini AI hiện đang quá tải tạm thời (Mã 503). Vui lòng nhấn Thử lại sau vài giây.', { failedStage: lastStage, retryable: true, status: 503 });
          }
          if (res.status === 504) {
            throw new MaterialAnalysisError('Thời gian phản hồi từ máy chủ AI quá lâu (Mã 504 Timeout). Vui lòng thử lại.', { failedStage: lastStage, retryable: true, status: 504 });
          }
          throw new MaterialAnalysisError('Không kết nối được dịch vụ phân tích bài học. Vui lòng kiểm tra máy chủ.', { failedStage: lastStage, retryable: true, status: res.status });
        }

        if (!contentType.includes('application/json')) {
          throw new MaterialAnalysisError('Không kết nối được dịch vụ phân tích bài học. Vui lòng kiểm tra máy chủ.', { failedStage: lastStage, retryable: true });
        }
        const data = await res.json();
        if (!data?.material || !data?.analysis) {
          throw new MaterialAnalysisError(data?.error || 'Không nhận được kết quả phân tích hợp lệ từ máy chủ.', { failedStage: (data?.failedStage as AnalysisStageKey) || 'verifying', retryable: true });
        }
        return {
          material: data.material,
          analysis: data.analysis,
          cacheHit: Boolean(data.cacheHit),
        };
      }

      // Parse SSE stream incrementally
      if (!res.body) {
        throw new MaterialAnalysisError('Trình duyệt không hỗ trợ luồng tiến trình phản hồi từ máy chủ.', { failedStage: lastStage, retryable: false });
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let finalPayload: { material: LessonMaterial; analysis: MaterialAnalysisResult; cacheHit?: boolean } | null = null;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundary = buffer.indexOf('\n\n');
        while (boundary !== -1) {
          const rawEvent = buffer.slice(0, boundary).trim();
          buffer = buffer.slice(boundary + 2);
          boundary = buffer.indexOf('\n\n');

          if (!rawEvent) continue;
          let eventName = 'message';
          const dataLines: string[] = [];

          for (const line of rawEvent.split('\n')) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }

          if (dataLines.length === 0) continue;
          let parsedData: any = null;
          try {
            parsedData = JSON.parse(dataLines.join('\n'));
          } catch {
            continue;
          }

          if (eventName === 'stage') {
            if (parsedData?.stage) {
              lastStage = parsedData.stage as AnalysisStageKey;
            }
            options?.onStage?.(parsedData as AnalysisStageEvent);
          } else if (eventName === 'error') {
            throw new MaterialAnalysisError(
              parsedData?.error || 'Không thể đọc hiểu và phân tích bài học.',
              {
                failedStage: (parsedData?.failedStage as AnalysisStageKey) || lastStage,
                retryable: parsedData?.retryable ?? true,
                status: parsedData?.status,
              }
            );
          } else if (eventName === 'complete') {
            if (parsedData?.material && parsedData?.analysis) {
              finalPayload = {
                material: parsedData.material,
                analysis: parsedData.analysis,
                cacheHit: Boolean(parsedData.cacheHit),
              };
            }
          }
        }
      }

      if (!finalPayload) {
        throw new MaterialAnalysisError('Kết nối phân tích bị gián đoạn trước khi hoàn tất. Vui lòng nhấn Thử lại.', {
          failedStage: lastStage,
          retryable: true,
        });
      }

      return finalPayload;
    } catch (err: any) {
      if (timedOut) {
        throw new MaterialAnalysisError(
          `Quá thời gian chờ phân tích tài liệu (${Math.round(timeoutMs / 1000)} giây). Vui lòng thử lại hoặc tách nhỏ tệp tài liệu.`,
          { failedStage: lastStage, retryable: true, status: 504 }
        );
      }
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        const abortErr = new Error('Đã hủy phân tích tài liệu.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      throw err;
    } finally {
      clearTimeout(timeoutHandle);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  // Analyze source material (standard JSON wrapper kept for compatibility)
  static async analyzeMaterial(payload: AnalyzePayload): Promise<{
    material: LessonMaterial;
    analysis: MaterialAnalysisResult;
  }> {
    return this.analyzeMaterialStream(payload);
  }

  // Get all materials saved in library with explicit error status (never swallows failures silently)
  static async getMaterialsResult(filter?: { grade?: string; lessonTitle?: string }): Promise<{
    ok: boolean;
    materials: LessonMaterial[];
    error?: string;
    status?: number;
    errorKind?: 'auth_error' | 'network_error' | 'server_error';
  }> {
    const query = new URLSearchParams();
    if (filter?.grade) query.append('grade', filter.grade);
    if (filter?.lessonTitle) query.append('lessonTitle', filter.lessonTitle);

    try {
      const headers = await getTeacherAuthHeaders();
      const data = await safeFetchJson<{ materials?: LessonMaterial[] }>(
        `/api/materials?${query.toString()}`,
        { method: 'GET', headers },
        'Không thể tải danh sách tài liệu'
      );
      return { ok: true, materials: Array.isArray(data.materials) ? data.materials : [] };
    } catch (e: any) {
      const status = Number(e?.status || 0);
      const msg = String(e?.message || 'Không thể tải danh sách tài liệu.');
      const errorKind: 'auth_error' | 'network_error' | 'server_error' =
        status === 401 || status === 403 || msg.toLowerCase().includes('đăng nhập')
          ? 'auth_error'
          : status >= 500
          ? 'server_error'
          : 'network_error';
      console.warn('Error fetching materials:', e);
      return { ok: false, materials: [], error: msg, status: status || undefined, errorKind };
    }
  }

  // Get all materials saved in library (legacy wrapper)
  static async getMaterials(filter?: { grade?: string; lessonTitle?: string }): Promise<LessonMaterial[]> {
    const res = await this.getMaterialsResult(filter);
    return res.materials;
  }

  // Confirm material by teacher (strictly bound to grade, lessonTitle, lessonId, materialId, analysisVersion)
  static async confirmMaterial(
    materialId: string,
    binding?: {
      grade?: string;
      lessonTitle?: string;
      lessonId?: string;
      analysisVersion?: string;
    }
  ): Promise<{
    ok: boolean;
    error?: string;
    material?: LessonMaterial;
  }> {
    try {
      const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
      const data = await safeFetchJson<{ success?: boolean; material?: LessonMaterial; error?: string }>(
        `/api/materials/${materialId}/confirm`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(binding || {}),
        },
        'Không thể xác nhận tài liệu trên máy chủ.'
      );
      if (!data?.success || !data?.material?.analysis?.isConfirmedByTeacher) {
        return {
          ok: false,
          error: data?.error || 'Máy chủ chưa xác nhận hợp lệ trạng thái tài liệu.',
        };
      }
      return { ok: true, material: data.material };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Không thể xác nhận tài liệu trên máy chủ.' };
    }
  }

  // Invalidate material confirmation when teacher changes source or re-edits inputs
  static async invalidateMaterial(materialId: string): Promise<void> {
    try {
      const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
      await fetch(`/api/materials/${materialId}/invalidate`, {
        method: 'POST',
        headers,
      });
    } catch {
      // Non-fatal
    }
  }

  // Sync material grade, book series, lesson number, and lesson title without losing the 4-frame analysis
  static async syncMaterialLesson(
    materialId: string,
    payload: {
      targetGrade: GradeLevel | string;
      targetLessonTitle: string;
      targetBookSeries?: string;
      targetLessonNumber?: string;
    }
  ): Promise<{
    ok: boolean;
    error?: string;
    material?: LessonMaterial;
    consistencyAudit?: { isConsistent: boolean; warnings: string[] };
  }> {
    try {
      const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
      const data = await safeFetchJson<{
        success?: boolean;
        material?: LessonMaterial;
        consistencyAudit?: { isConsistent: boolean; warnings: string[] };
        error?: string;
      }>(
        `/api/materials/${materialId}/sync-lesson`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        },
        'Không thể đồng bộ tài liệu sang bài học đã chọn.'
      );
      if (!data?.success || !data?.material) {
        return {
          ok: false,
          error: data?.error || 'Máy chủ chưa trả về dữ liệu tài liệu sau khi đồng bộ.',
        };
      }
      return {
        ok: true,
        material: data.material,
        consistencyAudit: data.consistencyAudit,
      };
    } catch (err: any) {
      return {
        ok: false,
        error: err?.message || 'Lỗi kết nối khi đồng bộ tài liệu nguồn.',
      };
    }
  }

  // Delete material from library
  static async deleteMaterial(materialId: string): Promise<boolean> {
    try {
      const headers = await getTeacherAuthHeaders();
      const res = await fetch(`/api/materials/${materialId}`, {
        method: 'DELETE',
        headers,
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  // Quality Assurance self-audit check
  static async auditQuality(opts: {
    content: any;
    grade: string;
    lessonTitle: string;
    materialId?: string;
    includeExtensionQuestions?: boolean;
  }): Promise<ContentQualityAuditReport> {
    try {
      const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
      const data = await safeFetchJson<{ report?: ContentQualityAuditReport }>(
        '/api/ai/audit-quality',
        {
          method: 'POST',
          headers,
          body: JSON.stringify(opts),
        },
        'Không thể thẩm định chất lượng nội dung'
      );

      if (data && data.report) {
        return data.report;
      }
    } catch (err) {
      console.warn('Quality audit fetch error:', err);
    }

    // Return unverified state when audit fails - ZERO fake 100-point reports
    return {
      score: 0,
      passedAllChecks: false,
      auditItems: [
        {
          id: 'c1',
          checkName: 'Thẩm định chất lượng từ tài liệu nguồn',
          passed: false,
          explanation: 'Chưa thể kết nối tới dịch vụ thẩm định hoặc tài liệu chưa được phân tích thành công.',
          evidence: 'Cần thẩm định lại từ tài liệu nguồn thực tế.',
        },
      ],
      checkedAt: new Date().toISOString(),
      verifiedBy: 'Chưa kiểm chứng (Lỗi kết nối thẩm định)',
    };
  }

  // Get lightweight Question Bank counts per bucket
  static async getQuestionBankSummary(params: {
    materialId: string;
    analysisVersion?: string;
    difficulty?: string;
    includeExtensionQuestions?: boolean;
  }): Promise<Record<string, number> | null> {
    if (!params.materialId) return null;
    try {
      const q = new URLSearchParams({ materialId: params.materialId });
      if (params.analysisVersion) q.set('analysisVersion', params.analysisVersion);
      if (params.difficulty) q.set('difficulty', params.difficulty);
      if (typeof params.includeExtensionQuestions === 'boolean') {
        q.set('includeExtensionQuestions', String(params.includeExtensionQuestions));
      }
      const headers = await getTeacherAuthHeaders();
      const data = await safeFetchJson<{ success?: boolean; counts?: Record<string, number> }>(
        `/api/question-bank/summary?${q.toString()}`,
        { method: 'GET', headers },
        'Không thể kiểm tra ngân hàng câu hỏi.'
      );
      return data?.counts || null;
    } catch {
      return null;
    }
  }

  // Generate worksheet from material (with Question Bank reuse, timeout, and AbortSignal)
  static async generateWorksheetFromMaterial(opts: {
    materialId: string;
    analysisVersion?: string;
    grade: string;
    lessonTitle: string;
    studentType?: string;
    exerciseCount?: number;
    formatDistribution?: any;
    cognitiveDistribution?: any;
    schoolName?: string;
    teacherName?: string;
    analysis?: MaterialAnalysisResult;
    includeExtensionQuestions?: boolean;
    forceRegenerate?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }) {
    const { signal, timeoutMs, ...bodyPayload } = opts;
    const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
    const data = await safeFetchJsonWithTimeout<{ worksheet?: any; error?: string; cacheHit?: boolean; source?: string }>(
      '/api/ai/worksheet-from-material',
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
      },
      {
        timeoutMs: timeoutMs ?? 50000,
        externalSignal: signal,
        fallbackError: 'Không thể tạo phiếu học tập từ tài liệu nguồn.',
        timeoutError: 'Quá thời gian chờ tạo phiếu học tập (50 giây). Vui lòng thử lại hoặc giảm số lượng câu.',
      }
    );

    if (data && data.worksheet) {
      const normalizedExercises = Array.isArray(data.worksheet.exercises)
        ? data.worksheet.exercises.map((ex: any, i: number) => normalizeWorksheetExercise(ex, i))
        : [];
      return {
        ...data.worksheet,
        exercises: normalizedExercises,
      };
    }
    throw new Error(data?.error || 'Không thể tạo phiếu học tập từ tài liệu nguồn.');
  }

  // Create durable worksheet generation job (supports instant Question Bank reuse + chunked resumable batches)
  static async createWorksheetJob(opts: {
    materialId: string;
    analysisVersion?: string;
    grade: string;
    lessonTitle: string;
    studentType?: string;
    exerciseCount?: number;
    formatDistribution?: any;
    cognitiveDistribution?: any;
    schoolName?: string;
    teacherName?: string;
    includeExtensionQuestions?: boolean;
    forceRegenerate?: boolean;
    materialSnapshot?: any;
    signal?: AbortSignal;
  }): Promise<{ job: WorksheetJobState; worksheet?: any; cacheHit?: boolean }> {
    const { signal, ...bodyPayload } = opts;
    const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
    const data = await safeFetchJsonWithTimeout<{
      success?: boolean;
      job?: WorksheetJobState;
      worksheet?: any;
      cacheHit?: boolean;
      error?: string;
    }>(
      '/api/ai/worksheet-jobs',
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
      },
      {
        timeoutMs: 15000,
        externalSignal: signal,
        fallbackError: 'Không thể khởi tạo tác vụ tạo phiếu học tập.',
        timeoutError: 'Quá thời gian khởi tạo tác vụ tạo phiếu học tập. Vui lòng thử lại.',
      }
    );
    if (!data?.job) {
      throw new Error(data?.error || 'Máy chủ không trả về thông tin tác vụ.');
    }
    const worksheet = data.worksheet
      ? {
          ...data.worksheet,
          exercises: Array.isArray(data.worksheet.exercises)
            ? data.worksheet.exercises.map((ex: any, i: number) => normalizeWorksheetExercise(ex, i))
            : [],
        }
      : undefined;
    return { job: data.job, worksheet, cacheHit: Boolean(data.cacheHit) };
  }

  // Retrieve saved worksheet generation job state (for reload recovery)
  static async getWorksheetJob(jobId: string): Promise<{ job: WorksheetJobState; worksheet?: any } | null> {
    if (!jobId) return null;
    try {
      const headers = await getTeacherAuthHeaders();
      const data = await safeFetchJson<{
        success?: boolean;
        job?: WorksheetJobState;
        worksheet?: any;
      }>(
        `/api/ai/worksheet-jobs/${encodeURIComponent(jobId)}`,
        { method: 'GET', headers },
        'Không thể kiểm tra tiến độ tác vụ.'
      );
      if (!data?.job) return null;
      const worksheet = data.worksheet
        ? {
            ...data.worksheet,
            exercises: Array.isArray(data.worksheet.exercises)
              ? data.worksheet.exercises.map((ex: any, i: number) => normalizeWorksheetExercise(ex, i))
              : [],
          }
        : undefined;
      return { job: data.job, worksheet };
    } catch {
      return null;
    }
  }

  // Execute a single batch step for a worksheet generation job (each step is fast, durable & Vercel-stateless-resumable)
  static async runWorksheetJobNextBatch(
    jobId: string,
    opts?: {
      signal?: AbortSignal;
      timeoutMs?: number;
      resumeJob?: WorksheetJobState;
      materialSnapshot?: any;
      forceSmallerBatch?: boolean;
    }
  ): Promise<{
    ok: boolean;
    job?: WorksheetJobState;
    worksheet?: any;
    error?: string;
    retryable?: boolean;
    status?: number;
    servicePaused?: boolean;
    allModelsOverloaded?: boolean;
    retryAfterMs?: number;
    nextRetryAt?: string;
    quotaKind?: GeminiQuotaKind;
    savedBankEntry?: any;
    savedMcqBankEntry?: any;
  }> {
    const controller = new AbortController();
    const timeoutMs = opts?.timeoutMs ?? 40000;
    let timedOut = false;

    const onExternalAbort = () => controller.abort();
    if (opts?.signal) {
      if (opts.signal.aborted) {
        const abortErr = new Error('Đã hủy tạo phiếu học tập.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      opts.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch(`/api/ai/worksheet-jobs/${encodeURIComponent(jobId)}/next-batch`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          resumeJob: opts?.resumeJob,
          materialSnapshot: opts?.materialSnapshot,
          forceSmallerBatch: Boolean(opts?.forceSmallerBatch),
        }),
        signal: controller.signal,
      });
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json().catch(() => ({})) : {};

      if (!res.ok || !data?.success) {
        const retryable = isTransientRetryableHttp(res.status, data?.retryable);
        return {
          ok: false,
          job: data?.job,
          error: formatFriendlyGenerationError(res.status, data?.error),
          retryable,
          status: res.status,
          servicePaused: Boolean(data?.servicePaused || data?.job?.status === 'paused_service' || res.status === 503),
          allModelsOverloaded: Boolean(data?.allModelsOverloaded),
          retryAfterMs: Number(data?.retryAfterMs || data?.job?.retryAfterMs || 0) || undefined,
          nextRetryAt: data?.nextRetryAt || data?.job?.nextRetryAt,
          quotaKind: data?.quotaKind || data?.job?.quotaKind,
        };
      }

      const worksheet = data.worksheet
        ? {
            ...data.worksheet,
            exercises: Array.isArray(data.worksheet.exercises)
              ? data.worksheet.exercises.map((ex: any, i: number) => normalizeWorksheetExercise(ex, i))
              : [],
          }
        : undefined;
      return {
        ok: true,
        job: data.job,
        worksheet,
        savedBankEntry: data.savedBankEntry,
        savedMcqBankEntry: data.savedMcqBankEntry,
      };
    } catch (err: any) {
      if (timedOut) {
        return {
          ok: false,
          error: formatFriendlyGenerationError(504),
          retryable: true,
          status: 504,
        };
      }
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        const abortErr = new Error('Đã hủy tạo phiếu học tập.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      return {
        ok: false,
        error: err?.message || 'Mất kết nối tới máy chủ. Các câu hỏi đã tạo vẫn được lưu — bấm Tiếp tục để hoàn thành.',
        retryable: true,
      };
    } finally {
      clearTimeout(timeoutHandle);
      if (opts?.signal) {
        opts.signal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  static async cancelWorksheetJob(jobId: string): Promise<void> {
    if (!jobId) return;
    try {
      const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
      await fetch(`/api/ai/worksheet-jobs/${encodeURIComponent(jobId)}/cancel`, {
        method: 'POST',
        headers,
      });
    } catch {
      // Non-fatal
    }
  }

  // --- Durable Game Generation Jobs (resumable across errors, reloads & Vercel cold starts) ---
  static async createGameJob(opts: {
    materialId: string;
    analysisVersion?: string;
    grade: string;
    lessonTitle: string;
    gameType: string;
    questionCount: number;
    difficulty: string;
    includeExtensionQuestions?: boolean;
    forceRegenerate?: boolean;
    materialSnapshot?: any;
    signal?: AbortSignal;
  }): Promise<{ job: GameJobState; game?: any; cacheHit?: boolean }> {
    const { signal, ...bodyPayload } = opts;
    const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
    const data = await safeFetchJsonWithTimeout<{
      success?: boolean;
      job?: GameJobState;
      game?: any;
      cacheHit?: boolean;
      error?: string;
    }>(
      '/api/ai/game-jobs',
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
      },
      {
        timeoutMs: 15000,
        externalSignal: signal,
        fallbackError: 'Không thể khởi tạo tác vụ tạo trò chơi.',
        timeoutError: 'Quá thời gian khởi tạo tác vụ tạo trò chơi. Vui lòng thử lại.',
      }
    );
    if (!data?.job) {
      throw new Error(data?.error || 'Máy chủ không trả về thông tin tác vụ trò chơi.');
    }
    return { job: data.job, game: data.game, cacheHit: Boolean(data.cacheHit) };
  }

  static async getGameJob(jobId: string): Promise<{ job: GameJobState; game?: any } | null> {
    if (!jobId) return null;
    try {
      const headers = await getTeacherAuthHeaders();
      const data = await safeFetchJson<{
        success?: boolean;
        job?: GameJobState;
        game?: any;
      }>(
        `/api/ai/game-jobs/${encodeURIComponent(jobId)}`,
        { method: 'GET', headers },
        'Không thể kiểm tra tiến độ tác vụ trò chơi.'
      );
      if (!data?.job) return null;
      return { job: data.job, game: data.game };
    } catch {
      return null;
    }
  }

  static async runGameJobNextBatch(
    jobId: string,
    opts?: {
      signal?: AbortSignal;
      timeoutMs?: number;
      resumeJob?: GameJobState;
      materialSnapshot?: any;
      forceSmallerBatch?: boolean;
    }
  ): Promise<{
    ok: boolean;
    job?: GameJobState;
    game?: any;
    error?: string;
    retryable?: boolean;
    status?: number;
    servicePaused?: boolean;
    allModelsOverloaded?: boolean;
    retryAfterMs?: number;
    nextRetryAt?: string;
    quotaKind?: GeminiQuotaKind;
    savedBankEntry?: any;
  }> {
    const controller = new AbortController();
    const timeoutMs = opts?.timeoutMs ?? 40000;
    let timedOut = false;

    const onExternalAbort = () => controller.abort();
    if (opts?.signal) {
      if (opts.signal.aborted) {
        const abortErr = new Error('Đã hủy tạo trò chơi.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      opts.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch(`/api/ai/game-jobs/${encodeURIComponent(jobId)}/next-batch`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          resumeJob: opts?.resumeJob,
          materialSnapshot: opts?.materialSnapshot,
          forceSmallerBatch: Boolean(opts?.forceSmallerBatch),
        }),
        signal: controller.signal,
      });
      const contentType = res.headers.get('content-type') || '';
      const data = contentType.includes('application/json') ? await res.json().catch(() => ({})) : {};

      if (!res.ok || !data?.success) {
        const retryable = isTransientRetryableHttp(res.status, data?.retryable);
        return {
          ok: false,
          job: data?.job,
          error: formatFriendlyGenerationError(res.status, data?.error),
          retryable,
          status: res.status,
          servicePaused: Boolean(data?.servicePaused || data?.job?.status === 'paused_service' || res.status === 503),
          allModelsOverloaded: Boolean(data?.allModelsOverloaded),
          retryAfterMs: Number(data?.retryAfterMs || data?.job?.retryAfterMs || 0) || undefined,
          nextRetryAt: data?.nextRetryAt || data?.job?.nextRetryAt,
          quotaKind: data?.quotaKind || data?.job?.quotaKind,
        };
      }
      return { ok: true, job: data.job, game: data.game, savedBankEntry: data.savedBankEntry };
    } catch (err: any) {
      if (timedOut) {
        return {
          ok: false,
          error: formatFriendlyGenerationError(504),
          retryable: true,
          status: 504,
        };
      }
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        const abortErr = new Error('Đã hủy tạo trò chơi.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      return {
        ok: false,
        error: err?.message || 'Mất kết nối tới máy chủ. Các mục đã tạo vẫn được lưu — bấm Tiếp tục để hoàn thành.',
        retryable: true,
      };
    } finally {
      clearTimeout(timeoutHandle);
      if (opts?.signal) {
        opts.signal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  static async cancelGameJob(jobId: string): Promise<void> {
    if (!jobId) return;
    try {
      const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
      await fetch(`/api/ai/game-jobs/${encodeURIComponent(jobId)}/cancel`, {
        method: 'POST',
        headers,
      });
    } catch {
      // Non-fatal
    }
  }

  // Generate game from material (with Question Bank reuse across 6 MCQ games, timeout, and AbortSignal)
  static async generateGameFromMaterial(opts: {
    materialId: string;
    analysisVersion?: string;
    grade: string;
    lessonTitle: string;
    gameType?: string;
    questionCount?: number;
    difficulty?: string;
    analysis?: MaterialAnalysisResult;
    includeExtensionQuestions?: boolean;
    forceRegenerate?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }) {
    const { signal, timeoutMs, ...bodyPayload } = opts;
    const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
    const data = await safeFetchJsonWithTimeout<{ game?: any; error?: string; cacheHit?: boolean; source?: string }>(
      '/api/ai/game-from-material',
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
      },
      {
        timeoutMs: timeoutMs ?? 48000,
        externalSignal: signal,
        fallbackError: 'Không thể tạo trò chơi từ tài liệu nguồn.',
        timeoutError: 'Quá thời gian chờ tạo trò chơi (48 giây). Vui lòng nhấn Thử lại hoặc giảm số lượng.',
      }
    );

    if (data && data.game) {
      return data.game;
    }
    throw new Error(data?.error || 'Không thể tạo trò chơi từ tài liệu');
  }

  // Regenerate a single exercise with AI grounded in material
  static async regenerateSingleExercise(opts: {
    materialId?: string;
    grade: string;
    lessonTitle: string;
    type: string;
    cognitiveLevel?: string;
    exerciseIndex?: number;
    analysis?: MaterialAnalysisResult;
    rejectedReason?: string;
    schoolName?: string;
    teacherName?: string;
    includeExtensionQuestions?: boolean;
    signal?: AbortSignal;
  }) {
    const { signal, ...bodyPayload } = opts;
    const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
    const data = await safeFetchJsonWithTimeout<{ exercise?: any; error?: string }>(
      '/api/ai/worksheet/regenerate-single',
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
      },
      {
        timeoutMs: 35000,
        externalSignal: signal,
        fallbackError: 'Không thể tạo lại câu hỏi',
        timeoutError: 'Quá thời gian chờ tạo lại câu hỏi. Vui lòng thử lại.',
      }
    );

    if (data && data.exercise) {
      return normalizeWorksheetExercise(data.exercise, (opts.exerciseIndex || 1) - 1);
    }
    throw new Error(data?.error || 'Không thể tạo lại câu hỏi');
  }
}
