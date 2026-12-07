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
const CAPITALIZED_WORD = /(?<![\p{L}\p{N}_])\p{Lu}\p{L}*(?:-\p{L}+)*(?![\p{L}\p{N}_])/gu;

export function hasFormsToSuggest(characterId: string, characters: MatchSource[]): boolean {
  const character = characters.find((c) => c.id === characterId);
  if (!character) return false;
  if (buildCharacterMatchers(characters).get(characterId)!.sharedWords.length > 0) return true;
  return baseWords(character).some(
    (word) => word.length < LONG_WORD && (nameWordForms(word).length > 1 || vocativeForm(word) !== null),
  );
}

/** Заменяет уже найденные упоминания пробелами, сохраняя позиции. */
function hideMentions(text: string, patterns: RegExp[]): string {
  const ranges = patterns.flatMap((p) => Array.from(text.matchAll(p), (m) => [m.index, m.index + m[0].length]));
  if (ranges.length === 0) return text;
  const chars = text.split('');
  for (const [from, to] of ranges) chars.fill(' ', from, to);
  return chars.join('');
}

function snippetAt(text: string, index: number, length: number): string {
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

export function suggestNameForms(
  texts: string[],
  characterId: string,
  characters: MatchSource[],
  { similar }: { similar: boolean },
): NameSuggestion[] {
  const character = characters.find((c) => c.id === characterId);
  if (!character) return [];

  const matchers = buildCharacterMatchers(characters);
  const shared = new Set(matchers.get(characterId)!.sharedWords.map(normalizeName));
  const words = baseWords(character);
  const known = new Set((character.aliases ?? []).map((a) => normalizeName(a.trim())));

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
  const found = new Map<string, NameSuggestion>();
  for (const text of texts) {
    for (const match of hideMentions(text, patterns).matchAll(CAPITALIZED_WORD)) {
      const word = match[0];
      const normalized = normalizeName(word);
      if (known.has(normalized)) continue;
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

  const sorted = [...found.entries()].sort(([, a], [, b]) => Number(b.selected) - Number(a.selected) || b.count - a.count);
  const forms = sorted.filter(([key]) => candidates.has(key));
  const lookalikes = sorted.filter(([key]) => !candidates.has(key)).slice(0, SIMILAR_LIMIT);
  return [...forms, ...lookalikes].map(([, suggestion]) => suggestion);
}
