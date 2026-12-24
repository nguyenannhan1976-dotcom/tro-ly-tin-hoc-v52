import {
  GradeLevel,
  BookSeries,
  LessonDuration,
  ClassLevel,
  DeviceSetup,
  LessonPlan,
  PowerPointDeck,
  GameItem,
  GameType,
  QuizAssessment,
  Worksheet,
  WorksheetExercise,
  WorksheetFormatDistribution,
  WorksheetCognitiveDistribution,
  TeachingPackage,
  DigitalCompetencyIntegration,
  VideoScript,
  TeacherComment,
} from '../types';
import { CURRICULUM_LESSONS, DEMO_TEACHING_PACKAGE_L3, findLessonByTitleOrNumber } from '../data/curriculumData';
import { getTeacherAuthHeaders } from '../utils/authToken';

interface GenerateOptions {
  grade: GradeLevel;
  lessonTitle: string;
  bookSeries: BookSeries;
  duration?: LessonDuration;
  classLevel?: ClassLevel;
  devices?: DeviceSetup;
  sourceRestricted?: boolean;
  userPromptAddition?: string;
  studentType?: 'Phiếu cá nhân' | 'Phiếu nhóm' | 'Phiếu thực hành' | 'Phiếu củng cố' | 'Phiếu vận dụng';
  exerciseCount?: number;
  formatDistribution?: WorksheetFormatDistribution;
  cognitiveDistribution?: WorksheetCognitiveDistribution;
  schoolName?: string;
  teacherName?: string;
}

export class AIService {
  static async checkHealth(): Promise<{ status: string; hasApiKey: boolean }> {
    try {
      const res = await fetch('/api/health');
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // server running offline or direct static
    }
    return { status: 'fallback', hasApiKey: false };
  }

  static async sendChatMessage(message: string, history: any[] = [], context: any = {}): Promise<string> {
    try {
      const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({ message, history, context }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.reply) return data.reply;
      }
    } catch (e) {
      console.warn('Backend chat not reachable, using local intelligent assistant', e);
    }

