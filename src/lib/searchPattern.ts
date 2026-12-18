// Единственное правило совпадения поиска по книге: по нему считают и список результатов, и редактор.
export const MIN_QUERY_LENGTH = 2;

const QUOTES = /["«»„“”]/;
const DASHES = /[-‐‑‒–—―−]/;
const SYNTAX = /[\^$\\.*+?()[\]{}|/]/;
const SOFT_HYPHEN = '\\u00AD*';

function atom(char: string): string {
  // Разложенные «ё» и «й» — два кодовых знака: приходят из вставки и импорта.
  if (/[её]/i.test(char)) return '[её]\\u0308?';
  if (/й/i.test(char)) return '(?:й|и\\u0306)';
  if (QUOTES.test(char)) return '["«»„“”]';
  if (DASHES.test(char)) return '[\\-‐‑‒–—―−]';
  return SYNTAX.test(char) ? `\\${char}` : char;
}

/** Тело регулярного выражения (флаги `iu`) или null: запрос короче двух знаков. */
export function searchPattern(query: string): string | null {
  const text = query.normalize('NFC').replace(/\u00AD/g, '').trim();
  if ([...text].length < MIN_QUERY_LENGTH) return null;
  return text
    .split(/\s+/)
    .map((word) => [...word].map(atom).join(SOFT_HYPHEN))
    // \s включает неразрывные пробелы; подряд идущие пробелы равны одному.
    .join(`${SOFT_HYPHEN}\\s+${SOFT_HYPHEN}`);
}
