// Восстановление книги из полного архива внутри окна импорта. Описание: docs/features/book-archive.md.
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { trackGoal } from '../lib/analytics';
import { fitToPlan, type BookArchive } from '../lib/bookArchive';
import type { OpenedArchive } from '../lib/bookArchiveRestore';
import { toUserMessage } from '../lib/errors';
import { plural } from '../lib/i18n';
import { saveImportNotice } from '../lib/importNotice';
import type { PlanLimits } from '../lib/profiles';
import { QUERY_KEYS } from '../lib/queries';
import { LeftoverBookError } from '../lib/unfinishedRestore';
import { flushPersistedQueryCache } from '../lib/queryPersister';
import type { Book } from '../lib/supabase';
import { ErrorBanner } from './ErrorBanner';

const count = (n: number, one: string, few: string, many: string) => `${n.toLocaleString('ru-RU')} ${plural(n, one, few, many)}`;

function contents({ rows }: BookArchive): string[] {
  const words = rows.chapters.reduce((sum, c) => sum + (c.words as number), 0);
  const parts: [number, string][] = [
    [rows.chapters.length, `${count(rows.chapters.length, 'глава', 'главы', 'глав')}, ${count(words, 'слово', 'слова', 'слов')}`],
    [rows.draft_scenes.length, count(rows.draft_scenes.length, 'сцена вне глав', 'сцены вне глав', 'сцен вне глав')],
    [rows.characters.length, count(rows.characters.length, 'герой', 'героя', 'героев')],
    [rows.character_relationships.length, count(rows.character_relationships.length, 'связь между героями', 'связи между героями', 'связей между героями')],
    [rows.locations.length, count(rows.locations.length, 'место на карте', 'места на карте', 'мест на карте')],
    [rows.timeline_events.length, count(rows.timeline_events.length, 'событие хронологии', 'события хронологии', 'событий хронологии')],
    [rows.encyclopedia_articles.length, count(rows.encyclopedia_articles.length, 'статья энциклопедии', 'статьи энциклопедии', 'статей энциклопедии')],
    [rows.notes.length, count(rows.notes.length, 'заметка', 'заметки', 'заметок')],
  ];
  return parts.filter(([n]) => n > 0).map(([, label]) => label);
}

// Разбор ZIP и запись книги нужны редко: полка грузит их, только когда выбран архив.
const loadRestore = () => import('../lib/bookArchiveRestore');

export function ArchiveRestore({ file, userId, limits, trialAhead, onBusy, onReset, onClose, onNeedUpgrade }: {
  file: File;
  userId: string | undefined;
  limits: PlanLimits;
  trialAhead: boolean;
  /** Пока книга создаётся, окно закрывать нельзя. */
  onBusy: (busy: boolean) => void;
  onReset: () => void;
  onClose: () => void;
  onNeedUpgrade: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [archive, setArchive] = useState<OpenedArchive | null>(null);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let live = true;
    loadRestore().then((m) => m.openArchive(file)).then(
      (opened) => { if (live) { setArchive(opened); setTitle(opened.book.title); } },
      (e) => { if (live) setError(toUserMessage(e)); },
    );
    return () => { live = false; };
  }, [file]);

  useEffect(() => {
    if (!creating) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [creating]);

  const restore = async () => {
    if (!archive || !userId || creating) return;
    setCreating(true);
    onBusy(true);
    setError(null);
    try {
      const { book, skippedImages } = await (await loadRestore()).restoreArchive({ archive, title: title.trim(), userId, limits });
      queryClient.setQueryData<Book[]>(QUERY_KEYS.books(userId), (prev) => [book, ...(prev ?? []).filter((b) => b.id !== book.id)]);
      void flushPersistedQueryCache();
      saveImportNotice(book.id, skippedImages);
      trackGoal('archive_restored');
      onBusy(false);
      onClose();
      navigate(`/books/${book.id}`);
    } catch (e) {
      onBusy(false);
      setCreating(false);
      setError(`Не удалось восстановить книгу. ${e instanceof LeftoverBookError ? e.message : toUserMessage(e)}`);
    }
  };

  const kept = archive && fitToPlan(archive, limits);
  const lostHeroes = archive && kept ? archive.rows.characters.length - kept.rows.characters.length : 0;
  const lostEvents = archive && kept ? archive.rows.timeline_events.length - kept.rows.timeline_events.length : 0;
  const lostArticles = archive && kept ? archive.rows.encyclopedia_articles.length - kept.rows.encyclopedia_articles.length : 0;
  const lost = new Intl.ListFormat('ru').format([
    lostHeroes > 0 && `${count(lostHeroes, 'герой', 'героя', 'героев')} с отношениями`,
    lostEvents > 0 && count(lostEvents, 'событие', 'события', 'событий'),
    lostArticles > 0 && count(lostArticles, 'статья', 'статьи', 'статей'),
  ].filter((part) => part !== false));

  return (
    <>
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} size="sm" />}
      {!archive && !error && <div className="import-status" role="status"><span className="btn-spinner" /> Читаем «{file.name}»…</div>}

      {archive && kept && (
        <>
          <div>
            <label htmlFor="archive-title" className="label">Название книги</label>
            <input id="archive-title" className="input" value={title} maxLength={120} disabled={creating} onChange={(e) => setTitle(e.target.value)} />
            <div className="input-hint">Создастся новая книга. Остальные книги на полке не изменятся.</div>
          </div>
          <div>
            <div className="label">В архиве</div>
            <ul className="import-notices" aria-label="Что в архиве">
              {contents(archive).map((line) => <li key={line}>{line}</li>)}
            </ul>
          </div>
          {archive.rows.chapters.length === 0 && archive.rows.character_relationship_events.length > 0 && (
            <p className="archive-limits" role="note">История отношений по главам не восстановится: в архиве нет ни одной главы.</p>
          )}
          {lost && (
            <div className="archive-limits" role="note">
              <p>
                На бесплатном тарифе в книге помещаются {count(limits.maxCharacters, 'герой', 'героя', 'героев')},{' '}
                {count(limits.maxTimelineEvents, 'событие', 'события', 'событий')} и{' '}
                {count(limits.maxArticles, 'статья', 'статьи', 'статей')} энциклопедии. Не войдут: {lost}.
                {lostHeroes > 0 && ` Останутся: ${kept.rows.characters.map((c) => (c.name as string).trim() || 'без имени').join(', ')}.`}
              </p>
              <p>Главы, сцены, карта и заметки восстановятся целиком. Архив не изменится: с Pro его можно восстановить полностью.</p>
              {trialAhead && <p>Семь дней Pro у вас ещё впереди и включатся, как только книга восстановится. Чтобы вошло всё, включите их сейчас.</p>}
            </div>
          )}
        </>
      )}

      <div className="archive-actions">
        <button type="button" className="btn btn--ghost" onClick={onReset} disabled={creating}>Другой файл</button>
        <button type="button" className="btn btn--ghost" onClick={onClose} disabled={creating}>Отмена</button>
        {lost && <button type="button" className="btn" onClick={onNeedUpgrade} disabled={creating}>Включить Pro</button>}
        {archive && (
          <button type="button" className="btn btn--primary" onClick={() => void restore()} disabled={creating || !title.trim()}>
            {creating && <span className="btn-spinner" />}
            {creating ? 'Восстанавливаем…' : lost ? 'Восстановить без них' : 'Восстановить книгу'}
          </button>
        )}
      </div>
    </>
  );
}
