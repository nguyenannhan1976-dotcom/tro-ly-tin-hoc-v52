import React from 'react';
import {
  CheckCircle,
  XCircle,
  RotateCcw,
  Sparkles,
  Trophy,
  Timer,
  Flame,
  Share2,
  ChevronRight,
  Play,
} from 'lucide-react';
import type { GameQuestion, StudentGameAnswerRecord } from '../../types';
import { sfx } from '../../utils/audioEffects';
import type { SharedGameBoardProps } from './types';

const WHEEL_COLORS = [
  '#F43F5E', // rose
  '#3B82F6', // blue
  '#10B981', // emerald
  '#F59E0B', // amber
  '#8B5CF6', // violet
  '#06B6D4', // cyan
  '#EC4899', // pink
  '#14B8A6', // teal
  '#EF4444', // red
  '#6366F1', // indigo
  '#84CC16', // lime
  '#F97316', // orange
];

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeSlice(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${cx} ${cy} L ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y} Z`;
}

interface SpinWheelBoardProps extends SharedGameBoardProps {
  questions: GameQuestion[];
}

export const SpinWheelBoard: React.FC<SpinWheelBoardProps> = ({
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
  const [rotation, setRotation] = React.useState(0);
  const [isSpinning, setIsSpinning] = React.useState(false);
  const [usedIndices, setUsedIndices] = React.useState<number[]>([]);
  const [activeIndex, setActiveIndex] = React.useState<number | null>(null);
  const [selectedOption, setSelectedOption] = React.useState<number | null>(null);
  const [answered, setAnswered] = React.useState(false);
  const [timeLeft, setTimeLeft] = React.useState(timePerQuestionSeconds);

  const [score, setScore] = React.useState(0);
  const [streak, setStreak] = React.useState(0);
  const [maxStreak, setMaxStreak] = React.useState(0);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const [answersLog, setAnswersLog] = React.useState<StudentGameAnswerRecord[]>([]);
  const [isCompleted, setIsCompleted] = React.useState(false);

  const tickTimerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);
  const spinTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const qStartRef = React.useRef<number>(Date.now());
  const startedAtRef = React.useRef<number>(Date.now());

  const play = React.useCallback(
    (type: 'click' | 'tick' | 'correct' | 'wrong' | 'fanfare') => {
      if (!soundEnabled) return;
      if (onPlaySound) {
        onPlaySound(type);
        return;
      }
      if (type === 'tick') sfx.playTick();
      else if (type === 'click') sfx.playClick();
      else if (type === 'correct') sfx.playCorrect();
      else if (type === 'wrong') sfx.playWrong();
      else if (type === 'fanfare') sfx.playFanfare();
    },
    [soundEnabled, onPlaySound]
  );

  const resetGame = React.useCallback(() => {
    if (tickTimerRef.current) clearInterval(tickTimerRef.current);
    if (spinTimeoutRef.current) clearTimeout(spinTimeoutRef.current);
    setRotation(0);
    setIsSpinning(false);
    setUsedIndices([]);
    setActiveIndex(null);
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
    resetGame();
    return () => {
      if (tickTimerRef.current) clearInterval(tickTimerRef.current);
      if (spinTimeoutRef.current) clearTimeout(spinTimeoutRef.current);
    };
  }, [sessionKey, questions.length, resetGame]);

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
      progressCount: usedIndices.length,
      elapsedSeconds,
    });
  }, [score, streak, usedIndices.length, elapsedSeconds]);

  const recordAnswer = React.useCallback(
    (optionIdx: number | null) => {
      if (activeIndex === null || answered) return;
      const q = questions[activeIndex];
      if (!q) return;

      const isCorrect = optionIdx === q.correctAnswerIndex;
      const timeTaken = Math.max(1, Math.round((Date.now() - qStartRef.current) / 1000));
      setSelectedOption(optionIdx);
      setAnswered(true);

      let nextScore = score;
      let nextStreak = streak;
      let nextMaxStreak = maxStreak;

      if (isCorrect) {
        nextStreak = streak + 1;
        nextMaxStreak = Math.max(maxStreak, nextStreak);
        const speedBonus = Math.max(0, Math.round(timeLeft * 3));
        nextScore = score + 100 + speedBonus + (nextStreak > 1 ? nextStreak * 20 : 0);
        play('correct');
      } else {
        nextStreak = 0;
        play('wrong');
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
    [activeIndex, answered, questions, score, streak, maxStreak, timeLeft, play]
  );

  // Per-question countdown while a spun question is open
  React.useEffect(() => {
    if (activeIndex === null || answered || isCompleted) return;
    if (timeLeft <= 0) {
      recordAnswer(null);
      return;
    }
    const id = setTimeout(() => setTimeLeft((t) => t - 1), 1000);
    return () => clearTimeout(id);
  }, [activeIndex, answered, isCompleted, timeLeft, recordAnswer]);

  const count = questions.length;
  const sliceAngle = count > 0 ? 360 / count : 360;
  const unusedIndices = questions.map((_, i) => i).filter((i) => !usedIndices.includes(i));

  const handleSpin = () => {
    if (isSpinning || activeIndex !== null || unusedIndices.length === 0) return;

    // Pick strictly random from UNUSED slices only!
    const pickedPos = Math.floor(Math.random() * unusedIndices.length);
    const targetIdx = unusedIndices[pickedPos];

    // Slice center sits at targetIdx * sliceAngle + sliceAngle / 2 clockwise from top (0 deg).
    // To align that center under the top pointer (0 deg), final rotation mod 360 must equal (360 - centerAngle) % 360.
    const targetCenter = targetIdx * sliceAngle + sliceAngle / 2;
    const desiredMod = (360 - (targetCenter % 360)) % 360;
    const currentMod = ((rotation % 360) + 360) % 360;
    const deltaMod = (desiredMod - currentMod + 360) % 360;
    const extraSpins = 5 * 360;
    const nextRotation = rotation + extraSpins + deltaMod;

    setIsSpinning(true);
    setRotation(nextRotation);
    play('click');

    if (tickTimerRef.current) clearInterval(tickTimerRef.current);
    let ticks = 0;
    tickTimerRef.current = setInterval(() => {
      ticks += 1;
      if (ticks < 20) play('tick');
    }, 170);

    spinTimeoutRef.current = setTimeout(() => {
      if (tickTimerRef.current) {
        clearInterval(tickTimerRef.current);
        tickTimerRef.current = null;
      }
      setIsSpinning(false);
      setActiveIndex(targetIdx);
      setSelectedOption(null);
      setAnswered(false);
      setTimeLeft(timePerQuestionSeconds);
      qStartRef.current = Date.now();
      play('fanfare');
    }, 3900);
  };

  const handleReturnToWheel = () => {
    if (activeIndex === null) return;
    const nextUsed = usedIndices.includes(activeIndex)
      ? usedIndices
      : [...usedIndices, activeIndex];
    setUsedIndices(nextUsed);
    setActiveIndex(null);
    setSelectedOption(null);
    setAnswered(false);

    if (nextUsed.length >= questions.length) {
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
  const cx = 160;
  const cy = 160;
  const r = 148;

  if (isCompleted && !hideCompletionCard) {
    const correctCount = answersLog.filter((a) => a.isCorrect).length;
    return (
      <div className="py-8 text-center max-w-lg mx-auto space-y-5">
        <div className="text-6xl animate-bounce">🎡</div>
        <h2 className="text-2xl sm:text-3xl font-black text-slate-900">
          ĐÃ QUAY HẾT TẤT CẢ {questions.length} Ô!
        </h2>
        <div className="p-6 rounded-3xl bg-white border-2 border-amber-200 shadow-md grid grid-cols-3 gap-3 text-center">
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Tổng điểm</p>
            <p className="text-2xl font-black text-amber-600">{score}</p>
          </div>
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Trả lời đúng</p>
            <p className="text-2xl font-black text-emerald-600">{correctCount}/{questions.length}</p>
          </div>
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Thời gian</p>
            <p className="text-2xl font-black text-indigo-600">{elapsedSeconds}s</p>
          </div>
        </div>
        <div className="space-y-2">
          {onPublishAndShare && (
            <button onClick={onPublishAndShare} className="w-full py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-sm flex items-center justify-center gap-2 cursor-pointer shadow-md">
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
          <button onClick={resetGame} className="w-full py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer">
            <RotateCcw className="w-4 h-4" />
            <span>Quay lại từ đầu</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 py-4" data-testid="spin-wheel-board">
      {/* Top Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-black">
        <span className="px-3 py-1 rounded-full bg-pink-100 text-pink-800 border border-pink-200">
          🎡 Vòng quay may mắn • Đã mở {usedIndices.length}/{questions.length} ô
        </span>
        <div className="flex items-center gap-2">
          {streak > 1 && (
            <span className="px-3 py-1 rounded-full bg-orange-100 text-orange-700 border border-orange-300 flex items-center gap-1">
              <Flame className="w-3.5 h-3.5" />
              Chuỗi x{streak}
            </span>
          )}
          <span className="px-3 py-1 rounded-full bg-white text-slate-700 border border-slate-200">
            Còn {unusedIndices.length} ô chưa quay
          </span>
        </div>
      </div>

      {/* Main Split: Wheel + Question Panel */}
      {!activeQ ? (
        <div className="flex flex-col items-center justify-center space-y-6">
          <div className="relative w-72 h-72 sm:w-88 sm:h-88 select-none">
            {/* Top Pointer Needle */}
            <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-2 z-20 drop-shadow-md">
              <div className="w-0 h-0 border-l-[14px] border-l-transparent border-r-[14px] border-r-transparent border-t-[28px] border-t-rose-600" />
              <div className="w-3 h-3 rounded-full bg-amber-300 border-2 border-white -mt-8 mx-auto" />
            </div>

            {/* Spinning SVG Wheel */}
            <div
              className="w-full h-full rounded-full shadow-2xl border-8 border-white ring-4 ring-amber-300"
              style={{
                transform: `rotate(${rotation}deg)`,
                transition: isSpinning
                  ? 'transform 3.85s cubic-bezier(0.17, 0.67, 0.12, 0.99)'
                  : 'none',
              }}
            >
              <svg viewBox="0 0 320 320" className="w-full h-full">
                {questions.map((q, idx) => {
                  const start = idx * sliceAngle;
                  const end = start + sliceAngle;
                  const mid = start + sliceAngle / 2;
                  const isUsed = usedIndices.includes(idx);
                  const fill = isUsed ? '#CBD5E1' : WHEEL_COLORS[idx % WHEEL_COLORS.length];
                  const labelPos = polarToCartesian(cx, cy, r * 0.66, mid);
                  return (
                    <g key={q.id || idx}>
                      <path
                        d={describeSlice(cx, cy, r, start, end)}
                        fill={fill}
                        stroke="#FFFFFF"
                        strokeWidth={3}
                      />
                      <text
                        x={labelPos.x}
                        y={labelPos.y}
                        fill={isUsed ? '#64748B' : '#FFFFFF'}
                        fontSize={count > 8 ? '12' : '15'}
                        fontWeight="900"
                        textAnchor="middle"
                        dominantBaseline="middle"
                        transform={`rotate(${mid}, ${labelPos.x}, ${labelPos.y})`}
                      >
                        {isUsed ? `✓ ${idx + 1}` : `Ô ${idx + 1}`}
                      </text>
                    </g>
                  );
                })}
                <circle cx={cx} cy={cy} r={34} fill="#FFFFFF" stroke="#F59E0B" strokeWidth={5} />
              </svg>
            </div>

            {/* Center Spin Hub Button */}
            <button
              type="button"
              data-testid="spin-wheel-hub-btn"
              onClick={handleSpin}
              disabled={isSpinning || unusedIndices.length === 0}
              className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-16 h-16 rounded-full bg-linear-to-br from-amber-400 to-rose-500 text-white font-black text-xs shadow-xl border-4 border-white hover:scale-110 active:scale-95 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center z-10"
            >
              {isSpinning ? 'QUAY...' : 'QUAY'}
            </button>
          </div>

          <div className="text-center space-y-3">
            <button
              type="button"
              data-testid="spin-wheel-action-btn"
              onClick={handleSpin}
              disabled={isSpinning || unusedIndices.length === 0}
              className="px-8 py-4 rounded-2xl bg-linear-to-r from-pink-500 via-rose-500 to-amber-500 hover:opacity-95 text-white font-black text-base shadow-xl shadow-pink-300/50 transition-all hover:scale-105 active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 mx-auto"
            >
              <Play className="w-5 h-5 fill-current" />
              <span>
                {isSpinning
                  ? 'Đang quay chọn câu hỏi...'
                  : unusedIndices.length === questions.length
                  ? 'QUAY VÒNG QUAY NGAY!'
                  : `QUAY TIẾP (${unusedIndices.length} Ô CÒN LẠI)`}
              </span>
            </button>

            <div className="flex flex-wrap justify-center gap-1.5 max-w-md mx-auto">
              {questions.map((_, i) => {
                const used = usedIndices.includes(i);
                return (
                  <span
                    key={i}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-black border ${
                      used
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300 line-through opacity-70'
                        : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {used ? `✓ Ô ${i + 1}` : `Ô ${i + 1}`}
                  </span>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div className="max-w-3xl mx-auto space-y-5 animate-in fade-in zoom-in-95 duration-200">
          <div className="flex items-center justify-between gap-3">
            <span className="px-3.5 py-1.5 rounded-2xl bg-linear-to-r from-pink-500 to-indigo-500 text-white text-xs font-black flex items-center gap-1.5 shadow-sm">
              <Sparkles className="w-3.5 h-3.5 text-amber-200" />
              Trúng Ô số {(activeIndex ?? 0) + 1}!
            </span>
            <div
              className={`flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-black border ${
                timeLeft <= 5
                  ? 'bg-rose-100 text-rose-700 border-rose-300 animate-pulse'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              <Timer className="w-3.5 h-3.5" />
              <span>{timeLeft}s</span>
            </div>
          </div>

          <div className="p-6 sm:p-8 rounded-3xl bg-white border-2 border-pink-200 shadow-lg text-center space-y-3">
            <div className="text-4xl">{activeQ.icon || '🎡'}</div>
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
              let style =
                'bg-white border-2 border-slate-200 text-slate-800 hover:border-pink-400 hover:bg-pink-50/40';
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
            <div className="p-4 sm:p-5 rounded-3xl bg-indigo-50 border border-indigo-200 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="text-xs sm:text-sm text-indigo-950">
                <span className="font-black block text-indigo-800 mb-0.5">
                  {selectedOption === activeQ.correctAnswerIndex
                    ? '🎉 TUYỆT VỜI! TRẢ LỜI CHÍNH XÁC!'
                    : '💡 CÙNG XEM LẠI ĐÁP ÁN ĐÚNG NHÉ:'}
                </span>
                <span>{activeQ.explanation}</span>
              </div>
              <button
                type="button"
                onClick={handleReturnToWheel}
                className="shrink-0 flex items-center gap-1.5 px-6 py-3 rounded-2xl bg-pink-600 hover:bg-pink-700 text-white font-black text-sm shadow-md cursor-pointer"
              >
                <span>{unusedIndices.length > 1 ? 'QUAY TIẾP' : 'XEM KẾT QUẢ 🏆'}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
