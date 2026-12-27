import { plural } from './i18n';

// Объём рукописи в издательских единицах. Описание: docs/features/author-sheet.md.

/** Авторский лист: 40 000 знаков прозы с пробелами. */
export const SHEET_CHARS = 40_000;
/** Условная машинописная страница А4. */
const A4_CHARS = 1_800;
const CHARS_PER_WORD = 6.5;
const MAX_CHARS = 999_999_999;

/** До сотых: при десятых терялось до 2 000 знаков, и сумма глав не сходилась с итогом. */
function rounded(chars: number): number {
  return Math.round(chars / (SHEET_CHARS / 100)) / 100;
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

/** Оценка до сотен (в коротком тексте точнее): точного числа слов по знакам не узнать. */
export function approxWords(chars: number): number {
  if (chars <= 0) return 0;
  const words = chars / CHARS_PER_WORD;
  const step = words >= 1_000 ? 100 : words >= 100 ? 10 : 1;
  return Math.max(1, Math.round(words / step) * step);
}

const NUMBER_RE = /\d[\d\p{Zs}]*(?:[.,]\d+)*/u;
const UNITS: readonly (readonly [RegExp, number])[] = [
  [/^\s*(?:тыс|[кk](?!\p{L}))/iu, 1_000],
  [/^\s*(?:млн|миллион)/iu, 1_000_000],
];

/** Первое число из поля: «312 000 знаков», «312.000», «312 тыс», «1,2 млн». */
export function parseChars(input: string): number {
  const found = NUMBER_RE.exec(input);
  if (!found) return 0;
  const digits = found[0].replace(/\p{Zs}/gu, '');
  const rest = input.slice(found.index + found[0].length);
  const unit = UNITS.find(([re]) => re.test(rest))?.[1];
  if (unit) return Math.min(MAX_CHARS, Math.round(Number(digits.replace(',', '.')) * unit) || 0);
  // По три цифры после точки или запятой — разряды, иначе дробная часть: в числе знаков она не нужна.
  const [head, ...groups] = digits.split(/[.,]/);
  const fraction = groups.findIndex((g) => g.length !== 3);
  return Math.min(MAX_CHARS, Number(head + groups.slice(0, fraction < 0 ? undefined : fraction).join('')));
}
