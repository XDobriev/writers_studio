// Мутации сущностей книги в одном месте: «записать в сеть сейчас или поставить в outbox».
//
// Правило живёт здесь, а не в каждом хуке:
//  1. Офлайн-решение: сеть недоступна (navigator) ИЛИ офлайн-сессия ИЛИ сущность ещё
//     ждёт отправки в outbox (create/update на сервер ещё не ушёл).
//  2. Оптимистичный патч кэша React Query (простой список или infinite-страницы).
//  3. Очередь или вызов репозитория. Репозиторий — тонкий CRUD (ADR-0001), здесь он
//     только подставляется в `remote`.
//  4. Подтверждённая строка сервера вливается без «эха» (mergeConfirmed): поля, которые
//     пользователь допечатал за время запроса, не откатываются.
//  5. Сбой СЕТИ (браузер без сети или сам fetch упал при navigator.onLine === true) —
//     правка уходит в очередь и ошибкой не считается. Настоящая ошибка (RLS, валидация, DbError) пробрасывается вызывающему
//     — очередь её не прячет.
//
// Отличия сущностей (форма кэша, ключи, оффлайн-очередь, политика отката) — это
// конфигурация `EntityAdapter`, а не копии логики. Адаптеры — в offlineAdapters.ts.
// Отправку очереди выполняет offlineSync.

