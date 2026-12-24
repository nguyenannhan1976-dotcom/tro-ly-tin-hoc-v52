import { getSchoolYear } from '../../utils/schoolYear';
import React from 'react';
import {
  FileText,
  Upload,
  BookOpen,
  Edit3,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Eye,
  FileCheck,
  RefreshCw,
  FolderOpen,
  X,
  ShieldCheck,
  Info,
  Clock,
  Layers,
  ArrowRight,
  File,
  Image as ImageIcon,
} from 'lucide-react';
import { GradeLevel, LessonMaterial, MaterialAnalysisResult, MaterialFile, ContentQualityAuditReport } from '../../types';
import { CURRICULUM_LESSONS, getCurriculumByGrade, findLessonByTitleOrNumber } from '../../data/curriculumData';
import {
  MaterialService,
  ANALYSIS_STAGE_LABELS,
  MaterialAnalysisError,
  savePendingMaterialJobMeta,
  loadPendingMaterialJobMeta,
  clearPendingMaterialJobMeta,
  type AnalysisStageKey,
  type AnalysisChunkProgress,
  type MaterialAnalysisJobClient,
  type MaterialAnalysisJobChunkSummary,
  type AiQuotaStatusSnapshot,
  type GeminiQuotaKind,
} from '../../services/materialService';
import {
  saveMaterialToCloudStrict,
  enqueuePendingCloudSync,
  removePendingCloudSync,
  deleteMaterialFromCloud,
  saveMaterialJobToCloud,
  getMaterialJobFromCloud,
  listPendingMaterialJobsFromCloud,
  deleteMaterialJobFromCloud,
} from '../../services/firestoreSyncService';
import { LibraryService, emitLibraryUpdated } from '../../services/libraryService';
import { useLessonMaterial } from '../../contexts/LessonMaterialContext';
import { hasCompleteFourFrames } from '../../utils/materialConfirmation';
import {
  computeMaterialContentHash,
  formatFileSizeShort,
  optimizeDocumentImage,
  readNonImageDocumentFile,
} from '../../utils/imageOptimizer';
import {
  SUPPORTED_BOOK_SERIES,
  SUPPORTED_GRADES,
  auditFourFrameConsistency,
  detectBookSeriesFromText,
  formatDetectionConfidenceLabel,
  normalizeBookSeries,
  normalizeGradeLevel,
  normalizeLessonNumberDisplay,
  resolveCurriculumMatch,
  shouldShowSyncBanner,
} from '../../utils/materialSync';

interface LessonSourceSelectorProps {
  currentGrade: GradeLevel;
  currentLesson: string;
  onLessonChange: (lesson: string) => void;
  onGradeChange?: (grade: GradeLevel) => void;
  onGradeAndLessonChange?: (grade: GradeLevel, lesson: string) => void;
  activeMaterial?: LessonMaterial | null;
  onMaterialConfirmed?: (mat: LessonMaterial) => void;
  onMaterialInvalidated?: () => void;
  onAuditRequested?: () => void;
  qualityReport?: ContentQualityAuditReport | null;
  mode?: 'worksheet' | 'game';
}

