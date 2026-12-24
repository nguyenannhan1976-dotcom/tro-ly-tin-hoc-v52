import {
  isGenericInstruction,
  hasBannedGenericPhrase,
  normalizeQuestionForDedup,
} from './src/services/worksheetValidator.ts';
import {
  getGameTypeMeta,
  normalizeVietnameseForCrossword,
  type GameDataBucket,
} from './src/utils/gameMeta.ts';

export type GameBucket = GameDataBucket;

export const GAME_MEMORY_JSON_SCHEMA = {
  type: 'object',
  properties: {
    memoryPairs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          pairType: {
            type: 'string',
            enum: ['term_usage', 'concept_explanation', 'image_label'],
          },
          cardAText: { type: 'string' },
          cardAIcon: { type: 'string' },
          cardBText: { type: 'string' },
          cardBIcon: { type: 'string' },
          explanation: { type: 'string' },
          hint: { type: 'string' },
          sourceCitation: { type: 'string' },
          cognitiveLevel: {
            type: 'string',
            enum: ['Nhận biết', 'Thông hiểu', 'Vận dụng'],
          },
          knowledgeId: { type: 'string' },
          outcomeId: { type: 'string' },
          themeId: { type: 'string' },
          isExtension: { type: 'boolean' },
        },
        required: [
          'pairType',
          'cardAText',
          'cardBText',
          'explanation',
          'sourceCitation',
          'cognitiveLevel',
          'knowledgeId',
          'outcomeId',
          'themeId',
          'isExtension',
        ],
      },
    },
  },
  required: ['memoryPairs'],
};

export const GAME_MATCHING_JSON_SCHEMA = {
  type: 'object',
  properties: {
    matchingPairs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          leftText: { type: 'string' },
          leftIcon: { type: 'string' },
          rightText: { type: 'string' },
          rightIcon: { type: 'string' },
          explanation: { type: 'string' },
          sourceCitation: { type: 'string' },
          cognitiveLevel: {
            type: 'string',
            enum: ['Nhận biết', 'Thông hiểu', 'Vận dụng'],
          },
          knowledgeId: { type: 'string' },
          outcomeId: { type: 'string' },
          themeId: { type: 'string' },
          isExtension: { type: 'boolean' },
        },
        required: [
          'leftText',
          'rightText',
          'explanation',
          'sourceCitation',
          'cognitiveLevel',
          'knowledgeId',
          'outcomeId',
          'themeId',
          'isExtension',
        ],
      },
    },
  },
  required: ['matchingPairs'],
};

export const GAME_SEQUENCE_JSON_SCHEMA = {
  type: 'object',
  properties: {
    sequenceItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          prompt: { type: 'string' },
          steps: {
            type: 'array',
            items: { type: 'string' },
            description: '3 đến 5 bước theo đúng thứ tự, KHÔNG đánh số Bước 1/2/3 ở đầu chuỗi.',
          },
          icon: { type: 'string' },
          explanation: { type: 'string' },
          hint: { type: 'string' },
          sourceCitation: { type: 'string' },
          cognitiveLevel: {
            type: 'string',
            enum: ['Nhận biết', 'Thông hiểu', 'Vận dụng'],
          },
          knowledgeId: { type: 'string' },
          outcomeId: { type: 'string' },
          themeId: { type: 'string' },
          isExtension: { type: 'boolean' },
        },
        required: [
          'prompt',
          'steps',
          'explanation',
          'hint',
          'sourceCitation',
          'cognitiveLevel',
          'knowledgeId',
          'outcomeId',
          'themeId',
          'isExtension',
        ],
      },
    },
  },
  required: ['sequenceItems'],
};

