import { getSchoolYear } from './schoolYear';
import * as XLSX from 'xlsx';
import type {
  CrosswordEntry,
  GameItem,
  GameQuestion,
  GameType,
  GradeLevel,
  LessonMaterial,
  LibraryItemOrigin,
  LibraryQuestionBankEntry,
  LibraryQuestionBucket,
  MatchingPair,
  MemoryCardPair,
  SequenceTask,
  Worksheet,
  WorksheetExercise,
} from '../types/index.ts';
import { getGameDataBucket, getGameTypeMeta, normalizeVietnameseForCrossword } from './gameMeta.ts';

export const LIBRARY_BACKUP_SCHEMA_VERSION = '1.0.0';

export const BUCKET_LABELS: Record<LibraryQuestionBucket, string> = {
  questions: 'Câu hỏi trắc nghiệm (6 trò chơi)',
  matchingPairs: 'Cặp nối kiến thức (Ghép đôi)',
  sequenceItems: 'Bài tập sắp xếp (Sắp xếp thứ tự)',
  crosswordItems: 'Ô chữ công nghệ (Crossword)',
  memoryPairs: 'Cặp thẻ ghi nhớ (Lật thẻ)',
  worksheetExercises: 'Bài tập phiếu học tập (đa dạng)',
};

export const WORKSHEET_TYPE_LABELS: Record<WorksheetExercise['type'], string> = {
  multiple_choice: 'Trắc nghiệm',
  true_false: 'Đúng / Sai',
  fill_in_blank: 'Điền khuyết',
  matching: 'Nối cột',
  ordering: 'Sắp xếp thứ tự',
  short_answer: 'Tự luận / Trả lời ngắn',
  practice_task: 'Thực hành máy tính',
  reflection: 'Tự nhận xét',
};

export function normalizeTextKey(raw: unknown): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeGradeValue(raw?: string): GradeLevel {
  const num = String(raw || '').replace(/[^0-9]/g, '');
  if (num === '4') return 'Lớp 4';
  if (num === '5') return 'Lớp 5';
  return 'Lớp 3';
}

export function getLibraryItemDedupKey(bucket: LibraryQuestionBucket, item: any): string {
  if (!item || typeof item !== 'object') return '';
  switch (bucket) {
    case 'questions':
      return normalizeTextKey(item.question || item.prompt);
    case 'matchingPairs':
      return `${normalizeTextKey(item.leftText)}::${normalizeTextKey(item.rightText)}`;
    case 'memoryPairs':
      return `${normalizeTextKey(item.cardA?.text)}::${normalizeTextKey(item.cardB?.text)}`;
    case 'sequenceItems':
      return `${normalizeTextKey(item.prompt)}::${normalizeTextKey((item.steps || []).join('|'))}`;
    case 'crosswordItems':
      return normalizeVietnameseForCrossword(item.answer || item.displayAnswer || '');
    case 'worksheetExercises':
      return `${item.type || 'ex'}::${normalizeTextKey(item.questionText || item.content || item.title)}`;
    default:
      return normalizeTextKey(JSON.stringify(item));
  }
}

export type LibraryApprovalStatus = 'approved' | 'draft' | 'needs_review';

/**
 * Returns true ONLY when a teacher explicitly approved the item.
 * NEVER auto-approves based on origin or missing fields.
 */
export function isLibraryItemApprovedByTeacher(item: any): boolean {
  if (!item || typeof item !== 'object') return false;
  if (item.reviewStatus === 'draft' || item.reviewStatus === 'needs_review') return false;
  if (item.isApproved === false) return false;
  if (item.reviewStatus === 'approved') return true;
  if (item.isApproved === true) return true;
  return false;
}

export function resolveLibraryItemReviewStatus(item: any): LibraryApprovalStatus {
  if (!item || typeof item !== 'object') return 'needs_review';
  const rs = String(item.reviewStatus || '').trim();
  if (rs === 'approved' || rs === 'draft' || rs === 'needs_review') return rs;
  if (item.isApproved === true) return 'approved';
  if (!item.sourceMaterialId && !item.sourceCitation) return 'needs_review';
  return 'draft';
}

export interface LibraryItemScopeFilter {
  grade?: string;
  lessonTitle?: string;
  sourceMaterialId?: string;
  analysisVersion?: string;
}

/**
 * Strict metadata scope check across grade, lessonTitle, sourceMaterialId, and analysisVersion.
 * If a scope field is provided, items with a conflicting OR missing value are rejected.
 */
export function matchesLibraryItemScope(item: any, scope: LibraryItemScopeFilter): boolean {
  if (!item || typeof item !== 'object') return false;

  if (scope.grade && scope.grade !== 'all') {
    const targetGradeNum = String(scope.grade).replace(/[^0-9]/g, '');
    const itemGradeRaw = item.grade ?? item.__entryGrade;
    if (!itemGradeRaw) return false;
    const itemGradeNum = String(itemGradeRaw).replace(/[^0-9]/g, '');
    if (targetGradeNum && itemGradeNum) {
      if (targetGradeNum !== itemGradeNum) return false;
    } else if (normalizeTextKey(itemGradeRaw) !== normalizeTextKey(scope.grade)) {
      return false;
    }
  }

  if (scope.lessonTitle && scope.lessonTitle !== 'all') {
    const itemLesson = item.lessonTitle ?? item.__entryLessonTitle;
    if (!itemLesson) return false;
    if (normalizeTextKey(itemLesson) !== normalizeTextKey(scope.lessonTitle)) return false;
  }

  if (scope.sourceMaterialId && scope.sourceMaterialId !== 'all') {
    const itemMatId = String(item.sourceMaterialId ?? item.__entrySourceMaterialId ?? '').trim();
    const targetMatId = String(scope.sourceMaterialId).trim();
    if (!itemMatId || itemMatId !== targetMatId) return false;
  }

  if (scope.analysisVersion && scope.analysisVersion !== 'all') {
    const itemVer = String(item.analysisVersion ?? item.__entryAnalysisVersion ?? '').trim();
    const targetVer = String(scope.analysisVersion).trim();
    if (!itemVer || itemVer !== targetVer) return false;
  }

  return true;
}