export const LessonSourceSelector: React.FC<LessonSourceSelectorProps> = ({
  currentGrade,
  currentLesson,
  onLessonChange,
  onGradeChange,
  onGradeAndLessonChange,
  onMaterialConfirmed,
  onMaterialInvalidated,
  qualityReport,
  mode = 'worksheet',
}) => {
  const {
    activeMaterial,
    confirmationState,
    sourceType,
    setSourceType,
    uploadedFiles,
    setUploadedFiles,
    manualText,
    setManualText,
    forcePdfOcr,
    setForcePdfOcr,
    getCachedByHash,
    cacheMaterialByHash,
    setActiveMaterialForLesson,
    selectLibraryMaterial,
    applySyncedMaterial,
    preserveInputsForNextSync,
    invalidateMaterial,
  } = useLessonMaterial();

  const [analyzing, setAnalyzing] = React.useState(false);
  const [compressing, setCompressing] = React.useState(false);
  const [analysisStage, setAnalysisStage] = React.useState<AnalysisStageKey>('reading');
  const [stageMessage, setStageMessage] = React.useState<string>('');
  const [stageDetail, setStageDetail] = React.useState<string>('');
  const [chunkProgress, setChunkProgress] = React.useState<AnalysisChunkProgress | null>(null);
  const [failedStage, setFailedStage] = React.useState<AnalysisStageKey | null>(null);
  const [activeJobId, setActiveJobId] = React.useState<string | null>(null);
  const [lastCompletedBanner, setLastCompletedBanner] = React.useState<{
    elapsedSec: string;
    label: string;
  } | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = React.useState<number>(0);
  const [confirming, setConfirming] = React.useState(false);
  const [syncing, setSyncing] = React.useState(false);
  const [syncSuccessNotice, setSyncSuccessNotice] = React.useState<string>('');
  const [cloudSyncNotice, setCloudSyncNotice] = React.useState<{
    type: 'saved' | 'pending' | 'error';
    text: string;
  } | null>(null);
  const [retryingCloudSync, setRetryingCloudSync] = React.useState(false);
  const [analysisError, setAnalysisError] = React.useState('');
  const [isLibraryOpen, setIsLibraryOpen] = React.useState(false);
  const [savedMaterials, setSavedMaterials] = React.useState<LessonMaterial[]>([]);
  const [loadingLibrary, setLoadingLibrary] = React.useState(false);
  const [previewFile, setPreviewFile] = React.useState<{ name: string; url?: string; text?: string } | null>(null);
  const [isQualityAuditOpen, setIsQualityAuditOpen] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const analyzingRef = React.useRef<boolean>(false);
  const abortControllerRef = React.useRef<AbortController | null>(null);
  const analysisStartTimeRef = React.useRef<number>(0);
  const activeJobIdRef = React.useRef<string | null>(null);

  const [restoredJobNotice, setRestoredJobNotice] = React.useState<string>('');
  const [activeJobDetail, setActiveJobDetail] = React.useState<MaterialAnalysisJobClient | null>(null);
  const [quotaStatus, setQuotaStatus] = React.useState<AiQuotaStatusSnapshot | null>(null);
  const [checkingQuota, setCheckingQuota] = React.useState(false);
  const [quotaCheckNotice, setQuotaCheckNotice] = React.useState('');
  const [cooldownRemainingSec, setCooldownRemainingSec] = React.useState(0);
  const [manualEditorOpen, setManualEditorOpen] = React.useState(false);
  const [editingChunkIdx, setEditingChunkIdx] = React.useState<number | null>(null);
  const [manualKText, setManualKText] = React.useState('');
  const [manualYText, setManualYText] = React.useState('');
  const [manualCText, setManualCText] = React.useState('');
  const [manualVText, setManualVText] = React.useState('');
  const [manualSText, setManualSText] = React.useState('');
  const [manualNoteText, setManualNoteText] = React.useState('');
  const [savingManualChunk, setSavingManualChunk] = React.useState(false);
  const [finalizingManual, setFinalizingManual] = React.useState(false);
  const [manualEditorFeedback, setManualEditorFeedback] = React.useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const activeJobMetaHashRef = React.useRef<string>('');
  const onMaterialConfirmedRef = React.useRef(onMaterialConfirmed);
  const setActiveMaterialForLessonRef = React.useRef(setActiveMaterialForLesson);
  React.useEffect(() => {
    onMaterialConfirmedRef.current = onMaterialConfirmed;
  }, [onMaterialConfirmed]);
  React.useEffect(() => {
    setActiveMaterialForLessonRef.current = setActiveMaterialForLesson;
  }, [setActiveMaterialForLesson]);

  // Live countdown ONLY when server/API returned a known nextRetryAt timestamp (never guessed for unknown_quota!)
  React.useEffect(() => {
    const nextIso = activeJobDetail?.nextRetryAt;
    const isKnown = Boolean(nextIso && activeJobDetail?.retrySource && activeJobDetail.retrySource !== 'unknown');
    if (!isKnown || !nextIso) {
      setCooldownRemainingSec(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((new Date(nextIso).getTime() - Date.now()) / 1000));
      setCooldownRemainingSec(rem);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [activeJobDetail?.nextRetryAt, activeJobDetail?.retrySource]);

  const loadChunkIntoEditor = React.useCallback((chunk: MaterialAnalysisJobChunkSummary) => {
    setEditingChunkIdx(chunk.index);
    const r = chunk.result;
    setManualKText((r?.knowledgeItems || []).map((k) => k.content).join('\n'));
    setManualYText((r?.outcomeItems || []).map((y) => y.outcome).join('\n'));
    setManualCText((r?.themeItems || []).map((c) => c.theme).join('\n'));
    setManualVText((r?.visualNotes || []).join('\n'));
    setManualSText((r?.summaryPoints || []).join('\n'));
    setManualNoteText(chunk.teacherNote || r?.teacherNote || '');
    setManualEditorFeedback(null);
  }, []);

  const openManualEditorForJob = React.useCallback(
    (job: MaterialAnalysisJobClient | null) => {
      setManualEditorOpen(true);
      setManualEditorFeedback(null);
      if (job && Array.isArray(job.chunks) && job.chunks.length > 0) {
        const preferred =
          job.chunks.find((c) => c.status === 'failed' || c.status === 'pending') ||
          job.chunks[0];
        loadChunkIntoEditor(preferred);
      }
    },
    [loadChunkIntoEditor]
  );

  const handleCheckQuotaStatus = React.useCallback(async () => {
    if (checkingQuota) return;
    setCheckingQuota(true);
    setQuotaCheckNotice('');
    try {
      const snap = await MaterialService.getAiQuotaStatus();
      setQuotaStatus(snap);
      if (snap.anyAvailable) {
        setQuotaCheckNotice('Đã kiểm tra (0 lượt gọi AI): Ít nhất 1 mô hình Gemini hiện sẵn sàng nhận yêu cầu.');
      } else if (snap.overallStatus === 'daily_quota') {
        setQuotaCheckNotice('Đã kiểm tra (0 lượt gọi AI): Các mô hình hiện đang ở trạng thái hết hạn mức theo ngày (RPD). Thầy/Cô có thể bổ sung nội dung thủ công ngay.');
      } else if (snap.overallStatus === 'unknown_quota') {
        setQuotaCheckNotice('Đã kiểm tra (0 lượt gọi AI): Lần lỗi 429 gần nhất không rõ loại hạn mức. Hệ thống không suy đoán thời gian khôi phục.');
      } else {
        setQuotaCheckNotice('Đã kiểm tra (0 lượt gọi AI): Các mô hình Gemini đang tạm nghỉ để tránh gửi yêu cầu quá tải.');
      }
    } catch (err: any) {
      setQuotaCheckNotice(err?.message || 'Không thể kiểm tra trạng thái hạn mức API.');
    } finally {
      setCheckingQuota(false);
    }
  }, [checkingQuota]);

  const formatQuotaKindLabel = (kind?: GeminiQuotaKind): string => {
    switch (kind) {
      case 'minute_rate_limit':
        return 'Giới hạn theo phút (RPM/TPM – Mã 429)';
      case 'daily_quota':
        return 'Hết hạn mức theo ngày (RPD – Mã 429)';
      case 'unknown_quota':
        return 'Mã 429 – Chưa xác định rõ loại hạn mức';
      case 'upstream_503':
        return 'Dịch vụ AI quá tải tạm thời (Mã 503)';
      case 'timeout_504':
        return 'Quá thời gian phản hồi (Mã 504 Timeout)';
      case 'auth_error':
        return 'Lỗi xác thực/quyền API (Mã 401/403)';
      case 'bad_request':
        return 'Yêu cầu chưa hợp lệ (Mã 400)';
      case 'server_error':
        return 'Lỗi phản hồi máy chủ AI';
      default:
        return 'Tạm dừng xử lý';
    }
  };

  const resetActiveAnalysisJob = React.useCallback((opts?: { clearStorage?: boolean; clearCloud?: boolean }) => {
    const prevId = activeJobIdRef.current;
    activeJobIdRef.current = null;
    activeJobMetaHashRef.current = '';
    setActiveJobId(null);
    setActiveJobDetail(null);
    setFailedStage(null);
    setChunkProgress(null);
    setLastCompletedBanner(null);
    setRestoredJobNotice('');
    setManualEditorOpen(false);
    setEditingChunkIdx(null);
    setManualEditorFeedback(null);
    setQuotaCheckNotice('');
    if (opts?.clearStorage) {
      clearPendingMaterialJobMeta({
        grade: currentGrade,
        lessonTitle: currentLesson,
        sourceType,
        forcePdfOcr,
      });
    }
    if (opts?.clearCloud && prevId) {
      deleteMaterialJobFromCloud(prevId).catch(() => {});
    }
  }, [currentGrade, currentLesson, sourceType, forcePdfOcr]);

  // Restore any matching incomplete analysis job after page reload (checks localStorage + Cloud Firestore + real server state!)
  React.useEffect(() => {
    let cancelled = false;
    activeJobIdRef.current = null;
    activeJobMetaHashRef.current = '';
    setActiveJobId(null);
    setActiveJobDetail(null);
    setFailedStage(null);
    setChunkProgress(null);
    setRestoredJobNotice('');
    setManualEditorOpen(false);
    setEditingChunkIdx(null);

    const saved = loadPendingMaterialJobMeta({
      grade: currentGrade,
      lessonTitle: currentLesson,
      sourceType,
      forcePdfOcr,
    });

    (async () => {
      let candidateJobId = saved?.jobId || null;
      let cloudJobFallback: MaterialAnalysisJobClient | null = null;

      if (!candidateJobId) {
        const cloudList = await listPendingMaterialJobsFromCloud({
          grade: currentGrade,
          lessonTitle: currentLesson,
          sourceType,
        });
        if (cancelled) return;
        if (cloudList.length > 0) {
          cloudJobFallback = cloudList[0] as MaterialAnalysisJobClient;
          candidateJobId = cloudJobFallback.id;
        }
      }
      if (!candidateJobId) return;

      activeJobIdRef.current = candidateJobId;
      activeJobMetaHashRef.current = saved?.contentHash || cloudJobFallback?.contentHash || '';
      setActiveJobId(candidateJobId);
      if (saved) {
        setChunkProgress({ completed: saved.chunksCompleted, total: saved.chunksTotal });
      } else if (cloudJobFallback) {
        setActiveJobDetail(cloudJobFallback);
        setChunkProgress({
          completed: cloudJobFallback.chunksCompleted,
          total: cloudJobFallback.chunksTotal,
          currentLabel: cloudJobFallback.missingChunkLabels?.[0],
        });
      }

      const inspected = await MaterialService.inspectMaterialAnalysisJob(candidateJobId);
      if (cancelled) return;

      if (inspected.state === 'not_found') {
        // Fallback to compact Cloud Firestore copy so completed chunk text results & manual completion survive Vercel cold starts!
        const cloudCopy = cloudJobFallback || ((await getMaterialJobFromCloud(candidateJobId)) as MaterialAnalysisJobClient | null);
        if (cancelled) return;
        if (cloudCopy && cloudCopy.status !== 'cancelled' && cloudCopy.status !== 'completed') {
          activeJobIdRef.current = cloudCopy.id;
          activeJobMetaHashRef.current = cloudCopy.contentHash || '';
          setActiveJobId(cloudCopy.id);
          setActiveJobDetail(cloudCopy);
          setChunkProgress({
            completed: cloudCopy.chunksCompleted,
            total: cloudCopy.chunksTotal,
            currentLabel: cloudCopy.chunks.find((c) => c.status !== 'completed')?.label,
          });
          setFailedStage(cloudCopy.failedStage || 'analyzing');
          setRestoredJobNotice(
            `Đã khôi phục ${cloudCopy.chunksCompleted}/${cloudCopy.chunksTotal} phần đã lưu từ đám mây (Firestore). Máy chủ tạm thời không giữ tệp ảnh gốc — Thầy/Cô có thể bấm "Bổ sung nội dung thủ công" để hoàn tất ngay mà không mất phần đã phân tích.`
          );
          if (cloudCopy.lastError) setAnalysisError(cloudCopy.lastError);
          return;
        }
        clearPendingMaterialJobMeta({ grade: currentGrade, lessonTitle: currentLesson, sourceType, forcePdfOcr });
        activeJobIdRef.current = null;
        activeJobMetaHashRef.current = '';
        setActiveJobId(null);
        setActiveJobDetail(null);
        setChunkProgress(null);
        return;
      }
      if (inspected.state === 'auth_error') {
        setFailedStage('reading');
        setAnalysisError(inspected.message);
        return;
      }
      if (inspected.state === 'network_error') {
        setFailedStage('reading');
        setRestoredJobNotice('Chưa thể xác minh tác vụ cũ do lỗi mạng — tiến độ cục bộ vẫn được giữ nguyên.');
        setAnalysisError(inspected.message);
        return;
      }

      const job = inspected.job;
      const matchesScope = job.grade === currentGrade && job.lessonTitle === currentLesson;
      if (!matchesScope || job.status === 'cancelled') {
        clearPendingMaterialJobMeta({ grade: currentGrade, lessonTitle: currentLesson, sourceType, forcePdfOcr });
        activeJobIdRef.current = null;
        activeJobMetaHashRef.current = '';
        setActiveJobId(null);
        setActiveJobDetail(null);
        setChunkProgress(null);
        return;
      }

      if (job.status === 'completed' && inspected.material && inspected.analysis && hasCompleteFourFrames(inspected.material)) {
        clearPendingMaterialJobMeta({ grade: currentGrade, lessonTitle: currentLesson, sourceType, forcePdfOcr });
        activeJobIdRef.current = null;
        activeJobMetaHashRef.current = '';
        setActiveJobId(null);
        setActiveJobDetail(null);
        setChunkProgress(null);
        setActiveMaterialForLessonRef.current(inspected.material);
        if (onMaterialConfirmedRef.current) onMaterialConfirmedRef.current(inspected.material);
        return;
      }

      // Valid incomplete job restored! Display real server progress without creating a new job.
      activeJobIdRef.current = job.id;
      activeJobMetaHashRef.current = job.contentHash || '';
      setActiveJobId(job.id);
      setActiveJobDetail(job);
      setChunkProgress({
        completed: job.chunksCompleted,
        total: job.chunksTotal,
        currentLabel: job.chunks.find((c) => c.status === 'failed' || c.status === 'pending' || c.status === 'running')?.label,
      });
      setFailedStage(job.failedStage || 'analyzing');
      savePendingMaterialJobMeta({
        jobId: job.id,
        grade: currentGrade,
        lessonTitle: currentLesson,
        sourceType,
        forcePdfOcr,
        contentHash: job.contentHash,
        chunksCompleted: job.chunksCompleted,
        chunksTotal: job.chunksTotal,
        missingChunkLabels: job.missingChunkLabels,
        status: job.status,
        lastError: job.lastError,
        quotaKind: job.quotaKind,
        retrySource: job.retrySource,
        nextRetryAt: job.nextRetryAt,
        updatedAt: new Date().toISOString(),
      });
      setRestoredJobNotice(
        `Đã khôi phục tiến độ tác vụ trước: ${job.chunksCompleted}/${job.chunksTotal} phần đã lưu an toàn.${
          inspected.reclaimedStale ? ' (Đã giải phóng phần bị treo do gián đoạn trước đó.)' : ''
        }`
      );
      if (job.lastError) {
        setAnalysisError(job.lastError);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentGrade, currentLesson, sourceType, forcePdfOcr]);

  // Live elapsed timer during active analysis
  React.useEffect(() => {
    if (!analyzing) return;
    setElapsedSeconds(0);
    const id = setInterval(() => {
      setElapsedSeconds((Date.now() - analysisStartTimeRef.current) / 1000);
    }, 200);
    return () => clearInterval(id);
  }, [analyzing]);

  // Abort any in-flight request only when component unmounts
  React.useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Manual sync override controls (pre-filled from AI detection when analysis arrives)
  const [syncGrade, setSyncGrade] = React.useState<GradeLevel>(currentGrade);
  const [syncBookSeries, setSyncBookSeries] = React.useState<string>('Kết nối tri thức');
  const [syncLessonNumber, setSyncLessonNumber] = React.useState<string>('');
  const [syncLessonTitle, setSyncLessonTitle] = React.useState<string>(currentLesson);
  const [showManualAdjust, setShowManualAdjust] = React.useState<boolean>(false);

  // Load curriculum metadata for matching grade, lesson number, and lesson title
  const lessonMeta = React.useMemo(() => {
    return findLessonByTitleOrNumber(currentGrade, currentLesson);
  }, [currentGrade, currentLesson]);

  // Persist material durably to Cloud Firestore with honest verification & pending retry queue (0 AI calls)
  const persistMaterialWithVerification = React.useCallback(async (mat: LessonMaterial): Promise<boolean> => {
    const res = await saveMaterialToCloudStrict(mat);
    if (res.ok) {
      removePendingCloudSync('material', mat.id);
      setCloudSyncNotice({
        type: 'saved',
        text: `Đã lưu tài liệu "${mat.lessonTitle}" vào Kho học liệu & Cloud Firestore.`,
      });
      emitLibraryUpdated({ reason: 'material-saved-cloud' });
      return true;
    }
    enqueuePendingCloudSync({
      id: mat.id,
      kind: 'material',
      label: mat.lessonTitle || mat.id,
      payload: mat,
      lastError: res.error,
      lastCode: res.code,
    });
    setCloudSyncNotice({
      type: 'pending',
      text: `Chưa đồng bộ được Cloud Firestore (${res.error || 'lỗi mạng/quyền'}). Đã giữ bản chờ đồng bộ — bấm "Thử đồng bộ lại" (0 lượt gọi AI).`,
    });
    emitLibraryUpdated({ reason: 'material-pending-sync' });
    return false;
  }, []);

  const handleRetryCloudSync = async () => {
    setRetryingCloudSync(true);
    try {
      const res = await LibraryService.retryPendingCloudSync();
      if (res.remaining === 0 && res.attempted > 0) {
        setCloudSyncNotice({
          type: 'saved',
          text: `Đã đồng bộ thành công ${res.succeeded} học liệu đang chờ lên Cloud Firestore (0 lượt gọi AI).`,
        });
        loadSavedMaterials();
      } else if (res.remaining > 0) {
        setCloudSyncNotice({
          type: 'pending',
          text: `Vẫn còn ${res.remaining} mục chờ đồng bộ Cloud (${res.lastError || 'vui lòng thử lại'}).`,
        });
      }
    } finally {
      setRetryingCloudSync(false);
    }
  };

  // Load materials library (always merge Server + Cloud Firestore — never stop at HTTP 200 [])
  const loadSavedMaterials = async () => {
    setLoadingLibrary(true);
    try {
      const { materials } = await LibraryService.listMaterialsMerged({ grade: currentGrade });
      setSavedMaterials(materials);
    } catch (e) {
      console.warn('Error loading materials library:', e);
    } finally {
      setLoadingLibrary(false);
    }
  };

  React.useEffect(() => {
    loadSavedMaterials();
  }, [currentGrade]);

  // Handle file uploads (Images, PDF, DOCX)
  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    processFiles(Array.from(files));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      processFiles(Array.from(e.dataTransfer.files));
    }
  };

  const processFiles = async (fileList: File[]) => {
    setAnalysisError('');
    const validExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.pdf', '.docx'];
    const validFiles: Array<{ file: File; ext: string; normalizedMime: string }> = [];

    for (const file of fileList) {
      const ext = '.' + file.name.split('.').pop()?.toLowerCase();
      if (!validExtensions.includes(ext)) {
        setAnalysisError(`Định dạng tệp "${file.name}" không được hỗ trợ. Vui lòng tải ảnh (JPG/PNG/WEBP), PDF hoặc Word (DOCX).`);
        continue;
      }

      if (file.size > 25 * 1024 * 1024) {
        setAnalysisError(`Tệp "${file.name}" quá lớn (${Math.round(file.size / 1024 / 1024)}MB). Vui lòng chọn tệp dưới 25MB.`);
        continue;
      }

      let normalizedMime = file.type || '';
      if (ext === '.pdf') normalizedMime = 'application/pdf';
      else if (ext === '.docx') normalizedMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      else if (ext === '.png') normalizedMime = 'image/png';
      else if (ext === '.jpg' || ext === '.jpeg') normalizedMime = 'image/jpeg';
      else if (ext === '.webp') normalizedMime = 'image/webp';

      validFiles.push({ file, ext, normalizedMime });
    }

    if (validFiles.length === 0) return;
    setCompressing(true);

    try {
      const processed = await Promise.all(
        validFiles.map(async ({ file, ext, normalizedMime }) => {
          const isImg = normalizedMime.startsWith('image/');
          const opt = isImg
            ? await optimizeDocumentImage(file, normalizedMime)
            : await readNonImageDocumentFile(file, normalizedMime);
          return {
            name: opt.name,
            size: opt.size,
            originalSize: opt.originalSize,
            mimeType: opt.mimeType,
            dataBase64: opt.dataBase64,
            previewUrl: opt.previewUrl,
            pageCount: ext === '.pdf' ? 1 : undefined,
            compressed: opt.compressed,
            fileHash: opt.fileHash,
          };
        })
      );

      setUploadedFiles((prev) => [...prev, ...processed]);
      resetActiveAnalysisJob({ clearStorage: true });
      invalidateMaterial({ invalidateOnServer: true });
      if (onMaterialInvalidated) onMaterialInvalidated();
    } catch (err: any) {
      setAnalysisError(err?.message || 'Không thể đọc tệp vừa chọn. Vui lòng thử lại.');
    } finally {
      setCompressing(false);
    }
  };

  // Detect grade, lesson & book series hints from uploaded file names (e.g., "lop 5 bai 6 kntt.pdf")
  const fileGradeHint = React.useMemo(() => {
    for (const f of uploadedFiles) {
      const nameLower = f.name.toLowerCase();
      const gMatch = nameLower.match(/lớp\s*([345])|lop\s*([345])/i);
      const lMatch = nameLower.match(/bài\s*(\d+\s*[a-b]?)|bai\s*(\d+\s*[a-b]?)/i);
      const bookSeries = detectBookSeriesFromText(f.name);
      if (gMatch || lMatch) {
        const targetGrade: GradeLevel = gMatch
          ? (`Lớp ${gMatch[1] || gMatch[2]}` as GradeLevel)
          : currentGrade;
        const lessonToken = lMatch ? (lMatch[1] || lMatch[2]).replace(/\s+/g, '').toUpperCase() : null;
        const matchedLesson = lessonToken
          ? CURRICULUM_LESSONS.find(
              (l) =>
                l.grade === targetGrade &&
                `${l.lessonNumber}${l.variant || ''}`.toUpperCase() === lessonToken
            )
          : null;
        return {
          fileName: f.name,
          targetGrade,
          lessonNum: lessonToken ? parseInt(lessonToken, 10) : null,
          lessonDisplay: lessonToken ? `Bài ${lessonToken}` : null,
          matchedLessonTitle: matchedLesson?.fullDisplayTitle || null,
          bookSeries: bookSeries || null,
        };
      }
    }
    return null;
  }, [uploadedFiles, currentGrade]);

  const removeFile = (idx: number) => {
    setUploadedFiles((prev) => prev.filter((_, i) => i !== idx));
    resetActiveAnalysisJob({ clearStorage: true });
    invalidateMaterial({ invalidateOnServer: true });
    if (onMaterialInvalidated) onMaterialInvalidated();
  };

  const handleCancelAnalyze = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    if (activeJobIdRef.current) {
      MaterialService.cancelMaterialAnalysisJob(activeJobIdRef.current).catch(() => {});
    }
    resetActiveAnalysisJob({ clearStorage: true, clearCloud: true });
    analyzingRef.current = false;
    setAnalyzing(false);
    setStageMessage('');
    setStageDetail('');
    setAnalysisError('Đã hủy phân tích tài liệu. Kết quả phân tích hợp lệ trước đó (nếu có) vẫn được giữ nguyên.');
  };

  // Run fast, cached, deduplicated & resumable 6-stage AI Document Analysis
  const handleAnalyze = async (opts?: { forceReanalyze?: boolean; resumeJobId?: string | null }) => {
    if (analyzingRef.current) return; // Prevent duplicate clicks / repeated requests
    const forceReanalyze = Boolean(opts?.forceReanalyze);
    const resumeJobId = opts?.resumeJobId || null;

    if (!resumeJobId) {
      if (sourceType === 'upload' && uploadedFiles.length === 0) {
        setAnalysisError('Vui lòng chọn hoặc kéo thả ít nhất 1 tệp ảnh SGK, PDF hoặc DOCX để AI đọc.');
        return;
      }
      if (sourceType === 'manual' && manualText.trim().length < 30) {
        setAnalysisError('Vui lòng dán nội dung bài học thực tế (tối thiểu 30 ký tự) để AI phân tích bám sát.');
        return;
      }
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    analyzingRef.current = true;
    analysisStartTimeRef.current = Date.now();

    setAnalyzing(true);
    setAnalysisError('');
    setFailedStage(null);
    setLastCompletedBanner(null);
    setSyncSuccessNotice('');
    setAnalysisStage('reading');
    setStageMessage(
      resumeJobId
        ? 'Đang tiếp tục phần tài liệu bị gián đoạn...'
        : 'Đang đọc tài liệu nguồn...'
    );
    setStageDetail('');
    if (!resumeJobId) {
      setChunkProgress(null);
    }

    try {
      const hasLocalSource =
        (sourceType === 'upload' && uploadedFiles.length > 0) ||
        (sourceType === 'manual' && manualText.trim().length >= 30);
      const contentHash = hasLocalSource
        ? await computeMaterialContentHash({
            sourceType,
            manualText: sourceType === 'manual' ? manualText : undefined,
            files: sourceType === 'upload' ? uploadedFiles : undefined,
            forcePdfOcr,
          })
        : activeJobMetaHashRef.current || '';

      // Guard: if teacher resumed while having a DIFFERENT local file loaded, avoid mixing two files!
      if (
        resumeJobId &&
        hasLocalSource &&
        activeJobMetaHashRef.current &&
        contentHash &&
        activeJobMetaHashRef.current !== contentHash
      ) {
        clearPendingMaterialJobMeta({ grade: currentGrade, lessonTitle: currentLesson, sourceType, forcePdfOcr });
        activeJobIdRef.current = null;
        activeJobMetaHashRef.current = '';
        setActiveJobId(null);
        setChunkProgress(null);
        setAnalysisError('Tệp tài liệu hiện tại khác với tác vụ đã lưu trước đó. Vui lòng nhấn Phân tích để đọc tệp mới.');
        return;
      }

      const applyResolvedMaterial = (
        mat: LessonMaterial,
        isCacheHit: boolean,
        preserveExistingConfirm: boolean
      ) => {
        const sameLesson = mat.grade === currentGrade && mat.lessonTitle === currentLesson;
        const durationMs = Date.now() - analysisStartTimeRef.current;
        const resolvedMat: LessonMaterial = {
          ...mat,
          grade: sameLesson ? mat.grade : currentGrade,
          lessonTitle: sameLesson ? mat.lessonTitle : currentLesson,
          analysis: {
            ...mat.analysis!,
            contentHash: mat.analysis?.contentHash || contentHash,
            cacheHit: isCacheHit,
            durationMs,
            isConfirmedByTeacher:
              preserveExistingConfirm && sameLesson
                ? Boolean(mat.analysis?.isConfirmedByTeacher)
                : false,
            confirmationRecord:
              preserveExistingConfirm && sameLesson
                ? mat.analysis?.confirmationRecord
                : undefined,
          },
        };
        setAnalysisStage('completed');
        setStageMessage('Hoàn thành phân tích tài liệu nguồn!');
        resetActiveAnalysisJob({ clearStorage: true });
        setLastCompletedBanner({
          elapsedSec: (durationMs / 1000).toFixed(1),
          label: isCacheHit
            ? 'Tái sử dụng kết quả đã lưu'
            : resolvedMat.analysis?.extractionMethod === 'direct_text'
              ? 'Trích xuất PDF trực tiếp'
              : resolvedMat.analysis?.extractionMethod === 'hybrid_pdf'
                ? 'PDF kết hợp OCR chọn lọc'
                : resolvedMat.analysis?.extractionMethod === 'word_text'
                  ? 'Trích xuất Word trực tiếp'
                  : resolvedMat.analysis?.extractionMethod === 'vision_ocr'
                    ? 'OCR hình ảnh / PDF quét'
                    : 'Văn bản dán trực tiếp',
        });
        cacheMaterialByHash(contentHash, resolvedMat);
        setActiveMaterialForLesson(resolvedMat);
        if (onMaterialConfirmed) onMaterialConfirmed(resolvedMat);
        if (!isCacheHit) {
          persistMaterialWithVerification(resolvedMat).then(() => loadSavedMaterials());
        }
      };

      // 1. Instant client-side & server content-hash cache lookup (skipped when retrying or forcing re-analysis)
      if (!forceReanalyze && !resumeJobId) {
        const localHit = getCachedByHash(contentHash);
        if (localHit && hasCompleteFourFrames(localHit)) {
          setAnalysisStage('verifying');
          setStageMessage('Tái sử dụng kết quả đã phân tích từ bộ nhớ đệm...');
          applyResolvedMaterial(localHit, true, true);
          return;
        }

        setAnalysisStage('detecting');
        setStageMessage('Đang kiểm tra bộ nhớ đệm tài liệu...');
        const serverCache = await MaterialService.checkMaterialCache({
          contentHash,
          grade: currentGrade,
          lessonTitle: currentLesson,
          signal: controller.signal,
        });
        if (serverCache.hit && serverCache.material && hasCompleteFourFrames(serverCache.material)) {
          setAnalysisStage('verifying');
          setStageMessage('Đã tái sử dụng kết quả phân tích đã lưu!');
          applyResolvedMaterial(serverCache.material, true, true);
          return;
        }
      }

      const payload = {
        grade: currentGrade,
        lessonTitle: currentLesson,
        schoolYear: getSchoolYear(),
        sourceType,
        manualText: sourceType === 'manual' ? manualText : undefined,
        contentHash,
        forcePdfOcr,
        forceReanalyze,
        files:
          sourceType === 'upload'
            ? uploadedFiles.map((f) => ({
                name: f.name,
                size: f.size,
                mimeType: f.mimeType,
                dataBase64: f.dataBase64,
              }))
            : undefined,
      };

      const shouldUseResumableJob =
        Boolean(resumeJobId) ||
        sourceType === 'upload' ||
        manualText.trim().length >= 5000;

      const handleStage = (evt: {
        stage: AnalysisStageKey;
        message: string;
        detail?: string;
        chunkProgress?: AnalysisChunkProgress;
      }) => {
        setAnalysisStage(evt.stage);
        if (evt.message) setStageMessage(evt.message);
        setStageDetail(evt.detail || '');
        if (evt.chunkProgress) setChunkProgress(evt.chunkProgress);
      };

      const handleJobUpdated = (job: MaterialAnalysisJobClient) => {
        activeJobIdRef.current = job.id;
        activeJobMetaHashRef.current = job.contentHash || contentHash;
        setActiveJobId(job.id);
        setActiveJobDetail(job);
        setChunkProgress({
          completed: job.chunksCompleted,
          total: job.chunksTotal,
          currentLabel: job.chunks.find((c) => c.status === 'running' || c.status === 'failed' || c.status === 'pending')?.label,
        });
        if (job.status === 'completed' || job.status === 'cancelled') {
          clearPendingMaterialJobMeta({ grade: currentGrade, lessonTitle: currentLesson, sourceType, forcePdfOcr });
          saveMaterialJobToCloud(job).catch(() => {});
        } else {
          savePendingMaterialJobMeta({
            jobId: job.id,
            grade: currentGrade,
            lessonTitle: currentLesson,
            sourceType,
            forcePdfOcr,
            contentHash: job.contentHash || contentHash,
            fileNames: uploadedFiles.map((f) => f.name),
            chunksCompleted: job.chunksCompleted,
            chunksTotal: job.chunksTotal,
            missingChunkLabels: job.missingChunkLabels,
            status: job.status,
            lastError: job.lastError,
            quotaKind: job.quotaKind,
            retrySource: job.retrySource,
            nextRetryAt: job.nextRetryAt,
            updatedAt: new Date().toISOString(),
          });
          saveMaterialJobToCloud(job).catch(() => {});
        }
      };

      // NOTE: Do NOT invalidate existing valid activeMaterial before the new analysis succeeds!
      const res = shouldUseResumableJob
        ? await MaterialService.analyzeMaterialResumable(payload, {
            signal: controller.signal,
            resumeJobId,
            onStage: handleStage,
            onJobUpdated: handleJobUpdated,
          })
        : await MaterialService.analyzeMaterialStream(payload, {
            signal: controller.signal,
            timeoutMs: 55000,
            onStage: handleStage,
          });

      if (!res || !res.material || !res.analysis || !hasCompleteFourFrames(res.material)) {
        throw new MaterialAnalysisError(
          'AI chưa trích xuất đầy đủ 4 khung nội dung hợp lệ từ tài liệu nguồn.',
          { failedStage: 'verifying', retryable: true }
        );
      }

      applyResolvedMaterial(res.material, Boolean(res.cacheHit), false);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return; // Message already set cleanly by handleCancelAnalyze
      }
      if (err instanceof MaterialAnalysisError) {
        if (err.failedStage) setFailedStage(err.failedStage);
        // Only clear saved job pointer if server explicitly says it no longer exists (404) or was cancelled
        if (err.code === 'JOB_NOT_FOUND' || err.code === 'JOB_CANCELLED') {
          clearPendingMaterialJobMeta({ grade: currentGrade, lessonTitle: currentLesson, sourceType, forcePdfOcr });
          activeJobIdRef.current = null;
          activeJobMetaHashRef.current = '';
          setActiveJobId(null);
          setChunkProgress(null);
        } else {
          if (err.jobId) {
            activeJobIdRef.current = err.jobId;
            setActiveJobId(err.jobId);
          }
          if (err.job) {
            activeJobMetaHashRef.current = err.job.contentHash || activeJobMetaHashRef.current;
            setActiveJobDetail(err.job);
            setChunkProgress({
              completed: err.job.chunksCompleted,
              total: err.job.chunksTotal,
              currentLabel: err.job.chunks.find((c) => c.status === 'failed' || c.status === 'pending')?.label,
            });
            savePendingMaterialJobMeta({
              jobId: err.job.id,
              grade: currentGrade,
              lessonTitle: currentLesson,
              sourceType,
              forcePdfOcr,
              contentHash: err.job.contentHash || activeJobMetaHashRef.current,
              fileNames: uploadedFiles.map((f) => f.name),
              chunksCompleted: err.job.chunksCompleted,
              chunksTotal: err.job.chunksTotal,
              missingChunkLabels: err.job.missingChunkLabels,
              status: err.job.status,
              lastError: err.job.lastError,
              quotaKind: err.job.quotaKind || err.quotaKind,
              retrySource: err.job.retrySource || err.retrySource,
              nextRetryAt: err.job.nextRetryAt || err.nextRetryAt,
              updatedAt: new Date().toISOString(),
            });
            saveMaterialJobToCloud(err.job).catch(() => {});
          }
        }
      } else {
        setFailedStage(analysisStage);
      }
      setAnalysisError(err?.message || 'Lỗi khi phân tích tài liệu bài học. Vui lòng thử lại.');
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      analyzingRef.current = false;
      setAnalyzing(false);
    }
  };

  // Manual chunk save (0 Gemini calls!)
  const handleSaveManualChunk = async () => {
    if (!activeJobDetail || editingChunkIdx === null || savingManualChunk) return;
    const splitLines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);
    const kItems = splitLines(manualKText);
    const yItems = splitLines(manualYText);
    const cItems = splitLines(manualCText);
    const vItems = splitLines(manualVText);
    const sItems = splitLines(manualSText);
    if (kItems.length === 0 && vItems.length === 0 && sItems.length === 0) {
      setManualEditorFeedback({
        type: 'err',
        text: 'Vui lòng nhập ít nhất 1 ý Kiến thức trọng tâm, Mô tả sơ đồ/hình ảnh hoặc Ý tóm tắt.',
      });
      return;
    }
    setSavingManualChunk(true);
    setManualEditorFeedback(null);
    try {
      const saved = await MaterialService.saveManualChunkContent(
        activeJobDetail.id,
        editingChunkIdx,
        {
          knowledgeItems: kItems,
          outcomeItems: yItems,
          themeItems: cItems,
          visualNotes: vItems,
          summaryPoints: sItems,
          teacherNote: manualNoteText.trim(),
        },
        { jobSnapshot: activeJobDetail }
      );
      setActiveJobDetail(saved.job);
      setChunkProgress({
        completed: saved.job.chunksCompleted,
        total: saved.job.chunksTotal,
        currentLabel: saved.job.chunks.find((c) => c.status !== 'completed')?.label,
      });
      savePendingMaterialJobMeta({
        jobId: saved.job.id,
        grade: currentGrade,
        lessonTitle: currentLesson,
        sourceType,
        forcePdfOcr,
        contentHash: saved.job.contentHash,
        chunksCompleted: saved.job.chunksCompleted,
        chunksTotal: saved.job.chunksTotal,
        missingChunkLabels: saved.job.missingChunkLabels,
        status: saved.job.status,
        lastError: saved.job.lastError,
        updatedAt: new Date().toISOString(),
      });
      saveMaterialJobToCloud(saved.job).catch(() => {});
      if (saved.done) {
        setAnalysisError('');
        setManualEditorFeedback({
          type: 'ok',
          text: 'Đã lưu phần bổ sung (0 lượt gọi AI). Tất cả phần đã hoàn tất — Thầy/Cô có thể bấm "Hoàn tất 4 khung (0 lượt gọi AI)" ngay!',
        });
      } else {
        const nextMissing = saved.job.chunks.find((c) => c.status !== 'completed');
        setManualEditorFeedback({
          type: 'ok',
          text: `Đã lưu phần ${editingChunkIdx + 1} (0 lượt gọi AI). Còn ${saved.job.chunksTotal - saved.job.chunksCompleted} phần chưa xong.`,
        });
        if (nextMissing) loadChunkIntoEditor(nextMissing);
      }
    } catch (err: any) {
      setManualEditorFeedback({
        type: 'err',
        text: err?.message || 'Không thể lưu nội dung thủ công cho phần này.',
      });
    } finally {
      setSavingManualChunk(false);
    }
  };

  // Finalize 4-frame material purely from saved AI + teacher_manual chunks (0 Gemini calls!)
  const handleFinalizeWithoutAi = async () => {
    if (!activeJobDetail || finalizingManual) return;
    setFinalizingManual(true);
    setManualEditorFeedback(null);
    try {
      const finalized = await MaterialService.finalizeMaterialAnalysisJob(activeJobDetail.id, {
        jobSnapshot: activeJobDetail,
      });
      if (!finalized.material || !hasCompleteFourFrames(finalized.material)) {
        throw new Error('Nội dung tổng hợp chưa đủ 4 khung hợp lệ. Vui lòng bổ sung thêm kiến thức, YCCĐ hoặc tóm tắt.');
      }
      clearPendingMaterialJobMeta({ grade: currentGrade, lessonTitle: currentLesson, sourceType, forcePdfOcr });
      saveMaterialJobToCloud(finalized.job).catch(() => {});
      activeJobIdRef.current = null;
      setActiveJobId(null);
      setActiveJobDetail(null);
      setManualEditorOpen(false);
      setEditingChunkIdx(null);
      setAnalysisError('');
      setRestoredJobNotice('');
      setActiveMaterialForLesson(finalized.material);
      if (onMaterialConfirmed) onMaterialConfirmed(finalized.material);
      const cloudOk = await persistMaterialWithVerification(finalized.material);
      loadSavedMaterials();
      setLastCompletedBanner({
        elapsedSec: '0.0',
        label: cloudOk
          ? finalized.analysis.originSummary?.hasManualEntries
            ? 'Hoàn tất kết hợp AI + Giáo viên bổ sung & đã lưu Cloud (0 lượt gọi AI)'
            : 'Tổng hợp từ kết quả đã lưu & đã lưu Cloud (0 lượt gọi AI)'
          : 'Đã tổng hợp 4 khung nội dung — đang chờ đồng bộ Cloud Firestore (0 lượt gọi AI)',
      });
    } catch (err: any) {
      setManualEditorFeedback({
        type: 'err',
        text: err?.message || 'Không thể tổng hợp 4 khung nội dung từ các phần đã lưu.',
      });
    } finally {
      setFinalizingManual(false);
    }
  };

  // Teacher confirms lesson content on server (strictly bound to grade, lessonTitle, lessonId, materialId, analysisVersion)
  const handleConfirmContent = async () => {
    if (!activeMaterial || !confirmationState.hasFourFrames) {
      setAnalysisError('Chưa có kết quả phân tích đủ 4 khung nội dung để xác nhận.');
      return;
    }
    if (!confirmationState.isLessonMatched) {
      setAnalysisError(
        confirmationState.blockReason ||
          'Tài liệu không khớp khối lớp hoặc bài học đang chọn, không thể xác nhận. Vui lòng đồng bộ bài học hoặc phân tích lại.'
      );
      return;
    }
    setConfirming(true);
    setAnalysisError('');
    try {
      let confirmedMat: LessonMaterial | null = null;
      const result = await MaterialService.confirmMaterial(activeMaterial.id, {
        grade: currentGrade,
        lessonTitle: currentLesson,
        lessonId: lessonMeta?.id,
        analysisVersion: activeMaterial.analysis?.analysisVersion,
      });

      if (result.ok && result.material?.analysis?.isConfirmedByTeacher) {
        confirmedMat = result.material;
      } else {
        // Cold-start Vercel fallback: if server lost ephemeral memory, confirm directly & persist to Cloud Firestore (0 AI calls)
        const nowIso = new Date().toISOString();
        const errLower = String(result.error || '').toLowerCase();
        const isNotFoundColdStart =
          errLower.includes('404') ||
          errLower.includes('không tìm thấy') ||
          errLower.includes('not found');
        if (isNotFoundColdStart && activeMaterial.analysis) {
          const fallbackMat: LessonMaterial = {
            ...activeMaterial,
            grade: currentGrade,
            lessonTitle: currentLesson,
            updatedAt: nowIso,
            analysis: {
              ...activeMaterial.analysis,
              isConfirmedByTeacher: true,
              isMatchLesson: true,
              confirmationRecord: {
                confirmed: true,
                confirmedAt: nowIso,
                grade: currentGrade,
                lessonTitle: currentLesson,
                lessonId: lessonMeta?.id,
                materialId: activeMaterial.id,
                analysisVersion: activeMaterial.analysis.analysisVersion || 'v1',
              },
            },
          };
          confirmedMat = fallbackMat;
          const toStrings = (arr?: any[]) =>
            Array.isArray(arr)
              ? arr
                  .map((item) =>
                    typeof item === 'string'
                      ? item
                      : String(item?.content || item?.outcome || item?.theme || '').trim()
                  )
                  .filter(Boolean)
              : [];
          // Re-hydrate into server best-effort (0 AI calls) without blocking Firestore persistence
          LibraryService.createManualMaterial({
            grade: currentGrade,
            lessonTitle: currentLesson,
            schoolYear: fallbackMat.schoolYear,
            bookSeries: fallbackMat.bookSeries ? String(fallbackMat.bookSeries) : undefined,
            documentVersion: fallbackMat.documentVersion,
            tags: fallbackMat.tags,
            coreKnowledge: toStrings(fallbackMat.analysis?.coreKnowledge),
            learningOutcomes: toStrings(fallbackMat.analysis?.learningOutcomes),
            questionThemes: toStrings(fallbackMat.analysis?.questionThemes),
            rawSummary: fallbackMat.analysis?.rawSummary || '',
            confirmNow: true,
          }).catch(() => {});
        } else {
          setAnalysisError(
            result.error || 'Không thể xác nhận tài liệu trên máy chủ. Vui lòng kiểm tra lại kết nối và thử lại.'
          );
          return;
        }
      }

      if (!confirmedMat) return;
      const cloudOk = await persistMaterialWithVerification(confirmedMat);
      setActiveMaterialForLesson(confirmedMat);
      if (onMaterialConfirmed) onMaterialConfirmed(confirmedMat);
      if (!cloudOk) {
        setAnalysisError(
          'Đã xác nhận phiên làm việc hiện tại nhưng chưa ghi được lên Cloud Firestore. Vui lòng bấm "Thử đồng bộ lại" ở thông báo bên dưới (0 lượt gọi AI).'
        );
      }
      loadSavedMaterials();
    } catch (err: any) {
      setAnalysisError('Lỗi kết nối khi gửi xác nhận tài liệu tới máy chủ: ' + (err?.message || 'Vui lòng thử lại.'));
    } finally {
      setConfirming(false);
    }
  };

  const handleDeleteSavedMaterial = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (window.confirm('Thầy/Cô có chắc chắn muốn xóa tài liệu này khỏi thư viện?')) {
      await MaterialService.deleteMaterial(id);
      deleteMaterialFromCloud(id).catch(() => {});
      if (activeMaterial?.id === id) {
        invalidateMaterial({ invalidateOnServer: false });
        if (onMaterialInvalidated) onMaterialInvalidated();
      }
      loadSavedMaterials();
    }
  };

  // Atomic helper to apply grade + lesson selection across the whole app
  const applyAppGradeAndLesson = React.useCallback(
    (targetGrade: GradeLevel, targetLesson: string) => {
      if (onGradeAndLessonChange) {
        onGradeAndLessonChange(targetGrade, targetLesson);
      } else {
        if (targetGrade !== currentGrade && onGradeChange) {
          onGradeChange(targetGrade);
        }
        onLessonChange(targetLesson);
      }
    },
    [onGradeAndLessonChange, onGradeChange, onLessonChange, currentGrade]
  );

  // Resolve detected curriculum lesson from AI metadata
  const detectedCurriculumTarget = React.useMemo(() => {
    if (!activeMaterial?.analysis) return null;
    const match = resolveCurriculumMatch({
      detectedGrade: activeMaterial.analysis.detectedGrade,
      detectedLessonNumber: activeMaterial.analysis.detectedLessonNumber,
      detectedLessonTitle: activeMaterial.analysis.detectedLessonTitle,
      fallbackGrade: currentGrade,
      lessons: CURRICULUM_LESSONS,
    });
    const detBook =
      normalizeBookSeries(activeMaterial.analysis.detectedBookSeries) ||
      activeMaterial.analysis.detectedBookSeries ||
      '';
    const detNumber =
      normalizeLessonNumberDisplay(activeMaterial.analysis.detectedLessonNumber) ||
      normalizeLessonNumberDisplay(activeMaterial.analysis.detectedLessonTitle) ||
      (match.matchedLesson ? match.matchedLesson.lessonNumberDisplay : '');

    return {
      targetGrade: match.targetGrade,
      targetLessonTitle:
        match.matchedLesson?.fullDisplayTitle ||
        (activeMaterial.analysis.detectedLessonTitle || '').trim() ||
        currentLesson,
      matchedCurriculumLesson: match.matchedLesson,
      matchQuality: match.matchQuality,
      detectedBookSeries: detBook,
      detectedLessonNumber: detNumber,
    };
  }, [activeMaterial, currentGrade, currentLesson]);

  // Pre-fill manual sync adjustment controls whenever a new material analysis arrives
  React.useEffect(() => {
    if (!activeMaterial?.analysis || !detectedCurriculumTarget) return;
    setSyncGrade(detectedCurriculumTarget.targetGrade);
    setSyncBookSeries(detectedCurriculumTarget.detectedBookSeries || 'Kết nối tri thức');
    setSyncLessonNumber(detectedCurriculumTarget.detectedLessonNumber || '');
    setSyncLessonTitle(detectedCurriculumTarget.targetLessonTitle);
    const uncertain =
      activeMaterial.analysis.detectionConfidence === 'low' ||
      activeMaterial.analysis.detectionConfidence === 'medium' ||
      detectedCurriculumTarget.matchQuality === 'none';
    setShowManualAdjust(uncertain);
  }, [activeMaterial?.id, activeMaterial?.analysis?.analysisVersion, activeMaterial?.analysis?.detectionConfidence]);

  const showSyncBanner = React.useMemo(
    () => shouldShowSyncBanner(activeMaterial, confirmationState.isLessonMatched),
    [activeMaterial, confirmationState.isLessonMatched]
  );

  // Sync active material + global grade/lesson atomically WITHOUT discarding the 4 analyzed frames
  const handleSyncToSourceMaterial = async () => {
    if (!activeMaterial || !confirmationState.hasFourFrames) {
      setAnalysisError('Chưa có kết quả phân tích đủ 4 khung để đồng bộ.');
      return;
    }
    const cleanTargetTitle = syncLessonTitle.trim();
    if (!cleanTargetTitle) {
      setAnalysisError('Vui lòng chọn hoặc nhập tên bài học cần đồng bộ.');
      return;
    }
    const resolvedGrade: GradeLevel = normalizeGradeLevel(syncGrade) || currentGrade;
    const derivedLessonNumber =
      normalizeLessonNumberDisplay(syncLessonNumber) ||
      normalizeLessonNumberDisplay(cleanTargetTitle) ||
      '';

    setSyncing(true);
    setAnalysisError('');
    setSyncSuccessNotice('');

    try {
      const res = await MaterialService.syncMaterialLesson(activeMaterial.id, {
        targetGrade: resolvedGrade,
        targetLessonTitle: cleanTargetTitle,
        targetBookSeries: syncBookSeries || undefined,
        targetLessonNumber: derivedLessonNumber || undefined,
      });

      if (!res.ok || !res.material) {
        setAnalysisError(
          res.error || 'Không thể đồng bộ tài liệu sang bài học đã chọn. Vui lòng thử lại.'
        );
        return;
      }

      const syncedMaterial = res.material;
      const audit = res.consistencyAudit || auditFourFrameConsistency(syncedMaterial.analysis);

      // Verify durable save to Cloud Firestore
      await persistMaterialWithVerification(syncedMaterial);

      // Preserve the analyzed 4 frames + uploaded inputs while atomically switching global grade & lesson
      applySyncedMaterial(syncedMaterial);
      applyAppGradeAndLesson(resolvedGrade, cleanTargetTitle);
      if (onMaterialConfirmed) onMaterialConfirmed(syncedMaterial);
      setShowManualAdjust(false);

      setSyncSuccessNotice(
        audit.isConsistent
          ? `Đã đồng bộ thành công sang ${resolvedGrade} – ${cleanTargetTitle}. Toàn bộ 4 khung phân tích đã được giữ nguyên & kiểm tra nhất quán đạt chuẩn. Thầy/Cô hãy rà soát và bấm "XÁC NHẬN NỘI DUNG ĐÚNG BÀI HỌC" bên dưới.`
          : `Đã đồng bộ sang ${resolvedGrade} – ${cleanTargetTitle} (giữ nguyên 4 khung). Lưu ý kiểm tra nhất quán: ${audit.warnings.join('; ')}`
      );

      loadSavedMaterials();
    } catch (err: any) {
      setAnalysisError(
        'Lỗi kết nối khi đồng bộ tài liệu nguồn: ' + (err?.message || 'Vui lòng thử lại.')
      );
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* SOURCE MATERIAL CONTAINER */}
      <div className="p-5 sm:p-6 rounded-3xl bg-linear-to-br from-indigo-50/70 via-teal-50/50 to-white border-2 border-indigo-200/90 shadow-sm space-y-4">
        {/* Header Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-indigo-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-black text-sm sm:text-base text-slate-900 uppercase tracking-tight">
                  NGUỒN NỘI DUNG BÀI HỌC (AI ĐỌC HIỂU & BÁM SÁT SGK)
                </h3>
                {!confirmationState.hasFourFrames ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
                    <Info className="w-3 h-3 text-slate-500" />
                    CHƯA PHÂN TÍCH TÀI LIỆU
                  </span>
                ) : !confirmationState.isLessonMatched ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300">
                    <AlertTriangle className="w-3 h-3 text-rose-600" />
                    KHÔNG KHỚP BÀI HỌC
                  </span>
                ) : confirmationState.isConfirmed ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                    Giáo viên đã xác nhận nội dung
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                    <AlertTriangle className="w-3 h-3 text-amber-600" />
                    CHỜ XÁC NHẬN NỘI DUNG
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                AI chỉ được tạo câu hỏi từ tài liệu đã đọc và xác nhận rõ • Không suy diễn kiến thức ngoài bài
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                loadSavedMaterials();
                setIsLibraryOpen(true);
              }}
              className="px-3 py-1.5 rounded-xl bg-white border border-indigo-200 text-indigo-800 hover:bg-indigo-50 font-bold text-xs flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-indigo-600" />
              <span>Thư viện tài liệu ({savedMaterials.length})</span>
            </button>

            {qualityReport && (
              <button
                type="button"
                onClick={() => setIsQualityAuditOpen(true)}
                className={`px-3 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer text-white ${
                  qualityReport.passedAllChecks
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5 text-amber-200" />
                <span>Kiểm định AI ({qualityReport.score}đ)</span>
              </button>
            )}
          </div>
        </div>

        {/* 2 Source Tabs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1.5 bg-slate-100 rounded-2xl border border-slate-200 text-xs font-bold">
          <button
            type="button"
            data-testid="source-tab-upload"
            onClick={() => {
              if (sourceType !== 'upload') {
                setSourceType('upload');
                invalidateMaterial({ invalidateOnServer: true });
                if (onMaterialInvalidated) onMaterialInvalidated();
              }
            }}
            className={`py-2.5 px-3 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              sourceType === 'upload'
                ? 'bg-white text-indigo-900 shadow-xs border border-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Upload className="w-3.5 h-3.5 text-teal-600" />
            <span>1. Tải tài liệu SGK (Ảnh/PDF/Word)</span>
          </button>

          <button
            type="button"
            data-testid="source-tab-manual"
            onClick={() => {
              if (sourceType !== 'manual') {
                setSourceType('manual');
                invalidateMaterial({ invalidateOnServer: true });
                if (onMaterialInvalidated) onMaterialInvalidated();
              }
            }}
            className={`py-2.5 px-3 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              sourceType === 'manual'
                ? 'bg-white text-indigo-900 shadow-xs border border-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Edit3 className="w-3.5 h-3.5 text-amber-600" />
            <span>2. Dán nội dung bài học</span>
          </button>
        </div>

        {/* TAB 1: UPLOAD FROM COMPUTER */}
        {sourceType === 'upload' && (
          <div className="p-4 rounded-2xl bg-white border border-teal-100 space-y-3">
            <input
              type="file"
              ref={fileInputRef}
              multiple
              accept=".jpg,.jpeg,.png,.webp,.pdf,.docx"
              onChange={handleFileSelect}
              className="hidden"
            />

            {/* Grade/Lesson Mismatch Notice in Upload Tab */}
            {fileGradeHint &&
              (fileGradeHint.targetGrade !== currentGrade ||
                (fileGradeHint.matchedLessonTitle &&
                  fileGradeHint.matchedLessonTitle !== currentLesson)) && (
                <div className="p-3.5 rounded-xl bg-amber-50 border-2 border-amber-300 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
                  <div className="flex items-center gap-2.5">
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                    <div>
                      <p className="font-black text-slate-900">
                        Tệp tải lên "{fileGradeHint.fileName}" gợi ý: {fileGradeHint.targetGrade}
                        {fileGradeHint.bookSeries ? ` • ${fileGradeHint.bookSeries}` : ''}
                        {fileGradeHint.lessonDisplay ? ` • ${fileGradeHint.lessonDisplay}` : ''}
                      </p>
                      <p className="text-[11px] text-amber-800">
                        Đang chọn: <strong>{currentGrade} – {currentLesson}</strong>. Thầy/Cô có thể đồng bộ ngay mà không mất tệp đã tải lên.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="upload-hint-sync-btn"
                    onClick={() => {
                      preserveInputsForNextSync();
                      const nextLesson =
                        fileGradeHint.matchedLessonTitle ||
                        CURRICULUM_LESSONS.find((l) => l.grade === fileGradeHint.targetGrade)
                          ?.fullDisplayTitle ||
                        currentLesson;
                      applyAppGradeAndLesson(fileGradeHint.targetGrade, nextLesson);
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shrink-0 cursor-pointer shadow-xs transition-all flex items-center gap-1.5"
                  >
                    <span>Đồng bộ theo tài liệu nguồn</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

            {/* Dropzone */}
            <div
              onDrop={handleDrop}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={() => fileInputRef.current?.click()}
              className="p-6 rounded-2xl border-2 border-dashed border-teal-300 hover:border-teal-500 bg-teal-50/30 hover:bg-teal-50/60 transition-all text-center cursor-pointer space-y-2"
            >
              <div className="w-12 h-12 rounded-2xl bg-teal-100 text-teal-700 flex items-center justify-center mx-auto shadow-2xs">
                <Upload className="w-6 h-6" />
              </div>
              <div>
                <p className="font-black text-xs text-slate-800 uppercase tracking-tight">
                  NHẤP ĐỂ TẢI TÀI LIỆU HOẶC KÉO THẢ TỆP VÀO ĐÂY
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Hỗ trợ ảnh SGK (JPG, PNG, WEBP), file PDF bài học, hoặc Word (.DOCX) kế hoạch bài dạy
                </p>
                <p className="text-[10px] text-teal-700 font-bold mt-1">
                  Có thể chọn nhiều ảnh hoặc nhiều tệp cho cùng một bài học (Tối đa 25MB/tệp)
                </p>
              </div>
            </div>

            {/* Uploaded Files Grid */}
            {uploadedFiles.length > 0 && (
              <div className="space-y-2 pt-1">
                <span className="text-[11px] font-bold text-slate-700 block">
                  Đã tải lên {uploadedFiles.length} tệp tài liệu:
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                  {uploadedFiles.map((file, fIdx) => (
                    <div
                      key={fIdx}
                      className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {file.previewUrl ? (
                          <img
                            src={file.previewUrl}
                            alt="preview"
                            className="w-8 h-8 object-cover rounded-lg border border-slate-300 shrink-0"
                          />
                        ) : file.name.endsWith('.pdf') ? (
                          <div className="w-8 h-8 rounded-lg bg-rose-100 text-rose-700 font-black text-[9px] flex items-center justify-center shrink-0">
                            PDF
                          </div>
                        ) : (
                          <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 font-black text-[9px] flex items-center justify-center shrink-0">
                            DOCX
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate text-[11px]">{file.name}</p>
                          <p className="text-[10px] text-slate-500">
                            {file.compressed && file.originalSize
                              ? `${formatFileSizeShort(file.originalSize)} → ${formatFileSizeShort(file.size)} • Đã tối ưu`
                              : `${formatFileSizeShort(file.size)} • Sẵn sàng`}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {file.previewUrl && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewFile({ name: file.name, url: file.previewUrl });
                            }}
                            className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
                            title="Xem trước ảnh"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeFile(fIdx);
                          }}
                          className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="Xóa tệp"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {compressing && (
              <div className="flex items-center gap-2 text-[11px] font-bold text-teal-700 bg-teal-50 border border-teal-200 px-3 py-2 rounded-xl">
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>Đang tối ưu độ phân giải hình ảnh để gửi AI nhanh hơn (giữ nét chữ &amp; sơ đồ)...</span>
              </div>
            )}

            {uploadedFiles.some((f) => f.name.toLowerCase().endsWith('.pdf') || f.mimeType === 'application/pdf') && (
              <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700 bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={forcePdfOcr}
                  onChange={(e) => setForcePdfOcr(e.target.checked)}
                  className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                <span>
                  Đọc cả hình ảnh/sơ đồ trong trang PDF (OCR).{' '}
                  <span className="text-slate-500 font-normal">
                    Mặc định ưu tiên trích xuất văn bản trực tiếp (nhanh hơn); trang ảnh quét luôn tự động OCR.
                  </span>
                </span>
              </label>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <span className="text-[11px] text-slate-500">
                Tự nén ảnh sắc nét, trích xuất chữ PDF/Word trực tiếp và chỉ OCR trang cần thiết.
              </span>
              <button
                type="button"
                onClick={() => handleAnalyze()}
                disabled={analyzing || compressing || uploadedFiles.length === 0}
                className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-black text-xs flex items-center justify-center gap-2 shadow-xs transition-all cursor-pointer disabled:opacity-50 shrink-0"
              >
                {analyzing ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-white" />
                    <span>Đang xử lý ({elapsedSeconds.toFixed(1)}s)...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    <span>BẮT ĐẦU ĐỌC & PHÂN TÍCH TÀI LIỆU</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* TAB 2: MANUAL INPUT */}
        {sourceType === 'manual' && (
          <div className="p-4 rounded-2xl bg-white border border-amber-100 space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Dán nội dung bài học, yêu cầu cần đạt hoặc kế hoạch bài dạy:
              </label>
              <textarea
                rows={5}
                value={manualText}
                onChange={(e) => {
                  setManualText(e.target.value);
                  resetActiveAnalysisJob();
                  invalidateMaterial({ invalidateOnServer: true });
                  if (onMaterialInvalidated) onMaterialInvalidated();
                }}
                placeholder="Dán nội dung bài học, các hoạt động khám phá, bảng kiến thức hoặc các câu hỏi mẫu vào đây..."
                className="w-full p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 font-medium focus:outline-hidden focus:border-amber-500 focus:bg-white leading-relaxed"
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-slate-500">
                Đã nhập {manualText.trim().split(/\s+/).filter(Boolean).length} từ ({manualText.trim().length} ký tự • tối thiểu 30 ký tự)
              </span>
              <button
                type="button"
                onClick={() => handleAnalyze()}
                disabled={analyzing || manualText.trim().length < 30}
                className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs flex items-center gap-2 shadow-xs transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {analyzing ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-white" />
                    <span>Đang phân tích ({elapsedSeconds.toFixed(1)}s)...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5 text-white" />
                    <span>AI PHÂN TÍCH NỘI DUNG</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* 6-Stage Progress Tracker with Chunk Counter & Cancel Control */}
        {analyzing && (
          <div
            data-testid="analysis-progress-panel"
            className="p-4 rounded-2xl bg-indigo-50/90 border-2 border-indigo-200 space-y-3 shadow-2xs"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <RefreshCw className="w-4 h-4 text-indigo-600 animate-spin shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-black text-indigo-950 truncate">
                    {stageMessage || ANALYSIS_STAGE_LABELS[analysisStage]}
                  </p>
                  {stageDetail && (
                    <p className="text-[11px] text-indigo-700 truncate">{stageDetail}</p>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {chunkProgress && chunkProgress.total > 1 && (
                  <span className="px-2 py-0.5 rounded-lg bg-indigo-100 border border-indigo-300 text-[11px] font-bold text-indigo-900">
                    Phần {chunkProgress.completed}/{chunkProgress.total}
                  </span>
                )}
                <span className="px-2 py-0.5 rounded-lg bg-white border border-indigo-200 text-[11px] font-mono font-bold text-indigo-800">
                  {elapsedSeconds.toFixed(1)}s
                </span>
                <button
                  type="button"
                  data-testid="cancel-analyze-btn"
                  onClick={handleCancelAnalyze}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-bold text-[11px] flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Hủy</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(
                [
                  { key: 'reading', label: '1. Đọc tài liệu' },
                  { key: 'extracting', label: '2. Trích xuất văn bản & ảnh' },
                  { key: 'detecting', label: '3. Nhận diện bài học' },
                  { key: 'analyzing', label: '4. Phân tích 4 khung' },
                  { key: 'verifying', label: '5. Kiểm tra nhất quán' },
                  { key: 'completed', label: '6. Hoàn thành' },
                ] as Array<{ key: AnalysisStageKey; label: string }>
              ).map((step, idx, arr) => {
                const order = arr.findIndex((s) => s.key === analysisStage);
                const isDone = idx < order || analysisStage === 'completed';
                const isCurrent = idx === order && analysisStage !== 'completed';
                return (
                  <div
                    key={step.key}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 border ${
                      isDone
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : isCurrent
                          ? 'bg-white border-indigo-400 text-indigo-900 shadow-2xs'
                          : 'bg-white/50 border-slate-200 text-slate-400'
                    }`}
                  >
                    {isDone ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : isCurrent ? (
                      <Clock className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                    ) : (
                      <span className="w-2 h-2 rounded-full bg-slate-300 shrink-0" />
                    )}
                    <span className="truncate">{step.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Brief Completed Summary */}
        {!analyzing && !analysisError && lastCompletedBanner && (
          <div className="px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 font-bold flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              Hoàn thành phân tích ({lastCompletedBanner.label})
            </span>
            <span className="font-mono text-emerald-800">{lastCompletedBanner.elapsedSec}s</span>
          </div>
        )}

        {/* Restored pending job notice (when resuming after reload without error yet) */}
        {!analyzing && !analysisError && restoredJobNotice && activeJobId && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start gap-2 min-w-0">
              <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{restoredJobNotice}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleAnalyze({ resumeJobId: activeJobId })}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>
                  {chunkProgress && chunkProgress.total > chunkProgress.completed
                    ? `Tiếp tục (${chunkProgress.total - chunkProgress.completed} phần còn lại)`
                    : 'Tiếp tục tác vụ'}
                </span>
              </button>
              <button
                type="button"
                onClick={handleCancelAnalyze}
                className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-amber-100 text-amber-800 border border-amber-300 font-bold text-[11px] cursor-pointer"
              >
                Hủy
              </button>
            </div>
          </div>
        )}

        {/* Structured Quota & Recovery Status Panel */}
        {(analysisError || (activeJobDetail && activeJobDetail.status !== 'completed' && activeJobDetail.status !== 'cancelled')) && (
          <div className="p-4 rounded-xl bg-rose-50/90 border border-rose-200 text-xs text-slate-800 space-y-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-1.5 flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-black uppercase tracking-wide text-rose-800">
                    {activeJobDetail?.quotaKind && activeJobDetail.quotaKind !== 'none'
                      ? formatQuotaKindLabel(activeJobDetail.quotaKind)
                      : failedStage
                        ? `Tạm dừng tại bước: ${ANALYSIS_STAGE_LABELS[failedStage]}`
                        : 'Thông báo phân tích tài liệu'}
                  </span>
                  {quotaStatus && (
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                        quotaStatus.anyAvailable
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}
                    >
                      Gemini API: {quotaStatus.anyAvailable ? 'Sẵn sàng' : 'Đang giới hạn / Tạm nghỉ'}
                    </span>
                  )}
                </div>

                {/* Progress & Missing Chunk Summary */}
                {(activeJobDetail || (chunkProgress && chunkProgress.total > 0)) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] bg-white/80 border border-rose-100 rounded-lg p-2.5">
                    <div>
                      <span className="font-bold text-slate-700">Đã hoàn thành: </span>
                      <span className="font-black text-emerald-700">
                        {activeJobDetail ? `${activeJobDetail.chunksCompleted}/${activeJobDetail.chunksTotal}` : `${chunkProgress?.completed ?? 0}/${chunkProgress?.total ?? 0}`} phần
                      </span>
                    </div>
                    <div>
                      <span className="font-bold text-slate-700">Phần còn thiếu: </span>
                      <span className="font-bold text-rose-700">
                        {activeJobDetail?.missingChunkLabels && activeJobDetail.missingChunkLabels.length > 0
                          ? activeJobDetail.missingChunkLabels.join('; ')
                          : chunkProgress?.currentLabel || 'Không còn phần thiếu'}
                      </span>
                    </div>
                    <div className="sm:col-span-2 text-[11px]">
                      <span className="font-bold text-slate-700">Thời điểm có thể thử lại: </span>
                      {cooldownRemainingSec > 0 && activeJobDetail?.retrySource && activeJobDetail.retrySource !== 'unknown' ? (
                        <span className="font-bold text-amber-800">
                          Còn khoảng {cooldownRemainingSec} giây (
                          {activeJobDetail.retrySource === 'retry_after_header'
                            ? 'theo header Retry-After'
                            : activeJobDetail.retrySource === 'retry_info'
                              ? 'theo RetryInfo API'
                              : 'theo ước tính chờ backoff'}
                          )
                        </span>
                      ) : activeJobDetail?.quotaKind === 'unknown_quota' ? (
                        <span className="font-semibold text-slate-600">
                          Chưa xác định được từ phản hồi API (hệ thống không suy đoán).
                        </span>
                      ) : activeJobDetail?.quotaKind === 'daily_quota' ? (
                        <span className="font-semibold text-slate-600">
                          Chờ hạn mức ngày trên tài khoản Google AI Studio được làm mới (hoặc bổ sung thủ công ngay).
                        </span>
                      ) : (
                        <span className="font-semibold text-emerald-700">Có thể thử tiếp tục hoặc bổ sung thủ công.</span>
                      )}
                    </div>
                  </div>
                )}

                {restoredJobNotice && (
                  <p className="text-[11px] font-semibold text-amber-800">{restoredJobNotice}</p>
                )}
                {analysisError && (
                  <p className="text-rose-800 font-semibold leading-relaxed">{analysisError}</p>
                )}
                {quotaCheckNotice && (
                  <p className="text-[11px] font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1.5">
                    {quotaCheckNotice}
                  </p>
                )}
                {confirmationState.hasFourFrames && (
                  <p className="text-[10px] font-medium text-rose-700">
                    Kết quả phân tích 4 khung hợp lệ trước đó vẫn được giữ nguyên.
                  </p>
                )}
              </div>
            </div>

            {/* Action Buttons: Check Quota (0 AI calls), Continue Missing Parts, Manual Continuation */}
            {!analyzing && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  data-testid="check-quota-btn"
                  disabled={checkingQuota}
                  onClick={handleCheckQuotaStatus}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 font-bold text-[11px] flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                  <span>{checkingQuota ? 'Đang kiểm tra...' : 'Kiểm tra hạn mức API'}</span>
                </button>

                {(Boolean(activeJobId) ||
                  (sourceType === 'upload' && uploadedFiles.length > 0) ||
                  (sourceType === 'manual' && manualText.trim().length >= 30)) && (
                  <button
                    type="button"
                    data-testid="retry-analyze-btn"
                    disabled={cooldownRemainingSec > 0}
                    onClick={() =>
                      handleAnalyze(
                        activeJobId
                          ? { resumeJobId: activeJobId }
                          : undefined
                      )
                    }
                    className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:bg-slate-400 text-white font-bold text-[11px] flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>
                      {cooldownRemainingSec > 0
                        ? `Đang chờ (${cooldownRemainingSec}s)`
                        : activeJobId && chunkProgress && chunkProgress.total > chunkProgress.completed
                          ? `Tiếp tục phần còn thiếu (${chunkProgress.completed}/${chunkProgress.total})`
                          : activeJobId
                            ? 'Tiếp tục tác vụ đã lưu'
                            : 'Thử lại'}
                    </span>
                  </button>
                )}

                {activeJobDetail && (
                  <button
                    type="button"
                    data-testid="open-manual-chunk-editor-btn"
                    onClick={() =>
                      manualEditorOpen ? setManualEditorOpen(false) : openManualEditorForJob(activeJobDetail)
                    }
                    className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>{manualEditorOpen ? 'Đóng bổ sung thủ công' : 'Bổ sung nội dung thủ công'}</span>
                  </button>
                )}
              </div>
            )}

            {/* Inline Manual Chunk Viewer & Editor (0 Gemini calls!) */}
            {manualEditorOpen && activeJobDetail && (
              <div className="mt-2 p-3.5 rounded-xl bg-white border-2 border-indigo-200 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
                  <div>
                    <p className="text-xs font-black text-indigo-950">
                      Xem lại phần đã xong & bổ sung phần còn thiếu (không gọi AI)
                    </p>
                    <p className="text-[11px] text-slate-600">
                      Giữ nguyên các phần AI đã phân tích. Nội dung Thầy/Cô thêm hoặc sửa sẽ được gắn nhãn <strong>Giáo viên bổ sung</strong>.
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="finalize-manual-job-btn"
                    disabled={
                      finalizingManual ||
                      activeJobDetail.chunks.some((c) => c.status !== 'completed')
                    }
                    onClick={handleFinalizeWithoutAi}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white font-bold text-[11px] shrink-0 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {finalizingManual
                      ? 'Đang tổng hợp...'
                      : 'Hoàn tất 4 khung (0 lượt gọi AI)'}
                  </button>
                </div>

                {/* Chunk Selector Tabs */}
                <div className="flex flex-wrap gap-1.5">
                  {activeJobDetail.chunks.map((ch) => {
                    const isActive = editingChunkIdx === ch.index;
                    const isDone = ch.status === 'completed';
                    const isManual = ch.origin === 'teacher_manual' || ch.result?.origin === 'teacher_manual';
                    return (
                      <button
                        key={ch.index}
                        type="button"
                        onClick={() => loadChunkIntoEditor(ch)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                          isActive
                            ? 'bg-indigo-600 text-white border-indigo-700'
                            : isDone
                              ? isManual
                                ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                                : 'bg-emerald-50 text-emerald-900 border-emerald-300 hover:bg-emerald-100'
                              : 'bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100'
                        }`}
                      >
                        <span>{ch.label}</span>
                        <span className="text-[9px] uppercase px-1 rounded bg-white/80 text-slate-700">
                          {isDone ? (isManual ? 'GV' : 'AI') : 'Thiếu'}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Selected Chunk Editor Form */}
                {editingChunkIdx !== null && (() => {
                  const currentChunk = activeJobDetail.chunks.find((c) => c.index === editingChunkIdx);
                  if (!currentChunk) return null;
                  const isManual = currentChunk.origin === 'teacher_manual' || currentChunk.result?.origin === 'teacher_manual';
                  return (
                    <div className="space-y-2.5 pt-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="font-black text-slate-900">{currentChunk.label}</span>
                        {currentChunk.status === 'completed' ? (
                          <span
                            className={`px-2 py-0.5 rounded font-bold text-[10px] border ${
                              isManual
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            Nguồn: {isManual ? 'Giáo viên bổ sung' : 'AI phân tích'}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded font-bold text-[10px] bg-rose-50 text-rose-700 border border-rose-200">
                            Chưa hoàn tất — cần bổ sung hoặc thử lại AI
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Kiến thức trọng tâm (mỗi dòng 1 ý) *
                          </label>
                          <textarea
                            rows={3}
                            value={manualKText}
                            onChange={(e) => setManualKText(e.target.value)}
                            placeholder="Nhập chính xác kiến thức trên trang/sơ đồ..."
                            className="w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Mô tả sơ đồ / lưu đồ / hình ảnh (mỗi dòng 1 ý)
                          </label>
                          <textarea
                            rows={3}
                            value={manualVText}
                            onChange={(e) => setManualVText(e.target.value)}
                            placeholder="Ví dụ: Khối rẽ nhánh dạng thiếu/đủ, mũi tên Đúng/Sai..."
                            className="w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Yêu cầu cần đạt (mỗi dòng 1 ý)
                          </label>
                          <textarea
                            rows={2}
                            value={manualYText}
                            onChange={(e) => setManualYText(e.target.value)}
                            placeholder="Ví dụ: Nhận biết được điều kiện trong cấu trúc rẽ nhánh..."
                            className="w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Nội dung có thể hỏi (mỗi dòng 1 ý)
                          </label>
                          <textarea
                            rows={2}
                            value={manualCText}
                            onChange={(e) => setManualCText(e.target.value)}
                            placeholder="Ví dụ: Phân biệt khi điều kiện đúng và khi điều kiện sai..."
                            className="w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Ý tóm tắt (mỗi dòng 1 ý)
                          </label>
                          <textarea
                            rows={2}
                            value={manualSText}
                            onChange={(e) => setManualSText(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Ghi chú của giáo viên (không bắt buộc)
                          </label>
                          <textarea
                            rows={2}
                            value={manualNoteText}
                            onChange={(e) => setManualNoteText(e.target.value)}
                            placeholder="Ví dụ: Nhập lại từ trang 5 SGK do hình sơ đồ bị giới hạn API"
                            className="w-full rounded-lg border border-slate-300 p-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                          />
                        </div>
                      </div>

                      {manualEditorFeedback && (
                        <div
                          className={`text-[11px] font-semibold px-3 py-2 rounded-lg border ${
                            manualEditorFeedback.type === 'ok'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-rose-50 text-rose-800 border-rose-200'
                          }`}
                        >
                          {manualEditorFeedback.text}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          data-testid="save-manual-chunk-btn"
                          disabled={savingManualChunk}
                          onClick={handleSaveManualChunk}
                          className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-400 text-white font-bold text-[11px] cursor-pointer"
                        >
                          {savingManualChunk ? 'Đang lưu...' : `Lưu phần này (0 lượt gọi AI)`}
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        )}

        {/* Guidance Banner when NO complete 4-frame analysis exists yet */}
        {!confirmationState.hasFourFrames && (
          <div
            data-testid="lesson-source-empty-guidance"
            className="p-4 rounded-2xl bg-white/95 border-2 border-dashed border-indigo-300 text-xs text-slate-700 flex items-start gap-3 shadow-2xs"
          >
            <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0 mt-0.5">
              <Layers className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <p className="font-black text-slate-900">
                Chưa có tài liệu được phân tích 4 khung cho {currentGrade} – {currentLesson}
              </p>
              <p className="text-slate-600 leading-relaxed">
                Thầy/Cô hãy chọn <strong>Tải tài liệu SGK (Ảnh/PDF/Word)</strong> (Tab 1) hoặc <strong>Dán nội dung bài học</strong> (Tab 2), sau đó bấm nút phân tích.
              </p>
              <p className="text-[11px] font-bold text-indigo-800">
                Sau khi AI hiển thị đầy đủ 4 khung nội dung, nút <span className="underline">"XÁC NHẬN NỘI DUNG ĐÚNG BÀI HỌC"</span> sẽ xuất hiện ngay bên dưới để mở khóa tạo {mode === 'game' ? 'trò chơi' : 'phiếu học tập'}.
              </p>
            </div>
          </div>
        )}

        {/* ========================================================= */}
        {/* BẢNG PHÂN TÍCH TÀI LIỆU NGUỒN (AI ANALYSIS RESULT CARD) */}
        {/* ========================================================= */}
        {confirmationState.hasFourFrames && activeMaterial?.analysis && (
          <div className="p-5 rounded-2xl bg-white border-2 border-indigo-300 shadow-sm space-y-4 animate-in fade-in duration-200">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-indigo-100 pb-3">
              <div className="flex items-center gap-2">
                <FileCheck className="w-5 h-5 text-indigo-700 shrink-0" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-black text-sm text-indigo-950 uppercase">
                      KẾT QUẢ ĐỌC HIỂU & PHÂN TÍCH TÀI LIỆU BÀI HỌC
                    </h4>
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-indigo-100 text-indigo-800 border border-indigo-200">
                      MÔ HÌNH THỐNG NHẤT 4 KHUNG
                    </span>
                    {activeMaterial.analysis.analysisVersion && (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200">
                        Phiên bản: {activeMaterial.analysis.analysisVersion.slice(0, 14)}
                      </span>
                    )}
                    {activeMaterial.analysis.processedPages && (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                        Đã đọc {activeMaterial.analysis.processedPages} trang
                      </span>
                    )}
                    {activeMaterial.analysis.originSummary?.hasManualEntries && (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-300">
                        {activeMaterial.analysis.originSummary.aiChunkCount > 0
                          ? `AI phân tích (${activeMaterial.analysis.originSummary.aiChunkCount}) + Giáo viên bổ sung (${activeMaterial.analysis.originSummary.manualChunkCount})`
                          : `Giáo viên nhập thủ công (${activeMaterial.analysis.originSummary.manualChunkCount})`}
                      </span>
                    )}
                    {activeMaterial.analysis.cacheHit ? (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                        Tái sử dụng bộ nhớ đệm
                        {typeof activeMaterial.analysis.durationMs === 'number'
                          ? ` • ${(activeMaterial.analysis.durationMs / 1000).toFixed(1)}s`
                          : ''}
                      </span>
                    ) : activeMaterial.analysis.extractionMethod ? (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-sky-50 text-sky-800 border border-sky-200">
                        {activeMaterial.analysis.extractionMethod === 'direct_text'
                          ? 'Trích xuất PDF trực tiếp'
                          : activeMaterial.analysis.extractionMethod === 'word_text'
                            ? 'Trích xuất Word trực tiếp'
                            : activeMaterial.analysis.extractionMethod === 'manual_text'
                              ? 'Văn bản dán trực tiếp'
                              : activeMaterial.analysis.extractionMethod === 'hybrid_pdf'
                                ? 'PDF kết hợp OCR'
                                : 'OCR hình ảnh'}
                        {typeof activeMaterial.analysis.durationMs === 'number'
                          ? ` • ${(activeMaterial.analysis.durationMs / 1000).toFixed(1)}s`
                          : ''}
                      </span>
                    ) : activeMaterial.analysis.isScannedPdf ? (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                        PDF Ảnh quét (Gemini OCR)
                      </span>
                    ) : null}
                    {activeMaterial.analysis.detectedBookSeries && (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                        Bộ sách: {activeMaterial.analysis.detectedBookSeries}
                      </span>
                    )}
                    {activeMaterial.analysis.detectionConfidence && (
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                          formatDetectionConfidenceLabel(activeMaterial.analysis.detectionConfidence).className
                        }`}
                      >
                        Nhận diện: {formatDetectionConfidenceLabel(activeMaterial.analysis.detectionConfidence).label}
                      </span>
                    )}
                    {activeMaterial.analysis.syncedByTeacher && (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                        Đã đồng bộ theo tài liệu nguồn
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Nguồn: {activeMaterial.analysis.sourceDescription}
                  </p>
                </div>
              </div>

              {/* Status Badge */}
              <div className="flex items-center gap-2 shrink-0">
                {!confirmationState.isLessonMatched ? (
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-rose-100 text-rose-800 border border-rose-300 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3 text-rose-600" />
                    KHÔNG KHỚP BÀI HỌC
                  </span>
                ) : confirmationState.isConfirmed ? (
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                    Giáo viên đã xác nhận nội dung
                  </span>
                ) : (
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3 text-amber-600" />
                    CHỜ THẦY/CÔ XÁC NHẬN
                  </span>
                )}
              </div>
            </div>

            {/* Sync Success Notice */}
            {syncSuccessNotice && (
              <div
                data-testid="sync-success-notice"
                className="p-3.5 rounded-xl bg-emerald-50 border-2 border-emerald-300 text-emerald-900 text-xs font-semibold flex items-start justify-between gap-3 shadow-2xs"
              >
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <p>{syncSuccessNotice}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSyncSuccessNotice('')}
                  className="text-emerald-700 hover:text-emerald-900 cursor-pointer shrink-0"
                  title="Đóng thông báo"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Honest Cloud Firestore Persistence Status Notice */}
            {cloudSyncNotice && (
              <div
                className={`p-3 rounded-xl border text-xs font-semibold flex items-start justify-between gap-3 ${
                  cloudSyncNotice.type === 'saved'
                    ? 'bg-emerald-50/80 border-emerald-200 text-emerald-800'
                    : 'bg-amber-50 border-amber-300 text-amber-900'
                }`}
              >
                <div className="flex items-start gap-2">
                  {cloudSyncNotice.type === 'saved' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <p>{cloudSyncNotice.text}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {cloudSyncNotice.type !== 'saved' && (
                    <button
                      type="button"
                      disabled={retryingCloudSync}
                      onClick={handleRetryCloudSync}
                      className="px-2.5 py-1 rounded-lg bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-60 cursor-pointer text-[11px] font-bold"
                    >
                      {retryingCloudSync ? 'Đang thử...' : 'Thử đồng bộ lại'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCloudSyncNotice(null)}
                    className="opacity-70 hover:opacity-100 cursor-pointer"
                    title="Đóng"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Mismatch Warning / Uncertain Detection & Sync + Manual Adjustment Card */}
            {showSyncBanner && (
              <div
                data-testid="lesson-mismatch-sync-banner"
                className={`p-4 rounded-2xl border-2 text-xs space-y-3 shadow-2xs ${
                  !confirmationState.isLessonMatched
                    ? 'bg-amber-50 border-amber-400 text-amber-950'
                    : 'bg-sky-50 border-sky-300 text-sky-950'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 flex-1 min-w-0">
                    <AlertTriangle
                      className={`w-5 h-5 shrink-0 mt-0.5 ${
                        !confirmationState.isLessonMatched ? 'text-amber-600' : 'text-sky-600'
                      }`}
                    />
                    <div className="space-y-2 flex-1 min-w-0">
                      <div>
                        <p className="font-black text-slate-900">
                          {!confirmationState.isLessonMatched
                            ? activeMaterial.analysis.matchWarning ||
                              confirmationState.blockReason ||
                              'Tài liệu nguồn không khớp với khối lớp hoặc bài học đang chọn.'
                            : activeMaterial.analysis.detectionUncertaintyReason ||
                              'AI chưa chắc chắn hoàn toàn thông tin bài học. Thầy/Cô vui lòng kiểm tra hoặc điều chỉnh thủ công trước khi xác nhận.'}
                        </p>
                      </div>

                      {/* Side-by-side comparison */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        <div className="p-2.5 rounded-xl bg-white/90 border border-slate-200 space-y-0.5">
                          <span className="text-[10px] font-black uppercase text-slate-500">
                            Đang chọn trên hệ thống
                          </span>
                          <p className="font-bold text-slate-900">
                            {currentGrade} • {currentLesson}
                          </p>
                        </div>
                        <div className="p-2.5 rounded-xl bg-white/95 border border-amber-300 space-y-0.5">
                          <span className="text-[10px] font-black uppercase text-amber-700">
                            Nhận diện từ tài liệu nguồn
                          </span>
                          <p className="font-bold text-slate-900">
                            {activeMaterial.analysis.detectedGrade || 'Chưa rõ lớp'}
                            {activeMaterial.analysis.detectedBookSeries
                              ? ` • ${activeMaterial.analysis.detectedBookSeries}`
                              : ' • Chưa rõ bộ sách'}
                          </p>
                          <p className="font-semibold text-amber-900">
                            {activeMaterial.analysis.detectedLessonNumber &&
                            !activeMaterial.analysis.detectedLessonTitle
                              ?.toLowerCase()
                              .includes(activeMaterial.analysis.detectedLessonNumber.toLowerCase())
                              ? `${activeMaterial.analysis.detectedLessonNumber} – `
                              : ''}
                            {activeMaterial.analysis.detectedLessonTitle || 'Chưa rõ tên bài học'}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowManualAdjust((prev) => !prev)}
                      className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-bold text-xs cursor-pointer transition-all"
                    >
                      {showManualAdjust ? 'Ẩn chỉnh sửa' : 'Điều chỉnh thủ công'}
                    </button>
                    <button
                      type="button"
                      data-testid="sync-to-source-material-btn"
                      onClick={handleSyncToSourceMaterial}
                      disabled={syncing || !syncLessonTitle.trim()}
                      className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs shrink-0 cursor-pointer shadow-xs transition-all flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {syncing ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Đang đồng bộ...</span>
                        </>
                      ) : (
                        <>
                          <span>Đồng bộ theo tài liệu nguồn</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Inline Manual Adjustment Panel (when AI uncertain or teacher clicks edit) */}
                {showManualAdjust && (
                  <div
                    data-testid="manual-sync-adjust-panel"
                    className="p-3.5 rounded-xl bg-white/95 border border-amber-300 space-y-3"
                  >
                    <p className="text-[11px] font-bold text-slate-700">
                      Điều chỉnh thông tin bài học thực tế của tài liệu nguồn (kết quả phân tích 4 khung vẫn được giữ nguyên, không cần phân tích lại):
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-black text-slate-600 mb-1 uppercase">
                          Khối lớp
                        </label>
                        <select
                          value={syncGrade}
                          onChange={(e) => {
                            const nextG = e.target.value as GradeLevel;
                            setSyncGrade(nextG);
                            const match = resolveCurriculumMatch({
                              detectedGrade: nextG,
                              detectedLessonNumber: syncLessonNumber,
                              detectedLessonTitle: syncLessonTitle,
                              fallbackGrade: nextG,
                              lessons: CURRICULUM_LESSONS,
                            });
                            if (match.matchedLesson) {
                              setSyncLessonTitle(match.matchedLesson.fullDisplayTitle);
                              setSyncLessonNumber(match.matchedLesson.lessonNumberDisplay);
                            } else {
                              const first = CURRICULUM_LESSONS.find((l) => l.grade === nextG);
                              if (first) {
                                setSyncLessonTitle(first.fullDisplayTitle);
                                setSyncLessonNumber(first.lessonNumberDisplay);
                              }
                            }
                          }}
                          className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-300 text-xs font-semibold focus:outline-hidden focus:border-amber-500"
                        >
                          {SUPPORTED_GRADES.map((g) => (
                            <option key={g} value={g}>
                              {g}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] font-black text-slate-600 mb-1 uppercase">
                          Bộ sách
                        </label>
                        <select
                          value={syncBookSeries}
                          onChange={(e) => setSyncBookSeries(e.target.value)}
                          className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-300 text-xs font-semibold focus:outline-hidden focus:border-amber-500"
                        >
                          {SUPPORTED_BOOK_SERIES.map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] font-black text-slate-600 mb-1 uppercase">
                          Số bài (tùy chọn)
                        </label>
                        <input
                          type="text"
                          value={syncLessonNumber}
                          onChange={(e) => setSyncLessonNumber(e.target.value)}
                          placeholder="VD: Bài 6, Bài 8A"
                          className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-300 text-xs font-semibold focus:outline-hidden focus:border-amber-500"
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] font-black text-slate-600 mb-1 uppercase">
                          Chọn từ danh mục {syncGrade}
                        </label>
                        <select
                          value={
                            CURRICULUM_LESSONS.some(
                              (l) => l.grade === syncGrade && l.fullDisplayTitle === syncLessonTitle
                            )
                              ? syncLessonTitle
                              : ''
                          }
                          onChange={(e) => {
                            const val = e.target.value;
                            if (!val) return;
                            setSyncLessonTitle(val);
                            const found = CURRICULUM_LESSONS.find(
                              (l) => l.grade === syncGrade && l.fullDisplayTitle === val
                            );
                            if (found) setSyncLessonNumber(found.lessonNumberDisplay);
                          }}
                          className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-300 text-xs font-semibold focus:outline-hidden focus:border-amber-500"
                        >
                          <option value="">-- Giữ tên tùy chỉnh --</option>
                          {getCurriculumByGrade(syncGrade).topics.map((topic) => (
                            <optgroup key={topic.topicNumber} label={topic.title}>
                              {topic.lessons.map((l) => (
                                <option key={l.id} value={l.fullDisplayTitle}>
                                  {l.fullDisplayTitle}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-black text-slate-600 mb-1 uppercase">
                        Tên bài học chính xác sẽ đồng bộ toàn hệ thống
                      </label>
                      <input
                        type="text"
                        value={syncLessonTitle}
                        onChange={(e) => setSyncLessonTitle(e.target.value)}
                        placeholder="VD: Bài 6. Định dạng kí tự và bố trí hình ảnh trong văn bản"
                        className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-900 focus:outline-hidden focus:border-amber-500"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Analysis Grid: 4 Synchronized Frames with Unified Knowledge IDs */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {/* Box 1: Core Knowledge [K1, K2, K3] */}
              <div className="p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200/90 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-black text-indigo-950 uppercase tracking-tight flex items-center gap-1">
                    <span>📌 Khung 1: Kiến thức trọng tâm</span>
                  </span>
                  <span className="text-[10px] font-bold text-indigo-600 bg-white px-2 py-0.5 rounded-full border border-indigo-200">
                    Mã [K]
                  </span>
                </div>
                <div className="space-y-1.5 text-slate-800 text-[11px] leading-relaxed">
                  {activeMaterial.analysis.coreKnowledge.map((item, idx) => {
                    const text = typeof item === 'string' ? item : item.content;
                    const codeMatch = text.match(/^\[([A-Z0-9]+)\]/);
                    const code = codeMatch ? codeMatch[1] : `K${idx + 1}`;
                    const cleanText = text.replace(/^\[[A-Z0-9]+\]\s*/, '');
                    return (
                      <div key={idx} className="p-2 rounded-lg bg-white/90 border border-indigo-100 flex items-start gap-2 shadow-2xs">
                        <span className="px-1.5 py-0.5 rounded-md bg-indigo-600 text-white font-black text-[10px] shrink-0 mt-0.5">
                          {code}
                        </span>
                        <span className="font-medium text-slate-800">{cleanText}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Box 2: Learning Outcomes [Y1, Y2] referencing [K] */}
              <div className="p-3.5 rounded-xl bg-teal-50/70 border border-teal-200/90 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-black text-teal-950 uppercase tracking-tight flex items-center gap-1">
                    <span>🎯 Khung 2: Yêu cầu cần đạt (YCCĐ)</span>
                  </span>
                  <span className="text-[10px] font-bold text-teal-700 bg-white px-2 py-0.5 rounded-full border border-teal-200">
                    Mã [Y] → [K]
                  </span>
                </div>
                <div className="space-y-1.5 text-slate-800 text-[11px] leading-relaxed">
                  {activeMaterial.analysis.learningOutcomes.map((item, idx) => {
                    const text = typeof item === 'string' ? item : item.outcome;
                    const codeMatch = text.match(/^\[([A-Z0-9]+)\]/);
                    const code = codeMatch ? codeMatch[1] : typeof item !== 'string' && item.id ? item.id : `Y${idx + 1}`;
                    const cleanText = text.replace(/^\[[A-Z0-9]+\]\s*/, '');
                    const structuredY = activeMaterial.analysis?.structuredOutcomes?.[idx];
                    const linkedK =
                      typeof item !== 'string' && item.relatedKnowledgeIds?.length
                        ? item.relatedKnowledgeIds
                        : structuredY?.relatedKnowledgeIds || [];
                    return (
                      <div key={idx} className="p-2 rounded-lg bg-white/90 border border-teal-100 flex items-start gap-2 shadow-2xs">
                        <span className="px-1.5 py-0.5 rounded-md bg-teal-600 text-white font-black text-[10px] shrink-0 mt-0.5">
                          {code}
                        </span>
                        <div className="flex-1 space-y-1">
                          <span className="font-medium text-slate-800 block">{cleanText}</span>
                          {linkedK.length > 0 && (
                            <span className="inline-block px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold text-[10px]">
                              Gắn với: {linkedK.join(', ')}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Box 3: Question Themes [C1, C2] referencing [K] & [Y] */}
              <div className="p-3.5 rounded-xl bg-sky-50/70 border border-sky-200/90 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-black text-sky-950 uppercase tracking-tight flex items-center gap-1">
                    <span>💡 Khung 3: Nội dung xây dựng câu hỏi</span>
                  </span>
                  <span className="text-[10px] font-bold text-sky-700 bg-white px-2 py-0.5 rounded-full border border-sky-200">
                    Mã [C] → [K, Y]
                  </span>
                </div>
                <div className="space-y-1.5 text-slate-800 text-[11px] leading-relaxed">
                  {activeMaterial.analysis.questionThemes.map((item, idx) => {
                    const text = typeof item === 'string' ? item : item.theme;
                    const codeMatch = text.match(/^\[([A-Z0-9]+)\]/);
                    const code = codeMatch ? codeMatch[1] : typeof item !== 'string' && item.id ? item.id : `C${idx + 1}`;
                    const cleanText = text.replace(/^\[[A-Z0-9]+\]\s*/, '');
                    const structuredC = activeMaterial.analysis?.structuredThemes?.[idx];
                    const linkedK =
                      typeof item !== 'string' && item.relatedKnowledgeId
                        ? item.relatedKnowledgeId
                        : structuredC?.relatedKnowledgeId;
                    const linkedY =
                      typeof item !== 'string' && item.relatedOutcomeId
                        ? item.relatedOutcomeId
                        : structuredC?.relatedOutcomeId;
                    return (
                      <div key={idx} className="p-2 rounded-lg bg-white/90 border border-sky-100 flex items-start gap-2 shadow-2xs">
                        <span className="px-1.5 py-0.5 rounded-md bg-sky-600 text-white font-black text-[10px] shrink-0 mt-0.5">
                          {code}
                        </span>
                        <div className="flex-1 space-y-1">
                          <span className="font-medium text-slate-800 block">{cleanText}</span>
                          {(linkedK || linkedY) && (
                            <span className="inline-block px-1.5 py-0.2 rounded bg-sky-50 text-sky-800 border border-sky-200 font-bold text-[10px]">
                              Liên kết: {[linkedK, linkedY].filter(Boolean).join(' • ')}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Box 4: Pedagogical Summary (Strict synthesis of K1, K2...) */}
              <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200/90 space-y-2 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="font-black text-amber-950 uppercase tracking-tight flex items-center gap-1">
                      <span>📖 Khung 4: Bản tóm tắt sư phạm</span>
                    </span>
                    <span className="text-[10px] font-bold text-amber-800 bg-white px-2 py-0.5 rounded-full border border-amber-200">
                      Tổng hợp K1, K2
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-800 leading-relaxed font-medium bg-white/90 p-2.5 rounded-lg border border-amber-100 shadow-2xs">
                    {activeMaterial.analysis.rawSummary}
                  </p>
                </div>
                {((activeMaterial.analysis.uncertaintiesOrWarnings && activeMaterial.analysis.uncertaintiesOrWarnings.length > 0) ||
                  (activeMaterial.analysis.consistencyAudit?.warnings && activeMaterial.analysis.consistencyAudit.warnings.length > 0)) && (
                  <div className="pt-1.5 border-t border-amber-200 text-[10px] text-amber-900 font-bold space-y-1">
                    {activeMaterial.analysis.uncertaintiesOrWarnings && activeMaterial.analysis.uncertaintiesOrWarnings.length > 0 && (
                      <p>⚠️ Lưu ý sư phạm: {activeMaterial.analysis.uncertaintiesOrWarnings.join('; ')}</p>
                    )}
                    {activeMaterial.analysis.consistencyAudit?.warnings && activeMaterial.analysis.consistencyAudit.warnings.length > 0 && (
                      <p className="text-rose-800">
                        🔎 Kiểm tra nhất quán 4 khung: {activeMaterial.analysis.consistencyAudit.warnings.join('; ')}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Confirmation Action Bar directly below the 4 frames (unobstructed, z-20) */}
            <div
              data-testid="lesson-confirmation-bar"
              className={`relative z-20 p-4 rounded-2xl border-2 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs ${
                !confirmationState.isLessonMatched
                  ? 'bg-rose-50/90 border-rose-200'
                  : confirmationState.isConfirmed
                  ? 'bg-emerald-50/95 border-emerald-300'
                  : 'bg-amber-50/80 border-amber-300'
              }`}
            >
              <div className="text-xs space-y-1 flex-1 min-w-0">
                {!confirmationState.isLessonMatched ? (
                  <p className="text-rose-800 font-bold flex items-start gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>
                      {confirmationState.blockReason ||
                        'Tài liệu không khớp khối lớp/bài học đang chọn — không thể xác nhận. Vui lòng đồng bộ bài học hoặc tải lại đúng tài liệu.'}
                    </span>
                  </p>
                ) : confirmationState.isConfirmed ? (
                  <div className="space-y-1">
                    <p className="text-emerald-900 font-black flex items-center gap-1.5 text-sm">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Giáo viên đã xác nhận nội dung</span>
                    </p>
                    <p className="text-[11px] text-emerald-800 font-medium pl-5">
                      Đã mở khóa <strong>Tạo trò chơi từ tài liệu</strong> và <strong>Tạo phiếu học tập bám sát</strong> cho{' '}
                      <strong>{currentGrade}</strong> – <strong>{currentLesson}</strong>{' '}
                      <span className="font-mono text-[10px] text-emerald-700">
                        ({activeMaterial.id} • {activeMaterial.analysis.analysisVersion})
                      </span>
                    </p>
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    <p className="text-slate-900 font-bold">
                      Thầy/Cô kiểm tra 4 khung nội dung phía trên và nhấn nút bên cạnh để xác nhận đúng bài học.
                    </p>
                    <p className="text-[11px] text-slate-600">
                      Sau khi xác nhận, hệ thống sẽ mở khóa đồng thời Trò chơi &amp; Phiếu học tập cho bài học này.
                    </p>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                {!confirmationState.isConfirmed ? (
                  <button
                    type="button"
                    data-testid="confirm-lesson-content-btn"
                    onClick={handleConfirmContent}
                    disabled={confirming || !confirmationState.canConfirm}
                    className="w-full sm:w-auto px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {confirming ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin text-white" />
                        <span>Đang lưu xác nhận...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-amber-300" />
                        <span>XÁC NHẬN NỘI DUNG ĐÚNG BÀI HỌC</span>
                      </>
                    )}
                  </button>
                ) : (
                  <div
                    data-testid="confirmed-lesson-content-badge"
                    className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-emerald-600 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-xs"
                  >
                    <CheckCircle2 className="w-4 h-4 text-amber-200 shrink-0" />
                    <span>Giáo viên đã xác nhận nội dung</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ========================================================= */}
      {/* MODAL: THƯ VIỆN TÀI LIỆU BÀI HỌC (SAVED MATERIALS) */}
      {/* ========================================================= */}
      {isLibraryOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-3xl w-full p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-indigo-100 text-indigo-700 flex items-center justify-center">
                  <FolderOpen className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-black text-base text-slate-900 uppercase">
                    THƯ VIỆN TÀI LIỆU BÀI HỌC ({currentGrade})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Lưu trữ bền vững • Tái sử dụng nội dung đã phân tích cho nhiều phiếu & trò chơi
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsLibraryOpen(false)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {loadingLibrary ? (
              <div className="p-8 text-center text-xs text-slate-500 space-y-2">
                <RefreshCw className="w-6 h-6 animate-spin text-indigo-600 mx-auto" />
                <p>Đang tải danh sách tài liệu...</p>
              </div>
            ) : savedMaterials.length === 0 ? (
              <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-300 space-y-2">
                <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-xs font-bold text-slate-700">Chưa có tài liệu nào được lưu cho {currentGrade}</p>
                <p className="text-[11px] text-slate-500">
                  Hãy tải ảnh SGK, PDF hoặc kế hoạch bài dạy ở mục trên để tự động lưu vào thư viện.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {savedMaterials.map((mat) => (
                  <div
                    key={mat.id}
                    onClick={() => {
                      selectLibraryMaterial(mat);
                      if (onMaterialConfirmed) onMaterialConfirmed(mat);
                      applyAppGradeAndLesson(
                        (mat.grade as GradeLevel) || currentGrade,
                        mat.lessonTitle || currentLesson
                      );
                      setIsLibraryOpen(false);
                    }}
                    className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                      activeMaterial?.id === mat.id
                        ? 'border-indigo-500 bg-indigo-50/70 shadow-xs ring-2 ring-indigo-200'
                        : 'border-slate-200 bg-white hover:bg-slate-50 hover:border-indigo-300'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-indigo-100 text-indigo-800">
                          {mat.grade}
                        </span>
                        <h4 className="font-black text-xs text-slate-900 truncate">
                          {mat.lessonTitle}
                        </h4>
                        {mat.analysis?.isConfirmedByTeacher && (
                          <span className="text-[10px] text-emerald-700 font-bold flex items-center gap-0.5">
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                            Đã xác nhận
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 truncate">
                        {mat.analysis?.sourceDescription || 'Tài liệu giáo viên tải lên'} • {mat.files?.length || 0} tệp
                      </p>
                      <p className="text-[10px] text-slate-400">
                        Cập nhật: {new Date(mat.updatedAt || mat.createdAt).toLocaleString('vi-VN')}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => handleDeleteSavedMaterial(mat.id, e)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title="Xóa tài liệu"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                      <span className="text-xs font-bold text-indigo-600 flex items-center gap-1">
                        <span>Chọn</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsLibraryOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL: KIỂM ĐỊNH CHẤT LƯỢNG HỌC LIỆU AI (7 TIÊU CHÍ) */}
      {/* ========================================================= */}
      {isQualityAuditOpen && qualityReport && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-black text-base text-slate-900 uppercase">
                      BÁO CÁO THẨM ĐỊNH CHẤT LƯỢNG HỌC LIỆU
                    </h3>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black">
                      {qualityReport.score}/100 ĐIỂM
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    Cơ chế tự kiểm định 7 tiêu chí bắt buộc theo chuẩn GDPT 2018
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsQualityAuditOpen(false)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2.5">
              {qualityReport.auditItems.map((item) => (
                <div
                  key={item.id}
                  className={`p-3 rounded-2xl border space-y-1 text-xs ${
                    item.passed ? 'bg-slate-50 border-slate-200' : 'bg-rose-50/70 border-rose-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-black text-slate-900 flex items-center gap-1.5">
                      {item.passed ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-rose-600" />
                      )}
                      <span>{item.checkName}</span>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                        item.passed
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {item.passed ? 'ĐẠT CHUẨN ✓' : 'CẦN RÀ SOÁT'}
                    </span>
                  </div>
                  <p className="text-slate-600 pl-5 text-[11px]">{item.explanation}</p>
                  <p className="text-indigo-700 font-mono text-[10px] pl-5">
                    🔎 Minh chứng: {item.evidence}
                  </p>
                </div>
              ))}
            </div>

            <div
              className={`p-3 rounded-xl border text-xs font-medium ${
                qualityReport.passedAllChecks
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              {qualityReport.passedAllChecks ? (
                <>
                  ✅ <strong>Kết luận ({qualityReport.score}/100):</strong> Học liệu đã vượt qua các tiêu chí thẩm định chất lượng, câu hỏi bám sát tài liệu nguồn.
                </>
              ) : (
                <>
                  ⚠️ <strong>Cần lưu ý ({qualityReport.score}/100):</strong> Một số tiêu chí cần Thầy/Cô kiểm tra lại trước khi phát cho học sinh.
                </>
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsQualityAuditOpen(false)}
                className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-black text-white font-bold text-xs cursor-pointer"
              >
                Đã hiểu & Tiếp tục
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: IMAGE / FILE PREVIEW */}
      {previewFile && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-4 shadow-2xl space-y-3">
            <div className="flex justify-between items-center border-b border-slate-100 pb-2">
              <span className="text-xs font-bold text-slate-800 truncate">{previewFile.name}</span>
              <button
                type="button"
                onClick={() => setPreviewFile(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {previewFile.url && (
              <img
                src={previewFile.url}
                alt="preview"
                className="max-h-[60vh] w-auto mx-auto object-contain rounded-xl border border-slate-200"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
