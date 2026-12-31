import { useContext, useEffect, useMemo, useState } from 'react';
import {
  defaultShouldDehydrateQuery,
  useQuery,
  useInfiniteQuery,
  useIsRestoring,
  useQueryClient,
  type InfiniteData,
  type Query,
  type QueryClient,
  type QueryKey,
  type QueryPersister,
} from '@tanstack/react-query';
import { getBook, listBooks, listWritingSnapshots, getBookContentCounts, listSeries, type BookContentCounts, type Series } from './books';
import { getProfile, getRegistrationOpen, type Profile } from './profiles';
import type { Book } from './supabase';
import { listChapters, listChaptersMeta, getChapterContentOfflineAware, type Chapter, type ChapterMeta, type ChapterText } from './chapters';
import { hasAnyCharacter, listCharactersPage, searchCharactersServer, type Character } from './characters';
import type { CharacterRole } from './characters';
import { listRelationships, type CharacterRelationship } from './relationships';
import { fetchNotes, type Note } from './notes';
import { listLocations, type Location } from './locations';
import { listTimelineEvents, type TimelineEvent } from './timeline';
import { fetchArticles, type Article } from './encyclopedia';
import { listConnections, type LocationConnection } from './connections';
import { listStamps, type MapStamp } from './mapStamps';
import { listVersions, type ChapterVersionMeta } from './versions';
import { toLocalISODate } from './dates';
import { isNavigatorOffline, isNetworkFailure } from './useOnlineStatus';
import { getBookOwnerIsPaid, listCollaborators, listMyCollaborations, type CollaboratorEntry, type InviteRole } from './collaborators';
import {
  listChapterCharacters,
  listChapterMembers,
  listMatchableCharacters,
  loadChapterTexts,
  type ChapterCharacterRow,
  type ChapterMemberRow,
  type MatchableCharacter,
} from './crossrefs';
import { listBookPovEntries, type PovEntry } from './pov';
import { listDraftScenes, type DraftScene } from './draftScenes';
import { listOutboxWithKeptDeletes, useOutboxBookItems } from './offlineStore';
import { offlineArticles, offlineChapters, offlineCharacters, offlineDrafts, offlineNotes, offlineTimeline } from './offlineEntities';
import { DemoCastContext } from './demoCast';
import { keepLocalEdits, readKeepingEdits } from './cacheMerge';
import { editsBeingSent } from './offlineMutations';

const CHARACTERS_PAGE_SIZE = 50;

export const QUERY_KEYS = {
  books: (userId: string) => ['books', userId] as const,
  /** Префикс всех списков книг (по любому пользователю). */
  booksAll: () => ['books'] as const,
  profile: (userId: string) => ['profile', userId] as const,
  hasAnyCharacter: (userId: string) => ['has-any-character', userId] as const,
  book: (id: string) => ['book', id] as const,
  chapters: (bookId: string) => ['chapters', bookId] as const,
  chapterContent: (id: string) => ['chapter-content', id] as const,
  chapterTexts: (bookId: string) => ['chapter-texts', bookId] as const,
  imageChapterIds: (bookId: string) => ['image-chapter-ids', bookId] as const,
  deletedChapters: (bookId: string) => ['deleted-chapters', bookId] as const,
  characters: (bookId: string) => ['characters', bookId] as const,
  matchableCharacters: (bookId: string) => ['characters-match', bookId] as const,
  notes: (bookId: string) => ['notes', bookId] as const,
  relationships: (bookId: string) => ['relationships', bookId] as const,
  relationshipEvents: (bookId: string) => ['relationship-events', bookId] as const,
  writingSnapshots: (bookId: string) => ['writing-snapshots', bookId] as const,
  locations: (bookId: string) => ['locations', bookId] as const,
  timelineEvents: (bookId: string) => ['timeline-events', bookId] as const,
  articles: (bookId: string) => ['encyclopedia-articles', bookId] as const,
  connections: (bookId: string) => ['connections', bookId] as const,
  stamps: (bookId: string) => ['stamps', bookId] as const,
  chapterVersions: (chapterId: string) => ['chapter-versions', chapterId] as const,
  coauthorCopies: (bookId: string, userId: string) => ['coauthor-copies', bookId, userId] as const,
  chapterCharacters: (characterId: string) => ['chapter-characters', characterId] as const,
  chapterCharactersAll: () => ['chapter-characters'] as const,
  chapterMembers: (chapterId: string) => ['chapter-members', chapterId, 'v2'] as const,
  chapterMembersAll: () => ['chapter-members'] as const,
  chapterPovMap: (bookId: string) => ['chapter-pov-map', bookId] as const,
  registrationOpen: () => ['registration-open'] as const,
  seriesList: (userId: string) => ['series', userId] as const,
  myCollaborations: (userId: string) => ['my-collaborations', userId] as const,
  bookCollaborators: (bookId: string) => ['book-collaborators', bookId] as const,
  bookOwnerPaid: (bookId: string) => ['book-owner-paid', bookId] as const,
  seriesAll: () => ['series'] as const,
  bookContentCounts: (bookId: string) => ['book-content-counts', bookId] as const,
  draftScenes: (bookId: string) => ['draft-scenes', bookId] as const,
  characterSearch: (bookId: string, query: string, role: string) =>
    ['character-search', bookId, query, role] as const,
};

