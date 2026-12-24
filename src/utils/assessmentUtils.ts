import { GradeLevel, StudentGameSession, StudentWorksheetSubmission, WorksheetExercise } from '../types';
import { normalizeClassName } from './classUtils';

export interface ActiveFilterMeta {
  grade: string;
  className: string; // 'all' or normalized like '3/1'
  lessonTitle: string; // 'all' or lesson title
  itemFilterLabel?: string; // e.g. 'Tất cả phiếu' / 'Mã phiếu ABC123' / game title
}

export interface QuestionCounts {
  completed: number;
  correct: number;
  incorrect: number;
  unanswered: number;
  total: number;
  hasDetailedCounts: boolean;
}

export interface TT27EvaluationInfo {
  level: 'good' | 'pass' | 'needs_effort' | 'pending';
  label: string;
  shortCode: 'T' | 'H' | 'C' | '—';
  stars: 1 | 2 | 3 | 0;
  badgeClass: string;
}

export interface ClassAssessmentStats {
  distinctStudents: number;
  totalAttempts: number;
  evaluatedStudents: number;
  pendingStudents: number;
  avgScore: number | null;
  maxScore: number | null;
  minScore: number | null;
  goodCount: number; // distinct students (best/latest evaluated attempt)
  passCount: number;
  needsEffortCount: number;
  avgAccuracyPercent: number | null;
  avgTimeSeconds: number | null;
}

export interface DetailedQuestionReviewRow {
  id: string;
  index: number;
  title: string;
  prompt: string;
  studentAnswer: string;
  correctAnswer: string;
  isCorrect: boolean | null; // null = pending / manual grading / unknown
  scoreEarned: number | null;
  maxScore: number | null;
  isAnswered: boolean;
}

/**
 * Normalize grade strings like "3", "Khối 3", "Lớp 3", or infer from className like "3A1" / "4/2".
 */
export function normalizeGradeLabel(rawGrade?: string | null, rawClass?: string | null): GradeLevel | '' {
  const gradeDigits = String(rawGrade || '').replace(/[^0-9]/g, '');
  if (gradeDigits === '3' || gradeDigits === '4' || gradeDigits === '5') {
    return `Lớp ${gradeDigits}` as GradeLevel;
  }
  if (rawClass) {
    const normCls = normalizeClassName(rawClass);
    const match = normCls.match(/^([345])\//);
    if (match) return `Lớp ${match[1]}` as GradeLevel;
  }
  return '';
}

/**
 * Strict grade match that prevents records without matching grade from leaking into another grade.
 */
export function isGradeMatchStrict(
  recordGrade?: string | null,
  recordClassName?: string | null,
  targetGrade?: string
): boolean {
  if (!targetGrade || targetGrade === 'all') return true;
  const targetNorm = normalizeGradeLabel(targetGrade);
  if (!targetNorm) return true;
  const recNorm = normalizeGradeLabel(recordGrade, recordClassName);
  if (!recNorm) return false;
  return recNorm === targetNorm;
}

/**
 * Normalize student identity for attempt grouping without merging different students or splitting "3A1" vs "3/1".
 */
export function normalizeStudentKey(
  studentName?: string | null,
  className?: string | null,
  grade?: string | null
): string {
  const cleanName = String(studentName || '')
    .trim()
    .toLowerCase()
    .normalize('NFC')
    .replace(/\s+/g, ' ');
  const normClass = normalizeClassName(className, grade || undefined).toLowerCase();
  return `${normClass}::${cleanName || 'khong-ro'}`;
}

/**
 * Format duration seconds into friendly Vietnamese string (e.g. "1p 05s", "42s", "—").
 */
export function formatDurationVi(seconds?: number | null): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '—';
  const rounded = Math.round(seconds);
  if (rounded < 60) return `${rounded}s`;
  const mins = Math.floor(rounded / 60);
  const rem = rounded % 60;
  return `${mins}p ${String(rem).padStart(2, '0')}s`;
}

/**
 * Format ISO timestamp into Vietnamese date + time string.
 */
