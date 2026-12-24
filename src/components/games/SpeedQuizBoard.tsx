import React from 'react';
import {
  CheckCircle,
  XCircle,
  ChevronRight,
  RotateCcw,
  Zap,
  Flame,
  Trophy,
  Share2,
  Keyboard,
} from 'lucide-react';
import type { GameQuestion, StudentGameAnswerRecord } from '../../types';
import { sfx } from '../../utils/audioEffects';
import type { SharedGameBoardProps } from './types';

interface SpeedQuizBoardProps extends SharedGameBoardProps {
  questions: GameQuestion[];
}

export const SpeedQuizBoard: React.FC<SpeedQuizBoardProps> = ({
  questions,
  timePerQuestionSeconds = 15,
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
  const [lastPointsGain, setLastPointsGain] = React.useState<{ base: number; speed: number; streak: number } | null>(null);

  const [score, setScore] = React.useState(0);
  const [streak, setStreak] = React.useState(0);
  const [maxStreak, setMaxStreak] = React.useState(0);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const [answersLog, setAnswersLog] = React.useState<StudentGameAnswerRecord[]>([]);
  const [isCompleted, setIsCompleted] = React.useState(false);

  const startedAtRef = React.useRef<number>(Date.now());
  const qStartRef = React.useRef<number>(Date.now());

  const play = React.useCallback(
    (type: 'click' | 'correct' | 'wrong' | 'fanfare' | 'tick') => {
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
    setCurrentIndex(0);
    setSelectedOption(null);
    setAnswered(false);
    setTimeLeft(timePerQuestionSeconds);
    setLastPointsGain(null);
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
  const ratio = timePerQuestionSeconds > 0 ? Math.max(0, timeLeft / timePerQuestionSeconds) : 0;
  const speedMultiplier = ratio >= 0.66 ? 2.0 : ratio >= 0.33 ? 1.5 : 1.0;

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
        const base = 100;
        const speedBonus = Math.round(base * (speedMultiplier - 1) + timeLeft * 4);
        const streakBonus = nextStreak >= 2 ? nextStreak * 25 : 0;
        nextScore = score + base + speedBonus + streakBonus;
        setLastPointsGain({ base, speed: speedBonus, streak: streakBonus });
        play('correct');
      } else {
        nextStreak = 0;
        setLastPointsGain(null);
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
    [currentQ, answered, score, streak, maxStreak, speedMultiplier, timeLeft, play]
  );

  // Countdown with tick urgency in final 3s
  React.useEffect(() => {
    if (!currentQ || answered || isCompleted) return;
    if (timeLeft <= 0) {
      handleAnswer(null);
      return;
    }
    if (timeLeft <= 3) play('tick');
    const id = setTimeout(() => setTimeLeft((t) => t - 1), 1000);
    return () => clearTimeout(id);
  }, [currentQ, answered, isCompleted, timeLeft, handleAnswer, play]);

  const handleNext = React.useCallback(() => {
    if (currentIndex + 1 < questions.length) {
      setCurrentIndex((i) => i + 1);
      setSelectedOption(null);
      setAnswered(false);
      setLastPointsGain(null);
      setTimeLeft(timePerQuestionSeconds);
      qStartRef.current = Date.now();
      play('click');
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
  }, [currentIndex, questions.length, timePerQuestionSeconds, score, answersLog, maxStreak, play, onComplete]);

  // Keyboard shortcuts 1-4 / A-D + Enter/Space for Next
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isCompleted || !currentQ) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      const key = e.key.toUpperCase();
      if (!answered) {
        const keyMap: Record<string, number> = { '1': 0, A: 0, '2': 1, B: 1, '3': 2, C: 2, '4': 3, D: 3 };
        if (key in keyMap && keyMap[key] < currentQ.options.length) {
          e.preventDefault();
          handleAnswer(keyMap[key]);
        }
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isCompleted, currentQ, answered, handleAnswer, handleNext]);

  if (isCompleted && !hideCompletionCard) {
    const correctCount = answersLog.filter((a) => a.isCorrect).length;
    return (
      <div className="py-8 text-center max-w-lg mx-auto space-y-5">
        <div className="text-6xl animate-bounce">⚡</div>
        <h2 className="text-2xl sm:text-3xl font-black text-slate-900">
          HOÀN THÀNH ĐẤU TRƯỜNG TỐC ĐỘ!
        </h2>
        <div className="p-6 rounded-3xl bg-white border-2 border-amber-200 shadow-md grid grid-cols-3 gap-3 text-center">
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
            <p className="text-[10px] font-black uppercase text-slate-400">Chuỗi max</p>
            <p className="text-2xl font-black text-orange-600">x{maxStreak}</p>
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
            <span>Tăng tốc lại</span>
          </button>
        </div>
      </div>
    );
  }

  if (!currentQ) return null;

  const barColor =
    ratio > 0.6
      ? 'from-emerald-400 via-teal-400 to-cyan-400'
      : ratio > 0.3
      ? 'from-amber-400 to-orange-500'
      : 'from-rose-500 to-red-600';

  const cardColors = [
    'hover:border-rose-400 hover:bg-rose-50',
    'hover:border-blue-400 hover:bg-blue-50',
    'hover:border-amber-400 hover:bg-amber-50',
    'hover:border-emerald-400 hover:bg-emerald-50',
  ];
  const badgeColors = ['bg-rose-500', 'bg-blue-500', 'bg-amber-500', 'bg-emerald-500'];

  return (
    <div className="space-y-5 py-3 max-w-3xl mx-auto" data-testid="speed-quiz-board">
      {/* Arena HUD */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-black">
        <span className="px-3 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300 flex items-center gap-1">
          <Zap className="w-3.5 h-3.5 fill-current" />
          Câu {currentIndex + 1}/{questions.length}
        </span>
        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1 rounded-full border ${
              speedMultiplier >= 2
                ? 'bg-cyan-100 text-cyan-800 border-cyan-300'
                : speedMultiplier >= 1.5
                ? 'bg-amber-100 text-amber-800 border-amber-300'
                : 'bg-slate-100 text-slate-700 border-slate-300'
            }`}
          >
            Thưởng tốc độ x{speedMultiplier.toFixed(1)}
          </span>
          {streak > 1 && (
            <span className="px-3 py-1 rounded-full bg-orange-100 text-orange-700 border border-orange-300 flex items-center gap-1 animate-pulse">
              <Flame className="w-3.5 h-3.5 fill-current" />
              COMBO x{streak}
            </span>
          )}
        </div>
      </div>

      {/* Shrinking Countdown Bar */}
      <div className="space-y-1">
        <div className="w-full h-4 rounded-full bg-slate-200 overflow-hidden p-0.5 shadow-inner">
          <div
            className={`h-full rounded-full bg-linear-to-r ${barColor} transition-all duration-1000 ease-linear`}
            style={{ width: `${ratio * 100}%` }}
          />
        </div>
        <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
          <span className="flex items-center gap-1">
            <Keyboard className="w-3.5 h-3.5" />
            Phím nhanh: 1–4 hoặc A–D
          </span>
          <span className={timeLeft <= 5 ? 'text-rose-600 font-black animate-pulse' : 'font-black'}>
            ⏱️ Còn {timeLeft} giây
          </span>
        </div>
      </div>

      {/* Question Card */}
      <div className="p-6 sm:p-8 rounded-3xl bg-white border-2 border-amber-200 shadow-lg text-center space-y-3">
        <div className="text-4xl">{currentQ.icon || '⚡'}</div>
        <h3 className="text-lg sm:text-2xl font-black text-slate-900 leading-snug">
          {currentQ.question}
        </h3>
      </div>

      {/* Speed Answer Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        {currentQ.options.map((opt, idx) => {
          const isSelected = selectedOption === idx;
          const isCorrect = idx === currentQ.correctAnswerIndex;
          let style = `bg-white border-2 border-slate-200 text-slate-900 ${cardColors[idx % cardColors.length]}`;
          if (answered) {
            if (isCorrect) style = 'bg-emerald-500 border-2 border-emerald-600 text-white shadow-lg scale-[1.02]';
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
                <span
                  className={`w-9 h-9 rounded-xl text-white flex items-center justify-center font-black text-sm shrink-0 shadow-xs ${
                    answered ? 'bg-black/20' : badgeColors[idx % badgeColors.length]
                  }`}
                >
                  {idx + 1}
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
          <div className="text-xs sm:text-sm text-amber-950 space-y-1">
            <span className="font-black block text-amber-900">
              {selectedOption === currentQ.correctAnswerIndex
                ? `⚡ NHANH NHƯ CHỚP! +${(lastPointsGain?.base || 0) + (lastPointsGain?.speed || 0) + (lastPointsGain?.streak || 0)} điểm`
                : '💡 CỐ GẮNG CÂU SAU NHÉ! ĐÁP ÁN ĐÚNG:'}
            </span>
            {lastPointsGain && (
              <p className="text-[11px] font-bold text-amber-800">
                Gốc +{lastPointsGain.base} • Tốc độ +{lastPointsGain.speed}
                {lastPointsGain.streak > 0 ? ` • Chuỗi +{lastPointsGain.streak}` : ''}
              </p>
            )}
            <span>{currentQ.explanation}</span>
          </div>
          <button
            type="button"
            onClick={handleNext}
            className="shrink-0 flex items-center gap-1.5 px-6 py-3 rounded-2xl bg-amber-500 hover:bg-amber-600 text-white font-black text-sm shadow-md cursor-pointer"
          >
            <span>{currentIndex + 1 < questions.length ? 'CÂU TIẾP (ENTER)' : 'XEM KẾT QUẢ 🏆'}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
