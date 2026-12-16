import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { oldNameChapters } from '../lib/characterNames';
import { useChapterTextEntries } from '../lib/useLocationChapters';
import { useSettled } from '../lib/useSettled';

type Props = { name: string; aliases: readonly string[]; bookId: string };

/**
 * После переименования героя: в каких главах осталось прежнее имя. Текст глав не меняется —
 * автор заменяет сам. Монтировать с `key` по id персонажа: прежнее имя берётся при открытии карточки.
 */
export function OldNameNotice({ name, aliases, bookId }: Props) {
  const [oldName] = useState(name);
  const settled = useSettled(name);
  const renamed = oldName.trim().length > 1 && settled.trim().toLowerCase() !== oldName.trim().toLowerCase();
  // Запрос текстов глав заводится только после переименования.
  return renamed ? <ChaptersWithOldName oldName={oldName} name={settled} aliases={aliases} bookId={bookId} /> : null;
}

function ChaptersWithOldName({ oldName, name, aliases, bookId }: Props & { oldName: string }) {
  const { data } = useChapterTextEntries(bookId, true);
  const chapters = useMemo(
    () => (data ? oldNameChapters(data, oldName, name, aliases) : []),
    [data, oldName, name, aliases],
  );

  if (!chapters.length) return null;
  return (
    <p className="name-forms__note" role="status">
      Прежнее имя «{oldName.trim()}» осталось в главах:{' '}
      {chapters.map((c, i) => (
        <span key={c.id}>
          {i > 0 && ', '}
          <Link to={`/books/${bookId}/editor?chapter=${c.id}`}>{c.title || 'Без названия'}</Link>
        </span>
      ))}
      . Студия не меняет текст сама.
    </p>
  );
}
