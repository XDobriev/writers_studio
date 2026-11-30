import { useMemo, useState } from 'react';
import type { ChapterMeta } from '../lib/chapters';
import { plural } from '../lib/i18n';
import { useBookOfflineStats, useOfflinePendingCount } from '../lib/offlineStore';
import { preloadBookChaptersOffline } from '../lib/offlinePreload';
import { useOnlineStatus } from '../lib/useOnlineStatus';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} КБ`;
  return `${(kb / 1024).toFixed(1)} МБ`;
}

export function OfflineBookCard({
  bookId,
  chapters,
}: {
  bookId: string;
  chapters: ChapterMeta[];
}) {
  const isOnline = useOnlineStatus();
  const chapterIds = useMemo(() => chapters.map((c) => c.id), [chapters]);
  const stats = useBookOfflineStats(bookId, chapterIds);
  const pendingCount = useOfflinePendingCount(bookId);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totalChapters = chapters.length;
  const cachedChapters = Math.min(stats.cachedChapters, totalChapters);
  const isReady = totalChapters === 0 || cachedChapters >= totalChapters;

  const handlePrepare = async () => {
    if (!isOnline || syncing) return;
    setSyncing(true);
    setError(null);
    try {
      await preloadBookChaptersOffline(bookId, chapters);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить главы для офлайна');
    } finally {
      setSyncing(false);
    }
  };

  const dotColor = pendingCount > 0
    ? 'var(--warn)'
    : isReady
      ? 'var(--ok)'
      : 'var(--accent-2)';

  const title = pendingCount > 0
    ? 'Есть локальные правки'
    : isReady
      ? 'Доступна офлайн'
      : 'Подготовка к офлайну';

  const pendingSuffix = pendingCount > 0
    ? ` · ${pendingCount} ${plural(pendingCount, 'правка ждёт', 'правки ждут', 'правок ждут')} сети`
    : '';

  const summary = totalChapters === 0
    ? (pendingCount > 0
      ? `Новые главы сохраняются на устройстве${pendingSuffix}`
      : 'Новые главы будут сохраняться на устройстве автоматически.')
    : `${cachedChapters} из ${totalChapters} ${plural(totalChapters, 'главы', 'глав', 'глав')} на устройстве`
      + (stats.totalBytes > 0 ? ` · ${formatBytes(stats.totalBytes)}` : '')
      + pendingSuffix;

  return (
    <section
      aria-label="Офлайн-доступ книги"
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--border-soft)',
        borderRadius: 12,
        padding: '16px 20px',
        marginBottom: 20,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px 16px',
      }}
    >
      <div style={{ minWidth: 0, flex: '1 1 240px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: '500 13px var(--font-ui)', color: 'var(--ink)' }}>
          <span
            aria-hidden="true"
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: dotColor,
              flexShrink: 0,
            }}
          />
          <span>{title}</span>
        </div>
        <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4, lineHeight: 1.45 }}>
          {summary}
        </div>
        {error && (
          <div role="alert" style={{ fontSize: 12, color: 'var(--danger)', marginTop: 6 }}>
            {error}
          </div>
        )}
      </div>

      <button
        type="button"
        className="btn btn--ghost"
        disabled={!isOnline || syncing || totalChapters === 0}
        onClick={() => { void handlePrepare(); }}
        style={{ flexShrink: 0, fontSize: 12 }}
      >
        {!isOnline
          ? 'В офлайне'
          : syncing
            ? 'Загрузка…'
            : isReady
              ? 'Обновить копию'
              : 'Скачать для офлайна'}
      </button>
    </section>
  );
}
