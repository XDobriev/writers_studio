import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('./supabase', () => ({
  supabase: { from: vi.fn(), rpc: vi.fn() },
}));

vi.mock(import('./chapters'), async (importOriginal) => ({
  ...await importOriginal(),
  listChaptersMeta: vi.fn(),
}));

import { QueryClient } from '@tanstack/react-query';
import { QUERY_KEYS, fetchChapterList, invalidateBookStats, isBookScopedKey, keepUnsavedQueriesShort, retryRead, retryRpc, revalidateRestoredCounts, shouldDehydrateAppQuery } from './queries';
import { listChaptersMeta, type ChapterMeta } from './chapters';
import { clearOfflineStore, upsertOutboxItem } from './offlineStore';
import { DbError } from './repository';
import { offlineChapters } from './offlineEntities';

describe('QUERY_KEYS — структура', () => {
  it('books включает userId', () => {
    expect(QUERY_KEYS.books('u1')).toEqual(['books', 'u1']);
  });

  it('profile включает userId', () => {
    expect(QUERY_KEYS.profile('u1')).toEqual(['profile', 'u1']);
  });

  it('book включает bookId', () => {
    expect(QUERY_KEYS.book('b1')).toEqual(['book', 'b1']);
  });

  it('chapters включает bookId', () => {
    expect(QUERY_KEYS.chapters('b1')).toEqual(['chapters', 'b1']);
  });

  it('chapterContent включает chapterId', () => {
    expect(QUERY_KEYS.chapterContent('c1')).toEqual(['chapter-content', 'c1']);
  });

  it('characters включает bookId', () => {
    expect(QUERY_KEYS.characters('b1')).toEqual(['characters', 'b1']);
  });

  it('notes включает bookId', () => {
    expect(QUERY_KEYS.notes('b1')).toEqual(['notes', 'b1']);
  });

  it('relationships включает bookId', () => {
    expect(QUERY_KEYS.relationships('b1')).toEqual(['relationships', 'b1']);
  });

  it('writingSnapshots включает bookId', () => {
    expect(QUERY_KEYS.writingSnapshots('b1')).toEqual(['writing-snapshots', 'b1']);
  });

  it('locations включает bookId', () => {
    expect(QUERY_KEYS.locations('b1')).toEqual(['locations', 'b1']);
  });

  it('timelineEvents включает bookId', () => {
    expect(QUERY_KEYS.timelineEvents('b1')).toEqual(['timeline-events', 'b1']);
  });

  it('connections включает bookId', () => {
    expect(QUERY_KEYS.connections('b1')).toEqual(['connections', 'b1']);
  });

  it('chapterVersions включает chapterId', () => {
    expect(QUERY_KEYS.chapterVersions('c1')).toEqual(['chapter-versions', 'c1']);
  });

  it('chapterCharacters включает characterId', () => {
    expect(QUERY_KEYS.chapterCharacters('ch1')).toEqual(['chapter-characters', 'ch1']);
  });

  it('chapterCharactersAll — фиксированный ключ', () => {
    expect(QUERY_KEYS.chapterCharactersAll()).toEqual(['chapter-characters']);
  });

  it('chapterPovMap включает bookId', () => {
    expect(QUERY_KEYS.chapterPovMap('b1')).toEqual(['chapter-pov-map', 'b1']);
  });

  it('draftScenes включает bookId', () => {
    expect(QUERY_KEYS.draftScenes('b1')).toEqual(['draft-scenes', 'b1']);
  });

  it('registrationOpen — фиксированный ключ', () => {
    expect(QUERY_KEYS.registrationOpen()).toEqual(['registration-open']);
  });

  it('characterSearch включает bookId, query, role', () => {
    expect(QUERY_KEYS.characterSearch('b1', 'Анна', 'protagonist')).toEqual([
      'character-search', 'b1', 'Анна', 'protagonist',
    ]);
  });

  it('chapterTexts и matchableCharacters включают bookId и входят в isBookScopedKey', () => {
    for (const key of [QUERY_KEYS.chapterTexts('b1'), QUERY_KEYS.matchableCharacters('b1')]) {
      expect(isBookScopedKey(key, 'b1')).toBe(true);
      expect(isBookScopedKey(key, 'b2')).toBe(false);
    }
    expect(QUERY_KEYS.chapterTexts('b1')).toEqual(['chapter-texts', 'b1']);
  });

  it('relationshipEvents входит в isBookScopedKey: история отношений удалённой книги не остаётся в кэше', () => {
    expect(QUERY_KEYS.relationshipEvents('b1')).toEqual(['relationship-events', 'b1']);
    expect(isBookScopedKey(QUERY_KEYS.relationshipEvents('b1'), 'b1')).toBe(true);
    expect(isBookScopedKey(QUERY_KEYS.relationshipEvents('b1'), 'b2')).toBe(false);
  });
});

