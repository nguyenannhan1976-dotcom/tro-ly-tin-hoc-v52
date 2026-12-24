import type {
  BookSeries,
  ConsistencyAudit,
  CurriculumLesson,
  GradeLevel,
  LessonMaterial,
  MaterialAnalysisResult,
} from '../types/index.ts';

export const TEACHER_SELECTION_STORAGE_KEY = 'tin_hoc_teacher_selection_v1';
export const LAST_MATERIAL_BY_LESSON_KEY = 'tin_hoc_last_material_by_lesson_v1';

export const SUPPORTED_GRADES: GradeLevel[] = ['Lớp 3', 'Lớp 4', 'Lớp 5'];

export const SUPPORTED_BOOK_SERIES: BookSeries[] = [
  'Kết nối tri thức',
  'Chân trời sáng tạo',
  'Cánh Diều',
  'Khác',
];

export type DetectionConfidence = 'high' | 'medium' | 'low';

export interface TeacherSelectionPrefs {
  currentModule: 'dashboard' | 'games' | 'worksheet' | 'library' | 'curriculum' | 'settings';
  currentGrade: GradeLevel;
  currentLesson: string;
}

const VALID_MODULES = new Set<TeacherSelectionPrefs['currentModule']>([
  'dashboard',
  'games',
  'worksheet',
  'library',
  'curriculum',
  'settings',
]);

export function normalizeBookSeries(raw?: string | null): BookSeries | '' {
  if (!raw) return '';
  const cleaned = String(raw).trim();
  const lower = cleaned.toLowerCase();
  const noAccent = lower
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');

  if (
    noAccent.includes('ket noi tri thuc') ||
    noAccent.includes('kntt') ||
    noAccent.includes('knnt')
  ) {
    return 'Kết nối tri thức';
  }
  if (noAccent.includes('chan troi sang tao') || noAccent.includes('ctst')) {
    return 'Chân trời sáng tạo';
  }
  if (noAccent.includes('canh dieu') || noAccent.includes('cd ')) {
    return 'Cánh Diều';
  }
  if (noAccent === 'khac') {
    return 'Khác';
  }
  return '';
}

export function normalizeGradeLevel(raw?: string | null): GradeLevel | '' {
  if (!raw) return '';
  const s = String(raw).trim();
  if (s === 'Lớp 3' || s === 'Lớp 4' || s === 'Lớp 5') return s;
  const noAccent = s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
  const m = noAccent.match(/\blop\s*([345])\b|\bgrade\s*([345])\b|\bkhoi\s*([345])\b|\btin\s*hoc\s*([345])\b/);
  if (m) {
    const num = m[1] || m[2] || m[3] || m[4];
    return `Lớp ${num}` as GradeLevel;
  }
  return '';
}

export function normalizeLessonNumberDisplay(raw?: string | null): string {
  if (!raw) return '';
  const s = String(raw).trim();
  const noAccent = s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
  const m = noAccent.match(/\bbai\s*(\d+\s*[a-b]?)\b/);
  if (m) {
    const token = m[1].replace(/\s+/g, '').toUpperCase();
    return `Bài ${token}`;
  }
  const pure = s.match(/^(\d+\s*[a-bA-B]?)$/);
  if (pure) {
    return `Bài ${pure[1].replace(/\s+/g, '').toUpperCase()}`;
  }
  return '';
}

export function extractLessonToken(raw?: string | null): string {
  const display = normalizeLessonNumberDisplay(raw);
  if (!display) return '';
  return display.replace(/^Bài\s*/i, '').replace(/\s+/g, '').toUpperCase();
}

