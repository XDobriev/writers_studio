// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { QUERY_KEYS, isBookScopedKey } from './queries';
import type { Book } from './supabase';
import { getCachedChapterContent, listOutboxItems, putCachedChapterContent, upsertOutboxItem } from './offlineStore';
import { readDraft, writeDraft } from './chapterDrafts';

const { updateBookMock, deleteBookMock } = vi.hoisted(() => ({ updateBookMock: vi.fn(), deleteBookMock: vi.fn() }));
vi.mock('./books', () => ({ updateBook: updateBookMock, deleteBook: deleteBookMock }));

import { useBookMutations } from './useBookMutations';

const b = (id: string, title = id) => ({ id, title, user_id: 'u1', daily_goal: 100 }) as unknown as Book;

let qc: QueryClient;

// Минимальный renderHook: @testing-library в проекте нет.
function renderHook(): { result: { current: ReturnType<typeof useBookMutations> } } {
  const result = {} as { current: ReturnType<typeof useBookMutations> };
  function Probe() {
    result.current = useBookMutations();
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Probe))); });
  return { result };
}

beforeEach(() => {
  vi.clearAllMocks();
  qc = new QueryClient();
  qc.setQueryData(QUERY_KEYS.book('b1'), b('b1'));
  qc.setQueryData(QUERY_KEYS.books('u1'), [b('b1'), b('b2')]);
});

describe('useBookMutations.update', () => {
  it('кладёт ответ сервера и в книгу, и в список', async () => {
    updateBookMock.mockResolvedValue(b('b1', 'Новое'));
    const { result } = renderHook();
    await result.current.update('b1', { title: 'Новое' });
    expect(qc.getQueryData<Book>(QUERY_KEYS.book('b1'))?.title).toBe('Новое');
    expect(qc.getQueryData<Book[]>(QUERY_KEYS.books('u1'))?.map((x) => x.title)).toEqual(['Новое', 'b2']);
  });

  it('оптимистично патчит оба ключа до ответа', async () => {
    let resolve!: (v: Book) => void;
    updateBookMock.mockReturnValue(new Promise<Book>((r) => { resolve = r; }));
    const { result } = renderHook();
    const p = result.current.update('b1', { daily_goal: 500 }, { optimistic: true });
    expect(qc.getQueryData<Book>(QUERY_KEYS.book('b1'))?.daily_goal).toBe(500);
    expect(qc.getQueryData<Book[]>(QUERY_KEYS.books('u1'))?.[0].daily_goal).toBe(500);
    resolve({ ...b('b1'), daily_goal: 500 });
    await p;
  });

  it('откатывает оба ключа при ошибке', async () => {
    updateBookMock.mockRejectedValue(new Error('fail'));
    const { result } = renderHook();
    await expect(result.current.update('b1', { daily_goal: 500 }, { optimistic: true })).rejects.toThrow('fail');
    expect(qc.getQueryData<Book>(QUERY_KEYS.book('b1'))?.daily_goal).toBe(100);
    expect(qc.getQueryData<Book[]>(QUERY_KEYS.books('u1'))?.[0].daily_goal).toBe(100);
  });

  it('без optimistic при ошибке кэш не трогает', async () => {
    updateBookMock.mockRejectedValue(new Error('fail'));
    const { result } = renderHook();
    await expect(result.current.update('b1', { title: 'X' })).rejects.toThrow();
    expect(qc.getQueryData<Book>(QUERY_KEYS.book('b1'))?.title).toBe('b1');
  });
});