export const GAME_CROSSWORD_JSON_SCHEMA = {
  type: 'object',
  properties: {
    crosswordItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          displayAnswer: { type: 'string' },
          answer: {
            type: 'string',
            description: 'VIẾT HOA KHÔNG DẤU KHÔNG CÁCH, dài 3-14 kí tự.',
          },
          clue: { type: 'string' },
          icon: { type: 'string' },
          explanation: { type: 'string' },
          hint: { type: 'string' },
          sourceCitation: { type: 'string' },
          cognitiveLevel: {
            type: 'string',
            enum: ['Nhận biết', 'Thông hiểu', 'Vận dụng'],
          },
          knowledgeId: { type: 'string' },
          outcomeId: { type: 'string' },
          themeId: { type: 'string' },
          isExtension: { type: 'boolean' },
        },
        required: [
          'displayAnswer',
          'answer',
          'clue',
          'explanation',
          'sourceCitation',
          'cognitiveLevel',
          'knowledgeId',
          'outcomeId',
          'themeId',
          'isExtension',
        ],
      },
    },
  },
  required: ['crosswordItems'],
};

export const GAME_MCQ_JSON_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: 'ĐÚNG 4 phương án ngắn gọn khác nhau.',
          },
          correctAnswerIndex: {
            type: 'integer',
            description: 'Chỉ số đáp án đúng từ 0 đến 3.',
          },
          explanation: { type: 'string' },
          hint: { type: 'string' },
          icon: { type: 'string' },
          sourceCitation: { type: 'string' },
          cognitiveLevel: {
            type: 'string',
            enum: ['Nhận biết', 'Thông hiểu', 'Vận dụng'],
          },
          knowledgeId: { type: 'string' },
          outcomeId: { type: 'string' },
          themeId: { type: 'string' },
          isExtension: { type: 'boolean' },
        },
        required: [
          'question',
          'options',
          'correctAnswerIndex',
          'explanation',
          'hint',
          'sourceCitation',
          'cognitiveLevel',
          'knowledgeId',
          'outcomeId',
          'themeId',
          'isExtension',
        ],
      },
    },
  },
  required: ['questions'],
};

export function getGameItemDedupKey(bucket: GameBucket, item: any): string {
  if (!item || typeof item !== 'object') return '';
  if (bucket === 'memoryPairs') {
    return `${normalizeQuestionForDedup(item.cardA?.text || item.cardAText || '')}||${normalizeQuestionForDedup(item.cardB?.text || item.cardBText || '')}`;
  }
  if (bucket === 'matchingPairs') {
    return `${normalizeQuestionForDedup(item.leftText || '')}||${normalizeQuestionForDedup(item.rightText || '')}`;
  }
  if (bucket === 'sequenceItems') {
    return normalizeQuestionForDedup(item.prompt || '');
  }
  if (bucket === 'crosswordItems') {
    return normalizeVietnameseForCrossword(item.answer || item.displayAnswer || '');
  }
  return normalizeQuestionForDedup(item.question || '');
}

export function getRecommendedGameBatchSize(bucket: GameBucket, missingCount: number): number {
  if (missingCount <= 0) return 1;
  if (bucket === 'sequenceItems' || bucket === 'crosswordItems') {
    return missingCount <= 4 ? missingCount : 4;
  }
  return missingCount <= 5 ? missingCount : 5;
}

export interface GameMaterialContext {
  sourceText: string;
  knowledgeLines: string;
  outcomeLines: string;
  themeLines: string;
  validKnowledgeIds: string[];
  validOutcomeIds: string[];
  validThemeIds: string[];
}

