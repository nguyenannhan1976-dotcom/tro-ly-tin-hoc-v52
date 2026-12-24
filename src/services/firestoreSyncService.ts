import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  GameItem,
  GameSession,
  LessonMaterial,
  SheetsSyncConfig,
  Worksheet,
  WorksheetSubmission,
} from '../types';

import {
  decodeFromFirestore,
  prepareFirestorePayload,
} from '../utils/firestoreDataCodec';

function sanitizeForFirestore<T>(value: T, label = 'document'): T {
  return prepareFirestorePayload(value, label);
}

function sanitizeFirestoreId(raw: string, fallbackPrefix = 'doc'): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 120);
  return cleaned || `${fallbackPrefix}-${Date.now()}`;
}

function normalizeGradeValue(grade?: string): 'Lớp 3' | 'Lớp 4' | 'Lớp 5' {
  const num = String(grade || '').replace(/[^0-9]/g, '');
  if (num === '4') return 'Lớp 4';
  if (num === '5') return 'Lớp 5';
  return 'Lớp 3';
}

function normalizeSubmissionStatus(status?: string): 'Chờ chấm' | 'Chờ chấm thực hành' | 'Đã đánh giá' {
  if (status === 'Chờ chấm thực hành') return 'Chờ chấm thực hành';
  if (status === 'Đã đánh giá') return 'Đã đánh giá';
  return 'Chờ chấm';
}

export type CloudErrorCode =
  | 'unauthenticated'
  | 'permission-denied'
  | 'unavailable'
  | 'resource-exhausted'
  | 'invalid-argument'
  | 'unknown';

export interface CloudWriteResult {
  ok: boolean;
  savedShards?: number;
  totalShards?: number;
  error?: string;
  code?: CloudErrorCode;
}

export interface CloudListResult<T> {
  ok: boolean;
  items: T[];
  error?: string;
  code?: CloudErrorCode;
}

export function classifyCloudError(err: any): { code: CloudErrorCode; message: string } {
  const rawCode = String(err?.code || '').toLowerCase();
  const rawMsg = String(err?.message || '');
  if (rawCode.includes('unauthenticated') || rawMsg.includes('chưa đăng nhập')) {
    return {
      code: 'unauthenticated',
      message: 'Giáo viên chưa đăng nhập Google hoặc phiên đăng nhập đã hết hạn.',
    };
  }
  if (rawCode.includes('permission-denied') || rawMsg.toLowerCase().includes('missing or insufficient permissions')) {
    return {
      code: 'permission-denied',
      message: 'Không có quyền truy cập Cloud Firestore (kiểm tra tài khoản giáo viên và Firestore Rules).',
    };
  }
  if (
    rawCode.includes('unavailable') ||
    rawCode.includes('deadline-exceeded') ||
    rawMsg.toLowerCase().includes('offline') ||
    rawMsg.toLowerCase().includes('network')
  ) {
    return {
      code: 'unavailable',
      message: 'Không thể kết nối Cloud Firestore (ngoại tuyến hoặc lỗi mạng).',
    };
  }
  if (rawCode.includes('resource-exhausted') || rawMsg.toLowerCase().includes('quota')) {
    return {
      code: 'resource-exhausted',
      message: 'Cloud Firestore tạm thời vượt hạn mức đọc/ghi.',
    };
  }
  if (rawCode.includes('invalid-argument') || rawMsg.toLowerCase().includes('exceeds the maximum allowed size')) {
    return {
      code: 'invalid-argument',
      message: 'Dữ liệu học liệu vượt giới hạn kích thước hoặc không đúng định dạng Firestore.',
    };
  }
  return {
    code: 'unknown',
    message: rawMsg || 'Lỗi đồng bộ Cloud Firestore không xác định.',
  };
}

function toIsoStringSafe(value: any, fallback?: string): string {
  if (typeof value === 'string' && value.trim()) return value;
  if (value && typeof value.toDate === 'function') {
    try {
      return value.toDate().toISOString();
    } catch {
      // fall through
    }
  }
  if (value && typeof value.seconds === 'number') {
    try {
      return new Date(value.seconds * 1000).toISOString();
    } catch {
      // fall through
    }
  }
  return fallback || new Date().toISOString();
}

function getUtf8ByteLength(str: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).length;
  }
  return str.length * 2;
}

const QUESTION_BANK_SHARD_MAX_ITEMS = 80;
const QUESTION_BANK_SHARD_MAX_BYTES = 280_000;

export function shardQuestionBankItemsByCountAndBytes<T = any>(
  items: T[],
  maxItems = QUESTION_BANK_SHARD_MAX_ITEMS,
  maxBytes = QUESTION_BANK_SHARD_MAX_BYTES
): T[][] {
  if (!Array.isArray(items) || items.length === 0) return [[]];
  const shards: T[][] = [];
  let current: T[] = [];
  let currentBytes = 0;

  for (const item of items) {
    let encodedBytes = 512;
    try {
      encodedBytes = getUtf8ByteLength(JSON.stringify(sanitizeForFirestore(item, 'qbItem'))) + 32;
    } catch {
      encodedBytes = 1024;
    }
    const wouldExceedCount = current.length >= maxItems;
    const wouldExceedBytes = current.length > 0 && currentBytes + encodedBytes > maxBytes;
    if (wouldExceedCount || wouldExceedBytes) {
      shards.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(item);
    currentBytes += encodedBytes;
  }
  if (current.length > 0) shards.push(current);
  return shards;
}

function getCurrentTeacherUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Giáo viên chưa đăng nhập Google.');
  }
  return uid;
}

// ======================================================
// WORKSHEETS & SHARE CODES
// ======================================================

