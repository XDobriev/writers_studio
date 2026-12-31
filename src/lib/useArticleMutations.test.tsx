// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const net = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), remove: vi.fn(), renameCategory: vi.fn() }));
vi.mock('./supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));
vi.mock('./auth', () => ({ useIsOfflineSession: () => false }));
vi.mock('./encyclopedia', async (orig) => ({
  ...(await orig<typeof import('./encyclopedia')>()),
  createArticle: net.create, updateArticle: net.update, deleteArticle: net.remove, renameCategory: net.renameCategory,
}));

import { useArticleMutations } from './useArticleMutations';
import { QUERY_KEYS } from './queries';
import { clearOfflineStore, listOutboxItems } from './offlineStore';
import type { Article } from './encyclopedia';

const a = (id: string, category: string | null, patch: Partial<Article> = {}): Article => ({
  id, book_id: 'b1', user_id: 'u1', title: id, aliases: [], category, body: '', match_lowercase: true,
  created_at: '', updated_at: '', ...patch,
});
const setOnline = (value: boolean) => Object.defineProperty(navigator, 'onLine', { value, configurable: true });

let client: QueryClient;
let root: Root;
let api: ReturnType<typeof useArticleMutations>;
const onError = vi.fn();
const onPlanLimit = vi.fn();
const restore = vi.fn();
const cached = () => client.getQueryData<Article[]>(QUERY_KEYS.articles('b1')) ?? [];

async function mount(articles: Article[]) {
  client = new QueryClient();
  client.setQueryData(QUERY_KEYS.articles('b1'), articles);
  function Probe() {
    api = useArticleMutations({ bookId: 'b1', userId: 'u1', articles, cancelSave: () => restore, onError, onPlanLimit });
    return null;
  }
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(Probe))));
}

beforeEach(async () => {
  vi.clearAllMocks();
  setOnline(true);
  await clearOfflineStore();
  net.create.mockImplementation(async (bookId: string, userId: string, p: object) => ({ ...a('x', null), book_id: bookId, user_id: userId, ...p }));
  net.update.mockImplementation(async (id: string, patch: object) => ({ ...cached().find((x) => x.id === id), ...patch }));
  net.remove.mockResolvedValue(undefined);
  net.renameCategory.mockResolvedValue(undefined);
});
afterEach(() => act(() => root.unmount()));

describe('создание', () => {
  it('новая статья пустая, без категории, ищется и со строчной буквы', async () => {
    await mount([]);
    await act(async () => { await api.onCreate(); });
    expect(net.create.mock.calls[0][2]).toMatchObject({ title: '', aliases: [], category: null, body: '', match_lowercase: true });
    expect(cached()).toHaveLength(1);
  });
  it('из главы приходит с названием, категорией и описанием', async () => {
    await mount([]);
    await act(async () => { await api.onCreate({ title: 'Приёмный день', category: 'Порядки', body: 'Вторник.' }); });
    expect(net.create.mock.calls[0][2]).toMatchObject({ title: 'Приёмный день', category: 'Порядки', body: 'Вторник.' });
  });
  it('лимит сервера — окно Pro, а не ошибка', async () => {
    net.create.mockRejectedValue(Object.assign(new Error('plan_limit'), { code: 'P0001' }));
    await mount([]);
    await act(async () => { expect(await api.onCreate()).toBeUndefined(); });
    expect(onPlanLimit).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('запись', () => {
  const body = () => cached()[0].body;
  const old = () => [a('папка', null, { body: 'Старое' })];
  const saveDuring = async (during: () => void) => {
    await mount(old());
    api.patchLocal('папка', { body: 'Новое' });
    net.update.mockImplementation(async (id: string, patch: object) => { during(); return { ...a(id, null), ...patch }; });
    await act(async () => { await api.onUpdate('папка', { body: 'Новое' }); });
  };

  it('старый список, пришедший до ответа, не возвращает прежний текст', async () => {
    await saveDuring(() => client.setQueryData(QUERY_KEYS.articles('b1'), old()));
    expect(body()).toBe('Новое');
  });
  it('список, запрошенный до записи и пришедший после неё, тоже', async () => {
    let answer!: (list: Article[]) => void;
    const reads = vi.fn()
      .mockImplementationOnce(() => new Promise<Article[]>((resolve) => { answer = resolve; }))
      .mockImplementation(async () => [a('папка', null, { body: 'Новое' })]);
    await saveDuring(() => { void client.fetchQuery({ queryKey: QUERY_KEYS.articles('b1'), queryFn: reads }).catch(() => {}); });
    await act(async () => { answer(old()); await Promise.resolve(); });
    expect(body()).toBe('Новое');
  });
});

describe('удаление', () => {
  it('сбой бросает ошибку, возвращает статью и неотправленную правку', async () => {
    net.remove.mockRejectedValue(Object.assign(new Error('нет прав'), { code: '42501' }));
    await mount([a('папка', null)]);
    await act(async () => { await expect(api.onDeleteConfirmed('папка')).rejects.toThrow(); });
    expect(cached()).toHaveLength(1);
    expect(restore).toHaveBeenCalledTimes(1);
  });
});

describe('переименование категории', () => {
  const list = () => [a('папка', 'Улики'), a('билет', 'Улики'), a('фонд', 'Архив'), a('понятой', null)];
  const categories = () => Object.fromEntries(cached().map((x) => [x.id, x.category]));

  it('меняет категорию у всех её статей и больше ни у кого', async () => {
    await mount(list());
    await act(async () => { await api.onRenameCategory('Улики', ' Находки '); });
    expect(categories()).toEqual({ папка: 'Находки', билет: 'Находки', фонд: 'Архив', понятой: null });
    // Одним запросом: сбой посреди не разделит категорию надвое (B-77).
    expect(net.renameCategory).toHaveBeenCalledExactlyOnceWith('b1', 'Улики', 'Находки');
    expect(net.update).not.toHaveBeenCalled();
  });
  it('имя существующей категории — слияние с ней', async () => {
    await mount(list());
    await act(async () => { await api.onRenameCategory('Улики', 'архив'); });
    expect(categories()).toEqual({ папка: 'Архив', билет: 'Архив', фонд: 'Архив', понятой: null });
  });
  it('можно поправить регистр той же категории', async () => {
    await mount([a('папка', 'улики')]);
    await act(async () => { await api.onRenameCategory('улики', 'Улики'); });
    expect(categories()).toEqual({ папка: 'Улики' });
  });
  it('пустое имя ничего не меняет', async () => {
    await mount(list());
    await act(async () => { await api.onRenameCategory('Улики', '  '); });
    expect(net.renameCategory).not.toHaveBeenCalled();
  });
  it('без сети уходит в очередь', async () => {
    setOnline(false);
    await mount(list());
    await act(async () => { await api.onRenameCategory('Улики', 'Находки'); });
    expect((await listOutboxItems('b1')).map((i) => i.kind)).toEqual(['article_update', 'article_update']);
    expect(categories()).toMatchObject({ папка: 'Находки', билет: 'Находки' });
  });
});
