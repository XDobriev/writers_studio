// @vitest-environment jsdom
// React 18: поддержка act() вне testing-library.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChapterMeta, ChapterPatch } from './chapters';

const getSessionMock = vi.fn<() => Promise<{ data: { session: { access_token: string } | null } }>>(
  () => Promise.resolve({ data: { session: { access_token: 't' } } }),
);
vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: () => getSessionMock(),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}));

const updateChapterMeta = vi.fn<(id: string, patch: ChapterPatch, expected?: string | null) => Promise<ChapterMeta | null>>();
const createChapterMock = vi.fn<(bookId: string, userId: string, patch?: unknown) => Promise<ChapterMeta & { content: string }>>();
const getChapterState = vi.fn<(id: string) => Promise<{ content: string; updated_at: string } | null>>();
vi.mock('./chapters', async (orig) => ({
  ...(await orig<typeof import('./chapters')>()),
  updateChapterMeta: (id: string, patch: ChapterPatch, expected?: string | null) => updateChapterMeta(id, patch, expected),
  createChapter: (bookId: string, userId: string, patch?: unknown) => createChapterMock(bookId, userId, patch),
  getChapterState: (id: string) => getChapterState(id),
}));
const createVersion = vi.fn((..._args: unknown[]) => Promise.resolve());
vi.mock('./versions', () => ({ createVersion: (...a: unknown[]) => createVersion(...a) }));
vi.mock('./crossrefs', () => ({
  listMatchableCharacters: () => Promise.resolve([]),
  syncBacklinks: () => Promise.resolve(),
}));
const updateDraftScene = vi.fn((id: string, patch: unknown) => Promise.resolve({ id, ...(patch as object) }));
const createDraftSceneMock = vi.fn((_b: string, _u: string, patch: unknown) => Promise.resolve({ id: 'd-new', ...(patch as object) }));
vi.mock('./draftScenes', () => ({
  updateDraftScene: (id: string, patch: unknown) => updateDraftScene(id, patch),
  createDraftScene: (b: string, u: string, patch: unknown) => createDraftSceneMock(b, u, patch),
}));

import { useChapterAutosave, useRecoveredChapterContent, type ChapterAutosave } from './useChapterAutosave';
import { decideDraft, readDraft, writeDraft } from './chapterDrafts';
import { QUERY_KEYS } from './queries';
import {
  chapterOutboxKey,
  clearOfflineStore,
  getCachedChapterContent,
  getOutboxItem,
  upsertOutboxItem,
} from './offlineStore';

const meta = (id: string, updated_at: string, extra: Partial<ChapterMeta> = {}): ChapterMeta => ({
  id, book_id: 'b1', user_id: 'u1', title: 'Глава', position: 0, synopsis: '',
  words: 0, status: 'draft', created_at: '2026-01-01T00:00:00Z', updated_at, ...extra,
});

let root: Root;
let container: HTMLDivElement;
let api: ChapterAutosave;
let qc: QueryClient;

let isOfflineSessionProp = false;

function Harness({ isOfflineSession = false }: { isOfflineSession?: boolean }) {
  api = useChapterAutosave({ bookId: 'b1', userId: 'u1', isPro: true, isOfflineSession });
  return null;
}

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  await clearOfflineStore();
  isOfflineSessionProp = false;
  getSessionMock.mockReset().mockResolvedValue({ data: { session: { access_token: 't' } } });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
  updateChapterMeta.mockReset();
  createChapterMock.mockReset();
  createDraftSceneMock.mockClear();
  getChapterState.mockReset();
  createVersion.mockClear();
  qc = new QueryClient();
  qc.setQueryData(QUERY_KEYS.chapters('b1'), [meta('c1', 'v1'), meta('c2', 'w1')]);
  container = document.createElement('div');
  root = createRoot(container);
  act(() => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness))); });
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe('decideDraft', () => {
  it('нет черновика или совпадает с сервером → none', () => {
    expect(decideDraft(null, 'a', 'v1').kind).toBe('none');
    expect(decideDraft({ content: 'a', base: 'v1', savedAt: 1 }, 'a', 'v2').kind).toBe('none');
  });
  it('база совпадает → restore, иначе → conflict', () => {
    expect(decideDraft({ content: 'b', base: 'v1', savedAt: 1 }, 'a', 'v1').kind).toBe('restore');
    expect(decideDraft({ content: 'b', base: 'v1', savedAt: 1 }, 'a', 'v2').kind).toBe('conflict');
    expect(decideDraft({ content: 'b', base: null, savedAt: 1 }, 'a', 'v1').kind).toBe('conflict');
  });
});

