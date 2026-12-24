export type GradeLevel = 'Lớp 3' | 'Lớp 4' | 'Lớp 5';

export type BookSeries = 'Kết nối tri thức' | 'Chân trời sáng tạo' | 'Cánh Diều' | 'Khác';

export type LessonDuration = '35 phút' | '2 tiết (70 phút)' | 'Tùy chỉnh';

export type ClassLevel = 'Cần hỗ trợ' | 'Trung bình' | 'Khá' | 'Không đồng đều';

export interface DeviceSetup {
  projector: boolean;
  teacherPc: boolean;
  studentPc: boolean;
  noPersonalDevice: boolean;
  hasInternet: boolean;
  noInternet: boolean;
}

export interface LessonPlanActivity {
  id: string;
  name: string;
  phase: 'Khởi động' | 'Khám phá' | 'Luyện tập' | 'Vận dụng';
  timeMinutes: number;
  teacherAction: string;
  studentAction: string;
  product: string;
  assessment: string;
  digitalCompetencyCode?: string;
  aiCompetency?: string;
}

export interface LessonPlan {
  id: string;
  grade: GradeLevel;
  title: string;
  bookSeries: BookSeries;
  duration: LessonDuration;
  studentCount: number;
  classLevel: ClassLevel;
  devices: DeviceSetup;
  sourceRestricted: boolean;
  objectives: {
    knowledge: string[];
    ictCompetence: string[];
    qualities: string[];
  };
  tools: {
    teacher: string[];
    student: string[];
  };
  activities: LessonPlanActivity[];
  notes?: string;
  createdAt: string;
}

export interface SlideItem {
  id: string;
  slideNumber: number;
  title: string;
  subtitle?: string;
  bulletPoints: string[];
  imagePrompt: string;
  interactiveActivity?: string;
  teacherNote?: string;
}

export interface PowerPointDeck {
  id: string;
  grade: GradeLevel;
  lessonTitle: string;
  style: 'Cute Education' | 'Computer Science' | 'Notebook' | 'Pastel' | 'Technology';
  slides: SlideItem[];
  createdAt: string;
}

export type GameType =
  | 'crossword'
  | 'fishing'
  | 'spin_wheel'
  | 'golden_bell'
  | 'speed_quiz'
  | 'car_racing'
  | 'rocket_race'
  | 'matching'
  | 'memory_card'
  | 'treasure_hunt';

export interface GameQuestion {
  id: string;
  question: string;
  options: string[];
  correctAnswerIndex: number;
  explanation: string;
  hint?: string;
  icon?: string;
  sourceCitation?: string; // Trích dẫn tài liệu nguồn (VD: SGK Tin học 3, trang 12 - Mục 1)
  cognitiveLevel?: 'Nhận biết' | 'Thông hiểu' | 'Vận dụng';
  learningOutcomeLink?: string; // Yêu cầu cần đạt tương ứng
  lessonTitle?: string;
  sourceMaterialId?: string;
  analysisVersion?: string;
  knowledgeId?: string;
  outcomeId?: string;
  themeId?: string;
  isExtension?: boolean;
}

export type MemoryCardPairType = 'term_usage' | 'concept_explanation' | 'image_label';

export interface MemoryCardSide {
  text: string;
  sublabel?: string;
  icon?: string;
  cardKind: 'term' | 'usage' | 'concept' | 'explanation' | 'image' | 'label';
}

export interface MemoryCardPair {
  id: string;
  pairType: MemoryCardPairType;
  cardA: MemoryCardSide;
  cardB: MemoryCardSide;
  explanation: string;
  hint?: string;
  sourceCitation?: string;
  cognitiveLevel?: 'Nhận biết' | 'Thông hiểu' | 'Vận dụng';
  learningOutcomeLink?: string;
  lessonTitle?: string;
  sourceMaterialId?: string;
  analysisVersion?: string;
  knowledgeId?: string;
  outcomeId?: string;
  themeId?: string;
  isExtension?: boolean;
}

export interface MatchingPair {
  id: string;
  leftText: string;
  leftIcon?: string;
  rightText: string;
  rightIcon?: string;
  explanation: string;
  hint?: string;
  sourceCitation?: string;
  cognitiveLevel?: 'Nhận biết' | 'Thông hiểu' | 'Vận dụng';
  learningOutcomeLink?: string;
  lessonTitle?: string;
  sourceMaterialId?: string;
  analysisVersion?: string;
  knowledgeId?: string;
  outcomeId?: string;
  themeId?: string;
  isExtension?: boolean;
}

