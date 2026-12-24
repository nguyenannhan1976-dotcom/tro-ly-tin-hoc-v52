import type { StudentGameAnswerRecord } from '../../types';

export type GameSoundEffectType =
  | 'click'
  | 'flip'
  | 'correct'
  | 'wrong'
  | 'fanfare'
  | 'tick'
  | 'splash'
  | 'bell'
  | 'boost';

export interface GameCompletionStats {
  score: number;
  correctCount: number;
  totalQuestions: number;
  totalMoves?: number;
  elapsedSeconds: number;
  maxStreak: number;
  answersLog: StudentGameAnswerRecord[];
}

export interface SharedGameBoardProps {
  difficulty?: 'Dễ' | 'Vừa' | 'Thử thách';
  timePerQuestionSeconds?: number;
  soundEnabled?: boolean;
  mode: 'teacher' | 'student';
  sessionKey?: string | number;
  avatar?: string;
  hideCompletionCard?: boolean;
  onPlaySound?: (type: GameSoundEffectType) => void;
  onScoreChange?: (stats: {
    score: number;
    streak: number;
    progressCount: number;
    elapsedSeconds: number;
    moves?: number;
  }) => void;
  onComplete?: (stats: GameCompletionStats) => void;
  onPublishAndShare?: () => void;
  onOpenLeaderboard?: () => void;
}
