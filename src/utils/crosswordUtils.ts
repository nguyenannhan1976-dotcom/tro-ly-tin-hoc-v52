import type { CrosswordEntry } from '../types/index.ts';
import { normalizeVietnameseForCrossword } from './gameMeta.ts';

export type CrosswordDirection = 'across' | 'down';

export interface PlacedCrosswordWord {
  id: string;
  number: number;
  direction: CrosswordDirection;
  row: number;
  col: number;
  answer: string; // normalized uppercase A-Z0-9 without spaces
  displayAnswer: string;
  clue: string;
  icon?: string;
  explanation: string;
  hint?: string;
  sourceCitation?: string;
  knowledgeId?: string;
  cells: Array<{ row: number; col: number; letter: string }>;
}

export interface CrosswordLayout {
  rows: number;
  cols: number;
  words: PlacedCrosswordWord[];
  /** key = `${row},${col}` */
  cellMap: Record<
    string,
    {
      row: number;
      col: number;
      letter: string;
      number?: number;
      wordIds: string[];
    }
  >;
}

export function cellKey(row: number, col: number): string {
  return `${row},${col}`;
}

function canPlaceWord(
  grid: Map<string, { letter: string; dirs: Set<CrosswordDirection> }>,
  word: string,
  row: number,
  col: number,
  direction: CrosswordDirection
): { valid: boolean; intersections: number } {
  const dr = direction === 'down' ? 1 : 0;
  const dc = direction === 'across' ? 1 : 0;
  let intersections = 0;

  // Check cell immediately before start and after end are empty
  const beforeKey = cellKey(row - dr, col - dc);
  const afterKey = cellKey(row + word.length * dr, col + word.length * dc);
  if (grid.has(beforeKey) || grid.has(afterKey)) {
    return { valid: false, intersections: 0 };
  }

  for (let i = 0; i < word.length; i++) {
    const r = row + i * dr;
    const c = col + i * dc;
    const ch = word[i];
    const k = cellKey(r, c);
    const existing = grid.get(k);

    if (existing) {
      if (existing.letter !== ch) return { valid: false, intersections: 0 };
      if (existing.dirs.has(direction)) return { valid: false, intersections: 0 };
      intersections += 1;
    } else {
      // Ensure parallel neighbors don't collide illegally
      const side1 = cellKey(r + dc, c + dr);
      const side2 = cellKey(r - dc, c - dr);
      if (grid.has(side1) || grid.has(side2)) {
        return { valid: false, intersections: 0 };
      }
    }
  }

  return { valid: true, intersections };
}

function commitWord(
  grid: Map<string, { letter: string; dirs: Set<CrosswordDirection> }>,
  word: string,
  row: number,
  col: number,
  direction: CrosswordDirection
) {
  const dr = direction === 'down' ? 1 : 0;
  const dc = direction === 'across' ? 1 : 0;
  for (let i = 0; i < word.length; i++) {
    const r = row + i * dr;
    const c = col + i * dc;
    const k = cellKey(r, c);
    const existing = grid.get(k);
    if (existing) {
      existing.dirs.add(direction);
    } else {
      grid.set(k, { letter: word[i], dirs: new Set([direction]) });
    }
  }
}

/**
 * Deterministic crossword layout builder.
 * Places ALL valid entries — preferring real letter intersections and neatly stacking any non-intersecting words so zero clues are ever lost.
 */
