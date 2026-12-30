// Глобальная фоновая синхронизация outbox:
// 1. Для книг вне активного редактора (Editor) синхронизирует все операции
//    (главы, сцены, заметки, персонажи, события хронологии, статьи энциклопедии).
// 2. Для заметок, персонажей, хронологии и офлайн-удалений синхронизирует всегда
//    (useChapterAutosave ими не управляет).
// Порядок выполнения соблюдает FK:
// chapter_create → character_create / draft_create → note_create / timeline_create → *_update → *_delete.
// Копии вытесненного другой вкладкой текста (*_copy) идут вместе с *_update, и при открытом
// редакторе тоже: он их не отправляет.

import { useEffect, useRef } from 'react';
import { useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { useAuth } from './auth';
import { isNavigatorOffline, isNetworkFailure, useOnlineStatus } from './useOnlineStatus';
import { deleteChapter, type ChapterMeta } from './chapters';
import {
  errorCode, isBookUnavailable, isGoneOnServer, saveDisplacedChapter, saveDisplacedScene, sendChapterPatch,
  sendDraftPatch, type SendChapterPatchOptions,
} from './chapterSync';
import { clearDraft, keepLostText } from './chapterDrafts';
import { LONG_TEXT_FIELDS, longTextOf } from './longText';
import { trackPlanLimit } from './planLimitRejections';
import { clearStoredLastChapterIfMatches, invalidateAfterChapterDelete, invalidateCharacterDerived } from './chapterMutations';
import type { OfflineEntityName } from './offlineEntities';
import { deleteChapterKeeping, deleteDraftScene, type DraftScene } from './draftScenes';
import { createNote, deleteNote, reorderNotes, updateNote } from './notes';
import { createCharacter, deleteCharacter, updateCharacter, type Character } from './characters';
import { readCharacterNames, syncCharacterAcrossAllChapters } from './crossrefs';
import { captureException } from './monitoring';
import { isServerTimeout } from './errors';
import { createTimelineEvent, deleteTimelineEvent, updateTimelineEvent, type TimelineEvent } from './timeline';
import { createArticle, deleteArticle, updateArticle, type Article } from './encyclopedia';
import { updateLocation, type Location } from './locations';
import { updateConnection } from './connections';
import { QUERY_KEYS } from './queries';
import {
  OFFLINE_OUTBOX_EVENT,
  completeOutboxItem,
  deleteCachedChapterContent,
  isOutboxKeyHeld,
  listOutboxItems,
  markOutboxCreateInFlight,
  markUnsentDelivered,
  putCachedChapterContent,
  unmarkOutboxCreateInFlight,
  watchOfflineWipe,
  type OutboxItem,
} from './offlineStore';

const activeAutosaveBooks = new Map<string, number>();

/**
 * Регистрирует книгу, за синхронизацию которой сейчас отвечает useChapterAutosave. Возвращённая
 * функция отдаёт книгу фоновой очереди и будит её: записи, которые редактор пропускал (и
 * которые остались, потому что запрос не дошёл), она подберёт сразу, а не при следующем событии.
 */
export function registerActiveAutosaveBook(bookId: string): () => void {
  activeAutosaveBooks.set(bookId, (activeAutosaveBooks.get(bookId) ?? 0) + 1);
  return () => {
    const next = (activeAutosaveBooks.get(bookId) ?? 1) - 1;
    if (next > 0) {
      activeAutosaveBooks.set(bookId, next);
      return;
    }
    activeAutosaveBooks.delete(bookId);
    window.dispatchEvent(new CustomEvent(OFFLINE_OUTBOX_EVENT));
  };
}

function isBookOwnedByActiveEditor(bookId: string): boolean {
  return (activeAutosaveBooks.get(bookId) ?? 0) > 0;
}

const SYNC_PRIORITY: Record<OutboxItem['kind'], number> = {
  chapter_create: 1,
  character_create: 2,
  draft_create: 2,
  note_create: 3,
  timeline_create: 3,
  article_create: 3,
  chapter_update: 4,
  draft_update: 4,
  note_update: 4,
  character_update: 4,
  timeline_update: 4,
  article_update: 4,
  location_update: 4,
  connection_update: 4,
  chapter_copy: 4,
  draft_copy: 4,
  note_delete: 5,
  timeline_delete: 5,
  article_delete: 5,
  draft_delete: 5,
  character_delete: 5,
  chapter_delete: 5,
};

function isEditorManagedItem(item: OutboxItem): boolean {
  return (
    item.kind === 'chapter_create'
    || item.kind === 'chapter_update'
    || item.kind === 'draft_create'
    || item.kind === 'draft_update'
  );
}

async function withCreateInFlight<T>(id: string, fn: () => Promise<T>): Promise<T> {
  markOutboxCreateInFlight(id);
  try {
    return await fn();
  } finally {
    unmarkOutboxCreateInFlight(id);
  }
}

/**
 * `sent` — запись завершена (в т.ч. отброшена как безнадёжная); `skip` — оставить до следующего изменения очереди;
 * `retry` — текст на сервере успели изменить, пока он отправлялся: повторить самим, события об этом не будет.
 */
type ReplayOutcome = 'sent' | 'skip' | 'retry';

interface ReplayContext {
  userId: string;
  pendingChapterCreateIds: ReadonlySet<string>;
  queryClient: QueryClient;
}

// Так сервер отвечает, когда книги не стало: нет прав, нет родителя, нет строки.
const NO_BOOK_CODES = ['42501', '23503', 'PGRST116'];

const LOST_SOURCES = {
  note: { table: 'notes', kind: 'note' },
  character: { table: 'characters', kind: 'character' },
  timeline: { table: 'timeline_events', kind: 'event' },
  article: { table: 'encyclopedia_articles', kind: 'article' },
  location: { table: 'locations', kind: 'location' },
} as const;

// Не escapeHtml из export.ts: он потянул бы экспорт в основной бандл.
const textToHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');

/** Длинный текст записи, которую некуда отправить. null — откладывать нечего. */
function lostTextOf(item: OutboxItem, cachedTitle?: string): Parameters<typeof keepLostText>[0] | null {
  const entity = entityOf(item);
  if (entity !== 'note' && entity !== 'character' && entity !== 'timeline' && entity !== 'article' && entity !== 'location') return null;
  const source = 'payload' in item ? item.payload : 'patch' in item ? item.patch : null;
  if (!source) return null;
  const { table, kind } = LOST_SOURCES[entity];
  const fields = Object.entries(longTextOf(table, source)).filter(([, value]) => value.trim());
  if (fields.length === 0) return null;
  const labels: Record<string, string> = LONG_TEXT_FIELDS[table];
  const row = source as { text?: string; name?: string; title?: string };
  return {
    id: item.entityId,
    bookId: item.bookId,
    kind,
    title: entity === 'note'
      ? (row.text ?? '').trim().split('\n')[0].slice(0, 40)
      : (row.name ?? row.title ?? cachedTitle ?? ''),
    // У заметки поле одно, подпись была бы мусором в копии.
    content: fields.map(([field, value]) =>
      `${entity === 'note' ? '' : `<p>${labels[field]}</p>`}<p>${textToHtml(value)}</p>`).join(''),
  };
}

/**
 * Общее правило повторной отправки: «цель исчезла» (FK 23503 для create,
 * PGRST116 для update) при живой сессии значит, что запись больше некуда применить —
 * её убирают из очереди. Без сессии ошибка остаётся ошибкой, и запись ждёт следующего прогона.
 * Сущность, привязанная к главе, сначала пробует отвязаться от удалённой главы
 * (повтор FK `ON DELETE SET NULL`). Возвращает false, если запись отброшена.
 * Книга стала недоступна (отозвали доступ или удалили) — запись отбрасывается,
 * а её длинный текст остаётся на устройстве (LostTextNotice).
 */
async function sendOrDrop(
  item: OutboxItem,
  send: (detachFromChapter: boolean) => Promise<unknown>,
  goneCode: '23503' | 'PGRST116',
  chapterId: string | null,
  /** Имя записи из кэша списка: в правке одного описания его нет. */
  cachedTitle?: () => string | undefined,
): Promise<boolean> {
  const wiped = watchOfflineWipe();
  try {
    await send(false);
    return true;
  } catch (err) {
    // Без .catch: не смогли проверить — запись обязана остаться в очереди.
    // Сцены не сюда: недоступную книгу разбирает sendDraftPatch, а его ошибка значит, что
    // текст на устройство не записался и запись выбрасывать нельзя.
    if (NO_BOOK_CODES.includes(errorCode(err) ?? '') && entityOf(item) !== 'draft'
      && await isBookUnavailable(item.bookId)) {
      const lost = lostTextOf(item, cachedTitle?.());
      if (lost && !wiped()) keepLostText(lost);
      return false;
    }
    if (chapterId && errorCode(err) === '23503') {
      try {
        await send(true);
        return true;
      } catch (retryErr) {
        if (await isGoneOnServer(retryErr, goneCode)) return false;
        throw retryErr;
      }
    }
    if (await isGoneOnServer(err, goneCode)) return false;
    throw err;
  }
}

type ReplayTable = {
  [K in OutboxItem['kind']]: (item: Extract<OutboxItem, { kind: K }>, ctx: ReplayContext) => Promise<ReplayOutcome>;
};

const REPLAY: ReplayTable = {
  async chapter_create(item, { userId }) {
    // Вышли из аккаунта, пока шёл запрос: ответ не должен вернуть текст главы на устройство.
    const wiped = watchOfflineWipe();
    // Книга стала недоступна — sendChapterPatch оставит текст на устройстве.
    const result = await withCreateInFlight(item.id, () => sendChapterPatch({
      id: item.entityId,
      bookId: item.bookId,
      userId,
      patch: {},
      baseUpdatedAt: null,
      queuedCreate: item.payload,
      chapterTitle: () => item.payload.title ?? 'Глава',
    }));
    if (wiped()) return 'sent';
    clearDraft(item.entityId);
    if (result.status === 'saved') {
      await putCachedChapterContent({
        id: item.entityId,
        bookId: item.bookId,
        content: item.payload.content ?? '',
        updatedAt: result.meta.updated_at,
        cachedAt: Date.now(),
      });
    }
    return 'sent';
  },

  async chapter_update(item, { userId, queryClient }) {
    const wiped = watchOfflineWipe();
    const result = await sendChapterPatch({
      id: item.entityId,
      bookId: item.bookId,
      userId,
      patch: item.patch,
      baseUpdatedAt: item.baseUpdatedAt,
      knownServerContent: item.baseContent ?? null,
      sentContent: item.sentContent ?? null,
      isCancelled: wiped,
      chapterTitle: () =>
        queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(item.bookId))
          ?.find((c) => c.id === item.entityId)?.title
        ?? 'Глава',
    });
    if (result.status === 'gone') {
      // Текст уже в свободной сцене или отложен на устройстве: черновик главы больше не нужен.
      if (item.patch.content !== undefined && !wiped()) clearDraft(item.entityId);
      if (result.rescued) void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.draftScenes(item.bookId) });
      return 'sent';
    }
    // Повторная запись после конфликта не отменяется на полпути и может ответить уже после выхода.
    if (wiped()) return 'skip';
    if (result.status !== 'saved') return result.status === 'unsaved' ? 'retry' : 'skip';
    if (item.patch.content !== undefined) {
      clearDraft(item.entityId);
      await putCachedChapterContent({
        id: item.entityId,
        bookId: item.bookId,
        content: item.patch.content,
        updatedAt: result.meta.updated_at,
        cachedAt: Date.now(),
      });
    }
    return 'sent';
  },

  async chapter_copy(item, { userId, pendingChapterCreateIds, queryClient }) {
    // Версии некуда лечь, пока глава не создана на сервере.
    if (pendingChapterCreateIds.has(item.entityId)) return 'skip';
    const { content, title } = item.payload;
    await saveDisplacedChapter({
      id: item.entityId,
      bookId: item.bookId,
      userId,
      content,
      queuedAt: item.queuedAt,
      chapterTitle: queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(item.bookId))
        ?.find((c) => c.id === item.entityId)?.title ?? title ?? 'Глава',
    });
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterVersions(item.entityId) });
    // Главу могли удалить: тогда текст ушёл свободной сценой.
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.draftScenes(item.bookId) });
    return 'sent';
  },

  async draft_copy(item, { userId }) {
    const { content, title, position } = item.payload;
    await saveDisplacedScene({
      id: item.entityId, bookId: item.bookId, userId, content, title: title ?? '', position: position ?? 0,
    });
    return 'sent';
  },

  async chapter_delete(item, { userId, queryClient }) {
    const { unsent, unsentCreate } = item;
    const refreshScenes = () => void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.draftScenes(item.bookId) });
    const send = (options: Pick<SendChapterPatchOptions, 'patch' | 'baseUpdatedAt' | 'knownServerContent' | 'queuedCreate'>) =>
      sendChapterPatch({
        id: item.entityId,
        bookId: item.bookId,
        userId,
        chapterTitle: () => unsentCreate?.title ?? 'Глава',
        ...options,
      });
    // Сначала создать: иначе триггеру корзины нечего сохранить.
    if (unsentCreate) await send({ patch: {}, baseUpdatedAt: null, queuedCreate: unsentCreate });

    if (item.seen || unsent) {
      const own = [unsent?.patch.content, unsent?.baseContent, unsent?.sentContent, unsentCreate?.content]
        .filter((text): text is string => typeof text === 'string');
      const found = await deleteChapterKeeping(item.entityId, {
        seen: [...(item.seen ?? []), ...own], unsent, onKept: refreshScenes,
        onWritten: () => markUnsentDelivered(item.id),
      });
      // Главу уже удалили в другом месте: неотправленное спасается, как при обычной правке.
      if (!found && unsent && !unsent.delivered) {
        const result = await send({
          patch: unsent.patch, baseUpdatedAt: unsent.baseUpdatedAt, knownServerContent: unsent.baseContent ?? null,
        });
        if (result.status === 'gone' && result.rescued) refreshScenes();
      }
    } else await deleteChapter(item.entityId);
    invalidateAfterChapterDelete(queryClient, item.bookId);
    clearStoredLastChapterIfMatches(item.bookId, item.entityId);
    clearDraft(item.entityId);
    await deleteCachedChapterContent(item.entityId);
    return 'sent';
  },

  async draft_create(item, { userId }) {
    await sendOrDrop(item,
      () => withCreateInFlight(item.id, () => sendDraftPatch({
        id: item.entityId, bookId: item.bookId, userId, patch: {}, queuedCreate: item.payload,
      })),
      '23503',
      null,
    );
    return 'sent';
  },
  async draft_update(item, { userId, queryClient }) {
    let outcome: ReplayOutcome = 'sent';
    await sendOrDrop(item,
      async () => {
        const result = await sendDraftPatch({
          id: item.entityId,
          bookId: item.bookId,
          userId,
          patch: item.patch,
          baseUpdatedAt: item.baseUpdatedAt,
          knownServerContent: item.baseContent ?? null,
          sentContent: item.sentContent ?? null,
          title: queryClient.getQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(item.bookId))
            ?.find((d) => d.id === item.entityId)?.title,
        });
        if (result.status === 'unsaved') outcome = 'retry';
      },
      'PGRST116',
      null,
    );
    return outcome;
  },
  async draft_delete(item, { userId }) {
    await deleteDraftScene(item.entityId, item.seen && userId ? { seen: item.seen, userId } : undefined);
    return 'sent';
  },

  async note_create(item, { userId, pendingChapterCreateIds }) {
    const p = item.payload;
    // Глава ещё ждёт chapter_create — заметку отправим следующим прогоном.
    if (p.chapter_id && pendingChapterCreateIds.has(p.chapter_id)) return 'skip';
    await sendOrDrop(item, (detach) => withCreateInFlight(item.id, () =>
      createNote(
        item.bookId,
        p.kind,
        p.text,
        p.custom_label ?? undefined,
        p.custom_color ?? undefined,
        detach ? undefined : (p.chapter_id ?? undefined),
        { id: p.id, userId, position: p.position },
      ),
    ), '23503', p.chapter_id);
    return 'sent';
  },
  async note_update(item) {
    const p = item.patch;
    await sendOrDrop(item, async () => {
      // Записи старых версий несут вид и текст целиком; перестановка приходит только с position.
      if (p.kind !== undefined && p.text !== undefined) {
        await updateNote(item.entityId, p.kind, p.text, p.custom_label ?? undefined, p.custom_color ?? undefined, item.seen);
      }
      if (p.position !== undefined) await reorderNotes([{ id: item.entityId, position: p.position }]);
    }, 'PGRST116', null);
    return 'sent';
  },
  async note_delete(item) {
    await deleteNote(item.entityId);
    return 'sent';
  },

  async character_create(item, { userId }) {
    await sendOrDrop(item,
      () => withCreateInFlight(item.id, () => createCharacter(item.bookId, userId, item.payload)),
      '23503',
      null,
    );
    return 'sent';
  },
  async character_update(item, { queryClient }) {
    await sendOrDrop(item, () => updateCharacter(item.entityId, item.patch, item.seen), 'PGRST116', null, () =>
      queryClient.getQueryData<InfiniteData<Character[]>>(QUERY_KEYS.characters(item.bookId))
        ?.pages.flat().find((c) => c.id === item.entityId)?.name);
    return 'sent';
  },
  async character_delete(item) {
    await deleteCharacter(item.entityId);
    return 'sent';
  },

  async timeline_create(item, { userId, pendingChapterCreateIds }) {
    const chapterId = item.payload.chapter_id;
    if (chapterId && pendingChapterCreateIds.has(chapterId)) return 'skip';
    await sendOrDrop(item, (detach) => withCreateInFlight(item.id, () =>
      createTimelineEvent(item.bookId, userId, detach ? { ...item.payload, chapter_id: null } : item.payload),
    ), '23503', chapterId);
    return 'sent';
  },
  async timeline_update(item, { pendingChapterCreateIds, queryClient }) {
    const chapterId = item.patch.chapter_id ?? null;
    if (chapterId && pendingChapterCreateIds.has(chapterId)) return 'skip';
    await sendOrDrop(item,
      (detach) => updateTimelineEvent(item.entityId, detach ? { ...item.patch, chapter_id: null } : item.patch, item.seen),
      'PGRST116',
      chapterId,
      () => queryClient.getQueryData<TimelineEvent[]>(QUERY_KEYS.timelineEvents(item.bookId))
        ?.find((e) => e.id === item.entityId)?.title,
    );
    return 'sent';
  },
  async timeline_delete(item) {
    await deleteTimelineEvent(item.entityId);
    return 'sent';
  },

  async article_create(item, { userId }) {
    await sendOrDrop(item,
      () => withCreateInFlight(item.id, () => createArticle(item.bookId, userId, item.payload)),
      '23503',
      null,
    );
    return 'sent';
  },
  async article_update(item, { queryClient }) {
    await sendOrDrop(item, () => updateArticle(item.entityId, item.patch, item.seen), 'PGRST116', null, () =>
      queryClient.getQueryData<Article[]>(QUERY_KEYS.articles(item.bookId))
        ?.find((a) => a.id === item.entityId)?.title);
    return 'sent';
  },
  async article_delete(item) {
    await deleteArticle(item.entityId);
    return 'sent';
  },

  async location_update(item, { queryClient }) {
    await sendOrDrop(item, () => updateLocation(item.entityId, item.patch, item.seen), 'PGRST116', null, () =>
      queryClient.getQueryData<Location[]>(QUERY_KEYS.locations(item.bookId))
        ?.find((l) => l.id === item.entityId)?.name);
    return 'sent';
  },
  async connection_update(item) {
    await sendOrDrop(item, () => updateConnection(item.entityId, item.patch), 'PGRST116', null);
    return 'sent';
  },
};

