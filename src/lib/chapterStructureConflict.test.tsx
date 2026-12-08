// @vitest-environment jsdom
// Структурная правка главы (статус, переименование, нумерация) двигает updated_at на сервере
// (триггер chapters_touch_updated_at), а база блокировки автосохранения о ней не знает.
// Тест проходит через настоящие useChapterAutosave + useOutlineMutations + chapters + chapterSync;
// подменён только слой supabase: «сервер» в памяти, который двигает updated_at при любом UPDATE
// и отдаёт 0 строк на PATCH с устаревшим updated_at.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { getChapterContentOfflineAware, type ChapterMeta } from './chapters';

type ServerRow = ChapterMeta & { content: string };
const server = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(), tick: 0, log: [] as string[],
  onRead: undefined as (() => Promise<void>) | undefined,
}));

function bump(): string {
  server.tick += 1;
  return `2026-01-01T00:00:${String(server.tick).padStart(2, '0')}Z`;
}

// Внешнее окно: пишет текст главы мимо нашего автосохранения.
function foreignWrite(id: string, patch: Record<string, unknown>) {
  const row = server.rows.get(id)!;
  Object.assign(row, patch, { updated_at: bump() });
}

function query(op: 'update' | 'select', patch?: Record<string, unknown>) {
  const filters: [string, unknown][] = [];
  let cols = '*';
  const run = (single: boolean) => {
    const found = [...server.rows.values()].filter((r) => filters.every(([c, v]) => r[c] === v));
    if (op === 'update') {
      server.log.push(`PATCH ${JSON.stringify(filters)} ${Object.keys(patch ?? {}).join(',')}`);
      for (const r of found) Object.assign(r, patch, { updated_at: bump() });
    }
    const shape = (r: Record<string, unknown>) => {
      if (cols === '*') return { ...r };
      const out: Record<string, unknown> = {};
      for (const c of cols.split(',').map((s) => s.trim())) out[c] = r[c];
      return out;
    };
    if (found.length === 0) {
      return Promise.resolve({ data: null, error: single ? { code: 'PGRST116', message: 'no rows' } : null });
    }
    return Promise.resolve({ data: shape(found[0]), error: null });
  };
  const q = {
    eq(col: string, val: unknown) { filters.push([col, val]); return q; },
    select(c?: string) { cols = c ?? '*'; return q; },
    maybeSingle: () => run(false),
    single: async () => { await server.onRead?.(); return run(true); },
  };
  return q;
}

vi.mock('./supabase', () => ({
  supabase: {
    from: () => ({
      update: (patch: Record<string, unknown>) => query('update', patch),
      select: (cols?: string) => query('select').select(cols),
    }),
    rpc: () => Promise.resolve({ error: null }),
    auth: {
      getSession: () => Promise.resolve({ data: { session: { access_token: 't' } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
  ensureAuthReady: vi.fn(),
}));

const createVersion = vi.fn((..._args: unknown[]) => Promise.resolve());
vi.mock('./versions', () => ({ createVersion: (...a: unknown[]) => createVersion(...a) }));
vi.mock('./crossrefs', () => ({
  listMatchableCharacters: () => Promise.resolve([]),
  syncBacklinks: () => Promise.resolve(),
}));
vi.mock('./books', async (orig) => ({
  ...(await orig<typeof import('./books')>()),
  recordWritingProgress: () => Promise.resolve(0),
}));

import { useChapterAutosave, type ChapterAutosave } from './useChapterAutosave';
import { useOutlineMutations } from './useOutlineMutations';
import { QUERY_KEYS } from './queries';
import { clearOfflineStore, getCachedChapterContent, listOfflineConflicts, upsertOutboxItem } from './offlineStore';

const chapterRow = (id: string, content: string): ServerRow => ({
  id, book_id: 'b1', user_id: 'u1', title: `Глава ${id}`, position: 0, synopsis: '',
  words: 1, status: 'draft', created_at: '2026-01-01T00:00:00Z', updated_at: bump(), content,
});

const toMeta = (row: Record<string, unknown>): ChapterMeta => {
  const { content: _c, ...rest } = row;
  return rest as unknown as ChapterMeta;
};

let root: Root;
let container: HTMLDivElement;
let qc: QueryClient;
let autosave: ChapterAutosave;
let mutations: ReturnType<typeof useOutlineMutations>;

function Harness({ withAutosave }: { withAutosave: boolean }) {
  const a = useChapterAutosave({ bookId: 'b1', userId: 'u1', isPro: true });
  if (withAutosave) autosave = a;
  mutations = useOutlineMutations({
    bookId: 'b1',
    userId: 'u1',
    chapters: qc.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('b1')),
    onCancelChapterSave: a.cancelChapter,
    onRebaseChapter: a.rebase,
  });
  return null;
}

function mount(withAutosave = true) {
  act(() => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness, { withAutosave }))); });
}

