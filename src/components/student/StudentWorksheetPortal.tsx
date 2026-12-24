import { getSchoolYear } from '../../utils/schoolYear';
import React from 'react';
import {
  Sparkles,
  Send,
  CheckCircle,
  Laptop,
  Star,
  Award,
  ArrowLeft,
  Clock,
  User,
  School,
  Check,
  RefreshCw,
  Volume2,
  VolumeX,
  Printer,
  ChevronRight,
  AlertCircle,
  RotateCcw,
  Zap,
  HelpCircle,
  CheckSquare,
  Square,
  Flame,
  Home,
  LogOut,
  Gamepad2,
} from 'lucide-react';
import { Worksheet, WorksheetExercise, StudentWorksheetSubmission } from '../../types';
import {
  getStandardClassesForGrade,
  normalizeClassName,
} from '../../utils/classUtils';
import {
  asCleanString,
  extractStructuredContentText,
  getEffectiveQuestionText,
  normalizeMatchingPairs,
  normalizeStringArray,
  validateWorksheetExercises,
} from '../../services/worksheetValidator';
import {
  resolveWorksheetFromCloud,
  submitWorksheetToCloud,
} from '../../services/firestoreSyncService';
import {
  buildWorksheetQuestionSnapshots,
  generateUniqueId,
  gradeWorksheetSubmission,
  calculateWorksheetProgress,
  StructuredWorksheetRawAnswers,
} from '../../utils/submissionGrader';
import { normalizeStudentKey } from '../../utils/assessmentUtils';
import { ExitConfirmModal } from '../common/ExitConfirmModal';

interface StudentWorksheetPortalProps {
  worksheet?: Worksheet | null;
  isTeacherPreview?: boolean;
  onBackToTeacher: () => void;
  onGoToTeacherHome?: () => void;
  onSwitchToGames?: () => void;
  onSubmissionSuccess?: (submission: StudentWorksheetSubmission) => void;
}

// Sound effects generator using Web Audio API (zero external assets needed)
const playSoundEffect = (type: 'click' | 'correct' | 'wrong' | 'fanfare', soundEnabled = true) => {
  if (!soundEnabled || typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();

    if (type === 'click') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(480, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(800, ctx.currentTime + 0.05);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.01, ctx.currentTime + 0.05);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.06);
    } else if (type === 'correct') {
      const now = ctx.currentTime;
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + i * 0.08);
        gain.gain.setValueAtTime(0.15, now + i * 0.08);
        gain.gain.linearRampToValueAtTime(0.01, now + i * 0.08 + 0.15);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.08);
        osc.stop(now + i * 0.08 + 0.16);
      });
    } else if (type === 'wrong') {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.linearRampToValueAtTime(160, now + 0.2);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.linearRampToValueAtTime(0.01, now + 0.2);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.22);
    } else if (type === 'fanfare') {
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
      const now = ctx.currentTime;
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.1);
        gain.gain.setValueAtTime(0.18, now + idx * 0.1);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.1 + 0.4);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.1);
        osc.stop(now + idx * 0.1 + 0.45);
      });
    }
  } catch {
    // AudioContext might be blocked until user gesture, ignore gracefully
  }
};

