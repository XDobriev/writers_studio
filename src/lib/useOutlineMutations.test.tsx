// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChapterMeta } from './chapters';
import type { DraftScene } from './draftScenes';
import { QUERY_KEYS, fetchChapterList, useChapters, useDraftScenes, useNotes } from './queries';
import {
  clearOfflineStore,
  ensureOfflineStoreOwner,
  forgetKeptDelete,
  keepDeleteForNextLaunch,
  listOutboxItems,
  putCachedChapterContent,
  resetOfflineStoreLaunchForTest,
} from './offlineStore';
import { offlineChapters, offlineDrafts, offlineNotes } from './offlineEntities';
import { isRequestAborted } from './useOnlineStatus';
import { DbError } from './repository';
import { listenForPreloadError } from './chunkReload';

const createChapterMock = vi.fn();
const listChaptersMetaMock = vi.fn();
const deleteChapterMock = vi.fn();
const renumberChaptersMock = vi.fn();
const listDraftScenesMock = vi.fn().mockResolvedValue([]);
const fetchNotesMock = vi.fn().mockResolvedValue([]);
const createDraftSceneMock = vi.fn();
const deleteDraftSceneMock = vi.fn();
const convertDraftSceneToChapterMock = vi.fn();
const insertDraftSceneIntoChapterMock = vi.fn();

vi.mock('./supabase', () => ({
  supabase: {},
  ensureAuthReady: vi.fn(),
}));

vi.mock('./chapters', async (orig) => ({
  ...(await orig<typeof import('./chapters')>()),
  createChapter: (...args: unknown[]) => createChapterMock(...args),
  listChaptersMeta: (...args: unknown[]) => listChaptersMetaMock(...args),
  deleteChapter: (...args: unknown[]) => deleteChapterMock(...args),
  renumberChapters: (...args: unknown[]) => renumberChaptersMock(...args),
}));

vi.mock('./notes', () => ({
  fetchNotes: (...args: unknown[]) => fetchNotesMock(...args),
}));

vi.mock('./draftScenes', () => ({
  listDraftScenes: (...args: unknown[]) => listDraftScenesMock(...args),
  createDraftScene: (...args: unknown[]) => createDraftSceneMock(...args),
  deleteDraftScene: (...args: unknown[]) => deleteDraftSceneMock(...args),
  // Сверка текста перед удалением главы проверяется в draftSceneConflict.
  deleteChapterKeeping: (id: string, opts?: unknown) => deleteChapterMock(id, opts),
  convertDraftSceneToChapter: (...args: unknown[]) => convertDraftSceneToChapterMock(...args),
  insertDraftSceneIntoChapter: (...args: unknown[]) => insertDraftSceneIntoChapterMock(...args),
  // Перечитывание сцены с сервера перед переносом проверяется в draftSceneConflict.
  readSceneForMove: (scene: unknown) => Promise.resolve(scene),
}));

import { useOutlineMutations } from './useOutlineMutations';
import { useErrorState } from './useErrorState';

