import { supabase } from './supabase';
import type { Tables } from './database.types';
import type { ChapterType } from './chapterNumbering';
import { readDraft } from './chapterDrafts';
import {
  chapterOutboxKey,
  deleteCachedChapterContent,
  dismissOfflineConflictByChapter,
  getCachedChapterContent,
  getOutboxItem,
  putCachedChapterContent,
  removeOutboxItem,
} from './offlineStore';

export type ChapterStatus = 'draft' | 'progress' | 'done';
export type SaveState = 'idle' | 'saving' | 'saved' | 'offline' | 'error';

// Выведено из БД (Tables<'chapters'>); status сужен до union.
export type Chapter = Omit<Tables<'chapters'>, 'status'> & { status: ChapterStatus };

export type ChapterMeta = Omit<Chapter, 'content'>;
export type ChapterPatch = Partial<Pick<Chapter, 'title' | 'content' | 'words' | 'status' | 'position' | 'synopsis'>>;

export interface ChapterActions {
  onSelectChapter?: (id: string) => void;
  onCreateChapter?: () => void;
  onStatusChange?: (id: string, status: ChapterStatus) => void;
  onTypeChange?: (id: string, type: ChapterType) => void;
  onDeleteChapter?: (id: string) => void;
  onChapterHover?: (id: string) => void;
}

