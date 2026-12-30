import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useErrorState } from '../lib/useErrorState';
import { ErrorBanner } from '../components/ErrorBanner';
import { useNavigate, useParams } from 'react-router-dom';
import { BookNotFound } from '../components/BookNotFound';
import { isBookNotFound } from '../lib/errors';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
} from '@dnd-kit/sortable';
import { dndAccessibility } from '../lib/dndAccessibility';
import { SortableCorkCard, STATUS_COLOR } from '../components/CorkCard';
import { Icon } from '../components/Icon';
import { SectionEmptyState } from '../components/SectionEmptyState';
import { WithMode, Sidebar } from '../components/Chrome';
import { MobileSidebarDrawer } from '../components/MobileSidebarDrawer';
import { useResponsive } from '../lib/useResponsive';
import { useAuth } from '../lib/auth';
import { type ChapterStatus } from '../lib/chapters';
import { computeChapterRanks } from '../lib/chapterNumbering';
import { useBook, useChapters } from '../lib/queries';
import { useOutlineMutations } from '../lib/useOutlineMutations';
import { plural } from '../lib/i18n';
import { toUserMessage } from '../lib/errors';
import { useFocusAfterDelete } from '../lib/useModalFocus';

type Filter = 'all' | ChapterStatus;

const POINTER_SENSOR_OPTIONS = { activationConstraint: { distance: 8 } };
const KEYBOARD_SENSOR_OPTIONS = { coordinateGetter: sortableKeyboardCoordinates };

