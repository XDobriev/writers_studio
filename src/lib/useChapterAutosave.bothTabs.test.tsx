// @vitest-environment jsdom
// Две вкладки без сети, печатали в обеих (L-36): очередь на устройстве одна, и текст, который
// в ней перетёрла другая вкладка, должен остаться восстановимым.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChapterMeta, ChapterPatch } from './chapters';
import type { DraftScene } from './draftScenes';

vi.mock('./supabase', () => ({
  supabase: {
    // Только проверка «видна ли книга».
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { id: 'b1' }, error: null }) }) }) }),
    auth: {
      getSession: () => Promise.resolve({ data: { session: { access_token: 't' } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}));

const updateChapterMeta = vi.fn<(id: string, patch: ChapterPatch, expected?: string | null) => Promise<ChapterMeta | null>>();
const getChapterState = vi.fn<(id: string) => Promise<{ content: string; updated_at: string } | null>>();
const createChapter = vi.fn<(bookId: string, userId: string, patch: { content?: string }) => Promise<ChapterMeta & { content: string }>>();
vi.mock('./chapters', async (orig) => ({
  ...(await orig<typeof import('./chapters')>()),
  updateChapterMeta: (id: string, patch: ChapterPatch, expected?: string | null) => updateChapterMeta(id, patch, expected),
  getChapterState: (id: string) => getChapterState(id),
  createChapter: (b: string, u: string, patch: { content?: string }) => createChapter(b, u, patch),
}));
const createVersion = vi.fn<(...args: unknown[]) => Promise<void>>();
vi.mock('./versions', () => ({ createVersion: (...args: unknown[]) => createVersion(...args) }));
const rescueDeletedScene = vi.fn<(source: { content: string }) => Promise<DraftScene | null>>();
const preserveForeignScene = vi.fn<(source: DraftScene, userId: string) => Promise<DraftScene>>();
const updateDraftSceneIfUnchanged = vi.fn<(id: string, patch: { content?: string }, expected: string) => Promise<DraftScene | null>>();
const getDraftScene = vi.fn<(id: string) => Promise<DraftScene | null>>();
vi.mock('./draftScenes', async (orig) => ({
  ...(await orig<typeof import('./draftScenes')>()),
  updateDraftSceneIfUnchanged: (id: string, patch: { content?: string }, expected: string) => updateDraftSceneIfUnchanged(id, patch, expected),
  updateDraftScene: () => Promise.resolve({ ...scene, updated_at: 'v2' }),
  getDraftScene: (id: string) => getDraftScene(id),
  preserveForeignScene: (source: DraftScene, userId: string) => preserveForeignScene(source, userId),
  rescueDeletedScene: (source: { content: string }) => rescueDeletedScene(source),
}));
vi.mock('./crossrefs', () => ({
  listMatchableCharacters: () => Promise.resolve([]),
  syncBacklinks: () => Promise.resolve(),
}));
vi.mock('./books', async (orig) => ({
  ...(await orig<typeof import('./books')>()),
  recordWritingProgress: () => Promise.resolve(0),
}));

import { useChapterAutosave, type ChapterAutosave } from './useChapterAutosave';
import { replayOutboxItem } from './offlineSync';
import { QUERY_KEYS } from './queries';
import {
  clearOfflineStore, copyForeignCreate, ensureOfflineStoreOwner, listOfflineConflicts, listOutboxItems,
  resetOfflineStoreLaunchForTest, upsertOutboxItem,
} from './offlineStore';
import { offlineChapters, offlineDrafts } from './offlineEntities';

const T1 = '2026-01-02T10:00:00Z';
const BASE = '<p>Начало.</p>';
const FROM_A = '<p>Начало. Набрано в первой вкладке.</p>';
const FROM_B = '<p>Начало. Набрано во второй вкладке.</p>';

const meta: ChapterMeta = {
  id: 'c1', book_id: 'b1', user_id: 'u1', title: 'Глава', position: 0, synopsis: '',
  words: 1, status: 'draft', created_at: T1, updated_at: T1,
};
const scene: DraftScene = {
  id: 'd1', book_id: 'b1', user_id: 'u1', title: 'Сцена', content: BASE, words: 1, position: 0,
  created_at: T1, updated_at: T1,
};

const network = (online: boolean) => Object.defineProperty(navigator, 'onLine', { value: online, configurable: true, writable: true });

interface Tab { api: ChapterAutosave; root: Root; qc: QueryClient; close: () => void }
const open: Tab[] = [];

// «Вкладка»: свой экземпляр хука и свой кэш React Query, очередь на устройстве общая.
function openTab(): Tab {
  const qc = new QueryClient();
  qc.setQueryData(QUERY_KEYS.chapters('b1'), [meta]);
  qc.setQueryData(QUERY_KEYS.chapterContent('c1'), { id: 'c1', content: BASE, updatedAt: T1 });
  qc.setQueryData(QUERY_KEYS.draftScenes('b1'), [scene]);
  const tab = { qc, root: createRoot(document.createElement('div')) } as Tab;
  function Harness() {
    tab.api = useChapterAutosave({ bookId: 'b1', userId: 'u1', isPro: false });
    return null;
  }
  act(() => { tab.root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness))); });
  act(() => {
    tab.api.trackShownChapter('c1', { content: BASE, updatedAt: T1 });
    tab.api.trackShownDraft('d1', { content: BASE, updatedAt: T1 });
  });
  tab.close = () => {
    open.splice(open.indexOf(tab), 1);
    act(() => tab.root.unmount());
  };
  open.push(tab);
  return tab;
}

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
const type = async (tab: Tab, content: string) => { act(() => { tab.api.scheduleContent('c1', content); }); await settle(); };
const typeScene = async (tab: Tab, content: string) => { act(() => { tab.api.scheduleDraft('d1', { content }); }); await settle(); };

