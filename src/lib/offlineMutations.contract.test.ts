// @vitest-environment jsdom
// Контрактные тесты правила «сеть сейчас или outbox»: одни и те же поведенческие случаи
// прогоняются против каждого адаптера сущности (хронология, заметки, персонажи, главы, сцены)
// и онлайн-сущностей карты. Сеть и репозитории подменены, outbox — настоящий (в памяти).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient, type InfiniteData, type QueryKey } from '@tanstack/react-query';

const net = vi.hoisted(() => ({
  createNote: vi.fn(), updateNote: vi.fn(), deleteNote: vi.fn(), reorderNotes: vi.fn(),
  createTimelineEvent: vi.fn(), updateTimelineEvent: vi.fn(), deleteTimelineEvent: vi.fn(), reorderTimelineEvents: vi.fn(),
  createCharacter: vi.fn(), updateCharacter: vi.fn(), deleteCharacter: vi.fn(),
  createChapter: vi.fn(), updateChapter: vi.fn(), reorderChapters: vi.fn(),
  createDraftScene: vi.fn(), updateDraftScene: vi.fn(), deleteDraftScene: vi.fn(),
  createLocation: vi.fn(), updateLocation: vi.fn(), deleteLocation: vi.fn(),
  createStamp: vi.fn(), updateStamp: vi.fn(), deleteStamp: vi.fn(),
  createConnection: vi.fn(), updateConnection: vi.fn(), deleteConnection: vi.fn(),
  createArticle: vi.fn(), updateArticle: vi.fn(), deleteArticle: vi.fn(),
}));

vi.mock('./supabase', () => ({ supabase: {}, ensureAuthReady: vi.fn() }));
vi.mock('./notes', () => ({
  createNote: (...a: unknown[]) => net.createNote(...a),
  updateNote: (...a: unknown[]) => net.updateNote(...a),
  deleteNote: (...a: unknown[]) => net.deleteNote(...a),
  reorderNotes: (...a: unknown[]) => net.reorderNotes(...a),
}));
vi.mock('./encyclopedia', () => ({
  createArticle: (...a: unknown[]) => net.createArticle(...a),
  updateArticle: (...a: unknown[]) => net.updateArticle(...a),
  deleteArticle: (...a: unknown[]) => net.deleteArticle(...a),
}));
vi.mock('./timeline', async (orig) => ({
  ...(await orig<typeof import('./timeline')>()),
  createTimelineEvent: (...a: unknown[]) => net.createTimelineEvent(...a),
  updateTimelineEvent: (...a: unknown[]) => net.updateTimelineEvent(...a),
  deleteTimelineEvent: (...a: unknown[]) => net.deleteTimelineEvent(...a),
  reorderTimelineEvents: (...a: unknown[]) => net.reorderTimelineEvents(...a),
}));
vi.mock('./characters', () => ({
  createCharacter: (...a: unknown[]) => net.createCharacter(...a),
  updateCharacter: (...a: unknown[]) => net.updateCharacter(...a),
  deleteCharacter: (...a: unknown[]) => net.deleteCharacter(...a),
}));
vi.mock('./chapters', () => ({
  createChapter: (...a: unknown[]) => net.createChapter(...a),
  updateChapter: (...a: unknown[]) => net.updateChapter(...a),
  reorderChapters: (...a: unknown[]) => net.reorderChapters(...a),
}));
vi.mock('./draftScenes', () => ({
  createDraftScene: (...a: unknown[]) => net.createDraftScene(...a),
  updateDraftScene: (...a: unknown[]) => net.updateDraftScene(...a),
  deleteDraftScene: (...a: unknown[]) => net.deleteDraftScene(...a),
}));
vi.mock('./locations', () => ({
  createLocation: (...a: unknown[]) => net.createLocation(...a),
  updateLocation: (...a: unknown[]) => net.updateLocation(...a),
  deleteLocation: (...a: unknown[]) => net.deleteLocation(...a),
}));
vi.mock('./mapStamps', () => ({
  createStamp: (...a: unknown[]) => net.createStamp(...a),
  updateStamp: (...a: unknown[]) => net.updateStamp(...a),
  deleteStamp: (...a: unknown[]) => net.deleteStamp(...a),
}));
vi.mock('./connections', () => ({
  createConnection: (...a: unknown[]) => net.createConnection(...a),
  updateConnection: (...a: unknown[]) => net.updateConnection(...a),
  deleteConnection: (...a: unknown[]) => net.deleteConnection(...a),
}));