describe('useRecoveredChapterContent', () => {
  function RecoveryHarness() {
    useRecoveredChapterContent(
      'c1', { id: 'c1', content: '<p>серверный текст</p>' }, 'v2', api,
      { userId: 'u1', isPro: true },
    );
    return null;
  }

  it('позднее архивирование конфликтующего черновика сохраняет новый локальный черновик', async () => {
    let release!: () => void;
    createVersion.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
    writeDraft('c1', '<p>старый черновик</p>', 'v1');
    act(() => {
      root.render(createElement(QueryClientProvider, { client: qc }, createElement(RecoveryHarness)));
    });
    expect(createVersion).toHaveBeenCalledExactlyOnceWith(
      'c1', 'u1', '<p>старый черновик</p>', 2, 'manual', expect.stringContaining('Несохранённый черновик'),
    );
    writeDraft('c1', '<p>новый черновик</p>', 'v2');
    const newDraft = readDraft('c1');

    await act(async () => { release(); });

    expect(readDraft('c1')).toEqual(newDraft);
    expect(readDraft('c1')?.content).toBe('<p>новый черновик</p>');
  });

  it('архивирует и удаляет прежний конфликтующий черновик, если он не изменился', async () => {
    writeDraft('c1', '<p>старый черновик</p>', 'v1');

    await act(async () => {
      root.render(createElement(QueryClientProvider, { client: qc }, createElement(RecoveryHarness)));
    });

    expect(createVersion).toHaveBeenCalledExactlyOnceWith(
      'c1', 'u1', '<p>старый черновик</p>', 2, 'manual', expect.stringContaining('Несохранённый черновик'),
    );
    expect(readDraft('c1')).toBeNull();
  });
});