/** Всё, что лежит в очереди на устройстве: это и останется после закрытия вкладок. */
async function queuedTexts(): Promise<string[]> {
  return (await listOutboxItems('b1')).flatMap((item) => {
    const fields = 'payload' in item ? item.payload : 'patch' in item ? item.patch : {};
    const content = (fields as { content?: string }).content;
    return content === undefined ? [] : [content];
  });
}

/** Обе вкладки закрыты без сети; после этого очередь отправляет фоновый синк. */
async function syncAfterRestart() {
  for (const tab of [...open]) tab.close();
  await settle();
  network(true);
  const queryClient = new QueryClient();
  const ctx = { userId: 'u1', pendingChapterCreateIds: new Set<string>(), queryClient };
  await act(async () => {
    for (const item of await listOutboxItems('b1')) await replayOutboxItem(item, ctx);
  });
}

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  resetOfflineStoreLaunchForTest();
  await clearOfflineStore();
  network(false);
  updateChapterMeta.mockReset().mockResolvedValue({ ...meta, updated_at: 'v2' });
  getChapterState.mockReset().mockResolvedValue({ content: BASE, updated_at: T1 });
  createVersion.mockReset().mockResolvedValue(undefined);
  updateDraftSceneIfUnchanged.mockReset().mockResolvedValue({ ...scene, updated_at: 'v2' });
  preserveForeignScene.mockReset().mockImplementation(async (source) => ({ ...source, id: 'copy' }));
  rescueDeletedScene.mockReset().mockResolvedValue({ ...scene, id: 'rescued' });
  createChapter.mockReset().mockResolvedValue({ ...meta, content: '' });
});

afterEach(() => {
  for (const tab of [...open]) tab.close();
  vi.useRealTimers();
});

