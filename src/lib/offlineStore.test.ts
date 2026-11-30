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
  detachOutboxNotesFromChapter,
  draftOutboxKey,
  ensureOfflineStoreOwner,
  getBookOfflineStats,
  getCachedChapterContent,
  getOutboxItem,
  listCachedChaptersForBook,
  listOutboxItems,
  noteOutboxKey,
  putCachedChapterContent,
  putCachedChapterContentsBulk,
  queueOfflineDelete,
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

  it('схлопывает create + update в один create и аннулирует create + delete', async () => {
    const chKey = chapterOutboxKey('new-ch-1');
    await upsertOutboxItem({
      id: chKey,
      kind: 'chapter_create',
      entityId: 'new-ch-1',
      bookId: 'book-1',
      payload: { id: 'new-ch-1', title: 'Глава 3', position: 2, content: '', words: 0, status: 'draft', synopsis: '' },
      queuedAt: 100,
    });
    await upsertOutboxItem({
      id: chKey,
      kind: 'chapter_update',
      entityId: 'new-ch-1',
      bookId: 'book-1',
      patch: { content: '<p>Текст новой главы</p>', words: 3, title: 'Глава 3. Финал' },
      baseUpdatedAt: 'local',
      queuedAt: 200,
    });

    const merged = await getOutboxItem(chKey);
    expect(merged?.kind).toBe('chapter_create');
    if (merged?.kind === 'chapter_create') {
      expect(merged.payload.title).toBe('Глава 3. Финал');
      expect(merged.payload.content).toBe('<p>Текст новой главы</p>');
      expect(merged.payload.words).toBe(3);
    }

    // Удаление офлайн-созданной главы аннулирует её из outbox (на сервер ничего не идёт)
    await queueOfflineDelete({
      id: chKey,
      kind: 'chapter_delete',
      entityId: 'new-ch-1',
      bookId: 'book-1',
      queuedAt: 300,
    });
    expect(await getOutboxItem(chKey)).toBeNull();

    // Удаление серверной заметки/сцены кладётся как *_delete
    const nKey = noteOutboxKey('server-note-1');
    await queueOfflineDelete({
      id: nKey,
      kind: 'note_delete',
      entityId: 'server-note-1',
      bookId: 'book-1',
      queuedAt: 400,
    });
    expect((await getOutboxItem(nKey))?.kind).toBe('note_delete');

    // Схлопывание draft_create + draft_update
    const dKey = draftOutboxKey('new-draft-1');
    await upsertOutboxItem({
      id: dKey,
      kind: 'draft_create',
      entityId: 'new-draft-1',
      bookId: 'book-1',
      payload: { id: 'new-draft-1', title: 'Сцена 1', content: '', words: 0, position: 0 },
      queuedAt: 500,
    });
    await upsertOutboxItem({
      id: dKey,
      kind: 'draft_update',
      entityId: 'new-draft-1',
      bookId: 'book-1',
      patch: { content: '<p>Диалог</p>', words: 1 },
      baseUpdatedAt: null,
      queuedAt: 600,
    });
    const mergedDraft = await getOutboxItem(dKey);
    expect(mergedDraft?.kind).toBe('draft_create');
    if (mergedDraft?.kind === 'draft_create') {
      expect(mergedDraft.payload.content).toBe('<p>Диалог</p>');
    }
  });

  it('getBookOfflineStats считает количество глав и примерный размер кэша', async () => {
    await putCachedChapterContentsBulk([
      { id: 's1', bookId: 'book-stats', content: '<p>Привет</p>', updatedAt: 'v1', cachedAt: 10 },
      { id: 's2', bookId: 'book-stats', content: '<p>Мир</p>', updatedAt: 'v1', cachedAt: 11 },
    ]);
    const stats = await getBookOfflineStats('book-stats');
    expect(stats.cachedChapters).toBe(2);
    expect(stats.totalBytes).toBe(('<p>Привет</p>'.length + '<p>Мир</p>'.length) * 2);
    // С фильтром актуальных ID игнорирует удалённые главы
    const filtered = await getBookOfflineStats('book-stats', new Set(['s1']));
    expect(filtered.cachedChapters).toBe(1);
    expect(filtered.totalBytes).toBe('<p>Привет</p>'.length * 2);
  });

  it('tombstone *_delete не перезаписывается запоздалым *_update, а detachOutboxNotesFromChapter обнуляет FK', async () => {
    const chKey = chapterOutboxKey('del-ch');
    await queueOfflineDelete({
      id: chKey,
      kind: 'chapter_delete',
      entityId: 'del-ch',
      bookId: 'book-1',
      queuedAt: 10,
    });
    await upsertOutboxItem({
      id: chKey,
      kind: 'chapter_update',
      entityId: 'del-ch',
      bookId: 'book-1',
      patch: { content: '<p>Запоздалый автосейв</p>' },
      baseUpdatedAt: 'v1',
      queuedAt: 20,
    });
    expect((await getOutboxItem(chKey))?.kind).toBe('chapter_delete');

    const nKey = noteOutboxKey('note-on-deleted-ch');
    await upsertOutboxItem({
      id: nKey,
      kind: 'note_create',
      entityId: 'note-on-deleted-ch',
      bookId: 'book-1',
      payload: {
        id: 'note-on-deleted-ch',
        kind: 'todo',
        text: 'Заметка к главе',
        position: 0,
        custom_label: null,
        custom_color: null,
        chapter_id: 'del-ch',
      },
      queuedAt: 30,
    });
    await detachOutboxNotesFromChapter('book-1', 'del-ch');
    const detached = await getOutboxItem(nKey);
    expect(detached?.kind).toBe('note_create');
    if (detached?.kind === 'note_create') {
      expect(detached.payload.chapter_id).toBeNull();
    }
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
