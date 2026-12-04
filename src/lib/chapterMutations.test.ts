import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  clearStoredLastChapterIfMatches,
  createChapterWithCache,
  invalidateAfterChapterDelete,
  lastChapterStorageKey,
  removeChapterFromCache,
} from './chapterMutations';
import type { ChapterMeta } from './chapters';
import { QUERY_KEYS } from './queries';

vi.mock('./supabase', () => ({ supabase: {} }));

function makeChapter(id: string): ChapterMeta {
  return {
    id,
    book_id: 'book',
    user_id: 'user',
    title: `Глава ${id}`,
    position: 0,
    synopsis: '',
    words: 100,
    status: 'draft',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

describe('chapterMutations', () => {
  it('removeChapterFromCache оптимистично удаляет главу, контент, версии и участников, не инвалидируя зависимые ключи', () => {
    const client = new QueryClient();
    client.setQueryData(QUERY_KEYS.chapters('book'), [makeChapter('ch-1'), makeChapter('ch-2')]);
    client.setQueryData(QUERY_KEYS.chapterContent('ch-1'), { id: 'ch-1', content: '<p>A</p>' });
    client.setQueryData(QUERY_KEYS.chapterVersions('ch-1'), []);
    client.setQueryData(QUERY_KEYS.chapterMembers('ch-1'), []);
    client.setQueryData(QUERY_KEYS.chapterContent('ch-2'), { id: 'ch-2', content: '<p>B</p>' });
    client.setQueryData(QUERY_KEYS.book('book'), { id: 'book', words: 200 });
    client.setQueryData(QUERY_KEYS.writingSnapshots('book'), [{ date: '2026-11-30', words: 200 }]);
    client.setQueryData(['relationship-events', 'book'], [{ chapter_id: 'ch-1' }]);

    removeChapterFromCache(client, 'book', 'ch-1');

    expect(client.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('book'))?.map((c) => c.id)).toEqual(['ch-2']);
    expect(client.getQueryState(QUERY_KEYS.chapterContent('ch-1'))).toBeUndefined();
    expect(client.getQueryState(QUERY_KEYS.chapterVersions('ch-1'))).toBeUndefined();
    expect(client.getQueryState(QUERY_KEYS.chapterMembers('ch-1'))).toBeUndefined();
    expect(client.getQueryData(QUERY_KEYS.chapterContent('ch-2'))).toEqual({ id: 'ch-2', content: '<p>B</p>' });
    expect(client.getQueryState(QUERY_KEYS.book('book'))?.isInvalidated).toBe(false);
    expect(client.getQueryState(QUERY_KEYS.writingSnapshots('book'))?.isInvalidated).toBe(false);
    expect(client.getQueryState(['relationship-events', 'book'])?.isInvalidated).toBe(false);
    client.clear();
  });

  it('invalidateAfterChapterDelete инвалидирует все зависимые ключи включая writingSnapshots и relationship-events', () => {
    const client = new QueryClient();
    const dependentKeys = [
      QUERY_KEYS.timelineEvents('book'),
      QUERY_KEYS.notes('book'),
      QUERY_KEYS.chapterPovMap('book'),
      QUERY_KEYS.book('book'),
      QUERY_KEYS.books('user-1'),
      QUERY_KEYS.writingSnapshots('book'),
      QUERY_KEYS.chapterCharacters('char-1'),
      ['relationship-events', 'book'] as const,
    ];

    for (const key of dependentKeys) {
      client.setQueryData(key, []);
    }

    invalidateAfterChapterDelete(client, 'book');

    for (const key of dependentKeys) {
      expect(client.getQueryState(key)?.isInvalidated, `key ${JSON.stringify(key)} should be invalidated`).toBe(true);
    }
    client.clear();
  });

  it('clearStoredLastChapterIfMatches удаляет ключ только при совпадении chapterId', () => {
    const store = new Map<string, string>();
    const storageStub = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    };
    vi.stubGlobal('localStorage', storageStub);
    try {
      const key = lastChapterStorageKey('book');
      store.set(key, 'ch-1');
      clearStoredLastChapterIfMatches('book', 'ch-2');
      expect(store.get(key)).toBe('ch-1');

      clearStoredLastChapterIfMatches('book', 'ch-1');
      expect(store.has(key)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // Регрессия: «Новая глава» сразу после открытия страницы. Загрузка списка глав,
  // начатая до создания, отвечала позже и затирала новую главу в кэше — редактор
  // не находил её и открывал первую главу книги, куда и уходил ввод заголовка.
  it('createChapterWithCache: ответ загрузки списка, начатой до создания, не затирает новую главу', async () => {
    const client = new QueryClient();
    const key = QUERY_KEYS.chapters('book');
    let respond: (rows: ChapterMeta[]) => void = () => {};
    const inFlight = client
      .fetchQuery({ queryKey: key, queryFn: () => new Promise<ChapterMeta[]>((r) => { respond = r; }) })
      .catch(() => undefined);

    await createChapterWithCache(client, 'book', { ...makeChapter('new'), content: '' });
    respond([makeChapter('ch-1')]);
    await inFlight;

    expect(client.getQueryData<ChapterMeta[]>(key)?.map((c) => c.id)).toContain('new');
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    client.clear();
  });
});
