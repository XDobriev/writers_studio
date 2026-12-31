// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const listChaptersContentByIds = vi.fn();
vi.mock('./chapters', async (orig) => ({
  ...(await orig<typeof import('./chapters')>()),
  listChaptersContentByIds: (...args: unknown[]) => listChaptersContentByIds(...args),
}));

import {
  buildOfflineBackupSnapshot,
  clearBookOfflineConflicts,
  clearOfflineStore,
  completeMetaPatch,
  completeOutboxItem,
  deleteCachedChapterContent,
  detachOutboxNotesFromChapter,
  detachOutboxTimelineFromChapter,
  dismissOfflineConflict,
  dismissOfflineConflictByChapter,
  ensureOfflineStoreOwner,
  forgetKeptDelete,
  getBookOfflineStats,
  getCachedChapterContent,
  getOutboxItem,
  hasIndexedDb,
  keepDeleteForNextLaunch,
  keepEditForNextLaunch,
  listCachedChaptersForBook,
  listOfflineConflicts,
  listOutboxItems,
  markDeleteInFlight,
  markOutboxCreateInFlight,
  OFFLINE_OUTBOX_EVENT,
  putCachedChapterContent,
  putCachedChapterContentsBulk,
  queueOfflineDelete,
  recordOfflineConflict,
  removeOutboxItem,
  replaceOutboxItem,
  resetOfflineStoreLaunchForTest,
  unmarkOutboxCreateInFlight,
  upsertOutboxItem,
  type OutboxItem,
} from './offlineStore';
import { offlineChapters, offlineCharacters, offlineDrafts, offlineNotes, offlineTimeline } from './offlineEntities';
import type { Character } from './characters';
import type { TimelineEvent } from './timeline';
import { preloadBookChaptersOffline } from './offlinePreload';
import { getChapterContentOfflineAware, type ChapterMeta } from './chapters';
import { listDraftsAside, writeDraft } from './chapterDrafts';
import { isSpellcheckEnabled, isSpellcheckUndecided, setSpellcheckEnabled } from './spellcheckSetting';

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
      id: offlineChapters.key('ch-1'),
      kind: 'chapter_update',
      entityId: 'ch-1',
      bookId: 'book-1',
      patch: { title: 'Новое название' },
      baseUpdatedAt: 'v1',
      queuedAt: 100,
    });
    await upsertOutboxItem({
      id: offlineChapters.key('ch-1'),
      kind: 'chapter_update',
      entityId: 'ch-1',
      bookId: 'book-1',
      patch: { content: '<p>Офлайн-абзац</p>', words: 1 },
      baseUpdatedAt: 'v2-ignored',
      queuedAt: 200,
    });

    const item = await getOutboxItem(offlineChapters.key('ch-1'));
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

    await removeOutboxItem(offlineChapters.key('ch-1'));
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

  // Согласие отправлять текст в Яндекс.Спеллер дал прежний пользователь, а не следующий.
  it.each([
    ['выход из аккаунта', () => clearOfflineStore()],
    ['вход другого пользователя', () => ensureOfflineStoreOwner('user-B')],
  ])('%s сбрасывает согласие на проверку орфографии', async (_name, leave) => {
    await ensureOfflineStoreOwner('user-A');
    setSpellcheckEnabled(true);

    await leave();

    expect(isSpellcheckEnabled()).toBe(false);
    expect(isSpellcheckUndecided()).toBe(true);
  });

  it('тот же пользователь после перезагрузки не отвечает на вопрос об орфографии заново', async () => {
    await ensureOfflineStoreOwner('user-A');
    setSpellcheckEnabled(true);

    resetOfflineStoreLaunchForTest();
    await ensureOfflineStoreOwner('user-A');

    expect(isSpellcheckEnabled()).toBe(true);
  });

  it('вышел и вошёл тот же человек: его ответ об орфографии возвращается, чужому — нет', async () => {
    await ensureOfflineStoreOwner('user-A');
    setSpellcheckEnabled(false);
    await clearOfflineStore();
    expect(isSpellcheckUndecided()).toBe(true);

    await ensureOfflineStoreOwner('user-B');
    expect(isSpellcheckUndecided()).toBe(true);
    await clearOfflineStore();

    await ensureOfflineStoreOwner('user-A');
    expect(isSpellcheckUndecided()).toBe(false);
    expect(isSpellcheckEnabled()).toBe(false);
  });

  it('clearOfflineStore очищает и localStorage-черновики as-draft:*', async () => {
    writeDraft('ch-draft-1', '<p>Черновик</p>', 'v1');
    await clearOfflineStore();
    expect(localStorage.getItem('as-draft:ch-draft-1')).toBeNull();
  });

  describe('удаление из очереди, пока прежняя запись ещё не доделана', () => {
    const create = {
      id: offlineDrafts.key('s-new'),
      kind: 'draft_create' as const,
      entityId: 's-new',
      bookId: 'book-1',
      payload: { id: 's-new', title: 'Сцена', content: '', words: 0, position: 0 },
      queuedAt: 100,
    };

    it('отправленная сцена не остаётся «ждущей отправки»', async () => {
      const written = upsertOutboxItem(create);
      const removed = removeOutboxItem(create.id);
      await Promise.all([written, removed]);

      expect(offlineDrafts.isQueuedSync('s-new')).toBe(false);
      expect(await offlineDrafts.isQueued('s-new')).toBe(false);
    });

    it('проверка сразу после удаления уже не видит запись', async () => {
      await upsertOutboxItem(create);
      const written = upsertOutboxItem(create);
      const removed = removeOutboxItem(create.id);

      expect(await offlineDrafts.isQueued('s-new')).toBe(false);
      expect(await listOutboxItems('book-1')).toHaveLength(0);
      await Promise.all([written, removed]);
      expect(offlineDrafts.isQueuedSync('s-new')).toBe(false);
    });

    it('запись, поставленная после удаления, остаётся в очереди', async () => {
      const removed = removeOutboxItem(create.id);
      const written = upsertOutboxItem(create);
      expect(offlineDrafts.isQueuedSync('s-new')).toBe(true);

      await Promise.all([removed, written]);
      expect(offlineDrafts.isQueuedSync('s-new')).toBe(true);
      expect(await getOutboxItem(create.id)).not.toBeNull();
    });
  });

  describe('сцена, не успевшая в IndexedDB к закрытию вкладки', () => {
    const edit = (content: string, base: string) => ({
      id: offlineDrafts.key('s1'),
      kind: 'draft_update' as const,
      entityId: 's1',
      bookId: 'book-1',
      patch: { content },
      baseUpdatedAt: base,
      baseContent: '<p>Начало.</p>',
      queuedAt: 1,
    });

    it('при следующем запуске дописывается в очередь поверх отставшей записи', async () => {
      await ensureOfflineStoreOwner('user-A');
      await upsertOutboxItem(edit('<p>Начало. Набрано </p>', 'v1'));
      keepEditForNextLaunch(edit('<p>Начало. Набрано всё.</p>', 'v2'));

      resetOfflineStoreLaunchForTest();
      await ensureOfflineStoreOwner('user-A');

      const [item] = await listOutboxItems('book-1');
      expect(item).toMatchObject({
        patch: { content: '<p>Начало. Набрано всё.</p>' },
        // Точка отсчёта — самой ранней неотправленной правки.
        baseUpdatedAt: 'v1',
      });
      expect(localStorage.getItem('as-draft:scene:s1')).toBeNull();
    });

    it('другому пользователю на этом устройстве не достаётся', async () => {
      await ensureOfflineStoreOwner('user-A');
      keepEditForNextLaunch(edit('<p>Чужая сцена</p>', 'v1'));

      await ensureOfflineStoreOwner('user-B');

      expect(await listOutboxItems()).toHaveLength(0);
      expect(localStorage.getItem('as-draft:scene:s1')).toBeNull();
    });

    it('удаление из очереди не воскрешается', async () => {
      await ensureOfflineStoreOwner('user-A');
      await queueOfflineDelete({ id: offlineDrafts.key('s1'), kind: 'draft_delete', entityId: 's1', bookId: 'book-1', queuedAt: 1 });
      keepEditForNextLaunch(edit('<p>Начало. Набрано всё.</p>', 'v1'));

      resetOfflineStoreLaunchForTest();
      await ensureOfflineStoreOwner('user-A');

      expect((await listOutboxItems()).map((i) => i.kind)).toEqual(['draft_delete']);
    });

    it('забывается, когда сцену создала фоновая отправка', async () => {
      await ensureOfflineStoreOwner('user-A');
      await upsertOutboxItem({
        id: offlineDrafts.key('s1'), kind: 'draft_create', entityId: 's1', bookId: 'book-1', queuedAt: 1,
        payload: { id: 's1', title: 'Сцена', content: '<p>Начало.</p>', words: 1, position: 0 },
      });
      keepEditForNextLaunch(edit('<p>Начало.</p>', 'v1'));
      const [sent] = await listOutboxItems('book-1');

      await completeOutboxItem(sent);
      resetOfflineStoreLaunchForTest();
      await ensureOfflineStoreOwner('user-A');

      expect(await listOutboxItems()).toHaveLength(0);
    });
  });

  // Страницу перезагрузили сразу после набора: черновик в localStorage записан, IndexedDB не успела.
  // Без IndexedDB очередь живёт в памяти вкладки и перезагрузки не переживает.
  describe.runIf(hasIndexedDb())('очередь отстала от черновика главы (T-51)', () => {
    const key = offlineChapters.key('ch-1');
    const queued = (content: string, extra: object = {}) => ({
      id: key, kind: 'chapter_update' as const, entityId: 'ch-1', bookId: 'book-1',
      patch: { content, words: 1, title: 'Новое название' }, baseUpdatedAt: 'v1', baseContent: '<p>Начало.</p>', queuedAt: 1000, ...extra,
    });
    const draftAt = (savedAt: number, content: string, writer?: string, base = 'v1') => {
      localStorage.setItem('as-draft:ch-1', JSON.stringify({ content, base, savedAt, writer }));
    };
    const relaunch = async () => {
      resetOfflineStoreLaunchForTest();
      await ensureOfflineStoreOwner('user-A');
      return (await getOutboxItem(key))!;
    };
    const text = (item: OutboxItem) => (item.kind === 'chapter_update' ? item.patch.content : undefined);
    beforeEach(() => ensureOfflineStoreOwner('user-A'));

    it('последние слова берутся из черновика: их видят и редактор, и фоновая отправка', async () => {
      await upsertOutboxItem(queued('<p>Начало. Набрано</p>'), { writer: 'я' });
      draftAt(1500, '<p>Начало. Набрано всё до конца.</p>', 'я');

      const item = await relaunch();
      expect(item).toMatchObject({
        patch: { content: '<p>Начало. Набрано всё до конца.</p>', words: 5, title: 'Новое название' },
        baseUpdatedAt: 'v1', baseContent: '<p>Начало.</p>',
      });
      expect((await getChapterContentOfflineAware('ch-1')).content).toContain('всё до конца');
      // Повторный запуск ничего не меняет: rev прежний, лишней отправки не будет.
      expect((await relaunch()).rev).toBe(item.rev);
    });

    it('правка с удалением куска тоже новее: порядок решает время, а не длина', async () => {
      await upsertOutboxItem(queued('<p>Начало. Лишнее. Конец.</p>'), { writer: 'я' });
      draftAt(1500, '<p>Начало. Конец!</p>', 'я');
      expect(text(await relaunch())).toBe('<p>Начало. Конец!</p>');
    });

    it('старый черновик новую запись не откатывает', async () => {
      await upsertOutboxItem(queued('<p>Начало.</p>'), { writer: 'я' });
      await upsertOutboxItem(queued('<p>Новее.</p>', { queuedAt: 3000 }), { writer: 'я' });
      draftAt(2000, '<p>Старее.</p>', 'я');
      expect(text(await relaunch())).toBe('<p>Новее.</p>');
      expect(listDraftsAside('ch-1')).toHaveLength(0);
    });

    it('запись, заменённая после удачной отправки, тоже новее старого черновика', async () => {
      await upsertOutboxItem(queued('<p>Начало.</p>'), { writer: 'я' });
      await replaceOutboxItem(queued('<p>Новее.</p>', { queuedAt: 3000 }), { writer: 'я' });
      draftAt(2000, '<p>Старее.</p>', 'я');
      expect(text(await relaunch())).toBe('<p>Новее.</p>');
    });

    it('черновик другой вкладки не затирает очередь и не пропадает: он откладывается для «Версий»', async () => {
      await upsertOutboxItem(queued('<p>Из первой вкладки.</p>'), { writer: 'первая' });
      draftAt(1500, '<p>Из второй вкладки.</p>', 'вторая');
      expect(text(await relaunch())).toBe('<p>Из первой вкладки.</p>');
      expect(listDraftsAside('ch-1').map((d) => d.draft.content)).toEqual(['<p>Из второй вкладки.</p>']);
    });

    it('записи прежней версии приложения без подписи: черновик берётся, если содержит очередь целиком', async () => {
      await upsertOutboxItem(queued('<p>Начало. Набрано</p>'));
      draftAt(1500, '<p>Начало. Набрано всё.</p>');
      expect(text(await relaunch())).toBe('<p>Начало. Набрано всё.</p>');
    });

    it('сервер успел принять прежний текст: отсчёт берётся из черновика', async () => {
      await upsertOutboxItem(queued('<p>Начало. Набрано</p>'), { writer: 'я' });
      draftAt(1500, '<p>Начало. Набрано всё.</p>', 'я', 'v2');
      expect(await relaunch()).toMatchObject({ baseUpdatedAt: 'v2', baseContent: null });
    });

    it('глава, созданная без сети, тоже получает последние слова', async () => {
      await upsertOutboxItem({
        id: key, kind: 'chapter_create', entityId: 'ch-1', bookId: 'book-1', queuedAt: 1000,
        payload: { id: 'ch-1', title: 'Глава', content: '<p>Нач</p>', words: 1, status: 'draft', position: 0, synopsis: '' },
      }, { writer: 'я' });
      draftAt(1500, '<p>Начало.</p>', 'я');
      expect(await relaunch()).toMatchObject({ kind: 'chapter_create', payload: { content: '<p>Начало.</p>', title: 'Глава' } });
    });

    it('удалённую главу черновик не воскрешает', async () => {
      await queueOfflineDelete({ id: key, kind: 'chapter_delete', entityId: 'ch-1', bookId: 'book-1', queuedAt: 1 });
      draftAt(1500, '<p>Начало.</p>', 'я');
      expect((await relaunch()).kind).toBe('chapter_delete');
    });

    it('сцена: копия, отложенная при уходе со вкладки, не откатывает набранное после возвращения', async () => {
      const scene = (content: string, queuedAt: number) => ({
        id: offlineDrafts.key('s1'), kind: 'draft_update' as const, entityId: 's1', bookId: 'book-1',
        patch: { content }, baseUpdatedAt: 'v1', queuedAt, writer: 'я',
      });
      keepEditForNextLaunch(scene('<p>До ухода.</p>', 1000));
      await upsertOutboxItem(scene('<p>До ухода. И после.</p>', 2000), { writer: 'я' });
      await relaunch();
      expect(await getOutboxItem(offlineDrafts.key('s1'))).toMatchObject({ patch: { content: '<p>До ухода. И после.</p>' } });
    });
  });

  describe('удаление перед немедленным закрытием вкладки (B-61)', () => {
    const delChapter = (entityId: string, seen?: string[]) => ({
      id: offlineChapters.key(entityId),
      kind: 'chapter_delete' as const,
      entityId,
      bookId: 'book-1',
      ...(seen ? { seen } : null),
      queuedAt: 2,
    });

    it('при следующем запуске переезжает в очередь, сохраняет неотправленную правку и в memory-only живёт в localStorage до completeOutboxItem без накрутки rev', async () => {
      await ensureOfflineStoreOwner('user-A');
      await upsertOutboxItem({
        id: offlineChapters.key('ch-1'), kind: 'chapter_update', entityId: 'ch-1', bookId: 'book-1',
        patch: { content: '<p>Свежий текст</p>', words: 2 }, baseUpdatedAt: 'v1', queuedAt: 1,
      });
      keepDeleteForNextLaunch(delChapter('ch-1', ['<p>Свежий текст</p>']));

      resetOfflineStoreLaunchForTest();
      await ensureOfflineStoreOwner('user-A');

      const [item] = await listOutboxItems('book-1');
      expect(item).toMatchObject({
        kind: 'chapter_delete',
        entityId: 'ch-1',
        seen: ['<p>Свежий текст</p>'],
        unsent: { patch: { content: '<p>Свежий текст</p>', words: 2 }, baseUpdatedAt: 'v1' },
      });
      // С IndexedDB синхронная запись стирается сразу; без IndexedDB (db === null) живёт до completeOutboxItem.
      if (hasIndexedDb()) {
        expect(localStorage.getItem('as-draft:delete:chapter:ch-1')).toBeNull();
      } else {
        expect(localStorage.getItem('as-draft:delete:chapter:ch-1')).not.toBeNull();
      }
      const firstRev = item.rev;

      // Повторный запуск с эквивалентным *_delete не накручивает rev (в т.ч. в memory-only).
      if (hasIndexedDb()) keepDeleteForNextLaunch(delChapter('ch-1', ['<p>Свежий текст</p>']));
      resetOfflineStoreLaunchForTest();
      await ensureOfflineStoreOwner('user-A');
      const [again] = await listOutboxItems('book-1');
      expect(again.rev).toBe(firstRev);

      await completeOutboxItem(again);
      expect(await listOutboxItems('book-1')).toEqual([]);
      expect(localStorage.getItem('as-draft:delete:chapter:ch-1')).toBeNull();
    });

    it('аннулирует несозданную пустую главу из очереди и очищает localStorage даже при db === null', async () => {
      await ensureOfflineStoreOwner('user-A');
      await upsertOutboxItem({
        id: offlineChapters.key('ch-new'), kind: 'chapter_create', entityId: 'ch-new', bookId: 'book-1',
        payload: { id: 'ch-new', title: 'Глава 1', position: 0, content: '', words: 0, status: 'draft', synopsis: '' },
        queuedAt: 1,
      });
      keepDeleteForNextLaunch(delChapter('ch-new'));

      resetOfflineStoreLaunchForTest();
      await ensureOfflineStoreOwner('user-A');

      expect(await listOutboxItems('book-1')).toEqual([]);
      expect(localStorage.getItem('as-draft:delete:chapter:ch-new')).toBeNull();
    });

    it('другому пользователю не достаётся', async () => {
      await ensureOfflineStoreOwner('user-A');
      keepDeleteForNextLaunch(delChapter('ch-1'));

      await ensureOfflineStoreOwner('user-B');

      expect(await listOutboxItems()).toEqual([]);
      expect(localStorage.getItem('as-draft:delete:chapter:ch-1')).toBeNull();
    });

    it('повторный ensureOfflineStoreOwner для того же userId не переносит активное удаление в outbox', async () => {
      await ensureOfflineStoreOwner('user-A');
      keepDeleteForNextLaunch(delChapter('ch-live'));

      // Имитируем StrictMode / getSession / TOKEN_REFRESHED в той же сессии.
      await ensureOfflineStoreOwner('user-A');

      expect(await listOutboxItems('book-1')).toEqual([]);
      expect(localStorage.getItem('as-draft:delete:chapter:ch-live')).not.toBeNull();
    });

    it('markDeleteInFlight не даёт restoreKeptEditsRaw угнать активное удаление даже при первом запуске', async () => {
      const release = markDeleteInFlight(offlineChapters.key('ch-fly'));
      try {
        keepDeleteForNextLaunch(delChapter('ch-fly'));
        await ensureOfflineStoreOwner('user-A');
        expect(await listOutboxItems('book-1')).toEqual([]);
      } finally {
        release();
      }
    });

    it('соседняя живая вкладка защищает своё активное удаление через BroadcastChannel, а после закрытия его подхватывают', async () => {
      await ensureOfflineStoreOwner('user-A');
      keepDeleteForNextLaunch(delChapter('ch-tab', ['<p>v1</p>']));
      resetOfflineStoreLaunchForTest();

      // Живая Tab A отвечает, что удаление ch-tab ещё в полёте.
      const tabA = new BroadcastChannel('as-account');
      let respond = true;
      tabA.addEventListener('message', (e: MessageEvent) => {
        if (respond && e.data?.type === 'delete-in-flight?' && e.data.ids.includes('chapter:ch-tab')) {
          tabA.postMessage({ type: 'delete-in-flight', ids: ['chapter:ch-tab'] });
        }
      });
      try {
        await ensureOfflineStoreOwner('user-A');
        expect(await listOutboxItems('book-1')).toEqual([]);
        expect(localStorage.getItem('as-draft:delete:chapter:ch-tab')).not.toBeNull();

        // Tab A закрылась и перестала отвечать — новая вкладка подхватывает удаление.
        respond = false;
        resetOfflineStoreLaunchForTest();
        await ensureOfflineStoreOwner('user-A');
        expect(await listOutboxItems('book-1')).toEqual([
          expect.objectContaining({ kind: 'chapter_delete', entityId: 'ch-tab', seen: ['<p>v1</p>'] }),
        ]);
      } finally {
        tabA.close();
      }
    });

    it('removeOutboxItem и не-delete replaceOutboxItem очищают синхронную запись удаления', async () => {
      keepDeleteForNextLaunch(delChapter('ch-rem'));
      await removeOutboxItem(offlineChapters.key('ch-rem'));
      expect(localStorage.getItem('as-draft:delete:chapter:ch-rem')).toBeNull();

      keepDeleteForNextLaunch(delChapter('ch-rep'));
      await replaceOutboxItem({
        id: offlineChapters.key('ch-rep'),
        kind: 'chapter_update',
        entityId: 'ch-rep',
        bookId: 'book-1',
        patch: { content: '<p>x</p>' },
        baseUpdatedAt: 'v1',
        queuedAt: 1,
      });
      expect(localStorage.getItem('as-draft:delete:chapter:ch-rep')).toBeNull();
    });

    it('keepUnsentChapter сохраняет existing.seen при повторной постановке chapter_delete без seen', async () => {
      const key = offlineChapters.key('ch-seen');
      await queueOfflineDelete(delChapter('ch-seen', ['<p>Видел автор</p>']));
      await queueOfflineDelete(delChapter('ch-seen'));
      expect(await getOutboxItem(key)).toMatchObject({ kind: 'chapter_delete', seen: ['<p>Видел автор</p>'] });
    });

    it('forgetKeptDelete уведомляет подписчиков outbox только при фактическом удалении ключа', () => {
      const listener = vi.fn();
      window.addEventListener(OFFLINE_OUTBOX_EVENT, listener);
      try {
        forgetKeptDelete('chapter_delete', 'missing');
        expect(listener).not.toHaveBeenCalled();

        keepDeleteForNextLaunch(delChapter('ch-evt'));
        forgetKeptDelete('chapter_delete', 'ch-evt');
        expect(listener).toHaveBeenCalledTimes(1);
      } finally {
        window.removeEventListener(OFFLINE_OUTBOX_EVENT, listener);
      }
    });
  });

  describe('текст другой вкладки в общей записи (L-36)', () => {
    const put = (content: string, writer: string, more: { seen?: string; wrote?: string } = {}) => upsertOutboxItem({
      id: 'chapter:c1', kind: 'chapter_update', entityId: 'c1', bookId: 'book-1',
      patch: { content }, baseUpdatedAt: 't1', baseContent: '<p>Начало</p>', queuedAt: 1,
    }, { writer, ...more });
    const texts = async () => (await listOutboxItems('book-1')).map((item) => [
      item.kind, item.kind === 'chapter_copy' ? item.payload.content : item.kind === 'chapter_update' ? item.patch.content : undefined,
    ]).sort();

    it('невиденный текст при перезаписи уходит в копию, виденный — нет', async () => {
      await put('<p>Начало. Первая</p>', 'a');
      await put('<p>Начало. Вторая</p>', 'b');
      expect(await texts()).toEqual([['chapter_copy', '<p>Начало. Первая</p>'], ['chapter_update', '<p>Начало. Вторая</p>']]);
      await put('<p>Заново</p>', 'c', { seen: '<p>Начало. Вторая</p>' });
      expect(await texts()).toEqual([['chapter_copy', '<p>Начало. Первая</p>'], ['chapter_update', '<p>Заново</p>']]);
    });

    it('своя копия убирается, когда записан текст, содержащий её целиком', async () => {
      await put('<p>Начало. Первая</p>', 'a');
      await put('<p>Начало. Вторая</p>', 'b');
      await put('<p>Начало. Первая дальше</p>', 'a');
      expect(await texts()).toEqual([['chapter_copy', '<p>Начало. Вторая</p>'], ['chapter_update', '<p>Начало. Первая дальше</p>']]);
    });

    it('повторная запись без набора не возвращает прежний текст поверх чужого', async () => {
      await put('<p>Начало. Первая</p>', 'a');
      await put('<p>Начало. Вторая</p>', 'b');
      await put('<p>Начало. Первая</p>', 'a', { wrote: '<p>Начало. Первая</p>' });
      expect((await texts()).at(-1)).toEqual(['chapter_update', '<p>Начало. Вторая</p>']);
    });

    it('снятие записи после отправки сохраняет невиденный текст копией', async () => {
      await put('<p>Начало. Первая</p>', 'a');
      await removeOutboxItem('chapter:c1', { writer: 'b' }, '<p>Начало. Вторая</p>');
      expect(await texts()).toEqual([['chapter_copy', '<p>Начало. Первая</p>']]);
    });

    it('после отправки одного названия чужой текст остаётся в очереди без названия, своя запись снимается', async () => {
      await put('<p>Начало. Первая</p>', 'a');
      await offlineChapters.queueUpdate('book-1', 'c1', { patch: { title: 'Новое' }, baseUpdatedAt: 't1' });
      await completeMetaPatch('chapter:c1', { writer: 'b' }, { title: 'Новое' });
      expect(await getOutboxItem('chapter:c1')).toMatchObject({ patch: { content: '<p>Начало. Первая</p>' }, writer: 'a' });
      expect((await getOutboxItem('chapter:c1') as { patch: object }).patch).not.toHaveProperty('title');
      await completeMetaPatch('chapter:c1', { writer: 'a' }, { title: 'Новое' });
      expect(await listOutboxItems('book-1')).toEqual([]);
    });
  });

  it('схлопывает create + update в один create и аннулирует create + delete', async () => {
    const chKey = offlineChapters.key('new-ch-1');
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

    // Глава с текстом остаётся в очереди: создать её и удалить, чтобы она попала в корзину.
    await queueOfflineDelete({
      id: chKey,
      kind: 'chapter_delete',
      entityId: 'new-ch-1',
      bookId: 'book-1',
      queuedAt: 300,
    });
    expect(await getOutboxItem(chKey)).toMatchObject({
      kind: 'chapter_delete', unsentCreate: { content: '<p>Текст новой главы</p>' },
    });

    // Пустую офлайн-созданную главу удаление аннулирует (на сервер ничего не идёт).
    const emptyKey = offlineChapters.key('empty-ch');
    await upsertOutboxItem({
      id: emptyKey,
      kind: 'chapter_create',
      entityId: 'empty-ch',
      bookId: 'book-1',
      payload: { id: 'empty-ch', title: 'Глава 4', content: '<p></p>', words: 0, position: 3, status: 'draft', synopsis: '' },
      queuedAt: 310,
    });
    await queueOfflineDelete({ id: emptyKey, kind: 'chapter_delete', entityId: 'empty-ch', bookId: 'book-1', queuedAt: 320 });
    expect(await getOutboxItem(emptyKey)).toBeNull();

    // Текста нет, а синопсис написан — это тоже работа автора, ей место в корзине.
    await upsertOutboxItem({
      id: emptyKey,
      kind: 'chapter_create',
      entityId: 'empty-ch',
      bookId: 'book-1',
      payload: { id: 'empty-ch', title: 'Глава 4', content: '', words: 0, position: 3, status: 'draft', synopsis: 'Герой уезжает' },
      queuedAt: 330,
    });
    await queueOfflineDelete({ id: emptyKey, kind: 'chapter_delete', entityId: 'empty-ch', bookId: 'book-1', queuedAt: 340 });
    expect(await getOutboxItem(emptyKey)).toMatchObject({ unsentCreate: { synopsis: 'Герой уезжает' } });

    // Удаление серверной заметки/сцены кладётся как *_delete
    const nKey = offlineNotes.key('server-note-1');
    await queueOfflineDelete({
      id: nKey,
      kind: 'note_delete',
      entityId: 'server-note-1',
      bookId: 'book-1',
      queuedAt: 400,
    });
    expect((await getOutboxItem(nKey))?.kind).toBe('note_delete');

    // Схлопывание draft_create + draft_update
    const dKey = offlineDrafts.key('new-draft-1');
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

  it('удаление во время отправки правки: отправленный текст считается своим', async () => {
    const key = offlineChapters.key('flying-ch');
    await upsertOutboxItem({
      id: key, kind: 'chapter_update', entityId: 'flying-ch', bookId: 'book-1',
      patch: { content: '<p>Отправляется</p>' }, baseUpdatedAt: 'v1', queuedAt: 1,
    });
    const sent = (await getOutboxItem(key))!;
    await queueOfflineDelete({ id: key, kind: 'chapter_delete', entityId: 'flying-ch', bookId: 'book-1', queuedAt: 2 });
    // Повторное удаление не должно терять правку.
    await queueOfflineDelete({ id: key, kind: 'chapter_delete', entityId: 'flying-ch', bookId: 'book-1', queuedAt: 3 });

    await completeOutboxItem(sent);

    expect(await getOutboxItem(key)).toMatchObject({
      kind: 'chapter_delete',
      unsent: { patch: { content: '<p>Отправляется</p>' }, baseUpdatedAt: 'v1', sentContent: '<p>Отправляется</p>' },
    });
  });

  it('tombstone *_delete не перезаписывается запоздалым *_update, а detachOutboxNotesFromChapter обнуляет FK', async () => {
    const chKey = offlineChapters.key('del-ch');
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

    const nKey = offlineNotes.key('note-on-deleted-ch');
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

  it('схлопывает character_create + character_update и аннулирует character_create + character_delete', async () => {
    const key = offlineCharacters.key('char-off-1');
    await upsertOutboxItem({
      id: key,
      kind: 'character_create',
      entityId: 'char-off-1',
      bookId: 'book-1',
      payload: {
        id: 'char-off-1',
        name: '',
        role: 'protagonist',
        position: 0,
        age: null,
        quote: '',
        appearance: '',
        personality: '',
        interior_life: '',
        exterior_life: '',
        gap: '',
        backstory: '',
        notes: '',
        avatar_url: null,
        aliases: [],
      },
      queuedAt: 100,
    });
    await upsertOutboxItem({
      id: key,
      kind: 'character_update',
      entityId: 'char-off-1',
      bookId: 'book-1',
      patch: { name: 'Арсений', role: 'secondary', quote: 'Ни шагу назад', aliases: ['Сеня'] },
      queuedAt: 200,
    });

    const merged = await getOutboxItem(key);
    expect(merged?.kind).toBe('character_create');
    if (merged?.kind === 'character_create') {
      expect(merged.payload.name).toBe('Арсений');
      expect(merged.payload.role).toBe('secondary');
      expect(merged.payload.quote).toBe('Ни шагу назад');
      expect(merged.payload.aliases).toEqual(['Сеня']);
    }

    await queueOfflineDelete({
      id: key,
      kind: 'character_delete',
      entityId: 'char-off-1',
      bookId: 'book-1',
      queuedAt: 300,
    });
    expect(await getOutboxItem(key)).toBeNull();

    // Tombstone character_delete защищён от запоздалого character_update
    const srvKey = offlineCharacters.key('char-srv-1');
    await queueOfflineDelete({
      id: srvKey,
      kind: 'character_delete',
      entityId: 'char-srv-1',
      bookId: 'book-1',
      queuedAt: 400,
    });
    await upsertOutboxItem({
      id: srvKey,
      kind: 'character_update',
      entityId: 'char-srv-1',
      bookId: 'book-1',
      patch: { name: 'Запоздалая правка' },
      queuedAt: 500,
    });
    expect((await getOutboxItem(srvKey))?.kind).toBe('character_delete');
  });

  it('схлопывает timeline_create + timeline_update, отвязывает FK от удалённой главы и аннулирует при удалении', async () => {
    const createKey = offlineTimeline.key('tl-off-1');
    await upsertOutboxItem({
      id: createKey,
      kind: 'timeline_create',
      entityId: 'tl-off-1',
      bookId: 'book-1',
      payload: {
        id: 'tl-off-1',
        era: '',
        title: 'Событие',
        description: '',
        type: 'plot',
        chapter_id: 'ch-del', character_ids: [], location_id: null,
        position: 0,
      },
      queuedAt: 100,
    });
    await upsertOutboxItem({
      id: createKey,
      kind: 'timeline_update',
      entityId: 'tl-off-1',
      bookId: 'book-1',
      patch: { title: 'Битва на мосту', era: 'Осень 824', type: 'world', character_ids: ['char-1'], location_id: 'loc-1' },
      queuedAt: 200,
    });

    const updKey = offlineTimeline.key('tl-srv-2');
    await upsertOutboxItem({
      id: updKey,
      kind: 'timeline_update',
      entityId: 'tl-srv-2',
      bookId: 'book-1',
      patch: { chapter_id: 'ch-del', description: 'Описание' },
      queuedAt: 250,
    });

    await detachOutboxTimelineFromChapter('book-1', 'ch-del');

    const detachedCreate = await getOutboxItem(createKey);
    expect(detachedCreate?.kind).toBe('timeline_create');
    if (detachedCreate?.kind === 'timeline_create') {
      expect(detachedCreate.payload.title).toBe('Битва на мосту');
      expect(detachedCreate.payload.era).toBe('Осень 824');
      expect(detachedCreate.payload.type).toBe('world');
      expect(detachedCreate.payload.character_ids).toEqual(['char-1']);
      expect(detachedCreate.payload.location_id).toBe('loc-1');
      expect(detachedCreate.payload.chapter_id).toBeNull();
    }

    const detachedUpd = await getOutboxItem(updKey);
    expect(detachedUpd?.kind).toBe('timeline_update');
    if (detachedUpd?.kind === 'timeline_update') {
      expect(detachedUpd.patch.chapter_id).toBeNull();
      expect(detachedUpd.patch.description).toBe('Описание');
    }

    await queueOfflineDelete({
      id: createKey,
      kind: 'timeline_delete',
      entityId: 'tl-off-1',
      bookId: 'book-1',
      queuedAt: 300,
    });
    expect(await getOutboxItem(createKey)).toBeNull();
  });

  it('журнал конфликтов: сохраняет, дедуплицирует по главе, закрывает и очищается при clearOfflineStore', async () => {
    await recordOfflineConflict({
      bookId: 'book-1',
      chapterId: 'ch-1',
      chapterTitle: 'Глава 1',
      versionLabel: 'Из другого окна · 10:00',
      createdAt: 1000,
    });
    await recordOfflineConflict({
      bookId: 'book-1',
      chapterId: 'ch-2',
      chapterTitle: 'Глава 2',
      versionLabel: 'Из другого окна · 10:05',
      createdAt: 2000,
    });
    // Повторный конфликт по ch-1 обновляет существующую запись, не плодит дубли
    await recordOfflineConflict({
      bookId: 'book-1',
      chapterId: 'ch-1',
      chapterTitle: 'Глава 1 (обновл.)',
      versionLabel: 'Из другого окна · 10:15',
      createdAt: 3000,
    });
    await recordOfflineConflict({
      bookId: 'book-2',
      chapterId: 'ch-9',
      chapterTitle: 'Чужая глава',
      versionLabel: 'Из другого окна · 10:20',
      createdAt: 4000,
    });

    const book1 = await listOfflineConflicts('book-1');
    expect(book1).toHaveLength(2);
    expect(book1[0].chapterId).toBe('ch-1');
    expect(book1[0].versionLabel).toBe('Из другого окна · 10:15');
    expect(book1[1].chapterId).toBe('ch-2');

    await dismissOfflineConflict(book1[0].id);
    expect(await listOfflineConflicts('book-1')).toHaveLength(1);

    await clearBookOfflineConflicts('book-1');
    expect(await listOfflineConflicts('book-1')).toHaveLength(0);
    expect(await listOfflineConflicts('book-2')).toHaveLength(1);

    await clearOfflineStore();
    expect(await listOfflineConflicts()).toHaveLength(0);
  });

  it('buildOfflineBackupSnapshot формирует структурированный JSON-снимок ожидающих правок книги', async () => {
    await upsertOutboxItem({
      id: offlineChapters.key('ch-b1'),
      kind: 'chapter_update',
      entityId: 'ch-b1',
      bookId: 'book-1',
      patch: { content: '<p>Текст</p>', words: 1 },
      baseUpdatedAt: 'v1',
      queuedAt: 50,
    });
    await upsertOutboxItem({
      id: offlineCharacters.key('char-b2'),
      kind: 'character_update',
      entityId: 'char-b2',
      bookId: 'book-2',
      patch: { name: 'Другой' },
      queuedAt: 60,
    });

    const snap = await buildOfflineBackupSnapshot('book-1', 'Моя книга');
    expect(snap.format).toBe('avtorstudio-offline-backup');
    expect(snap.version).toBe(1);
    expect(snap.bookId).toBe('book-1');
    expect(snap.bookTitle).toBe('Моя книга');
    expect(snap.pendingCount).toBe(1);
    expect(snap.items).toHaveLength(1);
    expect(snap.items[0].entityId).toBe('ch-b1');
  });

  // Новый вид *_create не соберётся без строки здесь, а забытое при переводе в *_update поле уронит тест.
  type CreateKind = Extract<OutboxItem['kind'], `${string}_create`>;
  const fullPayloads: { [K in CreateKind]: Extract<OutboxItem, { kind: K }>['payload'] } = {
    chapter_create: { id: 'x', title: 'Т', position: 1, content: '<p>а</p>', words: 1, status: 'draft', synopsis: 'С' },
    draft_create: { id: 'x', title: 'Т', content: '<p>а</p>', words: 1, position: 1 },
    note_create: { id: 'x', kind: 'custom', text: 'а', position: 1, custom_label: 'М', custom_color: '#fff', chapter_id: null },
    character_create: {
      id: 'x', name: 'И', role: 'protagonist', position: 1, age: 30, quote: 'ц', appearance: 'в', personality: 'х', interior_life: 'вн',
      exterior_life: 'вш', gap: 'р', backstory: 'п', notes: 'з', avatar_url: 'https://x/a.png', aliases: ['Иня'],
    },
    timeline_create: { id: 'x', era: 'э', title: 'Т', description: 'о', type: 'plot', chapter_id: 'c1', character_ids: [], location_id: null, position: 1 },
    article_create: { id: 'x', title: 'Т', category: 'К', body: 'т', aliases: ['д'], match_lowercase: true },
  };

  it.each(Object.entries(fullPayloads))('%s: правка во время создания доносит все поля', async (kind, payload) => {
    const row = { id: `${kind}:x`, entityId: 'x', bookId: 'book-1', queuedAt: 1 };
    await upsertOutboxItem({ ...row, kind, payload } as OutboxItem);
    const sent = (await getOutboxItem(row.id))!;
    await upsertOutboxItem({ ...row, kind: kind.replace('_create', '_update'), patch: {} } as OutboxItem);
    await completeOutboxItem(sent);

    const { id: _id, ...fields } = payload as Record<string, unknown>;
    // Глава у заметки после создания не меняется: в правке заметки такого поля нет.
    if (kind === 'note_create') delete fields.chapter_id;
    expect(await getOutboxItem(row.id)).toMatchObject({
      kind: kind.replace('_create', '_update'), patch: fields,
    });
  });

  it('completeOutboxItem защищает свежие правки и tombstone от гонки с in-flight запросом', async () => {
    // 1. Допечатка во время полёта character_create → преобразует запись в character_update вместо удаления
    const cKey = offlineCharacters.key('race-char-1');
    await upsertOutboxItem({
      id: cKey,
      kind: 'character_create',
      entityId: 'race-char-1',
      bookId: 'book-1',
      payload: {
        id: 'race-char-1',
        name: 'Черновик',
        role: 'protagonist',
        position: 0,
        age: null,
        quote: '',
        appearance: '',
        personality: '',
        interior_life: '',
        exterior_life: '',
        gap: '',
        backstory: '',
        notes: '',
        avatar_url: null,
        aliases: [],
      },
      queuedAt: 100,
    });
    const sentCreate = (await getOutboxItem(cKey))!;
    // Пока create в полёте, автор допечатал имя
    await upsertOutboxItem({
      id: cKey,
      kind: 'character_update',
      entityId: 'race-char-1',
      bookId: 'book-1',
      patch: { name: 'Итоговое имя' },
      queuedAt: 200,
    });
    await completeOutboxItem(sentCreate);
    const afterCreate = await getOutboxItem(cKey);
    expect(afterCreate?.kind).toBe('character_update');
    if (afterCreate?.kind === 'character_update') {
      expect(afterCreate.patch.name).toBe('Итоговое имя');
    }
    // После отправки нового update без правок — запись чисто удаляется
    await completeOutboxItem(afterCreate!);
    expect(await getOutboxItem(cKey)).toBeNull();

    // 2. Удаление во время in-flight create ставит tombstone и не стирается по завершении create
    const tKey = offlineTimeline.key('race-tl-1');
    await upsertOutboxItem({
      id: tKey,
      kind: 'timeline_create',
      entityId: 'race-tl-1',
      bookId: 'book-1',
      payload: {
        id: 'race-tl-1',
        era: '',
        title: 'Событие',
        description: '',
        type: 'plot',
        chapter_id: null, character_ids: [], location_id: null,
        position: 0,
      },
      queuedAt: 300,
    });
    const sentTlCreate = (await getOutboxItem(tKey))!;
    markOutboxCreateInFlight(tKey);
    await queueOfflineDelete({
      id: tKey,
      kind: 'timeline_delete',
      entityId: 'race-tl-1',
      bookId: 'book-1',
      queuedAt: 350,
    });
    unmarkOutboxCreateInFlight(tKey);
    await completeOutboxItem(sentTlCreate);
    expect((await getOutboxItem(tKey))?.kind).toBe('timeline_delete');

    // 3. dismissOfflineConflictByChapter удаляет конфликт удалённой главы
    await recordOfflineConflict({
      bookId: 'book-1',
      chapterId: 'ch-gone',
      chapterTitle: 'Удалённая глава',
      versionLabel: 'Из другого окна · 12:00',
      createdAt: 500,
    });
    await dismissOfflineConflictByChapter('ch-gone');
    expect(await listOfflineConflicts('book-1')).toHaveLength(0);
  });

  it('offlineCharacters.overlay и offlineTimeline.overlay корректно накладывают outbox поверх кэша', async () => {
    const serverChars: Character[] = [
      { id: 'c1', book_id: 'b1', user_id: 'u1', name: 'Старое имя', role: 'protagonist', position: 0 } as Character,
      { id: 'c2', book_id: 'b1', user_id: 'u1', name: 'Удаляемый', role: 'minor', position: 1 } as Character,
    ];
    await upsertOutboxItem({
      id: offlineCharacters.key('c1'),
      kind: 'character_update',
      entityId: 'c1',
      bookId: 'b1',
      patch: { name: 'Новое имя' },
      queuedAt: 10,
    });
    await queueOfflineDelete({
      id: offlineCharacters.key('c2'),
      kind: 'character_delete',
      entityId: 'c2',
      bookId: 'b1',
      queuedAt: 20,
    });
    await upsertOutboxItem({
      id: offlineCharacters.key('c3'),
      kind: 'character_create',
      entityId: 'c3',
      bookId: 'b1',
      payload: {
        id: 'c3',
        name: 'Офлайн-герой',
        role: 'secondary',
        position: 2,
        age: 30,
        quote: '',
        appearance: '',
        personality: '',
        interior_life: '',
        exterior_life: '',
        gap: '',
        backstory: '',
        notes: '',
        avatar_url: null,
        aliases: [],
      },
      queuedAt: 30,
    });

    const outbox = await listOutboxItems('b1');
    const overlaidChars = offlineCharacters.overlay('b1', serverChars, outbox);
    expect(overlaidChars.map((c) => [c.id, c.name])).toEqual([
      ['c1', 'Новое имя'],
      ['c3', 'Офлайн-герой'],
    ]);

    const serverEvents: TimelineEvent[] = [
      { id: 'e1', book_id: 'b1', user_id: 'u1', era: '', title: 'А', description: '', type: 'plot', chapter_id: null, character_ids: [], location_id: null, position: 1, created_at: '2026-01-01', updated_at: '2026-01-01' },
    ];
    await upsertOutboxItem({
      id: offlineTimeline.key('e2'),
      kind: 'timeline_create',
      entityId: 'e2',
      bookId: 'b1',
      payload: { id: 'e2', era: '820', title: 'Б', description: '', type: 'world', chapter_id: null, position: 0 },
      queuedAt: 40,
    });
    const overlaidEvents = offlineTimeline.overlay('b1', serverEvents, await listOutboxItems('b1'));
    expect(overlaidEvents.map((e) => e.id)).toEqual(['e2', 'e1']);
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
      id: offlineChapters.key('c3'),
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
      updatedAt: 'v1',
      fromDraft: true,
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
      updatedAt: 'v1',
    });

    // 4. Появилась свежая правка в outbox → наивысший приоритет
    await upsertOutboxItem({
      id: offlineChapters.key('ch-fb'),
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
      updatedAt: 'v1',
    });

    // 5. Даже в онлайне, пока глава в outbox, отдаём локальный текст без отката на сервер
    setOnline(true);
    expect(await getChapterContentOfflineAware('ch-fb', 'book-1')).toEqual({
      id: 'ch-fb',
      content: '<p>Из outbox</p>',
      updatedAt: 'v1',
    });
  });

  // B-48: отправленный текст уже на сервере; оставшаяся в очереди правка должна считать его своим,
  // иначе следующая отправка примет его за чужой и создаст лишнюю копию «из другого окна».
  it.each([
    ['chapter_update', 'ch-race', offlineChapters.key('ch-race')],
    ['draft_update', 'dr-race', offlineDrafts.key('dr-race')],
  ] as const)('completeOutboxItem: у правки %s, изменённой в полёте, отправленный текст становится «своим»', async (kind, entityId, id) => {
    const queue = (content: string, baseContent: string | null, queuedAt: number) => upsertOutboxItem({
      id, kind, entityId, bookId: 'book-1', patch: { content, words: 1 },
      baseUpdatedAt: 'v1', baseContent, queuedAt,
    });
    await queue('<p>B</p>', '<p>A</p>', 100);
    const sent = (await getOutboxItem(id))!;
    await queue('<p>C</p>', '<p>A</p>', 200);

    await completeOutboxItem(sent);

    const left = await getOutboxItem(id);
    expect(left?.kind).toBe(kind);
    if (left?.kind === 'chapter_update' || left?.kind === 'draft_update') {
      expect(left.patch.content).toBe('<p>C</p>');
      expect(left.sentContent).toBe('<p>B</p>');
      // Пара «updated_at и текст» остаётся от первой правки.
      expect(left.baseUpdatedAt).toBe('v1');
      expect(left.baseContent).toBe('<p>A</p>');
    }
  });

  it('completeOutboxItem: правка без текста (только название) не трогает sentContent', async () => {
    const id = offlineChapters.key('ch-title');
    await upsertOutboxItem({ id, kind: 'chapter_update', entityId: 'ch-title', bookId: 'book-1', patch: { title: 'Один' }, baseUpdatedAt: 'v1', sentContent: '<p>Раньше</p>', queuedAt: 100 });
    const sent = (await getOutboxItem(id))!;
    await upsertOutboxItem({ id, kind: 'chapter_update', entityId: 'ch-title', bookId: 'book-1', patch: { title: 'Два' }, baseUpdatedAt: 'v1', queuedAt: 200 });

    await completeOutboxItem(sent);

    const left = await getOutboxItem(id);
    expect(left?.kind === 'chapter_update' && left.sentContent).toBe('<p>Раньше</p>');
  });
});
