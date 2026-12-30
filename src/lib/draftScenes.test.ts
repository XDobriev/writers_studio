import { describe, it, expect, vi, beforeEach } from 'vitest';

const {
  mockRepoList,
  mockRepoCreate,
  mockRepoUpdate,
  mockRepoDelete,
  mockGetChapterContent,
  mockRpc,
  mockSceneDelete,
  mockServerScene,
} = vi.hoisted(() => ({
  mockServerScene: vi.fn(async () => ({ data: { content: '', updated_at: 'v1' } as object, error: null })),
  mockRepoList: vi.fn(),
  mockRepoCreate: vi.fn(),
  mockRepoUpdate: vi.fn(),
  mockRepoDelete: vi.fn(),
  mockGetChapterContent: vi.fn(),
  mockRpc: vi.fn(),
  mockSceneDelete: vi.fn(),
}));

vi.mock('./repository', () => ({
  createRepository: () => ({
    list: mockRepoList,
    create: mockRepoCreate,
    update: mockRepoUpdate,
    delete: mockRepoDelete,
  }),
}));

// Сцену на сервере после переноса никто не менял: копия не нужна.
vi.mock('./supabase', () => ({
  supabase: {
    rpc: (name: string, args: object) => ({ maybeSingle: () => mockRpc(name, args) }),
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mockServerScene }) }),
      delete: () => ({
        eq: (_col: string, id: string) => ({
          eq: () => ({ select: async () => { mockSceneDelete(id); return { data: [{ id }], error: null }; } }),
        }),
      }),
    }),
  },
}));

vi.mock('./chapters', async () => {
  const actual = await vi.importActual<typeof import('./chapters')>('./chapters');
  return {
    ...actual,
    getChapterContent: mockGetChapterContent,
  };
});

import {
  listDraftScenes,
  createDraftScene,
  updateDraftScene,
  deleteDraftScene,
  mergeSceneIntoChapterContent,
  resolveConvertPosition,
  buildChaptersAfterInsert,
  convertDraftSceneToChapter,
  insertDraftSceneIntoChapter,
  isDefaultDraftSceneTitle,
  resolveConvertedChapterTitle,
  preserveForeignScene,
  rescueDeletedScene,
  type DraftScene,
} from './draftScenes';
import { clearOfflineStore, listOfflineConflicts } from './offlineStore';
import type { ChapterMeta } from './chapters';

function makeChapterMeta(id: string, position: number, title = `Глава ${position + 1}`): ChapterMeta {
  return {
    id,
    book_id: 'book-1',
    user_id: 'user-1',
    title,
    position,
    synopsis: '',
    words: 100,
    status: 'draft',
    created_at: '2026-11-06T00:00:00Z',
    updated_at: '2026-11-06T00:00:00Z',
  };
}

function makeDraftScene(overrides: Partial<DraftScene> = {}): DraftScene {
  return {
    id: 'draft-1',
    book_id: 'book-1',
    user_id: 'user-1',
    title: 'Ночной разговор на мосту',
    content: '<p>Туман поднимался над рекой.</p><p>Шаги затихли вдали.</p>',
    words: 7,
    position: 0,
    created_at: '2026-11-06T00:00:00Z',
    updated_at: '2026-11-06T00:00:00Z',
    ...overrides,
  };
}

describe('draftScenes repository CRUD', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('listDraftScenes вызывает repo.list по bookId', async () => {
    const scenes = [makeDraftScene()];
    mockRepoList.mockResolvedValueOnce(scenes);

    const res = await listDraftScenes('book-1');
    expect(mockRepoList).toHaveBeenCalledWith('book-1');
    expect(res).toEqual(scenes);
  });

  it('createDraftScene автоматически считает слова и ставит дефолты', async () => {
    const created = makeDraftScene({ title: 'Сцена у костра', content: '<p>Три слова тут</p>', words: 3, position: 2 });
    mockRepoCreate.mockResolvedValueOnce(created);

    const res = await createDraftScene('book-1', 'user-1', {
      title: 'Сцена у костра',
      content: '<p>Три слова тут</p>',
      position: 2,
    });

    expect(mockRepoCreate).toHaveBeenCalledWith('book-1', 'user-1', {
      title: 'Сцена у костра',
      content: '<p>Три слова тут</p>',
      words: 3,
      position: 2,
    });
    expect(res).toEqual(created);
  });

  it('updateDraftScene пересчитывает слова при передаче content без words', async () => {
    const updated = makeDraftScene({ content: '<p>Один два три четыре</p>', words: 4 });
    mockRepoUpdate.mockResolvedValueOnce(updated);

    await updateDraftScene('draft-1', { content: '<p>Один два три четыре</p>' });
    expect(mockRepoUpdate).toHaveBeenCalledWith('draft-1', {
      content: '<p>Один два три четыре</p>',
      words: 4,
    });
  });

  it('updateDraftScene не трогает words при обновлении только title', async () => {
    const updated = makeDraftScene({ title: 'Новое название' });
    mockRepoUpdate.mockResolvedValueOnce(updated);

    await updateDraftScene('draft-1', { title: 'Новое название' });
    expect(mockRepoUpdate).toHaveBeenCalledWith('draft-1', { title: 'Новое название' });
  });

  it('deleteDraftScene удаляет черновик по id', async () => {
    mockRepoDelete.mockResolvedValueOnce(undefined);
    await deleteDraftScene('draft-1');
    expect(mockRepoDelete).toHaveBeenCalledWith('draft-1');
  });
});

