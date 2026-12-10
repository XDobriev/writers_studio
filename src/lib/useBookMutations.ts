// Мутации книги и их эффект на кэш React Query в одном месте: одиночный ключ книги
// и все списки книг патчатся вместе, оптимистичное обновление откатывается при ошибке,
// удаление чистит кэш книги по QUERY_KEYS (isBookScopedKey), а не по позиции в ключе.
// Persister (queryPersister.ts) подписан на кэш, поэтому удаление и патчи попадают
// в IndexedDB сами. Черновики, тексты глав и outbox удалённой книги чистит forgetBookOnDevice.

import { useCallback, useMemo } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { deleteBook, updateBook, type BookPatch } from './books';
import { isBookScopedKey, QUERY_KEYS } from './queries';
import type { Book } from './supabase';
import type { ChapterMeta } from './chapters';
import { forgetBookOnDevice } from './offlineStore';
import { captureException } from './monitoring';

type ListSnapshot = Array<[readonly unknown[], Book[] | undefined]>;

function patchLists(qc: QueryClient, bookId: string, fn: (b: Book) => Book) {
  qc.setQueriesData<Book[]>({ queryKey: QUERY_KEYS.booksAll() }, (prev) =>
    Array.isArray(prev) ? prev.map((b) => (b.id === bookId ? fn(b) : b)) : prev,
  );
}

export interface BookMutations {
  /** Обновляет книгу; в кэш кладёт ответ сервера (и в книгу, и во все списки). */
  update: (bookId: string, patch: BookPatch, opts?: { optimistic?: boolean }) => Promise<Book>;
  /** Удаляет книгу и весь её кэш. */
  remove: (bookId: string) => Promise<void>;
}

export function useBookMutations(): BookMutations {
  const qc = useQueryClient();

  const update = useCallback<BookMutations['update']>(async (bookId, patch, opts) => {
    let prevBook: Book | undefined;
    let prevLists: ListSnapshot = [];
    if (opts?.optimistic) {
      prevBook = qc.getQueryData<Book>(QUERY_KEYS.book(bookId));
      prevLists = qc.getQueriesData<Book[]>({ queryKey: QUERY_KEYS.booksAll() });
      qc.setQueryData<Book>(QUERY_KEYS.book(bookId), (prev) => (prev ? { ...prev, ...patch } as Book : prev));
      patchLists(qc, bookId, (b) => ({ ...b, ...patch } as Book));
    }
    try {
      const data = await updateBook(bookId, patch);
      qc.setQueryData<Book>(QUERY_KEYS.book(bookId), data);
      patchLists(qc, bookId, () => data);
      return data;
    } catch (e) {
      if (opts?.optimistic) {
        qc.setQueryData<Book | undefined>(QUERY_KEYS.book(bookId), prevBook);
        for (const [key, value] of prevLists) qc.setQueryData(key, value);
      }
      throw e;
    }
  }, [qc]);

  const remove = useCallback<BookMutations['remove']>(async (bookId) => {
    // Ключи данных глав зависят от id главы, а не книги: берём их из кэша до очистки.
    const chapterIds = (qc.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters(bookId)) ?? []).map((c) => c.id);
    await deleteBook(bookId);
    await qc.cancelQueries({ queryKey: QUERY_KEYS.booksAll() });
    qc.setQueriesData<Book[]>({ queryKey: QUERY_KEYS.booksAll() }, (prev) =>
      Array.isArray(prev) ? prev.filter((b) => b.id !== bookId) : prev,
    );
    qc.removeQueries({ predicate: (q) => isBookScopedKey(q.queryKey, bookId) });
    for (const id of chapterIds) {
      qc.removeQueries({ queryKey: QUERY_KEYS.chapterContent(id) });
      qc.removeQueries({ queryKey: QUERY_KEYS.chapterVersions(id) });
      qc.removeQueries({ queryKey: QUERY_KEYS.chapterMembers(id) });
    }
    void qc.invalidateQueries({ queryKey: QUERY_KEYS.seriesAll() });
    try {
      await forgetBookOnDevice(bookId, chapterIds);
    } catch (error) {
      captureException(error, { tags: { op: 'delete-book-offline-cleanup' } });
    }
  }, [qc]);

  return useMemo(() => ({ update, remove }), [update, remove]);
}
