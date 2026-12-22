import { useMemo, useState } from 'react';
import { sanitizeChapterHtml } from '../lib/sanitizeChapter';
import { useChapterContent, useChapters } from '../lib/queries';
import { computeChapterRanks } from '../lib/chapterNumbering';

/** Выбор по книгам: панель размонтируется при смене режима и вкладки, выбор должен это пережить. */
const picked = new Map<string, string>();

const note = { padding: '24px 14px', margin: 0, color: 'var(--ink-4)', fontSize: 'var(--fs-sm)', textAlign: 'center' } as const;

/**
 * Другая глава рядом с текстом — только чтение, поэтому второго редактора и гонки сохранения нет.
 * `chapterId` — глава, открытая в редакторе: в списке её нет.
 */
export function OtherChapterPanel({ bookId, chapterId }: { bookId: string; chapterId?: string }) {
  const { data: chapters = [] } = useChapters(bookId);
  const ranks = useMemo(() => computeChapterRanks(chapters), [chapters]);
  const [wanted, setWanted] = useState(() => picked.get(bookId));

  const current = chapters.findIndex((c) => c.id === chapterId);
  const others = chapters.filter((c) => c.id !== chapterId);
  // Без выбора — предыдущая: подсмотреть чаще нужно то, что уже написано.
  const near = current > 0 ? chapters[current - 1] : others[0];
  const shownId = others.some((c) => c.id === wanted) ? wanted : near?.id;

  const { data, isPending, isError } = useChapterContent(shownId, bookId);
  const html = useMemo(() => sanitizeChapterHtml(data?.content ?? ''), [data?.content]);
  const empty = !html.replace(/<[^>]*>/g, '').trim() && !html.includes('<img');

  if (!shownId) return <p style={note}>В книге пока нет других глав.</p>;

  return (
    <>
      <div className="rp-chapter-head">
        <select
          className="rp-chapter-select"
          aria-label="Какую главу показать"
          value={shownId}
          onChange={(e) => { picked.set(bookId, e.target.value); setWanted(e.target.value); }}
        >
          {others.map((c) => {
            const rank = ranks.get(c.id);
            const number = rank?.type === 'regular' ? `${rank.displayNumber} · ` : '';
            return <option key={c.id} value={c.id}>{number}{c.title || 'Без названия'}</option>;
          })}
        </select>
        <span className="rp-chapter-mode">только чтение</span>
      </div>
      {data === undefined ? (
        <p style={note} role="status">{isError ? 'Не удалось загрузить главу.' : isPending ? 'Загрузка…' : ''}</p>
      ) : empty ? (
        <p style={note}>В этой главе пока нет текста.</p>
      ) : (
        <div className="rp-chapter-text" dangerouslySetInnerHTML={{ __html: html }} />
      )}
    </>
  );
}
