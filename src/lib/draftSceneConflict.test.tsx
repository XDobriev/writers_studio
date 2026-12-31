// @vitest-environment jsdom
// L-12: свободная сцена открыта в двух местах. Правка из устаревшей вкладки не должна
// молча затирать текст, дописанный с другого устройства или соавтором.
// Настоящие useChapterAutosave + chapterSync + offlineSync + draftScenes + repository;
// подменён только слой supabase: «сервер» в памяти, который двигает updated_at при любом UPDATE
// и не находит строку по устаревшему updated_at.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DraftScene } from './draftScenes';
import type { ChapterMeta } from './chapters';

type Row = Record<string, unknown>;
const server = vi.hoisted(() => ({
  tables: {
    draft_scenes: new Map<string, Record<string, unknown>>(),
    chapters: new Map<string, Record<string, unknown>>(),
    // Книга на месте: без неё отправка решила бы, что доступ отозван.
    books: new Map<string, Record<string, unknown>>([['b1', { id: 'b1' }]]),
  },
  tick: 0,
  nextId: 0,
  failInserts: 0,
  /** Пока не выполнен, UPDATE не получает ответа. */
  slowUpdate: null as Promise<void> | null,
  /** DELETE выполнен, а ответ до клиента не дошёл. */
  lostDeleteResponses: 0,
  /** Сервер отказал в удалении: строка остаётся. */
  failDeletes: 0,
  /** Перенос сцены выполнен, а ответ до клиента не дошёл. */
  lostMoveResponses: 0,
  /** Запрос на перенос не дошёл до сервера. */
  droppedMoves: 0,
  failSelects: 0,
  /** Что триггер положил бы в корзину: строки глав в момент удаления. */
  trash: [] as Record<string, unknown>[],
  /** Разовое событие «посреди запроса к таблице»: что происходит, пока он идёт. */
  during: null as null | { table: string; op: string; run: () => void },
}));

const rows = () => server.tables.draft_scenes;

function bump(): string {
  server.tick += 1;
  return `2026-01-01T00:00:${String(server.tick).padStart(2, '0')}Z`;
}

/** Второе устройство или соавтор: пишет мимо нашей вкладки. */
function foreignWrite(id: string, patch: Row) {
  Object.assign(rows().get(id)!, patch, { updated_at: bump() });
}

