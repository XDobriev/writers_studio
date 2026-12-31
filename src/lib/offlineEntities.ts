// Офлайн-сущность: единое место правил «записать в сеть сразу или поставить в outbox»
// для глав, сцен, заметок, персонажей, событий хронологии и статей энциклопедии.
//
// Вызывающий код (хуки и страницы) выражает намерение: «поставь создание в очередь»,
// «эта сущность ещё ждёт отправки?», «наложи очередь на ответ сервера». Ключи outbox,
// форма записей, построение локальной строки из payload и merge при чтении живут здесь.
// Отправку очереди на сервер выполняет offlineSync.

import type { Chapter } from './chapters';
import type { DraftScene } from './draftScenes';
import type { Note } from './notes';
import type { Character } from './characters';
import type { TimelineEvent } from './timeline';
import type { Article } from './encyclopedia';
import {
  getOutboxItem,
  hasOutboxItemSync,
  queueOfflineDelete,
  upsertOutboxItem,
  type OutboxDeleteItem,
  type OutboxItem,
  type TextAuthor,
} from './offlineStore';

export type OfflineEntityName = 'chapter' | 'draft' | 'note' | 'character' | 'timeline' | 'article';

type ItemOf<K extends OutboxItem['kind']> = Extract<OutboxItem, { kind: K }>;
type ServiceFields = 'id' | 'kind' | 'entityId' | 'bookId' | 'queuedAt' | 'rev';

interface EntityShapes {
  chapter: { payload: ItemOf<'chapter_create'>['payload']; update: Omit<ItemOf<'chapter_update'>, ServiceFields> };
  draft: { payload: ItemOf<'draft_create'>['payload']; update: Omit<ItemOf<'draft_update'>, ServiceFields> };
  note: { payload: ItemOf<'note_create'>['payload']; update: Omit<ItemOf<'note_update'>, ServiceFields> };
  character: { payload: ItemOf<'character_create'>['payload']; update: Omit<ItemOf<'character_update'>, ServiceFields> };
  timeline: { payload: ItemOf<'timeline_create'>['payload']; update: Omit<ItemOf<'timeline_update'>, ServiceFields> };
  article: { payload: ItemOf<'article_create'>['payload']; update: Omit<ItemOf<'article_update'>, ServiceFields> };
}

type CreatePayload<E extends OfflineEntityName> = EntityShapes[E]['payload'];
/** Поля записи удаления сверх служебных (сцены: что видел удаляющий). */
type DeleteExtra = { seen?: string[] };
/** Поля записи обновления без служебных: `{ patch }` или `{ patch, baseUpdatedAt }` для глав. */
type UpdateFields<E extends OfflineEntityName> = EntityShapes[E]['update'];

interface RowContext {
  bookId: string;
  userId: string;
  /** ISO-время создания строки (для pending-записи — время постановки в очередь). */
  createdAt: string;
}

interface EntityRules<E extends OfflineEntityName, Row extends { id: string }> {
  toRow(payload: CreatePayload<E>, ctx: RowContext): Row;
  /** Куда ставить ещё не отправленные строки относительно серверных. */
  pendingPlacement: 'append' | 'prepend';
  /** Финальная сортировка после merge (например, хронология — по position). */
  sort?: (a: Row, b: Row) => number;
}

export interface OfflineEntity<E extends OfflineEntityName, Row extends { id: string }> {
  readonly name: E;
  /** Ключ записи outbox для сущности. */
  key(id: string): string;
  /** Быстрая синхронная проверка по индексу известных ключей. */
  isQueuedSync(id: string): boolean;
  /** Полная проверка: индекс ключей или запись в IndexedDB (после перезагрузки). */
  isQueued(id: string): Promise<boolean>;
  queueCreate(bookId: string, payload: CreatePayload<E>): Promise<void>;
  /** `by` — для текста главы и сцены: чужой невиденный текст в очереди уходит в копию. */
  queueUpdate(bookId: string, id: string, fields: UpdateFields<E>, by?: TextAuthor): Promise<void>;
  /** create + delete до отправки аннулируются; иначе ставится tombstone. */
  queueDelete(bookId: string, id: string, extra?: DeleteExtra): Promise<void>;
  /** Локальная строка для кэша из payload создания. */
  toRow(payload: CreatePayload<E>, ctx: RowContext): Row;
  /** Накладывает pending create / update / delete этой сущности на ответ сервера. */
  overlay(bookId: string, serverRows: Row[], outbox: readonly OutboxItem[]): Row[];
}

