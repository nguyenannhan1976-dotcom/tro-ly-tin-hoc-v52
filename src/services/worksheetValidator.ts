import { WorksheetExercise, GradeLevel } from '../types';

export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  repairedExercises: WorksheetExercise[];
}

/**
 * List of generic instruction phrases that must NEVER be used as the actual question text.
 * When any of these are detected as `questionText`, the validator replaces them with the
 * genuine curriculum knowledge question for that lesson.
 */
export const DISALLOWED_QUESTION_TEXTS = [
  'em hãy khoanh tròn vào chữ cái a, b, c hoặc d đúng trước câu trả lời đúng nhất.',
  'em hãy khoanh tròn vào chữ cái a, b, c hoặc d đúng trước câu trả lời đúng nhất:',
  'em hãy khoanh tròn vào đáp án đúng.',
  'em hãy khoanh tròn vào đáp án đúng:',
  'chọn phương án đúng nhất.',
  'chọn phương án đúng nhất:',
  'chọn một đáp án đúng.',
  'chọn một đáp án đúng:',
  'khoanh tròn vào chữ cái đặt trước câu trả lời đúng.',
  'khoanh tròn vào chữ cái đặt trước câu trả lời đúng:',
  'em hãy đọc kỹ nhận định dưới đây và đánh dấu (đ) nếu đúng, đánh dấu (s) nếu sai:',
  'đọc kỹ nhận định dưới đây và đánh dấu (đ) nếu đúng, đánh dấu (s) nếu sai:',
  'đánh dấu đ nếu đúng, s nếu sai.',
  'em hãy nối nội dung ở cột a với nội dung tương ứng ở cột b:',
  'nối nội dung ở cột a với nội dung tương ứng ở cột b:',
  'nối các nội dung tương ứng.',
  'nối các nội dung tương ứng:',
  'điền từ thích hợp vào chỗ trống.',
  'điền từ thích hợp vào chỗ trống:',
  'em hãy chọn các từ thích hợp trong khung điền vào chỗ chấm (....) để hoàn thành câu:',
  'em hãy chọn các từ thích hợp trong khung điền vào chỗ chấm:',
  'sắp xếp thứ tự các bước thực hiện.',
  'sắp xếp các bước thực hiện thao tác trên máy tính:',
  'trả lời câu hỏi sau.',
  'trả lời câu hỏi sau:',
  'em hãy suy nghĩ và viết câu trả lời ngắn gọn, đầy đủ ý vào phần bên dưới:',
  'nhiệm vụ thực hành trên máy vi tính',
  'nắm vững kiến thức trọng tâm.',
  'thực hiện theo đúng quy trình và hướng dẫn an toàn.',
  'câu hỏi trắc nghiệm',
  'trắc nghiệm chọn phương án đúng',
];

/**
 * Safely converts a primitive scalar (string or finite number) into a trimmed string.
 * NEVER turns objects/arrays into "[object Object]" or null/undefined into "null"/"undefined".
 */
export function asCleanString(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/**
 * Normalizes a potentially messy value (array of strings/objects, or comma/newline string) into string[].
 */
export function normalizeStringArray(value: unknown, splitDelimiters = false): string[] {
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const item of value) {
      if (typeof item === 'string') {
        const s = item.trim();
        if (s) out.push(s);
      } else if (typeof item === 'number' && Number.isFinite(item)) {
        out.push(String(item));
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const text =
          asCleanString(obj.text) ||
          asCleanString(obj.label) ||
          asCleanString(obj.step) ||
          asCleanString(obj.option) ||
          asCleanString(obj.value) ||
          asCleanString(obj.word) ||
          asCleanString(obj.name) ||
          asCleanString(obj.title) ||
          asCleanString(obj.content) ||
          asCleanString(obj.description);
        if (text) out.push(text);
      }
    }
    return out;
  }
  if (typeof value === 'string' && splitDelimiters) {
    const trimmed = value.trim();
    if (!trimmed) return [];
    const sep = trimmed.includes('\n') ? /\r?\n+/ : /\s*[,;|•]\s*/;
    return trimmed
      .split(sep)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Normalizes matching pairs from tuples, object arrays, or parallel column objects.
 */
export function normalizeMatchingPairs(value: unknown): [string, string][] {
  const pairs: [string, string][] = [];
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (Array.isArray(entry) && entry.length >= 2) {
        const left = asCleanString(entry[0]) || extractItemText(entry[0]);
        const right = asCleanString(entry[1]) || extractItemText(entry[1]);
        if (left && right) pairs.push([left, right]);
      } else if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        if (obj.__fsArray === true && Array.isArray(obj.items) && obj.items.length >= 2) {
          const left = asCleanString(obj.items[0]) || extractItemText(obj.items[0]);
          const right = asCleanString(obj.items[1]) || extractItemText(obj.items[1]);
          if (left && right) pairs.push([left, right]);
          continue;
        }
        const left =
          asCleanString(obj.left) ||
          asCleanString(obj.leftText) ||
          asCleanString(obj.colA) ||
          asCleanString(obj.columnA) ||
          asCleanString(obj.a) ||
          asCleanString(obj.term) ||
          asCleanString(obj.item) ||
          asCleanString(obj.prompt) ||
          extractItemText(obj.cardA);
        const right =
          asCleanString(obj.right) ||
          asCleanString(obj.rightText) ||
          asCleanString(obj.colB) ||
          asCleanString(obj.columnB) ||
          asCleanString(obj.b) ||
          asCleanString(obj.definition) ||
          asCleanString(obj.meaning) ||
          asCleanString(obj.match) ||
          asCleanString(obj.description) ||
          extractItemText(obj.cardB);
        if (left && right) pairs.push([left, right]);
      } else if (typeof entry === 'string') {
        const m = entry.split(/[-–➔>]{1,3}|----->|->|:/).map((p) => p.trim());
        if (m.length >= 2 && m[0] && m[1]) {
          pairs.push([m[0], m[1].replace(/^\[\s*|\s*\]$/g, '')]);
        }
      }
    }
    return pairs;
  }

  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const leftArr = normalizeStringArray(obj.columnA ?? obj.colA ?? obj.left ?? obj.a);
    const rightArr = normalizeStringArray(obj.columnB ?? obj.colB ?? obj.right ?? obj.b);
    const len = Math.min(leftArr.length, rightArr.length);
    for (let i = 0; i < len; i++) {
      if (leftArr[i] && rightArr[i]) pairs.push([leftArr[i], rightArr[i]]);
    }
  }
  return pairs;
}

