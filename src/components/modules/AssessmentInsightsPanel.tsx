import React, { useMemo, useState, useEffect } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Eye,
  GitCompare,
  HelpCircle,
  Lightbulb,
  MessageSquare,
  Save,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  AttemptComparisonResult,
  NormalizedAssessmentQuestion,
  QuestionOutcomeStatus,
  ResultMatrixData,
  STATUS_META_MAP,
  WeakKnowledgeReport,
} from '../../utils/assessmentAnalytics';
import { formatDateTimeVi, formatDurationVi } from '../../utils/assessmentUtils';

// ======================================================
// 1. MATRIX LEGEND & DYNAMIC PER-QUESTION RESULT MATRIX
// ======================================================

export const MatrixLegend: React.FC = () => {
  const items: QuestionOutcomeStatus[] = [
    'correct',
    'incorrect',
    'partial',
    'unanswered',
    'pending_manual',
    'insufficient_data',
  ];
  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-600">
      {items.map((status) => {
        const meta = STATUS_META_MAP[status];
        return (
          <span key={status} className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white border border-slate-200">
            <span className={`inline-flex items-center justify-center w-4 h-4 rounded text-[10px] font-black border ${meta.cellClass}`}>
              {meta.symbol}
            </span>
            <span>{meta.label}</span>
          </span>
        );
      })}
    </div>
  );
};

interface ResultMatrixViewProps {
  matrix: ResultMatrixData;
  onSelectCell: (recordId: string, questionId: string) => void;
  onSelectRecord: (recordId: string) => void;
  emptyText?: string;
}

