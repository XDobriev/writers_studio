import { useState } from 'react';
import { computeChapterRanks, extractSubtitle, formatChapterTitle, parseChapterTitle } from '../lib/chapterNumbering';
import { useSettled } from '../lib/useSettled';

/**
 * Номер главы берётся из названия «Глава N». Переименовав её, автор видел бы прочерк без объяснения.
 * Монтировать с `key` по id главы: был ли номер, смотрим при открытии.
 */
export function ChapterNumberHint({ chapterId, title, chapters, onRestore }: {
  chapterId: string;
  title: string;
  chapters: ReadonlyArray<{ id: string; title: string }>;
  onRestore: (title: string) => void;
}) {
  const [wasNumbered] = useState(() => parseChapterTitle(title).type === 'regular');
  const settled = useSettled(title);
  if (!wasNumbered || settled !== title || !title.trim() || parseChapterTitle(title).type !== 'special') return null;

  const restore = () => {
    const numbered = chapters.map((c) => (c.id === chapterId ? { ...c, title: 'Глава 1' } : c));
    const rank = computeChapterRanks(numbered).get(chapterId)?.regularNumber ?? 1;
    onRestore(formatChapterTitle('regular', rank, extractSubtitle(title) || title.trim()));
  };

  return (
    <p className="chapter-number-hint" role="status">
      Глава идёт без номера: он берётся из названия «Глава N».{' '}
      <button type="button" className="chapter-number-hint__action" onClick={restore}>Вернуть номер</button>
    </p>
  );
}
