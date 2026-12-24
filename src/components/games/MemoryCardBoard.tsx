import React from 'react';
import {
  CheckCircle,
  Clock,
  Flame,
  RotateCcw,
  Share2,
  Sparkles,
  Trophy,
  MousePointerClick,
  Layers,
} from 'lucide-react';
import type { MemoryCardPair, StudentGameAnswerRecord } from '../../types';
import { sfx } from '../../utils/audioEffects';
import {
  MemoryDeckCard,
  buildMemoryDeck,
  calculateMemoryAccuracy,
  calculateMemoryPairPoints,
  evaluateMemoryMatch,
  getCardKindMeta,
  getMemoryGridClass,
  getPairTypeLabel,
} from '../../utils/memoryCardUtils';

export interface MemoryGameCompletionStats {
  score: number;
  matchedPairs: number;
  totalPairs: number;
  totalMoves: number;
  elapsedSeconds: number;
  maxStreak: number;
  answersLog: StudentGameAnswerRecord[];
}

interface MemoryCardBoardProps {
  pairs: MemoryCardPair[];
  difficulty?: 'Dễ' | 'Vừa' | 'Thử thách';
  soundEnabled?: boolean;
  mode: 'teacher' | 'student';
  sessionKey?: string | number;
  onScoreChange?: (score: number, streak: number, matchedCount: number, moves: number, elapsedSeconds: number) => void;
  onPlaySound?: (type: 'flip' | 'correct' | 'wrong' | 'fanfare') => void;
  onComplete?: (stats: MemoryGameCompletionStats) => void;
  onPublishAndShare?: () => void;
  onOpenLeaderboard?: () => void;
  hideCompletionCard?: boolean;
}