describe('useOutlineMutations chapter types & numbering', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  let queryClient: QueryClient;
  let mutations: ReturnType<typeof useOutlineMutations> | null = null;
  const navigateMock = vi.fn();
  const setErrorMock = vi.fn();
  let shown: string | null = null;

  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    await clearOfflineStore();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
    }
    if (container) {
      container.remove();
    }
  });

  function setup(
    chapters: ChapterMeta[],
    draftScenes: DraftScene[] = [],
    onCancelDraftSave?: (id: string) => void,
    onRebaseChapter?: (chapterId: string, updatedAt: string, words?: number) => void,
    onCancelChapterSave?: (id: string) => void,
    bookId: string | null = 'book-1',
  ) {
    const resolvedBookId = bookId ?? undefined;
    if (resolvedBookId) {
      queryClient.setQueryData(QUERY_KEYS.chapters(resolvedBookId), chapters);
      queryClient.setQueryData(QUERY_KEYS.draftScenes(resolvedBookId), draftScenes);
    }

    function TestComponent() {
      const errors = useErrorState();
      shown = errors.error;
      mutations = useOutlineMutations({
        bookId: resolvedBookId,
        userId: 'user-1',
        chapters,
        draftScenes,
        navigate: navigateMock,
        setError: (message, source) => { setErrorMock(message); errors.setError(message, source); },
        clearFailure: errors.clearFailure,
        onCancelChapterSave,
        onCancelDraftSave,
        onRebaseChapter,
      });
      return null;
    }

    act(() => {
      root?.render(
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(TestComponent),
        ),
      );
    });
  }

  it('пока список глав не загружен, дозагружает его перед созданием', async () => {
    listChaptersMetaMock.mockResolvedValueOnce([
      { id: 'c-1', book_id: 'book-1', title: 'Глава 1', position: 0 },
    ]);
    createChapterMock.mockResolvedValueOnce({ id: 'c-2', book_id: 'book-1', title: 'Глава 2', position: 1, content: '' });

    function TestComponent() {
      mutations = useOutlineMutations({ bookId: 'book-1', userId: 'user-1', chapters: undefined });
      return null;
    }
    act(() => {
      root?.render(createElement(QueryClientProvider, { client: queryClient }, createElement(TestComponent)));
    });
    await act(async () => { await mutations!.createChapter(false); });

    expect(createChapterMock).toHaveBeenCalledWith('book-1', 'user-1', expect.objectContaining({ id: expect.any(String), title: 'Глава 2', position: 1 }));
  });

  describe('прошлое сообщение об ошибке', () => {
    const row = (id: string, position: number) => ({ id, book_id: 'book-1', user_id: 'user-1', title: id, position, words: 1, status: 'draft', synopsis: '' }) as unknown as ChapterMeta;
    const fail = async () => {
      deleteChapterMock.mockRejectedValueOnce(new DbError('internal error', 'XX000', 'chapters'));
      await act(async () => { await mutations!.deleteChapter('c-1'); });
      expect(setErrorMock).toHaveBeenCalledTimes(1);
      expect(shown).not.toBeNull();
    };

    it('повтор удался: сообщение снято', async () => {
      setup([row('c-1', 0), row('c-2', 1)]);
      await fail();
      deleteChapterMock.mockResolvedValueOnce(undefined);
      await act(async () => { await mutations!.deleteChapter('c-1'); });
      expect(shown).toBeNull();
      expect(setErrorMock).toHaveBeenCalledTimes(1);
    });

    it('уведомление о сохранённой копии следующее действие не снимает: его закрывает автор', async () => {
      setup([row('c-1', 0), row('c-2', 1)]);
      await fail();
      deleteChapterMock.mockImplementationOnce(async (_id: string, opts: { onKept: (copy: unknown) => void }) => { opts.onKept({ id: 'd-1', title: 'Копия' }); });
      await act(async () => { await mutations!.deleteChapter('c-1'); });
      expect(setErrorMock).toHaveBeenLastCalledWith(expect.stringContaining('свободной сценой «Копия»'));
      deleteChapterMock.mockResolvedValueOnce(undefined);
      await act(async () => { await mutations!.deleteChapter('c-2'); });
      expect(shown).toContain('свободной сценой «Копия»');
    });

    it('сцена: не создалась, со второго раза создалась — сообщение снято', async () => {
      setup([row('c-1', 0)]);
      createDraftSceneMock.mockRejectedValueOnce(new DbError('internal error', 'XX000', 'draft_scenes'));
      await act(async () => { await mutations!.createDraft(); });
      expect(setErrorMock).toHaveBeenCalledTimes(1);
      createDraftSceneMock.mockResolvedValueOnce({ id: 'd-1', book_id: 'book-1', title: 'Сцена 1', content: '', words: 0, position: 0 });
      await act(async () => { await mutations!.createDraft(); });
      expect(shown).toBeNull();
    });

    it('сбой, о котором сообщила сама страница (POV), снимается так же', async () => {
      setup([row('c-1', 0)]);
      act(() => mutations!.reportFailure('Не вышло'));
      expect(setErrorMock).toHaveBeenLastCalledWith('Не вышло');
      act(() => mutations!.reportFailure(null));
      expect(shown).toBeNull();
    });
  });

  it('onCreate после Пролога создает Главу 1 (а не Главу 2)', async () => {
    const chapters: ChapterMeta[] = [
      {
        id: 'c-prologue',
        book_id: 'book-1',
        user_id: 'user-1',
        title: 'Пролог',
        position: 0,
        words: 100,
        status: 'draft',
        synopsis: '',
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
      },
    ];

    createChapterMock.mockResolvedValueOnce({
      id: 'c-1',
      book_id: 'book-1',
      user_id: 'user-1',
      title: 'Глава 1',
      position: 1,
      words: 0,
      status: 'draft',
      synopsis: '',
      created_at: '2026-01-02',
      updated_at: '2026-01-02',
    });

    setup(chapters);

    await act(async () => {
      await mutations?.onCreate();
    });

    expect(createChapterMock).toHaveBeenCalledWith('book-1', 'user-1', expect.objectContaining({
      id: expect.any(String),
      title: 'Глава 1',
      position: 1,
    }));
    // Метка новой главы: редактор ставит курсор в её текст.
    expect(navigateMock).toHaveBeenCalledWith('/books/book-1/editor?chapter=c-1', { state: { newChapter: 'c-1' } });
  });

  it('onTypeChange при смене первой главы на Пролог сдвигает нумерацию следующей главы на Главу 1', async () => {
    const chapters: ChapterMeta[] = [
      {
        id: 'c-1',
        book_id: 'book-1',
        user_id: 'user-1',
        title: 'Глава 1. Начало',
        position: 0,
        words: 500,
        status: 'draft',
        synopsis: '',
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
      },
      {
        id: 'c-2',
        book_id: 'book-1',
        user_id: 'user-1',
        title: 'Глава 2. Путь героя',
        position: 1,
        words: 700,
        status: 'draft',
        synopsis: '',
        created_at: '2026-01-02',
        updated_at: '2026-01-02',
      },
    ];

    renumberChaptersMock.mockResolvedValueOnce(undefined);
    setup(chapters);

    await act(async () => {
      await mutations?.onTypeChange('c-1', 'prologue');
    });

    // Должен вызвать renumberChapters с обновленными заголовками
    expect(renumberChaptersMock).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'c-1', title: 'Пролог. Начало' }),
      expect.objectContaining({ id: 'c-2', title: 'Глава 1. Путь героя' }),
    ], chapters);

    // React Query кэш должен содержать обновленные главы
    const cached = queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('book-1'));
    expect(cached?.[0].title).toBe('Пролог. Начало');
    expect(cached?.[1].title).toBe('Глава 1. Путь героя');
  });

  it('onTypeChange на интерлюдию не увеличивает номер следующей главы', async () => {
    const chapters: ChapterMeta[] = [
      {
        id: 'c-1',
        book_id: 'book-1',
        user_id: 'user-1',
        title: 'Глава 1',
        position: 0,
        words: 500,
        status: 'draft',
        synopsis: '',
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
      },
      {
        id: 'c-2',
        book_id: 'book-1',
        user_id: 'user-1',
        title: 'Глава 2. Тайны',
        position: 1,
        words: 700,
        status: 'draft',
        synopsis: '',
        created_at: '2026-01-02',
        updated_at: '2026-01-02',
      },
      {
        id: 'c-3',
        book_id: 'book-1',
        user_id: 'user-1',
        title: 'Глава 3. Развязка',
        position: 2,
        words: 900,
        status: 'draft',
        synopsis: '',
        created_at: '2026-01-03',
        updated_at: '2026-01-03',
      },
    ];

    renumberChaptersMock.mockResolvedValueOnce(undefined);
    setup(chapters);

    await act(async () => {
      await mutations?.onTypeChange('c-2', 'interlude');
    });

    expect(renumberChaptersMock).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'c-2', title: 'Интерлюдия. Тайны' }),
      expect.objectContaining({ id: 'c-3', title: 'Глава 2. Развязка' }),
    ], chapters);
  });

  it('двойное нажатие «Новая сцена» создаёт одну сцену, а после сбоя кнопка снова работает', async () => {
    setup([]);
    let fail: (e: Error) => void = () => undefined;
    createDraftSceneMock.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    await act(async () => {
      const first = mutations?.createDraft();
      const second = mutations?.createDraft();
      await expect(second).resolves.toBeNull();
      await vi.waitFor(() => expect(createDraftSceneMock).toHaveBeenCalled());
      fail(new DbError('сбой', 'XX000', 'draft_scenes'));
      await first;
    });
    expect(createDraftSceneMock).toHaveBeenCalledTimes(1);

    createDraftSceneMock.mockResolvedValueOnce({ id: 'd-2', book_id: 'book-1', title: 'Сцена 1', position: 0, content: '', words: 0 });
    await act(async () => { expect(await mutations?.createDraft()).toMatchObject({ id: 'd-2' }); });
  });

  it('createDraft создает черновик сцены и обновляет кэш draftScenes', async () => {
    setup([]);
    createDraftSceneMock.mockResolvedValueOnce({
      id: 'd-1',
      book_id: 'book-1',
      user_id: 'user-1',
      title: 'Сцена 1',
      position: 0,
      content: '',
      words: 0,
    });

    let created: unknown;
    await act(async () => {
      created = await mutations?.createDraft();
    });

    expect(createDraftSceneMock).toHaveBeenCalledWith('book-1', 'user-1', expect.objectContaining({
      id: expect.any(String),
      title: 'Сцена 1',
      position: 0,
    }));
    expect(created).toMatchObject({ id: 'd-1', title: 'Сцена 1' });
    expect(queryClient.getQueryData(QUERY_KEYS.draftScenes('book-1'))).toEqual([
      expect.objectContaining({ id: 'd-1' }),
    ]);
  });

  it('deleteDraft удаляет черновик сцены и обновляет кэш', async () => {
    setup([]);
    queryClient.setQueryData(QUERY_KEYS.draftScenes('book-1'), [
      { id: 'd-1', title: 'Сцена 1' },
      { id: 'd-2', title: 'Сцена 2' },
    ]);
    deleteDraftSceneMock.mockResolvedValueOnce(undefined);

    let ok = false;
    await act(async () => {
      ok = (await mutations?.deleteDraft('d-1')) ?? false;
    });

    expect(ok).toBe(true);
    // Вместе с удалением уходит проверка: что видел удаляющий.
    expect(deleteDraftSceneMock).toHaveBeenCalledWith('d-1', expect.objectContaining({ seen: [] }));
    expect(queryClient.getQueryData(QUERY_KEYS.draftScenes('book-1'))).toEqual([
      { id: 'd-2', title: 'Сцена 2' },
    ]);
  });

  it('convertDraftToChapter вызывает convertDraftSceneToChapter, обновляет кэш глав и удаляет черновик из кэша', async () => {
    const existingChapters: ChapterMeta[] = [
      {
        id: 'c-1',
        book_id: 'book-1',
        user_id: 'user-1',
        title: 'Глава 1',
        position: 0,
        words: 500,
        status: 'draft',
        synopsis: '',
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
      },
    ];
    const draft: DraftScene = {
      id: 'd-1',
      book_id: 'book-1',
      user_id: 'user-1',
      title: 'Сцена 1',
      content: '<p>Текст</p>',
      words: 10,
      position: 0,
      created_at: '2026-01-01',
      updated_at: '2026-01-01',
    };
    const cancelMock = vi.fn();
    setup(existingChapters, [draft], cancelMock);
    // Пока страница была открыта, соавтор переименовал главу: план строится по свежему списку.
    const freshChapters = [{ ...existingChapters[0], title: 'Глава 1. Буря' }];
    listChaptersMetaMock.mockResolvedValue(freshChapters);

    const convertedChapter = {
      ...existingChapters[0],
      id: 'c-2',
      title: 'Глава 2',
      position: 1,
      content: '<p>Текст</p>',
      words: 10,
    };
    const nextChapters = [...existingChapters, { ...convertedChapter }];
    convertDraftSceneToChapterMock.mockResolvedValueOnce({
      chapter: convertedChapter,
      nextChapters,
    });

    let res: unknown;
    await act(async () => {
      res = await mutations?.convertDraftToChapter('d-1', { mode: 'end' });
    });

    expect(cancelMock).not.toHaveBeenCalled();
    expect(convertDraftSceneToChapterMock).toHaveBeenCalledWith(draft, freshChapters, { mode: 'end' });
    expect(res).toEqual({ chapter: convertedChapter, nextChapters });
    expect(queryClient.getQueryData(QUERY_KEYS.chapters('book-1'))).toEqual(nextChapters);
    expect(queryClient.getQueryData(QUERY_KEYS.draftScenes('book-1'))).toEqual([]);
    expect(queryClient.getQueryData(QUERY_KEYS.chapterContent('c-2'))).toMatchObject({
      id: 'c-2',
      content: '<p>Текст</p>',
    });
  });

  it('insertDraftToChapter вызывает insertDraftSceneIntoChapter и обновляет кэш главы и черновиков', async () => {
    const existingChapters: ChapterMeta[] = [
      {
        id: 'c-1',
        book_id: 'book-1',
        user_id: 'user-1',
        title: 'Глава 1',
        position: 0,
        words: 500,
        status: 'draft',
        synopsis: '',
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
      },
    ];
    const draft: DraftScene = {
      id: 'd-1',
      book_id: 'book-1',
      user_id: 'user-1',
      title: 'Сцена 1',
      content: '<p>Текст</p>',
      words: 10,
      position: 0,
      created_at: '2026-01-01',
      updated_at: '2026-01-01',
    };
    const cancelMock = vi.fn();
    const rebaseMock = vi.fn();
    setup(existingChapters, [draft], cancelMock, rebaseMock);
    queryClient.setQueryData(QUERY_KEYS.book('book-1'), { id: 'book-1', words: 500 });
    queryClient.setQueryData(QUERY_KEYS.writingSnapshots('book-1'), []);

    const updatedChapter = {
      ...existingChapters[0],
      words: 510,
      content: '<p>Старый текст</p><p>Текст</p>',
      updated_at: '2026-01-02',
    };
    insertDraftSceneIntoChapterMock.mockResolvedValueOnce(updatedChapter);

    let res: unknown;
    await act(async () => {
      res = await mutations?.insertDraftToChapter('d-1', 'c-1', 'end');
    });

    expect(cancelMock).not.toHaveBeenCalled();
    expect(rebaseMock).toHaveBeenCalledWith('c-1', '2026-01-02', 510);
    expect(insertDraftSceneIntoChapterMock).toHaveBeenCalledWith(draft, 'c-1', 'end');
    expect(res).toEqual(updatedChapter);
    expect(queryClient.getQueryData(QUERY_KEYS.draftScenes('book-1'))).toEqual([]);
    expect(queryClient.getQueryData(QUERY_KEYS.chapterContent('c-1'))).toEqual({
      id: 'c-1',
      content: '<p>Старый текст</p><p>Текст</p>',
      updatedAt: updatedChapter.updated_at,
    });
    expect(queryClient.getQueryState(QUERY_KEYS.book('book-1'))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(QUERY_KEYS.writingSnapshots('book-1'))?.isInvalidated).toBe(true);
  });

  it('deleteChapter выполняет двухфазное удаление: отменяет autosave и чистит кэш главы до await, а зависимые кэши инвалидирует только после resolve', async () => {
    const chapters: ChapterMeta[] = [
      {
        id: 'c-1',
        book_id: 'book-1',
        user_id: 'user-1',
        title: 'Глава 1',
        position: 0,
        words: 500,
        status: 'draft',
        synopsis: '',
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
      },
      {
        id: 'c-2',
        book_id: 'book-1',
        user_id: 'user-1',
        title: 'Глава 2',
        position: 1,
        words: 300,
        status: 'progress',
        synopsis: '',
        created_at: '2026-01-02',
        updated_at: '2026-01-02',
      },
    ];
    const cancelChapterMock = vi.fn();
    setup(chapters, [], undefined, undefined, cancelChapterMock);
    queryClient.setQueryData(QUERY_KEYS.chapterContent('c-1'), { id: 'c-1', content: '<p>Текст</p>' });
    queryClient.setQueryData(QUERY_KEYS.book('book-1'), { id: 'book-1', words: 800 });
    queryClient.setQueryData(QUERY_KEYS.writingSnapshots('book-1'), [{ date: '2026-11-30', words: 800 }]);
    queryClient.setQueryData(QUERY_KEYS.notes('book-1'), []);
    queryClient.setQueryData(['relationship-events', 'book-1'], []);

    let resolveDelete!: () => void;
    deleteChapterMock.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveDelete = resolve; }),
    );

    let pendingPromise!: Promise<boolean>;
    act(() => {
      pendingPromise = mutations!.deleteChapter('c-1');
    });

    // Фаза 1 (до resolve deleteChapter): autosave отменён, глава и контент удалены из кэша,
    // но зависимые кэши ещё НЕ инвалидированы (нет гонки с БД).
    expect(cancelChapterMock).toHaveBeenCalledExactlyOnceWith('c-1');
    expect(deleteChapterMock).toHaveBeenCalledExactlyOnceWith('c-1', expect.anything());
    expect(queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('book-1'))?.map((c) => c.id)).toEqual(['c-2']);
    expect(queryClient.getQueryState(QUERY_KEYS.chapterContent('c-1'))).toBeUndefined();
    expect(queryClient.getQueryState(QUERY_KEYS.book('book-1'))?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(QUERY_KEYS.writingSnapshots('book-1'))?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(QUERY_KEYS.notes('book-1'))?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(['relationship-events', 'book-1'])?.isInvalidated).toBe(false);

    // Фаза 2 (после resolve): зависимые кэши инвалидированы.
    let result = false;
    await act(async () => {
      resolveDelete();
      result = await pendingPromise;
    });

    expect(result).toBe(true);
    expect(setErrorMock).not.toHaveBeenCalled();
    expect(queryClient.getQueryState(QUERY_KEYS.book('book-1'))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(QUERY_KEYS.writingSnapshots('book-1'))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(QUERY_KEYS.notes('book-1'))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(['relationship-events', 'book-1'])?.isInvalidated).toBe(true);
  });

  it('deleteChapter при ошибке показывает ошибку, инвалидирует chapters для отката и не инвалидирует зависимые кэши', async () => {
    const chapters: ChapterMeta[] = [
      {
        id: 'c-1',
        book_id: 'book-1',
        user_id: 'user-1',
        title: 'Глава 1',
        position: 0,
        words: 500,
        status: 'draft',
        synopsis: '',
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
      },
    ];
    setup(chapters);
    queryClient.setQueryData(QUERY_KEYS.book('book-1'), { id: 'book-1', words: 500 });
    queryClient.setQueryData(QUERY_KEYS.writingSnapshots('book-1'), [{ date: '2026-11-30', words: 500 }]);

    deleteChapterMock.mockRejectedValueOnce(new Error('Нет прав на удаление'));

    let result = true;
    await act(async () => {
      result = (await mutations?.deleteChapter('c-1')) ?? true;
    });

    expect(result).toBe(false);
    expect(setErrorMock).toHaveBeenCalledWith('Нет прав на удаление');
    // Точечный откат возвращает удалённую главу в кэш даже при офлайн-ошибке (без рефетча)
    expect(queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('book-1'))?.map((c) => c.id)).toEqual(['c-1']);
    expect(queryClient.getQueryState(QUERY_KEYS.chapters('book-1'))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(QUERY_KEYS.book('book-1'))?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(QUERY_KEYS.writingSnapshots('book-1'))?.isInvalidated).toBe(false);
  });

  it('deleteChapter очищает lastChapter_<bookId> из localStorage после успешного удаления (с любой страницы)', async () => {
    const chapters: ChapterMeta[] = [
      {
        id: 'c-1',
        book_id: 'book-1',
        user_id: 'user-1',
        title: 'Глава 1',
        position: 0,
        words: 500,
        status: 'draft',
        synopsis: '',
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
      },
    ];
    localStorage.setItem('lastChapter_book-1', 'c-1');
    setup(chapters);
    deleteChapterMock.mockResolvedValueOnce(undefined);

    await act(async () => {
      await mutations?.deleteChapter('c-1');
    });

    expect(localStorage.getItem('lastChapter_book-1')).toBeNull();
  });

  it('deleteChapter возвращает false без вызова API, если bookId не задан', async () => {
    const cancelChapterMock = vi.fn();
    setup([], [], undefined, undefined, cancelChapterMock, null);

    let result = true;
    await act(async () => {
      result = (await mutations?.deleteChapter('c-1')) ?? true;
    });

    expect(result).toBe(false);
    expect(cancelChapterMock).not.toHaveBeenCalled();
    expect(deleteChapterMock).not.toHaveBeenCalled();
  });

  it('B-61: немедленная перезагрузка до ответа DELETE не возвращает удалённую главу', async () => {
    const c1: ChapterMeta = {
      id: 'c-1', book_id: 'book-1', user_id: 'user-1', title: 'Глава 1', position: 0,
      words: 100, status: 'draft', synopsis: '', created_at: '2026-01-01', updated_at: '2026-01-01',
    };
    const c2: ChapterMeta = {
      id: 'c-2', book_id: 'book-1', user_id: 'user-1', title: 'Глава 2', position: 1,
      words: 200, status: 'draft', synopsis: '', created_at: '2026-01-02', updated_at: '2026-01-02',
    };
    await ensureOfflineStoreOwner('user-1');
    localStorage.setItem('lastChapter_book-1', 'c-1');
    setup([c1, c2]);
    queryClient.setQueryData(QUERY_KEYS.chapterContent('c-1'), { id: 'c-1', content: '<p>Текст 1</p>' });
    // Имитируем медленный ответ сервера: страница закрывается до завершения запроса.
    deleteChapterMock.mockImplementationOnce(() => new Promise<void>(() => {}));

    act(() => { void mutations!.deleteChapter('c-1'); });

    // Синхронно, до любого await, намерение удалить уже лежит в localStorage, а lastChapter не тронут до ответа.
    expect(localStorage.getItem('as-draft:delete:chapter:c-1')).not.toBeNull();
    expect(localStorage.getItem('lastChapter_book-1')).toBe('c-1');

    // Новый запуск после перезагрузки: сервер всё ещё отдаёт c-1, потому что DELETE не ушёл.
    listChaptersMetaMock.mockResolvedValueOnce([c1, c2]);
    resetOfflineStoreLaunchForTest();
    await ensureOfflineStoreOwner('user-1');

    const outbox = await listOutboxItems('book-1');
    expect(outbox).toEqual([expect.objectContaining({
      kind: 'chapter_delete',
      entityId: 'c-1',
      seen: ['<p>Текст 1</p>'],
    })]);
    expect((await fetchChapterList('book-1')).map((c) => c.id)).toEqual(['c-2']);
  });

  it('B-61: после обычного удаления или настоящей ошибки сервера синхронная запись удаляется', async () => {
    const c1: ChapterMeta = {
      id: 'c-1', book_id: 'book-1', user_id: 'user-1', title: 'Глава 1', position: 0,
      words: 100, status: 'draft', synopsis: '', created_at: '2026-01-01', updated_at: '2026-01-01',
    };
    setup([c1]);
    deleteChapterMock.mockResolvedValueOnce(undefined);
    await act(async () => { await mutations!.deleteChapter('c-1'); });
    expect(localStorage.getItem('as-draft:delete:chapter:c-1')).toBeNull();

    localStorage.setItem('lastChapter_book-1', 'c-1');
    setup([c1]);
    deleteChapterMock.mockRejectedValueOnce(new Error('Нет прав'));
    await act(async () => { await mutations!.deleteChapter('c-1'); });
    expect(localStorage.getItem('as-draft:delete:chapter:c-1')).toBeNull();
    expect(localStorage.getItem('lastChapter_book-1')).toBe('c-1');
  });

  it('B-61: обрыв сети во время удаления не откатывает главу и ставит удаление в очередь', async () => {
    const c1: ChapterMeta = {
      id: 'c-1', book_id: 'book-1', user_id: 'user-1', title: 'Глава 1', position: 0,
      words: 100, status: 'draft', synopsis: '', created_at: '2026-01-01', updated_at: '2026-01-01',
    };
    setup([c1]);
    deleteChapterMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    let ok = false;
    await act(async () => { ok = await mutations!.deleteChapter('c-1'); });

    expect(ok).toBe(true);
    expect(setErrorMock).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('book-1'))).toEqual([]);
    expect((await listOutboxItems('book-1')).map((i) => i.kind)).toEqual(['chapter_delete']);
  });

  it.each([
    ['нативный AbortError', Object.assign(new Error('Aborted'), { name: 'AbortError' })],
    ['PostgREST AbortError', { message: 'AbortError: The user aborted a request.', details: '', hint: '', code: '' }],
    ['DbError AbortError', new DbError('AbortError: signal is aborted without reason', '', 'chapters')],
  ])('B-61: %s во время удаления ставит удаление в очередь', async (_label, abortErr) => {
    const c1: ChapterMeta = {
      id: 'c-1', book_id: 'book-1', user_id: 'user-1', title: 'Глава 1', position: 0,
      words: 100, status: 'draft', synopsis: '', created_at: '2026-01-01', updated_at: '2026-01-01',
    };
    setup([c1]);
    deleteChapterMock.mockRejectedValueOnce(abortErr);

    let ok = false;
    await act(async () => { ok = await mutations!.deleteChapter('c-1'); });

    expect(ok).toBe(true);
    expect(setErrorMock).not.toHaveBeenCalled();
    expect((await listOutboxItems('book-1')).map((i) => i.kind)).toEqual(['chapter_delete']);
  });

  it('сбой сервера при создании главы: Supabase отдаёт обычный объект, а не Error — автор видит, что главы нет', async () => {
    setup([]);
    createChapterMock.mockRejectedValueOnce({ code: 'XX000', message: 'internal error', details: null, hint: null });
    await act(async () => { await mutations!.createChapter(false); });
    expect(setErrorMock).toHaveBeenLastCalledWith('Глава не создана. Попробуйте ещё раз.');

    createChapterMock.mockRejectedValueOnce({ code: 'P0001', message: 'plan_limit', details: null, hint: null });
    await act(async () => { await mutations!.createChapter(false); });
    expect(setErrorMock).toHaveBeenLastCalledWith(expect.stringContaining('лимит бесплатного тарифа'));
  });

  it('B-61: ошибка сервера (42501) и конфликт после отменённого beforeunload НЕ проглатываются', async () => {
    listenForPreloadError();
    window.dispatchEvent(new Event('beforeunload'));
    const c1: ChapterMeta = {
      id: 'c-1', book_id: 'book-1', user_id: 'user-1', title: 'Глава 1', position: 0,
      words: 100, status: 'draft', synopsis: '', created_at: '2026-01-01', updated_at: '2026-01-01',
    };

    setup([c1]);
    deleteChapterMock.mockRejectedValueOnce(new DbError('new row violates row-level security policy', '42501', 'chapters'));
    let ok = true;
    await act(async () => { ok = await mutations!.deleteChapter('c-1'); });
    expect(ok).toBe(false);
    expect(setErrorMock).toHaveBeenCalledWith(expect.stringContaining('Нет доступа к этим данным'));
    expect(await listOutboxItems('book-1')).toEqual([]);
    expect(localStorage.getItem('as-draft:delete:chapter:c-1')).toBeNull();

    setup([c1]);
    deleteChapterMock.mockRejectedValueOnce(new Error('Главу меняют прямо сейчас. Повторите удаление чуть позже.'));
    await act(async () => { ok = await mutations!.deleteChapter('c-1'); });
    expect(ok).toBe(false);
    expect(setErrorMock).toHaveBeenCalledWith('Главу меняют прямо сейчас. Повторите удаление чуть позже.');
    expect(await listOutboxItems('book-1')).toEqual([]);
    expect(localStorage.getItem('as-draft:delete:chapter:c-1')).toBeNull();
  });

  it('B-61: ensureOfflineStoreOwner (TOKEN_REFRESHED) во время активного удаления не угоняет его в outbox и сохраняет seen', async () => {
    const c1: ChapterMeta = {
      id: 'c-1', book_id: 'book-1', user_id: 'user-1', title: 'Глава 1', position: 0,
      words: 100, status: 'draft', synopsis: '', created_at: '2026-01-01', updated_at: '2026-01-01',
    };
    await ensureOfflineStoreOwner('user-1');
    await putCachedChapterContent({
      id: 'c-1', bookId: 'book-1', content: '<p>Текст из кэша</p>', updatedAt: 'v1', cachedAt: 1,
    });
    setup([c1]);

    let rejectDelete!: (err: unknown) => void;
    deleteChapterMock.mockImplementationOnce(
      () => new Promise<void>((_resolve, reject) => { rejectDelete = reject; }),
    );

    let pending!: Promise<boolean>;
    act(() => { pending = mutations!.deleteChapter('c-1'); });
    // TOKEN_REFRESHED / getSession во время полёта deleteChapter.
    await ensureOfflineStoreOwner('user-1');
    await vi.waitFor(() => expect(deleteChapterMock).toHaveBeenCalled());

    // Защита чужого текста (seen) передалась в deleteChapterKeeping, а в outbox ничего не угнали.
    expect(deleteChapterMock).toHaveBeenCalledWith('c-1', expect.objectContaining({ seen: ['<p>Текст из кэша</p>'] }));
    expect(await listOutboxItems('book-1')).toEqual([]);

    // Если сервер отвечает ошибкой RLS — глава откатывается, а outbox остаётся пустым.
    let ok = true;
    await act(async () => {
      rejectDelete(new DbError('permission denied', '42501', 'chapters'));
      ok = await pending;
    });
    expect(ok).toBe(false);
    expect(await listOutboxItems('book-1')).toEqual([]);
    expect(localStorage.getItem('as-draft:delete:chapter:c-1')).toBeNull();
  });

  it('B-61: синхронно записанное удаление скрывает главу в useChapters и после завершения эффекта useOutboxBookItems, а forgetKeptDelete возвращает её', async () => {
    const c1: ChapterMeta = {
      id: 'c-1', book_id: 'book-1', user_id: 'user-1', title: 'Глава 1', position: 0,
      words: 100, status: 'draft', synopsis: '', created_at: '2026-01-01', updated_at: '2026-01-01',
    };
    const c2: ChapterMeta = {
      id: 'c-2', book_id: 'book-1', user_id: 'user-1', title: 'Глава 2', position: 1,
      words: 200, status: 'draft', synopsis: '', created_at: '2026-01-02', updated_at: '2026-01-02',
    };
    keepDeleteForNextLaunch({
      id: offlineChapters.key('c-1'),
      kind: 'chapter_delete',
      entityId: 'c-1',
      bookId: 'book-1',
      queuedAt: 1,
    });
    // Даже до ensureOfflineStoreOwner / переноса в outbox fetchChapterList и useChapters скрывают c-1.
    listChaptersMetaMock.mockResolvedValueOnce([c1, c2]);
    expect((await fetchChapterList('book-1')).map((c) => c.id)).toEqual(['c-2']);

    queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('book-1'), [c1, c2]);
    let firstRenderIds: string[] | undefined;
    let latestIds: string[] | undefined;
    function Probe() {
      const { data } = useChapters('book-1');
      if (firstRenderIds === undefined && data) firstRenderIds = data.map((c) => c.id);
      latestIds = data?.map((c) => c.id);
      return null;
    }
    await act(async () => {
      root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Probe)));
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(firstRenderIds).toEqual(['c-2']);
    // И ПОСЛЕ завершения эффекта useOutboxBookItems c-1 остаётся скрытой (не перетирается пустым listOutboxItems).
    expect(latestIds).toEqual(['c-2']);

    // После отката (forgetKeptDelete) c-1 сразу возвращается в UI.
    await act(async () => {
      forgetKeptDelete('chapter_delete', 'c-1');
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(latestIds).toEqual(['c-1', 'c-2']);
  });

  it('B-61: useNotes и useDraftScenes скрывают синхронно удалённые записи и после эффекта useOutboxBookItems', async () => {
    const notesData = [
      { id: 'n-1', book_id: 'book-1', user_id: 'user-1', kind: 'idea', text: 'A', position: 0, custom_label: null, custom_color: null, chapter_id: null, created_at: '2026-01-01' },
      { id: 'n-2', book_id: 'book-1', user_id: 'user-1', kind: 'idea', text: 'B', position: 1, custom_label: null, custom_color: null, chapter_id: null, created_at: '2026-01-02' },
    ];
    const draftsData = [
      { id: 'd-1', book_id: 'book-1', user_id: 'user-1', title: 'S1', content: '', words: 0, position: 0, created_at: '2026-01-01', updated_at: '2026-01-01' },
      { id: 'd-2', book_id: 'book-1', user_id: 'user-1', title: 'S2', content: '', words: 0, position: 1, created_at: '2026-01-02', updated_at: '2026-01-02' },
    ];
    fetchNotesMock.mockResolvedValueOnce(notesData);
    listDraftScenesMock.mockResolvedValueOnce(draftsData);
    queryClient.setQueryData(QUERY_KEYS.notes('book-1'), notesData);
    queryClient.setQueryData(QUERY_KEYS.draftScenes('book-1'), draftsData);
    keepDeleteForNextLaunch({ id: offlineNotes.key('n-1'), kind: 'note_delete', entityId: 'n-1', bookId: 'book-1', queuedAt: 1 });
    keepDeleteForNextLaunch({ id: offlineDrafts.key('d-1'), kind: 'draft_delete', entityId: 'd-1', bookId: 'book-1', queuedAt: 1 });

    let noteIds: string[] | undefined;
    let draftIds: string[] | undefined;
    function Probe() {
      const notes = useNotes('book-1');
      const drafts = useDraftScenes('book-1');
      noteIds = notes.data?.map((n) => n.id);
      draftIds = drafts.data?.map((d) => d.id);
      return null;
    }
    await act(async () => {
      root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Probe)));
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(noteIds).toEqual(['n-2']);
    expect(draftIds).toEqual(['d-2']);
  });

  it('B-61: pagehide считает транспортный обрыв прерванным, но не серверный код и не конфликт; pageshow сбрасывает флаг', () => {
    const transportErr = { message: 'The operation was cancelled', code: '' };
    const rlsErr = new DbError('permission denied', '42501', 'chapters');
    const conflictErr = new Error('Главу меняют прямо сейчас. Повторите удаление чуть позже.');

    expect(isRequestAborted(transportErr)).toBe(false);
    window.dispatchEvent(new Event('pagehide'));
    try {
      expect(isRequestAborted(transportErr)).toBe(true);
      expect(isRequestAborted(rlsErr)).toBe(false);
      expect(isRequestAborted(conflictErr)).toBe(false);
    } finally {
      window.dispatchEvent(new Event('pageshow'));
    }
    expect(isRequestAborted(transportErr)).toBe(false);
  });
});
