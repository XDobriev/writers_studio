import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useResponsive } from '../lib/useResponsive';
import { Link, Navigate, useParams } from 'react-router-dom';
import { normalizeName } from '../lib/nameForms';
import { useCreateOnMount } from '../lib/useCreateOnMount';
import { useErrorState } from '../lib/useErrorState';
import { formatDay } from '../lib/dates';
import { useAutoResize } from '../lib/useAutoResize';
import { ErrorBanner } from '../components/ErrorBanner';
import { BookLoadError } from '../components/BookLoadError';
import { returnFocus, trapTab, useFocusAfterDelete, useModalFocus } from '../lib/useModalFocus';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
} from '@dnd-kit/sortable';
import { dndAccessibility, sortableRoleDescription } from '../lib/dndAccessibility';
import { CSS } from '@dnd-kit/utilities';
import { Icon } from '../components/Icon';
import { SectionEmptyState } from '../components/SectionEmptyState';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { WithMode, Sidebar } from '../components/Chrome';
import { MobileSidebarDrawer } from '../components/MobileSidebarDrawer';
import { type ChapterActions } from '../lib/chapters';
import { noteDeleteQuestion, type Note, type NoteKind } from '../lib/notes';
import { useBook, useChapters, useNotes } from '../lib/queries';
import { useAuth } from '../lib/auth';
import { useNoteMutations } from '../lib/useNoteMutations';
import { useOutlineMutations } from '../lib/useOutlineMutations';

type BaseKind = 'idea' | 'question' | 'todo' | 'important';

const BASE_KINDS: BaseKind[] = ['idea', 'question', 'todo', 'important'];

const KIND_LABELS: Record<NoteKind, string> = {
  idea: 'Идея',
  question: 'Вопрос',
  todo: 'TODO',
  important: 'Важно',
  custom: 'Прочее',
};

const KIND_COLORS: Record<NoteKind, string> = {
  idea: 'var(--note-idea)',
  question: 'var(--note-question)',
  todo: 'var(--note-todo)',
  important: 'var(--note-important)',
  custom: 'var(--note-idea)',
};

/** Цвет своего типа называем цветом: «Идея» и «Вопрос» — имена готовых типов в ряду выше. */
const COLOR_NAMES: Record<BaseKind, string> = {
  idea: 'Янтарный',
  question: 'Синий',
  todo: 'Зелёный',
  important: 'Красный',
};

const KIND_COLORS_SOFT: Record<NoteKind, string> = {
  idea: 'var(--note-idea-soft)',
  question: 'var(--note-question-soft)',
  todo: 'var(--note-todo-soft)',
  important: 'var(--note-important-soft)',
  custom: 'var(--note-idea-soft)',
};

function noteColor(n: Note): string {
  if (n.kind === 'custom' && n.custom_color) return KIND_COLORS[n.custom_color as NoteKind] ?? KIND_COLORS.idea;
  return KIND_COLORS[n.kind];
}
function noteColorSoft(n: Note): string {
  if (n.kind === 'custom' && n.custom_color) return KIND_COLORS_SOFT[n.custom_color as NoteKind] ?? KIND_COLORS_SOFT.idea;
  return KIND_COLORS_SOFT[n.kind];
}
function noteLabel(n: Note): string {
  return n.kind === 'custom' ? (n.custom_label || KIND_LABELS.custom) : KIND_LABELS[n.kind];
}

function matchesQuery(n: Note, wanted: string): boolean {
  return normalizeName(`${n.text} ${n.custom_label ?? ''}`).includes(wanted);
}

interface SortableNoteCardProps {
  note: Note;
  chapterTitle: string | null;
  chapterHref: string;
  color: string;
  colorSoft: string;
  label: string;
  onOpen: (n: Note) => void;
}

