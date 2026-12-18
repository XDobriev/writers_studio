import type { QueryClient } from '@tanstack/react-query';
import { invalidateBookStats, QUERY_KEYS } from './queries';
import type { Chapter, ChapterMeta } from './chapters';
import type { Character, CharacterPatch } from './characters';
import type { ChapterMemberRow, MatchableCharacter } from './crossrefs';
import type { PovEntry } from './pov';
import type { Note } from './notes';
import type { TimelineEvent } from './timeline';
import { clearDraft } from './chapterDrafts';
import {
  deleteCachedChapterContent,
  detachOutboxNotesFromChapter,
  detachOutboxTimelineFromChapter,
  dismissOfflineConflictByChapter,
} from './offlineStore';
import { offlineChapters } from './offlineEntities';

export const lastChapterStorageKey = (bookId: string) => `lastChapter_${bookId}`;

export function clearStoredLastChapterIfMatches(bookId: string, chapterId: string): void {
  try {
    const key = lastChapterStorageKey(bookId);
    if (localStorage.getItem(key) === chapterId) {
      localStorage.removeItem(key);
    }
  } catch {
    // localStorage может быть недоступен в ограниченной среде
  }
}

// Загрузка списка, начатая до создания, ответила бы без новой главы и затёрла её:
// редактор не нашёл бы главу из URL и открыл первую главу книги. Поэтому сначала
// отменяем её, а если списка ещё не было — перезапрашиваем его целиком.
export async function createChapterWithCache(
  queryClient: QueryClient,
  bookId: string,
  created: Chapter,
): Promise<void> {
  const key = QUERY_KEYS.chapters(bookId);
  await queryClient.cancelQueries({ queryKey: key });
  const hadList = queryClient.getQueryData<ChapterMeta[]>(key) !== undefined;
  const { content: _, ...createdMeta } = created;
  queryClient.setQueryData<ChapterMeta[]>(key, (prev) => [
    ...(prev ?? []).filter((c) => c.id !== createdMeta.id),
    createdMeta,
  ]);
  if (!hadList) invalidateChaptersCache(queryClient, bookId);
}

export function removeChapterFromCache(
  queryClient: QueryClient,
  bookId: string,
  chapterId: string,
): void {
  queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId), (prev) =>
    prev ? prev.filter((c) => c.id !== chapterId) : prev,
  );
  queryClient.removeQueries({ queryKey: QUERY_KEYS.chapterContent(chapterId) });
  queryClient.removeQueries({ queryKey: QUERY_KEYS.chapterVersions(chapterId) });
  queryClient.removeQueries({ queryKey: QUERY_KEYS.chapterMembers(chapterId) });
}

// В БД удаление главы обнуляет chapter_id у событий и заметок, каскадом удаляет
// связи с персонажами и пересчитывает слова книги и writing_snapshots —
// освежаем всё это в кэше только после подтверждённого удаления.
export function invalidateAfterChapterDelete(
  queryClient: QueryClient,
  bookId: string,
): void {
  void invalidateBookStats(queryClient, bookId);
  for (const key of [
    QUERY_KEYS.timelineEvents(bookId),
    QUERY_KEYS.notes(bookId),
    QUERY_KEYS.chapterPovMap(bookId),
    QUERY_KEYS.chapterTexts(bookId),
    QUERY_KEYS.deletedChapters(bookId),
    QUERY_KEYS.chapterCharactersAll(),
    QUERY_KEYS.relationshipEvents(bookId),
  ]) {
    void queryClient.invalidateQueries({ queryKey: key });
  }
}

// Всё, что выведено из списка персонажей и живёт под другими ключами:
// поиск, бэклинки, POV-бейджи «Структуры», состав главы в правой панели.
export function invalidateCharacterDerived(queryClient: QueryClient, bookId: string): void {
  void queryClient.invalidateQueries({ queryKey: ['character-search', bookId] });
  void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.matchableCharacters(bookId) });
  void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterPovMap(bookId) });
  void queryClient.invalidateQueries({ queryKey: ['chapter-members'] });
}

