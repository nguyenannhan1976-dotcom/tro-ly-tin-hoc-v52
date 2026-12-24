import { getSchoolYear } from '../utils/schoolYear';
import { fetchWithTeacherAuth } from '../utils/authToken';
import { getGameDataBucket } from '../utils/gameMeta';
import {
  buildGameFromLibraryItems,
  buildWorksheetFromLibraryItems,
  getLibraryItemDedupKey,
  isLibraryItemApprovedByTeacher,
  normalizeGradeValue,
  normalizeTextKey,
} from '../utils/libraryCodec';
import type {
  GameItem,
  GameType,
  GradeLevel,
  LessonMaterial,
  LibraryQuestionBankEntry,
  LibraryQuestionBucket,
  LibraryReviewStatus,
  Worksheet,
  WorksheetExercise,
} from '../types';
import {
  CloudErrorCode,
  CloudWriteResult,
  enqueuePendingCloudSync,
  getPendingCloudSyncQueue,
  listAllMaterialsFromCloudStrict,
  listQuestionBankFromCloudStrict,
  listTeacherGamesFromCloudStrict,
  listTeacherWorksheetsFromCloudStrict,
  mergeQuestionBankItemSafe,
  removePendingCloudSync,
  retryPendingCloudSyncQueue,
  saveGameToCloud,
  saveMaterialToCloudStrict,
  saveQuestionBankEntryToCloudStrict,
  saveWorksheetToCloud,
  syncLibraryToCloud,
} from './firestoreSyncService';
import { MaterialService } from './materialService';

const LIBRARY_UPDATED_EVENT = 'library-updated';

export function emitLibraryUpdated(detail?: { reason?: string }): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(LIBRARY_UPDATED_EVENT, { detail }));
  }
}

export function onLibraryUpdated(callback: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const handler = () => callback();
  window.addEventListener(LIBRARY_UPDATED_EVENT, handler);
  return () => window.removeEventListener(LIBRARY_UPDATED_EVENT, handler);
}

export interface FlattenedBankItem {
  bankKey: string;
  bucket: LibraryQuestionBucket;
  grade: string;
  lessonTitle: string;
  sourceMaterialId: string;
  analysisVersion: string;
  difficulty: string;
  reviewStatus: LibraryReviewStatus;
  item: any;
}

export interface SourceStatusReport {
  serverOk: boolean;
  serverError?: string;
  serverStatus?: number;
  serverErrorKind?: 'auth_error' | 'network_error' | 'server_error';
  serverCount: number;
  cloudOk: boolean;
  cloudError?: string;
  cloudCode?: CloudErrorCode;
  cloudCount: number;
  pendingSyncCount: number;
  isTrulyEmpty: boolean;
  partialFromCloudOnly: boolean;
}

export interface QuestionBankListResponse {
  success: boolean;
  entries: LibraryQuestionBankEntry[];
  items: FlattenedBankItem[];
  bucketCounts: Record<LibraryQuestionBucket, number>;
  totalItems: number;
  geminiCallsUsed: number;
  sourceStatus?: SourceStatusReport;
}

export interface MergedMaterialsResponse {
  materials: LessonMaterial[];
  sourceStatus: SourceStatusReport;
}

export interface RecoverySourceCounts {
  cloudMaterials: number;
  cloudBankItems: number;
  serverMaterials: number;
  serverBankItems: number;
  pausedWorksheetJobs: number;
  pausedWorksheetItems: number;
  pausedGameJobs: number;
  pausedGameItems: number;
  browserAnalysisSnapshots: number;
  existingWorksheets: number;
  worksheetExtractedItems: number;
  existingGames: number;
  gameExtractedItems: number;
}

export interface RecoveryPreview {
  scannedAt: string;
  sources: RecoverySourceCounts;
  sourceErrors: string[];
  materialsToMerge: LessonMaterial[];
  entriesToMerge: LibraryQuestionBankEntry[];
  totalNewOrUpdatedItems: number;
  needsReviewCount: number;
  byGrade: Record<string, number>;
  byBucket: Record<LibraryQuestionBucket, number>;
  byLesson: Array<{ grade: string; lessonTitle: string; count: number; needsReview: number }>;
  geminiCallsUsed: number;
}

export interface RecoveryCommitResult {
  materialsMerged: number;
  materialsFailed: number;
  bankItemsProcessed: number;
  bankEntriesSynced: number;
  bankEntriesFailed: number;
  pendingQueued: number;
  errors: string[];
  geminiCallsUsed: number;
}

function emptyBucketCounts(): Record<LibraryQuestionBucket, number> {
  return {
    questions: 0,
    matchingPairs: 0,
    sequenceItems: 0,
    crosswordItems: 0,
    memoryPairs: 0,
    worksheetExercises: 0,
  };
}

function inferReviewStatus(item: any): LibraryReviewStatus {
  if (isLibraryItemApprovedByTeacher(item)) return 'approved';
  const rs = String(item?.reviewStatus || '').trim();
  if (rs === 'needs_review') return 'needs_review';
  if (rs === 'draft') return 'draft';
  if (!item?.sourceMaterialId && !item?.sourceCitation) {
    return 'needs_review';
  }
  return 'draft';
}