export function buildCompactGameBatchPromptAndSchema(params: {
  bucket: GameBucket;
  grade: string;
  lessonTitle: string;
  gameType: string;
  difficulty: string;
  targetCount: number;
  useExt: boolean;
  ctx: GameMaterialContext;
  existingValid: any[];
}): { prompt: string; schema: any; arrayField: string } {
  const { bucket, grade, lessonTitle, gameType, difficulty, targetCount, useExt, ctx, existingValid } = params;
  const kList = ctx.validKnowledgeIds.join('/');
  const yList = ctx.validOutcomeIds.join('/');
  const cList = ctx.validThemeIds.join('/');
  const extLine = useExt
    ? 'Cho phép tối đa 1 mục vận dụng mở rộng cùng chủ đề (isExtension:true).'
    : 'KHÔNG MỞ RỘNG (isExtension:false), 100% bám tài liệu nguồn.';
  const sourceBlock = `[K]:\n${ctx.knowledgeLines}\n[Y]:\n${ctx.outcomeLines}\n[C]:\n${ctx.themeLines}${ctx.sourceText ? `\n[NGUỒN]:\n${ctx.sourceText}` : ''}`;

  if (bucket === 'memoryPairs') {
    const avoid = existingValid.length > 0
      ? `\nKhông trùng cặp đã có: ${existingValid.slice(-20).map((p) => `${p.cardA?.text || ''}↔${p.cardB?.text || ''}`).join(' | ')}.`
      : '';
    return {
      arrayField: 'memoryPairs',
      schema: GAME_MEMORY_JSON_SCHEMA,
      prompt: `Tạo ĐÚNG ${targetCount} cặp thẻ Lật thẻ ghép đôi (Tin học ${grade}, Bài: "${lessonTitle}", Độ khó: ${difficulty}).
${extLine}${avoid}
${sourceBlock}
Quy tắc ngắn:
- pairType: "term_usage" | "concept_explanation" | "image_label".
- cardAText và cardBText ngắn gọn (2-14 từ), khác nhau hoàn toàn, không trùng với các cặp khác.
- Cấm dùng cặp mẫu chung ngoài bài học.
- Gán đúng knowledgeId (${kList}), outcomeId (${yList}), themeId (${cList}), sourceCitation cụ thể.`,
    };
  }

  if (bucket === 'matchingPairs') {
    const avoid = existingValid.length > 0
      ? `\nKhông trùng cặp đã có: ${existingValid.slice(-20).map((p) => `${p.leftText || ''}=${p.rightText || ''}`).join(' | ')}.`
      : '';
    return {
      arrayField: 'matchingPairs',
      schema: GAME_MATCHING_JSON_SCHEMA,
      prompt: `Tạo ĐÚNG ${targetCount} cặp nối cột Ghép đôi kiến thức (Tin học ${grade}, Bài: "${lessonTitle}", Độ khó: ${difficulty}).
${extLine}${avoid}
${sourceBlock}
Quy tắc ngắn:
- leftText (khái niệm/công cụ/nút lệnh) và rightText (công dụng/ý nghĩa) khác nhau, ngắn gọn, không trùng giữa các cặp.
- Cấm kiến thức ngoài tài liệu nguồn.
- Gán đúng knowledgeId (${kList}), outcomeId (${yList}), themeId (${cList}), sourceCitation cụ thể.`,
    };
  }

  if (bucket === 'sequenceItems') {
    const avoid = existingValid.length > 0
      ? `\nKhông trùng đề đã có: ${existingValid.slice(-15).map((t) => String(t.prompt || '').slice(0, 60)).join(' | ')}.`
      : '';
    return {
      arrayField: 'sequenceItems',
      schema: GAME_SEQUENCE_JSON_SCHEMA,
      prompt: `Tạo ĐÚNG ${targetCount} bài Sắp xếp đúng thứ tự quy trình (Tin học ${grade}, Bài: "${lessonTitle}", Độ khó: ${difficulty}).
${extLine}${avoid}
${sourceBlock}
Quy tắc ngắn:
- prompt rõ ràng, steps gồm 3-5 bước theo ĐÚNG THỨ TỰ CHUẨN (KHÔNG ghi "Bước 1:", "1." ở đầu chuỗi).
- Các bước trong cùng bài phải khác nhau và ngắn gọn.
- Gán đúng knowledgeId (${kList}), outcomeId (${yList}), themeId (${cList}), sourceCitation cụ thể.`,
    };
  }

  if (bucket === 'crosswordItems') {
    const avoid = existingValid.length > 0
      ? `\nKhông trùng từ khóa đã có: ${existingValid.slice(-25).map((w) => String(w.answer || '')).join(', ')}.`
      : '';
    return {
      arrayField: 'crosswordItems',
      schema: GAME_CROSSWORD_JSON_SCHEMA,
      prompt: `Tạo ĐÚNG ${targetCount} từ khóa Ô chữ công nghệ (Tin học ${grade}, Bài: "${lessonTitle}", Độ khó: ${difficulty}).
${extLine}${avoid}
${sourceBlock}
Quy tắc ngắn:
- displayAnswer: tiếng Việt có dấu ngắn gọn. answer: VIẾT HOA KHÔNG DẤU KHÔNG CÁCH (3-14 kí tự).
- clue rõ ràng, không làm lộ nguyên văn từ khóa. Ưu tiên từ có chung chữ cái (A, E, I, O, U, N, H, T, C, M).
- Gán đúng knowledgeId (${kList}), outcomeId (${yList}), themeId (${cList}), sourceCitation cụ thể.`,
    };
  }

  const avoid = existingValid.length > 0
    ? `\nKhông trùng câu đã có: ${existingValid.slice(-20).map((q) => String(q.question || '').slice(0, 60)).join(' | ')}.`
    : '';
  return {
    arrayField: 'questions',
    schema: GAME_MCQ_JSON_SCHEMA,
    prompt: `Tạo ĐÚNG ${targetCount} câu hỏi trắc nghiệm 4 lựa chọn cho trò chơi "${getGameTypeMeta(gameType).shortName}" (Tin học ${grade}, Bài: "${lessonTitle}", Độ khó: ${difficulty}).
${extLine}${avoid}
${sourceBlock}
Quy tắc ngắn:
- question cụ thể, dễ hiểu với học sinh ${grade}, cấm kiến thức chung ngoài bài (Ctrl+S, tư thế ngồi...) nếu không có trong nguồn.
- options: ĐÚNG 4 phương án ngắn khác nhau. correctAnswerIndex: số nguyên 0..3.
- Gán đúng knowledgeId (${kList}), outcomeId (${yList}), themeId (${cList}), sourceCitation cụ thể.`,
  };
}

