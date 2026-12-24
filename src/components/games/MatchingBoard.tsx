import React from 'react';
import {
  CheckCircle,
  Clock,
  Flame,
  RotateCcw,
  Share2,
  Trophy,
  Link2,
} from 'lucide-react';
import type { MatchingPair, StudentGameAnswerRecord } from '../../types';
import { sfx } from '../../utils/audioEffects';
import { shuffleCards } from '../../utils/memoryCardUtils';
import type { SharedGameBoardProps } from './types';

const LINE_COLORS = ['#10B981', '#6366F1', '#F59E0B', '#EC4899', '#06B6D4', '#8B5CF6', '#EF4444', '#14B8A6'];

interface MatchingBoardProps extends SharedGameBoardProps {
  pairs: MatchingPair[];
}

export const MatchingBoard: React.FC<MatchingBoardProps> = ({
  pairs,
  difficulty = 'Vừa',
  soundEnabled = true,
  sessionKey,
  hideCompletionCard = false,
  onPlaySound,
  onScoreChange,
  onComplete,
  onPublishAndShare,
  onOpenLeaderboard,
}) => {
  const [rightItems, setRightItems] = React.useState<MatchingPair[]>(() => shuffleCards(pairs));
  const [selectedLeftId, setSelectedLeftId] = React.useState<string | null>(null);
  const [dragLeftId, setDragLeftId] = React.useState<string | null>(null);
  const [hoverRightId, setHoverRightId] = React.useState<string | null>(null);
  const [matchedIds, setMatchedIds] = React.useState<string[]>([]);
  const [wrongFlash, setWrongFlash] = React.useState<{ leftId: string; rightId: string } | null>(null);

  const [attempts, setAttempts] = React.useState(0);
  const [score, setScore] = React.useState(0);
  const [streak, setStreak] = React.useState(0);
  const [maxStreak, setMaxStreak] = React.useState(0);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const [isCompleted, setIsCompleted] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{ ok: boolean; title: string; detail: string } | null>(null);
  const [answersLog, setAnswersLog] = React.useState<StudentGameAnswerRecord[]>([]);

  const [lines, setLines] = React.useState<
    Array<{ id: string; x1: number; y1: number; x2: number; y2: number; color: string }>
  >([]);

  const containerRef = React.useRef<HTMLDivElement>(null);
  const leftAnchorRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const rightAnchorRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const startedAtRef = React.useRef<number>(Date.now());
  const wrongAttemptsRef = React.useRef<Record<string, number>>({});
  const wrongAttemptsMapRef = React.useRef<Record<string, string[]>>({});

  const play = React.useCallback(
    (type: 'click' | 'correct' | 'wrong' | 'fanfare') => {
      if (!soundEnabled) return;
      if (onPlaySound) {
        onPlaySound(type);
        return;
      }
      if (type === 'click') sfx.playClick();
      else if (type === 'correct') sfx.playCorrect();
      else if (type === 'wrong') sfx.playWrong();
      else if (type === 'fanfare') sfx.playFanfare();
    },
    [soundEnabled, onPlaySound]
  );

  const resetBoard = React.useCallback(() => {
    setRightItems(shuffleCards(pairs));
    setSelectedLeftId(null);
    setDragLeftId(null);
    setHoverRightId(null);
    setMatchedIds([]);
    setWrongFlash(null);
    setAttempts(0);
    setScore(0);
    setStreak(0);
    setMaxStreak(0);
    setElapsedSeconds(0);
    setIsCompleted(false);
    setFeedback(null);
    setAnswersLog([]);
    setLines([]);
    startedAtRef.current = Date.now();
    wrongAttemptsRef.current = {};
    wrongAttemptsMapRef.current = {};
  }, [pairs]);

  const sig = React.useMemo(
    () => pairs.map((p) => `${p.id}:${p.leftText}:${p.rightText}`).join('|'),
    [pairs]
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
      progressCount: matchedIds.length,
      elapsedSeconds,
      moves: attempts,
    });
  }, [score, streak, matchedIds.length, elapsedSeconds, attempts]);

  // Measure and draw SVG connecting lines for all matched pairs
  const recomputeLines = React.useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const cRect = container.getBoundingClientRect();
    const nextLines: typeof lines = [];

    matchedIds.forEach((id, idx) => {
      const leftEl = leftAnchorRefs.current[id];
      const rightEl = rightAnchorRefs.current[id];
      if (!leftEl || !rightEl) return;
      const lr = leftEl.getBoundingClientRect();
      const rr = rightEl.getBoundingClientRect();
      nextLines.push({
        id,
        x1: lr.right - cRect.left,
        y1: lr.top + lr.height / 2 - cRect.top,
        x2: rr.left - cRect.left,
        y2: rr.top + rr.height / 2 - cRect.top,
        color: LINE_COLORS[idx % LINE_COLORS.length],
      });
    });
    setLines(nextLines);
  }, [matchedIds]);

  React.useEffect(() => {
    recomputeLines();
    window.addEventListener('resize', recomputeLines);
    return () => window.removeEventListener('resize', recomputeLines);
  }, [recomputeLines, rightItems]);

  const tryConnect = (leftId: string, rightId: string) => {
    if (isCompleted || matchedIds.includes(leftId) || matchedIds.includes(rightId)) return;

    const nextAttempts = attempts + 1;
    setAttempts(nextAttempts);
    setSelectedLeftId(null);
    setDragLeftId(null);
    setHoverRightId(null);

    const leftPair = pairs.find((p) => p.id === leftId);
    const rightPair = pairs.find((p) => p.id === rightId);
    if (!leftPair || !rightPair) return;

    if (leftId === rightId) {
      const diffBonus = difficulty === 'Thử thách' ? 30 : difficulty === 'Vừa' ? 15 : 0;
      const nextStreak = streak + 1;
      const nextMaxStreak = Math.max(maxStreak, nextStreak);
      const pts = 100 + diffBonus + (nextStreak > 1 ? nextStreak * 15 : 0);
      const nextScore = score + pts;
      const nextMatched = [...matchedIds, leftId];
      const wrongCount = wrongAttemptsRef.current[leftId] || 0;
      const hadError = wrongCount > 0;
      const wrongList = wrongAttemptsMapRef.current[leftId] || [];
      const elapsedNow = Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000));

      const nextLog: StudentGameAnswerRecord[] = [
        ...answersLog,
        {
          questionId: leftPair.id,
          question: leftPair.leftText,
          selectedAnswer: rightPair.rightText,
          correctAnswer: leftPair.rightText,
          isCorrect: !hadError,
          itemType: 'matching',
          attemptCount: wrongCount + 1,
          ...(wrongList.length > 0 ? { wrongAttempts: wrongList.slice(0, 8) } : {}),
          ...(leftPair.explanation ? { explanation: leftPair.explanation } : {}),
          ...(leftPair.sourceCitation ? { sourceCitation: leftPair.sourceCitation } : {}),
          ...(leftPair.knowledgeId ? { knowledgeId: leftPair.knowledgeId } : {}),
          timeSeconds: elapsedNow,
        },
      ];

      setMatchedIds(nextMatched);
      setScore(nextScore);
      setStreak(nextStreak);
      setMaxStreak(nextMaxStreak);
      setAnswersLog(nextLog);
      setFeedback({
        ok: true,
        title: `🎉 Nối chính xác! +${pts} điểm`,
        detail: leftPair.explanation,
      });
      play('correct');

      if (nextMatched.length >= pairs.length) {
        setIsCompleted(true);
        play('fanfare');
        onComplete?.({
          score: nextScore,
          correctCount: nextLog.filter((a) => a.isCorrect).length,
          totalQuestions: pairs.length,
          totalMoves: nextAttempts,
          elapsedSeconds: elapsedNow,
          maxStreak: nextMaxStreak,
          answersLog: nextLog,
        });
      }
    } else {
      wrongAttemptsRef.current[leftId] = (wrongAttemptsRef.current[leftId] || 0) + 1;
      const prevWrong = wrongAttemptsMapRef.current[leftId] || [];
      const wrongDesc = `Nối nhầm "${leftPair.leftText}" → "${rightPair.rightText}"`;
      if (!prevWrong.includes(wrongDesc) && prevWrong.length < 8) {
        wrongAttemptsMapRef.current[leftId] = [...prevWrong, wrongDesc];
      }
      setStreak(0);
      setWrongFlash({ leftId, rightId });
      setFeedback({
        ok: false,
        title: 'Chưa khớp rồi! Em thử nối lại nhé.',
        detail: `"${leftPair.leftText}" chưa tương ứng với "${rightPair.rightText}".`,
      });
      play('wrong');
      setTimeout(() => setWrongFlash(null), 650);
    }
  };

  if (isCompleted && !hideCompletionCard) {
    return (
      <div className="py-8 text-center max-w-lg mx-auto space-y-5">
        <div className="text-6xl animate-bounce">🧩</div>
        <h2 className="text-2xl sm:text-3xl font-black text-slate-900">
          GHÉP ĐÔI HOÀN TẤT {pairs.length}/{pairs.length} CẶP!
        </h2>
        <div className="p-6 rounded-3xl bg-white border-2 border-indigo-200 shadow-md grid grid-cols-3 gap-3 text-center">
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Tổng điểm</p>
            <p className="text-2xl font-black text-indigo-600">{score}</p>
          </div>
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Số lần nối</p>
            <p className="text-2xl font-black text-emerald-600">{attempts}</p>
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
            <span>Trộn lại &amp; chơi tiếp</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 py-4" data-testid="matching-board">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-black">
        <span className="px-3 py-1 rounded-full bg-indigo-100 text-indigo-800 border border-indigo-200 flex items-center gap-1.5">
          <Link2 className="w-3.5 h-3.5" />
          Đã nối {matchedIds.length}/{pairs.length} cặp • {attempts} lần thử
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

      <p className="text-xs text-center text-slate-600 font-medium bg-indigo-50/70 py-2 px-4 rounded-xl border border-indigo-100">
        Hướng dẫn: Chọn 1 ô ở <b>Cột A</b> rồi chọn ô tương ứng ở <b>Cột B</b> (hoặc <b>kéo thả</b> từ Cột A sang Cột B) để nối dây!
      </p>

      {feedback && (
        <div
          className={`p-3 rounded-2xl border text-xs font-semibold text-center animate-in fade-in duration-150 ${
            feedback.ok
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : 'bg-rose-50 border-rose-300 text-rose-900'
          }`}
        >
          <span className="font-black mr-1.5">{feedback.title}</span>
          <span>{feedback.detail}</span>
        </div>
      )}

      {/* Two Columns with SVG Connector Layer */}
      <div ref={containerRef} className="relative grid grid-cols-2 gap-8 sm:gap-16 items-start">
        {/* SVG Connecting Lines */}
        <svg className="pointer-events-none absolute inset-0 w-full h-full z-10 overflow-visible">
          {lines.map((ln) => {
            const cx = (ln.x1 + ln.x2) / 2;
            return (
              <g key={ln.id}>
                <path
                  d={`M ${ln.x1} ${ln.y1} C ${cx} ${ln.y1}, ${cx} ${ln.y2}, ${ln.x2} ${ln.y2}`}
                  fill="none"
                  stroke={ln.color}
                  strokeWidth={4}
                  strokeLinecap="round"
                  opacity={0.9}
                />
                <circle cx={ln.x1} cy={ln.y1} r={5} fill={ln.color} stroke="#FFF" strokeWidth={2} />
                <circle cx={ln.x2} cy={ln.y2} r={5} fill={ln.color} stroke="#FFF" strokeWidth={2} />
              </g>
            );
          })}
        </svg>

        {/* Column A */}
        <div className="space-y-3 relative z-20">
          <div className="text-center text-xs font-black uppercase text-indigo-700 bg-indigo-50 py-1.5 rounded-xl border border-indigo-200">
            Cột A (Khái niệm / Thuật ngữ)
          </div>
          {pairs.map((p, idx) => {
            const isMatched = matchedIds.includes(p.id);
            const isSelected = selectedLeftId === p.id;
            const isWrong = wrongFlash?.leftId === p.id;
            const matchColor = isMatched ? LINE_COLORS[matchedIds.indexOf(p.id) % LINE_COLORS.length] : undefined;

            return (
              <button
                key={p.id}
                ref={(el) => {
                  leftAnchorRefs.current[p.id] = el;
                }}
                type="button"
                draggable={!isMatched}
                onDragStart={() => {
                  if (!isMatched) {
                    setDragLeftId(p.id);
                    setSelectedLeftId(p.id);
                    play('click');
                  }
                }}
                onDragEnd={() => {
                  setDragLeftId(null);
                  setHoverRightId(null);
                }}
                onClick={() => {
                  if (isMatched) return;
                  play('click');
                  setSelectedLeftId(isSelected ? null : p.id);
                }}
                style={isMatched ? { borderColor: matchColor } : undefined}
                className={`w-full p-3.5 sm:p-4 rounded-2xl border-2 text-left text-xs sm:text-sm font-bold transition-all flex items-center gap-2.5 cursor-pointer shadow-xs ${
                  isMatched
                    ? 'bg-emerald-50/90 text-emerald-950'
                    : isWrong
                    ? 'bg-rose-100 border-rose-500 text-rose-900 animate-pulse'
                    : isSelected
                    ? 'bg-indigo-600 border-indigo-700 text-white scale-102 shadow-md'
                    : 'bg-white border-indigo-200 text-slate-900 hover:border-indigo-400 hover:bg-indigo-50/40'
                }`}
              >
                <span className="text-lg shrink-0">{p.leftIcon || `${idx + 1}.`}</span>
                <span className="flex-1 leading-snug">{p.leftText}</span>
                {isMatched && <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />}
              </button>
            );
          })}
        </div>

        {/* Column B */}
        <div className="space-y-3 relative z-20">
          <div className="text-center text-xs font-black uppercase text-emerald-700 bg-emerald-50 py-1.5 rounded-xl border border-emerald-200">
            Cột B (Công dụng / Ý nghĩa)
          </div>
          {rightItems.map((p) => {
            const isMatched = matchedIds.includes(p.id);
            const isWrong = wrongFlash?.rightId === p.id;
            const isHovered = hoverRightId === p.id;
            const matchColor = isMatched ? LINE_COLORS[matchedIds.indexOf(p.id) % LINE_COLORS.length] : undefined;

            return (
              <button
                key={p.id}
                ref={(el) => {
                  rightAnchorRefs.current[p.id] = el;
                }}
                type="button"
                onDragOver={(e) => {
                  if (!isMatched && dragLeftId) {
                    e.preventDefault();
                    setHoverRightId(p.id);
                  }
                }}
                onDragLeave={() => setHoverRightId(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!isMatched && dragLeftId) {
                    tryConnect(dragLeftId, p.id);
                  }
                }}
                onClick={() => {
                  if (isMatched || !selectedLeftId) return;
                  tryConnect(selectedLeftId, p.id);
                }}
                style={isMatched ? { borderColor: matchColor } : undefined}
                className={`w-full p-3.5 sm:p-4 rounded-2xl border-2 text-left text-xs sm:text-sm font-bold transition-all flex items-center gap-2.5 cursor-pointer shadow-xs ${
                  isMatched
                    ? 'bg-emerald-50/90 text-emerald-950'
                    : isWrong
                    ? 'bg-rose-100 border-rose-500 text-rose-900 animate-pulse'
                    : isHovered
                    ? 'bg-amber-100 border-amber-500 text-amber-950 scale-102'
                    : selectedLeftId
                    ? 'bg-white border-emerald-300 text-slate-900 hover:border-emerald-500 hover:bg-emerald-50/60'
                    : 'bg-white border-slate-200 text-slate-800'
                }`}
              >
                {p.rightIcon && <span className="text-lg shrink-0">{p.rightIcon}</span>}
                <span className="flex-1 leading-snug">{p.rightText}</span>
                {isMatched && <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