export interface SequenceTask {
  id: string;
  prompt: string;
  steps: string[]; // Correct order (3-5 steps)
  icon?: string;
  explanation: string;
  hint?: string;
  sourceCitation?: string;
  cognitiveLevel?: 'Nhận biết' | 'Thông hiểu' | 'Vận dụng';
  learningOutcomeLink?: string;
  lessonTitle?: string;
  sourceMaterialId?: string;
  analysisVersion?: string;
  knowledgeId?: string;
  outcomeId?: string;
  themeId?: string;
  isExtension?: boolean;
}

export interface CrosswordEntry {
  id: string;
  answer: string; // Uppercase ASCII letters/digits without spaces for grid cells
  displayAnswer: string; // Original Vietnamese display text with accents
  clue: string;
  icon?: string;
  explanation: string;
  hint?: string;
  sourceCitation?: string;
  cognitiveLevel?: 'Nhận biết' | 'Thông hiểu' | 'Vận dụng';
  learningOutcomeLink?: string;
  lessonTitle?: string;
  sourceMaterialId?: string;
  analysisVersion?: string;
  knowledgeId?: string;
  outcomeId?: string;
  themeId?: string;
  isExtension?: boolean;
}

export interface GameItem {
  id: string;
  title: string;
  grade: GradeLevel;
  lessonTitle: string;
  gameType: GameType;
  difficulty: 'Dễ' | 'Vừa' | 'Thử thách';
  questions: GameQuestion[];
  memoryPairs?: MemoryCardPair[];
  matchingPairs?: MatchingPair[];
  sequenceItems?: SequenceTask[];
  crosswordItems?: CrosswordEntry[];
  timePerQuestionSeconds: number;
  createdAt: string;
  shareCode?: string;
  isPublished?: boolean;
  publishedAt?: string;
  sourceMaterialId?: string;
  analysisVersion?: string;
  requestedCount?: number;
  actualCount?: number;
  generationWarning?: string;
  qualityAuditReport?: ContentQualityAuditReport;
  cacheHit?: boolean;
  generationSource?: 'bank_cache' | 'gemini_incremental' | 'gemini' | 'library';
  durationMs?: number;
  modelUsed?: string;
}

export interface QuestionSnapshot {
  id: string;
  orderIndex?: number; // Immutable worksheet question position at submission
  title?: string;
  type?: string;
  prompt: string;
  options?: string[];
  correctOption?: string;
  isTrueStatement?: boolean;
  matchingPairs?: [string, string][];
  fillAnswers?: string[];
  wordBank?: string[];
  orderingItems?: string[];
  practiceSteps?: string[];
  rubric?: string;
  teacherAnswerKey?: string;
  explanation?: string;
  sourceCitation?: string;
  knowledgeCode?: string;
  knowledgeId?: string;
  outcomeId?: string;
  themeId?: string;
  cognitiveLevel?: string;
  illustrationSuggestion?: string;
  clue?: string;
  displayAnswer?: string;
  scoreValue?: number;
}

export interface StudentGameAnswerRecord {
  questionId: string;
  question: string;
  selectedAnswer: string;
  selectedOption?: number;
  correctAnswer: string;
  isCorrect: boolean;
  isPartial?: boolean;
  timeSeconds: number;
  itemType?: 'mcq' | 'true_false' | 'matching' | 'memory_card' | 'sequence' | 'crossword' | 'drag_drop';
  wrongAttempts?: string[];
  attemptCount?: number;
  explanation?: string;
  sourceCitation?: string;
  knowledgeId?: string;
  expectedSteps?: string[];
  studentSteps?: string[];
  clue?: string;
  hint?: string;
}

export interface StudentGameSession {
  id: string;
  gameId: string;
  gameTitle: string;
  grade: GradeLevel;
  lessonTitle: string;
  gameType: GameType;
  studentKey?: string;
  studentName: string;
  className: string;
  computerNumber: string;
  avatar?: string;
  score: number;
  correctCount: number;
  incorrectCount?: number;
  partialCount?: number;
  unansweredCount?: number;
  totalQuestions: number;
  totalMoves?: number;
  timeSpentSeconds: number;
  maxStreak: number;
  answers: StudentGameAnswerRecord[];
  questionSnapshots?: Record<string, QuestionSnapshot>;
  teacherComment?: string;
  questionNotes?: Record<string, string>;
  remediationCompleted?: boolean;
  remediationAt?: string;
  teacherReviewedAt?: string;
  playedAt: string;
  version?: string;
  idempotencyKey?: string;
  verifiedByServer?: boolean;
  sheetsSyncStatus?: 'pending' | 'synced' | 'error';
  sheetsSyncedAt?: string;
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: {
    A: string;
    B: string;
    C: string;
    D: string;
  };
  correctAnswer: 'A' | 'B' | 'C' | 'D';
  explanation: string;
  level: 'Nhận biết' | 'Thông hiểu' | 'Vận dụng';
  sourceCitation?: string;
}

