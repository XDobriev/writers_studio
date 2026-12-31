import { useCallback, useMemo, useRef, useState } from 'react';
import { useParams, Navigate } from 'react-router-dom';
import { useErrorState } from '../lib/useErrorState';
import { ErrorBanner } from '../components/ErrorBanner';
import { BookLoadError } from '../components/BookLoadError';
import { EditorHybrid } from '../components/EditorHybrid';
import { useAuth } from '../lib/auth';
import { useBookMutations } from '../lib/useBookMutations';
import { useOfflineBookPreload } from '../lib/offlinePreload';
import { useBook, useChapters, useDraftScenes, useDraftSheetReady } from '../lib/queries';
import { useBookEntitlements } from '../lib/useBookEntitlements';
import { useChapterWorkspace } from '../lib/useChapterWorkspace';
import { useChaptersChecked } from '../lib/useAwaitedChapter';
import { SaveNotice, UnsavedBanner } from '../components/SaveStatusBanners';
import { SearchJumpContext } from '../lib/searchJump';
import { useIncomingSearchJump } from '../lib/useIncomingSearchJump';
import { createWritingSession, WritingPlaceContext } from '../lib/useWritingPlace';
import { useIncomingNewChapter } from '../lib/newChapterFocus';
import { clearImportNotice, readImportNotice } from '../lib/importNotice';
import { failedToLoad, toUserMessage } from '../lib/errors';

export default function Editor() {
  const { id: bookId } = useParams<{ id: string }>();
  const { user, isOfflineSession } = useAuth();

  const bookMutations = useBookMutations();
  const searchJump = useIncomingSearchJump();
  const newChapterId = useIncomingNewChapter();

  const { data: book, error: bookError } = useBook(bookId);
  const chaptersQuery = useChapters(bookId);
  const { data: chapters, error: chaptersError } = chaptersQuery;
  const chaptersRef = useRef(chapters);
  chaptersRef.current = chapters;
  const writingSession = useMemo(
    () => (bookId ? createWritingSession(bookId, () => Object.fromEntries((chaptersRef.current ?? []).map((c) => [c.id, c.words]))) : null),
    [bookId],
  );
  const chaptersChecked = useChaptersChecked(chaptersQuery, bookId);
  const draftsQuery = useDraftScenes(bookId);
  const { data: draftScenes = [], isSuccess: draftsLoaded } = draftsQuery;
  useOfflineBookPreload(bookId, chapters);
  const { error: mutationError, setError, clearError, clearFailure } = useErrorState();
  // Закрытие стирает запись в sessionStorage; состояние нужно только ради перерисовки.
  const [, setDismissedImportNotice] = useState<string | null>(null);
  const importNotice = bookId ? readImportNotice(bookId) : null;
  // Только фатальные ошибки загрузки (книга/главы) заменяют экран целиком.
  // Ошибки действий показываются внутри редактора, чтобы можно было продолжать работу.
  // Неудачное фоновое перечитывание не убирает редактор, пока показывать есть что.
  const error = ((book ? null : bookError) ?? (chapters ? null : chaptersError));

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
    clearFailure,
    onVersionCreated: handleVersionCreated,
  });
  const { autosave, activeChapter, activeDraft } = workspace;
  const draftSheetReady = useDraftSheetReady(draftsQuery, bookId, activeDraft?.id);

  const onGoalChange = useCallback(async (goal: number) => {
    if (!bookId) return;
    // Цель дня хранится в books: соавтор её менять не может, и тихо откатываться незачем.
    if (book && user && book.user_id !== user.id) {
      setError('Цель дня меняет владелец книги.');
      return;
    }
    try {
      await bookMutations.update(bookId, { daily_goal: goal }, { optimistic: true });
      clearFailure('goal');
    } catch (e) {
      setError(toUserMessage(e, 'Не удалось сохранить цель. Попробуйте ещё раз.'), 'goal');
    }
  }, [bookId, book, user, bookMutations, setError, clearFailure]);

  if (!bookId) return <Navigate to="/books" replace />;

  if (bookError && (bookError as { code?: string }).code === 'NOT_FOUND') {
    return <Navigate to="/books" replace />;
  }

  if (error) return <BookLoadError error={error} backTo="/books" backLabel="К полке" />;

  if (!book || !chapters) {
    return (
      <div className="as page-fill--center">
        <div className="page-spinner" />
      </div>
    );
  }

  return (
    <div style={{ height: 'calc(100dvh - var(--cookie-banner-space, 0px))', overflow: 'hidden', position: 'relative' }}>
      <SearchJumpContext.Provider value={searchJump.value}>
      <WritingPlaceContext.Provider value={writingSession}>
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
        activeDraftReady={autosave.outboxRestored && draftSheetReady}
        chapterActions={workspace.chapterActions}
        onContentChange={workspace.changeContent}
        onTitleChange={workspace.changeTitle}
        draftScenes={draftScenes}
        activeDraft={activeDraft}
        draftActions={draftsQuery.data ? workspace.draftActions : {
          ...workspace.draftActions,
          load: { failed: failedToLoad(draftsQuery), retrying: draftsQuery.isFetching, retry: () => void draftsQuery.refetch() },
        }}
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
        openedByKeyboard={newChapterId}
      />
      </WritingPlaceContext.Provider>
      </SearchJumpContext.Provider>
    </div>
  );
}