// Корни ключей, второй элемент которых — id книги. Выводятся из фабрик QUERY_KEYS,
// чтобы не зависеть от позиции id и не расходиться с ключами при их переименовании.
// Новый book-scoped ключ с bookId вторым элементом нужно добавить сюда.
const BOOK_SCOPED_ROOTS: ReadonlySet<unknown> = new Set([
  QUERY_KEYS.book(''),
  QUERY_KEYS.coauthorCopies('', ''),
  QUERY_KEYS.chapters(''),
  QUERY_KEYS.chapterTexts(''),
  QUERY_KEYS.imageChapterIds(''),
  QUERY_KEYS.deletedChapters(''),
  QUERY_KEYS.characters(''),
  QUERY_KEYS.matchableCharacters(''),
  QUERY_KEYS.notes(''),
  QUERY_KEYS.relationships(''),
  QUERY_KEYS.relationshipEvents(''),
  QUERY_KEYS.writingSnapshots(''),
  QUERY_KEYS.locations(''),
  QUERY_KEYS.timelineEvents(''),
  QUERY_KEYS.articles(''),
  QUERY_KEYS.connections(''),
  QUERY_KEYS.stamps(''),
  QUERY_KEYS.chapterPovMap(''),
  QUERY_KEYS.bookContentCounts(''),
  QUERY_KEYS.draftScenes(''),
  QUERY_KEYS.bookCollaborators(''),
  QUERY_KEYS.bookOwnerPaid(''),
  QUERY_KEYS.characterSearch('', '', ''),
].map((key) => key[0]));

/** Относится ли ключ запроса к данным книги `bookId` (для удаления кэша удалённой книги). */
export function isBookScopedKey(key: readonly unknown[], bookId: string): boolean {
  return key[1] === bookId && BOOK_SCOPED_ROOTS.has(key[0]);
}

const NON_PERSISTED_QUERY_ROOTS: ReadonlySet<unknown> = new Set([
  QUERY_KEYS.chapterContent('')[0],
  QUERY_KEYS.chapterTexts('')[0],
  QUERY_KEYS.chapterVersions('')[0],
  'checkout-payment',
  QUERY_KEYS.bookCollaborators('')[0],
]);

/** Повторы для запросов через `supabase.rpc`: это POST, сам клиент базы их не повторяет. */
export function retryRpc(count: number, error: unknown): boolean {
  if (isNavigatorOffline()) return false;
  const { code, status } = (error ?? {}) as { code?: string; status?: number };
  if (code === 'PGRST301' || code === 'PGRST116' || code === 'NOT_FOUND') return false;
  if (status === 401 || status === 406) return false;
  return count < 2;
}

/**
 * Повторы по умолчанию, для чтения таблиц. При обрыве связи клиент базы уже попробовал 4 раза за 7 секунд:
 * повтор поверх него умножал попытки, и вместо причины полминуты висела «Загрузка…».
 */
export function retryRead(count: number, error: unknown): boolean {
  return !isNetworkFailure(error) && retryRpc(count, error);
}

/** Что не сохраняется на диск, живёт в памяти 5 минут: тексты глав тяжёлые, и старый текст не должен всплывать спустя часы. */
export function keepUnsavedQueriesShort(client: QueryClient) {
  for (const root of NON_PERSISTED_QUERY_ROOTS) client.setQueryDefaults([root], { gcTime: 5 * 60_000 });
}

