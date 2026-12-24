import React from 'react';
import {
  CheckCircle,
  Eye,
  Lightbulb,
  RotateCcw,
  Share2,
  Sparkles,
  Trophy,
  Timer,
} from 'lucide-react';
import type { CrosswordEntry, StudentGameAnswerRecord } from '../../types';
import { sfx } from '../../utils/audioEffects';
import {
  buildCrosswordLayout,
  cellKey,
  isPlacedWordSolved,
  PlacedCrosswordWord,
} from '../../utils/crosswordUtils';
import { normalizeVietnameseForCrossword } from '../../utils/gameMeta';
import type { SharedGameBoardProps } from './types';

interface CrosswordBoardProps extends SharedGameBoardProps {
  entries: CrosswordEntry[];
}

export const CrosswordBoard: React.FC<CrosswordBoardProps> = ({
  entries,
  soundEnabled = true,
  sessionKey,
  hideCompletionCard = false,
  onPlaySound,
  onScoreChange,
  onComplete,
  onPublishAndShare,
  onOpenLeaderboard,
}) => {
  const layout = React.useMemo(() => buildCrosswordLayout(entries), [entries]);
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [activeWordId, setActiveWordId] = React.useState<string | null>(null);
  const [solvedIds, setSolvedIds] = React.useState<string[]>([]);
  const [revealedIds, setRevealedIds] = React.useState<string[]>([]);
  const [hintsUsed, setHintsUsed] = React.useState(0);
  const [feedback, setFeedback] = React.useState<{
    type: 'ok' | 'err' | 'info';
    text: string;
  } | null>(null);

  const [score, setScore] = React.useState(0);
  const [streak, setStreak] = React.useState(0);
  const [maxStreak, setMaxStreak] = React.useState(0);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const [answersLog, setAnswersLog] = React.useState<StudentGameAnswerRecord[]>([]);
  const [isCompleted, setIsCompleted] = React.useState(false);

  const inputRefs = React.useRef<Record<string, HTMLInputElement | null>>({});
  const startedAtRef = React.useRef<number>(Date.now());
  const finishedRef = React.useRef(false);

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

  const resetGame = React.useCallback(() => {
    setValues({});
    setActiveWordId(layout.words[0]?.id || null);
    setSolvedIds([]);
    setRevealedIds([]);
    setHintsUsed(0);
    setFeedback(null);
    setScore(0);
    setStreak(0);
    setMaxStreak(0);
    setElapsedSeconds(0);
    setAnswersLog([]);
    setIsCompleted(false);
    startedAtRef.current = Date.now();
    finishedRef.current = false;
  }, [layout.words]);

  React.useEffect(() => {
    resetGame();
  }, [sessionKey, entries.length, resetGame]);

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
      progressCount: solvedIds.length,
      elapsedSeconds,
    });
  }, [score, streak, solvedIds.length, elapsedSeconds]);

  const activeWord: PlacedCrosswordWord | null =
    layout.words.find((w) => w.id === activeWordId) || layout.words[0] || null;

  const focusCell = (row: number, col: number) => {
    const el = inputRefs.current[cellKey(row, col)];
    if (el) {
      el.focus();
      el.select();
    }
  };

  const evaluateWordCompletion = React.useCallback(
    (nextValues: Record<string, string>, prevSolved: string[], prevRevealed: string[]) => {
      const newlySolved: PlacedCrosswordWord[] = [];
      for (const word of layout.words) {
        if (!prevSolved.includes(word.id) && isPlacedWordSolved(word, nextValues)) {
          newlySolved.push(word);
        }
      }
      if (newlySolved.length === 0) return;

      const updatedSolved = [...prevSolved, ...newlySolved.map((w) => w.id)];
      setSolvedIds(updatedSolved);

      let nextScore = score;
      let nextStreak = streak;
      let nextMaxStreak = maxStreak;
      const newLogs: StudentGameAnswerRecord[] = [];
      const timeNow = Math.max(1, Math.floor((Date.now() - startedAtRef.current) / 1000));

      for (const w of newlySolved) {
        const wasRevealed = prevRevealed.includes(w.id);
        if (!wasRevealed) {
          nextStreak += 1;
          nextMaxStreak = Math.max(nextMaxStreak, nextStreak);
          nextScore += 120 + (nextStreak > 1 ? nextStreak * 20 : 0);
        }
        newLogs.push({
          questionId: w.id,
          question: `${w.direction === 'across' ? 'Hàng ngang' : 'Hàng dọc'} ${w.number}: ${w.clue}`,
          selectedAnswer: wasRevealed ? `(Đã xem đáp án: ${w.displayAnswer})` : w.displayAnswer,
          correctAnswer: w.displayAnswer,
          isCorrect: !wasRevealed,
          itemType: 'crossword',
          clue: w.clue,
          ...(w.hint ? { hint: w.hint } : {}),
          ...(w.explanation ? { explanation: w.explanation } : {}),
          ...(w.sourceCitation ? { sourceCitation: w.sourceCitation } : {}),
          ...(w.knowledgeId ? { knowledgeId: w.knowledgeId } : {}),
          ...(wasRevealed ? { wrongAttempts: ['Đã dùng nút mở đáp án'] } : {}),
          timeSeconds: timeNow,
        });
      }

      setScore(nextScore);
      setStreak(nextStreak);
      setMaxStreak(nextMaxStreak);
      const mergedLogs = [...answersLog, ...newLogs];
      setAnswersLog(mergedLogs);

      const lastSolved = newlySolved[newlySolved.length - 1];
      setFeedback({
        type: 'ok',
        text: `🎉 Chính xác từ "${lastSolved.displayAnswer}"! ${lastSolved.explanation}`,
      });
      play('correct');

      if (updatedSolved.length >= layout.words.length && !finishedRef.current) {
        finishedRef.current = true;
        setIsCompleted(true);
        play('fanfare');
        const correctCount = mergedLogs.filter((a) => a.isCorrect).length;
        onComplete?.({
          score: nextScore,
          correctCount,
          totalQuestions: layout.words.length,
          elapsedSeconds: timeNow,
          maxStreak: nextMaxStreak,
          answersLog: mergedLogs,
        });
      }
    },
    [layout.words, score, streak, maxStreak, answersLog, play, onComplete]
  );

  const handleCellChange = (row: number, col: number, raw: string) => {
    const k = cellKey(row, col);
    const normalized = normalizeVietnameseForCrossword(raw);
    const ch = normalized.slice(-1);
    const nextValues = { ...values, [k]: ch };
    setValues(nextValues);

    if (ch && activeWord) {
      const idx = activeWord.cells.findIndex((c) => c.row === row && c.col === col);
      if (idx >= 0 && idx + 1 < activeWord.cells.length) {
        const nextCell = activeWord.cells[idx + 1];
        focusCell(nextCell.row, nextCell.col);
      }
    }
    evaluateWordCompletion(nextValues, solvedIds, revealedIds);
  };

  const handleCellKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, row: number, col: number) => {
    if (e.key === 'Backspace' && !values[cellKey(row, col)] && activeWord) {
      const idx = activeWord.cells.findIndex((c) => c.row === row && c.col === col);
      if (idx > 0) {
        e.preventDefault();
        const prevCell = activeWord.cells[idx - 1];
        focusCell(prevCell.row, prevCell.col);
      }
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      focusCell(row, col + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focusCell(row, col - 1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusCell(row + 1, col);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusCell(row - 1, col);
    }
  };

  const handleCellClick = (row: number, col: number) => {
    const info = layout.cellMap[cellKey(row, col)];
    if (!info || info.wordIds.length === 0) return;
    if (info.wordIds.length > 1 && activeWordId && info.wordIds.includes(activeWordId)) {
      const nextId = info.wordIds.find((id) => id !== activeWordId) || info.wordIds[0];
      setActiveWordId(nextId);
    } else if (!activeWordId || !info.wordIds.includes(activeWordId)) {
      setActiveWordId(info.wordIds[0]);
    }
    play('click');
  };

  const handleCheckCrossword = () => {
    let wrongCount = 0;
    Object.values(layout.cellMap).forEach((cell) => {
      const typed = normalizeVietnameseForCrossword(values[cellKey(cell.row, cell.col)] || '');
      if (typed && typed !== cell.letter) wrongCount += 1;
    });
    evaluateWordCompletion(values, solvedIds, revealedIds);
    if (wrongCount > 0) {
      play('wrong');
      setStreak(0);
      setFeedback({
        type: 'err',
        text: `Có ${wrongCount} ô chữ chưa đúng (đã đánh dấu viền đỏ). Em kiểm tra lại nhé!`,
      });
    } else if (solvedIds.length < layout.words.length) {
      play('click');
      setFeedback({
        type: 'info',
        text: 'Các chữ cái em đã nhập đều đúng! Tiếp tục điền những ô còn trống nhé!',
      });
    }
  };

  const handleHintLetter = () => {
    if (!activeWord || solvedIds.includes(activeWord.id)) return;
    const emptyCell = activeWord.cells.find(
      (c) => normalizeVietnameseForCrossword(values[cellKey(c.row, c.col)] || '') !== c.letter
    );
    if (!emptyCell) return;
    const nextValues = { ...values, [cellKey(emptyCell.row, emptyCell.col)]: emptyCell.letter };
    setValues(nextValues);
    setHintsUsed((h) => h + 1);
    setScore((s) => Math.max(0, s - 15));
    setFeedback({
      type: 'info',
      text: `💡 Đã gợi ý chữ cái "${emptyCell.letter}" cho từ số ${activeWord.number}!`,
    });
    play('click');
    evaluateWordCompletion(nextValues, solvedIds, revealedIds);
  };

  const handleRevealWord = () => {
    if (!activeWord || solvedIds.includes(activeWord.id)) return;
    const nextValues = { ...values };
    activeWord.cells.forEach((c) => {
      nextValues[cellKey(c.row, c.col)] = c.letter;
    });
    const nextRevealed = revealedIds.includes(activeWord.id)
      ? revealedIds
      : [...revealedIds, activeWord.id];
    setValues(nextValues);
    setRevealedIds(nextRevealed);
    setFeedback({
      type: 'info',
      text: `Đã mở đáp án "${activeWord.displayAnswer}". ${activeWord.explanation}`,
    });
    play('click');
    evaluateWordCompletion(nextValues, solvedIds, nextRevealed);
  };

  const acrossWords = layout.words.filter((w) => w.direction === 'across');
  const downWords = layout.words.filter((w) => w.direction === 'down');

  const activeCellKeys = React.useMemo(() => {
    const s = new Set<string>();
    activeWord?.cells.forEach((c) => s.add(cellKey(c.row, c.col)));
    return s;
  }, [activeWord]);

  const solvedCellKeys = React.useMemo(() => {
    const s = new Set<string>();
    layout.words.forEach((w) => {
      if (solvedIds.includes(w.id)) {
        w.cells.forEach((c) => s.add(cellKey(c.row, c.col)));
      }
    });
    return s;
  }, [layout.words, solvedIds]);

  if (isCompleted && !hideCompletionCard) {
    const correctCount = answersLog.filter((a) => a.isCorrect).length;
    return (
      <div className="py-8 text-center max-w-lg mx-auto space-y-5">
        <div className="text-6xl animate-bounce">🔤</div>
        <h2 className="text-2xl sm:text-3xl font-black text-slate-900">
          HOÀN THÀNH TOÀN BỘ Ô CHỮ!
        </h2>
        <div className="p-6 rounded-3xl bg-white border-2 border-teal-200 shadow-md grid grid-cols-3 gap-3 text-center">
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Tổng điểm</p>
            <p className="text-2xl font-black text-amber-600">{score}</p>
          </div>
          <div>
            <p className="text-[10px] font-black uppercase text-slate-400">Tự giải đúng</p>
            <p className="text-2xl font-black text-emerald-600">
              {correctCount}/{layout.words.length}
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
            <span>Giải lại ô chữ</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 py-3" data-testid="crossword-board">
      {/* Header Status */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-black">
        <span className="px-3 py-1 rounded-full bg-teal-100 text-teal-800 border border-teal-200">
          🔤 Ô chữ công nghệ • Đã giải {solvedIds.length}/{layout.words.length} từ khóa
        </span>
        <div className="flex items-center gap-2">
          <span className="px-3 py-1 rounded-full bg-white text-slate-700 border border-slate-200">
            Gợi ý đã dùng: {hintsUsed}
          </span>
          <span className="px-3 py-1 rounded-full bg-white text-slate-700 border border-slate-200 flex items-center gap-1">
            <Timer className="w-3.5 h-3.5" />
            {elapsedSeconds}s
          </span>
        </div>
      </div>

      {/* Active Clue Bar */}
      {activeWord && (
        <div className="p-4 rounded-2xl bg-linear-to-r from-teal-600 to-emerald-600 text-white shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-teal-100">
              {activeWord.direction === 'across' ? '➡️ Hàng ngang' : '⬇️ Hàng dọc'} số{' '}
              {activeWord.number} ({activeWord.answer.length} chữ cái • viết liền không dấu)
            </span>
            <p className="text-sm sm:text-base font-extrabold">
              {activeWord.icon ? `${activeWord.icon} ` : ''}
              {activeWord.clue}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleHintLetter}
              disabled={solvedIds.includes(activeWord.id)}
              className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-amber-950 font-black text-xs flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Lightbulb className="w-3.5 h-3.5" />
              <span>Gợi ý 1 chữ</span>
            </button>
            <button
              type="button"
              onClick={handleRevealWord}
              disabled={solvedIds.includes(activeWord.id)}
              className="px-3 py-1.5 rounded-xl bg-white/20 hover:bg-white/30 text-white font-black text-xs flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Hiện từ</span>
            </button>
          </div>
        </div>
      )}

      {/* Grid + Clue Lists */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 overflow-x-auto pb-2">
          <div
            className="inline-grid gap-1 p-3 rounded-3xl bg-slate-100 border-2 border-teal-200 shadow-inner mx-auto"
            style={{
              gridTemplateColumns: `repeat(${Math.max(1, layout.cols)}, minmax(32px, 40px))`,
            }}
          >
            {Array.from({ length: layout.rows }).map((_, r) =>
              Array.from({ length: layout.cols }).map((__, c) => {
                const k = cellKey(r, c);
                const cell = layout.cellMap[k];
                if (!cell) {
                  return <div key={k} className="w-8 h-8 sm:w-10 sm:h-10 rounded-lg bg-slate-200/50" />;
                }
                const val = values[k] || '';
                const isSolved = solvedCellKeys.has(k);
                const isInActive = activeCellKeys.has(k);
                const isWrongCheck =
                  feedback?.type === 'err' &&
                  val !== '' &&
                  normalizeVietnameseForCrossword(val) !== cell.letter;

                return (
                  <div key={k} className="relative w-8 h-8 sm:w-10 sm:h-10">
                    {cell.number !== undefined && (
                      <span className="absolute top-0.5 left-1 text-[8px] font-black text-slate-500 pointer-events-none z-10">
                        {cell.number}
                      </span>
                    )}
                    <input
                      ref={(el) => {
                        inputRefs.current[k] = el;
                      }}
                      type="text"
                      maxLength={2}
                      value={val}
                      readOnly={isSolved}
                      onClick={() => handleCellClick(r, c)}
                      onChange={(e) => handleCellChange(r, c, e.target.value)}
                      onKeyDown={(e) => handleCellKeyDown(e, r, c)}
                      aria-label={`Ô dòng ${r + 1} cột ${c + 1}`}
                      className={`w-full h-full rounded-lg border-2 text-center font-black uppercase text-sm sm:text-base outline-none transition-all ${
                        isSolved
                          ? 'bg-emerald-500 border-emerald-600 text-white shadow-xs'
                          : isWrongCheck
                          ? 'bg-rose-50 border-rose-500 text-rose-700'
                          : isInActive
                          ? 'bg-amber-100 border-teal-500 text-slate-900 ring-2 ring-teal-200'
                          : 'bg-white border-slate-300 text-slate-900 focus:border-teal-500'
                      }`}
                    />
                  </div>
                );
              })
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 mt-4">
            <button
              type="button"
              onClick={handleCheckCrossword}
              className="px-5 py-2.5 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white font-black text-xs flex items-center gap-1.5 shadow-md cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>Kiểm tra ô chữ</span>
            </button>
            <button
              type="button"
              onClick={resetGame}
              className="px-4 py-2.5 rounded-2xl bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Làm lại</span>
            </button>
          </div>
        </div>

        {/* Clues Panel */}
        <div className="lg:col-span-5 space-y-4">
          {acrossWords.length > 0 && (
            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
              <h4 className="text-xs font-black uppercase tracking-wider text-teal-700">
                ➡️ Hàng ngang ({acrossWords.length})
              </h4>
              <div className="space-y-1.5">
                {acrossWords.map((w) => {
                  const isSolved = solvedIds.includes(w.id);
                  const isActive = activeWord?.id === w.id;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => {
                        setActiveWordId(w.id);
                        focusCell(w.row, w.col);
                        play('click');
                      }}
                      className={`w-full text-left p-2.5 rounded-xl border text-xs transition-all cursor-pointer flex items-start gap-2 ${
                        isSolved
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : isActive
                          ? 'bg-teal-50 border-teal-400 text-teal-950 font-bold'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span className="font-black shrink-0">{w.number}.</span>
                      <span className="flex-1">
                        {w.clue}
                        <span className="ml-1 text-[10px] font-bold text-slate-400">
                          ({w.answer.length} ô)
                        </span>
                        {isSolved && (
                          <span className="block font-black text-emerald-700 mt-0.5">
                            ✓ {w.displayAnswer}
                          </span>
                        )}
                      </span>
                      {isSolved && <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {downWords.length > 0 && (
            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2">
              <h4 className="text-xs font-black uppercase tracking-wider text-indigo-700">
                ⬇️ Hàng dọc ({downWords.length})
              </h4>
              <div className="space-y-1.5">
                {downWords.map((w) => {
                  const isSolved = solvedIds.includes(w.id);
                  const isActive = activeWord?.id === w.id;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => {
                        setActiveWordId(w.id);
                        focusCell(w.row, w.col);
                        play('click');
                      }}
                      className={`w-full text-left p-2.5 rounded-xl border text-xs transition-all cursor-pointer flex items-start gap-2 ${
                        isSolved
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : isActive
                          ? 'bg-indigo-50 border-indigo-400 text-indigo-950 font-bold'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span className="font-black shrink-0">{w.number}.</span>
                      <span className="flex-1">
                        {w.clue}
                        <span className="ml-1 text-[10px] font-bold text-slate-400">
                          ({w.answer.length} ô)
                        </span>
                        {isSolved && (
                          <span className="block font-black text-emerald-700 mt-0.5">
                            ✓ {w.displayAnswer}
                          </span>
                        )}
                      </span>
                      {isSolved && <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-2xl text-xs sm:text-sm font-bold border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
              : feedback.type === 'err'
              ? 'bg-rose-50 text-rose-900 border-rose-200'
              : 'bg-sky-50 text-sky-900 border-sky-200'
          }`}
        >
          {feedback.text}
        </div>
      )}
    </div>
  );
};
