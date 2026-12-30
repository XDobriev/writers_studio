// «Полный архив» на странице экспорта. Описание: docs/features/book-archive.md.
import { planLimits } from '../lib/profiles';
import { useState } from 'react';
import { trackGoal } from '../lib/analytics';
import { todayLocalISODate } from '../lib/dates';
import { slugify, triggerDownload } from '../lib/export';
import type { Book } from '../lib/supabase';
import { useErrorState } from '../lib/useErrorState';
import { ErrorBanner } from './ErrorBanner';
import { Icon } from './Icon';

const free = planLimits(false);

export function BookArchiveCard({ book }: { book: Book }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const { error, setError, clearError } = useErrorState();

  const download = async () => {
    setBusy(true);
    setDone(null);
    clearError();
    try {
      const { buildBookArchive } = await import('../lib/bookArchiveExport');
      const { blob, missing, rejected } = await buildBookArchive(book.id);
      triggerDownload(blob, `${slugify(book.title)}-архив-${todayLocalISODate()}.zip`);
      trackGoal('archive_download');
      setDone([
        'Архив скачан.',
        missing > 0 && `Не скачалось картинок: ${missing}, вместо них остались ссылки. Можно попробовать ещё раз.`,
        rejected > 0 && `Не вошли записи, которые не поместились в бесплатный тариф: ${rejected}.`,
        !missing && !rejected && 'Храните его там, где держите важные файлы.',
      ].filter(Boolean).join(' '));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="archive-card" aria-labelledby="archive-card-title">
      <div>
        <h3 id="archive-card-title">Полный архив</h3>
        <p>
          Вся книга одним ZIP: главы, сцены, герои с отношениями, карта, хронология, энциклопедия, заметки и картинки.
          Из него можно восстановить книгу через «Импорт» на полке: создастся новая, поэтому на бесплатном тарифе нужно свободное место.
        </p>
        <p>
          Сам архив всегда полный. При восстановлении на бесплатном тарифе в книгу войдут не больше {free.maxCharacters} героев,{' '}
          {free.maxTimelineEvents} событий и {free.maxArticles} статей энциклопедии.
        </p>
        <p>Не входят прежние версии глав, корзина, статистика по дням, серия, соавторы и ссылка для чтения.</p>
      </div>
      <button type="button" className="btn" onClick={() => void download()} disabled={busy}>
        {busy ? <span className="btn-spinner" /> : <Icon name="download" size={14} />}
        {busy ? 'Собираем…' : 'Скачать архив'}
      </button>
      <p role="status" className="archive-card__done">{done}</p>
      {error && <ErrorBanner message={error} onDismiss={clearError} size="sm" />}
    </section>
  );
}
