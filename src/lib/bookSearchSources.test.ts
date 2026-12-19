// @vitest-environment jsdom
// Что именно просматривает поиск по книге и что он честно называет непроверенным.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

const listChaptersMeta = vi.fn();
const listChaptersContentByIds = vi.fn();
const listDraftScenes = vi.fn();
vi.mock('./supabase', () => ({ supabase: {} }));
vi.mock('./chapters', async (original) => ({
  ...(await original<typeof import('./chapters')>()),
  listChaptersMeta: (...args: unknown[]) => listChaptersMeta(...args),
  listChaptersContentByIds: (...args: unknown[]) => listChaptersContentByIds(...args),
}));
vi.mock('./draftScenes', async (original) => ({
  ...(await original<typeof import('./draftScenes')>()),
  listDraftScenes: (...args: unknown[]) => listDraftScenes(...args),
}));

import { loadBookCorpus } from './bookSearchSources';
import { putCachedChapterContent, upsertOutboxItem } from './offlineStore';
import { writeDraft } from './chapterDrafts';
import { QUERY_KEYS } from './queries';
import type { ChapterMeta } from './chapters';

const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-02T10:00:00.000Z';

let book = '';
let n = 0;
let client: QueryClient;
let online = true;

const id = (name: string) => `${book}-${name}`;
const chapter = (name: string, position: number, updated_at = T1): ChapterMeta => ({
  id: id(name), book_id: book, user_id: 'u', title: name, position, synopsis: '', words: 1,
  status: 'draft', created_at: T1, updated_at,
});
const cache = (name: string, content: string, updatedAt = T1) =>
  putCachedChapterContent({ id: id(name), bookId: book, content, updatedAt, cachedAt: 1 });
const queue = (item: Record<string, unknown>) =>
  upsertOutboxItem({ bookId: book, queuedAt: 1, ...item } as Parameters<typeof upsertOutboxItem>[0]);
const update = (name: string, patch: Record<string, unknown>) =>
  queue({ id: `chapter:${id(name)}`, kind: 'chapter_update', entityId: id(name), patch, baseUpdatedAt: T1 });
const load = (open: { openChapterId?: string; openDraftId?: string } = {}) =>
  loadBookCorpus({ queryClient: client, bookId: book, openChapterId: null, openDraftId: null, ...open });
const texts = (corpus: Awaited<ReturnType<typeof load>>) => corpus.sources.map((s) => [s.title, s.html]);

beforeEach(() => {
  book = `book${++n}`;
  online = true;
  localStorage.clear();
  client = new QueryClient();
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  listChaptersMeta.mockReset().mockResolvedValue([]);
  listChaptersContentByIds.mockReset().mockResolvedValue([]);
  listDraftScenes.mockReset().mockResolvedValue([]);
});
afterEach(() => { vi.restoreAllMocks(); client.clear(); });