export const MemoryCardBoard: React.FC<MemoryCardBoardProps> = ({
  pairs,
  difficulty = 'Vừa',
  soundEnabled = true,
  mode,
  sessionKey,
  onScoreChange,
  onPlaySound,
  onComplete,
  onPublishAndShare,
  onOpenLeaderboard,
  hideCompletionCard = false,
}) => {
  const [deck, setDeck] = React.useState<MemoryDeckCard[]>(() => buildMemoryDeck(pairs));
  const [flippedUids, setFlippedUids] = React.useState<string[]>([]);
  const [matchedPairIds, setMatchedPairIds] = React.useState<string[]>([]);
  const [mismatchUids, setMismatchUids] = React.useState<string[]>([]);
  const [isLocked, setIsLocked] = React.useState(false);

  const [moves, setMoves] = React.useState(0);
  const [score, setScore] = React.useState(0);
  const [streak, setStreak] = React.useState(0);
  const [maxStreak, setMaxStreak] = React.useState(0);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const [isCompleted, setIsCompleted] = React.useState(false);
  const [feedbackBanner, setFeedbackBanner] = React.useState<{
    type: 'match' | 'mismatch';
    title: string;
    detail: string;
  } | null>(null);
  const [answersLog, setAnswersLog] = React.useState<StudentGameAnswerRecord[]>([]);

  const pairAttemptsRef = React.useRef<Record<string, number>>({});
  const wrongAttemptsMapRef = React.useRef<Record<string, string[]>>({});
  const startedAtRef = React.useRef<number>(Date.now());
  const timeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const play = React.useCallback(
    (type: 'flip' | 'correct' | 'wrong' | 'fanfare') => {
      if (!soundEnabled) return;
      if (onPlaySound) {
        onPlaySound(type);
        return;
      }
      if (type === 'flip') sfx.playFlip();
      else if (type === 'correct') sfx.playCorrect();
      else if (type === 'wrong') sfx.playWrong();
      else if (type === 'fanfare') sfx.playFanfare();
    },
    [soundEnabled, onPlaySound]
  );

  const resetBoard = React.useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    setDeck(buildMemoryDeck(pairs));
    setFlippedUids([]);
    setMatchedPairIds([]);
    setMismatchUids([]);
    setIsLocked(false);
    setMoves(0);
    setScore(0);
    setStreak(0);
    setMaxStreak(0);
    setElapsedSeconds(0);
    setIsCompleted(false);
    setFeedbackBanner(null);
    setAnswersLog([]);
    pairAttemptsRef.current = {};
    wrongAttemptsMapRef.current = {};
    startedAtRef.current = Date.now();
  }, [pairs]);

  // Reset board when pairs list or sessionKey changes
  const pairSignature = React.useMemo(
    () => pairs.map((p) => `${p.id}:${p.cardA.text}:${p.cardB.text}`).join('|'),
    [pairs]
  );

  React.useEffect(() => {
    resetBoard();
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, [pairSignature, sessionKey, resetBoard]);

  // Elapsed stopwatch while game is active
  React.useEffect(() => {
    if (isCompleted || pairs.length === 0) return;
    const interval = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, [isCompleted, pairs.length, sessionKey]);

  const onScoreChangeRef = React.useRef(onScoreChange);
  onScoreChangeRef.current = onScoreChange;

  // Notify parent container of live stats
  React.useEffect(() => {
    onScoreChangeRef.current?.(score, streak, matchedPairIds.length, moves, elapsedSeconds);
  }, [score, streak, matchedPairIds.length, moves, elapsedSeconds]);

  const handleCardClick = (card: MemoryDeckCard) => {
    if (isLocked || isCompleted) return;
    if (flippedUids.includes(card.uid) || matchedPairIds.includes(card.pairId)) return;

    play('flip');

    if (flippedUids.length === 0) {
      setFeedbackBanner(null);
      setFlippedUids([card.uid]);
      return;
    }

    if (flippedUids.length === 1) {
      const firstCard = deck.find((c) => c.uid === flippedUids[0]);
      if (!firstCard || firstCard.uid === card.uid) return;

      const nextMoves = moves + 1;
      setMoves(nextMoves);
      setFlippedUids([firstCard.uid, card.uid]);
      setIsLocked(true);

      const isMatch = evaluateMemoryMatch(firstCard, card);

      if (isMatch) {
        const { points, nextStreak } = calculateMemoryPairPoints(streak, difficulty);
        const nextScore = score + points;
        const nextMaxStreak = Math.max(maxStreak, nextStreak);
        const nextMatched = [...matchedPairIds, card.pairId];
        const elapsedNow = Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000));
        const pairObj = pairs.find((p) => p.id === card.pairId);
        const wrongAttemptsCount = pairAttemptsRef.current[card.pairId] || 0;
        const hadWrongBefore = wrongAttemptsCount > 0;
        const wrongList = wrongAttemptsMapRef.current[card.pairId] || [];

        const record: StudentGameAnswerRecord = {
          questionId: card.pairId,
          question: `${getPairTypeLabel(card.pairType)}: ${pairObj?.cardA.text || firstCard.text}`,
          selectedAnswer: pairObj?.cardB.text || card.text,
          correctAnswer: pairObj?.cardB.text || card.text,
          isCorrect: !hadWrongBefore,
          itemType: 'memory_card',
          attemptCount: wrongAttemptsCount + 1,
          ...(wrongList.length > 0 ? { wrongAttempts: wrongList.slice(0, 8) } : {}),
          ...(card.explanation ? { explanation: card.explanation } : {}),
          ...(pairObj?.sourceCitation ? { sourceCitation: pairObj.sourceCitation } : {}),
          ...(pairObj?.knowledgeId ? { knowledgeId: pairObj.knowledgeId } : {}),
          timeSeconds: elapsedNow,
        };
        const nextLog = [...answersLog, record];

        setScore(nextScore);
        setStreak(nextStreak);
        setMaxStreak(nextMaxStreak);
        setMatchedPairIds(nextMatched);
        setAnswersLog(nextLog);
        setFeedbackBanner({
          type: 'match',
          title: `Ghép đúng cặp! +${points} điểm${nextStreak > 1 ? ` (Combo x${nextStreak})` : ''}`,
          detail: card.explanation,
        });
        play('correct');

        timeoutRef.current = setTimeout(() => {
          setFlippedUids([]);
          setIsLocked(false);

          if (nextMatched.length === pairs.length) {
            setIsCompleted(true);
            setElapsedSeconds(elapsedNow);
            play('fanfare');
            onComplete?.({
              score: nextScore,
              matchedPairs: nextMatched.length,
              totalPairs: pairs.length,
              totalMoves: nextMoves,
              elapsedSeconds: elapsedNow,
              maxStreak: nextMaxStreak,
              answersLog: nextLog,
            });
          }
        }, 650);
      } else {
        // Track mistakes & exact wrong pairings per involved pair for honest assessment
        pairAttemptsRef.current[firstCard.pairId] = (pairAttemptsRef.current[firstCard.pairId] || 0) + 1;
        pairAttemptsRef.current[card.pairId] = (pairAttemptsRef.current[card.pairId] || 0) + 1;
        const pushWrong = (pairId: string, desc: string) => {
          const prev = wrongAttemptsMapRef.current[pairId] || [];
          if (!prev.includes(desc) && prev.length < 8) {
            wrongAttemptsMapRef.current[pairId] = [...prev, desc];
          }
        };
        pushWrong(firstCard.pairId, `Ghép nhầm "${firstCard.text}" ↔ "${card.text}"`);
        pushWrong(card.pairId, `Ghép nhầm "${card.text}" ↔ "${firstCard.text}"`);

        setMismatchUids([firstCard.uid, card.uid]);
        setStreak(0);
        setFeedbackBanner({
          type: 'mismatch',
          title: 'Chưa ghép đúng cặp rồi!',
          detail: 'Em hãy ghi nhớ vị trí 2 thẻ vừa mở và thử lật lại nhé.',
        });
        play('wrong');

        timeoutRef.current = setTimeout(() => {
          setFlippedUids([]);
          setMismatchUids([]);
          setIsLocked(false);
        }, 1050);
      }
    }
  };

  const accuracy = calculateMemoryAccuracy(pairs.length, moves);
  const matchedCount = matchedPairIds.length;
  const totalPairs = pairs.length;
  const gridClass = getMemoryGridClass(deck.length);

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
  };

  return (
    <div className="space-y-5" data-testid="memory-card-board">
      {/* Live Stats Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 p-3.5 rounded-2xl bg-white border border-indigo-200/80 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-black">
            <Layers className="w-3.5 h-3.5 text-emerald-600" />
            <span data-testid="memory-matched-counter">
              Đã ghép: {matchedCount}/{totalPairs} cặp
            </span>
          </div>

          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-xs font-black">
            <MousePointerClick className="w-3.5 h-3.5 text-sky-600" />
            <span data-testid="memory-moves-counter">Lượt lật: {moves}</span>
          </div>

          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-black">
            <Trophy className="w-3.5 h-3.5 text-amber-600" />
            <span data-testid="memory-score-counter">{score} điểm</span>
          </div>

          {streak > 1 && (
            <div className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-orange-100 border border-orange-300 text-orange-800 text-xs font-black animate-bounce">
              <Flame className="w-3.5 h-3.5" />
              <span>Combo x{streak}</span>
            </div>
          )}

          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 text-xs font-black">
            <Clock className="w-3.5 h-3.5 text-slate-500" />
            <span>{formatTime(elapsedSeconds)}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            play('flip');
            resetBoard();
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Trộn lại & Chơi mới</span>
        </button>
      </div>

      {/* Feedback Banner */}
      {feedbackBanner && !isCompleted && (
        <div
          className={`p-3.5 rounded-2xl border text-xs sm:text-sm flex items-start gap-2.5 transition-all ${
            feedbackBanner.type === 'match'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
              : 'bg-rose-50 border-rose-300 text-rose-950'
          }`}
        >
          <Sparkles
            className={`w-4 h-4 shrink-0 mt-0.5 ${
              feedbackBanner.type === 'match' ? 'text-emerald-600' : 'text-rose-500'
            }`}
          />
          <div>
            <p className="font-black">{feedbackBanner.title}</p>
            <p className="text-xs opacity-90 mt-0.5">{feedbackBanner.detail}</p>
          </div>
        </div>
      )}

      {/* Progress Bar */}
      <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
        <div
          className="h-full bg-linear-to-r from-emerald-500 via-teal-500 to-sky-500 transition-all duration-300"
          style={{ width: `${totalPairs > 0 ? Math.round((matchedCount / totalPairs) * 100) : 0}%` }}
        />
      </div>

      {/* Shuffled 3D Flip Card Grid */}
      <div className={`grid ${gridClass} gap-3 sm:gap-4`}>
        {deck.map((card, index) => {
          const isMatched = matchedPairIds.includes(card.pairId);
          const isFlipped = flippedUids.includes(card.uid) || isMatched;
          const isMismatch = mismatchUids.includes(card.uid);
          const kindMeta = getCardKindMeta(card.cardKind);

          return (
            <button
              key={card.uid}
              type="button"
              data-testid={`memory-card-${index}`}
              data-pair-id={card.pairId}
              data-card-side={card.side}
              data-flipped={isFlipped ? 'true' : 'false'}
              data-matched={isMatched ? 'true' : 'false'}
              disabled={isMatched || isLocked || isCompleted}
              onClick={() => handleCardClick(card)}
              className="group relative w-full h-36 sm:h-40 md:h-44 [perspective:1000px] focus:outline-hidden cursor-pointer disabled:cursor-default"
              aria-label={isFlipped ? `Thẻ ${index + 1}: ${card.text}` : `Úp - Thẻ số ${index + 1}`}
            >
              <div
                className={`relative w-full h-full transition-transform duration-500 [transform-style:preserve-3d] ${
                  isFlipped ? '[transform:rotateY(180deg)]' : ''
                }`}
              >
                {/* Card Back (Face Down) */}
                <div className="absolute inset-0 rounded-2xl border-2 border-indigo-400/80 bg-linear-to-br from-indigo-600 via-teal-600 to-emerald-600 text-white shadow-md hover:shadow-xl hover:-translate-y-0.5 transition-all flex flex-col items-center justify-center p-3 [backface-visibility:hidden]">
                  <span className="w-8 h-8 rounded-xl bg-white/20 border border-white/30 flex items-center justify-center text-xs font-black mb-1.5">
                    {index + 1}
                  </span>
                  <span className="text-2xl sm:text-3xl select-none">🃏</span>
                  <span className="text-[11px] font-bold text-white/90 mt-1">Chạm để lật</span>
                </div>

                {/* Card Front (Revealed) */}
                <div
                  className={`absolute inset-0 rounded-2xl border-2 p-2.5 sm:p-3 flex flex-col items-center justify-between text-center shadow-md [backface-visibility:hidden] [transform:rotateY(180deg)] bg-linear-to-b ${
                    isMatched
                      ? 'from-emerald-50 to-emerald-100/80 border-emerald-500 ring-2 ring-emerald-300/70'
                      : isMismatch
                      ? 'from-rose-50 to-rose-100 border-rose-500 ring-2 ring-rose-300/70 animate-pulse'
                      : kindMeta.surfaceClass
                  }`}
                >
                  <div className="w-full flex items-center justify-between gap-1">
                    <span
                      className={`px-1.5 py-0.5 rounded-md border text-[9px] font-black uppercase tracking-tight ${
                        isMatched ? 'bg-emerald-200 text-emerald-900 border-emerald-300' : kindMeta.badgeClass
                      }`}
                    >
                      {kindMeta.label}
                    </span>
                    {isMatched && <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />}
                  </div>

                  <div className="flex-1 flex flex-col items-center justify-center gap-1 overflow-hidden px-0.5">
                    {card.icon && (
                      <span
                        className={`${
                          card.cardKind === 'image' ? 'text-3xl sm:text-4xl' : 'text-lg sm:text-xl'
                        } leading-none select-none`}
                      >
                        {card.icon}
                      </span>
                    )}
                    <p
                      className={`font-extrabold text-slate-900 leading-snug break-words overflow-y-auto max-h-24 ${
                        card.text.length > 55
                          ? 'text-[10px] sm:text-[11px]'
                          : card.text.length > 30
                          ? 'text-[11px] sm:text-xs'
                          : 'text-xs sm:text-sm'
                      }`}
                    >
                      {card.text}
                    </p>
                  </div>

                  <span className="text-[9px] font-bold text-slate-400">
                    {isMatched ? 'Đã ghép đúng' : `Thẻ #${index + 1}`}
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Built-in Completion Banner (teacher preview mode; student mode uses portal podium + save flow) */}
      {isCompleted && !hideCompletionCard && (
        <div
          data-testid="memory-completion-banner"
          className="p-6 sm:p-8 rounded-3xl bg-linear-to-r from-emerald-600 via-teal-600 to-indigo-600 text-white shadow-xl text-center space-y-5"
        >
          <div className="text-5xl animate-bounce">🎉</div>
          <div>
            <h3 className="text-2xl sm:text-3xl font-black uppercase tracking-tight">
              HOÀN THÀNH GHÉP ĐÔI XUẤT SẮC!
            </h3>
            <p className="text-xs sm:text-sm text-white/90 mt-1">
              Đã tìm đủ {totalPairs}/{totalPairs} cặp thẻ kiến thức trong {moves} lượt lật ({formatTime(elapsedSeconds)})!
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-w-2xl mx-auto">
            <div className="p-3 rounded-2xl bg-white/15 border border-white/25 backdrop-blur-xs">
              <span className="text-[10px] font-bold uppercase text-amber-200 block">Tổng điểm</span>
              <span className="text-2xl font-black text-amber-300">{score}</span>
            </div>
            <div className="p-3 rounded-2xl bg-white/15 border border-white/25 backdrop-blur-xs">
              <span className="text-[10px] font-bold uppercase text-white/80 block">Số lượt lật</span>
              <span className="text-2xl font-black">{moves}</span>
            </div>
            <div className="p-3 rounded-2xl bg-white/15 border border-white/25 backdrop-blur-xs">
              <span className="text-[10px] font-bold uppercase text-white/80 block">Độ chính xác</span>
              <span className="text-2xl font-black">{accuracy}%</span>
            </div>
            <div className="p-3 rounded-2xl bg-white/15 border border-white/25 backdrop-blur-xs">
              <span className="text-[10px] font-bold uppercase text-white/80 block">Thời gian</span>
              <span className="text-2xl font-black">{formatTime(elapsedSeconds)}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            {mode === 'teacher' && onPublishAndShare && (
              <button
                type="button"
                onClick={onPublishAndShare}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs sm:text-sm shadow-md cursor-pointer"
              >
                <Share2 className="w-4 h-4" />
                <span>Xuất bản & Tạo link cho học sinh</span>
              </button>
            )}

            {mode === 'teacher' && onOpenLeaderboard && (
              <button
                type="button"
                onClick={onOpenLeaderboard}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-white/20 hover:bg-white/30 text-white font-extrabold text-xs sm:text-sm border border-white/30 cursor-pointer"
              >
                <Trophy className="w-4 h-4 text-amber-300" />
                <span>Xem bảng xếp hạng lớp</span>
              </button>
            )}

            <button
              type="button"
              onClick={resetBoard}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-white text-emerald-800 hover:bg-emerald-50 font-extrabold text-xs sm:text-sm shadow-md cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Chơi lại (trộn thẻ mới)</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
