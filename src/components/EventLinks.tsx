import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import type { TimelineEvent, TimelineEventPatch } from '../lib/timeline';
import { Icon } from './Icon';

/** Герой или место книги, как их показывает событие. */
export interface Named { id: string; name: string }

/**
 * На закрытом списке в Windows каждая стрелка или буква — уже выбор: по пути к третьему герою добавились бы
 * и первые два. Поэтому такая клавиша открывает список, а выбирают в нём Enter.
 */
function openInsteadOfPicking(e: KeyboardEvent<HTMLSelectElement>) {
  if (e.ctrlKey || e.metaKey || e.altKey || !/^(Arrow\w+|Page(Up|Down)|Home|End|[^ ])$/u.test(e.key)) return;
  try {
    e.currentTarget.showPicker();
    e.preventDefault();
  } catch { /* браузер без showPicker: остаётся его поведение */ }
}

/** Участники и место события: выбор и переходы к карточке героя, месту на карте и главе. */
export function EventLinks({ event, people, places, onChange }: {
  event: TimelineEvent;
  people: readonly Named[];
  places: readonly (Named & { x?: number | null })[];
  onChange: (patch: TimelineEventPatch) => void;
}) {
  const saved = event.character_ids ?? [];
  const savedKey = saved.join();
  const [ids, setIds] = useState(saved);
  // Второй участник, добавленный сразу за первым, не должен отсчитываться от ещё не записанного списка.
  useEffect(() => { setIds(savedKey ? savedKey.split(',') : []); }, [event.id, savedKey]);
  const addRef = useRef<HTMLSelectElement>(null);

  // Герой мог быть удалён или ещё не загружен: его id остаётся в списке, но имени у него нет.
  const chosen = ids.flatMap((id) => people.find((p) => p.id === id) ?? []);
  const free = people.filter((p) => !ids.includes(p.id));
  const place = places.find((p) => p.id === event.location_id);
  const change = (next: string[]) => { setIds(next); onChange({ character_ids: next }); };
  // Место, снятое с карты, показать на ней нечем.
  const onMap = place && place.x !== null;
  const base = `/books/${event.book_id}`;

  return (
    <div className="tl-links">
      {(people.length > 0 || places.length > 0) && (
        <div className="tl-links__row" role="group" aria-label="Участники и место">
          {chosen.map((p) => (
            <span key={p.id} className="tl-person">
              <Link to={`${base}/characters?char=${p.id}`} title="Открыть карточку героя">{p.name || 'Без имени'}</Link>
              <button
                type="button"
                aria-label={`Убрать из события: ${p.name || 'Без имени'}`}
                title="Убрать из события"
                onClick={() => { addRef.current?.focus(); change(ids.filter((id) => id !== p.id)); }}
              >×</button>
            </span>
          ))}
          {people.length > 0 && (
            <select
              ref={addRef}
              value=""
              aria-label="Добавить участника"
              className="inline-field tl-links__select"
              onKeyDown={openInsteadOfPicking}
              onChange={(e) => change([...ids, e.target.value])}
            >
              <option value="">{free.length ? '+ участник' : 'все добавлены'}</option>
              {free.map((p) => <option key={p.id} value={p.id}>{p.name || 'Без имени'}</option>)}
            </select>
          )}
          {places.length > 0 && (
            <select
              value={place?.id ?? ''}
              aria-label="Место"
              className="inline-field tl-links__select"
              onChange={(e) => onChange({ location_id: e.target.value || null })}
            >
              <option value="">без места</option>
              {places.map((p) => <option key={p.id} value={p.id}>{p.name || 'Без названия'}</option>)}
            </select>
          )}
        </div>
      )}
      {(event.chapter_id || onMap) && (
        <div className="tl-links__go">
          {event.chapter_id && <Link to={`${base}/editor?chapter=${event.chapter_id}`}><Icon name="book" size={12} /> Открыть главу</Link>}
          {onMap && <Link to={`${base}/map?loc=${place.id}`}><Icon name="pin" size={12} /> Показать на карте</Link>}
        </div>
      )}
    </div>
  );
}

/** «Иней, Лето · Корна» — для карточек, которые только показывают. */
export function eventLinksLabel(event: TimelineEvent, people: readonly Named[], places: readonly Named[]): string {
  const names = (event.character_ids ?? []).flatMap((id) => people.find((p) => p.id === id)?.name || []);
  return [names.join(', '), places.find((p) => p.id === event.location_id)?.name].filter(Boolean).join(' · ');
}