describe('invalidateBookStats', () => {
  it('сбрасывает книгу, все списки книг и график письма, но не трогает чужую книгу', async () => {
    const client = new QueryClient();
    const touched = [QUERY_KEYS.book('b1'), QUERY_KEYS.books('u1'), QUERY_KEYS.writingSnapshots('b1')];
    const untouched = [QUERY_KEYS.book('b2'), QUERY_KEYS.writingSnapshots('b2'), QUERY_KEYS.chapters('b1')];
    for (const key of [...touched, ...untouched]) client.setQueryData(key, []);

    await invalidateBookStats(client, 'b1');

    for (const key of touched) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    for (const key of untouched) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    client.clear();
  });
});

describe('revalidateRestoredCounts — числа слов с диска перепроверяются (B-50)', () => {
  it('списки глав и книги после восстановления кэша считаются устаревшими, даже свежие по времени', async () => {
    const client = new QueryClient();
    const touched = [QUERY_KEYS.chapters('b1'), QUERY_KEYS.book('b1'), QUERY_KEYS.books('u1')];
    const untouched = [QUERY_KEYS.characters('b1'), QUERY_KEYS.writingSnapshots('b1')];
    for (const key of [...touched, ...untouched]) client.setQueryData(key, []);

    await revalidateRestoredCounts(client);

    for (const key of touched) expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    for (const key of untouched) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    // Показать есть что сразу: данные с диска остаются до ответа сервера.
    expect(client.getQueryData(QUERY_KEYS.chapters('b1'))).toEqual([]);
    client.clear();
  });
});

describe('shouldDehydrateAppQuery — исключение тяжёлых ключей из IndexedDB', () => {
  it('не сохраняет chapter-texts, chapter-content, chapter-versions, checkout-payment, book-collaborators и pending-запросы', () => {
    const asQuery = (queryKey: readonly unknown[], status: 'success' | 'pending' = 'success') => ({
      queryKey,
      state: { status, data: [] },
      meta: undefined,
    }) as Parameters<typeof shouldDehydrateAppQuery>[0];

    expect(shouldDehydrateAppQuery(asQuery(QUERY_KEYS.chapterTexts('b1')))).toBe(false);
    expect(shouldDehydrateAppQuery(asQuery(QUERY_KEYS.chapterContent('c1')))).toBe(false);
    expect(shouldDehydrateAppQuery(asQuery(QUERY_KEYS.chapterVersions('c1')))).toBe(false);
    expect(shouldDehydrateAppQuery(asQuery(['checkout-payment', '1']))).toBe(false);
    expect(shouldDehydrateAppQuery(asQuery(QUERY_KEYS.bookCollaborators('b1')))).toBe(false);
    expect(shouldDehydrateAppQuery(asQuery(QUERY_KEYS.characters('b1'), 'pending'))).toBe(false);
    expect(shouldDehydrateAppQuery(asQuery(QUERY_KEYS.characters('b1')))).toBe(true);
  });
});

