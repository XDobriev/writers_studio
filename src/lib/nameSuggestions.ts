/**
 * Что предложить в «другие имена»: падежи коротких имён (сами они не ищутся), общие имена тёзок
 * и — по кнопке — похожие слова длинных имён. Только то, что есть в тексте книги с заглавной
 * буквы и ещё никем не найдено.
 */
import { LONG_WORD, baseWords, buildCharacterMatchers, characterRegExp, type MatchSource } from './characterMatching';
import { nameWordForms, normalizeName, vocativeForm } from './nameForms';

export interface NameSuggestion {
  form: string;
  count: number;
  snippet: string;
  /** Отмечать ли в списке: обращения, общие имена тёзок и похожие слова автор отмечает сам. */
  selected: boolean;
}

const SIMILAR_LIMIT = 8;
const SNIPPET_SIDE = 30;
const DEFAULT_SLICE_MS = 12;
const CAPITALIZED_WORD = /(?<![\p{L}\p{N}_])\p{Lu}\p{L}*(?:-\p{L}+)*(?![\p{L}\p{N}_])/gu;

export interface SuggestNameFormsAsyncOptions {
  signal?: AbortSignal;
  sliceMs?: number;
  yieldControl?: () => Promise<void>;
}

const nextMacrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function hasFormsToSuggest(characterId: string, characters: MatchSource[]): boolean {
  const character = characters.find((c) => c.id === characterId);
  if (!character) return false;
  if (buildCharacterMatchers(characters).get(characterId)!.sharedWords.length > 0) return true;
  return baseWords(character).some(
    (word) => word.length < LONG_WORD && (nameWordForms(word).length > 1 || vocativeForm(word) !== null),
  );
}