export function validateLibraryItem(
  bucket: LibraryQuestionBucket,
  raw: any
): { ok: boolean; errors: string[]; normalized?: any } {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object') {
    return { ok: false, errors: ['Dữ liệu mục câu hỏi không phải đối tượng hợp lệ.'] };
  }

  const nowIso = new Date().toISOString();
  const origin: LibraryItemOrigin =
    raw.origin === 'ai' ||
    raw.origin === 'ai_cross_seed' ||
    raw.origin === 'teacher_manual' ||
    raw.origin === 'import_excel' ||
    raw.origin === 'import_json' ||
    raw.origin === 'recovered' ||
    raw.origin === 'library'
      ? raw.origin
      : 'teacher_manual';
  const cognitiveLevel: 'Nhận biết' | 'Thông hiểu' | 'Vận dụng' =
    raw.cognitiveLevel === 'Thông hiểu' || raw.cognitiveLevel === 'Vận dụng'
      ? raw.cognitiveLevel
      : 'Nhận biết';
  const id = String(raw.id || `${bucket}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  const explicitApproved = isLibraryItemApprovedByTeacher(raw);
  const reviewStatus: LibraryApprovalStatus = explicitApproved
    ? 'approved'
    : raw.reviewStatus === 'needs_review'
    ? 'needs_review'
    : 'draft';
  const commonMeta = {
    grade: raw.grade ? String(raw.grade).trim() : undefined,
    sourceMaterialId: raw.sourceMaterialId ? String(raw.sourceMaterialId).trim() : undefined,
    analysisVersion: raw.analysisVersion ? String(raw.analysisVersion).trim() : undefined,
    reviewStatus,
    isApproved: explicitApproved,
    ...(raw.editedByTeacher ? { editedByTeacher: true } : {}),
    ...(raw.teacherEditedAt ? { teacherEditedAt: String(raw.teacherEditedAt) } : {}),
  };

  if (bucket === 'questions') {
    const question = String(raw.question || raw.prompt || '').trim();
    const options = Array.isArray(raw.options)
      ? raw.options.map((o: any) => String(o || '').trim()).filter(Boolean)
      : [];
    const correctIdx =
      typeof raw.correctAnswerIndex === 'number' && Number.isFinite(raw.correctAnswerIndex)
        ? raw.correctAnswerIndex
        : typeof raw.correctOption === 'string'
        ? ['A', 'B', 'C', 'D'].indexOf(raw.correctOption.trim().toUpperCase())
        : 0;
    if (!question) errors.push('Thiếu nội dung câu hỏi.');
    if (options.length < 2) errors.push('Cần ít nhất 2 phương án trả lời.');
    if (correctIdx < 0 || correctIdx >= options.length) {
      errors.push('Đáp án đúng không khớp với danh sách phương án.');
    }
    if (errors.length > 0) return { ok: false, errors };
    return {
      ok: true,
      errors: [],
      normalized: {
        id,
        question,
        options,
        correctAnswerIndex: correctIdx,
        explanation: String(raw.explanation || '').trim(),
        hint: raw.hint ? String(raw.hint).trim() : undefined,
        sourceCitation: raw.sourceCitation ? String(raw.sourceCitation).trim() : undefined,
        cognitiveLevel,
        knowledgeId: raw.knowledgeId ? String(raw.knowledgeId).trim() : undefined,
        outcomeId: raw.outcomeId ? String(raw.outcomeId).trim() : undefined,
        themeId: raw.themeId ? String(raw.themeId).trim() : undefined,
        lessonTitle: raw.lessonTitle ? String(raw.lessonTitle).trim() : undefined,
        ...commonMeta,
        origin,
        updatedAt: nowIso,
      },
    };
  }

  if (bucket === 'matchingPairs') {
    const leftText = String(raw.leftText || raw.left || raw.columnA || '').trim();
    const rightText = String(raw.rightText || raw.right || raw.columnB || '').trim();
    if (!leftText || !rightText) {
      return { ok: false, errors: ['Cặp nối cần đầy đủ cả Cột A và Cột B.'] };
    }
    return {
      ok: true,
      errors: [],
      normalized: {
        id,
        leftText,
        rightText,
        leftIcon: raw.leftIcon ? String(raw.leftIcon).trim() : undefined,
        rightIcon: raw.rightIcon ? String(raw.rightIcon).trim() : undefined,
        explanation: String(raw.explanation || '').trim(),
        hint: raw.hint ? String(raw.hint).trim() : undefined,
        sourceCitation: raw.sourceCitation ? String(raw.sourceCitation).trim() : undefined,
        cognitiveLevel,
        knowledgeId: raw.knowledgeId ? String(raw.knowledgeId).trim() : undefined,
        lessonTitle: raw.lessonTitle ? String(raw.lessonTitle).trim() : undefined,
        ...commonMeta,
        origin,
        updatedAt: nowIso,
      },
    };
  }

  if (bucket === 'sequenceItems') {
    const prompt = String(raw.prompt || raw.question || '').trim();
    const steps = Array.isArray(raw.steps)
      ? raw.steps.map((s: any) => String(s || '').trim()).filter(Boolean)
      : String(raw.steps || '')
          .split(/\r?\n|\s*\|\s*|\s*;\s*/)
          .map((s) => s.trim())
          .filter(Boolean);
    if (!prompt) errors.push('Thiếu yêu cầu bài sắp xếp.');
    if (steps.length < 3) errors.push('Bài sắp xếp cần tối thiểu 3 bước theo đúng thứ tự.');
    if (errors.length > 0) return { ok: false, errors };
    return {
      ok: true,
      errors: [],
      normalized: {
        id,
        prompt,
        steps: steps.slice(0, 8),
        explanation: String(raw.explanation || '').trim(),
        hint: raw.hint ? String(raw.hint).trim() : undefined,
        sourceCitation: raw.sourceCitation ? String(raw.sourceCitation).trim() : undefined,
        cognitiveLevel,
        knowledgeId: raw.knowledgeId ? String(raw.knowledgeId).trim() : undefined,
        lessonTitle: raw.lessonTitle ? String(raw.lessonTitle).trim() : undefined,
        ...commonMeta,
        origin,
        updatedAt: nowIso,
      },
    };
  }

  if (bucket === 'crosswordItems') {
    const displayAnswer = String(raw.displayAnswer || raw.answer || '').trim();
    const answer = normalizeVietnameseForCrossword(raw.answer || displayAnswer);
    const clue = String(raw.clue || raw.question || '').trim();
    if (!answer || answer.length < 2) errors.push('Từ khóa ô chữ cần tối thiểu 2 chữ cái.');
    if (!clue) errors.push('Thiếu gợi ý ô chữ.');
    if (errors.length > 0) return { ok: false, errors };
    return {
      ok: true,
      errors: [],
      normalized: {
        id,
        answer,
        displayAnswer: displayAnswer || answer,
        clue,
        explanation: String(raw.explanation || '').trim(),
        hint: raw.hint ? String(raw.hint).trim() : undefined,
        sourceCitation: raw.sourceCitation ? String(raw.sourceCitation).trim() : undefined,
        cognitiveLevel,
        knowledgeId: raw.knowledgeId ? String(raw.knowledgeId).trim() : undefined,
        lessonTitle: raw.lessonTitle ? String(raw.lessonTitle).trim() : undefined,
        ...commonMeta,
        origin,
        updatedAt: nowIso,
      },
    };
  }

  if (bucket === 'memoryPairs') {
    const aText = String(raw.cardA?.text || raw.cardAText || raw.term || '').trim();
    const bText = String(raw.cardB?.text || raw.cardBText || raw.usage || raw.definition || '').trim();
    if (!aText || !bText) {
      return { ok: false, errors: ['Cặp thẻ ghi nhớ cần đầy đủ Mặt A và Mặt B.'] };
    }
    const pairType =
      raw.pairType === 'concept_explanation' || raw.pairType === 'image_label'
        ? raw.pairType
        : 'term_usage';
    return {
      ok: true,
      errors: [],
      normalized: {
        id,
        pairType,
        cardA: {
          text: aText,
          sublabel: raw.cardA?.sublabel ? String(raw.cardA.sublabel).trim() : undefined,
          icon: raw.cardA?.icon || '💡',
          cardKind: raw.cardA?.cardKind || 'term',
        },
        cardB: {
          text: bText,
          sublabel: raw.cardB?.sublabel ? String(raw.cardB.sublabel).trim() : undefined,
          icon: raw.cardB?.icon || '✅',
          cardKind: raw.cardB?.cardKind || 'usage',
        },
        explanation: String(raw.explanation || '').trim(),
        hint: raw.hint ? String(raw.hint).trim() : undefined,
        sourceCitation: raw.sourceCitation ? String(raw.sourceCitation).trim() : undefined,
        cognitiveLevel,
        knowledgeId: raw.knowledgeId ? String(raw.knowledgeId).trim() : undefined,
        lessonTitle: raw.lessonTitle ? String(raw.lessonTitle).trim() : undefined,
        ...commonMeta,
        origin,
        updatedAt: nowIso,
      },
    };
  }

  // worksheetExercises
  const allowedTypes: WorksheetExercise['type'][] = [
    'multiple_choice',
    'fill_in_blank',
    'matching',
    'practice_task',
    'reflection',
    'true_false',
    'ordering',
    'short_answer',
  ];
  const exType: WorksheetExercise['type'] = allowedTypes.includes(raw.type)
    ? raw.type
    : 'multiple_choice';
  const questionText = String(raw.questionText || raw.question || raw.content || '').trim();
  if (!questionText) errors.push('Thiếu nội dung câu hỏi/bài tập.');

  let options: string[] | undefined;
  let correctOption: string | undefined;
  let matchingPairs: [string, string][] | undefined;
  let fillAnswers: string[] | undefined;
  let wordBank: string[] | undefined;
  let orderingItems: string[] | undefined;
  let practiceSteps: string[] | undefined;
  let isTrueStatement: boolean | undefined;

  if (exType === 'multiple_choice') {
    const list: string[] = Array.isArray(raw.options)
      ? raw.options.map((o: any) => String(o || '').trim()).filter(Boolean)
      : [];
    options = list;
    if (list.length < 2) errors.push('Câu trắc nghiệm cần ít nhất 2 phương án.');
    correctOption = String(raw.correctOption || 'A').trim().toUpperCase().slice(0, 1);
    if (!['A', 'B', 'C', 'D'].includes(correctOption)) correctOption = 'A';
  } else if (exType === 'true_false') {
    if (typeof raw.isTrueStatement === 'boolean') {
      isTrueStatement = raw.isTrueStatement;
    } else {
      const txt = String(raw.teacherAnswerKey || raw.answer || '').trim().toLowerCase();
      isTrueStatement = txt.startsWith('đ') || txt === 'true' || txt === 'd';
    }
  } else if (exType === 'fill_in_blank') {
    const ans: string[] = Array.isArray(raw.fillAnswers)
      ? raw.fillAnswers.map((a: any) => String(a || '').trim()).filter(Boolean)
      : String(raw.fillAnswers || raw.teacherAnswerKey || '')
          .split(/\s*\|\s*|\s*;\s*/)
          .map((s) => s.trim())
          .filter(Boolean);
    fillAnswers = ans;
    wordBank = Array.isArray(raw.wordBank)
      ? raw.wordBank.map((w: any) => String(w || '').trim()).filter(Boolean)
      : String(raw.wordBank || '')
          .split(/\s*\|\s*|\s*;\s*|\s*,\s*/)
          .map((s) => s.trim())
          .filter(Boolean);
    if (ans.length === 0) errors.push('Câu điền khuyết cần ít nhất 1 đáp án điền vào chỗ trống.');
  } else if (exType === 'matching') {
    const pairs: [string, string][] = Array.isArray(raw.matchingPairs)
      ? raw.matchingPairs
          .map((p: any) =>
            Array.isArray(p) && p.length >= 2
              ? ([String(p[0] || '').trim(), String(p[1] || '').trim()] as [string, string])
              : null
          )
          .filter((p: [string, string] | null): p is [string, string] => Boolean(p && p[0] && p[1]))
      : [];
    matchingPairs = pairs;
    if (pairs.length < 2) errors.push('Bài nối cột cần ít nhất 2 cặp ghép hợp lệ.');
  } else if (exType === 'ordering') {
    const seq: string[] = Array.isArray(raw.orderingItems)
      ? raw.orderingItems.map((s: any) => String(s || '').trim()).filter(Boolean)
      : String(raw.orderingItems || raw.steps || '')
          .split(/\r?\n|\s*\|\s*|\s*;\s*/)
          .map((s) => s.trim())
          .filter(Boolean);
    orderingItems = seq;
    if (seq.length < 2) errors.push('Bài sắp xếp cần tối thiểu 2 bước.');
  } else if (exType === 'practice_task') {
    practiceSteps = Array.isArray(raw.practiceSteps)
      ? raw.practiceSteps.map((s: any) => String(s || '').trim()).filter(Boolean)
      : String(raw.practiceSteps || raw.steps || '')
          .split(/\r?\n|\s*\|\s*|\s*;\s*/)
          .map((s) => s.trim())
          .filter(Boolean);
  }

  if (errors.length > 0) return { ok: false, errors };

  const defaultInstruction: Record<WorksheetExercise['type'], string> = {
    multiple_choice: 'Khoanh tròn vào chữ cái trước đáp án đúng nhất.',
    true_false: 'Đọc kỹ nhận định và chọn Đúng (Đ) hoặc Sai (S).',
    fill_in_blank: 'Điền từ thích hợp vào chỗ trống (.....).',
    matching: 'Nối mỗi ý ở Cột A với ý tương ứng ở Cột B.',
    ordering: 'Sắp xếp các bước sau theo đúng thứ tự thực hiện.',
    short_answer: 'Viết câu trả lời ngắn gọn, rõ ý.',
    practice_task: 'Thực hiện nhiệm vụ thực hành trên máy tính theo các bước hướng dẫn.',
    reflection: 'Tự đánh giá mức độ hiểu bài của em.',
  };

  return {
    ok: true,
    errors: [],
    normalized: {
      id,
      type: exType,
      title: String(raw.title || WORKSHEET_TYPE_LABELS[exType]).trim(),
      instruction: String(raw.instruction || defaultInstruction[exType]).trim(),
      questionText,
      content: String(raw.content || questionText).trim(),
      answerAreaLines: Number(raw.answerAreaLines || (exType === 'short_answer' || exType === 'practice_task' ? 3 : 1)),
      ...(options ? { options } : {}),
      ...(correctOption ? { correctOption } : {}),
      ...(typeof isTrueStatement === 'boolean' ? { isTrueStatement } : {}),
      ...(fillAnswers ? { fillAnswers } : {}),
      ...(wordBank && wordBank.length > 0 ? { wordBank } : {}),
      ...(matchingPairs ? { matchingPairs } : {}),
      ...(orderingItems ? { orderingItems } : {}),
      ...(practiceSteps ? { practiceSteps } : {}),
      teacherAnswerKey: String(
        raw.teacherAnswerKey ||
          (exType === 'multiple_choice'
            ? correctOption
            : exType === 'true_false'
            ? isTrueStatement
              ? 'Đúng'
              : 'Sai'
            : exType === 'fill_in_blank'
            ? (fillAnswers || []).join(' | ')
            : exType === 'ordering'
            ? (orderingItems || []).join(' -> ')
            : '')
      ).trim(),
      explanation: String(raw.explanation || '').trim(),
      rubric: raw.rubric ? String(raw.rubric).trim() : undefined,
      sourceCitation: raw.sourceCitation ? String(raw.sourceCitation).trim() : undefined,
      cognitiveLevel,
      knowledgeId: raw.knowledgeId ? String(raw.knowledgeId).trim() : undefined,
      lessonTitle: raw.lessonTitle ? String(raw.lessonTitle).trim() : undefined,
      isValid: true,
      ...commonMeta,
      scoreValue: typeof raw.scoreValue === 'number' && raw.scoreValue > 0 ? raw.scoreValue : 1,
      origin,
      updatedAt: nowIso,
    },
  };
}

// ======================================================
// TEMPLATES (EXCEL & JSON FOR TEACHERS / CHATGPT)
// ======================================================

export function buildLibraryExcelTemplateWorkbook(): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      {
        Muc: 'Lưu ý chung',
        HuongDan: 'Không đổi tên các cột tiếng Anh ở dòng 1. Mỗi dòng là 1 bản ghi. Có thể dùng ChatGPT xuất dữ liệu theo đúng tên cột này.',
      },
      {
        Muc: 'Khối lớp (grade)',
        HuongDan: 'Chỉ ghi: Lớp 3, Lớp 4, hoặc Lớp 5',
      },
      {
        Muc: 'Mức độ (cognitiveLevel)',
        HuongDan: 'Chỉ ghi: Nhận biết, Thông hiểu, hoặc Vận dụng',
      },
      {
        Muc: 'Phân cách danh sách',
        HuongDan: 'Với nhiều bước (steps) hoặc nhiều đáp án điền khuyết (fillAnswers), phân cách bằng dấu |',
      },
      {
        Muc: 'Không chuyển đổi máy móc',
        HuongDan: 'Mỗi dạng bài nhập đúng sheet tương ứng: NoiCot cho ghép đôi, OChu cho ô chữ, LatThe cho lật thẻ, SapXep cho sắp xếp.',
      },
    ]),
    'HuongDan'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      {
        grade: 'Lớp 5',
        bookSeries: 'Kết nối tri thức',
        lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
        documentVersion: 'v1',
        schoolYear: getSchoolYear(),
        coreKnowledge: 'Cấu trúc rẽ nhánh dạng thiếu: nếu điều kiện đúng thì thực hiện công việc | Cấu trúc rẽ nhánh dạng đủ: nếu điều kiện đúng thì làm việc 1, ngược lại làm việc 2',
        learningOutcomes: 'Nhận biết được tình huống có điều kiện | Sử dụng được khối lệnh Nếu...thì... trong Scratch',
        questionThemes: 'Phân biệt rẽ nhánh dạng thiếu và dạng đủ | Đọc sơ đồ cấu trúc rẽ nhánh',
        rawSummary: 'Bài học giới thiệu cấu trúc rẽ nhánh dạng thiếu và dạng đủ kèm ví dụ thực hành Scratch.',
      },
    ]),
    'PhanTich4Khung'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      {
        grade: 'Lớp 5',
        lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
        question: 'Trong Scratch, khối lệnh nào dùng để biểu diễn cấu trúc rẽ nhánh dạng đủ?',
        optionA: 'Nếu ... thì ...',
        optionB: 'Nếu ... thì ... nếu không thì ...',
        optionC: 'Lặp lại ... lần',
        optionD: 'Nói ... trong 2 giây',
        correctOption: 'B',
        cognitiveLevel: 'Nhận biết',
        explanation: 'Cấu trúc rẽ nhánh dạng đủ có hai nhánh: nhánh điều kiện đúng và nhánh ngược lại.',
        knowledgeId: 'K2',
        sourceCitation: 'SGK Tin học 5 - Bài 13',
      },
    ]),
    'TracNghiem'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      {
        grade: 'Lớp 5',
        lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
        statement: 'Cấu trúc rẽ nhánh dạng thiếu chỉ thực hiện công việc khi điều kiện đúng.',
        isTrue: 'Đúng',
        cognitiveLevel: 'Nhận biết',
        explanation: 'Nếu điều kiện sai thì bỏ qua, không thực hiện công việc nhánh đó.',
        knowledgeId: 'K1',
        sourceCitation: 'SGK Tin học 5 - Bài 13',
      },
    ]),
    'DungSai'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      {
        grade: 'Lớp 5',
        lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
        questionText: 'Nếu điều kiện ..... thì thực hiện công việc A, ngược lại thực hiện công việc B.',
        fillAnswers: 'đúng',
        wordBank: 'đúng|sai|lặp|dừng',
        cognitiveLevel: 'Thông hiểu',
        explanation: 'Từ khóa điều kiện rẽ nhánh kiểm tra tính đúng/sai.',
        knowledgeId: 'K2',
        sourceCitation: 'SGK Tin học 5 - Bài 13',
      },
    ]),
    'DienKhuyet'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      {
        grade: 'Lớp 5',
        lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
        leftText: 'Rẽ nhánh dạng thiếu',
        rightText: 'Nếu ... thì ...',
        cognitiveLevel: 'Nhận biết',
        explanation: 'Chỉ thực hiện việc khi điều kiện đúng.',
        knowledgeId: 'K1',
        sourceCitation: 'SGK Tin học 5 - Bài 13',
      },
    ]),
    'NoiCot'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      {
        grade: 'Lớp 5',
        lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
        prompt: 'Sắp xếp các bước tạo chương trình kiểm tra điểm thi:',
        steps: 'Chọn nhóm lệnh Điều khiển|Kéo khối Nếu...thì...nếu không thì...|Đặt điều kiện Điểm >= 5|Đặt lệnh thông báo Đạt và Chưa đạt',
        cognitiveLevel: 'Vận dụng',
        explanation: 'Thực hiện từ việc chọn nhóm lệnh đến đặt điều kiện và lệnh kết quả.',
        knowledgeId: 'K2',
        sourceCitation: 'SGK Tin học 5 - Bài 13',
      },
    ]),
    'SapXep'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      {
        grade: 'Lớp 5',
        lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
        displayAnswer: 'RẼ NHÁNH',
        clue: 'Cấu trúc thuật toán kiểm tra điều kiện để chọn cách thực hiện.',
        cognitiveLevel: 'Nhận biết',
        explanation: 'Cấu trúc rẽ nhánh giúp chương trình ra quyết định.',
        knowledgeId: 'K1',
        sourceCitation: 'SGK Tin học 5 - Bài 13',
      },
    ]),
    'OChu'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      {
        grade: 'Lớp 5',
        lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
        cardAText: 'Điều kiện',
        cardBText: 'Biểu thức đúng hoặc sai để quyết định rẽ nhánh',
        pairType: 'concept_explanation',
        cognitiveLevel: 'Thông hiểu',
        explanation: 'Mọi cấu trúc rẽ nhánh đều cần điều kiện.',
        knowledgeId: 'K1',
        sourceCitation: 'SGK Tin học 5 - Bài 13',
      },
    ]),
    'LatThe'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      {
        grade: 'Lớp 5',
        lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
        type: 'practice_task',
        questionText: 'Tạo chương trình Scratch hỏi tuổi học sinh: nếu tuổi >= 10 thì nói "Em là học sinh lớp 5", ngược lại nói "Chào bạn nhỏ".',
        steps: 'Dùng khối hỏi và đợi|Kéo khối nếu...thì...nếu không thì...|Gắn điều kiện trả lời >= 10|Chạy thử với số 8 và 11',
        teacherAnswerKey: 'Chương trình trả lời đúng theo cả 2 nhánh.',
        cognitiveLevel: 'Vận dụng',
        explanation: 'Áp dụng rẽ nhánh dạng đủ trong Scratch.',
        rubric: 'Đủ điều kiện (0.5đ), đúng 2 nhánh thông báo (0.5đ).',
        knowledgeId: 'K2',
        sourceCitation: 'SGK Tin học 5 - Bài 13',
      },
    ]),
    'ThucHanh'
  );

  return wb;
}

export function buildLibraryJsonTemplate(): string {
  const sample = {
    schemaVersion: LIBRARY_BACKUP_SCHEMA_VERSION,
    description: 'Mẫu nhập học liệu Tin học tiểu học (có thể yêu cầu ChatGPT xuất đúng cấu trúc JSON này)',
    materials: [
      {
        grade: 'Lớp 5',
        bookSeries: 'Kết nối tri thức',
        lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
        documentVersion: 'v1',
        schoolYear: getSchoolYear(),
        coreKnowledge: ['Cấu trúc rẽ nhánh dạng thiếu', 'Cấu trúc rẽ nhánh dạng đủ'],
        learningOutcomes: ['Nhận biết tình huống có điều kiện', 'Sử dụng khối lệnh rẽ nhánh trong Scratch'],
        questionThemes: ['Phân biệt dạng thiếu và dạng đủ', 'Đọc sơ đồ rẽ nhánh'],
        rawSummary: 'Giới thiệu cấu trúc rẽ nhánh và ứng dụng trong Scratch.',
      },
    ],
    items: {
      questions: [
        {
          grade: 'Lớp 5',
          lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
          question: 'Khối lệnh nào biểu diễn cấu trúc rẽ nhánh dạng thiếu trong Scratch?',
          options: ['Nếu ... thì ...', 'Nếu ... thì ... nếu không thì ...', 'Lặp mãi mãi', 'Đợi 1 giây'],
          correctAnswerIndex: 0,
          cognitiveLevel: 'Nhận biết',
          explanation: 'Dạng thiếu chỉ có một nhánh lệnh thực hiện khi điều kiện đúng.',
          knowledgeId: 'K1',
          sourceCitation: 'SGK Tin học 5 - Bài 13',
        },
      ],
      matchingPairs: [
        {
          grade: 'Lớp 5',
          lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
          leftText: 'Rẽ nhánh dạng đủ',
          rightText: 'Nếu...thì...nếu không thì...',
          cognitiveLevel: 'Nhận biết',
          explanation: 'Có 2 nhánh xử lý Đúng và Sai.',
        },
      ],
      sequenceItems: [
        {
          grade: 'Lớp 5',
          lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
          prompt: 'Sắp xếp các bước dùng cấu trúc rẽ nhánh:',
          steps: ['Xác định điều kiện', 'Chọn khối lệnh rẽ nhánh', 'Nhập lệnh cho các nhánh', 'Chạy thử chương trình'],
          cognitiveLevel: 'Thông hiểu',
          explanation: 'Quy trình chuẩn khi lập trình rẽ nhánh.',
        },
      ],
      crosswordItems: [
        {
          grade: 'Lớp 5',
          lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
          displayAnswer: 'ĐIỀU KIỆN',
          clue: 'Thành phần quyết định nhánh nào sẽ được thực hiện.',
          cognitiveLevel: 'Nhận biết',
          explanation: 'Điều kiện nhận giá trị đúng hoặc sai.',
        },
      ],
      memoryPairs: [
        {
          grade: 'Lớp 5',
          lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
          cardA: { text: 'Rẽ nhánh dạng thiếu', cardKind: 'term' },
          cardB: { text: 'Chỉ làm khi điều kiện đúng', cardKind: 'usage' },
          pairType: 'term_usage',
          cognitiveLevel: 'Nhận biết',
          explanation: 'Không có nhánh ngược lại.',
        },
      ],
      worksheetExercises: [
        {
          grade: 'Lớp 5',
          lessonTitle: 'Bài 13. Cấu trúc rẽ nhánh',
          type: 'true_false',
          questionText: 'Mọi cấu trúc rẽ nhánh đều cần có điều kiện kiểm tra.',
          isTrueStatement: true,
          cognitiveLevel: 'Nhận biết',
          explanation: 'Không có điều kiện thì không thể rẽ nhánh.',
        },
      ],
    },
  };
  return JSON.stringify(sample, null, 2);
}

// ======================================================
// IMPORT PARSERS (WITH FULL VALIDATION & PREVIEW)
// ======================================================

export interface ParsedImportMaterial {
  grade: GradeLevel;
  bookSeries: string;
  lessonTitle: string;
  documentVersion: string;
  schoolYear: string;
  coreKnowledge: string[];
  learningOutcomes: string[];
  questionThemes: string[];
  rawSummary: string;
}

export interface ParsedImportBucketItem {
  grade: GradeLevel;
  lessonTitle: string;
  bucket: LibraryQuestionBucket;
  item: any;
  sourceLabel: string;
}

export interface ImportParseResult {
  materials: ParsedImportMaterial[];
  items: ParsedImportBucketItem[];
  invalidRows: Array<{ source: string; row: number; errors: string[] }>;
  totalValid: number;
  totalInvalid: number;
}

function splitPipeList(val: any): string[] {
  if (Array.isArray(val)) return val.map((x) => String(x || '').trim()).filter(Boolean);
  return String(val || '')
    .split(/\r?\n|\s*\|\s*|\s*;\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function parseLibraryExcelArrayBuffer(buf: ArrayBuffer | Buffer): ImportParseResult {
  const wb = XLSX.read(buf, { type: 'buffer' });
  const materials: ParsedImportMaterial[] = [];
  const items: ParsedImportBucketItem[] = [];
  const invalidRows: Array<{ source: string; row: number; errors: string[] }> = [];

  const getRows = (sheetName: string): any[] => {
    const actual = wb.SheetNames.find((n) => n.toLowerCase() === sheetName.toLowerCase());
    if (!actual) return [];
    return XLSX.utils.sheet_to_json(wb.Sheets[actual], { defval: '' }) as any[];
  };

  // 1. PhanTich4Khung
  getRows('PhanTich4Khung').forEach((r, idx) => {
    const rowNo = idx + 2;
    const lessonTitle = String(r.lessonTitle || '').trim();
    const coreKnowledge = splitPipeList(r.coreKnowledge);
    const learningOutcomes = splitPipeList(r.learningOutcomes);
    const questionThemes = splitPipeList(r.questionThemes);
    const rawSummary = String(r.rawSummary || '').trim();
    const errs: string[] = [];
    if (!lessonTitle) errs.push('Thiếu lessonTitle.');
    if (coreKnowledge.length === 0) errs.push('Thiếu coreKnowledge.');
    if (learningOutcomes.length === 0) errs.push('Thiếu learningOutcomes.');
    if (questionThemes.length === 0) errs.push('Thiếu questionThemes.');
    if (!rawSummary) errs.push('Thiếu rawSummary.');
    if (errs.length > 0) {
      invalidRows.push({ source: 'PhanTich4Khung', row: rowNo, errors: errs });
    } else {
      materials.push({
        grade: normalizeGradeValue(r.grade),
        bookSeries: String(r.bookSeries || 'Kết nối tri thức').trim(),
        lessonTitle,
        documentVersion: String(r.documentVersion || 'v1').trim(),
        schoolYear: String(r.schoolYear || getSchoolYear()).trim(),
        coreKnowledge,
        learningOutcomes,
        questionThemes,
        rawSummary,
      });
    }
  });

  // 2. TracNghiem -> questions + worksheetExercises(multiple_choice)
  getRows('TracNghiem').forEach((r, idx) => {
    const rowNo = idx + 2;
    const opts = [r.optionA, r.optionB, r.optionC, r.optionD].map((o) => String(o || '').trim()).filter(Boolean);
    const correctLetter = String(r.correctOption || 'A').trim().toUpperCase().slice(0, 1);
    const correctIdx = Math.max(0, ['A', 'B', 'C', 'D'].indexOf(correctLetter));
    const v = validateLibraryItem('questions', {
      question: r.question,
      options: opts,
      correctAnswerIndex: correctIdx,
      cognitiveLevel: r.cognitiveLevel,
      explanation: r.explanation,
      knowledgeId: r.knowledgeId,
      sourceCitation: r.sourceCitation,
      lessonTitle: r.lessonTitle,
      origin: 'import_excel',
    });
    if (!v.ok || !v.normalized) {
      invalidRows.push({ source: 'TracNghiem', row: rowNo, errors: v.errors });
      return;
    }
    const grade = normalizeGradeValue(r.grade);
    const lessonTitle = String(r.lessonTitle || '').trim();
    if (!lessonTitle) {
      invalidRows.push({ source: 'TracNghiem', row: rowNo, errors: ['Thiếu lessonTitle.'] });
      return;
    }
    items.push({ grade, lessonTitle, bucket: 'questions', item: v.normalized, sourceLabel: `TracNghiem #${rowNo}` });
    const exV = validateLibraryItem('worksheetExercises', {
      type: 'multiple_choice',
      questionText: v.normalized.question,
      options: v.normalized.options,
      correctOption: ['A', 'B', 'C', 'D'][v.normalized.correctAnswerIndex] || 'A',
      cognitiveLevel: v.normalized.cognitiveLevel,
      explanation: v.normalized.explanation,
      knowledgeId: v.normalized.knowledgeId,
      sourceCitation: v.normalized.sourceCitation,
      lessonTitle,
      origin: 'import_excel',
    });
    if (exV.ok && exV.normalized) {
      items.push({ grade, lessonTitle, bucket: 'worksheetExercises', item: exV.normalized, sourceLabel: `TracNghiem #${rowNo}` });
    }
  });

  // 3. DungSai -> worksheetExercises(true_false)
  getRows('DungSai').forEach((r, idx) => {
    const rowNo = idx + 2;
    const lessonTitle = String(r.lessonTitle || '').trim();
    const isTrue = String(r.isTrue || '').trim().toLowerCase();
    const v = validateLibraryItem('worksheetExercises', {
      type: 'true_false',
      questionText: r.statement || r.questionText,
      isTrueStatement: isTrue.startsWith('đ') || isTrue === 'true' || isTrue === 'd' || isTrue === '1',
      cognitiveLevel: r.cognitiveLevel,
      explanation: r.explanation,
      knowledgeId: r.knowledgeId,
      sourceCitation: r.sourceCitation,
      lessonTitle,
      origin: 'import_excel',
    });
    if (!v.ok || !v.normalized || !lessonTitle) {
      invalidRows.push({ source: 'DungSai', row: rowNo, errors: lessonTitle ? v.errors : ['Thiếu lessonTitle.', ...v.errors] });
      return;
    }
    items.push({ grade: normalizeGradeValue(r.grade), lessonTitle, bucket: 'worksheetExercises', item: v.normalized, sourceLabel: `DungSai #${rowNo}` });
  });

  // 4. DienKhuyet -> worksheetExercises(fill_in_blank)
  getRows('DienKhuyet').forEach((r, idx) => {
    const rowNo = idx + 2;
    const lessonTitle = String(r.lessonTitle || '').trim();
    const v = validateLibraryItem('worksheetExercises', {
      type: 'fill_in_blank',
      questionText: r.questionText,
      fillAnswers: splitPipeList(r.fillAnswers),
      wordBank: splitPipeList(r.wordBank),
      cognitiveLevel: r.cognitiveLevel,
      explanation: r.explanation,
      knowledgeId: r.knowledgeId,
      sourceCitation: r.sourceCitation,
      lessonTitle,
      origin: 'import_excel',
    });
    if (!v.ok || !v.normalized || !lessonTitle) {
      invalidRows.push({ source: 'DienKhuyet', row: rowNo, errors: lessonTitle ? v.errors : ['Thiếu lessonTitle.', ...v.errors] });
      return;
    }
    items.push({ grade: normalizeGradeValue(r.grade), lessonTitle, bucket: 'worksheetExercises', item: v.normalized, sourceLabel: `DienKhuyet #${rowNo}` });
  });

  // 5. NoiCot -> matchingPairs
  getRows('NoiCot').forEach((r, idx) => {
    const rowNo = idx + 2;
    const lessonTitle = String(r.lessonTitle || '').trim();
    const v = validateLibraryItem('matchingPairs', {
      leftText: r.leftText,
      rightText: r.rightText,
      cognitiveLevel: r.cognitiveLevel,
      explanation: r.explanation,
      knowledgeId: r.knowledgeId,
      sourceCitation: r.sourceCitation,
      lessonTitle,
      origin: 'import_excel',
    });
    if (!v.ok || !v.normalized || !lessonTitle) {
      invalidRows.push({ source: 'NoiCot', row: rowNo, errors: lessonTitle ? v.errors : ['Thiếu lessonTitle.', ...v.errors] });
      return;
    }
    items.push({ grade: normalizeGradeValue(r.grade), lessonTitle, bucket: 'matchingPairs', item: v.normalized, sourceLabel: `NoiCot #${rowNo}` });
  });

  // 6. SapXep -> sequenceItems + worksheetExercises(ordering)
  getRows('SapXep').forEach((r, idx) => {
    const rowNo = idx + 2;
    const lessonTitle = String(r.lessonTitle || '').trim();
    const steps = splitPipeList(r.steps);
    const v = validateLibraryItem('sequenceItems', {
      prompt: r.prompt,
      steps,
      cognitiveLevel: r.cognitiveLevel,
      explanation: r.explanation,
      knowledgeId: r.knowledgeId,
      sourceCitation: r.sourceCitation,
      lessonTitle,
      origin: 'import_excel',
    });
    if (!v.ok || !v.normalized || !lessonTitle) {
      invalidRows.push({ source: 'SapXep', row: rowNo, errors: lessonTitle ? v.errors : ['Thiếu lessonTitle.', ...v.errors] });
      return;
    }
    const grade = normalizeGradeValue(r.grade);
    items.push({ grade, lessonTitle, bucket: 'sequenceItems', item: v.normalized, sourceLabel: `SapXep #${rowNo}` });
    const exV = validateLibraryItem('worksheetExercises', {
      type: 'ordering',
      questionText: v.normalized.prompt,
      orderingItems: v.normalized.steps,
      cognitiveLevel: v.normalized.cognitiveLevel,
      explanation: v.normalized.explanation,
      knowledgeId: v.normalized.knowledgeId,
      sourceCitation: v.normalized.sourceCitation,
      lessonTitle,
      origin: 'import_excel',
    });
    if (exV.ok && exV.normalized) {
      items.push({ grade, lessonTitle, bucket: 'worksheetExercises', item: exV.normalized, sourceLabel: `SapXep #${rowNo}` });
    }
  });

  // 7. OChu -> crosswordItems
  getRows('OChu').forEach((r, idx) => {
    const rowNo = idx + 2;
    const lessonTitle = String(r.lessonTitle || '').trim();
    const v = validateLibraryItem('crosswordItems', {
      displayAnswer: r.displayAnswer || r.answer,
      answer: r.answer || r.displayAnswer,
      clue: r.clue,
      cognitiveLevel: r.cognitiveLevel,
      explanation: r.explanation,
      knowledgeId: r.knowledgeId,
      sourceCitation: r.sourceCitation,
      lessonTitle,
      origin: 'import_excel',
    });
    if (!v.ok || !v.normalized || !lessonTitle) {
      invalidRows.push({ source: 'OChu', row: rowNo, errors: lessonTitle ? v.errors : ['Thiếu lessonTitle.', ...v.errors] });
      return;
    }
    items.push({ grade: normalizeGradeValue(r.grade), lessonTitle, bucket: 'crosswordItems', item: v.normalized, sourceLabel: `OChu #${rowNo}` });
  });

  // 8. LatThe -> memoryPairs
  getRows('LatThe').forEach((r, idx) => {
    const rowNo = idx + 2;
    const lessonTitle = String(r.lessonTitle || '').trim();
    const v = validateLibraryItem('memoryPairs', {
      cardAText: r.cardAText,
      cardBText: r.cardBText,
      pairType: r.pairType,
      cognitiveLevel: r.cognitiveLevel,
      explanation: r.explanation,
      knowledgeId: r.knowledgeId,
      sourceCitation: r.sourceCitation,
      lessonTitle,
      origin: 'import_excel',
    });
    if (!v.ok || !v.normalized || !lessonTitle) {
      invalidRows.push({ source: 'LatThe', row: rowNo, errors: lessonTitle ? v.errors : ['Thiếu lessonTitle.', ...v.errors] });
      return;
    }
    items.push({ grade: normalizeGradeValue(r.grade), lessonTitle, bucket: 'memoryPairs', item: v.normalized, sourceLabel: `LatThe #${rowNo}` });
  });

  // 9. ThucHanh -> worksheetExercises(practice_task / short_answer)
  getRows('ThucHanh').forEach((r, idx) => {
    const rowNo = idx + 2;
    const lessonTitle = String(r.lessonTitle || '').trim();
    const exType = r.type === 'short_answer' ? 'short_answer' : 'practice_task';
    const v = validateLibraryItem('worksheetExercises', {
      type: exType,
      questionText: r.questionText,
      practiceSteps: splitPipeList(r.steps),
      teacherAnswerKey: r.teacherAnswerKey,
      rubric: r.rubric,
      cognitiveLevel: r.cognitiveLevel,
      explanation: r.explanation,
      knowledgeId: r.knowledgeId,
      sourceCitation: r.sourceCitation,
      lessonTitle,
      origin: 'import_excel',
    });
    if (!v.ok || !v.normalized || !lessonTitle) {
      invalidRows.push({ source: 'ThucHanh', row: rowNo, errors: lessonTitle ? v.errors : ['Thiếu lessonTitle.', ...v.errors] });
      return;
    }
    items.push({ grade: normalizeGradeValue(r.grade), lessonTitle, bucket: 'worksheetExercises', item: v.normalized, sourceLabel: `ThucHanh #${rowNo}` });
  });

  return {
    materials,
    items,
    invalidRows,
    totalValid: materials.length + items.length,
    totalInvalid: invalidRows.length,
  };
}