function extractItemText(item: unknown): string {
  if (typeof item === 'string') return item.trim();
  if (typeof item === 'number' && Number.isFinite(item)) return String(item);
  if (item && typeof item === 'object') {
    const obj = item as Record<string, unknown>;
    return (
      asCleanString(obj.text) ||
      asCleanString(obj.step) ||
      asCleanString(obj.item) ||
      asCleanString(obj.value) ||
      asCleanString(obj.sentence) ||
      asCleanString(obj.statement) ||
      asCleanString(obj.prompt) ||
      asCleanString(obj.question) ||
      asCleanString(obj.label) ||
      asCleanString(obj.title) ||
      asCleanString(obj.name) ||
      asCleanString(obj.content) ||
      asCleanString(obj.description) ||
      ''
    );
  }
  return '';
}

/**
 * Structurally extracts readable text from `content` whether the AI returned a string,
 * array, structured object, null, or undefined. Never produces "[object Object]" or raw JSON.
 */
export function extractStructuredContentText(rawContent: unknown, type?: string): string {
  if (rawContent === null || rawContent === undefined) return '';
  if (typeof rawContent === 'string') return rawContent.trim();
  if (typeof rawContent === 'number' && Number.isFinite(rawContent)) return String(rawContent);

  if (Array.isArray(rawContent)) {
    const lines = rawContent
      .map((item) => {
        if (Array.isArray(item) && item.length >= 2) {
          const l = extractItemText(item[0]);
          const r = extractItemText(item[1]);
          return l && r ? `${l}   ----->   [ ${r} ]` : l || r;
        }
        return extractItemText(item);
      })
      .filter(Boolean);
    return lines.join('\n');
  }

  if (typeof rawContent === 'object') {
    const obj = rawContent as Record<string, unknown>;
    const directText =
      asCleanString(obj.questionText) ||
      asCleanString(obj.question) ||
      asCleanString(obj.statement) ||
      asCleanString(obj.sentence) ||
      asCleanString(obj.prompt) ||
      asCleanString(obj.text) ||
      asCleanString(obj.body) ||
      asCleanString(obj.content) ||
      asCleanString(obj.description);

    const parts: string[] = [];
    if (directText) parts.push(directText);

    if (type === 'practice_task' || obj.taskName || obj.steps) {
      const taskName = asCleanString(obj.taskName);
      if (taskName && !parts.includes(taskName)) parts.unshift(taskName);
      const steps = normalizeStringArray(obj.steps ?? obj.practiceSteps);
      if (steps.length > 0) parts.push(steps.join('\n'));
    }

    if (type === 'matching' || obj.pairs || obj.matchingPairs || (obj.columnA && obj.columnB)) {
      const pairs = normalizeMatchingPairs(obj.matchingPairs ?? obj.pairs ?? obj);
      if (pairs.length > 0) {
        parts.push(pairs.map((p) => `${p[0]}   ----->   [ ${p[1]} ]`).join('\n'));
      }
    }

    if (type === 'multiple_choice' || obj.options) {
      const opts = normalizeStringArray(obj.options);
      if (opts.length > 0) {
        const formatted = opts.map((opt, idx) =>
          /^[A-D][\.\:\)\-]/i.test(opt) ? opt : `${String.fromCharCode(65 + idx)}. ${opt}`
        );
        parts.push(formatted.join('\n'));
      }
    }

    if (type === 'ordering' || obj.orderingItems || obj.items) {
      const items = normalizeStringArray(obj.orderingItems ?? obj.items);
      if (items.length > 0) {
        parts.push(items.map((st) => `[   ]  ${st}`).join('\n'));
      }
    }

    if (obj.lines && Array.isArray(obj.lines)) {
      const lineStrs = normalizeStringArray(obj.lines);
      if (lineStrs.length > 0) parts.push(lineStrs.join('\n'));
    }

    return parts.filter(Boolean).join('\n').trim();
  }

  return '';
}

function normalizeAnswerKeyText(raw: unknown): string {
  const direct = asCleanString(raw);
  if (direct) return direct;
  if (Array.isArray(raw)) {
    return normalizeStringArray(raw).join('; ');
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const pieces = [
      asCleanString(obj.answer ?? obj.correctAnswer ?? obj.key ?? obj.text),
      asCleanString(obj.explanation ?? obj.reason),
      asCleanString(obj.rubric ?? obj.criteria ?? obj.scoring),
    ].filter(Boolean);
    return pieces.join(' — ');
  }
  return '';
}

