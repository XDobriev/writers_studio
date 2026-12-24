import { supabase } from './supabase';

/** Значения для обеих тем — в design-system.css. */
export const CHARACTER_COLORS = [
  'var(--character-color-0)',
  'var(--character-color-1)',
  'var(--character-color-2)',
  'var(--character-color-3)',
  'var(--character-color-4)',
] as const;

export function getCharacterColor(index: number): string {
  return CHARACTER_COLORS[index % CHARACTER_COLORS.length];
}

// Сам цвет слишком средний и для текста, и для фона под белый инициал. Контраст проверяет themeColors.test.ts.
export const INK_SHARE = 0.6;
export const FILL_SHARE = 0.8;

/** Цвет героя для текста: сдвинут к цвету текста темы. */
export const characterInk = (color: string) => `color-mix(in oklab, ${color} ${INK_SHARE * 100}%, var(--ink))`;
/** Цвет героя для кружка с белым инициалом: затемнён. */
export const characterFill = (color: string) => `color-mix(in oklab, ${color} ${FILL_SHARE * 100}%, black)`;

export interface PovEntry {
  id: string;
  chapter_id: string;
  character_id: string;
  character_name: string;
  character_index: number;
}

export async function listBookPovEntries(bookId: string): Promise<PovEntry[]> {
  const { data, error } = await supabase
    .from('chapter_characters')
    .select('id, chapter_id, character_id, characters(name, position)')
    .eq('book_id', bookId)
    .eq('is_pov', true);
  if (error) throw error;
  return ((data ?? []) as unknown as Array<{
    id: string;
    chapter_id: string;
    character_id: string;
    characters: { name: string; position: number } | null;
  }>).map((row, i) => ({
    id: row.id,
    chapter_id: row.chapter_id,
    character_id: row.character_id,
    character_name: row.characters?.name ?? '',
    // Цвет персонажа во всём приложении — по characters.position.
    character_index: row.characters?.position ?? i,
  }));
}

async function changeChapterCharacterLinks(
  chapterIds: string[],
  characterId: string,
  link: 'pov' | 'manual',
  enabled: boolean,
  options: { replaceAll?: boolean; previousPovId?: string } = {},
): Promise<void> {
  if (chapterIds.length === 0) return;
  const { error } = await supabase.rpc('change_chapter_character_links', {
    p_chapter_ids: chapterIds,
    p_character_id: characterId,
    p_link: link,
    p_enabled: enabled,
    p_replace: options.replaceAll ?? false,
    ...(options.previousPovId && { p_previous_pov_id: options.previousPovId }),
  });
  if (error) throw error;
}

export function setPovCharacter(chapterId: string, characterId: string, previousPovId?: string): Promise<void> {
  return changeChapterCharacterLinks([chapterId], characterId, 'pov', true, { previousPovId });
}

export function setPovForAllChapters(chapterIds: string[], characterId: string): Promise<void> {
  return changeChapterCharacterLinks(chapterIds, characterId, 'pov', true, { replaceAll: true });
}

export function removePovCharacter(chapterId: string, characterId: string): Promise<void> {
  return changeChapterCharacterLinks([chapterId], characterId, 'pov', false);
}

export function setChapterMember(chapterId: string, characterId: string, enabled: boolean): Promise<void> {
  return changeChapterCharacterLinks([chapterId], characterId, 'manual', enabled);
}