/** Фильтр персиста кэша в IndexedDB: исключает тяжёлые тексты глав, версии и временные проверки. */
export function shouldDehydrateAppQuery(query: Query): boolean {
  return defaultShouldDehydrateQuery(query) && !NON_PERSISTED_QUERY_ROOTS.has(query.queryKey[0]);
}

/**
 * Кэш с устройства пишется с задержкой и может отставать от сервера, но по времени выглядит
 * свежим: после восстановления списки с числом слов перечитываются (B-50).
 */
export function revalidateRestoredCounts(client: QueryClient) {
  const roots = new Set<unknown>([QUERY_KEYS.chapters('')[0], QUERY_KEYS.book('')[0], QUERY_KEYS.books('')[0]]);
  return client.invalidateQueries({ predicate: (query) => roots.has(query.queryKey[0]) });
}

/**
 * Всё, что в кэше зависит от числа слов книги: сама книга, списки книг и график письма.
 * Вызывать, когда слова пересчитал сервер (восстановление версии, вставка и конвертация сцены).
 */
export function invalidateBookStats(client: QueryClient, bookId: string) {
  return Promise.all([
    client.invalidateQueries({ queryKey: QUERY_KEYS.book(bookId) }),
    client.invalidateQueries({ queryKey: QUERY_KEYS.booksAll() }),
    client.invalidateQueries({ queryKey: QUERY_KEYS.writingSnapshots(bookId) }),
  ]);
}

export function invalidateChapterCharacterLinks(client: QueryClient, bookId: string, chapterId?: string) {
  return Promise.all([
    client.invalidateQueries({ queryKey: chapterId ? QUERY_KEYS.chapterMembers(chapterId) : QUERY_KEYS.chapterMembersAll() }),
    client.invalidateQueries({ queryKey: QUERY_KEYS.chapterPovMap(bookId) }),
    client.invalidateQueries({ queryKey: QUERY_KEYS.chapterCharactersAll() }),
  ]);
}

function makeQuery<T>(key: readonly unknown[], fn: () => Promise<T>, staleTime: number) {
  return {
    queryKey: key,
    queryFn: fn,
    enabled: key[key.length - 1] !== null,
    staleTime,
  };
}

export function useBook(id: string | undefined) {
  return useQuery(makeQuery(
    id ? QUERY_KEYS.book(id) : ['book', null],
    () => getBook(id!),
    5 * 60_000,
  ));
}

export function useBookOwnerIsPaid(bookId: string | undefined) {
  return useQuery<boolean | null>({
    ...makeQuery(
      bookId ? QUERY_KEYS.bookOwnerPaid(bookId) : ['book-owner-paid', null],
      () => getBookOwnerIsPaid(bookId!),
      60_000,
    ),
    retry: retryRpc,
  });
}

// Глава, ждущая создания или удаления, есть в очереди: перечитанный список не должен терять
// созданную и возвращать удалённую до завершения фоновой синхронизации (B-61).
// Очередь читается раньше сервера, чтобы глава, отправленная между чтениями, не пропала из обоих.
// `client` — кэш этой вкладки: ответ не затирает название и статус, которые здесь только что правили.
export async function fetchChapterList(bookId: string, client?: QueryClient): Promise<ChapterMeta[]> {
  const cached = () => client?.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId));
  const before = cached();
  const outbox = await listOutboxWithKeptDeletes(bookId, 'chapter_delete');
  const structural = outbox.filter((item) => item.kind === 'chapter_create' || item.kind === 'chapter_delete');
  const unsent = new Map(outbox.flatMap((item) => (item.kind === 'chapter_update' ? [[item.entityId, item.patch] as const] : [])));
  const server = await listChaptersMeta(bookId);
  const rows = keepLocalEdits(before, cached(), server, (id) => unsent.get(id));
  if (structural.length === 0) return rows;
  return offlineChapters.overlay(bookId, rows as Chapter[], structural)
    .map(({ content: _text, ...meta }) => meta);
}

