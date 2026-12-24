// Генератор имён без нейросети: словари и правила. Описание: docs/features/name-generator.md.
import { CITY, ENGLISH, FANTASY, RUSSIAN } from '../data/nameParts';
import { normalizeName } from './nameForms';

export type NameKind = 'russian' | 'english' | 'fantasy' | 'city';
export type NameGender = 'male' | 'female';

export interface NameOptions {
  kind: NameKind;
  gender: NameGender;
  /** Только для русских и английских имён. */
  surname: boolean;
  /** Герои книги: новое имя не должно путаться с ними. */
  taken: readonly string[];
  /** Уже показанное: следующая порция не повторяет прошлую. */
  seen?: ReadonlySet<string>;
  /** Имена, которые остаются в списке: добираем к ним. */
  keep?: readonly string[];
}

type Random = () => number;
const pick = <T,>(items: readonly T[], random: Random): T => items[Math.floor(random() * items.length)];

/** Женская форма русской фамилии: Соколов — Соколова, Горский — Горская, Полевой — Полевая. */
export function femaleSurname(surname: string): string {
  if (/(?:ий|ый|ой)$/.test(surname)) return `${surname.slice(0, -2)}ая`;
  return /(?:ов|ев|ёв|ин)$/.test(surname) ? `${surname}а` : surname;
}

/** Сколько букв надо поменять, чтобы получить другое слово. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** Имена, которые читатель спутает: одна первая буква или разница не больше двух букв. */
export function looksAlike(a: string, b: string): boolean {
  const [x, y] = [normalizeName(a), normalizeName(b)];
  return x[0] === y[0] || distance(x, y) <= 2;
}

/** «Иней Ворон, Лето» — Иней, Ворон и Лето: путают и по имени, и по фамилии. */
export function parseTaken(text: string): string[] {
  return [...new Set(text.split(/[^\p{L}-]+/u).filter((word) => word.length > 1))];
}

const VOWELS = 'аеёиоуыэюя';
const isVowel = (letter: string) => VOWELS.includes(letter);
/** Нечаянная грубость в собранном слове. Настоящих имён это не касается. */
const RUDE = /ху[йеёияю]|пизд|бля|еба|ебл|еби|муд[аоие]|сук[аи]|жоп|говн|гандон|пид[оа]р|манд|дроч|залуп|член|срал|срак|ссан|сса$|гной|труп|дерьм|фак|морг/;

/** Слово читается вслух: не больше двух согласных или гласных подряд, без повтора слогов. */
export function isPronounceable(word: string): boolean {
  const letters = word.toLowerCase();
  let run = 0;
  for (let i = 0; i < letters.length; i++) {
    if (letters[i] === 'ь') continue;
    run = i > 0 && isVowel(letters[i]) === isVowel(letters[i - 1]) ? run + 1 : 1;
    if (run > 2) return false;
  }
  return !/(.)\1|(.{2,3})\2|[йь][аеёиоуыэюя]/.test(letters) && !RUDE.test(letters);
}

function fantasyName(gender: NameGender, random: Random): string {
  for (;;) {
    const name = pick(FANTASY.start, random) + (random() < 0.5 ? '' : pick(FANTASY.middle, random)) + pick(FANTASY[gender], random);
    if (name.length >= 4 && name.length <= 8 && isPronounceable(name)) return name;
  }
}

function cityName(random: Random): string {
  for (;;) {
    const [start, end] = [pick(CITY.start, random), pick(CITY.end, random)];
    // «Горногорск» повторяет корень, «Дубоозёрск» сдваивает гласную.
    if (normalizeName(end).startsWith(normalizeName(start).slice(0, 3))) continue;
    return (start.at(-1) === end[0] ? start.slice(0, -1) : start) + end;
  }
}

function candidate({ kind, gender, surname }: NameOptions, random: Random): string {
  if (kind === 'city') return cityName(random);
  if (kind === 'fantasy') return fantasyName(gender, random);
  const words = kind === 'russian' ? RUSSIAN : ENGLISH;
  const first = pick(words[gender], random);
  if (!surname) return first;
  const last = pick(words.surname, random);
  return `${first} ${kind === 'russian' && gender === 'female' ? femaleSurname(last) : last}`;
}

/** Имя или фамилия путается с героем книги. */
export function clashes(name: string, taken: readonly string[]): boolean {
  return name.split(' ').some((word) => taken.some((hero) => looksAlike(word, hero)));
}

/**
 * До `count` разных имён. Начинаются они с разных букв, пока букв хватает: так их легче сравнить.
 * Непохожих на героев книги может не хватить: тогда остальные только не совпадают с ними.
 */
export function generateNames(options: NameOptions, count: number, random: Random = Math.random): string[] {
  const names = [...(options.keep ?? [])];
  const words = new Set(names.flatMap((name) => name.split(' ')));
  const letters = new Set(names.map((name) => normalizeName(name)[0]));
  const taken = new Set(options.taken.map(normalizeName));
  // Три прохода: непохожие с новой буквы; непохожие с любой; не совпадающие с занятыми.
  for (const level of [0, 1, 2]) {
    for (let i = 0; i < 400 && names.length < count; i++) {
      const name = candidate(options, random);
      const parts = name.split(' ');
      if (options.seen?.has(name) || parts.some((word) => words.has(word) || taken.has(normalizeName(word)))) continue;
      if (level === 0 && letters.has(normalizeName(name)[0])) continue;
      if (level < 2 && clashes(name, options.taken)) continue;
      parts.forEach((word) => words.add(word));
      letters.add(normalizeName(name)[0]);
      names.push(name);
    }
  }
  return names;
}

/** Одинаковый первый список у пререндера и браузера: иначе имена подменялись бы на глазах. */
export function seededRandom(seed: number): Random {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}
