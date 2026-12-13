import { Link } from 'react-router-dom';
import { Icon } from './Icon';
import { describeLastEdit } from '../lib/continueWriting';
import { fmtNumber, plural } from '../lib/i18n';
import type { ChapterMeta } from '../lib/chapters';

/**
 * Главное действие обзора книги: вернуться в главу, где автор остановился.
 * Правило выбора главы и подписи времени — в `lib/continueWriting.ts`; описание — docs/features/dashboard.md.
 */
export function ContinueWriting({ bookId, chapter }: {
  bookId: string;
  chapter: Pick<ChapterMeta, 'id' | 'title' | 'words' | 'updated_at'>;
}) {
  return (
    <section className="db-continue" aria-labelledby="db-continue-title">
      <div className="db-continue__text">
        <h2 id="db-continue-title" className="db-continue__title">{chapter.title}</h2>
        <div className="db-continue__meta">
          последняя правка {describeLastEdit(chapter.updated_at)} · <span className="db-continue__words">{fmtNumber(chapter.words)} {plural(chapter.words, 'слово', 'слова', 'слов')}</span>
        </div>
      </div>
      <Link to={`/books/${bookId}/editor?chapter=${chapter.id}`} className="btn btn--primary db-continue__cta">
        <Icon name="pencil" size={14} /> Продолжить писать
      </Link>
    </section>
  );
}