describe('isDefaultDraftSceneTitle & resolveConvertedChapterTitle', () => {
  it('распознает дефолтные и технические названия черновиков', () => {
    expect(isDefaultDraftSceneTitle('')).toBe(true);
    expect(isDefaultDraftSceneTitle('   ')).toBe(true);
    expect(isDefaultDraftSceneTitle(null)).toBe(true);
    expect(isDefaultDraftSceneTitle(undefined)).toBe(true);
    expect(isDefaultDraftSceneTitle('Сцена')).toBe(true);
    expect(isDefaultDraftSceneTitle('Сцена 1')).toBe(true);
    expect(isDefaultDraftSceneTitle('Сцена 1.')).toBe(true);
    expect(isDefaultDraftSceneTitle('Сцена № 1')).toBe(true);
    expect(isDefaultDraftSceneTitle('Сцена №2')).toBe(true);
    expect(isDefaultDraftSceneTitle('Сцена #3')).toBe(true);
    expect(isDefaultDraftSceneTitle('Сцена - 4')).toBe(true);
    expect(isDefaultDraftSceneTitle('Сцена (5)')).toBe(true);
    expect(isDefaultDraftSceneTitle('сцена 42')).toBe(true);
    expect(isDefaultDraftSceneTitle('Черновик')).toBe(true);
    expect(isDefaultDraftSceneTitle('Черновик 3')).toBe(true);
    expect(isDefaultDraftSceneTitle('Черновик (2)')).toBe(true);
    expect(isDefaultDraftSceneTitle('Scene')).toBe(true);
    expect(isDefaultDraftSceneTitle('Scene 2')).toBe(true);
    expect(isDefaultDraftSceneTitle('Draft')).toBe(true);
    expect(isDefaultDraftSceneTitle('Draft 5')).toBe(true);
    expect(isDefaultDraftSceneTitle('Глава')).toBe(true);
    expect(isDefaultDraftSceneTitle('Глава 1')).toBe(true);
    expect(isDefaultDraftSceneTitle('Chapter 1')).toBe(true);
    expect(isDefaultDraftSceneTitle('Без названия')).toBe(true);
    expect(isDefaultDraftSceneTitle('Untitled')).toBe(true);

    // Авторские названия не считаются дефолтными
    expect(isDefaultDraftSceneTitle('Ночной разговор на мосту')).toBe(false);
    expect(isDefaultDraftSceneTitle('Ночной побег')).toBe(false);
    expect(isDefaultDraftSceneTitle('Глава 1. Пробуждение')).toBe(false);
    expect(isDefaultDraftSceneTitle('Сцена 1: Погоня')).toBe(false);
    expect(isDefaultDraftSceneTitle('Пролог')).toBe(false);
  });

  it('вычисляет заголовок «Глава 1» для пустой книги при дефолтном названии сцены', () => {
    expect(resolveConvertedChapterTitle('Сцена 1', [], 0)).toBe('Глава 1');
    expect(resolveConvertedChapterTitle('Черновик', [], 0)).toBe('Глава 1');
    expect(resolveConvertedChapterTitle('', [], 0)).toBe('Глава 1');
  });

  it('вычисляет правильный номер «Глава N» на основе существующих регулярных глав', () => {
    const chapters = [
      makeChapterMeta('c1', 0, 'Глава 1'),
      makeChapterMeta('c2', 1, 'Глава 2'),
    ];
    // В конец:
    expect(resolveConvertedChapterTitle('Сцена 1', chapters, 2)).toBe('Глава 3');
    // В начало:
    expect(resolveConvertedChapterTitle('Сцена 1', chapters, 0)).toBe('Глава 1');
    // Между 1 и 2:
    expect(resolveConvertedChapterTitle('Сцена 1', chapters, 1)).toBe('Глава 2');
  });

  it('игнорирует служебные главы (Пролог) при подсчете номера обычной главы', () => {
    const chaptersWithPrologue = [
      makeChapterMeta('c0', 0, 'Пролог'),
      makeChapterMeta('c1', 1, 'Глава 1'),
    ];
    // После Пролога, но до Главы 1 (insertIndex = 1):
    expect(resolveConvertedChapterTitle('Сцена 1', chaptersWithPrologue, 1)).toBe('Глава 1');
    // В конец:
    expect(resolveConvertedChapterTitle('Сцена 2', chaptersWithPrologue, 2)).toBe('Глава 2');
  });

  it('сохраняет авторское творческое название сцены без изменений', () => {
    const chapters = [makeChapterMeta('c1', 0, 'Глава 1')];
    expect(resolveConvertedChapterTitle('Ночной побег', chapters, 1)).toBe('Ночной побег');
    expect(resolveConvertedChapterTitle('Глава 2. Тени прошлого', chapters, 1)).toBe('Глава 2. Тени прошлого');
  });
});