export const StudentWorksheetPortal: React.FC<StudentWorksheetPortalProps> = ({
  worksheet: initialWorksheet,
  isTeacherPreview = false,
  onBackToTeacher,
  onGoToTeacherHome,
  onSwitchToGames,
  onSubmissionSuccess,
}) => {
  const [worksheet, setWorksheet] = React.useState<Worksheet | null>(() => {
    if (!initialWorksheet) return null;
    const val = validateWorksheetExercises(
      initialWorksheet.exercises || [],
      initialWorksheet.grade,
      initialWorksheet.lessonTitle
    );
    return { ...initialWorksheet, exercises: val.repairedExercises };
  });

  React.useEffect(() => {
    if (initialWorksheet) {
      const val = validateWorksheetExercises(
        initialWorksheet.exercises || [],
        initialWorksheet.grade,
        initialWorksheet.lessonTitle
      );
      const fullWs: Worksheet = { ...initialWorksheet, exercises: val.repairedExercises };
      gradingSourceWsRef.current = fullWs;
      setWorksheet({
        ...fullWs,
        exercises: fullWs.exercises.map(stripAnswerKeysFromExercise),
      });
    }
  }, [initialWorksheet]);

  const [shareCodeInput, setShareCodeInput] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState('');

  // Student Info State (Paper header)
  const [studentName, setStudentName] = React.useState('');
  const initialGradeNum = initialWorksheet?.grade ? initialWorksheet.grade.replace(/[^0-9]/g, '') : '3';
  const [className, setClassName] = React.useState(`${initialGradeNum || '3'}/1`);
  const [computerNumber, setComputerNumber] = React.useState('Máy 01');

  // Synchronize className when worksheet grade updates
  React.useEffect(() => {
    if (worksheet?.grade) {
      const g = worksheet.grade.replace(/[^0-9]/g, '') || '3';
      setClassName((prev) => {
        if (!prev || prev === '3A1' || prev.endsWith('A1')) return `${g}/1`;
        return normalizeClassName(prev, worksheet.grade);
      });
    }
  }, [worksheet?.grade]);

  // Live timer & Sound controls
  const [secondsElapsed, setSecondsElapsed] = React.useState(0);
  const [timerRunning, setTimerRunning] = React.useState(true);
  const [soundEnabled, setSoundEnabled] = React.useState(true);

  // Live interactive answer state
  // Multiple Choice: exId -> 'A' | 'B' | 'C' | 'D'
  // Matching: exId -> { [leftIdx]: rightIdx }
  // Fill in blanks: exId -> { [blankIdx]: string }
  // Practice checklist: exId -> number[] (indices of checked steps)
  // General text / reflection: exId -> string
  const [mcAnswers, setMcAnswers] = React.useState<Record<string, string>>({});
  const [matchingSelections, setMatchingSelections] = React.useState<
    Record<string, { activeLeft: number | null; pairs: Record<number, number> }>
  >({});
  const [fibAnswers, setFibAnswers] = React.useState<Record<string, Record<number, string>>>({});
  const [practiceChecks, setPracticeChecks] = React.useState<Record<string, number[]>>({});
  const [textAnswers, setTextAnswers] = React.useState<Record<string, string>>({});
  const [bonusAnswer, setBonusAnswer] = React.useState('');

  // Active input focus for Word Bank auto-insert
  const [activeBlankTarget, setActiveBlankTarget] = React.useState<{ exId: string; index: number } | null>(null);

  // Review & Liveworksheets grading state
  const [isGraded, setIsGraded] = React.useState(false);
  const [scoreEarned, setScoreEarned] = React.useState<number>(0);
  const [starsRating, setStarsRating] = React.useState<1 | 2 | 3>(3);
  const [manualPendingCount, setManualPendingCount] = React.useState<number>(0);
  const [maxAutoScore, setMaxAutoScore] = React.useState<number>(10);
  const [detailedResults, setDetailedResults] = React.useState<
    Record<string, { isCorrect: boolean; scoreEarned: number; maxScore: number; details: string }>
  >({});
  const [showConfetti, setShowConfetti] = React.useState(false);
  const [submissionReceipt, setSubmissionReceipt] = React.useState<StudentWorksheetSubmission | null>(null);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [submissionSaved, setSubmissionSaved] = React.useState<boolean>(false);
  const [pendingSubmission, setPendingSubmission] = React.useState<StudentWorksheetSubmission | null>(null);
  const [showExitConfirm, setShowExitConfirm] = React.useState(false);
  const submittingRef = React.useRef(false);
  const gradingSourceWsRef = React.useRef<Worksheet | null>(initialWorksheet || null);

  const stripAnswerKeysFromExercise = (ex: WorksheetExercise): WorksheetExercise => {
    const {
      teacherAnswerKey: _tak,
      correctOption: _co,
      isTrueStatement: _its,
      fillAnswers: _fa,
      ...rest
    } = ex;
    return rest as WorksheetExercise;
  };

  // Restore safe student draft when worksheet loads (keeps answers across reloads/drops)
  React.useEffect(() => {
    if (!worksheet?.id || isGraded) return;
    try {
      const rawDraft = localStorage.getItem(`tin_hoc_draft_ws_${worksheet.id}`);
      if (!rawDraft) return;
      const draft = JSON.parse(rawDraft);
      if (draft.studentName && !studentName) setStudentName(String(draft.studentName));
      if (draft.className) setClassName(String(draft.className));
      if (draft.computerNumber) setComputerNumber(String(draft.computerNumber));
      if (draft.mcAnswers && typeof draft.mcAnswers === 'object') setMcAnswers(draft.mcAnswers);
      if (draft.matchingSelections && typeof draft.matchingSelections === 'object') {
        setMatchingSelections(draft.matchingSelections);
      }
      if (draft.fibAnswers && typeof draft.fibAnswers === 'object') setFibAnswers(draft.fibAnswers);
      if (draft.practiceChecks && typeof draft.practiceChecks === 'object') {
        setPracticeChecks(draft.practiceChecks);
      }
      if (draft.textAnswers && typeof draft.textAnswers === 'object') setTextAnswers(draft.textAnswers);
      if (typeof draft.bonusAnswer === 'string') setBonusAnswer(draft.bonusAnswer);
    } catch {}
  }, [worksheet?.id]);

  // Auto-save draft answers safely while working (separate from teacher submission storage!)
  React.useEffect(() => {
    if (!worksheet?.id || isGraded) return;
    const hasAnyInput =
      Boolean(studentName.trim()) ||
      Object.keys(mcAnswers).length > 0 ||
      Object.keys(matchingSelections).length > 0 ||
      Object.keys(fibAnswers).length > 0 ||
      Object.keys(practiceChecks).length > 0 ||
      Object.keys(textAnswers).length > 0 ||
      Boolean(bonusAnswer.trim());
    if (!hasAnyInput) return;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          `tin_hoc_draft_ws_${worksheet.id}`,
          JSON.stringify({
            studentName,
            className,
            computerNumber,
            mcAnswers,
            matchingSelections,
            fibAnswers,
            practiceChecks,
            textAnswers,
            bonusAnswer,
            savedAt: new Date().toISOString(),
          })
        );
      } catch {}
    }, 800);
    return () => window.clearTimeout(timer);
  }, [
    worksheet?.id,
    isGraded,
    studentName,
    className,
    computerNumber,
    mcAnswers,
    matchingSelections,
    fibAnswers,
    practiceChecks,
    textAnswers,
    bonusAnswer,
  ]);

  // Initialize timer
  React.useEffect(() => {
    if (!timerRunning || isGraded) return;
    const interval = setInterval(() => {
      setSecondsElapsed((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [timerRunning, isGraded]);

  // Load worksheet from URL if not provided directly
  React.useEffect(() => {
    if (!worksheet) {
      const params = new URLSearchParams(window.location.search);
      const wsId = params.get('wsId') || params.get('code');
      if (wsId) {
        loadWorksheet(wsId);
      }
    }
  }, []);

  // Set default class based on grade
  React.useEffect(() => {
    if (worksheet && worksheet.grade) {
      const num = worksheet.grade.replace(/[^0-9]/g, '') || '3';
      setClassName(`${num}/1`);
    }
  }, [worksheet]);

  const loadWorksheet = async (idOrCode: string) => {
    const cleanCode = idOrCode.trim();
    if (!cleanCode) return;
    setLoading(true);
    setErrorMsg('');
    try {
      // 1. Try Cloud Firestore first (works across Preview & Published containers without auth)
      const cloudWs = await resolveWorksheetFromCloud(cleanCode);
      if (cloudWs) {
        if (cloudWs.isPublished === false) {
          setErrorMsg('Phiếu học tập này hiện đang tạm đóng nhận bài. Em hãy liên hệ Thầy/Cô để mở lại nhé!');
          return;
        }
        const val = validateWorksheetExercises(cloudWs.exercises || [], cloudWs.grade, cloudWs.lessonTitle);
        const fullWs: Worksheet = { ...cloudWs, exercises: val.repairedExercises };
        gradingSourceWsRef.current = fullWs;
        setWorksheet({
          ...fullWs,
          exercises: fullWs.exercises.map(stripAnswerKeysFromExercise),
        });
        return;
      }

      // 2. Fallback to Express server API
      const res = await fetch(`/api/worksheets/${encodeURIComponent(cleanCode)}`);
      if (res.status === 403) {
        const data = await res.json().catch(() => ({}));
        if (data?.closed) {
          setErrorMsg(data.error || 'Phiếu học tập này hiện đang tạm đóng nhận bài. Em hãy liên hệ Thầy/Cô nhé!');
          return;
        }
      }
      if (res.ok) {
        const data = await res.json();
        if (data.worksheet) {
          const ws = data.worksheet;
          if (ws.isPublished === false) {
            setErrorMsg('Phiếu học tập này hiện đang tạm đóng nhận bài. Em hãy liên hệ Thầy/Cô để mở lại nhé!');
            return;
          }
          const val = validateWorksheetExercises(ws.exercises || [], ws.grade, ws.lessonTitle);
          const cleanWs: Worksheet = { ...ws, exercises: val.repairedExercises };
          gradingSourceWsRef.current = cleanWs;
          setWorksheet({
            ...cleanWs,
            exercises: cleanWs.exercises.map(stripAnswerKeysFromExercise),
          });
          return;
        }
      }

      // 3. Check localStorage fallback
      const local =
        localStorage.getItem(`tin_hoc_shared_ws_${cleanCode}`) ||
        localStorage.getItem(`tin_hoc_shared_ws_${cleanCode.toUpperCase()}`);
      if (local) {
        const ws = JSON.parse(local);
        if (ws.isPublished === false) {
          setErrorMsg('Phiếu học tập này hiện đang tạm đóng nhận bài. Em hãy liên hệ Thầy/Cô nhé!');
          return;
        }
        const val = validateWorksheetExercises(ws.exercises || [], ws.grade, ws.lessonTitle);
        const fullWs: Worksheet = { ...ws, exercises: val.repairedExercises };
        gradingSourceWsRef.current = fullWs;
        setWorksheet({
          ...fullWs,
          exercises: fullWs.exercises.map(stripAnswerKeysFromExercise),
        });
        return;
      }

      setErrorMsg('Không tìm thấy phiếu học tập với mã này. Em hãy kiểm tra lại nhé!');
    } catch {
      setErrorMsg('Không thể kết nối máy chủ. Em hãy thử lại sau ít giây nhé!');
    } finally {
      setLoading(false);
    }
  };

  // Helper parser for Multiple Choice Options
  const getParsedMultipleChoice = (ex: WorksheetExercise) => {
    let rawOptions: string[] = normalizeStringArray(ex.options);
    if (rawOptions.length < 4) {
      // Safely parse from content: lines starting with A., B., C., D.
      const safeText = extractStructuredContentText(ex.content, 'multiple_choice');
      const lines = safeText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const parsed = lines.filter((l) => /^[A-D][.:)]/i.test(l));
      if (parsed.length >= 4) {
        rawOptions = parsed;
      }
    }

    if (rawOptions.length < 4) {
      return rawOptions.map((opt, oIdx) => {
        const letter = String.fromCharCode(65 + oIdx);
        const clean = asCleanString(opt).replace(/^[A-D][\.\:\)\-]\s*/i, '').trim();
        return `${letter}. ${clean}`;
      });
    }

    return rawOptions.slice(0, 4).map((opt, oIdx) => {
      const letter = String.fromCharCode(65 + oIdx);
      const clean = asCleanString(opt).replace(/^[A-D][\.\:\)\-]\s*/i, '').trim();
      return `${letter}. ${clean}`;
    });
  };

  // Helper parser for Matching pairs
  const getParsedMatchingPairs = (ex: WorksheetExercise): { left: string[]; right: string[] } => {
    const structuredPairs = normalizeMatchingPairs(ex.matchingPairs);
    if (structuredPairs.length > 0) {
      return {
        left: structuredPairs.map((p) => p[0]),
        right: structuredPairs.map((p) => p[1]),
      };
    }
    const safeText = extractStructuredContentText(ex.content, 'matching');
    const lines = safeText.split(/\r?\n/).filter((l) => l.includes('--->') || l.includes('-----'));
    if (lines.length > 0) {
      const left: string[] = [];
      const right: string[] = [];
      lines.forEach((line) => {
        const parts = line.split(/----->|--->/);
        if (parts.length >= 2) {
          left.push(parts[0].trim());
          right.push(parts[1].replace(/[\[\]]/g, '').trim());
        }
      });
      if (left.length > 0) return { left, right };
    }
    return { left: [], right: [] };
  };

  // Helper parser for Fill-in-the-blank text and blanks
  const getParsedFillInBlank = (ex: WorksheetExercise) => {
    const rawText = extractStructuredContentText(ex.content, 'fill_in_blank') || asCleanString(ex.questionText);
    const lines = rawText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const wordBank = normalizeStringArray(ex.wordBank, true);
    return { lines, wordBank };
  };

  // Helper parser for Practice Steps
  const getParsedPracticeSteps = (ex: WorksheetExercise) => {
    const steps = normalizeStringArray(ex.practiceSteps ?? ex.practiceTaskDetails?.steps);
    if (steps.length > 0) {
      return steps;
    }
    const safeText = extractStructuredContentText(ex.content, 'practice_task');
    const lines = safeText.split(/\r?\n/).filter((l) => l.includes('Bước') || l.includes('[  ]'));
    if (lines.length > 0) {
      return lines.map((l) => l.replace(/\[\s*\]/g, '').trim());
    }
    return [];
  };

  // Formatting time MM:SS
  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  // Matching pair interaction handlers
  const handleLeftItemClick = (exId: string, leftIdx: number) => {
    if (isGraded) return;
    playSoundEffect('click', soundEnabled);
    setMatchingSelections((prev) => {
      const cur = prev[exId] || { activeLeft: null, pairs: {} };
      if (cur.activeLeft === leftIdx) {
        return { ...prev, [exId]: { ...cur, activeLeft: null } };
      }
      return { ...prev, [exId]: { ...cur, activeLeft: leftIdx } };
    });
  };

  const handleRightItemClick = (exId: string, rightIdx: number) => {
    if (isGraded) return;
    const cur = matchingSelections[exId] || { activeLeft: null, pairs: {} };
    if (cur.activeLeft === null) {
      // If no left active, but already paired, student can click right to disconnect
      playSoundEffect('click', soundEnabled);
      const newPairs = { ...cur.pairs };
      let disconnected = false;
      Object.entries(newPairs).forEach(([lIdx, rIdx]) => {
        if (rIdx === rightIdx) {
          delete newPairs[Number(lIdx)];
          disconnected = true;
        }
      });
      if (disconnected) {
        setMatchingSelections((prev) => ({
          ...prev,
          [exId]: { activeLeft: null, pairs: newPairs },
        }));
      }
      return;
    }

    // Link activeLeft with rightIdx
    playSoundEffect('click', soundEnabled);
    setMatchingSelections((prev) => {
      const pairs = { ...(prev[exId]?.pairs || {}) };
      // Remove any existing match with this rightIdx
      Object.keys(pairs).forEach((k) => {
        if (pairs[Number(k)] === rightIdx) delete pairs[Number(k)];
      });
      pairs[cur.activeLeft!] = rightIdx;
      return {
        ...prev,
        [exId]: { activeLeft: null, pairs },
      };
    });
  };

  const handleClearMatching = (exId: string) => {
    if (isGraded) return;
    playSoundEffect('click', soundEnabled);
    setMatchingSelections((prev) => ({
      ...prev,
      [exId]: { activeLeft: null, pairs: {} },
    }));
  };

  // Word Bank click to fill blank
  const handleWordBankWordClick = (exId: string, word: string) => {
    if (isGraded) return;
    playSoundEffect('click', soundEnabled);

    // If target blank is selected, fill it
    if (activeBlankTarget && activeBlankTarget.exId === exId) {
      setFibAnswers((prev) => ({
        ...prev,
        [exId]: {
          ...(prev[exId] || {}),
          [activeBlankTarget.index]: word,
        },
      }));
      return;
    }

    // Otherwise find first unfilled blank
    setFibAnswers((prev) => {
      const curBlanks = prev[exId] || {};
      let nextEmpty = 0;
      while (curBlanks[nextEmpty] && curBlanks[nextEmpty].trim() !== '') {
        nextEmpty++;
      }
      return {
        ...prev,
        [exId]: {
          ...curBlanks,
          [nextEmpty]: word,
        },
      };
    });
  };

  // Multiple Choice click
  const handleMultipleChoiceSelect = (exId: string, optLetter: string) => {
    if (isGraded) return;
    playSoundEffect('click', soundEnabled);
    setMcAnswers((prev) => ({
      ...prev,
      [exId]: optLetter,
    }));
  };

  // Practice step toggle
  const handlePracticeStepToggle = (exId: string, stepIdx: number) => {
    if (isGraded) return;
    playSoundEffect('click', soundEnabled);
    setPracticeChecks((prev) => {
      const cur = prev[exId] || [];
      if (cur.includes(stepIdx)) {
        return { ...prev, [exId]: cur.filter((i) => i !== stepIdx) };
      }
      return { ...prev, [exId]: [...cur, stepIdx] };
    });
  };

  const buildStructuredRawAnswers = (): StructuredWorksheetRawAnswers => {
    const matching: Record<string, Record<string, number>> = {};
    Object.entries(matchingSelections).forEach(([exId, sel]) => {
      if (sel?.pairs && Object.keys(sel.pairs).length > 0) {
        matching[exId] = {};
        Object.entries(sel.pairs).forEach(([l, r]) => {
          matching[exId][String(l)] = r;
        });
      }
    });
    const fib: Record<string, Record<string, string>> = {};
    Object.entries(fibAnswers).forEach(([exId, blanks]) => {
      if (blanks && Object.keys(blanks).length > 0) {
        fib[exId] = {};
        Object.entries(blanks).forEach(([idx, val]) => {
          fib[exId][String(idx)] = val;
        });
      }
    });
    return {
      mc: { ...mcAnswers },
      matching,
      fib,
      practiceChecks: { ...practiceChecks },
      text: { ...textAnswers },
    };
  };

  const persistSubmissionToBackend = async (
    targetWorksheet: Worksheet,
    submissionPayload: StudentWorksheetSubmission
  ): Promise<{
    cloudSaved: boolean;
    serverSaved: boolean;
    closedError: string | null;
    errorDetail: string | null;
    finalSubmission: StudentWorksheetSubmission;
  }> => {
    let serverSaved = false;
    let cloudSaved = false;
    let closedError: string | null = null;
    let errorDetail: string | null = null;
    let finalSubmission: StudentWorksheetSubmission = submissionPayload;

    // 1. Submit to Express API first with 15s timeout so server performs authoritative grading & receipt generation
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const apiRes = await fetch(`/api/worksheets/${encodeURIComponent(targetWorksheet.id)}/submissions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(submissionPayload),
        signal: controller.signal,
      });

      if (apiRes.ok) {
        const apiData = await apiRes.json();
        serverSaved = Boolean(apiData?.success);
        if (apiData?.submission) {
          finalSubmission = {
            ...submissionPayload,
            ...apiData.submission,
            id: apiData.submissionId || apiData.submission.id || submissionPayload.id,
            verifiedByServer: true,
          };
        }
        if (apiData?.answerKeys && typeof apiData.answerKeys === 'object') {
          setWorksheet((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              exercises: prev.exercises.map((ex) => {
                const k = apiData.answerKeys[ex.id];
                return k ? { ...ex, ...k } : ex;
              }),
            };
          });
        }
        if (apiData?.receiptToken) {
          try {
            localStorage.setItem(
              `tin_hoc_receipt_${targetWorksheet.id}_${finalSubmission.id}`,
              String(apiData.receiptToken)
            );
          } catch {}
        }
      } else if (apiRes.status === 403) {
        const errData = await apiRes.json().catch(() => ({}));
        if (errData?.closed) {
          closedError = errData.error || 'Phiếu học tập đã được giáo viên tạm đóng nhận bài.';
          return { cloudSaved: false, serverSaved: false, closedError, errorDetail: closedError, finalSubmission };
        }
        errorDetail = errData?.error || 'Không có quyền nộp bài.';
      } else if (apiRes.status !== 404) {
        const errData = await apiRes.json().catch(() => ({}));
        errorDetail = errData?.error || `Máy chủ trả về lỗi (${apiRes.status}).`;
      }
    } catch (err: any) {
      errorDetail =
        err?.name === 'AbortError'
          ? 'Kết nối tới máy chủ quá thời gian (15 giây).'
          : 'Không thể kết nối tới máy chủ bài tập.';
    } finally {
      window.clearTimeout(timeoutId);
    }

    // 2. Mirror the server-verified record to Cloud Firestore (shared across Preview & Published containers!)
    try {
      await submitWorksheetToCloud(targetWorksheet.id, finalSubmission, targetWorksheet);
      cloudSaved = true;
    } catch (cloudErr: any) {
      const msg = cloudErr?.message || '';
      if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
        closedError = closedError || 'Phiếu học tập có thể đã bị giáo viên tạm đóng nhận bài.';
      }
      console.warn('Cloud Firestore submission failed:', cloudErr);
    }

    return { cloudSaved, serverSaved, closedError, errorDetail, finalSubmission };
  };

  const applyVerifiedResultToUI = (finalSub: StudentWorksheetSubmission) => {
    const resMap: Record<string, { isCorrect: boolean; scoreEarned: number; maxScore: number; details: string }> = {};
    if (finalSub.detailedResults) {
      Object.entries(finalSub.detailedResults).forEach(([k, v]) => {
        resMap[k] = {
          isCorrect: Boolean(v.isCorrect),
          scoreEarned: Number(v.scoreEarned ?? 0),
          maxScore: Number(v.maxScore ?? 10),
          details: String((v as any).details || ''),
        };
      });
    } else if (finalSub.exerciseScores) {
      Object.entries(finalSub.exerciseScores).forEach(([k, v]) => {
        resMap[k] = {
          isCorrect: Boolean(v.isCorrect),
          scoreEarned: Number(v.score ?? 0),
          maxScore: Number(v.maxScore ?? 10),
          details: String(v.details || ''),
        };
      });
    }
    const pendingCnt = finalSub.manualPendingCount ?? 0;
    const totalEx = Math.max(1, worksheet?.exercises?.length || 1);
    const maxPer = 10 / totalEx;
    const autoMax = Math.round(Math.max(0, 10 - pendingCnt * maxPer) * 10) / 10;

    setScoreEarned(typeof finalSub.score === 'number' ? finalSub.score : 0);
    setMaxAutoScore(autoMax > 0 ? autoMax : 10);
    setManualPendingCount(pendingCnt);
    setStarsRating(finalSub.stars || 1);
    setDetailedResults(resMap);
  };

  // LIVEWORKSHEETS "FINISH!!" EVALUATION & SERVER-AUTHORITATIVE GRADING
  const handleFinishAndGrade = async () => {
    if (submittingRef.current || loading) return;
    if (!studentName.trim()) {
      setSubmitError('Em hãy nhập Họ và Tên của mình ở phần đầu phiếu trước khi nộp bài nhé! 😊');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (!worksheet) return;

    submittingRef.current = true;
    setLoading(true);
    setTimerRunning(false);
    setSubmitError(null);
    setSubmissionSaved(false);

    const rawAnswers = buildStructuredRawAnswers();
    // Local deterministic computation is used only as initial payload when worksheet lives purely in Cloud;
    // Express server ALWAYS recomputes objective grades authoritatively and ignores client score/stars/status.
    const gradingWorksheet = gradingSourceWsRef.current || worksheet;
    const localGraded = gradeWorksheetSubmission(gradingWorksheet, rawAnswers);

    // Reuse pendingSubmission ID/idempotencyKey if student clicks Submit again after a failure
    const submissionId = pendingSubmission?.id || generateUniqueId('sub');
    const idempotencyKey = pendingSubmission?.idempotencyKey || submissionId;

    const normalizedCls = normalizeClassName(className, worksheet.grade);
    const submission: StudentWorksheetSubmission = {
      id: submissionId,
      idempotencyKey,
      worksheetId: worksheet.id,
      worksheetShareCode: worksheet.shareCode,
      version: worksheet.analysisVersion || worksheet.publishedAt || undefined,
      lessonTitle: worksheet.lessonTitle,
      grade: worksheet.grade,
      studentKey: normalizeStudentKey(studentName.trim(), normalizedCls, worksheet.grade),
      studentName: studentName.trim(),
      className: normalizedCls,
      computerNumber: computerNumber.trim() || 'Máy 01',
      submittedAt: pendingSubmission?.submittedAt || new Date().toISOString(),
      answers: localGraded.answers,
      rawAnswers,
      exerciseScores: localGraded.exerciseScores,
      detailedResults: localGraded.detailedResults,
      questionSnapshots: buildWorksheetQuestionSnapshots(gradingWorksheet),
      bonusAnswer: bonusAnswer.trim(),
      score: localGraded.score,
      provisionalScore: localGraded.provisionalScore,
      autoGradedScore: localGraded.autoGradedScore,
      manualPendingCount: localGraded.manualPendingCount,
      officialScore: localGraded.officialScore,
      correctCount: localGraded.correctCount,
      incorrectCount: localGraded.incorrectCount,
      partialCount: localGraded.partialCount,
      unansweredCount: localGraded.unansweredCount,
      stars: localGraded.stars,
      status: localGraded.status,
      timeSpentSeconds: secondsElapsed,
      teacherComment: localGraded.teacherComment,
      sheetsSyncStatus: 'pending',
    };

    try {
      const { cloudSaved, serverSaved, closedError, errorDetail, finalSubmission } =
        await persistSubmissionToBackend(worksheet, submission);

      if (!cloudSaved && !serverSaved) {
        setPendingSubmission(submission);
        setTimerRunning(true);
        setSubmitError(
          closedError ||
            `${errorDetail ? `${errorDetail} ` : ''}Bài làm của em vẫn được giữ nguyên an toàn. Em vui lòng kiểm tra mạng và nhấn "Gửi lại bài nộp" bên dưới!`
        );
        return;
      }

      // Only after confirmed remote save: clear draft, save receipt copy, show success!
      try {
        localStorage.removeItem(`tin_hoc_draft_ws_${worksheet.id}`);
        const existing = JSON.parse(localStorage.getItem(`tin_hoc_submissions_${worksheet.id}`) || '[]');
        const deduped = [finalSubmission, ...existing.filter((s: any) => s?.id !== finalSubmission.id)];
        localStorage.setItem(`tin_hoc_submissions_${worksheet.id}`, JSON.stringify(deduped));
      } catch {}

      if (gradingSourceWsRef.current) {
        const keyMap = new Map(gradingSourceWsRef.current.exercises.map((e) => [e.id, e]));
        setWorksheet((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            exercises: prev.exercises.map((ex) => {
              const src = keyMap.get(ex.id);
              if (!src) return ex;
              return {
                ...ex,
                ...(ex.teacherAnswerKey === undefined && src.teacherAnswerKey !== undefined
                  ? { teacherAnswerKey: src.teacherAnswerKey }
                  : {}),
                ...(ex.correctOption === undefined && src.correctOption !== undefined
                  ? { correctOption: src.correctOption }
                  : {}),
                ...(ex.isTrueStatement === undefined && src.isTrueStatement !== undefined
                  ? { isTrueStatement: src.isTrueStatement }
                  : {}),
                ...(ex.fillAnswers === undefined && src.fillAnswers !== undefined
                  ? { fillAnswers: src.fillAnswers }
                  : {}),
              };
            }),
          };
        });
      }

      applyVerifiedResultToUI(finalSubmission);
      setPendingSubmission(null);
      setSubmissionReceipt(finalSubmission);
      setSubmissionSaved(true);
      setIsGraded(true);

      if ((finalSubmission.score || 0) >= 7.0) {
        playSoundEffect('fanfare', soundEnabled);
        setShowConfetti(true);
        setTimeout(() => setShowConfetti(false), 5000);
      } else {
        playSoundEffect('correct', soundEnabled);
      }

      if (onSubmissionSuccess) {
        onSubmissionSuccess(finalSubmission);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      setPendingSubmission(submission);
      setTimerRunning(true);
      setSubmitError(
        err?.message || 'Đã xảy ra lỗi khi gửi bài nộp. Toàn bộ bài làm của em vẫn được giữ nguyên, hãy nhấn "Gửi lại bài nộp"!'
      );
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  const handleRetrySubmission = async () => {
    if (submittingRef.current || loading || !worksheet || !pendingSubmission) return;
    submittingRef.current = true;
    setLoading(true);
    setSubmitError(null);
    try {
      const { cloudSaved, serverSaved, closedError, errorDetail, finalSubmission } =
        await persistSubmissionToBackend(worksheet, pendingSubmission);
      if (!cloudSaved && !serverSaved) {
        setSubmitError(
          closedError ||
            `${errorDetail ? `${errorDetail} ` : ''}Vẫn chưa thể gửi bài nộp. Toàn bộ câu trả lời của em vẫn được giữ nguyên — vui lòng thử lại sau vài giây!`
        );
        return;
      }

      try {
        localStorage.removeItem(`tin_hoc_draft_ws_${worksheet.id}`);
        const existing = JSON.parse(localStorage.getItem(`tin_hoc_submissions_${worksheet.id}`) || '[]');
        const deduped = [finalSubmission, ...existing.filter((s: any) => s?.id !== finalSubmission.id)];
        localStorage.setItem(`tin_hoc_submissions_${worksheet.id}`, JSON.stringify(deduped));
      } catch {}

      applyVerifiedResultToUI(finalSubmission);
      setSubmissionReceipt(finalSubmission);
      setSubmissionSaved(true);
      setPendingSubmission(null);
      setIsGraded(true);

      if ((finalSubmission.score || 0) >= 7.0) {
        playSoundEffect('fanfare', soundEnabled);
        setShowConfetti(true);
        setTimeout(() => setShowConfetti(false), 5000);
      } else {
        playSoundEffect('correct', soundEnabled);
      }

      if (onSubmissionSuccess) {
        onSubmissionSuccess(finalSubmission);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      setSubmitError(err?.message || 'Chưa thể gửi lại bài nộp. Vui lòng thử lại.');
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  // Reset worksheet to try again
  const handleTryAgain = () => {
    setIsGraded(false);
    setScoreEarned(0);
    setDetailedResults({});
    setMcAnswers({});
    setMatchingSelections({});
    setFibAnswers({});
    setPracticeChecks({});
    setTextAnswers({});
    setBonusAnswer('');
    setSecondsElapsed(0);
    setTimerRunning(true);
    setSubmissionReceipt(null);
    setSubmissionSaved(false);
    setSubmitError(null);
    setPendingSubmission(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const hasUnsavedWorksheetProgress =
    Object.keys(mcAnswers).length > 0 ||
    Object.values(matchingSelections).some((s) => Object.keys(s?.pairs || {}).length > 0) ||
    Object.values(fibAnswers).some((b) => Object.values(b || {}).some((v) => v.trim() !== '')) ||
    Object.values(practiceChecks).some((arr) => arr.length > 0) ||
    Object.values(textAnswers).some((t) => t.trim() !== '') ||
    bonusAnswer.trim() !== '';

  const isSubmittingInFlight = loading && submittingRef.current;
  const hasUnsavedSubmissionRetry = Boolean(pendingSubmission && !submissionSaved);
  const needsExitConfirmation =
    isSubmittingInFlight ||
    hasUnsavedSubmissionRetry ||
    (!isGraded && hasUnsavedWorksheetProgress);

  const returnToStudentWorksheetJoinScreen = () => {
    setShowExitConfirm(false);
    // Keep saved submissions and unsubmitted draft untouched in storage; reset only view state.
    setWorksheet(null);
    gradingSourceWsRef.current = null;
    setShareCodeInput('');
    setErrorMsg('');
    setIsGraded(false);
    setScoreEarned(0);
    setDetailedResults({});
    setMcAnswers({});
    setMatchingSelections({});
    setFibAnswers({});
    setPracticeChecks({});
    setTextAnswers({});
    setBonusAnswer('');
    setSecondsElapsed(0);
    setTimerRunning(true);
    setSubmissionReceipt(null);
    setSubmissionSaved(false);
    setSubmitError(null);
    setPendingSubmission(null);
    const url = new URL(window.location.href);
    ['wsId', 'code', 'pin', 'gameId', 'student'].forEach((k) => url.searchParams.delete(k));
    url.searchParams.set('mode', 'student');
    window.history.replaceState({}, '', url.pathname + url.search);
  };

  const handleRequestExit = () => {
    if (needsExitConfirmation) {
      setShowExitConfirm(true);
      return;
    }
    if (isTeacherPreview) {
      onBackToTeacher();
    } else {
      returnToStudentWorksheetJoinScreen();
    }
  };

  const handleConfirmExit = () => {
    setShowExitConfirm(false);
    if (isTeacherPreview) {
      onBackToTeacher();
    } else {
      returnToStudentWorksheetJoinScreen();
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

  // IF NO WORKSHEET IS LOADED: ENTER CODE SCREEN
  if (!worksheet) {
    return (
      <div className="min-h-screen bg-linear-to-b from-sky-50 via-indigo-50 to-emerald-50 flex flex-col justify-between p-4 sm:p-8 font-sans">
        <div className="max-w-md mx-auto w-full pt-10 text-center space-y-6">
          <div className="w-24 h-24 mx-auto rounded-full bg-white shadow-xl shadow-teal-200 border-2 border-teal-500 p-2 flex items-center justify-center animate-bounce">
            <img
              src="/assets/logo-lac-long-quan.png"
              alt="Logo Trường Tiểu học Lạc Long Quân"
              className="w-full h-full object-contain"
            />
          </div>

          <div>
            <span className="px-3 py-1 rounded-full bg-teal-100 text-teal-800 text-[11px] font-black uppercase tracking-wider">
              Hệ thống Live Worksheet Tiểu học
            </span>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight mt-2">
              LÀM PHIẾU HỌC TẬP TRỰC TUYẾN
            </h1>
            <p className="text-xs text-slate-600 mt-1 font-medium">
              Trường Tiểu học Lạc Long Quân • Giáo viên: Nguyễn Ân Nhân
            </p>
          </div>

          <div className="p-6 rounded-3xl bg-white border border-slate-200 shadow-xl space-y-4 text-left">
            <label className="block text-xs font-bold text-slate-700">
              Nhập mã phiếu học tập do Thầy/Cô cung cấp:
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="VD: TH-305"
                value={shareCodeInput}
                onChange={(e) => setShareCodeInput(e.target.value.toUpperCase())}
                className="flex-1 px-4 py-3 rounded-2xl bg-slate-50 border-2 border-indigo-200 text-base font-black text-center tracking-widest text-indigo-900 uppercase focus:outline-hidden focus:border-indigo-600"
              />
              <button
                onClick={() => loadWorksheet(shareCodeInput)}
                disabled={loading || !shareCodeInput.trim()}
                className="px-6 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-sm shadow-md transition-all cursor-pointer disabled:opacity-50"
              >
                {loading ? 'Đang tìm...' : 'VÀO BÀI'}
              </button>
            </div>

            {errorMsg && (
              <p className="text-xs text-rose-600 font-bold bg-rose-50 p-2.5 rounded-xl border border-rose-200">
                {errorMsg}
              </p>
            )}

            <div className="pt-2 text-center text-xs text-slate-500 leading-relaxed">
              <p>💡 Thầy/Cô gửi link trực tiếp có thể mở ngay mà không cần nhập mã.</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            {onSwitchToGames && (
              <button
                type="button"
                onClick={onSwitchToGames}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold shadow-2xs transition-colors cursor-pointer"
              >
                <Gamepad2 className="w-3.5 h-3.5" />
                <span>Chuyển sang Trò chơi</span>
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
                  <span>Về Phiếu học tập</span>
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

  const progressPercent = worksheet ? calculateWorksheetProgress(worksheet, buildStructuredRawAnswers()) : 0;
  const pairColors = [
    { bg: 'bg-sky-50', border: 'border-sky-400', text: 'text-sky-700', badge: 'bg-sky-500' },
    { bg: 'bg-violet-50', border: 'border-violet-400', text: 'text-violet-700', badge: 'bg-violet-500' },
    { bg: 'bg-emerald-50', border: 'border-emerald-400', text: 'text-emerald-700', badge: 'bg-emerald-500' },
    { bg: 'bg-amber-50', border: 'border-amber-400', text: 'text-amber-700', badge: 'bg-amber-500' },
    { bg: 'bg-rose-50', border: 'border-rose-400', text: 'text-rose-700', badge: 'bg-rose-500' },
  ];

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 font-sans pb-24 selection:bg-teal-100 relative">
      {/* Confetti Animation Elements */}
      {showConfetti && (
        <div className="fixed inset-0 pointer-events-none z-50 overflow-hidden flex items-start justify-center">
          {Array.from({ length: 40 }).map((_, i) => (
            <div
              key={i}
              className="w-3 h-3 rounded-full animate-bounce"
              style={{
                backgroundColor: ['#10B981', '#3B82F6', '#F59E0B', '#EC4899', '#8B5CF6'][i % 5],
                transform: `translateX(${(i - 20) * 20}px) translateY(${Math.sin(i) * 150}px)`,
                animationDuration: `${1 + (i % 3) * 0.5}s`,
                animationDelay: `${(i % 10) * 0.1}s`,
              }}
            />
          ))}
        </div>
      )}

      {/* TOP FLOATING LIVEWORKSHEETS TOOLBAR */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/90 shadow-xs px-3 sm:px-6 py-2.5">
        <div className="max-w-4xl mx-auto flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3">
          {/* Exit / Home + Logo & School Title */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={handleRequestExit}
              data-testid="worksheet-portal-exit-btn"
              title={
                isGraded && submissionSaved
                  ? isTeacherPreview
                    ? 'Quay về Phiếu học tập'
                    : 'Về trang tham gia học tập'
                  : 'Thoát phiếu học tập'
              }
              className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-extrabold border transition-colors shrink-0 cursor-pointer ${
                isGraded && submissionSaved
                  ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
                  : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
              }`}
            >
              {isGraded && submissionSaved ? (
                <>
                  <Home className="w-3.5 h-3.5 shrink-0" />
                  <span className="whitespace-nowrap">
                    {isTeacherPreview ? 'Về Phiếu HT' : 'Về trang chủ'}
                  </span>
                </>
              ) : (
                <>
                  <LogOut className="w-3.5 h-3.5 shrink-0" />
                  <span className="whitespace-nowrap">Thoát phiếu</span>
                </>
              )}
            </button>

            <img
              src="/assets/logo-lac-long-quan.png"
              alt="Logo TH Lạc Long Quân"
              className="hidden sm:block w-9 h-9 object-contain rounded-full border border-teal-300 bg-white p-0.5 shadow-2xs shrink-0"
            />
            <div className="min-w-0">
              <p className="font-black text-xs text-slate-900 uppercase tracking-tight flex items-center gap-1.5">
                <span className="truncate">{worksheet.schoolName || 'TRƯỜNG TH LẠC LONG QUÂN'}</span>
                <span className="hidden md:inline-block px-1.5 py-0.2 rounded-md bg-teal-100 text-teal-800 text-[10px] font-black shrink-0">
                  {isTeacherPreview ? 'XEM THỬ' : 'LIVE WORKSHEET'}
                </span>
              </p>
              <p className="text-[11px] text-teal-700 font-bold truncate max-w-[160px] sm:max-w-[240px] md:max-w-none">
                {worksheet.lessonTitle} • {worksheet.grade}
              </p>
            </div>
          </div>

          {/* Right Status Actions: Timer, Sound, Finish Button */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 ml-auto">
            {/* Live Timer */}
            <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 text-xs font-mono font-bold">
              <Clock className="w-3.5 h-3.5 text-teal-600" />
              <span>{formatTime(secondsElapsed)}</span>
            </div>

            {/* Sound Toggle */}
            <button
              onClick={() => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                if (next) playSoundEffect('click', true);
              }}
              title={soundEnabled ? 'Tắt âm thanh hiệu ứng' : 'Bật âm thanh hiệu ứng'}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 transition-all cursor-pointer"
            >
              {soundEnabled ? (
                <Volume2 className="w-4 h-4 text-teal-600" />
              ) : (
                <VolumeX className="w-4 h-4 text-slate-400" />
              )}
            </button>

            {isTeacherPreview && isGraded && (
              <button
                type="button"
                onClick={handleRequestTeacherHome}
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold transition-colors cursor-pointer shrink-0"
              >
                <Home className="w-3.5 h-3.5" />
                <span>Trang chủ</span>
              </button>
            )}

            {/* Quick Finish Button on top bar */}
            {!isGraded ? (
              <button
                onClick={handleFinishAndGrade}
                disabled={loading}
                className="px-3 sm:px-4 py-1.5 rounded-xl bg-linear-to-r from-teal-600 to-emerald-600 hover:from-teal-700 hover:to-emerald-700 text-white font-black text-xs shadow-xs transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
              >
                <Zap className="w-3.5 h-3.5 text-amber-300" />
                <span>NỘP BÀI</span>
              </button>
            ) : (
              <button
                onClick={handleTryAgain}
                className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-black text-xs transition-all cursor-pointer flex items-center gap-1 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Làm lại</span>
              </button>
            )}
          </div>
        </div>

        {/* Real-time Progress Bar */}
        <div className="max-w-4xl mx-auto mt-2">
          <div className="w-full bg-slate-200 rounded-full h-1.5 overflow-hidden">
            <div
              className="h-full bg-linear-to-r from-teal-500 to-emerald-500 transition-all duration-300"
              style={{ width: `${isGraded ? 100 : progressPercent}%` }}
            />
          </div>
        </div>
      </header>

      {/* MAIN WORKSHEET CONTAINER (Paper-styled Canvas) */}
      <main className="max-w-4xl mx-auto px-3 sm:px-6 pt-5 space-y-6">
        {/* PRINT & REVIEW HEADER BANNER IF GRADED */}
        {isGraded && submissionSaved && (
          <div className="p-4 sm:p-5 rounded-3xl bg-linear-to-r from-emerald-600 via-teal-600 to-indigo-600 text-white shadow-lg flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center shrink-0">
                <Award className="w-7 h-7 text-amber-300" />
              </div>
              <div>
                <span className="text-[11px] font-black uppercase text-amber-200 tracking-wider">
                  NỘP BÀI THÀNH CÔNG • Mã biên nhận: {submissionReceipt?.id}
                </span>
                <h2 className="text-lg sm:text-xl font-black">
                  Em {studentName} đạt: {scoreEarned}/10 điểm
                </h2>
                <p className="text-xs text-white/90">
                  {scoreEarned >= 8.5
                    ? '⭐⭐⭐ Hoàn thành xuất sắc nhiệm vụ học tập'
                    : scoreEarned >= 7.0
                    ? '⭐⭐ Hoàn thành tốt bài thực hành môn Tin học'
                    : '⭐ Đã hoàn thành bài làm - Em xem đáp án sửa bài nhé'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <button
                onClick={() => window.print()}
                className="flex-1 sm:flex-initial px-4 py-2 rounded-2xl bg-white/10 hover:bg-white/20 text-white font-black text-xs backdrop-blur-md transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>In kết quả</span>
              </button>
              <button
                onClick={handleTryAgain}
                className="flex-1 sm:flex-initial px-4 py-2 rounded-2xl bg-white text-teal-800 hover:bg-teal-50 font-black text-xs shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Làm lại bài</span>
              </button>
            </div>
          </div>
        )}

        {/* TOP ERROR BANNER IF SUBMISSION FAILED OR NAME MISSING */}
        {submitError && (
          <div className="p-4 rounded-3xl bg-rose-50 border-2 border-rose-300 text-rose-900 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs sm:text-sm font-bold">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <span>{submitError}</span>
            </div>
            {pendingSubmission && (
              <button
                type="button"
                onClick={handleRetrySubmission}
                disabled={loading}
                className="px-4 py-2 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs shadow-sm cursor-pointer flex items-center gap-1.5 shrink-0 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Gửi lại bài nộp</span>
              </button>
            )}
          </div>
        )}

        {/* PAPER WORKSHEET CARD */}
        <div className="bg-white rounded-3xl border border-slate-200/90 shadow-xl shadow-slate-200/50 p-5 sm:p-8 md:p-10 space-y-8 relative overflow-hidden">
          {/* LIVEWORKSHEETS ICONIC RUBBER STAMP IF GRADED */}
          {isGraded && (
            <div className="absolute top-4 right-4 sm:top-6 sm:right-8 z-20 pointer-events-none select-none transform rotate-12 transition-all duration-500 scale-100 animate-in fade-in zoom-in-75">
              {manualPendingCount > 0 ? (
                <div className="border-4 border-amber-600 bg-amber-50/95 text-amber-900 rounded-3xl px-4 py-2.5 text-center shadow-lg backdrop-blur-xs">
                  <div className="text-[10px] font-black uppercase tracking-widest border-b border-current pb-1">
                    ĐIỂM TRẮC NGHIỆM TỰ ĐỘNG
                  </div>
                  <div className="text-3xl sm:text-4xl font-black font-mono my-1 tracking-tight">
                    {scoreEarned} / {maxAutoScore}
                  </div>
                  <div className="text-[10px] font-black uppercase tracking-wider text-amber-800">
                    CHỜ THẦY CHẤM THỰC HÀNH ({manualPendingCount} BÀI)
                  </div>
                  <div className="text-[9px] font-bold mt-0.5 opacity-80">
                    TH LẠC LONG QUÂN • THẦY NHÂN
                  </div>
                </div>
              ) : (
                <div
                  className={`border-4 rounded-3xl px-4 py-2.5 text-center shadow-lg backdrop-blur-xs ${
                    scoreEarned >= 8.0
                      ? 'border-emerald-600 bg-emerald-50/90 text-emerald-800'
                      : scoreEarned >= 6.5
                      ? 'border-teal-600 bg-teal-50/90 text-teal-800'
                      : 'border-amber-600 bg-amber-50/90 text-amber-800'
                  }`}
                >
                  <div className="text-[10px] font-black uppercase tracking-widest border-b border-current pb-1">
                    ĐIỂM SỐ • SCORE
                  </div>
                  <div className="text-3xl sm:text-4xl font-black font-mono my-1 tracking-tight">
                    {scoreEarned} / 10
                  </div>
                  <div className="text-[11px] font-black uppercase tracking-wider">
                    {'⭐'.repeat(starsRating)}{' '}
                    {scoreEarned >= 8.5 ? 'XUẤT SẮC' : scoreEarned >= 7.0 ? 'HOÀN THÀNH TỐT' : 'HOÀN THÀNH'}
                  </div>
                  <div className="text-[9px] font-bold mt-0.5 opacity-80">
                    TH LẠC LONG QUÂN
                  </div>
                </div>
              )}
            </div>
          )}

          {/* OFFICIAL SCHOOL HEADER IN PAPER STYLE */}
          <div className="border-b-2 border-slate-200 pb-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-3">
                <img
                  src="/assets/logo-lac-long-quan.png"
                  alt="Logo Trường Tiểu học Lạc Long Quân"
                  className="w-14 h-14 object-contain rounded-full border border-slate-300 bg-white p-0.5 shrink-0 shadow-xs"
                />
                <div>
                  <p className="font-bold text-slate-500 uppercase tracking-wider">
                    PHÒNG GD&ĐT QUẬN / HUYỆN
                  </p>
                  <p className="font-black text-slate-900 text-sm tracking-tight uppercase">
                    {worksheet.schoolName || 'TRƯỜNG TIỂU HỌC LẠC LONG QUÂN'}
                  </p>
                  <p className="text-teal-700 font-bold mt-0.5">
                    Giáo viên: Nguyễn Ân Nhân
                  </p>
                </div>
              </div>

              <div className="sm:text-right">
                <span className="inline-block px-3 py-1 rounded-full bg-slate-100 text-slate-800 font-mono font-bold text-xs">
                  Mã phiếu: {worksheet.shareCode || 'TH-LIVE'}
                </span>
                <p className="text-slate-500 text-xs mt-1 font-medium">
                  Năm học {getSchoolYear(worksheet.createdAt)} • GDPT 2018
                </p>
              </div>
            </div>

            {/* Worksheet Title Header */}
            <div className="text-center pt-2">
              <span className="text-[11px] font-black uppercase tracking-widest text-teal-700 bg-teal-50 px-3 py-1 rounded-full border border-teal-200">
                PHIẾU HỌC TẬP TIN HỌC TRỰC TUYẾN • {worksheet.grade}
              </span>
              <h1 className="text-xl sm:text-2xl md:text-3xl font-black text-slate-900 uppercase mt-2 tracking-tight">
                {worksheet.lessonTitle}
              </h1>
              <p className="text-xs text-slate-600 font-medium italic mt-1">
                Dạng bài: {worksheet.studentType} • Học sinh làm bài trực tiếp trên máy vi tính
              </p>
            </div>

            {/* Student Info Fields (Underline paper inputs) */}
            <div className="pt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Họ và tên học sinh <span className="text-rose-500">*</span>:
                </label>
                <div className="relative">
                  <input
                    type="text"
                    disabled={isGraded}
                    required
                    placeholder="VD: Lê Bảo Nam"
                    value={studentName}
                    onChange={(e) => setStudentName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm font-bold text-slate-900 focus:outline-hidden focus:border-teal-600 focus:ring-2 focus:ring-teal-100 disabled:bg-slate-100"
                  />
                  <User className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-3 pointer-events-none" />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Lớp học của em:
                </label>
                <div className="space-y-1.5">
                  <input
                    type="text"
                    disabled={isGraded}
                    placeholder="VD: 3/1, 3/2, 4/1..."
                    value={className}
                    onChange={(e) => setClassName(e.target.value)}
                    onBlur={() => setClassName(normalizeClassName(className, worksheet?.grade))}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm font-bold text-slate-900 focus:outline-hidden focus:border-teal-600 focus:ring-2 focus:ring-teal-100 disabled:bg-slate-100"
                  />
                  {!isGraded && (
                    <div className="flex items-center gap-1 flex-wrap">
                      <span className="text-[10px] text-slate-400 font-medium">Chọn nhanh:</span>
                      {getStandardClassesForGrade(worksheet?.grade).map((cls) => (
                        <button
                          key={cls}
                          type="button"
                          onClick={() => setClassName(cls)}
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-black cursor-pointer border transition-all ${
                            normalizeClassName(className, worksheet?.grade) === cls
                              ? 'bg-teal-600 text-white border-teal-600 shadow-2xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {cls}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Máy tính số (phòng thực hành):
                </label>
                <div className="relative">
                  <input
                    type="text"
                    disabled={isGraded}
                    placeholder="VD: Máy 04"
                    value={computerNumber}
                    onChange={(e) => setComputerNumber(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm font-bold text-slate-900 focus:outline-hidden focus:border-teal-600 focus:ring-2 focus:ring-teal-100 disabled:bg-slate-100"
                  />
                  <Laptop className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-3 pointer-events-none" />
                </div>
              </div>
            </div>
          </div>

          {/* EXERCISES LIST - LIVEWORKSHEETS STYLE */}
          <div className="space-y-8">
            {worksheet.exercises.map((ex, exIdx) => {
              const res = detailedResults[ex.id];

              return (
                <div
                  key={ex.id || exIdx}
                  className={`p-5 sm:p-7 rounded-3xl border-2 transition-all space-y-4 ${
                    isGraded
                      ? res?.isCorrect
                        ? 'border-emerald-300 bg-emerald-50/20'
                        : 'border-rose-300 bg-rose-50/20'
                      : 'border-slate-200 bg-white hover:border-teal-300'
                  }`}
                >
                  {/* Exercise Title & Score Tag */}
                  <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                    <div className="flex items-start gap-2.5">
                      <span className="w-7 h-7 rounded-xl bg-teal-600 text-white font-black text-xs flex items-center justify-center shrink-0 shadow-xs">
                        {exIdx + 1}
                      </span>
                      <div>
                        <h3 className="font-black text-slate-900 text-sm sm:text-base">
                          {ex.title.startsWith('Câu') ? ex.title : `Câu ${exIdx + 1}: ${ex.title}`}
                        </h3>
                        {ex.instruction && (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-teal-50 border border-teal-200/70 text-[11px] font-semibold text-teal-800 mt-1">
                            <span>📌 Hướng dẫn:</span>
                            <span>{ex.instruction}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {isGraded && res && (
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-black shrink-0 ${
                          res.isCorrect
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {res.scoreEarned} / {res.maxScore} đ
                      </span>
                    )}
                  </div>

                  {/* 1. TYPE: MULTIPLE CHOICE (TRẮC NGHIỆM LIVEWORKSHEET) */}
                  {ex.type === 'multiple_choice' && (
                    <div className="space-y-3">
                      {/* Authentic Knowledge Question */}
                      <div className="p-4 rounded-2xl bg-teal-50/70 border border-teal-200 text-sm sm:text-base font-bold text-slate-900 leading-relaxed shadow-2xs flex items-start gap-2.5">
                        <span className="text-teal-700 font-black shrink-0 text-base">❓ Câu hỏi:</span>
                        <div className="text-slate-900 font-bold leading-normal">
                          {getEffectiveQuestionText(ex, worksheet.lessonTitle)}
                        </div>
                      </div>

                      {/* Options Grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                        {getParsedMultipleChoice(ex).map((optText, optIdx) => {
                          const letter = String.fromCharCode(65 + optIdx); // 'A', 'B', 'C', 'D'
                          const isSelected = mcAnswers[ex.id] === letter;

                          // Grading feedback colors
                          let buttonStyle = 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100 hover:border-teal-300';
                          if (isSelected) {
                            buttonStyle = 'bg-teal-600 text-white border-teal-600 shadow-md shadow-teal-200';
                          }

                          if (isGraded) {
                            let correctChoice = ex.correctOption || 'A';
                            if (!ex.correctOption && ex.teacherAnswerKey) {
                              const match = ex.teacherAnswerKey.match(/Đáp án\s+([A-D])/i);
                              if (match) correctChoice = match[1].toUpperCase();
                            }

                            if (isSelected && isSelected && letter === correctChoice) {
                              buttonStyle = 'bg-emerald-500 text-white border-emerald-600 shadow-md ring-2 ring-emerald-300';
                            } else if (isSelected && letter !== correctChoice) {
                              buttonStyle = 'bg-rose-500 text-white border-rose-600 shadow-md ring-2 ring-rose-300';
                            } else if (letter === correctChoice) {
                              buttonStyle = 'bg-emerald-50 text-emerald-900 border-emerald-500 border-2 font-black';
                            } else {
                              buttonStyle = 'opacity-40 bg-slate-100 border-slate-200';
                            }
                          }

                          return (
                            <button
                              key={letter}
                              type="button"
                              disabled={isGraded}
                              onClick={() => handleMultipleChoiceSelect(ex.id, letter)}
                              className={`p-3.5 rounded-2xl border text-left text-xs sm:text-sm font-medium transition-all cursor-pointer flex items-center justify-between gap-3 ${buttonStyle}`}
                            >
                              <div className="flex items-center gap-2.5">
                                <span
                                  className={`w-6 h-6 rounded-lg font-black text-xs flex items-center justify-center shrink-0 ${
                                    isSelected
                                      ? 'bg-white/20 text-white'
                                      : 'bg-slate-200 text-slate-800'
                                  }`}
                                >
                                  {letter}
                                </span>
                                <span>{asCleanString(optText).replace(/^[A-D][.:)]\s*/i, '')}</span>
                              </div>

                              {isSelected && !isGraded && (
                                <Check className="w-4 h-4 shrink-0" />
                              )}

                              {isGraded && letter === (ex.correctOption || 'A') && (
                                <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-emerald-600 text-white shrink-0">
                                  Đúng ✓
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {/* Post-submit explanation */}
                      {isGraded && ex.teacherAnswerKey && (
                        <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
                          💡 <strong>Giải thích của Thầy/Cô:</strong> {ex.teacherAnswerKey}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 2. TYPE: MATCHING / NỐI CỘT TƯƠNG TÁC LIVEWORKSHEET */}
                  {ex.type === 'matching' && (() => {
                    const { left, right } = getParsedMatchingPairs(ex);
                    const sel = matchingSelections[ex.id] || { activeLeft: null, pairs: {} };

                    return (
                      <div className="space-y-4">
                        <div className="flex items-center justify-between">
                          <p className="text-xs text-teal-800 font-bold flex items-center gap-1.5">
                            <Zap className="w-3.5 h-3.5 text-teal-600" />
                            <span>
                              {isGraded
                                ? 'Kết quả các cặp nối cột của em:'
                                : 'Cách nối: Nhấp chọn một ô ở Cột A (bên trái), sau đó nhấp chọn ô tương ứng ở Cột B (bên phải).'}
                            </span>
                          </p>

                          {!isGraded && Object.keys(sel.pairs).length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleClearMatching(ex.id)}
                              className="text-[11px] text-slate-500 hover:text-rose-600 font-bold underline cursor-pointer"
                            >
                              Xóa tất cả nối
                            </button>
                          )}
                        </div>

                        {/* Interactive Matching Columns */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {/* Column A */}
                          <div className="space-y-2.5">
                            <span className="block text-[11px] font-black uppercase tracking-wider text-slate-500">
                              Cột A (Khái niệm / Tình huống)
                            </span>
                            {left.map((item, idx) => {
                              const isLinked = sel.pairs[idx] !== undefined;
                              const matchedRightIdx = sel.pairs[idx];
                              const isActive = sel.activeLeft === idx;
                              const color = pairColors[idx % pairColors.length];

                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  disabled={isGraded}
                                  onClick={() => handleLeftItemClick(ex.id, idx)}
                                  className={`w-full p-3 rounded-2xl border-2 text-left text-xs font-semibold transition-all cursor-pointer flex items-center justify-between gap-2 ${
                                    isActive
                                      ? 'border-indigo-600 bg-indigo-50 shadow-md ring-2 ring-indigo-200'
                                      : isLinked
                                      ? `${color.border} ${color.bg} ${color.text} shadow-xs`
                                      : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800'
                                  }`}
                                >
                                  <span className="flex-1">{item}</span>
                                  {isLinked && (
                                    <span
                                      className={`px-2 py-0.5 rounded-lg text-white font-mono text-[10px] font-black ${color.badge}`}
                                    >
                                      🔗 {String.fromCharCode(97 + matchedRightIdx)}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>

                          {/* Column B */}
                          <div className="space-y-2.5">
                            <span className="block text-[11px] font-black uppercase tracking-wider text-slate-500">
                              Cột B (Chức năng / Hành động)
                            </span>
                            {right.map((item, idx) => {
                              // Find if any left is matched with this right
                              const matchedLeftEntry = Object.entries(sel.pairs).find(
                                ([_, rIdx]) => rIdx === idx
                              );
                              const matchedLeftIdx = matchedLeftEntry
                                ? Number(matchedLeftEntry[0])
                                : null;
                              const isLinked = matchedLeftIdx !== null;
                              const color =
                                matchedLeftIdx !== null
                                  ? pairColors[matchedLeftIdx % pairColors.length]
                                  : pairColors[0];

                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  disabled={isGraded}
                                  onClick={() => handleRightItemClick(ex.id, idx)}
                                  className={`w-full p-3 rounded-2xl border-2 text-left text-xs font-semibold transition-all cursor-pointer flex items-center justify-between gap-2 ${
                                    isLinked
                                      ? `${color.border} ${color.bg} ${color.text} shadow-xs`
                                      : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800'
                                  }`}
                                >
                                  <span className="flex-1">{item}</span>
                                  {isLinked && (
                                    <span
                                      className={`px-2 py-0.5 rounded-lg text-white font-mono text-[10px] font-black ${color.badge}`}
                                    >
                                      🔗 Số {matchedLeftIdx! + 1}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Summary of matches */}
                        <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-mono text-slate-700 flex flex-wrap gap-2 items-center">
                          <span className="font-bold text-slate-900 font-sans">
                            Các cặp đã ghép:
                          </span>
                          {Object.keys(sel.pairs).length === 0 ? (
                            <span className="text-slate-400 italic font-sans">
                              (Chưa ghép cặp nào)
                            </span>
                          ) : (
                            Object.entries(sel.pairs).map(([l, r]) => (
                              <span
                                key={l}
                                className="px-2.5 py-1 rounded-xl bg-white border border-slate-300 font-bold text-teal-800"
                              >
                                {Number(l) + 1} ➔ {String.fromCharCode(97 + r)}
                              </span>
                            ))
                          )}
                        </div>

                        {/* Grading review key */}
                        {isGraded && ex.teacherAnswerKey && (
                          <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
                            💡 <strong>Đáp án chuẩn của Thầy/Cô:</strong> {ex.teacherAnswerKey}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* 3. TYPE: FILL IN THE BLANK (ĐIỀN TỪ KHUYẾT LIVEWORKSHEET) */}
                  {ex.type === 'fill_in_blank' && (() => {
                    const { lines, wordBank } = getParsedFillInBlank(ex);
                    const blanks = fibAnswers[ex.id] || {};

                    return (
                      <div className="space-y-4">
                        {/* Word Bank / Ngân hàng từ gợi ý */}
                        <div className="p-4 rounded-2xl bg-indigo-50/80 border border-indigo-200 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-black uppercase tracking-wider text-indigo-900 flex items-center gap-1.5">
                              <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                              <span>Ngân hàng từ khóa (Nhấp vào từ để điền nhanh):</span>
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-2 pt-1">
                            {wordBank.map((word, wIdx) => (
                              <button
                                key={wIdx}
                                type="button"
                                disabled={isGraded}
                                onClick={() => handleWordBankWordClick(ex.id, word)}
                                className="px-3 py-1.5 rounded-xl bg-white border border-indigo-200 hover:border-indigo-500 hover:bg-indigo-600 hover:text-white text-xs font-bold text-indigo-900 shadow-2xs transition-all cursor-pointer"
                              >
                                {word}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Sentences with real inline input blanks */}
                        <div className="space-y-3 pt-1">
                          {lines.map((line, lineIdx) => {
                            // Check if line contains blanks: dots '...' or '___'
                            const safeLine = asCleanString(line);
                            const parts = safeLine.split(/\.{3,}|_{3,}/);

                            if (parts.length <= 1) {
                              return (
                                <p
                                  key={lineIdx}
                                  className="text-xs sm:text-sm font-medium text-slate-800 leading-loose"
                                >
                                  {line}
                                </p>
                              );
                            }

                            return (
                              <div
                                key={lineIdx}
                                className="text-xs sm:text-sm font-medium text-slate-800 leading-loose flex flex-wrap items-center gap-1.5 p-3 rounded-2xl bg-slate-50 border border-slate-200/80"
                              >
                                {parts.map((segment, segIdx) => (
                                  <React.Fragment key={segIdx}>
                                    <span>{segment}</span>
                                    {segIdx < parts.length - 1 && (
                                      <input
                                        type="text"
                                        disabled={isGraded}
                                        value={blanks[lineIdx * 10 + segIdx] || ''}
                                        onFocus={() =>
                                          setActiveBlankTarget({ exId: ex.id, index: lineIdx * 10 + segIdx })
                                        }
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setFibAnswers((prev) => ({
                                            ...prev,
                                            [ex.id]: {
                                              ...(prev[ex.id] || {}),
                                              [lineIdx * 10 + segIdx]: val,
                                            },
                                          }));
                                        }}
                                        placeholder="...điền từ..."
                                        className={`px-3 py-1 rounded-xl font-bold text-center text-xs sm:text-sm border-2 transition-all min-w-[120px] focus:outline-hidden ${
                                          isGraded
                                            ? blanks[lineIdx * 10 + segIdx]?.trim()
                                              ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                                              : 'border-rose-400 bg-rose-50 text-rose-800'
                                            : activeBlankTarget?.exId === ex.id &&
                                              activeBlankTarget?.index === lineIdx * 10 + segIdx
                                            ? 'border-indigo-600 bg-white ring-2 ring-indigo-200'
                                            : 'border-slate-300 bg-white hover:border-slate-400'
                                        }`}
                                      />
                                    )}
                                  </React.Fragment>
                                ))}
                              </div>
                            );
                          })}
                        </div>

                        {/* Grading review key */}
                        {isGraded && ex.teacherAnswerKey && (
                          <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
                            💡 <strong>Từ khóa chuẩn của Thầy/Cô:</strong> {ex.teacherAnswerKey}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* 4. TYPE: PRACTICE TASK (THỰC HÀNH MÁY TÍNH LIVEWORKSHEET) */}
                  {ex.type === 'practice_task' && (() => {
                    const steps = getParsedPracticeSteps(ex);
                    const checkedList = practiceChecks[ex.id] || [];

                    return (
                      <div className="space-y-4">
                        <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 space-y-3">
                          <span className="text-xs font-black uppercase tracking-wider text-emerald-900 flex items-center gap-1.5">
                            <CheckSquare className="w-4 h-4 text-emerald-600" />
                            <span>Các bước thực hành trên máy vi tính (Đánh dấu khi hoàn thành):</span>
                          </span>

                          <div className="space-y-2">
                            {steps.map((st, sIdx) => {
                              const isChecked = checkedList.includes(sIdx);

                              return (
                                <button
                                  key={sIdx}
                                  type="button"
                                  disabled={isGraded}
                                  onClick={() => handlePracticeStepToggle(ex.id, sIdx)}
                                  className={`w-full p-3 rounded-xl border text-left text-xs font-medium transition-all cursor-pointer flex items-center gap-3 ${
                                    isChecked
                                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                                      : 'bg-white hover:bg-slate-50 text-slate-800 border-emerald-200'
                                  }`}
                                >
                                  {isChecked ? (
                                    <CheckSquare className="w-4 h-4 shrink-0 text-white" />
                                  ) : (
                                    <Square className="w-4 h-4 shrink-0 text-slate-400" />
                                  )}
                                  <span className="flex-1">{st}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Notes from practice */}
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">
                            Ghi lại kết quả thực hành hoặc thông báo xuất hiện trên màn hình:
                          </label>
                          <textarea
                            rows={3}
                            disabled={isGraded}
                            value={textAnswers[ex.id] || ''}
                            onChange={(e) =>
                              setTextAnswers((prev) => ({ ...prev, [ex.id]: e.target.value }))
                            }
                            placeholder="Em ghi kết quả thực hành vào đây..."
                            className="w-full p-3 rounded-2xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-medium text-slate-800 focus:outline-hidden focus:border-teal-600 focus:bg-white disabled:bg-slate-100"
                          />
                        </div>

                        {isGraded && ex.teacherAnswerKey && (
                          <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
                            💡 <strong>Tiêu chí đánh giá thực hành:</strong> {ex.teacherAnswerKey}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* 5. TYPE: REFLECTION / SITUATION (TỰ ĐÁNH GIÁ & VẬN DỤNG) */}
                  {ex.type === 'reflection' && (
                    <div className="space-y-3">
                      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs sm:text-sm font-semibold text-slate-800 whitespace-pre-line leading-relaxed">
                        {ex.content}
                      </div>

                      <textarea
                        rows={3}
                        disabled={isGraded}
                        value={textAnswers[ex.id] || ''}
                        onChange={(e) =>
                          setTextAnswers((prev) => ({ ...prev, [ex.id]: e.target.value }))
                        }
                        placeholder="Em viết suy nghĩ hoặc câu trả lời của mình vào đây..."
                        className="w-full p-3 rounded-2xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-medium text-slate-800 focus:outline-hidden focus:border-teal-600 focus:bg-white disabled:bg-slate-100"
                      />

                      {isGraded && ex.teacherAnswerKey && (
                        <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
                          💡 <strong>Gợi ý của Thầy/Cô:</strong> {ex.teacherAnswerKey}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 6. TYPE: TRUE / FALSE (ĐÚNG / SAI) */}
                  {ex.type === 'true_false' && (
                    <div className="space-y-3">
                      <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 text-sm sm:text-base font-bold text-slate-900 leading-relaxed shadow-2xs flex items-start gap-2.5">
                        <span className="text-amber-700 font-black shrink-0 text-base">❓ Nhận định:</span>
                        <div className="text-slate-900 font-bold leading-normal">
                          {getEffectiveQuestionText(ex, worksheet.lessonTitle)}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 pt-1">
                        {['Đúng', 'Sai'].map((choice) => {
                          const isSelected = mcAnswers[ex.id] === choice;
                          const isCorrect = (ex.isTrueStatement !== false ? 'Đúng' : 'Sai') === choice;

                          let btnStyle = 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100';
                          if (isSelected) {
                            btnStyle = 'bg-teal-600 text-white border-teal-600 shadow-md';
                          }
                          if (isGraded) {
                            if (isSelected && isCorrect) {
                              btnStyle = 'bg-emerald-500 text-white border-emerald-600 shadow-md ring-2 ring-emerald-300';
                            } else if (isSelected && !isCorrect) {
                              btnStyle = 'bg-rose-500 text-white border-rose-600 shadow-md ring-2 ring-rose-300';
                            } else if (isCorrect) {
                              btnStyle = 'bg-emerald-50 text-emerald-900 border-emerald-500 border-2 font-black';
                            } else {
                              btnStyle = 'opacity-40 bg-slate-100 border-slate-200';
                            }
                          }

                          return (
                            <button
                              key={choice}
                              type="button"
                              disabled={isGraded}
                              onClick={() => handleMultipleChoiceSelect(ex.id, choice)}
                              className={`p-3.5 rounded-2xl border text-center text-xs sm:text-sm font-black transition-all cursor-pointer flex items-center justify-center gap-2 ${btnStyle}`}
                            >
                              <span>{choice === 'Đúng' ? '👍' : '👎'}</span>
                              <span>{choice.toUpperCase()}</span>
                            </button>
                          );
                        })}
                      </div>

                      {isGraded && ex.teacherAnswerKey && (
                        <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
                          💡 <strong>Đáp án chuẩn của Thầy/Cô:</strong> {ex.teacherAnswerKey}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 7. TYPE: SHORT ANSWER (TỰ LUẬN NGẮN) */}
                  {ex.type === 'short_answer' && (
                    <div className="space-y-3">
                      <div className="p-4 rounded-2xl bg-teal-50/70 border border-teal-200 text-sm sm:text-base font-bold text-slate-900 leading-relaxed shadow-2xs flex items-start gap-2.5">
                        <span className="text-teal-700 font-black shrink-0 text-base">❓ Câu hỏi tự luận:</span>
                        <div className="text-slate-900 font-bold leading-normal">
                          {getEffectiveQuestionText(ex, worksheet.lessonTitle)}
                        </div>
                      </div>

                      <textarea
                        rows={3}
                        disabled={isGraded}
                        value={textAnswers[ex.id] || ''}
                        onChange={(e) =>
                          setTextAnswers((prev) => ({ ...prev, [ex.id]: e.target.value }))
                        }
                        placeholder="Em nhập câu trả lời ngắn của mình vào đây..."
                        className="w-full p-3 rounded-2xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-medium text-slate-800 focus:outline-hidden focus:border-teal-600 focus:bg-white disabled:bg-slate-100"
                      />

                      {isGraded && ex.teacherAnswerKey && (
                        <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
                          💡 <strong>Hướng dẫn chấm của Thầy/Cô:</strong> {ex.teacherAnswerKey}
                        </div>
                      )}
                    </div>
                  )}

                  {/* 8. TYPE: ORDERING (SẮP XẾP THỨ TỰ THAO TÁC) */}
                  {ex.type === 'ordering' && (
                    <div className="space-y-3">
                      <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 text-sm sm:text-base font-bold text-slate-900 leading-relaxed shadow-2xs flex items-start gap-2.5">
                        <span className="text-indigo-700 font-black shrink-0 text-base">❓ Yêu cầu:</span>
                        <div className="text-slate-900 font-bold leading-normal">
                          {getEffectiveQuestionText(ex, worksheet.lessonTitle)}
                        </div>
                      </div>

                      <div className="p-3.5 rounded-2xl bg-indigo-50/70 border border-indigo-200 space-y-2">
                        <span className="text-xs font-bold text-indigo-900 block">
                          Nhập thứ tự các bước (VD: 1 - 2 - 3 hoặc gõ nội dung các bước theo thứ tự đúng):
                        </span>
                        <input
                          type="text"
                          disabled={isGraded}
                          value={textAnswers[ex.id] || ''}
                          onChange={(e) =>
                            setTextAnswers((prev) => ({ ...prev, [ex.id]: e.target.value }))
                          }
                          placeholder="VD: Bước 1 ➔ Bước 3 ➔ Bước 2"
                          className="w-full p-2.5 rounded-xl bg-white border border-indigo-300 text-xs font-bold text-slate-800 focus:outline-hidden"
                        />
                      </div>

                      {isGraded && ex.teacherAnswerKey && (
                        <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
                          💡 <strong>Thứ tự chuẩn của Thầy/Cô:</strong> {ex.teacherAnswerKey}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {/* BONUS STAR CHALLENGE (THỬ THÁCH SAO VÀNG) */}
            {worksheet.bonusStarChallenge && (
              <div className="p-5 sm:p-6 rounded-3xl bg-amber-50/90 border-2 border-amber-300 shadow-xs space-y-3">
                <div className="flex items-center gap-2 text-amber-900 font-black text-sm">
                  <Star className="w-5 h-5 text-amber-500 fill-amber-400 animate-pulse" />
                  <span>{worksheet.bonusStarChallenge}</span>
                </div>
                <textarea
                  rows={2}
                  disabled={isGraded}
                  value={bonusAnswer}
                  onChange={(e) => setBonusAnswer(e.target.value)}
                  placeholder="Ghi câu trả lời thử thách sao vàng để nhận lời khen từ Thầy Nguyễn Ân Nhân..."
                  className="w-full p-3 rounded-2xl bg-white border border-amber-300 text-xs sm:text-sm font-medium text-slate-800 focus:outline-hidden focus:border-amber-500 disabled:bg-amber-50/40"
                />
              </div>
            )}
          </div>

          {/* TEACHER SIGNATURE & SCHOOL STAMP IN PAPER FOOTER */}
          <div className="border-t-2 border-slate-200 pt-6 flex flex-col sm:flex-row justify-between items-center gap-4 text-xs text-slate-600">
            <div>
              <p className="font-bold text-slate-800">
                Trường Tiểu học Lạc Long Quân
              </p>
              <p>Môn Tin học • GDPT 2018</p>
            </div>
            <div className="text-center sm:text-right">
              <p className="italic text-slate-500">Giáo viên hướng dẫn</p>
              <p className="font-black text-slate-900 text-sm mt-1">
                Nguyễn Ân Nhân
              </p>
            </div>
          </div>
        </div>

        {/* BOTTOM FLOATING / PROMINENT "FINISH!!" ACTION BAR */}
        {!isGraded ? (
          <div className="p-4 sm:p-5 rounded-3xl bg-white border border-slate-200 shadow-xl space-y-3">
            {submitError && (
              <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{submitError}</span>
                </div>
                {pendingSubmission && (
                  <button
                    type="button"
                    onClick={handleRetrySubmission}
                    disabled={loading}
                    className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs cursor-pointer flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    <span>Gửi lại bài nộp</span>
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="font-black text-slate-900 text-sm">
                  Em đã hoàn thành các bài tập chưa?
                </h4>
                <p className="text-xs text-slate-600">
                  Tiến độ: <span className="font-bold text-teal-700">{progressPercent}%</span> • Thời gian: <span className="font-mono font-bold text-slate-900">{formatTime(secondsElapsed)}</span>
                </p>
              </div>

              <button
                type="button"
                onClick={handleFinishAndGrade}
                disabled={loading}
                className="w-full sm:w-auto px-8 py-3.5 rounded-2xl bg-linear-to-r from-teal-600 via-emerald-600 to-indigo-600 hover:from-teal-700 hover:to-indigo-700 text-white font-black text-sm shadow-lg shadow-teal-500/20 transition-all hover:scale-102 cursor-pointer flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Đang chấm điểm và lưu lên hệ thống...</span>
                  </>
                ) : (
                  <>
                    <Zap className="w-4 h-4 text-amber-300" />
                    <span>🏁 FINISH!! HOÀN THÀNH & NỘP BÀI</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          <div className="p-4 sm:p-5 rounded-3xl bg-white border border-slate-200 shadow-xl flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-emerald-800 font-bold flex items-center gap-2">
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                NỘP BÀI THÀNH CÔNG • Mã biên nhận: <strong>{submissionReceipt?.id}</strong> — Đã gửi đến Thầy Nguyễn Ân Nhân.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handleTryAgain}
                className="px-4 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-black text-xs transition-all cursor-pointer flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Làm lại bài mới</span>
              </button>
              {isTeacherPreview ? (
                <>
                  <button
                    type="button"
                    onClick={handleRequestExit}
                    className="px-4 py-2.5 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white font-black text-xs shadow-md transition-all cursor-pointer flex items-center gap-1.5"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Về Phiếu học tập</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRequestTeacherHome}
                    className="px-4 py-2.5 rounded-2xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-black text-xs transition-all cursor-pointer flex items-center gap-1.5"
                  >
                    <Home className="w-3.5 h-3.5" />
                    <span>Trang chủ giáo viên</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={handleRequestExit}
                  className="px-5 py-2.5 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white font-black text-xs shadow-md transition-all cursor-pointer flex items-center gap-1.5"
                >
                  <Home className="w-3.5 h-3.5" />
                  <span>Về trang tham gia</span>
                </button>
              )}
            </div>
          </div>
        )}
      </main>

      <ExitConfirmModal
        isOpen={showExitConfirm}
        title={
          isSubmittingInFlight
            ? 'Đang nộp và lưu bài làm'
            : hasUnsavedSubmissionRetry
            ? 'Bài nộp chưa được lưu'
            : 'Xác nhận thoát phiếu học tập'
        }
        message={
          isSubmittingInFlight
            ? 'Hệ thống đang chấm điểm và lưu bài của em. Em vui lòng chờ vài giây để tránh mất kết quả!'
            : hasUnsavedSubmissionRetry
            ? 'Bài nộp của em chưa gửi được lên hệ thống. Nếu thoát ngay bây giờ, em sẽ cần nhấn gửi lại sau. Em có chắc muốn thoát không?'
            : isTeacherPreview
            ? 'Bạn đang xem thử phiếu học tập có câu trả lời chưa nộp. Bạn muốn quay về đâu?'
            : 'Em chưa nhấn NỘP BÀI. Bản nháp vẫn được giữ tạm trên máy này, nhưng Thầy/Cô chưa nhận được bài làm cho đến khi em nộp. Em có chắc muốn thoát không?'
        }
        stayLabel={isSubmittingInFlight ? 'Chờ lưu xong' : 'Ở lại làm tiếp'}
        confirmLabel={isTeacherPreview ? 'Về Phiếu học tập' : 'Thoát phiếu'}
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
