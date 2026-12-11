// Соавтор записал свой вариант поверх другого, а прежний ушёл в копию (D-18): тому, кто не сохранял,
// об этом сообщить некому, кроме этого запроса. База не хранит, чей текст отложен, поэтому берём все
// копии книги, созданные не нами.

import { supabase } from './supabase';
import { FOREIGN_VERSION_PREFIX } from './chapterSync';
import { FOREIGN_MARK } from './draftScenes';
import { FOREIGN_NOTE_PREFIX } from './foreignText';

export interface CoauthorCopy {
  /** Все копии этого места: закрываются вместе. */
  keys: string[];
  message: string;
  to: string;
  action: string;
}

const SEEN_KEY = 'avtorstudio:coauthor-copies-seen';
const SEEN_LIMIT = 500;
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;

export function readSeenCopies(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

export function markCopiesSeen(keys: string[]): Set<string> {
  const seen = [...readSeenCopies(), ...keys].slice(-SEEN_LIMIT);
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch { /* хранилище недоступно: плашка вернётся после перезагрузки */ }
  return new Set(seen);
}

/** Копии соавторов за 30 дней, по одной записи на место, свежие первыми. */
export async function listCoauthorCopies(bookId: string, userId: string): Promise<CoauthorCopy[]> {
  const since = new Date(Date.now() - MAX_AGE).toISOString();
  const [versions, scenes, notes] = await Promise.all([
    supabase.from('chapter_versions').select('id, chapter_id, created_at, chapters!inner(title)')
      .eq('chapters.book_id', bookId).like('label', `${FOREIGN_VERSION_PREFIX}%`)
      .neq('user_id', userId).gte('created_at', since),
    supabase.from('draft_scenes').select('id, title, updated_at')
      .eq('book_id', bookId).like('title', `%(${FOREIGN_MARK}%`)
      .neq('user_id', userId).gte('updated_at', since),
    supabase.from('notes').select('id, created_at')
      .eq('book_id', bookId).like('text', `${FOREIGN_NOTE_PREFIX}%`)
      .neq('user_id', userId).gte('created_at', since),
  ]);
  const error = versions.error ?? scenes.error ?? notes.error;
  if (error) throw error;

  const found = [
    ...(versions.data ?? []).map((v) => ({
      key: v.id,
      at: v.created_at,
      message: `Соавтор переписал главу «${v.chapters.title}». Прежний вариант — в «Версиях».`,
      to: `/books/${bookId}/editor?chapter=${v.chapter_id}`,
      action: 'Открыть главу',
    })),
    // Копию сцены дополняют, а не создают заново: новое дополнение — новый ключ.
    ...(scenes.data ?? []).map((s) => ({
      key: `${s.id}:${s.updated_at}`,
      at: s.updated_at,
      message: `Соавтор переписал или убрал сцену. Прежний вариант — отдельной сценой «${s.title}».`,
      to: `/books/${bookId}/editor?draft=${s.id}`,
      action: 'Открыть копию',
    })),
    ...(notes.data ?? []).map((n) => ({
      key: n.id,
      at: n.created_at,
      message: 'Соавтор переписал текст. Прежний вариант — в «Заметках».',
      to: `/books/${bookId}/notes`,
      action: 'Открыть заметки',
    })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  const places = new Map<string, CoauthorCopy>();
  for (const { key, message, to, action } of found) {
    const place = places.get(to);
    if (place) place.keys.push(key);
    else places.set(to, { keys: [key], message, to, action });
  }
  return [...places.values()];
}
