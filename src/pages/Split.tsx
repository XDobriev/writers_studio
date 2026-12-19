import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useResponsive } from '../lib/useResponsive';
import { Icon } from '../components/Icon';
import { RichEditor } from '../components/RichEditor';
import { CharacterHoverCard } from '../components/CharacterHoverCard';
import { LocationHoverCard } from '../components/LocationHoverCard';
import type { Character } from '../lib/characters';
import type { Location } from '../lib/locations';
import { PlaceMentionsContext } from '../lib/placeMentions';
import { useCharacterHover } from '../lib/useCharacterHover';
import { useLocationHover } from '../lib/useLocationHover';
import { SaveNotice, UnsavedBanner } from '../components/SaveStatusBanners';
import { type ChapterMeta } from '../lib/chapters';
import { computeChapterRanks } from '../lib/chapterNumbering';
import { useBook, useChapters, useCharacters, useLocations } from '../lib/queries';
import { useAwaitedChapter, useChaptersChecked } from '../lib/useAwaitedChapter';
import { useAuth } from '../lib/auth';
import { useBookEntitlements } from '../lib/useBookEntitlements';
import { useChapterAutosave, type ChapterAutosave } from '../lib/useChapterAutosave';
import { useChapterSession } from '../lib/useChapterSession';
import { saveStatusLabel, useSaveShortcut } from '../lib/saveStatus';
import { useOnlineStatus } from '../lib/useOnlineStatus';

type Side = 'left' | 'right';

// Постоянные ссылки: поиск имён кэшируется по массиву.
const NO_CHARACTERS: Character[] = [];
const NO_PLACES: Location[] = [];

