import {
  GradeLevel,
  Worksheet,
  WorksheetExercise,
  WorksheetFormatDistribution,
  WorksheetCognitiveDistribution,
} from '../types';

export interface WorksheetOptions {
  grade: GradeLevel;
  lessonTitle: string;
  studentType: 'Phiếu cá nhân' | 'Phiếu nhóm' | 'Phiếu thực hành' | 'Phiếu củng cố' | 'Phiếu vận dụng';
  exerciseCount?: number;
  schoolName?: string;
  teacherName?: string;
  formatDistribution?: WorksheetFormatDistribution;
  cognitiveDistribution?: WorksheetCognitiveDistribution;
}

/**
 * Đã loại bỏ hoàn toàn các gói câu hỏi mẫu tĩnh / chủ đề chung chung.
 * Mọi phiếu học tập phải được tạo qua API /api/ai/worksheet-from-material
 * dựa trên tài liệu nguồn đã được Giáo viên xác nhận.
 */
export function generateCurriculumWorksheet(opts: WorksheetOptions): Worksheet {
  throw new Error(
    `Không cho phép tạo phiếu từ kho câu hỏi mẫu chung cho bài "${opts.lessonTitle}" (${opts.grade}). Vui lòng tải/chọn tài liệu nguồn và xác nhận ở Bước 1 trước khi tạo phiếu qua AI.`
  );
}

export function generateSingleExerciseReplacement(opts: {
  grade: GradeLevel;
  lessonTitle: string;
  type: WorksheetExercise['type'];
  cognitiveLevel: 'Nhận biết' | 'Thông hiểu' | 'Vận dụng';
  index: number;
  totalCount: number;
  teacherName?: string;
}): WorksheetExercise {
  throw new Error(
    `Không cho phép thay thế câu hỏi bằng mẫu tĩnh cho bài "${opts.lessonTitle}" (${opts.grade}). Vui lòng dùng tính năng AI tạo lại bám sát tài liệu nguồn.`
  );
}
