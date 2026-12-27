// @vitest-environment jsdom
// L-17: правке некуда писаться — главу удалили или книга больше недоступна.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { QueryClient } from '@tanstack/react-query';

let bookVisible = true;
vi.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) },
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: table === 'books' && bookVisible ? { id: 'b1' } : null, error: null }),
        }),
      }),
    }),
  },
}));

const updateChapterMeta = vi.fn();
const getChapterState = vi.fn();
const createChapter = vi.fn();
vi.mock('./chapters', async (orig) => ({
  ...(await orig<typeof import('./chapters')>()),
  updateChapterMeta: (...a: unknown[]) => updateChapterMeta(...a),
  getChapterState: (...a: unknown[]) => getChapterState(...a),
  createChapter: (...a: unknown[]) => createChapter(...a),
}));

const rescueDeletedScene = vi.fn();
const createDraftScene = vi.fn();
const getDraftScene = vi.fn();
const updateDraftSceneIfUnchanged = vi.fn();
vi.mock('./draftScenes', async (orig) => ({
  ...(await orig<typeof import('./draftScenes')>()),
  rescueDeletedScene: (...a: unknown[]) => rescueDeletedScene(...a),
  createDraftScene: (...a: unknown[]) => createDraftScene(...a),
  getDraftScene: (...a: unknown[]) => getDraftScene(...a),
  updateDraftSceneIfUnchanged: (...a: unknown[]) => updateDraftSceneIfUnchanged(...a),
}));

import { sendChapterPatch, sendDraftPatch } from './chapterSync';
import { hasDrafts, listDraftsAside, listLostTexts, readDraft, setDraftAside, writeDraft } from './chapterDrafts';
import { forgetDeletedChapter } from './chapters';
import { clearOfflineStore, forgetBookOnDevice, listOutboxItems, upsertOutboxItem, type OutboxItem } from './offlineStore';
import { replayOutboxItem } from './offlineSync';

const scene = { id: 's1', book_id: 'b1', title: 'Глава 1 (спасённый текст)', content: '<p>Мой текст</p>', updated_at: 'v1' };
const forbidden = Object.assign(new Error('new row violates row-level security policy'), { code: '42501' });

function send(overrides: Partial<Parameters<typeof sendChapterPatch>[0]> = {}) {
  return sendChapterPatch({
    id: 'c1',
    bookId: 'b1',
    userId: 'u1',
    patch: { content: '<p>Мой текст</p>', words: 2 },
    baseUpdatedAt: 't0',
    chapterTitle: () => 'Глава 1',
    ...overrides,
  });
}

const replay = (item: OutboxItem) =>
  replayOutboxItem(item, { userId: 'u1', pendingChapterCreateIds: new Set(), queryClient: { getQueryData: () => undefined, invalidateQueries: async () => {} } as unknown as QueryClient });

beforeEach(async () => {
  localStorage.clear();
  await clearOfflineStore();
  bookVisible = true;
  [updateChapterMeta, getChapterState, createChapter, rescueDeletedScene, createDraftScene, getDraftScene, updateDraftSceneIfUnchanged]
    .forEach((f) => f.mockReset());
  updateChapterMeta.mockResolvedValue(null);
  getChapterState.mockResolvedValue(null);
  getDraftScene.mockResolvedValue(null);
});