export async function saveShareCodeMapping(
  shareCode: string,
  targetType: 'worksheet' | 'game',
  targetId: string
): Promise<void> {
  const code = sanitizeFirestoreId(shareCode.trim().toUpperCase(), 'CODE');
  const safeTargetId = sanitizeFirestoreId(targetId, targetType);
  const ownerUid = getCurrentTeacherUid();
  const ref = doc(db, 'shareCodes', code);
  try {
    const snap = await getDocFromServer(ref);
    if (snap.exists()) {
      await updateDoc(ref, sanitizeForFirestore({ targetType, targetId: safeTargetId }, `shareCodes/${code}`));
    } else {
      await setDoc(
        ref,
        sanitizeForFirestore(
          {
            shareCode: code,
            targetType,
            targetId: safeTargetId,
            ownerUid,
            createdAt: serverTimestamp(),
          },
          `shareCodes/${code}`
        )
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `shareCodes/${code}`);
  }
}

export async function saveWorksheetToCloud(worksheet: Worksheet): Promise<Worksheet> {
  const ownerUid = getCurrentTeacherUid();
  const wsId = sanitizeFirestoreId(worksheet.id, 'ws');
  const shareCode = worksheet.shareCode
    ? sanitizeFirestoreId(worksheet.shareCode.trim().toUpperCase(), 'WS')
    : undefined;

  const basePayload = {
    id: wsId,
    shareCode,
    schoolName: String(worksheet.schoolName || 'TRƯỜNG TIỂU HỌC LẠC LONG QUÂN').slice(0, 300),
    grade: normalizeGradeValue(worksheet.grade),
    lessonTitle: String(worksheet.lessonTitle || 'Bài học Tin học').slice(0, 300),
    studentType: String(worksheet.studentType || 'Học sinh đại trà').slice(0, 100),
    exercises: Array.isArray(worksheet.exercises) ? worksheet.exercises.slice(0, 60) : [],
    bonusStarChallenge: worksheet.bonusStarChallenge
      ? String(worksheet.bonusStarChallenge).slice(0, 1000)
      : undefined,
    sourceMaterialId: worksheet.sourceMaterialId
      ? sanitizeFirestoreId(worksheet.sourceMaterialId, 'mat')
      : undefined,
    sourceMaterialName: worksheet.sourceMaterialName
      ? String(worksheet.sourceMaterialName).slice(0, 300)
      : undefined,
    analysisVersion: worksheet.analysisVersion
      ? String(worksheet.analysisVersion).slice(0, 128)
      : undefined,
    isApprovedByTeacher:
      typeof worksheet.isApprovedByTeacher === 'boolean' ? worksheet.isApprovedByTeacher : undefined,
    isPublished: typeof worksheet.isPublished === 'boolean' ? worksheet.isPublished : true,
    publishedAt: worksheet.publishedAt ? String(worksheet.publishedAt).slice(0, 64) : undefined,
  };

  const wsRef = doc(db, 'worksheets', wsId);
  try {
    const existing = await getDocFromServer(wsRef);
    if (existing.exists()) {
      const updatePayload = sanitizeForFirestore(
        {
          shareCode: basePayload.shareCode,
          schoolName: basePayload.schoolName,
          grade: basePayload.grade,
          lessonTitle: basePayload.lessonTitle,
          studentType: basePayload.studentType,
          exercises: basePayload.exercises,
          bonusStarChallenge: basePayload.bonusStarChallenge,
          sourceMaterialId: basePayload.sourceMaterialId,
          sourceMaterialName: basePayload.sourceMaterialName,
          analysisVersion: basePayload.analysisVersion,
          isApprovedByTeacher: basePayload.isApprovedByTeacher,
          isPublished: basePayload.isPublished,
          publishedAt: basePayload.publishedAt,
          updatedAt: serverTimestamp(),
        },
        `worksheets/${wsId}`
      );
      await updateDoc(wsRef, updatePayload);
    } else {
      await setDoc(
        wsRef,
        sanitizeForFirestore(
          {
            ...basePayload,
            ownerUid,
            createdAtIso: worksheet.createdAt || new Date().toISOString(),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          `worksheets/${wsId}`
        )
      );
    }

    if (shareCode) {
      await saveShareCodeMapping(shareCode, 'worksheet', wsId);
    }
    return { ...worksheet, id: wsId, ...(shareCode ? { shareCode } : {}) };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `worksheets/${wsId}`);
  }
}

export async function setWorksheetPublishStateInCloud(
  worksheetId: string,
  isPublished: boolean
): Promise<void> {
  getCurrentTeacherUid();
  const wsId = sanitizeFirestoreId(worksheetId, 'ws');
  try {
    await updateDoc(doc(db, 'worksheets', wsId), {
      isPublished: Boolean(isPublished),
      ...(isPublished ? { publishedAt: new Date().toISOString() } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `worksheets/${wsId}`);
  }
}

export async function resolveWorksheetFromCloud(idOrCode: string): Promise<Worksheet | null> {
  const cleaned = sanitizeFirestoreId(idOrCode.trim(), 'ws');
  const upperCode = sanitizeFirestoreId(idOrCode.trim().toUpperCase(), 'WS');
  try {
    // 1. Try direct worksheet document ID first
    const directSnap = await getDocFromServer(doc(db, 'worksheets', cleaned));
    if (directSnap.exists()) {
      const data = decodeFromFirestore(directSnap.data() as any);
      return {
        ...data,
        createdAt: data.createdAtIso || new Date().toISOString(),
      } as Worksheet;
    }

    // 2. Try shareCodes lookup
    const codeSnap = await getDocFromServer(doc(db, 'shareCodes', upperCode));
    if (codeSnap.exists()) {
      const mapping = codeSnap.data() as { targetType?: string; targetId?: string };
      if (mapping.targetType === 'worksheet' && mapping.targetId) {
        const wsSnap = await getDocFromServer(doc(db, 'worksheets', mapping.targetId));
        if (wsSnap.exists()) {
          const data = decodeFromFirestore(wsSnap.data() as any);
          return {
            ...data,
            createdAt: data.createdAtIso || new Date().toISOString(),
          } as Worksheet;
        }
      }
    }
    return null;
  } catch (err) {
    console.warn('[Firestore] resolveWorksheetFromCloud failed:', err);
    return null;
  }
}

export async function listTeacherWorksheetsFromCloudStrict(): Promise<CloudListResult<Worksheet>> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    return {
      ok: false,
      items: [],
      code: 'unauthenticated',
      error: 'Giáo viên chưa đăng nhập Google.',
    };
  }
  try {
    const q = query(collection(db, 'worksheets'), where('ownerUid', '==', uid));
    const snap = await getDocsFromServer(q);
    const items = snap.docs.map((d) => {
      const data = decodeFromFirestore(d.data() as any);
      return {
        ...data,
        id: data.id || d.id,
        createdAt: toIsoStringSafe(data.createdAtIso || data.createdAt),
      } as Worksheet;
    });
    return { ok: true, items };
  } catch (err) {
    const info = classifyCloudError(err);
    console.warn('[Firestore] listTeacherWorksheetsFromCloudStrict failed:', err);
    return { ok: false, items: [], code: info.code, error: info.message };
  }
}

export async function listTeacherWorksheetsFromCloud(): Promise<Worksheet[]> {
  const res = await listTeacherWorksheetsFromCloudStrict();
  return res.items;
}

export async function listTeacherGamesFromCloudStrict(): Promise<CloudListResult<GameItem>> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    return {
      ok: false,
      items: [],
      code: 'unauthenticated',
      error: 'Giáo viên chưa đăng nhập Google.',
    };
  }
  try {
    const q = query(collection(db, 'games'), where('ownerUid', '==', uid));
    const snap = await getDocsFromServer(q);
    const items = snap.docs.map((d) => {
      const data = decodeFromFirestore(d.data() as any);
      return {
        ...data,
        id: data.id || d.id,
        createdAt: toIsoStringSafe(data.createdAtIso || data.createdAt),
      } as GameItem;
    });
    return { ok: true, items };
  } catch (err) {
    const info = classifyCloudError(err);
    console.warn('[Firestore] listTeacherGamesFromCloudStrict failed:', err);
    return { ok: false, items: [], code: info.code, error: info.message };
  }
}

export async function listTeacherGamesFromCloud(): Promise<GameItem[]> {
  const res = await listTeacherGamesFromCloudStrict();
  return res.items;
}

// ======================================================
// WORKSHEET SUBMISSIONS (CROSS-CONTAINER PERSISTENCE)
// ======================================================

export async function submitWorksheetToCloud(
  worksheetId: string,
  submission: WorksheetSubmission,
  worksheetSnapshot?: Worksheet
): Promise<WorksheetSubmission> {
  const wsId = sanitizeFirestoreId(worksheetId, 'ws');
  const subId = sanitizeFirestoreId(submission.id || `sub-${Date.now()}`, 'sub');

  // Ensure parent worksheet exists in Firestore before creating subcollection doc
  // (Parent existence is checked by firestore.rules; teacher normally writes on share,
  //  and if signed-in teacher happens to submit a test, ensure parent exists.)
  const wsSnap = await getDocFromServer(doc(db, 'worksheets', wsId)).catch(() => null);
  if (!wsSnap || !wsSnap.exists()) {
    if (auth.currentUser && worksheetSnapshot) {
      await saveWorksheetToCloud(worksheetSnapshot);
    } else {
      throw new Error(
        `Phiếu học tập (${wsId}) chưa được đồng bộ lên Cloud Firestore. Vui lòng nhờ Thầy/Cô mở link chia sẻ lại một lần để đồng bộ.`
      );
    }
  }

  const payload = sanitizeForFirestore(
    {
    id: subId,
    worksheetId: wsId,
    worksheetShareCode: submission.worksheetShareCode
      ? String(submission.worksheetShareCode).slice(0, 64)
      : undefined,
    lessonTitle: String(submission.lessonTitle || 'Bài học Tin học').slice(0, 300),
    grade: normalizeGradeValue(submission.grade),
    studentKey: submission.studentKey ? String(submission.studentKey).slice(0, 200) : undefined,
    studentName: String(submission.studentName || 'Học sinh').slice(0, 150),
    className: String(submission.className || '3/1').slice(0, 50),
    computerNumber: submission.computerNumber
      ? String(submission.computerNumber).slice(0, 50)
      : undefined,
    submittedAt: String(submission.submittedAt || new Date().toISOString()).slice(0, 64),
    answers: submission.answers || {},
    exerciseScores: submission.exerciseScores,
    detailedResults: submission.detailedResults,
    questionSnapshots:
      submission.questionSnapshots && typeof submission.questionSnapshots === 'object'
        ? submission.questionSnapshots
        : undefined,
    bonusAnswer: submission.bonusAnswer
      ? String(submission.bonusAnswer).slice(0, 2000)
      : undefined,
    score: typeof submission.score === 'number' ? Math.min(10, Math.max(0, submission.score)) : undefined,
    provisionalScore:
      typeof submission.provisionalScore === 'number'
        ? Math.min(10, Math.max(0, submission.provisionalScore))
        : undefined,
    autoGradedScore:
      typeof submission.autoGradedScore === 'number'
        ? Math.min(10, Math.max(0, submission.autoGradedScore))
        : undefined,
    manualPendingCount:
      typeof submission.manualPendingCount === 'number'
        ? Math.min(100, Math.max(0, submission.manualPendingCount))
        : undefined,
    officialScore:
      typeof submission.officialScore === 'number'
        ? Math.min(10, Math.max(0, submission.officialScore))
        : undefined,
    stars:
      submission.stars === 1 || submission.stars === 2 || submission.stars === 3
        ? submission.stars
        : undefined,
    teacherComment: submission.teacherComment
      ? String(submission.teacherComment).slice(0, 2000)
      : undefined,
    status: normalizeSubmissionStatus(submission.status),
    timeSpentSeconds:
      typeof submission.timeSpentSeconds === 'number'
        ? Math.min(86400, Math.max(0, Math.round(submission.timeSpentSeconds)))
        : undefined,
    version: submission.version ? String(submission.version).slice(0, 128) : undefined,
    correctCount:
      typeof submission.correctCount === 'number'
        ? Math.min(100, Math.max(0, Math.round(submission.correctCount)))
        : undefined,
    incorrectCount:
      typeof submission.incorrectCount === 'number'
        ? Math.min(100, Math.max(0, Math.round(submission.incorrectCount)))
        : undefined,
    partialCount:
      typeof submission.partialCount === 'number'
        ? Math.min(100, Math.max(0, Math.round(submission.partialCount)))
        : undefined,
    unansweredCount:
      typeof submission.unansweredCount === 'number'
        ? Math.min(100, Math.max(0, Math.round(submission.unansweredCount)))
        : undefined,
    rawAnswers: submission.rawAnswers && typeof submission.rawAnswers === 'object' ? submission.rawAnswers : undefined,
    idempotencyKey: submission.idempotencyKey ? String(submission.idempotencyKey).slice(0, 128) : undefined,
    verifiedByServer: typeof submission.verifiedByServer === 'boolean' ? submission.verifiedByServer : undefined,
    sheetsSyncStatus:
      submission.sheetsSyncStatus === 'synced' ||
      submission.sheetsSyncStatus === 'pending' ||
      submission.sheetsSyncStatus === 'error'
        ? submission.sheetsSyncStatus
        : 'pending',
    sheetsSyncedAt: submission.sheetsSyncedAt ? String(submission.sheetsSyncedAt).slice(0, 64) : undefined,
    sheetsSyncError: submission.sheetsSyncError ? String(submission.sheetsSyncError).slice(0, 500) : undefined,
    createdAt: serverTimestamp(),
  },
    `worksheets/${wsId}/submissions/${subId}`
  );

  try {
    await setDoc(doc(db, 'worksheets', wsId, 'submissions', subId), payload);
    return { ...submission, id: subId, worksheetId: wsId };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `worksheets/${wsId}/submissions/${subId}`);
  }
}