export function validateAndNormalizeGameBatchItems(params: {
  bucket: GameBucket;
  rawItems: any[];
  existingValid: any[];
  materialId: string;
  analysisVersion: string;
  lessonTitle: string;
  useExt: boolean;
  ctx: GameMaterialContext;
}): any[] {
  const { bucket, rawItems, existingValid, materialId, analysisVersion, lessonTitle, useExt, ctx } = params;
  const referenceText = `${ctx.sourceText}\n${ctx.knowledgeLines}\n${ctx.outcomeLines}\n${ctx.themeLines}`;
  const accepted: any[] = [];
  const baseIdx = existingValid.length;

  const isValidTraceability = (item: any) => {
    if (!item.sourceCitation || String(item.sourceCitation).trim().length < 3) return false;
    if (!item.knowledgeId || !ctx.validKnowledgeIds.includes(item.knowledgeId)) return false;
    if (!item.outcomeId || !ctx.validOutcomeIds.includes(item.outcomeId)) return false;
    if (!item.themeId || !ctx.validThemeIds.includes(item.themeId)) return false;
    if (!useExt && item.isExtension === true) return false;
    return true;
  };

  if (bucket === 'memoryPairs') {
    const seenPairs = new Set<string>();
    const seenA = new Set<string>();
    const seenB = new Set<string>();
    const validPairTypes = new Set(['term_usage', 'concept_explanation', 'image_label']);
    const pairKindMap: Record<string, { a: string; b: string }> = {
      term_usage: { a: 'term', b: 'usage' },
      concept_explanation: { a: 'concept', b: 'explanation' },
      image_label: { a: 'image', b: 'label' },
    };

    for (const ep of existingValid) {
      const na = normalizeQuestionForDedup(ep?.cardA?.text || '');
      const nb = normalizeQuestionForDedup(ep?.cardB?.text || '');
      if (na && nb) {
        seenPairs.add(`${na}||${nb}`);
        seenPairs.add(`${nb}||${na}`);
        seenA.add(na);
        seenB.add(nb);
      }
    }

    rawItems.forEach((p: any, i: number) => {
      if (!p || typeof p !== 'object') return;
      const pairType = validPairTypes.has(p.pairType) ? p.pairType : 'term_usage';
      const cardAText = String(p.cardAText ?? (typeof p.cardA === 'string' ? p.cardA : p.cardA?.text) ?? '').trim();
      const cardBText = String(p.cardBText ?? (typeof p.cardB === 'string' ? p.cardB : p.cardB?.text) ?? '').trim();
      if (cardAText.length < 2 || cardAText.length > 140 || cardBText.length < 2 || cardBText.length > 180) return;
      if (isGenericInstruction(cardAText) || isGenericInstruction(cardBText)) return;
      const na = normalizeQuestionForDedup(cardAText);
      const nb = normalizeQuestionForDedup(cardBText);
      if (!na || !nb || na === nb) return;
      if (hasBannedGenericPhrase(`${cardAText} ${cardBText} ${p.explanation || ''}`, referenceText, lessonTitle)) return;
      if (seenPairs.has(`${na}||${nb}`) || seenPairs.has(`${nb}||${na}`) || seenA.has(na) || seenB.has(nb)) return;
      if (!isValidTraceability(p)) return;

      seenPairs.add(`${na}||${nb}`);
      seenPairs.add(`${nb}||${na}`);
      seenA.add(na);
      seenB.add(nb);
      const kinds = pairKindMap[pairType] || { a: 'term', b: 'usage' };
      const iconA = String(p.cardAIcon ?? p.cardA?.icon ?? '').trim().slice(0, 12) ||
        (pairType === 'image_label' ? '🖥️' : pairType === 'concept_explanation' ? '📘' : '💡');
      const iconB = String(p.cardBIcon ?? p.cardB?.icon ?? '').trim().slice(0, 12) || undefined;

      accepted.push({
        id: String(p.id || `pair-${baseIdx + i + 1}-${Date.now()}`).replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 64),
        pairType,
        cardA: { text: cardAText, icon: iconA, cardKind: kinds.a },
        cardB: { text: cardBText, ...(iconB ? { icon: iconB } : {}), cardKind: kinds.b },
        explanation: String(p.explanation || `Cặp đúng: "${cardAText}" ghép với "${cardBText}".`).trim(),
        ...(p.hint ? { hint: String(p.hint).trim().slice(0, 160) } : {}),
        sourceCitation: String(p.sourceCitation).trim(),
        cognitiveLevel: p.cognitiveLevel === 'Thông hiểu' || p.cognitiveLevel === 'Vận dụng' ? p.cognitiveLevel : 'Nhận biết',
        lessonTitle,
        sourceMaterialId: materialId,
        analysisVersion,
        knowledgeId: p.knowledgeId,
        outcomeId: p.outcomeId,
        themeId: p.themeId,
        isExtension: Boolean(useExt && p.isExtension),
      });
    });
    return accepted;
  }

  if (bucket === 'matchingPairs') {
    const seenLeft = new Set<string>();
    const seenRight = new Set<string>();
    for (const ep of existingValid) {
      if (ep?.leftText) seenLeft.add(normalizeQuestionForDedup(ep.leftText));
      if (ep?.rightText) seenRight.add(normalizeQuestionForDedup(ep.rightText));
    }
    rawItems.forEach((p: any, i: number) => {
      if (!p || typeof p !== 'object') return;
      const leftText = String(p.leftText || p.cardA?.text || '').trim();
      const rightText = String(p.rightText || p.cardB?.text || '').trim();
      if (leftText.length < 2 || leftText.length > 140 || rightText.length < 2 || rightText.length > 180) return;
      if (isGenericInstruction(leftText) || isGenericInstruction(rightText)) return;
      const nl = normalizeQuestionForDedup(leftText);
      const nr = normalizeQuestionForDedup(rightText);
      if (!nl || !nr || nl === nr || seenLeft.has(nl) || seenRight.has(nr)) return;
      if (hasBannedGenericPhrase(`${leftText} ${rightText} ${p.explanation || ''}`, referenceText, lessonTitle)) return;
      if (!isValidTraceability(p)) return;
      seenLeft.add(nl);
      seenRight.add(nr);
      accepted.push({
        id: String(p.id || `mp-${baseIdx + i + 1}-${Date.now()}`).replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 64),
        leftText,
        leftIcon: String(p.leftIcon || '').trim().slice(0, 12) || '💡',
        rightText,
        ...(String(p.rightIcon || '').trim() ? { rightIcon: String(p.rightIcon).trim().slice(0, 12) } : {}),
        explanation: String(p.explanation || `"${leftText}" nối đúng với "${rightText}".`).trim(),
        sourceCitation: String(p.sourceCitation).trim(),
        cognitiveLevel: p.cognitiveLevel === 'Thông hiểu' || p.cognitiveLevel === 'Vận dụng' ? p.cognitiveLevel : 'Nhận biết',
        lessonTitle,
        sourceMaterialId: materialId,
        analysisVersion,
        knowledgeId: p.knowledgeId,
        outcomeId: p.outcomeId,
        themeId: p.themeId,
        isExtension: Boolean(useExt && p.isExtension),
      });
    });
    return accepted;
  }

  if (bucket === 'sequenceItems') {
    const seenPrompts = new Set<string>();
    for (const es of existingValid) {
      if (es?.prompt) seenPrompts.add(normalizeQuestionForDedup(es.prompt));
    }
    rawItems.forEach((t: any, i: number) => {
      if (!t || typeof t !== 'object') return;
      const promptText = String(t.prompt || '').trim();
      if (promptText.length < 8 || isGenericInstruction(promptText)) return;
      const np = normalizeQuestionForDedup(promptText);
      if (!np || seenPrompts.has(np)) return;
      if (!Array.isArray(t.steps) || t.steps.length < 3 || t.steps.length > 6) return;
      const cleanSteps = t.steps
        .map((s: any) => String(s || '').replace(/^(bước\s*\d+[.:–—-]?\s*|\d+[.)–—-]\s*)/i, '').trim())
        .filter((s: string) => s.length >= 2 && s.length <= 160);
      if (cleanSteps.length < 3 || new Set(cleanSteps.map((s: string) => s.toLowerCase())).size !== cleanSteps.length) return;
      if (hasBannedGenericPhrase(`${promptText} ${cleanSteps.join(' ')} ${t.explanation || ''}`, referenceText, lessonTitle)) return;
      if (!isValidTraceability(t)) return;
      seenPrompts.add(np);
      accepted.push({
        id: String(t.id || `seq-${baseIdx + i + 1}-${Date.now()}`).replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 64),
        prompt: promptText,
        steps: cleanSteps,
        icon: String(t.icon || '').trim().slice(0, 12) || '🚀',
        explanation: String(t.explanation || `Thứ tự đúng: ${cleanSteps.map((s: string, k: number) => `${k + 1}. ${s}`).join(' → ')}`).trim(),
        hint: String(t.hint || 'Hãy xác định thao tác bắt đầu trước rồi nối tiếp các bước sau nhé!').trim(),
        sourceCitation: String(t.sourceCitation).trim(),
        cognitiveLevel: t.cognitiveLevel === 'Nhận biết' || t.cognitiveLevel === 'Vận dụng' ? t.cognitiveLevel : 'Thông hiểu',
        lessonTitle,
        sourceMaterialId: materialId,
        analysisVersion,
        knowledgeId: t.knowledgeId,
        outcomeId: t.outcomeId,
        themeId: t.themeId,
        isExtension: Boolean(useExt && t.isExtension),
      });
    });
    return accepted;
  }

  if (bucket === 'crosswordItems') {
    const seenAnswers = new Set<string>();
    for (const ew of existingValid) {
      if (ew?.answer) seenAnswers.add(String(ew.answer));
    }
    rawItems.forEach((e: any, i: number) => {
      if (!e || typeof e !== 'object') return;
      const displayAnswer = String(e.displayAnswer || e.answer || '').trim();
      const answer = normalizeVietnameseForCrossword(e.answer || displayAnswer);
      const clue = String(e.clue || '').trim();
      if (answer.length < 2 || answer.length > 18 || displayAnswer.length < 2) return;
      if (clue.length < 8 || isGenericInstruction(clue)) return;
      if (seenAnswers.has(answer)) return;
      if (hasBannedGenericPhrase(`${displayAnswer} ${clue} ${e.explanation || ''}`, referenceText, lessonTitle)) return;
      if (!isValidTraceability(e)) return;
      seenAnswers.add(answer);
      accepted.push({
        id: String(e.id || `cw-${baseIdx + i + 1}-${Date.now()}`).replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 64),
        answer,
        displayAnswer,
        clue,
        icon: String(e.icon || '').trim().slice(0, 12) || '🔤',
        explanation: String(e.explanation || `Đáp án đúng là "${displayAnswer}".`).trim(),
        ...(e.hint ? { hint: String(e.hint).trim().slice(0, 160) } : {}),
        sourceCitation: String(e.sourceCitation).trim(),
        cognitiveLevel: e.cognitiveLevel === 'Thông hiểu' || e.cognitiveLevel === 'Vận dụng' ? e.cognitiveLevel : 'Nhận biết',
        lessonTitle,
        sourceMaterialId: materialId,
        analysisVersion,
        knowledgeId: e.knowledgeId,
        outcomeId: e.outcomeId,
        themeId: e.themeId,
        isExtension: Boolean(useExt && e.isExtension),
      });
    });
    return accepted;
  }

  // Default: MCQ questions bucket (shared by 6 game types)
  const seenQuestions = new Set<string>();
  for (const eq of existingValid) {
    if (eq?.question) seenQuestions.add(normalizeQuestionForDedup(eq.question));
  }
  rawItems.forEach((q: any, i: number) => {
    if (!q || typeof q.question !== 'string' || q.question.trim().length < 10 || isGenericInstruction(q.question)) return;
    if (hasBannedGenericPhrase(`${q.question} ${q.explanation || ''}`, referenceText, lessonTitle)) return;
    const normQ = normalizeQuestionForDedup(q.question);
    if (!normQ || seenQuestions.has(normQ)) return;
    if (!Array.isArray(q.options) || q.options.length !== 4) return;
    const cleanOpts = q.options.map((o: any) => String(o || '').trim()).filter(Boolean);
    if (cleanOpts.length !== 4 || new Set(cleanOpts.map((o: string) => o.toLowerCase())).size < 4) return;
    const ansIdx = Number(q.correctAnswerIndex);
    if (!Number.isInteger(ansIdx) || ansIdx < 0 || ansIdx > 3) return;
    if (!isValidTraceability(q)) return;
    seenQuestions.add(normQ);
    const isExt = Boolean(useExt && q.isExtension);
    const qText = isExt && !q.question.toLowerCase().includes('vận dụng mở rộng')
      ? `[Câu hỏi vận dụng mở rộng] ${q.question.trim()}`
      : q.question.trim();

    accepted.push({
      ...q,
      id: String(q.id || `q-${baseIdx + i + 1}-${Date.now()}`).replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 64),
      question: qText,
      options: cleanOpts,
      correctAnswerIndex: ansIdx,
      explanation: String(q.explanation || `Đáp án đúng là "${cleanOpts[ansIdx]}".`).trim(),
      hint: String(q.hint || 'Đọc kỹ câu hỏi và nhớ lại nội dung bài học nhé!').trim(),
      icon: String(q.icon || '').trim().slice(0, 12) || '💡',
      sourceCitation: String(q.sourceCitation).trim(),
      cognitiveLevel: q.cognitiveLevel === 'Thông hiểu' || q.cognitiveLevel === 'Vận dụng' ? q.cognitiveLevel : 'Nhận biết',
      lessonTitle,
      sourceMaterialId: materialId,
      analysisVersion,
      knowledgeId: q.knowledgeId,
      outcomeId: q.outcomeId,
      themeId: q.themeId,
      isExtension: isExt,
    });
  });
  return accepted;
}