export function stripLessonTitleCore(raw?: string | null): string {
  if (!raw) return '';
  return String(raw)
    .replace(/^bài\s*\d+\s*[a-b]?\s*[.:–—-]?\s*/i, '')
    .replace(/^bai\s*\d+\s*[a-b]?\s*[.:–—-]?\s*/i, '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectBookSeriesFromText(text?: string | null): BookSeries | '' {
  if (!text) return '';
  return normalizeBookSeries(text);
}

export function detectGradeFromText(text?: string | null): GradeLevel | '' {
  if (!text) return '';
  return normalizeGradeLevel(text);
}

export function detectLessonNumberFromText(text?: string | null): string {
  if (!text) return '';
  return normalizeLessonNumberDisplay(text);
}

export interface CurriculumMatchResult {
  targetGrade: GradeLevel;
  matchedLesson: CurriculumLesson | null;
  matchQuality: 'exact' | 'number' | 'title' | 'none';
}

export function resolveCurriculumMatch(opts: {
  detectedGrade?: string | null;
  detectedLessonNumber?: string | null;
  detectedLessonTitle?: string | null;
  fallbackGrade: GradeLevel;
  lessons: CurriculumLesson[];
}): CurriculumMatchResult {
  const { detectedGrade, detectedLessonNumber, detectedLessonTitle, fallbackGrade, lessons } = opts;

  const targetGrade: GradeLevel = normalizeGradeLevel(detectedGrade) || fallbackGrade;
  const gLessons = lessons.filter((l) => l.grade === targetGrade);
  const token =
    extractLessonToken(detectedLessonNumber) || extractLessonToken(detectedLessonTitle);
  const detTitleRaw = String(detectedLessonTitle || '').trim();
  const detCore = stripLessonTitleCore(detTitleRaw);

  if (detTitleRaw) {
    const exactMatch = gLessons.find(
      (l) => l.fullDisplayTitle.toLowerCase() === detTitleRaw.toLowerCase()
    );
    if (exactMatch) {
      return { targetGrade, matchedLesson: exactMatch, matchQuality: 'exact' };
    }
  }

  if (token) {
    const numberMatch = gLessons.find(
      (l) => `${l.lessonNumber}${l.variant || ''}`.toUpperCase() === token
    );
    if (numberMatch) {
      return { targetGrade, matchedLesson: numberMatch, matchQuality: 'number' };
    }
  }

  if (detCore.length >= 4) {
    const detWords = detCore.split(/\s+/).filter((w) => w.length >= 2);
    let bestLesson: CurriculumLesson | null = null;
    let bestScore = 0;

    for (const l of gLessons) {
      const lCore = stripLessonTitleCore(l.title);
      if (lCore === detCore || lCore.includes(detCore) || detCore.includes(lCore)) {
        return { targetGrade, matchedLesson: l, matchQuality: 'title' };
      }
      const lWords = new Set(lCore.split(/\s+/).filter((w) => w.length >= 2));
      if (lWords.size === 0 || detWords.length === 0) continue;
      const overlap = detWords.filter((w) => lWords.has(w)).length;
      const score = overlap / Math.max(lWords.size, detWords.length);
      if (score > bestScore) {
        bestScore = score;
        bestLesson = l;
      }
    }

    if (bestLesson && bestScore >= 0.45) {
      return { targetGrade, matchedLesson: bestLesson, matchQuality: 'title' };
    }
  }

  return { targetGrade, matchedLesson: null, matchQuality: 'none' };
}

/**
 * Deterministic 4-frame consistency check (K -> Y -> C -> rawSummary).
 * Re-run after syncing a material to a new grade/lesson so we guarantee internal linkage stays valid.
 */
export function auditFourFrameConsistency(
  analysis?: Partial<MaterialAnalysisResult> | null
): ConsistencyAudit {
  const warnings: string[] = [];
  if (!analysis) {
    return {
      isConsistent: false,
      warnings: ['Chưa có dữ liệu phân tích 4 khung để kiểm tra tính nhất quán.'],
    };
  }

  const coreK = Array.isArray(analysis.coreKnowledge) ? analysis.coreKnowledge : [];
  const coreY = Array.isArray(analysis.learningOutcomes) ? analysis.learningOutcomes : [];
  const coreC = Array.isArray(analysis.questionThemes) ? analysis.questionThemes : [];
  const summary = typeof analysis.rawSummary === 'string' ? analysis.rawSummary.trim() : '';

  if (coreK.length === 0) {
    warnings.push('Khung 1 (Kiến thức trọng tâm) đang trống.');
  }
  if (coreY.length === 0) {
    warnings.push('Khung 2 (Yêu cầu cần đạt) đang trống.');
  }
  if (coreC.length === 0) {
    warnings.push('Khung 3 (Nội dung xây dựng câu hỏi) đang trống.');
  }
  if (!summary) {
    warnings.push('Khung 4 (Bản tóm tắt sư phạm) đang trống.');
  }

  const structuredK = Array.isArray(analysis.structuredKnowledge)
    ? analysis.structuredKnowledge
    : [];
  const structuredY = Array.isArray(analysis.structuredOutcomes)
    ? analysis.structuredOutcomes
    : [];
  const structuredC = Array.isArray(analysis.structuredThemes)
    ? analysis.structuredThemes
    : [];

  if (structuredK.length > 0) {
    const validKIds = new Set(structuredK.map((k) => k.id).filter(Boolean));
    const validYIds = new Set(structuredY.map((y) => y.id).filter(Boolean));

    for (const y of structuredY) {
      const refs = Array.isArray(y.relatedKnowledgeIds) ? y.relatedKnowledgeIds : [];
      if (refs.length === 0 || !refs.some((id) => validKIds.has(id))) {
        warnings.push(
          `YCCĐ ${y.id || '?'} chưa liên kết tới mã kiến thức [K] hợp lệ ở Khung 1.`
        );
      }
    }

    for (const c of structuredC) {
      if (!c.relatedKnowledgeId || !validKIds.has(c.relatedKnowledgeId)) {
        warnings.push(
          `Chủ đề câu hỏi ${c.id || '?'} thiếu liên kết tới mã [K] hợp lệ.`
        );
      }
      if (validYIds.size > 0 && (!c.relatedOutcomeId || !validYIds.has(c.relatedOutcomeId))) {
        warnings.push(
          `Chủ đề câu hỏi ${c.id || '?'} thiếu liên kết tới mã [Y] hợp lệ.`
        );
      }
    }
  }

  // Also preserve any non-linkage warnings (e.g., boilerplate phrase warning) already recorded during AI analysis
  const existingWarnings = Array.isArray(analysis.consistencyAudit?.warnings)
    ? analysis.consistencyAudit!.warnings
    : [];
  for (const w of existingWarnings) {
    if (
      w &&
      !w.includes('đang trống') &&
      !w.includes('liên kết') &&
      !w.includes('tham chiếu') &&
      !warnings.includes(w)
    ) {
      warnings.push(w);
    }
  }

  return {
    isConsistent: warnings.length === 0,
    warnings,
  };
}

export function shouldShowSyncBanner(
  material: LessonMaterial | null | undefined,
  isLessonMatched: boolean
): boolean {
  if (!material?.analysis) return false;
  const a = material.analysis;
  if (!isLessonMatched) return true;
  if (a.isMatchLesson === false) return true;
  if (a.matchWarning && a.matchWarning.trim().length > 0) return true;
  if (a.detectionConfidence === 'low' || a.detectionConfidence === 'medium') {
    // Keep banner visible while unconfirmed so teacher can manually verify/adjust detected lesson metadata
    return !a.isConfirmedByTeacher;
  }
  return false;
}

export function loadTeacherSelection(
  lessons: CurriculumLesson[],
  defaults: TeacherSelectionPrefs
): TeacherSelectionPrefs {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return defaults;
    const raw = window.localStorage.getItem(TEACHER_SELECTION_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<TeacherSelectionPrefs>;

    const currentModule =
      parsed.currentModule && VALID_MODULES.has(parsed.currentModule)
        ? parsed.currentModule
        : defaults.currentModule;

    const currentGrade = normalizeGradeLevel(parsed.currentGrade) || defaults.currentGrade;
    const savedLesson = typeof parsed.currentLesson === 'string' ? parsed.currentLesson.trim() : '';

    if (savedLesson) {
      return { currentModule, currentGrade, currentLesson: savedLesson };
    }

    const firstLesson = lessons.find((l) => l.grade === currentGrade);
    return {
      currentModule,
      currentGrade,
      currentLesson: firstLesson?.fullDisplayTitle || defaults.currentLesson,
    };
  } catch {
    return defaults;
  }
}

export function saveTeacherSelection(prefs: TeacherSelectionPrefs): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(TEACHER_SELECTION_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

function getLessonMaterialStorageKey(grade: string, lessonTitle: string): string {
  return `${grade}::${lessonTitle}`;
}

export function saveLastMaterialIdForLesson(
  grade: string,
  lessonTitle: string,
  materialId: string
): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(LAST_MATERIAL_BY_LESSON_KEY);
    const map: Record<string, string> = raw ? JSON.parse(raw) : {};
    map[getLessonMaterialStorageKey(grade, lessonTitle)] = materialId;
    // Keep map bounded
    const entries = Object.entries(map);
    const trimmed = entries.length > 100 ? Object.fromEntries(entries.slice(-100)) : map;
    window.localStorage.setItem(LAST_MATERIAL_BY_LESSON_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLastMaterialIdForLesson(
  grade: string,
  lessonTitle: string
): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(LAST_MATERIAL_BY_LESSON_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, string>;
    return map[getLessonMaterialStorageKey(grade, lessonTitle)] || null;
  } catch {
    return null;
  }
}

export function formatDetectionConfidenceLabel(confidence?: DetectionConfidence): {
  label: string;
  className: string;
} {
  if (confidence === 'high') {
    return {
      label: 'Tin cậy cao',
      className: 'bg-emerald-100 text-emerald-800 border-emerald-300',
    };
  }
  if (confidence === 'medium') {
    return {
      label: 'Cần đối chiếu',
      className: 'bg-amber-100 text-amber-800 border-amber-300',
    };
  }
  if (confidence === 'low') {
    return {
      label: 'Chưa chắc chắn',
      className: 'bg-rose-100 text-rose-800 border-rose-300',
    };
  }
  return {
    label: 'Cần kiểm tra',
    className: 'bg-slate-100 text-slate-700 border-slate-300',
  };
}