export function formatDateTimeVi(iso?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/**
 * Check if a worksheet answer value is actually non-empty.
 */
function isNonEmptyAnswer(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') return Object.keys(val as object).length > 0;
  return true;
}

/**
 * Derive completed / correct / incorrect / unanswered question counts for a worksheet submission.
 * Never fabricates zeros when detailed counts are absent.
 */
export function deriveWorksheetQuestionCounts(
  sub: StudentWorksheetSubmission,
  referenceExercises?: WorksheetExercise[]
): QuestionCounts {
  const answersMap = sub.answers || {};
  const detailed = sub.detailedResults || {};
  const exerciseScores = sub.exerciseScores || {};

  const knownIds = Array.from(
    new Set([
      ...(referenceExercises?.map((e) => e.id).filter(Boolean) || []),
      ...Object.keys(detailed),
      ...Object.keys(exerciseScores),
      ...Object.keys(answersMap),
    ])
  );

  const hasExplicitCounts =
    typeof sub.correctCount === 'number' ||
    typeof sub.incorrectCount === 'number' ||
    typeof sub.unansweredCount === 'number';

  let correct = typeof sub.correctCount === 'number' ? Math.max(0, sub.correctCount) : 0;
  let incorrect = typeof sub.incorrectCount === 'number' ? Math.max(0, sub.incorrectCount) : 0;
  let unanswered = typeof sub.unansweredCount === 'number' ? Math.max(0, sub.unansweredCount) : 0;

  if (!hasExplicitCounts) {
    for (const id of knownIds) {
      const det = detailed[id];
      const sc = exerciseScores[id];
      const ans = answersMap[id] ?? det?.userAnswer;
      const answered = isNonEmptyAnswer(ans);
      if (!answered) {
        unanswered++;
        continue;
      }
      if (det && typeof det.isCorrect === 'boolean') {
        if (det.isCorrect) correct++;
        else incorrect++;
      } else if (sc && typeof sc.isCorrect === 'boolean') {
        if (sc.isCorrect) correct++;
        else incorrect++;
      } else if (sc && typeof sc.score === 'number' && typeof sc.maxScore === 'number' && sc.maxScore > 0) {
        if (sc.score >= sc.maxScore * 0.7) correct++;
        else incorrect++;
      }
    }
  }

  let completed = 0;
  if (knownIds.length > 0) {
    completed = knownIds.filter((id) => isNonEmptyAnswer(answersMap[id] ?? detailed[id]?.userAnswer)).length;
    if (completed === 0 && hasExplicitCounts) {
      completed = correct + incorrect;
    }
  } else {
    completed = correct + incorrect;
  }

  const total = Math.max(
    referenceExercises?.length || 0,
    knownIds.length,
    completed + unanswered,
    correct + incorrect + unanswered
  );

  return {
    completed,
    correct,
    incorrect,
    unanswered,
    total,
    hasDetailedCounts: hasExplicitCounts || Object.keys(detailed).length > 0 || Object.keys(exerciseScores).length > 0,
  };
}

/**
 * Derive completed / correct / incorrect / unanswered counts for a game session.
 */
export function deriveGameQuestionCounts(session: StudentGameSession): QuestionCounts {
  const answers = Array.isArray(session.answers) ? session.answers : [];
  const total = Math.max(
    typeof session.totalQuestions === 'number' ? session.totalQuestions : 0,
    answers.length
  );
  const correct =
    typeof session.correctCount === 'number'
      ? Math.max(0, session.correctCount)
      : answers.filter((a) => a.isCorrect).length;
  const incorrect =
    typeof session.incorrectCount === 'number'
      ? Math.max(0, session.incorrectCount)
      : answers.length > 0
        ? answers.filter((a) => !a.isCorrect && isNonEmptyAnswer(a.selectedAnswer)).length
        : Math.max(0, total - correct);
  const unanswered =
    typeof session.unansweredCount === 'number'
      ? Math.max(0, session.unansweredCount)
      : Math.max(0, total - correct - incorrect);
  const completed =
    answers.length > 0
      ? answers.filter((a) => isNonEmptyAnswer(a.selectedAnswer)).length
      : Math.max(0, Math.min(total, correct + incorrect));

  return {
    completed,
    correct,
    incorrect,
    unanswered,
    total,
    hasDetailedCounts: total > 0 || answers.length > 0,
  };
}

/**
 * Get the authoritative numeric score of a worksheet submission (or null if ungraded).
 * Never treats missing score as 0!
 */
export function getWorksheetEffectiveScore(sub: StudentWorksheetSubmission): number | null {
  if (typeof sub.officialScore === 'number' && Number.isFinite(sub.officialScore)) return sub.officialScore;
  if (typeof sub.score === 'number' && Number.isFinite(sub.score)) return sub.score;
  if (typeof sub.provisionalScore === 'number' && Number.isFinite(sub.provisionalScore)) return sub.provisionalScore;
  return null;
}

/**
 * TT27 rating helper for worksheet submissions.
 */
export function getWorksheetTT27Evaluation(sub: StudentWorksheetSubmission): TT27EvaluationInfo {
  const score = getWorksheetEffectiveScore(sub);
  if (sub.stars === 3 || (score !== null && score >= 8.5)) {
    return {
      level: 'good',
      label: 'Hoàn thành tốt',
      shortCode: 'T',
      stars: 3,
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    };
  }
  if (sub.stars === 2 || (score !== null && score >= 5.0)) {
    return {
      level: 'pass',
      label: 'Đạt (Hoàn thành)',
      shortCode: 'H',
      stars: 2,
      badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    };
  }
  if (sub.stars === 1 || (score !== null && score < 5.0)) {
    return {
      level: 'needs_effort',
      label: 'Cần cố gắng',
      shortCode: 'C',
      stars: 1,
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    };
  }
  return {
    level: 'pending',
    label: 'Chờ đánh giá',
    shortCode: '—',
    stars: 0,
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
  };
}

/**
 * TT27 rating helper for game sessions based on real accuracy ratio (correct / totalQuestions).
 */
export function getGameTT27Evaluation(session: StudentGameSession): TT27EvaluationInfo {
  const total = session.totalQuestions || 0;
  if (total <= 0) {
    return {
      level: 'pending',
      label: 'Chưa đủ dữ liệu',
      shortCode: '—',
      stars: 0,
      badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
    };
  }
  const accuracy = (session.correctCount / total) * 100;
  if (accuracy >= 85) {
    return {
      level: 'good',
      label: 'Hoàn thành tốt',
      shortCode: 'T',
      stars: 3,
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    };
  }
  if (accuracy >= 50) {
    return {
      level: 'pass',
      label: 'Đạt (Hoàn thành)',
      shortCode: 'H',
      stars: 2,
      badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    };
  }
  return {
    level: 'needs_effort',
    label: 'Cần cố gắng',
    shortCode: 'C',
    stars: 1,
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  };
}

export function getWorksheetStatusLabel(sub: StudentWorksheetSubmission): {
  label: string;
  badgeClass: string;
} {
  if (sub.status === 'Đã đánh giá') {
    return { label: 'Đã đánh giá', badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
  }
  if (sub.status === 'Chờ chấm thực hành') {
    return { label: 'Chờ chấm thực hành', badgeClass: 'bg-amber-50 text-amber-900 border-amber-300' };
  }
  if (sub.status === 'Chờ chấm') {
    return { label: 'Chờ chấm', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200' };
  }
  return { label: 'Đã nộp', badgeClass: 'bg-teal-50 text-teal-800 border-teal-200' };
}

/**
 * Group multiple attempts by student while preserving ALL attempts sorted newest-first.
 */
export function groupAttemptsByStudent<T>(
  items: T[],
  getKey: (item: T) => string,
  getTimestamp: (item: T) => string | undefined
): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = getKey(item);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(item);
  }
  map.forEach((arr, key) => {
    arr.sort((a, b) => {
      const ta = new Date(getTimestamp(a) || 0).getTime() || 0;
      const tb = new Date(getTimestamp(b) || 0).getTime() || 0;
      return tb - ta;
    });
    map.set(key, arr);
  });
  return map;
}

/**
 * Compute accurate statistics for worksheet submissions (no fake zeros, unsubmitted excluded).
 */
export function computeWorksheetStats(submissions: StudentWorksheetSubmission[]): ClassAssessmentStats {
  const groups = groupAttemptsByStudent(
    submissions,
    (s) => normalizeStudentKey(s.studentName, s.className, s.grade),
    (s) => s.submittedAt
  );

  const numericScores = submissions
    .map((s) => getWorksheetEffectiveScore(s))
    .filter((v): v is number => v !== null);

  const timeValues = submissions
    .map((s) => s.timeSpentSeconds)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);

  let goodCount = 0;
  let passCount = 0;
  let needsEffortCount = 0;
  let pendingStudents = 0;
  let evaluatedStudents = 0;

  groups.forEach((attempts) => {
    // Pick best evaluated attempt per student (highest effective score), fallback to newest attempt
    const evaluatedAttempts = attempts.filter((a) => getWorksheetTT27Evaluation(a).level !== 'pending');
    if (evaluatedAttempts.length === 0) {
      pendingStudents++;
      return;
    }
    evaluatedStudents++;
    const best = evaluatedAttempts.reduce((prev, curr) => {
      const sp = getWorksheetEffectiveScore(prev) ?? -1;
      const sc = getWorksheetEffectiveScore(curr) ?? -1;
      return sc > sp ? curr : prev;
    });
    const ev = getWorksheetTT27Evaluation(best);
    if (ev.level === 'good') goodCount++;
    else if (ev.level === 'pass') passCount++;
    else if (ev.level === 'needs_effort') needsEffortCount++;
  });

  const avgScore =
    numericScores.length > 0
      ? Math.round((numericScores.reduce((a, b) => a + b, 0) / numericScores.length) * 10) / 10
      : null;

  return {
    distinctStudents: groups.size,
    totalAttempts: submissions.length,
    evaluatedStudents,
    pendingStudents,
    avgScore,
    maxScore: numericScores.length > 0 ? Math.max(...numericScores) : null,
    minScore: numericScores.length > 0 ? Math.min(...numericScores) : null,
    goodCount,
    passCount,
    needsEffortCount,
    avgAccuracyPercent: null,
    avgTimeSeconds:
      timeValues.length > 0
        ? Math.round(timeValues.reduce((a, b) => a + b, 0) / timeValues.length)
        : null,
  };
}