describe('удалённая глава', () => {
  it('набранный текст сохраняется свободной сценой', async () => {
    rescueDeletedScene.mockResolvedValue(scene);

    await expect(send()).resolves.toEqual({ status: 'gone', bookUnavailable: false, rescued: scene });

    expect(rescueDeletedScene).toHaveBeenCalledWith(
      { id: 'c1', book_id: 'b1', title: 'Глава 1', content: '<p>Мой текст</p>', position: 0 },
      'u1', expect.any(Function), 'chapter-elsewhere',
    );
    expect(listLostTexts()).toEqual([]);
  });

  it('нового текста нет — возвращать удалённое незачем', async () => {
    await expect(send({ knownServerContent: '<p>Мой текст</p>' }))
      .resolves.toEqual({ status: 'gone', bookUnavailable: false, rescued: null });
    expect(rescueDeletedScene).not.toHaveBeenCalled();
  });

  it('дописанное после спасения идёт в ту же сцену, а не в новую копию', async () => {
    const longer = { ...scene, content: '<p>Мой</p>', updated_at: 'v2' };
    updateDraftSceneIfUnchanged.mockResolvedValue(longer);

    await expect(send({ patch: { content: '<p>Мой</p>' }, rescuedInto: scene as never }))
      .resolves.toEqual({ status: 'gone', bookUnavailable: false, rescued: longer });

    expect(updateDraftSceneIfUnchanged).toHaveBeenCalledWith('s1', expect.objectContaining({ content: '<p>Мой</p>' }), 'v1');
    expect(rescueDeletedScene).not.toHaveBeenCalled();
  });

  it('спасённую сцену тоже удалили, а нового текста нет — книга не объявляется недоступной', async () => {
    updateDraftSceneIfUnchanged.mockResolvedValue(null);

    await expect(send({ rescuedInto: scene as never }))
      .resolves.toEqual({ status: 'gone', bookUnavailable: false, rescued: null });
  });
});

describe('свободная сцена, удалённая в другом месте', () => {
  const sendScene = (content: string) => sendDraftPatch({
    id: 'd1', bookId: 'b1', userId: 'u1', patch: { content }, baseUpdatedAt: 't0', knownServerContent: '<p>Было</p>', title: 'Сцена',
  });

  it('сцена из одной картинки спасается так же, как текст', async () => {
    rescueDeletedScene.mockResolvedValue(scene);
    const image = '<img src="https://x/map.png"><p></p>';
    await expect(sendScene(image)).resolves.toEqual({ status: 'gone', rescued: scene });
    expect(rescueDeletedScene.mock.calls[0][0]).toMatchObject({ content: image });
  });

  it('пустую возвращать незачем', async () => {
    await expect(sendScene('<p></p><p><br></p>')).resolves.toEqual({ status: 'gone', rescued: null });
    expect(rescueDeletedScene).not.toHaveBeenCalled();
  });
});

describe('книга больше недоступна', () => {
  beforeEach(() => { bookVisible = false; });
  afterEach(() => { vi.restoreAllMocks(); });

  // Копию в памяти вкладки перезагрузка сотрёт: пока на диск не записалось, остальное не трогаем.
  const fillStorage = () => {
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.startsWith('as-draft:lost:')) throw new DOMException('full', 'QuotaExceededError');
      setItem.call(this, key, value);
    });
  };

  it.each([
    ['правка главы', { kind: 'chapter_update', patch: { content: '<p>Мой текст</p>' }, baseUpdatedAt: 't0' }],
    ['новая глава', { kind: 'chapter_create', payload: { title: 'Глава 1', content: '<p>Мой текст</p>' } }],
    ['свободная сцена', { kind: 'draft_update', patch: { content: '<p>Мой текст</p>' }, baseUpdatedAt: 't0' }],
  ])('хранилище переполнено, %s: запись остаётся в очереди, черновик цел', async (_name, fields) => {
    createChapter.mockRejectedValue(forbidden);
    updateDraftSceneIfUnchanged.mockResolvedValue(null);
    writeDraft('c1', '<p>Мой текст</p>', 't0');
    const item = { id: 'k1', entityId: 'c1', bookId: 'b1', queuedAt: 1, ...fields } as unknown as OutboxItem;
    await upsertOutboxItem(item);
    fillStorage();

    await expect(replay(item)).rejects.toThrow('full');

    expect(await listOutboxItems()).toHaveLength(1);
    expect(readDraft('c1')?.content).toBe('<p>Мой текст</p>');
    // Пока вкладка открыта, автор всё равно видит текст и может его скопировать.
    expect(listLostTexts()).toEqual([expect.objectContaining({ content: '<p>Мой текст</p>' })]);
  });

  it('текст главы остаётся на устройстве, и о нём помнит выход из аккаунта', async () => {
    await expect(send()).resolves.toEqual({ status: 'gone', bookUnavailable: true, rescued: null });

    expect(listLostTexts()).toEqual([
      expect.objectContaining({ id: 'c1', bookId: 'b1', kind: 'chapter', title: 'Глава 1', content: '<p>Мой текст</p>' }),
    ]);
    expect(hasDrafts()).toBe(true);
    expect(rescueDeletedScene).not.toHaveBeenCalled();
  });

  it('новая глава, не успевшая уйти на сервер', async () => {
    createChapter.mockRejectedValue(forbidden);

    await expect(send({ patch: {}, queuedCreate: { id: 'c1', title: 'Новая', content: '<p>Из метро</p>' } as never }))
      .resolves.toEqual({ status: 'gone', bookUnavailable: true, rescued: null });

    expect(listLostTexts()).toEqual([expect.objectContaining({ id: 'c1', content: '<p>Из метро</p>' })]);
  });

  it('свободная сцена не повторяется вечно, а остаётся на устройстве', async () => {
    await expect(sendDraftPatch({ id: 'd1', bookId: 'b1', userId: 'u1', patch: { content: '<p>Набросок</p>' }, title: 'Сцена' }))
      .resolves.toEqual({ status: 'gone', rescued: null, bookUnavailable: true });

    expect(listLostTexts()).toEqual([expect.objectContaining({ id: 'd1', kind: 'scene', title: 'Сцена', content: '<p>Набросок</p>' })]);
    expect(rescueDeletedScene).not.toHaveBeenCalled();
  });

  it('новая свободная сцена, не успевшая уйти на сервер', async () => {
    createDraftScene.mockRejectedValue(forbidden);

    await expect(sendDraftPatch({
      id: 'd1', bookId: 'b1', userId: 'u1', patch: {}, queuedCreate: { id: 'd1', title: 'Сцена', content: '<p>Набросок</p>' } as never,
    })).resolves.toEqual({ status: 'gone', rescued: null, bookUnavailable: true });

    expect(listLostTexts()).toEqual([expect.objectContaining({ id: 'd1', content: '<p>Набросок</p>' })]);
  });

  it('удаление книги с этого устройства убирает и отложенный текст', async () => {
    await send();
    await forgetBookOnDevice('b1', []);
    expect(listLostTexts()).toEqual([]);
  });
});