export default function Corkboard() {
  const { id: bookId } = useParams<{ id: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();

  const { data: book, error: bookError } = useBook(bookId);
  const { data: chapters, error: chaptersError, refetch: refetchChapters } = useChapters(bookId);
  const { error, setError, clearError, clearFailure } = useErrorState();
  const { isMobile } = useResponsive();
  const [sbOpen, setSbOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  // Кнопка сброса исчезает вместе с фокусом: он переходит на «Все».
  const allRef = useRef<HTMLButtonElement>(null);

  const chapterRanks = useMemo(() => computeChapterRanks(chapters ?? []), [chapters]);

  const sensors = useSensors(
    useSensor(PointerSensor, POINTER_SENSOR_OPTIONS),
    useSensor(KeyboardSensor, KEYBOARD_SENSOR_OPTIONS),
  );

  const counts = useMemo(() => {
    if (!chapters) return { all: 0, draft: 0, progress: 0, done: 0 };
    return chapters.reduce(
      (acc, c) => {
        acc.all += 1;
        acc[c.status] += 1;
        return acc;
      },
      { all: 0, draft: 0, progress: 0, done: 0 } as Record<Filter, number>,
    );
  }, [chapters]);

  // Пока главы или книга не пришли, числа не подставляются: «0 глав» читалось бы как пустая книга.
  const summary = chapters
    ? `${counts.all} ${plural(counts.all, 'глава', 'главы', 'глав')}${book ? ` · ${(book.words ?? 0).toLocaleString('ru')} сл` : ''}`
    : 'доска';

  // Мутации глав — общие со «Структурой» (useOutlineMutations), без копии здесь.
  const { onCreate, onDelete, onPatch, onDragEnd } = useOutlineMutations({
    bookId, userId: user?.id, chapters, navigate, setError, clearFailure,
  });
  const createBtnRef = useRef<HTMLButtonElement>(null);
  const focusAfterDelete = useFocusAfterDelete(chapters, createBtnRef);
  // Что видно под фильтром. Ref, а не зависимость: смена фильтра не должна перерисовывать карточки.
  const shownRef = useRef({ filter, chapters: chapters ?? [] });
  useEffect(() => {
    shownRef.current = { filter, chapters: (chapters ?? []).filter((c) => filter === 'all' || c.status === filter) };
  }, [chapters, filter]);
  const onDeleteChapter = useCallback((id: string) => {
    focusAfterDelete(id, shownRef.current.chapters);
    void onDelete(id);
  }, [focusAfterDelete, onDelete]);
  const onStatusChange = useCallback((id: string, status: ChapterStatus) => {
    const shown = shownRef.current;
    if (shown.filter !== 'all' && shown.filter !== status) {
      // Карточка сейчас уйдёт из-под фильтра вместе с фокусом: он переходит на соседнюю.
      const at = shown.chapters.findIndex((c) => c.id === id);
      const next = shown.chapters[at + 1] ?? shown.chapters[at - 1];
      const button = next && document.querySelector<HTMLElement>(`[data-focus-id="${next.id}"]`);
      (button || createBtnRef.current)?.focus();
    }
    return onPatch(id, { status });
  }, [onPatch]);
  const onSynopsisChange = useCallback(async (id: string, synopsis: string) => {
    if ((chapters?.find((c) => c.id === id)?.synopsis ?? '') === synopsis) return true;
    return onPatch(id, { synopsis });
  }, [chapters, onPatch]);

  const chapterIds = useMemo(() => chapters?.map(c => c.id) ?? [], [chapters]);
  // Смена фильтра сохраняет карточки и регистрацию в SortableContext.
  const cards = useMemo(() => chapters?.map((c, index) => (
    <SortableCorkCard
      key={c.id}
      c={c}
      index={index}
      href={`/books/${bookId}/editor?chapter=${c.id}`}
      onStatusChange={onStatusChange}
      onDeleteChapter={onDeleteChapter}
      onSynopsisChange={onSynopsisChange}
      badgeLabel={chapterRanks.get(c.id)?.badgeLabel}
    />
  )), [chapters, chapterRanks, bookId, onStatusChange, onDeleteChapter, onSynopsisChange]);

  const filterItems: Array<[Filter, string]> = [
    ['all', 'Все'],
    ['done', 'Готово'],
    ['progress', 'В работе'],
    ['draft', 'Черновик'],
  ];

  const dragEnabled = filter === 'all';
  const noMatches = chapters && counts.all > 0 && counts[filter] === 0;
  const gridFilter = noMatches ? 'all' : filter;
  const boardRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (boardRef.current) boardRef.current.inert = Boolean(noMatches);
  }, [noMatches]);

  const grid = useMemo(() => (
    <DndContext accessibility={dndAccessibility}
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={gridFilter === 'all' ? onDragEnd : undefined}
    >
      <SortableContext items={chapterIds} strategy={rectSortingStrategy}>
        <div className="corkboard-grid" data-filter={gridFilter}>
          {cards}
        </div>
      </SortableContext>
    </DndContext>
  ), [cards, chapterIds, gridFilter, onDragEnd, sensors]);

  if (isBookNotFound(bookError)) return <BookNotFound />;

  return (
    <WithMode>
      <div className="as as-app as-app--no-right">
        {!isMobile && <Sidebar book={book} subtitle={summary}>
          <div className="sb-tabs">
            <button className="sb-tab" onClick={() => bookId && navigate(`/books/${bookId}/outline`)}>Структура</button>
            <button className="sb-tab sb-tab--on" aria-current="true">Доска</button>
          </div>
          <div style={{ padding: '18px 18px 14px', color: 'var(--ink-3)', fontSize: 'var(--fs-sm)', lineHeight: 1.6 }}>
            На доске — главы как индексные карточки. Щелчок по карточке — открыть в редакторе.
          </div>
        </Sidebar>}

        <main className="workspace-main">
          <header className="collection-header">
            <div className="tb collection-toolbar">
              <div className="collection-toolbar__title">
                {isMobile && (
                  <button type="button" className="tb-btn" onClick={() => setSbOpen(true)} title="Навигация" aria-label="Навигация">
                    <Icon name="panel" size={16} />
                  </button>
                )}
                <span>Доска глав</span>
              </div>
              <button ref={createBtnRef} className="btn collection-toolbar__action" onClick={() => void onCreate()} aria-label="Новая глава">
                <Icon name="plus" size={14} />
                {!isMobile && 'Новая глава'}
              </button>
              <div className="collection-toolbar__filters chapter-filters" role="group" aria-label="Фильтр глав">
                {filterItems.map(([key, label]) => (
                  <button
                    key={key}
                    ref={key === 'all' ? allRef : undefined}
                    type="button"
                    aria-pressed={filter === key}
                    onClick={() => setFilter(key)}
                    className={'tb-btn collection-filter' + (filter === key ? ' tb-btn--on' : '')}
                  >
                    <span>{label}</span>
                    {chapters && <span className="chapter-filters__count">{counts[key]}</span>}
                  </button>
                ))}
              </div>
            </div>
            {!isMobile && counts.all > 0 && (
              <p className="collection-toolbar__hint">
                {dragEnabled ? 'Перетащите карточки, чтобы изменить порядок' : 'Перетаскивание доступно при фильтре «все»'}
              </p>
            )}
          </header>

          {!chapters && chaptersError && (
            <SectionEmptyState title="Главы не загрузились." description={toUserMessage(chaptersError, 'Сервер не ответил. Попробуйте ещё раз.')}>
              <button className="btn btn--primary" onClick={() => void refetchChapters()}>Повторить</button>
            </SectionEmptyState>
          )}
          {error && <ErrorBanner message={error} onDismiss={clearError} style={{ margin: '8px 24px 0', flexShrink: 0 }} />}

          {chapters?.length === 0 ? (
            <SectionEmptyState
              icon="grid"
              title="Доска пуста."
              description="Создайте первую главу — она появится здесь карточкой."
            >
              <button className="btn btn--primary" onClick={() => void onCreate()}>
                <Icon name="plus" size={13} /> Новая глава
              </button>
            </SectionEmptyState>
          ) : null}
          {!chapters && !chaptersError && <div className="corkboard-body" style={{ color: 'var(--ink-3)' }}>Загрузка…</div>}
          {chapters && chapters.length > 0 && (
            <div className="corkboard-results">
              <div ref={boardRef} className="corkboard-body" aria-hidden={noMatches || undefined}>
                {grid}
              </div>
              {noMatches && (
                <SectionEmptyState title="В этом статусе пока нет глав.">
                  <button className="btn btn--ghost" onClick={() => { allRef.current?.focus(); setFilter('all'); }}>Сбросить фильтр</button>
                </SectionEmptyState>
              )}
            </div>
          )}
        </main>
      </div>

      <MobileSidebarDrawer
        open={sbOpen}
        onClose={() => setSbOpen(false)}
        book={book}
        subtitle={summary}
      >
        <div className="sb-tabs">
          <button className="sb-tab" onClick={() => { setSbOpen(false); if (bookId) navigate(`/books/${bookId}/outline`); }}>Структура</button>
          <button className="sb-tab sb-tab--on" aria-current="true">Доска</button>
        </div>
        <div style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ font: '500 var(--fs-label) var(--font-mono)', color: 'var(--ink-3)', letterSpacing: '0.14em', textTransform: 'uppercase' }}>Фильтр</div>
          {filterItems.map(([key, label]) => {
            const isSelected = filter === key;
            const dotColor = key !== 'all' ? STATUS_COLOR[key] : null;
            return (
              <button
                key={key}
                type="button"
                onClick={() => { setFilter(key); setSbOpen(false); }}
                className={'sb-item' + (isSelected ? ' sb-item--on' : '')}
                aria-pressed={isSelected}
                style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
              >
                {dotColor ? (
                  <span style={{ width: 6, height: 6, borderRadius: 'var(--r-full)', background: dotColor, flexShrink: 0 }} />
                ) : (
                  <span />
                )}
                <span className="sb-item-title">{label}</span>
                {chapters && <span className="sb-item-meta" style={{ fontFamily: 'var(--font-mono)' }}>{counts[key]}</span>}
              </button>
            );
          })}
        </div>
      </MobileSidebarDrawer>
    </WithMode>
  );
}
