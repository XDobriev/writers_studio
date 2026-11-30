import { supabase } from './supabase';

export const CHARACTER_COLORS = [
  'oklch(0.63 0.16 30)',
  'oklch(0.58 0.12 220)',
  'oklch(0.58 0.10 160)',
  'oklch(0.62 0.10 280)',
  'oklch(0.65 0.09 55)',
] as const;

export function getCharacterColor(index: number): string {
  return CHARACTER_COLORS[index % CHARACTER_COLORS.length];
}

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
