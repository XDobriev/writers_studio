import { useCallback, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { useErrorState } from '../lib/useErrorState';
import { ErrorBanner } from '../components/ErrorBanner';
import { useResponsive } from '../lib/useResponsive';
import { Navigate, useParams } from 'react-router-dom';
import { useCreateOnMount } from '../lib/useCreateOnMount';
import { useDiscardEmptyDraft } from '../lib/useDiscardEmptyDraft';
import { useQueryClient } from '@tanstack/react-query';
import { type DragEndEvent } from '@dnd-kit/core';
import { arrayMove } from '@dnd-kit/sortable';
import { Icon } from '../components/Icon';
import { SectionEmptyState } from '../components/SectionEmptyState';
import { Sidebar, WithMode } from '../components/Chrome';
import { MobileSidebarDrawer } from '../components/MobileSidebarDrawer';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { UpgradePrompt } from '../components/UpgradePrompt';
import { useAuth } from '../lib/auth';
import { getPlanLimits, isPlanLimitError } from '../lib/profiles';
import {
  DEFAULT_EVENT_TITLE,
  createTimelineEvent,
  deleteTimelineEvent,
  isBlankTimelineEvent,
  reorderTimelineEvents,
  updateTimelineEvent,
  type TimelineEvent,
  type TimelineEventPatch,
  type TypeFilter,
} from '../lib/timeline';
import {
  getOutboxItem,
  hasOutboxItemSync,
  newClientUuid,
  queueOfflineDelete,
  timelineOutboxKey,
  upsertOutboxItem,
} from '../lib/offlineStore';
import { TimelineEventCard } from '../components/TimelineEventCard';
import { TimelineFilters } from '../components/TimelineFilters';
import { QUERY_KEYS, useBook, useChapters, useTimelineEvents, useProfile } from '../lib/queries';
import { mergeConfirmedInList } from '../lib/cacheMerge';
import { TimelineLane } from '../components/TimelineLane';
import { EventDetailPanel } from '../components/EventDetailPanel';

type View = 'list' | 'lane';

export default function Timeline() {
  const { id: bookId } = useParams<{ id: string }>();
  const { user, isOfflineSession } = useAuth();
  const offlineNow = useCallback(
    () => (typeof navigator !== 'undefined' && navigator.onLine === false) || isOfflineSession,
    [isOfflineSession],
  );
  const deletedIdsRef = useRef(new Set<string>());

  const queryClient = useQueryClient();
  const { data: profile } = useProfile(user?.id);
  const limits = getPlanLimits(profile);
  const [showUpgrade, setShowUpgrade] = useState(false);

  const { data: book } = useBook(bookId);
  const { data: events, error: eventsQueryError } = useTimelineEvents(bookId);
  const { data: chapters } = useChapters(bookId);
  const { error: mutationError, setError, clearError } = useErrorState();
  const queryError = eventsQueryError?.message ?? null;
  const [filter, setFilter] = useState<TypeFilter>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [view, setView] = useState<View>(
    () => (localStorage.getItem('timeline-view') as View | null) ?? 'list'
  );
  const [activeEventId, setActiveEventId] = useState<string | null>(null);
  const [justCreatedId, setJustCreatedId] = useState<string | null>(null);

  const { isMobile } = useResponsive();
  const [sbOpen, setSbOpen] = useState(false);

  const activeEvent = useMemo(
    () => events?.find((e) => e.id === activeEventId) ?? null,
    [events, activeEventId]
  );

  const switchView = (v: View) => {
    setView(v);
    localStorage.setItem('timeline-view', v);
  };

  // Ввод в карточках живёт в их локальном состоянии и доходит до кэша с задержкой, поэтому
  // «тронута ли» запись узнаём по самому факту ввода на странице (после создания).
  const typedSinceCreateRef = useRef(false);

  const removeEventById = useCallback(async (id: string) => {
    if (!bookId) return;
    deletedIdsRef.current.add(id);
    const outboxKey = timelineOutboxKey(id);
    const queuedInOutbox = hasOutboxItemSync(outboxKey) || Boolean(await getOutboxItem(outboxKey));
    const useOfflinePath = offlineNow() || queuedInOutbox;
    if (useOfflinePath) {
      queryClient.setQueryData<TimelineEvent[]>(QUERY_KEYS.timelineEvents(bookId), (prev) =>
        prev ? prev.filter((e) => e.id !== id) : prev,
      );
      await queueOfflineDelete({
        id: outboxKey,
        kind: 'timeline_delete',
        entityId: id,
        bookId,
        queuedAt: Date.now(),
      });
      return;
    }
    await deleteTimelineEvent(id);
    queryClient.setQueryData<TimelineEvent[]>(QUERY_KEYS.timelineEvents(bookId), (prev) =>
      prev ? prev.filter((e) => e.id !== id) : prev,
    );
  }, [bookId, offlineNow, queryClient]);

  const { markDraft } = useDiscardEmptyDraft({
    isEmpty: (id) => {
      const ev = events?.find((e) => e.id === id);
      return !!ev && isBlankTimelineEvent(ev) && !typedSinceCreateRef.current;
    },
    discard: async (id) => {
      if (!bookId) return;
      try {
        await removeEventById(id);
        setActiveEventId((cur) => (cur === id ? null : cur));
      } catch {
        deletedIdsRef.current.delete(id);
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
      if (offlineNow()) {
        const now = new Date().toISOString();
        const id = newClientUuid();
        const localEvent: TimelineEvent = {
          id,
          book_id: bookId,
          user_id: user.id,
          era: '',
          title: DEFAULT_EVENT_TITLE,
          description: '',
          type: 'plot',
          chapter_id: null,
          position,
          created_at: now,
          updated_at: now,
        };
        queryClient.setQueryData<TimelineEvent[]>(
          QUERY_KEYS.timelineEvents(bookId),
          (prev) => [...(prev ?? []), localEvent],
        );
        await upsertOutboxItem({
          id: timelineOutboxKey(id),
          kind: 'timeline_create',
          entityId: id,
          bookId,
          payload: {
            id,
            era: '',
            title: DEFAULT_EVENT_TITLE,
            description: '',
            type: 'plot',
            chapter_id: null,
            position,
          },
          queuedAt: Date.now(),
        });
        typedSinceCreateRef.current = false;
        markDraft(id);
        setJustCreatedId(id);
        return;
      }

      const created = await createTimelineEvent(bookId, user.id, { position });
      queryClient.setQueryData<TimelineEvent[]>(
        QUERY_KEYS.timelineEvents(bookId),
        (prev) => [...(prev ?? []), created]
      );
      typedSinceCreateRef.current = false;
      markDraft(created.id);
      setJustCreatedId(created.id);
    } catch (e) {
      if (isPlanLimitError(e)) {
        setShowUpgrade(true);
        return;
      }
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка');
    } finally {
      creatingRef.current = false;
    }
  }, [bookId, user, events, offlineNow, queryClient, setError, markDraft]);

  const handleCreate = useCallback(() => {
    if ((events?.length ?? 0) >= limits.maxTimelineEvents) {
      setShowUpgrade(true);
    } else {
      void handleCreateCore();
    }
  }, [events?.length, limits.maxTimelineEvents, handleCreateCore]);

  useCreateOnMount(handleCreate);

  const handleUpdate = useCallback(
    async (id: string, patch: TimelineEventPatch) => {
      if (!bookId || deletedIdsRef.current.has(id)) return;
      queryClient.setQueryData<TimelineEvent[]>(QUERY_KEYS.timelineEvents(bookId), (prev) =>
        prev ? prev.map((e) => (e.id === id ? ({ ...e, ...patch } as TimelineEvent) : e)) : prev
      );
      const outboxKey = timelineOutboxKey(id);
      const queuedInOutbox = hasOutboxItemSync(outboxKey) || Boolean(await getOutboxItem(outboxKey));
      if (offlineNow() || queuedInOutbox) {
        await upsertOutboxItem({
          id: outboxKey,
          kind: 'timeline_update',
          entityId: id,
          bookId,
          patch,
          queuedAt: Date.now(),
        });
        return;
      }
      try {
        const updated = await updateTimelineEvent(id, patch);
        queryClient.setQueryData<TimelineEvent[]>(QUERY_KEYS.timelineEvents(bookId), (prev) =>
          mergeConfirmedInList(prev, updated, patch as Partial<TimelineEvent>)
        );
      } catch (e) {
        if (offlineNow()) {
          await upsertOutboxItem({
            id: outboxKey,
            kind: 'timeline_update',
            entityId: id,
            bookId,
            patch,
            queuedAt: Date.now(),
          });
          return;
        }
        // Набранное не откатываем: карточка вернёт патч в очередь и повторит запись.
        setError(e instanceof Error ? e.message : 'Неизвестная ошибка');
        throw e;
      }
    },
    [bookId, offlineNow, queryClient, setError]
  );

  const handleCloseDetail = useCallback(() => setActiveEventId(null), []);

  const handleDelete = useCallback((id: string) => {
    setConfirmDeleteId(id);
  }, []);

  const handleDeleteConfirmed = useCallback(async () => {
    const id = confirmDeleteId;
    setConfirmDeleteId(null);
    if (!bookId || !id) return;
    if (activeEventId === id) setActiveEventId(null);
    try {
      await removeEventById(id);
    } catch (e) {
      deletedIdsRef.current.delete(id);
      setError(e instanceof Error ? e.message : 'Неизвестная ошибка');
    }
  }, [bookId, confirmDeleteId, activeEventId, removeEventById, setError]);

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

      queryClient.setQueryData<TimelineEvent[]>(QUERY_KEYS.timelineEvents(bookId), reordered);

      const queueReorderOffline = async () => {
        for (const item of reordered) {
          const prev = events.find((e) => e.id === item.id);
          if (prev && prev.position === item.position) continue;
          await upsertOutboxItem({
            id: timelineOutboxKey(item.id),
            kind: 'timeline_update',
            entityId: item.id,
            bookId,
            patch: { position: item.position },
            queuedAt: Date.now(),
          });
        }
      };

      const hasPendingInOutbox = reordered.some((e) => hasOutboxItemSync(timelineOutboxKey(e.id)))
        || (await Promise.all(reordered.map((e) => getOutboxItem(timelineOutboxKey(e.id))))).some(Boolean);
      if (offlineNow() || hasPendingInOutbox) {
        await queueReorderOffline();
        return;
      }

      try {
        await reorderTimelineEvents(reordered.map((e) => ({ id: e.id, position: e.position })));
      } catch (e) {
        if (offlineNow()) {
          await queueReorderOffline();
          return;
        }
        setError(e instanceof Error ? e.message : 'Неизвестная ошибка');
        void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.timelineEvents(bookId) });
      }
    },
    [bookId, events, offlineNow, queryClient, setError]
  );

  const filtered = useMemo(() => {
    if (!events) return [];
    if (filter === 'all') return events;
    return events.filter((e) => e.type === filter);
  }, [events, filter]);

  if (!bookId) return <Navigate to="/books" replace />;

  if (queryError) {
    return (
      <div
        className="as"
        style={{
          minHeight: '100dvh',
          background: 'var(--bg)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <span style={{ font: '500 14px var(--font-ui)', color: 'var(--danger)' }}>
          Ошибка загрузки
        </span>
        <span style={{ font: '400 12px var(--font-ui)', color: 'var(--ink-4)' }}>{queryError}</span>
      </div>
    );
  }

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
    <motion.div onInputCapture={() => { typedSinceCreateRef.current = true; }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }} style={{ height: '100%' }}>
    <WithMode>
      <div
        className="as as-app as-app--no-right"
        style={{ height: '100%', gridTemplateColumns: isMobile ? '1fr' : undefined }}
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
                <span style={{ font: '500 13px var(--font-ui)', color: 'var(--ink)' }}>Хронология</span>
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
                <button onClick={handleCreate} className="btn">
                  <Icon name="plus" size={14} /> Событие
                </button>
              </div>
            </div>

            <TimelineFilters variant="inline" filter={filter} onFilter={setFilter} />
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
              <button className="btn btn--ghost" onClick={() => setFilter('all')}>Сбросить фильтр</button>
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
            <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '32px 48px' }}>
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
                <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
                  {filtered.map((ev) => (
                    <TimelineEventCard
                      key={ev.id}
                      event={ev}
                      chapters={chapters}
                      onUpdate={(patch) => handleUpdate(ev.id, patch)}
                      onDelete={() => handleDelete(ev.id)}
                      focusOnMount={ev.id === justCreatedId}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {activeEvent && (
        <EventDetailPanel
          event={activeEvent}
          chapters={chapters}
          onUpdate={(patch) => handleUpdate(activeEvent.id, patch)}
          onDelete={() => handleDelete(activeEvent.id)}
          onClose={handleCloseDetail}
        />
      )}

      <ConfirmDialog
        open={!!confirmDeleteId}
        message="Удалить это событие? Действие нельзя отменить."
        onConfirm={handleDeleteConfirmed}
        onCancel={() => setConfirmDeleteId(null)}
      />
      <UpgradePrompt
        open={showUpgrade}
        feature="timeline"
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
