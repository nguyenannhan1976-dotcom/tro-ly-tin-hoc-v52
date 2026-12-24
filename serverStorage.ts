import { getSchoolYear } from './src/utils/schoolYear.js';
import fs from 'fs';
import path from 'path';

export type QuestionBankBucket =
  | 'questions'
  | 'memoryPairs'
  | 'matchingPairs'
  | 'sequenceItems'
  | 'crosswordItems'
  | 'worksheetExercises';

export interface QuestionBankEntry {
  key: string;
  grade: string;
  lessonTitle: string;
  sourceMaterialId: string;
  analysisVersion: string;
  difficulty: string;
  includeExtensionQuestions: boolean;
  bucket: QuestionBankBucket;
  items: any[];
  createdAt: string;
  updatedAt: string;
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

export interface WorksheetGenerationJob {
  id: string;
  materialId: string;
  analysisVersion: string;
  grade: string;
  lessonTitle: string;
  studentType: string;
  schoolName: string;
  teacherName: string;
  includeExtensionQuestions: boolean;
  forceRegenerate: boolean;
  requestedCount: number;
  formatDistribution?: Record<string, number>;
  cognitiveDistribution?: Record<string, number>;
  status: 'pending' | 'running' | 'paused_error' | 'paused_service' | 'completed' | 'cancelled';
  batchSize: number;
  batchesCompleted: number;
  batchesTotal: number;
  topUpAttempts: number;
  validExercises: any[];
  bonusStarChallenge?: string;
  modelUsed?: string;
  lastError?: string;
  lastErrorStatus?: number;
  lastErrorRetryable?: boolean;
  quotaKind?: GeminiQuotaKind;
  retrySource?: GeminiRetrySource;
  quotaMetric?: string;
  retryAfterMs?: number;
  nextRetryAt?: string;
  consecutiveTransientErrors?: number;
  pausedReason?:
    | 'all_models_overloaded'
    | 'rate_limit_429'
    | 'daily_quota'
    | 'unknown_quota'
    | 'timeout_504'
    | 'transient_error';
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
  totalDurationMs: number;
  cacheHit?: boolean;
  generationSource?: string;
  worksheetId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface GameGenerationJob {
  id: string;
  materialId: string;
  analysisVersion: string;
  grade: string;
  lessonTitle: string;
  gameType: string;
  targetBucket: 'questions' | 'memoryPairs' | 'matchingPairs' | 'sequenceItems' | 'crosswordItems';
  difficulty: string;
  includeExtensionQuestions: boolean;
  forceRegenerate: boolean;
  requestedCount: number;
  status: 'pending' | 'running' | 'paused_error' | 'paused_service' | 'completed' | 'cancelled';
  batchSize: number;
  batchesCompleted: number;
  batchesTotal: number;
  topUpAttempts: number;
  validItems: any[];
  modelUsed?: string;
  lastError?: string;
  lastErrorStatus?: number;
  lastErrorRetryable?: boolean;
  quotaKind?: GeminiQuotaKind;
  retrySource?: GeminiRetrySource;
  quotaMetric?: string;
  retryAfterMs?: number;
  nextRetryAt?: string;
  consecutiveTransientErrors?: number;
  pausedReason?:
    | 'all_models_overloaded'
    | 'rate_limit_429'
    | 'daily_quota'
    | 'unknown_quota'
    | 'timeout_504'
    | 'transient_error';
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
  totalDurationMs: number;
  cacheHit?: boolean;
  generationSource?: string;
  generationWarning?: string;
  gameId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DatabaseSchema {
  worksheets: Record<string, any>;
  submissions: Record<string, any[]>; // worksheetId -> submissions list
  games: Record<string, any>;
  gameSessions: Record<string, any[]>; // gameId -> sessions list
  materials: Record<string, any>; // materialId -> LessonMaterial
  questionBank: Record<string, QuestionBankEntry>; // deterministic key -> cached grounded items
  sheetsConfig: Record<
    string,
    {
      webAppUrl?: string;
      spreadsheetId?: string;
      spreadsheetUrl?: string;
      spreadsheetName?: string;
      lastSyncedAt?: string;
      lastStatus?: 'success' | 'error' | 'idle';
      lastError?: string;
      totalSynced?: number;
    }
  >;
  appConfig?: {
    publicAppUrl?: string;
    updatedAt?: string;
    verifiedAt?: string;
  };
  worksheetJobs?: Record<string, WorksheetGenerationJob>;
  gameJobs?: Record<string, GameGenerationJob>;
  materialAnalysisJobs?: Record<string, MaterialAnalysisJob>;
}

export interface MaterialAnalysisJob {
  id: string;
  grade: string;
  lessonTitle: string;
  schoolYear: string;
  sourceType: 'upload' | 'manual';
  manualText?: string;
  contentHash: string;
  forcePdfOcr: boolean;
  extractionMethod: 'direct_text' | 'word_text' | 'manual_text' | 'vision_ocr' | 'hybrid_pdf';
  totalPages: number;
  isScannedPdf: boolean;
  ocrPages: number[];
  detectedFileGrade?: string | null;
  detectedFileLesson?: string | null;
  detectedFileBookSeries?: string | null;
  processedFiles: Array<{
    id: string;
    name: string;
    size: number;
    mimeType: string;
    pageCount?: number;
    uploadedAt: string;
    extractedText?: string;
  }>;
  combinedText: string;
  warnings: string[];
  status: 'pending' | 'running' | 'paused_error' | 'paused_service' | 'completed' | 'cancelled';
  failedStage?: 'reading' | 'extracting' | 'detecting' | 'analyzing' | 'verifying';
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
  chunks: Array<{
    index: number;
    label: string;
    pageNumbers: number[];
    text: string;
    images: Array<{ mime_type: string; data: string; pageNumber?: number; fileName?: string; originalBytes?: number }>;
    fallbackRawPdfBase64?: string;
    status: 'pending' | 'running' | 'completed' | 'failed';
    attempts: number;
    adaptiveStage?: number;
    regionParts?: Array<{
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
      result?: any;
    }>;
    lastError?: string;
    lastErrorStatus?: number;
    lastAttemptAt?: string;
    payloadBytes?: number;
    lockToken?: string;
    lockExpiresAt?: string;
    durationMs?: number;
    modelUsed?: string;
    origin?: 'ai' | 'teacher_manual';
    teacherNote?: string;
    editedAt?: string;
    result?: any;
  }>;
  activeLock?: {
    token: string;
    chunkIndex: number;
    acquiredAt: string;
    expiresAt: string;
  } | null;
  cancelRequestedAt?: string;
  extractionDurationMs: number;
  totalDurationMs: number;
  materialId?: string;
  createdAt: string;
  updatedAt: string;
}

const IS_SERVERLESS_FS = Boolean(
  process.env.VERCEL ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.NOW_REGION
);
const DB_FILE_PATH = IS_SERVERLESS_FS
  ? path.resolve('/tmp', 'tin-hoc-data', 'database.json')
  : path.resolve(process.cwd(), 'data', 'database.json');

class ServerStorage {
  private data: DatabaseSchema = {
    worksheets: {},
    submissions: {},
    games: {},
    gameSessions: {},
    materials: {},
    questionBank: {},
    sheetsConfig: {},
    appConfig: {},
    worksheetJobs: {},
    gameJobs: {},
    materialAnalysisJobs: {},
  };
  private contentHashIndex = new Map<string, string>(); // contentHash -> latest materialId
  private readOnlyFsMode = false;

  constructor() {
    this.init();
  }

  private normalizeStoredClassName(raw?: string, grade?: string): string {
    if (!raw) {
      const gNum = (grade || '3').replace(/[^0-9]/g, '') || '3';
      return `${gNum}/1`;
    }
    const clean = raw.trim();
    // 3A1 -> 3/1, 4A2 -> 4/2, 5A5 -> 5/5
    const m = clean.match(/^(?:Lớp\s*)?([345])\s*[A-Za-z\/\-\.\_]\s*([1-9])$/i);
    if (m) return `${m[1]}/${m[2]}`;
    return clean.replace(/^(?:Lớp\s*)/i, '');
  }

  private init() {
    try {
      const dir = path.dirname(DB_FILE_PATH);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      if (fs.existsSync(DB_FILE_PATH)) {
        const raw = fs.readFileSync(DB_FILE_PATH, 'utf-8');
        const parsed = JSON.parse(raw);
        this.data = {
          worksheets: parsed.worksheets || {},
          submissions: parsed.submissions || {},
          games: parsed.games || {},
          gameSessions: parsed.gameSessions || {},
          materials: parsed.materials || {},
          questionBank: parsed.questionBank || {},
          sheetsConfig: parsed.sheetsConfig || {},
          appConfig: parsed.appConfig && typeof parsed.appConfig === 'object' ? parsed.appConfig : {},
          worksheetJobs:
            parsed.worksheetJobs && typeof parsed.worksheetJobs === 'object'
              ? parsed.worksheetJobs
              : {},
          gameJobs:
            parsed.gameJobs && typeof parsed.gameJobs === 'object'
              ? parsed.gameJobs
              : {},
          materialAnalysisJobs:
            parsed.materialAnalysisJobs && typeof parsed.materialAnalysisJobs === 'object'
              ? parsed.materialAnalysisJobs
              : {},
        };

        // Auto-migrate legacy class names to new standardized format (e.g. 3A1 -> 3/1)
        let migratedCount = 0;
        Object.values(this.data.submissions).forEach((list: any[]) => {
          list.forEach((sub: any) => {
            if (sub && sub.className) {
              const norm = this.normalizeStoredClassName(sub.className, sub.grade);
              if (norm !== sub.className) {
                sub.className = norm;
                migratedCount++;
              }
            }
          });
        });
        Object.values(this.data.gameSessions).forEach((list: any[]) => {
          list.forEach((sess: any) => {
            if (sess && sess.className) {
              const norm = this.normalizeStoredClassName(sess.className, sess.grade);
              if (norm !== sess.className) {
                sess.className = norm;
                migratedCount++;
              }
            }
          });
        });

        if (migratedCount > 0) {
          console.log(`[Database] Auto-migrated ${migratedCount} legacy class records to new format (3/1, 4/1, 5/1).`);
          this.save();
        }

        this.rebuildContentHashIndex();

        console.log(
          `[Database] Loaded persistent data from ${DB_FILE_PATH}: ${
            Object.keys(this.data.worksheets).length
          } worksheets, ${Object.keys(this.data.submissions).length} submission sets.`
        );
      } else {
        this.save();
        console.log(`[Database] Initialized new persistent database file at ${DB_FILE_PATH}`);
      }
    } catch (err) {
      console.error('[Database] Error initializing database file:', err);
    }
  }

  private save() {
    if (this.readOnlyFsMode) return;
    const tmpPath = `${DB_FILE_PATH}.tmp.${process.pid}.${Date.now()}`;
    try {
      const dir = path.dirname(DB_FILE_PATH);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), 'utf-8');
      fs.renameSync(tmpPath, DB_FILE_PATH);
    } catch (err: any) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {}
      const code = String(err?.code || '');
      if (code === 'EROFS' || code === 'EACCES' || code === 'EPERM') {
        this.readOnlyFsMode = true;
        console.warn('[Database] Read-only filesystem detected; switching to in-memory mode for this serverless instance.');
        return;
      }
      console.error('[Database] Failed to write persistent data:', err);
      throw err;
    }
  }

