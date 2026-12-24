import React from 'react';
import {
  X,
  Trophy,
  Search,
  Printer,
  Clock,
  Sparkles,
  Users,
  CheckCircle,
  XCircle,
  BarChart3,
  Trash2,
  RefreshCw,
  BookOpen,
  Download,
  Check,
  FileSpreadsheet,
  Settings,
  Loader2,
  AlertCircle,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Radio,
  GraduationCap,
  Gamepad2,
  Maximize2,
  Minimize2,
  ClipboardCheck,
  Grid3X3,
} from 'lucide-react';
import { GameItem, GradeLevel, StudentGameSession } from '../../types';
import { getCurriculumByGrade } from '../../data/curriculumData';
import {
  getStandardClassesForGrade,
  normalizeClassName,
  isClassMatch,
  isLessonMatch,
} from '../../utils/classUtils';
import {
  ActiveFilterMeta,
  buildImprovementSuggestions,
  computeGameStats,
  deriveGameQuestionCounts,
  DetailedQuestionReviewRow,
  formatDateTimeVi,
  formatDurationVi,
  formatFilterScopeLabel,
  getGameTT27Evaluation,
  groupAttemptsByStudent,
  isGradeMatchStrict,
  normalizeStudentKey,
} from '../../utils/assessmentUtils';
import { exportGameSessionsToExcel } from '../../utils/excelExporter';
import {
  getSheetsConfig,
  syncGameSessionsToGoogleSheets,
} from '../../services/googleSheetsSync';
import { markGameSessionsSheetsStatusInCloud } from '../../services/firestoreSyncService';
import { GoogleSheetsSetupModal } from './GoogleSheetsSetupModal';
import { getGameDataBucket, getGameTypeMeta } from '../../utils/gameMeta';
import {
  DetailedAttemptInspector,
  ResultMatrixView,
  WeakKnowledgeSection,
} from './AssessmentInsightsPanel';
import {
  analyzeGameSession,
  buildResultMatrix,
  buildWeakKnowledgeReport,
  compareAttempts,
  getGameStudentMeta,
  NormalizedAssessmentQuestion,
} from '../../utils/assessmentAnalytics';

interface GameEvaluationModalProps {
  isOpen: boolean;
  onClose: () => void;
  game: GameItem;
  initialSessions: StudentGameSession[];
  onClearSessions: (targetGameId?: string) => void;
  onDeleteSession?: (sessionId: string, targetGameId?: string) => void;
  onUpdateSession?: (
    sessionId: string,
    updates: Partial<StudentGameSession>,
    targetGameId?: string
  ) => Promise<void> | void;
  onRefreshSessions?: () => Promise<void> | void;
  isLoading?: boolean;
  loadError?: string | null;
  isLiveConnected?: boolean;
}

