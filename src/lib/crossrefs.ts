import { supabase } from './supabase';
import type { Character } from './characters';
import { htmlToText } from './htmlUtils';
import { buildCharacterMatchers, findMentionedCharacters, type MatchSource } from './characterMatching';

export interface ChapterCharacterRow {
  id: string;
  chapter_id: string;
  character_id: string;
  auto_detected: boolean;
  is_pov: boolean;
  chapters: { title: string; position: number } | null;
}

export interface ChapterMemberRow {
  character_id: string;
  is_pov: boolean;
  auto_detected: boolean;
  manually_added: boolean;
  characters: Character | null;
}

export async function listChapterMembers(chapterId: string): Promise<ChapterMemberRow[]> {
  const { data, error } = await supabase
    .from('chapter_characters')
    .select('character_id, is_pov, auto_detected, manually_added, characters(*)')
    .eq('chapter_id', chapterId);
  if (error) throw error;
  const rows = (data ?? []) as unknown as ChapterMemberRow[];
  return rows.sort((a, b) => (a.characters?.position ?? 0) - (b.characters?.position ?? 0));
}

export async function listChapterCharacters(characterId: string): Promise<ChapterCharacterRow[]> {
  const { data, error } = await supabase
    .from('chapter_characters')
    .select('id, chapter_id, character_id, auto_detected, is_pov, chapters(title, position)')
    .eq('character_id', characterId);
  if (error) throw error;
  const rows = (data ?? []) as unknown as ChapterCharacterRow[];
  return rows.sort((a, b) => (a.chapters?.position ?? 0) - (b.chapters?.position ?? 0));
}

/** Имя и прозвища персонажа, как они сейчас на сервере; null — такого персонажа там нет. */
export async function readCharacterNames(characterId: string): Promise<Pick<Character, 'name' | 'aliases'> | null> {
  const { data, error } = await supabase
    .from('characters')
    .select('name, aliases')
    .eq('id', characterId)
    .maybeSingle();
  if (error) throw error;
  return data ? { name: data.name, aliases: data.aliases ?? [] } : null;
}

/**
 * Пересчитывает по всей книге связи персонажа, изменившегося с `previous` (удалённый — тоже),
 * и тех, у кого из-за этой правки изменился шаблон поиска (тёзки и однофамильцы).
 */
export async function syncCharacterAcrossAllChapters(
  bookId: string,
  characterId: string,
  previous: Pick<Character, 'name' | 'aliases'>,
): Promise<void> {
  const characters = await listMatchableCharacters(bookId);
  await syncChanged(bookId, characters, new Set([characterId]), [
    ...characters.filter((c) => c.id !== characterId),
    { id: characterId, name: previous.name, aliases: previous.aliases },
  ]);
}

/** То же для только что созданных: один проход на всех, тёзки прежних героев тоже пересчитываются. */
export async function syncNewCharacters(bookId: string, ids: readonly string[]): Promise<void> {
  const created = new Set(ids);
  const characters = await listMatchableCharacters(bookId);
  await syncChanged(bookId, characters, created, characters.filter((c) => !created.has(c.id)));
}

/** Пересчитывает `changed` и тех, чей шаблон поиска отличается от прежнего состава `previous`. */
async function syncChanged(
  bookId: string,
  characters: MatchableCharacter[],
  changed: ReadonlySet<string>,
  previous: MatchSource[],
): Promise<void> {
  const before = buildCharacterMatchers(previous);
  const after = buildCharacterMatchers(characters);

  for (const { id } of characters) {
    const body = after.get(id)?.body ?? null;
    if (!changed.has(id) && body === (before.get(id)?.body ?? null)) continue;
    const { error } = await supabase.rpc('sync_character_chapters_by_pattern', {
      p_character_id: id,
      p_book_id: bookId,
      p_pattern: body ?? '',
    });
    if (error) throw error;
  }
}

/** Plain-тексты всех глав книги — для подбора форм имени. */
export async function loadChapterTexts(bookId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('chapters')
    .select('content')
    .eq('book_id', bookId);
  if (error) throw error;
  return (data ?? []).map((chapter) => htmlToText(chapter.content ?? ''));
}

/** Тексты глав с id и названием: для «в каких главах упоминается место». */
export async function loadChapterTextEntries(bookId: string): Promise<{ id: string; title: string; position: number; text: string }[]> {
  const { data, error } = await supabase
    .from('chapters')
    .select('id, title, position, content')
    .eq('book_id', bookId);
  if (error) throw error;
  return (data ?? []).map((c) => ({ id: c.id, title: c.title, position: c.position, text: htmlToText(c.content ?? '') }));
}

export type MatchableCharacter = Pick<Character, 'id' | 'user_id' | 'name' | 'aliases'>;

// Все персонажи книги, только поля для сопоставления. Список в UI грузится
// страницами по 50, а бэклинкам нужны все — отдельный лёгкий запрос.
export async function listMatchableCharacters(bookId: string): Promise<MatchableCharacter[]> {
  const { data, error } = await supabase
    .from('characters')
    .select('id, user_id, name, aliases')
    .eq('book_id', bookId);
  if (error) throw error;
  return data ?? [];
}

export async function syncBacklinks(
  chapterId: string,
  bookId: string,
  content: string,
  characters: MatchableCharacter[],
): Promise<void> {
  const foundRows: { book_id: string; user_id: string; chapter_id: string; character_id: string; auto_detected: boolean }[] = [];
  const notFoundIds: string[] = [];

  // htmlToText один раз на всю главу, а не на каждого персонажа.
  const text = htmlToText(content);

  const mentioned = new Set(findMentionedCharacters(text, characters));
  for (const character of characters) {
    if (mentioned.has(character.id)) {
      foundRows.push({
        book_id: bookId,
        user_id: character.user_id,
        chapter_id: chapterId,
        character_id: character.id,
        auto_detected: true,
      });
    } else {
      notFoundIds.push(character.id);
    }
  }

  if (foundRows.length > 0) {
    const { error: upsertErr } = await supabase
      .from('chapter_characters')
      .upsert(foundRows, { onConflict: 'chapter_id,character_id' });
    if (upsertErr) throw upsertErr;
  }

  if (notFoundIds.length > 0) {
    const { error: updateErr } = await supabase
      .from('chapter_characters')
      .update({ auto_detected: false })
      .eq('chapter_id', chapterId)
      .in('character_id', notFoundIds)
      .eq('auto_detected', true);
    if (updateErr) throw updateErr;
    const { error: deleteErr } = await supabase
      .from('chapter_characters')
      .delete()
      .eq('chapter_id', chapterId)
      .in('character_id', notFoundIds)
      .eq('auto_detected', false)
      .eq('manually_added', false)
      .eq('is_pov', false);
    if (deleteErr) throw deleteErr;
  }
}