// Сразу обновляет поля персонажа в производных кэшах (структура, редактор, поиск),
// чтобы после переименования в них не мелькало старое имя до завершения фонового refetch (B-53).
export function patchCharacterInDerivedCaches(
  queryClient: QueryClient,
  bookId: string,
  characterId: string,
  patch: CharacterPatch,
): void {
  // Только поля, которые эти кэши показывают. Любой `setQueryData` снимает пометку «устарел», поэтому
  // набор в других полях карточки не должен их трогать: иначе глава открылась бы со старыми связями.
  const { name, aliases, role } = patch;
  if (name === undefined && aliases === undefined && role === undefined) return;
  const shown = {
    ...(name !== undefined ? { name } : null),
    ...(aliases !== undefined ? { aliases } : null),
    ...(role !== undefined ? { role } : null),
  };
  if (patch.name !== undefined) {
    const nextName = patch.name;
    queryClient.setQueryData<PovEntry[]>(QUERY_KEYS.chapterPovMap(bookId), (prev) =>
      prev?.map((entry) => (entry.character_id === characterId ? { ...entry, character_name: nextName } : entry)),
    );
  }
  if (patch.name !== undefined || patch.aliases !== undefined) {
    queryClient.setQueryData<MatchableCharacter[]>(QUERY_KEYS.matchableCharacters(bookId), (prev) =>
      prev?.map((item) => (
        item.id === characterId
          ? {
            ...item,
            ...(patch.name !== undefined ? { name: patch.name } : null),
            ...(patch.aliases !== undefined ? { aliases: patch.aliases } : null),
          }
          : item
      )),
    );
  }
  queryClient.setQueriesData<ChapterMemberRow[]>({ queryKey: QUERY_KEYS.chapterMembersAll() }, (prev) =>
    prev?.map((row) => (
      row.character_id === characterId && row.characters
        ? { ...row, characters: { ...row.characters, ...shown } }
        : row
    )),
  );
  queryClient.setQueriesData<Character[]>({ queryKey: ['character-search', bookId] }, (prev) =>
    prev?.map((c) => (c.id === characterId ? { ...c, ...shown } : c)),
  );
}

/**
 * Офлайн-удаление главы: локально повторяет то, что сделает БД после отправки
 * (FK `ON DELETE SET NULL` у заметок и событий хронологии — и в кэше, и в ещё не
 * отправленных записях outbox), убирает локальные следы главы и ставит удаление в очередь.
 * Список глав вызывающий уже обновил через removeChapterFromCache.
 */
export async function queueChapterDeleteOffline(
  queryClient: QueryClient,
  bookId: string,
  chapterId: string,
  seen?: string[],
): Promise<void> {
  clearStoredLastChapterIfMatches(bookId, chapterId);
  clearDraft(chapterId);
  queryClient.setQueryData<Note[]>(QUERY_KEYS.notes(bookId), (prev) =>
    prev ? prev.map((n) => (n.chapter_id === chapterId ? { ...n, chapter_id: null } : n)) : prev,
  );
  queryClient.setQueryData<TimelineEvent[]>(QUERY_KEYS.timelineEvents(bookId), (prev) =>
    prev ? prev.map((e) => (e.chapter_id === chapterId ? { ...e, chapter_id: null } : e)) : prev,
  );
  await detachOutboxNotesFromChapter(bookId, chapterId);
  await detachOutboxTimelineFromChapter(bookId, chapterId);
  await deleteCachedChapterContent(chapterId);
  await dismissOfflineConflictByChapter(chapterId);
  await offlineChapters.queueDelete(bookId, chapterId, seen && { seen });
}

export function invalidateChaptersCache(queryClient: QueryClient, bookId: string): void {
  void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapters(bookId) });
}
