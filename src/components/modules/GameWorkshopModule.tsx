import React from 'react';
import {
  Gamepad2,
  Sparkles,
  Trophy,
  RotateCcw,
  Volume2,
  Timer,
  Award,
  Play,
  Heart,
  HelpCircle,
  CheckCircle,
  XCircle,
  ChevronRight,
  Flame,
  Star,
  Printer,
  Copy,
  Check,
  Share2,
  BarChart3,
  Edit3,
  Plus,
  Trash2,
  ExternalLink,
  Eye,
  EyeOff,
  RefreshCw,
  AlertTriangle,
  BookOpen,
  Home,
  LogOut,
  FolderOpen,
  Database,
} from 'lucide-react';
import { ExitConfirmModal } from '../common/ExitConfirmModal';
import {
  GradeLevel,
  GameItem,
  GameType,
  GameQuestion,
  MemoryCardPair,
  MemoryCardPairType,
  StudentGameSession,
  LessonMaterial,
  ContentQualityAuditReport,
  CreationMode,
  LibraryQuestionBucket,
} from '../../types';
import { LibraryService, onLibraryUpdated, type FlattenedBankItem } from '../../services/libraryService';
import { BUCKET_LABELS, isLibraryItemApprovedByTeacher } from '../../utils/libraryCodec';
import { CURRICULUM_LESSONS, getCurriculumByGrade } from '../../data/curriculumData';
import {
  MaterialService,
  GameJobState,
  buildSlimMaterialSnapshot,
  sleepWithAbort,
} from '../../services/materialService';
import { sfx } from '../../utils/audioEffects';
import {
  getCardKindMeta,
  getPairTypeLabel,
  isMemoryCardGame,
} from '../../utils/memoryCardUtils';
import {
  GAME_TYPE_LIST,
  getGameDataBucket,
  getGameItemCount,
  getGameTypeMeta,
  hasValidGameContent,
} from '../../utils/gameMeta';
import {
  recommendGamesForMaterial,
  formatGradeAudienceHint,
  type GameRecommendationItem,
} from '../../utils/gameRecommendationEngine';
import { GameStageRouter } from '../games/GameStageRouter';
import { GameShareModal } from './GameShareModal';
import type { PublishSyncStatus } from './WorksheetShareModal';
import { GameEvaluationModal } from './GameEvaluationModal';
import { LessonSourceSelector } from './LessonSourceSelector';
import { useLessonMaterial } from '../../contexts/LessonMaterialContext';
import { getTeacherAuthHeaders, fetchWithTeacherAuth } from '../../utils/authToken';
import { generateShareCode } from '../../utils/shareUtils';
import {
  saveGameToCloud,
  setGamePublishStateInCloud,
  fetchAllGameSessionsFromCloudStrict,
  subscribeAllGameSessionsFromCloud,
  clearGameSessionsInCloud,
  deleteGameSessionInCloud,
  updateGameSessionInCloud,
} from '../../services/firestoreSyncService';

interface GameWorkshopModuleProps {
  currentGrade: GradeLevel;
  currentLesson: string;
  onLessonChange: (lesson: string) => void;
  onGradeChange?: (grade: GradeLevel) => void;
  onGradeAndLessonChange?: (grade: GradeLevel, lesson: string) => void;
  onOpenStudentGame?: (game: GameItem) => void;
  onGoHome?: () => void;
  onOpenLibrary?: () => void;
}

