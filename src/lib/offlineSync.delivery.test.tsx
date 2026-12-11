// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Обычная, удачная отправка очереди: что именно уходит на сервер и что остаётся на устройстве.
// Ветки с ошибками проверяет offlineSync.test.ts.
const net = vi.hoisted(() => ({
  createChapter: vi.fn(),
  createNote: vi.fn(),
  createTimelineEvent: vi.fn(),
  updateTimelineEvent: vi.fn(),
  createCharacter: vi.fn(),
  updateCharacter: vi.fn(),
  deleteCharacter: vi.fn(),
  readCharacterNames: vi.fn(),
  syncCharacterAcrossAllChapters: vi.fn(),
}));
const auth = vi.hoisted(() => ({ isOfflineSession: false }));

vi.mock('./supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } },
}));
vi.mock('./auth', () => ({
  useAuth: () => ({ session: { user: { id: 'u1' }, access_token: 't' }, isOfflineSession: auth.isOfflineSession }),
}));
vi.mock('./chapters', () => ({ createChapter: net.createChapter, deleteChapter: vi.fn() }));
vi.mock('./notes', () => ({ createNote: net.createNote, updateNote: vi.fn(), deleteNote: vi.fn(), reorderNotes: vi.fn() }));
vi.mock('./characters', () => ({
  createCharacter: net.createCharacter,
  updateCharacter: net.updateCharacter,
  deleteCharacter: net.deleteCharacter,
}));
vi.mock('./crossrefs', () => ({
  readCharacterNames: net.readCharacterNames,
  syncCharacterAcrossAllChapters: net.syncCharacterAcrossAllChapters,
}));
vi.mock('./timeline', () => ({
  createTimelineEvent: net.createTimelineEvent,
  updateTimelineEvent: net.updateTimelineEvent,
  deleteTimelineEvent: vi.fn(),
}));

import { replayOutboxItem, useGlobalOfflineSync } from './offlineSync';
import { clearOfflineStore, getCachedChapterContent, listOutboxItems } from './offlineStore';
import { offlineChapters, offlineCharacters, offlineNotes, offlineTimeline } from './offlineEntities';
import { QUERY_KEYS } from './queries';

const ctx = () => ({ userId: 'u1', pendingChapterCreateIds: new Set<string>(), queryClient: new QueryClient() });

const note = { id: 'n1', kind: 'idea' as const, text: 'Текст', position: 0, custom_label: null, custom_color: null, chapter_id: 'c1' };
const event = { id: 'e1', era: '', title: 'T', description: '', type: 'plot' as const, chapter_id: 'c1', position: 0 };
const chapter = { id: 'c9', title: 'Глава', position: 0, synopsis: '', content: '<p>Текст</p>', words: 1, status: 'draft' as const };

async function onlyItem() {
  const [item] = await listOutboxItems('b1');
  return item;
}

let root: Root | null = null;
async function runSync(client = new QueryClient()): Promise<void> {
  function Probe() {
    useGlobalOfflineSync();
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => { root!.render(createElement(QueryClientProvider, { client }, createElement(Probe))); });
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  auth.isOfflineSession = false;
  Object.values(net).forEach((fn) => fn.mockReset().mockResolvedValue({}));
  await clearOfflineStore();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.useRealTimers();
});

describe('удачная отправка сохраняет привязку к главе', () => {
  it('заметка', async () => {
    await offlineNotes.queueCreate('b1', note);
    await replayOutboxItem(await onlyItem(), ctx());

    expect(net.createNote).toHaveBeenCalledTimes(1);
    expect(net.createNote.mock.calls[0][5]).toBe('c1');
  });

  it('новое событие хронологии', async () => {
    await offlineTimeline.queueCreate('b1', event);
    await replayOutboxItem(await onlyItem(), ctx());

    expect(net.createTimelineEvent).toHaveBeenCalledTimes(1);
    expect(net.createTimelineEvent.mock.calls[0][2]).toMatchObject({ chapter_id: 'c1' });
  });

  it('правка события хронологии', async () => {
    await offlineTimeline.queueUpdate('b1', 'e1', { patch: { chapter_id: 'c1', title: 'T' } });
    await replayOutboxItem(await onlyItem(), ctx());

    expect(net.updateTimelineEvent).toHaveBeenCalledTimes(1);
    expect(net.updateTimelineEvent).toHaveBeenCalledWith('e1', { chapter_id: 'c1', title: 'T' }, undefined);
  });
});

