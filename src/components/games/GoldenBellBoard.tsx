import React from 'react';
import {
  CheckCircle,
  XCircle,
  ChevronRight,
  RotateCcw,
  Heart,
  Lightbulb,
  Scissors,
  Trophy,
  Share2,
  Timer,
} from 'lucide-react';
import type { GameQuestion, StudentGameAnswerRecord } from '../../types';
import { sfx } from '../../utils/audioEffects';
import type { SharedGameBoardProps } from './types';

interface GoldenBellBoardProps extends SharedGameBoardProps {
  questions: GameQuestion[];
}

export const GoldenBellBoard: React.FC<GoldenBellBoardProps> = ({
  questions,
  timePerQuestionSeconds = 25,
  soundEnabled = true,
  sessionKey,
  hideCompletionCard = false,
  onPlaySound,
  onScoreChange,
  onComplete,
  onPublishAndShare,
  onOpenLeaderboard,
}) => {
  const [currentIndex, setCurrentIndex] = React.useState(0);
  const [selectedOption, setSelectedOption] = React.useState<number | null>(null);
  const [answered, setAnswered] = React.useState(false);
  const [timeLeft, setTimeLeft] = React.useState(timePerQuestionSeconds);
  const [hearts, setHearts] = React.useState(3);
  const [usedFiftyFifty, setUsedFiftyFifty] = React.useState(false);
  const [hiddenOptions, setHiddenOptions] = React.useState<number[]>([]);
  const [usedHint, setUsedHint] = React.useState(false);
  const [showHintBox, setShowHintBox] = React.useState(false);
  const [isBellRinging, setIsBellRinging] = React.useState(false);

  const [score, setScore] = React.useState(0);
  const [streak, setStreak] = React.useState(0);
  const [maxStreak, setMaxStreak] = React.useState(0);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const [answersLog, setAnswersLog] = React.useState<StudentGameAnswerRecord[]>([]);
  const [isCompleted, setIsCompleted] = React.useState(false);

  const startedAtRef = React.useRef<number>(Date.now());
  const qStartRef = React.useRef<number>(Date.now());

  const play = React.useCallback(
    (type: 'click' | 'correct' | 'wrong' | 'bell' | 'fanfare') => {
      if (!soundEnabled) return;
      if (onPlaySound) {
        onPlaySound(type);
        return;
      }
      if (type === 'bell') sfx.playBell();
      else if (type === 'click') sfx.playClick();
      else if (type === 'correct') sfx.playCorrect();
      else if (type === 'wrong') sfx.playWrong();
      else if (type === 'fanfare') sfx.playFanfare();
    },
    [soundEnabled, onPlaySound]
  );

  const resetGame = React.useCallback(() => {
    setCurrentIndex(0);
    setSelectedOption(null);
    setAnswered(false);
    setTimeLeft(timePerQuestionSeconds);
    setHearts(3);
    setUsedFiftyFifty(false);
    setHiddenOptions([]);
    setUsedHint(false);
    setShowHintBox(false);
    setIsBellRinging(false);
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
    resetGame();
  }, [sessionKey, questions.length, resetGame]);

  React.useEffect(() => {
    if (isCompleted) return;
    const id = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [isCompleted, sessionKey]);

  const onScoreChangeRef = React.useRef(onScoreChange);
  onScoreChangeRef.current = onScoreChange;

  React.useEffect(() => {
    onScoreChangeRef.current?.({
      score,
      streak,
      progressCount: answersLog.length,
      elapsedSeconds,
    });
  }, [score, streak, answersLog.length, elapsedSeconds]);

  const currentQ = questions[currentIndex];

  const handleAnswer = React.useCallback(
    (optIdx: number | null) => {
      if (!currentQ || answered) return;
      const isCorrect = optIdx === currentQ.correctAnswerIndex;
      const timeTaken = Math.max(1, Math.round((Date.now() - qStartRef.current) / 1000));

      setSelectedOption(optIdx);
      setAnswered(true);

      let nextScore = score;
      let nextStreak = streak;
      let nextMaxStreak = maxStreak;

      if (isCorrect) {
        nextStreak = streak + 1;
        nextMaxStreak = Math.max(maxStreak, nextStreak);
        nextScore = score + 100 + (currentIndex + 1) * 15 + Math.round(timeLeft * 2);
        setIsBellRinging(true);
        setTimeout(() => setIsBellRinging(false), 1200);
        play('bell');
      } else {
        nextStreak = 0;
        setHearts((h) => Math.max(0, h - 1));
        play('wrong');
      }

      setScore(nextScore);
      setStreak(nextStreak);
      setMaxStreak(nextMaxStreak);
      setAnswersLog((prev) => [
        ...prev,
        {
          questionId: currentQ.id,
          question: currentQ.question,
          selectedAnswer: optIdx !== null ? currentQ.options[optIdx] || 'Hết giờ' : 'Hết giờ',
          correctAnswer: currentQ.options[currentQ.correctAnswerIndex],
          isCorrect,
          timeSeconds: timeTaken,
        },
      ]);
    },
    [currentQ, answered, score, streak, maxStreak, currentIndex, timeLeft, play]
  );

  React.useEffect(() => {
    if (!currentQ || answered || isCompleted) return;
    if (timeLeft <= 0) {
      handleAnswer(null);
      return;
    }
    const id = setTimeout(() => setTimeLeft((t) => t - 1), 1000);
    return () => clearTimeout(id);
  }, [currentQ, answered, isCompleted, timeLeft, handleAnswer]);

  const handleUseFiftyFifty = () => {
    if (usedFiftyFifty || answered || !currentQ) return;
    const wrongIndices = currentQ.options
      .map((_, i) => i)
      .filter((i) => i !== currentQ.correctAnswerIndex);
    const shuffled = [...wrongIndices].sort(() => Math.random() - 0.5);
    setHiddenOptions(shuffled.slice(0, 2));
    setUsedFiftyFifty(true);
    play('click');
  };

  const handleUseHint = () => {
    if (usedHint || answered || !currentQ) return;
    setUsedHint(true);
    setShowHintBox(true);
    play('click');
  };

  const handleNext = () => {
    if (currentIndex + 1 < questions.length) {
      setCurrentIndex((i) => i + 1);
      setSelectedOption(null);
      setAnswered(false);
      setHiddenOptions([]);
      setShowHintBox(false);
      setTimeLeft(timePerQuestionSeconds);
      qStartRef.current = Date.now();
      play('click');
    } else {
      const elapsedNow = Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000));
      setIsCompleted(true);
      play('bell');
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

  if (isCompleted && !hideCompletionCard) {
    const correctCount = answersLog.filter((a) => a.isCorrect).length;
    const rangBell = correctCount === questions.length;
    return (
      <div className="py-8 text-center max-w-lg mx-auto space-y-5">
        <div className="text-7xl animate-bounce">🔔</div>
        <h2 className="text-2xl sm:text-3xl font-black text-amber-900">
          {rangBell ? 'CHÚC MỪNG RUNG CHUÔNG VÀNG!' : 'HOÀN THÀNH THỬ THÁCH KIẾN THỨC!'}
        </h2>
        <p className="text-sm font-semibold text-slate-600">
          {rangBell
            ? 'Xuất sắc! Em đã chinh phục toàn bộ các bậc thang tri thức!'
            : `Em đã vượt qua ${correctCount}/${questions.length} bậc thang kiến thức. Cố gắng thêm nhé!`}
        </p>
        <div className="p-6 rounded-3xl bg-white border-2 border-yellow-300 shadow-md grid grid-cols-3 gap-3 text-center">
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Tổng điểm</p>
            <p className="text-2xl font-black text-amber-600">{score}</p>
          </div>
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Đúng</p>
            <p className="text-2xl font-black text-emerald-600">
              {correctCount}/{questions.length}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Tim còn lại</p>
            <p className="text-2xl font-black text-rose-500">{'❤️'.repeat(Math.max(0, hearts)) || '—'}</p>
          </div>
        </div>
        <div className="space-y-2">
          {onPublishAndShare && (
            <button
              type="button"
              onClick={onPublishAndShare}
              className="w-full py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-sm flex items-center justify-center gap-2 cursor-pointer shadow-md"
            >
              <Share2 className="w-4 h-4" />
              <span>XUẤT BẢN &amp; TẠO LINK CHO HỌC SINH</span>
            </button>
          )}
          {onOpenLeaderboard && (
            <button
              type="button"
              onClick={onOpenLeaderboard}
              className="w-full py-3 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white font-black text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <Trophy className="w-4 h-4 text-amber-300" />
              <span>XEM BẢNG XẾP HẠNG LỚP</span>
            </button>
          )}
          <button
            type="button"
            onClick={resetGame}
            className="w-full py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Thử thách lại</span>
          </button>
        </div>
      </div>
    );
  }

  if (!currentQ) return null;

  return (
    <div className="space-y-5 py-3" data-testid="golden-bell-board">
      {/* Golden Bell Stage Header */}
      <div className="p-4 sm:p-5 rounded-3xl bg-linear-to-r from-amber-500 via-yellow-400 to-amber-500 border-2 border-amber-600 shadow-lg flex flex-wrap items-center justify-between gap-4 text-amber-950">
        <div className="flex items-center gap-3">
          <div
            className={`w-14 h-14 rounded-2xl bg-white/90 border-2 border-amber-600 flex items-center justify-center text-3xl shadow-md transition-transform ${
              isBellRinging ? 'animate-bounce scale-115' : ''
            }`}
          >
            🔔
          </div>
          <div>
            <p className="text-[11px] font-black uppercase tracking-wider text-amber-900">
              Sân khấu Rung Chuông Vàng
            </p>
            <h3 className="text-lg sm:text-xl font-black">
              Bậc {currentIndex + 1} / {questions.length}
            </h3>
          </div>
        </div>

        {/* Hearts + Timer */}
        <div className="flex items-center gap-2">
          <div
            className="px-3 py-1.5 rounded-2xl bg-white/90 border border-amber-600/30 flex items-center gap-1"
            title="Tim cứu trợ"
          >
            {[0, 1, 2].map((i) => (
              <Heart
                key={i}
                className={`w-4 h-4 ${
                  i < hearts ? 'text-rose-500 fill-rose-500' : 'text-slate-300'
                }`}
              />
            ))}
          </div>
          <span
            className={`px-3 py-1.5 rounded-2xl bg-white/90 font-black text-xs flex items-center gap-1 border border-amber-600/30 ${
              timeLeft <= 5 ? 'text-rose-600 animate-pulse' : 'text-amber-950'
            }`}
          >
            <Timer className="w-4 h-4" />
            {timeLeft}s
          </span>
        </div>
      </div>

      {/* Main Split: Ladder + Arena */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Milestone Ladder */}
        <div className="lg:col-span-3 order-2 lg:order-1 p-4 rounded-3xl bg-amber-50 border border-amber-200 space-y-1.5">
          <p className="text-[11px] font-black uppercase tracking-wider text-amber-800 mb-2 text-center">
            🏆 Bậc thang tri thức
          </p>
          <div className="flex lg:flex-col-reverse flex-wrap gap-1.5 justify-center">
            {questions.map((_, idx) => {
              const log = answersLog[idx];
              const isCurrent = idx === currentIndex;
              let cls = 'bg-white border-amber-200 text-amber-900';
              if (log?.isCorrect) cls = 'bg-emerald-500 border-emerald-600 text-white';
              else if (log && !log.isCorrect) cls = 'bg-rose-100 border-rose-300 text-rose-700';
              else if (isCurrent) cls = 'bg-amber-500 border-amber-700 text-white shadow-md scale-[1.03]';
              return (
                <div
                  key={idx}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-black flex items-center justify-between gap-2 transition-all ${cls}`}
                >
                  <span>Bậc {idx + 1}</span>
                  <span>
                    {log?.isCorrect ? '🔔' : log ? '•' : isCurrent ? '◀' : `+${100 + (idx + 1) * 15}`}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Question + Lifelines */}
        <div className="lg:col-span-9 order-1 lg:order-2 space-y-4">
          {/* Lifelines */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-black text-amber-800">Quyền trợ giúp:</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={usedFiftyFifty || answered}
                onClick={handleUseFiftyFifty}
                className={`px-3.5 py-2 rounded-xl text-xs font-black border flex items-center gap-1.5 transition-all cursor-pointer ${
                  usedFiftyFifty
                    ? 'bg-slate-100 text-slate-400 border-slate-200 line-through cursor-not-allowed'
                    : 'bg-white hover:bg-amber-50 text-amber-900 border-amber-400 shadow-xs'
                }`}
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>50 / 50</span>
              </button>
              <button
                type="button"
                disabled={usedHint || answered}
                onClick={handleUseHint}
                className={`px-3.5 py-2 rounded-xl text-xs font-black border flex items-center gap-1.5 transition-all cursor-pointer ${
                  usedHint
                    ? 'bg-slate-100 text-slate-400 border-slate-200 line-through cursor-not-allowed'
                    : 'bg-white hover:bg-indigo-50 text-indigo-800 border-indigo-300 shadow-xs'
                }`}
              >
                <Lightbulb className="w-3.5 h-3.5" />
                <span>Gợi ý kiến thức</span>
              </button>
            </div>
          </div>

          {/* Question Box */}
          <div className="p-6 sm:p-8 rounded-3xl bg-white border-2 border-amber-300 shadow-lg text-center space-y-3">
            <h3 className="text-lg sm:text-2xl font-black text-slate-900 leading-snug">
              {currentQ.question}
            </h3>
            {showHintBox && (
              <div className="p-3 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs sm:text-sm font-bold text-indigo-900">
                💡 Gợi ý: {currentQ.hint || `Hãy nhớ lại kiến thức trọng tâm: ${currentQ.explanation.slice(0, 90)}...`}
              </div>
            )}
          </div>

          {/* Options */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {currentQ.options.map((opt, idx) => {
              if (hiddenOptions.includes(idx)) {
                return (
                  <div
                    key={idx}
                    className="p-4 sm:p-5 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 text-slate-300 text-center text-xs font-bold flex items-center justify-center"
                  >
                    Đã loại bỏ bởi 50/50
                  </div>
                );
              }
              const isSelected = selectedOption === idx;
              const isCorrect = idx === currentQ.correctAnswerIndex;
              let style =
                'bg-white border-2 border-slate-200 text-slate-800 hover:border-amber-400 hover:bg-amber-50/50';
              if (answered) {
                if (isCorrect) style = 'bg-emerald-500 border-2 border-emerald-600 text-white shadow-lg';
                else if (isSelected) style = 'bg-rose-500 border-2 border-rose-600 text-white shadow-md';
                else style = 'bg-slate-100 border-slate-200 text-slate-400 opacity-60';
              }
              return (
                <button
                  key={idx}
                  type="button"
                  disabled={answered}
                  onClick={() => handleAnswer(idx)}
                  className={`p-4 sm:p-5 rounded-2xl text-left font-extrabold text-sm sm:text-base transition-all flex items-center justify-between gap-3 cursor-pointer ${style}`}
                >
                  <div className="flex items-center gap-3">
                    <span className="w-8 h-8 rounded-xl bg-amber-100 text-amber-900 flex items-center justify-center font-black text-xs shrink-0">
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
            <div className="p-4 sm:p-5 rounded-3xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="text-xs sm:text-sm text-amber-950">
                <span className="font-black block text-amber-900 mb-0.5">
                  {selectedOption === currentQ.correctAnswerIndex
                    ? '🔔 KENG! RUNG CHUÔNG CHÍNH XÁC!'
                    : hearts > 0
                    ? '❤️ ĐÃ DÙNG 1 TIM CỨU TRỢ! CÙNG XEM ĐÁP ÁN ĐÚNG:'
                    : '💡 ĐÁP ÁN ĐÚNG ĐỂ EM GHI NHỚ BÀI HỌC:'}
                </span>
                <span>{currentQ.explanation}</span>
              </div>
              <button
                type="button"
                onClick={handleNext}
                className="shrink-0 flex items-center gap-1.5 px-6 py-3 rounded-2xl bg-amber-500 hover:bg-amber-600 text-white font-black text-sm shadow-md cursor-pointer"
              >
                <span>{currentIndex + 1 < questions.length ? 'BẬC TIẾP THEO' : 'KẾT THÚC 🔔'}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