import { hashKey, type InfiniteData, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { mergeConfirmed, mergeConfirmedInList } from './cacheMerge';
import { isNavigatorOffline, isNetworkFailure, isRequestAborted } from './useOnlineStatus';
import type { OfflineEntity, OfflineEntityName } from './offlineEntities';
import {
  forgetKeptDelete,
  keepDeleteForNextLaunch,
  markDeleteInFlight,
  watchOfflineWipe,
  type OutboxDeleteItem,
} from './offlineStore';
import type { DeleteGuard } from './draftScenes';
import type { SeenText } from './longText';

// ─── Кэш: форма списка ──────────────────────────────────────────────────────

/** Операции над списком сущностей в кэше React Query; форма списка скрыта за интерфейсом. */
export interface ListCache<Row extends { id: string }> {
  find(qc: QueryClient, key: QueryKey, id: string): Row | undefined;
  update(qc: QueryClient, key: QueryKey, id: string, patch: Partial<Row>): void;
  /** Несколько правок за один проход и одно обновление кэша (T-52). */
  updateMany(qc: QueryClient, key: QueryKey, patches: ReadonlyMap<string, Partial<Row>>): void;
  all(qc: QueryClient, key: QueryKey): Row[];
  /** Влить ответ сервера без «эха» (см. cacheMerge). */
  confirm(qc: QueryClient, key: QueryKey, server: Row, sent: Partial<Row>): void;
  add(qc: QueryClient, key: QueryKey, row: Row, placement: 'append' | 'prepend'): void;
  remove(qc: QueryClient, key: QueryKey, id: string): void;
  /**
   * `data` (содержимое кэша) со строкой `id` на её месте из `before` (список до удаления).
   * Остальное не трогаем: пока запрос шёл, автор мог создать, переименовать или удалить другое.
   */
  withRow(data: unknown, id: string, before: unknown): unknown;
  /** Заменить весь список (порядок после drag-and-drop). */
  replace(qc: QueryClient, key: QueryKey, rows: Row[]): void;
}

function patchRows<Row extends { id: string }>(rows: Row[], patches: ReadonlyMap<string, Partial<Row>>): Row[] {
  return rows.map((r) => (patches.has(r.id) ? { ...r, ...patches.get(r.id) } : r));
}

/** `rows` со строкой `id` из `before` сразу за ближайшей предыдущей соседкой, которая ещё на месте. */
function putBack<Row extends { id: string }>(rows: Row[], before: Row[], id: string): Row[] {
  const from = before.findIndex((r) => r.id === id);
  if (from < 0 || rows.some((r) => r.id === id)) return rows;
  let at = 0;
  for (let i = from - 1; i >= 0 && at === 0; i--) at = rows.findIndex((r) => r.id === before[i].id) + 1;
  return [...rows.slice(0, at), before[from], ...rows.slice(at)];
}

/** Обычный список `Row[]`. */
export function plainList<Row extends { id: string }>(): ListCache<Row> {
  return {
    find: (qc, key, id) => qc.getQueryData<Row[]>(key)?.find((r) => r.id === id),
    update: (qc, key, id, patch) => {
      qc.setQueryData<Row[]>(key, (prev) => (prev ? prev.map((r) => (r.id === id ? { ...r, ...patch } : r)) : prev));
    },
    updateMany: (qc, key, patches) => {
      qc.setQueryData<Row[]>(key, (prev) => (prev ? patchRows(prev, patches) : prev));
    },
    all: (qc, key) => qc.getQueryData<Row[]>(key) ?? [],
    confirm: (qc, key, server, sent) => {
      qc.setQueryData<Row[]>(key, (prev) => mergeConfirmedInList(prev, server, sent));
    },
    add: (qc, key, row, placement) => {
      qc.setQueryData<Row[]>(key, (prev) => (placement === 'prepend' ? [row, ...(prev ?? [])] : [...(prev ?? []), row]));
    },
    remove: (qc, key, id) => {
      qc.setQueryData<Row[]>(key, (prev) => (prev ? prev.filter((r) => r.id !== id) : prev));
    },
    withRow: (data, id, before) => (data && before ? putBack(data as Row[], before as Row[], id) : data),
    replace: (qc, key, rows) => {
      qc.setQueryData<Row[]>(key, rows);
    },
  };
}

/** `useInfiniteQuery` со страницами `Row[]` (персонажи). */
export function infinitePages<Row extends { id: string }>(): ListCache<Row> {
  type Data = InfiniteData<Row[]>;
  const mapPages = (prev: Data | undefined, fn: (page: Row[]) => Row[]): Data | undefined =>
    (prev ? { ...prev, pages: prev.pages.map(fn) } : prev);
  return {
    find: (qc, key, id) => qc.getQueryData<Data>(key)?.pages.flat().find((r) => r.id === id),
    update: (qc, key, id, patch) => {
      qc.setQueryData<Data>(key, (prev) => mapPages(prev, (page) => page.map((r) => (r.id === id ? { ...r, ...patch } : r))));
    },
    updateMany: (qc, key, patches) => {
      qc.setQueryData<Data>(key, (prev) => mapPages(prev, (page) => patchRows(page, patches)));
    },
    all: (qc, key) => qc.getQueryData<Data>(key)?.pages.flat() ?? [],
    confirm: (qc, key, server, sent) => {
      qc.setQueryData<Data>(key, (prev) => mapPages(prev, (page) =>
        page.map((r) => (r.id === server.id ? mergeConfirmed(r, server, sent) : r))));
    },
    add: (qc, key, row) => {
      qc.setQueryData<Data>(key, (prev) => {
        if (!prev) return { pages: [[row]], pageParams: [0] };
        const pages = [...prev.pages];
        pages[pages.length - 1] = [...pages[pages.length - 1], row];
        return { ...prev, pages };
      });
    },
    remove: (qc, key, id) => {
      qc.setQueryData<Data>(key, (prev) => mapPages(prev, (page) => page.filter((r) => r.id !== id)));
    },
    withRow: (data, id, before) => {
      const prev = data as Data | undefined;
      const pages = (before as Data | undefined)?.pages ?? [];
      const home = pages.findIndex((page) => page.some((r) => r.id === id));
      if (!prev || home < 0 || prev.pages.some((page) => page.some((r) => r.id === id))) return prev;
      const target = Math.min(home, prev.pages.length - 1);
      return { ...prev, pages: prev.pages.map((page, i) => (i === target ? putBack(page, pages[home], id) : page)) };
    },
    replace: () => {
      // Порядок персонажей вручную не меняется: страницы остаются серверными.
    },
  };
}

// ─── Офлайн-очередь сущности ────────────────────────────────────────────────

/** Узкий вид `OfflineEntity` для мутаций; `null` в адаптере — сущность только онлайн (карта). */
export interface OfflineQueue<Row extends { id: string }, Payload, Patch> {
  key?(id: string): string;
  isQueued(id: string): Promise<boolean>;
  queueCreate(bookId: string, payload: Payload): Promise<void>;
  /** `prev` — строка до правки (для `baseUpdatedAt` глав); `seen` — см. `UpdateOptions.seen`. */
  queueUpdate(bookId: string, id: string, patch: Patch, prev: Row | undefined, seen?: SeenText): Promise<void>;
  queueDelete(bookId: string, id: string, guard?: DeleteGuard): Promise<void>;
  keepDelete?(bookId: string, id: string, guard?: DeleteGuard): void;
  forgetKeptDelete?(id: string): void;
  toRow(payload: Payload, ctx: { bookId: string; userId: string; createdAt: string }): Row;
}

type CreateArg<E extends OfflineEntityName, Row extends { id: string }> = Parameters<OfflineEntity<E, Row>['queueCreate']>[1];
type UpdateArg<E extends OfflineEntityName, Row extends { id: string }> = Parameters<OfflineEntity<E, Row>['queueUpdate']>[2];

/** Строит очередь мутаций поверх `OfflineEntity`; `toFields` — когда запись обновления не `{ patch }`. */
export function queueFor<E extends OfflineEntityName, Row extends { id: string }, Patch extends object>(
  entity: OfflineEntity<E, Row>,
  toFields?: (patch: Patch, prev: Row | undefined) => UpdateArg<E, Row>,
): OfflineQueue<Row, CreateArg<E, Row>, Patch> {
  return {
    key: (id) => entity.key(id),
    isQueued: (id) => entity.isQueued(id),
    queueCreate: (bookId, payload) => entity.queueCreate(bookId, payload),
    queueUpdate: (bookId, id, patch, prev, seen) =>
      entity.queueUpdate(bookId, id, toFields
        ? toFields(patch, prev)
        : ({ patch, ...(seen && { seen }) } as unknown as UpdateArg<E, Row>)),
    // Из проверки удаления в очередь идёт только то, что переживает перезагрузку.
    queueDelete: (bookId, id, guard) => entity.queueDelete(bookId, id, guard && { seen: guard.seen }),
    keepDelete: (bookId, id, guard) => keepDeleteForNextLaunch({
      ...(guard?.seen ? { seen: guard.seen } : null),
      id: entity.key(id),
      kind: `${entity.name}_delete` as OutboxDeleteItem['kind'],
      entityId: id,
      bookId,
      queuedAt: Date.now(),
    } as OutboxDeleteItem),
    forgetKeptDelete: (id) => forgetKeptDelete(`${entity.name}_delete` as OutboxDeleteItem['kind'], id),
    toRow: (payload, ctx) => entity.toRow(payload, ctx),
  };
}

// ─── Адаптер сущности ───────────────────────────────────────────────────────

export interface EntityAdapter<Row extends { id: string }, Patch extends object, Payload> {
  key(bookId: string): QueryKey;
  cache: ListCache<Row>;
  /** Куда ставить новую строку в кэше. */
  placement: 'append' | 'prepend';
  /** `null` — онлайн-сущность: без очереди, сбой сети остаётся ошибкой. */
  queue: OfflineQueue<Row, Payload, Patch> | null;
  remote: {
    create?(bookId: string, userId: string, payload: Payload): Promise<Row>;
    update?(id: string, patch: Patch, seen?: SeenText): Promise<Row>;
    remove?(id: string, guard?: DeleteGuard): Promise<void>;
    reorder?(updates: { id: string; position: number }[]): Promise<void>;
  };
  /**
   * Что делать с кэшем при настоящей ошибке записи (не сбой сети):
   * `keep` — оставить набранное (вызывающий debounce повторит запись),
   * `invalidate` — перечитать список с сервера.
   */
  onError: 'keep' | 'invalidate';
}

export interface MutationEnv {
  queryClient: QueryClient;
  bookId: string;
  /** Офлайн-сессия: истёкший JWT без сети (`useAuth().isOfflineSession`). */
  isOfflineSession?: boolean;
}

/** Сеть недоступна прямо сейчас. Единственное определение «сбоя сети» для запасного пути в очередь. */
export function isOfflineNow(env: Pick<MutationEnv, 'isOfflineSession'>): boolean {
  return isNavigatorOffline() || Boolean(env.isOfflineSession);
}

/** Запрос упал из-за сети, а не из-за ответа сервера: правку можно отложить в очередь. */
function failedForNetwork(env: Pick<MutationEnv, 'isOfflineSession'>, err: unknown): boolean {
  return isOfflineNow(env) || isNetworkFailure(err);
}

/** Писать в очередь: сеть недоступна или одна из сущностей ещё не ушла на сервер. */
async function shouldQueue(
  env: Pick<MutationEnv, 'isOfflineSession'>,
  queue: Pick<OfflineQueue<{ id: string }, never, never>, 'isQueued'> | null,
  ids: readonly string[],
): Promise<boolean> {
  if (!queue) return false;
  if (isOfflineNow(env)) return true;
  return (await Promise.all(ids.map((id) => queue.isQueued(id)))).some(Boolean);
}

/** Правки, на которые сервер ещё не ответил. */
const sending = new Set<{ qc: QueryClient; list: string; id: string; patch: object }>();

/**
 * Правки списка, которые сейчас в пути: ответ сервера, снятый до их записи, показал бы прежний текст.
 * Взять до запроса списка и передать в `keepLocalEdits` как `waiting`.
 */
export function editsBeingSent(qc: QueryClient, key: QueryKey): (id: string) => object | undefined {
  const list = hashKey(key);
  const patches = new Map<string, object>();
  for (const edit of sending) {
    if (edit.qc === qc && edit.list === list) patches.set(edit.id, { ...patches.get(edit.id), ...edit.patch });
  }
  return (id) => patches.get(id);
}

// ─── Мутации ────────────────────────────────────────────────────────────────

interface CreateInput<Row, Payload> {
  userId: string;
  /** Полный payload с клиентским `id`: тот же уходит на сервер и в очередь (идемпотентный повтор по 23505). */
  payload: Payload;
  /** Постраничный список: кэш не трогаем (в очереди покажет оверлей, онлайн — перечитаем). */
  paginated?: boolean;
  /** Своя запись строки в кэш (главы: ещё и сброс кэша списка). */
  addToCache?: (row: Row) => void | Promise<void>;
  /** Перед постановкой create в очередь (главы: локальный текст в IndexedDB). */
  beforeQueue?: (row: Row) => void | Promise<void>;
}

interface UpdateOptions {
  /** `false`, если кэш уже обновлён вызывающим (персонажи патчатся на каждый ввод). */
  optimistic?: boolean;
  /** Что длинные поля показывали до правки: чужой текст не затирается молча (foreignText.ts). */
  seen?: SeenText;
}

interface BatchOptions<Row, Patch> {
  /** Новый порядок/состав списка целиком (reorder); иначе патчи применяются по одному. */
  nextRows?: Row[];
  /** Пакетная отправка вместо `remote.reorder` (например, `renumberChapters`). */
  send?: (changes: { id: string; patch: Patch }[]) => Promise<void>;
}

export interface EntityMutations<Row extends { id: string }, Patch extends object, Payload> {
  create(env: MutationEnv, input: CreateInput<Row, Payload>): Promise<{ row: Row; offline: boolean }>;
  update(env: MutationEnv, id: string, patch: Patch, options?: UpdateOptions): Promise<{ row?: Row; offline: boolean }>;
  /** Оптимистичное удаление; при настоящей ошибке строка возвращается в кэш, ошибка пробрасывается. */
  remove(env: MutationEnv, id: string, options?: { paginated?: boolean; guard?: DeleteGuard }): Promise<{ offline: boolean }>;
  /** Набор патчей одной операцией (переименование/смена типа глав, позиции). */
  batch(env: MutationEnv, changes: { id: string; patch: Patch }[], options?: BatchOptions<Row, Patch>): Promise<{ offline: boolean }>;
  /** Новый порядок: в очередь/на сервер уходят только строки, у которых изменилась `position`. */
  reorder(env: MutationEnv, nextRows: Row[], prevRows: Row[]): Promise<{ offline: boolean }>;
  /** Патч кэша без записи (на каждый ввод, пока запись откладывается debounce). */
  patchCache(env: MutationEnv, id: string, patch: Patch): void;
}

export function createEntityMutations<Row extends { id: string }, Patch extends object, Payload>(
  adapter: EntityAdapter<Row, Patch, Payload>,
): EntityMutations<Row, Patch, Payload> {
  const { cache, queue, remote } = adapter;
  const need = <T>(fn: T | undefined, name: string): T => {
    if (!fn) throw new Error(`Сущность не поддерживает ${name}`);
    return fn;
  };
  const failed = (env: MutationEnv) => {
    if (adapter.onError === 'invalidate') {
      void env.queryClient.invalidateQueries({ queryKey: adapter.key(env.bookId) });
    }
  };

  /** Удаления, на которые сервер ещё не ответил: их строк в кэше уже нет, а место в списке ещё может понадобиться. */
  const removing = new Set<{ qc: QueryClient; list: string; id: string; before: unknown }>();

  const mutations: EntityMutations<Row, Patch, Payload> = {
    async create(env, { userId, payload, paginated, addToCache, beforeQueue }) {
      const { queryClient: qc, bookId } = env;
      const add = (row: Row) => (addToCache ? addToCache(row) : cache.add(qc, adapter.key(bookId), row, adapter.placement));

      const queueLocally = async () => {
        const row = queue!.toRow(payload, { bookId, userId, createdAt: new Date().toISOString() });
        if (!paginated) await add(row);
        await beforeQueue?.(row);
        await queue!.queueCreate(bookId, payload);
        return { row, offline: true };
      };

      if (queue && isOfflineNow(env)) return queueLocally();
      const wiped = watchOfflineWipe();
      let row: Row;
      try {
        row = await need(remote.create, 'create')(bookId, userId, payload);
      } catch (e) {
        if (queue && !wiped() && failedForNetwork(env, e)) return queueLocally();
        throw e;
      }
      if (wiped()) return { row, offline: false };
      if (paginated) void qc.invalidateQueries({ queryKey: adapter.key(bookId) });
      else await add(row);
      return { row, offline: false };
    },

    async update(env, id, patch, options) {
      const { queryClient: qc, bookId } = env;
      const key = adapter.key(bookId);
      const prev = cache.find(qc, key, id);
      const wiped = watchOfflineWipe();
      if (options?.optimistic !== false) cache.update(qc, key, id, patch as Partial<Row>);

      const edit = { qc, list: hashKey(key), id, patch };
      sending.add(edit);
      try {
        const seen = options?.seen;
        const queued = queue ? await shouldQueue(env, queue, [id]) : false;
        if (wiped()) return { offline: true };
        if (queue && queued) {
          await queue.queueUpdate(bookId, id, patch, prev, seen);
          return { offline: true };
        }
        let row: Row;
        try {
          row = await need(remote.update, 'update')(id, patch, seen);
        } catch (e) {
          // Вышли из аккаунта, пока шёл запрос: ни в очередь, ни обратно в кэш.
          if (wiped()) return { offline: true };
          if (queue && failedForNetwork(env, e)) {
            await queue.queueUpdate(bookId, id, patch, prev, seen);
            return { offline: true };
          }
          failed(env);
          throw e;
        }
        if (wiped()) return { row, offline: false };
        cache.confirm(qc, key, row, patch as Partial<Row>);
        return { row, offline: false };
      } finally {
        sending.delete(edit);
      }
    },

    async remove(env, id, options) {
      const { queryClient: qc, bookId } = env;
      const key = adapter.key(bookId);
      const list = hashKey(key);
      let before: unknown = qc.getQueryData(key);
      for (const r of removing) {
        if (r.qc === qc && r.list === list && r.id !== id) before = cache.withRow(before, r.id, r.before);
      }
      const removal = { qc, list, id, before };
      removing.add(removal);
      const wiped = watchOfflineWipe();
      const releaseDelete = queue?.key ? markDeleteInFlight(queue.key(id)) : undefined;
      try {
        queue?.keepDelete?.(bookId, id, options?.guard);
        if (!options?.paginated) cache.remove(qc, key, id);

        const queued = queue ? await shouldQueue(env, queue, [id]) : false;
        if (wiped()) return { offline: true };
        if (queue && queued) {
          await queue.queueDelete(bookId, id, options?.guard);
          return { offline: true };
        }
        try {
          await need(remote.remove, 'remove')(id, options?.guard);
        } catch (e) {
          if (wiped()) return { offline: true };
          if (queue && (failedForNetwork(env, e) || isRequestAborted(e))) {
            await queue.queueDelete(bookId, id, options?.guard);
            return { offline: true };
          }
          queue?.forgetKeptDelete?.(id);
          if (!options?.paginated) qc.setQueryData(key, (now: unknown) => cache.withRow(now, id, before));
          throw e;
        }
        if (!wiped()) queue?.forgetKeptDelete?.(id);
        if (options?.paginated) void qc.invalidateQueries({ queryKey: key });
        return { offline: false };
      } finally {
        removing.delete(removal);
        releaseDelete?.();
      }
    },

    async batch(env, changes, options) {
      const { queryClient: qc, bookId } = env;
      if (changes.length === 0) return { offline: false };
      const wiped = watchOfflineWipe();
      const key = adapter.key(bookId);
      const prevById = new Map(cache.all(qc, key).map((r) => [r.id, r]));
      if (options?.nextRows) cache.replace(qc, key, options.nextRows);
      else cache.updateMany(qc, key, new Map(changes.map((c) => [c.id, c.patch as Partial<Row>])));

      const enqueue = async () => {
        for (const c of changes) await queue!.queueUpdate(bookId, c.id, c.patch, prevById.get(c.id));
      };
      const queued = queue ? await shouldQueue(env, queue, changes.map((c) => c.id)) : false;
      if (wiped()) return { offline: true };
      if (queue && queued) {
        await enqueue();
        return { offline: true };
      }
      try {
        if (options?.send) await options.send(changes);
        else {
          await need(remote.reorder, 'reorder')(
            changes.map((c) => ({ id: c.id, position: (c.patch as { position: number }).position })),
          );
        }
      } catch (e) {
        if (wiped()) return { offline: true };
        if (queue && failedForNetwork(env, e)) {
          await enqueue();
          return { offline: true };
        }
        void qc.invalidateQueries({ queryKey: key });
        throw e;
      }
      return { offline: false };
    },

    async reorder(env, nextRows, prevRows) {
      const prevPos = new Map(prevRows.map((r) => [r.id, (r as unknown as { position: number }).position]));
      const changes = nextRows
        .filter((r) => prevPos.get(r.id) !== (r as unknown as { position: number }).position)
        .map((r) => ({ id: r.id, patch: { position: (r as unknown as { position: number }).position } as unknown as Patch }));
      // Кэш получает новый порядок даже когда позиции не изменились (массив переставлен).
      if (changes.length === 0) {
        adapter.cache.replace(env.queryClient, adapter.key(env.bookId), nextRows);
        return { offline: false };
      }
      return mutations.batch(env, changes, { nextRows });
    },

    patchCache(env, id, patch) {
      cache.update(env.queryClient, adapter.key(env.bookId), id, patch as Partial<Row>);
    },
  };
  return mutations;
}