/** Что бывает в очереди: офлайн-сущности и то, что переехало из копии при уходе со страницы. */
type SyncedName = OfflineEntityName | 'location' | 'connection';

/** Какие кэши освежить после успешной отправки записей сущности. */
const AFTER_SYNC: Record<SyncedName, (qc: QueryClient, bookId: string) => void> = {
  chapter: (qc, b) => { void qc.invalidateQueries({ queryKey: QUERY_KEYS.chapters(b) }); },
  draft: (qc, b) => { void qc.invalidateQueries({ queryKey: QUERY_KEYS.draftScenes(b) }); },
  note: (qc, b) => { void qc.invalidateQueries({ queryKey: QUERY_KEYS.notes(b) }); },
  character: (qc, b) => {
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.characters(b) });
    invalidateCharacterDerived(qc, b);
  },
  timeline: (qc, b) => { void qc.invalidateQueries({ queryKey: QUERY_KEYS.timelineEvents(b) }); },
  article: (qc, b) => { void qc.invalidateQueries({ queryKey: QUERY_KEYS.articles(b) }); },
  location: (qc, b) => { void qc.invalidateQueries({ queryKey: QUERY_KEYS.locations(b) }); },
  connection: (qc, b) => { void qc.invalidateQueries({ queryKey: QUERY_KEYS.connections(b) }); },
};