export function parseLibraryJsonText(rawText: string, fallbackGrade?: GradeLevel, fallbackLesson?: string): ImportParseResult {
  const materials: ParsedImportMaterial[] = [];
  const items: ParsedImportBucketItem[] = [];
  const invalidRows: Array<{ source: string; row: number; errors: string[] }> = [];

  let parsed: any;
  try {
    const cleaned = String(rawText || '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '');
    parsed = JSON.parse(cleaned);
  } catch (err: any) {
    return {
      materials: [],
      items: [],
      invalidRows: [{ source: 'JSON', row: 1, errors: [`Cú pháp JSON không hợp lệ: ${err?.message || 'Lỗi parse'}`] }],
      totalValid: 0,
      totalInvalid: 1,
    };
  }

  if (Array.isArray(parsed?.materials)) {
    parsed.materials.forEach((m: any, idx: number) => {
      const lessonTitle = String(m?.lessonTitle || fallbackLesson || '').trim();
      const coreKnowledge = splitPipeList(m?.coreKnowledge);
      const learningOutcomes = splitPipeList(m?.learningOutcomes);
      const questionThemes = splitPipeList(m?.questionThemes);
      const rawSummary = String(m?.rawSummary || '').trim();
      const errs: string[] = [];
      if (!lessonTitle) errs.push('Thiếu lessonTitle.');
      if (coreKnowledge.length === 0) errs.push('Thiếu coreKnowledge.');
      if (learningOutcomes.length === 0) errs.push('Thiếu learningOutcomes.');
      if (questionThemes.length === 0) errs.push('Thiếu questionThemes.');
      if (!rawSummary) errs.push('Thiếu rawSummary.');
      if (errs.length > 0) {
        invalidRows.push({ source: 'materials', row: idx + 1, errors: errs });
      } else {
        materials.push({
          grade: normalizeGradeValue(m?.grade || fallbackGrade),
          bookSeries: String(m?.bookSeries || 'Kết nối tri thức').trim(),
          lessonTitle,
          documentVersion: String(m?.documentVersion || 'v1').trim(),
          schoolYear: String(m?.schoolYear || getSchoolYear(m?.createdAt)).trim(),
          coreKnowledge,
          learningOutcomes,
          questionThemes,
          rawSummary,
        });
      }
    });
  }

  const buckets: LibraryQuestionBucket[] = [
    'questions',
    'matchingPairs',
    'sequenceItems',
    'crosswordItems',
    'memoryPairs',
    'worksheetExercises',
  ];
  if (Array.isArray(parsed?.items)) {
    parsed.items.forEach((rawItem: any, idx: number) => {
      const bucket = String(rawItem?.bucket || '').trim() as LibraryQuestionBucket;
      if (!buckets.includes(bucket)) {
        invalidRows.push({
          source: 'items',
          row: idx + 1,
          errors: [`Trường "bucket" không hợp lệ (${bucket || 'trống'}). Chỉ chấp nhận: ${buckets.join(', ')}.`],
        });
        return;
      }
      const lessonTitle = String(rawItem?.lessonTitle || fallbackLesson || '').trim();
      const grade = normalizeGradeValue(rawItem?.grade || fallbackGrade);
      const v = validateLibraryItem(bucket, { ...rawItem, origin: 'import_json', lessonTitle });
      if (!v.ok || !v.normalized || !lessonTitle) {
        invalidRows.push({
          source: bucket,
          row: idx + 1,
          errors: lessonTitle ? v.errors : ['Thiếu lessonTitle.', ...v.errors],
        });
        return;
      }
      items.push({ grade, lessonTitle, bucket, item: v.normalized, sourceLabel: `JSON ${bucket} #${idx + 1}` });
    });
  } else {
    const itemContainer = parsed?.items && typeof parsed.items === 'object' ? parsed.items : parsed;
    for (const bucket of buckets) {
      const arr = itemContainer?.[bucket];
      if (!Array.isArray(arr)) continue;
      arr.forEach((rawItem: any, idx: number) => {
        const lessonTitle = String(rawItem?.lessonTitle || fallbackLesson || '').trim();
        const grade = normalizeGradeValue(rawItem?.grade || fallbackGrade);
        const v = validateLibraryItem(bucket, { ...rawItem, origin: 'import_json', lessonTitle });
        if (!v.ok || !v.normalized || !lessonTitle) {
          invalidRows.push({
            source: bucket,
            row: idx + 1,
            errors: lessonTitle ? v.errors : ['Thiếu lessonTitle.', ...v.errors],
          });
          return;
        }
        items.push({ grade, lessonTitle, bucket, item: v.normalized, sourceLabel: `JSON ${bucket} #${idx + 1}` });
      });
    }
  }

  return {
    materials,
    items,
    invalidRows,
    totalValid: materials.length + items.length,
    totalInvalid: invalidRows.length,
  };
}

// ======================================================
// EXPORT (EXCEL & BACKUP JSON)
// ======================================================

export function exportLibraryToExcelWorkbook(
  materials: LessonMaterial[],
  bankEntries: LibraryQuestionBankEntry[]
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      materials.map((m) => ({
        id: m.id,
        grade: m.grade,
        bookSeries: m.bookSeries || m.analysis?.detectedBookSeries || '',
        lessonTitle: m.lessonTitle,
        documentVersion: m.documentVersion || m.analysis?.analysisVersion || 'v1',
        schoolYear: m.schoolYear || '',
        confirmed: m.analysis?.isConfirmedByTeacher ? 'Đã xác nhận' : 'Chưa xác nhận',
        coreKnowledge: (m.analysis?.coreKnowledge || [])
          .map((k: any) => (typeof k === 'string' ? k : k?.content || ''))
          .filter(Boolean)
          .join(' | '),
        learningOutcomes: (m.analysis?.learningOutcomes || [])
          .map((y: any) => (typeof y === 'string' ? y : y?.outcome || ''))
          .filter(Boolean)
          .join(' | '),
        questionThemes: (m.analysis?.questionThemes || [])
          .map((c: any) => (typeof c === 'string' ? c : c?.theme || ''))
          .filter(Boolean)
          .join(' | '),
        rawSummary: m.analysis?.rawSummary || '',
        updatedAt: m.updatedAt,
      }))
    ),
    'PhanTich4Khung'
  );

  const flatten = (bucket: LibraryQuestionBucket) =>
    bankEntries.filter((e) => e.bucket === bucket).flatMap((e) => (e.items || []).map((it) => ({ entry: e, it })));

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      flatten('questions').map(({ entry, it }) => ({
        grade: entry.grade,
        lessonTitle: entry.lessonTitle,
        question: it.question,
        optionA: it.options?.[0] || '',
        optionB: it.options?.[1] || '',
        optionC: it.options?.[2] || '',
        optionD: it.options?.[3] || '',
        correctOption: ['A', 'B', 'C', 'D'][it.correctAnswerIndex] || 'A',
        cognitiveLevel: it.cognitiveLevel || 'Nhận biết',
        explanation: it.explanation || '',
        knowledgeId: it.knowledgeId || '',
        sourceCitation: it.sourceCitation || '',
        origin: it.origin || 'library',
      }))
    ),
    'TracNghiem'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      flatten('matchingPairs').map(({ entry, it }) => ({
        grade: entry.grade,
        lessonTitle: entry.lessonTitle,
        leftText: it.leftText,
        rightText: it.rightText,
        cognitiveLevel: it.cognitiveLevel || 'Nhận biết',
        explanation: it.explanation || '',
        knowledgeId: it.knowledgeId || '',
        sourceCitation: it.sourceCitation || '',
      }))
    ),
    'NoiCot'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      flatten('sequenceItems').map(({ entry, it }) => ({
        grade: entry.grade,
        lessonTitle: entry.lessonTitle,
        prompt: it.prompt,
        steps: (it.steps || []).join(' | '),
        cognitiveLevel: it.cognitiveLevel || 'Thông hiểu',
        explanation: it.explanation || '',
        knowledgeId: it.knowledgeId || '',
        sourceCitation: it.sourceCitation || '',
      }))
    ),
    'SapXep'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      flatten('crosswordItems').map(({ entry, it }) => ({
        grade: entry.grade,
        lessonTitle: entry.lessonTitle,
        displayAnswer: it.displayAnswer || it.answer,
        clue: it.clue,
        cognitiveLevel: it.cognitiveLevel || 'Nhận biết',
        explanation: it.explanation || '',
        knowledgeId: it.knowledgeId || '',
        sourceCitation: it.sourceCitation || '',
      }))
    ),
    'OChu'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      flatten('memoryPairs').map(({ entry, it }) => ({
        grade: entry.grade,
        lessonTitle: entry.lessonTitle,
        cardAText: it.cardA?.text || '',
        cardBText: it.cardB?.text || '',
        pairType: it.pairType || 'term_usage',
        cognitiveLevel: it.cognitiveLevel || 'Nhận biết',
        explanation: it.explanation || '',
        knowledgeId: it.knowledgeId || '',
        sourceCitation: it.sourceCitation || '',
      }))
    ),
    'LatThe'
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      flatten('worksheetExercises').map(({ entry, it }) => ({
        grade: entry.grade,
        lessonTitle: entry.lessonTitle,
        type: it.type,
        questionText: it.questionText || it.content,
        options: (it.options || []).join(' | '),
        teacherAnswerKey: it.teacherAnswerKey || '',
        cognitiveLevel: it.cognitiveLevel || 'Nhận biết',
        explanation: it.explanation || '',
        knowledgeId: it.knowledgeId || '',
        sourceCitation: it.sourceCitation || '',
      }))
    ),
    'PhieuHocTap'
  );

  return wb;
}