  // --- Worksheets ---
  getWorksheet(idOrCode: string) {
    if (!idOrCode) return null;
    const raw = idOrCode.trim();
    const upper = raw.toUpperCase();

    // 1. Direct key lookup
    if (this.data.worksheets[raw]) {
      return this.data.worksheets[raw];
    }
    if (this.data.worksheets[upper]) {
      return this.data.worksheets[upper];
    }
    // 2. Search canonical entries by id or shareCode (case-insensitive)
    const found = Object.values(this.data.worksheets).find(
      (ws: any) =>
        ws &&
        ((ws.id && String(ws.id).toUpperCase() === upper) ||
          (ws.shareCode && String(ws.shareCode).toUpperCase() === upper))
    );
    return found || null;
  }

  getAllWorksheets() {
    const byId = new Map<string, any>();
    Object.values(this.data.worksheets).forEach((ws: any) => {
      if (ws && ws.id && !byId.has(ws.id)) byId.set(ws.id, ws);
    });
    return Array.from(byId.values());
  }

  isWorksheetShareCodeTakenByOther(shareCode: string, ownerWorksheetId: string): boolean {
    const upper = String(shareCode || '').trim().toUpperCase();
    if (!upper) return false;
    return Object.values(this.data.worksheets).some(
      (ws: any) =>
        ws &&
        ws.id !== ownerWorksheetId &&
        ws.shareCode &&
        String(ws.shareCode).toUpperCase() === upper
    );
  }

  saveWorksheet(worksheet: any) {
    if (!worksheet || !worksheet.id) return;
    // Remove stale alias entries pointing to this same worksheet ID if shareCode changed
    Object.keys(this.data.worksheets).forEach((key) => {
      const item = this.data.worksheets[key];
      if (key !== worksheet.id && item && item.id === worksheet.id) {
        delete this.data.worksheets[key];
      }
    });
    this.data.worksheets[worksheet.id] = worksheet;
    this.save();
  }

  updateWorksheetPublishState(idOrCode: string, isPublished: boolean) {
    const ws = this.getWorksheet(idOrCode);
    if (!ws || !ws.id) return null;
    ws.isPublished = Boolean(isPublished);
    if (isPublished) {
      ws.publishedAt = ws.publishedAt || new Date().toISOString();
    }
    this.saveWorksheet(ws);
    return ws;
  }

  // --- Submissions (No fake data auto-injected!) ---
  getSubmissions(worksheetId: string): any[] {
    return this.data.submissions[worksheetId] || [];
  }

  getAllSubmissions(): any[] {
    const all: any[] = [];
    Object.values(this.data.submissions).forEach((list) => {
      all.push(...list);
    });
    return all;
  }

  addSubmission(
    worksheetId: string,
    submission: any
  ): { record: any; duplicate: boolean } {
    if (!this.data.submissions[worksheetId]) {
      this.data.submissions[worksheetId] = [];
    }
    const list = this.data.submissions[worksheetId];
    if (submission && submission.className) {
      submission.className = this.normalizeStoredClassName(submission.className, submission.grade);
    }

    // 1. Check exact ID or idempotencyKey match
    const existingByKey = list.find(
      (s) =>
        (submission.id && s.id === submission.id) ||
        (submission.idempotencyKey && s.idempotencyKey && s.idempotencyKey === submission.idempotencyKey)
    );
    if (existingByKey) {
      return { record: existingByKey, duplicate: true };
    }

    // 2. Check identical student + computer + answers within 60 seconds (double-submit / flaky network guard)
    const normStr = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
    const answersJson = JSON.stringify(submission.answers || {});
    const subTs = Date.parse(submission.submittedAt || '') || Date.now();
    const recentDup = list.find((s) => {
      const sameIdentity =
        normStr(s.studentName) === normStr(submission.studentName) &&
        normStr(s.className) === normStr(submission.className) &&
        normStr(s.computerNumber) === normStr(submission.computerNumber);
      if (!sameIdentity) return false;
      const existingTs = Date.parse(s.submittedAt || '') || 0;
      return Math.abs(subTs - existingTs) <= 60_000 && JSON.stringify(s.answers || {}) === answersJson;
    });
    if (recentDup) {
      return { record: recentDup, duplicate: true };
    }

    list.unshift(submission);
    this.save();
    return { record: submission, duplicate: false };
  }

  updateSubmissionsSheetsStatus(
    worksheetId: string | undefined,
    subIds: string[],
    status: 'synced' | 'pending' | 'error',
    syncedAt?: string,
    errorMsg?: string
  ) {
    if (!Array.isArray(subIds) || subIds.length === 0) return;
    const idSet = new Set(subIds);
    const targetLists =
      worksheetId && this.data.submissions[worksheetId]
        ? [this.data.submissions[worksheetId]]
        : Object.values(this.data.submissions);

    let changed = false;
    for (const list of targetLists) {
      for (const sub of list) {
        if (sub && idSet.has(sub.id)) {
          sub.sheetsSyncStatus = status;
          if (syncedAt) sub.sheetsSyncedAt = syncedAt;
          if (status === 'synced') {
            delete sub.sheetsSyncError;
          } else if (errorMsg) {
            sub.sheetsSyncError = String(errorMsg).slice(0, 500);
          }
          changed = true;
        }
      }
    }
    if (changed) this.save();
  }

  getSubmission(worksheetId: string, subId: string): any {
    const list = this.data.submissions[worksheetId] || [];
    return list.find((s) => s.id === subId) || null;
  }

  updateSubmission(worksheetId: string, subId: string, updates: any) {
    const list = this.data.submissions[worksheetId] || [];
    const index = list.findIndex((s) => s.id === subId);
    if (index !== -1) {
      list[index] = { ...list[index], ...updates };
      this.save();
      return list[index];
    }
    return null;
  }

  deleteSubmission(worksheetId: string, subId: string): boolean {
    const list = this.data.submissions[worksheetId] || [];
    const index = list.findIndex((s) => s.id === subId);
    if (index !== -1) {
      list.splice(index, 1);
      this.save();
      return true;
    }
    return false;
  }

  clearSubmissions(worksheetId: string) {
    this.data.submissions[worksheetId] = [];
    this.save();
  }

  // --- Games ---
  getGame(idOrPin: string) {
    if (!idOrPin) return null;
    const raw = idOrPin.trim();
    const upper = raw.toUpperCase();

    if (this.data.games[raw]) {
      return this.data.games[raw];
    }
    if (this.data.games[upper]) {
      return this.data.games[upper];
    }
    const found = Object.values(this.data.games).find(
      (g: any) =>
        g &&
        ((g.id && String(g.id).toUpperCase() === upper) ||
          (g.shareCode && String(g.shareCode).toUpperCase() === upper))
    );
    return found || null;
  }

  isGameShareCodeTakenByOther(shareCode: string, ownerGameId: string): boolean {
    const upper = String(shareCode || '').trim().toUpperCase();
    if (!upper) return false;
    return Object.values(this.data.games).some(
      (g: any) =>
        g &&
        g.id !== ownerGameId &&
        g.shareCode &&
        String(g.shareCode).toUpperCase() === upper
    );
  }

