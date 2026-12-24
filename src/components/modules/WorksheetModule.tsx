import { getSchoolYear } from '../../utils/schoolYear';
import React from 'react';
import {
  FileText,
  Sparkles,
  Printer,
  Copy,
  Check,
  RefreshCw,
  Star,
  Eye,
  EyeOff,
  Download,
  Edit3,
  Plus,
  Trash2,
  Save,
  RotateCcw,
  CheckCircle,
  BookOpen,
  Share2,
  BarChart3,
  Users,
  X,
  ChevronUp,
  ChevronDown,
  Sliders,
  Layers,
  Settings2,
  Hash,
  HelpCircle,
  CheckSquare,
  Square,
  ListOrdered,
  ClipboardCheck,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Database,
  FolderOpen,
} from 'lucide-react';
import {
  GradeLevel,
  Worksheet,
  WorksheetExercise,
  StudentWorksheetSubmission,
  LessonMaterial,
  ContentQualityAuditReport,
  WorksheetFormatDistribution,
  WorksheetCognitiveDistribution,
  CreationMode,
} from '../../types';
import { LibraryService, onLibraryUpdated } from '../../services/libraryService';
import { WORKSHEET_TYPE_LABELS, getLibraryItemDedupKey, isLibraryItemApprovedByTeacher } from '../../utils/libraryCodec';
import { CURRICULUM_LESSONS, getCurriculumByGrade } from '../../data/curriculumData';
import { AIService } from '../../services/aiService';
import {
  MaterialService,
  WorksheetJobState,
  buildSlimMaterialSnapshot,
  sleepWithAbort,
} from '../../services/materialService';
import {
  validateWorksheetExercises,
  getEffectiveQuestionText,
  asCleanString,
  extractStructuredContentText,
  normalizeMatchingPairs,
  normalizeStringArray,
} from '../../services/worksheetValidator';
import { renderWorksheetPrintHtml, renderWorksheetWordHtml } from './worksheetRenderers';
import { WorksheetShareModal, PublishSyncStatus } from './WorksheetShareModal';
import { WorksheetEvaluationModal } from './WorksheetEvaluationModal';
import { LessonSourceSelector } from './LessonSourceSelector';
import { useLessonMaterial } from '../../contexts/LessonMaterialContext';
import { getTeacherAuthHeaders, fetchWithTeacherAuth } from '../../utils/authToken';
import { generateShareCode } from '../../utils/shareUtils';
import {
  saveWorksheetToCloud,
  setWorksheetPublishStateInCloud,
  fetchAllSubmissionsFromCloudStrict,
  subscribeAllSubmissionsFromCloud,
  updateSubmissionInCloud,
  deleteSubmissionInCloud,
  clearWorksheetSubmissionsInCloud,
} from '../../services/firestoreSyncService';

interface WorksheetModuleProps {
  currentGrade: GradeLevel;
  currentLesson: string;
  onLessonChange: (lesson: string) => void;
  onGradeChange?: (grade: GradeLevel) => void;
  onGradeAndLessonChange?: (grade: GradeLevel, lesson: string) => void;
  onOpenStudentPortal?: (ws: Worksheet) => void;
  onOpenLibrary?: () => void;
}

