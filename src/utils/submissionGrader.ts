import type {
  DetailedExerciseResult,
  GameItem,
  QuestionSnapshot,
  StudentGameSession,
  StudentWorksheetSubmission,
  Worksheet,
  WorksheetExercise,
} from '../types';

export interface StructuredWorksheetRawAnswers {
  mc?: Record<string, string>; // exerciseId -> 'A'|'B'|'C'|'D'|'Đúng'|'Sai'
  matching?: Record<string, Record<string, number>>; // exerciseId -> { leftIndex: rightIndex }
  fib?: Record<string, Record<string, string>>; // exerciseId -> { blankIndex: text }
  practiceChecks?: Record<string, number[]>; // exerciseId -> checked step indices
  text?: Record<string, string>; // exerciseId -> free text / ordering text / practice note
}

export type GradedExerciseResult = DetailedExerciseResult & {
  scoreEarned: number;
  maxScore: number;
  details: string;
};

export interface ServerGradedWorksheetResult {
  answers: Record<string, string>;
  exerciseScores: Record<string, { title: string; score: number; maxScore: number; isCorrect?: boolean; details?: string }>;
  detailedResults: Record<string, GradedExerciseResult>;
  score: number;
  provisionalScore: number;
  autoGradedScore: number;
  officialScore?: number;
  manualPendingCount: number;
  correctCount: number;
  incorrectCount: number;
  partialCount: number;
  unansweredCount: number;
  stars: 1 | 2 | 3;
  status: 'Chờ chấm thực hành' | 'Đã đánh giá';
  teacherComment: string;
}

function truncStr(v: unknown, max = 500): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  if (!t) return undefined;
  return t.length > max ? t.slice(0, max) : t;
}

function isSafeVisualRef(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  if (!t || t.startsWith('data:')) return undefined;
  return t.length > 500 ? t.slice(0, 500) : t;
}

/**
 * Builds compact immutable snapshots of worksheet questions at submission time
 * so later edits to the worksheet never distort historical grades or review screens.
 * Strips base64 images to keep Firestore documents small.
 */
export function buildWorksheetQuestionSnapshots(
  worksheet: Pick<Worksheet, 'exercises'> | null | undefined
): Record<string, QuestionSnapshot> {
  const out: Record<string, QuestionSnapshot> = {};
  const exercises = Array.isArray(worksheet?.exercises) ? worksheet!.exercises : [];
  for (const [orderIndex, ex] of exercises.slice(0, 100).entries()) {
    if (!ex || !ex.id) continue;
    const prompt = truncStr(ex.questionText || ex.content || ex.instruction || ex.title || '', 1000) || '';
    const snap: QuestionSnapshot = {
      orderIndex,
      id: String(ex.id).slice(0, 128),
      type: truncStr(ex.type, 64),
      prompt,
      ...(truncStr(ex.title, 300) ? { title: truncStr(ex.title, 300) } : {}),
      ...(Array.isArray(ex.options) ? { options: ex.options.slice(0, 10).map((o) => String(o).slice(0, 400)) } : {}),
      ...(truncStr(ex.correctOption, 16) ? { correctOption: truncStr(ex.correctOption, 16) } : {}),
      ...(typeof ex.isTrueStatement === 'boolean' ? { isTrueStatement: ex.isTrueStatement } : {}),
      ...(Array.isArray(ex.matchingPairs)
        ? {
            matchingPairs: ex.matchingPairs
              .slice(0, 20)
              .map((p) => [String(p?.[0] ?? '').slice(0, 250), String(p?.[1] ?? '').slice(0, 250)] as [string, string]),
          }
        : {}),
      ...(Array.isArray(ex.fillAnswers)
        ? { fillAnswers: ex.fillAnswers.slice(0, 20).map((a) => String(a).slice(0, 200)) }
        : {}),
      ...(Array.isArray(ex.wordBank)
        ? { wordBank: ex.wordBank.slice(0, 20).map((w) => String(w).slice(0, 200)) }
        : {}),
      ...(Array.isArray(ex.orderingItems)
        ? { orderingItems: ex.orderingItems.slice(0, 20).map((i) => String(i).slice(0, 250)) }
        : {}),
      ...(Array.isArray(ex.practiceSteps)
        ? { practiceSteps: ex.practiceSteps.slice(0, 20).map((s) => String(s).slice(0, 300)) }
        : Array.isArray(ex.practiceTaskDetails?.steps)
          ? { practiceSteps: ex.practiceTaskDetails!.steps.slice(0, 20).map((s) => String(s).slice(0, 300)) }
          : {}),
      ...(truncStr(ex.rubric || ex.teacherRubric, 800) ? { rubric: truncStr(ex.rubric || ex.teacherRubric, 800) } : {}),
      ...(truncStr(ex.teacherAnswerKey, 800) ? { teacherAnswerKey: truncStr(ex.teacherAnswerKey, 800) } : {}),
      ...(truncStr(ex.explanation, 800) ? { explanation: truncStr(ex.explanation, 800) } : {}),
      ...(truncStr(ex.sourceCitation, 300) ? { sourceCitation: truncStr(ex.sourceCitation, 300) } : {}),
      ...(truncStr(ex.knowledgeCode, 64) ? { knowledgeCode: truncStr(ex.knowledgeCode, 64) } : {}),
      ...(truncStr(ex.knowledgeId, 128) ? { knowledgeId: truncStr(ex.knowledgeId, 128) } : {}),
      ...(truncStr(ex.outcomeId, 128) ? { outcomeId: truncStr(ex.outcomeId, 128) } : {}),
      ...(truncStr(ex.themeId, 128) ? { themeId: truncStr(ex.themeId, 128) } : {}),
      ...(truncStr(ex.cognitiveLevel, 64) ? { cognitiveLevel: truncStr(ex.cognitiveLevel, 64) } : {}),
      ...(isSafeVisualRef(ex.illustrationSuggestion)
        ? { illustrationSuggestion: isSafeVisualRef(ex.illustrationSuggestion) }
        : {}),
      ...(typeof ex.scoreValue === 'number' && Number.isFinite(ex.scoreValue) ? { scoreValue: ex.scoreValue } : {}),
    };
    out[snap.id] = snap;
  }
  return out;
}

