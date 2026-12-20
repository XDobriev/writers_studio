// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChapterMeta } from './chapters';
import type { DraftScene } from './draftScenes';
import { QUERY_KEYS, fetchChapterList, useChapters } from './queries';
import { clearOfflineStore, ensureOfflineStoreOwner, keepDeleteForNextLaunch, listOutboxItems } from './offlineStore';
import { offlineChapters } from './offlineEntities';

const createChapterMock = vi.fn();
const listChaptersMetaMock = vi.fn();
const deleteChapterMock = vi.fn();
const renumberChaptersMock = vi.fn();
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

vi.mock('./draftScenes', () => ({
  createDraftScene: (...args: unknown[]) => createDraftSceneMock(...args),
  deleteDraftScene: (...args: unknown[]) => deleteDraftSceneMock(...args),
  // Сверка текста перед удалением главы проверяется в draftSceneConflict.
  deleteChapterKeeping: (id: string) => deleteChapterMock(id),
  convertDraftSceneToChapter: (...args: unknown[]) => convertDraftSceneToChapterMock(...args),
  insertDraftSceneIntoChapter: (...args: unknown[]) => insertDraftSceneIntoChapterMock(...args),
  // Перечитывание сцены с сервера перед переносом проверяется в draftSceneConflict.
  readSceneForMove: (scene: unknown) => Promise.resolve(scene),
}));

import { useOutlineMutations } from './useOutlineMutations';

describe('useOutlineMutations chapter types & numbering', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  let queryClient: QueryClient;
  let mutations: ReturnType<typeof useOutlineMutations> | null = null;
  const navigateMock = vi.fn();
  const setErrorMock = vi.fn();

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
      mutations = useOutlineMutations({
        bookId: resolvedBookId,
        userId: 'user-1',
        chapters,
        draftScenes,
        navigate: navigateMock,
        setError: setErrorMock,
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
    expect(navigateMock).toHaveBeenCalledWith('/books/book-1/editor?chapter=c-1');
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
    ]);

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
    ]);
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
    expect(convertDraftSceneToChapterMock).toHaveBeenCalledWith(draft, existingChapters, { mode: 'end' }, expect.any(Function));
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
    expect(insertDraftSceneIntoChapterMock).toHaveBeenCalledWith(draft, 'c-1', 'end', expect.any(Function));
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
    expect(deleteChapterMock).toHaveBeenCalledExactlyOnceWith('c-1');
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

  it('B-61: AbortError во время удаления тоже ставит удаление в очередь, а не оставляет только в localStorage', async () => {
    const c1: ChapterMeta = {
      id: 'c-1', book_id: 'book-1', user_id: 'user-1', title: 'Глава 1', position: 0,
      words: 100, status: 'draft', synopsis: '', created_at: '2026-01-01', updated_at: '2026-01-01',
    };
    setup([c1]);
    const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    deleteChapterMock.mockRejectedValueOnce(abortErr);

    let ok = false;
    await act(async () => { ok = await mutations!.deleteChapter('c-1'); });

    expect(ok).toBe(true);
    expect(setErrorMock).not.toHaveBeenCalled();
    expect((await listOutboxItems('book-1')).map((i) => i.kind)).toEqual(['chapter_delete']);
  });

  it('B-61: синхронно записанное удаление скрывает главу в useChapters и fetchChapterList сразу до ответа IDB', async () => {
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
    // Даже до ensureOfflineStoreOwner / переноса в outbox fetchChapterList и первый рендер useChapters скрывают c-1.
    listChaptersMetaMock.mockResolvedValueOnce([c1, c2]);
    expect((await fetchChapterList('book-1')).map((c) => c.id)).toEqual(['c-2']);

    queryClient.setQueryData<ChapterMeta[]>(QUERY_KEYS.chapters('book-1'), [c1, c2]);
    let firstRenderIds: string[] | undefined;
    function Probe() {
      const { data } = useChapters('book-1');
      if (firstRenderIds === undefined && data) firstRenderIds = data.map((c) => c.id);
      return null;
    }
    await act(async () => {
      root!.render(createElement(QueryClientProvider, { client: queryClient }, createElement(Probe)));
      await Promise.resolve();
    });
    expect(firstRenderIds).toEqual(['c-2']);
  });
});