export interface QuizAssessment {
  id: string;
  title: string;
  grade: GradeLevel;
  lessonTitle: string;
  questions: QuizQuestion[];
  qualityScore?: number;
  createdAt: string;
}

export interface WorksheetExercise {
  id: string;
  type:
    | 'multiple_choice'
    | 'fill_in_blank'
    | 'matching'
    | 'practice_task'
    | 'reflection'
    | 'true_false'
    | 'ordering'
    | 'short_answer';
  title: string;
  instruction: string; // Lời hướng dẫn làm bài (VD: "Khoanh tròn vào chữ cái trước đáp án đúng")
  questionText?: string; // Nội dung câu hỏi kiến thức cụ thể (BẮT BUỘC: câu hỏi bài học thật, không phải câu hướng dẫn)
  content: string; // Nội dung câu hỏi hoặc bài tập
  isValid?: boolean; // Cờ kiểm tra tính hợp lệ dữ liệu câu hỏi trước khi xuất bản
  validationErrors?: string[]; // Danh sách lỗi nếu questionText hoặc phương án bị thiếu/sai
  answerAreaLines: number;
  illustrationSuggestion?: string;
  teacherAnswerKey?: string;
  explanation?: string;
  rubric?: string;
  teacherRubric?: string;
  sourceCitation?: string; // Trích dẫn tài liệu nguồn (VD: SGK Tin học 3, trang 14 - Mục 2)
  cognitiveLevel?: 'Nhận biết' | 'Thông hiểu' | 'Vận dụng';
  learningOutcomeLink?: string; // Yêu cầu cần đạt
  // Interactive Liveworksheets data fields
  options?: string[];
  correctOption?: string; // 'A' | 'B' | 'C' | 'D'
  matchingPairs?: [string, string][]; // [left, right]
  columnALabel?: string; // Tên Cột A (VD: Khái niệm / Đối tượng)
  columnBLabel?: string; // Tên Cột B (VD: Ý nghĩa / Mô tả)
  wordBank?: string[];
  fillAnswers?: string[];
  practiceSteps?: string[];
  practiceTaskDetails?: {
    taskName: string;
    steps: string[];
    expectedProduct: string;
    rubric: string;
  };
  orderingItems?: string[]; // Cho dạng sắp xếp thứ tự
  isTrueStatement?: boolean; // Cho dạng đúng/sai
  scoreValue?: number; // Thang điểm cho câu hỏi
  isApproved?: boolean; // Trạng thái kiểm duyệt câu hỏi của giáo viên trước khi xuất bản
  knowledgeCode?: string; // Mã hoặc chủ đề kiến thức gắn với tài liệu nguồn
  lessonTitle?: string;
  sourceMaterialId?: string;
  analysisVersion?: string;
  knowledgeId?: string;
  outcomeId?: string;
  themeId?: string;
  isExtension?: boolean;
}

export interface WorksheetFormatDistribution {
  multiple_choice: number;
  true_false: number;
  fill_in_blank: number;
  matching: number;
  ordering: number;
  short_answer: number;
  practice_task: number;
}

export interface WorksheetCognitiveDistribution {
  recognition: number; // Mức 1: Nhận biết
  understanding: number; // Mức 2: Thông hiểu
  application: number; // Mức 3: Vận dụng
}