export function useChapters(bookId: string | undefined) {
  const demo = useContext(DemoCastContext);
  const client = useQueryClient();
  const query = useQuery<ChapterMeta[]>({ ...makeQuery(
    bookId ? QUERY_KEYS.chapters(bookId) : ['chapters', null],
    () => fetchChapterList(bookId!, client),
    60_000,
  ), ...(demo ? { enabled: false } : null) });
  const outbox = useOutboxBookItems(demo ? undefined : bookId);
  const data = useMemo(() => {
    if (!query.data || !bookId) return query.data;
    const deleted = new Set(
      outbox.filter((i) => i.bookId === bookId && i.kind === 'chapter_delete').map((i) => i.entityId),
    );
    return deleted.size === 0 ? query.data : query.data.filter((c) => !deleted.has(c.id));
  }, [query.data, bookId, outbox]);
  if (demo) return { ...query, ...DEMO_QUERY_DONE, data: demo.chapters };
  return { ...query, data };
}

export function useChapterContent(chapterId: string | undefined, bookId?: string) {
  const demo = useContext(DemoCastContext);
  const result = useQuery<ChapterText>({
    ...makeQuery(
      chapterId ? QUERY_KEYS.chapterContent(chapterId) : ['chapter-content', null],
      () => getChapterContentOfflineAware(chapterId!, bookId),
      30_000,
    ),
    // offlineFirst: в офлайне queryFn всё равно выполняется и читает текст главы из IndexedDB.
    networkMode: 'offlineFirst',
    ...(demo ? { enabled: false } : null),
  });
  if (!demo) return result;
  return { ...result, ...DEMO_QUERY_DONE, data: { id: chapterId ?? '', content: chapterId ? demo.textOf(chapterId) : '' } };
}

/** В демо запрос выключен, а данные уже есть: статус должен говорить то же самое. */
export const DEMO_QUERY_DONE = { isPending: false, isSuccess: true, status: 'success', error: null } as const;

/**
 * Обёртка всего постраничного запроса (опция `persister`), а не одной страницы. Прежние страницы React Query
 * берёт из снимка, сделанного до запроса, и склеивает уже после `queryFn`: оттуда правку, сделанную
 * за время запроса, не спасти (B-69).
 */
const keepEditsAcrossPages: QueryPersister<Character[], QueryKey, number> = async (load, context, query) => {
  type Pages = InfiniteData<Character[], number>;
  const cached = () => query.state.data as Pages | undefined;
  const before = cached()?.pages.flat();
  const addsPage = Boolean(query.state.fetchMeta?.fetchMore);
  // Типы описывают загрузку одной страницы, а для постраничного запроса сюда приходит сборка всего списка.
  const loaded = await (load as unknown as (ctx: typeof context) => Promise<Pages>)(context);
  const now = cached();
  if (!now) return loaded as unknown as Character[];
  const known = now.pages.length;
  const pages = addsPage
    // Прежние страницы сервер не перечитывал: в кэше они не старее снимка.
    ? [...now.pages, ...loaded.pages.slice(known)]
    : loaded.pages.map((page) => keepLocalEdits(before, now.pages.flat(), page));
  return { ...loaded, pages } as unknown as Character[];
};

export function useCharacters(bookId: string | undefined) {
  // Демо: героев даёт контекст — ни запроса, ни outbox.
  const demo = useContext(DemoCastContext);
  const queryKey: QueryKey = bookId ? QUERY_KEYS.characters(bookId) : ['characters', null];
  const result = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }: { pageParam: number }) =>
      listCharactersPage(bookId!, pageParam, pageParam + CHARACTERS_PAGE_SIZE - 1),
    persister: keepEditsAcrossPages,
    // С `persister` React Query сам переходит на 'offlineFirst': без сети список падал бы с ошибкой, а не ждал её.
    networkMode: 'online',
    initialPageParam: 0,
    getNextPageParam: (lastPage: Character[], allPages: Character[][]) =>
      lastPage.length < CHARACTERS_PAGE_SIZE
        ? undefined
        : allPages.reduce((sum, p) => sum + p.length, 0),
    enabled: !!bookId && !demo,
    staleTime: 2 * 60_000,
  });
  const outbox = useOutboxBookItems(demo ? undefined : bookId);
  const data = useMemo(() => {
    if (demo) return demo.characters;
    if (!result.data || !bookId) return undefined;
    return offlineCharacters.overlay(bookId, result.data.pages.flat(), outbox);
  }, [demo, result.data, bookId, outbox]);
  return {
    ...result,
    ...(demo ? DEMO_QUERY_DONE : null),
    data,
    fetchNextPage: result.fetchNextPage,
    hasNextPage: demo ? false : result.hasNextPage,
    isFetchingNextPage: result.isFetchingNextPage,
  };
}

