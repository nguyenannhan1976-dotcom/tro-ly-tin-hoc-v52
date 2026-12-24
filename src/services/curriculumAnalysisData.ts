/**
 * DỮ LIỆU ĐỌC HIỂU & PHÂN TÍCH BÀI HỌC CHUẨN GDPT 2018 (KẾT NỐI TRI THỨC)
 * Trường Tiểu học Lạc Long Quân - Thầy Nguyễn Ân Nhân
 *
 * MÔ HÌNH DỮ LIỆU THỐNG NHẤT 4 KHUNG:
 * 1. coreKnowledge: Mã [K1], [K2], [K3]...
 * 2. learningOutcomes: Mã [Y1], [Y2]... (BẮT BUỘC liên kết rõ mã K)
 * 3. questionThemes: Mã [C1], [C2]... (BẮT BUỘC liên kết rõ mã K và mã Y)
 * 4. pedagogicalSummary: Tóm tắt 3-5 câu tổng hợp chặt chẽ từ K1, K2, K3
 *
 * TUYỆT ĐỐI KHÔNG DÙNG CÁC CÂU RẬP KHUÔN CHUNG CHUNG:
 * - "Nhận biết tên gọi và công dụng của các biểu tượng/công cụ trong bài" (CẤM NẾU BÀI KHÔNG CÓ)
 * - "Các bước thao tác đúng trình tự khi thực hành trên phần mềm" (CẤM NẾU BÀI LÝ THUYẾT/ĐẠO ĐỨC SỐ)
 * - "Tình huống ứng xử an toàn, bảo quản dữ liệu và phòng ngừa nguy cơ" (CẤM NẾU BÀI VỀ THUẬT TOÁN/LẬP TRÌNH)
 */

export interface UnifiedLessonAnalysis {
  lessonTitle: string;
  grade: string;
  sourceDescription: string;
  coreKnowledge: Array<{ id: string; content: string; sourceSection?: string }>;
  learningOutcomes: Array<{ id: string; outcome: string; relatedKnowledgeIds: string[]; sourceSection?: string }>;
  questionThemes: Array<{ id: string; theme: string; relatedKnowledgeId: string; relatedOutcomeId: string; testableConcept: string }>;
  rawSummary: string;
  uncertaintiesOrWarnings: string[];
}

