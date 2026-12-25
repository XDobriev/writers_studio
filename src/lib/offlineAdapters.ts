// Адаптеры сущностей для offlineMutations: форма кэша, ключи, офлайн-очередь, репозиторий.
// Здесь только конфигурация; правило «сеть сейчас или outbox» — в offlineMutations.ts.
// Функции репозиториев вызываются лениво (внутри стрелок), чтобы тесты могли подменять модули.

import type { Chapter, ChapterMeta, ChapterPatch } from './chapters';
import { createChapter, reorderChapters, updateChapter } from './chapters';
import { createDraftScene, deleteDraftScene, updateDraftScene, type DraftScene, type DraftScenePatch } from './draftScenes';
import { createNote, deleteNote, reorderNotes, updateNote, type Note } from './notes';
import { createCharacter, deleteCharacter, updateCharacter, type Character, type CharacterPatch } from './characters';
import {
  createTimelineEvent,
  deleteTimelineEvent,
  reorderTimelineEvents,
  updateTimelineEvent,
  type TimelineEvent,
  type TimelineEventPatch,
} from './timeline';
import { createArticle, deleteArticle, updateArticle, type Article, type ArticlePatch } from './encyclopedia';
import { createLocation, deleteLocation, updateLocation, type Location, type LocationPatch } from './locations';
import { createConnection, deleteConnection, updateConnection, type LocationConnection, type ConnectionPatch } from './connections';
import { createStamp, deleteStamp, updateStamp, type MapStamp, type StampPatch, type StampType } from './mapStamps';
import { QUERY_KEYS } from './queries';
import {
  offlineArticles,
  offlineChapters,
  offlineCharacters,
  offlineDrafts,
  offlineNotes,
  offlineTimeline,
} from './offlineEntities';
import {
  createEntityMutations,
  infinitePages,
  plainList,
  queueFor,
  type EntityAdapter,
} from './offlineMutations';

// ─── Хронология ─────────────────────────────────────────────────────────────

const timelineQueue = queueFor<'timeline', TimelineEvent, TimelineEventPatch>(offlineTimeline);
export const timelineAdapter: EntityAdapter<TimelineEvent, TimelineEventPatch, Parameters<typeof timelineQueue.queueCreate>[1]> = {
  key: (b) => QUERY_KEYS.timelineEvents(b),
  cache: plainList<TimelineEvent>(),
  placement: 'append',
  queue: timelineQueue,
  remote: {
    create: (b, u, payload) => createTimelineEvent(b, u, payload),
    update: (id, patch, seen) => updateTimelineEvent(id, patch, seen),
    remove: (id) => deleteTimelineEvent(id),
    reorder: (updates) => reorderTimelineEvents(updates),
  },
  onError: 'keep',
};
export const timelineMutations = createEntityMutations(timelineAdapter);

// ─── Энциклопедия ───────────────────────────────────────────────────────────

const articleQueue = queueFor<'article', Article, ArticlePatch>(offlineArticles);
export const articlesAdapter: EntityAdapter<Article, ArticlePatch, Parameters<typeof articleQueue.queueCreate>[1]> = {
  key: (b) => QUERY_KEYS.articles(b),
  cache: plainList<Article>(),
  placement: 'append',
  queue: articleQueue,
  remote: {
    create: (b, u, payload) => createArticle(b, u, payload),
    update: (id, patch, seen) => updateArticle(id, patch, seen),
    remove: (id) => deleteArticle(id),
  },
  onError: 'keep',
};
export const articlesMutations = createEntityMutations(articlesAdapter);

// ─── Заметки ────────────────────────────────────────────────────────────────

/** Правка заметки: текст/вид или позиция (reorder). Старые записи outbox несут все четыре поля текста. */
export type NotePatch = Partial<Pick<Note, 'kind' | 'text' | 'custom_label' | 'custom_color' | 'position'>>;

const noteQueue = queueFor<'note', Note, NotePatch>(offlineNotes);
export const notesAdapter: EntityAdapter<Note, NotePatch, Parameters<typeof noteQueue.queueCreate>[1]> = {
  key: (b) => QUERY_KEYS.notes(b),
  cache: plainList<Note>(),
  placement: 'prepend',
  queue: noteQueue,
  remote: {
    create: (b, u, p) => createNote(
      b,
      p.kind,
      p.text,
      p.custom_label ?? undefined,
      p.custom_color ?? undefined,
      p.chapter_id ?? undefined,
      { id: p.id, userId: u, position: p.position },
    ),
    update: (id, patch, seen) => {
      if (patch.kind === undefined || patch.text === undefined) {
        throw new Error('Правка заметки без вида и текста');
      }
      return updateNote(id, patch.kind, patch.text, patch.custom_label ?? undefined, patch.custom_color ?? undefined, seen);
    },
    remove: (id) => deleteNote(id),
    reorder: (updates) => reorderNotes(updates),
  },
  onError: 'invalidate',
};
export const notesMutations = createEntityMutations(notesAdapter);

