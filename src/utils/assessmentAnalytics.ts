import type {
  GameItem,
  QuestionSnapshot,
  StudentGameAnswerRecord,
  StudentGameSession,
  StudentWorksheetSubmission,
  WorksheetExercise,
} from '../types';
import { normalizeClassName } from './classUtils';
import { getWorksheetEffectiveScore, normalizeStudentKey } from './assessmentUtils';

export type QuestionOutcomeStatus =
  | 'correct'
  | 'incorrect'
  | 'partial'
  | 'unanswered'
  | 'pending_manual'
  | 'insufficient_data';

export interface NormalizedAssessmentQuestion {
  index: number;
  id: string;
  title: string;
  itemType: string;
  itemTypeLabel: string;
  prompt: string;
  illustration?: string;
  studentAnswer: string;
  correctAnswer: string;
  status: QuestionOutcomeStatus;
  scoreEarned: number | null;
  maxScore: number | null;
  errorLocation: string;
  explanation: string;
  teacherCoaching: string;
  practiceSuggestion: string;
  wrongDetails: string[];
  expectedItems: string[];
  studentItems: string[];
  knowledgeKey: string;
  knowledgeLabel: string;
  sourceCitation?: string;
  timeSeconds?: number;
  attemptCount?: number;
  clue?: string;
  hint?: string;
  rubric?: string;
  teacherNote?: string;
}

export interface StatusMeta {
  label: string;
  shortLabel: string;
  symbol: string;
  cellClass: string;
  badgeClass: string;
}

