// Google Sheets Synchronization Service for Vietnamese Primary Informatics Teachers
// School: Trường Tiểu học Lạc Long Quân
// Teacher: Thầy Nguyễn Ân Nhân

import { formatClassNameWithPrefix } from '../utils/classUtils';
import { fetchWithTeacherAuth } from '../utils/authToken';
import {
  ActiveFilterMeta,
  deriveGameQuestionCounts,
  deriveWorksheetQuestionCounts,
  formatDateTimeVi,
  formatDurationVi,
  formatFilterScopeLabel,
  getGameTT27Evaluation,
  getWorksheetEffectiveScore,
  getWorksheetTT27Evaluation,
} from '../utils/assessmentUtils';
import {
  analyzeGameSession,
  analyzeWorksheetSubmission,
  buildWeakKnowledgeReport,
  getGameStudentMeta,
  getWorksheetStudentMeta,
  STATUS_META_MAP,
} from '../utils/assessmentAnalytics';
import { getSheetsConfigFromCloud, saveSheetsConfigToCloud } from './firestoreSyncService';
import { GameItem, StudentGameSession, StudentWorksheetSubmission } from '../types';

export interface SyncResult {
  success: boolean;
  count: number;
  inserted?: number;
  updated?: number;
  syncedSubmissionIds?: string[];
  spreadsheetName?: string;
  spreadsheetUrl?: string;
  syncedAt?: string;
  error?: string;
  needSetup?: boolean;
}

// Evaluate TT27 grade level from score
export const getTT27Rating = (score: number | null) => {
  if (score === null || !Number.isFinite(score)) return 'Chờ đánh giá';
  if (score >= 8.5) return 'Hoàn thành tốt (T)';
  if (score >= 5.0) return 'Hoàn thành (H)';
  return 'Cần cố gắng (C)';
};

// Format student answers into readable summary
export const formatAnswersSummary = (sub: any): string => {
  if (!sub.answers) return sub.bonusAnswer || '';
  if (typeof sub.answers === 'string') return sub.answers;
  if (Array.isArray(sub.answers)) {
    return sub.answers
      .map((a: any, i: number) => `C${i + 1}: ${a?.selectedAnswer ?? ''} (${a?.isCorrect ? 'Đúng' : 'Sai'})`)
      .join(' | ');
  }
  return Object.entries(sub.answers)
    .map(([k, v]) => `[${k}]: ${v}`)
    .join(' | ');
};

// Compute count of correct / incorrect exercises (prefer server-verified counts!)
export const computeExerciseCounts = (sub: any, defaultTotal = 3) => {
  if (typeof sub?.correctCount === 'number' && typeof sub?.incorrectCount === 'number') {
    return {
      correctCount: sub.correctCount,
      wrongCount: sub.incorrectCount,
      unansweredCount: typeof sub?.unansweredCount === 'number' ? sub.unansweredCount : Math.max(0, defaultTotal - sub.correctCount - sub.incorrectCount),
    };
  }
  if (sub.exerciseScores && Object.keys(sub.exerciseScores).length > 0) {
    let correct = 0;
    let total = 0;
    Object.values(sub.exerciseScores).forEach((scItem: any) => {
      total++;
      if (scItem.isCorrect || (scItem.score !== undefined && scItem.maxScore && scItem.score >= scItem.maxScore * 0.7)) {
        correct++;
      }
    });
    return {
      correctCount: correct,
      wrongCount: Math.max(0, total - correct),
      unansweredCount: 0,
    };
  }

  return {
    correctCount: 0,
    wrongCount: 0,
    unansweredCount: 0,
  };
};

// Get stored config from backend, Cloud Firestore, or localStorage
export async function getSheetsConfig(worksheetId?: string) {
  try {
    const cloudCfg = await getSheetsConfigFromCloud(worksheetId);
    if (cloudCfg && cloudCfg.webAppUrl) {
      return cloudCfg;
    }
  } catch {
    // ignore
  }

  try {
    const url = worksheetId ? `/api/sheets-config?worksheetId=${encodeURIComponent(worksheetId)}` : '/api/sheets-config';
    const res = await fetchWithTeacherAuth(url);
    if (res.ok) {
      const data = await res.json();
      if (data?.config) return data.config;
    }
  } catch (e) {
    console.warn('Could not fetch config from server, checking local:', e);
  }

  const webAppUrl = localStorage.getItem('tin_hoc_sheets_webapp_url') || '';
  const spreadsheetUrl = localStorage.getItem('tin_hoc_sheets_url') || '';
  return { webAppUrl, spreadsheetUrl };
}