/**
 * Compute accurate statistics for game sessions (distinct students vs attempts, accuracy & TT27 levels).
 */
export function computeGameStats(sessions: StudentGameSession[]): ClassAssessmentStats {
  const groups = groupAttemptsByStudent(
    sessions,
    (s) => normalizeStudentKey(s.studentName, s.className, s.grade),
    (s) => s.playedAt
  );

  const scores = sessions
    .map((s) => s.score)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);

  const accuracies = sessions
    .filter((s) => typeof s.totalQuestions === 'number' && s.totalQuestions > 0)
    .map((s) => (s.correctCount / s.totalQuestions) * 100);

  const timeValues = sessions
    .map((s) => s.timeSpentSeconds)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);

  let goodCount = 0;
  let passCount = 0;
  let needsEffortCount = 0;
  let evaluatedStudents = 0;
  let pendingStudents = 0;

  groups.forEach((attempts) => {
    const validAttempts = attempts.filter((a) => getGameTT27Evaluation(a).level !== 'pending');
    if (validAttempts.length === 0) {
      pendingStudents++;
      return;
    }
    evaluatedStudents++;
    const best = validAttempts.reduce((prev, curr) => {
      const accPrev = prev.totalQuestions > 0 ? prev.correctCount / prev.totalQuestions : 0;
      const accCurr = curr.totalQuestions > 0 ? curr.correctCount / curr.totalQuestions : 0;
      if (accCurr !== accPrev) return accCurr > accPrev ? curr : prev;
      return curr.score > prev.score ? curr : prev;
    });
    const ev = getGameTT27Evaluation(best);
    if (ev.level === 'good') goodCount++;
    else if (ev.level === 'pass') passCount++;
    else if (ev.level === 'needs_effort') needsEffortCount++;
  });

  return {
    distinctStudents: groups.size,
    totalAttempts: sessions.length,
    evaluatedStudents,
    pendingStudents,
    avgScore:
      scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
    maxScore: scores.length > 0 ? Math.max(...scores) : null,
    minScore: scores.length > 0 ? Math.min(...scores) : null,
    goodCount,
    passCount,
    needsEffortCount,
    avgAccuracyPercent:
      accuracies.length > 0
        ? Math.round(accuracies.reduce((a, b) => a + b, 0) / accuracies.length)
        : null,
    avgTimeSeconds:
      timeValues.length > 0
        ? Math.round(timeValues.reduce((a, b) => a + b, 0) / timeValues.length)
        : null,
  };
}

