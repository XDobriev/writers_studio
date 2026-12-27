// @vitest-environment jsdom
// L-17: редактор называет настоящую причину и не оставляет текст там, откуда его не достать.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

let bookVisible = true;
vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { access_token: 't' } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: bookVisible ? { id: 'b1' } : null, error: null }) }) }),
    }),
  },
}));

vi.mock('./chapters', async (orig) => ({
  ...(await orig<typeof import('./chapters')>()),
  updateChapterMeta: async () => null,
  getChapterState: async () => null,
}));
vi.mock('./crossrefs', () => ({ listMatchableCharacters: async () => [], syncBacklinks: async () => {} }));
vi.mock('./books', async (orig) => ({ ...(await orig<typeof import('./books')>()), recordWritingProgress: async () => 0 }));

const rescueDeletedScene = vi.fn();
const updateDraftSceneIfUnchanged = vi.fn();
vi.mock('./draftScenes', async (orig) => ({
  ...(await orig<typeof import('./draftScenes')>()),
  rescueDeletedScene: (...a: unknown[]) => rescueDeletedScene(...a),
  updateDraftSceneIfUnchanged: (...a: unknown[]) => updateDraftSceneIfUnchanged(...a),
  getDraftScene: async () => null,
}));

import { useChapterAutosave, type ChapterAutosave } from './useChapterAutosave';
import { listLostTexts, readDraft } from './chapterDrafts';
import { clearOfflineStore, getOutboxItem, upsertOutboxItem } from './offlineStore';
import { offlineChapters, offlineDrafts } from './offlineEntities';
import { QUERY_KEYS } from './queries';

const scene = (content: string, updated_at: string) =>
  ({ id: 's1', book_id: 'b1', title: 'Глава (спасённый текст)', content, updated_at });

let root: Root;
let api: ChapterAutosave;
let qc: QueryClient;

function Harness() {
  api = useChapterAutosave({ bookId: 'b1', userId: 'u1', isPro: true });
  return null;
}

const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(1000); });

beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  await clearOfflineStore();
  bookVisible = true;
  rescueDeletedScene.mockReset().mockResolvedValue(scene('<p>важное</p>', 'v1'));
  updateDraftSceneIfUnchanged.mockReset().mockResolvedValue(null);
  qc = new QueryClient();
  qc.setQueryData(QUERY_KEYS.chapters('b1'), [{ id: 'c1', book_id: 'b1', title: 'Глава', updated_at: 'v0', words: 0 }]);
  qc.setQueryData(QUERY_KEYS.draftScenes('b1'), []);
  root = createRoot(document.createElement('div'));
  act(() => { root.render(createElement(QueryClientProvider, { client: qc }, createElement(Harness))); });
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe('главу удалили в другом окне', () => {
  it('сообщение называет сцену, в которую сохранён текст; черновик и очередь убраны', async () => {
    act(() => api.scheduleContent('c1', '<p>важное</p>'));
    await wait();

    expect(api.notice).toContain('удалили');
    expect(api.notice).toContain('«Глава (спасённый текст)»');
    expect(qc.getQueryData(QUERY_KEYS.draftScenes('b1'))).toEqual([scene('<p>важное</p>', 'v1')]);
    expect(readDraft('c1')).toBeNull();
    expect(await getOutboxItem(offlineChapters.key('c1'))).toBeNull();
  });

  it('дописанное в том же окне уходит в ту же сцену', async () => {
    act(() => api.scheduleContent('c1', '<p>важное</p>'));
    await wait();
    updateDraftSceneIfUnchanged.mockResolvedValue(scene('<p>важное и ещё</p>', 'v2'));

    act(() => api.scheduleContent('c1', '<p>важное и ещё</p>'));
    await wait();

    expect(updateDraftSceneIfUnchanged).toHaveBeenCalledWith('s1', expect.objectContaining({ content: '<p>важное и ещё</p>' }), 'v1');
    expect(rescueDeletedScene).toHaveBeenCalledTimes(1);
    expect(qc.getQueryData(QUERY_KEYS.draftScenes('b1'))).toEqual([scene('<p>важное и ещё</p>', 'v2')]);
  });
});