describe('resolveConvertPosition & buildChaptersAfterInsert', () => {
  const chapters = [
    makeChapterMeta('c1', 0, 'Глава 1'),
    makeChapterMeta('c2', 1, 'Глава 2'),
    makeChapterMeta('c3', 2, 'Глава 3'),
  ];

  it('вычисляет индекс для start, end и after', () => {
    expect(resolveConvertPosition(chapters, { mode: 'start' })).toBe(0);
    expect(resolveConvertPosition(chapters, { mode: 'end' })).toBe(3);
    expect(resolveConvertPosition(chapters, { mode: 'after', afterChapterId: 'c1' })).toBe(1);
    expect(resolveConvertPosition(chapters, { mode: 'after', afterChapterId: 'c2' })).toBe(2);
    expect(resolveConvertPosition(chapters, { mode: 'after', afterChapterId: 'c3' })).toBe(3);
    expect(resolveConvertPosition(chapters, { mode: 'after', afterChapterId: 'missing' })).toBe(3);
    expect(resolveConvertPosition([], { mode: 'start' })).toBe(0);
  });

  it('вставка в конец не требует reorder существующих глав с правильными позициями', () => {
    const createdMeta = makeChapterMeta('c4', 3, 'Глава 4');
    const { nextChapters, reorderUpdates } = buildChaptersAfterInsert(chapters, createdMeta, 3);
    expect(nextChapters.map((c) => c.id)).toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(nextChapters.map((c) => c.position)).toEqual([0, 1, 2, 3]);
    expect(reorderUpdates).toEqual([]);
  });

  it('вставка в начало сдвигает позиции всех существующих глав', () => {
    const createdMeta = makeChapterMeta('c0', 0, 'Пролог');
    const { nextChapters, reorderUpdates } = buildChaptersAfterInsert(chapters, createdMeta, 0);
    expect(nextChapters.map((c) => c.id)).toEqual(['c0', 'c1', 'c2', 'c3']);
    expect(nextChapters.map((c) => c.position)).toEqual([0, 1, 2, 3]);
    expect(reorderUpdates).toEqual([
      { id: 'c1', position: 1 },
      { id: 'c2', position: 2 },
      { id: 'c3', position: 3 },
    ]);
  });

  it('вставка после первой главы сдвигает только последующие главы', () => {
    const createdMeta = makeChapterMeta('c-mid', 1, 'Вставная сцена');
    const { nextChapters, reorderUpdates } = buildChaptersAfterInsert(chapters, createdMeta, 1);
    expect(nextChapters.map((c) => c.id)).toEqual(['c1', 'c-mid', 'c2', 'c3']);
    expect(reorderUpdates).toEqual([
      { id: 'c2', position: 2 },
      { id: 'c3', position: 3 },
    ]);
  });
});

