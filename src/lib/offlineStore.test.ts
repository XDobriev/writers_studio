// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const listChaptersContentByIds = vi.fn();
vi.mock('./chapters', async (orig) => ({
  ...(await orig<typeof import('./chapters')>()),
  listChaptersContentByIds: (...args: unknown[]) => listChaptersContentByIds(...args),
}));

import {
  chapterOutboxKey,
  clearOfflineStore,
  deleteCachedChapterContent,
  ensureOfflineStoreOwner,
  getCachedChapterContent,
  getOutboxItem,
  listCachedChaptersForBook,
  listOutboxItems,
  putCachedChapterContent,
  putCachedChapterContentsBulk,
  removeOutboxItem,
  upsertOutboxItem,
} from './offlineStore';
import { preloadBookChaptersOffline } from './offlinePreload';
import { getChapterContentOfflineAware, type ChapterMeta } from './chapters';
import { writeDraft } from './chapterDrafts';

const makeChapter = (id: string, updated_at: string): ChapterMeta => ({
  id,
  book_id: 'book-1',
  user_id: 'user-1',
  title: `Глава ${id}`,
  position: 0,
  synopsis: '',
  words: 100,
  status: 'draft',
  created_at: '2026-01-01T00:00:00Z',
  updated_at,
});

function setOnline(online: boolean): void {
  Object.defineProperty(navigator, 'onLine', {
    value: online,
    configurable: true,
    writable: true,
  });
}

beforeEach(async () => {
  await clearOfflineStore();
  listChaptersContentByIds.mockReset();
  setOnline(true);
});

afterEach(() => {
  setOnline(true);
});

describe('offlineStore', () => {
  it('сохраняет, читает и удаляет кэш глав', async () => {
    await putCachedChapterContent({
      id: 'ch-1',
      bookId: 'book-1',
      content: '<p>Текст</p>',
      updatedAt: 'v1',
      cachedAt: 1000,
    });
    expect(await getCachedChapterContent('ch-1')).toMatchObject({
      id: 'ch-1',
      content: '<p>Текст</p>',
      updatedAt: 'v1',
    });

    await putCachedChapterContentsBulk([
      { id: 'ch-2', bookId: 'book-1', content: '<p>Два</p>', updatedAt: 'v2', cachedAt: 1001 },
      { id: 'ch-3', bookId: 'book-2', content: '<p>Чужая</p>', updatedAt: 'v1', cachedAt: 1002 },
    ]);
    const book1 = await listCachedChaptersForBook('book-1');
    expect(book1.map((c) => c.id).sort()).toEqual(['ch-1', 'ch-2']);

    await deleteCachedChapterContent('ch-1');
    expect(await getCachedChapterContent('ch-1')).toBeNull();
  });

  it('схлопывает повторные правки в outbox, сохраняя исходный baseUpdatedAt', async () => {
    await upsertOutboxItem({
      id: chapterOutboxKey('ch-1'),
      kind: 'chapter_update',
      entityId: 'ch-1',
      bookId: 'book-1',
      patch: { title: 'Новое название' },
      baseUpdatedAt: 'v1',
      queuedAt: 100,
    });
    await upsertOutboxItem({
      id: chapterOutboxKey('ch-1'),
      kind: 'chapter_update',
      entityId: 'ch-1',
      bookId: 'book-1',
      patch: { content: '<p>Офлайн-абзац</p>', words: 1 },
      baseUpdatedAt: 'v2-ignored',
      queuedAt: 200,
    });

    const item = await getOutboxItem(chapterOutboxKey('ch-1'));
    expect(item).not.toBeNull();
    expect(item?.kind).toBe('chapter_update');
    if (item?.kind === 'chapter_update') {
      expect(item.patch).toEqual({
        title: 'Новое название',
        content: '<p>Офлайн-абзац</p>',
        words: 1,
      });
      expect(item.baseUpdatedAt).toBe('v1');
      expect(item.queuedAt).toBe(100);
    }

    await removeOutboxItem(chapterOutboxKey('ch-1'));
    expect(await listOutboxItems('book-1')).toHaveLength(0);
  });

  it('очищает локальный кэш при входе другого пользователя', async () => {
    await ensureOfflineStoreOwner('user-A');
    await putCachedChapterContent({
      id: 'ch-a',
      bookId: 'book-a',
      content: '<p>Секретная рукопись</p>',
      updatedAt: 'v1',
      cachedAt: 100,
    });

    await ensureOfflineStoreOwner('user-B');
    expect(await getCachedChapterContent('ch-a')).toBeNull();
  });

  it('clearOfflineStore очищает и localStorage-черновики as-draft:*', async () => {
    writeDraft('ch-draft-1', '<p>Черновик</p>', 'v1');
    await clearOfflineStore();
    expect(localStorage.getItem('as-draft:ch-draft-1')).toBeNull();
  });
});