export const ResultMatrixView: React.FC<ResultMatrixViewProps> = ({
  matrix,
  onSelectCell,
  onSelectRecord,
  emptyText = 'Chưa có dữ liệu câu trả lời trong phạm vi lọc hiện tại.',
}) => {
  if (matrix.rows.length === 0 || matrix.columns.length === 0) {
    return (
      <div className="p-8 text-center rounded-xl border border-dashed border-slate-300 bg-slate-50 text-slate-500 text-sm font-medium">
        {emptyText}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-bold text-slate-700">
          Ma trận kết quả động: <span className="text-teal-700">{matrix.rows.length} lượt</span> ×{' '}
          <span className="text-teal-700">{matrix.columns.length} câu hỏi</span> (bấm vào từng ô để xem câu hỏi &amp; bài làm)
        </div>
        <MatrixLegend />
      </div>

      <div className="relative overflow-x-auto border border-slate-200 rounded-xl bg-white shadow-xs max-h-[60vh]">
        <table className="min-w-full border-collapse text-xs">
          <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700">
            <tr>
              <th className="sticky left-0 z-30 bg-slate-100 border-b border-r border-slate-200 px-3 py-2.5 text-left font-black min-w-[210px]">
                Học sinh / Lớp / Máy
              </th>
              <th className="border-b border-r border-slate-200 px-2 py-2.5 text-center font-black whitespace-nowrap">
                Đúng / Tổng
              </th>
              {matrix.columns.map((col) => {
                const issues = col.incorrectCount + col.partialCount + col.unansweredCount;
                return (
                  <th
                    key={col.colIndex}
                    title={col.samplePrompt || col.label}
                    className={`border-b border-r border-slate-200 px-1.5 py-2 text-center font-black min-w-[44px] ${
                      issues > 0 ? 'bg-rose-50/70 text-rose-900' : ''
                    }`}
                  >
                    <div>C{col.colIndex + 1}</div>
                    {issues > 0 && (
                      <div className="text-[9px] font-bold text-rose-600">{issues} lỗi</div>
                    )}
                  </th>
                );
              })}
              <th className="border-b border-slate-200 px-2.5 py-2.5 text-center font-black whitespace-nowrap">
                Chi tiết
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {matrix.rows.map((row, rIdx) => (
              <tr key={row.meta.recordId} className="hover:bg-teal-50/30 transition-colors">
                <td className="sticky left-0 z-10 bg-white border-r border-slate-200 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => onSelectRecord(row.meta.recordId)}
                    className="text-left w-full group cursor-pointer"
                  >
                    <div className="font-bold text-slate-900 group-hover:text-teal-700 truncate max-w-[190px]">
                      {rIdx + 1}. {row.meta.studentName}
                    </div>
                    <div className="text-[10px] font-medium text-slate-500 truncate max-w-[190px]">
                      Lớp {row.meta.className} • {row.meta.computerNumber}
                    </div>
                  </button>
                </td>
                <td className="border-r border-slate-100 px-2 py-2 text-center whitespace-nowrap">
                  <span className="font-black text-emerald-700">{row.correctCount}</span>
                  <span className="text-slate-400">/{row.questions.length}</span>
                  {row.accuracyPercent !== null && (
                    <div className="text-[10px] font-bold text-slate-500">{row.accuracyPercent}%</div>
                  )}
                </td>
                {row.cells.map((cell) => {
                  if (!cell.question || !cell.status) {
                    return (
                      <td key={cell.colIndex} className="border-r border-slate-100 px-1 py-1.5 text-center text-slate-300">
                        —
                      </td>
                    );
                  }
                  const meta = STATUS_META_MAP[cell.status];
                  return (
                    <td key={cell.colIndex} className="border-r border-slate-100 px-1 py-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => onSelectCell(row.meta.recordId, cell.question!.id)}
                        title={`Câu ${cell.colIndex + 1}: ${meta.label} — Bấm để xem chi tiết`}
                        className={`inline-flex items-center justify-center w-7 h-7 rounded-md border text-xs font-black transition-transform hover:scale-110 cursor-pointer ${meta.cellClass}`}
                      >
                        {meta.symbol}
                      </button>
                    </td>
                  );
                })}
                <td className="px-2 py-1.5 text-center">
                  <button
                    type="button"
                    onClick={() => onSelectRecord(row.meta.recordId)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 text-[10px] font-bold cursor-pointer whitespace-nowrap"
                  >
                    <Eye className="w-3 h-3" />
                    Xem
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-slate-50 font-bold text-[10px] text-slate-700 border-t-2 border-slate-200">
            <tr>
              <td className="sticky left-0 z-10 bg-slate-50 border-r border-slate-200 px-3 py-2 font-black text-slate-800">
                Tổng câu sai / bỏ trống / 1 phần
              </td>
              <td className="border-r border-slate-200 px-2 py-2 text-center">—</td>
              {matrix.columns.map((col) => {
                const issues = col.incorrectCount + col.partialCount + col.unansweredCount;
                const evaluated = col.correctCount + issues;
                const pct = evaluated > 0 ? Math.round((issues / evaluated) * 100) : 0;
                return (
                  <td
                    key={col.colIndex}
                    className={`border-r border-slate-200 px-1 py-2 text-center ${
                      pct >= 50 ? 'text-rose-700 bg-rose-50 font-black' : issues > 0 ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    <div>{issues}</div>
                    {evaluated > 0 && <div className="text-[9px]">{pct}%</div>}
                  </td>
                );
              })}
              <td className="px-2 py-2 text-center">—</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
};

// ======================================================
// 2. WEAK KNOWLEDGE ANALYSIS PANEL
// ======================================================

interface WeakKnowledgeSectionProps {
  report: WeakKnowledgeReport;
  onSelectStudentKey: (studentKey: string) => void;
}

export const WeakKnowledgeSection: React.FC<WeakKnowledgeSectionProps> = ({
  report,
  onSelectStudentKey,
}) => {
  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-black text-amber-950 uppercase tracking-wide">
              PHÂN TÍCH KIẾN THỨC CẦN CỦNG CỐ
            </h3>
            <p className="text-xs text-amber-900 mt-0.5 font-medium">{report.overallSummary}</p>
          </div>
        </div>
        <div className="text-[11px] font-bold text-amber-900 bg-white px-2.5 py-1 rounded-md border border-amber-200">
          Dữ liệu thật: {report.distinctStudentsAnalyzed} HS • {report.totalRecordsAnalyzed} lượt nộp (0 lượt gọi AI)
        </div>
      </div>

      {!report.hasSufficientData ? (
        <div className="p-6 text-center rounded-xl border border-dashed border-slate-300 bg-slate-50 text-slate-600 text-sm">
          Chưa đủ dữ liệu câu trả lời đã chấm tự động trong phạm vi lọc hiện tại để xếp hạng câu sai hoặc nhóm kiến thức yếu.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Hardest questions */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-rose-50 border-b border-rose-100 flex items-center justify-between">
              <span className="text-xs font-black text-rose-900 uppercase tracking-wide">
                Câu hỏi nhiều học sinh làm sai nhất ({report.hardestQuestions.length})
              </span>
            </div>
            {report.hardestQuestions.length === 0 ? (
              <div className="p-6 text-center text-xs text-emerald-700 font-bold">
                Không có câu hỏi nào bị sai trong phạm vi lọc này.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[55vh] overflow-y-auto">
                {report.hardestQuestions.map((hq, idx) => (
                  <div key={hq.questionKey} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-black text-slate-900">
                          #{idx + 1}. {hq.label}
                          <span className="ml-1.5 text-[10px] font-bold text-slate-500">[{hq.itemTypeLabel}]</span>
                        </div>
                        <p className="text-xs text-slate-700 mt-0.5 line-clamp-2">{hq.prompt}</p>
                      </div>
                      <span className="shrink-0 px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 border border-rose-200 text-xs font-black">
                        {hq.errorRate}%
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div className="h-full bg-rose-500 rounded-full" style={{ width: `${Math.min(100, hq.errorRate)}%` }} />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-600">
                      <span className="text-rose-700">Sai: {hq.wrongCount}</span>
                      {hq.partialCount > 0 && <span className="text-orange-700">1 phần: {hq.partialCount}</span>}
                      {hq.unansweredCount > 0 && <span className="text-slate-600">Trống: {hq.unansweredCount}</span>}
                      <span className="text-emerald-700">Đúng: {hq.correctCount}/{hq.totalSeen}</span>
                    </div>
                    {hq.sampleWrongDetail && (
                      <div className="text-[11px] text-rose-800 bg-rose-50/60 border border-rose-100 rounded-md px-2.5 py-1.5">
                        <strong>Lỗi phổ biến ghi nhận:</strong> {hq.sampleWrongDetail}
                      </div>
                    )}
                    <div className="text-[11px] text-teal-900 bg-teal-50/60 border border-teal-100 rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
                      <Lightbulb className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                      <span><strong>Gợi ý ôn tập:</strong> {hq.reviewActivity}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <span className="text-[10px] font-bold text-slate-500 mr-1">HS cần hỗ trợ:</span>
                      {hq.affectedStudents.slice(0, 8).map((st) => (
                        <button
                          key={st.studentKey}
                          type="button"
                          onClick={() => onSelectStudentKey(st.studentKey)}
                          className="px-2 py-0.5 rounded bg-slate-100 hover:bg-teal-100 text-slate-700 hover:text-teal-900 border border-slate-200 text-[10px] font-bold cursor-pointer"
                        >
                          {st.studentName} ({st.computerNumber})
                        </button>
                      ))}
                      {hq.affectedStudents.length > 8 && (
                        <span className="text-[10px] font-bold text-slate-500">+{hq.affectedStudents.length - 8} HS khác</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Weak knowledge groups */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 bg-indigo-50 border-b border-indigo-100 flex items-center justify-between">
              <span className="text-xs font-black text-indigo-900 uppercase tracking-wide">
                Nhóm kiến thức cần củng cố ({report.weakKnowledgeAreas.length})
              </span>
            </div>
            {report.weakKnowledgeAreas.length === 0 ? (
              <div className="p-6 text-center text-xs text-emerald-700 font-bold">
                Chưa phát hiện nhóm kiến thức nào có tỉ lệ sai đáng chú ý.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-[55vh] overflow-y-auto">
                {report.weakKnowledgeAreas.map((wk, idx) => (
                  <div key={wk.knowledgeKey} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-black text-slate-900">
                          #{idx + 1}. {wk.knowledgeLabel}
                        </div>
                        <div className="text-[11px] text-slate-500 font-medium">
                          {wk.questionCount} câu hỏi • {wk.issueCount}/{wk.totalAttempts} lượt sai/thiếu/1 phần
                        </div>
                      </div>
                      <span className="shrink-0 px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-black">
                        {wk.errorRate}%
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${Math.min(100, wk.errorRate)}%` }} />
                    </div>
                    <div className="text-[11px] text-teal-900 bg-teal-50/60 border border-teal-100 rounded-md px-2.5 py-1.5 flex items-start gap-1.5">
                      <BookOpen className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                      <span><strong>Hoạt động củng cố gợi ý:</strong> {wk.reviewActivity}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <Users className="w-3 h-3 text-slate-400 mr-0.5" />
                      {wk.affectedStudents.slice(0, 10).map((st) => (
                        <button
                          key={st.studentKey}
                          type="button"
                          onClick={() => onSelectStudentKey(st.studentKey)}
                          className="px-2 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 text-[10px] font-bold cursor-pointer"
                        >
                          {st.studentName}
                        </button>
                      ))}
                      {wk.affectedStudents.length > 10 && (
                        <span className="text-[10px] font-bold text-slate-500">+{wk.affectedStudents.length - 10} HS khác</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// ======================================================
// 3. DETAILED ATTEMPT INSPECTOR (ALL 11 ITEMS + NOTES + REMEDIATION + RETRY COMPARISON)
// ======================================================

type QuestionFilterTab = 'all' | 'correct' | 'incorrect' | 'unanswered' | 'pending_manual';

export interface AttemptHistoryOption {
  id: string;
  label: string;
  timestamp: string;
  scoreLabel: string;
}

interface DetailedAttemptInspectorProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle: string;
  studentName: string;
  className: string;
  computerNumber: string;
  submittedAt?: string;
  timeSpentSeconds?: number;
  scoreLabel: string;
  questions: NormalizedAssessmentQuestion[];
  initialQuestionId?: string | null;
  teacherComment: string;
  questionNotes: Record<string, string>;
  remediationCompleted: boolean;
  remediationAt?: string;
  onSaveFeedback?: (payload: {
    teacherComment: string;
    questionNotes: Record<string, string>;
    remediationCompleted: boolean;
  }) => Promise<void> | void;
  attemptOptions?: AttemptHistoryOption[];
  activeAttemptId?: string;
  onSelectAttempt?: (attemptId: string) => void;
  comparison?: AttemptComparisonResult | null;
}

export const DetailedAttemptInspector: React.FC<DetailedAttemptInspectorProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  studentName,
  className,
  computerNumber,
  submittedAt,
  timeSpentSeconds,
  scoreLabel,
  questions,
  initialQuestionId,
  teacherComment: initialComment,
  questionNotes: initialNotes,
  remediationCompleted: initialRemediation,
  remediationAt,
  onSaveFeedback,
  attemptOptions = [],
  activeAttemptId,
  onSelectAttempt,
  comparison,
}) => {
  const [filterTab, setFilterTab] = useState<QuestionFilterTab>('all');
  const [commentDraft, setCommentDraft] = useState(initialComment);
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>(initialNotes || {});
  const [remediationDraft, setRemediationDraft] = useState(initialRemediation);
  const [isSaving, setIsSaving] = useState(false);
  const [saveToast, setSaveToast] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setCommentDraft(initialComment || '');
    setNotesDraft(initialNotes || {});
    setRemediationDraft(Boolean(initialRemediation));
    setSaveToast(null);
    setFilterTab('all');
  }, [isOpen, activeAttemptId, initialComment, initialNotes, initialRemediation]);

  useEffect(() => {
    if (!isOpen || !initialQuestionId) return;
    const t = window.setTimeout(() => {
      const el = document.getElementById(`inspect-q-${initialQuestionId}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
    return () => window.clearTimeout(t);
  }, [isOpen, initialQuestionId]);

  const counts = useMemo(() => {
    return {
      all: questions.length,
      correct: questions.filter((q) => q.status === 'correct').length,
      incorrect: questions.filter((q) => q.status === 'incorrect' || q.status === 'partial').length,
      unanswered: questions.filter((q) => q.status === 'unanswered').length,
      pending_manual: questions.filter((q) => q.status === 'pending_manual' || q.status === 'insufficient_data').length,
    };
  }, [questions]);

  const filteredQuestions = useMemo(() => {
    return questions.filter((q) => {
      if (filterTab === 'all') return true;
      if (filterTab === 'correct') return q.status === 'correct';
      if (filterTab === 'incorrect') return q.status === 'incorrect' || q.status === 'partial';
      if (filterTab === 'unanswered') return q.status === 'unanswered';
      if (filterTab === 'pending_manual') return q.status === 'pending_manual' || q.status === 'insufficient_data';
      return true;
    });
  }, [questions, filterTab]);

  if (!isOpen) return null;

  const handleSave = async () => {
    if (!onSaveFeedback || isSaving) return;
    setIsSaving(true);
    setSaveToast(null);
    try {
      await onSaveFeedback({
        teacherComment: commentDraft.trim(),
        questionNotes: notesDraft,
        remediationCompleted: remediationDraft,
      });
      setSaveToast('Đã lưu nhận xét, ghi chú từng câu và trạng thái sửa bài!');
    } catch (err: any) {
      setSaveToast(`Lỗi khi lưu: ${err?.message || 'Vui lòng thử lại.'}`);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white w-full max-w-5xl max-h-[94vh] rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 bg-teal-700 text-white flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-black truncate">{title}: {studentName}</h3>
            <p className="text-xs text-teal-100 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <span>Lớp {className} • {computerNumber}</span>
              <span>Điểm: <strong className="text-white">{scoreLabel}</strong></span>
              {typeof timeSpentSeconds === 'number' && (
                <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" /> {formatDurationVi(timeSpentSeconds)}</span>
              )}
              {submittedAt && <span>Nộp lúc: {formatDateTimeVi(submittedAt)}</span>}
              {subtitle && <span className="truncate max-w-[260px]">• {subtitle}</span>}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white cursor-pointer shrink-0"
            aria-label="Đóng chi tiết bài làm"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-slate-50">
          {/* Attempt History Switcher & Comparison */}
          {attemptOptions.length > 1 && onSelectAttempt && (
            <div className="rounded-xl bg-white border border-slate-200 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                  <GitCompare className="w-4 h-4 text-indigo-600" />
                  Lịch sử làm bài ({attemptOptions.length} lượt — dữ liệu gốc luôn được giữ nguyên)
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {attemptOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onSelectAttempt(opt.id)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                      opt.id === activeAttemptId
                        ? 'bg-indigo-600 text-white border-indigo-700'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-indigo-50'
                    }`}
                  >
                    {opt.label} • {opt.scoreLabel} ({formatDateTimeVi(opt.timestamp)})
                  </button>
                ))}
              </div>
              {comparison && (
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100 text-xs">
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold text-slate-500">Thay đổi điểm</div>
                    <div className="font-black text-slate-900 flex items-center gap-1 mt-0.5">
                      <span>{comparison.olderScore ?? '—'}</span>
                      <ArrowRight className="w-3 h-3 text-slate-400" />
                      <span>{comparison.newerScore ?? '—'}</span>
                      {comparison.scoreDelta !== null && (
                        <span className={comparison.scoreDelta >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                          ({comparison.scoreDelta >= 0 ? '+' : ''}{comparison.scoreDelta})
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200">
                    <div className="text-[10px] font-bold text-emerald-700">Câu đã sửa đúng</div>
                    <div className="font-black text-emerald-900 mt-0.5">
                      {comparison.fixedQuestions.length} câu
                      {comparison.fixedQuestions.length > 0 && (
                        <span className="font-semibold text-[10px] ml-1">
                          ({comparison.fixedQuestions.map((q) => `C${q.index}`).join(', ')})
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-rose-50 border border-rose-200">
                    <div className="text-[10px] font-bold text-rose-700">Vẫn còn sai/thiếu</div>
                    <div className="font-black text-rose-900 mt-0.5">
                      {comparison.stillWrongQuestions.length} câu
                      {comparison.stillWrongQuestions.length > 0 && (
                        <span className="font-semibold text-[10px] ml-1">
                          ({comparison.stillWrongQuestions.map((q) => `C${q.index}`).join(', ')})
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-amber-50 border border-amber-200">
                    <div className="text-[10px] font-bold text-amber-700">Thay đổi tỉ lệ đúng</div>
                    <div className="font-black text-amber-900 mt-0.5">
                      {comparison.olderAccuracy !== null ? `${comparison.olderAccuracy}%` : '—'} →{' '}
                      {comparison.newerAccuracy !== null ? `${comparison.newerAccuracy}%` : '—'}
                      {comparison.accuracyDelta !== null && (
                        <span className="ml-1">({comparison.accuracyDelta >= 0 ? '+' : ''}{comparison.accuracyDelta}%)</span>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Filter Tabs */}
          <div className="flex flex-wrap items-center gap-2">
            {([
              { id: 'all', label: 'Tất cả', count: counts.all },
              { id: 'correct', label: 'Chỉ đúng', count: counts.correct },
              { id: 'incorrect', label: 'Chỉ sai / 1 phần', count: counts.incorrect },
              { id: 'unanswered', label: 'Bỏ trống', count: counts.unanswered },
              { id: 'pending_manual', label: 'Chờ chấm / Thiếu DL', count: counts.pending_manual },
            ] as Array<{ id: QuestionFilterTab; label: string; count: number }>).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-colors ${
                  filterTab === tab.id
                    ? 'bg-teal-700 text-white border-teal-800'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-teal-50'
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            ))}
          </div>

          {/* Question Cards */}
          {filteredQuestions.length === 0 ? (
            <div className="p-8 text-center rounded-xl border border-dashed border-slate-300 bg-white text-slate-500 text-sm">
              Không có câu hỏi nào thuộc nhóm lọc này.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredQuestions.map((q) => {
                const meta = STATUS_META_MAP[q.status];
                const isHighlighted = initialQuestionId === q.id;
                return (
                  <div
                    key={q.id}
                    id={`inspect-q-${q.id}`}
                    className={`rounded-xl bg-white border p-4 space-y-2.5 shadow-2xs ${
                      isHighlighted ? 'border-teal-500 ring-2 ring-teal-200' : 'border-slate-200'
                    }`}
                  >
                    {/* 1. STT + status + 7. score */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-xs font-black ${meta.badgeClass}`}>
                          <span>{meta.symbol}</span>
                          <span>Câu {q.index}</span>
                        </span>
                        <span className="text-xs font-bold text-slate-700">{q.itemTypeLabel}</span>
                        {q.knowledgeLabel && (
                          <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">
                            {q.knowledgeLabel}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-xs">
                        <span className={`px-2 py-0.5 rounded-md border font-bold ${meta.badgeClass}`}>
                          {meta.label}
                        </span>
                        <span className="font-black text-slate-800">
                          {q.scoreEarned !== null ? q.scoreEarned : '—'} / {q.maxScore !== null ? q.maxScore : '—'} điểm
                        </span>
                        {typeof q.timeSeconds === 'number' && q.timeSeconds > 0 && (
                          <span className="text-[11px] text-slate-500 font-medium">{q.timeSeconds}s</span>
                        )}
                      </div>
                    </div>

                    {/* 2. Đề bài gốc */}
                    <div className="text-sm font-bold text-slate-900">
                      {q.prompt}
                    </div>

                    {/* 3. Hình minh họa / sơ đồ nếu có */}
                    {q.illustration && (
                      <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                        <strong>Minh họa / Sơ đồ:</strong>{' '}
                        {/^https?:\/\//i.test(q.illustration) ? (
                          <img src={q.illustration} alt={`Minh họa câu ${q.index}`} className="mt-1.5 max-h-48 rounded-lg border border-slate-200" />
                        ) : (
                          <span>{q.illustration}</span>
                        )}
                      </div>
                    )}

                    {/* 4 & 5. Câu trả lời HS vs Đáp án đúng */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                      <div
                        className={`p-2.5 rounded-lg border ${
                          q.status === 'correct'
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                            : q.status === 'incorrect' || q.status === 'partial'
                              ? 'bg-rose-50 border-rose-200 text-rose-950'
                              : 'bg-slate-50 border-slate-200 text-slate-800'
                        }`}
                      >
                        <div className="text-[10px] font-black uppercase tracking-wide opacity-75 mb-1">
                          Câu trả lời / thao tác của học sinh
                        </div>
                        <div className="font-semibold whitespace-pre-wrap break-words">{q.studentAnswer}</div>
                      </div>
                      <div className="p-2.5 rounded-lg border bg-emerald-50/50 border-emerald-200 text-emerald-950">
                        <div className="text-[10px] font-black uppercase tracking-wide text-emerald-800 mb-1">
                          Đáp án đúng / Tiêu chí chuẩn
                        </div>
                        <div className="font-semibold whitespace-pre-wrap break-words">
                          {q.correctAnswer || q.rubric || 'Chưa gắn đáp án chuẩn'}
                        </div>
                      </div>
                    </div>

                    {/* 8. Vị trí sai cụ thể */}
                    {q.status !== 'correct' && (
                      <div className="text-xs bg-amber-50 border border-amber-200 text-amber-950 rounded-lg px-3 py-2">
                        <strong>Vị trí sai / Ghi nhận:</strong> {q.errorLocation}
                      </div>
                    )}

                    {/* 9. Giải thích kiến thức / thao tác đúng */}
                    <div className="text-xs bg-sky-50/60 border border-sky-200 text-sky-950 rounded-lg px-3 py-2">
                      <strong>Giải thích kiến thức / thao tác đúng:</strong> {q.explanation}
                      {q.sourceCitation && (
                        <span className="ml-2 text-[10px] font-semibold text-sky-700">(Nguồn: {q.sourceCitation})</span>
                      )}
                    </div>

                    {/* 10 & 11. Gợi ý GV + Gợi ý luyện tập */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                      <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-slate-700">
                        <strong className="text-slate-900">Gợi ý hướng dẫn GV:</strong> {q.teacherCoaching}
                      </div>
                      <div className="rounded-lg bg-teal-50/50 border border-teal-200 px-3 py-2 text-teal-900">
                        <strong>Gợi ý luyện tập:</strong> {q.practiceSuggestion}
                      </div>
                    </div>

                    {/* Per-question teacher note */}
                    {onSaveFeedback && (
                      <div className="pt-1">
                        <label className="block text-[10px] font-black uppercase text-slate-500 mb-1">
                          Ghi chú của giáo viên cho câu {q.index}
                        </label>
                        <input
                          type="text"
                          value={notesDraft[q.id] || ''}
                          onChange={(e) => setNotesDraft((prev) => ({ ...prev, [q.id]: e.target.value }))}
                          placeholder="Ví dụ: Đã hướng dẫn em kiểm tra lại bước chọn thư mục lưu bài..."
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Teacher Overall Comment & Remediation Section */}
          {onSaveFeedback && (
            <div className="rounded-xl bg-white border border-teal-200 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-black text-teal-900 uppercase tracking-wide flex items-center gap-1.5">
                  <MessageSquare className="w-4 h-4 text-teal-700" />
                  Nhận xét &amp; Xác nhận sửa bài
                </h4>
                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={remediationDraft}
                    onChange={(e) => setRemediationDraft(e.target.checked)}
                    className="w-4 h-4 accent-teal-600 rounded"
                  />
                  <ClipboardCheck className={`w-4 h-4 ${remediationDraft ? 'text-emerald-600' : 'text-slate-400'}`} />
                  <span>Đã hướng dẫn sửa bài</span>
                </label>
              </div>
              {remediationAt && remediationDraft && (
                <p className="text-[11px] text-emerald-700 font-medium">
                  Đã ghi nhận sửa bài lần gần nhất: {formatDateTimeVi(remediationAt)}
                </p>
              )}
              <textarea
                rows={3}
                value={commentDraft}
                onChange={(e) => setCommentDraft(e.target.value)}
                placeholder="Nhập nhận xét riêng cho học sinh (được lưu giữ nguyên lịch sử bài nộp)..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                {saveToast ? (
                  <span className={`text-xs font-bold flex items-center gap-1 ${saveToast.startsWith('Lỗi') ? 'text-rose-700' : 'text-emerald-700'}`}>
                    {saveToast.startsWith('Lỗi') ? <HelpCircle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                    {saveToast}
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-500 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-teal-600" />
                    Lưu trực tiếp vào bài làm — không ghi đè hay xóa lịch sử nộp cũ.
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={isSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-black cursor-pointer disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  {isSaving ? 'Đang lưu...' : 'Lưu nhận xét & ghi chú'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

// ======================================================
// 4. INLINE STUDENT QUESTION MATRIX & ERROR INSPECTOR
//    (Shown directly below the student roster table)
// ======================================================

interface InlineStudentQuestionPanelProps {
  studentName: string;
  className: string;
  computerNumber: string;
  lessonTitle?: string;
  submittedAt?: string;
  timeSpentSeconds?: number;
  scoreLabel: string;
  questions: NormalizedAssessmentQuestion[];
  selectedQuestionId: string | null;
  onSelectQuestionId: (questionId: string) => void;
  hasDetailedQuestionData: boolean;
  remediationCompleted?: boolean;
  teacherComment?: string;
  onOpenFullInspector: () => void;
  onOpenManualGrading?: () => void;
}

const TILE_STYLE_MAP: Record<
  QuestionOutcomeStatus,
  { container: string; titleText: string; iconColor: string; pill: string }
> = {
  correct: {
    container: 'bg-emerald-50 border-emerald-200 hover:bg-emerald-100',
    titleText: 'text-emerald-800',
    iconColor: 'text-emerald-600',
    pill: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  },
  incorrect: {
    container: 'bg-rose-50 border-rose-200 hover:bg-rose-100',
    titleText: 'text-rose-800',
    iconColor: 'text-rose-600',
    pill: 'bg-rose-100 text-rose-800 border-rose-300',
  },
  partial: {
    container: 'bg-orange-50 border-orange-300 hover:bg-orange-100',
    titleText: 'text-orange-800',
    iconColor: 'text-orange-600',
    pill: 'bg-orange-100 text-orange-800 border-orange-300',
  },
  unanswered: {
    container: 'bg-slate-100 border-slate-300 hover:bg-slate-200',
    titleText: 'text-slate-700',
    iconColor: 'text-slate-500',
    pill: 'bg-slate-200 text-slate-700 border-slate-300',
  },
  pending_manual: {
    container: 'bg-amber-50 border-amber-300 hover:bg-amber-100',
    titleText: 'text-amber-900',
    iconColor: 'text-amber-600',
    pill: 'bg-amber-100 text-amber-900 border-amber-300',
  },
  insufficient_data: {
    container: 'bg-slate-50 border-dashed border-slate-300 hover:bg-slate-100',
    titleText: 'text-slate-600',
    iconColor: 'text-slate-400',
    pill: 'bg-slate-100 text-slate-600 border-dashed border-slate-300',
  },
};

export const InlineStudentQuestionPanel: React.FC<InlineStudentQuestionPanelProps> = ({
  studentName,
  className,
  computerNumber,
  lessonTitle,
  submittedAt,
  timeSpentSeconds,
  scoreLabel,
  questions,
  selectedQuestionId,
  onSelectQuestionId,
  hasDetailedQuestionData,
  remediationCompleted,
  teacherComment,
  onOpenFullInspector,
  onOpenManualGrading,
}) => {
  const activeQuestion =
    questions.find((q) => q.id === selectedQuestionId) ||
    questions.find((q) => q.status === 'incorrect' || q.status === 'partial' || q.status === 'unanswered') ||
    questions.find((q) => q.status === 'pending_manual') ||
    questions[0] ||
    null;

  const questionsToFix = questions.filter(
    (q) => q.status === 'incorrect' || q.status === 'partial' || q.status === 'unanswered'
  );
  const pendingQuestions = questions.filter((q) => q.status === 'pending_manual');

  return (
    <section
      id="inline-student-detail-panel"
      className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4 shadow-xs"
    >
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm sm:text-base font-black text-slate-900">
              Chi tiết bài làm: {studentName}
            </h3>
            <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
              Lớp {className}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 text-[11px] font-bold">
              {computerNumber || '—'}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-teal-50 text-teal-900 border border-teal-200 text-[11px] font-black">
              Điểm: {scoreLabel}
            </span>
            {remediationCompleted && (
              <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 border border-emerald-300 text-[11px] font-bold inline-flex items-center gap-1">
                <ClipboardCheck className="w-3 h-3" />
                Đã hướng dẫn sửa bài
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
            {lessonTitle && <span className="font-medium text-slate-700">{lessonTitle}</span>}
            {submittedAt && <span>Nộp lúc: {formatDateTimeVi(submittedAt)}</span>}
            {typeof timeSpentSeconds === 'number' && timeSpentSeconds > 0 && (
              <span>Thời gian: {formatDurationVi(timeSpentSeconds)}</span>
            )}
            <span>{questions.length > 0 ? `${questions.length} câu hỏi` : 'Chưa có danh sách câu hỏi'}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 no-print">
          {onOpenManualGrading && (
            <button
              type="button"
              onClick={onOpenManualGrading}
              className="px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-bold cursor-pointer"
            >
              Chấm thủ công
            </button>
          )}
          <button
            type="button"
            onClick={onOpenFullInspector}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Nhận xét / Sửa bài / Lịch sử</span>
          </button>
        </div>
      </div>

      {/* Legacy submission fallback (NO fabricated counts) */}
      {!hasDetailedQuestionData || questions.length === 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 space-y-1.5">
          <div className="flex items-center gap-2 font-black text-sm text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>Bài nộp chưa có dữ liệu chi tiết từng câu</span>
          </div>
          <p className="text-amber-900 leading-relaxed">
            Bản nộp này chỉ lưu thông tin tổng hợp (Họ tên: <strong>{studentName}</strong>, Lớp{' '}
            <strong>{className}</strong>, Điểm: <strong>{scoreLabel}</strong>). Hệ thống{' '}
            <strong>không tự suy đoán</strong> số câu đúng/sai từ tổng điểm.
          </p>
          {teacherComment && (
            <p className="pt-1 text-slate-800">
              <strong>Nhận xét giáo viên:</strong> {teacherComment}
            </p>
          )}
        </div>
      ) : (
        <>
          {/* Clickable per-question tile matrix */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-700">
                Chọn ô câu hỏi để xem lỗi sai và hướng dẫn sửa (không gọi AI, tải tức thì):
              </div>
              <MatrixLegend />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 lg:grid-cols-10 gap-2">
              {questions.map((q) => {
                const style = TILE_STYLE_MAP[q.status];
                const meta = STATUS_META_MAP[q.status];
                const isSelected = activeQuestion?.id === q.id;
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => onSelectQuestionId(q.id)}
                    title={`Câu ${q.index}: ${meta.label} — Bấm để xem chi tiết`}
                    className={`rounded-xl border p-2.5 flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                      style.container
                    } ${
                      isSelected
                        ? 'ring-2 ring-slate-900 border-slate-900 shadow-sm scale-[1.02]'
                        : ''
                    }`}
                  >
                    <span className={`text-xs font-black ${style.titleText}`}>Câu {q.index}</span>
                    <span className={`text-sm font-black leading-none ${style.iconColor}`}>
                      {meta.symbol}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Summary list of questions needing remediation */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs pt-0.5">
              {questionsToFix.length > 0 ? (
                <div className="text-rose-700 font-bold flex flex-wrap items-center gap-1">
                  <span>Các câu cần sửa:</span>
                  {questionsToFix.map((q, idx) => (
                    <React.Fragment key={q.id}>
                      <button
                        type="button"
                        onClick={() => onSelectQuestionId(q.id)}
                        className="underline decoration-rose-400 hover:text-rose-900 cursor-pointer font-black"
                      >
                        {q.index}
                      </button>
                      {idx < questionsToFix.length - 1 && <span>,</span>}
                    </React.Fragment>
                  ))}
                  <span className="font-semibold text-rose-600 ml-0.5">.</span>
                </div>
              ) : (
                <div className="text-emerald-700 font-bold">
                  Không có câu trả lời sai hoặc bỏ trống cần sửa.
                </div>
              )}

              {pendingQuestions.length > 0 && (
                <div className="text-amber-800 font-bold">
                  Chờ giáo viên chấm: {pendingQuestions.map((q) => `Câu ${q.index}`).join(', ')}.
                </div>
              )}
            </div>
          </div>

          {/* Active Question Detail Box */}
          {activeQuestion && (() => {
            const q = activeQuestion;
            const meta = STATUS_META_MAP[q.status];
            const style = TILE_STYLE_MAP[q.status];

            return (
              <div className="rounded-xl border border-slate-300 bg-slate-50/80 p-4 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-black text-slate-900">Câu {q.index}</span>
                    <span className="text-[11px] font-bold text-slate-600">({q.itemTypeLabel})</span>
                    {q.knowledgeLabel && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-bold">
                        {q.knowledgeLabel}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-black text-slate-800">
                      Điểm: {q.scoreEarned !== null ? q.scoreEarned : '—'} / {q.maxScore !== null ? q.maxScore : '—'}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full border text-[11px] font-bold ${style.pill}`}>
                      {meta.label}
                    </span>
                  </div>
                </div>

                {/* Prompt */}
                <p className="text-sm text-slate-900 leading-snug">
                  <strong>Câu hỏi: </strong>
                  {q.prompt}
                </p>

                {q.illustration && (
                  <div className="text-xs text-slate-700 bg-white border border-slate-200 rounded-lg px-3 py-2">
                    <strong>Minh họa / Sơ đồ: </strong>
                    {/^https?:\/\//i.test(q.illustration) ? (
                      <img
                        src={q.illustration}
                        alt={`Minh họa câu ${q.index}`}
                        className="mt-1.5 max-h-40 rounded-lg border border-slate-200"
                      />
                    ) : (
                      <span>{q.illustration}</span>
                    )}
                  </div>
                )}

                {/* Actual Student Answer & Correct Answer */}
                <div className="space-y-1.5 pt-0.5">
                  <p
                    className={`font-bold whitespace-pre-wrap break-words ${
                      q.status === 'correct'
                        ? 'text-emerald-700'
                        : q.status === 'incorrect' || q.status === 'partial'
                          ? 'text-rose-700'
                          : 'text-slate-700'
                    }`}
                  >
                    <strong>Học sinh trả lời: </strong>
                    {q.studentAnswer}
                  </p>
                  <p className="font-bold text-emerald-700 whitespace-pre-wrap break-words">
                    <strong>Đáp án đúng: </strong>
                    {q.correctAnswer || q.rubric || 'Chưa gắn đáp án chuẩn'}
                  </p>
                </div>

                {/* Exact wrong components for matching, drag_drop, ordering, fill_in_blank, true_false, memory_card */}
                {q.status !== 'correct' && (
                  <div className="rounded-lg bg-white border border-rose-200 px-3 py-2 text-rose-900 space-y-1">
                    <div>
                      <strong>Lỗi sai / Vị trí sai: </strong>
                      {q.wrongDetails.length <= 1 ? (
                        <span>{q.wrongDetails[0] || q.errorLocation}</span>
                      ) : null}
                    </div>
                    {q.wrongDetails.length > 1 && (
                      <ul className="list-disc pl-5 space-y-0.5 font-medium">
                        {q.wrongDetails.map((d, idx) => (
                          <li key={idx}>{d}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* Explanation */}
                <div className="text-slate-800 bg-white border border-slate-200 rounded-lg px-3 py-2">
                  <strong>Giải thích kiến thức: </strong>
                  {q.explanation}
                  {q.sourceCitation && (
                    <span className="ml-1.5 text-[10px] font-semibold text-sky-700">
                      (Nguồn: {q.sourceCitation})
                    </span>
                  )}
                </div>

                {/* Teacher coaching + Practice suggestion */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <div className="rounded-lg bg-white border border-slate-200 px-3 py-2 text-slate-800">
                    <strong>Hướng dẫn sửa (GV): </strong>
                    {q.teacherCoaching}
                  </div>
                  <div className="rounded-lg bg-teal-50/70 border border-teal-200 px-3 py-2 text-teal-950">
                    <strong>Gợi ý luyện tập: </strong>
                    {q.practiceSuggestion}
                  </div>
                </div>

                {q.teacherNote && (
                  <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-amber-950">
                    <strong>Ghi chú GV cho câu {q.index}: </strong>
                    {q.teacherNote}
                  </div>
                )}
              </div>
            );
          })()}
        </>
      )}
    </section>
  );
};