export default function Split() {
  const { id: bookId } = useParams<{ id: string }>();
  const { isMobile } = useResponsive();
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const { user, isOfflineSession } = useAuth();
  const { isPro } = useBookEntitlements(bookId);

  useEffect(() => {
    if (isMobile && bookId) navigate(`/books/${bookId}/editor`, { replace: true });
  }, [isMobile, bookId, navigate]);

  // Данные через React Query — тот же кэш, что у редактора: правки отсюда
  // сразу видны в «Студии» и не перезаписываются её устаревшей копией.
  const { data: book, error: bookError } = useBook(bookId);
  const chaptersQuery = useChapters(bookId);
  const { data: chapters, error: chaptersError } = chaptersQuery;
  const chaptersChecked = useChaptersChecked(chaptersQuery, bookId);
  // Неудачное фоновое перечитывание не убирает экран, пока показывать есть что.
  const loadError = ((book ? null : bookError) ?? (chapters ? null : chaptersError))?.message ?? null;
  // Подсветка героев и мест — та же, что в редакторе.
  const { data: characters = NO_CHARACTERS } = useCharacters(bookId);
  const { data: places = NO_PLACES } = useLocations(bookId);

  const autosave = useChapterAutosave({ bookId, userId: user?.id, isPro, isOfflineSession });
  const { flush, saveState } = autosave;
  const online = useOnlineStatus();

  const leftId = search.get('left');
  const rightId = search.get('right');
  const awaiting = {
    bookId, chapters, checked: chaptersChecked,
    outboxRestored: autosave.outboxRestored !== false, isOfflineSession,
  };
  const leftPending = useAwaitedChapter({ ...awaiting, wantedId: leftId });
  const rightPending = useAwaitedChapter({ ...awaiting, wantedId: rightId });
  const chapterPending = leftPending || rightPending;

  // Одна глава в обеих панелях запрещена: два независимых редактора одного текста
  // затирали бы правки друг друга.
  useEffect(() => {
    if (!chapters || chapters.length < 2 || chapterPending) return;
    const next = new URLSearchParams(search);
    let changed = false;
    const has = (id: string | null) => !!id && chapters.some((c) => c.id === id);
    let left = leftId;
    if (!has(left)) {
      left = chapters[0].id;
      next.set('left', left);
      changed = true;
    }
    if (!has(rightId) || rightId === left) {
      const fallback = chapters.find((c) => c.id !== left) ?? chapters[0];
      next.set('right', fallback.id);
      changed = true;
    }
    if (changed) setSearch(next, { replace: true });
  }, [chapters, chapterPending, leftId, rightId, search, setSearch]);

  const select = useCallback((side: Side, id: string) => {
    const next = new URLSearchParams(search);
    next.set(side, id);
    setSearch(next, { replace: false });
  }, [search, setSearch]);

  useSaveShortcut(() => { void flush(); });

  const chapterRanks = useMemo(() => computeChapterRanks(chapters ?? []), [chapters]);

  const leftChapter = useMemo(
    () => (chapters && leftId ? chapters.find((c) => c.id === leftId) ?? null : null),
    [chapters, leftId],
  );
  const rightChapter = useMemo(
    () => (chapters && rightId && rightId !== leftId ? chapters.find((c) => c.id === rightId) ?? null : null),
    [chapters, rightId, leftId],
  );

  if (!bookId) return <Navigate to="/books" replace />;

  if (loadError) {
    return (
      <div className="as page-fill" style={{ color: 'var(--ink)', padding: 32 }}>
        <div style={{ color: 'var(--danger)' }}>Ошибка: {loadError}</div>
        <Link to={`/books/${bookId}/editor`} className="btn" style={{ marginTop: 16, textDecoration: 'none' }}>← Назад к редактору</Link>
      </div>
    );
  }

  if (!book || !chapters || (chapterPending && !isMobile)) {
    return (
      <div className="as page-fill--center">
        <div className="page-spinner" />
      </div>
    );
  }

  if (isMobile) {
    return <Navigate to={`/books/${bookId}/editor${leftId ? `?chapter=${leftId}` : ''}`} replace />;
  }

  if (chapters.length < 2) {
    return (
      <div className="as page-fill--center" style={{ color: 'var(--ink-2)', padding: 32, flexDirection: 'column', gap: 14 }}>
        <div style={{ font: '500 var(--fs-lg) var(--font-serif)' }}>Для сравнения нужно минимум две главы.</div>
        <div style={{ color: 'var(--ink-3)', fontSize: 'var(--fs-ui)' }}>Сейчас в книге {chapters.length === 0 ? 'нет глав' : 'одна глава'}.</div>
        <Link to={`/books/${bookId}/editor`} className="btn btn--primary" style={{ textDecoration: 'none' }}>← Открыть редактор</Link>
      </div>
    );
  }

  const statusText = saveStatusLabel('split', saveState, null, undefined, online).text;

  return (
    <div className="as as-app" style={{ height: '100dvh', overflow: 'hidden' }}>
      <main style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, background: 'var(--bg)', overflow: 'hidden', gridColumn: '1 / -1' }}>
        <div className="tb" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Link to={`/books/${bookId}`} className="btn btn--ghost" style={{ textDecoration: 'none', fontSize: 'var(--fs-sm)' }}>← {book.title}</Link>
            <span className="chip" style={{ borderColor: 'var(--accent)', color: 'var(--accent)', background: 'var(--accent-soft)' }}>Сравнение глав</span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <Link to={`/books/${bookId}/editor${leftId ? `?chapter=${leftId}` : ''}`} className="tb-btn" style={{ textDecoration: 'none' }} title="Редактор" aria-label="Редактор"><Icon name="book" size={15} /></Link>
            <Link to={`/books/${bookId}/focus${leftId ? `?chapter=${leftId}` : ''}`} className="tb-btn" style={{ textDecoration: 'none' }} title="Фокус на весь экран" aria-label="Фокус на весь экран"><Icon name="focus" size={15} /></Link>
          </div>
        </div>
        {saveState === 'error' && <UnsavedBanner onRetry={() => { void flush(); }} />}
        {autosave.notice && <SaveNotice message={autosave.notice} onDismiss={autosave.clearNotice} />}

        <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, background: 'var(--border-soft)', overflow: 'hidden' }}>
          <PlaceMentionsContext.Provider value={places}>
            {(['left', 'right'] as const).map((side) => (
              <Pane
                key={side}
                side={side}
                chapter={side === 'left' ? leftChapter : rightChapter}
                otherId={side === 'left' ? rightId : leftId}
                chapters={chapters}
                chapterRanks={chapterRanks}
                autosave={autosave}
                userId={user?.id}
                isPro={isPro}
                characters={characters}
                places={places}
                onSelect={(id) => select(side, id)}
              />
            ))}
          </PlaceMentionsContext.Provider>
        </div>

        <div className="status">
          <span>{statusText}</span>
          <span style={{ color: 'var(--ink-4)' }}>·</span>
          <span>
            слева: {leftChapter?.title ?? '—'} · справа: {rightChapter?.title ?? '—'}
          </span>
        </div>
      </main>
    </div>
  );
}

