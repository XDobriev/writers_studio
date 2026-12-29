import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ErrorBanner } from '../components/ErrorBanner';
import { SectionEmptyState } from '../components/SectionEmptyState';
import { toUserMessage } from '../lib/errors';
import { useNavigate } from 'react-router-dom';
import { useResponsive } from '../lib/useResponsive';
import { useErrorState } from '../lib/useErrorState';
import { useQueryClient } from '@tanstack/react-query';
import { Icon } from '../components/Icon';
import { AccountMenu } from '../components/AccountMenu';
import { LogoMark } from '../components/LogoMark';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { BookCard } from '../components/BookCard';
import { BookGroupHeading } from '../components/BookGroupHeading';
import { SeriesNameEdit } from '../components/SeriesNameEdit';
import { COVERS } from '../components/CoverPicker';
import { OnboardingChecklist } from '../components/OnboardingChecklist';
import { InstallCard } from '../components/InstallCard';
import { type Book } from '../lib/supabase';
import { useBookMutations } from '../lib/useBookMutations';
import { flushPersistedQueryCache } from '../lib/queryPersister';
import { updateSeries, uploadBookCover, type Series } from '../lib/books';
import {
  INITIAL_SERIES_TRANSFER,
  type SeriesTransferState,
} from '../components/SeriesTransferPicker';
import { getPlanLimits } from '../lib/profiles';
import { TrialNotice } from '../components/TrialNotice';
import { UpgradePrompt } from '../components/UpgradePrompt';
import { ImportManuscriptModal } from '../components/ImportManuscriptModal';
import { canAutoStartTrial } from '../lib/proTrial';
import { cleanUnfinishedRestores } from '../lib/unfinishedRestore';
import { clearPendingManuscript, loadPendingManuscript } from '../lib/pendingManuscript';
import { clearPendingHero, loadPendingHero, savePendingHero, type HeroDraft } from '../lib/pendingHero';
import { SaveHeroModal } from '../components/SaveHeroModal';
import { invalidateCharacterDerived } from '../lib/chapterMutations';
import { syncCharacterAcrossAllChapters } from '../lib/crossrefs';
import type { Character } from '../lib/characters';
import { trackGoal } from '../lib/analytics';
import { OnboardingForkModal } from '../components/OnboardingForkModal';
import { EditBookModal } from '../components/EditBookModal';
import { cloneSampleBook, isSampleBook } from '../lib/onboardingTemplates';
import { useAuth } from '../lib/auth';
import { useUserDisplay } from '../lib/useUserDisplay';
import { useBooks, useHasAnyCharacter, useMyCollaborations, useProfile, useSeries, QUERY_KEYS } from '../lib/queries';
import { useFeatureFlag } from '../lib/useFeatureFlag';

import { plural } from '../lib/i18n';

const GRID_STYLE = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
  gap: 24,
} as const;

/** Повторяет сетку и размер карточек книг, чтобы страница не перестраивалась после загрузки. */
function ShelfSkeleton() {
  return (
    <div style={GRID_STYLE} aria-hidden="true" data-testid="shelf-skeleton">
      {[0, 1, 2].map((i) => (
        <div key={i} className="book-card" style={{ pointerEvents: 'none' }}>
          <div className="skeleton" style={{ height: 180, borderRadius: 0, background: 'var(--surface-2)' }} />
          <div className="skeleton" style={{ height: 88, borderRadius: 0 }} />
        </div>
      ))}
    </div>
  );
}

