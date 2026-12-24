// Utility for Standardizing Class Names across Grades 3, 4, 5
// School: Trường Tiểu học Lạc Long Quân
// Teacher: Thầy Nguyễn Ân Nhân
// Format requirement: Lớp 3/1, 3/2, 3/3, 3/4, 3/5 | 4/1, 4/2... | 5/1, 5/2...

import { GradeLevel } from '../types';

export const STANDARD_GRADE_CLASSES: Record<string, string[]> = {
  '3': ['3/1', '3/2', '3/3', '3/4', '3/5', '3/6'],
  '4': ['4/1', '4/2', '4/3', '4/4', '4/5', '4/6'],
  '5': ['5/1', '5/2', '5/3', '5/4', '5/5', '5/6'],
  'Lớp 3': ['3/1', '3/2', '3/3', '3/4', '3/5', '3/6'],
  'Lớp 4': ['4/1', '4/2', '4/3', '4/4', '4/5', '4/6'],
  'Lớp 5': ['5/1', '5/2', '5/3', '5/4', '5/5', '5/6'],
};

// Explicit mapping dictionary for old formats
const LEGACY_CLASS_MAP: Record<string, string> = {
  // Grade 3 (6 classes)
  '3A1': '3/1',
  '3A2': '3/2',
  '3A3': '3/3',
  '3A4': '3/4',
  '3A5': '3/5',
  '3A6': '3/6',
  '3B1': '3/1',
  '3B2': '3/2',
  '3B3': '3/3',
  '3B4': '3/4',
  '3B5': '3/5',
  '3B6': '3/6',
  'LỚP 3A1': '3/1',
  'LỚP 3A2': '3/2',
  'LỚP 3A3': '3/3',
  'LỚP 3A4': '3/4',
  'LỚP 3A5': '3/5',
  'LỚP 3A6': '3/6',

  // Grade 4 (6 classes)
  '4A1': '4/1',
  '4A2': '4/2',
  '4A3': '4/3',
  '4A4': '4/4',
  '4A5': '4/5',
  '4A6': '4/6',
  '4B1': '4/1',
  '4B2': '4/2',
  '4B3': '4/3',
  '4B4': '4/4',
  '4B5': '4/5',
  '4B6': '4/6',
  'LỚP 4A1': '4/1',
  'LỚP 4A2': '4/2',
  'LỚP 4A3': '4/3',
  'LỚP 4A4': '4/4',
  'LỚP 4A5': '4/5',
  'LỚP 4A6': '4/6',

  // Grade 5 (6 classes)
  '5A1': '5/1',
  '5A2': '5/2',
  '5A3': '5/3',
  '5A4': '5/4',
  '5A5': '5/5',
  '5A6': '5/6',
  '5B1': '5/1',
  '5B2': '5/2',
  '5B3': '5/3',
  '5B4': '5/4',
  '5B5': '5/5',
  '5B6': '5/6',
  'LỚP 5A1': '5/1',
  'LỚP 5A2': '5/2',
  'LỚP 5A3': '5/3',
  'LỚP 5A4': '5/4',
  'LỚP 5A5': '5/5',
  'LỚP 5A6': '5/6',
};

/**
 * Standardize any class name string into the standard format: "3/1", "4/2", "5/5"
 */