function Pane({ side, chapter, otherId, chapters, chapterRanks, autosave, userId, isPro, characters, places, onSelect }: {
  chapterRanks?: ReturnType<typeof computeChapterRanks>;
  side: Side;
  chapter: ChapterMeta | null;
  otherId: string | null;
  chapters: ChapterMeta[];
  autosave: ChapterAutosave;
  userId: string | undefined;
  isPro: boolean;
  characters: Character[];
  places: Location[];
  onSelect: (id: string) => void;
}) {
  const [editor, setEditor] = useState<Editor | null>(null);
  // У уничтоженного редактора чтение view.dom бросает исключение.
  const editorDom = editor && !editor.isDestroyed ? (editor.view.dom as HTMLElement) : null;
  const charHover = useCharacterHover(editorDom, characters);
  const placeHover = useLocationHover(editorDom, places);
  const { content, ready, onSeed, onEdit: onContentChange, onExternalText } = useChapterSession(autosave, {
    chapterId: chapter?.id ?? null,
    bookId: chapter?.book_id,
    updatedAt: chapter?.updated_at,
    userId,
    isPro,
  });

  const paneEditorStyle =
    'outline:none;font-family:var(--font-serif);color:var(--ink);font-size:15.5px;line-height:1.7;';

  return (
    <div style={{ background: 'var(--bg)', display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <div style={{ height: 36, flexShrink: 0, padding: '0 12px', display: 'flex', alignItems: 'center', gap: 10, borderBottom: '1px solid var(--border-soft)', background: 'var(--bg-deep)' }}>
        <span style={{ font: '500 var(--fs-tiny) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.14em', textTransform: 'uppercase', flexShrink: 0 }}>{side === 'left' ? 'слева' : 'справа'}</span>
        <select
          value={chapter?.id ?? ''}
          onChange={(e) => onSelect(e.target.value)}
          aria-label={side === 'left' ? 'Глава слева' : 'Глава справа'}
          className="split-select"
        >
          {chapters.map((c, i) => (
            <option key={c.id} value={c.id} disabled={c.id === otherId}>
              {chapterRanks?.get(c.id)?.type && chapterRanks.get(c.id)!.type !== 'regular' ? c.title : `${chapterRanks?.get(c.id)?.displayNumber ?? String(i + 1).padStart(2, '0')} · ${c.title}`}{c.id === otherId ? ' (открыта в другой панели)' : ''}
            </option>
          ))}
        </select>
        <span style={{ font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--ink-3)', flexShrink: 0 }}>{chapter ? `${chapter.words.toLocaleString('ru-RU')} сл` : ''}</span>
      </div>
      <div className="editor-stack" style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '28px 24px 60px', background: 'var(--bg)' }}>
        {chapter && (
          <RichEditor
            value={content}
            onChange={onContentChange}
            contentKey={chapter.id}
            contentReady={ready}
            onSeed={onSeed}
            onExternalText={onExternalText}
            placeholder="Печатайте…"
            attributesStyle={paneEditorStyle}
            ariaLabel={`Текст главы — ${chapter.title || 'Без названия'}`}
            className="sheet"
            style={{ width: 520, maxWidth: '100%', flex: '1 0 auto', padding: '40px 48px 60px' }}
            characters={characters}
            onEditor={setEditor}
          />
        )}
      </div>
      {placeHover.shown && chapter && !charHover.shown && (
        <LocationHoverCard state={placeHover.shown} bookId={chapter.book_id} onMouseEnter={placeHover.onCardEnter} onMouseLeave={placeHover.onCardLeave} />
      )}
      {charHover.shown && chapter && (
        <CharacterHoverCard state={charHover.shown} bookId={chapter.book_id} onMouseEnter={charHover.onCardEnter} onMouseLeave={charHover.onCardLeave} />
      )}
    </div>
  );
}