/**
 * Build complete per-question review rows for ANY worksheet submission —
 * even when the submission belongs to a different worksheet/lesson than the currently active editor worksheet.
 */
export function buildWorksheetReviewRows(
  sub: StudentWorksheetSubmission,
  matchingExercises?: WorksheetExercise[]
): DetailedQuestionReviewRow[] {
  const detailed = sub.detailedResults || {};
  const exerciseScores = sub.exerciseScores || {};
  const answers = sub.answers || {};

  // Use matchingExercises ONLY if provided (caller checks sub.worksheetId === activeWorksheet.id)
  if (matchingExercises && matchingExercises.length > 0) {
    return matchingExercises.map((ex, idx) => {
      const det = detailed[ex.id];
      const sc = exerciseScores[ex.id];
      const rawAns = answers[ex.id] ?? det?.userAnswer ?? '';
      const studentAnswer = String(rawAns || '').trim();
      const isAnswered = studentAnswer.length > 0;
      const defaultMax =
        typeof ex.scoreValue === 'number' && ex.scoreValue > 0
          ? ex.scoreValue
          : Math.round((10 / matchingExercises.length) * 10) / 10;

      const maxScore =
        typeof det?.maxScore === 'number'
          ? det.maxScore
          : typeof sc?.maxScore === 'number'
            ? sc.maxScore
            : defaultMax;

      const scoreEarned =
        typeof sc?.score === 'number'
          ? sc.score
          : typeof det?.scoreEarned === 'number'
            ? det.scoreEarned
            : null;

      let isCorrect: boolean | null = null;
      if (typeof det?.isCorrect === 'boolean') isCorrect = det.isCorrect;
      else if (typeof sc?.isCorrect === 'boolean') isCorrect = sc.isCorrect;
      else if (scoreEarned !== null && maxScore > 0) isCorrect = scoreEarned >= maxScore * 0.7;

      const correctAnswer =
        det?.correctAnswer ||
        ex.teacherAnswerKey ||
        (ex.type === 'multiple_choice' && ex.correctOption ? `Đáp án ${ex.correctOption}` : '') ||
        '';

      return {
        id: ex.id,
        index: idx + 1,
        title: ex.title || `Câu ${idx + 1}`,
        prompt: ex.questionText || ex.content || ex.instruction || '',
        studentAnswer,
        correctAnswer,
        isCorrect,
        scoreEarned,
        maxScore,
        isAnswered,
      };
    });
  }

  // Fallback for submissions belonging to another worksheet/lesson: reconstruct accurately from saved submission fields!
  const ids = Array.from(
    new Set([...Object.keys(detailed), ...Object.keys(exerciseScores), ...Object.keys(answers)])
  );

  return ids.map((id, idx) => {
    const det = detailed[id];
    const sc = exerciseScores[id];
    const rawAns = answers[id] ?? det?.userAnswer ?? '';
    const studentAnswer = String(rawAns || '').trim();
    const isAnswered = studentAnswer.length > 0;
    const scoreEarned =
      typeof sc?.score === 'number'
        ? sc.score
        : typeof det?.scoreEarned === 'number'
          ? det.scoreEarned
          : null;
    const maxScore =
      typeof sc?.maxScore === 'number'
        ? sc.maxScore
        : typeof det?.maxScore === 'number'
          ? det.maxScore
          : null;

    let isCorrect: boolean | null = null;
    if (typeof det?.isCorrect === 'boolean') isCorrect = det.isCorrect;
    else if (typeof sc?.isCorrect === 'boolean') isCorrect = sc.isCorrect;
    else if (scoreEarned !== null && maxScore !== null && maxScore > 0) {
      isCorrect = scoreEarned >= maxScore * 0.7;
    }

    return {
      id,
      index: idx + 1,
      title: sc?.title || `Câu ${idx + 1} (${id})`,
      prompt: sc?.details || '',
      studentAnswer,
      correctAnswer: det?.correctAnswer || '',
      isCorrect,
      scoreEarned,
      maxScore,
      isAnswered,
    };
  });
}