export interface Worksheet {
  id: string;
  shareCode?: string;
  schoolName: string;
  grade: GradeLevel;
  lessonTitle: string;
  studentType: 'Phiếu cá nhân' | 'Phiếu nhóm' | 'Phiếu thực hành' | 'Phiếu củng cố' | 'Phiếu vận dụng';
  exercises: WorksheetExercise[];
  bonusStarChallenge?: string;
  sourceMaterialId?: string;
  sourceMaterialName?: string;
  analysisVersion?: string;
  requestedCount?: number;
  actualCount?: number;
  generationWarning?: string;
  isApprovedByTeacher?: boolean; // Đã kiểm duyệt toàn bộ câu hỏi trước khi xuất bản
  isPublished?: boolean; // true: đang mở cho học sinh làm & nộp bài; false: tạm đóng
  publishedAt?: string;
  qualityAuditReport?: ContentQualityAuditReport;
  formatDistribution?: WorksheetFormatDistribution;
  cognitiveDistribution?: WorksheetCognitiveDistribution;
  cacheHit?: boolean;
  generationSource?: 'bank_cache' | 'gemini_incremental' | 'gemini' | 'library';
  durationMs?: number;
  modelUsed?: string;
  createdAt: string;
}

export interface ExerciseScoreItem {
  title: string;
  score: number;
  maxScore: number;
  isCorrect?: boolean;
  details?: string;
}

export interface DetailedExerciseResult {
  isCorrect?: boolean;
  isPartial?: boolean;
  status?: 'correct' | 'incorrect' | 'partial' | 'unanswered' | 'pending_manual' | 'insufficient_data';
  scoreEarned?: number;
  maxScore?: number;
  userAnswer?: string;
  correctAnswer?: string;
  details?: string;
  type?: string;
  explanation?: string;
  sourceCitation?: string;
  knowledgeCode?: string;
  knowledgeId?: string;
  wrongDetails?: string[];
  expectedItems?: string[];
  studentItems?: string[];
}

export interface StudentWorksheetSubmission {
  id: string;
  worksheetId: string;
  worksheetShareCode?: string;
  lessonTitle: string;
  grade: GradeLevel;
  studentKey?: string;
  studentName: string;
  className: string;
  computerNumber: string;
  submittedAt: string;
  answers: Record<string, string>; // exerciseId -> student answer
  exerciseScores?: Record<string, ExerciseScoreItem>;
  detailedResults?: Record<string, DetailedExerciseResult>;
  questionSnapshots?: Record<string, QuestionSnapshot>;
  bonusAnswer?: string;
  score?: number; // 0 - 10
  stars?: 1 | 2 | 3;
  teacherComment?: string;
  questionNotes?: Record<string, string>; // exerciseId -> teacher note for that question
  remediationCompleted?: boolean;
  remediationAt?: string;
  teacherReviewedAt?: string;
  status: 'Chờ chấm' | 'Chờ chấm thực hành' | 'Đã đánh giá';
  provisionalScore?: number; // Điểm trắc nghiệm tự động (tạm tính)
  autoGradedScore?: number;
  manualPendingCount?: number; // Số câu tự luận / thực hành chờ Thầy/Cô chấm
  officialScore?: number; // Điểm chính thức sau khi Thầy/Cô chấm hoàn tất
  timeSpentSeconds?: number;
  version?: string; // Phiên bản nội dung phiếu đã xuất bản (analysisVersion / publishedAt)
  correctCount?: number;
  incorrectCount?: number;
  partialCount?: number;
  unansweredCount?: number;
  rawAnswers?: Record<string, any>;
  idempotencyKey?: string;
  verifiedByServer?: boolean;
  sheetsSyncStatus?: 'pending' | 'synced' | 'error';
  sheetsSyncedAt?: string;
  sheetsSyncError?: string;
}

export type WorksheetSubmission = StudentWorksheetSubmission;
export type GameSession = StudentGameSession;

export interface SheetsSyncConfig {
  webAppUrl?: string;
  spreadsheetId?: string;
  spreadsheetUrl?: string;
  spreadsheetName?: string;
  lastSyncedAt?: string;
  lastStatus?: 'success' | 'error' | 'idle';
  lastError?: string;
  totalSynced?: number;
}

export interface StudentScoreRecord {
  id: string;
  studentCode: string;
  fullName?: string;
  score: number;
  wrongQuestionIds: string[];
  notes?: string;
}

export interface ClassAnalysisReport {
  grade: GradeLevel;
  className: string;
  testTitle: string;
  totalStudents: number;
  averageScore: number;
  excellentPercent: number;
  goodPercent: number;
  averagePercent: number;
  needsSupportPercent: number;
  hardestQuestions: {
    questionText: string;
    failCount: number;
    errorRate: number;
    recommendedReview: string;
  }[];
  weakKnowledgeAreas: string[];
  supportPlan: string[];
}

