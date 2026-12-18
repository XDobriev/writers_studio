// Корзина удалённых глав (F-17): список, возврат и «удалить навсегда».
// Права и срок хранения проверяет БД (20261213120000_deleted_chapters.sql); здесь — вызовы и тексты.
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { supabase } from './supabase';
import { invalidateBookStats, invalidateChapterCharacterLinks, QUERY_KEYS } from './queries';
import { offlineChapters } from './offlineEntities';
import { getOutboxItem, removeOutboxItem, upsertOutboxItem, type OutboxItem } from './offlineStore';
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

export type TrashErrorCode = 'not_found' | 'forbidden' | 'chapter_exists' | 'anchor_missing' | 'offline' | 'unknown';

const MESSAGES: Record<TrashErrorCode, string> = {
  not_found: 'Этой главы в корзине уже нет: её вернули, удалили навсегда или вышел срок хранения.',
  forbidden: 'Удалить навсегда может только владелец книги.',
  chapter_exists: 'Эта глава уже есть в книге.',
  anchor_missing: 'Прежних соседних глав уже нет — выберите, куда поставить главу.',
  offline: 'Нет сети. Повторите, когда соединение восстановится.',
  unknown: 'Не получилось. Попробуйте ещё раз.',
};

export class TrashError extends Error {
  constructor(public code: TrashErrorCode) {
    super(MESSAGES[code]);
    this.name = 'TrashError';
  }
}

function toTrashError(error: { message?: string; code?: string }): TrashError {
  if (isNetworkFailure(error)) return new TrashError('offline');
  const known = (['not_found', 'forbidden', 'chapter_exists', 'anchor_missing'] as const).find(
    (code) => error.message === code,
  );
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

type PendingChapterDelete = Extract<OutboxItem, { kind: 'chapter_delete' }>;

/** Убирает из очереди удаление возвращаемой главы и отдаёт его: в нём может лежать неотправленный текст. */
async function takePendingChapterDelete(chapterId: string): Promise<PendingChapterDelete | null> {
  const pending = await getOutboxItem(offlineChapters.key(chapterId));
  if (pending?.kind !== 'chapter_delete') return null;
  await removeOutboxItem(pending.id);
  return pending;
}

/**
 * Текст, который удаление не успело дослать, уходит обычной правкой главы: вернувшейся — в неё,
 * не вернувшейся — в свободную сцену. Только после RPC: отправка из очереди стартует сразу
 * и не застала бы главу.
 */
async function requeueUnsentText(item: PendingChapterDelete | null): Promise<void> {
  if (!item) return;
  const { id, entityId, bookId, queuedAt, unsent, unsentCreate } = item;
  const base = { id, kind: 'chapter_update' as const, entityId, bookId, queuedAt };
  if (unsent && !unsent.delivered) {
    const { patch, baseUpdatedAt, baseContent, sentContent } = unsent;
    await upsertOutboxItem({ ...base, patch, baseUpdatedAt, baseContent, sentContent });
  } else if (unsentCreate) {
    const { content, synopsis } = unsentCreate;
    // Заведомо старая отметка: чужой текст на сервере сначала сохранится версией.
    await upsertOutboxItem({ ...base, patch: { content, synopsis }, baseUpdatedAt: new Date(0).toISOString() });
  }
}

export async function restoreDeletedChapter(
  client: QueryClient,
  bookId: string,
  id: string,
  position?: number,
  options?: { requireAnchor?: boolean; chapterId?: string },
): Promise<void> {
  // Если главу удаляли офлайн, а ответ DELETE потерялся, в outbox мог остаться chapter_delete:
  // убираем его ДО RPC (глава уже в корзине на сервере), чтобы фоновый offlineSync не успел
  // повторно удалить только что возвращённую главу, пока запрос восстановления в полёте.
  const pending = options?.chapterId ? await takePendingChapterDelete(options.chapterId) : null;
  const args: { p_id: string; p_position?: number | null; p_require_anchor?: boolean } = { p_id: id };
  if (position !== undefined) args.p_position = position;
  else if (options?.requireAnchor) {
    args.p_position = null;
    args.p_require_anchor = true;
  }
  const { data: chapterId, error } = await supabase.rpc('restore_deleted_chapter', args);
  await requeueUnsentText(pending);
  if (error) {
    void client.invalidateQueries({ queryKey: QUERY_KEYS.deletedChapters(bookId) });
    void client.invalidateQueries({ queryKey: QUERY_KEYS.chapters(bookId) });
    throw toTrashError(error);
  }
  if (!options?.chapterId || options.chapterId !== chapterId) {
    await requeueUnsentText(await takePendingChapterDelete(chapterId));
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
