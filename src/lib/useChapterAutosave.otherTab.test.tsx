// @vitest-environment jsdom
// Открытую главу переписали не здесь (другая вкладка, другое устройство): чистый редактор берёт
// новый текст и новую точку отсчёта, редактор с несохранённой правкой только предупреждает (B-49).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChapterMeta, ChapterPatch } from './chapters';

vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: { access_token: 't' } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}));

type ServerState = { content: string; updated_at: string };
const updateChapterMeta = vi.fn<(id: string, patch: ChapterPatch, expected?: string | null) => Promise<ChapterMeta | null>>();
const getChapterStateIfChanged = vi.fn<(id: string, since: string) => Promise<ServerState | null>>();
const createChapter = vi.fn<(bookId: string, userId: string, patch: { content?: string }) => Promise<ChapterMeta & { content: string }>>();
const createDraftScene = vi.fn<(bookId: string, userId: string, patch: { content?: string }) => Promise<unknown>>();
const updateDraftSceneIfUnchanged = vi.fn<(id: string, patch: { content?: string }, expected: string) => Promise<unknown>>();
vi.mock('./draftScenes', async (orig) => ({
  ...(await orig<typeof import('./draftScenes')>()),
  createDraftScene: (b: string, u: string, patch: { content?: string }) => createDraftScene(b, u, patch),
  updateDraftSceneIfUnchanged: (id: string, patch: { content?: string }, expected: string) => updateDraftSceneIfUnchanged(id, patch, expected),
}));
vi.mock('./chapters', async (orig) => ({
  ...(await orig<typeof import('./chapters')>()),
  createChapter: (b: string, u: string, patch: { content?: string }) => createChapter(b, u, patch),
  updateChapterMeta: (id: string, patch: ChapterPatch, expected?: string | null) => updateChapterMeta(id, patch, expected),
  getChapterStateIfChanged: (id: string, since: string) => getChapterStateIfChanged(id, since),
}));
vi.mock('./versions', () => ({ createVersion: () => Promise.resolve() }));
vi.mock('./crossrefs', () => ({
  listMatchableCharacters: () => Promise.resolve([]),
  syncBacklinks: () => Promise.resolve(),
}));
vi.mock('./books', async (orig) => ({
  ...(await orig<typeof import('./books')>()),
  recordWritingProgress: () => Promise.resolve(0),
}));

// Без IndexedDB (по умолчанию в jsdom) очередь живёт только в памяти вкладки.
let storageState = 'ready';
vi.mock('./offlineStore', async (orig) => ({
  ...(await orig<typeof import('./offlineStore')>()),
  getOfflineStorageState: () => storageState,
}));

import { useChapterAutosave, type ChapterAutosave } from './useChapterAutosave';
import { flushBookAutosave } from './bookSearchStore';
import { QUERY_KEYS } from './queries';
import { clearOfflineStore, getOutboxItem, upsertOutboxItem } from './offlineStore';
import { offlineChapters, offlineDrafts } from './offlineEntities';

const meta = (updated_at: string): ChapterMeta => ({
  id: 'c1', book_id: 'b1', user_id: 'u1', title: 'Глава', position: 0, synopsis: '',
  words: 1, status: 'draft', created_at: '2026-01-01T00:00:00Z', updated_at,
});

const OLD = '<p>Текст</p>';
const THEIRS = '<p>Текст из другой вкладки</p>';

let root: Root;
let api: ChapterAutosave;
let qc: QueryClient;

function Harness() {
  api = useChapterAutosave({ bookId: 'b1', userId: 'u1', isPro: true });
  return null;
}