export interface TeacherComment {
  id: string;
  grade: GradeLevel;
  achievementLevel: 'Hoàn thành tốt' | 'Hoàn thành' | 'Cần cố gắng';
  strengths: string[];
  improvementAreas: string[];
  attitude: string;
  practicalSkill: string;
  generatedComment: string;
}

export interface DigitalCompetencyIntegration {
  id: string;
  grade: GradeLevel;
  lessonTitle: string;
  activityName: string;
  frameworkCode: string; // e.g. "NLa.3.1"
  frameworkDescription: string;
  isAppropriate: boolean;
  suitabilityReason: string;
  recommendedPedagogicalStep: string;
  aiIntegrationAdvice: string;
}

export interface VideoScript {
  id: string;
  grade: GradeLevel;
  title: string;
  durationMinutes: number;
  style: 'Cute Educational' | 'Technology' | 'Cartoon' | 'Notebook';
  idea: string;
  storyboard: {
    sceneNumber: number;
    visual: string;
    voiceover: string;
    onScreenText: string;
    durationSeconds: number;
    imagePrompt: string;
  }[];
}

export interface TeachingPackage {
  id: string;
  grade: GradeLevel;
  lessonTitle: string;
  bookSeries: BookSeries;
  duration: LessonDuration;
  lessonPlan: LessonPlan;
  pptDeck: PowerPointDeck;
  game: GameItem;
  quiz: QuizAssessment;
  worksheet: Worksheet;
  digitalCompetency: DigitalCompetencyIntegration;
  videoScript: VideoScript;
  rubric: {
    criteria: string;
    excellent: string;
    good: string;
    needsHelp: string;
  }[];
  qualityScore: number;
  createdAt: string;
}

export interface PromptTemplate {
  id: string;
  category: 'Giáo án' | 'PowerPoint' | 'Trò chơi' | 'Câu hỏi' | 'Video' | 'Năng lực số' | 'Đánh giá';
  title: string;
  description: string;
  template: string;
  isFavorite?: boolean;
}

export interface CurriculumLesson {
  id: string; // Stable ID: G3-T1-L01, G4-T5-L10, G5-T5-L08A, G5-T5-L08B...
  grade: GradeLevel;
  gradeNumber: 3 | 4 | 5;
  topicNumber: number; // 1 to 6
  topicTitle: string; // "Chủ đề 1. Máy tính và em"
  topicIcon: string;
  lessonNumber: number; // 1 to 16
  variant?: 'A' | 'B'; // For Grade 5: 8A, 8B, 9A, 9B
  lessonNumberDisplay: string; // "Bài 1", "Bài 8A", "Bài 8B", etc.
  title: string; // E.g. "Thông tin và quyết định"
  fullDisplayTitle: string; // E.g. "Bài 1. Thông tin và quyết định"
  bookSeries: BookSeries;
  objectivesSummary: string;
  recommendedDuration: string;
  hardwareRequirements: string;
}

export interface CurriculumTopic {
  topicNumber: number;
  title: string;
  icon: string;
  grade: GradeLevel;
  lessons: CurriculumLesson[];
}

export interface GradeCurriculum {
  grade: GradeLevel;
  gradeNumber: 3 | 4 | 5;
  totalTopics: number; // 6
  totalNumberedLessons: number; // 16
  topics: CurriculumTopic[];
}

export interface CurriculumValidationReport {
  passed: boolean;
  timestamp: string;
  grades: {
    grade: GradeLevel;
    topicCount: number;
    numberedLessonCount: number;
    hasProperVariants?: boolean;
    hasOutOfBoundLessons: boolean;
    passed: boolean;
    errors: string[];
  }[];
}

// ==========================================
// SOURCE MATERIAL & LESSON CONTENT INTELLIGENCE
// ==========================================

export interface MaterialFile {
  id: string;
  name: string;
  size: number;
  sizeBytes?: number;
  mimeType: string;
  pageCount?: number;
  uploadedAt: string;
  dataBase64?: string;
  extractedText?: string;
}

export interface StructuredKnowledgeItem {
  id: string; // e.g. 'K1', 'K2'
  code?: string;
  content: string;
  sourceSection?: string;
}

export interface StructuredOutcomeItem {
  id: string; // e.g. 'Y1', 'Y2'
  code?: string;
  outcome: string;
  relatedKnowledgeIds: string[]; // e.g. ['K1']
  sourceSection?: string;
}

