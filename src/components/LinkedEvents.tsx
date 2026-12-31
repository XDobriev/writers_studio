import { Link } from 'react-router-dom';
import { useTimelineEvents } from '../lib/queries';

/** События хронологии, где участвует герой или которые происходят в этом месте. Нет таких — ничего не показывает. */
export function LinkedEvents({ bookId, characterId, locationId }: { bookId: string; characterId?: string; locationId?: string }) {
  const { data } = useTimelineEvents(bookId);
  const events = data?.filter((e) => (characterId ? e.character_ids?.includes(characterId) : !!locationId && e.location_id === locationId));
  if (!events?.length) return null;
  return (
    <section className="linked-events" aria-label="События">
      <h3>События</h3>
      <ul>
        {events.map((e) => (
          <li key={e.id}>
            <Link to={`/books/${bookId}/timeline?event=${e.id}`}>
              {e.era.trim() && <span>{e.era.trim()}</span>}
              {e.title.trim() || 'Без названия'}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
