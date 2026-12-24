import { normalizeMatchingPairs } from '../../services/worksheetValidator';
import { getSchoolYear } from '../../utils/schoolYear';
import React from 'react';
import * as XLSX from 'xlsx';
import {
  FolderOpen,
  BookOpen,
  Database,
  Upload,
  Download,
  Plus,
  Search,
  CheckCircle2,
  AlertTriangle,
  Pencil,
  Trash2,
  Gamepad2,
  FileText,
  Save,
  X,
  CloudUpload,
  CloudDownload,
  FileSpreadsheet,
  FileJson,
  ShieldCheck,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type {
  BookSeries,
  GradeLevel,
  LessonMaterial,
  LibraryQuestionBucket,
  LibraryReviewStatus,
  WorksheetExercise,
} from '../../types';
import { MaterialService } from '../../services/materialService';
import {
  LibraryService,
  onLibraryUpdated,
  type FlattenedBankItem,
  type RecoveryPreview,
  type SourceStatusReport,
} from '../../services/libraryService';
import {
  BUCKET_LABELS,
  buildLibraryExcelTemplateWorkbook,
  buildLibraryJsonTemplate,
  exportLibraryToExcelWorkbook,
  parseLibraryExcelArrayBuffer,
  parseLibraryJsonText,
  WORKSHEET_TYPE_LABELS,
  type ImportParseResult,
} from '../../utils/libraryCodec';
import { CURRICULUM_LESSONS } from '../../data/curriculumData';

interface LibraryModuleProps {
  currentGrade: GradeLevel;
  currentLesson: string;
  onUseMaterialInModule: (grade: GradeLevel, lessonTitle: string, targetModule: 'games' | 'worksheet') => void;
}

type LibraryTab = 'materials' | 'bank' | 'import' | 'backup';

const GRADES: GradeLevel[] = ['Lớp 3', 'Lớp 4', 'Lớp 5'];
const BOOK_SERIES_LIST: BookSeries[] = ['Kết nối tri thức', 'Chân trời sáng tạo', 'Cánh Diều', 'Khác'];
const COGNITIVE_LEVELS: Array<'Nhận biết' | 'Thông hiểu' | 'Vận dụng'> = ['Nhận biết', 'Thông hiểu', 'Vận dụng'];
const BUCKET_OPTIONS: LibraryQuestionBucket[] = [
  'questions',
  'matchingPairs',
  'sequenceItems',
  'crosswordItems',
  'memoryPairs',
  'worksheetExercises',
];

function extractTextList(arr?: any[]): string[] {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') return String(item.content || item.outcome || item.theme || '').trim();
      return '';
    })
    .filter(Boolean);
}

function summarizeBankItem(bucket: LibraryQuestionBucket, item: any): { title: string; subtitle: string; answer: string } {
  if (!item) return { title: 'Mục trống', subtitle: '', answer: '' };
  if (bucket === 'questions') {
    const letter = ['A', 'B', 'C', 'D'][Number(item.correctAnswerIndex || 0)] || 'A';
    const ansText = Array.isArray(item.options) ? item.options[Number(item.correctAnswerIndex || 0)] || '' : '';
    return {
      title: String(item.question || ''),
      subtitle: Array.isArray(item.options) ? item.options.map((o: string, i: number) => `${['A', 'B', 'C', 'D'][i]}. ${o}`).join(' | ') : '',
      answer: `Đáp án ${letter}: ${ansText}`,
    };
  }
  if (bucket === 'matchingPairs') {
    return { title: `${item.leftText || ''}  ↔  ${item.rightText || ''}`, subtitle: 'Cặp ghép nối 2 cột', answer: item.explanation || '' };
  }
  if (bucket === 'sequenceItems') {
    return {
      title: String(item.prompt || ''),
      subtitle: Array.isArray(item.steps) ? `${item.steps.length} bước: ${item.steps.join(' → ')}` : '',
      answer: item.explanation || '',
    };
  }
  if (bucket === 'crosswordItems') {
    return {
      title: `Từ khóa: ${item.displayAnswer || item.answer || ''}`,
      subtitle: `Gợi ý: ${item.clue || ''}`,
      answer: item.explanation || '',
    };
  }
  if (bucket === 'memoryPairs') {
    return {
      title: `${item.cardA?.text || ''}  ↔  ${item.cardB?.text || ''}`,
      subtitle: 'Cặp thẻ ghi nhớ',
      answer: item.explanation || '',
    };
  }
  return {
    title: `[${WORKSHEET_TYPE_LABELS[item.type as WorksheetExercise['type']] || item.type}] ${item.questionText || item.content || ''}`,
    subtitle: item.instruction || '',
    answer: String(item.teacherAnswerKey || ''),
  };
}