describe('две вкладки без сети, печатали в обеих', () => {
  it('в очереди остаются оба текста', async () => {
    const a = openTab();
    const b = openTab();
    await type(a, FROM_A);
    await type(b, FROM_B);
    expect(await queuedTexts()).toEqual(expect.arrayContaining([FROM_A, FROM_B]));
  });

  it('после перезапуска текст первой вкладки уходит в «Версии», второй — в главу', async () => {
    await type(openTab(), FROM_A);
    await type(openTab(), FROM_B);
    await syncAfterRestart();

    expect(updateChapterMeta).toHaveBeenCalledWith('c1', expect.objectContaining({ content: FROM_B }), T1);
    expect(createVersion).toHaveBeenCalledExactlyOnceWith(
      'c1', 'u1', FROM_A, expect.any(Number), 'manual', expect.stringMatching(/^Из другого окна · /), expect.any(String),
    );
    expect(await listOfflineConflicts('b1')).toHaveLength(1);
    expect(await listOutboxItems('b1')).toEqual([]);
  });

  it('свободная сцена: текст первой вкладки сохраняется сценой-копией', async () => {
    await typeScene(openTab(), FROM_A);
    await typeScene(openTab(), FROM_B);
    await syncAfterRestart();

    expect(preserveForeignScene).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 'd1', book_id: 'b1', title: 'Сцена', content: FROM_A }), 'u1',
    );
    expect(await listOutboxItems('b1')).toEqual([]);
  });

  const copies = async () => (await listOutboxItems('b1')).filter((item) => item.kind.endsWith('_copy'));
  const goOnline = async () => {
    network(true);
    await act(async () => { window.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(2_000); });
  };
  const leave = () => act(async () => {
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    await vi.advanceTimersByTimeAsync(2_000);
  });

  // Отсчёт из общей очереди годится, только если он относится к тексту, который отсюда уйдёт.
  describe('вкладка не берёт из очереди чужой отсчёт', () => {
    const goOnline = async () => {
      network(true);
      act(() => { window.dispatchEvent(new Event('online')); });
      await settle();
    };

    it.each(['глава', 'свободная сцена'])('%s: в очереди только название, а здесь показан старый текст', async (what) => {
      const chapter = what === 'глава';
      const [a, b] = [openTab(), openTab()];
      await settle();
      network(true);
      await (chapter ? type : typeScene)(a, FROM_A);
      network(false);
      act(() => { if (chapter) a.api.schedule('c1', { title: 'Новое' }); else a.api.scheduleDraft('d1', { title: 'Новое' }); });
      await settle();
      await goOnline();
      updateChapterMeta.mockClear();
      updateDraftSceneIfUnchanged.mockClear();
      await (chapter ? type : typeScene)(b, FROM_B);
      const [, , expected] = (chapter ? updateChapterMeta : updateDraftSceneIfUnchanged).mock.calls[0];
      expect(expected).toBe(T1);
    });

    it('чужой текст из очереди уходит со своим отсчётом, а не с отсчётом этой вкладки', async () => {
      const [a, b] = [openTab(), openTab()];
      await settle();
      network(true);
      await typeScene(b, FROM_B);
      network(false);
      await typeScene(a, FROM_A);
      act(() => { b.api.scheduleDraft('d1', { title: 'Новое' }); });
      await settle();
      a.close();
      updateDraftSceneIfUnchanged.mockClear();
      await goOnline();
      const sent = updateDraftSceneIfUnchanged.mock.calls.filter(([, patch]) => patch.content === FROM_A);
      expect(sent.length).toBeGreaterThan(0);
      for (const [, , expected] of sent) expect(expected).toBe(T1);
    });
  });

  it('обычная работа одной вкладки копий не заводит', async () => {
    const a = openTab();
    await type(a, FROM_A);
    await type(a, '<p>Начало. Переписано целиком.</p>');
    await typeScene(a, FROM_A);
    await typeScene(a, '<p>Начало. Переписано целиком.</p>');
    await leave();
    expect(await copies()).toEqual([]);
  });

  it('по очереди, вторая вкладка видела текст первой и переписала его — копии нет', async () => {
    await type(openTab(), FROM_A);
    const b = openTab();
    // Открыта после набора в первой: редактор засеян текстом из очереди.
    act(() => { b.api.trackShownChapter('c1', { content: FROM_A, updatedAt: T1 }); });
    await type(b, '<p>Начало. Набрано в обеих по очереди.</p>');
    expect(await copies()).toEqual([]);
    expect(await queuedTexts()).toEqual(['<p>Начало. Набрано в обеих по очереди.</p>']);
  });

  it('новый текст целиком содержит прежний — копии нет', async () => {
    await type(openTab(), FROM_A);
    await type(openTab(), '<p>Начало. Набрано в первой вкладке. И во второй.</p>');
    expect(await copies()).toEqual([]);
  });

  it('вкладки печатают по очереди, не видя друг друга: копий не больше, чем вкладок', async () => {
    const a = openTab();
    const b = openTab();
    await type(a, '<p>Начало. А один.</p>');
    await type(b, '<p>Начало. Б один.</p>');
    await type(a, '<p>Начало. А один, два.</p>');
    await type(b, '<p>Начало. Б один, два.</p>');
    await type(a, '<p>Начало. А один, два, три.</p>');
    expect((await queuedTexts()).sort()).toEqual(['<p>Начало. А один, два, три.</p>', '<p>Начало. Б один, два.</p>']);
  });

  it('уход со вкладки, где с прошлой записи ничего не набирали, не возвращает её текст поверх чужого', async () => {
    const a = openTab();
    await type(a, FROM_A);
    const b = openTab();
    act(() => { b.api.trackShownChapter('c1', { content: FROM_A, updatedAt: T1 }); });
    const longer = '<p>Начало. Набрано в первой вкладке. Дописано во второй.</p>';
    await type(b, longer);
    b.close();
    await leave();
    expect(await queuedTexts()).toEqual([longer]);
  });

  it('обе вкладки живы, сеть вернулась: запись первой не стирает неотправленный текст второй', async () => {
    const a = openTab();
    const b = openTab();
    await type(a, FROM_A);
    await type(b, FROM_B);
    b.close();
    // Уход со страницы дослать не смог: вкладка уже без сети.
    await settle();
    await goOnline();
    expect(updateChapterMeta).toHaveBeenCalledWith('c1', expect.objectContaining({ content: FROM_A }), T1);
    expect(await queuedTexts()).toEqual([FROM_B]);
  });

  it('глава ждёт создания: чужой текст из записи сохраняется копией до отправки', async () => {
    await act(() => upsertOutboxItem({
      id: offlineChapters.key('c1'), kind: 'chapter_create', entityId: 'c1', bookId: 'b1',
      payload: { id: 'c1', title: 'Глава', position: 0, content: '', words: 0, status: 'draft', synopsis: '' },
      queuedAt: Date.now(),
    }));
    const a = openTab();
    const b = openTab();
    await type(a, FROM_A);
    await type(b, FROM_B);
    // Первая шлёт свой текст, пока в записи лежит текст второй: вторая может перезаписать без сверки.
    let answer!: () => void;
    createChapter.mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve({ ...meta, content: FROM_A }); }));
    b.close();
    await goOnline();
    expect(createChapter).toHaveBeenCalledExactlyOnceWith('b1', 'u1', expect.objectContaining({ content: FROM_A }));
    expect((await queuedTexts()).sort()).toEqual(expect.arrayContaining([FROM_A, FROM_B]));
    expect((await copies()).map((item) => ('payload' in item ? (item.payload as { content: string }).content : ''))).toContain(FROM_B);
    // Очередь отправок главы общая на модуль: незавершённая задержала бы следующие тесты.
    await act(async () => { answer(); });
  });

  it('копия ждёт, пока глава не создана', async () => {
    await type(openTab(), FROM_A);
    await type(openTab(), FROM_B);
    const copy = (await copies())[0];
    const ctx = { userId: 'u1', pendingChapterCreateIds: new Set(['c1']), queryClient: new QueryClient() };
    await expect(replayOutboxItem(copy, ctx)).resolves.toBeNull();
    expect(createVersion).not.toHaveBeenCalled();
  });

  it('повтор отправки копии не плодит версии: id выведен из текста', async () => {
    await type(openTab(), FROM_A);
    await type(openTab(), FROM_B);
    const copy = (await copies())[0];
    const ctx = { userId: 'u1', pendingChapterCreateIds: new Set<string>(), queryClient: new QueryClient() };
    network(true);
    await act(async () => { await replayOutboxItem(copy, ctx); });
    createVersion.mockRejectedValueOnce({ code: '23505' });
    await act(async () => { await replayOutboxItem(copy, ctx); });
    expect(createVersion.mock.calls[0][6]).toBe(createVersion.mock.calls[1][6]);
  });

  it('копию перезаписали, пока прежняя отправлялась: новая остаётся в очереди', async () => {
    const a = openTab();
    const b = openTab();
    await type(a, FROM_A);
    await type(b, FROM_B);
    const copy = (await copies())[0];
    let answer!: () => void;
    createVersion.mockImplementationOnce(() => new Promise((resolve) => { answer = () => resolve(); }));
    const ctx = { userId: 'u1', pendingChapterCreateIds: new Set<string>(), queryClient: new QueryClient() };
    network(true);
    let sending!: Promise<unknown>;
    await act(async () => { sending = replayOutboxItem(copy, ctx); });
    await vi.waitFor(() => expect(createVersion).toHaveBeenCalledOnce());
    network(false);
    await type(a, '<p>Начало. Первая переписала.</p>');
    await type(b, '<p>Начало. Вторая переписала.</p>');
    await act(async () => { answer(); await sending; });
    expect(await queuedTexts()).toContain('<p>Начало. Первая переписала.</p>');
  });

  it('главу удалили, пока копия ждала сеть: текст уходит свободной сценой', async () => {
    await type(openTab(), FROM_A);
    await type(openTab(), FROM_B);
    createVersion.mockRejectedValue({ code: '42501' });
    getChapterState.mockResolvedValue(null);
    for (const tab of [...open]) tab.close();
    network(true);
    const copy = (await copies())[0];
    const ctx = { userId: 'u1', pendingChapterCreateIds: new Set<string>(), queryClient: new QueryClient() };
    await act(async () => { await replayOutboxItem(copy, ctx); });
    expect(rescueDeletedScene).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ content: FROM_A }));
    expect(await copies()).toEqual([]);
  });

  it('сцена, отложенная при закрытии вкладки, не стирает набранное в другой', async () => {
    const a = openTab();
    await typeScene(a, FROM_A);
    await leave();
    for (const tab of [...open]) tab.close();
    await settle();
    await typeScene(openTab(), FROM_B);
    for (const tab of [...open]) tab.close();
    await settle();
    resetOfflineStoreLaunchForTest();
    await act(async () => { await ensureOfflineStoreOwner('u1'); });
    expect((await queuedTexts()).sort()).toEqual(expect.arrayContaining([FROM_A, FROM_B]));
  });

  // Сервер с блокировкой по updated_at, как настоящий.
  function liveServer() {
    const row = { content: BASE, updated_at: T1, version: 1 };
    const versions: string[] = [];
    updateChapterMeta.mockImplementation(async (_id, patch, expected) => {
      if (expected && expected !== row.updated_at) return null;
      if (patch.content !== undefined) {
        row.content = patch.content;
        row.updated_at = `2026-02-0${++row.version}T10:00:00Z`;
      }
      return { ...meta, updated_at: row.updated_at };
    });
    getChapterState.mockImplementation(async () => ({ content: row.content, updated_at: row.updated_at }));
    createVersion.mockImplementation(async (...args) => { versions.push(args[2] as string); });
    return { row, versions };
  }
  /** Сеть вернулась при открытых вкладках: редакторы досылают своё, фоновый синк — копии. */
  async function reconnect() {
    await goOnline();
    const ctx = { userId: 'u1', pendingChapterCreateIds: new Set<string>(), queryClient: new QueryClient() };
    await act(async () => {
      for (const item of await copies()) await replayOutboxItem(item, ctx);
    });
  }

  it('обе вкладки живы: в главе один текст, в «Версиях» другой, без лишних копий', async () => {
    const { row, versions } = liveServer();
    await type(openTab(), FROM_A);
    await type(openTab(), FROM_B);
    await reconnect();
    expect([row.content, ...versions].sort()).toEqual([FROM_A, FROM_B].sort());
    expect(await listOutboxItems('b1')).toEqual([]);
  });

  it('свободная сцена, обе вкладки живы: один текст в сцене, другой сценой-копией', async () => {
    let row = scene;
    const saved: string[] = [];
    updateDraftSceneIfUnchanged.mockImplementation(async (_id, patch, expected) => {
      if (expected !== row.updated_at) return null;
      row = { ...row, content: patch.content ?? row.content, updated_at: '2026-02-02T10:00:00Z' };
      return row;
    });
    getDraftScene.mockImplementation(async () => row);
    preserveForeignScene.mockImplementation(async (source) => {
      saved.push(source.content);
      return { ...source, id: 'copy' };
    });
    await typeScene(openTab(), FROM_A);
    await typeScene(openTab(), FROM_B);
    await reconnect();
    expect([row.content, ...saved].sort()).toEqual([FROM_A, FROM_B].sort());
    expect(await listOutboxItems('b1')).toEqual([]);
  });

  it('переименование из другой вкладки не делает свою запись «чужой»', async () => {
    const a = openTab();
    await type(a, FROM_A);
    const b = openTab();
    act(() => { b.api.schedule('c1', { title: 'Новое название' }); });
    await settle();
    await type(a, '<p>Начало. Переписано целиком.</p>');
    expect(await copies()).toEqual([]);
  });

  it('отправка одного названия не вытесняет неотправленный текст другой вкладки', async () => {
    const b = openTab();
    await type(openTab(), FROM_A);
    network(true);
    act(() => { b.api.schedule('c1', { title: 'Новое название' }); });
    await settle();
    expect(updateChapterMeta).toHaveBeenCalledWith('c1', { title: 'Новое название' }, undefined);
    const [item, ...rest] = await listOutboxItems('b1');
    expect(rest).toEqual([]);
    expect(item).toMatchObject({ kind: 'chapter_update', patch: { content: FROM_A } });
  });

  it('из очереди ушёл текст, которого редактор не показывает: следующая буква не стирает его без копии', async () => {
    const { row, versions } = liveServer();
    await type(openTab(), FROM_A);
    for (const tab of [...open]) tab.close();
    await settle();
    // Эта вкладка уже показывает более новый текст с сервера, а запись в очереди начата раньше.
    const NEWER = '<p>Начало. Набрано на телефоне.</p>';
    const T3 = '2026-01-05T10:00:00Z';
    row.content = NEWER; row.updated_at = T3;
    const b = openTab();
    act(() => { b.api.trackShownChapter('c1', { content: NEWER, updatedAt: T3 }); });
    await goOnline();
    expect(row.content).toBe(FROM_A);
    await type(b, `${NEWER}<p>И дальше.</p>`);
    expect(row.content).toBe(`${NEWER}<p>И дальше.</p>`);
    expect(versions).toContain(FROM_A);
  });

  it('обе вкладки разом создают главу: вторая перезаписывает первую, но оба текста целы', async () => {
    await act(() => upsertOutboxItem({
      id: offlineChapters.key('c1'), kind: 'chapter_create', entityId: 'c1', bookId: 'b1',
      payload: { id: 'c1', title: 'Глава', position: 0, content: '', words: 0, status: 'draft', synopsis: '' },
      queuedAt: Date.now(),
    }));
    const { row, versions } = liveServer();
    // Обе читают запись до того, как первая её снимет; второе создание пишет поверх без сверки.
    createChapter.mockImplementation(async (_b, _u, patch) => {
      row.content = patch.content ?? '';
      return { ...meta, content: row.content };
    });
    await type(openTab(), FROM_A);
    await type(openTab(), FROM_B);
    await reconnect();
    expect([row.content, ...versions]).toEqual(expect.arrayContaining([FROM_A, FROM_B]));
  });

  it('чужая «своя отправка» из записи не заставляет принять чужой текст за свой', async () => {
    const { row, versions } = liveServer();
    const a = openTab();
    const b = openTab();
    await type(b, FROM_B);
    await type(a, FROM_A);
    // Первая успела отправить и записать это в очередь; ответ ещё не пришёл.
    await act(() => upsertOutboxItem({
      id: offlineChapters.key('c1'), kind: 'chapter_update', entityId: 'c1', bookId: 'b1',
      patch: { content: FROM_A }, baseUpdatedAt: T1, baseContent: BASE, sentContent: FROM_A, queuedAt: Date.now(),
    }));
    row.content = FROM_A;
    row.updated_at = '2026-03-01T10:00:00Z';
    a.close();
    await goOnline();
    expect(row.content).toBe(FROM_B);
    expect(versions).toContain(FROM_A);
  });

  it('копия из записи создания без подписи одна, сколько бы раз ни повторялась отправка', async () => {
    await act(() => upsertOutboxItem({
      id: offlineChapters.key('c1'), kind: 'chapter_create', entityId: 'c1', bookId: 'b1',
      payload: { id: 'c1', title: 'Глава', position: 0, content: FROM_A, words: 4, status: 'draft', synopsis: '' },
      queuedAt: Date.now(),
    }));
    await act(() => copyForeignCreate(offlineChapters.key('c1'), { writer: 'b' }, FROM_B));
    await act(() => copyForeignCreate(offlineChapters.key('c1'), { writer: 'b' }, FROM_B));
    expect(await copies()).toHaveLength(1);
  });
});