  saveGame(game: any) {
    if (!game || !game.id) return;
    // Remove stale alias entries pointing to this same game ID if shareCode changed
    Object.keys(this.data.games).forEach((key) => {
      const item = this.data.games[key];
      if (key !== game.id && item && item.id === game.id) {
        delete this.data.games[key];
      }
    });
    this.data.games[game.id] = game;
    this.save();
  }

  getAllGames(): any[] {
    const byId = new Map<string, any>();
    Object.values(this.data.games || {}).forEach((g: any) => {
      if (g && g.id && !byId.has(g.id)) byId.set(g.id, g);
    });
    return Array.from(byId.values());
  }

  updateGamePublishState(idOrPin: string, isPublished: boolean) {
    const game = this.getGame(idOrPin);
    if (!game || !game.id) return null;
    game.isPublished = Boolean(isPublished);
    if (isPublished) {
      game.publishedAt = game.publishedAt || new Date().toISOString();
    }
    this.saveGame(game);
    return game;
  }

  getGameSessions(gameId: string): any[] {
    return this.data.gameSessions[gameId] || [];
  }

  getAllGameSessions(): any[] {
    const all: any[] = [];
    Object.values(this.data.gameSessions).forEach((list) => {
      all.push(...list);
    });
    return all;
  }

  getGameSession(gameId: string, sessionId: string): any {
    const list = this.data.gameSessions[gameId] || [];
    return list.find((s) => s.id === sessionId) || null;
  }

  addGameSession(gameId: string, session: any): { record: any; duplicate: boolean } {
    if (!this.data.gameSessions[gameId]) {
      this.data.gameSessions[gameId] = [];
    }
    const list = this.data.gameSessions[gameId];
    if (session && session.className) {
      session.className = this.normalizeStoredClassName(session.className, session.grade);
    }

    const existingByKey = list.find(
      (s) =>
        (session.id && s.id === session.id) ||
        (session.idempotencyKey && s.idempotencyKey && s.idempotencyKey === session.idempotencyKey)
    );
    if (existingByKey) {
      return { record: existingByKey, duplicate: true };
    }

    const normStr = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
    const sessTs = Date.parse(session.playedAt || '') || Date.now();
    const recentDup = list.find((s) => {
      const sameIdentity =
        normStr(s.studentName) === normStr(session.studentName) &&
        normStr(s.className) === normStr(session.className) &&
        normStr(s.computerNumber) === normStr(session.computerNumber);
      if (!sameIdentity) return false;
      const existingTs = Date.parse(s.playedAt || '') || 0;
      return (
        Math.abs(sessTs - existingTs) <= 60_000 &&
        s.score === session.score &&
        s.correctCount === session.correctCount &&
        s.timeSpentSeconds === session.timeSpentSeconds
      );
    });
    if (recentDup) {
      return { record: recentDup, duplicate: true };
    }

    list.unshift(session);
    this.save();
    return { record: session, duplicate: false };
  }

  updateGameSession(gameId: string, sessionId: string, updates: any) {
    const list = this.data.gameSessions[gameId] || [];
    const index = list.findIndex((s) => s.id === sessionId);
    if (index !== -1) {
      list[index] = { ...list[index], ...updates };
      this.save();
      return list[index];
    }
    return null;
  }

  deleteGameSession(gameId: string, sessionId: string): boolean {
    const list = this.data.gameSessions[gameId] || [];
    const index = list.findIndex((s) => s.id === sessionId);
    if (index !== -1) {
      list.splice(index, 1);
      this.save();
      return true;
    }
    return false;
  }

  clearGameSessions(gameId: string) {
    this.data.gameSessions[gameId] = [];
    this.save();
  }

  // --- Google Sheets Sync Config ---
  getSheetsConfig(worksheetId?: string) {
    const globalConfig = this.data.sheetsConfig['global'] || {};
    if (worksheetId && this.data.sheetsConfig[worksheetId]) {
      return {
        ...globalConfig,
        ...this.data.sheetsConfig[worksheetId],
      };
    }
    return globalConfig;
  }

  setSheetsConfig(worksheetId: string | undefined, config: any) {
    const key = worksheetId || 'global';
    this.data.sheetsConfig[key] = {
      ...(this.data.sheetsConfig[key] || {}),
      ...config,
    };
    // Keep global config in sync for webAppUrl and spreadsheetUrl
    if (config.webAppUrl) {
      this.data.sheetsConfig['global'] = {
        ...(this.data.sheetsConfig['global'] || {}),
        webAppUrl: config.webAppUrl,
        ...(config.spreadsheetUrl ? { spreadsheetUrl: config.spreadsheetUrl } : {}),
        ...(config.spreadsheetName ? { spreadsheetName: config.spreadsheetName } : {}),
        ...(config.lastSyncedAt ? { lastSyncedAt: config.lastSyncedAt } : {}),
      };
    }
    this.save();
    return this.data.sheetsConfig[key];
  }

  isLegacyUngroundedMaterial(mat: any): boolean {
    if (!mat || !mat.analysis) return true;
    if (!mat.analysis.analysisVersion) return true;
    if (!Array.isArray(mat.analysis.structuredKnowledge) || mat.analysis.structuredKnowledge.length === 0) return true;
    const blob = JSON.stringify(mat.analysis).toLowerCase();
    if (
      blob.includes('quy tắc thao tác chuẩn mực') ||
      blob.includes('khái niệm và đặc điểm cốt lõi') ||
      blob.includes('tình huống ứng xử an toàn, bảo quản dữ liệu và phòng ngừa nguy cơ')
    ) {
      return true;
    }
    return false;
  }

  // --- Lesson Materials Storage (Thư viện tài liệu bài học) ---
  private rebuildContentHashIndex() {
    this.contentHashIndex.clear();
    const sorted = Object.values(this.data.materials)
      .filter((m: any) => !this.isLegacyUngroundedMaterial(m) && this.hasCompleteFourFrames(m) && m?.analysis?.contentHash)
      .sort((a: any, b: any) => new Date(a.updatedAt || a.createdAt).getTime() - new Date(b.updatedAt || b.createdAt).getTime());
    for (const m of sorted) {
      this.contentHashIndex.set(m.analysis.contentHash, m.id);
    }
  }

  saveMaterial(material: any) {
    if (!material || !material.id) return null;
    const saved = {
      ...material,
      updatedAt: new Date().toISOString(),
    };
    this.data.materials[material.id] = saved;
    if (saved?.analysis?.contentHash && this.hasCompleteFourFrames(saved) && !this.isLegacyUngroundedMaterial(saved)) {
      this.contentHashIndex.set(saved.analysis.contentHash, saved.id);
    }
    this.save();
    return saved;
  }

  getMaterial(id: string) {
    if (this.data.materials[id]) {
      return this.data.materials[id];
    }
    this.init();
    return this.data.materials[id] || null;
  }

  findMaterialByContentHash(contentHash: string) {
    if (!contentHash) return null;
    const indexedId = this.contentHashIndex.get(contentHash);
    if (indexedId && this.data.materials[indexedId]) {
      const mat = this.data.materials[indexedId];
      if (!this.isLegacyUngroundedMaterial(mat) && this.hasCompleteFourFrames(mat)) {
        return mat;
      }
      this.contentHashIndex.delete(contentHash);
    }
    // Fallback linear scan in case index was stale
    const matches = Object.values(this.data.materials)
      .filter(
        (m: any) =>
          m?.analysis?.contentHash === contentHash &&
          !this.isLegacyUngroundedMaterial(m) &&
          this.hasCompleteFourFrames(m)
      )
      .sort(
        (a: any, b: any) =>
          new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
      );
    if (matches.length > 0) {
      this.contentHashIndex.set(contentHash, matches[0].id);
      return matches[0];
    }
    return null;
  }

  getAllMaterials(filter?: { grade?: string; lessonTitle?: string }) {
    let list = Object.values(this.data.materials).filter((m: any) => !this.isLegacyUngroundedMaterial(m));
    if (filter?.grade && filter.grade !== 'all') {
      const gNum = filter.grade.replace(/[^0-9]/g, '');
      list = list.filter((m: any) => {
        const mNum = (m.grade || '').replace(/[^0-9]/g, '');
        return mNum === gNum || m.grade === filter.grade;
      });
    }
    if (filter?.lessonTitle && filter.lessonTitle !== 'all') {
      list = list.filter((m: any) => m.lessonTitle === filter.lessonTitle);
    }
    // Sort newest first
    return list.sort((a: any, b: any) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime());
  }

  deleteMaterial(id: string): boolean {
    if (this.data.materials[id]) {
      const hash = this.data.materials[id]?.analysis?.contentHash;
      delete this.data.materials[id];
      if (hash && this.contentHashIndex.get(hash) === id) {
        this.contentHashIndex.delete(hash);
        this.rebuildContentHashIndex();
      }
      this.clearQuestionBankForMaterial(id, false);
      this.save();
      return true;
    }
    return false;
  }