describe('useChapterAutosave', () => {
  it('патч старой главы не теряется при переходе в другую', async () => {
    let failC1 = true;
    updateChapterMeta.mockImplementation(async (id) => {
      if (id === 'c1' && failC1) throw new Error('offline');
      return meta(id, id === 'c1' ? 'v2' : 'w2');
    });
    act(() => api.scheduleContent('c1', '<p>A</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(api.saveState).toBe('error');
    act(() => api.scheduleContent('c2', '<p>B</p>'));
    failC1 = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    const sent = updateChapterMeta.mock.calls.map(([id, p]) => `${id}:${p.content}`);
    expect(sent).toContain('c1:<p>A</p>');
    expect(sent).toContain('c2:<p>B</p>');
    expect(readDraft('c1')).toBeNull();
    expect(api.saveState).toBe('saved');
  });

  it('один запрос в полёте: следующий уходит только после ответа', async () => {
    let release!: () => void;
    let inFlight = 0;
    let maxInFlight = 0;
    updateChapterMeta.mockImplementation(async (id) => {
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((r) => { release = r; });
      inFlight--;
      return meta(id, 'v' + Math.random());
    });
    act(() => api.scheduleContent('c1', '<p>1</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    act(() => api.scheduleContent('c1', '<p>12</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(updateChapterMeta).toHaveBeenCalledTimes(1);
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(10); });
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(10); });
    expect(maxInFlight).toBe(1);
    expect(updateChapterMeta.mock.calls.at(-1)?.[1].content).toBe('<p>12</p>');
  });

  it('ответ сервера не откатывает заголовок, набранный после отправки', async () => {
    let release!: () => void;
    updateChapterMeta.mockImplementationOnce(async (id, patch) => {
      await new Promise<void>((r) => { release = r; });
      return meta(id, 'v2', { title: patch.title ?? 'Глава' });
    }).mockImplementation(async (id, patch) => meta(id, 'v3', { title: patch.title ?? 'Глава' }));
    act(() => api.schedule('c1', { title: 'Гла' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    act(() => api.schedule('c1', { title: 'Глава один' }));
    await act(async () => { release(); await vi.advanceTimersByTimeAsync(10); });
    const title = qc.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('b1'))?.find((c) => c.id === 'c1')?.title;
    expect(title).toBe('Глава один');
  });

  it('конфликт: серверная версия уходит в историю, затем пишется наш текст', async () => {
    updateChapterMeta
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(meta('c1', 'v9'));
    getChapterState.mockResolvedValue({ content: '<p>с телефона</p>', updated_at: 'v5' });
    act(() => api.scheduleContent('c1', '<p>с ноутбука</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(updateChapterMeta.mock.calls[0][2]).toBe('v1');
    expect(createVersion).toHaveBeenCalledTimes(1);
    expect(createVersion.mock.calls[0][2]).toBe('<p>с телефона</p>');
    expect(updateChapterMeta.mock.calls[1][2]).toBeUndefined();
    expect(api.notice).toMatch(/другом окне/);
  });

  it('пока сервер не подтвердил — текст лежит в локальном черновике', async () => {
    updateChapterMeta.mockRejectedValue(new Error('offline'));
    act(() => api.scheduleContent('c1', '<p>важный текст</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(900); });
    expect(readDraft('c1')?.content).toBe('<p>важный текст</p>');
    expect(readDraft('c1')?.base).toBe('v1');
  });

  it('discard ждёт запрос в полёте и чистит черновик', async () => {
    let release!: () => void;
    updateChapterMeta.mockImplementation(async (id) => {
      await new Promise<void>((r) => { release = r; });
      return meta(id, 'v2');
    });
    writeDraft('c1', '<p>x</p>', 'v1');
    act(() => api.scheduleContent('c1', '<p>x</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    let done = false;
    const p = api.discard('c1').then(() => { done = true; });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(done).toBe(false);
    await act(async () => { release(); await p; });
    expect(done).toBe(true);
    expect(readDraft('c1')).toBeNull();
  });

  it('сохраняет черновик свободной сцены через единый модуль автосохранения', async () => {
    act(() => api.scheduleDraft('d1', { title: 'Сцена 1', content: '<p>Текст сцены</p>' }));
    expect(api.draftSaveState).toBe('saving');
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(updateDraftScene).toHaveBeenCalledWith('d1', { title: 'Сцена 1', content: '<p>Текст сцены</p>' });
    expect(api.draftSaveState).toBe('saved');
  });

  it('cancelDraft отменяет несохранённый черновик', async () => {
    updateDraftScene.mockClear();
    act(() => api.scheduleDraft('d2', { title: 'Отменённая сцена' }));
    act(() => api.cancelDraft('d2'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(updateDraftScene).not.toHaveBeenCalled();
  });

  it('офлайн: сохраняет правки локально без ошибки и синхронизирует при возврате сети', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    updateChapterMeta.mockResolvedValue(meta('c1', 'v2'));

    act(() => api.scheduleContent('c1', '<p>Написано в самолёте</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });

    expect(api.saveState).toBe('offline');
    expect(updateChapterMeta).not.toHaveBeenCalled();
    expect((await getCachedChapterContent('c1'))?.content).toBe('<p>Написано в самолёте</p>');
    expect(await getOutboxItem(chapterOutboxKey('c1'))).not.toBeNull();

    // Сеть вернулась → очередь синхронизируется и очищается
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(updateChapterMeta).toHaveBeenCalledTimes(1);
    expect(updateChapterMeta.mock.calls[0][1].content).toBe('<p>Написано в самолёте</p>');
    expect(api.saveState).toBe('saved');
    expect(await getOutboxItem(chapterOutboxKey('c1'))).toBeNull();
  });

  it('после перезагрузки восстанавливает очередь из IndexedDB и отправляет её в онлайне', async () => {
    act(() => root.unmount());
    await upsertOutboxItem({
      id: chapterOutboxKey('c2'),
      kind: 'chapter_update',
      entityId: 'c2',
      bookId: 'b1',
      patch: { content: '<p>После перезапуска</p>', words: 2 },
      baseUpdatedAt: 'w1',
      queuedAt: 100,
    });
    updateChapterMeta.mockResolvedValue(meta('c2', 'w2'));

    root = createRoot(container);
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness)));
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(updateChapterMeta).toHaveBeenCalledTimes(1);
    expect(updateChapterMeta.mock.calls[0][0]).toBe('c2');
    expect(updateChapterMeta.mock.calls[0][1].content).toBe('<p>После перезапуска</p>');
    expect(updateChapterMeta.mock.calls[0][2]).toBe('w1');
    expect(await getOutboxItem(chapterOutboxKey('c2'))).toBeNull();
  });

  it('не запускает flush при isOfflineSession=true и синхронизирует после завершения рефреша токена', async () => {
    isOfflineSessionProp = true;
    act(() => {
      root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness, { isOfflineSession: isOfflineSessionProp })));
    });
    updateChapterMeta.mockResolvedValue(meta('c1', 'v2'));

    act(() => api.scheduleContent('c1', '<p>Ждём рефреш JWT</p>'));
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(api.saveState).toBe('offline');
    expect(updateChapterMeta).not.toHaveBeenCalled();

    // Рефреш токена завершился → isOfflineSession стал false → очередь сразу отправляется
    isOfflineSessionProp = false;
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness, { isOfflineSession: isOfflineSessionProp })));
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(updateChapterMeta).toHaveBeenCalledTimes(1);
    expect(updateChapterMeta.mock.calls[0][1].content).toBe('<p>Ждём рефреш JWT</p>');
    expect(api.saveState).toBe('saved');
  });

  it('при 0 строках от RLS с отсутствующей сессией не считает главу удалённой, а оставляет в очереди на повтор', async () => {
    getSessionMock.mockResolvedValue({ data: { session: null } });
    updateChapterMeta.mockResolvedValueOnce(null);

    act(() => api.scheduleContent('c1', '<p>Защита от anon RLS</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(900); });

    expect(api.notice).toBeNull();
    expect(api.saveState).toBe('error');
    expect(await getOutboxItem(chapterOutboxKey('c1'))).not.toBeNull();
  });

  it('синхронизирует главу, созданную в офлайне (chapter_create), одним createChapter с набранным текстом', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    const newId = 'ch-offline-created';
    await upsertOutboxItem({
      id: chapterOutboxKey(newId),
      kind: 'chapter_create',
      entityId: newId,
      bookId: 'b1',
      payload: { id: newId, title: 'Глава 3', position: 2, content: '', words: 0, status: 'draft', synopsis: '' },
      queuedAt: 100,
    });
    createChapterMock.mockResolvedValue({ ...meta(newId, 'v-srv'), title: 'Глава 3', content: '<p>Текст новой главы</p>' });

    act(() => api.scheduleContent(newId, '<p>Текст новой главы</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(900); });
    expect(createChapterMock).not.toHaveBeenCalled();

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(createChapterMock).toHaveBeenCalledTimes(1);
    expect(createChapterMock.mock.calls[0][2]).toMatchObject({
      id: newId,
      title: 'Глава 3',
      content: '<p>Текст новой главы</p>',
    });
    expect(updateChapterMeta).not.toHaveBeenCalled();
    expect(await getOutboxItem(chapterOutboxKey(newId))).toBeNull();
  });
});
