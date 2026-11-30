import { useMemo } from 'react';
import { useQuery, useInfiniteQuery } from '@tanstack/react-query';
import { getBook, listBooks, listWritingSnapshots, getBookContentCounts, listSeries, type BookContentCounts, type Series } from './books';
import { getProfile, getRegistrationOpen, type Profile } from './profiles';
import type { Book } from './supabase';
import { listChaptersMeta, getChapterContentOfflineAware, type ChapterMeta } from './chapters';
import { hasAnyCharacter, listCharactersPage, searchCharactersServer, type Character } from './characters';
import type { CharacterRole } from './characters';
import { listRelationships, type CharacterRelationship } from './relationships';
import { fetchNotes, type Note } from './notes';
import { listLocations, type Location } from './locations';
import { listTimelineEvents, type TimelineEvent } from './timeline';
import { listConnections, type LocationConnection } from './connections';
import { listStamps, type MapStamp } from './mapStamps';
import { listVersions, type ChapterVersionMeta } from './versions';
import { toLocalISODate } from './dates';
import { listChapterCharacters, listChapterMembers, type ChapterCharacterRow, type ChapterMemberRow } from './crossrefs';
import { listBookPovEntries, type PovEntry } from './pov';
import { listDraftScenes, type DraftScene } from './draftScenes';
import { listOutboxItems, useOutboxBookItems, type OutboxItem } from './offlineStore';

const CHARACTERS_PAGE_SIZE = 50;

export const QUERY_KEYS = {
  books: (userId: string) => ['books', userId] as const,
  profile: (userId: string) => ['profile', userId] as const,
  hasAnyCharacter: (userId: string) => ['has-any-character', userId] as const,
  book: (id: string) => ['book', id] as const,
  chapters: (bookId: string) => ['chapters', bookId] as const,
  chapterContent: (id: string) => ['chapter-content', id] as const,
  characters: (bookId: string) => ['characters', bookId] as const,
  matchableCharacters: (bookId: string) => ['characters-match', bookId] as const,
  notes: (bookId: string) => ['notes', bookId] as const,
  relationships: (bookId: string) => ['relationships', bookId] as const,
  writingSnapshots: (bookId: string) => ['writing-snapshots', bookId] as const,
  locations: (bookId: string) => ['locations', bookId] as const,
  timelineEvents: (bookId: string) => ['timeline-events', bookId] as const,
  connections: (bookId: string) => ['connections', bookId] as const,
  stamps: (bookId: string) => ['stamps', bookId] as const,
  chapterVersions: (chapterId: string) => ['chapter-versions', chapterId] as const,
  chapterCharacters: (characterId: string) => ['chapter-characters', characterId] as const,
  chapterCharactersAll: () => ['chapter-characters'] as const,
  chapterMembers: (chapterId: string) => ['chapter-members', chapterId] as const,
  chapterPovMap: (bookId: string) => ['chapter-pov-map', bookId] as const,
  registrationOpen: () => ['registration-open'] as const,
  seriesList: (userId: string) => ['series', userId] as const,
  bookContentCounts: (bookId: string) => ['book-content-counts', bookId] as const,
  draftScenes: (bookId: string) => ['draft-scenes', bookId] as const,
  characterSearch: (bookId: string, query: string, role: string) =>
    ['character-search', bookId, query, role] as const,
};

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

export function useChapters(bookId: string | undefined) {
  return useQuery<ChapterMeta[]>(makeQuery(
    bookId ? QUERY_KEYS.chapters(bookId) : ['chapters', null],
    () => listChaptersMeta(bookId!),
    60_000,
  ));
}

export function useChapterContent(chapterId: string | undefined, bookId?: string) {
  return useQuery<{ id: string; content: string }>({
    ...makeQuery(
      chapterId ? QUERY_KEYS.chapterContent(chapterId) : ['chapter-content', null],
      () => getChapterContentOfflineAware(chapterId!, bookId),
      30_000,
    ),
    // offlineFirst: в офлайне queryFn всё равно выполняется и читает текст главы из IndexedDB.
    networkMode: 'offlineFirst',
  });
}