export default function Home() {
  const { user } = useAuth();
  const { displayName, avatarUrl } = useUserDisplay();
  const [avatarError, setAvatarError] = useState(false);
  useEffect(() => {
    setAvatarError(false);
  }, [avatarUrl]);
  const queryClient = useQueryClient();
  const bookMutations = useBookMutations();
  const navigate = useNavigate();
  const { data: allBooks, error: booksError, refetch: refetchBooks } = useBooks(user?.id);
  const { data: collaborations } = useMyCollaborations(user?.id);
  // Своё и чужое разделено: лимиты тарифа, серии, продолжения и паспорт книги — только про свои книги.
  const books = useMemo(() => allBooks?.filter((b) => b.user_id === user?.id), [allBooks, user?.id]);
  const sharedBooks = useMemo(() => allBooks?.filter((b) => b.user_id !== user?.id) ?? [], [allBooks, user?.id]);
  const { data: seriesList } = useSeries(user?.id);
  const { data: profile } = useProfile(user?.id);
  const defaultAuthor = profile?.display_name?.trim() || (displayName && !displayName.includes('@') ? displayName : null);
  const limits = getPlanLimits(profile);
  const { isMobile } = useResponsive();
  const { error: err, setError: setErr, clearError: clearErr } = useErrorState();
  const { enabled: onboardingEnabled } = useFeatureFlag('onboarding_checklist');
  // Без профиля неизвестно, новичок ли это: опытному автору «С чего начать» мелькало бы при каждой загрузке.
  const checklistVisible = onboardingEnabled
    && !!profile && !profile.onboarded_at && !profile.checklist_dismissed_at;
  const { data: hasCharacter } = useHasAnyCharacter(user?.id, checklistVisible);
  // Рукопись, открытая в калькуляторе до входа: undefined — ещё не проверили, null — её нет.
  const [pendingFile, setPendingFile] = useState<File | null | undefined>(undefined);
  // Герой из анкеты /anketa-personazha, которого человек попросил сохранить. undefined — ещё не проверили.
  const [pendingHero, setPendingHero] = useState<HeroDraft | null | undefined>(undefined);
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    let left = false;
    void loadPendingManuscript().then((file) => { if (!left) setPendingFile(file); });
    void loadPendingHero().then((draft) => { if (!left) setPendingHero(draft?.saveRequested ? draft : null); });
    return () => { left = true; };
  }, [userId]);
  const dropPendingFile = useCallback(() => {
    void clearPendingManuscript();
    setPendingFile(null);
  }, []);
  // Автоматическое открытие развилки при первом входе в пустой аккаунт (G-7)
  useEffect(() => {
    // Рукопись из калькулятора и герой из анкеты важнее развилки: человек зарегистрировался ради них.
    if (pendingFile === undefined || pendingFile || pendingHero === undefined || pendingHero) return;
    if (allBooks && allBooks.length === 0 && user) {
      const key = `fork_seen_${user.id}`;
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, '1');
        setShowFork(true)
      }
    }
  }, [allBooks, user, pendingFile, pendingHero]);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('fork') === 'true') {
      setShowFork(true);
      // Иначе «назад» и обновление страницы открывали бы окно снова.
      navigate('/books', { replace: true });
    }
  }, [navigate]);
  // Восстановление из архива оборвалось в прошлый раз: недоделанной книге на полке не место.
  useEffect(() => {
    if (!userId) return;
    void cleanUnfinishedRestores(userId).then((changed) => {
      if (changed) void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.books(userId) });
    });
  }, [userId, queryClient]);
  const [showUpgrade, setShowUpgrade] = useState(false);
  const [upgradeFeature, setUpgradeFeature] = useState<'books' | 'sequel' | 'import' | 'archive' | 'characters'>('books');
  const [showImport, setShowImport] = useState(false);
  // Что прервало окно Pro: resume продолжает после включения пробы, drop забывает после отказа.
  // Ref: включив пробу, окно зовёт следом и onClose, а начатое к этому времени уже должно быть разобрано.
  const interrupted = useRef<{ resume: () => void; drop?: () => void } | null>(null);
  const [resumedImport, setResumedImport] = useState<{ file: File; fromCalculator: boolean } | null>(null);
  const [showFork, setShowFork] = useState(false);
  const [cloningSample, setCloningSample] = useState(false);
  const [forkSeriesTransfer, setForkSeriesTransfer] = useState<SeriesTransferState>(INITIAL_SERIES_TRANSFER);

  const [editBook, setEditBook] = useState<Book | null>(null);
  const [confirmDeleteBook, setConfirmDeleteBook] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const deleteBook = async () => {
    if (!editBook) return;
    setDeleting(true);
    try {
      await bookMutations.remove(editBook.id);
      setEditBook(null);
      setConfirmDeleteBook(false);
    } finally {
      // Сбой показывает само окно подтверждения: страница под двумя окнами не видна.
      setDeleting(false);
    }
  };

  const openEditBook = (b: Book) => {
    setEditBook(b);
  };

  const handleSaveEditBook = async (patch: {
    title: string;
    author: string | null;
    genres: string[];
    goal: number;
    cover: string;
  }) => {
    if (!editBook) return;
    await bookMutations.update(editBook.id, patch);
    setEditBook(null);
  };

  // Демо-роман слот не занимает — так же считает триггер лимита в БД.
  const bookSlotsFull = () => (books ?? []).filter((b) => !isSampleBook(b)).length >= limits.maxBooks;

  const askForPro = (feature: typeof upgradeFeature, action: typeof interrupted.current = null) => {
    interrupted.current = action;
    setUpgradeFeature(feature);
    setShowUpgrade(true);
  };

  // FB2, EPUB, большой архив книги и вторая книга — только на Pro: файл ждёт ответа в окне.
  const interruptedImport = (locked: NonNullable<typeof resumedImport>) => ({
    resume: () => { setResumedImport(locked); setShowImport(true); },
    drop: locked.fromCalculator ? dropPendingFile : undefined,
  });

  const openFork = (sourceBookId?: string) => {
    setForkSeriesTransfer(sourceBookId ? { ...INITIAL_SERIES_TRANSFER, enabled: true, sourceBookId } : INITIAL_SERIES_TRANSFER);
    setShowFork(true);
  };

  // Ждём полку и профиль: от них зависят лимит книг и доступность FB2 и EPUB.
  const pendingReady = Boolean(pendingFile && books && profile);
  useEffect(() => {
    if (!pendingReady) return;
    if (pendingFile && bookSlotsFull()) {
      askForPro('books', interruptedImport({ file: pendingFile, fromCalculator: true }));
      setPendingFile(null);
    } else {
      setShowImport(true);
    }
    // Один раз на файл: занятый позже слот не должен закрывать уже открытое окно.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingReady]);

  // Когда свой слот занят, развилка с примером недоступна («Новая книга» ведёт в пейволл),
  // поэтому пример предлагается прямо на полке.
  const offerSample = Boolean(profile) && books != null && bookSlotsFull() && !books.some(isSampleBook);

  const handleOpenSample = async () => {
    if (!user?.id || cloningSample) return;
    setCloningSample(true);
    clearErr();
    try {
      handleForkSuccess(await cloneSampleBook(user.id));
    } catch (e) {
      setErr(e);
    } finally {
      setCloningSample(false);
    }
  };

  // Отказ анкету не стирает: она остаётся на странице, а окно ждёт новой просьбы.
  const postponeHero = () => {
    // Анкету могли дописать в другой вкладке: снимаем просьбу с того, что лежит в хранилище сейчас.
    void loadPendingHero().then((draft) => { if (draft) void savePendingHero({ ...draft, saveRequested: false }); });
    setPendingHero(null);
  };

  const handleHeroSaved = (hero: Character, newBook: Book | null) => {
    trackGoal('hero_created');
    void clearPendingHero();
    if (newBook) {
      queryClient.setQueryData<Book[]>(QUERY_KEYS.books(user!.id), (prev) => [newBook, ...(prev ?? []).filter((b) => b.id !== newBook.id)]);
      void flushPersistedQueryCache();
    } else {
      // В книге уже есть текст: ищем в нём нового героя, как после переименования.
      void syncCharacterAcrossAllChapters(hero.book_id, hero.id, { name: '', aliases: [] })
        .then(() => queryClient.invalidateQueries({ queryKey: QUERY_KEYS.chapterCharactersAll() }))
        .catch(() => undefined);
    }
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.characters(hero.book_id) });
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.hasAnyCharacter(user!.id) });
    invalidateCharacterDerived(queryClient, hero.book_id);
    navigate(`/books/${hero.book_id}/characters?character=${hero.id}`);
  };

  const handleNewBookClick = () => {
    if (bookSlotsFull()) {
      askForPro('books', { resume: () => openFork() });
      return;
    }
    openFork();
  };

  const handleUploadCoverForFork = async (file: File): Promise<string | null> => {
    if (!user?.id) return null;
    // Сбой показывает окно книги рядом с обложкой: здесь не перехватываем.
    return uploadBookCover(user.id, file);
  };

  const handleForkSuccess = (book: Book) => {
    queryClient.setQueryData<Book[]>(QUERY_KEYS.books(user!.id), (prev) => [book, ...(prev ?? []).filter((b) => b.id !== book.id)]);
    void flushPersistedQueryCache();
    if (forkSeriesTransfer.enabled) {
      // Перенос серии обновляет series_id/series_order на сервере у обеих книг.
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.books(user!.id) });
      void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.seriesList(user!.id) });
    }
    setShowFork(false);
    navigate(`/books/${book.id}/editor`);
  };

  // Импорт создаёт новую книгу — тот же лимит Free, что и «Новая книга».
  const handleImportClick = () => {
    if (bookSlotsFull()) {
      askForPro('books', { resume: () => setShowImport(true) });
    } else {
      setShowImport(true);
    }
  };

  const handleImportNeedsPro = (feature: 'import' | 'archive', file: File) => {
    setShowImport(false);
    setResumedImport(null);
    askForPro(feature, interruptedImport({ file, fromCalculator: Boolean(pendingFile) }));
    setPendingFile(null);
  };

  /** Проба включена: открываем то, что человек начал. */
  const resumeAfterTrial = () => {
    const action = interrupted.current;
    interrupted.current = null;
    action?.resume();
  };

  // Создать продолжение серии: открывает развилку с предзаполненной серией
  const handleCreateSequel = (source: Book) => {
    if (bookSlotsFull()) {
      askForPro('sequel', { resume: () => openFork(source.id) });
      return;
    }
    openFork(source.id);
  };

  const renameSeries = async (id: string, title: string) => {
    if (!user) return;
    // Ошибку показывает само поле имени: наверху страницы её могло быть не видно.
    const updated = await updateSeries(id, title);
    queryClient.setQueryData<Series[]>(QUERY_KEYS.seriesList(user.id), (prev) =>
      (prev ?? []).map((s) => (s.id === id ? updated : s)),
    );
  };

  // Приложение предлагаем тем, кто уже пишет: в пустом аккаунте и с одним примером романа рано.
  const hasWork = sharedBooks.length > 0 || (books ?? []).some((b) => !isSampleBook(b));

  const totalWords = (books ?? []).reduce((s, b) => s + b.words, 0);

  // Книги серии — сгруппированы и упорядочены по series_order; остальные — плоско.
  const { seriesGroups, standaloneBooks } = useMemo(() => {
    const list = books ?? [];
    const groups = new Map<string, Book[]>();
    const standalone: Book[] = [];
    for (const b of list) {
      if (b.series_id) {
        const arr = groups.get(b.series_id);
        if (arr) arr.push(b);
        else groups.set(b.series_id, [b]);
      } else {
        standalone.push(b);
      }
    }
    for (const arr of groups.values()) {
      arr.sort((a, b) => (a.series_order ?? 0) - (b.series_order ?? 0));
    }
    return { seriesGroups: [...groups.entries()], standaloneBooks: standalone };
  }, [books]);

  const seriesTitle = (id: string) => seriesList?.find((s) => s.id === id)?.title ?? 'Серия';

  return (
    <div className="as" style={{ minHeight: '100vh', background: 'var(--bg)', display: 'flex', flexDirection: 'column' }}>
      {/* ─── Header ─── */}
      <header style={{ height: 60, flexShrink: 0, display: 'flex', alignItems: 'center', padding: '0 32px', gap: 14, borderBottom: '1px solid var(--border-soft)' }}>
        <LogoMark size={20} />
        <span style={{ font: '500 var(--fs-sm) var(--font-mono)', letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--ink-2)' }}>авторская студия</span>
        <span style={{ flex: 1 }} />
        <span className="hide-sm" style={{ font: '400 var(--fs-sm) var(--font-ui)', color: 'var(--ink-3)' }}>{displayName}</span>
        <AccountMenu placement="below">
          {({ onClick, open }) => (
            <button className="tb-btn" onClick={onClick} aria-label="Аккаунт" aria-haspopup="menu" aria-expanded={open} style={{ width: 36, height: 36 }}>
              {avatarUrl && !avatarError ? (
                <div className="sb-avatar" style={{ width: 28, height: 28 }}>
                  <img
                    src={avatarUrl}
                    alt={displayName || 'Аватар'}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    onError={() => setAvatarError(true)}
                  />
                </div>
              ) : (
                <Icon name="user" size={16} />
              )}
            </button>
          )}
        </AccountMenu>
      </header>

      {/* ─── Content ─── */}
      <main style={{ flex: 1, padding: isMobile ? '24px 16px' : '40px 48px' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 28 }}>
          <div>
            <h1 style={{ font: '600 var(--fs-display) var(--font-serif)', letterSpacing: '-0.012em', whiteSpace: 'nowrap' }}>Мои книги</h1>
            <p style={{ font: '400 var(--fs-md) var(--font-ui)', color: 'var(--ink-3)', marginTop: 6 }}>
              {books == null ? (booksError ? null : '…') : `${books.length} ${plural(books.length, 'проект', 'проекта', 'проектов')} · ${totalWords.toLocaleString('ru')} ${plural(totalWords, 'слово', 'слова', 'слов')}`}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={handleImportClick} aria-label="Импорт рукописи">
              <Icon name="book" size={14} /> {isMobile ? 'Импорт' : 'Импорт рукописи'}
            </button>
            <button className="btn btn--primary" onClick={handleNewBookClick}>
              <Icon name="plus" size={14} /> Новая книга
            </button>
          </div>
        </div>

        {books != null && user && checklistVisible && (
          <OnboardingChecklist
            books={books}
            userId={user.id}
            onboardedAt={profile.onboarded_at}
            checklistDismissedAt={profile.checklist_dismissed_at}
            hasCharacter={hasCharacter ?? false}
            firstExportAt={profile.first_export_at}
            onCreateBook={handleNewBookClick}
          />
        )}

        <TrialNotice books={books} />

        {(err || (booksError && books)) && (
          <ErrorBanner message={err ?? toUserMessage(booksError, 'Список книг не обновился: показан сохранённый на устройстве.')} style={{ marginBottom: 16 }} />
        )}

        {books == null && booksError && (
          <SectionEmptyState title="Книги не загрузились." description={`Они на месте, в вашем аккаунте. ${toUserMessage(booksError, 'Сервер не ответил. Попробуйте ещё раз.')}`}>
            <button className="btn btn--primary" onClick={() => void refetchBooks()}>Повторить</button>
          </SectionEmptyState>
        )}

        {books == null && !booksError && <ShelfSkeleton />}

        {/* ─── Empty state ─── */}
        {books && books.length === 0 && sharedBooks.length === 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '80px 32px', textAlign: 'center' }}>
            <div style={{ width: 96, height: 120, marginBottom: 32, position: 'relative', flexShrink: 0 }}>
              <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(160deg, var(--surface-2), var(--surface))', borderRadius: '4px 10px 10px 4px', border: '1px solid var(--border-soft)', boxShadow: '4px 6px 20px oklch(0 0 0 / 0.25)' }} />
              <div style={{ position: 'absolute', left: 0, top: 6, bottom: 6, width: 6, background: 'var(--accent)', borderRadius: '2px 0 0 2px', opacity: 0.9 }} />
              <div style={{ position: 'absolute', left: 18, right: 14, top: 28, display: 'flex', flexDirection: 'column', gap: 7 }}>
                {[0.7, 0.5, 0.6, 0.4, 0.55].map((w, i) => (
                  <div key={i} style={{ height: 2, borderRadius: 'var(--r-full)', background: 'var(--ink-4)', width: `${w * 100}%` }} />
                ))}
              </div>
              <div style={{ position: 'absolute', bottom: 16, left: 18, right: 14, height: 2, borderRadius: 'var(--r-full)', background: 'var(--accent)', opacity: 0.5 }} />
            </div>
            <h2 style={{ font: '600 var(--fs-headline) var(--font-serif)', letterSpacing: '-0.01em', marginBottom: 10 }}>
              Начните свою первую историю
            </h2>
            <p style={{ font: '400 var(--fs-md)/1.6 var(--font-ui)', color: 'var(--ink-3)', maxWidth: 360, marginBottom: 28 }}>
              Создайте книгу — все главы, персонажи и заметки будут храниться в вашем аккаунте.
            </p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button className="btn btn--primary btn--lg" onClick={handleNewBookClick}>
                <Icon name="plus" size={15} /> Создать книгу
              </button>
              <button className="btn btn--lg" onClick={handleImportClick}>
                <Icon name="book" size={15} /> Импортировать рукопись
              </button>
            </div>
          </div>
        )}

        {/* ─── Books grid ─── */}
        {books && (books.length > 0 || sharedBooks.length > 0) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 36 }}>
            {seriesGroups.map(([sid, arr]) => (
              <section key={sid}>
                <BookGroupHeading count={arr.length}>
                  Серия <SeriesNameEdit name={seriesTitle(sid)} onRename={(t) => renameSeries(sid, t)} />
                </BookGroupHeading>
                <div style={GRID_STYLE}>
                  {arr.map((b) => (
                    <BookCard key={b.id} book={b} defaultAuthor={defaultAuthor} onEdit={() => openEditBook(b)} onCreateSequel={() => handleCreateSequel(b)} />
                  ))}
                </div>
              </section>
            ))}
            {standaloneBooks.length > 0 && (
              <section>
                {/* Подпись нужна только чтобы отделить одиночные книги от серий выше */}
                {seriesGroups.length > 0 && (
                  <BookGroupHeading count={standaloneBooks.length}>Отдельные книги</BookGroupHeading>
                )}
                <div style={GRID_STYLE}>
                  {standaloneBooks.map((b) => (
                    <BookCard key={b.id} book={b} defaultAuthor={defaultAuthor} onEdit={() => openEditBook(b)} onCreateSequel={() => handleCreateSequel(b)} />
                  ))}
                </div>
              </section>
            )}
            {sharedBooks.length > 0 && (
              <section>
                <BookGroupHeading count={sharedBooks.length}>Книги, где вы соавтор</BookGroupHeading>
                <div style={GRID_STYLE}>
                  {sharedBooks.map((b) => (
                    <BookCard
                      key={b.id}
                      book={b}
                      onEdit={() => undefined}
                      onCreateSequel={() => undefined}
                      sharedRole={collaborations?.[b.id] ?? 'editor'}
                    />
                  ))}
                </div>
              </section>
            )}
            {offerSample && (
              <p style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, font: '400 var(--fs-sm)/1.6 var(--font-ui)', color: 'var(--ink-3)' }}>
                Посмотрите на заполненную книгу: персонажи, карта, хронология. Пример не занимает место вашей.
                <button className="btn" disabled={cloningSample} onClick={() => void handleOpenSample()}>
                  {cloningSample ? 'Открываем…' : 'Открыть пример романа'}
                </button>
              </p>
            )}
            {hasWork && <InstallCard />}
          </div>
        )}
      </main>

      {/* ─── Edit book modal ─── */}
      <EditBookModal
        isOpen={editBook !== null}
        onClose={() => setEditBook(null)}
        book={editBook}
        onSave={handleSaveEditBook}
        onDelete={() => setConfirmDeleteBook(true)}
        onUploadCover={handleUploadCoverForFork}
      />

      {/* ─── Onboarding Fork Modal (G-7) ─── */}
      <OnboardingForkModal
        isOpen={showFork}
        onClose={() => setShowFork(false)}
        userId={user?.id}
        books={books ?? []}
        onSelectImport={() => setShowImport(true)}
        onSuccess={handleForkSuccess}
        initialCover={COVERS[(books?.length ?? 0) % COVERS.length]}
        initialSeriesTransfer={forkSeriesTransfer}
        onUploadCover={handleUploadCoverForFork}
      />

      <UpgradePrompt
        open={showUpgrade}
        feature={upgradeFeature}
        onTrialActivated={resumeAfterTrial}
        onClose={() => { setShowUpgrade(false); interrupted.current?.drop?.(); interrupted.current = null; }}
        // Оплата уводит с сайта: рукопись из калькулятора остаётся в браузере и откроется по возвращении.
        onBuy={() => { setShowUpgrade(false); interrupted.current = null; }}
      />

      <ImportManuscriptModal
        isOpen={showImport}
        onClose={() => { setShowImport(false); setResumedImport(null); dropPendingFile(); }}
        initialFile={resumedImport?.file ?? pendingFile}
        trialAhead={canAutoStartTrial(profile)}
        onCreated={() => {
          if (pendingFile || resumedImport?.fromCalculator) trackGoal('calc_book_created');
          void clearPendingManuscript();
        }}
        userId={user?.id}
        limits={limits}
        cover={COVERS[(books?.length ?? 0) % COVERS.length]}
        onNeedUpgrade={handleImportNeedsPro}
      />

      <SaveHeroModal
        // Окна по очереди: рукопись из калькулятора, лимит, потом герой.
        draft={pendingHero && pendingFile === null && !showImport && !showUpgrade && books && profile !== undefined ? pendingHero : null}
        userId={user?.id}
        books={(books ?? []).filter((b) => !isSampleBook(b))}
        limits={limits}
        cover={COVERS[(books?.length ?? 0) % COVERS.length]}
        onClose={postponeHero}
        onSaved={handleHeroSaved}
        onFailed={() => { void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.books(user!.id) }); }}
        onNeedUpgrade={() => { postponeHero(); askForPro('characters'); }}
      />

      <ConfirmDialog
        open={confirmDeleteBook && !!editBook}
        message={editBook ? `Удалить книгу «${editBook.title}»? Это действие необратимо — все главы, персонажи и данные будут удалены навсегда.` : ''}
        onConfirm={deleteBook}
        onCancel={() => { if (!deleting) setConfirmDeleteBook(false); }}
      />
    </div>
  );
}