export const VERIFIED_LESSON_ANALYSIS: Record<string, UnifiedLessonAnalysis> = {
  // ==========================================
  // LỚP 5
  // ==========================================
  // Bài 5: Bản quyền nội dung thông tin
  'g5_l05_ban_quyen': {
    lessonTitle: 'Bài 5. Bản quyền nội dung thông tin',
    grade: 'Lớp 5',
    sourceDescription: 'SGK Tin học 5 - Kết nối tri thức với cuộc sống (Chủ đề 4: Đạo đức, pháp luật và văn hoá trong môi trường số - Bài 5)',
    coreKnowledge: [
      {
        id: 'K1',
        content: 'Khái niệm bản quyền nội dung thông tin: Tác giả tạo ra tác phẩm (văn bản, hình ảnh, bài hát, video, phần mềm) có quyền tác giả được pháp luật bảo hộ.',
        sourceSection: 'Mục 1. Bản quyền nội dung thông tin (SGK tr. 22)',
      },
      {
        id: 'K2',
        content: 'Biểu tượng bản quyền © (Copyright) và các hành vi vi phạm: Tự ý sao chép, sử dụng tác phẩm mà không xin phép, không trích dẫn hoặc mạo nhận là của mình.',
        sourceSection: 'Mục 1. Bản quyền nội dung thông tin & Ký hiệu bản quyền (SGK tr. 23)',
      },
      {
        id: 'K3',
        content: 'Quy tắc tôn trọng bản quyền khi sử dụng thông tin trên Internet: Xin phép tác giả khi cần thiết, luôn ghi rõ họ tên tác giả và đường dẫn nguồn gốc khi trích dẫn.',
        sourceSection: 'Mục 2. Tôn trọng bản quyền khi sử dụng nội dung thông tin (SGK tr. 24)',
      },
    ],
    learningOutcomes: [
      {
        id: 'Y1',
        outcome: 'Học sinh nêu được tác giả có quyền bản quyền đối với các sản phẩm thông tin số mình tạo ra.',
        relatedKnowledgeIds: ['K1'],
        sourceSection: 'Yêu cầu cần đạt 1',
      },
      {
        id: 'Y2',
        outcome: 'Học sinh nhận biết được biểu tượng bản quyền © và giải thích được ý nghĩa cơ bản của quyền tác giả.',
        relatedKnowledgeIds: ['K2'],
        sourceSection: 'Yêu cầu cần đạt 2',
      },
      {
        id: 'Y3',
        outcome: 'Học sinh thực hiện được hành động tôn trọng bản quyền bằng cách ghi chú nguồn gốc và tác giả khi sử dụng tư liệu phục vụ học tập.',
        relatedKnowledgeIds: ['K3'],
        sourceSection: 'Yêu cầu cần đạt 3',
      },
    ],
    questionThemes: [
      {
        id: 'C1',
        theme: 'Nhận biết khái niệm quyền tác giả và các sản phẩm số được bảo hộ bản quyền (văn bản, tranh vẽ số, bài hát, video)',
        relatedKnowledgeId: 'K1',
        relatedOutcomeId: 'Y1',
        testableConcept: 'Quyền tác giả đối với sản phẩm thông tin số',
      },
      {
        id: 'C2',
        theme: 'Ý nghĩa biểu tượng © (Copyright) và phân biệt hành vi đúng / vi phạm bản quyền khi tải tài liệu trên mạng',
        relatedKnowledgeId: 'K2',
        relatedOutcomeId: 'Y2',
        testableConcept: 'Biểu tượng bản quyền © và hành vi vi phạm bản quyền',
      },
      {
        id: 'C3',
        theme: 'Thực hành kỹ năng trích dẫn nguồn: Điền đúng mẫu trích dẫn (Tác giả - Tên bài - Nguồn/Website) cho bài thuyết trình',
        relatedKnowledgeId: 'K3',
        relatedOutcomeId: 'Y3',
        testableConcept: 'Kỹ năng trích dẫn nguồn tư liệu học tập',
      },
    ],
    rawSummary: 'Bài học giúp học sinh lớp 5 hiểu rõ quyền tác giả đối với các sản phẩm số trên môi trường mạng, nhận diện chính xác biểu tượng bản quyền © và hình thành thói quen văn minh: luôn ghi rõ tác giả, nguồn gốc khi trích dẫn hình ảnh, thông tin phục vụ học tập.',
    uncertaintiesOrWarnings: [],
  },

  // Bài 11: Cấu trúc lặp
  'g5_l11_cau_truc_lap': {
    lessonTitle: 'Bài 11. Cấu trúc lặp',
    grade: 'Lớp 5',
    sourceDescription: 'SGK Tin học 5 - Kết nối tri thức với cuộc sống (Chủ đề 6: Giải quyết vấn đề với sự trợ giúp của máy tính - Bài 11)',
    coreKnowledge: [
      {
        id: 'K1',
        content: 'Khái niệm hành động lặp: Hiện tượng một hành động hoặc chuỗi thao tác được thực hiện lặp đi lặp lại nhiều lần trong đời sống và trong thuật toán.',
        sourceSection: 'Mục 1. Hành động lặp lại trong đời sống (SGK tr. 50)',
      },
      {
        id: 'K2',
        content: 'Cấu trúc lặp với số lần biết trước (Lặp n lần): Khối lệnh Repeat (Lặp lại [số lần]) trong Scratch thực thi các khối lệnh bên trong đúng số lần đã chỉ định.',
        sourceSection: 'Mục 2. Cấu trúc lặp trong mô tả thuật toán và Scratch (SGK tr. 52)',
      },
      {
        id: 'K3',
        content: 'Lợi ích của cấu trúc lặp: Giúp câu lệnh ngắn gọn, thuật toán mạch lạc, tối ưu hóa thời gian và tránh việc phải sao chép lặp lại nhiều khối lệnh giống hệt nhau.',
        sourceSection: 'Mục Ghi nhớ (SGK tr. 54)',
      },
    ],
    learningOutcomes: [
      {
        id: 'Y1',
        outcome: 'Học sinh nhận biết và chỉ ra được các hành động lặp lại với số lần biết trước trong đời sống hằng ngày.',
        relatedKnowledgeIds: ['K1'],
        sourceSection: 'Yêu cầu cần đạt 1',
      },
      {
        id: 'Y2',
        outcome: 'Học sinh mô tả được thuật toán có cấu trúc lặp với số lần biết trước.',
        relatedKnowledgeIds: ['K2'],
        sourceSection: 'Yêu cầu cần đạt 2',
      },
      {
        id: 'Y3',
        outcome: 'Học sinh sử dụng được khối lệnh Repeat (Lặp lại) trong môi trường lập trình Scratch để thực hiện nhiệm vụ vẽ hình hoặc chuyển động.',
        relatedKnowledgeIds: ['K2', 'K3'],
        sourceSection: 'Yêu cầu cần đạt 3',
      },
    ],
    questionThemes: [
      {
        id: 'C1',
        theme: 'Nhận diện tình huống lặp lại và xác định chính xác số lần lặp trong các bài toán thực tế (bước đi, vẽ cạnh hình vuông, kim đồng hồ)',
        relatedKnowledgeId: 'K1',
        relatedOutcomeId: 'Y1',
        testableConcept: 'Nhận biết hành động lặp và số lần lặp',
      },
      {
        id: 'C2',
        theme: 'Cấu trúc khối lệnh Repeat trong Scratch: Vị trí đặt số lần lặp và phạm vi các lệnh nằm bên trong khối lặp',
        relatedKnowledgeId: 'K2',
        relatedOutcomeId: 'Y2',
        testableConcept: 'Cú pháp và hoạt động của khối lệnh Repeat',
      },
      {
        id: 'C3',
        theme: 'Tối ưu hóa đoạn mã: Rút gọn kịch bản từ 4 cặp lệnh (di chuyển 100 bước, xoay phải 90 độ) thành 1 khối lặp Repeat 4 lần',
        relatedKnowledgeId: 'K3',
        relatedOutcomeId: 'Y3',
        testableConcept: 'Tối ưu hóa kịch bản lập trình bằng cấu trúc lặp',
      },
    ],
    rawSummary: 'Bài học trang bị cho học sinh tư duy thuật toán về cấu trúc lặp với số lần biết trước, giúp học sinh nhận diện các hành vi lặp trong đời sống và thành thạo sử dụng khối lệnh Repeat trong Scratch để tối ưu hoá kịch bản lập trình.',
    uncertaintiesOrWarnings: [],
  },

  // Bài 6: Định dạng kí tự và bố trí hình ảnh trong văn bản
  'g5_l06_dinh_dang_van_ban': {
    lessonTitle: 'Bài 6. Định dạng kí tự và bố trí hình ảnh trong văn bản',
    grade: 'Lớp 5',
    sourceDescription: 'SGK Tin học 5 - Kết nối tri thức (Chủ đề 5: Ứng dụng tin học - Bài 6)',
    coreKnowledge: [
      {
        id: 'K1',
        content: 'Định dạng kí tự nâng cao: Chọn phông chữ, cỡ chữ, kiểu chữ (B, I, U), màu chữ và căn lề đoạn văn bản (trái, giữa, phải, đều 2 bên).',
        sourceSection: 'Mục 1. Định dạng kí tự và đoạn văn (SGK tr. 26)',
      },
      {
        id: 'K2',
        content: 'Chèn và chỉnh kích thước hình ảnh: Sử dụng thẻ Insert -> Pictures, kéo các nút tròn ở góc hình để phóng to/thu nhỏ đúng tỉ lệ.',
        sourceSection: 'Mục 2. Chèn và thay đổi kích thước ảnh (SGK tr. 28)',
      },
      {
        id: 'K3',
        content: 'Bố trí hình ảnh trong văn bản (Wrap Text): Các chế độ In Line with Text (trên dòng với chữ), Square (chữ bao quanh khung vuông), Tight, Behind Text, In Front of Text.',
        sourceSection: 'Mục 3. Bố trí hình ảnh và chữ (SGK tr. 30)',
      },
    ],
    learningOutcomes: [
      {
        id: 'Y1',
        outcome: 'Học sinh thực hiện được định dạng phông chữ, màu sắc và căn lề cho đoạn văn bản trong phần mềm soạn thảo Word.',
        relatedKnowledgeIds: ['K1'],
        sourceSection: 'YCCĐ 1',
      },
      {
        id: 'Y2',
        outcome: 'Học sinh chèn được hình ảnh minh họa từ máy tính vào trang văn bản và chỉnh kích thước hợp lý.',
        relatedKnowledgeIds: ['K2'],
        sourceSection: 'YCCĐ 2',
      },
      {
        id: 'Y3',
        outcome: 'Học sinh thiết lập được kiểu bao quanh chữ quanh hình ảnh (Wrap Text) để bố cục trang văn bản đẹp mắt, hài hòa.',
        relatedKnowledgeIds: ['K3'],
        sourceSection: 'YCCĐ 3',
      },
    ],
    questionThemes: [
      {
        id: 'C1',
        theme: 'Tác dụng của các nút lệnh căn lề (Align Left, Center, Align Right, Justify) và phím tắt định dạng phông chữ',
        relatedKnowledgeId: 'K1',
        relatedOutcomeId: 'Y1',
        testableConcept: 'Căn lề đoạn văn bản và định dạng phông chữ',
      },
      {
        id: 'C2',
        theme: 'Thao tác kéo góc ảnh để giữ nguyên tỉ lệ khung hình so với việc kéo cạnh bên làm biến dạng hình',
        relatedKnowledgeId: 'K2',
        relatedOutcomeId: 'Y2',
        testableConcept: 'Kỹ thuật co dãn hình ảnh chuẩn tỉ lệ',
      },
      {
        id: 'C3',
        theme: 'Ý nghĩa của công cụ Wrap Text và chọn chế độ Square để dòng chữ bao quanh mượt mà quanh tranh vẽ',
        relatedKnowledgeId: 'K3',
        relatedOutcomeId: 'Y3',
        testableConcept: 'Bố trí vị trí hình ảnh và dòng chữ (Wrap Text)',
      },
    ],
    rawSummary: 'Bài học rèn luyện kỹ năng soạn thảo văn bản chuyên nghiệp: định dạng kí tự, căn chỉnh lề đoạn văn bản, chèn hình ảnh minh hoạ và sử dụng tính năng Wrap Text để bố cục hình ảnh và chữ viết hài hòa, đẹp mắt.',
    uncertaintiesOrWarnings: [],
  },

  // ==========================================
  // LỚP 3
  // ==========================================
  // Bài 8: Sơ đồ hình cây. Tổ chức thông tin trong máy tính
  'g3_l08_so_do_hinh_cay': {
    lessonTitle: 'Bài 8. Sơ đồ hình cây. Tổ chức thông tin trong máy tính',
    grade: 'Lớp 3',
    sourceDescription: 'SGK Tin học 3 - Kết nối tri thức (Chủ đề 3: Tổ chức lưu trữ, tìm kiếm và trao đổi thông tin - Bài 8)',
    coreKnowledge: [
      {
        id: 'K1',
        content: 'Cấu trúc sơ đồ hình cây: Gồm gốc, các nhánh và lá. Giúp biểu diễn thông tin có tính phân loại, phân cấp từ bao quát đến chi tiết.',
        sourceSection: 'Mục 1. Sơ đồ hình cây (SGK tr. 36)',
      },
      {
        id: 'K2',
        content: 'Cách tổ chức thông tin trong máy tính: Thông tin được lưu trong các Tệp (File), các tệp được sắp xếp trong các Thư mục (Folder) màu vàng có phân cấp mẹ - con.',
        sourceSection: 'Mục 2. Tổ chức tệp và thư mục trong máy tính (SGK tr. 38)',
      },
      {
        id: 'K3',
        content: 'Lợi ích của sơ đồ hình cây trong máy tính: Giúp sắp xếp dữ liệu khoa học, ngăn nắp, dễ quản lý và tìm kiếm thông tin nhanh chóng, chính xác.',
        sourceSection: 'Mục Ghi nhớ (SGK tr. 40)',
      },
    ],
    learningOutcomes: [
      {
        id: 'Y1',
        outcome: 'Học sinh nhận biết được cấu trúc sơ đồ hình cây và phân biệt được gốc, nhánh, lá trong sơ đồ.',
        relatedKnowledgeIds: ['K1'],
        sourceSection: 'YCCĐ 1',
      },
      {
        id: 'Y2',
        outcome: 'Học sinh giải thích được thông tin trong máy tính được lưu trữ dưới dạng các tệp và thư mục theo cấu trúc hình cây.',
        relatedKnowledgeIds: ['K2'],
        sourceSection: 'YCCĐ 2',
      },
      {
        id: 'Y3',
        outcome: 'Học sinh nêu được lợi ích của việc tổ chức thông tin theo sơ đồ hình cây và biết tìm kiếm tệp theo đường dẫn thư mục.',
        relatedKnowledgeIds: ['K3'],
        sourceSection: 'YCCĐ 3',
      },
    ],
    questionThemes: [
      {
        id: 'C1',
        theme: 'Cấu tạo của sơ đồ hình cây và vai trò của nhánh trong việc thể hiện mối quan hệ phân cấp',
        relatedKnowledgeId: 'K1',
        relatedOutcomeId: 'Y1',
        testableConcept: 'Cấu trúc phân cấp của sơ đồ hình cây',
      },
      {
        id: 'C2',
        theme: 'Nhận biết biểu tượng thư mục (Folder) màu vàng và phân biệt thư mục mẹ, thư mục con, tệp tin',
        relatedKnowledgeId: 'K2',
        relatedOutcomeId: 'Y2',
        testableConcept: 'Mối quan hệ giữa tệp và thư mục trong máy tính',
      },
      {
        id: 'C3',
        theme: 'Lợi ích của việc sắp xếp tệp ngăn nắp vào từng thư mục theo môn học hoặc chủ đề để tìm kiếm nhanh',
        relatedKnowledgeId: 'K3',
        relatedOutcomeId: 'Y3',
        testableConcept: 'Lợi ích quản lý tệp theo sơ đồ hình cây',
      },
    ],
    rawSummary: 'Bài học giúp học sinh lớp 3 làm quen với phương pháp biểu diễn thông tin dạng sơ đồ hình cây, hiểu được nguyên lý tổ chức tệp và thư mục phân cấp trong máy tính và hình thành thói quen sắp xếp dữ liệu học tập ngăn nắp, khoa học.',
    uncertaintiesOrWarnings: [],
  },

  // Bài 5: Sử dụng bàn phím
  'g3_l05_su_dung_ban_phim': {
    lessonTitle: 'Bài 5. Sử dụng bàn phím',
    grade: 'Lớp 3',
    sourceDescription: 'SGK Tin học 3 - Kết nối tri thức (Chủ đề 2: Mạng máy tính và Internet - Bài 5)',
    coreKnowledge: [
      {
        id: 'K1',
        content: 'Khu vực chính của bàn phím máy tính: Gồm hàng phím số, hàng phím trên, hàng phím cơ sở (Home row), hàng phím dưới và hàng phím chứa phím cách (Spacebar).',
        sourceSection: 'Mục 1. Khu vực chính của bàn phím (SGK tr. 22)',
      },
      {
        id: 'K2',
        content: 'Hai phím có gờ định vị F và J trên hàng phím cơ sở: Vị trí đặt hai ngón tay trỏ để làm mốc xuất phát cho 8 ngón tay.',
        sourceSection: 'Mục 1. Hai phím có gờ F và J (SGK tr. 23)',
      },
      {
        id: 'K3',
        content: 'Quy tắc đặt tay trên hàng phím cơ sở: Bàn tay trái (ngón út phím A, ngón áp út phím S, ngón giữa phím D, ngón trỏ phím F); Bàn tay phải (ngón trỏ phím J, ngón giữa phím K, ngón áp út phím L, ngón út phím ;); Hai ngón cái đặt trên phím Spacebar.',
        sourceSection: 'Mục 2. Cách đặt tay trên hàng phím cơ sở (SGK tr. 24)',
      },
    ],
    learningOutcomes: [
      {
        id: 'Y1',
        outcome: 'Học sinh chỉ ra được các hàng phím trong khu vực chính của bàn phím máy tính.',
        relatedKnowledgeIds: ['K1'],
        sourceSection: 'YCCĐ 1',
      },
      {
        id: 'Y2',
        outcome: 'Học sinh xác định được hai phím có gờ F, J và hiểu được vai trò làm mốc đặt tay của hai phím này.',
        relatedKnowledgeIds: ['K2'],
        sourceSection: 'YCCĐ 2',
      },
      {
        id: 'Y3',
        outcome: 'Học sinh thực hiện đúng tư thế và đặt đúng 8 ngón tay xuất phát trên hàng phím cơ sở khi gõ phím.',
        relatedKnowledgeIds: ['K3'],
        sourceSection: 'YCCĐ 3',
      },
    ],
    questionThemes: [
      {
        id: 'C1',
        theme: 'Tên gọi và vị trí của các hàng phím trong khu vực chính bàn phím máy vi tính',
        relatedKnowledgeId: 'K1',
        relatedOutcomeId: 'Y1',
        testableConcept: 'Cấu tạo các hàng phím',
      },
      {
        id: 'C2',
        theme: 'Đặc điểm nhận biết của hai phím có gờ F và J bằng xúc giác và ngón tay trỏ phụ trách',
        relatedKnowledgeId: 'K2',
        relatedOutcomeId: 'Y2',
        testableConcept: 'Hai phím có gờ F và J',
      },
      {
        id: 'C3',
        theme: 'Phân công chính xác từng ngón tay phụ trách các phím xuất phát: A-S-D-F và J-K-L-; cùng phím cách Spacebar',
        relatedKnowledgeId: 'K3',
        relatedOutcomeId: 'Y3',
        testableConcept: 'Phân công ngón tay trên hàng phím cơ sở',
      },
    ],
    rawSummary: 'Bài học trang bị cho học sinh lớp 3 cấu trúc khu vực chính của bàn phím, nhận diện hai phím mốc có gờ F và J trên hàng phím cơ sở và rèn luyện thói quen xuất phát ngón tay đúng quy chuẩn khi gõ bàn phím.',
    uncertaintiesOrWarnings: [],
  },

  // ==========================================
  // LỚP 4
  // ==========================================
  // Bài 2: Gõ bàn phím đúng cách
  'g4_l02_go_ban_phim': {
    lessonTitle: 'Bài 2. Gõ bàn phím đúng cách',
    grade: 'Lớp 4',
    sourceDescription: 'SGK Tin học 4 - Kết nối tri thức (Chủ đề 1: Máy tính và em - Bài 2)',
    coreKnowledge: [
      {
        id: 'K1',
        content: 'Lợi ích của kỹ thuật gõ 10 ngón: Tăng tốc độ gõ chữ, tăng độ chính xác, không cần nhìn bàn phím và giảm mỏi mắt, mỏi cổ tay.',
        sourceSection: 'Mục 1. Lợi ích gõ mười ngón (SGK tr. 10)',
      },
      {
        id: 'K2',
        content: 'Phạm vi phụ trách của từng ngón tay khi vươn lên hàng phím trên và đưa xuống hàng phím dưới từ căn cứ địa hàng phím cơ sở.',
        sourceSection: 'Mục 2. Phân công ngón tay gõ các phím (SGK tr. 12)',
      },
      {
        id: 'K3',
        content: 'Tư thế ngồi gõ phím chuẩn: Lưng thẳng, mắt cách màn hình 50-70cm, cánh tay tạo góc vuông, ngón tay cong tự nhiên trên phím.',
        sourceSection: 'Mục 3. Tư thế ngồi và thao tác gõ (SGK tr. 14)',
      },
    ],
    learningOutcomes: [
      {
        id: 'Y1',
        outcome: 'Học sinh nêu được ưu điểm vượt trội của việc gõ bàn phím bằng 10 ngón so với thói quen gõ bằng 2 ngón.',
        relatedKnowledgeIds: ['K1'],
        sourceSection: 'YCCĐ 1',
      },
      {
        id: 'Y2',
        outcome: 'Học sinh xác định được ngón tay nào phụ trách vươn lên gõ các phím ở hàng trên và hàng dưới.',
        relatedKnowledgeIds: ['K2'],
        sourceSection: 'YCCĐ 2',
      },
      {
        id: 'Y3',
        outcome: 'Học sinh thực hành gõ phím đúng tư thế ngồi và đưa ngón tay trở về hàng phím cơ sở sau mỗi thao tác gõ.',
        relatedKnowledgeIds: ['K2', 'K3'],
        sourceSection: 'YCCĐ 3',
      },
    ],
    questionThemes: [
      {
        id: 'C1',
        theme: 'Ưu điểm của kỹ năng gõ mười ngón và tác hại của thói quen nhìn chằm chằm vào bàn phím khi soạn thảo',
        relatedKnowledgeId: 'K1',
        relatedOutcomeId: 'Y1',
        testableConcept: 'Lợi ích của gõ mười ngón',
      },
      {
        id: 'C2',
        theme: 'Bản đồ phân công ngón tay cho các phím hàng trên (Q, W, E, R, T, Y, U, I, O, P) và hàng dưới (Z, X, C, V, B, N, M)',
        relatedKnowledgeId: 'K2',
        relatedOutcomeId: 'Y2',
        testableConcept: 'Phạm vi di chuyển của các ngón tay',
      },
      {
        id: 'C3',
        theme: 'Quy tắc vàng: Sau khi vươn ngón tay gõ xong phím ở hàng trên/dưới phải ngay lập tức rút ngón tay về hàng phím cơ sở',
        relatedKnowledgeId: 'K3',
        relatedOutcomeId: 'Y3',
        testableConcept: 'Quy tắc hồi vị ngón tay về hàng cơ sở',
      },
    ],
    rawSummary: 'Bài học phát triển kỹ năng gõ bàn phím bằng 10 ngón cho học sinh lớp 4, củng cố bản đồ phân công ngón tay khi vươn tới các hàng phím và rèn luyện thói quen hồi vị về hàng phím cơ sở để đạt tốc độ gõ tối ưu.',
    uncertaintiesOrWarnings: [],
  },
};