function query(table: 'draft_scenes' | 'chapters' | 'books', op: 'update' | 'select' | 'insert' | 'delete', patch?: Row) {
  const filters: [string, unknown][] = [];
  const store = server.tables[table];
  const run = (single: boolean): Promise<{ data: Row | null; error: { code: string; message: string } | null }> => {
    const during = server.during;
    if (during && during.table === table && during.op === op) {
      server.during = null;
      during.run();
    }
    if (op === 'insert') {
      if (server.failInserts > 0) {
        server.failInserts -= 1;
        return Promise.resolve({ data: null, error: { code: '500', message: 'insert failed' } });
      }
      const id = (patch?.id as string | undefined) ?? `new-${++server.nextId}`;
      if (store.has(id)) return Promise.resolve({ data: null, error: { code: '23505', message: 'duplicate' } });
      const now = bump();
      const row: Row = { ...patch, id, created_at: now, updated_at: now };
      store.set(id, row);
      return Promise.resolve({ data: { ...row }, error: null });
    }
    if (op === 'select' && table === 'draft_scenes' && server.failSelects > 0) {
      server.failSelects -= 1;
      return Promise.resolve({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' } });
    }
    const found = [...store.values()].filter((r) => filters.every(([c, v]) => r[c] === v));
    if (op === 'delete' && server.failDeletes > 0) {
      server.failDeletes -= 1;
      return Promise.resolve({ data: null, error: { code: '42501', message: 'denied' } });
    }
    if (op === 'delete') {
      for (const r of found) {
        if (table === 'chapters') server.trash.push({ ...r });
        store.delete(r.id as string);
      }
      if (server.lostDeleteResponses > 0) {
        server.lostDeleteResponses -= 1;
        return Promise.resolve({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' } });
      }
      return Promise.resolve({ data: found.map((r) => ({ ...r })) as unknown as Row, error: null });
    }
    if (found.length === 0) {
      return Promise.resolve({ data: null, error: single ? { code: 'PGRST116', message: 'no rows' } : null });
    }
    if (op === 'update') for (const r of found) Object.assign(r, patch, { updated_at: bump() });
    return Promise.resolve({ data: { ...found[0] }, error: null });
  };
  const answer = (single: boolean) => (op === 'update' && server.slowUpdate
    ? server.slowUpdate.then(() => run(single))
    : run(single));
  const q = {
    eq(col: string, val: unknown) { filters.push([col, val]); return q; },
    select() { return q; },
    order() { return q; },
    maybeSingle: () => answer(false),
    single: () => answer(true),
    then: (resolve: (v: unknown) => unknown) => (op === 'select'
      ? Promise.resolve({ data: [...store.values()].filter((r) => filters.every(([c, v]) => r[c] === v)).map((r) => ({ ...r })), error: null })
      : run(false)).then(resolve),
  };
  return q;
}

/** insert_draft_scene и convert_draft_scene: всё или ничего (supabase/tests/scene_move.sql). */
function moveScene(name: string, args: Row): { data: Row | null; error: { code: string; message: string } | null } {
  const during = server.during;
  if (during?.table === 'rpc') {
    server.during = null;
    during.run();
  }
  if (server.droppedMoves > 0) {
    server.droppedMoves -= 1;
    return { data: null, error: { code: '', message: 'TypeError: Failed to fetch' } };
  }
  const scene = rows().get(args.p_scene_id as string);
  if (!scene || scene.updated_at !== args.p_scene_updated_at) return { data: null, error: null };
  const id = args.p_chapter_id as string;
  const chapters = server.tables.chapters;
  if (name === 'insert_draft_scene') {
    const chapter = chapters.get(id);
    if (chapter?.updated_at !== args.p_chapter_updated_at) {
      return { data: null, error: { code: 'P0001', message: 'Главу изменили или удалили, пока шла запись. Повторите ещё раз.' } };
    }
    Object.assign(chapter!, { content: args.p_content, words: args.p_words, updated_at: bump() });
  } else {
    chapters.set(id, { id, book_id: 'b1', title: args.p_title, content: scene.content, words: args.p_words, position: args.p_position, updated_at: bump() });
  }
  rows().delete(scene.id as string);
  if (server.lostMoveResponses > 0) {
    server.lostMoveResponses -= 1;
    return { data: null, error: { code: '', message: 'TypeError: Failed to fetch' } };
  }
  return { data: { ...chapters.get(id)! }, error: null };
}

vi.mock('./supabase', () => ({
  supabase: {
    from: (table: 'draft_scenes' | 'chapters' | 'books') => ({
      insert: (row: Row) => query(table, 'insert', row),
      update: (patch: Row) => query(table, 'update', patch),
      select: () => query(table, 'select'),
      delete: () => query(table, 'delete'),
    }),
    rpc: (name: string, args: Row) => (name.endsWith('_draft_scene')
      ? { maybeSingle: async () => moveScene(name, args) }
      : Promise.resolve({ error: null })),
    auth: {
      getSession: () => Promise.resolve({ data: { session: { access_token: 't', user: { id: 'u1' } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
  ensureAuthReady: vi.fn(),
}));

vi.mock('./books', async (orig) => ({
  ...(await orig<typeof import('./books')>()),
  recordWritingProgress: () => Promise.resolve(0),
}));

import { useChapterAutosave, type ChapterAutosave } from './useChapterAutosave';
import { useOutlineMutations } from './useOutlineMutations';
import { createDraftScene } from './draftScenes';
import { replayOutboxItem } from './offlineSync';
import { QUERY_KEYS } from './queries';
import { clearOfflineStore, listOfflineConflicts, listOutboxItems, upsertOutboxItem } from './offlineStore';

const LAPTOP = '<p>Начало, ноутбук</p>';
const PHONE = '<p>Начало, дописано с телефона</p>';
const MINE = '<p>Начало, ноутбук и ещё</p>';

let root: Root;
let qc: QueryClient;
let autosave: ChapterAutosave;
let mutations: ReturnType<typeof useOutlineMutations>;
const setError = vi.fn();

function Harness() {
  autosave = useChapterAutosave({ bookId: 'b1', userId: 'u1', isPro: false });
  mutations = useOutlineMutations({
    bookId: 'b1',
    userId: 'u1',
    chapters: qc.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('b1')) ?? [],
    draftScenes: qc.getQueryData<DraftScene[]>(QUERY_KEYS.draftScenes('b1')),
    setError,
    onCancelDraftSave: autosave.cancelDraft,
    draftSeenTexts: autosave.seenDraftTexts,
    onCancelChapterSave: autosave.cancelChapter,
    chapterSeenTexts: autosave.seenChapterTexts,
    onDraftNotice: autosave.setNotice,
  });
  return null;
}

function mount() {
  act(() => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness))); });
}

const scenes = () => [...rows().values()].map((r) => ({ ...r }) as unknown as DraftScene);
const contents = () => [...rows().values()].map((r) => r.content);
const copies = () => [...rows().values()].filter((r) => r.id !== 's1');
const original = () => rows().get('s1')!;

/** Список сцен в кэше такой, каким его отдал сервер. */
function loadScenes() {
  qc.setQueryData(QUERY_KEYS.draftScenes('b1'), scenes());
}

/** Редактор открыл сцену и показывает то, что сейчас лежит в кэше. */
function showScene() {
  const shown = qc.getQueryData<DraftScene[]>(QUERY_KEYS.draftScenes('b1'))!.find((d) => d.id === 's1')!;
  act(() => autosave.trackShownDraft('s1', { content: shown.content, updatedAt: shown.updated_at }));
}

const tick = (ms = 900) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function type(html: string) {
  act(() => autosave.scheduleDraft('s1', { content: html }));
  await tick();
}

/** Фоновая отправка очереди: в приложении она идёт, когда редактор книги закрыт. */
async function replayQueue() {
  const [item] = await listOutboxItems('b1');
  await replayOutboxItem(item, { userId: 'u1', pendingChapterCreateIds: new Set(), queryClient: qc });
}

function queueEdit(extra: { baseUpdatedAt: string | null; baseContent?: string; sentContent?: string }) {
  return upsertOutboxItem({
    id: 'draft:s1', kind: 'draft_update', entityId: 's1', bookId: 'b1',
    patch: { content: MINE }, queuedAt: 1, ...extra,
  });
}

beforeEach(async () => {
  vi.useFakeTimers();
  // Настоящий digest отвечает из другого потока, и фейковые таймеры его не дожидаются.
  vi.spyOn(crypto.subtle, 'digest').mockImplementation((_algorithm, data) =>
    Promise.resolve(new Uint8Array(createHash('sha256').update(data as Uint8Array).digest()).buffer));
  localStorage.clear();
  await clearOfflineStore();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
  server.tables.draft_scenes.clear();
  server.tables.chapters.clear();
  server.tick = 0;
  server.nextId = 0;
  server.failInserts = 0;
  server.during = null;
  server.trash.length = 0;
  server.lostDeleteResponses = 0;
  server.lostMoveResponses = 0;
  server.droppedMoves = 0;
  server.failSelects = 0;
  server.failDeletes = 0;
  server.slowUpdate = null;
  setError.mockClear();
  rows().set('s1', {
    id: 's1', book_id: 'b1', user_id: 'u1', title: 'Сцена у костра', content: LAPTOP,
    words: 2, position: 0, created_at: bump(), updated_at: bump(),
  });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(document.createElement('div'));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe('свободная сцена: автосохранение в устаревшей вкладке', () => {
  it('чужой текст сохраняется копией, а автор видит уведомление', async () => {
    loadScenes();
    mount();
    showScene();
    foreignWrite('s1', { content: PHONE });

    await type(MINE);

    expect(original().content).toBe(MINE);
    expect(copies()).toHaveLength(1);
    expect(copies()[0].content).toBe(PHONE);
    expect(copies()[0].title).toMatch(/^Сцена у костра \(копия из другого окна/);
    expect(autosave.notice).toMatch(/другом окне/);
    expect(await listOfflineConflicts('b1')).toMatchObject([{ kind: 'draft', chapterId: 's1' }]);
    expect(qc.getQueryData<DraftScene[]>(QUERY_KEYS.draftScenes('b1'))!.map((d) => d.content)).toContain(PHONE);
  });

  it('выход из аккаунта, пока создаётся сцена, не ставит в очередь её удаление', async () => {
    await upsertOutboxItem({
      id: 'draft:s2', kind: 'draft_create', entityId: 's2', bookId: 'b1',
      payload: { id: 's2', title: 'Новая', content: '<p>Набрано</p>', words: 1, position: 1 }, queuedAt: 1,
    });
    loadScenes();
    let wiping: Promise<void> | undefined;
    server.during = { table: 'draft_scenes', op: 'insert', run: () => { wiping = clearOfflineStore(); } };
    mount();
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    await act(async () => { await wiping; });
    expect(wiping).toBeDefined();
    expect(rows().get('s2')?.content).toBe('<p>Набрано</p>');
    expect(await listOutboxItems('b1')).toEqual([]);
  });

  it('список перечитан под открытым редактором: отсчёт идёт от показанного текста', async () => {
    loadScenes();
    mount();
    showScene();
    foreignWrite('s1', { content: PHONE });
    loadScenes(); // вернулись на вкладку: в кэше уже телефонный текст, в редакторе — старый

    await type(MINE);

    expect(contents()).toContain(PHONE);
    expect(original().content).toBe(MINE);
  });

  it('переименование в старой вкладке не прячет чужой текст от следующей правки', async () => {
    loadScenes();
    mount();
    showScene();
    foreignWrite('s1', { content: PHONE });
    act(() => autosave.scheduleDraft('s1', { title: 'Новое имя' }));
    await tick();

    await type(MINE);

    expect(contents()).toContain(PHONE);
    expect(original().content).toBe(MINE);
  });

  it('на другом устройстве сменили только название: копии нет', async () => {
    loadScenes();
    mount();
    showScene();
    foreignWrite('s1', { title: 'С телефона' });

    await type(MINE);

    expect(original().content).toBe(MINE);
    expect(copies()).toHaveLength(0);
    expect(autosave.notice).toBeNull();
  });

  it('свои правки подряд копий не плодят', async () => {
    loadScenes();
    mount();
    showScene();

    await type('<p>раз</p>');
    await type('<p>раз два</p>');
    showScene();
    await type('<p>раз два три</p>');

    expect(original().content).toBe('<p>раз два три</p>');
    expect(copies()).toHaveLength(0);
  });

  it('копию создать не удалось: чужой текст не перезаписан, повтор доводит дело до конца', async () => {
    loadScenes();
    mount();
    showScene();
    foreignWrite('s1', { content: PHONE });
    server.failInserts = 1;

    await type(MINE);
    expect(original().content).toBe(PHONE);

    await tick(5_000);
    expect(original().content).toBe(MINE);
    expect(copies().map((r) => r.content)).toEqual([PHONE]);
  });

  it('неотправленная правка прошлой сессии важнее того, что уже показал редактор', async () => {
    const base = original().updated_at as string;
    await queueEdit({ baseUpdatedAt: base, baseContent: LAPTOP });
    foreignWrite('s1', { content: PHONE });
    loadScenes();
    mount();
    showScene();

    await tick();

    expect(original().content).toBe(MINE);
    expect(contents()).toContain(PHONE);
  });
});

describe('свободная сцена: фоновая отправка очереди', () => {
  it('чужой текст сохраняется копией и попадает в список конфликтов', async () => {
    await queueEdit({ baseUpdatedAt: original().updated_at as string, baseContent: LAPTOP });
    foreignWrite('s1', { content: PHONE });

    await replayQueue();

    expect(original().content).toBe(MINE);
    expect(contents()).toContain(PHONE);
    expect(await listOfflineConflicts('b1')).toMatchObject([{ kind: 'draft', chapterId: 's1' }]);
    expect(await listOutboxItems('b1')).toHaveLength(0);
  });

  it('сдвинулось только updated_at: копии нет', async () => {
    await queueEdit({ baseUpdatedAt: original().updated_at as string, baseContent: LAPTOP });
    foreignWrite('s1', { title: 'С телефона' });

    await replayQueue();

    expect(original().content).toBe(MINE);
    expect(copies()).toHaveLength(0);
  });

  it('на сервере наш же текст из оборванной отправки: копии нет', async () => {
    await queueEdit({
      baseUpdatedAt: original().updated_at as string, baseContent: LAPTOP, sentContent: '<p>наша отправка</p>',
    });
    foreignWrite('s1', { content: '<p>наша отправка</p>' });

    await replayQueue();

    expect(original().content).toBe(MINE);
    expect(copies()).toHaveLength(0);
  });

  it('запись старой версии приложения без точки отсчёта не затирает другой текст молча', async () => {
    await queueEdit({ baseUpdatedAt: null });
    foreignWrite('s1', { content: PHONE });

    await replayQueue();

    expect(original().content).toBe(MINE);
    expect(contents()).toContain(PHONE);
  });
});

describe('свободная сцена: повторное создание с тем же id', () => {
  it('сцену успели изменить: её текст сохраняется копией', async () => {
    foreignWrite('s1', { content: PHONE });

    await createDraftScene('b1', 'u1', { id: 's1', content: MINE });

    expect(original().content).toBe(MINE);
    expect(contents()).toContain(PHONE);
  });

  it('сцену после создания не трогали: это наш же INSERT, копии нет', async () => {
    original().updated_at = original().created_at;

    await createDraftScene('b1', 'u1', { id: 's1', content: MINE });

    expect(original().content).toBe(MINE);
    expect(copies()).toHaveLength(0);
  });
});

describe('свободная сцена: перенос в рукопись из устаревшей вкладки', () => {
  it('«Превратить в главу» переносит свежий текст, а не показанный старый', async () => {
    loadScenes();
    mount();
    foreignWrite('s1', { content: PHONE });

    await act(async () => { await mutations.convertDraftToChapter('s1', { mode: 'end' }); });

    expect([...server.tables.chapters.values()].map((c) => c.content)).toEqual([PHONE]);
    expect(rows().has('s1')).toBe(false);
  });

  it('«Вставить в главу» вставляет свежий текст', async () => {
    server.tables.chapters.set('c1', { id: 'c1', book_id: 'b1', content: '<p>Глава</p>', words: 1, updated_at: bump() });
    loadScenes();
    mount();
    foreignWrite('s1', { content: PHONE });

    await act(async () => { await mutations.insertDraftToChapter('s1', 'c1', 'end'); });

    expect(server.tables.chapters.get('c1')!.content).toBe(`<p>Глава</p>${PHONE}`);
  });

  it('есть неотправленные правки: перенос отменяется, сцена и очередь на месте', async () => {
    loadScenes();
    mount();
    await tick(50);
    await queueEdit({ baseUpdatedAt: original().updated_at as string, baseContent: LAPTOP });

    await act(async () => { await mutations.convertDraftToChapter('s1', { mode: 'end' }); });

    expect(server.tables.chapters.size).toBe(0);
    expect(rows().has('s1')).toBe(true);
    expect(await listOutboxItems('b1')).toHaveLength(1);
    expect(setError).toHaveBeenCalledWith(expect.stringMatching(/ещё не сохранена/), 'structure');
  });
});

describe('свободная сцена: правка во время переноса в рукопись', () => {
  const TYPED = '<p>Начало, ноутбук, набрано во время переноса</p>';
  const kept = () => scenes().map((d) => d.content);
  const addChapter = () => server.tables.chapters.set('c1', { id: 'c1', book_id: 'b1', content: '<p>Глава</p>', words: 1, updated_at: bump() });

  it('телефон дописал, пока создавалась глава: в неё входит свежий текст', async () => {
    loadScenes();
    mount();
    server.during = { table: 'rpc', op: '', run: () => foreignWrite('s1', { content: PHONE }) };

    await act(async () => { await mutations.convertDraftToChapter('s1', { mode: 'end' }); });

    expect([...server.tables.chapters.values()].map((c) => c.content)).toEqual([PHONE]);
    expect(kept()).toEqual([]);
  });

  it('то же при вставке в главу', async () => {
    addChapter();
    loadScenes();
    mount();
    server.during = { table: 'rpc', op: '', run: () => foreignWrite('s1', { content: PHONE }) };

    await act(async () => { await mutations.insertDraftToChapter('s1', 'c1', 'end'); });

    expect(server.tables.chapters.get('c1')!.content).toBe(`<p>Глава</p>${PHONE}`);
    expect(kept()).toEqual([]);
  });

  it('соавтор дописал саму главу: вставки нет, сцена на месте', async () => {
    addChapter();
    loadScenes();
    mount();
    server.during = { table: 'rpc', op: '', run: () => {
      Object.assign(server.tables.chapters.get('c1')!, { content: '<p>Глава соавтора</p>', updated_at: bump() });
    } };

    await act(async () => { await mutations.insertDraftToChapter('s1', 'c1', 'end'); });

    expect(server.tables.chapters.get('c1')!.content).toBe('<p>Глава соавтора</p>');
    expect(kept()).toEqual([LAPTOP]);
    expect(setError).toHaveBeenCalledWith(expect.stringMatching(/Главу изменили/), 'structure');
  });

  it('набрано здесь, пока перенос читал сцену: набранное не пропадает', async () => {
    loadScenes();
    mount();
    showScene();
    server.during = { table: 'draft_scenes', op: 'select', run: () => autosave.scheduleDraft('s1', { content: TYPED }) };

    await act(async () => { await mutations.convertDraftToChapter('s1', { mode: 'end' }); });
    await tick(3000);

    expect(kept()).toEqual([TYPED]);
    // Сцены в списке уже нет, но копия носит её имя.
    expect(scenes()[0].title).toBe('Сцена у костра (спасённый текст)');
  });
});

describe('свободная сцена: ответ о переносе потерялся (B-75)', () => {
  const addChapter = () => server.tables.chapters.set('c1', { id: 'c1', book_id: 'b1', content: '<p>Глава</p>', words: 1, updated_at: bump() });
  const insert = () => act(async () => { await mutations.insertDraftToChapter('s1', 'c1', 'end'); });
  const convert = () => act(async () => { await mutations.convertDraftToChapter('s1', { mode: 'end' }); });
  /** Связь пропала вместе с ответом: проверить, на месте ли сцена, тоже не вышло. */
  const linkStaysDown = () => { server.during = { table: 'rpc', op: '', run: () => { server.failSelects = 1; } }; };

  it.each([['вставка', insert], ['превращение', convert]])(
    '%s: связь сразу вернулась — сказано, что сцена уже в книге, а не «повторите»', async (_name, move) => {
      server.lostMoveResponses = 1;
      addChapter();
      loadScenes();
      mount();
      await move();

      expect(scenes()).toEqual([]);
      expect(setError).toHaveBeenLastCalledWith(expect.stringMatching(/скорее всего, она уже в книге/), 'structure');
    });

  it('запрос не дошёл: сцена на месте, автора просят повторить', async () => {
    server.droppedMoves = 1;
    addChapter();
    loadScenes();
    mount();
    await insert();

    expect(contents()).toEqual([LAPTOP]);
    expect(setError).toHaveBeenLastCalledWith(expect.stringMatching(/Нет соединения/), 'structure');
  });

  it('повтор вставки не дублирует текст и говорит, что сцена уже перенесена', async () => {
    server.lostMoveResponses = 1;
    linkStaysDown();
    addChapter();
    loadScenes();
    mount();
    await insert();
    expect(setError).toHaveBeenLastCalledWith(expect.stringMatching(/Нет соединения/), 'structure');

    await insert();

    expect(server.tables.chapters.get('c1')!.content).toBe(`<p>Глава</p>${LAPTOP}`);
    expect(setError).toHaveBeenLastCalledWith(expect.stringMatching(/уже нет в черновиках/), 'structure');
  });

  it('повтор превращения не создаёт вторую главу', async () => {
    server.lostMoveResponses = 1;
    linkStaysDown();
    loadScenes();
    mount();
    await convert();
    await convert();

    expect([...server.tables.chapters.values()].map((c) => c.content)).toEqual([LAPTOP]);
  });
});

describe('свободная сцена: двое пишут по очереди', () => {
  it('копия растёт вместе с чужим текстом, а не плодится', async () => {
    loadScenes();
    mount();
    showScene();
    foreignWrite('s1', { content: PHONE });
    await type(MINE);
    const longer = '<p>Начало, дописано с телефона и ещё строка</p>';
    foreignWrite('s1', { content: longer });

    await type('<p>Начало, ноутбук и ещё раз</p>');

    expect(copies().map((r) => r.content)).toEqual([longer]);
  });

  it('чужой текст переписан, а не дописан: прежняя копия остаётся', async () => {
    loadScenes();
    mount();
    showScene();
    foreignWrite('s1', { content: PHONE });
    await type(MINE);
    foreignWrite('s1', { content: '<p>Совсем другое начало</p>' });

    await type('<p>Начало, ноутбук и ещё раз</p>');

    expect(copies().map((r) => r.content).sort()).toEqual([PHONE, '<p>Совсем другое начало</p>'].sort());
  });
});

describe('свободная сцена: очередь старой версии приложения', () => {
  it('наш текст содержит серверный целиком: терять нечего, копии нет', async () => {
    await queueEdit({ baseUpdatedAt: null });

    await replayQueue();

    expect(original().content).toBe(MINE);
    expect(copies()).toHaveLength(0);
  });
});

describe('свободная сцена: удаление из устаревшей вкладки', () => {
  const remove = () => act(async () => { await mutations.deleteDraft('s1'); });

  it('дописанный в другом месте текст остаётся копией', async () => {
    loadScenes();
    mount();
    showScene();
    foreignWrite('s1', { content: PHONE });
    loadScenes(); // список обновился, в редакторе всё ещё старый текст

    await remove();

    expect(rows().has('s1')).toBe(false);
    expect(contents()).toEqual([PHONE]);
    expect(autosave.notice).toMatch(/дописали/);
    const [record] = await listOfflineConflicts('b1');
    expect(record).toMatchObject({ kind: 'draft', deleted: 'here', chapterId: copies()[0].id });
  });

  it('никто не менял: удаляется без копии', async () => {
    loadScenes();
    mount();
    showScene();

    await remove();

    expect(contents()).toEqual([]);
  });

  it('свой же только что набранный текст копией не становится', async () => {
    loadScenes();
    mount();
    showScene();
    await type(MINE);

    await remove();

    expect(contents()).toEqual([]);
  });

  it('удаление без сети: проверка проходит при отправке очереди', async () => {
    loadScenes();
    mount();
    showScene();
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    await remove();
    foreignWrite('s1', { content: PHONE });
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });

    await replayQueue();

    expect(rows().has('s1')).toBe(false);
    expect(contents()).toEqual([PHONE]);
  });
});

// B-35: «Удалить» нажали, пока запрос на сохранение этой сцены уже ушёл. Ответ на него не должен
// ни вернуть сцену в список, ни стереть из очереди запись об удалении.
describe('свободная сцена: удаление, пока идёт её сохранение', () => {
  const sceneIds = () => (qc.getQueryData<DraftScene[]>(QUERY_KEYS.draftScenes('b1')) ?? []).map((d) => d.id);
  const queuedKinds = async () => (await listOutboxItems('b1')).map((i) => `${i.kind}:${i.entityId}`);

  /** Запрос уже ушёл на сервер, и в этот момент автор жмёт «Удалить». */
  function deleteWhileRequestIsOut(op: 'update' | 'insert') {
    server.during = { table: 'draft_scenes', op, run: () => { void mutations.deleteDraft('s1'); } };
  }

  it('правка в полёте: ответ не возвращает сцену в список и не стирает удаление из очереди', async () => {
    loadScenes();
    mount();
    showScene();
    deleteWhileRequestIsOut('update');

    await type(MINE);
    await tick();

    expect(sceneIds()).not.toContain('s1');
    expect(await queuedKinds()).not.toContain('draft_update:s1');
    // Удаление дошло либо сразу, либо ждёт в очереди — но не потеряно.
    if (rows().has('s1')) expect(await queuedKinds()).toContain('draft_delete:s1');
  });

  it('создание из очереди в полёте: сцена не остаётся «осиротевшей» на сервере', async () => {
    rows().delete('s1');
    await upsertOutboxItem({
      id: 'draft:s1', kind: 'draft_create', entityId: 's1', bookId: 'b1',
      payload: { id: 's1', title: 'Новая', content: '', words: 0, position: 0 }, queuedAt: 1,
    });
    qc.setQueryData(QUERY_KEYS.draftScenes('b1'), [{
      id: 's1', book_id: 'b1', user_id: 'u1', title: 'Новая', content: '', words: 0, position: 0,
      created_at: 'x', updated_at: 'x',
    }]);
    // Редактор открылся: очередь поднимается и сразу отправляет создание. Пока оно в пути, жмут «Удалить».
    deleteWhileRequestIsOut('insert');
    mount();
    await tick();

    expect(server.during).toBeNull(); // запрос на создание действительно был
    expect(sceneIds()).not.toContain('s1');
    // Создание долетело до сервера, поэтому удаление обязано ждать в очереди (как у глав).
    if (rows().has('s1')) {
      expect(await queuedKinds()).toContain('draft_delete:s1');
      await replayQueue();
    }
    expect(rows().has('s1')).toBe(false);
  });
});

describe('свободная сцена: набранное в удалённой сцене', () => {
  it('сохраняется новой сценой, а дальнейший набор идёт в неё же', async () => {
    loadScenes();
    mount();
    showScene();
    rows().delete('s1');

    await type(MINE);

    expect(contents()).toEqual([MINE]);
    expect(copies()[0].title).toBe('Сцена у костра (спасённый текст)');
    expect(autosave.notice).toMatch(/удалили/);
    expect(await listOfflineConflicts('b1')).toMatchObject([{ kind: 'draft', deleted: 'elsewhere' }]);
    expect(qc.getQueryData<DraftScene[]>(QUERY_KEYS.draftScenes('b1'))!.map((d) => d.content)).toContain(MINE);

    await type('<p>Совсем переписал</p>');

    expect(contents()).toEqual(['<p>Совсем переписал</p>']);
    expect(await listOutboxItems('b1')).toHaveLength(0);
  });

  it('то же при фоновой отправке очереди', async () => {
    await queueEdit({ baseUpdatedAt: original().updated_at as string, baseContent: LAPTOP });
    rows().delete('s1');

    await replayQueue();

    expect(contents()).toEqual([MINE]);
    expect(await listOutboxItems('b1')).toHaveLength(0);
  });

  it('ничего нового набрано не было: удалённая сцена не возвращается', async () => {
    await queueEdit({ baseUpdatedAt: original().updated_at as string, baseContent: MINE });
    rows().delete('s1');

    await replayQueue();

    expect(contents()).toEqual([]);
  });
});

describe('свободная сцена: уход со страницы с неотправленным текстом', () => {
  const kept = () => {
    const raw = localStorage.getItem('as-draft:scene:s1');
    return raw ? (JSON.parse(raw) as { patch: { content: string } }).patch.content : null;
  };
  const leave = () => act(() => { window.dispatchEvent(new Event('beforeunload', { cancelable: true })); });

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response())));
    loadScenes();
    mount();
    showScene();
    act(() => autosave.scheduleDraft('s1', { content: MINE }));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('полный текст записывается синхронно', () => {
    leave();
    expect(kept()).toBe(MINE);
  });

  it('то же, когда вкладку просто свернули', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(kept()).toBe(MINE);
    visibility.mockRestore();
  });

  it('сервер подтвердил текст: запись убирается', async () => {
    leave();
    await tick();
    expect(original().content).toBe(MINE);
    expect(kept()).toBeNull();
  });

  it('остались и печатают дальше: устаревшая запись убирается', () => {
    leave();
    act(() => autosave.scheduleDraft('s1', { content: '<p>Начало, ноутбук и ещё дальше</p>' }));
    expect(kept()).toBeNull();
  });

  it('сцену удалили: запись убирается', () => {
    leave();
    act(() => autosave.cancelDraft('s1'));
    expect(kept()).toBeNull();
  });

  // Удаление без сети оставляет outbox до tombstone, но копия не должна воскресить сцену.
  it('сцену удалили без сети: запись тоже убирается', () => {
    leave();
    act(() => autosave.cancelDraft('s1', { clearOutbox: false }));
    expect(kept()).toBeNull();
  });
});

describe('свободная сцена: открытие с неотправленной правкой', () => {
  it('редактор не засеивается, пока очередь не поднята, а потом получает её текст', async () => {
    await queueEdit({ baseUpdatedAt: original().updated_at as string, baseContent: LAPTOP });
    loadScenes();
    mount();
    expect(autosave.outboxRestored).toBe(false);

    await tick();

    expect(autosave.outboxRestored).toBe(true);
    expect(qc.getQueryData<DraftScene[]>(QUERY_KEYS.draftScenes('b1'))![0].content).toBe(MINE);
  });
});

describe('свободная сцена: сеть вернулась прямо во время удаления', () => {
  it('удаление не стирается отправкой старой правки', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    await queueEdit({ baseUpdatedAt: original().updated_at as string, baseContent: LAPTOP });
    loadScenes();
    mount();
    await tick(0);
    let answer!: () => void;
    server.slowUpdate = new Promise<void>((resolve) => { answer = resolve; });

    await act(async () => {
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
      window.dispatchEvent(new Event('online'));
      await mutations.deleteDraft('s1');
    });
    await tick(2000);
    await act(async () => { server.slowUpdate = null; answer(); });
    await tick(2000);

    expect(await listOutboxItems('b1')).toMatchObject([{ kind: 'draft_delete' }]);
  });
});

// Удаление выбрасывает неотправленное. Сервер отказал («Главу меняют прямо сейчас») — набранное
// за последние секунды возвращается в очередь.
describe('сервер отказал в удалении главы', () => {
  const chapter = () => server.tables.chapters.get('c1')!;

  async function typeAndFailDelete(typed: string | null) {
    const row = {
      id: 'c1', book_id: 'b1', user_id: 'u1', title: 'Глава 1', position: 0, content: LAPTOP,
      words: 2, status: 'draft', synopsis: '', created_at: bump(), updated_at: bump(),
    };
    server.tables.chapters.set('c1', row);
    qc.setQueryData(QUERY_KEYS.chapters('b1'), [{ ...row }]);
    qc.setQueryData(QUERY_KEYS.chapterContent('c1'), { id: 'c1', content: LAPTOP, updatedAt: row.updated_at });
    mount();
    act(() => autosave.trackShownChapter('c1', { content: LAPTOP, updatedAt: row.updated_at }));
    if (typed) act(() => autosave.schedule('c1', { content: typed, words: 4 }));
    server.failDeletes = 1;
    await act(async () => { expect(await mutations.deleteChapter('c1')).toBe(false); });
  }

  it('последнее набранное не теряется', async () => {
    await typeAndFailDelete(MINE);
    expect(autosave.hasUnsaved()).toBe(true);
    await tick(2000);

    expect(chapter().content).toBe(MINE);
    expect(autosave.hasUnsaved()).toBe(false);
  });

  it('после отказа главу можно удалить ещё раз, текст не воскресает', async () => {
    await typeAndFailDelete(MINE);
    await act(async () => { expect(await mutations.deleteChapter('c1')).toBe(true); });
    await tick(2000);

    // Удаление ждёт фоновой отправки, правка поверх него не уходит.
    expect(await listOutboxItems('b1')).toMatchObject([{ kind: 'chapter_delete' }]);
    expect(chapter().content).toBe(LAPTOP);
    expect(autosave.hasUnsaved()).toBe(false);
  });

  it('несохранённого не было — ничего не отправляется', async () => {
    await typeAndFailDelete(null);
    const before = chapter().updated_at;
    await tick(2000);

    expect(autosave.hasUnsaved()).toBe(false);
    expect(chapter().updated_at).toBe(before);
  });
});

// Главу открыли на ноутбуке, дописали с телефона и удалили из старой вкладки: вместе со строкой
// каскадом уходят и версии, поэтому невиденный текст сохраняется свободной сценой.
describe('удаление главы из устаревшего окна', () => {
  const chapters = () => server.tables.chapters;

  function loadChapter(content = LAPTOP) {
    const row = {
      id: 'c1', book_id: 'b1', user_id: 'u1', title: 'Глава 1', position: 0, content,
      words: 2, status: 'draft', synopsis: '', created_at: bump(), updated_at: bump(),
    };
    chapters().set('c1', row);
    qc.setQueryData(QUERY_KEYS.chapters('b1'), [{ ...row }]);
    qc.setQueryData(QUERY_KEYS.chapterContent('c1'), { id: 'c1', content, updatedAt: row.updated_at });
    mount();
  }

  const showChapter = () => {
    const shown = chapters().get('c1')!;
    act(() => autosave.trackShownChapter('c1', { content: shown.content as string, updatedAt: shown.updated_at as string }));
  };
  const phoneWrites = (content = PHONE) => Object.assign(chapters().get('c1')!, { content, updated_at: bump() });
  const remove = () => act(async () => { await mutations.deleteChapter('c1'); });

  it('дописанное с телефона остаётся свободной сценой, автор видит уведомление', async () => {
    loadChapter();
    showChapter();
    phoneWrites();
    // Вкладка перечитала кэш под открытым редактором: на экране всё равно прежний текст.
    qc.setQueryData(QUERY_KEYS.chapterContent('c1'), { id: 'c1', content: PHONE });

    await remove();

    expect(chapters().has('c1')).toBe(false);
    expect(contents()).toContain(PHONE);
    expect(autosave.notice).toContain('Глава 1 (из удалённой главы');
    expect(await listOfflineConflicts('b1')).toMatchObject([{ kind: 'draft', deleted: 'chapter' }]);
  });

  it('чужого текста нет — глава удаляется без копии', async () => {
    loadChapter();
    showChapter();

    await remove();

    expect(chapters().has('c1')).toBe(false);
    // Только свободная сцена из подготовки теста, копии нет.
    expect(contents()).toEqual([LAPTOP]);
    expect(await listOfflineConflicts('b1')).toEqual([]);
  });

  it('главу в этом окне не открывали: сверка идёт с тем, что было в кэше', async () => {
    loadChapter();
    phoneWrites();

    await remove();

    expect(contents()).toContain(PHONE);
  });

  it('главу на этом устройстве не открывали — копии нет: тот же текст уходит в корзину', async () => {
    loadChapter();
    qc.removeQueries({ queryKey: QUERY_KEYS.chapterContent('c1') });
    const before = contents();

    await remove();

    expect(chapters().has('c1')).toBe(false);
    expect(contents()).toEqual(before);
    expect(autosave.notice).toBeNull();
    expect(await listOfflineConflicts('b1')).toEqual([]);
  });

  it('пустая глава не оставляет пустую копию, даже если на устройстве её текста нет', async () => {
    loadChapter('<p></p>');
    qc.removeQueries({ queryKey: QUERY_KEYS.chapterContent('c1') });
    const before = contents();

    await remove();

    expect(chapters().has('c1')).toBe(false);
    expect(contents()).toEqual(before);
  });

  it('копию записать не удалось — глава не удаляется', async () => {
    loadChapter();
    showChapter();
    phoneWrites();
    server.failInserts = 1;

    await remove();

    expect(chapters().get('c1')!.content).toBe(PHONE);
    expect(setError).toHaveBeenCalled();
  });

  it('дописали между проверкой и удалением — проверка повторяется', async () => {
    loadChapter();
    showChapter();
    server.during = { table: 'chapters', op: 'delete', run: () => phoneWrites() };

    await remove();

    expect(chapters().has('c1')).toBe(false);
    expect(contents()).toContain(PHONE);
  });

  it('вышли из аккаунта, пока шла копия: на устройстве о ней ничего не остаётся', async () => {
    loadChapter();
    showChapter();
    phoneWrites();
    let wiping: Promise<void> | undefined;
    server.during = { table: 'draft_scenes', op: 'insert', run: () => { wiping = clearOfflineStore(); } };

    await remove();
    await act(async () => { await wiping; });

    expect(contents()).toContain(PHONE);
    expect(await listOfflineConflicts('b1')).toEqual([]);
  });

  describe('без сети с неотправленной правкой', () => {
    const offline = () => Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    const online = () => Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    const typeChapter = (content = MINE) => act(() => { autosave.scheduleContent('c1', content); });
    const trashed = () => server.trash.map((r) => r.content);
    const sync = async () => { online(); await act(replayQueue); };

    beforeEach(() => {
      loadChapter();
      showChapter();
      offline();
    });

    it('в корзину уходит набранное, а не старый текст сервера', async () => {
      typeChapter();
      await tick();
      await remove();

      await sync();

      expect(chapters().has('c1')).toBe(false);
      expect(trashed()).toEqual([MINE]);
      expect(contents()).toEqual([LAPTOP]);
      expect(await listOfflineConflicts('b1')).toEqual([]);
      expect(await listOutboxItems('b1')).toEqual([]);
    });

    it('набранное перед самым удалением, ещё не записанное в очередь, не теряется', async () => {
      typeChapter();
      await remove();

      await sync();

      expect(trashed()).toEqual([MINE]);
    });

    it('на другом устройстве дописали своё — оно в свободной сцене, наше в корзине', async () => {
      typeChapter();
      await remove();
      phoneWrites();

      await sync();

      expect(trashed()).toEqual([MINE]);
      expect(contents()).toContain(PHONE);
      expect(await listOfflineConflicts('b1')).toMatchObject([{ kind: 'draft', deleted: 'chapter' }]);
    });

    // Очередь поднимается по `online` и читает правку, а удаление успевает лечь, пока идёт чтение.
    it('сеть вернулась прямо во время удаления — удаление не стирается отправкой правки', async () => {
      typeChapter();
      await tick();

      // Сеть отвечает медленнее, чем пишется очередь: ответ на правку приходит уже после удаления.
      let answer!: () => void;
      server.slowUpdate = new Promise<void>((resolve) => { answer = resolve; });
      await act(async () => {
        online();
        window.dispatchEvent(new Event('online'));
        await mutations.deleteChapter('c1');
      });
      await tick(2000);
      await act(async () => { server.slowUpdate = null; answer(); });
      await tick(2000);

      expect(await listOutboxItems('b1')).toMatchObject([{ kind: 'chapter_delete' }]);
      await act(replayQueue);
      expect(chapters().has('c1')).toBe(false);
      expect(trashed()).toEqual([MINE]);
    });

    it('главу тем временем удалили в другом месте — набранное спасается свободной сценой', async () => {
      typeChapter();
      await remove();
      chapters().delete('c1');

      await sync();

      expect(contents()).toContain(MINE);
      expect(await listOutboxItems('b1')).toEqual([]);
    });

    it('главу удалили в другом месте, а спасти текст сразу не вышло — он остаётся в очереди до повтора', async () => {
      typeChapter();
      await remove();
      chapters().delete('c1');
      server.failInserts = 1;

      await expect(sync()).rejects.toThrow();
      expect(await listOutboxItems('b1')).toMatchObject([{ kind: 'chapter_delete', unsent: { patch: { content: MINE } } }]);

      await sync();

      expect(contents()).toContain(MINE);
      expect(await listOutboxItems('b1')).toEqual([]);
    });

    it('ответ на удаление потерялся: повтор не плодит копию того, что уже в корзине', async () => {
      typeChapter();
      await remove();
      server.lostDeleteResponses = 1;

      // Первая отправка обрывается: запись остаётся в очереди.
      await expect(sync()).rejects.toThrow();
      await sync();

      expect(trashed()).toEqual([MINE]);
      expect(contents()).not.toContain(MINE);
      expect(await listOutboxItems('b1')).toEqual([]);
    });
  });

  it('глава, созданная и удалённая без сети, доходит до корзины вместе с текстом', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    await upsertOutboxItem({
      id: 'chapter:c2', kind: 'chapter_create', entityId: 'c2', bookId: 'b1', queuedAt: 1,
      payload: { id: 'c2', title: 'Глава 2', content: MINE, words: 3, position: 1, status: 'draft', synopsis: '' },
    });
    mount();
    await act(async () => { await mutations.deleteChapter('c2'); });
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });

    await act(replayQueue);

    expect(chapters().has('c2')).toBe(false);
    expect(server.trash.map((r) => r.content)).toEqual([MINE]);
    expect(await listOutboxItems('b1')).toEqual([]);
  });

  it('удаление из офлайна проверяет текст при отправке очереди', async () => {
    loadChapter();
    showChapter();
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    await remove();
    phoneWrites();
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });

    await act(replayQueue);

    expect(chapters().has('c1')).toBe(false);
    expect(contents()).toContain(PHONE);
  });
});