export interface StructuredQuestionThemeItem {
  id: string; // e.g. 'C1', 'C2'
  code?: string;
  theme: string;
  relatedKnowledgeId: string; // references 'K1'
  relatedOutcomeId: string; // references 'Y1'
  testableConcept: string;
  origin?: 'ai' | 'teacher_manual';
}

export interface ConsistencyAudit {
  isConsistent: boolean;
  warnings: string[];
}

export interface MaterialConfirmationRecord {
  confirmed: boolean;
  grade: GradeLevel | string;
  lessonTitle: string;
  lessonId?: string;
  materialId: string;
  analysisVersion: string;
  confirmedAt: string;
}

export interface MaterialAnalysisOriginSummary {
  hasManualEntries: boolean;
  aiChunkCount: number;
  manualChunkCount: number;
  manualChunkLabels: string[];
}

export interface MaterialAnalysisResult {
  lessonTitle: string;
  grade: GradeLevel | string;
  sourceDescription: string;
  isMatchLesson: boolean;
  matchWarning?: string;
  coreKnowledge: (string | StructuredKnowledgeItem)[]; // Kiến thức trọng tâm
  learningOutcomes: (string | StructuredOutcomeItem)[]; // Yêu cầu cần đạt
  questionThemes: (string | StructuredQuestionThemeItem)[]; // Các nội dung có thể xây dựng câu hỏi
  structuredKnowledge?: StructuredKnowledgeItem[];
  structuredOutcomes?: StructuredOutcomeItem[];
  structuredThemes?: StructuredQuestionThemeItem[];
  originSummary?: MaterialAnalysisOriginSummary;
  consistencyAudit?: ConsistencyAudit;
  uncertaintiesOrWarnings: string[]; // Các nội dung chưa đọc rõ hoặc cần giáo viên xác nhận
  rawSummary: string; // Bản tóm tắt súc tích
  analyzedAt: string;
  analysisVersion?: string;
  isConfirmedByTeacher?: boolean;
  confirmationRecord?: MaterialConfirmationRecord;
  processedPages?: number;
  detectedGrade?: string;
  detectedLessonTitle?: string;
  detectedBookSeries?: BookSeries | string;
  detectedLessonNumber?: string;
  detectionConfidence?: 'high' | 'medium' | 'low';
  detectionUncertaintyReason?: string;
  syncedAt?: string;
  syncedByTeacher?: boolean;
  previousLessonSelection?: {
    grade: string;
    lessonTitle: string;
  };
  isScannedPdf?: boolean;
  fileFormat?: string;
  contentHash?: string;
  modelUsed?: string;
  extractionMethod?: 'direct_text' | 'word_text' | 'manual_text' | 'vision_ocr' | 'hybrid_pdf';
  durationMs?: number;
  cacheHit?: boolean;
  ocrPages?: number[];
}

export interface QualityAuditItem {
  id: string;
  checkName: string;
  passed: boolean;
  explanation: string;
  evidence: string;
}

export interface ContentQualityAuditReport {
  score: number;
  passedAllChecks: boolean;
  auditItems: QualityAuditItem[];
  checkedAt: string;
  verifiedBy: string;
}

export interface LessonMaterial {
  id: string;
  grade: GradeLevel;
  lessonTitle: string;
  schoolYear: string;
  bookSeries?: BookSeries | string;
  documentVersion?: string;
  tags?: string[];
  sourceType: 'existing' | 'upload' | 'manual';
  manualText?: string;
  files: MaterialFile[];
  analysis?: MaterialAnalysisResult;
  auditReport?: ContentQualityAuditReport;
  createdAt: string;
  updatedAt: string;
}

export type LibraryQuestionBucket =
  | 'questions'
  | 'memoryPairs'
  | 'matchingPairs'
  | 'sequenceItems'
  | 'crosswordItems'
  | 'worksheetExercises';

export type LibraryReviewStatus = 'approved' | 'draft' | 'needs_review';

export type LibraryItemOrigin =
  | 'ai'
  | 'ai_cross_seed'
  | 'teacher_manual'
  | 'import_excel'
  | 'import_json'
  | 'recovered'
  | 'library';

export interface LibraryQuestionBankEntry {
  key: string;
  grade: string;
  lessonTitle: string;
  sourceMaterialId: string;
  analysisVersion: string;
  difficulty: string;
  includeExtensionQuestions: boolean;
  bucket: LibraryQuestionBucket;
  items: any[];
  createdAt: string;
  updatedAt: string;
}

export type CreationMode = 'library' | 'ai';

