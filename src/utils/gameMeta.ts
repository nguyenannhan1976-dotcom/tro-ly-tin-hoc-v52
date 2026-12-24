import type { GameItem, GameType } from '../types/index.ts';

export type GameDataBucket =
  | 'questions'
  | 'memoryPairs'
  | 'matchingPairs'
  | 'sequenceItems'
  | 'crosswordItems';

export interface GameTypeMeta {
  id: GameType;
  name: string;
  shortName: string;
  emoji: string;
  desc: string;
  dataBucket: GameDataBucket;
  unitLabel: string;
  defaultTimeSeconds: number;
  countSelectLabel: string;
  readyHeading: string;
  teacherSheetTitle: string;
  copyButtonLabel: string;
  accentGradient: string;
}

export const GAME_TYPE_LIST: GameTypeMeta[] = [
  {
    id: 'speed_quiz',
    name: '⚡ 1. Ai nhanh hơn',
    shortName: 'Ai nhanh hơn',
    emoji: '⚡',
    desc: 'Trả lời nhanh tay nhận thưởng tốc độ',
    dataBucket: 'questions',
    unitLabel: 'câu hỏi',
    defaultTimeSeconds: 15,
    countSelectLabel: 'Số lượng câu hỏi',
    readyHeading: 'SẴN SÀNG TĂNG TỐC — AI NHANH HƠN!',
    teacherSheetTitle: 'BỘ CÂU HỎI & ĐÁP ÁN DÀNH CHO GIÁO VIÊN',
    copyButtonLabel: 'Sao chép câu hỏi',
    accentGradient: 'from-amber-500 to-orange-500',
  },
  {
    id: 'matching',
    name: '🧩 2. Ghép đôi kiến thức',
    shortName: 'Ghép đôi kiến thức',
    emoji: '🧩',
    desc: 'Nối dây giữa 2 cột khái niệm & đáp án',
    dataBucket: 'matchingPairs',
    unitLabel: 'cặp ghép',
    defaultTimeSeconds: 20,
    countSelectLabel: 'Số lượng cặp ghép',
    readyHeading: 'SẴN SÀNG NỐI CẶP KIẾN THỨC!',
    teacherSheetTitle: 'BỘ CẶP GHÉP NỐI DÀNH CHO GIÁO VIÊN',
    copyButtonLabel: 'Sao chép cặp ghép',
    accentGradient: 'from-indigo-500 to-violet-500',
  },
  {
    id: 'treasure_hunt',
    name: '🔓 3. Ô cửa bí mật',
    shortName: 'Ô cửa bí mật',
    emoji: '🔓',
    desc: 'Mở từng cánh cửa săn kho báu tri thức',
    dataBucket: 'questions',
    unitLabel: 'ô cửa',
    defaultTimeSeconds: 20,
    countSelectLabel: 'Số lượng ô cửa bí mật',
    readyHeading: 'SẴN SÀNG MỞ Ô CỬA BÍ MẬT!',
    teacherSheetTitle: 'BỘ CÂU HỎI Ô CỬA BÍ MẬT DÀNH CHO GIÁO VIÊN',
    copyButtonLabel: 'Sao chép câu hỏi',
    accentGradient: 'from-amber-500 to-yellow-500',
  },
  {
    id: 'spin_wheel',
    name: '🎡 4. Vòng quay may mắn',
    shortName: 'Vòng quay may mắn',
    emoji: '🎡',
    desc: 'Quay vòng quay nhiều màu chọn câu ngẫu nhiên',
    dataBucket: 'questions',
    unitLabel: 'ô quay',
    defaultTimeSeconds: 20,
    countSelectLabel: 'Số lượng ô trên vòng quay',
    readyHeading: 'SẴN SÀNG QUAY VÒNG QUAY MAY MẮN!',
    teacherSheetTitle: 'BỘ CÂU HỎI VÒNG QUAY DÀNH CHO GIÁO VIÊN',
    copyButtonLabel: 'Sao chép câu hỏi',
    accentGradient: 'from-pink-500 to-indigo-500',
  },
  {
    id: 'fishing',
    name: '🎣 5. Kéo thả đáp án',
    shortName: 'Kéo thả đáp án',
    emoji: '🎣',
    desc: 'Kéo chú cá đáp án đúng thả vào giỏ',
    dataBucket: 'questions',
    unitLabel: 'lượt thả',
    defaultTimeSeconds: 20,
    countSelectLabel: 'Số lượng câu kéo thả',
    readyHeading: 'SẴN SÀNG KÉO THẢ ĐÁP ÁN!',
    teacherSheetTitle: 'BỘ CÂU HỎI KÉO THẢ DÀNH CHO GIÁO VIÊN',
    copyButtonLabel: 'Sao chép câu hỏi',
    accentGradient: 'from-cyan-500 to-blue-600',
  },
  {
    id: 'rocket_race',
    name: '🚀 6. Sắp xếp đúng thứ tự',
    shortName: 'Sắp xếp đúng thứ tự',
    emoji: '🚀',
    desc: 'Kéo/di chuyển các bước theo đúng quy trình',
    dataBucket: 'sequenceItems',
    unitLabel: 'bài sắp xếp',
    defaultTimeSeconds: 30,
    countSelectLabel: 'Số lượng bài sắp xếp',
    readyHeading: 'SẴN SÀNG SẮP XẾP ĐÚNG THỨ TỰ!',
    teacherSheetTitle: 'BỘ QUY TRÌNH SẮP XẾP THỨ TỰ DÀNH CHO GIÁO VIÊN',
    copyButtonLabel: 'Sao chép quy trình',
    accentGradient: 'from-sky-500 to-indigo-600',
  },
  {
    id: 'car_racing',
    name: '🏎️ 7. Vượt chướng ngại vật',
    shortName: 'Vượt chướng ngại vật',
    emoji: '🏎️',
    desc: 'Lái xe vượt các chặng thử thách về đích',
    dataBucket: 'questions',
    unitLabel: 'chặng đua',
    defaultTimeSeconds: 20,
    countSelectLabel: 'Số lượng chặng đua',
    readyHeading: 'SẴN SÀNG VƯỢT CHƯỚNG NGẠI VẬT!',
    teacherSheetTitle: 'BỘ THỬ THÁCH ĐƯỜNG ĐUA DÀNH CHO GIÁO VIÊN',
    copyButtonLabel: 'Sao chép câu hỏi',
    accentGradient: 'from-emerald-500 to-teal-600',
  },
  {
    id: 'golden_bell',
    name: '🔔 8. Thử thách kiến thức',
    shortName: 'Thử thách kiến thức',
    emoji: '🔔',
    desc: 'Rung chuông vàng với 3 tim & quyền trợ giúp',
    dataBucket: 'questions',
    unitLabel: 'thử thách',
    defaultTimeSeconds: 25,
    countSelectLabel: 'Số lượng câu thử thách',
    readyHeading: 'SẴN SÀNG RUNG CHUÔNG VÀNG!',
    teacherSheetTitle: 'BỘ CÂU HỎI RUNG CHUÔNG VÀNG DÀNH CHO GIÁO VIÊN',
    copyButtonLabel: 'Sao chép câu hỏi',
    accentGradient: 'from-yellow-500 to-amber-600',
  },
  {
    id: 'crossword',
    name: '🔤 9. Ô chữ công nghệ',
    shortName: 'Ô chữ công nghệ',
    emoji: '🔤',
    desc: 'Lưới ô chữ tương tác kèm gợi ý & nhập chữ',
    dataBucket: 'crosswordItems',
    unitLabel: 'từ khóa',
    defaultTimeSeconds: 40,
    countSelectLabel: 'Số lượng từ khóa ô chữ',
    readyHeading: 'SẴN SÀNG GIẢI Ô CHỮ CÔNG NGHỆ!',
    teacherSheetTitle: 'BỘ TỪ KHÓA & GỢI Ý Ô CHỮ DÀNH CHO GIÁO VIÊN',
    copyButtonLabel: 'Sao chép ô chữ',
    accentGradient: 'from-teal-500 to-emerald-600',
  },
  {
    id: 'memory_card',
    name: '🃏 10. Lật thẻ ghép đôi',
    shortName: 'Lật thẻ ghép đôi',
    emoji: '🃏',
    desc: 'Úp, lật và tìm các cặp thẻ kiến thức khớp nhau',
    dataBucket: 'memoryPairs',
    unitLabel: 'cặp thẻ',
    defaultTimeSeconds: 20,
    countSelectLabel: 'Số lượng cặp thẻ',
    readyHeading: 'SẴN SÀNG LẬT THẺ GHÉP ĐÔI!',
    teacherSheetTitle: 'BỘ CẶP THẺ LẬT GHÉP ĐÔI DÀNH CHO GIÁO VIÊN',
    copyButtonLabel: 'Sao chép cặp thẻ',
    accentGradient: 'from-purple-500 to-indigo-600',
  },
];