/**
 * Builds compact immutable snapshots of game items at session submission time.
 */
export function buildGameQuestionSnapshots(
  game: Partial<GameItem> | null | undefined
): Record<string, QuestionSnapshot> {
  const out: Record<string, QuestionSnapshot> = {};
  if (!game) return out;

  if (game.gameType === 'memory_card' && Array.isArray(game.memoryPairs)) {
    for (const p of game.memoryPairs.slice(0, 60)) {
      if (!p || !p.id) continue;
      out[p.id] = {
        id: String(p.id).slice(0, 128),
        type: 'memory_card',
        prompt: truncStr(`Ghép cặp: ${p.cardA?.text || ''}`, 500) || '',
        teacherAnswerKey: truncStr(`${p.cardA?.text || ''} ↔ ${p.cardB?.text || ''}`, 500),
        ...(truncStr(p.explanation, 600) ? { explanation: truncStr(p.explanation, 600) } : {}),
        ...(truncStr(p.sourceCitation, 300) ? { sourceCitation: truncStr(p.sourceCitation, 300) } : {}),
        ...(truncStr(p.knowledgeId, 128) ? { knowledgeId: truncStr(p.knowledgeId, 128) } : {}),
        ...(truncStr(p.outcomeId, 128) ? { outcomeId: truncStr(p.outcomeId, 128) } : {}),
        ...(truncStr(p.themeId, 128) ? { themeId: truncStr(p.themeId, 128) } : {}),
        ...(truncStr(p.cognitiveLevel, 64) ? { cognitiveLevel: truncStr(p.cognitiveLevel, 64) } : {}),
      };
    }
    return out;
  }

  if (game.gameType === 'matching' && Array.isArray(game.matchingPairs)) {
    for (const p of game.matchingPairs.slice(0, 60)) {
      if (!p || !p.id) continue;
      out[p.id] = {
        id: String(p.id).slice(0, 128),
        type: 'matching',
        prompt: truncStr(p.leftText, 500) || '',
        teacherAnswerKey: truncStr(p.rightText, 500),
        ...(truncStr(p.explanation, 600) ? { explanation: truncStr(p.explanation, 600) } : {}),
        ...(truncStr(p.sourceCitation, 300) ? { sourceCitation: truncStr(p.sourceCitation, 300) } : {}),
        ...(truncStr(p.knowledgeId, 128) ? { knowledgeId: truncStr(p.knowledgeId, 128) } : {}),
        ...(truncStr(p.outcomeId, 128) ? { outcomeId: truncStr(p.outcomeId, 128) } : {}),
        ...(truncStr(p.themeId, 128) ? { themeId: truncStr(p.themeId, 128) } : {}),
        ...(truncStr(p.cognitiveLevel, 64) ? { cognitiveLevel: truncStr(p.cognitiveLevel, 64) } : {}),
      };
    }
    return out;
  }

  if (game.gameType === 'crossword' && Array.isArray(game.crosswordItems)) {
    for (const w of game.crosswordItems.slice(0, 60)) {
      if (!w || !w.id) continue;
      out[w.id] = {
        id: String(w.id).slice(0, 128),
        type: 'crossword',
        prompt: truncStr(w.clue, 600) || '',
        clue: truncStr(w.clue, 600),
        displayAnswer: truncStr(w.displayAnswer || w.answer, 200),
        teacherAnswerKey: truncStr(w.displayAnswer || w.answer, 200),
        ...(truncStr(w.explanation, 600) ? { explanation: truncStr(w.explanation, 600) } : {}),
        ...(truncStr(w.sourceCitation, 300) ? { sourceCitation: truncStr(w.sourceCitation, 300) } : {}),
        ...(truncStr(w.knowledgeId, 128) ? { knowledgeId: truncStr(w.knowledgeId, 128) } : {}),
        ...(truncStr(w.outcomeId, 128) ? { outcomeId: truncStr(w.outcomeId, 128) } : {}),
        ...(truncStr(w.themeId, 128) ? { themeId: truncStr(w.themeId, 128) } : {}),
        ...(truncStr(w.cognitiveLevel, 64) ? { cognitiveLevel: truncStr(w.cognitiveLevel, 64) } : {}),
      };
    }
    return out;
  }

  if (Array.isArray(game.sequenceItems) && game.sequenceItems.length > 0 && (!game.questions || game.questions.length === 0)) {
    for (const t of game.sequenceItems.slice(0, 60)) {
      if (!t || !t.id) continue;
      out[t.id] = {
        id: String(t.id).slice(0, 128),
        type: 'sequence',
        prompt: truncStr(t.prompt, 600) || '',
        orderingItems: Array.isArray(t.steps) ? t.steps.slice(0, 15).map((s) => String(s).slice(0, 250)) : [],
        teacherAnswerKey: Array.isArray(t.steps) ? t.steps.map((s, i) => `${i + 1}. ${s}`).join(' → ').slice(0, 800) : undefined,
        ...(truncStr(t.explanation, 600) ? { explanation: truncStr(t.explanation, 600) } : {}),
        ...(truncStr(t.sourceCitation, 300) ? { sourceCitation: truncStr(t.sourceCitation, 300) } : {}),
        ...(truncStr(t.knowledgeId, 128) ? { knowledgeId: truncStr(t.knowledgeId, 128) } : {}),
        ...(truncStr(t.outcomeId, 128) ? { outcomeId: truncStr(t.outcomeId, 128) } : {}),
        ...(truncStr(t.themeId, 128) ? { themeId: truncStr(t.themeId, 128) } : {}),
        ...(truncStr(t.cognitiveLevel, 64) ? { cognitiveLevel: truncStr(t.cognitiveLevel, 64) } : {}),
      };
    }
    return out;
  }

  if (Array.isArray(game.questions)) {
    for (const q of game.questions.slice(0, 80)) {
      if (!q || !q.id) continue;
      const correctText =
        typeof q.correctAnswerIndex === 'number' && Array.isArray(q.options) && q.options[q.correctAnswerIndex] !== undefined
          ? q.options[q.correctAnswerIndex]
          : undefined;
      out[q.id] = {
        id: String(q.id).slice(0, 128),
        type: truncStr(game.gameType, 64) || 'multiple_choice',
        prompt: truncStr(q.question, 800) || '',
        ...(Array.isArray(q.options) ? { options: q.options.slice(0, 10).map((o) => String(o).slice(0, 400)) } : {}),
        ...(correctText ? { teacherAnswerKey: truncStr(correctText, 400) } : {}),
        ...(truncStr(q.explanation, 600) ? { explanation: truncStr(q.explanation, 600) } : {}),
        ...(truncStr(q.sourceCitation, 300) ? { sourceCitation: truncStr(q.sourceCitation, 300) } : {}),
        ...(truncStr(q.knowledgeId, 128) ? { knowledgeId: truncStr(q.knowledgeId, 128) } : {}),
        ...(truncStr(q.outcomeId, 128) ? { outcomeId: truncStr(q.outcomeId, 128) } : {}),
        ...(truncStr(q.themeId, 128) ? { themeId: truncStr(q.themeId, 128) } : {}),
        ...(truncStr(q.cognitiveLevel, 64) ? { cognitiveLevel: truncStr(q.cognitiveLevel, 64) } : {}),
      };
    }
  }

  return out;
}