const entityOf = (item: OutboxItem) =>
  item.kind.slice(0, item.kind.lastIndexOf('_')) as SyncedName;

/** Запись досылает открытый редактор: для плашки это обычное сохранение, а не офлайн-правка. */
export function isSentByOpenEditor(item: OutboxItem): boolean {
  return isEditorManagedItem(item) && isBookOwnedByActiveEditor(item.bookId);
}

/**
 * Отправляет одну запись outbox. Возвращает сущность, кэши которой надо освежить,
 * или null, если запись осталась в очереди ('retry' — и её пора повторить). Ошибка сети или сервера пробрасывается.
 */
export async function replayOutboxItem(item: OutboxItem, ctx: ReplayContext): Promise<SyncedName | 'retry' | null> {
  if (isSentByOpenEditor(item)) return null;
  if (isOutboxKeyHeld(item.id)) return null;
  const replay = REPLAY[item.kind] as (it: OutboxItem, c: ReplayContext) => Promise<ReplayOutcome>;
  const resyncMentions = await prepareMentionsResync(item, ctx);
  const outcome = await replay(item, ctx);
  if (outcome !== 'sent') return outcome === 'retry' ? 'retry' : null;
  await completeOutboxItem(item);
  await resyncMentions?.();
  return entityOf(item);
}

