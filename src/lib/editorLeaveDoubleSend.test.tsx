// @vitest-environment jsdom
// B-33: автор печатает, запись главы идёт долго, и он уходит из редактора на полку.
// Настоящие useChapterAutosave + useGlobalOfflineSync + chapterSync + chapters + offlineStore;
// подменён только слой supabase: «сервер» в памяти, который двигает updated_at при любом UPDATE,
// не находит строку по устаревшему updated_at и отвечает на запись с задержкой.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChapterMeta } from './chapters';

type Row = Record<string, unknown>;
const server = vi.hoisted(() => ({
  chapters: new Map<string, Record<string, unknown>>(),
  books: new Map<string, Record<string, unknown>>([['b1', { id: 'b1' }]]),
  tick: 0,
  /** Каждый UPDATE chapters, дошедший до сервера: что писали и от какого updated_at. */
  updates: [] as { content: unknown; base: unknown }[],
  /** Ответы на запись, которые «застряли в сети»; запись на сервере уже применена. */
  held: [] as (() => void)[],
  holdReplies: false,
  /** Сколько ближайших записей оборвётся сетью до применения на сервере. */
  failUpdates: 0,
}));

function bump(): string {
  server.tick += 1;
  return `2026-01-01T00:00:${String(server.tick).padStart(2, '0')}Z`;
}

function query(table: 'chapters' | 'books', op: 'update' | 'select', patch?: Row) {
  const filters: [string, unknown][] = [];
  const store = table === 'chapters' ? server.chapters : server.books;
  const run = (single: boolean): Promise<{ data: Row | null; error: { code: string; message: string } | null }> => {
    if (op === 'update' && table === 'chapters' && server.failUpdates > 0) {
      server.failUpdates -= 1;
      server.updates.push({ content: patch?.content, base: filters.find(([c]) => c === 'updated_at')?.[1] });
      return Promise.resolve({ data: null, error: { code: '', message: 'TypeError: Failed to fetch' } });
    }
    const found = [...store.values()].filter((r) => filters.every(([c, v]) => r[c] === v));
    if (found.length === 0) {
      if (op === 'update' && table === 'chapters') {
        server.updates.push({ content: patch?.content, base: filters.find(([c]) => c === 'updated_at')?.[1] });
      }
      return Promise.resolve({ data: null, error: single ? { code: 'PGRST116', message: 'no rows' } : null });
    }
    if (op === 'update') {
      server.updates.push({ content: patch?.content, base: filters.find(([c]) => c === 'updated_at')?.[1] });
      for (const r of found) Object.assign(r, patch, { updated_at: bump() });
    }
    const reply = Promise.resolve({ data: { ...found[0] }, error: null });
    if (op === 'update' && server.holdReplies) {
      return new Promise((resolve) => { server.held.push(() => resolve(reply)); });
    }
    return reply;
  };
  const q = {
    eq(col: string, val: unknown) { filters.push([col, val]); return q; },
    select() { return q; },
    maybeSingle: () => run(false),
    single: () => run(true),
  };
  return q;
}