function buildStableBankKey(params: {
  grade: string;
  lessonTitle: string;
  sourceMaterialId: string;
  analysisVersion: string;
  difficulty?: string;
  includeExtensionQuestions?: boolean;
  bucket: LibraryQuestionBucket;
}): string {
  const normGrade = String(params.grade || '').trim().toLowerCase();
  const normLesson = String(params.lessonTitle || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const normDiff = String(params.difficulty || 'Vừa').trim().toLowerCase();
  const extFlag = params.includeExtensionQuestions ? '1' : '0';
  return `${normGrade}|${normLesson}|${params.sourceMaterialId}|${params.analysisVersion}|${normDiff}|ext=${extFlag}|bucket=${params.bucket}`;
}

export function mergeMaterialsLists(serverList: LessonMaterial[], cloudList: LessonMaterial[]): LessonMaterial[] {
  const map = new Map<string, LessonMaterial>();

  const chooseBetter = (a: LessonMaterial, b: LessonMaterial): LessonMaterial => {
    const aConf = Boolean(a.analysis?.isConfirmedByTeacher);
    const bConf = Boolean(b.analysis?.isConfirmedByTeacher);
    if (aConf !== bConf) return aConf ? a : b;
    const aFrames =
      (a.analysis?.coreKnowledge?.length || 0) +
      (a.analysis?.learningOutcomes?.length || 0) +
      (a.analysis?.questionThemes?.length || 0);
    const bFrames =
      (b.analysis?.coreKnowledge?.length || 0) +
      (b.analysis?.learningOutcomes?.length || 0) +
      (b.analysis?.questionThemes?.length || 0);
    const aTs = String(a.updatedAt || '');
    const bTs = String(b.updatedAt || '');
    if (aFrames > 0 && bFrames === 0) return a;
    if (bFrames > 0 && aFrames === 0) return b;
    if (bTs > aTs) {
      return {
        ...a,
        ...b,
        files: b.files && b.files.length > 0 ? b.files : a.files,
        analysis: b.analysis || a.analysis,
      };
    }
    return {
      ...b,
      ...a,
      files: a.files && a.files.length > 0 ? a.files : b.files,
      analysis: a.analysis || b.analysis,
    };
  };

  for (const m of [...cloudList, ...serverList]) {
    if (!m || !m.id) continue;
    const existing = map.get(m.id);
    map.set(m.id, existing ? chooseBetter(existing, m) : m);
  }

  return Array.from(map.values()).sort((a, b) =>
    String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
  );
}

export function mergeQuestionBankEntries(
  serverEntries: LibraryQuestionBankEntry[],
  cloudEntries: LibraryQuestionBankEntry[]
): LibraryQuestionBankEntry[] {
  const byKey = new Map<string, LibraryQuestionBankEntry>();

  const mergeItems = (bucket: LibraryQuestionBucket, base: any[], incoming: any[]): any[] => {
    const out: any[] = [];
    const byId = new Map<string, number>();
    const byDedup = new Map<string, number>();

    const upsert = (it: any) => {
      if (!it || typeof it !== 'object') return;
      const idKey = it.id ? String(it.id).trim() : '';
      const dKey = getLibraryItemDedupKey(bucket, it);
      const idx =
        (idKey && byId.has(idKey) ? byId.get(idKey) : undefined) ??
        (dKey && byDedup.has(dKey) ? byDedup.get(dKey) : undefined);

      if (idx !== undefined) {
        const merged = mergeQuestionBankItemSafe(out[idx], it);
        out[idx] = {
          ...merged,
          reviewStatus: inferReviewStatus(merged),
        };
        return;
      }

      if (!idKey && !dKey) return;
      const newIdx = out.length;
      const rs = inferReviewStatus(it);
      out.push({
        ...it,
        reviewStatus: rs,
        isApproved: rs === 'approved',
      });
      if (idKey) byId.set(idKey, newIdx);
      if (dKey) byDedup.set(dKey, newIdx);
    };

    for (const b of base) upsert(b);
    for (const inc of incoming) upsert(inc);
    return out;
  };

  for (const entry of [...cloudEntries, ...serverEntries]) {
    if (!entry || !entry.key) continue;
    const prev = byKey.get(entry.key);
    if (!prev) {
      byKey.set(entry.key, {
        ...entry,
        items: mergeItems(entry.bucket, [], Array.isArray(entry.items) ? entry.items : []),
      });
    } else {
      const updatedAt =
        String(entry.updatedAt || '') > String(prev.updatedAt || '') ? entry.updatedAt : prev.updatedAt;
      byKey.set(entry.key, {
        ...prev,
        ...entry,
        items: mergeItems(prev.bucket, prev.items || [], Array.isArray(entry.items) ? entry.items : []),
        updatedAt,
      });
    }
  }

  return Array.from(byKey.values()).sort((a, b) =>
    String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
  );
}

function flattenAndFilterEntries(
  entries: LibraryQuestionBankEntry[],
  filter?: {
    grade?: string;
    lessonTitle?: string;
    sourceMaterialId?: string;
    bucket?: LibraryQuestionBucket;
    cognitiveLevel?: string;
    reviewStatus?: LibraryReviewStatus | 'all';
    documentVersion?: string;
    analysisVersion?: string;
    search?: string;
  }
): { items: FlattenedBankItem[]; bucketCounts: Record<LibraryQuestionBucket, number> } {
  const bucketCounts = emptyBucketCounts();
  const items: FlattenedBankItem[] = [];
  const normLessonFilter =
    filter?.lessonTitle && filter.lessonTitle !== 'all' ? normalizeTextKey(filter.lessonTitle) : '';
  const normSearch = filter?.search ? normalizeTextKey(filter.search) : '';
  const gradeNumFilter =
    filter?.grade && filter.grade !== 'all' ? String(filter.grade).replace(/[^0-9]/g, '') : '';
  const versionFilter = filter?.analysisVersion || filter?.documentVersion;

  for (const e of entries) {
    if (gradeNumFilter) {
      const eNum = String(e.grade || '').replace(/[^0-9]/g, '');
      if (eNum !== gradeNumFilter && e.grade !== filter?.grade) continue;
    }
    if (normLessonFilter && normalizeTextKey(e.lessonTitle) !== normLessonFilter) continue;
    if (filter?.sourceMaterialId && filter.sourceMaterialId !== 'all' && e.sourceMaterialId !== filter.sourceMaterialId) {
      continue;
    }
    if (versionFilter && versionFilter !== 'all' && String(e.analysisVersion || '').trim() !== String(versionFilter).trim()) {
      continue;
    }
    if (filter?.bucket && e.bucket !== filter.bucket) continue;

    for (const it of e.items || []) {
      const rs = inferReviewStatus(it);
      if (filter?.reviewStatus && filter.reviewStatus !== 'all' && rs !== filter.reviewStatus) continue;
      if (
        filter?.cognitiveLevel &&
        filter.cognitiveLevel !== 'all' &&
        String(it?.cognitiveLevel || '') !== filter.cognitiveLevel
      ) {
        continue;
      }
      if (normSearch) {
        const hay = normalizeTextKey(
          [
            e.lessonTitle,
            e.grade,
            it?.question,
            it?.questionText,
            it?.content,
            it?.prompt,
            it?.leftText,
            it?.rightText,
            it?.answer,
            it?.displayAnswer,
            it?.clue,
            it?.sourceCitation,
          ]
            .filter(Boolean)
            .join(' ')
        );
        if (!hay.includes(normSearch)) continue;
      }
      bucketCounts[e.bucket] = (bucketCounts[e.bucket] || 0) + 1;
      items.push({
        bankKey: e.key,
        bucket: e.bucket,
        grade: e.grade,
        lessonTitle: e.lessonTitle,
        sourceMaterialId: e.sourceMaterialId,
        analysisVersion: e.analysisVersion,
        difficulty: e.difficulty,
        reviewStatus: rs,
        item: {
          ...it,
          grade: it?.grade || e.grade,
          lessonTitle: it?.lessonTitle || e.lessonTitle,
          sourceMaterialId: it?.sourceMaterialId || e.sourceMaterialId,
          analysisVersion: it?.analysisVersion || e.analysisVersion,
          __entryGrade: e.grade,
          __entryLessonTitle: e.lessonTitle,
          __entrySourceMaterialId: e.sourceMaterialId,
          __entryAnalysisVersion: e.analysisVersion,
          reviewStatus: rs,
          isApproved: rs === 'approved',
        },
      });
    }
  }
  return { items, bucketCounts };
}

async function authFetchJson<T = any>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetchWithTeacherAuth(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err: any = new Error(data?.error || `Yêu cầu thất bại (HTTP ${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data as T;
}

function classifyServerError(err: any): {
  status?: number;
  kind: 'auth_error' | 'network_error' | 'server_error';
  message: string;
} {
  const status = Number(err?.status || 0);
  const message = String(err?.message || 'Không thể kết nối máy chủ.');
  const kind: 'auth_error' | 'network_error' | 'server_error' =
    status === 401 || status === 403 || message.toLowerCase().includes('đăng nhập')
      ? 'auth_error'
      : status >= 500
      ? 'server_error'
      : 'network_error';
  return { status: status || undefined, kind, message };
}

function readBrowserJsonKey(key: string): any | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export class LibraryService {
  /** Always fetch Server AND Cloud Firestore in parallel and merge (never stop at HTTP 200 []). */
  static async listMaterialsMerged(filter?: {
    grade?: string;
    lessonTitle?: string;
  }): Promise<MergedMaterialsResponse> {
    const [serverRes, cloudRes] = await Promise.all([
      MaterialService.getMaterialsResult(filter),
      listAllMaterialsFromCloudStrict(),
    ]);

    let cloudFiltered = cloudRes.items;
    if (filter?.grade && filter.grade !== 'all') {
      const gNum = String(filter.grade).replace(/[^0-9]/g, '');
      cloudFiltered = cloudFiltered.filter((m) => String(m.grade || '').replace(/[^0-9]/g, '') === gNum);
    }
    if (filter?.lessonTitle && filter.lessonTitle !== 'all') {
      const normL = normalizeTextKey(filter.lessonTitle);
      cloudFiltered = cloudFiltered.filter((m) => normalizeTextKey(m.lessonTitle) === normL);
    }

    // Also include pending local materials waiting for retry sync so teacher never thinks they vanished
    const pendingMaterials = getPendingCloudSyncQueue()
      .filter((p) => p.kind === 'material' && p.payload?.id)
      .map((p) => p.payload as LessonMaterial);

    const merged = mergeMaterialsLists([...serverRes.materials, ...pendingMaterials], cloudFiltered);
    const pendingCount = getPendingCloudSyncQueue().length;

    return {
      materials: merged,
      sourceStatus: {
        serverOk: serverRes.ok,
        serverError: serverRes.error,
        serverStatus: serverRes.status,
        serverErrorKind: serverRes.errorKind,
        serverCount: serverRes.materials.length,
        cloudOk: cloudRes.ok,
        cloudError: cloudRes.error,
        cloudCode: cloudRes.code,
        cloudCount: cloudFiltered.length,
        pendingSyncCount: pendingCount,
        isTrulyEmpty: serverRes.ok && cloudRes.ok && merged.length === 0,
        partialFromCloudOnly: serverRes.ok && serverRes.materials.length === 0 && cloudFiltered.length > 0,
      },
    };
  }

  /** Always fetch Server AND Cloud Firestore questionBank in parallel and merge (never stop at HTTP 200 []). */
  static async listQuestionBankMerged(filter?: {
    grade?: string;
    lessonTitle?: string;
    sourceMaterialId?: string;
    bucket?: LibraryQuestionBucket;
    cognitiveLevel?: string;
    reviewStatus?: LibraryReviewStatus | 'all';
    documentVersion?: string;
    analysisVersion?: string;
    search?: string;
  }): Promise<QuestionBankListResponse> {
    const qs = new URLSearchParams();
    if (filter?.grade && filter.grade !== 'all') qs.set('grade', filter.grade);
    if (filter?.lessonTitle && filter.lessonTitle !== 'all') qs.set('lessonTitle', filter.lessonTitle);
    if (filter?.sourceMaterialId && filter.sourceMaterialId !== 'all') qs.set('sourceMaterialId', filter.sourceMaterialId);
    if (filter?.analysisVersion && filter.analysisVersion !== 'all') qs.set('analysisVersion', filter.analysisVersion);
    if (filter?.bucket) qs.set('bucket', filter.bucket);
    if (filter?.cognitiveLevel && filter.cognitiveLevel !== 'all') qs.set('cognitiveLevel', filter.cognitiveLevel);
    if (filter?.search) qs.set('search', filter.search);
    const url = `/api/question-bank${qs.toString() ? `?${qs.toString()}` : ''}`;

    const [serverAttempt, cloudRes] = await Promise.all([
      authFetchJson<QuestionBankListResponse>(url, { method: 'GET' })
        .then((res) => ({ ok: true as const, entries: Array.isArray(res.entries) ? res.entries : [] }))
        .catch((err) => {
          const info = classifyServerError(err);
          return { ok: false as const, entries: [] as LibraryQuestionBankEntry[], ...info };
        }),
      listQuestionBankFromCloudStrict(),
    ]);

    const pendingEntries = getPendingCloudSyncQueue()
      .filter((p) => p.kind === 'questionBank' && p.payload?.key)
      .map((p) => p.payload as LibraryQuestionBankEntry);

    const mergedEntries = mergeQuestionBankEntries(
      [...serverAttempt.entries, ...pendingEntries],
      cloudRes.items as LibraryQuestionBankEntry[]
    );
    const { items, bucketCounts } = flattenAndFilterEntries(mergedEntries, filter);
    const pendingCount = getPendingCloudSyncQueue().length;

    return {
      success: serverAttempt.ok || cloudRes.ok,
      entries: mergedEntries,
      items,
      bucketCounts,
      totalItems: items.length,
      geminiCallsUsed: 0,
      sourceStatus: {
        serverOk: serverAttempt.ok,
        serverError: !serverAttempt.ok ? serverAttempt.message : undefined,
        serverStatus: !serverAttempt.ok ? serverAttempt.status : undefined,
        serverErrorKind: !serverAttempt.ok ? serverAttempt.kind : undefined,
        serverCount: serverAttempt.entries.reduce((s, e) => s + (e.items?.length || 0), 0),
        cloudOk: cloudRes.ok,
        cloudError: cloudRes.error,
        cloudCode: cloudRes.code,
        cloudCount: cloudRes.items.reduce((s: number, e: any) => s + (e.items?.length || 0), 0),
        pendingSyncCount: pendingCount,
        isTrulyEmpty: serverAttempt.ok && cloudRes.ok && items.length === 0,
        partialFromCloudOnly:
          serverAttempt.ok &&
          serverAttempt.entries.length === 0 &&
          cloudRes.items.length > 0,
      },
    };
  }

  /** Backward-compatible alias that now always merges Server + Cloud Firestore. */
  static async listQuestionBank(filter?: {
    grade?: string;
    lessonTitle?: string;
    sourceMaterialId?: string;
    bucket?: LibraryQuestionBucket;
    cognitiveLevel?: string;
    reviewStatus?: LibraryReviewStatus | 'all';
    documentVersion?: string;
    search?: string;
  }): Promise<QuestionBankListResponse> {
    return this.listQuestionBankMerged(filter);
  }

  /** Immediately persist a single generated batch entry to Cloud Firestore; queue on failure (never fake success). */
  static async syncBatchEntryToCloud(entry: LibraryQuestionBankEntry | null | undefined): Promise<CloudWriteResult> {
    if (!entry || !entry.key || !Array.isArray(entry.items) || entry.items.length === 0) {
      return { ok: true, savedShards: 0, totalShards: 0 };
    }
    const res = await saveQuestionBankEntryToCloudStrict(entry, { mergeExisting: true });
    if (res.ok) {
      removePendingCloudSync('questionBank', String(entry.key));
      emitLibraryUpdated({ reason: 'batch-saved-cloud' });
    } else {
      enqueuePendingCloudSync({
        id: String(entry.key),
        kind: 'questionBank',
        label: `${entry.lessonTitle || 'Bài học'} (${entry.bucket})`,
        payload: entry,
        lastError: res.error,
        lastCode: res.code,
      });
      emitLibraryUpdated({ reason: 'batch-pending-sync' });
    }
    return res;
  }

  /** Retry all queued material / questionBank writes with 0 Gemini calls. */
  static async retryPendingCloudSync(): Promise<{
    attempted: number;
    succeeded: number;
    failed: number;
    remaining: number;
    lastError?: string;
  }> {
    const res = await retryPendingCloudSyncQueue();
    emitLibraryUpdated({ reason: 'pending-sync-retried' });
    return res;
  }

  static getPendingCloudSyncCount(): number {
    return getPendingCloudSyncQueue().length;
  }

  /** Create a 4-frame material manually (0 Gemini calls). */
  static async createManualMaterial(payload: {
    grade: GradeLevel;
    lessonTitle: string;
    schoolYear?: string;
    bookSeries?: string;
    documentVersion?: string;
    tags?: string[];
    coreKnowledge: string[];
    learningOutcomes: string[];
    questionThemes: string[];
    rawSummary: string;
    confirmNow?: boolean;
  }): Promise<{ material: LessonMaterial; cloudResult: CloudWriteResult }> {
    const res = await authFetchJson<{ success: boolean; material: LessonMaterial }>('/api/materials', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const cloudResult = await saveMaterialToCloudStrict(res.material);
    if (cloudResult.ok) {
      removePendingCloudSync('material', res.material.id);
    } else {
      enqueuePendingCloudSync({
        id: res.material.id,
        kind: 'material',
        label: res.material.lessonTitle || res.material.id,
        payload: res.material,
        lastError: cloudResult.error,
        lastCode: cloudResult.code,
      });
    }
    emitLibraryUpdated({ reason: 'material-created' });
    return { material: res.material, cloudResult };
  }

  /** Update material metadata or 4-frame content directly (0 Gemini calls). */
  static async updateMaterial(
    id: string,
    patch: {
      grade?: GradeLevel;
      lessonTitle?: string;
      schoolYear?: string;
      bookSeries?: string;
      documentVersion?: string;
      tags?: string[];
      coreKnowledge?: string[];
      learningOutcomes?: string[];
      questionThemes?: string[];
      rawSummary?: string;
      isConfirmedByTeacher?: boolean;
    }
  ): Promise<LessonMaterial> {
    const res = await authFetchJson<{ success: boolean; material: LessonMaterial }>(
      `/api/materials/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    const cloudResult = await saveMaterialToCloudStrict(res.material);
    if (cloudResult.ok) {
      removePendingCloudSync('material', res.material.id);
    } else {
      enqueuePendingCloudSync({
        id: res.material.id,
        kind: 'material',
        label: res.material.lessonTitle || res.material.id,
        payload: res.material,
        lastError: cloudResult.error,
        lastCode: cloudResult.code,
      });
    }
    emitLibraryUpdated({ reason: 'material-updated' });
    return res.material;
  }

  static async addBankItems(payload: {
    grade: GradeLevel;
    lessonTitle: string;
    sourceMaterialId?: string;
    analysisVersion?: string;
    difficulty?: string;
    includeExtensionQuestions?: boolean;
    bucket: LibraryQuestionBucket;
    items: any[];
  }): Promise<{ added: number; skippedDuplicate: number; entry?: LibraryQuestionBankEntry; cloudResult?: CloudWriteResult }> {
    const stampedItems = (payload.items || []).map((it) => {
      const explicitlyApproved = isLibraryItemApprovedByTeacher(it);
      const rs: LibraryReviewStatus = explicitlyApproved
        ? 'approved'
        : it?.reviewStatus === 'needs_review'
        ? 'needs_review'
        : 'draft';
      return {
        ...it,
        grade: it?.grade || payload.grade,
        lessonTitle: it?.lessonTitle || payload.lessonTitle,
        sourceMaterialId: it?.sourceMaterialId || payload.sourceMaterialId,
        analysisVersion: it?.analysisVersion || payload.analysisVersion,
        reviewStatus: rs,
        isApproved: explicitlyApproved,
        origin: it?.origin || 'teacher_manual',
      };
    });
    const res = await authFetchJson<{
      success: boolean;
      added: number;
      skippedDuplicate: number;
      entry?: LibraryQuestionBankEntry;
    }>('/api/question-bank/items', {
      method: 'POST',
      body: JSON.stringify({ ...payload, items: stampedItems }),
    });
    let cloudResult: CloudWriteResult | undefined;
    if (res.entry) {
      cloudResult = await this.syncBatchEntryToCloud(res.entry);
    }
    emitLibraryUpdated({ reason: 'bank-item-added' });
    return { ...res, cloudResult };
  }

  static async updateBankItem(payload: {
    bankKey: string;
    bucket: LibraryQuestionBucket;
    itemId: string;
    item: any;
  }): Promise<{ entry?: LibraryQuestionBankEntry; cloudResult?: CloudWriteResult }> {
    const res = await authFetchJson<{ success: boolean; entry?: LibraryQuestionBankEntry }>(
      `/api/question-bank/items/${encodeURIComponent(payload.itemId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          bankKey: payload.bankKey,
          bucket: payload.bucket,
          item: payload.item,
        }),
      }
    );
    let cloudResult: CloudWriteResult | undefined;
    if (res.entry) {
      cloudResult = await this.syncBatchEntryToCloud(res.entry);
    }
    emitLibraryUpdated({ reason: 'bank-item-updated' });
    return { entry: res.entry, cloudResult };
  }

  /** Approve a draft or needs_review item cleanly (0 Gemini calls). Supports cloud-only entries on cold start! */
  static async approveBankItem(params: {
    entry: LibraryQuestionBankEntry;
    itemId: string;
  }): Promise<{ ok: boolean; error?: string }> {
    const updatedItems = (params.entry.items || []).map((it) =>
      String(it?.id) === String(params.itemId)
        ? { ...it, reviewStatus: 'approved', isApproved: true, editedByTeacher: true, teacherEditedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
        : it
    );
    const updatedEntry: LibraryQuestionBankEntry = {
      ...params.entry,
      items: updatedItems,
      updatedAt: new Date().toISOString(),
    };
    const targetItem = updatedItems.find((it) => String(it?.id) === String(params.itemId));
    // Try server first, fallback to direct Firestore if server doesn't have the cold-started entry
    try {
      await authFetchJson(`/api/question-bank/items/${encodeURIComponent(params.itemId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          bankKey: params.entry.key,
          bucket: params.entry.bucket,
          item: targetItem,
        }),
      });
    } catch {
      // Server may have cold-started; persist directly to Firestore below
    }
    const cloudRes = await saveQuestionBankEntryToCloudStrict(updatedEntry, { mergeExisting: true });
    if (!cloudRes.ok) {
      enqueuePendingCloudSync({
        id: updatedEntry.key,
        kind: 'questionBank',
        label: `${updatedEntry.lessonTitle} (${updatedEntry.bucket})`,
        payload: updatedEntry,
        lastError: cloudRes.error,
        lastCode: cloudRes.code,
      });
      emitLibraryUpdated({ reason: 'bank-item-approved-pending' });
      return { ok: false, error: cloudRes.error };
    }
    removePendingCloudSync('questionBank', updatedEntry.key);
    emitLibraryUpdated({ reason: 'bank-item-approved' });
    return { ok: true };
  }

  static async deleteBankItem(bankKey: string, itemId: string): Promise<void> {
    await authFetchJson(
      `/api/question-bank/items/${encodeURIComponent(itemId)}?bankKey=${encodeURIComponent(bankKey)}`,
      { method: 'DELETE' }
    );
    emitLibraryUpdated({ reason: 'bank-item-deleted' });
  }

  static async commitImport(payload: {
    materials: any[];
    items: any[];
    confirmMaterials?: boolean;
  }): Promise<{
    materialsAdded: number;
    bankItemsAdded: number;
    bankItemsSkippedDuplicate: number;
    invalid: Array<{ source: string; errors: string[] }>;
    cloudFailures: number;
  }> {
    const res = await authFetchJson<{
      success: boolean;
      materialsAdded: number;
      bankItemsAdded: number;
      bankItemsSkippedDuplicate: number;
      invalid: Array<{ source: string; errors: string[] }>;
      savedMaterials?: LessonMaterial[];
      touchedEntries?: LibraryQuestionBankEntry[];
    }>('/api/library/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    let cloudFailures = 0;
    if (Array.isArray(res.savedMaterials)) {
      for (const m of res.savedMaterials) {
        const cr = await saveMaterialToCloudStrict(m);
        if (!cr.ok) {
          cloudFailures++;
          enqueuePendingCloudSync({
            id: m.id,
            kind: 'material',
            label: m.lessonTitle || m.id,
            payload: m,
            lastError: cr.error,
            lastCode: cr.code,
          });
        }
      }
    }
    if (Array.isArray(res.touchedEntries)) {
      for (const e of res.touchedEntries) {
        const cr = await this.syncBatchEntryToCloud(e);
        if (!cr.ok) cloudFailures++;
      }
    }
    emitLibraryUpdated({ reason: 'import-committed' });
    return { ...res, cloudFailures };
  }

  static async exportBackup(): Promise<any> {
    const [matRes, bankRes] = await Promise.all([
      this.listMaterialsMerged(),
      this.listQuestionBankMerged(),
    ]);
    return {
      schemaVersion: '1.0.0',
      exportedAt: new Date().toISOString(),
      materials: matRes.materials,
      questionBank: bankRes.entries,
    };
  }

  static async restoreBackup(backup: any): Promise<{
    materialsAdded: number;
    materialsMerged: number;
    bankItemsAdded: number;
    bankItemsSkippedDuplicate: number;
    message: string;
  }> {
    const res = await authFetchJson('/api/library/restore', {
      method: 'POST',
      body: JSON.stringify({ backup }),
    });
    emitLibraryUpdated({ reason: 'backup-restored' });
    return res;
  }

  static async syncAllToCloud(): Promise<{
    materialsSynced: number;
    materialsFailed: number;
    bankShardsSynced: number;
    bankEntriesFailed: number;
    errors: string[];
  }> {
    const [matRes, bankRes] = await Promise.all([
      this.listMaterialsMerged(),
      this.listQuestionBankMerged(),
    ]);
    const out = await syncLibraryToCloud(matRes.materials, bankRes.entries);
    emitLibraryUpdated({ reason: 'sync-all-cloud' });
    return out;
  }

  static async recoverAllFromCloud(): Promise<{
    materialsAdded: number;
    materialsMerged: number;
    bankItemsAdded: number;
    bankItemsSkippedDuplicate: number;
  }> {
    const [materialsRes, qbRes] = await Promise.all([
      listAllMaterialsFromCloudStrict(),
      listQuestionBankFromCloudStrict(),
    ]);
    if (!materialsRes.ok && !qbRes.ok) {
      throw new Error(materialsRes.error || qbRes.error || 'Không thể kết nối Cloud Firestore.');
    }
    return this.restoreBackup({
      schemaVersion: '1.0.0',
      materials: materialsRes.items,
      questionBank: qbRes.items,
    });
  }

  /**
   * 6-source Recovery Scanner (0 Gemini calls). Never deletes or overwrites confirmed data / student submissions.
   * Scans:
   *  1) Cloud Firestore (materials, questionBank, worksheets, games)
   *  2) Server storage (materials, questionBank, worksheets, games)
   *  3) Paused worksheet jobs (server + localStorage)
   *  4) Paused game jobs (server + localStorage)
   *  5) Browser analysis snapshots (tin_hoc_pending_material_job_v1:*)
   *  6) Existing worksheets & games (preserving own buckets; never converting MCQs)
   */
  static async scanRecoverySources(): Promise<RecoveryPreview> {
    const sourceErrors: string[] = [];
    const sources: RecoverySourceCounts = {
      cloudMaterials: 0,
      cloudBankItems: 0,
      serverMaterials: 0,
      serverBankItems: 0,
      pausedWorksheetJobs: 0,
      pausedWorksheetItems: 0,
      pausedGameJobs: 0,
      pausedGameItems: 0,
      browserAnalysisSnapshots: 0,
      existingWorksheets: 0,
      worksheetExtractedItems: 0,
      existingGames: 0,
      gameExtractedItems: 0,
    };

    const [
      serverAttempt,
      cloudMatRes,
      cloudQbRes,
      cloudWsRes,
      cloudGamesRes,
    ] = await Promise.all([
      authFetchJson<{
        materials: LessonMaterial[];
        questionBank: LibraryQuestionBankEntry[];
        worksheets: Worksheet[];
        games: GameItem[];
        worksheetJobs: any[];
        gameJobs: any[];
      }>('/api/library/recovery-sources', { method: 'GET' }).catch((err) => {
        sourceErrors.push(`Máy chủ: ${err?.message || 'Không thể quét dữ liệu máy chủ'}`);
        return null;
      }),
      listAllMaterialsFromCloudStrict(),
      listQuestionBankFromCloudStrict(),
      listTeacherWorksheetsFromCloudStrict(),
      listTeacherGamesFromCloudStrict(),
    ]);

    if (!cloudMatRes.ok) sourceErrors.push(`Cloud tài liệu: ${cloudMatRes.error}`);
    if (!cloudQbRes.ok) sourceErrors.push(`Cloud ngân hàng: ${cloudQbRes.error}`);
    if (!cloudWsRes.ok) sourceErrors.push(`Cloud phiếu học tập: ${cloudWsRes.error}`);
    if (!cloudGamesRes.ok) sourceErrors.push(`Cloud trò chơi: ${cloudGamesRes.error}`);

    sources.cloudMaterials = cloudMatRes.items.length;
    sources.cloudBankItems = cloudQbRes.items.reduce((s: number, e: any) => s + (e.items?.length || 0), 0);
    sources.serverMaterials = serverAttempt?.materials?.length || 0;
    sources.serverBankItems = (serverAttempt?.questionBank || []).reduce(
      (s, e) => s + (e.items?.length || 0),
      0
    );

    // 1. Collect browser analysis snapshots (tin_hoc_pending_material_job_v1:*)
    const snapshotMaterials: LessonMaterial[] = [];
    const browserWsJobs: any[] = [];
    const browserGameJobs: any[] = [];
    if (typeof window !== 'undefined' && window.localStorage) {
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i);
        if (!key) continue;
        if (key.startsWith('tin_hoc_pending_material_job_v1:')) {
          const snap = readBrowserJsonKey(key);
          if (snap && snap.partialAnalysis && snap.lessonTitle) {
            sources.browserAnalysisSnapshots++;
            snapshotMaterials.push({
              id: snap.materialId || `mat-rec-${normalizeTextKey(snap.lessonTitle).slice(0, 32)}`,
              grade: normalizeGradeValue(snap.grade),
              lessonTitle: String(snap.lessonTitle),
              schoolYear: snap.schoolYear || getSchoolYear(snap.createdAt),
              bookSeries: snap.bookSeries || undefined,
              sourceType: 'manual',
              files: [],
              analysis: {
                lessonTitle: String(snap.lessonTitle),
                grade: normalizeGradeValue(snap.grade),
                sourceDescription: 'Khôi phục từ bản chụp phân tích tạm trên trình duyệt',
                isMatchLesson: true,
                uncertaintiesOrWarnings: ['Dữ liệu khôi phục từ bản chụp tạm trên trình duyệt — vui lòng kiểm tra và xác nhận lại.'],
                analyzedAt: snap.updatedAt || snap.createdAt || new Date().toISOString(),
                coreKnowledge: Array.isArray(snap.partialAnalysis.coreKnowledge) ? snap.partialAnalysis.coreKnowledge : [],
                learningOutcomes: Array.isArray(snap.partialAnalysis.learningOutcomes) ? snap.partialAnalysis.learningOutcomes : [],
                questionThemes: Array.isArray(snap.partialAnalysis.questionThemes) ? snap.partialAnalysis.questionThemes : [],
                rawSummary: String(snap.partialAnalysis.rawSummary || ''),
                isConfirmedByTeacher: false,
                analysisVersion: snap.analysisVersion || 'v-recovered',
              },
              createdAt: snap.createdAt || new Date().toISOString(),
              updatedAt: snap.updatedAt || new Date().toISOString(),
            });
          }
        } else if (key.startsWith('tin_hoc_ws_active_job_')) {
          const j = readBrowserJsonKey(key);
          if (j && j.id) browserWsJobs.push(j);
        } else if (key.startsWith('tin_hoc_game_active_job_')) {
          const j = readBrowserJsonKey(key);
          if (j && j.id) browserGameJobs.push(j);
        }
      }
    }

    // 2. Merge materials across Cloud + Server + Browser snapshots
    const materialsToMerge = mergeMaterialsLists(
      [...(serverAttempt?.materials || []), ...snapshotMaterials],
      cloudMatRes.items
    );

    // 3. Collect entries from Cloud + Server
    const extraEntries: LibraryQuestionBankEntry[] = [];
    const nowIso = new Date().toISOString();

    const pushRecoveredItems = (params: {
      grade?: string;
      lessonTitle?: string;
      sourceMaterialId?: string;
      analysisVersion?: string;
      difficulty?: string;
      bucket: LibraryQuestionBucket;
      items: any[];
    }) => {
      const cleanItems = (params.items || []).filter((it) => it && typeof it === 'object');
      if (cleanItems.length === 0) return;
      const grade = normalizeGradeValue(params.grade);
      const lessonTitle = String(params.lessonTitle || 'Bài học khôi phục').trim();
      const missingSource = !params.sourceMaterialId;
      const sourceMaterialId = params.sourceMaterialId || 'recovered-legacy';
      const analysisVersion = params.analysisVersion || 'recovered-v1';
      const key = buildStableBankKey({
        grade,
        lessonTitle,
        sourceMaterialId,
        analysisVersion,
        difficulty: params.difficulty || 'Vừa',
        includeExtensionQuestions: false,
        bucket: params.bucket,
      });

      const stamped = cleanItems.map((it, idx) => {
        const hasSource = Boolean(it.sourceMaterialId || (!missingSource && params.sourceMaterialId) || it.sourceCitation);
        const rs: LibraryReviewStatus =
          it.reviewStatus === 'approved'
            ? 'approved'
            : hasSource
            ? it.reviewStatus === 'draft'
              ? 'draft'
              : 'draft'
            : 'needs_review';
        return {
          ...it,
          id: it.id || `rec-${params.bucket}-${Date.now()}-${idx}`,
          sourceMaterialId: it.sourceMaterialId || (missingSource ? undefined : params.sourceMaterialId),
          analysisVersion: it.analysisVersion || analysisVersion,
          lessonTitle: it.lessonTitle || lessonTitle,
          origin: it.origin || 'recovered',
          reviewStatus: rs,
        };
      });

      extraEntries.push({
        key,
        grade,
        lessonTitle,
        sourceMaterialId,
        analysisVersion,
        difficulty: params.difficulty || 'Vừa',
        includeExtensionQuestions: false,
        bucket: params.bucket,
        items: stamped,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    };

    // 3a. Paused worksheet jobs (server + localStorage)
    const allWsJobs = [...(serverAttempt?.worksheetJobs || []), ...browserWsJobs];
    const seenWsJobIds = new Set<string>();
    for (const job of allWsJobs) {
      if (!job || !job.id || seenWsJobIds.has(String(job.id))) continue;
      seenWsJobIds.add(String(job.id));
      const exList = Array.isArray(job.validExercises) ? job.validExercises : [];
      if (exList.length === 0) continue;
      sources.pausedWorksheetJobs++;
      sources.pausedWorksheetItems += exList.length;
      pushRecoveredItems({
        grade: job.grade,
        lessonTitle: job.lessonTitle,
        sourceMaterialId: job.materialId,
        analysisVersion: job.analysisVersion,
        bucket: 'worksheetExercises',
        items: exList,
      });
    }

    // 3b. Paused game jobs (server + localStorage)
    const allGameJobs = [...(serverAttempt?.gameJobs || []), ...browserGameJobs];
    const seenGameJobIds = new Set<string>();
    for (const job of allGameJobs) {
      if (!job || !job.id || seenGameJobIds.has(String(job.id))) continue;
      seenGameJobIds.add(String(job.id));
      const itemsList = Array.isArray(job.validItems) ? job.validItems : [];
      if (itemsList.length === 0) continue;
      const bucket: LibraryQuestionBucket =
        job.targetBucket || (job.gameType ? getGameDataBucket(job.gameType as GameType) : 'questions');
      sources.pausedGameJobs++;
      sources.pausedGameItems += itemsList.length;
      pushRecoveredItems({
        grade: job.grade,
        lessonTitle: job.lessonTitle,
        sourceMaterialId: job.materialId,
        analysisVersion: job.analysisVersion,
        difficulty: job.difficulty,
        bucket,
        items: itemsList,
      });
    }

    // 3c. Existing worksheets (Cloud + Server) — never mutates worksheets/submissions
    const wsById = new Map<string, Worksheet>();
    [...(cloudWsRes.items || []), ...(serverAttempt?.worksheets || [])].forEach((ws) => {
      if (ws && ws.id && !wsById.has(ws.id)) wsById.set(ws.id, ws);
    });
    sources.existingWorksheets = wsById.size;
    for (const ws of wsById.values()) {
      if (!Array.isArray(ws.exercises) || ws.exercises.length === 0) continue;
      sources.worksheetExtractedItems += ws.exercises.length;
      pushRecoveredItems({
        grade: ws.grade,
        lessonTitle: ws.lessonTitle,
        sourceMaterialId: ws.sourceMaterialId,
        analysisVersion: ws.analysisVersion,
        bucket: 'worksheetExercises',
        items: ws.exercises,
      });
    }

    // 3d. Existing games (Cloud + Server) — strictly keep each game's OWN bucket (NEVER convert MCQs!)
    const gamesById = new Map<string, GameItem>();
    [...(cloudGamesRes.items || []), ...(serverAttempt?.games || [])].forEach((g) => {
      if (g && g.id && !gamesById.has(g.id)) gamesById.set(g.id, g);
    });
    sources.existingGames = gamesById.size;
    for (const g of gamesById.values()) {
      const bucket = getGameDataBucket(g.gameType as GameType);
      const rawItems =
        bucket === 'questions'
          ? g.questions
          : bucket === 'matchingPairs'
          ? g.matchingPairs
          : bucket === 'memoryPairs'
          ? g.memoryPairs
          : bucket === 'sequenceItems'
          ? g.sequenceItems
          : g.crosswordItems;
      if (!Array.isArray(rawItems) || rawItems.length === 0) continue;
      sources.gameExtractedItems += rawItems.length;
      pushRecoveredItems({
        grade: g.grade,
        lessonTitle: g.lessonTitle,
        sourceMaterialId: g.sourceMaterialId,
        analysisVersion: g.analysisVersion,
        difficulty: g.difficulty,
        bucket,
        items: rawItems,
      });
    }

    const entriesToMerge = mergeQuestionBankEntries(
      [...(serverAttempt?.questionBank || []), ...extraEntries],
      cloudQbRes.items as LibraryQuestionBankEntry[]
    );

    const byGrade: Record<string, number> = {};
    const byBucket = emptyBucketCounts();
    const lessonMap = new Map<string, { grade: string; lessonTitle: string; count: number; needsReview: number }>();
    let totalNewOrUpdatedItems = 0;
    let needsReviewCount = 0;

    for (const e of entriesToMerge) {
      const count = e.items?.length || 0;
      totalNewOrUpdatedItems += count;
      byGrade[e.grade] = (byGrade[e.grade] || 0) + count;
      byBucket[e.bucket] = (byBucket[e.bucket] || 0) + count;
      const nr = (e.items || []).filter((it) => inferReviewStatus(it) === 'needs_review').length;
      needsReviewCount += nr;
      const lk = `${e.grade}|${normalizeTextKey(e.lessonTitle)}`;
      const prev = lessonMap.get(lk);
      if (prev) {
        prev.count += count;
        prev.needsReview += nr;
      } else {
        lessonMap.set(lk, { grade: e.grade, lessonTitle: e.lessonTitle, count, needsReview: nr });
      }
    }

    return {
      scannedAt: new Date().toISOString(),
      sources,
      sourceErrors,
      materialsToMerge,
      entriesToMerge,
      totalNewOrUpdatedItems,
      needsReviewCount,
      byGrade,
      byBucket,
      byLesson: Array.from(lessonMap.values()).sort((a, b) => b.count - a.count),
      geminiCallsUsed: 0,
    };
  }

  /** Commit a reviewed RecoveryPreview safely (merge-only; 0 Gemini calls; writes Cloud Firestore + server). */
  static async commitRecoveryPreview(preview: RecoveryPreview): Promise<RecoveryCommitResult> {
    const errors: string[] = [];
    let materialsMerged = 0;
    let materialsFailed = 0;
    let bankEntriesSynced = 0;
    let bankEntriesFailed = 0;
    let pendingQueued = 0;

    // 1. Merge into server storage (non-blocking if server is ephemeral/unavailable)
    try {
      await this.restoreBackup({
        schemaVersion: '1.0.0',
        materials: preview.materialsToMerge,
        questionBank: preview.entriesToMerge,
      });
    } catch (err: any) {
      errors.push(`Lưu tạm máy chủ: ${err?.message || 'Thất bại'}`);
    }

    // 2. Persist durably to Cloud Firestore (strict verification + queue on failure)
    for (const mat of preview.materialsToMerge) {
      const res = await saveMaterialToCloudStrict(mat);
      if (res.ok) {
        materialsMerged++;
        removePendingCloudSync('material', mat.id);
      } else {
        materialsFailed++;
        pendingQueued++;
        errors.push(`Tài liệu "${mat.lessonTitle}": ${res.error}`);
        enqueuePendingCloudSync({
          id: mat.id,
          kind: 'material',
          label: mat.lessonTitle || mat.id,
          payload: mat,
          lastError: res.error,
          lastCode: res.code,
        });
      }
    }

    let bankItemsProcessed = 0;
    for (const entry of preview.entriesToMerge) {
      bankItemsProcessed += entry.items?.length || 0;
      const res = await saveQuestionBankEntryToCloudStrict(entry, { mergeExisting: true });
      if (res.ok) {
        bankEntriesSynced++;
        removePendingCloudSync('questionBank', entry.key);
      } else {
        bankEntriesFailed++;
        pendingQueued++;
        errors.push(`Nhóm "${entry.lessonTitle}" (${entry.bucket}): ${res.error}`);
        enqueuePendingCloudSync({
          id: entry.key,
          kind: 'questionBank',
          label: `${entry.lessonTitle} (${entry.bucket})`,
          payload: entry,
          lastError: res.error,
          lastCode: res.code,
        });
      }
    }

    emitLibraryUpdated({ reason: 'recovery-committed' });
    return {
      materialsMerged,
      materialsFailed,
      bankItemsProcessed,
      bankEntriesSynced,
      bankEntriesFailed,
      pendingQueued,
      errors,
      geminiCallsUsed: 0,
    };
  }

  /** Build a Worksheet purely from question bank (0 Gemini calls). Falls back to merged Cloud Firestore pool on cold start! */
  static async buildWorksheetFromBank(payload: {
    schoolName?: string;
    grade: GradeLevel;
    lessonTitle: string;
    studentType: Worksheet['studentType'];
    exerciseCount: number;
    allowedTypes?: WorksheetExercise['type'][];
    cognitiveFilter?: Array<'Nhận biết' | 'Thông hiểu' | 'Vận dụng'>;
    selectionMode?: 'random' | 'manual';
    selectedIds?: string[];
    sourceMaterialId?: string;
    analysisVersion?: string;
  }): Promise<{
    worksheet: Worksheet;
    availableCount: number;
    missingCount: number;
    unapprovedSkippedCount: number;
    metadataMismatchSkippedCount: number;
    warning?: string;
  }> {
    // ALWAYS merge Server + Cloud Firestore + pending sync queue BEFORE building worksheet (0 Gemini calls)
    const merged = await this.listQuestionBankMerged({
      grade: payload.grade,
      lessonTitle: payload.lessonTitle,
      sourceMaterialId: payload.sourceMaterialId,
      analysisVersion: payload.analysisVersion,
    });

    const worksheetPool: WorksheetExercise[] = [];
    const seenEx = new Set<string>();
    for (const flat of merged.items) {
      if (flat.bucket === 'worksheetExercises' && flat.item) {
        const k = getLibraryItemDedupKey('worksheetExercises', flat.item);
        if (!k || seenEx.has(k)) continue;
        seenEx.add(k);
        worksheetPool.push(flat.item);
      }
    }
    // Also include compatible MCQs from questions bucket while preserving exact approval & metadata (NO auto-approval!)
    for (const flat of merged.items) {
      if (flat.bucket !== 'questions' || !flat.item) continue;
      const q = flat.item;
      if (!q.question || !Array.isArray(q.options) || q.options.length < 2) continue;
      const conv: WorksheetExercise & Record<string, any> = {
        id: q.id || `mcq-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        type: 'multiple_choice',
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
        grade: q.grade || flat.grade,
        lessonTitle: q.lessonTitle || flat.lessonTitle,
        sourceMaterialId: q.sourceMaterialId || flat.sourceMaterialId,
        analysisVersion: q.analysisVersion || flat.analysisVersion,
        __entryGrade: flat.grade,
        __entryLessonTitle: flat.lessonTitle,
        __entrySourceMaterialId: flat.sourceMaterialId,
        __entryAnalysisVersion: flat.analysisVersion,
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
      if (!k || seenEx.has(k)) continue;
      seenEx.add(k);
      worksheetPool.push(conv);
    }

    const built = buildWorksheetFromLibraryItems({
      schoolName: payload.schoolName || 'TRƯỜNG TIỂU HỌC LẠC LONG QUÂN',
      grade: payload.grade,
      lessonTitle: payload.lessonTitle,
      studentType: payload.studentType,
      requestedCount: payload.exerciseCount,
      pool: worksheetPool,
      allowedTypes: payload.allowedTypes,
      cognitiveFilter: payload.cognitiveFilter,
      selectionMode: payload.selectionMode,
      selectedIds: payload.selectedIds,
      sourceMaterialId: payload.sourceMaterialId,
      analysisVersion: payload.analysisVersion,
      onlyApproved: true,
    });
    if (!built.ok || !built.worksheet) {
      throw new Error(
        built.error ||
          'Kho học liệu chưa có bài tập đã được giáo viên duyệt phù hợp với khối lớp, bài học và tài liệu nguồn đã chọn.'
      );
    }
    await saveWorksheetToCloud(built.worksheet).catch(() => {});
    return {
      worksheet: built.worksheet,
      availableCount: built.availableCount,
      missingCount: built.missingCount,
      unapprovedSkippedCount: built.unapprovedSkippedCount,
      metadataMismatchSkippedCount: built.metadataMismatchSkippedCount,
      warning: built.warning,
    };
  }

  /** Build a Game strictly from its OWN bucket after merging Server + Cloud Firestore (0 Gemini calls, approved items only). */
  static async buildGameFromBank(payload: {
    grade: GradeLevel;
    lessonTitle: string;
    gameType: GameType;
    difficulty: 'Dễ' | 'Vừa' | 'Thử thách';
    questionCount: number;
    selectionMode?: 'random' | 'manual';
    selectedIds?: string[];
    sourceMaterialId?: string;
    analysisVersion?: string;
  }): Promise<{
    game: GameItem;
    bucket: LibraryQuestionBucket;
    availableCount: number;
    missingCount: number;
    unapprovedSkippedCount: number;
    metadataMismatchSkippedCount: number;
    warning?: string;
  }> {
    const bucket = getGameDataBucket(payload.gameType);
    // ALWAYS merge Server + Cloud Firestore + pending sync queue BEFORE building game (0 Gemini calls)
    const merged = await this.listQuestionBankMerged({
      grade: payload.grade,
      lessonTitle: payload.lessonTitle,
      sourceMaterialId: payload.sourceMaterialId,
      analysisVersion: payload.analysisVersion,
      bucket,
    });
    const built = buildGameFromLibraryItems({
      grade: payload.grade,
      lessonTitle: payload.lessonTitle,
      gameType: payload.gameType,
      difficulty: payload.difficulty,
      requestedCount: payload.questionCount,
      pool: merged.items.map((x) => x.item),
      selectionMode: payload.selectionMode,
      selectedIds: payload.selectedIds,
      sourceMaterialId: payload.sourceMaterialId,
      analysisVersion: payload.analysisVersion,
      onlyApproved: true,
    });
    if (!built.ok || !built.game) {
      throw new Error(
        built.error ||
          'Ngân hàng học liệu chưa có dữ liệu đã được giáo viên duyệt phù hợp cho trò chơi này.'
      );
    }
    await saveGameToCloud(built.game).catch(() => {});
    return {
      game: built.game,
      bucket,
      availableCount: built.availableCount,
      missingCount: built.missingCount,
      unapprovedSkippedCount: built.unapprovedSkippedCount,
      metadataMismatchSkippedCount: built.metadataMismatchSkippedCount,
      warning: built.warning,
    };
  }
}
