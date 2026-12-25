import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { articleQuotes } from '../lib/articleMentions';
import type { Article } from '../lib/encyclopedia';
import { plural } from '../lib/i18n';
import { useChapterTextEntries } from '../lib/useLocationChapters';

const FIRST = 5;
const SETTLE_MS = 600;

/** Название набирают по буквам, а поиск идёт по текстам всех глав: ждём паузы. */
function useSettledArticle(article: Article): Article {
  const { title, aliases, match_lowercase } = article;
  const names = [title, ...aliases].join('\n');
  const [settled, setSettled] = useState(article);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(article), SETTLE_MS);
    return () => clearTimeout(timer);
    // Описание на поиск не влияет: набор в нём не должен запускать пересчёт.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [names, match_lowercase]);
  return settled;
}

/** В каких главах встречается статья: фраза с первым упоминанием, нажатие открывает главу. */
export function ArticleChapters({ article, readOnly }: { article: Article; readOnly: boolean }) {
  const settled = useSettledArticle(article);
  const { data, isPending, isError, refetch } = useChapterTextEntries(article.book_id, true);
  const [all, setAll] = useState(false);
  const quotes = useMemo(() => (data ? articleQuotes(data, settled) : []), [data, settled]);

  if (!article.title.trim() && article.aliases.length === 0) return null;
  const shown = all ? quotes : quotes.slice(0, FIRST);
  const rest = quotes.length - shown.length;

  return (
    <section className="en-ch">
      <h2>
        Где встречается
        {quotes.length > 0 && <span>{quotes.length} {plural(quotes.length, 'глава', 'главы', 'глав')}</span>}
      </h2>
      {!data && isError ? (
        <p className="en-hint">
          Не удалось прочитать главы. <button type="button" className="en-link" onClick={() => { void refetch(); }}>Повторить</button>
        </p>
      ) : !data || isPending ? (
        <p className="en-hint">Ищем в главах…</p>
      ) : quotes.length === 0 ? (
        <p className="en-hint">В главах пока не встречается.{!readOnly && ' Если слово есть в тексте, впишите его форму в «Другие названия».'}</p>
      ) : (
        <>
          {shown.map((q) => (
            <Link key={q.id} className="en-q" to={`/books/${article.book_id}/editor?chapter=${q.id}`}>
              <span className="en-q__ch">{q.title || 'Без названия'}</span>
              <span className="en-q__t">{q.before}<b>{q.match}</b>{q.after}</span>
            </Link>
          ))}
          {rest > 0 && (
            <button type="button" className="en-link en-more" onClick={() => setAll(true)}>
              Ещё {rest} {plural(rest, 'глава', 'главы', 'глав')}
            </button>
          )}
        </>
      )}
    </section>
  );
}