export function applyCharactersOfflineOverlay(
  bookId: string,
  serverChars: Character[],
  outbox: readonly OutboxItem[],
): Character[] {
  if (outbox.length === 0) return serverChars;

  const deletedIds = new Set<string>();
  const updates = new Map<string, Extract<OutboxItem, { kind: 'character_update' }>['patch']>();
  const creates: Character[] = [];

  for (const item of outbox) {
    if (item.bookId !== bookId) continue;
    if (item.kind === 'character_delete') {
      deletedIds.add(item.entityId);
    } else if (item.kind === 'character_update') {
      updates.set(item.entityId, item.patch);
    } else if (item.kind === 'character_create') {
      const ts = new Date(item.queuedAt).toISOString();
      creates.push({
        id: item.payload.id,
        book_id: bookId,
        user_id: '',
        name: item.payload.name,
        role: item.payload.role,
        position: item.payload.position,
        age: item.payload.age,
        quote: item.payload.quote,
        appearance: item.payload.appearance,
        personality: item.payload.personality,
        interior_life: item.payload.interior_life,
        exterior_life: item.payload.exterior_life,
        gap: item.payload.gap,
        backstory: item.payload.backstory,
        notes: item.payload.notes,
        avatar_url: item.payload.avatar_url,
        aliases: item.payload.aliases,
        created_at: ts,
        updated_at: ts,
      });
    }
  }

  if (deletedIds.size === 0 && updates.size === 0 && creates.length === 0) return serverChars;

  const serverIds = new Set(serverChars.map((c) => c.id));
  const mergedServer = serverChars
    .filter((c) => !deletedIds.has(c.id))
    .map((c) => {
      const p = updates.get(c.id);
      return p ? ({ ...c, ...p } as Character) : c;
    });
  const pendingCreates = creates.filter((c) => !serverIds.has(c.id) && !deletedIds.has(c.id));
  return [...mergedServer, ...pendingCreates];
}

export function useCharacters(bookId: string | undefined) {
  const result = useInfiniteQuery({
    queryKey: bookId ? QUERY_KEYS.characters(bookId) : ['characters', null],
    queryFn: ({ pageParam }: { pageParam: number }) =>
      listCharactersPage(bookId!, pageParam, pageParam + CHARACTERS_PAGE_SIZE - 1),
    initialPageParam: 0,
    getNextPageParam: (lastPage: Character[], allPages: Character[][]) =>
      lastPage.length < CHARACTERS_PAGE_SIZE
        ? undefined
        : allPages.reduce((sum, p) => sum + p.length, 0),
    enabled: !!bookId,
    staleTime: 2 * 60_000,
  });
  const outbox = useOutboxBookItems(bookId);
  const data = useMemo(() => {
    if (!result.data || !bookId) return undefined;
    return applyCharactersOfflineOverlay(bookId, result.data.pages.flat(), outbox);
  }, [result.data, bookId, outbox]);
  return {
    ...result,
    data,
    fetchNextPage: result.fetchNextPage,
    hasNextPage: result.hasNextPage,
    isFetchingNextPage: result.isFetchingNextPage,
  };
}

async function fetchNotesWithOfflineOverlay(bookId: string): Promise<Note[]> {
  const [serverNotes, outbox] = await Promise.all([
    fetchNotes(bookId),
    listOutboxItems(bookId),
  ]);
  if (outbox.length === 0) return serverNotes;

  const deletedIds = new Set<string>();
  const updates = new Map<string, Extract<(typeof outbox)[number], { kind: 'note_update' }>['patch']>();
  const creates: Note[] = [];

  for (const item of outbox) {
    if (item.kind === 'note_delete') {
      deletedIds.add(item.entityId);
    } else if (item.kind === 'note_update') {
      updates.set(item.entityId, item.patch);
    } else if (item.kind === 'note_create') {
      creates.push({
        id: item.payload.id,
        book_id: bookId,
        user_id: '',
        chapter_id: item.payload.chapter_id,
        kind: item.payload.kind,
        text: item.payload.text,
        custom_label: item.payload.custom_label,
        custom_color: item.payload.custom_color,
        position: item.payload.position,
        created_at: new Date(item.queuedAt).toISOString(),
      });
    }
  }

  const serverIds = new Set(serverNotes.map((n) => n.id));
  const mergedServer = serverNotes
    .filter((n) => !deletedIds.has(n.id))
    .map((n) => {
      const p = updates.get(n.id);
      return p ? { ...n, ...p } : n;
    });
  const pendingCreates = creates.filter((n) => !serverIds.has(n.id) && !deletedIds.has(n.id));
  return [...pendingCreates, ...mergedServer];
}

export function useNotes(bookId: string | undefined) {
  // Быстрый reload может восстановить кэш до последней записи persister.
  // Накладываем pending-заметки из outbox, чтобы рефетч при возврате сети их не стирал.
  return useQuery<Note[]>({ ...makeQuery(
    bookId ? QUERY_KEYS.notes(bookId) : ['notes', null],
    () => fetchNotesWithOfflineOverlay(bookId!),
    2 * 60_000,
  ), refetchOnMount: 'always' });
}

