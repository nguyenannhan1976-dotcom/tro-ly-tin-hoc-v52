import type {
  GradeLevel,
  LessonMaterial,
  MaterialAnalysisResult,
  MaterialConfirmationRecord,
} from '../types';

export interface MaterialConfirmationState {
  hasAnalysis: boolean;
  hasFourFrames: boolean;
  isLessonMatched: boolean;
  canConfirm: boolean;
  isConfirmed: boolean;
  blockReason?: string;
  confirmationRecord?: MaterialConfirmationRecord;
}

export function hasCompleteFourFramesAnalysis(
  analysis?: MaterialAnalysisResult | null
): boolean {
  if (!analysis) return false;
  if (!analysis.analysisVersion || !String(analysis.analysisVersion).trim()) {
    return false;
  }
  const hasK =
    Array.isArray(analysis.coreKnowledge) &&
    analysis.coreKnowledge.some((item) =>
      typeof item === 'string' ? item.trim().length > 0 : Boolean(item?.content?.trim())
    );
  const hasY =
    Array.isArray(analysis.learningOutcomes) &&
    analysis.learningOutcomes.some((item) =>
      typeof item === 'string' ? item.trim().length > 0 : Boolean(item?.outcome?.trim())
    );
  const hasC =
    Array.isArray(analysis.questionThemes) &&
    analysis.questionThemes.some((item) =>
      typeof item === 'string' ? item.trim().length > 0 : Boolean(item?.theme?.trim())
    );
  const hasSummary =
    typeof analysis.rawSummary === 'string' && analysis.rawSummary.trim().length > 0;

  return hasK && hasY && hasC && hasSummary;
}

export function hasCompleteFourFrames(
  material?: LessonMaterial | null
): boolean {
  if (!material) return false;
  return hasCompleteFourFramesAnalysis(material.analysis);
}

/**
 * Single source of truth used by LessonSourceSelector, WorksheetModule, and GameWorkshopModule
 * to guarantee identical confirmation status bound to (grade, lessonTitle, materialId, analysisVersion).
 */
export function getMaterialConfirmationState(
  material: LessonMaterial | null | undefined,
  currentGrade: GradeLevel | string,
  currentLesson: string
): MaterialConfirmationState {
  if (!material || !material.analysis) {
    return {
      hasAnalysis: false,
      hasFourFrames: false,
      isLessonMatched: false,
      canConfirm: false,
      isConfirmed: false,
      blockReason: 'Chưa có tài liệu được đọc hiểu & phân tích thành công.',
    };
  }

  const analysis = material.analysis;
  const hasFourFrames = hasCompleteFourFramesAnalysis(analysis);

  if (!hasFourFrames) {
    return {
      hasAnalysis: true,
      hasFourFrames: false,
      isLessonMatched: false,
      canConfirm: false,
      isConfirmed: false,
      blockReason:
        'Kết quả phân tích chưa đầy đủ cả 4 khung nội dung chuẩn. Vui lòng phân tích lại tài liệu nguồn.',
    };
  }

  const materialMatchesCurrentSelection =
    material.grade === currentGrade && material.lessonTitle === currentLesson;

  if (!materialMatchesCurrentSelection) {
    return {
      hasAnalysis: true,
      hasFourFrames: true,
      isLessonMatched: false,
      canConfirm: false,
      isConfirmed: false,
      blockReason: `Tài liệu đang thuộc ${material.grade} – ${material.lessonTitle}, không khớp với bài học đang chọn (${currentGrade} – ${currentLesson}).`,
    };
  }

  if (analysis.isMatchLesson === false) {
    return {
      hasAnalysis: true,
      hasFourFrames: true,
      isLessonMatched: false,
      canConfirm: false,
      isConfirmed: false,
      blockReason:
        analysis.matchWarning ||
        'Nội dung tài liệu không khớp khối lớp hoặc bài học đang chọn, không thể xác nhận.',
    };
  }

  const record = analysis.confirmationRecord;
  const recordValid =
    !record ||
    (record.confirmed === true &&
      record.grade === currentGrade &&
      record.lessonTitle === currentLesson &&
      record.materialId === material.id &&
      record.analysisVersion === analysis.analysisVersion);

  const isConfirmed = analysis.isConfirmedByTeacher === true && recordValid;

  return {
    hasAnalysis: true,
    hasFourFrames: true,
    isLessonMatched: true,
    canConfirm: true,
    isConfirmed,
    confirmationRecord: isConfirmed ? record : undefined,
    blockReason: isConfirmed
      ? undefined
      : 'Vui lòng kiểm tra 4 khung nội dung và bấm "XÁC NHẬN NỘI DUNG ĐÚNG BÀI HỌC".',
  };
}
