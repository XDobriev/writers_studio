import { findMentionedCharacters, type MatchSource } from './characterMatching';
import { placeWordForms } from './nameForms';
import type { Location } from './locations';

/**
 * Места ищутся в тексте теми же правилами, что и герои (падежи, заглавная буква, части слов),
 * но название идёт как «другое имя»: оно не режется на части. Иначе «Северный перевал» находился бы
 * по слову «Северный» в любом предложении. Названия часто нарицательные («Деревня», «Замок»), поэтому
 * сравниваются целые формы слова, а не основа с любым хвостом.
 */
export function locationMatchSources(locations: Pick<Location, 'id' | 'name'>[]): MatchSource[] {
  return locations
    .filter((l) => l.name.trim())
    .map((l) => ({ id: l.id, name: '', aliases: [l.name.trim()], wordForms: placeWordForms }));
}

/** id мест, упомянутых в plain-тексте. */
export function mentionedLocationIds(text: string, locations: Pick<Location, 'id' | 'name'>[]): string[] {
  if (!text) return [];
  return findMentionedCharacters(text, locationMatchSources(locations));
}

export type ChapterText = { id: string; title: string; position: number; text: string };
export type ChapterRef = Pick<ChapterText, 'id' | 'title' | 'position'>;

/** В каких главах упоминается каждое место; главы по порядку книги. */
export function locationChapters(chapters: ChapterText[], locations: Pick<Location, 'id' | 'name'>[]): Map<string, ChapterRef[]> {
  const result = new Map<string, ChapterRef[]>();
  const sources = locationMatchSources(locations);
  if (sources.length === 0) return result;
  const ordered = [...chapters].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  for (const { id, title, position, text } of ordered) {
    for (const locationId of findMentionedCharacters(text, sources)) {
      const list = result.get(locationId) ?? [];
      list.push({ id, title, position });
      result.set(locationId, list);
    }
  }
  return result;
}