export function buildCrosswordLayout(entries: CrosswordEntry[]): CrosswordLayout {
  const cleaned = entries
    .map((e, idx) => {
      const answer = normalizeVietnameseForCrossword(e.answer || e.displayAnswer);
      return {
        ...e,
        id: e.id || `cw-${idx + 1}`,
        answer,
        displayAnswer: e.displayAnswer || e.answer,
      };
    })
    .filter((e) => e.answer.length >= 2)
    .sort((a, b) => b.answer.length - a.answer.length);

  if (cleaned.length === 0) {
    return { rows: 0, cols: 0, words: [], cellMap: {} };
  }

  const grid = new Map<string, { letter: string; dirs: Set<CrosswordDirection> }>();
  const rawPlaced: Array<{
    entry: typeof cleaned[number];
    row: number;
    col: number;
    direction: CrosswordDirection;
  }> = [];

  // Place first word horizontally at (0, 0)
  const first = cleaned[0];
  commitWord(grid, first.answer, 0, 0, 'across');
  rawPlaced.push({ entry: first, row: 0, col: 0, direction: 'across' });

  const getBounds = () => {
    let minR = Infinity;
    let maxR = -Infinity;
    let minC = Infinity;
    let maxC = -Infinity;
    grid.forEach((_, k) => {
      const [rStr, cStr] = k.split(',');
      const r = Number(rStr);
      const c = Number(cStr);
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      if (c < minC) minC = c;
      if (c > maxC) maxC = c;
    });
    return { minR, maxR, minC, maxC };
  };

  for (let wIdx = 1; wIdx < cleaned.length; wIdx++) {
    const item = cleaned[wIdx];
    const word = item.answer;

    let bestCandidate: {
      row: number;
      col: number;
      direction: CrosswordDirection;
      score: number;
    } | null = null;

    // Try intersecting with every already-placed word
    for (const placed of rawPlaced) {
      const candidateDir: CrosswordDirection = placed.direction === 'across' ? 'down' : 'across';
      const pDr = placed.direction === 'down' ? 1 : 0;
      const pDc = placed.direction === 'across' ? 1 : 0;

      for (let pi = 0; pi < placed.entry.answer.length; pi++) {
        const ch = placed.entry.answer[pi];
        const anchorR = placed.row + pi * pDr;
        const anchorC = placed.col + pi * pDc;

        for (let wi = 0; wi < word.length; wi++) {
          if (word[wi] !== ch) continue;
          const startR = candidateDir === 'down' ? anchorR - wi : anchorR;
          const startC = candidateDir === 'across' ? anchorC - wi : anchorC;

          const check = canPlaceWord(grid, word, startR, startC, candidateDir);
          if (check.valid && check.intersections > 0) {
            // Favor more intersections & compact bounding box
            const bounds = getBounds();
            const spanR = Math.max(bounds.maxR, startR + (candidateDir === 'down' ? word.length - 1 : 0)) - Math.min(bounds.minR, startR);
            const spanC = Math.max(bounds.maxC, startC + (candidateDir === 'across' ? word.length - 1 : 0)) - Math.min(bounds.minC, startC);
            const score = check.intersections * 100 - (spanR + spanC);
            if (!bestCandidate || score > bestCandidate.score) {
              bestCandidate = { row: startR, col: startC, direction: candidateDir, score };
            }
          }
        }
      }
    }

    if (bestCandidate) {
      commitWord(grid, word, bestCandidate.row, bestCandidate.col, bestCandidate.direction);
      rawPlaced.push({
        entry: item,
        row: bestCandidate.row,
        col: bestCandidate.col,
        direction: bestCandidate.direction,
      });
    } else {
      // Fallback placement neatly below existing rows so every word is playable
      const bounds = getBounds();
      const row = bounds.maxR + 2;
      const col = bounds.minC;
      commitWord(grid, word, row, col, 'across');
      rawPlaced.push({ entry: item, row, col, direction: 'across' });
    }
  }

  // Normalize coordinates so top-left is (0, 0)
  const bounds = getBounds();
  const rows = bounds.maxR - bounds.minR + 1;
  const cols = bounds.maxC - bounds.minC + 1;

  const shifted = rawPlaced.map((p) => ({
    ...p,
    row: p.row - bounds.minR,
    col: p.col - bounds.minC,
  }));

  // Assign numbers in reading order (row asc, col asc)
  const sortedStarts = [...shifted].sort((a, b) => (a.row !== b.row ? a.row - b.row : a.col - b.col));
  const startNumberMap = new Map<string, number>();
  let nextNum = 1;
  for (const s of sortedStarts) {
    const k = cellKey(s.row, s.col);
    if (!startNumberMap.has(k)) {
      startNumberMap.set(k, nextNum++);
    }
  }

  const cellMap: CrosswordLayout['cellMap'] = {};
  const words: PlacedCrosswordWord[] = sortedStarts.map((s) => {
    const dr = s.direction === 'down' ? 1 : 0;
    const dc = s.direction === 'across' ? 1 : 0;
    const number = startNumberMap.get(cellKey(s.row, s.col)) || 1;
    const cells: PlacedCrosswordWord['cells'] = [];

    for (let i = 0; i < s.entry.answer.length; i++) {
      const r = s.row + i * dr;
      const c = s.col + i * dc;
      const letter = s.entry.answer[i];
      cells.push({ row: r, col: c, letter });
      const k = cellKey(r, c);
      if (!cellMap[k]) {
        cellMap[k] = {
          row: r,
          col: c,
          letter,
          number: i === 0 ? number : undefined,
          wordIds: [s.entry.id],
        };
      } else {
        if (i === 0 && !cellMap[k].number) cellMap[k].number = number;
        if (!cellMap[k].wordIds.includes(s.entry.id)) cellMap[k].wordIds.push(s.entry.id);
      }
    }

    return {
      id: s.entry.id,
      number,
      direction: s.direction,
      row: s.row,
      col: s.col,
      answer: s.entry.answer,
      displayAnswer: s.entry.displayAnswer,
      clue: s.entry.clue,
      icon: s.entry.icon,
      explanation: s.entry.explanation,
      hint: s.entry.hint,
      sourceCitation: s.entry.sourceCitation,
      cells,
    };
  });

  return { rows, cols, words, cellMap };
}

export function isPlacedWordSolved(
  word: PlacedCrosswordWord,
  values: Record<string, string>
): boolean {
  return word.cells.every((c) => {
    const val = normalizeVietnameseForCrossword(values[cellKey(c.row, c.col)] || '');
    return val === c.letter;
  });
}