import {
  articlesAdapter, articlesMutations,
  chaptersAdapter, chaptersMutations, charactersAdapter, charactersMutations, connectionsAdapter, connectionsMutations,
  draftsAdapter, draftsMutations, locationsAdapter, locationsMutations, notesAdapter, notesMutations,
  stampsAdapter, stampsMutations, timelineAdapter, timelineMutations,
} from './offlineAdapters';
import type { EntityAdapter, EntityMutations, MutationEnv } from './offlineMutations';
import {
  clearOfflineStore,
  ensureOfflineStoreOwner,
  getOutboxItem,
  listOutboxItems,
  resetOfflineStoreLaunchForTest,
} from './offlineStore';
import { offlineArticles, offlineChapters, offlineCharacters, offlineDrafts, offlineNotes, offlineTimeline } from './offlineEntities';
import { DbError } from './repository';

const BOOK = 'b1';
const USER = 'u1';

function setOnline(online: boolean): void {
  Object.defineProperty(navigator, 'onLine', { value: online, configurable: true, writable: true });
}
const goesOffline = () => setOnline(false);
const networkError = () => new TypeError('Failed to fetch');
/** Так supabase-js + repository отдают оборванный fetch: DbError с пустым code, navigator.onLine остаётся true. */
const fetchFailedOnline = () => Object.assign(new Error('[t] TypeError: Failed to fetch'), { code: '' });
const serverError = () => Object.assign(new Error('new row violates row-level security policy'), { code: '42501' });

interface EntityCase {
  name: string;
  adapter: EntityAdapter<any, any, any>;
  mutations: EntityMutations<any, any, any>;
  infinite?: boolean;
  /** Поле строки, которое меняет тест, и два значения. */
  field: string;
  values: [string, string];
  row(id: string, position: number): Record<string, unknown>;
  payload(id: string): Record<string, unknown>;
  net: { create: Mock; update: Mock; remove?: Mock; reorder?: Mock };
  /** Принимает ли кэш ответ сервера (главы оставляют updated_at автосохранению). */
  confirms: boolean;
  /** Обязательные поля правки помимо `field` (заметка всегда правится целиком: вид + текст). */
  extra?: Record<string, unknown>;
}
type Mock = ReturnType<typeof vi.fn>;
/** Сущность с очередью: офлайн-случаи прогоняются только по ним, онлайн-случаи карты — по `mapCases`. */
interface OfflineEntityCase extends EntityCase {
  offline: { key(id: string): string; kinds: { create: string; update: string; delete: string } };
}