export function useRelationships(bookId: string | undefined) {
  return useQuery<CharacterRelationship[]>(makeQuery(
    bookId ? QUERY_KEYS.relationships(bookId) : ['relationships', null],
    () => listRelationships(bookId!),
    2 * 60_000,
  ));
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
  return useQuery<Location[]>(makeQuery(
    bookId ? QUERY_KEYS.locations(bookId) : ['locations', null],
    () => listLocations(bookId!),
    2 * 60_000,
  ));
}

export function applyTimelineOfflineOverlay(
  bookId: string,
  serverEvents: TimelineEvent[],
  outbox: readonly OutboxItem[],
): TimelineEvent[] {
  if (outbox.length === 0) return serverEvents;

  const deletedIds = new Set<string>();
  const updates = new Map<string, Extract<OutboxItem, { kind: 'timeline_update' }>['patch']>();
  const creates: TimelineEvent[] = [];

  for (const item of outbox) {
    if (item.bookId !== bookId) continue;
    if (item.kind === 'timeline_delete') {
      deletedIds.add(item.entityId);
    } else if (item.kind === 'timeline_update') {
      updates.set(item.entityId, item.patch);
    } else if (item.kind === 'timeline_create') {
      const ts = new Date(item.queuedAt).toISOString();
      creates.push({
        id: item.payload.id,
        book_id: bookId,
        user_id: '',
        era: item.payload.era,
        title: item.payload.title,
        description: item.payload.description,
        type: item.payload.type,
        chapter_id: item.payload.chapter_id,
        position: item.payload.position,
        created_at: ts,
        updated_at: ts,
      });
    }
  }

  if (deletedIds.size === 0 && updates.size === 0 && creates.length === 0) return serverEvents;

  const serverIds = new Set(serverEvents.map((e) => e.id));
  const mergedServer = serverEvents
    .filter((e) => !deletedIds.has(e.id))
    .map((e) => {
      const p = updates.get(e.id);
      return p ? ({ ...e, ...p } as TimelineEvent) : e;
    });
  const pendingCreates = creates.filter((e) => !serverIds.has(e.id) && !deletedIds.has(e.id));
  return [...mergedServer, ...pendingCreates].sort((a, b) => a.position - b.position);
}

async function fetchTimelineEventsWithOfflineOverlay(bookId: string): Promise<TimelineEvent[]> {
  const [serverEvents, outbox] = await Promise.all([
    listTimelineEvents(bookId),
    listOutboxItems(bookId),
  ]);
  return applyTimelineOfflineOverlay(bookId, serverEvents, outbox);
}

export function useTimelineEvents(bookId: string | undefined) {
  // Быстрый reload может восстановить кэш до последней записи persister.
  // Накладываем pending-события из outbox и при fetch, и поверх кэша в офлайне.
  const query = useQuery<TimelineEvent[]>({ ...makeQuery(
    bookId ? QUERY_KEYS.timelineEvents(bookId) : ['timeline-events', null],
    () => fetchTimelineEventsWithOfflineOverlay(bookId!),
    2 * 60_000,
  ), refetchOnMount: 'always' });
  const outbox = useOutboxBookItems(bookId);
  const data = useMemo(() => {
    if (!query.data || !bookId) return query.data;
    return applyTimelineOfflineOverlay(bookId, query.data, outbox);
  }, [query.data, bookId, outbox]);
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
  return useQuery<ChapterMemberRow[]>(makeQuery(
    chapterId ? QUERY_KEYS.chapterMembers(chapterId) : ['chapter-members', null],
    () => listChapterMembers(chapterId!),
    30_000,
  ));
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

/** Свободные сцены / черновики книги (F-13). */
export function useDraftScenes(bookId: string | undefined) {
  return useQuery<DraftScene[]>(makeQuery(
    bookId ? QUERY_KEYS.draftScenes(bookId) : ['draft-scenes', null],
    () => listDraftScenes(bookId!),
    60_000,
  ));
}

export function useChapterPovMap(bookId: string | undefined) {
  return useQuery<PovEntry[]>(makeQuery(
    bookId ? QUERY_KEYS.chapterPovMap(bookId) : ['chapter-pov-map', null],
    () => listBookPovEntries(bookId!),
    30_000,
  ));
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
  });
}
