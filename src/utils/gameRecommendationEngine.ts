import type {
  GameType,
  GradeLevel,
  LessonMaterial,
  MaterialAnalysisResult,
} from '../types/index.ts';
import { getGameTypeMeta, normalizeVietnameseForCrossword } from './gameMeta.ts';

export type LessonPedagogyProfile =
  | 'theory_terms'
  | 'practice_procedure'
  | 'classification'
  | 'review_synthesis'
  | 'mixed';

export interface PedagogicalSignals {
  knowledgeCount: number;
  outcomeCount: number;
  themeCount: number;
  distinctTerms: string[];
  crosswordKeywords: string[];
  pairableCount: number;
  procedureCount: number;
  classificationCount: number;
  scenarioCount: number;
  recallCount: number;
  isReviewLesson: boolean;
  gradeNumber: 3 | 4 | 5;
  sourceCharCount: number;
}

export interface GameRecommendationItem {
  gameType: GameType;
  rank: 1 | 2 | 3;
  score: number;
  badge: 'Đề xuất cho bài học này';
  reason: string;
  suggestedCount: number;
  suggestedCountLabel: string;
  suggestedDifficulty: 'Dễ' | 'Vừa' | 'Thử thách';
}

export interface GameRecommendationResult {
  status: 'ready' | 'awaiting_confirmation' | 'insufficient_data';
  cacheKey: string;
  profile: LessonPedagogyProfile;
  profileLabel: string;
  summary: string;
  signals: PedagogicalSignals;
  recommendations: GameRecommendationItem[];
  ineligibleReasons: Partial<Record<GameType, string>>;
}

// In-memory cache keyed by materialId|analysisVersion|contentHash|confirmed so repeated renders cost 0ms
const recommendationCache = new Map<string, GameRecommendationResult>();

const PROFILE_LABELS: Record<LessonPedagogyProfile, string> = {
  theory_terms: 'Bài lý thuyết & hệ thống thuật ngữ',
  practice_procedure: 'Bài thực hành & quy trình thao tác',
  classification: 'Bài phân loại & nhận diện đối tượng',
  review_synthesis: 'Bài ôn tập & tổng hợp kiến thức',
  mixed: 'Bài kết hợp nhận biết – vận dụng',
};

const STOP_WORDS_VI = new Set([
  'hoc', 'sinh', 'giao', 'vien', 'bai', 'hoc', 'lop', 'chu', 'de', 'muc', 'trang',
  'sgk', 'kien', 'thuc', 'yeu', 'cau', 'can', 'dat', 'noi', 'dung', 'cac', 'nhung',
  'duoc', 'trong', 'ngoai', 'khong', 'cung', 'theo', 'tren', 'duoi', 'nguoi', 'thoi',
  'gian', 'nhieu', 'chinh', 'thuc', 'hanh', 'khai', 'niem', 'dung', 'giup', 'cho',
  'cua', 'voi', 'hoac', 'nhu', 'nay', 'kia', 'khi', 'sau', 'truoc', 'moi', 'mot',
  'hai', 'ba', 'bon', 'nam', 'va', 'la', 'co', 'de', 'tu', 'den', 've', 'ra', 'vao',
  'biet', 'hieu', 'van', 'nhan', 'thong', 'giai', 'thich', 'neu', 'chi', 'lam',
]);

function extractItemText(item: unknown): string {
  if (typeof item === 'string') return item.trim();
  if (item && typeof item === 'object') {
    const obj = item as Record<string, unknown>;
    return String(obj.content || obj.outcome || obj.theme || obj.testableConcept || '').trim();
  }
  return '';
}

function getGradeNumber(grade?: string): 3 | 4 | 5 {
  const s = String(grade || '');
  if (s.includes('5')) return 5;
  if (s.includes('4')) return 4;
  return 3;
}

function countPatternMatches(text: string, regex: RegExp): number {
  const matches = text.match(regex);
  return matches ? matches.length : 0;
}