/**
 * Персонажи всей книги, а не первая страница: для меню выбора и подсчётов.
 * Догружает по странице; после ошибки не долбит сервер, а в офлайне ждёт сети.
 */
export function useAllCharacters(bookId: string | undefined) {
  const query = useCharacters(bookId);
  const { data, hasNextPage, fetchStatus, error, fetchNextPage } = query;
  useEffect(() => {
    if (hasNextPage && fetchStatus === 'idle' && !error) void fetchNextPage();
    // data — чтобы продолжить и тогда, когда страница пришла между рендерами и fetchStatus не менялся
  }, [data, hasNextPage, fetchStatus, error, fetchNextPage]);
  return query;
}

async function fetchNotesWithOfflineOverlay(bookId: string): Promise<Note[]> {
  const outbox = await listOutboxWithKeptDeletes(bookId, 'note_delete');
  return offlineNotes.overlay(bookId, await fetchNotes(bookId), outbox);
}

export function useNotes(bookId: string | undefined) {
  const demo = useContext(DemoCastContext);
  // Быстрый reload может восстановить кэш до последней записи persister.
  // Накладываем pending-заметки из outbox и при fetch, и поверх кэша.
  const client = useQueryClient();
  const query = useQuery<Note[]>({ ...makeQuery(
    bookId ? QUERY_KEYS.notes(bookId) : ['notes', null],
    () => readKeepingEdits(() => client.getQueryData<Note[]>(QUERY_KEYS.notes(bookId!)), () => fetchNotesWithOfflineOverlay(bookId!)),
    2 * 60_000,
  ), refetchOnMount: 'always', ...(demo ? { enabled: false } : null) });
  const outbox = useOutboxBookItems(demo ? undefined : bookId);
  const data = useMemo(() => {
    if (!query.data || !bookId) return query.data;
    return offlineNotes.overlay(bookId, query.data, outbox);
  }, [query.data, bookId, outbox]);
  if (demo) return { ...query, ...DEMO_QUERY_DONE, data: demo.notes };
  return { ...query, data };
}

export function useRelationships(bookId: string | undefined) {
  const demo = useContext(DemoCastContext);
  const result = useQuery<CharacterRelationship[]>({
    ...makeQuery(
      bookId ? QUERY_KEYS.relationships(bookId) : ['relationships', null],
      () => listRelationships(bookId!),
      2 * 60_000,
    ),
    ...(demo ? { enabled: false } : null),
  });
  if (!demo) return result;
  return { ...result, ...DEMO_QUERY_DONE, data: demo.relationships };
}

const WRITING_HISTORY_DAYS = 366;
function getSnapshotsFrom(): string {
  const d = new Date();
  d.setDate(d.getDate() - WRITING_HISTORY_DAYS);
  return toLocalISODate(d);
}

export function useWritingSnapshots(bookId: string | undefined) {
  return useQuery(makeQuery(
    bookId ? QUERY_KEYS.writingSnapshots(bookId) : ['writing-snapshots', null],
    () => listWritingSnapshots(bookId!, getSnapshotsFrom()),
    60_000,
  ));
}

export function useLocations(bookId: string | undefined) {
  const demo = useContext(DemoCastContext);
  const result = useQuery<Location[]>({
    ...makeQuery(
      bookId ? QUERY_KEYS.locations(bookId) : ['locations', null],
      () => listLocations(bookId!),
      2 * 60_000,
    ),
    ...(demo ? { enabled: false } : null),
  });
  if (!demo) return result;
  return { ...result, ...DEMO_QUERY_DONE, data: demo.locations };
}

/** Для страницы и для поиска. Поиск открывают и сразу после правки: она уже ушла на сервер, но могла ещё не записаться. */
export async function readTimelineEvents(client: QueryClient, bookId: string): Promise<TimelineEvent[]> {
  const key = QUERY_KEYS.timelineEvents(bookId);
  const before = client.getQueryData<TimelineEvent[]>(key);
  const beingSent = editsBeingSent(client, key);
  const outbox = await listOutboxWithKeptDeletes(bookId, 'timeline_delete');
  const server = offlineTimeline.overlay(bookId, await listTimelineEvents(bookId), outbox);
  return keepLocalEdits(before, client.getQueryData<TimelineEvent[]>(key), server, beingSent);
}