beforeEach(async () => {
  vi.useFakeTimers();
  storageState = 'ready';
  localStorage.clear();
  await clearOfflineStore();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
  updateChapterMeta.mockReset().mockResolvedValue(meta('v3'));
  createChapter.mockReset().mockResolvedValue({ ...meta('v3'), content: '' });
  const written = { id: 'd1', book_id: 'b1', title: 'Сцена', content: '', words: 0, position: 0, updated_at: 'v3' };
  createDraftScene.mockReset().mockResolvedValue(written);
  updateDraftSceneIfUnchanged.mockReset().mockResolvedValue(written);
  getChapterStateIfChanged.mockReset().mockResolvedValue({ content: THEIRS, updated_at: 'v2' });
  qc = new QueryClient();
  qc.setQueryData(QUERY_KEYS.chapters('b1'), [meta('v1')]);
  qc.setQueryData(QUERY_KEYS.chapterContent('c1'), { id: 'c1', content: OLD, updatedAt: 'v1' });
  root = createRoot(document.createElement('div'));
  act(() => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness))); });
  act(() => { api.trackShownChapter('c1', { content: OLD, updatedAt: 'v1' }); });
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

const refresh = (show: (content: string) => boolean) => act(() => api.refreshShownChapter('c1', show));
const type = (content: string) => act(() => { api.scheduleContent('c1', content); });
/** Отправляет очередь и возвращает updated_at, с условием на который ушла запись. */
const sentBase = async () => {
  await act(async () => { await api.flush(); });
  return updateChapterMeta.mock.calls.at(-1)?.[2];
};

describe('главу переписали не здесь', () => {
  it('ничего не набрано: редактор берёт новый текст, и следующая правка пишется поверх него', async () => {
    const show = vi.fn(() => true);
    await refresh(show);

    expect(show).toHaveBeenCalledExactlyOnceWith(THEIRS);
    expect(getChapterStateIfChanged).toHaveBeenCalledWith('c1', 'v1');
    expect(qc.getQueryData(QUERY_KEYS.chapterContent('c1'))).toEqual({ id: 'c1', content: THEIRS, updatedAt: 'v2' });
    expect(qc.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('b1'))?.[0].words).toBe(4);
    expect(api.notice).toContain('Текст главы обновлён');

    type('<p>Текст из другой вкладки и отсюда</p>');
    expect(await sentBase()).toBe('v2');
  });

  it('ждёт отправки только название — текст всё равно берётся', async () => {
    act(() => { api.schedule('c1', { title: 'Новое название' }); });
    const show = vi.fn(() => true);
    await refresh(show);
    expect(show).toHaveBeenCalledExactlyOnceWith(THEIRS);
  });

  it('набранное ещё не отправлено: текст не заменяется, автор предупреждён', async () => {
    type('<p>Текст отсюда</p>');
    const show = vi.fn(() => true);
    await refresh(show);

    expect(show).not.toHaveBeenCalled();
    expect(api.notice).toContain('изменили в другом окне');
    // Точка отсчёта прежняя: при отправке чужой вариант уйдёт в «Версии», а не пропадёт.
    expect(await sentBase()).toBe('v1');
  });

  it('набирать начали, пока шёл запрос: ответ не трогает редактор', async () => {
    let reply!: (state: ServerState) => void;
    getChapterStateIfChanged.mockImplementationOnce(() => new Promise((resolve) => { reply = resolve; }));
    const show = vi.fn(() => true);
    let done!: Promise<void>;
    await act(async () => { done = api.refreshShownChapter('c1', show); });
    type('<p>Текст отсюда</p>');
    await act(async () => { reply({ content: THEIRS, updated_at: 'v2' }); await done; });

    expect(show).not.toHaveBeenCalled();
    expect(await sentBase()).toBe('v1');
  });

  it('сдвинулся только updated_at: редактор не трогается, точка отсчёта новая', async () => {
    getChapterStateIfChanged.mockResolvedValue({ content: OLD, updated_at: 'v2' });
    const show = vi.fn(() => true);
    await refresh(show);

    expect(show).not.toHaveBeenCalled();
    expect(api.notice).toBeNull();
    type('<p>Текст отсюда</p>');
    expect(await sentBase()).toBe('v2');
  });

  it('редактор текст не принял: точка отсчёта прежняя', async () => {
    await refresh(() => false);
    type('<p>Текст отсюда</p>');
    expect(await sentBase()).toBe('v1');
  });

  it('два сигнала подряд: второй смотрит уже от нового текста и берёт самый свежий', async () => {
    const LATEST = '<p>Самый свежий</p>';
    getChapterStateIfChanged
      .mockResolvedValueOnce({ content: THEIRS, updated_at: 'v2' })
      .mockResolvedValueOnce({ content: LATEST, updated_at: 'v3' });
    const show = vi.fn((_content: string) => true);
    await act(async () => {
      await Promise.all([api.refreshShownChapter('c1', show), api.refreshShownChapter('c1', show)]);
    });

    expect(getChapterStateIfChanged.mock.calls.map((c) => c[1])).toEqual(['v1', 'v2']);
    expect(show).toHaveBeenLastCalledWith(LATEST);
  });

  it('без сети не спрашивает; ошибка запроса не выходит наружу', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    await refresh(() => true);
    expect(getChapterStateIfChanged).not.toHaveBeenCalled();

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    getChapterStateIfChanged.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(refresh(() => true)).resolves.not.toThrow();
  });
});