function extractCrosswordCandidates(lines: string[], fullText: string): string[] {
  const candidates = new Set<string>();
  const displayKept = new Set<string>();

  const tryAdd = (rawTerm: string) => {
    const cleaned = rawTerm
      .replace(/^[•\-\*\d\.\)\:\s]+/, '')
      .replace(/["'“”‘’()[\]{}:;,.!?/\\]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned || cleaned.length < 2 || cleaned.length > 26) return;
    const words = cleaned.split(' ').filter(Boolean);
    if (words.length > 3) return;
    const norm = normalizeVietnameseForCrossword(cleaned);
    if (norm.length < 4 || norm.length > 14) return;
    if (STOP_WORDS_VI.has(norm.toLowerCase())) return;
    if (!candidates.has(norm)) {
      candidates.add(norm);
      displayKept.add(cleaned);
    }
  };

  // 1. Terms explicitly placed before ":" or "-" or "là" or "dùng để"
  for (const line of lines) {
    const colonMatch = line.match(/^(?:[•\-\*]|\d+[\.\)])?\s*([A-ZÀ-Ỹa-zà-ỹ0-9][A-ZÀ-Ỹa-zà-ỹ0-9\s]{1,26}?)\s*(?::|–|—|-\s+|\blà\b|\bdùng để\b|\bcó chức năng\b|\bgiúp\b)/i);
    if (colonMatch?.[1]) {
      tryAdd(colonMatch[1]);
    }
  }

  // 2. Known explicit IT/CS vocabulary terms that actually appear verbatim in THIS document
  const verbatimTerms = [
    'bàn phím', 'chuột', 'màn hình', 'thân máy', 'máy tính', 'bộ xử lí', 'bộ xử lý',
    'loa', 'tai nghe', 'micro', 'máy in', 'máy quét', 'cảm ứng', 'con trỏ',
    'thư mục', 'tệp tin', 'tệp', 'ổ đĩa', 'máy chủ', 'internet', 'trình duyệt',
    'siêu liên kết', 'trang web', 'tìm kiếm', 'từ khóa', 'mật khẩu', 'an toàn',
    'thông tin', 'dữ liệu', 'xử lí', 'bảng chọn', 'biểu tượng', 'cửa sổ',
    'phần mềm', 'phần cứng', 'hệ điều hành', 'soạn thảo', 'định dạng', 'phông chữ',
    'căn lề', 'bảng biểu', 'hình ảnh', 'sao chép', 'di chuyển', 'lưu trữ',
    'bản quyền', 'tin tức', 'đa phương tiện', 'trình chiếu', 'hiệu ứng',
    'chương trình', 'khối lệnh', 'vòng lặp', 'lệnh rẽ nhánh', 'biến nhớ', 'biểu thức',
    'nhân vật', 'sân khấu', 'kịch bản', 'thuật toán', 'quy tắc', 'scratch',
    'powerpoint', 'word', 'paint', 'windows', 'shift', 'enter', 'space',
    'backspace', 'delete', 'ctrl', 'caps lock', 'desktop', 'folder', 'file',
    'url', 'wifi', 'email', 'usb', 'cpu', 'ram', 'rom',
  ];
  const lowerFull = fullText.toLowerCase();
  for (const term of verbatimTerms) {
    if (lowerFull.includes(term)) {
      tryAdd(term);
    }
  }

  // 3. Quoted terms or bolded/accented key terms verbatim from lines
  const quotedMatches = fullText.match(/["“'‘]([^"”'’]{2,22})["”'’]/g) || [];
  for (const q of quotedMatches) {
    tryAdd(q.slice(1, -1));
  }

  return Array.from(displayKept);
}

function extractPairableItemsCount(lines: string[], fullText: string): { pairCount: number; distinctTerms: string[] } {
  const seenLeft = new Set<string>();
  const distinctTerms: string[] = [];

  for (const line of lines) {
    // Explicit "Term: definition" / "Term - usage" / "Term là ..." / "Term dùng để ..." / "Term giúp ..."
    const m = line.match(
      /^(?:[•\-\*]|\d+[\.\)])?\s*([A-ZÀ-Ỹa-zà-ỹ0-9][A-ZÀ-Ỹa-zà-ỹ0-9\s/()]{1,36}?)\s*(?::|–|—|\s-\s|\blà\b|\bdùng để\b|\bcó chức năng\b|\bcó tác dụng\b|\bgiúp\b|\bhiển thị\b|\bnhập\b|\bchứa\b)\s*(.{6,})/i
    );
    if (m?.[1] && m?.[2]) {
      const key = m[1].trim().toLowerCase();
      if (key.length >= 2 && !seenLeft.has(key) && !key.startsWith('kiến thức') && !key.startsWith('yêu cầu')) {
        seenLeft.add(key);
        distinctTerms.push(m[1].trim());
      }
    }
  }

  // Also count inline semicolon-separated term-function clauses: "A (giúp ...), B (dùng để ...)"
  const parenPairs = fullText.match(/[A-ZÀ-Ỹa-zà-ỹ0-9\s]{2,22}\((?:chứa|hiển thị|nhập|điều khiển|dùng để|giúp|tạo|mở|lưu|xử lí|xử lý)[^)]{4,80}\)/gi) || [];
  for (const p of parenPairs) {
    const label = p.split('(')[0].trim().toLowerCase();
    if (label && !seenLeft.has(label)) {
      seenLeft.add(label);
      distinctTerms.push(p.split('(')[0].trim());
    }
  }

  return { pairCount: seenLeft.size, distinctTerms };
}