export function useTimelineEvents(bookId: string | undefined) {
  const demo = useContext(DemoCastContext);
  // Быстрый reload может восстановить кэш до последней записи persister.
  // Накладываем pending-события из outbox и при fetch, и поверх кэша в офлайне.
  const client = useQueryClient();
  const query = useQuery<TimelineEvent[]>({ ...makeQuery(
    bookId ? QUERY_KEYS.timelineEvents(bookId) : ['timeline-events', null],
    () => readTimelineEvents(client, bookId!),
    2 * 60_000,
  ), refetchOnMount: 'always', ...(demo ? { enabled: false } : null) });
  const outbox = useOutboxBookItems(demo ? undefined : bookId);
  const data = useMemo(() => {
    if (!query.data || !bookId) return query.data;
    return offlineTimeline.overlay(bookId, query.data, outbox);
  }, [query.data, bookId, outbox]);
  if (demo) return { ...query, ...DEMO_QUERY_DONE, data: demo.timelineEvents };
  return { ...query, data };
}

async function fetchArticlesWithOfflineOverlay(bookId: string): Promise<Article[]> {
  const outbox = await listOutboxWithKeptDeletes(bookId, 'article_delete');
  return offlineArticles.overlay(bookId, await fetchArticles(bookId), outbox);
}

/** Статьи энциклопедии; неотправленные правки наложены так же, как у хронологии. */
export function useArticles(bookId: string | undefined) {
  const demo = useContext(DemoCastContext);
  const client = useQueryClient();
  const query = useQuery<Article[]>({ ...makeQuery(
    bookId ? QUERY_KEYS.articles(bookId) : ['encyclopedia-articles', null],
    () => readKeepingEdits(() => client.getQueryData<Article[]>(QUERY_KEYS.articles(bookId!)), () => fetchArticlesWithOfflineOverlay(bookId!)),
    2 * 60_000,
  ), refetchOnMount: 'always', ...(demo ? { enabled: false } : null) });
  const outbox = useOutboxBookItems(demo ? undefined : bookId);
  const data = useMemo(() => {
    if (!query.data || !bookId) return query.data;
    return offlineArticles.overlay(bookId, query.data, outbox);
  }, [query.data, bookId, outbox]);
  if (demo) return { ...query, ...DEMO_QUERY_DONE, data: demo.articles };
  return { ...query, data };
}

export function useConnections(bookId: string | undefined) {
  return useQuery<LocationConnection[]>(makeQuery(
    bookId ? QUERY_KEYS.connections(bookId) : ['connections', null],
    () => listConnections(bookId!),
    2 * 60_000,
  ));
}

export function useStamps(bookId: string | undefined) {
  return useQuery<MapStamp[]>(makeQuery(
    bookId ? QUERY_KEYS.stamps(bookId) : ['stamps', null],
    () => listStamps(bookId!),
    30_000,
  ));
}

export function useChapterCharacters(characterId: string | undefined) {
  return useQuery<ChapterCharacterRow[]>(makeQuery(
    characterId ? QUERY_KEYS.chapterCharacters(characterId) : ['chapter-characters', null],
    () => listChapterCharacters(characterId!),
    30_000,
  ));
}

export function useChapterMembers(chapterId: string | undefined) {
  const demo = useContext(DemoCastContext);
  const result = useQuery<ChapterMemberRow[]>({ ...makeQuery(
    chapterId ? QUERY_KEYS.chapterMembers(chapterId) : ['chapter-members', null],
    () => listChapterMembers(chapterId!),
    30_000,
  ), refetchOnMount: 'always', ...(demo ? { enabled: false } : null) });
  if (!demo) return result;
  return { ...result, ...DEMO_QUERY_DONE, data: chapterId ? demo.membersOf(chapterId) : [] };
}

export function useChapterVersions(chapterId: string | undefined) {
  return useQuery<ChapterVersionMeta[]>(makeQuery(
    chapterId ? QUERY_KEYS.chapterVersions(chapterId) : ['chapter-versions', null],
    () => listVersions(chapterId!),
    30_000,
  ));
}

export function useBooks(userId: string | undefined) {
  return useQuery<Book[]>(makeQuery(
    userId ? QUERY_KEYS.books(userId) : ['books', null],
    listBooks,
    2 * 60_000,
  ));
}

