import { useCallback, useRef, useState } from 'react';
import { useParams, Navigate, Link } from 'react-router-dom';
import { useErrorState } from '../lib/useErrorState';
import { ErrorBanner } from '../components/ErrorBanner';
import { EditorHybrid } from '../components/EditorHybrid';
import { useAuth } from '../lib/auth';
import { useBookMutations } from '../lib/useBookMutations';
import { useOfflineBookPreload } from '../lib/offlinePreload';
import { useBook, useChapters, useCheckedOnOpen, useDraftScenes } from '../lib/queries';
import { useBookEntitlements } from '../lib/useBookEntitlements';
import { useChapterWorkspace } from '../lib/useChapterWorkspace';
import { useChaptersChecked } from '../lib/useAwaitedChapter';
import { SaveNotice, UnsavedBanner } from '../components/SaveStatusBanners';
import { SearchJumpContext } from '../lib/searchJump';
import { useIncomingSearchJump } from '../lib/useIncomingSearchJump';
import { clearImportNotice, readImportNotice } from '../lib/importNotice';

export default function Editor() {
  const { id: bookId } = useParams<{ id: string }>();
  const { user, isOfflineSession } = useAuth();

  const bookMutations = useBookMutations();
  const searchJump = useIncomingSearchJump();

  const { data: book, error: bookError } = useBook(bookId);
  const chaptersQuery = useChapters(bookId);
  const { data: chapters, error: chaptersError } = chaptersQuery;
  const chaptersChecked = useChaptersChecked(chaptersQuery, bookId);
  const draftsQuery = useDraftScenes(bookId);
  const { data: draftScenes = [], isSuccess: draftsLoaded } = draftsQuery;
  const draftsChecked = useCheckedOnOpen(draftsQuery, bookId);
  useOfflineBookPreload(bookId, chapters);
  const { error: mutationError, setError, clearError } = useErrorState();
  // Закрытие стирает запись в sessionStorage; состояние нужно только ради перерисовки.
  const [, setDismissedImportNotice] = useState<string | null>(null);
  const importNotice = bookId ? readImportNotice(bookId) : null;
  // Только фатальные ошибки загрузки (книга/главы) заменяют экран целиком.
  // Ошибки действий показываются внутри редактора, чтобы можно было продолжать работу.
  // Неудачное фоновое перечитывание не убирает редактор, пока показывать есть что.
  const error = ((book ? null : bookError) ?? (chapters ? null : chaptersError))?.message;

  const { isPro } = useBookEntitlements(bookId);
  const [versionToast, setVersionToast] = useState(false);
  const versionToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleVersionCreated = useCallback(() => {
    if (versionToastTimerRef.current) clearTimeout(versionToastTimerRef.current);
    setVersionToast(true);
    versionToastTimerRef.current = setTimeout(() => {
      setVersionToast(false);
    }, 2500);
  }, []);

  const workspace = useChapterWorkspace({
    bookId,
    userId: user?.id,
    isPro,
    isOfflineSession,
    chapters,
    chaptersChecked,
    draftScenes,
    draftsLoaded,
    setError,
    onVersionCreated: handleVersionCreated,
  });
  const { autosave, activeChapter, activeDraft } = workspace;

  const onGoalChange = useCallback(async (goal: number) => {
    if (!bookId) return;
    // Цель дня хранится в books: соавтор её менять не может, и тихо откатываться незачем.
    if (book && user && book.user_id !== user.id) {
      setError('Цель дня меняет владелец книги.');
      return;
    }
    try {
      await bookMutations.update(bookId, { daily_goal: goal }, { optimistic: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить цель');
    }
  }, [bookId, book, user, bookMutations, setError]);

  if (!bookId) return <Navigate to="/books" replace />;

  if (bookError && (bookError as { code?: string }).code === 'NOT_FOUND') {
    return <Navigate to="/books" replace />;
  }

  if (error) {
    return (
      <div className="as page-fill--error">
        <div style={{ color: 'var(--danger)' }}>Ошибка: {error}</div>
        <Link to="/books" style={{ color: 'var(--accent)', fontSize: 'var(--fs-ui)' }}>← К книгам</Link>
      </div>
    );
  }

  if (!book || !chapters) {
    return (
      <div className="as page-fill--center">
        <div className="page-spinner" />
      </div>
    );
  }

  return (
    <div style={{ height: '100dvh', overflow: 'hidden', position: 'relative' }}>
      <SearchJumpContext.Provider value={searchJump.value}>
      <EditorHybrid
        defaultMode="studio"
        book={book}
        chapters={chapters}
        activeChapter={activeChapter}
        chapterPending={workspace.chapterPending}
        activeContent={workspace.content}
        activeContentReady={workspace.contentReady}
        onContentSeed={workspace.contentSeeded}
        onExternalText={workspace.onExternalText}
        onDraftSeed={workspace.draftSeeded}
        // Лист сцены засеивается один раз: ждём очередь и ответ сервера (без сети — сразу кэш).
        activeDraftReady={autosave.outboxRestored && draftsChecked}
        chapterActions={workspace.chapterActions}
        onContentChange={workspace.changeContent}
        onTitleChange={workspace.changeTitle}
        draftScenes={draftScenes}
        activeDraft={activeDraft}
        draftActions={workspace.draftActions}
        onDraftContentChange={workspace.changeDraftContent}
        onDraftTitleChange={workspace.changeDraftTitle}
        onGoalChange={onGoalChange}
        onSave={workspace.saveNow}
        onBeforeRestore={workspace.beforeRestore}
        onRebase={autosave.rebase}
        saveState={workspace.saveState}
        savedAt={workspace.savedAt}
        notices={(
          <>
            {workspace.saveState === 'error' && <UnsavedBanner onRetry={workspace.saveNow} />}
            {mutationError && <ErrorBanner message={mutationError} onDismiss={clearError} style={{ borderRadius: 0, flexShrink: 0 }} />}
            {bookId && importNotice && (
              <SaveNotice message={importNotice} onDismiss={() => { clearImportNotice(bookId); setDismissedImportNotice(bookId); }} />
            )}
            {bookId && workspace.missingChapterNotice && (
              <SaveNotice
                message={workspace.missingChapterNotice}
                action={{ label: 'Открыть структуру', to: `/books/${bookId}/outline` }}
                onDismiss={workspace.clearMissingChapterNotice}
              />
            )}
            {autosave.notice && <SaveNotice message={autosave.notice} onDismiss={autosave.clearNotice} />}
            {searchJump.missed && <SaveNotice message="Этого фрагмента уже нет." onDismiss={searchJump.dismissMissed} />}
          </>
        )}
        versionToast={versionToast}
      />
      </SearchJumpContext.Provider>
    </div>
  );
}