function analyzePedagogicalSignals(
  material: LessonMaterial,
  analysis: MaterialAnalysisResult
): PedagogicalSignals {
  const kItems = (
    Array.isArray(analysis.structuredKnowledge) && analysis.structuredKnowledge.length > 0
      ? analysis.structuredKnowledge
      : analysis.coreKnowledge || []
  )
    .map(extractItemText)
    .filter(Boolean);

  const yItems = (
    Array.isArray(analysis.structuredOutcomes) && analysis.structuredOutcomes.length > 0
      ? analysis.structuredOutcomes
      : analysis.learningOutcomes || []
  )
    .map(extractItemText)
    .filter(Boolean);

  const cItems = (
    Array.isArray(analysis.structuredThemes) && analysis.structuredThemes.length > 0
      ? analysis.structuredThemes
      : analysis.questionThemes || []
  )
    .map(extractItemText)
    .filter(Boolean);

  const summaryText = String(analysis.rawSummary || '').trim();
  const sourceDescText = String(analysis.sourceDescription || '').trim();
  const allFrameLines = [...kItems, ...yItems, ...cItems];
  const combinedFramesText = [...allFrameLines, summaryText, sourceDescText].join('\n');

  const rawManual = String(material.manualText || '').trim().slice(0, 6000);
  const fullText = rawManual ? `${combinedFramesText}\n${rawManual}` : combinedFramesText;
  const fullLower = fullText.toLowerCase();
  const lessonLower = String(analysis.detectedLessonTitle || analysis.lessonTitle || material.lessonTitle || '').toLowerCase();

  // Split summary/manual into candidate definition lines too
  const splitLines = [
    ...allFrameLines,
    ...summaryText.split(/[\n;\.]+/).map((s) => s.trim()).filter((s) => s.length >= 10),
    ...rawManual.split(/\n+/).map((s) => s.trim()).filter((s) => s.length >= 10 && s.length <= 240),
  ];

  const { pairCount, distinctTerms } = extractPairableItemsCount(splitLines, fullText);
  const crosswordKeywords = extractCrosswordCandidates(splitLines, fullText);

  // Procedural / step-sequence cues (STRICT: must come from real source content, not guessed)
  const explicitStepMatches = countPatternMatches(
    fullLower,
    /\bbước\s*\d+\b|\bbước\s+(?:đầu|tiếp|cuối|một|hai|ba|bốn)\b|\bquy trình\b|\btrình tự\b|\bthứ tự\b|\bsắp xếp\s+(?:các\s+)?bước\b|\bthao tác\s+lần lượt\b/gi
  );
  const arrowSequenceMatches = countPatternMatches(fullText, /(?:→|->|=>|➜)/g);
  const temporalChainMatches = countPatternMatches(
    fullLower,
    /\b(?:đầu tiên|trước tiên)\b.{3,120}\b(?:tiếp theo|sau đó|rồi)\b|\bsau đó\b.{3,120}\bcuối cùng\b|\bnháy chuột\b.{2,60}\b(?:rồi|sau đó|chọn)\b/gi
  );
  const numberedStepListMatches = countPatternMatches(fullText, /(?:^|\n)\s*(?:1|2|3|4)[\.\)]\s+(?:Mở|Chọn|Nháy|Nhấn|Bấm|Gõ|Nhập|Kéo|Thả|Đặt|Lưu|Tắt|Bật|Sao chép|Dán|Tạo|Đổi|Gắn|Chạy|Kiểm tra|Đóng|Khởi động)/gmi);
  const procedureCount =
    (explicitStepMatches >= 2 ? 2 : explicitStepMatches >= 1 ? 1 : 0) +
    (arrowSequenceMatches >= 2 ? 2 : arrowSequenceMatches >= 1 ? 1 : 0) +
    (temporalChainMatches >= 1 ? 1 : 0) +
    (numberedStepListMatches >= 2 ? 2 : 0);

  // Classification / identification / sorting cues
  const classificationCount = countPatternMatches(
    fullLower,
    /\bphân loại\b|\bphân biệt\b|\bnhóm\b|\bgồm\s+(?:có\s+)?\d+\b|\bgồm\s*:/gi
  ) + countPatternMatches(
    fullLower,
    /\bđúng\s*(?:hay|\/|và)\s*sai\b|\bnên\s*(?:và|\/|hay)\s*không nên\b|\ban toàn\s*(?:và|\/|hay)\s*không an toàn\b|\bphần cứng\b|\bphần mềm\b|\bđầu vào\b|\bđầu ra\b|\blợi ích\b|\btác hại\b|\bnhận diện\b|\bbiểu tượng\b/gi
  );

  // Practical / real-world scenario cues
  const scenarioCount = countPatternMatches(
    fullLower,
    /\btình huống\b|\bvận dụng\b|\bthực hành\b|\bkhi gặp\b|\bgiải quyết\b|\blàm thế nào\b|\bứng dụng\b|\bsửa lỗi\b|\bbảo vệ\b|\btạo ra\b|\bsản phẩm\b|\bví dụ thực tế\b/gi
  );

  // Recall / recognition / memory cues
  const recallCount = countPatternMatches(
    fullLower,
    /\bnhận biết\b|\bgọi tên\b|\bkể tên\b|\bnêu được\b|\bchỉ ra\b|\bghi nhớ\b|\bnhớ lại\b|\bđặc điểm\b|\bchức năng chính\b|\bkhái niệm\b|\bđịnh nghĩa\b/gi
  );

  const isReviewLesson =
    /\bôn tập\b|\btổng hợp\b|\bkiểm tra\b|\bhệ thống hóa\b|\bcủng cố chung\b/i.test(lessonLower) ||
    /\bôn tập toàn\b|\btổng hợp kiến thức\b|\bcủng cố các bài\b/i.test(fullLower);

  return {
    knowledgeCount: kItems.length,
    outcomeCount: yItems.length,
    themeCount: cItems.length,
    distinctTerms,
    crosswordKeywords,
    pairableCount: pairCount,
    procedureCount,
    classificationCount,
    scenarioCount,
    recallCount,
    isReviewLesson,
    gradeNumber: getGradeNumber(String(analysis.detectedGrade || analysis.grade || material.grade)),
    sourceCharCount: fullText.length,
  };
}

