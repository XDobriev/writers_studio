import { supabase } from './supabase';
import { createRepository, DbError, isAlreadyCreated } from './repository';
import { removeOutboxItem } from './offlineStore';
import type { Tables } from './database.types';
import { offlineTimeline } from './offlineEntities';
import { updateKeepingForeignText } from './foreignText';
import type { SeenText } from './longText';

export type TimelineEventType = 'plot' | 'character' | 'world' | 'other';

// Выведено из БД (Tables<'timeline_events'>); type сужен до union.
export type TimelineEvent = Omit<Tables<'timeline_events'>, 'type'> & { type: TimelineEventType };

export type TimelineEventPatch = Partial<
  Pick<TimelineEvent, 'era' | 'title' | 'description' | 'type' | 'chapter_id' | 'position'>
>;

export const DEFAULT_EVENT_TITLE = 'Событие';

const repo = createRepository<TimelineEvent>(
  'timeline_events',
  { era: '', title: DEFAULT_EVENT_TITLE, type: 'plot', position: 0 },
  [{ column: 'position', ascending: true }, { column: 'created_at', ascending: true }],
);

export function listTimelineEvents(bookId: string): Promise<TimelineEvent[]> {
  return repo.list(bookId);
}

/** Событие, которое только что создали и ни разу не тронули: заголовок по умолчанию, остальное пусто. */
export function isBlankTimelineEvent(e: TimelineEvent): boolean {
  return (
    e.title === DEFAULT_EVENT_TITLE &&
    e.era === '' &&
    e.description === '' &&
    e.type === 'plot' &&
    e.chapter_id === null
  );
}

export async function createTimelineEvent(
  bookId: string,
  userId: string,
  patch: ({ id?: string } & TimelineEventPatch) = {},
): Promise<TimelineEvent> {
  try {
    return await repo.create(bookId, userId, patch);
  } catch (err) {
    // Идемпотентный повтор после офлайн-создания (запись уже создана с этим client UUID).
    if (patch.id && await isAlreadyCreated('timeline_events', patch.id, err)) {
      const { id, ...rest } = patch;
      if (Object.keys(rest).length > 0) return updateTimelineEvent(id, rest);
      const { data, error } = await supabase
        .from('timeline_events')
        .select('*')
        .eq('id', id)
        .single();
      if (error) throw new DbError(error.message, error.code, 'timeline_events');
      return data as TimelineEvent;
    }
    throw err;
  }
}

export function updateTimelineEvent(id: string, patch: TimelineEventPatch, seen?: SeenText): Promise<TimelineEvent> {
  return updateKeepingForeignText(repo, 'timeline_events', id, patch, seen);
}

export async function deleteTimelineEvent(id: string): Promise<void> {
  await repo.delete(id);
  void removeOutboxItem(offlineTimeline.key(id));
}

export const TYPE_LABELS: Record<TimelineEventType, string> = {
  plot: 'Сюжет',
  character: 'Персонаж',
  world: 'Мир',
  other: 'Другое',
};

export const TYPE_COLORS: Record<TimelineEventType, string> = {
  plot: 'var(--accent)',
  character: 'var(--info)',
  world: 'var(--ok)',
  other: 'var(--ink-3)',
};

export type TypeFilter = 'all' | TimelineEventType;

export const TYPE_FILTERS: { value: TypeFilter; label: string }[] = [
  { value: 'all',       label: 'все'      },
  { value: 'plot',      label: 'сюжет'    },
  { value: 'character', label: 'персонаж' },
  { value: 'world',     label: 'мир'      },
  { value: 'other',     label: 'другое'   },
];

export async function reorderTimelineEvents(updates: { id: string; position: number }[]): Promise<void> {
  if (updates.length === 0) return;
  const { error } = await supabase.rpc('reorder_timeline_events', { updates });
  if (error) throw error;
}
