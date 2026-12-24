import React from 'react';
import {
  CheckCircle,
  XCircle,
  RotateCcw,
  Share2,
  Trophy,
  Timer,
  Flame,
  ChevronRight,
  MoveDown,
} from 'lucide-react';
import type { GameQuestion, StudentGameAnswerRecord } from '../../types';
import { sfx } from '../../utils/audioEffects';
import type { SharedGameBoardProps } from './types';

const FISH_STYLES = [
  { emoji: '🐠', bg: 'from-orange-400 to-amber-500 border-orange-300' },
  { emoji: '🐟', bg: 'from-sky-400 to-blue-500 border-sky-300' },
  { emoji: '🐡', bg: 'from-emerald-400 to-teal-500 border-emerald-300' },
  { emoji: '🐬', bg: 'from-violet-400 to-indigo-500 border-violet-300' },
];

interface DragDropAnswerBoardProps extends SharedGameBoardProps {
  questions: GameQuestion[];
}

export const DragDropAnswerBoard: React.FC<DragDropAnswerBoardProps> = ({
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
  const [currentIdx, setCurrentIdx] = React.useState(0);
  const [draggingIdx, setDraggingIdx] = React.useState<number | null>(null);
  const [isOverDropZone, setIsOverDropZone] = React.useState(false);
  const [droppedIdx, setDroppedIdx] = React.useState<number | null>(null);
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
    (type: 'splash' | 'correct' | 'wrong' | 'fanfare' | 'click') => {
      if (!soundEnabled) return;
      if (onPlaySound) {
        onPlaySound(type);
        return;
      }
      if (type === 'splash') sfx.playSplash();
      else if (type === 'correct') sfx.playCorrect();
      else if (type === 'wrong') sfx.playWrong();
      else if (type === 'fanfare') sfx.playFanfare();
      else sfx.playClick();
    },
    [soundEnabled, onPlaySound]
  );

  const resetBoard = React.useCallback(() => {
    setCurrentIdx(0);
    setDraggingIdx(null);
    setIsOverDropZone(false);
    setDroppedIdx(null);
    setAnswered(false);
    setTimeLeft(timePerQuestionSeconds);
    setScore(0);
    setStreak(0);
    setMaxStreak(0);
    setElapsedSeconds(0);
    setAnswersLog([]);
    setIsCompleted(false);
    startedAtRef.current = Date.now();
    qStartRef.current = Date.now();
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

  const onScoreChangeRef = React.useRef(onScoreChange);
  onScoreChangeRef.current = onScoreChange;

  React.useEffect(() => {
    onScoreChangeRef.current?.({
      score,
      streak,
      progressCount: answered ? currentIdx + 1 : currentIdx,
      elapsedSeconds,
    });
  }, [score, streak, answered, currentIdx, elapsedSeconds]);

  const submitDrop = React.useCallback(
    (optionIdx: number | null) => {
      if (answered || isCompleted) return;
      const q = questions[currentIdx];
      if (!q) return;

      const isCorrect = optionIdx === q.correctAnswerIndex;
      const timeTaken = Math.max(1, Math.round((Date.now() - qStartRef.current) / 1000));
      setDroppedIdx(optionIdx);
      setDraggingIdx(null);
      setIsOverDropZone(false);
      setAnswered(true);
      play('splash');

      let nextScore = score;
      let nextStreak = streak;
      let nextMaxStreak = maxStreak;

      if (isCorrect) {
        nextStreak = streak + 1;
        nextMaxStreak = Math.max(maxStreak, nextStreak);
        nextScore = score + 100 + Math.max(0, timeLeft * 2) + (nextStreak > 1 ? nextStreak * 15 : 0);
        setTimeout(() => play('correct'), 110);
      } else {
        nextStreak = 0;
        setTimeout(() => play('wrong'), 110);
      }

      setScore(nextScore);
      setStreak(nextStreak);
      setMaxStreak(nextMaxStreak);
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
    [answered, isCompleted, questions, currentIdx, score, streak, maxStreak, timeLeft, play]
  );

  React.useEffect(() => {
    if (answered || isCompleted) return;
    if (timeLeft <= 0) {
      submitDrop(null);
      return;
    }
    const id = setTimeout(() => setTimeLeft((t) => t - 1), 1000);
    return () => clearTimeout(id);
  }, [answered, isCompleted, timeLeft, submitDrop]);

  const handleNext = () => {
    if (currentIdx < questions.length - 1) {
      setCurrentIdx((i) => i + 1);
      setDroppedIdx(null);
      setAnswered(false);
      setTimeLeft(timePerQuestionSeconds);
      qStartRef.current = Date.now();
    } else {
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

  const currentQ = questions[currentIdx];

  if (isCompleted && !hideCompletionCard) {
    const correctCount = answersLog.filter((a) => a.isCorrect).length;
    return (
      <div className="py-8 text-center max-w-lg mx-auto space-y-5">
        <div className="text-6xl animate-bounce">🎣</div>
        <h2 className="text-2xl sm:text-3xl font-black text-slate-900">
          HOÀN THÀNH KÉO THẢ ĐÁP ÁN!
        </h2>
        <div className="p-6 rounded-3xl bg-white border-2 border-cyan-200 shadow-md grid grid-cols-3 gap-3 text-center">
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Tổng điểm</p>
            <p className="text-2xl font-black text-cyan-700">{score}</p>
          </div>
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Bắt đúng</p>
            <p className="text-2xl font-black text-emerald-600">{correctCount}/{questions.length}</p>
          </div>
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Thời gian</p>
            <p className="text-2xl font-black text-amber-600">{elapsedSeconds}s</p>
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
            <span>Câu cá lại từ đầu</span>
          </button>
        </div>
      </div>
    );
  }

  if (!currentQ) return null;

  return (
    <div className="space-y-5 py-4" data-testid="drag-drop-answer-board">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-black">
        <span className="px-3 py-1 rounded-full bg-cyan-100 text-cyan-900 border border-cyan-300">
          🎣 Lượt {currentIdx + 1}/{questions.length} • Kéo cá đáp án đúng vào giỏ!
        </span>
        <div className="flex items-center gap-2">
          {streak > 1 && (
            <span className="px-3 py-1 rounded-full bg-orange-100 text-orange-700 border border-orange-300 flex items-center gap-1">
              <Flame className="w-3.5 h-3.5" />
              Chuỗi x{streak}
            </span>
          )}
          <span
            className={`px-3 py-1 rounded-xl border flex items-center gap-1 ${
              timeLeft <= 5
                ? 'bg-rose-100 text-rose-700 border-rose-300 animate-pulse'
                : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            <Timer className="w-3.5 h-3.5" />
            {timeLeft}s
          </span>
        </div>
      </div>

      {/* Question Card */}
      <div className="p-6 rounded-3xl bg-white border-2 border-cyan-200 shadow-md text-center space-y-2 max-w-3xl mx-auto">
        <div className="text-3xl">{currentQ.icon || '🎣'}</div>
        <h3 className="text-lg sm:text-2xl font-black text-slate-900 leading-snug">
          {currentQ.question}
        </h3>
        {currentQ.hint && !answered && (
          <p className="text-xs font-semibold text-cyan-700 bg-cyan-50 inline-block px-3 py-1 rounded-full">
            Gợi ý: {currentQ.hint}
          </p>
        )}
      </div>

      {/* Drop Zone Basket */}
      <div
        data-testid="answer-drop-zone"
        onDragOver={(e) => {
          if (!answered) {
            e.preventDefault();
            setIsOverDropZone(true);
          }
        }}
        onDragLeave={() => setIsOverDropZone(false)}
        onDrop={(e) => {
          e.preventDefault();
          if (answered) return;
          const idxStr = e.dataTransfer.getData('text/plain');
          const idx = idxStr !== '' ? Number(idxStr) : draggingIdx;
          if (idx !== null && Number.isInteger(idx) && idx >= 0 && idx < currentQ.options.length) {
            submitDrop(idx);
          }
        }}
        className={`max-w-xl mx-auto min-h-[104px] p-5 rounded-3xl border-4 border-dashed flex flex-col items-center justify-center text-center transition-all ${
          answered
            ? droppedIdx === currentQ.correctAnswerIndex
              ? 'bg-emerald-50 border-emerald-500 text-emerald-900 shadow-md'
              : 'bg-rose-50 border-rose-500 text-rose-900 shadow-md'
            : isOverDropZone
            ? 'bg-amber-100 border-amber-500 text-amber-950 scale-103 shadow-lg'
            : 'bg-sky-50/70 border-sky-400 text-sky-900'
        }`}
      >
        {answered ? (
          <div className="space-y-1">
            <div className="flex items-center justify-center gap-2 font-black text-sm sm:text-base">
              {droppedIdx === currentQ.correctAnswerIndex ? (
                <>
                  <CheckCircle className="w-5 h-5 text-emerald-600" />
                  <span>
                    Bắt trúng! {FISH_STYLES[droppedIdx % FISH_STYLES.length].emoji} {currentQ.options[droppedIdx]}
                  </span>
                </>
              ) : (
                <>
                  <XCircle className="w-5 h-5 text-rose-600" />
                  <span>
                    {droppedIdx !== null
                      ? `Bạn đã thả: ${currentQ.options[droppedIdx]}`
                      : 'Hết giờ rồi!'}
                  </span>
                </>
              )}
            </div>
            {droppedIdx !== currentQ.correctAnswerIndex && (
              <p className="text-xs font-bold text-emerald-800">
                Đáp án đúng là: <u>{currentQ.options[currentQ.correctAnswerIndex]}</u>
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-1">
            <span className="text-2xl">🧺</span>
            <p className="font-black text-sm">
              {isOverDropZone ? 'THẢ VÀO ĐÂY NGAY!' : 'GIỎ ĐÁP ÁN — Kéo chú cá mang đáp án đúng thả vào đây'}
            </p>
            <p className="text-[11px] font-medium text-sky-700 flex items-center gap-1">
              <MoveDown className="w-3 h-3" />
              (Hoặc chạm trực tiếp vào chú cá trên màn hình cảm ứng)
            </p>
          </div>
        )}
      </div>

      {/* Ocean Pond with Draggable Fish Option Cards */}
      <div className="p-5 sm:p-6 rounded-3xl bg-linear-to-b from-cyan-500/20 via-sky-500/25 to-blue-600/30 border-2 border-cyan-300 shadow-inner">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 max-w-3xl mx-auto">
          {currentQ.options.map((opt, idx) => {
            const fish = FISH_STYLES[idx % FISH_STYLES.length];
            const isCorrect = idx === currentQ.correctAnswerIndex;
            const isDropped = droppedIdx === idx;
            const isDragging = draggingIdx === idx;

            return (
              <div
                key={idx}
                data-testid={`draggable-option-${idx}`}
                draggable={!answered}
                onDragStart={(e) => {
                  if (answered) return;
                  e.dataTransfer.setData('text/plain', String(idx));
                  e.dataTransfer.effectAllowed = 'move';
                  setDraggingIdx(idx);
                  play('click');
                }}
                onDragEnd={() => {
                  setDraggingIdx(null);
                  setIsOverDropZone(false);
                }}
                onClick={() => {
                  if (!answered) submitDrop(idx);
                }}
                className={`p-4 rounded-2xl border-2 text-white font-extrabold text-sm sm:text-base shadow-md transition-all flex items-center gap-3 select-none ${
                  answered
                    ? isCorrect
                      ? 'bg-emerald-600 border-emerald-300 scale-102'
                      : isDropped
                      ? 'bg-rose-600 border-rose-300 opacity-90'
                      : 'bg-slate-400/70 border-slate-300 opacity-50'
                    : `bg-linear-to-r ${fish.bg} cursor-grab active:cursor-grabbing hover:scale-103`
                } ${isDragging ? 'opacity-40 scale-95' : ''}`}
              >
                <span className="text-3xl shrink-0 drop-shadow-sm">{fish.emoji}</span>
                <span className="flex-1 leading-snug">{opt}</span>
                <span className="w-7 h-7 rounded-xl bg-white/25 text-white text-xs font-black flex items-center justify-center shrink-0">
                  {String.fromCharCode(65 + idx)}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {answered && (
        <div className="max-w-3xl mx-auto p-4 sm:p-5 rounded-3xl bg-indigo-50 border border-indigo-200 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="text-xs sm:text-sm text-indigo-950">
            <span className="font-black block text-indigo-800 mb-0.5">Giải thích:</span>
            <span>{currentQ.explanation}</span>
          </div>
          <button
            type="button"
            onClick={handleNext}
            className="shrink-0 flex items-center gap-1.5 px-6 py-3 rounded-2xl bg-cyan-600 hover:bg-cyan-700 text-white font-black text-sm shadow-md cursor-pointer"
          >
            <span>{currentIdx < questions.length - 1 ? 'LƯỢT TIẾP THEO' : 'XEM KẾT QUẢ 🏆'}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
