import type { GameItem, MemoryCardPair, MemoryCardPairType, MemoryCardSide } from '../types/index.ts';
import { hasValidGameContent } from './gameMeta.ts';

export interface MemoryDeckCard {
  uid: string;
  pairId: string;
  side: 'A' | 'B';
  pairType: MemoryCardPairType;
  text: string;
  sublabel?: string;
  icon?: string;
  cardKind: MemoryCardSide['cardKind'];
  explanation: string;
  sourceCitation?: string;
  isExtension?: boolean;
}

export function isMemoryCardGame(game?: Partial<GameItem> | null): boolean {
  return game?.gameType === 'memory_card';
}

export function hasPlayableGameContent(game?: Partial<GameItem> | null): boolean {
  return hasValidGameContent(game);
}

export function getPairTypeLabel(pairType: MemoryCardPairType): string {
  switch (pairType) {
    case 'term_usage':
      return 'Thuật ngữ – Công dụng';
    case 'concept_explanation':
      return 'Khái niệm – Giải thích';
    case 'image_label':
      return 'Hình ảnh – Tên gọi';
    default:
      return 'Cặp kiến thức';
  }
}

export function getCardKindMeta(cardKind: MemoryCardSide['cardKind']): {
  label: string;
  badgeClass: string;
  surfaceClass: string;
} {
  switch (cardKind) {
    case 'term':
      return {
        label: 'Thuật ngữ',
        badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200',
        surfaceClass: 'from-indigo-50 to-white border-indigo-300',
      };
    case 'usage':
      return {
        label: 'Công dụng',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200',
        surfaceClass: 'from-emerald-50 to-white border-emerald-300',
      };
    case 'concept':
      return {
        label: 'Khái niệm',
        badgeClass: 'bg-sky-100 text-sky-800 border-sky-200',
        surfaceClass: 'from-sky-50 to-white border-sky-300',
      };
    case 'explanation':
      return {
        label: 'Giải thích',
        badgeClass: 'bg-teal-100 text-teal-800 border-teal-200',
        surfaceClass: 'from-teal-50 to-white border-teal-300',
      };
    case 'image':
      return {
        label: 'Hình ảnh',
        badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
        surfaceClass: 'from-amber-50 to-white border-amber-300',
      };
    case 'label':
    default:
      return {
        label: 'Tên gọi',
        badgeClass: 'bg-violet-100 text-violet-800 border-violet-200',
        surfaceClass: 'from-violet-50 to-white border-violet-300',
      };
  }
}

export function shuffleCards<T>(items: T[], rng: () => number = Math.random): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Builds a randomized deck of 2 * pairs.length cards (Card A and Card B of each pair).
 */
export function buildMemoryDeck(
  pairs: MemoryCardPair[],
  rng: () => number = Math.random
): MemoryDeckCard[] {
  const cards: MemoryDeckCard[] = [];
  pairs.forEach((pair, idx) => {
    const pairId = pair.id || `pair-${idx + 1}`;
    cards.push({
      uid: `${pairId}-A`,
      pairId,
      side: 'A',
      pairType: pair.pairType,
      text: pair.cardA.text,
      sublabel: pair.cardA.sublabel,
      icon: pair.cardA.icon,
      cardKind: pair.cardA.cardKind,
      explanation: pair.explanation,
      sourceCitation: pair.sourceCitation,
      isExtension: pair.isExtension,
    });
    cards.push({
      uid: `${pairId}-B`,
      pairId,
      side: 'B',
      pairType: pair.pairType,
      text: pair.cardB.text,
      sublabel: pair.cardB.sublabel,
      icon: pair.cardB.icon,
      cardKind: pair.cardB.cardKind,
      explanation: pair.explanation,
      sourceCitation: pair.sourceCitation,
      isExtension: pair.isExtension,
    });
  });
  return shuffleCards(cards, rng);
}

export function evaluateMemoryMatch(first: MemoryDeckCard, second: MemoryDeckCard): boolean {
  return first.uid !== second.uid && first.pairId === second.pairId && first.side !== second.side;
}

export function calculateMemoryPairPoints(
  currentStreak: number,
  difficulty: 'Dễ' | 'Vừa' | 'Thử thách' = 'Vừa'
): { points: number; nextStreak: number } {
  const diffBonus = difficulty === 'Thử thách' ? 30 : difficulty === 'Vừa' ? 15 : 0;
  const streakBonus = currentStreak * 20;
  return {
    points: 100 + diffBonus + streakBonus,
    nextStreak: currentStreak + 1,
  };
}

export function calculateMemoryAccuracy(totalPairs: number, totalMoves: number): number {
  if (totalPairs <= 0 || totalMoves <= 0) return 0;
  return Math.min(100, Math.round((totalPairs / totalMoves) * 100));
}

export function getMemoryGridClass(totalCards: number): string {
  if (totalCards <= 8) return 'grid-cols-2 sm:grid-cols-4';
  if (totalCards <= 10) return 'grid-cols-2 sm:grid-cols-5';
  if (totalCards <= 12) return 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4';
  if (totalCards <= 16) return 'grid-cols-2 sm:grid-cols-4';
  return 'grid-cols-2 sm:grid-cols-4 md:grid-cols-5';
}