describe('после удаления из очереди пришёл текст другой вкладки', () => {
  const OTHER = '<p>набрано в другой вкладке</p>';
  const fromOtherTab = async (kind: 'chapter_update' | 'draft_update', id: string) => {
    await act(async () => {
      await upsertOutboxItem({
        id: (kind === 'chapter_update' ? offlineChapters : offlineDrafts).key(id), kind, entityId: id, bookId: 'b1',
        patch: { content: OTHER, words: 4 }, baseUpdatedAt: 'v0', baseContent: '', queuedAt: Date.now(), writer: 'другая',
      });
      window.dispatchEvent(new Event('online'));
    });
    await wait();
  };

  it('глава: он уходит своей сценой, а дописанное здесь — по-прежнему в нашу', async () => {
    act(() => api.scheduleContent('c1', '<p>важное</p>'));
    await wait();
    rescueDeletedScene.mockResolvedValue({ ...scene(OTHER, 'v1'), id: 's2' });
    await fromOtherTab('chapter_update', 'c1');

    expect(updateDraftSceneIfUnchanged).not.toHaveBeenCalled();
    expect(rescueDeletedScene).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: OTHER }), 'u1', expect.any(Function), 'chapter-elsewhere');

    expect(api.notice).toContain('в другой вкладке');

    updateDraftSceneIfUnchanged.mockResolvedValue(scene('<p>важное и ещё</p>', 'v2'));
    act(() => api.scheduleContent('c1', '<p>важное и ещё</p>'));
    await wait();
    expect(updateDraftSceneIfUnchanged).toHaveBeenCalledWith('s1', expect.objectContaining({ content: '<p>важное и ещё</p>' }), 'v1');
  });

  it('свободная сцена: так же', async () => {
    qc.setQueryData(QUERY_KEYS.draftScenes('b1'), [{ ...scene('<p>было</p>', 'v0'), id: 'd1' }]);
    act(() => api.scheduleDraft('d1', { content: '<p>важное</p>' }));
    await wait();
    rescueDeletedScene.mockResolvedValue({ ...scene(OTHER, 'v1'), id: 's2' });
    updateDraftSceneIfUnchanged.mockClear();
    await fromOtherTab('draft_update', 'd1');

    expect(updateDraftSceneIfUnchanged).not.toHaveBeenCalledWith('s1', expect.anything(), expect.anything());
    expect(rescueDeletedScene).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: OTHER }), 'u1', expect.any(Function));

    updateDraftSceneIfUnchanged.mockClear();
    act(() => api.scheduleDraft('d1', { content: '<p>важное и ещё</p>' }));
    await wait();
    expect(updateDraftSceneIfUnchanged).toHaveBeenCalledWith('s1', expect.objectContaining({ content: '<p>важное и ещё</p>' }), expect.anything());
  });
});

describe('главу удалили, пока автор продолжал набирать', () => {
  it('набранное за время запроса остаётся в черновике и в очереди', async () => {
    let finishRescue!: (rescued: unknown) => void;
    rescueDeletedScene.mockReturnValueOnce(new Promise((resolve) => { finishRescue = resolve; }));
    // Дописанное уходит в спасённую сцену, но ответа ещё нет.
    let finishSceneWrite!: (written: unknown) => void;
    updateDraftSceneIfUnchanged.mockReturnValueOnce(new Promise((resolve) => { finishSceneWrite = resolve; }));
    act(() => api.scheduleContent('c1', '<p>важное</p>'));
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });

    act(() => api.scheduleContent('c1', '<p>важное и ещё</p>'));
    await act(async () => { finishRescue(scene('<p>важное</p>', 'v1')); });
    await wait();

    expect(readDraft('c1')?.content).toBe('<p>важное и ещё</p>');
    expect(await getOutboxItem(offlineChapters.key('c1'))).toMatchObject({ patch: { content: '<p>важное и ещё</p>' } });
    // Отправки по одной сцене идут по очереди: незавершённая задержала бы следующие тесты.
    await act(async () => { finishSceneWrite(scene('<p>важное и ещё</p>', 'v2')); });
  });
});

describe('книга больше недоступна', () => {
  beforeEach(() => { bookVisible = false; });

  it('глава: не говорит «удалена», текст отложен на устройстве', async () => {
    act(() => api.scheduleContent('c1', '<p>важное</p>'));
    await wait();

    // Причину и текст показывает плашка LostTextNotice: дублировать её в редакторе незачем.
    expect(api.notice).toBeNull();
    expect(listLostTexts()).toEqual([expect.objectContaining({ id: 'c1', title: 'Глава', content: '<p>важное</p>' })]);
    expect(readDraft('c1')).toBeNull();
    expect(await getOutboxItem(offlineChapters.key('c1'))).toBeNull();
  });

  it('хранилище переполнено: редактор не считает текст сохранённым и не убирает копии', async () => {
    const setItem = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.startsWith('as-draft:lost:')) throw new DOMException('full', 'QuotaExceededError');
      setItem.call(this, key, value);
    });

    act(() => api.scheduleContent('c1', '<p>важное</p>'));
    await wait();

    expect(api.saveState).toBe('error');
    expect(api.hasUnsaved()).toBe(true);
    expect(readDraft('c1')?.content).toBe('<p>важное</p>');
    expect(await getOutboxItem(offlineChapters.key('c1'))).not.toBeNull();
    full.mockRestore();
  });

  it('откладывать нечего (переименование): причину называет сам редактор', async () => {
    act(() => api.schedule('c1', { title: 'Новое имя' }));
    await wait();

    expect(api.notice).toContain('недоступна');
    expect(listLostTexts()).toEqual([]);
  });

  it('свободная сцена: отправка не повторяется вечно', async () => {
    act(() => api.scheduleDraft('d1', { content: '<p>набросок</p>' }));
    await wait();

    expect(api.draftSaveState).not.toBe('error');
    expect(listLostTexts()).toEqual([expect.objectContaining({ id: 'd1', kind: 'scene' })]);
    expect(await getOutboxItem(offlineDrafts.key('d1'))).toBeNull();
  });
});