function normalizeExerciseType(rawType: unknown): WorksheetExercise['type'] {
  const t = asCleanString(rawType).toLowerCase().replace(/[\s\-]+/g, '_');
  if (t === 'multiple_choice' || t === 'mcq' || t === 'choice' || t === 'trac_nghiem') return 'multiple_choice';
  if (t === 'true_false' || t === 'tf' || t === 'dung_sai') return 'true_false';
  if (t === 'matching' || t === 'match' || t === 'noi_cap' || t === 'noi_cot') return 'matching';
  if (t === 'ordering' || t === 'order' || t === 'sequence' || t === 'sap_xep') return 'ordering';
  if (t === 'fill_in_blank' || t === 'fill_blank' || t === 'fill_in_the_blank' || t === 'dien_khuyet') return 'fill_in_blank';
  if (t === 'practice_task' || t === 'practice' || t === 'thuc_hanh') return 'practice_task';
  if (t === 'reflection') return 'reflection';
  if (t === 'short_answer' || t === 'essay' || t === 'tu_luan') return 'short_answer';
  return 'short_answer';
}

function normalizeCorrectOption(raw: unknown, options: string[]): string | undefined {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 3) {
    return String.fromCharCode(65 + raw);
  }
  const s = asCleanString(raw).toUpperCase();
  if (!s) return undefined;
  if (/^[A-D]$/.test(s)) return s;
  const letterMatch = s.match(/^(?:ĐÁP ÁN(?:\s*ĐÚNG)?\s*(?:LÀ|:)?\s*)?([A-D])[\.\:\)\-\s]/i);
  if (letterMatch) return letterMatch[1].toUpperCase();
  if (options.length >= 4) {
    const idx = options.findIndex(
      (opt) => opt.replace(/^[A-D][\.\:\)\-]\s*/i, '').trim().toLowerCase() === s.toLowerCase()
    );
    if (idx >= 0 && idx <= 3) return String.fromCharCode(65 + idx);
  }
  return undefined;
}

function normalizeBooleanStatement(raw: unknown): boolean | undefined {
  if (typeof raw === 'boolean') return raw;
  const s = asCleanString(raw).toLowerCase();
  if (s === 'true' || s === 'đúng' || s === 'dung' || s === 'đ' || s === '1') return true;
  if (s === 'false' || s === 'sai' || s === 's' || s === '0') return false;
  return undefined;
}

/**
 * Normalizes a raw AI/API/storage exercise object into a strictly typed WorksheetExercise
 * at the ingestion boundary, preventing runtime errors like `content.split is not a function`
 * and eliminating undefined/null/[object Object] artifacts on the UI.
 */
