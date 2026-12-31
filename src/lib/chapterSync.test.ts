// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

const session = vi.fn(async (): Promise<boolean> => true);
vi.mock('./supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: (await session()) ? { access_token: 't' } : null } }) },
    // Книга на месте: пропажа главы значит, что удалили её, а не книгу.
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'b1' }, error: null }) }) }) }),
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
const createVersion = vi.fn();
vi.mock('./versions', () => ({ createVersion: (...a: unknown[]) => createVersion(...a) }));

import { sendChapterPatch } from './chapterSync';
import { clearOfflineStore, listOfflineConflicts } from './offlineStore';
import { readWriting, rememberTyping } from './writingPlace';

const meta = (updated_at: string) => ({ id: 'c1', book_id: 'b1', updated_at, words: 2 });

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

beforeEach(async () => {
  await clearOfflineStore();
  [updateChapterMeta, getChapterState, createChapter, createVersion].forEach((f) => f.mockReset());
  session.mockReset().mockResolvedValue(true);
});

describe('sendChapterPatch', () => {
  it('пишет текст с блокировкой по updated_at', async () => {
    updateChapterMeta.mockResolvedValue(meta('t1'));
    await expect(send()).resolves.toEqual({ status: 'saved', meta: meta('t1'), conflict: false });
    expect(updateChapterMeta).toHaveBeenCalledWith('c1', { content: '<p>Мой текст</p>', words: 2 }, 't0');
  });

  // Замена по книге и восстановленная версия меняют главы, где автор не писал: «Продолжить писать» туда не ведёт.
  it('своя запись текста не выдаётся за работу с другого устройства, правка статуса не в счёт', async () => {
    rememberTyping('b1', 'c9', { before: 'тут', after: '', offset: 3 }, { c1: 7, c9: 1 });
    updateChapterMeta.mockResolvedValue(meta('t1'));
    await send({ patch: { status: 'done' } });
    expect(readWriting('b1')?.typed?.words.c1).toBe(7);
    await send();
    expect(readWriting('b1')?.typed).toMatchObject({ key: 'c9', words: { c1: 2, c9: 1 } });
  });

  it('при конфликте сохраняет чужой текст версией, пишет журнал и затем наш текст', async () => {
    updateChapterMeta.mockResolvedValueOnce(null).mockResolvedValueOnce(meta('t2'));
    getChapterState.mockResolvedValue({ content: '<p>Чужой текст</p>', updated_at: 't1' });

    await expect(send()).resolves.toEqual({ status: 'saved', meta: meta('t2'), conflict: true });
    expect(createVersion).toHaveBeenCalledWith('c1', 'u1', '<p>Чужой текст</p>', 2, 'manual', expect.stringMatching(/^Из другого окна/));
    expect(updateChapterMeta).toHaveBeenLastCalledWith('c1', { content: '<p>Мой текст</p>', words: 2 }, 't1');
    const conflicts = await listOfflineConflicts('b1');
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].chapterTitle).toBe('Глава 1');
  });

  // conflict включает сообщение «их версия сохранена в „Версиях“» — без версии оно ложное.
  it('на сервере тот же текст: ни версии, ни сообщения о конфликте', async () => {
    updateChapterMeta.mockResolvedValueOnce(null).mockResolvedValueOnce(meta('t2'));
    getChapterState.mockResolvedValue({ content: '<p>Мой текст</p>' });

    await expect(send()).resolves.toMatchObject({ status: 'saved', conflict: false });
    expect(createVersion).not.toHaveBeenCalled();
  });

  it('переименование удалённой главы: gone, а не вечное ожидание в очереди', async () => {
    updateChapterMeta.mockResolvedValue(null);
    getChapterState.mockResolvedValue(null);
    await expect(send({ patch: { title: 'Новое' } })).resolves.toEqual({ status: 'gone', bookUnavailable: false, rescued: null });
  });

  it('две отправки одной правки не сохраняют чужой текст дважды', async () => {
    let server = '<p>Чужой текст</p>';
    updateChapterMeta.mockImplementation(async (_id: string, patch: { content: string }, base?: string) => {
      await Promise.resolve();
      if (base && base !== 't2') return null;
      server = patch.content;
      return meta('t2');
    });
    getChapterState.mockImplementation(async () => ({ content: server, updated_at: 't2' }));
    createVersion.mockImplementation(async () => { await new Promise((r) => setTimeout(r, 5)); });

    const results = await Promise.all([send(), send()]);

    // Вторым идёт редактор: о сохранённой первым версии он тоже должен сообщить.
    expect(results).toMatchObject([{ status: 'saved', conflict: true }, { status: 'saved', conflict: true }]);
    expect(createVersion).toHaveBeenCalledTimes(1);
    expect(await listOfflineConflicts('b1')).toHaveLength(1);
  });

  it('отменённая, пока ждала очереди, отправка ничего не пишет', async () => {
    let release = () => {};
    updateChapterMeta.mockImplementationOnce(
      () => new Promise((resolve) => { release = () => resolve(meta('t1')); }),
    );
    let cancelled = false;

    const first = send();
    const second = send({ isCancelled: () => cancelled });
    cancelled = true;
    release();

    await expect(first).resolves.toMatchObject({ status: 'saved' });
    await expect(second).resolves.toEqual({ status: 'cancelled' });
    expect(updateChapterMeta).toHaveBeenCalledTimes(1);
  });

  it('сообщает, что главы больше нет', async () => {
    updateChapterMeta.mockResolvedValue(null);
    getChapterState.mockResolvedValue(null);
    // Набранное равно тому, что было на сервере: спасать нечего.
    await expect(send({ knownServerContent: '<p>Мой текст</p>' }))
      .resolves.toEqual({ status: 'gone', bookUnavailable: false, rescued: null });
  });

  it('без сессии не считает 0 строк конфликтом, а бросает ошибку для повтора', async () => {
    session.mockResolvedValue(false);
    updateChapterMeta.mockResolvedValue(null);
    await expect(send()).rejects.toThrow('Auth session not ready');
    expect(getChapterState).not.toHaveBeenCalled();
  });

  it('прекращает работу, если отправку отменили во время запроса', async () => {
    let cancelled = false;
    updateChapterMeta.mockImplementation(async () => { cancelled = true; return null; });
    await expect(send({ isCancelled: () => cancelled })).resolves.toEqual({ status: 'cancelled' });
    expect(getChapterState).not.toHaveBeenCalled();
  });

  it('создаёт главу из очереди с патчем поверх payload', async () => {
    createChapter.mockResolvedValue({ ...meta('t1'), content: '<p>x</p>' });
    const queuedCreate = { id: 'c1', title: 'Глава 1', position: 0, content: '', words: 0, status: 'draft' as const, synopsis: '' };

    await expect(send({ queuedCreate })).resolves.toEqual({ status: 'saved', meta: meta('t1'), conflict: false });
    expect(createChapter).toHaveBeenCalledWith('b1', 'u1', { ...queuedCreate, content: '<p>Мой текст</p>', words: 2, id: 'c1' });
    expect(updateChapterMeta).not.toHaveBeenCalled();
  });

  it('метаданные без текста пишет без блокировки; глава на месте — правка остаётся в очереди', async () => {
    updateChapterMeta.mockResolvedValue(null);
    getChapterState.mockResolvedValue({ content: '', updated_at: 't1' });
    await expect(send({ patch: { title: 'Новое' } })).resolves.toEqual({ status: 'unsaved' });
    expect(updateChapterMeta).toHaveBeenCalledWith('c1', { title: 'Новое' }, undefined);
  });
  describe('knownServerContent: сдвиг updated_at правкой метаданных', () => {
    it('тот же текст на сервере: без версии и журнала, запись с условием на свежий updated_at', async () => {
      updateChapterMeta.mockResolvedValueOnce(null).mockResolvedValueOnce(meta('t3'));
      getChapterState.mockResolvedValue({ content: '<p>Было</p>', updated_at: 't2' });

      await expect(send({ knownServerContent: '<p>Было</p>' }))
        .resolves.toEqual({ status: 'saved', meta: meta('t3'), conflict: false });
      expect(createVersion).not.toHaveBeenCalled();
      expect(await listOfflineConflicts('b1')).toHaveLength(0);
      expect(updateChapterMeta).toHaveBeenLastCalledWith('c1', { content: '<p>Мой текст</p>', words: 2 }, 't2');
    });

    it('чужой текст на сервере: прежний путь конфликта', async () => {
      updateChapterMeta.mockResolvedValueOnce(null).mockResolvedValueOnce(meta('t3'));
      getChapterState.mockResolvedValue({ content: '<p>Чужой</p>', updated_at: 't2' });

      await expect(send({ knownServerContent: '<p>Было</p>' }))
        .resolves.toEqual({ status: 'saved', meta: meta('t3'), conflict: true });
      expect(createVersion).toHaveBeenCalledTimes(1);
      expect(updateChapterMeta).toHaveBeenLastCalledWith('c1', { content: '<p>Мой текст</p>', words: 2 }, 't2');
    });

    it('после копии чужого текста записал кто-то ещё: его текст не затирается, отправка повторится', async () => {
      let server = { content: '<p>Чужой первый</p>', updated_at: 't2' };
      getChapterState.mockImplementation(async () => ({ ...server }));
      createVersion.mockImplementation(async () => {
        server = { content: '<p>Чужой второй</p>', updated_at: 't3' };
      });
      updateChapterMeta.mockImplementation(async (_id: string, patch: { content: string }, base?: string) => {
        if (base && base !== server.updated_at) return null;
        server = { content: patch.content, updated_at: 't4' };
        return meta('t4');
      });

      await expect(send()).resolves.toEqual({ status: 'unsaved' });
      expect(server.content).toBe('<p>Чужой второй</p>');
    });

    it('чужой текст успел записаться между чтением и записью: повтор позже, ничего не затёрто', async () => {
      updateChapterMeta.mockResolvedValue(null);
      getChapterState.mockResolvedValue({ content: '<p>Было</p>', updated_at: 't2' });

      await expect(send({ knownServerContent: '<p>Было</p>' })).resolves.toEqual({ status: 'unsaved' });
      expect(updateChapterMeta).toHaveBeenCalledTimes(2);
      expect(createVersion).not.toHaveBeenCalled();
    });

    it('пустой текст тоже считается знанием о сервере', async () => {
      updateChapterMeta.mockResolvedValueOnce(null).mockResolvedValueOnce(meta('t3'));
      getChapterState.mockResolvedValue({ content: '', updated_at: 't2' });
      await expect(send({ knownServerContent: '' })).resolves.toMatchObject({ status: 'saved', conflict: false });
    });
  });
});