vi.mock('./supabase', () => ({
  supabase: {
    from: (table: 'chapters' | 'books') => ({
      update: (patch: Row) => query(table, 'update', patch),
      select: () => query(table, 'select'),
    }),
    rpc: () => Promise.resolve({ error: null }),
    auth: {
      getSession: () => Promise.resolve({ data: { session: { access_token: 't', user: { id: 'u1' } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
  ensureAuthReady: vi.fn(),
}));

vi.mock('./auth', () => ({
  useAuth: () => ({ session: { user: { id: 'u1' }, access_token: 't' }, isOfflineSession: false }),
}));

vi.mock('./books', async (orig) => ({
  ...(await orig<typeof import('./books')>()),
  recordWritingProgress: () => Promise.resolve(0),
}));

vi.mock('./crossrefs', async (orig) => ({
  ...(await orig<typeof import('./crossrefs')>()),
  listMatchableCharacters: () => Promise.resolve([]),
  syncBacklinks: () => Promise.resolve(),
}));

import { useChapterAutosave, type ChapterAutosave } from './useChapterAutosave';
import { useGlobalOfflineSync } from './offlineSync';
import { QUERY_KEYS } from './queries';
import { clearOfflineStore, listOutboxItems } from './offlineStore';

const OLD = '<p>Было</p>';
const TYPED = '<p>Было и дописано</p>';
const T1 = '2026-01-01T00:00:01Z';

let editorRoot: Root;
let syncRoot: Root;
let qc: QueryClient;
let autosave: ChapterAutosave;

function Editor() {
  autosave = useChapterAutosave({ bookId: 'b1', userId: 'u1', isPro: false });
  return null;
}

/** Фоновая отправка очереди живёт в App всё время, пока открыто приложение. */
function Sync() {
  useGlobalOfflineSync();
  return null;
}

const provide = (child: ReturnType<typeof createElement>) =>
  createElement(QueryClientProvider, { client: qc }, child);

const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function releaseReplies() {
  server.holdReplies = false;
  const held = server.held.splice(0);
  act(() => { for (const release of held) release(); });
}

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  await clearOfflineStore();
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
  server.chapters.clear();
  server.updates.length = 0;
  server.held.length = 0;
  server.holdReplies = false;
  server.failUpdates = 0;
  server.tick = 1; // следующий updated_at на сервере — :02Z, а глава загружена с T1 (:01Z)
  server.chapters.set('c1', {
    id: 'c1', book_id: 'b1', user_id: 'u1', title: 'Глава', content: OLD, words: 1, position: 0,
    synopsis: null, status: 'draft', created_at: T1, updated_at: T1,
  });
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const meta: ChapterMeta = {
    id: 'c1', book_id: 'b1', user_id: 'u1', title: 'Глава', position: 0, synopsis: '',
    words: 1, status: 'draft', created_at: T1, updated_at: T1,
  };
  qc.setQueryData(QUERY_KEYS.chapters('b1'), [meta]);
  editorRoot = createRoot(document.createElement('div'));
  syncRoot = createRoot(document.createElement('div'));
});

afterEach(() => {
  releaseReplies();
  act(() => { syncRoot.unmount(); });
  vi.useRealTimers();
});

describe('уход из редактора, пока идёт запись главы (B-33)', () => {
  it('текст уходит на сервер один раз: фоновая очередь не дублирует запрос редактора', async () => {
    act(() => { syncRoot.render(provide(createElement(Sync))); });
    act(() => { editorRoot.render(provide(createElement(Editor))); });
    act(() => autosave.trackShownChapter('c1', { content: OLD, updatedAt: T1 }));

    server.holdReplies = true;
    act(() => autosave.scheduleContent('c1', TYPED));
    await tick(1_000); // debounce прошёл, запрос ушёл, ответа нет
    expect(server.updates).toHaveLength(1);

    act(() => editorRoot.unmount()); // автор ушёл на полку
    await tick(5_000); // фоновая очередь успевает проснуться и разобрать outbox

    expect(server.updates).toHaveLength(1);

    releaseReplies();
    await tick(2_000);

    expect(server.updates).toHaveLength(1);
    expect(server.chapters.get('c1')!.content).toBe(TYPED);
    expect(await listOutboxItems('b1')).toHaveLength(0);
  });

  it('запрос редактора не дошёл — текст не зависает, фоновая очередь доставляет его', async () => {
    act(() => { syncRoot.render(provide(createElement(Sync))); });
    act(() => { editorRoot.render(provide(createElement(Editor))); });
    act(() => autosave.trackShownChapter('c1', { content: OLD, updatedAt: T1 }));

    server.failUpdates = 1;
    act(() => autosave.scheduleContent('c1', TYPED));
    await tick(1_000); // запрос ушёл и оборвался сетью
    expect(server.updates).toHaveLength(1);
    expect(server.chapters.get('c1')!.content).toBe(OLD);

    act(() => editorRoot.unmount());
    await tick(1_000);

    expect(server.chapters.get('c1')!.content).toBe(TYPED);
    expect(server.updates).toHaveLength(2);
    expect(await listOutboxItems('b1')).toHaveLength(0);
  });
});