export function generateUniqueId(prefix: string): string {
  const ts = Date.now();
  const bytes = new Uint8Array(4);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${ts}-${hex}`;
}

function normalizeText(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function parseCorrectMcOption(ex: WorksheetExercise): string {
  if (ex.correctOption && /^[A-D]$/i.test(ex.correctOption.trim())) {
    return ex.correctOption.trim().toUpperCase();
  }
  const key = String(ex.teacherAnswerKey || '');
  const match =
    key.match(/^\s*([A-D])\s*$/i) ||
    key.match(/(?:đáp\s*án(?:\s*đúng)?\s*(?:là|:)?\s*)([A-D])\b/i) ||
    key.match(/^\s*([A-D])[\.\:\)\-\s]/i);
  if (match) return match[1].toUpperCase();
  return 'A';
}

function parseExpectedTrueFalse(ex: WorksheetExercise): 'Đúng' | 'Sai' {
  if (typeof ex.isTrueStatement === 'boolean') {
    return ex.isTrueStatement ? 'Đúng' : 'Sai';
  }
  const key = normalizeText(ex.teacherAnswerKey);
  if (key.startsWith('sai') || /\bđáp án[:\s]+sai\b/.test(key)) return 'Sai';
  return 'Đúng';
}

function getExpectedMatchingMap(ex: WorksheetExercise): Record<number, number> {
  const expected: Record<number, number> = {};
  const pairs = Array.isArray(ex.matchingPairs) ? ex.matchingPairs : [];
  if (pairs.length > 0) {
    // When matchingPairs is stored as canonical [left, right] pairs in order,
    // index i matches index i unless teacherAnswerKey overrides with explicit numbering.
    for (let i = 0; i < pairs.length; i++) {
      expected[i] = i;
    }
  }
  const key = String(ex.teacherAnswerKey || '');
  if (key) {
    const regex = /(\d+)\s*[-–=➔>:]\s*([a-zA-Z])/g;
    let foundAny = false;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(key)) !== null) {
      const leftIdx = Number(m[1]) - 1;
      const rightIdx = m[2].toLowerCase().charCodeAt(0) - 97;
      if (leftIdx >= 0 && rightIdx >= 0 && rightIdx < 26) {
        if (!foundAny) {
          // Clear default identity map when explicit key mappings exist
          Object.keys(expected).forEach((k) => delete expected[Number(k)]);
          foundAny = true;
        }
        expected[leftIdx] = rightIdx;
      }
    }
  }
  return expected;
}

function extractMatchingFromAnswerString(answerText?: string): Record<string, number> {
  const out: Record<string, number> = {};
  if (!answerText) return out;
  const regex = /(\d+)\s*[-–=➔>]\s*([a-zA-Z])/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(answerText)) !== null) {
    const leftIdx = Number(m[1]) - 1;
    const rightIdx = m[2].toLowerCase().charCodeAt(0) - 97;
    if (leftIdx >= 0 && rightIdx >= 0 && rightIdx < 26) {
      out[String(leftIdx)] = rightIdx;
    }
  }
  return out;
}

function extractFillBlanksFromAnswerString(answerText?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!answerText) return out;
  const regex = /Vị\s*trí\s*(\d+)\s*:\s*([^,|]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(answerText)) !== null) {
    const idx = Number(m[1]) - 1;
    if (idx >= 0) out[String(idx)] = m[2].trim();
  }
  return out;
}

function extractMcFromAnswerString(answerText?: string): string {
  if (!answerText) return '';
  const m = answerText.match(/(?:Đáp án đã chọn|Lựa chọn):\s*([^\n(]+)/i);
  return m ? m[1].trim() : '';
}

function parseOrderingSequence(text: string): number[] | null {
  const matches = text.match(/\b\d+\b/g);
  if (!matches || matches.length < 2) return null;
  return matches.map((n) => Number(n));
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

/**
 * Pure deterministic worksheet grader (0 AI calls).
 * Used authoritatively on the server (POST /api/worksheets/:id/submissions)
 * and optionally on client for instant preview before server confirmation.
 */
export function gradeWorksheetSubmission(
  worksheet: Pick<Worksheet, 'exercises' | 'lessonTitle'>,
  rawAnswersInput?: StructuredWorksheetRawAnswers | null,
  legacyAnswersMap?: Record<string, string> | null
): ServerGradedWorksheetResult {
  const exercises = Array.isArray(worksheet.exercises) ? worksheet.exercises : [];
  const totalExercises = exercises.length;
  const maxScorePerExercise = totalExercises > 0 ? 10 / totalExercises : 10;
  const raw = rawAnswersInput || {};
  const legacy = legacyAnswersMap || {};

  let totalScore = 0;
  let manualPendingCount = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let partialCount = 0;
  let unansweredCount = 0;

  const answers: Record<string, string> = {};
  const detailedResults: Record<string, GradedExerciseResult> = {};
  const exerciseScores: Record<
    string,
    { title: string; score: number; maxScore: number; isCorrect?: boolean; details?: string }
  > = {};

  for (const ex of exercises) {
    const exMaxRounded = round1(maxScorePerExercise);
    const metaFields = {
      type: ex.type,
      ...(truncStr(ex.explanation, 600) ? { explanation: truncStr(ex.explanation, 600) } : {}),
      ...(truncStr(ex.sourceCitation, 300) ? { sourceCitation: truncStr(ex.sourceCitation, 300) } : {}),
      ...(truncStr(ex.knowledgeCode, 64) ? { knowledgeCode: truncStr(ex.knowledgeCode, 64) } : {}),
      ...(truncStr(ex.knowledgeId, 128) ? { knowledgeId: truncStr(ex.knowledgeId, 128) } : {}),
    };

    if (ex.type === 'multiple_choice') {
      const fromRaw = String(raw.mc?.[ex.id] || '').trim().toUpperCase();
      const fromLegacy = extractMcFromAnswerString(legacy[ex.id]).toUpperCase();
      const studentChoice = /^[A-D]$/.test(fromRaw)
        ? fromRaw
        : /^[A-D]$/.test(fromLegacy)
        ? fromLegacy
        : '';
      const correctChoice = parseCorrectMcOption(ex);

      if (!studentChoice) {
        unansweredCount++;
        answers[ex.id] = 'Đáp án đã chọn: (Chưa chọn)';
        detailedResults[ex.id] = {
          ...metaFields,
          isCorrect: false,
          status: 'unanswered',
          userAnswer: '(Chưa chọn)',
          correctAnswer: correctChoice,
          scoreEarned: 0,
          maxScore: exMaxRounded,
          details: `Chưa chọn đáp án. Đáp án đúng là: ${correctChoice}`,
        };
      } else {
        const isCorrect = studentChoice === correctChoice;
        const earned = isCorrect ? maxScorePerExercise : 0;
        totalScore += earned;
        if (isCorrect) correctCount++;
        else incorrectCount++;
        answers[ex.id] = `Đáp án đã chọn: ${studentChoice}`;
        detailedResults[ex.id] = {
          ...metaFields,
          isCorrect,
          status: isCorrect ? 'correct' : 'incorrect',
          userAnswer: studentChoice,
          correctAnswer: correctChoice,
          scoreEarned: round1(earned),
          maxScore: exMaxRounded,
          details: isCorrect
            ? `Chính xác! Đáp án đúng là: ${correctChoice}`
            : `Chưa chính xác (chọn ${studentChoice}). Đáp án đúng là: ${correctChoice}`,
          ...(!isCorrect ? { wrongDetails: [`Học sinh chọn phương án ${studentChoice}, đáp án đúng là ${correctChoice}`] } : {}),
        };
      }
    } else if (ex.type === 'true_false') {
      const fromRaw = normalizeText(raw.mc?.[ex.id]);
      const fromLegacy = normalizeText(extractMcFromAnswerString(legacy[ex.id]));
      const chosenRaw = fromRaw || fromLegacy;
      const expected = parseExpectedTrueFalse(ex);

      let normalizedChoice = '';
      if (chosenRaw === 'đúng' || chosenRaw === 'dung' || chosenRaw === 'true' || chosenRaw === 'đ') {
        normalizedChoice = 'Đúng';
      } else if (chosenRaw === 'sai' || chosenRaw === 'false' || chosenRaw === 's') {
        normalizedChoice = 'Sai';
      }

      if (!normalizedChoice) {
        unansweredCount++;
        answers[ex.id] = 'Lựa chọn: (Chưa chọn)';
        detailedResults[ex.id] = {
          ...metaFields,
          isCorrect: false,
          status: 'unanswered',
          userAnswer: '(Chưa chọn)',
          correctAnswer: expected,
          scoreEarned: 0,
          maxScore: exMaxRounded,
          details: `Chưa chọn Đúng/Sai. Đáp án đúng là: ${expected}`,
        };
      } else {
        const isCorrect = normalizedChoice === expected;
        const earned = isCorrect ? maxScorePerExercise : 0;
        totalScore += earned;
        if (isCorrect) correctCount++;
        else incorrectCount++;
        answers[ex.id] = `Lựa chọn: ${normalizedChoice}`;
        detailedResults[ex.id] = {
          ...metaFields,
          isCorrect,
          status: isCorrect ? 'correct' : 'incorrect',
          userAnswer: normalizedChoice,
          correctAnswer: expected,
          scoreEarned: round1(earned),
          maxScore: exMaxRounded,
          details: isCorrect
            ? `Chính xác! Đáp án đúng là: ${expected}`
            : `Chưa chính xác (chọn ${normalizedChoice}). Đáp án đúng là: ${expected}`,
          ...(!isCorrect ? { wrongDetails: [`Học sinh chọn "${normalizedChoice}", đáp án đúng là "${expected}"`] } : {}),
        };
      }
    } else if (ex.type === 'matching') {
      const pairsObj =
        raw.matching?.[ex.id] && typeof raw.matching[ex.id] === 'object'
          ? raw.matching[ex.id]
          : extractMatchingFromAnswerString(legacy[ex.id]);
      const expectedMap = getExpectedMatchingMap(ex);
      const totalPairs = Math.max(
        Array.isArray(ex.matchingPairs) ? ex.matchingPairs.length : 0,
        Object.keys(expectedMap).length
      );
      const pairEntries = Object.entries(pairsObj || {}).filter(([, r]) => typeof r === 'number' && !Number.isNaN(r));

      const expectedSummary = Object.entries(expectedMap)
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([l, r]) => `${Number(l) + 1} - ${String.fromCharCode(97 + Number(r))}`)
        .join(' | ');

      if (pairEntries.length === 0) {
        unansweredCount++;
        answers[ex.id] = '(Chưa nối cột)';
        detailedResults[ex.id] = {
          ...metaFields,
          isCorrect: false,
          status: 'unanswered',
          userAnswer: '(Chưa nối cột)',
          correctAnswer: expectedSummary,
          scoreEarned: 0,
          maxScore: exMaxRounded,
          details: `Chưa nối cặp nào (0/${Math.max(1, totalPairs)} cặp đúng).`,
        };
      } else {
        let correctPairs = 0;
        const pairStrings: string[] = [];
        const wrongDetails: string[] = [];
        const studentItems: string[] = [];
        const expectedItems: string[] = [];
        for (const [lKey, rVal] of pairEntries) {
          const leftIdx = Number(lKey);
          const rightIdx = Number(rVal);
          if (Number.isInteger(leftIdx) && Number.isInteger(rightIdx) && leftIdx >= 0 && rightIdx >= 0) {
            const label = `${leftIdx + 1} - ${String.fromCharCode(97 + rightIdx)}`;
            pairStrings.push(label);
            studentItems.push(label);
            const expRight = expectedMap[leftIdx];
            if (expRight !== undefined && expRight === rightIdx) {
              correctPairs++;
            } else {
              const expText = expRight !== undefined ? `${leftIdx + 1} - ${String.fromCharCode(97 + expRight)}` : '?';
              wrongDetails.push(`Cặp ${leftIdx + 1}: nối nhầm thành ${String.fromCharCode(97 + rightIdx)} (đúng: ${expText})`);
            }
          }
        }
        Object.entries(expectedMap)
          .sort((a, b) => Number(a[0]) - Number(b[0]))
          .forEach(([l, r]) => {
            expectedItems.push(`${Number(l) + 1} - ${String.fromCharCode(97 + Number(r))}`);
          });
        const denom = Math.max(1, totalPairs || pairEntries.length);
        const ratio = Math.min(1, correctPairs / denom);
        const earned = maxScorePerExercise * ratio;
        totalScore += earned;
        const isCorrect = correctPairs >= denom;
        const isPartial = !isCorrect && correctPairs > 0;
        if (isCorrect) correctCount++;
        else if (isPartial) partialCount++;
        else incorrectCount++;
        answers[ex.id] = pairStrings.join(' | ') || '(Chưa nối cột)';
        detailedResults[ex.id] = {
          ...metaFields,
          isCorrect,
          isPartial,
          status: isCorrect ? 'correct' : isPartial ? 'partial' : 'incorrect',
          userAnswer: answers[ex.id],
          correctAnswer: expectedSummary,
          studentItems,
          expectedItems,
          ...(wrongDetails.length > 0 ? { wrongDetails } : {}),
          scoreEarned: round1(earned),
          maxScore: exMaxRounded,
          details: `Đã nối đúng ${correctPairs}/${denom} cặp kiến thức.`,
        };
      }
    } else if (ex.type === 'fill_in_blank') {
      const blanks =
        raw.fib?.[ex.id] && typeof raw.fib[ex.id] === 'object'
          ? raw.fib[ex.id]
          : extractFillBlanksFromAnswerString(legacy[ex.id]);
      const rawExpected = Array.isArray(ex.fillAnswers) && ex.fillAnswers.length > 0
        ? ex.fillAnswers
        : Array.isArray(ex.wordBank)
        ? ex.wordBank
        : [];
      const expectedAnswers = rawExpected.map((w) => normalizeText(w)).filter(Boolean);
      const keyLower = normalizeText(ex.teacherAnswerKey);
      const filledEntries = Object.entries(blanks || {}).filter(([, v]) => normalizeText(v).length > 0);
      const expectedDisplay =
        rawExpected.length > 0
          ? rawExpected.map((w, i) => `Vị trí ${i + 1}: ${String(w).trim()}`).join(', ')
          : ex.teacherAnswerKey || '';

      if (filledEntries.length === 0) {
        unansweredCount++;
        answers[ex.id] = '(Chưa điền)';
        detailedResults[ex.id] = {
          ...metaFields,
          isCorrect: false,
          status: 'unanswered',
          userAnswer: '(Chưa điền)',
          correctAnswer: expectedDisplay,
          scoreEarned: 0,
          maxScore: exMaxRounded,
          details: `Chưa điền từ khóa (0/${Math.max(1, expectedAnswers.length)} chỗ trống).`,
        };
      } else {
        const hasPositionalKey = Array.isArray(ex.fillAnswers) && ex.fillAnswers.length > 0;
        const usedAnswers = new Set<number>();
        let correctBlanks = 0;
        const wrongDetails: string[] = [];

        for (const [idxStr, rawVal] of filledEntries) {
          const idx = Number(idxStr);
          const val = normalizeText(rawVal);
          if (!val) continue;
          if (hasPositionalKey && expectedAnswers[idx] !== undefined) {
            if (val === expectedAnswers[idx]) {
              correctBlanks++;
            } else {
              wrongDetails.push(`Vị trí ${idx + 1}: điền "${String(rawVal).trim()}" (đúng: "${rawExpected[idx]}")`);
            }
          } else {
            const foundIdx = expectedAnswers.findIndex((ans, aIdx) => !usedAnswers.has(aIdx) && ans === val);
            if (foundIdx !== -1) {
              usedAnswers.add(foundIdx);
              correctBlanks++;
            } else if (expectedAnswers.length === 0 && keyLower && keyLower.includes(val)) {
              correctBlanks++;
            } else {
              wrongDetails.push(`Vị trí ${idx + 1}: điền "${String(rawVal).trim()}" chưa khớp từ khóa đúng`);
            }
          }
        }

        const blankCount = Math.max(1, expectedAnswers.length || filledEntries.length);
        const ratio = Math.min(1, correctBlanks / blankCount);
        const earned = maxScorePerExercise * ratio;
        totalScore += earned;
        const isCorrect = correctBlanks >= blankCount;
        const isPartial = !isCorrect && correctBlanks > 0;
        if (isCorrect) correctCount++;
        else if (isPartial) partialCount++;
        else incorrectCount++;
        answers[ex.id] = filledEntries
          .sort((a, b) => Number(a[0]) - Number(b[0]))
          .map(([idx, val]) => `Vị trí ${Number(idx) + 1}: ${String(val).trim()}`)
          .join(', ');
        detailedResults[ex.id] = {
          ...metaFields,
          isCorrect,
          isPartial,
          status: isCorrect ? 'correct' : isPartial ? 'partial' : 'incorrect',
          userAnswer: answers[ex.id],
          correctAnswer: expectedDisplay,
          studentItems: filledEntries.sort((a, b) => Number(a[0]) - Number(b[0])).map(([, v]) => String(v).trim()),
          expectedItems: rawExpected.map((v) => String(v).trim()),
          ...(wrongDetails.length > 0 ? { wrongDetails } : {}),
          scoreEarned: round1(earned),
          maxScore: exMaxRounded,
          details: `Điền đúng ${correctBlanks}/${blankCount} từ khóa.`,
        };
      }
    } else if (ex.type === 'ordering') {
      const studentText = String(raw.text?.[ex.id] ?? legacy[ex.id] ?? '').trim();
      const studentSeq = parseOrderingSequence(studentText);
      const expectedSeq =
        parseOrderingSequence(String(ex.teacherAnswerKey || '')) ||
        (Array.isArray(ex.orderingItems) && ex.orderingItems.length >= 2
          ? ex.orderingItems.map((_, i) => i + 1)
          : null);

      if (!studentText || studentText === '(Chưa ghi câu trả lời)') {
        unansweredCount++;
        answers[ex.id] = '(Chưa sắp xếp thứ tự)';
        detailedResults[ex.id] = {
          ...metaFields,
          isCorrect: false,
          status: 'unanswered',
          userAnswer: '(Chưa sắp xếp thứ tự)',
          correctAnswer: expectedSeq ? expectedSeq.join(' → ') : ex.teacherAnswerKey || '',
          scoreEarned: 0,
          maxScore: exMaxRounded,
          details: 'Chưa nhập thứ tự các bước.',
        };
      } else if (studentSeq && expectedSeq && studentSeq.length === expectedSeq.length) {
        const rightPositions = studentSeq.filter((num, idx) => num === expectedSeq[idx]).length;
        const isExact = rightPositions === expectedSeq.length;
        const isPartial = !isExact && rightPositions > 0;
        const earned = isExact ? maxScorePerExercise : maxScorePerExercise * (rightPositions / expectedSeq.length);
        totalScore += earned;
        if (isExact) correctCount++;
        else if (isPartial) partialCount++;
        else incorrectCount++;
        const wrongDetails = studentSeq
          .map((num, idx) => (num !== expectedSeq[idx] ? `Vị trí ${idx + 1}: chọn bước ${num}, đúng là bước ${expectedSeq[idx]}` : null))
          .filter((x): x is string => Boolean(x));
        answers[ex.id] = studentText;
        detailedResults[ex.id] = {
          ...metaFields,
          isCorrect: isExact,
          isPartial,
          status: isExact ? 'correct' : isPartial ? 'partial' : 'incorrect',
          userAnswer: studentSeq.join(' → '),
          correctAnswer: expectedSeq.join(' → '),
          studentItems: studentSeq.map(String),
          expectedItems: expectedSeq.map(String),
          ...(wrongDetails.length > 0 ? { wrongDetails } : {}),
          scoreEarned: round1(earned),
          maxScore: exMaxRounded,
          details: isExact
            ? `Chính xác thứ tự: ${expectedSeq.join(' → ')}`
            : `Đúng ${rightPositions}/${expectedSeq.length} vị trí. Thứ tự chuẩn: ${expectedSeq.join(' → ')}`,
        };
      } else {
        manualPendingCount++;
        answers[ex.id] = studentText;
        detailedResults[ex.id] = {
          ...metaFields,
          isCorrect: undefined,
          status: 'pending_manual',
          userAnswer: studentText,
          correctAnswer: expectedSeq ? expectedSeq.join(' → ') : ex.teacherAnswerKey || '',
          scoreEarned: 0,
          maxScore: exMaxRounded,
          details: 'Câu hỏi sắp xếp thứ tự dạng tự nhập: chờ Thầy/Cô đối chiếu và chấm điểm.',
        };
      }
    } else if (ex.type === 'practice_task') {
      const checked = Array.isArray(raw.practiceChecks?.[ex.id]) ? raw.practiceChecks![ex.id] : [];
      const note = String(raw.text?.[ex.id] ?? '').trim();
      const fallbackText = legacy[ex.id] ? String(legacy[ex.id]).trim() : '';
      const stepsCount =
        (Array.isArray(ex.practiceSteps) && ex.practiceSteps.length) ||
        (Array.isArray(ex.practiceTaskDetails?.steps) && ex.practiceTaskDetails!.steps.length) ||
        0;

      const isBlank = checked.length === 0 && !note && (!fallbackText || fallbackText.includes('(Không có ghi chú)'));
      if (isBlank) {
        unansweredCount++;
      }
      manualPendingCount++;
      answers[ex.id] =
        checked.length > 0 || note
          ? `Học sinh tự đánh dấu hoàn thành ${checked.length}/${stepsCount || checked.length} bước thực hành. Ghi chú: ${note || '(Không có ghi chú)'}`
          : fallbackText || 'Học sinh chưa đánh dấu hoàn thành bước thực hành.';
      detailedResults[ex.id] = {
        ...metaFields,
        isCorrect: undefined,
        status: isBlank ? 'unanswered' : 'pending_manual',
        userAnswer: answers[ex.id],
        correctAnswer: ex.teacherAnswerKey || ex.rubric || '',
        scoreEarned: 0,
        maxScore: exMaxRounded,
        details: 'Bài thực hành máy tính: đã lưu bài nộp, chờ Thầy/Cô kiểm tra thao tác tại phòng máy.',
      };
    } else {
      const studentText = String(raw.text?.[ex.id] ?? legacy[ex.id] ?? '').trim();
      const isBlank = !studentText || studentText === '(Chưa ghi câu trả lời)';
      if (isBlank) {
        unansweredCount++;
        answers[ex.id] = '(Chưa ghi câu trả lời)';
      } else {
        answers[ex.id] = studentText;
      }
      manualPendingCount++;
      detailedResults[ex.id] = {
        ...metaFields,
        isCorrect: undefined,
        status: isBlank ? 'unanswered' : 'pending_manual',
        userAnswer: answers[ex.id],
        correctAnswer: ex.teacherAnswerKey || ex.rubric || '',
        scoreEarned: 0,
        maxScore: exMaxRounded,
        details: 'Câu hỏi tự luận/vận dụng: đã lưu bài làm, chờ Thầy/Cô đánh giá và cho điểm.',
      };
    }

    const r = detailedResults[ex.id];
    exerciseScores[ex.id] = {
      title: ex.title,
      score: r.scoreEarned,
      maxScore: r.maxScore,
      ...(r.isCorrect !== undefined ? { isCorrect: r.isCorrect } : {}),
      details: r.details,
    };
  }

  const finalScore = Math.min(10, Math.max(0, round1(totalScore)));
  const autoMax = round1(Math.max(0, 10 - manualPendingCount * maxScorePerExercise));
  const stars: 1 | 2 | 3 = finalScore >= 8.5 ? 3 : finalScore >= 7.0 ? 2 : 1;
  const status: 'Chờ chấm thực hành' | 'Đã đánh giá' =
    manualPendingCount > 0 ? 'Chờ chấm thực hành' : 'Đã đánh giá';

  const teacherComment =
    manualPendingCount > 0
      ? `Đã chấm tự động phần câu hỏi có đáp án (${finalScore}/${autoMax > 0 ? autoMax : 10} điểm). Còn ${manualPendingCount} câu thực hành/tự luận đang chờ Thầy/Cô đánh giá.`
      : finalScore >= 9.0
      ? 'Em hoàn thành bài rất xuất sắc, hiểu bài sâu sắc và trả lời chuẩn xác. Khen ngợi em!'
      : finalScore >= 7.5
      ? 'Bài làm tốt, nắm vững kiến thức trọng tâm bài học. Em tiếp tục phát huy nhé!'
      : 'Em đã hoàn thành bài nộp. Cần ôn kỹ hơn các kiến thức trọng tâm của bài học!';

  return {
    answers,
    exerciseScores,
    detailedResults,
    score: finalScore,
    provisionalScore: finalScore,
    autoGradedScore: finalScore,
    officialScore: manualPendingCount === 0 ? finalScore : undefined,
    manualPendingCount,
    correctCount,
    incorrectCount,
    partialCount,
    unansweredCount,
    stars,
    status,
    teacherComment,
  };
}

function getGameBucketTotal(game: Partial<GameItem>): number {
  switch (game.gameType) {
    case 'memory_card':
      return Array.isArray(game.memoryPairs) ? game.memoryPairs.length : 0;
    case 'matching':
      return Array.isArray(game.matchingPairs) ? game.matchingPairs.length : 0;
    case 'crossword':
      return Array.isArray(game.crosswordItems) ? game.crosswordItems.length : 0;
    default:
      if (Array.isArray(game.questions) && game.questions.length > 0) {
        return game.questions.length;
      }
      if (Array.isArray(game.sequenceItems) && game.sequenceItems.length > 0) {
        return game.sequenceItems.length;
      }
      return 0;
  }
}

/**
 * Verifies & bounds a game session against the authoritative stored GameItem.
 * Prevents forged scores or out-of-range counts on POST /api/games/:id/sessions.
 */
export function verifyGameSessionOnServer(
  game: GameItem,
  incoming: Partial<StudentGameSession>
): {
  score: number;
  correctCount: number;
  incorrectCount: number;
  partialCount: number;
  unansweredCount: number;
  totalQuestions: number;
  maxStreak: number;
  timeSpentSeconds: number;
  totalMoves?: number;
  answers: StudentGameSession['answers'];
} {
  const authoritativeTotal = Math.max(1, getGameBucketTotal(game) || Number(incoming.totalQuestions) || 1);
  const rawAnswers = Array.isArray(incoming.answers) ? incoming.answers.slice(0, 100) : [];

  let verifiedCorrect = 0;
  let verifiedWrong = 0;
  let verifiedPartial = 0;
  const quizQuestions = Array.isArray(game.questions) ? game.questions : [];
  const isQuizType =
    game.gameType !== 'memory_card' &&
    game.gameType !== 'matching' &&
    game.gameType !== 'crossword' &&
    quizQuestions.length > 0;

  let sanitizedAnswers = rawAnswers;
  if (isQuizType && rawAnswers.length > 0) {
    const qMap = new Map(quizQuestions.map((q) => [q.id, q]));
    sanitizedAnswers = rawAnswers.map((a) => {
      const q = qMap.get(a.questionId);
      if (!q) return a;
      const expectedIdx = typeof q.correctAnswerIndex === 'number' ? q.correctAnswerIndex : -1;
      const expectedText = expectedIdx >= 0 ? q.options?.[expectedIdx] : undefined;
      const hasComparableOption =
        typeof a.selectedOption === 'number' ||
        (typeof a.selectedAnswer === 'string' && a.selectedAnswer.trim().length > 0);
      let isCorrect = Boolean(a.isCorrect);
      if (hasComparableOption && typeof a.selectedOption === 'number' && expectedIdx >= 0) {
        isCorrect = a.selectedOption === expectedIdx;
      } else if (expectedText && typeof a.selectedAnswer === 'string') {
        const cleanSel = normalizeText(a.selectedAnswer).replace(/^[a-d][\.\:\)]\s*/i, '');
        const cleanExp = normalizeText(expectedText).replace(/^[a-d][\.\:\)]\s*/i, '');
        if (cleanSel && cleanExp) isCorrect = cleanSel === cleanExp;
      }
      if (isCorrect) verifiedCorrect++;
      else if (a.isPartial) verifiedPartial++;
      else verifiedWrong++;
      return {
        ...a,
        isCorrect,
        ...(q.explanation && !a.explanation ? { explanation: q.explanation.slice(0, 600) } : {}),
        ...(q.sourceCitation && !a.sourceCitation ? { sourceCitation: q.sourceCitation.slice(0, 300) } : {}),
        ...(q.knowledgeId && !a.knowledgeId ? { knowledgeId: q.knowledgeId.slice(0, 128) } : {}),
      };
    });
  } else if (rawAnswers.length > 0) {
    for (const a of rawAnswers) {
      if (a && a.isCorrect) verifiedCorrect++;
      else if (a && a.isPartial) verifiedPartial++;
      else verifiedWrong++;
    }
  } else {
    verifiedCorrect = Math.min(authoritativeTotal, Math.max(0, Math.round(Number(incoming.correctCount) || 0)));
    verifiedWrong = Math.max(0, authoritativeTotal - verifiedCorrect);
  }

  const boundedCorrect = Math.min(authoritativeTotal, Math.max(0, verifiedCorrect));
  const boundedPartial = Math.min(Math.max(0, authoritativeTotal - boundedCorrect), Math.max(0, verifiedPartial));
  const boundedAnswered = Math.min(
    authoritativeTotal,
    Math.max(boundedCorrect + boundedPartial, boundedCorrect + boundedPartial + verifiedWrong)
  );
  const boundedIncorrect = Math.max(0, boundedAnswered - boundedCorrect - boundedPartial);
  const boundedUnanswered = Math.max(0, authoritativeTotal - boundedAnswered);

  // Realistic upper bound: max 250 pts/item + streak/time bonus cap
  const maxReasonableScore = authoritativeTotal * 300;
  const rawScore = Math.max(0, Math.round(Number(incoming.score) || 0));
  const boundedScore = boundedCorrect === 0 && boundedPartial === 0 ? 0 : Math.min(maxReasonableScore, rawScore);

  const timeSpentSeconds = Math.min(86400, Math.max(0, Math.round(Number(incoming.timeSpentSeconds) || 0)));
  const maxStreak = Math.min(boundedCorrect, Math.max(0, Math.round(Number(incoming.maxStreak) || 0)));
  const totalMoves =
    typeof incoming.totalMoves === 'number'
      ? Math.min(1000, Math.max(0, Math.round(incoming.totalMoves)))
      : undefined;

  return {
    score: boundedScore,
    correctCount: boundedCorrect,
    incorrectCount: boundedIncorrect,
    partialCount: boundedPartial,
    unansweredCount: boundedUnanswered,
    totalQuestions: authoritativeTotal,
    maxStreak,
    timeSpentSeconds,
    ...(totalMoves !== undefined ? { totalMoves } : {}),
    answers: sanitizedAnswers,
  };
}

export function isDuplicateWorksheetSubmission(
  existing: Partial<StudentWorksheetSubmission>,
  candidate: Partial<StudentWorksheetSubmission>,
  windowMs = 60_000
): boolean {
  if (!existing || !candidate) return false;
  if (existing.id && candidate.id && existing.id === candidate.id) return true;
  if (
    existing.idempotencyKey &&
    candidate.idempotencyKey &&
    existing.idempotencyKey === candidate.idempotencyKey
  ) {
    return true;
  }
  const sameStudent =
    normalizeText(existing.studentName) === normalizeText(candidate.studentName) &&
    normalizeText(existing.className) === normalizeText(candidate.className) &&
    normalizeText(existing.computerNumber) === normalizeText(candidate.computerNumber);
  if (!sameStudent) return false;
  const t1 = Date.parse(existing.submittedAt || '');
  const t2 = Date.parse(candidate.submittedAt || '');
  if (Number.isFinite(t1) && Number.isFinite(t2) && Math.abs(t2 - t1) <= windowMs) {
    return JSON.stringify(existing.answers || {}) === JSON.stringify(candidate.answers || {});
  }
  return false;
}

/** Count exercises with a recorded response, including incorrect/partial answers.
 * Same unanswered definition as the submitted results; no persistence or AI calls.
 */
export function calculateWorksheetProgress(
  worksheet: Pick<Worksheet, 'exercises' | 'lessonTitle'>,
  raw: StructuredWorksheetRawAnswers
): number {
  const total = worksheet.exercises.length;
  if (!total) return 0;
  const { unansweredCount } = gradeWorksheetSubmission(worksheet, raw);
  return Math.max(0, Math.min(100, Math.round((total - unansweredCount) * 100 / total)));
}