function chooseProfile(signals: PedagogicalSignals): LessonPedagogyProfile {
  if (signals.isReviewLesson) return 'review_synthesis';
  if (signals.procedureCount >= 3 && signals.procedureCount >= signals.classificationCount) {
    return 'practice_procedure';
  }
  if (signals.classificationCount >= 3 && signals.classificationCount > signals.procedureCount) {
    return 'classification';
  }
  if (signals.pairableCount >= 4 || signals.crosswordKeywords.length >= 5) {
    return 'theory_terms';
  }
  return 'mixed';
}

function clampCount(raw: number, min: number, max: number): number {
  const allowed = [4, 5, 6, 8, 10];
  const target = Math.max(min, Math.min(max, Math.round(raw)));
  let best = allowed[0];
  let bestDiff = Math.abs(best - target);
  for (const v of allowed) {
    if (v > max) continue;
    const d = Math.abs(v - target);
    if (d < bestDiff) {
      best = v;
      bestDiff = d;
    }
  }
  return Math.min(best, Math.max(4, max));
}

function formatSuggestedCountLabel(gameType: GameType, count: number): string {
  const meta = getGameTypeMeta(gameType);
  if (gameType === 'memory_card') return `${count} cặp thẻ (${count * 2} thẻ)`;
  return `${count} ${meta.unitLabel}`;
}