export const WorksheetModule: React.FC<WorksheetModuleProps> = ({
  currentGrade,
  currentLesson,
  onLessonChange,
  onGradeChange,
  onGradeAndLessonChange,
  onOpenStudentPortal,
  onOpenLibrary,
}) => {
  const [worksheetType, setWorksheetType] = React.useState<
    'Phiếu cá nhân' | 'Phiếu nhóm' | 'Phiếu thực hành' | 'Phiếu củng cố' | 'Phiếu vận dụng'
  >('Phiếu thực hành');

  // Custom question count (1 - 50, default 10)
  const [exerciseCount, setExerciseCount] = React.useState<number>(10);

  // Distribution across 7 formats
  const [formatDistribution, setFormatDistribution] = React.useState<WorksheetFormatDistribution>({
    multiple_choice: 4,
    true_false: 2,
    matching: 2,
    short_answer: 1,
    practice_task: 1,
    fill_in_blank: 0,
    ordering: 0,
  });

  // Distribution across 3 cognitive levels
  const [cognitiveDistribution, setCognitiveDistribution] = React.useState<WorksheetCognitiveDistribution>({
    recognition: 4,
    understanding: 3,
    application: 3,
  });

  // Toggle advanced distribution panel
  const [showAdvancedDistribution, setShowAdvancedDistribution] = React.useState(false);

  const [schoolName, setSchoolName] = React.useState(
    () => localStorage.getItem('tin_hoc_school_name') || 'TRƯỜNG TIỂU HỌC LẠC LONG QUÂN'
  );
  const [teacherName, setTeacherName] = React.useState(
    () => localStorage.getItem('tin_hoc_teacher_name') || 'Nguyễn Ân Nhân'
  );
  const [showAnswerKey, setShowAnswerKey] = React.useState(false);
  const [isEditing, setIsEditing] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [downloaded, setDownloaded] = React.useState(false);

  // Sharing & Evaluation Modals State
  const [isShareModalOpen, setIsShareModalOpen] = React.useState(false);
  const [isEvaluationModalOpen, setIsEvaluationModalOpen] = React.useState(false);
  const [isPreviewModalOpen, setIsPreviewModalOpen] = React.useState(false);
  const [submissions, setSubmissions] = React.useState<StudentWorksheetSubmission[]>([]);
  const [submissionsLoading, setSubmissionsLoading] = React.useState(false);
  const [submissionsLoadError, setSubmissionsLoadError] = React.useState<string | null>(null);
  const [isSubmissionsLive, setIsSubmissionsLive] = React.useState(false);

  // Source Material & Quality Audit State (Shared single source of truth across Worksheet & Game modules)
  const { activeMaterial, confirmationState } = useLessonMaterial();
  const [qualityReport, setQualityReport] = React.useState<ContentQualityAuditReport | null>(null);
  const [includeExtensionQuestions, setIncludeExtensionQuestions] = React.useState<boolean>(false);
  const [sharingInProgress, setSharingInProgress] = React.useState(false);
  const [publishStatus, setPublishStatus] = React.useState<PublishSyncStatus | null>(null);
  const [shareError, setShareError] = React.useState<string | null>(null);
  const [pendingApprovalBeforeShare, setPendingApprovalBeforeShare] = React.useState(false);
  const [regeneratingId, setRegeneratingId] = React.useState<string | null>(null);
  const [editingModalExercise, setEditingModalExercise] = React.useState<{
    index: number;
    exercise: WorksheetExercise;
  } | null>(null);
  const [reviewNotification, setReviewNotification] = React.useState<string | null>(null);
  const [generationError, setGenerationError] = React.useState<string | null>(null);
  const [activeJob, setActiveJob] = React.useState<WorksheetJobState | null>(null);
  const [elapsedMs, setElapsedMs] = React.useState<number>(0);
  const [batchStatusText, setBatchStatusText] = React.useState<string>('');
  const [serviceWaitUntil, setServiceWaitUntil] = React.useState<number | null>(null);
  const [serviceWaitSec, setServiceWaitSec] = React.useState<number>(0);
  const [creationMode, setCreationMode] = React.useState<CreationMode>('library');
  const [libraryPool, setLibraryPool] = React.useState<
    Array<{
      id: string;
      type: WorksheetExercise['type'];
      cognitiveLevel: 'Nhận biết' | 'Thông hiểu' | 'Vận dụng';
      text: string;
    }>
  >([]);
  const [libraryUnapprovedCount, setLibraryUnapprovedCount] = React.useState(0);
  const [libraryLoading, setLibraryLoading] = React.useState(false);
  const [librarySelectionMode, setLibrarySelectionMode] = React.useState<'random' | 'manual'>('random');
  const [selectedLibraryIds, setSelectedLibraryIds] = React.useState<string[]>([]);
  const [libraryTypeFilter, setLibraryTypeFilter] = React.useState<WorksheetExercise['type'][]>([]);
  const [libraryCognitiveFilter, setLibraryCognitiveFilter] = React.useState<
    Array<'Nhận biết' | 'Thông hiểu' | 'Vận dụng'>
  >([]);
  const generatingRef = React.useRef(false);
  const genAbortRef = React.useRef<AbortController | null>(null);
  const genStartAtRef = React.useRef<number>(0);

  const refreshWorksheetLibraryPool = React.useCallback(async () => {
    if (!currentLesson) return;
    setLibraryLoading(true);
    try {
      const res = await LibraryService.listQuestionBankMerged({
        grade: currentGrade,
        lessonTitle: currentLesson,
        sourceMaterialId: activeMaterial?.id,
        analysisVersion: activeMaterial?.analysis?.analysisVersion,
      });
      const seen = new Set<string>();
      const combined: Array<{
        id: string;
        type: WorksheetExercise['type'];
        cognitiveLevel: 'Nhận biết' | 'Thông hiểu' | 'Vận dụng';
        text: string;
      }> = [];
      let unapprovedCount = 0;
      for (const entry of res.items) {
        if (entry.bucket === 'worksheetExercises' && entry.item) {
          const ex = entry.item;
          const k = getLibraryItemDedupKey('worksheetExercises', ex);
          if (seen.has(k)) continue;
          seen.add(k);
          if (!isLibraryItemApprovedByTeacher(ex)) {
            unapprovedCount++;
            continue;
          }
          combined.push({
            id: String(ex.id || k),
            type: ex.type || 'multiple_choice',
            cognitiveLevel: (ex.cognitiveLevel as any) || 'Nhận biết',
            text: String(ex.questionText || ex.content || '').trim(),
          });
        }
      }
      for (const entry of res.items) {
        if (entry.bucket === 'questions' && entry.item) {
          const q = entry.item;
          if (!q.question || !Array.isArray(q.options) || q.options.length < 2) continue;
          const conv = { type: 'multiple_choice', questionText: q.question, content: q.question };
          const k = getLibraryItemDedupKey('worksheetExercises', conv);
          if (seen.has(k)) continue;
          seen.add(k);
          if (!isLibraryItemApprovedByTeacher(q)) {
            unapprovedCount++;
            continue;
          }
          combined.push({
            id: String(q.id || k),
            type: 'multiple_choice',
            cognitiveLevel: (q.cognitiveLevel as any) || 'Nhận biết',
            text: String(q.question).trim(),
          });
        }
      }
      setLibraryPool(combined);
      setLibraryUnapprovedCount(unapprovedCount);
      setSelectedLibraryIds((prev) => prev.filter((id) => combined.some((c) => c.id === id)));
    } catch {
      setLibraryPool([]);
      setLibraryUnapprovedCount(0);
    } finally {
      setLibraryLoading(false);
    }
  }, [currentGrade, currentLesson, activeMaterial?.id, activeMaterial?.analysis?.analysisVersion]);

  React.useEffect(() => {
    refreshWorksheetLibraryPool();
  }, [refreshWorksheetLibraryPool]);

  React.useEffect(() => {
    return onLibraryUpdated(() => {
      refreshWorksheetLibraryPool();
    });
  }, [refreshWorksheetLibraryPool]);

  const filteredLibraryPool = React.useMemo(() => {
    return libraryPool.filter((it) => {
      if (libraryTypeFilter.length > 0 && !libraryTypeFilter.includes(it.type)) return false;
      if (libraryCognitiveFilter.length > 0 && !libraryCognitiveFilter.includes(it.cognitiveLevel)) return false;
      return true;
    });
  }, [libraryPool, libraryTypeFilter, libraryCognitiveFilter]);

  const libraryCountsByType = React.useMemo(() => {
    const map: Record<string, number> = {};
    for (const it of libraryPool) {
      map[it.type] = (map[it.type] || 0) + 1;
    }
    return map;
  }, [libraryPool]);

  React.useEffect(() => {
    if (!serviceWaitUntil) {
      setServiceWaitSec(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((serviceWaitUntil - Date.now()) / 1000));
      setServiceWaitSec(rem);
      if (rem <= 0) {
        setServiceWaitUntil(null);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [serviceWaitUntil]);

  const getJobStorageKey = React.useCallback(
    (matId?: string) => (matId ? `tin_hoc_ws_active_job_${matId}` : ''),
    []
  );

  React.useEffect(() => {
    if (!loading) return;
    const timer = window.setInterval(() => {
      if (genStartAtRef.current > 0) {
        setElapsedMs(Date.now() - genStartAtRef.current);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [loading]);

  const persistJobLocally = React.useCallback((storageKey: string, job: WorksheetJobState | null) => {
    if (!storageKey) return;
    try {
      if (!job) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify(job));
    } catch {}
  }, []);

  const readPersistedJob = React.useCallback((storageKey: string): { id?: string; snapshot?: WorksheetJobState } | null => {
    if (!storageKey) return null;
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return null;
      if (raw.trim().startsWith('{')) {
        const parsed = JSON.parse(raw) as WorksheetJobState;
        if (parsed && parsed.id) return { id: parsed.id, snapshot: parsed };
      }
      return { id: raw.trim() };
    } catch {
      return null;
    }
  }, []);

  // Recover an interrupted/paused job across browser reloads AND serverless cold starts without losing saved valid questions
  React.useEffect(() => {
    if (!activeMaterial?.id || loading || generatingRef.current) return;
    const key = getJobStorageKey(activeMaterial.id);
    if (!key) return;
    const saved = readPersistedJob(key);
    if (!saved?.id) return;
    let cancelled = false;
    MaterialService.getWorksheetJob(saved.id).then((res) => {
      if (cancelled) return;
      const job = res?.job || saved.snapshot || null;
      if (!job) {
        persistJobLocally(key, null);
        return;
      }
      if (
        job.grade !== currentGrade ||
        job.lessonTitle !== currentLesson ||
        job.analysisVersion !== activeMaterial.analysis?.analysisVersion
      ) {
        return;
      }
      if (
        job.status === 'pending' ||
        job.status === 'paused_error' ||
        job.status === 'paused_service' ||
        job.status === 'running'
      ) {
        setActiveJob(job);
        persistJobLocally(key, job);
        if (job.status === 'paused_service' && job.nextRetryAt) {
          const t = Date.parse(job.nextRetryAt);
          if (Number.isFinite(t) && t > Date.now()) {
            setServiceWaitUntil(t);
          }
        }
        if (job.lastError) {
          setGenerationError(job.lastError);
        }
        setBatchStatusText(
          job.status === 'paused_service'
            ? `Đang tạm dừng chờ phục hồi dịch vụ AI — đã giữ ${job.validExercises.length}/${job.requestedCount} câu hợp lệ.`
            : `Đã khôi phục tiến độ: ${job.validExercises.length}/${job.requestedCount} câu hỏi hợp lệ đã lưu.`
        );
      } else {
        persistJobLocally(key, null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    activeMaterial?.id,
    activeMaterial?.analysis?.analysisVersion,
    currentGrade,
    currentLesson,
    getJobStorageKey,
    loading,
    persistJobLocally,
    readPersistedJob,
  ]);

  React.useEffect(() => {
    return () => {
      genAbortRef.current?.abort();
    };
  }, []);

  // Initialize clean empty worksheet (no static fallback questions)
  const [worksheet, setWorksheet] = React.useState<Worksheet>(() => ({
    id: `ws-init-${Date.now()}`,
    schoolName: localStorage.getItem('tin_hoc_school_name') || 'TRƯỜNG TIỂU HỌC LẠC LONG QUÂN',
    grade: currentGrade,
    lessonTitle: currentLesson,
    studentType: 'Phiếu thực hành',
    exercises: [],
    createdAt: new Date().toISOString(),
  }));

  // Sync if settings updated in another tab or module
  React.useEffect(() => {
    const handleStorageChange = () => {
      const storedSchool = localStorage.getItem('tin_hoc_school_name');
      const storedTeacher = localStorage.getItem('tin_hoc_teacher_name');
      if (storedSchool) setSchoolName(storedSchool);
      if (storedTeacher) setTeacherName(storedTeacher);
    };
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  // Guard against lesson bleeding: When grade or lesson changes, reset worksheet cleanly
  React.useEffect(() => {
    setQualityReport(null);
    setReviewNotification(null);

    setWorksheet({
      id: `ws-fresh-${Date.now()}`,
      schoolName,
      grade: currentGrade,
      lessonTitle: currentLesson,
      studentType: worksheetType,
      exercises: [],
      createdAt: new Date().toISOString(),
    });
  }, [currentGrade, currentLesson]);

  // Clear stale exercises if confirmation is invalidated or analysisVersion changes
  React.useEffect(() => {
    if (
      worksheet.exercises.length > 0 &&
      (!confirmationState.isConfirmed ||
        (worksheet.sourceMaterialId && worksheet.sourceMaterialId !== activeMaterial?.id) ||
        (worksheet.analysisVersion && worksheet.analysisVersion !== activeMaterial?.analysis?.analysisVersion))
    ) {
      setQualityReport(null);
      setReviewNotification(null);
      setWorksheet((prev) => ({
        ...prev,
        id: `ws-fresh-${Date.now()}`,
        exercises: [],
        generationWarning: undefined,
        sourceMaterialId: undefined,
        analysisVersion: undefined,
      }));
    }
  }, [
    confirmationState.isConfirmed,
    activeMaterial?.id,
    activeMaterial?.analysis?.analysisVersion,
    worksheet.exercises.length,
    worksheet.sourceMaterialId,
    worksheet.analysisVersion,
  ]);

  // Fetch & merge student submissions across Cloud Firestore + Express server (works across Preview & Published containers)
  const fetchSubmissions = React.useCallback(async (wsId?: string) => {
    const mergedMap = new Map<string, StudentWorksheetSubmission>();

    const shouldReplace = (
      existing: StudentWorksheetSubmission | undefined,
      incoming: StudentWorksheetSubmission,
      fromLocal: boolean
    ): boolean => {
      if (!existing) return true;
      // Never let a stale localStorage copy overwrite a remote record
      if (fromLocal) return false;
      // Teacher-graded always wins over ungraded
      if (incoming.status === 'Đã đánh giá' && existing.status !== 'Đã đánh giá') return true;
      if (existing.status === 'Đã đánh giá' && incoming.status !== 'Đã đánh giá') return false;
      // Server-verified wins over unverified
      if (incoming.verifiedByServer && !existing.verifiedByServer) return true;
      if (existing.verifiedByServer && !incoming.verifiedByServer) return false;
      // Preserve newer Google Sheets sync status
      const inSyncTime = incoming.sheetsSyncedAt ? new Date(incoming.sheetsSyncedAt).getTime() : 0;
      const exSyncTime = existing.sheetsSyncedAt ? new Date(existing.sheetsSyncedAt).getTime() : 0;
      if (inSyncTime > exSyncTime) return true;
      if (incoming.sheetsSyncStatus === 'synced' && existing.sheetsSyncStatus !== 'synced') return true;
      if (existing.sheetsSyncStatus === 'synced' && incoming.sheetsSyncStatus !== 'synced') return false;
      return true;
    };

    const addItems = (items: StudentWorksheetSubmission[], fromLocal = false) => {
      for (const item of items) {
        if (item && item.id) {
          const existing = mergedMap.get(item.id);
          if (shouldReplace(existing, item, fromLocal)) {
            mergedMap.set(item.id, item);
          }
        }
      }
    };

    setSubmissionsLoading(true);
    setSubmissionsLoadError(null);
    let expressOk = false;
    let cloudOk = false;
    let lastError = '';

    // Baseline fallback from localStorage (never overwrites remote records)
    if (wsId) {
      const local = localStorage.getItem(`tin_hoc_submissions_${wsId}`);
      if (local) {
        try {
          addItems(JSON.parse(local), true);
        } catch {}
      }
    }

    try {
      const res = await fetchWithTeacherAuth('/api/submissions');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.submissions)) {
          addItems(data.submissions, false);
        }
        expressOk = true;
      } else if (wsId) {
        const wsRes = await fetchWithTeacherAuth(`/api/worksheets/${wsId}/submissions`);
        if (wsRes.ok) {
          const data = await wsRes.json();
          if (Array.isArray(data.submissions)) {
            addItems(data.submissions, false);
          }
          expressOk = true;
        } else {
          lastError = `Máy chủ trả về lỗi (${wsRes.status}).`;
        }
      } else {
        lastError = `Máy chủ trả về lỗi (${res.status}).`;
      }
    } catch (err: any) {
      lastError = err?.message || 'Không kết nối được máy chủ bài tập.';
      console.warn('Could not fetch from Express server:', err);
    }

    try {
      const cloudSubs = await fetchAllSubmissionsFromCloudStrict();
      addItems(cloudSubs, false);
      cloudOk = true;
    } catch (err: any) {
      if (!lastError) lastError = err?.message || 'Không kết nối được Cloud Firestore.';
      console.warn('Could not fetch submissions from Cloud Firestore:', err);
    }

    const sorted = Array.from(mergedMap.values()).sort(
      (a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
    );
    setSubmissions(sorted);
    if (!cloudOk || !expressOk) {
      setSubmissionsLoadError(
        `Chưa tải đủ dữ liệu bài nộp từ ${!cloudOk ? 'Cloud Firestore' : 'máy chủ'} (${lastError || 'lỗi mạng hoặc quyền truy cập'}). Số liệu hiện có có thể chưa đầy đủ; vui lòng nhấn "Làm mới kết quả".`
      );
    }
    setSubmissionsLoading(false);
  }, []);

  // Load submissions on mount / worksheet change; only auto-share when worksheet has exercises
  React.useEffect(() => {
    fetchSubmissions(worksheet.id);
    if (worksheet.id && worksheet.exercises.length > 0) {
      localStorage.setItem(`tin_hoc_shared_ws_${worksheet.id}`, JSON.stringify(worksheet));
      if (worksheet.shareCode) {
        localStorage.setItem(`tin_hoc_shared_ws_${worksheet.shareCode}`, JSON.stringify(worksheet));
      }
      fetchWithTeacherAuth('/api/worksheets/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ worksheet }),
      }).catch(() => {});
    }
  }, [worksheet.id, worksheet.exercises.length, fetchSubmissions]);

  // Live real-time listener ONLY while Evaluation modal is open (quota-bounded limit 500)
  React.useEffect(() => {
    if (!isEvaluationModalOpen) {
      setIsSubmissionsLive(false);
      return;
    }
    const unsubscribe = subscribeAllSubmissionsFromCloud(
      (cloudList) => {
        setIsSubmissionsLive(true);
        setSubmissionsLoadError(null);
        setSubmissions((prev) => {
          const map = new Map<string, StudentWorksheetSubmission>();
          for (const item of prev) {
            if (item?.id) map.set(item.id, item);
          }
          for (const item of cloudList) {
            if (item?.id) {
              const existing = map.get(item.id);
              map.set(item.id, existing ? { ...existing, ...item } : item);
            }
          }
          return Array.from(map.values()).sort(
            (a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
          );
        });
      },
      () => {
        setIsSubmissionsLive(false);
        setSubmissionsLoadError('Chưa kết nối được luồng bài nộp trực tiếp từ Firestore. Số liệu đang hiển thị có thể chưa đầy đủ; nhấn "Làm mới kết quả" để kiểm tra.');
      }
    );
    return () => {
      setIsSubmissionsLive(false);
      unsubscribe();
    };
  }, [isEvaluationModalOpen]);

  const handleUpdateSubmission = async (subId: string, updates: Partial<StudentWorksheetSubmission>) => {
    const targetSub = submissions.find((s) => s.id === subId);
    const targetWsId = targetSub?.worksheetId || worksheet.id;
    const updated = submissions.map((s) => (s.id === subId ? { ...s, ...updates } : s));
    setSubmissions(updated);
    localStorage.setItem(`tin_hoc_submissions_${targetWsId}`, JSON.stringify(updated.filter((s) => s.worksheetId === targetWsId)));

    await updateSubmissionInCloud(targetWsId, subId, updates).catch((e) =>
      console.warn('Cloud update submission warning:', e)
    );

    try {
      await fetchWithTeacherAuth(`/api/worksheets/${targetWsId}/submissions/${subId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
    } catch {}
  };

  const handleDeleteSubmission = async (subId: string) => {
    const targetSub = submissions.find((s) => s.id === subId);
    const targetWsId = targetSub?.worksheetId || worksheet.id;

    await deleteSubmissionInCloud(targetWsId, subId).catch((e) =>
      console.warn('Cloud delete submission warning:', e)
    );

    try {
      await fetchWithTeacherAuth(`/api/worksheets/${targetWsId}/submissions/${subId}`, {
        method: 'DELETE',
      });
    } catch (err) {
      console.warn('Server delete error:', err);
    }
    const updated = submissions.filter((s) => s.id !== subId);
    setSubmissions(updated);
    localStorage.setItem(`tin_hoc_submissions_${targetWsId}`, JSON.stringify(updated.filter((s) => s.worksheetId === targetWsId)));
  };

  const handleClearSubmissions = async (targetWorksheetId?: string) => {
    const targetWsId = targetWorksheetId || worksheet.id;

    await clearWorksheetSubmissionsInCloud(targetWsId).catch((e) =>
      console.warn('Cloud clear submissions warning:', e)
    );

    try {
      await fetchWithTeacherAuth(`/api/worksheets/${targetWsId}/submissions`, {
        method: 'DELETE',
      });
    } catch (err) {
      console.warn('Server clear error:', err);
    }
    setSubmissions((prev) => prev.filter((s) => s.worksheetId !== targetWsId));
    localStorage.removeItem(`tin_hoc_submissions_${targetWsId}`);
  };

  // Handle question count change with auto-balancing
  const handleCountChange = (newCount: number) => {
    const val = Math.max(1, Math.min(50, Math.floor(newCount)));
    setExerciseCount(val);

    // Auto distribute formats: 40% MC, 20% TF, 20% Matching, 10% Short Answer, 10% Practice
    const mc = Math.max(1, Math.round(val * 0.4));
    const tf = Math.max(0, Math.round(val * 0.2));
    const mat = val >= 3 ? Math.max(1, Math.round(val * 0.2)) : 0;
    const sa = val >= 4 ? Math.max(1, Math.round(val * 0.1)) : 0;
    let pt = val - (mc + tf + mat + sa);
    if (pt < 0) pt = 0;
    const diff = val - (mc + tf + mat + sa + pt);

    setFormatDistribution({
      multiple_choice: mc + (diff > 0 ? diff : 0),
      true_false: tf,
      matching: mat,
      short_answer: sa,
      practice_task: Math.max(0, pt + (diff < 0 ? diff : 0)),
      fill_in_blank: 0,
      ordering: 0,
    });

    const rec = Math.max(1, Math.round(val * 0.4));
    const und = Math.max(0, Math.round(val * 0.3));
    const app = Math.max(0, val - (rec + und));
    setCognitiveDistribution({
      recognition: rec,
      understanding: und,
      application: app,
    });
  };

  // Re-balance active formats to sum exactly to exerciseCount
  const handleAutoBalance = () => {
    handleCountChange(exerciseCount);
  };

  const handleCancelGeneration = async () => {
    const jobToCancel = activeJob;
    genAbortRef.current?.abort();
    genAbortRef.current = null;
    generatingRef.current = false;
    setServiceWaitUntil(null);
    setGenerationError(null);
    setLoading(false);
    setBatchStatusText(
      jobToCancel && jobToCancel.validExercises.length > 0
        ? `Đã hủy tác vụ. ${jobToCancel.validExercises.length} câu hỏi hợp lệ đã được lưu trong Ngân hàng câu hỏi.`
        : 'Đã hủy tác vụ tạo phiếu học tập.'
    );
    if (jobToCancel?.id) {
      const storageKey = getJobStorageKey(jobToCancel.materialId);
      if (storageKey) localStorage.removeItem(storageKey);
      setActiveJob(null);
      await MaterialService.cancelWorksheetJob(jobToCancel.id);
    }
  };

  const finalizeCompletedWorksheet = async (
    generated: any,
    controller: AbortController,
    totalMs: number
  ) => {
    if (!activeMaterial?.analysis || controller.signal.aborted) return;
    const strictOpts = {
      validKnowledgeIds: (activeMaterial.analysis.structuredKnowledge || []).map((k) => k.id).filter(Boolean),
      validOutcomeIds: (activeMaterial.analysis.structuredOutcomes || []).map((o) => o.id).filter(Boolean),
      validThemeIds: (activeMaterial.analysis.structuredThemes || []).map((t) => t.id).filter(Boolean),
      includeExtensionQuestions,
    };
    const validation = validateWorksheetExercises(generated.exercises, currentGrade, currentLesson, strictOpts);
    generated.exercises = validation.repairedExercises.map((ex: WorksheetExercise) => ({
      ...ex,
      isApproved: ex.isValid !== false,
    }));
    if (!generated.shareCode) {
      generated.shareCode = generateShareCode('TH');
    }
    setWorksheet(generated);

    // Deterministic server audit (0 AI calls)
    setBatchStatusText('Đang kiểm tra đáp án và mã truy vết K/Y/C...');
    const audit = await MaterialService.auditQuality({
      content: generated,
      grade: currentGrade,
      lessonTitle: currentLesson,
      materialId: activeMaterial.id,
      includeExtensionQuestions,
    });
    if (!controller.signal.aborted) {
      setQualityReport(audit);
      const secText = (totalMs / 1000).toFixed(1);
      setBatchStatusText(`Đã hoàn thành ${generated.exercises.length}/${generated.requestedCount || generated.exercises.length} câu`);
      setReviewNotification(
        generated.generationWarning
          ? generated.generationWarning
          : generated.cacheHit
          ? `Đã lấy ngay ${generated.exercises.length} câu hỏi từ Ngân hàng câu hỏi (${secText}s, 0 lần gọi AI).`
          : `Đã tạo thành công ${generated.exercises.length} câu hỏi bám sát tài liệu nguồn trong ${secText}s.`
      );
      setTimeout(() => setReviewNotification(null), 6000);
    }
  };

  const runJobLoop = async (
    initialJob: WorksheetJobState,
    controller: AbortController,
    storageKey: string
  ) => {
    let currentJob = initialJob;
    setActiveJob(currentJob);
    persistJobLocally(storageKey, currentJob);
    const materialSnapshot = buildSlimMaterialSnapshot(activeMaterial);
    let safetySteps = 0;

    while (
      !controller.signal.aborted &&
      currentJob.status !== 'completed' &&
      currentJob.status !== 'cancelled' &&
      safetySteps < 20
    ) {
      safetySteps += 1;
      const missingNow = Math.max(0, currentJob.requestedCount - currentJob.validExercises.length);
      const targetThis = Math.min(currentJob.batchSize, missingNow);
      const nextBatchNo = currentJob.batchesCompleted + 1;
      const displayTotal = Math.max(currentJob.batchesTotal, nextBatchNo);

      let stepRes: Awaited<ReturnType<typeof MaterialService.runWorksheetJobNextBatch>> | null = null;
      let forceSmaller = false;

      // Bounded automatic retry with exponential backoff + jitter ONLY for transient 429/500/502/503/504/network errors.
      // Never loops infinitely; pauses safely in paused_service when all models are overloaded!
      for (let attempt = 0; attempt <= 2; attempt++) {
        if (controller.signal.aborted) return;
        const doneCount = currentJob.validExercises.length;
        const shownBatchSize = Math.min(currentJob.batchSize, Math.max(1, currentJob.requestedCount - doneCount));
        setBatchStatusText(
          attempt > 0
            ? `Đang tự thử lại lô nhỏ hơn (${shownBatchSize} câu) — đã hoàn thành ${doneCount}/${currentJob.requestedCount} câu...`
            : doneCount > 0
            ? `Đang tạo câu hỏi (lô ${nextBatchNo}/${displayTotal}, ${shownBatchSize} câu/lô) — đã hoàn thành ${doneCount}/${currentJob.requestedCount} câu...`
            : `Đang tạo câu hỏi (${shownBatchSize} câu/lô)...`
        );

        stepRes = await MaterialService.runWorksheetJobNextBatch(currentJob.id, {
          signal: controller.signal,
          timeoutMs: 42000,
          resumeJob: currentJob,
          materialSnapshot,
          forceSmallerBatch: forceSmaller,
        });

        if (controller.signal.aborted) return;

        if (stepRes.job) {
          currentJob = stepRes.job;
          setActiveJob(currentJob);
          persistJobLocally(storageKey, currentJob);
        }

        if (stepRes.ok) {
          setServiceWaitUntil(null);
          // Immediately persist valid batch questions to Cloud Firestore (even before all 10 finish!)
          const syncTasks: Array<Promise<any>> = [];
          if (stepRes.savedBankEntry) {
            syncTasks.push(LibraryService.syncBatchEntryToCloud(stepRes.savedBankEntry));
          }
          if (stepRes.savedMcqBankEntry) {
            syncTasks.push(LibraryService.syncBatchEntryToCloud(stepRes.savedMcqBankEntry));
          }
          if (syncTasks.length > 0) {
            const syncResults = await Promise.all(syncTasks);
            const anyFailed = syncResults.some((r) => r && !r.ok);
            const doneNow = currentJob.validExercises.length;
            setBatchStatusText(
              anyFailed
                ? `Đã giữ ${doneNow}/${currentJob.requestedCount} câu (tạm chờ đồng bộ Cloud Firestore — 0 lượt gọi AI).`
                : `Đã lưu đợt ${doneNow}/${currentJob.requestedCount} câu vào Kho học liệu & Cloud Firestore.`
            );
          }
          break;
        }

        // Immediately stop auto-retry on 429 daily or unknown quota (never waste API calls!)
        const isHardQuotaStop =
          stepRes.status === 429 &&
          (stepRes.quotaKind === 'daily_quota' || stepRes.quotaKind === 'unknown_quota');
        if (isHardQuotaStop) {
          break;
        }

        const serverWaitMs = Number(stepRes.retryAfterMs || currentJob.retryAfterMs || 0);
        // If ALL models are overloaded or server asks to wait longer than 15s, pause safely instead of hammering!
        if (stepRes.allModelsOverloaded || serverWaitMs > 15000) {
          if (serverWaitMs > 0) {
            setServiceWaitUntil(Date.now() + serverWaitMs);
          } else if (currentJob.nextRetryAt) {
            const t = Date.parse(currentJob.nextRetryAt);
            if (Number.isFinite(t) && t > Date.now()) setServiceWaitUntil(t);
          }
          break;
        }

        // Fail fast on non-retryable errors (400/401/403/404/409)
        const canAutoRetry = Boolean(stepRes.retryable) && attempt < 2;
        if (!canAutoRetry) break;

        if (stepRes.status === 504 || stepRes.status === 503 || stepRes.status === 502 || stepRes.status === 429) {
          forceSmaller = true;
        }
        const expMs = stepRes.status === 429 ? 3500 * (attempt + 1) : 1500 * Math.pow(2, attempt);
        const jitterMs = Math.round(Math.random() * expMs * 0.3);
        const backoffMs = Math.min(15000, serverWaitMs > 0 ? serverWaitMs : expMs + jitterMs);
        setServiceWaitUntil(Date.now() + backoffMs);
        setBatchStatusText(
          `Đang chờ phục hồi dịch vụ AI (Mã ${stepRes.status || 'Mạng'}). Tự thử lại sau ${Math.ceil(backoffMs / 1000)}s — đã giữ ${currentJob.validExercises.length}/${currentJob.requestedCount} câu...`
        );
        await sleepWithAbort(backoffMs, controller.signal);
        setServiceWaitUntil(null);
      }

      if (!stepRes || !stepRes.ok) {
        if (stepRes?.nextRetryAt) {
          const t = Date.parse(stepRes.nextRetryAt);
          if (Number.isFinite(t) && t > Date.now()) setServiceWaitUntil(t);
        } else if (stepRes?.retryAfterMs && stepRes.retryAfterMs > 0) {
          setServiceWaitUntil(Date.now() + stepRes.retryAfterMs);
        }
        setGenerationError(
          stepRes?.error || 'Dịch vụ AI tạm thời gián đoạn. Các câu đã tạo vẫn được giữ an toàn.'
        );
        setBatchStatusText(
          stepRes?.servicePaused
            ? `Đang chờ phục hồi dịch vụ AI — đã giữ ${currentJob.validExercises.length}/${currentJob.requestedCount} câu hợp lệ. Nhấn "Tiếp tục" để chỉ tạo phần còn thiếu.`
            : `Tạm dừng ở ${currentJob.validExercises.length}/${currentJob.requestedCount} câu hỏi hợp lệ. Nhấn "Tiếp tục" để chỉ tạo phần còn thiếu.`
        );
        return;
      }

      if (currentJob.status === 'completed' && stepRes.worksheet) {
        setServiceWaitUntil(null);
        persistJobLocally(storageKey, null);
        setActiveJob(null);
        await finalizeCompletedWorksheet(
          stepRes.worksheet,
          controller,
          Date.now() - genStartAtRef.current
        );
        return;
      }
    }
  };

  // Resume an existing paused/pending job without regenerating questions that already succeeded
  const handleResumeJob = async () => {
    if (generatingRef.current || !activeJob || !activeMaterial?.id) return;
    const controller = new AbortController();
    genAbortRef.current?.abort();
    genAbortRef.current = controller;
    generatingRef.current = true;
    genStartAtRef.current = Date.now();
    setElapsedMs(0);
    setGenerationError(null);
    setLoading(true);
    try {
      const storageKey = getJobStorageKey(activeMaterial.id);
      persistJobLocally(storageKey, activeJob);
      await runJobLoop(activeJob, controller, storageKey);
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return;
      setGenerationError(err?.message || 'Không thể tiếp tục tác vụ tạo phiếu. Vui lòng thử lại.');
    } finally {
      if (genAbortRef.current === controller) {
        genAbortRef.current = null;
      }
      generatingRef.current = false;
      setLoading(false);
    }
  };

  // Build worksheet purely from Kho học liệu (0 Gemini calls; supports random or manual selection)
  const handleBuildWorksheetFromLibrary = async () => {
    if (generatingRef.current) return;
    setGenerationError(null);
    setBatchStatusText('');
    if (librarySelectionMode === 'manual' && selectedLibraryIds.length === 0) {
      setGenerationError('Vui lòng tick chọn ít nhất 1 câu hỏi trong danh sách hoặc chuyển sang chế độ Chọn ngẫu nhiên.');
      return;
    }
    generatingRef.current = true;
    setLoading(true);
    try {
      const res = await LibraryService.buildWorksheetFromBank({
        schoolName,
        grade: currentGrade,
        lessonTitle: currentLesson,
        studentType: worksheetType,
        exerciseCount: librarySelectionMode === 'manual' ? selectedLibraryIds.length : exerciseCount,
        allowedTypes: libraryTypeFilter.length > 0 ? libraryTypeFilter : undefined,
        cognitiveFilter: libraryCognitiveFilter.length > 0 ? libraryCognitiveFilter : undefined,
        selectionMode: librarySelectionMode,
        selectedIds: librarySelectionMode === 'manual' ? selectedLibraryIds : undefined,
        sourceMaterialId: activeMaterial?.id,
        analysisVersion: activeMaterial?.analysis?.analysisVersion,
      });
      const builtWs: Worksheet = {
        ...res.worksheet,
        schoolName,
        shareCode: res.worksheet.shareCode || generateShareCode('TH'),
        generationSource: 'library',
      };
      setWorksheet(builtWs);
      setQualityReport(null);
      setReviewNotification(
        res.warning ||
          `Đã tạo phiếu học tập từ Kho học liệu (${builtWs.exercises.length} câu, 0 lượt gọi AI).`
      );
      setTimeout(() => setReviewNotification(null), 6000);
    } catch (err: any) {
      setGenerationError(
        err?.message ||
          'Kho học liệu chưa có câu hỏi phù hợp cho bài học này. Bạn có thể bổ sung thủ công hoặc chuyển sang chế độ AI.'
      );
    } finally {
      generatingRef.current = false;
      setLoading(false);
      setIsEditing(false);
    }
  };

  // Grounded Generator strictly from Source Material (durable job, Question Bank reuse, double-click guard & Cancel)
  const handleGenerateFromMaterial = async (
    forcedType?: typeof worksheetType,
    forceRegenerate = false
  ) => {
    if (generatingRef.current) return;
    const targetType = forcedType || worksheetType;
    setGenerationError(null);
    setBatchStatusText('');
    if (!activeMaterial || !activeMaterial.analysis || !confirmationState.hasFourFrames) {
      setGenerationError('Vui lòng phân tích đầy đủ 4 khung tài liệu bài học ở Phần 1 trước khi tạo phiếu.');
      return;
    }
    if (!confirmationState.isConfirmed) {
      setGenerationError('Tài liệu chưa được xác nhận hợp lệ. Thầy/Cô vui lòng bấm nút "XÁC NHẬN NỘI DUNG ĐÚNG BÀI HỌC" ở Phần 1 trước khi tạo phiếu.');
      return;
    }

    const controller = new AbortController();
    genAbortRef.current?.abort();
    genAbortRef.current = controller;
    generatingRef.current = true;
    genStartAtRef.current = Date.now();
    setElapsedMs(0);
    setLoading(true);
    setBatchStatusText('Đang chuẩn bị nội dung nguồn...');

    const storageKey = getJobStorageKey(activeMaterial.id);
    const materialSnapshot = buildSlimMaterialSnapshot(activeMaterial);
    try {
      const init = await MaterialService.createWorksheetJob({
        materialId: activeMaterial.id,
        analysisVersion: activeMaterial.analysis.analysisVersion,
        grade: currentGrade,
        lessonTitle: currentLesson,
        studentType: targetType,
        exerciseCount,
        formatDistribution,
        cognitiveDistribution,
        schoolName,
        teacherName,
        includeExtensionQuestions,
        forceRegenerate,
        materialSnapshot,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      if (init.job.status === 'completed' && init.worksheet) {
        persistJobLocally(storageKey, null);
        setActiveJob(null);
        await finalizeCompletedWorksheet(
          init.worksheet,
          controller,
          Date.now() - genStartAtRef.current
        );
        return;
      }

      persistJobLocally(storageKey, init.job);
      await runJobLoop(init.job, controller, storageKey);
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        return;
      }
      setGenerationError(
        err?.message || 'Không thể tạo phiếu từ tài liệu nguồn. Vui lòng kiểm tra lại tài liệu nguồn hoặc thử lại.'
      );
    } finally {
      if (genAbortRef.current === controller) {
        genAbortRef.current = null;
      }
      generatingRef.current = false;
      setLoading(false);
      setIsEditing(false);
    }
  };

  // Toggle approval on an individual question
  const handleToggleApprove = (index: number) => {
    const updated = [...worksheet.exercises];
    updated[index] = { ...updated[index], isApproved: !updated[index].isApproved };
    setWorksheet({ ...worksheet, exercises: updated });
  };

  // Approve all questions at once
  const handleApproveAll = () => {
    const updated = worksheet.exercises.map((ex) => ({ ...ex, isApproved: true }));
    setWorksheet({ ...worksheet, exercises: updated });
    setReviewNotification('Đã duyệt toàn bộ câu hỏi. Phiếu học tập sẵn sàng để in và xuất bản!');
    setTimeout(() => setReviewNotification(null), 4000);
  };

  // Regenerate a single exercise with AI grounded in material (zero static fallback)
  const handleRegenerateSingleExercise = async (idx: number) => {
    const targetEx = worksheet.exercises[idx];
    if (!targetEx) return;
    if (!activeMaterial?.id || !activeMaterial.analysis || !confirmationState.isConfirmed) {
      alert('Vui lòng phân tích và bấm "XÁC NHẬN NỘI DUNG ĐÚNG BÀI HỌC" ở Bước 1 trước khi yêu cầu AI tạo lại câu hỏi.');
      return;
    }
    setRegeneratingId(targetEx.id);
    setReviewNotification(null);

    try {
      const newEx = await MaterialService.regenerateSingleExercise({
        materialId: activeMaterial.id,
        grade: currentGrade,
        lessonTitle: currentLesson,
        type: targetEx.type,
        cognitiveLevel: targetEx.cognitiveLevel,
        exerciseIndex: idx + 1,
        analysis: activeMaterial.analysis,
        schoolName,
        teacherName,
        includeExtensionQuestions,
      });
      const strictOpts = {
        validKnowledgeIds: (activeMaterial.analysis.structuredKnowledge || []).map((k) => k.id).filter(Boolean),
        validOutcomeIds: (activeMaterial.analysis.structuredOutcomes || []).map((o) => o.id).filter(Boolean),
        validThemeIds: (activeMaterial.analysis.structuredThemes || []).map((t) => t.id).filter(Boolean),
        includeExtensionQuestions,
      };
      const singleValidation = validateWorksheetExercises([newEx], currentGrade, currentLesson, strictOpts);
      const validatedSingle = singleValidation.repairedExercises[0] || newEx;
      const updated = [...worksheet.exercises];
      updated[idx] = { ...validatedSingle, isApproved: validatedSingle.isValid !== false };
      setWorksheet({ ...worksheet, exercises: updated });
      setReviewNotification(`Câu ${idx + 1} đã được AI tạo lại bám sát tài liệu nguồn.`);
      setTimeout(() => setReviewNotification(null), 4000);
    } catch (e: any) {
      alert(`Không thể tạo lại Câu ${idx + 1} từ tài liệu nguồn: ${e?.message || 'Vui lòng thử lại.'}`);
    } finally {
      setRegeneratingId(null);
    }
  };

  // Save changes from modal editor
  const handleSaveModalExercise = (index: number, updatedExercise: WorksheetExercise) => {
    const updated = [...worksheet.exercises];
    updated[index] = { ...updatedExercise, isApproved: true };
    setWorksheet({ ...worksheet, exercises: updated });
    setEditingModalExercise(null);
    setReviewNotification(`Đã lưu chỉnh sửa Câu ${index + 1}.`);
    setTimeout(() => setReviewNotification(null), 3000);
  };

  const approvedCount = worksheet.exercises.filter((e) => e.isApproved !== false && e.isValid !== false).length;
  const allApproved = worksheet.exercises.length > 0 && approvedCount === worksheet.exercises.length;

  const executePrintIsolated = () => {
    const printFrame = document.createElement('iframe');
    printFrame.style.position = 'fixed';
    printFrame.style.right = '0';
    printFrame.style.bottom = '0';
    printFrame.style.width = '0';
    printFrame.style.height = '0';
    printFrame.style.border = '0';
    document.body.appendChild(printFrame);

    const doc = printFrame.contentWindow?.document;
    if (!doc) {
      window.print();
      return;
    }

    const printHtml = renderWorksheetPrintHtml(worksheet, schoolName, teacherName, showAnswerKey);
    doc.open();
    doc.write(printHtml);
    doc.close();

    setTimeout(() => {
      printFrame.contentWindow?.focus();
      printFrame.contentWindow?.print();
      setTimeout(() => {
        document.body.removeChild(printFrame);
      }, 1500);
    }, 350);
  };

  const handlePrint = () => {
    if (!allApproved) {
      if (
        window.confirm(
          `Hiện có ${worksheet.exercises.length - approvedCount} câu hỏi chưa được phê duyệt. Thầy/Cô có muốn Duyệt tất cả để in ngay không?`
        )
      ) {
        handleApproveAll();
      } else {
        return;
      }
    }
    setIsPreviewModalOpen(true);
  };

  const publishWorksheetInternal = async (wsToPublish: Worksheet) => {
    setSharingInProgress(true);
    setShareError(null);
    try {
      setWorksheet(wsToPublish);

      const headersPromise = getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
      const [cloudRes, serverRes] = await Promise.allSettled([
        saveWorksheetToCloud(wsToPublish),
        headersPromise.then(async (headers) => {
          const res = await fetch('/api/worksheets/share', {
            method: 'POST',
            headers,
            body: JSON.stringify({ worksheet: wsToPublish }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data?.error || `HTTP ${res.status}`);
          }
          return res.json();
        }),
      ]);

      const cloudSaved = cloudRes.status === 'fulfilled';
      const serverSaved = serverRes.status === 'fulfilled';
      const cloudError =
        cloudRes.status === 'rejected'
          ? (cloudRes.reason?.message || 'Lỗi lưu Cloud Firestore')
          : undefined;
      const serverError =
        serverRes.status === 'rejected'
          ? (serverRes.reason?.message || 'Lỗi lưu máy chủ')
          : undefined;

      // Sync back collision-adjusted shareCode from server (supports both flat and nested response shapes)
      let finalWs = wsToPublish;
      if (serverRes.status === 'fulfilled') {
        const returnedCode =
          serverRes.value?.shareCode || serverRes.value?.worksheet?.shareCode;
        if (returnedCode && returnedCode !== wsToPublish.shareCode) {
          finalWs = { ...wsToPublish, shareCode: returnedCode };
          setWorksheet(finalWs);
          if (cloudSaved) {
            saveWorksheetToCloud(finalWs).catch(() => {});
          }
        }
      }

      if (cloudSaved || serverSaved) {
        try {
          localStorage.setItem(`tin_hoc_shared_ws_${finalWs.id}`, JSON.stringify(finalWs));
          if (finalWs.shareCode) {
            localStorage.setItem(`tin_hoc_shared_ws_${finalWs.shareCode}`, JSON.stringify(finalWs));
          }
        } catch {}
      }

      setPublishStatus({ cloudSaved, serverSaved, cloudError, serverError });

      if (!cloudSaved && !serverSaved) {
        const detail = [
          cloudError ? `Cloud: ${cloudError}` : null,
          serverError ? `Máy chủ: ${serverError}` : null,
        ]
          .filter(Boolean)
          .join(' • ');
        setShareError(`Không thể xuất bản phiếu học tập. ${detail}`);
        return;
      }

      setPendingApprovalBeforeShare(false);
      setIsShareModalOpen(true);
    } finally {
      setSharingInProgress(false);
    }
  };

  const handleOpenShareModal = async (forceApproveAll = false) => {
    setShareError(null);
    if (worksheet.exercises.length === 0) {
      setShareError('Phiếu học tập chưa có câu hỏi nào. Thầy/Cô vui lòng tạo câu hỏi trước khi gửi link cho học sinh.');
      return;
    }
    if (!allApproved && !forceApproveAll) {
      setPendingApprovalBeforeShare(true);
      setShareError(
        `Hiện có ${worksheet.exercises.length - approvedCount} câu hỏi chưa được phê duyệt. Nhấn "Duyệt tất cả & Xuất bản" để gửi link cho học sinh.`
      );
      return;
    }

    const shareCode = worksheet.shareCode || generateShareCode('TH');
    const wsToPublish: Worksheet = {
      ...worksheet,
      shareCode,
      isPublished: true,
      publishedAt: new Date().toISOString(),
      isApprovedByTeacher: true,
      exercises: worksheet.exercises.map((e) => ({ ...e, isApproved: true })),
    };
    await publishWorksheetInternal(wsToPublish);
  };

  const handleRetryPublishWorksheet = async () => {
    const shareCode = worksheet.shareCode || generateShareCode('TH');
    const wsToPublish: Worksheet = {
      ...worksheet,
      shareCode,
      isPublished: true,
      publishedAt: worksheet.publishedAt || new Date().toISOString(),
      isApprovedByTeacher: true,
      exercises: worksheet.exercises.map((e) => ({ ...e, isApproved: true })),
    };
    await publishWorksheetInternal(wsToPublish);
  };

  const handleToggleWorksheetPublish = async (nextPublished: boolean) => {
    const headersPromise = getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
    const [cloudRes, serverRes] = await Promise.allSettled([
      setWorksheetPublishStateInCloud(worksheet.id, nextPublished),
      headersPromise.then(async (headers) => {
        const res = await fetch(`/api/worksheets/${encodeURIComponent(worksheet.id)}/publish`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ isPublished: nextPublished }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data?.error || `HTTP ${res.status}`);
        }
        return res.json();
      }),
    ]);

    const cloudSaved = cloudRes.status === 'fulfilled';
    const serverSaved = serverRes.status === 'fulfilled';
    if (!cloudSaved && !serverSaved) {
      throw new Error('Không thể cập nhật trạng thái nhận bài. Thầy/Cô vui lòng kiểm tra đăng nhập và kết nối mạng.');
    }

    const updated: Worksheet = {
      ...worksheet,
      isPublished: nextPublished,
      publishedAt: nextPublished ? new Date().toISOString() : worksheet.publishedAt,
    };
    setWorksheet(updated);
    try {
      localStorage.setItem(`tin_hoc_shared_ws_${updated.id}`, JSON.stringify(updated));
      if (updated.shareCode) {
        localStorage.setItem(`tin_hoc_shared_ws_${updated.shareCode}`, JSON.stringify(updated));
      }
    } catch {}
    setPublishStatus({
      cloudSaved,
      serverSaved,
      cloudError: cloudRes.status === 'rejected' ? cloudRes.reason?.message : undefined,
      serverError: serverRes.status === 'rejected' ? serverRes.reason?.message : undefined,
    });
  };

  const handleCopy = () => {
    let content = `==========================================================\n`;
    content += `${schoolName.toUpperCase()} - TỔ CHUYÊN MÔN TIN HỌC\n`;
    content += `GIÁO VIÊN: ${teacherName.toUpperCase()}\n`;
    content += `PHIẾU HỌC TẬP TIN HỌC ${worksheet.grade.toUpperCase()}\n`;
    content += `BÀI: ${worksheet.lessonTitle.toUpperCase()}\n`;
    content += `DẠNG PHIẾU: ${worksheet.studentType}\n`;
    content += `==========================================================\n\n`;

    worksheet.exercises.forEach((ex, idx) => {
      content += `CÂU ${idx + 1}: ${ex.title}\n`;
      content += `Yêu cầu: ${ex.instruction}\n`;
      content += `Nội dung:\n${ex.content}\n`;
      if (showAnswerKey && ex.teacherAnswerKey) {
        content += `🎯 HƯỚNG DẪN ĐÁP ÁN: ${ex.teacherAnswerKey}\n`;
      }
      content += `\n----------------------------------------------------------\n\n`;
    });

    if (worksheet.bonusStarChallenge) {
      content += `⭐ THỬ THÁCH SAO VÀNG: ${worksheet.bonusStarChallenge}\n\n`;
    }

    navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Export to Microsoft Word (.doc) using standard A4 layout
  const handleExportWord = () => {
    if (!allApproved) {
      if (
        window.confirm(
          `Hiện có ${worksheet.exercises.length - approvedCount} câu hỏi chưa được phê duyệt. Thầy/Cô có muốn Duyệt tất cả để xuất file Word ngay không?`
        )
      ) {
        handleApproveAll();
      } else {
        return;
      }
    }
    const wordHtml = renderWorksheetWordHtml(worksheet, schoolName, teacherName, showAnswerKey);
    const blob = new Blob(['\ufeff', wordHtml], { type: 'application/msword' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const cleanLesson = worksheet.lessonTitle.replace(/[^a-zA-Z0-9]/g, '_');
    a.download = `Phieu_TinHoc_${worksheet.grade}_${cleanLesson}.doc`;
    a.click();
    URL.revokeObjectURL(url);
    setDownloaded(true);
    setTimeout(() => setDownloaded(false), 2000);
  };

  // Reorder exercise up
  const handleMoveUp = (index: number) => {
    if (index <= 0) return;
    const updated = [...worksheet.exercises];
    const temp = updated[index];
    updated[index] = updated[index - 1];
    updated[index - 1] = temp;
    setWorksheet({
      ...worksheet,
      exercises: validateWorksheetExercises(updated, currentGrade, currentLesson).repairedExercises,
    });
  };

  // Reorder exercise down
  const handleMoveDown = (index: number) => {
    if (index >= worksheet.exercises.length - 1) return;
    const updated = [...worksheet.exercises];
    const temp = updated[index];
    updated[index] = updated[index + 1];
    updated[index + 1] = temp;
    setWorksheet({
      ...worksheet,
      exercises: validateWorksheetExercises(updated, currentGrade, currentLesson).repairedExercises,
    });
  };

  // Add a new exercise to worksheet
  const handleAddExercise = () => {
    const newEx: WorksheetExercise = {
      id: `ex-custom-${Date.now()}`,
      type: 'practice_task',
      title: `Bài ${worksheet.exercises.length + 1}: Thực hành bổ sung`,
      instruction: 'Em hãy thực hiện thao tác trên máy tính theo yêu cầu của Thầy/Cô:',
      content: '[  ] Bước 1: Mở ứng dụng và thực hiện thao tác.\n[  ] Bước 2: Báo cáo kết quả và nhờ bạn kiểm tra chéo.',
      answerAreaLines: 3,
      teacherAnswerKey: 'Học sinh hoàn thành đúng thao tác được giao (2.0 điểm).',
    };
    setWorksheet({
      ...worksheet,
      exercises: [...worksheet.exercises, newEx],
    });
  };

  // Delete an exercise
  const handleDeleteExercise = (index: number) => {
    if (worksheet.exercises.length <= 1) return;
    const updated = worksheet.exercises.filter((_, idx) => idx !== index);
    setWorksheet({
      ...worksheet,
      exercises: updated,
    });
  };

  // Update a specific exercise inline
  const handleUpdateExercise = (
    index: number,
    field: keyof WorksheetExercise,
    value: any
  ) => {
    const updated = [...worksheet.exercises];
    updated[index] = { ...updated[index], [field]: value };
    setWorksheet({
      ...worksheet,
      exercises: updated,
    });
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-16">
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-3xl bg-linear-to-r from-teal-500/10 via-emerald-500/10 to-sky-500/10 border border-teal-200/80 no-print">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-teal-600 text-white flex items-center justify-center shadow-md shadow-teal-200 shrink-0">
            <FileText className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-black text-slate-900 tracking-tight">
                XƯỞNG PHIẾU HỌC TẬP TIN HỌC A4
              </h2>
              <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black bg-teal-100 text-teal-800 border border-teal-200 uppercase">
                GDPT 2018
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Thiết kế phiếu bài tập chuẩn in: Thực hành phòng máy, Nối cột, Điền khuyết & Đáp án chi tiết
            </p>
          </div>
        </div>

        {/* Quick actions top bar */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Share Link for Students */}
          <button
            onClick={() => handleOpenShareModal(false)}
            disabled={sharingInProgress}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-wait text-white font-black text-xs shadow-md shadow-indigo-200 transition-all cursor-pointer"
            title="Xuất Link và mã phiếu gửi cho học sinh làm bài"
          >
            {sharingInProgress ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Share2 className="w-3.5 h-3.5" />
            )}
            <span>{sharingInProgress ? 'Đang xuất bản...' : 'Gửi Link Cho Học Sinh'}</span>
          </button>

          {/* Submissions & Evaluation Dashboard */}
          <button
            onClick={() => setIsEvaluationModalOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-black text-xs shadow-md shadow-teal-200 transition-all cursor-pointer relative"
            title="Tổng hợp kết quả nộp bài và chấm điểm học sinh"
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Tổng Hợp & Đánh Giá</span>
            {submissions.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-amber-400 text-slate-950 font-black text-[10px]">
                {submissions.length}
              </span>
            )}
          </button>

          {/* Answer Key Toggle */}
          <button
            onClick={() => setShowAnswerKey(!showAnswerKey)}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer border ${
              showAnswerKey
                ? 'bg-amber-100 text-amber-900 border-amber-300 font-black'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
            title="Bật/Tắt hiển thị đáp án và thang điểm"
          >
            {showAnswerKey ? <EyeOff className="w-3.5 h-3.5 text-amber-700" /> : <Eye className="w-3.5 h-3.5 text-slate-500" />}
            <span>{showAnswerKey ? 'Bản Đáp Án (Giáo viên)' : 'Bản Học Sinh (Làm bài)'}</span>
          </button>

          {/* Inline Edit Toggle */}
          <button
            onClick={() => setIsEditing(!isEditing)}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer border ${
              isEditing
                ? 'bg-indigo-100 text-indigo-900 border-indigo-300 font-black'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
            title="Bật chế độ chỉnh sửa từng câu hỏi trực tiếp"
          >
            <Edit3 className="w-3.5 h-3.5 text-indigo-600" />
            <span>{isEditing ? 'Đang chỉnh sửa' : 'Chỉnh sửa phiếu'}</span>
          </button>

          {/* Copy Plain Text */}
          <button
            onClick={handleCopy}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 font-bold text-xs shadow-xs transition-all cursor-pointer"
            title="Sao chép toàn bộ văn bản để gửi Zalo / Portal"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
            <span>{copied ? 'Đã sao chép' : 'Sao chép'}</span>
          </button>

          {/* Export to Word (.doc) */}
          <button
            onClick={handleExportWord}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 font-bold text-xs shadow-xs transition-all cursor-pointer"
            title="Tải về file Microsoft Word (.doc) chuẩn A4"
          >
            {downloaded ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Download className="w-3.5 h-3.5 text-blue-600" />}
            <span>Tải Word (.doc)</span>
          </button>

          {/* Print Button */}
          <button
            onClick={handlePrint}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-black text-white font-black text-xs shadow-md transition-all cursor-pointer"
            title="In ra giấy A4 hoặc lưu thành file PDF"
          >
            <Printer className="w-4 h-4 text-amber-300" />
            <span>IN PHIẾU A4</span>
          </button>
        </div>
      </div>

      {/* Inline Share Error / Approval Notice Banner */}
      {shareError && (
        <div className="no-print p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs font-semibold">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{shareError}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {pendingApprovalBeforeShare ? (
              <button
                onClick={() => handleOpenShareModal(true)}
                disabled={sharingInProgress}
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-[11px] cursor-pointer disabled:opacity-60"
              >
                Duyệt tất cả & Xuất bản
              </button>
            ) : worksheet.exercises.length > 0 ? (
              <button
                onClick={handleRetryPublishWorksheet}
                disabled={sharingInProgress}
                className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-[11px] cursor-pointer disabled:opacity-60 flex items-center gap-1"
              >
                <RefreshCw className={`w-3 h-3 ${sharingInProgress ? 'animate-spin' : ''}`} />
                Thử lại xuất bản
              </button>
            ) : null}
            <button
              onClick={() => {
                setShareError(null);
                setPendingApprovalBeforeShare(false);
              }}
              className="p-1 rounded-lg hover:bg-amber-200/60 text-amber-800 cursor-pointer"
              aria-label="Đóng thông báo"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* 5-STEP WORKFLOW STEPPER BANNER */}
      <div className="p-4 sm:p-5 rounded-3xl bg-white border border-slate-200/90 shadow-xs space-y-3 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-teal-600" />
            <span className="text-xs font-black text-slate-800 uppercase tracking-wide">
              QUY TRÌNH NGHIỆP VỤ 5 BƯỚC:
            </span>
            <span className="hidden md:inline-block text-xs font-extrabold text-teal-800 bg-teal-50 px-2.5 py-0.5 rounded-full border border-teal-200">
              TẠO PHIẾU → XEM TRƯỚC / IN → XUẤT BẢN LINK → HỌC SINH LÀM BÀI → TỔNG HỢP & ĐÁNH GIÁ
            </span>
          </div>
          <span className="text-[11px] text-slate-500 font-semibold">
            Bấm chọn từng bước để thao tác nhanh
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          {/* Bước 1 */}
          <button
            onClick={() => setIsEditing(true)}
            className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
              isEditing
                ? 'bg-teal-50 border-teal-400 text-teal-950 font-bold ring-2 ring-teal-200 shadow-xs'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-teal-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                1
              </span>
              <span className="font-black text-xs uppercase tracking-tight">TẠO PHIẾU A4</span>
            </div>
            <p className="text-[10px] text-slate-500 mt-1 truncate">Soạn bài & chỉnh sửa</p>
          </button>

          {/* Bước 2 */}
          <button
            onClick={handlePrint}
            className="p-3 rounded-2xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-left transition-all cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-sky-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                2
              </span>
              <span className="font-black text-xs uppercase tracking-tight">XEM TRƯỚC & IN</span>
            </div>
            <p className="text-[10px] text-slate-500 mt-1 truncate">In A4 hoặc xuất Word</p>
          </button>

          {/* Bước 3 */}
          <button
            onClick={() => handleOpenShareModal(false)}
            disabled={sharingInProgress}
            className="p-3 rounded-2xl border border-indigo-300 bg-indigo-50/70 hover:bg-indigo-100 text-indigo-950 text-left transition-all cursor-pointer disabled:opacity-60"
          >
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                3
              </span>
              <span className="font-black text-xs uppercase tracking-tight">XUẤT BẢN & LINK</span>
            </div>
            <p className="text-[10px] text-slate-500 mt-1 truncate">Tạo mã & link Live Worksheet</p>
          </button>

          {/* Bước 4 */}
          <button
            onClick={() => {
              if (onOpenStudentPortal) onOpenStudentPortal(worksheet);
              else handleOpenShareModal();
            }}
            className="p-3 rounded-2xl border border-amber-300 bg-amber-50/70 hover:bg-amber-100 text-amber-950 text-left transition-all cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-amber-500 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                4
              </span>
              <span className="font-black text-xs uppercase tracking-tight">HỌC SINH LÀM</span>
            </div>
            <p className="text-[10px] text-slate-500 mt-1 truncate">Cổng làm bài trực tuyến</p>
          </button>

          {/* Bước 5 */}
          <button
            onClick={() => setIsEvaluationModalOpen(true)}
            className="p-3 rounded-2xl border border-teal-300 bg-teal-50/70 hover:bg-teal-100 text-teal-950 text-left transition-all cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-teal-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                5
              </span>
              <span className="font-black text-xs uppercase tracking-tight">XEM KẾT QUẢ</span>
            </div>
            <p className="text-[10px] text-slate-500 mt-1 truncate">Tổng hợp & Đánh giá TT27</p>
          </button>
        </div>
      </div>

      {/* NGUỒN NỘI DUNG BÀI HỌC (AI ĐỌC HIỂU TÀI LIỆU NGUỒN) */}
      <LessonSourceSelector
        currentGrade={currentGrade}
        currentLesson={currentLesson}
        onLessonChange={onLessonChange}
        onGradeChange={onGradeChange}
        onGradeAndLessonChange={onGradeAndLessonChange}
        onMaterialInvalidated={() => {
          setQualityReport(null);
          setReviewNotification(null);
        }}
        qualityReport={qualityReport}
        mode="worksheet"
      />

      {/* Student Submissions Alert Banner */}
      {submissions.length > 0 && (
        <div className="p-3.5 px-5 rounded-2xl bg-teal-50 border border-teal-200/90 flex items-center justify-between gap-3 text-xs no-print">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-teal-600 text-white flex items-center justify-center font-bold shrink-0">
              <Users className="w-4 h-4" />
            </div>
            <div>
              <p className="font-bold text-teal-900">
                Đã nhận được {submissions.length} bài nộp trực tuyến từ học sinh
              </p>
              <p className="text-teal-700 text-[11px]">
                {submissions.filter((s) => s.status === 'Chờ chấm').length} bài đang chờ Thầy/Cô nhận xét & chấm điểm
              </p>
            </div>
          </div>
          <button
            onClick={() => setIsEvaluationModalOpen(true)}
            className="px-3.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs shadow-xs transition-all cursor-pointer shrink-0"
          >
            Mở bảng chấm điểm →
          </button>
        </div>
      )}

      {/* Configuration & Customization Panel */}
      <div className="p-5 sm:p-6 rounded-3xl bg-white border border-slate-200/80 shadow-xs space-y-4 no-print">
        {/* Main Lesson & Type Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {/* Lesson Selector */}
          <div className="sm:col-span-2">
            <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between">
              <span>Bài học ({currentGrade})</span>
              <span className="text-[10px] text-teal-600 font-medium">16 bài chuẩn GDPT 2018</span>
            </label>
            <select
              value={currentLesson}
              onChange={(e) => {
                onLessonChange(e.target.value);
              }}
              className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs sm:text-sm font-semibold focus:outline-hidden focus:border-teal-500 focus:bg-white"
            >
              {!getCurriculumByGrade(currentGrade).topics.some((t) =>
                t.lessons.some((l) => l.fullDisplayTitle === currentLesson)
              ) && (
                <optgroup label="📚 Bài học đồng bộ từ tài liệu nguồn">
                  <option value={currentLesson}>{currentLesson}</option>
                </optgroup>
              )}
              {getCurriculumByGrade(currentGrade).topics.map((topic) => (
                <optgroup key={topic.topicNumber} label={`${topic.icon} ${topic.title}`}>
                  {topic.lessons.map((l) => (
                    <option key={l.id} value={l.fullDisplayTitle}>
                      {l.fullDisplayTitle}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>

          {/* Worksheet Type */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Dạng phiếu học tập</label>
            <select
              value={worksheetType}
              onChange={(e) => {
                const newType = e.target.value as any;
                setWorksheetType(newType);
                setWorksheet((prev) => ({ ...prev, studentType: newType }));
              }}
              className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs sm:text-sm font-semibold focus:outline-hidden focus:border-teal-500 focus:bg-white"
            >
              <option value="Phiếu thực hành">💻 Phiếu thực hành phòng máy</option>
              <option value="Phiếu cá nhân">👤 Phiếu cá nhân (Làm tại lớp)</option>
              <option value="Phiếu nhóm">👥 Phiếu nhóm thảo luận</option>
              <option value="Phiếu củng cố">⏱️ Phiếu củng cố (5 phút)</option>
              <option value="Phiếu vận dụng">💡 Phiếu vận dụng & sáng tạo</option>
            </select>
          </div>
        </div>

        {/* THIẾT LẬP SỐ LƯỢNG CÂU HỎI (1 ĐẾN 50 CÂU) */}
        <div className="p-4 sm:p-5 rounded-2xl bg-linear-to-r from-teal-50/70 via-sky-50/50 to-indigo-50/70 border border-teal-200/90 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <Hash className="w-4 h-4 text-teal-700 shrink-0" />
              <div>
                <span className="text-xs font-black text-slate-900 uppercase tracking-tight">
                  THIẾT LẬP SỐ LƯỢNG CÂU HỎI
                </span>
                <span className="ml-2 text-[11px] text-slate-500 font-medium">
                  (Tùy chọn tự do từ 1 đến 50 câu)
                </span>
              </div>
            </div>

            {/* Stepper + Input + Total Badge */}
            <div className="flex items-center gap-2">
              <div className="flex items-center bg-white border border-teal-300 rounded-xl shadow-2xs overflow-hidden p-0.5">
                <button
                  type="button"
                  onClick={() => handleCountChange(exerciseCount - 1)}
                  disabled={exerciseCount <= 1}
                  className="w-8 h-8 flex items-center justify-center font-black text-base text-slate-700 hover:bg-teal-50 hover:text-teal-700 disabled:opacity-30 cursor-pointer transition-colors"
                  title="Giảm 1 câu"
                >
                  −
                </button>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={exerciseCount}
                  onChange={(e) => handleCountChange(Number(e.target.value))}
                  className="w-14 text-center font-black text-teal-950 text-sm focus:outline-hidden"
                />
                <button
                  type="button"
                  onClick={() => handleCountChange(exerciseCount + 1)}
                  disabled={exerciseCount >= 50}
                  className="w-8 h-8 flex items-center justify-center font-black text-base text-slate-700 hover:bg-teal-50 hover:text-teal-700 disabled:opacity-30 cursor-pointer transition-colors"
                  title="Tăng 1 câu"
                >
                  +
                </button>
              </div>

              <div className="px-3 py-1.5 rounded-xl bg-teal-600 text-white font-black text-xs shadow-xs">
                Tổng: {exerciseCount} câu
              </div>
            </div>
          </div>

          {/* Quick Preset Buttons */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] font-bold text-slate-600 mr-1">Mức nhanh:</span>
            {[
              { count: 5, label: '5 câu (Khởi động)' },
              { count: 10, label: '10 câu (Chuẩn A4 - Khuyến nghị)', popular: true },
              { count: 15, label: '15 câu (Đầy đủ)' },
              { count: 20, label: '20 câu (Kiểm tra)' },
              { count: 25, label: '25 câu (Ôn tập)' },
            ].map((p) => (
              <button
                key={p.count}
                type="button"
                onClick={() => handleCountChange(p.count)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer border ${
                  exerciseCount === p.count
                    ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-teal-50 hover:border-teal-300'
                }`}
              >
                {p.label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setShowAdvancedDistribution(!showAdvancedDistribution)}
              className="ml-auto flex items-center gap-1 text-[11px] font-bold text-teal-800 hover:text-teal-950 underline cursor-pointer"
            >
              <Sliders className="w-3 h-3" />
              <span>{showAdvancedDistribution ? 'Thu gọn phân bổ' : 'Tùy chỉnh chi tiết 7 dạng & mức độ'}</span>
            </button>
          </div>

          {/* Expandable Breakdown for 7 Formats & 3 Cognitive Levels */}
          {showAdvancedDistribution && (
            <div className="pt-3 border-t border-teal-200/80 space-y-3 animate-in fade-in duration-150">
              {/* Formats Grid */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-black text-slate-800 uppercase tracking-tight flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5 text-teal-600" />
                    Phân bổ theo 7 dạng câu hỏi:
                  </span>
                  <button
                    type="button"
                    onClick={handleAutoBalance}
                    className="text-[10px] font-bold text-indigo-700 hover:text-indigo-900 bg-white px-2 py-0.5 rounded-md border border-indigo-200 hover:bg-indigo-50 cursor-pointer"
                  >
                    ⚖️ Tự động cân đối tỷ lệ
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                  {[
                    { key: 'multiple_choice', label: '1. Trắc nghiệm (A,B,C,D)', icon: '📝' },
                    { key: 'true_false', label: '2. Đúng / Sai', icon: '⚖️' },
                    { key: 'matching', label: '3. Nối cột (A - B)', icon: '↔️' },
                    { key: 'fill_in_blank', label: '4. Điền từ khuyết', icon: '✏️' },
                    { key: 'ordering', label: '5. Sắp xếp thứ tự', icon: '🔢' },
                    { key: 'short_answer', label: '6. Tự luận ngắn', icon: '💬' },
                    { key: 'practice_task', label: '7. Thực hành máy', icon: '💻' },
                  ].map((f) => (
                    <div key={f.key} className="bg-white p-2 rounded-xl border border-slate-200 shadow-2xs">
                      <span className="text-[10px] font-bold text-slate-700 block truncate" title={f.label}>
                        {f.icon} {f.label}
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={50}
                        value={(formatDistribution as any)[f.key] || 0}
                        onChange={(e) => {
                          const val = Math.max(0, Number(e.target.value));
                          setFormatDistribution({
                            ...formatDistribution,
                            [f.key]: val,
                          });
                        }}
                        className="w-full mt-1 px-2 py-1 text-center font-bold text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-hidden focus:border-teal-500"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Cognitive Levels Grid */}
              <div className="pt-2 border-t border-teal-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span className="text-[11px] font-black text-slate-800 uppercase tracking-tight flex items-center gap-1">
                  <Star className="w-3.5 h-3.5 text-amber-500" />
                  Mức độ nhận thức:
                </span>
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1 text-xs">
                    <span className="text-slate-600 font-semibold">Nhận biết:</span>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={cognitiveDistribution.recognition}
                      onChange={(e) =>
                        setCognitiveDistribution({
                          ...cognitiveDistribution,
                          recognition: Math.max(0, Number(e.target.value)),
                        })
                      }
                      className="w-12 px-1.5 py-0.5 text-center font-bold text-xs bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div className="flex items-center gap-1 text-xs">
                    <span className="text-slate-600 font-semibold">Thông hiểu:</span>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={cognitiveDistribution.understanding}
                      onChange={(e) =>
                        setCognitiveDistribution({
                          ...cognitiveDistribution,
                          understanding: Math.max(0, Number(e.target.value)),
                        })
                      }
                      className="w-12 px-1.5 py-0.5 text-center font-bold text-xs bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div className="flex items-center gap-1 text-xs">
                    <span className="text-slate-600 font-semibold">Vận dụng:</span>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={cognitiveDistribution.application}
                      onChange={(e) =>
                        setCognitiveDistribution({
                          ...cognitiveDistribution,
                          application: Math.max(0, Number(e.target.value)),
                        })
                      }
                      className="w-12 px-1.5 py-0.5 text-center font-bold text-xs bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Secondary Inputs: School & Teacher Name */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1 border-t border-slate-100">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Tên trường in trên phiếu</label>
            <input
              type="text"
              value={schoolName}
              onChange={(e) => setSchoolName(e.target.value)}
              placeholder="VD: TRƯỜNG TIỂU HỌC LẠC LONG QUÂN"
              className="w-full px-3.5 py-2 rounded-2xl bg-slate-50 border border-slate-200 text-xs sm:text-sm font-medium focus:outline-hidden focus:border-teal-500 focus:bg-white"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Họ tên giáo viên bộ môn</label>
            <input
              type="text"
              value={teacherName}
              onChange={(e) => setTeacherName(e.target.value)}
              placeholder="VD: Nguyễn Ân Nhân"
              className="w-full px-3.5 py-2 rounded-2xl bg-slate-50 border border-slate-200 text-xs sm:text-sm font-medium focus:outline-hidden focus:border-teal-500 focus:bg-white"
            />
          </div>
        </div>

        {/* Two-mode selector: Default Kho học liệu (0 AI) vs Optional AI (Gemini) */}
        <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-black uppercase tracking-wide text-slate-600">
                Chế độ tạo phiếu:
              </span>
              <div className="inline-flex rounded-xl bg-white border border-slate-200 p-0.5 shadow-2xs">
                <button
                  type="button"
                  data-testid="worksheet-mode-library-btn"
                  onClick={() => {
                    setCreationMode('library');
                    setGenerationError(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    creationMode === 'library'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>Kho học liệu (0 AI)</span>
                </button>
                <button
                  type="button"
                  data-testid="worksheet-mode-ai-btn"
                  onClick={() => setCreationMode('ai')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    creationMode === 'ai'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Tạo bổ sung bằng AI</span>
                </button>
              </div>
            </div>
            <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border ${
              creationMode === 'library'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-indigo-50 text-indigo-800 border-indigo-200'
            }`}>
              {creationMode === 'library'
                ? 'Đang bật: Kho học liệu (0 lượt gọi Gemini)'
                : 'Đang bật: AI Gemini (chỉ chạy khi bấm tạo)'}
            </span>
          </div>

          {creationMode === 'library' && (
            <div className="space-y-3 pt-2 border-t border-slate-200/80 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap text-slate-700">
                  <span>
                    Câu đã duyệt khả dụng:{' '}
                    <strong className={filteredLibraryPool.length >= exerciseCount ? 'text-emerald-700' : 'text-amber-700'}>
                      {libraryLoading ? 'Đang kiểm tra...' : `${filteredLibraryPool.length}/${libraryPool.length} câu`}
                    </strong>
                    {!libraryLoading && libraryUnapprovedCount > 0 && (
                      <span className="ml-1.5 text-[11px] text-amber-700 font-semibold">
                        ({libraryUnapprovedCount} câu chờ duyệt)
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={refreshWorksheetLibraryPool}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-slate-600 text-[11px] font-semibold cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${libraryLoading ? 'animate-spin' : ''}`} />
                    <span>Cập nhật</span>
                  </button>
                </div>

                <div className="inline-flex rounded-lg bg-white border border-slate-200 p-0.5">
                  <button
                    type="button"
                    onClick={() => setLibrarySelectionMode('random')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                      librarySelectionMode === 'random'
                        ? 'bg-teal-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Chọn ngẫu nhiên
                  </button>
                  <button
                    type="button"
                    onClick={() => setLibrarySelectionMode('manual')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                      librarySelectionMode === 'manual'
                        ? 'bg-teal-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Chọn thủ công ({selectedLibraryIds.length})
                  </button>
                </div>
              </div>

              {/* Format & Cognitive Filters */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-500 mr-1">Dạng bài:</span>
                {(Object.keys(WORKSHEET_TYPE_LABELS) as WorksheetExercise['type'][]).map((t) => {
                  const cnt = libraryCountsByType[t] || 0;
                  const active = libraryTypeFilter.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() =>
                        setLibraryTypeFilter((prev) =>
                          prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]
                        )
                      }
                      className={`px-2 py-0.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                        active
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : cnt > 0
                          ? 'bg-white border-slate-200 text-slate-700 hover:border-emerald-300'
                          : 'bg-slate-100 border-slate-200 text-slate-400'
                      }`}
                    >
                      {WORKSHEET_TYPE_LABELS[t]} ({cnt})
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-500 mr-1">Mức độ:</span>
                {(['Nhận biết', 'Thông hiểu', 'Vận dụng'] as const).map((lvl) => {
                  const active = libraryCognitiveFilter.includes(lvl);
                  return (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() =>
                        setLibraryCognitiveFilter((prev) =>
                          prev.includes(lvl) ? prev.filter((x) => x !== lvl) : [...prev, lvl]
                        )
                      }
                      className={`px-2 py-0.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                        active
                          ? 'bg-sky-600 border-sky-600 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:border-sky-300'
                      }`}
                    >
                      {lvl}
                    </button>
                  );
                })}
              </div>

              {/* Manual checklist */}
              {librarySelectionMode === 'manual' && filteredLibraryPool.length > 0 && (
                <div className="max-h-52 overflow-y-auto rounded-xl bg-white border border-slate-200 divide-y divide-slate-100">
                  {filteredLibraryPool.map((it) => {
                    const checked = selectedLibraryIds.includes(it.id);
                    return (
                      <label
                        key={it.id}
                        className="flex items-start gap-2.5 px-3 py-2 hover:bg-slate-50 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedLibraryIds((prev) =>
                              prev.includes(it.id) ? prev.filter((id) => id !== it.id) : [...prev, it.id]
                            )
                          }
                          className="mt-0.5 w-3.5 h-3.5 rounded text-emerald-600 cursor-pointer"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium text-slate-800 line-clamp-2">{it.text || 'Câu hỏi'}</p>
                          <p className="text-[10px] text-slate-500 font-semibold mt-0.5">
                            {WORKSHEET_TYPE_LABELS[it.type] || it.type} • {it.cognitiveLevel}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              {/* Honest insufficient warning */}
              {!libraryLoading && filteredLibraryPool.length < exerciseCount && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Kho học liệu hiện {filteredLibraryPool.length === 0 ? 'chưa có' : `có ${filteredLibraryPool.length}/${exerciseCount}`} câu khớp bộ lọc. Hệ thống <strong>không tự gọi AI</strong> khi chưa có sự đồng ý của thầy/cô.
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {onOpenLibrary && (
                      <button
                        type="button"
                        onClick={onOpenLibrary}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-bold hover:bg-amber-100 cursor-pointer"
                      >
                        <FolderOpen className="w-3 h-3" />
                        <span>Bổ sung thủ công</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCreationMode('ai')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-700 cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>Dùng AI tạo thêm</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Extension Questions Opt-in Toggle (AI mode only) */}
        {creationMode === 'ai' && (
          <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-start sm:items-center justify-between gap-3">
            <label className="flex items-start sm:items-center gap-2.5 text-xs font-semibold text-slate-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeExtensionQuestions}
                onChange={(e) => setIncludeExtensionQuestions(e.target.checked)}
                className="w-4 h-4 mt-0.5 sm:mt-0 rounded text-teal-600 focus:ring-teal-500 cursor-pointer"
              />
              <span>
                Cho phép thêm câu hỏi vận dụng mở rộng ngoài văn bản gốc (gắn nhãn <strong className="text-amber-700">Câu hỏi vận dụng mở rộng</strong> — mặc định tắt để 100% câu hỏi bám sát trực tiếp tài liệu)
              </span>
            </label>
          </div>
        )}

        {/* Real Progress Panel with actual batch completion bar (no fake percentages) */}
        {creationMode === 'ai' && loading && (
          <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-300 text-sky-950 text-xs space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="inline-flex items-center gap-2 font-black">
                <RefreshCw className="w-4 h-4 animate-spin text-sky-600 shrink-0" />
                <span>{batchStatusText || `Đang tạo ${exerciseCount} câu hỏi bám sát tài liệu...`}</span>
              </span>
              <span className="font-mono font-bold text-sky-800 bg-white px-2 py-0.5 rounded-lg border border-sky-200">
                Đã chờ: {(elapsedMs / 1000).toFixed(1)}s
              </span>
            </div>
            {activeJob && (
              <>
                <div className="w-full h-2 rounded-full bg-sky-200/80 overflow-hidden">
                  <div
                    className="h-full bg-linear-to-r from-teal-500 to-sky-600 transition-all duration-300"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          ((activeJob.validExercises?.length || 0) /
                            Math.max(1, activeJob.requestedCount)) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-semibold text-sky-900">
                  <span>
                    Đã hoàn thành <strong>{activeJob.validExercises.length}/{activeJob.requestedCount} câu</strong>
                  </span>
                  <span>
                    Lô {Math.min(activeJob.batchesCompleted + 1, Math.max(activeJob.batchesTotal, 1))}/{Math.max(activeJob.batchesTotal, 1)}
                  </span>
                </div>
              </>
            )}
          </div>
        )}

        {/* Inline Error / Waiting for AI Service Recovery Banner (preserves completed questions & offers Resume/Cancel) */}
        {generationError && (
          <div
            data-testid="worksheet-service-status-banner"
            className={`p-3.5 rounded-2xl border-2 text-xs font-bold flex items-center justify-between gap-3 flex-wrap ${
              activeJob?.status === 'paused_service'
                ? 'bg-amber-50 border-amber-300 text-amber-950'
                : 'bg-rose-50 border-rose-300 text-rose-900'
            }`}
          >
            <div className="flex items-start gap-2 flex-1 min-w-0">
              <AlertTriangle
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  activeJob?.status === 'paused_service' ? 'text-amber-600' : 'text-rose-600'
                }`}
              />
              <div className="space-y-0.5">
                {activeJob?.status === 'paused_service' && (
                  <p className="text-[11px] font-black uppercase tracking-wide text-amber-800">
                    Đang chờ phục hồi dịch vụ AI{serviceWaitSec > 0 ? ` — dự kiến thử lại sau ${serviceWaitSec}s` : ' — sẵn sàng tiếp tục'}
                  </p>
                )}
                <span>{generationError}</span>
                {activeJob && (
                  <p
                    className={`text-[11px] font-semibold ${
                      activeJob.status === 'paused_service' ? 'text-amber-900' : 'text-rose-800'
                    }`}
                  >
                    Đã giữ an toàn {activeJob.validExercises.length}/{activeJob.requestedCount} câu hợp lệ (tổng yêu cầu giữ nguyên, lô kế tiếp: {Math.min(activeJob.batchSize, Math.max(1, activeJob.requestedCount - activeJob.validExercises.length))} câu).
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {creationMode === 'library' && onOpenLibrary && (
                <button
                  type="button"
                  onClick={onOpenLibrary}
                  className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold text-xs cursor-pointer"
                >
                  Mở Kho học liệu
                </button>
              )}
              {creationMode === 'library' && (
                <button
                  type="button"
                  onClick={() => {
                    setCreationMode('ai');
                    setGenerationError(null);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs cursor-pointer"
                >
                  Chuyển sang AI
                </button>
              )}
              {creationMode === 'ai' && activeJob && activeJob.status !== 'completed' && activeJob.status !== 'cancelled' && (
                <>
                  <button
                    type="button"
                    onClick={handleResumeJob}
                    disabled={loading}
                    className="px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-black text-xs cursor-pointer disabled:opacity-50"
                  >
                    Tiếp tục ({Math.max(0, activeJob.requestedCount - activeJob.validExercises.length)} câu còn lại)
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelGeneration}
                    className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-700 font-bold text-xs cursor-pointer"
                  >
                    Hủy tác vụ
                  </button>
                </>
              )}
              {creationMode === 'ai' && !activeJob && (
                <button
                  type="button"
                  onClick={() => handleGenerateFromMaterial(undefined, false)}
                  disabled={loading}
                  className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs cursor-pointer disabled:opacity-50"
                >
                  Thử lại
                </button>
              )}
            </div>
          </div>
        )}

        {/* Recovered pending / paused_service job banner (after browser reload) */}
        {creationMode === 'ai' &&
          !loading &&
          !generationError &&
          activeJob &&
          activeJob.validExercises.length > 0 &&
          (activeJob.status === 'pending' || activeJob.status === 'paused_service') && (
          <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-bold flex items-center justify-between gap-3 flex-wrap">
            <span>
              {activeJob.status === 'paused_service'
                ? `Đang chờ phục hồi dịch vụ AI${serviceWaitSec > 0 ? ` (${serviceWaitSec}s)` : ''}: đã lưu ${activeJob.validExercises.length}/${activeJob.requestedCount} câu hợp lệ.`
                : `Đang có tác vụ chưa hoàn tất: đã lưu ${activeJob.validExercises.length}/${activeJob.requestedCount} câu hợp lệ.`}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleResumeJob}
                className="px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-black text-xs cursor-pointer"
              >
                Tiếp tục tạo phần thiếu
              </button>
              <button
                type="button"
                onClick={handleCancelGeneration}
                className="px-3 py-1.5 rounded-xl bg-white border border-amber-300 text-amber-900 font-bold text-xs cursor-pointer"
              >
                Hủy tác vụ
              </button>
            </div>
          </div>
        )}

        {/* Action bar: Regenerate / Add exercise */}
        <div className="flex items-center justify-between pt-2 flex-wrap gap-2">
          <div className="flex items-center gap-2 text-xs text-slate-500 flex-wrap">
            <span className="inline-flex items-center gap-1 font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200">
              <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
              Chuẩn GDPT 2018
            </span>
            <span>• Đang có: {worksheet.exercises.length} câu hỏi chuẩn</span>
            {worksheet.exercises.length > 0 && worksheet.generationSource === 'library' && (
              <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                Từ Kho học liệu (0 AI)
              </span>
            )}
            {worksheet.exercises.length > 0 && worksheet.cacheHit && worksheet.generationSource !== 'library' && (
              <span className="text-[11px] font-bold text-sky-700 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-full">
                ⚡ Tái sử dụng ngân hàng
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {isEditing && (
              <button
                type="button"
                onClick={handleAddExercise}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs transition-all cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-indigo-600" />
                <span>Thêm câu hỏi mới</span>
              </button>
            )}

            {creationMode === 'library' ? (
              <button
                type="button"
                data-testid="create-worksheet-from-library-btn"
                onClick={handleBuildWorksheetFromLibrary}
                disabled={loading || filteredLibraryPool.length === 0}
                className="flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-linear-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-black text-xs sm:text-sm shadow-md shadow-emerald-500/20 transition-all hover:scale-102 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Database className="w-4 h-4" />
                <span>
                  {loading
                    ? 'Đang lấy từ kho...'
                    : librarySelectionMode === 'manual'
                    ? `TẠO PHIẾU (${selectedLibraryIds.length} CÂU ĐÃ CHỌN, 0 AI)`
                    : `TẠO PHIẾU TỪ KHO (${exerciseCount} CÂU, 0 AI)`}
                </span>
              </button>
            ) : (
              <>
                {loading && (
                  <button
                    type="button"
                    onClick={handleCancelGeneration}
                    className="px-3.5 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                  >
                    Hủy
                  </button>
                )}

                {confirmationState.isConfirmed && worksheet.exercises.length > 0 && !loading && (
                  <button
                    type="button"
                    onClick={() => handleGenerateFromMaterial(undefined, true)}
                    className="px-3.5 py-2.5 rounded-2xl bg-white hover:bg-slate-50 border border-emerald-300 text-emerald-800 font-bold text-xs cursor-pointer"
                    title="Gọi AI tạo bộ câu hỏi hoàn toàn mới"
                  >
                    Tạo bộ mới (AI)
                  </button>
                )}

                {confirmationState.isConfirmed ? (
                  <button
                    type="button"
                    data-testid="create-worksheet-from-material-btn"
                    onClick={() => handleGenerateFromMaterial(undefined, false)}
                    disabled={loading}
                    className="flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-linear-to-r from-emerald-600 via-teal-600 to-sky-600 hover:from-emerald-700 hover:to-teal-700 text-white font-black text-xs sm:text-sm shadow-md shadow-emerald-500/20 transition-all hover:scale-102 cursor-pointer disabled:opacity-50"
                  >
                    {loading ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>AI đang tạo {exerciseCount} câu từ tài liệu nguồn...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4 text-amber-200" />
                        <span>✨ TẠO {exerciseCount} CÂU HỎI BÁM SÁT TÀI LIỆU NGUỒN</span>
                      </>
                    )}
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="create-worksheet-locked-btn"
                      disabled
                      className="flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-slate-200 text-slate-500 font-bold text-xs sm:text-sm cursor-not-allowed opacity-80"
                      title="Vui lòng bấm 'XÁC NHẬN NỘI DUNG ĐÚNG BÀI HỌC' ở Phần 1 phía trên để kích hoạt tạo phiếu"
                    >
                      <Lock className="w-4 h-4 text-slate-400" />
                      <span>🔒 CẦN BẤM "XÁC NHẬN NỘI DUNG ĐÚNG BÀI HỌC" Ở BƯỚC 1 ĐỂ TẠO PHIẾU</span>
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Warning banner when AI returned fewer verified questions than requested */}
      {worksheet.generationWarning && (
        <div className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 text-xs text-amber-950 font-semibold flex items-start gap-2.5 no-print">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-black text-amber-900">Lưu ý số lượng câu hỏi bám sát tài liệu:</p>
            <p className="mt-0.5">{worksheet.generationWarning}</p>
          </div>
        </div>
      )}

      {/* Clean empty state when no exercises have been generated yet */}
      {worksheet.exercises.length === 0 && (
        <div className="p-8 rounded-3xl bg-white border-2 border-dashed border-teal-300 text-center space-y-3 no-print">
          <Sparkles className="w-10 h-10 text-teal-500 mx-auto" />
          <h3 className="font-black text-base text-slate-900">
            Chưa có câu hỏi cho bài: {currentLesson} ({currentGrade})
          </h3>
          <p className="text-xs text-slate-600 max-w-lg mx-auto leading-relaxed">
            Hệ thống không tự chèn câu hỏi mẫu chung. Thầy/Cô vui lòng hoàn thành <strong>Bước 1: Đọc hiểu & Xác nhận tài liệu nguồn</strong> ở trên, sau đó nhấn <strong>"✨ TẠO {exerciseCount} CÂU HỎI BÁM SÁT TÀI LIỆU NGUỒN"</strong>.
          </p>
        </div>
      )}

      {/* ========================================================= */}
      {/* BẢNG KIỂM DUYỆT CÂU HỎI TRƯỚC KHI XUẤT BẢN (TEACHER AUDIT) */}
      {/* ========================================================= */}
      {worksheet.exercises.length > 0 && (
        <div className="p-5 sm:p-6 rounded-3xl bg-white border-2 border-indigo-200/90 shadow-sm space-y-4 no-print">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-indigo-100 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-xs shrink-0">
                <ClipboardCheck className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-black text-sm sm:text-base text-slate-900 uppercase tracking-tight">
                    BẢNG KIỂM DUYỆT CÂU HỎI TRƯỚC KHI XUẤT BẢN
                  </h3>
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black border ${
                      allApproved
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : 'bg-amber-100 text-amber-900 border-amber-300'
                    }`}
                  >
                    {allApproved ? (
                      <>
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                        ĐÃ DUYỆT ĐỦ {approvedCount}/{worksheet.exercises.length} CÂU
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-3 h-3 text-amber-600" />
                        ĐANG CHỜ DUYỆT ({worksheet.exercises.length - approvedCount} CÂU)
                      </>
                    )}
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  Thầy/Cô rà soát từng câu hỏi, kiểm tra tính bám sát bài học, chỉnh sửa nội dung hoặc yêu cầu AI tạo lại từng câu riêng lẻ
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleApproveAll}
                className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-amber-300" />
                <span>Duyệt tất cả ({worksheet.exercises.length} câu)</span>
              </button>
              <button
                type="button"
                onClick={handleAddExercise}
                className="px-3.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-indigo-600" />
                <span>Thêm câu mới</span>
              </button>
            </div>
          </div>

          {/* Notification toast */}
          {reviewNotification && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{reviewNotification}</span>
            </div>
          )}

          {/* Table container */}
          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100/80 text-slate-700 font-black uppercase text-[10px] tracking-wider border-b border-slate-200">
                  <th className="py-2.5 px-3 w-10 text-center">#</th>
                  <th className="py-2.5 px-3 w-28">Dạng bài</th>
                  <th className="py-2.5 px-3 w-24">Mức độ</th>
                  <th className="py-2.5 px-4 min-w-[260px]">Nội dung câu hỏi kiến thức</th>
                  <th className="py-2.5 px-3 w-52">Nguồn trích dẫn & Truy vết</th>
                  <th className="py-2.5 px-3 w-40">Đáp án GV</th>
                  <th className="py-2.5 px-3 w-24 text-center">Trạng thái</th>
                  <th className="py-2.5 px-3 w-36 text-center">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {worksheet.exercises.map((ex, idx) => {
                  const isApproved = ex.isApproved !== false && ex.isValid !== false;
                  const isRegenerating = regeneratingId === ex.id;
                  const formatLabel =
                    ex.type === 'multiple_choice' ? 'Trắc nghiệm' :
                    ex.type === 'true_false' ? 'Đúng / Sai' :
                    ex.type === 'matching' ? 'Nối cặp' :
                    ex.type === 'fill_in_blank' ? 'Điền từ' :
                    ex.type === 'ordering' ? 'Sắp xếp' :
                    ex.type === 'short_answer' ? 'Tự luận' : 'Thực hành';

                  const formatColor =
                    ex.type === 'multiple_choice' ? 'bg-sky-100 text-sky-800 border-sky-200' :
                    ex.type === 'true_false' ? 'bg-purple-100 text-purple-800 border-purple-200' :
                    ex.type === 'matching' ? 'bg-amber-100 text-amber-800 border-amber-200' :
                    ex.type === 'fill_in_blank' ? 'bg-teal-100 text-teal-800 border-teal-200' :
                    ex.type === 'ordering' ? 'bg-orange-100 text-orange-800 border-orange-200' :
                    ex.type === 'short_answer' ? 'bg-rose-100 text-rose-800 border-rose-200' :
                    'bg-emerald-100 text-emerald-800 border-emerald-200';

                  return (
                    <tr key={ex.id || idx} className={`hover:bg-slate-50/80 transition-colors ${!isApproved ? 'bg-amber-50/30' : ''}`}>
                      <td className="py-2.5 px-3 font-black text-slate-800 text-center">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold border ${formatColor}`}>
                          {formatLabel}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 font-semibold text-[11px]">
                        {ex.cognitiveLevel || 'Thông hiểu'}
                      </td>
                      <td className="py-2.5 px-4 space-y-1">
                        <p className="font-bold text-slate-900 text-xs">
                          {getEffectiveQuestionText(ex, worksheet.lessonTitle)}
                        </p>
                        {ex.options && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {ex.options.map((opt, oIdx) => (
                              <span key={oIdx} className="text-[10px] bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded border border-slate-200 font-medium">
                                {opt}
                              </span>
                            ))}
                          </div>
                        )}
                        {ex.isValid === false && ex.validationErrors && ex.validationErrors.length > 0 && (
                          <div className="p-1.5 rounded-lg bg-rose-50 border border-rose-200 text-[10px] text-rose-800 font-semibold">
                            ⚠️ Lỗi kiểm định: {ex.validationErrors.join('; ')}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 text-[11px] italic space-y-1">
                        <div>{ex.sourceCitation || 'Chưa gắn trích dẫn nguồn'}</div>
                        <div className="flex flex-wrap gap-1 not-italic">
                          {ex.knowledgeId && (
                            <span className="px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-800 font-black text-[10px]">
                              {ex.knowledgeId}
                            </span>
                          )}
                          {ex.outcomeId && (
                            <span className="px-1.5 py-0.2 rounded bg-teal-100 text-teal-800 font-black text-[10px]">
                              {ex.outcomeId}
                            </span>
                          )}
                          {ex.themeId && (
                            <span className="px-1.5 py-0.2 rounded bg-sky-100 text-sky-800 font-black text-[10px]">
                              {ex.themeId}
                            </span>
                          )}
                          {ex.isExtension && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-100 text-amber-800 font-black text-[10px]">
                              Câu hỏi vận dụng mở rộng
                            </span>
                          )}
                        </div>
                        {(ex.sourceMaterialId || ex.analysisVersion) && (
                          <div className="text-[9px] text-slate-400 not-italic font-mono truncate" title={`${ex.sourceMaterialId || ''} • ${ex.analysisVersion || ''}`}>
                            {ex.sourceMaterialId ? `ID: ${ex.sourceMaterialId.slice(0, 14)}` : ''}
                            {ex.analysisVersion ? ` • ${ex.analysisVersion.slice(0, 10)}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] font-medium text-emerald-800">
                        {ex.teacherAnswerKey || (ex.correctOption ? `Đáp án ${ex.correctOption}` : 'Theo hướng dẫn GV')}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {isApproved ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                            <Check className="w-2.5 h-2.5 text-emerald-600" />
                            Đã duyệt
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                            Chờ duyệt
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleToggleApprove(idx)}
                            className={`px-2 py-1 rounded-lg border text-[11px] font-bold transition-all cursor-pointer ${
                              isApproved
                                ? 'bg-slate-100 text-slate-600 hover:bg-slate-200 border-slate-300'
                                : 'bg-emerald-600 text-white hover:bg-emerald-700 border-emerald-700'
                            }`}
                            title={isApproved ? 'Hủy duyệt câu này' : 'Duyệt câu này'}
                          >
                            {isApproved ? 'Bỏ duyệt' : 'Duyệt'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingModalExercise({ index: idx, exercise: { ...ex } })}
                            className="p-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition-all cursor-pointer"
                            title="Chỉnh sửa câu hỏi này"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isRegenerating}
                            onClick={() => handleRegenerateSingleExercise(idx)}
                            className="p-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-700 border border-teal-200 transition-all cursor-pointer disabled:opacity-50"
                            title="Tạo lại câu này với AI bám sát tài liệu nguồn"
                          >
                            {isRegenerating ? (
                              <RefreshCw className="w-3.5 h-3.5 animate-spin text-teal-600" />
                            ) : (
                              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                            )}
                          </button>
                          {worksheet.exercises.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteExercise(idx)}
                              className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition-all cursor-pointer"
                              title="Xóa câu hỏi này"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL: CHỈNH SỬA CHI TIẾT CÂU HỎI (EXERCISE EDITOR MODAL)  */}
      {/* ========================================================= */}
      {editingModalExercise && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center font-black">
                  #{editingModalExercise.index + 1}
                </div>
                <div>
                  <h3 className="font-black text-sm sm:text-base text-slate-900 uppercase">
                    CHỈNH SỬA CÂU HỎI {editingModalExercise.index + 1}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Dạng: {editingModalExercise.exercise.type} • Mức độ: {editingModalExercise.exercise.cognitiveLevel || 'Thông hiểu'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingModalExercise(null)}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Lời dẫn / Hướng dẫn làm bài (Instruction):</label>
                <input
                  type="text"
                  value={editingModalExercise.exercise.instruction || ''}
                  onChange={(e) =>
                    setEditingModalExercise({
                      ...editingModalExercise,
                      exercise: { ...editingModalExercise.exercise, instruction: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 font-medium focus:outline-hidden focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Nội dung câu hỏi kiến thức (Question Text):</label>
                <textarea
                  rows={3}
                  value={editingModalExercise.exercise.questionText || ''}
                  onChange={(e) =>
                    setEditingModalExercise({
                      ...editingModalExercise,
                      exercise: { ...editingModalExercise.exercise, questionText: e.target.value },
                    })
                  }
                  className="w-full p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 font-medium focus:outline-hidden focus:border-indigo-500 leading-relaxed"
                />
              </div>

              {/* Multiple Choice Options Editor */}
              {editingModalExercise.exercise.type === 'multiple_choice' && editingModalExercise.exercise.options && (
                <div className="space-y-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <label className="block font-bold text-slate-700">Các phương án trả lời (A, B, C, D):</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {editingModalExercise.exercise.options.map((opt, oIdx) => (
                      <div key={oIdx} className="flex items-center gap-1.5">
                        <span className="w-6 h-6 rounded-lg bg-indigo-100 text-indigo-700 font-black text-xs flex items-center justify-center shrink-0">
                          {String.fromCharCode(65 + oIdx)}
                        </span>
                        <input
                          type="text"
                          value={asCleanString(opt).replace(/^[A-D][\.\:\)\-]\s*/i, '')}
                          onChange={(e) => {
                            const newOpts = normalizeStringArray(editingModalExercise.exercise.options);
                            newOpts[oIdx] = `${String.fromCharCode(65 + oIdx)}. ${e.target.value}`;
                            setEditingModalExercise({
                              ...editingModalExercise,
                              exercise: { ...editingModalExercise.exercise, options: newOpts },
                            });
                          }}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="pt-1 flex items-center gap-2">
                    <span className="font-bold text-slate-700">Đáp án đúng:</span>
                    {['A', 'B', 'C', 'D'].map((lettr) => (
                      <button
                        key={lettr}
                        type="button"
                        onClick={() =>
                          setEditingModalExercise({
                            ...editingModalExercise,
                            exercise: { ...editingModalExercise.exercise, correctOption: lettr },
                          })
                        }
                        className={`w-7 h-7 rounded-lg text-xs font-black cursor-pointer border transition-all ${
                          (editingModalExercise.exercise.correctOption || 'A').toUpperCase() === lettr
                            ? 'bg-emerald-600 text-white border-emerald-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {lettr}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Mức độ nhận thức:</label>
                  <select
                    value={editingModalExercise.exercise.cognitiveLevel || 'Thông hiểu'}
                    onChange={(e) =>
                      setEditingModalExercise({
                        ...editingModalExercise,
                        exercise: { ...editingModalExercise.exercise, cognitiveLevel: e.target.value as any },
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
                  >
                    <option value="Nhận biết">Nhận biết</option>
                    <option value="Thông hiểu">Thông hiểu</option>
                    <option value="Vận dụng">Vận dụng</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Trích dẫn nguồn tài liệu:</label>
                  <input
                    type="text"
                    value={editingModalExercise.exercise.sourceCitation || ''}
                    onChange={(e) =>
                      setEditingModalExercise({
                        ...editingModalExercise,
                        exercise: { ...editingModalExercise.exercise, sourceCitation: e.target.value },
                      })
                    }
                    placeholder="VD: SGK Tin học 3, Mục Khám phá 1, Trang 25"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Đáp án giáo viên & Hướng dẫn chấm:</label>
                <textarea
                  rows={2}
                  value={editingModalExercise.exercise.teacherAnswerKey || ''}
                  onChange={(e) =>
                    setEditingModalExercise({
                      ...editingModalExercise,
                      exercise: { ...editingModalExercise.exercise, teacherAnswerKey: e.target.value },
                    })
                  }
                  className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 font-medium"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingModalExercise(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs hover:bg-slate-200 cursor-pointer"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={() => handleSaveModalExercise(editingModalExercise.index, editingModalExercise.exercise)}
                className="px-5 py-2 rounded-xl bg-indigo-600 text-white font-black text-xs hover:bg-indigo-700 shadow-xs cursor-pointer"
              >
                Lưu câu hỏi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PRINTABLE A4 WORKSHEET SHEET */}
      <div className="p-6 sm:p-10 rounded-3xl bg-white border border-slate-300 shadow-xl space-y-6 print-sheet relative">
        {/* Answer Key Badge Watermark on Screen */}
        {showAnswerKey && (
          <div className="no-print absolute top-4 right-4 bg-amber-500 text-white px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider shadow-sm flex items-center gap-1.5">
            <Star className="w-3.5 h-3.5 fill-white" />
            <span>Đang bật: Bản Đáp Án Giáo Viên</span>
          </div>
        )}

        {/* A4 Sheet Header (Standardized) */}
        <div className="border-b-2 border-slate-900 pb-4">
          <div className="flex justify-between items-start text-xs font-bold text-slate-800">
            <div className="flex items-center gap-3">
              <img
                src="/assets/logo-lac-long-quan.png"
                alt="Logo Trường Tiểu học Lạc Long Quân"
                className="w-14 h-14 object-contain rounded-full border border-slate-400 bg-white p-0.5 shrink-0 shadow-2xs"
              />
              <div>
                <p className="uppercase font-black text-sm tracking-tight">{schoolName}</p>
                <p className="text-slate-600 font-semibold">TỔ CHUYÊN MÔN TIN HỌC TIỂU HỌC</p>
              </div>
            </div>
            <div className="text-right">
              <p className="uppercase font-black text-teal-800 text-xs sm:text-sm">
                {worksheet.studentType}
              </p>
              <p className="text-slate-500 font-medium">Năm học {getSchoolYear(worksheet.createdAt)}</p>
            </div>
          </div>

          <div className="text-center my-4 space-y-1">
            <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tight text-slate-900">
              PHIẾU HỌC TẬP MÔN TIN HỌC – {worksheet.grade.toUpperCase()}
            </h1>
            <p className="text-sm sm:text-base font-extrabold text-teal-800 uppercase">
              {worksheet.lessonTitle}
            </p>
          </div>

          {/* Student Info Area */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2.5 text-xs font-semibold text-slate-700 border-t border-dashed border-slate-300">
            <p>Họ và tên học sinh: ............................................................................</p>
            <p className="sm:text-right">
              Lớp: {worksheet.grade.replace(/[^0-9]/g, '') || '3'}/..... • Máy tính số: ................ • Ngày: ...../...../202...
            </p>
          </div>
        </div>

        {/* Exercises Section */}
        <div className="space-y-6 text-sm">
          {worksheet.exercises.map((ex, idx) => {
            const qNum = idx + 1;
            return (
              <div
                key={ex.id || idx}
                className="p-4 sm:p-5 rounded-2xl bg-slate-50/70 border border-slate-200/90 space-y-3 transition-all hover:border-teal-300 hover:bg-slate-50 relative"
              >
                {/* Exercise Header & Reorder Actions */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 flex-1">
                    <span className="w-7 h-7 rounded-xl bg-teal-700 text-white text-xs flex items-center justify-center font-black shrink-0 shadow-2xs">
                      {qNum}
                    </span>
                    <div className="flex-1">
                      {isEditing ? (
                        <input
                          type="text"
                          value={ex.title}
                          onChange={(e) => handleUpdateExercise(idx, 'title', e.target.value)}
                          className="w-full px-2 py-1 text-sm font-black border border-indigo-300 rounded-lg bg-indigo-50/50"
                        />
                      ) : (
                        <h3 className="font-black text-slate-900 text-sm sm:text-base">
                          {asCleanString(ex.title).startsWith('Câu') ? asCleanString(ex.title) : `Câu ${qNum}: ${asCleanString(ex.title) || 'Bài tập'}`}
                        </h3>
                      )}
                      <p className="text-xs text-slate-600 italic mt-0.5">
                        {asCleanString(ex.instruction)}
                      </p>
                    </div>
                  </div>

                  {/* Reorder and Delete controls in edit mode */}
                  {isEditing && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleMoveUp(idx)}
                        disabled={idx === 0}
                        className="p-1 rounded-lg text-slate-600 hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
                        title="Di chuyển lên trên"
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveDown(idx)}
                        disabled={idx === worksheet.exercises.length - 1}
                        className="p-1 rounded-lg text-slate-600 hover:bg-slate-200 disabled:opacity-30 cursor-pointer"
                        title="Di chuyển xuống dưới"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteExercise(idx)}
                        className="p-1 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                        title="Xóa câu hỏi này"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Teacher Metadata Tag (Only shown in teacher screen, never printed) */}
                {(ex.sourceCitation || ex.knowledgeId || ex.outcomeId || ex.themeId || ex.isExtension || ex.sourceMaterialId) && (
                  <div className="flex items-center gap-2 text-[10px] font-bold text-teal-800 bg-teal-50 px-2.5 py-1 rounded-lg border border-teal-200/80 no-print flex-wrap">
                    <BookOpen className="w-3 h-3 text-teal-600" />
                    {ex.knowledgeId && (
                      <span className="px-1.5 py-0.2 rounded bg-indigo-600 text-white font-black">{ex.knowledgeId}</span>
                    )}
                    {ex.outcomeId && (
                      <span className="px-1.5 py-0.2 rounded bg-teal-600 text-white font-black">{ex.outcomeId}</span>
                    )}
                    {ex.themeId && (
                      <span className="px-1.5 py-0.2 rounded bg-sky-600 text-white font-black">{ex.themeId}</span>
                    )}
                    {ex.isExtension && (
                      <span className="px-1.5 py-0.2 rounded bg-amber-500 text-white font-black">Câu hỏi vận dụng mở rộng</span>
                    )}
                    {ex.sourceCitation && <span>Nguồn: {ex.sourceCitation}</span>}
                    {ex.cognitiveLevel && (
                      <span className="text-slate-600 font-semibold">• Mức độ: {ex.cognitiveLevel}</span>
                    )}
                    {ex.learningOutcomeLink && (
                      <span className="text-indigo-700 font-medium truncate">• YCCĐ: {ex.learningOutcomeLink}</span>
                    )}
                    {(ex.sourceMaterialId || ex.analysisVersion) && (
                      <span className="text-slate-500 font-mono font-normal">
                        • {ex.sourceMaterialId ? `Tài liệu: ${ex.sourceMaterialId.slice(0, 14)}` : ''}
                        {ex.analysisVersion ? ` (${ex.analysisVersion.slice(0, 10)})` : ''}
                      </span>
                    )}
                  </div>
                )}

                {ex.isValid === false && ex.validationErrors && ex.validationErrors.length > 0 && (
                  <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-800 font-semibold no-print flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    <span>Cần kiểm tra câu hỏi này: {ex.validationErrors.join('; ')}</span>
                  </div>
                )}

                {/* Structured Question Content by Type */}
                <div className="space-y-2.5 pt-1">
                  {/* 1. MULTIPLE CHOICE */}
                  {ex.type === 'multiple_choice' && ex.options && (
                    <div className="space-y-2">
                      <p className="font-bold text-slate-900 text-xs sm:text-sm">
                        {getEffectiveQuestionText(ex, worksheet.lessonTitle)}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        {normalizeStringArray(ex.options).map((opt: string, oIdx: number) => {
                          const safeOpt = asCleanString(opt);
                          const letter = safeOpt.match(/^[A-D]/i)?.[0]?.toUpperCase() || String.fromCharCode(65 + oIdx);
                          const optText = safeOpt.replace(/^[A-D][\.\:\)\-]\s*/i, '').trim();
                          const isCorrect = showAnswerKey && letter === asCleanString(ex.correctOption || 'A').toUpperCase();
                          return (
                            <div
                              key={oIdx}
                              className={`p-2.5 px-3 rounded-xl border text-xs flex items-center gap-2 transition-all ${
                                isCorrect
                                  ? 'bg-emerald-50 border-emerald-400 text-emerald-950 font-bold ring-1 ring-emerald-300'
                                  : 'bg-white border-slate-200 text-slate-800'
                              }`}
                            >
                              <span
                                className={`w-5 h-5 rounded-full flex items-center justify-center font-black text-[11px] shrink-0 ${
                                  isCorrect ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700 border border-slate-300'
                                }`}
                              >
                                {letter}
                              </span>
                              <span className="flex-1">{optText || safeOpt}</span>
                              {isCorrect && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 2. TRUE / FALSE */}
                  {ex.type === 'true_false' && (
                    <div className="space-y-2">
                      <p className="font-bold text-slate-900 text-xs sm:text-sm">
                        {getEffectiveQuestionText(ex, worksheet.lessonTitle)}
                      </p>
                      <div className="flex items-center gap-3 pt-1">
                        <div
                          className={`px-4 py-2 rounded-xl border text-xs font-black flex items-center gap-2 ${
                            showAnswerKey && ex.isTrueStatement !== false
                              ? 'bg-emerald-100 border-emerald-500 text-emerald-950 ring-2 ring-emerald-300'
                              : 'bg-white border-slate-300 text-slate-700'
                          }`}
                        >
                          <Square className="w-4 h-4" />
                          <span>[  ] ĐÚNG</span>
                          {showAnswerKey && ex.isTrueStatement !== false && (
                            <Check className="w-3.5 h-3.5 text-emerald-700" />
                          )}
                        </div>
                        <div
                          className={`px-4 py-2 rounded-xl border text-xs font-black flex items-center gap-2 ${
                            showAnswerKey && ex.isTrueStatement === false
                              ? 'bg-emerald-100 border-emerald-500 text-emerald-950 ring-2 ring-emerald-300'
                              : 'bg-white border-slate-300 text-slate-700'
                          }`}
                        >
                          <Square className="w-4 h-4" />
                          <span>[  ] SAI</span>
                          {showAnswerKey && ex.isTrueStatement === false && (
                            <Check className="w-3.5 h-3.5 text-emerald-700" />
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 3. MATCHING (2-COLUMN TABLE) */}
                  {ex.type === 'matching' && normalizeMatchingPairs(ex.matchingPairs).length > 0 && (
                    <div className="space-y-2">
                      <p className="font-semibold text-slate-800 text-xs sm:text-sm">
                        {extractStructuredContentText(ex.content)}
                      </p>
                      <div className="overflow-x-auto rounded-xl border border-slate-300 bg-white">
                        <table className="w-full text-xs text-left border-collapse">
                          <thead>
                            <tr className="bg-teal-50 border-b border-slate-300 text-teal-950 font-black">
                              <th className="p-2.5 w-1/2 border-r border-slate-300">
                                {asCleanString(ex.columnALabel) || 'Cột A (Khái niệm / Tên mục)'}
                              </th>
                              <th className="p-2.5 w-1/2">
                                {asCleanString(ex.columnBLabel) || 'Cột B (Mô tả / Ý nghĩa tương ứng)'}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {normalizeMatchingPairs(ex.matchingPairs).map((pair: [string, string], pIdx: number) => {
                              const leftText = asCleanString(pair[0]);
                              const rightText = asCleanString(pair[1]);
                              const leftLetter = `${pIdx + 1}. `;
                              const rightLetter = `${String.fromCharCode(97 + pIdx)}. `;
                              return (
                                <tr key={pIdx} className="border-b border-slate-200 last:border-b-0">
                                  <td className="p-2.5 border-r border-slate-300 font-medium text-slate-900 bg-slate-50/40">
                                    <strong>{leftLetter}</strong>
                                    {leftText}
                                  </td>
                                  <td className="p-2.5 text-slate-800">
                                    <strong>{rightLetter}</strong>
                                    {rightText}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* 4. FILL IN THE BLANK */}
                  {ex.type === 'fill_in_blank' && (
                    <div className="space-y-2">
                      {normalizeStringArray(ex.wordBank).length > 0 && (
                        <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
                          <span className="font-bold">Từ khóa gợi ý: </span>
                          <span className="font-semibold">
                            {normalizeStringArray(ex.wordBank).map((w) => `[ ${w} ]`).join('   ')}
                          </span>
                        </div>
                      )}
                      <p className="p-3 rounded-xl bg-white border border-slate-200 font-medium text-slate-800 text-xs sm:text-sm leading-relaxed">
                        {extractStructuredContentText(ex.content)}
                      </p>
                    </div>
                  )}

                  {/* 5. ORDERING */}
                  {ex.type === 'ordering' && normalizeStringArray(ex.orderingItems).length > 0 && (
                    <div className="space-y-2">
                      <p className="font-semibold text-slate-800 text-xs sm:text-sm">
                        {extractStructuredContentText(ex.content)}
                      </p>
                      <div className="space-y-1.5 pt-1">
                        {normalizeStringArray(ex.orderingItems).map((step: string, sIdx: number) => (
                          <div
                            key={sIdx}
                            className="p-2.5 px-3 rounded-xl bg-white border border-slate-200 text-xs flex items-center gap-2"
                          >
                            <span className="w-8 py-0.5 text-center font-bold text-slate-500 border border-dashed border-slate-400 rounded-md">
                              ( .... )
                            </span>
                            <span className="text-slate-800">{step}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 6. SHORT ANSWER / ESSAY */}
                  {ex.type === 'short_answer' && (
                    <div className="space-y-2">
                      <p className="font-bold text-slate-900 text-xs sm:text-sm">
                        {getEffectiveQuestionText(ex, worksheet.lessonTitle)}
                      </p>
                      <div className="space-y-2 pt-1">
                        {Array.from({ length: Math.min(ex.answerAreaLines || 3, 4) }).map((_, l) => (
                          <div key={l} className="border-b border-dotted border-slate-400 h-6"></div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 7. PRACTICE TASK */}
                  {ex.type === 'practice_task' && (
                    <div className="space-y-2.5">
                      <p className="font-semibold text-slate-800 text-xs sm:text-sm">
                        {extractStructuredContentText(ex.content)}
                      </p>

                      {ex.practiceTaskDetails && (
                        <div className="p-3.5 rounded-xl bg-teal-50/80 border border-teal-200 space-y-2 text-xs">
                          {asCleanString(ex.practiceTaskDetails.taskName) && (
                            <p className="font-black text-teal-950">
                              💻 Nhiệm vụ: {asCleanString(ex.practiceTaskDetails.taskName)}
                            </p>
                          )}

                          {normalizeStringArray(ex.practiceTaskDetails.steps).length > 0 && (
                            <div className="space-y-1">
                              <span className="font-bold text-teal-900">Các bước thực hiện:</span>
                              {normalizeStringArray(ex.practiceTaskDetails.steps).map((st, stIdx) => (
                                <div key={stIdx} className="flex items-start gap-2 pl-2">
                                  <Square className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                                  <span className="text-slate-800">{st}</span>
                                </div>
                              ))}
                            </div>
                          )}

                          {asCleanString(ex.practiceTaskDetails.expectedProduct) && (
                            <p className="text-teal-900 font-semibold pt-1 border-t border-teal-200">
                              🎯 Sản phẩm cần đạt: {asCleanString(ex.practiceTaskDetails.expectedProduct)}
                            </p>
                          )}

                          {asCleanString(ex.practiceTaskDetails.rubric) && (
                            <p className="text-slate-600 italic">
                              ⭐ Tiêu chí đánh giá: {asCleanString(ex.practiceTaskDetails.rubric)}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Teacher Answer Key Box */}
                {showAnswerKey && (
                  <div className="p-3.5 rounded-xl bg-amber-50/90 border border-amber-300 text-xs text-amber-950 shadow-2xs">
                    <div className="flex items-center gap-1.5 font-black text-amber-900 uppercase mb-1">
                      <CheckCircle className="w-3.5 h-3.5 text-amber-700" />
                      <span>🎯 ĐÁP ÁN & HƯỚNG DẪN CHẤM ĐIỂM (GIÁO VIÊN):</span>
                    </div>
                    {isEditing ? (
                      <input
                        type="text"
                        value={ex.teacherAnswerKey || ''}
                        onChange={(e) => handleUpdateExercise(idx, 'teacherAnswerKey', e.target.value)}
                        className="w-full px-2 py-1 text-xs border border-amber-300 rounded-lg bg-white mt-1"
                      />
                    ) : (
                      <p className="font-semibold leading-relaxed">
                        {ex.teacherAnswerKey || 'Học sinh thao tác đúng yêu cầu và trả lời chính xác các thuật ngữ.'}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Bonus Star Challenge */}
          {worksheet.bonusStarChallenge && (
            <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-xs font-bold text-amber-950 flex items-center gap-2.5">
              <Star className="w-5 h-5 text-amber-500 fill-amber-400 shrink-0" />
              <span>{worksheet.bonusStarChallenge}</span>
            </div>
          )}

          {/* Teacher Signature & Star Rating Footer */}
          <div className="pt-6 border-t border-slate-300 flex justify-between items-start text-xs text-slate-700">
            <div>
              <p className="font-bold text-slate-900">Đánh giá kết quả của Thầy/Cô (TT 27):</p>
              <p className="mt-1 font-semibold text-amber-800">
                ⭐⭐⭐ (Hoàn thành tốt) • ⭐⭐ (Hoàn thành) • ⭐ (Cần cố gắng)
              </p>
              <p className="mt-2 text-slate-500">
                Lời phê: .......................................................................................................
              </p>
            </div>
            <div className="text-center min-w-[180px]">
              <p className="font-bold text-slate-900">GIÁO VIÊN BỘ MÔN</p>
              <p className="text-[11px] text-slate-500 mt-0.5">{schoolName}</p>
              <div className="h-10"></div>
              <p className="font-black text-slate-900 text-xs uppercase">{teacherName}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Share Link & Code Modal */}
      <WorksheetShareModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        worksheet={worksheet}
        publishStatus={publishStatus}
        onRetryPublish={handleRetryPublishWorksheet}
        onTogglePublish={handleToggleWorksheetPublish}
        onOpenStudentView={() => {
          if (onOpenStudentPortal) {
            onOpenStudentPortal(worksheet);
          } else {
            setShareError('Không tìm thấy cổng học sinh nội bộ. Thầy/Cô hãy sao chép link chia sẻ ở hộp thoại để mở thử.');
          }
        }}
      />

      {/* Teacher Evaluation & Grading Dashboard Modal */}
      <WorksheetEvaluationModal
        isOpen={isEvaluationModalOpen}
        onClose={() => setIsEvaluationModalOpen(false)}
        worksheet={worksheet}
        submissions={submissions}
        onUpdateSubmission={handleUpdateSubmission}
        onDeleteSubmission={handleDeleteSubmission}
        onClearSubmissions={handleClearSubmissions}
        onRefreshSubmissions={() => fetchSubmissions(worksheet.id)}
        isLoading={submissionsLoading}
        loadError={submissionsLoadError}
        isLiveConnected={isSubmissionsLive}
        onSelectLesson={(lesson) => onLessonChange(lesson)}
      />

      {/* A4 Print Preview & PDF Export Modal (High Fidelity iframe Preview) */}
      {isPreviewModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto font-sans">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[96vh] flex flex-col shadow-2xl border border-slate-300 overflow-hidden animate-in zoom-in-95 duration-150">
            {/* Modal Header Controls */}
            <div className="p-4 sm:p-5 border-b border-slate-200 bg-linear-to-r from-teal-50 via-emerald-50 to-sky-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-teal-600 text-white flex items-center justify-center shadow-md shadow-teal-200 shrink-0">
                  <Printer className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-slate-900 text-sm sm:text-base uppercase">
                    XEM TRƯỚC KHỔ IN A4 & XUẤT TÀI LIỆU
                  </h3>
                  <p className="text-xs text-slate-500">
                    Bản in chuẩn A4 (Times New Roman, căn lề 15mm-20mm, không tràn trang)
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Toggle Answer Key */}
                <button
                  type="button"
                  onClick={() => setShowAnswerKey(!showAnswerKey)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                    showAnswerKey
                      ? 'bg-amber-100 text-amber-900 border-amber-300 font-black'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {showAnswerKey ? 'Bản Giáo Viên (Có đáp án)' : 'Bản Học Sinh (Để trống)'}
                </button>

                {/* Word Export */}
                <button
                  type="button"
                  onClick={handleExportWord}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-bold shadow-xs cursor-pointer"
                  title="Tải về file Microsoft Word (.doc)"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Tải Word (.doc)</span>
                </button>

                {/* Isolated Direct Print */}
                <button
                  type="button"
                  onClick={executePrintIsolated}
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black shadow-md shadow-teal-200 cursor-pointer"
                  title="In phiếu A4 hoặc Lưu thành PDF"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>In Phiếu A4 (PDF)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsPreviewModalOpen(false)}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* A4 Paper IFrame Scroll Container (100% Visual Fidelity to Printout) */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-200 flex justify-center">
              <iframe
                title="A4 Print Preview"
                srcDoc={renderWorksheetPrintHtml(worksheet, schoolName, teacherName, showAnswerKey)}
                className="w-full max-w-[210mm] min-h-[297mm] bg-white rounded-xl shadow-2xl border border-slate-400"
                style={{ height: '80vh' }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