// Save stored config
export async function saveSheetsConfig(worksheetId: string | undefined, config: any) {
  try {
    await saveSheetsConfigToCloud(config, worksheetId);
  } catch (e) {
    console.warn('Could not save config to Cloud Firestore:', e);
  }

  try {
    const res = await fetchWithTeacherAuth('/api/sheets-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ worksheetId, ...config }),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      console.warn('Server rejected sheets-config save:', errData?.error || res.status);
    }
  } catch (e) {
    console.warn('Could not save config to server:', e);
  }

  if (config.webAppUrl) localStorage.setItem('tin_hoc_sheets_webapp_url', config.webAppUrl);
  if (config.spreadsheetUrl) localStorage.setItem('tin_hoc_sheets_url', config.spreadsheetUrl);
}

// Test connection to teacher's Google Apps Script Web App
export async function testGoogleSheetsConnection(webAppUrl: string): Promise<{
  success: boolean;
  message: string;
  spreadsheetName?: string;
  spreadsheetUrl?: string;
}> {
  const resp = await fetchWithTeacherAuth('/api/sheets/test-connection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ webAppUrl: webAppUrl.trim() }),
  });

  const data = await resp.json();
  if (resp.ok && data.success) {
    return {
      success: true,
      message: data.message || 'Kết nối thành công!',
      spreadsheetName: data.spreadsheetName,
      spreadsheetUrl: data.spreadsheetUrl,
    };
  }

  throw new Error(data.error || 'Kiểm tra kết nối không thành công');
}

