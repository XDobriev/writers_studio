// «Полный архив» на странице экспорта. Описание: docs/features/book-archive.md.
import { useState } from 'react';
import { trackGoal } from '../lib/analytics';
import { todayLocalISODate } from '../lib/dates';
import { slugify, triggerDownload } from '../lib/export';
import type { Book } from '../lib/supabase';
import { useErrorState } from '../lib/useErrorState';
import { ErrorBanner } from './ErrorBanner';
import { Icon } from './Icon';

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
      const { blob, missing } = await buildBookArchive(book.id);
      triggerDownload(blob, `${slugify(book.title)}-архив-${todayLocalISODate()}.zip`);
      trackGoal('archive_download');
      setDone(missing
        ? `Архив скачан, но не скачалось картинок: ${missing}. Вместо них остались ссылки. Свои картинки можно попробовать выгрузить ещё раз.`
        : 'Архив скачан. Храните его там, где держите важные файлы.');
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
          Вся книга одним ZIP: главы, сцены, герои с отношениями, карта, хронология, заметки и картинки.
          Из него можно восстановить книгу через «Импорт» на полке. Прежние версии глав и корзина не входят.
        </p>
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
