import React from 'react';
import { AlertTriangle, Sparkles } from 'lucide-react';
import type { GameItem } from '../../types';
import { getGameTypeMeta, hasValidGameContent } from '../../utils/gameMeta';
import { MemoryCardBoard, type MemoryGameCompletionStats } from './MemoryCardBoard';
import { SpinWheelBoard } from './SpinWheelBoard';
import { MatchingBoard } from './MatchingBoard';
import { TreasureHuntBoard } from './TreasureHuntBoard';
import { DragDropAnswerBoard } from './DragDropAnswerBoard';
import { SequenceOrderBoard } from './SequenceOrderBoard';
import { ObstacleRaceBoard } from './ObstacleRaceBoard';
import { CrosswordBoard } from './CrosswordBoard';
import { SpeedQuizBoard } from './SpeedQuizBoard';
import { GoldenBellBoard } from './GoldenBellBoard';
import type { SharedGameBoardProps } from './types';

interface GameStageRouterProps extends SharedGameBoardProps {
  game: GameItem;
  onRequestRegenerate?: () => void;
}

/**
 * Single source of truth for rendering all 10 interactive game boards.
 * Strictly routes every gameType to its OWN dedicated interactive component.
 * Never falls back silently to generic MCQ when specialized data is missing.
 */
export const GameStageRouter: React.FC<GameStageRouterProps> = ({
  game,
  difficulty,
  timePerQuestionSeconds,
  soundEnabled = true,
  mode,
  sessionKey,
  avatar,
  hideCompletionCard = false,
  onPlaySound,
  onScoreChange,
  onComplete,
  onPublishAndShare,
  onOpenLeaderboard,
  onRequestRegenerate,
}) => {
  const meta = getGameTypeMeta(game.gameType);
  const valid = hasValidGameContent(game);

  const sharedProps: SharedGameBoardProps = {
    difficulty: difficulty || game.difficulty || 'Vừa',
    timePerQuestionSeconds: timePerQuestionSeconds || game.timePerQuestionSeconds || meta.defaultTimeSeconds,
    soundEnabled,
    mode,
    sessionKey,
    avatar,
    hideCompletionCard,
    onPlaySound,
    onScoreChange,
    onComplete,
    onPublishAndShare,
    onOpenLeaderboard,
  };

  const onScoreChangeRef = React.useRef(onScoreChange);
  onScoreChangeRef.current = onScoreChange;

  const handleMemoryScoreChange = React.useCallback(
    (s: number, st: number, matched: number, moves: number, elapsed: number) => {
      onScoreChangeRef.current?.({
        score: s,
        streak: st,
        progressCount: matched,
        moves,
        elapsedSeconds: elapsed,
      });
    },
    []
  );

  if (!valid) {
    return (
      <div
        className="py-10 px-6 max-w-lg mx-auto rounded-3xl bg-amber-50 border-2 border-amber-300 text-center space-y-4 shadow-xs"
        data-testid="invalid-game-bucket-warning"
      >
        <div className="w-14 h-14 rounded-2xl bg-amber-200 text-amber-800 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-8 h-8" />
        </div>
        <h3 className="text-lg font-black text-amber-950">
          Chưa có dữ liệu đúng kiểu "{meta.shortName}"
        </h3>
        <p className="text-xs sm:text-sm text-amber-900 font-medium leading-relaxed">
          {mode === 'teacher'
            ? `Hệ thống tuyệt đối không tự chuyển kiểu "${meta.shortName}" sang trắc nghiệm thông thường. Vui lòng nhấn "Tạo lại trò chơi từ tài liệu" để AI tạo đúng ${meta.unitLabel} bám sát bài học.`
            : `Trò chơi "${meta.shortName}" này chưa có dữ liệu ${meta.unitLabel} hợp lệ. Vui lòng nhờ Thầy/Cô tạo lại và phát hành link mới nhé!`}
        </p>
        {mode === 'teacher' && onRequestRegenerate && (
          <button
            type="button"
            onClick={onRequestRegenerate}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs shadow-md cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>Tạo lại {meta.shortName} ngay</span>
          </button>
        )}
      </div>
    );
  }

  switch (game.gameType) {
    case 'memory_card':
      return (
        <MemoryCardBoard
          pairs={game.memoryPairs || []}
          difficulty={sharedProps.difficulty}
          soundEnabled={soundEnabled}
          mode={mode}
          sessionKey={sessionKey}
          hideCompletionCard={hideCompletionCard}
          onPlaySound={onPlaySound ? (t) => onPlaySound(t) : undefined}
          onScoreChange={onScoreChange ? handleMemoryScoreChange : undefined}
          onComplete={
            onComplete
              ? (stats: MemoryGameCompletionStats) =>
                  onComplete({
                    score: stats.score,
                    correctCount: stats.matchedPairs,
                    totalQuestions: stats.totalPairs,
                    totalMoves: stats.totalMoves,
                    elapsedSeconds: stats.elapsedSeconds,
                    maxStreak: stats.maxStreak,
                    answersLog: stats.answersLog,
                  })
              : undefined
          }
          onPublishAndShare={onPublishAndShare}
          onOpenLeaderboard={onOpenLeaderboard}
        />
      );
    case 'spin_wheel':
      return <SpinWheelBoard questions={game.questions || []} {...sharedProps} />;
    case 'matching':
      return <MatchingBoard pairs={game.matchingPairs || []} {...sharedProps} />;
    case 'treasure_hunt':
      return <TreasureHuntBoard questions={game.questions || []} {...sharedProps} />;
    case 'fishing':
      return <DragDropAnswerBoard questions={game.questions || []} {...sharedProps} />;
    case 'rocket_race':
      return <SequenceOrderBoard tasks={game.sequenceItems || []} {...sharedProps} />;
    case 'car_racing':
      return <ObstacleRaceBoard questions={game.questions || []} {...sharedProps} />;
    case 'crossword':
      return <CrosswordBoard entries={game.crosswordItems || []} {...sharedProps} />;
    case 'golden_bell':
      return <GoldenBellBoard questions={game.questions || []} {...sharedProps} />;
    case 'speed_quiz':
    default:
      return <SpeedQuizBoard questions={game.questions || []} {...sharedProps} />;
  }
};