describe('keepUnsavedQueriesShort — сколько данные живут в памяти', () => {
  it('тексты глав и версии — 5 минут, разделы книги — весь срок офлайн-кэша', () => {
    const week = 7 * 24 * 60 * 60_000;
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: week } } });
    keepUnsavedQueriesShort(client);
    const gcTime = (queryKey: readonly unknown[]) => client.defaultQueryOptions({ queryKey }).gcTime;
    expect(gcTime(QUERY_KEYS.chapterContent('c1'))).toBe(5 * 60_000);
    expect(gcTime(QUERY_KEYS.chapterVersions('c1'))).toBe(5 * 60_000);
    expect(gcTime(QUERY_KEYS.timelineEvents('b1'))).toBe(week);
    expect(gcTime(QUERY_KEYS.chapters('b1'))).toBe(week);
  });
});

describe('повторы запросов', () => {
  const dropped = new DbError('TypeError: Failed to fetch', '', 'chapters');
  const attempts = (retry: typeof retryRead, error: unknown) => [0, 1, 2].filter((count) => retry(count, error)).length;

  it('обрыв связи: чтение уже повторил клиент базы, RPC — нет', () => {
    expect(attempts(retryRead, dropped)).toBe(0);
    expect(attempts(retryRpc, dropped)).toBe(2);
  });

  it('сбой сервера повторяют оба, отказ в доступе и «не найдено» — никто', () => {
    for (const retry of [retryRead, retryRpc]) {
      expect(attempts(retry, new DbError('internal', 'XX000', 'chapters'))).toBe(2);
      expect(attempts(retry, { code: 'PGRST301' })).toBe(0);
      expect(attempts(retry, { code: 'PGRST116' })).toBe(0);
      expect(attempts(retry, { status: 401 })).toBe(0);
    }
  });
});

describe('QUERY_KEYS — детерминированность', () => {
  it('повторный вызов с теми же аргументами даёт равный массив', () => {
    expect(QUERY_KEYS.books('u1')).toEqual(QUERY_KEYS.books('u1'));
    expect(QUERY_KEYS.chapterVersions('c1')).toEqual(QUERY_KEYS.chapterVersions('c1'));
    expect(QUERY_KEYS.chapterPovMap('b1')).toEqual(QUERY_KEYS.chapterPovMap('b1'));
  });

  it('разные id дают разные ключи', () => {
    expect(QUERY_KEYS.book('b1')).not.toEqual(QUERY_KEYS.book('b2'));
    expect(QUERY_KEYS.chapters('b1')).not.toEqual(QUERY_KEYS.chapters('b2'));
  });
});

describe('QUERY_KEYS — отсутствие коллизий', () => {
  // Все book-level ключи с одинаковым id должны различаться первым элементом
  it('book-level ключи не пересекаются', () => {
    const id = 'same-id';
    const prefixes = [
      QUERY_KEYS.book(id),
      QUERY_KEYS.chapters(id),
      QUERY_KEYS.characters(id),
      QUERY_KEYS.notes(id),
      QUERY_KEYS.relationships(id),
      QUERY_KEYS.writingSnapshots(id),
      QUERY_KEYS.locations(id),
      QUERY_KEYS.timelineEvents(id),
      QUERY_KEYS.connections(id),
      QUERY_KEYS.chapterPovMap(id),
      QUERY_KEYS.draftScenes(id),
    ].map((k) => k[0]);

    expect(new Set(prefixes).size).toBe(prefixes.length);
  });

  it('books и book имеют разный prefix', () => {
    expect(QUERY_KEYS.books('x')[0]).not.toBe(QUERY_KEYS.book('x')[0]);
  });

  it('chapterCharacters и chapterCharactersAll — разная длина ключа', () => {
    expect(QUERY_KEYS.chapterCharacters('x').length).toBeGreaterThan(
      QUERY_KEYS.chapterCharactersAll().length,
    );
  });
});

