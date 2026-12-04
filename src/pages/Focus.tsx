import { useCallback, useEffect, useMemo } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { RichEditor } from '../components/RichEditor';
import { type SaveState } from '../lib/chapters';
import { computeChapterRanks } from '../lib/chapterNumbering';
import { plural } from '../lib/i18n';
import { useBook, useChapters } from '../lib/queries';
import { useAuth } from '../lib/auth';
import { useUserDisplay } from '../lib/useUserDisplay';
import { useChapterAutosave } from '../lib/useChapterAutosave';
import { useChapterSession } from '../lib/useChapterSession';
import { AmbientSoundControl } from '../components/AmbientSoundControl';
import { SaveNotice, UnsavedBanner } from '../components/SaveStatusBanners';

export default function Focus() {
  const { id: bookId } = useParams<{ id: string }>();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const { user, isOfflineSession } = useAuth();
  const { isPro } = useUserDisplay();

  const { data: book, error: bookError } = useBook(bookId);
  const { data: chapters, error: chaptersError } = useChapters(bookId);

  const requestedId = search.get('chapter');
  const activeId = useMemo(() => {
    if (!chapters || chapters.length === 0) return null;
    if (requestedId && chapters.some((c) => c.id === requestedId)) return requestedId;
    return chapters[0].id;
  }, [chapters, requestedId]);

  // Тот же путь сохранения, что в редакторе: очередь, черновик, версии, бэклинки.
  const autosave = useChapterAutosave({ bookId, userId: user?.id, isPro, isOfflineSession });
  const { flush, saveState } = autosave;
  const { content: activeContent, ready: contentReady, onEdit: onContentChange } = useChapterSession(autosave, {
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

  const error = (bookError ?? chaptersError)?.message ?? null;

  // Выход: дождаться записи (не дольше 3 с), чтобы редактор открылся с актуальной
  // точкой отсчёта на сервере. Текст в любом случае уже в кэше и в локальном черновике.
  const exit = useCallback(async () => {
    await Promise.race([flush(), new Promise((r) => setTimeout(r, 3000))]);
    const target = activeId
      ? `/books/${bookId}/editor?chapter=${activeId}`
      : `/books/${bookId}/editor`;
    navigate(target);
  }, [activeId, bookId, flush, navigate]);

  useEffect(() => {
    const onExitKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) void exit();
    };
    const onSaveKey = (e: KeyboardEvent) => {
      const mod = /mac/i.test(navigator.platform) ? e.metaKey : e.ctrlKey;
      if (mod && e.code === 'KeyS') { e.preventDefault(); void flush(); }
    };
    window.addEventListener('keydown', onExitKey);
    document.addEventListener('keydown', onSaveKey);
    return () => {
      window.removeEventListener('keydown', onExitKey);
      document.removeEventListener('keydown', onSaveKey);
    };
  }, [exit, flush]);

  if (!bookId) return <Navigate to="/books" replace />;

  if (error) {
    return (
      <div className="as" style={{ minHeight: '100dvh', background: 'oklch(0.10 0.012 50)', color: 'var(--ink)', padding: 32 }}>
        <div style={{ color: 'var(--danger)' }}>Ошибка: {error}</div>
        <button className="btn" style={{ marginTop: 16 }} onClick={() => { void exit(); }}>← Назад к редактору</button>
      </div>
    );
  }

  if (!book || !chapters) {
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
  const saveLabel: Record<SaveState, { text: string; color: string }> = {
    idle:    { text: '',                   color: 'var(--ink-4)'    },
    saving:  { text: '● сохранение',      color: 'var(--accent-2)' },
    saved:   { text: '● сохранено',       color: 'var(--ok)'       },
    offline: { text: '● офлайн · на диске', color: 'var(--warn)'    },
    error:   { text: '● ошибка',          color: 'var(--danger)'   },
  };

  const focusEditorStyle =
    'outline:none;font-family:var(--font-serif);color:oklch(0.92 0.014 85);font-size:18px;line-height:1.85;letter-spacing:0.005em;caret-color:oklch(0.76 0.25 68);';

  return (
    <div className="as" style={{ height: '100dvh', background: 'oklch(0.10 0.012 50)', display: 'flex', flexDirection: 'column', position: 'relative', overflow: 'hidden' }}>
      <div className="focus-pill">
        <span className="focus-pill__where"><span className="focus-pill__book">{book.title} · </span>{activeRank && activeRank.type !== 'regular' ? activeChapter.title : `${activeRank?.displayNumber ?? String(idx + 1).padStart(2, '0')} · ${activeChapter.title}`}</span>
        <span className="focus-pill__sep" />
        <span>{activeChapter.words.toLocaleString('ru-RU')} сл</span>
        {saveLabel[saveState].text && (
          <>
            <span className="focus-pill__sep" />
            <span style={{ color: saveLabel[saveState].color }}>{saveLabel[saveState].text}</span>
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

      <div style={{ flex: 1, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: '80px 40px 60px', overflow: 'auto' }}>
        <RichEditor
          value={activeContent}
          onChange={onContentChange}
          contentKey={activeChapter.id}
          contentReady={contentReady}
          placeholder="Только текст и вы. Печатайте…"
          attributesStyle={focusEditorStyle}
          style={{ width: 720, maxWidth: '100%', minHeight: 'calc(100dvh - 200px)' }}
          highlightCharacters={false}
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