/**
 * Chuẩn hóa số bài và tên bài để đối chiếu chính xác (không khớp nhầm bài).
 */
export function extractLessonNumberToken(text: string): string | null {
  if (!text) return null;
  const m = text.match(/bài\s*(\d+\s*[a-b]?)/i) || text.match(/bai\s*(\d+\s*[a-b]?)/i);
  if (!m) return null;
  return m[1].replace(/\s+/g, '').toUpperCase();
}

export function cleanLessonTitleCore(text: string): string {
  return (text || '')
    .replace(/^Bài\s*\d+\s*[A-B]?[\.\:\-\s]*/i, '')
    .replace(/^Bai\s*\d+\s*[A-B]?[\.\:\-\s]*/i, '')
    .trim()
    .toLowerCase();
}

/**
 * Kiểm tra xem bài học có dữ liệu phân tích chi tiết đã thẩm định trong VERIFIED_LESSON_ANALYSIS hay không.
 * Chỉ khớp khi ĐÚNG cả khối lớp VÀ đúng số bài / tên bài cụ thể.
 */
export function hasExactVerifiedCurriculumAnalysis(
  grade: string,
  lessonTitle: string
): UnifiedLessonAnalysis | null {
  const gNum = (grade || '').replace(/[^0-9]/g, '');
  const reqNum = extractLessonNumberToken(lessonTitle);
  const reqCore = cleanLessonTitleCore(lessonTitle);

  for (const entry of Object.values(VERIFIED_LESSON_ANALYSIS)) {
    const entryGNum = (entry.grade || '').replace(/[^0-9]/g, '');
    if (gNum && entryGNum && gNum !== entryGNum) continue;

    if (entry.lessonTitle.trim().toLowerCase() === (lessonTitle || '').trim().toLowerCase()) {
      return entry;
    }

    const entryNum = extractLessonNumberToken(entry.lessonTitle);
    const entryCore = cleanLessonTitleCore(entry.lessonTitle);

    // If both specify lesson numbers, they MUST match
    if (reqNum && entryNum) {
      if (reqNum === entryNum) {
        return entry;
      }
      continue;
    }

    if (reqCore && entryCore && (reqCore === entryCore || (reqCore.length >= 8 && entryCore === reqCore))) {
      return entry;
    }
  }

  return null;
}

/**
 * Tra cứu phân tích sư phạm chuẩn xác cho một bài học.
 * Tuyệt đối KHÔNG tự suy đoán hay sinh nội dung chung chung khi bài học chưa có dữ liệu thẩm định.
 */
export function getVerifiedPedagogicalAnalysis(grade: string, lessonTitle: string): UnifiedLessonAnalysis | null {
  return hasExactVerifiedCurriculumAnalysis(grade, lessonTitle);
}