describe('loadBookCorpus: главы', () => {
  it('берёт свежий список с сервера и докачивает тексты', async () => {
    client.setQueryData(QUERY_KEYS.chapters(book), [chapter('одна', 0)]);
    listChaptersMeta.mockResolvedValue([chapter('одна', 0), chapter('новая', 1)]);
    listChaptersContentByIds.mockImplementation((_b: string, ids: string[]) =>
      Promise.resolve(ids.map((i) => ({ id: i, content: `<p>${i}</p>`, updated_at: T1 }))));

    const corpus = await load();

    expect(corpus.sources.map((s) => s.title)).toEqual(['одна', 'новая']);
    expect(corpus.uncheckedChapters).toBe(0);
    expect(corpus.listStale).toBe(false);
    // Переход к найденному открывает главу из кэша списка: новая должна там быть.
    expect(client.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(book))).toHaveLength(2);
  });

  it('неотправленная правка из очереди важнее кэша; глава, удалённая в очереди, пропущена', async () => {
    listChaptersMeta.mockResolvedValue([chapter('правленая', 0), chapter('удалённая', 1)]);
    await cache('правленая', '<p>старое</p>');
    await update('правленая', { content: '<p>новое</p>' });
    await queue({ id: `chapter:${id('удалённая')}`, kind: 'chapter_delete', entityId: id('удалённая') });

    expect(texts(await load())).toEqual([['правленая', '<p>новое</p>']]);
  });

  it('локальный черновик, который покажет редактор, важнее копии', async () => {
    listChaptersMeta.mockResolvedValue([chapter('набранная', 0)]);
    await cache('набранная', '<p>записанное</p>');
    writeDraft(id('набранная'), '<p>ещё не записанное</p>', T1);

    expect(texts(await load())).toEqual([['набранная', '<p>ещё не записанное</p>']]);
  });

  it('открытая глава берётся из редактора', async () => {
    listChaptersMeta.mockResolvedValue([chapter('открытая', 0)]);
    await cache('открытая', '<p>на диске</p>');
    client.setQueryData(QUERY_KEYS.chapterContent(id('открытая')), { id: id('открытая'), content: '<p>на экране</p>' });

    expect(texts(await load({ openChapterId: id('открытая') }))).toEqual([['открытая', '<p>на экране</p>']]);
  });

  it('устаревшую копию перечитывает; не вышло — глава не проверена', async () => {
    listChaptersMeta.mockResolvedValue([chapter('изменённая', 0, T2), chapter('целая', 1)]);
    await cache('изменённая', '<p>вчерашнее</p>', T1);
    await cache('целая', '<p>целое</p>');
    listChaptersContentByIds.mockRejectedValue(new Error('Failed to fetch'));

    const corpus = await load();

    expect(texts(corpus)).toEqual([['целая', '<p>целое</p>']]);
    expect(corpus.uncheckedChapters).toBe(1);
    expect(corpus.reason).toBe('error');
  });

  it('докачивает и главу, у которой в очереди только переименование', async () => {
    listChaptersMeta.mockResolvedValue([chapter('переименованная', 0)]);
    await update('переименованная', { title: 'Новое имя' });
    listChaptersContentByIds.mockResolvedValue([{ id: id('переименованная'), content: '<p>текст</p>', updated_at: T1 }]);

    const corpus = await load();

    expect(corpus.sources.map((s) => s.html)).toEqual(['<p>текст</p>']);
    expect(corpus.uncheckedChapters).toBe(0);
  });

  it('без сети годится и устаревшая копия, а глава без копии названа непроверенной', async () => {
    online = false;
    client.setQueryData(QUERY_KEYS.chapters(book), [chapter('старая', 0, T2), chapter('нескачанная', 1)]);
    await cache('старая', '<p>вчерашнее</p>', T1);

    const corpus = await load();

    expect(texts(corpus)).toEqual([['старая', '<p>вчерашнее</p>']]);
    expect(corpus.uncheckedChapters).toBe(1);
    expect(corpus.reason).toBe('offline');
    expect(corpus.listStale).toBe(false);
    expect(listChaptersMeta).not.toHaveBeenCalled();
  });

  it('без сети находит главу, созданную офлайн', async () => {
    online = false;
    client.setQueryData(QUERY_KEYS.chapters(book), []);
    await queue({
      id: `chapter:${id('офлайн')}`, kind: 'chapter_create', entityId: id('офлайн'),
      payload: { id: id('офлайн'), title: 'офлайн', position: 0, content: '<p>из поезда</p>', words: 2, status: 'draft' },
    });

    expect(texts(await load())).toEqual([['офлайн', '<p>из поезда</p>']]);
  });

  it('список не обновился — ищет по известному и говорит об этом', async () => {
    client.setQueryData(QUERY_KEYS.chapters(book), [chapter('известная', 0)]);
    listChaptersMeta.mockRejectedValue(new Error('Failed to fetch'));
    await cache('известная', '<p>текст</p>');

    const corpus = await load();

    expect(corpus.sources).toHaveLength(1);
    expect(corpus.listStale).toBe(true);
  });

  it('списка нет вовсе — это не «в книге пусто»', async () => {
    online = false;
    expect((await load()).listStale).toBe(true);
  });
});

describe('loadBookCorpus: свободные сцены', () => {
  const scene = (name: string, content: string) => ({ id: id(name), book_id: book, title: name, content, position: 0 });

  it('идут после глав', async () => {
    listChaptersMeta.mockResolvedValue([chapter('глава', 0)]);
    await cache('глава', '<p>а</p>');
    listDraftScenes.mockResolvedValue([scene('сцена', '<p>б</p>')]);

    const corpus = await load();

    expect(corpus.sources.map((s) => [s.kind, s.title])).toEqual([['chapter', 'глава'], ['draft', 'сцена']]);
    expect(corpus.draftsUnchecked).toBe(false);
  });

  it('открытую сцену берёт с экрана и не затирает её в кэше ответом сервера', async () => {
    client.setQueryData(QUERY_KEYS.draftScenes(book), [scene('сцена', '<p>на экране</p>')]);
    listDraftScenes.mockResolvedValue([scene('сцена', '<p>на сервере</p>')]);

    const corpus = await load({ openDraftId: id('сцена') });

    expect(texts(corpus)).toEqual([['сцена', '<p>на экране</p>']]);
    expect(client.getQueryData<Array<{ content: string }>>(QUERY_KEYS.draftScenes(book))![0].content).toBe('<p>на экране</p>');
  });

  it('без сети и без сохранённого списка — сцены не проверены', async () => {
    online = false;
    client.setQueryData(QUERY_KEYS.chapters(book), []);
    expect((await load()).draftsUnchecked).toBe(true);
  });
});
