// @vitest-environment jsdom
// Что именно просматривает поиск по книге и что он честно называет непроверенным.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

const listChaptersMeta = vi.fn();
const listChaptersContentByIds = vi.fn();
const listDraftScenes = vi.fn();
const listTimelineEvents = vi.fn();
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
vi.mock('./timeline', async (original) => ({
  ...(await original<typeof import('./timeline')>()),
  listTimelineEvents: (...args: unknown[]) => listTimelineEvents(...args),
}));

import { loadBookCorpus, loadTimelineSources } from './bookSearchSources';
import { registerBookAutosaveBridge } from './bookSearchStore';
import { putCachedChapterContent, upsertOutboxItem } from './offlineStore';
import { writeDraft } from './chapterDrafts';
import { QUERY_KEYS } from './queries';
import { createEntityMutations, plainList } from './offlineMutations';
import type { TimelineEvent } from './timeline';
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
  listTimelineEvents.mockReset().mockResolvedValue([]);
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

describe('loadBookCorpus: точные updatedAt и knownServerContent по источнику', () => {
  it('сохраняет базу для open, outbox, draft, stale copy и ответа сервера', async () => {
    const T3 = '2026-12-03T10:00:00.000Z';
    listChaptersMeta.mockResolvedValue([
      chapter('open', 0, T2),
      chapter('outbox-upd', 1, T2),
      chapter('draft', 2, T1),
      chapter('server', 3, T1),
    ]);
    client.setQueryData(QUERY_KEYS.chapterContent(id('open')), {
      id: id('open'), content: '<p>экран</p>', updatedAt: T1,
    });
    await queue({
      id: `chapter:${id('outbox-upd')}`,
      kind: 'chapter_update',
      entityId: id('outbox-upd'),
      patch: { content: '<p>в очереди</p>' },
      baseUpdatedAt: T1,
      baseContent: '<p>база очереди</p>',
    });
    await queue({
      id: `chapter:${id('outbox-new')}`,
      kind: 'chapter_create',
      entityId: id('outbox-new'),
      payload: { id: id('outbox-new'), title: 'outbox-new', position: 4, content: '<p>новая</p>', words: 1, status: 'draft', synopsis: '' },
    });
    await cache('draft', '<p>копия на сервере</p>', T1);
    writeDraft(id('draft'), '<p>черновик</p>', T1);
    listChaptersContentByIds.mockResolvedValue([
      { id: id('server'), content: '<p>с сервера</p>', updated_at: T3 },
    ]);

    const corpus = await load({ openChapterId: id('open') });
    const byTitle = new Map(corpus.sources.map((s) => [s.title, s]));

    expect(byTitle.get('open')).toMatchObject({ html: '<p>экран</p>', updatedAt: T1 });
    expect(byTitle.get('outbox-upd')).toMatchObject({
      html: '<p>в очереди</p>', updatedAt: T1, knownServerContent: '<p>база очереди</p>',
    });
    expect(byTitle.get('outbox-new')).toMatchObject({
      html: '<p>новая</p>', updatedAt: null, knownServerContent: null,
    });
    expect(byTitle.get('draft')).toMatchObject({
      html: '<p>черновик</p>', updatedAt: T1, knownServerContent: '<p>копия на сервере</p>',
    });
    expect(byTitle.get('server')).toMatchObject({ html: '<p>с сервера</p>', updatedAt: T3 });
  });

  it('офлайн: устаревшая копия и черновик без копии не притворяются свежим chapter.updated_at', async () => {
    online = false;
    client.setQueryData(QUERY_KEYS.chapters(book), [
      chapter('stale', 0, T2),
      chapter('draft-only', 1, T2),
      chapter('stale-with-draft', 2, T2),
      chapter('open-draft', 3, T2),
    ]);
    await cache('stale', '<p>вчерашнее</p>', T1);
    writeDraft(id('draft-only'), '<p>только черновик</p>', null);
    await cache('stale-with-draft', '<p>база</p>', T1);
    writeDraft(id('stale-with-draft'), '<p>правка поверх устаревшей копии</p>', T1);
    await cache('open-draft', '<p>копия открытой</p>', T1);
    client.setQueryData(QUERY_KEYS.chapterContent(id('open-draft')), {
      id: id('open-draft'), content: '<p>открытый черновик</p>', updatedAt: null, fromDraft: true,
    });

    const corpus = await load({ openChapterId: id('open-draft') });
    const byTitle = new Map(corpus.sources.map((s) => [s.title, s]));

    expect(byTitle.get('stale')).toMatchObject({ html: '<p>вчерашнее</p>', updatedAt: T1 });
    expect(byTitle.get('draft-only')).toMatchObject({
      html: '<p>только черновик</p>', updatedAt: null, knownServerContent: null,
    });
    expect(byTitle.get('stale-with-draft')).toMatchObject({
      html: '<p>правка поверх устаревшей копии</p>', updatedAt: T1, knownServerContent: '<p>база</p>',
    });
    expect(byTitle.get('open-draft')).toMatchObject({
      html: '<p>открытый черновик</p>', updatedAt: null, knownServerContent: '<p>копия открытой</p>',
    });
  });

  it('перед чтением сбрасывает активную очередь автосохранения книги', async () => {
    const order: string[] = [];
    const unregister = registerBookAutosaveBridge(book, {
      flush: async () => { order.push('flush'); },
      syncSaved: () => {},
      syncQueued: () => {},
    });
    listChaptersMeta.mockImplementation(async () => {
      order.push('listChaptersMeta');
      return [];
    });
    try {
      await load();
      expect(order).toEqual(['flush', 'listChaptersMeta']);
    } finally {
      unregister();
    }
  });
});

