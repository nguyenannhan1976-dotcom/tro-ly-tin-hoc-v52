import { getSchoolYear } from '../../utils/schoolYear';
import React, { useState, useEffect } from 'react';
import {
  X,
  Award,
  Star,
  CheckCircle,
  Clock,
  Printer,
  Download,
  Search,
  Filter,
  User,
  Laptop,
  Check,
  ChevronRight,
  MessageSquare,
  Sparkles,
  BarChart3,
  Calendar,
  BookOpen,
  FileText,
  RotateCcw,
  Sliders,
  CheckSquare,
  AlertCircle,
  HelpCircle,
  Eye,
  Layers,
  GraduationCap,
  Users,
  Trash2,
  ExternalLink,
  FileSpreadsheet,
  Database,
  Loader2,
  Settings,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Radio,
  Maximize2,
  Minimize2,
  ClipboardCheck,
  Grid3X3,
} from 'lucide-react';
import { GradeLevel, Worksheet, WorksheetExercise, StudentWorksheetSubmission } from '../../types';
import { CURRICULUM_LESSONS, getCurriculumByGrade } from '../../data/curriculumData';
import { exportWorksheetToExcel } from '../../utils/excelExporter';
import { syncSubmissionsToGoogleSheets, getSheetsConfig } from '../../services/googleSheetsSync';
import { GoogleSheetsSetupModal } from './GoogleSheetsSetupModal';
import {
  getStandardClassesForGrade,
  normalizeClassName,
  isClassMatch,
  isLessonMatch,
} from '../../utils/classUtils';
import {
  ActiveFilterMeta,
  buildImprovementSuggestions,
  buildWorksheetReviewRows,
  computeWorksheetStats,
  deriveWorksheetQuestionCounts,
  formatDateTimeVi,
  formatDurationVi,
  formatFilterScopeLabel,
  getWorksheetEffectiveScore,
  getWorksheetStatusLabel,
  getWorksheetTT27Evaluation,
  groupAttemptsByStudent,
  isGradeMatchStrict,
  normalizeStudentKey,
} from '../../utils/assessmentUtils';
import { fetchWithTeacherAuth } from '../../utils/authToken';
import { markSubmissionsSheetsStatusInCloud, listTeacherWorksheetsFromCloudStrict } from '../../services/firestoreSyncService';
import {
  DetailedAttemptInspector,
  InlineStudentQuestionPanel,
  ResultMatrixView,
  WeakKnowledgeSection,
} from './AssessmentInsightsPanel';
import {
  analyzeWorksheetSubmission,
  buildResultMatrix,
  buildWeakKnowledgeReport,
  compareAttempts,
  getWorksheetCountsFromAnalyzed,
  getWorksheetStudentMeta,
  NormalizedAssessmentQuestion,
} from '../../utils/assessmentAnalytics';

interface WorksheetEvaluationModalProps {
  isOpen: boolean;
  onClose: () => void;
  worksheet: Worksheet;
  submissions: StudentWorksheetSubmission[];
  onUpdateSubmission: (subId: string, updates: Partial<StudentWorksheetSubmission>) => void;
  onDeleteSubmission?: (subId: string) => void;
  onClearSubmissions?: (targetWorksheetId?: string) => void;
  onRefreshSubmissions?: () => Promise<void> | void;
  isLoading?: boolean;
  loadError?: string | null;
  isLiveConnected?: boolean;
  onSelectLesson?: (lessonTitle: string) => void;
}