/** Редактор открыл главу: список метаданных и текст — как их отдал сервер. */
function openChapter(id: string) {
  const row = server.rows.get(id)!;
  qc.setQueryData(QUERY_KEYS.chapters('b1'), [...server.rows.values()].map(toMeta));
  qc.setQueryData(QUERY_KEYS.chapterContent(id), { id, content: row.content });
}

async function type(id: string, html: string) {
  act(() => autosave.scheduleContent(id, html));
  await act(async () => { await vi.advanceTimersByTimeAsync(900); });
}

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  await clearOfflineStore();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
  server.rows.clear();
  server.tick = 0;
  server.log = [];
  createVersion.mockClear();
  server.rows.set('c1', chapterRow('c1', '<p>A</p>'));
  server.rows.set('c2', { ...chapterRow('c2', '<p>B</p>'), position: 1 });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe('структурная правка главы и блокировка автосохранения по updated_at', () => {
  it('смена статуса между двумя набранными кусками не даёт ложного конфликта', async () => {
    openChapter('c1');
    mount();
    await type('c1', '<p>AB</p>');
    expect(server.rows.get('c1')!.content).toBe('<p>AB</p>');

    await act(async () => { await mutations.patchChapter('c1', { status: 'progress' }); });
    expect(server.rows.get('c1')!.status).toBe('progress');

    await type('c1', '<p>ABC</p>');

    expect(server.rows.get('c1')!.content).toBe('<p>ABC</p>');
    expect(createVersion).not.toHaveBeenCalled();
    expect(await listOfflineConflicts('b1')).toHaveLength(0);
    expect(autosave.notice).toBeNull();
    expect(autosave.saveState).toBe('saved');
  });

  it('смена статуса до первой правки текста сессии тоже не даёт ложного конфликта', async () => {
    openChapter('c1');
    mount();
    await act(async () => { await mutations.patchChapter('c1', { status: 'done' }); });
    await type('c1', '<p>AB</p>');

    expect(server.rows.get('c1')!.content).toBe('<p>AB</p>');
    expect(createVersion).not.toHaveBeenCalled();
    expect(autosave.notice).toBeNull();
  });

  it('пакетное переименование глав (нумерация) не даёт ложного конфликта', async () => {
    openChapter('c1');
    mount();
    await type('c1', '<p>AB</p>');
    // Нумерация меняет названия глав одним пакетом и тоже двигает updated_at.
    foreignWrite('c1', { title: 'Глава 1' });
    foreignWrite('c2', { title: 'Глава 2' });
    await type('c1', '<p>ABC</p>');

    expect(server.rows.get('c1')!.content).toBe('<p>ABC</p>');
    expect(createVersion).not.toHaveBeenCalled();
  });

  it('структурная правка на странице без автосохранения: открытая позже глава сохраняется без конфликта', async () => {
    openChapter('c1');
    mount(false);
    await act(async () => { await mutations.patchChapter('c1', { status: 'progress' }); });
    // Список в кэше остался прежним (свежим по staleTime), редактор открывает главу позже.
    expect(qc.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('b1'))![0].status).toBe('progress');
    act(() => { root.unmount(); });
    root = createRoot(container);
    mount();
    await type('c1', '<p>AB</p>');

    expect(server.rows.get('c1')!.content).toBe('<p>AB</p>');
    expect(createVersion).not.toHaveBeenCalled();
    expect(autosave.notice).toBeNull();
  });

  it('настоящий конфликт сохраняется: другое окно поменяло текст, затем структурная правка', async () => {
    openChapter('c1');
    mount();
    await type('c1', '<p>AB</p>');
    foreignWrite('c1', { content: '<p>с телефона</p>' });
    await act(async () => { await mutations.patchChapter('c1', { status: 'progress' }); });

    await type('c1', '<p>ABC</p>');

    expect(createVersion).toHaveBeenCalledTimes(1);
    expect(createVersion.mock.calls[0][2]).toBe('<p>с телефона</p>');
    expect(autosave.notice).toMatch(/другом окне/);
    expect(server.rows.get('c1')!.content).toBe('<p>ABC</p>');
    expect(await listOfflineConflicts('b1')).toHaveLength(1);
  });

  it('настоящий конфликт сохраняется и без структурной правки', async () => {
    openChapter('c1');
    mount();
    await type('c1', '<p>AB</p>');
    foreignWrite('c1', { content: '<p>с телефона</p>' });
    await type('c1', '<p>ABC</p>');

    expect(createVersion).toHaveBeenCalledTimes(1);
    expect(createVersion.mock.calls[0][2]).toBe('<p>с телефона</p>');
  });

  it('другое окно поменяло только заголовок: текст не теряется и конфликта нет', async () => {
    openChapter('c1');
    mount();
    await type('c1', '<p>AB</p>');
    foreignWrite('c1', { title: 'Новое имя' });
    await type('c1', '<p>ABC</p>');

    expect(server.rows.get('c1')!.content).toBe('<p>ABC</p>');
    expect(createVersion).not.toHaveBeenCalled();
  });
});

