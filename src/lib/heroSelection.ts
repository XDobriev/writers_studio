// Правила экрана после импорта: кого отметить заранее, сколько можно добавить, как объединить имена.
import { findMentionedCharacters, type MatchSource } from './characterMatching';
import type { FoundHero } from './findHeroes';

const PRESELECTED = 8;

/** Самые частые; тот, кто мелькнул в одной главе, заранее не отмечается, если глав больше двух. */
export function preselect(heroes: readonly FoundHero[], chapterCount: number): string[] {
  return heroes
    .filter((h) => !h.place && (chapterCount < 3 || h.perChapter.filter(Boolean).length > 1))
    .slice(0, PRESELECTED)
    .map((h) => h.key);
}

/** Кого действительно можно добавить: первых по порядку выбора, пока есть место на тарифе. */
export function allowed(selected: readonly string[], room: number): string[] {
  return selected.slice(0, Math.max(0, room));
}

/**
 * Два имени одного героя: упоминания складываются, лишнее имя становится «другим именем».
 * `twice` — сколько раз имена стоят рядом: «Анна Павловна Шерер» — одно упоминание.
 */
export function mergeHeroes(heroes: readonly FoundHero[], from: string, to: string, twice: readonly number[] = []): FoundHero[] {
  const source = heroes.find((h) => h.key === from);
  if (!source || from === to) return [...heroes];
  return heroes
    .filter((h) => h !== source)
    .map((h) => h.key !== to ? h : {
      ...h,
      also: [...new Set([...h.also, source.name, ...source.also])].filter((name) => name !== h.name),
      perChapter: h.perChapter.map((n, i) => Math.max(n, source.perChapter[i], n + source.perChapter[i] - (twice[i] ?? 0))),
      count: Math.max(h.count, source.count, h.count + source.count - twice.reduce((a, b) => a + b, 0)),
    })
    .sort((a, b) => b.count - a.count);
}

/** Без тех, кто уже есть в книге. */
export function withoutKnown(heroes: readonly FoundHero[], characters: MatchSource[]): FoundHero[] {
  return heroes.filter((h) => findMentionedCharacters(h.name, characters).length === 0);
}