  hasCompleteFourFrames(mat: any): boolean {
    if (!mat || !mat.analysis) return false;
    const a = mat.analysis;
    if (!a.analysisVersion || !String(a.analysisVersion).trim()) return false;
    const hasK = Array.isArray(a.coreKnowledge) && a.coreKnowledge.length > 0;
    const hasY = Array.isArray(a.learningOutcomes) && a.learningOutcomes.length > 0;
    const hasC = Array.isArray(a.questionThemes) && a.questionThemes.length > 0;
    const hasSummary = typeof a.rawSummary === 'string' && a.rawSummary.trim().length > 0;
    return hasK && hasY && hasC && hasSummary;
  }

  confirmMaterial(
    id: string,
    meta?: { grade?: string; lessonTitle?: string; lessonId?: string; analysisVersion?: string }
  ): { ok: boolean; error?: string; material?: any } {
    const mat = this.data.materials[id];
    if (!mat || this.isLegacyUngroundedMaterial(mat)) {
      return {
        ok: false,
        error: 'Tài liệu cũ không có cấu trúc phân tích 4 khung hợp lệ. Vui lòng phân tích lại từ tài liệu nguồn thực tế.',
      };
    }
    if (!this.hasCompleteFourFrames(mat)) {
      return {
        ok: false,
        error: 'Kết quả phân tích chưa đầy đủ 4 khung nội dung. Vui lòng phân tích lại trước khi xác nhận.',
      };
    }
    if (mat.analysis.isMatchLesson === false) {
      return {
        ok: false,
        error: mat.analysis?.matchWarning || 'Tài liệu không khớp khối lớp hoặc bài học đang chọn, không thể xác nhận.',
      };
    }
    if (meta?.grade && mat.grade !== meta.grade) {
      return {
        ok: false,
        error: `Khối lớp xác nhận (${meta.grade}) không khớp với tài liệu (${mat.grade}). Vui lòng phân tích lại cho đúng khối lớp.`,
      };
    }
    if (meta?.lessonTitle && mat.lessonTitle !== meta.lessonTitle) {
      return {
        ok: false,
        error: `Bài học xác nhận (${meta.lessonTitle}) không khớp với tài liệu (${mat.lessonTitle}). Vui lòng phân tích lại cho đúng bài học.`,
      };
    }
    if (meta?.analysisVersion && mat.analysis.analysisVersion !== meta.analysisVersion) {
      return {
        ok: false,
        error: 'Phiên bản phân tích tài liệu đã thay đổi. Vui lòng kiểm tra kết quả phân tích mới nhất rồi xác nhận lại.',
      };
    }

    const confirmedAt = new Date().toISOString();
    mat.analysis.isConfirmedByTeacher = true;
    mat.analysis.confirmationRecord = {
      confirmed: true,
      grade: mat.grade,
      lessonTitle: mat.lessonTitle,
      ...(meta?.lessonId ? { lessonId: meta.lessonId } : {}),
      materialId: mat.id,
      analysisVersion: mat.analysis.analysisVersion,
      confirmedAt,
    };
    mat.updatedAt = confirmedAt;
    this.save();
    return { ok: true, material: mat };
  }

  invalidateMaterialConfirmation(id: string): boolean {
    const mat = this.data.materials[id];
    if (!mat || !mat.analysis) return false;
    mat.analysis.isConfirmedByTeacher = false;
    delete mat.analysis.confirmationRecord;
    mat.updatedAt = new Date().toISOString();
    this.save();
    return true;
  }

  syncMaterialLesson(
    id: string,
    payload: {
      targetGrade: string;
      targetLessonTitle: string;
      targetBookSeries?: string;
      targetLessonNumber?: string;
      consistencyAudit?: { isConsistent: boolean; warnings: string[] };
    }
  ): { ok: boolean; error?: string; material?: any } {
    const mat = this.data.materials[id];
    if (!mat || this.isLegacyUngroundedMaterial(mat)) {
      return {
        ok: false,
        error: 'Tài liệu cũ không có cấu trúc phân tích 4 khung hợp lệ. Vui lòng phân tích lại từ tài liệu nguồn thực tế.',
      };
    }
    if (!this.hasCompleteFourFrames(mat)) {
      return {
        ok: false,
        error: 'Kết quả phân tích chưa đầy đủ 4 khung nội dung chuẩn. Vui lòng phân tích lại trước khi đồng bộ.',
      };
    }
    const validGrades = ['Lớp 3', 'Lớp 4', 'Lớp 5'];
    if (!validGrades.includes(payload.targetGrade)) {
      return {
        ok: false,
        error: 'Khối lớp đồng bộ không hợp lệ (chỉ hỗ trợ Lớp 3, Lớp 4, Lớp 5).',
      };
    }
    const cleanTitle = String(payload.targetLessonTitle || '').trim();
    if (!cleanTitle) {
      return {
        ok: false,
        error: 'Tên bài học đồng bộ không được để trống.',
      };
    }

    const syncedAt = new Date().toISOString();
    const prevSelection = {
      grade: mat.grade,
      lessonTitle: mat.lessonTitle,
    };

    // Preserve ALL 4 analyzed frames, files, manualText, rawSummary, OCR pages, and analysisVersion
    mat.grade = payload.targetGrade;
    mat.lessonTitle = cleanTitle;
    mat.analysis.grade = payload.targetGrade;
    mat.analysis.lessonTitle = cleanTitle;
    mat.analysis.detectedGrade = payload.targetGrade;
    mat.analysis.detectedLessonTitle = cleanTitle;
    if (payload.targetBookSeries && String(payload.targetBookSeries).trim()) {
      mat.analysis.detectedBookSeries = String(payload.targetBookSeries).trim();
    }
    if (payload.targetLessonNumber && String(payload.targetLessonNumber).trim()) {
      mat.analysis.detectedLessonNumber = String(payload.targetLessonNumber).trim();
    }
    mat.analysis.isMatchLesson = true;
    mat.analysis.matchWarning = '';
    mat.analysis.syncedAt = syncedAt;
    mat.analysis.syncedByTeacher = true;
    mat.analysis.previousLessonSelection = prevSelection;
    mat.analysis.detectionConfidence = 'high';
    mat.analysis.detectionUncertaintyReason = '';

    if (payload.consistencyAudit) {
      mat.analysis.consistencyAudit = payload.consistencyAudit;
    }

    // Explicitly require fresh teacher confirmation after sync (never auto-confirm!)
    mat.analysis.isConfirmedByTeacher = false;
    delete mat.analysis.confirmationRecord;

    mat.updatedAt = syncedAt;
    this.save();
    return { ok: true, material: mat };
  }