export const GameWorkshopModule: React.FC<GameWorkshopModuleProps> = ({
  currentGrade,
  currentLesson,
  onLessonChange,
  onGradeChange,
  onGradeAndLessonChange,
  onOpenStudentGame,
  onGoHome,
  onOpenLibrary,
}) => {
  const [selectedGameType, setSelectedGameType] = React.useState<GameType>('crossword');
  const [difficulty, setDifficulty] = React.useState<'Dễ' | 'Vừa' | 'Thử thách'>('Vừa');
  const [questionCount, setQuestionCount] = React.useState(5);
  const [loading, setLoading] = React.useState(false);

  const [game, setGame] = React.useState<GameItem>(() => ({
    id: `game-fresh-${Date.now()}`,
    title: `Trò chơi Tin học: ${currentLesson}`,
    grade: currentGrade,
    lessonTitle: currentLesson,
    gameType: 'crossword',
    difficulty: 'Vừa',
    questions: [],
    memoryPairs: [],
    matchingPairs: [],
    sequenceItems: [],
    crosswordItems: [],
    timePerQuestionSeconds: getGameTypeMeta('crossword').defaultTimeSeconds,
    createdAt: new Date().toISOString(),
  }));

  // Workflow & Modal states
  const [activeWorkflowStep, setActiveWorkflowStep] = React.useState<1 | 2 | 3 | 4 | 5>(1);
  const [isShareModalOpen, setIsShareModalOpen] = React.useState(false);
  const [isEvaluationModalOpen, setIsEvaluationModalOpen] = React.useState(false);
  const [sessions, setSessions] = React.useState<StudentGameSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = React.useState(false);
  const [sessionsLoadError, setSessionsLoadError] = React.useState<string | null>(null);
  const [isSessionsLive, setIsSessionsLive] = React.useState(false);
  const [isEditingQuestions, setIsEditingQuestions] = React.useState(false);

  // Source Material & Quality Audit State (Shared single source of truth across Worksheet & Game modules)
  const { activeMaterial, confirmationState } = useLessonMaterial();
  const [qualityReport, setQualityReport] = React.useState<ContentQualityAuditReport | null>(null);
  const [includeExtensionQuestions, setIncludeExtensionQuestions] = React.useState<boolean>(false);
  const [generationError, setGenerationError] = React.useState<string | null>(null);
  const [activeJob, setActiveJob] = React.useState<GameJobState | null>(null);
  const [elapsedMs, setElapsedMs] = React.useState<number>(0);
  const [batchStatusText, setBatchStatusText] = React.useState<string>('');
  const [serviceWaitUntil, setServiceWaitUntil] = React.useState<number | null>(null);
  const [serviceWaitSec, setServiceWaitSec] = React.useState<number>(0);
  const [publishingInProgress, setPublishingInProgress] = React.useState(false);
  const [publishStatus, setPublishStatus] = React.useState<PublishSyncStatus | null>(null);
  const [shareError, setShareError] = React.useState<string | null>(null);
  const [creationMode, setCreationMode] = React.useState<CreationMode>('library');
  const [libraryBucketItems, setLibraryBucketItems] = React.useState<FlattenedBankItem[]>([]);
  const [libraryLoading, setLibraryLoading] = React.useState(false);
  const [libraryNotice, setLibraryNotice] = React.useState<string | null>(null);
  const generatingRef = React.useRef(false);
  const genAbortRef = React.useRef<AbortController | null>(null);
  const genStartAtRef = React.useRef<number>(0);

  const selectedBucket = getGameDataBucket(selectedGameType) as LibraryQuestionBucket;

  const refreshLibraryAvailability = React.useCallback(async () => {
    if (!currentLesson) return;
    setLibraryLoading(true);
    try {
      const res = await LibraryService.listQuestionBankMerged({
        grade: currentGrade,
        lessonTitle: currentLesson,
        sourceMaterialId: activeMaterial?.id,
        analysisVersion: activeMaterial?.analysis?.analysisVersion,
      });
      setLibraryBucketItems(res.items.filter((it) => it.bucket === selectedBucket));
    } catch {
      setLibraryBucketItems([]);
    } finally {
      setLibraryLoading(false);
    }
  }, [currentGrade, currentLesson, selectedBucket, activeMaterial?.id, activeMaterial?.analysis?.analysisVersion]);

  React.useEffect(() => {
    refreshLibraryAvailability();
  }, [refreshLibraryAvailability]);

  React.useEffect(() => {
    return onLibraryUpdated(() => {
      refreshLibraryAvailability();
    });
  }, [refreshLibraryAvailability]);

  const availableInSelectedBucket = React.useMemo(
    () => libraryBucketItems.filter((it) => isLibraryItemApprovedByTeacher(it.item)).length,
    [libraryBucketItems]
  );
  const pendingInSelectedBucket = Math.max(0, libraryBucketItems.length - availableInSelectedBucket);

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
  // Client-side Question Bank cache keyed by materialId|version|difficulty|ext|bucket for instant 0-API game switching
  const bucketCacheRef = React.useRef<Map<string, GameItem>>(new Map());
  // Tracks teacher manual game choice per material version so recommendations never overwrite it
  const manualSelectionKeyRef = React.useRef<string | null>(null);
  const autoAppliedKeyRef = React.useRef<string | null>(null);

  // Instant, zero-API pedagogical recommendation computed from teacher-confirmed 4-frame analysis
  const gameRecommendation = React.useMemo(
    () =>
      recommendGamesForMaterial(
        activeMaterial,
        confirmationState.isConfirmed,
        confirmationState.hasFourFrames
      ),
    [
      activeMaterial,
      confirmationState.isConfirmed,
      confirmationState.hasFourFrames,
    ]
  );

  const recommendedMap = React.useMemo(() => {
    const map = new Map<GameType, GameRecommendationItem>();
    for (const rec of gameRecommendation.recommendations) {
      map.set(rec.gameType, rec);
    }
    return map;
  }, [gameRecommendation.recommendations]);

  const selectedRecommendation = recommendedMap.get(selectedGameType) || null;
  const selectedIneligibleReason =
    gameRecommendation.status === 'ready'
      ? gameRecommendation.ineligibleReasons[selectedGameType]
      : undefined;

  React.useEffect(() => {
    return () => {
      genAbortRef.current?.abort();
    };
  }, []);

  const buildClientCacheKey = React.useCallback(
    (bucket: string, diff = difficulty, ext = includeExtensionQuestions) => {
      const mId = activeMaterial?.id || '';
      const ver = activeMaterial?.analysis?.analysisVersion || '';
      return `${mId}|${ver}|${diff}|ext=${ext ? 1 : 0}|${bucket}`;
    },
    [activeMaterial?.id, activeMaterial?.analysis?.analysisVersion, difficulty, includeExtensionQuestions]
  );

  // Student playable state
  const [isPlaying, setIsPlaying] = React.useState(false);
  const [currentQIndex, setCurrentQIndex] = React.useState(0);
  const [score, setScore] = React.useState(0);
  const [streak, setStreak] = React.useState(0);
  const [selectedOption, setSelectedOption] = React.useState<number | null>(null);
  const [answered, setAnswered] = React.useState(false);
  const [isFinished, setIsFinished] = React.useState(false);
  const [timeLeft, setTimeLeft] = React.useState(20);
  const [studentMode, setStudentMode] = React.useState(false);
  const [memoryPlaySeed, setMemoryPlaySeed] = React.useState(0);
  const [memoryStats, setMemoryStats] = React.useState({ matched: 0, moves: 0, elapsed: 0 });
  const [arenaExitTarget, setArenaExitTarget] = React.useState<'workshop' | 'home' | null>(null);

  const handleStageScoreChange = React.useCallback(
    (stats: {
      score: number;
      streak: number;
      progressCount: number;
      elapsedSeconds: number;
      moves?: number;
    }) => {
      setScore((prev) => (prev === stats.score ? prev : stats.score));
      setStreak((prev) => (prev === stats.streak ? prev : stats.streak));
      const nextMatched = stats.progressCount;
      const nextMoves = stats.moves || 0;
      const nextElapsed = stats.elapsedSeconds;
      setMemoryStats((prev) =>
        prev.matched === nextMatched && prev.moves === nextMoves && prev.elapsed === nextElapsed
          ? prev
          : { matched: nextMatched, moves: nextMoves, elapsed: nextElapsed }
      );
    },
    []
  );

  const selectedMeta = getGameTypeMeta(selectedGameType);
  const currentMeta = getGameTypeMeta(game.gameType);
  const currentBucket = getGameDataBucket(game.gameType);
  const isSelectedMemory = selectedGameType === 'memory_card';
  const isCurrentGameMemory = isMemoryCardGame(game);
  const hasPlayableContent = hasValidGameContent(game);
  const currentItemCount = getGameItemCount(game);
  const memoryPairsList = game.memoryPairs || [];
  const matchingPairsList = game.matchingPairs || [];
  const sequenceItemsList = game.sequenceItems || [];
  const crosswordItemsList = game.crosswordItems || [];

  const [showQuestionSheet, setShowQuestionSheet] = React.useState(false);
  const [copiedQuestions, setCopiedQuestions] = React.useState(false);

  const handleCopyQuestions = () => {
    let text = `${currentMeta.teacherSheetTitle}: ${game.title}\n`;
    text += `KIỂU TRÒ CHƠI: ${currentMeta.shortName}\n`;
    text += `LỚP: ${currentGrade} • BÀI: ${currentLesson}\n`;
    text += `SỐ LƯỢNG: ${currentItemCount} ${currentMeta.unitLabel}\n\n`;

    if (currentBucket === 'memoryPairs') {
      memoryPairsList.forEach((p, idx) => {
        text += `Cặp ${idx + 1} [${getPairTypeLabel(p.pairType)}]:\n`;
        text += `  - Mặt A (${getCardKindMeta(p.cardA.cardKind).label}): ${p.cardA.icon ? `${p.cardA.icon} ` : ''}${p.cardA.text}\n`;
        text += `  - Mặt B (${getCardKindMeta(p.cardB.cardKind).label}): ${p.cardB.icon ? `${p.cardB.icon} ` : ''}${p.cardB.text}\n`;
        text += `  => Giải thích: ${p.explanation}\n`;
        if (p.sourceCitation) text += `  => Nguồn: ${p.sourceCitation}\n`;
        text += '\n';
      });
    } else if (currentBucket === 'matchingPairs') {
      matchingPairsList.forEach((p, idx) => {
        text += `Cặp ${idx + 1}:\n`;
        text += `  - Cột A: ${p.leftIcon ? `${p.leftIcon} ` : ''}${p.leftText}\n`;
        text += `  - Cột B: ${p.rightIcon ? `${p.rightIcon} ` : ''}${p.rightText}\n`;
        text += `  => Giải thích: ${p.explanation}\n`;
        if (p.sourceCitation) text += `  => Nguồn: ${p.sourceCitation}\n`;
        text += '\n';
      });
    } else if (currentBucket === 'sequenceItems') {
      sequenceItemsList.forEach((t, idx) => {
        text += `Bài ${idx + 1}: ${t.prompt}\n`;
        t.steps.forEach((step, sIdx) => {
          text += `  Bước ${sIdx + 1}: ${step}\n`;
        });
        text += `  => Giải thích: ${t.explanation}\n`;
        if (t.sourceCitation) text += `  => Nguồn: ${t.sourceCitation}\n`;
        text += '\n';
      });
    } else if (currentBucket === 'crosswordItems') {
      crosswordItemsList.forEach((c, idx) => {
        text += `Từ ${idx + 1}: ${c.displayAnswer} (${c.answer})\n`;
        text += `  - Gợi ý: ${c.clue}\n`;
        text += `  => Giải thích: ${c.explanation}\n`;
        if (c.sourceCitation) text += `  => Nguồn: ${c.sourceCitation}\n`;
        text += '\n';
      });
    } else {
      game.questions.forEach((q, idx) => {
        text += `Câu ${idx + 1}: ${q.question}\n`;
        q.options.forEach((opt, oIdx) => {
          text += `  ${String.fromCharCode(65 + oIdx)}. ${opt}\n`;
        });
        text += `  => Đáp án đúng: ${String.fromCharCode(65 + q.correctAnswerIndex)} - ${q.options[q.correctAnswerIndex]}\n`;
        text += `  => Giải thích: ${q.explanation}\n\n`;
      });
    }
    navigator.clipboard.writeText(text);
    setCopiedQuestions(true);
    setTimeout(() => setCopiedQuestions(false), 2000);
  };

  const availableLessons = CURRICULUM_LESSONS.filter((l) => l.grade === currentGrade);
  const gameTypesList = GAME_TYPE_LIST;

  // All 10 interactive game boards manage their own timers & stopwatches internally.

  // Guard against lesson bleeding: reset game cleanly when grade or lesson changes
  React.useEffect(() => {
    const meta = getGameTypeMeta(selectedGameType);
    setQualityReport(null);
    setGenerationError(null);
    setIsEditingQuestions(false);
    setCurrentQIndex(0);
    setScore(0);
    setStreak(0);
    setSelectedOption(null);
    setAnswered(false);
    setIsFinished(false);
    setTimeLeft(meta.defaultTimeSeconds);
    setIsPlaying(false);
    setMemoryStats({ matched: 0, moves: 0, elapsed: 0 });

    setGame({
      id: `game-fresh-${Date.now()}`,
      title: `${meta.shortName}: ${currentLesson}`,
      grade: currentGrade,
      lessonTitle: currentLesson,
      gameType: selectedGameType,
      difficulty,
      questions: [],
      memoryPairs: [],
      matchingPairs: [],
      sequenceItems: [],
      crosswordItems: [],
      timePerQuestionSeconds: meta.defaultTimeSeconds,
      createdAt: new Date().toISOString(),
    });
  }, [currentGrade, currentLesson]);

  // Clear previously generated content if material confirmation is invalidated or analysisVersion changes
  React.useEffect(() => {
    if (
      hasPlayableContent &&
      (!confirmationState.isConfirmed ||
        (game.sourceMaterialId && game.sourceMaterialId !== activeMaterial?.id) ||
        (game.analysisVersion && game.analysisVersion !== activeMaterial?.analysis?.analysisVersion))
    ) {
      const meta = getGameTypeMeta(game.gameType);
      setQualityReport(null);
      setGenerationError(null);
      resetPlayState(meta.defaultTimeSeconds);
      setGame((prev) => ({
        ...prev,
        id: `game-fresh-${Date.now()}`,
        questions: [],
        memoryPairs: [],
        matchingPairs: [],
        sequenceItems: [],
        crosswordItems: [],
        generationWarning: undefined,
        sourceMaterialId: undefined,
        analysisVersion: undefined,
      }));
    }
  }, [
    confirmationState.isConfirmed,
    activeMaterial?.id,
    activeMaterial?.analysis?.analysisVersion,
    hasPlayableContent,
    game.sourceMaterialId,
    game.analysisVersion,
  ]);

  const handleSelectGameType = (gtId: GameType, isManual = true) => {
    if (isManual && gameRecommendation.cacheKey) {
      manualSelectionKeyRef.current = gameRecommendation.cacheKey;
    }
    const nextMeta = getGameTypeMeta(gtId);
    const nextBucket = getGameDataBucket(gtId);
    const prevBucket = getGameDataBucket(selectedGameType);
    const switchingBucket = nextBucket !== prevBucket;
    setSelectedGameType(gtId);
    setGenerationError(null);

    if (!switchingBucket) {
      // Instant 0-API reuse across all 6 MCQ games (spin_wheel, treasure_hunt, fishing, car_racing, golden_bell, speed_quiz)
      setGame((prev) => ({
        ...prev,
        gameType: gtId,
        title: `${nextMeta.shortName}: ${currentLesson}`,
        timePerQuestionSeconds: nextMeta.defaultTimeSeconds,
      }));
      return;
    }

    // Check client-side Question Bank cache for the target specialized bucket
    const cacheKey = buildClientCacheKey(nextBucket);
    const cachedBucketGame = confirmationState.isConfirmed ? bucketCacheRef.current.get(cacheKey) : undefined;
    setIsEditingQuestions(false);
    resetPlayState(nextMeta.defaultTimeSeconds);

    if (cachedBucketGame && hasValidGameContent({ ...cachedBucketGame, gameType: gtId })) {
      setGame({
        ...cachedBucketGame,
        id: `game-cache-${gtId}-${Date.now()}`,
        gameType: gtId,
        title: `${nextMeta.shortName}: ${currentLesson}`,
        timePerQuestionSeconds: nextMeta.defaultTimeSeconds,
        cacheHit: true,
        generationSource: 'bank_cache',
      });
      setMemoryPlaySeed((s) => s + 1);
      return;
    }

    setQualityReport(null);
    setGame({
      id: `game-fresh-${Date.now()}`,
      title: `${nextMeta.shortName}: ${currentLesson}`,
      grade: currentGrade,
      lessonTitle: currentLesson,
      gameType: gtId,
      difficulty,
      questions: [],
      memoryPairs: [],
      matchingPairs: [],
      sequenceItems: [],
      crosswordItems: [],
      timePerQuestionSeconds: nextMeta.defaultTimeSeconds,
      createdAt: new Date().toISOString(),
    });
  };

  const handleApplyRecommendation = (rec: GameRecommendationItem) => {
    handleSelectGameType(rec.gameType, true);
    setQuestionCount(rec.suggestedCount);
    setDifficulty(rec.suggestedDifficulty);
  };

  // Auto-select the top pedagogically matched game ONCE per confirmed material version
  // when the teacher has NOT made a manual selection. Never auto-generates the game!
  const handleSelectGameTypeRef = React.useRef(handleSelectGameType);
  handleSelectGameTypeRef.current = handleSelectGameType;

  React.useEffect(() => {
    if (gameRecommendation.status !== 'ready') return;
    const topRec = gameRecommendation.recommendations[0];
    if (!topRec) return;
    const key = gameRecommendation.cacheKey;
    if (autoAppliedKeyRef.current === key) return;
    if (manualSelectionKeyRef.current === key) return;
    autoAppliedKeyRef.current = key;
    handleSelectGameTypeRef.current(topRec.gameType, false);
    setQuestionCount(topRec.suggestedCount);
    setDifficulty(topRec.suggestedDifficulty);
  }, [gameRecommendation]);

  const getGameJobStorageKey = React.useCallback(
    (matId?: string, gameType?: string) =>
      matId ? `tin_hoc_game_active_job_${matId}_${getGameDataBucket(gameType || selectedGameType)}` : '',
    [selectedGameType]
  );

  const persistGameJobLocally = React.useCallback((storageKey: string, job: GameJobState | null) => {
    if (!storageKey) return;
    try {
      if (!job) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify(job));
    } catch {}
  }, []);

  const readPersistedGameJob = React.useCallback((storageKey: string): { id?: string; snapshot?: GameJobState } | null => {
    if (!storageKey) return null;
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return null;
      if (raw.trim().startsWith('{')) {
        const parsed = JSON.parse(raw) as GameJobState;
        if (parsed && parsed.id) return { id: parsed.id, snapshot: parsed };
      }
      return { id: raw.trim() };
    } catch {
      return null;
    }
  }, []);

  React.useEffect(() => {
    if (!loading) return;
    const timer = window.setInterval(() => {
      if (genStartAtRef.current > 0) {
        setElapsedMs(Date.now() - genStartAtRef.current);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [loading]);

  // Recover paused/interrupted game job across reloads and serverless cold starts
  React.useEffect(() => {
    if (!activeMaterial?.id || loading || generatingRef.current) return;
    const key = getGameJobStorageKey(activeMaterial.id, selectedGameType);
    if (!key) return;
    const saved = readPersistedGameJob(key);
    if (!saved?.id) {
      setActiveJob(null);
      return;
    }
    let cancelled = false;
    MaterialService.getGameJob(saved.id).then((res) => {
      if (cancelled) return;
      const job = res?.job || saved.snapshot || null;
      if (!job) {
        persistGameJobLocally(key, null);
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
        persistGameJobLocally(key, job);
        if (job.status === 'paused_service' && job.nextRetryAt) {
          const t = Date.parse(job.nextRetryAt);
          if (Number.isFinite(t) && t > Date.now()) {
            setServiceWaitUntil(t);
          }
        }
        if (job.lastError) setGenerationError(job.lastError);
        const unit = getGameTypeMeta(selectedGameType).unitLabel;
        setBatchStatusText(
          job.status === 'paused_service'
            ? `Đang tạm dừng chờ phục hồi dịch vụ AI — đã giữ ${job.validItems.length}/${job.requestedCount} ${unit}.`
            : `Đã khôi phục tiến độ: ${job.validItems.length}/${job.requestedCount} ${unit} đã lưu.`
        );
      } else {
        persistGameJobLocally(key, null);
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
    getGameJobStorageKey,
    loading,
    persistGameJobLocally,
    readPersistedGameJob,
    selectedGameType,
  ]);

  const handleCancelGeneration = async () => {
    const jobToCancel = activeJob;
    genAbortRef.current?.abort();
    genAbortRef.current = null;
    generatingRef.current = false;
    setServiceWaitUntil(null);
    setGenerationError(null);
    setLoading(false);
    const unit = getGameTypeMeta(selectedGameType).unitLabel;
    setBatchStatusText(
      jobToCancel && jobToCancel.validItems.length > 0
        ? `Đã hủy tác vụ. ${jobToCancel.validItems.length} ${unit} hợp lệ vẫn được lưu trong Ngân hàng câu hỏi.`
        : 'Đã hủy tác vụ tạo trò chơi.'
    );
    if (jobToCancel?.id) {
      const storageKey = getGameJobStorageKey(jobToCancel.materialId, jobToCancel.gameType);
      persistGameJobLocally(storageKey, null);
      setActiveJob(null);
      await MaterialService.cancelGameJob(jobToCancel.id);
    }
  };

  const finalizeCompletedGame = async (
    generated: GameItem,
    controller: AbortController,
    cacheKey: string,
    forceRegenerate: boolean,
    expectedMeta: ReturnType<typeof getGameTypeMeta>
  ) => {
    if (controller.signal.aborted || !activeMaterial?.id) return;
    const normalizedGame: GameItem = {
      ...generated,
      gameType: selectedGameType,
      title: `${expectedMeta.shortName}: ${currentLesson}`,
      timePerQuestionSeconds: generated.timePerQuestionSeconds || expectedMeta.defaultTimeSeconds,
    };
    if (!hasValidGameContent(normalizedGame)) {
      throw new Error(
        `Máy chủ chưa trả về dữ liệu đúng kiểu "${expectedMeta.shortName}" (${expectedMeta.unitLabel}). Hệ thống tuyệt đối không tự chuyển sang trắc nghiệm thông thường — vui lòng thử tạo lại.`
      );
    }
    const withShareCode: GameItem = {
      ...normalizedGame,
      shareCode: normalizedGame.shareCode || generateShareCode('PIN'),
    };
    const prevCached = bucketCacheRef.current.get(cacheKey);
    if (!prevCached || getGameItemCount(withShareCode) >= getGameItemCount(prevCached) || forceRegenerate) {
      bucketCacheRef.current.set(cacheKey, withShareCode);
    }
    setGame(withShareCode);
    resetPlayState(withShareCode.timePerQuestionSeconds || expectedMeta.defaultTimeSeconds);
    setMemoryPlaySeed((s) => s + 1);

    setBatchStatusText('Đang kiểm tra đáp án và mã truy vết K/Y/C...');
    const audit = await MaterialService.auditQuality({
      content: withShareCode,
      grade: currentGrade,
      lessonTitle: currentLesson,
      materialId: activeMaterial.id,
      includeExtensionQuestions,
    });
    if (!controller.signal.aborted) {
      setQualityReport(audit);
      setBatchStatusText(`Đã hoàn thành ${getGameItemCount(withShareCode)}/${withShareCode.requestedCount || questionCount} ${expectedMeta.unitLabel}`);
    }
  };

  const runGameJobLoop = async (
    initialJob: GameJobState,
    controller: AbortController,
    storageKey: string,
    cacheKey: string,
    forceRegenerate: boolean,
    expectedMeta: ReturnType<typeof getGameTypeMeta>
  ) => {
    let currentJob = initialJob;
    setActiveJob(currentJob);
    persistGameJobLocally(storageKey, currentJob);
    const materialSnapshot = buildSlimMaterialSnapshot(activeMaterial);
    let safetySteps = 0;

    while (
      !controller.signal.aborted &&
      currentJob.status !== 'completed' &&
      currentJob.status !== 'cancelled' &&
      safetySteps < 15
    ) {
      safetySteps += 1;
      const missingNow = Math.max(0, currentJob.requestedCount - currentJob.validItems.length);
      const targetThis = Math.min(currentJob.batchSize, missingNow);
      const nextBatchNo = currentJob.batchesCompleted + 1;
      const displayTotal = Math.max(currentJob.batchesTotal, nextBatchNo);

      let stepRes: Awaited<ReturnType<typeof MaterialService.runGameJobNextBatch>> | null = null;
      let forceSmaller = false;

      for (let attempt = 0; attempt <= 2; attempt++) {
        if (controller.signal.aborted) return;
        const doneCount = currentJob.validItems.length;
        const shownBatchSize = Math.min(currentJob.batchSize, Math.max(1, currentJob.requestedCount - doneCount));
        setBatchStatusText(
          attempt > 0
            ? `Đang tự thử lại lô nhỏ hơn (${shownBatchSize} ${expectedMeta.unitLabel}) — đã hoàn thành ${doneCount}/${currentJob.requestedCount}...`
            : doneCount > 0
            ? `Đang tạo ${expectedMeta.unitLabel} (lô ${nextBatchNo}/${displayTotal}, ${shownBatchSize}/lô) — đã hoàn thành ${doneCount}/${currentJob.requestedCount}...`
            : `Đang tạo ${shownBatchSize} ${expectedMeta.unitLabel} (${expectedMeta.shortName})...`
        );

        stepRes = await MaterialService.runGameJobNextBatch(currentJob.id, {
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
          persistGameJobLocally(storageKey, currentJob);
        }

        if (stepRes.ok) {
          setServiceWaitUntil(null);
          // Immediately persist valid batch items to Cloud Firestore (even before full game completes!)
          if (stepRes.savedBankEntry) {
            const cr = await LibraryService.syncBatchEntryToCloud(stepRes.savedBankEntry);
            const doneNow = currentJob.validItems.length;
            setBatchStatusText(
              cr.ok
                ? `Đã lưu đợt ${doneNow}/${currentJob.requestedCount} ${expectedMeta.unitLabel} vào Kho học liệu & Cloud Firestore.`
                : `Đã giữ ${doneNow}/${currentJob.requestedCount} ${expectedMeta.unitLabel} (chờ đồng bộ Cloud Firestore — 0 lượt gọi AI).`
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
        if (stepRes.allModelsOverloaded || serverWaitMs > 15000) {
          if (serverWaitMs > 0) {
            setServiceWaitUntil(Date.now() + serverWaitMs);
          } else if (currentJob.nextRetryAt) {
            const t = Date.parse(currentJob.nextRetryAt);
            if (Number.isFinite(t) && t > Date.now()) setServiceWaitUntil(t);
          }
          break;
        }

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
          `Đang chờ phục hồi dịch vụ AI (Mã ${stepRes.status || 'Mạng'}). Tự thử lại sau ${Math.ceil(backoffMs / 1000)}s — đã giữ ${currentJob.validItems.length}/${currentJob.requestedCount} ${expectedMeta.unitLabel}...`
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
          stepRes?.error || `Dịch vụ AI tạm thời gián đoạn. Các ${expectedMeta.unitLabel} đã tạo vẫn được lưu an toàn.`
        );
        setBatchStatusText(
          stepRes?.servicePaused
            ? `Đang chờ phục hồi dịch vụ AI — đã giữ ${currentJob.validItems.length}/${currentJob.requestedCount} ${expectedMeta.unitLabel}. Nhấn "Tiếp tục" để chỉ tạo phần còn thiếu.`
            : `Tạm dừng ở ${currentJob.validItems.length}/${currentJob.requestedCount} ${expectedMeta.unitLabel}. Nhấn "Tiếp tục" để chỉ tạo phần còn thiếu.`
        );
        return;
      }

      if (currentJob.status === 'completed' && stepRes.game) {
        setServiceWaitUntil(null);
        persistGameJobLocally(storageKey, null);
        setActiveJob(null);
        await finalizeCompletedGame(stepRes.game, controller, cacheKey, forceRegenerate, expectedMeta);
        return;
      }
    }
  };

  const handleResumeJob = async () => {
    if (generatingRef.current || !activeJob || !activeMaterial?.id) return;
    const expectedMeta = getGameTypeMeta(selectedGameType);
    const targetBucket = getGameDataBucket(selectedGameType);
    const cacheKey = buildClientCacheKey(targetBucket);
    const storageKey = getGameJobStorageKey(activeMaterial.id, selectedGameType);

    const controller = new AbortController();
    genAbortRef.current?.abort();
    genAbortRef.current = controller;
    generatingRef.current = true;
    genStartAtRef.current = Date.now();
    setElapsedMs(0);
    setGenerationError(null);
    setLoading(true);
    try {
      await runGameJobLoop(activeJob, controller, storageKey, cacheKey, false, expectedMeta);
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return;
      setGenerationError(err?.message || 'Không thể tiếp tục tác vụ tạo trò chơi. Vui lòng thử lại.');
    } finally {
      if (genAbortRef.current === controller) {
        genAbortRef.current = null;
      }
      generatingRef.current = false;
      setLoading(false);
    }
  };

  // Build game strictly from Kho học liệu (0 Gemini calls, NEVER converts MCQs into specialized game structures)
  const handleBuildGameFromLibrary = async () => {
    if (generatingRef.current) return;
    setGenerationError(null);
    setLibraryNotice(null);
    setBatchStatusText('');
    generatingRef.current = true;
    setLoading(true);
    const expectedMeta = getGameTypeMeta(selectedGameType);
    try {
      const res = await LibraryService.buildGameFromBank({
        grade: currentGrade,
        lessonTitle: currentLesson,
        gameType: selectedGameType,
        difficulty,
        questionCount,
        selectionMode: 'random',
        sourceMaterialId: activeMaterial?.id,
        analysisVersion: activeMaterial?.analysis?.analysisVersion,
      });
      const builtGame: GameItem = {
        ...res.game,
        gameType: selectedGameType,
        title: `${expectedMeta.shortName}: ${currentLesson}`,
        timePerQuestionSeconds: res.game.timePerQuestionSeconds || expectedMeta.defaultTimeSeconds,
        shareCode: res.game.shareCode || generateShareCode('PIN'),
        generationSource: 'library',
      };
      setGame(builtGame);
      resetPlayState(builtGame.timePerQuestionSeconds || expectedMeta.defaultTimeSeconds);
      setMemoryPlaySeed((s) => s + 1);
      setQualityReport(null);
      setLibraryNotice(
        res.warning ||
          `Đã tạo trò chơi "${expectedMeta.shortName}" từ Kho học liệu (${getGameItemCount(builtGame)} ${expectedMeta.unitLabel}, 0 lượt gọi AI).`
      );
      refreshLibraryAvailability().catch(() => {});
    } catch (err: any) {
      setGenerationError(
        err?.message ||
          `Chưa có đủ dữ liệu ${expectedMeta.unitLabel} trong Kho học liệu cho trò chơi "${expectedMeta.shortName}".`
      );
    } finally {
      generatingRef.current = false;
      setLoading(false);
    }
  };

  // Generate game strictly grounded in Source Material via resumable batched game-jobs (NO ungrounded fallback, NO MCQ fallback)
  const handleGenerateFromMaterial = async (forceRegenerate = false) => {
    if (generatingRef.current) return;
    setGenerationError(null);
    setBatchStatusText('');
    if (!activeMaterial || !activeMaterial.analysis || !confirmationState.hasFourFrames) {
      setGenerationError(
        'Vui lòng tải/chọn nguồn tài liệu và phân tích đầy đủ 4 khung bài học trước khi tạo trò chơi.'
      );
      return;
    }
    if (!confirmationState.isConfirmed) {
      setGenerationError(
        'Vui lòng kiểm tra 4 khung phân tích và nhấn "XÁC NHẬN NỘI DUNG ĐÚNG BÀI HỌC" trước khi tạo trò chơi.'
      );
      return;
    }

    const expectedMeta = getGameTypeMeta(selectedGameType);
    const targetBucket = getGameDataBucket(selectedGameType);
    const cacheKey = buildClientCacheKey(targetBucket);

    // Client-side instant hit if teacher didn't ask for forceRegenerate and cache already has enough items
    if (!forceRegenerate) {
      const memCached = bucketCacheRef.current.get(cacheKey);
      if (memCached && getGameItemCount({ ...memCached, gameType: selectedGameType }) >= questionCount) {
        const sliced: GameItem = {
          ...memCached,
          id: `game-mem-${selectedGameType}-${Date.now()}`,
          gameType: selectedGameType,
          title: `${expectedMeta.shortName}: ${currentLesson}`,
          timePerQuestionSeconds: expectedMeta.defaultTimeSeconds,
          questions: targetBucket === 'questions' ? (memCached.questions || []).slice(0, questionCount) : [],
          memoryPairs: targetBucket === 'memoryPairs' ? (memCached.memoryPairs || []).slice(0, questionCount) : memCached.memoryPairs,
          matchingPairs: targetBucket === 'matchingPairs' ? (memCached.matchingPairs || []).slice(0, questionCount) : memCached.matchingPairs,
          sequenceItems: targetBucket === 'sequenceItems' ? (memCached.sequenceItems || []).slice(0, questionCount) : memCached.sequenceItems,
          crosswordItems: targetBucket === 'crosswordItems' ? (memCached.crosswordItems || []).slice(0, questionCount) : memCached.crosswordItems,
          requestedCount: questionCount,
          actualCount: questionCount,
          cacheHit: true,
          generationSource: 'bank_cache',
        };
        setGame(sliced);
        resetPlayState(expectedMeta.defaultTimeSeconds);
        setMemoryPlaySeed((s) => s + 1);
        return;
      }
    }

    const controller = new AbortController();
    genAbortRef.current?.abort();
    genAbortRef.current = controller;
    generatingRef.current = true;
    genStartAtRef.current = Date.now();
    setElapsedMs(0);
    setLoading(true);
    setBatchStatusText('Đang chuẩn bị nội dung nguồn...');

    const storageKey = getGameJobStorageKey(activeMaterial.id, selectedGameType);
    const materialSnapshot = buildSlimMaterialSnapshot(activeMaterial);
    try {
      const init = await MaterialService.createGameJob({
        materialId: activeMaterial.id,
        analysisVersion: activeMaterial.analysis.analysisVersion,
        grade: currentGrade,
        lessonTitle: currentLesson,
        gameType: selectedGameType,
        questionCount,
        difficulty,
        includeExtensionQuestions,
        forceRegenerate,
        materialSnapshot,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      if (init.job.status === 'completed' && init.game) {
        persistGameJobLocally(storageKey, null);
        setActiveJob(null);
        await finalizeCompletedGame(init.game, controller, cacheKey, forceRegenerate, expectedMeta);
        return;
      }

      persistGameJobLocally(storageKey, init.job);
      await runGameJobLoop(init.job, controller, storageKey, cacheKey, forceRegenerate, expectedMeta);
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) {
        return;
      }
      const msg =
        err?.message ||
        'Không thể tạo trò chơi từ tài liệu nguồn. Vui lòng kiểm tra kết nối Gemini AI hoặc nội dung đã xác nhận rồi thử lại.';
      setGenerationError(msg);
      setQualityReport(null);
    } finally {
      if (genAbortRef.current === controller) {
        genAbortRef.current = null;
      }
      generatingRef.current = false;
      setLoading(false);
    }
  };

  const resetPlayState = (seconds?: number) => {
    setCurrentQIndex(0);
    setScore(0);
    setStreak(0);
    setSelectedOption(null);
    setAnswered(false);
    setIsFinished(false);
    setTimeLeft(seconds ?? game.timePerQuestionSeconds ?? 20);
    setIsPlaying(false);
    setMemoryStats({ matched: 0, moves: 0, elapsed: 0 });
  };

  const handleStartGame = () => {
    if (!hasPlayableContent) {
      setGenerationError(
        `Chưa có dữ liệu ${selectedMeta.unitLabel} cho trò chơi "${selectedMeta.shortName}". Vui lòng xác nhận tài liệu bài học và nhấn "Tạo trò chơi từ tài liệu" trước!`
      );
      return;
    }
    setGenerationError(null);
    sfx.playClick();
    resetPlayState();
    setMemoryPlaySeed((s) => s + 1);
    setIsPlaying(true);
  };

  const handleSelectOption = (idx: number) => {
    if (answered) return;
    const currentQ = game.questions[currentQIndex];
    if (!currentQ) return;
    setSelectedOption(idx);
    setAnswered(true);

    const isCorrect = idx === currentQ.correctAnswerIndex;

    if (isCorrect) {
      sfx.playCorrect();
      setScore((prev) => prev + 100 + streak * 20);
      setStreak((prev) => prev + 1);
    } else {
      sfx.playWrong();
      setStreak(0);
    }
  };

  const handleNextQuestion = () => {
    sfx.playClick();
    if (currentQIndex < game.questions.length - 1) {
      setCurrentQIndex((prev) => prev + 1);
      setSelectedOption(null);
      setAnswered(false);
      setTimeLeft(game.timePerQuestionSeconds || 20);
    } else {
      sfx.playFanfare();
      setIsFinished(true);
    }
  };

  // Fetch & merge student game sessions from Cloud Firestore + Express + local
  const fetchSessions = React.useCallback(async (gameId: string) => {
    const mergedMap = new Map<string, StudentGameSession>();
    const addItems = (items: StudentGameSession[], fromLocal = false) => {
      for (const item of items) {
        if (item && item.id) {
          const existing = mergedMap.get(item.id);
          if (!existing) {
            mergedMap.set(item.id, item);
          } else if (!fromLocal) {
            if (item.verifiedByServer || !existing.verifiedByServer) {
              mergedMap.set(item.id, item);
            }
          }
        }
      }
    };

    setSessionsLoading(true);
    setSessionsLoadError(null);
    let expressOk = false;
    let cloudOk = false;
    let lastError = '';

    // Baseline fallback from localStorage (never overwrites remote records)
    if (gameId) {
      try {
        const local = JSON.parse(localStorage.getItem(`tin_hoc_game_sessions_${gameId}`) || '[]');
        if (Array.isArray(local)) addItems(local, true);
      } catch {}
    }

    try {
      const allRes = await fetchWithTeacherAuth('/api/game-sessions');
      if (allRes.ok) {
        const data = await allRes.json();
        if (Array.isArray(data.sessions)) {
          addItems(data.sessions, false);
        }
        expressOk = true;
      } else if (gameId) {
        const res = await fetchWithTeacherAuth(`/api/games/${gameId}/sessions`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.sessions)) {
            addItems(data.sessions, false);
          }
          expressOk = true;
        } else {
          lastError = `Máy chủ trả về lỗi (${res.status}).`;
        }
      } else {
        lastError = `Máy chủ trả về lỗi (${allRes.status}).`;
      }
    } catch (err: any) {
      lastError = err?.message || 'Không kết nối được máy chủ trò chơi.';
      // Fallback to Cloud/local
    }

    try {
      const cloudSessions = await fetchAllGameSessionsFromCloudStrict();
      addItems(cloudSessions, false);
      cloudOk = true;
    } catch (err: any) {
      if (!lastError) lastError = err?.message || 'Không kết nối được Cloud Firestore.';
      console.warn('Could not fetch game sessions from Cloud Firestore:', err);
    }

    const sorted = Array.from(mergedMap.values()).sort(
      (a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime()
    );
    setSessions(sorted);
    if (!expressOk && !cloudOk) {
      setSessionsLoadError(
        `Không thể tải kết quả trò chơi mới nhất (${lastError || 'lỗi mạng hoặc quyền truy cập'}). Vui lòng nhấn "Làm mới kết quả" để thử lại.`
      );
    }
    setSessionsLoading(false);
  }, []);

  React.useEffect(() => {
    fetchSessions(game.id);
  }, [game.id, fetchSessions]);

  // Live real-time listener ONLY while Evaluation modal is open (quota-bounded limit 500)
  React.useEffect(() => {
    if (!isEvaluationModalOpen) {
      setIsSessionsLive(false);
      return;
    }
    const unsubscribe = subscribeAllGameSessionsFromCloud(
      (cloudList) => {
        setIsSessionsLive(true);
        setSessionsLoadError(null);
        setSessions((prev) => {
          const map = new Map<string, StudentGameSession>();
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
            (a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime()
          );
        });
      },
      () => {
        setIsSessionsLive(false);
      }
    );
    return () => {
      setIsSessionsLive(false);
      unsubscribe();
    };
  }, [isEvaluationModalOpen]);

  // Publish & generate link/PIN (persist to Cloud Firestore + Express before opening share modal)
  const publishGameInternal = async (publishedGame: GameItem) => {
    setPublishingInProgress(true);
    setShareError(null);
    setGenerationError(null);
    try {
      setGame(publishedGame);

      const headersPromise = getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
      const [cloudRes, serverRes] = await Promise.allSettled([
        saveGameToCloud(publishedGame),
        headersPromise.then(async (headers) => {
          const res = await fetch('/api/games/share', {
            method: 'POST',
            headers,
            body: JSON.stringify({ game: publishedGame }),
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

      let finalGame = publishedGame;
      if (serverRes.status === 'fulfilled') {
        const returnedCode =
          serverRes.value?.shareCode || serverRes.value?.game?.shareCode;
        if (returnedCode && returnedCode !== publishedGame.shareCode) {
          finalGame = { ...publishedGame, shareCode: returnedCode };
          setGame(finalGame);
          if (cloudSaved) {
            saveGameToCloud(finalGame).catch(() => {});
          }
        }
        fetchSessions(finalGame.id);
      }

      if (cloudSaved || serverSaved) {
        try {
          localStorage.setItem(`tin_hoc_shared_game_${finalGame.id}`, JSON.stringify(finalGame));
          if (finalGame.shareCode) {
            localStorage.setItem(`tin_hoc_shared_game_${finalGame.shareCode}`, JSON.stringify(finalGame));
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
        setShareError(`Không thể xuất bản trò chơi. ${detail}`);
        return;
      }

      setIsShareModalOpen(true);
    } finally {
      setPublishingInProgress(false);
    }
  };

  const handlePublishAndShare = async () => {
    if (!hasPlayableContent) {
      setGenerationError(
        isSelectedMemory
          ? 'Chưa có bộ cặp thẻ Lật thẻ ghép đôi để xuất bản. Vui lòng tạo trò chơi từ tài liệu nguồn trước!'
          : 'Chưa có câu hỏi trò chơi để xuất bản. Vui lòng tạo trò chơi từ tài liệu nguồn trước!'
      );
      return;
    }
    sfx.playClick();
    const publishedGame: GameItem = {
      ...game,
      shareCode: game.shareCode || generateShareCode('PIN'),
      isPublished: true,
      publishedAt: new Date().toISOString(),
    };
    await publishGameInternal(publishedGame);
  };

  const handleRetryPublishGame = async () => {
    const publishedGame: GameItem = {
      ...game,
      shareCode: game.shareCode || generateShareCode('PIN'),
      isPublished: true,
      publishedAt: game.publishedAt || new Date().toISOString(),
    };
    await publishGameInternal(publishedGame);
  };

  const handleToggleGamePublish = async (nextPublished: boolean) => {
    const headersPromise = getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
    const [cloudRes, serverRes] = await Promise.allSettled([
      setGamePublishStateInCloud(game.id, nextPublished),
      headersPromise.then(async (headers) => {
        const res = await fetch(`/api/games/${encodeURIComponent(game.id)}/publish`, {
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
      throw new Error('Không thể cập nhật trạng thái phòng chơi. Thầy/Cô vui lòng kiểm tra đăng nhập và kết nối mạng.');
    }

    const updated: GameItem = {
      ...game,
      isPublished: nextPublished,
      publishedAt: nextPublished ? new Date().toISOString() : game.publishedAt,
    };
    setGame(updated);
    try {
      localStorage.setItem(`tin_hoc_shared_game_${updated.id}`, JSON.stringify(updated));
      if (updated.shareCode) {
        localStorage.setItem(`tin_hoc_shared_game_${updated.shareCode}`, JSON.stringify(updated));
      }
    } catch {}
    setPublishStatus({
      cloudSaved,
      serverSaved,
      cloudError: cloudRes.status === 'rejected' ? cloudRes.reason?.message : undefined,
      serverError: serverRes.status === 'rejected' ? serverRes.reason?.message : undefined,
    });
  };

  const handleDeleteSession = async (sessionId: string, targetGameId?: string) => {
    const sess = sessions.find((s) => s.id === sessionId);
    const gId = targetGameId || sess?.gameId || game.id;
    setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    try {
      const local = JSON.parse(localStorage.getItem(`tin_hoc_game_sessions_${gId}`) || '[]');
      localStorage.setItem(
        `tin_hoc_game_sessions_${gId}`,
        JSON.stringify(local.filter((s: StudentGameSession) => s.id !== sessionId))
      );
    } catch {}

    await deleteGameSessionInCloud(gId, sessionId).catch(() => {});
    try {
      await fetchWithTeacherAuth(`/api/games/${gId}/sessions/${sessionId}`, { method: 'DELETE' });
    } catch {}
  };

  const handleUpdateSession = async (
    sessionId: string,
    updates: Partial<StudentGameSession>,
    targetGameId?: string
  ) => {
    const sess = sessions.find((s) => s.id === sessionId);
    const gId = targetGameId || sess?.gameId || game.id;
    const updated = sessions.map((s) => (s.id === sessionId ? { ...s, ...updates } : s));
    setSessions(updated);
    try {
      const scoped = updated.filter((s) => s.gameId === gId);
      localStorage.setItem(`tin_hoc_game_sessions_${gId}`, JSON.stringify(scoped));
    } catch {}

    await updateGameSessionInCloud(gId, sessionId, updates).catch((err) =>
      console.warn('Cloud update game session warning:', err)
    );
    try {
      await fetchWithTeacherAuth(`/api/games/${gId}/sessions/${sessionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
    } catch (err) {
      console.warn('Server update game session warning:', err);
    }
  };

  const handleClearSessions = async (targetGameId?: string) => {
    const gId = targetGameId || game.id;
    await clearGameSessionsInCloud(gId).catch(() => {});
    try {
      await fetchWithTeacherAuth(`/api/games/${gId}/sessions`, { method: 'DELETE' });
    } catch {}
    localStorage.removeItem(`tin_hoc_game_sessions_${gId}`);
    setSessions((prev) => prev.filter((s) => s.gameId !== gId));
  };

  // Question editing helpers
  const handleAddQuestion = () => {
    const newQ: GameQuestion = {
      id: `q-custom-${Date.now()}`,
      question: `Câu ${game.questions.length + 1}: Câu hỏi mới môn Tin học`,
      options: ['Phương án A', 'Phương án B', 'Phương án C', 'Phương án D'],
      correctAnswerIndex: 0,
      explanation: 'Giải thích chi tiết cho đáp án đúng.',
      hint: 'Gợi ý nhẹ nhàng cho học sinh',
      icon: '💡',
    };
    setGame({
      ...game,
      questions: [...game.questions, newQ],
    });
  };

  const handleDeleteQuestion = (idx: number) => {
    if (game.questions.length <= 1) return;
    setGame({
      ...game,
      questions: game.questions.filter((_, i) => i !== idx),
    });
  };

  const handleUpdateQuestion = (idx: number, field: keyof GameQuestion, value: any) => {
    const updated = [...game.questions];
    updated[idx] = { ...updated[idx], [field]: value };
    setGame({
      ...game,
      questions: updated,
    });
  };

  const handleUpdateOption = (qIdx: number, oIdx: number, value: string) => {
    const updated = [...game.questions];
    const newOptions = [...updated[qIdx].options];
    newOptions[oIdx] = value;
    updated[qIdx] = { ...updated[qIdx], options: newOptions };
    setGame({
      ...game,
      questions: updated,
    });
  };

  // Memory Card Pair editing helpers
  const handleAddMemoryPair = () => {
    const newPair: MemoryCardPair = {
      id: `pair-custom-${Date.now()}`,
      pairType: 'term_usage',
      cardA: { text: `Thuật ngữ ${memoryPairsList.length + 1}`, icon: '💡', cardKind: 'term' },
      cardB: { text: `Công dụng / Giải thích ${memoryPairsList.length + 1}`, cardKind: 'usage' },
      explanation: 'Giải thích ngắn gọn vì sao 2 thẻ này ghép đúng với nhau.',
      lessonTitle: currentLesson,
      sourceMaterialId: game.sourceMaterialId,
      analysisVersion: game.analysisVersion,
    };
    setGame({
      ...game,
      memoryPairs: [...memoryPairsList, newPair],
    });
  };

  const handleDeleteMemoryPair = (idx: number) => {
    if (memoryPairsList.length <= 1) return;
    setGame({
      ...game,
      memoryPairs: memoryPairsList.filter((_, i) => i !== idx),
    });
  };

  const handleUpdateMemoryPair = (idx: number, updater: (pair: MemoryCardPair) => MemoryCardPair) => {
    const updated = [...memoryPairsList];
    updated[idx] = updater(updated[idx]);
    setGame({
      ...game,
      memoryPairs: updated,
    });
  };

  const handleUpdateMemoryPairType = (idx: number, pairType: MemoryCardPairType) => {
    const kindMap: Record<MemoryCardPairType, { a: MemoryCardPair['cardA']['cardKind']; b: MemoryCardPair['cardB']['cardKind'] }> = {
      term_usage: { a: 'term', b: 'usage' },
      concept_explanation: { a: 'concept', b: 'explanation' },
      image_label: { a: 'image', b: 'label' },
    };
    const kinds = kindMap[pairType];
    handleUpdateMemoryPair(idx, (pair) => ({
      ...pair,
      pairType,
      cardA: { ...pair.cardA, cardKind: kinds.a },
      cardB: { ...pair.cardB, cardKind: kinds.b },
    }));
  };

  const currentQ: GameQuestion = game.questions[currentQIndex] || game.questions[0];

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-12">
      {/* Module Title Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-3xl bg-linear-to-r from-emerald-500/10 via-teal-500/10 to-sky-500/10 border border-emerald-200/80 no-print">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500 text-white flex items-center justify-center shadow-md shadow-emerald-200 shrink-0">
            <Gamepad2 className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-black text-slate-900 tracking-tight">
                XƯỞNG TRÒ CHƠI TIN HỌC TIỂU HỌC
              </h2>
              <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200 uppercase">
                10 Game & Đấu Trường
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Quy trình khép kín: Tạo game → Chơi thử → Xuất bản link/PIN → Học sinh thi đấu → Giáo viên xem kết quả
            </p>
          </div>
        </div>

        {/* Action Buttons Top Bar */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Step 3: Xuất bản & Tạo Link */}
          <button
            onClick={handlePublishAndShare}
            disabled={publishingInProgress}
            className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-wait text-white font-black text-xs shadow-md shadow-indigo-200 transition-all hover:scale-102 cursor-pointer"
            title="Xuất bản game, tạo link và mã PIN cho học sinh"
          >
            {publishingInProgress ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Share2 className="w-4 h-4" />
            )}
            <span>{publishingInProgress ? 'Đang xuất bản...' : 'Xuất Bản & Tạo Link'}</span>
          </button>

          {/* Step 5: Xem Kết Quả & Bảng Xếp Hạng */}
          <button
            onClick={() => setIsEvaluationModalOpen(true)}
            className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-black text-xs shadow-md shadow-teal-200 transition-all hover:scale-102 cursor-pointer relative"
            title="Xem kết quả, bục vinh danh và phân tích câu hỏi khó/dễ"
          >
            <Trophy className="w-4 h-4 text-amber-300" />
            <span>Bảng Xếp Hạng & Kết Quả</span>
            {sessions.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-amber-400 text-slate-950 font-black text-[10px]">
                {sessions.length}
              </span>
            )}
          </button>

          {/* Step 4: Mở Cổng Học Sinh Chơi */}
          <button
            onClick={() => {
              if (!hasPlayableContent) {
                setGenerationError(
                  isSelectedMemory
                    ? 'Chưa có bộ cặp thẻ Lật thẻ ghép đôi để mở cho học sinh. Vui lòng tạo trò chơi từ tài liệu nguồn trước!'
                    : 'Chưa có câu hỏi trò chơi để mở cho học sinh. Vui lòng tạo trò chơi từ tài liệu nguồn trước!'
                );
                return;
              }
              setGenerationError(null);
              if (onOpenStudentGame) onOpenStudentGame(game);
              else setStudentMode(true);
            }}
            className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs shadow-md shadow-amber-300/30 transition-all cursor-pointer"
            title="Mở giao diện đấu trường của học sinh"
          >
            <Gamepad2 className="w-4 h-4" />
            <span>Mở Cổng Học Sinh</span>
          </button>

          {/* Edit Questions / Cards Toggle */}
          <button
            onClick={() => setIsEditingQuestions(!isEditingQuestions)}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer border ${
              isEditingQuestions
                ? 'bg-indigo-100 text-indigo-900 border-indigo-300 font-black'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
            title={
              currentBucket === 'memoryPairs'
                ? 'Chỉnh sửa các cặp thẻ lật ghép đôi'
                : currentBucket === 'questions'
                ? 'Chỉnh sửa nội dung câu hỏi và đáp án'
                : `Xem thông tin ${currentMeta.unitLabel} của ${currentMeta.shortName}`
            }
          >
            <Edit3 className="w-3.5 h-3.5 text-indigo-600" />
            <span>
              {currentBucket === 'memoryPairs'
                ? isEditingQuestions
                  ? 'Đang sửa cặp thẻ'
                  : 'Sửa cặp thẻ'
                : currentBucket === 'questions'
                ? isEditingQuestions
                  ? 'Đang sửa câu hỏi'
                  : 'Sửa câu hỏi'
                : isEditingQuestions
                ? `Đang xem ${currentMeta.unitLabel}`
                : `Xem ${currentMeta.unitLabel}`}
            </span>
          </button>
        </div>
      </div>

      {/* Inline Share Error Banner */}
      {shareError && (
        <div className="no-print p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs font-semibold">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{shareError}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handlePublishAndShare}
              disabled={publishingInProgress}
              className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-[11px] cursor-pointer disabled:opacity-60 flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${publishingInProgress ? 'animate-spin' : ''}`} />
              Thử lại xuất bản
            </button>
            <button
              onClick={() => setShareError(null)}
              className="p-1 rounded-lg hover:bg-amber-200/60 text-amber-800 cursor-pointer"
              aria-label="Đóng thông báo"
            >
              <XCircle className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* 5-STEP WORKFLOW STEPPER BANNER */}
      <div className="p-4 sm:p-5 rounded-3xl bg-white border border-slate-200/90 shadow-xs space-y-3 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-600" />
            <span className="text-xs font-black text-slate-800 uppercase tracking-wide">
              QUY TRÌNH NGHIỆP VỤ 5 BƯỚC:
            </span>
            <span className="hidden md:inline-block text-xs font-extrabold text-emerald-800 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
              TẠO GAME → CHƠI THỬ → XUẤT BẢN → HỌC SINH CHƠI → XEM KẾT QUẢ
            </span>
          </div>
          <span className="text-[11px] text-slate-500 font-semibold">
            Bấm chọn từng bước để điều hướng
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          {/* Bước 1 */}
          <button
            onClick={() => {
              setActiveWorkflowStep(1);
              setIsPlaying(false);
            }}
            className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
              activeWorkflowStep === 1
                ? 'bg-emerald-50 border-emerald-400 text-emerald-950 font-bold ring-2 ring-emerald-200 shadow-xs'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                1
              </span>
              <span className="font-black text-xs uppercase tracking-tight">TẠO GAME</span>
            </div>
            <p className="text-[10px] text-slate-500 mt-1 truncate">Chọn bài & 10 dạng game</p>
          </button>

          {/* Bước 2 */}
          <button
            onClick={() => {
              setActiveWorkflowStep(2);
              handleStartGame();
            }}
            className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
              activeWorkflowStep === 2
                ? 'bg-sky-50 border-sky-400 text-sky-950 font-bold ring-2 ring-sky-200 shadow-xs'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-sky-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                2
              </span>
              <span className="font-black text-xs uppercase tracking-tight">CHƠI THỬ</span>
            </div>
            <p className="text-[10px] text-slate-500 mt-1 truncate">Kiểm tra âm thanh, đố vui</p>
          </button>

          {/* Bước 3 */}
          <button
            onClick={() => {
              setActiveWorkflowStep(3);
              handlePublishAndShare();
            }}
            className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
              activeWorkflowStep === 3
                ? 'bg-indigo-50 border-indigo-400 text-indigo-950 font-bold ring-2 ring-indigo-200 shadow-xs'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                3
              </span>
              <span className="font-black text-xs uppercase tracking-tight">XUẤT BẢN & LINK</span>
            </div>
            <p className="text-[10px] text-slate-500 mt-1 truncate">Tạo PIN, link & QR code</p>
          </button>

          {/* Bước 4 */}
          <button
            onClick={() => {
              if (!hasPlayableContent) {
                setGenerationError(
                  isSelectedMemory
                    ? 'Chưa có bộ cặp thẻ Lật thẻ ghép đôi để mở cho học sinh. Vui lòng tạo trò chơi từ tài liệu nguồn trước!'
                    : 'Chưa có câu hỏi trò chơi để mở cho học sinh. Vui lòng tạo trò chơi từ tài liệu nguồn trước!'
                );
                return;
              }
              setGenerationError(null);
              setActiveWorkflowStep(4);
              if (onOpenStudentGame) {
                onOpenStudentGame(game);
              } else {
                setStudentMode(true);
              }
            }}
            className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
              activeWorkflowStep === 4
                ? 'bg-amber-50 border-amber-400 text-amber-950 font-bold ring-2 ring-amber-200 shadow-xs'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-amber-500 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                4
              </span>
              <span className="font-black text-xs uppercase tracking-tight">HỌC SINH CHƠI</span>
            </div>
            <p className="text-[10px] text-slate-500 mt-1 truncate">Cổng thi đấu phòng máy</p>
          </button>

          {/* Bước 5 */}
          <button
            onClick={() => {
              setActiveWorkflowStep(5);
              setIsEvaluationModalOpen(true);
            }}
            className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
              activeWorkflowStep === 5
                ? 'bg-teal-50 border-teal-400 text-teal-950 font-bold ring-2 ring-teal-200 shadow-xs'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-teal-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                5
              </span>
              <span className="font-black text-xs uppercase tracking-tight">XEM KẾT QUẢ</span>
            </div>
            <p className="text-[10px] text-slate-500 mt-1 truncate">Bảng xếp hạng & bục Top 3</p>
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
        }}
        qualityReport={qualityReport}
        mode="game"
      />

      {/* INLINE EDITOR (MEMORY CARD PAIRS OR MCQ QUESTIONS) */}
      {isEditingQuestions && !studentMode && isCurrentGameMemory && (
        <div className="p-6 rounded-3xl bg-indigo-50/60 border-2 border-indigo-200 space-y-4 animate-in fade-in duration-150">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200 pb-3">
            <div className="flex items-center gap-2">
              <Edit3 className="w-5 h-5 text-indigo-700" />
              <h3 className="text-base font-black text-indigo-950 uppercase">
                CHỈNH SỬA CẶP THẺ LẬT GHÉP ĐÔI ({memoryPairsList.length} CẶP = {memoryPairsList.length * 2} THẺ)
              </h3>
            </div>
            <button
              type="button"
              onClick={handleAddMemoryPair}
              className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm cặp thẻ</span>
            </button>
          </div>

          <div className="space-y-4">
            {memoryPairsList.map((pair, pIdx) => (
              <div key={pair.id || pIdx} className="p-4 rounded-2xl bg-white border border-indigo-200 space-y-3 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 h-6 rounded-lg bg-indigo-100 text-indigo-900 font-black text-xs flex items-center justify-center shrink-0">
                      Cặp {pIdx + 1}
                    </span>
                    <select
                      value={pair.pairType}
                      onChange={(e) => handleUpdateMemoryPairType(pIdx, e.target.value as MemoryCardPairType)}
                      className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700"
                    >
                      <option value="term_usage">Thuật ngữ – Công dụng</option>
                      <option value="concept_explanation">Khái niệm – Giải thích</option>
                      <option value="image_label">Hình ảnh – Tên gọi</option>
                    </select>
                  </div>
                  {memoryPairsList.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDeleteMemoryPair(pIdx)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                      title="Xóa cặp thẻ này"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3 rounded-xl bg-indigo-50/50 border border-indigo-200 space-y-1.5">
                    <label className="text-[10px] font-black uppercase text-indigo-800 block">
                      Mặt A ({getCardKindMeta(pair.cardA.cardKind).label})
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={pair.cardA.icon || ''}
                        onChange={(e) =>
                          handleUpdateMemoryPair(pIdx, (p) => ({
                            ...p,
                            cardA: { ...p.cardA, icon: e.target.value },
                          }))
                        }
                        className="w-14 px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-center text-sm"
                        placeholder="Emoji"
                      />
                      <input
                        type="text"
                        value={pair.cardA.text}
                        onChange={(e) =>
                          handleUpdateMemoryPair(pIdx, (p) => ({
                            ...p,
                            cardA: { ...p.cardA, text: e.target.value },
                          }))
                        }
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-900"
                        placeholder="Nội dung thẻ A..."
                      />
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-emerald-50/50 border border-emerald-200 space-y-1.5">
                    <label className="text-[10px] font-black uppercase text-emerald-800 block">
                      Mặt B ({getCardKindMeta(pair.cardB.cardKind).label})
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={pair.cardB.icon || ''}
                        onChange={(e) =>
                          handleUpdateMemoryPair(pIdx, (p) => ({
                            ...p,
                            cardB: { ...p.cardB, icon: e.target.value },
                          }))
                        }
                        className="w-14 px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-center text-sm"
                        placeholder="Emoji"
                      />
                      <input
                        type="text"
                        value={pair.cardB.text}
                        onChange={(e) =>
                          handleUpdateMemoryPair(pIdx, (p) => ({
                            ...p,
                            cardB: { ...p.cardB, text: e.target.value },
                          }))
                        }
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-900"
                        placeholder="Nội dung thẻ B..."
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Giải thích sư phạm:</label>
                  <input
                    type="text"
                    value={pair.explanation || ''}
                    onChange={(e) =>
                      handleUpdateMemoryPair(pIdx, (p) => ({ ...p, explanation: e.target.value }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700"
                  />
                </div>

                {(pair.sourceCitation || pair.knowledgeId || pair.outcomeId || pair.themeId) && (
                  <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold text-teal-800 bg-teal-50 p-2 rounded-xl border border-teal-200">
                    <BookOpen className="w-3 h-3 text-teal-600 shrink-0" />
                    {pair.knowledgeId && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-black">
                        {pair.knowledgeId}
                      </span>
                    )}
                    {pair.outcomeId && (
                      <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 font-black">
                        {pair.outcomeId}
                      </span>
                    )}
                    {pair.themeId && (
                      <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 font-black">
                        {pair.themeId}
                      </span>
                    )}
                    {pair.sourceCitation && <span>Nguồn: {pair.sourceCitation}</span>}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* QUESTION INLINE EDITOR IF ACTIVE (MCQ buckets only; specialized buckets use dedicated message below) */}
      {isEditingQuestions && !studentMode && currentBucket !== 'memoryPairs' && currentBucket !== 'questions' && (
        <div className="p-5 rounded-3xl bg-indigo-50/70 border-2 border-indigo-200 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="text-xs sm:text-sm font-bold text-indigo-950">
            Trò chơi <strong>{currentMeta.shortName}</strong> lưu dữ liệu chuyên biệt ({currentItemCount} {currentMeta.unitLabel}). Hãy xem chi tiết ở khung <strong>{currentMeta.teacherSheetTitle}</strong> bên dưới hoặc nhấn <strong>"Tạo lại trò chơi từ tài liệu"</strong> để cập nhật mới.
          </p>
          <button
            type="button"
            onClick={() => setIsEditingQuestions(false)}
            className="px-4 py-2 rounded-xl bg-indigo-600 text-white font-black text-xs cursor-pointer shrink-0"
          >
            Đóng
          </button>
        </div>
      )}
      {isEditingQuestions && !studentMode && currentBucket === 'questions' && (
        <div className="p-6 rounded-3xl bg-indigo-50/60 border-2 border-indigo-200 space-y-4 animate-in fade-in duration-150">
          <div className="flex items-center justify-between border-b border-indigo-200 pb-3">
            <div className="flex items-center gap-2">
              <Edit3 className="w-5 h-5 text-indigo-700" />
              <h3 className="text-base font-black text-indigo-950 uppercase">
                CHỈNH SỬA BỘ CÂU HỎI TRÒ CHƠI ({game.questions.length} CÂU)
              </h3>
            </div>
            <button
              onClick={handleAddQuestion}
              className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm câu hỏi</span>
            </button>
          </div>

          <div className="space-y-4">
            {game.questions.map((q, qIdx) => (
              <div key={q.id || qIdx} className="p-4 rounded-2xl bg-white border border-indigo-200 space-y-3 shadow-2xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="w-6 h-6 rounded-lg bg-indigo-100 text-indigo-900 font-black text-xs flex items-center justify-center shrink-0">
                    {qIdx + 1}
                  </span>
                  <input
                    type="text"
                    value={q.question}
                    onChange={(e) => handleUpdateQuestion(qIdx, 'question', e.target.value)}
                    className="flex-1 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-900 focus:outline-hidden focus:border-indigo-500"
                    placeholder="Nội dung câu hỏi..."
                  />
                  {game.questions.length > 1 && (
                    <button
                      onClick={() => handleDeleteQuestion(qIdx)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                      title="Xóa câu này"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* 4 options */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pl-8">
                  {q.options.map((opt, oIdx) => (
                    <div key={oIdx} className="flex items-center gap-2 bg-slate-50 p-2 rounded-xl border border-slate-200">
                      <input
                        type="radio"
                        name={`correct-${qIdx}`}
                        checked={q.correctAnswerIndex === oIdx}
                        onChange={() => handleUpdateQuestion(qIdx, 'correctAnswerIndex', oIdx)}
                        className="w-4 h-4 text-emerald-600 cursor-pointer"
                        title="Chọn đây là đáp án đúng"
                      />
                      <span className="font-bold text-xs text-slate-600 w-5">
                        {String.fromCharCode(65 + oIdx)}.
                      </span>
                      <input
                        type="text"
                        value={opt}
                        onChange={(e) => handleUpdateOption(qIdx, oIdx, e.target.value)}
                        className="flex-1 px-2 py-1 rounded-lg bg-white border border-slate-200 text-xs text-slate-800 focus:outline-hidden"
                      />
                    </div>
                  ))}
                </div>

                <div className="pl-8 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block">Gợi ý câu hỏi:</label>
                    <input
                      type="text"
                      value={q.hint || ''}
                      onChange={(e) => handleUpdateQuestion(qIdx, 'hint', e.target.value)}
                      className="w-full px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700"
                      placeholder="Gợi ý cho học sinh..."
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 block">Giải thích sư phạm:</label>
                    <input
                      type="text"
                      value={q.explanation || ''}
                      onChange={(e) => handleUpdateQuestion(qIdx, 'explanation', e.target.value)}
                      className="w-full px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700"
                      placeholder="Giải thích vì sao đáp án đúng..."
                    />
                  </div>
                </div>

                {/* Question Citation & Traceability Badges */}
                {(q.sourceCitation || q.knowledgeId || q.outcomeId || q.themeId || q.isExtension || q.sourceMaterialId) && (
                  <div className="pl-8 pt-1 flex flex-wrap items-center gap-2 text-[10px] font-bold text-teal-800 bg-teal-50 p-2 rounded-xl border border-teal-200">
                    <BookOpen className="w-3 h-3 text-teal-600 shrink-0" />
                    {q.knowledgeId && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-black">
                        {q.knowledgeId}
                      </span>
                    )}
                    {q.outcomeId && (
                      <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 font-black">
                        {q.outcomeId}
                      </span>
                    )}
                    {q.themeId && (
                      <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 font-black">
                        {q.themeId}
                      </span>
                    )}
                    {q.isExtension && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-black">
                        Câu hỏi vận dụng mở rộng
                      </span>
                    )}
                    {q.sourceCitation && <span>Nguồn tài liệu: {q.sourceCitation}</span>}
                    {q.cognitiveLevel && (
                      <span className="text-slate-500 font-normal">• Mức độ: {q.cognitiveLevel}</span>
                    )}
                    {(q.sourceMaterialId || q.analysisVersion) && (
                      <span className="text-slate-500 font-mono font-normal">
                        • {q.sourceMaterialId ? `Tài liệu: ${q.sourceMaterialId.slice(0, 14)}` : ''}
                        {q.analysisVersion ? ` (${q.analysisVersion.slice(0, 10)})` : ''}
                      </span>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Configuration Form (hidden in student mode for clean focus) */}
      {!studentMode && (
        <div className="p-6 rounded-3xl bg-white border border-slate-200/80 shadow-xs space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Bài học</label>
              <select
                value={currentLesson}
                onChange={(e) => onLessonChange(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-hidden focus:border-emerald-500 focus:bg-white"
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

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                {selectedMeta.countSelectLabel}
              </label>
              <select
                data-testid="game-count-select"
                value={questionCount}
                onChange={(e) => setQuestionCount(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-hidden focus:border-emerald-500 focus:bg-white"
              >
                {isSelectedMemory ? (
                  <>
                    <option value={4}>4 cặp (8 thẻ - Nhanh)</option>
                    <option value={5}>5 cặp (10 thẻ - Khởi động)</option>
                    <option value={6}>6 cặp (12 thẻ - Lưới 4×3)</option>
                    <option value={8}>8 cặp (16 thẻ - Lưới 4×4)</option>
                    <option value={10}>10 cặp (20 thẻ - Thử thách)</option>
                  </>
                ) : (
                  <>
                    <option value={4}>4 {selectedMeta.unitLabel} (Nhanh)</option>
                    <option value={5}>5 {selectedMeta.unitLabel} (Khởi động 5 phút)</option>
                    <option value={6}>6 {selectedMeta.unitLabel} (Vừa phải)</option>
                    <option value={8}>8 {selectedMeta.unitLabel} (Luyện tập)</option>
                    <option value={10}>10 {selectedMeta.unitLabel} (Tổng hợp nâng cao)</option>
                  </>
                )}
              </select>
              {selectedRecommendation && (
                <p className="text-[11px] text-emerald-700 font-semibold mt-1">
                  Gợi ý: {selectedRecommendation.suggestedCountLabel} • Độ khó {selectedRecommendation.suggestedDifficulty}
                </p>
              )}
              {!selectedRecommendation && selectedIneligibleReason && (
                <p className="text-[11px] text-amber-700 font-medium mt-1">
                  {selectedIneligibleReason}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Độ khó</label>
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as any)}
                className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-sm font-medium focus:outline-hidden focus:border-emerald-500 focus:bg-white"
              >
                <option value="Dễ">Dễ (Nhận biết cơ bản)</option>
                <option value="Vừa">Vừa (Đố vui có suy luận)</option>
                <option value="Thử thách">Thử thách (Siêu sao công nghệ)</option>
              </select>
            </div>
          </div>

          {/* Smart Pedagogical Game Recommendation Panel (zero extra AI calls, grounded in confirmed 4 frames) */}
          {gameRecommendation.status === 'ready' && gameRecommendation.recommendations.length > 0 ? (
            <div
              data-testid="game-recommendation-panel"
              className="p-4 rounded-2xl bg-linear-to-r from-emerald-50 via-teal-50 to-amber-50/70 border border-emerald-200 space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-black uppercase tracking-wide">
                      <Sparkles className="w-3 h-3" />
                      <span>Đề xuất cho bài học này</span>
                    </span>
                    <span className="text-xs font-extrabold text-slate-800">
                      {gameRecommendation.profileLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    {gameRecommendation.summary} {formatGradeAudienceHint(currentGrade)}
                  </p>
                </div>
                <span className="text-[10px] font-bold text-emerald-800 bg-white/80 border border-emerald-200 px-2.5 py-1 rounded-xl shrink-0">
                  Không tự động tạo • Thầy/Cô có thể đổi tùy ý
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {gameRecommendation.recommendations.map((rec) => {
                  const meta = getGameTypeMeta(rec.gameType);
                  const isActive = selectedGameType === rec.gameType;
                  return (
                    <button
                      key={rec.gameType}
                      type="button"
                      data-testid={`game-rec-${rec.gameType}`}
                      onClick={() => handleApplyRecommendation(rec)}
                      className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                        isActive
                          ? 'bg-white border-emerald-500 ring-2 ring-emerald-200 shadow-sm'
                          : 'bg-white/85 border-emerald-200/80 hover:border-emerald-400 hover:bg-white'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-200">
                            Đề xuất #{rec.rank}
                          </span>
                          {isActive && (
                            <span className="text-[10px] font-bold text-emerald-700">
                              Đang chọn
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-extrabold text-slate-900 leading-snug">
                          {meta.name}
                        </p>
                        <p className="text-[11px] text-slate-600 leading-relaxed">
                          {rec.reason}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 text-[10px] font-bold text-emerald-800">
                        <span>{rec.suggestedCountLabel}</span>
                        <span>Độ khó: {rec.suggestedDifficulty}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div
              data-testid="game-recommendation-waiting"
              className="px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 flex items-center gap-2"
            >
              <Sparkles className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>{gameRecommendation.summary}</span>
            </div>
          )}

          {/* 10 Game Type Selector Grid */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-2">
              Chọn kiểu trò chơi ({gameTypesList.length} kiểu tương tác)
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {gameTypesList.map((gt) => {
                const rec = recommendedMap.get(gt.id);
                const isSelected = selectedGameType === gt.id;
                return (
                  <button
                    key={gt.id}
                    type="button"
                    data-testid={`game-type-${gt.id}`}
                    onClick={() => handleSelectGameType(gt.id, true)}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-1.5 ${
                      isSelected
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-950 font-bold shadow-xs ring-2 ring-emerald-200'
                        : rec
                        ? 'border-amber-300 bg-amber-50/60 hover:bg-amber-50 text-slate-800'
                        : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    <div className="space-y-1">
                      {rec && (
                        <span className="inline-block px-1.5 py-0.5 rounded-md bg-emerald-600 text-white text-[9px] font-black leading-none">
                          Đề xuất cho bài học này
                        </span>
                      )}
                      <p className="text-xs font-extrabold leading-snug whitespace-normal break-words">
                        {gt.name}
                      </p>
                      <p className="text-[11px] font-normal text-slate-500 leading-snug whitespace-normal break-words">
                        {gt.desc}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-2 space-y-3 border-t border-slate-100">
            {/* Two-mode selector: Default Kho học liệu (0 AI) vs Optional AI (Gemini) */}
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-black uppercase tracking-wide text-slate-600">
                    Chế độ tạo trò chơi:
                  </span>
                  <div className="inline-flex rounded-xl bg-white border border-slate-200 p-0.5 shadow-2xs">
                    <button
                      type="button"
                      data-testid="game-mode-library-btn"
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
                      data-testid="game-mode-ai-btn"
                      onClick={() => {
                        setCreationMode('ai');
                        setLibraryNotice(null);
                      }}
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
                <div className="space-y-2 pt-2 border-t border-slate-200/80">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 flex-wrap text-slate-700">
                      <span>
                        Dữ liệu đã duyệt đúng cấu trúc <strong className="text-slate-900">{BUCKET_LABELS[selectedBucket]}</strong>:{' '}
                        <strong className={availableInSelectedBucket >= questionCount ? 'text-emerald-700' : 'text-amber-700'}>
                          {libraryLoading ? 'Đang kiểm tra...' : `${availableInSelectedBucket} ${selectedMeta.unitLabel}`}
                        </strong>
                        {' '}(yêu cầu: {questionCount})
                        {!libraryLoading && pendingInSelectedBucket > 0 && (
                          <span className="ml-1.5 text-[11px] text-amber-700 font-semibold">
                            • {pendingInSelectedBucket} mục chờ duyệt
                          </span>
                        )}
                        .
                      </span>
                      <button
                        type="button"
                        onClick={refreshLibraryAvailability}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-slate-900 text-[11px] font-semibold cursor-pointer"
                        title="Làm mới số lượng trong kho"
                      >
                        <RefreshCw className={`w-3 h-3 ${libraryLoading ? 'animate-spin' : ''}`} />
                        <span>Cập nhật</span>
                      </button>
                    </div>
                  </div>
                  {!libraryLoading && availableInSelectedBucket < questionCount && (
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Kho học liệu hiện {availableInSelectedBucket === 0 ? 'chưa có' : `chỉ có ${availableInSelectedBucket}/${questionCount}`} {selectedMeta.unitLabel} đúng định dạng <strong>{BUCKET_LABELS[selectedBucket]}</strong>. Hệ thống <strong>không tự đổi trắc nghiệm</strong> thành trò chơi này và <strong>không tự gọi AI</strong>.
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
                  {libraryNotice && (
                    <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900">
                      {libraryNotice}
                    </div>
                  )}
                </div>
              )}
            </div>

            {creationMode === 'ai' && (
              <label className="flex items-center gap-2.5 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeExtensionQuestions}
                  onChange={(e) => setIncludeExtensionQuestions(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                />
                <span>
                  {isSelectedMemory
                    ? 'Cho phép thêm cặp thẻ vận dụng mở rộng ngoài văn bản gốc (mặc định tắt — chỉ bám sát 100% nội dung tài liệu nguồn)'
                    : 'Cho phép thêm câu hỏi vận dụng mở rộng ngoài văn bản gốc (mặc định tắt — chỉ bám sát 100% nội dung tài liệu nguồn)'}
                </span>
              </label>
            )}

            {/* Real Progress Panel with actual batch completion bar */}
            {creationMode === 'ai' && loading && (
              <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-300 text-sky-950 text-xs space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-2 font-black">
                    <RefreshCw className="w-4 h-4 animate-spin text-sky-600 shrink-0" />
                    <span>{batchStatusText || `Đang tạo ${questionCount} ${selectedMeta.unitLabel}...`}</span>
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
                              ((activeJob.validItems?.length || 0) /
                                Math.max(1, activeJob.requestedCount)) *
                                100
                            )
                          )}%`,
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-semibold text-sky-900">
                      <span>
                        Đã hoàn thành <strong>{activeJob.validItems.length}/{activeJob.requestedCount} {selectedMeta.unitLabel}</strong>
                      </span>
                      <span>
                        Lô {Math.min(activeJob.batchesCompleted + 1, Math.max(activeJob.batchesTotal, 1))}/{Math.max(activeJob.batchesTotal, 1)}
                      </span>
                    </div>
                  </>
                )}
              </div>
            )}

            {generationError && (
              <div
                data-testid="game-generation-error"
                className={`p-3.5 rounded-2xl border-2 text-xs font-bold flex items-center justify-between gap-3 flex-wrap ${
                  activeJob?.status === 'paused_service'
                    ? 'bg-amber-50 border-amber-300 text-amber-950'
                    : 'bg-rose-50 border-rose-300 text-rose-900'
                }`}
              >
                <div className="flex items-start gap-2 min-w-0 flex-1">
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
                        Đã giữ an toàn {activeJob.validItems.length}/{activeJob.requestedCount} {selectedMeta.unitLabel} (tổng yêu cầu giữ nguyên, lô kế tiếp: {Math.min(activeJob.batchSize, Math.max(1, activeJob.requestedCount - activeJob.validItems.length))}).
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
                        Tiếp tục ({Math.max(0, activeJob.requestedCount - activeJob.validItems.length)} còn lại)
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
                      onClick={() => handleGenerateFromMaterial(false)}
                      disabled={loading}
                      className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      Thử lại
                    </button>
                  )}
                </div>
              </div>
            )}

            {creationMode === 'ai' &&
              !loading &&
              !generationError &&
              activeJob &&
              activeJob.validItems.length > 0 &&
              (activeJob.status === 'pending' || activeJob.status === 'paused_service') && (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-bold flex items-center justify-between gap-3 flex-wrap">
                <span>
                  {activeJob.status === 'paused_service'
                    ? `Đang chờ phục hồi dịch vụ AI${serviceWaitSec > 0 ? ` (${serviceWaitSec}s)` : ''}: đã lưu ${activeJob.validItems.length}/${activeJob.requestedCount} ${selectedMeta.unitLabel}.`
                    : `Đang có tác vụ chưa hoàn tất: đã lưu ${activeJob.validItems.length}/${activeJob.requestedCount} ${selectedMeta.unitLabel}.`}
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

            {creationMode === 'library' ? (
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl">
                    ✓ Dùng trực tiếp kho học liệu (không phụ thuộc hạn mức AI)
                  </span>
                  {hasPlayableContent && game.generationSource === 'library' && (
                    <span className="text-[11px] font-bold text-sky-700 bg-sky-50 border border-sky-200 px-2.5 py-1 rounded-xl">
                      Từ Kho học liệu (0 AI)
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  data-testid="create-game-from-library-btn"
                  onClick={handleBuildGameFromLibrary}
                  disabled={loading || availableInSelectedBucket === 0}
                  className="flex items-center gap-2 px-6 py-3 rounded-2xl bg-linear-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-black text-sm shadow-lg shadow-emerald-500/20 transition-all hover:scale-102 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Database className="w-4 h-4" />
                  <span>{loading ? 'Đang lấy từ kho...' : 'TẠO TRÒ CHƠI TỪ KHO (0 AI)'}</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 flex-wrap">
                {!confirmationState.isConfirmed ? (
                  <p
                    data-testid="game-confirm-gate-warning"
                    className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-3 py-2 rounded-xl flex items-center gap-1.5"
                  >
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      Vui lòng đọc hiểu &amp; nhấn <strong>"XÁC NHẬN NỘI DUNG ĐÚNG BÀI HỌC"</strong> ở khung Nguồn tài liệu phía trên để mở khóa tạo trò chơi chuẩn.
                    </span>
                  </p>
                ) : (
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      data-testid="game-confirm-gate-ready"
                      className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl"
                    >
                      ✓ Giáo viên đã xác nhận nội dung ({activeMaterial?.analysis?.analysisVersion || 'v1'})
                    </span>
                    {hasPlayableContent && game.cacheHit && (
                      <span className="text-[11px] font-bold text-sky-700 bg-sky-50 border border-sky-200 px-2.5 py-1 rounded-xl">
                        ⚡ Tái sử dụng ngân hàng câu hỏi
                      </span>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-2 flex-wrap">
                  {loading && (
                    <button
                      type="button"
                      onClick={handleCancelGeneration}
                      className="px-4 py-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs cursor-pointer"
                    >
                      Hủy
                    </button>
                  )}

                  {hasPlayableContent && !loading && confirmationState.isConfirmed && (
                    <button
                      type="button"
                      onClick={() => handleGenerateFromMaterial(true)}
                      className="px-4 py-3 rounded-2xl bg-white hover:bg-slate-50 border border-emerald-300 text-emerald-800 font-bold text-xs cursor-pointer"
                      title="Gọi AI tạo bộ dữ liệu hoàn toàn mới thay vì dùng lại từ ngân hàng câu hỏi"
                    >
                      Tạo bộ mới (AI)
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid="create-game-from-material-btn"
                    onClick={() => handleGenerateFromMaterial(false)}
                    disabled={loading || !confirmationState.isConfirmed}
                    className="flex items-center gap-2 px-6 py-3 rounded-2xl bg-linear-to-r from-emerald-600 via-teal-600 to-sky-600 hover:from-emerald-700 hover:to-teal-700 text-white font-black text-sm shadow-lg shadow-emerald-500/20 transition-all hover:scale-102 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {loading ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>
                          {isSelectedMemory
                            ? 'AI đang tạo các cặp thẻ từ tài liệu...'
                            : 'AI đang tạo bộ câu hỏi từ tài liệu...'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4 text-amber-200" />
                        <span>
                          {hasPlayableContent
                            ? 'CẬP NHẬT TỪ NGÂN HÀNG'
                            : '✨ TẠO TRÒ CHƠI TỪ TÀI LIỆU'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* LIVE INTERACTIVE GAME ARENA (#11 - Chạy trực tiếp trên trình duyệt) */}
      <div className="p-6 sm:p-10 rounded-3xl bg-linear-to-b from-sky-50 via-indigo-50/50 to-white border-2 border-indigo-200 shadow-xl overflow-hidden relative">
        {/* Top Game Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-6 border-b border-indigo-100">
          <div className="flex items-center gap-3 min-w-0">
            <div className="text-3xl shrink-0">🤖</div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-xl font-black text-slate-800 truncate">
                {game.title}
              </h3>
              <p className="text-xs text-slate-500 truncate">
                {currentGrade} • {currentLesson}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 ml-auto">
            {isPlaying && (
              <>
                {/* Score */}
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-2xl bg-amber-100 border border-amber-200 text-amber-900 font-black text-xs sm:text-sm shadow-2xs">
                  <Trophy className="w-4 h-4 text-amber-600" />
                  <span>{score} điểm</span>
                </div>

                {/* Streak */}
                {streak > 1 && (
                  <div className="hidden sm:flex items-center gap-1 px-2.5 py-1 rounded-2xl bg-orange-100 text-orange-700 text-xs font-black animate-bounce">
                    <Flame className="w-3.5 h-3.5" />
                    <span>Combo x{streak}</span>
                  </div>
                )}

                <button
                  type="button"
                  data-testid="arena-exit-game-btn"
                  onClick={() => {
                    if (isFinished) {
                      resetPlayState();
                    } else {
                      setArenaExitTarget('workshop');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-extrabold transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Thoát trò chơi</span>
                </button>
              </>
            )}

            {onGoHome && (
              <button
                type="button"
                data-testid="arena-go-home-btn"
                onClick={() => {
                  if (isPlaying && !isFinished) {
                    setArenaExitTarget('home');
                  } else {
                    onGoHome();
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-extrabold transition-colors cursor-pointer"
              >
                <Home className="w-3.5 h-3.5" />
                <span>Về trang chủ</span>
              </button>
            )}
          </div>
        </div>

        {/* Generation Warning Banner */}
        {game.generationWarning && (
          <div className="mt-4 p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>{game.generationWarning}</span>
          </div>
        )}

        {/* Game Body */}
        {!hasPlayableContent ? (
          <div className="py-12 text-center max-w-lg mx-auto space-y-4">
            <div className="w-20 h-20 mx-auto rounded-3xl bg-slate-100 border-2 border-dashed border-slate-300 text-slate-400 flex items-center justify-center text-4xl">
              {selectedMeta.emoji}
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-black text-slate-800 tracking-tight">
                CHƯA CÓ {selectedMeta.unitLabel.toUpperCase()} CHO "{selectedMeta.shortName.toUpperCase()}"
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-1.5 leading-relaxed">
                Hệ thống tạo đúng cấu trúc <strong>{selectedMeta.shortName}</strong> ({selectedMeta.unitLabel}) từ tài liệu nguồn đã được giáo viên xác nhận và tuyệt đối không chuyển sang trắc nghiệm thông thường. Vui lòng xác nhận 4 khung nội dung của <strong>{currentLesson}</strong> rồi nhấn <strong>"✨ TẠO TRÒ CHƠI TỪ TÀI LIỆU"</strong>.
              </p>
            </div>
          </div>
        ) : !isPlaying ? (
          // Welcome Screen customized for the selected gameType
          <div className="py-12 text-center max-w-lg mx-auto space-y-6">
            <div className={`w-24 h-24 mx-auto rounded-3xl bg-linear-to-br ${currentMeta.accentGradient} text-white flex items-center justify-center text-5xl shadow-xl animate-bounce`}>
              {currentMeta.emoji}
            </div>
            <div>
              <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                {currentMeta.readyHeading}
              </h2>
              <p className="text-sm text-slate-600 mt-2">
                {currentBucket === 'memoryPairs'
                  ? `Bàn chơi gồm ${memoryPairsList.length} cặp thẻ (${memoryPairsList.length * 2} thẻ úp) được trộn ngẫu nhiên từ bài "${currentLesson}".`
                  : `Trò chơi "${currentMeta.shortName}" gồm ${currentItemCount} ${currentMeta.unitLabel} bám sát bài "${currentLesson}".`}
              </p>
            </div>

            <button
              onClick={handleStartGame}
              className={`w-full sm:w-auto px-10 py-4 rounded-3xl bg-linear-to-r ${currentMeta.accentGradient} text-white text-lg font-black shadow-xl hover:scale-105 transition-all cursor-pointer`}
            >
              BẮT ĐẦU CHƠI NGAY 🚀
            </button>
          </div>
        ) : (
          <div className="pt-4">
            <GameStageRouter
              game={game}
              mode="teacher"
              difficulty={game.difficulty}
              soundEnabled={sfx.isSoundEnabled()}
              sessionKey={memoryPlaySeed}
              onScoreChange={handleStageScoreChange}
              onComplete={() => setIsFinished(true)}
              onPublishAndShare={handlePublishAndShare}
              onOpenLeaderboard={() => setIsEvaluationModalOpen(true)}
              onRequestRegenerate={handleGenerateFromMaterial}
            />
          </div>
        )}
      </div>

      {/* FACILITATOR SHEET (#26 - In và Xem Toàn Bộ Dữ Liệu Theo Đúng Kiểu Trò Chơi) */}
      <div className="p-6 rounded-3xl bg-white border border-slate-200/80 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Printer className="w-5 h-5 text-emerald-600" />
              <span>
                {currentMeta.teacherSheetTitle} ({currentItemCount} {currentMeta.unitLabel.toUpperCase()})
              </span>
            </h3>
            <p className="text-xs text-slate-500">
              In hoặc sao chép nội dung để giáo viên điều hành &amp; đối chiếu khi tổ chức trò chơi "{currentMeta.shortName}" trên lớp
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleCopyQuestions}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-colors cursor-pointer"
            >
              {copiedQuestions ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4 text-slate-500" />}
              <span>{copiedQuestions ? 'Đã sao chép' : currentMeta.copyButtonLabel}</span>
            </button>

            <button
              onClick={() => window.print()}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-black text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>In danh sách</span>
            </button>
          </div>
        </div>

        {currentBucket === 'memoryPairs' ? (
          <div className="space-y-3 text-sm">
            {memoryPairsList.length === 0 ? (
              <p className="text-xs text-slate-500 italic py-4 text-center">
                Chưa có cặp thẻ nào. Hãy tạo trò chơi từ tài liệu nguồn đã xác nhận.
              </p>
            ) : (
              memoryPairsList.map((pair, idx) => (
                <div
                  key={pair.id || idx}
                  className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-black text-slate-900 text-xs sm:text-sm">
                      <span className="w-6 h-6 rounded-lg bg-emerald-100 text-emerald-800 text-xs flex items-center justify-center font-black shrink-0">
                        {idx + 1}
                      </span>
                      <span>Cặp {idx + 1}</span>
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-black">
                      {getPairTypeLabel(pair.pairType)}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pl-0 sm:pl-8">
                    <div className="p-3 rounded-xl bg-white border border-indigo-200 text-xs">
                      <span className="text-[10px] font-black uppercase text-indigo-700 block mb-1">
                        Mặt A • {getCardKindMeta(pair.cardA.cardKind).label}
                      </span>
                      <p className="font-bold text-slate-900 flex items-center gap-2">
                        {pair.cardA.icon && <span className="text-xl">{pair.cardA.icon}</span>}
                        <span>{pair.cardA.text}</span>
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-300 text-xs">
                      <span className="text-[10px] font-black uppercase text-emerald-700 block mb-1">
                        Mặt B • {getCardKindMeta(pair.cardB.cardKind).label}
                      </span>
                      <p className="font-bold text-slate-900 flex items-center gap-2">
                        {pair.cardB.icon && <span className="text-xl">{pair.cardB.icon}</span>}
                        <span>{pair.cardB.text}</span>
                      </p>
                    </div>
                  </div>

                  <div className="pl-0 sm:pl-8 text-xs text-slate-600 space-y-1">
                    <p>
                      <span className="font-bold text-indigo-700">Giải thích: </span>
                      {pair.explanation}
                    </p>
                    {(pair.knowledgeId || pair.outcomeId || pair.themeId || pair.sourceCitation) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        {pair.knowledgeId && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-black">
                            {pair.knowledgeId}
                          </span>
                        )}
                        {pair.outcomeId && (
                          <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 font-black">
                            {pair.outcomeId}
                          </span>
                        )}
                        {pair.themeId && (
                          <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 font-black">
                            {pair.themeId}
                          </span>
                        )}
                        {pair.sourceCitation && (
                          <span className="text-teal-800 italic">Nguồn: {pair.sourceCitation}</span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : currentBucket === 'matchingPairs' ? (
          <div className="space-y-3 text-sm">
            {matchingPairsList.length === 0 ? (
              <p className="text-xs text-slate-500 italic py-4 text-center">
                Chưa có cặp ghép nào. Hãy tạo trò chơi từ tài liệu nguồn đã xác nhận.
              </p>
            ) : (
              matchingPairsList.map((pair, idx) => (
                <div key={pair.id || idx} className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="p-3 rounded-xl bg-white border border-indigo-200 text-xs font-bold text-slate-900">
                      <span className="text-[10px] font-black uppercase text-indigo-700 block mb-0.5">
                        Cột A • Cặp {idx + 1}
                      </span>
                      {pair.leftIcon ? `${pair.leftIcon} ` : ''}{pair.leftText}
                    </div>
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-xs font-bold text-emerald-950">
                      <span className="text-[10px] font-black uppercase text-emerald-700 block mb-0.5">
                        Cột B (Đáp án nối đúng)
                      </span>
                      {pair.rightIcon ? `${pair.rightIcon} ` : ''}{pair.rightText}
                    </div>
                  </div>
                  <p className="text-xs text-slate-600">
                    <span className="font-bold text-indigo-700">Giải thích: </span>
                    {pair.explanation}
                    {pair.sourceCitation && <span className="ml-2 text-teal-800 italic">({pair.sourceCitation})</span>}
                  </p>
                </div>
              ))
            )}
          </div>
        ) : currentBucket === 'sequenceItems' ? (
          <div className="space-y-3 text-sm">
            {sequenceItemsList.length === 0 ? (
              <p className="text-xs text-slate-500 italic py-4 text-center">
                Chưa có bài sắp xếp thứ tự nào. Hãy tạo trò chơi từ tài liệu nguồn đã xác nhận.
              </p>
            ) : (
              sequenceItemsList.map((task, idx) => (
                <div key={task.id || idx} className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                  <p className="font-extrabold text-slate-900 text-sm">
                    {idx + 1}. {task.icon ? `${task.icon} ` : ''}{task.prompt}
                  </p>
                  <ol className="list-decimal list-inside space-y-1 pl-2 text-xs text-slate-800">
                    {task.steps.map((s, sIdx) => (
                      <li key={sIdx} className="font-semibold">{s}</li>
                    ))}
                  </ol>
                  <p className="text-xs text-slate-600">
                    <span className="font-bold text-indigo-700">Giải thích: </span>
                    {task.explanation}
                    {task.sourceCitation && <span className="ml-2 text-teal-800 italic">({task.sourceCitation})</span>}
                  </p>
                </div>
              ))
            )}
          </div>
        ) : currentBucket === 'crosswordItems' ? (
          <div className="space-y-3 text-sm">
            {crosswordItemsList.length === 0 ? (
              <p className="text-xs text-slate-500 italic py-4 text-center">
                Chưa có từ khóa ô chữ nào. Hãy tạo trò chơi từ tài liệu nguồn đã xác nhận.
              </p>
            ) : (
              crosswordItemsList.map((cw, idx) => (
                <div key={cw.id || idx} className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-black text-teal-900 text-sm">
                      {idx + 1}. {cw.icon ? `${cw.icon} ` : ''}{cw.displayAnswer}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-teal-100 text-teal-800 text-[10px] font-black font-mono">
                      Ô chữ: {cw.answer} ({cw.answer.length} ô)
                    </span>
                  </div>
                  <p className="text-xs text-slate-800 font-semibold">Gợi ý: {cw.clue}</p>
                  <p className="text-xs text-slate-600">
                    <span className="font-bold text-indigo-700">Giải thích: </span>
                    {cw.explanation}
                    {cw.sourceCitation && <span className="ml-2 text-teal-800 italic">({cw.sourceCitation})</span>}
                  </p>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            {game.questions.map((q, idx) => (
              <div
                key={q.id}
                className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5"
              >
                <div className="flex items-start gap-2">
                  <span className="w-6 h-6 rounded-lg bg-emerald-100 text-emerald-800 text-xs flex items-center justify-center font-black shrink-0 mt-0.5">
                    {idx + 1}
                  </span>
                  <p className="font-extrabold text-slate-900 text-sm sm:text-base">
                    {q.question}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pl-8">
                  {q.options.map((opt, oIdx) => {
                    const isCorrect = oIdx === q.correctAnswerIndex;
                    return (
                      <div
                        key={oIdx}
                        className={`p-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                          isCorrect
                            ? 'bg-emerald-100 text-emerald-900 border border-emerald-300 font-bold'
                            : 'bg-white text-slate-700 border border-slate-200'
                        }`}
                      >
                        <span className="w-5 h-5 rounded-md bg-slate-200 text-slate-700 flex items-center justify-center font-bold text-[10px] shrink-0">
                          {String.fromCharCode(65 + oIdx)}
                        </span>
                        <span>{opt}</span>
                        {isCorrect && (
                          <Check className="w-4 h-4 text-emerald-700 ml-auto shrink-0" />
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="pl-8 pt-1 text-xs text-slate-600 space-y-1.5">
                  <div>
                    <span className="font-bold text-indigo-700">Giải thích sư phạm: </span>
                    <span>{q.explanation}</span>
                  </div>
                  {(q.knowledgeId || q.outcomeId || q.themeId || q.isExtension || q.sourceCitation || q.sourceMaterialId) && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      {q.knowledgeId && (
                        <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-black">
                          {q.knowledgeId}
                        </span>
                      )}
                      {q.outcomeId && (
                        <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 font-black">
                          {q.outcomeId}
                        </span>
                      )}
                      {q.themeId && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 font-black">
                          {q.themeId}
                        </span>
                      )}
                      {q.isExtension && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-black">
                          Câu hỏi vận dụng mở rộng
                        </span>
                      )}
                      {q.sourceCitation && (
                        <span className="text-teal-800 italic">Nguồn: {q.sourceCitation}</span>
                      )}
                      {(q.sourceMaterialId || q.analysisVersion) && (
                        <span className="text-slate-500 font-mono">
                          • {q.sourceMaterialId ? `Tài liệu: ${q.sourceMaterialId.slice(0, 14)}` : ''}
                          {q.analysisVersion ? ` (${q.analysisVersion.slice(0, 10)})` : ''}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Share & PIN Modal */}
      <GameShareModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        game={game}
        publishStatus={publishStatus}
        onRetryPublish={handleRetryPublishGame}
        onTogglePublish={handleToggleGamePublish}
        onOpenStudentGame={() => {
          if (onOpenStudentGame) onOpenStudentGame(game);
          else setStudentMode(true);
        }}
      />

      {/* Evaluation & Leaderboard Modal */}
      <GameEvaluationModal
        isOpen={isEvaluationModalOpen}
        onClose={() => setIsEvaluationModalOpen(false)}
        game={game}
        initialSessions={sessions}
        onUpdateSession={handleUpdateSession}
        onClearSessions={handleClearSessions}
        onDeleteSession={handleDeleteSession}
        onRefreshSessions={() => fetchSessions(game.id)}
        isLoading={sessionsLoading}
        loadError={sessionsLoadError}
        isLiveConnected={isSessionsLive}
      />

      <ExitConfirmModal
        isOpen={arenaExitTarget !== null}
        title="Xác nhận thoát trò chơi chơi thử"
        message="Lượt chơi thử hiện tại chưa hoàn thành. Nếu thoát bây giờ, điểm số và tiến trình chơi thử sẽ được đặt lại. Thầy/Cô muốn quay về đâu?"
        stayLabel="Ở lại chơi tiếp"
        confirmLabel={arenaExitTarget === 'home' ? 'Về trang chủ' : 'Về Xưởng trò chơi'}
        confirmIcon={arenaExitTarget === 'home' ? 'home' : 'exit'}
        secondaryAction={
          arenaExitTarget === 'workshop' && onGoHome
            ? {
                label: 'Về trang chủ giáo viên',
                variant: 'indigo',
                onClick: () => {
                  setArenaExitTarget(null);
                  resetPlayState();
                  onGoHome();
                },
              }
            : arenaExitTarget === 'home'
            ? {
                label: 'Chỉ thoát về Xưởng trò chơi',
                variant: 'slate',
                onClick: () => {
                  setArenaExitTarget(null);
                  resetPlayState();
                },
              }
            : undefined
        }
        onStay={() => setArenaExitTarget(null)}
        onConfirm={() => {
          const target = arenaExitTarget;
          setArenaExitTarget(null);
          resetPlayState();
          if (target === 'home' && onGoHome) {
            onGoHome();
          }
        }}
      />
    </div>
  );
};
