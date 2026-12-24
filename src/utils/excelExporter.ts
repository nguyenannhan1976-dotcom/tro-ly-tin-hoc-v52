import * as XLSX from 'xlsx';
import { formatClassNameWithPrefix, normalizeClassName } from './classUtils';
import {
  ActiveFilterMeta,
  computeGameStats,
  computeWorksheetStats,
  formatDateTimeVi,
  formatDurationVi,
  formatFilterScopeLabel,
  getGameTT27Evaluation,
  getWorksheetEffectiveScore,
  getWorksheetStatusLabel,
  getWorksheetTT27Evaluation,
  groupAttemptsByStudent,
  normalizeStudentKey,
} from './assessmentUtils';
import {
  analyzeGameSession,
  analyzeWorksheetSubmission,
  buildWeakKnowledgeReport,
  getGameStudentMeta,
  getWorksheetCountsFromAnalyzed,
  getWorksheetStudentMeta,
  STATUS_META_MAP,
} from './assessmentAnalytics';
import { GameItem, StudentGameSession, StudentWorksheetSubmission } from '../types';
import { getGameTypeMeta } from './gameMeta';

export const EXCEL_SHEET_NAMES = {
  SUMMARY: 'Tổng hợp kết quả HS',
  DETAILS: 'Chi tiết từng câu',
  ANALYTICS: 'Thống kê câu & KT sai',
} as const;

export interface WorksheetData {
  id: string;
  shareCode?: string;
  grade: string;
  lessonTitle: string;
  studentType?: string;
  bookSeries?: string;
  duration?: string;
  exercises?: any[];
}

function sanitizeFileSegment(raw: string): string {
  return (raw || 'BaoCao')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .trim()
    .slice(0, 60);
}

/**
 * Pure builder returning a 3-sheet XLSX.WorkBook for filtered worksheet submissions.
 * Sheet 1: Tổng hợp kết quả HS
 * Sheet 2: Chi tiết từng câu
 * Sheet 3: Thống kê câu & KT sai
 */