/**
 * Generate concise, grounded pedagogical improvement notes from real missed questions (zero fabrication).
 */
export function buildImprovementSuggestions(rows: DetailedQuestionReviewRow[]): string[] {
  const missed = rows.filter((r) => r.isCorrect === false || !r.isAnswered);
  if (missed.length === 0) {
    return rows.length > 0
      ? ['Học sinh trả lời tốt các câu đã chấm, nên tiếp tục duy trì và thử thách thêm câu vận dụng.']
      : [];
  }
  return missed.slice(0, 5).map((r) => {
    if (!r.isAnswered) {
      return `Chưa trả lời: ${r.title}. Cần nhắc em hoàn thành đầy đủ trước khi nộp bài.`;
    }
    return `Cần ôn lại ${r.title}${r.correctAnswer ? ` (đáp án đúng: ${r.correctAnswer})` : ''}.`;
  });
}

/**
 * Format active filter scope cleanly for Excel sheets, print headers, and Google Sheets sync.
 */
export function formatFilterScopeLabel(meta: ActiveFilterMeta): string {
  const parts: string[] = [];
  parts.push(meta.grade === 'all' ? 'Tất cả các khối' : meta.grade);
  parts.push(meta.className === 'all' ? 'Tất cả các lớp' : `Lớp ${meta.className}`);
  parts.push(meta.lessonTitle === 'all' ? 'Tất cả bài học' : meta.lessonTitle);
  if (meta.itemFilterLabel) parts.push(meta.itemFilterLabel);
  return parts.join(' • ');
}

export function formatClassSummaryOption(classCode: string, distinctStudents: number): string {
  return `Lớp ${classCode} (${distinctStudents} HS)`;
}
