import React from 'react';
import {
  CheckCircle,
  XCircle,
  RotateCcw,
  Share2,
  Trophy,
  Timer,
  Flame,
  Lock,
  ChevronRight,
  Sparkles,
} from 'lucide-react';
import type { GameQuestion, StudentGameAnswerRecord } from '../../types';
import { sfx } from '../../utils/audioEffects';
import type { SharedGameBoardProps } from './types';

const DOOR_COLORS = [
  'from-amber-500 to-orange-600',
  'from-indigo-500 to-blue-600',
  'from-emerald-500 to-teal-600',
  'from-rose-500 to-pink-600',
  'from-violet-500 to-purple-600',
  'from-cyan-500 to-sky-600',
];

const TREASURES = ['💎', '👑', '🏆', '⭐', '🎁', '🌟', '🎖️', '💰'];

interface TreasureHuntBoardProps extends SharedGameBoardProps {
  questions: GameQuestion[];
}

export const TreasureHuntBoard: React.FC<TreasureHuntBoardProps> = ({
  questions,
  timePerQuestionSeconds = 20,
  soundEnabled = true,
  sessionKey,
  hideCompletionCard = false,
  onPlaySound,
  onScoreChange,
  onComplete,
  onPublishAndShare,
  onOpenLeaderboard,
}) => {
  const [goldenDoorIndex] = React.useState<number>(() =>
    questions.length > 0 ? Math.floor(Math.random() * questions.length) : 0
  );
  const [doorStatuses, setDoorStatuses] = React.useState<Record<number, 'won' | 'missed'>>({});
  const [activeIndex, setActiveIndex] = React.useState<number | null>(null);
  const [openingIndex, setOpeningIndex] = React.useState<number | null>(null);
  const [selectedOption, setSelectedOption] = React.useState<number | null>(null);
  const [answered, setAnswered] = React.useState(false);
  const [timeLeft, setTimeLeft] = React.useState(timePerQuestionSeconds);

  const [score, setScore] = React.useState(0);
  const [streak, setStreak] = React.useState(0);
  const [maxStreak, setMaxStreak] = React.useState(0);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const [answersLog, setAnswersLog] = React.useState<StudentGameAnswerRecord[]>([]);
  const [isCompleted, setIsCompleted] = React.useState(false);

  const startedAtRef = React.useRef<number>(Date.now());
  const qStartRef = React.useRef<number>(Date.now());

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
    setDoorStatuses({});
    setActiveIndex(null);
    setOpeningIndex(null);
    setSelectedOption(null);
    setAnswered(false);
    setTimeLeft(timePerQuestionSeconds);
    setScore(0);
    setStreak(0);
    setMaxStreak(0);
    setElapsedSeconds(0);
    setAnswersLog([]);
    setIsCompleted(false);
    startedAtRef.current = Date.now();
  }, [timePerQuestionSeconds]);

  React.useEffect(() => {
    resetBoard();
  }, [sessionKey, questions.length, resetBoard]);

  React.useEffect(() => {
    if (isCompleted) return;
    const t = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000));
    }, 1000);
    return () => clearInterval(t);
  }, [isCompleted, sessionKey]);

  const openedCount = Object.keys(doorStatuses).length;
  const treasuresWon = Object.values(doorStatuses).filter((s) => s === 'won').length;

  const onScoreChangeRef = React.useRef(onScoreChange);
  onScoreChangeRef.current = onScoreChange;

  React.useEffect(() => {
    onScoreChangeRef.current?.({
      score,
      streak,
      progressCount: openedCount,
      elapsedSeconds,
    });
  }, [score, streak, openedCount, elapsedSeconds]);

  const recordAnswer = React.useCallback(
    (optionIdx: number | null) => {
      if (activeIndex === null || answered) return;
      const q = questions[activeIndex];
      if (!q) return;

      const isCorrect = optionIdx === q.correctAnswerIndex;
      const isGolden = activeIndex === goldenDoorIndex;
      const timeTaken = Math.max(1, Math.round((Date.now() - qStartRef.current) / 1000));
      setSelectedOption(optionIdx);
      setAnswered(true);

      let nextScore = score;
      let nextStreak = streak;
      let nextMaxStreak = maxStreak;

      if (isCorrect) {
        nextStreak = streak + 1;
        nextMaxStreak = Math.max(maxStreak, nextStreak);
        nextScore = score + 100 + (isGolden ? 50 : 0) + (nextStreak > 1 ? nextStreak * 15 : 0);
        play('correct');
      } else {
        nextStreak = 0;
        play('wrong');
      }

      setScore(nextScore);
      setStreak(nextStreak);
      setMaxStreak(nextMaxStreak);
      setDoorStatuses((prev) => ({
        ...prev,
        [activeIndex]: isCorrect ? 'won' : 'missed',
      }));
      setAnswersLog((prev) => [
        ...prev,
        {
          questionId: q.id,
          question: q.question,
          selectedAnswer: optionIdx !== null ? q.options[optionIdx] || 'Hết giờ' : 'Hết giờ',
          correctAnswer: q.options[q.correctAnswerIndex],
          isCorrect,
          timeSeconds: timeTaken,
        },
      ]);
    },
    [activeIndex, answered, questions, goldenDoorIndex, score, streak, maxStreak, play]
  );

  React.useEffect(() => {
    if (activeIndex === null || answered || isCompleted) return;
    if (timeLeft <= 0) {
      recordAnswer(null);
      return;
    }
    const id = setTimeout(() => setTimeLeft((t) => t - 1), 1000);
    return () => clearTimeout(id);
  }, [activeIndex, answered, isCompleted, timeLeft, recordAnswer]);

  const handleOpenDoor = (idx: number) => {
    if (doorStatuses[idx] || activeIndex !== null || openingIndex !== null) return;
    setOpeningIndex(idx);
    play('flip');
    setTimeout(() => {
      setOpeningIndex(null);
      setActiveIndex(idx);
      setSelectedOption(null);
      setAnswered(false);
      setTimeLeft(timePerQuestionSeconds);
      qStartRef.current = Date.now();
    }, 420);
  };

  const handleBackToDoors = () => {
    setActiveIndex(null);
    setSelectedOption(null);
    setAnswered(false);
    if (Object.keys(doorStatuses).length >= questions.length) {
      const elapsedNow = Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000));
      setIsCompleted(true);
      play('fanfare');
      onComplete?.({
        score,
        correctCount: answersLog.filter((a) => a.isCorrect).length,
        totalQuestions: questions.length,
        elapsedSeconds: elapsedNow,
        maxStreak,
        answersLog,
      });
    }
  };

  const activeQ = activeIndex !== null ? questions[activeIndex] : null;

  if (isCompleted && !hideCompletionCard) {
    return (
      <div className="py-8 text-center max-w-lg mx-auto space-y-5">
        <div className="text-6xl animate-bounce">👑</div>
        <h2 className="text-2xl sm:text-3xl font-black text-slate-900">
          ĐÃ MỞ TOÀN BỘ {questions.length} Ô CỬA BÍ MẬT!
        </h2>
        <div className="p-6 rounded-3xl bg-white border-2 border-amber-200 shadow-md grid grid-cols-3 gap-3 text-center">
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Tổng điểm</p>
            <p className="text-2xl font-black text-amber-600">{score}</p>
          </div>
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Kho báu đạt</p>
            <p className="text-2xl font-black text-emerald-600">{treasuresWon}/{questions.length}</p>
          </div>
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Thời gian</p>
            <p className="text-2xl font-black text-indigo-600">{elapsedSeconds}s</p>
          </div>
        </div>
        <div className="space-y-2">
          {onPublishAndShare && (
            <button onClick={onPublishAndShare} className="w-full py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-sm flex items-center justify-center gap-2 cursor-pointer">
              <Share2 className="w-4 h-4" />
              <span>XUẤT BẢN &amp; TẠO LINK CHO HỌC SINH</span>
            </button>
          )}
          {onOpenLeaderboard && (
            <button onClick={onOpenLeaderboard} className="w-full py-3 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white font-black text-sm flex items-center justify-center gap-2 cursor-pointer">
              <Trophy className="w-4 h-4 text-amber-300" />
              <span>XEM BẢNG XẾP HẠNG LỚP</span>
            </button>
          )}
          <button onClick={resetBoard} className="w-full py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer">
            <RotateCcw className="w-4 h-4" />
            <span>Đóng lại &amp; chơi tiếp</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 py-4" data-testid="treasure-hunt-board">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-black">
        <span className="px-3 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
          🔓 Ô cửa bí mật • Đã mở {openedCount}/{questions.length} • Kho báu: {treasuresWon}
        </span>
        {streak > 1 && (
          <span className="px-3 py-1 rounded-full bg-orange-100 text-orange-700 border border-orange-300 flex items-center gap-1">
            <Flame className="w-3.5 h-3.5" />
            Chuỗi x{streak}
          </span>
        )}
      </div>

      {!activeQ ? (
        <div className="space-y-4">
          <p className="text-center text-xs sm:text-sm font-bold text-slate-600">
            Hãy nhấp vào một cánh cửa bất kỳ để mở câu đố bí mật và săn kho báu nhé!
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 max-w-4xl mx-auto">
            {questions.map((_, idx) => {
              const status = doorStatuses[idx];
              const isOpening = openingIndex === idx;
              const isGolden = idx === goldenDoorIndex;
              const grad = DOOR_COLORS[idx % DOOR_COLORS.length];

              return (
                <button
                  key={idx}
                  type="button"
                  data-testid={`mystery-door-${idx + 1}`}
                  disabled={Boolean(status) || openingIndex !== null}
                  onClick={() => handleOpenDoor(idx)}
                  className={`relative h-36 sm:h-40 rounded-3xl border-4 shadow-lg transition-all duration-300 overflow-hidden cursor-pointer flex flex-col items-center justify-center p-3 ${
                    status === 'won'
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-900 cursor-default'
                      : status === 'missed'
                      ? 'bg-slate-100 border-slate-300 text-slate-500 cursor-default'
                      : `bg-linear-to-b ${grad} border-amber-200 text-white hover:scale-105 active:scale-95`
                  } ${isOpening ? 'scale-95 rotate-y-12 opacity-60' : ''}`}
                >
                  {status === 'won' ? (
                    <>
                      <span className="text-4xl mb-1">{TREASURES[idx % TREASURES.length]}</span>
                      <span className="text-xs font-black">Đã mở kho báu!</span>
                      {isGolden && (
                        <span className="text-[10px] font-black text-amber-700">+50đ Cửa Vàng</span>
                      )}
                    </>
                  ) : status === 'missed' ? (
                    <>
                      <span className="text-3xl mb-1">🪙</span>
                      <span className="text-xs font-bold">Đã khám phá</span>
                    </>
                  ) : (
                    <>
                      <div className="w-10 h-10 rounded-full bg-white/25 flex items-center justify-center mb-1.5 border border-white/40">
                        <Lock className="w-5 h-5 text-amber-200" />
                      </div>
                      <span className="text-xl font-black tracking-tight">CỬA {idx + 1}</span>
                      <span className="text-[10px] font-bold text-white/90 mt-0.5">
                        Nhấp để mở!
                      </span>
                      <div className="absolute right-3 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-amber-300 border border-amber-600 shadow-xs" />
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="max-w-3xl mx-auto space-y-5 animate-in fade-in zoom-in-95 duration-200">
          <div className="flex items-center justify-between gap-2">
            <span className="px-3.5 py-1.5 rounded-2xl bg-linear-to-r from-amber-500 to-orange-500 text-white text-xs font-black flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-yellow-200" />
              Cửa bí mật số {(activeIndex ?? 0) + 1}
              {activeIndex === goldenDoorIndex ? ' • ⭐ CỬA VÀNG (+50đ)' : ''}
            </span>
            <span
              className={`flex items-center gap-1 px-3 py-1 rounded-xl text-xs font-black border ${
                timeLeft <= 5
                  ? 'bg-rose-100 text-rose-700 border-rose-300 animate-pulse'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              <Timer className="w-3.5 h-3.5" />
              {timeLeft}s
            </span>
          </div>

          <div className="p-6 sm:p-8 rounded-3xl bg-white border-2 border-amber-200 shadow-lg text-center space-y-3">
            <div className="text-4xl">{activeQ.icon || '🔓'}</div>
            <h3 className="text-lg sm:text-2xl font-black text-slate-900 leading-snug">
              {activeQ.question}
            </h3>
            {activeQ.hint && !answered && (
              <p className="text-xs font-semibold text-indigo-700 bg-indigo-50 inline-block px-3 py-1 rounded-full">
                Gợi ý: {activeQ.hint}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {activeQ.options.map((opt, idx) => {
              const isSelected = selectedOption === idx;
              const isCorrect = idx === activeQ.correctAnswerIndex;
              let style = 'bg-white border-2 border-slate-200 text-slate-800 hover:border-amber-400 hover:bg-amber-50/40';
              if (answered) {
                if (isCorrect) style = 'bg-emerald-500 border-2 border-emerald-600 text-white shadow-lg';
                else if (isSelected) style = 'bg-rose-500 border-2 border-rose-600 text-white shadow-md';
                else style = 'bg-slate-100 border-slate-200 text-slate-400 opacity-60';
              }
              return (
                <button
                  key={idx}
                  disabled={answered}
                  onClick={() => recordAnswer(idx)}
                  className={`p-4 sm:p-5 rounded-2xl text-left font-extrabold text-sm sm:text-base transition-all flex items-center justify-between gap-3 cursor-pointer ${style}`}
                >
                  <div className="flex items-center gap-3">
                    <span className="w-8 h-8 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center font-black text-xs shrink-0">
                      {String.fromCharCode(65 + idx)}
                    </span>
                    <span>{opt}</span>
                  </div>
                  {answered && isCorrect && <CheckCircle className="w-5 h-5 text-white shrink-0" />}
                  {answered && isSelected && !isCorrect && <XCircle className="w-5 h-5 text-white shrink-0" />}
                </button>
              );
            })}
          </div>

          {answered && (
            <div className="p-4 sm:p-5 rounded-3xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="text-xs sm:text-sm text-amber-950">
                <span className="font-black block text-amber-900 mb-0.5">
                  {selectedOption === activeQ.correctAnswerIndex
                    ? `🎉 MỞ KHÓA THÀNH CÔNG ${TREASURES[(activeIndex ?? 0) % TREASURES.length]}!`
                    : '💡 ĐÃ KHÁM PHÁ Ô CỬA! CÙNG GHI NHỚ NHÉ:'}
                </span>
                <span>{activeQ.explanation}</span>
              </div>
              <button
                type="button"
                onClick={handleBackToDoors}
                className="shrink-0 flex items-center gap-1.5 px-6 py-3 rounded-2xl bg-amber-600 hover:bg-amber-700 text-white font-black text-sm shadow-md cursor-pointer"
              >
                <span>{openedCount < questions.length ? 'CHỌN CỬA TIẾP' : 'XEM KẾT QUẢ 🏆'}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