describe('fetchChapterList — главы из очереди создания', () => {
  const server = { id: 'c1', book_id: 'b1', title: 'Глава 1', position: 0 } as ChapterMeta;
  const queueCreate = (id: string) => upsertOutboxItem({
    id: offlineChapters.key(id), kind: 'chapter_create', entityId: id, bookId: 'b1',
    payload: { id, title: 'Новая', content: '<p>x</p>', words: 1, position: 1, synopsis: '', status: 'draft' },
    queuedAt: 1,
  });
  beforeEach(async () => {
    await clearOfflineStore();
    vi.mocked(listChaptersMeta).mockResolvedValue([server]);
  });

  it('глава, ещё не созданная на сервере, остаётся в списке и без текста', async () => {
    await queueCreate('new');
    const list = await fetchChapterList('b1');
    expect(list.map((c) => c.id)).toEqual(['c1', 'new']);
    expect(list[1]).toMatchObject({ title: 'Новая', position: 1, words: 1 });
    expect(list[1]).not.toHaveProperty('content');
  });

  it('глава уже на сервере, а очередь ещё не очищена: без дубля', async () => {
    await queueCreate('c1');
    expect(await fetchChapterList('b1')).toEqual([server]);
  });

  it('из очереди берётся только создание и удаление: чужие правки список не меняют', async () => {
    await queueCreate('new');
    await upsertOutboxItem({
      id: offlineChapters.key('c1'), kind: 'chapter_update', entityId: 'c1', bookId: 'b1',
      patch: { title: 'черновик названия' }, baseUpdatedAt: 'x', queuedAt: 1,
    });
    expect((await fetchChapterList('b1'))[0]).toMatchObject({ id: 'c1', title: 'Глава 1' });
  });

  it('глава с ожидающим удалением в очереди скрывается, даже если сервер её ещё вернул (B-61)', async () => {
    await upsertOutboxItem({
      id: offlineChapters.key('c1'), kind: 'chapter_delete', entityId: 'c1', bookId: 'b1', queuedAt: 1,
    });
    expect(await fetchChapterList('b1')).toEqual([]);
  });

  // Ответ сервера снят до правки, а пришёл после: он затирал название прямо во время набора.
  describe('правки этой вкладки, сделанные до ответа сервера', () => {
    const old = { ...server, updated_at: 'v1', status: 'draft' } as ChapterMeta;
    const setup = (rows: ChapterMeta[]) => {
      const client = new QueryClient();
      client.setQueryData(QUERY_KEYS.chapters('b1'), rows);
      let answer!: (rows: ChapterMeta[]) => void;
      vi.mocked(listChaptersMeta).mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
      return { client, answer: (list: ChapterMeta[]) => answer(list), list: fetchChapterList('b1', client) };
    };
    const asked = () => vi.waitFor(() => expect(listChaptersMeta).toHaveBeenCalled());
    beforeEach(() => { vi.mocked(listChaptersMeta).mockReset(); });

    it('набранное за время запроса остаётся, остальное берётся с сервера', async () => {
      const { client, answer, list } = setup([old]);
      await asked();
      client.setQueryData(QUERY_KEYS.chapters('b1'), [{ ...old, title: 'Ночь у моря' }]);
      answer([{ ...old, status: 'done', updated_at: 'v2' }]);
      expect(await list).toEqual([{ ...old, title: 'Ночь у моря', status: 'done' }]);
    });

    it('набранное до запроса и ещё не отправленное остаётся', async () => {
      await upsertOutboxItem({
        id: offlineChapters.key('c1'), kind: 'chapter_update', entityId: 'c1', bookId: 'b1',
        patch: { title: 'Ночь у моря' }, baseUpdatedAt: 'v1', queuedAt: 1,
      });
      const { answer, list } = setup([{ ...old, title: 'Ночь у моря' }]);
      await asked();
      answer([old]);
      expect((await list)[0].title).toBe('Ночь у моря');
    });

    it('удалённая за время запроса глава не возвращается', async () => {
      const { client, answer, list } = setup([old, { ...old, id: 'c2' }]);
      await asked();
      client.setQueryData(QUERY_KEYS.chapters('b1'), [old]);
      answer([old, { ...old, id: 'c2' }]);
      expect((await list).map((c) => c.id)).toEqual(['c1']);
    });

    it('без правок список целиком с сервера: чужое переименование видно', async () => {
      const { answer, list } = setup([old]);
      await asked();
      answer([{ ...old, title: 'С другого устройства', updated_at: 'v2' }]);
      expect((await list)[0]).toMatchObject({ title: 'С другого устройства', updated_at: 'v2' });
    });
  });
});
