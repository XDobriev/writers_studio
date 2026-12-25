// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { useCharacterMutations } from './useCharacterMutations';
import type { Character } from './characters';
import { clearOfflineStore, getOutboxItem } from './offlineStore';
import { offlineCharacters } from './offlineEntities';
import { syncCharacterAcrossAllChapters } from './crossrefs';
const { deleteCharacter, createRelationship, createCharacter, updateCharacter } = vi.hoisted(() => ({
  deleteCharacter: vi.fn().mockResolvedValue(undefined),
  createRelationship: vi.fn().mockResolvedValue({ id: 'r' }),
  createCharacter: vi.fn(),
  updateCharacter: vi.fn(),
}));
vi.mock('./characters', () => ({ deleteCharacter, createCharacter, updateCharacter }));
vi.mock('./relationships', () => ({ createRelationship, deleteRelationship: vi.fn(), updateRelationshipLabels: vi.fn() }));
vi.mock('./profiles', () => ({ isPlanLimitError: () => false }));
const session = vi.hoisted(() => ({ offline: false }));
vi.mock('./auth', () => ({ useIsOfflineSession: () => session.offline }));
afterEach(() => { session.offline = false; });
vi.mock('./crossrefs', () => ({ syncCharacterAcrossAllChapters: vi.fn() }));
vi.mock('./queries', () => ({
  QUERY_KEYS: {
    characters: (id: string) => ['characters', id],
    relationships: (id: string) => ['relationships', id],
    matchableCharacters: (id: string) => ['characters-match', id],
    chapterPovMap: (id: string) => ['chapter-pov-map', id],
    chapterMembersAll: () => ['chapter-members'],
    chapterCharactersAll: () => ['chapter-characters'],
    hasAnyCharacter: (id: string) => ['has-any-character', id],
    relationshipEvents: (id: string) => ['relationship-events', id],
  },
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('удаление на неполном списке не превращает страницу из 50 в конечную из 49', async () => {
  const client = new QueryClient();
  const characters = Array.from({ length: 50 }, (_, i) => ({ id: `c${i}` } as Character));
  client.setQueryData(['characters', 'book'], { pages: [characters], pageParams: [0] });
  let api: ReturnType<typeof useCharacterMutations>;
  function Harness() { api = useCharacterMutations({ bookId: 'book', userId: 'user', characters, hasNextPage: true, cancelSave: vi.fn(), onError: vi.fn(), onCreated: vi.fn(), onDeleted: vi.fn() }); return null; }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(createElement(QueryClientProvider, { client }, createElement(Harness))));
  await act(async () => api.onDeleteConfirmed('c0'));
  expect(client.getQueryData<InfiniteData<Character[]>>(['characters', 'book'])!.pages[0]).toHaveLength(50);
  expect(client.getQueryState(['characters', 'book'])!.isInvalidated).toBe(true);
  act(() => root.unmount()); client.clear();
});

it('сбой удаления возвращает правку, которую ещё не успели записать', async () => {
  vi.mocked(syncCharacterAcrossAllChapters).mockResolvedValue(undefined);
  deleteCharacter.mockRejectedValueOnce(Object.assign(new Error('нет прав'), { code: '42501' }));
  const client = new QueryClient();
  const characters = [{ id: 'c', name: 'Мира', aliases: [] as string[] } as Character];
  client.setQueryData(['characters', 'book'], { pages: [characters], pageParams: [0] });
  const restoreEdit = vi.fn();
  const cancelSave = vi.fn(() => restoreEdit);
  let api!: ReturnType<typeof useCharacterMutations>;
  function Harness() { api = useCharacterMutations({ bookId: 'book', userId: 'user', characters, cancelSave, onError: vi.fn(), onCreated: vi.fn(), onDeleted: vi.fn() }); return null; }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(createElement(QueryClientProvider, { client }, createElement(Harness))));
  await act(async () => { await expect(api.onDeleteConfirmed('c')).rejects.toThrow('нет прав'); });
  expect(restoreEdit).toHaveBeenCalledOnce();
  await act(async () => { await api.onDeleteConfirmed('c'); });
  expect(restoreEdit).toHaveBeenCalledOnce();
  act(() => root.unmount()); client.clear();
});

it('запоздавший список не отменяет локальное удаление псевдонима', async () => {
  const client = new QueryClient();
  const character = { id: 'c', name: 'Мира', aliases: ['Лис', 'Ворон'] } as Character;
  const key = ['characters', 'book'];
  const staleData = { pages: [[character]], pageParams: [0] };
  client.setQueryData<InfiniteData<Character[]>>(key, staleData);
  let deliver!: (data: InfiniteData<Character[]>) => void;
  const staleFetch = client.fetchQuery({
    queryKey: key,
    queryFn: () => new Promise<InfiniteData<Character[]>>((resolve) => { deliver = resolve; }),
  }).catch(() => undefined);

  let api!: ReturnType<typeof useCharacterMutations>;
  function Harness() {
    api = useCharacterMutations({
      bookId: 'book', userId: 'user', characters: [character],
      cancelSave: vi.fn(), onError: vi.fn(), onCreated: vi.fn(), onDeleted: vi.fn(),
    });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(createElement(QueryClientProvider, { client }, createElement(Harness))));
  try {
    act(() => api.patchLocal('c', { aliases: ['Ворон'] }));
    deliver(staleData);
    await staleFetch;

    expect(client.getQueryData<InfiniteData<Character[]>>(key)?.pages[0][0].aliases).toEqual(['Ворон']);
  } finally {
    act(() => root.unmount());
    client.clear();
  }
});

it('в офлайне создаёт, редактирует и удаляет персонажа локально через outbox без сетевых вызовов', async () => {
  session.offline = true;
  await clearOfflineStore();
  createCharacter.mockClear();
  updateCharacter.mockClear();
  deleteCharacter.mockClear();

  const client = new QueryClient();
  client.setQueryData<InfiniteData<Character[]>>(['characters', 'book'], { pages: [[]], pageParams: [0] });
  const createdIds: string[] = [];
  let api!: ReturnType<typeof useCharacterMutations>;
  let currentChars: Character[] = [];

  function Harness() {
    api = useCharacterMutations({
      bookId: 'book',
      userId: 'user',
      characters: currentChars,
      cancelSave: vi.fn(),
      onError: vi.fn(),
      onCreated: (id) => { createdIds.push(id); },
      onDeleted: vi.fn(),
    });
    return null;
  }

  const root = createRoot(document.createElement('div'));
  act(() => root.render(createElement(QueryClientProvider, { client }, createElement(Harness))));

  await act(async () => api.onCreate());
  expect(createCharacter).not.toHaveBeenCalled();
  expect(createdIds).toHaveLength(1);
  const newId = createdIds[0];

  const cachedAfterCreate = client.getQueryData<InfiniteData<Character[]>>(['characters', 'book'])!.pages[0];
  expect(cachedAfterCreate).toHaveLength(1);
  expect(cachedAfterCreate[0].id).toBe(newId);
  currentChars = cachedAfterCreate;
  act(() => root.render(createElement(QueryClientProvider, { client }, createElement(Harness))));

  let updateRes!: { character?: Character; offline: boolean };
  await act(async () => {
    updateRes = await api.onUpdate(newId, { name: 'Елена', quote: 'Ветер перемен' });
  });
  expect(updateCharacter).not.toHaveBeenCalled();
  expect(updateRes.offline).toBe(true);

  const outboxItem = await getOutboxItem(offlineCharacters.key(newId));
  expect(outboxItem?.kind).toBe('character_create');
  if (outboxItem?.kind === 'character_create') {
    expect(outboxItem.payload.name).toBe('Елена');
    expect(outboxItem.payload.quote).toBe('Ветер перемен');
  }

  // Удаление офлайн-созданного персонажа аннулирует character_create в outbox
  await act(async () => api.onDeleteConfirmed(newId));
  expect(deleteCharacter).not.toHaveBeenCalled();
  expect(await getOutboxItem(offlineCharacters.key(newId))).toBeNull();
  expect(client.getQueryData<InfiniteData<Character[]>>(['characters', 'book'])!.pages[0]).toHaveLength(0);

  act(() => root.unmount());
  client.clear();
  await clearOfflineStore();
});

it('пересчёт упоминаний получает имя до правки, а при удалении — имя удалённого', async () => {
  const sync = vi.mocked(syncCharacterAcrossAllChapters).mockResolvedValue(undefined);
  sync.mockClear();
  const client = new QueryClient();
  const before = { id: 'c', name: 'Мира Соколова', aliases: [] } as unknown as Character;
  let current = [before];
  updateCharacter.mockImplementation(async (id: string, patch: object) => ({ ...before, id, ...patch }));
  let api!: ReturnType<typeof useCharacterMutations>;
  function Harness() {
    api = useCharacterMutations({ bookId: 'book', userId: 'user', characters: current, cancelSave: vi.fn(), onError: vi.fn(), onCreated: vi.fn(), onDeleted: vi.fn() });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  const render = () => act(() => root.render(createElement(QueryClientProvider, { client }, createElement(Harness))));
  render();

  // Два нажатия клавиши подряд: кэш уже показывает новое имя, прежнее надо помнить.
  act(() => api.patchLocal('c', { name: 'Дарь' }));
  current = [{ ...before, name: 'Дарь' }];
  render();
  act(() => api.patchLocal('c', { name: 'Дарья' }));
  await act(async () => { await api.onUpdate('c', { name: 'Дарья' }); });
  expect(sync).toHaveBeenLastCalledWith('book', 'c', { name: 'Мира Соколова', aliases: [] });

  current = [{ ...before, name: 'Дарья' }];
  render();
  await act(async () => api.onDeleteConfirmed('c'));
  expect(sync).toHaveBeenLastCalledWith('book', 'c', { name: 'Дарья', aliases: [] });

  act(() => root.unmount()); client.clear();
});

it('ввод во время сохранения не подменяет прежнее имя ещё не сохранённым', async () => {
  const sync = vi.mocked(syncCharacterAcrossAllChapters).mockResolvedValue(undefined);
  sync.mockClear();
  const client = new QueryClient();
  const draft = { id: 'c', name: '', aliases: [] } as unknown as Character;
  let current = [draft];
  let api!: ReturnType<typeof useCharacterMutations>;
  function Harness() {
    api = useCharacterMutations({ bookId: 'book', userId: 'user', characters: current, cancelSave: vi.fn(), onError: vi.fn(), onCreated: vi.fn(), onDeleted: vi.fn() });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  const render = () => act(() => root.render(createElement(QueryClientProvider, { client }, createElement(Harness))));
  const type = (name: string) => {
    act(() => api.patchLocal('c', { name }));
    current = [{ ...draft, name }];
    render();
  };
  let finishFirst!: () => void;
  updateCharacter.mockImplementationOnce((id: string, patch: object) =>
    new Promise((resolve) => { finishFirst = () => resolve({ ...draft, id, ...patch }); }));
  updateCharacter.mockImplementation(async (id: string, patch: object) => ({ ...draft, id, ...patch }));
  render();

  type('Мир');
  let first!: Promise<unknown>;
  await act(async () => { first = api.onUpdate('c', { name: 'Мир' }); });
  type('Мира Соколова'); // набрано, пока «Мир» ещё сохраняется
  await act(async () => { finishFirst(); await first; });
  await act(async () => { await api.onUpdate('c', { name: 'Мира Соколова' }); });

  expect(sync).toHaveBeenLastCalledWith('book', 'c', { name: 'Мир', aliases: [] });
  act(() => root.unmount()); client.clear();
});
