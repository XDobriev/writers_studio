// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChapterMeta } from './chapters';
import type { DraftScene } from './draftScenes';

const listDeletedChapters = vi.hoisted(() => vi.fn(async () => [] as Array<{ id: string; chapterId: string; title: string; words: number; deletedAt: string }>));
vi.mock('./supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));
vi.mock('./deletedChapters', () => ({ listDeletedChapters }));

const autosave = {
  flush: vi.fn(() => Promise.resolve()),
  flushDraft: vi.fn(() => Promise.resolve()),
  scheduleDraft: vi.fn(),
  cancelDraft: vi.fn(),
  cancelChapter: vi.fn(),
  rebase: vi.fn(),
  hasUnsaved: vi.fn(() => false),
  schedule: vi.fn(),
  discard: vi.fn(() => Promise.resolve()),
  outboxRestored: true,
  saveState: 'saved',
  savedAt: new Date(1),
  draftSaveState: 'saving',
  draftSavedAt: new Date(2),
};
vi.mock('./useChapterAutosave', () => ({ useChapterAutosave: () => autosave }));

const sessionOpts: { onBeforeSwitch?: () => void; chapterId?: string | null } = {};
const onEdit = vi.fn();
vi.mock('./useChapterSession', () => ({
  useChapterSession: (_a: unknown, opts: typeof sessionOpts) => {
    Object.assign(sessionOpts, opts);
    return { content: '<p>t</p>', ready: true, onEdit, onSeed: vi.fn(), skipSwitchSnapshot: () => () => {} };
  },
}));

const structure = {
  createChapter: vi.fn(),
  createDraft: vi.fn(),
  deleteDraft: vi.fn(() => Promise.resolve(true)),
  deleteChapter: vi.fn(),
  convertDraftToChapter: vi.fn(),
  insertDraftToChapter: vi.fn(),
  patchChapter: vi.fn(() => Promise.resolve()),
  changeChapterType: vi.fn(() => Promise.resolve()),
};
const outlineOpts: { onRebaseChapter?: unknown; onCancelChapterSave?: unknown; onCancelDraftSave?: unknown } = {};
vi.mock('./useOutlineMutations', () => ({
  useOutlineMutations: (opts: typeof outlineOpts) => { Object.assign(outlineOpts, opts); return { ...structure, reportFailure: () => {} }; },
}));

import { useChapterWorkspace } from './useChapterWorkspace';
import { QUERY_KEYS } from './queries';

const ch = (id: string, position: number): ChapterMeta => ({
  id, book_id: 'b1', user_id: 'u1', title: id, position, synopsis: '', words: 1, status: 'draft',
  created_at: 'x', updated_at: 'x',
});
const draft = (id: string) => ({ id, book_id: 'b1' }) as DraftScene;

let root: Root;
let ws: ReturnType<typeof useChapterWorkspace>;
let search = '';
let qc: QueryClient;

function Probe({
  chapters, drafts, draftsLoaded, chaptersChecked = true,
}: { chapters: ChapterMeta[]; drafts: DraftScene[]; draftsLoaded: boolean; chaptersChecked?: boolean }) {
  search = useLocation().search;
  ws = useChapterWorkspace({
    bookId: 'b1', userId: 'u1', isPro: true, isOfflineSession: false,
    chapters, chaptersChecked, draftScenes: drafts, draftsLoaded, setError: vi.fn(), clearFailure: vi.fn(),
  });
  return null;
}

function mount(
  url: string,
  chapters = [ch('c1', 0), ch('c2', 1)],
  drafts: DraftScene[] = [],
  draftsLoaded = true,
  chaptersChecked = true,
) {
  qc.setQueryData(QUERY_KEYS.chapters('b1'), chapters);
  act(() => {
    root.render(createElement(QueryClientProvider, { client: qc },
      createElement(MemoryRouter, { initialEntries: [url] },
        createElement(Probe, { chapters, drafts, draftsLoaded, chaptersChecked }))));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  autosave.outboxRestored = true;
  localStorage.clear();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(document.createElement('div'));
});
afterEach(() => { act(() => root.unmount()); });

describe('useChapterWorkspace', () => {
  it('без chapter в URL открывает первую главу и запоминает её', () => {
    mount('/books/b1/editor');
    expect(new URLSearchParams(search).get('chapter')).toBe('c1');
    expect(localStorage.getItem('lastChapter_b1')).toBe('c1');
  });

  it('без chapter в URL возвращает в последнюю открытую главу', () => {
    localStorage.setItem('lastChapter_b1', 'c2');
    mount('/books/b1/editor');
    expect(new URLSearchParams(search).get('chapter')).toBe('c2');
    expect(ws.activeChapter?.id).toBe('c2');
  });

  it('глава, открытая по ссылке, становится последней открытой', () => {
    localStorage.setItem('lastChapter_b1', 'c1');
    mount('/books/b1/editor?chapter=c2');
    expect(localStorage.getItem('lastChapter_b1')).toBe('c2');
  });

  it('последней главы больше нет — открывает первую', () => {
    localStorage.setItem('lastChapter_b1', 'gone');
    mount('/books/b1/editor');
    expect(new URLSearchParams(search).get('chapter')).toBe('c1');
    expect(localStorage.getItem('lastChapter_b1')).toBe('c1');
  });

  it('несуществующая глава заменяется первой', () => {
    mount('/books/b1/editor?chapter=nope');
    expect(new URLSearchParams(search).get('chapter')).toBe('c1');
    expect(ws.activeChapter?.id).toBe('c1');
  });

  it('выбор главы: сбрасывает сцены, убирает draft из URL, пишет lastChapter', () => {
    mount('/books/b1/editor?chapter=c1');
    act(() => ws.chapterActions.onSelectChapter('c2'));
    expect(autosave.flushDraft).toHaveBeenCalled();
    expect(new URLSearchParams(search).get('chapter')).toBe('c2');
    expect(localStorage.getItem('lastChapter_b1')).toBe('c2');
  });

  it('выбор сцены: сбрасывает обе очереди, меняет chapter на draft', () => {
    mount('/books/b1/editor?chapter=c1', undefined, [draft('d1')]);
    act(() => ws.draftActions.onSelectDraft('d1'));
    expect(autosave.flush).toHaveBeenCalled();
    expect(autosave.flushDraft).toHaveBeenCalled();
    const p = new URLSearchParams(search);
    expect(p.get('draft')).toBe('d1');
    expect(p.get('chapter')).toBeNull();
    expect(ws.activeDraft?.id).toBe('d1');
    expect(ws.activeChapter).toBeNull();
  });

  it('перед восстановлением версии отдаёт окну то, чем вернуть выброшенную правку', async () => {
    const held = { seen: ['<p>a</p>'], resume: vi.fn() };
    autosave.discard.mockResolvedValueOnce(held as never);
    mount('/books/b1/editor?chapter=c2');
    await expect(ws.beforeRestore()).resolves.toBe(held);
    expect(autosave.discard).toHaveBeenCalledWith('c2');
  });

  it('сцена пропала: открывается первая глава', () => {
    mount('/books/b1/editor?draft=gone', undefined, []);
    const p = new URLSearchParams(search);
    expect(p.get('draft')).toBeNull();
    expect(p.get('chapter')).toBe('c1');
  });

  it('пока сцены не загружены, draft из URL не сбрасывается', () => {
    mount('/books/b1/editor?draft=d1', undefined, [], false);
    expect(new URLSearchParams(search).get('draft')).toBe('d1');
  });

  it('создание главы открывает её после сброса сцен', async () => {
    structure.createChapter.mockResolvedValue({ id: 'c9' });
    // Новая глава к этому моменту уже в кэше списка (её кладёт createChapter).
    mount('/books/b1/editor?chapter=c1', [ch('c1', 0), ch('c9', 1)]);
    await act(async () => { await ws.chapterActions.onCreateChapter(); });
    expect(structure.createChapter).toHaveBeenCalledWith(false);
    expect(new URLSearchParams(search).get('chapter')).toBe('c9');
  });

  it('создание сцены сбрасывает обе очереди и открывает сцену', async () => {
    structure.createDraft.mockResolvedValue({ id: 'd9' });
    mount('/books/b1/editor?chapter=c1', undefined, [draft('d9')]);
    await act(async () => { await ws.draftActions.onCreateDraft(); });
    expect(autosave.flush).toHaveBeenCalled();
    expect(new URLSearchParams(search).get('draft')).toBe('d9');
    expect(new URLSearchParams(search).get('chapter')).toBeNull();
  });

  it('удаление открытой сцены: следующая сцена, а если их нет — первая глава', async () => {
    mount('/books/b1/editor?draft=d1', undefined, [draft('d1'), draft('d2')]);
    await act(async () => { await ws.draftActions.onDeleteDraft('d1'); });
    expect(new URLSearchParams(search).get('draft')).toBe('d2');
    act(() => root.unmount());
    root = createRoot(document.createElement('div'));
    mount('/books/b1/editor?draft=d1', undefined, [draft('d1')]);
    await act(async () => { await ws.draftActions.onDeleteDraft('d1'); });
    const p = new URLSearchParams(search);
    expect(p.get('draft')).toBeNull();
    expect(p.get('chapter')).toBe('c1');
  });

  it('вставка сцены в главу открывает целевую главу', async () => {
    structure.insertDraftToChapter.mockResolvedValue({ id: 'c2' });
    mount('/books/b1/editor?draft=d1', undefined, [draft('d1')]);
    await act(async () => { await ws.draftActions.onInsertDraftIntoChapter('d1', 'c2', 'end'); });
    expect(autosave.flush).toHaveBeenCalled();
    const p = new URLSearchParams(search);
    expect(p.get('chapter')).toBe('c2');
    expect(p.get('draft')).toBeNull();
  });

  it.each([['end', ['вторая', 'третья'], 'первая вставка'], ['start', [], null]] as const)(
    'после вставки (%s) глава показывает вставленный текст, один раз',
    async (position, tail, shown) => {
      structure.insertDraftToChapter.mockResolvedValue({ id: 'c2' });
      const scrolled: (string | null)[] = [];
      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.textContent); };
      const sheet = document.createElement('div');
      sheet.className = 'ProseMirror';
      sheet.innerHTML = ['прежнее', 'первая вставка', ...tail].map((t) => `<p>${t}</p>`).join('');
      document.body.append(sheet);
      try {
        mount('/books/b1/editor?draft=d1', undefined, [{ ...draft('d1'), content: '<p>первая вставка</p><p>вторая</p><p>третья</p>' }]);
        await act(async () => { await ws.draftActions.onInsertDraftIntoChapter('d1', 'c2', position); });
        act(() => { ws.contentSeeded(); });
        act(() => { ws.contentSeeded(); });
        expect(scrolled).toEqual(shown ? [shown] : []);
      } finally {
        Element.prototype.scrollIntoView = original;
        sheet.remove();
      }
    },
  );

  // L-26: редактор засеян старым текстом и без повторного посева записал бы его поверх вставки.
  it('пока сцена вставляется в открытую главу, редактор снят, потом берёт текст заново', async () => {
    let finish: (v: { id: string } | null) => void = () => {};
    structure.insertDraftToChapter.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    mount('/books/b1/editor?chapter=c1', undefined, [draft('d1')]);
    expect(ws.contentReady).toBe(true);

    let done: Promise<unknown> = Promise.resolve();
    await act(async () => { done = Promise.resolve(ws.draftActions.onInsertDraftIntoChapter('d1', 'c1', 'end')); });
    expect(structure.insertDraftToChapter).toHaveBeenCalled();
    expect(ws.contentReady).toBe(false);

    await act(async () => { finish({ id: 'c1' }); await done; });
    expect(ws.contentReady).toBe(true);
  });

  it('вставка не удалась: редактор возвращается', async () => {
    structure.insertDraftToChapter.mockResolvedValue(null);
    mount('/books/b1/editor?chapter=c1', undefined, [draft('d1')]);
    await act(async () => { await ws.draftActions.onInsertDraftIntoChapter('d1', 'c1', 'end'); });
    expect(ws.contentReady).toBe(true);
  });

  it('вставка в другую главу открытую не трогает', async () => {
    let finish: (v: null) => void = () => {};
    structure.insertDraftToChapter.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    mount('/books/b1/editor?chapter=c1', undefined, [draft('d1')]);
    let done: Promise<unknown> = Promise.resolve();
    await act(async () => { done = Promise.resolve(ws.draftActions.onInsertDraftIntoChapter('d1', 'c2', 'end')); });
    expect(ws.contentReady).toBe(true);
    await act(async () => { finish(null); await done; });
  });

  it('удаление открытой главы переключает URL и lastChapter на оставшуюся; ошибка ничего не трогает', async () => {
    mount('/books/b1/editor?chapter=c1');
    structure.deleteChapter.mockResolvedValueOnce(false);
    await act(async () => { await ws.chapterActions.onDeleteChapter('c1'); });
    expect(new URLSearchParams(search).get('chapter')).toBe('c1');

    structure.deleteChapter.mockImplementationOnce(async (id: string) => {
      qc.setQueryData(QUERY_KEYS.chapters('b1'), [ch('c2', 1)]);
      return id === 'c1';
    });
    await act(async () => { await ws.chapterActions.onDeleteChapter('c1'); });
    expect(new URLSearchParams(search).get('chapter')).toBe('c2');
    expect(localStorage.getItem('lastChapter_b1')).toBe('c2');
  });

  it('структурные мутации подключены к автосохранению', () => {
    mount('/books/b1/editor?chapter=c1');
    expect(outlineOpts.onRebaseChapter).toBe(autosave.rebase);
    expect(outlineOpts.onCancelChapterSave).toBe(autosave.cancelChapter);
    expect(outlineOpts.onCancelDraftSave).toBe(autosave.cancelDraft);
    act(() => { void ws.chapterActions.onStatusChange('c1', 'done'); });
    expect(structure.patchChapter).toHaveBeenCalledWith('c1', { status: 'done' });
    act(() => { void ws.chapterActions.onTypeChange('c1', 'regular'); });
    expect(structure.changeChapterType).toHaveBeenCalledWith('c1', 'regular');
  });

  it('смена главы сбрасывает очередь глав через сессию', () => {
    mount('/books/b1/editor?chapter=c1');
    sessionOpts.onBeforeSwitch?.();
    expect(autosave.flush).toHaveBeenCalled();
  });

  it('ручное сохранение и статус зависят от того, что открыто', () => {
    mount('/books/b1/editor?chapter=c1');
    expect(ws.saveState).toBe('saved');
    act(() => ws.saveNow());
    expect(autosave.flush).toHaveBeenCalledTimes(1);
    expect(autosave.flushDraft).not.toHaveBeenCalled();

    act(() => root.unmount());
    root = createRoot(document.createElement('div'));
    vi.clearAllMocks();
    mount('/books/b1/editor?draft=d1', undefined, [draft('d1')]);
    expect(ws.saveState).toBe('saving');
    act(() => ws.saveNow());
    expect(autosave.flushDraft).toHaveBeenCalledTimes(1);
    expect(autosave.flush).not.toHaveBeenCalled();
  });

  it('правка названия и текста доходит до автосохранения только при открытой главе', () => {
    mount('/books/b1/editor?chapter=c1');
    ws.changeTitle('Новое');
    expect(autosave.schedule).toHaveBeenCalledWith('c1', { title: 'Новое' });
    ws.changeContent('<p>x</p>');
    expect(onEdit).toHaveBeenCalledWith('<p>x</p>');
    act(() => root.unmount());
    root = createRoot(document.createElement('div'));
    vi.clearAllMocks();
    mount('/books/b1/editor?draft=d1', undefined, [draft('d1')]);
    ws.changeTitle('Нет');
    ws.changeContent('<p>y</p>');
    expect(autosave.schedule).not.toHaveBeenCalled();
    expect(onEdit).not.toHaveBeenCalled();
    ws.changeDraftTitle('Сцена');
    expect(autosave.scheduleDraft).toHaveBeenCalledWith('d1', { title: 'Сцена' });
  });

  it('если запомненная последняя глава лежит в корзине — открывает первую и объясняет причину (B-27)', async () => {
    listDeletedChapters.mockResolvedValueOnce([
      { id: 't1', chapterId: 'c-trashed', title: 'Пропавшая глава', words: 50, deletedAt: '2026-12-17T10:00:00Z' },
    ]);
    localStorage.setItem('lastChapter_b1', 'c-trashed');
    mount('/books/b1/editor', [ch('c1', 0), ch('c2', 1)]);
    expect(new URLSearchParams(search).get('chapter')).toBe('c1');
    await vi.waitFor(() => {
      expect(ws.missingChapterNotice).toContain('Пропавшая глава');
      expect(ws.missingChapterNotice).toContain('в корзине');
      expect(ws.missingChapterNotice).toContain('c1');
    });
    expect(listDeletedChapters).toHaveBeenCalledWith('b1');

    // Выбор другой главы убирает уведомление.
    act(() => ws.chapterActions.onSelectChapter('c2'));
    expect(ws.missingChapterNotice).toBeNull();
  });

  it('если глава из ссылки не в корзине — уведомление не показывается', async () => {
    listDeletedChapters.mockResolvedValueOnce([]);
    mount('/books/b1/editor?chapter=c-gone', [ch('c1', 0)]);
    await vi.waitFor(() => expect(listDeletedChapters).toHaveBeenCalledWith('b1'));
    await act(async () => {});
    expect(ws.missingChapterNotice).toBeNull();
  });

  it('поздний ответ корзины не возвращает уведомление после ручного переключения главы', async () => {
    let resolveTrash!: (v: Array<{ id: string; chapterId: string; title: string; words: number; deletedAt: string }>) => void;
    listDeletedChapters.mockReturnValueOnce(new Promise((r) => { resolveTrash = r; }));
    localStorage.setItem('lastChapter_b1', 'c-trashed');
    mount('/books/b1/editor', [ch('c1', 0), ch('c2', 1)]);
    act(() => ws.chapterActions.onSelectChapter('c2'));
    await act(async () => {
      resolveTrash([{ id: 't1', chapterId: 'c-trashed', title: 'Пропавшая', words: 10, deletedAt: '2026-12-17T10:00:00Z' }]);
    });
    expect(ws.missingChapterNotice).toBeNull();
  });

  // T-39: после перезагрузки устаревший кэш списка глав не должен сбрасывать открытую главу на «Главу 1».
  it('пока список глав не сверен с сервером, глава из URL не сбрасывается на первую и lastChapter не затирается', () => {
    localStorage.setItem('lastChapter_b1', 'c3');
    const stale = [ch('c1', 0), ch('c2', 1)];
    const fresh = [ch('c1', 0), ch('c2', 1), ch('c3', 2)];
    let rerender!: (chapters: ChapterMeta[], checked: boolean) => void;
    function Host() {
      const [state, setState] = useState({ chapters: stale, checked: false });
      rerender = (chapters, checked) => setState({ chapters, checked });
      return createElement(Probe, { chapters: state.chapters, drafts: [], draftsLoaded: true, chaptersChecked: state.checked });
    }
    act(() => {
      root.render(createElement(QueryClientProvider, { client: qc },
        createElement(MemoryRouter, { initialEntries: ['/books/b1/editor?chapter=c3'] }, createElement(Host))));
    });
    expect(new URLSearchParams(search).get('chapter')).toBe('c3');
    expect(localStorage.getItem('lastChapter_b1')).toBe('c3');
    expect(ws.chapterPending).toBe(true);

    act(() => { rerender(fresh, true); });
    expect(new URLSearchParams(search).get('chapter')).toBe('c3');
    expect(ws.activeChapter?.id).toBe('c3');
    expect(localStorage.getItem('lastChapter_b1')).toBe('c3');
    expect(ws.chapterPending).toBe(false);
  });

  it('пока список глав не сверен с сервером, запомненная lastChapter не сбрасывается на первую', () => {
    localStorage.setItem('lastChapter_b1', 'c3');
    const stale = [ch('c1', 0), ch('c2', 1)];
    const fresh = [ch('c1', 0), ch('c2', 1), ch('c3', 2)];
    let rerender!: (chapters: ChapterMeta[], checked: boolean) => void;
    function Host() {
      const [state, setState] = useState({ chapters: stale, checked: false });
      rerender = (chapters, checked) => setState({ chapters, checked });
      return createElement(Probe, { chapters: state.chapters, drafts: [], draftsLoaded: true, chaptersChecked: state.checked });
    }
    act(() => {
      root.render(createElement(QueryClientProvider, { client: qc },
        createElement(MemoryRouter, { initialEntries: ['/books/b1/editor'] }, createElement(Host))));
    });
    expect(new URLSearchParams(search).get('chapter')).toBeNull();
    expect(localStorage.getItem('lastChapter_b1')).toBe('c3');

    act(() => { rerender(fresh, true); });
    expect(new URLSearchParams(search).get('chapter')).toBe('c3');
    expect(ws.activeChapter?.id).toBe('c3');
  });

  it('пока очередь outbox не наложена, глава из URL не сбрасывается на первую', () => {
    autosave.outboxRestored = false;
    localStorage.setItem('lastChapter_b1', 'c3');
    mount('/books/b1/editor?chapter=c3', [ch('c1', 0), ch('c2', 1)], [], true, true);
    expect(new URLSearchParams(search).get('chapter')).toBe('c3');
    expect(localStorage.getItem('lastChapter_b1')).toBe('c3');
  });

  it('если refetchQueries для отсутствующей главы завершился без неё (удалена или ошибка сети), редактор откатывается на первую главу', () => {
    const refetchSpy = vi.spyOn(qc, 'refetchQueries').mockResolvedValue(undefined);
    localStorage.setItem('lastChapter_b1', 'c3');
    const stale = [ch('c1', 0), ch('c2', 1)];
    let rerender!: (chapters: ChapterMeta[], checked: boolean) => void;
    function Host() {
      const [state, setState] = useState({ chapters: stale, checked: false });
      rerender = (chapters, checked) => setState({ chapters, checked });
      return createElement(Probe, { chapters: state.chapters, drafts: [], draftsLoaded: true, chaptersChecked: state.checked });
    }
    act(() => {
      root.render(createElement(QueryClientProvider, { client: qc },
        createElement(MemoryRouter, { initialEntries: ['/books/b1/editor?chapter=c3'] }, createElement(Host))));
    });
    expect(refetchSpy).toHaveBeenCalledTimes(1);
    expect(new URLSearchParams(search).get('chapter')).toBe('c3');

    // Сверка завершилась (useCheckedOnOpen перешёл в true даже при ошибке сети), c3 так и нет → откат на c1.
    act(() => { rerender(stale, true); });
    expect(new URLSearchParams(search).get('chapter')).toBe('c1');
    expect(ws.activeChapter?.id).toBe('c1');
    expect(localStorage.getItem('lastChapter_b1')).toBe('c1');
    refetchSpy.mockRestore();
  });

  it('при пустом устаревшем кэше и известной главе в URL/lastChapter всё равно запрашивает свежий список глав', () => {
    const refetchSpy = vi.spyOn(qc, 'refetchQueries').mockResolvedValue(undefined);
    localStorage.setItem('lastChapter_b1', 'c1');
    let rerender!: (chapters: ChapterMeta[], checked: boolean) => void;
    function Host() {
      const [state, setState] = useState<{ chapters: ChapterMeta[]; checked: boolean }>({ chapters: [], checked: false });
      rerender = (chapters, checked) => setState({ chapters, checked });
      return createElement(Probe, { chapters: state.chapters, drafts: [], draftsLoaded: true, chaptersChecked: state.checked });
    }
    act(() => {
      root.render(createElement(QueryClientProvider, { client: qc },
        createElement(MemoryRouter, { initialEntries: ['/books/b1/editor?chapter=c1'] }, createElement(Host))));
    });
    expect(refetchSpy).toHaveBeenCalledTimes(1);

    act(() => { rerender([ch('c1', 0)], true); });
    expect(new URLSearchParams(search).get('chapter')).toBe('c1');
    expect(ws.activeChapter?.id).toBe('c1');
    refetchSpy.mockRestore();
  });
});