// Main synchronization function for Worksheet submissions
export async function syncSubmissionsToGoogleSheets(
  worksheet: any,
  submissions: StudentWorksheetSubmission[],
  webAppUrlOverride?: string,
  filterMeta?: ActiveFilterMeta
): Promise<SyncResult> {
  if (!submissions || submissions.length === 0) {
    throw new Error('Chưa có kết quả học sinh để đồng bộ');
  }

  let targetWebAppUrl = webAppUrlOverride?.trim();
  if (!targetWebAppUrl) {
    const config = await getSheetsConfig(worksheet.id);
    targetWebAppUrl = config.webAppUrl;
  }

  if (!targetWebAppUrl) {
    const error: any = new Error('Chưa cấu hình Google Apps Script Web App');
    error.needSetup = true;
    throw error;
  }

  const filterScope = filterMeta ? formatFilterScopeLabel(filterMeta) : undefined;

  // Deduplicate by submission id before building rows
  const seenIds = new Set<string>();
  const uniqueSubs = submissions.filter((sub) => {
    const sid = String(sub?.id || '').trim();
    if (!sid || seenIds.has(sid)) return false;
    seenIds.add(sid);
    return true;
  });

  const normalizedSubmissions = uniqueSubs.map((sub, idx) => {
    const effectiveScore = getWorksheetEffectiveScore(sub);
    const tt27 = getWorksheetTT27Evaluation(sub);
    const counts = deriveWorksheetQuestionCounts(
      sub,
      sub.worksheetId === worksheet?.id ? worksheet?.exercises : undefined
    );
    const summary = formatAnswersSummary(sub);
    const worksheetLabel =
      sub.worksheetId === worksheet?.id
        ? worksheet.studentType || worksheet.lessonTitle || 'Phiếu học tập'
        : sub.worksheetShareCode
          ? `Phiếu mã ${sub.worksheetShareCode}`
          : sub.worksheetId || 'Phiếu học tập';

    return {
      submissionId: sub.id || `sub-${Date.now()}-${idx}`,
      grade: sub.grade || worksheet.grade || 'Lớp 3',
      className: formatClassNameWithPrefix(sub.className, sub.grade || worksheet.grade),
      lessonTitle: sub.lessonTitle || worksheet.lessonTitle || 'Tin học Tiểu học',
      worksheetTitle: worksheetLabel,
      studentName: sub.studentName || `Học sinh ${idx + 1}`,
      computerNumber: sub.computerNumber || '—',
      submittedAt: sub.submittedAt || new Date().toISOString(),
      submittedAtFormatted: formatDateTimeVi(sub.submittedAt),
      completedCount: counts.completed,
      correctCount: counts.correct,
      wrongCount: counts.incorrect,
      unansweredCount: counts.unanswered,
      timeSpentSeconds: typeof sub.timeSpentSeconds === 'number' ? sub.timeSpentSeconds : '',
      timeSpentFormatted: formatDurationVi(sub.timeSpentSeconds),
      // Keep empty string when ungraded — never coerce missing score to 0
      score: effectiveScore !== null ? effectiveScore : '',
      tt27Rating: tt27.shortCode !== '—' ? `${tt27.label} (${tt27.shortCode})` : tt27.label,
      stars: sub.stars || tt27.stars || '',
      status: sub.status || 'Đã nộp',
      teacherComment: sub.teacherComment || '',
      answersSummary: summary,
      filterScope,
    };
  });

  const detailRows: Record<string, any>[] = [];
  uniqueSubs.forEach((sub) => {
    const analyzed = analyzeWorksheetSubmission(
      sub,
      sub.questionSnapshots && Object.keys(sub.questionSnapshots).length > 0
        ? undefined
        : sub.worksheetId === worksheet?.id
          ? worksheet?.exercises
          : undefined
    );
    const cls = formatClassNameWithPrefix(sub.className, sub.grade || worksheet.grade);
    analyzed.forEach((q) => {
      detailRows.push({
        detailId: `${sub.id}::${q.id}`,
        submissionId: sub.id,
        studentName: sub.studentName || 'Học sinh',
        className: cls,
        computerNumber: sub.computerNumber || '—',
        lessonTitle: sub.lessonTitle || worksheet.lessonTitle || '',
        questionIndex: q.index,
        questionId: q.id,
        questionType: q.itemTypeLabel,
        prompt: q.prompt,
        studentAnswer: q.studentAnswer,
        correctAnswer: q.correctAnswer,
        resultLabel: STATUS_META_MAP[q.status].label,
        scoreEarned: q.scoreEarned !== null ? q.scoreEarned : '',
        maxScore: q.maxScore !== null ? q.maxScore : '',
        errorLocation: q.errorLocation,
        knowledgeLabel: q.knowledgeLabel,
        teacherNote: q.teacherNote || '',
        teacherComment: sub.teacherComment || '',
      });
    });
  });

  const wsReport = buildWeakKnowledgeReport(
    uniqueSubs,
    (sub) =>
      analyzeWorksheetSubmission(
        sub,
        sub.questionSnapshots && Object.keys(sub.questionSnapshots).length > 0
          ? undefined
          : sub.worksheetId === worksheet?.id
            ? worksheet?.exercises
            : undefined
      ),
    getWorksheetStudentMeta
  );
  const analyticsRows = [
    ...wsReport.hardestQuestions.map((hq, i) => ({
      group: 'CÂU HAY SAI',
      label: `#${i + 1} ${hq.label}`,
      content: hq.prompt,
      totalSeen: hq.totalSeen,
      issueCount: hq.wrongCount + hq.partialCount + hq.unansweredCount,
      errorRate: `${hq.errorRate}%`,
      affectedStudents: hq.affectedStudents.map((s) => `${s.studentName} (${s.computerNumber})`).join(', '),
      reviewActivity: hq.reviewActivity,
    })),
    ...wsReport.weakKnowledgeAreas.map((wk, i) => ({
      group: 'KIẾN THỨC CẦN CỦNG CỐ',
      label: `#${i + 1} ${wk.knowledgeLabel}`,
      content: `${wk.questionCount} câu liên quan`,
      totalSeen: wk.totalAttempts,
      issueCount: wk.issueCount,
      errorRate: `${wk.errorRate}%`,
      affectedStudents: wk.affectedStudents.map((s) => `${s.studentName} (${s.computerNumber})`).join(', '),
      reviewActivity: wk.reviewActivity,
    })),
  ];

  const resp = await fetchWithTeacherAuth('/api/sheets/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      worksheetId: worksheet.id,
      webAppUrl: targetWebAppUrl,
      grade: filterMeta?.grade || worksheet.grade,
      lessonTitle: filterMeta?.lessonTitle === 'all' ? 'Tất cả bài học' : filterMeta?.lessonTitle || worksheet.lessonTitle,
      worksheetTitle: worksheet.studentType || worksheet.lessonTitle,
      filterScope,
      submissions: normalizedSubmissions,
      detailRows,
      analyticsRows,
    }),
  });

  const data = await resp.json();

  if (!resp.ok || !data.success) {
    const err: any = new Error(data.error || 'Lỗi đồng bộ dữ liệu sang Google Sheets');
    if (data.needSetup) err.needSetup = true;
    throw err;
  }

  return {
    success: true,
    count: data.count || normalizedSubmissions.length,
    inserted: data.inserted,
    updated: data.updated,
    syncedSubmissionIds: data.syncedSubmissionIds || normalizedSubmissions.map((s) => s.submissionId),
    spreadsheetName: data.spreadsheetName,
    spreadsheetUrl: data.spreadsheetUrl,
    syncedAt: data.syncedAt,
  };
}