function defineOfflineEntity<E extends OfflineEntityName, Row extends { id: string }>(
  name: E,
  rules: EntityRules<E, Row>,
): OfflineEntity<E, Row> {
  const key = (id: string) => `${name}:${id}`;
  const createKind = `${name}_create`;
  const updateKind = `${name}_update`;
  const deleteKind = `${name}_delete`;

  return {
    name,
    key,
    isQueuedSync: (id) => hasOutboxItemSync(key(id)),
    isQueued: async (id) => hasOutboxItemSync(key(id)) || Boolean(await getOutboxItem(key(id))),
    queueCreate: (bookId, payload) => {
      const { id } = payload as { id: string };
      return upsertOutboxItem({
        id: key(id),
        kind: createKind,
        entityId: id,
        bookId,
        payload,
        queuedAt: Date.now(),
      } as unknown as OutboxItem);
    },
    queueUpdate: (bookId, id, fields, by) =>
      upsertOutboxItem({
        ...fields,
        id: key(id),
        kind: updateKind,
        entityId: id,
        bookId,
        queuedAt: Date.now(),
      } as unknown as OutboxItem, by),
    queueDelete: (bookId, id, extra) =>
      queueOfflineDelete({
        ...extra,
        id: key(id),
        kind: deleteKind,
        entityId: id,
        bookId,
        queuedAt: Date.now(),
      } as OutboxDeleteItem),
    toRow: rules.toRow,
    overlay(bookId, serverRows, outbox) {
      if (outbox.length === 0) return serverRows;

      const deletedIds = new Set<string>();
      const updates = new Map<string, Partial<Row>>();
      const creates: Row[] = [];
      for (const item of outbox) {
        if (item.bookId !== bookId) continue;
        if (item.kind === deleteKind) {
          deletedIds.add(item.entityId);
        } else if (item.kind === updateKind) {
          updates.set(item.entityId, (item as unknown as { patch: Partial<Row> }).patch);
        } else if (item.kind === createKind) {
          const payload = (item as unknown as { payload: CreatePayload<E> }).payload;
          creates.push(rules.toRow(payload, {
            bookId,
            userId: '',
            createdAt: new Date(item.queuedAt).toISOString(),
          }));
        }
      }
      if (deletedIds.size === 0 && updates.size === 0 && creates.length === 0) return serverRows;

      const serverIds = new Set(serverRows.map((r) => r.id));
      const mergedServer = serverRows
        .filter((r) => !deletedIds.has(r.id))
        .map((r) => {
          const patch = updates.get(r.id);
          return patch ? { ...r, ...patch } : r;
        });
      const pending = creates.filter((r) => !serverIds.has(r.id) && !deletedIds.has(r.id));
      const merged = rules.pendingPlacement === 'prepend'
        ? [...pending, ...mergedServer]
        : [...mergedServer, ...pending];
      return rules.sort ? merged.sort(rules.sort) : merged;
    },
  };
}

export const offlineChapters = defineOfflineEntity<'chapter', Chapter>('chapter', {
  pendingPlacement: 'append',
  toRow: (p, { bookId, userId, createdAt }) => ({
    id: p.id,
    book_id: bookId,
    user_id: userId,
    title: p.title,
    position: p.position,
    synopsis: p.synopsis,
    content: p.content,
    words: p.words,
    status: p.status,
    created_at: createdAt,
    updated_at: createdAt,
  }),
});

export const offlineDrafts = defineOfflineEntity<'draft', DraftScene>('draft', {
  pendingPlacement: 'append',
  toRow: (p, { bookId, userId, createdAt }) => ({
    id: p.id,
    book_id: bookId,
    user_id: userId,
    title: p.title,
    content: p.content,
    words: p.words,
    position: p.position,
    created_at: createdAt,
    updated_at: createdAt,
  }),
});

export const offlineNotes = defineOfflineEntity<'note', Note>('note', {
  pendingPlacement: 'prepend',
  // Перестановка в офлайне приходит патчем position: порядок восстанавливаем по нему (сортировка устойчивая).
  sort: (a, b) => a.position - b.position,
  toRow: (p, { bookId, userId, createdAt }) => ({
    id: p.id,
    book_id: bookId,
    user_id: userId,
    chapter_id: p.chapter_id,
    kind: p.kind,
    text: p.text,
    custom_label: p.custom_label,
    custom_color: p.custom_color,
    position: p.position,
    created_at: createdAt,
    updated_at: createdAt,
  }),
});

export const offlineCharacters = defineOfflineEntity<'character', Character>('character', {
  pendingPlacement: 'append',
  toRow: (p, { bookId, userId, createdAt }) => ({
    ...p,
    book_id: bookId,
    user_id: userId,
    created_at: createdAt,
    updated_at: createdAt,
  }),
});

export const offlineTimeline = defineOfflineEntity<'timeline', TimelineEvent>('timeline', {
  pendingPlacement: 'append',
  sort: (a, b) => a.position - b.position,
  toRow: (p, { bookId, userId, createdAt }) => ({
    character_ids: [],
    location_id: null,
    ...p,
    book_id: bookId,
    user_id: userId,
    created_at: createdAt,
    updated_at: createdAt,
  }),
});

export const offlineArticles = defineOfflineEntity<'article', Article>('article', {
  pendingPlacement: 'append',
  toRow: (p, { bookId, userId, createdAt }) => ({
    ...p,
    book_id: bookId,
    user_id: userId,
    created_at: createdAt,
    updated_at: createdAt,
  }),
});
