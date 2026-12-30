// Имена героев в интерфейсе: тёзки в меню, повтор «другого имени», прежнее имя в тексте.
import { isTitle } from './characterMatching';
import { ROLE_LABELS, type CharacterRole } from './characters';
import { nameWordForms, normalizeName } from './nameForms';

type Named = { id: string; name: string; role: CharacterRole };

/** Имя для списка выбора: у тёзок с пометкой роли, а при одной роли — ещё и номера. */
export function characterLabel(character: Named, all: readonly Named[]): string {
  const name = character.name.trim();
  if (!name) return 'Без имени';
  const mark = namesakeMark(character, all);
  return mark ? `${name} · ${mark}` : name;
}

/** Чем герой отличается от тёзок: «второстепенный 2»; тёзок нет — пусто. */
export function namesakeMark(character: Named, all: readonly Named[]): string {
  const name = normalizeName(character.name.trim());
  const namesakes = all.filter((c) => normalizeName(c.name.trim()) === name);
  if (!name || namesakes.length < 2) return '';
  const role = ROLE_LABELS[character.role].toLowerCase();
  const sameRole = namesakes.filter((c) => c.role === character.role);
  const number = sameRole.length > 1 ? ` ${sameRole.findIndex((c) => c.id === character.id) + 1}` : '';
  return `${role}${number}`;
}

export function hasAlias(aliases: readonly string[], value: string): boolean {
  const wanted = value.trim().toLowerCase();
  return aliases.some((a) => a.toLowerCase() === wanted);
}

// Прямой, типографский («Д’Артаньян» из Word) и модифицирующий апострофы — один знак.
const plain = (s: string) => s.replace(/[’ʼ]/g, "'").replace(/ё/g, 'е').replace(/Ё/g, 'Е');
const words = (s: string) => plain(s).split(/[^\p{L}\p{N}'-]+/u).filter(Boolean);

function oldNameMatcher(
  oldName: string, newName: string, aliases: readonly string[],
): ((text: string) => boolean) | null {
  const old = words(oldName);
  const next = words(newName).map(normalizeName);
  if (oldName.trim().length < 2 || newName.trim().length < 2) return null;
  if (hasAlias(aliases, oldName) || old.every((w) => next.includes(normalizeName(w)))) return null;
  const forms = (w: string, i: number) =>
    `(?:${[...new Set([normalizeName(w), ...nameWordForms(w, { surname: i > 0 })])].join('|')})`;
  const kept = new Set([...next, ...aliases.flatMap(words).map(normalizeName)]);
  // Звание («Капитан») само по себе героя не называет, поэтому отдельно не ищется.
  const alone = old.length < 2 ? [] : old.flatMap((w, i) => (
    w.length >= 3 && /^\p{Lu}/u.test(w) && !isTitle(w) && !kept.has(normalizeName(w)) ? [forms(w, i)] : []
  ));
  const pattern = [old.map(forms).join('[\\s«»"]+'), ...alone].join('|');
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`, 'giu');
  const capital = /^\p{Lu}/u.test(oldName.trim());
  return (text: string) => (plain(text).match(re) ?? [])
    .some((found) => !capital || /^\p{Lu}/u.test(found));
}

/**
 * Главы, где после переименования осталось прежнее имя (в любом падеже): целиком или любой частью,
 * которой нет в новом и в «других» (в прозе героя зовут одним именем или фамилией). Уточнение имени
 * («Мира» → «Мира Орлова») и имя, оставленное в «других», переименованием не считаются.
 */
export function oldNameChapters<T extends { position: number; text: string }>(
  chapters: readonly T[], oldName: string, newName: string, aliases: readonly string[],
): T[] {
  const match = oldNameMatcher(oldName, newName, aliases);
  if (!match) return [];
  return chapters.filter((c) => match(c.text)).sort((a, b) => a.position - b.position);
}

/** События хронологии (название или описание), где после переименования осталось прежнее имя. */
export function oldNameTimelineEvents<T extends { position: number; title: string; description?: string | null }>(
  events: readonly T[], oldName: string, newName: string, aliases: readonly string[],
): T[] {
  const match = oldNameMatcher(oldName, newName, aliases);
  if (!match) return [];
  return events
    .filter((e) => match(e.title) || match(e.description ?? ''))
    .sort((a, b) => a.position - b.position);
}