// Две вкладки без сети делят одну запись очереди: вкладка, в которой ничего не набрано, берёт
// набранное в другой, иначе первая же буква в ней легла бы поверх и стёрла тот текст.
describe('в другой вкладке набрали без сети', () => {
  const T0 = '2026-01-01T10:00:00Z';
  const T1 = '2026-01-02T10:00:00Z';
  const FIRST = '<p>Текст и начало</p>';
  const LONGER = '<p>Текст и начало, и продолжение</p>';
  const network = (online: boolean) => Object.defineProperty(navigator, 'onLine', { value: online, configurable: true, writable: true });

  const otherTabTypes = (content: string, base = T1) => act(() => upsertOutboxItem({
    id: offlineChapters.key('c1'), kind: 'chapter_update', entityId: 'c1', bookId: 'b1',
    patch: { content, words: 3 }, baseUpdatedAt: base, baseContent: OLD, queuedAt: Date.now(),
  }));
  const queuedText = async () => {
    const item = await getOutboxItem(offlineChapters.key('c1'));
    return item?.kind === 'chapter_update' ? item.patch.content : undefined;
  };
  const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
  const reopen = () => {
    act(() => root.unmount());
    root = createRoot(document.createElement('div'));
    act(() => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness))); });
  };

  beforeEach(() => {
    act(() => { api.trackShownChapter('c1', { content: OLD, updatedAt: T1 }); });
    network(false);
  });

  it('здесь ничего не набрано: редактор берёт текст из очереди, и правка отсюда его содержит', async () => {
    await otherTabTypes(FIRST);
    const show = vi.fn(() => true);
    await refresh(show);

    expect(show).toHaveBeenCalledExactlyOnceWith(FIRST);
    expect(api.notice).toContain('в другой вкладке');
    expect(getChapterStateIfChanged).not.toHaveBeenCalled();
    type(LONGER);
    await settle();
    expect(await queuedText()).toBe(LONGER);
    network(true);
    expect(await sentBase()).toBe(T1);
  });

  it('здесь уже набрано: свой текст на экране не заменяется', async () => {
    type('<p>Текст отсюда</p>');
    await settle();
    await otherTabTypes(FIRST);
    const show = vi.fn(() => true);
    await refresh(show);
    expect(show).not.toHaveBeenCalled();
  });

  it('запись набрана поверх версии старше показанной: редактор не откатывается', async () => {
    await otherTabTypes(FIRST, T0);
    const show = vi.fn(() => true);
    await refresh(show);
    expect(show).not.toHaveBeenCalled();
  });

  it('сеть вернулась раньше, чем вкладку открыли: редактор получает текст из очереди до отправки', async () => {
    const show = vi.fn(() => true);
    await refresh(show);
    await otherTabTypes(FIRST);
    network(true);
    await act(async () => { window.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(2_000); });

    expect(show).toHaveBeenCalledExactlyOnceWith(FIRST);
    expect(updateChapterMeta).toHaveBeenCalledWith('c1', expect.objectContaining({ content: FIRST }), T1);
  });

  it('закрытие вкладки, где ничего не набрано, не возвращает в очередь прежний текст', async () => {
    await otherTabTypes(FIRST);
    reopen();
    await settle();
    await otherTabTypes(LONGER);
    await act(async () => {
      window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(await queuedText()).toBe(LONGER);
  });

  it('и при отправке такая вкладка шлёт самый свежий текст из очереди', async () => {
    await otherTabTypes(FIRST);
    reopen();
    await settle();
    await otherTabTypes(LONGER);
    network(true);
    await act(async () => { window.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(2_000); });
    expect(updateChapterMeta.mock.calls.at(-1)?.[1]).toMatchObject({ content: LONGER });
  });

  const goOnline = async () => {
    network(true);
    await act(async () => { window.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(2_000); });
  };
  const createdOffline = (content: string) => act(() => upsertOutboxItem({
    id: offlineChapters.key('c1'), kind: 'chapter_create', entityId: 'c1', bookId: 'b1',
    payload: { id: 'c1', title: 'Глава', position: 0, content, words: 3, status: 'draft', synopsis: '' },
    queuedAt: Date.now(),
  }));

  it('глава создана без сети: вкладка без своих правок создаёт её с самым свежим текстом', async () => {
    await createdOffline(FIRST);
    reopen();
    await settle();
    await otherTabTypes(LONGER);
    await goOnline();
    expect(createChapter).toHaveBeenCalledExactlyOnceWith('b1', 'u1', expect.objectContaining({ content: LONGER }));
  });

  it('глава создана без сети: редактор такой вкладки берёт набранное в другой', async () => {
    await createdOffline(FIRST);
    reopen();
    act(() => { api.trackShownChapter('c1', { content: FIRST }); });
    await settle();
    await otherTabTypes(LONGER);
    const show = vi.fn(() => true);
    await refresh(show);
    expect(show).toHaveBeenCalledExactlyOnceWith(LONGER);
    expect((await getOutboxItem(offlineChapters.key('c1')))?.kind).toBe('chapter_create');
  });

  const sceneCreated = (content: string) => act(() => upsertOutboxItem({
    id: offlineDrafts.key('d1'), kind: 'draft_create', entityId: 'd1', bookId: 'b1',
    payload: { id: 'd1', title: 'Сцена', content, words: 3, position: 0 }, queuedAt: Date.now(),
  }));
  const sceneTyped = (content: string) => act(() => upsertOutboxItem({
    id: offlineDrafts.key('d1'), kind: 'draft_update', entityId: 'd1', bookId: 'b1',
    patch: { content, words: 3 }, baseUpdatedAt: T1, baseContent: OLD, queuedAt: Date.now(),
  }));

  it('свободная сцена создана без сети: вкладка без своих правок создаёт её с самым свежим текстом', async () => {
    await sceneCreated(FIRST);
    reopen();
    await settle();
    await sceneTyped(LONGER);
    await goOnline();
    expect(createDraftScene).toHaveBeenCalledExactlyOnceWith('b1', 'u1', expect.objectContaining({ content: LONGER }));
  });

  it('правка сцены: вкладка без своих правок шлёт самый свежий текст из очереди', async () => {
    await sceneTyped(FIRST);
    reopen();
    await settle();
    await sceneTyped(LONGER);
    await goOnline();
    expect(updateDraftSceneIfUnchanged).toHaveBeenCalledExactlyOnceWith('d1', expect.objectContaining({ content: LONGER }), T1);
  });

  it('закрытие такой вкладки не оставляет на следующий запуск прежний текст сцены', async () => {
    await sceneTyped(FIRST);
    reopen();
    await settle();
    await sceneTyped(LONGER);
    await act(async () => { window.dispatchEvent(new Event('beforeunload', { cancelable: true })); });
    expect(localStorage.getItem('as-draft:scene:d1')).toBeNull();
  });

  it('сцену, набранную здесь, закрытие вкладки по-прежнему сохраняет на следующий запуск', async () => {
    act(() => { api.scheduleDraft('d1', { content: FIRST }); });
    await act(async () => { window.dispatchEvent(new Event('beforeunload', { cancelable: true })); });
    expect(localStorage.getItem('as-draft:scene:d1')).toContain('начало');
  });

  it('без IndexedDB отложенная копия сцены остаётся на следующий запуск и у вкладки без своих правок', async () => {
    storageState = 'absent';
    await sceneTyped(FIRST);
    reopen();
    await settle();
    await act(async () => { window.dispatchEvent(new Event('beforeunload', { cancelable: true })); });
    expect(localStorage.getItem('as-draft:scene:d1')).toContain('начало');
  });

  it('поиск по книге из такой вкладки не возвращает в очередь прежний текст сцены', async () => {
    await sceneTyped(FIRST);
    reopen();
    await settle();
    await sceneTyped(LONGER);
    await act(async () => { await flushBookAutosave('b1'); });
    expect(await getOutboxItem(offlineDrafts.key('d1'))).toMatchObject({ patch: { content: LONGER } });
  });

  // Редактор сцены набранное в другой вкладке не подхватывает: отправив чужой текст, эта вкладка
  // не должна считать, что видела его, иначе следующая буква перезапишет его без копии.
  describe('редактор сцены отстаёт от отправленного', () => {
    const show = (content: string) => act(() => { api.trackShownDraft('d1', { content, updatedAt: T1 }); });
    const typeScene = async (content: string) => {
      act(() => { api.scheduleDraft('d1', { content }); });
      await settle();
    };
    const expectedBase = () => updateDraftSceneIfUnchanged.mock.calls.at(-1)?.[2];

    it('следующая правка пишется от прежней версии, а не от отправленной', async () => {
      await show(OLD);
      await sceneTyped(LONGER);
      await goOnline();
      await typeScene(FIRST);
      expect(updateDraftSceneIfUnchanged).toHaveBeenCalledTimes(2);
      expect(expectedBase()).toBe(T1);
    });

    it('то же, если печатать начали, пока чужой текст ещё отправлялся', async () => {
      let answer!: (written: unknown) => void;
      updateDraftSceneIfUnchanged.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
      await show(OLD);
      await sceneTyped(LONGER);
      await goOnline();
      await act(async () => { api.scheduleDraft('d1', { content: FIRST }); });
      // Закрой вкладку сейчас, отправленное не должно считаться «своим» на следующем запуске.
      expect(await getOutboxItem(offlineDrafts.key('d1'))).not.toHaveProperty('sentContent', LONGER);
      await act(async () => { answer({ id: 'd1', book_id: 'b1', title: 'Сцена', content: LONGER, updated_at: 'v3' }); });
      await settle();
      expect(updateDraftSceneIfUnchanged).toHaveBeenCalledTimes(2);
      expect(expectedBase()).toBe(T1);
    });

    it('то же для сцены, созданной без сети', async () => {
      await sceneCreated(LONGER);
      await show(FIRST);
      await goOnline();
      await typeScene(OLD);
      expect(expectedBase()).toBe('1970-01-01T00:00:00Z');
    });

    it('то же, если сцену создали без сети, а печатать начали во время отправки', async () => {
      let answer!: (created: unknown) => void;
      createDraftScene.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
      await sceneCreated(LONGER);
      await show(FIRST);
      await goOnline();
      act(() => { api.scheduleDraft('d1', { content: OLD }); });
      await act(async () => { answer({ id: 'd1', book_id: 'b1', title: 'Сцена', content: LONGER, updated_at: 'v3' }); });
      await settle();
      expect(expectedBase()).toBe('1970-01-01T00:00:00Z');
    });

    it('редактор показывает отправленное: отсчёт идёт от новой версии', async () => {
      await show(LONGER);
      await sceneTyped(LONGER);
      await goOnline();
      await typeScene(FIRST);
      expect(expectedBase()).toBe('v3');
    });
  });

  it('после восстановления версии вкладка снова берёт набранное в другой', async () => {
    type('<p>Текст отсюда</p>');
    await act(async () => { await api.discard('c1'); });
    act(() => api.rebase('c1', T1));
    await otherTabTypes(FIRST);
    const show = vi.fn(() => true);
    await refresh(show);
    expect(show).toHaveBeenCalledExactlyOnceWith(FIRST);
  });
});