describe('preloadBookChaptersOffline', () => {
  it('докачивает только отсутствующие/устаревшие главы и не затирает грязные из outbox', async () => {
    await putCachedChapterContent({
      id: 'c1',
      bookId: 'book-1',
      content: '<p>Свежая</p>',
      updatedAt: 't1',
      cachedAt: 1,
    });
    await putCachedChapterContent({
      id: 'c2',
      bookId: 'book-1',
      content: '<p>Старая</p>',
      updatedAt: 't0',
      cachedAt: 1,
    });
    await upsertOutboxItem({
      id: chapterOutboxKey('c3'),
      kind: 'chapter_update',
      entityId: 'c3',
      bookId: 'book-1',
      patch: { content: '<p>Локальная правка</p>' },
      baseUpdatedAt: 't1',
      queuedAt: 10,
    });

    listChaptersContentByIds.mockResolvedValue([
      { id: 'c2', content: '<p>Обновлённая c2</p>', updated_at: 't2' },
      { id: 'c4', content: '<p>Новая c4</p>', updated_at: 't4' },
    ]);

    const chapters = [
      makeChapter('c1', 't1'), // уже актуальна
      makeChapter('c2', 't2'), // устарела
      makeChapter('c3', 't3'), // в outbox — нельзя перезаписывать!
      makeChapter('c4', 't4'), // отсутствует в кэше
    ];

    const loaded = await preloadBookChaptersOffline('book-1', chapters);
    expect(loaded).toBe(2);
    expect(listChaptersContentByIds).toHaveBeenCalledWith('book-1', ['c2', 'c4']);
    expect((await getCachedChapterContent('c2'))?.content).toBe('<p>Обновлённая c2</p>');
    expect((await getCachedChapterContent('c4'))?.content).toBe('<p>Новая c4</p>');
  });

  it('не делает запросов в офлайне', async () => {
    setOnline(false);
    const loaded = await preloadBookChaptersOffline('book-1', [makeChapter('c1', 't1')]);
    expect(loaded).toBe(0);
    expect(listChaptersContentByIds).not.toHaveBeenCalled();
  });
});

describe('getChapterContentOfflineAware', () => {
  it('в офлайне отдаёт приоритет outbox → IndexedDB → localStorage-черновику', async () => {
    localStorage.clear();
    setOnline(false);

    // 1. Нет нигде → понятная ошибка
    await expect(getChapterContentOfflineAware('missing', 'book-1')).rejects.toThrow(/офлайн/);

    // 2. Есть только localStorage-черновик
    writeDraft('ch-fb', '<p>Из draft</p>', 'v1');
    expect(await getChapterContentOfflineAware('ch-fb', 'book-1')).toEqual({
      id: 'ch-fb',
      content: '<p>Из draft</p>',
    });

    // 3. Появился кэш IndexedDB → перекрывает старый draft
    await putCachedChapterContent({
      id: 'ch-fb',
      bookId: 'book-1',
      content: '<p>Из IndexedDB</p>',
      updatedAt: 'v1',
      cachedAt: 100,
    });
    expect(await getChapterContentOfflineAware('ch-fb', 'book-1')).toEqual({
      id: 'ch-fb',
      content: '<p>Из IndexedDB</p>',
    });

    // 4. Появилась свежая правка в outbox → наивысший приоритет
    await upsertOutboxItem({
      id: chapterOutboxKey('ch-fb'),
      kind: 'chapter_update',
      entityId: 'ch-fb',
      bookId: 'book-1',
      patch: { content: '<p>Из outbox</p>' },
      baseUpdatedAt: 'v1',
      queuedAt: 200,
    });
    expect(await getChapterContentOfflineAware('ch-fb', 'book-1')).toEqual({
      id: 'ch-fb',
      content: '<p>Из outbox</p>',
    });

    // 5. Даже в онлайне, пока глава в outbox, отдаём локальный текст без отката на сервер
    setOnline(true);
    expect(await getChapterContentOfflineAware('ch-fb', 'book-1')).toEqual({
      id: 'ch-fb',
      content: '<p>Из outbox</p>',
    });
  });
});