function pickSuggestedDifficulty(
  signals: PedagogicalSignals,
  gameType: GameType
): 'Dễ' | 'Vừa' | 'Thử thách' {
  if (signals.isReviewLesson && (gameType === 'golden_bell' || gameType === 'car_racing')) {
    return signals.gradeNumber === 5 ? 'Thử thách' : 'Vừa';
  }
  if (signals.gradeNumber === 3 && signals.scenarioCount === 0 && signals.procedureCount <= 1) {
    return 'Dễ';
  }
  if (signals.gradeNumber === 5 && signals.scenarioCount >= 2 && gameType === 'golden_bell') {
    return 'Thử thách';
  }
  return 'Vừa';
}

function pickSuggestedCount(gameType: GameType, signals: PedagogicalSignals): number {
  const baseByGrade = signals.gradeNumber === 3 ? 5 : signals.gradeNumber === 4 ? 6 : 6;
  if (gameType === 'crossword') {
    return clampCount(Math.min(signals.crosswordKeywords.length, baseByGrade), 4, Math.min(8, signals.crosswordKeywords.length));
  }
  if (gameType === 'matching' || gameType === 'memory_card') {
    return clampCount(Math.min(Math.max(4, signals.pairableCount), baseByGrade), 4, 8);
  }
  if (gameType === 'rocket_race') {
    return clampCount(Math.min(signals.procedureCount >= 4 ? 5 : 4, baseByGrade), 4, 6);
  }
  if (gameType === 'golden_bell' || gameType === 'spin_wheel') {
    return clampCount(signals.isReviewLesson ? 8 : Math.max(baseByGrade, signals.knowledgeCount + 1), 5, 10);
  }
  return clampCount(baseByGrade, 4, 8);
}

/**
 * Deterministic pedagogical game recommender grounded strictly in the teacher-confirmed
 * 4-frame source material analysis. Makes ZERO AI calls and caches by analysis version.
 */
