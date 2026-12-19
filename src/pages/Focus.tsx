import { useCallback, useEffect, useMemo } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { RichEditor } from '../components/RichEditor';
import { saveStatusLabel, useSaveShortcut } from '../lib/saveStatus';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import { computeChapterRanks } from '../lib/chapterNumbering';
import { plural } from '../lib/i18n';
import { useBook, useChapters } from '../lib/queries';
import { useAwaitedChapter, useChaptersChecked } from '../lib/useAwaitedChapter';
import { useAuth } from '../lib/auth';
import { useBookEntitlements } from '../lib/useBookEntitlements';
import { useChapterAutosave } from '../lib/useChapterAutosave';
import { useChapterSession } from '../lib/useChapterSession';
import { AmbientSoundControl } from '../components/AmbientSoundControl';
import { SaveNotice, UnsavedBanner } from '../components/SaveStatusBanners';

export default function Focus() {
  const { id: bookId } = useParams<{ id: string }>();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const { user, isOfflineSession } = useAuth();
  const { isPro } = useBookEntitlements(bookId);

  const { data: book, error: bookError } = useBook(bookId);
  const chaptersQuery = useChapters(bookId);
  const { data: chapters, error: chaptersError } = chaptersQuery;
  const chaptersChecked = useChaptersChecked(chaptersQuery, bookId);

  // Тот же путь сохранения, что в редакторе: очередь, черновик, версии, бэклинки.
  const autosave = useChapterAutosave({ bookId, userId: user?.id, isPro, isOfflineSession });
  const { flush, saveState } = autosave;
  const online = useOnlineStatus();

  const requestedId = search.get('chapter');
  const chapterPending = useAwaitedChapter({
    bookId, wantedId: requestedId, chapters, checked: chaptersChecked,
    outboxRestored: autosave.outboxRestored !== false, isOfflineSession,
  });
  const activeId = useMemo(() => {
    if (!chapters || chapters.length === 0 || chapterPending) return null;
    if (requestedId && chapters.some((c) => c.id === requestedId)) return requestedId;
    return chapters[0].id;
  }, [chapters, requestedId, chapterPending]);
  const { content: activeContent, ready: contentReady, onSeed, onEdit: onContentChange, onExternalText } = useChapterSession(autosave, {
    chapterId: activeId,
    bookId,
    updatedAt: chapters?.find((c) => c.id === activeId)?.updated_at,
    userId: user?.id,
    isPro,
  });

  const activeChapter = useMemo(
    () => (chapters && activeId ? chapters.find((c) => c.id === activeId) ?? null : null),
    [chapters, activeId],
  );
  const chapterRanks = useMemo(() => computeChapterRanks(chapters ?? []), [chapters]);
  const totalBookWords = useMemo(
    () => (chapters ? chapters.reduce((sum, c) => sum + (c.words ?? 0), 0) : (book?.words ?? 0)),
    [chapters, book?.words],
  );

  // Неудачное фоновое перечитывание не убирает экран, пока показывать есть что.
  const error = ((book ? null : bookError) ?? (chapters ? null : chaptersError))?.message ?? null;

  // Выход: дождаться записи (не дольше 3 с), чтобы редактор открылся с актуальной
  // точкой отсчёта на сервере. Текст в любом случае уже в кэше и в локальном черновике.
  const exit = useCallback(async () => {
    await Promise.race([flush(), new Promise((r) => setTimeout(r, 3000))]);
    const chapterId = activeId ?? (chapterPending ? requestedId : null);
    const target = chapterId
      ? `/books/${bookId}/editor?chapter=${chapterId}`
      : `/books/${bookId}/editor`;
    navigate(target);
  }, [activeId, chapterPending, requestedId, bookId, flush, navigate]);

  useEffect(() => {
    const onExitKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) void exit();
    };
    window.addEventListener('keydown', onExitKey);
    return () => window.removeEventListener('keydown', onExitKey);
  }, [exit]);
  useSaveShortcut(() => { void flush(); });

  if (!bookId) return <Navigate to="/books" replace />;

  if (error) {
    return (
      <div className="as" style={{ minHeight: '100dvh', background: 'oklch(0.10 0.012 50)', color: 'var(--ink)', padding: 32 }}>
        <div style={{ color: 'var(--danger)' }}>Ошибка: {error}</div>
        <button className="btn" style={{ marginTop: 16 }} onClick={() => { void exit(); }}>← Назад к редактору</button>
      </div>
    );
  }

  if (!book || !chapters || chapterPending) {
    return (
      <div className="as" style={{ minHeight: '100dvh', background: 'oklch(0.10 0.012 50)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div className="page-spinner" style={{ borderColor: 'oklch(0.35 0.012 50)', borderTopColor: 'var(--accent)' }} />
      </div>
    );
  }

  if (!activeChapter) {
    return (
      <div className="as" style={{ minHeight: '100dvh', background: 'oklch(0.10 0.012 50)', color: 'var(--ink-3)', padding: 32, display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center', justifyContent: 'center' }}>
        <div>В книге ещё нет глав.</div>
        <button className="btn" onClick={() => { void exit(); }}>← Открыть редактор</button>
      </div>
    );
  }


  const activeRank = chapterRanks.get(activeChapter.id);

  const idx = chapters.findIndex((c) => c.id === activeChapter.id);
  const saveLabel = saveStatusLabel('focus', saveState, null, undefined, online);

  const focusEditorStyle =
    'outline:none;font-family:var(--font-serif);color:oklch(0.92 0.014 85);font-size:18px;line-height:1.85;letter-spacing:0.005em;caret-color:oklch(0.76 0.25 68);';

  return (
    <div className="as" style={{ height: '100dvh', background: 'oklch(0.10 0.012 50)', display: 'flex', flexDirection: 'column', position: 'relative', overflow: 'hidden' }}>
      <div className="focus-pill">
        <span className="focus-pill__where"><span className="focus-pill__book">{book.title} · </span>{activeRank && activeRank.type !== 'regular' ? activeChapter.title : `${activeRank?.displayNumber ?? String(idx + 1).padStart(2, '0')} · ${activeChapter.title}`}</span>
        <span className="focus-pill__sep" />
        <span>{activeChapter.words.toLocaleString('ru-RU')} сл</span>
        {saveLabel.text && (
          <>
            <span className="focus-pill__sep" />
            <span style={{ color: saveLabel.color }}>{saveLabel.text}</span>
          </>
        )}
      </div>

      <button
        onClick={() => { void exit(); }}
        title="Выйти из фокус-режима (Esc)"
        className="tb-btn"
        style={{ position: 'absolute', top: 18, right: 18, padding: '0 12px', height: 30, font: '400 var(--fs-label) var(--font-mono)', letterSpacing: '0.08em', color: 'var(--ink-3)', border: '1px solid var(--border-soft)', background: 'oklch(from var(--bg-deep) l c h / 0.7)', backdropFilter: 'blur(8px)', borderRadius: 'var(--r-2)' }}
      >
        ESC ↩
      </button>

      <div className="focus-sound">
        <AmbientSoundControl variant="focus" />
      </div>

      <div className="editor-stack" style={{ flex: 1, padding: '80px 40px 60px', overflow: 'auto' }}>
        <RichEditor
          value={activeContent}
          onChange={onContentChange}
          contentKey={activeChapter.id}
          contentReady={contentReady}
          onSeed={onSeed}
          onExternalText={onExternalText}
          placeholder="Только текст и вы. Печатайте…"
          attributesStyle={focusEditorStyle}
          style={{ width: 720, maxWidth: '100%', flexShrink: 0, minHeight: 'calc(100dvh - 200px)' }}
          highlightCharacters={false}
          ariaLabel={`Текст главы — ${activeChapter.title || 'Без названия'}`}
        />
      </div>

      {saveState === 'error' && <UnsavedBanner onRetry={() => { void flush(); }} />}
      {autosave.notice && <SaveNotice message={autosave.notice} onDismiss={autosave.clearNotice} />}

      <div className="focus-foot">
        <span className="focus-foot__label">фокус-режим</span>
        <span style={{ flex: 1 }} />
        {book.goal > 0 ? (
          <>
            <span>{activeChapter.words.toLocaleString('ru-RU')} {plural(activeChapter.words, 'слово', 'слова', 'слов')} в главе</span>
            <svg className="focus-foot__bar" width="120" height="6" viewBox="0 0 120 6">
              <rect x="0" y="2" width="120" height="2" fill="var(--surface-2)" />
              <rect x="0" y="2" width={Math.min(120, (totalBookWords / book.goal) * 120)} height="2" fill="var(--accent)" />
            </svg>
            <span style={{ color: 'var(--accent)' }}>{totalBookWords.toLocaleString('ru-RU')}/{book.goal.toLocaleString('ru-RU')}</span>
          </>
        ) : (
          <span>{totalBookWords.toLocaleString('ru-RU')} {plural(totalBookWords, 'слово', 'слова', 'слов')} в книге</span>
        )}
      </div>
    </div>
  );
}