export const LibraryModule: React.FC<LibraryModuleProps> = ({
  currentGrade,
  currentLesson,
  onUseMaterialInModule,
}) => {
  const [activeTab, setActiveTab] = React.useState<LibraryTab>('materials');
  const [materials, setMaterials] = React.useState<LessonMaterial[]>([]);
  const [bankItems, setBankItems] = React.useState<FlattenedBankItem[]>([]);
  const [bankEntries, setBankEntries] = React.useState<any[]>([]);
  const [bucketCounts, setBucketCounts] = React.useState<Record<LibraryQuestionBucket, number>>({
    questions: 0,
    matchingPairs: 0,
    sequenceItems: 0,
    crosswordItems: 0,
    memoryPairs: 0,
    worksheetExercises: 0,
  });
  const [loading, setLoading] = React.useState(false);
  const [statusMsg, setStatusMsg] = React.useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [matSourceStatus, setMatSourceStatus] = React.useState<SourceStatusReport | null>(null);
  const [bankSourceStatus, setBankSourceStatus] = React.useState<SourceStatusReport | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = React.useState<number>(() =>
    LibraryService.getPendingCloudSyncCount()
  );
  const [retryingSync, setRetryingSync] = React.useState(false);

  // Recovery modal state (6-source scanner, 0 Gemini calls)
  const [recoveryOpen, setRecoveryOpen] = React.useState(false);
  const [scanningRecovery, setScanningRecovery] = React.useState(false);
  const [committingRecovery, setCommittingRecovery] = React.useState(false);
  const [recoveryPreview, setRecoveryPreview] = React.useState<RecoveryPreview | null>(null);

  // Filters
  const [gradeFilter, setGradeFilter] = React.useState<string>('all');
  const [bookFilter, setBookFilter] = React.useState<string>('all');
  const [lessonFilter, setLessonFilter] = React.useState<string>('all');
  const [bucketFilter, setBucketFilter] = React.useState<string>('all');
  const [cogFilter, setCogFilter] = React.useState<string>('all');
  const [reviewFilter, setReviewFilter] = React.useState<'all' | LibraryReviewStatus>('all');
  const [versionFilter, setVersionFilter] = React.useState<string>('all');
  const [searchText, setSearchText] = React.useState<string>('');

  // Material modal (create/edit 4 frames)
  const [matModalOpen, setMatModalOpen] = React.useState(false);
  const [editingMaterial, setEditingMaterial] = React.useState<LessonMaterial | null>(null);
  const [matForm, setMatForm] = React.useState({
    grade: currentGrade,
    lessonTitle: currentLesson,
    bookSeries: 'Kết nối tri thức',
    documentVersion: 'v1',
    schoolYear: getSchoolYear(),
    coreKnowledgeText: '',
    learningOutcomesText: '',
    questionThemesText: '',
    rawSummary: '',
    confirmNow: true,
  });

  // Question bank modal (create/edit)
  const [itemModalOpen, setItemModalOpen] = React.useState(false);
  const [editingItem, setEditingItem] = React.useState<FlattenedBankItem | null>(null);
  const [worksheetPairs, setWorksheetPairs] = React.useState<[string, string][]>([['', ''], ['', '']]);
  const [itemFormError, setItemFormError] = React.useState('');
  const changeWorksheetPairs = (pairs: [string, string][]) => {
    setWorksheetPairs(pairs);
    setItemFormError('');
    setItemForm(prev => ({ ...prev, approveNow: false }));
  };
  const [itemForm, setItemForm] = React.useState({
    grade: currentGrade,
    lessonTitle: currentLesson,
    bucket: 'questions' as LibraryQuestionBucket,
    wsType: 'multiple_choice' as WorksheetExercise['type'],
    cognitiveLevel: 'Nhận biết' as 'Nhận biết' | 'Thông hiểu' | 'Vận dụng',
    question: '',
    optionA: '',
    optionB: '',
    optionC: '',
    optionD: '',
    correctOption: 'A',
    isTrueStatement: true,
    fillAnswers: '',
    wordBank: '',
    leftText: '',
    rightText: '',
    stepsText: '',
    displayAnswer: '',
    clue: '',
    cardAText: '',
    cardBText: '',
    teacherAnswerKey: '',
    explanation: '',
    knowledgeId: '',
    sourceCitation: '',
    approveNow: false,
  });

  // Import state
  const [jsonPasteText, setJsonPasteText] = React.useState('');
  const [importPreview, setImportPreview] = React.useState<ImportParseResult | null>(null);
  const [confirmImportedMaterials, setConfirmImportedMaterials] = React.useState(true);
  const [importing, setImporting] = React.useState(false);
  const [confirmDeleteMaterialId, setConfirmDeleteMaterialId] = React.useState<string | null>(null);
  const [confirmDeleteItemKey, setConfirmDeleteItemKey] = React.useState<string | null>(null);

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    try {
      const [matsRes, bank] = await Promise.all([
        LibraryService.listMaterialsMerged({ grade: 'all', lessonTitle: 'all' }),
        LibraryService.listQuestionBankMerged(),
      ]);
      setMaterials(matsRes.materials || []);
      setMatSourceStatus(matsRes.sourceStatus);
      setBankItems(bank.items || []);
      setBankEntries(bank.entries || []);
      setBucketCounts(bank.bucketCounts);
      setBankSourceStatus(bank.sourceStatus || null);
      setPendingSyncCount(LibraryService.getPendingCloudSyncCount());
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Không thể tải kho học liệu.' });
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    loadAll();
  }, [loadAll]);

  React.useEffect(() => {
    return onLibraryUpdated(() => {
      setPendingSyncCount(LibraryService.getPendingCloudSyncCount());
      loadAll();
    });
  }, [loadAll]);

  const handleRetryPendingSync = async () => {
    setRetryingSync(true);
    try {
      const res = await LibraryService.retryPendingCloudSync();
      setPendingSyncCount(res.remaining);
      if (res.remaining === 0) {
        setStatusMsg({
          type: 'success',
          text: `Đã đồng bộ thành công ${res.succeeded} mục chờ lên Cloud Firestore (0 lượt gọi AI).`,
        });
      } else {
        setStatusMsg({
          type: 'error',
          text: `Đã đồng bộ ${res.succeeded}/${res.attempted} mục. Còn ${res.remaining} mục lỗi: ${res.lastError || 'vui lòng thử lại'}.`,
        });
      }
      await loadAll();
    } finally {
      setRetryingSync(false);
    }
  };

  const handleOpenRecoveryScan = async () => {
    setRecoveryOpen(true);
    setScanningRecovery(true);
    setRecoveryPreview(null);
    try {
      const preview = await LibraryService.scanRecoverySources();
      setRecoveryPreview(preview);
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Không thể quét các nguồn học liệu.' });
      setRecoveryOpen(false);
    } finally {
      setScanningRecovery(false);
    }
  };

  const handleCommitRecovery = async () => {
    if (!recoveryPreview) return;
    setCommittingRecovery(true);
    try {
      const res = await LibraryService.commitRecoveryPreview(recoveryPreview);
      const hasErr = res.materialsFailed > 0 || res.bankEntriesFailed > 0;
      setStatusMsg({
        type: hasErr ? 'info' : 'success',
        text: hasErr
          ? `Đã khôi phục (gộp an toàn, 0 AI): ${res.materialsMerged} tài liệu, ${res.bankEntriesSynced} nhóm câu hỏi đã lên Cloud. Còn ${res.pendingQueued} mục chờ đồng bộ lại (${res.errors[0] || ''}).`
          : `Khôi phục thành công (0 AI): ${res.materialsMerged} tài liệu 4 khung và ${res.bankItemsProcessed} câu hỏi/dữ liệu đã được lưu bền vững lên Cloud Firestore. Dữ liệu học sinh giữ nguyên.`,
      });
      setRecoveryOpen(false);
      setRecoveryPreview(null);
      await loadAll();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Không thể hoàn tất khôi phục học liệu.' });
    } finally {
      setCommittingRecovery(false);
    }
  };

  const handleApproveItem = async (flattened: FlattenedBankItem) => {
    const parentEntry = bankEntries.find((e) => e.key === flattened.bankKey);
    if (!parentEntry) return;
    const res = await LibraryService.approveBankItem({
      entry: parentEntry,
      itemId: String(flattened.item?.id),
    });
    if (res.ok) {
      setStatusMsg({ type: 'success', text: 'Đã duyệt câu hỏi và lưu lên Cloud Firestore (0 lượt gọi AI).' });
      await loadAll();
    } else {
      setStatusMsg({
        type: 'error',
        text: `Chưa ghi được trạng thái duyệt lên Cloud (${res.error || 'đã giữ hàng chờ đồng bộ'}).`,
      });
    }
  };

  const availableVersions = React.useMemo(() => {
    const set = new Set<string>();
    materials.forEach((m) => {
      const v = m.documentVersion || m.analysis?.analysisVersion;
      if (v) set.add(String(v));
    });
    bankItems.forEach((b) => {
      if (b.analysisVersion) set.add(String(b.analysisVersion));
    });
    return Array.from(set).sort();
  }, [materials, bankItems]);

  const lessonsForGrade = React.useMemo(() => {
    const base = gradeFilter === 'all' ? CURRICULUM_LESSONS : CURRICULUM_LESSONS.filter((l) => l.grade === gradeFilter);
    const titles = new Set<string>(base.map((l) => l.fullDisplayTitle));
    materials.forEach((m) => {
      if (gradeFilter === 'all' || m.grade === gradeFilter) titles.add(m.lessonTitle);
    });
    bankItems.forEach((b) => {
      if (gradeFilter === 'all' || b.grade === gradeFilter) titles.add(b.lessonTitle);
    });
    return Array.from(titles);
  }, [gradeFilter, materials, bankItems]);

  const filteredMaterials = React.useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return materials.filter((m) => {
      if (gradeFilter !== 'all' && m.grade !== gradeFilter) return false;
      const bSeries = String(m.bookSeries || m.analysis?.detectedBookSeries || '');
      if (bookFilter !== 'all' && bSeries !== bookFilter) return false;
      if (lessonFilter !== 'all' && m.lessonTitle !== lessonFilter) return false;
      const ver = String(m.documentVersion || m.analysis?.analysisVersion || '');
      if (versionFilter !== 'all' && ver !== versionFilter) return false;
      if (q) {
        const hay = `${m.lessonTitle} ${m.grade} ${bSeries} ${ver} ${m.analysis?.rawSummary || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [materials, gradeFilter, bookFilter, lessonFilter, versionFilter, searchText]);

  const filteredBankItems = React.useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return bankItems.filter((entry) => {
      if (gradeFilter !== 'all' && entry.grade !== gradeFilter) return false;
      if (lessonFilter !== 'all' && entry.lessonTitle !== lessonFilter) return false;
      if (bucketFilter !== 'all' && entry.bucket !== bucketFilter) return false;
      if (cogFilter !== 'all' && entry.item?.cognitiveLevel !== cogFilter) return false;
      if (reviewFilter !== 'all' && entry.reviewStatus !== reviewFilter) return false;
      if (versionFilter !== 'all' && entry.analysisVersion !== versionFilter) return false;
      if (q) {
        const hay = `${entry.lessonTitle} ${entry.grade} ${JSON.stringify(entry.item || {})}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [bankItems, gradeFilter, lessonFilter, bucketFilter, cogFilter, reviewFilter, versionFilter, searchText]);

  const openCreateMaterial = () => {
    setEditingMaterial(null);
    setMatForm({
      grade: currentGrade,
      lessonTitle: currentLesson,
      bookSeries: 'Kết nối tri thức',
      documentVersion: 'v1',
      schoolYear: getSchoolYear(),
      coreKnowledgeText: '',
      learningOutcomesText: '',
      questionThemesText: '',
      rawSummary: '',
      confirmNow: true,
    });
    setMatModalOpen(true);
  };

  const openEditMaterial = (mat: LessonMaterial) => {
    setEditingMaterial(mat);
    setMatForm({
      grade: mat.grade,
      lessonTitle: mat.lessonTitle,
      bookSeries: String(mat.bookSeries || mat.analysis?.detectedBookSeries || 'Kết nối tri thức'),
      documentVersion: String(mat.documentVersion || mat.analysis?.analysisVersion || 'v1'),
      schoolYear: mat.schoolYear || getSchoolYear(mat.createdAt),
      coreKnowledgeText: extractTextList(mat.analysis?.coreKnowledge).join('\n'),
      learningOutcomesText: extractTextList(mat.analysis?.learningOutcomes).join('\n'),
      questionThemesText: extractTextList(mat.analysis?.questionThemes).join('\n'),
      rawSummary: mat.analysis?.rawSummary || '',
      confirmNow: Boolean(mat.analysis?.isConfirmedByTeacher),
    });
    setMatModalOpen(true);
  };

  const handleSaveMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    const coreKnowledge = matForm.coreKnowledgeText.split('\n').map((s) => s.trim()).filter(Boolean);
    const learningOutcomes = matForm.learningOutcomesText.split('\n').map((s) => s.trim()).filter(Boolean);
    const questionThemes = matForm.questionThemesText.split('\n').map((s) => s.trim()).filter(Boolean);
    if (!matForm.lessonTitle.trim() || !coreKnowledge.length || !learningOutcomes.length || !questionThemes.length || !matForm.rawSummary.trim()) {
      setStatusMsg({ type: 'error', text: 'Vui lòng nhập đầy đủ tên bài học và cả 4 khung nội dung (mỗi ý 1 dòng).' });
      return;
    }
    try {
      if (editingMaterial) {
        await LibraryService.updateMaterial(editingMaterial.id, {
          grade: matForm.grade,
          lessonTitle: matForm.lessonTitle.trim(),
          bookSeries: matForm.bookSeries,
          documentVersion: matForm.documentVersion.trim() || 'v1',
          schoolYear: matForm.schoolYear.trim(),
          coreKnowledge,
          learningOutcomes,
          questionThemes,
          rawSummary: matForm.rawSummary.trim(),
          isConfirmedByTeacher: matForm.confirmNow,
        });
        setStatusMsg({ type: 'success', text: 'Đã cập nhật tài liệu 4 khung (0 lượt gọi AI).' });
      } else {
        await LibraryService.createManualMaterial({
          grade: matForm.grade,
          lessonTitle: matForm.lessonTitle.trim(),
          bookSeries: matForm.bookSeries,
          documentVersion: matForm.documentVersion.trim() || 'v1',
          schoolYear: matForm.schoolYear.trim(),
          coreKnowledge,
          learningOutcomes,
          questionThemes,
          rawSummary: matForm.rawSummary.trim(),
          confirmNow: matForm.confirmNow,
        });
        setStatusMsg({ type: 'success', text: 'Đã thêm tài liệu 4 khung mới vào kho (0 lượt gọi AI).' });
      }
      setMatModalOpen(false);
      await loadAll();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Không thể lưu tài liệu.' });
    }
  };

  const handleDeleteMaterial = async (mat: LessonMaterial) => {
    setConfirmDeleteMaterialId(null);
    try {
      await MaterialService.deleteMaterial(mat.id);
      setStatusMsg({ type: 'success', text: 'Đã xóa tài liệu khỏi kho.' });
      await loadAll();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Không thể xóa tài liệu.' });
    }
  };

  const openCreateItem = (presetBucket: LibraryQuestionBucket = 'questions') => {
    setEditingItem(null);
    setWorksheetPairs([['', ''], ['', '']]);
    setItemFormError('');
    setItemForm({
      grade: gradeFilter === 'Lớp 3' || gradeFilter === 'Lớp 4' || gradeFilter === 'Lớp 5' ? gradeFilter : currentGrade,
      lessonTitle: lessonFilter !== 'all' ? lessonFilter : currentLesson,
      bucket: presetBucket,
      wsType: 'multiple_choice',
      cognitiveLevel: 'Nhận biết',
      question: '',
      optionA: '',
      optionB: '',
      optionC: '',
      optionD: '',
      correctOption: 'A',
      isTrueStatement: true,
      fillAnswers: '',
      wordBank: '',
      leftText: '',
      rightText: '',
      stepsText: '',
      displayAnswer: '',
      clue: '',
      cardAText: '',
      cardBText: '',
      teacherAnswerKey: '',
      explanation: '',
      knowledgeId: '',
      sourceCitation: '',
      approveNow: false,
    });
    setItemModalOpen(true);
  };

  const openEditItem = (entry: FlattenedBankItem) => {
    const it = entry.item || {};
    setEditingItem(entry);
    const pairs = normalizeMatchingPairs(it.matchingPairs ?? it.pairs ?? it);
    setWorksheetPairs(pairs.length ? pairs : [['', ''], ['', '']]);
    setItemFormError('');
    setItemForm({
      grade: (entry.grade as GradeLevel) || currentGrade,
      lessonTitle: entry.lessonTitle,
      bucket: entry.bucket,
      wsType: it.type === 'matching' || (!it.type && pairs.length) ? 'matching' : (it.type || 'multiple_choice'),
      cognitiveLevel: it.cognitiveLevel || 'Nhận biết',
      question: it.question || it.questionText || it.prompt || '',
      optionA: it.options?.[0] || '',
      optionB: it.options?.[1] || '',
      optionC: it.options?.[2] || '',
      optionD: it.options?.[3] || '',
      correctOption: it.correctOption || ['A', 'B', 'C', 'D'][Number(it.correctAnswerIndex || 0)] || 'A',
      isTrueStatement: it.isTrueStatement !== false,
      fillAnswers: Array.isArray(it.fillAnswers) ? it.fillAnswers.join(' | ') : '',
      wordBank: Array.isArray(it.wordBank) ? it.wordBank.join(' | ') : '',
      leftText: it.leftText || '',
      rightText: it.rightText || '',
      stepsText: Array.isArray(it.steps) ? it.steps.join('\n') : Array.isArray(it.orderingItems) ? it.orderingItems.join('\n') : Array.isArray(it.practiceSteps) ? it.practiceSteps.join('\n') : '',
      displayAnswer: it.displayAnswer || it.answer || '',
      clue: it.clue || '',
      cardAText: it.cardA?.text || '',
      cardBText: it.cardB?.text || '',
      teacherAnswerKey: it.teacherAnswerKey || '',
      explanation: it.explanation || '',
      knowledgeId: it.knowledgeId || '',
      sourceCitation: it.sourceCitation || '',
      approveNow: entry.reviewStatus === 'approved',
    });
    setItemModalOpen(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setItemFormError('');
    const b = itemForm.bucket;
    const isWorksheetMatching = b === 'worksheetExercises' && itemForm.wsType === 'matching';
    const pairs = worksheetPairs.map(([left, right]) => [left.trim(), right.trim()] as [string, string]);
    if (isWorksheetMatching && (pairs.length < 2 || pairs.length > 20 || pairs.some(p => !p[0] || !p[1]))) {
      setItemFormError('Cần từ 2 đến 20 cặp nối cột đầy đủ nội dung ở cả hai vế.');
      return;
    }
    if (isWorksheetMatching && (new Set(pairs.map(p => p[0].toLocaleLowerCase('vi'))).size !== pairs.length ||
        new Set(pairs.map(p => p[1].toLocaleLowerCase('vi'))).size !== pairs.length)) {
      setItemFormError('Mỗi vế trong cột A và cột B cần khác nhau để nối không mơ hồ.');
      return;
    }
    const nowIso = new Date().toISOString();
    const explicitReviewStatus = itemForm.approveNow
      ? 'approved'
      : editingItem
      ? editingItem.reviewStatus === 'needs_review'
        ? 'needs_review'
        : 'draft'
      : 'draft';
    let payloadItem: any = {
      ...(editingItem?.item || {}),
      cognitiveLevel: itemForm.cognitiveLevel,
      explanation: itemForm.explanation.trim(),
      knowledgeId: itemForm.knowledgeId.trim() || undefined,
      sourceCitation: itemForm.sourceCitation.trim() || undefined,
      grade: itemForm.grade,
      lessonTitle: itemForm.lessonTitle.trim(),
      origin: editingItem?.item?.origin || 'teacher_manual',
      reviewStatus: explicitReviewStatus,
      isApproved: itemForm.approveNow,
      ...(editingItem
        ? {
            editedByTeacher: true,
            teacherEditedAt: nowIso,
            updatedAt: nowIso,
          }
        : {}),
    };

    if (b === 'questions') {
      const options = [itemForm.optionA, itemForm.optionB, itemForm.optionC, itemForm.optionD].map((s) => s.trim()).filter(Boolean);
      payloadItem = {
        ...payloadItem,
        question: itemForm.question.trim(),
        options,
        correctAnswerIndex: Math.max(0, ['A', 'B', 'C', 'D'].indexOf(itemForm.correctOption)),
      };
    } else if (b === 'matchingPairs') {
      payloadItem = { ...payloadItem, leftText: itemForm.leftText.trim(), rightText: itemForm.rightText.trim() };
    } else if (b === 'sequenceItems') {
      payloadItem = {
        ...payloadItem,
        prompt: itemForm.question.trim(),
        steps: itemForm.stepsText.split('\n').map((s) => s.trim()).filter(Boolean),
      };
    } else if (b === 'crosswordItems') {
      payloadItem = {
        ...payloadItem,
        displayAnswer: itemForm.displayAnswer.trim(),
        answer: itemForm.displayAnswer.trim(),
        clue: itemForm.clue.trim(),
      };
    } else if (b === 'memoryPairs') {
      payloadItem = {
        ...payloadItem,
        pairType: 'term_usage',
        cardA: { text: itemForm.cardAText.trim(), cardKind: 'term' },
        cardB: { text: itemForm.cardBText.trim(), cardKind: 'usage' },
      };
    } else {
      const options = [itemForm.optionA, itemForm.optionB, itemForm.optionC, itemForm.optionD].map((s) => s.trim()).filter(Boolean);
      payloadItem = {
        ...payloadItem,
        type: itemForm.wsType,
        questionText: itemForm.question.trim(),
        content: itemForm.question.trim(),
        options: itemForm.wsType === 'multiple_choice' ? options : undefined,
        correctOption: itemForm.wsType === 'multiple_choice' ? itemForm.correctOption : undefined,
        isTrueStatement: itemForm.wsType === 'true_false' ? itemForm.isTrueStatement : undefined,
        fillAnswers: itemForm.wsType === 'fill_in_blank' ? itemForm.fillAnswers.split('|').map((s) => s.trim()).filter(Boolean) : undefined,
        wordBank: itemForm.wsType === 'fill_in_blank' ? itemForm.wordBank.split('|').map((s) => s.trim()).filter(Boolean) : undefined,
        orderingItems: itemForm.wsType === 'ordering' ? itemForm.stepsText.split('\n').map((s) => s.trim()).filter(Boolean) : undefined,
        practiceSteps: itemForm.wsType === 'practice_task' ? itemForm.stepsText.split('\n').map((s) => s.trim()).filter(Boolean) : undefined,
        ...(isWorksheetMatching ? { matchingPairs: pairs } : {}),
        teacherAnswerKey: isWorksheetMatching && JSON.stringify(pairs) !== JSON.stringify(normalizeMatchingPairs(editingItem?.item?.matchingPairs ?? editingItem?.item?.pairs ?? editingItem?.item))
          ? pairs.map((_, i) => `${i + 1}-${String.fromCharCode(97 + i)}`).join(' | ')
          : itemForm.teacherAnswerKey.trim(),
      };
    }

    try {
      if (editingItem) {
        await LibraryService.updateBankItem({
          bankKey: editingItem.bankKey,
          bucket: editingItem.bucket,
          itemId: String(editingItem.item?.id),
          item: payloadItem,
        });
        setStatusMsg({ type: 'success', text: 'Đã cập nhật câu hỏi trong kho (0 lượt gọi AI).' });
      } else {
        const res = await LibraryService.addBankItems({
          grade: itemForm.grade,
          lessonTitle: itemForm.lessonTitle.trim(),
          bucket: b,
          items: [payloadItem],
        });
        if (res.skippedDuplicate > 0 && res.added === 0) {
          setStatusMsg({ type: 'info', text: 'Câu hỏi này đã tồn tại trong kho (đã chống trùng lặp).' });
        } else {
          setStatusMsg({ type: 'success', text: `Đã lưu ${res.added} mục mới vào kho học liệu (0 lượt gọi AI).` });
        }
      }
      setItemModalOpen(false);
      await loadAll();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Không thể lưu câu hỏi.' });
    }
  };

  const handleDeleteBankItem = async (entry: FlattenedBankItem) => {
    setConfirmDeleteItemKey(null);
    try {
      await LibraryService.deleteBankItem(entry.bankKey, String(entry.item?.id));
      setStatusMsg({ type: 'success', text: 'Đã xóa câu hỏi khỏi kho.' });
      await loadAll();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Không thể xóa câu hỏi.' });
    }
  };

  const handleDownloadExcelTemplate = () => {
    const wb = buildLibraryExcelTemplateWorkbook();
    XLSX.writeFile(wb, 'Mau_Nhap_Kho_Hoc_Lieu_TinHoc.xlsx');
    setStatusMsg({ type: 'success', text: 'Đã tải mẫu Excel chuẩn gồm đầy đủ các sheet 4 khung và các dạng câu hỏi.' });
  };

  const handleDownloadJsonTemplate = () => {
    const content = buildLibraryJsonTemplate();
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Mau_Nhap_Kho_Hoc_Lieu_ChatGPT.json';
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg({ type: 'success', text: 'Đã tải mẫu JSON chuẩn (có thể gửi cho ChatGPT xuất đúng cấu trúc).' });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.name.toLowerCase().endsWith('.json')) {
        const text = await file.text();
        setJsonPasteText(text);
        setImportPreview(parseLibraryJsonText(text, currentGrade, currentLesson));
      } else {
        const buf = await file.arrayBuffer();
        setImportPreview(parseLibraryExcelArrayBuffer(buf));
      }
      setStatusMsg({ type: 'info', text: `Đã phân tích tệp "${file.name}". Vui lòng kiểm tra bản xem trước bên dưới rồi xác nhận nhập.` });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Không thể đọc tệp nhập.' });
    }
  };

  const handleParsePastedJson = () => {
    if (!jsonPasteText.trim()) {
      setStatusMsg({ type: 'error', text: 'Vui lòng dán nội dung JSON trước khi kiểm tra.' });
      return;
    }
    setImportPreview(parseLibraryJsonText(jsonPasteText, currentGrade, currentLesson));
  };

  const handleConfirmImport = async () => {
    if (!importPreview || importPreview.totalValid === 0) return;
    setImporting(true);
    try {
      const res = await LibraryService.commitImport({
        materials: importPreview.materials,
        items: importPreview.items,
        confirmMaterials: confirmImportedMaterials,
      });
      setStatusMsg({
        type: 'success',
        text: `Đã nhập thành công: ${res.materialsAdded} tài liệu 4 khung, ${res.bankItemsAdded} câu hỏi mới (bỏ qua ${res.bankItemsSkippedDuplicate} mục trùng, 0 lượt gọi AI).`,
      });
      setImportPreview(null);
      setJsonPasteText('');
      await loadAll();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Lỗi khi lưu dữ liệu nhập vào kho.' });
    } finally {
      setImporting(false);
    }
  };

  const handleExportLibraryExcel = () => {
    const wb = exportLibraryToExcelWorkbook(materials, bankEntries);
    XLSX.writeFile(wb, `Kho_Hoc_Lieu_TinHoc_${new Date().toISOString().slice(0, 10)}.xlsx`);
    setStatusMsg({ type: 'success', text: 'Đã xuất toàn bộ kho học liệu ra tệp Excel (.xlsx).' });
  };

  const handleExportBackupJson = async () => {
    try {
      const backup = await LibraryService.exportBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Sao_Luu_Kho_Hoc_Lieu_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg({ type: 'success', text: 'Đã tải bản sao lưu JSON (chỉ gồm học liệu & câu hỏi, không ảnh hưởng bài nộp học sinh).' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Không thể sao lưu.' });
    }
  };

  const handleRestoreBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const res = await LibraryService.restoreBackup(parsed);
      setStatusMsg({
        type: 'success',
        text: `Khôi phục an toàn: thêm ${res.materialsAdded} tài liệu, gộp ${res.materialsMerged}, thêm ${res.bankItemsAdded} câu hỏi (bỏ qua ${res.bankItemsSkippedDuplicate} trùng). Dữ liệu bài nộp cũ được giữ nguyên.`,
      });
      await loadAll();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Tệp sao lưu không hợp lệ.' });
    }
  };

  const handleSyncCloud = async () => {
    setLoading(true);
    try {
      const res = await LibraryService.syncAllToCloud();
      const hasFail = res.materialsFailed > 0 || res.bankEntriesFailed > 0;
      setPendingSyncCount(LibraryService.getPendingCloudSyncCount());
      setStatusMsg({
        type: hasFail ? 'error' : 'success',
        text: hasFail
          ? `Đồng bộ chưa hoàn tất: ${res.materialsSynced} tài liệu & ${res.bankShardsSynced} gói câu hỏi thành công; lỗi ${res.materialsFailed} tài liệu / ${res.bankEntriesFailed} nhóm (${res.errors[0] || 'vui lòng thử lại'}).`
          : `Đã đồng bộ Cloud Firestore: ${res.materialsSynced} tài liệu 4 khung và ${res.bankShardsSynced} gói ngân hàng câu hỏi.`,
      });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Không thể đồng bộ Cloud Firestore.' });
    } finally {
      setLoading(false);
    }
  };

  const handleRecoverCloud = async () => {
    setLoading(true);
    try {
      const res = await LibraryService.recoverAllFromCloud();
      setStatusMsg({
        type: 'success',
        text: `Đã khôi phục từ Cloud Firestore: +${res.materialsAdded} tài liệu, +${res.bankItemsAdded} câu hỏi mới.`,
      });
      await loadAll();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.message || 'Không thể khôi phục từ Cloud Firestore.' });
    } finally {
      setLoading(false);
    }
  };

  const totalBankCount = Object.values(bucketCounts).reduce((a, b) => a + b, 0);
  const confirmedMatCount = materials.filter((m) => m.analysis?.isConfirmedByTeacher).length;

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-2xl bg-amber-50 text-amber-600 border border-amber-200">
              <FolderOpen className="w-5 h-5" />
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Kho học liệu dùng lâu dài
            </h1>
            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-black">
              Hoạt động không cần Gemini AI
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500">
            Phân tích một lần, lưu trữ bền vững và tái sử dụng cho 10 trò chơi & phiếu học tập. Luôn sẵn sàng ngay cả khi Gemini quá tải hoặc hết hạn mức.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2.5 shrink-0">
          <div className="px-3.5 py-2.5 rounded-2xl bg-indigo-50/70 border border-indigo-100 text-center">
            <p className="text-[10px] font-bold uppercase tracking-wide text-indigo-600">Tài liệu 4 khung</p>
            <p className="text-lg font-black text-indigo-950">{materials.length}</p>
            <p className="text-[10px] text-indigo-700">{confirmedMatCount} đã xác nhận</p>
          </div>
          <div className="px-3.5 py-2.5 rounded-2xl bg-teal-50/70 border border-teal-100 text-center">
            <p className="text-[10px] font-bold uppercase tracking-wide text-teal-600">Ngân hàng câu hỏi</p>
            <p className="text-lg font-black text-teal-950">{totalBankCount}</p>
            <p className="text-[10px] text-teal-700">Không giới hạn 10 câu</p>
          </div>
          <div className="px-3.5 py-2.5 rounded-2xl bg-emerald-50/70 border border-emerald-100 text-center">
            <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-600">Chi phí API</p>
            <p className="text-lg font-black text-emerald-950">0 AI</p>
            <p className="text-[10px] text-emerald-700">Chế độ mặc định</p>
          </div>
        </div>
      </div>

      {/* Honest Data Source / Error / Pending Sync Banners */}
      {(() => {
        const cloudErr = matSourceStatus?.cloudError || bankSourceStatus?.cloudError;
        const serverErr = matSourceStatus?.serverError || bankSourceStatus?.serverError;
        const isPartialCloud =
          (matSourceStatus?.partialFromCloudOnly || bankSourceStatus?.partialFromCloudOnly) &&
          !cloudErr;
        return (
          <div className="space-y-2">
            {(cloudErr || serverErr) && (
              <div className="p-3 rounded-2xl border border-amber-300 bg-amber-50 text-amber-950 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5">
                  {cloudErr && (
                    <p className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      <span>Cloud Firestore: {cloudErr}</span>
                    </p>
                  )}
                  {serverErr && (
                    <p className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                      <span>Máy chủ: {serverErr}</span>
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={loadAll}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-600 text-white text-[11px] font-bold hover:bg-amber-700 cursor-pointer shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Tải lại
                </button>
              </div>
            )}

            {isPartialCloud && (
              <div className="p-3 rounded-2xl border border-sky-200 bg-sky-50 text-sky-900 text-xs font-semibold flex items-center justify-between gap-2">
                <span>
                  Máy chủ vừa khởi động lại (tạm trống). Hệ thống đã tự tải học liệu bền vững trực tiếp từ Cloud Firestore (0 lượt gọi AI).
                </span>
              </div>
            )}

            {pendingSyncCount > 0 && (
              <div className="p-3 rounded-2xl border border-rose-200 bg-rose-50 text-rose-900 text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <CloudUpload className="w-4 h-4 text-rose-600 shrink-0" />
                  Đang có <b>{pendingSyncCount}</b> học liệu / gói câu hỏi chưa đồng bộ lên Cloud Firestore.
                </span>
                <button
                  type="button"
                  disabled={retryingSync}
                  onClick={handleRetryPendingSync}
                  className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-[11px] font-bold hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
                >
                  {retryingSync ? 'Đang đồng bộ...' : 'Thử đồng bộ lại (0 AI)'}
                </button>
              </div>
            )}
          </div>
        );
      })()}

      {/* Status banner */}
      {statusMsg && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-3 ${
            statusMsg.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : statusMsg.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-sky-50 border-sky-200 text-sky-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {statusMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{statusMsg.text}</span>
          </div>
          <button type="button" onClick={() => setStatusMsg(null)} className="text-xs font-bold hover:underline cursor-pointer">
            Đóng
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'materials' as LibraryTab, label: 'Tài liệu 4 khung', icon: BookOpen },
          { id: 'bank' as LibraryTab, label: 'Ngân hàng câu hỏi', icon: Database },
          { id: 'import' as LibraryTab, label: 'Nhập Excel / JSON / ChatGPT', icon: Upload },
          { id: 'backup' as LibraryTab, label: 'Xuất & Sao lưu', icon: Download },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-bold border transition-all cursor-pointer ${
                active
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}

        <div className="ml-auto flex flex-wrap gap-2">
          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-2xl text-xs font-bold border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
            title="Làm mới dữ liệu từ Máy chủ + Cloud Firestore"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Làm mới
          </button>
          <button
            type="button"
            onClick={handleOpenRecoveryScan}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-2xl text-xs font-bold border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
          >
            <CloudDownload className="w-4 h-4" /> Khôi phục học liệu đã tạo
          </button>
        </div>
      </div>

      {/* Filters bar for Tab 1 & 2 */}
      {(activeTab === 'materials' || activeTab === 'bank') && (
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <select
            value={gradeFilter}
            onChange={(e) => { setGradeFilter(e.target.value); setLessonFilter('all'); }}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-slate-50"
          >
            <option value="all">Tất cả khối (3, 4, 5)</option>
            {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>

          {activeTab === 'materials' ? (
            <select
              value={bookFilter}
              onChange={(e) => setBookFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-slate-50"
            >
              <option value="all">Tất cả bộ sách</option>
              {BOOK_SERIES_LIST.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          ) : (
            <select
              value={bucketFilter}
              onChange={(e) => setBucketFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-slate-50"
            >
              <option value="all">Tất cả dạng câu hỏi</option>
              {BUCKET_OPTIONS.map((b) => (
                <option key={b} value={b}>{BUCKET_LABELS[b]} ({bucketCounts[b] || 0})</option>
              ))}
            </select>
          )}

          <select
            value={lessonFilter}
            onChange={(e) => setLessonFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-slate-50"
          >
            <option value="all">Tất cả bài học</option>
            {lessonsForGrade.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>

          {activeTab === 'bank' ? (
            <select
              value={reviewFilter}
              onChange={(e) => setReviewFilter(e.target.value as 'all' | LibraryReviewStatus)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-slate-50"
            >
              <option value="all">Tất cả trạng thái duyệt</option>
              <option value="approved">Đã duyệt</option>
              <option value="draft">Dự thảo (AI tạo)</option>
              <option value="needs_review">Chờ kiểm tra nguồn</option>
            </select>
          ) : (
            <button
              type="button"
              onClick={openCreateMaterial}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm 4 khung thủ công</span>
            </button>
          )}

          <div className="relative flex items-center gap-1.5">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Tìm kiếm từ khóa..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-200"
            />
          </div>

          {activeTab === 'bank' && (
            <>
              <select
                value={cogFilter}
                onChange={(e) => setCogFilter(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-slate-50"
              >
                <option value="all">Tất cả độ khó</option>
                {COGNITIVE_LEVELS.map((lv) => <option key={lv} value={lv}>{lv}</option>)}
              </select>
              {availableVersions.length > 0 && (
                <select
                  value={versionFilter}
                  onChange={(e) => setVersionFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-slate-50"
                >
                  <option value="all">Tất cả phiên bản tài liệu</option>
                  {availableVersions.map((v) => <option key={v} value={v}>Phiên bản: {v}</option>)}
                </select>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 1: MATERIALS */}
      {activeTab === 'materials' && (
        <div className="space-y-3">
          {loading ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-slate-500 text-sm flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Đang tải tài liệu...
            </div>
          ) : filteredMaterials.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-2">
              <p className="text-sm font-bold text-slate-700">Chưa có tài liệu 4 khung nào khớp bộ lọc</p>
              <p className="text-xs text-slate-500">
                Thầy/Cô có thể thêm thủ công, nhập từ Excel/JSON (ChatGPT), hoặc phân tích 1 lần từ Xưởng trò chơi / Phiếu học tập để lưu dùng lâu dài.
              </p>
              <button
                type="button"
                onClick={openCreateMaterial}
                className="inline-flex items-center gap-1.5 mt-2 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer"
              >
                <Plus className="w-4 h-4" /> Thêm tài liệu 4 khung đầu tiên
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {filteredMaterials.map((mat) => {
                const kCount = mat.analysis?.coreKnowledge?.length || 0;
                const yCount = mat.analysis?.learningOutcomes?.length || 0;
                const cCount = mat.analysis?.questionThemes?.length || 0;
                const confirmed = Boolean(mat.analysis?.isConfirmedByTeacher);
                const book = String(mat.bookSeries || mat.analysis?.detectedBookSeries || 'Chưa gắn bộ sách');
                return (
                  <div key={mat.id} className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-black">{mat.grade}</span>
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">{book}</span>
                          <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 text-[10px] font-bold">
                            {mat.documentVersion || mat.analysis?.analysisVersion || 'v1'}
                          </span>
                          {confirmed ? (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black">
                              Đã xác nhận
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-black">
                              Chưa xác nhận
                            </span>
                          )}
                        </div>
                        <h3 className="text-sm font-black text-slate-900 truncate">{mat.lessonTitle}</h3>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditMaterial(mat)}
                          className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
                          title="Chỉnh sửa 4 khung"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {confirmDeleteMaterialId === mat.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteMaterial(mat)}
                              className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-bold cursor-pointer hover:bg-rose-700"
                            >
                              Xóa
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteMaterialId(null)}
                              className="px-2 py-1 rounded-lg bg-slate-100 text-slate-600 text-[10px] font-bold cursor-pointer hover:bg-slate-200"
                            >
                              Hủy
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteMaterialId(mat.id)}
                            className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-500 cursor-pointer"
                            title="Xóa tài liệu"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-slate-600 line-clamp-2">{mat.analysis?.rawSummary || 'Chưa có tóm tắt'}</p>

                    <div className="grid grid-cols-3 gap-2 text-[11px] font-semibold">
                      <div className="px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-100">Kiến thức: <b>{kCount}</b></div>
                      <div className="px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-100">YCCĐ: <b>{yCount}</b></div>
                      <div className="px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-100">Chủ đề hỏi: <b>{cCount}</b></div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onUseMaterialInModule(mat.grade, mat.lessonTitle, 'games')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold cursor-pointer"
                      >
                        <Gamepad2 className="w-3.5 h-3.5" /> Dùng cho Trò chơi
                      </button>
                      <button
                        type="button"
                        onClick={() => onUseMaterialInModule(mat.grade, mat.lessonTitle, 'worksheet')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 text-xs font-bold cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" /> Dùng cho Phiếu
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: QUESTION BANK */}
      {activeTab === 'bank' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-slate-600">
              Hiển thị <b>{filteredBankItems.length}</b> mục câu hỏi (không giới hạn cố định 10 câu, tự chống trùng lặp)
            </p>
            <button
              type="button"
              onClick={() => openCreateItem(bucketFilter !== 'all' ? (bucketFilter as LibraryQuestionBucket) : 'questions')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Thêm câu hỏi thủ công
            </button>
          </div>

          {filteredBankItems.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-2">
              <p className="text-sm font-bold text-slate-700">Chưa có câu hỏi nào trong ngân hàng khớp bộ lọc</p>
              <p className="text-xs text-slate-500">Bổ sung câu hỏi thủ công hoặc nhập hàng loạt từ Excel / JSON (ChatGPT) ở tab bên cạnh.</p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="p-3 font-black">Khối / Bài học</th>
                    <th className="p-3 font-black">Dạng cấu trúc</th>
                    <th className="p-3 font-black">Nội dung & đáp án</th>
                    <th className="p-3 font-black">Độ khó</th>
                    <th className="p-3 font-black">Nguồn</th>
                    <th className="p-3 font-black text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredBankItems.map((entry, idx) => {
                    const summary = summarizeBankItem(entry.bucket, entry.item);
                    return (
                      <tr key={`${entry.bankKey}-${entry.item?.id || idx}`} className="hover:bg-slate-50/70">
                        <td className="p-3 align-top whitespace-nowrap">
                          <span className="inline-block px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-black text-[10px] mr-1">{entry.grade}</span>
                          <div className="font-bold text-slate-800 max-w-[180px] truncate" title={entry.lessonTitle}>{entry.lessonTitle}</div>
                        </td>
                        <td className="p-3 align-top whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-[10px]">
                            {BUCKET_LABELS[entry.bucket].split('(')[0].trim()}
                          </span>
                        </td>
                        <td className="p-3 align-top max-w-md">
                          <p className="font-bold text-slate-900">{summary.title}</p>
                          {summary.subtitle && <p className="text-[11px] text-slate-500 mt-0.5">{summary.subtitle}</p>}
                          {summary.answer && <p className="text-[11px] text-emerald-700 font-semibold mt-0.5">{summary.answer}</p>}
                        </td>
                        <td className="p-3 align-top whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 font-bold text-[10px]">
                            {entry.item?.cognitiveLevel || 'Nhận biết'}
                          </span>
                        </td>
                        <td className="p-3 align-top whitespace-nowrap text-[11px] text-slate-500 space-y-1">
                          <div>
                            {entry.item?.origin === 'teacher_manual'
                              ? 'GV nhập'
                              : entry.item?.origin === 'import_excel'
                              ? 'Excel'
                              : entry.item?.origin === 'import_json'
                              ? 'JSON'
                              : entry.item?.origin === 'recovered'
                              ? 'Khôi phục'
                              : entry.item?.origin === 'ai_cross_seed'
                              ? 'Từ phiếu AI'
                              : 'AI / Kho'}
                          </div>
                          <div>
                            {entry.reviewStatus === 'approved' ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[10px]">
                                Đã duyệt
                              </span>
                            ) : entry.reviewStatus === 'needs_review' ? (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-bold text-[10px]">
                                Chờ kiểm tra
                              </span>
                            ) : (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 font-bold text-[10px]">
                                Dự thảo
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-3 align-top text-right whitespace-nowrap">
                          {entry.reviewStatus !== 'approved' && (
                            <button
                              type="button"
                              onClick={() => handleApproveItem(entry)}
                              className="p-1.5 rounded-lg hover:bg-emerald-50 text-emerald-700 cursor-pointer"
                              title="Duyệt câu hỏi này"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditItem(entry)}
                            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                            title="Sửa"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {confirmDeleteItemKey === `${entry.bankKey}:${entry.item?.id}` ? (
                            <span className="inline-flex items-center gap-1 ml-1">
                              <button
                                type="button"
                                onClick={() => handleDeleteBankItem(entry)}
                                className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-bold cursor-pointer hover:bg-rose-700"
                              >
                                Xóa
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteItemKey(null)}
                                className="px-2 py-1 rounded-lg bg-slate-100 text-slate-600 text-[10px] font-bold cursor-pointer hover:bg-slate-200"
                              >
                                Hủy
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteItemKey(`${entry.bankKey}:${entry.item?.id}`)}
                              className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600 cursor-pointer"
                              title="Xóa"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: IMPORT */}
      {activeTab === 'import' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-base font-black text-slate-900">Nhập học liệu từ Excel, JSON hoặc ChatGPT</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Hỗ trợ đầy đủ: 4 khung, Trắc nghiệm, Đúng/Sai, Điền khuyết, Nối cột, Sắp xếp, Ô chữ, Lật thẻ, Thực hành &amp; Đáp án/Lời giải. Luôn kiểm tra xem trước trước khi lưu.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleDownloadExcelTemplate}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4" /> Tải mẫu Excel (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={handleDownloadJsonTemplate}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold cursor-pointer"
                >
                  <FileJson className="w-4 h-4" /> Tải mẫu JSON
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <label className="flex flex-col items-center justify-center p-6 rounded-2xl border-2 border-dashed border-slate-300 hover:border-indigo-400 hover:bg-indigo-50/30 cursor-pointer text-center gap-2 transition-colors">
                <Upload className="w-6 h-6 text-indigo-600" />
                <span className="text-xs font-black text-slate-800">Chọn tệp Excel (.xlsx) hoặc JSON (.json)</span>
                <span className="text-[11px] text-slate-500">Không gọi Gemini AI · Xem trước trước khi nhập</span>
                <input type="file" accept=".xlsx,.xls,.json" onChange={handleImportFile} className="hidden" />
              </label>

              <div className="space-y-2">
                <textarea
                  value={jsonPasteText}
                  onChange={(e) => setJsonPasteText(e.target.value)}
                  rows={5}
                  placeholder='Dán trực tiếp JSON tạo từ ChatGPT theo cấu trúc mẫu vào đây...'
                  className="w-full p-3 rounded-2xl border border-slate-200 text-xs font-mono bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
                <button
                  type="button"
                  onClick={handleParsePastedJson}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer"
                >
                  Kiểm tra &amp; xem trước JSON
                </button>
              </div>
            </div>
          </div>

          {importPreview && (
            <div className="bg-white rounded-2xl border border-indigo-200 p-5 space-y-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-black text-slate-900">Bản xem trước dữ liệu nhập</h3>
                  <p className="text-xs text-slate-600">
                    Hợp lệ: <b className="text-emerald-700">{importPreview.totalValid}</b> ({importPreview.materials.length} tài liệu 4 khung, {importPreview.items.length} mục câu hỏi) · Lỗi: <b className="text-rose-700">{importPreview.totalInvalid}</b>
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmImportedMaterials}
                    onChange={(e) => setConfirmImportedMaterials(e.target.checked)}
                  />
                  Đánh dấu tài liệu 4 khung là đã xác nhận
                </label>
              </div>

              {importPreview.invalidRows.length > 0 && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-1 max-h-40 overflow-y-auto">
                  <p className="font-black">Các dòng có lỗi (sẽ không được nhập):</p>
                  {importPreview.invalidRows.map((row, idx) => (
                    <p key={idx}>• {row.source} (dòng {row.row}): {row.errors.join(' ')}</p>
                  ))}
                </div>
              )}

              {importPreview.totalValid > 0 && (
                <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 text-xs">
                  {importPreview.materials.map((m, idx) => (
                    <div key={`m-${idx}`} className="p-2.5 flex items-center justify-between gap-2">
                      <span><b>[4 khung]</b> {m.grade} – {m.lessonTitle} ({m.bookSeries})</span>
                      <span className="text-emerald-700 font-bold">Hợp lệ</span>
                    </div>
                  ))}
                  {importPreview.items.slice(0, 60).map((it, idx) => (
                    <div key={`i-${idx}`} className="p-2.5 flex items-center justify-between gap-2">
                      <span className="truncate"><b>[{BUCKET_LABELS[it.bucket].split('(')[0].trim()}]</b> {it.grade} – {it.lessonTitle}: {summarizeBankItem(it.bucket, it.item).title}</span>
                      <span className="text-emerald-700 font-bold shrink-0">Hợp lệ</span>
                    </div>
                  ))}
                  {importPreview.items.length > 60 && (
                    <div className="p-2.5 text-center text-slate-500">...và {importPreview.items.length - 60} mục hợp lệ khác</div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={importing || importPreview.totalValid === 0}
                  onClick={handleConfirmImport}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black cursor-pointer"
                >
                  {importing ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  Xác nhận nhập vào kho (0 lượt gọi AI)
                </button>
                <button
                  type="button"
                  onClick={() => setImportPreview(null)}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Hủy xem trước
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: EXPORT & BACKUP */}
      {activeTab === 'backup' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
            <h2 className="text-base font-black text-slate-900">Xuất &amp; Sao lưu cục bộ</h2>
            <p className="text-xs text-slate-500">
              Bản sao lưu chỉ chứa <b>tài liệu 4 khung</b> và <b>ngân hàng câu hỏi</b>. Khôi phục theo chế độ gộp an toàn, <b>không bao giờ xóa hoặc ghi đè bài nộp học sinh</b>.
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleExportLibraryExcel}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" /> Xuất toàn bộ ra Excel
              </button>
              <button
                type="button"
                onClick={handleExportBackupJson}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
              >
                <Download className="w-4 h-4" /> Sao lưu JSON
              </button>
              <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-bold cursor-pointer">
                <Upload className="w-4 h-4" /> Khôi phục từ JSON
                <input type="file" accept=".json" onChange={handleRestoreBackupFile} className="hidden" />
              </label>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-teal-600" />
              <h2 className="text-base font-black text-slate-900">Đồng bộ Cloud Firestore</h2>
            </div>
            <p className="text-xs text-slate-500">
              Lưu trữ bền vững tài liệu 4 khung và ngân hàng câu hỏi (chia mảnh an toàn dưới giới hạn 1MB/doc) trên Cloud Firestore chỉ dành cho giáo viên chủ sở hữu.
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleSyncCloud}
                disabled={loading}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                <CloudUpload className="w-4 h-4" /> Đồng bộ lên Firestore
              </button>
              <button
                type="button"
                onClick={handleRecoverCloud}
                disabled={loading}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-900 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                <CloudDownload className="w-4 h-4" /> Khôi phục từ Firestore
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: CREATE / EDIT 4-FRAME MATERIAL */}
      {matModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <form onSubmit={handleSaveMaterial} className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-slate-900">
                {editingMaterial ? 'Chỉnh sửa tài liệu 4 khung' : 'Thêm tài liệu 4 khung thủ công (0 AI)'}
              </h3>
              <button type="button" onClick={() => setMatModalOpen(false)} className="p-1.5 rounded-xl hover:bg-slate-100 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Khối lớp</label>
                <select value={matForm.grade} onChange={(e) => setMatForm({ ...matForm, grade: e.target.value as GradeLevel })} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs">
                  {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Bộ sách</label>
                <select value={matForm.bookSeries} onChange={(e) => setMatForm({ ...matForm, bookSeries: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs">
                  {BOOK_SERIES_LIST.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Phiên bản</label>
                <input value={matForm.documentVersion} onChange={(e) => setMatForm({ ...matForm, documentVersion: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Tên bài học</label>
              <input value={matForm.lessonTitle} onChange={(e) => setMatForm({ ...matForm, lessonTitle: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Khung 1: Kiến thức trọng tâm (mỗi ý 1 dòng)</label>
              <textarea value={matForm.coreKnowledgeText} onChange={(e) => setMatForm({ ...matForm, coreKnowledgeText: e.target.value })} rows={3} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Khung 2: Yêu cầu cần đạt (mỗi ý 1 dòng)</label>
              <textarea value={matForm.learningOutcomesText} onChange={(e) => setMatForm({ ...matForm, learningOutcomesText: e.target.value })} rows={3} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Khung 3: Nội dung có thể hỏi (mỗi ý 1 dòng)</label>
              <textarea value={matForm.questionThemesText} onChange={(e) => setMatForm({ ...matForm, questionThemesText: e.target.value })} rows={3} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Khung 4: Tóm tắt ngắn gọn</label>
              <textarea value={matForm.rawSummary} onChange={(e) => setMatForm({ ...matForm, rawSummary: e.target.value })} rows={2} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input type="checkbox" checked={matForm.confirmNow} onChange={(e) => setMatForm({ ...matForm, confirmNow: e.target.checked })} />
              Xác nhận nội dung đúng bài học để sử dụng ngay
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setMatModalOpen(false)} className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold cursor-pointer">Hủy</button>
              <button type="submit" className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer">
                <Save className="w-4 h-4" /> Lưu tài liệu
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: CREATE / EDIT QUESTION BANK ITEM */}
      {itemModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <form onSubmit={handleSaveItem} className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-slate-900">
                {editingItem ? 'Chỉnh sửa câu hỏi' : 'Thêm câu hỏi thủ công (0 AI)'}
              </h3>
              <button type="button" onClick={() => setItemModalOpen(false)} className="p-1.5 rounded-xl hover:bg-slate-100 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Khối</label>
                <select value={itemForm.grade} disabled={Boolean(editingItem)} onChange={(e) => setItemForm({ ...itemForm, grade: e.target.value as GradeLevel })} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs">
                  {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Dạng dữ liệu</label>
                <select value={itemForm.bucket} disabled={Boolean(editingItem)} onChange={(e) => setItemForm({ ...itemForm, bucket: e.target.value as LibraryQuestionBucket })} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs">
                  {BUCKET_OPTIONS.map((b) => <option key={b} value={b}>{BUCKET_LABELS[b]}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Độ khó</label>
                <select value={itemForm.cognitiveLevel} onChange={(e) => setItemForm({ ...itemForm, cognitiveLevel: e.target.value as any })} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs">
                  {COGNITIVE_LEVELS.map((lv) => <option key={lv} value={lv}>{lv}</option>)}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Bài học</label>
              <input value={itemForm.lessonTitle} disabled={Boolean(editingItem)} onChange={(e) => setItemForm({ ...itemForm, lessonTitle: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
            </div>

            {itemForm.bucket === 'worksheetExercises' && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Dạng bài tập phiếu</label>
                <select value={itemForm.wsType} disabled={Boolean(editingItem)} onChange={(e) => setItemForm({ ...itemForm, wsType: e.target.value as WorksheetExercise['type'] })} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs">
                  {(['multiple_choice', 'true_false', 'fill_in_blank', 'matching', 'ordering', 'short_answer', 'practice_task', 'reflection'] as WorksheetExercise['type'][]).map((t) => (
                    <option key={t} value={t}>{WORKSHEET_TYPE_LABELS[t]}</option>
                  ))}
                </select>
              </div>
            )}

            {(itemForm.bucket === 'questions' || itemForm.bucket === 'sequenceItems' || itemForm.bucket === 'worksheetExercises') && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Nội dung câu hỏi / yêu cầu</label>
                <textarea value={itemForm.question} onChange={(e) => setItemForm({ ...itemForm, question: e.target.value })} rows={2} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
              </div>
            )}

            {(itemForm.bucket === 'questions' || (itemForm.bucket === 'worksheetExercises' && itemForm.wsType === 'multiple_choice')) && (
              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input value={itemForm.optionA} onChange={(e) => setItemForm({ ...itemForm, optionA: e.target.value })} placeholder="Phương án A" className="px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
                  <input value={itemForm.optionB} onChange={(e) => setItemForm({ ...itemForm, optionB: e.target.value })} placeholder="Phương án B" className="px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
                  <input value={itemForm.optionC} onChange={(e) => setItemForm({ ...itemForm, optionC: e.target.value })} placeholder="Phương án C" className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
                  <input value={itemForm.optionD} onChange={(e) => setItemForm({ ...itemForm, optionD: e.target.value })} placeholder="Phương án D" className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
                </div>
                <select value={itemForm.correctOption} onChange={(e) => setItemForm({ ...itemForm, correctOption: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 text-xs">
                  <option value="A">Đáp án đúng: A</option>
                  <option value="B">Đáp án đúng: B</option>
                  <option value="C">Đáp án đúng: C</option>
                  <option value="D">Đáp án đúng: D</option>
                </select>
              </div>
            )}

            {itemForm.bucket === 'worksheetExercises' && itemForm.wsType === 'true_false' && (
              <select value={itemForm.isTrueStatement ? 'true' : 'false'} onChange={(e) => setItemForm({ ...itemForm, isTrueStatement: e.target.value === 'true' })} className="px-3 py-2 rounded-xl border border-slate-200 text-xs">
                <option value="true">Nhận định: ĐÚNG</option>
                <option value="false">Nhận định: SAI</option>
              </select>
            )}

            {itemForm.bucket === 'worksheetExercises' && itemForm.wsType === 'fill_in_blank' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input value={itemForm.fillAnswers} onChange={(e) => setItemForm({ ...itemForm, fillAnswers: e.target.value })} placeholder="Đáp án điền (phân cách bởi |)" className="px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
                <input value={itemForm.wordBank} onChange={(e) => setItemForm({ ...itemForm, wordBank: e.target.value })} placeholder="Ngân hàng từ gợi ý (|)" className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
              </div>
            )}

            {itemForm.bucket === 'worksheetExercises' && itemForm.wsType === 'matching' && (
              <div className="space-y-2">
                <div className="font-bold text-xs text-slate-700">Cặp nối cột A – B (đáp án tương ứng)</div>
                {worksheetPairs.map(([left, right], i) => (
                  <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
                    <input aria-label={`Cột A cặp ${i + 1}`} required value={left} onChange={e => changeWorksheetPairs(worksheetPairs.map((p,j) => j === i ? [e.target.value, p[1]] : p))} placeholder={`Cột A – ${i + 1}`} className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
                    <input aria-label={`Cột B cặp ${i + 1}`} required value={right} onChange={e => changeWorksheetPairs(worksheetPairs.map((p,j) => j === i ? [p[0], e.target.value] : p))} placeholder={`Cột B – ${i + 1}`} className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
                    <button type="button" disabled={worksheetPairs.length <= 2} onClick={() => changeWorksheetPairs(worksheetPairs.filter((_,j) => j !== i))} aria-label={`Bỏ cặp ${i + 1}`} className="px-2 py-2 rounded-xl border text-xs disabled:opacity-40"><Trash2 className="w-4 h-4" /></button>
                  </div>
                ))}
                <button type="button" disabled={worksheetPairs.length >= 20} onClick={() => changeWorksheetPairs([...worksheetPairs, ['', '']])} className="inline-flex items-center gap-1 text-xs font-bold text-indigo-700"><Plus className="w-4 h-4" /> Thêm cặp nối</button>
                <p className="text-[11px] text-slate-500">Nếu sửa cặp nối, hãy kiểm tra lại đáp án rồi xác nhận duyệt trước khi dùng.</p>
              </div>
            )}

            {itemForm.bucket === 'matchingPairs' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input value={itemForm.leftText} onChange={(e) => setItemForm({ ...itemForm, leftText: e.target.value })} placeholder="Nội dung Cột A" className="px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
                <input value={itemForm.rightText} onChange={(e) => setItemForm({ ...itemForm, rightText: e.target.value })} placeholder="Nội dung Cột B tương ứng" className="px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
              </div>
            )}

            {(itemForm.bucket === 'sequenceItems' || (itemForm.bucket === 'worksheetExercises' && (itemForm.wsType === 'ordering' || itemForm.wsType === 'practice_task'))) && (
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Các bước theo đúng thứ tự (mỗi bước 1 dòng)</label>
                <textarea value={itemForm.stepsText} onChange={(e) => setItemForm({ ...itemForm, stepsText: e.target.value })} rows={4} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
              </div>
            )}

            {itemForm.bucket === 'crosswordItems' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input value={itemForm.displayAnswer} onChange={(e) => setItemForm({ ...itemForm, displayAnswer: e.target.value })} placeholder="Từ khóa (VD: RẼ NHÁNH)" className="px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
                <input value={itemForm.clue} onChange={(e) => setItemForm({ ...itemForm, clue: e.target.value })} placeholder="Gợi ý giải ô chữ" className="px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
              </div>
            )}

            {itemForm.bucket === 'memoryPairs' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input value={itemForm.cardAText} onChange={(e) => setItemForm({ ...itemForm, cardAText: e.target.value })} placeholder="Mặt A (Thuật ngữ / Khái niệm)" className="px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
                <input value={itemForm.cardBText} onChange={(e) => setItemForm({ ...itemForm, cardBText: e.target.value })} placeholder="Mặt B (Công dụng / Giải thích)" className="px-3 py-2 rounded-xl border border-slate-200 text-xs" required />
              </div>
            )}

            {itemForm.bucket === 'worksheetExercises' && (itemForm.wsType === 'short_answer' || itemForm.wsType === 'practice_task') && (
              <input value={itemForm.teacherAnswerKey} onChange={(e) => setItemForm({ ...itemForm, teacherAnswerKey: e.target.value })} placeholder="Đáp án mẫu / sản phẩm mong đợi" className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" />
            )}

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Lời giải thích</label>
              <textarea value={itemForm.explanation} onChange={(e) => setItemForm({ ...itemForm, explanation: e.target.value })} rows={2} className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input value={itemForm.knowledgeId} onChange={(e) => setItemForm({ ...itemForm, knowledgeId: e.target.value })} placeholder="Mã kiến thức (VD: K1)" className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
              <input value={itemForm.sourceCitation} onChange={(e) => setItemForm({ ...itemForm, sourceCitation: e.target.value })} placeholder="Nguồn minh chứng (VD: SGK Tin 5, tr.45)" className="px-3 py-2 rounded-xl border border-slate-200 text-xs" />
            </div>

            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50/60 border border-emerald-200 text-xs text-emerald-950 cursor-pointer">
              <input
                type="checkbox"
                checked={itemForm.approveNow}
                onChange={(e) => setItemForm({ ...itemForm, approveNow: e.target.checked })}
                className="mt-0.5 w-4 h-4 rounded text-emerald-600 cursor-pointer"
              />
              <span>
                <strong>Xác nhận duyệt câu hỏi này</strong> để cho phép dùng khi tạo phiếu học tập và trò chơi chính thức (bỏ chọn sẽ lưu ở trạng thái dự thảo, không tự động duyệt).
              </span>
            </label>

            {itemFormError && <div role="alert" className="text-xs font-bold text-rose-700">{itemFormError}</div>}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setItemModalOpen(false)} className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold cursor-pointer">Hủy</button>
              <button type="submit" className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer">
                <Save className="w-4 h-4" /> Lưu vào kho
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 6-Source Recovery Preview Modal (0 Gemini calls, merge-only) */}
      {recoveryOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-black text-slate-900">Khôi phục học liệu đã tạo (0 lượt gọi AI)</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Quét và gộp an toàn từ 6 nguồn. Không xóa dữ liệu cũ, không ghi đè bài đã duyệt và giữ nguyên bài nộp học sinh.
                </p>
              </div>
              <button
                type="button"
                onClick={() => { setRecoveryOpen(false); setRecoveryPreview(null); }}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {scanningRecovery ? (
              <div className="py-10 text-center text-sm text-slate-600 flex items-center justify-center gap-2">
                <Loader2 className="w-5 h-5 animate-spin text-emerald-600" />
                Đang quét Cloud Firestore, Máy chủ, tiến trình tạm dừng và phiếu/trò chơi đã tạo...
              </div>
            ) : recoveryPreview ? (
              <div className="space-y-4 text-xs">
                {recoveryPreview.sourceErrors.length > 0 && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-1">
                    <p className="font-bold">Lưu ý nguồn dữ liệu:</p>
                    {recoveryPreview.sourceErrors.map((e, i) => (
                      <p key={i}>• {e}</p>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-bold text-slate-500 uppercase">Cloud Firestore</p>
                    <p className="font-black text-slate-900">{recoveryPreview.sources.cloudMaterials} tài liệu / {recoveryPreview.sources.cloudBankItems} mục</p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-bold text-slate-500 uppercase">Máy chủ hiện tại</p>
                    <p className="font-black text-slate-900">{recoveryPreview.sources.serverMaterials} tài liệu / {recoveryPreview.sources.serverBankItems} mục</p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-bold text-slate-500 uppercase">Tiến trình phiếu dở</p>
                    <p className="font-black text-slate-900">{recoveryPreview.sources.pausedWorksheetJobs} tiến trình / {recoveryPreview.sources.pausedWorksheetItems} câu</p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-bold text-slate-500 uppercase">Tiến trình trò chơi dở</p>
                    <p className="font-black text-slate-900">{recoveryPreview.sources.pausedGameJobs} tiến trình / {recoveryPreview.sources.pausedGameItems} mục</p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-bold text-slate-500 uppercase">Bản chụp trình duyệt</p>
                    <p className="font-black text-slate-900">{recoveryPreview.sources.browserAnalysisSnapshots} bản phân tích</p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-[10px] font-bold text-slate-500 uppercase">Phiếu & Trò chơi cũ</p>
                    <p className="font-black text-slate-900">{recoveryPreview.sources.existingWorksheets} phiếu / {recoveryPreview.sources.existingGames} trò chơi</p>
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-black text-emerald-900 text-sm">
                      Tổng hợp sẵn sàng gộp: {recoveryPreview.materialsToMerge.length} tài liệu 4 khung & {recoveryPreview.totalNewOrUpdatedItems} câu hỏi/dữ liệu
                    </p>
                    {recoveryPreview.needsReviewCount > 0 && (
                      <p className="text-amber-800 font-semibold mt-0.5">
                        Có {recoveryPreview.needsReviewCount} mục thiếu thông tin nguồn gốc — sẽ được gắn nhãn “Chờ kiểm tra nguồn”.
                      </p>
                    )}
                  </div>
                </div>

                {recoveryPreview.byLesson.length > 0 && (
                  <div className="border border-slate-200 rounded-xl overflow-hidden max-h-48 overflow-y-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 border-b border-slate-200">
                        <tr>
                          <th className="p-2 font-bold">Khối / Bài học</th>
                          <th className="p-2 font-bold text-right">Số mục</th>
                          <th className="p-2 font-bold text-right">Chờ kiểm tra</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {recoveryPreview.byLesson.slice(0, 20).map((row, i) => (
                          <tr key={i}>
                            <td className="p-2 font-medium text-slate-800">{row.grade} — {row.lessonTitle}</td>
                            <td className="p-2 text-right font-bold">{row.count}</td>
                            <td className="p-2 text-right text-amber-700 font-semibold">{row.needsReview}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => { setRecoveryOpen(false); setRecoveryPreview(null); }}
                    className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold cursor-pointer"
                  >
                    Đóng
                  </button>
                  <button
                    type="button"
                    disabled={committingRecovery || (recoveryPreview.materialsToMerge.length === 0 && recoveryPreview.totalNewOrUpdatedItems === 0)}
                    onClick={handleCommitRecovery}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                  >
                    {committingRecovery ? <Loader2 className="w-4 h-4 animate-spin" /> : <CloudDownload className="w-4 h-4" />}
                    {committingRecovery ? 'Đang khôi phục & đồng bộ Cloud...' : 'Xác nhận gộp vào Kho & Cloud (0 AI)'}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
};