function SortableNoteCard({ note, chapterTitle, chapterHref, color, colorSoft, label, onOpen }: SortableNoteCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: note.id, attributes: sortableRoleDescription, data: { label: note.text.slice(0, 40) } });

  return (
    <div
      ref={setNodeRef}
      className="note-card"
      data-focus-id={note.id}
      role="button"
      tabIndex={0}
      aria-label={`Открыть заметку: ${note.text.slice(0, 60) || 'без текста'}`}
      onClick={() => onOpen(note)}
      onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onOpen(note); } }}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : 1,
        background: `color-mix(in oklch, ${color} 6%, var(--surface))`,
        border: `1px solid color-mix(in oklch, ${color} 28%, var(--border-soft))`,
        borderRadius: 'var(--r-2)',
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        height: NOTE_CARD_HEIGHT,
        overflow: 'hidden',
        cursor: 'pointer',
        position: 'relative',
      }}
    >
      <div className="note-card__head">
        <span title={label} style={{
          fontSize: 'var(--fs-meta)', padding: '2px 8px', borderRadius: 20,
          background: colorSoft, color,
          fontWeight: 500,
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}>
          {label}
        </span>
        {chapterTitle && (
          <Link
            to={chapterHref}
            onClick={(e) => e.stopPropagation()}
            title="Открыть главу"
            className="note-card__chapter"
            style={{
              fontSize: 'var(--fs-meta)', color: 'var(--ink-3)',
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            }}
          >
            {chapterTitle}
          </Link>
        )}
        <button
          {...attributes}
          {...listeners}
          onClick={(e) => e.stopPropagation()}
          aria-label="Переместить"
          title="Переместить"
          className="note-card__drag"
          style={{
            position: 'absolute',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'none', border: 'none',
            color: 'var(--ink-4)', cursor: 'grab',
            padding: 0, borderRadius: 'var(--r-1)',
            flexShrink: 0,
          }}
        >
          <Icon name="drag" size={13} />
        </button>
      </div>

      <p style={{
        margin: 0, fontSize: 'var(--fs-ui)', color: 'var(--ink)', lineHeight: 1.55,
        whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', flex: 1, overflow: 'hidden',
        display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical',
      }}>
        {note.text}
      </p>

      <span style={{ fontSize: 'var(--fs-meta)', color: 'var(--ink-3)', flexShrink: 0 }}>
        {formatDay(note.created_at)}
      </span>
    </div>
  );
}

const NOTE_CARD_HEIGHT = 160;
const NOTE_GRID_GAP = 12;
const NOTE_CARD_MIN_WIDTH = 260;
const NOTE_GRID_PADDING = 24;