/**
 * Связи глав с персонажем после записи из очереди (B-43). Онлайн их пересчитывает
 * `useCharacterMutations` сразу после записи, а запись из очереди уходит мимо него: без этого
 * связи и «общие части» тёзок оставались прежними до следующего сохранения главы.
 *
 * Прежнее имя нужно, чтобы найти тех, у кого из-за правки изменился шаблон поиска (тёзки),
 * поэтому до отправки оно читается с сервера. Возвращает шаг «после отправки» или null, если
 * связи не затронуты. Сбой пересчёта запись не возвращает: правка уже на сервере, а
 * повторная отправка могла бы создать лишнюю копию текста; связи самоисцеляются при следующем
 * сохранении главы или правке персонажа.
 */
async function prepareMentionsResync(item: OutboxItem, { queryClient }: ReplayContext): Promise<(() => Promise<void>) | null> {
  let previous: Pick<Character, 'name' | 'aliases'> | null = null;
  if (item.kind === 'character_create') {
    // Как онлайн: пустая карточка, потом имя.
    if (!item.payload.name && !item.payload.aliases?.length) return null;
    previous = { name: '', aliases: [] };
  } else if (item.kind === 'character_update') {
    if (item.patch.name === undefined && item.patch.aliases === undefined) return null;
    previous = await readNamesOrNull(item.entityId);
  } else if (item.kind === 'character_delete') {
    previous = await readNamesOrNull(item.entityId);
    // Пустой черновик ни с кем не делил имя — пересчитывать нечего.
    if (previous && !previous.name && previous.aliases.length === 0) return null;
  }
  if (!previous) return null;

  const { bookId, entityId } = item;
  const names = previous;
  return async () => {
    try {
      await syncCharacterAcrossAllChapters(bookId, entityId, names);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterCharactersAll() }),
        queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterMembersAll() }),
      ]);
    } catch (e) {
      captureException(e);
    }
  };
}