describe('useBookMutations.remove', () => {
  it('убирает книгу из списка и чистит кэш книги, не трогая чужое', async () => {
    deleteBookMock.mockResolvedValue(undefined);
    qc.setQueryData(QUERY_KEYS.chapters('b1'), [{ id: 'c1' }]);
    qc.setQueryData(QUERY_KEYS.chapterContent('c1'), { id: 'c1', content: '' });
    qc.setQueryData(QUERY_KEYS.notes('b1'), []);
    qc.setQueryData(QUERY_KEYS.characterSearch('b1', 'q', 'all'), []);
    qc.setQueryData(QUERY_KEYS.notes('b2'), []);
    qc.setQueryData(QUERY_KEYS.profile('u1'), { id: 'u1' });
    const { result } = renderHook();
    await result.current.remove('b1');
    expect(qc.getQueryData<Book[]>(QUERY_KEYS.books('u1'))?.map((x) => x.id)).toEqual(['b2']);
    expect(qc.getQueryData(QUERY_KEYS.book('b1'))).toBeUndefined();
    expect(qc.getQueryData(QUERY_KEYS.chapters('b1'))).toBeUndefined();
    expect(qc.getQueryData(QUERY_KEYS.chapterContent('c1'))).toBeUndefined();
    expect(qc.getQueryData(QUERY_KEYS.notes('b1'))).toBeUndefined();
    expect(qc.getQueryData(QUERY_KEYS.characterSearch('b1', 'q', 'all'))).toBeUndefined();
    expect(qc.getQueryData(QUERY_KEYS.notes('b2'))).toBeDefined();
    expect(qc.getQueryData(QUERY_KEYS.profile('u1'))).toBeDefined();
  });

  it('запоздавший список не возвращает книгу после подтверждённого удаления', async () => {
    deleteBookMock.mockResolvedValue(undefined);
    const listKey = QUERY_KEYS.books('u1');
    let resolveList!: (books: Book[]) => void;
    const staleList = qc.fetchQuery({
      queryKey: listKey,
      queryFn: () => new Promise<Book[]>((resolve) => { resolveList = resolve; }),
    }).catch(() => undefined);

    let finishCleanup!: () => void;
    const pendingCleanup = new Promise<void>((resolve) => { finishCleanup = resolve; });
    let notifyCleanup!: () => void;
    const cleanupStarted = new Promise<void>((resolve) => { notifyCleanup = resolve; });
    const cleanup = vi.spyOn(await import('./offlineStore'), 'forgetBookOnDevice');
    cleanup.mockImplementationOnce(() => {
      notifyCleanup();
      return pendingCleanup;
    });
    try {
      const { result } = renderHook();
      const removing = result.current.remove('b1');
      await cleanupStarted;
      resolveList([b('b1'), b('b2')]);
      await staleList;

      expect(qc.getQueryData<Book[]>(listKey)?.map((book) => book.id)).toEqual(['b2']);
      finishCleanup();
      await removing;
    } finally {
      finishCleanup();
      cleanup.mockRestore();
    }
  });

  it('при ошибке удаления кэш не меняется', async () => {
    deleteBookMock.mockRejectedValue(new Error('fail'));
    const { result } = renderHook();
    await expect(result.current.remove('b1')).rejects.toThrow();
    expect(qc.getQueryData<Book[]>(QUERY_KEYS.books('u1'))).toHaveLength(2);
    expect(qc.getQueryData(QUERY_KEYS.book('b1'))).toBeDefined();
  });
});

describe('isBookScopedKey', () => {
  it('не путает id книги с id другой сущности', () => {
    expect(isBookScopedKey(QUERY_KEYS.chapterContent('b1'), 'b1')).toBe(false);
    expect(isBookScopedKey(QUERY_KEYS.books('b1'), 'b1')).toBe(false);
    expect(isBookScopedKey(QUERY_KEYS.draftScenes('b1'), 'b1')).toBe(true);
  });
});

describe('useBookMutations.remove и устройство', () => {
  it('после удаления с сервера чистит кэш даже при сбое очистки устройства', async () => {
    deleteBookMock.mockResolvedValue(undefined);
    qc.setQueryData(QUERY_KEYS.chapters('b1'), [{ id: 'c1' }]);
    qc.setQueryData(QUERY_KEYS.chapterContent('c1'), { id: 'c1', content: '' });
    const cleanup = vi.spyOn(await import('./offlineStore'), 'forgetBookOnDevice');
    cleanup.mockRejectedValueOnce(new Error('IndexedDB недоступна'));
    try {
      const { result } = renderHook();
      await expect(result.current.remove('b1')).resolves.toBeUndefined();

      expect(cleanup).toHaveBeenCalledWith('b1', ['c1']);
      expect(qc.getQueryData<Book[]>(QUERY_KEYS.books('u1'))?.map((book) => book.id)).toEqual(['b2']);
      expect(qc.getQueryData(QUERY_KEYS.book('b1'))).toBeUndefined();
      expect(qc.getQueryData(QUERY_KEYS.chapterContent('c1'))).toBeUndefined();
    } finally {
      cleanup.mockRestore();
    }
  });

  it('не оставляет черновики, тексты и очередь удалённой книги, чужие не трогает', async () => {
    deleteBookMock.mockResolvedValue(undefined);
    for (const [ch, book] of [['c1', 'b1'], ['c9', 'b2']]) {
      writeDraft(ch, '<p>текст</p>', null);
      await putCachedChapterContent({ id: ch, bookId: book, content: '<p>текст</p>', updatedAt: null, cachedAt: 1 });
      await upsertOutboxItem({
        id: `chapter:${ch}`, kind: 'chapter_update', entityId: ch, bookId: book,
        patch: { title: 'Новое' }, baseUpdatedAt: null, queuedAt: 1,
      });
    }
    const { result } = renderHook();
    await result.current.remove('b1');

    expect(readDraft('c1')).toBeNull();
    expect(await getCachedChapterContent('c1')).toBeNull();
    expect((await listOutboxItems()).map((i) => i.bookId)).toEqual(['b2']);
    expect(readDraft('c9')).not.toBeNull();
    expect(await getCachedChapterContent('c9')).not.toBeNull();
  });
});