export function countWords(html: string): number {
  if (!html) return 0;
  const text = html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z0-9#]+;/gi, ' ');
  const matches = text.match(/[\p{L}\p{N}][\p{L}\p{N}'\-]*/gu);
  return matches ? matches.length : 0;
}

// Полный список с контентом — только для экспорта/focus/split
export async function listChapters(bookId: string): Promise<Chapter[]> {
  const { data, error } = await supabase
    .from('chapters')
    .select('*')
    .eq('book_id', bookId)
    .order('position', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as Chapter[];
}

const META_COLUMNS = 'id, book_id, user_id, title, position, synopsis, words, status, created_at, updated_at';

// Только метаданные — для сайдбара, списков, дашборда (без контента)
export async function listChaptersMeta(bookId: string): Promise<ChapterMeta[]> {
  const { data, error } = await supabase
    .from('chapters')
    .select(META_COLUMNS)
    .eq('book_id', bookId)
    .order('position', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return (data ?? []) as ChapterMeta[];
}

// Контент конкретной главы — загружать только при открытии
export async function getChapterContent(id: string): Promise<{ id: string; content: string; updated_at?: string }> {
  const { data, error } = await supabase
    .from('chapters')
    .select('id, content, updated_at')
    .eq('id', id)
    .single();
  if (error) throw error;
  return data as { id: string; content: string; updated_at?: string };
}

async function readLocalChapterFallback(id: string): Promise<{ id: string; content: string } | null> {
  const outbox = await getOutboxItem(chapterOutboxKey(id));
  if (outbox?.kind === 'chapter_create') {
    return { id, content: outbox.payload.content };
  }
  if (outbox?.kind === 'chapter_update' && outbox.patch.content !== undefined) {
    return { id, content: outbox.patch.content };
  }
  const cached = await getCachedChapterContent(id);
  if (cached) return { id, content: cached.content };
  const draft = readDraft(id);
  if (draft) return { id, content: draft.content };
  return null;
}

// Загрузка контента с поддержкой офлайна (IndexedDB + outbox + localStorage-черновик).
// Если в outbox уже есть несинхронизированный текст этой главы — возвращаем именно его,
// чтобы сетевой ответ не откатил локальные правки до завершения синхронизации.
export async function getChapterContentOfflineAware(
  id: string,
  bookId?: string,
): Promise<{ id: string; content: string }> {
  const pending = await getOutboxItem(chapterOutboxKey(id));
  if (pending?.kind === 'chapter_create') {
    return { id, content: pending.payload.content };
  }
  if (pending?.kind === 'chapter_update' && pending.patch.content !== undefined) {
    return { id, content: pending.patch.content };
  }

  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (offline) {
    const local = await readLocalChapterFallback(id);
    if (local) return local;
    throw new Error('Глава ещё не загружена для офлайн-работы. Откройте книгу при подключении к сети.');
  }

  try {
    const data = await getChapterContent(id);
    const latestPending = await getOutboxItem(chapterOutboxKey(id));
    if (latestPending?.kind === 'chapter_create') {
      return { id, content: latestPending.payload.content };
    }
    if (latestPending?.kind === 'chapter_update' && latestPending.patch.content !== undefined) {
      return { id, content: latestPending.patch.content };
    }
    void putCachedChapterContent({
      id: data.id,
      bookId: bookId ?? '',
      content: data.content,
      updatedAt: data.updated_at ?? null,
      cachedAt: Date.now(),
    });
    return { id: data.id, content: data.content };
  } catch (err) {
    const local = await readLocalChapterFallback(id);
    if (local) return local;
    throw err;
  }
}

// Пакетная загрузка контента глав для фонового кэширования книги в IndexedDB.
export async function listChaptersContentByIds(
  bookId: string,
  ids: string[],
): Promise<Array<{ id: string; content: string; updated_at: string }>> {
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from('chapters')
    .select('id, content, updated_at')
    .eq('book_id', bookId)
    .in('id', ids);
  if (error) throw error;
  return (data ?? []) as Array<{ id: string; content: string; updated_at: string }>;
}

export async function createChapter(
  bookId: string,
  userId: string,
  patch: {
    id?: string;
    title?: string;
    position?: number;
    content?: string;
    words?: number;
    status?: ChapterStatus;
    synopsis?: string;
  } = {},
): Promise<Chapter> {
  const { data, error } = await supabase
    .from('chapters')
    .insert({
      ...(patch.id !== undefined && { id: patch.id }),
      book_id: bookId,
      user_id: userId,
      title: patch.title ?? 'Без названия',
      position: patch.position ?? 0,
      ...(patch.content !== undefined && { content: patch.content }),
      ...(patch.words !== undefined && { words: patch.words }),
      ...(patch.status !== undefined && { status: patch.status }),
      ...(patch.synopsis !== undefined && { synopsis: patch.synopsis }),
    })
    .select('*')
    .single();
  // Идемпотентность при повторной отправке офлайн-создания (client-side UUID уже вставлен).
  if (error && patch.id && (error as { code?: string }).code === '23505') {
    const { id: _id, ...updateFields } = patch;
    return updateChapter(patch.id, updateFields);
  }
  if (error) throw error;
  return data as Chapter;
}

// Прокси Supabase на VPS принимает тело запроса до 5 МБ (client_max_body_size в nginx).
const BULK_BATCH_BYTES = 3 * 1024 * 1024;

export interface ChapterBulkItem {
  title: string;
  content?: string;
  words?: number;
  synopsis?: string;
  position?: number;
}

/**
 * Массовая вставка глав (импорт рукописи или инициализация структуры):
 * строго требует bookId, userId и список элементов единой схемы.
 */
export async function createChaptersBulk(
  bookId: string,
  userId: string,
  items: ChapterBulkItem[],
): Promise<ChapterMeta[]> {
  const rows = items.map((it, i) => ({
    book_id: bookId,
    user_id: userId,
    title: it.title,
    content: it.content ?? '',
    words: it.words ?? 0,
    synopsis: it.synopsis ?? '',
    position: it.position ?? i,
  }));

  const batches: (typeof rows)[] = [];
  let cur: typeof rows = [];
  let size = 0;
  for (const r of rows) {
    const s = new Blob([JSON.stringify(r)]).size;
    if (cur.length && size + s > BULK_BATCH_BYTES) { batches.push(cur); cur = []; size = 0; }
    cur.push(r);
    size += s;
  }
  if (cur.length) batches.push(cur);
  const out: ChapterMeta[] = [];
  for (const batch of batches) {
    const { data, error } = await supabase
      .from('chapters')
      .insert(batch)
      .select('id, book_id, user_id, title, position, synopsis, words, status, created_at, updated_at');
    if (error) throw error;
    out.push(...((data ?? []) as ChapterMeta[]));
  }
  return out.sort((a, b) => a.position - b.position);
}

export async function updateChapter(id: string, patch: ChapterPatch): Promise<Chapter> {
  const { data, error } = await supabase
    .from('chapters')
    .update(patch)
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw error;
  return data as Chapter;
}

// Автосохранение: в ответ только метаданные (без эха контента — источник правды
// для текста в редакторе, а не ответ сервера). С expectedUpdatedAt — оптимистичная
// блокировка: null = 0 строк, глава изменилась (или удалена) с момента загрузки.
export async function updateChapterMeta(
  id: string,
  patch: ChapterPatch,
  expectedUpdatedAt?: string | null,
): Promise<ChapterMeta | null> {
  let q = supabase.from('chapters').update(patch).eq('id', id);
  if (expectedUpdatedAt) q = q.eq('updated_at', expectedUpdatedAt);
  const { data, error } = await q.select(META_COLUMNS).maybeSingle();
  if (error) throw error;
  return (data as ChapterMeta | null) ?? null;
}

export async function getChapterState(id: string): Promise<{ content: string; updated_at: string } | null> {
  const { data, error } = await supabase
    .from('chapters')
    .select('content, updated_at')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function deleteChapter(id: string): Promise<void> {
  const { error } = await supabase.from('chapters').delete().eq('id', id);
  if (error) throw error;
  void deleteCachedChapterContent(id);
  void removeOutboxItem(chapterOutboxKey(id));
  void dismissOfflineConflictByChapter(id);
}

export async function reorderChapters(updates: { id: string; position: number }[]): Promise<void> {
  if (updates.length === 0) return;
  const { error } = await supabase.rpc('reorder_chapters', { updates });
  if (error) throw error;
}

export async function renumberChapters(updates: Array<{ id: string; title: string; book_id?: string; user_id?: string }>): Promise<void> {
  if (updates.length === 0) return;
  const results = await Promise.all(updates.map((u) => supabase.from('chapters').update({ title: u.title }).eq('id', u.id)));
  const failed = results.find((r) => r.error);
  if (failed?.error) throw failed.error;
}