export function normalizeWorksheetExercise(raw: any, index = 0): WorksheetExercise {
  const src: Record<string, any> = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const type = normalizeExerciseType(src.type);
  const rawContent = src.content;
  const contentObj: Record<string, any> | null =
    rawContent && typeof rawContent === 'object' && !Array.isArray(rawContent)
      ? (rawContent as Record<string, any>)
      : null;

  const contentText = extractStructuredContentText(rawContent, type);
  const title = asCleanString(src.title);
  const instruction = asCleanString(src.instruction);
  const rawQuestionText =
    asCleanString(src.questionText) ||
    asCleanString(src.question) ||
    asCleanString(src.statement) ||
    asCleanString(contentObj?.questionText) ||
    asCleanString(contentObj?.question) ||
    asCleanString(contentObj?.statement) ||
    asCleanString(contentObj?.sentence);

  // Safely merge nested structured fields if Gemini put them inside `content` object
  const options =
    normalizeStringArray(src.options).length > 0
      ? normalizeStringArray(src.options)
      : normalizeStringArray(contentObj?.options);

  const rawPairs = src.matchingPairs ?? src.pairs ?? contentObj?.matchingPairs ?? contentObj?.pairs ?? (contentObj?.columnA && contentObj?.columnB ? contentObj : undefined);
  const matchingPairs = normalizeMatchingPairs(rawPairs);

  const orderingItems =
    normalizeStringArray(src.orderingItems).length > 0
      ? normalizeStringArray(src.orderingItems)
      : normalizeStringArray(src.steps).length > 0 && type === 'ordering'
      ? normalizeStringArray(src.steps)
      : normalizeStringArray(contentObj?.orderingItems ?? contentObj?.items);

  const wordBank =
    normalizeStringArray(src.wordBank, true).length > 0
      ? normalizeStringArray(src.wordBank, true)
      : normalizeStringArray(contentObj?.wordBank, true);

  const rawDetails =
    src.practiceTaskDetails && typeof src.practiceTaskDetails === 'object'
      ? (src.practiceTaskDetails as Record<string, unknown>)
      : contentObj && (contentObj.taskName || contentObj.expectedProduct || contentObj.rubric)
      ? contentObj
      : null;

  const practiceSteps =
    normalizeStringArray(src.practiceSteps).length > 0
      ? normalizeStringArray(src.practiceSteps)
      : normalizeStringArray(rawDetails?.steps).length > 0
      ? normalizeStringArray(rawDetails?.steps)
      : normalizeStringArray(contentObj?.practiceSteps ?? contentObj?.steps);

  const practiceTaskDetails =
    rawDetails || type === 'practice_task'
      ? {
          taskName: asCleanString(rawDetails?.taskName) || rawQuestionText || title.replace(/^(Bài|Câu)\s*\d+[\.:]?\s*/i, '').trim() || 'Nhiệm vụ thực hành trên máy tính',
          steps: practiceSteps,
          expectedProduct: asCleanString(rawDetails?.expectedProduct) || 'Sản phẩm hoàn thành đúng yêu cầu bài học.',
          rubric: asCleanString(rawDetails?.rubric) || 'Thực hiện đúng các thao tác và yêu cầu của bài học.',
        }
      : undefined;

  const correctOption = normalizeCorrectOption(src.correctOption ?? src.correctAnswer ?? contentObj?.correctOption, options);
  const isTrueStatement = normalizeBooleanStatement(src.isTrueStatement ?? src.isTrue ?? contentObj?.isTrueStatement);
  const teacherAnswerKey = normalizeAnswerKeyText(src.teacherAnswerKey ?? src.answerKey ?? src.explanation);

  const cogRaw = asCleanString(src.cognitiveLevel);
  const cognitiveLevel: WorksheetExercise['cognitiveLevel'] =
    cogRaw === 'Nhận biết' || cogRaw === 'Thông hiểu' || cogRaw === 'Vận dụng' ? cogRaw : undefined;

  const scoreVal = Number(src.scoreValue);
  const answerLinesVal = Number(src.answerAreaLines);

  return {
    id: asCleanString(src.id) || `ex-${type}-${index + 1}-${Date.now()}`,
    type,
    title,
    instruction,
    questionText: rawQuestionText,
    content: contentText,
    ...(options.length > 0 ? { options } : {}),
    ...(correctOption ? { correctOption } : {}),
    ...(isTrueStatement !== undefined ? { isTrueStatement } : {}),
    ...(matchingPairs.length > 0 ? { matchingPairs } : {}),
    ...(asCleanString(src.columnALabel || contentObj?.columnALabel)
      ? { columnALabel: asCleanString(src.columnALabel || contentObj?.columnALabel) }
      : {}),
    ...(asCleanString(src.columnBLabel || contentObj?.columnBLabel)
      ? { columnBLabel: asCleanString(src.columnBLabel || contentObj?.columnBLabel) }
      : {}),
    ...(orderingItems.length > 0 ? { orderingItems } : {}),
    ...(wordBank.length > 0 ? { wordBank } : {}),
    ...(practiceSteps.length > 0 ? { practiceSteps } : {}),
    ...(practiceTaskDetails ? { practiceTaskDetails } : {}),
    ...(teacherAnswerKey ? { teacherAnswerKey } : {}),
    ...(Number.isFinite(scoreVal) && scoreVal > 0 ? { scoreValue: scoreVal } : {}),
    answerAreaLines:
      Number.isFinite(answerLinesVal) && answerLinesVal >= 0
        ? Math.floor(answerLinesVal)
        : type === 'short_answer'
        ? 3
        : type === 'reflection'
        ? 2
        : 0,
    ...(cognitiveLevel ? { cognitiveLevel } : {}),
    ...(asCleanString(src.sourceCitation) ? { sourceCitation: asCleanString(src.sourceCitation) } : {}),
    ...(asCleanString(src.learningOutcomeLink) ? { learningOutcomeLink: asCleanString(src.learningOutcomeLink) } : {}),
    ...(asCleanString(src.lessonTitle) ? { lessonTitle: asCleanString(src.lessonTitle) } : {}),
    ...(asCleanString(src.sourceMaterialId) ? { sourceMaterialId: asCleanString(src.sourceMaterialId) } : {}),
    ...(asCleanString(src.analysisVersion) ? { analysisVersion: asCleanString(src.analysisVersion) } : {}),
    ...(asCleanString(src.knowledgeId) ? { knowledgeId: asCleanString(src.knowledgeId) } : {}),
    ...(asCleanString(src.outcomeId) ? { outcomeId: asCleanString(src.outcomeId) } : {}),
    ...(asCleanString(src.themeId) ? { themeId: asCleanString(src.themeId) } : {}),
    ...(typeof src.isExtension === 'boolean' ? { isExtension: src.isExtension } : {}),
    ...(typeof src.isValid === 'boolean' ? { isValid: src.isValid } : {}),
    ...(typeof src.isApproved === 'boolean' ? { isApproved: src.isApproved } : {}),
    ...(Array.isArray(src.validationErrors)
      ? { validationErrors: normalizeStringArray(src.validationErrors) }
      : {}),
  };
}

/**
 * Check if a string is a generic instruction rather than a specific knowledge question.
 */
export function isGenericInstruction(text?: unknown): boolean {
  const safeText = asCleanString(text);
  if (safeText.length < 5) return true;
  const clean = safeText.toLowerCase().replace(/[:\.\?\!\s]+$/, '');

  if (DISALLOWED_QUESTION_TEXTS.some((disallowed) => clean === disallowed.replace(/[:\.\?\!\s]+$/, ''))) {
    return true;
  }

  // Regex patterns for generic instructions
  const instructionPatterns = [
    /^em hãy (khoanh|chọn|nối|điền|đọc|suy nghĩ|đánh số)/i,
    /^(khoanh tròn|chọn phương án|chọn đáp án|hãy chọn|hãy khoanh)/i,
    /^(nối nội dung|nối các|điền từ|điền vào|sắp xếp các bước)/i,
    /^(trả lời câu hỏi|viết câu trả lời|thực hành thao tác)/i,
    /^(đọc kỹ nhận định|đánh dấu đ|xác định đúng|đúng hay sai)/i,
  ];

  return instructionPatterns.some((pattern) => pattern.test(clean));
}