// Synchronization function for Game Workshop sessions (shares teacher's existing Apps Script Web App)
export async function syncGameSessionsToGoogleSheets(
  game: GameItem,
  sessions: StudentGameSession[],
  webAppUrlOverride?: string,
  filterMeta?: ActiveFilterMeta
): Promise<SyncResult> {
  if (!sessions || sessions.length === 0) {
    throw new Error('Chưa có lượt chơi học sinh để đồng bộ');
  }

  let targetWebAppUrl = webAppUrlOverride?.trim();
  if (!targetWebAppUrl) {
    const config = await getSheetsConfig(game.id);
    targetWebAppUrl = config.webAppUrl;
  }
  if (!targetWebAppUrl) {
    const globalCfg = await getSheetsConfig();
    targetWebAppUrl = globalCfg.webAppUrl;
  }

  if (!targetWebAppUrl) {
    const error: any = new Error('Chưa cấu hình Google Apps Script Web App');
    error.needSetup = true;
    throw error;
  }

  const filterScope = filterMeta ? formatFilterScopeLabel(filterMeta) : undefined;
  const seenIds = new Set<string>();
  const uniqueSessions = sessions.filter((s) => {
    const sid = String(s?.id || '').trim();
    if (!sid || seenIds.has(sid)) return false;
    seenIds.add(sid);
    return true;
  });

  const normalizedRows = uniqueSessions.map((session, idx) => {
    const counts = deriveGameQuestionCounts(session);
    const tt27 = getGameTT27Evaluation(session);
    const accuracyPct = session.totalQuestions > 0
      ? Math.round((session.correctCount / session.totalQuestions) * 100)
      : null;

    return {
      submissionId: session.id || `sess-${Date.now()}-${idx}`,
      grade: session.grade || game.grade || 'Lớp 3',
      className: formatClassNameWithPrefix(session.className, session.grade || game.grade),
      lessonTitle: session.lessonTitle || game.lessonTitle || 'Tin học Tiểu học',
      worksheetTitle: session.gameTitle || game.title || 'Trò chơi học tập',
      studentName: session.studentName || `Học sinh ${idx + 1}`,
      computerNumber: session.computerNumber || '—',
      submittedAt: session.playedAt || new Date().toISOString(),
      submittedAtFormatted: formatDateTimeVi(session.playedAt),
      completedCount: counts.completed,
      correctCount: counts.correct,
      wrongCount: counts.incorrect,
      unansweredCount: counts.unanswered,
      timeSpentSeconds: typeof session.timeSpentSeconds === 'number' ? session.timeSpentSeconds : '',
      timeSpentFormatted: formatDurationVi(session.timeSpentSeconds),
      score: typeof session.score === 'number' ? session.score : '',
      tt27Rating: tt27.shortCode !== '—' ? `${tt27.label} (${tt27.shortCode})` : tt27.label,
      stars: tt27.stars || '',
      status: 'Đã nộp',
      teacherComment: accuracyPct !== null
        ? `Tỉ lệ đúng: ${accuracyPct}% (${counts.correct}/${counts.total} câu) • Thời gian: ${formatDurationVi(session.timeSpentSeconds)}`
        : '',
      answersSummary: formatAnswersSummary(session),
      filterScope,
    };
  });

  const detailRows: Record<string, any>[] = [];
  uniqueSessions.forEach((s) => {
    const analyzed = analyzeGameSession(
      s,
      s.questionSnapshots && Object.keys(s.questionSnapshots).length > 0
        ? undefined
        : s.gameId === game.id
          ? game
          : undefined
    );
    const cls = formatClassNameWithPrefix(s.className, s.grade || game.grade);
    analyzed.forEach((q) => {
      detailRows.push({
        detailId: `${s.id}::${q.id}`,
        submissionId: s.id,
        studentName: s.studentName || 'Học sinh',
        className: cls,
        computerNumber: s.computerNumber || '—',
        lessonTitle: s.lessonTitle || game.lessonTitle || '',
        questionIndex: q.index,
        questionId: q.id,
        questionType: q.itemTypeLabel,
        prompt: q.prompt,
        studentAnswer: q.studentAnswer,
        correctAnswer: q.correctAnswer,
        resultLabel: STATUS_META_MAP[q.status].label,
        scoreEarned: q.scoreEarned !== null ? q.scoreEarned : '',
        maxScore: q.maxScore !== null ? q.maxScore : '',
        errorLocation: q.errorLocation,
        knowledgeLabel: q.knowledgeLabel,
        teacherNote: q.teacherNote || '',
        teacherComment: s.teacherComment || '',
      });
    });
  });

  const gameReport = buildWeakKnowledgeReport(
    uniqueSessions,
    (s) =>
      analyzeGameSession(
        s,
        s.questionSnapshots && Object.keys(s.questionSnapshots).length > 0
          ? undefined
          : s.gameId === game.id
            ? game
            : undefined
      ),
    getGameStudentMeta
  );
  const analyticsRows = [
    ...gameReport.hardestQuestions.map((hq, i) => ({
      group: 'CÂU HAY SAI',
      label: `#${i + 1} ${hq.label}`,
      content: hq.prompt,
      totalSeen: hq.totalSeen,
      issueCount: hq.wrongCount + hq.partialCount + hq.unansweredCount,
      errorRate: `${hq.errorRate}%`,
      affectedStudents: hq.affectedStudents.map((st) => `${st.studentName} (${st.computerNumber})`).join(', '),
      reviewActivity: hq.reviewActivity,
    })),
    ...gameReport.weakKnowledgeAreas.map((wk, i) => ({
      group: 'KIẾN THỨC CẦN CỦNG CỐ',
      label: `#${i + 1} ${wk.knowledgeLabel}`,
      content: `${wk.questionCount} câu liên quan`,
      totalSeen: wk.totalAttempts,
      issueCount: wk.issueCount,
      errorRate: `${wk.errorRate}%`,
      affectedStudents: wk.affectedStudents.map((st) => `${st.studentName} (${st.computerNumber})`).join(', '),
      reviewActivity: wk.reviewActivity,
    })),
  ];

  const resp = await fetchWithTeacherAuth('/api/sheets/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      worksheetId: game.id,
      webAppUrl: targetWebAppUrl,
      grade: filterMeta?.grade || game.grade,
      lessonTitle: filterMeta?.lessonTitle === 'all' ? 'Tất cả bài học' : filterMeta?.lessonTitle || game.lessonTitle,
      worksheetTitle: game.title || 'Trò chơi học tập',
      filterScope,
      submissions: normalizedRows,
      detailRows,
      analyticsRows,
    }),
  });

  const data = await resp.json();
  if (!resp.ok || !data.success) {
    const err: any = new Error(data.error || 'Lỗi đồng bộ kết quả trò chơi sang Google Sheets');
    if (data.needSetup) err.needSetup = true;
    throw err;
  }

  return {
    success: true,
    count: data.count || normalizedRows.length,
    inserted: data.inserted,
    updated: data.updated,
    syncedSubmissionIds: data.syncedSubmissionIds || normalizedRows.map((s) => s.submissionId),
    spreadsheetName: data.spreadsheetName,
    spreadsheetUrl: data.spreadsheetUrl,
    syncedAt: data.syncedAt,
  };
}