describe('mergeSceneIntoChapterContent', () => {
  it('дописывает сцену в конец существующей главы без потери HTML', () => {
    expect(
      mergeSceneIntoChapterContent('<p>Начало главы.</p>', '<p>Свободная сцена.</p>', 'end'),
    ).toBe('<p>Начало главы.</p><p>Свободная сцена.</p>');
  });

  it('вставляет сцену в начало существующей главы', () => {
    expect(
      mergeSceneIntoChapterContent('<p>Текст главы.</p>', '<p>Пролог сцены.</p>', 'start'),
    ).toBe('<p>Пролог сцены.</p><p>Текст главы.</p>');
  });

  it('не плодит пустые абзацы, если глава была пустой', () => {
    expect(mergeSceneIntoChapterContent('', '<p>Сцена.</p>', 'end')).toBe('<p>Сцена.</p>');
    expect(mergeSceneIntoChapterContent('<p></p>', '<p>Сцена.</p>', 'start')).toBe('<p>Сцена.</p>');
    expect(mergeSceneIntoChapterContent('<p>   </p>', '<p>Сцена.</p>', 'end')).toBe('<p>Сцена.</p>');
  });

  it('возвращает исходный текст главы, если сцена пустая', () => {
    expect(mergeSceneIntoChapterContent('<p>Глава.</p>', '', 'end')).toBe('<p>Глава.</p>');
    expect(mergeSceneIntoChapterContent('<p>Глава.</p>', '<p></p>', 'start')).toBe('<p>Глава.</p>');
  });

  it('разделяет plain-text строки двойным переводом строки', () => {
    expect(mergeSceneIntoChapterContent('Первый абзац', 'Второй абзац', 'end')).toBe(
      'Первый абзац\n\nВторой абзац',
    );
  });
});

describe('convertDraftSceneToChapter', () => {
  const existing = [
    makeChapterMeta('c1', 0, 'Глава 1'),
    makeChapterMeta('c2', 1, 'Глава 2'),
  ];
  // Ответ convert_draft_scene: глава с тем, что прислал клиент, и текстом сцены.
  const server = (scene: DraftScene) => mockRpc.mockImplementationOnce(async (_name: string, args: Record<string, never>) => ({
    data: {
      ...makeChapterMeta(args.p_chapter_id, args.p_position, args.p_title),
      content: scene.content, words: args.p_words, updated_at: 'с сервера',
    },
    error: null,
  }));
  const sent = () => mockRpc.mock.lastCall as [string, Record<string, unknown>];
  const shape = (list: ChapterMeta[]) => list.map((c) => ({ id: c.id, title: c.title, position: c.position }));

  beforeEach(() => { vi.resetAllMocks(); });

  it('превращает черновик в главу в конце книги одним запросом', async () => {
    const scene = makeDraftScene();
    server(scene);

    const result = await convertDraftSceneToChapter(scene, existing, { mode: 'end' });

    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual(['convert_draft_scene', {
      p_scene_id: 'draft-1',
      p_scene_updated_at: scene.updated_at,
      p_chapter_id: result.chapter.id,
      p_title: 'Ночной разговор на мосту',
      p_words: 7,
      p_position: 2,
      p_positions: [],
      p_titles: [],
    }]);
    expect(mockSceneDelete).not.toHaveBeenCalled(); // сцену удаляет сама функция базы
    expect(result.chapter.content).toBe(scene.content);
    expect(result.nextChapters.map((c) => c.id)).toEqual(['c1', 'c2', result.chapter.id]);
    expect(result.nextChapters[2].updated_at).toBe('с сервера');
    expect(result.nextChapters[2]).not.toHaveProperty('content');
  });

  it.each(['   ', 'Сцена 1'])('название «%s» даёт «Глава 2» после первой и сдвигает следующие', async (title) => {
    const scene = makeDraftScene({ title });
    server(scene);

    const result = await convertDraftSceneToChapter(scene, existing, { mode: 'after', afterChapterId: 'c1' });

    expect(sent()[1]).toMatchObject({
      p_title: 'Глава 2',
      p_position: 1,
      p_positions: [{ id: 'c2', position: 2 }],
      p_titles: [{ id: 'c2', from: 'Глава 2', title: 'Глава 3' }],
    });
    expect(result.chapter.title).toBe('Глава 2');
    expect(shape(result.nextChapters)).toEqual([
      { id: 'c1', title: 'Глава 1', position: 0 },
      { id: result.chapter.id, title: 'Глава 2', position: 1 },
      { id: 'c2', title: 'Глава 3', position: 2 },
    ]);
  });

  it('несколько дефолтных черновиков подряд становятся «Глава 1», «Глава 2», «Глава 3»', async () => {
    let chapters: ChapterMeta[] = [];
    for (const [i, title] of ['Сцена 1', 'Сцена 2', 'Сцена'].entries()) {
      const scene = makeDraftScene({ id: `draft-${i}`, title });
      server(scene);
      ({ nextChapters: chapters } = await convertDraftSceneToChapter(scene, chapters, { mode: 'end' }));
      expect(sent()[1]).toMatchObject({ p_title: `Глава ${i + 1}`, p_position: i });
    }
    expect(chapters.map((c) => c.title)).toEqual(['Глава 1', 'Глава 2', 'Глава 3']);
  });

  it('нумерованная глава в начало сдвигает нумерацию остальных', async () => {
    const scene = makeDraftScene({ title: 'Глава 1. Новое начало' });
    server(scene);

    const result = await convertDraftSceneToChapter(scene, existing, { mode: 'start' });

    expect(sent()[1]).toMatchObject({
      p_positions: [{ id: 'c1', position: 1 }, { id: 'c2', position: 2 }],
      p_titles: [{ id: 'c1', from: 'Глава 1', title: 'Глава 2' }, { id: 'c2', from: 'Глава 2', title: 'Глава 3' }],
    });
    expect(shape(result.nextChapters)).toEqual([
      { id: result.chapter.id, title: 'Глава 1. Новое начало', position: 0 },
      { id: 'c1', title: 'Глава 2', position: 1 },
      { id: 'c2', title: 'Глава 3', position: 2 },
    ]);
  });

  it('ошибка сервера доходит до вызывающего', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: new Error('DB failure') });
    await expect(convertDraftSceneToChapter(makeDraftScene(), existing, { mode: 'end' })).rejects.toThrow('DB failure');
  });

  it('сцену всё время меняют: после трёх попыток отказ, а не бесконечный повтор', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null });
    mockServerScene.mockResolvedValue({ data: makeDraftScene({ updated_at: 'новее' }), error: null });
    await expect(convertDraftSceneToChapter(makeDraftScene(), existing, { mode: 'end' })).rejects.toThrow('меняют прямо сейчас');
    expect(mockRpc).toHaveBeenCalledTimes(3);
  });
});

