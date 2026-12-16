import { useState } from 'react';
import { computeChapterRanks, extractSubtitle, formatChapterTitle, parseChapterTitle } from '../lib/chapterNumbering';
import { useSettled } from '../lib/useSettled';

// Начало вида «Глава 3», «Глава третья», «Часть IV», «Глава:» — его заменяет возвращаемый номер.
// «Глава о любви» сюда не попадает: это само название.
const END = String.raw`(?=\s*(?:[.:—–-]|$))`;
const TENS = '(?:двадцать|тридцать|сорок|пятьдесят|шестьдесят|семьдесят|восемьдесят|девяносто|сто)';
const ORDINAL = String.raw`(?:${TENS}\s+)?[а-яё]*(?:перв|втор|трет|четв[её]рт|пят|шест|седьм|восьм|девят|десят|дцат|сороков|сот)(?:ый|ой|ий|ая|ья|ое|ье)`;
const NUMBERING = new RegExp(
  String.raw`^(?:глава|часть|том|chapter|part)(?:\s+(?:\d+|(?:${ORDINAL}|[ivxlc]+)${END})|${END})\s*[.:—–-]?\s*`,
  'iu',
);

/** Что из названия остаётся подзаголовком, когда главе возвращают номер. */
function subtitleToKeep(title: string): string {
  const text = extractSubtitle(title) || title.trim();
  return /^служебная(?: глава)?$/iu.test(text) ? '' : text.replace(NUMBERING, '');
}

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
    onRestore(formatChapterTitle('regular', rank, subtitleToKeep(title)));
  };

  return (
    <p className="chapter-number-hint" role="status">
      Глава идёт без номера: он берётся из названия «Глава N».{' '}
      <button type="button" className="chapter-number-hint__action" onClick={restore}>Вернуть номер</button>
    </p>
  );
}