function maskRanges(text: string, ranges: Array<[number, number]>): string {
  if (ranges.length === 0) return text;
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const parts: string[] = [];
  let cursor = 0;
  for (const [rawFrom, to] of ranges) {
    if (to <= cursor) continue;
    const from = Math.max(rawFrom, cursor);
    if (from > cursor) parts.push(text.slice(cursor, from));
    parts.push(' '.repeat(to - from));
    cursor = to;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts.join('');
}

/** Заменяет уже найденные упоминания пробелами, сохраняя позиции. */
function hideMentions(text: string, patterns: RegExp[]): string {
  const ranges: Array<[number, number]> = [];
  for (const p of patterns) {
    for (const m of text.matchAll(p)) ranges.push([m.index, m.index + m[0].length]);
  }
  return maskRanges(text, ranges);
}

async function hideMentionsAsync(
  text: string,
  patterns: RegExp[],
  shouldYield: () => Promise<boolean>,
): Promise<string | null> {
  const ranges: Array<[number, number]> = [];
  for (const p of patterns) {
    if (await shouldYield()) return null;
    for (const m of text.matchAll(p)) ranges.push([m.index, m.index + m[0].length]);
  }
  return maskRanges(text, ranges);
}

export function snippetAt(text: string, index: number, length: number): string {
  const lineStart = text.lastIndexOf('\n', index) + 1;
  const newline = text.indexOf('\n', index);
  const lineEnd = newline < 0 ? text.length : newline;
  let from = Math.max(lineStart, index - SNIPPET_SIDE);
  let to = Math.min(lineEnd, index + length + SNIPPET_SIDE);
  // Не режем слова по краям.
  if (from > lineStart) from = Math.min(text.indexOf(' ', from) + 1 || index, index);
  if (to < lineEnd) to = Math.max(text.lastIndexOf(' ', to), index + length);
  const body = text.slice(from, to).trim();
  return `${from > lineStart ? '…' : ''}${to < lineEnd ? `${body.replace(/[.,;:]+$/, '')}…` : body}`;
}

function prepareNameSearch(characterId: string, characters: MatchSource[], similar: boolean) {
  const character = characters.find((c) => c.id === characterId);
  if (!character) return null;

  const matchers = buildCharacterMatchers(characters);
  const shared = new Set(matchers.get(characterId)!.sharedWords.map(normalizeName));
  const words = baseWords(character);

  const candidates = new Map<string, boolean>();
  const offer = (form: string, selected: boolean) => {
    if (!candidates.has(form)) candidates.set(form, selected);
  };
  for (const word of words) {
    const normalized = normalizeName(word);
    const isShared = shared.has(normalized);
    if (isShared) offer(normalized, false);
    if (word.length >= LONG_WORD) continue;
    for (const form of nameWordForms(word).slice(1)) offer(form, !isShared);
    const vocative = vocativeForm(word);
    if (vocative) offer(vocative, false);
  }
  const prefixes = !similar ? [] : words
    .filter((w) => w.length >= LONG_WORD)
    .map((w) => normalizeName(w).slice(0, Math.max(3, Math.floor(w.length * 0.6))));

  const patterns = [...matchers.values()].flatMap((m) => (m.body ? [characterRegExp(m.body, 'gu')] : []));
  return { candidates, prefixes, patterns };
}

function collectMatches(
  text: string,
  masked: string,
  candidates: Map<string, boolean>,
  prefixes: string[],
  found: Map<string, NameSuggestion>,
) {
  for (const match of masked.matchAll(CAPITALIZED_WORD)) {
    const word = match[0];
    const normalized = normalizeName(word);
    const selected = candidates.get(normalized);
    if (selected === undefined && !prefixes.some((p) => normalized.startsWith(p))) continue;
    const entry = found.get(normalized);
    if (entry) {
      entry.count++;
      continue;
    }
    const shouted = word.length > 1 && word === word.toUpperCase();
    found.set(normalized, {
      form: shouted ? word[0] + word.slice(1).toLowerCase() : word,
      count: 1,
      snippet: snippetAt(text, match.index, word.length),
      selected: selected ?? false,
    });
  }
}

function finalizeSuggestions(
  found: Map<string, NameSuggestion>,
  candidates: Map<string, boolean>,
): NameSuggestion[] {
  const sorted = [...found.entries()].sort(([, a], [, b]) => Number(b.selected) - Number(a.selected) || b.count - a.count);
  const forms = sorted.filter(([key]) => candidates.has(key));
  const lookalikes = sorted.filter(([key]) => !candidates.has(key)).slice(0, SIMILAR_LIMIT);
  return [...forms, ...lookalikes].map(([, suggestion]) => suggestion);
}

export function suggestNameForms(
  texts: string[],
  characterId: string,
  characters: MatchSource[],
  { similar }: { similar: boolean },
): NameSuggestion[] {
  const prepared = prepareNameSearch(characterId, characters, similar);
  if (!prepared) return [];

  const { candidates, prefixes, patterns } = prepared;
  const found = new Map<string, NameSuggestion>();
  for (const text of texts) {
    // Уже добавленные «другие имена» тоже скрыты: они входят в шаблон персонажа.
    collectMatches(text, hideMentions(text, patterns), candidates, prefixes, found);
  }
  return finalizeSuggestions(found, candidates);
}

/** Неблокирующий подсчёт подсказок имён: периодически уступает поток управления и поддерживает отмену. */
export async function suggestNameFormsAsync(
  texts: string[],
  characterId: string,
  characters: MatchSource[],
  { similar }: { similar: boolean },
  options: SuggestNameFormsAsyncOptions = {},
): Promise<NameSuggestion[] | null> {
  const { signal, sliceMs = DEFAULT_SLICE_MS, yieldControl = nextMacrotask } = options;
  if (signal?.aborted) return null;

  const prepared = prepareNameSearch(characterId, characters, similar);
  if (!prepared) return [];

  const { candidates, prefixes, patterns } = prepared;
  const found = new Map<string, NameSuggestion>();
  let sliceStart = performance.now();

  const shouldYield = async (): Promise<boolean> => {
    if (signal?.aborted) return true;
    if (performance.now() - sliceStart >= sliceMs) {
      await yieldControl();
      if (signal?.aborted) return true;
      sliceStart = performance.now();
    }
    return false;
  };

  for (const text of texts) {
    if (await shouldYield()) return null;
    const masked = await hideMentionsAsync(text, patterns, shouldYield);
    if (masked === null) return null;
    collectMatches(text, masked, candidates, prefixes, found);
  }

  return finalizeSuggestions(found, candidates);
}