describe('черновик, отложенный из-за расхождения с сервером', () => {
  const draft = { content: '<p>Разошедшийся</p>', base: 't0', savedAt: 1 };

  it('удаление книги с этого устройства убирает и его', async () => {
    setDraftAside('c1', draft);
    await forgetBookOnDevice('b1', ['c1']);
    expect(hasDrafts()).toBe(false);
  });

  it('глава ушла в корзину — он остаётся', () => {
    setDraftAside('c1', draft);
    forgetDeletedChapter('c1');
    expect(listDraftsAside('c1')).toHaveLength(1);
  });
});

it('создание упало при доступной книге — это ошибка для повтора', async () => {
  createChapter.mockRejectedValue(forbidden);
  await expect(send({ queuedCreate: { id: 'c1', title: 'Новая', content: '' } as never })).rejects.toBe(forbidden);
  expect(listLostTexts()).toEqual([]);
});

describe('фоновая отправка', () => {
  const update: OutboxItem = {
    id: 'chapter:c1', kind: 'chapter_update', entityId: 'c1', bookId: 'b1',
    patch: { content: '<p>Мой текст</p>' }, baseUpdatedAt: 't0', queuedAt: 1,
  };

  it('удалённая глава: правка не выбрасывается, а становится сценой', async () => {
    rescueDeletedScene.mockResolvedValue(scene);
    writeDraft('c1', '<p>Мой текст</p>', 't0');

    await expect(replay(update)).resolves.toBe('chapter');

    expect(rescueDeletedScene).toHaveBeenCalled();
    expect(readDraft('c1')).toBeNull();
  });

  it('новая глава в удалённой книге не пропадает молча', async () => {
    bookVisible = false;
    createChapter.mockRejectedValue(Object.assign(new Error('fk'), { code: '23503' }));

    await replay({
      id: 'chapter:c1', kind: 'chapter_create', entityId: 'c1', bookId: 'b1', queuedAt: 1,
      payload: { id: 'c1', title: 'Новая', content: '<p>Из метро</p>' } as never,
    });

    expect(listLostTexts()).toEqual([expect.objectContaining({ id: 'c1', content: '<p>Из метро</p>' })]);
  });
});
