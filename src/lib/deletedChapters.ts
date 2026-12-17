// Корзина удалённых глав (F-17): список, возврат и «удалить навсегда».
// Права и срок хранения проверяет БД (20261213120000_deleted_chapters.sql); здесь — вызовы и тексты.
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { supabase } from './supabase';
import { invalidateBookStats, invalidateChapterCharacterLinks, QUERY_KEYS } from './queries';
import { isNetworkFailure, useOnlineStatus } from './useOnlineStatus';

/** Подтверждение удаления главы: в структуре, на доске и в боковой панели. */
export const DELETE_CHAPTER_CONFIRM = 'Удалить главу? Её можно вернуть из корзины в течение 30 дней.';

export interface DeletedChapter {
  id: string;
  chapterId: string;
  title: string;
  words: number;
  deletedAt: string;
  prevChapterId: string | null;
  nextChapterId: string | null;
}

/** Есть ли в книге хоть одна прежняя соседняя глава (или книга пуста — тогда выбирать нечего). */
export function hasRestorableAnchor(
  item: Pick<DeletedChapter, 'prevChapterId' | 'nextChapterId'>,
  chapters: readonly { id: string }[],
): boolean {
  if (chapters.length === 0) return true;
  return chapters.some((c) => c.id === item.prevChapterId || c.id === item.nextChapterId);
}

type TrashErrorCode = 'not_found' | 'forbidden' | 'chapter_exists' | 'offline' | 'unknown';

const MESSAGES: Record<TrashErrorCode, string> = {
  not_found: 'Этой главы в корзине уже нет: её вернули, удалили навсегда или вышел срок хранения.',
  forbidden: 'Удалить навсегда может только владелец книги.',
  chapter_exists: 'Эта глава уже есть в книге.',
  offline: 'Нет сети. Повторите, когда соединение восстановится.',
  unknown: 'Не получилось. Попробуйте ещё раз.',
};

class TrashError extends Error {
  constructor(public code: TrashErrorCode) {
    super(MESSAGES[code]);
    this.name = 'TrashError';
  }
}

function toTrashError(error: { message?: string; code?: string }): TrashError {
  if (isNetworkFailure(error)) return new TrashError('offline');
  const known = (['not_found', 'forbidden', 'chapter_exists'] as const).find((code) => error.message === code);
  return new TrashError(known ?? 'unknown');
}

export async function listDeletedChapters(bookId: string): Promise<DeletedChapter[]> {
  const { data, error } = await supabase.rpc('list_deleted_chapters', { p_book: bookId });
  if (error) throw toTrashError(error);
  return (data ?? []).map((row) => ({
    id: row.id,
    chapterId: row.chapter_id,
    title: row.title,
    words: row.words,
    deletedAt: row.deleted_at,
    prevChapterId: row.prev_chapter_id ?? null,
    nextChapterId: row.next_chapter_id ?? null,
  }));
}

/** Без сети список не запрашивается: корзина живёт только на сервере. */
export function useDeletedChapters(bookId: string | undefined) {
  const isOnline = useOnlineStatus();
  return useQuery<DeletedChapter[]>({
    queryKey: bookId ? QUERY_KEYS.deletedChapters(bookId) : ['deleted-chapters', null],
    queryFn: () => listDeletedChapters(bookId!),
    enabled: !!bookId && isOnline,
    // Главу могли удалить на другом устройстве: при открытии всегда спрашиваем заново.
    refetchOnMount: 'always',
  });
}

export async function restoreDeletedChapter(
  client: QueryClient,
  bookId: string,
  id: string,
  position?: number,
): Promise<void> {
  const args = position === undefined ? { p_id: id } : { p_id: id, p_position: position };
  const { data: chapterId, error } = await supabase.rpc('restore_deleted_chapter', args);
  if (error) {
    void client.invalidateQueries({ queryKey: QUERY_KEYS.deletedChapters(bookId) });
    throw toTrashError(error);
  }
  await Promise.all([
    ...[
      QUERY_KEYS.chapters(bookId),
      QUERY_KEYS.chapterContent(chapterId),
      QUERY_KEYS.chapterTexts(bookId),
      QUERY_KEYS.deletedChapters(bookId),
      QUERY_KEYS.notes(bookId),
      QUERY_KEYS.timelineEvents(bookId),
      QUERY_KEYS.relationshipEvents(bookId),
    ].map((queryKey) => client.invalidateQueries({ queryKey })),
    invalidateChapterCharacterLinks(client, bookId),
    invalidateBookStats(client, bookId),
  ]);
}

export async function purgeDeletedChapter(client: QueryClient, bookId: string, id: string): Promise<void> {
  const { error } = await supabase.rpc('purge_deleted_chapter', { p_id: id });
  await client.invalidateQueries({ queryKey: QUERY_KEYS.deletedChapters(bookId) });
  if (error) throw toTrashError(error);
}