/** Read only subcollections of worksheets belonging to the authenticated teacher.
 * Collection-group queries may be denied by existing rules (which require a
 * resource-specific worksheetId condition). Never relax those rules.
 */
async function listOwnWorksheetIdsForSubmissions(): Promise<string[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Giáo viên chưa đăng nhập để tải danh sách bài nộp.');
  const snap = await getDocsFromServer(query(collection(db, 'worksheets'), where('ownerUid', '==', uid)));
  return snap.docs.map(d => d.id);
}

function decodeSubmissionDocs(docs: Array<{ id: string; data(): any }>): WorksheetSubmission[] {
  return docs.map(d => {
    const data = decodeFromFirestore(d.data() as any);
    return { ...data, id: data.id || d.id } as WorksheetSubmission;
  });
}

function sortCloudSubmissions(rows: WorksheetSubmission[]): WorksheetSubmission[] {
  return [...rows].sort((a,b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
}

export async function fetchAllSubmissionsFromCloudStrict(): Promise<WorksheetSubmission[]> {
  const worksheetIds = await listOwnWorksheetIdsForSubmissions();
  const rows: WorksheetSubmission[] = [];
  // Bound concurrent reads; do not silently drop older student records.
  for (let i = 0; i < worksheetIds.length; i += 5) {
    const group = await Promise.all(worksheetIds.slice(i, i + 5).map(async wsId => {
      const snap = await getDocsFromServer(collection(db, 'worksheets', wsId, 'submissions'));
      return decodeSubmissionDocs(snap.docs);
    }));
    for (const items of group) rows.push(...items);
  }
  return sortCloudSubmissions(rows);
}

export function subscribeAllSubmissionsFromCloud(
  onData: (submissions: WorksheetSubmission[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!auth.currentUser) return () => {};
  let closed = false;
  const unsubscribes: Array<() => void> = [];
  const rowsByWorksheet = new Map<string, WorksheetSubmission[]>();
  listOwnWorksheetIdsForSubmissions().then(ids => {
    if (closed) return;
    if (!ids.length) { onData([]); return; }
    for (const id of ids) {
      const unsubscribe = onSnapshot(
        collection(db, 'worksheets', id, 'submissions'),
        snap => {
          if (closed) return;
          rowsByWorksheet.set(id, decodeSubmissionDocs(snap.docs));
          // Do not report a partial list as complete while an initial read is pending.
          if (rowsByWorksheet.size === ids.length) {
            onData(sortCloudSubmissions(Array.from(rowsByWorksheet.values()).flat()));
          }
        },
        err => {
          if (!closed) onError?.(err);
        }
      );
      unsubscribes.push(unsubscribe);
    }
  }).catch(err => { if (!closed) onError?.(err); });
  return () => {
    closed = true;
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}

export async function fetchAllSubmissionsFromCloud(): Promise<WorksheetSubmission[]> {
  if (!auth.currentUser) return [];
  try {
    return await fetchAllSubmissionsFromCloudStrict();
  } catch (err) {
    console.warn('[Firestore] fetchAllSubmissionsFromCloud failed:', err);
    return [];
  }
}

export async function updateSubmissionInCloud(
  worksheetId: string,
  subId: string,
  updates: Partial<WorksheetSubmission>
): Promise<void> {
  const wsId = sanitizeFirestoreId(worksheetId, 'ws');
  const sId = sanitizeFirestoreId(subId, 'sub');
  const payload = sanitizeForFirestore(
    {
      ...(updates.score !== undefined && Number.isFinite(Number(updates.score))
        ? { score: Math.min(10, Math.max(0, Number(updates.score))) }
        : {}),
      ...(updates.provisionalScore !== undefined && Number.isFinite(Number(updates.provisionalScore))
        ? { provisionalScore: Math.min(10, Math.max(0, Number(updates.provisionalScore))) }
        : {}),
      ...(updates.officialScore !== undefined && Number.isFinite(Number(updates.officialScore))
        ? { officialScore: Math.min(10, Math.max(0, Number(updates.officialScore))) }
        : {}),
      ...(updates.stars === 1 || updates.stars === 2 || updates.stars === 3 ? { stars: updates.stars } : {}),
      ...(updates.teacherComment !== undefined
        ? { teacherComment: String(updates.teacherComment).slice(0, 2000) }
        : {}),
      ...(updates.questionNotes !== undefined && updates.questionNotes && typeof updates.questionNotes === 'object'
        ? { questionNotes: updates.questionNotes }
        : {}),
      ...(typeof updates.remediationCompleted === 'boolean'
        ? { remediationCompleted: updates.remediationCompleted }
        : {}),
      ...(updates.remediationAt !== undefined
        ? { remediationAt: String(updates.remediationAt).slice(0, 64) }
        : {}),
      ...(updates.teacherReviewedAt !== undefined
        ? { teacherReviewedAt: String(updates.teacherReviewedAt).slice(0, 64) }
        : {}),
      ...(updates.exerciseScores !== undefined ? { exerciseScores: updates.exerciseScores } : {}),
      ...(updates.status !== undefined ? { status: normalizeSubmissionStatus(updates.status) } : {}),
      ...(updates.sheetsSyncStatus !== undefined ? { sheetsSyncStatus: updates.sheetsSyncStatus } : {}),
      ...(updates.sheetsSyncedAt !== undefined ? { sheetsSyncedAt: String(updates.sheetsSyncedAt).slice(0, 64) } : {}),
      ...(updates.sheetsSyncError !== undefined ? { sheetsSyncError: String(updates.sheetsSyncError).slice(0, 500) } : {}),
      updatedAt: serverTimestamp(),
    },
    `worksheets/${wsId}/submissions/${sId}`
  );

  try {
    await updateDoc(doc(db, 'worksheets', wsId, 'submissions', sId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `worksheets/${wsId}/submissions/${sId}`);
  }
}

export async function markSubmissionsSheetsStatusInCloud(
  entries: Array<{ worksheetId: string; id: string }>,
  status: 'pending' | 'synced' | 'error',
  syncedAt?: string,
  errorMsg?: string
): Promise<void> {
  if (!auth.currentUser || entries.length === 0) return;
  await Promise.allSettled(
    entries.map((e) =>
      updateSubmissionInCloud(e.worksheetId, e.id, {
        sheetsSyncStatus: status,
        ...(syncedAt ? { sheetsSyncedAt: syncedAt } : {}),
        ...(status === 'error' && errorMsg ? { sheetsSyncError: errorMsg.slice(0, 500) } : {}),
      })
    )
  );
}

export async function deleteSubmissionInCloud(worksheetId: string, subId: string): Promise<void> {
  const wsId = sanitizeFirestoreId(worksheetId, 'ws');
  const sId = sanitizeFirestoreId(subId, 'sub');
  try {
    await deleteDoc(doc(db, 'worksheets', wsId, 'submissions', sId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `worksheets/${wsId}/submissions/${sId}`);
  }
}

export async function clearWorksheetSubmissionsInCloud(worksheetId: string): Promise<void> {
  const wsId = sanitizeFirestoreId(worksheetId, 'ws');
  try {
    const snap = await getDocsFromServer(collection(db, 'worksheets', wsId, 'submissions'));
    await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `worksheets/${wsId}/submissions`);
  }
}

// ======================================================
// GAMES & SESSIONS
// ======================================================

export async function saveGameToCloud(game: GameItem): Promise<GameItem> {
  const ownerUid = getCurrentTeacherUid();
  const gameId = sanitizeFirestoreId(game.id, 'game');
  const shareCode = game.shareCode
    ? sanitizeFirestoreId(game.shareCode.trim().toUpperCase(), 'PIN')
    : undefined;

  const basePayload = {
    id: gameId,
    shareCode,
    title: String(game.title || 'Trò chơi Tin học').slice(0, 300),
    grade: normalizeGradeValue(game.grade),
    lessonTitle: String(game.lessonTitle || 'Bài học Tin học').slice(0, 300),
    gameType: String(game.gameType || 'quiz_speed').slice(0, 64),
    difficulty: game.difficulty ? String(game.difficulty).slice(0, 64) : undefined,
    questions: Array.isArray(game.questions) ? game.questions.slice(0, 50) : [],
    memoryPairs: Array.isArray(game.memoryPairs) ? game.memoryPairs.slice(0, 50) : undefined,
    matchingPairs: Array.isArray(game.matchingPairs) ? game.matchingPairs.slice(0, 50) : undefined,
    sequenceItems: Array.isArray(game.sequenceItems) ? game.sequenceItems.slice(0, 50) : undefined,
    crosswordItems: Array.isArray(game.crosswordItems) ? game.crosswordItems.slice(0, 50) : undefined,
    timePerQuestionSeconds:
      typeof game.timePerQuestionSeconds === 'number' && Number.isFinite(game.timePerQuestionSeconds)
        ? Math.min(300, Math.max(5, Math.round(game.timePerQuestionSeconds)))
        : undefined,
    isPublished: typeof game.isPublished === 'boolean' ? game.isPublished : undefined,
    publishedAt: game.publishedAt ? String(game.publishedAt).slice(0, 64) : undefined,
    sourceMaterialId: game.sourceMaterialId
      ? sanitizeFirestoreId(game.sourceMaterialId, 'mat')
      : undefined,
    analysisVersion: game.analysisVersion ? String(game.analysisVersion).slice(0, 128) : undefined,
  };

  const gameRef = doc(db, 'games', gameId);
  try {
    const existing = await getDocFromServer(gameRef);
    if (existing.exists()) {
      await updateDoc(
        gameRef,
        sanitizeForFirestore(
          {
            shareCode: basePayload.shareCode,
            title: basePayload.title,
            grade: basePayload.grade,
            lessonTitle: basePayload.lessonTitle,
            gameType: basePayload.gameType,
            difficulty: basePayload.difficulty,
            questions: basePayload.questions,
            memoryPairs: basePayload.memoryPairs,
            matchingPairs: basePayload.matchingPairs,
            sequenceItems: basePayload.sequenceItems,
            crosswordItems: basePayload.crosswordItems,
            timePerQuestionSeconds: basePayload.timePerQuestionSeconds,
            isPublished: basePayload.isPublished,
            publishedAt: basePayload.publishedAt,
            sourceMaterialId: basePayload.sourceMaterialId,
            analysisVersion: basePayload.analysisVersion,
            updatedAt: serverTimestamp(),
          },
          `games/${gameId}`
        )
      );
    } else {
      await setDoc(
        gameRef,
        sanitizeForFirestore(
          {
            ...basePayload,
            ownerUid,
            createdAtIso: game.createdAt || new Date().toISOString(),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          `games/${gameId}`
        )
      );
    }

    if (shareCode) {
      await saveShareCodeMapping(shareCode, 'game', gameId);
    }
    return { ...game, id: gameId, ...(shareCode ? { shareCode } : {}) };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `games/${gameId}`);
  }
}

export async function setGamePublishStateInCloud(
  gameId: string,
  isPublished: boolean
): Promise<void> {
  getCurrentTeacherUid();
  const gId = sanitizeFirestoreId(gameId, 'game');
  try {
    await updateDoc(doc(db, 'games', gId), {
      isPublished: Boolean(isPublished),
      ...(isPublished ? { publishedAt: new Date().toISOString() } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `games/${gId}`);
  }
}

export async function resolveGameFromCloud(idOrPin: string): Promise<GameItem | null> {
  const cleaned = sanitizeFirestoreId(idOrPin.trim(), 'game');
  const upperPin = sanitizeFirestoreId(idOrPin.trim().toUpperCase(), 'PIN');
  try {
    const directSnap = await getDocFromServer(doc(db, 'games', cleaned));
    if (directSnap.exists()) {
      const data = decodeFromFirestore(directSnap.data() as any);
      return { ...data, createdAt: data.createdAtIso || new Date().toISOString() } as GameItem;
    }

    const codeSnap = await getDocFromServer(doc(db, 'shareCodes', upperPin));
    if (codeSnap.exists()) {
      const mapping = codeSnap.data() as { targetType?: string; targetId?: string };
      if (mapping.targetType === 'game' && mapping.targetId) {
        const gSnap = await getDocFromServer(doc(db, 'games', mapping.targetId));
        if (gSnap.exists()) {
          const data = decodeFromFirestore(gSnap.data() as any);
          return { ...data, createdAt: data.createdAtIso || new Date().toISOString() } as GameItem;
        }
      }
    }
    return null;
  } catch (err) {
    console.warn('[Firestore] resolveGameFromCloud failed:', err);
    return null;
  }
}

export async function submitGameSessionToCloud(
  gameId: string,
  session: GameSession,
  gameSnapshot?: GameItem
): Promise<GameSession> {
  const gId = sanitizeFirestoreId(gameId, 'game');
  const sessId = sanitizeFirestoreId(session.id || `sess-${Date.now()}`, 'sess');

  const gSnap = await getDocFromServer(doc(db, 'games', gId)).catch(() => null);
  if (!gSnap || !gSnap.exists()) {
    if (auth.currentUser && gameSnapshot) {
      await saveGameToCloud(gameSnapshot);
    } else {
      throw new Error(
        `Trò chơi (${gId}) chưa được đồng bộ lên Cloud Firestore. Vui lòng nhờ Thầy/Cô phát hành lại link/PIN trò chơi.`
      );
    }
  }

  const payload = sanitizeForFirestore(
    {
    id: sessId,
    gameId: gId,
    gameTitle: session.gameTitle ? String(session.gameTitle).slice(0, 300) : undefined,
    grade: normalizeGradeValue(session.grade),
    lessonTitle: String(session.lessonTitle || 'Bài học Tin học').slice(0, 300),
    gameType: session.gameType ? String(session.gameType).slice(0, 64) : undefined,
    studentKey: session.studentKey ? String(session.studentKey).slice(0, 200) : undefined,
    studentName: String(session.studentName || 'Học sinh').slice(0, 150),
    className: String(session.className || '3/1').slice(0, 50),
    computerNumber: session.computerNumber ? String(session.computerNumber).slice(0, 50) : undefined,
    avatar: session.avatar ? String(session.avatar).slice(0, 32) : undefined,
    score: Math.min(100000, Math.max(0, Math.round(Number(session.score) || 0))),
    correctCount: Math.min(100, Math.max(0, Math.round(Number(session.correctCount) || 0))),
    totalQuestions: Math.min(100, Math.max(1, Math.round(Number(session.totalQuestions) || 1))),
    totalMoves:
      typeof session.totalMoves === 'number'
        ? Math.min(1000, Math.max(0, Math.round(session.totalMoves)))
        : undefined,
    timeSpentSeconds:
      typeof session.timeSpentSeconds === 'number'
        ? Math.min(86400, Math.max(0, Math.round(session.timeSpentSeconds)))
        : undefined,
    maxStreak:
      typeof session.maxStreak === 'number'
        ? Math.min(100, Math.max(0, Math.round(session.maxStreak)))
        : undefined,
    answers: Array.isArray(session.answers) ? session.answers.slice(0, 100) : undefined,
    questionSnapshots:
      session.questionSnapshots && typeof session.questionSnapshots === 'object'
        ? session.questionSnapshots
        : undefined,
    playedAt: String(session.playedAt || new Date().toISOString()).slice(0, 64),
    version: session.version ? String(session.version).slice(0, 128) : undefined,
    incorrectCount:
      typeof session.incorrectCount === 'number'
        ? Math.min(100, Math.max(0, Math.round(session.incorrectCount)))
        : undefined,
    partialCount:
      typeof session.partialCount === 'number'
        ? Math.min(100, Math.max(0, Math.round(session.partialCount)))
        : undefined,
    unansweredCount:
      typeof session.unansweredCount === 'number'
        ? Math.min(100, Math.max(0, Math.round(session.unansweredCount)))
        : undefined,
    idempotencyKey: session.idempotencyKey ? String(session.idempotencyKey).slice(0, 128) : undefined,
    verifiedByServer: typeof session.verifiedByServer === 'boolean' ? session.verifiedByServer : undefined,
    sheetsSyncStatus:
      session.sheetsSyncStatus === 'synced' ||
      session.sheetsSyncStatus === 'pending' ||
      session.sheetsSyncStatus === 'error'
        ? session.sheetsSyncStatus
        : 'pending',
    sheetsSyncedAt: session.sheetsSyncedAt ? String(session.sheetsSyncedAt).slice(0, 64) : undefined,
    createdAt: serverTimestamp(),
  },
    `games/${gId}/sessions/${sessId}`
  );

  try {
    await setDoc(doc(db, 'games', gId, 'sessions', sessId), payload);
    return { ...session, id: sessId, gameId: gId };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `games/${gId}/sessions/${sessId}`);
  }
}

export async function fetchAllGameSessionsFromCloudStrict(): Promise<GameSession[]> {
  if (!auth.currentUser) {
    throw new Error('Giáo viên chưa đăng nhập để tải kết quả trò chơi.');
  }
  const snap = await getDocsFromServer(query(collectionGroup(db, 'sessions'), limit(500)));
  return snap.docs
    .map((d) => {
      const data = decodeFromFirestore(d.data() as any);
      return { ...data, id: data.id || d.id } as GameSession;
    })
    .sort((a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime());
}

export function subscribeAllGameSessionsFromCloud(
  onData: (sessions: GameSession[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!auth.currentUser) return () => {};
  const q = query(collectionGroup(db, 'sessions'), limit(500));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => {
          const data = decodeFromFirestore(d.data() as any);
          return { ...data, id: data.id || d.id } as GameSession;
        })
        .sort((a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime());
      onData(list);
    },
    (err) => {
      console.warn('[Firestore] subscribeAllGameSessionsFromCloud error:', err);
      onError?.(err);
    }
  );
}

export async function updateGameSessionInCloud(
  gameId: string,
  sessionId: string,
  updates: Partial<GameSession>
): Promise<void> {
  const gId = sanitizeFirestoreId(gameId, 'game');
  const sId = sanitizeFirestoreId(sessionId, 'sess');
  const payload = sanitizeForFirestore(
    {
      ...(updates.teacherComment !== undefined
        ? { teacherComment: String(updates.teacherComment).slice(0, 2000) }
        : {}),
      ...(updates.questionNotes !== undefined && updates.questionNotes && typeof updates.questionNotes === 'object'
        ? { questionNotes: updates.questionNotes }
        : {}),
      ...(typeof updates.remediationCompleted === 'boolean'
        ? { remediationCompleted: updates.remediationCompleted }
        : {}),
      ...(updates.remediationAt !== undefined
        ? { remediationAt: String(updates.remediationAt).slice(0, 64) }
        : {}),
      ...(updates.teacherReviewedAt !== undefined
        ? { teacherReviewedAt: String(updates.teacherReviewedAt).slice(0, 64) }
        : {}),
      ...(updates.sheetsSyncStatus !== undefined ? { sheetsSyncStatus: updates.sheetsSyncStatus } : {}),
      ...(updates.sheetsSyncedAt !== undefined ? { sheetsSyncedAt: String(updates.sheetsSyncedAt).slice(0, 64) } : {}),
      updatedAt: serverTimestamp(),
    },
    `games/${gId}/sessions/${sId}`
  );
  try {
    await updateDoc(doc(db, 'games', gId, 'sessions', sId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `games/${gId}/sessions/${sId}`);
  }
}

export async function markGameSessionsSheetsStatusInCloud(
  entries: Array<{ gameId: string; id: string }>,
  status: 'pending' | 'synced' | 'error',
  syncedAt?: string
): Promise<void> {
  if (!auth.currentUser || entries.length === 0) return;
  await Promise.allSettled(
    entries.map((e) => {
      const gId = sanitizeFirestoreId(e.gameId, 'game');
      const sId = sanitizeFirestoreId(e.id, 'sess');
      return updateDoc(
        doc(db, 'games', gId, 'sessions', sId),
        sanitizeForFirestore(
          {
            sheetsSyncStatus: status,
            ...(syncedAt ? { sheetsSyncedAt: String(syncedAt).slice(0, 64) } : {}),
            updatedAt: serverTimestamp(),
          },
          `games/${gId}/sessions/${sId}`
        )
      );
    })
  );
}

export async function fetchAllGameSessionsFromCloud(): Promise<GameSession[]> {
  if (!auth.currentUser) return [];
  try {
    return await fetchAllGameSessionsFromCloudStrict();
  } catch (err) {
    console.warn('[Firestore] fetchAllGameSessionsFromCloud failed:', err);
    return [];
  }
}

export async function deleteGameSessionInCloud(gameId: string, sessionId: string): Promise<void> {
  const gId = sanitizeFirestoreId(gameId, 'game');
  const sId = sanitizeFirestoreId(sessionId, 'sess');
  try {
    await deleteDoc(doc(db, 'games', gId, 'sessions', sId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `games/${gId}/sessions/${sId}`);
  }
}

export async function clearGameSessionsInCloud(gameId: string): Promise<void> {
  const gId = sanitizeFirestoreId(gameId, 'game');
  try {
    const snap = await getDocsFromServer(collection(db, 'games', gId, 'sessions'));
    await Promise.all(snap.docs.map((d) => deleteDoc(d.ref)));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `games/${gId}/sessions`);
  }
}

// ======================================================
// LESSON MATERIALS (STRIPPING LARGE BASE64 BLOBS)
// ======================================================

export async function saveMaterialToCloudStrict(material: LessonMaterial): Promise<CloudWriteResult> {
  if (!auth.currentUser) {
    return {
      ok: false,
      code: 'unauthenticated',
      error: 'Giáo viên chưa đăng nhập Google nên chưa thể lưu tài liệu lên Cloud Firestore.',
    };
  }
  const ownerUid = auth.currentUser.uid;
  const matId = sanitizeFirestoreId(material.id, 'mat');
  const cleanFiles = (material.files || []).slice(0, 20).map((f) => ({
    id: f.id,
    name: String(f.name || '').slice(0, 300),
    mimeType: String(f.mimeType || '').slice(0, 128),
    sizeBytes: Number(f.sizeBytes ?? (f as any).size ?? 0),
    uploadedAt: f.uploadedAt || new Date().toISOString(),
    extractedText: f.extractedText ? String(f.extractedText).slice(0, 12000) : undefined,
  }));
  const cleanSourceType: 'existing' | 'upload' | 'manual' =
    material.sourceType === 'upload' || material.sourceType === 'manual' ? material.sourceType : 'existing';
  const cleanAnalysis =
    material.analysis && typeof material.analysis === 'object' ? material.analysis : {};

  const payload = {
    id: matId,
    grade: normalizeGradeValue(material.grade),
    lessonTitle: String(material.lessonTitle || 'Bài học Tin học').slice(0, 300),
    schoolYear: material.schoolYear ? String(material.schoolYear).slice(0, 64) : undefined,
    bookSeries: material.bookSeries ? String(material.bookSeries).slice(0, 120) : undefined,
    documentVersion: material.documentVersion ? String(material.documentVersion).slice(0, 64) : undefined,
    tags: Array.isArray(material.tags) ? material.tags.slice(0, 30).map((t) => String(t).slice(0, 60)) : undefined,
    sourceType: cleanSourceType,
    manualText: material.manualText ? String(material.manualText).slice(0, 40000) : undefined,
    files: cleanFiles,
    analysis: cleanAnalysis,
  };

  const ref = doc(db, 'materials', matId);
  try {
    const existing = await getDocFromServer(ref);
    if (existing.exists()) {
      await updateDoc(
        ref,
        sanitizeForFirestore(
          {
            grade: payload.grade,
            lessonTitle: payload.lessonTitle,
            schoolYear: payload.schoolYear,
            bookSeries: payload.bookSeries,
            documentVersion: payload.documentVersion,
            tags: payload.tags,
            sourceType: payload.sourceType,
            manualText: payload.manualText,
            files: payload.files,
            analysis: payload.analysis,
            updatedAt: serverTimestamp(),
          },
          `materials/${matId}`
        )
      );
    } else {
      await setDoc(
        ref,
        sanitizeForFirestore(
          {
            ...payload,
            ownerUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          `materials/${matId}`
        )
      );
    }
    return { ok: true };
  } catch (err) {
    const info = classifyCloudError(err);
    console.warn('[Firestore] saveMaterialToCloudStrict failed:', err);
    return { ok: false, code: info.code, error: info.message };
  }
}

export async function saveMaterialToCloud(material: LessonMaterial): Promise<void> {
  const res = await saveMaterialToCloudStrict(material);
  if (!res.ok) {
    console.warn('[Firestore] saveMaterialToCloud warning:', res.error);
  }
}

export async function deleteMaterialFromCloud(materialId: string): Promise<void> {
  if (!auth.currentUser) return;
  const matId = sanitizeFirestoreId(materialId, 'mat');
  try {
    await deleteDoc(doc(db, 'materials', matId));
  } catch (err) {
    console.warn('[Firestore] deleteMaterialFromCloud warning:', err);
  }
}

// ======================================================
// GOOGLE SHEETS CONFIG
// ======================================================

export async function saveSheetsConfigToCloud(
  config: Partial<SheetsSyncConfig>,
  worksheetId?: string
): Promise<void> {
  if (!auth.currentUser) return;
  const ownerUid = auth.currentUser.uid;
  const cfgId = sanitizeFirestoreId(worksheetId || 'global', 'cfg');
  const ref = doc(db, 'sheetsConfigs', cfgId);
  try {
    const existing = await getDocFromServer(ref);
    const body = sanitizeForFirestore(
      {
        webAppUrl: config.webAppUrl ? String(config.webAppUrl).slice(0, 1000) : undefined,
        spreadsheetId: config.spreadsheetId ? String(config.spreadsheetId).slice(0, 200) : undefined,
        spreadsheetUrl: config.spreadsheetUrl ? String(config.spreadsheetUrl).slice(0, 1000) : undefined,
        spreadsheetName: config.spreadsheetName ? String(config.spreadsheetName).slice(0, 300) : undefined,
        lastSyncedAt: config.lastSyncedAt ? String(config.lastSyncedAt).slice(0, 64) : undefined,
        lastStatus: config.lastStatus ? String(config.lastStatus).slice(0, 64) : undefined,
        totalSynced:
          typeof config.totalSynced === 'number' && Number.isFinite(config.totalSynced)
            ? Math.max(0, config.totalSynced)
            : undefined,
        updatedAt: serverTimestamp(),
      },
      `sheetsConfigs/${cfgId}`
    );
    if (existing.exists()) {
      await updateDoc(ref, body);
    } else {
      await setDoc(ref, sanitizeForFirestore({ id: cfgId, ownerUid, ...body }, `sheetsConfigs/${cfgId}`));
    }
  } catch (err) {
    console.warn('[Firestore] saveSheetsConfigToCloud warning:', err);
  }
}

export async function getSheetsConfigFromCloud(worksheetId?: string): Promise<SheetsSyncConfig | null> {
  if (!auth.currentUser) return null;
  const cfgId = sanitizeFirestoreId(worksheetId || 'global', 'cfg');
  try {
    const snap = await getDocFromServer(doc(db, 'sheetsConfigs', cfgId));
    if (snap.exists()) {
      return decodeFromFirestore(snap.data() as SheetsSyncConfig);
    }
    if (worksheetId) {
      const globalSnap = await getDocFromServer(doc(db, 'sheetsConfigs', 'global'));
      if (globalSnap.exists()) return decodeFromFirestore(globalSnap.data() as SheetsSyncConfig);
    }
    return null;
  } catch {
    return null;
  }
}

// ======================================================
// COMPACT MATERIAL ANALYSIS JOBS (NO BASE64 BINARIES)
// ======================================================

function compactJobForFirestore(job: any) {
  const safeChunks = Array.isArray(job?.chunks)
    ? job.chunks.slice(0, 80).map((c: any, idx: number) => ({
        index: typeof c?.index === 'number' ? c.index : idx,
        label: String(c?.label || `Phần ${idx + 1}`).slice(0, 200),
        pageNumbers: Array.isArray(c?.pageNumbers) ? c.pageNumbers.slice(0, 30).map(Number).filter(Number.isFinite) : [],
        imageCount: Number(c?.imageCount || 0),
        textLength: Number(c?.textLength || 0),
        payloadBytes: Number(c?.payloadBytes || 0),
        status: c?.status === 'completed' ? 'completed' : c?.status === 'failed' ? 'failed' : 'pending',
        attempts: Number(c?.attempts || 0),
        adaptiveStage: Number(c?.adaptiveStage || 0),
        lastError: c?.lastError ? String(c.lastError).slice(0, 800) : undefined,
        lastErrorStatus: typeof c?.lastErrorStatus === 'number' ? c.lastErrorStatus : undefined,
        durationMs: typeof c?.durationMs === 'number' ? Math.max(0, c.durationMs) : undefined,
        modelUsed: c?.modelUsed ? String(c.modelUsed).slice(0, 120) : undefined,
        origin: c?.origin === 'teacher_manual' ? 'teacher_manual' : c?.status === 'completed' ? 'ai' : undefined,
        teacherNote: c?.teacherNote ? String(c.teacherNote).slice(0, 600) : undefined,
        editedAt: c?.editedAt ? String(c.editedAt).slice(0, 64) : undefined,
        result: c?.result && typeof c.result === 'object' ? c.result : undefined,
      }))
    : [];

  return {
    grade: normalizeGradeValue(job?.grade),
    lessonTitle: String(job?.lessonTitle || 'Bài học Tin học').slice(0, 300),
    schoolYear: job?.schoolYear ? String(job.schoolYear).slice(0, 64) : undefined,
    sourceType: (job?.sourceType === 'manual' ? 'manual' : 'upload') as 'upload' | 'manual',
    contentHash: job?.contentHash ? String(job.contentHash).slice(0, 128) : undefined,
    extractionMethod: job?.extractionMethod ? String(job.extractionMethod).slice(0, 64) : undefined,
    totalPages: Math.max(0, Math.min(500, Number(job?.totalPages || 0))),
    isScannedPdf: Boolean(job?.isScannedPdf),
    ocrPages: Array.isArray(job?.ocrPages) ? job.ocrPages.slice(0, 100).map(Number).filter(Number.isFinite) : [],
    status: (
      ['pending', 'running', 'paused_error', 'paused_service', 'completed', 'cancelled'].includes(job?.status)
        ? job.status
        : 'paused_error'
    ) as 'pending' | 'running' | 'paused_error' | 'paused_service' | 'completed' | 'cancelled',
    failedStage: job?.failedStage ? String(job.failedStage).slice(0, 64) : undefined,
    lastError: job?.lastError ? String(job.lastError).slice(0, 2000) : undefined,
    lastErrorStatus: typeof job?.lastErrorStatus === 'number' ? Math.max(0, Math.min(600, job.lastErrorStatus)) : undefined,
    lastErrorRetryable: typeof job?.lastErrorRetryable === 'boolean' ? job.lastErrorRetryable : undefined,
    quotaKind: job?.quotaKind ? String(job.quotaKind).slice(0, 64) : undefined,
    retrySource: job?.retrySource ? String(job.retrySource).slice(0, 64) : undefined,
    quotaMetric: job?.quotaMetric ? String(job.quotaMetric).slice(0, 300) : undefined,
    retryAfterMs: typeof job?.retryAfterMs === 'number' && job.retryAfterMs >= 0 ? Math.min(86_400_000, job.retryAfterMs) : undefined,
    nextRetryAt: job?.nextRetryAt ? String(job.nextRetryAt).slice(0, 64) : undefined,
    pausedReason: job?.pausedReason ? String(job.pausedReason).slice(0, 64) : undefined,
    chunksCompleted: safeChunks.filter((c: any) => c.status === 'completed').length,
    chunksTotal: safeChunks.length,
    missingChunkLabels: safeChunks.filter((c: any) => c.status !== 'completed').map((c: any) => c.label).slice(0, 100),
    hasManualEntries: safeChunks.some((c: any) => c.status === 'completed' && c.origin === 'teacher_manual'),
    manualChunkCount: safeChunks.filter((c: any) => c.status === 'completed' && c.origin === 'teacher_manual').length,
    chunks: safeChunks,
    warnings: Array.isArray(job?.warnings) ? job.warnings.slice(0, 50).map((w: any) => String(w).slice(0, 500)) : [],
    materialId: job?.materialId ? String(job.materialId).slice(0, 128) : undefined,
    extractionDurationMs: Math.max(0, Number(job?.extractionDurationMs || 0)),
    totalDurationMs: Math.max(0, Number(job?.totalDurationMs || 0)),
  };
}

export async function saveMaterialJobToCloud(job: any): Promise<void> {
  if (!auth.currentUser || !job?.id) return;
  const ownerUid = auth.currentUser.uid;
  const jobId = sanitizeFirestoreId(job.id, 'mjob');
  const ref = doc(db, 'materialAnalysisJobs', jobId);
  try {
    const compact = compactJobForFirestore(job);
    const existing = await getDocFromServer(ref);
    if (existing.exists()) {
      await updateDoc(
        ref,
        sanitizeForFirestore(
          { ...compact, updatedAt: serverTimestamp() },
          `materialAnalysisJobs/${jobId}`
        )
      );
    } else {
      await setDoc(
        ref,
        sanitizeForFirestore(
          {
            id: jobId,
            ...compact,
            createdAtIso: job?.createdAt || new Date().toISOString(),
            ownerUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          `materialAnalysisJobs/${jobId}`
        )
      );
    }
  } catch (err) {
    console.warn('[Firestore] saveMaterialJobToCloud warning:', err);
  }
}

export async function getMaterialJobFromCloud(jobId: string): Promise<any | null> {
  if (!auth.currentUser || !jobId) return null;
  const safeId = sanitizeFirestoreId(jobId, 'mjob');
  try {
    const snap = await getDocFromServer(doc(db, 'materialAnalysisJobs', safeId));
    if (!snap.exists()) return null;
    const data = decodeFromFirestore(snap.data() as any);
    return {
      ...data,
      id: data.id || snap.id,
      createdAt: data.createdAtIso || undefined,
    };
  } catch (err) {
    console.warn('[Firestore] getMaterialJobFromCloud warning:', err);
    return null;
  }
}

export async function listPendingMaterialJobsFromCloud(filter?: {
  grade?: string;
  lessonTitle?: string;
  sourceType?: 'upload' | 'manual';
}): Promise<any[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  try {
    const q = query(
      collection(db, 'materialAnalysisJobs'),
      where('ownerUid', '==', uid),
      limit(20)
    );
    const snap = await getDocsFromServer(q);
    return snap.docs
      .map((d) => {
        const data = decodeFromFirestore(d.data() as any);
        return {
          ...data,
          id: data.id || d.id,
          createdAt: data.createdAtIso || undefined,
        };
      })
      .filter((j) => {
        if (j.status === 'completed' || j.status === 'cancelled') return false;
        if (filter?.grade && j.grade !== filter.grade) return false;
        if (filter?.lessonTitle && j.lessonTitle !== filter.lessonTitle) return false;
        if (filter?.sourceType && j.sourceType !== filter.sourceType) return false;
        return true;
      })
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  } catch (err) {
    console.warn('[Firestore] listPendingMaterialJobsFromCloud warning:', err);
    return [];
  }
}

export async function deleteMaterialJobFromCloud(jobId: string): Promise<void> {
  if (!auth.currentUser || !jobId) return;
  const safeId = sanitizeFirestoreId(jobId, 'mjob');
  try {
    await deleteDoc(doc(db, 'materialAnalysisJobs', safeId));
  } catch (err) {
    console.warn('[Firestore] deleteMaterialJobFromCloud warning:', err);
  }
}

// ======================================================
// LEARNING LIBRARY: MATERIALS LIST & SHARDED QUESTION BANK
// ======================================================

function stableHashId(raw: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(36)}${(h1 >>> 0).toString(36)}`;
}

export async function listAllMaterialsFromCloudStrict(): Promise<CloudListResult<LessonMaterial>> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    return {
      ok: false,
      items: [],
      code: 'unauthenticated',
      error: 'Giáo viên chưa đăng nhập Google.',
    };
  }
  try {
    const q = query(collection(db, 'materials'), where('ownerUid', '==', uid), limit(200));
    const snap = await getDocsFromServer(q);
    const items = snap.docs
      .map((d) => {
        const data = decodeFromFirestore(d.data() as any);
        return {
          ...data,
          id: data.id || d.id,
          createdAt: toIsoStringSafe(data.createdAt),
          updatedAt: toIsoStringSafe(data.updatedAt),
        } as LessonMaterial;
      })
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return { ok: true, items };
  } catch (err) {
    const info = classifyCloudError(err);
    console.warn('[Firestore] listAllMaterialsFromCloudStrict failed:', err);
    return { ok: false, items: [], code: info.code, error: info.message };
  }
}

export async function listAllMaterialsFromCloud(): Promise<LessonMaterial[]> {
  const res = await listAllMaterialsFromCloudStrict();
  return res.items;
}

function getSimpleQbItemDedupKey(bucket: string, item: any): string {
  if (!item || typeof item !== 'object') return '';
  const norm = (s: unknown) =>
    String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  switch (bucket) {
    case 'questions':
      return norm(item.question || item.prompt);
    case 'matchingPairs':
      return `${norm(item.leftText)}::${norm(item.rightText)}`;
    case 'memoryPairs':
      return `${norm(item.cardA?.text)}::${norm(item.cardB?.text)}`;
    case 'sequenceItems':
      return `${norm(item.prompt)}::${norm((item.steps || []).join('|'))}`;
    case 'crosswordItems':
      return norm(item.answer || item.displayAnswer || '').replace(/\s+/g, '');
    case 'worksheetExercises':
      return `${item.type || 'ex'}::${norm(item.questionText || item.content || item.title)}`;
    default:
      return norm(item.id || JSON.stringify(item).slice(0, 120));
  }
}

function parseIsoTimestampMs(v: unknown): number {
  if (typeof v !== 'string' || !v.trim()) return 0;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : 0;
}

export function isQuestionBankItemTeacherEdited(item: any): boolean {
  return Boolean(item && typeof item === 'object' && (item.editedByTeacher === true || Boolean(item.teacherEditedAt)));
}

function isExplicitlyApprovedQbItem(item: any): boolean {
  return Boolean(
    item &&
      typeof item === 'object' &&
      item.reviewStatus !== 'draft' &&
      item.reviewStatus !== 'needs_review' &&
      item.isApproved !== false &&
      (item.reviewStatus === 'approved' || item.isApproved === true)
  );
}

function resolveQbItemStatusSafe(item: any): 'approved' | 'draft' | 'needs_review' {
  if (isExplicitlyApprovedQbItem(item)) return 'approved';
  if (item?.reviewStatus === 'needs_review') return 'needs_review';
  if (item?.reviewStatus === 'draft') return 'draft';
  if (!item?.sourceMaterialId && !item?.sourceCitation) return 'needs_review';
  return 'draft';
}

/**
 * Deterministically merges two versions of the same Question Bank item.
 * - Non-teacher-edited/stale data NEVER overwrites teacher-edited content & answers.
 * - When both (or neither) are teacher-edited, the strictly newer timestamp wins.
 * - A newer explicit teacher edit can move an item back to draft.
 * - Never auto-approves items based on origin or missing status.
 */
export function mergeQuestionBankItemSafe(prev: any, incoming: any): any {
  const prevEdited = isQuestionBankItemTeacherEdited(prev);
  const incEdited = isQuestionBankItemTeacherEdited(incoming);
  const prevTs = parseIsoTimestampMs(prev?.teacherEditedAt || prev?.updatedAt);
  const incTs = parseIsoTimestampMs(incoming?.teacherEditedAt || incoming?.updatedAt);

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

  const prevStatus = resolveQbItemStatusSafe(prev);
  const incStatus = resolveQbItemStatusSafe(incoming);
  // Approval belongs to a content revision, not to the ID forever.
  const teacherRevisionStatus = prevEdited || incEdited
    ? prevEdited && incEdited && prevTs === incTs
      ? parseIsoTimestampMs(incoming?.updatedAt) > parseIsoTimestampMs(prev?.updatedAt)
        ? incStatus
        : parseIsoTimestampMs(prev?.updatedAt) > parseIsoTimestampMs(incoming?.updatedAt)
          ? prevStatus
          : prevStatus === incStatus ? prevStatus : 'draft'
      : resolveQbItemStatusSafe(winner)
    : null;
  const finalStatus: 'approved' | 'draft' | 'needs_review' =
    teacherRevisionStatus || (prevStatus === 'approved' || incStatus === 'approved'
      ? 'approved'
      : prevStatus === 'draft' || incStatus === 'draft' ? 'draft' : 'needs_review');

  const editedByTeacher = prevEdited || incEdited;
  const teacherEditedAt =
    parseIsoTimestampMs(incoming?.teacherEditedAt) > parseIsoTimestampMs(prev?.teacherEditedAt)
      ? incoming?.teacherEditedAt
      : prev?.teacherEditedAt || incoming?.teacherEditedAt;
  const latestUpdatedAt =
    parseIsoTimestampMs(incoming?.updatedAt) > parseIsoTimestampMs(prev?.updatedAt)
      ? incoming?.updatedAt
      : prev?.updatedAt || incoming?.updatedAt;

  return {
    ...loser,
    ...winner,
    id: prev?.id || incoming?.id,
    reviewStatus: finalStatus,
    isApproved: finalStatus === 'approved',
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
}

function mergeQbItemsPreservingApproved(bucket: string, existingItems: any[], incomingItems: any[]): any[] {
  const out: any[] = [];
  const byId = new Map<string, number>();
  const byKey = new Map<string, number>();

  const pushOrMerge = (item: any) => {
    if (!item || typeof item !== 'object') return;
    const idKey = item.id ? String(item.id).trim() : '';
    const dKey = getSimpleQbItemDedupKey(bucket, item);
    const idx =
      (idKey && byId.has(idKey) ? byId.get(idKey) : undefined) ??
      (dKey && byKey.has(dKey) ? byKey.get(dKey) : undefined);

    if (idx !== undefined) {
      out[idx] = mergeQuestionBankItemSafe(out[idx], item);
      return;
    }

    if (!idKey && !dKey) return;
    const newIdx = out.length;
    out.push(item);
    if (idKey) byId.set(idKey, newIdx);
    if (dKey) byKey.set(dKey, newIdx);
  };

  for (const prev of existingItems) pushOrMerge(prev);
  for (const inc of incomingItems) pushOrMerge(inc);
  return out;
}

export async function saveQuestionBankEntryToCloudStrict(
  entry: any,
  options?: { mergeExisting?: boolean }
): Promise<CloudWriteResult> {
  if (!auth.currentUser) {
    return {
      ok: false,
      savedShards: 0,
      totalShards: 0,
      code: 'unauthenticated',
      error: 'Giáo viên chưa đăng nhập Google nên chưa thể lưu ngân hàng câu hỏi lên Cloud Firestore.',
    };
  }
  if (!entry?.key || !Array.isArray(entry.items)) {
    return {
      ok: false,
      savedShards: 0,
      totalShards: 0,
      code: 'invalid-argument',
      error: 'Dữ liệu nhóm ngân hàng câu hỏi không hợp lệ.',
    };
  }

  const ownerUid = auth.currentUser.uid;
  const bankKey = String(entry.key).slice(0, 500);
  const baseId = `qb-${stableHashId(String(entry.key))}`;

  let itemsToSave: any[] = [...entry.items];

  // Safely merge with existing cloud shards for the same bankKey so partial/cold-start writes never wipe earlier questions or downgrade approved status
  if (options?.mergeExisting) {
    try {
      const qExisting = query(
        collection(db, 'questionBank'),
        where('ownerUid', '==', ownerUid),
        where('bankKey', '==', bankKey),
        limit(50)
      );
      const existingSnap = await getDocsFromServer(qExisting);
      if (!existingSnap.empty) {
        const existingItems: any[] = [];
        existingSnap.docs
          .map((d) => decodeFromFirestore(d.data() as any))
          .sort((a, b) => Number(a.shardIndex || 0) - Number(b.shardIndex || 0))
          .forEach((s) => {
            if (Array.isArray(s.items)) existingItems.push(...s.items);
          });
        itemsToSave = mergeQbItemsPreservingApproved(String(entry.bucket || ''), existingItems, itemsToSave);
      }
    } catch (err) {
      // Do not fail silently — if we cannot read existing shards because of auth/permission, return error honestly
      const info = classifyCloudError(err);
      // Never write a possibly incomplete bank after any failed pre-read.
      return { ok: false, savedShards: 0, totalShards: 0, code: info.code, error: info.message };
    }
  }

  const shards = shardQuestionBankItemsByCountAndBytes(
    itemsToSave,
    QUESTION_BANK_SHARD_MAX_ITEMS,
    QUESTION_BANK_SHARD_MAX_BYTES
  );
  const totalShards = shards.length;
  let savedCount = 0;
  let firstError: { code: CloudErrorCode; message: string } | null = null;

  for (let shardIdx = 0; shardIdx < totalShards; shardIdx++) {
    const shardItems = shards[shardIdx];
    const shardId = sanitizeFirestoreId(`${baseId}-p${shardIdx}`, 'qb');
    const ref = doc(db, 'questionBank', shardId);
    const body = {
      bankKey,
      shardIndex: shardIdx,
      grade: normalizeGradeValue(entry.grade),
      lessonTitle: String(entry.lessonTitle || 'Bài học Tin học').slice(0, 300),
      sourceMaterialId: entry.sourceMaterialId ? String(entry.sourceMaterialId).slice(0, 128) : undefined,
      analysisVersion: entry.analysisVersion ? String(entry.analysisVersion).slice(0, 128) : undefined,
      difficulty: entry.difficulty ? String(entry.difficulty).slice(0, 64) : undefined,
      includeExtensionQuestions: Boolean(entry.includeExtensionQuestions),
      bucket: entry.bucket,
      items: shardItems,
    };
    try {
      const existing = await getDocFromServer(ref);
      if (existing.exists()) {
        await updateDoc(ref, sanitizeForFirestore({ ...body, updatedAt: serverTimestamp() }, `questionBank/${shardId}`));
      } else {
        await setDoc(
          ref,
          sanitizeForFirestore(
            { id: shardId, ...body, ownerUid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
            `questionBank/${shardId}`
          )
        );
      }
      savedCount++;
    } catch (err) {
      const info = classifyCloudError(err);
      if (!firstError) firstError = info;
      console.warn(`[Firestore] saveQuestionBankEntryToCloudStrict shard ${shardIdx} failed:`, err);
    }
  }

  if (savedCount < totalShards || firstError) {
    return {
      ok: false,
      savedShards: savedCount,
      totalShards,
      code: firstError?.code || 'unknown',
      error: firstError?.message || `Chỉ lưu được ${savedCount}/${totalShards} phần dữ liệu lên Cloud Firestore.`,
    };
  }
  return { ok: true, savedShards: savedCount, totalShards };
}

export async function saveQuestionBankEntryToCloud(entry: any): Promise<number> {
  const res = await saveQuestionBankEntryToCloudStrict(entry, { mergeExisting: true });
  return res.savedShards || 0;
}

export async function listQuestionBankFromCloudStrict(): Promise<CloudListResult<any>> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    return {
      ok: false,
      items: [],
      code: 'unauthenticated',
      error: 'Giáo viên chưa đăng nhập Google.',
    };
  }
  try {
    const q = query(collection(db, 'questionBank'), where('ownerUid', '==', uid), limit(300));
    const snap = await getDocsFromServer(q);
    const grouped = new Map<string, any>();
    const shards = snap.docs
      .map((d) => decodeFromFirestore(d.data() as any))
      .sort((a, b) => Number(a.shardIndex || 0) - Number(b.shardIndex || 0));

    for (const s of shards) {
      const key = String(s.bankKey || s.id);
      const createdAtIso = toIsoStringSafe(s.createdAt);
      const updatedAtIso = toIsoStringSafe(s.updatedAt, createdAtIso);
      const existing = grouped.get(key);
      if (!existing) {
        grouped.set(key, {
          key,
          grade: s.grade,
          lessonTitle: s.lessonTitle,
          sourceMaterialId: s.sourceMaterialId || 'library-manual',
          analysisVersion: s.analysisVersion || 'v1',
          difficulty: s.difficulty || 'Vừa',
          includeExtensionQuestions: Boolean(s.includeExtensionQuestions),
          bucket: s.bucket,
          items: Array.isArray(s.items) ? [...s.items] : [],
          createdAt: createdAtIso,
          updatedAt: updatedAtIso,
        });
      } else {
        if (Array.isArray(s.items)) {
          existing.items = mergeQbItemsPreservingApproved(String(existing.bucket || s.bucket || ''), existing.items, s.items);
        }
        if (updatedAtIso > existing.updatedAt) existing.updatedAt = updatedAtIso;
      }
    }
    return { ok: true, items: Array.from(grouped.values()) };
  } catch (err) {
    const info = classifyCloudError(err);
    console.warn('[Firestore] listQuestionBankFromCloudStrict failed:', err);
    return { ok: false, items: [], code: info.code, error: info.message };
  }
}

export async function listQuestionBankFromCloud(): Promise<any[]> {
  const res = await listQuestionBankFromCloudStrict();
  return res.items;
}

// ======================================================
// PENDING CLOUD SYNC QUEUE (retry failed writes with 0 Gemini calls)
// ======================================================
const PENDING_CLOUD_SYNC_KEY = 'tin_hoc_library_pending_sync_v1';

export interface PendingCloudSyncItem {
  id: string;
  kind: 'material' | 'questionBank';
  label: string;
  payload: any;
  attempts: number;
  lastError?: string;
  lastCode?: CloudErrorCode;
  updatedAt: string;
}

function readPendingSyncRaw(): PendingCloudSyncItem[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(PENDING_CLOUD_SYNC_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingSyncRaw(items: PendingCloudSyncItem[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(PENDING_CLOUD_SYNC_KEY, JSON.stringify(items.slice(-60)));
  } catch {
    // localStorage quota exceeded — keep app usable
  }
}

export function getPendingCloudSyncQueue(): PendingCloudSyncItem[] {
  return readPendingSyncRaw();
}

export function enqueuePendingCloudSync(item: {
  id: string;
  kind: 'material' | 'questionBank';
  label: string;
  payload: any;
  lastError?: string;
  lastCode?: CloudErrorCode;
}): void {
  const current = readPendingSyncRaw();
  const idx = current.findIndex((x) => x.id === item.id && x.kind === item.kind);
  const now = new Date().toISOString();
  if (idx >= 0) {
    const prev = current[idx];
    let mergedPayload = item.payload;
    if (item.kind === 'questionBank' && prev.payload?.items && item.payload?.items) {
      mergedPayload = {
        ...prev.payload,
        ...item.payload,
        items: mergeQbItemsPreservingApproved(
          String(item.payload.bucket || prev.payload.bucket || ''),
          prev.payload.items,
          item.payload.items
        ),
      };
    }
    current[idx] = {
      ...prev,
      label: item.label,
      payload: mergedPayload,
      attempts: (prev.attempts || 0) + 1,
      lastError: item.lastError,
      lastCode: item.lastCode,
      updatedAt: now,
    };
  } else {
    current.push({
      id: item.id,
      kind: item.kind,
      label: item.label,
      payload: item.payload,
      attempts: 1,
      lastError: item.lastError,
      lastCode: item.lastCode,
      updatedAt: now,
    });
  }
  writePendingSyncRaw(current);
}

export function removePendingCloudSync(kind: 'material' | 'questionBank', id: string): void {
  const current = readPendingSyncRaw().filter((x) => !(x.kind === kind && x.id === id));
  writePendingSyncRaw(current);
}

export async function retryPendingCloudSyncQueue(): Promise<{
  attempted: number;
  succeeded: number;
  failed: number;
  remaining: number;
  lastError?: string;
}> {
  const queue = readPendingSyncRaw();
  if (queue.length === 0) {
    return { attempted: 0, succeeded: 0, failed: 0, remaining: 0 };
  }
  let succeeded = 0;
  let failed = 0;
  let lastError: string | undefined;
  const remaining: PendingCloudSyncItem[] = [];

  for (const item of queue) {
    const res =
      item.kind === 'material'
        ? await saveMaterialToCloudStrict(item.payload as LessonMaterial)
        : await saveQuestionBankEntryToCloudStrict(item.payload, { mergeExisting: true });
    if (res.ok) {
      succeeded++;
    } else {
      failed++;
      lastError = res.error;
      remaining.push({
        ...item,
        attempts: (item.attempts || 0) + 1,
        lastError: res.error,
        lastCode: res.code,
        updatedAt: new Date().toISOString(),
      });
    }
  }

  writePendingSyncRaw(remaining);
  return {
    attempted: queue.length,
    succeeded,
    failed,
    remaining: remaining.length,
    lastError,
  };
}

export async function syncLibraryToCloud(materials: LessonMaterial[], entries: any[]): Promise<{
  materialsSynced: number;
  materialsFailed: number;
  bankShardsSynced: number;
  bankEntriesFailed: number;
  errors: string[];
}> {
  if (!auth.currentUser) {
    throw new Error('Giáo viên chưa đăng nhập Google để đồng bộ Cloud Firestore.');
  }
  let materialsSynced = 0;
  let materialsFailed = 0;
  let bankShardsSynced = 0;
  let bankEntriesFailed = 0;
  const errors: string[] = [];

  for (const mat of materials) {
    const res = await saveMaterialToCloudStrict(mat);
    if (res.ok) {
      materialsSynced++;
      removePendingCloudSync('material', mat.id);
    } else {
      materialsFailed++;
      if (res.error) errors.push(`${mat.lessonTitle || mat.id}: ${res.error}`);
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
  for (const entry of entries) {
    const res = await saveQuestionBankEntryToCloudStrict(entry, { mergeExisting: true });
    bankShardsSynced += res.savedShards || 0;
    if (res.ok) {
      removePendingCloudSync('questionBank', String(entry.key));
    } else {
      bankEntriesFailed++;
      if (res.error) errors.push(`${entry.lessonTitle || entry.key}: ${res.error}`);
      enqueuePendingCloudSync({
        id: String(entry.key),
        kind: 'questionBank',
        label: `${entry.lessonTitle || 'Bài học'} (${entry.bucket || 'bank'})`,
        payload: entry,
        lastError: res.error,
        lastCode: res.code,
      });
    }
  }
  return { materialsSynced, materialsFailed, bankShardsSynced, bankEntriesFailed, errors };
}