  // --- Persistent Question Bank (Ngân hàng câu hỏi tái sử dụng giữa Game & Phiếu học tập) ---
  buildQuestionBankKey(params: {
    grade: string;
    lessonTitle: string;
    sourceMaterialId: string;
    analysisVersion: string;
    difficulty?: string;
    includeExtensionQuestions?: boolean;
    bucket: QuestionBankBucket;
  }): string {
    const normGrade = String(params.grade || '').trim().toLowerCase();
    const normLesson = String(params.lessonTitle || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const normDiff = String(params.difficulty || 'Vừa').trim().toLowerCase();
    const extFlag = params.includeExtensionQuestions ? '1' : '0';
    return `${normGrade}|${normLesson}|${params.sourceMaterialId}|${params.analysisVersion}|${normDiff}|ext=${extFlag}|bucket=${params.bucket}`;
  }

  getQuestionBankEntry(key: string): QuestionBankEntry | null {
    if (!key) return null;
    if (!this.data.questionBank) this.data.questionBank = {};
    return this.data.questionBank[key] || null;
  }

  upsertQuestionBankItems(
    params: {
      grade: string;
      lessonTitle: string;
      sourceMaterialId: string;
      analysisVersion: string;
      difficulty?: string;
      includeExtensionQuestions?: boolean;
      bucket: QuestionBankBucket;
    },
    newItems: any[],
    getDedupKey: (item: any) => string,
    maxItems = 10000
  ): QuestionBankEntry {
    if (!this.data.questionBank) this.data.questionBank = {};
    const key = this.buildQuestionBankKey(params);
    const now = new Date().toISOString();
    const existing = this.data.questionBank[key];

    const indexByDedup = new Map<string, number>();
    const indexById = new Map<string, number>();
    const merged: any[] = [];
    let changed = !existing;

    const isTeacherEditedItem = (it: any): boolean =>
      Boolean(it && (it.editedByTeacher === true || Boolean(it.teacherEditedAt)));
    const parseIsoMs = (v: unknown): number => {
      if (typeof v !== 'string' || !v.trim()) return 0;
      const ms = Date.parse(v);
      return Number.isFinite(ms) ? ms : 0;
    };
    const isExplicitlyApproved = (it: any): boolean =>
      Boolean(
        it &&
          typeof it === 'object' &&
          it.reviewStatus !== 'draft' &&
          it.reviewStatus !== 'needs_review' &&
          it.isApproved !== false &&
          (it.reviewStatus === 'approved' || it.isApproved === true)
      );
    const resolveStatus = (it: any): 'approved' | 'draft' | 'needs_review' => {
      if (isExplicitlyApproved(it)) return 'approved';
      if (it?.reviewStatus === 'needs_review') return 'needs_review';
      if (it?.reviewStatus === 'draft') return 'draft';
      if (!it?.sourceMaterialId && !it?.sourceCitation) return 'needs_review';
      return 'draft';
    };

    const mergeItem = (incoming: any, isNew: boolean) => {
      if (!incoming || typeof incoming !== 'object') return;
      const dKey = String(getDedupKey(incoming) || '').trim().toLowerCase();
      const idKey = incoming.id ? String(incoming.id).trim() : '';
      const existingIdx =
        (idKey && indexById.has(idKey) ? indexById.get(idKey) : undefined) ??
        (dKey && indexByDedup.has(dKey) ? indexByDedup.get(dKey) : undefined);

      if (existingIdx !== undefined) {
        const prev = merged[existingIdx];
        const prevEdited = isTeacherEditedItem(prev);
        const incEdited = isTeacherEditedItem(incoming);
        const prevTs = parseIsoMs(prev?.teacherEditedAt || prev?.updatedAt);
        const incTs = parseIsoMs(incoming?.teacherEditedAt || incoming?.updatedAt);

        // Choose content winner: NEVER let stale/non-teacher-edited data overwrite teacher edits
        let incomingWins = false;
        if (prevEdited && !incEdited) {
          incomingWins = false;
        } else if (incEdited && !prevEdited) {
          incomingWins = true;
        } else if (incTs > prevTs) {
          incomingWins = true;
        } else if (prevTs > incTs) {
          incomingWins = false;
        } else if (incoming?.origin === 'teacher_manual' && prev?.origin !== 'teacher_manual') {
          incomingWins = true;
        }

        const winner = incomingWins ? incoming : prev;
        const loser = incomingWins ? prev : incoming;

        // Keep the review status of the latest teacher edit.
        const prevStatus = resolveStatus(prev);
        const incStatus = resolveStatus(incoming);
        // Approval belongs to a content revision, not to the ID forever.
        const teacherRevisionStatus = prevEdited || incEdited
          ? prevEdited && incEdited && prevTs === incTs
            ? parseIsoMs(incoming?.updatedAt) > parseIsoMs(prev?.updatedAt)
              ? incStatus
              : parseIsoMs(prev?.updatedAt) > parseIsoMs(incoming?.updatedAt)
                ? prevStatus
                : prevStatus === incStatus ? prevStatus : 'draft'
            : resolveStatus(winner)
          : null;
        const finalStatus: 'approved' | 'draft' | 'needs_review' =
          teacherRevisionStatus || (prevStatus === 'approved' || incStatus === 'approved'
            ? 'approved'
            : prevStatus === 'draft' || incStatus === 'draft' ? 'draft' : 'needs_review');
        const finalIsApproved = finalStatus === 'approved';
        const editedByTeacher = prevEdited || incEdited;
        const teacherEditedAt =
          parseIsoMs(incoming?.teacherEditedAt) > parseIsoMs(prev?.teacherEditedAt)
            ? incoming?.teacherEditedAt
            : prev?.teacherEditedAt || incoming?.teacherEditedAt;
        const latestUpdatedAt =
          parseIsoMs(incoming?.updatedAt) > parseIsoMs(prev?.updatedAt)
            ? incoming?.updatedAt
            : prev?.updatedAt || incoming?.updatedAt;

        const nextMerged = {
          ...loser,
          ...winner,
          id: prev?.id || incoming?.id,
          reviewStatus: finalStatus,
          isApproved: finalIsApproved,
          origin: winner?.origin || loser?.origin,
          grade: winner?.grade || loser?.grade,
          lessonTitle: winner?.lessonTitle || loser?.lessonTitle,
          sourceMaterialId: winner?.sourceMaterialId || loser?.sourceMaterialId,
          analysisVersion: winner?.analysisVersion || loser?.analysisVersion,
          sourceCitation: winner?.sourceCitation || loser?.sourceCitation,
          knowledgeId: winner?.knowledgeId || loser?.knowledgeId,
          ...(editedByTeacher ? { editedByTeacher: true } : {}),
          ...(teacherEditedAt ? { teacherEditedAt } : {}),
          ...(latestUpdatedAt ? { updatedAt: latestUpdatedAt } : {}),
        };

        if (JSON.stringify(nextMerged) !== JSON.stringify(prev)) {
          merged[existingIdx] = nextMerged;
          if (isNew) changed = true;
        }
        return;
      }

      if (!dKey && !idKey) return;
      const idx = merged.length;
      merged.push(incoming);
      if (dKey) indexByDedup.set(dKey, idx);
      if (idKey) indexById.set(idKey, idx);
      if (isNew) changed = true;
    };

    if (existing && Array.isArray(existing.items)) {
      for (const oldItem of existing.items) mergeItem(oldItem, false);
    }
    if (Array.isArray(newItems)) {
      for (const nItem of newItems) mergeItem(nItem, true);
    }

    const trimmed = Number.isFinite(maxItems) && maxItems > 0 ? merged.slice(0, maxItems) : merged;
    const entry: QuestionBankEntry = {
      key,
      grade: params.grade,
      lessonTitle: params.lessonTitle,
      sourceMaterialId: params.sourceMaterialId,
      analysisVersion: params.analysisVersion,
      difficulty: params.difficulty || 'Vừa',
      includeExtensionQuestions: Boolean(params.includeExtensionQuestions),
      bucket: params.bucket,
      items: trimmed,
      createdAt: existing?.createdAt || now,
      updatedAt: changed ? now : existing?.updatedAt || now,
    };

    this.data.questionBank[key] = entry;
    if (changed) {
      this.save();
    }
    return entry;
  }

  getAllQuestionBankEntries(): QuestionBankEntry[] {
    if (!this.data.questionBank) return [];
    return Object.values(this.data.questionBank).filter((e) => e && typeof e === 'object');
  }

  listQuestionBankEntries(filter?: {
    grade?: string;
    lessonTitle?: string;
    sourceMaterialId?: string;
    analysisVersion?: string;
    bucket?: QuestionBankBucket;
  }): QuestionBankEntry[] {
    let entries = this.getAllQuestionBankEntries();
    if (filter?.grade && filter.grade !== 'all') {
      const gNum = String(filter.grade).replace(/[^0-9]/g, '');
      entries = entries.filter((e) => {
        const eNum = String(e.grade || '').replace(/[^0-9]/g, '');
        return eNum === gNum || e.grade === filter.grade;
      });
    }
    if (filter?.lessonTitle && filter.lessonTitle !== 'all') {
      const normLesson = String(filter.lessonTitle).trim().toLowerCase().replace(/\s+/g, ' ');
      entries = entries.filter(
        (e) => String(e.lessonTitle || '').trim().toLowerCase().replace(/\s+/g, ' ') === normLesson
      );
    }
    if (filter?.sourceMaterialId && filter.sourceMaterialId !== 'all') {
      entries = entries.filter((e) => e.sourceMaterialId === filter.sourceMaterialId);
    }
    if (filter?.analysisVersion && filter.analysisVersion !== 'all') {
      entries = entries.filter((e) => String(e.analysisVersion || '').trim() === String(filter.analysisVersion).trim());
    }
    if (filter?.bucket) {
      entries = entries.filter((e) => e.bucket === filter.bucket);
    }
    return entries.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }

  getQuestionBankPool(
    filter: {
      grade?: string;
      lessonTitle?: string;
      sourceMaterialId?: string;
      analysisVersion?: string;
      bucket: QuestionBankBucket;
    },
    getDedupKey: (item: any) => string
  ): any[] {
    const entries = this.listQuestionBankEntries(filter);
    const seen = new Set<string>();
    const out: any[] = [];
    for (const entry of entries) {
      for (const item of entry.items || []) {
        const dKey = String(getDedupKey(item) || '').trim().toLowerCase();
        if (!dKey || seen.has(dKey)) continue;
        seen.add(dKey);
        out.push({
          ...item,
          __bankKey: entry.key,
          __entryGrade: entry.grade,
          __entryLessonTitle: entry.lessonTitle,
          __entrySourceMaterialId: entry.sourceMaterialId,
          __entryAnalysisVersion: entry.analysisVersion,
          grade: item.grade || entry.grade,
          sourceMaterialId: item.sourceMaterialId || entry.sourceMaterialId,
          analysisVersion: item.analysisVersion || entry.analysisVersion,
          lessonTitle: item.lessonTitle || entry.lessonTitle,
        });
      }
    }
    return out;
  }

  addQuestionBankItem(
    params: {
      grade: string;
      lessonTitle: string;
      sourceMaterialId: string;
      analysisVersion: string;
      difficulty?: string;
      includeExtensionQuestions?: boolean;
      bucket: QuestionBankBucket;
    },
    item: any,
    getDedupKey: (item: any) => string
  ): { entry: QuestionBankEntry; added: boolean; duplicate: boolean } {
    const key = this.buildQuestionBankKey(params);
    const existing = this.getQuestionBankEntry(key);
    const dKey = String(getDedupKey(item) || '').trim().toLowerCase();
    const alreadyExists =
      Boolean(existing && dKey) &&
      (existing!.items || []).some((old) => String(getDedupKey(old) || '').trim().toLowerCase() === dKey);
    if (alreadyExists && existing) {
      return { entry: existing, added: false, duplicate: true };
    }
    const entry = this.upsertQuestionBankItems(params, [item], getDedupKey, 10000);
    return { entry, added: true, duplicate: false };
  }

  updateQuestionBankItem(
    key: string,
    itemId: string,
    updatedItem: any
  ): { ok: boolean; entry?: QuestionBankEntry; error?: string } {
    if (!this.data.questionBank || !this.data.questionBank[key]) {
      return { ok: false, error: 'Không tìm thấy nhóm câu hỏi trong kho.' };
    }
    const entry = this.data.questionBank[key];
    const idx = (entry.items || []).findIndex((it) => String(it?.id) === String(itemId));
    if (idx === -1) {
      return { ok: false, error: 'Không tìm thấy câu hỏi cần chỉnh sửa.' };
    }
    const prev = entry.items[idx];
    const now = new Date().toISOString();
    const hasExplicitReviewStatus =
      updatedItem?.reviewStatus === 'approved' ||
      updatedItem?.reviewStatus === 'draft' ||
      updatedItem?.reviewStatus === 'needs_review';
    const hasExplicitIsApproved = typeof updatedItem?.isApproved === 'boolean';
    const nextReviewStatus = hasExplicitReviewStatus
      ? updatedItem.reviewStatus
      : hasExplicitIsApproved
      ? updatedItem.isApproved
        ? 'approved'
        : 'draft'
      : prev?.reviewStatus;
    const nextIsApproved =
      nextReviewStatus === 'approved'
        ? true
        : nextReviewStatus === 'draft' || nextReviewStatus === 'needs_review'
        ? false
        : prev?.isApproved;
    entry.items[idx] = {
      ...prev,
      ...updatedItem,
      id: itemId,
      ...(nextReviewStatus ? { reviewStatus: nextReviewStatus } : {}),
      ...(typeof nextIsApproved === 'boolean' ? { isApproved: nextIsApproved } : {}),
      editedByTeacher: true,
      teacherEditedAt: now,
      updatedAt: now,
    };
    entry.updatedAt = now;
    this.save();
    return { ok: true, entry };
  }

  deleteQuestionBankItem(
    key: string,
    itemId: string
  ): { ok: boolean; remaining: number; error?: string } {
    if (!this.data.questionBank || !this.data.questionBank[key]) {
      return { ok: false, remaining: 0, error: 'Không tìm thấy nhóm câu hỏi trong kho.' };
    }
    const entry = this.data.questionBank[key];
    const before = (entry.items || []).length;
    entry.items = (entry.items || []).filter((it) => String(it?.id) !== String(itemId));
    if (entry.items.length === before) {
      return { ok: false, remaining: before, error: 'Không tìm thấy câu hỏi cần xóa.' };
    }
    entry.updatedAt = new Date().toISOString();
    this.save();
    return { ok: true, remaining: entry.items.length };
  }

  updateMaterialContent(
    id: string,
    patch: {
      grade?: string;
      lessonTitle?: string;
      schoolYear?: string;
      bookSeries?: string;
      documentVersion?: string;
      tags?: string[];
      manualText?: string;
      analysis?: any;
    }
  ): { ok: boolean; material?: any; error?: string } {
    const existing = this.data.materials[id];
    if (!existing) {
      return { ok: false, error: 'Không tìm thấy tài liệu để cập nhật.' };
    }
    const now = new Date().toISOString();
    const updated = {
      ...existing,
      ...(patch.grade ? { grade: patch.grade } : {}),
      ...(patch.lessonTitle ? { lessonTitle: patch.lessonTitle } : {}),
      ...(patch.schoolYear !== undefined ? { schoolYear: patch.schoolYear } : {}),
      ...(patch.bookSeries !== undefined ? { bookSeries: patch.bookSeries } : {}),
      ...(patch.documentVersion !== undefined ? { documentVersion: patch.documentVersion } : {}),
      ...(Array.isArray(patch.tags) ? { tags: patch.tags } : {}),
      ...(patch.manualText !== undefined ? { manualText: patch.manualText } : {}),
      ...(patch.analysis ? { analysis: { ...existing.analysis, ...patch.analysis } } : {}),
      updatedAt: now,
    };
    this.data.materials[id] = updated;
    this.rebuildContentHashIndex();
    this.save();
    return { ok: true, material: updated };
  }

  exportLibraryBackup() {
    return {
      schemaVersion: '1.0.0',
      exportedAt: new Date().toISOString(),
      note: 'Bản sao lưu chỉ chứa Kho học liệu (materials) và Ngân hàng câu hỏi (questionBank). Không chứa hoặc ảnh hưởng đến bài nộp học sinh.',
      materials: this.getAllMaterials(),
      questionBank: this.getAllQuestionBankEntries(),
    };
  }

  restoreLibraryBackup(
    backup: { materials?: any[]; questionBank?: QuestionBankEntry[] },
    getDedupKey: (bucket: QuestionBankBucket, item: any) => string
  ): {
    materialsAdded: number;
    materialsMerged: number;
    bankItemsAdded: number;
    bankItemsSkippedDuplicate: number;
  } {
    let materialsAdded = 0;
    let materialsMerged = 0;
    let bankItemsAdded = 0;
    let bankItemsSkippedDuplicate = 0;

    if (Array.isArray(backup?.materials)) {
      for (const mat of backup.materials) {
        if (!mat || !mat.id || !mat.grade || !mat.lessonTitle) continue;
        if (!this.data.materials[mat.id]) {
          this.data.materials[mat.id] = {
            ...mat,
            updatedAt: mat.updatedAt || new Date().toISOString(),
          };
          materialsAdded++;
        } else {
          // Safe merge: keep existing if it is newer or confirmed while incoming isn't
          const cur = this.data.materials[mat.id];
          const curTs = new Date(cur.updatedAt || cur.createdAt || 0).getTime();
          const incTs = new Date(mat.updatedAt || mat.createdAt || 0).getTime();
          if (incTs > curTs || (!cur?.analysis?.isConfirmedByTeacher && mat?.analysis?.isConfirmedByTeacher)) {
            this.data.materials[mat.id] = { ...cur, ...mat, updatedAt: new Date().toISOString() };
            materialsMerged++;
          }
        }
      }
      this.rebuildContentHashIndex();
    }

    if (Array.isArray(backup?.questionBank)) {
      for (const entry of backup.questionBank) {
        if (!entry || !entry.bucket || !Array.isArray(entry.items)) continue;
        const params = {
          grade: String(entry.grade || 'Lớp 3'),
          lessonTitle: String(entry.lessonTitle || 'Bài học Tin học'),
          sourceMaterialId: String(entry.sourceMaterialId || 'library-manual'),
          analysisVersion: String(entry.analysisVersion || 'v1'),
          difficulty: String(entry.difficulty || 'Vừa'),
          includeExtensionQuestions: Boolean(entry.includeExtensionQuestions),
          bucket: entry.bucket,
        };
        for (const item of entry.items) {
          const res = this.addQuestionBankItem(params, item, (it) => getDedupKey(entry.bucket, it));
          if (res.added) bankItemsAdded++;
          else bankItemsSkippedDuplicate++;
        }
      }
    }

    this.save();
    return { materialsAdded, materialsMerged, bankItemsAdded, bankItemsSkippedDuplicate };
  }

  getQuestionBankSummary(
    sourceMaterialId: string,
    analysisVersion?: string,
    includeExtensionQuestions?: boolean,
    difficulty?: string
  ): Record<QuestionBankBucket, number> {
    const counts: Record<QuestionBankBucket, number> = {
      questions: 0,
      memoryPairs: 0,
      matchingPairs: 0,
      sequenceItems: 0,
      crosswordItems: 0,
      worksheetExercises: 0,
    };
    if (!this.data.questionBank || !sourceMaterialId) return counts;
    const normDiff = difficulty ? String(difficulty).trim().toLowerCase() : null;
    for (const entry of Object.values(this.data.questionBank)) {
      if (!entry || entry.sourceMaterialId !== sourceMaterialId) continue;
      if (analysisVersion && entry.analysisVersion !== analysisVersion) continue;
      if (
        typeof includeExtensionQuestions === 'boolean' &&
        entry.includeExtensionQuestions !== includeExtensionQuestions
      ) {
        continue;
      }
      if (normDiff && String(entry.difficulty || '').trim().toLowerCase() !== normDiff) continue;
      const bucket = entry.bucket;
      if (bucket in counts) {
        counts[bucket] = Math.max(counts[bucket], Array.isArray(entry.items) ? entry.items.length : 0);
      }
    }
    return counts;
  }

  clearQuestionBankForMaterial(sourceMaterialId: string, persist = true): number {
    if (!this.data.questionBank || !sourceMaterialId) return 0;
    let removed = 0;
    for (const [key, entry] of Object.entries(this.data.questionBank)) {
      if (entry?.sourceMaterialId === sourceMaterialId) {
        delete this.data.questionBank[key];
        removed++;
      }
    }
    if (removed > 0 && persist) {
      this.save();
    }
    return removed;
  }

  // --- App Public URL Config (stored locally on server, separate from Firestore schemas) ---
  getPublicAppConfig(): { publicAppUrl?: string; updatedAt?: string; verifiedAt?: string } {
    return this.data.appConfig && typeof this.data.appConfig === 'object'
      ? { ...this.data.appConfig }
      : {};
  }

  setPublicAppConfig(publicAppUrl: string, verifiedAt?: string) {
    const now = new Date().toISOString();
    this.data.appConfig = {
      publicAppUrl,
      updatedAt: now,
      verifiedAt: verifiedAt || now,
    };
    this.save();
    return { ...this.data.appConfig };
  }

  clearPublicAppConfig() {
    this.data.appConfig = {};
    this.save();
  }

  // --- Durable Worksheet Generation Jobs (resumable across errors & browser reloads) ---
  private pruneStaleWorksheetJobs() {
    if (!this.data.worksheetJobs) return;
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    const entries = Object.entries(this.data.worksheetJobs);
    for (const [id, job] of entries) {
      const ts = new Date(job?.updatedAt || job?.createdAt || 0).getTime();
      if (!Number.isFinite(ts) || ts < cutoff) {
        delete this.data.worksheetJobs[id];
      }
    }
    const remaining = Object.entries(this.data.worksheetJobs);
    if (remaining.length > 30) {
      remaining
        .sort((a, b) => new Date(a[1].updatedAt).getTime() - new Date(b[1].updatedAt).getTime())
        .slice(0, remaining.length - 30)
        .forEach(([id]) => delete this.data.worksheetJobs![id]);
    }
  }

  saveWorksheetJob(job: WorksheetGenerationJob) {
    if (!job || !job.id) return;
    if (!this.data.worksheetJobs) this.data.worksheetJobs = {};
    this.pruneStaleWorksheetJobs();
    job.updatedAt = new Date().toISOString();
    this.data.worksheetJobs[job.id] = job;
    this.save();
  }

  getWorksheetJob(jobId: string): WorksheetGenerationJob | null {
    if (!jobId || !this.data.worksheetJobs) return null;
    return this.data.worksheetJobs[jobId] || null;
  }

  deleteWorksheetJob(jobId: string) {
    if (!jobId || !this.data.worksheetJobs || !this.data.worksheetJobs[jobId]) return;
    delete this.data.worksheetJobs[jobId];
    this.save();
  }

  getAllWorksheetJobs(): WorksheetGenerationJob[] {
    if (!this.data.worksheetJobs) return [];
    return Object.values(this.data.worksheetJobs).filter((j) => j && typeof j === 'object');
  }

  // --- Durable Game Generation Jobs (resumable across errors, reloads & serverless cold starts) ---
  private pruneStaleGameJobs() {
    if (!this.data.gameJobs) return;
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const [id, job] of Object.entries(this.data.gameJobs)) {
      const ts = new Date(job?.updatedAt || job?.createdAt || 0).getTime();
      if (!Number.isFinite(ts) || ts < cutoff) {
        delete this.data.gameJobs[id];
      }
    }
    const remaining = Object.entries(this.data.gameJobs);
    if (remaining.length > 30) {
      remaining
        .sort((a, b) => new Date(a[1].updatedAt).getTime() - new Date(b[1].updatedAt).getTime())
        .slice(0, remaining.length - 30)
        .forEach(([id]) => delete this.data.gameJobs![id]);
    }
  }

