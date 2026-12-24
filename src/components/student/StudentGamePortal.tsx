import React from 'react';
import {
  Gamepad2,
  Trophy,
  Flame,
  Timer,
  Volume2,
  VolumeX,
  CheckCircle,
  XCircle,
  RotateCcw,
  Sparkles,
  ArrowLeft,
  ChevronRight,
  Medal,
  Award,
  Star,
  Users,
  Check,
  HelpCircle,
  Clock,
  Laptop,
  AlertCircle,
  RefreshCw,
  Home,
  LogOut,
  FileText,
} from 'lucide-react';
import { GameItem, GameQuestion, StudentGameSession, StudentGameAnswerRecord } from '../../types';
import {
  getStandardClassesForGrade,
  normalizeClassName,
} from '../../utils/classUtils';
import { auth } from '../../firebase';
import { getTeacherAuthHeaders } from '../../utils/authToken';
import {
  resolveGameFromCloud,
  submitGameSessionToCloud,
} from '../../services/firestoreSyncService';
import { getGameDataBucket, getGameItemCount, getGameTypeMeta } from '../../utils/gameMeta';
import { buildGameQuestionSnapshots, generateUniqueId } from '../../utils/submissionGrader';
import { normalizeStudentKey } from '../../utils/assessmentUtils';
import { sfx } from '../../utils/audioEffects';
import { GameStageRouter } from '../games/GameStageRouter';
import type { GameCompletionStats, GameSoundEffectType } from '../games/types';
import { ExitConfirmModal } from '../common/ExitConfirmModal';

interface StudentGamePortalProps {
  initialGame?: GameItem | null;
  isTeacherPreview?: boolean;
  onBackToTeacher: () => void;
  onGoToTeacherHome?: () => void;
  onSwitchToWorksheets?: () => void;
  onSessionComplete?: (session: StudentGameSession) => void;
}

const playSound = (type: GameSoundEffectType | 'streak', enabled: boolean) => {
  if (!enabled) return;
  if (type === 'click') sfx.playClick();
  else if (type === 'flip') sfx.playFlip();
  else if (type === 'correct') sfx.playCorrect();
  else if (type === 'wrong') sfx.playWrong();
  else if (type === 'fanfare' || type === 'streak') sfx.playFanfare();
  else if (type === 'tick') sfx.playTick();
  else if (type === 'splash') sfx.playSplash();
  else if (type === 'bell') sfx.playBell();
  else if (type === 'boost') sfx.playBoost();
};

const AVATAR_OPTIONS = ['🚀', '🤖', '⭐', '🦉', '🦄', '🦁', '🐬', '🦊', '⚡', '🌈'];