describe('loadTimelineSources', () => {
  const ev = (name: string, position: number, description = '') => ({
    id: id(name), book_id: book, user_id: 'u', era: '', title: name, description,
    type: 'plot' as const, chapter_id: null, position, created_at: T1, updated_at: T1,
  });

  it('онлайн загружает события, кладёт в кэш и накладывает outbox', async () => {
    listTimelineEvents.mockResolvedValue([ev('Событие 1', 0, 'старое')]);
    await queue({
      id: `timeline:${id('Событие 1')}`,
      kind: 'timeline_update',
      entityId: id('Событие 1'),
      patch: { description: 'из очереди' },
    });

    const res = await loadTimelineSources(client, book);

    expect(res.unchecked).toBe(false);
    expect(res.sources).toHaveLength(1);
    expect(res.sources[0].timelineEvent?.description).toBe('из очереди');
    expect(client.getQueryData(QUERY_KEYS.timelineEvents(book))).toHaveLength(1);
  });

  it('правка события, сделанная за время запроса, не затирается ответом сервера', async () => {
    const key = QUERY_KEYS.timelineEvents(book);
    client.setQueryData(key, [ev('Событие', 0, 'старое')]);
    listTimelineEvents.mockImplementation(async () => {
      client.setQueryData(key, [ev('Событие', 0, 'набрано сейчас')]);
      return [ev('Событие', 0, 'старое')];
    });

    const res = await loadTimelineSources(client, book);

    expect(res.sources[0].timelineEvent?.description).toBe('набрано сейчас');
    expect(client.getQueryData<{ description: string }[]>(key)?.[0].description).toBe('набрано сейчас');
  });

  it('правка ушла на сервер до запроса, но ещё не записалась — остаётся здешний текст', async () => {
    const key = QUERY_KEYS.timelineEvents(book);
    client.setQueryData(key, [ev('Событие', 0, 'старое')]);
    listTimelineEvents.mockResolvedValue([ev('Событие', 0, 'старое')]);
    let answer!: (row: TimelineEvent | Error) => void;
    const events = createEntityMutations<TimelineEvent, Partial<TimelineEvent>, never>({
      key: QUERY_KEYS.timelineEvents, cache: plainList(), queue: null, placement: 'append', onError: 'keep',
      remote: { update: () => new Promise((resolve, reject) => { answer = (r) => (r instanceof Error ? reject(r) : resolve(r)); }) },
    });
    const edit = () => events.update({ queryClient: client, bookId: book }, id('Событие'), { description: 'набрано только что' });
    const found = async () => (await loadTimelineSources(client, book)).sources[0].timelineEvent?.description;

    const first = edit();
    expect(await found()).toBe('набрано только что');
    // Сервер правку не принял: дальше показываем то, что на нём лежит на самом деле.
    await vi.waitFor(() => expect(answer).toBeDefined());
    answer(new Error('отказ'));
    await expect(first).rejects.toThrow('отказ');
    expect(await found()).toBe('старое');
  });

  it('офлайн использует кэш с outbox; без кэша помечает unchecked', async () => {
    online = false;
    const empty = await loadTimelineSources(client, book);
    expect(empty).toEqual({ sources: [], unchecked: true, reason: 'offline' });

    client.setQueryData(QUERY_KEYS.timelineEvents(book), [ev('Из кэша', 0)]);
    const cached = await loadTimelineSources(client, book);
    expect(cached.unchecked).toBe(false);
    expect(cached.sources.map((s) => s.title)).toEqual(['Из кэша']);
  });

  it('при ошибке сервера без кэша помечает unchecked с reason=error', async () => {
    listTimelineEvents.mockRejectedValue(new Error('network'));
    const res = await loadTimelineSources(client, book);
    expect(res).toEqual({ sources: [], unchecked: true, reason: 'error' });
  });
});
