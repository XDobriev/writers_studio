import { Link, Navigate, useParams, useNavigate } from 'react-router-dom';
import { BookNotFound } from '../components/BookNotFound';
import { isBookNotFound } from '../lib/errors';
import { AnimatePresence, motion } from 'framer-motion';
import { toastVariants } from '../lib/motion';
import { useMemo, useState, useEffect, useRef } from 'react';
import { Icon } from '../components/Icon';
import { Sidebar, WithMode } from '../components/Chrome';
import { EditBookModal } from '../components/EditBookModal';
import { CollaboratorsModal } from '../components/CollaboratorsModal';
import { useAuth } from '../lib/auth';
import { isBookOwner } from '../lib/collaborators';
import { ErrorBanner } from '../components/ErrorBanner';
import { TrialNotice } from '../components/TrialNotice';
import { BookLoadError } from '../components/BookLoadError';
import { uploadBookCover } from '../lib/books';
import { useBookMutations } from '../lib/useBookMutations';
import { READING_WPM, type Chapter, type ChapterActions } from '../lib/chapters';
import { plural, pluralDays, fmtNumber } from '../lib/i18n';
import { useBook, useChapters, useAllCharacters, useDraftScenes, useWritingSnapshots } from '../lib/queries';
import { useOfflineBookPreload } from '../lib/offlinePreload';
import { useErrorState } from '../lib/useErrorState';
import { useOutlineMutations } from '../lib/useOutlineMutations';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import { useResponsive } from '../lib/useResponsive';
import { computeActivityData } from '../lib/activity';
import { formatDay, toLocalISODate } from '../lib/dates';
import { parseLocalISODate, useLocalDateKey } from '../lib/useLocalDateKey';
import { ActivityHeatmap } from '../components/ActivityHeatmap';
import { OfflineBookCard } from '../components/OfflineBookCard';
import { ContinueWriting } from '../components/ContinueWriting';
import { averagePace, forecastDays, goalPercent, lastWeekWriting, pagesLabel, pickContinueChapter } from '../lib/continueWriting';
import { returnFocus, trapTab } from '../lib/useModalFocus';
import { useEscapeToClose } from '../lib/useEscapeToClose';

const STATUS_DOT: Record<Chapter['status'], string> = {
  draft: 'var(--ink-4)',
  progress: 'var(--accent-2)',
  done: 'var(--ok)',
};

/** Сколько карточек статистики на обзоре книги — для заготовки страницы. */
const STAT_CARDS = 5;

const QUICK_ACTIONS: Array<{ title: string; dest: string; icon: 'tree' | 'char' | 'note' | 'clock'; path: string }> = [
  { title: 'Новая глава',    dest: 'Структура →',  icon: 'tree',  path: '/outline?create=true'    },
  { title: 'Новый персонаж', dest: 'Картотека →',  icon: 'char',  path: '/characters?create=true' },
  { title: 'Новая заметка',  dest: 'Заметки →',    icon: 'note',  path: '/notes?create=true'      },
  { title: 'Новое событие',  dest: 'Хронология →', icon: 'clock', path: '/timeline?create=true'   },
];

function daysBetween(a: Date, b: Date): number {
  const ms = Math.abs(b.getTime() - a.getTime());
  return Math.max(1, Math.floor(ms / 86400000));
}