export const GameEvaluationModal: React.FC<GameEvaluationModalProps> = ({
  isOpen,
  onClose,
  game,
  initialSessions,
  onClearSessions,
  onDeleteSession,
  onUpdateSession,
  onRefreshSessions,
  isLoading = false,
  loadError = null,
  isLiveConnected = false,
}) => {
  const bucket = getGameDataBucket(game.gameType);
  const meta = getGameTypeMeta(game.gameType);
  const isMemoryGame = game.gameType === 'memory_card';
  const isSpecializedGame = bucket !== 'questions';

  const [sessions, setSessions] = React.useState<StudentGameSession[]>(initialSessions);
  const [selectedGrade, setSelectedGrade] = React.useState<string>(game.grade || 'Lớp 3');
  // Default to 'all' lessons & 'all' games so picking a class immediately shows ALL students & results of that class
  const [selectedLessonTitle, setSelectedLessonTitle] = React.useState<string>('all');
  const [selectedGameFilter, setSelectedGameFilter] = React.useState<string>('all');
  const [selectedClass, setSelectedClass] = React.useState<string>('all');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [inspectTarget, setInspectTarget] = React.useState<{ sessionId: string; questionId?: string | null } | null>(null);
  const [viewMode, setViewMode] = React.useState<'table' | 'matrix' | 'analytics'>('table');
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [showPodium, setShowPodium] = React.useState(false);
  const [expandedRowIds, setExpandedRowIds] = React.useState<Set<string>>(new Set());
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [isClearConfirmOpen, setIsClearConfirmOpen] = React.useState(false);
  const [exportSuccess, setExportSuccess] = React.useState(false);

  // Google Sheets sync states
  const [isSyncingSheets, setIsSyncingSheets] = React.useState(false);
  const [sheetsSyncError, setSheetsSyncError] = React.useState<string | null>(null);
  const [sheetsSyncResult, setSheetsSyncResult] = React.useState<{
    spreadsheetUrl?: string;
    spreadsheetName?: string;
    count?: number;
    inserted?: number;
    updated?: number;
    syncedAt?: string;
  } | null>(null);
  const [isSheetsSetupOpen, setIsSheetsSetupOpen] = React.useState(false);
  const [sheetsConfig, setSheetsConfig] = React.useState<{
    webAppUrl?: string;
    spreadsheetUrl?: string;
    spreadsheetName?: string;
  } | null>(null);

  React.useEffect(() => {
    setSessions(initialSessions);
  }, [initialSessions]);

  React.useEffect(() => {
    if (game.grade) setSelectedGrade(game.grade);
    setSelectedLessonTitle('all');
    setSelectedGameFilter('all');
  }, [game.id, game.grade]);

  React.useEffect(() => {
    if (isOpen && game.id) {
      getSheetsConfig(game.id)
        .then((cfg) => {
          if (cfg?.webAppUrl) setSheetsConfig(cfg);
          if (cfg?.spreadsheetUrl) {
            setSheetsSyncResult((prev) => ({
              spreadsheetUrl: cfg.spreadsheetUrl,
              spreadsheetName: cfg.spreadsheetName,
              ...prev,
            }));
          }
        })
        .catch(() => {});
    }
  }, [isOpen, game.id]);

  const handleRefresh = async () => {
    if (!onRefreshSessions) return;
    setIsRefreshing(true);
    try {
      await onRefreshSessions();
    } finally {
      setIsRefreshing(false);
    }
  };

  // Auto-refresh sessions whenever modal opens
  const wasOpenRef = React.useRef(false);
  React.useEffect(() => {
    if (isOpen && !wasOpenRef.current && onRefreshSessions) {
      handleRefresh();
    }
    wasOpenRef.current = isOpen;
  }, [isOpen]);

  const toggleExpandRow = (id: string) => {
    setExpandedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!isOpen) return null;

  // 1. Strict grade filtering (never leaks records from other grades)
  const gradeSessions = sessions.filter((s) =>
    isGradeMatchStrict(s.grade, s.className, selectedGrade)
  );

  // Collect standard classes + normalized dynamic classes strictly in selected grade
  const gradeNumber = selectedGrade === 'all' ? '' : selectedGrade.replace(/[^0-9]/g, '');
  const defaultClasses =
    selectedGrade === 'all'
      ? [
          ...getStandardClassesForGrade('3'),
          ...getStandardClassesForGrade('4'),
          ...getStandardClassesForGrade('5'),
        ]
      : getStandardClassesForGrade(selectedGrade);
  const dynamicClasses = Array.from(
    new Set(
      gradeSessions
        .map((s) => normalizeClassName(s.className, s.grade || (selectedGrade === 'all' ? undefined : selectedGrade)))
        .filter((c) => Boolean(c) && (!gradeNumber || c.startsWith(`${gradeNumber}/`)))
    )
  );
  const availableClasses = Array.from(new Set([...defaultClasses, ...dynamicClasses])).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })
  );

  // 2. Lesson options for selected grade (curriculum + any extra lessons present in actual sessions)
  const curriculumLessons =
    selectedGrade === 'all'
      ? []
      : getCurriculumByGrade(selectedGrade as GradeLevel).topics.flatMap((tp) =>
          tp.lessons.map((ls) => ls.fullDisplayTitle)
        );
  const sessionLessons = Array.from(new Set(gradeSessions.map((s) => s.lessonTitle).filter(Boolean)));
  const extraLessons = sessionLessons.filter(
    (t) => !curriculumLessons.some((cl) => isLessonMatch(cl, t))
  );
  const gradeLessonsForFilter =
    selectedGrade === 'all' ? sessionLessons : [...extraLessons, ...curriculumLessons];

  const lessonScopedSessions = gradeSessions.filter((s) => {
    if (selectedLessonTitle === 'all') return true;
    return isLessonMatch(s.lessonTitle, selectedLessonTitle);
  });

  // Game filter options inside the active grade + lesson
  const gameFilterOptions = Array.from(
    lessonScopedSessions
      .reduce((acc, s) => {
        const gid = s.gameId || 'unknown';
        if (!acc.has(gid)) {
          acc.set(gid, {
            gameId: gid,
            title: s.gameTitle || getGameTypeMeta(s.gameType).shortName || 'Trò chơi học tập',
            count: 1,
          });
        } else {
          acc.get(gid)!.count += 1;
        }
        return acc;
      }, new Map<string, { gameId: string; title: string; count: number }>())
      .values()
  );

  const gameScopedSessions =
    selectedGameFilter === 'all'
      ? lessonScopedSessions
      : lessonScopedSessions.filter((s) => s.gameId === selectedGameFilter);

  // Distinct student count per class for instant class button badges
  const distinctStudentsInScope = new Set(
    gameScopedSessions.map((s) =>
      normalizeStudentKey(s.studentName, s.className, s.grade || (selectedGrade === 'all' ? undefined : selectedGrade))
    )
  ).size;

  // 3. Filter by class
  const classSessions = gameScopedSessions.filter((s) => {
    if (selectedClass === 'all') return true;
    return isClassMatch(s.className, selectedClass);
  });

  // 4. Filter by search query
  const filteredSessions = classSessions.filter((s) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    const normClass = normalizeClassName(s.className, selectedGrade === 'all' ? s.grade : selectedGrade);
    return (
      s.studentName.toLowerCase().includes(q) ||
      normClass.toLowerCase().includes(q) ||
      (s.computerNumber || '').toLowerCase().includes(q) ||
      (s.lessonTitle || '').toLowerCase().includes(q) ||
      (s.gameTitle || '').toLowerCase().includes(q)
    );
  });

  // Sort by highest score, then lowest time
  const sortedSessions = [...filteredSessions].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (a.timeSpentSeconds || 0) - (b.timeSpentSeconds || 0);
  });

  // Preserve ALL attempts per student sorted newest-first
  const attemptsByStudent = groupAttemptsByStudent(
    classSessions,
    (s) => normalizeStudentKey(s.studentName, s.className, s.grade || (selectedGrade === 'all' ? undefined : selectedGrade)),
    (s) => s.playedAt
  );

  // Accurate real KPI metrics (never show fake 0 on empty/error)
  const stats = computeGameStats(classSessions);
  const selectedGameOpt = gameFilterOptions.find((g) => g.gameId === selectedGameFilter);
  const filterMeta: ActiveFilterMeta = {
    grade: selectedGrade,
    className: selectedClass,
    lessonTitle: selectedLessonTitle,
    itemFilterLabel: selectedGameFilter === 'all' ? undefined : selectedGameOpt?.title,
  };
  const filterScopeText = formatFilterScopeLabel(filterMeta);

  // Item Difficulty Analytics — strictly from sessions belonging to the active game
  const sameGameSessions = sortedSessions.filter((s) => s.gameId === game.id);
  const itemEntries: Array<{ id: string; label: string }> =
    bucket === 'memoryPairs'
      ? (game.memoryPairs || []).map((p) => ({
          id: p.id,
          label: `${p.cardA.text} ↔ ${p.cardB.text}`,
        }))
      : bucket === 'matchingPairs'
      ? (game.matchingPairs || []).map((p) => ({
          id: p.id,
          label: `${p.leftText} ↔ ${p.rightText}`,
        }))
      : bucket === 'sequenceItems'
      ? (game.sequenceItems || []).map((t) => ({
          id: t.id,
          label: t.prompt,
        }))
      : bucket === 'crosswordItems'
      ? (game.crosswordItems || []).map((c) => ({
          id: c.id,
          label: `${c.displayAnswer} — ${c.clue}`,
        }))
      : (game.questions || []).map((q) => ({
          id: q.id,
          label: q.question,
        }));

  const questionStats = itemEntries.map((item, idx) => {
    let answeredCount = 0;
    let correctCount = 0;

    sameGameSessions.forEach((s) => {
      const record = s.answers?.find((a) => a.questionId === item.id) || s.answers?.[idx];
      if (record) {
        answeredCount++;
        if (record.isCorrect) correctCount++;
      }
    });

    const accuracy = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : null;
    return {
      index: idx + 1,
      question: item.label,
      answeredCount,
      correctCount,
      accuracy,
      isHard: accuracy !== null && accuracy < 60,
    };
  });

  const top1 = sortedSessions[0];
  const top2 = sortedSessions[1];
  const top3 = sortedSessions[2];

  // Hidden sessions outside active filter
  const hiddenCount = sessions.length - classSessions.length;

  // Deterministic per-question analysis (0 Gemini calls; prefers immutable questionSnapshots when present)
  const gsAnalyzedCache = new Map<string, NormalizedAssessmentQuestion[]>();
  const analyzeGs = (session: StudentGameSession): NormalizedAssessmentQuestion[] => {
    const cached = gsAnalyzedCache.get(session.id);
    if (cached) return cached;
    const hasSnapshot = Array.isArray(session.questionSnapshots) && session.questionSnapshots.length > 0;
    const fallbackGame = hasSnapshot ? undefined : session.gameId === game.id ? game : undefined;
    const analyzed = analyzeGameSession(session, fallbackGame);
    gsAnalyzedCache.set(session.id, analyzed);
    return analyzed;
  };
  const gameMatrix = buildResultMatrix(sortedSessions, analyzeGs, getGameStudentMeta);
  const gameReport = buildWeakKnowledgeReport(sortedSessions, analyzeGs, getGameStudentMeta);

  const handlePrint = () => {
    window.print();
  };

  const handleExportExcel = () => {
    try {
      exportGameSessionsToExcel(game, sortedSessions, filterMeta);
      setExportSuccess(true);
      setTimeout(() => setExportSuccess(false), 2500);
    } catch (err) {
      console.error('Lỗi xuất Excel trò chơi:', err);
    }
  };

  const handleSyncSheets = async () => {
    setSheetsSyncError(null);
    if (sortedSessions.length === 0) {
      setSheetsSyncError('Chưa có lượt chơi nào trong bộ lọc hiện tại để đồng bộ.');
      return;
    }

    let targetUrl = sheetsConfig?.webAppUrl;
    if (!targetUrl) {
      const cfg = await getSheetsConfig(game.id);
      targetUrl = cfg?.webAppUrl;
      if (cfg) setSheetsConfig(cfg);
    }
    if (!targetUrl) {
      setIsSheetsSetupOpen(true);
      return;
    }

    setIsSyncingSheets(true);
    try {
      const res = await syncGameSessionsToGoogleSheets(game, sortedSessions, targetUrl, filterMeta);
      setSheetsSyncResult(res);
      const entries = sortedSessions.map((s) => ({ gameId: s.gameId || game.id, id: s.id }));
      await markGameSessionsSheetsStatusInCloud(entries, 'synced', res.syncedAt).catch(() => {});
      if (onRefreshSessions) await onRefreshSessions();
    } catch (err: any) {
      if (err?.needSetup) {
        setIsSheetsSetupOpen(true);
      } else {
        setSheetsSyncError(err?.message || 'Không thể đồng bộ sang Google Sheets.');
      }
    } finally {
      setIsSyncingSheets(false);
    }
  };

  const buildGameReviewRows = (session: StudentGameSession): DetailedQuestionReviewRow[] => {
    return (session.answers || []).map((ans, idx) => ({
      id: ans.questionId || `q-${idx}`,
      index: idx + 1,
      title: `Câu ${idx + 1}`,
      prompt: ans.question,
      studentAnswer: String(ans.selectedAnswer || ''),
      correctAnswer: String(ans.correctAnswer || ''),
      isCorrect: Boolean(ans.isCorrect),
      scoreEarned: ans.isCorrect ? 1 : 0,
      maxScore: 1,
      isAnswered: Boolean(String(ans.selectedAnswer || '').trim()),
    }));
  };

  return (
    <div
      className={`fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center overflow-y-auto font-sans ${
        isFullscreen ? 'p-0' : 'p-2 sm:p-5'
      }`}
    >
      <div
        className={`bg-white w-full p-4 sm:p-6 shadow-2xl border border-slate-200 space-y-4 relative overflow-y-auto print:p-0 print:border-none print:shadow-none print:max-h-none ${
          isFullscreen ? 'h-screen max-h-screen rounded-none border-0' : 'rounded-3xl max-w-6xl max-h-[94vh]'
        }`}
      >
        {/* Top Header (no-print) */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4 no-print">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-linear-to-br from-amber-400 to-amber-600 text-white flex items-center justify-center shadow-md shadow-amber-200 shrink-0">
              <Trophy className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black text-slate-900 tracking-tight uppercase">
                  TỔNG HỢP ĐIỂM & BẢNG XẾP HẠNG TRÒ CHƠI
                </h2>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-black ${
                    loadError && stats.totalAttempts === 0
                      ? 'bg-rose-100 text-rose-800'
                      : isLoading || isRefreshing
                      ? 'bg-slate-100 text-slate-700'
                      : 'bg-emerald-100 text-emerald-800'
                  }`}
                >
                  {isLoading || isRefreshing
                    ? 'Đang tải...'
                    : loadError && stats.totalAttempts === 0
                    ? 'Lỗi tải dữ liệu'
                    : `${stats.distinctStudents} HS • ${stats.totalAttempts} lượt chơi`}
                </span>
                {isLiveConnected && (
                  <span
                    className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1"
                    title="Tự động cập nhật khi có học sinh hoàn thành lượt chơi mới"
                  >
                    <Radio className="w-3 h-3 animate-pulse text-emerald-600" />
                    <span>Cập nhật tự động</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Trường Tiểu học Lạc Long Quân • Giáo viên: Nguyễn Ân Nhân
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {sheetsSyncResult?.spreadsheetUrl && (
              <a
                href={sheetsSyncResult.spreadsheetUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-bold"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Mở Sheets</span>
              </a>
            )}
            {onRefreshSessions && (
              <button
                type="button"
                onClick={handleRefresh}
                disabled={isRefreshing}
                className="px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-300 text-teal-800 font-black text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                <span>{isRefreshing ? 'Đang tải...' : 'Làm mới'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsSheetsSetupOpen(true)}
              className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 font-bold text-xs flex items-center gap-1 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5 text-emerald-600" />
              <span>Cài đặt Sheets</span>
            </button>
            <button
              type="button"
              onClick={handleSyncSheets}
              disabled={isSyncingSheets}
              className="px-3 py-1.5 rounded-xl bg-white hover:bg-emerald-50 border border-emerald-400 text-emerald-800 font-black text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSyncingSheets ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              )}
              <span>{isSyncingSheets ? 'Đang đồng bộ...' : 'Đồng bộ Sheets'}</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer"
            >
              {exportSuccess ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
              <span>{exportSuccess ? 'Đã xuất' : 'Xuất Excel (.xlsx)'}</span>
            </button>
            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              className="hidden sm:flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 font-bold text-xs cursor-pointer"
              title={isFullscreen ? 'Thu nhỏ cửa sổ' : 'Mở rộng toàn màn hình'}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
            <button
              onClick={handlePrint}
              className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-black text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>In bảng</span>
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Google Sheets Sync Notifications */}
        {sheetsSyncError && (
          <div className="px-4 py-2.5 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-between text-xs text-rose-900 no-print">
            <span className="flex items-center gap-2 font-semibold">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              {sheetsSyncError}
            </span>
            <button onClick={() => setSheetsSyncError(null)} className="p-1 text-rose-600 cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {sheetsSyncResult?.syncedAt && (
          <div className="px-4 py-2.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between text-xs text-emerald-900 no-print">
            <span className="flex items-center gap-2 font-semibold">
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
              Đã đồng bộ {sheetsSyncResult.count} lượt chơi sang Google Sheets lúc{' '}
              {new Date(sheetsSyncResult.syncedAt).toLocaleTimeString('vi-VN')}.
            </span>
            <button
              onClick={() => setSheetsSyncResult((p) => (p ? { ...p, syncedAt: undefined } : null))}
              className="p-1 text-emerald-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Printable Official School Header */}
        <div className="hidden print:block border-b-2 border-slate-900 pb-4 mb-4">
          <div className="flex justify-between items-start text-xs font-bold text-slate-800">
            <div className="flex items-center gap-3">
              <img
                src="/assets/logo-lac-long-quan.png"
                alt="Logo TH Lạc Long Quân"
                className="w-14 h-14 object-contain rounded-full border border-slate-400 bg-white p-0.5 shrink-0"
              />
              <div>
                <p className="uppercase font-black text-sm tracking-tight">TRƯỜNG TIỂU HỌC LẠC LONG QUÂN</p>
                <p className="text-slate-600 font-semibold">TỔ CHUYÊN MÔN TIN HỌC TIỂU HỌC</p>
              </div>
            </div>
            <div className="text-right">
              <p className="uppercase font-black text-emerald-800 text-xs sm:text-sm">ĐẤU TRƯỜNG THI ĐUA TIN HỌC</p>
              <p className="text-slate-500 font-medium">Giáo viên: Nguyễn Ân Nhân</p>
            </div>
          </div>
          <div className="text-center my-4 space-y-1">
            <h1 className="text-xl font-black uppercase text-slate-900">BẢNG TỔNG HỢP KẾT QUẢ TRÒ CHƠI HỌC TẬP</h1>
            <p className="text-sm font-bold text-emerald-800 uppercase">{filterScopeText}</p>
            <p className="text-xs text-slate-600">
              {stats.distinctStudents} học sinh ({stats.totalAttempts} lượt chơi)
            </p>
          </div>
        </div>

        {/* 3-LEVEL CLICKABLE HIERARCHY FILTER BAR (KHỐI -> LỚP -> BÀI HỌC & TRÒ CHƠI) */}
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 sm:p-4 space-y-3 no-print">
          {/* Level 1: Grade Pills */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-black uppercase text-slate-500 flex items-center gap-1">
              <GraduationCap className="w-3.5 h-3.5 text-teal-600" />
              <span>1. Chọn Khối:</span>
            </span>
            {(['Lớp 3', 'Lớp 4', 'Lớp 5', 'all'] as const).map((grd) => (
              <button
                key={grd}
                type="button"
                onClick={() => {
                  setSelectedGrade(grd);
                  setSelectedClass('all');
                  setSelectedLessonTitle('all');
                  setSelectedGameFilter('all');
                  setExpandedRowIds(new Set());
                }}
                className={`px-3 py-1 rounded-xl text-xs font-black transition-all cursor-pointer border ${
                  selectedGrade === grd
                    ? 'bg-teal-600 text-white border-teal-600 shadow-2xs'
                    : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                {grd === 'all' ? 'Tất cả khối' : grd}
              </button>
            ))}
          </div>

          {/* Level 2: Class Buttons with DISTINCT submitted student count */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] font-black uppercase text-slate-500 flex items-center gap-1 mr-1">
              <Users className="w-3.5 h-3.5 text-indigo-600" />
              <span>2. Chọn Lớp:</span>
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedClass('all');
                setExpandedRowIds(new Set());
              }}
              className={`px-2.5 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                selectedClass === 'all'
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
              }`}
            >
              Tất cả lớp ({distinctStudentsInScope} HS)
            </button>
            {availableClasses.map((cls) => {
              const clsList = gameScopedSessions.filter((s) => isClassMatch(s.className, cls));
              const distinctCount = new Set(
                clsList.map((s) =>
                  normalizeStudentKey(s.studentName, s.className, s.grade || (selectedGrade === 'all' ? undefined : selectedGrade))
                )
              ).size;
              const isSelected = selectedClass === cls || (selectedClass !== 'all' && isClassMatch(selectedClass, cls));
              return (
                <button
                  key={cls}
                  type="button"
                  onClick={() => {
                    setSelectedClass(cls);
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
                  >
                    {distinctCount}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Level 3: Lesson + Game + Search */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-0.5">
            <div className="relative">
              <BookOpen className="w-3.5 h-3.5 text-amber-600 absolute left-3 top-2.5" />
              <select
                value={selectedLessonTitle}
                onChange={(e) => {
                  setSelectedLessonTitle(e.target.value);
                  setSelectedGameFilter('all');
                }}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-800 focus:outline-hidden truncate"
              >
                <option value="all">Tất cả bài học ({gradeSessions.length} lượt)</option>
                {gradeLessonsForFilter.map((ls) => (
                  <option key={ls} value={ls}>
                    {ls}
                  </option>
                ))}
              </select>
            </div>

            <div className="relative">
              <Gamepad2 className="w-3.5 h-3.5 text-indigo-600 absolute left-3 top-2.5" />
              <select
                value={selectedGameFilter}
                onChange={(e) => setSelectedGameFilter(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs font-bold text-slate-800 focus:outline-hidden truncate"
              >
                <option value="all">Tất cả trò chơi ({lessonScopedSessions.length} lượt)</option>
                {gameFilterOptions.map((opt) => (
                  <option key={opt.gameId} value={opt.gameId}>
                    {opt.title} ({opt.count} lượt)
                  </option>
                ))}
              </select>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="Tìm tên HS, số máy, bài học..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-white border border-slate-300 text-xs text-slate-800 focus:outline-hidden"
              />
            </div>
          </div>
        </div>

        {/* Real API/Cloud error banner */}
        {loadError && (
          <div className="px-4 py-3 rounded-2xl bg-rose-50 border border-rose-300 flex items-center justify-between gap-3 flex-wrap text-xs no-print">
            <span className="text-rose-900 font-semibold">{loadError}</span>
            {onRefreshSessions && (
              <button
                type="button"
                onClick={handleRefresh}
                disabled={isRefreshing || isLoading}
                className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11px] cursor-pointer"
              >
                Thử tải lại
              </button>
            )}
          </div>
        )}

        {/* Hidden sessions notice */}
        {!loadError && classSessions.length === 0 && hiddenCount > 0 && (
          <div className="px-4 py-2.5 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-3 flex-wrap text-xs no-print">
            <span className="text-amber-900 font-medium">
              Có <strong>{hiddenCount}</strong> lượt chơi học sinh ở khối, bài học hoặc lớp khác đang bị ẩn bởi bộ lọc.
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedGrade('all');
                setSelectedLessonTitle('all');
                setSelectedGameFilter('all');
                setSelectedClass('all');
                setSearchQuery('');
              }}
              className="px-3 py-1 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] cursor-pointer"
            >
              Xem tất cả lượt chơi
            </button>
          </div>
        )}

        {/* 6 Real KPI Cards (never fake 0 on empty/error) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <div className="p-3 rounded-2xl bg-indigo-50/70 border border-indigo-200 text-center">
            <span className="text-[10px] font-black uppercase text-indigo-700">HS đã chơi</span>
            <p className="text-xl font-black text-indigo-950 mt-0.5">
              {loadError && stats.totalAttempts === 0 ? '—' : stats.distinctStudents}
            </p>
            <p className="text-[10px] text-indigo-700">
              {loadError && stats.totalAttempts === 0 ? 'Lỗi tải' : `${stats.totalAttempts} lượt chơi`}
            </p>
          </div>

          <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-200 text-center">
            <span className="text-[10px] font-black uppercase text-amber-700">Điểm TB</span>
            <p className="text-xl font-black text-amber-900 mt-0.5">
              {stats.avgScore !== null ? stats.avgScore : '—'}
            </p>
            <p className="text-[10px] text-amber-700">
              Cao: {stats.maxScore ?? '—'} • Thấp: {stats.minScore ?? '—'}
            </p>
          </div>

          <div className="p-3 rounded-2xl bg-sky-50/70 border border-sky-200 text-center">
            <span className="text-[10px] font-black uppercase text-sky-700">Tỉ lệ đúng / TG TB</span>
            <p className="text-xl font-black text-sky-950 mt-0.5">
              {stats.avgAccuracyPercent !== null ? `${stats.avgAccuracyPercent}%` : '—'}
            </p>
            <p className="text-[10px] text-sky-700">TB: {formatDurationVi(stats.avgTimeSeconds)}</p>
          </div>

          <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200 text-center">
            <span className="text-[10px] font-black uppercase text-emerald-800">Hoàn thành tốt (T)</span>
            <p className="text-xl font-black text-emerald-700 mt-0.5">
              {loadError && stats.totalAttempts === 0 ? '—' : stats.goodCount}
            </p>
            <p className="text-[10px] text-emerald-700">≥ 85% đúng</p>
          </div>

          <div className="p-3 rounded-2xl bg-cyan-50/70 border border-cyan-200 text-center">
            <span className="text-[10px] font-black uppercase text-cyan-800">Đạt (H)</span>
            <p className="text-xl font-black text-cyan-700 mt-0.5">
              {loadError && stats.totalAttempts === 0 ? '—' : stats.passCount}
            </p>
            <p className="text-[10px] text-cyan-700">50% – 84% đúng</p>
          </div>

          <div className="p-3 rounded-2xl bg-orange-50/70 border border-orange-200 text-center">
            <span className="text-[10px] font-black uppercase text-orange-800">Cần cố gắng (C)</span>
            <p className="text-xl font-black text-orange-700 mt-0.5">
              {loadError && stats.totalAttempts === 0 ? '—' : stats.needsEffortCount}
            </p>
            <p className="text-[10px] text-orange-700">&lt; 50% đúng</p>
          </div>
        </div>

        {/* VIEW MODE SWITCHER (RIGHT BELOW KPIs SO ROSTER/MATRIX/ANALYTICS ARE IMMEDIATELY VISIBLE) */}
        <div className="flex items-center justify-between gap-2 flex-wrap no-print">
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-2xl text-xs font-bold text-slate-600 flex-wrap">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
                viewMode === 'table' ? 'bg-white text-teal-800 shadow-xs font-black' : 'hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Bảng tổng hợp ({sortedSessions.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
                viewMode === 'matrix' ? 'bg-white text-teal-800 shadow-xs font-black' : 'hover:text-slate-900'
              }`}
            >
              <Grid3X3 className="w-3.5 h-3.5" />
              <span>Ma trận câu ({gameMatrix.columns.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('analytics')}
              className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
                viewMode === 'analytics' ? 'bg-white text-amber-800 shadow-xs font-black' : 'hover:text-slate-900'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Phân tích KT sai</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {sortedSessions.length > 0 && (
              <button
                type="button"
                onClick={() => setShowPodium((v) => !v)}
                className="px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Trophy className="w-3.5 h-3.5 text-amber-600" />
                <span>{showPodium ? 'Ẩn vinh danh Top 3' : 'Xem Top 3'}</span>
              </button>
            )}
            {sortedSessions.length > 0 && (
              <button
                onClick={() => setIsClearConfirmOpen(true)}
                className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-bold text-rose-700 flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Xóa lượt chơi...</span>
              </button>
            )}
          </div>
        </div>

        {/* VIEW 1: RESULT MATRIX */}
        {viewMode === 'matrix' ? (
          <ResultMatrixView
            matrix={gameMatrix}
            onSelectCell={(recordId, questionId) => setInspectTarget({ sessionId: recordId, questionId })}
            onSelectRecord={(recordId) => setInspectTarget({ sessionId: recordId, questionId: null })}
          />
        ) : viewMode === 'analytics' ? (
          /* VIEW 2: WEAK KNOWLEDGE ANALYSIS */
          <WeakKnowledgeSection
            report={gameReport}
            onSelectStudentKey={(studentKey) => {
              const target = sortedSessions.find((s) => getGameStudentMeta(s).studentKey === studentKey);
              if (target) setInspectTarget({ sessionId: target.id, questionId: null });
            }}
          />
        ) : (
          /* VIEW 3: FULL STUDENT ROSTER TABLE WITH EXPANDABLE ROWS & MULTI-ATTEMPT HISTORY */
          <div className="space-y-2">
            <div className="flex items-center justify-between flex-wrap gap-2 text-[11px] text-slate-500">
              <span>
                Đang hiển thị: <strong className="text-slate-800">{filterScopeText}</strong> •{' '}
                {stats.distinctStudents} HS ({sortedSessions.length} lượt chơi)
              </span>
              <span className="italic">
                Chỉ thống kê dữ liệu thật — không suy đoán học sinh chưa bắt đầu.
              </span>
            </div>

            <div className="overflow-x-auto max-h-[60vh] rounded-2xl border border-slate-200 bg-white">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-100">
                  <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-extrabold uppercase text-[11px]">
                    <th className="py-2.5 px-2 w-8 text-center no-print"></th>
                    <th className="py-2.5 px-2 text-center w-10">STT</th>
                    <th className="py-2.5 px-3 min-w-[160px]">Học sinh</th>
                    <th className="py-2.5 px-2 w-14">Lớp</th>
                    <th className="py-2.5 px-2 w-14">Máy</th>
                    <th className="py-2.5 px-3 min-w-[155px]">Bài học / Trò chơi</th>
                    <th className="py-2.5 px-2 text-center min-w-[125px]">Đ / S / 1P / Trống</th>
                    <th className="py-2.5 px-2 text-center w-16">% đúng</th>
                    <th className="py-2.5 px-2 text-center w-18">TG</th>
                    <th className="py-2.5 px-2 text-right w-18">Điểm</th>
                    <th className="py-2.5 px-2 text-center w-24">Mức TT27</th>
                    <th className="py-2.5 px-2 min-w-[120px]">Nhận xét GV</th>
                    <th className="py-2.5 px-2 text-center min-w-[115px] no-print">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedSessions.length === 0 && (
                    <tr>
                      <td colSpan={13} className="py-10 text-center text-slate-500 text-xs">
                        {isLoading || isRefreshing ? (
                          <span className="font-bold text-teal-700">Đang tải kết quả lượt chơi...</span>
                        ) : loadError ? (
                          <span className="font-semibold text-rose-700">Không thể hiển thị bảng xếp hạng do lỗi tải dữ liệu.</span>
                        ) : (
                          <span>Chưa có học sinh nào hoàn thành lượt chơi phù hợp với bộ lọc hiện tại.</span>
                        )}
                      </td>
                    </tr>
                  )}
                  {sortedSessions.map((s, idx) => {
                    const isExpanded = expandedRowIds.has(s.id);
                    const counts = deriveGameQuestionCounts(s);
                    const tt27 = getGameTT27Evaluation(s);
                    const studentKey = normalizeStudentKey(
                      s.studentName,
                      s.className,
                      s.grade || (selectedGrade === 'all' ? undefined : selectedGrade)
                    );
                    const attempts = attemptsByStudent.get(studentKey) || [s];
                    const attemptNum = attempts.length - attempts.findIndex((a) => a.id === s.id);
                    const analyzedQs = analyzeGs(s);
                    const partialCount =
                      typeof s.partialCount === 'number'
                        ? s.partialCount
                        : analyzedQs.filter((q) => q.status === 'partial').length;
                    const accuracyPct =
                      s.totalQuestions > 0
                        ? Math.round(((s.correctCount + partialCount * 0.5) / s.totalQuestions) * 100)
                        : null;

                    return (
                      <React.Fragment key={s.id || idx}>
                        <tr className={`hover:bg-slate-50 transition-colors ${idx < 3 ? 'bg-amber-50/15' : ''}`}>
                          <td className="py-2.5 px-2 text-center no-print">
                            <button
                              type="button"
                              onClick={() => toggleExpandRow(s.id)}
                              className="p-1 rounded-lg hover:bg-slate-200/70 text-slate-500 cursor-pointer"
                              title={isExpanded ? 'Thu gọn' : 'Xem chi tiết & lịch sử lượt chơi'}
                            >
                              {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            </button>
                          </td>
                          <td className="py-2.5 px-2 text-center">
                            <span
                              className={`inline-flex items-center justify-center w-6 h-6 rounded-lg font-black text-xs ${
                                idx === 0
                                  ? 'bg-amber-400 text-slate-950'
                                  : idx === 1
                                  ? 'bg-slate-300 text-slate-800'
                                  : idx === 2
                                  ? 'bg-amber-600 text-white'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {idx + 1}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <button
                              type="button"
                              onClick={() => setInspectTarget({ sessionId: s.id, questionId: null })}
                              className="font-extrabold text-slate-900 hover:text-indigo-700 text-left cursor-pointer block"
                            >
                              {s.studentName}
                            </button>
                            <div className="flex items-center gap-1 flex-wrap mt-0.5">
                              <span className="text-[10px] text-slate-400">{formatDateTimeVi(s.playedAt)}</span>
                              {attempts.length > 1 && (
                                <span className="px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[9px] font-bold">
                                  Lần {attemptNum}/{attempts.length}
                                </span>
                              )}
                              {s.remediationCompleted && (
                                <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[9px] font-bold inline-flex items-center gap-0.5">
                                  <ClipboardCheck className="w-2.5 h-2.5" />
                                  Đã sửa bài
                                </span>
                              )}
                              {s.sheetsSyncStatus === 'synced' && (
                                <span className="px-1.5 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold">
                                  Sheets ✓
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-2 font-bold text-slate-700">
                            {normalizeClassName(s.className, selectedGrade === 'all' ? s.grade : selectedGrade)}
                          </td>
                          <td className="py-2.5 px-2 font-mono text-indigo-700">{s.computerNumber || '—'}</td>
                          <td className="py-2.5 px-3">
                            <span className="font-semibold text-slate-800 block truncate max-w-[180px]" title={s.lessonTitle}>
                              {s.lessonTitle || '—'}
                            </span>
                            <span className="text-[10px] text-slate-500 block truncate max-w-[180px]">
                              {s.gameTitle || getGameTypeMeta(s.gameType).shortName}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-center font-mono text-[11px] whitespace-nowrap">
                            <span className="inline-flex items-center gap-1">
                              <span className="font-bold text-emerald-700" title="Đúng">{counts.correct}</span>
                              <span className="text-slate-300">/</span>
                              <span className="font-bold text-rose-600" title="Sai">{counts.incorrect}</span>
                              <span className="text-slate-300">/</span>
                              <span className="font-bold text-orange-600" title="Đúng một phần">{partialCount}</span>
                              <span className="text-slate-300">/</span>
                              <span className="text-slate-500" title="Bỏ trống">{counts.unanswered}</span>
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-center font-mono font-bold text-slate-700">
                            {accuracyPct !== null ? `${accuracyPct}%` : '—'}
                          </td>
                          <td className="py-2.5 px-2 text-center font-mono text-slate-600">
                            {formatDurationVi(s.timeSpentSeconds)}
                          </td>
                          <td className="py-2.5 px-2 text-right font-black text-emerald-700">
                            {s.score} đ
                          </td>
                          <td className="py-2.5 px-2 text-center">
                            <span className={`inline-block px-2 py-0.5 rounded-lg text-[10px] font-bold border ${tt27.badgeClass}`}>
                              {tt27.shortCode !== '—' ? `${tt27.label} (${tt27.shortCode})` : tt27.label}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-[11px] text-slate-600 max-w-[150px]">
                            <span className="line-clamp-2" title={s.teacherComment || ''}>
                              {s.teacherComment || '—'}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-center no-print">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                onClick={() => setInspectTarget({ sessionId: s.id, questionId: null })}
                                className="px-2 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-bold text-[10px] cursor-pointer whitespace-nowrap"
                              >
                                Xem chi tiết
                              </button>
                              {onDeleteSession && (
                                <button
                                  onClick={() => onDeleteSession(s.id, s.gameId)}
                                  className="p-1 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                                  title="Xóa lượt chơi"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="bg-slate-50/90 border-b border-slate-200">
                            <td colSpan={13} className="p-3.5 pl-12 text-xs space-y-2.5">
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                <div className="bg-white p-2 rounded-xl border border-slate-200">
                                  <span className="text-[10px] text-slate-500 block">Đã hoàn thành</span>
                                  <span className="font-bold text-slate-900">
                                    {counts.completed}/{counts.total} câu ({accuracyPct !== null ? `${accuracyPct}% đúng` : '—'})
                                  </span>
                                </div>
                                <div className="bg-white p-2 rounded-xl border border-slate-200">
                                  <span className="text-[10px] text-slate-500 block">Thời gian</span>
                                  <span className="font-bold text-slate-900">{formatDurationVi(s.timeSpentSeconds)}</span>
                                </div>
                                <div className="bg-white p-2 rounded-xl border border-slate-200">
                                  <span className="text-[10px] text-slate-500 block">Ngày giờ nộp</span>
                                  <span className="font-bold text-slate-900">{formatDateTimeVi(s.playedAt)}</span>
                                </div>
                                <div className="bg-white p-2 rounded-xl border border-slate-200">
                                  <span className="text-[10px] text-slate-500 block">Trạng thái</span>
                                  <span className="font-bold text-emerald-700">
                                    {s.remediationCompleted ? 'Đã hướng dẫn sửa bài' : 'Đã nộp'}
                                  </span>
                                </div>
                              </div>
                              {s.teacherComment && (
                                <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-2.5 text-slate-800">
                                  <span className="font-bold text-amber-900">Nhận xét GV: </span>
                                  {s.teacherComment}
                                </div>
                              )}
                              {attempts.length > 1 && (
                                <div className="space-y-1">
                                  <span className="font-bold text-slate-700 block">
                                    Lịch sử các lượt chơi của {s.studentName} ({attempts.length} lượt):
                                  </span>
                                  <div className="flex flex-wrap gap-1.5">
                                    {attempts.map((att, aIdx) => {
                                      const num = attempts.length - aIdx;
                                      return (
                                        <button
                                          key={att.id}
                                          type="button"
                                          onClick={() => setInspectTarget({ sessionId: att.id, questionId: null })}
                                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                                            att.id === s.id
                                              ? 'bg-indigo-600 text-white border-indigo-600'
                                              : 'bg-white text-slate-700 border-slate-300 hover:bg-indigo-50'
                                          }`}
                                        >
                                          Lần {num} • {formatDateTimeVi(att.playedAt)} • {att.score} đ ({att.correctCount}/{att.totalQuestions})
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* COLLAPSIBLE TOP 3 PODIUM & LEGACY QUESTION BARS (BELOW ROSTER SO TEACHER SEES STUDENTS FIRST) */}
        {showPodium && sortedSessions.length > 0 && (
          <div className="space-y-4 pt-2 border-t border-slate-200">
            <div className="p-4 rounded-3xl bg-linear-to-b from-amber-500/10 via-amber-500/5 to-white border-2 border-amber-200 text-center space-y-3">
              <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-amber-400 text-slate-950 text-xs font-black uppercase tracking-wider shadow-xs">
                <Sparkles className="w-3.5 h-3.5" />
                <span>BỤC VINH DANH TOP 3 • {selectedClass === 'all' ? (selectedGrade === 'all' ? 'TẤT CẢ' : selectedGrade) : `LỚP ${selectedClass}`}</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end pt-1">
                {top2 ? (
                  <div className="p-3 rounded-2xl bg-slate-100 border border-slate-300 space-y-1 order-2 sm:order-1">
                    <span className="text-2xl">🥈</span>
                    <h4 className="font-black text-sm text-slate-900">{top2.studentName}</h4>
                    <p className="text-xs text-slate-600 font-semibold">
                      Lớp {normalizeClassName(top2.className, selectedGrade === 'all' ? top2.grade : selectedGrade)} • {top2.computerNumber || '—'}
                    </p>
                    <p className="text-base font-black text-slate-800">{top2.score} điểm</p>
                  </div>
                ) : (
                  <div className="p-3 rounded-2xl border border-dashed border-slate-200 text-slate-400 text-xs order-2 sm:order-1">
                    Chờ hạng 2
                  </div>
                )}

                {top1 && (
                  <div className="p-3.5 rounded-3xl bg-linear-to-b from-amber-100 to-amber-50 border-2 border-amber-400 shadow-md space-y-1 order-1 sm:order-2 sm:-translate-y-1">
                    <span className="text-3xl inline-block">👑</span>
                    <h4 className="font-black text-base text-amber-950">{top1.studentName}</h4>
                    <p className="text-xs text-amber-800 font-bold">
                      Lớp {normalizeClassName(top1.className, selectedGrade === 'all' ? top1.grade : selectedGrade)} • {top1.computerNumber || '—'}
                    </p>
                    <p className="text-xl font-black text-amber-600">{top1.score} ĐIỂM</p>
                    <p className="text-[11px] text-slate-600">
                      Đúng {top1.correctCount}/{top1.totalQuestions} • {formatDurationVi(top1.timeSpentSeconds)}
                    </p>
                  </div>
                )}

                {top3 ? (
                  <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-300 space-y-1 order-3">
                    <span className="text-2xl">🥉</span>
                    <h4 className="font-black text-sm text-amber-950">{top3.studentName}</h4>
                    <p className="text-xs text-amber-800 font-semibold">
                      Lớp {normalizeClassName(top3.className, selectedGrade === 'all' ? top3.grade : selectedGrade)} • {top3.computerNumber || '—'}
                    </p>
                    <p className="text-base font-black text-amber-800">{top3.score} điểm</p>
                  </div>
                ) : (
                  <div className="p-3 rounded-2xl border border-dashed border-slate-200 text-slate-400 text-xs order-3">
                    Chờ hạng 3
                  </div>
                )}
              </div>
            </div>

            {sameGameSessions.length > 0 && questionStats.length > 0 && (
              <div className="p-4 rounded-3xl bg-white border border-slate-200 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-1">
                  <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                    <BarChart3 className="w-4 h-4 text-emerald-600" />
                    <span>
                      {isMemoryGame
                        ? 'PHÂN TÍCH GHÉP ĐÚNG TỪNG CẶP THẺ'
                        : isSpecializedGame
                        ? `PHÂN TÍCH KẾT QUẢ TỪNG ${meta.unitLabel.toUpperCase()} (${game.title})`
                        : `PHÂN TÍCH TỈ LỆ ĐÚNG TỪNG CÂU (${game.title})`}
                    </span>
                  </h3>
                  <span className="text-[11px] text-slate-500">Tính trên {sameGameSessions.length} lượt chơi của trò chơi đang mở</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {questionStats.map((qs) => (
                    <div
                      key={qs.index}
                      className={`p-3 rounded-2xl border text-xs space-y-1.5 ${
                        qs.isHard ? 'bg-rose-50/70 border-rose-200' : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-slate-900 truncate">
                          Câu {qs.index}: {qs.question}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full font-black text-[10px] shrink-0 ${
                            qs.accuracy === null
                              ? 'bg-slate-200 text-slate-600'
                              : qs.accuracy >= 80
                              ? 'bg-emerald-100 text-emerald-800'
                              : qs.accuracy >= 60
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {qs.accuracy === null ? 'Chưa có dữ liệu' : `${qs.accuracy}% đúng`}
                        </span>
                      </div>
                      {qs.accuracy !== null && (
                        <div className="w-full bg-slate-200 rounded-full h-1.5 overflow-hidden">
                          <div
                            className={`h-full ${
                              qs.accuracy >= 80 ? 'bg-emerald-500' : qs.accuracy >= 60 ? 'bg-amber-500' : 'bg-rose-500'
                            }`}
                            style={{ width: `${qs.accuracy}%` }}
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Detailed Wrong-Answer Inspector (11 items + Notes + Remediation + Retry Comparison) */}
        {inspectTarget && (() => {
          const session =
            sessions.find((s) => s.id === inspectTarget.sessionId) ||
            sortedSessions.find((s) => s.id === inspectTarget.sessionId);
          if (!session) return null;
          const sMeta = getGameStudentMeta(session);
          const attempts = attemptsByStudent.get(sMeta.studentKey) || [session];
          const sortedChronological = [...attempts].sort(
            (a, b) => new Date(a.playedAt || 0).getTime() - new Date(b.playedAt || 0).getTime()
          );
          const attemptOptions = sortedChronological.map((att, idx) => ({
            id: att.id,
            label: `Lần ${idx + 1}`,
            timestamp: att.playedAt || '',
            scoreLabel: `${att.score} đ`,
          }));
          const comparison =
            sortedChronological.length >= 2
              ? compareAttempts(
                  sortedChronological[0],
                  sortedChronological[sortedChronological.length - 1],
                  analyzeGs,
                  (a) => (typeof a.score === 'number' ? a.score : null),
                  (a) => a.id,
                  (a) => a.playedAt || ''
                )
              : null;
          const analyzedQs = analyzeGs(session);

          return (
            <DetailedAttemptInspector
              isOpen={true}
              onClose={() => setInspectTarget(null)}
              title="Chi tiết lượt chơi"
              subtitle={session.gameTitle || session.lessonTitle || ''}
              studentName={session.studentName}
              className={sMeta.className}
              computerNumber={sMeta.computerNumber}
              submittedAt={session.playedAt}
              timeSpentSeconds={session.timeSpentSeconds}
              scoreLabel={`${session.score} điểm`}
              questions={analyzedQs}
              initialQuestionId={inspectTarget.questionId}
              teacherComment={session.teacherComment || ''}
              questionNotes={session.questionNotes || {}}
              remediationCompleted={Boolean(session.remediationCompleted)}
              remediationAt={session.remediationAt}
              onSaveFeedback={
                onUpdateSession
                  ? async (payload) => {
                      await onUpdateSession(
                        session.id,
                        {
                          teacherComment: payload.teacherComment,
                          questionNotes: payload.questionNotes,
                          remediationCompleted: payload.remediationCompleted,
                          remediationAt: payload.remediationCompleted
                            ? session.remediationAt || new Date().toISOString()
                            : undefined,
                          teacherReviewedAt: new Date().toISOString(),
                        },
                        session.gameId
                      );
                    }
                  : undefined
              }
              attemptOptions={attemptOptions}
              activeAttemptId={session.id}
              onSelectAttempt={(attemptId) => setInspectTarget({ sessionId: attemptId, questionId: null })}
              comparison={comparison}
            />
          );
        })()}

        {/* Confirmation Modal: Clear Sessions */}
        {isClearConfirmOpen && (
          <div className="fixed inset-0 z-70 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 font-sans">
            <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
                <Trash2 className="w-6 h-6" />
              </div>
              <div className="text-center space-y-1">
                <h3 className="text-base font-black text-slate-900">Làm mới bảng xếp hạng cho lớp tiếp theo?</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Thầy/Cô có chắc chắn muốn xóa toàn bộ kết quả lượt chơi đang hiển thị để chuẩn bị cho lớp tiếp theo không?
                </p>
              </div>
              <div className="flex items-center gap-3 pt-2">
                <button
                  onClick={() => setIsClearConfirmOpen(false)}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                >
                  Hủy bỏ
                </button>
                <button
                  onClick={() => {
                    const targetIds = Array.from(new Set(sortedSessions.map((s) => s.gameId).filter(Boolean)));
                    if (targetIds.length === 0) targetIds.push(game.id);
                    targetIds.forEach((gId) => onClearSessions(gId));
                    setIsClearConfirmOpen(false);
                  }}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs cursor-pointer shadow-sm"
                >
                  Xác nhận xóa
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Google Sheets Setup Modal */}
        <GoogleSheetsSetupModal
          isOpen={isSheetsSetupOpen}
          onClose={() => setIsSheetsSetupOpen(false)}
          worksheetId={game.id}
          onConnectionSuccess={(cfg) => {
            setSheetsConfig((prev) => ({ ...prev, ...cfg }));
            if (sortedSessions.length > 0) handleSyncSheets();
          }}
        />

        {/* Printable Footer */}
        <div className="hidden print:flex justify-between items-end pt-8 text-xs">
          <div>
            <p className="italic text-slate-500">Ngày in: {new Date().toLocaleDateString('vi-VN')}</p>
          </div>
          <div className="text-center space-y-1">
            <p className="font-bold">GIÁO VIÊN BỘ MÔN TIN HỌC</p>
            <div className="h-16"></div>
            <p className="font-black text-sm">Nguyễn Ân Nhân</p>
          </div>
        </div>
      </div>
    </div>
  );
};
