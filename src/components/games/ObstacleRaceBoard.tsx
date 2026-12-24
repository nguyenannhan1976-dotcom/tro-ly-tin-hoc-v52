import React from 'react';
import {
  CheckCircle,
  XCircle,
  ChevronRight,
  RotateCcw,
  Timer,
  Flame,
  Trophy,
  Share2,
  Gauge,
  Flag,
} from 'lucide-react';
import type { GameQuestion, StudentGameAnswerRecord } from '../../types';
import { sfx } from '../../utils/audioEffects';
import type { SharedGameBoardProps } from './types';

const OBSTACLE_EMOJIS = ['🚧', '🪨', '⚡', '🛑', '🌵', '🪵', '🧊', '🔥'];

interface ObstacleRaceBoardProps extends SharedGameBoardProps {
  questions: GameQuestion[];
}

export const ObstacleRaceBoard: React.FC<ObstacleRaceBoardProps> = ({
  questions,
  timePerQuestionSeconds = 20,
  soundEnabled = true,
  sessionKey,
  avatar = '🏎️',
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
  const [progressStage, setProgressStage] = React.useState(0);
  const [vehicleState, setVehicleState] = React.useState<'idle' | 'boost' | 'bump'>('idle');
  const [clearedStages, setClearedStages] = React.useState<number[]>([]);
  const [bumpedStages, setBumpedStages] = React.useState<number[]>([]);

  const [score, setScore] = React.useState(0);
  const [streak, setStreak] = React.useState(0);
  const [maxStreak, setMaxStreak] = React.useState(0);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const [answersLog, setAnswersLog] = React.useState<StudentGameAnswerRecord[]>([]);
  const [isCompleted, setIsCompleted] = React.useState(false);

  const startedAtRef = React.useRef<number>(Date.now());
  const qStartRef = React.useRef<number>(Date.now());

  const racerIcon = React.useMemo(() => {
    const clean = (avatar || '').trim();
    return clean ? clean : '🏎️';
  }, [avatar]);

  const play = React.useCallback(
    (type: 'click' | 'correct' | 'wrong' | 'boost' | 'fanfare') => {
      if (!soundEnabled) return;
      if (onPlaySound) {
        onPlaySound(type);
        return;
      }
      if (type === 'boost') sfx.playBoost();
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
    setProgressStage(0);
    setVehicleState('idle');
    setClearedStages([]);
    setBumpedStages([]);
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
        const speedBonus = Math.max(0, Math.round(timeLeft * 4));
        const nitroBonus = nextStreak >= 2 ? nextStreak * 25 : 0;
        nextScore = score + 100 + speedBonus + nitroBonus;
        setVehicleState('boost');
        setProgressStage(currentIndex + 1);
        setClearedStages((prev) => [...prev, currentIndex]);
        play('boost');
      } else {
        nextStreak = 0;
        setVehicleState('bump');
        setProgressStage(Math.min(questions.length, currentIndex + 0.6));
        setBumpedStages((prev) => [...prev, currentIndex]);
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
    [currentQ, answered, score, streak, maxStreak, timeLeft, currentIndex, questions.length, play]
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

  const handleNextStage = () => {
    setVehicleState('idle');
    if (currentIndex + 1 < questions.length) {
      setCurrentIndex((i) => i + 1);
      setSelectedOption(null);
      setAnswered(false);
      setTimeLeft(timePerQuestionSeconds);
      qStartRef.current = Date.now();
      play('click');
    } else {
      const elapsedNow = Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000));
      setProgressStage(questions.length);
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

  const trackPercent = questions.length > 0 ? Math.min(96, (progressStage / questions.length) * 92 + 4) : 4;
  const speedKmh = vehicleState === 'boost' ? 120 + streak * 15 : vehicleState === 'bump' ? 20 : 65;

  if (isCompleted && !hideCompletionCard) {
    const correctCount = answersLog.filter((a) => a.isCorrect).length;
    return (
      <div className="py-8 text-center max-w-lg mx-auto space-y-5">
        <div className="text-6xl animate-bounce">🏁</div>
        <h2 className="text-2xl sm:text-3xl font-black text-slate-900">
          VỀ ĐÍCH XUẤT SẮC!
        </h2>
        <p className="text-sm font-semibold text-slate-600">
          Vượt qua thành công {correctCount}/{questions.length} chướng ngại vật trên đường đua!
        </p>
        <div className="p-6 rounded-3xl bg-white border-2 border-emerald-200 shadow-md grid grid-cols-3 gap-3 text-center">
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Tổng điểm</p>
            <p className="text-2xl font-black text-amber-600">{score}</p>
          </div>
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Vượt qua</p>
            <p className="text-2xl font-black text-emerald-600">
              {correctCount}/{questions.length}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Thời gian</p>
            <p className="text-2xl font-black text-indigo-600">{elapsedSeconds}s</p>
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
            <span>Đua lại từ đầu</span>
          </button>
        </div>
      </div>
    );
  }

  if (!currentQ) return null;

  return (
    <div className="space-y-5 py-3" data-testid="obstacle-race-board">
      {/* HUD */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-black">
        <span className="px-3 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 flex items-center gap-1.5">
          <Flag className="w-3.5 h-3.5" />
          Chặng {currentIndex + 1}/{questions.length}
        </span>
        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1 rounded-full border flex items-center gap-1 ${
              vehicleState === 'boost'
                ? 'bg-amber-100 text-amber-800 border-amber-300'
                : vehicleState === 'bump'
                ? 'bg-rose-100 text-rose-700 border-rose-300'
                : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            <Gauge className="w-3.5 h-3.5" />
            {speedKmh} km/h
          </span>
          {streak > 1 && (
            <span className="px-3 py-1 rounded-full bg-orange-100 text-orange-700 border border-orange-300 flex items-center gap-1">
              <Flame className="w-3.5 h-3.5" />
              TURBO x{streak}
            </span>
          )}
          <span
            className={`px-3 py-1 rounded-full border flex items-center gap-1 ${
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

      {/* Interactive Race Track */}
      <div className="rounded-3xl bg-linear-to-b from-sky-200 via-sky-100 to-emerald-100 border-2 border-emerald-300 overflow-hidden shadow-md">
        <div className="px-4 pt-3 pb-1 flex items-center justify-between text-[11px] font-black text-emerald-900">
          <span>🚦 XUẤT PHÁT</span>
          <span>
            {vehicleState === 'boost'
              ? '🚀 TĂNG TỐC NITRO!'
              : vehicleState === 'bump'
              ? '💥 VA CHƯỚNG NGẠI VẬT!'
              : 'Đường đua tri thức'}
          </span>
          <span>🏁 ĐÍCH</span>
        </div>

        <div className="relative h-24 mx-3 mb-3 rounded-2xl bg-slate-700 border-b-4 border-slate-900 overflow-hidden flex items-center">
          {/* Center dashed road stripes */}
          <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 border-t-4 border-dashed border-amber-300/70" />

          {/* Progress highlight */}
          <div
            className="absolute left-0 top-0 bottom-0 bg-emerald-500/25 transition-all duration-700"
            style={{ width: `${trackPercent}%` }}
          />

          {/* Stage obstacle markers */}
          {questions.map((q, idx) => {
            const leftPct = questions.length > 0 ? ((idx + 1) / questions.length) * 86 + 6 : 50;
            const isCleared = clearedStages.includes(idx);
            const isBumped = bumpedStages.includes(idx);
            const isCurrent = idx === currentIndex;
            const obstacleEmoji = OBSTACLE_EMOJIS[idx % OBSTACLE_EMOJIS.length];
            return (
              <div
                key={q.id || idx}
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 flex flex-col items-center z-10"
                style={{ left: `${leftPct}%` }}
              >
                <div
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-sm shadow-md border-2 transition-all ${
                    isCleared
                      ? 'bg-emerald-500 border-white text-white scale-90'
                      : isBumped
                      ? 'bg-rose-500 border-white text-white opacity-70'
                      : isCurrent
                      ? 'bg-amber-400 border-white scale-115 animate-bounce'
                      : 'bg-slate-600 border-slate-400'
                  }`}
                  title={`Chặng ${idx + 1}`}
                >
                  {isCleared ? '✓' : isBumped ? '!' : obstacleEmoji}
                </div>
                <span className="text-[9px] font-black text-white/90 mt-0.5 bg-slate-900/60 px-1.5 rounded-full">
                  {idx + 1}
                </span>
              </div>
            );
          })}

          {/* Finish Line */}
          <div className="absolute right-2 inset-y-0 w-3 bg-[repeating-linear-gradient(0deg,#fff,#fff_8px,#111_8px,#111_16px)] opacity-90 rounded-sm" />

          {/* Moving Racer Avatar */}
          <div
            className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-20 transition-all duration-700 ease-out ${
              vehicleState === 'bump' ? 'animate-pulse' : ''
            }`}
            style={{ left: `${trackPercent}%` }}
          >
            <div className="relative flex items-center">
              {vehicleState === 'boost' && (
                <span className="text-xl -mr-1 animate-ping">🔥</span>
              )}
              <div className="w-12 h-12 rounded-2xl bg-white border-2 border-amber-400 shadow-xl flex items-center justify-center text-2xl">
                {racerIcon}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Challenge Question Card */}
      <div className="p-5 sm:p-7 rounded-3xl bg-white border-2 border-emerald-200 shadow-lg text-center space-y-3 max-w-3xl mx-auto">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 text-amber-800 text-xs font-black">
          <span>{OBSTACLE_EMOJIS[currentIndex % OBSTACLE_EMOJIS.length]}</span>
          <span>Thử thách vượt chướng ngại vật số {currentIndex + 1}</span>
        </div>
        <h3 className="text-lg sm:text-2xl font-black text-slate-900 leading-snug">
          {currentQ.question}
        </h3>
        {currentQ.hint && !answered && (
          <p className="text-xs font-semibold text-teal-700 bg-teal-50 inline-block px-3 py-1 rounded-full">
            Gợi ý: {currentQ.hint}
          </p>
        )}
      </div>

      {/* Options */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 max-w-3xl mx-auto">
        {currentQ.options.map((opt, idx) => {
          const isSelected = selectedOption === idx;
          const isCorrect = idx === currentQ.correctAnswerIndex;
          let style =
            'bg-white border-2 border-slate-200 text-slate-800 hover:border-emerald-400 hover:bg-emerald-50/40';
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
        <div className="max-w-3xl mx-auto p-4 sm:p-5 rounded-3xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="text-xs sm:text-sm text-emerald-950">
            <span className="font-black block text-emerald-800 mb-0.5">
              {selectedOption === currentQ.correctAnswerIndex
                ? '🚀 TĂNG TỐC THÀNH CÔNG! VƯỢT CHƯỚNG NGẠI VẬT!'
                : '⚠️ HƠI CHẬM MỘT CHÚT! XEM ĐÁP ÁN ĐÚNG ĐỂ PHÓNG TIẾP:'}
            </span>
            <span>{currentQ.explanation}</span>
          </div>
          <button
            type="button"
            onClick={handleNextStage}
            className="shrink-0 flex items-center gap-1.5 px-6 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm shadow-md cursor-pointer"
          >
            <span>{currentIndex + 1 < questions.length ? 'CHẶNG TIẾP THEO' : 'VỀ ĐÍCH 🏁'}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