/** Не прочиталось (сеть, права) — пересчёт пропускаем: отправка сама разберётся с ошибкой. */
async function readNamesOrNull(characterId: string): Promise<Pick<Character, 'name' | 'aliases'> | null> {
  try {
    return await readCharacterNames(characterId);
  } catch {
    return null;
  }
}

/** Пауза перед повтором, если сервер не успел ответить, запись опередили или запрос упал из-за сети, а события `online` не будет (navigator.onLine и так true). */
export const NETWORK_RETRY_MIN_MS = 5_000;
const NETWORK_RETRY_MAX_MS = 60_000;

export function useGlobalOfflineSync(): void {
  const { session, isOfflineSession } = useAuth();
  const isOnline = useOnlineStatus();
  const queryClient = useQueryClient();
  const runningRef = useRef(false);

  const userId = session?.user?.id;
  const accessToken = session?.access_token;

  useEffect(() => {
    if (!isOnline || isOfflineSession || !userId || !accessToken) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let rerunPending = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryDelay = NETWORK_RETRY_MIN_MS;

    const scheduleRun = () => {
      if (cancelled) return;
      if (runningRef.current) {
        rerunPending = true;
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void run(); }, 400);
    };

    const run = async () => {
      if (runningRef.current || cancelled) return;
      runningRef.current = true;
      rerunPending = false;
      let retryLater = false;
      let lostRace = false;
      try {
        const rawItems = await listOutboxItems();
        if (rawItems.length === 0) return;

        const items = [...rawItems].sort((a, b) => {
          const pa = SYNC_PRIORITY[a.kind];
          const pb = SYNC_PRIORITY[b.kind];
          return pa !== pb ? pa - pb : a.queuedAt - b.queuedAt;
        });

        const pendingChapterCreateIds = new Set(
          items.filter((it) => it.kind === 'chapter_create').map((it) => it.entityId),
        );

        const dirty = new Map<SyncedName, Set<string>>();
        for (const item of items) {
          if (cancelled || isNavigatorOffline()) break;
          try {
            const entity = await replayOutboxItem(item, { userId, pendingChapterCreateIds, queryClient });
            if (entity === 'retry') { lostRace = true; continue; }
            if (entity) trackPlanLimit(item);
            if (entity === 'chapter' && item.kind === 'chapter_create') {
              pendingChapterCreateIds.delete(item.entityId);
            }
            if (entity && item.bookId) {
              const books = dirty.get(entity) ?? new Set<string>();
              books.add(item.bookId);
              dirty.set(entity, books);
            }
          } catch (err) {
            // Оставляем элемент в outbox — повторим при следующем online / изменении очереди,
            // а при сбое сети или перегруженном сервере — ещё и по таймеру (см. ниже).
            if (isNetworkFailure(err) || isServerTimeout(err)) retryLater = true;
            // Лимит заняли не этой вкладкой: перечитываем список, чтобы автор увидел чем.
            if (trackPlanLimit(item, err) && item.bookId) AFTER_SYNC[entityOf(item)](queryClient, item.bookId);
          }
        }

        for (const [entity, books] of dirty) {
          for (const bId of books) AFTER_SYNC[entity](queryClient, bId);
        }
        if (dirty.has('character')) {
          void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.hasAnyCharacter(userId) });
        }
      } finally {
        runningRef.current = false;
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = null;
        if ((retryLater || lostRace) && !cancelled) {
          // Сервер отвечает, просто запись опередили: первый повтор сразу, дальше с паузами — вдруг он не примет её никогда.
          const atOnce = !retryLater && retryDelay === NETWORK_RETRY_MIN_MS;
          retryTimer = setTimeout(scheduleRun, atOnce ? 0 : retryDelay);
          retryDelay = Math.min(retryDelay * 2, NETWORK_RETRY_MAX_MS);
        } else {
          retryDelay = NETWORK_RETRY_MIN_MS;
        }
        if (rerunPending && !cancelled) {
          rerunPending = false;
          scheduleRun();
        }
      }
    };

    scheduleRun();
    window.addEventListener(OFFLINE_OUTBOX_EVENT, scheduleRun);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
      window.removeEventListener(OFFLINE_OUTBOX_EVENT, scheduleRun);
    };
  }, [isOnline, isOfflineSession, userId, accessToken, queryClient]);
}