/**
 * Returns the effective, non-generic question text for an exercise.
 * Safely handles string, object, array, null, or undefined `content`.
 */
export function getEffectiveQuestionText(
  ex: WorksheetExercise,
  _lessonTitle: string = '',
  _grade: GradeLevel = 'Lớp 3'
): string {
  // 1. If explicit questionText is provided and is NOT a disallowed generic instruction
  const qText = asCleanString(ex?.questionText);
  if (qText.length > 10 && !isGenericInstruction(qText)) {
    return qText;
  }

  // 2. Try extracting safely from structured `content`
  const safeContent = extractStructuredContentText(ex?.content, ex?.type);
  if (safeContent.length > 0) {
    if (ex.type === 'multiple_choice') {
      const lines = safeContent.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      for (const line of lines) {
        if (!/^[A-D][\.\:\)\-]/i.test(line) && !isGenericInstruction(line) && line.length > 8) {
          return line.replace(/^❓\s*/, '').trim();
        }
      }
    } else if (ex.type === 'true_false') {
      const clean = safeContent.replace(/^\[\s*\]\s*/, '').replace(/^❓\s*/, '').trim();
      if (!isGenericInstruction(clean) && clean.length > 10) {
        return clean;
      }
    } else if (ex.type === 'fill_in_blank') {
      const clean = safeContent.replace(/^❓\s*/, '').trim();
      if (!isGenericInstruction(clean) && clean.length > 10) {
        return clean;
      }
    } else if (ex.type === 'matching') {
      const firstLine = safeContent.split(/\r?\n/)[0]?.trim() || '';
      if (!isGenericInstruction(firstLine) && !firstLine.includes('----->') && firstLine.length > 10) {
        return firstLine;
      }
      const pairs = normalizeMatchingPairs(ex.matchingPairs);
      if (pairs.length >= 2) {
        return `Nối cặp: ${pairs.map((p) => p[0]).slice(0, 3).join(', ')}`;
      }
    } else if (ex.type === 'ordering') {
      const firstLine = safeContent.split(/\r?\n/)[0]?.trim() || '';
      if (!firstLine.startsWith('[') && !isGenericInstruction(firstLine) && firstLine.length > 10) {
        return firstLine;
      }
      const items = normalizeStringArray(ex.orderingItems);
      if (items.length >= 2) {
        return `Sắp xếp các bước: ${items.slice(0, 2).join(' / ')}`;
      }
    } else if (ex.type === 'short_answer' || ex.type === 'reflection') {
      const clean = safeContent.replace(/^❓\s*/, '').trim();
      if (!isGenericInstruction(clean) && clean.length > 10) {
        return clean;
      }
    } else if (ex.type === 'practice_task') {
      const taskName = asCleanString(ex.practiceTaskDetails?.taskName);
      if (taskName && !isGenericInstruction(taskName)) {
        return taskName;
      }
      const firstLine = safeContent.split(/\r?\n/)[0]?.trim() || '';
      if (firstLine.length > 8 && !isGenericInstruction(firstLine)) {
        return firstLine;
      }
    }
  }

  // Fallback for structured types that have valid structured arrays even without `content`
  if (ex?.type === 'matching') {
    const pairs = normalizeMatchingPairs(ex.matchingPairs);
    if (pairs.length >= 2) {
      return `Nối cặp: ${pairs.map((p) => p[0]).slice(0, 3).join(', ')}`;
    }
  }
  if (ex?.type === 'ordering') {
    const items = normalizeStringArray(ex.orderingItems);
    if (items.length >= 2) {
      return `Sắp xếp các bước: ${items.slice(0, 2).join(' / ')}`;
    }
  }
  if (ex?.type === 'practice_task') {
    const taskName = asCleanString(ex.practiceTaskDetails?.taskName);
    if (taskName && !isGenericInstruction(taskName)) {
      return taskName;
    }
  }

  // 3. Return empty string if no valid question text was provided (ZERO generic fluff)
  return '';
}

export interface StrictValidationOptions {
  validKnowledgeIds?: string[];
  validOutcomeIds?: string[];
  validThemeIds?: string[];
  includeExtensionQuestions?: boolean;
  sourceReferenceText?: string;
}

/**
 * Các cụm từ rập khuôn / chung chung bị CẤM xuất hiện khi chưa có trong tài liệu nguồn thực tế.
 */
export const BANNED_GENERIC_PHRASES: string[] = [
  'nhận biết tên gọi và công dụng của các biểu tượng',
  'nhận biết tên gọi và công dụng của biểu tượng',
  'các bước thao tác đúng trình tự khi thực hành trên phần mềm',
  'bảo quản dữ liệu và phòng ngừa nguy cơ',
  'quy tắc thao tác chuẩn mực',
  'khái niệm và đặc điểm cốt lõi',
  'thực hiện theo đúng quy trình và hướng dẫn an toàn',
  'giữ an toàn điện và thiết bị phòng máy',
  'bảo quản tài sản chung của phòng tin học',
];

const UNGROUNDED_CLICHE_TERMS: string[] = [
  'cháy nổ',
  'điện giật',
  'mổ cò',
  'biểu tượng kẹp giấy',
];

