// @vitest-environment jsdom
// React 18: поддержка act() вне testing-library.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChapterMeta, ChapterPatch } from './chapters';
import type { WritingProgressOperation } from './books';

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
  // Запись текста идёт с блокировкой по updated_at; здесь конфликтов нет, они — в draftSceneConflict.
  updateDraftSceneIfUnchanged: (id: string, patch: unknown) => updateDraftScene(id, patch),
  getDraftScene: (id: string) => Promise.resolve({ id, content: '', updated_at: 'v0' }),
  createDraftScene: (b: string, u: string, patch: unknown) => createDraftSceneMock(b, u, patch),
}));
const recordWritingProgress = vi.fn<(_op: WritingProgressOperation) => Promise<number>>();
vi.mock('./books', async (orig) => ({
  ...(await orig<typeof import('./books')>()),
  recordWritingProgress: (op: WritingProgressOperation) => recordWritingProgress(op),
}));

import { useChapterAutosave, useRecoveredChapterContent, type ChapterAutosave } from './useChapterAutosave';
import { clearDraft, decideDraft, hasDrafts, readDraft, writeDraft } from './chapterDrafts';
import { getChapterContentOfflineAware, type ChapterText } from './chapters';
import { QUERY_KEYS } from './queries';
import {
  clearOfflineStore,
  getCachedChapterContent,
  getOutboxItem,
  hasUnsavedInMemory,
  queueOfflineDelete,
  upsertOutboxItem,
} from './offlineStore';
import { offlineChapters } from './offlineEntities';

const meta = (id: string, updated_at: string, extra: Partial<ChapterMeta> = {}): ChapterMeta => ({
  id, book_id: 'b1', user_id: 'u1', title: 'Глава', position: 0, synopsis: '',
  words: 0, status: 'draft', created_at: '2026-01-01T00:00:00Z', updated_at, ...extra,
});

let root: Root;
let container: HTMLDivElement;
let api: ChapterAutosave;
let qc: QueryClient;

let isOfflineSessionProp = false;

function Harness({ bookId = 'b1', isOfflineSession = false }: { bookId?: string; isOfflineSession?: boolean }) {
  api = useChapterAutosave({ bookId, userId: 'u1', isPro: true, isOfflineSession });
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
  recordWritingProgress.mockReset();
  recordWritingProgress.mockResolvedValue(0);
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

describe('перезапуск без сети: от набранного остался только черновик (L-32)', () => {
  const online = (v: boolean) => Object.defineProperty(navigator, 'onLine', { value: v, configurable: true });
  let shown = '';
  function Reopened({ data }: { data: ChapterText }) {
    shown = useRecoveredChapterContent('c1', data, 'v1', api, { userId: 'u1', isPro: true }).content;
    return null;
  }
  const reopen = async (base: string) => {
    writeDraft('c1', '<p>набрано без сети</p>', base);
    online(false);
    const data = await getChapterContentOfflineAware('c1', 'b1');
    qc.setQueryData(QUERY_KEYS.chapterContent('c1'), data); // так же он лежит в кэше у редактора
    await act(async () => {
      root.render(createElement(QueryClientProvider, { client: qc },
        createElement(Harness), createElement(Reopened, { data })));
    });
    act(() => api.trackShownChapter('c1', data));
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    return data;
  };
  const reconnect = () => act(async () => {
    online(true);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(5000);
  });

  it('черновик возвращается и уходит на сервер один раз', async () => {
    updateChapterMeta.mockResolvedValue(meta('c1', 'v2'));
    await reopen('v1');
    expect(shown).toBe('<p>набрано без сети</p>');
    expect(updateChapterMeta).not.toHaveBeenCalled();

    await reconnect();
    await reconnect();

    expect(updateChapterMeta).toHaveBeenCalledExactlyOnceWith(
      'c1', { content: '<p>набрано без сети</p>', words: 3 }, 'v1',
    );
  });

  it('отсчёт от версии черновика, а не от списка глав: чужой вариант уходит в версии', async () => {
    updateChapterMeta.mockImplementation(async (_id, _patch, expected) => (expected === 'v1' ? meta('c1', 'v2') : null));
    getChapterState.mockResolvedValue({ content: '<p>с телефона</p>', updated_at: 'v1' });
    await reopen('v0');

    await reconnect();

    // Первая запись — с условием на версию черновика; после копии чужого — на проверенную версию.
    expect(updateChapterMeta.mock.calls.map((c) => c[2])).toEqual(['v0', 'v1']);
    expect(createVersion).toHaveBeenCalledExactlyOnceWith(
      'c1', 'u1', '<p>с телефона</p>', 2, 'manual', expect.any(String),
    );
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

  it('черновик сверяется с updated_at самого текста, а не с устаревшим списком глав', () => {
    // Список глав ещё старый (v1, как у черновика), а текст уже свежий (v2): восстановить
    // черновик поверх него нельзя — он уходит в версии.
    function StaleListHarness() {
      useRecoveredChapterContent(
        'c1', { id: 'c1', content: '<p>с телефона</p>', updatedAt: 'v2' }, 'v1', api,
        { userId: 'u1', isPro: true },
      );
      return null;
    }
    writeDraft('c1', '<p>старый черновик</p>', 'v1');

    act(() => {
      root.render(createElement(QueryClientProvider, { client: qc }, createElement(StaleListHarness)));
    });

    expect(createVersion).toHaveBeenCalledExactlyOnceWith(
      'c1', 'u1', '<p>старый черновик</p>', 2, 'manual', expect.stringContaining('Несохранённый черновик'),
    );
  });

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

  const openRecovery = () => act(async () => {
    root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness), createElement(RecoveryHarness)));
  });
  const closeRecovery = () => act(async () => {
    root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness)));
  });

  it('конфликтующий черновик переживает неудачное архивирование и новый набор и уходит в «Версии» при следующем открытии', async () => {
    createVersion.mockImplementationOnce(() => Promise.reject(new Error('нет связи')));
    writeDraft('c1', '<p>старый черновик</p>', 'v1');
    await openRecovery();
    expect(api.notice).toMatch(/остаётся на этом устройстве/);
    // Автор печатает дальше, и это сохраняется: место черновика переписано и очищено.
    writeDraft('c1', '<p>новый набор</p>', 'v2');
    clearDraft('c1');
    expect(hasDrafts()).toBe(true);

    await closeRecovery();
    createVersion.mockClear();
    await openRecovery();

    expect(createVersion).toHaveBeenCalledExactlyOnceWith(
      'c1', 'u1', '<p>старый черновик</p>', 2, 'manual', expect.stringContaining('Несохранённый черновик'),
    );
    expect(hasDrafts()).toBe(false);
  });

  it('пока отложенный черновик пишется в «Версии», повторное открытие главы его не задваивает', async () => {
    let release!: () => void;
    createVersion.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve; }));
    writeDraft('c1', '<p>старый черновик</p>', 'v1');
    await openRecovery();
    await closeRecovery();
    await openRecovery();
    expect(createVersion).toHaveBeenCalledTimes(1);
    await act(async () => { release(); });
    expect(hasDrafts()).toBe(false);
  });
});