// Одна вкладка: отправка дошла, ответ потерялся, дописали и перезагрузились. Новый экземпляр
// редактора текста из очереди «не видел», но отправленный раньше — всё равно свой.
describe('перезагрузка после отправки без ответа', () => {
  const MORE = '<p>Начало. Набрано в первой вкладке. И ещё дописано.</p>';
  const T2 = '2026-02-02T10:00:00Z';

  function reload(): Tab {
    const tab = openTab();
    tab.close();
    const qc = new QueryClient();
    qc.setQueryData(QUERY_KEYS.chapters('b1'), [meta]);
    qc.setQueryData(QUERY_KEYS.draftScenes('b1'), [scene]);
    const next = { qc, root: createRoot(document.createElement('div')) } as Tab;
    function Harness() {
      next.api = useChapterAutosave({ bookId: 'b1', userId: 'u1', isPro: false });
      return null;
    }
    act(() => { next.root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness))); });
    next.close = () => {
      open.splice(open.indexOf(next), 1);
      act(() => next.root.unmount());
    };
    open.push(next);
    return next;
  }

  /** Сервер с блокировкой; ответ на первую запись теряется. */
  function lossyChapter(content = BASE, updatedAt = T1) {
    const row = { content, updated_at: updatedAt };
    const versions: string[] = [];
    let lose = content === BASE;
    updateChapterMeta.mockImplementation(async (_id, patch, expected) => {
      if (expected && expected !== row.updated_at) return null;
      row.content = patch.content ?? row.content;
      row.updated_at = lose ? T2 : '2026-03-03T10:00:00Z';
      if (lose) {
        lose = false;
        network(false);
        throw new TypeError('Failed to fetch');
      }
      return { ...meta, updated_at: row.updated_at };
    });
    getChapterState.mockImplementation(async () => ({ ...row }));
    createVersion.mockImplementation(async (...args) => { versions.push(args[2] as string); });
    return { row, versions };
  }

  function lossyScene(content = BASE, updatedAt = T1) {
    let row: DraftScene = { ...scene, content, updated_at: updatedAt };
    const saved: string[] = [];
    let lose = content === BASE;
    updateDraftSceneIfUnchanged.mockImplementation(async (_id, patch, expected) => {
      if (expected !== row.updated_at) return null;
      row = { ...row, content: patch.content ?? row.content, updated_at: lose ? T2 : '2026-03-03T10:00:00Z' };
      if (lose) {
        lose = false;
        network(false);
        throw new TypeError('Failed to fetch');
      }
      return row;
    });
    getDraftScene.mockImplementation(async () => row);
    preserveForeignScene.mockImplementation(async (source) => {
      saved.push(source.content);
      return { ...source, id: 'copy' };
    });
    return { current: () => row, saved };
  }

  const reopen = async () => {
    network(true);
    const tab = reload();
    await settle();
    await settle();
    return tab;
  };

  it('глава: своя прежняя отправка не уходит в «Версии»', async () => {
    const { row, versions } = lossyChapter();
    network(true);
    const a = openTab();
    await type(a, FROM_A);
    await type(a, MORE);
    a.close();
    await settle();
    const b = await reopen();
    expect(row.content).toBe(MORE);
    expect(versions).toEqual([]);
    expect(b.api.notice).toBeNull();
  });

  it('свободная сцена: своя прежняя отправка не становится копией', async () => {
    const { current, saved } = lossyScene();
    network(true);
    const a = openTab();
    await typeScene(a, FROM_A);
    await typeScene(a, MORE);
    a.close();
    await settle();
    const b = await reopen();
    expect(current().content).toBe(MORE);
    expect(saved).toEqual([]);
    expect(b.api.notice).toBeNull();
  });

  it('глава: запись прежней версии приложения, без подписи', async () => {
    const { row, versions } = lossyChapter(FROM_A, T2);
    await act(() => upsertOutboxItem({
      id: offlineChapters.key('c1'), kind: 'chapter_update', entityId: 'c1', bookId: 'b1',
      patch: { content: MORE, words: 6 }, baseUpdatedAt: T1, baseContent: BASE, sentContent: FROM_A, queuedAt: Date.now(),
    }));
    await reopen();
    expect(row.content).toBe(MORE);
    expect(versions).toEqual([]);
  });

  it('свободная сцена: запись прежней версии приложения, без подписи', async () => {
    const { current, saved } = lossyScene(FROM_A, T2);
    await act(() => upsertOutboxItem({
      id: offlineDrafts.key('d1'), kind: 'draft_update', entityId: 'd1', bookId: 'b1',
      patch: { content: MORE, words: 6 }, baseUpdatedAt: T1, baseContent: BASE, sentContent: FROM_A, queuedAt: Date.now(),
    }));
    await reopen();
    expect(current().content).toBe(MORE);
    expect(saved).toEqual([]);
  });
});
