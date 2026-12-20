import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { renameSearchPair } from '../lib/bookSearch';
import { openBookReplace } from '../lib/bookSearchStore';
import { oldNameChapters, oldNameTimelineEvents } from '../lib/characterNames';
import { plural } from '../lib/i18n';
import { useTimelineEvents } from '../lib/queries';
import { useChapterTextEntries } from '../lib/useLocationChapters';
import { useSettled } from '../lib/useSettled';

type Props = {
  name: string;
  aliases: readonly string[];
  bookId: string;
  onAddAlias?: (alias: string) => void;
};

/**
 * После переименования героя: в каких главах и событиях хронологии осталось прежнее имя.
 * Текст не меняется сам — предлагаем оставить прежнее имя в «других» или открыть поиск с заменой (F-16).
 * Монтировать с `key` по id персонажа: прежнее имя берётся при открытии карточки.
 */
export function OldNameNotice({ name, aliases, bookId, onAddAlias }: Props) {
  const [oldName] = useState(name);
  const settled = useSettled(name);
  const renamed = oldName.trim().length > 1 && settled.trim().toLowerCase() !== oldName.trim().toLowerCase();
  // Запросы текстов глав и хронологии заводятся только после переименования.
  return renamed
    ? <ChaptersWithOldName oldName={oldName} name={settled} aliases={aliases} bookId={bookId} onAddAlias={onAddAlias} />
    : null;
}

function ChaptersWithOldName({ oldName, name, aliases, bookId, onAddAlias }: Props & { oldName: string }) {
  const { data } = useChapterTextEntries(bookId, true);
  const { data: timeline } = useTimelineEvents(bookId);
  const chapters = useMemo(
    () => (data ? oldNameChapters(data, oldName, name, aliases) : []),
    [data, oldName, name, aliases],
  );
  const events = useMemo(
    () => (timeline ? oldNameTimelineEvents(timeline, oldName, name, aliases) : []),
    [timeline, oldName, name, aliases],
  );

  if (!chapters.length && !events.length) return null;

  const openReplace = () => {
    const pair = renameSearchPair(oldName, name);
    openBookReplace({ query: pair.query, replace: pair.replace });
  };

  return (
    <div className="name-forms__note" role="status">
      <p style={{ margin: 0 }}>
        Прежнее имя «{oldName.trim()}» осталось{' '}
        {chapters.length > 0 && (
          <>
            в главах:{' '}
            {chapters.map((c, i) => (
              <span key={c.id}>
                {i > 0 && ', '}
                <Link to={`/books/${bookId}/editor?chapter=${c.id}`}>{c.title || 'Без названия'}</Link>
              </span>
            ))}
          </>
        )}
        {chapters.length > 0 && events.length > 0 && ' и '}
        {events.length > 0 && (
          <>
            в{' '}
            <Link to={`/books/${bookId}/timeline`}>
              хронологии ({events.length} {plural(events.length, 'событие', 'события', 'событий')})
            </Link>
          </>
        )}
        . Студия не меняет текст сама.
      </p>
      <div className="name-forms__actions">
        {onAddAlias && (
          <button type="button" className="btn btn--sm" onClick={() => onAddAlias(oldName.trim())}>
            Оставить в «других именах»
          </button>
        )}
        <button type="button" className="btn btn--sm" onClick={openReplace}>
          Найти и заменить…
        </button>
      </div>
    </div>
  );
}