export function buildWorksheetExcelWorkbook(
  worksheet: WorksheetData,
  submissions: StudentWorksheetSubmission[],
  filterMeta?: ActiveFilterMeta,
  worksheetLookup?: Record<string, { title: string; shareCode?: string; exercises?: any[] }>
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const scopeLabel = filterMeta
    ? formatFilterScopeLabel(filterMeta)
    : `${worksheet.grade} • ${worksheet.lessonTitle}`;

  const analyzeSub = (sub: StudentWorksheetSubmission) => {
    const wsInfo = worksheetLookup?.[sub.worksheetId];
    const refExercises =
      sub.questionSnapshots && Object.keys(sub.questionSnapshots).length > 0
        ? undefined
        : sub.worksheetId === worksheet.id
          ? worksheet.exercises
          : wsInfo?.exercises;
    return analyzeWorksheetSubmission(sub, refExercises);
  };

  const attemptGroups = groupAttemptsByStudent(
    submissions,
    (s) => s.studentKey || normalizeStudentKey(s.studentName, s.className, s.grade),
    (s) => s.submittedAt
  );

  const attemptOrderMap = new Map<string, string>();
  attemptGroups.forEach((arr) => {
    const oldestFirst = [...arr].reverse();
    oldestFirst.forEach((item, idx) => {
      attemptOrderMap.set(item.id, `${idx + 1}/${arr.length}`);
    });
  });

  // Sheet 1: Tổng hợp kết quả HS
  const summaryRows = submissions.map((sub, index) => {
    const wsInfo = worksheetLookup?.[sub.worksheetId];
    const analyzed = analyzeSub(sub);
    const counts = getWorksheetCountsFromAnalyzed(sub, analyzed);
    const effScore = getWorksheetEffectiveScore(sub);
    const evalInfo = getWorksheetTT27Evaluation(sub);
    const statusInfo = getWorksheetStatusLabel(sub);
    const wsTitle =
      wsInfo?.title ||
      (sub.worksheetId === worksheet.id
        ? worksheet.studentType || worksheet.lessonTitle
        : sub.worksheetShareCode
          ? `Phiếu ${sub.worksheetShareCode}`
          : sub.worksheetId || 'Phiếu học tập');

    return {
      'STT': index + 1,
      'Mã bài nộp': sub.id,
      'Họ và tên': sub.studentName || 'Học sinh',
      'Lớp': formatClassNameWithPrefix(sub.className, sub.grade || worksheet.grade),
      'Số máy tính': sub.computerNumber || '—',
      'Bài học': sub.lessonTitle || worksheet.lessonTitle || '—',
      'Phiếu học tập': wsTitle,
      'Lượt làm': attemptOrderMap.get(sub.id) || '1/1',
      'Tổng số câu': counts.total,
      'Đã trả lời': counts.answered,
      'Đúng': counts.correct,
      'Sai': counts.incorrect,
      'Đúng 1 phần': counts.partial,
      'Bỏ trống': counts.unanswered,
      'Chờ chấm': counts.pending,
      'Tỉ lệ đúng (%)': counts.accuracyPercent !== null ? `${counts.accuracyPercent}%` : '—',
      'Tổng điểm (10)': effScore !== null ? effScore : 'Chờ chấm',
      'TG làm bài': formatDurationVi(sub.timeSpentSeconds),
      'Thời điểm nộp': formatDateTimeVi(sub.submittedAt),
      'Trạng thái': statusInfo.label,
      'Mức độ hoàn thành (TT27)': evalInfo.label,
      'Đã hướng dẫn sửa bài': sub.remediationCompleted ? 'Đã hướng dẫn' : 'Chưa',
      'Nhận xét GV': sub.teacherComment || '',
    };
  });

  const wsSummary = XLSX.utils.json_to_sheet(
    summaryRows.length > 0
      ? summaryRows
      : [{ 'Thông báo': `Chưa có bài nộp nào phù hợp bộ lọc: ${scopeLabel}` }]
  );
  wsSummary['!cols'] = [
    { wch: 6 }, { wch: 22 }, { wch: 24 }, { wch: 10 }, { wch: 12 }, { wch: 28 },
    { wch: 22 }, { wch: 10 }, { wch: 11 }, { wch: 11 }, { wch: 8 }, { wch: 8 },
    { wch: 12 }, { wch: 10 }, { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 13 },
    { wch: 20 }, { wch: 18 }, { wch: 22 }, { wch: 20 }, { wch: 36 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, EXCEL_SHEET_NAMES.SUMMARY);

  // Sheet 2: Chi tiết từng câu
  const detailRows: Record<string, any>[] = [];
  submissions.forEach((sub) => {
    const analyzed = analyzeSub(sub);
    const cls = formatClassNameWithPrefix(sub.className, sub.grade || worksheet.grade);
    analyzed.forEach((q) => {
      detailRows.push({
        'Mã bài nộp': sub.id,
        'Họ và tên': sub.studentName || 'Học sinh',
        'Lớp': cls,
        'Số máy': sub.computerNumber || '—',
        'Bài học': sub.lessonTitle || worksheet.lessonTitle || '—',
        'Câu số': q.index,
        'Mã câu hỏi': q.id,
        'Dạng câu hỏi': q.itemTypeLabel,
        'Nội dung câu hỏi': q.prompt,
        'Câu trả lời của HS': q.studentAnswer,
        'Đáp án đúng': q.correctAnswer,
        'Kết quả': STATUS_META_MAP[q.status].label,
        'Điểm đạt': q.scoreEarned !== null ? q.scoreEarned : '—',
        'Điểm tối đa': q.maxScore !== null ? q.maxScore : '—',
        'Vị trí / Phân tích lỗi': q.errorLocation,
        'Kiến thức': q.knowledgeLabel,
        'Ghi chú GV theo câu': q.teacherNote || '',
        'Nhận xét chung GV': sub.teacherComment || '',
      });
    });
  });

  const wsDetails = XLSX.utils.json_to_sheet(
    detailRows.length > 0
      ? detailRows
      : [{ 'Thông báo': `Chưa có chi tiết câu trả lời phù hợp bộ lọc: ${scopeLabel}` }]
  );
  wsDetails['!cols'] = [
    { wch: 22 }, { wch: 22 }, { wch: 10 }, { wch: 10 }, { wch: 26 }, { wch: 8 },
    { wch: 18 }, { wch: 18 }, { wch: 38 }, { wch: 30 }, { wch: 30 }, { wch: 16 },
    { wch: 10 }, { wch: 12 }, { wch: 36 }, { wch: 22 }, { wch: 28 }, { wch: 30 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDetails, EXCEL_SHEET_NAMES.DETAILS);

  // Sheet 3: Thống kê câu & KT sai
  const report = buildWeakKnowledgeReport(submissions, analyzeSub, getWorksheetStudentMeta);
  const overall = computeWorksheetStats(submissions);
  const analyticsRows: Record<string, any>[] = [];

  analyticsRows.push({
    'Nhóm thống kê': 'PHẠM VI BÁO CÁO',
    'Mục': scopeLabel,
    'Nội dung / Kiến thức': `Số HS: ${overall.distinctStudents} | Tổng lượt nộp: ${overall.totalAttempts} | Điểm TB: ${overall.avgScore !== null ? overall.avgScore : '—'}`,
    'Số lượt chấm': overall.totalAttempts,
    'Số sai / thiếu': 0,
    'Tỉ lệ sai (%)': '—',
    'Học sinh cần hỗ trợ': '',
    'Gợi ý ôn tập': report.overallSummary,
  });

  report.hardestQuestions.forEach((hq, i) => {
    const issueCount = hq.wrongCount + hq.partialCount + hq.unansweredCount;
    analyticsRows.push({
      'Nhóm thống kê': 'CÂU HAY SAI',
      'Mục': `#${i + 1} ${hq.label}`,
      'Nội dung / Kiến thức': hq.prompt,
      'Số lượt chấm': hq.totalSeen,
      'Số sai / thiếu': issueCount,
      'Tỉ lệ sai (%)': `${hq.errorRate}%`,
      'Học sinh cần hỗ trợ': hq.affectedStudents.map((s) => `${s.studentName} (${s.computerNumber})`).join(', '),
      'Gợi ý ôn tập': hq.reviewActivity,
    });
  });

  report.weakKnowledgeAreas.forEach((wk, i) => {
    analyticsRows.push({
      'Nhóm thống kê': 'KIẾN THỨC CẦN CỦNG CỐ',
      'Mục': `#${i + 1} ${wk.knowledgeLabel}`,
      'Nội dung / Kiến thức': `${wk.questionCount} câu liên quan`,
      'Số lượt chấm': wk.totalAttempts,
      'Số sai / thiếu': wk.issueCount,
      'Tỉ lệ sai (%)': `${wk.errorRate}%`,
      'Học sinh cần hỗ trợ': wk.affectedStudents.map((s) => `${s.studentName} (${s.computerNumber})`).join(', '),
      'Gợi ý ôn tập': wk.reviewActivity,
    });
  });

  const wsAnalytics = XLSX.utils.json_to_sheet(analyticsRows);
  wsAnalytics['!cols'] = [
    { wch: 24 }, { wch: 28 }, { wch: 40 }, { wch: 13 }, { wch: 14 }, { wch: 13 }, { wch: 36 }, { wch: 42 },
  ];
  XLSX.utils.book_append_sheet(wb, wsAnalytics, EXCEL_SHEET_NAMES.ANALYTICS);

  return wb;
}

/**
 * Export filtered worksheet submissions to a 3-sheet .xlsx workbook download.
 */
export function exportWorksheetToExcel(
  worksheet: WorksheetData,
  submissions: StudentWorksheetSubmission[],
  filterMeta?: ActiveFilterMeta,
  worksheetLookup?: Record<string, { title: string; shareCode?: string; exercises?: any[] }>
) {
  const wb = buildWorksheetExcelWorkbook(worksheet, submissions, filterMeta, worksheetLookup);
  const clsSeg =
    filterMeta?.className && filterMeta.className !== 'all'
      ? `Lop_${sanitizeFileSegment(filterMeta.className)}`
      : sanitizeFileSegment(filterMeta?.grade || worksheet.grade);
  const lessonSeg =
    filterMeta?.lessonTitle && filterMeta.lessonTitle !== 'all'
      ? sanitizeFileSegment(filterMeta.lessonTitle)
      : 'TatCaBaiHoc';
  XLSX.writeFile(wb, `BangDiem_Phieu_${clsSeg}_${lessonSeg}.xlsx`);
}

/**
 * Pure builder returning a 3-sheet XLSX.WorkBook for filtered game sessions.
 * Sheet 1: Tổng hợp kết quả HS
 * Sheet 2: Chi tiết từng câu
 * Sheet 3: Thống kê câu & KT sai
 */
export function buildGameExcelWorkbook(
  game: GameItem,
  sessions: StudentGameSession[],
  filterMeta?: ActiveFilterMeta,
  gameLookup?: Record<string, GameItem>
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const scopeLabel = filterMeta
    ? formatFilterScopeLabel(filterMeta)
    : `${game.grade} • ${game.lessonTitle}`;

  const analyzeSess = (s: StudentGameSession) => {
    const fallbackGame =
      s.questionSnapshots && Object.keys(s.questionSnapshots).length > 0
        ? undefined
        : gameLookup?.[s.gameId] || (s.gameId === game.id ? game : undefined);
    return analyzeGameSession(s, fallbackGame);
  };

  const attemptGroups = groupAttemptsByStudent(
    sessions,
    (s) => s.studentKey || normalizeStudentKey(s.studentName, s.className, s.grade),
    (s) => s.playedAt
  );
  const attemptOrderMap = new Map<string, string>();
  attemptGroups.forEach((arr) => {
    const oldestFirst = [...arr].reverse();
    oldestFirst.forEach((item, idx) => {
      attemptOrderMap.set(item.id, `${idx + 1}/${arr.length}`);
    });
  });

  // Sheet 1: Tổng hợp kết quả HS
  const summaryRows = sessions.map((s, index) => {
    const analyzed = analyzeSess(s);
    const total = Math.max(analyzed.length, s.totalQuestions || 0);
    const correct = analyzed.length > 0 ? analyzed.filter((q) => q.status === 'correct').length : s.correctCount || 0;
    const partial = analyzed.length > 0 ? analyzed.filter((q) => q.status === 'partial').length : s.partialCount || 0;
    const unanswered = analyzed.length > 0 ? analyzed.filter((q) => q.status === 'unanswered').length : s.unansweredCount || 0;
    const incorrect =
      analyzed.length > 0
        ? analyzed.filter((q) => q.status === 'incorrect').length
        : typeof s.incorrectCount === 'number'
          ? s.incorrectCount
          : Math.max(0, total - correct - partial - unanswered);
    const answered = Math.max(0, total - unanswered);
    const accuracy = total > 0 ? `${Math.round(((correct + partial * 0.5) / total) * 100)}%` : '—';
    const evalInfo = getGameTT27Evaluation(s);
    const meta = getGameTypeMeta(s.gameType);

    return {
      'STT': index + 1,
      'Mã lượt chơi': s.id,
      'Họ và tên': s.studentName || 'Học sinh',
      'Lớp': formatClassNameWithPrefix(s.className, s.grade || game.grade),
      'Số máy tính': s.computerNumber || '—',
      'Bài học': s.lessonTitle || game.lessonTitle || '—',
      'Tên trò chơi': s.gameTitle || game.title || meta.name,
      'Kiểu trò chơi': meta.shortName,
      'Lượt chơi': attemptOrderMap.get(s.id) || '1/1',
      'Tổng số câu': total,
      'Đã trả lời': answered,
      'Đúng': correct,
      'Sai': incorrect,
      'Đúng 1 phần': partial,
      'Bỏ trống': unanswered,
      'Tỉ lệ đúng (%)': accuracy,
      'Tổng điểm': s.score,
      'TG làm bài': formatDurationVi(s.timeSpentSeconds),
      'Thời điểm nộp': formatDateTimeVi(s.playedAt),
      'Mức độ hoàn thành (TT27)': evalInfo.label,
      'Đã hướng dẫn sửa bài': s.remediationCompleted ? 'Đã hướng dẫn' : 'Chưa',
      'Nhận xét GV': s.teacherComment || '',
    };
  });

  const wsSummary = XLSX.utils.json_to_sheet(
    summaryRows.length > 0
      ? summaryRows
      : [{ 'Thông báo': `Chưa có lượt chơi nào phù hợp bộ lọc: ${scopeLabel}` }]
  );
  wsSummary['!cols'] = [
    { wch: 6 }, { wch: 22 }, { wch: 24 }, { wch: 10 }, { wch: 12 }, { wch: 28 },
    { wch: 26 }, { wch: 16 }, { wch: 10 }, { wch: 11 }, { wch: 11 }, { wch: 8 },
    { wch: 8 }, { wch: 12 }, { wch: 10 }, { wch: 14 }, { wch: 11 }, { wch: 13 },
    { wch: 20 }, { wch: 22 }, { wch: 20 }, { wch: 36 },
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, EXCEL_SHEET_NAMES.SUMMARY);

  // Sheet 2: Chi tiết từng câu
  const detailRows: Record<string, any>[] = [];
  sessions.forEach((s) => {
    const analyzed = analyzeSess(s);
    const cls = formatClassNameWithPrefix(s.className, s.grade || game.grade);
    analyzed.forEach((q) => {
      detailRows.push({
        'Mã lượt chơi': s.id,
        'Họ và tên': s.studentName || 'Học sinh',
        'Lớp': cls,
        'Số máy': s.computerNumber || '—',
        'Bài học': s.lessonTitle || game.lessonTitle || '—',
        'Trò chơi': s.gameTitle || game.title || '—',
        'Câu số': q.index,
        'Mã câu hỏi': q.id,
        'Dạng câu hỏi': q.itemTypeLabel,
        'Nội dung câu hỏi': q.prompt,
        'Câu trả lời / Thao tác của HS': q.studentAnswer,
        'Đáp án đúng': q.correctAnswer,
        'Kết quả': STATUS_META_MAP[q.status].label,
        'Điểm đạt': q.scoreEarned !== null ? q.scoreEarned : '—',
        'Điểm tối đa': q.maxScore !== null ? q.maxScore : '—',
        'Vị trí / Phân tích lỗi': q.errorLocation,
        'Kiến thức': q.knowledgeLabel,
        'Ghi chú GV theo câu': q.teacherNote || '',
        'Nhận xét chung GV': s.teacherComment || '',
      });
    });
  });

  const wsDetails = XLSX.utils.json_to_sheet(
    detailRows.length > 0
      ? detailRows
      : [{ 'Thông báo': `Chưa có chi tiết câu trả lời phù hợp bộ lọc: ${scopeLabel}` }]
  );
  wsDetails['!cols'] = [
    { wch: 22 }, { wch: 22 }, { wch: 10 }, { wch: 10 }, { wch: 26 }, { wch: 24 },
    { wch: 8 }, { wch: 18 }, { wch: 18 }, { wch: 36 }, { wch: 34 }, { wch: 28 },
    { wch: 16 }, { wch: 10 }, { wch: 12 }, { wch: 36 }, { wch: 22 }, { wch: 28 }, { wch: 30 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDetails, EXCEL_SHEET_NAMES.DETAILS);

  // Sheet 3: Thống kê câu & KT sai
  const report = buildWeakKnowledgeReport(sessions, analyzeSess, getGameStudentMeta);
  const overall = computeGameStats(sessions);
  const analyticsRows: Record<string, any>[] = [];

  analyticsRows.push({
    'Nhóm thống kê': 'PHẠM VI BÁO CÁO',
    'Mục': scopeLabel,
    'Nội dung / Kiến thức': `Số HS: ${overall.distinctStudents} | Tổng lượt chơi: ${overall.totalAttempts} | Tỉ lệ đúng TB: ${overall.avgAccuracyPercent !== null ? `${overall.avgAccuracyPercent}%` : '—'}`,
    'Số lượt chấm': overall.totalAttempts,
    'Số sai / thiếu': 0,
    'Tỉ lệ sai (%)': '—',
    'Học sinh cần hỗ trợ': '',
    'Gợi ý ôn tập': report.overallSummary,
  });

  report.hardestQuestions.forEach((hq, i) => {
    const issueCount = hq.wrongCount + hq.partialCount + hq.unansweredCount;
    analyticsRows.push({
      'Nhóm thống kê': 'CÂU HAY SAI',
      'Mục': `#${i + 1} ${hq.label}`,
      'Nội dung / Kiến thức': hq.prompt,
      'Số lượt chấm': hq.totalSeen,
      'Số sai / thiếu': issueCount,
      'Tỉ lệ sai (%)': `${hq.errorRate}%`,
      'Học sinh cần hỗ trợ': hq.affectedStudents.map((s) => `${s.studentName} (${s.computerNumber})`).join(', '),
      'Gợi ý ôn tập': hq.reviewActivity,
    });
  });

  report.weakKnowledgeAreas.forEach((wk, i) => {
    analyticsRows.push({
      'Nhóm thống kê': 'KIẾN THỨC CẦN CỦNG CỐ',
      'Mục': `#${i + 1} ${wk.knowledgeLabel}`,
      'Nội dung / Kiến thức': `${wk.questionCount} câu liên quan`,
      'Số lượt chấm': wk.totalAttempts,
      'Số sai / thiếu': wk.issueCount,
      'Tỉ lệ sai (%)': `${wk.errorRate}%`,
      'Học sinh cần hỗ trợ': wk.affectedStudents.map((s) => `${s.studentName} (${s.computerNumber})`).join(', '),
      'Gợi ý ôn tập': wk.reviewActivity,
    });
  });

  const wsAnalytics = XLSX.utils.json_to_sheet(analyticsRows);
  wsAnalytics['!cols'] = [
    { wch: 24 }, { wch: 28 }, { wch: 40 }, { wch: 13 }, { wch: 14 }, { wch: 13 }, { wch: 36 }, { wch: 42 },
  ];
  XLSX.utils.book_append_sheet(wb, wsAnalytics, EXCEL_SHEET_NAMES.ANALYTICS);

  return wb;
}

/**
 * Export filtered game sessions to a 3-sheet .xlsx workbook download.
 */
export function exportGameSessionsToExcel(
  game: GameItem,
  sessions: StudentGameSession[],
  filterMeta?: ActiveFilterMeta,
  gameLookup?: Record<string, GameItem>
) {
  const wb = buildGameExcelWorkbook(game, sessions, filterMeta, gameLookup);
  const clsSeg =
    filterMeta?.className && filterMeta.className !== 'all'
      ? `Lop_${sanitizeFileSegment(filterMeta.className)}`
      : sanitizeFileSegment(filterMeta?.grade || game.grade);
  const lessonSeg =
    filterMeta?.lessonTitle && filterMeta.lessonTitle !== 'all'
      ? sanitizeFileSegment(filterMeta.lessonTitle)
      : 'TatCaBaiHoc';
  XLSX.writeFile(wb, `BangDiem_TroChoi_${clsSeg}_${lessonSeg}.xlsx`);
}