// ─── Персонажи (infinite-запрос) ────────────────────────────────────────────

const characterQueue = queueFor<'character', Character, CharacterPatch>(offlineCharacters);
export const charactersAdapter: EntityAdapter<Character, CharacterPatch, Parameters<typeof characterQueue.queueCreate>[1]> = {
  key: (b) => QUERY_KEYS.characters(b),
  cache: infinitePages<Character>(),
  placement: 'append',
  queue: characterQueue,
  remote: {
    create: (b, u, payload) => createCharacter(b, u, payload),
    update: (id, patch, seen) => updateCharacter(id, patch, seen),
    remove: (id) => deleteCharacter(id),
  },
  onError: 'keep',
};
export const charactersMutations = createEntityMutations(charactersAdapter);

// ─── Главы (структура: правка метаданных, порядок, нумерация) ───────────────

const chapterQueue = queueFor<'chapter', Chapter, ChapterPatch>(offlineChapters, (patch, prev) => ({
  patch,
  baseUpdatedAt: prev?.updated_at ?? null,
}));
export const chaptersAdapter: EntityAdapter<ChapterMeta, ChapterPatch, Parameters<typeof chapterQueue.queueCreate>[1]> = {
  key: (b) => QUERY_KEYS.chapters(b),
  // Ответ сервера в кэш списка не вливаем: `updated_at` главы — точка отсчёта автосохранения
  // (useChapterAutosave/chapterSync), её сдвиг из метаданных ломал бы проверку конфликта.
  cache: { ...plainList<ChapterMeta>(), confirm: () => {} },
  placement: 'append',
  queue: chapterQueue,
  remote: {
    create: (b, u, payload) => createChapter(b, u, payload),
    update: (id, patch) => updateChapter(id, patch),
    reorder: (updates) => reorderChapters(updates),
  },
  onError: 'invalidate',
};
export const chaptersMutations = createEntityMutations(chaptersAdapter);

// ─── Свободные сцены (черновики) ────────────────────────────────────────────

const draftQueue = queueFor<'draft', DraftScene, DraftScenePatch>(offlineDrafts);
export const draftsAdapter: EntityAdapter<DraftScene, DraftScenePatch, Parameters<typeof draftQueue.queueCreate>[1]> = {
  key: (b) => QUERY_KEYS.draftScenes(b),
  cache: plainList<DraftScene>(),
  placement: 'append',
  queue: draftQueue,
  remote: {
    create: (b, u, payload) => createDraftScene(b, u, payload),
    update: (id, patch) => updateDraftScene(id, patch),
    remove: (id, guard) => (guard ? deleteDraftScene(id, guard) : deleteDraftScene(id)),
  },
  onError: 'invalidate',
};
export const draftsMutations = createEntityMutations(draftsAdapter);

// ─── Карта: онлайн-сущности (в outbox и offlineSync их нет) ─────────────────

export const locationsAdapter: EntityAdapter<Location, LocationPatch, { position: number; x: number; y: number }> = {
  key: (b) => QUERY_KEYS.locations(b),
  cache: plainList<Location>(),
  placement: 'append',
  queue: null,
  remote: {
    create: (b, u, payload) => createLocation(b, u, payload),
    update: (id, patch, seen) => updateLocation(id, patch, seen),
    remove: (id) => deleteLocation(id),
  },
  onError: 'keep',
};
export const locationsMutations = createEntityMutations(locationsAdapter);

export const connectionsAdapter: EntityAdapter<LocationConnection, ConnectionPatch, { fromId: string; toId: string }> = {
  key: (b) => QUERY_KEYS.connections(b),
  cache: plainList<LocationConnection>(),
  placement: 'append',
  queue: null,
  remote: {
    create: (b, u, p) => createConnection(b, u, p.fromId, p.toId),
    update: (id, patch) => updateConnection(id, patch),
    remove: (id) => deleteConnection(id),
  },
  onError: 'keep',
};
export const connectionsMutations = createEntityMutations(connectionsAdapter);

export const stampsAdapter: EntityAdapter<MapStamp, StampPatch, { type: StampType; x: number; y: number }> = {
  key: (b) => QUERY_KEYS.stamps(b),
  cache: plainList<MapStamp>(),
  placement: 'append',
  queue: null,
  remote: {
    create: (b, u, p) => createStamp(b, u, p.type, p.x, p.y),
    update: (id, patch) => updateStamp(id, patch),
    remove: (id) => deleteStamp(id),
  },
  onError: 'invalidate',
};
export const stampsMutations = createEntityMutations(stampsAdapter);