  saveGameJob(job: GameGenerationJob) {
    if (!job || !job.id) return;
    if (!this.data.gameJobs) this.data.gameJobs = {};
    this.pruneStaleGameJobs();
    job.updatedAt = new Date().toISOString();
    this.data.gameJobs[job.id] = job;
    this.save();
  }

  getGameJob(jobId: string): GameGenerationJob | null {
    if (!jobId || !this.data.gameJobs) return null;
    return this.data.gameJobs[jobId] || null;
  }

  deleteGameJob(jobId: string) {
    if (!jobId || !this.data.gameJobs || !this.data.gameJobs[jobId]) return;
    delete this.data.gameJobs[jobId];
    this.save();
  }

  getAllGameJobs(): GameGenerationJob[] {
    if (!this.data.gameJobs) return [];
    return Object.values(this.data.gameJobs).filter((j) => j && typeof j === 'object');
  }

  // --- Durable Material Analysis Jobs (chunked, single-node lock + stale recovery) ---
  // Note: Local JSON / /tmp storage is NOT distributed across multiple Vercel serverless instances.
  private pruneStaleMaterialJobs() {
    if (!this.data.materialAnalysisJobs) return;
    const now = Date.now();
    const cutoff = now - 12 * 60 * 60 * 1000;
    for (const [id, job] of Object.entries(this.data.materialAnalysisJobs)) {
      const lockExp = job?.activeLock?.expiresAt ? new Date(job.activeLock.expiresAt).getTime() : 0;
      if (lockExp > now) continue; // Never prune a job with an active unexpired lock
      const ts = new Date(job?.updatedAt || job?.createdAt || 0).getTime();
      if (!Number.isFinite(ts) || ts < cutoff) {
        delete this.data.materialAnalysisJobs[id];
      }
    }
    const remaining = Object.entries(this.data.materialAnalysisJobs);
    if (remaining.length > 15) {
      remaining
        .sort((a, b) => new Date(a[1].updatedAt).getTime() - new Date(b[1].updatedAt).getTime())
        .slice(0, remaining.length - 15)
        .forEach(([id, j]) => {
          const lockExp = j?.activeLock?.expiresAt ? new Date(j.activeLock.expiresAt).getTime() : 0;
          if (lockExp <= now) delete this.data.materialAnalysisJobs![id];
        });
    }
  }