function NotesGrid({ bookId, notes, chapterMap, onOpen }: {
  bookId: string;
  notes: Note[];
  chapterMap: Map<string, string>;
  onOpen: (n: Note) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setContainerWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const columnCount = containerWidth > 0
    ? Math.max(1, Math.floor((containerWidth + NOTE_GRID_GAP) / (NOTE_CARD_MIN_WIDTH + NOTE_GRID_GAP)))
    : 3;
  const rowCount = Math.ceil(notes.length / columnCount);

  const rowVirtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => containerRef.current,
    estimateSize: () => NOTE_CARD_HEIGHT + NOTE_GRID_GAP,
    overscan: 2,
  });

  return (
    <div
      ref={containerRef}
      style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: `20px ${NOTE_GRID_PADDING}px 28px` }}
    >
      <SortableContext items={notes.map(n => n.id)} strategy={rectSortingStrategy}>
        <div style={{ height: rowVirtualizer.getTotalSize(), position: 'relative' }}>
          {rowVirtualizer.getVirtualItems().map((virtualRow) => {
            const startIdx = virtualRow.index * columnCount;
            const rowNotes = notes.slice(startIdx, startIdx + columnCount);
            return (
              <div
                key={virtualRow.key}
                style={{
                  position: 'absolute', top: 0, left: 0, right: 0,
                  height: NOTE_CARD_HEIGHT,
                  transform: `translateY(${virtualRow.start}px)`,
                  display: 'grid',
                  gridTemplateColumns: `repeat(${columnCount}, 1fr)`,
                  gap: NOTE_GRID_GAP,
                }}
              >
                {rowNotes.map(n => (
                  <SortableNoteCard
                    key={n.id}
                    note={n}
                    chapterTitle={n.chapter_id ? (chapterMap.get(n.chapter_id) ?? 'Глава') : null}
                    chapterHref={`/books/${bookId}/editor?chapter=${n.chapter_id}`}
                    color={noteColor(n)}
                    colorSoft={noteColorSoft(n)}
                    label={noteLabel(n)}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            );
          })}
        </div>
      </SortableContext>
    </div>
  );
}

export default function Notes() {
  const { id: bookId } = useParams<{ id: string }>();
  const { isMobile } = useResponsive();
  const [sbOpen, setSbOpen] = useState(false);

  const { user } = useAuth();
  const { data: book, error: bookError } = useBook(bookId);
  const { data: chapters, error: chaptersError } = useChapters(bookId);
  const { data: notes, error: notesError } = useNotes(bookId);
  const { error, setError, clearError, clearFailure } = useErrorState();
  const { isSaving, onAdd, onUpdate, onDelete, onReorder } = useNoteMutations({ bookId, userId: user?.id, setError, clearFailure });
  const { patchChapter, changeChapterType, deleteChapter } = useOutlineMutations({
    bookId,
    userId: book?.user_id,
    chapters,
    setError,
    clearFailure,
  });
  // Сбой фонового обновления не прячет страницу: вместе с ней пропала бы набираемая заметка.
  // Исключение — книгу удалили или закрыли доступ: кэш больше не показываем.
  const bookGone = (bookError as { code?: string } | null)?.code === 'NOT_FOUND';
  const queryError = ((book && !bookGone ? null : bookError) ?? (chapters ? null : chaptersError)
    ?? (notes ? null : notesError));

  // Форма создания
  const [showForm, setShowForm] = useState(false);
  useCreateOnMount(() => setShowForm(true));
  const [formKind, setFormKind] = useState<NoteKind>('idea');
  const [formText, setFormText] = useState('');
  const [formCustomLabel, setFormCustomLabel] = useState('');
  const [formCustomColor, setFormCustomColor] = useState<BaseKind>('idea');

  // Модальное окно
  const [modalNote, setModalNote] = useState<Note | null>(null);
  const [modalEditing, setModalEditing] = useState(false);
  const [modalEditKind, setModalEditKind] = useState<NoteKind>('idea');
  const [modalEditText, setModalEditText] = useState('');
  const [modalEditCustomLabel, setModalEditCustomLabel] = useState('');
  const [modalEditCustomColor, setModalEditCustomColor] = useState<BaseKind>('idea');
  const modalPanelRef = useRef<HTMLDivElement>(null);
  // Текст, с которого начали править: с ним сверяется сервер при сохранении (foreignText.ts).
  const modalSeenTextRef = useRef('');
  /** Тип заметки до правки: его смену тоже не выбрасываем без вопроса. */
  const modalSeenKindRef = useRef<NoteKind>('idea');
  const modalSeenCustomRef = useRef('');
  const formTextRef = useAutoResize(formText);
  const modalEditTextRef = useAutoResize(modalEditText);
  useModalFocus(modalNote !== null, modalPanelRef);
  // Поле правки исчезло вместе с фокусом, а окно осталось: без фокуса оно не закрывалось по Escape.
  // Фокус на окне, а не на «Изменить»: удержанный на «Сохранить» Enter открыл бы правку снова.
  const wasModalEditing = useRef(false);
  useEffect(() => {
    const ended = wasModalEditing.current && !modalEditing;
    wasModalEditing.current = modalEditing;
    if (!ended) return;
    const active = document.activeElement;
    // Окно вопроса «Закрыть без сохранения?» ещё держит фокус, пока гаснет.
    if (active && active !== document.body && !active.closest('[role="alertdialog"]')) return;
    modalPanelRef.current?.focus();
  }, [modalEditing]);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  // Кнопки сброса исчезают вместе с фокусом: он переходит на фильтр «Все» или в поле поиска.
  const allRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const focusAfterDelete = useFocusAfterDelete(notes, addBtnRef);

  const [filterKind, setFilterKind] = useState<NoteKind | 'all'>('all');
  const [query, setQuery] = useState('');
  const [activeChapterId, setActiveChapterId] = useState<string | null>(null);
  const lastActiveChapterTitleRef = useRef<{ id: string | null; title: string | null }>({ id: null, title: null });
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; text: string } | null>(null);
  // Что закрыть, если автор согласится потерять набранный текст.
  const [confirmDiscard, setConfirmDiscard] = useState<'form' | 'edit' | 'modal' | null>(null);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  const onDragEnd = (event: DragEndEvent) => {
    if (notes) void onReorder(notes, event);
  };

  const handleSelectChapter = useCallback((id: string) => {
    setActiveChapterId(prev => prev === id ? null : id);
  }, []);

  const handleDeleteChapter = useCallback(async (chapterId: string) => {
    const ok = await deleteChapter(chapterId);
    if (ok) {
      setActiveChapterId((prev) => (prev === chapterId ? null : prev));
    }
  }, [deleteChapter]);

  const chapterActions = useMemo<ChapterActions>(() => ({
    onSelectChapter: handleSelectChapter,
    onStatusChange: (cid, status) => { void patchChapter(cid, { status }); },
    onTypeChange: (cid, type) => { void changeChapterType(cid, type); },
    onDeleteChapter: (cid) => { void handleDeleteChapter(cid); },
  }), [handleSelectChapter, patchChapter, changeChapterType, handleDeleteChapter]);

  const mobileChapterActions = useMemo<ChapterActions>(() => ({
    ...chapterActions,
    onSelectChapter: (id) => { handleSelectChapter(id); setSbOpen(false); },
  }), [chapterActions, handleSelectChapter]);

  const handleAdd = async () => {
    if (!formText.trim()) return;
    const note = await onAdd(
      formKind, formText,
      formKind === 'custom' ? formCustomLabel : undefined,
      formKind === 'custom' ? formCustomColor : undefined,
      activeChapterId ?? undefined,
    );
    if (note) {
      // Форма исчезнет вместе с фокусом. Если автор за время записи ушёл в другое поле, не отбираем.
      returnFocus(addBtnRef.current, formRef.current);
      setFormText('');
      setFormCustomLabel('');
      setFormCustomColor('idea');
      setShowForm(false);
      // Новая заметка должна быть видна сразу: иначе её принимают за потерянную и пишут второй раз.
      if (filterKind !== 'all' && note.kind !== filterKind) setFilterKind('all');
      if (!matchesQuery(note, normalizeName(query.trim()))) setQuery('');
    }
  };

  const openModal = (n: Note) => {
    setModalNote(n);
    setModalEditing(false);
  };

  const closeModal = () => {
    setModalNote(null);
    setModalEditing(false);
  };

  const closeForm = () => {
    addBtnRef.current?.focus();
    setShowForm(false);
    setFormText('');
    setFormCustomLabel('');
    setFormCustomColor('idea');
    setFormKind('idea');
  };

  const discard = (what: 'form' | 'edit' | 'modal') => {
    if (what === 'form') closeForm();
    else if (what === 'edit') setModalEditing(false);
    else closeModal();
  };

  // Клик мимо окна, «×» и Escape легко задеть случайно: набранный текст без вопроса не выбрасываем.
  const requestDiscard = (what: 'form' | 'edit' | 'modal') => {
    const typed = what === 'form'
      ? formText.trim() !== ''
      : modalEditing && (modalEditText !== modalSeenTextRef.current || modalEditKind !== modalSeenKindRef.current
        || (modalEditKind === 'custom' && `${modalEditCustomColor} ${modalEditCustomLabel}` !== modalSeenCustomRef.current));
    if (typed) setConfirmDiscard(what);
    else discard(what);
  };

  const startModalEdit = (opened: Note) => {
    // Окно держит снимок; список мог с тех пор обновиться.
    const n = notes?.find((x) => x.id === opened.id) ?? opened;
    modalSeenTextRef.current = n.text;
    modalSeenKindRef.current = n.kind;
    modalSeenCustomRef.current = `${n.custom_color ?? 'idea'} ${n.custom_label ?? ''}`;
    setModalEditKind(n.kind);
    setModalEditText(n.text);
    setModalEditCustomLabel(n.custom_label ?? '');
    setModalEditCustomColor((n.custom_color as BaseKind) ?? 'idea');
    setModalEditing(true);
  };

  const handleModalSave = async () => {
    if (!modalNote || !modalEditText.trim()) return;
    const updated = await onUpdate(
      modalNote.id, modalEditKind, modalEditText,
      modalEditKind === 'custom' ? modalEditCustomLabel : undefined,
      modalEditKind === 'custom' ? modalEditCustomColor : undefined,
      { text: modalSeenTextRef.current },
    );
    if (updated) {
      setModalNote(updated);
      setModalEditing(false);
    }
  };

  const handleModalDelete = (id: string) => {
    const note = (notes ?? []).find((n) => n.id === id);
    setConfirmDelete({ id, text: note?.text ?? '' });
  };

  const chapterMap = useMemo(() => {
    const m = new Map<string, string>();
    (chapters ?? []).forEach(c => m.set(c.id, c.title || 'Глава'));
    return m;
  }, [chapters]);

  if (!bookId) return <Navigate to="/books" replace />;

  if (queryError) return <BookLoadError error={queryError} backTo={`/books/${bookId}`} backLabel="К книге" />;

  if (!book || notes === undefined || !chapters) {
    return (
      <div className="as page-fill--center">
        <div className="page-spinner" />
      </div>
    );
  }

  const chapterFiltered = activeChapterId ? notes.filter(n => n.chapter_id === activeChapterId) : notes;
  const kindFiltered = filterKind === 'all' ? chapterFiltered : chapterFiltered.filter((n) => n.kind === filterKind);
  const wanted = normalizeName(query.trim());
  const filtered = wanted ? kindFiltered.filter((n) => matchesQuery(n, wanted)) : kindFiltered;
  const liveChapterTitle = activeChapterId ? chapterMap.get(activeChapterId) : undefined;
  if (activeChapterId && liveChapterTitle !== undefined) {
    lastActiveChapterTitleRef.current = { id: activeChapterId, title: liveChapterTitle };
  } else if (!activeChapterId) {
    lastActiveChapterTitleRef.current = { id: null, title: null };
  }
  const activeChapterTitle = activeChapterId
    ? (liveChapterTitle ?? (lastActiveChapterTitleRef.current.id === activeChapterId ? lastActiveChapterTitleRef.current.title : null) ?? 'Без названия')
    : null;

  const colorSwatches = (selected: BaseKind, onSelect: (c: BaseKind) => void) => (
    <div className="note-colors" role="group" aria-label="Цвет типа">
      {BASE_KINDS.map((c) => (
        <button
          key={c}
          type="button"
          className="note-color"
          onClick={() => onSelect(c)}
          aria-label={COLOR_NAMES[c]}
          aria-pressed={selected === c}
          title={COLOR_NAMES[c]}
        >
          <span style={{ background: KIND_COLORS[c] }} />
        </button>
      ))}
    </div>
  );

  const kindChips = (
    activeKind: NoteKind,
    onSelect: (k: NoteKind) => void,
    size: 'sm' | 'xs' = 'sm',
  ) => {
    const pad = size === 'xs' ? '3px 10px' : '4px 12px';
    const fs = size === 'xs' ? 11 : 12;
    return (
      <div className="note-kinds" role="group" aria-label="Тип заметки">
        {BASE_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => onSelect(k)}
            aria-pressed={activeKind === k}
            className="note-kind-chip"
            style={{
              fontSize: fs, padding: pad,
              border: `1px solid ${activeKind === k ? KIND_COLORS[k] : 'var(--border)'}`,
              ...(activeKind === k ? { background: KIND_COLORS_SOFT[k], color: KIND_COLORS[k] } : { color: 'var(--ink-3)' }),
            }}
          >
            {KIND_LABELS[k]}
          </button>
        ))}
        <button
          type="button"
          onClick={() => onSelect('custom')}
          aria-pressed={activeKind === 'custom'}
          className="note-kind-chip"
          style={{
            fontSize: fs, padding: pad,
            border: `1px solid ${activeKind === 'custom' ? 'var(--ink-3)' : 'var(--border)'}`,
            ...(activeKind === 'custom' ? { background: 'var(--surface)', color: 'var(--ink)' } : { color: 'var(--ink-3)' }),
          }}
        >
          + Тип
        </button>
      </div>
    );
  };

  return (
    <WithMode>
      <div className="as as-app as-app--no-right" style={{ gridTemplateColumns: isMobile ? '1fr' : undefined }}>
        {!isMobile && (
          <Sidebar
            book={book}
            chapters={chapters}
            activeChapterId={activeChapterId}
            chapterActions={chapterActions}
            subtitle={`заметки · ${filtered.length}`}
          />
        )}
        <main className="workspace-main">
          <header className="collection-header">
            <div className="tb collection-toolbar notes-toolbar">
              <div className="collection-toolbar__title">
                {isMobile && (
                  <button type="button" className="tb-btn" onClick={() => setSbOpen(true)} title="Навигация" aria-label="Навигация">
                    <Icon name="panel" size={16} />
                  </button>
                )}
                <span>Заметки</span>
                <span className="chip">{filtered.length}</span>
              </div>
              <button ref={addBtnRef} className="btn btn--primary collection-toolbar__action" onClick={() => setShowForm(true)} aria-label="Добавить заметку">
                <Icon name="plus" size={13} />
                {!isMobile && 'Добавить'}
              </button>
              {activeChapterTitle && (
                <div className="collection-toolbar__chapter">
                  <span>{activeChapterTitle}</span>
                  <button
                    type="button"
                    className="tb-btn"
                    onClick={() => setActiveChapterId(null)}
                    aria-label="Сбросить фильтр"
                    title="Сбросить фильтр"
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              )}
              <div className="collection-toolbar__filters" role="group" aria-label="Тип заметки">
                {(['all', ...BASE_KINDS, 'custom'] as Array<NoteKind | 'all'>).map((k) => (
                  <button
                    key={k}
                    ref={k === 'all' ? allRef : undefined}
                    type="button"
                    aria-pressed={filterKind === k}
                    className={'tb-btn collection-filter' + (filterKind === k ? ' tb-btn--on' : '')}
                    onClick={() => setFilterKind(k)}
                  >
                    {k === 'all' ? 'Все' : KIND_LABELS[k]}
                  </button>
                ))}
              </div>
              <input
                ref={searchRef}
                type="search"
                className="input collection-toolbar__search"
                aria-label="Поиск по заметкам"
                placeholder="Поиск по заметкам…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </header>

          {/* статичная область: ошибки + форма */}
          {((error && !(isMobile && sbOpen)) || showForm) && (
            <div style={{ flexShrink: 0, padding: '16px 24px 0' }}>
              {error && !(isMobile && sbOpen) && (
                <ErrorBanner message={error} onDismiss={clearError} style={{ marginBottom: 12 }} />
              )}
              {showForm && (
                <div ref={formRef} style={{
                  background: 'var(--surface)', border: '1px solid var(--border)',
                  borderRadius: 'var(--r-10)', padding: '16px',
                  display: 'flex', flexDirection: 'column', gap: 12,
                }}>
                  {kindChips(formKind, setFormKind)}
                  {formKind === 'custom' && (
                    <div className="note-custom-type">
                      <input
                        className="input"
                        aria-label="Название своего типа заметки"
                        placeholder="Название типа…"
                        value={formCustomLabel}
                        readOnly={isSaving}
                        onChange={(e) => setFormCustomLabel(e.target.value)}
                        style={{ fontSize: 'var(--fs-sm)', padding: '5px 10px' }}
                        maxLength={32}
                      />
                      {colorSwatches(formCustomColor, setFormCustomColor)}
                    </div>
                  )}
                  <textarea
                    ref={formTextRef}
                    className="input input--textarea"
                    rows={3}
                    aria-label="Текст заметки"
                    placeholder="Текст заметки…"
                    value={formText}
                    readOnly={isSaving} // дописанное во время записи в заметку уже не попало бы
                    onChange={(e) => setFormText(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void handleAdd(); }
                      // Без остановки то же нажатие сразу закрыло бы открывшийся вопрос.
                      if (e.key === 'Escape') { e.stopPropagation(); requestDiscard('form'); }
                    }}
                    style={{ fontSize: 'var(--fs-ui)' }}
                    autoFocus
                  />
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <button
                      className="btn btn--ghost"
                      style={{ fontSize: 'var(--fs-sm)', padding: '5px 14px' }}
                      onClick={closeForm}
                    >Отмена</button>
                    <button
                      className="btn btn--primary"
                      style={{ fontSize: 'var(--fs-sm)', padding: '5px 14px', display: 'flex', alignItems: 'center', gap: 6 }}
                      onClick={handleAdd}
                      disabled={isSaving || !formText.trim()}
                    >
                      {isSaving && <span className="btn-spinner" style={{ width: 11, height: 11 }} />}
                      {isSaving ? 'Сохраняем…' : 'Сохранить'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* основной контент: заглушка пустого состояния или виртуализированная сетка */}
          {filtered.length === 0 && !showForm ? (
            wanted ? (
              <SectionEmptyState title="Ничего не нашлось.">
                <button className="btn btn--ghost" onClick={() => { searchRef.current?.focus(); setQuery(''); }}>Очистить поиск</button>
              </SectionEmptyState>
            ) : filterKind !== 'all' ? (
              <SectionEmptyState title={`Нет заметок типа «${KIND_LABELS[filterKind]}».`}>
                <button className="btn btn--ghost" onClick={() => { allRef.current?.focus(); setFilterKind('all'); }}>Сбросить фильтр</button>
              </SectionEmptyState>
            ) : (
              <SectionEmptyState
                icon="note"
                title={activeChapterId ? 'Заметок для этой главы нет' : 'Заметок пока нет'}
                description={activeChapterId
                  ? 'Добавьте первую заметку — она сразу привяжется к текущей главе'
                  : 'Записывайте идеи, вопросы и важные мысли по ходу работы над книгой'}
              >
                <button className="btn btn--primary" onClick={() => setShowForm(true)}>
                  <Icon name="plus" size={13} /> Добавить заметку
                </button>
              </SectionEmptyState>
            )
          ) : (
            <DndContext accessibility={dndAccessibility} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <NotesGrid bookId={book.id} notes={filtered} chapterMap={chapterMap} onOpen={openModal} />
            </DndContext>
          )}
        </main>

        {/* Модальное окно заметки */}
        {modalNote && (
          <div
            className="note-modal-overlay"
            // Фокус остаётся в поле: после «Отмена» в вопросе можно сразу печатать дальше.
            onMouseDown={(e) => { if (e.target === e.currentTarget) e.preventDefault(); }}
            onClick={() => requestDiscard('modal')}
          >
            <div
              ref={modalPanelRef}
              role="dialog"
              aria-modal="true"
              aria-label={`Заметка: ${noteLabel(modalNote)}`}
              tabIndex={-1}
              className="note-modal-panel"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Escape') { e.stopPropagation(); requestDiscard('modal'); return; }
                trapTab(e);
              }}
              style={{
                borderColor: `color-mix(in oklch, ${noteColor(modalNote)} 35%, var(--border-soft))`,
                background: `color-mix(in oklch, ${noteColor(modalNote)} 5%, var(--bg))`,
                outline: 'none',
              }}
            >
              {/* Шапка */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                <span style={{
                  fontSize: 'var(--fs-sm)', padding: '3px 10px', borderRadius: 20,
                  background: noteColorSoft(modalNote), color: noteColor(modalNote),
                  fontWeight: 500,
                }}>
                  {noteLabel(modalNote)}
                </span>
                <span style={{ flex: 1 }} />
                <button
                  className="tb-btn"
                  style={{ width: 28, height: 28, fontSize: 'var(--fs-lg)' }}
                  onClick={() => requestDiscard('modal')}
                  aria-label="Закрыть"
                  title="Закрыть"
                >×</button>
              </div>

              {modalEditing ? (
                /* Режим редактирования */
                <>
                  {kindChips(modalEditKind, setModalEditKind, 'xs')}
                  {modalEditKind === 'custom' && (
                    <div className="note-custom-type">
                      <input
                        className="input"
                        aria-label="Название своего типа заметки"
                        placeholder="Название типа…"
                        value={modalEditCustomLabel}
                        readOnly={isSaving}
                        onChange={(e) => setModalEditCustomLabel(e.target.value)}
                        style={{ fontSize: 'var(--fs-sm)', padding: '5px 10px' }}
                        maxLength={32}
                      />
                      {colorSwatches(modalEditCustomColor, setModalEditCustomColor)}
                    </div>
                  )}
                  <textarea
                    ref={modalEditTextRef}
                    className="input input--textarea"
                    rows={6}
                    value={modalEditText}
                    readOnly={isSaving}
                    onChange={(e) => setModalEditText(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void handleModalSave(); }
                      // Escape — выйти из правки, а не закрыть всю заметку (событие не всплывает к модалке).
                      if (e.key === 'Escape') { e.stopPropagation(); requestDiscard('edit'); }
                    }}
                    aria-label="Текст заметки"
                    style={{ fontSize: 'var(--fs-ui)' }}
                    autoFocus
                  />
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexShrink: 0 }}>
                    <button
                      className="btn btn--ghost"
                      style={{ fontSize: 'var(--fs-sm)', padding: '5px 14px' }}
                      onClick={() => setModalEditing(false)}
                    >Отмена</button>
                    <button
                      className="btn btn--primary"
                      style={{ fontSize: 'var(--fs-sm)', padding: '5px 14px', display: 'flex', alignItems: 'center', gap: 6 }}
                      onClick={handleModalSave}
                      disabled={isSaving || !modalEditText.trim()}
                    >
                      {isSaving && <span className="btn-spinner" style={{ width: 11, height: 11 }} />}
                      {isSaving ? 'Сохраняем…' : 'Сохранить'}
                    </button>
                  </div>
                </>
              ) : (
                /* Режим просмотра */
                <>
                  <p style={{
                    margin: 0, fontSize: 'var(--fs-md)', color: 'var(--ink)',
                    lineHeight: 1.65, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
                    flex: 1, overflowY: 'auto',
                  }}>
                    {modalNote.text}
                  </p>

                  <div style={{
                    display: 'flex', alignItems: 'center', gap: 8,
                    paddingTop: 14, borderTop: '1px solid var(--border-soft)',
                    flexShrink: 0,
                  }}>
                    {modalNote.chapter_id && (
                      <Link to={`/books/${book.id}/editor?chapter=${modalNote.chapter_id}`} style={{ fontSize: 'var(--fs-sm)', color: 'var(--ink-3)' }}>
                        {chapterMap.get(modalNote.chapter_id) ?? 'Глава'}
                      </Link>
                    )}
                    <span style={{ fontSize: 'var(--fs-sm)', color: 'var(--ink-4)' }}>
                      {new Date(modalNote.created_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}
                    </span>
                    <span style={{ flex: 1 }} />
                    <button
                      className="btn btn--ghost"
                      style={{ fontSize: 'var(--fs-sm)', padding: '4px 12px', display: 'flex', alignItems: 'center', gap: 5 }}
                      onClick={() => startModalEdit(modalNote)}
                    >
                      <Icon name="pencil" size={12} />
                      Изменить
                    </button>
                    <button
                      className="btn btn--ghost"
                      style={{ fontSize: 'var(--fs-sm)', padding: '4px 12px', display: 'flex', alignItems: 'center', gap: 5, color: 'var(--danger)' }}
                      onClick={() => handleModalDelete(modalNote.id)}
                    >
                      <Icon name="trash" size={12} />
                      Удалить
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={!!confirmDelete}
        message={noteDeleteQuestion(confirmDelete?.text ?? '')}
        onConfirm={() => {
          focusAfterDelete(confirmDelete!.id, filtered);
          onDelete(confirmDelete!.id);
          setConfirmDelete(null);
          closeModal();
        }}
        onCancel={() => setConfirmDelete(null)}
      />

      <ConfirmDialog
        open={confirmDiscard !== null}
        message={'Закрыть без сохранения?\nИзменения в заметке пропадут.'}
        confirmLabel="Не сохранять"
        onConfirm={() => {
          if (confirmDiscard) discard(confirmDiscard);
          setConfirmDiscard(null);
        }}
        onCancel={() => setConfirmDiscard(null)}
      />

      <MobileSidebarDrawer
        open={sbOpen}
        onClose={() => setSbOpen(false)}
        book={book}
        chapters={chapters}
        activeChapterId={activeChapterId}
        chapterActions={mobileChapterActions}
        subtitle={`заметки · ${filtered.length}`}
      />
      {isMobile && sbOpen && error && (
        <ErrorBanner
          message={error}
          onDismiss={clearError}
          style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 'var(--z-toast)', borderRadius: 0 }}
        />
      )}
    </WithMode>
  );
}