/** Книги, куда пользователя пригласили, и его роль в них. Для своих книг пусто — владелец определяется по book.user_id. */
export function useMyCollaborations(userId: string | undefined) {
  return useQuery<Record<string, InviteRole>>(makeQuery(
    userId ? QUERY_KEYS.myCollaborations(userId) : ['my-collaborations', null],
    () => listMyCollaborations(userId!),
    2 * 60_000,
  ));
}

/** Соавторы и ожидающие приглашения; только для владельца (RPC отвечает 42501 остальным). */
export function useBookCollaborators(bookId: string | undefined, enabled = true) {
  return useQuery<CollaboratorEntry[]>({
    ...makeQuery(
      bookId ? QUERY_KEYS.bookCollaborators(bookId) : ['book-collaborators', null],
      () => listCollaborators(bookId!),
      30_000,
    ),
    enabled: enabled && !!bookId,
    retry: retryRpc,
  });
}

export function useProfile(userId: string | undefined) {
  return useQuery<Profile | null>({
    ...makeQuery(
      userId ? QUERY_KEYS.profile(userId) : ['profile', null],
      () => getProfile(userId!),
      10 * 60_000,
    ),
    refetchInterval: ({ state }) => {
      const profile = state.data;
      if (profile?.plan !== 'pro' || !profile.recurring_inv_id || profile.cancel_at_period_end || !profile.plan_expires_at) return false;
      if (profile.renewal_pending) return 30_000;
      // На паузе списания не будет до paused_until: опрашивать нечего.
      if (profile.paused_until && Date.parse(profile.paused_until) > Date.now()) return false;
      const untilExpiry = Date.parse(profile.plan_expires_at) - Date.now();
      return untilExpiry > 0 ? Math.min(Math.max(untilExpiry, 1000), 24 * 60 * 60_000) : 60_000;
    },
  });
}

/** Шаг онбординга «добавить персонажа». `enabled` — чтобы не ходить в БД, когда чеклист скрыт. */
export function useHasAnyCharacter(userId: string | undefined, enabled: boolean) {
  return useQuery<boolean>({
    queryKey: userId ? QUERY_KEYS.hasAnyCharacter(userId) : ['has-any-character', null],
    queryFn: () => hasAnyCharacter(userId!),
    enabled: !!userId && enabled,
    staleTime: 5 * 60_000,
  });
}

export function useRegistrationOpen() {
  return useQuery({
    queryKey: QUERY_KEYS.registrationOpen(),
    queryFn: getRegistrationOpen,
    enabled: true, // Публичный флаг нужен и гостю с отключёнными по умолчанию запросами.
    staleTime: 5 * 60_000,
  });
}

export function useSeries(userId: string | undefined) {
  return useQuery<Series[]>(makeQuery(
    userId ? QUERY_KEYS.seriesList(userId) : ['series', null],
    listSeries,
    5 * 60_000,
  ));
}

/** Счётчики сущностей книги — для чекбоксов переноса в продолжение серии. */
export function useBookContentCounts(bookId: string | undefined) {
  return useQuery<BookContentCounts>(makeQuery(
    bookId ? QUERY_KEYS.bookContentCounts(bookId) : ['book-content-counts', null],
    () => getBookContentCounts(bookId!),
    60_000,
  ));
}

// Неотправленная правка сцены новее серверной: редактор не должен засеяться старым текстом.
// Очередь читается раньше сервера — иначе отправленная между чтениями правка пропала бы из обоих.
export async function fetchDraftScenesWithOfflineOverlay(bookId: string): Promise<DraftScene[]> {
  const outbox = await listOutboxWithKeptDeletes(bookId, 'draft_delete');
  return offlineDrafts.overlay(bookId, await listDraftScenes(bookId), outbox);
}

/**
 * `true`, когда список после открытия перечитан (или читать неоткуда), и дальше не гаснет.
 * Одного `isFetchedAfterMount` мало: он срабатывает и на кэше, восстановленном из браузера.
 */
export function useCheckedOnOpen(
  query: { isFetchedAfterMount: boolean; isFetching: boolean; isPaused: boolean },
  key: string | undefined,
): boolean {
  const isRestoring = useIsRestoring();
  const [checkedKey, setCheckedKey] = useState<string>();
  const settled = !isRestoring && (query.isPaused || (query.isFetchedAfterMount && !query.isFetching));
  if (settled && key !== checkedKey) setCheckedKey(key);
  return settled || (key !== undefined && key === checkedKey);
}