export function recommendGamesForMaterial(
  material: LessonMaterial | null | undefined,
  isConfirmed: boolean,
  hasFourFrames: boolean
): GameRecommendationResult {
  const analysis = material?.analysis;
  const version = analysis?.analysisVersion || 'no-ver';
  const hash = analysis?.contentHash || 'no-hash';
  const matId = material?.id || 'no-mat';
  const cacheKey = `${matId}|${version}|${hash}|c=${isConfirmed ? 1 : 0}|f=${hasFourFrames ? 1 : 0}`;

  const cached = recommendationCache.get(cacheKey);
  if (cached) return cached;

  const emptySignals: PedagogicalSignals = {
    knowledgeCount: 0,
    outcomeCount: 0,
    themeCount: 0,
    distinctTerms: [],
    crosswordKeywords: [],
    pairableCount: 0,
    procedureCount: 0,
    classificationCount: 0,
    scenarioCount: 0,
    recallCount: 0,
    isReviewLesson: false,
    gradeNumber: getGradeNumber(material?.grade),
    sourceCharCount: 0,
  };

  if (!material || !analysis || !hasFourFrames || !isConfirmed) {
    const waiting: GameRecommendationResult = {
      status: 'awaiting_confirmation',
      cacheKey,
      profile: 'mixed',
      profileLabel: 'Chưa xác nhận tài liệu nguồn',
      summary: 'Hãy phân tích và xác nhận đủ 4 khung nội dung để trợ lý tự động đề xuất kiểu trò chơi phù hợp nhất.',
      signals: emptySignals,
      recommendations: [],
      ineligibleReasons: {},
    };
    return waiting;
  }

  const signals = analyzePedagogicalSignals(material, analysis);
  if (signals.knowledgeCount === 0 && signals.outcomeCount === 0 && signals.themeCount === 0) {
    const insufficient: GameRecommendationResult = {
      status: 'insufficient_data',
      cacheKey,
      profile: 'mixed',
      profileLabel: 'Chưa đủ dữ liệu trong 4 khung nội dung',
      summary: 'Tài liệu nguồn chưa có đủ dữ kiện để đề xuất tự động. Thầy/Cô có thể kiểm tra lại bản phân tích.',
      signals,
      recommendations: [],
      ineligibleReasons: {},
    };
    return insufficient;
  }

  const profile = chooseProfile(signals);
  const ineligibleReasons: Partial<Record<GameType, string>> = {};
  const scored: Array<{ gameType: GameType; score: number; reason: string }> = [];

  // 1. Speed Quiz (Ai nhanh hơn)
  if (signals.knowledgeCount >= 2 || signals.themeCount >= 2) {
    let score = 52 + Math.min(20, signals.recallCount * 5) + Math.min(10, signals.knowledgeCount * 2);
    if (signals.gradeNumber === 3) score += 8;
    if (signals.isReviewLesson) score += 6;
    scored.push({
      gameType: 'speed_quiz',
      score: Math.min(98, score),
      reason: `Tài liệu có ${signals.knowledgeCount} ý kiến thức trọng tâm rõ ràng, phù hợp câu hỏi nhận biết và phản xạ nhanh.`,
    });
  } else {
    ineligibleReasons.speed_quiz = 'Cần tối thiểu 2 ý kiến thức trọng tâm trong tài liệu.';
  }

  // 2. Matching (Ghép đôi kiến thức) — STRICT pairable gate
  if (signals.pairableCount >= 3) {
    let score = 58 + Math.min(28, signals.pairableCount * 5);
    if (profile === 'theory_terms') score += 10;
    if (signals.gradeNumber <= 4) score += 4;
    scored.push({
      gameType: 'matching',
      score: Math.min(99, score),
      reason: `Tài liệu chứa ${signals.pairableCount} cặp khái niệm – công dụng/mô tả rõ ràng, rất hợp nối dây 2 cột.`,
    });
  } else {
    ineligibleReasons.matching = 'Tài liệu chưa có đủ tối thiểu 3 cặp thuật ngữ – chức năng/giải thích rõ ràng.';
  }

  // 3. Treasure Hunt (Ô cửa bí mật)
  if (signals.knowledgeCount >= 3 && signals.outcomeCount >= 2) {
    let score = 50 + Math.min(18, signals.knowledgeCount * 3) + Math.min(12, signals.outcomeCount * 3);
    if (signals.isReviewLesson) score += 10;
    if (signals.scenarioCount >= 1) score += 6;
    scored.push({
      gameType: 'treasure_hunt',
      score: Math.min(94, score),
      reason: `Có ${signals.knowledgeCount} ý kiến thức và ${signals.outcomeCount} yêu cầu cần đạt, phù hợp mở ô cửa khám phá và ôn tập.`,
    });
  } else {
    ineligibleReasons.treasure_hunt = 'Phù hợp hơn khi tài liệu có ít nhất 3 ý kiến thức và 2 yêu cầu cần đạt.';
  }

  // 4. Spin Wheel (Vòng quay may mắn)
  if (signals.knowledgeCount >= 3 && signals.themeCount >= 3) {
    let score = 48 + Math.min(16, signals.themeCount * 3) + (signals.isReviewLesson ? 18 : 4);
    if (signals.gradeNumber === 4) score += 4;
    scored.push({
      gameType: 'spin_wheel',
      score: Math.min(96, score),
      reason: `Nội dung trải rộng qua ${signals.themeCount} chủ đề câu hỏi, hợp quay ngẫu nhiên để củng cố cả lớp.`,
    });
  } else {
    ineligibleReasons.spin_wheel = 'Phù hợp hơn cho bài có từ 3 nội dung câu hỏi trở lên để quay ôn tập đa dạng.';
  }

  // 5. Fishing (Kéo thả đáp án)
  if (signals.classificationCount >= 2 || signals.pairableCount >= 3) {
    let score = 48 + Math.min(26, signals.classificationCount * 8) + Math.min(10, signals.pairableCount * 2);
    if (profile === 'classification') score += 12;
    if (signals.gradeNumber === 3) score += 6;
    scored.push({
      gameType: 'fishing',
      score: Math.min(96, score),
      reason:
        signals.classificationCount >= 2
          ? 'Tài liệu có nội dung phân loại/nhận diện đối tượng rõ, rất trực quan cho hoạt động kéo thả đáp án.'
          : 'Có thể chuyển các cặp nhận diện trong bài thành thử thách kéo thả trực quan cho học sinh tiểu học.',
    });
  } else {
    ineligibleReasons.fishing = 'Tài liệu chưa có nhiều tiêu chí phân loại hoặc nhận diện đối tượng.';
  }

  // 6. Rocket Race (Sắp xếp đúng thứ tự) — STRICT procedure gate!
  if (signals.procedureCount >= 1) {
    let score = 62 + Math.min(28, signals.procedureCount * 7) + Math.min(6, signals.scenarioCount * 3);
    if (profile === 'practice_procedure') score += 8;
    if (signals.gradeNumber >= 4) score += 4;
    scored.push({
      gameType: 'rocket_race',
      score: Math.min(99, score),
      reason: 'Tài liệu có quy trình/bước thao tác theo trình tự cụ thể, phù hợp luyện sắp xếp đúng thứ tự thực hiện.',
    });
  } else {
    ineligibleReasons.rocket_race = 'Tài liệu không có quy trình hoặc trình tự các bước thao tác phù hợp để sắp xếp.';
  }

  // 7. Car Racing (Vượt chướng ngại vật)
  if (signals.themeCount >= 3 && (signals.scenarioCount >= 1 || signals.procedureCount >= 1 || signals.knowledgeCount >= 3)) {
    let score = 50 + Math.min(18, signals.scenarioCount * 6) + Math.min(12, signals.themeCount * 2);
    if (signals.gradeNumber >= 4) score += 5;
    if (signals.isReviewLesson) score += 6;
    scored.push({
      gameType: 'car_racing',
      score: Math.min(95, score),
      reason: 'Bài học phù hợp luyện tập tăng dần độ khó qua các chặng thử thách để củng cố kỹ năng.',
    });
  } else {
    ineligibleReasons.car_racing = 'Cần ít nhất 3 chủ đề câu hỏi hoặc tình huống luyện tập theo nhiều mức độ.';
  }

  // 8. Golden Bell (Thử thách kiến thức)
  if (signals.isReviewLesson || (signals.knowledgeCount >= 4 && signals.outcomeCount >= 2)) {
    let score = 54 + (signals.isReviewLesson ? 28 : 8) + Math.min(12, signals.scenarioCount * 4);
    if (signals.gradeNumber === 5) score += 7;
    scored.push({
      gameType: 'golden_bell',
      score: Math.min(99, score),
      reason: signals.isReviewLesson
        ? 'Đây là bài ôn tập/tổng hợp nhiều nội dung, rất thích hợp đánh giá toàn diện kiểu Rung chuông vàng.'
        : `Tài liệu có ${signals.knowledgeCount} ý kiến thức trọng tâm, phù hợp câu hỏi thử thách đánh giá mức độ hiểu bài.`,
    });
  } else {
    ineligibleReasons.golden_bell = 'Phù hợp hơn cho bài ôn tập tổng hợp hoặc tài liệu có từ 4 ý kiến thức trọng tâm trở lên.';
  }

  // 9. Crossword (Ô chữ công nghệ) — STRICT keyword gate!
  if (signals.crosswordKeywords.length >= 4) {
    let score = 52 + Math.min(28, signals.crosswordKeywords.length * 4);
    if (profile === 'theory_terms') score += 9;
    if (signals.gradeNumber >= 4) score += 5;
    scored.push({
      gameType: 'crossword',
      score: Math.min(97, score),
      reason: `Tài liệu có ${signals.crosswordKeywords.length} thuật ngữ/từ khóa rõ ràng để thiết kế lưới ô chữ công nghệ.`,
    });
  } else {
    ineligibleReasons.crossword = `Tài liệu hiện chỉ trích xuất được ${signals.crosswordKeywords.length} từ khóa hợp lệ (cần tối thiểu 4 từ khóa cho ô chữ).`;
  }

  // 10. Memory Card (Lật thẻ ghép đôi) — STRICT pairable gate!
  if (signals.pairableCount >= 3) {
    let score = 56 + Math.min(26, signals.pairableCount * 5);
    if (signals.gradeNumber === 3) score += 10;
    else if (signals.gradeNumber === 4) score += 3;
    if (profile === 'theory_terms') score += 6;
    scored.push({
      gameType: 'memory_card',
      score: Math.min(98, score),
      reason: `Phù hợp ghi nhớ ${signals.pairableCount} cặp thuật ngữ – chức năng/khái niệm bằng hình thức lật thẻ tương tác.`,
    });
  } else {
    ineligibleReasons.memory_card = 'Tài liệu chưa có đủ tối thiểu 3 cặp kiến thức đối xứng để tạo bộ lật thẻ ghép đôi.';
  }

  // Sort deterministically by score desc, then pedagogy tie-breaker (specialized games slightly preferred on ties)
  const priorityTie: Partial<Record<GameType, number>> = {
    rocket_race: 10,
    matching: 9,
    memory_card: 8,
    crossword: 7,
    golden_bell: 6,
    fishing: 5,
    speed_quiz: 4,
    spin_wheel: 3,
    treasure_hunt: 2,
    car_racing: 1,
  };

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (priorityTie[b.gameType] || 0) - (priorityTie[a.gameType] || 0);
  });

  const top3: GameRecommendationItem[] = scored.slice(0, 3).map((item, idx) => {
    const suggestedCount = pickSuggestedCount(item.gameType, signals);
    const suggestedDifficulty = pickSuggestedDifficulty(signals, item.gameType);
    return {
      gameType: item.gameType,
      rank: (idx + 1) as 1 | 2 | 3,
      score: item.score,
      badge: 'Đề xuất cho bài học này',
      reason: item.reason,
      suggestedCount,
      suggestedCountLabel: formatSuggestedCountLabel(item.gameType, suggestedCount),
      suggestedDifficulty,
    };
  });

  const summaryParts: string[] = [];
  if (signals.pairableCount >= 3) summaryParts.push(`${signals.pairableCount} cặp thuật ngữ/công dụng`);
  if (signals.crosswordKeywords.length >= 4) summaryParts.push(`${signals.crosswordKeywords.length} từ khóa`);
  if (signals.procedureCount >= 1) summaryParts.push('có quy trình theo bước');
  if (signals.classificationCount >= 2) summaryParts.push('có nội dung phân loại');
  if (signals.isReviewLesson) summaryParts.push('phạm vi ôn tập tổng hợp');

  const result: GameRecommendationResult = {
    status: 'ready',
    cacheKey,
    profile,
    profileLabel: PROFILE_LABELS[profile],
    summary:
      summaryParts.length > 0
        ? `Dựa trên 4 khung nội dung đã xác nhận (${summaryParts.join(', ')}), phù hợp nhất với ${PROFILE_LABELS[profile].toLowerCase()}.`
        : `Dựa trên 4 khung nội dung đã xác nhận (${signals.knowledgeCount} ý kiến thức, ${signals.outcomeCount} yêu cầu cần đạt).`,
    signals,
    recommendations: top3,
    ineligibleReasons,
  };

  // Bounded cache (max 40 entries)
  if (recommendationCache.size >= 40) {
    const oldest = recommendationCache.keys().next().value;
    if (oldest) recommendationCache.delete(oldest);
  }
  recommendationCache.set(cacheKey, result);
  return result;
}