const base = { book_id: BOOK, user_id: USER, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' };

const cases: OfflineEntityCase[] = [
  {
    name: 'articles', adapter: articlesAdapter, mutations: articlesMutations,
    offline: { key: offlineArticles.key, kinds: { create: 'article_create', update: 'article_update', delete: 'article_delete' } },
    field: 'title', values: ['Первая', 'Вторая'],
    row: (id) => ({ ...base, id, title: 'Статья', aliases: [], category: null, body: '', match_lowercase: true }),
    payload: (id) => ({ id, title: 'Статья', aliases: ['Другое'], category: 'Улики', body: 'Описание', match_lowercase: false }),
    net: { create: net.createArticle, update: net.updateArticle, remove: net.deleteArticle },
    confirms: true,
  },
  {
    name: 'timeline', adapter: timelineAdapter, mutations: timelineMutations,
    offline: { key: offlineTimeline.key, kinds: { create: 'timeline_create', update: 'timeline_update', delete: 'timeline_delete' } },
    field: 'title', values: ['Первый', 'Второй'],
    row: (id, position) => ({ ...base, id, position, era: '', title: 'Событие', description: '', type: 'plot', chapter_id: null }),
    payload: (id) => ({ id, era: '', title: 'Событие', description: '', type: 'plot', chapter_id: null, position: 2 }),
    net: { create: net.createTimelineEvent, update: net.updateTimelineEvent, remove: net.deleteTimelineEvent, reorder: net.reorderTimelineEvents },
    confirms: true,
  },
  {
    name: 'notes', adapter: notesAdapter, mutations: notesMutations,
    offline: { key: offlineNotes.key, kinds: { create: 'note_create', update: 'note_update', delete: 'note_delete' } },
    field: 'text', values: ['Первая', 'Вторая'],
    row: (id, position) => ({ id, book_id: BOOK, user_id: USER, created_at: base.created_at, chapter_id: null, kind: 'idea', text: 'Заметка', custom_label: null, custom_color: null, position }),
    payload: (id) => ({ id, kind: 'idea', text: 'Заметка', position: 0, custom_label: null, custom_color: null, chapter_id: null }),
    net: { create: net.createNote, update: net.updateNote, remove: net.deleteNote, reorder: net.reorderNotes },
    confirms: true,
    extra: { kind: 'idea', custom_label: null, custom_color: null },
  },
  {
    name: 'characters', adapter: charactersAdapter, mutations: charactersMutations, infinite: true,
    offline: { key: offlineCharacters.key, kinds: { create: 'character_create', update: 'character_update', delete: 'character_delete' } },
    field: 'name', values: ['Елена', 'Мария'],
    row: (id, position) => ({ ...base, id, position, name: '', role: 'protagonist', age: null, quote: '', appearance: '', personality: '', interior_life: '', exterior_life: '', gap: '', backstory: '', notes: '', avatar_url: null, aliases: [] }),
    payload: (id) => ({ id, name: '', role: 'protagonist', position: 2, age: null, quote: '', appearance: '', personality: '', interior_life: '', exterior_life: '', gap: '', backstory: '', notes: '', avatar_url: null, aliases: [] }),
    net: { create: net.createCharacter, update: net.updateCharacter, remove: net.deleteCharacter },
    confirms: true,
  },
  {
    name: 'chapters', adapter: chaptersAdapter, mutations: chaptersMutations,
    offline: { key: offlineChapters.key, kinds: { create: 'chapter_create', update: 'chapter_update', delete: 'chapter_delete' } },
    field: 'title', values: ['Глава первая', 'Глава вторая'],
    row: (id, position) => ({ ...base, id, position, title: 'Глава', synopsis: '', words: 0, status: 'draft' }),
    payload: (id) => ({ id, title: 'Глава', position: 2, content: '', words: 0, status: 'draft', synopsis: '' }),
    net: { create: net.createChapter, update: net.updateChapter, reorder: net.reorderChapters },
    confirms: false,
  },
  {
    name: 'drafts', adapter: draftsAdapter, mutations: draftsMutations,
    offline: { key: offlineDrafts.key, kinds: { create: 'draft_create', update: 'draft_update', delete: 'draft_delete' } },
    field: 'title', values: ['Сцена А', 'Сцена Б'],
    row: (id, position) => ({ ...base, id, position, title: 'Сцена', content: '', words: 0 }),
    payload: (id) => ({ id, title: 'Сцена', content: '', words: 0, position: 2 }),
    net: { create: net.createDraftScene, update: net.updateDraftScene, remove: net.deleteDraftScene },
    confirms: true,
  },
];

const mapCases: EntityCase[] = [
  {
    name: 'locations', adapter: locationsAdapter, mutations: locationsMutations,
    field: 'name', values: ['Город', 'Река'],
    row: (id, position) => ({ ...base, id, position, name: '', type: 'city', x: 0.1, y: 0.1 }),
    payload: () => ({ position: 2, x: 0.5, y: 0.5 }),
    net: { create: net.createLocation, update: net.updateLocation, remove: net.deleteLocation },
    confirms: true,
  },
  {
    name: 'stamps', adapter: stampsAdapter, mutations: stampsMutations,
    field: 'size', values: ['2', '3'],
    row: (id, position) => ({ ...base, id, position, type: 'tree', x: 0.1, y: 0.1, size: '1' }),
    payload: () => ({ type: 'tree', x: 0.5, y: 0.5 }),
    net: { create: net.createStamp, update: net.updateStamp, remove: net.deleteStamp },
    confirms: true,
  },
  {
    name: 'connections', adapter: connectionsAdapter, mutations: connectionsMutations,
    field: 'label', values: ['Дорога', 'Тропа'],
    row: (id) => ({ ...base, id, from_id: 'l1', to_id: 'l2', label: '', style: 'road' }),
    payload: () => ({ fromId: 'l1', toId: 'l2' }),
    net: { create: net.createConnection, update: net.updateConnection, remove: net.deleteConnection },
    confirms: true,
  },
];

let qc: QueryClient;
const env = (over: Partial<MutationEnv> = {}): MutationEnv => ({ queryClient: qc, bookId: BOOK, ...over });

function key(c: EntityCase): QueryKey { return c.adapter.key(BOOK); }
function seed(c: EntityCase): void {
  const rows = [c.row('a', 0), c.row('b', 1)];
  qc.setQueryData(key(c), c.infinite ? ({ pages: [rows], pageParams: [0] } as InfiniteData<unknown[]>) : rows);
}
function read(c: EntityCase): any[] {
  const data = qc.getQueryData<any>(key(c));
  return c.infinite ? (data?.pages.flat() ?? []) : (data ?? []);
}
const patchOf = (c: EntityCase, i: number): any => ({ ...c.extra, [c.field]: c.values[i] });
const find = (c: EntityCase, id: string) => read(c).find((r) => r.id === id);

beforeEach(async () => {
  // Случай, вышедший по условию без единой проверки, не должен считаться пройденным.
  expect.hasAssertions();
  await clearOfflineStore();
  Object.values(net).forEach((fn) => fn.mockReset());
  setOnline(true);
  qc = new QueryClient();
});

describe.each(cases)('контракт мутаций: $name', (c) => {
  const patch = (value: string) => ({ ...c.extra, [c.field]: value });
  const serverRow = (id: string, value: string, extra: Record<string, unknown> = {}) => ({ ...c.row(id, 0), [c.field]: value, ...extra });
  const outbox = (id: string) => getOutboxItem(c.offline.key(id));

  describe('update', () => {
    it('онлайн: оптимистичный патч, запись в репозиторий, очередь не используется', async () => {
      seed(c);
      c.net.update.mockResolvedValue(serverRow('a', 'С сервера', { updated_at: '2026-02-02T00:00:00Z' }));
      const res = await c.mutations.update(env(), 'a', patch(c.values[0]));
      expect(res.offline).toBe(false);
      expect(c.net.update).toHaveBeenCalledTimes(1);
      expect(find(c, 'a')[c.field]).toBe(c.confirms ? 'С сервера' : c.values[0]);
      expect(await listOutboxItems(BOOK)).toHaveLength(0);
    });

    it('не затирает допечатанное за время запроса (merge без «эха»)', async () => {
      seed(c);
      c.net.update.mockImplementation(async () => {
        c.mutations.patchCache(env(), 'a', patch(c.values[1]));
        return serverRow('a', 'нормализовано', { updated_at: '2026-02-02T00:00:00Z' });
      });
      await c.mutations.update(env(), 'a', patch(c.values[0]));
      expect(find(c, 'a')[c.field]).toBe(c.values[1]);
      if (c.confirms) expect(find(c, 'a').updated_at).toBe('2026-02-02T00:00:00Z');
      else expect(find(c, 'a').updated_at).toBe(base.updated_at);
    });

    it('сеть недоступна: кэш обновлён, правка в outbox, репозиторий не вызывается', async () => {
      seed(c);
      goesOffline();
      const res = await c.mutations.update(env(), 'a', patch(c.values[0]));
      expect(res.offline).toBe(true);
      expect(c.net.update).not.toHaveBeenCalled();
      expect(find(c, 'a')[c.field]).toBe(c.values[0]);
      expect((await outbox('a'))?.kind).toBe(c.offline.kinds.update);
    });

    it('офлайн-сессия при «живом» navigator: тоже в outbox', async () => {
      seed(c);
      const res = await c.mutations.update(env({ isOfflineSession: true }), 'a', patch(c.values[0]));
      expect(res.offline).toBe(true);
      expect(c.net.update).not.toHaveBeenCalled();
      expect((await outbox('a'))?.kind).toBe(c.offline.kinds.update);
    });

    it('сущность ещё в очереди: правка идёт в очередь даже при сети', async () => {
      seed(c);
      goesOffline();
      await c.mutations.create(env(), { userId: USER, payload: c.payload('n1') });
      setOnline(true);
      const res = await c.mutations.update(env(), 'n1', patch(c.values[0]));
      expect(res.offline).toBe(true);
      expect(c.net.update).not.toHaveBeenCalled();
      expect((await outbox('n1'))?.kind).toBe(c.offline.kinds.create);
    });

    it('сбой сети во время запроса: правка уходит в outbox, ошибки нет', async () => {
      seed(c);
      c.net.update.mockImplementation(async () => { goesOffline(); throw networkError(); });
      const res = await c.mutations.update(env(), 'a', patch(c.values[0]));
      expect(res.offline).toBe(true);
      expect((await outbox('a'))?.kind).toBe(c.offline.kinds.update);
    });

    it('fetch оборвался, а navigator.onLine === true: правка уходит в outbox, а не теряется', async () => {
      seed(c);
      c.net.update.mockRejectedValue(fetchFailedOnline());
      const res = await c.mutations.update(env(), 'a', patch(c.values[0]));
      expect(res.offline).toBe(true);
      expect(navigator.onLine).toBe(true);
      expect(find(c, 'a')[c.field]).toBe(c.values[0]);
      expect((await outbox('a'))?.kind).toBe(c.offline.kinds.update);
    });

    it('настоящая ошибка (RLS) при живой сети пробрасывается и в очередь не прячется', async () => {
      seed(c);
      c.net.update.mockRejectedValue(serverError());
      await expect(c.mutations.update(env(), 'a', patch(c.values[0]))).rejects.toThrow('row-level security');
      expect(await listOutboxItems(BOOK)).toHaveLength(0);
      if (c.adapter.onError === 'keep') expect(find(c, 'a')[c.field]).toBe(c.values[0]);
      else expect(qc.getQueryState(key(c))?.isInvalidated).toBe(true);
    });
  });

  describe('create', () => {
    it('онлайн: клиентский id уходит на сервер, строка попадает в кэш', async () => {
      seed(c);
      c.net.create.mockImplementation(async () => c.row('srv', 2));
      const { row, offline } = await c.mutations.create(env(), { userId: USER, payload: c.payload('n1') });
      expect(offline).toBe(false);
      expect(c.net.create).toHaveBeenCalledTimes(1);
      expect(find(c, row.id)).toBeDefined();
      expect(await listOutboxItems(BOOK)).toHaveLength(0);
    });

    it('сеть недоступна: локальная строка в кэше и create в outbox', async () => {
      seed(c);
      goesOffline();
      const { row, offline } = await c.mutations.create(env(), { userId: USER, payload: c.payload('n1') });
      expect(offline).toBe(true);
      expect(row.id).toBe('n1');
      expect(c.net.create).not.toHaveBeenCalled();
      expect(find(c, 'n1')).toBeDefined();
      expect((await outbox('n1'))?.kind).toBe(c.offline.kinds.create);
    });

    it('сбой сети при создании: создание уходит в outbox с тем же id', async () => {
      seed(c);
      c.net.create.mockImplementation(async () => { goesOffline(); throw networkError(); });
      const { row, offline } = await c.mutations.create(env(), { userId: USER, payload: c.payload('n1') });
      expect(offline).toBe(true);
      expect(row.id).toBe('n1');
      expect((await outbox('n1'))?.kind).toBe(c.offline.kinds.create);
    });

    it('fetch оборвался при живом navigator: создание уходит в outbox с тем же id', async () => {
      seed(c);
      c.net.create.mockRejectedValue(fetchFailedOnline());
      const { row, offline } = await c.mutations.create(env(), { userId: USER, payload: c.payload('n1') });
      expect(offline).toBe(true);
      expect(row.id).toBe('n1');
      expect((await outbox('n1'))?.kind).toBe(c.offline.kinds.create);
    });

    it('настоящая ошибка при создании пробрасывается, кэш не меняется', async () => {
      seed(c);
      c.net.create.mockRejectedValue(serverError());
      await expect(c.mutations.create(env(), { userId: USER, payload: c.payload('n1') })).rejects.toThrow();
      expect(read(c)).toHaveLength(2);
      expect(await listOutboxItems(BOOK)).toHaveLength(0);
    });
  });

  describe('remove', () => {
    const removable = !!c.net.remove;
    (removable ? it : it.skip)('онлайн: удаление на сервере, строка уходит из кэша', async () => {
      seed(c);
      c.net.remove!.mockResolvedValue(undefined);
      const res = await c.mutations.remove(env(), 'a');
      expect(res.offline).toBe(false);
      expect(c.net.remove).toHaveBeenCalledWith('a');
      expect(find(c, 'a')).toBeUndefined();
    });

    (removable ? it : it.skip)('сеть недоступна: tombstone в outbox', async () => {
      seed(c);
      goesOffline();
      const res = await c.mutations.remove(env(), 'a');
      expect(res.offline).toBe(true);
      expect(c.net.remove).not.toHaveBeenCalled();
      expect((await outbox('a'))?.kind).toBe(c.offline.kinds.delete);
    });

    (removable ? it : it.skip)('созданная офлайн и удалённая до отправки сущность аннулируется без сетевых вызовов', async () => {
      seed(c);
      goesOffline();
      await c.mutations.create(env(), { userId: USER, payload: c.payload('n1') });
      await c.mutations.remove(env(), 'n1');
      expect(await outbox('n1')).toBeNull();
      expect(c.net.remove).not.toHaveBeenCalled();
    });

    (removable ? it : it.skip)('сбой сети при удалении: tombstone в outbox', async () => {
      seed(c);
      c.net.remove!.mockImplementation(async () => { goesOffline(); throw networkError(); });
      const res = await c.mutations.remove(env(), 'a');
      expect(res.offline).toBe(true);
      expect((await outbox('a'))?.kind).toBe(c.offline.kinds.delete);
    });

    (removable ? it : it.skip)('fetch оборвался при живом navigator: tombstone в outbox', async () => {
      seed(c);
      c.net.remove!.mockRejectedValue(fetchFailedOnline());
      const res = await c.mutations.remove(env(), 'a');
      expect(res.offline).toBe(true);
      expect((await outbox('a'))?.kind).toBe(c.offline.kinds.delete);
    });

    (removable ? it : it.skip)('настоящая ошибка: строка возвращается в кэш, ошибка пробрасывается', async () => {
      seed(c);
      c.net.remove!.mockRejectedValue(serverError());
      await expect(c.mutations.remove(env(), 'a')).rejects.toThrow('row-level security');
      expect(find(c, 'a')).toBeDefined();
      expect(await listOutboxItems(BOOK)).toHaveLength(0);
    });

    const keptDeleteStorageKey = (id: string) => `as-draft:delete:${c.offline.kinds.delete.slice(0, -'_delete'.length)}:${id}`;

    (removable ? it : it.skip)('B-61: синхронно пишет keepDelete и стирает при успехе и настоящей ошибке сервера', async () => {
      seed(c);
      let keptDuringRequest: string | null = null;
      c.net.remove!.mockImplementationOnce(async () => {
        keptDuringRequest = localStorage.getItem(keptDeleteStorageKey('a'));
      });
      await c.mutations.remove(env(), 'a');
      expect(keptDuringRequest).not.toBeNull();
      expect(localStorage.getItem(keptDeleteStorageKey('a'))).toBeNull();

      seed(c);
      c.net.remove!.mockRejectedValueOnce(serverError());
      await expect(c.mutations.remove(env(), 'a')).rejects.toThrow('row-level security');
      expect(localStorage.getItem(keptDeleteStorageKey('a'))).toBeNull();
    });

    (removable ? it : it.skip)('B-61: PostgREST и DbError AbortError переводят удаление в outbox', async () => {
      seed(c);
      c.net.remove!.mockRejectedValueOnce({ message: 'AbortError: The user aborted a request.', code: '' });
      const res1 = await c.mutations.remove(env(), 'a');
      expect(res1.offline).toBe(true);
      expect((await outbox('a'))?.kind).toBe(c.offline.kinds.delete);

      c.net.remove!.mockRejectedValueOnce(new DbError('AbortError: signal is aborted without reason', '', c.name));
      const res2 = await c.mutations.remove(env(), 'b');
      expect(res2.offline).toBe(true);
      expect((await outbox('b'))?.kind).toBe(c.offline.kinds.delete);
    });

    (removable ? it : it.skip)('B-61: перезагрузка до ответа remove восстанавливает удаление в outbox', async () => {
      await ensureOfflineStoreOwner(USER);
      seed(c);
      c.net.remove!.mockImplementationOnce(() => new Promise<void>(() => {}));
      void c.mutations.remove(env(), 'a');
      expect(localStorage.getItem(keptDeleteStorageKey('a'))).not.toBeNull();

      resetOfflineStoreLaunchForTest();
      await ensureOfflineStoreOwner(USER);
      expect((await outbox('a'))?.kind).toBe(c.offline.kinds.delete);
    });
  });

  const reorderable = !!c.net.reorder;
  describe.skipIf(!reorderable)('reorder', () => {
    const swapped = () => [c.row('b', 0), c.row('a', 1)];
    const prev = () => [c.row('a', 0), c.row('b', 1)];

    it('онлайн: на сервер уходят позиции, кэш получает новый порядок', async () => {
      seed(c);
      c.net.reorder!.mockResolvedValue(undefined);
      await c.mutations.reorder(env(), swapped(), prev());
      expect(c.net.reorder).toHaveBeenCalledWith([{ id: 'b', position: 0 }, { id: 'a', position: 1 }]);
      expect(read(c).map((r) => r.id)).toEqual(['b', 'a']);
      expect(await listOutboxItems(BOOK)).toHaveLength(0);
    });

    it('сеть недоступна: новый порядок ставится в outbox позиционными правками', async () => {
      seed(c);
      goesOffline();
      const res = await c.mutations.reorder(env(), swapped(), prev());
      expect(res.offline).toBe(true);
      expect(c.net.reorder).not.toHaveBeenCalled();
      expect(read(c).map((r) => r.id)).toEqual(['b', 'a']);
      for (const [id, position] of [['b', 0], ['a', 1]] as const) {
        const item = await outbox(id);
        expect(item?.kind).toBe(c.offline.kinds.update);
        expect((item as unknown as { patch: { position: number } }).patch.position).toBe(position);
      }
    });

    it('офлайн-сессия: порядок тоже в outbox', async () => {
      seed(c);
      await c.mutations.reorder(env({ isOfflineSession: true }), swapped(), prev());
      expect(c.net.reorder).not.toHaveBeenCalled();
      expect((await outbox('a'))?.kind).toBe(c.offline.kinds.update);
    });

    it('сбой сети при перестановке: порядок уходит в outbox', async () => {
      seed(c);
      c.net.reorder!.mockImplementation(async () => { goesOffline(); throw networkError(); });
      const res = await c.mutations.reorder(env(), swapped(), prev());
      expect(res.offline).toBe(true);
      expect((await outbox('b'))?.kind).toBe(c.offline.kinds.update);
    });

    it('fetch оборвался при живом navigator: порядок уходит в outbox', async () => {
      seed(c);
      c.net.reorder!.mockRejectedValue(fetchFailedOnline());
      const res = await c.mutations.reorder(env(), swapped(), prev());
      expect(res.offline).toBe(true);
      expect((await outbox('b'))?.kind).toBe(c.offline.kinds.update);
      expect((await outbox('a'))?.kind).toBe(c.offline.kinds.update);
    });

    it('настоящая ошибка: пробрасывается, список перечитывается', async () => {
      seed(c);
      c.net.reorder!.mockRejectedValue(serverError());
      await expect(c.mutations.reorder(env(), swapped(), prev())).rejects.toThrow('row-level security');
      expect(qc.getQueryState(key(c))?.isInvalidated).toBe(true);
      expect(await listOutboxItems(BOOK)).toHaveLength(0);
    });
  });
});

describe.each(mapCases)('онлайн-сущность карты: $name', (c) => {
  it('оптимистичный патч, merge ответа и ошибка без очереди', async () => {
    seed(c);
    c.net.update.mockResolvedValue({ ...c.row('a', 0), [c.field]: 'С сервера' });
    await c.mutations.update(env(), 'a', { [c.field]: c.values[0] });
    expect(find(c, 'a')[c.field]).toBe('С сервера');

    c.net.update.mockRejectedValue(serverError());
    await expect(c.mutations.update(env(), 'a', { [c.field]: c.values[1] })).rejects.toThrow();
    expect(await listOutboxItems(BOOK)).toHaveLength(0);
  });

  it('сбой сети при правке остаётся ошибкой, очереди нет', async () => {
    seed(c);
    c.net.update.mockImplementation(async () => { goesOffline(); throw networkError(); });
    await expect(c.mutations.update(env(), 'a', { [c.field]: c.values[0] })).rejects.toThrow('Failed to fetch');
    expect(await listOutboxItems(BOOK)).toHaveLength(0);
  });

  it('создание и удаление идут только на сервер, даже без сети', async () => {
    seed(c);
    goesOffline();
    c.net.create.mockRejectedValue(networkError());
    await expect(c.mutations.create(env(), { userId: USER, payload: c.payload('x') })).rejects.toThrow('Failed to fetch');
    c.net.remove!.mockRejectedValue(networkError());
    await expect(c.mutations.remove(env(), 'a')).rejects.toThrow('Failed to fetch');
    expect(find(c, 'a')).toBeDefined();
    expect(await listOutboxItems(BOOK)).toHaveLength(0);
  });
});

describe.each<EntityCase>([...cases, ...mapCases].filter((c) => c.net.remove))('сбой удаления: $name', (c) => {
  const seedThree = () => {
    const rows = [c.row('a', 0), c.row('b', 1), c.row('d', 2)];
    qc.setQueryData(key(c), c.infinite ? { pages: [rows.slice(0, 2), rows.slice(2)], pageParams: [0, 1] } : rows);
  };
  const ids = () => read(c).map((r) => r.id);

  it('возвращает строку на её место', async () => {
    seedThree();
    c.net.remove!.mockRejectedValueOnce(serverError());
    await expect(c.mutations.remove(env(), 'b')).rejects.toThrow('row-level security');
    expect(ids()).toEqual(['a', 'b', 'd']);
    if (c.infinite) expect(qc.getQueryData<InfiniteData<{ id: string }[]>>(key(c))!.pages.map((p) => p.map((r) => r.id))).toEqual([['a', 'b'], ['d']]);
  });

  // Снимок второго удаления первой строки уже не видит: без неё порядок не восстановить.
  it.each([
    { order: ['a', 'b'], fails: ['a', 'b'] }, { order: ['a', 'b'], fails: ['b', 'a'] },
    { order: ['b', 'd'], fails: ['b', 'd'] }, { order: ['b', 'd'], fails: ['d', 'b'] },
    { order: ['d', 'b', 'a'], fails: ['b', 'd', 'a'] },
  ])('несколько отклонённых удалений сразу не меняют порядок: $order, ошибки $fails', async ({ order, fails }) => {
    seedThree();
    const reject: Record<string, (e: Error) => void> = {};
    c.net.remove!.mockImplementation((id: string) => new Promise((_, no) => { reject[id] = no; }));
    const pending = Object.fromEntries(order.map((id) => [id, c.mutations.remove(env(), id)]));
    await vi.waitFor(() => expect(Object.keys(reject)).toHaveLength(order.length));
    for (const id of fails) {
      reject[id](serverError());
      await expect(pending[id]).rejects.toThrow('row-level security');
    }
    expect(ids()).toEqual(['a', 'b', 'd']);
  });

  it('удалённая строка не возвращается, когда отклонено другое удаление', async () => {
    seedThree();
    const settle: Record<string, { ok: () => void; no: (e: Error) => void }> = {};
    c.net.remove!.mockImplementation((id: string) => new Promise<void>((ok, no) => { settle[id] = { ok, no }; }));
    const first = c.mutations.remove(env(), 'a');
    const second = c.mutations.remove(env(), 'b');
    await vi.waitFor(() => expect(Object.keys(settle)).toHaveLength(2));
    settle.a.ok();
    await first;
    settle.b.no(serverError());
    await expect(second).rejects.toThrow('row-level security');
    expect(ids()).toEqual(['b', 'd']);
  });

  it('не отменяет то, что автор сделал, пока запрос шёл', async () => {
    seedThree();
    let fail: (e: Error) => void = () => {};
    c.net.remove!.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const failed = c.mutations.remove(env(), 'a');
    c.net.remove!.mockResolvedValueOnce(undefined);
    await c.mutations.remove(env(), 'b');
    c.adapter.cache.update(qc, key(c), 'd', { [c.field]: c.values[1] });
    c.adapter.cache.add(qc, key(c), c.row('new', 3), 'append');
    fail(serverError());
    await expect(failed).rejects.toThrow('row-level security');
    expect(ids()).toEqual(['a', 'd', 'new']);
    expect(find(c, 'd')[c.field]).toBe(c.values[1]);
  });
});

describe('запрос, ответивший после выхода из аккаунта', () => {
  const payload = { id: 'x', era: '', title: 'Текст автора', description: '', type: 'plot', chapter_id: null, position: 0 };
  it('успешный create не возвращает строку в очищенный кэш', async () => {
    let done!: (row: unknown) => void;
    net.createTimelineEvent.mockImplementationOnce(() => new Promise((ok) => { done = ok; }));
    const pending = timelineMutations.create(env(), { userId: USER, payload: payload as never });
    await vi.waitFor(() => expect(net.createTimelineEvent).toHaveBeenCalled());
    await clearOfflineStore();
    done({ ...payload, book_id: BOOK });
    await pending;
    expect(qc.getQueryData(timelineAdapter.key(BOOK))).toBeUndefined();
  });

  it.each([
    ['create', net.createTimelineEvent, () => timelineMutations.create(env(), { userId: USER, payload: payload as never })],
    ['update', net.updateTimelineEvent, () => timelineMutations.update(env(), 'a', { title: 'Текст автора' })],
    ['remove', net.deleteTimelineEvent, () => timelineMutations.remove(env(), 'a')],
    ['batch', net.reorderTimelineEvents, () => timelineMutations.batch(env(), [{ id: 'a', patch: { position: 1 } }])],
  ])('%s не возвращает данные в очередь на устройстве', async (_name, request, run) => {
    setOnline(true);
    let fail!: (e: Error) => void;
    request.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
    const pending = run().catch(() => {});
    await vi.waitFor(() => expect(request).toHaveBeenCalled());
    await clearOfflineStore();
    fail(networkError());
    await pending;
    expect(await listOutboxItems()).toEqual([]);
  });
});

describe.each(cases)('пакет правок (T-52): $name', (c) => {
  const count = 300;
  const rows = () => Array.from({ length: count }, (_, i) => c.row(`r${i}`, i));
  const changes = () => rows().map((r, i) => ({ id: r.id as string, patch: { ...c.extra, [c.field]: `№ ${i}` } as any }));
  const fill = () => {
    // Две страницы: у персонажей правки должны дойти до обеих.
    const all = rows();
    qc.setQueryData(key(c), c.infinite ? { pages: [all.slice(0, 200), all.slice(200)], pageParams: [0, 1] } : all);
  };

  it('кэш обновляется один раз, а не по разу на строку', async () => {
    fill();
    let updates = 0;
    const stop = qc.getQueryCache().subscribe((e) => { if (e.type === 'updated' && e.action.type === 'success') updates += 1; });
    await c.mutations.batch(env(), changes(), { send: async () => {} });
    stop();
    expect(updates).toBe(1);
    expect(read(c).map((r) => r[c.field])).toEqual(rows().map((_, i) => `№ ${i}`));
  });

  it('без сети каждая правка в очереди, а прежние строки не задеты', async () => {
    setOnline(false);
    seed(c);
    await c.mutations.batch(env(), [{ id: 'b', patch: patchOf(c, 0) }], { send: async () => {} });
    expect(find(c, 'b')[c.field]).toBe(c.values[0]);
    expect(find(c, 'a')).toEqual(c.row('a', 0));
    expect((await listOutboxItems()).map((i) => i.kind)).toEqual([c.offline.kinds.update]);
  });
});
