// @vitest-environment jsdom
// Отметка о недоделанной книге переживает убитый процесс: Chrome сбрасывает localStorage на диск
// с задержкой до минуты, поэтому здесь он стирается, а IndexedDB остаётся (T-51).
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ books: [] as { id: string; title: string }[], written: [] as string[] }));
vi.mock('./supabase', () => ({
  ensureAuthReady: async () => undefined,
  supabase: {
    from: (table: string) => table === 'writing_daily_progress' ? {
      select: () => ({ eq: (_: string, id: string) => ({ limit: async () => ({ data: h.written.filter((w) => w === id), error: null }) }) }),
    } : ({
      delete: () => ({ eq: (_: string, id: string) => ({ eq: async (_t: string, title: string) => {
        h.books = h.books.filter((b) => b.id !== id || b.title !== title);
        return { error: null };
      } }) }),
      select: () => ({ eq: (_: string, id: string) => ({ maybeSingle: async () => ({ data: h.books.find((b) => b.id === id) ?? null, error: null }) }) }),
    }),
  },
}));

import { cleanUnfinishedBooks, runUntilReady, workingTitle } from './unfinishedRestore';

const later = () => vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 60 * 60 * 1000);
const abandoned = (id: string) => new Promise<void>((started) => {
  void runUntilReady({ kind: 'import', id, userId: 'u', title: id }, () => {
    h.books.push({ id, title: workingTitle('import', id) });
    started();
    return new Promise(() => {});
  });
});

beforeEach(() => { h.books = []; h.written = []; localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('процесс убит, localStorage не дошёл до диска: обе брошенные книги убираются', async () => {
  await Promise.all([abandoned('a'), abandoned('b')]);
  localStorage.clear();
  later();
  expect(await cleanUnfinishedBooks('u')).toBe(true);
  expect(h.books).toEqual([]);
  expect(await cleanUnfinishedBooks('u')).toBe(false);
});

it('в недоделанной книге уже пишут с другого устройства: она остаётся, и больше её не проверяют', async () => {
  await abandoned('phone');
  h.written = ['phone'];
  later();
  expect(await cleanUnfinishedBooks('u')).toBe(false);
  expect(h.books).toHaveLength(1);
  h.written = [];
  expect(await cleanUnfinishedBooks('u')).toBe(false);
  expect(h.books).toHaveLength(1);
});

it('готовая книга отметки не оставляет', async () => {
  await runUntilReady({ kind: 'import', id: 'c', userId: 'u', title: 'c' }, async () => ({ id: 'c' }) as never);
  later();
  expect(await cleanUnfinishedBooks('u')).toBe(false);
});

it('отметку прежней версии приложения из localStorage тоже видит', async () => {
  h.books = [{ id: 'old', title: 'Не восстановлена до конца: old' }];
  localStorage.setItem('as-unfinished-restore', JSON.stringify([{ id: 'old', userId: 'u', title: h.books[0].title, startedAt: 0 }]));
  expect(await cleanUnfinishedBooks('u')).toBe(true);
  expect(h.books).toEqual([]);
  expect(localStorage.getItem('as-unfinished-restore')).toBeNull();
});

it('база не отвечает: работа идёт, отметка ложится в localStorage', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('indexedDB', { open: () => ({}) });
  const started = abandoned('d');
  await vi.advanceTimersByTimeAsync(3000);
  await started;
  expect(localStorage.getItem('as-unfinished-restore')).toContain('"d"');
  vi.useRealTimers();
});