// B-43: онлайн связи глав пересчитывает useCharacterMutations сразу после записи. Запись из очереди
// уходит мимо него, поэтому пересчёт делает отправка очереди — по имени, каким оно было на сервере.
describe('связи глав после отправки персонажа из очереди', () => {
  const card = {
    id: 'ch1', name: 'Мира', role: 'protagonist' as const, position: 0, age: null, quote: '', appearance: '',
    personality: '', interior_life: '', exterior_life: '', gap: '', backstory: '', notes: '', avatar_url: null,
    aliases: [] as string[],
  };

  it('переименование: пересчёт по имени с сервера, затем сброс связей в кэше', async () => {
    net.readCharacterNames.mockResolvedValue({ name: 'Анна', aliases: ['Аня'] });
    await offlineCharacters.queueUpdate('b1', 'ch1', { patch: { name: 'Мира' } });
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    await replayOutboxItem(await onlyItem(), { ...ctx(), queryClient: client });

    expect(net.updateCharacter).toHaveBeenCalledTimes(1);
    expect(net.syncCharacterAcrossAllChapters).toHaveBeenCalledWith('b1', 'ch1', { name: 'Анна', aliases: ['Аня'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: QUERY_KEYS.chapterCharactersAll() });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: QUERY_KEYS.chapterMembersAll() });
  });

  it('изменение прозвищ тоже пересчитывается', async () => {
    net.readCharacterNames.mockResolvedValue({ name: 'Анна', aliases: [] });
    await offlineCharacters.queueUpdate('b1', 'ch1', { patch: { aliases: ['Аня'] } });

    await replayOutboxItem(await onlyItem(), ctx());

    expect(net.syncCharacterAcrossAllChapters).toHaveBeenCalledWith('b1', 'ch1', { name: 'Анна', aliases: [] });
  });

  it('правка без имени (роль, заметки) связей не трогает и сервер о прежнем имени не спрашивает', async () => {
    await offlineCharacters.queueUpdate('b1', 'ch1', { patch: { role: 'secondary' } });

    await replayOutboxItem(await onlyItem(), ctx());

    expect(net.updateCharacter).toHaveBeenCalledTimes(1);
    expect(net.readCharacterNames).not.toHaveBeenCalled();
    expect(net.syncCharacterAcrossAllChapters).not.toHaveBeenCalled();
  });

  it('удаление: имя читается до удаления, пересчёт идёт после него', async () => {
    const order: string[] = [];
    net.readCharacterNames.mockImplementation(async () => { order.push('read'); return { name: 'Анна Петрова', aliases: [] }; });
    net.deleteCharacter.mockImplementation(async () => { order.push('delete'); });
    net.syncCharacterAcrossAllChapters.mockImplementation(async () => { order.push('sync'); });
    await offlineCharacters.queueDelete('b1', 'ch1');
    // Постановка удаления без create в очереди — это tombstone.

    await replayOutboxItem(await onlyItem(), ctx());

    expect(order).toEqual(['read', 'delete', 'sync']);
    expect(net.syncCharacterAcrossAllChapters).toHaveBeenCalledWith('b1', 'ch1', { name: 'Анна Петрова', aliases: [] });
  });

  it('удаление пустой карточки: пересчитывать нечего', async () => {
    net.readCharacterNames.mockResolvedValue({ name: '', aliases: [] });
    await offlineCharacters.queueDelete('b1', 'ch1');

    await replayOutboxItem(await onlyItem(), ctx());

    expect(net.deleteCharacter).toHaveBeenCalledTimes(1);
    expect(net.syncCharacterAcrossAllChapters).not.toHaveBeenCalled();
  });

  it('создание с именем, набранным до отправки, — как «пустая карточка, потом имя»', async () => {
    await offlineCharacters.queueCreate('b1', card);

    await replayOutboxItem(await onlyItem(), ctx());

    expect(net.createCharacter).toHaveBeenCalledTimes(1);
    expect(net.syncCharacterAcrossAllChapters).toHaveBeenCalledWith('b1', 'ch1', { name: '', aliases: [] });
  });

  it('создание без имени связей не трогает', async () => {
    await offlineCharacters.queueCreate('b1', { ...card, name: '' });

    await replayOutboxItem(await onlyItem(), ctx());

    expect(net.syncCharacterAcrossAllChapters).not.toHaveBeenCalled();
  });

  it('сбой пересчёта не возвращает запись в очередь: правка уже на сервере', async () => {
    net.readCharacterNames.mockResolvedValue({ name: 'Анна', aliases: [] });
    net.syncCharacterAcrossAllChapters.mockRejectedValue(new Error('rpc failed'));
    await offlineCharacters.queueUpdate('b1', 'ch1', { patch: { name: 'Мира' } });

    await expect(replayOutboxItem(await onlyItem(), ctx())).resolves.toBe('character');

    expect(net.updateCharacter).toHaveBeenCalledTimes(1);
    expect(await listOutboxItems('b1')).toHaveLength(0);
  });

  it('сервер недоступен при чтении имени: правка не теряется и пересчёта нет', async () => {
    net.readCharacterNames.mockRejectedValue(new Error('network'));
    await offlineCharacters.queueUpdate('b1', 'ch1', { patch: { name: 'Мира' } });

    await replayOutboxItem(await onlyItem(), ctx());

    expect(net.updateCharacter).toHaveBeenCalledTimes(1);
    expect(net.syncCharacterAcrossAllChapters).not.toHaveBeenCalled();
  });
});

