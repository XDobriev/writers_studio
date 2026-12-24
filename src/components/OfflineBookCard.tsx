import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ChapterMeta } from '../lib/chapters';
import { toLocalISODate } from '../lib/dates';
import { plural } from '../lib/i18n';
import {
  buildOfflineBackupSnapshot,
  clearBookOfflineConflicts,
  dismissOfflineConflict,
  useBookOfflineStats,
  useOfflineConflicts,
  useOfflinePendingCount,
  useOfflineStorageLost,
  type OfflineConflictRecord,
} from '../lib/offlineStore';
import { preloadBookChaptersOffline } from '../lib/offlinePreload';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import { usePlanLimitRejections, useSendingCount } from '../lib/planLimitRejections';
import { Icon } from './Icon';
import { toUserMessage } from '../lib/errors';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} КБ`;
  return `${(kb / 1024).toFixed(1)} МБ`;
}

// Копия главы лежит в её версиях, копия свободной сцены — отдельной сценой в черновиках,
// копия текста персонажа, события, локации или заметки — заметкой.
function conflictsHeading(conflicts: OfflineConflictRecord[]): string {
  const places = [
    conflicts.some((c) => c.kind === undefined) && '«Версиях»',
    conflicts.some((c) => c.kind === 'draft') && '«Черновиках»',
    conflicts.some((c) => c.kind === 'note') && '«Заметках»',
  ].filter(Boolean) as string[];
  const where = places.length > 1 ? `${places.slice(0, -1).join(', ')} и ${places.at(-1)}` : places[0];
  return conflicts.length > 1
    ? `Конфликты правок (${conflicts.length}): копии сохранены в ${where}`
    : `Конфликт правок: копия сохранена в ${where}`;
}

function conflictSummary(c: OfflineConflictRecord): string {
  if (c.deleted === 'chapter') return `Вы удалили главу, а в ней был ещё текст · он здесь: ${c.versionLabel}`;
  if (c.deleted === 'here') return `Вы убрали сцену, а в ней был ещё текст · он здесь: ${c.versionLabel}`;
  if (c.deleted === 'chapter-elsewhere') return `Главу удалили в другом месте · ваш текст: ${c.versionLabel}`;
  if (c.deleted === 'elsewhere') return `Сцену удалили или перенесли · ваш текст: ${c.versionLabel}`;
  if (c.kind === 'note') return `Записан ваш текст · другой вариант: ${c.versionLabel}`;
  return `При сохранении ${c.kind === 'draft' ? 'в сцену' : 'в главу'} записан ваш текст · копия: ${c.versionLabel}`;
}

function conflictTarget(bookId: string, c: OfflineConflictRecord): { to: string; action: string; label: string } {
  if (c.kind === 'note') return { to: `/books/${bookId}/notes`, action: 'Открыть заметки', label: `Открыть заметки: «${c.chapterTitle}»` };
  const scene = c.kind === 'draft';
  return {
    to: `/books/${bookId}/editor?${scene ? 'draft' : 'chapter'}=${c.chapterId}`,
    action: scene ? 'Открыть сцену' : 'Открыть главу',
    label: `Открыть ${scene ? 'сцену' : 'главу'} «${c.chapterTitle}»`,
  };
}

export function OfflineBookCard({
  bookId,
  bookTitle,
  chapters,
}: {
  bookId: string;
  bookTitle?: string;
  chapters: ChapterMeta[];
}) {
  const isOnline = useOnlineStatus();
  const chapterIds = useMemo(() => chapters.map((c) => c.id), [chapters]);
  const stats = useBookOfflineStats(bookId, chapterIds);
  const pendingCount = useOfflinePendingCount(bookId);
  const conflicts = useOfflineConflicts(bookId);
  const rejectedCount = usePlanLimitRejections(bookId).length;
  const waiting = useSendingCount(bookId);
  const [syncing, setSyncing] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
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
      setError(toUserMessage(e, 'Не удалось загрузить главы для офлайна. Попробуйте ещё раз.'));
    } finally {
      setSyncing(false);
    }
  };

  const handleDownloadBackup = async () => {
    if (backingUp) return;
    setBackingUp(true);
    setError(null);
    try {
      const snapshot = await buildOfflineBackupSnapshot(bookId, bookTitle ?? null);
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const dateStr = toLocalISODate(new Date());
      const a = document.createElement('a');
      a.href = url;
      a.download = `avtorstudio-backup-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(toUserMessage(e, 'Не удалось создать резервную копию. Попробуйте ещё раз.'));
    } finally {
      setBackingUp(false);
    }
  };

  // Без локального хранилища «доступна офлайн» и «на устройстве» были бы неправдой (L-32).
  const storageLost = useOfflineStorageLost();

  const dotColor = storageLost || pendingCount > 0
    ? 'var(--warn)'
    : isReady
      ? 'var(--ok)'
      : 'var(--accent-2)';

  const title = storageLost
    ? 'Офлайн-доступ не работает'
    : pendingCount > 0
      ? 'Есть локальные правки'
      : isReady
        ? 'Доступна офлайн'
        : 'Подготовка к офлайну';

  const pendingSuffix = (waiting > 0
    ? ` · ${waiting} ${plural(waiting, 'правка ждёт', 'правки ждут', 'правок ждут')} сети`
    : '') + (rejectedCount > 0 ? ` · ${rejectedCount} не отправлено: лимит тарифа` : '');

  const summary = storageLost
    ? `Браузер не даёт сохранять на устройстве: неотправленное держится только в этой вкладке${pendingSuffix}`
    : totalChapters === 0
    ? (pendingCount > 0
      ? `Локальные правки сохранены на устройстве${pendingSuffix}`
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
        borderRadius: 'var(--r-3)',
        padding: '16px 20px',
        marginBottom: 20,
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px 16px',
        }}
      >
        <div style={{ minWidth: 0, flex: '1 1 240px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, font: '500 var(--fs-ui) var(--font-ui)', color: 'var(--ink)' }}>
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
          <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--ink-3)', marginTop: 4, lineHeight: 1.45 }}>
            {summary}
          </div>
          {error && (
            <div role="alert" style={{ fontSize: 'var(--fs-sm)', color: 'var(--danger)', marginTop: 6 }}>
              {error}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flexShrink: 0 }}>
          {pendingCount > 0 && (
            <button
              type="button"
              className="btn btn--ghost"
              disabled={backingUp}
              onClick={() => { void handleDownloadBackup(); }}
              style={{ fontSize: 'var(--fs-sm)', border: '1px solid var(--border-soft)' }}
              title="Скачать локальную резервную копию несинхронизированных правок в JSON"
            >
              <Icon name="download" size={13} />
              {backingUp ? 'Сохранение…' : 'Скачать бэкап'}
            </button>
          )}
          <button
            type="button"
            className="btn btn--ghost"
            disabled={!isOnline || syncing || totalChapters === 0 || storageLost}
            onClick={() => { void handlePrepare(); }}
            style={{ fontSize: 'var(--fs-sm)', border: '1px solid var(--border-soft)' }}
          >
            {!isOnline
              ? 'В офлайне'
              : syncing
                ? 'Загрузка…'
                : isReady
                  ? 'Обновить копию'
                  : 'Скачать для офлайна'}
          </button>
        </div>
      </div>

      {conflicts.length > 0 && (
        <div
          role="region"
          aria-label="Конфликты после синхронизации"
          style={{
            borderTop: '1px solid var(--border-soft)',
            paddingTop: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div
              aria-live="polite"
              style={{ display: 'flex', alignItems: 'center', gap: 8, font: '500 var(--fs-sm) var(--font-ui)', color: 'var(--ink)' }}
            >
              <span
                aria-hidden="true"
                style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--warn)', flexShrink: 0 }}
              />
              <span>{conflictsHeading(conflicts)}</span>
            </div>
            {conflicts.length > 1 && (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => { void clearBookOfflineConflicts(bookId); }}
                style={{ fontSize: 'var(--fs-sm)', padding: '6px 12px', minHeight: 34 }}
              >
                Отметить все решёнными
              </button>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {conflicts.map((c) => (
              <div
                key={c.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                  background: 'var(--surface-2)',
                  border: '1px solid var(--border-soft)',
                  borderRadius: 'var(--r-2)',
                  padding: '8px 12px',
                }}
              >
                <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                  <div
                    title={c.chapterTitle}
                    style={{ font: '500 var(--fs-sm) var(--font-ui)', color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  >
                    {c.chapterTitle}
                  </div>
                  <div style={{ fontSize: 'var(--fs-meta)', color: 'var(--ink-3)', marginTop: 2 }}>
                    {conflictSummary(c)}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <Link
                    to={conflictTarget(bookId, c).to}
                    className="btn btn--ghost"
                    style={{ textDecoration: 'none', fontSize: 'var(--fs-sm)', padding: '6px 12px', minHeight: 34, border: '1px solid var(--border-soft)' }}
                    aria-label={conflictTarget(bookId, c).label}
                  >
                    {conflictTarget(bookId, c).action}
                  </Link>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => { void dismissOfflineConflict(c.id); }}
                    style={{ fontSize: 'var(--fs-sm)', padding: '6px 12px', minHeight: 34, border: '1px solid var(--border-soft)' }}
                    aria-label={`Понятно: скрыть уведомление о конфликте для «${c.chapterTitle}»`}
                  >
                    Понятно
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