export function hasBannedGenericPhrase(
  text: unknown = '',
  sourceReferenceText: unknown = '',
  lessonTitle: unknown = ''
): string | null {
  const lower = asCleanString(text).toLowerCase();
  const refLower = `${asCleanString(sourceReferenceText)} ${asCleanString(lessonTitle)}`.toLowerCase();
  if (!lower) return null;

  for (const phrase of BANNED_GENERIC_PHRASES) {
    if (lower.includes(phrase) && !refLower.includes(phrase)) {
      return `Chứa cụm từ rập khuôn chung chung không xuất phát từ bài học: "${phrase}"`;
    }
  }

  if (asCleanString(sourceReferenceText).length >= 50) {
    for (const term of UNGROUNDED_CLICHE_TERMS) {
      if (lower.includes(term) && !refLower.includes(term)) {
        return `Chứa chi tiết "${term}" không xuất hiện trong tài liệu nguồn của bài học.`;
      }
    }
  }

  return null;
}

export function normalizeQuestionForDedup(text: unknown = ''): string {
  return asCleanString(text)
    .toLowerCase()
    .replace(/^câu\s*\d+[\.\:\-]?\s*/i, '')
    .replace(/[^a-z0-9àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/gi, '');
}

/**
 * Validates and checks worksheet exercises to ensure zero broken, empty, or ungrounded questions.
 * Always normalizes raw API payloads first so non-string `content` / fields never crash.
 */
export function validateWorksheetExercises(
  exercises: WorksheetExercise[],
  grade: GradeLevel = 'Lớp 3',
  lessonTitle: string = 'Bài học Tin học',
  strictOpts?: StrictValidationOptions
): ValidationResult {
  const errors: string[] = [];
  const repaired: WorksheetExercise[] = [];
  const seenQuestions = new Set<string>();
  const safeList = Array.isArray(exercises) ? exercises : [];
  const totalCount = safeList.length || 1;
  const scorePerExercise = Math.round((10 / totalCount) * 10) / 10;

  safeList.forEach((rawEx, idx) => {
    const qNum = idx + 1;
    const exercise: WorksheetExercise = normalizeWorksheetExercise(rawEx, idx);
    exercise.scoreValue = exercise.scoreValue || scorePerExercise;
    let isExerciseValid = true;
    const exerciseErrors: string[] = [];

    // Standardize title format: "Câu 1: ...", "Câu 2: ..."
    const cleanTitle = asCleanString(exercise.title).replace(/^(Bài|Câu)\s*\d+[\.:]?\s*/i, '').trim();
    exercise.title = `Câu ${qNum}: ${cleanTitle || getDefaultTitleForType(exercise.type)}`;

    // Resolve genuine question text
    const effectiveQuestion = getEffectiveQuestionText(exercise, lessonTitle, grade);
    exercise.questionText = effectiveQuestion;

    // Strict Check 1: Must have concrete question text
    if (!effectiveQuestion || effectiveQuestion.trim().length < 10) {
      exerciseErrors.push(`Câu ${qNum}: Thiếu nội dung câu hỏi kiến thức cụ thể (không được chỉ có lời hướng dẫn làm bài).`);
      isExerciseValid = false;
    } else {
      // Check for duplicate questions across the worksheet
      const normQ = normalizeQuestionForDedup(effectiveQuestion);
      if (normQ && seenQuestions.has(normQ)) {
        exerciseErrors.push(`Câu ${qNum}: Nội dung câu hỏi bị trùng lặp với câu trước đó.`);
        isExerciseValid = false;
      } else if (normQ) {
        seenQuestions.add(normQ);
      }

      // Check for banned generic phrases or ungrounded clichés
      const bannedReason = hasBannedGenericPhrase(
        `${effectiveQuestion} ${exercise.teacherAnswerKey || ''}`,
        strictOpts?.sourceReferenceText || '',
        lessonTitle
      );
      if (bannedReason) {
        exerciseErrors.push(`Câu ${qNum}: ${bannedReason}`);
        isExerciseValid = false;
      }
    }

    // Strict Check 2: Must have source citation from textbook/material
    if (!exercise.sourceCitation || asCleanString(exercise.sourceCitation).length < 3) {
      exerciseErrors.push(`Câu ${qNum}: Thiếu trích dẫn tài liệu nguồn SGK.`);
      isExerciseValid = false;
    }

    // Strict Check 3: Must have teacher answer key
    if (!exercise.teacherAnswerKey || asCleanString(exercise.teacherAnswerKey).length < 2) {
      exerciseErrors.push(`Câu ${qNum}: Thiếu đáp án / hướng dẫn chấm của giáo viên.`);
      isExerciseValid = false;
    }

    // Strict Check 4: Extension toggle & traceability metadata when strictOpts provided
    if (strictOpts) {
      if (strictOpts.includeExtensionQuestions === false && exercise.isExtension === true) {
        exerciseErrors.push(`Câu ${qNum}: Câu hỏi mang tính mở rộng ngoài tài liệu trong khi chế độ mở rộng đang tắt.`);
        isExerciseValid = false;
      }
      if (strictOpts.validKnowledgeIds && strictOpts.validKnowledgeIds.length > 0) {
        if (!exercise.knowledgeId || !strictOpts.validKnowledgeIds.includes(exercise.knowledgeId)) {
          exerciseErrors.push(`Câu ${qNum}: Thiếu hoặc sai mã Kiến thức [K] hợp lệ (${strictOpts.validKnowledgeIds.join(', ')}).`);
          isExerciseValid = false;
        }
      }
      if (strictOpts.validOutcomeIds && strictOpts.validOutcomeIds.length > 0) {
        if (!exercise.outcomeId || !strictOpts.validOutcomeIds.includes(exercise.outcomeId)) {
          exerciseErrors.push(`Câu ${qNum}: Thiếu hoặc sai mã Yêu cầu cần đạt [Y] hợp lệ (${strictOpts.validOutcomeIds.join(', ')}).`);
          isExerciseValid = false;
        }
      }
      if (strictOpts.validThemeIds && strictOpts.validThemeIds.length > 0) {
        if (!exercise.themeId || !strictOpts.validThemeIds.includes(exercise.themeId)) {
          exerciseErrors.push(`Câu ${qNum}: Thiếu hoặc sai mã Nội dung câu hỏi [C] hợp lệ (${strictOpts.validThemeIds.join(', ')}).`);
          isExerciseValid = false;
        }
      }
    }

    switch (exercise.type) {
      case 'multiple_choice': {
        if (!exercise.instruction || isGenericInstruction(exercise.instruction)) {
          exercise.instruction = 'Khoanh tròn vào chữ cái đứng trước câu trả lời đúng nhất:';
        }

        let options = normalizeStringArray(exercise.options);
        if (options.length < 4) {
          const parsed = extractOptionsFromContent(exercise.content);
          if (parsed.length >= 4) {
            options = parsed;
          } else {
            exerciseErrors.push(`Câu ${qNum} (Trắc nghiệm): Thiếu phương án lựa chọn (phải có đủ 4 phương án A, B, C, D).`);
            isExerciseValid = false;
          }
        }

        if (options.length >= 4) {
          const rawOptBodies = options.slice(0, 4).map((opt) => asCleanString(opt).replace(/^[A-D][\.\:\)\-]\s*/i, '').trim());
          if (rawOptBodies.some((b) => b.length === 0)) {
            exerciseErrors.push(`Câu ${qNum} (Trắc nghiệm): Có phương án bị rỗng.`);
            isExerciseValid = false;
          } else if (new Set(rawOptBodies.map((b) => b.toLowerCase())).size < 4) {
            exerciseErrors.push(`Câu ${qNum} (Trắc nghiệm): Các phương án A, B, C, D bị trùng nhau.`);
            isExerciseValid = false;
          }

          exercise.options = rawOptBodies.map((cleanOpt, oIdx) => {
            const letter = String.fromCharCode(65 + oIdx);
            return `${letter}. ${cleanOpt}`;
          });
          exercise.content = `${exercise.questionText}\n\n${exercise.options.join('\n')}`;
        }

        if (!exercise.correctOption || !['A', 'B', 'C', 'D'].includes(exercise.correctOption.toUpperCase())) {
          exerciseErrors.push(`Câu ${qNum} (Trắc nghiệm): Thiếu đáp án đúng (A, B, C, D).`);
          isExerciseValid = false;
        } else {
          exercise.correctOption = exercise.correctOption.toUpperCase();
          // Check contradiction between correctOption and teacherAnswerKey
          const keyMatch = asCleanString(exercise.teacherAnswerKey).match(/đáp án(?:\s*đúng)?\s*(?:là|:)?\s*([A-D])\b/i);
          if (keyMatch && keyMatch[1].toUpperCase() !== exercise.correctOption) {
            exerciseErrors.push(`Câu ${qNum} (Trắc nghiệm): Đáp án đúng (${exercise.correctOption}) mâu thuẫn với hướng dẫn chấm (${keyMatch[1].toUpperCase()}).`);
            isExerciseValid = false;
          }
        }
        break;
      }

      case 'true_false': {
        if (!exercise.instruction || isGenericInstruction(exercise.instruction)) {
          exercise.instruction = 'Đọc kỹ nhận định dưới đây và chọn Đúng (Đ) hoặc Sai (S):';
        }

        if (exercise.isTrueStatement === undefined) {
          const key = asCleanString(exercise.teacherAnswerKey).toLowerCase();
          if (key.includes('sai') || key.includes('(s)')) {
            exercise.isTrueStatement = false;
          } else if (key.includes('đúng') || key.includes('(đ)')) {
            exercise.isTrueStatement = true;
          } else {
            exerciseErrors.push(`Câu ${qNum} (Đúng/Sai): Chưa xác định rõ nhận định là Đúng hay Sai.`);
            isExerciseValid = false;
          }
        }

        exercise.content = `[   ]  ${exercise.questionText}`;
        break;
      }

      case 'matching': {
        if (!exercise.instruction || isGenericInstruction(exercise.instruction)) {
          exercise.instruction = 'Nối nội dung ở Cột A với nội dung tương ứng ở Cột B:';
        }

        let pairs = normalizeMatchingPairs(exercise.matchingPairs);
        if (pairs.length < 2) {
          const extracted = extractPairsFromContent(exercise.content);
          if (extracted.length >= 2) {
            pairs = extracted;
          } else {
            exerciseErrors.push(`Câu ${qNum} (Nối cặp): Thiếu danh sách các cặp ghép ở hai Cột A và Cột B.`);
            isExerciseValid = false;
          }
        }

        exercise.matchingPairs = pairs;
        exercise.columnALabel = asCleanString(exercise.columnALabel) || 'Cột A (Khái niệm / Tên mục)';
        exercise.columnBLabel = asCleanString(exercise.columnBLabel) || 'Cột B (Ý nghĩa / Mô tả tương ứng)';
        if (pairs.length >= 2) {
          exercise.content = pairs.map((p) => `${p[0]}   ----->   [ ${p[1]} ]`).join('\n');
        }
        break;
      }

      case 'ordering': {
        if (!exercise.instruction || isGenericInstruction(exercise.instruction)) {
          exercise.instruction = 'Đánh số thứ tự (1, 2, 3, 4) vào ô trống trước mỗi bước để có quy trình thao tác đúng:';
        }

        const items = normalizeStringArray(exercise.orderingItems);
        if (items.length < 3) {
          exerciseErrors.push(`Câu ${qNum} (Sắp xếp thứ tự): Thiếu các bước thao tác cần sắp xếp.`);
          isExerciseValid = false;
        }
        exercise.orderingItems = items;
        if (items.length >= 3) {
          exercise.content = items.map((st) => `[   ]  ${st}`).join('\n');
        }
        break;
      }

      case 'fill_in_blank': {
        if (!exercise.instruction || isGenericInstruction(exercise.instruction)) {
          exercise.instruction = 'Chọn từ thích hợp trong khung điền vào chỗ chấm (....) để hoàn thành câu:';
        }

        const safeFillContent = extractStructuredContentText(exercise.content, 'fill_in_blank') || exercise.questionText;
        exercise.content = safeFillContent;

        if (!safeFillContent || (!safeFillContent.includes('...') && !safeFillContent.includes('___'))) {
          exerciseErrors.push(`Câu ${qNum} (Điền từ): Không tìm thấy vị trí chỗ trống (...) trong câu hỏi.`);
          isExerciseValid = false;
        }

        const wb = normalizeStringArray(exercise.wordBank, true);
        if (wb.length === 0) {
          exerciseErrors.push(`Câu ${qNum} (Điền từ): Thiếu ngân hàng từ ngữ cho trước.`);
          isExerciseValid = false;
        } else {
          exercise.wordBank = wb;
        }
        break;
      }

      case 'short_answer':
      case 'reflection': {
        if (!exercise.instruction || isGenericInstruction(exercise.instruction)) {
          exercise.instruction = 'Suy nghĩ và viết câu trả lời ngắn gọn, đầy đủ ý vào phần bên dưới:';
        }

        exercise.content = exercise.questionText;
        exercise.answerAreaLines = Math.max(3, exercise.answerAreaLines || 3);
        break;
      }

      case 'practice_task': {
        if (!exercise.instruction || isGenericInstruction(exercise.instruction)) {
          exercise.instruction = 'Thực hiện nhiệm vụ thao tác trên máy vi tính theo các bước sau:';
        }

        const steps = normalizeStringArray(exercise.practiceSteps ?? exercise.practiceTaskDetails?.steps);
        if (steps.length === 0) {
          exerciseErrors.push(`Câu ${qNum} (Thực hành): Thiếu các bước thực hiện thao tác.`);
          isExerciseValid = false;
        }

        exercise.practiceSteps = steps;
        const taskName = asCleanString(exercise.practiceTaskDetails?.taskName) || cleanTitle || 'Nhiệm vụ thực hành';
        exercise.practiceTaskDetails = {
          taskName,
          steps,
          expectedProduct: asCleanString(exercise.practiceTaskDetails?.expectedProduct) || 'Sản phẩm hoàn thành đúng yêu cầu bài học.',
          rubric: asCleanString(exercise.practiceTaskDetails?.rubric) || 'Thực hiện đúng các thao tác và yêu cầu của bài học.',
        };
        exercise.content = `${taskName}\n\n${steps.join('\n')}`;
        break;
      }

      default:
        break;
    }

    if (isExerciseValid) {
      exercise.isValid = true;
      exercise.validationErrors = [];
      exercise.isApproved = exercise.isApproved !== undefined ? exercise.isApproved : true;
    } else {
      exercise.isValid = false;
      exercise.isApproved = false;
      exercise.validationErrors = exerciseErrors;
      errors.push(...exerciseErrors);
    }

    repaired.push(exercise);
  });

  return {
    isValid: errors.length === 0,
    errors,
    repairedExercises: repaired,
  };
}