// ======================================================
// DETERMINISTIC NO-AI GAME & WORKSHEET BUILDERS
// ======================================================

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Strictly builds a GameItem from the game's OWN dataBucket in the question bank.
 * NEVER converts MCQs into matching/crossword/memory/sequence! Zero Gemini calls.
 */
export function buildGameFromLibraryItems(params: {
  grade: GradeLevel;
  lessonTitle: string;
  gameType: GameType;
  difficulty: 'Dễ' | 'Vừa' | 'Thử thách';
  requestedCount: number;
  pool: any[];
  selectedIds?: string[];
  selectionMode?: 'random' | 'manual';
  sourceMaterialId?: string;
  analysisVersion?: string;
  onlyApproved?: boolean;
}): {
  ok: boolean;
  game?: GameItem;
  availableCount: number;
  missingCount: number;
  unapprovedSkippedCount: number;
  metadataMismatchSkippedCount: number;
  warning?: string;
  error?: string;
} {
  const meta = getGameTypeMeta(params.gameType);
  const bucket = getGameDataBucket(params.gameType);
  const requireApproved = params.onlyApproved !== false;
  const deduped: any[] = [];
  const seen = new Set<string>();
  let unapprovedSkippedCount = 0;
  let metadataMismatchSkippedCount = 0;

  for (const item of params.pool || []) {
    if (!item || typeof item !== 'object') continue;
    const scopeOk = matchesLibraryItemScope(item, {
      grade: params.grade,
      lessonTitle: params.lessonTitle,
      sourceMaterialId: params.sourceMaterialId,
      analysisVersion: params.analysisVersion,
    });
    if (!scopeOk) {
      metadataMismatchSkippedCount++;
      continue;
    }
    if (requireApproved && !isLibraryItemApprovedByTeacher(item)) {
      unapprovedSkippedCount++;
      continue;
    }
    const key = getLibraryItemDedupKey(bucket, item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  const availableCount = deduped.length;
  if (availableCount === 0) {
    const reasonParts: string[] = [];
    if (unapprovedSkippedCount > 0) {
      reasonParts.push(`có ${unapprovedSkippedCount} mục chưa được giáo viên duyệt`);
    }
    if (metadataMismatchSkippedCount > 0) {
      reasonParts.push(`bỏ qua ${metadataMismatchSkippedCount} mục lệch khối/bài học/tài liệu nguồn/phiên bản`);
    }
    const detail = reasonParts.length > 0 ? ` (${reasonParts.join('; ')})` : '';
    return {
      ok: false,
      availableCount: 0,
      missingCount: params.requestedCount,
      unapprovedSkippedCount,
      metadataMismatchSkippedCount,
      error: `Ngân hàng học liệu chưa có ${meta.unitLabel} ĐÃ ĐƯỢC GIÁO VIÊN DUYỆT phù hợp cho trò chơi "${meta.shortName}"${detail}. Hệ thống không tự động duyệt câu hỏi — vui lòng duyệt trong Kho học liệu hoặc chủ động chuyển sang chế độ AI.`,
    };
  }

  let chosen: any[];
  if (params.selectionMode === 'manual' && Array.isArray(params.selectedIds) && params.selectedIds.length > 0) {
    const idSet = new Set(params.selectedIds);
    chosen = deduped.filter((it) => idSet.has(String(it.id)));
  } else {
    chosen = shuffleArray(deduped).slice(0, params.requestedCount);
  }

  if (chosen.length === 0) {
    return {
      ok: false,
      availableCount,
      missingCount: params.requestedCount,
      unapprovedSkippedCount,
      metadataMismatchSkippedCount,
      error: 'Bạn chưa chọn mục đã duyệt nào phù hợp để tạo trò chơi.',
    };
  }

  const missingCount = Math.max(0, params.requestedCount - chosen.length);
  const warnings: string[] = [];
  if (missingCount > 0) {
    warnings.push(
      `Kho hiện có ${availableCount} ${meta.unitLabel} đã duyệt phù hợp (ít hơn yêu cầu ${params.requestedCount}). Đã tạo trò chơi với ${chosen.length} ${meta.unitLabel} — không tự chuyển đổi dạng khác và không gọi AI.`
    );
  }
  if (unapprovedSkippedCount > 0) {
    warnings.push(`Đã bỏ qua ${unapprovedSkippedCount} mục chưa duyệt (draft / chờ kiểm tra).`);
  }
  const warning = warnings.length > 0 ? warnings.join(' ') : undefined;

  const game: GameItem = {
    id: `game-lib-${params.gameType}-${Date.now()}`,
    title: `${meta.shortName}: ${params.lessonTitle}`,
    grade: params.grade,
    lessonTitle: params.lessonTitle,
    gameType: params.gameType,
    difficulty: params.difficulty,
    questions: bucket === 'questions' ? (chosen as GameQuestion[]) : [],
    memoryPairs: bucket === 'memoryPairs' ? (chosen as MemoryCardPair[]) : undefined,
    matchingPairs: bucket === 'matchingPairs' ? (chosen as MatchingPair[]) : undefined,
    sequenceItems: bucket === 'sequenceItems' ? (chosen as SequenceTask[]) : undefined,
    crosswordItems: bucket === 'crosswordItems' ? (chosen as CrosswordEntry[]) : undefined,
    timePerQuestionSeconds: meta.defaultTimeSeconds,
    createdAt: new Date().toISOString(),
    sourceMaterialId: params.sourceMaterialId,
    analysisVersion: params.analysisVersion,
    requestedCount: params.requestedCount,
    actualCount: chosen.length,
    generationWarning: warning,
    cacheHit: true,
    generationSource: 'library',
    durationMs: 0,
    modelUsed: 'Kho học liệu (0 lượt gọi AI)',
  };

  return {
    ok: true,
    game,
    availableCount,
    missingCount,
    unapprovedSkippedCount,
    metadataMismatchSkippedCount,
    warning,
  };
}

/**
 * Deterministic no-AI Worksheet builder from questionBank items.
 * Supports count, allowed exercise types, cognitive level filter, random or manual selection.
 */
export function buildWorksheetFromLibraryItems(params: {
  schoolName: string;
  grade: GradeLevel;
  lessonTitle: string;
  studentType: Worksheet['studentType'];
  requestedCount: number;
  pool: WorksheetExercise[];
  allowedTypes?: WorksheetExercise['type'][];
  cognitiveFilter?: Array<'Nhận biết' | 'Thông hiểu' | 'Vận dụng'>;
  selectionMode?: 'random' | 'manual';
  selectedIds?: string[];
  sourceMaterialId?: string;
  sourceMaterialName?: string;
  analysisVersion?: string;
  onlyApproved?: boolean;
}): {
  ok: boolean;
  worksheet?: Worksheet;
  availableCount: number;
  missingCount: number;
  unapprovedSkippedCount: number;
  metadataMismatchSkippedCount: number;
  warning?: string;
  error?: string;
} {
  const requireApproved = params.onlyApproved !== false;
  const seen = new Set<string>();
  const filtered: WorksheetExercise[] = [];
  let unapprovedSkippedCount = 0;
  let metadataMismatchSkippedCount = 0;

  for (const ex of params.pool || []) {
    if (!ex || typeof ex !== 'object') continue;
    const scopeOk = matchesLibraryItemScope(ex, {
      grade: params.grade,
      lessonTitle: params.lessonTitle,
      sourceMaterialId: params.sourceMaterialId,
      analysisVersion: params.analysisVersion,
    });
    if (!scopeOk) {
      metadataMismatchSkippedCount++;
      continue;
    }
    if (requireApproved && !isLibraryItemApprovedByTeacher(ex)) {
      unapprovedSkippedCount++;
      continue;
    }
    if (params.allowedTypes && params.allowedTypes.length > 0 && !params.allowedTypes.includes(ex.type)) {
      continue;
    }
    if (
      params.cognitiveFilter &&
      params.cognitiveFilter.length > 0 &&
      ex.cognitiveLevel &&
      !params.cognitiveFilter.includes(ex.cognitiveLevel)
    ) {
      continue;
    }
    const dKey = getLibraryItemDedupKey('worksheetExercises', ex);
    if (!dKey || seen.has(dKey)) continue;
    seen.add(dKey);
    filtered.push(ex);
  }

  const availableCount = filtered.length;
  if (availableCount === 0) {
    const reasonParts: string[] = [];
    if (unapprovedSkippedCount > 0) {
      reasonParts.push(`có ${unapprovedSkippedCount} bài tập chưa được giáo viên duyệt`);
    }
    if (metadataMismatchSkippedCount > 0) {
      reasonParts.push(`bỏ qua ${metadataMismatchSkippedCount} bài tập lệch khối/bài học/tài liệu nguồn/phiên bản`);
    }
    const detail = reasonParts.length > 0 ? ` (${reasonParts.join('; ')})` : '';
    return {
      ok: false,
      availableCount: 0,
      missingCount: params.requestedCount,
      unapprovedSkippedCount,
      metadataMismatchSkippedCount,
      error: `Kho học liệu chưa có bài tập ĐÃ ĐƯỢC GIÁO VIÊN DUYỆT phù hợp với bộ lọc hiện tại${detail}. Hệ thống không tự động duyệt câu hỏi — vui lòng duyệt trong Kho học liệu hoặc chủ động chuyển sang chế độ AI.`,
    };
  }

  let chosen: WorksheetExercise[];
  if (params.selectionMode === 'manual' && Array.isArray(params.selectedIds) && params.selectedIds.length > 0) {
    const idSet = new Set(params.selectedIds);
    chosen = filtered.filter((ex) => idSet.has(String(ex.id)));
  } else {
    chosen = shuffleArray(filtered).slice(0, params.requestedCount);
  }

  if (chosen.length === 0) {
    return {
      ok: false,
      availableCount,
      missingCount: params.requestedCount,
      unapprovedSkippedCount,
      metadataMismatchSkippedCount,
      error: 'Bạn chưa chọn câu hỏi đã duyệt nào để tạo phiếu học tập.',
    };
  }

  const missingCount = Math.max(0, params.requestedCount - chosen.length);
  const warnings: string[] = [];
  if (missingCount > 0) {
    warnings.push(
      `Kho hiện có ${availableCount} bài tập đã duyệt phù hợp (ít hơn yêu cầu ${params.requestedCount}). Đã tạo phiếu với ${chosen.length} bài tập — không gọi AI.`
    );
  }
  if (unapprovedSkippedCount > 0) {
    warnings.push(`Đã bỏ qua ${unapprovedSkippedCount} bài tập chưa duyệt (draft / chờ kiểm tra).`);
  }
  const warning = warnings.length > 0 ? warnings.join(' ') : undefined;

  const perScore = Number((10 / Math.max(1, chosen.length)).toFixed(2));
  const scoredExercises: WorksheetExercise[] = chosen.map((ex, i) => {
    const explicitlyApproved = isLibraryItemApprovedByTeacher(ex);
    return {
      ...ex,
      id: ex.id || `lib-ex-${Date.now()}-${i + 1}`,
      title: ex.title || `Bài ${i + 1}`,
      scoreValue: ex.scoreValue && ex.scoreValue > 0 ? ex.scoreValue : perScore,
      isValid: true,
      isApproved: explicitlyApproved,
    };
  });
  const allApproved = scoredExercises.every((ex) => ex.isApproved === true);

  const formatDist = {
    multiple_choice: 0,
    true_false: 0,
    fill_in_blank: 0,
    matching: 0,
    ordering: 0,
    short_answer: 0,
    practice_task: 0,
  };
  const cogDist = { recognition: 0, understanding: 0, application: 0 };
  for (const ex of scoredExercises) {
    if (ex.type in formatDist) formatDist[ex.type as keyof typeof formatDist]++;
    if (ex.cognitiveLevel === 'Thông hiểu') cogDist.understanding++;
    else if (ex.cognitiveLevel === 'Vận dụng') cogDist.application++;
    else cogDist.recognition++;
  }

  const worksheet: Worksheet = {
    id: `ws-lib-${Date.now()}`,
    schoolName: params.schoolName || 'TRƯỜNG TIỂU HỌC LẠC LONG QUÂN',
    grade: params.grade,
    lessonTitle: params.lessonTitle,
    studentType: params.studentType,
    exercises: scoredExercises,
    sourceMaterialId: params.sourceMaterialId,
    sourceMaterialName: params.sourceMaterialName,
    analysisVersion: params.analysisVersion,
    requestedCount: params.requestedCount,
    actualCount: scoredExercises.length,
    generationWarning: warning,
    isApprovedByTeacher: allApproved,
    formatDistribution: formatDist,
    cognitiveDistribution: cogDist,
    cacheHit: true,
    generationSource: 'library',
    durationMs: 0,
    modelUsed: 'Kho học liệu (0 lượt gọi AI)',
    createdAt: new Date().toISOString(),
  };

  return {
    ok: true,
    worksheet,
    availableCount,
    missingCount,
    unapprovedSkippedCount,
    metadataMismatchSkippedCount,
    warning,
  };
}