export default function Dashboard() {
  const { id } = useParams<{ id: string }>();
  const bookMutations = useBookMutations();

  const { data: book, error: bookError } = useBook(id);
  const { data: chapters, error: chaptersError } = useChapters(id);
  const { data: draftScenes } = useDraftScenes(id);
  const { data: characters, error: charsError, hasNextPage: moreCharacters } = useAllCharacters(id);
  const { data: snapshots, error: snapsError, fetchStatus: snapsFetch, refetch: refetchSnapshots } = useWritingSnapshots(id);
  const isOnline = useOnlineStatus();
  useOfflineBookPreload(id, chapters);
  // Сбой фонового обновления не повод прятать дашборд: ошибка — только когда показать нечего.
  // Герои и статистика письма здесь второстепенны: без них главы остаются на экране.
  const error = ((book ? null : bookError) ?? (chapters ? null : chaptersError)) ?? null;
  const charactersFailed = !characters && Boolean(charsError);

  const [editOpen, setEditOpen] = useState(false);
  const [collabOpen, setCollabOpen] = useState(false);
  const { user } = useAuth();
  // Паспорт книги и соавторов меняет только владелец; редактор работает с содержимым.
  const isOwner = isBookOwner(book, user?.id);
  const [weeklyToast, setWeeklyToast] = useState<string | null>(null);
  const { error: mutationError, setError: setMutationError, clearError: clearMutationError } = useErrorState();

  const navigate = useNavigate();

  const { patchChapter, changeChapterType, deleteChapter } = useOutlineMutations({
    bookId: id,
    userId: book?.user_id,
    chapters,
    setError: setMutationError,
  });

  const chapterActions = useMemo<ChapterActions>(() => ({
    onSelectChapter: (cid) => navigate(`/books/${id}/editor?chapter=${cid}`),
    onStatusChange: (cid, status) => { void patchChapter(cid, { status }); },
    onTypeChange: (cid, type) => { void changeChapterType(cid, type); },
    onDeleteChapter: (cid) => { void deleteChapter(cid); },
  }), [navigate, id, patchChapter, changeChapterType, deleteChapter]);

  const { isMobile } = useResponsive();
  const [showMobileSb, setShowMobileSb] = useState(false);
  useEffect(() => { if (!isMobile) setShowMobileSb(false); }, [isMobile]);
  const mobileSbPanelRef = useRef<HTMLDivElement>(null);

  // Тот же паттерн, что чинили в EditorHybrid.tsx (019ef0c): мобильный
  // drawer сайдбара здесь — инлайновая копия MobileSidebarDrawer.tsx без
  // её a11y-кита. Аддитивный фикс: focus + Escape (общий стек) + Tab-трап, без выноса
  // в общий компонент (другой набор пропов chapterActions/navigate).
  useEffect(() => {
    if (!showMobileSb) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const panel = mobileSbPanelRef.current;
    panel?.focus();
    return () => returnFocus(prevFocus, panel);
  }, [showMobileSb]);
  useEscapeToClose(showMobileSb, () => setShowMobileSb(false));

  const trapMobileSbTab = (e: React.KeyboardEvent<HTMLElement>) => trapTab(e, mobileSbPanelRef.current);

  const openEdit = () => {
    if (!book) return;
    setEditOpen(true);
  };

  const handleSaveEditBook = async (patch: {
    title: string;
    author: string | null;
    genres: string[];
    goal: number;
    cover: string;
  }) => {
    if (!id) return;
    await bookMutations.update(id, patch);
    setEditOpen(false);
  };

  const handleUploadCover = async (file: File): Promise<string | null> => {
    if (!book?.user_id) return null;
    // Сбой показывает окно книги рядом с обложкой: здесь не перехватываем.
    return uploadBookCover(book.user_id, file);
  };

  const stats = useMemo(() => {
    if (!book || !chapters) return null;
    const done = chapters.filter((c) => c.status === 'done').length;
    const progress = chapters.filter((c) => c.status === 'progress').length;
    const draft = chapters.filter((c) => c.status === 'draft').length;
    const daysActive = daysBetween(new Date(book.created_at), new Date());
    const goalPct = goalPercent(book.words, book.goal);
    return { done, progress, draft, daysActive, goalPct };
  }, [book, chapters]);

  const todayKey = useLocalDateKey();
  const activityData = useMemo(
    () => (snapshots === undefined ? null : computeActivityData(snapshots, parseLocalISODate(todayKey), book?.imported_words ?? 0)),
    [snapshots, book?.imported_words, todayKey],
  );

  useEffect(() => {
    if (!activityData || activityData.lastWeekWords <= 0) return;
    const today = new Date();
    if (today.getDay() !== 1) return;
    const key = `weekly-toast-${toLocalISODate(today)}`;
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
    setWeeklyToast(`На прошлой неделе — ${fmtNumber(activityData.lastWeekWords)} ${plural(activityData.lastWeekWords, 'слово', 'слова', 'слов')}`);
  }, [activityData]);

  useEffect(() => {
    if (!weeklyToast) return;
    const t = setTimeout(() => { setWeeklyToast(null); }, 5100);
    return () => clearTimeout(t);
  }, [weeklyToast]);

  const recentChapters = useMemo(
    () =>
      chapters
        ? [...chapters]
            .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
            .slice(0, 6)
        : [],
    [chapters]
  );

  const continueChapter = useMemo(() => (chapters ? pickContinueChapter(chapters) : null), [chapters]);
  const lastWeek = useMemo(() => (activityData ? lastWeekWriting(activityData.cells) : null), [activityData]);

  const draftWords = draftScenes?.reduce((total, scene) => total + scene.words, 0) ?? 0;
  const statCards = useMemo(() => {
    if (!book || !chapters || !stats) return [];
    const protagonistCount = characters?.filter((c) => c.role === 'protagonist').length ?? 0;
    const secondaryCount = characters?.filter((c) => c.role === 'secondary').length ?? 0;
    const pace = averagePace(book.words, book.imported_words, stats.daysActive);
    return [
      {
        l: 'Слов в главах',
        v: fmtNumber(book.words),
        sub: <>
          {book.goal > 0 ? 'из ' + fmtNumber(book.goal) : 'цель не задана'}
          {draftWords > 0 && <div>{fmtNumber(draftWords)} {plural(draftWords, 'слово', 'слова', 'слов')} в свободных сценах</div>}
        </>,
        delta: book.goal > 0 ? `${stats.goalPct}% от цели` : '—',
      },
      {
        l: 'Глав',
        v: `${chapters.length}`,
        sub: chapters.length === 0 ? 'пока ничего не написано' : `${stats.done} готово · ${stats.progress} в работе`,
        delta: stats.draft > 0 ? `${stats.draft} ${plural(stats.draft, 'черновик', 'черновика', 'черновиков')}` : '—',
      },
      !characters ? {
        l: 'Персонажей',
        v: '—',
        sub: 'не удалось загрузить',
        delta: '—',
      } : moreCharacters ? {
        l: 'Персонажей',
        v: `${characters.length}+`,
        sub: 'загружены не все',
        delta: '—',
      } : {
        l: 'Персонажей',
        v: `${characters.length}`,
        sub: characters.length === 0 ? 'картотека пуста' : `${protagonistCount} ${plural(protagonistCount, 'главный', 'главных', 'главных')}`,
        delta: characters.length > 0 ? `${secondaryCount} ${plural(secondaryCount, 'второстепенный', 'второстепенных', 'второстепенных')}` : '—',
      },
      {
        l: 'Дней в работе',
        v: `${stats.daysActive}`,
        sub: `с ${formatDay(book.created_at, 'long')}`,
        delta: pace === null ? '—' : `в среднем ${fmtNumber(pace)} ${plural(pace, 'слово', 'слова', 'слов')}/день`,
      },
      (() => {
        const totalMins = Math.round(book.words / READING_WPM);
        const hours = Math.floor(totalMins / 60);
        const mins = totalMins % 60;
        return {
          l: 'Время чтения',
          v: hours > 0 ? `${hours} ч ${mins} мин` : totalMins === 0 && book.words > 0 ? '< 1 мин' : `${totalMins} мин`,
          sub: pagesLabel(book.words),
          delta: `${READING_WPM} слов/мин`,
        };
      })(),
    ];
  }, [book, chapters, characters, moreCharacters, stats, draftWords]);

  if (!id) return <Navigate to="/books" replace />;

  if (isBookNotFound(bookError)) return <BookNotFound />;

  if (error) return <BookLoadError error={error} backTo="/books" backLabel="К полке" />;

  if (!book || !chapters || (!characters && !charactersFailed)) {
    return (
      <div className="as as-app as-app--no-right" style={{ gridTemplateColumns: isMobile ? '1fr' : undefined }}>
        {!isMobile && (
          <div className="skeleton" style={{ height: '100%', borderRadius: 0 }} />
        )}
        {/* Те же шапка, отступы и сетка, что у готовой страницы: блоки не прыгают после загрузки. */}
        <div style={{ display: 'flex', flexDirection: 'column', background: 'var(--bg)', overflow: 'hidden', minWidth: 0 }} aria-hidden="true">
          <div className="tb"><div className="skeleton" style={{ height: 14, width: isMobile ? '45%' : 220 }} /></div>
          <div style={{ flex: 1, minHeight: 0, overflow: 'hidden', padding: isMobile ? '20px 16px 40px' : '28px 32px 40px' }}>
            {isMobile && <div className="skeleton" style={{ height: 28, width: '60%', marginBottom: 16 }} />}
            <div className="skeleton" style={{ height: isMobile ? 142 : 90, borderRadius: 'var(--r-3)', marginBottom: 20 }} />
            <div className="dash-stat-grid" style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(auto-fit, minmax(150px, 1fr))', gap: isMobile ? 10 : 16, marginBottom: 20 }}>
              {Array.from({ length: STAT_CARDS }, (_, i) => (
                <div key={i} className="skeleton" style={{ height: 148, borderRadius: 'var(--r-3)' }} />
              ))}
            </div>
            <div className="skeleton" style={{ height: 200, borderRadius: 'var(--r-3)' }} />
          </div>
        </div>
      </div>
    );
  }

  const isEmpty = book.words === 0 && draftWords === 0 && chapters.length === 0 && characters?.length === 0;
  const editorLabel = book.words === 0 ? 'Начать писать' : 'Открыть редактор';

  const navTo = (path: string) => `/books/${id}${path}`;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }} style={{ height: '100%' }}>
    <WithMode>
      <div className="as as-app as-app--no-right" style={{ gridTemplateColumns: isMobile ? '1fr' : undefined }}>
        {!isMobile && (
          <Sidebar
            book={book}
            chapters={chapters}
            chapterActions={chapterActions}
          />
        )}

        <main style={{ display: 'flex', flexDirection: 'column', background: 'var(--bg)', overflow: 'hidden', minWidth: 0 }}>
          <div className="tb" style={{ justifyContent: 'space-between', gap: 8 }}>
            {isMobile && (
              <button type="button" className="tb-btn" onClick={() => setShowMobileSb(true)} title="Навигация" aria-label="Навигация" style={{ flexShrink: 0 }}>
                <Icon name="panel" size={16} />
              </button>
            )}
            <span style={{ font: '500 var(--fs-ui) var(--font-ui)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {isMobile ? 'Обзор книги' : `Дэшборд · ${book.title}` + (user && !isOwner ? ' · вы соавтор' : '')}
            </span>
            <div style={{ display: 'flex', gap: isMobile ? 4 : 8, alignItems: 'center', flexShrink: 0 }}>
              {isMobile ? (
                <>
                  {isOwner && (
                    <button className="tb-btn" onClick={openEdit} title="Изменить книгу" aria-label="Изменить книгу">
                      <Icon name="pencil" size={15} />
                    </button>
                  )}
                  {isOwner && (
                    <button className="tb-btn" onClick={() => setCollabOpen(true)} title="Соавторы" aria-label="Соавторы">
                      <Icon name="user" size={15} />
                    </button>
                  )}
                  <Link to={navTo('/export')} className="tb-btn" title="Экспорт" aria-label="Экспорт">
                    <Icon name="download" size={15} />
                  </Link>
                </>
              ) : (
                <>
                  {isOwner && <button className="btn btn--ghost" onClick={openEdit}><Icon name="pencil" size={14} /> Изменить</button>}
                  {isOwner && <button className="btn btn--ghost" onClick={() => setCollabOpen(true)}><Icon name="user" size={14} /> Соавторы</button>}
                  <Link to={navTo('/export')} className="btn btn--ghost" style={{ textDecoration: 'none' }}><Icon name="download" size={14} /> Экспорт</Link>
                </>
              )}
              {/* На телефоне в редактор ведёт кнопка под названием книги. */}
              {!isMobile && (
                <Link to={navTo('/editor')} className="btn btn--primary" style={{ textDecoration: 'none' }}>
                  <Icon name="book" size={14} />{editorLabel}
                </Link>
              )}
            </div>
          </div>

          {mutationError && !(isMobile && showMobileSb) && (
            <div style={{ flexShrink: 0, padding: isMobile ? '12px 16px 0' : '16px 32px 0' }}>
              <ErrorBanner message={mutationError} onDismiss={clearMutationError} />
            </div>
          )}

          <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: isMobile ? '20px 16px 40px' : '28px 32px 40px' }}>
            {/* В шапке телефона рядом с кнопками названию не хватает места: оно стоит здесь целиком. */}
            {isMobile && (
              <div style={{ marginBottom: 16 }}>
                <h1 style={{ margin: 0, font: '600 var(--fs-headline)/1.25 var(--font-serif)', color: 'var(--ink)', overflowWrap: 'anywhere' }}>{book.title}</h1>
                {user && !isOwner && <div style={{ marginTop: 4, font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)' }}>вы соавтор</div>}
              </div>
            )}
            {isEmpty ? (
              <div style={{ background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-3)', padding: isMobile ? '24px 20px' : '28px 32px', marginBottom: 20 }}>
                <div style={{ font: '500 var(--fs-lg) var(--font-ui)', color: 'var(--ink)', marginBottom: 6 }}>Книга создана. Пора начинать.</div>
                <div style={{ font: '400 var(--fs-ui) var(--font-ui)', color: 'var(--ink-3)', marginBottom: 20, lineHeight: 1.5 }}>
                  Добавьте первую главу или сразу откройте редактор.
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <Link to={navTo('/outline?create=true')} className="btn btn--primary" style={{ textDecoration: 'none' }}>
                    <Icon name="tree" size={14} /> Новая глава
                  </Link>
                  <Link to={navTo('/editor')} className="btn btn--ghost" style={{ textDecoration: 'none' }}>
                    <Icon name="book" size={14} /> Открыть редактор
                  </Link>
                  {isOwner && <button className="btn btn--ghost" onClick={openEdit}>Настроить книгу</button>}
                </div>
              </div>
            ) : (
              <>
              {continueChapter && <ContinueWriting bookId={id} chapter={continueChapter} />}
              {isOwner && <TrialNotice books={book ? [book] : undefined} />}
              <div className="dash-stat-grid" style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(auto-fit, minmax(150px, 1fr))', gap: isMobile ? 10 : 16, marginBottom: 20 }}>
                {statCards.map((s) => (
                  <div key={s.l} style={{ background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-3)', padding: '18px 20px' }}>
                    <div style={{ font: '500 var(--fs-label) var(--font-mono)', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-3)', marginBottom: 10 }}>{s.l}</div>
                    <div style={{ font: '600 var(--fs-display) var(--font-mono)', letterSpacing: '-0.012em', color: 'var(--ink)' }}>{s.v}</div>
                    <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--ink-3)', marginTop: 4 }}>{s.sub}</div>
                    <div style={{ font: '500 var(--fs-meta) var(--font-mono)', color: 'var(--ink-3)', marginTop: 10, letterSpacing: '0.04em' }}>{s.delta}</div>
                  </div>
                ))}
              </div>
              </>
            )}

            <div style={{ marginBottom: 20 }}>
              <ActivityHeatmap
                activityData={activityData}
                offline={snapsFetch === 'paused' || (!isOnline && Boolean(snapsError))}
                onRetry={snapsError && snapsFetch === 'idle' ? () => void refetchSnapshots() : undefined}
              />
            </div>

            <OfflineBookCard bookId={id} bookTitle={book.title} chapters={chapters} />

            <div style={{ font: '500 var(--fs-label) var(--font-mono)', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--ink-4)', marginBottom: 10, marginTop: 4 }}>
              Быстрые действия
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12, marginBottom: 20 }}>
              {QUICK_ACTIONS.map(({ title, dest, icon, path }) => (
                <Link
                  key={title}
                  to={navTo(path)}
                  className="dash-quick-action"
                >
                  <div style={{
                    width: 32,
                    height: 32,
                    background: 'oklch(0.63 0.16 30 / 0.13)',
                    borderRadius: 'var(--r-2)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--accent)',
                    flexShrink: 0,
                  }}>
                    <Icon name={icon} size={15} />
                  </div>
                  <div style={{ font: '500 var(--fs-sm) var(--font-ui)', color: 'var(--ink)' }}>{title}</div>
                  <div style={{ font: '400 var(--fs-label) var(--font-mono)', letterSpacing: '0.06em', color: 'var(--ink-3)', marginTop: 'auto' }}>{dest}</div>
                </Link>
              ))}
            </div>

            {book.goal > 0 && stats && (
              <div style={{ background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-3)', padding: '20px 24px', marginBottom: 20 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: '4px 8px', marginBottom: 14 }}>
                  <div style={{ font: '500 var(--fs-ui) var(--font-ui)' }}>Цель по словам</div>
                  <span style={{ font: '500 var(--fs-meta) var(--font-mono)', color: 'var(--ink)' }}>{fmtNumber(book.words)} / {fmtNumber(book.goal)} · {stats.goalPct}%</span>
                </div>
                <div style={{ height: 8, background: 'var(--surface-2)', borderRadius: 'var(--r-full)', position: 'relative', overflow: 'hidden' }}>
                  <div style={{ position: 'absolute', inset: 0, width: `${Math.min(100, stats.goalPct)}%`, background: 'linear-gradient(90deg, oklch(0.50 0.14 30), var(--accent))' }} />
                </div>
                {book.goal > book.words && (
                  <div style={{ marginTop: 10, fontSize: 'var(--fs-sm)', color: 'var(--ink-3)' }}>
                    Осталось <span style={{ color: 'var(--ink-2)' }}>{fmtNumber(book.goal - book.words)}</span> {plural(book.goal - book.words, 'слово', 'слова', 'слов')} до цели.
                  </div>
                )}
                {activityData && lastWeek && lastWeek.words > 0 && book.goal > book.words && (() => {
                  const pace = Math.round(activityData.avg7);
                  const etaDays = forecastDays(book.goal - book.words, activityData.avg7, lastWeek.days);
                  return (
                    <div style={{ marginTop: 6, fontSize: 'var(--fs-sm)', color: 'var(--ink-3)' }}>
                      {etaDays === null ? (
                        <>
                          За 7 дней вы написали{' '}
                          <span style={{ color: 'var(--ink-2)' }}>{fmtNumber(lastWeek.words)} {plural(lastWeek.words, 'слово', 'слова', 'слов')}</span>
                        </>
                      ) : (
                        <>
                          Темп за 7 дней:{' '}
                          <span style={{ color: 'var(--ink-2)' }}>{fmtNumber(pace)} {plural(pace, 'слово', 'слова', 'слов')}/день</span>
                          {' · '}завершение через{' '}
                          <span style={{ color: 'var(--ink-2)' }}>≈ {etaDays} {pluralDays(etaDays)}</span>
                        </>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            <div style={{ background: 'var(--surface)', border: '1px solid var(--border-soft)', borderRadius: 'var(--r-3)', padding: '20px 24px', marginBottom: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 14 }}>
                <div style={{ font: '500 var(--fs-ui) var(--font-ui)' }}>Последние правки</div>
                <Link to={navTo('/outline')} className="btn btn--ghost" style={{ textDecoration: 'none', fontSize: 'var(--fs-sm)' }}>все главы →</Link>
              </div>
              {recentChapters.length === 0 ? (
                <div style={{ padding: '24px 0', color: 'var(--ink-3)', fontSize: 'var(--fs-ui)', textAlign: 'center' }}>
                  В книге ещё нет глав. <Link to={navTo('/editor')} className="tap-area" style={{ color: 'var(--accent)' }}>Открыть редактор →</Link>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {recentChapters.map((ch) => (
                    <Link
                      key={ch.id}
                      to={navTo(`/editor?chapter=${ch.id}`)}
                      className="db-recent-link"
                    >
                      <span style={{ width: 6, height: 6, borderRadius: 'var(--r-full)', background: STATUS_DOT[ch.status], flexShrink: 0 }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ font: '500 var(--fs-ui) var(--font-ui)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ch.title}</div>
                        <div style={{ font: '400 var(--fs-meta) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.04em' }}>
                          {fmtNumber(ch.words)} {plural(ch.words, 'слово', 'слова', 'слов')} · {formatDay(ch.updated_at)}
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </div>
        </main>

        {isOwner && (
          <CollaboratorsModal open={collabOpen} onClose={() => setCollabOpen(false)} bookId={book.id} />
        )}
        <EditBookModal
          isOpen={editOpen}
          onClose={() => setEditOpen(false)}
          book={book ?? null}
          onSave={handleSaveEditBook}
          onUploadCover={handleUploadCover}
        />
      </div>
      {isMobile && showMobileSb && (
        <>
          <div
            role="presentation"
            onClick={() => setShowMobileSb(false)}
            style={{ position: 'fixed', inset: 0, background: 'var(--scrim)', zIndex: 'calc(var(--z-drawer) - 1)' }}
          />
          <div
            ref={mobileSbPanelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Навигация"
            tabIndex={-1}
            onKeyDown={trapMobileSbTab}
            className="as"
            style={{ position: 'fixed', top: 0, left: 0, width: 280, height: '100%', zIndex: 'var(--z-drawer)', boxShadow: 'var(--shadow-drawer-left)', outline: 'none' }}
          >
            <Sidebar
              book={book}
              chapters={chapters}
              chapterActions={chapterActions}
            />
          </div>
          {mutationError && (
            <ErrorBanner
              message={mutationError}
              onDismiss={clearMutationError}
              style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 'var(--z-toast)', borderRadius: 0 }}
            />
          )}
        </>
      )}
    </WithMode>

    <AnimatePresence>
      {weeklyToast && (
        <motion.div
          className="toast toast--info"
          variants={toastVariants}
          initial="initial"
          animate="animate"
          exit="exit"
        >
          <span style={{ fontSize: 'var(--fs-lg)' }}>📅</span>
          {weeklyToast}
        </motion.div>
      )}
    </AnimatePresence>
    </motion.div>
  );
}