  saveMaterialAnalysisJob(job: MaterialAnalysisJob) {
    if (!job || !job.id) return;
    if (!this.data.materialAnalysisJobs) this.data.materialAnalysisJobs = {};
    this.pruneStaleMaterialJobs();
    job.updatedAt = new Date().toISOString();
    this.data.materialAnalysisJobs[job.id] = job;
    this.save();
  }

  getMaterialAnalysisJob(jobId: string): MaterialAnalysisJob | null {
    if (!jobId || !this.data.materialAnalysisJobs) return null;
    return this.data.materialAnalysisJobs[jobId] || null;
  }

  reclaimExpiredRunningChunks(jobId: string): { reclaimed: number; job: MaterialAnalysisJob | null } {
    const job = this.getMaterialAnalysisJob(jobId);
    if (!job || job.status === 'cancelled' || job.status === 'completed') {
      return { reclaimed: 0, job };
    }
    const now = Date.now();
    let reclaimed = 0;

    if (job.activeLock) {
      const exp = new Date(job.activeLock.expiresAt || 0).getTime();
      if (!Number.isFinite(exp) || exp <= now) {
        job.activeLock = null;
      }
    }

    for (const chunk of job.chunks || []) {
      if (chunk.status === 'running') {
        const exp = chunk.lockExpiresAt ? new Date(chunk.lockExpiresAt).getTime() : 0;
        const staleFallback = !chunk.lockExpiresAt && now - new Date(job.updatedAt || 0).getTime() > 65_000;
        if ((Number.isFinite(exp) && exp <= now) || staleFallback) {
          chunk.status = 'pending';
          chunk.lockToken = undefined;
          chunk.lockExpiresAt = undefined;
          if (!chunk.lastError) {
            chunk.lastError = 'Tác vụ trước bị gián đoạn (hết hạn khóa). Sẵn sàng tiếp tục xử lý phần này.';
          }
          reclaimed++;
        }
      }
      if (Array.isArray(chunk.regionParts)) {
        for (const rp of chunk.regionParts) {
          if (rp.status === 'running' && chunk.status !== 'running') {
            rp.status = 'pending';
          }
        }
      }
    }

    if (reclaimed > 0) {
      if (job.status === 'running') {
        job.status = job.chunks.some((c) => c.status === 'failed') ? 'paused_error' : 'pending';
      }
      this.saveMaterialAnalysisJob(job);
    }
    return { reclaimed, job };
  }