describe('что остаётся после отправки', () => {
  it('текст созданной офлайн главы остаётся на устройстве для работы без сети', async () => {
    net.createChapter.mockResolvedValue({ ...chapter, updated_at: '2026-12-08T10:00:00Z' });
    await offlineChapters.queueCreate('b1', chapter);
    await replayOutboxItem(await onlyItem(), ctx());

    expect(await getCachedChapterContent('c9')).toMatchObject({ content: '<p>Текст</p>', updatedAt: '2026-12-08T10:00:00Z' });
  });

  it('запись, оставшаяся в очереди, не перечитывает список', async () => {
    // Глава не отправилась, заметка к ней ждёт: на сервере ничего не изменилось.
    net.createChapter.mockRejectedValue(Object.assign(new Error('row-level security'), { code: '42501' }));
    await offlineChapters.queueCreate('b1', { ...chapter, id: 'c1' });
    await offlineNotes.queueCreate('b1', note);
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    await runSync(client);

    expect(net.createNote).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(await listOutboxItems('b1')).toHaveLength(2);
  });

  it('после отправки заметки перечитывается список заметок этой книги', async () => {
    await offlineNotes.queueCreate('b1', note);
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    await runSync(client);

    expect(invalidate).toHaveBeenCalledWith({ queryKey: QUERY_KEYS.notes('b1') });
  });
});

describe('офлайн-сессия', () => {
  it('сохранённая сессия без связи с сервером ничего не отправляет', async () => {
    auth.isOfflineSession = true;
    await offlineNotes.queueCreate('b1', note);

    await runSync();

    expect(net.createNote).not.toHaveBeenCalled();
    expect(await listOutboxItems('b1')).toHaveLength(1);
  });
});
