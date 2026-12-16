// Имена героев в интерфейсе: тёзки в меню, повтор «другого имени», прежнее имя в тексте.
import { ROLE_LABELS, type CharacterRole } from './characters';
import { nameWordForms, normalizeName } from './nameForms';

type Named = { id: string; name: string; role: CharacterRole };

/** Имя для списка выбора: у тёзок с пометкой роли, а при одной роли — ещё и номера. */
export function characterLabel(character: Named, all: readonly Named[]): string {
  const name = character.name.trim();
  if (!name) return 'Без имени';
  const namesakes = all.filter((c) => normalizeName(c.name.trim()) === normalizeName(name));
  if (namesakes.length < 2) return name;
  const role = ROLE_LABELS[character.role].toLowerCase();
  const sameRole = namesakes.filter((c) => c.role === character.role);
  const number = sameRole.length > 1 ? ` ${sameRole.findIndex((c) => c.id === character.id) + 1}` : '';
  return `${name} · ${role}${number}`;
}

export function hasAlias(aliases: readonly string[], value: string): boolean {
  const wanted = value.trim().toLowerCase();
  return aliases.some((a) => a.toLowerCase() === wanted);
}

const words = (s: string) => s.split(/[^\p{L}\p{N}'’-]+/u).filter(Boolean);

/**
 * Главы, где после переименования осталось прежнее имя (в любом падеже). Уточнение имени
 * («Мира» → «Мира Орлова») и имя, оставленное в «других», переименованием не считаются.
 */
export function oldNameChapters<T extends { position: number; text: string }>(
  chapters: readonly T[], oldName: string, newName: string, aliases: readonly string[],
): T[] {
  const old = words(oldName);
  const next = words(newName).map(normalizeName);
  if (oldName.trim().length < 2 || newName.trim().length < 2) return [];
  if (hasAlias(aliases, oldName) || old.every((w) => next.includes(normalizeName(w)))) return [];
  const pattern = old
    .map((w, i) => `(?:${[...new Set([normalizeName(w), ...nameWordForms(w, { surname: i > 0 })])].join('|')})`)
    .join('[\\s«»"]+');
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'giu');
  const capital = /^\p{Lu}/u.test(oldName.trim());
  return chapters
    .filter((c) => (c.text.replace(/ё/g, 'е').replace(/Ё/g, 'Е').match(re) ?? [])
      .some((found) => !capital || /^\p{Lu}/u.test(found)))
    .sort((a, b) => a.position - b.position);
}