  tryAcquireMaterialChunkLock(
    jobId: string,
    requestedChunkIndex: number,
    leaseMs = 65_000
  ): {
    ok: boolean;
    reason?: 'not_found' | 'cancelled' | 'done' | 'locked';
    lockToken?: string;
    chunkIndex?: number;
    reclaimedStale?: boolean;
    job?: MaterialAnalysisJob;
  } {
    const { reclaimed, job } = this.reclaimExpiredRunningChunks(jobId);
    if (!job) return { ok: false, reason: 'not_found' };
    if (job.status === 'cancelled') return { ok: false, reason: 'cancelled', job };

    const now = Date.now();
    if (job.activeLock) {
      const exp = new Date(job.activeLock.expiresAt || 0).getTime();
      if (Number.isFinite(exp) && exp > now) {
        return { ok: false, reason: 'locked', job };
      }
      job.activeLock = null;
    }

    const targetChunk =
      requestedChunkIndex >= 0
        ? job.chunks.find((c) => c.index === requestedChunkIndex && c.status !== 'completed')
        : job.chunks.find((c) => c.status === 'failed') || job.chunks.find((c) => c.status === 'pending');

    if (!targetChunk) {
      return { ok: false, reason: 'done', job };
    }

    if (targetChunk.status === 'running') {
      const exp = targetChunk.lockExpiresAt ? new Date(targetChunk.lockExpiresAt).getTime() : 0;
      if (Number.isFinite(exp) && exp > now) {
        return { ok: false, reason: 'locked', job };
      }
    }

    const lockToken = `lk-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const acquiredIso = new Date(now).toISOString();
    const expiresIso = new Date(now + leaseMs).toISOString();

    targetChunk.status = 'running';
    targetChunk.attempts = (targetChunk.attempts || 0) + 1;
    targetChunk.lastAttemptAt = acquiredIso;
    targetChunk.lockToken = lockToken;
    targetChunk.lockExpiresAt = expiresIso;

    job.status = 'running';
    job.lastError = undefined;
    job.failedStage = undefined;
    job.activeLock = {
      token: lockToken,
      chunkIndex: targetChunk.index,
      acquiredAt: acquiredIso,
      expiresAt: expiresIso,
    };

    this.saveMaterialAnalysisJob(job);
    return {
      ok: true,
      lockToken,
      chunkIndex: targetChunk.index,
      reclaimedStale: reclaimed > 0,
      job,
    };
  }

  releaseAndUpdateMaterialChunk(
    jobId: string,
    chunkIndex: number,
    lockToken: string,
    updater: (job: MaterialAnalysisJob, chunk: MaterialAnalysisJob['chunks'][number]) => void,
    options?: { keepLock?: boolean }
  ): { applied: boolean; reason?: 'not_found' | 'cancelled' | 'lock_lost'; job: MaterialAnalysisJob | null } {
    const job = this.getMaterialAnalysisJob(jobId);
    if (!job) return { applied: false, reason: 'not_found', job: null };
    if (job.status === 'cancelled') {
      // Never allow late/stale workers to overwrite a cancelled job!
      return { applied: false, reason: 'cancelled', job };
    }
    const chunk = job.chunks.find((c) => c.index === chunkIndex);
    if (!chunk) return { applied: false, reason: 'not_found', job };

    if (chunk.lockToken && chunk.lockToken !== lockToken) {
      return { applied: false, reason: 'lock_lost', job };
    }

    updater(job, chunk);

    if (!options?.keepLock) {
      chunk.lockToken = undefined;
      chunk.lockExpiresAt = undefined;
      if (job.activeLock?.token === lockToken) {
        job.activeLock = null;
      }
    } else {
      // Extend lease slightly while saving intermediate region progress
      const extIso = new Date(Date.now() + 65_000).toISOString();
      chunk.lockExpiresAt = extIso;
      if (job.activeLock?.token === lockToken) {
        job.activeLock.expiresAt = extIso;
      }
    }

    this.saveMaterialAnalysisJob(job);
    return { applied: true, job };
  }

  cancelMaterialAnalysisJobAtomic(jobId: string): MaterialAnalysisJob | null {
    const job = this.getMaterialAnalysisJob(jobId);
    if (!job) return null;
    if (job.status === 'completed') return job;
    job.status = 'cancelled';
    job.cancelRequestedAt = new Date().toISOString();
    job.activeLock = null;
    for (const c of job.chunks || []) {
      if (c.status === 'running') c.status = 'pending';
      c.lockToken = undefined;
      c.lockExpiresAt = undefined;
      c.images = [];
      c.fallbackRawPdfBase64 = undefined;
      if (Array.isArray(c.regionParts)) {
        c.regionParts.forEach((rp) => {
          rp.data = '';
          if (rp.status === 'running') rp.status = 'pending';
        });
      }
    }
    this.saveMaterialAnalysisJob(job);
    return job;
  }

  deleteMaterialAnalysisJob(jobId: string) {
    if (!jobId || !this.data.materialAnalysisJobs || !this.data.materialAnalysisJobs[jobId]) return;
    delete this.data.materialAnalysisJobs[jobId];
    this.save();
  }

  /**
   * Safely rehydrates a compact Firestore-backed material analysis job snapshot
   * after a serverless cold start. Never overwrites chunks already completed on server.
   */
  rehydrateMaterialAnalysisJobSnapshot(snapshot: any): MaterialAnalysisJob | null {
    if (!snapshot || typeof snapshot !== 'object' || !snapshot.id || !Array.isArray(snapshot.chunks)) {
      return null;
    }
    const existing = this.getMaterialAnalysisJob(String(snapshot.id));
    if (existing) {
      // Only fill missing chunk text results if server had not completed them yet
      let changed = false;
      for (const sc of snapshot.chunks) {
        const local = existing.chunks.find((c) => c.index === Number(sc?.index));
        if (local && local.status !== 'completed' && sc?.status === 'completed' && sc?.result) {
          local.status = 'completed';
          local.result = sc.result;
          local.origin = sc.origin === 'teacher_manual' ? 'teacher_manual' : 'ai';
          local.teacherNote = sc.teacherNote ? String(sc.teacherNote) : undefined;
          local.editedAt = sc.editedAt ? String(sc.editedAt) : undefined;
          local.modelUsed = sc.modelUsed ? String(sc.modelUsed) : local.modelUsed;
          local.lastError = undefined;
          changed = true;
        }
      }
      if (changed) this.saveMaterialAnalysisJob(existing);
      return existing;
    }

    const nowIso = new Date().toISOString();
    const rehydrated: MaterialAnalysisJob = {
      id: String(snapshot.id),
      grade: String(snapshot.grade || 'Lớp 3'),
      lessonTitle: String(snapshot.lessonTitle || 'Bài học Tin học'),
      schoolYear: String(snapshot.schoolYear || getSchoolYear(snapshot.createdAt)),
      sourceType: snapshot.sourceType === 'manual' ? 'manual' : 'upload',
      contentHash: String(snapshot.contentHash || `rehydrated-${snapshot.id}`),
      forcePdfOcr: Boolean(snapshot.forcePdfOcr),
      extractionMethod: snapshot.extractionMethod || 'hybrid_pdf',
      totalPages: Math.max(1, Number(snapshot.totalPages || 1)),
      isScannedPdf: Boolean(snapshot.isScannedPdf),
      ocrPages: Array.isArray(snapshot.ocrPages) ? snapshot.ocrPages.map(Number).filter(Number.isFinite) : [],
      processedFiles: Array.isArray(snapshot.processedFiles) ? snapshot.processedFiles : [],
      combinedText: String(snapshot.combinedText || ''),
      warnings: Array.isArray(snapshot.warnings) ? snapshot.warnings.map(String) : [],
      status:
        snapshot.status === 'completed' ||
        snapshot.status === 'cancelled' ||
        snapshot.status === 'paused_service' ||
        snapshot.status === 'paused_error'
          ? snapshot.status
          : 'paused_error',
      failedStage: snapshot.failedStage,
      lastError: snapshot.lastError ? String(snapshot.lastError) : undefined,
      lastErrorStatus: typeof snapshot.lastErrorStatus === 'number' ? snapshot.lastErrorStatus : undefined,
      lastErrorRetryable: typeof snapshot.lastErrorRetryable === 'boolean' ? snapshot.lastErrorRetryable : undefined,
      quotaKind: snapshot.quotaKind,
      retrySource: snapshot.retrySource,
      quotaMetric: snapshot.quotaMetric ? String(snapshot.quotaMetric) : undefined,
      retryAfterMs: typeof snapshot.retryAfterMs === 'number' ? snapshot.retryAfterMs : undefined,
      nextRetryAt: snapshot.nextRetryAt ? String(snapshot.nextRetryAt) : undefined,
      pausedReason: snapshot.pausedReason,
      chunks: snapshot.chunks.map((c: any, idx: number) => ({
        index: typeof c?.index === 'number' ? c.index : idx,
        label: String(c?.label || `Phần ${idx + 1}`),
        pageNumbers: Array.isArray(c?.pageNumbers) ? c.pageNumbers.map(Number).filter(Number.isFinite) : [],
        text: String(c?.text || ''),
        images: [],
        status: c?.status === 'completed' ? 'completed' : c?.status === 'failed' ? 'failed' : 'pending',
        attempts: Number(c?.attempts || 0),
        adaptiveStage: Number(c?.adaptiveStage || 0),
        lastError: c?.lastError ? String(c.lastError) : undefined,
        lastErrorStatus: typeof c?.lastErrorStatus === 'number' ? c.lastErrorStatus : undefined,
        durationMs: typeof c?.durationMs === 'number' ? c.durationMs : undefined,
        modelUsed: c?.modelUsed ? String(c.modelUsed) : undefined,
        origin: c?.origin === 'teacher_manual' ? 'teacher_manual' : c?.status === 'completed' ? 'ai' : undefined,
        teacherNote: c?.teacherNote ? String(c.teacherNote) : undefined,
        editedAt: c?.editedAt ? String(c.editedAt) : undefined,
        result: c?.result && typeof c.result === 'object' ? c.result : undefined,
      })),
      activeLock: null,
      extractionDurationMs: Number(snapshot.extractionDurationMs || 0),
      totalDurationMs: Number(snapshot.totalDurationMs || 0),
      materialId: snapshot.materialId ? String(snapshot.materialId) : undefined,
      createdAt: snapshot.createdAt ? String(snapshot.createdAt) : nowIso,
      updatedAt: nowIso,
    };
    this.saveMaterialAnalysisJob(rehydrated);
    return rehydrated;
  }
}

export const serverStorage = new ServerStorage();