export function normalizeClassName(rawClass?: string | null, fallbackGrade?: string): string {
  if (!rawClass) {
    const gNum = (fallbackGrade || '3').replace(/[^0-9]/g, '') || '3';
    return `${gNum}/1`;
  }

  const clean = rawClass.trim().toUpperCase();

  // 1. Direct dictionary match
  if (LEGACY_CLASS_MAP[clean]) {
    return LEGACY_CLASS_MAP[clean];
  }

  // Strip prefix "LỚP " or "LOP "
  const withoutPrefix = clean.replace(/^(LỚP|LOP)\s*/i, '').trim();
  if (LEGACY_CLASS_MAP[withoutPrefix]) {
    return LEGACY_CLASS_MAP[withoutPrefix];
  }

  // 2. Pattern: [3|4|5] [A-Z] [1-5] e.g. "3A1", "4B2", "5C3" -> "3/1", "4/2", "5/3"
  const letterMatch = withoutPrefix.match(/^([345])\s*[A-Z]\s*([1-9])$/i);
  if (letterMatch) {
    return `${letterMatch[1]}/${letterMatch[2]}`;
  }

  // 3. Pattern: [3|4|5] / [1-9] e.g. "3/1", "4/2", "5/5"
  const slashMatch = withoutPrefix.match(/^([345])\s*[\/\-\.\_]\s*([1-9])$/i);
  if (slashMatch) {
    return `${slashMatch[1]}/${slashMatch[2]}`;
  }

  // 4. Pattern: Just [1-9] or [A-Z][1-9] when fallbackGrade is given
  const singleNumMatch = withoutPrefix.match(/^([1-9])$/);
  if (singleNumMatch) {
    const gNum = (fallbackGrade || '3').replace(/[^0-9]/g, '') || '3';
    return `${gNum}/${singleNumMatch[1]}`;
  }

  const singleLetterNumMatch = withoutPrefix.match(/^[A-Z]\s*([1-9])$/i);
  if (singleLetterNumMatch) {
    const gNum = (fallbackGrade || '3').replace(/[^0-9]/g, '') || '3';
    return `${gNum}/${singleLetterNumMatch[1]}`;
  }

  // Return clean if already standard like "3/1"
  return withoutPrefix;
}

/**
 * Format class name with friendly prefix: "Lớp 3/1", "Lớp 4/2", "Lớp 5/3"
 */
export function formatClassNameWithPrefix(rawClass?: string | null, fallbackGrade?: string): string {
  const norm = normalizeClassName(rawClass, fallbackGrade);
  return `Lớp ${norm}`;
}

/**
 * Get standard list of 6 classes for a grade: ["3/1", "3/2", "3/3", "3/4", "3/5", "3/6"]
 */
export function getStandardClassesForGrade(grade?: string | GradeLevel): string[] {
  const gradeKey = (grade || 'Lớp 3').replace(/[^0-9]/g, '') || '3';
  return STANDARD_GRADE_CLASSES[gradeKey] || [`${gradeKey}/1`, `${gradeKey}/2`, `${gradeKey}/3`, `${gradeKey}/4`, `${gradeKey}/5`, `${gradeKey}/6`];
}

/**
 * Compare two class names taking into account normalization (e.g. "3A1" matches "3/1")
 */
export function isClassMatch(classA?: string, classB?: string): boolean {
  if (!classA || !classB) return false;
  if (classA === 'all' || classB === 'all') return true;
  return normalizeClassName(classA).toLowerCase() === normalizeClassName(classB).toLowerCase();
}

/**
 * Normalize and compare two lesson titles (handles punctuation differences such as "Bài 6." vs "Bài 6:", extra whitespace, etc.)
 * Safely prevents false matches like "Bài 1." matching "Bài 10."
 */
export function isLessonMatch(lessonA?: string, lessonB?: string): boolean {
  if (!lessonA || !lessonB) return false;
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFC')
      .replace(/[:.\-–—_,;!?()]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const a = norm(lessonA);
  const b = norm(lessonB);
  if (!a || !b) return false;
  if (a === b) return true;

  const numRegex = /^bài\s+(\d+[a-z]?)\b/i;
  const mA = a.match(numRegex);
  const mB = b.match(numRegex);

  if (mA && mB) {
    if (mA[1] !== mB[1]) return false;
    const restA = a.replace(numRegex, '').trim();
    const restB = b.replace(numRegex, '').trim();
    if (!restA || !restB) return true;
    return restA === restB || restA.includes(restB) || restB.includes(restA);
  }

  return (a.length >= 10 && b.includes(a)) || (b.length >= 10 && a.includes(b));
}