function getDefaultTitleForType(type: string): string {
  switch (type) {
    case 'multiple_choice':
      return 'Trắc nghiệm chọn phương án đúng';
    case 'true_false':
      return 'Xác định nhận định Đúng / Sai';
    case 'matching':
      return 'Nối cột kiến thức tương ứng';
    case 'ordering':
      return 'Sắp xếp thứ tự các bước';
    case 'fill_in_blank':
      return 'Điền từ thích hợp vào chỗ trống';
    case 'short_answer':
    case 'reflection':
      return 'Trả lời câu hỏi tự luận & Vận dụng';
    case 'practice_task':
      return 'Nhiệm vụ thực hành trên máy vi tính';
    default:
      return 'Bài tập củng cố';
  }
}

export function extractOptionsFromContent(content: unknown = ''): string[] {
  const text = extractStructuredContentText(content, 'multiple_choice');
  if (!text) return [];
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  return lines.filter((l) => /^[A-D][\.\:\)\-]\s+/i.test(l));
}

export function extractPairsFromContent(content: unknown = ''): [string, string][] {
  if (content && typeof content === 'object') {
    return normalizeMatchingPairs(content);
  }
  const text = asCleanString(content);
  if (!text) return [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const pairs: [string, string][] = [];

  lines.forEach((line) => {
    const parts = line.split(/[-–➔>]{1,3}|----->/).map((p) => p.trim());
    if (parts.length >= 2 && parts[0] && parts[1]) {
      pairs.push([parts[0], parts[1].replace(/^\[\s*|\s*\]$/g, '')]);
    }
  });

  return pairs;
}