describe('insertDraftSceneIntoChapter', () => {
  const scene = makeDraftScene({ content: '<p>Дополнительная сцена из четырёх слов</p>' });
  beforeEach(() => {
    vi.resetAllMocks();
    mockGetChapterContent.mockResolvedValue({ id: 'c1', content: '<p>Исходный текст главы</p>', updated_at: 'v7' });
  });

  it.each([
    ['end', '<p>Исходный текст главы</p><p>Дополнительная сцена из четырёх слов</p>'],
    ['start', '<p>Дополнительная сцена из четырёх слов</p><p>Исходный текст главы</p>'],
  ] as const)('вставка в %s: текст, слова и проверенные версии уходят одним запросом', async (position, content) => {
    const updated = { ...makeChapterMeta('c1', 0), content, words: 8 };
    mockRpc.mockResolvedValueOnce({ data: updated, error: null });

    expect(await insertDraftSceneIntoChapter(scene, 'c1', position)).toEqual(updated);
    expect(mockRpc).toHaveBeenCalledExactlyOnceWith('insert_draft_scene', {
      p_scene_id: 'draft-1',
      p_scene_updated_at: scene.updated_at,
      p_chapter_id: 'c1',
      p_chapter_updated_at: 'v7',
      p_content: content,
      p_words: 8,
    });
    expect(mockSceneDelete).not.toHaveBeenCalled();
  });

  it('ошибка сервера доходит до вызывающего', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: new Error('Network error') });
    await expect(insertDraftSceneIntoChapter(scene, 'c1', 'end')).rejects.toThrow('Network error');
  });
});

describe('выход из аккаунта, пока создаётся копия сцены', () => {
  const scene = {
    id: 's1', book_id: 'b1', user_id: 'u1', title: 'Сцена', content: '<p>чужое</p>',
    position: 0, words: 1, created_at: '', updated_at: 'v1',
  } as DraftScene;

  it.each([
    ['копия чужого текста', () => preserveForeignScene(scene, 'u1')],
    ['спасение удалённой сцены', () => rescueDeletedScene(scene, 'u1')],
    ['удаление с копией', () => {
      mockServerScene.mockResolvedValueOnce({ data: scene, error: null });
      return deleteDraftScene('s1', { seen: [], userId: 'u1' });
    }],
  ])('%s не пишет журнал конфликтов на устройство', async (_name, start) => {
    await clearOfflineStore();
    mockRepoList.mockReset().mockResolvedValue([]);
    let release!: () => void;
    mockRepoCreate.mockReset().mockImplementationOnce(
      () => new Promise((ok) => { release = () => ok({ ...scene, id: 'copy' }); }),
    );

    const running = start();
    await vi.waitFor(() => expect(mockRepoCreate).toHaveBeenCalled());
    await clearOfflineStore();
    release();
    await running;

    expect(await listOfflineConflicts('b1')).toEqual([]);
  });
});