/** Свободные сцены / черновики книги (F-13). */
export function useDraftScenes(bookId: string | undefined) {
  // Список с текстами лежит в сохранённом кэше и отстаёт от набора: при открытии перечитываем.
  const client = useQueryClient();
  const query = useQuery<DraftScene[]>({ ...makeQuery(
    bookId ? QUERY_KEYS.draftScenes(bookId) : ['draft-scenes', null],
    () => readKeepingEdits(() => client.getQueryData<DraftScene[]>(QUERY_KEYS.draftScenes(bookId!)), () => fetchDraftScenesWithOfflineOverlay(bookId!)),
    60_000,
  ), refetchOnMount: 'always' });
  const outbox = useOutboxBookItems(bookId);
  const data = useMemo(() => {
    if (!query.data || !bookId) return query.data;
    return offlineDrafts.overlay(bookId, query.data, outbox);
  }, [query.data, bookId, outbox]);
  return { ...query, data, outbox };
}

/**
 * Можно ли показать лист сцены: список перечитан либо её текст ещё ждёт отправки на устройстве.
 * Такой текст новее серверного, и ждать недоступный сервер незачем (у глав так же).
 * Открытый лист не гаснет, если текст ушёл раньше, чем ответил список.
 */
export function useDraftSheetReady(
  drafts: Pick<ReturnType<typeof useDraftScenes>, 'outbox' | 'isFetchedAfterMount' | 'isFetching' | 'isPaused'>,
  bookId: string | undefined,
  draftId: string | undefined,
): boolean {
  const checked = useCheckedOnOpen(drafts, bookId);
  const [openedId, setOpenedId] = useState<string>();
  const queued = draftId !== undefined && drafts.outbox.some((item) => item.entityId === draftId
    && (item.kind === 'draft_create' || (item.kind === 'draft_update' && item.patch.content !== undefined)));
  if (queued && draftId !== openedId) setOpenedId(draftId);
  return checked || queued || (draftId !== undefined && draftId === openedId);
}

export function useChapterPovMap(bookId: string | undefined) {
  return useQuery<PovEntry[]>({ ...makeQuery(
    bookId ? QUERY_KEYS.chapterPovMap(bookId) : ['chapter-pov-map', null],
    () => listBookPovEntries(bookId!),
    30_000,
  ), refetchOnMount: 'always' });
}

export function useCharacterSearch(
  bookId: string | undefined,
  query: string,
  role: CharacterRole | 'all',
) {
  const isActive = query.trim() !== '' || role !== 'all';
  return useQuery<Character[]>({
    queryKey: bookId && isActive
      ? QUERY_KEYS.characterSearch(bookId, query, role)
      : ['character-search', null],
    queryFn: () => searchCharactersServer(bookId!, query, role),
    enabled: !!bookId && isActive,
    staleTime: 30_000,
    gcTime: 5 * 60_000, // ключ меняется с каждым набранным словом: неделю копить незачем
  });
}

/** Все персонажи книги (лёгкий набор полей) для поиска совпадений и тёзок. */
export function useMatchableCharacters(bookId: string | undefined, enabled = true) {
  return useQuery<MatchableCharacter[]>({
    ...makeQuery(
      bookId ? QUERY_KEYS.matchableCharacters(bookId) : ['characters-match', null],
      () => listMatchableCharacters(bookId!),
      60_000,
    ),
    enabled: !!bookId && enabled,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/** Главы с картинками: экрану экспорта надо заранее знать, что Markdown уйдёт архивом. */
export function useImageChapterIds(bookId: string | undefined, enabled: boolean) {
  return useQuery<string[]>({
    ...makeQuery(
      bookId ? QUERY_KEYS.imageChapterIds(bookId) : ['image-chapter-ids', null],
      async () => {
        const { hasChapterImages } = await import('./export');
        return (await listChapters(bookId!)).filter((c) => hasChapterImages([c])).map((c) => c.id);
      },
      0,
    ),
    enabled: !!bookId && enabled,
  });
}

/** Тексты глав книги для подсказок имён: кэшируются в памяти со staleTime, не сохраняются в IndexedDB. */
export function useChapterTexts(bookId: string | undefined, enabled = true) {
  return useQuery<string[]>({
    ...makeQuery(
      bookId ? QUERY_KEYS.chapterTexts(bookId) : ['chapter-texts', null],
      () => loadChapterTexts(bookId!),
      5 * 60_000,
    ),
    enabled: !!bookId && enabled,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
