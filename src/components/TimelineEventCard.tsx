import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  TYPE_COLORS,
  TYPE_LABELS,
  type TimelineEvent,
  type TimelineEventPatch,
  type TimelineEventType,
} from '../lib/timeline';
import type { ChapterMeta } from '../lib/chapters';
import { useDebouncedSave } from '../lib/useDebouncedSave';
import type { SeenText } from '../lib/longText';
import { useAutoResize } from '../lib/useAutoResize';
import { EventLinks, type Named } from './EventLinks';
import { Icon } from './Icon';

export function TimelineEventCard({
  event,
  chapters,
  people,
  places,
  onUpdate,
  onDelete,
  onEdit,
  focusOnMount = false,
}: {
  event: TimelineEvent;
  chapters: ChapterMeta[];
  people: readonly Named[];
  places: readonly Named[];
  onUpdate: (patch: TimelineEventPatch, seen?: SeenText) => Promise<void> | void;
  /** Показанное на экране: набранное меньше секунды назад в кэш ещё не попало. */
  onDelete: (shown: { title: string; description: string }) => void;
  onEdit?: () => void;
  focusOnMount?: boolean;
}) {
  const [era, setEra] = useState(event.era);
  const [title, setTitle] = useState(event.title);
  const [description, setDescription] = useState(event.description);
  // Очередь сохранения: при закрытии панели/смене фильтра/уходе со страницы
  // незаписанный ввод дописывается (flush при размонтировании), а не выбрасывается.
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const { scheduleSave, flush } = useDebouncedSave<TimelineEventPatch>(
    async (_id, patch, seen) => { await (seen ? onUpdateRef.current(patch, seen) : onUpdateRef.current(patch)); },
    700,
    () => ({ kind: 'timeline_update', bookId: event.book_id }),
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const descRef = useAutoResize(description);

  useEffect(() => { setEra(event.era); }, [event.id, event.era]);
  useEffect(() => { setTitle(event.title); }, [event.id, event.title]);
  useEffect(() => { setDescription(event.description); }, [event.id, event.description]);
  // Только что созданное событие иначе теряется в конце списка без обратной связи —
  // пользователь не видит, что вообще что-то произошло, и уходит, оставляя запись-«призрак».
  // Карточка монтируется с focusOnMount=false (react-query уведомляет подписчиков
  // раньше setJustCreatedId) и получает true уже без ремаунта — поэтому зависим
  // от самого значения, а не только от монтирования.
  useEffect(() => {
    if (!focusOnMount) return;
    containerRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    titleRef.current?.focus();
    titleRef.current?.select();
  }, [focusOnMount]);

  const schedule = (patch: TimelineEventPatch, seen?: SeenText) => {
    onEdit?.();
    scheduleSave(event.id, patch, seen);
  };

  const onEraChange = (e: ChangeEvent<HTMLInputElement>) => {
    setEra(e.target.value);
    schedule({ era: e.target.value });
  };
  const onTitleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setTitle(v);
    schedule({ title: v });
  };
  const onDescChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setDescription(e.target.value);
    schedule({ description: e.target.value }, { description });
  };
  // Выбор из списка — без задержки, но через ту же очередь (порядок и повтор при ошибке).
  const onTypeChange = (type: TimelineEventType) => {
    if (type === event.type) return;
    schedule({ type });
    void flush();
  };
  const onChapterChange = (e: ChangeEvent<HTMLSelectElement>) => {
    schedule({ chapter_id: e.target.value === '' ? null : e.target.value });
    void flush();
  };

  const color = TYPE_COLORS[event.type];

  return (
    <div ref={containerRef} style={{ position: 'relative' }}>
      <div
        style={{
          position: 'absolute',
          left: -23,
          top: 16,
          width: 14,
          height: 14,
          borderRadius: 'var(--r-full)',
          background: color,
          border: '3px solid var(--bg)',
        }}
      />
      <div
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--border-soft)',
          borderTop: `2px solid ${color}`,
          borderRadius: 'var(--r-10)',
          padding: '14px 18px',
        }}
      >
        <div className="tl-card__head">
          <div className="tl-types" role="group" aria-label="Тип события">
            {(['plot', 'character', 'world', 'other'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onTypeChange(t)}
                aria-pressed={event.type === t}
                className={'chip' + (event.type === t ? ' chip--accent' : '')}
                style={{ cursor: 'pointer', border: 'none' }}
              >
                {TYPE_LABELS[t]}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => onDelete({ title, description })}
            data-focus-id={event.id}
            title="Удалить событие"
            aria-label="Удалить событие"
            className="btn-danger-hover tl-touch-target"
            style={{ width: 28, height: 28, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--r-1)' }}
          >
            <Icon name="trash" size={14} />
          </button>
        </div>

        <input
          ref={titleRef}
          value={title}
          onChange={onTitleChange}
          placeholder="Событие"
          aria-label="Название события"
          className="tl-event-title inline-field inline-field--bare"
          style={{
            width: '100%',
            font: '500 var(--fs-title) var(--font-serif)',
            color: 'var(--ink)',
            background: 'transparent',
            padding: '2px 0',
            marginBottom: 6,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        />

        <textarea
          ref={descRef}
          className="tl-event-desc inline-field inline-field--bare"
          value={description}
          onChange={onDescChange}
          placeholder="Что произошло"
          aria-label="Описание события"
          rows={2}
          style={{
            width: '100%',
            font: '400 var(--fs-ui)/1.55 var(--font-serif)',
            color: 'var(--ink-2)',
            background: 'transparent',
            padding: 0,
            marginBottom: 12,
          }}
        />

        <div className="tl-event-meta">
          <input
            value={era}
            onChange={onEraChange}
            aria-label="Когда"
            className="inline-field"
            placeholder="когда (Зима 824)"
            style={{
              flex: '1 1 120px',
              height: 28,
              padding: '0 10px',
              borderRadius: 'var(--r-6)',
              background: 'var(--surface-2)',
              color: 'var(--ink)',
              font: '400 var(--fs-sm) var(--font-ui)',
            }}
          />
          <select
            value={event.chapter_id ?? ''}
            onChange={onChapterChange}
            aria-label="Глава"
            className="inline-field"
            style={{
              flex: '1 1 120px',
              minWidth: 0,
              height: 28,
              padding: '0 8px',
              borderRadius: 'var(--r-6)',
              background: 'var(--surface-2)',
              color: 'var(--ink)',
              fontSize: 'var(--fs-sm)',
            }}
          >
            <option value="">без главы</option>
            {chapters.map((ch, i) => (
              <option key={ch.id} value={ch.id}>
                {String(i + 1).padStart(2, '0')} · {ch.title}
              </option>
            ))}
          </select>
        </div>
        <EventLinks event={event} people={people} places={places} onChange={(patch) => { schedule(patch); void flush(); }} />
      </div>
    </div>
  );
}
