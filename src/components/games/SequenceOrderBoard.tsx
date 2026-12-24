import React from 'react';
import {
  ArrowUp,
  ArrowDown,
  CheckCircle,
  XCircle,
  RotateCcw,
  Share2,
  Trophy,
  Flame,
  GripVertical,
  ChevronRight,
  Clock,
} from 'lucide-react';
import type { SequenceTask, StudentGameAnswerRecord } from '../../types';
import { sfx } from '../../utils/audioEffects';
import { shuffleCards } from '../../utils/memoryCardUtils';
import type { SharedGameBoardProps } from './types';

function makeShuffledOrder(steps: string[]): string[] {
  if (steps.length <= 1) return [...steps];
  let attempt = shuffleCards(steps);
  // Guarantee initial shuffled order differs from exact answer when possible
  for (let i = 0; i < 6; i++) {
    const isSame = attempt.every((s, idx) => s === steps[idx]);
    if (!isSame) return attempt;
    attempt = shuffleCards(steps);
  }
  return attempt;
}

interface SequenceOrderBoardProps extends SharedGameBoardProps {
  tasks: SequenceTask[];
}

export const SequenceOrderBoard: React.FC<SequenceOrderBoardProps> = ({
  tasks,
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
  const [orderedSteps, setOrderedSteps] = React.useState<string[]>(() =>
    tasks[0] ? makeShuffledOrder(tasks[0].steps) : []
  );
  const [dragIdx, setDragIdx] = React.useState<number | null>(null);
  const [checked, setChecked] = React.useState(false);

  const [score, setScore] = React.useState(0);
  const [streak, setStreak] = React.useState(0);
  const [maxStreak, setMaxStreak] = React.useState(0);
  const [correctTasksCount, setCorrectTasksCount] = React.useState(0);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const [answersLog, setAnswersLog] = React.useState<StudentGameAnswerRecord[]>([]);
  const [isCompleted, setIsCompleted] = React.useState(false);

  const startedAtRef = React.useRef<number>(Date.now());
  const taskStartRef = React.useRef<number>(Date.now());

  const play = React.useCallback(
    (type: 'click' | 'correct' | 'wrong' | 'fanfare' | 'boost') => {
      if (!soundEnabled) return;
      if (onPlaySound) {
        onPlaySound(type);
        return;
      }
      if (type === 'click') sfx.playClick();
      else if (type === 'boost') sfx.playBoost();
      else if (type === 'correct') sfx.playCorrect();
      else if (type === 'wrong') sfx.playWrong();
      else if (type === 'fanfare') sfx.playFanfare();
    },
    [soundEnabled, onPlaySound]
  );

  const resetBoard = React.useCallback(() => {
    setCurrentIdx(0);
    setOrderedSteps(tasks[0] ? makeShuffledOrder(tasks[0].steps) : []);
    setDragIdx(null);
    setChecked(false);
    setScore(0);
    setStreak(0);
    setMaxStreak(0);
    setCorrectTasksCount(0);
    setElapsedSeconds(0);
    setAnswersLog([]);
    setIsCompleted(false);
    startedAtRef.current = Date.now();
    taskStartRef.current = Date.now();
  }, [tasks]);

  const sig = React.useMemo(
    () => tasks.map((t) => `${t.id}:${t.steps.join('>')}`).join('|'),
    [tasks]
  );

  React.useEffect(() => {
    resetBoard();
  }, [sig, sessionKey, resetBoard]);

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
      progressCount: checked ? currentIdx + 1 : currentIdx,
      elapsedSeconds,
    });
  }, [score, streak, checked, currentIdx, elapsedSeconds]);

  const moveStep = (fromIdx: number, toIdx: number) => {
    if (checked || fromIdx === toIdx || toIdx < 0 || toIdx >= orderedSteps.length) return;
    play('click');
    setOrderedSteps((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  const currentTask = tasks[currentIdx];

  const handleCheckOrder = () => {
    if (!currentTask || checked) return;
    const rightPositions = orderedSteps.filter((s, i) => s === currentTask.steps[i]).length;
    const allCorrect = rightPositions === currentTask.steps.length;
    const timeTaken = Math.max(1, Math.round((Date.now() - taskStartRef.current) / 1000));

    let nextScore = score;
    let nextStreak = streak;
    let nextMaxStreak = maxStreak;
    let nextCorrectCount = correctTasksCount;

    if (allCorrect) {
      nextStreak = streak + 1;
      nextMaxStreak = Math.max(maxStreak, nextStreak);
      nextCorrectCount = correctTasksCount + 1;
      nextScore = score + 120 + (nextStreak > 1 ? nextStreak * 20 : 0);
      play('boost');
      setTimeout(() => play('correct'), 160);
    } else {
      nextStreak = 0;
      nextScore = score + rightPositions * 20;
      play('wrong');
    }

    setChecked(true);
    setScore(nextScore);
    setStreak(nextStreak);
    setMaxStreak(nextMaxStreak);
    setCorrectTasksCount(nextCorrectCount);
    const isPartial = !allCorrect && rightPositions > 0;
    setAnswersLog((prev) => [
      ...prev,
      {
        questionId: currentTask.id,
        question: currentTask.prompt,
        selectedAnswer: orderedSteps.map((s, i) => `${i + 1}. ${s}`).join(' → '),
        correctAnswer: currentTask.steps.map((s, i) => `${i + 1}. ${s}`).join(' → '),
        isCorrect: allCorrect,
        isPartial,
        itemType: 'sequence',
        studentSteps: [...orderedSteps],
        expectedSteps: [...currentTask.steps],
        ...(currentTask.explanation ? { explanation: currentTask.explanation } : {}),
        ...(currentTask.sourceCitation ? { sourceCitation: currentTask.sourceCitation } : {}),
        ...(currentTask.knowledgeId ? { knowledgeId: currentTask.knowledgeId } : {}),
        timeSeconds: timeTaken,
      },
    ]);
  };

  const handleNext = () => {
    if (currentIdx < tasks.length - 1) {
      const nextIdx = currentIdx + 1;
      setCurrentIdx(nextIdx);
      setOrderedSteps(makeShuffledOrder(tasks[nextIdx].steps));
      setChecked(false);
      taskStartRef.current = Date.now();
    } else {
      const elapsedNow = Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000));
      setIsCompleted(true);
      play('fanfare');
      onComplete?.({
        score,
        correctCount: correctTasksCount,
        totalQuestions: tasks.length,
        elapsedSeconds: elapsedNow,
        maxStreak,
        answersLog,
      });
    }
  };

  const rocketProgressPct =
    tasks.length > 0
      ? Math.round(((checked ? currentIdx + 1 : currentIdx) / tasks.length) * 100)
      : 0;

  if (isCompleted && !hideCompletionCard) {
    return (
      <div className="py-8 text-center max-w-lg mx-auto space-y-5">
        <div className="text-6xl animate-bounce">🚀</div>
        <h2 className="text-2xl sm:text-3xl font-black text-slate-900">
          PHÓNG TÊN LỬA THÀNH CÔNG!
        </h2>
        <div className="p-6 rounded-3xl bg-white border-2 border-sky-200 shadow-md grid grid-cols-3 gap-3 text-center">
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Tổng điểm</p>
            <p className="text-2xl font-black text-sky-600">{score}</p>
          </div>
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Sắp đúng hết</p>
            <p className="text-2xl font-black text-emerald-600">{correctTasksCount}/{tasks.length}</p>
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
            <span>Sắp xếp lại từ đầu</span>
          </button>
        </div>
      </div>
    );
  }

  if (!currentTask) return null;

  return (
    <div className="space-y-5 py-4" data-testid="sequence-order-board">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-black">
        <span className="px-3 py-1 rounded-full bg-sky-100 text-sky-900 border border-sky-300">
          🚀 Bài sắp xếp {currentIdx + 1}/{tasks.length} • Độ cao tên lửa: {rocketProgressPct}%
        </span>
        <div className="flex items-center gap-2">
          {streak > 1 && (
            <span className="px-3 py-1 rounded-full bg-orange-100 text-orange-700 border border-orange-300 flex items-center gap-1">
              <Flame className="w-3.5 h-3.5" />
              Chuỗi x{streak}
            </span>
          )}
          <span className="px-3 py-1 rounded-full bg-white text-slate-700 border border-slate-200 flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-slate-500" />
            {elapsedSeconds}s
          </span>
        </div>
      </div>

      {/* Horizontal Rocket Progress Track */}
      <div className="p-3 rounded-2xl bg-linear-to-r from-indigo-900 via-sky-900 to-indigo-900 border-2 border-sky-400 shadow-inner relative h-14 flex items-center overflow-hidden">
        <div className="absolute inset-x-4 top-1/2 -translate-y-1/2 border-t-2 border-dashed border-sky-300/60" />
        <div
          className="relative z-10 text-3xl transition-all duration-700 ease-out drop-shadow-lg"
          style={{ left: `calc(${Math.min(92, rocketProgressPct)}% )` }}
        >
          🚀
        </div>
        <span className="absolute right-3 text-xl">🌟</span>
      </div>

      {/* Prompt Card */}
      <div className="p-5 rounded-3xl bg-white border-2 border-sky-200 shadow-md text-center space-y-2 max-w-3xl mx-auto">
        <div className="text-3xl">{currentTask.icon || '📋'}</div>
        <h3 className="text-lg sm:text-xl font-black text-slate-900 leading-snug">
          {currentTask.prompt}
        </h3>
        <p className="text-xs text-slate-500 font-medium">
          Kéo thả thẻ bước (hoặc nhấn nút <b>▲ / ▼</b>) để xếp đúng thứ tự từ Bước 1 đến Bước {currentTask.steps.length}!
        </p>
        {currentTask.hint && !checked && (
          <p className="text-xs font-semibold text-sky-700 bg-sky-50 inline-block px-3 py-1 rounded-full">
            Gợi ý: {currentTask.hint}
          </p>
        )}
      </div>

      {/* Reorderable Step Cards */}
      <div className="space-y-2.5 max-w-2xl mx-auto">
        {orderedSteps.map((step, idx) => {
          const isExact = checked && step === currentTask.steps[idx];
          const isWrong = checked && step !== currentTask.steps[idx];

          return (
            <div
              key={`${step}-${idx}`}
              data-testid={`sequence-step-${idx}`}
              draggable={!checked}
              onDragStart={() => {
                if (!checked) setDragIdx(idx);
              }}
              onDragOver={(e) => {
                if (!checked && dragIdx !== null) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (!checked && dragIdx !== null) {
                  moveStep(dragIdx, idx);
                  setDragIdx(null);
                }
              }}
              onDragEnd={() => setDragIdx(null)}
              className={`p-3.5 sm:p-4 rounded-2xl border-2 flex items-center gap-3 transition-all shadow-xs ${
                isExact
                  ? 'bg-emerald-50 border-emerald-500 text-emerald-950'
                  : isWrong
                  ? 'bg-rose-50 border-rose-400 text-rose-950'
                  : dragIdx === idx
                  ? 'bg-sky-100 border-sky-500 opacity-70'
                  : 'bg-white border-slate-200 hover:border-sky-400 cursor-grab active:cursor-grabbing'
              }`}
            >
              <GripVertical className="w-4 h-4 text-slate-400 shrink-0 hidden sm:block" />
              <span
                className={`w-8 h-8 rounded-xl font-black text-xs flex items-center justify-center shrink-0 ${
                  isExact
                    ? 'bg-emerald-600 text-white'
                    : isWrong
                    ? 'bg-rose-500 text-white'
                    : 'bg-sky-100 text-sky-800'
                }`}
              >
                {idx + 1}
              </span>
              <span className="flex-1 text-xs sm:text-sm font-bold leading-snug">{step}</span>

              {!checked ? (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label="Di chuyển lên"
                    disabled={idx === 0}
                    onClick={() => moveStep(idx, idx - 1)}
                    className="p-1.5 rounded-lg bg-slate-100 hover:bg-sky-100 text-slate-700 disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowUp className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Di chuyển xuống"
                    disabled={idx === orderedSteps.length - 1}
                    onClick={() => moveStep(idx, idx + 1)}
                    className="p-1.5 rounded-lg bg-slate-100 hover:bg-sky-100 text-slate-700 disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowDown className="w-4 h-4" />
                  </button>
                </div>
              ) : isExact ? (
                <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
              ) : (
                <XCircle className="w-5 h-5 text-rose-600 shrink-0" />
              )}
            </div>
          );
        })}
      </div>

      {/* Action / Feedback */}
      <div className="max-w-2xl mx-auto">
        {!checked ? (
          <button
            type="button"
            data-testid="check-sequence-btn"
            onClick={handleCheckOrder}
            className="w-full py-3.5 rounded-2xl bg-linear-to-r from-sky-600 to-indigo-600 hover:opacity-95 text-white font-black text-sm shadow-lg cursor-pointer"
          >
            KIỂM TRA THỨ TỰ CÁC BƯỚC 🚀
          </button>
        ) : (
          <div className="p-4 sm:p-5 rounded-3xl bg-indigo-50 border border-indigo-200 space-y-3">
            <div className="text-xs sm:text-sm text-indigo-950 space-y-1.5">
              <p className="font-black text-indigo-900">
                {orderedSteps.every((s, i) => s === currentTask.steps[i])
                  ? '🎉 XUẤT SẮC! TÊN LỬA TĂNG TỐC!'
                  : '💡 THỨ TỰ ĐÚNG CHUẨN LÀ:'}
              </p>
              {!orderedSteps.every((s, i) => s === currentTask.steps[i]) && (
                <ol className="list-decimal list-inside space-y-0.5 text-emerald-900 font-bold">
                  {currentTask.steps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
              )}
              <p className="text-slate-700">{currentTask.explanation}</p>
            </div>
            <button
              type="button"
              onClick={handleNext}
              className="w-full py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-sm flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>{currentIdx < tasks.length - 1 ? 'BÀI SẮP XẾP TIẾP THEO' : 'XEM KẾT QUẢ 🏆'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