export function clearGameRecommendationCache(): void {
  recommendationCache.clear();
}

export function getSuggestedCountOptions(gameType: GameType): Array<{ value: number; label: string }> {
  const meta = getGameTypeMeta(gameType);
  if (gameType === 'memory_card') {
    return [
      { value: 4, label: '4 cặp (8 thẻ - Nhanh)' },
      { value: 5, label: '5 cặp (10 thẻ - Khởi động)' },
      { value: 6, label: '6 cặp (12 thẻ - Lưới 4×3)' },
      { value: 8, label: '8 cặp (16 thẻ - Lưới 4×4)' },
      { value: 10, label: '10 cặp (20 thẻ - Thử thách)' },
    ];
  }
  return [
    { value: 4, label: `4 ${meta.unitLabel} (Nhanh)` },
    { value: 5, label: `5 ${meta.unitLabel} (Khởi động 5 phút)` },
    { value: 6, label: `6 ${meta.unitLabel} (Vừa phải)` },
    { value: 8, label: `8 ${meta.unitLabel} (Luyện tập)` },
    { value: 10, label: `10 ${meta.unitLabel} (Tổng hợp nâng cao)` },
  ];
}

export function formatGradeAudienceHint(grade: GradeLevel | string): string {
  const g = getGradeNumber(grade);
  if (g === 3) return 'Ưu tiên ngắn gọn, trực quan, thao tác đơn giản cho học sinh lớp 3.';
  if (g === 4) return 'Cân bằng giữa ghi nhớ thuật ngữ và luyện tập thao tác cho học sinh lớp 4.';
  return 'Tăng cường suy luận, quy trình thực hành và vận dụng tổng hợp cho học sinh lớp 5.';
}