    // High quality pedagogical chat response
    return this.getLocalChatResponse(message, context);
  }

  static async runQualityAudit(content: any, grade: string, lesson: string) {
    try {
      const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/ai/audit', {
        method: 'POST',
        headers,
        body: JSON.stringify({ content, grade, lesson }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.audit) return data.audit;
      }
    } catch (e) {
      console.warn('Backend audit failed:', e);
    }

    throw new Error('Không thể kết nối dịch vụ AI để thẩm định nội dung. Vui lòng thử lại.');
  }

  static async generateLessonPlan(opts: GenerateOptions): Promise<LessonPlan> {
    const lessonMeta = findLessonByTitleOrNumber(opts.grade, opts.lessonTitle);
    const knowledgePoints = lessonMeta
      ? [lessonMeta.objectivesSummary, 'Thao tác đúng quy trình, giữ an toàn điện và thiết bị phòng máy.']
      : [`Hiểu rõ khái niệm và thao tác cơ bản của bài học ${opts.lessonTitle}.`, 'Hình thành thói quen sử dụng máy tính khoa học.'];

    return {
      id: `lp-${Date.now()}`,
      grade: opts.grade,
      title: opts.lessonTitle,
      bookSeries: opts.bookSeries,
      duration: opts.duration || '35 phút',
      studentCount: 32,
      classLevel: opts.classLevel || 'Trung bình',
      devices: opts.devices || {
        projector: true,
        teacherPc: true,
        studentPc: true,
        noPersonalDevice: false,
        hasInternet: true,
        noInternet: false,
      },
      sourceRestricted: !!opts.sourceRestricted,
      objectives: {
        knowledge: knowledgePoints,
        ictCompetence: [
          'NLa.1: Nhận biết và sử dụng thành thạo thiết bị trong phạm vi bài học.',
          'NLa.2: Thao tác an toàn, đúng tư thế chuẩn ngồi học máy tính.',
          'NLd.1: Tự giác thực hiện các bài tập thực hành trên phần mềm.',
        ],
        qualities: [
          'Chăm chỉ: Tích cực luyện tập thao tác đến khi thành thạo.',
          'Trách nhiệm: Giữ gìn vệ sinh và thiết bị phòng máy vi tính.',
        ],
      },
      tools: {
        teacher: ['Máy tính giáo viên', 'Máy chiếu / Tivi thông minh', 'Bài giảng điện tử', 'Thẻ tên thiết bị minh họa'],
        student: ['SGK Tin học', 'Phòng máy vi tính (2 bạn/máy)', 'Phiếu học tập in sẵn'],
      },
      activities: [
        {
          id: `act-1-${Date.now()}`,
          name: 'Hoạt động 1: Khởi động (5 phút)',
          phase: 'Khởi động',
          timeMinutes: 5,
          teacherAction: `Chiếu trò chơi tình huống vui nhộn dẫn dắt vào bài học "${opts.lessonTitle}". Đặt câu hỏi kích thích sự tò mò của học sinh.`,
          studentAction: 'Quan sát màn hình, giơ tay phát biểu sôi nổi, sẵn sàng tâm thế đón nhận bài mới.',
          product: 'Câu trả lời nhanh của học sinh và tinh thần học tập hào hứng.',
          assessment: 'Khen ngợi tổ phản xạ nhanh nhất.',
          digitalCompetencyCode: 'NLa.1',
          aiCompetency: 'Robot ảo dẫn dắt tình huống kết nối bài học.',
        },
        {
          id: `act-2-${Date.now()}`,
          name: 'Hoạt động 2: Khám phá kiến thức mới (12 phút)',
          phase: 'Khám phá',
          timeMinutes: 12,
          teacherAction: `Thao tác mẫu trên màn hình chiếu, chia nhỏ các bước thực hiện của "${opts.lessonTitle}". Đặt câu hỏi dẫn dắt học sinh tự rút ra kết luận.`,
          studentAction: 'Quan sát từng bước mẫu, ghi nhớ các quy tắc quan trọng vào phiếu học tập hoặc nhắc lại cùng bạn.',
          product: 'Học sinh chỉ ra được các thao tác đúng và nêu được tên bộ phận/lệnh cần dùng.',
          assessment: 'Đánh giá thông qua việc học sinh nhắc lại được quy trình thao tác.',
          digitalCompetencyCode: 'NLc.1',
        },
        {
          id: `act-3-${Date.now()}`,
          name: 'Hoạt động 3: Luyện tập - Thực hành tại máy (13 phút)',
          phase: 'Luyện tập',
          timeMinutes: 13,
          teacherAction: 'Giao nhiệm vụ thực hành: Cặp đôi 2 bạn lần lượt thực hiện thao tác. Đi vòng quanh các dãy máy để uốn nắn tư thế và hỗ trợ học sinh thao tác chậm.',
          studentAction: 'Ngồi thẳng lưng, 1 bạn thao tác thì bạn còn lại quan sát nhắc lỗi (đổi lượt sau 6 phút).',
          product: 'Sản phẩm hoàn thành trên màn hình máy tính của từng học sinh.',
          assessment: 'Giáo viên chấm điểm trực tiếp trên máy và tặng sao khen thưởng.',
          digitalCompetencyCode: 'NLe.1',
          aiCompetency: 'Gợi ý phân hóa nhiệm vụ 3 mức độ (Đồng - Bạc - Vàng).',
        },
        {
          id: `act-4-${Date.now()}`,
          name: 'Hoạt động 4: Vận dụng & Củng cố (5 phút)',
          phase: 'Vận dụng',
          timeMinutes: 5,
          teacherAction: 'Tổ chức trò chơi trắc nghiệm 3 câu nhanh để củng cố toàn bộ bài học. Nhận xét tinh thần học tập của cả lớp.',
          studentAction: 'Tham gia trò chơi trả lời trắc nghiệm, vỗ tay tuyên dương các bạn học tốt.',
          product: 'Bảng điểm tổng kết trò chơi củng cố.',
          assessment: 'Đánh giá mức độ ghi nhớ kiến thức toàn bài.',
          digitalCompetencyCode: 'NLd.1',
        },
      ],
      createdAt: new Date().toISOString(),
    };
  }

  static async generatePowerPoint(opts: GenerateOptions & { slideCount?: number; style?: any }): Promise<PowerPointDeck> {
    const slideCount = opts.slideCount || 6;
    const style = opts.style || 'Cute Education';

    const slides = [
      {
        id: 's1',
        slideNumber: 1,
        title: `${opts.lessonTitle.toUpperCase()}`,
        subtitle: `Môn Tin học ${opts.grade} - Chương trình GDPT 2018`,
        bulletPoints: [
          'Chào mừng thầy cô và các em học sinh đến với tiết học!',
          'Hãy ngồi thẳng lưng và sẵn sàng khám phá thế giới công nghệ nhé.',
        ],
        imagePrompt: `Hình vẽ phong cách ${style} với robot hoạt hình dễ thương và máy tính sắc màu pastel.`,
        interactiveActivity: 'Vỗ tay theo nhịp khởi động.',
        teacherNote: 'Bật nhạc nền vui tươi khi đón học sinh vào phòng máy.',
      },
      {
        id: 's2',
        slideNumber: 2,
        title: 'Mục Tiêu Tiết Học Hôm Nay',
        bulletPoints: [
          'Hiểu rõ nội dung trọng tâm của bài học.',
          'Thực hành thành thạo thao tác trên máy tính.',
          'Biết giúp đỡ bạn bè và bảo quản thiết bị.',
        ],
        imagePrompt: 'Mục tiêu ngôi sao 3 cánh lấp lánh màu vàng pastel.',
        interactiveActivity: 'Học sinh đọc đồng thanh 3 mục tiêu chính.',
      },
      {
        id: 's3',
        slideNumber: 3,
        title: 'Khám Phá: Những Điều Cần Nhớ',
        bulletPoints: [
          'Quan sát thật kỹ các bước cô hướng dẫn trên màn chiếu.',
          'Mỗi thao tác máy tính đều có quy trình tuần tự, không vội vàng.',
          'Nếu gặp khó khăn, hãy giơ tay nhờ cô hoặc bạn bên cạnh trợ giúp.',
        ],
        imagePrompt: 'Sơ đồ tư duy dạng đám mây nhiều màu pastel tóm tắt các bước.',
        interactiveActivity: 'Trò chơi nhanh: Tìm điểm khác biệt giữa thao tác đúng và sai.',
      },
      {
        id: 's4',
        slideNumber: 4,
        title: 'Thử Thách Thực Hành Phòng Máy',
        bulletPoints: [
          'Nhiệm vụ 1: Khởi động phần mềm bài học.',
          'Nhiệm vụ 2: Thực hiện bài tập luyện tập trong 10 phút.',
          'Nhiệm vụ 3: Đổi lượt cho bạn ngồi cùng bàn.',
        ],
        imagePrompt: 'Hình ảnh hai bạn học sinh tiểu học vui vẻ cùng làm việc trên một máy tính để bàn.',
        interactiveActivity: 'Bấm giờ đếm ngược 10 phút trên màn hình lớn.',
        teacherNote: 'Đi xuống các góc phòng máy để bao quát học sinh ngồi dãy cuối.',
      },
      {
        id: 's5',
        slideNumber: 5,
        title: 'Góc Nhắc Nhở An Toàn & Sức Khỏe',
        bulletPoints: [
          'Không sờ tay vào dây điện và ổ cắm trong phòng máy.',
          'Khoảng cách mắt đến màn hình từ 50cm đến 80cm.',
          'Giữ bàn máy gọn gàng, không mang đồ ăn nước uống vào phòng.',
        ],
        imagePrompt: 'Biểu tượng an toàn dễ thương với chiếc khiên bảo vệ màu xanh mint.',
        interactiveActivity: 'Học sinh cùng đứng lên thực hiện động tác thư giãn mắt 30 giây.',
      },
      {
        id: 's6',
        slideNumber: 6,
        title: 'Tổng Kết & Tuyên Dương',
        bulletPoints: [
          'Chúc mừng cả lớp đã hoàn thành xuất sắc bài học!',
          'Tuyên dương các đôi bạn cùng tiến thao tác nhanh và chuẩn.',
          'Hẹn gặp lại các bạn nhỏ ở tiết học Tin học tuần sau!',
        ],
        imagePrompt: 'Chiếc cúp vàng rực rỡ và pháo hoa giấy confetti pastel.',
        interactiveActivity: 'Bình chọn Ngôi sao Công nghệ của tiết học.',
      },
    ];

    return {
      id: `ppt-${Date.now()}`,
      grade: opts.grade,
      lessonTitle: opts.lessonTitle,
      style,
      slides: slides.slice(0, slideCount),
      createdAt: new Date().toISOString(),
    };
  }

  static async generateGame(
    opts: GenerateOptions & { gameType?: GameType; questionCount?: number; materialId?: string }
  ): Promise<GameItem> {
    if (!opts.materialId) {
      throw new Error(
        `Chưa có tài liệu nguồn được Giáo viên xác nhận cho bài "${opts.lessonTitle}". Vui lòng phân tích & xác nhận tài liệu bài học trước khi tạo trò chơi.`
      );
    }
    const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/ai/game-from-material', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        materialId: opts.materialId,
        grade: opts.grade,
        lessonTitle: opts.lessonTitle,
        gameType: opts.gameType || 'quiz_speed',
        questionCount: opts.questionCount || 5,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.game) {
      throw new Error(data.error || 'Không thể tạo trò chơi bám sát bài học từ AI.');
    }
    return data.game;
  }

  static async generateQuiz(opts: GenerateOptions & { questionCount?: number; materialId?: string }): Promise<QuizAssessment> {
    if (!opts.materialId) {
      throw new Error(
        `Chưa có tài liệu nguồn được Giáo viên xác nhận cho bài "${opts.lessonTitle}". Vui lòng phân tích & xác nhận tài liệu trước khi tạo đề kiểm tra.`
      );
    }
    const game = await this.generateGame({
      ...opts,
      gameType: 'speed_quiz',
      questionCount: opts.questionCount || 10,
      materialId: opts.materialId,
    });
    return {
      id: `quiz-${Date.now()}`,
      title: `Đề kiểm tra Tin học: ${opts.lessonTitle}`,
      grade: opts.grade,
      lessonTitle: opts.lessonTitle,
      questions: game.questions.map((q, idx) => ({
        id: q.id || `qz-${idx + 1}`,
        question: q.question,
        options: {
          A: q.options[0] || '',
          B: q.options[1] || '',
          C: q.options[2] || '',
          D: q.options[3] || '',
        },
        correctAnswer: (['A', 'B', 'C', 'D'][q.correctAnswerIndex] || 'A') as 'A' | 'B' | 'C' | 'D',
        explanation: q.explanation,
        level: q.cognitiveLevel || 'Nhận biết',
        sourceCitation: q.sourceCitation,
      })),
      createdAt: new Date().toISOString(),
    };
  }

  static async generateWorksheet(opts: GenerateOptions): Promise<Worksheet> {
    const studentType = opts.studentType || 'Phiếu thực hành';
    const schoolName = opts.schoolName || localStorage.getItem('tin_hoc_school_name') || 'TRƯỜNG TIỂU HỌC LẠC LONG QUÂN';
    const teacherName = opts.teacherName || localStorage.getItem('tin_hoc_teacher_name') || 'Nguyễn Ân Nhân';
    const exerciseCount = opts.exerciseCount || 10;

    try {
      // Attempt backend AI generation with adequate timeout for Gemini Flash
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 28000);

      const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
      const res = await fetch('/api/ai/worksheet', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          grade: opts.grade,
          lessonTitle: opts.lessonTitle,
          studentType,
          exerciseCount,
          formatDistribution: opts.formatDistribution,
          cognitiveDistribution: opts.cognitiveDistribution,
          schoolName,
          teacherName,
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json();
        if (data.worksheet && Array.isArray(data.worksheet.exercises) && data.worksheet.exercises.length > 0) {
          return data.worksheet;
        }
      } else {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || `Máy chủ không thể tạo phiếu học tập (Mã ${res.status}).`);
      }
      throw new Error('Dữ liệu phiếu học tập trả về từ máy chủ không hợp lệ.');
    } catch (e: any) {
      console.error('Worksheet generation failed:', e);
      throw new Error(e.message || 'Không thể tạo phiếu học tập qua AI.');
    }
  }

  static async regenerateExercise(opts: {
    materialId?: string;
    grade: GradeLevel;
    lessonTitle: string;
    type: WorksheetExercise['type'];
    cognitiveLevel: 'Nhận biết' | 'Thông hiểu' | 'Vận dụng';
    index: number;
    totalCount: number;
    teacherName?: string;
  }): Promise<WorksheetExercise> {
    const headers = await getTeacherAuthHeaders({ 'Content-Type': 'application/json' });
    const res = await fetch('/api/ai/worksheet/regenerate-single', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        materialId: opts.materialId,
        grade: opts.grade,
        lessonTitle: opts.lessonTitle,
        type: opts.type,
        cognitiveLevel: opts.cognitiveLevel,
        exerciseIndex: opts.index,
        teacherName: opts.teacherName,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.exercise) {
      throw new Error(data.error || 'Không thể tạo lại câu hỏi bám sát tài liệu nguồn.');
    }
    return data.exercise;
  }

  static async generateFullPackage(opts: GenerateOptions): Promise<TeachingPackage> {
    // If it's the demo lesson (Lesson 5 Grade 3), return rich pre-built demo package
    if (
      opts.grade === 'Lớp 3' &&
      (opts.lessonTitle === DEMO_TEACHING_PACKAGE_L3.lessonTitle ||
        opts.lessonTitle.includes('Sử dụng bàn phím') ||
        opts.lessonTitle.includes('Bàn phím'))
    ) {
      return DEMO_TEACHING_PACKAGE_L3;
    }

    const [lessonPlan, pptDeck, game, quiz, worksheet] = await Promise.all([
      this.generateLessonPlan(opts),
      this.generatePowerPoint(opts),
      this.generateGame(opts),
      this.generateQuiz(opts),
      this.generateWorksheet(opts),
    ]);

    const digitalCompetency: DigitalCompetencyIntegration = {
      id: `dc-${Date.now()}`,
      grade: opts.grade,
      lessonTitle: opts.lessonTitle,
      activityName: 'Thực hành tương tác phòng máy',
      frameworkCode: 'NLa.2',
      frameworkDescription: 'Thao tác sử dụng thiết bị đúng quy trình, an toàn sức khỏe',
      isAppropriate: true,
      suitabilityReason: 'Gắn liền với mục tiêu môn học GDPT 2018, giúp học sinh tiểu học rèn luyện phản xạ thao tác chuẩn mực.',
      recommendedPedagogicalStep: 'Thực hiện phương pháp chia sẻ cặp đôi (Peer Learning) để các em học sinh tự sửa sai cho nhau.',
      aiIntegrationAdvice: 'Sử dụng trợ lý ảo hình ảnh động khích lệ khi học sinh hoàn thành đúng nhiệm vụ.',
    };

    const videoScript: VideoScript = {
      id: `vid-${Date.now()}`,
      grade: opts.grade,
      title: `Khám phá bài học: ${opts.lessonTitle}`,
      durationMinutes: 2,
      style: 'Cute Educational',
      idea: `Robot Chip bay vào phòng máy vi tính và cùng các bạn nhỏ trải nghiệm bài học ${opts.lessonTitle}.`,
      storyboard: [
        {
          sceneNumber: 1,
          visual: 'Robot Chip hoạt hình vẫy tay chào vui nhộn.',
          voiceover: `Xin chào các bạn nhỏ ${opts.grade}! Hôm nay chúng mình cùng tìm hiểu bài học ${opts.lessonTitle} nhé.`,
          onScreenText: `Chào mừng đến với tiết Tin học ${opts.grade}!`,
          durationSeconds: 20,
          imagePrompt: 'Happy cute cartoon robot waving hands in school lab, pastel tones.',
        },
        {
          sceneNumber: 2,
          visual: 'Màn hình máy tính hiển thị các thao tác mẫu từng bước rõ ràng.',
          voiceover: 'Hãy nhớ các thao tác cơ bản và luôn ngồi thẳng lưng khi ngồi vào bàn máy tính!',
          onScreenText: 'Quy tắc vàng: Ngồi thẳng lưng & Thao tác đúng',
          durationSeconds: 40,
          imagePrompt: 'Child at desktop computer sitting straight with smile, pastel illustration.',
        },
        {
          sceneNumber: 3,
          visual: 'Robot Chip trao cúp vàng khen thưởng.',
          voiceover: 'Chúc các bạn có một tiết học Tin học thật nhiều niềm vui và bổ ích!',
          onScreenText: 'Chúc các em học tốt!',
          durationSeconds: 30,
          imagePrompt: 'Robot giving golden trophy with stars, confetti animation.',
        },
      ],
    };

    const rubric = [
      {
        criteria: '1. Nhận biết và thao tác kiến thức bài học',
        excellent: 'Nắm chắc kiến thức, thực hiện chuẩn xác ngay lần đầu không cần nhắc nhở.',
        good: 'Thực hiện được hầu hết thao tác, cần giáo viên hỗ trợ 1 bước nhỏ.',
        needsHelp: 'Còn lúng túng, chưa thao tác được độc lập.',
      },
      {
        criteria: '2. Kỹ năng hợp tác nhóm đôi',
        excellent: 'Biết chia sẻ máy tính, luân phiên thao tác và hướng dẫn bạn tận tình.',
        good: 'Hợp tác tốt, đôi lúc quên đổi lượt sau khi hết thời gian.',
        needsHelp: 'Tranh giành máy tính hoặc không tập trung theo dõi bạn làm.',
      },
      {
        criteria: '3. Ý thức bảo vệ thiết bị và tư thế ngồi',
        excellent: 'Ngồi thẳng lưng, thao tác nhẹ nhàng, giữ vệ sinh bàn máy sạch sẽ.',
        good: 'Thao tác nhẹ nhàng, thỉnh thoảng còn cúi sát màn hình.',
        needsHelp: 'Cần giáo viên nhắc nhở tư thế ngồi nhiều lần.',
      },
    ];

    return {
      id: `pkg-${Date.now()}`,
      grade: opts.grade,
      lessonTitle: opts.lessonTitle,
      bookSeries: opts.bookSeries,
      duration: opts.duration || '35 phút',
      qualityScore: 95,
      createdAt: new Date().toISOString(),
      lessonPlan,
      pptDeck,
      game,
      quiz,
      worksheet,
      digitalCompetency,
      videoScript,
      rubric,
    };
  }

  static generateComments(options: {
    grade: GradeLevel;
    level: 'Hoàn thành tốt' | 'Hoàn thành' | 'Cần cố gắng';
    strengths: string[];
    improvements: string[];
  }): TeacherComment[] {
    const list: TeacherComment[] = [];

    const templatesGood = [
      'Em nắm vững kiến thức môn Tin học, thao tác chuột và bàn phím rất nhanh nhẹn, tự tin. Tích cực giúp đỡ bạn cùng nhóm trong giờ thực hành.',
      'Có năng khiếu tin học nổi bật, tư thế ngồi học máy tính chuẩn mực, sản phẩm thực hành đẹp và sáng tạo. Rất đáng khen ngợi!',
      'Tiếp thu bài nhanh, chăm chỉ luyện tập, sử dụng phần mềm thuần thục và luôn có ý thức bảo quản tài sản phòng máy vi tính tốt.',
    ];

    const templatesMedium = [
      'Em hoàn thành tốt các nội dung bài học, biết thao tác cơ bản trên máy tính. Cần kiên trì luyện tập thêm quy tắc gõ 10 ngón để tăng tốc độ.',
      'Có thái độ học tập tích cực, phối hợp tốt với bạn trong giờ thực hành. Chú ý giữ khoảng cách mắt đến màn hình từ 50-80cm để bảo vệ mắt.',
      'Nắm được các bước thực hiện trên phần mềm. Cần tự tin hơn khi thực hiện các bài tập vận dụng nâng cao.',
    ];

    const templatesNeedsHelp = [
      'Em có cố gắng trong giờ học Tin học, yêu thích khám phá máy tính. Cần tập trung hơn trong phần nghe cô hướng dẫn thao tác mẫu và rèn luyện tư thế ngồi thẳng lưng.',
      'Em đã biết bật máy và làm quen với chuột. Cần rèn luyện thêm kỹ năng nháy đúp và gõ phím theo đúng quy tắc hàng cơ sở.',
    ];

    const pool =
      options.level === 'Hoàn thành tốt'
        ? templatesGood
        : options.level === 'Hoàn thành'
        ? templatesMedium
        : templatesNeedsHelp;

    pool.forEach((txt, idx) => {
      list.push({
        id: `com-${idx}-${Date.now()}`,
        grade: options.grade,
        achievementLevel: options.level,
        strengths: options.strengths,
        improvementAreas: options.improvements,
        attitude: 'Tích cực, ngoan ngoãn',
        practicalSkill: options.level === 'Hoàn thành tốt' ? 'Thành thạo' : 'Đạt yêu cầu',
        generatedComment: txt,
      });
    });

    return list;
  }

  private static getLocalChatResponse(message: string, context: any): string {
    const text = message.toLowerCase();
    const lesson = context.lesson || 'bài học';
    const grade = context.grade || 'Lớp 3';

    if (text.includes('khởi động') || text.includes('warm up')) {
      return `Chào thầy cô! Với bài "${lesson}" (${grade}), em gợi ý hoạt động Khởi động 5 phút:\n\n🎮 Trò chơi "Tiếp sức công nghệ":\n- Chia lớp thành 2 đội (Đội Chuột Nhí & Đội Bàn Phím).\n- Mỗi đội có 3 câu hỏi đố vui nhanh về kiến thức thực tế (ví dụ: bộ phận nào giúp bạn An gõ chữ, bộ phận nào hiển thị video hoạt hình?).\n- Đội nào trả lời nhanh và đúng sẽ nhận được Huy hiệu "Chuyên gia nhí" của tiết học!\n\nHoạt động này giúp học sinh hào hứng và kích hoạt kiến thức nền tảng ngay lập tức.`;
    }

    if (text.includes('yếu') || text.includes('chậm') || text.includes('hỗ trợ')) {
      return `Dạ, để hỗ trợ các em học sinh còn thao tác chuột hoặc gõ phím chậm trong lớp ${grade}, thầy cô có thể áp dụng 3 mẹo sư phạm sau:\n\n1. Mô hình "Đôi bạn công nghệ": Xếp 1 bạn thao tác nhanh ngồi chung máy với 1 bạn cần hỗ trợ, phân công bạn nhanh làm "trợ giảng nhỏ" hướng dẫn bạn.\n2. Chia nhỏ bài thực hành thành 3 nấc: Nấc 1 (Đồng - chỉ cần mở được phần mềm), Nấc 2 (Bạc - làm 50%), Nấc 3 (Vàng - hoàn thành). Luôn khen ngợi khi em vượt qua nấc 1 để tạo động lực.\n3. Dán sticker hình tròn màu pastel lên các phím mốc F và J để các em dễ dàng định vị ngón tay bằng mắt trước khi hình thành phản xạ xúc giác.`;
    }

    if (text.includes('trò chơi') || text.includes('game')) {
      return `Em đề xuất thầy cô sử dụng Xưởng Trò Chơi có sẵn trong app với 10 kiểu game hấp dẫn:\n- Ô chữ bí mật (phù hợp củng cố từ khóa)\n- Câu cá công nghệ (học sinh tiểu học rất mê)\n- Rung chuông vàng (thi đua tổ)\n- Vòng quay may mắn (gọi ngẫu nhiên học sinh).\n\nThầy cô có thể bấm tab "Trò chơi" trên thanh điều hướng để mở giao diện chạy trực tiếp trên máy chiếu với âm thanh vui nhộn!`;
    }

    if (text.includes('giải thích') && (text.includes('3') || text.includes('trẻ em'))) {
      return `Cách giải thích đơn giản cho học sinh lớp 3:\n\n"Các con hãy tưởng tượng chiếc máy tính giống như một bạn robot thông minh:\n- Thân máy tính là BỘ NÃO suy nghĩ mọi điều.\n- Màn hình là KHUÔN MẶT hiển thị nụ cười và tranh ảnh.\n- Bàn phím là ĐÔI TAY gõ chữ nhắn gửi lời yêu thương.\n- Còn chuột máy tính là ĐÔI CHÂN chỉ đường dẫn lối cho robot đi khắp nơi!"`;
    }

    return `Chào thầy cô! Em là Trợ lý AI môn Tin học Tiểu học (Lớp 3, 4, 5). Em luôn sẵn sàng giúp thầy cô:\n- Soạn kế hoạch bài dạy chuẩn 35 phút\n- Tạo slide bài giảng cute pastel\n- Thiết kế trò chơi trực tiếp cho học sinh chơi trên máy chiếu\n- Ra đề kiểm tra 10 câu 3 mức độ nhận thức\n- Tích hợp khung năng lực số GDPT 2018 chuẩn xác.\n\nThầy cô đang muốn thiết kế hoạt động nào cho bài "${lesson}" ạ?`;
  }
}
