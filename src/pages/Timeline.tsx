import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { useErrorState } from '../lib/useErrorState';
import { ErrorBanner } from '../components/ErrorBanner';
import { BookLoadError } from '../components/BookLoadError';
import { useResponsive } from '../lib/useResponsive';
import { Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { BookNotFound } from '../components/BookNotFound';
import { isBookNotFound } from '../lib/errors';
import { useCreateOnMount } from '../lib/useCreateOnMount';
import { useDiscardEmptyDraft } from '../lib/useDiscardEmptyDraft';
import { type DragEndEvent } from '@dnd-kit/core';
import { arrayMove } from '@dnd-kit/sortable';
import { Icon } from '../components/Icon';
import { SectionEmptyState } from '../components/SectionEmptyState';
import { Sidebar, WithMode } from '../components/Chrome';
import { MobileSidebarDrawer } from '../components/MobileSidebarDrawer';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { deleteQuestion } from '../lib/displayQuote';
import { UpgradePrompt } from '../components/UpgradePrompt';
import { useAuth } from '../lib/auth';
import { isPlanLimitError } from '../lib/profiles';
import { useBookEntitlements } from '../lib/useBookEntitlements';
import {
  isBlankTimelineEvent,
  type TimelineEventPatch,
  type TypeFilter,
} from '../lib/timeline';
import type { SeenText } from '../lib/longText';
import { TIMELINE_FAILURE, useTimelineMutations } from '../lib/useTimelineMutations';
import { TimelineEventCard } from '../components/TimelineEventCard';
import { TimelineEventSummary } from '../components/TimelineEventSummary';
import { TimelineFilters } from '../components/TimelineFilters';
import { useAllCharacters, useBook, useChapters, useLocations, useTimelineEvents } from '../lib/queries';
import { useFocusAfterDelete } from '../lib/useModalFocus';
import { TimelineLane } from '../components/TimelineLane';
import { EventDetailPanel } from '../components/EventDetailPanel';

type View = 'list' | 'lane';
const NONE: never[] = [];

export default function Timeline() {
  const { id: bookId } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { limits, ownerPlan } = useBookEntitlements(bookId);
  const [showUpgrade, setShowUpgrade] = useState(false);

  const { data: book, error: bookError } = useBook(bookId);
  const { data: events, error: eventsQueryError } = useTimelineEvents(bookId);
  const { data: chapters, error: chaptersError } = useChapters(bookId);
  // Без героев и мест хронология работает: пока их нет, событие просто не предлагает связей.
  const { data: people = NONE } = useAllCharacters(bookId);
  const { data: places = NONE } = useLocations(bookId);
  const { error: mutationError, setError, clearError, clearFailure } = useErrorState();
  // Сбой фонового обновления не прячет страницу: в карточке в этот момент могут писать
  const queryError = ((book ? null : bookError) ?? (events ? null : eventsQueryError)
    ?? (chapters ? null : chaptersError));
  const [filter, setFilter] = useState<TypeFilter>('all');
  // Кнопка сброса исчезает вместе с фокусом: он переходит на «Все».
  const allRef = useRef<HTMLButtonElement>(null);
  const [toDelete, setToDelete] = useState<{ id: string; name: string } | null>(null);
  const [view, setView] = useState<View>(
    () => (localStorage.getItem('timeline-view') as View | null) ?? 'list'
  );
  // `event` — ссылка из карточки героя, места или поиска по книге: событие открывается сразу.
  const [search] = useSearchParams();
  const linkedEventId = search.get('event');
  const [activeEventId, setActiveEventId] = useState<string | null>(linkedEventId);
  // Поиск открывают и здесь же: `key` меняется с каждым переходом, даже к тому же событию.
  const { key: visit } = useLocation();
  useEffect(() => { if (linkedEventId) setActiveEventId(linkedEventId); }, [visit, linkedEventId]);
  const [justCreatedId, setJustCreatedId] = useState<string | null>(null);

  const { isMobile } = useResponsive();
  const inlineMode = !isMobile && view === 'list';
  const presentationRef = useRef({ inlineMode, filter });
  presentationRef.current = { inlineMode, filter };
  const [sbOpen, setSbOpen] = useState(false);

  const activeEvent = useMemo(
    () => events?.find((e) => e.id === activeEventId) ?? null,
    [events, activeEventId]
  );

  const switchView = (v: View) => {
    setView(v);
    localStorage.setItem('timeline-view', v);
  };

  // Правки попадают в кэш с задержкой. Помним, какой черновик редактировали до автосохранения.
  const editedDraftIdsRef = useRef(new Set<string>());
  const markEdited = (id: string) => {
    if (id === justCreatedId) editedDraftIdsRef.current.add(id);
  };

  const { createEvent, updateEvent, removeEvent, reorderEvents } = useTimelineMutations({
    bookId,
    userId: user?.id,
    setError,
    clearFailure,
  });

  const { markDraft } = useDiscardEmptyDraft({
    isViewing: (id) => activeEventId === id || (inlineMode
      && (filter === 'all' || !!events?.some((event) => event.id === id && event.type === filter))),
    isEmpty: (id) => {
      const edited = editedDraftIdsRef.current.delete(id);
      const event = events?.find((entry) => entry.id === id);
      return !edited && !!event && isBlankTimelineEvent(event);
    },
    discard: async (id) => {
      if (!bookId) return;
      try {
        await removeEvent(id);
        setActiveEventId((cur) => (cur === id ? null : cur));
      } catch {
        // Не удалось убрать пустышку — остаётся как раньше; пользователя это не касается.
      }
    },
  });

  const creatingRef = useRef(false);
  const handleCreateCore = useCallback(async () => {
    if (!bookId || !user || creatingRef.current) return;
    creatingRef.current = true;
    const position = events?.length ?? 0;
    try {
      const created = await createEvent(position);
      if (!created) return;
      markDraft(created.id);
      setJustCreatedId(created.id);
      // Пока создание сохранялось, пользователь мог переключить вид или слой.
      const current = presentationRef.current;
      const visibleInline = current.inlineMode && (current.filter === 'all' || current.filter === created.type);
      setActiveEventId(visibleInline ? null : created.id);
    } catch (e) {
      if (isPlanLimitError(e)) {
        setShowUpgrade(true);
        return;
      }
      setError(e, TIMELINE_FAILURE.create);
    } finally {
      creatingRef.current = false;
    }
  }, [bookId, user, events, createEvent, setError, markDraft]);

  const handleCreate = useCallback(() => {
    if ((events?.length ?? 0) >= limits.maxTimelineEvents) {
      setShowUpgrade(true);
    } else {
      void handleCreateCore();
    }
  }, [events?.length, limits.maxTimelineEvents, handleCreateCore]);

  useCreateOnMount(handleCreate);

  const handleUpdate = useCallback(
    (id: string, patch: TimelineEventPatch, seen?: SeenText) => updateEvent(id, patch, seen),
    [updateEvent],
  );

  const handleCloseDetail = useCallback(() => {
    setActiveEventId(null);
    setJustCreatedId(null);
  }, []);

  const handleDelete = useCallback((id: string, shown: { title: string; description: string }) => {
    setToDelete({ id, name: shown.title.trim() || shown.description });
  }, []);

  const handleDeleteConfirmed = useCallback(async () => {
    const id = toDelete?.id;
    setToDelete(null);
    if (!bookId || !id) return;
    if (activeEventId === id) setActiveEventId(null);
    try {
      await removeEvent(id);
    } catch (e) {
      setError(e, TIMELINE_FAILURE.remove(id));
    }
  }, [bookId, toDelete, activeEventId, removeEvent, setError]);

  const handleDragEnd = useCallback(
    async (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || !bookId || !events || active.id === over.id) return;

      const oldIndex = events.findIndex((e) => e.id === active.id);
      const newIndex = events.findIndex((e) => e.id === over.id);
      const reordered = arrayMove(events, oldIndex, newIndex).map((e, i) => ({
        ...e,
        position: i,
      }));

      await reorderEvents(reordered, events);
    },
    [bookId, events, reorderEvents]
  );

  const filtered = useMemo(() => {
    if (!events) return [];
    if (filter === 'all') return events;
    return events.filter((e) => e.type === filter);
  }, [events, filter]);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const focusAfterDelete = useFocusAfterDelete(events, addBtnRef);

  if (!bookId) return <Navigate to="/books" replace />;
  if (isBookNotFound(bookError)) return <BookNotFound />;

  if (queryError) return <BookLoadError error={queryError} backTo={`/books/${bookId}`} backLabel="К книге" />;

  if (!book || events === undefined || chapters === undefined) {
    return (
      <div
        className="as"
        style={{
          minHeight: '100dvh',
          background: 'var(--bg)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div className="page-spinner" />
      </div>
    );
  }

  const showLane = view === 'lane' && !isMobile;

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }} style={{ height: '100%' }}>
    <WithMode>
      <div
        className="as as-app as-app--no-right"
        style={{ gridTemplateColumns: isMobile ? '1fr' : undefined }}
      >
        {!isMobile && (
          <Sidebar book={book} subtitle={`хронология · ${events.length}`}><></></Sidebar>
        )}

        <main className="workspace-main">
          <header className="collection-header">
            <div className="tb workspace-toolbar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {isMobile && (
                  <button type="button" className="tb-btn" onClick={() => setSbOpen(true)} title="Навигация" aria-label="Навигация" style={{ flexShrink: 0 }}>
                    <Icon name="panel" size={16} />
                  </button>
                )}
                <span style={{ font: '500 var(--fs-ui) var(--font-ui)', color: 'var(--ink)' }}>Хронология</span>
              </div>
              <div className="workspace-toolbar__actions">
                {!isMobile && (
                  <div className="workspace-toolbar__views" role="group" aria-label="Вид хронологии">
                    <button
                      onClick={() => switchView('list')}
                      className="btn"
                      aria-pressed={view === 'list'}
                      title="Список"
                    >
                      <Icon name="list" size={14} />
                      Список
                    </button>
                    <button
                      onClick={() => switchView('lane')}
                      className="btn"
                      aria-pressed={view === 'lane'}
                      title="Лента"
                    >
                      <Icon name="arrows" size={14} />
                      Лента
                    </button>
                  </div>
                )}
                <button ref={addBtnRef} onClick={handleCreate} className="btn">
                  <Icon name="plus" size={14} /> Событие
                </button>
              </div>
            </div>

            <TimelineFilters variant="inline" filter={filter} onFilter={setFilter} allRef={allRef} />
          </header>

          {mutationError && (
            <ErrorBanner message={mutationError} onDismiss={clearError} style={{ margin: '8px 24px 0', flexShrink: 0 }} />
          )}

          {events.length === 0 ? (
            <SectionEmptyState
              icon="clock"
              title="Хронология пуста"
              description="Фиксируйте ключевые события вашего мира в хронологическом порядке"
            >
              <button onClick={handleCreate} className="btn btn--primary">
                <Icon name="plus" size={13} /> Создать событие
              </button>
            </SectionEmptyState>
          ) : filtered.length === 0 ? (
            <SectionEmptyState title="Нет событий в этом слое">
              <button className="btn btn--ghost" onClick={() => { allRef.current?.focus(); setFilter('all'); }}>Сбросить фильтр</button>
            </SectionEmptyState>
          ) : showLane ? (
            <TimelineLane
              events={filtered}
              activeEventId={activeEventId}
              dragEnabled={filter === 'all'}
              onSelect={(id) => setActiveEventId(activeEventId === id ? null : id)}
              onDragEnd={handleDragEnd}
              onAdd={handleCreate}
            />
          ) : (
            <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: isMobile ? '16px 16px 24px' : '32px 48px' }}>
              <div style={{ position: 'relative', paddingLeft: 24 }}>
                <div
                  style={{
                    position: 'absolute',
                    left: 7,
                    top: 6,
                    bottom: 6,
                    width: 2,
                    background: 'var(--border-soft)',
                  }}
                />
                <div style={{ display: 'flex', flexDirection: 'column', gap: isMobile ? 10 : 20 }}>
                  {filtered.map((ev) =>
                    isMobile ? (
                      <TimelineEventSummary
                        key={ev.id}
                        event={ev}
                        chapters={chapters}
                        people={people}
                        places={places}
                        onOpen={() => setActiveEventId(ev.id)}
                      />
                    ) : (
                      <TimelineEventCard
                        key={ev.id}
                        event={ev}
                        chapters={chapters}
                        people={people}
                        places={places}
                        onUpdate={(patch, seen) => handleUpdate(ev.id, patch, seen)}
                        onDelete={(shown) => handleDelete(ev.id, shown)}
                        onEdit={() => markEdited(ev.id)}
                        focusOnMount={ev.id === justCreatedId && ev.id !== activeEventId}
                      />
                    ),
                  )}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {activeEvent && (
        <EventDetailPanel
          key={activeEvent.id}
          event={activeEvent}
          chapters={chapters}
          people={people}
          places={places}
          onUpdate={(patch, seen) => handleUpdate(activeEvent.id, patch, seen)}
          onDelete={(shown) => handleDelete(activeEvent.id, shown)}
          onClose={handleCloseDetail}
          onEdit={() => markEdited(activeEvent.id)}
          autoFocusTitle={activeEvent.id === justCreatedId}
        />
      )}

      <ConfirmDialog
        open={!!toDelete}
        message={deleteQuestion('событие', toDelete?.name)}
        onConfirm={() => {
          if (toDelete) focusAfterDelete(toDelete.id, filtered);
          return handleDeleteConfirmed();
        }}
        onCancel={() => setToDelete(null)}
      />
      <UpgradePrompt
        open={showUpgrade}
        feature="timeline"
        ownerPlan={ownerPlan}
        onClose={() => setShowUpgrade(false)}
        onTrialActivated={() => { void handleCreateCore(); }}
      />

      <MobileSidebarDrawer
        open={sbOpen}
        onClose={() => setSbOpen(false)}
        book={book}
        subtitle={`хронология · ${events.length}`}
      >
        <div className="sb-section">
          <span className="sb-section-title">Линии</span>
        </div>
        <TimelineFilters variant="sidebar" filter={filter} onFilter={setFilter} />
      </MobileSidebarDrawer>
    </WithMode>
    </motion.div>
  );
}
