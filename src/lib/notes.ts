import { supabase } from './supabase';
import { createRepository } from './repository';
import type { Tables } from './database.types';
import { quoteStart } from './displayQuote';
import { updateKeepingForeignText } from './foreignText';
import type { SeenText } from './longText';

export type NoteKind = 'idea' | 'question' | 'todo' | 'important' | 'custom';

// Выведено из БД (Tables<'notes'>); kind сужен до union.
export type Note = Omit<Tables<'notes'>, 'kind'> & { kind: NoteKind };

const repo = createRepository<Note>(
  'notes',
  {},
  [{ column: 'position', ascending: true }, { column: 'created_at', ascending: false }],
);

export function fetchNotes(bookId: string): Promise<Note[]> {
  return repo.list(bookId);
}

export async function createNote(
  bookId: string,
  kind: NoteKind,
  text: string,
  customLabel?: string,
  customColor?: string,
  chapterId?: string,
  options?: { id?: string; userId?: string; position?: number },
): Promise<Note> {
  let uid = options?.userId;
  if (!uid) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('not authenticated');
    uid = user.id;
  }
  const { data, error } = await supabase
    .from('notes')
    .insert({
      ...(options?.id !== undefined && { id: options.id }),
      book_id: bookId,
      user_id: uid,
      kind,
      text,
      position: options?.position ?? 0,
      ...(kind === 'custom' && { custom_label: customLabel, custom_color: customColor }),
      ...(chapterId && { chapter_id: chapterId }),
    })
    .select()
    .single();
  if (error && options?.id && (error as { code?: string }).code === '23505') {
    return updateNote(options.id, kind, text, customLabel, customColor);
  }
  if (error) throw error;
  return data as Note;
}

export function updateNote(
  id: string,
  kind: NoteKind,
  text: string,
  customLabel?: string,
  customColor?: string,
  seen?: SeenText,
): Promise<Note> {
  return updateKeepingForeignText(repo, 'notes', id, {
    kind,
    text,
    custom_label: kind === 'custom' ? (customLabel ?? null) : null,
    custom_color: kind === 'custom' ? (customColor ?? null) : null,
  }, seen);
}

export function deleteNote(id: string): Promise<void> {
  return repo.delete(id);
}

export async function reorderNotes(updates: { id: string; position: number }[]): Promise<void> {
  if (updates.length === 0) return;
  // RPC, а не частичный upsert {id, position}: INSERT ... ON CONFLICT проверяет NOT NULL
  // и WITH CHECK insert-политики до разрешения конфликта и падал (20261022000600).
  const { error } = await supabase.rpc('reorder_notes', { updates });
  if (error) throw error;
}

/** Вопрос перед удалением показывает саму заметку: карточек рядом много, а вернуть её нельзя. */
export function noteDeleteQuestion(text: string): string {
  const shown = quoteStart(text, 120);
  return `Удалить заметку${shown ? ` «${shown}»` : ''}?\nЭто действие нельзя отменить.`;
}
