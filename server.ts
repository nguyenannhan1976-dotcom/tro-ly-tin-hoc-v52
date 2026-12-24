import { getSchoolYear } from './src/utils/schoolYear.js';
import express, { Request, Response } from 'express';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import net from 'net';
import { lookup as dnsLookup } from 'dns/promises';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import mammoth from 'mammoth';
import { PDFParse, InvalidPDFException, PasswordException } from 'pdf-parse';
import {
  serverStorage,
  WorksheetGenerationJob,
  GameGenerationJob,
  MaterialAnalysisJob,
  type GeminiQuotaKind,
  type GeminiRetrySource,
} from './serverStorage.js';
import {
  SLIM_MATERIAL_ANALYSIS_SCHEMA,
  CHUNK_ANALYSIS_SCHEMA,
  extractPdfWithSelectiveOcr,
  extractWordTextClean,
  buildMaterialAnalysisChunks,
  mergeChunkExtractions,
  optimizeImageForVision,
  downscaleImageAdaptive,
  splitImageIntoRegions,
  validateChunkExtractionResult,
  type MaterialStageKey,
  type MaterialAnalysisChunkInput,
  type PartialChunkAnalysisResult,
  type PdfExtractionResult,
} from './serverDocumentPipeline.js';
import {
  buildCompactGameBatchPromptAndSchema,
  getGameItemDedupKey,
  getRecommendedGameBatchSize,
  validateAndNormalizeGameBatchItems,
  type GameBucket,
} from './serverGamePipeline.js';
import {
  buildGameFromLibraryItems,
  buildWorksheetFromLibraryItems,
  getLibraryItemDedupKey,
  normalizeGradeValue as normalizeLibraryGrade,
  validateLibraryItem,
} from './src/utils/libraryCodec.js';
import type { LibraryQuestionBucket } from './src/types/index.js';
import {
  validateWorksheetExercises,
  normalizeWorksheetExercise,
  asCleanString,
  isGenericInstruction,
  hasBannedGenericPhrase,
  normalizeQuestionForDedup,
} from './src/services/worksheetValidator.ts';
import { findLessonByTitleOrNumber } from './src/data/curriculumData.ts';
import {
  hasExactVerifiedCurriculumAnalysis,
  extractLessonNumberToken,
  cleanLessonTitleCore,
} from './src/services/curriculumAnalysisData.ts';
import {
  auditFourFrameConsistency,
  detectBookSeriesFromText,
  detectLessonNumberFromText,
  normalizeBookSeries,
  normalizeGradeLevel,
  normalizeLessonNumberDisplay,
} from './src/utils/materialSync.ts';
import {
  buildGameQuestionSnapshots,
  buildWorksheetQuestionSnapshots,
  generateUniqueId,
  gradeWorksheetSubmission,
  verifyGameSessionOnServer,
} from './src/utils/submissionGrader.ts';
import { normalizeStudentKey } from './src/utils/assessmentUtils.ts';
import {
  getGameDataBucket,
  getGameTypeMeta,
  normalizeVietnameseForCrossword,
} from './src/utils/gameMeta.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BOOTSTRAP_TEACHER_EMAIL = 'nguyenannhan1976@gmail.com';
let firebaseWebApiKey = '';
try {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const parsedCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    firebaseWebApiKey = parsedCfg.apiKey || '';
  }
} catch (err) {
  console.warn('[Auth] Could not load firebase-applet-config.json:', err);
}

// Short-lived cache for verified Firebase ID tokens (max 90 seconds)
const verifiedTokenCache = new Map<string, { email: string; uid: string; expiresAt: number }>();

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Initialize Gemini Client if key exists
const apiKey = process.env.GEMINI_API_KEY;
let aiClient: GoogleGenAI | null = null;

if (apiKey && apiKey !== 'MY_GEMINI_API_KEY') {
  aiClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// In-flight deduplication maps so simultaneous duplicate requests share ONE AI call
const inFlightMaterialAnalyses = new Map<string, Promise<any>>();
const inFlightGenerations = new Map<string, Promise<any>>();
const inFlightWorksheetJobs = new Map<string, Promise<any>>();
const inFlightGameJobs = new Map<string, Promise<any>>();

// Active AbortControllers for live chunked material analysis jobs (enables real HTTP cancellation on /cancel)
const activeMaterialJobControllers = new Map<string, { chunkIndex: number; controller: AbortController }>();
// Active AbortControllers for live worksheet & game generation jobs (real cancellation on /cancel or disconnect)
const activeWorksheetJobControllers = new Map<string, AbortController>();
const activeGameJobControllers = new Map<string, AbortController>();

// Model cooldown circuit breaker: tracks per-model consecutive failures & prevents hitting overloaded/quota-exhausted models
export const modelCooldownUntil = new Map<
  string,
  {
    until: number;
    reason: string;
    quotaKind: GeminiQuotaKind;
    retrySource: GeminiRetrySource;
    quotaMetric?: string;
    consecutiveFailures: number;
    lastFailureAt: number;
  }
>();

export function computeBackoffWithJitterMs(
  attemptIndex: number,
  baseMs = 1500,
  capMs = 20_000,
  jitterRatio = 0.35
): number {
  const safeAttempt = Math.max(0, attemptIndex);
  const exp = Math.min(capMs, Math.round(baseMs * Math.pow(2, safeAttempt)));
  const jitter = Math.round(Math.random() * exp * Math.max(0, Math.min(0.5, jitterRatio)));
  return Math.min(capMs, exp + jitter);
}

export function shrinkBatchSizeAdaptive(currentSize: number, consecutiveTransientErrors: number): number {
  const size = Math.max(1, Math.floor(Number(currentSize) || 5));
  if (consecutiveTransientErrors >= 3) return 1;
  if (consecutiveTransientErrors === 2) return Math.min(size, 2);
  if (size > 3) return 3;
  if (size === 3) return 2;
  return 1;
}

function sleepAbortableServer(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) {
    const abortErr = new Error('Đã hủy yêu cầu AI.');
    abortErr.name = 'AbortError';
    return Promise.reject(abortErr);
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const abortErr = new Error('Đã hủy yêu cầu AI.');
      abortErr.name = 'AbortError';
      reject(abortErr);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function parseDurationStringToMs(raw: unknown): number | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const secMatch = s.match(/^([\d.]+)\s*s$/i);
  if (secMatch) {
    const secs = Number(secMatch[1]);
    if (Number.isFinite(secs) && secs > 0) return Math.min(Math.round(secs * 1000), 24 * 60 * 60_000);
  }
  const msMatch = s.match(/^([\d.]+)\s*ms$/i);
  if (msMatch) {
    const ms = Number(msMatch[1]);
    if (Number.isFinite(ms) && ms > 0) return Math.min(Math.round(ms), 24 * 60 * 60_000);
  }
  const num = Number(s);
  if (Number.isFinite(num) && num > 0) return Math.min(Math.round(num * 1000), 24 * 60 * 60_000);
  return null;
}

interface ParsedGeminiErrorDetails {
  rawStatus: number;
  apiStatusText: string;
  message: string;
  quotaIds: string[];
  quotaMetrics: string[];
  quotaDimensions: string[];
  retryAfterMs: number | null;
  retrySource: GeminiRetrySource;
}

function tryParseJsonFragment(raw: unknown): any {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  const str = String(raw).trim();
  if (!str) return null;
  if (str.startsWith('{') || str.startsWith('[')) {
    try {
      return JSON.parse(str);
    } catch {}
  }
  const braceIdx = str.indexOf('{');
  if (braceIdx >= 0) {
    const slice = str.slice(braceIdx);
    try {
      return JSON.parse(slice);
    } catch {}
  }
  return null;
}

export function parseGeminiErrorDetails(err: any): ParsedGeminiErrorDetails {
  const message = String(err?.message || '');
  const embedded = tryParseJsonFragment(err?.body) || tryParseJsonFragment(message);
  const errorObj = embedded?.error || err?.error || err?.response?.data?.error || null;

  const rawStatus = Number(
    err?.status ||
      err?.statusCode ||
      errorObj?.code ||
      err?.response?.status ||
      0
  );
  const apiStatusText = String(errorObj?.status || err?.code || '').trim().toUpperCase();

  const detailArrays: any[] = [];
  if (Array.isArray(err?.details)) detailArrays.push(...err.details);
  if (Array.isArray(errorObj?.details)) detailArrays.push(...errorObj.details);
  if (Array.isArray(err?.response?.data?.error?.details)) detailArrays.push(...err.response.data.error.details);
  if (Array.isArray(embedded?.details)) detailArrays.push(...embedded.details);

  const quotaIds: string[] = [];
  const quotaMetrics: string[] = [];
  const quotaDimensions: string[] = [];
  let retryInfoMs: number | null = null;

  for (const d of detailArrays) {
    if (!d || typeof d !== 'object') continue;
    const typeUrl = String(d['@type'] || d.type || '').toLowerCase();

    if (Array.isArray(d.violations)) {
      for (const v of d.violations) {
        if (v?.quotaId) quotaIds.push(String(v.quotaId));
        if (v?.quotaMetric) quotaMetrics.push(String(v.quotaMetric));
        if (v?.quotaDimensions && typeof v.quotaDimensions === 'object') {
          Object.entries(v.quotaDimensions).forEach(([k, val]) => {
            quotaDimensions.push(`${k}=${String(val)}`);
          });
        }
      }
    }
    if (d.quotaId) quotaIds.push(String(d.quotaId));
    if (d.quotaMetric) quotaMetrics.push(String(d.quotaMetric));

    if (typeUrl.includes('retryinfo') || d.retryDelay != null) {
      const parsedDelay = parseDurationStringToMs(d.retryDelay);
      if (parsedDelay != null && retryInfoMs == null) {
        retryInfoMs = parsedDelay;
      }
    }
  }

  // 1. Check HTTP Retry-After header (highest authority)
  let retryAfterMs: number | null = null;
  let retrySource: GeminiRetrySource = 'unknown';
  try {
    const headerVal =
      err?.headers?.get?.('retry-after') ??
      err?.response?.headers?.get?.('retry-after') ??
      err?.headers?.['retry-after'] ??
      err?.headers?.['Retry-After'] ??
      err?.retryAfter;
    if (headerVal !== undefined && headerVal !== null && headerVal !== '') {
      const num = Number(headerVal);
      if (Number.isFinite(num) && num > 0) {
        retryAfterMs = Math.min(Math.round(num * 1000), 24 * 60 * 60_000);
        retrySource = 'retry_after_header';
      } else {
        const dateMs = Date.parse(String(headerVal));
        if (Number.isFinite(dateMs) && dateMs > Date.now()) {
          retryAfterMs = Math.min(Math.round(dateMs - Date.now()), 24 * 60 * 60_000);
          retrySource = 'retry_after_header';
        }
      }
    }
  } catch {}

  // 2. Check google.rpc.RetryInfo retryDelay
  if (retryAfterMs == null && retryInfoMs != null) {
    retryAfterMs = retryInfoMs;
    retrySource = 'retry_info';
  }

  // 3. Check explicit retryAfterMs / cooldownRemainingMs set by our own breaker
  if (retryAfterMs == null && Number(err?.retryAfterMs || err?.cooldownRemainingMs || 0) > 0) {
    retryAfterMs = Number(err.retryAfterMs || err.cooldownRemainingMs);
    retrySource = err?.retrySource || 'backoff_estimate';
  }

  // 4. Check explicit "Please retry in Xs" message hint (only if structured RetryInfo/header absent)
  if (retryAfterMs == null) {
    const combinedText = `${message} ${String(errorObj?.message || '')}`;
    const m = combinedText.match(/retry\s+(?:in|after)\s+([\d.]+)\s*(ms|s|sec|seconds?)\b/i);
    if (m) {
      const val = Number(m[1]);
      const unit = m[2].toLowerCase();
      if (Number.isFinite(val) && val > 0) {
        retryAfterMs = Math.min(Math.round(unit === 'ms' ? val : val * 1000), 24 * 60 * 60_000);
        retrySource = 'message_hint';
      }
    }
  }

  const combinedMsg = [message, String(errorObj?.message || '')].filter(Boolean).join(' | ');
  return {
    rawStatus,
    apiStatusText,
    message: combinedMsg,
    quotaIds,
    quotaMetrics,
    quotaDimensions,
    retryAfterMs,
    retrySource,
  };
}

export interface ClassifiedGeminiError {
  status: number;
  quotaKind: GeminiQuotaKind;
  retryable: boolean;
  retryAfterMs?: number;
  retrySource: GeminiRetrySource;
  quotaMetric?: string;
  quotaId?: string;
  allModelsOverloaded?: boolean;
  servicePaused?: boolean;
  message: string;
}

export function classifyGeminiQuotaError(err: any): ClassifiedGeminiError {
  if (!err) {
    return {
      status: 500,
      quotaKind: 'server_error',
      retryable: false,
      retrySource: 'unknown',
      message: 'Không thể kết nối hoặc nhận phản hồi từ dịch vụ AI.',
    };
  }

  // Preserve explicit classification already attached by filterAvailableModels()
  const preKind: GeminiQuotaKind | undefined = err?.quotaKind;
  const details = parseGeminiErrorDetails(err);
  const msg = details.message;
  const lower = msg.toLowerCase();
  const allModelsOverloaded = Boolean(err.allModelsOverloaded);
  const servicePaused = Boolean(err.servicePaused || allModelsOverloaded);
  const retryAfterMs = details.retryAfterMs ?? undefined;
  const retrySource = details.retrySource;

  // 1. Auth / Permission (401/403) — NEVER retry
  if (
    details.rawStatus === 401 ||
    details.rawStatus === 403 ||
    details.apiStatusText === 'UNAUTHENTICATED' ||
    details.apiStatusText === 'PERMISSION_DENIED' ||
    msg.includes('API_KEY_INVALID') ||
    msg.includes('PERMISSION_DENIED') ||
    /\b(401|403)\b/.test(msg)
  ) {
    return {
      status: details.rawStatus === 403 || details.apiStatusText === 'PERMISSION_DENIED' ? 403 : 401,
      quotaKind: 'auth_error',
      retryable: false,
      retrySource: 'unknown',
      message:
        'Lỗi xác thực hoặc không có quyền truy cập Gemini API (Mã 401/403). Vui lòng kiểm tra khóa GEMINI_API_KEY và quyền dự án trên máy chủ — hệ thống không tự thử lại.',
    };
  }

  // 2. Bad Request / Schema (400) — NEVER retry
  if (
    details.rawStatus === 400 ||
    details.apiStatusText === 'INVALID_ARGUMENT' ||
    msg.includes('INVALID_ARGUMENT')
  ) {
    return {
      status: 400,
      quotaKind: 'bad_request',
      retryable: false,
      retrySource: 'unknown',
      message: `Yêu cầu gửi tới dịch vụ AI chưa hợp lệ (Mã 400): ${msg.slice(0, 200)}`,
    };
  }

  // 3. Quota / Rate limit (429 / RESOURCE_EXHAUSTED)
  // NEVER classify generic "free tier" or "quota exceeded" substrings as daily quota!
  if (
    details.rawStatus === 429 ||
    details.apiStatusText === 'RESOURCE_EXHAUSTED' ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    lower.includes('too many requests') ||
    lower.includes('rate limit') ||
    lower.includes('quota') ||
    /\b429\b/.test(msg)
  ) {
    const structuredText = [...details.quotaIds, ...details.quotaMetrics, ...details.quotaDimensions]
      .join(' ')
      .toLowerCase();
    const firstQuotaId = details.quotaIds[0];
    const firstQuotaMetric = details.quotaMetrics[0];

    const hasExplicitDailyStructured =
      /per[_\-\s]?day|requestsperday|tokensperday|inputtokensperday|\brpd\b|daily/.test(structuredText);
    const hasExplicitMinuteStructured =
      /per[_\-\s]?minute|requestsperminute|tokensperminute|inputtokensperminute|\brpm\b|\btpm\b|per[_\-\s]?second|\bqps\b/.test(
        structuredText
      );

    const hasExplicitDailyMsg =
      /\b(per\s+day|requests\s+per\s+day|tokens\s+per\s+day|daily\s+(?:limit|quota)|quota_?id[^,\n]*perday|\brpd\b)\b/i.test(
        msg
      );
    const hasExplicitMinuteMsg =
      /\b(per\s+minute|requests\s+per\s+minute|tokens\s+per\s+minute|per\s+second|rate\s+limit(?:ed)?|\brpm\b|\btpm\b)\b/i.test(
        msg
      );

    let quotaKind: GeminiQuotaKind;
    if (preKind === 'daily_quota' || preKind === 'minute_rate_limit' || preKind === 'unknown_quota') {
      quotaKind = preKind;
    } else if (hasExplicitDailyStructured || (!hasExplicitMinuteStructured && hasExplicitDailyMsg)) {
      quotaKind = 'daily_quota';
    } else if (hasExplicitMinuteStructured || hasExplicitMinuteMsg) {
      quotaKind = 'minute_rate_limit';
    } else {
      // Bare/ambiguous 429 without metric metadata — DO NOT guess daily vs minute or invent a recovery time!
      quotaKind = 'unknown_quota';
    }

    if (quotaKind === 'daily_quota') {
      return {
        status: 429,
        quotaKind: 'daily_quota',
        retryable: false,
        retryAfterMs: retrySource === 'retry_after_header' || retrySource === 'retry_info' ? retryAfterMs : undefined,
        retrySource: retrySource === 'retry_after_header' || retrySource === 'retry_info' ? retrySource : 'unknown',
        quotaMetric: firstQuotaMetric,
        quotaId: firstQuotaId,
        allModelsOverloaded,
        servicePaused: true,
        message:
          retryAfterMs && (retrySource === 'retry_after_header' || retrySource === 'retry_info')
            ? `Gemini API đã hết hạn mức theo ngày (RPD – Mã 429). Các phần đã hoàn thành được giữ nguyên. API báo thử lại sau khoảng ${Math.max(1, Math.ceil(retryAfterMs / 1000))} giây. Thầy/Cô có thể bổ sung thủ công ngay mà không cần gọi AI.`
            : 'Gemini API đã hết hạn mức theo ngày (RPD – Mã 429). Các phần đã hoàn thành được giữ nguyên; hệ thống đã ngừng gọi mô hình này để tránh lãng phí. Thầy/Cô có thể chờ làm mới hạn mức hoặc bổ sung nội dung thủ công.',
      };
    }

    if (quotaKind === 'minute_rate_limit') {
      const hasKnownWait = retryAfterMs != null && retryAfterMs > 0;
      const waitSec = hasKnownWait ? Math.max(1, Math.ceil(retryAfterMs / 1000)) : undefined;
      return {
        status: 429,
        quotaKind: 'minute_rate_limit',
        retryable: true,
        retryAfterMs,
        retrySource: hasKnownWait ? retrySource : 'unknown',
        quotaMetric: firstQuotaMetric,
        quotaId: firstQuotaId,
        allModelsOverloaded,
        servicePaused: true,
        message: waitSec
          ? `Gemini API tạm chạm giới hạn theo phút (RPM/TPM – Mã 429). Các phần đã xong vẫn được giữ nguyên — vui lòng đợi khoảng ${waitSec} giây theo phản hồi API rồi bấm "Tiếp tục phần còn thiếu".`
          : 'Gemini API tạm chạm giới hạn theo phút (RPM/TPM – Mã 429). Các phần đã xong vẫn được giữ nguyên — vui lòng chờ một lúc hoặc bấm "Bổ sung nội dung thủ công".',
      };
    }

    // unknown_quota: honest message, NEVER invent a recovery window!
    return {
      status: 429,
      quotaKind: 'unknown_quota',
      retryable: false,
      retryAfterMs: retrySource === 'retry_after_header' || retrySource === 'retry_info' ? retryAfterMs : undefined,
      retrySource: retrySource === 'retry_after_header' || retrySource === 'retry_info' ? retrySource : 'unknown',
      quotaMetric: firstQuotaMetric,
      quotaId: firstQuotaId,
      allModelsOverloaded,
      servicePaused: true,
      message:
        'Gemini API trả về mã 429 nhưng không cung cấp đủ thông tin để xác định là giới hạn theo phút hay hạn mức ngày. Hệ thống không suy đoán thời điểm khôi phục — vui lòng giữ phần đã hoàn thành, kiểm tra hạn mức API trên tài khoản Google AI Studio hoặc bổ sung nội dung thủ công.',
    };
  }

  // 4. Upstream overload (503)
  if (
    details.rawStatus === 503 ||
    details.apiStatusText === 'UNAVAILABLE' ||
    msg.includes('UNAVAILABLE') ||
    lower.includes('high demand') ||
    /\b503\b/.test(msg)
  ) {
    const hasKnownWait = retryAfterMs != null && retryAfterMs > 0;
    const waitSec = hasKnownWait ? Math.max(1, Math.ceil(retryAfterMs / 1000)) : undefined;
    return {
      status: 503,
      quotaKind: 'upstream_503',
      retryable: true,
      retryAfterMs,
      retrySource: hasKnownWait ? retrySource : 'unknown',
      allModelsOverloaded,
      servicePaused: true,
      message: waitSec
        ? `Dịch vụ Gemini AI đang quá tải tạm thời (Mã 503 High Demand). Tác vụ tạm dừng an toàn — vui lòng đợi khoảng ${waitSec} giây rồi bấm "Tiếp tục phần còn thiếu".`
        : 'Dịch vụ Gemini AI hiện đang quá tải tạm thời (Mã 503 High Demand). Các phần đã hoàn thành được giữ nguyên — vui lòng thử lại sau hoặc bổ sung thủ công.',
    };
  }

  // 5. Timeout (504)
  if (
    details.rawStatus === 504 ||
    msg.includes('AI timeout') ||
    msg.includes('Deadline') ||
    msg.includes('ETIMEDOUT') ||
    lower.includes('timeout')
  ) {
    return {
      status: 504,
      quotaKind: 'timeout_504',
      retryable: true,
      retryAfterMs,
      retrySource: retryAfterMs ? retrySource : 'unknown',
      message:
        'Thời gian phản hồi từ máy chủ AI quá lâu (Mã 504 Timeout). Các phần đã xong vẫn được giữ nguyên — lần tiếp tục sẽ tự giảm kích thước xử lý.',
    };
  }

  if (err instanceof SyntaxError || msg.includes('JSON') || msg.includes('Unexpected token')) {
    return {
      status: 502,
      quotaKind: 'server_error',
      retryable: true,
      retrySource: 'unknown',
      message:
        'Phản hồi JSON từ dịch vụ AI không đúng định dạng (Mã 502). Các phần đã hoàn thành vẫn được giữ — vui lòng thử lại phần này.',
    };
  }
  if (err instanceof TypeError || err instanceof ReferenceError) {
    return {
      status: 500,
      quotaKind: 'server_error',
      retryable: false,
      retrySource: 'unknown',
      message: `Lỗi xử lý dữ liệu nội bộ (Mã 500 - ${err.name}): ${msg.slice(0, 220)}`,
    };
  }
  if (details.rawStatus === 500) {
    return {
      status: 500,
      quotaKind: 'server_error',
      retryable: true,
      retrySource: 'unknown',
      message: 'Máy chủ dịch vụ AI gặp sự cố tạm thời (Mã 500). Vui lòng thử lại sau.',
    };
  }
  return {
    status: details.rawStatus >= 500 && details.rawStatus < 600 ? details.rawStatus : 500,
    quotaKind: 'server_error',
    retryable: details.rawStatus >= 500,
    retrySource: 'unknown',
    message: `Lỗi từ dịch vụ AI (Mã ${details.rawStatus || 500}): ${msg.slice(0, 220)}`,
  };
}

export function isDailyQuotaError(err: any): boolean {
  return classifyGeminiQuotaError(err).quotaKind === 'daily_quota';
}

function getRetryAfterMs(err: any): number | null {
  return parseGeminiErrorDetails(err).retryAfterMs;
}

export function recordModelSuccess(model: string) {
  if (!model) return;
  if (modelCooldownUntil.has(model)) {
    modelCooldownUntil.delete(model);
  }
}

export function recordModelCooldown(model: string, err: any): number {
  const info = classifyGeminiQuotaError(err);
  const now = Date.now();
  const prev = modelCooldownUntil.get(model);
  // Reset consecutive count if last failure was > 3 minutes ago
  const prevCount = prev && now - prev.lastFailureAt < 180_000 ? prev.consecutiveFailures : 0;
  const nextCount = prevCount + 1;
  const hasExplicitRetryAfter =
    info.retryAfterMs != null &&
    (info.retrySource === 'retry_after_header' || info.retrySource === 'retry_info' || info.retrySource === 'message_hint');

  if (info.status === 429) {
    if (info.quotaKind === 'daily_quota') {
      const ttlMs = hasExplicitRetryAfter ? info.retryAfterMs! : 15 * 60_000;
      const retrySource: GeminiRetrySource = hasExplicitRetryAfter ? info.retrySource : 'unknown';
      modelCooldownUntil.set(model, {
        until: now + ttlMs,
        reason: 'daily_quota_429',
        quotaKind: 'daily_quota',
        retrySource,
        quotaMetric: info.quotaMetric,
        consecutiveFailures: nextCount,
        lastFailureAt: now,
      });
      console.warn(
        `[ModelCooldown] Halting ${model} for ${Math.round(ttlMs / 1000)}s (daily_quota, source=${retrySource}, streak=${nextCount})`
      );
      return ttlMs;
    }

    if (info.quotaKind === 'unknown_quota') {
      // Short protective pause to prevent spamming an ambiguous 429 — while keeping retrySource='unknown' for UI honesty!
      const ttlMs = hasExplicitRetryAfter ? info.retryAfterMs! : 30_000;
      const retrySource: GeminiRetrySource = hasExplicitRetryAfter ? info.retrySource : 'unknown';
      modelCooldownUntil.set(model, {
        until: now + ttlMs,
        reason: 'unknown_quota_429',
        quotaKind: 'unknown_quota',
        retrySource,
        quotaMetric: info.quotaMetric,
        consecutiveFailures: nextCount,
        lastFailureAt: now,
      });
      console.warn(
        `[ModelCooldown] Pausing ${model} for ${Math.round(ttlMs / 1000)}s (unknown_quota, source=${retrySource}, streak=${nextCount})`
      );
      return ttlMs;
    }

    // Per-minute RPM/TPM 429: honor Retry-After / RetryInfo when supplied, else exponential backoff + jitter
    const ttlMs = hasExplicitRetryAfter
      ? info.retryAfterMs!
      : computeBackoffWithJitterMs(nextCount - 1, 20_000, 120_000, 0.25);
    const retrySource: GeminiRetrySource = hasExplicitRetryAfter ? info.retrySource : 'backoff_estimate';
    modelCooldownUntil.set(model, {
      until: now + ttlMs,
      reason: 'rate_limit_429',
      quotaKind: 'minute_rate_limit',
      retrySource,
      quotaMetric: info.quotaMetric,
      consecutiveFailures: nextCount,
      lastFailureAt: now,
    });
    console.warn(
      `[ModelCooldown] Cooling down ${model} for ${Math.round(ttlMs / 1000)}s (minute_rate_limit, source=${retrySource}, streak=${nextCount})`
    );
    return ttlMs;
  }

  if (info.status === 503) {
    const ttlMs = hasExplicitRetryAfter
      ? info.retryAfterMs!
      : computeBackoffWithJitterMs(nextCount - 1, 10_000, 90_000, 0.3);
    const retrySource: GeminiRetrySource = hasExplicitRetryAfter ? info.retrySource : 'backoff_estimate';
    modelCooldownUntil.set(model, {
      until: now + ttlMs,
      reason: 'upstream_503',
      quotaKind: 'upstream_503',
      retrySource,
      consecutiveFailures: nextCount,
      lastFailureAt: now,
    });
    console.warn(`[ModelCooldown] Cooling down ${model} for ${Math.round(ttlMs / 1000)}s (HTTP 503, source=${retrySource}, streak=${nextCount})`);
    return ttlMs;
  }

  if (info.status === 504) {
    const ttlMs = hasExplicitRetryAfter
      ? info.retryAfterMs!
      : computeBackoffWithJitterMs(nextCount - 1, 12_000, 45_000, 0.25);
    const retrySource: GeminiRetrySource = hasExplicitRetryAfter ? info.retrySource : 'backoff_estimate';
    modelCooldownUntil.set(model, {
      until: now + ttlMs,
      reason: 'upstream_504',
      quotaKind: 'timeout_504',
      retrySource,
      consecutiveFailures: nextCount,
      lastFailureAt: now,
    });
    console.warn(`[ModelCooldown] Cooling down ${model} for ${Math.round(ttlMs / 1000)}s (HTTP 504, source=${retrySource}, streak=${nextCount})`);
    return ttlMs;
  }
  return 0;
}

const KNOWN_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-helium'];

export function getQuotaStatusSnapshot() {
  const now = Date.now();
  const models = KNOWN_GEMINI_MODELS.map((model) => {
    const cd = modelCooldownUntil.get(model);
    if (!cd || now >= cd.until) {
      if (cd && now >= cd.until) modelCooldownUntil.delete(model);
      return {
        model,
        status: 'available' as const,
        cooling: false,
        quotaKind: 'none' as GeminiQuotaKind,
        retrySource: 'unknown' as GeminiRetrySource,
        remainingMs: 0,
        consecutiveFailures: 0,
      };
    }
    const rem = Math.max(0, cd.until - now);
    const exposeRecoveryTime = cd.retrySource !== 'unknown';
    return {
      model,
      status: 'cooling' as const,
      cooling: true,
      reason: cd.reason,
      quotaKind: cd.quotaKind,
      retrySource: cd.retrySource,
      quotaMetric: cd.quotaMetric,
      remainingMs: exposeRecoveryTime ? rem : 0,
      untilIso: exposeRecoveryTime ? new Date(cd.until).toISOString() : undefined,
      consecutiveFailures: cd.consecutiveFailures,
    };
  });

  const anyAvailable = models.some((m) => !m.cooling);
  const overallStatus = anyAvailable
    ? 'ready'
    : models.every((m) => m.quotaKind === 'daily_quota')
    ? 'daily_quota'
    : models.every((m) => m.quotaKind === 'unknown_quota')
    ? 'unknown_quota'
    : models.some((m) => m.quotaKind === 'minute_rate_limit')
    ? 'minute_rate_limit'
    : models.some((m) => m.quotaKind === 'upstream_503')
    ? 'upstream_503'
    : 'cooling';

  return {
    checkedAt: new Date(now).toISOString(),
    apiKeyConfigured: Boolean(aiClient),
    overallStatus,
    anyAvailable,
    geminiCallsUsed: 0,
    models,
  };
}

function getAvailableModelStatus(model: string): {
  cooling: boolean;
  reason?: string;
  quotaKind?: GeminiQuotaKind;
  retrySource?: GeminiRetrySource;
  quotaMetric?: string;
  remainingMs: number;
  consecutiveFailures: number;
} {
  const cd = modelCooldownUntil.get(model);
  if (!cd) return { cooling: false, remainingMs: 0, consecutiveFailures: 0 };
  const rem = cd.until - Date.now();
  if (rem <= 0) {
    modelCooldownUntil.delete(model);
    return { cooling: false, remainingMs: 0, consecutiveFailures: 0 };
  }
  return {
    cooling: true,
    reason: cd.reason,
    quotaKind: cd.quotaKind,
    retrySource: cd.retrySource,
    quotaMetric: cd.quotaMetric,
    remainingMs: rem,
    consecutiveFailures: cd.consecutiveFailures,
  };
}

export function filterAvailableModels<T extends { model: string }>(candidates: T[]): T[] {
  const now = Date.now();
  const active = candidates.filter((c) => {
    const cd = modelCooldownUntil.get(c.model);
    if (!cd) return true;
    if (now >= cd.until) {
      modelCooldownUntil.delete(c.model);
      return true;
    }
    return false;
  });
  if (active.length > 0) return active;

  const statuses = candidates.map((c) => ({ model: c.model, ...getAvailableModelStatus(c.model) }));
  const allDailyQuota = statuses.every((s) => s.quotaKind === 'daily_quota');
  const allUnknownQuota = statuses.every((s) => s.quotaKind === 'unknown_quota');
  const knownRecoveryStatuses = statuses.filter((s) => s.retrySource && s.retrySource !== 'unknown' && s.remainingMs > 0);
  const coolingNonZero = statuses.map((s) => s.remainingMs).filter((ms) => ms > 0);
  const minKnownRemMs = knownRecoveryStatuses.length > 0
    ? Math.min(...knownRecoveryStatuses.map((s) => s.remainingMs))
    : undefined;
  const minKnownSource = knownRecoveryStatuses.length > 0
    ? knownRecoveryStatuses.sort((a, b) => a.remainingMs - b.remainingMs)[0].retrySource
    : 'unknown';
  const fallbackRemMs = coolingNonZero.length > 0 ? Math.min(...coolingNonZero) : 10_000;

  if (allDailyQuota) {
    const quotaErr: any = new Error(
      'Tất cả mô hình Gemini hiện đang chạm hạn mức theo ngày (RPD – Mã 429). Hệ thống đã tạm dừng gọi AI để bảo toàn hạn mức — Thầy/Cô có thể bổ sung nội dung thủ công ngay.'
    );
    quotaErr.status = 429;
    quotaErr.quotaKind = 'daily_quota';
    quotaErr.retryable = false;
    quotaErr.allModelsOverloaded = true;
    quotaErr.servicePaused = true;
    quotaErr.retrySource = minKnownRemMs ? minKnownSource : 'unknown';
    if (minKnownRemMs) {
      quotaErr.retryAfterMs = minKnownRemMs;
      quotaErr.cooldownRemainingMs = minKnownRemMs;
    }
    quotaErr.coolingModels = statuses.map((s) => ({
      model: s.model,
      reason: s.reason,
      quotaKind: s.quotaKind,
      retrySource: s.retrySource,
      remainingSec: s.retrySource !== 'unknown' ? Math.max(1, Math.ceil(s.remainingMs / 1000)) : undefined,
    }));
    throw quotaErr;
  }

  if (allUnknownQuota) {
    const unknownErr: any = new Error(
      'Các mô hình Gemini vừa trả về mã 429 nhưng không rõ là giới hạn theo phút hay hạn mức ngày. Hệ thống không suy đoán thời điểm khôi phục — vui lòng kiểm tra hạn mức API hoặc bổ sung nội dung thủ công.'
    );
    unknownErr.status = 429;
    unknownErr.quotaKind = 'unknown_quota';
    unknownErr.retryable = false;
    unknownErr.allModelsOverloaded = true;
    unknownErr.servicePaused = true;
    unknownErr.retrySource = minKnownRemMs ? minKnownSource : 'unknown';
    if (minKnownRemMs) {
      unknownErr.retryAfterMs = minKnownRemMs;
      unknownErr.cooldownRemainingMs = minKnownRemMs;
    }
    unknownErr.coolingModels = statuses.map((s) => ({
      model: s.model,
      reason: s.reason,
      quotaKind: s.quotaKind,
      retrySource: s.retrySource,
      remainingSec: s.retrySource !== 'unknown' ? Math.max(1, Math.ceil(s.remainingMs / 1000)) : undefined,
    }));
    throw unknownErr;
  }

  const hasMinute429 = statuses.some((s) => s.quotaKind === 'minute_rate_limit');
  const effRemMs = minKnownRemMs ?? fallbackRemMs;
  const minRemSec = Math.max(1, Math.ceil(effRemMs / 1000));
  const coolErr: any = new Error(
    hasMinute429
      ? `Các mô hình Gemini đang tạm nghỉ do giới hạn theo phút (RPM/TPM – Mã 429). Vui lòng đợi khoảng ${minRemSec} giây rồi bấm "Tiếp tục phần còn thiếu".`
      : `Tất cả mô hình Gemini đang quá tải tạm thời (Mã 503 High Demand). Tác vụ đã tạm dừng an toàn — vui lòng đợi khoảng ${minRemSec} giây rồi bấm "Tiếp tục phần còn thiếu".`
  );
  coolErr.status = hasMinute429 ? 429 : 503;
  coolErr.quotaKind = hasMinute429 ? 'minute_rate_limit' : 'upstream_503';
  coolErr.retryable = true;
  coolErr.allModelsOverloaded = true;
  coolErr.servicePaused = true;
  coolErr.retrySource = minKnownRemMs ? minKnownSource : 'backoff_estimate';
  coolErr.retryAfterMs = effRemMs;
  coolErr.cooldownRemainingMs = effRemMs;
  coolErr.coolingModels = statuses.map((s) => ({
    model: s.model,
    reason: s.reason,
    quotaKind: s.quotaKind,
    retrySource: s.retrySource,
    remainingSec: Math.max(1, Math.ceil(s.remainingMs / 1000)),
  }));
  throw coolErr;
}

const WORKSHEET_EXERCISES_JSON_SCHEMA = {
  type: 'object',
  properties: {
    bonusStarChallenge: { type: 'string' },
    exercises: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: [
              'multiple_choice',
              'true_false',
              'matching',
              'fill_in_blank',
              'ordering',
              'short_answer',
              'practice_task',
            ],
          },
          cognitiveLevel: {
            type: 'string',
            enum: ['Nhận biết', 'Thông hiểu', 'Vận dụng'],
          },
          title: { type: 'string' },
          instruction: { type: 'string' },
          questionText: {
            type: 'string',
            description: 'Câu hỏi cụ thể dựa trên tài liệu nguồn. Không ghi lời hướng dẫn chung.',
          },
          content: {
            type: 'string',
            description: 'BẮT BUỘC là chuỗi văn bản thuần (không trả object/array).',
          },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: 'Nếu type=multiple_choice: BẮT BUỘC ĐÚNG 4 phương án ngắn khác nhau (không kèm A./B./C./D.). Loại khác: [].',
          },
          correctOption: {
            type: 'string',
            description: 'Nếu type=multiple_choice: BẮT BUỘC là một chữ cái "A", "B", "C" hoặc "D". Loại khác: "".',
          },
          isTrueStatement: {
            type: 'boolean',
            description: 'Nếu type=true_false: true hoặc false đúng theo tài liệu nguồn. Loại khác: false.',
          },
          matchingPairs: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                left: { type: 'string' },
                right: { type: 'string' },
              },
              required: ['left', 'right'],
            },
            description: 'Nếu type=matching: BẮT BUỘC gồm 3 đến 4 cặp {left, right} không trùng nhau. Loại khác: [].',
          },
          columnALabel: { type: 'string' },
          columnBLabel: { type: 'string' },
          orderingItems: {
            type: 'array',
            items: { type: 'string' },
            description: 'Nếu type=ordering: BẮT BUỘC mảng >= 3 bước theo đúng thứ tự. Loại khác: [].',
          },
          wordBank: {
            type: 'array',
            items: { type: 'string' },
            description: 'Nếu type=fill_in_blank: BẮT BUỘC danh sách 2-4 từ cần điền (chỗ trống _____ trong content). Loại khác: [].',
          },
          practiceSteps: {
            type: 'array',
            items: { type: 'string' },
            description: 'Nếu type=practice_task: BẮT BUỘC 2-4 bước thực hành cụ thể. Loại khác: [].',
          },
          practiceTaskDetails: {
            type: 'object',
            properties: {
              taskName: { type: 'string' },
              steps: { type: 'array', items: { type: 'string' } },
              expectedProduct: { type: 'string' },
              rubric: { type: 'string' },
            },
            required: ['taskName', 'steps', 'expectedProduct', 'rubric'],
          },
          knowledgeId: { type: 'string' },
          outcomeId: { type: 'string' },
          themeId: { type: 'string' },
          sourceCitation: { type: 'string' },
          isExtension: { type: 'boolean' },
          teacherAnswerKey: {
            type: 'string',
            description: 'BẮT BUỘC khác rỗng (>= 4 ký tự) cho MỌI loại câu hỏi. Với multiple_choice ghi rõ "Đáp án đúng là A/B/C/D vì ...".',
          },
        },
        required: [
          'type',
          'cognitiveLevel',
          'title',
          'instruction',
          'questionText',
          'content',
          'options',
          'correctOption',
          'isTrueStatement',
          'matchingPairs',
          'orderingItems',
          'wordBank',
          'practiceSteps',
          'knowledgeId',
          'outcomeId',
          'themeId',
          'sourceCitation',
          'isExtension',
          'teacherAnswerKey',
        ],
      },
    },
  },
  required: ['exercises'],
} as const;

function computeServerContentHash(params: {
  sourceType: string;
  manualText?: string;
  fileDigests?: Array<{ mimeType: string; size: number; sha256: string }>;
  forcePdfOcr?: boolean;
}): string {
  const versionTag = 'v2-fast';
  const hash = crypto.createHash('sha256');
  if (params.sourceType === 'manual') {
    const normalized = String(params.manualText || '').replace(/\s+/g, ' ').trim();
    hash.update(`${versionTag}:manual:${normalized}`);
    return hash.digest('hex');
  }
  const parts = (params.fileDigests || [])
    .map((f) => `${f.mimeType}|${f.size}|${f.sha256}`)
    .sort();
  hash.update(`${versionTag}:upload:ocr=${params.forcePdfOcr ? '1' : '0'}:${parts.join('::')}`);
  return hash.digest('hex');
}

function buildLessonMatchCheck(
  analysis: any,
  grade: string,
  lessonTitle: string,
  detectedFileGrade?: string | null,
  detectedFileLesson?: string | null
): { isMatchLesson: boolean; matchWarning: string } {
  let matchWarning = '';
  let isMatchLesson = true;

  const reqGradeNum = (grade || '').replace(/[^0-9]/g, '');
  const detGradeNum = (analysis?.detectedGrade || '').replace(/[^0-9]/g, '');
  const fileGradeNum = (detectedFileGrade || '').replace(/[^0-9]/g, '');

  if (detGradeNum && reqGradeNum && detGradeNum !== reqGradeNum) {
    isMatchLesson = false;
    matchWarning = `Tài liệu tải lên được xác định là của ${analysis.detectedGrade} (${analysis.detectedLessonTitle || ''}), nhưng giáo viên đang chọn ${grade}. Vui lòng chuyển khối lớp tương ứng.`;
  } else if (fileGradeNum && reqGradeNum && fileGradeNum !== reqGradeNum) {
    isMatchLesson = false;
    matchWarning = `Tên tệp tải lên gợi ý ${detectedFileGrade}, nhưng giáo viên đang chọn ${grade}. Vui lòng kiểm tra lại.`;
  }

  const reqLessonNum = extractLessonNumberToken(lessonTitle);
  const detLessonNum = extractLessonNumberToken(analysis?.detectedLessonTitle || '');
  const fileLessonNum = extractLessonNumberToken(detectedFileLesson || '');

  if (isMatchLesson && reqLessonNum && detLessonNum && reqLessonNum !== detLessonNum) {
    isMatchLesson = false;
    matchWarning = `Nội dung tài liệu được nhận diện là "Bài ${detLessonNum}" (${analysis.detectedLessonTitle || ''}), không khớp với bài đang chọn (${lessonTitle}).`;
  } else if (isMatchLesson && reqLessonNum && fileLessonNum && reqLessonNum !== fileLessonNum) {
    isMatchLesson = false;
    matchWarning = `Tên tệp gợi ý "Bài ${fileLessonNum}", khác với bài đang chọn (${lessonTitle}). Vui lòng kiểm tra lại tệp nguồn.`;
  } else if (isMatchLesson && analysis?.detectedLessonTitle) {
    const reqCore = cleanLessonTitleCore(lessonTitle);
    const detCore = cleanLessonTitleCore(analysis.detectedLessonTitle);
    if (reqCore.length >= 6 && detCore.length >= 6 && !reqCore.includes(detCore) && !detCore.includes(reqCore)) {
      const reqWords = new Set(reqCore.split(/\s+/).filter((w) => w.length >= 2));
      const detWords = detCore.split(/\s+/).filter((w) => w.length >= 2);
      const overlap = detWords.filter((w) => reqWords.has(w)).length;
      if (reqWords.size > 0 && overlap / reqWords.size < 0.35) {
        isMatchLesson = false;
        matchWarning = `Tên bài học trong tài liệu ("${analysis.detectedLessonTitle}") không trùng khớp với "${lessonTitle}".`;
      }
    }
  }

  return { isMatchLesson, matchWarning };
}

const MATERIAL_ANALYSIS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    isReadable: { type: 'boolean' },
    unreadableReason: { type: 'string' },
    lessonTitle: { type: 'string' },
    grade: { type: 'string' },
    detectedGrade: { type: 'string' },
    detectedBookSeries: { type: 'string' },
    detectedLessonNumber: { type: 'string' },
    detectedLessonTitle: { type: 'string' },
    detectionConfidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    detectionUncertaintyReason: { type: 'string' },
    isMatchLesson: { type: 'boolean' },
    matchWarning: { type: 'string' },
    sourceDescription: { type: 'string' },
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
          testableConcept: { type: 'string' },
        },
        required: ['id', 'theme', 'relatedKnowledgeId', 'relatedOutcomeId'],
      },
    },
    coreKnowledge: { type: 'array', items: { type: 'string' } },
    learningOutcomes: { type: 'array', items: { type: 'string' } },
    questionThemes: { type: 'array', items: { type: 'string' } },
    consistencyAudit: {
      type: 'object',
      properties: {
        isConsistent: { type: 'boolean' },
        warnings: { type: 'array', items: { type: 'string' } },
      },
      required: ['isConsistent', 'warnings'],
    },
    uncertaintiesOrWarnings: { type: 'array', items: { type: 'string' } },
    rawSummary: { type: 'string' },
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
    'coreKnowledge',
    'learningOutcomes',
    'questionThemes',
    'rawSummary',
  ],
} as const;

function estimateInteractionPayloadBytes(input: any): { bytes: number; imageCount: number } {
  if (typeof input === 'string') {
    return { bytes: Buffer.byteLength(input, 'utf8'), imageCount: 0 };
  }
  if (Array.isArray(input)) {
    let bytes = 0;
    let imageCount = 0;
    for (const block of input) {
      if (!block) continue;
      if (block.type === 'text' && typeof block.text === 'string') {
        bytes += Buffer.byteLength(block.text, 'utf8');
      } else if ((block.type === 'image' || block.type === 'document') && typeof block.data === 'string') {
        bytes += block.data.length;
        if (block.type === 'image' || block.type === 'document') imageCount++;
      }
    }
    return { bytes, imageCount };
  }
  return { bytes: 0, imageCount: 0 };
}

// Fast document analysis using @google/genai Interactions API
// Uses REAL RequestOptions.signal cancellation & disables Speakeasy's hidden maxRetries=4 loop
// so timed-out or cancelled Gemini HTTP calls abort immediately without overlapping retries!
async function callFastDocumentAnalysis(
  client: GoogleGenAI,
  payload: {
    input: any;
    systemInstruction: string;
    isMultimodal?: boolean;
    schema?: any;
    timeoutMs?: number;
    abortSignal?: AbortSignal;
    preferFallbackModelFirst?: boolean;
    logMeta?: {
      jobId?: string;
      chunkLabel?: string;
      pageNumbers?: number[];
      adaptiveStage?: number;
    };
  }
): Promise<{ text: string; modelUsed: string; durationMs: number }> {
  const startedAt = Date.now();
  const payloadInfo = estimateInteractionPayloadBytes(payload.input);
  const isHeavyPayload = payloadInfo.bytes > 260 * 1024 || payloadInfo.imageCount >= 2;
  const isMultimodal = Boolean(payload.isMultimodal || payloadInfo.imageCount > 0);

  // Calibrate per-attempt timeout & total budget based on actual payload size
  const primaryTimeout =
    payload.timeoutMs ??
    (isHeavyPayload ? 24000 : isMultimodal ? 20000 : 16000);
  const fallbackTimeout = isHeavyPayload ? 18000 : isMultimodal ? 16000 : 14000;
  const totalBudgetMs = isHeavyPayload ? 42000 : isMultimodal ? 36000 : 30000;

  const baseOrder: Array<{ model: string; thinkingLevel: 'minimal' | 'low'; timeoutMs: number }> =
    payload.preferFallbackModelFirst
      ? [
          { model: 'gemini-helium', thinkingLevel: 'minimal', timeoutMs: primaryTimeout },
          { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal', timeoutMs: fallbackTimeout },
        ]
      : [
          { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal', timeoutMs: primaryTimeout },
          { model: 'gemini-helium', thinkingLevel: 'minimal', timeoutMs: fallbackTimeout },
        ];

  const attempts = filterAvailableModels(baseOrder);
  const schemaToUse = payload.schema || SLIM_MATERIAL_ANALYSIS_SCHEMA;
  const deadlineAt = startedAt + totalBudgetMs;

  let lastError: any = null;

  for (let i = 0; i < attempts.length; i++) {
    const attempt = attempts[i];
    if (payload.abortSignal?.aborted) {
      const abortErr = new Error('Đã hủy yêu cầu phân tích tài liệu.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const remainingMs = deadlineAt - Date.now();
    if (remainingMs < 5000) break;

    const perAttemptTimeout = Math.min(attempt.timeoutMs, remainingMs);
    const attemptStart = Date.now();
    const attemptController = new AbortController();
    let timedOut = false;

    const onExternalAbort = () => {
      const abortErr = new Error('Đã hủy yêu cầu phân tích tài liệu.');
      abortErr.name = 'AbortError';
      attemptController.abort(abortErr);
    };
    if (payload.abortSignal) {
      payload.abortSignal.addEventListener('abort', onExternalAbort, { once: true });
    }

    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      const toErr: any = new Error(`AI timeout (${attempt.model}, ${Math.round(perAttemptTimeout / 1000)}s)`);
      toErr.status = 504;
      attemptController.abort(toErr);
    }, perAttemptTimeout);

    try {
      // Real SDK cancellation & retry control (@google/genai RequestOptions):
      // - signal: aborts the underlying fetch() immediately on timeout or user cancel
      // - retries: { strategy: 'none' } prevents Speakeasy's default hidden 4-retry storm!
      const interaction: any = await client.interactions.create(
        {
          model: attempt.model,
          input: payload.input,
          system_instruction: payload.systemInstruction,
          store: false,
          generation_config: { thinking_level: attempt.thinkingLevel },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: schemaToUse as any,
          },
        } as any,
        {
          signal: attemptController.signal,
          timeout_ms: perAttemptTimeout,
          retries: { strategy: 'none' },
        } as any
      );

      const text = interaction?.output_text;
      const attemptMs = Date.now() - attemptStart;
      if (text && String(text).trim()) {
        recordModelSuccess(attempt.model);
        console.log(
          `[DocAI] ok job=${payload.logMeta?.jobId || '-'} stage=${payload.logMeta?.adaptiveStage ?? 0} model=${attempt.model} pages=[${(payload.logMeta?.pageNumbers || []).join(',')}] imgs=${payloadInfo.imageCount} payloadKB=${Math.round(payloadInfo.bytes / 1024)} ms=${attemptMs}`
        );
        return { text: String(text), modelUsed: attempt.model, durationMs: Date.now() - startedAt };
      }
      const emptyErr: any = new Error(`Empty response from ${attempt.model}`);
      emptyErr.status = 502;
      lastError = emptyErr;
      console.warn(
        `[DocAI] empty job=${payload.logMeta?.jobId || '-'} model=${attempt.model} pages=[${(payload.logMeta?.pageNumbers || []).join(',')}] payloadKB=${Math.round(payloadInfo.bytes / 1024)} ms=${attemptMs}`
      );
    } catch (rawErr: any) {
      const attemptMs = Date.now() - attemptStart;
      if (payload.abortSignal?.aborted && !timedOut) {
        const abortErr = new Error('Đã hủy yêu cầu phân tích tài liệu.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      let err = rawErr;
      if (timedOut) {
        const toErr: any = new Error(`AI timeout (${attempt.model}, ${Math.round(perAttemptTimeout / 1000)}s)`);
        toErr.status = 504;
        err = toErr;
      } else if (rawErr?.name === 'AbortError' && !payload.abortSignal?.aborted) {
        const toErr: any = new Error(`AI timeout (${attempt.model}, ${Math.round(perAttemptTimeout / 1000)}s)`);
        toErr.status = 504;
        err = toErr;
      }

      lastError = err;
      const info = classifyGeminiQuotaError(err);
      recordModelCooldown(attempt.model, err);
      console.warn(
        `[DocAI] fail job=${payload.logMeta?.jobId || '-'} stage=${payload.logMeta?.adaptiveStage ?? 0} model=${attempt.model} pages=[${(payload.logMeta?.pageNumbers || []).join(',')}] imgs=${payloadInfo.imageCount} payloadKB=${Math.round(payloadInfo.bytes / 1024)} status=${info.status} quotaKind=${info.quotaKind} retrySource=${info.retrySource} ms=${attemptMs}`
      );

      // Fail fast on non-retryable auth/argument/schema/daily-quota/unknown-quota errors
      if (!info.retryable || info.quotaKind === 'daily_quota' || info.quotaKind === 'unknown_quota') {
        throw err;
      }

      // Switch to remaining healthy model (skipping any cooling models) with bounded jittered wait
      if (i < attempts.length - 1 && (info.status === 429 || info.status === 503)) {
        const nextRemaining = attempts.slice(i + 1).filter((a) => !getAvailableModelStatus(a.model).cooling);
        if (nextRemaining.length === 0) {
          filterAvailableModels(baseOrder);
        }
        const waitMs = computeBackoffWithJitterMs(i, 700, 2200, 0.3);
        if (deadlineAt - Date.now() > waitMs + 6500) {
          await sleepAbortableServer(waitMs, payload.abortSignal);
        }
      }
    } finally {
      clearTimeout(timeoutHandle);
      if (payload.abortSignal) {
        payload.abortSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  throw lastError || Object.assign(new Error('Không nhận được phản hồi hợp lệ từ dịch vụ AI.'), { status: 502 });
}

function classifyGeminiHttpStatus(err: any): ClassifiedGeminiError {
  return classifyGeminiQuotaError(err);
}

// Fast sequential Gemini caller using Interactions API with strict model cooldown breaker,
// real SDK cancellation (no hidden Speakeasy maxRetries: 4 storm!), and bounded exponential backoff + jitter.
// Primary: gemini-3.5-flash-lite | Compatible fallback: gemini-helium (NEVER calls cooling models or concurrent models)
export async function callGeminiWithFailover(
  client: GoogleGenAI,
  payload: {
    contents: any;
    config?: any;
    timeoutMs?: number;
    abortSignal?: AbortSignal;
    responseSchema?: any;
    maxRetries?: number;
    baseBackoffMs?: number;
    requestOptions?: { server_url?: string };
  }
): Promise<{ text: string; modelUsed: string; retriesUsed: number }> {
  const baseAttempts: Array<{ model: string; thinkingLevel: 'minimal' | 'low' }> = [
    { model: 'gemini-3.5-flash-lite', thinkingLevel: 'minimal' },
    { model: 'gemini-helium', thinkingLevel: 'minimal' },
  ];

  // Fail fast if ALL models are already locked in cooldown (never hits overloaded models!)
  filterAvailableModels(baseAttempts);

  const MAX_RETRIES = Math.max(0, Math.min(3, payload.maxRetries ?? 3));
  const baseBackoffMs = Math.max(50, payload.baseBackoffMs ?? 1200);
  const totalBudgetMs = Math.min(Math.max(8000, payload.timeoutMs || 24000), 38000);
  const deadlineAt = Date.now() + totalBudgetMs;
  let lastError: any = null;
  let lastModelTried = '';
  let retriesUsed = 0;

  const isStringPrompt = typeof payload.contents === 'string';
  const wantsJson =
    payload.config?.responseMimeType === 'application/json' || Boolean(payload.responseSchema);
  const systemInstruction = payload.config?.systemInstruction;

  for (let attemptNo = 0; attemptNo <= MAX_RETRIES; attemptNo++) {
    if (payload.abortSignal?.aborted) {
      const abortErr = new Error('Đã hủy yêu cầu AI.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const remainingBudgetMs = deadlineAt - Date.now();
    if (remainingBudgetMs < 2500 && attemptNo > 0) {
      break;
    }

    // Re-check cooldown before EVERY attempt — NEVER pick a model still in cooldown!
    let available: Array<{ model: string; thinkingLevel: 'minimal' | 'low' }>;
    try {
      available = filterAvailableModels(baseAttempts);
    } catch (coolErr: any) {
      const info = classifyGeminiHttpStatus(coolErr);
      const waitMs = Number(coolErr?.cooldownRemainingMs || coolErr?.retryAfterMs || 0);
      // Only wait in-process if short enough to safely fit within remaining request budget; otherwise pause safely!
      const canWaitLocally =
        info.retryable &&
        attemptNo < MAX_RETRIES &&
        waitMs > 0 &&
        waitMs <= Math.min(remainingBudgetMs - 4000, 10_000);
      if (!canWaitLocally) {
        throw coolErr;
      }
      await sleepAbortableServer(waitMs, payload.abortSignal);
      available = filterAvailableModels(baseAttempts);
    }

    // Prefer an available model different from the one that just failed (strictly sequential!)
    const candidate =
      available.find((m) => m.model !== lastModelTried) || available[0];
    lastModelTried = candidate.model;

    const currentRemaining = Math.max(2000, deadlineAt - Date.now());
    const attemptTimeoutMs =
      attemptNo === 0 && available.length > 1
        ? Math.min(currentRemaining, Math.max(6000, Math.floor(totalBudgetMs * 0.65)))
        : Math.min(currentRemaining, 20_000);

    const attemptController = new AbortController();
    let timedOut = false;
    const onExternalAbort = () => attemptController.abort(payload.abortSignal?.reason);
    if (payload.abortSignal) {
      if (payload.abortSignal.aborted) {
        const abortErr = new Error('Đã hủy yêu cầu AI.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      payload.abortSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    const timeoutHandle = setTimeout(() => {
      timedOut = true;
      attemptController.abort(new Error(`AI timeout (${candidate.model})`));
    }, attemptTimeoutMs);

    const attemptStart = Date.now();
    try {
      const reqOpts: Record<string, any> = {
        signal: attemptController.signal,
        timeout_ms: attemptTimeoutMs,
        retries: { strategy: 'none' },
        ...(payload.requestOptions?.server_url ? { server_url: payload.requestOptions.server_url } : {}),
      };

      const response: any = isStringPrompt
        ? await (client.interactions.create as any)(
            {
              model: candidate.model,
              input: payload.contents,
              ...(systemInstruction ? { system_instruction: systemInstruction } : {}),
              store: false,
              generation_config: {
                thinking_level: candidate.thinkingLevel,
                ...(typeof payload.config?.maxOutputTokens === 'number'
                  ? { max_output_tokens: payload.config.maxOutputTokens }
                  : {}),
              },
              ...(wantsJson
                ? {
                    response_format: payload.responseSchema
                      ? {
                          type: 'text',
                          mime_type: 'application/json',
                          schema: payload.responseSchema,
                        }
                      : { type: 'text', mime_type: 'application/json' },
                  }
                : {}),
            },
            reqOpts
          )
        : await (() => {
            const modelConfig = payload.config ? { ...payload.config } : {};
            if (candidate.model.startsWith('gemini-4') || candidate.model === 'gemini-helium') {
              delete modelConfig.temperature;
            }
            modelConfig.abortSignal = attemptController.signal;
            return client.models.generateContent({
              model: candidate.model,
              contents: payload.contents,
              config: modelConfig,
            });
          })();

      const text = isStringPrompt ? response?.output_text : response?.text;
      if (text && String(text).trim()) {
        recordModelSuccess(candidate.model);
        console.log(
          `[GenAI] ok model=${candidate.model} attempt=${attemptNo + 1}/${MAX_RETRIES + 1} retries=${retriesUsed} ms=${Date.now() - attemptStart}`
        );
        return { text: String(text), modelUsed: candidate.model, retriesUsed };
      }
      lastError = Object.assign(new Error(`Empty response from ${candidate.model}`), { status: 502 });
      console.warn(`[GenAI] empty model=${candidate.model} attempt=${attemptNo + 1} ms=${Date.now() - attemptStart}`);
    } catch (err: any) {
      if (payload.abortSignal?.aborted) {
        const abortErr = new Error('Đã hủy yêu cầu AI.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const effectiveErr = timedOut
        ? Object.assign(new Error(`AI timeout (${candidate.model})`), { status: 504 })
        : err;
      lastError = effectiveErr;
      const cooldownMs = recordModelCooldown(candidate.model, effectiveErr);
      const info = classifyGeminiQuotaError(effectiveErr);
      console.warn(
        `[GenAI] fail model=${candidate.model} status=${info.status} quotaKind=${info.quotaKind} retrySource=${info.retrySource} attempt=${attemptNo + 1}/${MAX_RETRIES + 1} cooldown=${Math.round(cooldownMs / 1000)}s ms=${Date.now() - attemptStart}`
      );

      // Fail fast on non-retryable auth/argument/daily-quota/unknown-quota errors
      if (!info.retryable || info.quotaKind === 'daily_quota' || info.quotaKind === 'unknown_quota') {
        throw effectiveErr;
      }

      if (attemptNo >= MAX_RETRIES) {
        break;
      }

      // Check whether any compatible model is currently available (skipping cooling ones!)
      let nextAvailable: Array<{ model: string; thinkingLevel: 'minimal' | 'low' }>;
      try {
        nextAvailable = filterAvailableModels(baseAttempts);
      } catch (coolErr: any) {
        // All compatible models are cooling down -> pause safely with exact retryAfterMs instead of hammering!
        throw coolErr;
      }

      retriesUsed += 1;
      const retryAfterHeader = getRetryAfterMs(effectiveErr);
      const switchingToDifferentModel = nextAvailable.some((m) => m.model !== candidate.model);
      const backoffMs = switchingToDifferentModel
        ? computeBackoffWithJitterMs(attemptNo, Math.min(baseBackoffMs, 1200), 2500, 0.35)
        : info.status === 503 || info.status === 429
        ? retryAfterHeader ?? computeBackoffWithJitterMs(attemptNo, baseBackoffMs, 8000, 0.35)
        : computeBackoffWithJitterMs(attemptNo, Math.min(800, baseBackoffMs), 4000, 0.3);

      // Never wait if waiting leaves too little time for the fallback model call
      const waitBudget = deadlineAt - Date.now() - 4000;
      if (nextAvailable.length > 0 && waitBudget > 0) {
        const safeWait = Math.min(backoffMs, waitBudget);
        if (safeWait > 20) {
          await sleepAbortableServer(safeWait, payload.abortSignal);
        }
      } else if (waitBudget <= 0) {
        break;
      }
    } finally {
      clearTimeout(timeoutHandle);
      if (payload.abortSignal) {
        payload.abortSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  // If the last failure was 503/429 and all models are now in cooldown, return structured cooldown error
  try {
    filterAvailableModels(baseAttempts);
  } catch (coolErr: any) {
    throw coolErr;
  }
  throw lastError;
}

function formatGeminiErrorMessage(err: any): string {
  return classifyGeminiHttpStatus(err).message;
}

function parseAiJsonSafely(rawText: string): any {
  try {
    return JSON.parse(rawText);
  } catch {
    const cleaned = rawText
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();
    return JSON.parse(cleaned);
  }
}

function extractMaterialFullContext(
  mat: any,
  options?: { compact?: boolean }
): {
  sourceText: string;
  knowledgeLines: string;
  outcomeLines: string;
  themeLines: string;
  validKnowledgeIds: string[];
  validOutcomeIds: string[];
  validThemeIds: string[];
} {
  const activeAnalysis = mat?.analysis || {};
  const skLen = Array.isArray(activeAnalysis.structuredKnowledge) ? activeAnalysis.structuredKnowledge.length : 0;
  const soLen = Array.isArray(activeAnalysis.structuredOutcomes) ? activeAnalysis.structuredOutcomes.length : 0;
  const stLen = Array.isArray(activeAnalysis.structuredThemes) ? activeAnalysis.structuredThemes.length : 0;
  const hasRichFrames = skLen >= 2 && soLen >= 2 && stLen >= 2;
  // Compact mode keeps 100% of confirmed K/Y/C frames verbatim and trims redundant raw excerpt to reduce latency
  const compact = Boolean(options?.compact);
  const maxTotalChars = hasRichFrames ? (compact ? 1800 : 5000) : (compact ? 5500 : 10000);
  const perPartCap = hasRichFrames ? (compact ? 1400 : 3500) : (compact ? 4000 : 7000);

  const fileTexts = Array.isArray(mat?.files)
    ? mat.files
        .filter((f: any) => f?.extractedText)
        .map((f: any) => `[${f.name}]: ${String(f.extractedText).replace(/\s+/g, ' ').trim().slice(0, perPartCap)}`)
        .join('\n')
    : '';
  const manual = mat?.manualText
    ? `[Nội dung GV]: ${String(mat.manualText).replace(/\s+/g, ' ').trim().slice(0, perPartCap)}`
    : '';
  const rawSummary = activeAnalysis.rawSummary
    ? `[Tóm tắt]: ${String(activeAnalysis.rawSummary).replace(/\s+/g, ' ').trim().slice(0, 1000)}`
    : '';
  const sourceText = [manual, fileTexts, rawSummary].filter(Boolean).join('\n').slice(0, maxTotalChars);

  const sk = Array.isArray(activeAnalysis.structuredKnowledge) && activeAnalysis.structuredKnowledge.length > 0
    ? activeAnalysis.structuredKnowledge
    : (activeAnalysis.coreKnowledge || []).map((k: any, i: number) =>
        typeof k === 'string'
          ? { id: `K${i + 1}`, content: k.replace(/^\[K\d+\]\s*/i, ''), sourceSection: '' }
          : k
      );
  const so = Array.isArray(activeAnalysis.structuredOutcomes) && activeAnalysis.structuredOutcomes.length > 0
    ? activeAnalysis.structuredOutcomes
    : (activeAnalysis.learningOutcomes || []).map((o: any, i: number) =>
        typeof o === 'string'
          ? { id: `Y${i + 1}`, outcome: o.replace(/^\[Y\d+\]\s*/i, ''), relatedKnowledgeIds: [`K${i + 1}`] }
          : o
      );
  const st = Array.isArray(activeAnalysis.structuredThemes) && activeAnalysis.structuredThemes.length > 0
    ? activeAnalysis.structuredThemes
    : (activeAnalysis.questionThemes || []).map((t: any, i: number) =>
        typeof t === 'string'
          ? { id: `C${i + 1}`, theme: t.replace(/^\[C\d+\]\s*/i, ''), relatedKnowledgeId: `K${i + 1}`, relatedOutcomeId: `Y${i + 1}` }
          : t
      );

  const knowledgeLines = sk
    .map((k: any, i: number) => `  [${k.id || `K${i + 1}`}] ${k.content}${k.sourceSection ? ` (Nguồn: ${k.sourceSection})` : ''}`)
    .join('\n');
  const outcomeLines = so
    .map((o: any, i: number) => `  [${o.id || `Y${i + 1}`}] ${o.outcome} (Liên kết: ${(o.relatedKnowledgeIds || []).join(', ')})`)
    .join('\n');
  const themeLines = st
    .map((t: any, i: number) => `  [${t.id || `C${i + 1}`}] ${t.theme} (Liên kết: ${t.relatedKnowledgeId || 'K1'}, ${t.relatedOutcomeId || 'Y1'})`)
    .join('\n');

  return {
    sourceText,
    knowledgeLines,
    outcomeLines,
    themeLines,
    validKnowledgeIds: sk.map((k: any, i: number) => k.id || `K${i + 1}`),
    validOutcomeIds: so.map((o: any, i: number) => o.id || `Y${i + 1}`),
    validThemeIds: st.map((t: any, i: number) => t.id || `C${i + 1}`),
  };
}

// Security middleware: Verify Firebase ID Token and Teacher Email before allowing teacher-only actions
const verifyTeacherAuth = async (req: Request, res: Response, next: () => void) => {
  const role = req.headers['x-role'] || req.headers['x-user-role'];
  const isStudent = req.headers['x-is-student'] === 'true' || req.query.isStudent === 'true';

  if (isStudent || role === 'student') {
    return res.status(403).json({
      error: 'Bảo mật: Học sinh không có quyền thực hiện thao tác quản trị của Giáo viên.',
    });
  }

  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const idToken = match?.[1]?.trim();

  if (!idToken) {
    return res.status(401).json({
      error: 'Yêu cầu xác thực Giáo viên (thiếu Authorization Bearer token). Vui lòng đăng nhập Google bằng tài khoản Giáo viên.',
    });
  }

  // Check short-lived cache
  const cached = verifiedTokenCache.get(idToken);
  if (cached && cached.expiresAt > Date.now()) {
    (req as any).teacherUser = cached;
    return next();
  }

  if (!firebaseWebApiKey) {
    return res.status(500).json({
      error: 'Máy chủ chưa cấu hình Firebase Web API Key để xác thực token.',
    });
  }

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseWebApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );

    if (!resp.ok) {
      return res.status(401).json({
        error: 'Phiên đăng nhập Giáo viên đã hết hạn hoặc token không hợp lệ. Vui lòng đăng nhập lại.',
      });
    }

    const data: any = await resp.json();
    const user = Array.isArray(data?.users) ? data.users[0] : null;
    if (!user) {
      return res.status(401).json({ error: 'Không xác minh được tài khoản Giáo viên.' });
    }

    const email = String(user.email || '').trim().toLowerCase();
    const emailVerified = Boolean(user.emailVerified);
    const uid = String(user.localId || '');

    if (!emailVerified || email !== BOOTSTRAP_TEACHER_EMAIL.toLowerCase()) {
      return res.status(403).json({
        error: `Tài khoản ${email || '(không rõ)'} không có quyền Giáo viên quản trị (${BOOTSTRAP_TEACHER_EMAIL}).`,
      });
    }

    const verifiedInfo = { email, uid, expiresAt: Date.now() + 90 * 1000 };
    verifiedTokenCache.set(idToken, verifiedInfo);
    if (verifiedTokenCache.size > 200) {
      const oldestKey = verifiedTokenCache.keys().next().value;
      if (oldestKey) verifiedTokenCache.delete(oldestKey);
    }

    (req as any).teacherUser = verifiedInfo;
    return next();
  } catch (err: any) {
    console.error('[Auth] Firebase token verification failed:', err);
    return res.status(401).json({
      error: 'Lỗi xác thực phiên đăng nhập Giáo viên. Vui lòng thử đăng nhập lại.',
    });
  }
};

// API Routes
app.get('/api/health', (req: Request, res: Response) => {
  res.json({
    status: 'ok',
    hasApiKey: !!aiClient,
    timestamp: new Date().toISOString(),
  });
});

type ShareEnvStatusReason =
  | 'ok'
  | 'not_deployed'
  | 'localhost'
  | 'http_error'
  | 'route_error'
  | 'wrong_content'
  | 'network_error';

type ShareEnvironmentLabel = 'production' | 'preview' | 'localhost';
type SharePublicUrlSource = 'env' | 'teacher_config' | 'runtime_host' | 'none';

interface ShareEnvProbeCacheEntry {
  reachable: boolean;
  status?: number;
  rootHttpStatus?: number;
  studentHttpStatus?: number;
  isAppHtml?: boolean;
  studentRouteOk?: boolean;
  reason: ShareEnvStatusReason;
  message: string;
  checkedAt: number;
}

const shareEnvProbeCache = new Map<string, ShareEnvProbeCacheEntry>();

function isPrivateOrLocalHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '0.0.0.0' || h === '127.0.0.1' || h === '::1') return true;
  if (h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true;
  if (/^169\.254\./.test(h) || /^0\./.test(h)) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true;
  return false;
}

function isPreviewDevHostname(hostname: string): boolean {
  const h = hostname.trim().toLowerCase();
  return h.startsWith('ais-dev-');
}

function isPrivateOrSpecialIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrSpecialIp(rawIp: string): boolean {
  const ip = String(rawIp || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);
  if (version === 4) {
    return isPrivateOrSpecialIpv4(ip);
  }
  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    // IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice(7);
      if (net.isIP(mapped) === 4) return isPrivateOrSpecialIpv4(mapped);
    }
    if (/^(fc|fd)/i.test(ip)) return true; // Unique local
    if (/^fe[89ab]/i.test(ip)) return true; // Link-local
    if (/^ff/i.test(ip)) return true; // Multicast
    if (/^2001:db8:/i.test(ip)) return true; // Documentation
    return false;
  }
  return true;
}

function validatePublicOriginCandidate(
  raw?: string,
  options?: { requireHttps?: boolean }
): { origin: string | null; hostname?: string; error?: string } {
  if (!raw || typeof raw !== 'string') {
    return { origin: null, error: 'Vui lòng nhập đường dẫn URL công khai.' };
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'MY_APP_URL') {
    return { origin: null, error: 'Đường dẫn URL chưa được cấu hình hợp lệ.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      origin: null,
      error: 'Đường dẫn không đúng định dạng URL (ví dụ hợp lệ: https://ten-mien-cua-ban.run.app).',
    };
  }

  const requireHttps = options?.requireHttps !== false;
  if (requireHttps && parsed.protocol !== 'https:') {
    return {
      origin: null,
      error: 'Chỉ chấp nhận đường dẫn công khai bảo mật bắt đầu bằng https://.',
    };
  }
  if (!requireHttps && parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      origin: null,
      error: 'Giao thức URL không hợp lệ.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      origin: null,
      error: 'Đường dẫn URL công khai không được chứa thông tin đăng nhập.',
    };
  }

  const hostname = parsed.hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname || !hostname.includes('.')) {
    return {
      origin: null,
      error: 'Tên miền công khai không hợp lệ.',
    };
  }
  if (net.isIP(hostname) !== 0) {
    return {
      origin: null,
      error: 'Không chấp nhận địa chỉ IP trực tiếp. Vui lòng dùng tên miền triển khai công khai (ví dụ .run.app).',
    };
  }
  if (isPrivateOrLocalHostname(hostname)) {
    return {
      origin: null,
      error: 'Không chấp nhận địa chỉ cục bộ (localhost) hoặc mạng nội bộ.',
    };
  }
  if (isPreviewDevHostname(hostname)) {
    return {
      origin: null,
      error: 'Đây là đường dẫn xem trước nội bộ (ais-dev-*), không phải URL công khai sau khi Publish.',
    };
  }

  return { origin: parsed.origin, hostname };
}

function parsePublicOriginEnv(raw?: string): string | null {
  const checked = validatePublicOriginCandidate(raw, { requireHttps: true });
  return checked.origin;
}

async function assertPublicDnsResolution(hostname: string): Promise<{ ok: boolean; error?: string }> {
  if (net.isIP(hostname) !== 0 || isPrivateOrLocalHostname(hostname) || isPreviewDevHostname(hostname)) {
    return {
      ok: false,
      error: 'Tên miền không hợp lệ cho địa chỉ công khai.',
    };
  }
  try {
    const records = await dnsLookup(hostname, { all: true, verbatim: true });
    if (!Array.isArray(records) || records.length === 0) {
      return {
        ok: false,
        error: `Không thể phân giải DNS cho tên miền ${hostname}.`,
      };
    }
    for (const rec of records) {
      if (!rec?.address || isPrivateOrSpecialIp(rec.address)) {
        return {
          ok: false,
          error: `Tên miền ${hostname} trỏ tới địa chỉ không phải mạng công khai hợp lệ.`,
        };
      }
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: `Không tìm thấy hoặc không thể phân giải tên miền ${hostname}. Vui lòng kiểm tra lại URL sau khi Publish.`,
    };
  }
}

function detectContainerEnvironment(rawHostname: string, requestOrigin: string): {
  isLocalhost: boolean;
  isPreviewDev: boolean;
  isPublishedContainer: boolean;
  environmentLabel: ShareEnvironmentLabel;
  envPublicOrigin: string | null;
} {
  const envAppUrl = typeof process.env.APP_URL === 'string' ? process.env.APP_URL.trim() : '';
  let appUrlHostname = '';
  try {
    if (envAppUrl && envAppUrl !== 'MY_APP_URL') {
      appUrlHostname = new URL(envAppUrl).hostname.toLowerCase();
    }
  } catch {
    appUrlHostname = '';
  }

  const kService = String(process.env.K_SERVICE || '').trim().toLowerCase();
  const nodeEnv = String(process.env.NODE_ENV || '').trim().toLowerCase();

  const isPreviewHost = isPreviewDevHostname(rawHostname);
  const isPreviewEnv =
    isPreviewDevHostname(appUrlHostname) || kService.startsWith('ais-dev-');
  const isLocalHost = isPrivateOrLocalHostname(rawHostname);

  const isPreviewDev = isPreviewHost || isPreviewEnv;
  const isLocalhost = isLocalHost && !isPreviewDev;
  const isPublishedContainer =
    !isLocalHost &&
    !isPreviewDev &&
    Boolean(requestOrigin) &&
    (nodeEnv === 'production' || Boolean(kService && !kService.startsWith('ais-dev-')) || Boolean(rawHostname.includes('.')));

  const environmentLabel: ShareEnvironmentLabel = isPublishedContainer
    ? 'production'
    : isPreviewDev
    ? 'preview'
    : 'localhost';

  const normalizeVercelHost = (raw?: string): string | null => {
    const cleaned = String(raw || '').trim();
    if (!cleaned) return null;
    return parsePublicOriginEnv(/^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`);
  };

  const envPublicOrigin =
    parsePublicOriginEnv(process.env.PUBLIC_APP_URL) ||
    parsePublicOriginEnv(process.env.SHARED_APP_URL) ||
    normalizeVercelHost(process.env.VERCEL_PROJECT_PRODUCTION_URL) ||
    (process.env.VERCEL_ENV === 'production' ? normalizeVercelHost(process.env.VERCEL_URL) : null) ||
    parsePublicOriginEnv(process.env.APP_URL);

  return {
    isLocalhost,
    isPreviewDev,
    isPublishedContainer,
    environmentLabel,
    envPublicOrigin,
  };
}

function resolveActivePublicOrigin(
  envPublicOrigin: string | null,
  isPublishedContainer: boolean,
  requestOrigin: string
): {
  realPublicOrigin: string;
  publicUrlSource: SharePublicUrlSource;
  configuredCustomUrl: string;
} {
  const stored = serverStorage.getPublicAppConfig();
  const customChecked = validatePublicOriginCandidate(stored.publicAppUrl, { requireHttps: true });
  const configuredCustomUrl = customChecked.origin || '';

  if (envPublicOrigin) {
    return {
      realPublicOrigin: envPublicOrigin,
      publicUrlSource: 'env',
      configuredCustomUrl,
    };
  }
  if (configuredCustomUrl) {
    return {
      realPublicOrigin: configuredCustomUrl,
      publicUrlSource: 'teacher_config',
      configuredCustomUrl,
    };
  }
  if (isPublishedContainer && requestOrigin) {
    const reqChecked = validatePublicOriginCandidate(requestOrigin, { requireHttps: true });
    if (reqChecked.origin) {
      return {
        realPublicOrigin: reqChecked.origin,
        publicUrlSource: 'runtime_host',
        configuredCustomUrl: '',
      };
    }
  }
  return {
    realPublicOrigin: '',
    publicUrlSource: 'none',
    configuredCustomUrl,
  };
}

function looksLikeAppHtmlDocument(contentType: string, bodyText: string): boolean {
  if (!contentType.includes('text/html') || !bodyText) return false;
  const hasHtml = /<html[\s>]/i.test(bodyText) || /<!doctype\s+html/i.test(bodyText);
  const hasAppShell =
    /id=["']root["']/i.test(bodyText) ||
    /<title[^>]*>.*(?:tin học|trợ lý|giáo viên|ai studio|vite).*<\/title>/i.test(bodyText) ||
    /\/assets\/.*\.js/i.test(bodyText);
  return hasHtml && hasAppShell;
}

async function probeAppUrl(baseOrigin: string): Promise<{
  reachable: boolean;
  status?: number;
  rootHttpStatus?: number;
  studentHttpStatus?: number;
  isAppHtml: boolean;
  studentRouteOk: boolean;
  reason: ShareEnvStatusReason;
  message: string;
}> {
  const originCheck = validatePublicOriginCandidate(baseOrigin, { requireHttps: true });
  if (!originCheck.origin || !originCheck.hostname) {
    return {
      reachable: false,
      status: 0,
      isAppHtml: false,
      studentRouteOk: false,
      reason: 'network_error',
      message: originCheck.error || 'Địa chỉ công khai không hợp lệ.',
    };
  }

  const dnsCheck = await assertPublicDnsResolution(originCheck.hostname);
  if (!dnsCheck.ok) {
    return {
      reachable: false,
      status: 0,
      isAppHtml: false,
      studentRouteOk: false,
      reason: 'network_error',
      message: dnsCheck.error || 'Không thể phân giải tên miền công khai.',
    };
  }

  const fetchSnippet = async (
    urlStr: string,
    allowSingleRedirect = true
  ): Promise<{ ok: boolean; status: number; contentType: string; bodyText: string; redirectError?: string }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(urlStr, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          Accept: 'text/html',
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        },
      });

      if (resp.status >= 300 && resp.status < 400 && allowSingleRedirect) {
        const location = resp.headers.get('location');
        if (location) {
          try {
            const nextUrl = new URL(location, urlStr);
            if (nextUrl.origin === originCheck.origin && nextUrl.protocol === 'https:') {
              return fetchSnippet(nextUrl.toString(), false);
            }
          } catch {
            // Fall through and return 3xx status
          }
          return {
            ok: false,
            status: resp.status,
            contentType: '',
            bodyText: '',
            redirectError: `Địa chỉ chuyển hướng sang tên miền khác (HTTP ${resp.status}). Vui lòng kiểm tra lại đúng URL công khai cuối cùng sau khi Publish.`,
          };
        }
      }

      const contentType = String(resp.headers.get('content-type') || '').toLowerCase();
      const bodyText =
        resp.ok && contentType.includes('text/html') ? (await resp.text()).slice(0, 12000) : '';
      return { ok: resp.ok, status: resp.status, contentType, bodyText };
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    const rootRes = await fetchSnippet(`${originCheck.origin}/`);
    if (rootRes.redirectError) {
      return {
        reachable: false,
        status: rootRes.status,
        rootHttpStatus: rootRes.status,
        isAppHtml: false,
        studentRouteOk: false,
        reason: 'http_error',
        message: rootRes.redirectError,
      };
    }
    if (rootRes.status < 200 || rootRes.status >= 300) {
      return {
        reachable: false,
        status: rootRes.status,
        rootHttpStatus: rootRes.status,
        isAppHtml: false,
        studentRouteOk: false,
        reason: 'http_error',
        message: `Địa chỉ triển khai công khai (${originCheck.origin}) trả về mã lỗi HTTP ${rootRes.status}. Ứng dụng có thể chưa được Publish hoặc phiên triển khai chưa sẵn sàng.`,
      };
    }

    const rootLooksValid = looksLikeAppHtmlDocument(rootRes.contentType, rootRes.bodyText);
    if (!rootLooksValid) {
      return {
        reachable: false,
        status: rootRes.status,
        rootHttpStatus: rootRes.status,
        isAppHtml: false,
        studentRouteOk: false,
        reason: 'wrong_content',
        message: `Địa chỉ (${originCheck.origin}) phản hồi HTTP ${rootRes.status} nhưng nội dung trả về không phải trang HTML của ứng dụng.`,
      };
    }

    const studentRes = await fetchSnippet(`${originCheck.origin}/?mode=student`);
    const studentOk =
      !studentRes.redirectError &&
      studentRes.status >= 200 &&
      studentRes.status < 300 &&
      looksLikeAppHtmlDocument(studentRes.contentType, studentRes.bodyText);

    if (!studentOk) {
      return {
        reachable: false,
        status: studentRes.status,
        rootHttpStatus: rootRes.status,
        studentHttpStatus: studentRes.status,
        isAppHtml: true,
        studentRouteOk: false,
        reason: 'route_error',
        message:
          studentRes.redirectError ||
          `Trang chủ hoạt động (HTTP ${rootRes.status}) nhưng đường dẫn học sinh (/?mode=student) trả lỗi HTTP ${studentRes.status}. Vui lòng kiểm tra cấu hình định tuyến trước khi gửi link.`,
      };
    }

    return {
      reachable: true,
      status: studentRes.status,
      rootHttpStatus: rootRes.status,
      studentHttpStatus: studentRes.status,
      isAppHtml: true,
      studentRouteOk: true,
      reason: 'ok',
      message: 'Đường dẫn công khai và cổng học sinh đã được xác minh sẵn sàng hoạt động!',
    };
  } catch {
    return {
      reachable: false,
      status: 0,
      isAppHtml: false,
      studentRouteOk: false,
      reason: 'network_error',
      message: `Không thể kết nối tới địa chỉ triển khai (${originCheck.origin}). Vui lòng kiểm tra trạng thái Publish trên Google AI Studio / Cloud Run và thử lại.`,
    };
  }
}

function generateUniqueServerShareCode(prefix: 'TH' | 'PIN', ownerId: string): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 25; attempt++) {
    const bytes = crypto.randomBytes(6);
    let suffix = '';
    for (let i = 0; i < 6; i++) {
      suffix += alphabet[bytes[i] % alphabet.length];
    }
    const candidate = `${prefix}-${suffix}`;
    const taken =
      prefix === 'TH'
        ? serverStorage.isWorksheetShareCodeTakenByOther(candidate, ownerId)
        : serverStorage.isGameShareCodeTakenByOther(candidate, ownerId);
    if (!taken) return candidate;
  }
  return `${prefix}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function sanitizeWorksheetForStudent(ws: any) {
  if (!ws) return ws;
  const {
    sourceMaterialId: _smId,
    sourceMaterialName: _smName,
    analysisVersion: _av,
    qualityAuditReport: _qar,
    ownerUid: _ownerUid,
    ...rest
  } = ws;
  const exercises = Array.isArray(rest.exercises)
    ? rest.exercises.map((ex: any) => {
        if (!ex || typeof ex !== 'object') return ex;
        const {
          sourceMaterialId: _eSmId,
          analysisVersion: _eAv,
          validationErrors: _eVe,
          isValid: _eIv,
          teacherAnswerKey: _tak,
          correctOption: _co,
          isTrueStatement: _its,
          fillAnswers: _fa,
          ...exRest
        } = ex;
        return exRest;
      })
    : [];
  return { ...rest, exercises };
}

function sanitizeGameForStudent(game: any) {
  if (!game) return game;
  const {
    sourceMaterialId: _smId,
    analysisVersion: _av,
    qualityAuditReport: _qar,
    ownerUid: _ownerUid,
    ...rest
  } = game;
  return rest;
}

async function buildShareEnvResponsePayload(req: Request, forceRefresh: boolean) {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const rawHostname = rawHost.split(':')[0].toLowerCase();
  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const safeProto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
  const requestOrigin = rawHost ? `${safeProto}://${rawHost}` : '';

  const env = detectContainerEnvironment(rawHostname, requestOrigin);
  const { realPublicOrigin, publicUrlSource, configuredCustomUrl } = resolveActivePublicOrigin(
    env.envPublicOrigin,
    env.isPublishedContainer,
    requestOrigin
  );
  const publicUrlConfigured = Boolean(realPublicOrigin);
  const checkedAt = new Date().toISOString();

  if (!publicUrlConfigured) {
    const reason: ShareEnvStatusReason = env.environmentLabel === 'localhost' ? 'localhost' : 'not_deployed';
    const message =
      env.environmentLabel === 'localhost'
        ? 'Ứng dụng đang chạy trên máy cục bộ (localhost). Dữ liệu đã có thể lưu bình thường, nhưng chưa có đường dẫn công khai thực tế để gửi học sinh. Thầy/Cô cần Publish ứng dụng trước.'
        : 'Ứng dụng đang chạy trong môi trường xem trước (Preview) của Google AI Studio và chưa có URL triển khai công khai. Đây không phải lỗi lưu dữ liệu — Thầy/Cô chỉ cần bấm Publish, sau đó mở ứng dụng từ URL công khai hoặc nhập URL đã Publish vào mục cấu hình bên dưới.';

    return {
      origin: requestOrigin,
      host: rawHost,
      isLocalhost: env.isLocalhost,
      isPreviewDev: env.isPreviewDev,
      isPublishedContainer: env.isPublishedContainer,
      environmentLabel: env.environmentLabel,
      publicUrlSource: 'none' as SharePublicUrlSource,
      configuredCustomUrl,
      publicOrigin: '',
      publicOriginCandidate: '',
      publicUrlConfigured: false,
      publishedReachable: false,
      studentRouteOk: false,
      isAppHtml: false,
      statusReason: reason,
      statusMessage: message,
      checkedAt,
    };
  }

  let probeResult: ShareEnvProbeCacheEntry;
  if (env.isPublishedContainer && realPublicOrigin === requestOrigin && !forceRefresh) {
    probeResult = {
      reachable: true,
      status: 200,
      rootHttpStatus: 200,
      studentHttpStatus: 200,
      isAppHtml: true,
      studentRouteOk: true,
      reason: 'ok',
      message: 'Đường dẫn công khai đã sẵn sàng để tạo link và mã QR gửi cho học sinh!',
      checkedAt: Date.now(),
    };
  } else {
    const cached = shareEnvProbeCache.get(realPublicOrigin);
    if (!forceRefresh && cached && Date.now() - cached.checkedAt < 30_000) {
      probeResult = cached;
    } else {
      const checked = await probeAppUrl(realPublicOrigin);
      probeResult = { ...checked, checkedAt: Date.now() };
      shareEnvProbeCache.set(realPublicOrigin, probeResult);
    }
  }

  return {
    origin: requestOrigin,
    host: rawHost,
    isLocalhost: env.isLocalhost,
    isPreviewDev: env.isPreviewDev,
    isPublishedContainer: env.isPublishedContainer,
    environmentLabel: env.environmentLabel,
    publicUrlSource,
    configuredCustomUrl,
    publicOrigin: probeResult.reachable ? realPublicOrigin : '',
    publicOriginCandidate: realPublicOrigin,
    publicUrlConfigured: true,
    publishedReachable: probeResult.reachable,
    publishedHttpStatus: probeResult.status,
    rootHttpStatus: probeResult.rootHttpStatus,
    studentHttpStatus: probeResult.studentHttpStatus,
    isAppHtml: probeResult.isAppHtml,
    studentRouteOk: probeResult.studentRouteOk,
    statusReason: probeResult.reason,
    statusMessage: probeResult.message,
    checkedAt,
  };
}

// Public read-only endpoint reporting current hosting environment & verified public URL (NO fabricated ais-pre URLs)
app.get('/api/share/env', async (req: Request, res: Response) => {
  const forceRefresh = req.query.refresh === '1';
  const payload = await buildShareEnvResponsePayload(req, forceRefresh);
  return res.json(payload);
});

// Teacher-only endpoint to verify and save a real published public URL
app.post('/api/share/config', verifyTeacherAuth, async (req: Request, res: Response) => {
  const rawUrl = typeof req.body?.publicAppUrl === 'string' ? req.body.publicAppUrl.trim() : '';
  const candidate = validatePublicOriginCandidate(rawUrl, { requireHttps: true });
  if (!candidate.origin || !candidate.hostname) {
    return res.status(400).json({
      error: candidate.error || 'Đường dẫn công khai không hợp lệ.',
    });
  }

  const probe = await probeAppUrl(candidate.origin);
  if (!probe.reachable) {
    const statusCode =
      probe.reason === 'http_error' || probe.reason === 'route_error' || probe.reason === 'wrong_content'
        ? 422
        : 502;
    return res.status(statusCode).json({
      error: probe.message,
      probe,
    });
  }

  const verifiedAt = new Date().toISOString();
  serverStorage.setPublicAppConfig(candidate.origin, verifiedAt);
  shareEnvProbeCache.set(candidate.origin, {
    ...probe,
    checkedAt: Date.now(),
  });

  const payload = await buildShareEnvResponsePayload(req, false);
  return res.json({
    success: true,
    savedUrl: candidate.origin,
    verifiedAt,
    env: payload,
  });
});

// Teacher-only endpoint to clear custom configured public URL
app.delete('/api/share/config', verifyTeacherAuth, async (req: Request, res: Response) => {
  const existing = serverStorage.getPublicAppConfig();
  if (existing.publicAppUrl) {
    shareEnvProbeCache.delete(existing.publicAppUrl);
  }
  serverStorage.clearPublicAppConfig();
  const payload = await buildShareEnvResponsePayload(req, true);
  return res.json({
    success: true,
    env: payload,
  });
});

// Generic AI generate endpoint (Teacher only, NO static generic fallback)
app.post('/api/ai/generate', verifyTeacherAuth, async (req: Request, res: Response) => {
  const { prompt, systemInstruction } = req.body;

  if (!prompt) {
    return res.status(400).json({ error: 'Prompt is required' });
  }

  if (!aiClient) {
    return res.status(503).json({
      error: 'Dịch vụ AI chưa được cấu hình (thiếu GEMINI_API_KEY).',
    });
  }

  try {
    const { text } = await callGeminiWithFailover(aiClient, {
      contents: prompt,
      config: {
        systemInstruction:
          systemInstruction ||
          'Bạn là chuyên gia sư phạm Tiểu học môn Tin học tại Việt Nam. Trả lời chi tiết, chuẩn mực chương trình GDPT 2018 (bộ sách Kết nối tri thức), ngôn ngữ sư phạm trong sáng, thân thiện, dễ hiểu cho lứa tuổi học sinh lớp 3, 4, 5.',
      },
      timeoutMs: 30000,
    });

    return res.json({ result: text, source: 'gemini' });
  } catch (error: any) {
    console.error('Gemini API call failed:', error);
    return res.status(503).json({
      error: formatGeminiErrorMessage(error),
    });
  }
});

// Dedicated Worksheet AI endpoint (Teacher only, requires verified materialId or verified lesson entry)
app.post('/api/ai/worksheet', verifyTeacherAuth, async (req: Request, res: Response) => {
  const {
    materialId,
    grade,
    lessonTitle,
    studentType = 'Phiếu thực hành',
    exerciseCount = 10,
    formatDistribution,
    cognitiveDistribution,
    schoolName = 'Trường Tiểu học Lạc Long Quân',
    teacherName = 'Nguyễn Ân Nhân',
    includeExtensionQuestions = false,
  } = req.body;

  if (!grade || !lessonTitle) {
    return res.status(400).json({ error: 'grade and lessonTitle are required' });
  }

  if (!aiClient) {
    return res.status(503).json({
      error: 'Dịch vụ AI chưa được cấu hình. Vui lòng thiết lập khóa GEMINI_API_KEY trên máy chủ.',
    });
  }

  let groundedContext = '';
  let sourceMaterialName = '';
  let analysisVersion = '';
  let strictCtx: {
    validKnowledgeIds: string[];
    validOutcomeIds: string[];
    validThemeIds: string[];
    sourceText: string;
  } = { validKnowledgeIds: [], validOutcomeIds: [], validThemeIds: [], sourceText: '' };

  if (materialId) {
    const mat = serverStorage.getMaterial(materialId);
    if (
      !mat ||
      serverStorage.isLegacyUngroundedMaterial(mat) ||
      mat.grade !== grade ||
      mat.lessonTitle !== lessonTitle ||
      mat.analysis?.isConfirmedByTeacher !== true ||
      mat.analysis?.isMatchLesson === false
    ) {
      return res.status(400).json({
        error: 'Tài liệu nguồn chưa khớp bài học, không hợp lệ hoặc chưa được Giáo viên xác nhận.',
      });
    }
    const ctx = extractMaterialFullContext(mat, { compact: true });
    groundedContext = `KHO KIẾN THỨC NGUỒN ĐÃ XÁC NHẬN:\n${ctx.knowledgeLines}\nYCCĐ:\n${ctx.outcomeLines}\nCHỦ ĐỀ:\n${ctx.themeLines}\nNỘI DUNG GỐC:\n${ctx.sourceText}`;
    sourceMaterialName = mat.analysis?.sourceDescription || lessonTitle;
    analysisVersion = mat.analysis?.analysisVersion || '';
    strictCtx = {
      validKnowledgeIds: ctx.validKnowledgeIds,
      validOutcomeIds: ctx.validOutcomeIds,
      validThemeIds: ctx.validThemeIds,
      sourceText: `${ctx.sourceText}\n${ctx.knowledgeLines}\n${ctx.outcomeLines}\n${ctx.themeLines}`,
    };
  } else {
    const exactVerified = hasExactVerifiedCurriculumAnalysis(grade, lessonTitle);
    if (!exactVerified) {
      return res.status(400).json({
        error: `Bài "${lessonTitle}" (${grade}) chưa có tài liệu nguồn được Giáo viên phân tích và xác nhận. Vui lòng phân tích & xác nhận tài liệu ở Bước 1 trước khi tạo phiếu.`,
      });
    }
    groundedContext = `KIẾN THỨC CHUẨN ĐÃ XÁC MINH:\n${exactVerified.coreKnowledge.map((k) => `[${k.id}] ${k.content}`).join('\n')}\nYCCĐ:\n${exactVerified.learningOutcomes.map((y) => `[${y.id}] ${y.outcome}`).join('\n')}\nCHỦ ĐỀ:\n${exactVerified.questionThemes.map((c) => `[${c.id}] ${c.theme}`).join('\n')}`;
    sourceMaterialName = exactVerified.sourceDescription;
    strictCtx = {
      validKnowledgeIds: exactVerified.coreKnowledge.map((k) => k.id),
      validOutcomeIds: exactVerified.learningOutcomes.map((y) => y.id),
      validThemeIds: exactVerified.questionThemes.map((c) => c.id),
      sourceText: groundedContext,
    };
  }

  const requestedCount = Math.max(1, Math.min(50, Number(exerciseCount) || 10));

  try {
    const prompt = `Bạn là Chuyên gia Sư phạm môn Tin học Tiểu học Việt Nam (Chương trình GDPT 2018 - Bộ sách Kết nối tri thức).
Hãy soạn một Phiếu học tập A4 bám sát CHẶT CHẼ tài liệu nguồn sau đây:
- Khối lớp: ${grade}
- Tên bài dạy: ${lessonTitle}
- Dạng phiếu: ${studentType}
- TỔNG SỐ LƯỢNG BÀI TẬP: ĐÚNG CHÍNH XÁC ${requestedCount} bài tập (đánh số liên tục từ Câu 1 đến Câu ${requestedCount}).
- Chế độ mở rộng ngoài tài liệu: ${includeExtensionQuestions ? 'ĐƯỢC PHÉP thêm tối đa 1-2 câu vận dụng thực tế cùng chủ đề (đánh dấu isExtension: true)' : 'KHÔNG ĐƯỢC PHÉP (100% câu hỏi phải xuất phát trực tiếp từ tài liệu nguồn bên dưới, isExtension: false)'}.

${groundedContext}

QUY ĐỊNH BẮT BUỘC VỀ DỮ LIỆU MỖI BÀI TẬP:
- "instruction": Lời hướng dẫn cách làm bài ngắn gọn cho học sinh.
- "questionText": NỘI DUNG CÂU HỎI KIẾN THỨC CỤ THỂ (Cấm dùng lời hướng dẫn làm questionText).
- "options": Mảng đúng 4 phương án khác nhau ["A. ...", "B. ...", "C. ...", "D. ..."] cho trắc nghiệm.
- "sourceCitation": Trích dẫn chính xác mục/trang/đoạn trong tài liệu.
- "knowledgeId": Mã kiến thức hợp lệ (${strictCtx.validKnowledgeIds.join('/')}).
- "outcomeId": Mã YCCĐ hợp lệ (${strictCtx.validOutcomeIds.join('/')}).
- "themeId": Mã chủ đề hợp lệ (${strictCtx.validThemeIds.join('/')}).
- "isExtension": boolean.
- TUYỆT ĐỐI KHÔNG tự bịa câu hỏi chung chung về an toàn phòng máy, bảo quản dữ liệu hay công cụ phần mềm khác bài.

Trả về JSON:
{
  "schoolName": "${schoolName}",
  "grade": "${grade}",
  "lessonTitle": "${lessonTitle}",
  "studentType": "${studentType}",
  "bonusStarChallenge": "⭐ Câu hỏi thử thách bám sát bài ${lessonTitle}",
  "exercises": [
    {
      "id": "ex1",
      "type": "multiple_choice",
      "title": "Câu 1: ...",
      "instruction": "...",
      "questionText": "...",
      "content": "...",
      "options": ["A. ...", "B. ...", "C. ...", "D. ..."],
      "correctOption": "A",
      "teacherAnswerKey": "...",
      "cognitiveLevel": "Nhận biết",
      "sourceCitation": "...",
      "knowledgeId": "${strictCtx.validKnowledgeIds[0] || 'K1'}",
      "outcomeId": "${strictCtx.validOutcomeIds[0] || 'Y1'}",
      "themeId": "${strictCtx.validThemeIds[0] || 'C1'}",
      "isExtension": false,
      "answerAreaLines": 2
    }
  ]
}`;

    const { text } = await callGeminiWithFailover(aiClient, {
      contents: prompt,
      responseSchema: WORKSHEET_EXERCISES_JSON_SCHEMA,
      config: { responseMimeType: 'application/json' },
      timeoutMs: 22000,
    });

    const json = parseAiJsonSafely(text || '{}');
    if (json.exercises && Array.isArray(json.exercises) && json.exercises.length > 0) {
      const validation = validateWorksheetExercises(json.exercises, grade, lessonTitle, {
        validKnowledgeIds: strictCtx.validKnowledgeIds,
        validOutcomeIds: strictCtx.validOutcomeIds,
        validThemeIds: strictCtx.validThemeIds,
        includeExtensionQuestions: Boolean(includeExtensionQuestions),
        sourceReferenceText: strictCtx.sourceText,
      });
      const validExercises = validation.repairedExercises
        .filter((ex) => ex.isValid !== false)
        .slice(0, requestedCount)
        .map((ex, idx) => {
          const cleanT = (ex.title || '').replace(/^(Bài|Câu)\s*\d+[\.:]?\s*/i, '').trim();
          const isExt = Boolean(includeExtensionQuestions && ex.isExtension);
          return {
            ...ex,
            title: isExt && !cleanT.toLowerCase().includes('vận dụng mở rộng')
              ? `Câu ${idx + 1}: [Câu hỏi vận dụng mở rộng] ${cleanT || 'Vận dụng thực tế'}`
              : `Câu ${idx + 1}: ${cleanT || 'Bài tập củng cố'}`,
            lessonTitle,
            isExtension: isExt,
            ...(materialId ? { sourceMaterialId: materialId } : {}),
            ...(analysisVersion ? { analysisVersion } : {}),
          };
        });

      if (validExercises.length === 0) {
        return res.status(422).json({
          error: 'AI tạo câu hỏi chưa đạt chuẩn kiểm định nguồn hoặc thiếu mã truy vết K/Y/C. Vui lòng bấm tạo lại.',
        });
      }

      json.id = `ws-${Date.now()}`;
      json.exercises = validExercises;
      json.requestedCount = requestedCount;
      json.actualCount = validExercises.length;
      if (validExercises.length < requestedCount) {
        json.generationWarning = `Chỉ có ${validExercises.length}/${requestedCount} câu hỏi đạt chuẩn kiểm định nguồn (hệ thống từ chối bù câu hỏi chung chung).`;
      }
      if (materialId) json.sourceMaterialId = materialId;
      if (sourceMaterialName) json.sourceMaterialName = sourceMaterialName;
      if (analysisVersion) json.analysisVersion = analysisVersion;
      json.formatDistribution = formatDistribution;
      json.cognitiveDistribution = cognitiveDistribution;
      json.createdAt = new Date().toISOString();
      serverStorage.saveWorksheet(json);
      return res.json({ worksheet: json, source: 'gemini' });
    }

    return res.status(502).json({
      error: 'Phản hồi từ AI không đúng cấu trúc phiếu học tập. Vui lòng thử lại.',
    });
  } catch (error: any) {
    console.error('Gemini worksheet call failed:', error);
    const info = classifyGeminiHttpStatus(error);
    return res.status(info.status).json({
      success: false,
      retryable: info.retryable,
      error: `Không thể tạo phiếu học tập qua AI: ${info.message}`,
    });
  }
});

// Share a worksheet to generate student link & code (Teacher only)
app.post('/api/worksheets/share', verifyTeacherAuth, (req: Request, res: Response) => {
  const { worksheet } = req.body;
  if (!worksheet || !worksheet.id || typeof worksheet.id !== 'string') {
    return res.status(400).json({ error: 'Phiếu học tập không hợp lệ (thiếu mã phiếu).' });
  }
  if (!Array.isArray(worksheet.exercises) || worksheet.exercises.length === 0) {
    return res.status(400).json({ error: 'Phiếu học tập chưa có câu hỏi nào để xuất bản.' });
  }

  const safeId = worksheet.id.trim().slice(0, 128);
  const existing = serverStorage.getWorksheet(safeId);

  let shareCode = typeof worksheet.shareCode === 'string' ? worksheet.shareCode.trim().toUpperCase() : '';
  if (!shareCode && existing?.shareCode) {
    shareCode = String(existing.shareCode).trim().toUpperCase();
  }
  if (!shareCode || serverStorage.isWorksheetShareCodeTakenByOther(shareCode, safeId)) {
    shareCode = generateUniqueServerShareCode('TH', safeId);
  }

  const nowIso = new Date().toISOString();
  const isPublished = worksheet.isPublished === false ? false : true;
  const savedWorksheet = {
    ...worksheet,
    id: safeId,
    shareCode,
    isPublished,
    publishedAt: worksheet.publishedAt || existing?.publishedAt || nowIso,
    isApprovedByTeacher: worksheet.isApprovedByTeacher !== false,
    exercises: worksheet.exercises.map((ex: any, i: number) => normalizeWorksheetExercise(ex, i)),
  };

  serverStorage.saveWorksheet(savedWorksheet);

  return res.json({
    success: true,
    id: savedWorksheet.id,
    shareCode: savedWorksheet.shareCode,
    isPublished: savedWorksheet.isPublished,
    publishedAt: savedWorksheet.publishedAt,
  });
});

// Toggle worksheet open/closed state for student submissions (Teacher only)
app.patch('/api/worksheets/:id/publish', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id } = req.params;
  const { isPublished } = req.body || {};
  if (typeof isPublished !== 'boolean') {
    return res.status(400).json({ error: 'Trạng thái isPublished phải là true hoặc false.' });
  }
  const updated = serverStorage.updateWorksheetPublishState(id, isPublished);
  if (!updated) {
    return res.status(404).json({ error: 'Không tìm thấy phiếu học tập trên máy chủ.' });
  }
  return res.json({
    success: true,
    id: updated.id,
    shareCode: updated.shareCode,
    isPublished: updated.isPublished,
    publishedAt: updated.publishedAt,
  });
});

// Get a worksheet by ID or shareCode (public for student portal)
app.get('/api/worksheets/:id', (req: Request, res: Response) => {
  const { id } = req.params;
  const ws = serverStorage.getWorksheet(id);
  if (!ws) {
    return res.status(404).json({ error: 'Không tìm thấy phiếu học tập với mã này.' });
  }
  if (ws.isPublished === false) {
    return res.status(403).json({
      closed: true,
      error: 'Phiếu học tập này hiện đang tạm đóng nhận bài bởi Thầy/Cô. Các em vui lòng quay lại sau khi Thầy/Cô mở lại nhé!',
    });
  }
  return res.json({ worksheet: sanitizeWorksheetForStudent(ws) });
});

// Student submits their completed worksheet (Server-authoritative grading & duplicate guard!)
app.post('/api/worksheets/:id/submissions', (req: Request, res: Response) => {
  const { id } = req.params;
  const ws = serverStorage.getWorksheet(id);
  if (!ws) {
    return res.status(404).json({ error: 'Không tìm thấy phiếu học tập để nộp bài.' });
  }
  if (ws.isPublished === false) {
    return res.status(403).json({
      closed: true,
      error: 'Phiếu học tập đã được Thầy/Cô đóng nhận bài. Không thể nộp thêm bài mới.',
    });
  }

  const submission = req.body || {};
  const cleanName = typeof submission.studentName === 'string' ? submission.studentName.trim().slice(0, 150) : '';
  if (!cleanName) {
    return res.status(400).json({ error: 'Họ và tên học sinh là bắt buộc.' });
  }

  // Always recompute objective grades & counts on the server; NEVER trust client-sent score/status/stars!
  const graded = gradeWorksheetSubmission(ws, submission.rawAnswers, submission.answers);
  const canonicalWsId = ws.id;
  const subId =
    typeof submission.id === 'string' && /^[a-zA-Z0-9_\-]{4,128}$/.test(submission.id.trim())
      ? submission.id.trim()
      : generateUniqueId('sub');
  const idempotencyKey =
    typeof submission.idempotencyKey === 'string' && submission.idempotencyKey.trim()
      ? submission.idempotencyKey.trim().slice(0, 128)
      : subId;
  const receiptToken = crypto.randomBytes(16).toString('hex');

  const normClass =
    String(submission.className || '').trim().slice(0, 50) ||
    `${String(ws.grade || '3').replace(/[^0-9]/g, '') || '3'}/1`;
  const record = {
    id: subId,
    worksheetId: canonicalWsId,
    worksheetShareCode: ws.shareCode || submission.worksheetShareCode,
    version: ws.analysisVersion || ws.publishedAt || undefined,
    lessonTitle: ws.lessonTitle || submission.lessonTitle || 'Bài học Tin học',
    grade: ws.grade || submission.grade || 'Lớp 3',
    studentKey: normalizeStudentKey(cleanName, normClass, ws.grade || submission.grade),
    studentName: cleanName,
    className: normClass,
    computerNumber: String(submission.computerNumber || '').trim().slice(0, 50) || 'Máy 01',
    submittedAt:
      typeof submission.submittedAt === 'string' && !Number.isNaN(Date.parse(submission.submittedAt))
        ? submission.submittedAt
        : new Date().toISOString(),
    bonusAnswer:
      typeof submission.bonusAnswer === 'string' ? submission.bonusAnswer.trim().slice(0, 2000) : '',
    timeSpentSeconds:
      typeof submission.timeSpentSeconds === 'number'
        ? Math.min(86400, Math.max(0, Math.round(submission.timeSpentSeconds)))
        : 0,
    answers: graded.answers,
    rawAnswers: submission.rawAnswers && typeof submission.rawAnswers === 'object' ? submission.rawAnswers : undefined,
    exerciseScores: graded.exerciseScores,
    detailedResults: graded.detailedResults,
    questionSnapshots: buildWorksheetQuestionSnapshots(ws),
    score: graded.score,
    provisionalScore: graded.provisionalScore,
    autoGradedScore: graded.autoGradedScore,
    officialScore: graded.officialScore,
    manualPendingCount: graded.manualPendingCount,
    correctCount: graded.correctCount,
    incorrectCount: graded.incorrectCount,
    partialCount: graded.partialCount,
    unansweredCount: graded.unansweredCount,
    stars: graded.stars,
    status: graded.status,
    teacherComment: graded.teacherComment,
    idempotencyKey,
    verifiedByServer: true,
    sheetsSyncStatus: 'pending' as const,
    receiptToken,
  };

  try {
    const { record: saved, duplicate } = serverStorage.addSubmission(canonicalWsId, record);
    const { receiptToken: savedReceiptToken, ...safeSaved } = saved;
    // Release answer keys / explanations strictly AFTER confirmed submission
    const answerKeys: Record<string, any> = {};
    if (Array.isArray(ws.exercises)) {
      for (const ex of ws.exercises) {
        if (ex && ex.id) {
          answerKeys[ex.id] = {
            ...(ex.teacherAnswerKey !== undefined ? { teacherAnswerKey: ex.teacherAnswerKey } : {}),
            ...(ex.correctOption !== undefined ? { correctOption: ex.correctOption } : {}),
            ...(ex.isTrueStatement !== undefined ? { isTrueStatement: ex.isTrueStatement } : {}),
            ...(ex.fillAnswers !== undefined ? { fillAnswers: ex.fillAnswers } : {}),
          };
        }
      }
    }
    return res.json({
      success: true,
      duplicate,
      verifiedByServer: true,
      submissionId: saved.id,
      receiptToken: savedReceiptToken || receiptToken,
      submission: safeSaved,
      answerKeys,
    });
  } catch (err: any) {
    console.error('[Submissions] Persist failed:', err);
    return res.status(500).json({ error: 'Máy chủ gặp sự cố khi lưu bài nộp. Em vui lòng thử lại sau ít giây!' });
  }
});

// Student queries ONLY their own submission receipt using receiptToken (Teacher bypasses via Bearer token)
app.get('/api/worksheets/:id/submissions/:subId', async (req: Request, res: Response) => {
  const { id, subId } = req.params;
  const ws = serverStorage.getWorksheet(id);
  const canonicalWsId = ws?.id || id;
  const sub = serverStorage.getSubmission(canonicalWsId, subId);
  if (!sub) {
    return res.status(404).json({ error: 'Không tìm thấy kết quả bài nộp.' });
  }

  const providedToken = String(req.query.receiptToken || '').trim();
  const storedToken = String(sub.receiptToken || '').trim();
  const tokenMatch =
    providedToken.length > 0 &&
    storedToken.length === providedToken.length &&
    crypto.timingSafeEqual(Buffer.from(providedToken), Buffer.from(storedToken));

  if (tokenMatch) {
    const { receiptToken: _rt, ...safeSub } = sub;
    return res.json({ submission: safeSub });
  }

  // Fallback: require teacher auth
  return verifyTeacherAuth(req, res, () => {
    const { receiptToken: _rt, ...safeSub } = sub;
    return res.json({ submission: safeSub });
  });
});

// Teacher views all submissions for a worksheet (Protected)
app.get('/api/worksheets/:id/submissions', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id } = req.params;
  const ws = serverStorage.getWorksheet(id);
  const canonicalWsId = ws?.id || id;
  const list = serverStorage.getSubmissions(canonicalWsId).map((s: any) => {
    const { receiptToken: _rt, ...safe } = s || {};
    return safe;
  });
  return res.json({ submissions: list });
});

// Teacher views all submissions across all lessons / worksheets (Protected)
app.get('/api/submissions', verifyTeacherAuth, (req: Request, res: Response) => {
  const allSubmissions = serverStorage.getAllSubmissions().map((s: any) => {
    const { receiptToken: _rt, ...safe } = s || {};
    return safe;
  });
  return res.json({ submissions: allSubmissions });
});

// Teacher grades / evaluates a student submission (Protected)
app.patch('/api/worksheets/:id/submissions/:subId', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id, subId } = req.params;
  const {
    score,
    stars,
    teacherComment,
    exerciseScores,
    status,
    officialScore,
    provisionalScore,
    questionNotes,
    remediationCompleted,
    remediationAt,
    teacherReviewedAt,
  } = req.body;

  const updated = serverStorage.updateSubmission(id, subId, {
    ...(score !== undefined ? { score } : {}),
    ...(stars !== undefined ? { stars } : {}),
    ...(teacherComment !== undefined ? { teacherComment } : {}),
    ...(exerciseScores !== undefined ? { exerciseScores } : {}),
    ...(provisionalScore !== undefined ? { provisionalScore } : {}),
    ...(officialScore !== undefined ? { officialScore } : {}),
    ...(questionNotes !== undefined && questionNotes && typeof questionNotes === 'object' ? { questionNotes } : {}),
    ...(typeof remediationCompleted === 'boolean' ? { remediationCompleted } : {}),
    ...(remediationAt !== undefined ? { remediationAt } : {}),
    teacherReviewedAt: teacherReviewedAt || new Date().toISOString(),
    status: status || 'Đã đánh giá',
  });

  if (!updated) {
    return res.status(404).json({ error: 'Không tìm thấy bài làm của học sinh' });
  }

  return res.json({ success: true, submission: updated });
});

// Delete a single student submission (Teacher only, Trash can icon)
app.delete('/api/worksheets/:id/submissions/:subId', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id, subId } = req.params;
  const deleted = serverStorage.deleteSubmission(id, subId);
  if (!deleted) {
    return res.status(404).json({ error: 'Không tìm thấy bài nộp để xóa' });
  }
  return res.json({ success: true, message: 'Đã xóa kết quả bài làm' });
});

// Clear all submissions for a worksheet (Teacher only)
app.delete('/api/worksheets/:id/submissions', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id } = req.params;
  serverStorage.clearSubmissions(id);
  return res.json({ success: true, message: 'Đã làm mới danh sách nộp bài cho lớp mới' });
});

// Get Google Sheets sync config (by worksheetId or global) - Teacher only
app.get('/api/worksheets/:id/sheets-config', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id } = req.params;
  const config = serverStorage.getSheetsConfig(id);
  return res.json({ config });
});

app.get('/api/sheets-config', verifyTeacherAuth, (req: Request, res: Response) => {
  const worksheetId = (req.query.worksheetId as string) || undefined;
  const config = serverStorage.getSheetsConfig(worksheetId);
  return res.json({ config });
});

// Save Google Sheets sync config - Teacher only
app.post('/api/worksheets/:id/sheets-config', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id } = req.params;
  const saved = serverStorage.setSheetsConfig(id, req.body);
  return res.json({ success: true, config: saved });
});

app.post('/api/sheets-config', verifyTeacherAuth, (req: Request, res: Response) => {
  const { worksheetId, ...config } = req.body;
  const saved = serverStorage.setSheetsConfig(worksheetId, config);
  return res.json({ success: true, config: saved });
});

// Test connection to Google Apps Script Web App - Teacher only
app.post('/api/sheets/test-connection', verifyTeacherAuth, async (req: Request, res: Response) => {
  const { webAppUrl } = req.body;

  if (!webAppUrl || typeof webAppUrl !== 'string' || !webAppUrl.startsWith('https://script.google.com/macros/s/')) {
    return res.status(400).json({
      success: false,
      error: 'Đường dẫn Web App không hợp lệ. URL phải bắt đầu bằng https://script.google.com/macros/s/ và kết thúc bằng /exec',
    });
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);

    // Test with POST ping
    const response = await fetch(webAppUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'ping' }),
      redirect: 'follow',
      signal: controller.signal,
    });

    clearTimeout(timeout);

    const responseText = await response.text();
    let data: any;
    try {
      data = JSON.parse(responseText);
    } catch {
      // If HTML was returned, it usually means Google Login was required (Permission not set to Anyone)
      if (responseText.includes('accounts.google.com') || responseText.includes('Sign in')) {
        return res.status(403).json({
          success: false,
          error: 'Web App yêu cầu đăng nhập. Thầy/Cô cần chỉnh quyền truy cập: "Ai có quyền truy cập" thành "Bất kỳ ai" (Anyone) khi Triển khai lại Web App.',
        });
      }
      return res.status(502).json({
        success: false,
        error: `Phản hồi từ Google Apps Script không phải dạng JSON hợp lệ: ${responseText.slice(0, 150)}...`,
      });
    }

    if (data.status === 'ok' || data.success) {
      // Save working connection URL
      serverStorage.setSheetsConfig('global', {
        webAppUrl,
        spreadsheetName: data.spreadsheetName || 'Bảng Điểm Google Sheets',
        spreadsheetUrl: data.spreadsheetUrl || '',
        lastStatus: 'success',
      });

      return res.json({
        success: true,
        message: 'Kiểm tra kết nối Google Sheets thành công!',
        spreadsheetName: data.spreadsheetName || 'Bảng Điểm Tin Học',
        spreadsheetUrl: data.spreadsheetUrl || '',
      });
    }

    return res.status(400).json({
      success: false,
      error: data.error || 'Kiểm tra kết nối không thành công từ Google Apps Script',
    });
  } catch (err: any) {
    console.error('Error testing Google Sheets connection:', err);
    if (err.name === 'AbortError') {
      return res.status(504).json({
        success: false,
        error: 'Quá thời gian kết nối (Timeout 12s). Vui lòng kiểm tra lại đường dẫn Web App và kết nối mạng.',
      });
    }
    return res.status(500).json({
      success: false,
      error: `Không thể kết nối tới Google Apps Script: ${err.message || 'Lỗi mạng'}`,
    });
  }
});

// Sync submissions to Google Sheets via Google Apps Script Web App - Teacher only
app.post('/api/sheets/sync', verifyTeacherAuth, async (req: Request, res: Response) => {
  const {
    worksheetId,
    webAppUrl: requestWebAppUrl,
    submissions,
    detailRows,
    analyticsRows,
    filterScope,
    grade,
    lessonTitle,
    worksheetTitle,
  } = req.body;

  // Retrieve stored webAppUrl if not provided in payload
  const storedConfig = serverStorage.getSheetsConfig(worksheetId);
  const targetWebAppUrl = requestWebAppUrl || storedConfig.webAppUrl;

  if (!targetWebAppUrl || !targetWebAppUrl.startsWith('https://script.google.com/macros/s/')) {
    return res.status(400).json({
      success: false,
      needSetup: true,
      error: 'Chưa cấu hình Google Apps Script Web App. Vui lòng nhấn vào "Cài đặt Sheets" để thiết lập đường dẫn kết nối.',
    });
  }

  if (!submissions || !Array.isArray(submissions) || submissions.length === 0) {
    return res.status(400).json({
      success: false,
      error: 'Chưa có kết quả học sinh để đồng bộ. Vui lòng cho học sinh nộp bài trước khi đồng bộ.',
    });
  }

  // Deduplicate by submissionId before forwarding to Google Sheets
  const uniqueSubsMap = new Map<string, any>();
  for (const sub of submissions) {
    const sid = String(sub?.submissionId || sub?.id || '').trim();
    if (sid && !uniqueSubsMap.has(sid)) {
      uniqueSubsMap.set(sid, { ...sub, submissionId: sid });
    }
  }
  const dedupedSubmissions = Array.from(uniqueSubsMap.values());
  const syncedSubIds = dedupedSubmissions.map((s) => s.submissionId);

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);

    const payload = {
      action: 'sync',
      worksheetId,
      grade: grade || 'Tin học',
      lessonTitle: lessonTitle || 'Phiếu học tập',
      worksheetTitle: worksheetTitle || 'Bài làm học sinh',
      filterScope: filterScope || '',
      submissions: dedupedSubmissions,
      ...(Array.isArray(detailRows) && detailRows.length > 0 ? { detailRows: detailRows.slice(0, 2000) } : {}),
      ...(Array.isArray(analyticsRows) && analyticsRows.length > 0 ? { analyticsRows: analyticsRows.slice(0, 200) } : {}),
    };

    const response = await fetch(targetWebAppUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: controller.signal,
    });

    clearTimeout(timeout);

    const responseText = await response.text();
    let data: any;
    try {
      data = JSON.parse(responseText);
    } catch {
      const errMsg =
        responseText.includes('accounts.google.com') || responseText.includes('Sign in')
          ? 'Web App yêu cầu đăng nhập. Thầy/Cô cần mở Apps Script > Triển khai lại > Ai có quyền truy cập: "Bất kỳ ai" (Anyone).'
          : `Phản hồi từ Google Apps Script không hợp lệ: ${responseText.slice(0, 150)}...`;
      serverStorage.updateSubmissionsSheetsStatus(worksheetId, syncedSubIds, 'error', undefined, errMsg);
      return res.status(responseText.includes('accounts.google.com') ? 403 : 502).json({
        success: false,
        error: errMsg,
      });
    }

    if (data.success) {
      // Update persistent storage + per-submission sync status (decoupled from submission save!)
      const nowStr = new Date().toISOString();
      serverStorage.updateSubmissionsSheetsStatus(worksheetId, syncedSubIds, 'synced', nowStr);
      serverStorage.setSheetsConfig(worksheetId, {
        webAppUrl: targetWebAppUrl,
        spreadsheetUrl: data.spreadsheetUrl,
        spreadsheetName: data.spreadsheetName,
        lastSyncedAt: nowStr,
        lastStatus: 'success',
        lastError: '',
        totalSynced: data.count || dedupedSubmissions.length,
      });

      return res.json({
        success: true,
        message: data.message || 'Đồng bộ Google Sheets thành công!',
        count: data.count || dedupedSubmissions.length,
        inserted: data.inserted || 0,
        updated: data.updated || 0,
        syncedSubmissionIds: syncedSubIds,
        spreadsheetName: data.spreadsheetName,
        spreadsheetUrl: data.spreadsheetUrl,
        syncedAt: nowStr,
      });
    }

    const apiErr = data.error || 'Lỗi không xác định từ Google Apps Script';
    serverStorage.updateSubmissionsSheetsStatus(worksheetId, syncedSubIds, 'error', undefined, apiErr);
    return res.status(400).json({
      success: false,
      error: apiErr,
    });
  } catch (err: any) {
    console.error('Error syncing submissions to Google Sheets:', err);
    const errMsg =
      err?.name === 'AbortError'
        ? 'Thời gian đồng bộ quá lâu (Timeout 20s). Vui lòng thử đồng bộ lại hoặc kiểm tra mạng.'
        : `Không thể gửi dữ liệu tới Google Sheets: ${err?.message || 'Lỗi mạng'}`;
    serverStorage.updateSubmissionsSheetsStatus(worksheetId, syncedSubIds, 'error', undefined, errMsg);
    return res.status(err?.name === 'AbortError' ? 504 : 500).json({
      success: false,
      error: errMsg,
    });
  }
});

// ==========================================
// GAME WORKSHOP: SHARE, PLAY & LEADERBOARD
// ==========================================

// Share a game to publish and generate student PIN / link (Teacher only)
app.post('/api/games/share', verifyTeacherAuth, (req: Request, res: Response) => {
  const { game } = req.body;
  if (!game || !game.id || typeof game.id !== 'string') {
    return res.status(400).json({ error: 'Dữ liệu trò chơi không hợp lệ (thiếu mã trò chơi).' });
  }

  const hasContent =
    (Array.isArray(game.questions) && game.questions.length > 0) ||
    (Array.isArray(game.memoryPairs) && game.memoryPairs.length > 0) ||
    (Array.isArray(game.matchingPairs) && game.matchingPairs.length > 0) ||
    (Array.isArray(game.sequenceItems) && game.sequenceItems.length > 0) ||
    (Array.isArray(game.crosswordItems) && game.crosswordItems.length > 0);
  if (!hasContent) {
    return res.status(400).json({ error: 'Trò chơi chưa có nội dung để xuất bản.' });
  }

  const safeId = game.id.trim().slice(0, 128);
  const existing = serverStorage.getGame(safeId);

  let shareCode = typeof game.shareCode === 'string' ? game.shareCode.trim().toUpperCase() : '';
  if (!shareCode && existing?.shareCode) {
    shareCode = String(existing.shareCode).trim().toUpperCase();
  }
  if (!shareCode || serverStorage.isGameShareCodeTakenByOther(shareCode, safeId)) {
    shareCode = generateUniqueServerShareCode('PIN', safeId);
  }

  const nowIso = new Date().toISOString();
  const isPublished = game.isPublished === false ? false : true;
  const savedGame = {
    ...game,
    id: safeId,
    shareCode,
    isPublished,
    publishedAt: game.publishedAt || existing?.publishedAt || nowIso,
  };

  serverStorage.saveGame(savedGame);

  return res.json({
    success: true,
    id: savedGame.id,
    shareCode: savedGame.shareCode,
    isPublished: savedGame.isPublished,
    publishedAt: savedGame.publishedAt,
  });
});

// Toggle game open/closed state for student access (Teacher only)
app.patch('/api/games/:id/publish', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id } = req.params;
  const { isPublished } = req.body || {};
  if (typeof isPublished !== 'boolean') {
    return res.status(400).json({ error: 'Trạng thái isPublished phải là true hoặc false.' });
  }
  const updated = serverStorage.updateGamePublishState(id, isPublished);
  if (!updated) {
    return res.status(404).json({ error: 'Không tìm thấy trò chơi trên máy chủ.' });
  }
  return res.json({
    success: true,
    id: updated.id,
    shareCode: updated.shareCode,
    isPublished: updated.isPublished,
    publishedAt: updated.publishedAt,
  });
});

// Get a game by ID or PIN (public for student game portal)
app.get('/api/games/:id', (req: Request, res: Response) => {
  const { id } = req.params;
  const game = serverStorage.getGame(id);
  if (!game) {
    return res.status(404).json({ error: 'Không tìm thấy trò chơi với mã PIN này.' });
  }
  if (game.isPublished === false) {
    return res.status(403).json({
      closed: true,
      error: 'Phòng trò chơi này hiện đang tạm đóng bởi Thầy/Cô. Các em vui lòng quay lại khi Thầy/Cô mở lại nhé!',
    });
  }
  return res.json({ game: sanitizeGameForStudent(game) });
});

// Student submits game session (public, server-verified & idempotent)
app.post('/api/games/:id/sessions', (req: Request, res: Response) => {
  const { id } = req.params;
  const game = serverStorage.getGame(id);
  if (!game) {
    return res.status(404).json({ error: 'Không tìm thấy phòng trò chơi để lưu điểm.' });
  }
  if (game.isPublished === false) {
    return res.status(403).json({
      closed: true,
      error: 'Phòng trò chơi đã được Thầy/Cô đóng. Không thể gửi kết quả mới.',
    });
  }

  const session = req.body || {};
  const cleanName = typeof session.studentName === 'string' ? session.studentName.trim().slice(0, 150) : '';
  if (!cleanName) {
    return res.status(400).json({ error: 'Họ và tên học sinh là bắt buộc.' });
  }

  // Re-verify score, counts, streak, and selectable answers against authoritative GameItem
  const verified = verifyGameSessionOnServer(game, session);
  const canonicalGameId = game.id;
  const sessionId =
    typeof session.id === 'string' && /^[a-zA-Z0-9_\-]{4,128}$/.test(session.id.trim())
      ? session.id.trim()
      : generateUniqueId('sess');
  const idempotencyKey =
    typeof session.idempotencyKey === 'string' && session.idempotencyKey.trim()
      ? session.idempotencyKey.trim().slice(0, 128)
      : sessionId;
  const receiptToken = crypto.randomBytes(16).toString('hex');

  const normClass =
    String(session.className || '').trim().slice(0, 50) ||
    `${String(game.grade || '3').replace(/[^0-9]/g, '') || '3'}/1`;
  const record = {
    id: sessionId,
    gameId: canonicalGameId,
    gameTitle: game.title || session.gameTitle || 'Trò chơi Tin học',
    grade: game.grade || session.grade || 'Lớp 3',
    lessonTitle: game.lessonTitle || session.lessonTitle || 'Bài học Tin học',
    gameType: game.gameType || session.gameType,
    version: game.analysisVersion || game.publishedAt || undefined,
    studentKey: normalizeStudentKey(cleanName, normClass, game.grade || session.grade),
    studentName: cleanName,
    className: normClass,
    computerNumber: String(session.computerNumber || '').trim().slice(0, 50) || 'Máy 01',
    avatar: typeof session.avatar === 'string' ? session.avatar.slice(0, 32) : undefined,
    score: verified.score,
    correctCount: verified.correctCount,
    incorrectCount: verified.incorrectCount,
    partialCount: verified.partialCount,
    unansweredCount: verified.unansweredCount,
    totalQuestions: verified.totalQuestions,
    totalMoves: verified.totalMoves,
    timeSpentSeconds: verified.timeSpentSeconds,
    maxStreak: verified.maxStreak,
    answers: verified.answers,
    questionSnapshots: buildGameQuestionSnapshots(game),
    playedAt:
      typeof session.playedAt === 'string' && !Number.isNaN(Date.parse(session.playedAt))
        ? session.playedAt
        : new Date().toISOString(),
    idempotencyKey,
    verifiedByServer: true,
    sheetsSyncStatus: 'pending' as const,
    receiptToken,
  };

  try {
    const { record: saved, duplicate } = serverStorage.addGameSession(canonicalGameId, record);
    const { receiptToken: savedReceiptToken, ...safeSaved } = saved;
    return res.json({
      success: true,
      duplicate,
      verifiedByServer: true,
      sessionId: saved.id,
      receiptToken: savedReceiptToken || receiptToken,
      session: safeSaved,
    });
  } catch (err: any) {
    console.error('[GameSessions] Persist failed:', err);
    return res.status(500).json({ error: 'Máy chủ gặp sự cố khi lưu kết quả trò chơi. Em vui lòng thử lại!' });
  }
});

// Student queries ONLY their own game session receipt using receiptToken (Teacher bypasses via Bearer token)
app.get('/api/games/:id/sessions/:sessionId', async (req: Request, res: Response) => {
  const { id, sessionId } = req.params;
  const game = serverStorage.getGame(id);
  const canonicalGameId = game?.id || id;
  const sess = serverStorage.getGameSession(canonicalGameId, sessionId);
  if (!sess) {
    return res.status(404).json({ error: 'Không tìm thấy kết quả phiên chơi.' });
  }

  const providedToken = String(req.query.receiptToken || '').trim();
  const storedToken = String(sess.receiptToken || '').trim();
  const tokenMatch =
    providedToken.length > 0 &&
    storedToken.length === providedToken.length &&
    crypto.timingSafeEqual(Buffer.from(providedToken), Buffer.from(storedToken));

  if (tokenMatch) {
    const { receiptToken: _rt, ...safeSess } = sess;
    return res.json({ session: safeSess });
  }

  return verifyTeacherAuth(req, res, () => {
    const { receiptToken: _rt, ...safeSess } = sess;
    return res.json({ session: safeSess });
  });
});

// Teacher views all student sessions for a game (Protected)
app.get('/api/games/:id/sessions', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id } = req.params;
  const game = serverStorage.getGame(id);
  const canonicalGameId = game?.id || id;
  const list = serverStorage.getGameSessions(canonicalGameId).map((s: any) => {
    const { receiptToken: _rt, ...safe } = s || {};
    return safe;
  });
  return res.json({ sessions: list });
});

// Teacher views all student sessions across all games (Protected)
app.get('/api/game-sessions', verifyTeacherAuth, (req: Request, res: Response) => {
  const allSessions = serverStorage.getAllGameSessions().map((s: any) => {
    const { receiptToken: _rt, ...safe } = s || {};
    return safe;
  });
  return res.json({ sessions: allSessions });
});

// Teacher saves feedback, per-question notes, or remediation state for a game session (Protected)
app.patch('/api/games/:id/sessions/:sessionId', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id, sessionId } = req.params;
  const game = serverStorage.getGame(id);
  const canonicalGameId = game?.id || id;
  const { teacherComment, questionNotes, remediationCompleted, remediationAt, teacherReviewedAt } = req.body || {};
  const updates: Record<string, any> = {
    ...(teacherComment !== undefined ? { teacherComment: String(teacherComment).slice(0, 2000) } : {}),
    ...(questionNotes && typeof questionNotes === 'object' ? { questionNotes } : {}),
    ...(typeof remediationCompleted === 'boolean' ? { remediationCompleted } : {}),
    ...(remediationAt !== undefined ? { remediationAt } : {}),
    teacherReviewedAt: teacherReviewedAt || new Date().toISOString(),
  };
  const updated = serverStorage.updateGameSession(canonicalGameId, sessionId, updates);
  if (!updated) {
    return res.status(404).json({ error: 'Không tìm thấy phiên chơi của học sinh' });
  }
  const { receiptToken: _rt, ...safeUpdated } = updated;
  return res.json({ success: true, session: safeUpdated });
});

// Delete a single game session (Protected & persisted to disk!)
app.delete('/api/games/:id/sessions/:sessionId', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id, sessionId } = req.params;
  const deleted = serverStorage.deleteGameSession(id, sessionId);
  if (deleted) {
    return res.json({ success: true });
  }
  return res.status(404).json({ error: 'Không tìm thấy phiên chơi cần xóa' });
});

// Clear sessions for a game (for next class - Protected)
app.delete('/api/games/:id/sessions', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id } = req.params;
  serverStorage.clearGameSessions(id);
  return res.json({ success: true });
});

// Chatbot endpoint (Teacher only)
app.post('/api/ai/chat', verifyTeacherAuth, async (req: Request, res: Response) => {
  const { message, history = [], context = {} } = req.body;

  if (!message) {
    return res.status(400).json({ error: 'Message is required' });
  }

  try {
    if (aiClient) {
      const systemInstruction = `Bạn là Trợ lý AI chuyên biệt cho Giáo viên Tin học Tiểu học (Lớp 3, 4, 5) tại Việt Nam.
Ngữ cảnh lớp học hiện tại:
- Khối lớp: ${context.grade || 'Lớp 3, 4 hoặc 5'}
- Bài học: ${context.lesson || 'Tin học Tiểu học'}
- Bộ sách: ${context.book || 'Chương trình GDPT 2018'}
Nhiệm vụ: Tư vấn hoạt động khởi động, trò chơi, mẹo giảng dạy, chỉnh sửa câu hỏi, giải thích khái niệm công nghệ đơn giản cho trẻ em (chuột, bàn phím, thư mục, Internet, Scratch). Luôn tích cực, truyền cảm hứng và bám sát thực tế phòng máy tính tiểu học.`;

      const contents = [
        ...history.map((h: { role: string; content: string }) => ({
          role: h.role === 'user' ? 'user' : 'model',
          parts: [{ text: h.content }],
        })),
        {
          role: 'user',
          parts: [{ text: message }],
        },
      ];

      const { text } = await callGeminiWithFailover(aiClient, {
        contents: contents as any,
        config: { systemInstruction },
        timeoutMs: 30000,
      });

      return res.json({ reply: text || '', source: 'gemini' });
    }
  } catch (error) {
    console.error('Chat error:', error);
  }

  return res.json({
    reply: getFallbackChatReply(message, context),
    source: 'local-engine',
  });
});

// Quality audit endpoint (Teacher only)
app.post('/api/ai/audit', verifyTeacherAuth, async (req: Request, res: Response) => {
  const { content, grade, lesson } = req.body;

  try {
    if (aiClient) {
      const auditPrompt = `Đóng vai trò Chuyên gia Kiểm định Chất lượng Giáo án & Học liệu Tin học Tiểu học.
Hãy phân tích nội dung sau đây cho bài dạy: "${lesson}" - Khối ${grade}.
Nội dung cần kiểm định:
${typeof content === 'string' ? content : JSON.stringify(content, null, 2)}

Hãy chấm điểm chất lượng thực chất (thang điểm 100) và kiểm tra các tiêu chí sau:
1. Độ tuổi và tâm sinh lý học sinh Tiểu học (${grade})
2. Sự chính xác của thuật ngữ công nghệ thông tin
3. Tính khả thi trong phòng máy thực tế (thiết bị, mạng)
4. Mức độ tích hợp năng lực số (tự nhiên hay gượng ép)
5. Tính rõ ràng của câu hỏi/đáp án/yêu cầu

Trả về định dạng JSON:
{
  "score": 85,
  "verdict": "...",
  "strengths": ["Điểm mạnh 1", "Điểm mạnh 2"],
  "improvements": ["Góp ý cải thiện 1", "Góp ý 2"],
  "checklist": [
    { "item": "Đúng khối lớp", "passed": true, "note": "..." },
    { "item": "Chính xác kiến thức Tin học", "passed": true, "note": "..." },
    { "item": "Khả thi với phòng máy", "passed": true, "note": "..." },
    { "item": "Tích hợp năng lực số tự nhiên", "passed": true, "note": "..." }
  ]
}`;

      const { text } = await callGeminiWithFailover(aiClient, {
        contents: auditPrompt,
        config: { responseMimeType: 'application/json' },
        timeoutMs: 30000,
      });

      const parsed = parseAiJsonSafely(text || '{}');
      return res.json({ audit: parsed, source: 'gemini' });
    }
  } catch (err) {
    console.error('Audit API error:', err);
  }

  return res.status(503).json({
    error: 'Không thể kết nối dịch vụ AI để thẩm định nội dung. Vui lòng thử lại.',
  });
});

// ==========================================
// SOURCE MATERIAL ANALYSIS & INTELLIGENCE API
// ==========================================

// 0. Lightweight Content-Hash Cache Lookup (avoids re-uploading multi-MB files when unchanged)
app.post('/api/materials/check-cache', verifyTeacherAuth, (req: Request, res: Response) => {
  const { contentHash = '', grade = 'Lớp 3', lessonTitle = 'Bài học Tin học' } = req.body || {};
  if (!contentHash || typeof contentHash !== 'string') {
    return res.json({ hit: false });
  }

  const cached = serverStorage.findMaterialByContentHash(contentHash);
  if (!cached || !cached.analysis || !serverStorage.hasCompleteFourFrames(cached)) {
    return res.json({ hit: false });
  }

  const sameLesson = cached.grade === grade && cached.lessonTitle === lessonTitle;
  const matchCheck = buildLessonMatchCheck(cached.analysis, grade, lessonTitle);
  const adaptedAnalysis = {
    ...cached.analysis,
    isMatchLesson: sameLesson ? cached.analysis.isMatchLesson !== false && matchCheck.isMatchLesson : matchCheck.isMatchLesson,
    matchWarning: sameLesson ? cached.analysis.matchWarning || matchCheck.matchWarning : matchCheck.matchWarning,
    isConfirmedByTeacher: sameLesson ? Boolean(cached.analysis.isConfirmedByTeacher) : false,
    confirmationRecord: sameLesson ? cached.analysis.confirmationRecord : undefined,
    cacheHit: true,
    durationMs: 0,
  };
  const adaptedMaterial = {
    ...cached,
    grade: sameLesson ? cached.grade : grade,
    lessonTitle: sameLesson ? cached.lessonTitle : lessonTitle,
    analysis: adaptedAnalysis,
  };

  return res.json({
    hit: true,
    material: adaptedMaterial,
    analysis: adaptedAnalysis,
  });
});

// Helper: detect garbled text (e.g., corrupted Vietnamese PDF font encoding)
function isLikelyGarbledText(text: string): boolean {
  if (!text) return true;
  const replacementCount = (text.match(/\uFFFD/g) || []).length;
  if (replacementCount > Math.max(3, text.length * 0.03)) return true;
  const controlCount = (text.match(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g) || []).length;
  if (controlCount > Math.max(4, text.length * 0.04)) return true;
  return false;
}

// Shared system instruction (concise, zero redundant wording) for 4-frame single-shot analysis
const SINGLE_SHOT_DOC_SYSTEM_INSTRUCTION = `Chuyên gia SGK Tin học Tiểu học (GDPT 2018). Chỉ trích xuất thông tin CÓ THẬT từ tài liệu nguồn thành 4 khung:
1. structuredKnowledge (K1..Kn): kiến thức cốt lõi, gồm cả nội dung quan trọng trong sơ đồ, lưu đồ, khối lệnh Scratch và hình minh họa.
2. structuredOutcomes (Y1..Yn): yêu cầu cần đạt, liên kết mã K có thực.
3. structuredThemes (C1..Cn): chủ đề câu hỏi bám sát cặp K và Y.
4. rawSummary: 2-3 câu súc tích chỉ từ K1..Kn.
Nếu không đọc được (mờ, trống): đặt isReadable=false và ghi unreadableReason. KHÔNG suy đoán theo tên bài học.
Đọc chính xác detectedGrade ("Lớp 3"/"Lớp 4"/"Lớp 5"/""), detectedBookSeries ("Kết nối tri thức"/"Chân trời sáng tạo"/"Cánh Diều"/"Khác"/""), detectedLessonNumber ("Bài 13".../""), detectedLessonTitle, detectionConfidence ("high"/"medium"/"low").
Nếu khác khối/bài đang chọn: isMatchLesson=false và ghi matchWarning.`;

const CHUNK_DOC_SYSTEM_INSTRUCTION = `Chuyên gia SGK Tin học Tiểu học (GDPT 2018). Đọc CHỈ phần tài liệu được gửi và trích xuất chính xác (KHÔNG suy diễn ngoài nguồn):
- knowledgeItems: các ý kiến thức cốt lõi của phần này.
- outcomeItems: yêu cầu cần đạt thể hiện trong phần này (nếu có).
- themeItems: chủ đề câu hỏi có thể ra từ phần này.
- visualNotes: ghi lại ngắn gọn thông tin quan trọng trong sơ đồ khối, lưu đồ, khối lệnh Scratch hoặc hình minh họa (điều kiện, nhánh Đúng/Sai, mũi tên, chú thích).
- summaryPoints: 1-2 câu tóm tắt ngắn gọn phần này.
Đọc detectedGrade, detectedBookSeries, detectedLessonNumber, detectedLessonTitle, detectionConfidence nếu thấy rõ trong phần này.`;

function parseFileMetaHints(fileName: string): {
  grade: string | null;
  lesson: string | null;
  bookSeries: string | null;
} {
  const lower = fileName.toLowerCase();
  const gMatch = lower.match(/lớp\s*([345])|lop\s*([345])/i);
  const lMatch = lower.match(/bài\s*(\d+\s*[a-b]?)|bai\s*(\d+\s*[a-b]?)/i);
  return {
    grade: gMatch ? `Lớp ${gMatch[1] || gMatch[2]}` : null,
    lesson: lMatch ? `Bài ${(lMatch[1] || lMatch[2]).replace(/\s+/g, '').toUpperCase()}` : null,
    bookSeries: detectBookSeriesFromText(fileName) || null,
  };
}

function adaptCachedMaterialForLesson(params: {
  cached: any;
  grade: string;
  lessonTitle: string;
  startedAt: number;
  detectedFileGrade?: string | null;
  detectedFileLesson?: string | null;
}) {
  const { cached, grade, lessonTitle, startedAt, detectedFileGrade, detectedFileLesson } = params;
  const sameLesson = cached.grade === grade && cached.lessonTitle === lessonTitle;
  const matchCheck = buildLessonMatchCheck(
    cached.analysis,
    grade,
    lessonTitle,
    detectedFileGrade,
    detectedFileLesson
  );
  const adaptedAnalysis = {
    ...cached.analysis,
    isMatchLesson: sameLesson
      ? cached.analysis.isMatchLesson !== false && matchCheck.isMatchLesson
      : matchCheck.isMatchLesson,
    matchWarning: sameLesson
      ? cached.analysis.matchWarning || matchCheck.matchWarning
      : matchCheck.matchWarning,
    isConfirmedByTeacher: sameLesson ? Boolean(cached.analysis.isConfirmedByTeacher) : false,
    confirmationRecord: sameLesson ? cached.analysis.confirmationRecord : undefined,
    cacheHit: true,
    durationMs: Date.now() - startedAt,
  };
  const adaptedMaterial = {
    ...cached,
    grade: sameLesson ? cached.grade : grade,
    lessonTitle: sameLesson ? cached.lessonTitle : lessonTitle,
    analysis: adaptedAnalysis,
  };
  return { material: adaptedMaterial, analysis: adaptedAnalysis };
}

function assembleFinalMaterialRecord(params: {
  grade: string;
  lessonTitle: string;
  schoolYear: string;
  sourceType: 'upload' | 'manual';
  manualText?: string;
  processedFiles: any[];
  combinedText: string;
  contentHash: string;
  totalPages: number;
  isScannedPdf: boolean;
  ocrPages: number[];
  extractionMethod: 'direct_text' | 'word_text' | 'manual_text' | 'vision_ocr' | 'hybrid_pdf';
  modelUsed: string;
  startedAt: number;
  detectedFileGrade?: string | null;
  detectedFileLesson?: string | null;
  detectedFileBookSeries?: string | null;
  parsed: any;
  extraWarnings?: string[];
}) {
  const {
    grade,
    lessonTitle,
    schoolYear,
    sourceType,
    manualText,
    processedFiles,
    combinedText,
    contentHash,
    totalPages,
    isScannedPdf,
    ocrPages,
    extractionMethod,
    modelUsed,
    startedAt,
    detectedFileGrade,
    detectedFileLesson,
    detectedFileBookSeries,
    parsed,
    extraWarnings = [],
  } = params;

  const consistencyWarnings: string[] = Array.isArray(parsed.consistencyAudit?.warnings)
    ? [...parsed.consistencyAudit.warnings]
    : [];
  const uncertaintiesList: string[] = [
    ...(Array.isArray(parsed.uncertaintiesOrWarnings) ? parsed.uncertaintiesOrWarnings : []),
    ...extraWarnings,
  ].filter((w, i, arr) => Boolean(w) && arr.indexOf(w) === i);

  const normalizedKnowledge = (
    Array.isArray(parsed.structuredKnowledge) && parsed.structuredKnowledge.length > 0
      ? parsed.structuredKnowledge
      : (parsed.coreKnowledge || []).map((k: any, idx: number) => ({
          id: `K${idx + 1}`,
          content: typeof k === 'string' ? k.replace(/^\[K\d+\]\s*/i, '').trim() : String(k?.content || ''),
          sourceSection: typeof k === 'object' ? k.sourceSection || '' : '',
        }))
  )
    .map((k: any, idx: number) => ({
      id: k.id || `K${idx + 1}`,
      content: String(k.content || '').trim(),
      sourceSection: String(k.sourceSection || '').trim(),
      origin: k.origin === 'teacher_manual' ? 'teacher_manual' : 'ai',
    }))
    .filter((k: any) => k.content.length > 0);

  const validKIds = new Set(normalizedKnowledge.map((k: any) => k.id));

  const normalizedOutcomes = (
    Array.isArray(parsed.structuredOutcomes) && parsed.structuredOutcomes.length > 0
      ? parsed.structuredOutcomes
      : (parsed.learningOutcomes || []).map((o: any, idx: number) => ({
          id: `Y${idx + 1}`,
          outcome: typeof o === 'string' ? o.replace(/^\[Y\d+\]\s*/i, '').trim() : String(o?.outcome || ''),
          relatedKnowledgeIds: [normalizedKnowledge[idx]?.id || normalizedKnowledge[0]?.id || 'K1'],
          sourceSection: typeof o === 'object' ? o.sourceSection || '' : '',
        }))
  )
    .map((o: any, idx: number) => {
      const rawRel = Array.isArray(o.relatedKnowledgeIds) ? o.relatedKnowledgeIds : [];
      const rel = rawRel.filter((kid: string) => validKIds.has(kid));
      if (rawRel.length > 0 && rel.length === 0) {
        consistencyWarnings.push(
          `YCCĐ ${o.id || `Y${idx + 1}`} tham chiếu mã kiến thức không tồn tại (${rawRel.join(', ')}).`
        );
      }
      const fallbackK = normalizedKnowledge[idx]?.id || normalizedKnowledge[0]?.id || 'K1';
      return {
        id: o.id || `Y${idx + 1}`,
        outcome: String(o.outcome || '').trim(),
        relatedKnowledgeIds: rel.length > 0 ? rel : [fallbackK],
        sourceSection: String(o.sourceSection || '').trim(),
        origin: o.origin === 'teacher_manual' ? 'teacher_manual' : 'ai',
      };
    })
    .filter((o: any) => o.outcome.length > 0);

  const validYIds = new Set(normalizedOutcomes.map((y: any) => y.id));

  const normalizedThemes = (
    Array.isArray(parsed.structuredThemes) && parsed.structuredThemes.length > 0
      ? parsed.structuredThemes
      : (parsed.questionThemes || []).map((t: any, idx: number) => ({
          id: `C${idx + 1}`,
          theme: typeof t === 'string' ? t.replace(/^\[C\d+\]\s*/i, '').trim() : String(t?.theme || ''),
          relatedKnowledgeId: normalizedKnowledge[idx]?.id || normalizedKnowledge[0]?.id || 'K1',
          relatedOutcomeId: normalizedOutcomes[idx]?.id || normalizedOutcomes[0]?.id || 'Y1',
          testableConcept: '',
        }))
  )
    .map((t: any, idx: number) => {
      const hasValidK = t.relatedKnowledgeId && validKIds.has(t.relatedKnowledgeId);
      const hasValidY = t.relatedOutcomeId && validYIds.has(t.relatedOutcomeId);
      if (!hasValidK || !hasValidY) {
        consistencyWarnings.push(`Chủ đề ${t.id || `C${idx + 1}`} liên kết thiếu/sai mã K hoặc Y.`);
      }
      return {
        id: t.id || `C${idx + 1}`,
        theme: String(t.theme || '').trim(),
        relatedKnowledgeId: hasValidK
          ? t.relatedKnowledgeId
          : normalizedKnowledge[idx]?.id || normalizedKnowledge[0]?.id || 'K1',
        relatedOutcomeId: hasValidY
          ? t.relatedOutcomeId
          : normalizedOutcomes[idx]?.id || normalizedOutcomes[0]?.id || 'Y1',
        testableConcept: String(t.testableConcept || '').trim(),
        origin: t.origin === 'teacher_manual' ? 'teacher_manual' : 'ai',
      };
    })
    .filter((t: any) => t.theme.length > 0);

  const framesText = [
    ...normalizedKnowledge.map((k: any) => k.content),
    ...normalizedOutcomes.map((y: any) => y.outcome),
    ...normalizedThemes.map((c: any) => c.theme),
    String(parsed.rawSummary || ''),
  ].join(' ');
  const boilerplateWarning = hasBannedGenericPhrase(framesText, combinedText, lessonTitle);
  if (boilerplateWarning) {
    consistencyWarnings.push(boilerplateWarning);
    uncertaintiesList.push(boilerplateWarning);
  }

  if (
    normalizedKnowledge.length === 0 ||
    normalizedOutcomes.length === 0 ||
    normalizedThemes.length === 0 ||
    !String(parsed.rawSummary || '').trim()
  ) {
    const err: any = new Error(
      'AI chưa trích xuất đầy đủ 4 khung nội dung (Kiến thức trọng tâm, YCCĐ, Nội dung câu hỏi, Bản tóm tắt). Vui lòng thử lại với tài liệu rõ ràng hơn.'
    );
    err.httpStatus = 422;
    throw err;
  }

  const resolvedDetectedGrade =
    normalizeGradeLevel(parsed.detectedGrade) || normalizeGradeLevel(detectedFileGrade) || '';
  const resolvedDetectedBook =
    normalizeBookSeries(parsed.detectedBookSeries) ||
    normalizeBookSeries(detectedFileBookSeries) ||
    detectBookSeriesFromText(combinedText.slice(0, 2000)) ||
    '';
  const resolvedDetectedLessonNumber =
    normalizeLessonNumberDisplay(parsed.detectedLessonNumber) ||
    detectLessonNumberFromText(parsed.detectedLessonTitle) ||
    normalizeLessonNumberDisplay(detectedFileLesson) ||
    '';
  const resolvedDetectedLessonTitle = String(
    parsed.detectedLessonTitle || detectedFileLesson || ''
  ).trim();

  let detectionConfidence: 'high' | 'medium' | 'low' =
    parsed.detectionConfidence === 'high' ||
    parsed.detectionConfidence === 'medium' ||
    parsed.detectionConfidence === 'low'
      ? parsed.detectionConfidence
      : 'medium';
  let detectionUncertaintyReason = String(parsed.detectionUncertaintyReason || '').trim();

  if (!resolvedDetectedGrade && !resolvedDetectedLessonTitle && !resolvedDetectedLessonNumber) {
    detectionConfidence = 'low';
    if (!detectionUncertaintyReason) {
      detectionUncertaintyReason =
        'AI chưa nhận diện chắc chắn khối lớp và tên bài từ tài liệu. Thầy/Cô vui lòng kiểm tra và chọn thủ công bên dưới.';
    }
  } else if (!resolvedDetectedGrade || (!resolvedDetectedLessonTitle && !resolvedDetectedLessonNumber)) {
    if (detectionConfidence === 'high') detectionConfidence = 'medium';
    if (!detectionUncertaintyReason) {
      detectionUncertaintyReason = !resolvedDetectedGrade
        ? 'Chưa đọc rõ khối lớp trong tài liệu — vui lòng kiểm tra trước khi đồng bộ.'
        : 'Chưa đọc rõ số/tên bài học trong tài liệu — vui lòng kiểm tra trước khi đồng bộ.';
    }
  }

  if (detectionConfidence !== 'high' && detectionUncertaintyReason) {
    if (!uncertaintiesList.includes(detectionUncertaintyReason)) {
      uncertaintiesList.push(detectionUncertaintyReason);
    }
  }

  const matchCheck = buildLessonMatchCheck(
    { detectedGrade: resolvedDetectedGrade, detectedLessonTitle: resolvedDetectedLessonTitle },
    grade,
    lessonTitle,
    detectedFileGrade,
    detectedFileLesson
  );
  const isMatchLesson = parsed.isMatchLesson !== false && matchCheck.isMatchLesson;
  const matchWarning = parsed.matchWarning || matchCheck.matchWarning || '';

  const analysisVersion = `ver-${Date.now()}`;
  const durationMs = Date.now() - startedAt;
  const sortedOcrPages = Array.from(new Set(ocrPages)).sort((a, b) => a - b);

  const analysisResult = {
    lessonTitle: parsed.lessonTitle || lessonTitle,
    grade: parsed.grade || grade,
    sourceDescription:
      parsed.sourceDescription ||
      (sourceType === 'manual'
        ? 'Nội dung bài học do giáo viên dán trực tiếp'
        : `Tài liệu tải lên (${processedFiles.map((f) => f.name).join(', ')})`),
    isMatchLesson,
    matchWarning,
    coreKnowledge: normalizedKnowledge.map((k: any) => `[${k.id}] ${k.content}`),
    learningOutcomes: normalizedOutcomes.map(
      (y: any) => `[${y.id}] ${y.outcome} (Liên kết: ${y.relatedKnowledgeIds.join(', ')})`
    ),
    questionThemes: normalizedThemes.map(
      (c: any) => `[${c.id}] ${c.theme} (Liên kết: ${c.relatedKnowledgeId}, ${c.relatedOutcomeId})`
    ),
    structuredKnowledge: normalizedKnowledge,
    structuredOutcomes: normalizedOutcomes,
    structuredThemes: normalizedThemes,
    originSummary: parsed.originSummary || undefined,
    consistencyAudit: {
      isConsistent: consistencyWarnings.length === 0,
      warnings: consistencyWarnings,
    },
    uncertaintiesOrWarnings: uncertaintiesList,
    rawSummary: String(parsed.rawSummary || '').trim(),
    analyzedAt: new Date().toISOString(),
    analysisVersion,
    isConfirmedByTeacher: false,
    processedPages: totalPages,
    detectedGrade: resolvedDetectedGrade || grade,
    detectedLessonTitle: resolvedDetectedLessonTitle || lessonTitle,
    detectedBookSeries: resolvedDetectedBook || undefined,
    detectedLessonNumber: resolvedDetectedLessonNumber || undefined,
    detectionConfidence,
    detectionUncertaintyReason: detectionUncertaintyReason || undefined,
    isScannedPdf,
    fileFormat:
      processedFiles[0]?.mimeType ||
      (processedFiles[0]?.name?.endsWith('.pdf')
        ? 'application/pdf'
        : sourceType === 'manual'
          ? 'text/plain'
          : 'unknown'),
    contentHash: contentHash || undefined,
    modelUsed,
    extractionMethod,
    durationMs,
    cacheHit: false,
    ocrPages: sortedOcrPages.length > 0 ? sortedOcrPages : undefined,
  };

  const materialRecord = {
    id: `mat-${Date.now()}`,
    grade,
    lessonTitle,
    schoolYear,
    sourceType,
    manualText: sourceType === 'manual' ? manualText : undefined,
    files: processedFiles,
    analysis: analysisResult,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  serverStorage.saveMaterial(materialRecord);
  return { material: materialRecord, analysis: analysisResult };
}

async function extractAndPlanSourceInputs(params: {
  sourceType: 'upload' | 'manual';
  manualText?: string;
  files?: any[];
  forcePdfOcr?: boolean;
  onStage?: (stage: MaterialStageKey, message: string, detail?: string) => void;
}) {
  const tStart = Date.now();
  const { sourceType, manualText = '', files = [], forcePdfOcr = false, onStage } = params;

  let detectedFileGrade: string | null = null;
  let detectedFileLesson: string | null = null;
  let detectedFileBookSeries: string | null = null;

  if (sourceType === 'manual') {
    const cleanText = String(manualText || '').trim();
    if (cleanText.length < 30) {
      const err: any = new Error(
        'Nội dung nhập thủ công quá ngắn (cần tối thiểu 30 ký tự nội dung bài học thực tế để AI không phải suy đoán từ tên bài).'
      );
      err.httpStatus = 400;
      throw err;
    }
    const contentHash = computeServerContentHash({ sourceType: 'manual', manualText: cleanText });
    const plan = buildMaterialAnalysisChunks({
      pdfResults: [],
      wordTexts: [],
      manualText: cleanText,
      uploadedImages: [],
    });
    return {
      contentHash,
      extractionMethod: 'manual_text' as const,
      totalPages: 1,
      isScannedPdf: false,
      ocrPages: [] as number[],
      processedFiles: [] as any[],
      combinedText: cleanText,
      warnings: [] as string[],
      detectedFileGrade,
      detectedFileLesson,
      detectedFileBookSeries,
      chunks: plan.chunks,
      useFastSingleShot: plan.useFastSingleShot,
      extractionDurationMs: Date.now() - tStart,
    };
  }

  if (sourceType !== 'upload') {
    const err: any = new Error(
      'Nguồn tài liệu không hợp lệ. Vui lòng chọn Tab 1 (Tải tài liệu SGK: Ảnh/PDF/Word) hoặc Tab 2 (Dán nội dung bài học).'
    );
    err.httpStatus = 400;
    throw err;
  }

  if (!Array.isArray(files) || files.length === 0) {
    const err: any = new Error(
      'Vui lòng chọn hoặc kéo thả ít nhất 1 tệp tài liệu (PDF, ảnh SGK hoặc Word) để đọc.'
    );
    err.httpStatus = 400;
    throw err;
  }

  // First pass: validate & compute canonical SHA-256 digests
  const fileDigests: Array<{ mimeType: string; size: number; sha256: string }> = [];
  const sanitized: Array<{
    file: any;
    fileName: string;
    fileNameLower: string;
    cleanBase64: string;
    buf: Buffer;
    mime: string;
  }> = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const fileName = String(file?.name || `Tài liệu ${i + 1}`);
    const fileNameLower = fileName.toLowerCase();
    const hints = parseFileMetaHints(fileName);
    if (hints.grade && !detectedFileGrade) detectedFileGrade = hints.grade;
    if (hints.lesson && !detectedFileLesson) detectedFileLesson = hints.lesson;
    if (hints.bookSeries && !detectedFileBookSeries) detectedFileBookSeries = hints.bookSeries;

    const rawBase64 = String(file?.dataBase64 || '');
    const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/, '').trim();
    if (!cleanBase64) {
      const err: any = new Error(
        `Tệp "${fileName}" không chứa dữ liệu nhị phân hợp lệ. Vui lòng tải lại tệp.`
      );
      err.httpStatus = 400;
      throw err;
    }
    const buf = Buffer.from(cleanBase64, 'base64');
    if (buf.length > 25 * 1024 * 1024) {
      const err: any = new Error(
        `Tệp "${fileName}" có dung lượng ${(buf.length / (1024 * 1024)).toFixed(1)}MB, vượt quá giới hạn tối đa 25MB.`
      );
      err.httpStatus = 400;
      throw err;
    }
    const mime =
      fileNameLower.endsWith('.pdf') || file?.mimeType === 'application/pdf'
        ? 'application/pdf'
        : String(file?.mimeType || 'application/octet-stream');
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    fileDigests.push({ mimeType: mime, size: buf.length, sha256 });
    sanitized.push({ file, fileName, fileNameLower, cleanBase64, buf, mime });
  }

  const contentHash = computeServerContentHash({
    sourceType: 'upload',
    fileDigests,
    forcePdfOcr: Boolean(forcePdfOcr),
  });

  return {
    contentHash,
    sanitized,
    detectedFileGrade,
    detectedFileLesson,
    detectedFileBookSeries,
    parseFiles: async () => {
      onStage?.('extracting', 'Đang trích xuất văn bản và hình ảnh...', `${sanitized.length} tệp tài liệu`);

      const pdfResults: PdfExtractionResult[] = [];
      const wordTexts: Array<{ fileName: string; text: string }> = [];
      const uploadedImages: Array<{ fileName: string; mimeType: string; dataBase64: string }> = [];
      const processedFiles: any[] = [];
      const warnings: string[] = [];
      const ocrPagesSet = new Set<number>();
      let totalPages = 0;
      let isScannedPdf = false;
      let hasDirectText = false;
      let hasWordText = false;
      let hasVisionInput = false;

      for (let i = 0; i < sanitized.length; i++) {
        const { file, fileName, fileNameLower, cleanBase64, buf, mime } = sanitized[i];
        const fileId = `file-${Date.now()}-${i}`;
        const isDocx =
          fileNameLower.endsWith('.docx') ||
          mime.includes('wordprocessingml') ||
          mime.includes('officedocument');
        const isPdf = fileNameLower.endsWith('.pdf') || mime === 'application/pdf';
        const isImage = mime.startsWith('image/') || /\.(jpg|jpeg|png|webp)$/i.test(fileNameLower);

        if (isPdf) {
          const pdfRes = await extractPdfWithSelectiveOcr(buf, fileName, {
            forcePdfOcr: Boolean(forcePdfOcr),
          });
          pdfResults.push(pdfRes);
          totalPages += pdfRes.totalPages;
          if (pdfRes.hasDirectText) hasDirectText = true;
          if (pdfRes.isScannedPdf) isScannedPdf = true;
          if (pdfRes.ocrPages.length > 0 || pdfRes.fallbackRawPdfBase64) hasVisionInput = true;
          pdfRes.ocrPages.forEach((p) => ocrPagesSet.add(p));
          warnings.push(...pdfRes.warnings);

          console.log(
            `[DocExtract] PDF "${fileName}": pages=${pdfRes.totalPages} textChars=${pdfRes.combinedText.length} ocrPages=[${pdfRes.ocrPages.join(',')}] missingOcrPages=[${(pdfRes.missingOcrPages || []).join(',')}] textMs=${pdfRes.timings.textExtractMs}ms visDetectMs=${pdfRes.timings.visualDetectMs}ms shotMs=${pdfRes.timings.screenshotMs}ms optMs=${pdfRes.timings.imageOptimizeMs || 0}ms`
          );

          onStage?.(
            'extracting',
            pdfRes.ocrPages.length > 0
              ? `Trích xuất ${pdfRes.totalPages} trang PDF + OCR chọn lọc ${pdfRes.ocrPages.length} trang`
              : `Đã trích xuất văn bản PDF trực tiếp (${pdfRes.totalPages} trang)`,
            `${pdfRes.combinedText.length.toLocaleString('vi-VN')} ký tự${pdfRes.ocrPages.length > 0 ? ` • Trang hình/sơ đồ: ${pdfRes.ocrPages.slice(0, 6).join(', ')}` : ''}`
          );

          processedFiles.push({
            id: fileId,
            name: fileName,
            size: buf.length,
            mimeType: mime,
            pageCount: pdfRes.totalPages,
            uploadedAt: new Date().toISOString(),
            extractedText: pdfRes.combinedText || undefined,
          });
        } else if (isDocx) {
          const wordRes = await extractWordTextClean(buf, fileName);
          hasWordText = true;
          totalPages += 1;
          wordTexts.push({ fileName, text: wordRes.text });
          console.log(`[DocExtract] DOCX "${fileName}": chars=${wordRes.text.length} ms=${wordRes.durationMs}ms`);
          onStage?.(
            'extracting',
            'Đã trích xuất văn bản Word trực tiếp',
            `${wordRes.text.length.toLocaleString('vi-VN')} ký tự`
          );
          processedFiles.push({
            id: fileId,
            name: fileName,
            size: buf.length,
            mimeType: mime,
            uploadedAt: new Date().toISOString(),
            extractedText: wordRes.text,
          });
        } else if (isImage) {
          const normalizedImgMime =
            mime.startsWith('image/')
              ? mime
              : fileNameLower.endsWith('.png')
                ? 'image/png'
                : fileNameLower.endsWith('.webp')
                  ? 'image/webp'
                  : 'image/jpeg';
          hasVisionInput = true;
          totalPages += 1;
          const optImg = await optimizeImageForVision(cleanBase64, normalizedImgMime, {
            maxWidth: 1180,
            maxHeight: 1580,
            jpegQuality: 82,
          });
          uploadedImages.push({
            fileName,
            mimeType: optImg.mimeType,
            dataBase64: optImg.dataBase64,
          });
          processedFiles.push({
            id: fileId,
            name: fileName,
            size: buf.length,
            mimeType: normalizedImgMime,
            pageCount: 1,
            uploadedAt: new Date().toISOString(),
          });
        }
      }

      const combinedText = [
        ...pdfResults.map((p) => (p.combinedText ? `--- PDF "${p.fileName}" ---\n${p.combinedText}` : '')),
        ...wordTexts.map((w) => `--- WORD "${w.fileName}" ---\n${w.text}`),
      ]
        .filter(Boolean)
        .join('\n\n')
        .slice(0, 48000);

      const extractionMethod: 'direct_text' | 'word_text' | 'vision_ocr' | 'hybrid_pdf' =
        hasVisionInput && hasDirectText
          ? 'hybrid_pdf'
          : hasVisionInput
            ? 'vision_ocr'
            : hasWordText && !hasDirectText
              ? 'word_text'
              : 'direct_text';

      const plan = buildMaterialAnalysisChunks({
        pdfResults,
        wordTexts,
        uploadedImages,
      });

      return {
        extractionMethod,
        totalPages: Math.max(1, totalPages),
        isScannedPdf,
        ocrPages: Array.from(ocrPagesSet).sort((a, b) => a - b),
        processedFiles,
        combinedText,
        warnings,
        chunks: plan.chunks,
        useFastSingleShot: plan.useFastSingleShot,
        extractionDurationMs: Date.now() - tStart,
      };
    },
  };
}

function mergeRegionResults(parts: Array<{ label: string; result?: PartialChunkAnalysisResult }>): PartialChunkAnalysisResult {
  const valid = parts.map((p) => p.result).filter(Boolean) as PartialChunkAnalysisResult[];
  const merged: PartialChunkAnalysisResult = {
    isReadable: valid.some((r) => r.isReadable !== false),
    detectedGrade: valid.find((r) => r.detectedGrade)?.detectedGrade,
    detectedBookSeries: valid.find((r) => r.detectedBookSeries)?.detectedBookSeries,
    detectedLessonNumber: valid.find((r) => r.detectedLessonNumber)?.detectedLessonNumber,
    detectedLessonTitle: valid.find((r) => r.detectedLessonTitle)?.detectedLessonTitle,
    detectionConfidence: valid.find((r) => r.detectionConfidence === 'high')?.detectionConfidence || valid.find((r) => r.detectionConfidence)?.detectionConfidence,
    detectionUncertaintyReason: valid.find((r) => r.detectionUncertaintyReason)?.detectionUncertaintyReason,
    knowledgeItems: [],
    outcomeItems: [],
    themeItems: [],
    visualNotes: [],
    summaryPoints: [],
    warnings: [],
  };
  const seen = new Set<string>();
  const uniqPush = (arr: any[], key: string, item: any) => {
    const k = key.toLowerCase().trim().slice(0, 90);
    if (!k || seen.has(k)) return;
    seen.add(k);
    arr.push(item);
  };
  for (const r of valid) {
    for (const k of r.knowledgeItems || []) uniqPush(merged.knowledgeItems, `k:${k.content}`, k);
    for (const y of r.outcomeItems || []) uniqPush(merged.outcomeItems, `y:${y.outcome}`, y);
    for (const c of r.themeItems || []) uniqPush(merged.themeItems, `c:${c.theme}`, c);
    for (const v of r.visualNotes || []) uniqPush(merged.visualNotes, `v:${v}`, v);
    for (const s of r.summaryPoints || []) uniqPush(merged.summaryPoints, `s:${s}`, s);
    for (const w of r.warnings || []) if (!merged.warnings.includes(w)) merged.warnings.push(w);
  }
  return merged;
}

async function runSingleChunkExtraction(
  client: GoogleGenAI,
  chunk: MaterialAnalysisChunkInput,
  grade: string,
  lessonTitle: string,
  abortSignal?: AbortSignal,
  opts?: {
    jobId?: string;
    onRegionProgress?: (regionParts: NonNullable<MaterialAnalysisChunkInput['regionParts']>) => boolean;
  }
): Promise<{ parsed: PartialChunkAnalysisResult; modelUsed: string; durationMs: number; regionParts?: NonNullable<MaterialAnalysisChunkInput['regionParts']> }> {
  const adaptiveStage = chunk.adaptiveStage || 0;
  const startedAt = Date.now();
  const hasImages = Array.isArray(chunk.images) && chunk.images.length > 0 && !chunk.fallbackRawPdfBase64;
  const preferFallbackModelFirst =
    adaptiveStage >= 1 && (chunk.modelUsed === 'gemini-3.5-flash-lite' || chunk.lastErrorStatus === 504);

  // Adaptive Stage 2+ for image chunks: split multi-image chunks into 1-image parts OR split a single complex diagram page into overlapping top/bottom regions!
  if (hasImages && adaptiveStage >= 2) {
    let regionParts = chunk.regionParts;
    if (!Array.isArray(regionParts) || regionParts.length === 0) {
      if (chunk.images.length >= 2) {
        regionParts = chunk.images.map((img, idx) => ({
          index: idx,
          label: `${chunk.label} – Ảnh ${idx + 1}/${chunk.images.length}`,
          mime_type: img.mime_type,
          data: img.data,
          pageNumber: img.pageNumber,
          status: 'pending' as const,
          attempts: 0,
        }));
      } else {
        const onlyImg = chunk.images[0];
        const split = await splitImageIntoRegions(onlyImg.data, onlyImg.mime_type, 'vertical_2', chunk.label);
        if (split.length >= 2) {
          regionParts = split.map((part, idx) => ({
            index: idx,
            label: part.label,
            mime_type: part.mime_type,
            data: part.data,
            pageNumber: onlyImg.pageNumber,
            status: 'pending' as const,
            attempts: 0,
          }));
        }
      }
      if (regionParts && regionParts.length > 0) {
        chunk.regionParts = regionParts;
        const ok = opts?.onRegionProgress?.(regionParts);
        if (ok === false) {
          const ab = new Error('Tác vụ đã bị hủy.');
          ab.name = 'AbortError';
          throw ab;
        }
      }
    }

    if (Array.isArray(regionParts) && regionParts.length >= 2) {
      const modelsUsed = new Set<string>();
      for (const part of regionParts) {
        if (part.status === 'completed' && part.result) {
          if (part.modelUsed) modelsUsed.add(part.modelUsed);
          continue;
        }
        if (abortSignal?.aborted) {
          const ab = new Error('Đã hủy yêu cầu phân tích tài liệu.');
          ab.name = 'AbortError';
          throw ab;
        }

        part.status = 'running';
        part.attempts = (part.attempts || 0) + 1;
        const compressed = await downscaleImageAdaptive(part.data, part.mime_type, 2);
        const partPrompt = `Bài đang chọn: "${lessonTitle}" (${grade}). Vùng tài liệu: ${part.label}.
Trích xuất đầy đủ ý chính, chữ tiếng Việt, mũi tên, nhánh Đúng/Sai và khối lệnh (nếu có) trong vùng hình ảnh này.${
          chunk.text && part.index === 0 ? `\n\n${chunk.text.slice(0, 2600)}` : ''
        }`;

        try {
          const aiRes = await callFastDocumentAnalysis(client, {
            input: [
              { type: 'image', mime_type: compressed.mimeType, data: compressed.dataBase64 },
              { type: 'text', text: partPrompt },
            ],
            systemInstruction: CHUNK_DOC_SYSTEM_INSTRUCTION,
            isMultimodal: true,
            schema: CHUNK_ANALYSIS_SCHEMA,
            timeoutMs: 20000,
            abortSignal,
            preferFallbackModelFirst: part.attempts > 1 || preferFallbackModelFirst,
            logMeta: {
              jobId: opts?.jobId,
              chunkLabel: part.label,
              pageNumbers: chunk.pageNumbers,
              adaptiveStage,
            },
          });

          const parsedRaw = parseAiJsonSafely(aiRes.text);
          const validated = validateChunkExtractionResult(parsedRaw);
          if (!validated.valid || !validated.normalized) {
            const badJsonErr: any = new Error(validated.reason || 'Phản hồi JSON cho vùng ảnh chưa hợp lệ.');
            badJsonErr.status = 502;
            throw badJsonErr;
          }

          part.status = 'completed';
          part.result = validated.normalized;
          part.modelUsed = aiRes.modelUsed;
          part.durationMs = aiRes.durationMs;
          part.lastError = undefined;
          part.data = ''; // Free image bytes immediately after this region succeeded!
          modelsUsed.add(aiRes.modelUsed);

          const ok = opts?.onRegionProgress?.(regionParts);
          if (ok === false) {
            const ab = new Error('Tác vụ đã bị hủy.');
            ab.name = 'AbortError';
            throw ab;
          }
        } catch (partErr: any) {
          part.status = partErr?.name === 'AbortError' ? 'pending' : 'failed';
          part.lastError = partErr?.message || 'Lỗi phân tích vùng ảnh.';
          opts?.onRegionProgress?.(regionParts);
          throw partErr;
        }
      }

      const merged = mergeRegionResults(regionParts);
      const validatedMerged = validateChunkExtractionResult(merged);
      if (!validatedMerged.valid || !validatedMerged.normalized) {
        const badMerged: any = new Error(validatedMerged.reason || 'Kết quả hợp nhất các vùng ảnh chưa đầy đủ.');
        badMerged.status = 502;
        throw badMerged;
      }

      return {
        parsed: validatedMerged.normalized,
        modelUsed: Array.from(modelsUsed).join(', ') || 'gemini-3.5-flash-lite',
        durationMs: Date.now() - startedAt,
        regionParts,
      };
    }
  }

  // Standard (stage 0) or Adaptive Compressed (stage 1) single call
  const blocks: any[] = [];
  if (chunk.fallbackRawPdfBase64) {
    blocks.push({
      type: 'document',
      mime_type: 'application/pdf',
      data: chunk.fallbackRawPdfBase64,
    });
  } else {
    for (const img of chunk.images || []) {
      if (adaptiveStage >= 1) {
        const smaller = await downscaleImageAdaptive(img.data, img.mime_type, adaptiveStage);
        blocks.push({
          type: 'image',
          mime_type: smaller.mimeType,
          data: smaller.dataBase64,
        });
      } else {
        blocks.push({
          type: 'image',
          mime_type: img.mime_type,
          data: img.data,
        });
      }
    }
  }

  const prompt = `Bài đang chọn: "${lessonTitle}" (${grade}). Phần: ${chunk.label}.
Trích xuất đầy đủ ý chính, sơ đồ/lưu đồ/khối lệnh/mũi tên Đúng-Sai (nếu có) và nhận diện khối/bài học trong phần này.${
    chunk.text ? `\n\n${chunk.text}` : '\n\n(Đọc trực tiếp văn bản, sơ đồ, lưu đồ, khối lệnh từ hình/PDF đính kèm.)'
  }`;

  const input = blocks.length > 0 ? [...blocks, { type: 'text', text: prompt }] : prompt;
  const aiRes = await callFastDocumentAnalysis(client, {
    input,
    systemInstruction: CHUNK_DOC_SYSTEM_INSTRUCTION,
    isMultimodal: blocks.length > 0,
    schema: CHUNK_ANALYSIS_SCHEMA,
    abortSignal,
    preferFallbackModelFirst,
    logMeta: {
      jobId: opts?.jobId,
      chunkLabel: chunk.label,
      pageNumbers: chunk.pageNumbers,
      adaptiveStage,
    },
  });

  const parsedRaw = parseAiJsonSafely(aiRes.text);
  const validated = validateChunkExtractionResult(parsedRaw);
  if (!validated.valid || !validated.normalized) {
    const badErr: any = new Error(validated.reason || 'Phản hồi AI chưa đủ cấu trúc kiến thức hợp lệ.');
    badErr.status = 502;
    throw badErr;
  }

  return { parsed: validated.normalized, modelUsed: aiRes.modelUsed, durationMs: aiRes.durationMs };
}

function serializeMaterialJobForClient(job: MaterialAnalysisJob, opts?: { includeResults?: boolean }) {
  const includeResults = opts?.includeResults !== false;
  const missingChunkLabels = job.chunks
    .filter((c) => c.status !== 'completed')
    .map((c) => c.label);
  const manualChunkCount = job.chunks.filter(
    (c) => c.status === 'completed' && (c.origin === 'teacher_manual' || c.result?.origin === 'teacher_manual')
  ).length;
  return {
    id: job.id,
    grade: job.grade,
    lessonTitle: job.lessonTitle,
    schoolYear: job.schoolYear,
    sourceType: job.sourceType,
    contentHash: job.contentHash,
    extractionMethod: job.extractionMethod,
    totalPages: job.totalPages,
    isScannedPdf: job.isScannedPdf,
    ocrPages: job.ocrPages,
    status: job.status,
    failedStage: job.failedStage,
    lastError: job.lastError,
    lastErrorStatus: job.lastErrorStatus,
    lastErrorRetryable: job.lastErrorRetryable,
    quotaKind: job.quotaKind,
    retrySource: job.retrySource,
    quotaMetric: job.quotaMetric,
    retryAfterMs: job.retryAfterMs,
    nextRetryAt: job.nextRetryAt,
    pausedReason: job.pausedReason,
    extractionDurationMs: job.extractionDurationMs,
    totalDurationMs: job.totalDurationMs,
    materialId: job.materialId,
    chunksCompleted: job.chunks.filter((c) => c.status === 'completed').length,
    chunksTotal: job.chunks.length,
    missingChunkLabels,
    hasManualEntries: manualChunkCount > 0,
    manualChunkCount,
    isLocked: Boolean(job.activeLock && new Date(job.activeLock.expiresAt).getTime() > Date.now()),
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    chunks: job.chunks.map((c) => ({
      index: c.index,
      label: c.label,
      pageNumbers: c.pageNumbers,
      imageCount: c.images?.length || 0,
      textLength: c.text?.length || 0,
      payloadBytes: c.payloadBytes || 0,
      status: c.status,
      attempts: c.attempts,
      adaptiveStage: c.adaptiveStage || 0,
      regionCompleted: Array.isArray(c.regionParts) ? c.regionParts.filter((r) => r.status === 'completed').length : 0,
      regionTotal: Array.isArray(c.regionParts) ? c.regionParts.length : 0,
      lastError: c.lastError,
      lastErrorStatus: c.lastErrorStatus,
      durationMs: c.durationMs,
      modelUsed: c.modelUsed,
      origin: c.origin || (c.result?.origin === 'teacher_manual' ? 'teacher_manual' : c.status === 'completed' ? 'ai' : undefined),
      teacherNote: c.teacherNote,
      editedAt: c.editedAt,
      ...(includeResults && c.result ? { result: c.result } : {}),
    })),
    warnings: job.warnings,
  };
}

// 1A. Durable Chunked Material Analysis Jobs (Vercel-compatible, saves progress per chunk, retries ONLY failed chunk)
app.post('/api/materials/analyze-jobs', verifyTeacherAuth, async (req: Request, res: Response) => {
  const startedAt = Date.now();
  const {
    grade = 'Lớp 3',
    lessonTitle = 'Bài học Tin học',
    schoolYear = getSchoolYear(),
    sourceType = 'upload',
    manualText = '',
    files = [],
    forcePdfOcr = false,
    forceReanalyze = false,
  } = req.body || {};

  try {
    if (!aiClient) {
      return res.status(500).json({
        success: false,
        failedStage: 'reading',
        error: 'Hệ thống chưa cấu hình khóa GEMINI_API_KEY trên máy chủ.',
      });
    }

    const prep = await extractAndPlanSourceInputs({
      sourceType,
      manualText,
      files,
      forcePdfOcr: Boolean(forcePdfOcr),
    });

    // Instant cache hit BEFORE parsing PDF/Word binaries!
    if (!forceReanalyze) {
      const cached = serverStorage.findMaterialByContentHash(prep.contentHash);
      if (cached && cached.analysis && serverStorage.hasCompleteFourFrames(cached)) {
        const adapted = adaptCachedMaterialForLesson({
          cached,
          grade,
          lessonTitle,
          startedAt,
          detectedFileGrade: prep.detectedFileGrade,
          detectedFileLesson: prep.detectedFileLesson,
        });
        return res.json({
          success: true,
          cacheHit: true,
          material: adapted.material,
          analysis: adapted.analysis,
        });
      }
    }

    const parsedPlan =
      sourceType === 'manual' ? (prep as any) : await (prep as any).parseFiles();

    const job: MaterialAnalysisJob = {
      id: `mjob-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      grade,
      lessonTitle,
      schoolYear,
      sourceType,
      manualText: sourceType === 'manual' ? String(manualText || '').trim() : undefined,
      contentHash: prep.contentHash,
      forcePdfOcr: Boolean(forcePdfOcr),
      extractionMethod: parsedPlan.extractionMethod,
      totalPages: parsedPlan.totalPages,
      isScannedPdf: parsedPlan.isScannedPdf,
      ocrPages: parsedPlan.ocrPages,
      detectedFileGrade: prep.detectedFileGrade,
      detectedFileLesson: prep.detectedFileLesson,
      detectedFileBookSeries: prep.detectedFileBookSeries,
      processedFiles: parsedPlan.processedFiles,
      combinedText: parsedPlan.combinedText,
      warnings: parsedPlan.warnings || [],
      status: 'pending',
      chunks: parsedPlan.chunks,
      extractionDurationMs: parsedPlan.extractionDurationMs,
      totalDurationMs: Date.now() - startedAt,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    serverStorage.saveMaterialAnalysisJob(job);

    return res.json({
      success: true,
      cacheHit: false,
      useFastSingleShot: Boolean(parsedPlan.useFastSingleShot),
      job: serializeMaterialJobForClient(job),
    });
  } catch (err: any) {
    const httpStatus = err?.httpStatus || 500;
    return res.status(httpStatus).json({
      success: false,
      failedStage: 'extracting',
      retryable: httpStatus >= 500,
      error: err?.message || 'Không thể đọc và trích xuất nội dung tài liệu.',
    });
  }
});

// 0. Zero-Gemini-Call Quota & Cooldown Status Endpoint
app.get('/api/ai/quota-status', verifyTeacherAuth, (_req: Request, res: Response) => {
  return res.json({
    success: true,
    ...getQuotaStatusSnapshot(),
  });
});

app.get('/api/materials/analyze-jobs/:jobId', verifyTeacherAuth, (req: Request, res: Response) => {
  const { reclaimed, job } = serverStorage.reclaimExpiredRunningChunks(req.params.jobId);
  if (!job) {
    return res.status(404).json({ success: false, code: 'JOB_NOT_FOUND', error: 'Không tìm thấy tác vụ phân tích tài liệu.' });
  }
  if (reclaimed > 0) {
    console.log(`[MaterialJob ${job.id}] Reclaimed ${reclaimed} stale running chunk(s) on status check`);
  }
  const material = job.materialId ? serverStorage.getMaterial(job.materialId) : undefined;
  return res.json({
    success: true,
    reclaimedStale: reclaimed > 0,
    job: serializeMaterialJobForClient(job, { includeResults: req.query.includeResults !== '0' }),
    ...(material ? { material, analysis: material.analysis } : {}),
  });
});

// Manual chunk edit / manual completion (0 Gemini calls!)
app.patch('/api/materials/analyze-jobs/:jobId/chunks/:chunkIndex', verifyTeacherAuth, (req: Request, res: Response) => {
  const jobId = req.params.jobId;
  const chunkIndex = Number(req.params.chunkIndex);
  if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
    return res.status(400).json({ success: false, error: 'Chỉ số phần tài liệu không hợp lệ.' });
  }

  let job = serverStorage.getMaterialAnalysisJob(jobId);
  if (!job && req.body?.jobSnapshot) {
    job = serverStorage.rehydrateMaterialAnalysisJobSnapshot(req.body.jobSnapshot);
  }
  if (!job) {
    return res.status(404).json({ success: false, code: 'JOB_NOT_FOUND', error: 'Không tìm thấy tác vụ phân tích tài liệu.' });
  }
  if (job.status === 'cancelled') {
    return res.status(409).json({ success: false, code: 'JOB_CANCELLED', error: 'Tác vụ này đã bị hủy.' });
  }

  const chunk = job.chunks.find((c) => c.index === chunkIndex);
  if (!chunk) {
    return res.status(404).json({ success: false, error: 'Không tìm thấy phần tài liệu cần bổ sung.' });
  }

  const body = req.body || {};
  const toCleanLines = (val: any): string[] => {
    if (Array.isArray(val)) return val.map((x) => String(x?.content ?? x?.outcome ?? x?.theme ?? x ?? '').trim()).filter(Boolean);
    if (typeof val === 'string') return val.split('\n').map((s) => s.trim()).filter(Boolean);
    return [];
  };

  const kLines = toCleanLines(body.knowledgeItems);
  const yLines = toCleanLines(body.outcomeItems);
  const cLines = toCleanLines(body.themeItems);
  const vLines = toCleanLines(body.visualNotes);
  const sLines = toCleanLines(body.summaryPoints);
  const teacherNote = String(body.teacherNote || '').trim().slice(0, 600);

  if (kLines.length === 0 && vLines.length === 0 && sLines.length === 0) {
    return res.status(400).json({
      success: false,
      error: 'Vui lòng nhập ít nhất 1 ý kiến thức trọng tâm, mô tả sơ đồ/hình ảnh hoặc ý tóm tắt cho phần này.',
    });
  }

  const nowIso = new Date().toISOString();
  const prevResult = chunk.result || {};
  const manualResult: PartialChunkAnalysisResult = {
    isReadable: true,
    origin: 'teacher_manual',
    teacherNote: teacherNote || undefined,
    editedAt: nowIso,
    detectedGrade: prevResult.detectedGrade || job.grade,
    detectedBookSeries: prevResult.detectedBookSeries,
    detectedLessonNumber: prevResult.detectedLessonNumber,
    detectedLessonTitle: prevResult.detectedLessonTitle || job.lessonTitle,
    detectionConfidence: prevResult.detectionConfidence || 'medium',
    knowledgeItems: kLines.map((content) => ({
      content,
      sourceSection: chunk.label,
      origin: 'teacher_manual' as const,
    })),
    outcomeItems: yLines.map((outcome) => ({
      outcome,
      sourceSection: chunk.label,
      origin: 'teacher_manual' as const,
    })),
    themeItems: cLines.map((theme) => ({
      theme,
      origin: 'teacher_manual' as const,
    })),
    visualNotes: vLines,
    summaryPoints: sLines,
    warnings: [],
  };

  chunk.status = 'completed';
  chunk.origin = 'teacher_manual';
  chunk.teacherNote = teacherNote || undefined;
  chunk.editedAt = nowIso;
  chunk.result = manualResult;
  chunk.lastError = undefined;
  chunk.lastErrorStatus = undefined;
  chunk.lockToken = undefined;
  chunk.lockExpiresAt = undefined;
  chunk.images = [];
  chunk.fallbackRawPdfBase64 = undefined;

  if (job.activeLock?.chunkIndex === chunkIndex) {
    job.activeLock = null;
  }

  const allDoneNow = job.chunks.every((x) => x.status === 'completed');
  if (allDoneNow) {
    job.status = 'pending';
    job.lastError = undefined;
    job.failedStage = undefined;
    job.quotaKind = 'none';
    job.retryAfterMs = undefined;
    job.nextRetryAt = undefined;
    job.pausedReason = undefined;
  }
  serverStorage.saveMaterialAnalysisJob(job);

  return res.json({
    success: true,
    geminiCallsUsed: 0,
    done: allDoneNow,
    chunkIndex,
    job: serializeMaterialJobForClient(job, { includeResults: true }),
  });
});

app.post('/api/materials/analyze-jobs/:jobId/next-chunk', verifyTeacherAuth, async (req: Request, res: Response) => {
  const jobId = req.params.jobId;
  if (!aiClient) {
    return res.status(500).json({ success: false, failedStage: 'analyzing', error: 'Thiếu GEMINI_API_KEY.' });
  }

  const requestedIdx = typeof req.body?.chunkIndex === 'number' ? req.body.chunkIndex : -1;
  const lock = serverStorage.tryAcquireMaterialChunkLock(jobId, requestedIdx, 65_000);

  if (!lock.ok) {
    if (lock.reason === 'not_found') {
      return res.status(404).json({ success: false, code: 'JOB_NOT_FOUND', error: 'Không tìm thấy tác vụ phân tích tài liệu.' });
    }
    if (lock.reason === 'cancelled') {
      return res.status(409).json({
        success: false,
        code: 'JOB_CANCELLED',
        error: 'Tác vụ phân tích đã bị hủy.',
        retryable: false,
        job: lock.job ? serializeMaterialJobForClient(lock.job) : undefined,
      });
    }
    if (lock.reason === 'locked') {
      return res.status(409).json({
        success: false,
        code: 'CHUNK_LOCKED',
        error: 'Phần tài liệu này đang được xử lý. Vui lòng đợi hoàn tất trước khi gửi lại.',
        retryable: true,
        job: lock.job ? serializeMaterialJobForClient(lock.job) : undefined,
      });
    }
    // reason === 'done'
    return res.json({
      success: true,
      done: true,
      job: serializeMaterialJobForClient(lock.job!),
    });
  }

  const lockToken = lock.lockToken!;
  const chunkIndex = lock.chunkIndex!;
  const job = lock.job!;
  const targetChunk = job.chunks.find((c) => c.index === chunkIndex)!;
  if (lock.reclaimedStale) {
    console.log(`[MaterialJob ${jobId}] Reclaimed stale lock for chunk=${chunkIndex + 1}/${job.chunks.length}`);
  }

  const abortController = new AbortController();
  activeMaterialJobControllers.set(jobId, { chunkIndex, controller: abortController });

  let clientDisconnected = false;
  const onResClose = () => {
    if (!res.writableEnded) {
      clientDisconnected = true;
      const ab = new Error('Kết nối đã ngắt trước khi hoàn tất.');
      ab.name = 'AbortError';
      abortController.abort(ab);
      serverStorage.releaseAndUpdateMaterialChunk(jobId, chunkIndex, lockToken, (j, c) => {
        if (c.status === 'running') c.status = 'pending';
        c.lastError = 'Kết nối bị gián đoạn trước khi hoàn tất. Có thể tiếp tục phần này.';
        if (j.status === 'running') j.status = 'paused_error';
      });
    }
  };
  res.on('close', onResClose);

  try {
    const out = await runSingleChunkExtraction(
      aiClient,
      targetChunk,
      job.grade,
      job.lessonTitle,
      abortController.signal,
      {
        jobId,
        onRegionProgress: (regionParts) => {
          const updated = serverStorage.releaseAndUpdateMaterialChunk(
            jobId,
            chunkIndex,
            lockToken,
            (_j, c) => {
              c.regionParts = regionParts;
            },
            { keepLock: true }
          );
          return updated.applied;
        },
      }
    );

    const validatedFinal = validateChunkExtractionResult(out.parsed);
    if (!validatedFinal.valid || !validatedFinal.normalized) {
      const badErr: any = new Error(validatedFinal.reason || 'Kết quả chunk chưa hợp lệ nên chưa đánh dấu hoàn thành.');
      badErr.status = 502;
      throw badErr;
    }

    const commit = serverStorage.releaseAndUpdateMaterialChunk(jobId, chunkIndex, lockToken, (j, c) => {
      c.status = 'completed';
      c.result = validatedFinal.normalized;
      c.modelUsed = out.modelUsed;
      c.durationMs = out.durationMs;
      c.lastError = undefined;
      c.lastErrorStatus = undefined;
      if (out.regionParts) c.regionParts = out.regionParts;
      // Free heavy image/PDF base64 immediately once this chunk succeeded!
      c.images = [];
      c.fallbackRawPdfBase64 = undefined;

      j.totalDurationMs = (j.totalDurationMs || 0) + out.durationMs;
      const allDoneNow = j.chunks.every((x) => x.status === 'completed');
      j.status = allDoneNow ? 'running' : 'pending';
      j.lastError = undefined;
      j.failedStage = undefined;
    });

    if (!commit.applied || !commit.job) {
      if (!res.headersSent && !res.writableEnded) {
        return res.status(409).json({
          success: false,
          code: commit.reason === 'cancelled' ? 'JOB_CANCELLED' : 'LOCK_LOST',
          error:
            commit.reason === 'cancelled'
              ? 'Tác vụ phân tích đã bị hủy (kết quả cũ đã bị bỏ qua).'
              : 'Khóa tác vụ đã thay đổi. Vui lòng kiểm tra trạng thái mới nhất.',
          retryable: false,
          job: commit.job ? serializeMaterialJobForClient(commit.job) : undefined,
        });
      }
      return;
    }

    const allDone = commit.job.chunks.every((c) => c.status === 'completed');
    console.log(
      `[MaterialJob ${jobId}] chunk=${chunkIndex + 1}/${commit.job.chunks.length} stage=${targetChunk.adaptiveStage || 0} model=${out.modelUsed} pages=[${targetChunk.pageNumbers.join(',')}] ms=${out.durationMs}ms done=${allDone}`
    );

    if (!res.headersSent && !res.writableEnded) {
      return res.json({
        success: true,
        done: allDone,
        chunkIndex,
        job: serializeMaterialJobForClient(commit.job),
      });
    }
  } catch (err: any) {
    if (err?.name === 'AbortError' || clientDisconnected) {
      serverStorage.releaseAndUpdateMaterialChunk(jobId, chunkIndex, lockToken, (j, c) => {
        if (c.status === 'running') c.status = 'pending';
        if (j.status === 'running') j.status = 'paused_error';
      });
      if (!res.headersSent && !res.writableEnded) {
        return res.status(409).json({
          success: false,
          code: 'ABORTED',
          error: 'Yêu cầu phân tích đã bị hủy hoặc gián đoạn.',
          retryable: true,
        });
      }
      return;
    }

    const info = classifyGeminiQuotaError(err);
    const hasVisualPayload =
      (Array.isArray(targetChunk.images) && targetChunk.images.length > 0) || Boolean(targetChunk.fallbackRawPdfBase64);
    const shouldPauseService = Boolean(info.servicePaused || info.status === 429 || info.status === 503);
    const hasKnownRetry =
      info.retryAfterMs != null && info.retryAfterMs > 0 && info.retrySource !== 'unknown';
    const nextRetryAtIso = hasKnownRetry
      ? new Date(Date.now() + info.retryAfterMs!).toISOString()
      : undefined;

    const failCommit = serverStorage.releaseAndUpdateMaterialChunk(jobId, chunkIndex, lockToken, (j, c) => {
      c.status = 'failed';
      c.lastError = info.message;
      c.lastErrorStatus = info.status;
      // Advance adaptive strategy on retryable timeout/overload for image chunks (max stage 2: split regions)
      if (hasVisualPayload && (info.status === 504 || info.status === 503 || info.status === 502)) {
        c.adaptiveStage = Math.min(2, (c.adaptiveStage || 0) + 1);
      }

      j.status = shouldPauseService ? 'paused_service' : 'paused_error';
      j.failedStage = 'analyzing';
      const stageNote =
        hasVisualPayload && (c.adaptiveStage || 0) === 1
          ? ' Lần thử lại sẽ tự nén nhẹ ảnh để tăng tốc.'
          : hasVisualPayload && (c.adaptiveStage || 0) >= 2
            ? ' Lần thử lại sẽ tự chia vùng ảnh/sơ đồ để xử lý riêng từng phần.'
            : '';
      j.lastError = `Phần "${c.label}": ${info.message}${stageNote}`;
      j.lastErrorStatus = info.status;
      j.lastErrorRetryable = info.retryable;
      j.quotaKind = info.quotaKind;
      j.retrySource = info.retrySource;
      j.quotaMetric = info.quotaMetric;
      j.retryAfterMs = hasKnownRetry ? info.retryAfterMs : undefined;
      j.nextRetryAt = nextRetryAtIso;
      j.pausedReason =
        info.quotaKind === 'daily_quota'
          ? 'daily_quota'
          : info.quotaKind === 'unknown_quota'
          ? 'unknown_quota'
          : info.allModelsOverloaded
          ? 'all_models_overloaded'
          : info.status === 429
          ? 'rate_limit_429'
          : info.status === 504
          ? 'timeout_504'
          : shouldPauseService
          ? 'transient_error'
          : undefined;
    });

    const latestJob = failCommit.job || serverStorage.getMaterialAnalysisJob(jobId);
    console.warn(
      `[MaterialJob ${jobId}] chunk=${chunkIndex + 1} FAIL status=${info.status} quotaKind=${info.quotaKind} retrySource=${info.retrySource} nextAdaptiveStage=${latestJob?.chunks.find((x) => x.index === chunkIndex)?.adaptiveStage ?? 0}`
    );

    if (!res.headersSent && !res.writableEnded) {
      return res.status(info.status).json({
        success: false,
        failedStage: 'analyzing',
        retryable: info.retryable,
        quotaKind: info.quotaKind,
        retrySource: info.retrySource,
        quotaMetric: info.quotaMetric,
        retryAfterMs: hasKnownRetry ? info.retryAfterMs : undefined,
        nextRetryAt: nextRetryAtIso,
        chunkIndex,
        error: latestJob?.lastError || info.message,
        job: latestJob ? serializeMaterialJobForClient(latestJob, { includeResults: true }) : undefined,
      });
    }
  } finally {
    res.off('close', onResClose);
    const live = activeMaterialJobControllers.get(jobId);
    if (live && live.controller === abortController) {
      activeMaterialJobControllers.delete(jobId);
    }
  }
});

app.post('/api/materials/analyze-jobs/:jobId/finalize', verifyTeacherAuth, async (req: Request, res: Response) => {
  const startedAt = Date.now();
  let job = serverStorage.getMaterialAnalysisJob(req.params.jobId);
  if (!job && req.body?.jobSnapshot) {
    job = serverStorage.rehydrateMaterialAnalysisJobSnapshot(req.body.jobSnapshot);
  }
  if (!job) {
    return res.status(404).json({ success: false, error: 'Không tìm thấy tác vụ phân tích tài liệu.' });
  }
  const incomplete = job.chunks.filter((c) => c.status !== 'completed');
  if (incomplete.length > 0) {
    return res.status(400).json({
      success: false,
      failedStage: 'analyzing',
      missingChunkLabels: incomplete.map((c) => c.label),
      error: `Còn ${incomplete.length} phần tài liệu chưa hoàn tất (${incomplete.map((c) => c.label).join('; ')}). Không thể đánh dấu hoàn thành khi còn trang hoặc sơ đồ chưa được phân tích hay xác nhận bổ sung thủ công.`,
      job: serializeMaterialJobForClient(job, { includeResults: true }),
    });
  }

  try {
    const merged = mergeChunkExtractions(job.chunks);
    if (!merged.isReadable) {
      return res.status(422).json({
        success: false,
        failedStage: 'verifying',
        error:
          merged.unreadableReason ||
          'Tài liệu không đọc được nội dung hợp lệ (mờ, trắng hoặc không chứa bài học Tin học).',
      });
    }

    const aiModels = Array.from(new Set(job.chunks.map((c) => c.modelUsed).filter(Boolean))).join(', ');
    const modelLabel =
      merged.manualChunkCount > 0 && merged.aiChunkCount > 0
        ? `${aiModels || 'gemini-3.5-flash-lite'} + teacher_manual`
        : merged.manualChunkCount > 0
        ? 'teacher_manual'
        : aiModels || 'gemini-3.5-flash-lite';
    const fakeStart = Date.now() - (job.totalDurationMs + job.extractionDurationMs + (Date.now() - startedAt));

    const outcome = assembleFinalMaterialRecord({
      grade: job.grade,
      lessonTitle: job.lessonTitle,
      schoolYear: job.schoolYear,
      sourceType: job.sourceType,
      manualText: job.manualText,
      processedFiles: job.processedFiles,
      combinedText: job.combinedText,
      contentHash: job.contentHash,
      totalPages: job.totalPages,
      isScannedPdf: job.isScannedPdf,
      ocrPages: job.ocrPages,
      extractionMethod: job.extractionMethod,
      modelUsed: modelLabel,
      startedAt: fakeStart,
      detectedFileGrade: job.detectedFileGrade,
      detectedFileLesson: job.detectedFileLesson,
      detectedFileBookSeries: job.detectedFileBookSeries,
      parsed: {
        isReadable: true,
        detectedGrade: merged.detectedGrade,
        detectedBookSeries: merged.detectedBookSeries,
        detectedLessonNumber: merged.detectedLessonNumber,
        detectedLessonTitle: merged.detectedLessonTitle,
        detectionConfidence: merged.detectionConfidence,
        detectionUncertaintyReason: merged.detectionUncertaintyReason,
        isMatchLesson: true,
        structuredKnowledge: merged.knowledgeItems,
        structuredOutcomes: merged.outcomeItems,
        structuredThemes: merged.themeItems,
        originSummary: {
          hasManualEntries: merged.hasManualEntries,
          aiChunkCount: merged.aiChunkCount,
          manualChunkCount: merged.manualChunkCount,
          manualChunkLabels: merged.manualChunkLabels,
        },
        rawSummary: merged.summaryText,
        uncertaintiesOrWarnings: merged.warnings,
      },
      extraWarnings: job.warnings,
    });

    job.status = 'completed';
    job.materialId = outcome.material.id;
    job.lastError = undefined;
    job.failedStage = undefined;
    job.quotaKind = 'none';
    job.retryAfterMs = undefined;
    job.nextRetryAt = undefined;
    job.pausedReason = undefined;
    // Drop raw images/PDFs after successful finalize to keep storage compact
    job.chunks.forEach((c) => {
      c.images = [];
      c.fallbackRawPdfBase64 = undefined;
    });
    serverStorage.saveMaterialAnalysisJob(job);

    return res.json({
      success: true,
      cacheHit: false,
      geminiCallsUsed: 0,
      material: outcome.material,
      analysis: outcome.analysis,
      job: serializeMaterialJobForClient(job, { includeResults: true }),
    });
  } catch (err: any) {
    const httpStatus = err?.httpStatus || 500;
    job.status = 'paused_error';
    job.failedStage = 'verifying';
    job.lastError = err?.message || 'Lỗi khi tổng hợp và kiểm tra nhất quán 4 khung nội dung.';
    serverStorage.saveMaterialAnalysisJob(job);
    return res.status(httpStatus).json({
      success: false,
      failedStage: 'verifying',
      error: job.lastError,
      job: serializeMaterialJobForClient(job),
    });
  }
});

app.post('/api/materials/analyze-jobs/:jobId/cancel', verifyTeacherAuth, (req: Request, res: Response) => {
  const jobId = req.params.jobId;
  const live = activeMaterialJobControllers.get(jobId);
  if (live) {
    const ab = new Error('Tác vụ đã bị người dùng hủy.');
    ab.name = 'AbortError';
    live.controller.abort(ab);
    activeMaterialJobControllers.delete(jobId);
  }
  const job = serverStorage.cancelMaterialAnalysisJobAtomic(jobId);
  return res.json({
    success: true,
    ...(job ? { job: serializeMaterialJobForClient(job) } : {}),
  });
});

// 1B. Direct Analyze Source Material (Fast single-shot SSE with automatic selective OCR & chunking fallback)
app.post('/api/materials/analyze', verifyTeacherAuth, async (req: Request, res: Response) => {
  const {
    grade = 'Lớp 3',
    lessonTitle = 'Bài học Tin học',
    schoolYear = getSchoolYear(),
    sourceType = 'upload',
    manualText = '',
    files = [],
    forcePdfOcr = false,
    forceReanalyze = false,
  } = req.body || {};

  const wantsStream = String(req.headers.accept || '').includes('text/event-stream');
  const startedAt = Date.now();
  const abortController = new AbortController();
  let clientClosed = false;
  let currentStage: MaterialStageKey = 'reading';

  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
      abortController.abort();
    }
  });

  if (wantsStream) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
  }

  const sendStage = (stage: MaterialStageKey, message: string, detail?: string) => {
    currentStage = stage;
    if (wantsStream && !clientClosed && !res.writableEnded) {
      res.write(`event: stage\ndata: ${JSON.stringify({ stage, message, detail, elapsedMs: Date.now() - startedAt })}\n\n`);
    }
  };

  const sendError = (status: number, errorMessage: string, retryable = false, failedStage?: MaterialStageKey) => {
    if (clientClosed || res.writableEnded) return;
    const stage = failedStage || currentStage;
    if (wantsStream) {
      res.write(
        `event: error\ndata: ${JSON.stringify({ success: false, status, failedStage: stage, retryable, error: errorMessage })}\n\n`
      );
      res.end();
    } else {
      res.status(status).json({ success: false, failedStage: stage, retryable, error: errorMessage });
    }
  };

  const sendComplete = (payload: { material: any; analysis: any; cacheHit: boolean }) => {
    if (clientClosed || res.writableEnded) return;
    sendStage('completed', 'Hoàn thành phân tích tài liệu nguồn!', `Tổng thời gian: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
    if (wantsStream) {
      res.write(`event: complete\ndata: ${JSON.stringify({ success: true, ...payload })}\n\n`);
      res.end();
    } else {
      res.json({ success: true, ...payload });
    }
  };

  try {
    if (!aiClient) {
      return sendError(
        500,
        'Hệ thống chưa cấu hình khóa GEMINI_API_KEY. Vui lòng thiết lập biến môi trường để sử dụng tính năng đọc và phân tích tài liệu.',
        false,
        'reading'
      );
    }

    sendStage(
      'reading',
      'Đang đọc tài liệu nguồn...',
      sourceType === 'manual' ? 'Chuẩn bị văn bản bài học' : `Kiểm tra ${Array.isArray(files) ? files.length : 0} tệp`
    );

    const prep = await extractAndPlanSourceInputs({
      sourceType,
      manualText,
      files,
      forcePdfOcr: Boolean(forcePdfOcr),
      onStage: sendStage,
    });

    const contentHash = prep.contentHash;

    // Instant cache hit BEFORE heavy parsing!
    if (!forceReanalyze && contentHash) {
      const cached = serverStorage.findMaterialByContentHash(contentHash);
      if (cached && cached.analysis && serverStorage.hasCompleteFourFrames(cached)) {
        sendStage('detecting', 'Tìm thấy kết quả đã lưu trong bộ nhớ đệm', 'Tái sử dụng phân tích 4 khung');
        const adapted = adaptCachedMaterialForLesson({
          cached,
          grade,
          lessonTitle,
          startedAt,
          detectedFileGrade: prep.detectedFileGrade,
          detectedFileLesson: prep.detectedFileLesson,
        });
        sendStage('verifying', 'Đã kiểm tra dữ liệu lưu trữ hợp lệ', 'Tải tức thì');
        return sendComplete({ ...adapted, cacheHit: true });
      }
    }

    // Deduplicate concurrent identical requests
    if (!forceReanalyze && contentHash && inFlightMaterialAnalyses.has(contentHash)) {
      sendStage('analyzing', 'Đang đợi yêu cầu phân tích giống hệt hoàn tất...', 'Tránh gọi AI trùng lặp');
      const shared = await inFlightMaterialAnalyses.get(contentHash)!;
      if (shared?.material && shared?.analysis) {
        const adapted = adaptCachedMaterialForLesson({
          cached: shared.material,
          grade,
          lessonTitle,
          startedAt,
          detectedFileGrade: prep.detectedFileGrade,
          detectedFileLesson: prep.detectedFileLesson,
        });
        sendStage('verifying', 'Dùng chung kết quả hợp lệ', 'Không gọi trùng Gemini API');
        return sendComplete({ ...adapted, cacheHit: true });
      }
    }

    const parsedPlan =
      sourceType === 'manual' ? (prep as any) : await (prep as any).parseFiles();

    sendStage(
      'detecting',
      'Đang nhận diện khối lớp, số bài và tên bài học...',
      prep.detectedFileGrade || prep.detectedFileLesson
        ? `Gợi ý tệp: ${[prep.detectedFileGrade, prep.detectedFileLesson].filter(Boolean).join(' • ')}`
        : `${parsedPlan.totalPages} trang tài liệu`
    );

    const runAnalysisTask = async () => {
      if (parsedPlan.useFastSingleShot) {
        const visualBlocks: any[] = [];
        const textParts: string[] = [];
        for (const ch of parsedPlan.chunks) {
          for (const img of ch.images || []) {
            visualBlocks.push({ type: 'image', mime_type: img.mime_type, data: img.data });
          }
          if (ch.text) textParts.push(ch.text);
        }
        const mergedInputText = textParts.join('\n\n').slice(0, 14500);
        const promptText = `Bài đang chọn: "${lessonTitle}" - "${grade}".\nPhân tích tài liệu thực tế thành 4 khung JSON.${
          mergedInputText
            ? `\n\n${mergedInputText}`
            : '\n\n(Đọc toàn bộ chữ, sơ đồ, lưu đồ và khối lệnh từ hình ảnh đính kèm.)'
        }`;
        const input = visualBlocks.length > 0 ? [...visualBlocks, { type: 'text', text: promptText }] : promptText;

        sendStage(
          'analyzing',
          'Đang phân tích 4 khung nội dung...',
          visualBlocks.length > 0
            ? `Văn bản trực tiếp + ${visualBlocks.length} trang hình/sơ đồ chọn lọc`
            : 'Phân tích nhanh 1 yêu cầu duy nhất'
        );

        const aiResult = await callFastDocumentAnalysis(aiClient!, {
          input,
          systemInstruction: SINGLE_SHOT_DOC_SYSTEM_INSTRUCTION,
          isMultimodal: visualBlocks.length > 0,
          schema: SLIM_MATERIAL_ANALYSIS_SCHEMA,
          abortSignal: abortController.signal,
        });

        console.log(
          `[MaterialAnalysis] Single-shot completed with ${aiResult.modelUsed} (${parsedPlan.extractionMethod}) in ${Date.now() - startedAt}ms (ai=${aiResult.durationMs}ms)`
        );
        sendStage('verifying', 'Đang kiểm tra tính nhất quán 4 khung...', `Mô hình: ${aiResult.modelUsed}`);

        const parsed = parseAiJsonSafely(aiResult.text);
        if (!parsed || parsed.isReadable === false) {
          const err: any = new Error(
            parsed?.unreadableReason ||
              'Tài liệu không đọc được nội dung (mờ, trống hoặc không chứa bài học). Vui lòng tải lại tệp rõ nét hơn.'
          );
          err.httpStatus = 422;
          throw err;
        }

        return assembleFinalMaterialRecord({
          grade,
          lessonTitle,
          schoolYear,
          sourceType,
          manualText: sourceType === 'manual' ? manualText : undefined,
          processedFiles: parsedPlan.processedFiles,
          combinedText: parsedPlan.combinedText,
          contentHash,
          totalPages: parsedPlan.totalPages,
          isScannedPdf: parsedPlan.isScannedPdf,
          ocrPages: parsedPlan.ocrPages,
          extractionMethod: parsedPlan.extractionMethod,
          modelUsed: aiResult.modelUsed,
          startedAt,
          detectedFileGrade: prep.detectedFileGrade,
          detectedFileLesson: prep.detectedFileLesson,
          detectedFileBookSeries: prep.detectedFileBookSeries,
          parsed,
          extraWarnings: parsedPlan.warnings,
        });
      }

      // Multi-chunk path (concurrency = 2) for long/complex/diagram-heavy documents
      const chunks: MaterialAnalysisChunkInput[] = parsedPlan.chunks;
      sendStage(
        'analyzing',
        `Đang phân tích ${chunks.length} phần tài liệu (chia nhỏ tránh quá tải)...`,
        `OCR chọn lọc: ${parsedPlan.ocrPages.length} trang`
      );

      const CONCURRENCY = 2;
      let cursor = 0;
      let completedCount = 0;
      const worker = async () => {
        while (cursor < chunks.length) {
          if (abortController.signal.aborted) {
            const abortErr = new Error('Đã hủy phân tích tài liệu.');
            abortErr.name = 'AbortError';
            throw abortErr;
          }
          const idx = cursor++;
          const ch = chunks[idx];
          const res = await runSingleChunkExtraction(aiClient!, ch, grade, lessonTitle, abortController.signal);
          ch.status = 'completed';
          ch.result = res.parsed;
          ch.modelUsed = res.modelUsed;
          ch.durationMs = res.durationMs;
          completedCount++;
          sendStage(
            'analyzing',
            `Đang phân tích 4 khung (${completedCount}/${chunks.length} phần)...`,
            `Hoàn tất: ${ch.label} (${(res.durationMs / 1000).toFixed(1)}s)`
          );
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, () => worker()));

      sendStage('verifying', 'Đang tổng hợp và kiểm tra tính nhất quán 4 khung...', `Đã ghép ${chunks.length} phần`);
      const merged = mergeChunkExtractions(chunks);
      if (!merged.isReadable) {
        const err: any = new Error(
          merged.unreadableReason || 'Tài liệu không chứa đủ kiến thức Tin học đọc được.'
        );
        err.httpStatus = 422;
        throw err;
      }
      const models = Array.from(new Set(chunks.map((c) => c.modelUsed).filter(Boolean))).join(', ') || 'gemini-3.5-flash-lite';
      console.log(
        `[MaterialAnalysis] Chunked (${chunks.length} chunks) completed with ${models} (${parsedPlan.extractionMethod}) in ${Date.now() - startedAt}ms`
      );

      return assembleFinalMaterialRecord({
        grade,
        lessonTitle,
        schoolYear,
        sourceType,
        manualText: sourceType === 'manual' ? manualText : undefined,
        processedFiles: parsedPlan.processedFiles,
        combinedText: parsedPlan.combinedText,
        contentHash,
        totalPages: parsedPlan.totalPages,
        isScannedPdf: parsedPlan.isScannedPdf,
        ocrPages: parsedPlan.ocrPages,
        extractionMethod: parsedPlan.extractionMethod,
        modelUsed: models,
        startedAt,
        detectedFileGrade: prep.detectedFileGrade,
        detectedFileLesson: prep.detectedFileLesson,
        detectedFileBookSeries: prep.detectedFileBookSeries,
        parsed: {
          isReadable: true,
          detectedGrade: merged.detectedGrade,
          detectedBookSeries: merged.detectedBookSeries,
          detectedLessonNumber: merged.detectedLessonNumber,
          detectedLessonTitle: merged.detectedLessonTitle,
          detectionConfidence: merged.detectionConfidence,
          detectionUncertaintyReason: merged.detectionUncertaintyReason,
          isMatchLesson: true,
          structuredKnowledge: merged.knowledgeItems,
          structuredOutcomes: merged.outcomeItems,
          structuredThemes: merged.themeItems,
          rawSummary: merged.summaryText,
          uncertaintiesOrWarnings: merged.warnings,
        },
        extraWarnings: parsedPlan.warnings,
      });
    };

    const taskPromise = runAnalysisTask();
    if (contentHash && !forceReanalyze) {
      inFlightMaterialAnalyses.set(contentHash, taskPromise);
    }

    try {
      const outcome = await taskPromise;
      return sendComplete({
        material: outcome.material,
        analysis: outcome.analysis,
        cacheHit: false,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError' || clientClosed) return;
      if (err?.httpStatus === 422) {
        return sendError(422, err.message, false, 'verifying');
      }
      if (err instanceof SyntaxError) {
        return sendError(502, 'AI đã đọc tài liệu nhưng phản hồi JSON chưa đúng định dạng. Vui lòng bấm Thử lại.', true, 'analyzing');
      }
      const info = classifyGeminiHttpStatus(err);
      console.error(`Gemini material analysis failed (stage=${currentStage}, HTTP ${info.status}):`, err?.message || err);
      return sendError(info.status, info.message, info.retryable, currentStage);
    } finally {
      if (contentHash && inFlightMaterialAnalyses.get(contentHash) === taskPromise) {
        inFlightMaterialAnalyses.delete(contentHash);
      }
    }
  } catch (error: any) {
    if (clientClosed) return;
    const status = error?.httpStatus || 500;
    console.error('Error analyzing material:', error);
    return sendError(status, error.message || 'Lỗi hệ thống khi xử lý tài liệu.', status >= 500, currentStage);
  }
});

// 2. Get All Materials (Material Library - Teacher only)
app.get('/api/materials', verifyTeacherAuth, (req: Request, res: Response) => {
  const { grade, lessonTitle } = req.query;
  const list = serverStorage.getAllMaterials({
    grade: grade as string,
    lessonTitle: lessonTitle as string,
  });
  return res.json({ materials: list });
});

// 3. Get Single Material (Teacher only)
app.get('/api/materials/:id', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id } = req.params;
  const mat = serverStorage.getMaterial(id);
  if (!mat) {
    return res.status(404).json({ error: 'Không tìm thấy tài liệu này' });
  }
  return res.json({ material: mat });
});

// 4. Confirm Material (Teacher only — rejects mismatched or legacy ungrounded records, binds strictly to grade/lesson/material/version)
app.post('/api/materials/:id/confirm', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id } = req.params;
  const { grade, lessonTitle, lessonId, analysisVersion } = req.body || {};
  const mat = serverStorage.getMaterial(id);
  if (!mat) {
    return res.status(404).json({ error: 'Không tìm thấy tài liệu để xác nhận' });
  }
  const result = serverStorage.confirmMaterial(id, {
    grade,
    lessonTitle,
    lessonId,
    analysisVersion,
  });
  if (!result.ok || !result.material) {
    return res.status(400).json({ error: result.error || 'Không thể xác nhận tài liệu này.' });
  }
  return res.json({
    success: true,
    message: 'Giáo viên đã xác nhận nội dung',
    material: result.material,
  });
});

// 4b. Invalidate Material Confirmation (when teacher modifies files/text or switches source before re-analyzing)
app.post('/api/materials/:id/invalidate', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id } = req.params;
  serverStorage.invalidateMaterialConfirmation(id);
  return res.json({ success: true });
});

// 4c. Sync Material to Detected or Manually Adjusted Grade/Lesson (preserves 4 frames without re-upload/re-analysis; requires explicit teacher confirmation afterwards)
app.post('/api/materials/:id/sync-lesson', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id } = req.params;
  const { targetGrade, targetLessonTitle, targetBookSeries, targetLessonNumber } = req.body || {};

  const existing = serverStorage.getMaterial(id);
  if (!existing) {
    return res.status(404).json({
      success: false,
      error: 'Không tìm thấy tài liệu nguồn để đồng bộ.',
    });
  }

  const normalizedGrade = normalizeGradeLevel(targetGrade);
  if (!normalizedGrade) {
    return res.status(400).json({
      success: false,
      error: 'Khối lớp đồng bộ không hợp lệ (chỉ hỗ trợ Lớp 3, Lớp 4, Lớp 5).',
    });
  }

  const cleanTitle = String(targetLessonTitle || '').trim();
  if (!cleanTitle) {
    return res.status(400).json({
      success: false,
      error: 'Vui lòng chọn hoặc nhập tên bài học cần đồng bộ.',
    });
  }

  const consistencyAudit = auditFourFrameConsistency(existing.analysis);

  const result = serverStorage.syncMaterialLesson(id, {
    targetGrade: normalizedGrade,
    targetLessonTitle: cleanTitle,
    targetBookSeries: normalizeBookSeries(targetBookSeries) || (targetBookSeries ? String(targetBookSeries).trim() : undefined),
    targetLessonNumber: normalizeLessonNumberDisplay(targetLessonNumber) || (targetLessonNumber ? String(targetLessonNumber).trim() : undefined),
    consistencyAudit,
  });

  if (!result.ok || !result.material) {
    return res.status(400).json({
      success: false,
      error: result.error || 'Không thể đồng bộ tài liệu sang bài học đã chọn.',
    });
  }

  return res.json({
    success: true,
    message: 'Đã đồng bộ khối lớp và bài học theo tài liệu nguồn. Vui lòng rà soát 4 khung nội dung và bấm XÁC NHẬN NỘI DUNG ĐÚNG BÀI HỌC.',
    material: result.material,
    consistencyAudit,
  });
});

// 5. Delete Material (Teacher only)
app.delete('/api/materials/:id', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id } = req.params;
  const success = serverStorage.deleteMaterial(id);
  if (!success) {
    return res.status(404).json({ error: 'Không tìm thấy tài liệu để xóa' });
  }
  return res.json({ success: true, message: 'Đã xóa tài liệu khỏi thư viện' });
});

// 5b. Question Bank Summary (lightweight cached counts per bucket for UI hints)
app.get('/api/question-bank/summary', verifyTeacherAuth, (req: Request, res: Response) => {
  const materialId = String(req.query.materialId || '').trim();
  const analysisVersion = req.query.analysisVersion ? String(req.query.analysisVersion).trim() : undefined;
  const difficulty = req.query.difficulty ? String(req.query.difficulty).trim() : undefined;
  const includeExtParam = req.query.includeExtensionQuestions;
  const includeExtensionQuestions =
    includeExtParam === 'true' ? true : includeExtParam === 'false' ? false : undefined;

  if (!materialId) {
    return res.status(400).json({ success: false, error: 'Thiếu mã tài liệu (materialId).' });
  }
  const counts = serverStorage.getQuestionBankSummary(
    materialId,
    analysisVersion,
    includeExtensionQuestions,
    difficulty
  );
  return res.json({ success: true, materialId, analysisVersion, counts });
});

// ======================================================
// KHO HỌC LIỆU & NGÂN HÀNG CÂU HỎI (0 LƯỢT GỌI GEMINI)
// ======================================================

function buildFourFrameMaterialRecord(params: {
  id?: string;
  grade: string;
  lessonTitle: string;
  schoolYear?: string;
  bookSeries?: string;
  documentVersion?: string;
  tags?: string[];
  coreKnowledge: string[];
  learningOutcomes: string[];
  questionThemes: string[];
  rawSummary: string;
  sourceType?: 'existing' | 'upload' | 'manual';
  origin?: string;
  confirmNow?: boolean;
}) {
  const now = new Date().toISOString();
  const grade = normalizeLibraryGrade(params.grade);
  const lessonTitle = String(params.lessonTitle || '').trim();
  const id = params.id || `mat-lib-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const docVersion = String(params.documentVersion || 'v1').trim();
  const analysisVersion = `${docVersion}-${Date.now().toString(36)}`;
  const cleanK = params.coreKnowledge.map((s) => String(s || '').trim()).filter(Boolean);
  const cleanY = params.learningOutcomes.map((s) => String(s || '').trim()).filter(Boolean);
  const cleanC = params.questionThemes.map((s) => String(s || '').trim()).filter(Boolean);
  const structuredKnowledge = cleanK.map((content, idx) => ({
    id: `K${idx + 1}`,
    content,
    sourceSection: 'Kho học liệu (nhập thủ công)',
  }));
  const structuredOutcomes = cleanY.map((outcome, idx) => ({
    id: `Y${idx + 1}`,
    outcome,
    relatedKnowledgeIds: structuredKnowledge[idx] ? [structuredKnowledge[idx].id] : ['K1'],
    sourceSection: 'Kho học liệu (nhập thủ công)',
  }));
  const structuredThemes = cleanC.map((theme, idx) => ({
    id: `C${idx + 1}`,
    theme,
    relatedKnowledgeId: structuredKnowledge[idx]?.id || structuredKnowledge[0]?.id || 'K1',
    relatedOutcomeId: structuredOutcomes[idx]?.id || structuredOutcomes[0]?.id || 'Y1',
    testableConcept: theme,
    origin: 'teacher_manual' as const,
  }));
  const isConfirmed = Boolean(params.confirmNow);
  return {
    id,
    grade,
    lessonTitle,
    schoolYear: String(params.schoolYear || getSchoolYear()).trim(),
    bookSeries: String(params.bookSeries || 'Kết nối tri thức').trim(),
    documentVersion: docVersion,
    tags: Array.isArray(params.tags) ? params.tags.map(String).filter(Boolean).slice(0, 20) : [],
    sourceType: params.sourceType || 'manual',
    manualText: cleanK.join('\n'),
    files: [],
    analysis: {
      lessonTitle,
      grade,
      sourceDescription: params.origin || 'Kho học liệu giáo viên (0 lượt gọi AI)',
      isMatchLesson: true,
      matchWarning: '',
      coreKnowledge: cleanK,
      learningOutcomes: cleanY,
      questionThemes: cleanC,
      structuredKnowledge,
      structuredOutcomes,
      structuredThemes,
      originSummary: {
        hasManualEntries: true,
        aiChunkCount: 0,
        manualChunkCount: 1,
        manualChunkLabels: ['Kho học liệu giáo viên'],
      },
      consistencyAudit: { isConsistent: true, warnings: [] },
      uncertaintiesOrWarnings: [],
      rawSummary: String(params.rawSummary || '').trim(),
      analyzedAt: now,
      analysisVersion,
      isConfirmedByTeacher: isConfirmed,
      ...(isConfirmed
        ? {
            confirmationRecord: {
              confirmed: true,
              grade,
              lessonTitle,
              materialId: id,
              analysisVersion,
              confirmedAt: now,
            },
          }
        : {}),
      detectedGrade: grade,
      detectedLessonTitle: lessonTitle,
      detectedBookSeries: String(params.bookSeries || 'Kết nối tri thức').trim(),
      detectionConfidence: 'high' as const,
      modelUsed: params.origin || 'teacher_manual',
      extractionMethod: 'manual_text' as const,
      durationMs: 0,
      cacheHit: false,
    },
    createdAt: now,
    updatedAt: now,
  };
}

// 5c. Create 4-frame Material manually or from import (0 Gemini calls)
app.post('/api/materials', verifyTeacherAuth, (req: Request, res: Response) => {
  const {
    grade,
    lessonTitle,
    schoolYear,
    bookSeries,
    documentVersion,
    tags,
    coreKnowledge,
    learningOutcomes,
    questionThemes,
    rawSummary,
    confirmNow,
  } = req.body || {};
  const cleanTitle = String(lessonTitle || '').trim();
  const cleanK = Array.isArray(coreKnowledge) ? coreKnowledge.map(String).filter((s) => s.trim()) : [];
  const cleanY = Array.isArray(learningOutcomes) ? learningOutcomes.map(String).filter((s) => s.trim()) : [];
  const cleanC = Array.isArray(questionThemes) ? questionThemes.map(String).filter((s) => s.trim()) : [];
  const cleanSummary = String(rawSummary || '').trim();
  if (!cleanTitle || cleanK.length === 0 || cleanY.length === 0 || cleanC.length === 0 || !cleanSummary) {
    return res.status(400).json({
      success: false,
      error: 'Vui lòng nhập đầy đủ tên bài học và cả 4 khung nội dung (Kiến thức trọng tâm, Yêu cầu cần đạt, Nội dung câu hỏi, Tóm tắt).',
    });
  }
  const mat = buildFourFrameMaterialRecord({
    grade: String(grade || 'Lớp 3'),
    lessonTitle: cleanTitle,
    schoolYear,
    bookSeries,
    documentVersion,
    tags,
    coreKnowledge: cleanK,
    learningOutcomes: cleanY,
    questionThemes: cleanC,
    rawSummary: cleanSummary,
    sourceType: 'manual',
    origin: 'teacher_manual',
    confirmNow: Boolean(confirmNow),
  });
  const saved = serverStorage.saveMaterial(mat);
  return res.json({ success: true, material: saved, geminiCallsUsed: 0 });
});

// 5d. Edit Material metadata / 4-frame analysis directly (0 Gemini calls)
app.patch('/api/materials/:id', verifyTeacherAuth, (req: Request, res: Response) => {
  const { id } = req.params;
  const existing = serverStorage.getMaterial(id);
  if (!existing) {
    return res.status(404).json({ success: false, error: 'Không tìm thấy tài liệu để chỉnh sửa.' });
  }
  const {
    grade,
    lessonTitle,
    schoolYear,
    bookSeries,
    documentVersion,
    tags,
    coreKnowledge,
    learningOutcomes,
    questionThemes,
    rawSummary,
    isConfirmedByTeacher,
  } = req.body || {};

  const analysisPatch: any = { ...(existing.analysis || {}) };
  let contentEdited = false;

  if (Array.isArray(coreKnowledge)) {
    const cleanK = coreKnowledge.map((s) => String(s || '').trim()).filter(Boolean);
    if (cleanK.length > 0) {
      analysisPatch.coreKnowledge = cleanK;
      analysisPatch.structuredKnowledge = cleanK.map((content, idx) => ({
        id: `K${idx + 1}`,
        content,
        sourceSection: 'Chỉnh sửa thủ công (Kho học liệu)',
      }));
      contentEdited = true;
    }
  }
  if (Array.isArray(learningOutcomes)) {
    const cleanY = learningOutcomes.map((s) => String(s || '').trim()).filter(Boolean);
    if (cleanY.length > 0) {
      analysisPatch.learningOutcomes = cleanY;
      analysisPatch.structuredOutcomes = cleanY.map((outcome, idx) => ({
        id: `Y${idx + 1}`,
        outcome,
        relatedKnowledgeIds: [`K${idx + 1}`],
        sourceSection: 'Chỉnh sửa thủ công (Kho học liệu)',
      }));
      contentEdited = true;
    }
  }
  if (Array.isArray(questionThemes)) {
    const cleanC = questionThemes.map((s) => String(s || '').trim()).filter(Boolean);
    if (cleanC.length > 0) {
      analysisPatch.questionThemes = cleanC;
      analysisPatch.structuredThemes = cleanC.map((theme, idx) => ({
        id: `C${idx + 1}`,
        theme,
        relatedKnowledgeId: `K${idx + 1}`,
        relatedOutcomeId: `Y${idx + 1}`,
        testableConcept: theme,
        origin: 'teacher_manual',
      }));
      contentEdited = true;
    }
  }
  if (typeof rawSummary === 'string' && rawSummary.trim()) {
    analysisPatch.rawSummary = rawSummary.trim();
    contentEdited = true;
  }
  if (grade) analysisPatch.grade = normalizeLibraryGrade(grade);
  if (lessonTitle) analysisPatch.lessonTitle = String(lessonTitle).trim();
  if (bookSeries !== undefined) analysisPatch.detectedBookSeries = String(bookSeries || '').trim();
  if (contentEdited) {
    analysisPatch.originSummary = {
      ...(analysisPatch.originSummary || { aiChunkCount: 0, manualChunkCount: 0, manualChunkLabels: [] }),
      hasManualEntries: true,
    };
  }
  if (typeof isConfirmedByTeacher === 'boolean') {
    analysisPatch.isConfirmedByTeacher = isConfirmedByTeacher;
    if (isConfirmedByTeacher) {
      analysisPatch.confirmationRecord = {
        confirmed: true,
        grade: grade ? normalizeLibraryGrade(grade) : existing.grade,
        lessonTitle: lessonTitle ? String(lessonTitle).trim() : existing.lessonTitle,
        materialId: existing.id,
        analysisVersion: analysisPatch.analysisVersion || documentVersion || 'v1',
        confirmedAt: new Date().toISOString(),
      };
    } else {
      delete analysisPatch.confirmationRecord;
    }
  }

  const updated = serverStorage.updateMaterialContent(id, {
    ...(grade ? { grade: normalizeLibraryGrade(grade) } : {}),
    ...(lessonTitle ? { lessonTitle: String(lessonTitle).trim() } : {}),
    ...(schoolYear !== undefined ? { schoolYear: String(schoolYear || '').trim() } : {}),
    ...(bookSeries !== undefined ? { bookSeries: String(bookSeries || '').trim() } : {}),
    ...(documentVersion !== undefined ? { documentVersion: String(documentVersion || '').trim() } : {}),
    ...(Array.isArray(tags) ? { tags: tags.map(String).filter(Boolean).slice(0, 20) } : {}),
    analysis: analysisPatch,
  });
  if (!updated.ok) {
    return res.status(400).json({ success: false, error: updated.error });
  }
  return res.json({ success: true, material: updated.material, geminiCallsUsed: 0 });
});

// 5e. List & search Question Bank entries & flattened items (0 Gemini calls)
app.get('/api/question-bank', verifyTeacherAuth, (req: Request, res: Response) => {
  const grade = req.query.grade ? String(req.query.grade) : undefined;
  const lessonTitle = req.query.lessonTitle ? String(req.query.lessonTitle) : undefined;
  const sourceMaterialId = req.query.sourceMaterialId ? String(req.query.sourceMaterialId) : undefined;
  const analysisVersion = req.query.analysisVersion ? String(req.query.analysisVersion) : undefined;
  const bucket = req.query.bucket ? (String(req.query.bucket) as LibraryQuestionBucket) : undefined;
  const cognitiveLevel = req.query.cognitiveLevel ? String(req.query.cognitiveLevel) : undefined;
  const search = req.query.search ? String(req.query.search).trim().toLowerCase() : '';

  const entries = serverStorage.listQuestionBankEntries({
    grade,
    lessonTitle,
    sourceMaterialId,
    analysisVersion,
    bucket,
  });

  const bucketCounts: Record<LibraryQuestionBucket, number> = {
    questions: 0,
    matchingPairs: 0,
    sequenceItems: 0,
    crosswordItems: 0,
    memoryPairs: 0,
    worksheetExercises: 0,
  };
  const items: any[] = [];
  for (const entry of entries) {
    for (const rawItem of entry.items || []) {
      if (entry.bucket in bucketCounts) {
        bucketCounts[entry.bucket] += 1;
      }
      if (cognitiveLevel && cognitiveLevel !== 'all' && rawItem?.cognitiveLevel !== cognitiveLevel) {
        continue;
      }
      if (search) {
        const hay = JSON.stringify(rawItem || {}).toLowerCase();
        if (!hay.includes(search) && !String(entry.lessonTitle || '').toLowerCase().includes(search)) {
          continue;
        }
      }
      items.push({
        bankKey: entry.key,
        bucket: entry.bucket,
        grade: entry.grade,
        lessonTitle: entry.lessonTitle,
        sourceMaterialId: entry.sourceMaterialId,
        analysisVersion: entry.analysisVersion,
        difficulty: entry.difficulty,
        item: rawItem,
      });
    }
  }

  return res.json({
    success: true,
    entries,
    items,
    bucketCounts,
    totalItems: items.length,
    geminiCallsUsed: 0,
  });
});

// 5f. Add single or multiple Question Bank items (dedup-checked, unlimited, 0 Gemini calls)
app.post('/api/question-bank/items', verifyTeacherAuth, (req: Request, res: Response) => {
  const {
    grade,
    lessonTitle,
    sourceMaterialId,
    analysisVersion,
    difficulty,
    includeExtensionQuestions,
    bucket,
    item,
    items,
  } = req.body || {};

  const allowedBuckets: LibraryQuestionBucket[] = [
    'questions',
    'matchingPairs',
    'sequenceItems',
    'crosswordItems',
    'memoryPairs',
    'worksheetExercises',
  ];
  if (!bucket || !allowedBuckets.includes(bucket)) {
    return res.status(400).json({ success: false, error: 'Loại nhóm câu hỏi (bucket) không hợp lệ.' });
  }
  const cleanTitle = String(lessonTitle || '').trim();
  if (!cleanTitle) {
    return res.status(400).json({ success: false, error: 'Vui lòng chọn hoặc nhập tên bài học.' });
  }
  const payloadList = Array.isArray(items) ? items : item ? [item] : [];
  if (payloadList.length === 0) {
    return res.status(400).json({ success: false, error: 'Chưa có dữ liệu câu hỏi cần thêm.' });
  }

  const params = {
    grade: normalizeLibraryGrade(grade),
    lessonTitle: cleanTitle,
    sourceMaterialId: String(sourceMaterialId || 'library-manual').trim(),
    analysisVersion: String(analysisVersion || 'v1').trim(),
    difficulty: String(difficulty || 'Vừa').trim(),
    includeExtensionQuestions: Boolean(includeExtensionQuestions),
    bucket: bucket as LibraryQuestionBucket,
  };

  let added = 0;
  let skippedDuplicate = 0;
  const invalid: Array<{ index: number; errors: string[] }> = [];
  let lastEntry: any = null;

  payloadList.forEach((raw, idx) => {
    const v = validateLibraryItem(bucket as LibraryQuestionBucket, {
      ...raw,
      grade: raw?.grade || params.grade,
      lessonTitle: cleanTitle,
      sourceMaterialId: raw?.sourceMaterialId || params.sourceMaterialId,
      analysisVersion: raw?.analysisVersion || params.analysisVersion,
    });
    if (!v.ok || !v.normalized) {
      invalid.push({ index: idx, errors: v.errors });
      return;
    }
    const r = serverStorage.addQuestionBankItem(params, v.normalized, (it) =>
      getLibraryItemDedupKey(bucket as LibraryQuestionBucket, it)
    );
    lastEntry = r.entry;
    if (r.added) added++;
    else skippedDuplicate++;
  });

  if (added === 0 && invalid.length > 0 && skippedDuplicate === 0) {
    return res.status(400).json({
      success: false,
      error: invalid[0].errors.join(' '),
      invalid,
    });
  }

  return res.json({
    success: true,
    added,
    skippedDuplicate,
    invalid,
    entry: lastEntry,
    geminiCallsUsed: 0,
  });
});

// 5g. Edit Question Bank item (0 Gemini calls)
app.patch('/api/question-bank/items/:itemId', verifyTeacherAuth, (req: Request, res: Response) => {
  const { itemId } = req.params;
  const { bankKey, bucket, item } = req.body || {};
  if (!bankKey || !bucket || !item) {
    return res.status(400).json({ success: false, error: 'Thiếu bankKey, bucket hoặc dữ liệu câu hỏi.' });
  }
  const v = validateLibraryItem(bucket as LibraryQuestionBucket, { ...item, id: itemId });
  if (!v.ok || !v.normalized) {
    return res.status(400).json({ success: false, error: v.errors.join(' ') });
  }
  const result = serverStorage.updateQuestionBankItem(String(bankKey), String(itemId), v.normalized);
  if (!result.ok) {
    return res.status(404).json({ success: false, error: result.error });
  }
  return res.json({ success: true, entry: result.entry, geminiCallsUsed: 0 });
});

// 5h. Delete Question Bank item (0 Gemini calls)
app.delete('/api/question-bank/items/:itemId', verifyTeacherAuth, (req: Request, res: Response) => {
  const { itemId } = req.params;
  const bankKey = String(req.query.bankKey || req.body?.bankKey || '').trim();
  if (!bankKey) {
    return res.status(400).json({ success: false, error: 'Thiếu bankKey của mục câu hỏi.' });
  }
  const result = serverStorage.deleteQuestionBankItem(bankKey, String(itemId));
  if (!result.ok) {
    return res.status(404).json({ success: false, error: result.error });
  }
  return res.json({ success: true, remaining: result.remaining, geminiCallsUsed: 0 });
});

// 5i. Import validated Excel/JSON payload into library (0 Gemini calls)
app.post('/api/library/import', verifyTeacherAuth, (req: Request, res: Response) => {
  const { materials, items, confirmMaterials } = req.body || {};
  let materialsAdded = 0;
  let bankItemsAdded = 0;
  let bankItemsSkippedDuplicate = 0;
  const invalid: Array<{ source: string; errors: string[] }> = [];
  const savedMaterials: any[] = [];
  const touchedEntriesMap = new Map<string, any>();

  if (Array.isArray(materials)) {
    for (const m of materials) {
      const cleanTitle = String(m?.lessonTitle || '').trim();
      const k = Array.isArray(m?.coreKnowledge) ? m.coreKnowledge : [];
      const y = Array.isArray(m?.learningOutcomes) ? m.learningOutcomes : [];
      const c = Array.isArray(m?.questionThemes) ? m.questionThemes : [];
      const sum = String(m?.rawSummary || '').trim();
      if (!cleanTitle || k.length === 0 || y.length === 0 || c.length === 0 || !sum) {
        invalid.push({ source: cleanTitle || 'PhanTich4Khung', errors: ['Thiếu 1 trong 4 khung bắt buộc.'] });
        continue;
      }
      const record = buildFourFrameMaterialRecord({
        grade: String(m?.grade || 'Lớp 3'),
        lessonTitle: cleanTitle,
        schoolYear: m?.schoolYear,
        bookSeries: m?.bookSeries,
        documentVersion: m?.documentVersion,
        coreKnowledge: k,
        learningOutcomes: y,
        questionThemes: c,
        rawSummary: sum,
        sourceType: 'manual',
        origin: 'import_external',
        confirmNow: confirmMaterials !== false,
      });
      const saved = serverStorage.saveMaterial(record);
      if (saved) {
        savedMaterials.push(saved);
        materialsAdded++;
      }
    }
  }

  if (Array.isArray(items)) {
    for (const entry of items) {
      const bucket = entry?.bucket as LibraryQuestionBucket;
      const grade = normalizeLibraryGrade(entry?.grade);
      const lessonTitle = String(entry?.lessonTitle || '').trim();
      if (!bucket || !lessonTitle || !entry?.item) continue;
      const v = validateLibraryItem(bucket, { ...entry.item, lessonTitle });
      if (!v.ok || !v.normalized) {
        invalid.push({ source: entry.sourceLabel || bucket, errors: v.errors });
        continue;
      }
      // Link to matching saved material if present
      const matchedMat = serverStorage
        .getAllMaterials({ grade, lessonTitle })
        .find((mat: any) => mat.grade === grade && mat.lessonTitle === lessonTitle);
      const params = {
        grade,
        lessonTitle,
        sourceMaterialId: matchedMat?.id || entry.item?.sourceMaterialId || 'library-manual',
        analysisVersion: matchedMat?.analysis?.analysisVersion || entry.item?.analysisVersion || 'v1',
        difficulty: entry.item?.difficulty || 'Vừa',
        includeExtensionQuestions: false,
        bucket,
      };
      const addedRes = serverStorage.addQuestionBankItem(params, v.normalized, (it) =>
        getLibraryItemDedupKey(bucket, it)
      );
      if (addedRes.added) {
        bankItemsAdded++;
        touchedEntriesMap.set(addedRes.entry.key, addedRes.entry);
      } else {
        bankItemsSkippedDuplicate++;
      }
    }
  }

  return res.json({
    success: true,
    materialsAdded,
    bankItemsAdded,
    bankItemsSkippedDuplicate,
    invalid,
    savedMaterials,
    touchedEntries: Array.from(touchedEntriesMap.values()),
    geminiCallsUsed: 0,
  });
});

// 5j. Safe Library Backup (NEVER includes or mutates submissions/gameSessions)
app.get('/api/library/backup', verifyTeacherAuth, (_req: Request, res: Response) => {
  const backup = serverStorage.exportLibraryBackup();
  return res.json({ success: true, backup, geminiCallsUsed: 0 });
});

// 5k. Safe Library Restore (merge-only; NEVER overwrites/deletes student submissions)
app.post('/api/library/restore', verifyTeacherAuth, (req: Request, res: Response) => {
  const backup = req.body?.backup || req.body;
  if (!backup || (!Array.isArray(backup.materials) && !Array.isArray(backup.questionBank))) {
    return res.status(400).json({
      success: false,
      error: 'Tệp sao lưu không hợp lệ (cần chứa danh sách materials hoặc questionBank).',
    });
  }
  const summary = serverStorage.restoreLibraryBackup(backup, getLibraryItemDedupKey);
  return res.json({
    success: true,
    ...summary,
    message: 'Đã khôi phục kho học liệu an toàn. Dữ liệu bài nộp và điểm số học sinh được giữ nguyên.',
    geminiCallsUsed: 0,
  });
});

// 5k-2. Recovery Sources Scanner (0 Gemini calls; teacher-authed; never returns student submissions)
app.get('/api/library/recovery-sources', verifyTeacherAuth, (_req: Request, res: Response) => {
  return res.json({
    success: true,
    materials: serverStorage.getAllMaterials(),
    questionBank: serverStorage.getAllQuestionBankEntries(),
    worksheets: serverStorage.getAllWorksheets(),
    games: serverStorage.getAllGames(),
    worksheetJobs: serverStorage.getAllWorksheetJobs(),
    gameJobs: serverStorage.getAllGameJobs(),
    geminiCallsUsed: 0,
  });
});

// 5l. Build Worksheet directly from Question Bank (0 Gemini calls)
app.post('/api/worksheets/from-bank', verifyTeacherAuth, (req: Request, res: Response) => {
  const {
    schoolName,
    grade,
    lessonTitle,
    studentType,
    exerciseCount,
    allowedTypes,
    cognitiveFilter,
    selectionMode,
    selectedIds,
    sourceMaterialId,
    analysisVersion,
  } = req.body || {};

  const normGrade = normalizeLibraryGrade(grade);
  const cleanTitle = String(lessonTitle || '').trim();
  if (!cleanTitle) {
    return res.status(400).json({ success: false, error: 'Thiếu tên bài học.' });
  }
  const pool = serverStorage.getQuestionBankPool(
    {
      grade: normGrade,
      lessonTitle: cleanTitle,
      sourceMaterialId: sourceMaterialId || undefined,
      analysisVersion: analysisVersion || undefined,
      bucket: 'worksheetExercises',
    },
    (it) => getLibraryItemDedupKey('worksheetExercises', it)
  );
  // Also allow fallback pooling from questions bucket as multiple_choice ONLY (preserving exact approval & metadata)
  const mcqPool = serverStorage.getQuestionBankPool(
    {
      grade: normGrade,
      lessonTitle: cleanTitle,
      sourceMaterialId: sourceMaterialId || undefined,
      analysisVersion: analysisVersion || undefined,
      bucket: 'questions',
    },
    (it) => getLibraryItemDedupKey('questions', it)
  );
  const mergedPool: any[] = [...pool];
  const seenEx = new Set(pool.map((p) => getLibraryItemDedupKey('worksheetExercises', p)));
  for (const q of mcqPool) {
    if (!q?.question || !Array.isArray(q?.options) || q.options.length < 2) continue;
    const conv = {
      id: q.id || `mcq-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      type: 'multiple_choice' as const,
      title: 'Trắc nghiệm',
      instruction: 'Khoanh tròn vào chữ cái trước đáp án đúng nhất.',
      questionText: q.question,
      content: q.question,
      options: q.options,
      correctOption: ['A', 'B', 'C', 'D'][q.correctAnswerIndex] || 'A',
      teacherAnswerKey: ['A', 'B', 'C', 'D'][q.correctAnswerIndex] || 'A',
      explanation: q.explanation || '',
      cognitiveLevel: q.cognitiveLevel || 'Nhận biết',
      sourceCitation: q.sourceCitation,
      knowledgeId: q.knowledgeId,
      grade: q.grade,
      lessonTitle: q.lessonTitle,
      sourceMaterialId: q.sourceMaterialId,
      analysisVersion: q.analysisVersion,
      __entryGrade: q.__entryGrade,
      __entryLessonTitle: q.__entryLessonTitle,
      __entrySourceMaterialId: q.__entrySourceMaterialId,
      __entryAnalysisVersion: q.__entryAnalysisVersion,
      reviewStatus: q.reviewStatus,
      isApproved: q.isApproved,
      editedByTeacher: q.editedByTeacher,
      teacherEditedAt: q.teacherEditedAt,
      updatedAt: q.updatedAt,
      origin: q.origin,
      isValid: true,
      answerAreaLines: 1,
    };
    const k = getLibraryItemDedupKey('worksheetExercises', conv);
    if (!seenEx.has(k)) {
      seenEx.add(k);
      mergedPool.push(conv);
    }
  }

  const built = buildWorksheetFromLibraryItems({
    schoolName: schoolName || 'TRƯỜNG TIỂU HỌC LẠC LONG QUÂN',
    grade: normGrade,
    lessonTitle: cleanTitle,
    studentType: studentType || 'Phiếu củng cố',
    requestedCount: Math.max(1, Math.min(50, Number(exerciseCount || 8))),
    pool: mergedPool,
    allowedTypes: Array.isArray(allowedTypes) && allowedTypes.length > 0 ? allowedTypes : undefined,
    cognitiveFilter: Array.isArray(cognitiveFilter) && cognitiveFilter.length > 0 ? cognitiveFilter : undefined,
    selectionMode: selectionMode === 'manual' ? 'manual' : 'random',
    selectedIds: Array.isArray(selectedIds) ? selectedIds : undefined,
    sourceMaterialId: sourceMaterialId || undefined,
    analysisVersion: analysisVersion || undefined,
    onlyApproved: true,
  });

  if (!built.ok || !built.worksheet) {
    return res.status(400).json({
      success: false,
      error: built.error,
      availableCount: built.availableCount,
      missingCount: built.missingCount,
      unapprovedSkippedCount: built.unapprovedSkippedCount,
      metadataMismatchSkippedCount: built.metadataMismatchSkippedCount,
      geminiCallsUsed: 0,
    });
  }

  serverStorage.saveWorksheet(built.worksheet);
  return res.json({
    success: true,
    worksheet: built.worksheet,
    availableCount: built.availableCount,
    missingCount: built.missingCount,
    unapprovedSkippedCount: built.unapprovedSkippedCount,
    metadataMismatchSkippedCount: built.metadataMismatchSkippedCount,
    warning: built.warning,
    geminiCallsUsed: 0,
  });
});

// 5m. Build Game directly from its OWN bucket in Question Bank (0 Gemini calls, NEVER converts MCQs!)
app.post('/api/games/from-bank', verifyTeacherAuth, (req: Request, res: Response) => {
  const {
    grade,
    lessonTitle,
    gameType,
    difficulty,
    questionCount,
    selectionMode,
    selectedIds,
    sourceMaterialId,
    analysisVersion,
  } = req.body || {};

  const normGrade = normalizeLibraryGrade(grade);
  const cleanTitle = String(lessonTitle || '').trim();
  if (!cleanTitle) {
    return res.status(400).json({ success: false, error: 'Thiếu tên bài học.' });
  }
  const bucket = getGameDataBucket(gameType) as LibraryQuestionBucket;
  const pool = serverStorage.getQuestionBankPool(
    {
      grade: normGrade,
      lessonTitle: cleanTitle,
      sourceMaterialId: sourceMaterialId || undefined,
      analysisVersion: analysisVersion || undefined,
      bucket,
    },
    (it) => getLibraryItemDedupKey(bucket, it)
  );

  const built = buildGameFromLibraryItems({
    grade: normGrade,
    lessonTitle: cleanTitle,
    gameType,
    difficulty: difficulty || 'Vừa',
    requestedCount: Math.max(1, Math.min(40, Number(questionCount || 6))),
    pool,
    selectionMode: selectionMode === 'manual' ? 'manual' : 'random',
    selectedIds: Array.isArray(selectedIds) ? selectedIds : undefined,
    sourceMaterialId: sourceMaterialId || undefined,
    analysisVersion: analysisVersion || undefined,
    onlyApproved: true,
  });

  if (!built.ok || !built.game) {
    return res.status(400).json({
      success: false,
      error: built.error,
      bucket,
      availableCount: built.availableCount,
      missingCount: built.missingCount,
      unapprovedSkippedCount: built.unapprovedSkippedCount,
      metadataMismatchSkippedCount: built.metadataMismatchSkippedCount,
      geminiCallsUsed: 0,
    });
  }

  serverStorage.saveGame(built.game);
  return res.json({
    success: true,
    game: built.game,
    bucket,
    availableCount: built.availableCount,
    missingCount: built.missingCount,
    unapprovedSkippedCount: built.unapprovedSkippedCount,
    metadataMismatchSkippedCount: built.metadataMismatchSkippedCount,
    warning: built.warning,
    geminiCallsUsed: 0,
  });
});


// --- Shared helpers for fast structured worksheet generation & resumable batch jobs ---
function validateMaterialForWorksheet(params: {
  materialId: string;
  requestedAnalysisVersion?: string;
  grade: string;
  lessonTitle: string;
  materialSnapshot?: any;
}): { ok: true; mat: any; analysisVersion: string } | { ok: false; status: number; error: string } {
  const { materialId, requestedAnalysisVersion, grade, lessonTitle, materialSnapshot } = params;
  if (!materialId) {
    return {
      ok: false,
      status: 400,
      error: 'Thiếu mã tài liệu nguồn (materialId). Vui lòng chọn hoặc tải tài liệu bài học.',
    };
  }
  let mat = serverStorage.getMaterial(materialId);
  if (!mat && materialSnapshot && typeof materialSnapshot === 'object' && materialSnapshot.id === materialId) {
    mat = materialSnapshot;
  }
  if (!mat) {
    return {
      ok: false,
      status: 404,
      error: 'Không tìm thấy tài liệu nguồn tương ứng trên máy chủ.',
    };
  }
  if (
    serverStorage.isLegacyUngroundedMaterial(mat) ||
    !serverStorage.hasCompleteFourFrames(mat) ||
    mat.grade !== grade ||
    mat.lessonTitle !== lessonTitle ||
    mat.analysis?.isMatchLesson === false
  ) {
    return {
      ok: false,
      status: 400,
      error: `Tài liệu nguồn đã chọn (${mat.lessonTitle} - ${mat.grade}) không khớp hoặc chưa đạt chuẩn kiểm định 4 khung bài học (${lessonTitle} - ${grade}).`,
    };
  }
  if (
    requestedAnalysisVersion &&
    mat.analysis?.analysisVersion &&
    requestedAnalysisVersion !== mat.analysis.analysisVersion
  ) {
    return {
      ok: false,
      status: 409,
      error: 'Phiên bản phân tích tài liệu đã thay đổi. Vui lòng xác nhận lại nội dung mới nhất trước khi tạo phiếu.',
    };
  }
  const confRec = mat.analysis?.confirmationRecord;
  const isBindingValid =
    !confRec ||
    (confRec.confirmed === true &&
      confRec.grade === grade &&
      confRec.lessonTitle === lessonTitle &&
      confRec.materialId === mat.id &&
      confRec.analysisVersion === mat.analysis?.analysisVersion);
  if (!mat.analysis || mat.analysis.isConfirmedByTeacher !== true || !isBindingValid) {
    return {
      ok: false,
      status: 400,
      error: 'Tài liệu nguồn chưa được Giáo viên xác nhận hợp lệ cho bài học này. Thầy/Cô vui lòng bấm "XÁC NHẬN NỘI DUNG ĐÚNG BÀI HỌC" trước khi tạo phiếu.',
    };
  }
  return {
    ok: true,
    mat,
    analysisVersion: mat.analysis.analysisVersion || `ver-${Date.now()}`,
  };
}

function selectCompatibleCachedExercises(
  pool: any[],
  requestedCount: number,
  formatDistribution?: Record<string, number>
): any[] {
  if (!formatDistribution || typeof formatDistribution !== 'object') {
    return pool.slice(0, requestedCount);
  }
  const wanted: Record<string, number> = { ...formatDistribution };
  const picked: any[] = [];
  const used = new Set<string>();
  for (const ex of pool) {
    const t = String(ex?.type || '');
    const dKey = normalizeQuestionForDedup(ex?.questionText || ex?.content);
    if (!dKey || used.has(dKey)) continue;
    if ((wanted[t] || 0) > 0) {
      picked.push(ex);
      used.add(dKey);
      wanted[t] -= 1;
    }
  }
  return picked.slice(0, requestedCount);
}

function computeRemainingFormatDist(
  formatDistribution: Record<string, number> | undefined,
  existing: any[],
  batchCap: number
): Record<string, number> {
  const remaining: Record<string, number> = {};
  if (!formatDistribution || typeof formatDistribution !== 'object') return remaining;
  const raw: Record<string, number> = {};
  for (const [k, v] of Object.entries(formatDistribution)) {
    raw[k] = Math.max(0, Number(v) || 0);
  }
  for (const ex of existing) {
    const t = String(ex?.type || '');
    if (raw[t] > 0) raw[t] -= 1;
  }
  let assigned = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (v <= 0 || assigned >= batchCap) continue;
    const take = Math.min(v, batchCap - assigned);
    remaining[k] = take;
    assigned += take;
  }
  return remaining;
}

function renumberWorksheetExercises(params: {
  list: any[];
  requestedCount: number;
  lessonTitle: string;
  materialId: string;
  analysisVersion: string;
  useExt: boolean;
}) {
  const { list, requestedCount, lessonTitle, materialId, analysisVersion, useExt } = params;
  return list.slice(0, requestedCount).map((rawEx, idx) => {
    const ex = normalizeWorksheetExercise(rawEx, idx);
    const cleanTitle = asCleanString(ex.title).replace(/^(Bài|Câu)\s*\d+[\.:]?\s*/i, '').trim();
    const isExt = Boolean(useExt && ex.isExtension);
    return {
      ...ex,
      id: ex.id || `ex-${idx + 1}-${Date.now()}`,
      title:
        isExt && !cleanTitle.toLowerCase().includes('vận dụng mở rộng')
          ? `Câu ${idx + 1}: [Câu hỏi vận dụng mở rộng] ${cleanTitle || 'Vận dụng thực tế'}`
          : `Câu ${idx + 1}: ${cleanTitle || 'Bài tập củng cố'}`,
      lessonTitle,
      sourceMaterialId: materialId,
      analysisVersion,
      knowledgeId: ex.knowledgeId,
      outcomeId: ex.outcomeId,
      themeId: ex.themeId,
      isExtension: isExt,
    };
  });
}

function crossSeedMcqToGameBank(params: {
  exercises: any[];
  grade: string;
  lessonTitle: string;
  materialId: string;
  analysisVersion: string;
  useExt: boolean;
}) {
  const { exercises, grade, lessonTitle, materialId, analysisVersion, useExt } = params;
  const converted: any[] = [];
  for (const rawEx of exercises) {
    const ex = normalizeWorksheetExercise(rawEx);
    if (ex.type !== 'multiple_choice') continue;
    if (!Array.isArray(ex.options) || ex.options.length !== 4) continue;
    const cleanOpts = ex.options.map((o: any) => asCleanString(o).replace(/^[A-D][\.\)\:]\s*/i, '').trim());
    if (cleanOpts.some((o: string) => !o) || new Set(cleanOpts.map((o: string) => o.toLowerCase())).size < 4) continue;
    const letter = asCleanString(ex.correctOption).toUpperCase();
    const ansIdx = ['A', 'B', 'C', 'D'].indexOf(letter);
    if (ansIdx < 0 || ansIdx > 3) continue;
    if (!ex.questionText || !ex.sourceCitation || !ex.knowledgeId || !ex.outcomeId || !ex.themeId) continue;
    converted.push({
      id: `q-ws-${ex.id || converted.length}-${Date.now()}`,
      question: asCleanString(ex.questionText),
      options: cleanOpts,
      correctAnswerIndex: ansIdx,
      explanation: asCleanString(ex.teacherAnswerKey) || `Đáp án đúng là "${cleanOpts[ansIdx]}".`,
      hint: 'Đọc kỹ câu hỏi và nhớ lại nội dung bài học nhé!',
      icon: '💡',
      sourceCitation: ex.sourceCitation,
      cognitiveLevel: ex.cognitiveLevel || 'Nhận biết',
      lessonTitle,
      sourceMaterialId: materialId,
      analysisVersion,
      knowledgeId: ex.knowledgeId,
      outcomeId: ex.outcomeId,
      themeId: ex.themeId,
      isExtension: Boolean(useExt && ex.isExtension),
      reviewStatus: 'draft',
      origin: 'ai_cross_seed',
    });
  }
  if (converted.length > 0) {
    return serverStorage.upsertQuestionBankItems(
      {
        grade,
        lessonTitle,
        sourceMaterialId: materialId,
        analysisVersion,
        difficulty: 'Vừa',
        includeExtensionQuestions: useExt,
        bucket: 'questions',
      },
      converted,
      (q) => normalizeQuestionForDedup(q.question)
    );
  }
  return null;
}

async function runWorksheetBatchWithGemini(params: {
  mat: any;
  grade: string;
  lessonTitle: string;
  studentType: string;
  targetCount: number;
  batchDist: Record<string, number>;
  cognitiveDistribution?: Record<string, number>;
  existingValid: any[];
  useExt: boolean;
  includeBonusChallenge: boolean;
  timeoutMs: number;
  abortSignal?: AbortSignal;
}) {
  const tStart = Date.now();
  const ctx = extractMaterialFullContext(params.mat, { compact: true });
  const strictOpts = {
    validKnowledgeIds: ctx.validKnowledgeIds,
    validOutcomeIds: ctx.validOutcomeIds,
    validThemeIds: ctx.validThemeIds,
    includeExtensionQuestions: params.useExt,
    sourceReferenceText: `${ctx.sourceText}\n${ctx.knowledgeLines}\n${ctx.outcomeLines}\n${ctx.themeLines}`,
  };

  const distParts = Object.entries(params.batchDist)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => `${k}=${n}`);
  const distLine = distParts.length > 0 ? `Phân bổ lô này: ${distParts.join(', ')}.` : '';
  const cogLine = params.cognitiveDistribution
    ? `Mức độ ưu tiên: Nhận biết=${params.cognitiveDistribution.recognition || 0}, Thông hiểu=${params.cognitiveDistribution.understanding || 0}, Vận dụng=${params.cognitiveDistribution.application || 0}.`
    : '';
  const avoidBlock =
    params.existingValid.length > 0
      ? `\nKhông trùng với câu đã có: ${params.existingValid
          .slice(-20)
          .map((e) => String(e.questionText || '').slice(0, 55))
          .join(' | ')}`
      : '';

  const prompt = `Biên soạn ĐÚNG ${params.targetCount} bài tập Tin học ${params.grade} - Bài: ${params.lessonTitle} (${params.studentType}).
${distLine}
${cogLine}
Mở rộng: ${params.useExt ? 'Cho phép tối đa 20% vận dụng mở rộng (isExtension:true).' : 'Không mở rộng (isExtension:false), 100% bám tài liệu.'}${avoidBlock}
[K]:
${ctx.knowledgeLines}
[Y]:
${ctx.outcomeLines}
[C]:
${ctx.themeLines}
${ctx.sourceText ? `[NGUỒN]:\n${ctx.sourceText}\n` : ''}Quy tắc ngắn:
- questionText cụ thể, cấm ghi lời hướng dẫn chung. content là chuỗi văn bản thuần.
- matching: matchingPairs BẮT BUỘC có 3-4 cặp {left,right} không trùng.
- multiple_choice: options BẮT BUỘC có 4 chuỗi khác nhau, correctOption là A/B/C/D.
- fill_in_blank: content có chỗ trống (_____) và wordBank có 2-4 từ.
- ordering: orderingItems có >=3 bước theo đúng thứ tự.
- practice_task: practiceSteps (2-4 bước) và practiceTaskDetails cụ thể.
- teacherAnswerKey BẮT BUỘC >=4 ký tự cho mọi câu (trắc nghiệm ghi: "Đáp án đúng là A/B/C/D vì ...").
- Gán đúng knowledgeId (${ctx.validKnowledgeIds.join('/')}), outcomeId (${ctx.validOutcomeIds.join('/')}), themeId (${ctx.validThemeIds.join('/')}), sourceCitation cụ thể.${params.includeBonusChallenge ? ' Thêm bonusStarChallenge ngắn.' : ''}`;

  const prepMs = Date.now() - tStart;
  const tAi = Date.now();
  const aiRes = await callGeminiWithFailover(aiClient!, {
    contents: prompt,
    responseSchema: WORKSHEET_EXERCISES_JSON_SCHEMA,
    config: { responseMimeType: 'application/json' },
    timeoutMs: params.timeoutMs,
    abortSignal: params.abortSignal,
  });
  const aiMs = Date.now() - tAi;

  const tParse = Date.now();
  const parsed = parseAiJsonSafely(aiRes.text || '{}');
  const rawExercises: any[] = Array.isArray(parsed.exercises) ? parsed.exercises : [];
  const parseMs = Date.now() - tParse;

  const tVal = Date.now();
  const seenNorms = new Set(
    params.existingValid.map((e) => normalizeQuestionForDedup(e?.questionText || e?.content)).filter(Boolean)
  );
  const validation = validateWorksheetExercises(rawExercises, params.grade as any, params.lessonTitle, strictOpts);
  const accepted: any[] = [];
  for (const ex of validation.repairedExercises) {
    if (ex.isValid === false) continue;
    const norm = normalizeQuestionForDedup(ex.questionText || ex.content);
    if (!norm || seenNorms.has(norm)) continue;
    seenNorms.add(norm);
    accepted.push(ex);
  }
  const validateMs = Date.now() - tVal;

  return {
    accepted,
    bonusStarChallenge: asCleanString(parsed.bonusStarChallenge),
    returnedRaw: rawExercises.length,
    modelUsed: aiRes.modelUsed,
    timings: {
      prepMs,
      aiMs,
      parseMs,
      validateMs,
      totalMs: Date.now() - tStart,
    },
  };
}

function buildWorksheetObjectFromJob(job: WorksheetGenerationJob, cacheHitOverride?: boolean) {
  const finalExercises = renumberWorksheetExercises({
    list: job.validExercises,
    requestedCount: job.requestedCount,
    lessonTitle: job.lessonTitle,
    materialId: job.materialId,
    analysisVersion: job.analysisVersion,
    useExt: job.includeExtensionQuestions,
  });
  const mat = serverStorage.getMaterial(job.materialId);
  const ws: any = {
    id: job.worksheetId || `ws-mat-${Date.now()}`,
    schoolName: job.schoolName,
    grade: job.grade,
    lessonTitle: job.lessonTitle,
    studentType: job.studentType,
    bonusStarChallenge: job.bonusStarChallenge || `⭐ Thử thách vận dụng: ${job.lessonTitle}`,
    sourceMaterialId: job.materialId,
    sourceMaterialName: mat?.analysis?.sourceDescription || job.lessonTitle,
    analysisVersion: job.analysisVersion,
    exercises: finalExercises,
    requestedCount: job.requestedCount,
    actualCount: finalExercises.length,
    ...(finalExercises.length < job.requestedCount
      ? {
          generationWarning: `Tài liệu hiện chỉ đủ căn cứ tạo ${finalExercises.length}/${job.requestedCount} câu hỏi đạt chuẩn kiểm định (hệ thống từ chối chèn câu hỏi chung chung ngoài bài học).`,
        }
      : {}),
    formatDistribution: job.formatDistribution,
    cognitiveDistribution: job.cognitiveDistribution,
    cacheHit: Boolean(cacheHitOverride ?? job.cacheHit),
    generationSource: job.generationSource || 'gemini',
    modelUsed: job.modelUsed || '',
    stageTimings: job.stageTimings || [],
    durationMs: job.totalDurationMs,
    createdAt: new Date().toISOString(),
  };
  return ws;
}

// 6A. Create or initialize a durable, resumable Worksheet Generation Job (Cloud-Run-safe, 0 detached background threads)
app.post('/api/ai/worksheet-jobs', verifyTeacherAuth, async (req: Request, res: Response) => {
  const startedAt = Date.now();
  const {
    materialId,
    analysisVersion: requestedAnalysisVersion,
    grade = 'Lớp 3',
    lessonTitle = 'Bài học Tin học',
    studentType = 'Phiếu thực hành',
    exerciseCount = 10,
    formatDistribution,
    cognitiveDistribution,
    schoolName = 'Trường Tiểu học Lạc Long Quân',
    teacherName = 'Nguyễn Ân Nhân',
    includeExtensionQuestions = false,
    forceRegenerate = false,
    materialSnapshot,
  } = req.body;

  const requestedCount = Math.max(1, Math.min(50, Number(exerciseCount) || 10));
  const useExt = Boolean(includeExtensionQuestions);

  const check = validateMaterialForWorksheet({
    materialId,
    requestedAnalysisVersion,
    grade,
    lessonTitle,
    materialSnapshot,
  });
  if (!check.ok) {
    return res.status(check.status).json({ success: false, error: check.error });
  }
  if (!aiClient) {
    return res.status(503).json({
      success: false,
      error: 'Dịch vụ AI chưa được cấu hình. Vui lòng thiết lập khóa GEMINI_API_KEY trên máy chủ.',
    });
  }

  const wsBankParams = {
    grade,
    lessonTitle,
    sourceMaterialId: materialId,
    analysisVersion: check.analysisVersion,
    difficulty: 'Vừa',
    includeExtensionQuestions: useExt,
    bucket: 'worksheetExercises' as const,
  };
  const wsBankKey = serverStorage.buildQuestionBankKey(wsBankParams);
  const cachedEntry = !forceRegenerate ? serverStorage.getQuestionBankEntry(wsBankKey) : null;
  const cachedExercises: any[] = Array.isArray(cachedEntry?.items) ? cachedEntry!.items : [];
  const prePicked = !forceRegenerate
    ? selectCompatibleCachedExercises(cachedExercises, requestedCount, formatDistribution)
    : [];

  // Optimal adaptive batch size for fast, reliable JSON responses & zero 504 on Cloud Run / Vercel:
  // <=5 questions -> single call; >5 questions -> 5-question batches (~2.5-4s each, immediate partial save).
  // Automatically shrinks to 3 after any timeout/503/504!
  const missingCount = Math.max(0, requestedCount - prePicked.length);
  const batchSize = missingCount <= 5 ? Math.max(1, missingCount) : 5;
  const batchesTotal = missingCount > 0 ? Math.ceil(missingCount / batchSize) : 0;

  const now = new Date().toISOString();
  const jobId = `wsjob-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const job: WorksheetGenerationJob = {
    id: jobId,
    materialId,
    analysisVersion: check.analysisVersion,
    grade,
    lessonTitle,
    studentType,
    schoolName,
    teacherName,
    includeExtensionQuestions: useExt,
    forceRegenerate: Boolean(forceRegenerate),
    requestedCount,
    formatDistribution,
    cognitiveDistribution,
    status: missingCount === 0 ? 'completed' : 'pending',
    batchSize,
    batchesCompleted: 0,
    batchesTotal,
    topUpAttempts: 0,
    validExercises: prePicked,
    stageTimings: [],
    totalDurationMs: Date.now() - startedAt,
    cacheHit: missingCount === 0,
    generationSource:
      missingCount === 0
        ? 'bank_cache'
        : prePicked.length > 0
        ? 'gemini_incremental'
        : 'gemini_batched',
    createdAt: now,
    updatedAt: now,
  };

  if (missingCount === 0) {
    const ws = buildWorksheetObjectFromJob(job, true);
    job.worksheetId = ws.id;
    job.stageTimings = [
      {
        batchIndex: 0,
        requested: requestedCount,
        returnedRaw: prePicked.length,
        acceptedValid: prePicked.length,
        prepMs: job.totalDurationMs,
        aiMs: 0,
        parseMs: 0,
        validateMs: 0,
        saveMs: 0,
        totalMs: job.totalDurationMs,
        modelUsed: 'bank_cache',
        cacheHit: true,
      },
    ];
    serverStorage.saveWorksheet(ws);
    serverStorage.saveWorksheetJob(job);
    return res.json({ success: true, job, worksheet: ws, cacheHit: true });
  }

  serverStorage.saveWorksheetJob(job);
  return res.json({ success: true, job, cacheHit: false });
});

// 6B. Query persistent job progress (survives browser reloads)
app.get('/api/ai/worksheet-jobs/:jobId', verifyTeacherAuth, (req: Request, res: Response) => {
  const job = serverStorage.getWorksheetJob(String(req.params.jobId || ''));
  if (!job) {
    return res.status(404).json({ success: false, error: 'Không tìm thấy tác vụ tạo phiếu học tập.' });
  }
  const worksheet = job.status === 'completed' && job.worksheetId
    ? serverStorage.getWorksheet(job.worksheetId) || buildWorksheetObjectFromJob(job)
    : undefined;
  return res.json({ success: true, job, worksheet });
});

// 6C. Execute ONE batch step of a job (fast, durable, retryable per-batch, Vercel-stateless-resumable)
app.post('/api/ai/worksheet-jobs/:jobId/next-batch', verifyTeacherAuth, async (req: Request, res: Response) => {
  const jobId = String(req.params.jobId || '');
  const { resumeJob, materialSnapshot, forceSmallerBatch } = req.body || {};
  let job = serverStorage.getWorksheetJob(jobId);

  // Serverless cold-start rehydration: if server RAM/tmp lost the job, restore verified snapshot from client
  if (!job && resumeJob && typeof resumeJob === 'object' && resumeJob.id === jobId && resumeJob.materialId) {
    const safeValid = Array.isArray(resumeJob.validExercises) ? resumeJob.validExercises : [];
    const reqCount = Math.max(1, Math.min(50, Number(resumeJob.requestedCount) || 10));
    const safeBatch = Math.max(1, Math.min(5, Number(resumeJob.batchSize) || 5));
    const nowIso = new Date().toISOString();
    job = {
      id: jobId,
      materialId: String(resumeJob.materialId),
      analysisVersion: String(resumeJob.analysisVersion || ''),
      grade: String(resumeJob.grade || 'Lớp 3'),
      lessonTitle: String(resumeJob.lessonTitle || 'Bài học Tin học'),
      studentType: String(resumeJob.studentType || 'Phiếu thực hành'),
      schoolName: String(resumeJob.schoolName || 'Trường Tiểu học Lạc Long Quân'),
      teacherName: String(resumeJob.teacherName || 'Nguyễn Ân Nhân'),
      includeExtensionQuestions: Boolean(resumeJob.includeExtensionQuestions),
      forceRegenerate: Boolean(resumeJob.forceRegenerate),
      requestedCount: reqCount,
      formatDistribution: resumeJob.formatDistribution,
      cognitiveDistribution: resumeJob.cognitiveDistribution,
      status: 'pending',
      batchSize: safeBatch,
      batchesCompleted: Math.max(0, Number(resumeJob.batchesCompleted) || 0),
      batchesTotal: Math.max(1, Number(resumeJob.batchesTotal) || Math.ceil(Math.max(1, reqCount - safeValid.length) / safeBatch)),
      topUpAttempts: Math.max(0, Number(resumeJob.topUpAttempts) || 0),
      validExercises: safeValid,
      bonusStarChallenge: resumeJob.bonusStarChallenge,
      modelUsed: resumeJob.modelUsed,
      stageTimings: Array.isArray(resumeJob.stageTimings) ? resumeJob.stageTimings : [],
      totalDurationMs: Math.max(0, Number(resumeJob.totalDurationMs) || 0),
      generationSource: resumeJob.generationSource || 'gemini_batched',
      createdAt: resumeJob.createdAt || nowIso,
      updatedAt: nowIso,
    };
    serverStorage.saveWorksheetJob(job);
  }

  if (!job) {
    return res.status(404).json({ success: false, error: 'Không tìm thấy tác vụ tạo phiếu học tập.' });
  }
  if (job.status === 'cancelled') {
    return res.json({ success: true, job, cancelled: true });
  }
  if (job.status === 'completed') {
    const ws = job.worksheetId
      ? serverStorage.getWorksheet(job.worksheetId) || buildWorksheetObjectFromJob(job)
      : buildWorksheetObjectFromJob(job);
    return res.json({ success: true, job, worksheet: ws });
  }

  // Prevent accidental double-click running the same job step twice concurrently
  if (inFlightWorksheetJobs.has(jobId)) {
    const shared = await inFlightWorksheetJobs.get(jobId)!;
    return res.status(shared.httpStatus || 200).json({ ...shared.body, deduped: true });
  }

  const check = validateMaterialForWorksheet({
    materialId: job.materialId,
    requestedAnalysisVersion: job.analysisVersion,
    grade: job.grade,
    lessonTitle: job.lessonTitle,
    materialSnapshot,
  });
  if (!check.ok) {
    job.status = 'paused_error';
    job.lastError = check.error;
    job.lastErrorStatus = check.status;
    job.lastErrorRetryable = false;
    serverStorage.saveWorksheetJob(job);
    return res.status(check.status).json({ success: false, error: check.error, job });
  }
  if (!aiClient) {
    job.status = 'paused_error';
    job.lastError = 'Dịch vụ AI chưa được cấu hình. Vui lòng kiểm tra khóa GEMINI_API_KEY trên máy chủ.';
    job.lastErrorStatus = 503;
    job.lastErrorRetryable = false;
    serverStorage.saveWorksheetJob(job);
    return res.status(503).json({ success: false, error: job.lastError, retryable: false, job });
  }

  if (forceSmallerBatch) {
    const nextSize = shrinkBatchSizeAdaptive(job.batchSize, (job.consecutiveTransientErrors || 0) + 1);
    if (nextSize < job.batchSize) {
      job.batchSize = nextSize;
      const remaining = Math.max(0, job.requestedCount - job.validExercises.length);
      job.batchesTotal = job.batchesCompleted + Math.ceil(remaining / Math.max(1, nextSize));
    }
  }

  const jobAbortController = new AbortController();
  activeWorksheetJobControllers.set(jobId, jobAbortController);
  const onClientClose = () => {
    if (!res.writableEnded) {
      jobAbortController.abort(new Error('CLIENT_DISCONNECTED'));
    }
  };
  res.on('close', onClientClose);

  const stepPromise = (async () => {
    const stepStartedAt = Date.now();
    const missingTotal = Math.max(0, job.requestedCount - job.validExercises.length);
    if (missingTotal <= 0) {
      job.status = 'completed';
      const ws = buildWorksheetObjectFromJob(job);
      job.worksheetId = ws.id;
      serverStorage.saveWorksheet(ws);
      serverStorage.saveWorksheetJob(job);
      return { httpStatus: 200, body: { success: true, job, worksheet: ws } };
    }

    job.status = 'running';
    job.lastError = undefined;
    job.lastErrorStatus = undefined;
    job.retryAfterMs = undefined;
    job.nextRetryAt = undefined;
    job.pausedReason = undefined;
    serverStorage.saveWorksheetJob(job);

    const requestCountThisBatch = Math.min(job.batchSize, missingTotal);
    const batchDist = computeRemainingFormatDist(
      job.formatDistribution,
      job.validExercises,
      requestCountThisBatch
    );
    const batchIndex = (job.stageTimings?.length || 0) + 1;

    try {
      const batchRes = await runWorksheetBatchWithGemini({
        mat: check.mat,
        grade: job.grade,
        lessonTitle: job.lessonTitle,
        studentType: job.studentType,
        targetCount: requestCountThisBatch,
        batchDist,
        cognitiveDistribution: job.cognitiveDistribution,
        existingValid: job.validExercises,
        useExt: job.includeExtensionQuestions,
        includeBonusChallenge: !job.bonusStarChallenge,
        timeoutMs: requestCountThisBatch <= 2 ? 20000 : requestCountThisBatch <= 3 ? 24000 : 28000,
        abortSignal: jobAbortController.signal,
      });

      // Never overwrite a job that was cancelled while AI was running
      const latestAfterAi = serverStorage.getWorksheetJob(jobId);
      if (latestAfterAi?.status === 'cancelled') {
        return { httpStatus: 200, body: { success: true, job: latestAfterAi, cancelled: true } };
      }

      const tSave = Date.now();
      if (batchRes.bonusStarChallenge && !job.bonusStarChallenge) {
        job.bonusStarChallenge = batchRes.bonusStarChallenge;
      }
      if (batchRes.modelUsed) job.modelUsed = batchRes.modelUsed;
      job.consecutiveTransientErrors = 0;

      let savedBankEntry: any = null;
      let savedMcqBankEntry: any = null;

      // Defensive dedup + immediately persist valid exercises into job + shared Question Bank
      if (batchRes.accepted.length > 0) {
        const stampedAccepted = batchRes.accepted.map((ex: any) => ({
          ...ex,
          reviewStatus: ex?.reviewStatus === 'approved' ? 'approved' : 'draft',
          origin: ex?.origin || 'ai',
          sourceMaterialId: ex?.sourceMaterialId || job.materialId,
          analysisVersion: ex?.analysisVersion || job.analysisVersion,
          grade: ex?.grade || job.grade,
          lessonTitle: ex?.lessonTitle || job.lessonTitle,
        }));
        const existingNorms = new Set(
          job.validExercises.map((ex) => normalizeQuestionForDedup(ex?.questionText || ex?.content)).filter(Boolean)
        );
        const freshUnique = stampedAccepted.filter((ex) => {
          const norm = normalizeQuestionForDedup(ex?.questionText || ex?.content);
          if (!norm || existingNorms.has(norm)) return false;
          existingNorms.add(norm);
          return true;
        });
        if (freshUnique.length > 0) {
          job.validExercises = [...job.validExercises, ...freshUnique];
        }
        const wsBankParams = {
          grade: job.grade,
          lessonTitle: job.lessonTitle,
          sourceMaterialId: job.materialId,
          analysisVersion: job.analysisVersion,
          difficulty: 'Vừa',
          includeExtensionQuestions: job.includeExtensionQuestions,
          bucket: 'worksheetExercises' as const,
        };
        savedBankEntry = serverStorage.upsertQuestionBankItems(
          wsBankParams,
          stampedAccepted,
          (ex) => normalizeQuestionForDedup(ex.questionText || ex.content)
        );
        savedMcqBankEntry = crossSeedMcqToGameBank({
          exercises: stampedAccepted,
          grade: job.grade,
          lessonTitle: job.lessonTitle,
          materialId: job.materialId,
          analysisVersion: job.analysisVersion,
          useExt: job.includeExtensionQuestions,
        });
      }

      const saveMs = Date.now() - tSave;
      const stepTotalMs = Date.now() - stepStartedAt;
      job.stageTimings = [
        ...(job.stageTimings || []),
        {
          batchIndex,
          requested: requestCountThisBatch,
          returnedRaw: batchRes.returnedRaw,
          acceptedValid: batchRes.accepted.length,
          ...batchRes.timings,
          saveMs,
          totalMs: stepTotalMs,
          modelUsed: batchRes.modelUsed,
        },
      ];
      job.totalDurationMs += stepTotalMs;
      job.batchesCompleted += 1;

      const stillMissing = Math.max(0, job.requestedCount - job.validExercises.length);
      console.log(
        `[WorksheetJob ${job.id}] batch=${batchIndex} model=${batchRes.modelUsed} req=${requestCountThisBatch} raw=${batchRes.returnedRaw} valid+=${batchRes.accepted.length} totalValid=${job.validExercises.length}/${job.requestedCount} prep=${batchRes.timings.prepMs}ms ai=${batchRes.timings.aiMs}ms parse=${batchRes.timings.parseMs}ms val=${batchRes.timings.validateMs}ms save=${saveMs}ms`
      );

      if (stillMissing === 0) {
        job.status = 'completed';
        const ws = buildWorksheetObjectFromJob(job);
        job.worksheetId = ws.id;
        serverStorage.saveWorksheet(ws);
        serverStorage.saveWorksheetJob(job);
        return {
          httpStatus: 200,
          body: { success: true, job, worksheet: ws, savedBankEntry, savedMcqBankEntry },
        };
      }

      // If AI returned fewer valid questions than requested in this batch, allow up to 2 targeted top-ups
      if (job.batchesCompleted >= job.batchesTotal) {
        if (batchRes.accepted.length === 0 || job.topUpAttempts >= 2) {
          if (job.validExercises.length === 0) {
            job.status = 'paused_error';
            job.lastError =
              'AI chưa tạo được câu hỏi hợp lệ nào có đủ căn cứ tài liệu nguồn & mã truy vết K/Y/C. Thầy/Cô vui lòng kiểm tra lại tài liệu hoặc bấm thử lại.';
            job.lastErrorStatus = 422;
            job.lastErrorRetryable = true;
            serverStorage.saveWorksheetJob(job);
            return {
              httpStatus: 422,
              body: { success: false, error: job.lastError, job },
            };
          }
          // Finish honestly with warning (never inject fake/ungrounded filler!)
          job.status = 'completed';
          const ws = buildWorksheetObjectFromJob(job);
          job.worksheetId = ws.id;
          serverStorage.saveWorksheet(ws);
          serverStorage.saveWorksheetJob(job);
          return {
            httpStatus: 200,
            body: { success: true, job, worksheet: ws, savedBankEntry, savedMcqBankEntry },
          };
        }
        job.topUpAttempts += 1;
        // Preserve shrunk batchSize (never bounce back up to 5 after 503/504!)
        job.batchSize = Math.max(1, Math.min(stillMissing, job.batchSize));
        job.batchesTotal += 1;
      }

      job.status = 'pending';
      serverStorage.saveWorksheetJob(job);
      return {
        httpStatus: 200,
        body: { success: true, job, savedBankEntry, savedMcqBankEntry },
      };
    } catch (err: any) {
      const latestNow = serverStorage.getWorksheetJob(jobId);
      if (latestNow?.status === 'cancelled') {
        return { httpStatus: 200, body: { success: true, job: latestNow, cancelled: true } };
      }
      if (err?.name === 'AbortError' || jobAbortController.signal.aborted) {
        job.status = 'pending';
        serverStorage.saveWorksheetJob(job);
        return { httpStatus: 499, body: { success: false, cancelled: true, error: 'Đã tạm dừng yêu cầu.', job } };
      }
      const info = classifyGeminiHttpStatus(err);
      const stepTotalMs = Date.now() - stepStartedAt;
      job.totalDurationMs += stepTotalMs;

      const isServiceOverload =
        info.status === 503 || info.status === 429 || info.status === 504 || info.status === 502;
      if (isServiceOverload) {
        job.consecutiveTransientErrors = (job.consecutiveTransientErrors || 0) + 1;
        // Adaptively shrink batch size 5 -> 3 -> 2 -> 1 while preserving requestedCount!
        const nextSize = shrinkBatchSizeAdaptive(job.batchSize, job.consecutiveTransientErrors);
        if (nextSize < job.batchSize) {
          job.batchSize = nextSize;
          const remaining = Math.max(0, job.requestedCount - job.validExercises.length);
          job.batchesTotal = job.batchesCompleted + Math.ceil(remaining / Math.max(1, nextSize));
        }
      }

      const shouldPauseService = Boolean(info.servicePaused || info.status === 503 || info.status === 429);
      const hasKnownRetry =
        info.retryAfterMs != null && info.retryAfterMs > 0 && info.retrySource !== 'unknown';
      const retryAfterMs = hasKnownRetry ? info.retryAfterMs : undefined;
      job.status = shouldPauseService && info.retryable ? 'paused_service' : 'paused_error';
      job.lastError = info.message;
      job.lastErrorStatus = info.status;
      job.lastErrorRetryable = info.retryable;
      job.quotaKind = info.quotaKind;
      job.retrySource = info.retrySource;
      job.quotaMetric = info.quotaMetric;
      job.retryAfterMs = retryAfterMs;
      job.nextRetryAt = retryAfterMs ? new Date(Date.now() + retryAfterMs).toISOString() : undefined;
      job.pausedReason =
        info.quotaKind === 'daily_quota'
          ? 'daily_quota'
          : info.quotaKind === 'unknown_quota'
          ? 'unknown_quota'
          : info.allModelsOverloaded
          ? 'all_models_overloaded'
          : info.status === 429
          ? 'rate_limit_429'
          : info.status === 504
          ? 'timeout_504'
          : isServiceOverload
          ? 'transient_error'
          : undefined;

      job.stageTimings = [
        ...(job.stageTimings || []),
        {
          batchIndex,
          requested: requestCountThisBatch,
          returnedRaw: 0,
          acceptedValid: 0,
          prepMs: 0,
          aiMs: stepTotalMs,
          parseMs: 0,
          validateMs: 0,
          saveMs: 0,
          totalMs: stepTotalMs,
          modelUsed: job.modelUsed || '',
          error: info.message,
        },
      ];
      serverStorage.saveWorksheetJob(job);
      console.error(`[WorksheetJob ${job.id}] batch=${batchIndex} failed (HTTP ${info.status}, quotaKind=${info.quotaKind}, nextBatch=${job.batchSize}):`, info.message);
      return {
        httpStatus: info.status,
        body: {
          success: false,
          error: info.message,
          retryable: info.retryable,
          quotaKind: info.quotaKind,
          retrySource: info.retrySource,
          quotaMetric: info.quotaMetric,
          servicePaused: job.status === 'paused_service',
          allModelsOverloaded: Boolean(info.allModelsOverloaded),
          retryAfterMs: job.retryAfterMs,
          nextRetryAt: job.nextRetryAt,
          job,
        },
      };
    }
  })();

  inFlightWorksheetJobs.set(jobId, stepPromise);
  try {
    const out = await stepPromise;
    if (!res.writableEnded) {
      return res.status(out.httpStatus).json(out.body);
    }
  } finally {
    res.off('close', onClientClose);
    if (activeWorksheetJobControllers.get(jobId) === jobAbortController) {
      activeWorksheetJobControllers.delete(jobId);
    }
    if (inFlightWorksheetJobs.get(jobId) === stepPromise) {
      inFlightWorksheetJobs.delete(jobId);
    }
  }
});

// 6D. Cancel a job without deleting already-valid questions saved in Question Bank
app.post('/api/ai/worksheet-jobs/:jobId/cancel', verifyTeacherAuth, (req: Request, res: Response) => {
  const jobId = String(req.params.jobId || '');
  const activeCtrl = activeWorksheetJobControllers.get(jobId);
  if (activeCtrl) {
    activeCtrl.abort(new Error('USER_CANCELLED'));
    activeWorksheetJobControllers.delete(jobId);
  }
  const job = serverStorage.getWorksheetJob(jobId);
  if (!job) {
    return res.status(404).json({ success: false, error: 'Không tìm thấy tác vụ.' });
  }
  job.status = 'cancelled';
  job.retryAfterMs = undefined;
  job.nextRetryAt = undefined;
  serverStorage.saveWorksheetJob(job);
  return res.json({ success: true, job });
});

// 6. Generate Worksheet Strictly Grounded in Source Material (Backward-compatible single endpoint using fast model + schema + batch fallback)
app.post('/api/ai/worksheet-from-material', verifyTeacherAuth, async (req: Request, res: Response) => {
  const startedAt = Date.now();
  const {
    materialId,
    analysisVersion: requestedAnalysisVersion,
    grade = 'Lớp 3',
    lessonTitle = 'Bài học Tin học',
    studentType = 'Phiếu thực hành',
    exerciseCount = 10,
    formatDistribution,
    cognitiveDistribution,
    schoolName = 'Trường Tiểu học Lạc Long Quân',
    teacherName = 'Nguyễn Ân Nhân',
    includeExtensionQuestions = false,
    forceRegenerate = false,
  } = req.body;

  const requestedCount = Math.max(1, Math.min(50, Number(exerciseCount) || 10));
  const useExt = Boolean(includeExtensionQuestions);

  try {
    const check = validateMaterialForWorksheet({
      materialId,
      requestedAnalysisVersion,
      grade,
      lessonTitle,
    });
    if (!check.ok) {
      return res.status(check.status).json({ success: false, error: check.error });
    }
    if (!aiClient) {
      return res.status(503).json({
        success: false,
        error: 'Dịch vụ AI chưa được cấu hình. Vui lòng thiết lập khóa GEMINI_API_KEY trên máy chủ.',
      });
    }

    const { mat, analysisVersion } = check;
    const wsBankParams = {
      grade,
      lessonTitle,
      sourceMaterialId: materialId,
      analysisVersion,
      difficulty: 'Vừa',
      includeExtensionQuestions: useExt,
      bucket: 'worksheetExercises' as const,
    };
    const wsBankKey = serverStorage.buildQuestionBankKey(wsBankParams);
    const cachedWsEntry = !forceRegenerate ? serverStorage.getQuestionBankEntry(wsBankKey) : null;
    const cachedExercises: any[] = Array.isArray(cachedWsEntry?.items) ? cachedWsEntry!.items : [];

    // FAST PATH 1: Full Question Bank Hit (0 AI calls!)
    const prePicked = !forceRegenerate
      ? selectCompatibleCachedExercises(cachedExercises, requestedCount, formatDistribution)
      : [];
    if (!forceRegenerate && prePicked.length >= requestedCount) {
      const finalExercises = renumberWorksheetExercises({
        list: prePicked,
        requestedCount,
        lessonTitle,
        materialId,
        analysisVersion,
        useExt,
      });
      const cachedWorksheet: any = {
        id: `ws-mat-${Date.now()}`,
        schoolName,
        grade,
        lessonTitle,
        studentType,
        bonusStarChallenge: `⭐ Thử thách vận dụng: ${lessonTitle}`,
        sourceMaterialId: materialId,
        sourceMaterialName: mat.analysis?.sourceDescription || mat.lessonTitle,
        analysisVersion,
        exercises: finalExercises,
        requestedCount,
        actualCount: finalExercises.length,
        formatDistribution,
        cognitiveDistribution,
        cacheHit: true,
        generationSource: 'bank_cache',
        durationMs: Date.now() - startedAt,
        createdAt: new Date().toISOString(),
      };
      serverStorage.saveWorksheet(cachedWorksheet);
      return res.json({
        success: true,
        worksheet: cachedWorksheet,
        source: 'bank_cache',
        cacheHit: true,
      });
    }

    // In-flight deduplication key for simultaneous double-click requests
    const distSig = formatDistribution ? JSON.stringify(formatDistribution) : 'any';
    const inFlightKey = `ws|${wsBankKey}|n=${requestedCount}|dist=${distSig}|force=${forceRegenerate ? 1 : 0}`;
    if (inFlightGenerations.has(inFlightKey)) {
      const shared = await inFlightGenerations.get(inFlightKey)!;
      return res.json({ ...shared, deduped: true });
    }

    const generationTask = (async () => {
      let validExercises: any[] = !forceRegenerate ? [...prePicked] : [];
      let bonusStarChallenge = '';
      let modelUsed = '';
      const stageTimings: any[] = [];

      const maxBatches = Math.max(1, Math.ceil((requestedCount - validExercises.length) / 5));
      for (let b = 0; b < maxBatches && validExercises.length < requestedCount; b++) {
        const missing = requestedCount - validExercises.length;
        const targetThis = Math.min(missing, 5);
        const batchDist = computeRemainingFormatDist(formatDistribution, validExercises, targetThis);
        const batchRes = await runWorksheetBatchWithGemini({
          mat,
          grade,
          lessonTitle,
          studentType,
          targetCount: targetThis,
          batchDist,
          cognitiveDistribution,
          existingValid: validExercises,
          useExt,
          includeBonusChallenge: b === 0,
          timeoutMs: 18000,
        });
        modelUsed = batchRes.modelUsed || modelUsed;
        if (batchRes.bonusStarChallenge && !bonusStarChallenge) {
          bonusStarChallenge = batchRes.bonusStarChallenge;
        }
        validExercises.push(...batchRes.accepted);
        stageTimings.push({ batchIndex: b + 1, requested: targetThis, returnedRaw: batchRes.returnedRaw, acceptedValid: batchRes.accepted.length, ...batchRes.timings, modelUsed: batchRes.modelUsed });
      }

      // Single targeted incremental retry ONLY for missing valid count (compact 3-5 item chunk)
      const invalidCount = Math.max(0, requestedCount - validExercises.length);
      if (invalidCount > 0 && validExercises.length < requestedCount) {
        try {
          const topUpTarget = Math.min(invalidCount, 5);
          const topUpDist = computeRemainingFormatDist(formatDistribution, validExercises, topUpTarget);
          const retryRes = await runWorksheetBatchWithGemini({
            mat,
            grade,
            lessonTitle,
            studentType,
            targetCount: topUpTarget,
            batchDist: topUpDist,
            cognitiveDistribution,
            existingValid: validExercises,
            useExt,
            includeBonusChallenge: false,
            timeoutMs: 15000,
          });
          modelUsed = retryRes.modelUsed || modelUsed;
          validExercises.push(...retryRes.accepted);
          stageTimings.push({ batchIndex: stageTimings.length + 1, requested: topUpTarget, returnedRaw: retryRes.returnedRaw, acceptedValid: retryRes.accepted.length, ...retryRes.timings, modelUsed: retryRes.modelUsed });
        } catch (retryErr) {
          console.warn('Targeted retry for missing worksheet exercises failed:', retryErr);
        }
      }

      if (validExercises.length === 0) {
        return {
          ok: false as const,
          status: 422,
          error: 'AI chưa tạo được câu hỏi hợp lệ nào có đủ căn cứ tài liệu nguồn & mã truy vết K/Y/C. Thầy/Cô vui lòng kiểm tra lại nội dung tài liệu hoặc bấm tạo lại.',
        };
      }

      const finalExercises = renumberWorksheetExercises({
        list: validExercises,
        requestedCount,
        lessonTitle,
        materialId,
        analysisVersion,
        useExt,
      });
      serverStorage.upsertQuestionBankItems(
        wsBankParams,
        finalExercises,
        (ex) => normalizeQuestionForDedup(ex.questionText || ex.content)
      );
      crossSeedMcqToGameBank({
        exercises: finalExercises,
        grade,
        lessonTitle,
        materialId,
        analysisVersion,
        useExt,
      });

      const usedIncremental = prePicked.length > 0 && !forceRegenerate;
      const resultWorksheet: any = {
        id: `ws-mat-${Date.now()}`,
        schoolName,
        grade,
        lessonTitle,
        studentType,
        bonusStarChallenge: bonusStarChallenge || `⭐ Thử thách vận dụng: ${lessonTitle}`,
        sourceMaterialId: materialId,
        sourceMaterialName: mat.analysis?.sourceDescription || mat.lessonTitle,
        analysisVersion,
        exercises: finalExercises,
        requestedCount,
        actualCount: finalExercises.length,
        ...(finalExercises.length < requestedCount
          ? {
              generationWarning: `Tài liệu hiện chỉ đủ căn cứ tạo ${finalExercises.length}/${requestedCount} câu hỏi đạt chuẩn kiểm định (hệ thống từ chối chèn câu hỏi chung chung ngoài bài học).`,
            }
          : {}),
        formatDistribution,
        cognitiveDistribution,
        cacheHit: false,
        generationSource: usedIncremental ? 'gemini_incremental' : 'gemini',
        modelUsed,
        stageTimings,
        durationMs: Date.now() - startedAt,
        createdAt: new Date().toISOString(),
      };

      serverStorage.saveWorksheet(resultWorksheet);
      return {
        ok: true as const,
        success: true,
        worksheet: resultWorksheet,
        source: usedIncremental ? 'gemini_incremental' : 'gemini',
        cacheHit: false,
        stageTimings,
      };
    })();

    inFlightGenerations.set(inFlightKey, generationTask);
    try {
      const outcome: any = await generationTask;
      if (!outcome.ok) {
        return res.status(outcome.status || 422).json({ success: false, error: outcome.error });
      }
      return res.json({
        success: true,
        worksheet: outcome.worksheet,
        source: outcome.source,
        cacheHit: outcome.cacheHit,
        stageTimings: outcome.stageTimings,
      });
    } finally {
      if (inFlightGenerations.get(inFlightKey) === generationTask) {
        inFlightGenerations.delete(inFlightKey);
      }
    }
  } catch (err: any) {
    console.error('Error generating worksheet from material with Gemini:', err);
    const info = classifyGeminiHttpStatus(err);
    return res.status(info.status).json({
      success: false,
      error: `Lỗi khi gọi dịch vụ AI tạo phiếu học tập: ${info.message}`,
    });
  }
});

// Endpoint to regenerate a single exercise with AI grounded in source material (Teacher only)
app.post('/api/ai/worksheet/regenerate-single', verifyTeacherAuth, async (req: Request, res: Response) => {
  const {
    materialId,
    grade = 'Lớp 3',
    lessonTitle = 'Bài học Tin học',
    type = 'multiple_choice',
    cognitiveLevel = 'Thông hiểu',
    exerciseIndex = 1,
    analysis,
    rejectedReason = '',
    includeExtensionQuestions = false,
  } = req.body;

  if (!aiClient) {
    return res.status(503).json({
      success: false,
      error: 'Dịch vụ AI chưa được cấu hình. Vui lòng thiết lập khóa GEMINI_API_KEY trên máy chủ.',
    });
  }

  let activeMat: any = materialId ? serverStorage.getMaterial(materialId) : null;
  if (materialId) {
    if (!activeMat) {
      return res.status(404).json({ success: false, error: 'Không tìm thấy tài liệu nguồn trên máy chủ.' });
    }
    if (
      serverStorage.isLegacyUngroundedMaterial(activeMat) ||
      activeMat.grade !== grade ||
      activeMat.lessonTitle !== lessonTitle ||
      activeMat.analysis?.isMatchLesson === false
    ) {
      return res.status(400).json({ success: false, error: 'Tài liệu nguồn không khớp hoặc chưa đạt chuẩn với khối/bài học hiện tại.' });
    }
    if (!activeMat.analysis || activeMat.analysis.isConfirmedByTeacher !== true) {
      return res.status(400).json({ success: false, error: 'Tài liệu nguồn chưa được Giáo viên xác nhận.' });
    }
  } else if (!analysis || analysis.isConfirmedByTeacher !== true || analysis.isMatchLesson === false) {
    return res.status(400).json({
      success: false,
      error: 'Cần xác nhận nội dung bài học ở Bước 1 trước khi tạo lại câu hỏi bằng AI.',
    });
  }

  const ctx = activeMat
    ? extractMaterialFullContext(activeMat, { compact: true })
    : extractMaterialFullContext({ analysis }, { compact: true });
  const strictOpts = {
    validKnowledgeIds: ctx.validKnowledgeIds,
    validOutcomeIds: ctx.validOutcomeIds,
    validThemeIds: ctx.validThemeIds,
    includeExtensionQuestions: Boolean(includeExtensionQuestions),
    sourceReferenceText: `${ctx.sourceText}\n${ctx.knowledgeLines}\n${ctx.outcomeLines}\n${ctx.themeLines}`,
  };

  try {
    const prompt = `Bạn là Chuyên gia Sư phạm môn Tin học Tiểu học Việt Nam (Chương trình GDPT 2018).
Hãy tạo lại ĐÚNG 01 câu hỏi đơn lẻ bám sát CHẶT CHẼ tài liệu nguồn:
- Khối lớp: ${grade}
- Tên bài dạy: ${lessonTitle}
- Dạng câu hỏi bắt buộc: "${type}"
- Mức độ nhận thức: "${cognitiveLevel}"
- Số thứ tự câu: Câu ${exerciseIndex}
- Chế độ mở rộng: ${includeExtensionQuestions ? 'Cho phép vận dụng mở rộng cùng chủ đề (isExtension: true)' : 'CHỈ dùng kiến thức có trong tài liệu nguồn bên dưới (isExtension: false)'}

[KIẾN THỨC TRỌNG TÂM]:
${ctx.knowledgeLines}
[YÊU CẦU CẦN ĐẠT]:
${ctx.outcomeLines}
[CHỦ ĐỀ CÂU HỎI]:
${ctx.themeLines}
${ctx.sourceText ? `[NỘI DUNG GỐC]:\n${ctx.sourceText.slice(0, 10000)}` : ''}
${rejectedReason ? `\nLý do câu hỏi trước cần tạo lại: "${rejectedReason}". Hãy khắc phục hoàn toàn điểm này!` : ''}

QUY ĐỊNH BẮT BUỘC:
- "instruction": Lời hướng dẫn làm bài ngắn gọn (chuỗi string).
- "questionText": NỘI DUNG CÂU HỎI KIẾN THỨC CỤ THỂ, RÕ RÀNG (chuỗi string, TUYỆT ĐỐI KHÔNG DÙNG LỜI HƯỚNG DẪN LÀM questionText).
- "content": BẮT BUỘC là chuỗi string văn bản thuần, TUYỆT ĐỐI KHÔNG trả object hoặc array.
- "knowledgeId": Mã K hợp lệ (${ctx.validKnowledgeIds.join('/')}).
- "outcomeId": Mã Y hợp lệ (${ctx.validOutcomeIds.join('/')}).
- "themeId": Mã C hợp lệ (${ctx.validThemeIds.join('/')}).
- "sourceCitation": Trích dẫn rõ ràng mục/đoạn từ tài liệu nguồn.
- Dạng "multiple_choice": có 4 phương án khác nhau ["A. ...", "B. ...", "C. ...", "D. ..."], correctOption ('A'|'B'|'C'|'D') và teacherAnswerKey khớp với correctOption.
- Dạng "true_false": có nhận định rõ ràng, isTrueStatement (boolean), và teacherAnswerKey.
- Dạng "matching": có mảng matchingPairs (3-4 cặp [["vế trái", "vế phải"], ...]), columnALabel, columnBLabel.
- Dạng "ordering": có mảng orderingItems (3-4 bước dạng string[]), teacherAnswerKey.
- Dạng "fill_in_blank": có chỗ trống (....), wordBank (string[]), teacherAnswerKey.
- Dạng "short_answer": có câu hỏi tự luận cụ thể và tiêu chí chấm.
- Dạng "practice_task": có practiceSteps (string[]) và practiceTaskDetails { taskName, steps, expectedProduct, rubric }.

Trả về đúng 1 object JSON:
{
  "id": "ex-${type}-${Date.now()}",
  "type": "${type}",
  "title": "Câu ${exerciseIndex}: Bài tập củng cố",
  "instruction": "...",
  "questionText": "...",
  "content": "...",
  "options": ["A. ...", "B. ...", "C. ...", "D. ..."],
  "correctOption": "A",
  "teacherAnswerKey": "...",
  "cognitiveLevel": "${cognitiveLevel}",
  "sourceCitation": "...",
  "knowledgeId": "${ctx.validKnowledgeIds[0] || 'K1'}",
  "outcomeId": "${ctx.validOutcomeIds[0] || 'Y1'}",
  "themeId": "${ctx.validThemeIds[0] || 'C1'}",
  "isExtension": false,
  "learningOutcomeLink": "Bám sát chuẩn cần đạt môn Tin học ${grade}"
}`;

    const { text } = await callGeminiWithFailover(aiClient, {
      contents: prompt,
      config: { responseMimeType: 'application/json' },
      timeoutMs: 20000,
    });
    const parsed = parseAiJsonSafely(text || '{}');
    if (parsed && (parsed.questionText || parsed.content)) {
      const val = validateWorksheetExercises([parsed], grade as any, lessonTitle, strictOpts);
      const repaired = val.repairedExercises[0];
      if (!repaired || repaired.isValid === false) {
        return res.status(422).json({
          success: false,
          error: `Câu hỏi AI trả về chưa đạt chuẩn (${(repaired?.validationErrors || []).join('; ')}). Vui lòng bấm tạo lại.`,
        });
      }
      const isExt = Boolean(includeExtensionQuestions && repaired.isExtension);
      const cleanT = (repaired.title || '').replace(/^(Bài|Câu)\s*\d+[\.:]?\s*/i, '').trim();
      repaired.title = isExt && !cleanT.toLowerCase().includes('vận dụng mở rộng')
        ? `Câu ${exerciseIndex}: [Câu hỏi vận dụng mở rộng] ${cleanT || 'Vận dụng thực tế'}`
        : `Câu ${exerciseIndex}: ${cleanT || 'Bài tập củng cố'}`;
      repaired.lessonTitle = lessonTitle;
      repaired.isExtension = isExt;
      if (materialId) repaired.sourceMaterialId = materialId;
      if (activeMat?.analysis?.analysisVersion) repaired.analysisVersion = activeMat.analysis.analysisVersion;
      repaired.isApproved = true;
      return res.json({ success: true, exercise: repaired });
    }
    return res.status(502).json({
      success: false,
      error: 'Phản hồi tạo lại câu hỏi từ AI không hợp lệ. Vui lòng thử lại.',
    });
  } catch (err: any) {
    console.warn('Error regenerating single exercise with Gemini:', err);
    const info = classifyGeminiHttpStatus(err);
    return res.status(info.status).json({
      success: false,
      error: `Không thể tạo lại câu hỏi bằng AI: ${info.message}`,
    });
  }
});

// --- Shared helpers for fast structured game generation & resumable batch jobs (all 5 buckets / 10 game types) ---
function buildGameObjectFromJob(job: GameGenerationJob, cacheHitOverride?: boolean) {
  const gameTypeMeta = getGameTypeMeta(job.gameType);
  const sliced = (job.validItems || []).slice(0, job.requestedCount);
  const idPrefix =
    job.targetBucket === 'memoryPairs'
      ? 'game-mem'
      : job.targetBucket === 'matchingPairs'
      ? 'game-match'
      : job.targetBucket === 'sequenceItems'
      ? 'game-seq'
      : job.targetBucket === 'crosswordItems'
      ? 'game-cw'
      : 'game-mat';
  const warning =
    job.generationWarning ||
    (sliced.length < job.requestedCount
      ? `Tài liệu nguồn chỉ đủ căn cứ tạo ${sliced.length}/${job.requestedCount} ${gameTypeMeta.unitLabel} đạt chuẩn — hệ thống không chèn nội dung chung ngoài bài học.`
      : undefined);

  const gameObj: any = {
    id: job.gameId || `${idPrefix}-${Date.now()}`,
    sourceMaterialId: job.materialId,
    analysisVersion: job.analysisVersion,
    title: `${gameTypeMeta.shortName}: ${job.lessonTitle}`,
    grade: job.grade,
    lessonTitle: job.lessonTitle,
    gameType: job.gameType,
    difficulty: job.difficulty,
    timePerQuestionSeconds: gameTypeMeta.defaultTimeSeconds || 20,
    questions: job.targetBucket === 'questions' ? sliced : [],
    ...(job.targetBucket === 'memoryPairs' ? { memoryPairs: sliced } : {}),
    ...(job.targetBucket === 'matchingPairs' ? { matchingPairs: sliced } : {}),
    ...(job.targetBucket === 'sequenceItems' ? { sequenceItems: sliced } : {}),
    ...(job.targetBucket === 'crosswordItems' ? { crosswordItems: sliced } : {}),
    requestedCount: job.requestedCount,
    actualCount: sliced.length,
    ...(warning ? { generationWarning: warning } : {}),
    cacheHit: Boolean(cacheHitOverride ?? job.cacheHit),
    generationSource: job.generationSource || 'gemini_batched',
    ...(job.modelUsed ? { modelUsed: job.modelUsed } : {}),
    stageTimings: job.stageTimings || [],
    durationMs: job.totalDurationMs,
    createdAt: new Date().toISOString(),
  };
  return gameObj;
}

async function runGameBatchWithGemini(params: {
  mat: any;
  materialId: string;
  analysisVersion: string;
  grade: string;
  lessonTitle: string;
  gameType: string;
  bucket: GameBucket;
  difficulty: string;
  targetCount: number;
  existingValid: any[];
  useExt: boolean;
  timeoutMs: number;
  abortSignal?: AbortSignal;
}) {
  const tStart = Date.now();
  const ctx = extractMaterialFullContext(params.mat, { compact: true });
  const { prompt, schema, arrayField } = buildCompactGameBatchPromptAndSchema({
    bucket: params.bucket,
    grade: params.grade,
    lessonTitle: params.lessonTitle,
    gameType: params.gameType,
    difficulty: params.difficulty,
    targetCount: params.targetCount,
    useExt: params.useExt,
    ctx,
    existingValid: params.existingValid,
  });
  const prepMs = Date.now() - tStart;

  const tAi = Date.now();
  const aiRes = await callGeminiWithFailover(aiClient!, {
    contents: prompt,
    responseSchema: schema,
    config: { responseMimeType: 'application/json' },
    timeoutMs: params.timeoutMs,
    abortSignal: params.abortSignal,
  });
  const aiMs = Date.now() - tAi;

  const tParse = Date.now();
  const parsed = parseAiJsonSafely(aiRes.text || '{}');
  const rawItems: any[] = Array.isArray(parsed?.[arrayField]) ? parsed[arrayField] : [];
  const parseMs = Date.now() - tParse;

  const tVal = Date.now();
  const accepted = validateAndNormalizeGameBatchItems({
    bucket: params.bucket,
    rawItems,
    existingValid: params.existingValid,
    materialId: params.materialId,
    analysisVersion: params.analysisVersion,
    lessonTitle: params.lessonTitle,
    useExt: params.useExt,
    ctx,
  });
  const validateMs = Date.now() - tVal;

  return {
    accepted,
    returnedRaw: rawItems.length,
    modelUsed: aiRes.modelUsed,
    timings: {
      prepMs,
      aiMs,
      parseMs,
      validateMs,
      totalMs: Date.now() - tStart,
    },
  };
}

// 7A. Create a durable, resumable Game Generation Job (supports all 10 game types + Question Bank reuse)
app.post('/api/ai/game-jobs', verifyTeacherAuth, async (req: Request, res: Response) => {
  const startedAt = Date.now();
  const {
    materialId,
    analysisVersion: requestedAnalysisVersion,
    grade = 'Lớp 3',
    lessonTitle = 'Bài học Tin học',
    gameType = 'speed_quiz',
    questionCount = 5,
    difficulty = 'Vừa',
    includeExtensionQuestions = false,
    forceRegenerate = false,
    materialSnapshot,
  } = req.body;

  const requestedCount = Math.max(1, Math.min(25, Number(questionCount) || 5));
  const useExt = Boolean(includeExtensionQuestions);
  const targetBucket = getGameDataBucket(gameType) as GameBucket;

  const check = validateMaterialForWorksheet({
    materialId,
    requestedAnalysisVersion,
    grade,
    lessonTitle,
    materialSnapshot,
  });
  if (!check.ok) {
    return res.status(check.status).json({ success: false, error: check.error });
  }
  if (!aiClient) {
    return res.status(503).json({
      success: false,
      error: 'Dịch vụ AI chưa được cấu hình. Vui lòng thiết lập khóa GEMINI_API_KEY trên máy chủ.',
    });
  }

  const bankParams = {
    grade,
    lessonTitle,
    sourceMaterialId: materialId,
    analysisVersion: check.analysisVersion,
    difficulty,
    includeExtensionQuestions: useExt,
    bucket: targetBucket,
  };
  const bankKey = serverStorage.buildQuestionBankKey(bankParams);
  const cachedEntry = !forceRegenerate ? serverStorage.getQuestionBankEntry(bankKey) : null;
  const cachedItems: any[] = Array.isArray(cachedEntry?.items) ? cachedEntry!.items : [];
  const prePicked = !forceRegenerate ? cachedItems.slice(0, requestedCount) : [];

  const missingCount = Math.max(0, requestedCount - prePicked.length);
  const batchSize = getRecommendedGameBatchSize(targetBucket, missingCount);
  const batchesTotal = missingCount > 0 ? Math.ceil(missingCount / batchSize) : 0;

  const now = new Date().toISOString();
  const jobId = `gmjob-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const job: GameGenerationJob = {
    id: jobId,
    materialId,
    analysisVersion: check.analysisVersion,
    grade,
    lessonTitle,
    gameType,
    targetBucket,
    difficulty,
    includeExtensionQuestions: useExt,
    forceRegenerate: Boolean(forceRegenerate),
    requestedCount,
    status: missingCount === 0 ? 'completed' : 'pending',
    batchSize,
    batchesCompleted: 0,
    batchesTotal,
    topUpAttempts: 0,
    validItems: prePicked,
    stageTimings: [],
    totalDurationMs: Date.now() - startedAt,
    cacheHit: missingCount === 0,
    generationSource:
      missingCount === 0
        ? 'bank_cache'
        : prePicked.length > 0
        ? 'gemini_incremental'
        : 'gemini_batched',
    createdAt: now,
    updatedAt: now,
  };

  if (missingCount === 0) {
    const gameObj = buildGameObjectFromJob(job, true);
    job.gameId = gameObj.id;
    job.stageTimings = [
      {
        batchIndex: 0,
        requested: requestedCount,
        returnedRaw: prePicked.length,
        acceptedValid: prePicked.length,
        prepMs: job.totalDurationMs,
        aiMs: 0,
        parseMs: 0,
        validateMs: 0,
        saveMs: 0,
        totalMs: job.totalDurationMs,
        modelUsed: 'bank_cache',
        cacheHit: true,
      },
    ];
    serverStorage.saveGame(gameObj);
    serverStorage.saveGameJob(job);
    return res.json({ success: true, job, game: gameObj, cacheHit: true });
  }

  serverStorage.saveGameJob(job);
  return res.json({ success: true, job, cacheHit: false });
});

// 7B. Query persistent game generation job progress (survives browser reloads)
app.get('/api/ai/game-jobs/:jobId', verifyTeacherAuth, (req: Request, res: Response) => {
  const job = serverStorage.getGameJob(String(req.params.jobId || ''));
  if (!job) {
    return res.status(404).json({ success: false, error: 'Không tìm thấy tác vụ tạo trò chơi.' });
  }
  const game =
    job.status === 'completed' && job.gameId
      ? serverStorage.getGame(job.gameId) || buildGameObjectFromJob(job)
      : undefined;
  return res.json({ success: true, job, game });
});

// 7C. Execute ONE fast batch step for a Game Generation Job (durable, retryable, Vercel-stateless-resumable)
app.post('/api/ai/game-jobs/:jobId/next-batch', verifyTeacherAuth, async (req: Request, res: Response) => {
  const jobId = String(req.params.jobId || '');
  const { resumeJob, materialSnapshot, forceSmallerBatch } = req.body || {};
  let job = serverStorage.getGameJob(jobId);

  if (!job && resumeJob && typeof resumeJob === 'object' && resumeJob.id === jobId && resumeJob.materialId) {
    const safeValid = Array.isArray(resumeJob.validItems) ? resumeJob.validItems : [];
    const reqCount = Math.max(1, Math.min(25, Number(resumeJob.requestedCount) || 5));
    const safeBucket = getGameDataBucket(String(resumeJob.gameType || 'speed_quiz')) as GameBucket;
    const safeBatch = Math.max(1, Math.min(5, Number(resumeJob.batchSize) || getRecommendedGameBatchSize(safeBucket, reqCount - safeValid.length)));
    const nowIso = new Date().toISOString();
    job = {
      id: jobId,
      materialId: String(resumeJob.materialId),
      analysisVersion: String(resumeJob.analysisVersion || ''),
      grade: String(resumeJob.grade || 'Lớp 3'),
      lessonTitle: String(resumeJob.lessonTitle || 'Bài học Tin học'),
      gameType: String(resumeJob.gameType || 'speed_quiz'),
      targetBucket: safeBucket,
      difficulty: String(resumeJob.difficulty || 'Vừa'),
      includeExtensionQuestions: Boolean(resumeJob.includeExtensionQuestions),
      forceRegenerate: Boolean(resumeJob.forceRegenerate),
      requestedCount: reqCount,
      status: 'pending',
      batchSize: safeBatch,
      batchesCompleted: Math.max(0, Number(resumeJob.batchesCompleted) || 0),
      batchesTotal: Math.max(1, Number(resumeJob.batchesTotal) || Math.ceil(Math.max(1, reqCount - safeValid.length) / safeBatch)),
      topUpAttempts: Math.max(0, Number(resumeJob.topUpAttempts) || 0),
      validItems: safeValid,
      modelUsed: resumeJob.modelUsed,
      stageTimings: Array.isArray(resumeJob.stageTimings) ? resumeJob.stageTimings : [],
      totalDurationMs: Math.max(0, Number(resumeJob.totalDurationMs) || 0),
      generationSource: resumeJob.generationSource || 'gemini_batched',
      createdAt: resumeJob.createdAt || nowIso,
      updatedAt: nowIso,
    };
    serverStorage.saveGameJob(job);
  }

  if (!job) {
    return res.status(404).json({ success: false, error: 'Không tìm thấy tác vụ tạo trò chơi.' });
  }
  if (job.status === 'cancelled') {
    return res.json({ success: true, job, cancelled: true });
  }
  if (job.status === 'completed') {
    const gameObj = job.gameId
      ? serverStorage.getGame(job.gameId) || buildGameObjectFromJob(job)
      : buildGameObjectFromJob(job);
    return res.json({ success: true, job, game: gameObj });
  }

  if (inFlightGameJobs.has(jobId)) {
    const shared = await inFlightGameJobs.get(jobId)!;
    return res.status(shared.httpStatus || 200).json({ ...shared.body, deduped: true });
  }

  const check = validateMaterialForWorksheet({
    materialId: job.materialId,
    requestedAnalysisVersion: job.analysisVersion,
    grade: job.grade,
    lessonTitle: job.lessonTitle,
    materialSnapshot,
  });
  if (!check.ok) {
    job.status = 'paused_error';
    job.lastError = check.error;
    job.lastErrorStatus = check.status;
    job.lastErrorRetryable = false;
    serverStorage.saveGameJob(job);
    return res.status(check.status).json({ success: false, error: check.error, job });
  }
  if (!aiClient) {
    job.status = 'paused_error';
    job.lastError = 'Dịch vụ AI chưa được cấu hình. Vui lòng thiết lập khóa GEMINI_API_KEY trên máy chủ.';
    job.lastErrorStatus = 503;
    job.lastErrorRetryable = false;
    serverStorage.saveGameJob(job);
    return res.status(503).json({ success: false, error: job.lastError, retryable: false, job });
  }

  if (forceSmallerBatch) {
    const nextSize = shrinkBatchSizeAdaptive(job.batchSize, (job.consecutiveTransientErrors || 0) + 1);
    if (nextSize < job.batchSize) {
      job.batchSize = nextSize;
      const remaining = Math.max(0, job.requestedCount - job.validItems.length);
      job.batchesTotal = job.batchesCompleted + Math.ceil(remaining / Math.max(1, nextSize));
    }
  }

  const gameAbortController = new AbortController();
  activeGameJobControllers.set(jobId, gameAbortController);
  const onGameClientClose = () => {
    if (!res.writableEnded) {
      gameAbortController.abort(new Error('CLIENT_DISCONNECTED'));
    }
  };
  res.on('close', onGameClientClose);

  const stepPromise = (async () => {
    const stepStartedAt = Date.now();
    const missingTotal = Math.max(0, job.requestedCount - job.validItems.length);
    if (missingTotal <= 0) {
      job.status = 'completed';
      const gameObj = buildGameObjectFromJob(job);
      job.gameId = gameObj.id;
      serverStorage.saveGame(gameObj);
      serverStorage.saveGameJob(job);
      return { httpStatus: 200, body: { success: true, job, game: gameObj } };
    }

    job.status = 'running';
    job.lastError = undefined;
    job.lastErrorStatus = undefined;
    job.retryAfterMs = undefined;
    job.nextRetryAt = undefined;
    job.pausedReason = undefined;
    serverStorage.saveGameJob(job);

    const requestCountThisBatch = Math.min(job.batchSize, missingTotal);
    const batchIndex = (job.stageTimings?.length || 0) + 1;

    try {
      const batchRes = await runGameBatchWithGemini({
        mat: check.mat,
        materialId: job.materialId,
        analysisVersion: job.analysisVersion,
        grade: job.grade,
        lessonTitle: job.lessonTitle,
        gameType: job.gameType,
        bucket: job.targetBucket,
        difficulty: job.difficulty,
        targetCount: requestCountThisBatch,
        existingValid: job.validItems,
        useExt: job.includeExtensionQuestions,
        timeoutMs: requestCountThisBatch <= 2 ? 20000 : requestCountThisBatch <= 3 ? 24000 : 28000,
        abortSignal: gameAbortController.signal,
      });

      const latestAfterAi = serverStorage.getGameJob(jobId);
      if (latestAfterAi?.status === 'cancelled') {
        return { httpStatus: 200, body: { success: true, job: latestAfterAi, cancelled: true } };
      }

      const tSave = Date.now();
      if (batchRes.modelUsed) job.modelUsed = batchRes.modelUsed;
      job.consecutiveTransientErrors = 0;

      let savedBankEntry: any = null;

      if (batchRes.accepted.length > 0) {
        const stampedAccepted = batchRes.accepted.map((item: any) => ({
          ...item,
          reviewStatus: item?.reviewStatus === 'approved' ? 'approved' : 'draft',
          origin: item?.origin || 'ai',
          sourceMaterialId: item?.sourceMaterialId || job.materialId,
          analysisVersion: item?.analysisVersion || job.analysisVersion,
          grade: item?.grade || job.grade,
          lessonTitle: item?.lessonTitle || job.lessonTitle,
        }));
        const existingKeys = new Set(
          job.validItems.map((item) => getGameItemDedupKey(job!.targetBucket, item)).filter(Boolean)
        );
        const freshUnique = stampedAccepted.filter((item) => {
          const k = getGameItemDedupKey(job!.targetBucket, item);
          if (!k || existingKeys.has(k)) return false;
          existingKeys.add(k);
          return true;
        });
        if (freshUnique.length > 0) {
          job.validItems = [...job.validItems, ...freshUnique];
        }
        const bankParams = {
          grade: job.grade,
          lessonTitle: job.lessonTitle,
          sourceMaterialId: job.materialId,
          analysisVersion: job.analysisVersion,
          difficulty: job.difficulty,
          includeExtensionQuestions: job.includeExtensionQuestions,
          bucket: job.targetBucket,
        };
        savedBankEntry = serverStorage.upsertQuestionBankItems(
          bankParams,
          stampedAccepted,
          (item) => getGameItemDedupKey(job!.targetBucket, item)
        );
      }

      const saveMs = Date.now() - tSave;
      const stepTotalMs = Date.now() - stepStartedAt;
      job.stageTimings = [
        ...(job.stageTimings || []),
        {
          batchIndex,
          requested: requestCountThisBatch,
          returnedRaw: batchRes.returnedRaw,
          acceptedValid: batchRes.accepted.length,
          ...batchRes.timings,
          saveMs,
          totalMs: stepTotalMs,
          modelUsed: batchRes.modelUsed,
        },
      ];
      job.totalDurationMs += stepTotalMs;
      job.batchesCompleted += 1;

      const stillMissing = Math.max(0, job.requestedCount - job.validItems.length);
      console.log(
        `[GameJob ${job.id}] type=${job.gameType} batch=${batchIndex} model=${batchRes.modelUsed} req=${requestCountThisBatch} raw=${batchRes.returnedRaw} valid+=${batchRes.accepted.length} totalValid=${job.validItems.length}/${job.requestedCount} ai=${batchRes.timings.aiMs}ms val=${batchRes.timings.validateMs}ms save=${saveMs}ms`
      );

      if (stillMissing === 0) {
        job.status = 'completed';
        const gameObj = buildGameObjectFromJob(job);
        job.gameId = gameObj.id;
        serverStorage.saveGame(gameObj);
        serverStorage.saveGameJob(job);
        return { httpStatus: 200, body: { success: true, job, game: gameObj, savedBankEntry } };
      }

      if (job.batchesCompleted >= job.batchesTotal) {
        if (batchRes.accepted.length === 0 || job.topUpAttempts >= 2) {
          if (job.validItems.length === 0) {
            const meta = getGameTypeMeta(job.gameType);
            job.status = 'paused_error';
            job.lastError = `AI chưa tạo được ${meta.unitLabel} hợp lệ cho "${meta.shortName}" có đủ căn cứ tài liệu nguồn & mã truy vết K/Y/C. Hệ thống không tự chèn dữ liệu mẫu — vui lòng thử lại.`;
            job.lastErrorStatus = 422;
            job.lastErrorRetryable = true;
            serverStorage.saveGameJob(job);
            return { httpStatus: 422, body: { success: false, error: job.lastError, retryable: true, job } };
          }
          job.status = 'completed';
          const gameObj = buildGameObjectFromJob(job);
          job.gameId = gameObj.id;
          job.generationWarning = gameObj.generationWarning;
          serverStorage.saveGame(gameObj);
          serverStorage.saveGameJob(job);
          return { httpStatus: 200, body: { success: true, job, game: gameObj, savedBankEntry } };
        }
        job.topUpAttempts += 1;
        job.batchSize = Math.max(1, Math.min(stillMissing, job.batchSize, 3));
        job.batchesTotal += 1;
      }

      job.status = 'pending';
      serverStorage.saveGameJob(job);
      return { httpStatus: 200, body: { success: true, job, savedBankEntry } };
    } catch (err: any) {
      const latestNow = serverStorage.getGameJob(jobId);
      if (latestNow?.status === 'cancelled') {
        return { httpStatus: 200, body: { success: true, job: latestNow, cancelled: true } };
      }
      if (err?.name === 'AbortError' || gameAbortController.signal.aborted) {
        job.status = 'pending';
        serverStorage.saveGameJob(job);
        return { httpStatus: 499, body: { success: false, cancelled: true, error: 'Đã tạm dừng yêu cầu.', job } };
      }
      const info = classifyGeminiHttpStatus(err);
      const stepTotalMs = Date.now() - stepStartedAt;
      job.totalDurationMs += stepTotalMs;

      const isServiceOverload =
        info.status === 503 || info.status === 429 || info.status === 504 || info.status === 502;
      if (isServiceOverload) {
        job.consecutiveTransientErrors = (job.consecutiveTransientErrors || 0) + 1;
        const nextSize = shrinkBatchSizeAdaptive(job.batchSize, job.consecutiveTransientErrors);
        if (nextSize < job.batchSize) {
          job.batchSize = nextSize;
          const remaining = Math.max(0, job.requestedCount - job.validItems.length);
          job.batchesTotal = job.batchesCompleted + Math.ceil(remaining / Math.max(1, nextSize));
        }
      }

      const shouldPauseService = Boolean(info.servicePaused || info.status === 503 || info.status === 429);
      const hasKnownRetry =
        info.retryAfterMs != null && info.retryAfterMs > 0 && info.retrySource !== 'unknown';
      const retryAfterMs = hasKnownRetry ? info.retryAfterMs : undefined;
      job.status = shouldPauseService && info.retryable ? 'paused_service' : 'paused_error';
      job.lastError = info.message;
      job.lastErrorStatus = info.status;
      job.lastErrorRetryable = info.retryable;
      job.quotaKind = info.quotaKind;
      job.retrySource = info.retrySource;
      job.quotaMetric = info.quotaMetric;
      job.retryAfterMs = retryAfterMs;
      job.nextRetryAt = retryAfterMs ? new Date(Date.now() + retryAfterMs).toISOString() : undefined;
      job.pausedReason =
        info.quotaKind === 'daily_quota'
          ? 'daily_quota'
          : info.quotaKind === 'unknown_quota'
          ? 'unknown_quota'
          : info.allModelsOverloaded
          ? 'all_models_overloaded'
          : info.status === 429
          ? 'rate_limit_429'
          : info.status === 504
          ? 'timeout_504'
          : isServiceOverload
          ? 'transient_error'
          : undefined;

      job.stageTimings = [
        ...(job.stageTimings || []),
        {
          batchIndex,
          requested: requestCountThisBatch,
          returnedRaw: 0,
          acceptedValid: 0,
          prepMs: 0,
          aiMs: stepTotalMs,
          parseMs: 0,
          validateMs: 0,
          saveMs: 0,
          totalMs: stepTotalMs,
          modelUsed: job.modelUsed || '',
          error: info.message,
        },
      ];
      serverStorage.saveGameJob(job);
      console.error(`[GameJob ${job.id}] batch=${batchIndex} failed (HTTP ${info.status}, quotaKind=${info.quotaKind}, nextBatch=${job.batchSize}):`, info.message);
      return {
        httpStatus: info.status,
        body: {
          success: false,
          error: info.message,
          retryable: info.retryable,
          quotaKind: info.quotaKind,
          retrySource: info.retrySource,
          quotaMetric: info.quotaMetric,
          servicePaused: job.status === 'paused_service',
          allModelsOverloaded: Boolean(info.allModelsOverloaded),
          retryAfterMs: job.retryAfterMs,
          nextRetryAt: job.nextRetryAt,
          job,
        },
      };
    }
  })();

  inFlightGameJobs.set(jobId, stepPromise);
  try {
    const out = await stepPromise;
    if (!res.writableEnded) {
      return res.status(out.httpStatus).json(out.body);
    }
  } finally {
    res.off('close', onGameClientClose);
    if (activeGameJobControllers.get(jobId) === gameAbortController) {
      activeGameJobControllers.delete(jobId);
    }
    if (inFlightGameJobs.get(jobId) === stepPromise) {
      inFlightGameJobs.delete(jobId);
    }
  }
});

// 7D. Cancel a game job without deleting already-valid items saved in Question Bank
app.post('/api/ai/game-jobs/:jobId/cancel', verifyTeacherAuth, (req: Request, res: Response) => {
  const jobId = String(req.params.jobId || '');
  const activeCtrl = activeGameJobControllers.get(jobId);
  if (activeCtrl) {
    activeCtrl.abort(new Error('USER_CANCELLED'));
    activeGameJobControllers.delete(jobId);
  }
  const job = serverStorage.getGameJob(jobId);
  if (!job) {
    return res.status(404).json({ success: false, error: 'Không tìm thấy tác vụ.' });
  }
  job.status = 'cancelled';
  job.retryAfterMs = undefined;
  job.nextRetryAt = undefined;
  serverStorage.saveGameJob(job);
  return res.json({ success: true, job });
});

// 7. Generate Educational Game (backward-compatible single endpoint using compact 4-5 item batches & Question Bank reuse)
app.post('/api/ai/game-from-material', verifyTeacherAuth, async (req: Request, res: Response) => {
  const startedAt = Date.now();
  const {
    materialId,
    analysisVersion: requestedAnalysisVersion,
    grade = 'Lớp 3',
    lessonTitle = 'Bài học Tin học',
    gameType = 'speed_quiz',
    questionCount = 5,
    difficulty = 'Vừa',
    includeExtensionQuestions = false,
    forceRegenerate = false,
    materialSnapshot,
  } = req.body;

  const requestedCount = Math.max(1, Math.min(25, Number(questionCount) || 5));
  const useExt = Boolean(includeExtensionQuestions);
  const targetBucket = getGameDataBucket(gameType) as GameBucket;
  const gameTypeMeta = getGameTypeMeta(gameType);

  try {
    const check = validateMaterialForWorksheet({
      materialId,
      requestedAnalysisVersion,
      grade,
      lessonTitle,
      materialSnapshot,
    });
    if (!check.ok) {
      return res.status(check.status).json({ success: false, error: check.error });
    }

    const { mat, analysisVersion } = check;
    const bankParams = {
      grade,
      lessonTitle,
      sourceMaterialId: materialId,
      analysisVersion,
      difficulty,
      includeExtensionQuestions: useExt,
      bucket: targetBucket,
    };
    const bankKey = serverStorage.buildQuestionBankKey(bankParams);
    const cachedEntry = !forceRegenerate ? serverStorage.getQuestionBankEntry(bankKey) : null;
    const cachedItems: any[] = Array.isArray(cachedEntry?.items) ? cachedEntry!.items : [];

    if (!forceRegenerate && cachedItems.length >= requestedCount) {
      const fakeJob: GameGenerationJob = {
        id: `gm-cache-${Date.now()}`,
        materialId,
        analysisVersion,
        grade,
        lessonTitle,
        gameType,
        targetBucket,
        difficulty,
        includeExtensionQuestions: useExt,
        forceRegenerate: false,
        requestedCount,
        status: 'completed',
        batchSize: requestedCount,
        batchesCompleted: 0,
        batchesTotal: 0,
        topUpAttempts: 0,
        validItems: cachedItems.slice(0, requestedCount),
        totalDurationMs: Date.now() - startedAt,
        cacheHit: true,
        generationSource: 'bank_cache',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const cachedGame = buildGameObjectFromJob(fakeJob, true);
      serverStorage.saveGame(cachedGame);
      return res.json({ success: true, game: cachedGame, source: 'bank_cache', cacheHit: true });
    }

    if (!aiClient) {
      return res.status(503).json({
        success: false,
        error: 'Dịch vụ AI chưa được cấu hình. Vui lòng thiết lập khóa GEMINI_API_KEY trên máy chủ.',
      });
    }

    const inFlightKey = `game|${bankKey}|n=${requestedCount}|force=${forceRegenerate ? 1 : 0}`;
    const existingPromise = inFlightGenerations.get(inFlightKey);
    if (existingPromise) {
      const shared = await existingPromise;
      if (!shared.ok) {
        return res.status(shared.status || 422).json({ success: false, error: shared.error });
      }
      const fakeJob: GameGenerationJob = {
        id: `gm-dedup-${Date.now()}`,
        materialId,
        analysisVersion,
        grade,
        lessonTitle,
        gameType,
        targetBucket,
        difficulty,
        includeExtensionQuestions: useExt,
        forceRegenerate: Boolean(forceRegenerate),
        requestedCount,
        status: 'completed',
        batchSize: requestedCount,
        batchesCompleted: 1,
        batchesTotal: 1,
        topUpAttempts: 0,
        validItems: shared.items || [],
        modelUsed: shared.modelUsed,
        totalDurationMs: Date.now() - startedAt,
        cacheHit: true,
        generationSource: shared.source,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const skinnedGame = buildGameObjectFromJob(fakeJob, true);
      serverStorage.saveGame(skinnedGame);
      return res.json({ success: true, game: skinnedGame, source: shared.source, cacheHit: false, deduped: true });
    }

    const genPromise = (async (): Promise<
      | { ok: true; items: any[]; source: 'gemini_incremental' | 'gemini'; modelUsed?: string; warning?: string }
      | { ok: false; status: number; error: string }
    > => {
      let validItems: any[] = !forceRegenerate ? [...cachedItems] : [];
      let modelUsed = '';
      const batchCap = getRecommendedGameBatchSize(targetBucket, requestedCount - validItems.length);
      const maxBatches = Math.max(1, Math.ceil((requestedCount - validItems.length) / batchCap)) + 1;

      for (let b = 0; b < maxBatches && validItems.length < requestedCount; b++) {
        const missing = requestedCount - validItems.length;
        const targetThis = Math.min(missing, batchCap);
        const batchRes = await runGameBatchWithGemini({
          mat,
          materialId,
          analysisVersion,
          grade,
          lessonTitle,
          gameType,
          bucket: targetBucket,
          difficulty,
          targetCount: targetThis,
          existingValid: validItems,
          useExt,
          timeoutMs: targetThis <= 3 ? 16000 : 20000,
        });
        modelUsed = batchRes.modelUsed || modelUsed;
        if (batchRes.accepted.length > 0) {
          validItems = [...validItems, ...batchRes.accepted];
          serverStorage.upsertQuestionBankItems(
            bankParams,
            batchRes.accepted,
            (item) => getGameItemDedupKey(targetBucket, item)
          );
        } else if (validItems.length > 0) {
          break;
        }
      }

      if (validItems.length === 0) {
        return {
          ok: false,
          status: 422,
          error: `AI chưa tạo được ${gameTypeMeta.unitLabel} hợp lệ cho "${gameTypeMeta.shortName}". Hệ thống không tự chèn dữ liệu mẫu — vui lòng thử tạo lại.`,
        };
      }

      const finalItems = validItems.slice(0, requestedCount);
      return {
        ok: true,
        items: finalItems,
        source: cachedItems.length > 0 && !forceRegenerate ? 'gemini_incremental' : 'gemini',
        modelUsed,
        ...(finalItems.length < requestedCount
          ? {
              warning: `Tài liệu nguồn chỉ đủ căn cứ tạo ${finalItems.length}/${requestedCount} ${gameTypeMeta.unitLabel} đạt chuẩn.`,
            }
          : {}),
      };
    })();

    inFlightGenerations.set(inFlightKey, genPromise);
    try {
      const outcome = await genPromise;
      if (!outcome.ok) {
        return res.status(outcome.status || 422).json({ success: false, error: outcome.error });
      }
      const finalJob: GameGenerationJob = {
        id: `gm-sync-${Date.now()}`,
        materialId,
        analysisVersion,
        grade,
        lessonTitle,
        gameType,
        targetBucket,
        difficulty,
        includeExtensionQuestions: useExt,
        forceRegenerate: Boolean(forceRegenerate),
        requestedCount,
        status: 'completed',
        batchSize: requestedCount,
        batchesCompleted: 1,
        batchesTotal: 1,
        topUpAttempts: 0,
        validItems: outcome.items,
        modelUsed: outcome.modelUsed,
        generationWarning: outcome.warning,
        totalDurationMs: Date.now() - startedAt,
        cacheHit: false,
        generationSource: outcome.source,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const resultGame = buildGameObjectFromJob(finalJob, false);
      serverStorage.saveGame(resultGame);
      return res.json({ success: true, game: resultGame, source: outcome.source, cacheHit: false });
    } finally {
      if (inFlightGenerations.get(inFlightKey) === genPromise) {
        inFlightGenerations.delete(inFlightKey);
      }
    }
  } catch (err: any) {
    console.error('Error generating game from material with Gemini:', err);
    const info = classifyGeminiHttpStatus(err);
    return res.status(info.status).json({
      success: false,
      retryable: info.retryable,
      error: `Không thể tạo trò chơi bám sát bài học bằng AI: ${info.message}`,
    });
  }
});

// 8. Genuine Deterministic Quality Assurance & Self-Audit (7 Core Verification Rules - Teacher only)
app.post('/api/ai/audit-quality', verifyTeacherAuth, async (req: Request, res: Response) => {
  const { content, grade = 'Lớp 3', lessonTitle = 'Bài học Tin học', materialId, includeExtensionQuestions = false } = req.body;

  const mat = materialId ? serverStorage.getMaterial(materialId) : null;
  const ctx = mat ? extractMaterialFullContext(mat) : null;
  const auditGameType = content?.gameType;
  const isMemoryAudit = auditGameType === 'memory_card';
  const isMatchingAudit = auditGameType === 'matching';
  const isSequenceAudit = auditGameType === 'rocket_race';
  const isCrosswordAudit = auditGameType === 'crossword';
  const items: any[] = isMemoryAudit
    ? Array.isArray(content?.memoryPairs) ? content.memoryPairs : []
    : isMatchingAudit
    ? Array.isArray(content?.matchingPairs) ? content.matchingPairs : []
    : isSequenceAudit
    ? Array.isArray(content?.sequenceItems) ? content.sequenceItems : []
    : isCrosswordAudit
    ? Array.isArray(content?.crosswordItems) ? content.crosswordItems : []
    : Array.isArray(content?.exercises)
    ? content.exercises
    : Array.isArray(content?.questions)
    ? content.questions
    : [];
  const itemUnit = isMemoryAudit
    ? 'cặp thẻ'
    : isMatchingAudit
    ? 'cặp ghép'
    : isSequenceAudit
    ? 'bài sắp xếp'
    : isCrosswordAudit
    ? 'từ khóa'
    : 'câu hỏi';

  const hasMaterial = Boolean(
    mat &&
      !serverStorage.isLegacyUngroundedMaterial(mat) &&
      mat.analysis?.isConfirmedByTeacher === true &&
      mat.analysis?.isMatchLesson !== false &&
      mat.grade === grade &&
      mat.lessonTitle === lessonTitle
  );
  const contentGradeMatches = !content?.grade || content.grade === grade;
  const contentLessonMatches = !content?.lessonTitle || content.lessonTitle === lessonTitle;

  const missingCitations = items.filter((it) => !it?.sourceCitation || String(it.sourceCitation).trim().length < 3);
  const missingKnowledgeLink = items.filter((it) => !it?.knowledgeId || !it?.outcomeId || !it?.themeId);
  const disallowedExtensions = items.filter((it) => !includeExtensionQuestions && it?.isExtension === true);
  const missingAnswers = items.filter((it) => {
    if (isMemoryAudit) {
      const a = String(it?.cardA?.text || '').trim();
      const b = String(it?.cardB?.text || '').trim();
      return a.length < 2 || b.length < 2 || normalizeQuestionForDedup(a) === normalizeQuestionForDedup(b);
    }
    if (isMatchingAudit) {
      const a = String(it?.leftText || '').trim();
      const b = String(it?.rightText || '').trim();
      return a.length < 2 || b.length < 2 || normalizeQuestionForDedup(a) === normalizeQuestionForDedup(b);
    }
    if (isSequenceAudit) {
      return !Array.isArray(it?.steps) || it.steps.length < 3;
    }
    if (isCrosswordAudit) {
      return !it?.answer || String(it.answer).trim().length < 2 || !it?.clue || String(it.clue).trim().length < 6;
    }
    if (Array.isArray(it?.options) && typeof it?.correctAnswerIndex === 'number') {
      return it.correctAnswerIndex < 0 || it.correctAnswerIndex >= it.options.length;
    }
    return !it?.teacherAnswerKey || String(it.teacherAnswerKey).trim().length < 2;
  });
  const genericOrEmpty = items.filter((it) => {
    if (isMemoryAudit) {
      const a = String(it?.cardA?.text || '').trim();
      const b = String(it?.cardB?.text || '').trim();
      const combined = `${a} ${b} ${it?.explanation || ''}`;
      const banned = hasBannedGenericPhrase(combined, ctx?.sourceText || '', lessonTitle);
      return a.length < 2 || b.length < 2 || isGenericInstruction(a) || isGenericInstruction(b) || Boolean(banned);
    }
    if (isMatchingAudit) {
      const a = String(it?.leftText || '').trim();
      const b = String(it?.rightText || '').trim();
      const banned = hasBannedGenericPhrase(`${a} ${b} ${it?.explanation || ''}`, ctx?.sourceText || '', lessonTitle);
      return a.length < 2 || b.length < 2 || isGenericInstruction(a) || isGenericInstruction(b) || Boolean(banned);
    }
    if (isSequenceAudit) {
      const p = String(it?.prompt || '').trim();
      const banned = hasBannedGenericPhrase(`${p} ${(it?.steps || []).join(' ')}`, ctx?.sourceText || '', lessonTitle);
      return p.length < 6 || isGenericInstruction(p) || Boolean(banned);
    }
    if (isCrosswordAudit) {
      const c = String(it?.clue || '').trim();
      const banned = hasBannedGenericPhrase(`${it?.displayAnswer || ''} ${c}`, ctx?.sourceText || '', lessonTitle);
      return c.length < 6 || isGenericInstruction(c) || Boolean(banned);
    }
    const q = it?.questionText || it?.question || it?.content || '';
    const banned = hasBannedGenericPhrase(String(q), ctx?.sourceText || '', lessonTitle);
    return !q || String(q).trim().length < 10 || isGenericInstruction(String(q)) || Boolean(banned);
  });

  // Duplicate detection
  const seenTexts = new Set<string>();
  let dupCount = 0;
  items.forEach((it) => {
    const norm = isMemoryAudit
      ? normalizeQuestionForDedup(`${it?.cardA?.text || ''}||${it?.cardB?.text || ''}`)
      : isMatchingAudit
      ? normalizeQuestionForDedup(`${it?.leftText || ''}||${it?.rightText || ''}`)
      : isSequenceAudit
      ? normalizeQuestionForDedup(String(it?.prompt || ''))
      : isCrosswordAudit
      ? normalizeQuestionForDedup(String(it?.answer || it?.displayAnswer || ''))
      : normalizeQuestionForDedup(String(it?.questionText || it?.question || it?.content || ''));
    if (norm && seenTexts.has(norm)) dupCount++;
    if (norm) seenTexts.add(norm);
  });

  const c1Passed = contentGradeMatches && contentLessonMatches && items.length > 0;
  const c2Passed = hasMaterial && missingCitations.length === 0 && items.length > 0 && disallowedExtensions.length === 0;
  const c3Passed = items.length > 0 && genericOrEmpty.length === 0;
  const c4Passed = items.length > 0 && missingKnowledgeLink.length === 0;
  const c5Passed = items.length > 0 && missingAnswers.length === 0;
  const c6Passed = items.length > 0 && dupCount === 0;
  const c7Passed =
    items.length > 0 &&
    missingCitations.length === 0 &&
    (!mat?.analysis?.analysisVersion || !content?.analysisVersion || content.analysisVersion === mat.analysis.analysisVersion) &&
    (!materialId || !content?.sourceMaterialId || content.sourceMaterialId === materialId);

  const checks = [
    {
      id: 'c1',
      checkName: 'Đúng khối lớp và bài học đã chọn',
      passed: c1Passed,
      explanation: c1Passed
        ? `Nội dung khớp bài "${lessonTitle}" (${grade}) với ${items.length} ${itemUnit}.`
        : `Phát hiện lệch khối lớp/bài học hoặc chưa có ${itemUnit} nào.`,
      evidence: `Grade="${content?.grade || grade}", Lesson="${content?.lessonTitle || lessonTitle}", Count=${items.length}`,
    },
    {
      id: 'c2',
      checkName: 'Bám sát tài liệu nguồn đã xác nhận (Kể cả chế độ Mở rộng)',
      passed: c2Passed,
      explanation: c2Passed
        ? `100% ${itemUnit} gắn với tài liệu nguồn đã được Giáo viên xác nhận và có trích dẫn rõ ràng.`
        : !hasMaterial
        ? `Chưa gắn tài liệu nguồn hợp lệ đã Giáo viên xác nhận ở Bước 1.`
        : disallowedExtensions.length > 0
        ? `Có ${disallowedExtensions.length} ${itemUnit} mở rộng ngoài tài liệu khi chế độ mở rộng đang TẮT.`
        : `Có ${missingCitations.length} ${itemUnit} thiếu trích dẫn nguồn tài liệu.`,
      evidence: `materialId=${materialId || 'none'}, thiếu trích dẫn=${missingCitations.length}, mở rộng sai phép=${disallowedExtensions.length}`,
    },
    {
      id: 'c3',
      checkName: isMemoryAudit ? 'Nội dung cặp thẻ kiến thức cụ thể (không rập khuôn)' : 'Câu hỏi kiến thức cụ thể (không rập khuôn)',
      passed: c3Passed,
      explanation: c3Passed
        ? `Tất cả ${itemUnit} đều có nội dung kiến thức cụ thể, không dùng lời hướng dẫn hay mẫu rập khuôn chung chung.`
        : `Phát hiện ${genericOrEmpty.length} ${itemUnit} bị rỗng, dùng câu hướng dẫn hoặc cụm từ chung chung.`,
      evidence: `Số ${itemUnit} lỗi=${genericOrEmpty.length}`,
    },
    {
      id: 'c4',
      checkName: 'Liên kết đủ mã Kiến thức K, YCCĐ Y & Chủ đề C',
      passed: c4Passed,
      explanation: c4Passed
        ? `100% ${itemUnit} đều có đủ 3 mã truy vết [K], [Y], [C].`
        : `Có ${missingKnowledgeLink.length} ${itemUnit} thiếu mã K, Y hoặc C.`,
      evidence: `Số ${itemUnit} thiếu truy vết K/Y/C=${missingKnowledgeLink.length}`,
    },
    {
      id: 'c5',
      checkName: isMemoryAudit ? 'Cặp thẻ đủ 2 mặt khớp đúng & phân biệt rõ' : 'Đáp án chính xác & hướng dẫn chấm',
      passed: c5Passed,
      explanation: c5Passed
        ? isMemoryAudit
          ? `Tất cả cặp thẻ đều có đủ 2 mặt A – B hợp lệ và phân biệt rõ ràng.`
          : `Tất cả câu hỏi đều có đáp án chuẩn / hướng dẫn chấm đầy đủ.`
        : isMemoryAudit
        ? `Có ${missingAnswers.length} cặp thẻ thiếu mặt thẻ hoặc bị trùng hai mặt.`
        : `Có ${missingAnswers.length} câu hỏi thiếu đáp án hoặc chỉ số đáp án không hợp lệ.`,
      evidence: `Số ${itemUnit} thiếu/lỗi đáp án=${missingAnswers.length}`,
    },
    {
      id: 'c6',
      checkName: isMemoryAudit ? 'Không có cặp thẻ trùng lặp' : 'Không có câu hỏi trùng lặp',
      passed: c6Passed,
      explanation: c6Passed
        ? `Không phát hiện ${itemUnit} trùng lặp nội dung.`
        : `Phát hiện ${dupCount} ${itemUnit} bị trùng lặp nội dung.`,
      evidence: `Trùng lặp=${dupCount}`,
    },
    {
      id: 'c7',
      checkName: 'Khớp phiên bản phân tích & mã tài liệu nguồn',
      passed: c7Passed,
      explanation: c7Passed
        ? `Phiên bản câu hỏi đồng bộ tuyệt đối với bản phân tích tài liệu mới nhất.`
        : `Câu hỏi chưa đồng bộ phiên bản phân tích hoặc mã tài liệu nguồn.`,
      evidence: `matVer=${mat?.analysis?.analysisVersion || 'n/a'}, contentVer=${content?.analysisVersion || 'n/a'}`,
    },
  ];

  const passedCount = checks.filter((c) => c.passed).length;
  const score = Math.round((passedCount / checks.length) * 100);

  const report = {
    score,
    passedAllChecks: passedCount === checks.length,
    auditItems: checks,
    checkedAt: new Date().toISOString(),
    verifiedBy: 'Kiểm định Cấu trúc & Truy vết Nguồn Tin học Tiểu học',
  };

  return res.json({ success: true, report });
});

function getFallbackChatReply(msg: string, ctx: any): string {
  const lower = msg.toLowerCase();
  if (lower.includes('khởi động') || lower.includes('warm up')) {
    return `Chào thầy cô! Với bài học "${ctx.lesson || 'Tin học'}" lớp ${ctx.grade || '3'}, thầy cô có thể tổ chức trò chơi khởi động 5 phút:\n\n🎮 Trò chơi "Tiếp sức công nghệ": Chia lớp thành 2 đội, mỗi bạn lần lượt chọn thẻ hình ảnh đúng (ví dụ: đâu là bàn phím, đâu là con chuột). Đội nào xong trước và đúng sẽ nhận được huy hiệu "Kỹ sư nhí"! Hoạt động này tạo không khí hào hứng ngay từ đầu tiết học.`;
  }
  if (lower.includes('trò chơi') || lower.includes('game')) {
    return `Thầy cô có thể dùng các kiểu trò chơi hấp dẫn trong Xưởng trò chơi:\n1. Ô chữ bí mật công nghệ\n2. Bắt cá nhận biết biểu tượng\n3. Rung chuông vàng Tin học\n4. Đua xe vượt chướng ngại vật.\n\nEm đã tích hợp sẵn giao diện chạy trực tiếp cho học sinh với âm thanh và đếm ngược rất vui nhộn!`;
  }
  if (lower.includes('yếu') || lower.includes('chậm')) {
    return `Mẹo hỗ trợ học sinh thao tác chậm trong phòng máy:\n1. Ghép đôi "Đôi bạn cùng tiến" (1 bạn khá ngồi cùng 1 bạn cần hỗ trợ).\n2. Dán giấy màu nhỏ đánh dấu các phím quan trọng (Enter, Space, Backspace) trên bàn phím.\n3. Giao nhiệm vụ từng bước nhỏ (chia nhỏ bài thực hành thành 3 nấc: Đồng, Bạc, Vàng).`;
  }
  return `Chào thầy cô! Em là Trợ lý AI môn Tin học Tiểu học. Em có thể giúp thầy cô soạn giáo án 35 phút, tạo 10 câu hỏi kiểm tra, tạo slide trình chiếu, thiết kế trò chơi ô chữ/vòng quay hoặc thẩm định chất lượng học liệu. Thầy cô cần hỗ trợ nội dung nào ạ?`;
}

// Development and production server setup
async function startServer() {
  // STRICT: Prevent any /api/* request from falling through to Vite SPA index.html!
  app.all('/api/*', (req: Request, res: Response) => {
    res.status(404).json({
      success: false,
      error: `API endpoint không tồn tại: ${req.method} ${req.originalUrl}`,
    });
  });

  // Global API error handler ensuring JSON responses
  app.use((err: any, req: Request, res: Response, next: any) => {
    if (req.path.startsWith('/api/')) {
      console.error('Express API unhandled error:', err);
      return res.status(err.status || 500).json({
        success: false,
        error: err.message || 'Lỗi xử lý nội bộ máy chủ',
      });
    }
    next(err);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (req: Request, res: Response) => {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Teacher ICT Assistant server running at http://0.0.0.0:${PORT}`);
  });
}

if (process.env.NO_AUTO_START !== '1') {
  startServer();
}