export const STATUS_META_MAP: Record<QuestionOutcomeStatus, StatusMeta> = {
  correct: {
    label: 'Đúng',
    shortLabel: 'Đúng',
    symbol: '✓',
    cellClass: 'bg-emerald-500 text-white border-emerald-600 hover:bg-emerald-600',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  incorrect: {
    label: 'Sai',
    shortLabel: 'Sai',
    symbol: '✗',
    cellClass: 'bg-rose-500 text-white border-rose-600 hover:bg-rose-600',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  partial: {
    label: 'Đúng một phần',
    shortLabel: 'Một phần',
    symbol: '◐',
    cellClass: 'bg-orange-400 text-white border-orange-500 hover:bg-orange-500',
    badgeClass: 'bg-orange-50 text-orange-800 border-orange-200',
  },
  unanswered: {
    label: 'Bỏ trống',
    shortLabel: 'Trống',
    symbol: '○',
    cellClass: 'bg-slate-200 text-slate-600 border-slate-300 hover:bg-slate-300',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
  },
  pending_manual: {
    label: 'Chờ giáo viên chấm',
    shortLabel: 'Chờ chấm',
    symbol: '⏳',
    cellClass: 'bg-amber-300 text-amber-950 border-amber-400 hover:bg-amber-400',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-300',
  },
  insufficient_data: {
    label: 'Chưa đủ dữ liệu',
    shortLabel: 'Thiếu DL',
    symbol: '?',
    cellClass: 'bg-slate-100 text-slate-500 border-dashed border-slate-300 hover:bg-slate-200',
    badgeClass: 'bg-slate-50 text-slate-600 border-dashed border-slate-300',
  },
};

export interface StudentMetaForAnalytics {
  recordId: string;
  studentKey: string;
  studentName: string;
  className: string;
  computerNumber: string;
  lessonTitle: string;
  itemTitle: string;
  timestamp: string;
}

export interface MatrixColumnDef {
  colIndex: number;
  label: string; // "Câu 1", "Câu 2"...
  questionIds: string[];
  samplePrompt: string;
  correctCount: number;
  incorrectCount: number;
  partialCount: number;
  unansweredCount: number;
  pendingCount: number;
  insufficientCount: number;
}

export interface MatrixCell {
  colIndex: number;
  question: NormalizedAssessmentQuestion | null;
  status: QuestionOutcomeStatus | null;
}

export interface MatrixRow {
  meta: StudentMetaForAnalytics;
  questions: NormalizedAssessmentQuestion[];
  cells: MatrixCell[];
  correctCount: number;
  incorrectCount: number;
  partialCount: number;
  unansweredCount: number;
  pendingCount: number;
  accuracyPercent: number | null;
}

export interface ResultMatrixData {
  columns: MatrixColumnDef[];
  rows: MatrixRow[];
  totalQuestions: number;
}

export interface HardQuestionStat {
  questionKey: string;
  label: string;
  prompt: string;
  itemTypeLabel: string;
  knowledgeLabel: string;
  totalSeen: number;
  wrongCount: number;
  partialCount: number;
  unansweredCount: number;
  correctCount: number;
  errorRate: number; // % (wrong + partial + unanswered) / evaluated
  affectedStudents: Array<{ studentKey: string; studentName: string; className: string; computerNumber: string }>;
  reviewActivity: string;
  sampleWrongDetail?: string;
}

export interface WeakKnowledgeGroup {
  knowledgeKey: string;
  knowledgeLabel: string;
  questionCount: number;
  totalAttempts: number;
  issueCount: number;
  errorRate: number;
  affectedStudents: Array<{ studentKey: string; studentName: string; className: string; computerNumber: string }>;
  reviewActivity: string;
}

export interface WeakKnowledgeReport {
  totalRecordsAnalyzed: number;
  distinctStudentsAnalyzed: number;
  hasSufficientData: boolean;
  hardestQuestions: HardQuestionStat[];
  weakKnowledgeAreas: WeakKnowledgeGroup[];
  overallSummary: string;
}

export interface AttemptComparisonResult {
  olderId: string;
  newerId: string;
  olderTimestamp: string;
  newerTimestamp: string;
  olderScore: number | null;
  newerScore: number | null;
  scoreDelta: number | null;
  olderAccuracy: number | null;
  newerAccuracy: number | null;
  accuracyDelta: number | null;
  fixedQuestions: Array<{ index: number; title: string; olderStatus: QuestionOutcomeStatus; newerStatus: QuestionOutcomeStatus }>;
  stillWrongQuestions: Array<{ index: number; title: string; olderStatus: QuestionOutcomeStatus; newerStatus: QuestionOutcomeStatus }>;
  regressedQuestions: Array<{ index: number; title: string; olderStatus: QuestionOutcomeStatus; newerStatus: QuestionOutcomeStatus }>;
}

const ITEM_TYPE_LABELS: Record<string, string> = {
  multiple_choice: 'Trắc nghiệm',
  mcq: 'Trắc nghiệm',
  true_false: 'Đúng / Sai',
  fill_in_blank: 'Điền khuyết',
  matching: 'Nối cột',
  ordering: 'Sắp xếp thứ tự',
  sequence: 'Sắp xếp quy trình',
  drag_drop: 'Kéo thả phân loại',
  crossword: 'Ô chữ',
  memory_card: 'Lật thẻ ghép đôi',
  practice_task: 'Thực hành phòng máy',
  reflection: 'Tự luận / Vận dụng',
  short_answer: 'Trả lời ngắn',
  quiz_speed: 'Trắc nghiệm nhanh',
  scenario_choice: 'Tình huống',
  spot_error: 'Tìm lỗi sai',
  mini_quiz: 'Kiểm tra nhanh',
};

export function getItemTypeLabel(rawType?: string): string {
  if (!rawType) return 'Câu hỏi';
  return ITEM_TYPE_LABELS[rawType] || rawType;
}

function isBlankAnswerText(raw?: string | null): boolean {
  if (!raw) return true;
  const s = String(raw).trim().toLowerCase();
  if (!s) return true;
  return (
    s.includes('(chưa chọn)') ||
    s.includes('(chưa nối cột)') ||
    s.includes('(chưa điền)') ||
    s.includes('(chưa sắp xếp') ||
    s.includes('(chưa ghi câu trả lời)') ||
    s.includes('chưa đánh dấu hoàn thành') ||
    s === '(hết thời gian)' ||
    s === '(bỏ trống)'
  );
}

function cleanWorksheetAnswerText(raw?: string | null): string {
  if (!raw) return '';
  return String(raw)
    .replace(/^Đáp án đã chọn:\s*/i, '')
    .replace(/^Lựa chọn:\s*/i, '')
    .trim();
}

function expandChoice(label: string, options?: string[]): string {
  const m = label.trim().match(/^(?:Đáp án(?: đúng)?[: ]+)?([A-D])(?:[.)])?$/i);
  if (!m || !Array.isArray(options)) return label;
  const letter = m[1].toUpperCase();
  const option = options[letter.charCodeAt(0) - 65];
  return option ? `${letter}. ${option}` : label;
}

function explanationFromKey(key?: string): string {
  const clean = String(key || '').trim();
  // A bare option/boolean is an answer, not an explanation.
  if (!clean || /^(?:đáp án(?: đúng)?(?: là)?[:\s]*)?(?:[A-D]|đúng|sai|true|false)[.!]?$/i.test(clean)) return '';
  return clean;
}

function buildReviewActivityByType(itemType: string, knowledgeLabel: string): string {
  const topic = knowledgeLabel && knowledgeLabel !== 'Chưa gắn mã kiến thức' ? `"${knowledgeLabel}"` : 'nội dung câu hỏi này';
  switch (itemType) {
    case 'matching':
    case 'memory_card':
      return `Cho học sinh ghép cặp nhanh trên màn chiếu/thẻ giấy về ${topic} trước khi thao tác lại trên máy.`;
    case 'ordering':
    case 'sequence':
      return `Yêu cầu học sinh đánh số thứ tự từng bước thực hành cho ${topic}, sau đó thao tác chậm lại từng bước trên máy tính.`;
    case 'fill_in_blank':
    case 'crossword':
      return `Ôn lại thuật ngữ và từ khóa chính của ${topic} bằng ví dụ trực quan, nhấn mạnh đúng chính tả từ khóa.`;
    case 'drag_drop':
      return `Hướng dẫn học sinh phân loại lại các nhóm đối tượng liên quan đến ${topic} kèm ví dụ đúng/sai rõ ràng.`;
    case 'true_false':
      return `Phân tích trực tiếp vì sao phát biểu về ${topic} là Đúng hoặc Sai dựa trên kiến thức sách giáo khoa.`;
    case 'practice_task':
    case 'reflection':
    case 'short_answer':
      return `Quan sát trực tiếp thao tác tại máy tính của học sinh và đối chiếu tiêu chí chấm cho ${topic}.`;
    default:
      return `Giải thích ngắn gọn đáp án đúng cho ${topic} trên màn hình lớn và cho học sinh tự chọn lại phương án đúng.`;
  }
}

function buildPracticeSuggestion(itemType: string, status: QuestionOutcomeStatus, prompt: string): string {
  if (status === 'correct') {
    return 'Em đã làm đúng câu này. Có thể giao thêm câu hỏi vận dụng tương tự để củng cố.';
  }
  if (status === 'pending_manual') {
    return 'Giáo viên quan sát sản phẩm/thao tác thực tế tại phòng máy, chấm điểm theo tiêu chí và ghi nhận xét ngắn gọn.';
  }
  if (status === 'insufficient_data') {
    return 'Bản nộp cũ chưa lưu đủ chi tiết câu trả lời để phân tích tự động; giáo viên trao đổi trực tiếp nếu cần.';
  }
  if (status === 'unanswered') {
    return 'Nhắc học sinh kiểm tra lại toàn bộ phiếu/trò chơi để không bỏ sót câu trước khi nhấn nộp bài.';
  }
  const shortTopic = prompt ? `liên quan đến "${prompt.slice(0, 70)}${prompt.length > 70 ? '...' : ''}"` : 'tương tự';
  switch (itemType) {
    case 'memory_card':
      return `Cho em chơi lại cặp thẻ bị nhầm ${shortTopic}, đọc to tên và công dụng của mỗi thẻ trước khi lật.`;
    case 'matching':
      return `Yêu cầu em nối lại từng cặp ${shortTopic} theo từng vế một, kiểm tra ý nghĩa sau mỗi lần nối.`;
    case 'ordering':
    case 'sequence':
      return `Cho em sắp xếp lại các bước ${shortTopic} và giải thích bước nào cần làm trước, bước nào làm sau.`;
    case 'fill_in_blank':
    case 'crossword':
      return `Luyện gõ và nhớ từ khóa chính xác ${shortTopic} với gợi ý ngắn từ giáo viên.`;
    default:
      return `Cho em thử làm lại 1–2 câu ${shortTopic} để tự sửa chỗ nhầm lẫn.`;
  }
}

function buildTeacherCoaching(params: {
  status: QuestionOutcomeStatus;
  itemType: string;
  studentAnswer: string;
  correctAnswer: string;
  wrongDetails: string[];
}): string {
  const { status, studentAnswer, correctAnswer, wrongDetails } = params;
  if (status === 'correct') {
    return 'Học sinh trả lời đúng so với đáp án.';
  }
  if (status === 'pending_manual') {
    return 'Chờ giáo viên đối chiếu bài làm/thao tác thực tế với tiêu chí chấm.';
  }
  if (status === 'insufficient_data') {
    return 'Chưa đủ dữ liệu lưu trữ của bản nộp cũ để đưa ra gợi ý cụ thể.';
  }
  if (status === 'unanswered') {
    return `Học sinh chưa đưa ra câu trả lời${correctAnswer ? `. Hướng dẫn em xem lại yêu cầu và đáp án đúng: ${correctAnswer}` : ''}.`;
  }
  if (wrongDetails.length > 0) {
    return `Cần chỉ rõ chỗ lệch cho học sinh: ${wrongDetails.slice(0, 2).join('; ').replace(/[.!?]+$/, '')}.`;
  }
  if (studentAnswer && correctAnswer) {
    return `Đối chiếu trực tiếp câu trả lời của em ("${studentAnswer}") với đáp án đúng ("${correctAnswer}") và giải thích điểm khác biệt.`;
  }
  return 'Cùng học sinh đọc lại đề bài và đối chiếu với đáp án đúng trong sách/tài liệu nguồn.';
}

function deriveKnowledgeMeta(params: {
  knowledgeCode?: string;
  knowledgeId?: string;
  themeId?: string;
  title?: string;
  prompt?: string;
}): { knowledgeKey: string; knowledgeLabel: string } {
  if (params.knowledgeCode && params.knowledgeCode.trim()) {
    const clean = params.knowledgeCode.trim();
    return { knowledgeKey: `code:${clean.toLowerCase()}`, knowledgeLabel: clean };
  }
  if (params.knowledgeId && params.knowledgeId.trim()) {
    const clean = params.knowledgeId.trim();
    return { knowledgeKey: `kid:${clean.toLowerCase()}`, knowledgeLabel: clean };
  }
  if (params.themeId && params.themeId.trim()) {
    const clean = params.themeId.trim();
    return { knowledgeKey: `theme:${clean.toLowerCase()}`, knowledgeLabel: clean };
  }
  const fallback = (params.title || params.prompt || '').trim();
  if (fallback) {
    const shortLabel = fallback.length > 52 ? `${fallback.slice(0, 52)}...` : fallback;
    return { knowledgeKey: `q:${shortLabel.toLowerCase()}`, knowledgeLabel: shortLabel };
  }
  return { knowledgeKey: 'unknown', knowledgeLabel: 'Chưa gắn mã kiến thức' };
}

function mapWorksheetStatus(params: {
  savedStatus?: string;
  isCorrect?: boolean;
  isPartial?: boolean;
  isAnswered: boolean;
  type: string;
  scoreEarned: number | null;
  maxScore: number | null;
  hasAnyDetail: boolean;
}): QuestionOutcomeStatus {
  const { savedStatus, isCorrect, isPartial, isAnswered, type, scoreEarned, maxScore, hasAnyDetail } = params;
  if (
    savedStatus === 'correct' ||
    savedStatus === 'incorrect' ||
    savedStatus === 'partial' ||
    savedStatus === 'unanswered' ||
    savedStatus === 'pending_manual' ||
    savedStatus === 'insufficient_data'
  ) {
    return savedStatus;
  }
  if (isPartial === true) return 'partial';
  if (isCorrect === true) return 'correct';
  if (isCorrect === false) return isAnswered ? 'incorrect' : 'unanswered';
  if (!isAnswered && !hasAnyDetail) return 'insufficient_data';
  if (!isAnswered && hasAnyDetail) return 'unanswered';
  if (type === 'practice_task' || type === 'reflection' || type === 'short_answer') {
    return isAnswered ? 'pending_manual' : 'unanswered';
  }
  if (scoreEarned !== null && maxScore !== null && maxScore > 0) {
    if (scoreEarned >= maxScore - 0.05) return 'correct';
    if (scoreEarned > 0) return 'partial';
    return isAnswered ? 'incorrect' : 'unanswered';
  }
  if (!hasAnyDetail) return 'insufficient_data';
  return isAnswered ? 'pending_manual' : 'unanswered';
}

/**
 * Deterministic analyzer for a worksheet submission (0 Gemini calls).
 * Priority order:
 *   1. Immutable `questionSnapshots` stored at submission time
 *   2. `fallbackExercises` (only passed by caller when ID matches the live worksheet)
 *   3. Stored `detailedResults` / `exerciseScores` / `answers`
 */
export function analyzeWorksheetSubmission(
  sub: StudentWorksheetSubmission,
  fallbackExercises?: WorksheetExercise[]
): NormalizedAssessmentQuestion[] {
  const snapshots: Record<string, QuestionSnapshot> = sub.questionSnapshots || {};
  const detailed = sub.detailedResults || {};
  const exerciseScores = sub.exerciseScores || {};
  const answers = sub.answers || {};
  const notes = sub.questionNotes || {};

  const fallbackMap = new Map<string, WorksheetExercise>();
  if (Array.isArray(fallbackExercises)) {
    for (const ex of fallbackExercises) {
      if (ex?.id) fallbackMap.set(ex.id, ex);
    }
  }

  const savedIds = Array.from(new Set([
    ...Object.keys(snapshots), ...Object.keys(detailed), ...Object.keys(exerciseScores), ...Object.keys(answers),
  ]));
  const originalIds = Array.isArray(fallbackExercises) ? fallbackExercises.map(e => e.id).filter(Boolean) : [];
  const validSavedOrder = savedIds.length > 0 && savedIds.every(id => Number.isInteger(snapshots[id]?.orderIndex) && snapshots[id].orderIndex! >= 0) &&
    new Set(savedIds.map(id => snapshots[id].orderIndex)).size === savedIds.length;
  const matchesOriginal = originalIds.length === savedIds.length && originalIds.every(id => savedIds.includes(id));
  // Firestore maps do not preserve insertion order. Use the saved position
  // first; for legacy snapshots, use the exact matching worksheet order.
  const orderedIds = validSavedOrder
    ? [...savedIds].sort((a,b) => snapshots[a].orderIndex! - snapshots[b].orderIndex!)
    : matchesOriginal
      ? originalIds
      : savedIds.length ? savedIds : originalIds;

  if (orderedIds.length === 0) {
    return [];
  }

  return orderedIds.map((id, idx) => {
    const snap = snapshots[id];
    const ex = fallbackMap.get(id);
    const det = detailed[id];
    const sc = exerciseScores[id];

    const itemType = String(det?.type || snap?.type || ex?.type || 'multiple_choice');
    const title = snap?.title || ex?.title || sc?.title || `Câu ${idx + 1}`;
    const prompt =
      snap?.prompt ||
      ex?.questionText ||
      ex?.content ||
      ex?.instruction ||
      '';
    const rawAns = det?.userAnswer ?? answers[id] ?? '';
    let cleanedAns = cleanWorksheetAnswerText(String(rawAns || ''));
    const isAnswered = !isBlankAnswerText(rawAns) && cleanedAns.length > 0;

    let correctAnswer = String(
      det?.correctAnswer ||
        snap?.teacherAnswerKey ||
        ex?.teacherAnswerKey ||
        (snap?.correctOption ? `Đáp án ${snap.correctOption}` : '') ||
        (ex?.correctOption ? `Đáp án ${ex.correctOption}` : '') ||
        (typeof snap?.isTrueStatement === 'boolean' ? (snap.isTrueStatement ? 'Đúng' : 'Sai') : '') ||
        (typeof ex?.isTrueStatement === 'boolean' ? (ex.isTrueStatement ? 'Đúng' : 'Sai') : '') ||
        ''
    ).trim();

    if (itemType === 'multiple_choice') {
      const options = snap?.options || (!snap ? ex?.options : undefined);
      cleanedAns = expandChoice(cleanedAns, options);
      correctAnswer = expandChoice(correctAnswer, options);
    }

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
          : typeof snap?.scoreValue === 'number'
            ? snap.scoreValue
            : typeof ex?.scoreValue === 'number'
              ? ex.scoreValue
              : null;

    const hasAnyDetail = Boolean(
      det || isAnswered || snap || ex || (sc && typeof sc.isCorrect === 'boolean')
    );
    const status = mapWorksheetStatus({
      savedStatus: det?.status,
      isCorrect: typeof det?.isCorrect === 'boolean' ? det.isCorrect : sc?.isCorrect,
      isPartial: det?.isPartial,
      isAnswered,
      type: itemType,
      scoreEarned,
      maxScore,
      hasAnyDetail,
    });

    let wrongDetails = Array.isArray(det?.wrongDetails) ? det.wrongDetails : [];
    if (status === 'incorrect' && (itemType === 'multiple_choice' || itemType === 'true_false') && cleanedAns && correctAnswer) {
      wrongDetails = [`Học sinh chọn “${cleanedAns}”; đáp án đúng: “${correctAnswer}”.`];
    }
    const expectedItems = Array.isArray(det?.expectedItems) ? det.expectedItems : [];
    const studentItems = Array.isArray(det?.studentItems) ? det.studentItems : [];

    const errorLocation =
      status === 'correct'
        ? 'Không có lỗi'
        : status === 'unanswered'
          ? 'Học sinh bỏ trống chưa trả lời'
          : status === 'pending_manual'
            ? 'Cần giáo viên kiểm tra thủ công / thực hành'
            : status === 'insufficient_data'
              ? 'Chưa đủ dữ liệu lưu trữ của bản nộp cũ'
              : wrongDetails.length > 0
                ? wrongDetails.join(' | ')
                : det?.details || sc?.details || 'Câu trả lời chưa khớp đáp án chuẩn';

    // Prefer immutable submission data; do not borrow an edited live answer when a snapshot exists.
    const sourceExplanation =
      det?.explanation?.trim() ||
      snap?.explanation?.trim() ||
      explanationFromKey(snap?.teacherAnswerKey) ||
      (!snap ? ex?.explanation?.trim() || explanationFromKey(ex?.teacherAnswerKey) : '') ||
      '';
    const explanation = sourceExplanation ||
      (correctAnswer ? `Đáp án đúng: ${correctAnswer}. Tài liệu lưu chưa có lời giải chi tiết; cần đối chiếu SGK.` :
        'Chưa đủ dữ liệu để giải thích câu này.');

    const { knowledgeKey, knowledgeLabel } = deriveKnowledgeMeta({
      knowledgeCode: det?.knowledgeCode || snap?.knowledgeCode || ex?.knowledgeCode,
      knowledgeId: det?.knowledgeId || snap?.knowledgeId || ex?.knowledgeId,
      themeId: snap?.themeId || ex?.themeId,
      title,
      prompt,
    });

    const illustrationRaw = snap?.illustrationSuggestion || ex?.illustrationSuggestion;
    const illustration =
      illustrationRaw && !String(illustrationRaw).startsWith('data:') ? illustrationRaw : undefined;

    return {
      index: idx + 1,
      id,
      title,
      itemType,
      itemTypeLabel: getItemTypeLabel(itemType),
      prompt: prompt || sc?.details || 'Chưa đủ dữ liệu đề bài (bản nộp cũ)',
      illustration,
      studentAnswer: isAnswered ? cleanedAns : status === 'insufficient_data' ? 'Chưa đủ dữ liệu' : '(Bỏ trống)',
      correctAnswer: correctAnswer || (status === 'insufficient_data' ? 'Chưa đủ dữ liệu' : ''),
      status,
      scoreEarned,
      maxScore,
      errorLocation,
      explanation,
      teacherCoaching: [
        buildTeacherCoaching({
          status,
          itemType,
          studentAnswer: isAnswered ? cleanedAns : '',
          correctAnswer,
          wrongDetails,
        }),
        (status === 'incorrect' || status === 'partial') && sourceExplanation
          ? `Kiến thức cần nhắc lại: ${sourceExplanation}`
          : '',
      ].filter(Boolean).join(' '),
      practiceSuggestion: buildPracticeSuggestion(itemType, status, prompt || title),
      wrongDetails,
      expectedItems,
      studentItems,
      knowledgeKey,
      knowledgeLabel,
      sourceCitation: det?.sourceCitation || snap?.sourceCitation || ex?.sourceCitation,
      rubric: snap?.rubric || ex?.rubric || ex?.teacherRubric,
      teacherNote: notes[id] || '',
    };
  });
}

function getGameFallbackSnapshotMap(game?: GameItem | null): Record<string, QuestionSnapshot> {
  const map: Record<string, QuestionSnapshot> = {};
  if (!game) return map;
  if (game.gameType === 'memory_card' && Array.isArray(game.memoryPairs)) {
    game.memoryPairs.forEach((p) => {
      if (!p?.id) return;
      map[p.id] = {
        id: p.id,
        type: 'memory_card',
        prompt: `Ghép cặp: ${p.cardA?.text || ''}`,
        teacherAnswerKey: `${p.cardA?.text || ''} ↔ ${p.cardB?.text || ''}`,
        explanation: p.explanation,
        sourceCitation: p.sourceCitation,
        knowledgeId: p.knowledgeId,
        themeId: p.themeId,
      };
    });
  } else if (game.gameType === 'matching' && Array.isArray(game.matchingPairs)) {
    game.matchingPairs.forEach((p) => {
      if (!p?.id) return;
      map[p.id] = {
        id: p.id,
        type: 'matching',
        prompt: p.leftText,
        teacherAnswerKey: p.rightText,
        explanation: p.explanation,
        sourceCitation: p.sourceCitation,
        knowledgeId: p.knowledgeId,
        themeId: p.themeId,
      };
    });
  } else if (game.gameType === 'crossword' && Array.isArray(game.crosswordItems)) {
    game.crosswordItems.forEach((w) => {
      if (!w?.id) return;
      map[w.id] = {
        id: w.id,
        type: 'crossword',
        prompt: w.clue,
        clue: w.clue,
        displayAnswer: w.displayAnswer || w.answer,
        teacherAnswerKey: w.displayAnswer || w.answer,
        explanation: w.explanation,
        sourceCitation: w.sourceCitation,
        knowledgeId: w.knowledgeId,
        themeId: w.themeId,
      };
    });
  } else if (Array.isArray(game.sequenceItems) && game.sequenceItems.length > 0 && (!game.questions || game.questions.length === 0)) {
    game.sequenceItems.forEach((t) => {
      if (!t?.id) return;
      map[t.id] = {
        id: t.id,
        type: 'sequence',
        prompt: t.prompt,
        orderingItems: t.steps,
        teacherAnswerKey: t.steps.map((s, i) => `${i + 1}. ${s}`).join(' → '),
        explanation: t.explanation,
        sourceCitation: t.sourceCitation,
        knowledgeId: t.knowledgeId,
        themeId: t.themeId,
      };
    });
  } else if (Array.isArray(game.questions)) {
    game.questions.forEach((q) => {
      if (!q?.id) return;
      map[q.id] = {
        id: q.id,
        type: game.gameType,
        prompt: q.question,
        options: q.options,
        teacherAnswerKey:
          typeof q.correctAnswerIndex === 'number' && q.options?.[q.correctAnswerIndex]
            ? q.options[q.correctAnswerIndex]
            : undefined,
        explanation: q.explanation,
        sourceCitation: q.sourceCitation,
        knowledgeId: q.knowledgeId,
        themeId: q.themeId,
      };
    });
  }
  return map;
}

/**
 * Deterministic analyzer for a game session (0 Gemini calls).
 * Surfaces exact wrong pairings/attempts for memory_card, matching, sequence, crossword, and quiz formats.
 */
export function analyzeGameSession(
  session: StudentGameSession,
  fallbackGame?: GameItem | null
): NormalizedAssessmentQuestion[] {
  const snapshots: Record<string, QuestionSnapshot> = session.questionSnapshots || {};
  const fallbackSnaps = getGameFallbackSnapshotMap(fallbackGame);
  const answers: StudentGameAnswerRecord[] = Array.isArray(session.answers) ? session.answers : [];
  const notes = session.questionNotes || {};

  const answerById = new Map<string, StudentGameAnswerRecord>();
  answers.forEach((a) => {
    if (a?.questionId && !answerById.has(a.questionId)) {
      answerById.set(a.questionId, a);
    }
  });

  const orderedIds = Array.from(
    new Set([
      ...Object.keys(snapshots),
      ...Object.keys(fallbackSnaps),
      ...answers.map((a) => a.questionId).filter(Boolean),
    ])
  );

  // Legacy session with zero per-question answers stored: honestly report insufficient data!
  if (orderedIds.length === 0) {
    const count = Math.max(0, Number(session.totalQuestions) || 0);
    if (count === 0) return [];
    return Array.from({ length: count }, (_, idx) => ({
      index: idx + 1,
      id: `legacy-q-${idx + 1}`,
      title: `Câu ${idx + 1}`,
      itemType: session.gameType || 'quiz_speed',
      itemTypeLabel: getItemTypeLabel(session.gameType),
      prompt: 'Chưa đủ dữ liệu (phiên chơi cũ chưa lưu chi tiết từng câu trả lời)',
      studentAnswer: 'Chưa đủ dữ liệu',
      correctAnswer: 'Chưa đủ dữ liệu',
      status: 'insufficient_data',
      scoreEarned: null,
      maxScore: null,
      errorLocation: 'Phiên chơi cũ không có log chi tiết từng câu.',
      explanation: 'Dữ liệu cũ được giữ nguyên an toàn; các lượt chơi mới sẽ ghi đầy đủ từng câu trả lời.',
      teacherCoaching: 'Chưa đủ dữ liệu để phân tích tự động câu hỏi này.',
      practiceSuggestion: buildPracticeSuggestion(session.gameType, 'insufficient_data', ''),
      wrongDetails: [],
      expectedItems: [],
      studentItems: [],
      knowledgeKey: 'legacy',
      knowledgeLabel: session.lessonTitle || 'Chưa gắn mã kiến thức',
      teacherNote: notes[`legacy-q-${idx + 1}`] || '',
    }));
  }

  return orderedIds.map((id, idx) => {
    const snap = snapshots[id] || fallbackSnaps[id];
    const ans = answerById.get(id);
    const itemType = ans?.itemType || snap?.type || session.gameType || 'mcq';
    const prompt = snap?.prompt || ans?.question || `Câu ${idx + 1}`;
    const correctAnswer = String(ans?.correctAnswer || snap?.teacherAnswerKey || snap?.displayAnswer || '').trim();
    const rawSelected = ans?.selectedAnswer ?? '';
    const isAnswered = Boolean(ans) && !isBlankAnswerText(rawSelected);

    let status: QuestionOutcomeStatus;
    if (!ans) {
      status = 'unanswered';
    } else if (ans.isCorrect) {
      status = 'correct';
    } else if (ans.isPartial) {
      status = 'partial';
    } else if (!isAnswered) {
      status = 'unanswered';
    } else {
      status = 'incorrect';
    }

    const wrongDetails: string[] = [];
    if (ans?.wrongAttempts && ans.wrongAttempts.length > 0) {
      wrongDetails.push(...ans.wrongAttempts);
    }
    if (ans?.studentSteps && ans?.expectedSteps) {
      ans.studentSteps.forEach((step, i) => {
        if (ans.expectedSteps && step !== ans.expectedSteps[i]) {
          wrongDetails.push(`Bước ${i + 1}: chọn "${step}" (đúng: "${ans.expectedSteps[i]}")`);
        }
      });
    }

    const studentDisplay = !ans
      ? '(Bỏ trống)'
      : !isAnswered
        ? rawSelected || '(Bỏ trống)'
        : !ans.isCorrect && ans.wrongAttempts && ans.wrongAttempts.length > 0 && (itemType === 'memory_card' || itemType === 'matching')
          ? `${ans.wrongAttempts.join('; ')} → sau đó ghép được "${ans.selectedAnswer}"`
          : ans.selectedAnswer;

    const errorLocation =
      status === 'correct'
        ? 'Không có lỗi'
        : status === 'unanswered'
          ? 'Học sinh bỏ trống hoặc hết thời gian'
          : wrongDetails.length > 0
            ? wrongDetails.join(' | ')
            : `Chọn "${studentDisplay}", đáp án đúng là "${correctAnswer}"`;

    const explanation =
      ans?.explanation ||
      snap?.explanation ||
      (correctAnswer ? `Đáp án đúng là: ${correctAnswer}.` : 'Chưa có giải thích kèm theo.');

    const { knowledgeKey, knowledgeLabel } = deriveKnowledgeMeta({
      knowledgeId: ans?.knowledgeId || snap?.knowledgeId,
      themeId: snap?.themeId,
      title: `Câu ${idx + 1}`,
      prompt,
    });

    return {
      index: idx + 1,
      id,
      title: `Câu ${idx + 1}`,
      itemType,
      itemTypeLabel: getItemTypeLabel(itemType),
      prompt,
      studentAnswer: studentDisplay,
      correctAnswer,
      status,
      scoreEarned: status === 'correct' ? 1 : status === 'partial' ? 0.5 : status === 'incorrect' || status === 'unanswered' ? 0 : null,
      maxScore: 1,
      errorLocation,
      explanation,
      teacherCoaching: buildTeacherCoaching({
        status,
        itemType,
        studentAnswer: studentDisplay,
        correctAnswer,
        wrongDetails,
      }),
      practiceSuggestion: buildPracticeSuggestion(itemType, status, prompt),
      wrongDetails,
      expectedItems: ans?.expectedSteps || snap?.orderingItems || [],
      studentItems: ans?.studentSteps || [],
      knowledgeKey,
      knowledgeLabel,
      sourceCitation: ans?.sourceCitation || snap?.sourceCitation,
      timeSeconds: ans?.timeSeconds,
      attemptCount: ans?.attemptCount,
      clue: ans?.clue || snap?.clue,
      hint: ans?.hint,
      teacherNote: notes[id] || '',
    };
  });
}

/**
 * Builds the dynamic per-question result matrix across any filtered list of submissions/sessions.
 * Never hardcodes 10 columns — always uses the real maximum question count of the filtered records!
 */
export function buildResultMatrix<T>(
  records: T[],
  analyzeFn: (record: T) => NormalizedAssessmentQuestion[],
  getMeta: (record: T) => StudentMetaForAnalytics
): ResultMatrixData {
  const analyzedList = records.map((rec) => ({
    meta: getMeta(rec),
    questions: analyzeFn(rec),
  }));

  const maxCols = analyzedList.reduce((max, item) => Math.max(max, item.questions.length), 0);

  const columns: MatrixColumnDef[] = Array.from({ length: maxCols }, (_, colIndex) => ({
    colIndex,
    label: `Câu ${colIndex + 1}`,
    questionIds: [],
    samplePrompt: '',
    correctCount: 0,
    incorrectCount: 0,
    partialCount: 0,
    unansweredCount: 0,
    pendingCount: 0,
    insufficientCount: 0,
  }));

  const rows: MatrixRow[] = analyzedList.map(({ meta, questions }) => {
    let correctCount = 0;
    let incorrectCount = 0;
    let partialCount = 0;
    let unansweredCount = 0;
    let pendingCount = 0;

    const cells: MatrixCell[] = Array.from({ length: maxCols }, (_, colIndex) => {
      const q = questions[colIndex] || null;
      if (!q) {
        return { colIndex, question: null, status: null };
      }
      const col = columns[colIndex];
      if (!col.questionIds.includes(q.id)) col.questionIds.push(q.id);
      if (!col.samplePrompt && q.prompt) col.samplePrompt = q.prompt;

      if (q.status === 'correct') {
        correctCount++;
        col.correctCount++;
      } else if (q.status === 'incorrect') {
        incorrectCount++;
        col.incorrectCount++;
      } else if (q.status === 'partial') {
        partialCount++;
        col.partialCount++;
      } else if (q.status === 'unanswered') {
        unansweredCount++;
        col.unansweredCount++;
      } else if (q.status === 'pending_manual') {
        pendingCount++;
        col.pendingCount++;
      } else {
        col.insufficientCount++;
      }
      return { colIndex, question: q, status: q.status };
    });

    const autoEvaluated = correctCount + incorrectCount + partialCount + unansweredCount;
    const accuracyPercent =
      autoEvaluated > 0
        ? Math.round(((correctCount + partialCount * 0.5) / autoEvaluated) * 100)
        : null;

    return {
      meta,
      questions,
      cells,
      correctCount,
      incorrectCount,
      partialCount,
      unansweredCount,
      pendingCount,
      accuracyPercent,
    };
  });

  return {
    columns,
    rows,
    totalQuestions: maxCols,
  };
}

/**
 * Deterministic weak-knowledge & hardest-questions report across filtered submissions/sessions.
 * Zero Gemini calls — computed strictly from actual stored answers and verified keys.
 */
export function buildWeakKnowledgeReport<T>(
  records: T[],
  analyzeFn: (record: T) => NormalizedAssessmentQuestion[],
  getMeta: (record: T) => StudentMetaForAnalytics
): WeakKnowledgeReport {
  const questionBuckets = new Map<
    string,
    {
      label: string;
      prompt: string;
      itemType: string;
      knowledgeLabel: string;
      totalSeen: number;
      wrongCount: number;
      partialCount: number;
      unansweredCount: number;
      correctCount: number;
      affectedMap: Map<string, { studentKey: string; studentName: string; className: string; computerNumber: string }>;
      sampleWrongDetail?: string;
    }
  >();

  const knowledgeBuckets = new Map<
    string,
    {
      knowledgeLabel: string;
      itemTypes: Map<string, number>;
      questionKeys: Set<string>;
      totalAttempts: number;
      issueCount: number;
      affectedMap: Map<string, { studentKey: string; studentName: string; className: string; computerNumber: string }>;
    }
  >();

  const distinctStudentSet = new Set<string>();
  let anyEvaluated = false;

  for (const rec of records) {
    const meta = getMeta(rec);
    distinctStudentSet.add(meta.studentKey);
    const questions = analyzeFn(rec);

    for (const q of questions) {
      if (q.status === 'insufficient_data' || q.status === 'pending_manual') continue;
      anyEvaluated = true;

      // Group questions by lesson + id (or id if unique)
      const qKey = `${meta.itemTitle}::${q.id}`;
      if (!questionBuckets.has(qKey)) {
        questionBuckets.set(qKey, {
          label: `${q.title} (${meta.itemTitle.slice(0, 28)}${meta.itemTitle.length > 28 ? '…' : ''})`,
          prompt: q.prompt,
          itemType: q.itemType,
          knowledgeLabel: q.knowledgeLabel,
          totalSeen: 0,
          wrongCount: 0,
          partialCount: 0,
          unansweredCount: 0,
          correctCount: 0,
          affectedMap: new Map(),
        });
      }
      const qb = questionBuckets.get(qKey)!;
      qb.totalSeen++;
      if (q.status === 'correct') qb.correctCount++;
      else if (q.status === 'incorrect') qb.wrongCount++;
      else if (q.status === 'partial') qb.partialCount++;
      else if (q.status === 'unanswered') qb.unansweredCount++;

      const isIssue = q.status === 'incorrect' || q.status === 'partial' || q.status === 'unanswered';
      if (isIssue) {
        qb.affectedMap.set(meta.studentKey, {
          studentKey: meta.studentKey,
          studentName: meta.studentName,
          className: meta.className,
          computerNumber: meta.computerNumber,
        });
        if (!qb.sampleWrongDetail && q.errorLocation && q.errorLocation !== 'Không có lỗi') {
          qb.sampleWrongDetail = q.errorLocation;
        }
      }

      if (!knowledgeBuckets.has(q.knowledgeKey)) {
        knowledgeBuckets.set(q.knowledgeKey, {
          knowledgeLabel: q.knowledgeLabel,
          itemTypes: new Map(),
          questionKeys: new Set(),
          totalAttempts: 0,
          issueCount: 0,
          affectedMap: new Map(),
        });
      }
      const kb = knowledgeBuckets.get(q.knowledgeKey)!;
      kb.questionKeys.add(qKey);
      kb.itemTypes.set(q.itemType, (kb.itemTypes.get(q.itemType) || 0) + 1);
      kb.totalAttempts++;
      if (isIssue) {
        kb.issueCount++;
        kb.affectedMap.set(meta.studentKey, {
          studentKey: meta.studentKey,
          studentName: meta.studentName,
          className: meta.className,
          computerNumber: meta.computerNumber,
        });
      }
    }
  }

  const hardestQuestions: HardQuestionStat[] = Array.from(questionBuckets.entries())
    .map(([questionKey, qb]) => {
      const issues = qb.wrongCount + qb.partialCount + qb.unansweredCount;
      const errorRate = qb.totalSeen > 0 ? Math.round((issues / qb.totalSeen) * 100) : 0;
      return {
        questionKey,
        label: qb.label,
        prompt: qb.prompt,
        itemTypeLabel: getItemTypeLabel(qb.itemType),
        knowledgeLabel: qb.knowledgeLabel,
        totalSeen: qb.totalSeen,
        wrongCount: qb.wrongCount,
        partialCount: qb.partialCount,
        unansweredCount: qb.unansweredCount,
        correctCount: qb.correctCount,
        errorRate,
        affectedStudents: Array.from(qb.affectedMap.values()),
        reviewActivity: buildReviewActivityByType(qb.itemType, qb.knowledgeLabel),
        sampleWrongDetail: qb.sampleWrongDetail,
      };
    })
    .filter((q) => q.wrongCount + q.partialCount + q.unansweredCount > 0)
    .sort((a, b) => {
      if (b.errorRate !== a.errorRate) return b.errorRate - a.errorRate;
      return (b.wrongCount + b.partialCount + b.unansweredCount) - (a.wrongCount + a.partialCount + a.unansweredCount);
    })
    .slice(0, 12);

  const weakKnowledgeAreas: WeakKnowledgeGroup[] = Array.from(knowledgeBuckets.entries())
    .map(([knowledgeKey, kb]) => {
      const errorRate = kb.totalAttempts > 0 ? Math.round((kb.issueCount / kb.totalAttempts) * 100) : 0;
      let dominantType = 'multiple_choice';
      let maxCount = 0;
      kb.itemTypes.forEach((cnt, t) => {
        if (cnt > maxCount) {
          maxCount = cnt;
          dominantType = t;
        }
      });
      return {
        knowledgeKey,
        knowledgeLabel: kb.knowledgeLabel,
        questionCount: kb.questionKeys.size,
        totalAttempts: kb.totalAttempts,
        issueCount: kb.issueCount,
        errorRate,
        affectedStudents: Array.from(kb.affectedMap.values()),
        reviewActivity: buildReviewActivityByType(dominantType, kb.knowledgeLabel),
      };
    })
    .filter((g) => g.issueCount > 0)
    .sort((a, b) => {
      if (b.errorRate !== a.errorRate) return b.errorRate - a.errorRate;
      return b.issueCount - a.issueCount;
    })
    .slice(0, 10);

  let overallSummary = '';
  if (!anyEvaluated) {
    overallSummary = 'Chưa có đủ dữ liệu câu trả lời đã chấm tự động để phân tích lỗi sai trong phạm vi lọc hiện tại.';
  } else if (hardestQuestions.length === 0) {
    overallSummary = `Tất cả ${distinctStudentSet.size} học sinh trong phạm vi lọc đều trả lời đúng các câu hỏi đã chấm tự động.`;
  } else {
    overallSummary = `Phát hiện ${hardestQuestions.length} câu có học sinh làm sai/bỏ trống/đúng một phần và ${weakKnowledgeAreas.length} nhóm kiến thức cần củng cố.`;
  }

  return {
    totalRecordsAnalyzed: records.length,
    distinctStudentsAnalyzed: distinctStudentSet.size,
    hasSufficientData: anyEvaluated,
    hardestQuestions,
    weakKnowledgeAreas,
    overallSummary,
  };
}

/**
 * Compares two attempts (older vs newer) of the same student without modifying either attempt.
 */
export function compareAttempts<T>(
  older: T,
  newer: T,
  analyzeFn: (record: T) => NormalizedAssessmentQuestion[],
  getScore: (record: T) => number | null,
  getId: (record: T) => string,
  getTimestamp: (record: T) => string
): AttemptComparisonResult {
  const olderQs = analyzeFn(older);
  const newerQs = analyzeFn(newer);
  const olderMap = new Map(olderQs.map((q) => [q.id, q]));

  const calcAccuracy = (qs: NormalizedAssessmentQuestion[]): number | null => {
    const evalQs = qs.filter((q) => q.status === 'correct' || q.status === 'incorrect' || q.status === 'partial' || q.status === 'unanswered');
    if (evalQs.length === 0) return null;
    const pts = evalQs.reduce((sum, q) => sum + (q.status === 'correct' ? 1 : q.status === 'partial' ? 0.5 : 0), 0);
    return Math.round((pts / evalQs.length) * 100);
  };

  const olderScore = getScore(older);
  const newerScore = getScore(newer);
  const olderAccuracy = calcAccuracy(olderQs);
  const newerAccuracy = calcAccuracy(newerQs);

  const isBad = (s: QuestionOutcomeStatus) => s === 'incorrect' || s === 'partial' || s === 'unanswered';
  const fixedQuestions: AttemptComparisonResult['fixedQuestions'] = [];
  const stillWrongQuestions: AttemptComparisonResult['stillWrongQuestions'] = [];
  const regressedQuestions: AttemptComparisonResult['regressedQuestions'] = [];

  for (const nq of newerQs) {
    const oq = olderMap.get(nq.id);
    if (!oq) continue;
    if (isBad(oq.status) && nq.status === 'correct') {
      fixedQuestions.push({ index: nq.index, title: nq.title, olderStatus: oq.status, newerStatus: nq.status });
    } else if (isBad(oq.status) && isBad(nq.status)) {
      stillWrongQuestions.push({ index: nq.index, title: nq.title, olderStatus: oq.status, newerStatus: nq.status });
    } else if (oq.status === 'correct' && isBad(nq.status)) {
      regressedQuestions.push({ index: nq.index, title: nq.title, olderStatus: oq.status, newerStatus: nq.status });
    }
  }

  return {
    olderId: getId(older),
    newerId: getId(newer),
    olderTimestamp: getTimestamp(older),
    newerTimestamp: getTimestamp(newer),
    olderScore,
    newerScore,
    scoreDelta: olderScore !== null && newerScore !== null ? Math.round((newerScore - olderScore) * 10) / 10 : null,
    olderAccuracy,
    newerAccuracy,
    accuracyDelta: olderAccuracy !== null && newerAccuracy !== null ? newerAccuracy - olderAccuracy : null,
    fixedQuestions,
    stillWrongQuestions,
    regressedQuestions,
  };
}

export function getWorksheetStudentMeta(sub: StudentWorksheetSubmission): StudentMetaForAnalytics {
  const normClass = normalizeClassName(sub.className, sub.grade);
  return {
    recordId: sub.id,
    studentKey: sub.studentKey || normalizeStudentKey(sub.studentName, normClass, sub.grade),
    studentName: sub.studentName,
    className: normClass,
    computerNumber: sub.computerNumber || '—',
    lessonTitle: sub.lessonTitle || 'Bài học Tin học',
    itemTitle: sub.worksheetShareCode ? `Phiếu ${sub.worksheetShareCode}` : sub.lessonTitle || 'Phiếu học tập',
    timestamp: sub.submittedAt || '',
  };
}

export function getGameStudentMeta(session: StudentGameSession): StudentMetaForAnalytics {
  const normClass = normalizeClassName(session.className, session.grade);
  return {
    recordId: session.id,
    studentKey: session.studentKey || normalizeStudentKey(session.studentName, normClass, session.grade),
    studentName: session.studentName,
    className: normClass,
    computerNumber: session.computerNumber || '—',
    lessonTitle: session.lessonTitle || 'Bài học Tin học',
    itemTitle: session.gameTitle || 'Trò chơi Tin học',
    timestamp: session.playedAt || '',
  };
}

export function getWorksheetPendingCount(sub: StudentWorksheetSubmission, analyzed: NormalizedAssessmentQuestion[]): number {
  if (typeof sub.manualPendingCount === 'number' && sub.manualPendingCount >= 0) {
    return sub.status === 'Đã đánh giá' ? 0 : sub.manualPendingCount;
  }
  return analyzed.filter((q) => q.status === 'pending_manual').length;
}

export function getWorksheetCountsFromAnalyzed(
  sub: StudentWorksheetSubmission,
  analyzed: NormalizedAssessmentQuestion[]
) {
  const total = Math.max(analyzed.length, (sub.correctCount || 0) + (sub.incorrectCount || 0) + (sub.partialCount || 0) + (sub.unansweredCount || 0));
  const correct = analyzed.length > 0 ? analyzed.filter((q) => q.status === 'correct').length : sub.correctCount || 0;
  const incorrect = analyzed.length > 0 ? analyzed.filter((q) => q.status === 'incorrect').length : sub.incorrectCount || 0;
  const partial = analyzed.length > 0 ? analyzed.filter((q) => q.status === 'partial').length : sub.partialCount || 0;
  const unanswered = analyzed.length > 0 ? analyzed.filter((q) => q.status === 'unanswered').length : sub.unansweredCount || 0;
  const pending = getWorksheetPendingCount(sub, analyzed);
  const answered = Math.max(0, total - unanswered - analyzed.filter((q) => q.status === 'insufficient_data').length);
  const evaluated = correct + incorrect + partial + unanswered;
  const accuracyPercent = evaluated > 0 ? Math.round(((correct + partial * 0.5) / evaluated) * 100) : null;
  return { total, answered, correct, incorrect, partial, unanswered, pending, accuracyPercent, effectiveScore: getWorksheetEffectiveScore(sub) };
}