describe('useChapterAutosave', () => {
  it('выход из аккаунта: уходящий редактор не записывает стёртый текст обратно', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    act(() => { api.schedule('c1', { content: '<p>только здесь</p>' }); });
    expect(hasUnsavedInMemory()).toBe(true);

    await act(async () => { await clearOfflineStore(); });
    await act(async () => { root.unmount(); await vi.advanceTimersByTimeAsync(2000); });
    root = createRoot(container);

    expect(readDraft('c1')).toBeNull();
    expect(await getOutboxItem(offlineChapters.key('c1'))).toBeNull();
    expect(hasUnsavedInMemory()).toBe(false);
  });

  it.each(['успел', 'упал', 'упал без сети'])('выход после ухода из редактора: запрос, который %s позже, не возвращает текст на устройство', async (outcome) => {
    let settle!: () => void;
    updateChapterMeta.mockImplementationOnce(() => new Promise((ok, fail) => {
      settle = () => (outcome === 'успел' ? ok(meta('c1', 'v2')) : fail(new TypeError('Failed to fetch')));
    }));
    act(() => api.scheduleContent('c1', '<p>секрет</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(900); });
    expect(updateChapterMeta).toHaveBeenCalled();
    if (outcome === 'упал без сети') Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    await act(async () => { root.unmount(); });
    expect(hasUnsavedInMemory()).toBe(true);
    await act(async () => { await clearOfflineStore(); localStorage.clear(); });
    await act(async () => { settle(); await vi.advanceTimersByTimeAsync(2000); });
    root = createRoot(container);

    expect(readDraft('c1')).toBeNull();
    expect(await getCachedChapterContent('c1')).toBeNull();
    expect(await getOutboxItem(offlineChapters.key('c1'))).toBeNull();
    expect(hasUnsavedInMemory()).toBe(false);
  });

  it('выход, пока после ухода из редактора идёт уже второй запрос, не возвращает текст на устройство', async () => {
    const requests: { ok: () => void; fail: () => void }[] = [];
    updateChapterMeta.mockImplementation(() => new Promise((ok, fail) => {
      requests.push({ ok: () => ok(meta('c1', 'v2')), fail: () => fail(new TypeError('Failed to fetch')) });
    }));
    act(() => api.scheduleContent('c1', '<p>секрет</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(900); });
    act(() => api.scheduleContent('c1', '<p>секрет, дальше</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(900); });
    await act(async () => { root.unmount(); });
    await act(async () => { requests[0].fail(); await vi.advanceTimersByTimeAsync(0); });
    expect(requests).toHaveLength(2);
    expect(hasUnsavedInMemory()).toBe(true);
    await act(async () => { await clearOfflineStore(); localStorage.clear(); });
    await act(async () => { requests[1].ok(); await vi.advanceTimersByTimeAsync(2000); });
    root = createRoot(container);

    expect(readDraft('c1')).toBeNull();
    expect(await getCachedChapterContent('c1')).toBeNull();
    expect(hasUnsavedInMemory()).toBe(false);
  });

  it('свободная сцена, сохранившаяся после выхода, не возвращается в очищенный кэш', async () => {
    let resolve!: () => void;
    updateDraftScene.mockImplementationOnce((id, patch) => new Promise((ok) => {
      resolve = () => ok({ id, ...(patch as object) });
    }));
    act(() => api.scheduleDraft('d1', { content: '<p>Текст сцены</p>' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(900); });
    await act(async () => { await clearOfflineStore(); });
    await act(async () => { resolve(); });

    expect(qc.getQueryData(QUERY_KEYS.draftScenes('b1'))).toBeUndefined();
  });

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
    expect(api.saveState).toBe('error');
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
    expect(updateChapterMeta.mock.calls[1][2]).toBe('v5');
    expect(api.notice).toMatch(/другом окне/);
  });

  it('сервер не принял запись: правка не выбрасывается, лежит на устройстве и уходит повтором', async () => {
    // Наш же текст, сдвинулся только updated_at, но и перезапись на новую версию не прошла.
    updateChapterMeta
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValue(meta('c1', 'v9'));
    getChapterState.mockResolvedValue({ content: '<p>Было</p>', updated_at: 'v5' });
    qc.setQueryData(QUERY_KEYS.chapterContent('c1'), { id: 'c1', content: '<p>Было</p>', updatedAt: 'v1' });
    act(() => api.scheduleContent('c1', '<p>Было и набрано</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(900); });
    expect(updateChapterMeta).toHaveBeenCalledTimes(2);
    expect(api.hasUnsaved()).toBe(true);
    expect(api.saveState).toBe('error');
    expect(readDraft('c1')?.content).toBe('<p>Было и набрано</p>');
    expect((await getOutboxItem(offlineChapters.key('c1')))?.kind).toBe('chapter_update');

    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(updateChapterMeta.mock.calls[2][1]).toMatchObject({ content: '<p>Было и набрано</p>' });
    expect(api.hasUnsaved()).toBe(false);
    expect(api.saveState).toBe('saved');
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

  it('discard: запрос, упавший во время ожидания, не возвращается в очередь и не уйдёт поверх восстановленной версии', async () => {
    let fail!: () => void;
    updateChapterMeta.mockImplementationOnce(() => new Promise((_r, reject) => { fail = () => reject(new Error('network')); }));
    updateChapterMeta.mockImplementation(async (id) => meta(id, 'v3'));
    act(() => api.scheduleContent('c1', '<p>набрано</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    const p = api.discard('c1');
    await act(async () => { fail(); await p; });
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(updateChapterMeta).toHaveBeenCalledTimes(1);
    expect(await getOutboxItem(offlineChapters.key('c1'))).toBeNull();
  });

  it('discard: resume возвращает набранное в очередь с прежней точкой отсчёта', async () => {
    updateChapterMeta.mockImplementation(async (id) => meta(id, 'v2'));
    act(() => api.trackShownChapter('c1', { content: '<p>с сервера</p>', updatedAt: 'v1' }));
    act(() => api.scheduleContent('c1', '<p>набрано</p>'));
    let held: Awaited<ReturnType<ChapterAutosave['discard']>>;
    await act(async () => { held = await api.discard('c1'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(updateChapterMeta).not.toHaveBeenCalled();
    expect(held!.seen).toContain('<p>с сервера</p>');
    await act(async () => { held!.resume(); await vi.advanceTimersByTimeAsync(800); });
    expect(updateChapterMeta).toHaveBeenCalledWith('c1', expect.objectContaining({ content: '<p>набрано</p>' }), 'v1');
  });

  it('сохраняет черновик свободной сцены через единый модуль автосохранения', async () => {
    act(() => api.scheduleDraft('d1', { title: 'Сцена 1', content: '<p>Текст сцены</p>' }));
    expect(api.draftSaveState).toBe('saving');
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(updateDraftScene).toHaveBeenCalledWith('d1', { title: 'Сцена 1', content: '<p>Текст сцены</p>' });
    expect(api.draftSaveState).toBe('saved');
  });

  it('показывает ошибку сохранения сцены до подтверждения повторной отправки', async () => {
    let finishRetry!: () => void;
    updateDraftScene.mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => { finishRetry = resolve; });
      return { id: 'd1' };
    });
    act(() => api.scheduleDraft('d1', { title: 'Сцена 1' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(api.draftSaveState).toBe('error');

    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(updateDraftScene).toHaveBeenCalledTimes(2);
    expect(api.draftSaveState).toBe('error');
    await act(async () => { finishRetry(); });
    expect(api.draftSaveState).toBe('saved');
  });

  it('cancelDraft убирает ошибку сохранения, когда повторять больше нечего', async () => {
    updateDraftScene.mockImplementationOnce(() => Promise.reject(new Error('500')));
    act(() => api.scheduleDraft('d2', { content: '<p>x</p>' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(api.draftSaveState).toBe('error');
    act(() => api.cancelDraft('d2'));
    expect(api.draftSaveState).toBe('idle');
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
    expect(await getOutboxItem(offlineChapters.key('c1'))).not.toBeNull();

    // Сеть вернулась → очередь синхронизируется и очищается
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(50);
    });

    expect(updateChapterMeta).toHaveBeenCalledTimes(1);
    expect(updateChapterMeta.mock.calls[0][1].content).toBe('<p>Написано в самолёте</p>');
    expect(api.saveState).toBe('saved');
    expect(await getOutboxItem(offlineChapters.key('c1'))).toBeNull();
  });

  it('после перезагрузки восстанавливает очередь из IndexedDB и отправляет её в онлайне', async () => {
    act(() => root.unmount());
    await upsertOutboxItem({
      id: offlineChapters.key('c2'),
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
    expect(await getOutboxItem(offlineChapters.key('c2'))).toBeNull();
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
    expect(await getOutboxItem(offlineChapters.key('c1'))).not.toBeNull();
  });

  it('синхронизирует главу, созданную в офлайне (chapter_create), одним createChapter с набранным текстом', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    const newId = 'ch-offline-created';
    await upsertOutboxItem({
      id: offlineChapters.key(newId),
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
    expect(await getOutboxItem(offlineChapters.key(newId))).toBeNull();
  });

  it('отправляет точную дельту слов в recordWritingProgress (включая отрицательную) и синхронизирует кэш book/books/writingSnapshots', async () => {
    qc.setQueryData(QUERY_KEYS.chapters('b1'), [meta('c1', 'v1', { words: 100 }), meta('c2', 'w1', { words: 50 })]);
    qc.setQueryData(QUERY_KEYS.book('b1'), { id: 'b1', words: 150 });
    qc.setQueryData(QUERY_KEYS.books('u1'), [{ id: 'b1', words: 150 }]);
    qc.setQueryData(QUERY_KEYS.writingSnapshots('b1'), []);
    updateChapterMeta.mockImplementation(async (id, patch) => meta(id, 'v2', { words: patch.words ?? 0 }));

    // +3 слова (100 → 103)
    act(() => api.schedule('c1', { content: '<p>текст</p>', words: 103 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });

    expect(recordWritingProgress).toHaveBeenCalledTimes(1);
    expect(recordWritingProgress).toHaveBeenCalledWith(expect.objectContaining({
      bookId: 'b1',
      docKind: 'chapter',
      docId: 'c1',
      delta: 3,
    }));
    expect((qc.getQueryData(QUERY_KEYS.book('b1')) as { words: number }).words).toBe(153);
    expect((qc.getQueryData(QUERY_KEYS.books('u1')) as Array<{ id: string; words: number }>)[0].words).toBe(153);
    expect(qc.getQueryState(QUERY_KEYS.writingSnapshots('b1'))?.isInvalidated).toBe(true);

    // -2 слова (103 → 101)
    act(() => api.schedule('c1', { content: '<p>короче</p>', words: 101 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });

    expect(recordWritingProgress).toHaveBeenCalledTimes(2);
    expect(recordWritingProgress).toHaveBeenLastCalledWith(expect.objectContaining({
      bookId: 'b1',
      docKind: 'chapter',
      docId: 'c1',
      delta: -2,
    }));
    expect((qc.getQueryData(QUERY_KEYS.book('b1')) as { words: number }).words).toBe(151);
  });

  it('правка только заголовка главы не вызывает recordWritingProgress', async () => {
    updateChapterMeta.mockImplementation(async (id, patch) => meta(id, 'v2', { title: patch.title ?? 'Глава' }));
    act(() => api.schedule('c1', { title: 'Новое название' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(recordWritingProgress).not.toHaveBeenCalled();
  });

  it('ошибка recordWritingProgress не ломает сохранение главы, а следующее сохранение догоняет пропущенную дельту', async () => {
    qc.setQueryData(QUERY_KEYS.chapters('b1'), [meta('c1', 'v1', { words: 10 })]);
    updateChapterMeta.mockImplementation(async (id, patch) => meta(id, 'v' + Math.random(), { words: patch.words ?? 0 }));
    recordWritingProgress.mockRejectedValueOnce(new Error('rpc hiccup')).mockResolvedValueOnce(15);

    act(() => api.schedule('c1', { content: '<p>a</p>', words: 20 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(api.saveState).toBe('saved');
    expect(recordWritingProgress).toHaveBeenCalledWith(expect.objectContaining({ delta: 10 }));

    // Ответ мог потеряться после COMMIT. Повторяем +10 с тем же ключом, новые +5 отдельно.
    act(() => api.schedule('c1', { content: '<p>b</p>', words: 25 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    const calls = recordWritingProgress.mock.calls.map(([op]) => op);
    expect(calls).toEqual([
      expect.objectContaining({ delta: 10, operationId: expect.any(String) }),
      calls[0],
      expect.objectContaining({ delta: 5, operationId: expect.any(String) }),
    ]);
    expect(calls[2].operationId).not.toBe(calls[0].operationId);
  });

  it('rebase сбрасывает базовый счётчик слов главы (откат версии / вставка черновика не дают ложную дельту)', async () => {
    qc.setQueryData(QUERY_KEYS.chapters('b1'), [meta('c1', 'v1', { words: 100 })]);
    updateChapterMeta.mockImplementation(async (id, patch) => meta(id, 'v3', { words: patch.words ?? 0 }));

    act(() => api.schedule('c1', { content: '<p>a</p>', words: 110 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(recordWritingProgress).toHaveBeenLastCalledWith(expect.objectContaining({ delta: 10 }));

    // Структурная вставка черновика +50 слов в c1 (итого 160)
    act(() => api.rebase('c1', 'v2', 160));

    // Затем автор дописывает 4 слова (160 → 164): дельта должна быть +4, а не +54
    act(() => api.schedule('c1', { content: '<p>b</p>', words: 164 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(recordWritingProgress).toHaveBeenLastCalledWith(expect.objectContaining({ delta: 4 }));
  });

  it('автосохранение свободной сцены записывает прогресс с docKind="draft" без изменения book.words', async () => {
    qc.setQueryData(QUERY_KEYS.book('b1'), { id: 'b1', words: 500 });
    qc.setQueryData(QUERY_KEYS.writingSnapshots('b1'), []);
    qc.setQueryData(QUERY_KEYS.draftScenes('b1'), [
      { id: 'd1', book_id: 'b1', user_id: 'u1', title: 'Сцена', content: '', words: 0, position: 0, created_at: '2026-01-01', updated_at: '2026-01-01' },
    ]);

    act(() => api.scheduleDraft('d1', { content: '<p>Раз два три</p>', words: 3 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });

    expect(recordWritingProgress).toHaveBeenCalledWith(expect.objectContaining({
      bookId: 'b1',
      docKind: 'draft',
      docId: 'd1',
      delta: 3,
    }));
    expect((qc.getQueryData(QUERY_KEYS.book('b1')) as { words: number }).words).toBe(500);
    expect(qc.getQueryState(QUERY_KEYS.writingSnapshots('b1'))?.isInvalidated).toBe(true);
  });

  it('для старой главы с расходящимся chapters.words в БД считает дельту по countWords загруженного контента', async () => {
    // Например, старый countWords записал 5 слов из-за утекших мягких переносов/инлайн-тегов,
    // хотя реально в HTML 2 слова («Привет мир»).
    qc.setQueryData(QUERY_KEYS.chapters('b1'), [meta('c1', 'v1', { words: 5 })]);
    qc.setQueryData(QUERY_KEYS.chapterContent('c1'), { id: 'c1', content: '<p><strong>П</strong>ри\u00ADвет мир</p>' });
    updateChapterMeta.mockImplementation(async (id, patch) => meta(id, 'v2', { words: patch.words ?? 0 }));

    // Автор дописал ровно 1 слово → 3 слова. Дельта должна быть +1, а не -2.
    act(() => api.scheduleContent('c1', '<p><strong>П</strong>ривет мир снова</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });

    expect(recordWritingProgress).toHaveBeenCalledWith(expect.objectContaining({
      bookId: 'b1',
      docKind: 'chapter',
      docId: 'c1',
      delta: 1,
    }));
  });

  it('при переключении на другую книгу до окончания сохранения пишет прогресс и кэш в book_id документа, а не новой книги', async () => {
    qc.setQueryData(QUERY_KEYS.chapters('b1'), [meta('c1', 'v1', { words: 10 })]);
    qc.setQueryData(QUERY_KEYS.book('b1'), { id: 'b1', words: 10 });
    qc.setQueryData(QUERY_KEYS.book('b2'), { id: 'b2', words: 999 });
    qc.setQueryData(QUERY_KEYS.writingSnapshots('b1'), []);
    qc.setQueryData(QUERY_KEYS.writingSnapshots('b2'), []);
    updateChapterMeta.mockImplementation(async (id, patch) => meta(id, 'v2', { book_id: 'b1', words: patch.words ?? 0 }));

    act(() => api.schedule('c1', { content: '<p>new</p>', words: 17 }));
    // Пользователь переходит на книгу b2 до срабатывания debounce
    act(() => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness, { bookId: 'b2' }))); });
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });

    expect(recordWritingProgress).toHaveBeenCalledWith(expect.objectContaining({
      bookId: 'b1',
      docKind: 'chapter',
      docId: 'c1',
      delta: 7,
    }));
    expect((qc.getQueryData(QUERY_KEYS.book('b1')) as { words: number }).words).toBe(17);
    expect((qc.getQueryData(QUERY_KEYS.book('b2')) as { words: number }).words).toBe(999);
    expect(qc.getQueryState(QUERY_KEYS.writingSnapshots('b1'))?.isInvalidated).toBe(true);
    expect(qc.getQueryState(QUERY_KEYS.writingSnapshots('b2'))?.isInvalidated).toBe(false);
  });

  it('drainDraft не затирает более свежие pending-правки черновика устаревшим ответом сервера', async () => {
    qc.setQueryData(QUERY_KEYS.draftScenes('b1'), [
      { id: 'd1', book_id: 'b1', user_id: 'u1', title: 'Сцена', content: '', words: 0, position: 0, created_at: '2026-01-01', updated_at: '2026-01-01' },
    ]);
    let resolveFirst!: (val: unknown) => void;
    updateDraftScene.mockImplementationOnce(() => new Promise((r) => { resolveFirst = r as (val: unknown) => void; }));
    updateDraftScene.mockImplementationOnce(async (_id, patch) => ({
      id: 'd1', book_id: 'b1', user_id: 'u1', title: 'Сцена', position: 0,
      created_at: '2026-01-01', updated_at: '2026-01-03', content: '', words: 0, ...(patch as object),
    }));

    act(() => api.scheduleDraft('d1', { content: '<p>раз два</p>', words: 2 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    // Пока первый запрос в полёте, автор допечатал ещё два слова
    act(() => api.scheduleDraft('d1', { content: '<p>раз два три четыре</p>', words: 4 }));

    await act(async () => {
      resolveFirst({
        id: 'd1', book_id: 'b1', user_id: 'u1', title: 'Сцена', position: 0,
        created_at: '2026-01-01', updated_at: '2026-01-02', content: '<p>раз два</p>', words: 2,
      });
      await Promise.resolve();
    });

    const cached = qc.getQueryData<Array<{ id: string; words: number; content: string }>>(QUERY_KEYS.draftScenes('b1'));
    expect(cached?.[0].words).toBe(4);
    expect(cached?.[0].content).toBe('<p>раз два три четыре</p>');
  });

  it('discard(id, true) полностью сбрасывает pending-патчи (включая title) при удалении главы', async () => {
    act(() => api.schedule('c1', { title: 'Новое название', content: '<p>текст</p>', words: 1 }));
    await act(async () => { await api.discard('c1', true); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(updateChapterMeta).not.toHaveBeenCalled();
  });

  it.each(['chapter', 'draft'] as const)('pagehide повторяет RPC в полёте и отправляет только остаток для %s', async (kind) => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    let release!: (result: number) => void;
    recordWritingProgress.mockImplementationOnce(() => new Promise<number>((resolve) => { release = resolve; }));
    updateChapterMeta.mockImplementation(async (id, patch) => meta(id, 'v2', { words: patch.words }));
    qc.setQueryData(QUERY_KEYS.draftScenes('b1'), [{ id: 'c1', book_id: 'b1', words: 0, content: '' }]);
    const schedule = kind === 'chapter' ? api.schedule : api.scheduleDraft;
    try {
      act(() => schedule('c1', { words: 10 }));
      await act(async () => { await vi.advanceTimersByTimeAsync(800); });
      act(() => schedule('c1', { words: 13 }));
      act(() => window.dispatchEvent(new Event('pagehide')));
      const bodies = fetchSpy.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
      const [first] = recordWritingProgress.mock.calls[0];
      expect(first.operationId).toEqual(expect.any(String));
      expect(bodies).toEqual([
        expect.objectContaining({ p_operation_id: first.operationId, p_date: first.date, p_delta: 10 }),
        expect.objectContaining({ p_operation_id: expect.any(String), p_delta: 3 }),
      ]);
      expect(bodies[1].p_operation_id).not.toBe(first.operationId);
      await act(async () => { release(10); });
      // После возврата из bfcache обычный путь может повторить только исходные операции.
      for (const [op] of recordWritingProgress.mock.calls) {
        expect(bodies).toContainEqual(expect.objectContaining({ p_operation_id: op.operationId, p_delta: op.delta }));
      }
    } finally {
      await act(async () => { release?.(10); });
      fetchSpy.mockRestore();
    }
  });

  it('повторяет неудачный keepalive с тем же ключом и датой после сохранения текста', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    updateChapterMeta.mockImplementation(async (id, patch) => meta(id, 'v2', { words: patch.words }));
    recordWritingProgress.mockRejectedValueOnce(new Error('lost acknowledgement'));
    try {
      act(() => api.schedule('c1', { words: 7 }));
      await act(async () => { await vi.advanceTimersByTimeAsync(800); });
      expect(api.hasUnsaved()).toBe(false);
      const [first] = recordWritingProgress.mock.calls[0];
      await act(async () => { window.dispatchEvent(new Event('pagehide')); });
      vi.setSystemTime(new Date(Date.now() + 86_400_000));
      await act(async () => { window.dispatchEvent(new Event('pagehide')); });
      await act(async () => { window.dispatchEvent(new Event('pagehide')); });
      const calls = fetchSpy.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
      expect(calls).toEqual([
        expect.objectContaining({ p_operation_id: first.operationId, p_delta: 7, p_date: first.date }),
        calls[0],
      ]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('pagehide отправляет keepalive record_writing_progress для несохранённой главы и черновика ровно один раз', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    try {
      // Дождёмся резолва getSession() для tokenRef
      await act(async () => { await Promise.resolve(); });
      qc.setQueryData(QUERY_KEYS.chapters('b1'), [meta('c1', 'v1', { words: 10 })]);
      qc.setQueryData(QUERY_KEYS.draftScenes('b1'), [
        { id: 'd1', book_id: 'b1', user_id: 'u1', title: 'Сцена', content: '<p>один</p>', words: 1, position: 0, created_at: '2026-01-01', updated_at: '2026-01-01' },
      ]);

      act(() => {
        api.schedule('c1', { content: '<p>новая правка</p>', words: 25 });
        api.scheduleDraft('d1', { content: '<p>один два три четыре</p>', words: 4 });
      });

      act(() => { window.dispatchEvent(new Event('pagehide')); });

      const rpcCalls = fetchSpy.mock.calls.filter(([url]) => String(url).includes('/rest/v1/rpc/record_writing_progress'));
      expect(rpcCalls).toHaveLength(2);
      const bodies = rpcCalls.map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
      expect(bodies).toEqual(expect.arrayContaining([
        expect.objectContaining({ p_book_id: 'b1', p_doc_kind: 'chapter', p_doc_id: 'c1', p_delta: 15 }),
        expect.objectContaining({ p_book_id: 'b1', p_doc_kind: 'draft', p_doc_id: 'd1', p_delta: 3 }),
      ]));
      expect(rpcCalls.every(([, init]) => init?.keepalive === true)).toBe(true);

      // Повторный pagehide (например, после bfcache) не дублирует уже отправленную дельту
      act(() => { window.dispatchEvent(new Event('pagehide')); });
      const rpcCallsAfter = fetchSpy.mock.calls.filter(([url]) => String(url).includes('/rest/v1/rpc/record_writing_progress'));
      expect(rpcCallsAfter).toHaveLength(2);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('cancelChapter отменяет отложенное сохранение главы, чистит локальный черновик и не мешает другой главе', async () => {
    updateChapterMeta.mockImplementation(async (id) => meta(id, 'w2'));
    writeDraft('c1', '<p>Старый черновик</p>', 'v1');

    act(() => {
      api.scheduleContent('c1', '<p>Удаляемая глава</p>');
      api.scheduleContent('c2', '<p>Остающаяся глава</p>');
    });
    act(() => api.cancelChapter('c1'));

    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });

    expect(updateChapterMeta).toHaveBeenCalledTimes(1);
    expect(updateChapterMeta.mock.calls[0][0]).toBe('c2');
    expect(readDraft('c1')).toBeNull();
  });

  it('cancelChapter при пустой очереди отменяет таймер, чистит локальный черновик и сбрасывает saveState из saving в idle', async () => {
    act(() => api.scheduleContent('c1', '<p>Несохранённый текст</p>'));
    expect(api.saveState).toBe('saving');

    act(() => api.cancelChapter('c1'));

    await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });

    expect(updateChapterMeta).not.toHaveBeenCalled();
    expect(readDraft('c1')).toBeNull();
    expect(api.saveState).toBe('idle');
  });

  it('cancelChapter во время in-flight PATCH игнорирует null-ответ (без ложного SaveNotice и без черновика) и сбрасывает hasUnsaved', async () => {
    let resolvePatch!: (v: ReturnType<typeof meta> | null) => void;
    updateChapterMeta.mockImplementationOnce(
      () => new Promise((r) => { resolvePatch = r; }),
    );
    getChapterState.mockResolvedValue(null);

    act(() => api.scheduleContent('c1', '<p>Текст перед удалением</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(750); });
    expect(updateChapterMeta).toHaveBeenCalledTimes(1);
    expect(api.hasUnsaved()).toBe(true);

    act(() => api.cancelChapter('c1'));
    expect(api.hasUnsaved()).toBe(false);
    expect(api.saveState).toBe('idle');

    await act(async () => {
      resolvePatch(null);
      await Promise.resolve();
    });

    expect(getChapterState).not.toHaveBeenCalled();
    expect(api.notice).toBeNull();
    expect(readDraft('c1')).toBeNull();
    expect(api.saveState).toBe('idle');
  });

  it('ставит удаление в очередь, если создание офлайн-главы уже отправлено на сервер', async () => {
    const id = 'c1';
    const key = offlineChapters.key(id);
    await upsertOutboxItem({
      id: key, kind: 'chapter_create', entityId: id, bookId: 'b1',
      payload: { id, title: 'Глава', content: '', words: 0, position: 0, synopsis: '', status: 'draft' },
      queuedAt: Date.now(),
    });
    let finishCreate!: () => void;
    createChapterMock.mockImplementationOnce(() => new Promise((resolve) => {
      finishCreate = () => resolve({ ...meta(id, 'v2'), content: '<p>Текст</p>' });
    }));

    act(() => api.scheduleContent(id, '<p>Текст</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(750); });
    expect(createChapterMock).toHaveBeenCalledOnce();
    act(() => api.cancelChapter(id, { clearOutbox: false }));
    await queueOfflineDelete({
      id: key, kind: 'chapter_delete', entityId: id, bookId: 'b1', queuedAt: Date.now(),
    });
    await act(async () => { finishCreate(); });

    expect(await getOutboxItem(key)).toMatchObject({ kind: 'chapter_delete' });
    expect(api.hasUnsaved()).toBe(false);
  });

  it.each(['успел', 'упал'])('выход во время создания главы не ставит в очередь её удаление (запрос %s)', async (outcome) => {
    const id = 'c1';
    const key = offlineChapters.key(id);
    await upsertOutboxItem({
      id: key, kind: 'chapter_create', entityId: id, bookId: 'b1',
      payload: { id, title: 'Глава', content: '', words: 0, position: 0, synopsis: '', status: 'draft' },
      queuedAt: Date.now(),
    });
    let finishCreate!: () => void;
    createChapterMock.mockImplementationOnce(() => new Promise((resolve, reject) => {
      finishCreate = () => (outcome === 'успел'
        ? resolve({ ...meta(id, 'v2'), content: '<p>Текст</p>' })
        : reject(new Error('offline')));
    }));

    act(() => api.scheduleContent(id, '<p>Текст</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(750); });
    expect(createChapterMock).toHaveBeenCalledOnce();
    await act(async () => { await clearOfflineStore(); });
    await act(async () => { finishCreate(); await vi.advanceTimersByTimeAsync(3000); });

    expect(await getOutboxItem(key)).toBeNull();
    expect(readDraft(id)).toBeNull();
    expect(await getCachedChapterContent(id)).toBeNull();
  });

  it('cancelChapter во время in-flight PATCH игнорирует reject (без возврата в очередь, без saveState=error и без ретраев)', async () => {
    let rejectPatch!: (e: Error) => void;
    updateChapterMeta.mockImplementationOnce(
      () => new Promise((_r, rej) => { rejectPatch = rej; }),
    );

    act(() => api.scheduleContent('c1', '<p>Текст перед удалением</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(750); });

    act(() => api.cancelChapter('c1'));

    await act(async () => {
      rejectPatch(new Error('Network down'));
      await Promise.resolve();
    });

    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });

    expect(updateChapterMeta).toHaveBeenCalledTimes(1);
    expect(api.saveState).toBe('idle');
    expect(api.hasUnsaved()).toBe(false);
    expect(readDraft('c1')).toBeNull();
  });
});