export const WorksheetEvaluationModal: React.FC<WorksheetEvaluationModalProps> = ({
  isOpen,
  onClose,
  worksheet,
  submissions: initialSubmissions,
  onUpdateSubmission,
  onDeleteSubmission,
  onClearSubmissions,
  onRefreshSubmissions,
  isLoading = false,
  loadError = null,
  isLiveConnected = false,
  onSelectLesson,
}) => {
  // 1. GRADE FILTER (Khối 3 / Khối 4 / Khối 5)
  const [selectedGrade, setSelectedGrade] = useState<GradeLevel>(worksheet.grade || 'Lớp 3');

  // 2. LESSON FILTER — defaults to 'all' so choosing a class immediately shows ALL lessons & students
  const [selectedLessonTitle, setSelectedLessonTitle] = useState<string>('all');

  // 3. CLASS FILTER (Từng lớp: Tất cả / 3/1 / 3/2 / 3/3 / 3/4 / 3/5...)
  const [selectedClass, setSelectedClass] = useState<string>('all');

  // Expanded row IDs for progressive detail disclosure in the results table
  const [expandedRowIds, setExpandedRowIds] = useState<Set<string>>(new Set());

  // 4. WORKSHEET / SHARE CODE FILTER
  const [selectedWorksheetFilter, setSelectedWorksheetFilter] = useState<string>('all');
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Selected Student for Detail Grading & Individual Print Slip
  const [selectedSubmission, setSelectedSubmission] = useState<StudentWorksheetSubmission | null>(null);
  const [sourceWorksheets, setSourceWorksheets] = useState<Record<string, WorksheetExercise[]>>({});
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    listTeacherWorksheetsFromCloudStrict().then(result => {
      if (!active || !result.ok) return;
      setSourceWorksheets(Object.fromEntries(result.items.filter(w => w.id && Array.isArray(w.exercises)).map(w => [w.id, w.exercises])));
    }).catch(() => {});
    return () => { active = false; };
  }, [isOpen]);
  const [printSlipSubmission, setPrintSlipSubmission] = useState<StudentWorksheetSubmission | null>(null);

  // Search & Filter & Views
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'graded'>('all');
  const [viewMode, setViewMode] = useState<'table' | 'matrix' | 'analytics' | 'cards'>('table');
  const [extraPanel, setExtraPanel] = useState<'none' | 'matrix' | 'analytics' | 'compare'>('none');
  const [activeStudentSubId, setActiveStudentSubId] = useState<string | null>(null);
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [inspectTarget, setInspectTarget] = useState<{ subId: string; questionId?: string | null } | null>(null);
  const [exportSuccess, setExportSuccess] = useState(false);

  // Google Sheets synchronization states
  const [isSyncingSheets, setIsSyncingSheets] = useState(false);
  const [sheetsSyncResult, setSheetsSyncResult] = useState<{
    spreadsheetId?: string;
    spreadsheetUrl?: string;
    spreadsheetName?: string;
    syncedCount?: number;
    count?: number;
    inserted?: number;
    updated?: number;
    syncedAt?: string;
  } | null>(null);
  const [sheetsSyncError, setSheetsSyncError] = useState<string | null>(null);
  const [isSheetsSetupModalOpen, setIsSheetsSetupModalOpen] = useState(false);
  const [noSubmissionsAlert, setNoSubmissionsAlert] = useState<string | null>(null);
  const [sheetsConfig, setSheetsConfigState] = useState<{
    webAppUrl?: string;
    spreadsheetUrl?: string;
    spreadsheetName?: string;
    lastSyncedAt?: string;
    totalSynced?: number;
  } | null>(null);

  // Delete confirmation modals
  const [subToDelete, setSubToDelete] = useState<StudentWorksheetSubmission | null>(null);
  const [isClearAllConfirmOpen, setIsClearAllConfirmOpen] = useState(false);

  // Load existing Google Sheets config
  useEffect(() => {
    if (worksheet?.id && isOpen) {
      getSheetsConfig(worksheet.id)
        .then((cfg) => {
          if (cfg) {
            setSheetsConfigState(cfg);
            if (cfg.spreadsheetUrl) {
              setSheetsSyncResult((prev) => ({
                spreadsheetUrl: cfg.spreadsheetUrl,
                spreadsheetName: cfg.spreadsheetName,
                syncedCount: cfg.totalSynced || initialSubmissions.length,
                count: cfg.totalSynced || initialSubmissions.length,
                ...prev,
              }));
            }
          }
        })
        .catch(() => {});
    }
  }, [worksheet?.id, isOpen]);

  // Individual Exercise Grading form state for selected student
  const [exerciseScoresInput, setExerciseScoresInput] = useState<
    Record<string, { score: number; maxScore: number; title: string }>
  >({});
  const [totalScoreInput, setTotalScoreInput] = useState<number>(9);
  const [starsInput, setStarsInput] = React.useState<1 | 2 | 3>(3);
  const [commentInput, setCommentInput] = React.useState<string>('');
  const [savedSuccess, setSavedSuccess] = React.useState(false);

  // Synchronize grade when worksheet changes, but KEEP lesson filter at 'all' by default
  React.useEffect(() => {
    if (worksheet?.grade) {
      setSelectedGrade(worksheet.grade);
    }
    setSelectedLessonTitle('all');
    setSelectedWorksheetFilter('all');
  }, [worksheet.grade, worksheet.id]);

  const handleRefresh = async () => {
    if (!onRefreshSubmissions) return;
    setIsRefreshing(true);
    try {
      await onRefreshSubmissions();
    } finally {
      setIsRefreshing(false);
    }
  };

  // Auto-refresh submissions whenever the modal opens
  const wasOpenRef = React.useRef(false);
  useEffect(() => {
    if (isOpen && !wasOpenRef.current && onRefreshSubmissions) {
      handleRefresh();
    }
    wasOpenRef.current = isOpen;
  }, [isOpen]);

  // When Grade changes, reset class/lesson/worksheet filters so teacher immediately sees all classes & lessons of that grade
  const handleGradeChange = (newGrade: GradeLevel) => {
    setSelectedGrade(newGrade);
    setSelectedClass('all');
    setSelectedLessonTitle('all');
    setSelectedWorksheetFilter('all');
    setSelectedSubmission(null);
    setExpandedRowIds(new Set());
  };

  const toggleExpandRow = (id: string) => {
    setExpandedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Load / initialize exercise scores when a student submission is selected (works for cross-worksheet submissions too)
  React.useEffect(() => {
    if (selectedSubmission) {
      const isSameWorksheet = selectedSubmission.worksheetId === worksheet.id;
      const reviewRows = buildWorksheetReviewRows(
        selectedSubmission,
        isSameWorksheet ? worksheet.exercises : undefined
      );
      const exMap: Record<string, { score: number; maxScore: number; title: string }> = {};
      const effScore = getWorksheetEffectiveScore(selectedSubmission);
      const fallbackMax =
        reviewRows.length > 0 ? Math.round((10 / reviewRows.length) * 10) / 10 : 10;

      reviewRows.forEach((row) => {
        const maxSc = row.maxScore ?? fallbackMax;
        const scVal = row.scoreEarned ?? 0;
        exMap[row.id] = {
          score: scVal,
          maxScore: maxSc,
          title: row.title,
        };
      });

      setExerciseScoresInput(exMap);
      setTotalScoreInput(effScore !== null ? effScore : 0);
      const tt27 = getWorksheetTT27Evaluation(selectedSubmission);
      setStarsInput(
        selectedSubmission.stars || (tt27.stars > 0 ? (tt27.stars as 1 | 2 | 3) : 2)
      );
      setCommentInput(selectedSubmission.teacherComment || '');
    }
  }, [selectedSubmission, worksheet]);

  if (!isOpen) return null;

  // Standard class list for the active grade (3/1 -> 3/6, 4/1 -> 4/6, 5/1 -> 5/6)
  const gradeNumber = selectedGrade.replace(/[^0-9]/g, '') || '3';
  const standardClasses = getStandardClassesForGrade(selectedGrade);

  // Strict grade filtering prevents records with missing/other grades from leaking in
  const gradeSubmissions = initialSubmissions.filter((sub) =>
    isGradeMatchStrict(sub.grade, sub.className, selectedGrade)
  );

  // Collect and normalize any dynamic classes found strictly within this grade
  const dynamicClasses = Array.from(
    new Set(
      gradeSubmissions
        .map((s) => normalizeClassName(s.className, selectedGrade))
        .filter((c) => Boolean(c) && c.startsWith(`${gradeNumber}/`))
    )
  );
  const availableClasses = Array.from(new Set([...standardClasses, ...dynamicClasses])).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })
  );

  // 2. Filter by Lesson Title (default 'all' shows every lesson in the grade/class)
  const lessonSubmissions = gradeSubmissions.filter((sub) => {
    if (selectedLessonTitle === 'all') return true;
    return isLessonMatch(sub.lessonTitle, selectedLessonTitle);
  });

  // Detect submissions sitting outside the active grade/lesson filter so teachers never miss them
  const otherSubmissions = initialSubmissions.filter((sub) => !lessonSubmissions.some((ls) => ls.id === sub.id));
  const otherSubmissionsCount = otherSubmissions.length;

  // Dynamic lesson options present in actual submissions (in case a lesson title isn't in static curriculum list)
  const currentGradeCurriculum = getCurriculumByGrade(selectedGrade);
  const curriculumTitles = new Set(
    currentGradeCurriculum.topics.flatMap((tp) => tp.lessons.map((l) => l.fullDisplayTitle))
  );
  const extraLessonTitles = Array.from(
    new Set(
      gradeSubmissions
        .map((s) => s.lessonTitle)
        .filter((t): t is string => Boolean(t) && !curriculumTitles.has(t) && !Array.from(curriculumTitles).some((ct) => isLessonMatch(ct, t)))
    )
  );

  // Available Worksheet / Share Code options within the selected lesson
  const worksheetFilterOptions = Array.from(
    lessonSubmissions
      .reduce((acc, sub) => {
        const wsId = sub.worksheetId;
        if (wsId && !acc.has(wsId)) {
          acc.set(wsId, {
            worksheetId: wsId,
            shareCode: sub.worksheetShareCode,
            count: 1,
          });
        } else if (wsId && acc.has(wsId)) {
          const item = acc.get(wsId)!;
          item.count += 1;
          if (!item.shareCode && sub.worksheetShareCode) item.shareCode = sub.worksheetShareCode;
        }
        return acc;
      }, new Map<string, { worksheetId: string; shareCode?: string; count: number }>())
      .values()
  );

  // 3. Filter by Worksheet / ShareCode & Class (Lớp học)
  const worksheetScopedSubmissions =
    selectedWorksheetFilter === 'all'
      ? lessonSubmissions
      : lessonSubmissions.filter((sub) => sub.worksheetId === selectedWorksheetFilter);

  const classSubmissions = worksheetScopedSubmissions.filter((sub) => {
    if (selectedClass === 'all') return true;
    return isClassMatch(sub.className, selectedClass);
  });

  // 4. Filter by Search term and status
  const filteredSubmissions = classSubmissions.filter((sub) => {
    const normClass = normalizeClassName(sub.className, selectedGrade);
    const q = searchTerm.trim().toLowerCase();
    const matchSearch =
      !q ||
      sub.studentName.toLowerCase().includes(q) ||
      normClass.toLowerCase().includes(q) ||
      sub.className.toLowerCase().includes(q) ||
      (sub.computerNumber || '').toLowerCase().includes(q) ||
      (sub.lessonTitle || '').toLowerCase().includes(q) ||
      (sub.worksheetShareCode || '').toLowerCase().includes(q);
    if (statusFilter === 'pending') {
      return matchSearch && (sub.status === 'Chờ chấm' || sub.status === 'Chờ chấm thực hành');
    }
    if (statusFilter === 'graded') return matchSearch && sub.status === 'Đã đánh giá';
    return matchSearch;
  });

  // Group attempts by normalized student identity so multi-attempt history is always preserved
  const attemptsByStudent = groupAttemptsByStudent(
    classSubmissions,
    (s) => normalizeStudentKey(s.studentName, s.className, s.grade || selectedGrade),
    (s) => s.submittedAt
  );

  // Distinct student counts per class for level-2 class selector buttons
  const distinctStudentsInLesson = new Set(
    worksheetScopedSubmissions.map((s) =>
      normalizeStudentKey(s.studentName, s.className, s.grade || selectedGrade)
    )
  ).size;

  // Accurate real statistics (no fake zeros, ungraded never counted as 0)
  const stats = computeWorksheetStats(classSubmissions);
  const totalSubmissions = stats.totalAttempts;
  const gradedCount = classSubmissions.filter((s) => s.status === 'Đã đánh giá').length;
  const pendingCount = totalSubmissions - gradedCount;
  const avgScoreDisplay = stats.avgScore !== null ? stats.avgScore.toFixed(1) : '—';

  // Active filter scope metadata for Excel, Print, and Google Sheets
  const selectedWsOpt = worksheetFilterOptions.find((w) => w.worksheetId === selectedWorksheetFilter);
  const filterMeta: ActiveFilterMeta = {
    grade: selectedGrade,
    className: selectedClass,
    lessonTitle: selectedLessonTitle,
    itemFilterLabel:
      selectedWorksheetFilter === 'all'
        ? undefined
        : `Phiếu ${selectedWsOpt?.shareCode || selectedWorksheetFilter.slice(-6)}`,
  };
  const filterScopeText = formatFilterScopeLabel(filterMeta);

  // Breakdown of distinct students & real stats per class for comparative view
  const classBreakdowns = availableClasses.map((cls) => {
    const subsInCls = worksheetScopedSubmissions.filter((s) => isClassMatch(s.className, cls));
    const clsStats = computeWorksheetStats(subsInCls);
    return {
      className: cls,
      distinctStudents: clsStats.distinctStudents,
      attempts: clsStats.totalAttempts,
      avg: clsStats.avgScore !== null ? clsStats.avgScore.toFixed(1) : '—',
      goodCount: clsStats.goodCount,
    };
  });

  // Compute REAL average score per exercise ONLY from submissions belonging to the active worksheet (no fake estimates!)
  const sameWorksheetSubs = classSubmissions.filter((s) => s.worksheetId === worksheet.id);
  const exerciseAverages = worksheet.exercises.map((ex) => {
    const scores = sameWorksheetSubs
      .map((s) => s.exerciseScores?.[ex.id]?.score)
      .filter((sc): sc is number => typeof sc === 'number' && Number.isFinite(sc));
    const defaultMax =
      typeof ex.scoreValue === 'number' && ex.scoreValue > 0
        ? ex.scoreValue
        : Math.round((10 / (worksheet.exercises.length || 3)) * 10) / 10;
    if (scores.length > 0) {
      const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
      return {
        id: ex.id,
        title: ex.title,
        avg: Math.round(avg * 10) / 10,
        maxScore: defaultMax,
        percent: Math.round((avg / defaultMax) * 100),
        sampleCount: scores.length,
      };
    }
    return {
      id: ex.id,
      title: ex.title,
      avg: null as number | null,
      maxScore: defaultMax,
      percent: null as number | null,
      sampleCount: 0,
    };
  });
  const hasAnyExerciseScores = exerciseAverages.some((ea) => ea.sampleCount > 0);

  // Deterministic per-question analysis (0 Gemini calls; prefers immutable questionSnapshots when present)
  const wsAnalyzedCache = new Map<string, NormalizedAssessmentQuestion[]>();
  const analyzeWsSub = (sub: StudentWorksheetSubmission): NormalizedAssessmentQuestion[] => {
    const cached = wsAnalyzedCache.get(sub.id);
    if (cached) return cached;
    const fallbackExercises = sourceWorksheets[sub.worksheetId] ||
      (sub.worksheetId === worksheet.id ? worksheet.exercises : undefined);
    const analyzed = analyzeWorksheetSubmission(sub, fallbackExercises);
    wsAnalyzedCache.set(sub.id, analyzed);
    return analyzed;
  };
  const wsMatrix = buildResultMatrix(filteredSubmissions, analyzeWsSub, getWorksheetStudentMeta);
  const wsReport = buildWeakKnowledgeReport(filteredSubmissions, analyzeWsSub, getWorksheetStudentMeta);

  const quickComments = [
    'Thao tác máy rất nhanh nhẹn, gõ phím đúng tư thế và hoàn thành tốt bài tập.',
    'Nắm chắc kiến thức, trả lời chính xác và giữ gìn vệ sinh phòng máy rất tốt.',
    'Hoàn thành bài đầy đủ, cần chú ý thêm thao tác di chuyển chuột nhẹ nhàng.',
    'Biết hợp tác tích cực với bạn cùng máy, thao tác cẩn thận, đáng khen ngợi!',
    'Cần tập trung hơn trong giờ thực hành và luyện gõ đều các ngón tay.',
    'Em đã cố gắng hoàn thành các câu hỏi, cần củng cố thêm từ khóa của bài nhé!',
  ];

  // Handle changing an individual exercise score in grading form
  const handleExerciseScoreChange = (exId: string, val: number) => {
    setExerciseScoresInput((prev) => {
      const updated = {
        ...prev,
        [exId]: {
          ...prev[exId],
          score: Math.max(0, val),
        },
      };

      // Sum all exercise scores to compute new total
      let newTotal = 0;
      Object.values(updated).forEach((item) => {
        newTotal += item.score || 0;
      });
      newTotal = Math.min(10, Math.round(newTotal * 10) / 10);
      setTotalScoreInput(newTotal);

      // Auto-suggest stars
      if (newTotal >= 8.5) setStarsInput(3);
      else if (newTotal >= 7.0) setStarsInput(2);
      else setStarsInput(1);

      return updated;
    });
  };

  const handleSaveGrading = () => {
    if (!selectedSubmission) return;

    const finalExerciseScores: Record<
      string,
      { title: string; score: number; maxScore: number; isCorrect?: boolean }
    > = {};
    Object.entries(exerciseScoresInput).forEach(([exId, item]) => {
      finalExerciseScores[exId] = {
        title: item.title,
        score: item.score,
        maxScore: item.maxScore,
        isCorrect: item.score >= item.maxScore * 0.7,
      };
    });

    onUpdateSubmission(selectedSubmission.id, {
      score: totalScoreInput,
      stars: starsInput,
      teacherComment: commentInput,
      exerciseScores: finalExerciseScores,
      status: 'Đã đánh giá',
    });

    setSavedSuccess(true);
    setTimeout(() => {
      setSavedSuccess(false);
      setSelectedSubmission(null);
    }, 800);
  };

  // Real .xlsx Excel export matching the exact active filter (3 formatted sheets)
  const handleExportExcel = () => {
    try {
      exportWorksheetToExcel(worksheet, filteredSubmissions, filterMeta);
      setExportSuccess(true);
      setTimeout(() => setExportSuccess(false), 2500);
    } catch (err) {
      console.error('Lỗi xuất file Excel:', err);
    }
  };

  // Google Sheets Synchronization handler (exact filtered submissions)
  const handleSyncGoogleSheets = async () => {
    setNoSubmissionsAlert(null);
    setSheetsSyncError(null);

    if (filteredSubmissions.length === 0) {
      setNoSubmissionsAlert(
        'Chưa có kết quả học sinh để đồng bộ. Vui lòng hướng dẫn học sinh làm bài và nộp bài trên phiếu học tập, hoặc chọn lớp/bài học có bài nộp trước khi đồng bộ.'
      );
      return;
    }

    let currentWebAppUrl = sheetsConfig?.webAppUrl;
    if (!currentWebAppUrl) {
      const cfg = await getSheetsConfig(worksheet.id);
      currentWebAppUrl = cfg?.webAppUrl;
      if (cfg) setSheetsConfigState(cfg);
    }

    if (!currentWebAppUrl) {
      setIsSheetsSetupModalOpen(true);
      return;
    }

    setIsSyncingSheets(true);
    try {
      const result = await syncSubmissionsToGoogleSheets(
        worksheet,
        filteredSubmissions,
        currentWebAppUrl,
        filterMeta
      );
      setSheetsSyncResult({
        ...result,
        syncedCount: result.count,
      });
      setSheetsConfigState((prev) => ({
        ...prev,
        webAppUrl: currentWebAppUrl,
        spreadsheetUrl: result.spreadsheetUrl,
        spreadsheetName: result.spreadsheetName,
        totalSynced: result.count,
        lastSyncedAt: result.syncedAt,
      }));
      // Persist per-submission synced status to Cloud Firestore (non-blocking if offline)
      const syncedIdSet = new Set(
        result.syncedSubmissionIds && result.syncedSubmissionIds.length > 0
          ? result.syncedSubmissionIds
          : filteredSubmissions.map((s) => s.id)
      );
      const cloudEntries = filteredSubmissions
        .filter((s) => syncedIdSet.has(s.id))
        .map((s) => ({ worksheetId: s.worksheetId || worksheet.id, id: s.id }));
      await markSubmissionsSheetsStatusInCloud(cloudEntries, 'synced', result.syncedAt).catch(() => {});
      if (onRefreshSubmissions) {
        await onRefreshSubmissions();
      }
    } catch (err: any) {
      console.error('Google Sheets sync error:', err);
      if (err?.needSetup) {
        setIsSheetsSetupModalOpen(true);
      } else {
        const errMsg = err?.message || 'Không thể đồng bộ sang Google Sheets. Vui lòng kiểm tra lại quyền truy cập Web App.';
        setSheetsSyncError(errMsg);
        const cloudEntries = filteredSubmissions.map((s) => ({
          worksheetId: s.worksheetId || worksheet.id,
          id: s.id,
        }));
        await markSubmissionsSheetsStatusInCloud(cloudEntries, 'error', undefined, errMsg).catch(() => {});
        if (onRefreshSubmissions) {
          await onRefreshSubmissions();
        }
      }
    } finally {
      setIsSyncingSheets(false);
    }
  };

  // Delete single submission
  const handleDeleteSingle = (sub: StudentWorksheetSubmission) => {
    setSubToDelete(sub);
  };

  const confirmDeleteSingle = async () => {
    if (!subToDelete) return;
    const targetWsId = subToDelete.worksheetId || worksheet.id;
    const subId = subToDelete.id;
    setSubToDelete(null);

    if (onDeleteSubmission) {
      onDeleteSubmission(subId);
      return;
    }

    try {
      await fetchWithTeacherAuth(`/api/worksheets/${targetWsId}/submissions/${subId}`, {
        method: 'DELETE',
      });
    } catch {}
  };

  const confirmClearAll = async () => {
    setIsClearAllConfirmOpen(false);
    const targetWsIds =
      selectedWorksheetFilter !== 'all'
        ? [selectedWorksheetFilter]
        : Array.from(new Set(classSubmissions.map((s) => s.worksheetId).filter(Boolean)));

    if (targetWsIds.length === 0 && worksheet.id) {
      targetWsIds.push(worksheet.id);
    }

    if (onClearSubmissions) {
      for (const wsId of targetWsIds) {
        onClearSubmissions(wsId);
      }
      return;
    }

    try {
      for (const wsId of targetWsIds) {
        await fetchWithTeacherAuth(`/api/worksheets/${wsId}/submissions`, {
          method: 'DELETE',
        });
      }
    } catch {}
  };

  // Note: currentGradeCurriculum is already computed above for extraLessonTitles

  return (
    <div
      className={`fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center overflow-y-auto font-sans ${
        isFullscreen ? 'p-0' : 'p-2 sm:p-4 md:p-6'
      }`}
    >
      <div
        className={`bg-white w-full flex flex-col shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150 ${
          isFullscreen ? 'h-screen max-h-screen rounded-none border-0' : 'rounded-3xl max-w-6xl max-h-[95vh]'
        }`}
      >
        {/* Printable scope header */}
        <div className="hidden print:block p-4 border-b-2 border-slate-900">
          <p className="text-xs font-bold uppercase text-slate-600">{worksheet.schoolName || 'TRƯỜNG TIỂU HỌC LẠC LONG QUÂN'} • Giáo viên: Nguyễn Ân Nhân</p>
          <h2 className="text-base font-black uppercase text-slate-900 mt-1">BẢNG TỔNG HỢP ĐIỂM & ĐÁNH GIÁ PHIẾU HỌC TẬP</h2>
          <p className="text-xs font-semibold text-teal-800 mt-0.5">Phạm vi lọc: {filterScopeText} • {stats.distinctStudents} học sinh ({stats.totalAttempts} lượt nộp)</p>
        </div>

        {/* HEADER: TITLE + ACTIONS */}
        <div className="p-4 sm:p-5 border-b border-slate-200 bg-linear-to-r from-teal-50 via-emerald-50 to-indigo-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-teal-600 text-white flex items-center justify-center shadow-md shadow-teal-200 shrink-0">
              <BarChart3 className="w-5 h-5 sm:w-6 sm:h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-black text-slate-900 uppercase tracking-tight">
                  TỔNG HỢP ĐIỂM & ĐÁNH GIÁ THEO KHỐI • LỚP • BÀI HỌC
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-teal-100 text-teal-800 border border-teal-200">
                  {loadError && totalSubmissions === 0 ? 'Lỗi tải dữ liệu' : `${stats.distinctStudents} HS • ${totalSubmissions} lượt nộp`}
                </span>
                {isLiveConnected && (
                  <span
                    className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1"
                    title="Tự động cập nhật ngay khi có học sinh nộp bài mới trên Cloud Firestore"
                  >
                    <Radio className="w-3 h-3 animate-pulse text-emerald-600" />
                    <span>Cập nhật tự động</span>
                  </span>
                )}
                {sheetsSyncResult?.spreadsheetUrl && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200 flex items-center gap-1">
                    <Check className="w-3 h-3 text-emerald-600" />
                    <span>Đã đồng bộ Sheets</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 font-medium">
                {worksheet.schoolName || 'Trường Tiểu học Lạc Long Quân'} • Giáo viên: Nguyễn Ân Nhân
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-center flex-wrap">
            {/* Live Google Sheets link if synced */}
            {sheetsSyncResult?.spreadsheetUrl && (
              <a
                href={sheetsSyncResult.spreadsheetUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-bold transition-all shadow-xs"
                title="Mở bảng tính Google Sheets lưu trữ kết quả học sinh"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Mở Google Sheets</span>
              </a>
            )}

            {/* Refresh Results Button */}
            {onRefreshSubmissions && (
              <button
                type="button"
                onClick={handleRefresh}
                disabled={isRefreshing}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-teal-50 border border-teal-300 text-teal-800 text-xs font-black shadow-xs cursor-pointer transition-all disabled:opacity-60"
                title="Làm mới kết quả nộp bài từ Cloud Firestore và máy chủ"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-teal-600 ${isRefreshing ? 'animate-spin' : ''}`} />
                <span>{isRefreshing ? 'Đang tải...' : 'Làm mới kết quả'}</span>
              </button>
            )}

            {/* Google Sheets Setup / Test connection Button */}
            <button
              type="button"
              onClick={() => setIsSheetsSetupModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-xs font-bold shadow-xs cursor-pointer transition-all"
              title="Cấu hình Google Apps Script Web App, hướng dẫn từng bước và kiểm tra kết nối"
            >
              <Settings className="w-3.5 h-3.5 text-emerald-600" />
              <span>Cài đặt Sheets</span>
            </button>

            {/* Google Sheets Sync Button */}
            <button
              type="button"
              onClick={handleSyncGoogleSheets}
              disabled={isSyncingSheets}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-emerald-50 border border-emerald-400 text-emerald-800 text-xs font-black shadow-xs cursor-pointer disabled:opacity-50 transition-all"
              title="Đồng bộ kết quả chấm bài trực tiếp sang Google Sheets"
            >
              {isSyncingSheets ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              )}
              <span>{isSyncingSheets ? 'Đang đồng bộ...' : 'Đồng bộ Google Sheets'}</span>
            </button>

            {/* Excel .xlsx Export */}
            <button
              onClick={handleExportExcel}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-black shadow-xs cursor-pointer"
              title="Xuất bảng điểm ra file Excel (.xlsx) gồm 3 sheet chi tiết"
            >
              {exportSuccess ? <Check className="w-3.5 h-3.5 text-white" /> : <Download className="w-3.5 h-3.5" />}
              <span>{exportSuccess ? 'Đã xuất' : 'Xuất Excel (.xlsx)'}</span>
            </button>

            {/* Refresh class data button (SAFE: only refreshes, NEVER deletes student results) */}
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isRefreshing || !onRefreshSubmissions}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-teal-50 text-teal-800 border border-teal-200 text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50"
              title="Làm mới lại dữ liệu lớp hiện tại (không xóa bài nộp của học sinh)"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Làm mới lớp</span>
            </button>

            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              className="hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-bold shadow-xs cursor-pointer"
              title={isFullscreen ? 'Thu nhỏ cửa sổ' : 'Mở rộng toàn màn hình'}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>

            <button
              onClick={() => window.print()}
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-bold shadow-xs cursor-pointer"
              title="In bảng điểm tổng hợp"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500" />
              <span>In bảng</span>
            </button>

            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* NOTIFICATION BANNERS FOR GOOGLE SHEETS */}
        {noSubmissionsAlert && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 flex items-center justify-between text-xs text-amber-900 animate-in fade-in">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              <span className="font-semibold">{noSubmissionsAlert}</span>
            </div>
            <button
              type="button"
              onClick={() => setNoSubmissionsAlert(null)}
              className="p-1 hover:bg-amber-100 rounded-lg text-amber-700 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {sheetsSyncError && (
          <div className="bg-rose-50 border-b border-rose-200 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-rose-900 animate-in fade-in">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <div>
                <span className="font-bold">Lỗi đồng bộ Google Sheets: </span>
                <span>{sheetsSyncError}</span>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSyncGoogleSheets}
                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Đồng bộ lại</span>
              </button>
              <button
                type="button"
                onClick={() => setIsSheetsSetupModalOpen(true)}
                className="px-2.5 py-1 rounded-lg bg-white border border-rose-300 hover:bg-rose-100 text-rose-800 font-bold flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
              >
                <Settings className="w-3 h-3" />
                <span>Kiểm tra & Cài đặt</span>
              </button>
              <button
                type="button"
                onClick={() => setSheetsSyncError(null)}
                className="p-1 hover:bg-rose-100 rounded-lg text-rose-700 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {sheetsSyncResult?.syncedAt && (
          <div className="bg-emerald-50 border-b border-emerald-200 px-4 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-emerald-900 animate-in fade-in">
            <div className="flex items-center gap-2">
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                <strong>Đã đồng bộ {sheetsSyncResult.count ?? sheetsSyncResult.syncedCount} bài nộp</strong> sang Google Sheet <strong>{sheetsSyncResult.spreadsheetName || 'Bảng Điểm Tin Học'}</strong> lúc {new Date(sheetsSyncResult.syncedAt).toLocaleTimeString('vi-VN')}
                {sheetsSyncResult.inserted !== undefined && (
                  <span className="text-emerald-700 ml-1">
                    (Thêm mới: {sheetsSyncResult.inserted}, Cập nhật: {sheetsSyncResult.updated || 0})
                  </span>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {sheetsSyncResult.spreadsheetUrl && (
                <a
                  href={sheetsSyncResult.spreadsheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer transition-colors"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Mở Google Sheets</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => setSheetsSyncResult((prev) => prev ? { ...prev, syncedAt: undefined } : null)}
                className="p-1 hover:bg-emerald-100 rounded-lg text-emerald-700 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* UNIFIED VERTICAL SCROLL AREA (guarantees table + matrix + error detail are NEVER clipped or hidden) */}
        <div className="flex-1 min-h-0 overflow-y-auto">
        {/* 3-LEVEL HIERARCHY FILTER BAR: KHỐI -> LỚP -> BÀI HỌC */}
        <div className="bg-slate-50 border-b border-slate-200 px-3 py-2.5 sm:px-5 space-y-2">
          {/* LEVEL 1: CHỌN KHỐI LỚP (GRADE) */}
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-black uppercase text-slate-500 flex items-center gap-1">
                <GraduationCap className="w-3.5 h-3.5 text-teal-600" />
                <span>1. Khối:</span>
              </span>
              <div className="flex items-center gap-1">
                {(['Lớp 3', 'Lớp 4', 'Lớp 5'] as GradeLevel[]).map((grd) => (
                  <button
                    key={grd}
                    type="button"
                    onClick={() => {
                      handleGradeChange(grd);
                      setActiveStudentSubId(null);
                      setActiveQuestionId(null);
                    }}
                    className={`px-2.5 py-0.5 rounded-lg text-xs font-black transition-all cursor-pointer border ${
                      selectedGrade === grd
                        ? 'bg-teal-600 text-white border-teal-600 shadow-xs'
                        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    {grd}
                  </button>
                ))}
              </div>
            </div>
            <span className="text-[11px] text-teal-800 font-bold bg-teal-100/80 px-2 py-0.5 rounded-lg border border-teal-200">
              {selectedClass === 'all'
                ? `${stats.distinctStudents} HS • ${stats.totalAttempts} lượt`
                : `Lớp ${selectedClass}: ${stats.distinctStudents} HS • ${stats.totalAttempts} lượt`}
            </span>
          </div>

          {/* LEVEL 2: CHỌN LỚP HỌC (CLASS) */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] font-black uppercase text-slate-500 flex items-center gap-1 mr-0.5">
              <Users className="w-3.5 h-3.5 text-indigo-600" />
              <span>2. Lớp:</span>
            </span>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setSelectedClass('all');
                  setSelectedSubmission(null);
                  setActiveStudentSubId(null);
                  setActiveQuestionId(null);
                  setExpandedRowIds(new Set());
                }}
                className={`px-2.5 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                  selectedClass === 'all'
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                    : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                Tất cả lớp ({distinctStudentsInLesson} HS)
              </button>

              {availableClasses.map((cls) => {
                const subsInCls = worksheetScopedSubmissions.filter((s) =>
                  isClassMatch(s.className, cls)
                );
                const distinctCount = new Set(
                  subsInCls.map((s) =>
                    normalizeStudentKey(s.studentName, s.className, s.grade || selectedGrade)
                  )
                ).size;

                const isSelected = selectedClass === cls || (selectedClass !== 'all' && isClassMatch(selectedClass, cls));

                return (
                  <button
                    key={cls}
                    type="button"
                    onClick={() => {
                      setSelectedClass(cls);
                      setSelectedSubmission(null);
                      setActiveStudentSubId(null);
                      setActiveQuestionId(null);
                      setExpandedRowIds(new Set());
                    }}
                    className={`px-2.5 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer border flex items-center gap-1 ${
                      isSelected
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                        : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    <span>Lớp {cls}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono font-black ${
                        isSelected
                          ? 'bg-white/20 text-white'
                          : distinctCount > 0
                          ? 'bg-indigo-100 text-indigo-800'
                          : 'bg-slate-100 text-slate-400'
                      }`}
                      title={`${distinctCount} học sinh đã nộp (${subsInCls.length} lượt bài)`}
                    >
                      {distinctCount}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* LEVEL 3: CHỌN BÀI HỌC (LESSON) & MÃ PHIẾU */}
          <div className="flex items-center gap-2 flex-wrap pt-0.5">
            <span className="text-[11px] font-black uppercase text-slate-500 flex items-center gap-1 shrink-0">
              <BookOpen className="w-3.5 h-3.5 text-amber-600" />
              <span>3. Chọn Bài học:</span>
            </span>

            <select
              value={selectedLessonTitle}
              onChange={(e) => {
                const newTitle = e.target.value;
                setSelectedLessonTitle(newTitle);
                setSelectedWorksheetFilter('all');
                setSelectedSubmission(null);
                setActiveStudentSubId(null);
                setActiveQuestionId(null);
                setExpandedRowIds(new Set());
                if (newTitle !== 'all' && onSelectLesson) onSelectLesson(newTitle);
              }}
              className="flex-1 min-w-[240px] px-3 py-1.5 rounded-xl bg-white border border-slate-300 font-bold text-slate-900 focus:outline-hidden focus:border-teal-600 text-xs truncate cursor-pointer shadow-2xs"
            >
              <option value="all">
                Tất cả bài học của {selectedGrade} ({gradeSubmissions.length} lượt nộp)
              </option>
              {extraLessonTitles.length > 0 && (
                <optgroup label="📌 Bài học khác có bài nộp">
                  {extraLessonTitles.map((title) => (
                    <option key={title} value={title}>
                      {title}
                    </option>
                  ))}
                </optgroup>
              )}
              {currentGradeCurriculum.topics.map((tp) => (
                <optgroup key={tp.topicNumber} label={`${tp.icon} ${tp.title}`}>
                  {tp.lessons.map((ls) => (
                    <option key={ls.id} value={ls.fullDisplayTitle}>
                      {ls.fullDisplayTitle}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>

            {worksheetFilterOptions.length > 0 && (
              <select
                value={selectedWorksheetFilter}
                onChange={(e) => {
                  setSelectedWorksheetFilter(e.target.value);
                  setActiveStudentSubId(null);
                  setActiveQuestionId(null);
                }}
                className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 font-bold text-indigo-900 focus:outline-hidden focus:border-indigo-500 text-xs cursor-pointer shadow-2xs"
                title="Lọc theo mã phiếu học tập đã chia sẻ"
              >
                <option value="all">
                  Tất cả phiếu ({lessonSubmissions.length} lượt)
                </option>
                {worksheetFilterOptions.map((opt) => (
                  <option key={opt.worksheetId} value={opt.worksheetId}>
                    Phiếu {opt.shareCode ? `${opt.shareCode} ` : ''}({opt.worksheetId.slice(-6)}) • {opt.count} lượt
                  </option>
                ))}
              </select>
            )}

            <span className="text-[11px] text-teal-800 font-bold bg-teal-100/80 px-2 py-0.5 rounded-lg border border-teal-200">
              {selectedClass === 'all'
                ? `${stats.distinctStudents} HS • ${stats.totalAttempts} lượt`
                : `Lớp ${selectedClass}: ${stats.distinctStudents} HS • ${stats.totalAttempts} lượt`}
            </span>
          </div>

          {loadError && (
            <div className="mt-2 px-3 py-2.5 rounded-xl bg-rose-50 border border-rose-300 flex items-center justify-between gap-3 flex-wrap text-xs">
              <span className="text-rose-900 font-semibold flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{loadError}</span>
              </span>
              {onRefreshSubmissions && (
                <button
                  type="button"
                  onClick={handleRefresh}
                  disabled={isRefreshing || isLoading}
                  className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] transition-colors cursor-pointer shrink-0 disabled:opacity-60"
                >
                  Thử tải lại
                </button>
              )}
            </div>
          )}

          {!loadError && otherSubmissionsCount > 0 && (
            <div className="mt-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-3 flex-wrap text-xs">
              <span className="text-amber-900 font-medium">
                Có <strong>{otherSubmissionsCount}</strong> bài nộp học sinh ở khối lớp hoặc bài học khác đang bị ẩn bởi bộ lọc hiện tại.
              </span>
              <button
                type="button"
                onClick={() => {
                  const firstOther = otherSubmissions[0];
                  if (firstOther?.grade && firstOther.grade !== selectedGrade) {
                    setSelectedGrade(firstOther.grade);
                    setSelectedLessonTitle('all');
                  } else {
                    setSelectedLessonTitle('all');
                  }
                  setSelectedClass('all');
                  setSelectedWorksheetFilter('all');
                  setActiveStudentSubId(null);
                  setActiveQuestionId(null);
                }}
                className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] transition-colors cursor-pointer shrink-0"
              >
                Xem các bài nộp đó
              </button>
            </div>
          )}
        </div>

        {/* COMPACT SINGLE-ROW STATS STRIP */}
        {(() => {
          const totalWrongInScope = filteredSubmissions.reduce((acc, s) => {
            const qs = analyzeWsSub(s);
            const hasRealDetail = qs.some((q) => q.status !== 'insufficient_data');
            if (!hasRealDetail) return acc;
            return acc + qs.filter((q) => q.status === 'incorrect').length;
          }, 0);
          return (
            <div className="px-3 py-2 sm:px-5 bg-white border-b border-slate-200 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
              <div className="px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-600">HS đã nộp</span>
                <span className="text-base font-black text-slate-900">
                  {loadError && totalSubmissions === 0 ? '—' : stats.distinctStudents}
                </span>
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-teal-50/60 border border-teal-200 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-teal-800">Điểm TB</span>
                <span className="text-base font-black text-teal-700">
                  {loadError && totalSubmissions === 0 ? '—' : avgScoreDisplay}
                </span>
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-rose-50/60 border border-rose-200 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-rose-800">Tổng câu sai</span>
                <span className="text-base font-black text-rose-600">
                  {loadError && totalSubmissions === 0 ? '—' : totalWrongInScope}
                </span>
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-emerald-50/60 border border-emerald-200 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-emerald-800">Tốt (T)</span>
                <span className="text-base font-black text-emerald-700">
                  {loadError && totalSubmissions === 0 ? '—' : stats.goodCount}
                </span>
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-sky-50/60 border border-sky-200 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-sky-800">Đạt (H)</span>
                <span className="text-base font-black text-sky-700">
                  {loadError && totalSubmissions === 0 ? '—' : stats.passCount}
                </span>
              </div>
              <div className="px-3 py-1.5 rounded-xl bg-amber-50/60 border border-amber-200 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-amber-800">Cần cố gắng (C)</span>
                <span className="text-base font-black text-amber-700">
                  {loadError && totalSubmissions === 0 ? '—' : stats.needsEffortCount}
                </span>
              </div>
            </div>
          );
        })()}

        {/* MAIN BODY AREA (Flows directly after compact stats strip inside unified scroll!) */}
        <div className="p-3 sm:px-5 sm:py-4 space-y-4">
          {!selectedSubmission ? (
            <>
              {/* Compact search + status filter + explicit delete button */}
              <div className="flex items-center justify-between gap-2 flex-wrap no-print">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder={`Tìm học sinh trong ${selectedClass === 'all' ? selectedGrade : `Lớp ${selectedClass}`}...`}
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-medium focus:outline-hidden focus:border-teal-500"
                  />
                </div>
                <div className="flex items-center gap-1 bg-slate-100 p-0.5 rounded-xl text-[11px] font-bold text-slate-600">
                  <button
                    type="button"
                    onClick={() => setStatusFilter('all')}
                    className={`px-2.5 py-1 rounded-lg cursor-pointer ${statusFilter === 'all' ? 'bg-white text-teal-800 shadow-xs font-black' : 'hover:text-slate-900'}`}
                  >
                    Tất cả ({totalSubmissions})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('pending')}
                    className={`px-2.5 py-1 rounded-lg cursor-pointer ${statusFilter === 'pending' ? 'bg-white text-amber-800 shadow-xs font-black' : 'hover:text-slate-900'}`}
                  >
                    Chờ chấm ({pendingCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilter('graded')}
                    className={`px-2.5 py-1 rounded-lg cursor-pointer ${statusFilter === 'graded' ? 'bg-white text-emerald-800 shadow-xs font-black' : 'hover:text-slate-900'}`}
                  >
                    Đã chấm ({gradedCount})
                  </button>
                </div>
                {totalSubmissions > 0 && (
                  <button
                    type="button"
                    onClick={() => setIsClearAllConfirmOpen(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                    title="Xóa toàn bộ bài nộp của phiếu đang lọc (chỉ dùng khi kết thúc tiết học)"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Xóa bài nộp...</span>
                  </button>
                )}
              </div>

              {/* 1. ALWAYS-VISIBLE STUDENT ROSTER TABLE */}
              <div className="space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h3 className="text-sm font-black text-slate-900">
                    Danh sách học sinh đã nộp bài ({stats.distinctStudents} HS • {filteredSubmissions.length} lượt)
                  </h3>
                  <span className="text-[11px] text-slate-500">
                    Phạm vi: <strong className="text-slate-700">{filterScopeText}</strong>
                  </span>
                </div>

                <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs bg-white">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-black text-slate-600">
                          <th className="py-2.5 px-2.5 w-10 text-center">STT</th>
                          <th className="py-2.5 px-3 min-w-[160px]">Họ và tên</th>
                          <th className="py-2.5 px-2.5 w-16 text-center">Lớp</th>
                          <th className="py-2.5 px-2.5 w-20 text-center">Số máy</th>
                          <th className="py-2.5 px-2.5 text-center whitespace-nowrap">Số câu đã làm</th>
                          <th className="py-2.5 px-2.5 text-center whitespace-nowrap">Số câu đúng</th>
                          <th className="py-2.5 px-2.5 text-center whitespace-nowrap">Số câu sai</th>
                          <th className="py-2.5 px-2.5 text-center whitespace-nowrap">Số câu bỏ trống</th>
                          <th className="py-2.5 px-2.5 text-center w-20">Điểm</th>
                          <th className="py-2.5 px-3 text-center w-32 no-print">Xem bài làm</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredSubmissions.length === 0 ? (
                          <tr>
                            <td colSpan={10} className="text-center py-8 text-slate-500 text-xs">
                              {isLoading || isRefreshing ? (
                                <span className="inline-flex items-center gap-2 font-bold text-teal-700">
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                  <span>Đang tải kết quả bài nộp từ Cloud Firestore...</span>
                                </span>
                              ) : loadError ? (
                                <span className="text-rose-700 font-semibold">
                                  Không thể hiển thị danh sách do lỗi kết nối. Vui lòng nhấn &quot;Thử tải lại&quot; ở trên.
                                </span>
                              ) : (
                                <>
                                  Chưa có bài nộp nào cho{' '}
                                  <strong>{selectedClass === 'all' ? selectedGrade : `Lớp ${selectedClass}`}</strong>
                                  {selectedLessonTitle === 'all' ? '' : ` trong "${selectedLessonTitle}"`}.
                                </>
                              )}
                            </td>
                          </tr>
                        ) : (
                          filteredSubmissions.map((sub, sIdx) => {
                            const normClass = normalizeClassName(sub.className, selectedGrade);
                            const effScore = getWorksheetEffectiveScore(sub);
                            const analyzedQs = analyzeWsSub(sub);
                            const hasDetailedData =
                              analyzedQs.length > 0 && analyzedQs.some((q) => q.status !== 'insufficient_data');
                            const richCounts = getWorksheetCountsFromAnalyzed(sub, analyzedQs);
                            const currentActiveId = activeStudentSubId && filteredSubmissions.some((x) => x.id === activeStudentSubId)
                              ? activeStudentSubId
                              : filteredSubmissions[0]?.id;
                            const isSelected = sub.id === currentActiveId;
                            const studentKey = normalizeStudentKey(sub.studentName, sub.className, sub.grade || selectedGrade);
                            const studentAttempts = attemptsByStudent.get(studentKey) || [sub];
                            const attemptIdxFromOldest = studentAttempts.length - studentAttempts.findIndex((a) => a.id === sub.id);

                            const selectThisStudent = () => {
                              setActiveStudentSubId(sub.id);
                              const firstWrong = analyzedQs.find(
                                (q) => q.status === 'incorrect' || q.status === 'partial' || q.status === 'unanswered'
                              );
                              setActiveQuestionId(firstWrong?.id || analyzedQs[0]?.id || null);
                              window.setTimeout(() => {
                                document.getElementById('inline-student-detail-panel')?.scrollIntoView({
                                  behavior: 'smooth',
                                  block: 'nearest',
                                });
                              }, 60);
                            };

                            return (
                              <tr
                                key={sub.id}
                                onClick={selectThisStudent}
                                className={`cursor-pointer transition-colors ${
                                  isSelected ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                                }`}
                              >
                                <td className="py-2.5 px-2.5 text-center font-bold text-slate-500">{sIdx + 1}</td>
                                <td className="py-2.5 px-3">
                                  <div className="font-bold text-slate-900">{sub.studentName}</div>
                                  <div className="flex flex-wrap items-center gap-1 mt-0.5 text-[10px]">
                                    <span className="text-slate-400">{formatDateTimeVi(sub.submittedAt)}</span>
                                    {studentAttempts.length > 1 && (
                                      <span className="px-1.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold">
                                        Lần {attemptIdxFromOldest}/{studentAttempts.length}
                                      </span>
                                    )}
                                    {sub.remediationCompleted && (
                                      <span className="px-1.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">
                                        Đã sửa bài
                                      </span>
                                    )}
                                    {!hasDetailedData && (
                                      <span className="px-1.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                                        Bài nộp chưa có dữ liệu chi tiết từng câu
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-2.5 text-center font-semibold text-slate-700">{normClass}</td>
                                <td className="py-2.5 px-2.5 text-center font-mono font-bold text-indigo-700">
                                  {sub.computerNumber || '—'}
                                </td>
                                <td className="py-2.5 px-2.5 text-center font-mono font-semibold text-slate-700">
                                  {hasDetailedData ? `${richCounts.answered}/${richCounts.total}` : '—'}
                                </td>
                                <td className="py-2.5 px-2.5 text-center font-mono font-black text-emerald-700">
                                  {hasDetailedData ? richCounts.correct : '—'}
                                </td>
                                <td className="py-2.5 px-2.5 text-center font-mono font-black text-rose-600">
                                  {hasDetailedData ? richCounts.incorrect + richCounts.partial : '—'}
                                  {hasDetailedData && richCounts.partial > 0 && (
                                    <span className="text-[10px] text-orange-600 font-bold ml-1">({richCounts.partial} 1P)</span>
                                  )}
                                </td>
                                <td className="py-2.5 px-2.5 text-center font-mono font-bold text-slate-500">
                                  {hasDetailedData ? richCounts.unanswered : '—'}
                                </td>
                                <td className="py-2.5 px-2.5 text-center font-mono font-black text-slate-900">
                                  {effScore !== null ? `${effScore}/10` : '—'}
                                </td>
                                <td className="py-2.5 px-3 text-center no-print">
                                  <div className="flex items-center justify-center gap-1">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        selectThisStudent();
                                      }}
                                      className={`px-3 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                                        isSelected
                                          ? 'bg-slate-900 text-white border-slate-900'
                                          : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-100'
                                      }`}
                                    >
                                      Xem bài làm
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeleteSingle(sub);
                                      }}
                                      className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                      title="Xóa bài nộp này"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* 2. INLINE PER-QUESTION MATRIX & ERROR DETAIL CARD (immediately below roster!) */}
              {(() => {
                const activeSub =
                  (activeStudentSubId ? filteredSubmissions.find((s) => s.id === activeStudentSubId) : null) ||
                  filteredSubmissions[0] ||
                  null;
                if (!activeSub) return null;
                const meta = getWorksheetStudentMeta(activeSub);
                const analyzedQs = analyzeWsSub(activeSub);
                const hasDetailedData =
                  analyzedQs.length > 0 && analyzedQs.some((q) => q.status !== 'insufficient_data');
                const effScore = getWorksheetEffectiveScore(activeSub);
                const savedSnapshotList = Object.values(activeSub.questionSnapshots || {});
                const reference = sourceWorksheets[activeSub.worksheetId] || (activeSub.worksheetId === worksheet.id ? worksheet.exercises : undefined);
                const exactReference = reference && reference.length === analyzedQs.length && reference.every(ex => analyzedQs.some(q => q.id === ex.id));
                const reliableOrder = savedSnapshotList.length === analyzedQs.length && savedSnapshotList.every(q => Number.isInteger(q.orderIndex));
                return (
                  <>
                  {!reliableOrder && !exactReference && <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2">Bài nộp cũ chưa lưu thứ tự gốc của câu hỏi. Giáo viên hãy đối chiếu theo nội dung câu hỏi, không chỉ theo số thứ tự.</div>}
                  <InlineStudentQuestionPanel
                    studentName={activeSub.studentName}
                    className={meta.className}
                    computerNumber={meta.computerNumber}
                    lessonTitle={activeSub.lessonTitle}
                    submittedAt={activeSub.submittedAt}
                    timeSpentSeconds={activeSub.timeSpentSeconds}
                    scoreLabel={effScore !== null ? `${effScore}/10` : 'Chờ chấm'}
                    questions={analyzedQs}
                    selectedQuestionId={activeQuestionId}
                    onSelectQuestionId={(qid) => setActiveQuestionId(qid)}
                    hasDetailedQuestionData={hasDetailedData}
                    remediationCompleted={Boolean(activeSub.remediationCompleted)}
                    teacherComment={activeSub.teacherComment}
                    onOpenFullInspector={() =>
                      setInspectTarget({ subId: activeSub.id, questionId: activeQuestionId })
                    }
                    onOpenManualGrading={() => setSelectedSubmission(activeSub)}
                  />
                  </>
                );
              })()}

              {/* 3. OPTIONAL CLASS-WIDE ANALYTICS (Collapsed by default so primary view matches screenshot!) */}
              <div className="pt-2 border-t border-slate-200 space-y-3 no-print">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-black uppercase text-slate-500">Mở rộng phân tích cả lớp:</span>
                  <button
                    type="button"
                    onClick={() => setExtraPanel((p) => (p === 'matrix' ? 'none' : 'matrix'))}
                    className={`px-3 py-1 rounded-xl border text-xs font-bold cursor-pointer flex items-center gap-1.5 ${
                      extraPanel === 'matrix' ? 'bg-teal-700 text-white border-teal-700' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <Grid3X3 className="w-3.5 h-3.5" />
                    <span>Ma trận cả lớp ({wsMatrix.columns.length} câu)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setExtraPanel((p) => (p === 'analytics' ? 'none' : 'analytics'))}
                    className={`px-3 py-1 rounded-xl border text-xs font-bold cursor-pointer flex items-center gap-1.5 ${
                      extraPanel === 'analytics' ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <BarChart3 className="w-3.5 h-3.5" />
                    <span>Phân tích kiến thức cần củng cố</span>
                  </button>
                  {selectedClass === 'all' && (
                    <button
                      type="button"
                      onClick={() => setExtraPanel((p) => (p === 'compare' ? 'none' : 'compare'))}
                      className={`px-3 py-1 rounded-xl border text-xs font-bold cursor-pointer flex items-center gap-1.5 ${
                        extraPanel === 'compare' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>So sánh các lớp {selectedGrade}</span>
                    </button>
                  )}
                </div>

                {extraPanel === 'matrix' && (
                  <ResultMatrixView
                    matrix={wsMatrix}
                    onSelectCell={(recordId, questionId) => {
                      setActiveStudentSubId(recordId);
                      setActiveQuestionId(questionId);
                      document.getElementById('inline-student-detail-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }}
                    onSelectRecord={(recordId) => {
                      setActiveStudentSubId(recordId);
                      setActiveQuestionId(null);
                      document.getElementById('inline-student-detail-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    }}
                  />
                )}

                {extraPanel === 'analytics' && (
                  <WeakKnowledgeSection
                    report={wsReport}
                    onSelectStudentKey={(studentKey) => {
                      const target = filteredSubmissions.find((s) => getWorksheetStudentMeta(s).studentKey === studentKey);
                      if (target) {
                        setActiveStudentSubId(target.id);
                        setActiveQuestionId(null);
                        document.getElementById('inline-student-detail-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                      }
                    }}
                  />
                )}

                {extraPanel === 'compare' && selectedClass === 'all' && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                    {classBreakdowns.map((cb) => (
                      <div
                        key={cb.className}
                        onClick={() => {
                          setSelectedClass(cb.className);
                          setActiveStudentSubId(null);
                          setActiveQuestionId(null);
                          setExtraPanel('none');
                        }}
                        className="p-2.5 rounded-xl bg-indigo-50/50 border border-indigo-200 hover:border-indigo-500 cursor-pointer text-xs"
                      >
                        <div className="flex justify-between items-center">
                          <span className="font-black text-indigo-950">Lớp {cb.className}</span>
                          <span className="px-1.5 rounded bg-indigo-100 font-mono font-bold text-[10px] text-indigo-800">
                            {cb.distinctStudents} HS
                          </span>
                        </div>
                        <div className="flex justify-between items-center mt-1 text-[11px]">
                          <span className="text-slate-500">Điểm TB:</span>
                          <span className="font-bold text-teal-700">{cb.avg === '—' ? '—' : `${cb.avg} đ`}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

            </>
          ) : (() => {
            /* 3. STUDENT DETAILED REVIEW & GRADING VIEW (works accurately across ALL worksheets & attempts!) */
            const isSameWs = selectedSubmission.worksheetId === worksheet.id;
            const reviewRows = buildWorksheetReviewRows(
              selectedSubmission,
              isSameWs ? worksheet.exercises : undefined
            );
            const improvementNotes = buildImprovementSuggestions(reviewRows);
            const counts = deriveWorksheetQuestionCounts(
              selectedSubmission,
              isSameWs ? worksheet.exercises : undefined
            );
            const studentKey = normalizeStudentKey(
              selectedSubmission.studentName,
              selectedSubmission.className,
              selectedSubmission.grade || selectedGrade
            );
            const studentAttempts = attemptsByStudent.get(studentKey) || [selectedSubmission];

            return (
              <div className="space-y-5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <button
                    onClick={() => setSelectedSubmission(null)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-teal-700 hover:text-teal-900 cursor-pointer"
                  >
                    <span>← Quay lại bảng tổng hợp {selectedGrade} • {selectedClass === 'all' ? 'Tất cả lớp' : `Lớp ${selectedClass}`}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPrintSlipSubmission(selectedSubmission)}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-teal-700" />
                    <span>In phiếu nhận xét cá nhân</span>
                  </button>
                </div>

                {/* Multi-attempt switcher if student submitted more than once */}
                {studentAttempts.length > 1 && (
                  <div className="p-3 rounded-2xl bg-indigo-50/70 border border-indigo-200 flex items-center gap-2 flex-wrap text-xs">
                    <span className="font-black text-indigo-900">Lịch sử làm bài ({studentAttempts.length} lượt):</span>
                    {studentAttempts.map((att, aIdx) => {
                      const attNum = studentAttempts.length - aIdx;
                      const attScore = getWorksheetEffectiveScore(att);
                      return (
                        <button
                          key={att.id}
                          type="button"
                          onClick={() => setSelectedSubmission(att)}
                          className={`px-2.5 py-1 rounded-lg font-bold border cursor-pointer transition-colors ${
                            att.id === selectedSubmission.id
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-indigo-900 border-indigo-200 hover:bg-indigo-100'
                          }`}
                        >
                          Lần {attNum} • {formatDateTimeVi(att.submittedAt)} • {attScore !== null ? `${attScore}/10` : 'Chờ chấm'}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Student Header Card */}
                <div className="p-5 rounded-3xl bg-linear-to-r from-teal-50 via-emerald-50 to-indigo-50 border border-teal-200/80 flex justify-between items-center flex-wrap gap-3">
                  <div>
                    <span className="text-[10px] font-black uppercase text-teal-800 tracking-wider">
                      {selectedSubmission.grade || selectedGrade} • {selectedSubmission.lessonTitle || selectedLessonTitle}
                      {!isSameWs && selectedSubmission.worksheetShareCode ? ` • Phiếu ${selectedSubmission.worksheetShareCode}` : ''}
                    </span>
                    <h3 className="text-lg font-black text-slate-900 mt-0.5">
                      Học sinh: {selectedSubmission.studentName}
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      Lớp: <span className="font-bold">{normalizeClassName(selectedSubmission.className, selectedGrade)}</span> • Máy:{' '}
                      <span className="font-bold">{selectedSubmission.computerNumber || '—'}</span> • TG:{' '}
                      <span className="font-bold">{formatDurationVi(selectedSubmission.timeSpentSeconds)}</span> • Nộp lúc:{' '}
                      {formatDateTimeVi(selectedSubmission.submittedAt)}
                    </p>
                    <p className="text-xs font-bold text-slate-700 mt-1">
                      Hoàn thành: {counts.completed}/{counts.total || counts.completed} câu • Đúng: <span className="text-emerald-700">{counts.correct}</span> • Sai: <span className="text-rose-700">{counts.incorrect}</span> • Chưa trả lời: <span className="text-slate-500">{counts.unanswered}</span>
                    </p>
                  </div>

                  <div className="text-right">
                    <span className="text-xs font-bold text-slate-500 block">Tổng điểm bài làm</span>
                    <span className="text-2xl font-black text-teal-800">{totalScoreInput} / 10 đ</span>
                  </div>
                </div>

                {/* Improvement Notes */}
                {improvementNotes.length > 0 && (
                  <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 text-xs space-y-1">
                    <span className="font-black text-amber-900 uppercase block">Gợi ý nhận xét & kiến thức cần cải thiện:</span>
                    <ul className="list-disc pl-5 space-y-0.5 text-slate-800">
                      {improvementNotes.map((note, idx) => (
                        <li key={idx}>{note}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Per-question detailed review + teacher scoring */}
                <div className="space-y-4">
                  <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center justify-between">
                    <span>CHI TIẾT TOÀN BỘ CÂU HỎI & CHẤM ĐIỂM ({reviewRows.length} câu):</span>
                    <span className="text-[11px] font-normal text-slate-500">
                      {isSameWs
                        ? 'Thầy/Cô có thể điều chỉnh điểm riêng cho từng câu bên dưới'
                        : 'Phiếu học tập khác bài đang mở — dữ liệu hiển thị trực tiếp từ bài nộp đã lưu'}
                    </span>
                  </h4>

                  {reviewRows.length === 0 ? (
                    <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-500 text-center">
                      Bài nộp này chưa lưu chi tiết từng câu hỏi.
                    </div>
                  ) : (
                    reviewRows.map((row) => {
                      const exScoreData = exerciseScoresInput[row.id] || {
                        score: row.scoreEarned ?? 0,
                        maxScore: row.maxScore ?? 1,
                        title: row.title,
                      };

                      return (
                        <div
                          key={row.id}
                          className={`p-4 rounded-3xl bg-white border space-y-2.5 shadow-2xs ${
                            row.isCorrect === true
                              ? 'border-emerald-200'
                              : row.isCorrect === false
                              ? 'border-rose-200'
                              : 'border-slate-200'
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                            <div className="flex items-start gap-2.5">
                              <span
                                className={`w-6 h-6 rounded-lg text-white font-black text-xs flex items-center justify-center shrink-0 ${
                                  row.isCorrect === true
                                    ? 'bg-emerald-600'
                                    : row.isCorrect === false
                                    ? 'bg-rose-600'
                                    : 'bg-teal-600'
                                }`}
                              >
                                {row.index}
                              </span>
                              <div>
                                <h5 className="font-black text-slate-900 text-sm">{row.title}</h5>
                                <span
                                  className={`text-[10px] font-bold ${
                                    row.isCorrect === true
                                      ? 'text-emerald-700'
                                      : row.isCorrect === false
                                      ? 'text-rose-700'
                                      : !row.isAnswered
                                      ? 'text-slate-500'
                                      : 'text-amber-700'
                                  }`}
                                >
                                  {row.isCorrect === true
                                    ? '✓ Trả lời đúng'
                                    : row.isCorrect === false
                                    ? '✗ Trả lời chưa đúng'
                                    : !row.isAnswered
                                    ? '○ Chưa trả lời'
                                    : 'Chờ giáo viên chấm'}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 bg-slate-50 p-1.5 rounded-2xl border border-slate-200">
                              <label className="text-xs font-bold text-slate-700">Điểm:</label>
                              <input
                                type="number"
                                min="0"
                                max={exScoreData.maxScore}
                                step="0.1"
                                value={exScoreData.score}
                                onChange={(e) => handleExerciseScoreChange(row.id, Number(e.target.value))}
                                className="w-16 px-2 py-1 rounded-lg bg-white border border-slate-300 font-black text-center text-teal-800 text-xs"
                              />
                              <span className="text-xs font-bold text-slate-500">/ {exScoreData.maxScore} đ</span>
                              <button
                                type="button"
                                onClick={() => handleExerciseScoreChange(row.id, exScoreData.maxScore)}
                                className="px-2 py-1 rounded-md bg-emerald-100 hover:bg-emerald-200 text-emerald-800 font-bold text-[10px] cursor-pointer"
                              >
                                Tối đa
                              </button>
                            </div>
                          </div>

                          {row.prompt && (
                            <div className="text-xs text-slate-700 bg-slate-50 p-2.5 rounded-xl border border-slate-100 whitespace-pre-line">
                              {row.prompt}
                            </div>
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            <div className="p-2.5 rounded-xl bg-teal-50/60 border border-teal-200">
                              <span className="font-bold text-teal-900 block mb-0.5">✏️ Câu trả lời của học sinh:</span>
                              <p className="text-slate-800 font-medium whitespace-pre-line">
                                {row.studentAnswer || '(Chưa trả lời)'}
                              </p>
                            </div>

                            {row.correctAnswer && (
                              <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200">
                                <span className="font-bold text-amber-900 block mb-0.5">🎯 Đáp án đúng:</span>
                                <p className="text-slate-800 font-medium whitespace-pre-line">{row.correctAnswer}</p>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* OVERALL TEACHER EVALUATION & CIRCULAR 27 FEEDBACK FORM */}
                <div className="p-6 rounded-3xl bg-linear-to-r from-emerald-50/70 via-teal-50/70 to-indigo-50/70 border-2 border-teal-300 shadow-sm space-y-4">
                  <div className="flex items-center gap-2">
                    <Award className="w-5 h-5 text-teal-700" />
                    <h4 className="font-black text-sm text-slate-900 uppercase">
                      TỔNG HỢP & LỜI NHẬN XÉT CỦA GIÁO VIÊN (THÔNG TƯ 27)
                    </h4>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5">Tổng điểm chung bài học:</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="0"
                          max="10"
                          step="0.5"
                          value={totalScoreInput}
                          onChange={(e) => setTotalScoreInput(Number(e.target.value))}
                          className="w-24 px-3 py-2 rounded-xl bg-white border border-slate-300 text-base font-black text-center text-teal-800"
                        />
                        <div className="flex items-center gap-1 flex-wrap">
                          {[10, 9.5, 9, 8.5, 8].map((sc) => (
                            <button
                              key={sc}
                              type="button"
                              onClick={() => setTotalScoreInput(sc)}
                              className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-white hover:bg-teal-50 border border-slate-200 text-slate-700 cursor-pointer"
                            >
                              {sc}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5">
                        Xếp loại đánh giá theo Thông tư 27:
                      </label>
                      <div className="flex items-center gap-2 flex-wrap">
                        {[
                          { stars: 3 as const, label: '⭐⭐⭐ Hoàn thành Tốt' },
                          { stars: 2 as const, label: '⭐⭐ Đạt' },
                          { stars: 1 as const, label: '⭐ Cần cố gắng' },
                        ].map((item) => (
                          <button
                            key={item.stars}
                            type="button"
                            onClick={() => setStarsInput(item.stars)}
                            className={`px-3 py-2 rounded-xl text-xs font-black transition-all cursor-pointer border ${
                              starsInput === item.stars
                                ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Lời nhận xét & động viên sư phạm của Thầy Nguyễn Ân Nhân:
                    </label>
                    <textarea
                      rows={2}
                      value={commentInput}
                      onChange={(e) => setCommentInput(e.target.value)}
                      placeholder="Nhập nhận xét hoặc chọn gợi ý bên dưới..."
                      className="w-full p-3 rounded-2xl bg-white border border-slate-300 text-xs sm:text-sm font-medium text-slate-800 focus:outline-hidden focus:border-teal-600"
                    />
                    <div className="flex items-center gap-1.5 flex-wrap pt-2">
                      <span className="text-[10px] font-bold text-slate-500">Gợi ý nhận xét:</span>
                      {quickComments.map((qc, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => setCommentInput(qc)}
                          className="px-2.5 py-1 rounded-lg text-[10px] font-medium bg-white hover:bg-teal-50 border border-slate-200 text-slate-700 truncate max-w-xs cursor-pointer"
                          title={qc}
                        >
                          {qc}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pt-2 flex justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedSubmission(null)}
                      className="px-4 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all cursor-pointer"
                    >
                      Hủy bỏ
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveGrading}
                      className="px-6 py-2.5 rounded-2xl bg-linear-to-r from-teal-600 to-emerald-600 hover:from-teal-700 hover:to-emerald-700 text-white text-xs sm:text-sm font-black shadow-md shadow-teal-500/20 transition-all hover:scale-102 cursor-pointer flex items-center gap-1.5"
                    >
                      {savedSuccess ? (
                        <>
                          <Check className="w-4 h-4" />
                          <span>Đã lưu đánh giá cho học sinh!</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-4 h-4 text-amber-200" />
                          <span>LƯU ĐÁNH GIÁ HỌC SINH</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
        </div>
      </div>

      {/* 4. MODAL IN PHIẾU ĐÁNH GIÁ CÁ NHÂN RIÊNG CHO HỌC SINH (PRINT EVALUATION SLIP) */}
      {printSlipSubmission && (
        <div className="fixed inset-0 z-60 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto font-sans">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 sm:p-8 shadow-2xl border border-slate-300 space-y-6 relative print:p-0 print:border-none print:shadow-none">
            {/* Action Bar (Hidden when printing) */}
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 no-print">
              <span className="text-xs font-black uppercase text-teal-800 flex items-center gap-1.5">
                <Printer className="w-4 h-4" />
                <span>PHIẾU ĐÁNH GIÁ CÁ NHÂN (CHUẨN THÔNG TƯ 27)</span>
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => window.print()}
                  className="px-4 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs cursor-pointer flex items-center gap-1.5 shadow-xs"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>In phiếu ngay</span>
                </button>
                <button
                  onClick={() => setPrintSlipSubmission(null)}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Printable Evaluation Slip Body */}
            <div className="p-6 rounded-2xl border-2 border-slate-800 bg-white space-y-5 print:border-none print:p-0">
              {/* Slip Header */}
              <div className="flex justify-between items-start border-b border-slate-400 pb-4 text-xs">
                <div className="flex items-center gap-3">
                  <img
                    src="/assets/logo-lac-long-quan.png"
                    alt="Logo Trường TH Lạc Long Quân"
                    className="w-12 h-12 object-contain rounded-full border border-slate-400 bg-white p-0.5 shrink-0 shadow-2xs"
                  />
                  <div>
                    <p className="font-bold text-slate-600 uppercase">PHÒNG GD&ĐT QUẬN / HUYỆN</p>
                    <p className="font-black text-slate-900 text-sm uppercase">
                      {worksheet.schoolName || 'TRƯỜNG TIỂU HỌC LẠC LONG QUÂN'}
                    </p>
                    <p className="text-teal-800 font-bold mt-0.5">Tổ Chuyên môn: Tin học Tiểu học</p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="font-bold text-slate-800 uppercase">NĂM HỌC {getSchoolYear(worksheet.createdAt)}</p>
                  <p className="text-[11px] text-slate-500 italic">Theo Thông tư 27/2020/TT-BGDĐT</p>
                </div>
              </div>

              {/* Slip Title */}
              <div className="text-center space-y-1">
                <h3 className="text-base sm:text-lg font-black text-slate-900 uppercase tracking-tight">
                  PHIẾU ĐÁNH GIÁ KẾT QUẢ HỌC TẬP TIN HỌC
                </h3>
                <p className="text-xs font-bold text-teal-800 uppercase">
                  BÀI DẠY: {printSlipSubmission.lessonTitle || selectedLessonTitle} ({printSlipSubmission.grade || selectedGrade})
                </p>
              </div>

              {/* Student Info Box */}
              <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded-xl border border-slate-200">
                <p>
                  <span className="font-bold text-slate-500">Họ và tên:</span>{' '}
                  <strong className="text-slate-900 text-sm">{printSlipSubmission.studentName}</strong>
                </p>
                <p>
                  <span className="font-bold text-slate-500">Khối & Lớp:</span>{' '}
                  <strong className="text-slate-900">
                    {printSlipSubmission.grade || selectedGrade} • Lớp {normalizeClassName(printSlipSubmission.className, selectedGrade)}
                  </strong>
                </p>
                <p>
                  <span className="font-bold text-slate-500">Máy tính số:</span>{' '}
                  <strong className="text-indigo-800">{printSlipSubmission.computerNumber || '—'}</strong>
                </p>
                <p>
                  <span className="font-bold text-slate-500">Ngày giờ nộp:</span>{' '}
                  <strong>{formatDateTimeVi(printSlipSubmission.submittedAt)}</strong>
                </p>
              </div>

              {/* Detailed Exercise Scores Table (uses exact submission data across worksheets) */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-black uppercase text-slate-700 block">
                  KẾT QUẢ CHI TIẾT TỪNG BÀI TẬP:
                </span>
                <table className="w-full border-collapse border border-slate-300 text-xs">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700 font-bold">
                      <th className="border border-slate-300 p-2 text-center w-12">STT</th>
                      <th className="border border-slate-300 p-2 text-left">Nội dung bài tập</th>
                      <th className="border border-slate-300 p-2 text-center w-28">Điểm đạt</th>
                      <th className="border border-slate-300 p-2 text-center w-32">Đánh giá</th>
                    </tr>
                  </thead>
                  <tbody>
                    {buildWorksheetReviewRows(
                      printSlipSubmission,
                      printSlipSubmission.worksheetId === worksheet.id ? worksheet.exercises : undefined
                    ).map((row) => (
                      <tr key={row.id}>
                        <td className="border border-slate-300 p-2 text-center font-bold">{row.index}</td>
                        <td className="border border-slate-300 p-2 font-medium">
                          {row.title}
                          {row.studentAnswer && (
                            <span className="block text-[10px] text-slate-500">Trả lời: {row.studentAnswer}</span>
                          )}
                        </td>
                        <td className="border border-slate-300 p-2 text-center font-bold font-mono text-teal-800">
                          {row.scoreEarned !== null ? `${row.scoreEarned}` : '—'} / {row.maxScore ?? '—'} đ
                        </td>
                        <td className="border border-slate-300 p-2 text-center font-bold text-[11px] text-emerald-700">
                          {row.isCorrect === true
                            ? '✓ Đúng'
                            : row.isCorrect === false
                            ? '✗ Chưa đúng'
                            : !row.isAnswered
                            ? 'Chưa trả lời'
                            : 'Chờ chấm'}
                        </td>
                      </tr>
                    ))}

                    <tr className="bg-slate-50 font-black">
                      <td colSpan={2} className="border border-slate-300 p-2 text-right uppercase">
                        TỔNG ĐIỂM TOÀN BÀI:
                      </td>
                      <td className="border border-slate-300 p-2 text-center font-mono text-sm text-teal-900">
                        {getWorksheetEffectiveScore(printSlipSubmission) ?? 'Chờ chấm'} {getWorksheetEffectiveScore(printSlipSubmission) !== null ? '/ 10 đ' : ''}
                      </td>
                      <td className="border border-slate-300 p-2 text-center text-amber-700">
                        {getWorksheetTT27Evaluation(printSlipSubmission).label}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Teacher Pedagogical Comment Box */}
              <div className="p-3.5 rounded-xl border border-slate-300 bg-amber-50/40 space-y-1 text-xs">
                <span className="font-black text-slate-800 block uppercase">
                  NHẬN XÉT CỦA GIÁO VIÊN BỘ MÔN (THẦY NGUYỄN ÂN NHÂN):
                </span>
                <p className="font-semibold text-slate-800 italic leading-relaxed">
                  "{printSlipSubmission.teacherComment ||
                    'Em nắm chắc kiến thức bài học, thao tác máy tính nhanh nhẹn, gõ phím đúng tư thế. Khen ngợi em!'}"
                </p>
              </div>

              {/* Signatures */}
              <div className="grid grid-cols-2 gap-4 pt-4 text-xs text-center">
                <div>
                  <p className="font-bold text-slate-700 uppercase">Ý KIẾN / CHỮ KÝ PHỤ HUYNH</p>
                  <p className="text-[11px] text-slate-400 italic mt-0.5">(Ký và ghi rõ họ tên)</p>
                  <div className="h-16"></div>
                </div>

                <div>
                  <p className="font-bold text-slate-700 uppercase">GIÁO VIÊN BỘ MÔN TIN HỌC</p>
                  <p className="text-[11px] text-slate-400 italic mt-0.5">(Ký và ghi rõ họ tên)</p>
                  <div className="h-12"></div>
                  <p className="font-black text-slate-900 text-sm uppercase">Nguyễn Ân Nhân</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal: Delete Single Submission */}
      {subToDelete && (
        <div className="fixed inset-0 z-70 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 font-sans">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4 animate-in zoom-in-95 duration-150">
            <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>
            <div className="text-center space-y-1">
              <h3 className="text-base font-black text-slate-900">
                Xác nhận xóa kết quả bài làm?
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Thầy/Cô có chắc chắn muốn xóa bài nộp của học sinh{' '}
                <strong className="text-slate-900">{subToDelete.studentName}</strong> (Lớp {normalizeClassName(subToDelete.className, selectedGrade)}, {subToDelete.computerNumber}) không? Dữ liệu này sẽ được xóa vĩnh viễn khỏi hệ thống.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                onClick={() => setSubToDelete(null)}
                className="flex-1 py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer transition-colors"
              >
                Hủy bỏ
              </button>
              <button
                onClick={confirmDeleteSingle}
                className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs cursor-pointer transition-colors shadow-sm"
              >
                Xác nhận xóa
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal: Explicitly Delete All Submissions */}
      {isClearAllConfirmOpen && (
        <div className="fixed inset-0 z-70 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 font-sans">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4 animate-in zoom-in-95 duration-150">
            <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center mx-auto">
              <Trash2 className="w-6 h-6" />
            </div>
            <div className="text-center space-y-1">
              <h3 className="text-base font-black text-slate-900">
                Xóa toàn bộ bài nộp của phiếu học tập này?
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Hành động này sẽ <strong>xóa vĩnh viễn</strong> các bài nộp đang hiển thị. Không thể hoàn tác — Thầy/Cô nên xuất file Excel 3 sheet hoặc đồng bộ Google Sheets trước khi xóa.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                onClick={() => setIsClearAllConfirmOpen(false)}
                className="flex-1 py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer transition-colors"
              >
                Hủy bỏ &amp; giữ dữ liệu
              </button>
              <button
                onClick={confirmClearAll}
                className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs cursor-pointer transition-colors shadow-sm"
              >
                Xác nhận xóa
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detailed Wrong-Answer Inspector (11 items + Notes + Remediation + Retry Comparison) */}
      {inspectTarget && (() => {
        const sub =
          initialSubmissions.find((s) => s.id === inspectTarget.subId) ||
          filteredSubmissions.find((s) => s.id === inspectTarget.subId);
        if (!sub) return null;
        const meta = getWorksheetStudentMeta(sub);
        const attempts = attemptsByStudent.get(meta.studentKey) || [sub];
        const sortedChronological = [...attempts].sort(
          (a, b) => new Date(a.submittedAt || 0).getTime() - new Date(b.submittedAt || 0).getTime()
        );
        const attemptOptions = sortedChronological.map((att, idx) => {
          const sc = getWorksheetEffectiveScore(att);
          return {
            id: att.id,
            label: `Lần ${idx + 1}`,
            timestamp: att.submittedAt || '',
            scoreLabel: sc !== null ? `${sc}/10` : 'Chờ chấm',
          };
        });
        const comparison =
          sortedChronological.length >= 2
            ? compareAttempts(
                sortedChronological[0],
                sortedChronological[sortedChronological.length - 1],
                analyzeWsSub,
                getWorksheetEffectiveScore,
                (a) => a.id,
                (a) => a.submittedAt || ''
              )
            : null;
        const analyzedQs = analyzeWsSub(sub);
        const effScore = getWorksheetEffectiveScore(sub);

        return (
          <DetailedAttemptInspector
            isOpen={true}
            onClose={() => setInspectTarget(null)}
            title="Chi tiết bài làm"
            subtitle={sub.lessonTitle || ''}
            studentName={sub.studentName}
            className={meta.className}
            computerNumber={meta.computerNumber}
            submittedAt={sub.submittedAt}
            timeSpentSeconds={sub.timeSpentSeconds}
            scoreLabel={effScore !== null ? `${effScore}/10 điểm` : 'Chờ chấm'}
            questions={analyzedQs}
            initialQuestionId={inspectTarget.questionId}
            teacherComment={sub.teacherComment || ''}
            questionNotes={sub.questionNotes || {}}
            remediationCompleted={Boolean(sub.remediationCompleted)}
            remediationAt={sub.remediationAt}
            onSaveFeedback={async (payload) => {
              await onUpdateSubmission(sub.id, {
                teacherComment: payload.teacherComment,
                questionNotes: payload.questionNotes,
                remediationCompleted: payload.remediationCompleted,
                remediationAt: payload.remediationCompleted
                  ? sub.remediationAt || new Date().toISOString()
                  : undefined,
                teacherReviewedAt: new Date().toISOString(),
              });
            }}
            attemptOptions={attemptOptions}
            activeAttemptId={sub.id}
            onSelectAttempt={(attemptId) => setInspectTarget({ subId: attemptId, questionId: null })}
            comparison={comparison}
          />
        );
      })()}

      {/* Google Sheets Setup Modal */}
      <GoogleSheetsSetupModal
        isOpen={isSheetsSetupModalOpen}
        onClose={() => setIsSheetsSetupModalOpen(false)}
        worksheetId={worksheet.id}
        onConnectionSuccess={(cfg) => {
          setSheetsConfigState((prev) => ({ ...prev, ...cfg }));
          if (cfg.spreadsheetUrl) {
            setSheetsSyncResult((prev) => ({
              ...prev,
              spreadsheetUrl: cfg.spreadsheetUrl,
              spreadsheetName: cfg.spreadsheetName,
              count: prev?.count || filteredSubmissions.length,
            }));
          }
          if (filteredSubmissions.length > 0) {
            handleSyncGoogleSheets();
          }
        }}
      />
    </div>
  );
};
