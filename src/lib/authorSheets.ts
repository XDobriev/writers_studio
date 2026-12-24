import { plural } from './i18n';

// Объём рукописи в издательских единицах. Описание: docs/features/author-sheet.md.

/** Авторский лист: 40 000 знаков прозы с пробелами. */
export const SHEET_CHARS = 40_000;
/** Условная машинописная страница А4. */
export const A4_CHARS = 1_800;
const CHARS_PER_WORD = 6.5;
const MAX_CHARS = 999_999_999;

/** Меньше листа — два знака после запятой, дальше один: «0,13», «7,8». */
function rounded(chars: number): number {
  const sheets = chars / SHEET_CHARS;
  return Number(sheets.toFixed(sheets < 1 ? 2 : 1));
}

export function formatSheets(chars: number): string {
  if (chars <= 0) return '—';
  const n = rounded(chars);
  return n === 0 ? 'меньше 0,01' : n.toLocaleString('ru');
}

/** Единица согласуется с показанным числом: «1 лист», «5 листов», но «7,8 листа». */
export function sheetUnit(chars: number): string {
  if (chars <= 0) return 'авторских листов';
  const n = rounded(chars);
  if (n === 0 || !Number.isInteger(n)) return 'авторского листа';
  return plural(n, 'авторский лист', 'авторских листа', 'авторских листов');
}

export function a4Pages(chars: number): number {
  return chars <= 0 ? 0 : Math.max(1, Math.round(chars / A4_CHARS));
}

/** Оценка до сотен: точного числа слов по знакам не узнать. */
export function approxWords(chars: number): number {
  return Math.round(chars / CHARS_PER_WORD / 100) * 100;
}

/** Число из поля: принимает и вставленное «312 000 знаков». */
export function parseChars(input: string): number {
  return Math.min(MAX_CHARS, Number(input.replace(/\D/g, '')) || 0);
}