export const StudentGamePortal: React.FC<StudentGamePortalProps> = ({
  initialGame,
  isTeacherPreview = false,
  onBackToTeacher,
  onGoToTeacherHome,
  onSwitchToWorksheets,
  onSessionComplete,
}) => {
  const [game, setGame] = React.useState<GameItem | null>(initialGame || null);
  const [pinInput, setPinInput] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState('');

  // Student Profile state
  const [hasJoined, setHasJoined] = React.useState(false);
  const [studentName, setStudentName] = React.useState('');
  const initialGradeNum = initialGame?.grade ? initialGame.grade.replace(/[^0-9]/g, '') : '3';
  const [className, setClassName] = React.useState(`${initialGradeNum || '3'}/1`);
  const [computerNumber, setComputerNumber] = React.useState('Máy 01');
  const [selectedAvatar, setSelectedAvatar] = React.useState('🚀');

  // Synchronize className when game grade updates
  React.useEffect(() => {
    if (game?.grade) {
      const g = game.grade.replace(/[^0-9]/g, '') || '3';
      setClassName((prev) => {
        if (!prev || prev === '3A1' || prev.endsWith('A1')) return `${g}/1`;
        return normalizeClassName(prev, game.grade);
      });
    }
  }, [game?.grade]);

  // Gameplay state
  const [currentQIndex, setCurrentQIndex] = React.useState(0);
  const [score, setScore] = React.useState(0);
  const [streak, setStreak] = React.useState(0);
  const [maxStreak, setMaxStreak] = React.useState(0);
  const [selectedOption, setSelectedOption] = React.useState<number | null>(null);
  const [answered, setAnswered] = React.useState(false);
  const [isFinished, setIsFinished] = React.useState(false);
  const [soundEnabled, setSoundEnabled] = React.useState(true);
  const [timeLeft, setTimeLeft] = React.useState(20);
  const [qStartTime, setQStartTime] = React.useState(Date.now());
  const [totalSecondsElapsed, setTotalSecondsElapsed] = React.useState(0);
  const [answersLog, setAnswersLog] = React.useState<StudentGameAnswerRecord[]>([]);
  const [totalMoves, setTotalMoves] = React.useState(0);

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
      setMatchedPairsCount((prev) => (prev === stats.progressCount ? prev : stats.progressCount));
      setTotalSecondsElapsed((prev) => (prev === stats.elapsedSeconds ? prev : stats.elapsedSeconds));
      if (typeof stats.moves === 'number') {
        const nextMoves = stats.moves;
        setTotalMoves((prev) => (prev === nextMoves ? prev : nextMoves));
      }
    },
    []
  );
  const [matchedPairsCount, setMatchedPairsCount] = React.useState(0);
  const [memoryPlaySeed, setMemoryPlaySeed] = React.useState(0);

  const gameMeta = getGameTypeMeta(game?.gameType);
  const totalGameItems = getGameItemCount(game);
  const isMemoryGame = game?.gameType === 'memory_card';
  const gameBucket = getGameDataBucket(game?.gameType);

  // Leaderboard & saving state
  const [leaderboard, setLeaderboard] = React.useState<StudentGameSession[]>([]);
  const [showAnswerReview, setShowAnswerReview] = React.useState(false);
  const [isSavingSession, setIsSavingSession] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [sessionSavedId, setSessionSavedId] = React.useState<string | null>(null);
  const [pendingSession, setPendingSession] = React.useState<StudentGameSession | null>(null);
  const [showExitConfirm, setShowExitConfirm] = React.useState(false);
  const savingRef = React.useRef(false);

  // Auto-load PIN from URL on mount
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const pin = params.get('pin') || params.get('gameId') || params.get('code');
    if (pin && !game) {
      setPinInput(pin);
      loadGame(pin);
    } else if (game) {
      fetchLeaderboard(game.id);
    }
  }, []);

  // All 10 game boards manage their own per-question timers & stopwatches internally.

  const loadGame = async (code: string) => {
    const cleanCode = code.trim();
    if (!cleanCode) return;
    setLoading(true);
    setErrorMsg('');
    try {
      // 1. Try Cloud Firestore first (works across Preview & Published containers without auth)
      const cloudGame = await resolveGameFromCloud(cleanCode);
      if (cloudGame) {
        if (cloudGame.isPublished === false) {
          setErrorMsg('Phòng chơi này hiện đang tạm đóng. Em hãy chờ Thầy/Cô mở lại nhé!');
          return;
        }
        setGame(cloudGame);
        setTimeLeft(cloudGame.timePerQuestionSeconds || 20);
        fetchLeaderboard(cloudGame.id);
        return;
      }

      // 2. Fallback to Express server API
      const res = await fetch(`/api/games/${encodeURIComponent(cleanCode.toUpperCase())}`);
      if (res.status === 403) {
        const data = await res.json().catch(() => ({}));
        if (data?.closed) {
          setErrorMsg(data.error || 'Phòng chơi này hiện đang tạm đóng. Em hãy chờ Thầy/Cô mở lại nhé!');
          return;
        }
      }
      if (res.ok) {
        const data = await res.json();
        if (data.game) {
          if (data.game.isPublished === false) {
            setErrorMsg('Phòng chơi này hiện đang tạm đóng. Em hãy chờ Thầy/Cô mở lại nhé!');
            return;
          }
          setGame(data.game);
          setTimeLeft(data.game.timePerQuestionSeconds || 20);
          fetchLeaderboard(data.game.id);
          return;
        }
      }

      // 3. LocalStorage fallback
      const local =
        localStorage.getItem(`tin_hoc_shared_game_${cleanCode}`) ||
        localStorage.getItem(`tin_hoc_shared_game_${cleanCode.toUpperCase()}`);
      if (local) {
        const g = JSON.parse(local);
        if (g.isPublished === false) {
          setErrorMsg('Phòng chơi này hiện đang tạm đóng. Em hãy chờ Thầy/Cô mở lại nhé!');
          return;
        }
        setGame(g);
        setTimeLeft(g.timePerQuestionSeconds || 20);
        fetchLeaderboard(g.id);
        return;
      }

      setErrorMsg('Không tìm thấy phòng chơi với mã PIN này. Vui lòng kiểm tra lại!');
    } catch {
      setErrorMsg('Không thể kết nối đến máy chủ.');
    } finally {
      setLoading(false);
    }
  };

  const fetchLeaderboard = async (gameId: string, latestSession?: StudentGameSession) => {
    const mergedMap = new Map<string, StudentGameSession>();
    if (latestSession && latestSession.id) {
      mergedMap.set(latestSession.id, latestSession);
    }

    try {
      const local = JSON.parse(localStorage.getItem(`tin_hoc_game_sessions_${gameId}`) || '[]');
      if (Array.isArray(local)) {
        local.forEach((s: StudentGameSession) => {
          if (s && s.id && !mergedMap.has(s.id)) mergedMap.set(s.id, s);
        });
      }
    } catch {}

    // Only call teacher-protected GET sessions endpoint if teacher is signed in
    if (auth.currentUser) {
      try {
        const headers = await getTeacherAuthHeaders();
        const res = await fetch(`/api/games/${gameId}/sessions`, { headers });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.sessions)) {
            data.sessions.forEach((s: StudentGameSession) => {
              if (s && s.id) mergedMap.set(s.id, s);
            });
          }
        }
      } catch {}
    }

    const sorted = Array.from(mergedMap.values()).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.timeSpentSeconds || 0) - (b.timeSpentSeconds || 0);
    });
    setLeaderboard(sorted);
  };

  const handleJoinGame = (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentName.trim()) {
      setErrorMsg('Vui lòng nhập Họ và tên của em để vào phòng chơi!');
      return;
    }
    playSound('click', soundEnabled);
    setErrorMsg('');
    setHasJoined(true);
    setQStartTime(Date.now());
    setTimeLeft(game?.timePerQuestionSeconds || 20);
  };

  const handleSelectOption = (idx: number) => {
    if (answered || !game) return;
    const currentQ = game.questions[currentQIndex];
    const isCorrect = idx === currentQ.correctAnswerIndex;
    const timeSpentOnQ = Math.round((Date.now() - qStartTime) / 1000);

    setSelectedOption(idx);
    setAnswered(true);

    const newAnswer: StudentGameAnswerRecord = {
      questionId: currentQ.id,
      question: currentQ.question,
      selectedOption: idx,
      selectedAnswer: currentQ.options[idx] || '(Chưa chọn)',
      correctAnswer: currentQ.options[currentQ.correctAnswerIndex] || '',
      isCorrect,
      itemType: 'mcq',
      ...(currentQ.explanation ? { explanation: currentQ.explanation } : {}),
      ...(currentQ.sourceCitation ? { sourceCitation: currentQ.sourceCitation } : {}),
      ...(currentQ.knowledgeId ? { knowledgeId: currentQ.knowledgeId } : {}),
      timeSeconds: timeSpentOnQ,
    };
    setAnswersLog((prev) => [...prev, newAnswer]);

    if (isCorrect) {
      playSound('correct', soundEnabled);
      const speedBonus = Math.max(0, timeLeft * 5);
      const streakBonus = streak * 20;
      const points = 100 + speedBonus + streakBonus;
      setScore((prev) => prev + points);
      const newStreak = streak + 1;
      setStreak(newStreak);
      if (newStreak > maxStreak) setMaxStreak(newStreak);
    } else {
      playSound('wrong', soundEnabled);
      setStreak(0);
    }
  };

  const handleAnswerTimeout = () => {
    if (answered || !game) return;
    const currentQ = game.questions[currentQIndex];
    setSelectedOption(-1);
    setAnswered(true);
    playSound('wrong', soundEnabled);
    setStreak(0);

    const newAnswer: StudentGameAnswerRecord = {
      questionId: currentQ.id,
      question: currentQ.question,
      selectedOption: -1,
      selectedAnswer: '(Hết thời gian)',
      correctAnswer: currentQ.options[currentQ.correctAnswerIndex] || '',
      isCorrect: false,
      itemType: 'mcq',
      ...(currentQ.explanation ? { explanation: currentQ.explanation } : {}),
      ...(currentQ.sourceCitation ? { sourceCitation: currentQ.sourceCitation } : {}),
      ...(currentQ.knowledgeId ? { knowledgeId: currentQ.knowledgeId } : {}),
      timeSeconds: game.timePerQuestionSeconds || 20,
    };
    setAnswersLog((prev) => [...prev, newAnswer]);
  };

  const handleNextQuestion = () => {
    if (!game) return;
    playSound('click', soundEnabled);

    if (currentQIndex < game.questions.length - 1) {
      setCurrentQIndex((prev) => prev + 1);
      setSelectedOption(null);
      setAnswered(false);
      setTimeLeft(game.timePerQuestionSeconds || 20);
      setQStartTime(Date.now());
    } else {
      finishGame();
    }
  };

  const persistGameSession = async (
    targetGame: GameItem,
    session: StudentGameSession
  ): Promise<{
    cloudSaved: boolean;
    serverSaved: boolean;
    closedError: string | null;
    errorDetail: string | null;
    finalSession: StudentGameSession;
  }> => {
    let serverSaved = false;
    let cloudSaved = false;
    let closedError: string | null = null;
    let errorDetail: string | null = null;
    let finalSession: StudentGameSession = session;

    // 1. Send to Express API first with 15s timeout so server verifies score, counts & answers
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const apiRes = await fetch(`/api/games/${encodeURIComponent(targetGame.id)}/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(session),
        signal: controller.signal,
      });

      if (apiRes.ok) {
        const apiData = await apiRes.json();
        serverSaved = Boolean(apiData?.success);
        if (apiData?.session) {
          finalSession = {
            ...session,
            ...apiData.session,
            id: apiData.sessionId || apiData.session.id || session.id,
            verifiedByServer: true,
          };
        }
        if (apiData?.receiptToken) {
          try {
            localStorage.setItem(
              `tin_hoc_game_receipt_${targetGame.id}_${finalSession.id}`,
              String(apiData.receiptToken)
            );
          } catch {}
        }
      } else if (apiRes.status === 403) {
        const errData = await apiRes.json().catch(() => ({}));
        if (errData?.closed) {
          closedError = errData.error || 'Phòng chơi đã được giáo viên tạm đóng.';
          return { cloudSaved: false, serverSaved: false, closedError, errorDetail: closedError, finalSession };
        }
        errorDetail = errData?.error || 'Không có quyền lưu điểm.';
      } else if (apiRes.status !== 404) {
        const errData = await apiRes.json().catch(() => ({}));
        errorDetail = errData?.error || `Máy chủ trả về lỗi (${apiRes.status}).`;
      }
    } catch (err: any) {
      errorDetail =
        err?.name === 'AbortError'
          ? 'Kết nối máy chủ quá thời gian (15 giây).'
          : 'Không thể kết nối máy chủ trò chơi.';
    } finally {
      window.clearTimeout(timeoutId);
    }

    // 2. Mirror verified session to Cloud Firestore (shared across Preview & Published containers!)
    try {
      await submitGameSessionToCloud(targetGame.id, finalSession, targetGame);
      cloudSaved = true;
    } catch (cloudErr: any) {
      const msg = cloudErr?.message || '';
      if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
        closedError = closedError || 'Phòng trò chơi có thể đã được giáo viên tạm đóng.';
      }
      console.warn('Cloud Firestore game session save failed:', cloudErr);
    }

    return { cloudSaved, serverSaved, closedError, errorDetail, finalSession };
  };

  const commitVerifiedGameSession = (targetGame: GameItem, session: StudentGameSession) => {
    try {
      const existing = JSON.parse(localStorage.getItem(`tin_hoc_game_sessions_${targetGame.id}`) || '[]');
      const deduped = [session, ...existing.filter((s: any) => s?.id !== session.id)];
      localStorage.setItem(`tin_hoc_game_sessions_${targetGame.id}`, JSON.stringify(deduped));
    } catch {}
    setScore(session.score);
    fetchLeaderboard(targetGame.id, session);
    setPendingSession(null);
    setSessionSavedId(session.id);
    if (onSessionComplete) onSessionComplete(session);
  };

  const finishGame = async () => {
    if (!game || savingRef.current) return;
    savingRef.current = true;
    setIsFinished(true);
    playSound('fanfare', soundEnabled);

    const correctCount = answersLog.filter((a) => a.isCorrect).length;
    const partialCount = answersLog.filter((a) => !a.isCorrect && a.isPartial).length;
    const normalizedCls = normalizeClassName(className, game.grade);
    const sessionId = generateUniqueId('sess');
    const session: StudentGameSession = {
      id: sessionId,
      idempotencyKey: sessionId,
      gameId: game.id,
      gameTitle: game.title,
      grade: game.grade,
      lessonTitle: game.lessonTitle,
      gameType: game.gameType,
      version: game.analysisVersion || game.publishedAt || undefined,
      studentKey: normalizeStudentKey(studentName.trim(), normalizedCls, game.grade),
      studentName: studentName.trim(),
      className: normalizedCls,
      computerNumber,
      avatar: selectedAvatar,
      score,
      correctCount,
      partialCount,
      incorrectCount: Math.max(0, answersLog.length - correctCount - partialCount),
      unansweredCount: Math.max(0, game.questions.length - answersLog.length),
      totalQuestions: game.questions.length,
      timeSpentSeconds: totalSecondsElapsed,
      maxStreak,
      answers: answersLog,
      questionSnapshots: buildGameQuestionSnapshots(game),
      playedAt: new Date().toISOString(),
      sheetsSyncStatus: 'pending',
    };

    setIsSavingSession(true);
    setSaveError(null);
    setSessionSavedId(null);
    try {
      const { cloudSaved, serverSaved, closedError, errorDetail, finalSession } =
        await persistGameSession(game, session);
      if (!cloudSaved && !serverSaved) {
        setPendingSession(session);
        setSaveError(
          closedError ||
            `${errorDetail ? `${errorDetail} ` : ''}Không thể lưu kết quả lên hệ thống. Em hãy nhấn "Thử lưu lại kết quả" bên dưới!`
        );
        return;
      }
      commitVerifiedGameSession(game, finalSession);
    } catch (err: any) {
      setPendingSession(session);
      setSaveError(err?.message || 'Đã xảy ra lỗi khi lưu kết quả. Em hãy nhấn "Thử lưu lại kết quả"!');
    } finally {
      savingRef.current = false;
      setIsSavingSession(false);
    }
  };

  const handleRetrySaveSession = async () => {
    if (!game || !pendingSession || savingRef.current) return;
    savingRef.current = true;
    setIsSavingSession(true);
    setSaveError(null);
    try {
      const { cloudSaved, serverSaved, closedError, errorDetail, finalSession } =
        await persistGameSession(game, pendingSession);
      if (!cloudSaved && !serverSaved) {
        setSaveError(
          closedError ||
            `${errorDetail ? `${errorDetail} ` : ''}Vẫn chưa thể kết nối để lưu kết quả. Em vui lòng thử lại sau ít giây nhé!`
        );
        return;
      }
      commitVerifiedGameSession(game, finalSession);
    } catch (err: any) {
      setSaveError(err?.message || 'Không thể lưu lại kết quả.');
    } finally {
      savingRef.current = false;
      setIsSavingSession(false);
    }
  };

  const finishUnifiedGame = async (stats: GameCompletionStats) => {
    if (!game || savingRef.current) return;
    savingRef.current = true;
    setScore(stats.score);
    setMaxStreak(stats.maxStreak);
    setTotalSecondsElapsed(stats.elapsedSeconds);
    setTotalMoves(stats.totalMoves || 0);
    setMatchedPairsCount(stats.correctCount);
    setAnswersLog(stats.answersLog);
    setIsFinished(true);

    const sessionId = generateUniqueId('sess');
    const totalQ = Math.max(1, stats.totalQuestions);
    const partialCount = stats.answersLog.filter((a) => !a.isCorrect && a.isPartial).length;
    const normalizedCls = normalizeClassName(className, game.grade);
    const session: StudentGameSession = {
      id: sessionId,
      idempotencyKey: sessionId,
      gameId: game.id,
      gameTitle: game.title,
      grade: game.grade,
      lessonTitle: game.lessonTitle,
      gameType: game.gameType,
      version: game.analysisVersion || game.publishedAt || undefined,
      studentKey: normalizeStudentKey(studentName.trim(), normalizedCls, game.grade),
      studentName: studentName.trim(),
      className: normalizedCls,
      computerNumber,
      avatar: selectedAvatar,
      score: stats.score,
      correctCount: stats.correctCount,
      partialCount,
      incorrectCount: Math.max(0, stats.answersLog.length - stats.correctCount - partialCount),
      unansweredCount: Math.max(0, totalQ - stats.answersLog.length),
      totalQuestions: totalQ,
      totalMoves: stats.totalMoves,
      timeSpentSeconds: stats.elapsedSeconds,
      maxStreak: stats.maxStreak,
      answers: stats.answersLog,
      questionSnapshots: buildGameQuestionSnapshots(game),
      playedAt: new Date().toISOString(),
      sheetsSyncStatus: 'pending',
    };

    setIsSavingSession(true);
    setSaveError(null);
    setSessionSavedId(null);
    try {
      const { cloudSaved, serverSaved, closedError, errorDetail, finalSession } =
        await persistGameSession(game, session);
      if (!cloudSaved && !serverSaved) {
        setPendingSession(session);
        setSaveError(
          closedError ||
            `${errorDetail ? `${errorDetail} ` : ''}Không thể lưu kết quả lên hệ thống. Em hãy nhấn "Thử lưu lại kết quả" bên dưới!`
        );
        return;
      }
      commitVerifiedGameSession(game, finalSession);
    } catch (err: any) {
      setPendingSession(session);
      setSaveError(err?.message || 'Đã xảy ra lỗi khi lưu kết quả. Em hãy nhấn "Thử lưu lại kết quả"!');
    } finally {
      savingRef.current = false;
      setIsSavingSession(false);
    }
  };

  const handlePlayAgain = () => {
    setCurrentQIndex(0);
    setScore(0);
    setStreak(0);
    setMaxStreak(0);
    setSelectedOption(null);
    setAnswered(false);
    setIsFinished(false);
    setTimeLeft(game?.timePerQuestionSeconds || 20);
    setTotalSecondsElapsed(0);
    setTotalMoves(0);
    setMatchedPairsCount(0);
    setMemoryPlaySeed((s) => s + 1);
    setAnswersLog([]);
    setQStartTime(Date.now());
    setSaveError(null);
    setSessionSavedId(null);
    setPendingSession(null);
    setIsSavingSession(false);
  };

  const returnToStudentJoinScreen = () => {
    setShowExitConfirm(false);
    handlePlayAgain();
    setHasJoined(false);
    setShowAnswerReview(false);
    setGame(null);
    setPinInput('');
    setErrorMsg('');
    const url = new URL(window.location.href);
    ['pin', 'gameId', 'code', 'wsId', 'student'].forEach((k) => url.searchParams.delete(k));
    url.searchParams.set('mode', 'game');
    window.history.replaceState({}, '', url.pathname + url.search);
  };

  const needsExitConfirmation =
    hasJoined &&
    (!isFinished || isSavingSession || Boolean(saveError && pendingSession));

  const handleRequestExit = () => {
    if (needsExitConfirmation) {
      setShowExitConfirm(true);
      return;
    }
    if (isTeacherPreview) {
      onBackToTeacher();
    } else {
      returnToStudentJoinScreen();
    }
  };

  const handleConfirmExit = () => {
    setShowExitConfirm(false);
    if (isTeacherPreview) {
      onBackToTeacher();
    } else {
      returnToStudentJoinScreen();
    }
  };

  const handleRequestTeacherHome = () => {
    if (!isTeacherPreview) return;
    if (needsExitConfirmation) {
      setShowExitConfirm(true);
      return;
    }
    (onGoToTeacherHome || onBackToTeacher)();
  };

  // 1. PIN INPUT SCREEN IF NO GAME LOADED
  if (!game) {
    return (
      <div className="min-h-screen bg-linear-to-b from-sky-50 via-teal-50 to-indigo-50 flex flex-col justify-between p-4 sm:p-8 font-sans">
        <div className="max-w-md mx-auto w-full pt-10 text-center space-y-6">
          {/* Logo school */}
          <div className="w-24 h-24 mx-auto rounded-full bg-white shadow-xl shadow-teal-200 border-2 border-teal-500 p-2 flex items-center justify-center animate-bounce">
            <img
              src="/assets/logo-lac-long-quan.png"
              alt="Logo Trường Tiểu học Lạc Long Quân"
              className="w-full h-full object-contain"
            />
          </div>

          <div>
            <span className="px-3.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-black uppercase tracking-wider">
              Đấu trường Trò chơi Tin học
            </span>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight mt-2">
              THAM GIA PHÒNG CHƠI TIN HỌC
            </h1>
            <p className="text-xs text-slate-600 mt-1 font-medium">
              Trường Tiểu học Lạc Long Quân • Giáo viên: Nguyễn Ân Nhân
            </p>
          </div>

          <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-xl space-y-4 text-left">
            <label className="block text-xs font-bold text-slate-700">
              Nhập mã PIN phòng chơi do Thầy/Cô chiếu trên bảng:
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="VD: PIN-825"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.toUpperCase())}
                className="flex-1 px-4 py-3 rounded-2xl bg-slate-50 border-2 border-emerald-300 text-base font-black text-center tracking-widest text-emerald-950 uppercase focus:outline-hidden focus:border-emerald-600"
              />
              <button
                onClick={() => loadGame(pinInput)}
                disabled={loading || !pinInput.trim()}
                className="px-6 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-extrabold text-sm shadow-md transition-all cursor-pointer shrink-0"
              >
                {loading ? 'Đang vào...' : 'VÀO CHƠI 🚀'}
              </button>
            </div>

            {errorMsg && (
              <p className="text-xs font-bold text-rose-600 bg-rose-50 p-2.5 rounded-xl border border-rose-200">
                {errorMsg}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            {onSwitchToWorksheets && (
              <button
                type="button"
                onClick={onSwitchToWorksheets}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-teal-50 text-teal-700 border border-teal-200 text-xs font-bold shadow-2xs transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Chuyển sang Phiếu học tập</span>
              </button>
            )}
            {isTeacherPreview && (
              <>
                <button
                  type="button"
                  onClick={onBackToTeacher}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Về Xưởng trò chơi</span>
                </button>
                <button
                  type="button"
                  onClick={() => (onGoToTeacherHome || onBackToTeacher)()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold transition-colors cursor-pointer"
                >
                  <Home className="w-3.5 h-3.5" />
                  <span>Về trang chủ giáo viên</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 2. STUDENT REGISTRATION SCREEN BEFORE PLAYING
  if (!hasJoined) {
    const classOptions = getStandardClassesForGrade(game.grade);

    return (
      <div className="min-h-screen bg-linear-to-b from-sky-50 via-teal-50 to-indigo-50 flex flex-col justify-between p-4 sm:p-8 font-sans">
        <div className="max-w-lg mx-auto w-full pt-6 space-y-6">
          {/* Header */}
          <div className="text-center space-y-2">
            <div className="w-20 h-20 mx-auto rounded-full bg-white shadow-lg border-2 border-emerald-400 p-1.5 flex items-center justify-center">
              <img
                src="/assets/logo-lac-long-quan.png"
                alt="Logo Trường Tiểu học Lạc Long Quân"
                className="w-full h-full object-contain"
              />
            </div>
            <span className="inline-block px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-black uppercase">
              {game.grade} • {game.title}
            </span>
            <h1 className="text-2xl font-black text-slate-900 uppercase tracking-tight">
              SẴN SÀNG THAM GIA ĐẤU TRƯỜNG
            </h1>
            <p className="text-xs text-slate-600">
              Trường TH Lạc Long Quân • Bài dạy: <b>{game.lessonTitle}</b>
            </p>
          </div>

          {/* Registration Form */}
          <form onSubmit={handleJoinGame} className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200 shadow-xl space-y-5">
            <div>
              <label className="block text-xs font-black text-slate-700 mb-1.5">
                Họ và tên của em <span className="text-rose-500">*</span>:
              </label>
              <input
                type="text"
                required
                placeholder="VD: Nguyễn Bảo Long"
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                className="w-full px-4 py-3 rounded-2xl bg-slate-50 border-2 border-slate-200 text-base font-bold text-slate-900 focus:outline-hidden focus:border-emerald-500 focus:bg-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Lớp của em:</label>
                <select
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-sm font-bold text-slate-800 focus:outline-hidden focus:border-emerald-500"
                >
                  {classOptions.map((c) => (
                    <option key={c} value={c}>
                      Lớp {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">Máy tính số:</label>
                <select
                  value={computerNumber}
                  onChange={(e) => setComputerNumber(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-sm font-bold text-slate-800 focus:outline-hidden focus:border-emerald-500"
                >
                  {Array.from({ length: 30 }).map((_, i) => {
                    const numStr = String(i + 1).padStart(2, '0');
                    return (
                      <option key={numStr} value={`Máy ${numStr}`}>
                        Máy {numStr}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            {/* Avatar Selection */}
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Chọn hình đại diện (Avatar) yêu thích của em:
              </label>
              <div className="grid grid-cols-5 gap-2">
                {AVATAR_OPTIONS.map((av) => (
                  <button
                    type="button"
                    key={av}
                    onClick={() => setSelectedAvatar(av)}
                    className={`text-2xl p-2.5 rounded-2xl border transition-all cursor-pointer ${
                      selectedAvatar === av
                        ? 'bg-emerald-100 border-2 border-emerald-500 scale-110 shadow-xs'
                        : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {av}
                  </button>
                ))}
              </div>
            </div>

            {errorMsg && (
              <p className="text-xs font-bold text-rose-600 bg-rose-50 p-2.5 rounded-xl border border-rose-200">
                {errorMsg}
              </p>
            )}

            <button
              type="submit"
              className="w-full py-4 rounded-2xl bg-linear-to-r from-emerald-500 via-teal-500 to-sky-500 hover:from-emerald-600 hover:to-teal-600 text-white font-black text-base shadow-lg shadow-emerald-500/25 transition-all hover:scale-102 cursor-pointer"
            >
              VÀO THI ĐẤU NGAY 🚀
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-center gap-3">
            {isTeacherPreview ? (
              <>
                <button
                  type="button"
                  onClick={onBackToTeacher}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Về Xưởng trò chơi</span>
                </button>
                <button
                  type="button"
                  onClick={() => (onGoToTeacherHome || onBackToTeacher)()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold transition-colors cursor-pointer"
                >
                  <Home className="w-3.5 h-3.5" />
                  <span>Trang chủ giáo viên</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={returnToStudentJoinScreen}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-800 border border-slate-200 text-xs font-bold transition-colors cursor-pointer"
              >
                <Home className="w-3.5 h-3.5" />
                <span>Về trang tham gia</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 3. GAMEPLAY SCREEN OR FINAL LEADERBOARD SCREEN
  const currentQ: GameQuestion = game.questions[currentQIndex] || game.questions[0];

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 font-sans pb-24 selection:bg-emerald-100 relative">
      {/* Top Floating Student Game Bar */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-xs px-3 sm:px-6 py-2.5">
        <div className="max-w-5xl mx-auto flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3">
          {/* Exit / Home + Logo & School Header */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={handleRequestExit}
              data-testid="game-portal-exit-btn"
              title={
                isFinished
                  ? isTeacherPreview
                    ? 'Quay về Xưởng trò chơi'
                    : 'Về trang tham gia học tập'
                  : 'Thoát trò chơi'
              }
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-extrabold border transition-colors shrink-0 cursor-pointer ${
                isFinished
                  ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
                  : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
              }`}
            >
              {isFinished ? (
                <>
                  <Home className="w-3.5 h-3.5 shrink-0" />
                  <span className="whitespace-nowrap">
                    {isTeacherPreview ? 'Về Xưởng' : 'Về trang chủ'}
                  </span>
                </>
              ) : (
                <>
                  <LogOut className="w-3.5 h-3.5 shrink-0" />
                  <span className="whitespace-nowrap">Thoát trò chơi</span>
                </>
              )}
            </button>

            <img
              src="/assets/logo-lac-long-quan.png"
              alt="Logo TH Lạc Long Quân"
              className="hidden sm:block w-9 h-9 object-contain rounded-full border border-emerald-300 bg-white p-0.5 shadow-2xs shrink-0"
            />
            <div className="min-w-0">
              <p className="font-black text-xs text-slate-900 uppercase tracking-tight flex items-center gap-1.5">
                <span className="truncate">TRƯỜNG TH LẠC LONG QUÂN</span>
                <span className="hidden md:inline-block px-1.5 py-0.2 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-black shrink-0">
                  {isTeacherPreview ? 'CHƠI THỬ' : 'GAME ARENA'}
                </span>
              </p>
              <p className="text-[11px] text-emerald-700 font-bold truncate max-w-[180px] sm:max-w-[260px] md:max-w-none">
                {game.title} • {game.grade}
              </p>
            </div>
          </div>

          {/* Student Badge & Right Actions */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 ml-auto">
            {/* Student info badge */}
            <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-800 text-xs font-bold">
              <span>{selectedAvatar}</span>
              <span className="hidden md:inline truncate max-w-[100px]">{studentName}</span>
              <span className="text-emerald-700 font-black">({normalizeClassName(className, game?.grade)})</span>
            </div>

            {/* Score */}
            <div className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-100 border border-amber-300 text-amber-900 text-xs font-black">
              <Trophy className="w-3.5 h-3.5 text-amber-600" />
              <span>{score} đ</span>
            </div>

            {isTeacherPreview && isFinished && (
              <button
                type="button"
                onClick={handleRequestTeacherHome}
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold transition-colors cursor-pointer shrink-0"
              >
                <Home className="w-3.5 h-3.5" />
                <span>Trang chủ</span>
              </button>
            )}

            {/* Sound Toggle */}
            <button
              onClick={() => setSoundEnabled(!soundEnabled)}
              title={soundEnabled ? 'Tắt âm thanh' : 'Bật âm thanh'}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 transition-all cursor-pointer"
            >
              {soundEnabled ? <Volume2 className="w-4 h-4 text-emerald-600" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
            </button>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="w-full bg-slate-200 h-1.5 mt-2">
          <div
            className="h-full bg-linear-to-r from-emerald-500 to-teal-500 transition-all duration-300"
            style={{
              width: `${
                isFinished
                  ? 100
                  : totalGameItems > 0
                  ? Math.min(100, Math.round((matchedPairsCount / totalGameItems) * 100))
                  : 0
              }%`,
            }}
          />
        </div>
      </header>

      {/* Main Container */}
      <main className="max-w-5xl mx-auto px-4 pt-6 space-y-6">
        {!isFinished ? (
          <GameStageRouter
            game={game}
            mode="student"
            soundEnabled={soundEnabled}
            sessionKey={memoryPlaySeed}
            avatar={selectedAvatar}
            hideCompletionCard
            onPlaySound={(type) => playSound(type, soundEnabled)}
            onScoreChange={handleStageScoreChange}
            onComplete={finishUnifiedGame}
          />
        ) : (
          // FINISHED & LEADERBOARD CELEBRATION
          <div className="space-y-6 max-w-3xl mx-auto">
            {/* Podium Award Banner */}
            <div className="p-6 sm:p-8 rounded-3xl bg-linear-to-r from-emerald-600 via-teal-600 to-indigo-600 text-white shadow-xl text-center space-y-4">
              <div className="text-5xl animate-bounce">{gameMeta.emoji}</div>
              <div>
                <span className="text-xs font-black uppercase tracking-widest text-amber-200">
                  HOÀN THÀNH XUẤT SẮC • {gameMeta.shortName.toUpperCase()}
                </span>
                <h1 className="text-2xl sm:text-3xl font-black mt-1">
                  Chúc mừng em {studentName} (Lớp {normalizeClassName(className, game?.grade)})!
                </h1>
                <p className="text-xs sm:text-sm text-white/90 mt-1">
                  {isMemoryGame
                    ? `Em đã ghép đủ ${matchedPairsCount}/${totalGameItems} cặp thẻ trong ${totalMoves} lượt lật • Thời gian: ${totalSecondsElapsed} giây`
                    : `Em đã hoàn thành đúng ${answersLog.filter((a) => a.isCorrect).length}/${totalGameItems} ${gameMeta.unitLabel} • Thời gian: ${totalSecondsElapsed} giây`}
                </p>
              </div>

              {/* Score Box */}
              <div className="inline-block bg-white/20 backdrop-blur-md px-6 py-3 rounded-2xl border border-white/30">
                <span className="text-[11px] font-black uppercase text-amber-300 block">
                  TỔNG ĐIỂM ĐẠT ĐƯỢC
                </span>
                <span className="text-4xl font-black text-amber-300">{score} ĐIỂM</span>
                <div className="flex justify-center gap-1 text-amber-300 text-lg mt-1">
                  {score >= 800 ? '⭐⭐⭐⭐⭐' : score >= 600 ? '⭐⭐⭐⭐' : '⭐⭐⭐'}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  onClick={handlePlayAgain}
                  className="px-5 py-2.5 rounded-2xl bg-white text-emerald-800 font-extrabold text-xs shadow-md hover:bg-emerald-50 transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Chơi lại cải thiện điểm</span>
                </button>

                <button
                  onClick={() => setShowAnswerReview(!showAnswerReview)}
                  className="px-5 py-2.5 rounded-2xl bg-white/20 hover:bg-white/30 text-white font-extrabold text-xs backdrop-blur-md transition-all flex items-center gap-1.5 cursor-pointer border border-white/30"
                >
                  <HelpCircle className="w-4 h-4" />
                  <span>{showAnswerReview ? 'Ẩn xem lại đáp án' : 'Xem lại đáp án câu hỏi'}</span>
                </button>

                {isTeacherPreview ? (
                  <>
                    <button
                      type="button"
                      onClick={handleRequestExit}
                      className="px-5 py-2.5 rounded-2xl bg-black/30 hover:bg-black/40 text-white font-bold text-xs backdrop-blur-md transition-all cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Về Xưởng trò chơi</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleRequestTeacherHome}
                      className="px-5 py-2.5 rounded-2xl bg-black/30 hover:bg-black/40 text-white font-bold text-xs backdrop-blur-md transition-all cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <Home className="w-3.5 h-3.5" />
                      <span>Về trang chủ giáo viên</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={handleRequestExit}
                    className="px-5 py-2.5 rounded-2xl bg-black/30 hover:bg-black/40 text-white font-bold text-xs backdrop-blur-md transition-all cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <Home className="w-3.5 h-3.5" />
                    <span>Về trang tham gia</span>
                  </button>
                )}
              </div>
            </div>

            {/* Session Persistence Status Banner */}
            {isSavingSession && (
              <div className="p-4 rounded-2xl bg-sky-50 border border-sky-200 text-sky-900 text-xs font-bold flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-sky-600" />
                <span>Đang lưu kết quả thi đấu lên hệ thống cho Thầy Nguyễn Ân Nhân...</span>
              </div>
            )}

            {sessionSavedId && !isSavingSession && (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-bold flex items-center justify-center gap-2">
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  ĐÃ LƯU KẾT QUẢ THÀNH CÔNG (Mã: <strong>{sessionSavedId}</strong>) — Thầy Nguyễn Ân Nhân đã nhận được điểm của em!
                </span>
              </div>
            )}

            {saveError && !isSavingSession && (
              <div className="p-4 rounded-2xl bg-rose-50 border-2 border-rose-300 text-rose-900 text-xs font-bold flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{saveError}</span>
                </div>
                {pendingSession && (
                  <button
                    type="button"
                    onClick={handleRetrySaveSession}
                    className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs cursor-pointer flex items-center gap-1.5 shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Thử lưu lại kết quả</span>
                  </button>
                )}
              </div>
            )}

            {/* Answer Review Section */}
            {showAnswerReview && (
              <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-md space-y-4">
                <h3 className="text-sm font-black text-slate-800 uppercase flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-600" />
                  <span>XEM LẠI ĐÁP ÁN & GIẢI THÍCH CHI TIẾT</span>
                </h3>

                <div className="space-y-3">
                  {answersLog.map((ans, idx) => (
                    <div
                      key={idx}
                      className={`p-4 rounded-2xl border text-xs space-y-1.5 ${
                        ans.isCorrect ? 'bg-emerald-50/60 border-emerald-200' : 'bg-rose-50/60 border-rose-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-extrabold text-slate-900 text-sm">
                          {isMemoryGame ? `Cặp ${idx + 1}: ` : `Câu ${idx + 1}: `}{ans.question}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full font-black text-[10px] shrink-0 ${
                            ans.isCorrect ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {isMemoryGame
                            ? ans.isCorrect
                              ? 'GHÉP NGAY LẦN ĐẦU'
                              : 'ĐÃ GHÉP ĐÚNG'
                            : ans.isCorrect
                            ? 'ĐÚNG'
                            : 'CHƯA ĐÚNG'}
                        </span>
                      </div>
                      <p className="text-slate-700">
                        <b>{isMemoryGame ? 'Thẻ ghép cùng:' : 'Câu trả lời của em:'}</b> {ans.selectedAnswer}
                      </p>
                      {!ans.isCorrect && !isMemoryGame && (
                        <p className="text-emerald-800 font-bold">
                          <b>Đáp án đúng:</b> {ans.correctAnswer}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* LIVE CLASSROOM LEADERBOARD */}
            <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-md space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Trophy className="w-5 h-5 text-amber-500" />
                  <h3 className="text-sm font-black text-slate-900 uppercase tracking-tight">
                    BẢNG XẾP HẠNG LỚP HỌC (TOP HỌC SINH ĐIỂM CAO)
                  </h3>
                </div>
                <span className="text-xs font-bold text-slate-500">
                  {leaderboard.length} lượt thi đấu
                </span>
              </div>

              {leaderboard.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  Em là học sinh đầu tiên hoàn thành thử thách!
                </p>
              ) : (
                <div className="space-y-2">
                  {leaderboard.slice(0, 10).map((sess, idx) => {
                    const isCurrentStudent = sess.studentName === studentName && sess.className === className;
                    return (
                      <div
                        key={sess.id || idx}
                        className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 text-xs transition-all ${
                          isCurrentStudent
                            ? 'bg-amber-50 border-amber-300 ring-2 ring-amber-200 font-bold'
                            : idx === 0
                            ? 'bg-yellow-50/70 border-yellow-200'
                            : idx === 1
                            ? 'bg-slate-50 border-slate-200'
                            : idx === 2
                            ? 'bg-amber-50/40 border-amber-200'
                            : 'bg-white border-slate-100'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          {/* Rank badge */}
                          <span
                            className={`w-7 h-7 rounded-xl flex items-center justify-center font-black text-xs shrink-0 ${
                              idx === 0
                                ? 'bg-amber-400 text-slate-950 shadow-xs'
                                : idx === 1
                                ? 'bg-slate-300 text-slate-800'
                                : idx === 2
                                ? 'bg-amber-600 text-white'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : idx + 1}
                          </span>

                          <span className="text-xl shrink-0">{sess.avatar || '🚀'}</span>

                          <div>
                            <p className="font-extrabold text-slate-900 flex items-center gap-1.5">
                              <span>{sess.studentName}</span>
                              {isCurrentStudent && (
                                <span className="px-1.5 py-0.2 rounded-md bg-amber-200 text-amber-900 text-[10px] font-black">
                                  BẠN Ở ĐÂY
                                </span>
                              )}
                            </p>
                            <p className="text-[10px] text-slate-500">
                              Lớp {normalizeClassName(sess.className, game?.grade)} • {sess.computerNumber} •{' '}
                              {sess.gameType === 'memory_card'
                                ? `Ghép ${sess.correctCount}/${sess.totalQuestions} cặp${sess.totalMoves ? ` • ${sess.totalMoves} lượt lật` : ''}`
                                : `Đúng ${sess.correctCount}/${sess.totalQuestions} ${getGameTypeMeta(sess.gameType).unitLabel}`}
                            </p>
                          </div>
                        </div>

                        <div className="text-right">
                          <p className="font-black text-emerald-700 text-sm">{sess.score} đ</p>
                          <p className="text-[10px] text-slate-400">{sess.timeSpentSeconds}s</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      <ExitConfirmModal
        isOpen={showExitConfirm}
        title={
          isSavingSession
            ? 'Đang lưu kết quả lượt chơi'
            : saveError && pendingSession
            ? 'Kết quả chưa được lưu'
            : 'Xác nhận thoát trò chơi'
        }
        message={
          isSavingSession
            ? 'Hệ thống đang lưu điểm và kết quả của em. Em vui lòng chờ vài giây hoặc nhấn "Thoát ngay" nếu vẫn muốn rời khỏi phòng chơi.'
            : saveError && pendingSession
            ? 'Kết quả lượt chơi này chưa lưu được lên hệ thống. Nếu thoát ngay bây giờ, kết quả có thể bị mất. Bạn có chắc chắn muốn thoát không?'
            : isTeacherPreview
            ? 'Bạn đang chơi thử trò chơi chưa hoàn thành. Nếu thoát bây giờ, lượt chơi thử hiện tại sẽ được đặt lại. Bạn muốn quay về đâu?'
            : 'Em chưa hoàn thành trò chơi. Nếu thoát bây giờ, bài làm và điểm số của lượt chơi này sẽ chưa được lưu. Em có chắc muốn thoát không?'
        }
        stayLabel={isSavingSession ? 'Chờ lưu xong' : 'Ở lại chơi tiếp'}
        confirmLabel={isTeacherPreview ? 'Về Xưởng trò chơi' : 'Thoát trò chơi'}
        confirmIcon={isTeacherPreview ? 'home' : 'exit'}
        secondaryAction={
          isTeacherPreview
            ? {
                label: 'Về trang chủ giáo viên',
                variant: 'indigo',
                onClick: () => {
                  setShowExitConfirm(false);
                  (onGoToTeacherHome || onBackToTeacher)();
                },
              }
            : undefined
        }
        onStay={() => setShowExitConfirm(false)}
        onConfirm={handleConfirmExit}
      />
    </div>
  );
};