/** Редактор засеян тем, что сейчас в кэше. */
function showChapter(id: string, withUpdatedAt = true) {
  const row = server.rows.get(id)!;
  act(() => autosave.trackShownChapter(id, {
    content: row.content as string,
    updatedAt: withUpdatedAt ? row.updated_at as string : undefined,
  }));
}

describe('устаревший редактор главы', () => {
  it('кэш перечитан под открытым редактором до первой правки: чужой текст уходит в версии', async () => {
    openChapter('c1');
    mount();
    showChapter('c1');
    foreignWrite('c1', { content: '<p>с телефона</p>' });
    openChapter('c1'); // вернулись на вкладку: кэш свежий, редактор показывает старое

    await type('c1', '<p>AB</p>');

    expect(createVersion).toHaveBeenCalledTimes(1);
    expect(createVersion.mock.calls[0][2]).toBe('<p>с телефона</p>');
    expect(server.rows.get('c1')!.content).toBe('<p>AB</p>');
  });

  it('переименование в старой вкладке не прячет чужой текст от следующей правки', async () => {
    openChapter('c1');
    mount();
    showChapter('c1');
    foreignWrite('c1', { content: '<p>с телефона</p>' });
    act(() => autosave.schedule('c1', { title: 'Новое имя' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(900); });

    await type('c1', '<p>AB</p>');

    expect(createVersion).toHaveBeenCalledTimes(1);
    expect(createVersion.mock.calls[0][2]).toBe('<p>с телефона</p>');
  });

  it('неотправленная правка прошлой сессии важнее того, что уже показал редактор', async () => {
    const base = server.rows.get('c1')!.updated_at as string;
    await upsertOutboxItem({
      id: 'chapter:c1', kind: 'chapter_update', entityId: 'c1', bookId: 'b1',
      patch: { content: '<p>набрано офлайн</p>' }, baseUpdatedAt: base, baseContent: '<p>A</p>', queuedAt: 1,
    });
    foreignWrite('c1', { content: '<p>с телефона</p>' });
    openChapter('c1');
    mount();
    showChapter('c1');

    await act(async () => { await vi.advanceTimersByTimeAsync(900); });

    expect(server.rows.get('c1')!.content).toBe('<p>набрано офлайн</p>');
    expect(createVersion).toHaveBeenCalledTimes(1);
    expect(createVersion.mock.calls[0][2]).toBe('<p>с телефона</p>');
  });

  it('текст показан без updated_at и на сервере тот же: конфликта нет', async () => {
    openChapter('c1');
    mount();
    showChapter('c1', false);

    await type('c1', '<p>AB</p>');

    expect(server.rows.get('c1')!.content).toBe('<p>AB</p>');
    expect(createVersion).not.toHaveBeenCalled();
    expect(autosave.notice).toBeNull();
  });

  it('текст показан без updated_at, а на сервере уже другой: он уходит в версии', async () => {
    openChapter('c1');
    mount();
    showChapter('c1', false);
    foreignWrite('c1', { content: '<p>с телефона</p>' });
    openChapter('c1');

    await type('c1', '<p>AB</p>');

    expect(createVersion).toHaveBeenCalledTimes(1);
  });

  it('текст главы приходит вместе со своим updated_at', async () => {
    const row = server.rows.get('c1')!;
    await expect(getChapterContentOfflineAware('c1', 'b1'))
      .resolves.toMatchObject({ content: '<p>A</p>', updatedAt: row.updated_at });
  });

  it('текст, пришедший после выхода из аккаунта, не ложится на устройство', async () => {
    let release!: () => void;
    const reading = vi.fn(() => new Promise<void>((ok) => { release = ok; }));
    server.onRead = reading;
    const loading = getChapterContentOfflineAware('c1', 'b1');
    await vi.waitFor(() => expect(reading).toHaveBeenCalled());
    await clearOfflineStore();
    server.onRead = undefined;
    release();
    await loading;
    await vi.advanceTimersByTimeAsync(0);

    expect(await getCachedChapterContent('c1')).toBeNull();
  });
});