export const GAME_TYPE_MAP: Record<GameType, GameTypeMeta> = GAME_TYPE_LIST.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<GameType, GameTypeMeta>
);

export function getGameTypeMeta(gameType?: GameType | string): GameTypeMeta {
  if (gameType && gameType in GAME_TYPE_MAP) {
    return GAME_TYPE_MAP[gameType as GameType];
  }
  return GAME_TYPE_MAP.speed_quiz;
}

export function getGameDataBucket(gameType?: GameType | string): GameDataBucket {
  return getGameTypeMeta(gameType).dataBucket;
}

export function getGameItemCount(game?: Partial<GameItem> | null): number {
  if (!game) return 0;
  const bucket = getGameDataBucket(game.gameType);
  if (bucket === 'memoryPairs') return Array.isArray(game.memoryPairs) ? game.memoryPairs.length : 0;
  if (bucket === 'matchingPairs') return Array.isArray(game.matchingPairs) ? game.matchingPairs.length : 0;
  if (bucket === 'sequenceItems') return Array.isArray(game.sequenceItems) ? game.sequenceItems.length : 0;
  if (bucket === 'crosswordItems') return Array.isArray(game.crosswordItems) ? game.crosswordItems.length : 0;
  return Array.isArray(game.questions) ? game.questions.length : 0;
}

/**
 * Strictly validates that a game contains playable data for its OWN gameType bucket.
 * Never treats MCQ questions as valid content for specialized games.
 */
export function hasValidGameContent(game?: Partial<GameItem> | null): boolean {
  return getGameItemCount(game) > 0;
}

export function getGameCountBadgeText(game?: Partial<GameItem> | null): string {
  if (!game) return '0 mục';
  const meta = getGameTypeMeta(game.gameType);
  const count = getGameItemCount(game);
  if (game.gameType === 'memory_card') {
    return `${count} cặp (${count * 2} thẻ)`;
  }
  return `${count} ${meta.unitLabel}`;
}

export function normalizeVietnameseForCrossword(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}
